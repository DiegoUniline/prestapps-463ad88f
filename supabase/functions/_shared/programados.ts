// Mensajes de la bandeja que salen después: los programados y los que esperan a que WhatsApp se reconecte.
import { esQr } from "./evolution.ts";
import { adjuntar, type ArchivoWa, tipoMensaje } from "./medios.ts";
import { revisarTrasFallo } from "./qr-conexion.ts";
import type { MensajeWa } from "./whatsapp-hades.ts";
import { enviarWa, type Resultado } from "./whatsapp.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cada función trae su propia versión del cliente
type Db = any;

interface Programado {
  id: string; texto: string; creado_por: string | null; telefono: string; numero_id: string; conexion_id: string; ventana: boolean;
  archivo: ArchivoWa | null; responde_a: string | null; desde: string | null;
}

/** Manda los que ya tocan. Repetirlo no duplica: la clave del envío es la del programado y por QR se busca si ya había salido. */
export async function enviarProgramados(db: Db) {
  const { data, error } = await db.rpc("wa_programados_tomar", { p_limite: 20 });
  if (error) throw new Error(error.message);
  const caidos = new Map<string, string>();
  for (const p of (data ?? []) as Programado[]) {
    const caido = caidos.get(p.conexion_id);
    const r: Resultado = caido ? { success: false, error: caido, fallo: "desconectado" }
      : !p.ventana ? { success: false, error: "Pasaron 24 horas desde su último mensaje", permanente: true }
      : await mandar(db, p).catch((e) => ({ success: false, error: e instanceof Error ? e.message : "No se pudo enviar" }));
    if (r.success) {
      const { error: e1 } = await db.rpc("wa_guardar_mensaje", { p: {
        numero_id: p.numero_id, telefono: p.telefono, direccion: "saliente", origen: "persona", enviado_por: p.creado_por, texto: p.texto, externo_id: r.mensajeId ?? `prog-${p.id}`,
        tipo: p.archivo ? tipoMensaje(p.archivo.mime) : "texto", archivo: p.archivo, responde_a: p.responde_a,
      } });
      if (e1) console.error("[programados] guardar:", e1.message);
    }
    const esperar = r.fallo === "desconectado" || r.fallo === "limite";
    if (esperar && !caido) {
      // Los demás de ese número esperan también, para no perder el orden.
      caidos.set(p.conexion_id, r.error ?? "WhatsApp está desconectado.");
      if (r.fallo === "desconectado" && esQr(p.conexion_id)) revisarTrasFallo(db, p.conexion_id);
    }
    const { error: e2 } = await db.rpc("wa_programado_resultado", {
      p_programado: p.id, p_error: r.success ? null : r.error || "No se pudo enviar", p_reintentar: !r.permanente, p_esperar: esperar,
    });
    if (e2) console.error("[programados] resultado:", e2.message);
  }
}

async function mandar(db: Db, p: Programado) {
  const m: MensajeWa = { telefono: p.telefono, texto: p.texto, respondeA: p.responde_a, ...(p.archivo ? await adjuntar(db, p.archivo) : {}) };
  return await enviarWa(db, p.conexion_id, m, true, {}, `finamec-prog-${p.id}`, p.desde ?? undefined);
}
