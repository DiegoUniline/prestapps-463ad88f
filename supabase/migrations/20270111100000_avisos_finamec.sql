-- Avisos de FINAMEC a las empresas (bienvenida, pagos, vencimientos), por correo y por el WhatsApp oficial de FINAMEC en Hades.

-- ── WhatsApp de FINAMEC: un número oficial aparte de los de las empresas ──
CREATE TABLE IF NOT EXISTS public.wa_sistema (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  perfil_id text,                                       -- perfil propio en Hades
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE SET NULL,       -- la del super admin: ahí contesta a quien le escribe a FINAMEC
  avisos_a text NOT NULL DEFAULT '523171035768'         -- a dónde llegan los avisos del dueño
);
INSERT INTO public.wa_sistema DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE public.wa_sistema ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_sistema FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_sistema TO service_role;

-- Su fila en wa_numeros vive en la empresa del super admin, para contestar desde Mensajes, pero nunca le manda nada a los clientes de esa empresa.
DROP FUNCTION IF EXISTS public.wa_numero_sistema(uuid);
UPDATE public.wa_numeros SET sistema = false WHERE sistema AND proveedor <> 'oficial';
ALTER TABLE public.wa_numeros DROP CONSTRAINT IF EXISTS wa_numeros_sistema_aparte;
ALTER TABLE public.wa_numeros ADD CONSTRAINT wa_numeros_sistema_aparte
  CHECK (NOT sistema OR (proveedor = 'oficial' AND NOT principal AND cobrador_id IS NULL AND NOT ia_activa));

CREATE OR REPLACE FUNCTION public._wa_principal(p_empresa uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = p_empresa AND principal AND estado = 'activo' AND NOT sistema)
     AND EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = p_empresa AND estado = 'activo' AND NOT sistema) THEN
    UPDATE wa_numeros SET principal = false WHERE empresa_id = p_empresa AND principal;
    UPDATE wa_numeros SET principal = true WHERE id = (
      SELECT id FROM wa_numeros WHERE empresa_id = p_empresa AND estado = 'activo' AND NOT sistema ORDER BY cobrador_id IS NOT NULL, created_at LIMIT 1);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.wa_sincronizar_numeros(p_empresa uuid, p_conexiones jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE x record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('wa_num_' || p_empresa));
  FOR x IN SELECT * FROM jsonb_to_recordset(p_conexiones) t(id text, numero text, estado text) LOOP
    UPDATE wa_numeros SET numero = coalesce(x.numero, numero), estado = x.estado WHERE conexion_id = x.id AND empresa_id = p_empresa;
    CONTINUE WHEN FOUND;
    CONTINUE WHEN x.estado <> 'activo';
    UPDATE wa_numeros SET conexion_id = x.id, estado = x.estado, plantillas = '{}', proveedor = 'oficial', detalle = NULL
     WHERE id = (SELECT id FROM wa_numeros WHERE empresa_id = p_empresa AND NOT sistema AND public._wa_tel(numero, '52') = public._wa_tel(x.numero, '52')
                    AND (proveedor = 'oficial' OR estado = 'desconectado')
                    AND conexion_id NOT IN (SELECT y->>'id' FROM jsonb_array_elements(p_conexiones) y) LIMIT 1);
    CONTINUE WHEN FOUND;
    INSERT INTO wa_numeros (empresa_id, conexion_id, numero, nombre, estado)
    VALUES (p_empresa, x.id, x.numero, 'Número ' || (SELECT count(*) + 1 FROM wa_numeros WHERE empresa_id = p_empresa), x.estado)
    ON CONFLICT (conexion_id) DO NOTHING;
  END LOOP;
  UPDATE wa_numeros SET estado = 'desconectado'
   WHERE empresa_id = p_empresa AND NOT sistema AND proveedor = 'oficial' AND conexion_id NOT IN (SELECT y->>'id' FROM jsonb_array_elements(p_conexiones) y);
  PERFORM public._wa_principal(p_empresa);
END $$;

