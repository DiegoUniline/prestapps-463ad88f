// Continuar en el celular (/t/<enlace>): fotos de documentos y firma. Quien lo abre no tiene usuario:
// entra con el enlace de un solo uso, que queda amarrado al primer celular ("sesion").
//   { action: "ver", token, sesion }                 de quién es; no amarra el enlace
//   { action: "abrir", token, sesion }               → { pasos, hechas, documento, … }
//   { action: "foto", token, sesion, tipo, foto }    foto en base64
//   { action: "terminar", token, sesion, firma }     → { codigo }; se puede repetir si falló
//   { action: "copia", codigo }                      → { enlace } del contrato firmado
import { AppError, clienteServicio, json, procesarCola, servir, type SupabaseClient } from "../_shared/http.ts";
import { contratoPdf, type Firma, type ParaPdf } from "../_shared/contrato-pdf.ts";

const SITIO = "https://finamec.com", BUCKET = "expedientes", MAX_FOTO = 3_000_000;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sello = async (b: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", b as BufferSource));
const esWebp = (b: Uint8Array) => String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP";

/** Los avisos de la base (RAISE EXCEPTION) ya vienen escritos para la persona. */
async function llamar<T>(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error?.code === "P0001") throw new AppError(error.message);
  if (error) throw error;
  return data as T;
}

async function guardar(db: SupabaseClient, ruta: string, bytes: Uint8Array, tipo: string) {
  const { error } = await db.storage.from(BUCKET).upload(ruta, bytes, { contentType: tipo });
  if (error) throw error;
}

interface Acceso { p_token: string; p_sesion: string }

async function foto(db: SupabaseClient, a: Acceso, tipo: string, b64: unknown) {
  if (typeof b64 !== "string" || b64.length > MAX_FOTO * 1.4) throw new AppError("No se pudo leer la foto. Tómala de nuevo.");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { throw new AppError("No se pudo leer la foto. Tómala de nuevo."); }
  if (bytes.length > MAX_FOTO || !esWebp(bytes)) throw new AppError("No se pudo leer la foto. Tómala de nuevo.");
  const { empresa } = await llamar<{ empresa: string }>(db, "tramite_foto", { ...a, p_tipo: tipo, p_ruta: null, p_hash: null });
  const ruta = `${empresa}/${crypto.randomUUID()}.webp`;
  await guardar(db, ruta, bytes, "image/webp");
  try {
    const { anterior } = await llamar<{ anterior: string | null }>(db, "tramite_foto", { ...a, p_tipo: tipo, p_ruta: ruta, p_hash: await sello(bytes) });
    if (anterior) await db.storage.from(BUCKET).remove([anterior]);
  } catch (e) {
    await db.storage.from(BUCKET).remove([ruta]);
    throw e;
  }
  return { ok: true };
}

const numero = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);

/** "Mozilla/5.0 (iPhone; …)" → "iPhone · Safari" */
function equipoDe(ua: string) {
  const aparato = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? `Android${(/Android [^;]+; ([^;)]+?)(?: Build|\))/.exec(ua)?.[1] ?? "").replace(/^(.+)$/, " $1")}` : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Otro equipo";
  const navegador = /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome/.test(ua) ? "Chrome" : /FxiOS|Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "";
  return [aparato, navegador].filter(Boolean).join(" · ").slice(0, 80);
}

