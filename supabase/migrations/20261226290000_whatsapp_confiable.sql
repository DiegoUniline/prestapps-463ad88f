-- WhatsApp confiable: los avisos de cobranza pasan por la cola, una desconexión pausa los envíos de la
-- empresa sin gastar intentos, lo que ya no sirve no se envía y los administradores reciben un solo aviso.

ALTER TABLE public.whatsapp_cola
  ADD COLUMN IF NOT EXISTS clave text,
  ADD COLUMN IF NOT EXISTS caduca_at timestamptz;

-- Una fila por aviso, teléfono y día: repetir el envío no duplica mensajes.
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_cola_clave_uidx ON public.whatsapp_cola (empresa_id, clave);

-- ── Encolar avisos ─────────────────────────────────────
-- p_filas: [{telefono, mensaje, referencia_id, datos}]. Devuelve los teléfonos que quedaron en la cola.
CREATE OR REPLACE FUNCTION public.whatsapp_cola_avisos(p_empresa uuid, p_tipo text, p_dia date, p_filas jsonb)
RETURNS SETOF text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $$
  INSERT INTO whatsapp_cola AS q (empresa_id, telefono, tipo, mensaje, referencia_id, datos, clave, caduca_at, creado_por)
  SELECT DISTINCT ON (f.telefono) p_empresa, f.telefono, p_tipo, f.mensaje, f.referencia_id, f.datos,
         p_tipo || ':' || f.telefono || ':' || p_dia, now() + interval '8 hours', NULL
    FROM jsonb_to_recordset(p_filas) f(telefono text, mensaje text, referencia_id uuid, datos jsonb)
   WHERE length(f.telefono) BETWEEN 6 AND 32 AND btrim(coalesce(f.mensaje, '')) <> ''
   ORDER BY f.telefono
  ON CONFLICT (empresa_id, clave) DO UPDATE
     SET estado = 'pendiente', intentos = 0, ultimo_error = NULL, proximo_intento = now(), caduca_at = EXCLUDED.caduca_at,
         mensaje = EXCLUDED.mensaje, datos = EXCLUDED.datos
   WHERE q.estado = 'error'
  RETURNING q.telefono
$$;

-- ── Reclamar ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.whatsapp_cola_claim(p_limit integer DEFAULT 50, p_empresa uuid DEFAULT NULL::uuid)
RETURNS SETOF public.whatsapp_cola
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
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
  INSERT INTO whatsapp_log (empresa_id, telefono, tipo, mensaje, status, error_detalle, referencia_id)
  SELECT empresa_id, telefono, tipo, coalesce(mensaje, media_nombre, ''), 'error', ultimo_error, referencia_id FROM viejos;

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
END $$;

-- ── Pausar por desconexión ─────────────────────────────
-- Todo lo pendiente de la empresa espera; no cuenta como intento.
CREATE OR REPLACE FUNCTION public.whatsapp_cola_pausar(p_empresa uuid, p_ids uuid[], p_error text, p_minutos integer DEFAULT 10)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_hasta timestamptz := now() + make_interval(mins => GREATEST(1, LEAST(coalesce(p_minutos, 10), 120)));
  n integer;
BEGIN
  UPDATE whatsapp_cola
     SET estado = 'pendiente', intentos = CASE WHEN estado = 'enviando' THEN GREATEST(0, intentos - 1) ELSE intentos END,
         proximo_intento = GREATEST(proximo_intento, v_hasta), ultimo_error = left(p_error, 1000)
   WHERE empresa_id = p_empresa AND (estado = 'pendiente' OR (estado = 'enviando' AND id = ANY(p_ids)));
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE whatsapp_cola SET proximo_intento = v_hasta WHERE id = ANY(p_ids) AND empresa_id = p_empresa AND estado = 'pendiente';

  IF NOT EXISTS (SELECT 1 FROM notificaciones WHERE empresa_id = p_empresa AND titulo = 'WhatsApp desconectado'
                    AND created_at > now() - interval '6 hours') THEN
    PERFORM notif_emit_admins(p_empresa, 'WhatsApp desconectado',
      p_error || ' Hay ' || n || CASE WHEN n = 1 THEN ' mensaje' ELSE ' mensajes' END || ' en espera.', 'error', '/whatsapp-config');
  END IF;
  RETURN n;
END $$;

-- ── Un solo aviso por racha de errores ─────────────────
CREATE OR REPLACE FUNCTION public.trg_notif_whatsapp()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.status = 'error' AND NOT EXISTS (
       SELECT 1 FROM notificaciones WHERE empresa_id = NEW.empresa_id AND titulo IN ('WhatsApp falló', 'WhatsApp desconectado')
          AND created_at > now() - interval '1 hour') THEN
    PERFORM notif_emit_admins(NEW.empresa_id, 'WhatsApp falló',
      COALESCE(LEFT(NEW.error_detalle, 180), 'Error desconocido'), 'error', '/whatsapp-config');
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.whatsapp_cola_avisos(uuid,text,date,jsonb)', 'public.whatsapp_cola_claim(integer,uuid)',
                           'public.whatsapp_cola_pausar(uuid,uuid[],text,integer)', 'public.trg_notif_whatsapp()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