CREATE OR REPLACE FUNCTION public.wa_numero_guardar(p_id uuid, p_nombre text, p_cobrador uuid, p_principal boolean, p_ia boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE v_emp uuid := public.get_user_empresa_id(); v_otro text;
BEGIN
  IF NOT public.tiene_permiso('whatsapp', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM wa_numeros WHERE id = p_id AND empresa_id = v_emp AND NOT sistema) THEN RAISE EXCEPTION 'Ese número no existe' USING ERRCODE = '42501'; END IF;
  IF p_cobrador IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_cobrador AND empresa_id = v_emp AND coalesce(activo, true)) THEN RAISE EXCEPTION 'Esa persona no es de tu empresa'; END IF;
  SELECT coalesce(nombre, numero) INTO v_otro FROM wa_numeros WHERE cobrador_id = p_cobrador AND id <> p_id;
  IF FOUND THEN RAISE EXCEPTION 'Ya tiene asignado el número «%»', v_otro; END IF;
  IF p_principal AND NOT EXISTS (SELECT 1 FROM wa_numeros WHERE id = p_id AND (principal OR estado = 'activo')) THEN RAISE EXCEPTION 'Conecta el número antes de hacerlo principal'; END IF;
  IF p_principal THEN UPDATE wa_numeros SET principal = false WHERE empresa_id = v_emp AND principal AND id <> p_id; END IF;
  -- Para quitar el principal hay que elegir otro.
  UPDATE wa_numeros SET nombre = coalesce(nullif(left(btrim(p_nombre), 40), ''), nombre), cobrador_id = p_cobrador, principal = principal OR p_principal, ia_activa = p_ia WHERE id = p_id;
  UPDATE hades_config h SET wa_conexion_id = n.conexion_id, wa_numero = n.numero, wa_estado = n.estado, plantillas = n.plantillas
    FROM wa_numeros n WHERE n.empresa_id = v_emp AND n.principal AND n.proveedor = 'oficial' AND h.empresa_id = v_emp;
END $$;

CREATE OR REPLACE FUNCTION public.wa_sistema_guardar(p_empresa uuid, p_conexion text, p_numero text, p_estado text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('wa_sistema'));
  UPDATE wa_numeros SET conexion_id = p_conexion, numero = coalesce(p_numero, numero), estado = p_estado, plantillas = CASE WHEN conexion_id = p_conexion THEN plantillas ELSE '{}' END
   WHERE sistema RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    INSERT INTO wa_numeros (empresa_id, conexion_id, numero, nombre, estado, sistema, ia_activa)
    VALUES (p_empresa, p_conexion, p_numero, 'FINAMEC', p_estado, true, false) RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

-- Plantillas que da de alta el super admin. Su estado en Meta vive en wa_numeros.plantillas, por nombre.
CREATE TABLE IF NOT EXISTS public.wa_sistema_plantillas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL UNIQUE CHECK (nombre ~ '^finamec_p_[a-z0-9_]{1,80}$'),
  titulo text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 60),
  categoria text NOT NULL CHECK (categoria IN ('UTILITY', 'MARKETING')),
  texto text NOT NULL CHECK (length(texto) BETWEEN 1 AND 1000),
  quitada boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.wa_sistema_plantillas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_sistema_plantillas FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wa_sistema_plantillas TO service_role;

-- ── Cola de avisos: una fila por canal, cada una con sus reintentos ──
CREATE TABLE IF NOT EXISTS public.avisos_plataforma (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  tipo text NOT NULL,
  canal text NOT NULL CHECK (canal IN ('correo', 'whatsapp')),
  datos jsonb NOT NULL DEFAULT '{}',
  clave text NOT NULL,
  intentos integer NOT NULL DEFAULT 0,
  proximo_intento timestamptz NOT NULL DEFAULT now(),
  destino text,
  enviado_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clave, canal)                                 -- el mismo aviso no sale dos veces
);
ALTER TABLE public.avisos_plataforma ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avisos_plataforma FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.avisos_plataforma TO service_role;
CREATE INDEX IF NOT EXISTS avisos_plataforma_pendientes_idx ON public.avisos_plataforma (proximo_intento) WHERE enviado_at IS NULL AND intentos < 8;
CREATE INDEX IF NOT EXISTS avisos_plataforma_empresa_idx ON public.avisos_plataforma (empresa_id);

/* Sin número conectado solo sale el correo: así, al conectarlo, no se sueltan avisos viejos. */
CREATE OR REPLACE FUNCTION public.avisar_plataforma(p_empresa uuid, p_tipo text, p_clave text, p_datos jsonb DEFAULT '{}', p_espera interval DEFAULT '0') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  INSERT INTO avisos_plataforma (empresa_id, tipo, canal, datos, clave, proximo_intento)
  SELECT p_empresa, p_tipo, c, coalesce(p_datos, '{}'), p_tipo || ':' || p_clave, now() + coalesce(p_espera, '0')
    FROM unnest(ARRAY['correo', 'whatsapp']) c
   WHERE c = 'correo' OR EXISTS (SELECT 1 FROM wa_numeros WHERE sistema AND estado = 'activo')
  ON CONFLICT DO NOTHING
$$;

-- Altas: espera un par de minutos a que existan su administrador y su suscripción; si el registro falla, la empresa se borra y el aviso también.
CREATE OR REPLACE FUNCTION public.trg_empresa_aviso_alta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM avisar_plataforma(NEW.id, 'dueno_alta', NEW.id::text, '{}', '2 minutes');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Aviso de alta de %: %', NEW.id, SQLERRM; -- el alta nunca se detiene por el aviso
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.trg_suscripcion_bienvenida() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM avisar_plataforma(NEW.empresa_id, 'bienvenida', NEW.empresa_id::text, '{}', '2 minutes');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Bienvenida de %: %', NEW.empresa_id, SQLERRM;
  RETURN NULL;
