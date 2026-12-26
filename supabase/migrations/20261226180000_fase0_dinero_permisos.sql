-- Fase 0: operaciones sin duplicados, permisos por rol en el servidor, efectivo en mano real,
-- autor de cada movimiento e historial de cambios. Se puede aplicar más de una vez.

-- ── 1. Alcance: qué cartera puede ver cada usuario ───────────────
-- Admin: toda la empresa. Supervisor: sus rutas (toda la empresa si no tiene rutas asignadas).
-- Cobrador: los préstamos asignados a él y los de su ruta que no tienen cobrador.
CREATE OR REPLACE FUNCTION public._alcance_total() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN public.is_super_admin() THEN true
    ELSE CASE public.rol_actual()
      WHEN 'admin' THEN true
      WHEN 'supervisor' THEN NOT EXISTS (SELECT 1 FROM supervisor_rutas WHERE supervisor_id = auth.uid())
      ELSE false END
  END
$$;

CREATE OR REPLACE FUNCTION public._mis_rutas() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE public.rol_actual()
    WHEN 'supervisor' THEN (SELECT coalesce(array_agg(ruta_id), '{}') FROM supervisor_rutas WHERE supervisor_id = auth.uid())
    ELSE (SELECT coalesce(array_agg(id), '{}') FROM rutas WHERE cobrador_id = auth.uid()) END
$$;

