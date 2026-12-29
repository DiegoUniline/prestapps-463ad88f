// App del cliente (/c/<empresa>). El cliente no tiene usuario: entra con un código por WhatsApp y su token.
//   { action: "codigo", slug, telefono }            manda el código; contesta igual si el número no es cliente
//   { action: "entrar", slug, telefono, codigo }    → { token }
//   { action: "transferir", token, reparto, foto }  comprobante en base64
//   { action: "pagar", token, reparto }             → { id, link }
//   { action: "revisar", token, id }                → { estado, codigo }
import { hadesConfigurado, HadesError } from "../_shared/hades.ts";
import { cancelarCobro, type CobroLinea, completar, verificarCobro } from "../_shared/cobros.ts";
import { AppError, clienteServicio, json, procesarCola, servir, type SupabaseClient } from "../_shared/http.ts";
import { configSistema, enviarSistema } from "../_shared/wa-sistema.ts";

const MAX_FOTO = 3_000_000;

const sha256 = async (t: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** Los avisos de la base (RAISE EXCEPTION) ya vienen escritos para el cliente. */
async function llamar<T>(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error?.code === "28000") throw new AppError(error.message, 401);
  if (error?.code === "P0001") throw new AppError(error.message);
  if (error) throw error;
  return data as T;
}

/** El teléfono ficticio para enseñar la app: tiene código fijo y no necesita WhatsApp. */
async function esMuestra(db: SupabaseClient, slug: string, telefono: string): Promise<boolean> {
  const { data, error } = await db.from("cli_demo").select("telefono, app_cliente!inner(slug)").eq("app_cliente.slug", slug).maybeSingle();
  if (error) throw error;
  return !!data && telefono.length >= 10 && data.telefono.endsWith(telefono);
}

async function codigo(db: SupabaseClient, slug: string, telefono: string, ip: string) {
  const cfg = await configSistema(db);
  if (!cfg && !await esMuestra(db, slug, telefono)) throw new AppError("Por ahora no podemos mandar códigos. Intenta más tarde.", 503);
  const numero = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const r = await llamar<{ enviar: boolean; empresa: string; telefono: string }>(db, "cli_codigo_pedir", {
    p_slug: slug, p_telefono: telefono, p_hash: await sha256(`${slug}:${telefono}:${numero}`), p_ip: ip,
  });
  if (r.enviar && cfg) {
    const { success: ok } = await enviarSistema(cfg, r.telefono, `Tu código para entrar a ${r.empresa} es *${numero}*\n\nVence en 10 minutos. No se lo des a nadie.`);
    if (!ok) throw new AppError("No se pudo mandar el código. Intenta de nuevo en unos minutos.", 502);
  } else {
    // Tarda parecido a un envío: así el tiempo no revela quién es cliente.
    await new Promise((s) => setTimeout(s, 900 + Math.random() * 1600));
  }
  return { ok: true };
}

async function entrar(db: SupabaseClient, slug: string, telefono: string, numero: string) {
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const ok = await llamar<boolean>(db, "cli_entrar", { p_slug: slug, p_telefono: telefono, p_hash: await sha256(`${slug}:${telefono}:${numero}`), p_token: token });
  if (!ok) throw new AppError("El código no es correcto o ya venció");
  return { token };
}

const esWebp = (b: Uint8Array) => String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP";

async function transferir(db: SupabaseClient, token: string, reparto: unknown, foto: unknown) {
  if (typeof foto !== "string" || foto.length > MAX_FOTO * 1.4) throw new AppError("Sube la foto de tu comprobante");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(foto), (c) => c.charCodeAt(0));
  } catch {
    throw new AppError("No se pudo leer la foto");
  }
  if (bytes.length > MAX_FOTO || !esWebp(bytes)) throw new AppError("No se pudo leer la foto");
  const { empresa } = await llamar<{ empresa: string }>(db, "cli_transferir", { p_token: token, p_reparto: reparto, p_foto: null });
  const ruta = `${empresa}/${crypto.randomUUID()}.webp`;
  const { error } = await db.storage.from("evidencias").upload(ruta, bytes, { contentType: "image/webp" });
  if (error) throw error;
  try {
    return await llamar<{ id: string }>(db, "cli_transferir", { p_token: token, p_reparto: reparto, p_foto: ruta });
  } catch (e) {
    await db.storage.from("evidencias").remove([ruta]);
    throw e;
  }
}