END $$;

-- Un día antes de que termine la prueba.
CREATE OR REPLACE FUNCTION public.avisos_prueba_por_vencer() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT avisar_plataforma(s.empresa_id, 'prueba_por_vencer', s.id || ':' || s.fecha_vencimiento)
    FROM suscripciones s JOIN empresas e ON e.id = s.empresa_id
   WHERE s.estado = 'trial' AND coalesce(e.activa, true) AND s.fecha_vencimiento = (now() AT TIME ZONE 'America/Mexico_City')::date + 1
$$;

-- Toma los que ya tocan y deja programado el siguiente intento por si este no termina.
CREATE OR REPLACE FUNCTION public.avisos_plataforma_tomar() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r jsonb;
BEGIN
  WITH t AS (
    UPDATE avisos_plataforma v SET intentos = intentos + 1, proximo_intento = now() + interval '5 minutes' * (2 ^ intentos)
     WHERE id IN (SELECT id FROM avisos_plataforma WHERE enviado_at IS NULL AND intentos < 8 AND proximo_intento <= now()
                   ORDER BY proximo_intento LIMIT 20 FOR UPDATE SKIP LOCKED)
    RETURNING v.*)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'empresa_id', e.id, 'tipo', t.tipo, 'canal', t.canal, 'clave', t.clave, 'datos', t.datos, 'empresa', e.nombre,
           'telefono', public._wa_tel(coalesce(nullif(a.telefono, ''), e.telefono), e.lada_pais), 'responsable', a.nombre_completo, 'correo', a.email,
           'plan', p.nombre, 'estado', s.estado, 'vence', to_char(s.fecha_vencimiento, 'DD/MM/YYYY'), 'sola', coalesce(s.notas_admin LIKE 'Trial automático%', false),
           'fecha', to_char(e.created_at AT TIME ZONE 'America/Mexico_City', 'DD/MM/YYYY HH24:MI'), 'total', (SELECT count(*) FROM empresas)) ORDER BY t.created_at), '[]')
    INTO r FROM t JOIN empresas e ON e.id = t.empresa_id
    LEFT JOIN LATERAL (SELECT f.nombre_completo, f.telefono, u.email FROM profiles f JOIN user_roles o ON o.user_id = f.id AND o.role = 'admin' LEFT JOIN auth.users u ON u.id = f.id
                        WHERE f.empresa_id = e.id AND coalesce(f.activo, true) ORDER BY f.created_at LIMIT 1) a ON true
    LEFT JOIN LATERAL (SELECT x.* FROM suscripciones x WHERE x.empresa_id = e.id ORDER BY x.creado_en DESC LIMIT 1) s ON true
    LEFT JOIN planes p ON p.id = s.plan_id;
  RETURN r;
END $$;

-- p_definitivo: no se arregla reintentando.
CREATE OR REPLACE FUNCTION public.avisos_plataforma_resultado(p_id uuid, p_error text, p_destino text, p_definitivo boolean DEFAULT false) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE avisos_plataforma SET enviado_at = CASE WHEN p_error IS NULL THEN now() END, error = left(p_error, 300), destino = p_destino,
         intentos = CASE WHEN p_error IS NOT NULL AND p_definitivo THEN 8 ELSE intentos END
   WHERE id = p_id AND enviado_at IS NULL;
$$;

-- Lo que había en la cola anterior.
INSERT INTO public.avisos_plataforma (empresa_id, tipo, canal, clave, intentos, proximo_intento, enviado_at, error, created_at)
SELECT empresa_id, replace(tipo, 'dueno', 'dueno_alta'), 'correo', replace(tipo, 'dueno', 'dueno_alta') || ':' || empresa_id, intentos, proximo_intento, enviado_at, error, created_at FROM public.avisos_alta
ON CONFLICT DO NOTHING;
DROP FUNCTION IF EXISTS public.avisos_alta_tomar(), public.avisos_alta_resultado(uuid, text, text);
DROP TABLE IF EXISTS public.avisos_alta;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['_wa_principal(uuid)', 'wa_sincronizar_numeros(uuid,jsonb)', 'wa_sistema_guardar(uuid,text,text,text)', 'avisar_plataforma(uuid,text,text,jsonb,interval)',
                           'avisos_prueba_por_vencer()', 'avisos_plataforma_tomar()', 'avisos_plataforma_resultado(uuid,text,text,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    EXECUTE $q$ SELECT cron.schedule('prueba-por-vencer', '7 16 * * *', 'SELECT public.avisos_prueba_por_vencer()') $q$; -- 10:07 en México
    EXECUTE $q$ SELECT cron.schedule('aviso-altas', '*/5 * * * *', $job$SELECT net.http_post(url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/aviso-altas', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 60000) WHERE EXISTS (SELECT 1 FROM public.avisos_plataforma WHERE enviado_at IS NULL AND intentos < 8 AND proximo_intento <= now())$job$) $q$;
  END IF;
END $$;
