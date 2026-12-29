-- WhatsApp por QR conectado directo (Evolution), junto al oficial de Meta. Cada número elige el suyo.

ALTER TABLE public.wa_numeros
  ADD COLUMN IF NOT EXISTS proveedor text NOT NULL DEFAULT 'oficial' CHECK (proveedor IN ('oficial', 'qr')),
  ADD COLUMN IF NOT EXISTS detalle text,
  ADD COLUMN IF NOT EXISTS conectado_at timestamptz,
  ADD COLUMN IF NOT EXISTS revisado_at timestamptz,
  -- Número con el que FINAMEC manda códigos y avisos propios.
  ADD COLUMN IF NOT EXISTS sistema boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS wa_numeros_sistema_uq ON public.wa_numeros (sistema) WHERE sistema;

-- Cada vez que un número por QR se queda sin conexión. hasta NULL = sigue caído.
CREATE TABLE IF NOT EXISTS public.wa_caidas (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  numero_id  uuid NOT NULL REFERENCES public.wa_numeros (id) ON DELETE CASCADE,
  desde      timestamptz NOT NULL DEFAULT now(),
  hasta      timestamptz,
  codigo     integer,
  avisada    boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_caidas_abierta_uq ON public.wa_caidas (numero_id) WHERE hasta IS NULL;
CREATE INDEX IF NOT EXISTS wa_caidas_numero_idx ON public.wa_caidas (numero_id, desde DESC);
ALTER TABLE public.wa_caidas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_caidas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wa_caidas TO service_role;

-- Siempre hay un principal, y de preferencia uno conectado que no sea de un cobrador.
CREATE OR REPLACE FUNCTION public._wa_principal(p_empresa uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = p_empresa AND principal AND estado = 'activo')
     AND EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = p_empresa AND estado = 'activo') THEN
    UPDATE wa_numeros SET principal = false WHERE empresa_id = p_empresa AND principal;
    UPDATE wa_numeros SET principal = true WHERE id = (
      SELECT id FROM wa_numeros WHERE empresa_id = p_empresa AND estado = 'activo' ORDER BY cobrador_id IS NOT NULL, created_at LIMIT 1);
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.wa_estado(text, text, text);
DROP FUNCTION IF EXISTS public.wa_reaccion(text, text, text);
DROP FUNCTION IF EXISTS public.wa_corregido(text, text);
DROP FUNCTION IF EXISTS public.whatsapp_cola_pausar(uuid, uuid[], text, integer);

CREATE OR REPLACE FUNCTION public.wa_sincronizar_numeros(p_empresa uuid, p_conexiones jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE x record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('wa_num_' || p_empresa));
  FOR x IN SELECT * FROM jsonb_to_recordset(p_conexiones) t(id text, numero text, estado text) LOOP
    UPDATE wa_numeros SET numero = coalesce(x.numero, numero), estado = x.estado WHERE conexion_id = x.id AND empresa_id = p_empresa;
    CONTINUE WHEN FOUND;
    CONTINUE WHEN x.estado <> 'activo';
    UPDATE wa_numeros SET conexion_id = x.id, estado = x.estado, plantillas = '{}', proveedor = 'oficial', detalle = NULL
     WHERE id = (SELECT id FROM wa_numeros WHERE empresa_id = p_empresa AND public._wa_tel(numero, '52') = public._wa_tel(x.numero, '52')
                    AND (proveedor = 'oficial' OR estado = 'desconectado')
                    AND conexion_id NOT IN (SELECT y->>'id' FROM jsonb_array_elements(p_conexiones) y) LIMIT 1);
    CONTINUE WHEN FOUND;
    INSERT INTO wa_numeros (empresa_id, conexion_id, numero, nombre, estado)
    VALUES (p_empresa, x.id, x.numero, 'Número ' || (SELECT count(*) + 1 FROM wa_numeros WHERE empresa_id = p_empresa), x.estado)
    ON CONFLICT (conexion_id) DO NOTHING;
  END LOOP;
  UPDATE wa_numeros SET estado = 'desconectado'
   WHERE empresa_id = p_empresa AND proveedor = 'oficial' AND conexion_id NOT IN (SELECT y->>'id' FROM jsonb_array_elements(p_conexiones) y);
  PERFORM public._wa_principal(p_empresa);
