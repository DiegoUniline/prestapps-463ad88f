-- App del cobrador: ruta del día, visitas con foto y ubicación, y jornada con arqueo.
-- Se puede aplicar más de una vez.

-- ── Ruta: una fila por préstamo vigente ──────────────────────────
CREATE OR REPLACE FUNCTION public.ruta_hoy(p_cobrador uuid DEFAULT NULL, p_prestamo uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy,
                    date_trunc('day', now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City' AS inicio,
                    public.get_user_empresa_id() AS emp)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'folio', p.id_prestamo, 'clienteId', p.cliente_id, 'cliente', coalesce(cl.nombre_completo, '—'),
    'telefono', nullif(cl.telefono, ''), 'direccion', nullif(cl.direccion, ''),
    'lat', nullif(cl.gps_lat, 0), 'lng', nullif(cl.gps_lng, 0),
    'ruta', ru.nombre, 'rutaId', p.ruta_id, 'cobradorId', p.cobrador_id,
    'cuotaId', am.sig->>'id', 'cuota', (am.sig->>'n')::int, 'cuotas', p.num_cuotas, 'vence', am.sig->>'f',
    'cuotaMonto', coalesce((am.sig->>'s')::numeric, 0),
    'debe', coalesce(am.debe, 0), 'vencidas', coalesce(am.vencidas, 0), 'atraso', coalesce(h.hoy - am.desde, 0),
    'mora', coalesce(am.mora, 0), 'saldo', coalesce(am.saldo, 0),
    'promesa', pr.j, 'visita', vi.j, 'cobradoHoy', coalesce(pg.total, 0)) ORDER BY am.desde NULLS LAST, cl.nombre_completo), '[]'::jsonb)
  FROM h
  JOIN prestamos p ON p.empresa_id = h.emp
  LEFT JOIN clientes cl ON cl.id = p.cliente_id
  LEFT JOIN rutas ru ON ru.id = p.ruta_id
  LEFT JOIN LATERAL (
    SELECT sum(a.saldo_total) AS saldo, sum(a.saldo_mora) AS mora,
           sum(a.saldo_total) FILTER (WHERE a.fecha_vencimiento <= h.hoy) AS debe,
           count(*) FILTER (WHERE a.fecha_vencimiento < h.hoy) AS vencidas,
           min(a.fecha_vencimiento) FILTER (WHERE a.fecha_vencimiento < h.hoy) AS desde,
           (array_agg(jsonb_build_object('id', a.id, 'n', a.num_cuota, 'f', a.fecha_vencimiento, 's', a.saldo_total) ORDER BY a.num_cuota))[1] AS sig
      FROM amortizacion a WHERE a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND coalesce(a.saldo_total, 0) > 0
  ) am ON true
  LEFT JOIN LATERAL (
    SELECT sum(x.monto_recibido) AS total FROM pagos x
     WHERE x.prestamo_id = p.id AND NOT coalesce(x.anulado, false) AND x.created_at >= h.inicio
  ) pg ON true
  LEFT JOIN LATERAL (
    -- La última promesa, mientras no se haya cobrado lo prometido.
    SELECT jsonb_build_object('fecha', u.fecha_prometida, 'monto', u.monto_prometido) AS j
      FROM (SELECT * FROM promesas_pago q WHERE q.prestamo_id = p.id AND q.status = 'Pendiente' ORDER BY q.created_at DESC LIMIT 1) u
     WHERE coalesce((SELECT sum(x.monto_recibido) FROM pagos x
                      WHERE x.prestamo_id = p.id AND NOT coalesce(x.anulado, false) AND x.created_at > u.created_at), 0) < u.monto_prometido
  ) pr ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object('resultado', g.resultado, 'hora', g.created_at) AS j FROM crm_gestiones g
     WHERE g.prestamo_id = p.id AND g.tipo_gestion = 'visita' AND g.created_at >= h.inicio ORDER BY g.created_at DESC LIMIT 1
  ) vi ON true
  WHERE (p_cobrador IS NULL OR p.cobrador_id = p_cobrador) AND (p_prestamo IS NULL OR p.id = p_prestamo)
    AND (p.estado::text IN ('Activo', 'Al día', 'Vencido') OR (p.estado::text = 'Liquidado' AND pg.total > 0));
