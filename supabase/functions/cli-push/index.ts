// Envía a los teléfonos de los clientes los avisos y promociones en cola. La llama la base al crearse un aviso.
// No recibe ni devuelve datos: llamarla de más solo adelanta lo que ya estaba en cola.
import { AppError, clienteServicio, json, servir } from "../_shared/http.ts";
import { enviarAviso, type LlaveVapid } from "../_shared/webpush.ts";

interface Fila { aviso: string; equipo: string | null; endpoint: string; p256dh: string; auth: string; titulo: string; mensaje: string; link: string; letra: string; color: string; foto: string | null }
const FOTOS = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/promos/`;

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const vapid = JSON.parse(Deno.env.get("VAPID_KEYS") || "null") as LlaveVapid | null;
  if (!vapid?.d) throw new AppError("Avisos sin configurar", 503);
  const db = clienteServicio(), hasta = Date.now() + 100_000;
  while (Date.now() < hasta) {
    const { data, error } = await db.rpc("cli_push_tomar");
    if (error) throw error;
    const filas = (data ?? []) as Fila[];
    if (!filas.length) break;
    const enviados = new Set<string>(), fallidos = new Set<string>(), caducas: string[] = [];
    const conEquipo = filas.filter((f) => f.equipo);
    for (let i = 0; i < conEquipo.length; i += 40) {
      await Promise.all(conEquipo.slice(i, i + 40).map(async (f) => {
        const r = await enviarAviso(f, { titulo: f.titulo, mensaje: f.mensaje.slice(0, 300), link: f.link, tag: f.aviso, letra: f.letra, color: f.color, imagen: f.foto ? FOTOS + f.foto : undefined }, vapid, "https://finamec.com");
        if (r === "ok") enviados.add(f.aviso);
        else if (r === "caduca") caducas.push(f.equipo!);
        else fallidos.add(f.aviso);
      }));
    }
    // Lo que falló en todos sus equipos se queda en cola y sale con el siguiente aviso.
    const quitar = [...new Set(filas.map((f) => f.aviso))].filter((a) => !enviados.has(a) && !fallidos.has(a));
    const { error: mal } = await db.rpc("cli_push_listo", { p_enviados: [...enviados], p_quitar: quitar, p_caducas: caducas });
    if (mal) throw mal;
  }
  return json({});
});
