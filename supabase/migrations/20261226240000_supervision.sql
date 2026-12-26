-- Supervisión: avance del día por cobrador, avisos por revisar, reasignación de cartera, tope de efectivo y meta.
-- Se puede aplicar más de una vez.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS tope_efectivo numeric CHECK (tope_efectivo > 0);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS meta_diaria numeric CHECK (meta_diaria > 0);

CREATE TABLE IF NOT EXISTS public.reasignaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  de_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  a_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  sin_cobrador boolean NOT NULL DEFAULT false,
  motivo text NOT NULL,
  prestamos uuid[] NOT NULL,
  rutas uuid[] NOT NULL DEFAULT '{}',
  saldo numeric NOT NULL DEFAULT 0,
  usuario_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  regresada_at timestamptz,
  regresada_por uuid
);
CREATE INDEX IF NOT EXISTS reasignaciones_empresa_idx ON public.reasignaciones (empresa_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reasignaciones_de_idx ON public.reasignaciones (de_id, created_at DESC);

-- Lo que ya se revisó. n: cuántos casos había; si aparecen más, el aviso regresa.
CREATE TABLE IF NOT EXISTS public.supervision_revisiones (
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  clave text NOT NULL,
  n integer NOT NULL,
  nota text,
  usuario_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, clave)
);
ALTER TABLE public.reasignaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supervision_revisiones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reasignaciones, public.supervision_revisiones FROM anon, authenticated;
GRANT ALL ON public.reasignaciones, public.supervision_revisiones TO service_role;

CREATE INDEX IF NOT EXISTS pagos_empresa_creado_idx ON public.pagos (empresa_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_gestiones_empresa_creado_idx ON public.crm_gestiones (empresa_id, created_at DESC);

CREATE OR REPLACE FUNCTION public._metros(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) RETURNS double precision
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN a_lat <> 0 AND b_lat <> 0 THEN 12742000 * asin(least(1, sqrt(
    power(sin(radians(a_lat - b_lat) / 2), 2) + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(a_lng - b_lng) / 2), 2)))) END
$$;

CREATE OR REPLACE FUNCTION public._supervisor_empresa() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
BEGIN
  IF NOT (public.is_super_admin() OR coalesce(public.rol_actual()::text IN ('admin', 'supervisor'), false)) THEN
    RAISE EXCEPTION 'No tienes permiso para supervisar' USING ERRCODE = '42501';
  END IF;
  RETURN public._integ_empresa();
END $$;

-- Movimientos de campo (cobros y visitas) dentro del alcance de quien consulta.
CREATE OR REPLACE FUNCTION public._supervision_movs(p_emp uuid, p_desde timestamptz, p_hasta timestamptz, p_cobrador uuid DEFAULT NULL)
RETURNS TABLE (id uuid, tipo text, quien uuid, hora timestamptz, dia date, prestamo_id uuid, cliente_id uuid, cliente text, monto numeric, metodo text,
               resultado text, foto text, anulado boolean, lat double precision, lng double precision, metros double precision, margen integer)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH al AS MATERIALIZED (SELECT public._alcance_total() AS todo, public._mis_rutas() AS rutas),
  m AS (
    SELECT x.id, 'pago' AS tipo, coalesce(x.cobrador_id, x.registrado_por) AS quien, x.created_at AS hora, x.fecha_pago AS dia, x.prestamo_id,
           x.monto_recibido AS monto, coalesce(x.metodo_pago, 'Efectivo') AS metodo, NULL::text AS resultado, NULL::text AS foto, coalesce(x.anulado, false) AS anulado,
           nullif(x.gps_lat, 0) AS lat, nullif(x.gps_lng, 0) AS lng, 0 AS margen
      FROM pagos x WHERE x.empresa_id = p_emp AND x.created_at >= p_desde AND x.created_at < p_hasta
    UNION ALL
    SELECT g.id, 'visita', g.registrado_por, g.created_at, (g.created_at AT TIME ZONE 'America/Mexico_City')::date, g.prestamo_id,
           NULL, NULL, g.resultado, g.foto, false, nullif(g.gps_lat, 0), nullif(g.gps_lng, 0), coalesce(g.gps_precision, 0)
      FROM crm_gestiones g WHERE g.empresa_id = p_emp AND g.tipo_gestion = 'visita' AND g.created_at >= p_desde AND g.created_at < p_hasta
  )
  SELECT m.id, m.tipo, m.quien, m.hora, m.dia, m.prestamo_id, p.cliente_id, coalesce(c.nombre_completo, '—'), m.monto, m.metodo, m.resultado, m.foto, m.anulado,
         m.lat, m.lng, public._metros(m.lat, m.lng, c.gps_lat, c.gps_lng), m.margen
    FROM m CROSS JOIN al JOIN prestamos p ON p.id = m.prestamo_id LEFT JOIN clientes c ON c.id = p.cliente_id
   WHERE (al.todo OR p.ruta_id = ANY (al.rutas) OR p.cobrador_id = auth.uid()) AND (p_cobrador IS NULL OR m.quien = p_cobrador)
