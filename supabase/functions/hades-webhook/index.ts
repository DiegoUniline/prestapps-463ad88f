// Avisos de Hades. Se responde 200 solo si se atendió: con un 5xx Hades reintenta hasta 22 h. Todo lo
// que hace es repetible, así que un aviso duplicado no cambia nada.
import { firmaValida } from "../_shared/hades.ts";
import { sincronizar } from "../_shared/hades-empresa.ts";
import { leerSistema, sincronizarSistema } from "../_shared/wa-sistema.ts";
import { type CobroLinea, revisar, verificarCobro } from "../_shared/cobros.ts";
import { AppError, clienteServicio, despues, json, llamarFuncion, procesarCola, servir, type SupabaseClient } from "../_shared/http.ts";
import { leerCambio, leerMensaje, type MensajeMeta } from "../_shared/mensaje-wa.ts";
import { copiarMedio } from "../_shared/medios.ts";

interface Evento {
  id?: string;
  tipo?: string;
  creado_en?: string;
  perfil?: { id?: string };
  conexion?: { id?: string };
  datos?: Record<string, unknown> & {
    mensaje?: MensajeMeta;
    mensaje_id?: string;
    para?: string;
    contacto?: { wa_id?: string; profile?: { name?: string } };
    estado?: { id?: string; errors?: { title?: string; message?: string }[] };
  };
}

/** La documentación no detalla el cuerpo de pago.*: se busca nuestro cobro entre todos sus textos. */
function textos(v: unknown, out: Set<string> = new Set(), nivel = 0): Set<string> {
  if (typeof v === "string") { if (v.length <= 100 && out.size < 100) out.add(v); }
  else if (v && typeof v === "object" && nivel < 6) for (const x of Object.values(v)) textos(x, out, nivel + 1);
  return out;
}

async function empresaDe(db: SupabaseClient, e: Evento): Promise<string | null> {
  const buscar = async (tabla: string, col: string, id?: string) => {
    if (!id) return null;
    const { data, error } = await db.from(tabla).select("empresa_id").eq(col, id).maybeSingle();
    if (error) throw error;
    return data?.empresa_id as string | null ?? null;
  };
  return await buscar("hades_config", "perfil_id", e.perfil?.id) ?? await buscar("wa_numeros", "conexion_id", e.conexion?.id);
}

/** Vuelve a leer la cuenta del aviso: la de una empresa o la de FINAMEC. false = no es de nadie. */
async function releer(db: SupabaseClient, e: Evento): Promise<boolean> {
  if (e.perfil?.id && (await leerSistema(db)).perfil_id === e.perfil.id) {
    await sincronizarSistema(db);
    return true;
  }
  const { data: n, error } = await db.from("wa_numeros").select("id").eq("conexion_id", e.conexion?.id ?? "").eq("sistema", true).maybeSingle();
  if (error) throw error;
  if (n) {
    await sincronizarSistema(db);
    return true;
  }
  const empresa = await empresaDe(db, e);
  if (empresa) await sincronizar(db, empresa);
  return !!empresa;
}

async function pago(db: SupabaseClient, e: Evento) {
  const { data, error } = await db.from("cobros_linea").select("*").in("cobro_id", [...textos(e.datos)]);
  if (error) throw error;
  for (const c of (data ?? []) as CobroLinea[]) {
    if (e.tipo === "pago.reembolsado" || e.tipo === "pago.contracargo") {
      await revisar(db, c.id, e.tipo === "pago.reembolsado"
        ? "Se reembolsó este pago en Stripe. Si ya está registrado, anúlalo."
        : "El cliente abrió una disputa por este pago en Stripe.");
    } else {
      await verificarCobro(db, c);
      procesarCola(c.empresa_id);
    }
  }
}

/** Guarda en la bandeja lo que llega y lo que se manda por fuera (celular, otros sistemas). */
async function mensaje(db: SupabaseClient, e: Evento) {
  const d = e.datos ?? {};
  const entra = e.tipo === "mensaje.recibido";
  const cambio = leerCambio(d.mensaje ?? {});
  if (cambio) {
    const { error } = "emoji" in cambio
      ? await db.rpc("wa_reaccion", { p_externo: cambio.externo, p_emoji: cambio.emoji, p_lado: entra ? "cliente" : "negocio" })
      : await db.rpc("wa_corregido", { p_externo: cambio.externo, p_texto: cambio.texto });
    if (error) throw error;
    return;
  }
  const m = leerMensaje(d.mensaje ?? {});
  const externo_id = d.mensaje?.id ?? d.mensaje_id;
  const telefono = entra ? d.contacto?.wa_id ?? d.mensaje?.from : d.mensaje?.to ?? d.para;
  if (!m || !externo_id || !telefono || !e.conexion?.id) return;
  const p = {
    conexion_id: e.conexion.id, telefono, externo_id, tipo: m.tipo, texto: m.texto, archivo: m.archivo,
    nombre: d.contacto?.profile?.name, creado_en: e.creado_en, responde_a: d.mensaje?.context?.id,
    direccion: entra ? "entrante" : "saliente",
    origen: entra ? "cliente" : e.tipo === "mensaje.desde_app" ? "celular" : "sistema",
  };
  const guardar = async () => {
    const { data, error } = await db.rpc("wa_guardar_mensaje", { p });
    if (error) throw error;
    return data as { error?: string; nuevo?: boolean; contestar?: boolean; conversacion_id: string; mensaje_id: string };
  };
  let r = await guardar();
  if (r.error === "numero") {
    // Número recién conectado que todavía no se había leído de Hades.
    if (!await releer(db, e)) return;
    r = await guardar();
  }
  if (r.error || !r.nuevo) return;
  if (m.archivo) despues(copiarMedio(db, r.mensaje_id));
  if (r.contestar) llamarFuncion("ia-responder", { conversacion_id: r.conversacion_id, mensaje_id: r.mensaje_id });
}

async function estado(db: SupabaseClient, e: Evento, nuevo: string) {
  const id = e.datos?.estado?.id;
  if (!id) return;
  const err = e.datos?.estado?.errors?.[0];
  const detalle = nuevo === "fallido" ? err?.message || err?.title || "WhatsApp no pudo entregar el mensaje" : null;
  const { error } = await db.rpc("wa_estado", { p_externo: id, p_estado: nuevo, p_error: detalle });
  if (error) throw error;
  if (nuevo !== "fallido") return;
  const { error: e2 } = await db.from("whatsapp_log").update({ status: "error", error_detalle: detalle }).eq("mensaje_id", id);
  if (e2) throw e2;
}

const ESTADOS = ["enviado", "entregado", "leido", "fallido"];

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const cuerpo = await req.text();
  if (!await firmaValida(cuerpo, req.headers.get("Hades-Firma"))) throw new AppError("Firma inválida", 401);
  const e = JSON.parse(cuerpo) as Evento;
  const tipo = e.tipo ?? "";
  const db = clienteServicio();

  if (tipo.startsWith("pago.")) await pago(db, e);
  else if (["mensaje.recibido", "mensaje.desde_app", "mensaje.saliente"].includes(tipo)) await mensaje(db, e);
  else if (tipo.startsWith("mensaje.") && ESTADOS.includes(tipo.slice(8))) await estado(db, e, tipo.slice(8));
  else if (tipo.startsWith("conexion.") || tipo === "plantilla.estado") await releer(db, e);
  return json({ ok: true });
});
