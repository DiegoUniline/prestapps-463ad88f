// Bandeja de WhatsApp: lo que escribe una persona desde el sistema. Los permisos son los del usuario (RLS).
//   { action: "enviar", conversacion_id, texto, archivo?: { nombre, tipo, datos(base64) }, responde_a?: mensaje_id, clave, desde?: ISO si es un reintento }
//   { action: "reaccionar", conversacion_id, mensaje_id, emoji }   emoji vacío quita la reacción
//   { action: "contacto", conversacion_id }   plantilla para volver a escribirle a quien no ha escrito en 24 h
//   { action: "archivo", mensaje_id }         → { url } temporal del archivo de un mensaje
import { AppError, clienteServicio, exigirSesion, json, servir } from "../_shared/http.ts";
import { esQr, EvolutionError, reaccionarPorQr } from "../_shared/evolution.ts";
import { hadesSubir, HadesError } from "../_shared/hades.ts";
import { adjuntar, type ArchivoWa, BUCKET, copiarMedio, extensionDe, mimeSeguro, tipoMensaje } from "../_shared/medios.ts";
import { type MensajeWa, PLANTILLAS, reaccionarPorHades } from "../_shared/whatsapp-hades.ts";
import { enviarWa } from "../_shared/whatsapp.ts";
import { revisarTrasFallo } from "../_shared/qr-conexion.ts";

const MAX_ARCHIVO = 15 * 1024 * 1024;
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
  if (!["enviar", "contacto", "reaccionar"].includes(body.action)) throw new AppError("Acción desconocida");

  const [{ data: c }, { data: puede }] = await Promise.all([
    sesion.db.from("wa_conversaciones").select("id, telefono, nombre, numero_id, ultimo_entrante_at").eq("id", body.conversacion_id).maybeSingle(),
    sesion.db.rpc("tiene_permiso", { p_module: "mensajes", p_action: "agregar" }),
  ]);
  if (!c || !puede) throw new AppError("No tienes acceso a esta conversación", 403);
  const { data: n, error: eN } = await db.from("wa_numeros").select("id, conexion_id, plantillas, estado").eq("id", c.numero_id).single();
  if (eN) throw eN;
  // La regla de las 24 horas es de Meta: por QR no existe.
  const qr = esQr(n.conexion_id), conectado = n.estado === "activo";
  if (!conectado && !(qr && body.action === "enviar")) throw new AppError("Este número está desconectado de WhatsApp", 409);
  const abierta = qr || !!c.ultimo_entrante_at && Date.now() - Date.parse(c.ultimo_entrante_at) < VENTANA_MS;
  // El mensaje que se contesta o al que se reacciona, solo si es de este chat y WhatsApp lo conoce.
  const pedido = body.action === "reaccionar" ? body.mensaje_id : body.responde_a;
  let externo: string | null = null, mio = false;
  if (pedido) {
    const { data: q } = await sesion.db.from("wa_mensajes").select("externo_id, direccion").eq("id", pedido).eq("conversacion_id", c.id).neq("direccion", "nota").maybeSingle();
    if (q?.externo_id && !/^(local|prog|ia)-/.test(q.externo_id)) {
      externo = q.externo_id;
      mio = q.direccion === "saliente";
    }
  }
  if (body.action === "reaccionar") {
    if (!externo) throw new AppError("No se puede reaccionar a este mensaje");
    if (!abierta) throw new AppError("Pasaron 24 horas desde su último mensaje: WhatsApp ya no deja reaccionar", 409);
    const emoji = String(body.emoji ?? "").slice(0, 16);
    await (qr ? reaccionarPorQr(n.conexion_id, c.telefono, externo, mio, emoji) : reaccionarPorHades(n.conexion_id, c.telefono, externo, emoji)).catch((e) => {
      throw e instanceof HadesError || e instanceof EvolutionError ? new AppError(e.message, 502) : e;
    });
    const { error } = await db.rpc("wa_reaccion", { p_externo: externo, p_emoji: emoji, p_lado: "negocio", p_empresa: sesion.empresaId });
    if (error) throw error;
    return json({ ok: true });
  }

  const inicio = Date.now() - 2000;
  const clave = typeof body.clave === "string" && /^[\w-]{8,64}$/.test(body.clave) ? body.clave : crypto.randomUUID();
  const m: MensajeWa = { telefono: c.telefono, texto: String(body.texto ?? "").trim().slice(0, 4000), respondeA: externo };
  let archivo: ArchivoWa | null = null;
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
      if (datos.length > MAX_ARCHIVO) throw new AppError("El archivo pesa más de 15 MB");
      const mime = mimeSeguro(body.archivo.tipo);
      if (mime === "application/octet-stream") throw new AppError("Ese tipo de archivo no se puede mandar");
      const nombre = String(body.archivo.nombre ?? "archivo").replace(/[^\p{L}\p{N}._ -]+/gu, "_").slice(0, 80);
      const ruta = `${sesion.empresaId}/${c.id}/${clave}.${extensionDe(mime)}`;
      const { error } = await db.storage.from(BUCKET).upload(ruta, datos, { contentType: mime, upsert: true });
      if (error) throw error;
      archivo = { ruta, mime, nombre };
      if (mime === "audio/ogg" && !qr) {
        tipo = "audio";
        m.texto = "";
        m.vozId = await hadesSubir(n.conexion_id, datos, nombre, mime).catch((e) => {
          throw e instanceof HadesError ? new AppError(e.message, 502) : e;
        });
      } else {
        tipo = tipoMensaje(mime);
        if (tipo === "audio") m.texto = "";
        Object.assign(m, await adjuntar(db, archivo));
      }
    } else if (!m.texto) throw new AppError("Escribe un mensaje");
  }

  // Al reintentar: desde cuándo buscar si la vez anterior sí había salido.
  const desde = Date.parse(body.desde ?? "") > Date.now() - 86_400_000 ? new Date(body.desde).toISOString() : undefined;
  const espera = qr && body.action === "enviar" && /^[0-9a-f-]{36}$/.test(clave);
  if (espera && desde) {
    const { data: ya } = await db.from("wa_programados").select("id").eq("id", clave).maybeSingle();
    if (ya) return json({ en_espera: true });
  }
  const r = !conectado ? { success: false, error: "WhatsApp está desconectado.", permanente: false, mensajeId: null }
    : await enviarWa(db, n.conexion_id, m, body.action === "enviar", n.plantillas ?? {}, `finamec-chat-${clave}`, desde);
  // Por QR lo pasajero no se pierde: espera su turno y sale solo cuando WhatsApp vuelve.
  if (!r.success && espera && !r.permanente) {
    const { error } = await db.from("wa_programados").upsert({
      id: clave, empresa_id: sesion.empresaId, conversacion_id: c.id, texto: m.texto, archivo, responde_a: externo,
      enviar_el: new Date().toISOString(), desde: desde ?? new Date(inicio).toISOString(), creado_por: sesion.userId, error: r.error,
    }, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
    if (conectado) revisarTrasFallo(db, n.conexion_id);
    return json({ en_espera: true });
  }
  if (!r.success) throw new AppError(r.error || "WhatsApp no aceptó el mensaje", 502);
  const { data: guardado, error } = await db.rpc("wa_guardar_mensaje", { p: {
    numero_id: n.id, telefono: c.telefono, direccion: "saliente", origen: "persona", enviado_por: sesion.userId,
    externo_id: r.mensajeId ?? `local-${clave}`, responde_a: externo, tipo, texto: m.texto, archivo,
  } });
  if (error) throw error;
  return json(guardado);
});
