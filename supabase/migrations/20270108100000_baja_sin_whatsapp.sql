-- Una empresa dada de baja no manda WhatsApp automáticos: recibos, recordatorios, ofertas, invitaciones, programados ni asistente.

-- Mientras está de baja no se encola nada.
CREATE OR REPLACE FUNCTION public.trg_cola_empresa_baja()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM empresas WHERE id = NEW.empresa_id AND activa IS FALSE) THEN RETURN NULL; END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.trg_cola_empresa_baja() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS whatsapp_cola_empresa_baja ON public.whatsapp_cola;
CREATE TRIGGER whatsapp_cola_empresa_baja BEFORE INSERT ON public.whatsapp_cola FOR EACH ROW EXECUTE FUNCTION public.trg_cola_empresa_baja();

CREATE OR REPLACE FUNCTION public.whatsapp_cola_claim(p_limit integer DEFAULT 50, p_empresa uuid DEFAULT NULL::uuid)
 RETURNS SETOF whatsapp_cola
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Lo que una empresa dejó esperando al darla de baja no sale, ni al reactivarla.
  UPDATE whatsapp_cola w
     SET estado = 'error', ultimo_error = 'No se envió: la empresa está dada de baja'
    FROM empresas e
   WHERE e.id = w.empresa_id AND e.activa IS FALSE AND w.estado IN ('pendiente', 'enviando') AND w.proximo_intento <= now()
     AND (p_empresa IS NULL OR w.empresa_id = p_empresa);

  UPDATE whatsapp_cola
     SET estado = 'error', ultimo_error = coalesce(ultimo_error, 'Sin confirmación de envío')
   WHERE estado = 'enviando' AND proximo_intento <= now() AND intentos >= 6
     AND (p_empresa IS NULL OR empresa_id = p_empresa);

  -- El cliente pagó mientras el aviso esperaba: ya no se le cobra.
  UPDATE whatsapp_cola w
     SET estado = 'error', ultimo_error = 'No se envió: el cliente ya pagó'
   WHERE w.estado = 'pendiente' AND w.clave IS NOT NULL AND jsonb_typeof(w.datos->'cuotas') = 'array'
     AND (p_empresa IS NULL OR w.empresa_id = p_empresa)
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(w.datos->'cuotas') c
                       JOIN amortizacion a ON a.id = c::uuid AND a.status IN ('Pendiente', 'Parcial', 'Vencida'));

  -- Lo que esperó demasiado se registra como fallido, para que nadie crea que salió.
  WITH viejos AS (
    UPDATE whatsapp_cola w
       SET estado = 'error', ultimo_error = 'No se envió a tiempo. ' || coalesce(w.ultimo_error, '')
     WHERE w.estado = 'pendiente' AND coalesce(w.caduca_at, w.created_at + interval '3 days') <= now()
       AND (p_empresa IS NULL OR w.empresa_id = p_empresa)
    RETURNING w.*)
  INSERT INTO whatsapp_log (empresa_id, telefono, tipo, mensaje, status, error_detalle, referencia_id, cola_id)
  SELECT empresa_id, telefono, tipo, coalesce(mensaje, media_nombre, ''), 'error', ultimo_error, referencia_id, id FROM viejos;

  RETURN QUERY
  UPDATE whatsapp_cola q
     SET estado = 'enviando', intentos = q.intentos + 1, proximo_intento = now() + interval '10 minutes'
   WHERE q.id IN (
     SELECT w.id FROM whatsapp_cola w
      WHERE w.estado IN ('pendiente', 'enviando') AND w.proximo_intento <= now() AND w.intentos < 6
        AND (p_empresa IS NULL OR w.empresa_id = p_empresa)
      -- Los comprobantes salen antes que los avisos en lote.
      ORDER BY (w.clave IS NOT NULL), w.proximo_intento, w.created_at
      LIMIT GREATEST(1, LEAST(coalesce(p_limit, 50), 200))
      FOR UPDATE SKIP LOCKED)
  RETURNING q.*;
END $function$;