$$;

-- ── Avance del día ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.supervision_hoy() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_inicio timestamptz := (now() AT TIME ZONE 'America/Mexico_City')::date::timestamp AT TIME ZONE 'America/Mexico_City';
  v_todo boolean := public._alcance_total();
  v_rutas uuid[] := public._mis_rutas();
BEGIN
  RETURN (
  WITH r AS (
    SELECT x.*, (x.promesa->>'fecha')::date AS promete,
           -- Le toca hoy: ya se atendió, prometió para hoy o antes, o debe y no tiene promesa.
           (x."cobradoHoy" > 0 OR x.visita IS NOT NULL OR coalesce((x.promesa->>'fecha')::date <= v_hoy, x.debe > 0)) AS toca
      FROM jsonb_to_recordset(public.ruta_hoy()) AS x(id uuid, "rutaId" uuid, "cobradorId" uuid, debe numeric, vencidas int, saldo numeric, promesa jsonb, visita jsonb, "cobradoHoy" numeric)
     WHERE v_todo OR x."rutaId" = ANY (v_rutas) OR x."cobradorId" = auth.uid()
  ), cartera AS (
    SELECT "cobradorId" AS cid, count(*) FILTER (WHERE saldo > 0) AS prestamos, sum(saldo) AS saldo, sum(debe) FILTER (WHERE toca) AS debe,
           count(*) FILTER (WHERE toca) AS visitas, count(*) FILTER (WHERE "cobradoHoy" > 0 OR visita IS NOT NULL) AS atendidos,
           count(*) FILTER (WHERE promete = v_hoy) AS promesas, coalesce(sum((promesa->>'monto')::numeric) FILTER (WHERE promete = v_hoy), 0) AS prometido,
           count(*) FILTER (WHERE promete < v_hoy) AS incumplidas
      FROM r GROUP BY 1
  ), movs AS MATERIALIZED (SELECT * FROM public._supervision_movs(v_emp, v_inicio, 'infinity') WHERE NOT anulado
  ), hechos AS (
    SELECT quien AS cid, coalesce(sum(monto) FILTER (WHERE dia >= v_hoy), 0) AS cobrado, coalesce(sum(monto) FILTER (WHERE dia >= v_hoy AND metodo = 'Efectivo'), 0) AS efectivo,
           count(*) FILTER (WHERE tipo = 'pago') AS cobros, count(*) FILTER (WHERE tipo = 'visita') AS sin_pago, max(hora) AS ultimo,
           (array_agg(jsonb_build_object('lat', lat, 'lng', lng, 'hora', hora) ORDER BY hora DESC) FILTER (WHERE lat IS NOT NULL))[1] AS punto
      FROM movs WHERE quien IS NOT NULL GROUP BY 1
  ), gente AS (
    -- Quien tiene cartera o movimiento hoy; además, todos los cobradores activos si se ve la empresa completa.
    SELECT cid FROM cartera WHERE cid IS NOT NULL UNION SELECT cid FROM hechos
    UNION SELECT p.id FROM profiles p JOIN user_roles u ON u.user_id = p.id AND u.role = 'cobrador' WHERE v_todo AND p.empresa_id = v_emp AND p.activo
  ), eq AS (
    SELECT p.id, p.nombre_completo AS nombre, p.activo, p.tope_efectivo, p.meta_diaria, coalesce(p.efectivo_en_mano, 0) AS mano, c.*, h.*, j.estado, j.abierta_at, j.cerrada_at, d.pendientes
      FROM gente g JOIN profiles p ON p.id = g.cid AND p.empresa_id = v_emp
      LEFT JOIN cartera c ON c.cid = g.cid LEFT JOIN hechos h ON h.cid = g.cid
      LEFT JOIN LATERAL (SELECT * FROM jornadas x WHERE x.cobrador_id = p.id AND x.empresa_id = v_emp AND (x.estado <> 'recibida' OR x.cerrada_at >= v_inicio)
                          ORDER BY (x.estado = 'abierta') DESC, x.abierta_at DESC LIMIT 1) j ON true
      LEFT JOIN LATERAL (SELECT sum(x.pendientes)::int AS pendientes FROM dispositivos x WHERE x.usuario_id = p.id AND x.visto_at > now() - interval '7 days') d ON true
  )
  SELECT jsonb_build_object(
    'equipo', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'activo', e.activo, 'prestamos', coalesce(e.prestamos, 0), 'saldo', coalesce(e.saldo, 0),
        'debe', coalesce(e.debe, 0), 'visitas', coalesce(e.visitas, 0), 'atendidos', coalesce(e.atendidos, 0), 'promesas', coalesce(e.promesas, 0),
        'prometido', coalesce(e.prometido, 0), 'incumplidas', coalesce(e.incumplidas, 0), 'cobrado', coalesce(e.cobrado, 0), 'efectivo', coalesce(e.efectivo, 0),
        'cobros', coalesce(e.cobros, 0), 'sinPago', coalesce(e.sin_pago, 0), 'ultimo', e.ultimo, 'punto', e.punto, 'enMano', e.mano, 'tope', e.tope_efectivo,
        'meta', e.meta_diaria, 'caja', e.estado, 'sinSubir', coalesce(e.pendientes, 0)) ORDER BY coalesce(e.visitas, 0) DESC, e.nombre) FROM eq e), '[]'::jsonb),
    'sinAsignar', (SELECT jsonb_build_object('prestamos', prestamos, 'saldo', saldo, 'debe', coalesce(debe, 0), 'visitas', visitas, 'atendidos', atendidos, 'promesas', promesas)
                     FROM cartera WHERE cid IS NULL AND prestamos > 0),
    'cobrado', (SELECT coalesce(sum(monto) FILTER (WHERE dia >= v_hoy), 0) FROM movs),
    'puedeReasignar', public.tiene_permiso('prestamos', 'reasignar'),
    'puedeLimites', public.is_super_admin() OR public.has_role(auth.uid(), 'admin')));
