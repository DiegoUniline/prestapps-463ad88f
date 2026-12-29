// Asistente de WhatsApp.
//   Servidor: { conversacion_id, mensaje_id }  contesta un mensaje que acaba de llegar
//   Usuario:  { action: "probar", como: "yo"|"nuevo"|"cliente", cliente_id?, historial: [{ de, texto }] } → { texto, pase }
import { type Respuesta, repite, responder, type Turno } from "../_shared/asistente.ts";
import { hades } from "../_shared/hades.ts";
import { AppError, clienteServicio, despues, esServicio, exigirSesion, json, servir, type SupabaseClient } from "../_shared/http.ts";
import { enviarWa } from "../_shared/whatsapp.ts";
import { esQr, leidoYEscribiendo } from "../_shared/evolution.ts";

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Se espera por si la persona sigue escribiendo: solo se contesta el último mensaje. */
const ESPERA_MS = 8000;

async function correr(db: SupabaseClient, t: Turno): Promise<Respuesta> {
  let r: Respuesta = { ok: false, texto: "", pase: null, uso: [0, 0, 0] };
  try {
    r = await responder(db, t);
  } catch (e) {
    console.error("Asistente:", e instanceof Error ? e.message : e);
  }
  return r;
}
async function anotar(db: SupabaseClient, empresa: string, r: Respuesta, ok: boolean) {
  const { error } = await db.rpc("wa_ia_anotar", { p_empresa: empresa, p_ok: ok, p_entrada: r.uso[0], p_cache: r.uso[1], p_salida: r.uso[2] });
  if (error) console.error("Uso del asistente:", error.message);
}

async function contestar(db: SupabaseClient, conversacion_id: string, mensaje_id: string) {
  await pausa(ESPERA_MS);
  const { data, error } = await db.rpc("wa_ia_turno", { p_conversacion: conversacion_id, p_mensaje: mensaje_id });
  if (error) throw error;
  if (data.no) return;
  const t = data as Turno & { numero_id: string; conexion_id: string; externo_id: string };
  // Palomitas azules y «escribiendo…» (WhatsApp lo quita a los 25 s). Si falla no importa.
  const escribiendo = () => esQr(t.conexion_id) ? leidoYEscribiendo(t.conexion_id, t.telefono, t.externo_id) : hades("/mensajes/leido", { cuerpo: { conexion_id: t.conexion_id, mensaje_id: t.externo_id, escribiendo: true } }).catch(() => {});
  void escribiendo();
  const reloj = setInterval(escribiendo, 20_000);
  const r = await correr(db, t).finally(() => clearInterval(reloj));

  let enviado = false;
  if (r.ok && !repite(r.texto, t.historial)) {
    const { data: c } = await db.from("wa_conversaciones").select("atiende").eq("id", conversacion_id).single();
    if (c?.atiende !== "ia") return anotar(db, t.empresa_id, r, false); // una persona contestó mientras tanto
    const e = await enviarWa(db, t.conexion_id, { telefono: t.telefono, texto: r.texto }, true, {}, `finamec-ia-${mensaje_id}`);
    enviado = e.success;
    if (e.success) {
      const { error: e2 } = await db.rpc("wa_guardar_mensaje", { p: {
        numero_id: t.numero_id, telefono: t.telefono, direccion: "saliente", origen: "ia", texto: r.texto, externo_id: e.mensajeId ?? `ia-${mensaje_id}`,
      } });
      if (e2) console.error("Guardar respuesta:", e2.message);
    } else console.error("Enviar respuesta:", e.error);
  }
  await anotar(db, t.empresa_id, r, enviado);
  if (r.pase || !enviado) {
    const { error: e3 } = await db.rpc("wa_pasar", { p_conversacion: conversacion_id, p_motivo: r.pase?.motivo ?? "El asistente no pudo contestar", p_sugerencia: r.pase?.sugerencia || (enviado ? null : r.texto) || null });
    if (e3) throw e3;
  }
}

async function probar(req: Request, db: SupabaseClient, body: Record<string, unknown>) {
  const s = await exigirSesion(req, db);
  if (!s.admin) throw new AppError("Solo un administrador puede probar el asistente", 403);
  const historial = (Array.isArray(body.historial) ? body.historial : []).slice(-20)
    .map((m) => ({ de: m?.de === "asistente" ? "asistente" : "contacto", tipo: "texto", texto: String(m?.texto ?? "").slice(0, 1500), hora: "" }));
  if (!historial.at(-1)?.texto) throw new AppError("Escribe una pregunta");

  const [{ data: yo }, { data: cliente }, { data: perfil, error }] = await Promise.all([
    db.from("profiles").select("nombre_completo").eq("id", s.userId).single(),
    body.como === "cliente" ? s.db.from("clientes").select("nombre_completo, telefono, lada_pais").eq("id", body.cliente_id).eq("empresa_id", s.empresaId).maybeSingle() : { data: null },
    db.rpc("_wa_ia_perfil", { p_empresa: s.empresaId }),
  ]);
  if (error) throw error;
  if (body.como === "cliente" && !cliente?.telefono) throw new AppError("Elige un cliente que tenga teléfono");
  let telefono = "";
  if (cliente) {
    const { data: e } = await db.from("empresas").select("lada_pais").eq("id", s.empresaId).single();
    telefono = (await db.rpc("_wa_tel", { p_tel: cliente.telefono, p_lada: cliente.lada_pais || e?.lada_pais })).data ?? "";
  }
  const { data: hay } = await db.rpc("wa_ia_apartar", { p_empresa: s.empresaId });
  if (!hay || !perfil) throw new AppError("Tu empresa no tiene el asistente contratado o ya usó sus respuestas del mes", 409);
  const varios = telefono ? ((await db.rpc("_wa_clientes", { p_empresa: s.empresaId, p_telefono: telefono })).data ?? []).length > 1 : false;
  const r = await correr(db, {
    perfil, empresa_id: s.empresaId, telefono, varios, historial,
    tipo: cliente ? "cliente" : body.como === "nuevo" ? "desconocido" : "equipo",
    nombre: cliente?.nombre_completo ?? yo?.nombre_completo ?? "", usuario_id: s.userId,
  });
  await anotar(db, s.empresaId, r, r.ok);
  if (!r.ok) {
    // La llave de Gemini es de la plataforma: solo su dueño ve el motivo técnico.
    const dueno = r.falla ? (await s.db.rpc("is_super_admin")).data === true : false;
    throw new AppError(dueno ? r.falla! : "El asistente no pudo contestar. Intenta de nuevo.", 502);
  }
  return json({ texto: r.texto, pase: r.pase });
}

servir(async (req) => {
  const db = clienteServicio();
  const body = await req.json().catch(() => ({}));
  if (body.action === "probar") return await probar(req, db, body);
  if (!esServicio(req)) throw new AppError("No autorizado", 401);
  despues(contestar(db, String(body.conversacion_id), String(body.mensaje_id)));
  return json({ ok: true }, 202);
});
