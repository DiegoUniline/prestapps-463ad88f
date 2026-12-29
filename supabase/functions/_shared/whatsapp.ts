// Un solo camino para mandar WhatsApp, sea el oficial de Meta o por QR.
import type { Fallo } from "./whatsapp-proxy.ts";
import { enviarPorHades, type MensajeWa, type ResultadoWa } from "./whatsapp-hades.ts";
import { enviarPorQr, esQr } from "./evolution.ts";

export type Resultado = ResultadoWa & { fallo?: Fallo };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from(t: string): any };

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** El servidor avisa cada mensaje que sale: si ya está en la bandeja, no se repite. */
async function yaSalio(db: Db, conexion: string, m: MensajeWa, desde: string): Promise<string | null> {
  const { data } = await db.from("wa_mensajes").select("externo_id, wa_conversaciones!inner(telefono, wa_numeros!inner(conexion_id))")
    .eq("wa_conversaciones.wa_numeros.conexion_id", conexion).eq("wa_conversaciones.telefono", m.telefono.replace(/\D/g, "").replace(/^521(\d{10})$/, "52$1"))
    .eq("direccion", "saliente").eq("texto", m.texto || m.mediaNombre || "").gte("created_at", desde).limit(1);
  return data?.[0]?.externo_id ?? null;
}

export async function enviarWa(
  db: Db, conexion: string, m: MensajeWa, ventana: boolean, plantillas: Record<string, string>, clave: string,
  /** Si es un reintento: desde cuándo buscar si el anterior sí había salido. */
  antes?: string,
): Promise<Resultado> {
  if (!esQr(conexion)) return await enviarPorHades(conexion, m, ventana, plantillas, clave);
  // El reloj de WhatsApp va en segundos.
  const desde = new Date(Date.now() - 2000).toISOString();
  if (antes) {
    const id = await yaSalio(db, conexion, m, antes);
    if (id) return { success: true, error: null, mensajeId: id };
  }
  let r = await enviarPorQr(conexion, m);
  for (const espera of [1500, 4000]) {
    if (r.success || r.fallo !== "transitorio") break;
    if (r.dudoso) {
      await pausa(3000);
      const id = await yaSalio(db, conexion, m, desde);
      if (id) return { success: true, error: null, mensajeId: id };
      break; // repetirlo ya podría duplicarlo: lo decide la cola más tarde
    }
    await pausa(espera);
    r = await enviarPorQr(conexion, m);
  }
  return r;
}
