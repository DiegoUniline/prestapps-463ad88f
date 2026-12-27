// Envía a los teléfonos los avisos en cola. La llama la base al crearse un aviso.
// No recibe ni devuelve datos: llamarla de más solo adelanta lo que ya estaba en cola.
import { AppError, clienteServicio, json, servir } from "../_shared/http.ts";
import { APNS, enviarApns, type LlaveApns } from "../_shared/apns.ts";
import { enviarFcm, FCM, type LlaveFcm } from "../_shared/fcm.ts";
import { enviarAviso, type LlaveVapid } from "../_shared/webpush.ts";

interface Fila { suscripcion_id: string; endpoint: string; p256dh: string; auth: string; avisos: string[]; titulo: string; mensaje: string; link: string; sin_leer: number }

const CONTACTO = Deno.env.get("APP_URL") || "https://prestapps.diego-leon.workers.dev";

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const vapid = JSON.parse(Deno.env.get("VAPID_KEYS") || "null") as LlaveVapid | null;
  if (!vapid?.d) throw new AppError("Avisos sin configurar", 503);
  const apns = JSON.parse(Deno.env.get("APNS_LLAVE") || "null") as LlaveApns | null;
  const fcm = JSON.parse(Deno.env.get("FCM_LLAVE") || "null") as LlaveFcm | null;
  const db = clienteServicio();
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const { data, error } = await db.rpc("push_tomar");
    if (error) throw error;
    const filas = (data ?? []) as Fila[];
    if (!filas.length) break;
    const caducas: string[] = [];
    const listos = new Set<string>();
    const fallidos = new Set<string>();
    for (let i = 0; i < filas.length; i += 20) {
      await Promise.all(filas.slice(i, i + 20).map(async (f) => {
        const aviso = { titulo: f.titulo, mensaje: (f.mensaje ?? "").slice(0, 300), link: f.link, sin_leer: f.sin_leer };
        const r = f.endpoint.startsWith(APNS)
          ? apns ? await enviarApns(f.endpoint, aviso, apns) : "sin_llave" // sin llave no se acumulan en la cola
          : f.endpoint.startsWith(FCM) ? fcm ? await enviarFcm(f.endpoint, aviso, fcm) : "sin_llave"
          : await enviarAviso(f, { ...aviso, tag: f.avisos.length === 1 ? f.avisos[0] : "avisos" }, vapid, CONTACTO);
        if (r === "caduca") caducas.push(f.suscripcion_id);
        f.avisos.forEach((a) => (r === "falla" ? fallidos : listos).add(a));
      }));
    }
    // Lo que falló en todos los equipos se queda en cola y sale con el siguiente aviso.
    const quitar = [...listos];
    const { error: mal } = await db.rpc("push_listo", { p_avisos: quitar, p_caducas: caducas });
    if (mal) throw mal;
    if (fallidos.size && !quitar.length) break;
  }
  return json({});
});