function leerFirma(v: unknown, req: Request): Omit<Firma, "fecha"> | null {
  if (v == null) return null;
  const f = v as Record<string, unknown>;
  const ancho = numero(f.ancho, 50, 5000), alto = numero(f.alto, 50, 5000);
  const mala = new AppError("Tu firma salió incompleta. Fírmala de nuevo.");
  if (f.acepta !== true) throw new AppError("Acepta el contrato para firmarlo");
  if (!ancho || !alto || !Array.isArray(f.trazos) || f.trazos.length > 200) throw mala;
  const trazos = f.trazos.map((t) => {
    if (!Array.isArray(t) || t.length < 2 || t.length % 2 || t.some((n) => numero(n, -50, 5050) === null)) throw mala;
    return (t as number[]).map((n) => Math.round(n * 10) / 10);
  });
  const puntos = trazos.reduce((s, t) => s + t.length / 2, 0);
  let largo = 0;
  for (const t of trazos) for (let i = 2; i < t.length; i += 2) largo += Math.hypot(t[i] - t[i - 2], t[i + 1] - t[i - 1]);
  if (puntos < 8 || puntos > 8000 || largo < ancho * 0.25) throw mala;
  const lat = numero(f.lat, -90, 90), lng = numero(f.lng, -180, 180), ubicada = lat !== null && lng !== null;
  return {
    trazos, ancho, alto,
    ip: (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60) || null,
    equipo: equipoDe(req.headers.get("user-agent") || ""),
    lat: ubicada ? lat : null, lng: ubicada ? lng : null, precision: ubicada ? numero(f.precision, 0, 1e6) : null,
  };
}

async function terminar(db: SupabaseClient, a: Acceso, firma: Omit<Firma, "fecha"> | null) {
  const d = await llamar<ParaPdf & { terminado: boolean; empresa: string; documento: unknown }>(db, "tramite_firmar", { ...a, p_firma: firma });
  if (d.terminado) return { codigo: d.codigo };
  let ruta: string | null = null, hash: string | null = null, copia: string | null = null;
  if (d.documento) {
    const pdf = await contratoPdf(d, SITIO);
    ruta = `${d.empresa}/${crypto.randomUUID()}.pdf`;
    hash = await sello(pdf);
    await guardar(db, ruta, pdf, "application/pdf");
    const { data } = await db.storage.from(BUCKET).createSignedUrl(ruta, 7 * 86400);
    // El WhatsApp solo acepta archivos por https; sin él, el mensaje lleva el enlace para descargarlo.
    copia = data?.signedUrl?.startsWith("https://") ? data.signedUrl : null;
  }
  try {
    const r = await llamar<{ codigo: string | null; empresa: string; repetido?: boolean }>(db, "tramite_terminar", { ...a, p_ruta: ruta, p_hash: hash, p_copia: copia });
    if (r.repetido && ruta) await db.storage.from(BUCKET).remove([ruta]);
    else if (ruta) procesarCola(r.empresa);
    return { codigo: r.codigo };
  } catch (e) {
    if (ruta) await db.storage.from(BUCKET).remove([ruta]);
    throw e;
  }
}

async function copia(db: SupabaseClient, codigo: string) {
  if (!/^[0-9A-F]{20}$/.test(codigo)) throw new AppError("No encontramos ese contrato", 404);
  const { data, error } = await db.from("tramites_movil").select("pdf_ruta, documento").eq("codigo", codigo).eq("estado", "terminado").not("pdf_ruta", "is", null).maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError("No encontramos ese contrato", 404);
  const nombre = `contrato-firmado-${String(data.documento?.folio ?? codigo).replace(/[^\w-]/g, "")}.pdf`;
  const { data: f, error: e } = await db.storage.from(BUCKET).createSignedUrl(data.pdf_ruta, 300, { download: nombre });
  if (e) throw e;
  return { enlace: f.signedUrl, nombre };
}

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const db = clienteServicio();
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const a: Acceso = { p_token: String(b.token ?? "").slice(0, 64), p_sesion: String(b.sesion ?? "").slice(0, 128) };
  switch (b.action) {
    case "ver": return json(await llamar(db, "tramite_ver", { ...a }) ?? { estado: "no" });
    case "abrir": return json(await llamar(db, "tramite_abrir", { ...a }));
    case "foto": return json(await foto(db, a, String(b.tipo ?? ""), b.foto));
    case "terminar": return json(await terminar(db, a, leerFirma(b.firma, req)));
    case "copia": return json(await copia(db, String(b.codigo ?? "").replace(/[^0-9a-zA-Z]/g, "").toUpperCase()));
  }
  throw new AppError("Acción desconocida");
});
