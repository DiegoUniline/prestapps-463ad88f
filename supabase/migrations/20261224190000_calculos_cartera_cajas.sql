-- Corrige cálculos de préstamos, liquidaciones, cancelaciones y cajas.
-- 1) El saldo de una caja es la suma de sus movimientos (una venta a crédito no saca dinero de la caja).
-- 2) Liquidar con descuento / solo capital deja el préstamo liquidado y se puede anular.
-- 3) Cancelar devuelve a la caja solo lo que realmente se desembolsó.
-- 4) Un préstamo cancelado o reestructurado no vuelve a tener saldo al editarlo.
-- 5) "Hoy" es el día de México, no UTC.
ALTER TABLE public.amortizacion ADD COLUMN IF NOT EXISTS descuento_interes numeric NOT NULL DEFAULT 0;
ALTER TABLE public.amortizacion ADD COLUMN IF NOT EXISTS pagada_inicial boolean NOT NULL DEFAULT false;
ALTER TABLE public.pagos ADD COLUMN IF NOT EXISTS liquidacion boolean NOT NULL DEFAULT false;
ALTER TABLE public.pagos ADD COLUMN IF NOT EXISTS descuentos jsonb;
COMMENT ON COLUMN public.amortizacion.pagada_inicial IS 'Cuota cubierta en una carga inicial: no tiene pago registrado y no se recalcula';
COMMENT ON COLUMN public.pagos.descuentos IS 'Condonado con este pago: [{cuota_id, mora, interes}]. Se devuelve al anularlo';

-- Los cobradores son usuarios (profiles); la tabla "cobradores" es un resto vacío y hacía fallar todo corte de ruta.
ALTER TABLE public.cortes DROP CONSTRAINT IF EXISTS cortes_cobrador_id_fkey;

-- Efecto de un movimiento en el saldo. La entrada "Liquidación ruta" es informativa: el cobro ya entró con cada pago.
CREATE OR REPLACE FUNCTION public._mov_neto(p_tipo text, p_monto numeric, p_concepto text, p_prestamo_id uuid)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_tipo <> 'entrada' THEN -coalesce(p_monto, 0)
    WHEN p_prestamo_id IS NULL AND (coalesce(p_concepto, '') ILIKE 'Corte cobrador%'
         OR coalesce(p_concepto, '') ILIKE 'Liquidación ruta%' OR coalesce(p_concepto, '') ILIKE 'Liquidacion ruta%') THEN 0
    ELSE coalesce(p_monto, 0) END
$$;

