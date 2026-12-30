// Archivos de la bandeja: se copian de WhatsApp (que los borra) al almacén privado de FINAMEC.
import { esQr, medioQr } from "./evolution.ts";
import { hadesMedio } from "./hades.ts";
import type { SupabaseClient } from "./http.ts";

export const BUCKET = "wa-medios";

/** Formatos que se guardan con su tipo; los demás van como binario para que el navegador nunca los ejecute. */
const EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/3gpp": "3gp", "audio/aac": "aac", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/amr": "amr", "audio/ogg": "ogg",
  "application/pdf": "pdf", "text/plain": "txt", "application/msword": "doc", "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
export function mimeSeguro(tipo: string | null | undefined) {
  const m = (tipo ?? "").split(";")[0].trim().toLowerCase();
  return m in EXTENSION ? m : "application/octet-stream";
}
export const extensionDe = (mime: string) => EXTENSION[mime] ?? "bin";

/** Deja el archivo de un mensaje en el almacén y devuelve su ruta. Se puede repetir. */
export async function copiarMedio(db: SupabaseClient, mensajeId: string): Promise<string | null> {
  const { data: m, error } = await db.from("wa_mensajes")
    .select("id, empresa_id, archivo, wa_conversaciones(id, wa_numeros(conexion_id))").eq("id", mensajeId).single();
  if (error) throw error;
  if (m.archivo?.ruta) return m.archivo.ruta;
  const c = m.wa_conversaciones as unknown as { id: string; wa_numeros: { conexion_id: string } };
  if (!m.archivo?.id) return null;
  const conexion = c.wa_numeros.conexion_id;
  const { datos, tipo } = esQr(conexion) ? await medioQr(conexion, m.archivo.id) : await hadesMedio(m.archivo.id, conexion);
  const mime = mimeSeguro(tipo || m.archivo.mime);
  const ruta = `${m.empresa_id}/${c.id}/${m.id}.${extensionDe(mime)}`;
  const { error: e1 } = await db.storage.from(BUCKET).upload(ruta, datos, { contentType: mime, upsert: true });
  if (e1) throw e1;
  const { error: e2 } = await db.from("wa_mensajes").update({ archivo: { ...m.archivo, mime, ruta } }).eq("id", m.id);
  if (e2) throw e2;
  return ruta;
}

export interface ArchivoWa { ruta: string; mime: string; nombre: string }

/** Prepara un archivo de la bandeja para mandarlo. */
export async function adjuntar(db: SupabaseClient, { ruta, mime, nombre }: ArchivoWa) {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(ruta, 3600);
  if (error) throw error;
  const t = mime === "audio/ogg" ? "voz" : mime === "image/jpeg" || mime === "image/png" ? "image" : mime === "video/mp4" ? "video" : mime.startsWith("audio/") ? "audio" : "file";
  return { mediaUrl: data.signedUrl, mediaTipo: t, mediaNombre: nombre, mediaMime: mime };
}
export const tipoMensaje = (mime: string) =>
  mime === "image/jpeg" || mime === "image/png" ? "imagen" : mime === "video/mp4" ? "video" : mime.startsWith("audio/") ? "audio" : "documento";