$$;
REVOKE ALL ON FUNCTION public.ruta_hoy(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ruta_hoy(uuid, uuid) TO authenticated;

-- ── Cobro: sin distribución, el servidor reparte (mora, interés y capital, cuota por cuota) ──
DO $do$
DECLARE
  d text := pg_get_functiondef('public.registrar_pago_completo(uuid,uuid,uuid,uuid,uuid,uuid,numeric,text,date,double precision,double precision,jsonb,jsonb)'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%/*reparto*/%' THEN RETURN; END IF;
  n := replace(d, '  v_res := public._pagos_registrar_pago(',
$r$  /*reparto*/ IF v_dist IS NULL OR jsonb_typeof(v_dist) <> 'array' OR jsonb_array_length(v_dist) = 0 THEN
    v_dist := '[]'::jsonb;
    v_monto := round(p_monto, 2);
    FOR a IN SELECT * FROM public.amortizacion WHERE prestamo_id = p_prestamo_id AND coalesce(saldo_total, 0) > 0 ORDER BY num_cuota FOR UPDATE LOOP
      EXIT WHEN v_monto <= 0;
      v_d := jsonb_build_object('cuotaId', a.id, 'mora', least(v_monto, round(coalesce(a.saldo_mora, 0), 2)));
      v_monto := v_monto - (v_d->>'mora')::numeric;
      v_d := v_d || jsonb_build_object('interes', least(v_monto, round(coalesce(a.saldo_interes, 0), 2)));
      v_monto := v_monto - (v_d->>'interes')::numeric;
      v_d := v_d || jsonb_build_object('capital', least(v_monto, round(coalesce(a.saldo_capital, 0), 2)));
      v_monto := v_monto - (v_d->>'capital')::numeric;
      v_dist := v_dist || v_d;
    END LOOP;
  END IF;

  v_res := public._pagos_registrar_pago($r$);
  IF n = d THEN RAISE EXCEPTION 'registrar_pago_completo cambió: revisa el reparto'; END IF;
  EXECUTE n;
END $do$;

-- ── Visitas con ubicación y foto ─────────────────────────────────
ALTER TABLE public.crm_gestiones ADD COLUMN IF NOT EXISTS gps_lat double precision;
ALTER TABLE public.crm_gestiones ADD COLUMN IF NOT EXISTS gps_lng double precision;
ALTER TABLE public.crm_gestiones ADD COLUMN IF NOT EXISTS gps_precision integer;
ALTER TABLE public.crm_gestiones ADD COLUMN IF NOT EXISTS foto text;
CREATE INDEX IF NOT EXISTS crm_gestiones_prestamo_idx ON public.crm_gestiones (prestamo_id, created_at DESC);
CREATE INDEX IF NOT EXISTS promesas_pago_prestamo_idx ON public.promesas_pago (prestamo_id, created_at DESC);

DROP FUNCTION IF EXISTS public.registrar_visita(uuid, uuid, text, text, uuid, numeric, date);
CREATE OR REPLACE FUNCTION public.registrar_visita(p_prestamo_id uuid, p_cliente_id uuid, p_resultado text, p_notas text DEFAULT NULL,
  p_cuota_id uuid DEFAULT NULL, p_monto_promesa numeric DEFAULT NULL, p_fecha_promesa date DEFAULT NULL,
  p_gps_lat double precision DEFAULT NULL, p_gps_lng double precision DEFAULT NULL, p_gps_precision integer DEFAULT NULL, p_foto text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_cliente uuid;
  v_promesa boolean := p_resultado = 'promesa_pago' AND p_fecha_promesa IS NOT NULL;
  v_gestion uuid;
  v_prom uuid;
BEGIN
  PERFORM public._exigir_prestamo(p_prestamo_id);
  IF NOT (public.tiene_permiso('pagos', 'agregar') OR public.tiene_permiso('crm', 'agregar') OR public.tiene_permiso('promesas', 'agregar')) THEN
    RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(p_resultado), '') = '' THEN RAISE EXCEPTION 'Indica el resultado de la visita'; END IF;
  IF p_foto IS NOT NULL AND p_foto !~ ('^' || v_emp || '/[0-9a-f-]{36}\.webp$') THEN RAISE EXCEPTION 'Foto inválida' USING ERRCODE = '42501'; END IF;
  SELECT cliente_id INTO v_cliente FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = v_emp;
  IF NOT FOUND THEN RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501'; END IF;
  IF p_cliente_id IS NOT NULL AND p_cliente_id IS DISTINCT FROM v_cliente
     AND NOT EXISTS (SELECT 1 FROM public.clientes WHERE id = p_cliente_id AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'El cliente no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.crm_gestiones (empresa_id, prestamo_id, cliente_id, tipo_gestion, resultado, notas, fecha_seguimiento, registrado_por,
                                    gps_lat, gps_lng, gps_precision, foto)
  VALUES (v_emp, p_prestamo_id, coalesce(p_cliente_id, v_cliente), 'visita', p_resultado, nullif(btrim(coalesce(p_notas, '')), ''),
          CASE WHEN v_promesa THEN p_fecha_promesa END, auth.uid(), p_gps_lat, p_gps_lng, p_gps_precision, p_foto)
  RETURNING id INTO v_gestion;

  IF v_promesa THEN
    v_prom := public._pagos_promesa(v_emp, p_prestamo_id, p_cuota_id, p_monto_promesa, p_fecha_promesa, p_notas);
  END IF;
  RETURN jsonb_build_object('gestion_id', v_gestion, 'promesa_id', v_prom);
END $$;
REVOKE ALL ON FUNCTION public.registrar_visita(uuid, uuid, text, text, uuid, numeric, date, double precision, double precision, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_visita(uuid, uuid, text, text, uuid, numeric, date, double precision, double precision, integer, text) TO authenticated;

DO $do$
DECLARE
  d text := pg_get_functiondef('public.ejecutar_operacion(uuid,text,jsonb)'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%p_foto%' THEN RETURN; END IF;
  n := replace(d, '''p_gps_lng'', ''p_monto_esperado''', '''p_gps_lng'', ''p_gps_precision'', ''p_foto'', ''p_monto_esperado''');
  n := regexp_replace(n, '(registrar_visita\(.*?p_fecha_promesa => \(a->>''p_fecha_promesa''\)::date)\)',
    '\1, p_gps_lat => (a->>''p_gps_lat'')::double precision, p_gps_lng => (a->>''p_gps_lng'')::double precision,
        p_gps_precision => (a->>''p_gps_precision'')::integer, p_foto => a->>''p_foto'')');
  IF n NOT LIKE '%p_foto => a%' OR n NOT LIKE '%''p_foto'', ''p_monto_esperado''%' THEN RAISE EXCEPTION 'ejecutar_operacion cambió: revisa la visita'; END IF;
  EXECUTE n;
END $do$;

-- ── Ubicación del domicilio ──────────────────────────────────────
-- El cobrador solo puede ponerla cuando falta; corregirla requiere permiso para editar clientes.
CREATE OR REPLACE FUNCTION public.cliente_guardar_ubicacion(p_cliente uuid, p_lat double precision, p_lng double precision)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
BEGIN
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 OR (p_lat = 0 AND p_lng = 0) THEN
    RAISE EXCEPTION 'Ubicación inválida';
  END IF;
  UPDATE clientes c SET gps_lat = p_lat, gps_lng = p_lng
   WHERE c.id = p_cliente AND c.empresa_id = v_emp
     AND (public.tiene_permiso('clientes', 'editar')
          OR (coalesce(c.gps_lat, 0) = 0 AND EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.id AND public._prestamo_en_alcance(p.id))));
  IF NOT FOUND THEN RAISE EXCEPTION 'No puedes cambiar la ubicación de este cliente' USING ERRCODE = '42501'; END IF;
END $$;

-- Clientes sin ubicación con cobros en el mismo punto en 2 días o más. Se descartan los puntos donde
-- se le cobró a más de 3 clientes: suelen ser la oficina.
CREATE OR REPLACE FUNCTION public.ubicaciones_sugeridas()
RETURNS TABLE (cliente_id uuid, cliente text, direccion text, lat double precision, lng double precision, dias bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
BEGIN
  IF NOT public.tiene_permiso('clientes', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH g AS MATERIALIZED (
    SELECT p.cliente_id AS cli, x.id, x.gps_lat::double precision AS la, x.gps_lng::double precision AS lo, x.fecha_pago AS f
      FROM pagos x JOIN prestamos p ON p.id = x.prestamo_id
     WHERE x.empresa_id = v_emp AND NOT coalesce(x.anulado, false) AND coalesce(x.gps_lat, 0) <> 0 AND public._prestamo_en_alcance(p.id)
  ), s AS (
    SELECT a.cli, a.la, a.lo, count(DISTINCT b.f) FILTER (WHERE b.cli = a.cli) AS d, count(DISTINCT b.cli) AS otros
      FROM g a JOIN clientes c ON c.id = a.cli AND coalesce(c.gps_lat, 0) = 0
      JOIN g b ON abs(b.la - a.la) < 0.0008 AND abs(b.lo - a.lo) < 0.0009
              AND 111000 * sqrt((b.la - a.la) ^ 2 + ((b.lo - a.lo) * cos(radians(a.la))) ^ 2) < 80
     GROUP BY a.id, a.cli, a.la, a.lo
  ), m AS (SELECT DISTINCT ON (s.cli) s.* FROM s WHERE s.otros <= 3 AND s.d >= 2 ORDER BY s.cli, s.d DESC)
  SELECT c.id, c.nombre_completo, c.direccion, m.la, m.lo, m.d FROM m JOIN clientes c ON c.id = m.cli ORDER BY m.d DESC, c.nombre_completo;
END $$;
REVOKE ALL ON FUNCTION public.cliente_guardar_ubicacion(uuid, double precision, double precision), public.ubicaciones_sugeridas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cliente_guardar_ubicacion(uuid, double precision, double precision), public.ubicaciones_sugeridas() TO authenticated;

-- ── Jornada: apertura, arqueo y entrega ──────────────────────────
CREATE TABLE IF NOT EXISTS public.jornadas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cobrador_id uuid NOT NULL,
  estado text NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'cerrada', 'recibida')),
  -- Cobros que le tocan: desde el cierre anterior, para no dejar ninguno fuera.
  desde timestamptz NOT NULL,
  abierta_at timestamptz NOT NULL DEFAULT now(),
  fondo numeric NOT NULL DEFAULT 0 CHECK (fondo >= 0),
  cerrada_at timestamptz,
  gastos numeric NOT NULL DEFAULT 0 CHECK (gastos >= 0),
  gastos_nota text,
  contado numeric CHECK (contado >= 0),
  diferencia numeric,
  motivo text,
  recibida_at timestamptz,
  recibida_por uuid,
  recibido numeric,
  caja_id uuid REFERENCES public.cajas(id) ON DELETE SET NULL,
  corte_id uuid REFERENCES public.cortes(id) ON DELETE SET NULL,
  gps_inicio jsonb,
  gps_cierre jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS jornadas_abierta_uq ON public.jornadas (cobrador_id) WHERE estado = 'abierta';
CREATE INDEX IF NOT EXISTS jornadas_empresa_idx ON public.jornadas (empresa_id, estado, cerrada_at DESC);
CREATE INDEX IF NOT EXISTS jornadas_cobrador_idx ON public.jornadas (cobrador_id, cerrada_at DESC);
ALTER TABLE public.jornadas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jornadas_select ON public.jornadas;
CREATE POLICY jornadas_select ON public.jornadas FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id())
         AND (cobrador_id = (SELECT auth.uid()) OR (SELECT public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'supervisor'))));
REVOKE ALL ON public.jornadas FROM anon, authenticated;
GRANT SELECT ON public.jornadas TO authenticated;
GRANT ALL ON public.jornadas TO service_role;

-- Desde cuándo cuentan los cobros de quien aún no abre: su último cierre o el inicio del día.
CREATE OR REPLACE FUNCTION public._jornada_desde(p_cobrador uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT max(cerrada_at) FROM jornadas WHERE cobrador_id = p_cobrador),
                  date_trunc('day', now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City')
$$;

CREATE OR REPLACE FUNCTION public._jornada_pagos(p_emp uuid, p_cobrador uuid, p_desde timestamptz, p_hasta timestamptz, p_corte uuid)
RETURNS SETOF public.pagos LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT * FROM pagos WHERE empresa_id = p_emp AND cobrador_id = p_cobrador AND NOT coalesce(anulado, false)
     AND created_at > p_desde AND (p_hasta IS NULL OR created_at <= p_hasta) AND corte_id IS NOT DISTINCT FROM p_corte
$$;

CREATE OR REPLACE FUNCTION public._jornada_json(j public.jornadas) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT to_jsonb(j) - 'gps_inicio' - 'gps_cierre' || jsonb_build_object(
    'cobrador', (SELECT nombre_completo FROM profiles WHERE id = j.cobrador_id),
    'efectivo', t.efectivo, 'otros', t.otros, 'cobros', t.n, 'esperado', j.fondo + t.efectivo - j.gastos,
    'visitas', (SELECT count(*) FROM crm_gestiones g WHERE g.registrado_por = j.cobrador_id AND g.tipo_gestion = 'visita'
                  AND g.created_at > j.desde AND g.created_at <= coalesce(j.cerrada_at, now())))
  FROM (SELECT coalesce(sum(monto_recibido) FILTER (WHERE coalesce(metodo_pago, 'Efectivo') = 'Efectivo'), 0) AS efectivo,
               coalesce(sum(monto_recibido) FILTER (WHERE coalesce(metodo_pago, 'Efectivo') <> 'Efectivo'), 0) AS otros, count(*) AS n
          FROM _jornada_pagos(j.empresa_id, j.cobrador_id, j.desde, j.cerrada_at, j.corte_id)) t
$$;
REVOKE ALL ON FUNCTION public._jornada_desde(uuid), public._jornada_pagos(uuid, uuid, timestamptz, timestamptz, uuid), public._jornada_json(public.jornadas)
  FROM PUBLIC, anon, authenticated;

-- Mi jornada abierta (o la última por entregar), los cobros sin jornada y el efectivo de antes.
CREATE OR REPLACE FUNCTION public.mi_jornada() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  j public.jornadas;
  v_desde timestamptz;
BEGIN
  SELECT * INTO j FROM jornadas WHERE cobrador_id = auth.uid() AND empresa_id = v_emp AND estado = 'abierta';
  v_desde := CASE WHEN j.id IS NULL THEN public._jornada_desde(auth.uid()) ELSE j.desde END;
  RETURN jsonb_build_object(
    'jornada', CASE WHEN j.id IS NOT NULL THEN public._jornada_json(j) END,
    'ultima', (SELECT public._jornada_json(x) FROM jornadas x WHERE x.cobrador_id = auth.uid() AND x.empresa_id = v_emp AND x.estado <> 'abierta'
                ORDER BY x.cerrada_at DESC LIMIT 1),
    'cobros', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'cliente', cl.nombre_completo, 'monto', x.monto_recibido,
                        'metodo', coalesce(x.metodo_pago, 'Efectivo'), 'hora', x.created_at) ORDER BY x.created_at DESC), '[]'::jsonb)
                 FROM public._jornada_pagos(v_emp, auth.uid(), v_desde, NULL, NULL) x
                 JOIN prestamos p ON p.id = x.prestamo_id LEFT JOIN clientes cl ON cl.id = p.cliente_id),
    'enManoAntes', (SELECT coalesce(sum(monto_recibido), 0) FROM pagos WHERE empresa_id = v_emp AND cobrador_id = auth.uid() AND corte_id IS NULL
                      AND NOT coalesce(anulado, false) AND coalesce(metodo_pago, 'Efectivo') = 'Efectivo' AND created_at <= v_desde));