-- Efectivo que salió de una caja por el préstamo y no ha regresado (sin contar los cobros).
CREATE OR REPLACE FUNCTION public._integ_desembolsado(p_prestamo_id uuid, p_caja_id uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT greatest(0, round(
      coalesce((SELECT sum(monto_recibido) FROM pagos WHERE prestamo_id = p_prestamo_id AND caja_id = p_caja_id AND anulado = false), 0)
    - coalesce((SELECT sum(CASE WHEN tipo = 'entrada' THEN monto ELSE -monto END) FROM movimientos_caja
                 WHERE prestamo_id = p_prestamo_id AND caja_id = p_caja_id), 0), 2))
$$;
REVOKE ALL ON FUNCTION public._mov_neto(text, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._mov_neto(text, numeric, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._integ_desembolsado(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_caja_saldo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF TG_OP <> 'DELETE' THEN v_ids := v_ids || NEW.caja_id; END IF;
  IF TG_OP <> 'INSERT' THEN v_ids := v_ids || OLD.caja_id; END IF;
  -- Bloquear antes de sumar: dos movimientos simultáneos en la misma caja no se pisan el saldo.
  PERFORM 1 FROM cajas WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  UPDATE cajas c SET saldo_actual = coalesce((
    SELECT sum(public._mov_neto(m.tipo::text, m.monto, m.concepto, m.prestamo_id)) FROM movimientos_caja m WHERE m.caja_id = c.id), 0)
  WHERE c.id = ANY (v_ids);
  RETURN coalesce(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION public.caja_saldos(p_caja_ids uuid[])
 RETURNS TABLE(caja_id uuid, saldo numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
AS $function$
  SELECT c.id, coalesce((SELECT sum(public._mov_neto(m.tipo::text, m.monto, m.concepto, m.prestamo_id))
                           FROM movimientos_caja m WHERE m.caja_id = c.id), 0)
  FROM cajas c
  WHERE c.empresa_id = public.get_user_empresa_id()
    AND c.id = ANY (p_caja_ids);
$function$;

CREATE OR REPLACE FUNCTION public.caja_kardex(p_caja_id uuid, p_modo text DEFAULT 'todos'::text, p_categoria text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, tipo text, monto numeric, concepto text, categoria text, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
AS $function$
  WITH sc AS NOT MATERIALIZED (
    SELECT x.*
    FROM (
      SELECT m.id, m.created_at, m.tipo::text AS tipo, coalesce(m.monto, 0) AS monto,
             coalesce(m.concepto, CASE WHEN m.tipo::text = 'entrada' THEN 'Depósito' ELSE 'Retiro' END) AS concepto,
             public._kardex_categoria(coalesce(m.concepto, CASE WHEN m.tipo::text = 'entrada' THEN 'Depósito' ELSE 'Retiro' END), m.tipo::text) AS categoria,
             public._mov_neto(m.tipo::text, m.monto, m.concepto, m.prestamo_id) AS signed
      FROM movimientos_caja m
      WHERE m.caja_id = p_caja_id
        AND m.empresa_id = (SELECT public.get_user_empresa_id())
    ) x
    WHERE coalesce(p_modo, 'todos') <> 'manual' OR x.categoria IN ('Depósitos', 'Retiros', 'Transferencias')
  ),
  pagina AS (
    SELECT sc.id, sc.created_at
    FROM sc
    WHERE p_categoria IS NULL OR p_categoria = 'Todos' OR sc.categoria = p_categoria
    ORDER BY sc.created_at DESC, sc.id DESC
    LIMIT p_limit OFFSET greatest(coalesce(p_offset, 0), 0)
  ),
  lo AS (SELECT pagina.created_at, pagina.id FROM pagina ORDER BY pagina.created_at, pagina.id LIMIT 1),
  hi AS (SELECT pagina.created_at, pagina.id FROM pagina ORDER BY pagina.created_at DESC, pagina.id DESC LIMIT 1),
  seed AS (
    SELECT coalesce(sum(sc.signed), 0) AS s
    FROM sc, lo
    WHERE (sc.created_at, sc.id) < (lo.created_at, lo.id)
  ),
  rango AS (
    SELECT sc.id, sc.created_at, sc.tipo, sc.monto, sc.concepto, sc.categoria,
           seed.s + sum(sc.signed) OVER (ORDER BY sc.created_at, sc.id) AS balance
    FROM sc, lo, hi, seed
    WHERE (sc.created_at, sc.id) >= (lo.created_at, lo.id)
      AND (sc.created_at, sc.id) <= (hi.created_at, hi.id)
  )
  SELECT r.id, r.created_at, r.tipo, r.monto, r.concepto, r.categoria, r.balance
  FROM rango r
  JOIN pagina p ON p.id = r.id
  ORDER BY r.created_at DESC, r.id DESC;
$function$;

CREATE OR REPLACE FUNCTION public.caja_flujo(p_caja_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_emp uuid := public.get_user_empresa_id();
BEGIN
  IF v_emp IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN (
  WITH man AS (
    SELECT x.tipo, x.monto,
           CASE
             WHEN strpos(x.l, 'transferencia') > 0 THEN CASE WHEN x.tipo = 'entrada' THEN 'transferencias_in' ELSE 'transferencias_out' END
             WHEN strpos(x.l, 'comisión') > 0 OR strpos(x.l, 'comision') > 0 OR strpos(x.l, 'corte') > 0 OR strpos(x.l, 'gasto cobrador') > 0 THEN 'comisiones'
             WHEN strpos(x.l, '[') > 0 OR left(x.l, 5) = 'gasto' THEN 'gastos'
             WHEN x.tipo = 'entrada' THEN 'depositos'
             ELSE 'retiros'
           END AS cat
    FROM (
      SELECT m.tipo::text AS tipo, coalesce(m.monto, 0) AS monto, public._lower_es(m.concepto) AS l
      FROM movimientos_caja m
      WHERE m.caja_id = p_caja_id AND m.empresa_id = v_emp AND m.prestamo_id IS NULL
      OFFSET 0
    ) x
    WHERE strpos(x.l, 'corrección') = 0 AND strpos(x.l, 'correccion') = 0 AND strpos(x.l, 'movido a caja') = 0
  ),
  agg AS (
    SELECT coalesce(sum(monto) FILTER (WHERE cat = 'transferencias_in'), 0) AS transferencias_in,
           coalesce(sum(monto) FILTER (WHERE cat = 'transferencias_out'), 0) AS transferencias_out,
           coalesce(sum(monto) FILTER (WHERE cat = 'comisiones'), 0) AS comisiones,
           coalesce(sum(monto) FILTER (WHERE cat = 'gastos'), 0) AS gastos,
           coalesce(sum(monto) FILTER (WHERE cat = 'depositos'), 0) AS depositos,
           coalesce(sum(monto) FILTER (WHERE cat = 'retiros'), 0) AS retiros
    FROM man
  )
  SELECT jsonb_build_object(
    'cobros', (SELECT coalesce(sum(coalesce(p.monto_recibido, 0)), 0) FROM pagos p
               WHERE p.caja_id = p_caja_id AND p.empresa_id = v_emp AND p.anulado = false),
    -- Lo que salió por préstamos (neto de cancelaciones); una venta a crédito no saca efectivo.
    'desembolsos', (SELECT coalesce(sum(coalesce(p.monto_recibido, 0)), 0) FROM pagos p
                    WHERE p.caja_id = p_caja_id AND p.empresa_id = v_emp AND p.anulado = false)
                 - (SELECT coalesce(sum(CASE WHEN m.tipo = 'entrada' THEN m.monto ELSE -m.monto END), 0) FROM movimientos_caja m
                    WHERE m.caja_id = p_caja_id AND m.empresa_id = v_emp AND m.prestamo_id IS NOT NULL),
    'transferencias_in', agg.transferencias_in,
    'transferencias_out', agg.transferencias_out,
    'comisiones', agg.comisiones,
    'gastos', agg.gastos,
    'depositos', agg.depositos,
    'retiros', agg.retiros
  )
  FROM agg
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_kpis(p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
 SET "TimeZone" TO 'America/Mexico_City'
AS $function$
DECLARE
  v_emp uuid := public.get_user_empresa_id();
  v_f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tz constant text := 'America/Mexico_City';
  v_desde_d date := left(nullif(v_f->>'desde', ''), 10)::date;
  v_hasta_d date := left(nullif(v_f->>'hasta', ''), 10)::date;
  v_desde_ts timestamptz;
  v_hasta_ts timestamptz;
  v_ruta uuid := nullif(v_f->>'ruta_id', '')::uuid;
  v_cob uuid := nullif(v_f->>'cobrador_id', '')::uuid;
  v_caja uuid := nullif(v_f->>'caja_id', '')::uuid;
  v_today date := coalesce(nullif(v_f->>'hoy', '')::date, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_today_local date;
  v_mes_ini date;
  v_meses text[];
  v_sin_filtros boolean;
  v_result jsonb;
BEGIN
  IF v_emp IS NULL THEN
    RETURN NULL;
  END IF;
  v_sin_filtros := v_desde_d IS NULL AND v_hasta_d IS NULL AND v_ruta IS NULL AND v_cob IS NULL AND v_caja IS NULL;
  v_desde_ts := v_desde_d::timestamp AT TIME ZONE v_tz;
  v_hasta_ts := (v_hasta_d + 1)::timestamp AT TIME ZONE v_tz;
  v_today_local := v_today;
  v_mes_ini := date_trunc('month', v_today)::date;
  SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO v_meses
  FROM jsonb_array_elements_text(coalesce(v_f->'meses', '[]'::jsonb)) AS x;
  IF cardinality(v_meses) = 0 THEN
    v_meses := ARRAY(
      SELECT to_char(v_mes_ini - make_interval(months => g), 'YYYY-MM')
      FROM generate_series(5, 0, -1) AS g
    );
  END IF;

  WITH pr AS (
    SELECT p.id, p.cliente_id, p.ruta_id, p.cobrador_id,
           p.estado::text AS estado,
           p.frecuencia::text AS frecuencia,
           coalesce(p.monto_solicitado, 0) AS monto,
           coalesce(p.monto_total_pagar, 0) AS total_pagar,
           to_char(p.fecha_registro::date, 'YYYY-MM') AS ym_reg,
           p.estado::text IN ('Activo', 'Al día', 'Vencido') AS activo
    FROM prestamos p
    WHERE p.empresa_id = v_emp
      AND (v_ruta IS NULL OR p.ruta_id = v_ruta)
      AND (v_cob IS NULL OR p.cobrador_id = v_cob)
      AND (v_caja IS NULL OR p.caja_id = v_caja)
      AND (v_desde_d IS NULL OR p.fecha_registro::date >= v_desde_d)
      AND (v_hasta_d IS NULL OR p.fecha_registro::date <= v_hasta_d)
  ),
  am AS (
    SELECT g.*, g.status IS DISTINCT FROM 'Pagada' AS pendiente, pr.activo, pr.cobrador_id, pr.ruta_id
    FROM (
      SELECT a.prestamo_id,
             a.status::text AS status,
             count(*) AS n,
             sum(coalesce(a.saldo_total, 0)) AS st,
             sum(coalesce(a.saldo_capital, 0)) AS sc,
             sum(coalesce(a.saldo_interes, 0)) AS si,
             sum(coalesce(a.saldo_mora, 0)) AS sm,
             sum(coalesce(a.capital_pagado, 0)) AS cp,
             sum(coalesce(a.interes_pagado, 0)) AS ip,
             sum(coalesce(a.mora_pagada, 0)) AS mp,
             count(*) FILTER (WHERE a.fecha_vencimiento::date < v_today) AS n_venc,
             coalesce(sum(coalesce(a.saldo_total, 0)) FILTER (WHERE a.fecha_vencimiento::date < v_today), 0) AS st_venc,
             count(*) FILTER (WHERE a.fecha_vencimiento::date = v_today) AS n_hoy,
             coalesce(sum(coalesce(a.saldo_total, 0)) FILTER (WHERE a.fecha_vencimiento::date = v_today), 0) AS st_hoy,
             max(v_today_local - a.fecha_vencimiento::date) FILTER (WHERE a.fecha_vencimiento::date < v_today) AS dias
      FROM amortizacion a
      WHERE a.empresa_id = v_emp
        AND (v_sin_filtros OR a.prestamo_id IN (SELECT pr.id FROM pr))
      GROUP BY a.prestamo_id, a.status
    ) g
    JOIN pr ON pr.id = g.prestamo_id
  ),
  pg AS (
    SELECT x.cobrador_id, x.d,
           count(*) AS n,
           sum(x.m) AS m, sum(x.c) AS c, sum(x.i) AS i, sum(x.mo) AS mo
    FROM (
      SELECT p.cobrador_id,
             (p.created_at AT TIME ZONE v_tz)::date AS d,
             coalesce(p.monto_recibido, 0) AS m,
             coalesce(p.aplicado_capital, 0) AS c,
             coalesce(p.aplicado_interes, 0) AS i,
             coalesce(p.aplicado_mora, 0) AS mo
      FROM pagos p
      JOIN pr ON pr.id = p.prestamo_id
      WHERE p.empresa_id = v_emp
        AND p.anulado = false
        AND (v_cob IS NULL OR p.cobrador_id = v_cob)
        AND (v_caja IS NULL OR p.caja_id = v_caja)
        AND (v_ruta IS NULL OR p.ruta_id = v_ruta)
        AND (v_desde_ts IS NULL OR p.created_at >= v_desde_ts)
        AND (v_hasta_ts IS NULL OR p.created_at < v_hasta_ts)
    ) x
    GROUP BY x.cobrador_id, x.d
  ),
  k_pr AS (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE activo) AS activos,
           count(*) FILTER (WHERE estado = 'Liquidado') AS liquidados,
           count(*) FILTER (WHERE estado = 'Juridico') AS juridicos,
           count(*) FILTER (WHERE estado = 'Vencido') AS vencidos,
           coalesce(sum(monto) FILTER (WHERE activo), 0) AS capital_colocado,
           coalesce(sum(total_pagar) FILTER (WHERE activo), 0) AS total_pagar
    FROM pr
  ),
  deud AS (
    SELECT am.prestamo_id,
           sum(am.st) AS saldo,
           sum(am.st_venc) AS vencido,
           sum(am.sm) AS mora,
           greatest(coalesce(max(am.dias), 0), 0) AS dias,
           sum(am.n_venc) > 0 AS en_riesgo
    FROM am
    WHERE am.activo AND am.pendiente
    GROUP BY am.prestamo_id
  ),
  k_am AS (
    SELECT coalesce(sum(st) FILTER (WHERE pendiente), 0) AS saldo_por_cobrar,
           coalesce(sum(sc) FILTER (WHERE pendiente), 0) AS saldo_capital,
           coalesce(sum(si) FILTER (WHERE pendiente), 0) AS saldo_interes,
           coalesce(sum(sm), 0) AS mora_total,
           coalesce(sum(cp), 0) AS capital_recuperado,
           coalesce(sum(ip), 0) AS interes_recuperado,
           coalesce(sum(mp), 0) AS mora_recuperada,
           coalesce(sum(CASE WHEN status = 'Vencida' THEN n WHEN pendiente THEN n_venc ELSE 0 END), 0) AS cuotas_vencidas,
           coalesce(sum(n) FILTER (WHERE pendiente), 0) AS cuotas_pendientes,
           coalesce(sum(n) FILTER (WHERE status = 'Pagada'), 0) AS cuotas_pagadas,
           coalesce(sum(n), 0) AS total_cuotas,
           coalesce(sum(st_venc) FILTER (WHERE pendiente), 0) AS monto_vencido,
           coalesce(sum(st_hoy) FILTER (WHERE pendiente), 0) AS monto_vence_hoy,
           coalesce(sum(n_hoy) FILTER (WHERE pendiente), 0) AS cuotas_vencen_hoy,
           (SELECT count(*) FROM deud WHERE en_riesgo) AS prestamos_en_riesgo
    FROM am
    WHERE activo
  ),
  k_pg AS (
    SELECT coalesce(sum(m), 0) AS total_cobrado,
           coalesce(sum(c), 0) AS capital_cobrado,
           coalesce(sum(i), 0) AS interes_cobrado,
           coalesce(sum(mo), 0) AS mora_cobrada,
           coalesce(sum(m) FILTER (WHERE d = v_today), 0) AS cobrado_hoy,
           coalesce(sum(n) FILTER (WHERE d = v_today), 0) AS num_pagos_hoy,
           coalesce(sum(m) FILTER (WHERE date_trunc('month', d) = v_mes_ini), 0) AS cobrado_mes,
           coalesce(sum(i + mo) FILTER (WHERE date_trunc('month', d) = v_mes_ini), 0) AS ingreso_financiero_mes
    FROM pg
  ),
  k_mv AS (
    SELECT coalesce(sum(coalesce(x.monto, 0)), 0) AS gastos_mes
    FROM (
      SELECT m.monto, m.concepto, m.tipo, (m.created_at AT TIME ZONE v_tz)::date AS d
      FROM movimientos_caja m
      WHERE m.empresa_id = v_emp
        AND (v_caja IS NULL OR m.caja_id = v_caja)
        AND m.tipo::text = 'salida'
        AND (v_desde_ts IS NULL OR m.created_at >= v_desde_ts)
        AND (v_hasta_ts IS NULL OR m.created_at < v_hasta_ts)
    ) x
    WHERE date_trunc('month', x.d) = v_mes_ini
      AND lower(translate(coalesce(x.concepto, ''), 'ÁÉÍÓÚ', 'áéíóú'))
          !~ '(desembolso|préstamo|prestamo|retiro|transferencia|recurso|anulación|anulacion|corrección|correccion)'
  ),
  k_misc AS (
    SELECT
      (SELECT coalesce(sum(coalesce(pf.efectivo_en_mano, 0)), 0) FROM profiles pf WHERE pf.empresa_id = v_emp) AS efectivo_calle,
      (SELECT coalesce(sum(coalesce(cj.saldo_actual, 0)), 0) FROM cajas cj WHERE cj.empresa_id = v_emp) AS capital_cajas,
      (SELECT count(*) FROM promesas_pago pp WHERE pp.empresa_id = v_emp AND pp.status = 'Pendiente') AS promesas_pendientes,
      (SELECT count(*) FROM promesas_pago pp WHERE pp.empresa_id = v_emp AND pp.status = 'Pendiente'
          AND pp.fecha_prometida::date <= v_today) AS promesas_por_atender,
      (SELECT coalesce(sum(coalesce(pp.monto_prometido, 0)), 0) FROM promesas_pago pp WHERE pp.empresa_id = v_emp
          AND pp.status = 'Pendiente' AND pp.fecha_prometida::date <= v_today) AS monto_promesas_hoy,
      (SELECT count(*) FROM clientes cl WHERE cl.empresa_id = v_emp AND cl.estado::text = 'Activo') AS clientes_activos,
      (SELECT count(*) FROM clientes cl WHERE cl.empresa_id = v_emp AND cl.estado::text = 'En mora') AS clientes_mora
  ),
  top_deud AS (
    SELECT jsonb_agg(jsonb_build_object(
             'id', d.prestamo_id,
             'cliente', coalesce(nullif(cl.nombre_completo, ''), 'Cliente sin nombre'),
             'telefono', nullif(cl.telefono, ''),
             'direccion', nullif(cl.direccion, ''),
             'gpsLat', nullif(cl.gps_lat, 0),
             'gpsLng', nullif(cl.gps_lng, 0),
             'saldo', d.saldo,
             'vencido', d.vencido,
             'mora', d.mora,
             'diasAtraso', d.dias,
             'ruta', coalesce(nullif(r.nombre, ''), 'Sin ruta'),
             'cobrador', coalesce(nullif(pf.nombre_completo, ''), 'Sin cobrador')
           ) ORDER BY d.vencido DESC, d.saldo DESC, d.prestamo_id) AS items
    FROM (SELECT * FROM deud WHERE saldo > 0 ORDER BY vencido DESC, saldo DESC, prestamo_id LIMIT 8) d
    JOIN pr ON pr.id = d.prestamo_id
    LEFT JOIN clientes cl ON cl.id = pr.cliente_id
    LEFT JOIN rutas r ON r.id = pr.ruta_id AND r.empresa_id = v_emp
    LEFT JOIN profiles pf ON pf.id = pr.cobrador_id AND pf.empresa_id = v_emp
  ),
  meses AS (
    SELECT jsonb_agg(jsonb_build_object(
             'ym', u.ym,
             'colocado', coalesce(col.colocado, 0),
             'cobrado', coalesce(pm.cobrado, 0),
             'mora', coalesce(pm.mora, 0),
             'interes', coalesce(pm.interes, 0),
             'capital', coalesce(pm.capital, 0)
           ) ORDER BY u.ord) AS items
    FROM unnest(v_meses) WITH ORDINALITY AS u(ym, ord)
    LEFT JOIN (SELECT ym_reg AS ym, sum(monto) AS colocado FROM pr WHERE estado <> 'Cancelado' GROUP BY 1) col ON col.ym = u.ym
    LEFT JOIN (SELECT to_char(d, 'YYYY-MM') AS ym, sum(m) AS cobrado, sum(mo) AS mora, sum(i) AS interes, sum(c) AS capital
               FROM pg WHERE d IS NOT NULL GROUP BY 1) pm ON pm.ym = u.ym
  ),
  pies AS (
    SELECT
      (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', value) ORDER BY value DESC, name), '[]'::jsonb)
         FROM (SELECT coalesce(estado, 'Activo') AS name, count(*) AS value FROM pr GROUP BY 1) x) AS estado,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', value) ORDER BY value DESC, name), '[]'::jsonb)
         FROM (SELECT coalesce(nullif(frecuencia, ''), 'semanal') AS name, count(*) AS value FROM pr WHERE activo GROUP BY 1) x) AS frecuencia,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', value) ORDER BY value DESC, name), '[]'::jsonb)
         FROM (SELECT coalesce(nullif(status, ''), 'Pendiente') AS name, sum(n) AS value FROM am WHERE activo GROUP BY 1) x) AS cuota_status
  ),
  cob_stats AS (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', pf.id,
             'nombre', pf.nombre_completo,
             'cobrado', coalesce(pc.cobrado, 0),
             'prestamos', coalesce(prc.n, 0),
             'efectivo', coalesce(pf.efectivo_en_mano, 0),
             'saldo', coalesce(ac.saldo, 0),
             'mora', coalesce(ac.mora, 0)
           ) ORDER BY coalesce(pc.cobrado, 0) DESC, pf.nombre_completo, pf.id), '[]'::jsonb) AS items
    FROM profiles pf
    LEFT JOIN (SELECT cobrador_id, sum(m) AS cobrado FROM pg GROUP BY 1) pc ON pc.cobrador_id = pf.id
    LEFT JOIN (SELECT cobrador_id, count(*) AS n FROM pr WHERE activo GROUP BY 1) prc ON prc.cobrador_id = pf.id
    LEFT JOIN (SELECT cobrador_id, sum(st) FILTER (WHERE pendiente) AS saldo, sum(sm) AS mora FROM am GROUP BY 1) ac
      ON ac.cobrador_id = pf.id
    WHERE pf.empresa_id = v_emp AND pf.activo
  ),
  ruta_stats AS (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'nombre', r.nombre,
             'prestamos', coalesce(prc.n, 0),
             'saldo', coalesce(ar.saldo, 0),
             'mora', coalesce(ar.mora, 0)
           ) ORDER BY coalesce(ar.saldo, 0) DESC, r.nombre, r.id), '[]'::jsonb) AS items
    FROM rutas r
    LEFT JOIN (SELECT ruta_id, count(*) AS n FROM pr WHERE activo GROUP BY 1) prc ON prc.ruta_id = r.id
    LEFT JOIN (SELECT ruta_id, coalesce(sum(st) FILTER (WHERE pendiente), 0) AS saldo, sum(sm) AS mora
               FROM am WHERE activo GROUP BY 1) ar ON ar.ruta_id = r.id
    WHERE r.empresa_id = v_emp
  ),
  opciones AS (
    SELECT
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'nombre', r.nombre) ORDER BY r.nombre, r.id), '[]'::jsonb)
         FROM rutas r WHERE r.empresa_id = v_emp) AS rutas,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', pf.id, 'nombre_completo', pf.nombre_completo) ORDER BY pf.nombre_completo, pf.id), '[]'::jsonb)
         FROM profiles pf WHERE pf.empresa_id = v_emp AND pf.activo) AS cobradores,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', cj.id, 'nombre', cj.nombre, 'saldo', coalesce(cj.saldo_actual, 0)) ORDER BY cj.nombre, cj.id), '[]'::jsonb)
         FROM cajas cj WHERE cj.empresa_id = v_emp) AS cajas
  )
  SELECT jsonb_build_object(
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'prestamos', to_jsonb(k_pr),
    'cuotas', to_jsonb(k_am),
    'pagos', to_jsonb(k_pg),
    'gastosMes', k_mv.gastos_mes,
    'misc', to_jsonb(k_misc),
    'topDeudores', coalesce(top_deud.items, '[]'::jsonb),
    'meses', coalesce(meses.items, '[]'::jsonb),
    'pies', to_jsonb(pies),
    'cobradorStats', cob_stats.items,
    'rutaStats', ruta_stats.items,
    'opciones', to_jsonb(opciones)
  )
  INTO v_result
  FROM k_pr, k_am, k_pg, k_mv, k_misc, top_deud, meses, pies, cob_stats, ruta_stats, opciones;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public._integ_insert_cuotas(p_prestamo_id uuid, p_empresa uuid, p_cuotas jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  r jsonb;
  n integer := 0;
BEGIN
  IF p_cuotas IS NULL OR jsonb_typeof(p_cuotas) = 'null' THEN RETURN 0; END IF;
  IF jsonb_typeof(p_cuotas) <> 'array' THEN
    RAISE EXCEPTION 'Las cuotas deben ser una lista';
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_cuotas) LOOP
    PERFORM public._integ_insert_jsonb('amortizacion',
      r || jsonb_build_object('prestamo_id', p_prestamo_id, 'empresa_id', p_empresa,
                              'pagada_inicial', coalesce(r->>'status', '') = 'Pagada'));
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.rebuild_amortizacion(p_prestamo_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET "TimeZone" TO 'America/Mexico_City'
AS $function$
DECLARE
  v_pago RECORD;
  v_cuota RECORD;
  v_tipo_mora tipo_mora;
  v_valor_mora numeric;
  v_estado text;
  v_resto numeric;
  v_mora numeric;
  v_m numeric; v_i numeric; v_c numeric;
  t_m numeric; t_i numeric; t_c numeric;
  r_m numeric; r_i numeric; r_c numeric;
BEGIN /*tenant_guard*/ IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN IF NOT EXISTS (SELECT 1 FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = public.get_user_empresa_id()) THEN RAISE EXCEPTION 'No autorizado: préstamo' USING ERRCODE = '42501'; END IF; END IF; 
  PERFORM pg_advisory_xact_lock(hashtext(p_prestamo_id::text));

  SELECT tipo_mora, valor_mora, estado::text INTO v_tipo_mora, v_valor_mora, v_estado
  FROM prestamos WHERE id = p_prestamo_id;
  -- Cerrados: sus saldos quedaron en cero a propósito.
  IF v_estado IN ('Cancelado', 'Reestructurado') THEN RETURN; END IF;

  UPDATE amortizacion SET
    capital_pagado = 0, interes_pagado = 0, mora_pagada = 0, descuento_interes = 0,
    saldo_capital = capital, saldo_interes = interes, dias_atraso = 0, mora = 0, saldo_mora = 0,
    saldo_total = capital + interes, status = 'Pendiente', fecha_pagada = NULL, fecha_calculo = CURRENT_DATE
  WHERE prestamo_id = p_prestamo_id AND NOT pagada_inicial;

  FOR v_pago IN
    SELECT id, monto_recibido, fecha_pago, liquidacion, aplicado_capital, aplicado_interes, aplicado_mora FROM pagos
    WHERE prestamo_id = p_prestamo_id AND anulado = false
    ORDER BY fecha_pago, created_at, id
  LOOP
    v_resto := v_pago.monto_recibido;
    r_c := COALESCE(v_pago.aplicado_capital, 0); r_i := COALESCE(v_pago.aplicado_interes, 0); r_m := COALESCE(v_pago.aplicado_mora, 0);
    t_m := 0; t_i := 0; t_c := 0;

    FOR v_cuota IN
      SELECT * FROM amortizacion
      WHERE prestamo_id = p_prestamo_id AND NOT pagada_inicial AND saldo_total > 0.009
      ORDER BY num_cuota
    LOOP
      EXIT WHEN v_resto <= 0.009 AND NOT v_pago.liquidacion;

      v_mora := GREATEST(0, v_pago.fecha_pago - v_cuota.fecha_vencimiento)
              * CASE WHEN COALESCE(v_valor_mora, 0) <= 0 THEN 0
                     WHEN v_tipo_mora = 'porcentaje' THEN v_cuota.capital_interes * v_valor_mora / 100
                     ELSE v_valor_mora END;
      v_cuota.saldo_mora := GREATEST(0, v_mora - v_cuota.mora_pagada - COALESCE(v_cuota.descuento_mora, 0));

      IF v_pago.liquidacion THEN
        -- Liquidación: respeta lo cobrado por concepto y condona el resto.
        v_c := LEAST(r_c, v_cuota.saldo_capital); r_c := r_c - v_c;
        v_i := LEAST(r_i, v_cuota.saldo_interes); r_i := r_i - v_i;
        v_m := LEAST(r_m, v_cuota.saldo_mora);    r_m := r_m - v_m;
        UPDATE amortizacion SET
          mora = v_mora, mora_pagada = mora_pagada + v_m, interes_pagado = interes_pagado + v_i, capital_pagado = capital_pagado + v_c,
          descuento_interes = v_cuota.saldo_interes - v_i,
          saldo_mora = 0, saldo_interes = 0, saldo_capital = 0, saldo_total = 0, status = 'Pagada', fecha_pagada = v_pago.fecha_pago
        WHERE id = v_cuota.id;
        CONTINUE;
      END IF;

      v_m := LEAST(v_resto, v_cuota.saldo_mora);    v_resto := v_resto - v_m;
      v_i := LEAST(v_resto, v_cuota.saldo_interes); v_resto := v_resto - v_i;
      v_c := LEAST(v_resto, v_cuota.saldo_capital); v_resto := v_resto - v_c;
      t_m := t_m + v_m; t_i := t_i + v_i; t_c := t_c + v_c;

      UPDATE amortizacion SET
        mora = v_mora,
        mora_pagada = mora_pagada + v_m, interes_pagado = interes_pagado + v_i, capital_pagado = capital_pagado + v_c,
        saldo_mora = v_cuota.saldo_mora - v_m, saldo_interes = saldo_interes - v_i, saldo_capital = saldo_capital - v_c,
        saldo_total = (v_cuota.saldo_mora - v_m) + (saldo_interes - v_i) + (saldo_capital - v_c)
      WHERE id = v_cuota.id;
      UPDATE amortizacion SET
        status = CASE WHEN saldo_total <= 0.009 THEN 'Pagada' ELSE 'Parcial' END,
        fecha_pagada = CASE WHEN saldo_total <= 0.009 THEN v_pago.fecha_pago END
      WHERE id = v_cuota.id;
    END LOOP;

    IF NOT v_pago.liquidacion THEN
      UPDATE pagos SET aplicado_mora = t_m, aplicado_interes = t_i, aplicado_capital = t_c
      WHERE id = v_pago.id AND (aplicado_mora, aplicado_interes, aplicado_capital) IS DISTINCT FROM (t_m, t_i, t_c);
    END IF;
  END LOOP;

  UPDATE amortizacion SET status = 'Pagada', saldo_capital = 0, saldo_interes = 0, saldo_mora = 0, saldo_total = 0
  WHERE prestamo_id = p_prestamo_id AND saldo_capital + saldo_interes <= 0.009 AND saldo_mora <= 0.009;

  -- Mora al día de hoy de lo que sigue pendiente
  UPDATE amortizacion a SET
    dias_atraso = x.dias, mora = x.mora,
    saldo_mora = GREATEST(0, x.mora - a.mora_pagada - COALESCE(a.descuento_mora, 0)),
    saldo_total = a.saldo_capital + a.saldo_interes + GREATEST(0, x.mora - a.mora_pagada - COALESCE(a.descuento_mora, 0)),
    status = CASE WHEN a.status = 'Pendiente' AND x.dias > 0 THEN 'Vencida' ELSE a.status END
  FROM (SELECT id, GREATEST(0, CURRENT_DATE - fecha_vencimiento) AS dias,
               GREATEST(0, CURRENT_DATE - fecha_vencimiento) * CASE WHEN COALESCE(v_valor_mora, 0) <= 0 THEN 0
                WHEN v_tipo_mora = 'porcentaje' THEN capital_interes * v_valor_mora / 100 ELSE v_valor_mora END AS mora
        FROM amortizacion WHERE prestamo_id = p_prestamo_id AND status <> 'Pagada') x
  WHERE a.id = x.id;

  IF NOT EXISTS (SELECT 1 FROM amortizacion WHERE prestamo_id = p_prestamo_id AND saldo_total > 0.009) THEN
    UPDATE prestamos SET estado = 'Liquidado' WHERE id = p_prestamo_id AND estado <> 'Liquidado';
  ELSE
    UPDATE prestamos SET estado = 'Activo' WHERE id = p_prestamo_id AND estado = 'Liquidado';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recalcular_mora(p_prestamo_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET "TimeZone" TO 'America/Mexico_City'
AS $function$
BEGIN /*tenant_guard*/ IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN IF NOT EXISTS (SELECT 1 FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = public.get_user_empresa_id()) THEN RAISE EXCEPTION 'No autorizado: préstamo' USING ERRCODE = '42501'; END IF; END IF; 
  UPDATE amortizacion a SET
    dias_atraso = x.dias, mora = x.mora, saldo_mora = x.sm,
    saldo_total = a.saldo_capital + a.saldo_interes + x.sm,
    status = CASE WHEN a.status IN ('Parcial', 'Prometida') THEN a.status
                  WHEN x.dias > 0 THEN 'Vencida'
                  WHEN a.status = 'Vencida' THEN 'Pendiente'
                  ELSE a.status END,
    fecha_calculo = CURRENT_DATE
  FROM (
    SELECT q.*, GREATEST(0, q.mora - q.mora_pagada - q.descuento_mora) AS sm
    FROM (
      SELECT am.id, GREATEST(0, CURRENT_DATE - am.fecha_vencimiento) AS dias,
             COALESCE(am.mora_pagada, 0) AS mora_pagada, COALESCE(am.descuento_mora, 0) AS descuento_mora,
             GREATEST(0, CURRENT_DATE - am.fecha_vencimiento)
               * CASE WHEN COALESCE(p.valor_mora, 0) <= 0 THEN 0
                      WHEN p.tipo_mora = 'porcentaje' THEN am.capital_interes * p.valor_mora / 100
                      ELSE p.valor_mora END AS mora
      FROM amortizacion am JOIN prestamos p ON p.id = am.prestamo_id
      WHERE am.prestamo_id = p_prestamo_id AND am.status <> 'Pagada'
        AND p.estado NOT IN ('Cancelado', 'Liquidado', 'Reestructurado')
    ) q
  ) x
  WHERE a.id = x.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recalcular_mora_empresa(p_empresa_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prestamo RECORD;
BEGIN /*tenant_guard*/ IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN IF p_empresa_id IS DISTINCT FROM public.get_user_empresa_id() THEN RAISE EXCEPTION 'No autorizado: empresa' USING ERRCODE = '42501'; END IF; END IF; 
  FOR v_prestamo IN
    SELECT id FROM prestamos
    WHERE empresa_id = p_empresa_id
      AND estado NOT IN ('Cancelado', 'Liquidado', 'Reestructurado')
  LOOP
    PERFORM recalcular_mora(v_prestamo.id);
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_estados_prestamos(p_empresa_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET "TimeZone" TO 'America/Mexico_City'
AS $function$
DECLARE
  v_count integer := 0;
  v_today date := CURRENT_DATE;
  r RECORD;
BEGIN /*tenant_guard*/ IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN IF p_empresa_id IS DISTINCT FROM public.get_user_empresa_id() THEN RAISE EXCEPTION 'No autorizado: empresa' USING ERRCODE = '42501'; END IF; END IF; 
  FOR r IN
    SELECT p.id, p.estado, p.empresa_id,
           COALESCE(e.dias_gracia, 0) as dias_gracia,
           COALESCE(MAX(CASE WHEN a.saldo_total > 0 AND a.fecha_vencimiento < v_today THEN v_today - a.fecha_vencimiento ELSE 0 END), 0) as max_dias_atraso,
           COALESCE(SUM(CASE WHEN a.status = 'Pagada' THEN 1 ELSE 0 END), 0) as cuotas_pagadas,
           p.num_cuotas
    FROM prestamos p
    JOIN empresas e ON e.id = p.empresa_id
    LEFT JOIN amortizacion a ON a.prestamo_id = p.id
    WHERE p.estado NOT IN ('Cancelado', 'Liquidado', 'Reestructurado', 'Juridico')
      AND (p_empresa_id IS NULL OR p.empresa_id = p_empresa_id)
    GROUP BY p.id, p.estado, p.empresa_id, e.dias_gracia, p.num_cuotas
  LOOP
    DECLARE
      v_new_estado prestamo_estado;
    BEGIN
      IF r.cuotas_pagadas >= r.num_cuotas AND r.num_cuotas > 0 THEN
        v_new_estado := 'Liquidado';
      ELSIF r.max_dias_atraso > r.dias_gracia THEN
        v_new_estado := 'Vencido';
      ELSE
        v_new_estado := 'Activo';
      END IF;

      IF v_new_estado IS DISTINCT FROM r.estado THEN
        UPDATE prestamos SET estado = v_new_estado WHERE id = r.id;
        v_count := v_count + 1;
      END IF;
    END;
  END LOOP;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_pago(p_prestamo_id uuid, p_empresa_id uuid, p_caja_id uuid, p_cobrador_id uuid, p_ruta_id uuid, p_registrado_por uuid, p_monto numeric, p_metodo text, p_fecha_pago date, p_gps_lat numeric DEFAULT NULL::numeric, p_gps_lng numeric DEFAULT NULL::numeric, p_distribution jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_pago_id         uuid;
  v_total_capital   numeric := 0;
  v_total_interes   numeric := 0;
  v_total_mora      numeric := 0;
  v_cuota           jsonb;
  v_cuota_row       record;
  v_new_saldo_total numeric;
  v_remaining       int;
  v_id_prestamo     text;
  v_estado          text;
BEGIN /*tenant_guard*/ IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN IF p_empresa_id IS DISTINCT FROM public.get_user_empresa_id() THEN RAISE EXCEPTION 'No autorizado: empresa' USING ERRCODE = '42501'; END IF; IF NOT EXISTS (SELECT 1 FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = public.get_user_empresa_id()) THEN RAISE EXCEPTION 'No autorizado: préstamo' USING ERRCODE = '42501'; END IF; IF p_caja_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.cajas WHERE id = p_caja_id AND empresa_id = public.get_user_empresa_id()) THEN RAISE EXCEPTION 'No autorizado: caja' USING ERRCODE = '42501'; END IF; IF p_cobrador_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_cobrador_id AND empresa_id = public.get_user_empresa_id()) AND NOT EXISTS (SELECT 1 FROM public.cobradores WHERE id = p_cobrador_id AND empresa_id = public.get_user_empresa_id()) THEN RAISE EXCEPTION 'No autorizado: cobrador' USING ERRCODE = '42501'; END IF; IF p_registrado_por IS NOT NULL AND p_registrado_por <> auth.uid() THEN RAISE EXCEPTION 'No autorizado: usuario' USING ERRCODE = '42501'; END IF; END IF; 
  SELECT id_prestamo, estado::text INTO v_id_prestamo, v_estado FROM prestamos WHERE id = p_prestamo_id FOR UPDATE;
  IF v_estado IN ('Liquidado', 'Cancelado', 'Reestructurado') THEN
    RAISE EXCEPTION 'El préstamo ya está %; no acepta pagos', lower(v_estado);
  END IF;

  FOR v_cuota IN SELECT * FROM jsonb_array_elements(p_distribution)
  LOOP
    v_total_capital := v_total_capital + COALESCE((v_cuota->>'capital')::numeric, 0);
    v_total_interes := v_total_interes + COALESCE((v_cuota->>'interes')::numeric, 0);
    v_total_mora    := v_total_mora    + COALESCE((v_cuota->>'mora')::numeric, 0);
  END LOOP;

  IF abs(p_monto - (v_total_capital + v_total_interes + v_total_mora)) > 0.01 * (1 + jsonb_array_length(p_distribution)) THEN
    IF p_monto > v_total_capital + v_total_interes + v_total_mora THEN
      RAISE EXCEPTION 'El pago (%) es mayor al saldo pendiente (%)', public._integ_fmt(p_monto),
        public._integ_fmt(v_total_capital + v_total_interes + v_total_mora);
    END IF;
    RAISE EXCEPTION 'La distribución del pago no coincide con el monto recibido';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (SELECT (e->>'cuotaId')::uuid AS id, sum(coalesce((e->>'capital')::numeric, 0)) AS c,
                          sum(coalesce((e->>'interes')::numeric, 0)) AS i, sum(coalesce((e->>'mora')::numeric, 0)) AS m
                     FROM jsonb_array_elements(p_distribution) e GROUP BY 1) x
    JOIN amortizacion a ON a.id = x.id
    WHERE x.c > coalesce(a.saldo_capital, 0) + 0.01 OR x.i > coalesce(a.saldo_interes, 0) + 0.01 OR x.m > coalesce(a.saldo_mora, 0) + 0.01
  ) THEN
    RAISE EXCEPTION 'Los saldos del préstamo cambiaron. Recarga e intenta de nuevo';
  END IF;

  INSERT INTO pagos (
    prestamo_id, empresa_id, caja_id, cobrador_id, ruta_id, registrado_por,
    monto_recibido, aplicado_capital, aplicado_interes, aplicado_mora,
    metodo_pago, fecha_pago, gps_lat, gps_lng, anulado
  ) VALUES (
    p_prestamo_id, p_empresa_id, p_caja_id, p_cobrador_id, p_ruta_id, p_registrado_por,
    p_monto, v_total_capital, v_total_interes, v_total_mora,
    p_metodo, p_fecha_pago, p_gps_lat, p_gps_lng, false
  ) RETURNING id INTO v_pago_id;

  FOR v_cuota IN SELECT * FROM jsonb_array_elements(p_distribution)
  LOOP
    SELECT * INTO v_cuota_row FROM amortizacion WHERE id = (v_cuota->>'cuotaId')::uuid;

    v_new_saldo_total :=
      GREATEST(0, v_cuota_row.saldo_capital - COALESCE((v_cuota->>'capital')::numeric, 0)) +
      GREATEST(0, v_cuota_row.saldo_interes - COALESCE((v_cuota->>'interes')::numeric, 0)) +
      GREATEST(0, v_cuota_row.saldo_mora    - COALESCE((v_cuota->>'mora')::numeric, 0));

    UPDATE amortizacion SET
      capital_pagado  = capital_pagado  + COALESCE((v_cuota->>'capital')::numeric, 0),
      interes_pagado  = interes_pagado  + COALESCE((v_cuota->>'interes')::numeric, 0),
      mora_pagada     = mora_pagada     + COALESCE((v_cuota->>'mora')::numeric, 0),
      saldo_capital   = GREATEST(0, saldo_capital - COALESCE((v_cuota->>'capital')::numeric, 0)),
      saldo_interes   = GREATEST(0, saldo_interes - COALESCE((v_cuota->>'interes')::numeric, 0)),
      saldo_mora      = GREATEST(0, saldo_mora    - COALESCE((v_cuota->>'mora')::numeric, 0)),
      saldo_total     = v_new_saldo_total,
      status          = CASE WHEN v_new_saldo_total < 0.01 THEN 'Pagada' ELSE 'Parcial' END,
      fecha_pagada    = CASE WHEN v_new_saldo_total < 0.01 THEN p_fecha_pago ELSE fecha_pagada END
    WHERE id = (v_cuota->>'cuotaId')::uuid;
  END LOOP;

  INSERT INTO movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id)
  VALUES (p_caja_id, 'entrada', p_monto, p_prestamo_id,
    'Pago préstamo ' || COALESCE(v_id_prestamo, p_prestamo_id::text), p_empresa_id);

  IF p_cobrador_id IS NOT NULL THEN
    UPDATE profiles SET efectivo_en_mano = COALESCE(efectivo_en_mano, 0) + p_monto
    WHERE id = p_cobrador_id;
  END IF;

  SELECT COUNT(*) INTO v_remaining FROM amortizacion
  WHERE prestamo_id = p_prestamo_id AND saldo_total > 0.009;

  IF v_remaining = 0 THEN
    UPDATE amortizacion SET status = 'Pagada' WHERE prestamo_id = p_prestamo_id AND status <> 'Pagada';
    UPDATE prestamos SET estado = 'Liquidado' WHERE id = p_prestamo_id;
  END IF;

  RETURN jsonb_build_object('pago_id', v_pago_id, 'liquidado', v_remaining = 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_pago_completo(p_prestamo_id uuid, p_empresa_id uuid, p_caja_id uuid, p_cobrador_id uuid, p_ruta_id uuid, p_registrado_por uuid, p_monto numeric, p_metodo text, p_fecha_pago date, p_gps_lat double precision DEFAULT NULL::double precision, p_gps_lng double precision DEFAULT NULL::double precision, p_distribution jsonb DEFAULT NULL::jsonb, p_descuentos jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_d jsonb;
  v_monto numeric;
  a public.amortizacion;
  v_dist jsonb := p_distribution;
  v_desc jsonb := '[]'::jsonb;
  v_res jsonb;
BEGIN /*perm_guard*/ IF auth.uid() IS NOT NULL AND NOT (public.tiene_permiso('pagos','agregar')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF; 
  IF p_empresa_id IS NOT NULL AND p_empresa_id IS DISTINCT FROM v_emp THEN
    RAISE EXCEPTION 'No autorizado: empresa' USING ERRCODE = '42501';
  END IF;
  IF p_registrado_por IS NOT NULL AND p_registrado_por IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'No autorizado: usuario' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_monto, 0) <= 0 THEN RAISE EXCEPTION 'El monto debe ser mayor a 0'; END IF;
  IF p_fecha_pago IS NULL THEN RAISE EXCEPTION 'Indica la fecha de pago'; END IF;

  PERFORM 1 FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF p_ruta_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rutas WHERE id = p_ruta_id AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'La ruta no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;

  IF p_distribution IS NOT NULL AND jsonb_typeof(p_distribution) = 'array' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_distribution) e
        WHERE NOT EXISTS (SELECT 1 FROM public.amortizacion am
                           WHERE am.id = nullif(e->>'cuotaId', '')::uuid AND am.prestamo_id = p_prestamo_id)) THEN
    RAISE EXCEPTION 'La distribución incluye cuotas que no pertenecen al préstamo' USING ERRCODE = '42501';
  END IF;

  IF p_descuentos IS NOT NULL AND jsonb_typeof(p_descuentos) <> 'null' THEN
    IF jsonb_typeof(p_descuentos) <> 'array' THEN RAISE EXCEPTION 'Descuentos inválidos'; END IF;
    FOR v_d IN SELECT value FROM jsonb_array_elements(p_descuentos) LOOP
      v_monto := round(coalesce((v_d->>'monto')::numeric, 0), 2);
      CONTINUE WHEN v_monto = 0;
      IF v_monto < 0 THEN RAISE EXCEPTION 'El descuento no puede ser negativo'; END IF;
      SELECT * INTO a FROM public.amortizacion
       WHERE id = nullif(v_d->>'cuota_id', '')::uuid AND prestamo_id = p_prestamo_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La cuota del descuento no pertenece al préstamo' USING ERRCODE = '42501';
      END IF;
      IF v_monto > round(coalesce(a.saldo_mora, 0), 2) THEN
        RAISE EXCEPTION 'El descuento (%) no puede ser mayor a la mora pendiente de la cuota #% (%)',
          public._integ_fmt(v_monto), a.num_cuota, public._integ_fmt(coalesce(a.saldo_mora, 0));
      END IF;
      UPDATE public.amortizacion
         SET descuento_mora = coalesce(descuento_mora, 0) + v_monto,
             saldo_mora = saldo_mora - v_monto,
             saldo_total = saldo_total - v_monto
       WHERE id = a.id;
      v_desc := v_desc || jsonb_build_array(jsonb_build_object('cuota_id', a.id, 'mora', v_monto, 'interes', 0));
      -- La app manda la mora con el descuento incluido: solo se registra como cobrado lo recibido.
      IF (SELECT coalesce(sum(coalesce((e->>'capital')::numeric, 0) + coalesce((e->>'interes')::numeric, 0) + coalesce((e->>'mora')::numeric, 0)), 0)
            FROM jsonb_array_elements(v_dist) e) > round(p_monto, 2) + 0.009 THEN
        SELECT jsonb_agg(CASE WHEN (e->>'cuotaId')::uuid = a.id
                              THEN e || jsonb_build_object('mora', greatest(0, coalesce((e->>'mora')::numeric, 0) - v_monto)) ELSE e END)
          INTO v_dist FROM jsonb_array_elements(v_dist) e;
      END IF;
    END LOOP;
  END IF;

  v_res := public._pagos_registrar_pago(p_prestamo_id, v_emp, p_caja_id, p_cobrador_id, p_ruta_id,
                                      round(p_monto, 2), p_metodo, p_fecha_pago, p_gps_lat, p_gps_lng, coalesce(v_dist, '[]'::jsonb));
  IF v_desc <> '[]'::jsonb THEN
    UPDATE public.pagos SET descuentos = v_desc WHERE id = (v_res->>'pago_id')::uuid;
  END IF;
  RETURN v_res;
END $function$;

CREATE OR REPLACE FUNCTION public.liquidar_prestamo(p_prestamo_id uuid, p_caja_id uuid, p_modo text, p_desc_mora_pct numeric DEFAULT 0, p_desc_interes_pct numeric DEFAULT 0, p_cobrador_id uuid DEFAULT NULL::uuid, p_ruta_id uuid DEFAULT NULL::uuid, p_fecha_pago date DEFAULT NULL::date, p_gps_lat double precision DEFAULT NULL::double precision, p_gps_lng double precision DEFAULT NULL::double precision, p_monto_esperado numeric DEFAULT NULL::numeric, p_nota text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_emp uuid := public._integ_empresa();
  p public.prestamos;
  c public.amortizacion;
  v_pm numeric;
  v_pi numeric;
  s_mora numeric;
  s_int numeric;
  s_cap numeric;
  m_apl numeric;
  i_apl numeric;
  c_apl numeric;
  v_desc numeric;
  v_dist jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_cond numeric := 0;
  v_n integer := 0;
  v_nota text;
  v_res jsonb;
  v_descs jsonb := '[]'::jsonb;
BEGIN /*perm_guard*/ IF auth.uid() IS NOT NULL AND NOT (public.tiene_permiso('pagos','agregar')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF; 
  IF p_modo NOT IN ('completo', 'solo_capital', 'descuento') THEN
    RAISE EXCEPTION 'Tipo de liquidación inválido';
  END IF;
  IF p_modo = 'descuento' AND (coalesce(p_desc_mora_pct, 0) NOT BETWEEN 0 AND 100
                               OR coalesce(p_desc_interes_pct, 0) NOT BETWEEN 0 AND 100) THEN
    RAISE EXCEPTION 'El porcentaje de descuento debe estar entre 0 y 100';
  END IF;

  SELECT * INTO p FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF p.estado IN ('Liquidado', 'Cancelado', 'Reestructurado') THEN
    RAISE EXCEPTION 'El préstamo ya está %', lower(p.estado::text);
  END IF;
  PERFORM public._integ_lock_caja(p_caja_id, v_emp);
  IF p_ruta_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rutas WHERE id = p_ruta_id AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'La ruta no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;

  v_pm := CASE p_modo WHEN 'solo_capital' THEN 1 WHEN 'descuento' THEN coalesce(p_desc_mora_pct, 0) / 100 ELSE 0 END;
  v_pi := CASE p_modo WHEN 'solo_capital' THEN 1 WHEN 'descuento' THEN coalesce(p_desc_interes_pct, 0) / 100 ELSE 0 END;

  FOR c IN
    SELECT * FROM public.amortizacion
     WHERE prestamo_id = p.id AND coalesce(saldo_total, 0) > 0
     ORDER BY num_cuota
     FOR UPDATE
  LOOP
    s_mora := coalesce(c.saldo_mora, 0);
    s_int := coalesce(c.saldo_interes, 0);
    s_cap := coalesce(c.saldo_capital, 0);
    m_apl := round(s_mora * (1 - v_pm), 2);
    i_apl := round(s_int * (1 - v_pi), 2);
    c_apl := round(s_cap, 2);
    v_desc := GREATEST(0, s_mora - m_apl) + GREATEST(0, s_int - i_apl);

    IF v_desc > 0 THEN
      UPDATE public.amortizacion
         SET descuento_mora = coalesce(descuento_mora, 0) + GREATEST(0, s_mora - m_apl),
             descuento_interes = GREATEST(0, s_int - i_apl),
             saldo_mora = m_apl, saldo_interes = i_apl, saldo_total = s_cap + i_apl + m_apl
       WHERE id = c.id;
      v_descs := v_descs || jsonb_build_array(jsonb_build_object(
        'cuota_id', c.id, 'mora', GREATEST(0, s_mora - m_apl), 'interes', GREATEST(0, s_int - i_apl)));
      v_cond := v_cond + v_desc;
    END IF;

    IF c_apl > 0 OR i_apl > 0 OR m_apl > 0 THEN
      v_dist := v_dist || jsonb_build_array(jsonb_build_object(
        'cuotaId', c.id, 'capital', GREATEST(c_apl, 0), 'interes', GREATEST(i_apl, 0), 'mora', GREATEST(m_apl, 0)));
      v_total := v_total + GREATEST(c_apl, 0) + GREATEST(i_apl, 0) + GREATEST(m_apl, 0);
      v_n := v_n + 1;
    END IF;
  END LOOP;

  IF v_total <= 0 THEN RAISE EXCEPTION 'El préstamo no tiene saldo por liquidar'; END IF;
  IF p_monto_esperado IS NOT NULL AND abs(round(p_monto_esperado, 2) - v_total) > GREATEST(0.01, 0.01 * v_n) THEN
    RAISE EXCEPTION 'Los saldos del préstamo cambiaron (a cobrar ahora: %). Recarga e intenta de nuevo', public._integ_fmt(v_total);
  END IF;

  v_res := public._pagos_registrar_pago(p.id, v_emp, p_caja_id, p_cobrador_id, p_ruta_id, v_total, 'Efectivo',
                                        coalesce(p_fecha_pago, (now() AT TIME ZONE 'America/Mexico_City')::date),
                                        p_gps_lat, p_gps_lng, v_dist);

  v_nota := nullif(btrim(left(coalesce(p_nota, ''), 500)), '');
  IF v_nota IS NULL THEN
    v_nota := CASE p_modo
      WHEN 'completo' THEN 'Liquidación total'
      WHEN 'solo_capital' THEN format('Liquidación solo capital (condonado: %s)', public._integ_fmt(v_cond))
      ELSE format('Liquidación con descuento mora %s%%%s (condonado: %s)', round(coalesce(p_desc_mora_pct, 0), 2),
                  CASE WHEN coalesce(p_desc_interes_pct, 0) > 0 THEN format(' + interés %s%%', round(p_desc_interes_pct, 2)) ELSE '' END,
                  public._integ_fmt(v_cond))
    END;
  END IF;
  UPDATE public.prestamos SET notas = v_nota WHERE id = p.id;

  -- Queda cerrado con lo cobrado; no se recalcula mora después de liquidar.
  UPDATE public.pagos SET liquidacion = true, descuentos = nullif(v_descs, '[]'::jsonb) WHERE id = (v_res->>'pago_id')::uuid;
  UPDATE public.amortizacion
     SET status = 'Pagada', saldo_capital = 0, saldo_interes = 0, saldo_mora = 0, saldo_total = 0,
         fecha_pagada = coalesce(fecha_pagada, p_fecha_pago, (now() AT TIME ZONE 'America/Mexico_City')::date)
   WHERE prestamo_id = p.id AND (status IS DISTINCT FROM 'Pagada' OR saldo_total <> 0);
  UPDATE public.prestamos SET estado = 'Liquidado' WHERE id = p.id;

  RETURN jsonb_build_object('prestamo_id', p.id, 'monto', v_total, 'condonado', round(v_cond, 2),
                            'cuotas', v_n, 'pago', v_res);
END $function$;

CREATE OR REPLACE FUNCTION public.revertir_pago(p_pago_id uuid, p_motivo text, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET "TimeZone" TO 'America/Mexico_City'
AS $function$
DECLARE
  pg public.pagos;
  v_id_prestamo text;
BEGIN /*perm_guard*/ IF auth.uid() IS NOT NULL AND NOT (public.tiene_permiso('pagos','anular_pago')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;  /*tenant_guard*/ IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() THEN IF NOT EXISTS (SELECT 1 FROM public.pagos WHERE id = p_pago_id AND empresa_id = public.get_user_empresa_id()) THEN RAISE EXCEPTION 'No autorizado: pago' USING ERRCODE = '42501'; END IF; IF p_user_id IS NOT NULL AND p_user_id <> auth.uid() THEN RAISE EXCEPTION 'No autorizado: usuario' USING ERRCODE = '42501'; END IF; END IF; 
  SELECT * INTO pg FROM pagos WHERE id = p_pago_id AND anulado = false FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pago no encontrado o ya anulado';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(pg.prestamo_id::text));
  SELECT id_prestamo INTO v_id_prestamo FROM prestamos WHERE id = pg.prestamo_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM pagos x WHERE x.prestamo_id = pg.prestamo_id AND x.anulado = false AND x.id <> pg.id
               AND (x.fecha_pago, x.created_at) > (pg.fecha_pago, pg.created_at)) THEN
    RAISE EXCEPTION 'Solo se puede anular el ultimo pago registrado del prestamo';
  END IF;

  UPDATE pagos SET anulado = true, anulado_por = p_user_id, anulado_en = now(), motivo_anulacion = p_motivo
  WHERE id = pg.id;

  -- Lo condonado con este pago se vuelve a deber
  UPDATE amortizacion a SET descuento_mora = GREATEST(0, COALESCE(a.descuento_mora, 0) - x.mora)
  FROM (SELECT (e->>'cuota_id')::uuid AS id, sum(COALESCE((e->>'mora')::numeric, 0)) AS mora
          FROM jsonb_array_elements(COALESCE(pg.descuentos, '[]'::jsonb)) e GROUP BY 1) x
  WHERE a.id = x.id AND a.prestamo_id = pg.prestamo_id;

  PERFORM public.rebuild_amortizacion(pg.prestamo_id);

  IF pg.caja_id IS NOT NULL THEN
    INSERT INTO movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id)
    VALUES (pg.caja_id, 'salida', pg.monto_recibido, pg.prestamo_id,
            'Anulación pago ' || COALESCE(v_id_prestamo, pg.prestamo_id::text) || ' — ' || COALESCE(p_motivo, ''), pg.empresa_id);
  END IF;

  -- Si ya se liquidó en un corte, el cobrador ya entregó ese efectivo
  IF pg.cobrador_id IS NOT NULL AND pg.corte_id IS NULL THEN
    UPDATE profiles SET efectivo_en_mano = GREATEST(0, efectivo_en_mano - pg.monto_recibido) WHERE id = pg.cobrador_id;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.editar_pago(p_pago_id uuid, p_monto numeric, p_metodo text, p_caja_id uuid, p_cobrador_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_emp uuid := public._integ_empresa();
  pg public.pagos;
  v_monto numeric := round(coalesce(p_monto, 0), 2);
  v_old numeric;
  v_new_cob uuid;
  v_monto_changed boolean;
  v_caja_changed boolean;
  v_folio text;
  v_estado text;
BEGIN /*perm_guard*/ IF auth.uid() IS NOT NULL AND NOT (public.tiene_permiso('pagos','editar')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF; 
  IF v_monto <= 0 THEN RAISE EXCEPTION 'El monto debe ser mayor a 0'; END IF;
  SELECT * INTO pg FROM public.pagos WHERE id = p_pago_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pago no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF pg.anulado THEN RAISE EXCEPTION 'El pago está anulado; no se puede editar'; END IF;
  IF pg.corte_id IS NOT NULL THEN
    RAISE EXCEPTION 'El pago ya fue liquidado en un corte; no se puede editar';
  END IF;
  IF p_caja_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.cajas WHERE id = p_caja_id AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'La caja no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;

  -- Solo admin puede reasignar el cobrador (igual que la UI)
  v_new_cob := CASE WHEN p_cobrador_id IS NOT NULL AND public.has_role(auth.uid(), 'admin')
                    THEN p_cobrador_id ELSE pg.cobrador_id END;
  IF v_new_cob IS DISTINCT FROM pg.cobrador_id AND NOT public._integ_cobrador_ok(v_new_cob, v_emp) THEN
    RAISE EXCEPTION 'El cobrador no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;

  v_old := coalesce(pg.monto_recibido, 0);
  v_monto_changed := abs(v_monto - v_old) > 0.001;
  v_caja_changed := p_caja_id IS DISTINCT FROM pg.caja_id;
  SELECT estado::text INTO v_estado FROM public.prestamos WHERE id = pg.prestamo_id FOR UPDATE;
  IF v_monto_changed AND v_estado IN ('Cancelado', 'Reestructurado') THEN
    RAISE EXCEPTION 'El préstamo está %; no se puede cambiar el monto del pago', lower(v_estado);
  END IF;

  -- Una liquidación con otro monto pasa a ser un pago normal: lo condonado se vuelve a deber.
  IF v_monto_changed AND pg.liquidacion THEN
    UPDATE public.amortizacion a SET descuento_mora = GREATEST(0, coalesce(a.descuento_mora, 0) - coalesce((e->>'mora')::numeric, 0))
      FROM jsonb_array_elements(coalesce(pg.descuentos, '[]'::jsonb)) e
     WHERE a.id = (e->>'cuota_id')::uuid AND a.prestamo_id = pg.prestamo_id;
  END IF;

  UPDATE public.pagos
     SET liquidacion = liquidacion AND NOT v_monto_changed,
         descuentos = CASE WHEN v_monto_changed AND liquidacion THEN NULL ELSE descuentos END,
         monto_recibido = v_monto,
         metodo_pago = coalesce(nullif(btrim(p_metodo), ''), metodo_pago),
         caja_id = p_caja_id,
         cobrador_id = v_new_cob
   WHERE id = pg.id;

  IF v_monto_changed OR v_caja_changed THEN
    SELECT coalesce(nullif(id_prestamo, ''), left(pg.prestamo_id::text, 8)) INTO v_folio
      FROM public.prestamos WHERE id = pg.prestamo_id;
    v_folio := coalesce(v_folio, left(pg.prestamo_id::text, 8));

    IF pg.caja_id IS NOT NULL THEN
      INSERT INTO public.movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id)
      VALUES (pg.caja_id, 'salida', v_old, pg.prestamo_id,
              format('Corrección pago %s — salida de caja anterior', v_folio), v_emp);
    END IF;
    INSERT INTO public.movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id)
    VALUES (p_caja_id, 'entrada', v_monto, pg.prestamo_id,
            CASE WHEN v_caja_changed AND NOT v_monto_changed
                 THEN format('Corrección pago %s — cambio de caja', v_folio)
                 ELSE format('Corrección pago %s — monto actualizado', v_folio) END,
            v_emp);
  END IF;

  -- efectivo_en_mano atómico
  IF pg.cobrador_id IS NOT NULL AND pg.cobrador_id IS DISTINCT FROM v_new_cob THEN
    PERFORM public._integ_ajustar_efectivo(pg.cobrador_id, v_emp, -v_old);
  END IF;
  IF v_new_cob IS NOT NULL THEN
    IF v_new_cob IS DISTINCT FROM pg.cobrador_id THEN
      PERFORM public._integ_ajustar_efectivo(v_new_cob, v_emp, v_monto);
    ELSIF v_monto_changed THEN
      PERFORM public._integ_ajustar_efectivo(v_new_cob, v_emp, v_monto - v_old);
    END IF;
  END IF;

  IF v_monto_changed THEN
    PERFORM public.rebuild_amortizacion(pg.prestamo_id);
    IF (SELECT v_monto - (aplicado_capital + aplicado_interes + aplicado_mora) FROM public.pagos WHERE id = pg.id) > 0.01
       AND NOT EXISTS (SELECT 1 FROM public.amortizacion WHERE prestamo_id = pg.prestamo_id AND saldo_total > 0.009) THEN
      RAISE EXCEPTION 'El monto es mayor a lo que se debe del préstamo';
    END IF;
  ELSIF v_estado NOT IN ('Cancelado', 'Reestructurado') THEN
    IF NOT EXISTS (SELECT 1 FROM public.amortizacion WHERE prestamo_id = pg.prestamo_id AND status <> 'Pagada') THEN
      UPDATE public.prestamos SET estado = 'Liquidado' WHERE id = pg.prestamo_id;
    ELSIF v_estado = 'Liquidado' THEN
      UPDATE public.prestamos SET estado = 'Activo' WHERE id = pg.prestamo_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('pago_id', pg.id, 'prestamo_id', pg.prestamo_id,
                            'monto_cambio', v_monto_changed, 'caja_cambio', v_caja_changed);
END $function$;

CREATE OR REPLACE FUNCTION public.cancelar_prestamo(p_prestamo_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_emp uuid := public._integ_empresa();
  p public.prestamos;
  v_mov uuid;
  m record;
BEGIN /*perm_guard*/ IF auth.uid() IS NOT NULL AND NOT (public.tiene_permiso('prestamos','cancelar_prestamo')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF; 
  IF coalesce(btrim(p_motivo), '') = '' THEN RAISE EXCEPTION 'Debe indicar un motivo'; END IF;
  SELECT * INTO p FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF p.estado IN ('Cancelado', 'Reestructurado', 'Liquidado') THEN
    RAISE EXCEPTION 'El préstamo ya está %', lower(p.estado::text);
  END IF;

  UPDATE public.prestamos
     SET estado = 'Cancelado', cancelado_por = auth.uid(), cancelado_en = now(), motivo_cancelacion = btrim(p_motivo)
   WHERE id = p.id;

  UPDATE public.amortizacion
     SET status = 'Pagada', saldo_capital = 0, saldo_interes = 0, saldo_mora = 0, saldo_total = 0
   WHERE prestamo_id = p.id AND status IS DISTINCT FROM 'Pagada';

  -- Regresa a cada caja solo lo que salió por este préstamo (una venta o carga inicial no sacó efectivo).
  FOR m IN SELECT x.caja_id, public._integ_desembolsado(p.id, x.caja_id) AS monto
             FROM (SELECT DISTINCT caja_id FROM public.movimientos_caja WHERE prestamo_id = p.id AND caja_id IS NOT NULL) x
            ORDER BY x.caja_id
  LOOP
    CONTINUE WHEN m.monto <= 0;
    PERFORM public._integ_lock_caja(m.caja_id, v_emp);
    INSERT INTO public.movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id)
    VALUES (m.caja_id, 'entrada', m.monto, p.id,
            format('Cancelación préstamo %s — reintegro desembolso', coalesce(nullif(p.id_prestamo, ''), left(p.id::text, 8))),
            v_emp)
    RETURNING id INTO v_mov;
  END LOOP;

  RETURN jsonb_build_object('prestamo_id', p.id, 'movimiento_id', v_mov);
END $function$;

CREATE OR REPLACE FUNCTION public.editar_prestamo(p_prestamo_id uuid, p_datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_emp uuid := public._integ_empresa();
  p public.prestamos;
  d jsonb := coalesce(p_datos, '{}'::jsonb);
  v_caja uuid;
  v_ruta uuid;
  v_cob uuid;
  v_folio text;
  v_monto numeric;
  c public.cajas;
BEGIN /*perm_guard*/ IF auth.uid() IS NOT NULL AND NOT (public.tiene_permiso('prestamos','editar')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF; 
  IF jsonb_typeof(d) <> 'object' THEN RAISE EXCEPTION 'Datos inválidos'; END IF;
  SELECT * INTO p FROM public.prestamos WHERE id = p_prestamo_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;

  v_caja := CASE WHEN d ? 'caja_id' THEN nullif(d->>'caja_id', '')::uuid ELSE p.caja_id END;
  v_ruta := CASE WHEN d ? 'ruta_id' THEN nullif(d->>'ruta_id', '')::uuid ELSE p.ruta_id END;
  v_cob := CASE WHEN d ? 'cobrador_id' THEN nullif(d->>'cobrador_id', '')::uuid ELSE p.cobrador_id END;
  IF v_caja IS DISTINCT FROM p.caja_id AND v_caja IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.cajas WHERE id = v_caja AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'La caja no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF v_ruta IS DISTINCT FROM p.ruta_id AND v_ruta IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.rutas WHERE id = v_ruta AND empresa_id = v_emp) THEN
    RAISE EXCEPTION 'La ruta no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF v_cob IS DISTINCT FROM p.cobrador_id AND NOT public._integ_cobrador_ok(v_cob, v_emp) THEN
    RAISE EXCEPTION 'El cobrador no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF coalesce((d->>'tasa_interes')::numeric, 0) < 0 OR coalesce((d->>'valor_mora')::numeric, 0) < 0
     OR coalesce((d->>'gastos_legales')::numeric, 0) < 0 THEN
    RAISE EXCEPTION 'Los valores no pueden ser negativos';
  END IF;

  IF p.estado IN ('Cancelado', 'Reestructurado') AND v_caja IS DISTINCT FROM p.caja_id THEN
    RAISE EXCEPTION 'El préstamo está %; no se puede cambiar de caja', lower(p.estado::text);
  END IF;
  -- Solo se mueve entre cajas el efectivo que realmente se desembolsó
  v_monto := CASE WHEN p.caja_id IS NULL THEN 0 ELSE public._integ_desembolsado(p.id, p.caja_id) END;
  IF v_caja IS DISTINCT FROM p.caja_id AND v_caja IS NOT NULL AND v_monto > 0 THEN
    c := public._integ_lock_caja(v_caja, v_emp);
    PERFORM public._integ_check_saldo(c, v_monto);
  END IF;

  UPDATE public.prestamos SET
    tasa_interes = CASE WHEN d ? 'tasa_interes' THEN (d->>'tasa_interes')::numeric ELSE tasa_interes END,
    tipo_mora = CASE WHEN d ? 'tipo_mora' THEN nullif(d->>'tipo_mora', '')::public.tipo_mora ELSE tipo_mora END,
    valor_mora = CASE WHEN d ? 'valor_mora' THEN coalesce((d->>'valor_mora')::numeric, 0) ELSE valor_mora END,
    gastos_legales = CASE WHEN d ? 'gastos_legales' THEN coalesce((d->>'gastos_legales')::numeric, 0) ELSE gastos_legales END,
    caja_id = v_caja,
    ruta_id = v_ruta,
    cobrador_id = v_cob,
    notas = CASE WHEN d ? 'notas' THEN nullif(d->>'notas', '') ELSE notas END,
    codigo_interno = CASE WHEN d ? 'codigo_interno' THEN nullif(d->>'codigo_interno', '') ELSE codigo_interno END
  WHERE id = p.id;

  /*fecha_pago*/
  IF nullif(d->>'fecha_siguiente_pago', '') IS NOT NULL THEN
    DECLARE
      v_fecha date := (d->>'fecha_siguiente_pago')::date;
      v_actual date;
      v_num integer;
    BEGIN
      SELECT fecha_vencimiento, num_cuota INTO v_actual, v_num
        FROM public.amortizacion
       WHERE prestamo_id = p.id AND coalesce(saldo_total, 0) > 0.009
       ORDER BY num_cuota LIMIT 1;
      IF v_num IS NULL THEN RAISE EXCEPTION 'El préstamo no tiene cuotas pendientes'; END IF;
      IF v_fecha < coalesce(p.fecha_registro::date, v_fecha) THEN
        RAISE EXCEPTION 'La fecha de pago no puede ser anterior al registro del préstamo';
      END IF;
      IF v_fecha <> v_actual THEN
        UPDATE public.amortizacion SET fecha_vencimiento = fecha_vencimiento + (v_fecha - v_actual)
         WHERE prestamo_id = p.id AND num_cuota >= v_num;
        IF v_num = 1 THEN UPDATE public.prestamos SET fecha_primer_pago = v_fecha WHERE id = p.id; END IF;
      END IF;
    END;
  END IF;

  -- Recalcular solo si cambió algo que afecta saldos; una nota no debe mover montos ni reabrir un préstamo liquidado.
  IF p.estado <> 'Liquidado' AND (
       nullif(d->>'fecha_siguiente_pago', '') IS NOT NULL
       OR (d ? 'tipo_mora' AND nullif(d->>'tipo_mora', '') IS DISTINCT FROM p.tipo_mora::text)
       OR (d ? 'valor_mora' AND coalesce((d->>'valor_mora')::numeric, 0) <> coalesce(p.valor_mora, 0))) THEN
    PERFORM public.rebuild_amortizacion(p.id);
  END IF;

  IF v_caja IS DISTINCT FROM p.caja_id AND v_monto > 0 THEN
    v_folio := coalesce(nullif(p.id_prestamo, ''), left(p.id::text, 8));
    IF p.caja_id IS NOT NULL THEN
      PERFORM public._integ_lock_caja(p.caja_id, v_emp);
      INSERT INTO public.movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id, registrado_por)
      VALUES (p.caja_id, 'entrada', v_monto, p.id,
              format('Corrección desembolso %s — salida de caja anterior', v_folio), v_emp, auth.uid());
    END IF;
    IF v_caja IS NOT NULL THEN
      INSERT INTO public.movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id, registrado_por)
      VALUES (v_caja, 'salida', v_monto, p.id,
              format('Corrección desembolso %s — cambio de caja', v_folio), v_emp, auth.uid());
    END IF;
  END IF;

  RETURN jsonb_build_object('prestamo_id', p.id, 'caja_cambio', v_caja IS DISTINCT FROM p.caja_id);
END $function$;

CREATE OR REPLACE FUNCTION public.liquidar_ruta(p_cobrador_id uuid, p_pago_ids uuid[], p_caja_id uuid, p_periodo_hasta timestamp with time zone DEFAULT NULL::timestamp with time zone, p_concepto text DEFAULT NULL::text, p_concepto_comision text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_ids uuid[];
  v_n integer;
  v_claimed integer;
  v_total numeric;
  v_efectivo numeric;
  v_pct numeric;
  v_nombre text;
  v_comision numeric;
  c public.cajas;
  v_corte uuid;
  v_mov uuid;
  v_mov_com uuid;
  m record;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'supervisor')) THEN
    RAISE EXCEPTION 'No tienes permiso para liquidar rutas' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(coalesce(p_pago_ids, '{}')) x WHERE x IS NOT NULL;
  v_n := coalesce(array_length(v_ids, 1), 0);
  IF v_n = 0 THEN RAISE EXCEPTION 'No hay pagos para liquidar'; END IF;

  SELECT nombre_completo, porcentaje_comision INTO v_nombre, v_pct
    FROM public.profiles WHERE id = p_cobrador_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN
    SELECT nombre, porcentaje_comision INTO v_nombre, v_pct
      FROM public.cobradores WHERE id = p_cobrador_id AND empresa_id = v_emp FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El cobrador no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
    END IF;
  END IF;

  c := public._integ_lock_caja(p_caja_id, v_emp);

  WITH claimed AS (
    SELECT id, monto_recibido, metodo_pago
      FROM public.pagos
     WHERE id = ANY(v_ids)
       AND empresa_id = v_emp
       AND cobrador_id = p_cobrador_id
       AND corte_id IS NULL
       AND anulado = false
     FOR UPDATE
  )
  SELECT count(*),
         round(coalesce(sum(monto_recibido), 0), 2),
         round(coalesce(sum(monto_recibido) FILTER (WHERE coalesce(metodo_pago, 'Efectivo') = 'Efectivo'), 0), 2)
    INTO v_claimed, v_total, v_efectivo
    FROM claimed;

  IF v_claimed <> v_n THEN
    RAISE EXCEPTION 'Algunos pagos ya fueron liquidados o anulados (% de % disponibles). Vuelve a consultar.', v_claimed, v_n
      USING ERRCODE = '40001';
  END IF;

  v_pct := coalesce(v_pct, 0);
  v_comision := round(v_efectivo * v_pct / 100, 2);

  INSERT INTO public.cortes (cobrador_id, caja_id, total_cobrado, monto_efectivo, monto_depositado,
                             monto_comision, porcentaje_usado, empresa_id, periodo_hasta)
  VALUES (p_cobrador_id, c.id, v_total, v_efectivo, v_efectivo, v_comision, v_pct, v_emp, p_periodo_hasta)
  RETURNING id INTO v_corte;

  UPDATE public.pagos SET corte_id = v_corte
   WHERE id = ANY(v_ids) AND empresa_id = v_emp AND corte_id IS NULL;

  IF v_efectivo > 0 THEN
    PERFORM public._integ_ajustar_efectivo(p_cobrador_id, v_emp, -v_efectivo);

    -- Cobros registrados en otra caja: el efectivo se entrega en la caja del corte.
    FOR m IN SELECT caja_id, sum(monto_recibido) AS monto FROM public.pagos
              WHERE id = ANY (v_ids) AND coalesce(metodo_pago, 'Efectivo') = 'Efectivo' AND caja_id IS NOT NULL AND caja_id <> c.id
              GROUP BY caja_id ORDER BY caja_id
    LOOP
      INSERT INTO public.movimientos_caja (caja_id, tipo, monto, concepto, empresa_id, registrado_por)
      VALUES (m.caja_id, 'salida', m.monto, format('Transferencia por corte de ruta %s', v_nombre), v_emp, auth.uid()),
             (c.id, 'entrada', m.monto, format('Transferencia por corte de ruta %s', v_nombre), v_emp, auth.uid());
    END LOOP;

    INSERT INTO public.movimientos_caja (caja_id, tipo, monto, concepto, empresa_id, registrado_por)
    VALUES (c.id, 'entrada', v_efectivo,
            coalesce(nullif(btrim(p_concepto), ''),
                     format('Liquidación ruta %s — %s pagos hasta %s', v_nombre, v_n,
                            to_char(coalesce(p_periodo_hasta, now()), 'DD/MM/YYYY'))),
            v_emp, auth.uid())
    RETURNING id INTO v_mov;
  END IF;

  IF v_comision > 0 AND nullif(btrim(p_concepto_comision), '') IS NOT NULL THEN
    INSERT INTO public.movimientos_caja (caja_id, tipo, monto, concepto, empresa_id, registrado_por)
    VALUES (c.id, 'salida', v_comision, btrim(p_concepto_comision), v_emp, auth.uid())
    RETURNING id INTO v_mov_com;
  END IF;

  RETURN jsonb_build_object(
    'corte_id', v_corte, 'movimiento_id', v_mov, 'movimiento_comision_id', v_mov_com,
    'pagos', v_n, 'total_cobrado', v_total, 'monto_efectivo', v_efectivo, 'monto_comision', v_comision);
END $function$;

REVOKE ALL ON FUNCTION public.sync_caja_saldo() FROM PUBLIC, anon, authenticated;