END $$;

-- ── Avisos por revisar (no acusan ni bloquean) ───────────────────
CREATE OR REPLACE FUNCTION public._supervision_avisos(p_emp uuid)
RETURNS TABLE (clave text, tipo text, quien uuid, dia date, n integer, total numeric, prestamo_id uuid, detalle text)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH m AS MATERIALIZED (SELECT * FROM public._supervision_movs(p_emp, now() - interval '7 days', 'infinity') WHERE quien IS NOT NULL),
  lejos AS (SELECT * FROM m WHERE NOT anulado AND metros > 300 + margen),
  -- Varios clientes cobrados casi en el mismo sitio, sin contar a los que viven ahí.
  juntos AS (
    SELECT a.id, a.quien, a.dia, count(DISTINCT b.cliente_id) AS n, sum(b.monto) AS total
      FROM m a JOIN m b ON b.quien = a.quien AND b.dia = a.dia AND b.tipo = 'pago' AND NOT b.anulado AND coalesce(b.metros, 1e9) > 300
       AND abs(b.lat - a.lat) < 0.001 AND public._metros(a.lat, a.lng, b.lat, b.lng) <= 50
     WHERE a.tipo = 'pago' AND NOT a.anulado AND a.lat IS NOT NULL GROUP BY 1, 2, 3 HAVING count(DISTINCT b.cliente_id) >= 5
  )
  SELECT 'lejos:' || quien || ':' || dia, 'lejos', quien, dia, count(*)::int, sum(monto), NULL::uuid, NULL::text FROM lejos GROUP BY quien, dia
  UNION ALL
  (SELECT DISTINCT ON (quien, dia) 'juntos:' || quien || ':' || dia, 'juntos', quien, dia, n::int, total, NULL::uuid, NULL::text FROM juntos ORDER BY quien, dia, n DESC, total DESC)
  UNION ALL
  SELECT 'anulados:' || x.quien || ':' || x.d, 'anulados', x.quien, x.d, count(*)::int, sum(x.monto_recibido), NULL::uuid, NULL::text
    FROM (SELECT coalesce(y.cobrador_id, y.registrado_por) AS quien, (y.anulado_en AT TIME ZONE 'America/Mexico_City')::date AS d, y.monto_recibido
            FROM pagos y WHERE y.empresa_id = p_emp AND y.anulado AND y.anulado_en >= now() - interval '7 days' AND public._prestamo_en_alcance(y.prestamo_id)) x
   WHERE x.quien IS NOT NULL GROUP BY 1, 2, 3, 4 HAVING count(*) >= 2
  UNION ALL
  SELECT 'rechazado:' || o.id, 'rechazado', o.usuario_id, (coalesce(o.hecha_en, o.created_at) AT TIME ZONE 'America/Mexico_City')::date, 1, o.monto, o.prestamo_id,
         concat_ws(' · ', (SELECT c.nombre_completo FROM prestamos p JOIN clientes c ON c.id = p.cliente_id WHERE p.id = o.prestamo_id AND p.empresa_id = p_emp), o.motivo)
    FROM operaciones_rechazadas o WHERE o.empresa_id = p_emp AND o.tipo = 'pago' AND NOT EXISTS (SELECT 1 FROM operaciones q WHERE q.id = o.id)
     AND (public._alcance_total() OR public._prestamo_en_alcance(o.prestamo_id))