END $$;

CREATE OR REPLACE FUNCTION public.jornada_abrir(p_fondo numeric DEFAULT 0, p_gps jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
BEGIN
  IF NOT public.tiene_permiso('pagos', 'agregar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  IF coalesce(p_fondo, 0) < 0 THEN RAISE EXCEPTION 'El fondo no puede ser negativo'; END IF;
  INSERT INTO jornadas (empresa_id, cobrador_id, desde, fondo, gps_inicio)
  VALUES (v_emp, auth.uid(), public._jornada_desde(auth.uid()), round(coalesce(p_fondo, 0), 2), p_gps)
  ON CONFLICT (cobrador_id) WHERE estado = 'abierta' DO NOTHING;
  RETURN public.mi_jornada();
END $$;

CREATE OR REPLACE FUNCTION public.jornada_cerrar(p_id uuid, p_contado numeric, p_gastos numeric DEFAULT 0, p_gastos_nota text DEFAULT NULL,
  p_motivo text DEFAULT NULL, p_gps jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  j public.jornadas;
  v_dif numeric;
BEGIN
  SELECT * INTO j FROM jornadas WHERE id = p_id AND cobrador_id = auth.uid() AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La jornada no existe' USING ERRCODE = '42501'; END IF;
  IF j.estado <> 'abierta' THEN RETURN public._jornada_json(j); END IF;
  IF p_contado IS NULL OR p_contado < 0 OR coalesce(p_gastos, 0) < 0 THEN RAISE EXCEPTION 'Indica el efectivo contado'; END IF;
  IF coalesce(p_gastos, 0) > 0 AND coalesce(btrim(p_gastos_nota), '') = '' THEN RAISE EXCEPTION 'Indica en qué se gastó'; END IF;
  -- Espera a los cobros de esta persona que se estén guardando: ninguno queda entre el cierre y el siguiente inicio.
  PERFORM 1 FROM profiles WHERE id = auth.uid() FOR UPDATE;
  j.cerrada_at := clock_timestamp(); j.gastos := round(coalesce(p_gastos, 0), 2);
  v_dif := round(p_contado, 2) - (public._jornada_json(j)->>'esperado')::numeric;
  IF v_dif <> 0 AND coalesce(btrim(p_motivo), '') = '' THEN
    RAISE EXCEPTION 'Hay una diferencia de %. Escribe el motivo', public._integ_fmt(v_dif);
  END IF;
  UPDATE jornadas SET estado = 'cerrada', cerrada_at = j.cerrada_at, gastos = j.gastos, gastos_nota = nullif(btrim(p_gastos_nota), ''),
         contado = round(p_contado, 2), diferencia = v_dif, motivo = nullif(btrim(p_motivo), ''), gps_cierre = p_gps
   WHERE id = j.id RETURNING * INTO j;
  RETURN public._jornada_json(j);
END $$;

CREATE OR REPLACE FUNCTION public.jornadas_por_recibir() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'supervisor')) THEN
    RAISE EXCEPTION 'No tienes permiso para liquidar rutas' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(public._jornada_json(x) ORDER BY x.cerrada_at), '[]'::jsonb)
            FROM jornadas x WHERE x.empresa_id = v_emp AND x.estado = 'cerrada');
