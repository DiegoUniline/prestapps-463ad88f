// Cliente de la API de Hades (https://hades.mx/desarrolladores). Solo servidor.
//   HADES_API_KEY         llave hk_live_… de la cuenta de FINAMEC en Hades
//   HADES_WEBHOOK_SECRET  secreto de firma del webhook (varios separados por coma)
//   HADES_BASE_URL        opcional
// Respuestas: { data } o { error: { codigo, mensaje } }.

export class HadesError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly codigo: string | null,
    /** Vale la pena reintentar la misma solicitud más tarde. */
    readonly transitorio: boolean,
    readonly esperaSeg = 0,
  ) {
    super(message);
    this.name = "HadesError";
  }
}

export const hadesConfigurado = () => !!Deno.env.get("HADES_API_KEY");

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ESPERAS_MS = [1500, 4000];

interface Opciones {
  metodo?: "GET" | "POST" | "DELETE";
  cuerpo?: unknown;
  query?: Record<string, string>;
  /** La misma clave en cada reintento: Hades ejecuta la solicitud una sola vez (dura 30 días). */
  clave?: string;
}

async function intento<T>(ruta: string, o: Opciones): Promise<T> {
  const llave = Deno.env.get("HADES_API_KEY");
  if (!llave) throw new HadesError("Hades no está configurado en el servidor", 500, "sin_llave", false);
  const url = new URL((Deno.env.get("HADES_BASE_URL") || "https://api.hades.mx/v1").replace(/\/+$/, "") + ruta);
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
  let res: Response;
  let texto: string;
  try {
    res = await fetch(url, {
      method: o.metodo ?? (o.cuerpo === undefined ? "GET" : "POST"),
      headers: {
        Authorization: `Bearer ${llave}`,
        ...(o.cuerpo !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(o.clave ? { "Idempotency-Key": o.clave } : {}),
      },
      body: o.cuerpo !== undefined ? JSON.stringify(o.cuerpo) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    texto = await res.text();
  } catch {
    throw new HadesError("No hubo respuesta de Hades", 0, "red", true);
  }
  let j: { data?: T; error?: { codigo?: string; mensaje?: string } } = {};
  try {
    j = JSON.parse(texto) ?? {};
  } catch { /* respuesta que no es JSON: se trata como error abajo */ }
  if (res.ok && !j.error && j.data !== undefined) return j.data;
  const codigo = j.error?.codigo ?? null;
  // 402: a la cuenta de Hades le falta un pago; se resuelve sin tocar el mensaje.
  const transitorio = res.ok || res.status >= 500 || [402, 408, 429].includes(res.status) || codigo === "en_proceso";
  throw new HadesError(j.error?.mensaje || `Hades respondió ${res.status}`, res.status, codigo, transitorio,
    Number(res.headers.get("Retry-After")) || 0);
}

/** Reintenta fallas pasajeras solo cuando repetir es seguro (consultas o con clave). */
export async function hades<T>(ruta: string, o: Opciones = {}): Promise<T> {
  const repetible = !!o.clave || (o.metodo ?? (o.cuerpo === undefined ? "GET" : "POST")) === "GET";
  for (let i = 0; ; i++) {
    try {
      return await intento<T>(ruta, o);
    } catch (e) {
      const seguir = repetible && i < ESPERAS_MS.length && e instanceof HadesError && e.transitorio
        && e.status !== 402 && e.esperaSeg <= 5;
      if (!seguir) throw e;
      await pausa(Math.max(ESPERAS_MS[i], e.esperaSeg * 1000));
    }
  }
}

/** Sube un archivo a WhatsApp y devuelve su id. Las notas de voz solo salen bien así, no con un enlace. */
export async function hadesSubir(conexionId: string, datos: Uint8Array, nombre: string, tipo: string): Promise<string> {
  const base = (Deno.env.get("HADES_BASE_URL") || "https://api.hades.mx/v1").replace(/\/+$/, "");
  const form = new FormData();
  form.set("conexion_id", conexionId);
  form.set("archivo", new File([datos as BlobPart], nombre, { type: tipo }));
  const res = await fetch(`${base}/medios`, {
    method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("HADES_API_KEY") ?? ""}` }, body: form, signal: AbortSignal.timeout(60_000),
  });
  const j = await res.json().catch(() => null) as { data?: { medio_id?: string }; error?: { codigo?: string; mensaje?: string } } | null;
  const id = String(j?.data?.medio_id ?? "");
  if (!res.ok || !/^\d{5,25}$/.test(id)) {
    throw new HadesError(j?.error?.mensaje || "WhatsApp no aceptó la nota de voz", res.status, j?.error?.codigo ?? null, res.status >= 500 || res.status === 429);
  }
  return id;
}

/** Archivo de un mensaje recibido. Meta lo borra a los pocos días. */
export async function hadesMedio(id: string, conexionId: string): Promise<{ datos: Uint8Array; tipo: string }> {
  const base = (Deno.env.get("HADES_BASE_URL") || "https://api.hades.mx/v1").replace(/\/+$/, "");
  const res = await fetch(`${base}/medios/${encodeURIComponent(id)}?conexion_id=${encodeURIComponent(conexionId)}`, {
    headers: { Authorization: `Bearer ${Deno.env.get("HADES_API_KEY") ?? ""}` }, signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new HadesError("No se pudo descargar el archivo", res.status, null, res.status >= 500 || res.status === 429);
  }
  return { datos: new Uint8Array(await res.arrayBuffer()), tipo: res.headers.get("Content-Type") ?? "" };
}

/** Las listas llegan como arreglo o dentro de una propiedad con el nombre del recurso. */
export async function hadesLista<T>(ruta: string, query: Record<string, string>): Promise<T[]> {
  const d = await hades<T[] | Record<string, T[]>>(ruta, { query });
  return Array.isArray(d) ? d : d[ruta.slice(1)] ?? [];
}

// ── Firma de los avisos: Hades-Firma: t=<unix>,v1=<hex HMAC-SHA256 de "t.cuerpo"> ──
export async function firmaValida(
  cuerpo: string,
  encabezado: string | null,
  secretos = (Deno.env.get("HADES_WEBHOOK_SECRET") || "").split(",").map((s) => s.trim()).filter(Boolean),
  ahoraSeg = Date.now() / 1000,
): Promise<boolean> {
  const partes = Object.fromEntries((encabezado ?? "").split(",").map((x) => x.trim().split("=")));
  const { t, v1 } = partes as { t?: string; v1?: string };
  if (!t || !v1 || !/^\d+$/.test(t) || !/^[0-9a-f]{64}$/i.test(v1) || Math.abs(ahoraSeg - Number(t)) >= 300) return false;
  const firma = Uint8Array.from(v1.match(/../g)!, (h) => parseInt(h, 16));
  const enc = new TextEncoder();
  for (const s of secretos) {
    const llave = await crypto.subtle.importKey("raw", enc.encode(s), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (await crypto.subtle.verify("HMAC", llave, firma, enc.encode(`${t}.${cuerpo}`))) return true;
  }
  return false;
}
