// Avisos del WhatsApp por QR. Con un 5xx el servidor reintenta unos 20 minutos; todo es repetible.
import { AppError, clienteServicio, json, servir, type SupabaseClient } from "../_shared/http.ts";
import { esQr, secretoValido } from "../_shared/evolution.ts";
import { correccionQr, ESTADO_QR, type MensajeQr } from "../_shared/mensaje-qr.ts";
import { anotar, cerrado, conectado, guardarMensaje } from "../_shared/qr-conexion.ts";

interface Aviso { event?: string; instance?: string; data?: Record<string, unknown> }

async function conexion(db: SupabaseClient, i: string, d: Record<string, unknown>) {
  const codigo = Number(d.statusReason) || null;
  if (d.state === "open") await conectado(db, i, typeof d.wuid === "string" ? d.wuid.split(/[:@]/)[0] : null);
  // Solo avisa «close» cuando ya no va a reconectar.
  else if (d.state === "close") await cerrado(db, i, codigo);
  else if (d.state === "connecting") await anotar(db, i, "caida", null, codigo);
}

async function cambio(db: SupabaseClient, i: string, d: Record<string, unknown>, evento: string) {
  const { data: n, error } = await db.from("wa_numeros").select("empresa_id").eq("conexion_id", i).maybeSingle();
  if (error) throw error;
  if (!n) return;
  // Los ids por QR los pone quien escribe: siempre se busca dentro de la misma empresa.
  if (evento === "messages.update") {
    const id = String(d.keyId ?? ""), estado = ESTADO_QR[String(d.status)];
    if (!id || !estado || d.fromMe !== true) return;
    const detalle = estado === "fallido" ? "WhatsApp no pudo entregar el mensaje" : null;
    const { error: e } = await db.rpc("wa_estado", { p_externo: id, p_estado: estado, p_error: detalle, p_empresa: n.empresa_id });
    if (e) throw e;
    if (!detalle) return;
    const { error: e2 } = await db.from("whatsapp_log").update({ status: "error", error_detalle: detalle }).eq("mensaje_id", id).eq("empresa_id", n.empresa_id);
    if (e2) throw e2;
    return;
  }
  const c = evento === "messages.delete" ? (d.id ? { externo: String(d.id), texto: null } : null) : correccionQr(d);
  if (!c) return;
  const { error: e } = await db.rpc("wa_corregido", { p_externo: c.externo, p_texto: c.texto, p_empresa: n.empresa_id });
  if (e) throw e;
}

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const a = await req.json().catch(() => ({})) as Aviso;
  const i = String(a.instance ?? "");
  if (!esQr(i) || !await secretoValido(i, req.headers.get("x-finamec-secreto"))) throw new AppError("No autorizado", 401);
  const db = clienteServicio(), evento = (a.event ?? "").toLowerCase().replace(/_/g, "."), d = a.data ?? {};
  if (evento === "connection.update") await conexion(db, i, d);
  else if (evento === "messages.upsert") await guardarMensaje(db, i, d as MensajeQr, "celular");
  else if (evento === "send.message") await guardarMensaje(db, i, d as MensajeQr, "sistema");
  else if (["messages.update", "messages.edited", "messages.delete"].includes(evento)) await cambio(db, i, d, evento);
  return json({ ok: true });
});
