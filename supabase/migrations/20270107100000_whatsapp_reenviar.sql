-- Lo que no salió por una desconexión se puede volver a mandar, y lo escrito en el chat espera a que WhatsApp vuelva.

ALTER TABLE public.whatsapp_log ADD COLUMN IF NOT EXISTS cola_id uuid;
ALTER TABLE public.whatsapp_log ADD COLUMN IF NOT EXISTS reenviado_at timestamptz;

-- Reenvía mensajes fallidos del historial. Repetirlo no manda dos veces.
CREATE OR REPLACE FUNCTION public.whatsapp_reenviar(p_logs uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_empresa uuid := get_user_empresa_id();
  l whatsapp_log;
  c whatsapp_cola;
  v_tel text;
  v_actual text;
  v_ruta text;
  v_motivo text;
  n integer := 0;
  v_omitidos jsonb := '[]';
BEGIN
  IF v_empresa IS NULL OR NOT tiene_permiso('whatsapp', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para reenviar mensajes'; END IF;
  FOR l IN SELECT * FROM whatsapp_log WHERE id = ANY(p_logs[1:100]) AND empresa_id = v_empresa ORDER BY created_at FOR UPDATE LOOP
    v_motivo := NULL; v_tel := l.telefono; c := NULL;
    IF l.cola_id IS NOT NULL THEN
      SELECT * INTO c FROM whatsapp_cola WHERE id = l.cola_id AND empresa_id = v_empresa FOR UPDATE;
    ELSE
      -- Los de antes no guardaban de qué fila venían.
      SELECT * INTO c FROM whatsapp_cola q
       WHERE q.empresa_id = v_empresa AND q.estado = 'error' AND q.tipo = l.tipo AND q.referencia_id IS NOT DISTINCT FROM l.referencia_id
         AND right(regexp_replace(q.telefono, '\D', '', 'g'), 10) = right(regexp_replace(l.telefono, '\D', '', 'g'), 10)
         AND q.created_at BETWEEN l.created_at - interval '4 days' AND l.created_at
       ORDER BY q.created_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    IF l.status <> 'error' THEN v_motivo := 'Ese mensaje sí se envió';
    ELSIF l.reenviado_at IS NOT NULL OR c.estado IN ('pendiente', 'enviando') THEN v_motivo := 'Ya se está reenviando';
    ELSIF c.estado = 'enviado' THEN v_motivo := 'Ese mensaje sí se envió';
    ELSIF l.tipo LIKE 'aviso%' AND l.created_at < now() - interval '20 hours' THEN v_motivo := 'Ese aviso ya pasó; el sistema manda uno nuevo cuando toca';
    ELSIF jsonb_typeof(c.datos->'cuotas') = 'array' AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(c.datos->'cuotas') x
          JOIN amortizacion a ON a.id = x::uuid AND a.status IN ('Pendiente', 'Parcial', 'Vencida')) THEN v_motivo := 'El cliente ya pagó';
    ELSIF c.pago_id IS NOT NULL AND EXISTS (SELECT 1 FROM pagos WHERE id = c.pago_id AND anulado) THEN v_motivo := 'Ese pago se anuló';
    ELSIF l.error_detalle LIKE '%"exists":false%' OR l.error_detalle LIKE '%no tiene WhatsApp%' THEN
      SELECT k.telefono INTO v_actual FROM prestamos p JOIN clientes k ON k.id = p.cliente_id WHERE p.id = l.referencia_id AND p.empresa_id = v_empresa;
      IF coalesce(length(regexp_replace(v_actual, '\D', '', 'g')), 0) NOT BETWEEN 8 AND 15
         OR right(regexp_replace(v_actual, '\D', '', 'g'), 10) = right(regexp_replace(l.telefono, '\D', '', 'g'), 10) THEN
        v_motivo := 'Ese número no tiene WhatsApp. Corrige el teléfono del cliente y vuelve a reenviar';
      ELSE v_tel := v_actual; END IF;
    END IF;

    -- Los recibos se vuelven a dibujar; los demás archivos se guardan dos días.
    IF v_motivo IS NULL AND c.media_url IS NOT NULL THEN
      v_ruta := split_part(split_part(c.media_url, '/object/public/empresa-assets/', 2), '?', 1);
      IF v_ruta LIKE 'temp-receipts/%' AND NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'empresa-assets' AND name = v_ruta) THEN
        IF c.media_tipo = 'file' OR btrim(coalesce(c.mensaje, '')) = '' THEN v_motivo := 'El archivo ya no está guardado. Mándalo otra vez desde el préstamo';
        ELSE c.media_url := NULL; c.media_tipo := NULL; END IF;
      END IF;
    ELSIF v_motivo IS NULL AND c.id IS NULL AND (l.tipo = 'documento' OR btrim(coalesce(l.mensaje, '')) = '') THEN
      v_motivo := 'El archivo ya no está guardado. Mándalo otra vez desde el préstamo';
    END IF;

    IF v_motivo IS NOT NULL THEN
      v_omitidos := v_omitidos || jsonb_build_object('id', l.id, 'motivo', v_motivo);
      CONTINUE;
    END IF;
    IF c.id IS NOT NULL THEN
      -- ultimo_error se queda: así el envío revisa primero si el intento anterior sí había salido.
      UPDATE whatsapp_cola SET estado = 'pendiente', intentos = 0, proximo_intento = now(), caduca_at = now() + interval '3 days',
             telefono = v_tel, media_url = c.media_url, media_tipo = c.media_tipo, creado_por = coalesce(creado_por, auth.uid())
       WHERE id = c.id;
    ELSE
      INSERT INTO whatsapp_cola (empresa_id, telefono, tipo, mensaje, referencia_id, creado_por)
      VALUES (v_empresa, v_tel, l.tipo, l.mensaje, l.referencia_id, auth.uid());
    END IF;
    UPDATE whatsapp_log SET reenviado_at = now() WHERE id = l.id;
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('reenviados', n, 'omitidos', v_omitidos);
END $function$;
REVOKE ALL ON FUNCTION public.whatsapp_reenviar(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_reenviar(uuid[]) TO authenticated, service_role;

-- El aviso llevaba a una página que no existe.
CREATE OR REPLACE FUNCTION public.trg_notif_whatsapp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status = 'error' AND NOT EXISTS (
       SELECT 1 FROM notificaciones WHERE empresa_id = NEW.empresa_id AND titulo IN ('WhatsApp falló', 'WhatsApp desconectado')
          AND created_at > now() - interval '1 hour') THEN
    PERFORM notif_emit_admins(NEW.empresa_id, 'WhatsApp falló',
      CASE WHEN NEW.error_detalle LIKE '%"exists":false%' THEN 'El ' || NEW.telefono || ' no tiene WhatsApp.'
           ELSE COALESCE(LEFT(NEW.error_detalle, 180), 'Error desconocido') END, 'error', '/whatsapp?tab=log');
  END IF;
  RETURN NEW;
END $function$;

-- Mensajes del chat en espera: pueden llevar archivo o responder a otro.
ALTER TABLE public.wa_programados ADD COLUMN IF NOT EXISTS archivo jsonb;
ALTER TABLE public.wa_programados ADD COLUMN IF NOT EXISTS responde_a text;
ALTER TABLE public.wa_programados ADD COLUMN IF NOT EXISTS desde timestamptz;
ALTER TABLE public.wa_programados DROP CONSTRAINT IF EXISTS wa_programados_texto_check;
ALTER TABLE public.wa_programados ADD CONSTRAINT wa_programados_texto_check CHECK (length(texto) <= 4000 AND (length(texto) >= 1 OR archivo IS NOT NULL));

CREATE OR REPLACE FUNCTION public.wa_programados_tomar(p_limite integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE x wa_programados; r jsonb;
BEGIN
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

-- p_esperar: WhatsApp está caído. No gasta intentos.
DROP FUNCTION IF EXISTS public.wa_programado_resultado(uuid, text, boolean);
CREATE OR REPLACE FUNCTION public.wa_programado_resultado(p_programado uuid, p_error text, p_reintentar boolean DEFAULT false, p_esperar boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE x wa_programados;
BEGIN
  UPDATE wa_programados SET error = left(p_error, 300), intentos = CASE WHEN p_esperar THEN greatest(0, intentos - 1) ELSE intentos END,
         estado = CASE WHEN p_error IS NULL THEN 'enviado' WHEN p_esperar OR (p_reintentar AND intentos < 5) THEN 'pendiente' ELSE 'fallido' END
   WHERE id = p_programado AND estado = 'enviando' RETURNING * INTO x;
  IF x.estado = 'fallido' THEN PERFORM public._wa_avisar(x.conversacion_id, 'No salió un mensaje programado', coalesce(nullif(x.texto, ''), 'Un archivo')); END IF;
END $function$;
REVOKE ALL ON FUNCTION public.wa_programado_resultado(uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wa_programado_resultado(uuid, text, boolean, boolean) TO service_role;

-- «Reintentar» en uno que ya se dio por perdido.
CREATE OR REPLACE FUNCTION public.wa_programado_reintentar(p_programado uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE x wa_programados;
BEGIN
  SELECT * INTO x FROM wa_programados WHERE id = p_programado;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ese mensaje ya no existe'; END IF;
  PERFORM public._wa_mia(x.conversacion_id, 'agregar');
  UPDATE wa_programados SET estado = 'pendiente', intentos = 0, error = NULL, desde = coalesce(desde, enviar_el), enviar_el = now()
   WHERE id = x.id AND estado = 'fallido';
END $function$;
REVOKE ALL ON FUNCTION public.wa_programado_reintentar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wa_programado_reintentar(uuid) TO authenticated, service_role;

-- El historial guarda de qué fila de la cola viene cada fallo.
CREATE OR REPLACE FUNCTION public.whatsapp_cola_claim(p_limit integer DEFAULT 50, p_empresa uuid DEFAULT NULL::uuid)
 RETURNS SETOF whatsapp_cola
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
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