$$;

CREATE OR REPLACE FUNCTION public.supervision_avisos() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE v_emp uuid := public._supervisor_empresa();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('clave', a.clave, 'tipo', a.tipo, 'cobradorId', a.quien, 'cobrador', coalesce(p.nombre_completo, '—'), 'dia', a.dia,
            'n', a.n, 'total', a.total, 'prestamoId', a.prestamo_id, 'detalle', a.detalle) ORDER BY a.tipo = 'rechazado' DESC, a.dia DESC, a.n DESC), '[]'::jsonb)
            FROM public._supervision_avisos(v_emp) a LEFT JOIN profiles p ON p.id = a.quien
           WHERE NOT EXISTS (SELECT 1 FROM supervision_revisiones r WHERE r.empresa_id = v_emp AND r.clave = a.clave AND r.n >= a.n));
END $$;

CREATE OR REPLACE FUNCTION public.supervision_revisar(p_clave text, p_n integer, p_nota text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  a record;
BEGIN
  SELECT * INTO a FROM public._supervision_avisos(v_emp) x WHERE x.clave = p_clave;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ese aviso ya no existe'; END IF;
  IF a.quien = auth.uid() AND public.rol_actual()::text <> 'admin' AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Los avisos sobre tus propios cobros los revisa un administrador' USING ERRCODE = '42501';
  END IF;
  INSERT INTO supervision_revisiones (empresa_id, clave, n, nota, usuario_id) VALUES (v_emp, p_clave, least(p_n, a.n), nullif(btrim(left(p_nota, 300)), ''), auth.uid())
  ON CONFLICT (empresa_id, clave) DO UPDATE SET n = excluded.n, nota = excluded.nota, usuario_id = excluded.usuario_id, created_at = now();
END $$;

-- ── El día de un cobrador, movimiento por movimiento ─────────────
CREATE OR REPLACE FUNCTION public.supervision_dia(p_cobrador uuid, p_dia date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'tipo', tipo, 'hora', hora, 'prestamoId', prestamo_id, 'cliente', cliente, 'monto', monto, 'metodo', metodo,
            'resultado', resultado, 'foto', foto, 'anulado', anulado, 'lat', lat, 'lng', lng, 'metros', round(metros::numeric), 'lejos', coalesce(metros > 300 + margen, false)) ORDER BY hora), '[]'::jsonb)
            FROM public._supervision_movs(v_emp, p_dia::timestamp AT TIME ZONE 'America/Mexico_City', (p_dia + 4)::timestamp AT TIME ZONE 'America/Mexico_City', p_cobrador)
           WHERE dia = p_dia);
