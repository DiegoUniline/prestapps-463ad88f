// Bandeja de WhatsApp: lo que escribe una persona desde el sistema. Los permisos son los del usuario (RLS).
//   { action: "enviar", conversacion_id, texto, archivo?: { nombre, tipo, datos(base64) }, clave }
//   { action: "contacto", conversacion_id }   plantilla para volver a escribirle a quien no ha escrito en 24 h
//   { action: "archivo", mensaje_id }         → { url } temporal del archivo de un mensaje
import { AppError, clienteServicio, exigirSesion, json, servir } from "../_shared/http.ts";
import { BUCKET, copiarMedio, extensionDe, mimeSeguro } from "../_shared/medios.ts";
import { enviarPorHades, type MensajeWa, PLANTILLAS } from "../_shared/whatsapp-hades.ts";

const MAX_ARCHIVO = 5 * 1024 * 1024;
const VENTANA_MS = (24 * 60 - 10) * 60_000;

servir(async (req) => {
  const db = clienteServicio();
  const sesion = await exigirSesion(req, db);
  const body = await req.json().catch(() => ({}));

  if (body.action === "archivo") {
    const { data: m } = await sesion.db.from("wa_mensajes").select("id, archivo").eq("id", body.mensaje_id).maybeSingle();
    if (!m?.archivo) throw new AppError("El archivo no existe", 404);
    if (m.archivo.url) return json({ url: m.archivo.url });
    const ruta = await copiarMedio(db, m.id).catch((e) => { console.error(e); return null; });
    if (!ruta) throw new AppError("WhatsApp ya no tiene este archivo", 404);
    const { data, error } = await db.storage.from(BUCKET).createSignedUrl(ruta, 3600);
    if (error) throw error;
    return json({ url: data.signedUrl });
  }
  if (body.action !== "enviar" && body.action !== "contacto") throw new AppError("Acción desconocida");

  const [{ data: c }, { data: puede }] = await Promise.all([
    sesion.db.from("wa_conversaciones").select("id, telefono, nombre, numero_id, ultimo_entrante_at").eq("id", body.conversacion_id).maybeSingle(),
    sesion.db.rpc("tiene_permiso", { p_module: "mensajes", p_action: "agregar" }),
  ]);
  if (!c || !puede) throw new AppError("No tienes acceso a esta conversación", 403);
  const { data: n, error: eN } = await db.from("wa_numeros").select("id, conexion_id, plantillas, estado").eq("id", c.numero_id).single();
  if (eN) throw eN;
  if (n.estado !== "activo") throw new AppError("Este número está desconectado de WhatsApp", 409);

  const abierta = !!c.ultimo_entrante_at && Date.now() - Date.parse(c.ultimo_entrante_at) < VENTANA_MS;
  const clave = typeof body.clave === "string" && /^[\w-]{8,64}$/.test(body.clave) ? body.clave : crypto.randomUUID();
  const m: MensajeWa = { telefono: c.telefono, texto: String(body.texto ?? "").trim().slice(0, 4000) };
  let archivo: Record<string, unknown> | null = null;
  let tipo = "texto";

  if (body.action === "contacto") {
    const { data: e } = await db.from("empresas").select("nombre").eq("id", sesion.empresaId).single();
    m.plantilla = "finamec_contacto";
    m.variables = [c.nombre.startsWith("+") ? "" : c.nombre, e?.nombre];
    m.texto = PLANTILLAS.finamec_contacto.texto.replace("{{1}}", c.nombre).replace("{{2}}", e?.nombre ?? "");
  } else {
    if (!abierta) throw new AppError("No te ha escrito en las últimas 24 horas. Mándale la plantilla para reabrir el chat.", 409);
    if (body.archivo?.datos) {
      const datos = Uint8Array.from(atob(String(body.archivo.datos)), (x) => x.charCodeAt(0));
      if (datos.length > MAX_ARCHIVO) throw new AppError("El archivo pesa más de 5 MB");
      const mime = mimeSeguro(body.archivo.tipo);
      if (mime === "application/octet-stream") throw new AppError("Ese tipo de archivo no se puede mandar");
      const nombre = String(body.archivo.nombre ?? "archivo").replace(/[^\p{L}\p{N}._ -]+/gu, "_").slice(0, 80);
      const ruta = `${sesion.empresaId}/${c.id}/${clave}.${extensionDe(mime)}`;
      const { error } = await db.storage.from(BUCKET).upload(ruta, datos, { contentType: mime, upsert: true });
      if (error) throw error;
      const { data: firmada, error: e2 } = await db.storage.from(BUCKET).createSignedUrl(ruta, 3600);
      if (e2) throw e2;
      const imagen = mime === "image/jpeg" || mime === "image/png";
      Object.assign(m, { mediaUrl: firmada.signedUrl, mediaTipo: imagen ? "image" : "file", mediaNombre: nombre });
      archivo = { ruta, mime, nombre };
      tipo = imagen ? "imagen" : "documento";
    } else if (!m.texto) throw new AppError("Escribe un mensaje");
  }

  const r = await enviarPorHades(n.conexion_id, m, body.action === "enviar", n.plantillas ?? {}, `finamec-chat-${clave}`);
  if (!r.success) throw new AppError(r.error || "WhatsApp no aceptó el mensaje", 502);
  const { data: guardado, error } = await db.rpc("wa_guardar_mensaje", { p: {
    numero_id: n.id, telefono: c.telefono, direccion: "saliente", origen: "persona", enviado_por: sesion.userId,
    externo_id: r.mensajeId ?? `local-${clave}`, tipo, texto: m.texto, archivo,
  } });
  if (error) throw error;
  return json(guardado);
});