END $$;

-- Recibir la entrega: hace el corte de los cobros y deja la caja con lo que de verdad entró.
CREATE OR REPLACE FUNCTION public.jornada_recibir(p_id uuid, p_caja uuid, p_recibido numeric, p_esperado numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  j public.jornadas;
  v_nombre text;
  v_ids uuid[];
  v_esp numeric;
  v_dif numeric;
  v_corte jsonb;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'supervisor')) THEN
    RAISE EXCEPTION 'No tienes permiso para liquidar rutas' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO j FROM jornadas WHERE id = p_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La jornada no existe' USING ERRCODE = '42501'; END IF;
  IF j.estado <> 'cerrada' THEN RAISE EXCEPTION 'Esta jornada ya se recibió o sigue abierta' USING ERRCODE = '40001'; END IF;
  IF j.cobrador_id = auth.uid() AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Tu jornada la debe recibir otra persona' USING ERRCODE = '42501';
  END IF;
  IF p_recibido IS NULL OR p_recibido < 0 THEN RAISE EXCEPTION 'Indica el efectivo recibido'; END IF;

  SELECT nombre_completo INTO v_nombre FROM profiles WHERE id = j.cobrador_id FOR UPDATE;
  v_esp := (public._jornada_json(j)->>'esperado')::numeric;
  IF v_esp IS DISTINCT FROM round(p_esperado, 2) THEN
    RAISE EXCEPTION 'Los cobros de esta jornada cambiaron. Vuelve a revisarla' USING ERRCODE = '40001';
  END IF;
  PERFORM public._integ_lock_caja(p_caja, v_emp);
  SELECT array_agg(id) INTO v_ids FROM public._jornada_pagos(v_emp, j.cobrador_id, j.desde, j.cerrada_at, NULL);
  IF v_ids IS NOT NULL THEN v_corte := public.liquidar_ruta(j.cobrador_id, v_ids, p_caja, j.cerrada_at); END IF;

  v_dif := round(p_recibido, 2) - v_esp;
  INSERT INTO movimientos_caja (caja_id, tipo, monto, concepto, empresa_id, registrado_por)
  SELECT p_caja, m.tipo::movimiento_tipo, m.monto, m.concepto, v_emp, auth.uid()
    FROM (VALUES ('salida', j.gastos, format('Gastos de ruta de %s: %s', v_nombre, j.gastos_nota)),
                 ('salida', -v_dif, format('Faltante en la entrega de %s', v_nombre)),
                 ('entrada', v_dif, format('Sobrante en la entrega de %s', v_nombre))) m(tipo, monto, concepto)
   WHERE m.monto > 0;

  UPDATE jornadas SET estado = 'recibida', recibida_at = now(), recibida_por = auth.uid(), recibido = round(p_recibido, 2), diferencia = v_dif,
         caja_id = p_caja, corte_id = (v_corte->>'corte_id')::uuid WHERE id = j.id;
  RETURN jsonb_build_object('corte', v_corte, 'diferencia', v_dif);