CREATE OR REPLACE FUNCTION public._prestamo_en_alcance(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public._alcance_total() OR EXISTS (
    SELECT 1 FROM prestamos p
     WHERE p.id = p_id AND p.empresa_id = public.get_user_empresa_id()
       AND (p.cobrador_id = auth.uid()
            OR (p.ruta_id = ANY (public._mis_rutas()) AND (p.cobrador_id IS NULL OR public.rol_actual() = 'supervisor'))))
$$;

-- Un cliente recién dado de alta aún no tiene préstamo que lo asigne a nadie.
CREATE OR REPLACE FUNCTION public._cliente_sin_prestamo(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM prestamos WHERE cliente_id = p_id AND empresa_id = public.get_user_empresa_id())
$$;

CREATE OR REPLACE FUNCTION public._puede_alta_cliente() RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT public.tiene_permiso('clientes', 'agregar') OR public.tiene_permiso('prestamos', 'agregar')
      OR public.tiene_permiso('solicitudes', 'agregar')
$$;

-- Guardas que usan las RPC de dinero.
CREATE OR REPLACE FUNCTION public._exigir_prestamo(p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public._prestamo_en_alcance(p_id) THEN
    RAISE EXCEPTION 'Este préstamo no existe o no está asignado a ti' USING ERRCODE = '42501';
  END IF;
END $$;

-- El cobrador siempre cobra a su nombre.
CREATE OR REPLACE FUNCTION public._cobrador_efectivo(p_cobrador uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN public.rol_actual() = 'cobrador' AND NOT public.is_super_admin() THEN auth.uid() ELSE p_cobrador END
$$;

-- Sin permiso de editar pagos, la fecha es la del servidor. Un día de margen por husos horarios.
CREATE OR REPLACE FUNCTION public._fecha_pago_permitida(p_fecha date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  IF p_fecha IS NULL OR auth.uid() IS NULL OR public.tiene_permiso('pagos', 'editar') THEN RETURN p_fecha; END IF;
  IF abs(p_fecha - v_hoy) > 1 THEN
    RAISE EXCEPTION 'Solo puedes registrar pagos con fecha de hoy' USING ERRCODE = '42501';
  END IF;
  RETURN v_hoy;
END $$;

REVOKE EXECUTE ON FUNCTION public._exigir_prestamo(uuid), public._cobrador_efectivo(uuid),
  public._fecha_pago_permitida(date), public._prestamo_en_alcance(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._alcance_total(), public._mis_rutas(), public._cliente_sin_prestamo(uuid),
  public._puede_alta_cliente() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._alcance_total(), public._mis_rutas(), public._cliente_sin_prestamo(uuid),
  public._puede_alta_cliente() TO authenticated, service_role;

-- ── 2. Lectura limitada a la cartera de cada quien ───────────────
DO $pol$
DECLARE
  v_emp text := 'empresa_id = (SELECT public.get_user_empresa_id())';
  v_tot text := '(SELECT public._alcance_total())';
  r record;
BEGIN
  -- Se reemplazan todas las políticas de estas tablas (los nombres varían entre instalaciones).
  FOR r IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'
            AND tablename IN ('prestamos', 'amortizacion', 'pagos', 'clientes', 'crm_gestiones', 'promesas_pago',
                              'movimientos_caja', 'cortes', 'cajas', 'rutas')
  LOOP EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename); END LOOP;

  EXECUTE format($$CREATE POLICY auth_select_prestamos ON public.prestamos FOR SELECT TO authenticated USING (%s AND (%s
    OR cobrador_id = (SELECT auth.uid())
    OR (ruta_id = ANY ((SELECT public._mis_rutas())::uuid[]) AND (cobrador_id IS NULL OR (SELECT public.rol_actual()) = 'supervisor'))))$$, v_emp, v_tot);

  FOR r IN SELECT unnest(ARRAY['amortizacion', 'crm_gestiones', 'promesas_pago']) t LOOP
    EXECUTE format($$CREATE POLICY auth_select_%1$s ON public.%1$I FOR SELECT TO authenticated
      USING (%2$s AND (%3$s OR prestamo_id IN (SELECT id FROM public.prestamos)))$$, r.t, v_emp, v_tot);
  END LOOP;
  EXECUTE format($$CREATE POLICY auth_select_pagos ON public.pagos FOR SELECT TO authenticated
    USING (%s AND (%s OR cobrador_id = (SELECT auth.uid()) OR prestamo_id IN (SELECT id FROM public.prestamos)))$$, v_emp, v_tot);
  EXECUTE format($$CREATE POLICY auth_select_clientes ON public.clientes FOR SELECT TO authenticated
    USING (%s AND (%s OR id IN (SELECT cliente_id FROM public.prestamos)
      OR ((SELECT public.tiene_permiso('clientes', 'ver') OR public._puede_alta_cliente()) AND public._cliente_sin_prestamo(id))))$$, v_emp, v_tot);

  EXECUTE format($$CREATE POLICY auth_select_mov ON public.movimientos_caja FOR SELECT TO authenticated
    USING (%s AND (SELECT %s OR public.rol_actual() = 'supervisor' OR public.tiene_permiso('cajas', 'ver') OR public.tiene_permiso('gastos', 'ver')))$$, v_emp, v_tot);
  EXECUTE format($$CREATE POLICY auth_select_cortes ON public.cortes FOR SELECT TO authenticated
    USING (%s AND (cobrador_id = (SELECT auth.uid()) OR (SELECT %s OR public.rol_actual() = 'supervisor')))$$, v_emp, v_tot);
  EXECUTE format('CREATE POLICY auth_select_cajas ON public.cajas FOR SELECT TO authenticated USING (%s)', v_emp);
  EXECUTE format('CREATE POLICY auth_select_rutas ON public.rutas FOR SELECT TO authenticated USING (%s)', v_emp);

  -- ── 3. Escritura directa: solo con el permiso del módulo ─────────
  FOR r IN SELECT * FROM (VALUES ('cajas'), ('rutas')) v(t) LOOP
    EXECUTE format($$CREATE POLICY auth_insert_%1$s ON public.%1$I FOR INSERT TO authenticated
      WITH CHECK (%2$s AND (SELECT public.tiene_permiso(%1$L, 'agregar')))$$, r.t, v_emp);
    EXECUTE format($$CREATE POLICY auth_update_%1$s ON public.%1$I FOR UPDATE TO authenticated
      USING (%2$s AND (SELECT public.tiene_permiso(%1$L, 'editar'))) WITH CHECK (%2$s)$$, r.t, v_emp);
    EXECUTE format($$CREATE POLICY auth_delete_%1$s ON public.%1$I FOR DELETE TO authenticated
      USING (%2$s AND (SELECT public.tiene_permiso(%1$L, 'eliminar')))$$, r.t, v_emp);
  END LOOP;
  EXECUTE format($$CREATE POLICY auth_insert_clientes ON public.clientes FOR INSERT TO authenticated
    WITH CHECK (%s AND (SELECT public._puede_alta_cliente()))$$, v_emp);
  EXECUTE format($$CREATE POLICY auth_update_clientes ON public.clientes FOR UPDATE TO authenticated
    USING (%1$s AND (SELECT public.tiene_permiso('clientes', 'editar'))) WITH CHECK (%1$s)$$, v_emp);
  EXECUTE format($$CREATE POLICY auth_delete_clientes ON public.clientes FOR DELETE TO authenticated
    USING (%s AND (SELECT public.tiene_permiso('clientes', 'eliminar')))$$, v_emp);
  EXECUTE format($$CREATE POLICY auth_insert_crm ON public.crm_gestiones FOR INSERT TO authenticated
    WITH CHECK (%s AND (SELECT public.tiene_permiso('crm', 'agregar')) AND prestamo_id IN (SELECT id FROM public.prestamos))$$, v_emp);
  EXECUTE format($$CREATE POLICY auth_update_prestamos ON public.prestamos FOR UPDATE TO authenticated
    USING (%1$s AND (SELECT public.tiene_permiso('prestamos', 'editar'))) WITH CHECK (%1$s)$$, v_emp);
  EXECUTE format($$CREATE POLICY auth_update_amort ON public.amortizacion FOR UPDATE TO authenticated
    USING (%1$s) WITH CHECK (%1$s)$$, v_emp);
END $pol$;

-- Dinero, cortes y promesas solo cambian dentro de las RPC.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.movimientos_caja, public.cortes, public.promesas_pago,
  public.pagos, public.prestamos FROM authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON public.crm_gestiones FROM authenticated;
REVOKE UPDATE (ruta_id, cobrador_id) ON public.prestamos FROM authenticated;
GRANT UPDATE (cobro_automatico_stripe) ON public.prestamos TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.movimientos_caja, public.cortes, public.promesas_pago, public.pagos,
  public.prestamos, public.amortizacion, public.clientes, public.cajas, public.rutas, public.crm_gestiones, public.profiles FROM anon;

-- El folio CLI-#### se calcula con todos los clientes, no solo con los que ve quien captura.
DO $$ BEGIN
  IF to_regprocedure('public.generate_client_id()') IS NOT NULL THEN
    ALTER FUNCTION public.generate_client_id() SECURITY DEFINER SET search_path TO 'public';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.reasignar_prestamo(p_prestamo_id uuid, p_ruta_id uuid, p_cobrador_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._integ_empresa();
BEGIN
  IF NOT public.tiene_permiso('prestamos', 'reasignar') THEN
    RAISE EXCEPTION 'No tienes permiso para reasignar préstamos' USING ERRCODE = '42501';
  END IF;
  PERFORM public._exigir_prestamo(p_prestamo_id);
  IF p_ruta_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rutas WHERE id = p_ruta_id AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'La ruta no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF NOT public._integ_cobrador_ok(p_cobrador_id, v_emp) THEN
    RAISE EXCEPTION 'El cobrador no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  UPDATE prestamos SET ruta_id = p_ruta_id, cobrador_id = p_cobrador_id WHERE id = p_prestamo_id AND empresa_id = v_emp;
  IF NOT FOUND THEN RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501'; END IF;
END $$;

-- ── 4. Efectivo en mano: solo efectivo, en un único lugar ────────
-- Lo que un pago deja en la bolsa del cobrador: vigente, en efectivo y sin entregar en un corte.
CREATE OR REPLACE FUNCTION public._pago_en_mano(p public.pagos) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p.cobrador_id IS NULL OR coalesce(p.anulado, false) OR p.corte_id IS NOT NULL
                OR coalesce(p.metodo_pago, 'Efectivo') <> 'Efectivo' THEN 0 ELSE coalesce(p.monto_recibido, 0) END
$$;

CREATE OR REPLACE FUNCTION public.trg_pagos_efectivo_en_mano() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_old numeric := 0;
  v_new numeric := 0;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := public._pago_en_mano(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := public._pago_en_mano(NEW); END IF;
  IF TG_OP = 'UPDATE' AND OLD.cobrador_id IS NOT DISTINCT FROM NEW.cobrador_id THEN
    PERFORM public._integ_ajustar_efectivo(NEW.cobrador_id, NEW.empresa_id, v_new - v_old);
  ELSE
    IF TG_OP <> 'INSERT' THEN PERFORM public._integ_ajustar_efectivo(OLD.cobrador_id, OLD.empresa_id, -v_old); END IF;
    IF TG_OP <> 'DELETE' THEN PERFORM public._integ_ajustar_efectivo(NEW.cobrador_id, NEW.empresa_id, v_new); END IF;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS pagos_efectivo_en_mano ON public.pagos;
CREATE TRIGGER pagos_efectivo_en_mano
  AFTER INSERT OR DELETE OR UPDATE OF monto_recibido, metodo_pago, cobrador_id, anulado, corte_id ON public.pagos
  FOR EACH ROW EXECUTE FUNCTION public.trg_pagos_efectivo_en_mano();
REVOKE EXECUTE ON FUNCTION public._pago_en_mano(public.pagos), public.trg_pagos_efectivo_en_mano() FROM PUBLIC, anon, authenticated;

-- ── 5. Ajustes puntuales a las RPC de dinero ─────────────────────
-- Se edita la definición vigente para no repetir cuerpos de cientos de líneas. Si un texto esperado
-- no aparece, la migración falla completa en lugar de dejar una función a medias.
DO $rpc$
DECLARE
  r record;
  v_def text;
  v_new text;
BEGIN
  -- 5a. Quitar los ajustes sueltos de efectivo_en_mano: ahora lo lleva el trigger de pagos.
  FOR r IN SELECT * FROM (VALUES
      ('registrar_pago',  $x$\n  IF p_cobrador_id IS NOT NULL THEN\s+UPDATE profiles SET efectivo_en_mano[^;]*;\s+END IF;\n$x$),
      ('revertir_pago',   $x$\n  -- Si ya se liquidó en un corte[^\n]*\n  IF pg\.cobrador_id IS NOT NULL.*?END IF;\n$x$),
      ('editar_pago',     $x$\n  -- efectivo_en_mano atómico.*?(?=\n  IF v_monto_changed THEN\s+PERFORM public\.rebuild_amortizacion)$x$),
      ('liquidar_ruta',   $x$\n    PERFORM public\._integ_ajustar_efectivo\([^;]*;$x$)) v(fn, patron)
  LOOP
    SELECT pg_get_functiondef(oid) INTO STRICT v_def FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = r.fn;
    CONTINUE WHEN v_def !~ 'UPDATE profiles SET efectivo_en_mano|_integ_ajustar_efectivo';
    v_new := regexp_replace(v_def, r.patron, E'\n');
    IF v_new ~ 'UPDATE profiles SET efectivo_en_mano|_integ_ajustar_efectivo' THEN
      RAISE EXCEPTION 'No se pudo ajustar % (efectivo_en_mano)', r.fn;
    END IF;
    -- El recorte es de unas líneas; si quita más, se llevó otra lógica.
    IF length(v_def) - length(v_new) > 700 OR (r.fn = 'registrar_pago' AND v_new !~ 'estado = ''Liquidado''') THEN
      RAISE EXCEPTION 'El ajuste de % quitó más de lo esperado', r.fn;
    END IF;
    EXECUTE v_new;
  END LOOP;

  -- 5b. Exigir que el préstamo esté en la cartera de quien llama.
  FOR r IN
    SELECT p.oid, p.proname, v.extra
      FROM (VALUES
        ('registrar_pago_completo', 'p_cobrador_id := public._cobrador_efectivo(p_cobrador_id); p_fecha_pago := public._fecha_pago_permitida(p_fecha_pago);'),
        ('liquidar_prestamo',       'p_cobrador_id := public._cobrador_efectivo(p_cobrador_id); p_fecha_pago := public._fecha_pago_permitida(p_fecha_pago);'),
        ('registrar_visita',        $x$IF NOT (public.tiene_permiso('pagos','agregar') OR public.tiene_permiso('crm','agregar') OR public.tiene_permiso('promesas','agregar')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;$x$),
        ('registrar_promesa_pago', ''), ('cancelar_prestamo', ''), ('editar_prestamo', ''), ('reestructurar_prestamo', '')) v(fn, extra)
      JOIN pg_proc p ON p.proname = v.fn AND p.pronamespace = 'public'::regnamespace
  LOOP
    v_def := pg_get_functiondef(r.oid);
    CONTINUE WHEN v_def ~ '/\*alcance_guard\*/';
    -- Justo después de la guarda de permisos, o al inicio si la función no tiene.
    v_new := CASE WHEN v_def ~ '/\*perm_guard\*/'
      THEN regexp_replace(v_def, '(/\*perm_guard\*/.*?END IF;)', E'\\1\n  /*alcance_guard*/ PERFORM public._exigir_prestamo(' ||
             CASE WHEN v_def ~ 'p_prestamo_id uuid' THEN 'p_prestamo_id' ELSE 'p_original_id' END || '); ' || r.extra)
      ELSE regexp_replace(v_def, '\nBEGIN', E'\nBEGIN\n  /*alcance_guard*/ PERFORM public._exigir_prestamo(p_prestamo_id); ' || r.extra) END;
    IF v_new !~ '/\*alcance_guard\*/' THEN RAISE EXCEPTION 'No se pudo ajustar % (alcance)', r.proname; END IF;
    EXECUTE v_new;
  END LOOP;

  FOR r IN SELECT oid, proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('editar_pago', 'revertir_pago') LOOP
    v_def := pg_get_functiondef(r.oid);
    CONTINUE WHEN v_def ~ '/\*alcance_guard\*/';
    v_new := regexp_replace(v_def, '(/\*perm_guard\*/.*?END IF;)',
      E'\\1\n  /*alcance_guard*/ PERFORM public._exigir_prestamo((SELECT prestamo_id FROM public.pagos WHERE id = p_pago_id));');
    IF v_new !~ '/\*alcance_guard\*/' THEN RAISE EXCEPTION 'No se pudo ajustar % (alcance)', r.proname; END IF;
    EXECUTE v_new;
  END LOOP;
END $rpc$;

-- registrar_pago no revisa permisos: solo la usan las RPC de arriba.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT oid::regprocedure f FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'registrar_pago' LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.f);
  END LOOP;
END $$;

-- ── 6. Operaciones sin duplicados ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.operaciones (
  id         uuid PRIMARY KEY,
  empresa_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  tipo       text NOT NULL,
  huella     text NOT NULL,
  resultado  jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.operaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operaciones FROM PUBLIC, anon, authenticated;

-- El dispositivo crea p_id y lo repite en cada reintento: la operación se aplica una sola vez.
CREATE OR REPLACE FUNCTION public.ejecutar_operacion(p_id uuid, p_tipo text, p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  a jsonb := coalesce(p_args, '{}'::jsonb);
  -- Fuera de la huella: lo que cambia entre reintentos del mismo cobro.
  v_huella text := md5((a - ARRAY['p_distribution', 'p_gps_lat', 'p_gps_lng', 'p_monto_esperado', 'p_nota'])::text);
  o public.operaciones;
  v_res jsonb;
BEGIN
  IF p_id IS NULL THEN RAISE EXCEPTION 'Falta el identificador de la operación'; END IF;

  -- Si otra petición con el mismo id sigue en curso, aquí se espera a que termine.
  INSERT INTO operaciones (id, empresa_id, usuario_id, tipo, huella)
  VALUES (p_id, v_emp, auth.uid(), p_tipo, v_huella) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO o FROM operaciones WHERE id = p_id;
    IF o.usuario_id <> auth.uid() OR o.empresa_id <> v_emp OR o.tipo <> p_tipo THEN
      RAISE EXCEPTION 'Identificador de operación inválido' USING ERRCODE = '42501';
    END IF;
    IF o.huella <> v_huella THEN
      RAISE EXCEPTION 'Tu intento anterior sí se guardó. Revisa el historial antes de registrar otro' USING ERRCODE = 'FN409';
    END IF;
    RETURN o.resultado || jsonb_build_object('repetida', true);
  END IF;

  CASE p_tipo
    WHEN 'pago' THEN
      v_res := public.registrar_pago_completo(
        p_prestamo_id => (a->>'p_prestamo_id')::uuid, p_empresa_id => v_emp, p_caja_id => (a->>'p_caja_id')::uuid,
        p_cobrador_id => (a->>'p_cobrador_id')::uuid, p_ruta_id => (a->>'p_ruta_id')::uuid, p_registrado_por => auth.uid(),
        p_monto => (a->>'p_monto')::numeric, p_metodo => a->>'p_metodo', p_fecha_pago => (a->>'p_fecha_pago')::date,
        p_gps_lat => (a->>'p_gps_lat')::double precision, p_gps_lng => (a->>'p_gps_lng')::double precision,
        p_distribution => a->'p_distribution', p_descuentos => nullif(a->'p_descuentos', 'null'::jsonb));
    WHEN 'liquidacion' THEN
      v_res := public.liquidar_prestamo(
        p_prestamo_id => (a->>'p_prestamo_id')::uuid, p_caja_id => (a->>'p_caja_id')::uuid, p_modo => a->>'p_modo',
        p_desc_mora_pct => (a->>'p_desc_mora_pct')::numeric, p_desc_interes_pct => (a->>'p_desc_interes_pct')::numeric,
        p_cobrador_id => (a->>'p_cobrador_id')::uuid, p_ruta_id => (a->>'p_ruta_id')::uuid, p_fecha_pago => (a->>'p_fecha_pago')::date,
        p_gps_lat => (a->>'p_gps_lat')::double precision, p_gps_lng => (a->>'p_gps_lng')::double precision,
        p_monto_esperado => (a->>'p_monto_esperado')::numeric, p_nota => a->>'p_nota');
    WHEN 'visita' THEN
      v_res := public.registrar_visita(
        p_prestamo_id => (a->>'p_prestamo_id')::uuid, p_cliente_id => (a->>'p_cliente_id')::uuid, p_resultado => a->>'p_resultado',
        p_notas => a->>'p_notas', p_cuota_id => (a->>'p_cuota_id')::uuid, p_monto_promesa => (a->>'p_monto_promesa')::numeric,
        p_fecha_promesa => (a->>'p_fecha_promesa')::date);
    WHEN 'promesa' THEN
      v_res := public.registrar_promesa_pago(
        p_prestamo_id => (a->>'p_prestamo_id')::uuid, p_cuota_id => (a->>'p_cuota_id')::uuid, p_monto => (a->>'p_monto')::numeric,
        p_fecha => (a->>'p_fecha')::date, p_notas => a->>'p_notas');
    ELSE RAISE EXCEPTION 'Tipo de operación inválido';
  END CASE;

  UPDATE operaciones SET resultado = v_res WHERE id = p_id;
  RETURN v_res;
END $$;

-- ── 7. Resumen semanal: lo cobrado en la semana ──────────────────
CREATE OR REPLACE FUNCTION public.cobrador_resumen_semanal(p_desde date, p_hasta date, p_cobrador uuid DEFAULT NULL::uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH e AS (SELECT public.get_user_empresa_id() AS emp)
  SELECT jsonb_build_object(
    'total', coalesce((
      SELECT sum(coalesce(a.capital_interes, 0)) FROM amortizacion a JOIN prestamos p ON p.id = a.prestamo_id
       WHERE a.fecha_vencimiento BETWEEN p_desde AND p_hasta
         AND (CASE WHEN p_cobrador IS NULL THEN a.empresa_id = e.emp
                   ELSE p.empresa_id = e.emp AND p.cobrador_id = p_cobrador END)), 0),
    'cobrado', coalesce((
      SELECT sum(coalesce(pg.monto_recibido, 0)) FROM pagos pg
       WHERE pg.empresa_id = e.emp AND pg.anulado = false AND pg.fecha_pago BETWEEN p_desde AND p_hasta
         AND (p_cobrador IS NULL OR pg.cobrador_id = p_cobrador)), 0))
  FROM e WHERE e.emp IS NOT NULL;
$$;

-- ── 8. Autor de cada movimiento e historial de cambios ───────────
ALTER TABLE public.movimientos_caja ALTER COLUMN registrado_por SET DEFAULT auth.uid();
ALTER TABLE public.cortes ADD COLUMN IF NOT EXISTS registrado_por uuid DEFAULT auth.uid();
ALTER TABLE public.promesas_pago ADD COLUMN IF NOT EXISTS registrado_por uuid DEFAULT auth.uid();

CREATE TABLE IF NOT EXISTS public.historial_cambios (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id  uuid,
  tabla       text NOT NULL,
  registro_id uuid,
  accion      text NOT NULL,
  antes       jsonb,
  despues     jsonb,
  usuario_id  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS historial_cambios_empresa_idx ON public.historial_cambios (empresa_id, id DESC);
ALTER TABLE public.historial_cambios ENABLE ROW LEVEL SECURITY;
-- Nadie lo edita ni lo borra desde la API, tampoco las Edge Functions.
REVOKE ALL ON public.historial_cambios FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.historial_cambios TO authenticated, service_role;
DROP POLICY IF EXISTS historial_select_admin ON public.historial_cambios;
CREATE POLICY historial_select_admin ON public.historial_cambios FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id())
         AND (SELECT public.has_role(auth.uid(), 'admin'::public.app_role) OR public.is_super_admin()));

-- Guarda solo los campos que cambiaron. TG_ARGV: columnas calculadas que no interesan.
CREATE OR REPLACE FUNCTION public.trg_historial_cambios() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_fila jsonb := coalesce(n, o);
  v_antes jsonb := o;
  v_despues jsonb := n;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(k, o->k), jsonb_object_agg(k, n->k) INTO v_antes, v_despues
      FROM jsonb_object_keys(n) k WHERE o->k IS DISTINCT FROM n->k AND k <> ALL (coalesce(TG_ARGV, '{}'));
    IF v_despues IS NULL THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO historial_cambios (empresa_id, tabla, registro_id, accion, antes, despues, usuario_id)
  VALUES ((v_fila->>'empresa_id')::uuid, TG_TABLE_NAME, (v_fila->>'id')::uuid, lower(TG_OP), v_antes, v_despues, auth.uid());
  RETURN NULL;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('clientes',         'INSERT OR UPDATE OR DELETE', ''),
      ('cajas',            'INSERT OR UPDATE OR DELETE', '''saldo_actual'''),
      ('rutas',            'INSERT OR UPDATE OR DELETE', ''),
      ('prestamos',        'UPDATE OR DELETE', ''),
      ('profiles',         'UPDATE OR DELETE', '''efectivo_en_mano'''),
      ('user_roles',       'INSERT OR UPDATE OR DELETE', ''),
      ('role_permissions', 'UPDATE OR DELETE', ''),
      ('promesas_pago',    'UPDATE OR DELETE', ''),
      ('cortes',           'UPDATE OR DELETE', ''),
      ('movimientos_caja', 'UPDATE OR DELETE', ''),
      ('pagos',            'DELETE OR UPDATE OF monto_recibido, metodo_pago, caja_id, cobrador_id, fecha_pago, anulado', '''descuentos''')) v(t, ev, arg)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS historial_cambios ON public.%I', r.t);
    EXECUTE format('CREATE TRIGGER historial_cambios AFTER %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_historial_cambios(%s)', r.ev, r.t, r.arg);
  END LOOP;
END $$;

-- Cambia los ids de cobrador, ruta, caja y cliente por su nombre para mostrarlos.
CREATE OR REPLACE FUNCTION public._historial_nombres(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT jsonb_object_agg(regexp_replace(k, '_id$', ''), CASE
    WHEN v = 'null' THEN v
    WHEN k IN ('cobrador_id', 'user_id', 'anulado_por', 'cancelado_por') THEN coalesce((SELECT to_jsonb(nombre_completo) FROM profiles WHERE id = (v#>>'{}')::uuid), v)
    WHEN k = 'ruta_id' THEN coalesce((SELECT to_jsonb(nombre) FROM rutas WHERE id = (v#>>'{}')::uuid), v)
    WHEN k = 'caja_id' THEN coalesce((SELECT to_jsonb(nombre) FROM cajas WHERE id = (v#>>'{}')::uuid), v)
    WHEN k = 'cliente_id' THEN coalesce((SELECT to_jsonb(nombre_completo) FROM clientes WHERE id = (v#>>'{}')::uuid), v)
    ELSE v END)
  FROM jsonb_each(p) x(k, v)
$$;
REVOKE EXECUTE ON FUNCTION public._historial_nombres(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._historial_nombres(jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.historial_listado(p_search text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH x AS (
    SELECT h.*, coalesce(u.nombre_completo, 'Sistema') AS usuario,
           coalesce(cl.nombre_completo, ca.nombre, ru.nombre, pf.nombre_completo, pr.id_prestamo, ur.nombre_completo, h.antes->>'nombre_completo', h.antes->>'nombre') AS registro
      FROM historial_cambios h
      LEFT JOIN profiles u ON u.id = h.usuario_id
      LEFT JOIN clientes cl ON h.tabla = 'clientes' AND cl.id = h.registro_id
      LEFT JOIN cajas ca ON h.tabla = 'cajas' AND ca.id = h.registro_id
      LEFT JOIN rutas ru ON h.tabla = 'rutas' AND ru.id = h.registro_id
      LEFT JOIN profiles pf ON h.tabla = 'profiles' AND pf.id = h.registro_id
      LEFT JOIN prestamos pr ON pr.id = CASE WHEN h.tabla = 'prestamos' THEN h.registro_id
                                             ELSE coalesce((SELECT prestamo_id FROM pagos WHERE h.tabla = 'pagos' AND id = h.registro_id),
                                                           (coalesce(h.despues, h.antes)->>'prestamo_id')::uuid) END
      LEFT JOIN user_roles r ON h.tabla = 'user_roles' AND r.id = h.registro_id
      LEFT JOIN profiles ur ON ur.id = r.user_id
     WHERE h.empresa_id = public.get_user_empresa_id()
  ), f AS (
    SELECT * FROM x
     WHERE nullif(btrim(p_search), '') IS NULL
        OR concat_ws(' ', usuario, registro, tabla) ILIKE '%' || btrim(p_search) || '%'
     ORDER BY id DESC LIMIT p_limit + 1 OFFSET p_offset
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'tabla', g.tabla, 'accion', g.accion,
      'registro', g.registro, 'usuario', g.usuario, 'created_at', g.created_at,
      'antes', CASE WHEN g.accion = 'update' THEN public._historial_nombres(g.antes) END,
      'despues', CASE WHEN g.accion = 'update' THEN public._historial_nombres(g.despues) END) ORDER BY g.id DESC) FROM (SELECT * FROM f ORDER BY id DESC LIMIT p_limit) g), '[]'::jsonb),
    'has_more', (SELECT count(*) > p_limit FROM f))
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reasignar_prestamo(uuid, uuid, uuid)', 'ejecutar_operacion(uuid, text, jsonb)',
                           'cobrador_resumen_semanal(date, date, uuid)', 'historial_listado(text, integer, integer)'] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.trg_historial_cambios() FROM PUBLIC, anon, authenticated;