END $$;

-- ── Reasignar cartera ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._cartera_ids(p_emp uuid, p_de uuid, p_rutas uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(array_agg(p.id), '{}') FROM prestamos p
   WHERE p.empresa_id = p_emp AND p.cobrador_id IS NOT DISTINCT FROM p_de AND p.estado::text IN ('Activo', 'Al día', 'Vencido')
     AND (p_rutas IS NULL OR p.ruta_id = ANY (p_rutas)) AND (public._alcance_total() OR p.ruta_id = ANY (public._mis_rutas()))
$$;

-- p_de nulo: lo que no tiene cobrador. p_rutas nulo: todas.
CREATE OR REPLACE FUNCTION public.cartera_reasignar(p_de uuid, p_a uuid, p_motivo text, p_rutas uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_ids uuid[];
  v_rutas uuid[];
  v_id uuid;
BEGIN
  IF NOT public.tiene_permiso('prestamos', 'reasignar') THEN RAISE EXCEPTION 'No tienes permiso para reasignar préstamos' USING ERRCODE = '42501'; END IF;
  IF nullif(btrim(p_motivo), '') IS NULL THEN RAISE EXCEPTION 'Escribe el motivo'; END IF;
  IF p_a IS NULL OR p_a IS NOT DISTINCT FROM p_de THEN RAISE EXCEPTION 'Elige a otro cobrador'; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_a AND empresa_id = v_emp AND activo) THEN
    RAISE EXCEPTION 'El cobrador no existe, está inactivo o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  v_ids := public._cartera_ids(v_emp, p_de, p_rutas);
  IF cardinality(v_ids) = 0 THEN RAISE EXCEPTION 'No hay préstamos vigentes por reasignar'; END IF;
  UPDATE prestamos SET cobrador_id = p_a WHERE id = ANY (v_ids);
  WITH u AS (UPDATE rutas SET cobrador_id = p_a
              WHERE empresa_id = v_emp AND cobrador_id IS NOT DISTINCT FROM p_de AND (p_rutas IS NULL OR id = ANY (p_rutas))
                AND (p_de IS NOT NULL OR EXISTS (SELECT 1 FROM prestamos p WHERE p.id = ANY (v_ids) AND p.ruta_id = rutas.id))
                AND (public._alcance_total() OR id = ANY (public._mis_rutas())) RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_rutas FROM u;
  INSERT INTO reasignaciones (empresa_id, de_id, a_id, sin_cobrador, motivo, prestamos, rutas, saldo, usuario_id)
  VALUES (v_emp, p_de, p_a, p_de IS NULL, left(btrim(p_motivo), 300), v_ids, v_rutas,
          (SELECT coalesce(sum(saldo_total), 0) FROM amortizacion WHERE prestamo_id = ANY (v_ids) AND status IS DISTINCT FROM 'Pagada'), auth.uid()) RETURNING id INTO v_id;
  INSERT INTO notificaciones (empresa_id, user_id, titulo, mensaje, tipo, link)
  VALUES (v_emp, p_a, 'Cartera asignada', format('Tienes %s préstamos nuevos en tu ruta.', cardinality(v_ids)), 'info', '/mi-cobranza');
  RETURN jsonb_build_object('id', v_id, 'prestamos', cardinality(v_ids));
END $$;

-- Regresa solo lo que siga con quien lo recibió.
CREATE OR REPLACE FUNCTION public.cartera_regresar(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  r public.reasignaciones;
  n integer;
BEGIN
  IF NOT public.tiene_permiso('prestamos', 'reasignar') THEN RAISE EXCEPTION 'No tienes permiso para reasignar préstamos' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM reasignaciones WHERE id = p_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La reasignación no existe' USING ERRCODE = '42501'; END IF;
  IF r.regresada_at IS NOT NULL THEN RAISE EXCEPTION 'Esa cartera ya se regresó'; END IF;
  IF NOT r.sin_cobrador AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = r.de_id AND empresa_id = v_emp AND activo) THEN
    RAISE EXCEPTION 'El cobrador anterior ya no está activo';
  END IF;
  IF NOT public._alcance_total() AND EXISTS (SELECT 1 FROM prestamos WHERE id = ANY (r.prestamos) AND (ruta_id = ANY (public._mis_rutas())) IS NOT TRUE) THEN
    RAISE EXCEPTION 'Esa cartera incluye rutas que no supervisas' USING ERRCODE = '42501';
  END IF;
  UPDATE prestamos SET cobrador_id = r.de_id WHERE id = ANY (r.prestamos) AND empresa_id = v_emp AND cobrador_id = r.a_id AND estado::text IN ('Activo', 'Al día', 'Vencido');
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE rutas SET cobrador_id = r.de_id WHERE id = ANY (r.rutas) AND empresa_id = v_emp AND cobrador_id = r.a_id;
  UPDATE reasignaciones SET regresada_at = now(), regresada_por = auth.uid() WHERE id = p_id;
  RETURN jsonb_build_object('prestamos', n);
END $$;

-- Lo que se puede mover, a quién, y lo ya movido.
CREATE OR REPLACE FUNCTION public.cartera_opciones() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_todo boolean := public._alcance_total();
  v_rutas uuid[] := public._mis_rutas();
BEGIN
  RETURN jsonb_build_object(
    'grupos', (SELECT coalesce(jsonb_agg(jsonb_build_object('cobradorId', g.cobrador_id, 'rutaId', g.ruta_id, 'ruta', ru.nombre, 'prestamos', g.n) ORDER BY ru.nombre NULLS LAST), '[]'::jsonb)
                 FROM (SELECT cobrador_id, ruta_id, count(*) AS n FROM prestamos WHERE empresa_id = v_emp AND estado::text IN ('Activo', 'Al día', 'Vencido')
                          AND (v_todo OR ruta_id = ANY (v_rutas)) GROUP BY 1, 2) g LEFT JOIN rutas ru ON ru.id = g.ruta_id),
    'personas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre_completo, 'activo', p.activo,
                          'sinSubir', (SELECT coalesce(sum(d.pendientes), 0) FROM dispositivos d WHERE d.usuario_id = p.id)) ORDER BY p.nombre_completo), '[]'::jsonb)
                   FROM profiles p WHERE p.empresa_id = v_emp),
    'historial', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.f DESC), '[]'::jsonb) FROM (
        SELECT r.created_at AS f, jsonb_build_object('id', r.id, 'de', CASE WHEN r.sin_cobrador THEN 'Sin cobrador' ELSE coalesce(d.nombre_completo, '—') END, 'a', coalesce(a.nombre_completo, '—'),
                 'motivo', r.motivo, 'prestamos', cardinality(r.prestamos), 'saldo', r.saldo, 'usuario', u.nombre_completo, 'fecha', r.created_at, 'regresada', r.regresada_at) AS j
          FROM reasignaciones r LEFT JOIN profiles d ON d.id = r.de_id LEFT JOIN profiles a ON a.id = r.a_id LEFT JOIN profiles u ON u.id = r.usuario_id
         WHERE r.empresa_id = v_emp AND (v_todo OR r.usuario_id = auth.uid()) ORDER BY r.created_at DESC LIMIT 20) x));
