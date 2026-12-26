-- Trabajo sin conexión: hora real de lo capturado en el teléfono, cobros que no se pudieron subir y equipos.
-- Se puede aplicar más de una vez.

-- ── Hora en que se hizo la operación ─────────────────────────────
ALTER TABLE public.operaciones ADD COLUMN IF NOT EXISTS hecha_en timestamptz;

-- Lo capturado sin señal conserva su día (hasta 72 h); lo demás, hoy. app.hecha_en solo la pone ejecutar_operacion.
CREATE OR REPLACE FUNCTION public._fecha_pago_permitida(p_fecha date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_hecha timestamptz := nullif(current_setting('app.hecha_en', true), '')::timestamptz;
BEGIN
  IF p_fecha IS NULL OR auth.uid() IS NULL OR public.tiene_permiso('pagos', 'editar') THEN RETURN p_fecha; END IF;
  IF v_hecha IS NOT NULL THEN RETURN least(v_hoy, (v_hecha AT TIME ZONE 'America/Mexico_City')::date); END IF;
  IF abs(p_fecha - v_hoy) > 1 THEN
    RAISE EXCEPTION 'Solo puedes registrar pagos con fecha de hoy' USING ERRCODE = '42501';
  END IF;
  RETURN v_hoy;
END $$;
REVOKE EXECUTE ON FUNCTION public._fecha_pago_permitida(date) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE
  d text := pg_get_functiondef('public.ejecutar_operacion(uuid,text,jsonb)'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%p_hecha_en%' THEN RETURN; END IF;
  n := replace(d, 'ARRAY[''p_distribution'',', 'ARRAY[''p_hecha_en'', ''p_distribution'',');
  n := replace(n, '  CASE p_tipo
    WHEN ''pago'' THEN', '  IF a->>''p_hecha_en'' IS NOT NULL THEN
    v_hecha := (a->>''p_hecha_en'')::timestamptz;
    -- Fuera de rango (reloj del teléfono mal puesto): cuenta como recién hecha.
    IF v_hecha NOT BETWEEN now() - interval ''72 hours'' AND now() THEN v_hecha := now(); END IF;
    UPDATE operaciones SET hecha_en = v_hecha WHERE id = p_id;
  END IF;
  PERFORM set_config(''app.hecha_en'', coalesce(v_hecha::text, ''''), true);

  CASE p_tipo
    WHEN ''pago'' THEN');
  n := replace(n, '  v_res jsonb;
BEGIN', '  v_res jsonb;
  v_hecha timestamptz;
BEGIN');
  n := replace(n, '  UPDATE operaciones SET resultado = v_res', '  PERFORM set_config(''app.hecha_en'', '''', true);
  IF p_tipo = ''visita'' AND v_hecha IS NOT NULL THEN
    UPDATE crm_gestiones SET created_at = v_hecha WHERE id = (v_res->>''gestion_id'')::uuid;
  END IF;
  UPDATE operaciones SET resultado = v_res');
  IF n NOT LIKE '%ARRAY[''p_hecha_en''%' OR n NOT LIKE '%coalesce(v_hecha::text%' OR n NOT LIKE '%  v_hecha timestamptz;%' OR n NOT LIKE '%created_at = v_hecha%' THEN
    RAISE EXCEPTION 'ejecutar_operacion cambió: revisa la hora de la operación';
  END IF;
  EXECUTE n;
END $do$;

-- Un cobro de ayer que se sube hoy no cuenta como cobrado hoy.
DO $do$
DECLARE
  d text := pg_get_functiondef('public.ruta_hoy(uuid,uuid)'::regprocedure);
  n text := replace(d, 'x.created_at >= h.inicio', 'x.created_at >= h.inicio AND x.fecha_pago >= h.hoy');
BEGIN
  IF d LIKE '%x.fecha_pago >= h.hoy%' THEN RETURN; END IF;
  IF n = d THEN RAISE EXCEPTION 'ruta_hoy cambió: revisa lo cobrado hoy'; END IF;
  EXECUTE n;
END $do$;

-- ── Cobros que el servidor rechazó al subirse ────────────────────
-- El dinero ya se recibió: queda registro y se avisa a los administradores una sola vez.
CREATE TABLE IF NOT EXISTS public.operaciones_rechazadas (
  id uuid PRIMARY KEY,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  usuario_id uuid NOT NULL,
  tipo text NOT NULL,
  prestamo_id uuid,
  monto numeric,
  motivo text,
  hecha_en timestamptz,
  descartada_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.operaciones_rechazadas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS operaciones_rechazadas_select ON public.operaciones_rechazadas;
CREATE POLICY operaciones_rechazadas_select ON public.operaciones_rechazadas FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.has_role(auth.uid(), 'admin')));
REVOKE ALL ON public.operaciones_rechazadas FROM anon, authenticated;
GRANT SELECT ON public.operaciones_rechazadas TO authenticated;
GRANT ALL ON public.operaciones_rechazadas TO service_role;
CREATE INDEX IF NOT EXISTS operaciones_rechazadas_empresa_idx ON public.operaciones_rechazadas (empresa_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.operacion_rechazada(p_id uuid, p_tipo text, p_args jsonb, p_motivo text, p_descartada boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_prestamo uuid := (p_args->>'p_prestamo_id')::uuid;
  v_monto numeric := (p_args->>'p_monto')::numeric;
  v_cliente text;
  v_nuevo boolean;
BEGIN
  IF p_id IS NULL OR p_tipo NOT IN ('pago', 'visita') THEN RAISE EXCEPTION 'Operación inválida'; END IF;
  IF EXISTS (SELECT 1 FROM operaciones WHERE id = p_id) THEN RETURN; END IF; -- al final sí se guardó
  SELECT cl.nombre_completo INTO v_cliente FROM prestamos p LEFT JOIN clientes cl ON cl.id = p.cliente_id WHERE p.id = v_prestamo AND p.empresa_id = v_emp;

  INSERT INTO operaciones_rechazadas (id, empresa_id, usuario_id, tipo, prestamo_id, monto, motivo, hecha_en)
  VALUES (p_id, v_emp, auth.uid(), p_tipo, v_prestamo, v_monto, left(p_motivo, 300), (p_args->>'p_hecha_en')::timestamptz)
  ON CONFLICT (id) DO NOTHING;
  v_nuevo := FOUND;
  IF p_descartada THEN
    UPDATE operaciones_rechazadas SET descartada_at = now() WHERE id = p_id AND usuario_id = auth.uid() AND descartada_at IS NULL;
    v_nuevo := v_nuevo OR FOUND;
  END IF;

  IF v_nuevo AND p_tipo = 'pago' THEN
    INSERT INTO notificaciones (empresa_id, user_id, titulo, mensaje, tipo, link)
    SELECT v_emp, pr.id, CASE WHEN p_descartada THEN 'Cobro descartado en el teléfono' ELSE 'Cobro sin registrar' END,
           format('%s cobró %s a %s sin conexión y no se pudo registrar: %s', coalesce((SELECT nombre_completo FROM profiles WHERE id = auth.uid()), 'Un usuario'),
                  public._integ_fmt(v_monto), coalesce(v_cliente, 'un cliente'), left(p_motivo, 200)),
           'warning', CASE WHEN v_cliente IS NOT NULL THEN '/prestamos/' || v_prestamo END
      FROM profiles pr WHERE pr.empresa_id = v_emp AND EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = pr.id AND ur.role = 'admin');
  END IF;
END $$;

-- ── Equipos ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.dispositivos (
  id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nombre text,
  sesion_id uuid,
  pendientes integer NOT NULL DEFAULT 0,
  bloqueado_at timestamptz,
  bloqueado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  visto_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, usuario_id)
);
CREATE INDEX IF NOT EXISTS dispositivos_empresa_idx ON public.dispositivos (empresa_id, visto_at DESC);
ALTER TABLE public.dispositivos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dispositivos FROM anon, authenticated;
GRANT ALL ON public.dispositivos TO service_role;

-- El equipo avisa que sigue en uso; responde si está bloqueado.
CREATE OR REPLACE FUNCTION public.dispositivo_latido(p_id uuid, p_nombre text, p_pendientes integer DEFAULT 0) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_bloqueado boolean;
BEGIN
  IF p_id IS NULL THEN RAISE EXCEPTION 'Falta el equipo'; END IF;
  INSERT INTO dispositivos AS d (id, usuario_id, empresa_id, nombre, sesion_id, pendientes)
  VALUES (p_id, auth.uid(), v_emp, left(p_nombre, 80), (nullif(auth.jwt()->>'session_id', ''))::uuid, greatest(coalesce(p_pendientes, 0), 0))
  ON CONFLICT (id, usuario_id) DO UPDATE SET visto_at = now(), empresa_id = excluded.empresa_id, nombre = excluded.nombre, sesion_id = excluded.sesion_id, pendientes = excluded.pendientes
  RETURNING d.bloqueado_at IS NOT NULL INTO v_bloqueado;
  RETURN v_bloqueado;
END $$;

CREATE OR REPLACE FUNCTION public.dispositivos_lista() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._integ_empresa();
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'usuarioId', d.usuario_id, 'usuario', p.nombre_completo, 'nombre', d.nombre,
            'pendientes', d.pendientes, 'bloqueado', d.bloqueado_at IS NOT NULL, 'visto', d.visto_at) ORDER BY d.visto_at DESC), '[]'::jsonb)
            FROM dispositivos d JOIN profiles p ON p.id = d.usuario_id
           WHERE d.empresa_id = v_emp AND (d.bloqueado_at IS NOT NULL OR d.visto_at > now() - interval '60 days'));