END $function$;

CREATE OR REPLACE FUNCTION public.wa_numero_para(p_empresa uuid, p_telefono text, p_referencia uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public._wa_tel(p_telefono, (SELECT lada_pais FROM empresas WHERE id = p_empresa)) AS tel),
  cob AS (
    SELECT coalesce(p.cobrador_id, r.cobrador_id) AS id
      FROM prestamos p LEFT JOIN rutas r ON r.id = p.ruta_id
     WHERE p.empresa_id = p_empresa AND coalesce(p.cobrador_id, r.cobrador_id) IS NOT NULL
       AND (p.id = p_referencia OR p.id = (SELECT prestamo_id FROM pagos WHERE id = p_referencia) OR p.cliente_id = ANY (public._wa_clientes(p_empresa, (SELECT tel FROM t))))
     ORDER BY (p.id = p_referencia) IS TRUE DESC, p.estado::text IN ('Activo', 'Al día', 'Vencido') DESC, p.created_at DESC LIMIT 1)
  SELECT jsonb_build_object('id', n.id, 'conexion_id', n.conexion_id, 'plantillas', n.plantillas, 'proveedor', n.proveedor,
           -- Con margen, por si se cierra mientras viaja el mensaje.
           'ventana', n.proveedor = 'qr' OR EXISTS (SELECT 1 FROM wa_conversaciones c, t WHERE c.numero_id = n.id AND c.telefono = t.tel AND c.ultimo_entrante_at > now() - interval '23 hours 50 minutes'))
    FROM wa_numeros n
   WHERE n.empresa_id = p_empresa AND (n.estado = 'activo' OR n.principal)
     AND (n.principal OR n.cobrador_id = (SELECT id FROM cob))
   ORDER BY n.estado = 'activo' DESC, n.principal LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.wa_numero_guardar(p_id uuid, p_nombre text, p_cobrador uuid, p_principal boolean, p_ia boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_emp uuid := public.get_user_empresa_id(); v_otro text;
BEGIN
  IF NOT public.tiene_permiso('whatsapp', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM wa_numeros WHERE id = p_id AND empresa_id = v_emp) THEN RAISE EXCEPTION 'Ese número no existe' USING ERRCODE = '42501'; END IF;
  IF p_cobrador IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_cobrador AND empresa_id = v_emp AND coalesce(activo, true)) THEN RAISE EXCEPTION 'Esa persona no es de tu empresa'; END IF;
  SELECT coalesce(nombre, numero) INTO v_otro FROM wa_numeros WHERE cobrador_id = p_cobrador AND id <> p_id;
  IF FOUND THEN RAISE EXCEPTION 'Ya tiene asignado el número «%»', v_otro; END IF;
  IF p_principal AND NOT EXISTS (SELECT 1 FROM wa_numeros WHERE id = p_id AND (principal OR estado = 'activo')) THEN RAISE EXCEPTION 'Conecta el número antes de hacerlo principal'; END IF;
  IF p_principal THEN UPDATE wa_numeros SET principal = false WHERE empresa_id = v_emp AND principal AND id <> p_id; END IF;
  -- Para quitar el principal hay que elegir otro.
  UPDATE wa_numeros SET nombre = coalesce(nullif(left(btrim(p_nombre), 40), ''), nombre), cobrador_id = p_cobrador, principal = principal OR p_principal, ia_activa = p_ia WHERE id = p_id;
  UPDATE hades_config h SET wa_conexion_id = n.conexion_id, wa_numero = n.numero, wa_estado = n.estado, plantillas = n.plantillas
    FROM wa_numeros n WHERE n.empresa_id = v_emp AND n.principal AND n.proveedor = 'oficial' AND h.empresa_id = v_emp;
END $function$;

CREATE OR REPLACE FUNCTION public.wa_panel()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'ia', coalesce((SELECT contratada AND activa FROM wa_ia WHERE empresa_id = public.get_user_empresa_id()), false),
    'asistente', (SELECT nombre FROM wa_ia WHERE empresa_id = public.get_user_empresa_id()),
    'numeros', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'nombre', n.nombre, 'numero', n.numero, 'estado', n.estado, 'proveedor', n.proveedor, 'cobrador_id', n.cobrador_id, 'principal', n.principal, 'contacto', n.plantillas->>'finamec_contacto')
                         ORDER BY n.principal DESC, n.created_at), '[]') FROM wa_numeros n WHERE n.estado <> 'conectando' AND n.id = ANY (public._wa_mis_numeros())))
