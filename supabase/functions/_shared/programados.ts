// Mensajes que alguien dejó programados desde la bandeja de WhatsApp.
import { enviarWa } from "./whatsapp.ts";

interface Programado {
  id: string; texto: string; creado_por: string | null; telefono: string; numero_id: string; conexion_id: string; conectado: boolean; ventana: boolean;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from(t: string): any; rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };

/** Manda los que ya tocan. Repetirlo no duplica: la clave del envío es la del programado. */
export async function enviarProgramados(db: Db) {
  const { data, error } = await db.rpc("wa_programados_tomar", { p_limite: 20 });
  if (error) throw new Error(error.message);
  for (const p of (data ?? []) as Programado[]) {
    const r = !p.conectado ? { success: false, error: "El número está desconectado de WhatsApp", permanente: false, mensajeId: null }
      : !p.ventana ? { success: false, error: "Pasaron 24 horas desde su último mensaje", permanente: true, mensajeId: null }
      : await enviarWa(db, p.conexion_id, { telefono: p.telefono, texto: p.texto }, true, {}, `finamec-prog-${p.id}`)
        .catch((e) => ({ success: false, error: e instanceof Error ? e.message : "No se pudo enviar", permanente: false, mensajeId: null }));
    if (r.success) {
      const { error: e1 } = await db.rpc("wa_guardar_mensaje", { p: {
        numero_id: p.numero_id, telefono: p.telefono, direccion: "saliente", origen: "persona", enviado_por: p.creado_por, texto: p.texto, externo_id: r.mensajeId ?? `prog-${p.id}`,
      } });
      if (e1) console.error("[programados] guardar:", e1.message);
    }
    const { error: e2 } = await db.rpc("wa_programado_resultado", { p_programado: p.id, p_error: r.success ? null : r.error || "No se pudo enviar", p_reintentar: !r.permanente });
    if (e2) console.error("[programados] resultado:", e2.message);
  }
}