END $$;

-- Bloquear cierra la sesión de ese equipo: no puede renovarla y borra la ruta guardada en cuanto se conecta.
CREATE OR REPLACE FUNCTION public.dispositivo_bloquear(p_id uuid, p_usuario uuid, p_bloquear boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_sesion uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  UPDATE dispositivos SET bloqueado_at = CASE WHEN p_bloquear THEN now() END, bloqueado_por = CASE WHEN p_bloquear THEN auth.uid() END
   WHERE id = p_id AND usuario_id = p_usuario AND empresa_id = v_emp RETURNING sesion_id INTO v_sesion;
  IF NOT FOUND THEN RAISE EXCEPTION 'El equipo no existe' USING ERRCODE = '42501'; END IF;
  IF p_bloquear AND v_sesion IS NOT NULL THEN DELETE FROM auth.sessions WHERE id = v_sesion AND user_id = p_usuario; END IF;
END $$;

REVOKE ALL ON FUNCTION public.operacion_rechazada(uuid, text, jsonb, text, boolean), public.dispositivo_latido(uuid, text, integer),
  public.dispositivos_lista(), public.dispositivo_bloquear(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operacion_rechazada(uuid, text, jsonb, text, boolean), public.dispositivo_latido(uuid, text, integer),
  public.dispositivos_lista(), public.dispositivo_bloquear(uuid, uuid, boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