$function$;

CREATE OR REPLACE FUNCTION public.wa_programados_tomar(p_limite integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH t AS (
    UPDATE wa_programados SET estado = 'enviando', intentos = intentos + 1, tomado_at = now()
     WHERE id IN (SELECT id FROM wa_programados
                   WHERE enviar_el <= now() AND (estado = 'pendiente' OR (estado = 'enviando' AND tomado_at < now() - interval '10 minutes'))
                   ORDER BY enviar_el LIMIT p_limite FOR UPDATE SKIP LOCKED)
    RETURNING *)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'texto', t.texto, 'creado_por', t.creado_por, 'telefono', c.telefono, 'numero_id', n.id,
           'conexion_id', n.conexion_id, 'conectado', n.estado = 'activo', 'ventana', n.proveedor = 'qr' OR coalesce(c.ultimo_entrante_at > now() - interval '23 hours 50 minutes', false))), '[]')
    FROM t JOIN wa_conversaciones c ON c.id = t.conversacion_id JOIN wa_numeros n ON n.id = c.numero_id
$function$;

CREATE OR REPLACE FUNCTION public.wa_programar(p_id uuid, p_texto text, p_cuando timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c wa_conversaciones := public._wa_mia(p_id, 'agregar'); v_id uuid;
BEGIN
  IF btrim(coalesce(p_texto, '')) = '' THEN RAISE EXCEPTION 'Escribe el mensaje'; END IF;
  IF p_cuando IS NULL OR p_cuando <= now() THEN RAISE EXCEPTION 'Elige una hora que no haya pasado'; END IF;
  IF p_cuando > now() + interval '90 days' THEN RAISE EXCEPTION 'Elige una fecha dentro de los próximos 90 días'; END IF;
  IF (SELECT proveedor FROM wa_numeros WHERE id = c.numero_id) = 'oficial' AND p_cuando > coalesce(c.ultimo_entrante_at, '-infinity') + interval '23 hours 45 minutes' THEN
    RAISE EXCEPTION 'WhatsApp solo deja escribir hasta 24 horas después de su último mensaje. Elige una hora antes';
  END IF;
  INSERT INTO wa_programados (empresa_id, conversacion_id, texto, enviar_el, creado_por)
  VALUES (c.empresa_id, c.id, left(btrim(p_texto), 4000), p_cuando, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.whatsapp_cola_pausar(p_empresa uuid, p_ids uuid[], p_error text, p_minutos integer DEFAULT 10, p_solo_ids boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_hasta timestamptz := now() + make_interval(mins => GREATEST(1, LEAST(coalesce(p_minutos, 10), 120)));
  n integer;
BEGIN
  UPDATE whatsapp_cola
     SET estado = 'pendiente', intentos = CASE WHEN estado = 'enviando' THEN GREATEST(0, intentos - 1) ELSE intentos END,
         proximo_intento = GREATEST(proximo_intento, v_hasta), ultimo_error = left(p_error, 1000)
   WHERE empresa_id = p_empresa AND ((estado = 'pendiente' AND NOT p_solo_ids) OR (estado = 'enviando' AND id = ANY(p_ids)));
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE whatsapp_cola SET proximo_intento = v_hasta WHERE id = ANY(p_ids) AND empresa_id = p_empresa AND estado = 'pendiente';

  -- Por QR avisa wa_qr_evento, solo si la caída dura.
  IF p_solo_ids THEN RETURN n; END IF;
  IF NOT EXISTS (SELECT 1 FROM notificaciones WHERE empresa_id = p_empresa AND titulo = 'WhatsApp desconectado'
                    AND created_at > now() - interval '6 hours') THEN
    PERFORM notif_emit_admins(p_empresa, 'WhatsApp desconectado',
      p_error || ' Hay ' || n || CASE WHEN n = 1 THEN ' mensaje' ELSE ' mensajes' END || ' en espera.', 'error', '/whatsapp');
  END IF;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.wa_estado(p_externo text, p_estado text, p_error text DEFAULT NULL::text, p_empresa uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE wa_mensajes SET estado = p_estado, error = p_error
   WHERE externo_id = p_externo AND (p_empresa IS NULL OR empresa_id = p_empresa) AND direccion = 'saliente'
     AND array_position(ARRAY['pendiente', 'enviado', 'fallido', 'entregado', 'leido'], p_estado) > array_position(ARRAY['pendiente', 'enviado', 'fallido', 'entregado', 'leido'], estado)
$function$;

CREATE OR REPLACE FUNCTION public.wa_reaccion(p_externo text, p_emoji text, p_lado text, p_empresa uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_emoji text := nullif(left(coalesce(p_emoji, ''), 16), '');
BEGIN
  UPDATE wa_mensajes SET reaccion_cliente = CASE WHEN p_lado = 'cliente' THEN v_emoji ELSE reaccion_cliente END,
         reaccion_negocio = CASE WHEN p_lado = 'negocio' THEN v_emoji ELSE reaccion_negocio END
   WHERE externo_id = p_externo AND (p_empresa IS NULL OR empresa_id = p_empresa);
  -- Tocar la conversación avisa a las pantallas abiertas.
  UPDATE wa_conversaciones SET no_leidos = no_leidos WHERE id IN (SELECT conversacion_id FROM wa_mensajes WHERE externo_id = p_externo AND (p_empresa IS NULL OR empresa_id = p_empresa));
END $function$;

CREATE OR REPLACE FUNCTION public.wa_corregido(p_externo text, p_texto text, p_empresa uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE wa_mensajes SET eliminado_at = CASE WHEN p_texto IS NULL THEN coalesce(eliminado_at, now()) ELSE eliminado_at END,
         texto = coalesce(left(p_texto, 8000), texto) WHERE externo_id = p_externo AND (p_empresa IS NULL OR empresa_id = p_empresa);
  UPDATE wa_conversaciones SET no_leidos = no_leidos WHERE id IN (SELECT conversacion_id FROM wa_mensajes WHERE externo_id = p_externo AND (p_empresa IS NULL OR empresa_id = p_empresa));
END $function$;


/* Lo que pasa con la conexión de un número por QR:
   'conectado'  quedó en línea (p_numero = teléfono que escaneó)
   'caida'      se cortó y se está reconectando solo
   'cerrado'    WhatsApp cerró la sesión: hay que volver a escanear */
CREATE OR REPLACE FUNCTION public.wa_qr_evento(p_instancia text, p_evento text, p_numero text DEFAULT NULL, p_codigo integer DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  n wa_numeros;
  o wa_numeros;
  k wa_caidas;
  v_emp uuid;
  v_tel text;
  v_quien text;
BEGIN
  SELECT empresa_id INTO v_emp FROM wa_numeros WHERE conexion_id = p_instancia AND proveedor = 'qr';
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'numero'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('wa_num_' || v_emp));
  SELECT * INTO n FROM wa_numeros WHERE conexion_id = p_instancia FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'numero'); END IF;
  SELECT * INTO k FROM wa_caidas WHERE numero_id = n.id AND hasta IS NULL;

  IF p_evento = 'conectado' THEN
    v_tel := coalesce(public._wa_tel(p_numero, '52'), n.numero);
    SELECT * INTO o FROM wa_numeros WHERE empresa_id = v_emp AND id <> n.id AND public._wa_tel(numero, '52') = v_tel ORDER BY estado = 'activo' DESC LIMIT 1;
    IF o.estado = 'activo' THEN RETURN jsonb_build_object('error', 'repetido', 'numero_id', n.id); END IF;
    -- Un número que ya estuvo aquí recupera su lugar con todos sus chats.
    IF o.id IS NOT NULL AND n.estado = 'conectando' THEN
      DELETE FROM wa_numeros WHERE id = n.id;
      UPDATE wa_numeros SET conexion_id = p_instancia, proveedor = 'qr', plantillas = '{}' WHERE id = o.id RETURNING * INTO n;
      SELECT * INTO k FROM wa_caidas WHERE numero_id = n.id AND hasta IS NULL;
    END IF;
    UPDATE wa_caidas SET hasta = now() WHERE id = k.id;
    UPDATE wa_numeros SET estado = 'activo', numero = v_tel, detalle = NULL, revisado_at = now(),
           conectado_at = CASE WHEN n.estado = 'activo' THEN conectado_at ELSE coalesce(conectado_at, now()) END WHERE id = n.id;
    PERFORM public._wa_principal(v_emp);
    IF n.estado <> 'activo' AND NOT EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = v_emp) THEN
      INSERT INTO whatsapp_config (empresa_id, activo, enviar_recibo_pago) VALUES (v_emp, true, true);
    END IF;
    -- Lo que esperaba por la desconexión sale ya.
    IF n.estado <> 'activo' OR k.id IS NOT NULL THEN
      UPDATE whatsapp_cola SET proximo_intento = now() WHERE empresa_id = v_emp AND estado = 'pendiente' AND proximo_intento > now() AND ultimo_error LIKE 'WhatsApp está desconectado%';
    END IF;
    RETURN jsonb_build_object('numero_id', n.id, 'empresa_id', v_emp, 'cambio', n.estado <> 'activo' OR k.id IS NOT NULL, 'desde', k.desde);
  END IF;

  IF n.estado <> 'activo' THEN RETURN jsonb_build_object('numero_id', n.id, 'empresa_id', v_emp, 'cambio', false); END IF;
  IF k.id IS NULL THEN
    INSERT INTO wa_caidas (numero_id, codigo) VALUES (n.id, p_codigo) RETURNING * INTO k;
    DELETE FROM wa_caidas WHERE numero_id = n.id AND hasta < now() - interval '90 days';
  END IF;
  v_quien := coalesce(n.nombre, n.numero, 'Tu número');
  IF p_evento = 'cerrado' THEN
    UPDATE wa_caidas SET codigo = p_codigo, avisada = true WHERE id = k.id;
    UPDATE wa_numeros SET estado = 'desconectado', detalle = CASE WHEN p_codigo IN (402, 403, 406) THEN 'WhatsApp bloqueó este número. Revísalo en el celular antes de volver a conectarlo.'
             ELSE 'Se cerró la sesión desde el celular. Escanea el código otra vez.' END WHERE id = n.id RETURNING detalle INTO n.detalle;
    PERFORM public._wa_principal(v_emp);
    PERFORM notif_emit_admins(v_emp, 'WhatsApp desconectado', v_quien || ': ' || n.detalle || ' Los mensajes se guardan y salen al reconectar.', 'error', '/whatsapp');
    RETURN jsonb_build_object('numero_id', n.id, 'empresa_id', v_emp, 'cambio', true);
  END IF;
  -- Los cortes de unos segundos son normales: solo se avisa si dura.
  IF NOT k.avisada AND k.desde < now() - interval '10 minutes' THEN
    UPDATE wa_caidas SET avisada = true WHERE id = k.id;
    PERFORM notif_emit_admins(v_emp, 'WhatsApp sin conexión', v_quien || ' lleva más de 10 minutos sin conexión. Lo seguimos reconectando; revisa que el celular tenga internet.', 'error', '/whatsapp');
  END IF;
  RETURN jsonb_build_object('numero_id', n.id, 'empresa_id', v_emp, 'cambio', false, 'desde', k.desde);
END $$;

-- Números por QR que toca revisar (cada 10 minutos). Los que nadie terminó de conectar se quitan.
CREATE OR REPLACE FUNCTION public.wa_qr_por_revisar(p_limite integer DEFAULT 20) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v jsonb; v_borrar jsonb;
BEGIN
  WITH b AS (DELETE FROM wa_numeros WHERE proveedor = 'qr' AND estado = 'conectando' AND coalesce(revisado_at, created_at) < now() - interval '1 hour' RETURNING conexion_id)
  SELECT coalesce(jsonb_agg(conexion_id), '[]') INTO v_borrar FROM b;
  WITH t AS (
    SELECT id, revisado_at AS antes FROM wa_numeros
     WHERE proveedor = 'qr' AND estado = 'activo' AND coalesce(revisado_at, '-infinity') < now() - interval '9 minutes 30 seconds'
     ORDER BY revisado_at NULLS FIRST LIMIT p_limite FOR UPDATE SKIP LOCKED),
  u AS (UPDATE wa_numeros n SET revisado_at = now() FROM t WHERE n.id = t.id RETURNING n.id, n.conexion_id, t.antes)
  SELECT coalesce(jsonb_agg(jsonb_build_object('conexion_id', u.conexion_id, 'caida', (SELECT desde FROM wa_caidas k WHERE k.numero_id = u.id AND k.hasta IS NULL),
           -- Con una hora de margen por si la vez pasada falló. Nunca más de un día atrás: es para no perder mensajes, no para traer historial.
           'desde', greatest(coalesce(u.antes, now()) - interval '1 hour', now() - interval '1 day'))), '[]') INTO v FROM u;
  RETURN jsonb_build_object('revisar', v, 'borrar', v_borrar);
END $$;

-- El número por QR que usa FINAMEC para lo suyo. NULL = ninguno.
CREATE OR REPLACE FUNCTION public.wa_numero_sistema(p_id uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE wa_numeros SET sistema = false WHERE sistema AND id IS DISTINCT FROM p_id;
  UPDATE wa_numeros SET sistema = true WHERE id = p_id AND proveedor = 'qr';
  IF p_id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION 'Ese número no existe'; END IF;
END $$;

-- Qué tan estable ha estado cada número en los últimos 30 días.
CREATE OR REPLACE FUNCTION public.wa_salud() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_object_agg(n.id, jsonb_build_object(
           'caida', (SELECT desde FROM wa_caidas k WHERE k.numero_id = n.id AND k.hasta IS NULL),
           'cortes', x.cortes, 'pct', CASE WHEN x.total >= 3600 THEN trunc((100 * (1 - least(x.abajo / x.total, 1)))::numeric, 2) END)), '{}')
    FROM wa_numeros n
    CROSS JOIN LATERAL (SELECT greatest(n.conectado_at, now() - interval '30 days') AS inicio) i
    CROSS JOIN LATERAL (SELECT extract(epoch FROM now() - i.inicio) AS total, count(k.id) AS cortes,
                               coalesce(sum(extract(epoch FROM coalesce(k.hasta, now()) - greatest(k.desde, i.inicio))), 0) AS abajo
                          FROM wa_caidas k WHERE k.numero_id = n.id AND coalesce(k.hasta, now()) > i.inicio) x
   WHERE n.proveedor = 'qr' AND n.conectado_at IS NOT NULL AND n.id = ANY (public._wa_mis_numeros())
$$;

-- La revisión viaja en la tarea que ya existe: solo despierta a la función si hay un número por revisar.
DO $$
DECLARE j record;
BEGIN
  IF to_regnamespace('cron') IS NULL THEN RETURN; END IF;
  FOR j IN EXECUTE $q$SELECT jobid, command FROM cron.job WHERE jobname = 'whatsapp-cola' AND command NOT LIKE '%wa_numeros%'$q$ LOOP
    EXECUTE 'SELECT cron.alter_job($1, command := $2)' USING j.jobid,
      replace(j.command, 'WHERE EXISTS (SELECT 1 FROM public.wa_programados', 'WHERE EXISTS (SELECT 1 FROM public.wa_numeros WHERE proveedor = ''qr'' AND estado IN (''activo'', ''conectando'') AND coalesce(revisado_at, created_at) < now() - CASE estado WHEN ''activo'' THEN interval ''10 minutes'' ELSE interval ''1 hour'' END) OR EXISTS (SELECT 1 FROM public.wa_programados');
  END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
  REVOKE ALL ON FUNCTION public.wa_salud() FROM public, anon;
  GRANT EXECUTE ON FUNCTION public.wa_salud() TO authenticated, service_role;
  FOREACH f IN ARRAY ARRAY['_wa_principal(uuid)', 'wa_estado(text,text,text,uuid)', 'wa_reaccion(text,text,text,uuid)', 'wa_corregido(text,text,uuid)', 'whatsapp_cola_pausar(uuid,uuid[],text,integer,boolean)',
                           'wa_qr_evento(text,text,text,integer)', 'wa_qr_por_revisar(integer)', 'wa_numero_sistema(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;