END $$;

-- Lo cobrado sin señal antes de que le quitaran el préstamo todavía se puede subir.
CREATE OR REPLACE FUNCTION public._exigir_prestamo(p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_hecha timestamptz := nullif(current_setting('app.hecha_en', true), '')::timestamptz;
BEGIN
  IF auth.uid() IS NULL OR public._prestamo_en_alcance(p_id) THEN RETURN; END IF;
  IF v_hecha IS NOT NULL AND EXISTS (
       SELECT 1 FROM reasignaciones r WHERE r.empresa_id = public.get_user_empresa_id() AND p_id = ANY (r.prestamos)
          AND ((r.de_id = auth.uid() AND r.created_at >= v_hecha) OR (r.a_id = auth.uid() AND r.created_at <= v_hecha AND r.regresada_at >= v_hecha))) THEN RETURN; END IF;
  RAISE EXCEPTION 'Este préstamo no existe o no está asignado a ti' USING ERRCODE = '42501';
END $$;

-- ── Tope de efectivo y meta ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cobrador_limites(p_cobrador uuid, p_tope numeric, p_meta numeric, p_todos boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._supervisor_empresa();
BEGIN
  IF NOT (public.is_super_admin() OR public.has_role(auth.uid(), 'admin')) THEN RAISE EXCEPTION 'Solo un administrador cambia topes y metas' USING ERRCODE = '42501'; END IF;
  IF p_tope <= 0 OR p_meta <= 0 THEN RAISE EXCEPTION 'El monto debe ser mayor a cero'; END IF;
  UPDATE profiles p SET tope_efectivo = round(p_tope, 2), meta_diaria = round(p_meta, 2)
   WHERE p.empresa_id = v_emp AND (p.id = p_cobrador OR (p_todos AND EXISTS (SELECT 1 FROM user_roles u WHERE u.user_id = p.id AND u.role = 'cobrador')));
  IF NOT FOUND THEN RAISE EXCEPTION 'El cobrador no existe' USING ERRCODE = '42501'; END IF;
END $$;

-- Avisa una vez, al pasarse del tope. Nunca impide cobrar.
CREATE OR REPLACE FUNCTION public.trg_tope_efectivo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO notificaciones (empresa_id, user_id, titulo, mensaje, tipo, link)
  SELECT NEW.empresa_id, pr.id, 'Tope de efectivo superado',
         format('%s trae %s en efectivo; su tope es %s.', NEW.nombre_completo, public._integ_fmt(NEW.efectivo_en_mano), public._integ_fmt(NEW.tope_efectivo)), 'warning', '/supervision'
    FROM profiles pr WHERE pr.empresa_id = NEW.empresa_id AND EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = pr.id AND ur.role = 'admin');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS tope_efectivo ON public.profiles;
CREATE TRIGGER tope_efectivo AFTER UPDATE OF efectivo_en_mano ON public.profiles FOR EACH ROW
  WHEN (NEW.efectivo_en_mano > NEW.tope_efectivo AND coalesce(OLD.efectivo_en_mano, 0) <= NEW.tope_efectivo) EXECUTE FUNCTION public.trg_tope_efectivo();

DO $do$
DECLARE
  d text := pg_get_functiondef('public.mi_jornada()'::regprocedure);
  n text := replace(d, '    ''jornada'', CASE', '    ''limites'', (SELECT jsonb_build_object(''tope'', tope_efectivo, ''meta'', meta_diaria, ''enMano'', coalesce(efectivo_en_mano, 0)) FROM profiles WHERE id = auth.uid()),
    ''jornada'', CASE');
BEGIN
  IF d LIKE '%tope_efectivo%' THEN RETURN; END IF;
  IF n = d THEN RAISE EXCEPTION 'mi_jornada cambió: revisa los límites'; END IF;
  EXECUTE n;
END $do$;

REVOKE ALL ON FUNCTION public._metros(double precision, double precision, double precision, double precision), public._supervisor_empresa(),
  public._supervision_movs(uuid, timestamptz, timestamptz, uuid), public._supervision_avisos(uuid), public._cartera_ids(uuid, uuid, uuid[]), public._exigir_prestamo(uuid),
  public.trg_tope_efectivo() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.supervision_hoy(), public.supervision_avisos(), public.supervision_revisar(text, integer, text), public.supervision_dia(uuid, date),
  public.cartera_reasignar(uuid, uuid, text, uuid[]), public.cartera_regresar(uuid), public.cartera_opciones(), public.cobrador_limites(uuid, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supervision_hoy(), public.supervision_avisos(), public.supervision_revisar(text, integer, text), public.supervision_dia(uuid, date),
  public.cartera_reasignar(uuid, uuid, text, uuid[]), public.cartera_regresar(uuid), public.cartera_opciones(), public.cobrador_limites(uuid, numeric, numeric, boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