END $$;

REVOKE ALL ON FUNCTION public.mi_jornada(), public.jornada_abrir(numeric, jsonb), public.jornada_cerrar(uuid, numeric, numeric, text, text, jsonb),
  public.jornadas_por_recibir(), public.jornada_recibir(uuid, uuid, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_jornada(), public.jornada_abrir(numeric, jsonb), public.jornada_cerrar(uuid, numeric, numeric, text, text, jsonb),
  public.jornadas_por_recibir(), public.jornada_recibir(uuid, uuid, numeric, numeric) TO authenticated;

-- ── Fotos de visitas: privadas ───────────────────────────────────
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('evidencias', 'evidencias', false, 3145728, ARRAY['image/webp'])
  ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 3145728, allowed_mime_types = ARRAY['image/webp'];
  DROP POLICY IF EXISTS evidencias_insert ON storage.objects;
  DROP POLICY IF EXISTS evidencias_select ON storage.objects;
  CREATE POLICY evidencias_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'evidencias' AND name ~ ('^' || (SELECT public.get_user_empresa_id()) || '/[0-9a-f-]{36}\.webp$')
      AND (SELECT public.tiene_permiso('pagos', 'agregar') OR public.tiene_permiso('crm', 'agregar') OR public.tiene_permiso('promesas', 'agregar')));
  -- La ve quien puede ver la visita (o quien la acaba de subir).
  CREATE POLICY evidencias_select ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'evidencias' AND (owner_id = (SELECT auth.uid())::text OR EXISTS (SELECT 1 FROM public.crm_gestiones g WHERE g.foto = objects.name)));
END $$;
NOTIFY pgrst, 'reload schema';