CREATE OR REPLACE FUNCTION public.wa_programados_tomar(p_limite integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE x wa_programados; r jsonb;
BEGIN
  UPDATE wa_programados p SET estado = 'cancelado', error = 'La empresa está dada de baja'
    FROM empresas e
   WHERE e.id = p.empresa_id AND e.activa IS FALSE AND p.enviar_el <= now()
     AND (p.estado = 'pendiente' OR (p.estado = 'enviando' AND p.tomado_at < now() - interval '10 minutes'));
  -- Un día sin conexión: ya no se manda solo, se avisa.
  FOR x IN UPDATE wa_programados SET estado = 'fallido', error = 'WhatsApp siguió desconectado por más de un día'
            WHERE estado = 'pendiente' AND enviar_el < now() - interval '24 hours' RETURNING * LOOP
    PERFORM public._wa_avisar(x.conversacion_id, 'No salió un mensaje', coalesce(nullif(x.texto, ''), 'Un archivo'));
  END LOOP;
  WITH t AS (
    UPDATE wa_programados SET estado = 'enviando', intentos = intentos + 1, tomado_at = now()
     WHERE id IN (SELECT p.id FROM wa_programados p JOIN wa_conversaciones c ON c.id = p.conversacion_id JOIN wa_numeros n ON n.id = c.numero_id
                   WHERE p.enviar_el <= now() AND n.estado = 'activo'
                     AND (p.estado = 'pendiente' OR (p.estado = 'enviando' AND p.tomado_at < now() - interval '10 minutes'))
                   ORDER BY p.enviar_el, p.created_at LIMIT p_limite FOR UPDATE OF p SKIP LOCKED)
    RETURNING *)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'texto', t.texto, 'creado_por', t.creado_por, 'telefono', c.telefono, 'numero_id', n.id,
           'archivo', t.archivo, 'responde_a', t.responde_a, 'desde', coalesce(t.desde, CASE WHEN t.intentos > 1 THEN t.enviar_el END),
           'conexion_id', n.conexion_id, 'conectado', true,
           'ventana', n.proveedor = 'qr' OR coalesce(c.ultimo_entrante_at > now() - interval '23 hours 50 minutes', false)) ORDER BY t.enviar_el, t.created_at), '[]')
    INTO r FROM t JOIN wa_conversaciones c ON c.id = t.conversacion_id JOIN wa_numeros n ON n.id = c.numero_id;
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION public.wa_ia_turno(p_conversacion uuid, p_mensaje uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c wa_conversaciones; m wa_mensajes;
BEGIN
  SELECT * INTO c FROM wa_conversaciones WHERE id = p_conversacion FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('no', 'no existe'); END IF;
  IF EXISTS (SELECT 1 FROM empresas WHERE id = c.empresa_id AND activa IS FALSE) THEN RETURN jsonb_build_object('no', 'empresa de baja'); END IF;
  SELECT * INTO m FROM wa_mensajes WHERE conversacion_id = c.id AND direccion <> 'nota' AND origen <> 'sistema' ORDER BY created_at DESC, orden DESC LIMIT 1;
  IF m.id IS DISTINCT FROM p_mensaje THEN RETURN jsonb_build_object('no', 'hay un mensaje más nuevo'); END IF;
  IF c.ia_mensaje_id = p_mensaje THEN RETURN jsonb_build_object('no', 'ya se atendió'); END IF;
  IF c.atiende <> 'ia' OR NOT public._wa_ia_encendida(c.empresa_id, c.numero_id, c.tipo, c.perfil_id) THEN RETURN jsonb_build_object('no', 'atiende una persona'); END IF;
  UPDATE wa_conversaciones SET ia_mensaje_id = p_mensaje WHERE id = c.id;
  -- 10 respuestas en 5 minutos: del otro lado hay otro bot.
  IF (SELECT count(*) FROM wa_mensajes WHERE conversacion_id = c.id AND origen = 'ia' AND created_at > now() - interval '5 minutes') >= 10 THEN
    PERFORM public.wa_pasar(c.id, 'El asistente contestó muchas veces seguidas; puede ser otro bot');
    RETURN jsonb_build_object('no', 'demasiadas respuestas');
  END IF;
  IF NOT public.wa_ia_apartar(c.empresa_id) THEN
    PERFORM public.wa_pasar(c.id, 'Se acabaron las respuestas del asistente de este mes');
    RETURN jsonb_build_object('no', 'sin respuestas');
  END IF;
  RETURN jsonb_build_object('perfil', public._wa_ia_perfil(c.empresa_id), 'empresa_id', c.empresa_id, 'numero_id', c.numero_id,
    'conexion_id', (SELECT conexion_id FROM wa_numeros WHERE id = c.numero_id), 'telefono', c.telefono, 'externo_id', m.externo_id,
    'tipo', c.tipo, 'nombre', c.nombre, 'usuario_id', c.perfil_id, 'pedido', c.espera_persona,
    'varios', c.tipo = 'cliente' AND c.cliente_id IS NULL,
    'historial', (SELECT jsonb_agg(jsonb_build_object('de', CASE WHEN h.direccion = 'entrante' THEN 'contacto' WHEN h.origen = 'ia' THEN 'asistente' WHEN h.origen = 'sistema' THEN 'aviso automático' ELSE 'persona del equipo' END,
                              'tipo', h.tipo, 'texto', left(h.texto, 1500), 'hora', to_char(h.created_at AT TIME ZONE 'America/Mexico_City', 'DD/MM HH24:MI')) ORDER BY h.created_at, h.orden)
                    FROM (SELECT * FROM wa_mensajes WHERE conversacion_id = c.id AND direccion <> 'nota' AND estado <> 'fallido' AND created_at > now() - interval '7 days'
                           ORDER BY created_at DESC, orden DESC LIMIT 24) h));
END $function$;