interface Preparado {
  empresa: string; telefono: string; conexion: string; monto: number; concepto: string;
  reparto: { prestamo: string; monto: number }[]; abiertos: string[];
}
/** La base entrega el reparto ordenado por préstamo. */
const huella = (r?: { prestamo: string; monto: number }[] | null) => (r ?? []).map((x) => `${x.prestamo}:${Number(x.monto).toFixed(2)}`).join("|");

async function pagar(db: SupabaseClient, token: string, reparto: unknown) {
  if (!hadesConfigurado()) throw new AppError("El pago con tarjeta no está disponible", 503);
  const p = await llamar<Preparado>(db, "cli_cobro_preparar", { p_token: token, p_reparto: reparto });
  const { data: abiertos, error } = p.abiertos.length
    ? await db.from("cobros_linea").select("*").in("id", p.abiertos)
    : { data: [], error: null };
  if (error) throw error;
  for (const fila of abiertos as CobroLinea[]) {
    const mismo = fila.cliente_telefono === p.telefono && fila.conexion_id === p.conexion && huella(fila.reparto) === huella(p.reparto);
    const c = await completar(db, fila);
    const estado = mismo ? await verificarCobro(db, c) : await cancelarCobro(db, c);
    if (estado === "pagado") {
      procesarCola(p.empresa);
      throw new AppError("Ya habías pagado. Tu pago quedó registrado; revisa cuánto debes.", 409);
    }
    if (mismo && estado === "pendiente") return { id: c.id, link: c.link };
    if (estado !== "cancelado") throw new AppError("Hay otro pago en proceso. Intenta de nuevo en unos minutos.", 409);
  }
  const { data, error: e } = await db.from("cobros_linea").insert({
    empresa_id: p.empresa, prestamo_id: p.reparto[0].prestamo, monto: p.monto, conexion_id: p.conexion,
    concepto: p.concepto, reparto: p.reparto, cliente_telefono: p.telefono,
  }).select("*").single();
  if (e?.code === "23505") throw new AppError("Ya se está preparando este pago. Intenta de nuevo.", 409);
  if (e) throw e;
  const c = await completar(db, data as CobroLinea);
  return { id: c.id, link: c.link };
}

async function revisar(db: SupabaseClient, token: string, id: unknown) {
  if (!await llamar<boolean>(db, "cli_cobro_mio", { p_token: token, p_id: id })) throw new AppError("No se encontró el pago", 404);
  const leer = async () => {
    const { data, error } = await db.from("cobros_linea").select("*").eq("id", id).single();
    if (error) throw error;
    return data as CobroLinea;
  };
  const antes = await leer();
  const estado = await verificarCobro(db, await completar(db, antes));
  if (estado !== "pagado") return { estado, codigo: null };
  if (antes.estado !== "pagado") procesarCola(antes.empresa_id);
  const { pago_id } = await leer();
  if (!pago_id) return { estado, codigo: null };
  // El mismo código que muestra la app: el primero del grupo cuando pagó varios préstamos.
  const { data, error } = await db.from("pagos").select("codigo").or(`id.eq.${pago_id},grupo_id.eq.${pago_id}`).order("codigo").limit(1);
  if (error) throw error;
  return { estado, codigo: data[0]?.codigo ?? null };
}

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const db = clienteServicio();
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const slug = String(b.slug ?? "").trim().toLowerCase().slice(0, 40), telefono = digitos(b.telefono).slice(0, 15), token = String(b.token ?? "").slice(0, 200);
  try {
    switch (b.action) {
      case "codigo": return json(await codigo(db, slug, telefono, (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 60)));
      case "entrar": return json(await entrar(db, slug, telefono, digitos(b.codigo).slice(0, 6)));
      case "transferir": return json(await transferir(db, token, b.reparto, b.foto));
      case "pagar": return json(await pagar(db, token, b.reparto));
      case "revisar": return json(await revisar(db, token, b.id));
    }
  } catch (e) {
    if (e instanceof HadesError) {
      console.error("Hades", e.message);
      throw new AppError("No se pudo abrir el pago con tarjeta. Intenta de nuevo o paga de otra forma.", 502);
    }
    throw e;
  }
  throw new AppError("Acción desconocida");
});
