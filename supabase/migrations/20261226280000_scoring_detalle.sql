-- Detalle del Lead Scoring de un cliente: de dónde sale cada punto, qué lo subiría y con qué cuotas se calculó.
-- La fórmula de puntos no cambia. Del listado se corrigen cuatro cosas:
--   * quien tiene un crédito al que aún no le vence ninguna cuota salía "Crítico, no prestar" con 0; ahora es "Nuevo"
--   * "Saldo" sumaba solo lo ya vencido; ahora es todo lo que debe
--   * "Próximo a liquidar" salía con cualquier cuota de hoy; ahora, cuando le quedan 3 cuotas o menos
--   * a tiempo o tarde sale de la fecha en que pagó; los días guardados en la cuota no siempre la reflejaban

CREATE OR REPLACE FUNCTION public._lead_score(p_total_prestamos integer, p_liquidados integer, p_a_tiempo integer, p_totales integer, p_tarde integer, p_vencidas integer, p_avg_dias double precision, p_max_dias integer, p_saldo numeric, p_monto_historico numeric, p_gracia integer, OUT score integer, OUT nivel text, OUT recomendacion text, OUT icono text)
 RETURNS record
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
AS $function$
DECLARE
  s double precision := 0;
  v_pagadas integer := p_a_tiempo + p_tarde;
  v_reales integer;
  v_avg double precision;
BEGIN
  IF p_total_prestamos = 0 THEN
    score := -1;
    nivel := 'Nuevo';
    recomendacion := '⚪ Sin historial crediticio. Cliente nuevo — evaluar capacidad de pago antes de otorgar primer préstamo.';
    icono := 'avales';
    RETURN;
  END IF;
  -- Con su primer crédito en curso y sin cuotas vencidas todavía no hay nada que calificar.
  IF p_totales = 0 AND p_vencidas = 0 AND p_liquidados = 0 THEN
    score := -1;
    nivel := 'Nuevo';
    recomendacion := '⚪ Aún no vence su primera cuota. Espera a ver cómo paga antes de prestarle más.';
    icono := 'avales';
    RETURN;
  END IF;

  IF p_totales > 0 THEN s := s + (v_pagadas::float8 / p_totales) * 45; END IF;
  IF v_pagadas > 0 THEN s := s + (p_a_tiempo::float8 / v_pagadas) * 15; END IF;
  s := s + (p_liquidados::float8 / p_total_prestamos) * 15;
  IF p_total_prestamos >= 2 THEN s := s + 3; END IF;
  IF p_total_prestamos >= 4 THEN s := s + 3; END IF;
  IF p_monto_historico >= 5000 THEN s := s + 2; END IF;
  IF p_monto_historico >= 15000 THEN s := s + 2; END IF;

  s := s - least(20, p_vencidas * 3);

  v_reales := greatest(0, p_max_dias - p_gracia);
  IF v_reales > 0 THEN
    IF v_reales <= 7 THEN
      s := s - v_reales * 0.3::float8;
    ELSIF v_reales <= 30 THEN
      s := s - (2 + (v_reales - 7) * 0.35::float8);
    ELSIF v_reales <= 90 THEN
      s := s - (10 + (v_reales - 30) * 0.17::float8);
    ELSE
      s := s - 20;
    END IF;
  END IF;

  v_avg := greatest(0::float8, p_avg_dias - p_gracia);
  s := s - least(10::float8, v_avg * 0.3::float8);

  score := greatest(0, least(100, floor(s + 0.5)::integer));

  IF score >= 85 THEN
    nivel := 'Excelente';
    recomendacion := '🟢 Excelente pagador. Aumentar línea de crédito. Cliente confiable para montos mayores.';
    icono := 'aumentar';
  ELSIF score >= 70 THEN
    nivel := 'Bueno';
    recomendacion := '🔵 Buen historial. Se le puede prestar con confianza. Considerar aumentar monto gradualmente.';
    icono := 'prestar';
  ELSIF score >= 50 THEN
    nivel := 'Regular';
    recomendacion := '🟡 Historial mixto. Prestar con precaución, mismo monto o menor. Considerar aval.';
    icono := 'avales';
  ELSIF score >= 30 THEN
    nivel := 'Riesgoso';
    recomendacion := '🟠 Alto riesgo. No aumentar monto. Exigir avales sólidos y garantías.';
    icono := 'avales';
  ELSE
    nivel := 'Crítico';
    recomendacion := '🔴 No prestar. Historial muy negativo. Si tiene saldo pendiente, gestionar cobro prioritario.';
    icono := 'no_prestar';
  END IF;

  IF score >= 60 AND p_saldo > 0 AND p_vencidas = 0 THEN
    recomendacion := recomendacion || ' 📅 Próximo a liquidar — preparar oferta de renovación.';
    icono := 'vencimiento';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.lead_scoring_listado(p_search text DEFAULT NULL::text, p_nivel text DEFAULT NULL::text, p_hoy date DEFAULT NULL::date, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_emp uuid := public.get_user_empresa_id();
  v_gracia integer;
  v_hoy date := coalesce(p_hoy, (now() AT TIME ZONE 'UTC')::date);
BEGIN
  IF v_emp IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(e.dias_gracia, 0) INTO v_gracia FROM empresas e WHERE e.id = v_emp;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('total', 0, 'resumen', NULL, 'rows', '[]'::jsonb);
  END IF;
  RETURN (
  WITH   cl AS (
    SELECT c.id, c.id_cliente, c.nombre_completo
    FROM clientes c
    WHERE c.empresa_id = v_emp AND c.activo = true
  ),
  pr AS (
    SELECT p.id, p.cliente_id, p.estado::text AS estado, coalesce(p.monto_solicitado, 0) AS monto
    FROM prestamos p
    WHERE p.empresa_id = v_emp
  ),
  pa AS (
    SELECT pr.cliente_id, count(*)::integer AS total, count(*) FILTER (WHERE pr.estado = 'Liquidado')::integer AS liquidados,
           sum(pr.monto) AS monto
    FROM pr GROUP BY pr.cliente_id
  ),
  cuo AS (
    SELECT pr.cliente_id, a.status, CASE WHEN a.status = 'Pagada' AND a.fecha_pagada IS NOT NULL THEN greatest(0, a.fecha_pagada - a.fecha_vencimiento) ELSE coalesce(a.dias_atraso, 0) END AS dias, coalesce(a.saldo_total, 0) AS saldo,
           v_hoy - a.fecha_vencimiento::date AS diff, v_gracia AS gracia
    FROM amortizacion a
    JOIN pr ON pr.id = a.prestamo_id
    WHERE a.empresa_id = v_emp
  ),
  cls AS (
    SELECT cuo.*,
           CASE WHEN cuo.status = 'Pagada' THEN 'P'
                WHEN cuo.status = 'Vencida' THEN 'V'
                WHEN cuo.diff >= 0 THEN 'D'
                ELSE 'F' END AS k
    FROM cuo
  ),
  rea AS (
    SELECT cls.*,
           CASE WHEN cls.k = 'V' THEN CASE WHEN cls.dias > 0 THEN cls.dias ELSE greatest(0, cls.diff) END
                WHEN cls.k = 'D' AND cls.diff > cls.gracia THEN cls.diff
           END AS real_dias
    FROM cls
  ),
  cu AS (
    SELECT rea.cliente_id,
           count(*) FILTER (WHERE rea.k IN ('P', 'V', 'D'))::integer AS totales,
           count(*) FILTER (WHERE rea.k = 'P' AND rea.dias <= rea.gracia)::integer AS a_tiempo,
           count(*) FILTER (WHERE rea.k = 'P' AND rea.dias > rea.gracia)::integer AS tarde,
           count(*) FILTER (WHERE rea.k = 'V' OR (rea.k = 'D' AND rea.diff > rea.gracia))::integer AS vencidas,
           coalesce(sum(rea.saldo) FILTER (WHERE rea.k <> 'P'), 0) AS saldo,
           count(*) FILTER (WHERE rea.k <> 'P')::integer AS faltan,
           coalesce(sum(rea.real_dias), 0) AS total_dias,
           count(rea.real_dias) AS con_atraso,
           coalesce(max(rea.real_dias), 0)::integer AS max_dias
    FROM rea GROUP BY rea.cliente_id
  ),
  sc AS (
    SELECT cl.id, cl.id_cliente, cl.nombre_completo,
           coalesce(pa.total, 0) AS total_prestamos,
           coalesce(pa.liquidados, 0) AS liquidados,
           coalesce(pa.monto, 0) AS monto_historico,
           coalesce(cu.a_tiempo, 0) AS a_tiempo,
           coalesce(cu.totales, 0) AS totales,
           coalesce(cu.tarde, 0) AS tarde,
           coalesce(cu.vencidas, 0) AS vencidas,
           coalesce(cu.saldo, 0) AS saldo,
           coalesce(cu.faltan, 0) AS faltan,
           CASE WHEN coalesce(cu.con_atraso, 0) > 0 THEN cu.total_dias::float8 / cu.con_atraso ELSE 0 END AS avg_dias,
           coalesce(cu.max_dias, 0) AS max_dias,
           v_gracia AS gracia
    FROM cl
    LEFT JOIN pa ON pa.cliente_id = cl.id
    LEFT JOIN cu ON cu.cliente_id = cl.id
  ),
  r AS (
    SELECT sc.*, s.score, s.nivel, s.recomendacion, s.icono
    FROM sc,
    LATERAL public._lead_score(sc.total_prestamos, sc.liquidados, sc.a_tiempo, sc.totales, sc.tarde, sc.vencidas,
                               sc.avg_dias, sc.max_dias, CASE WHEN sc.faltan <= 3 THEN sc.saldo ELSE 0 END, sc.monto_historico, sc.gracia) s
  ),
  q AS (SELECT lower(coalesce(p_search, '')) AS q),
  f AS (
    SELECT r.* FROM r, q
    WHERE (strpos(lower(r.nombre_completo), q.q) > 0 OR strpos(lower(r.id_cliente), q.q) > 0)
      AND (p_nivel IS NULL OR p_nivel = 'todos' OR r.nivel = p_nivel)
  ),
  pagina AS (
    SELECT f.*, row_number() OVER (ORDER BY f.score DESC, f.nombre_completo, f.id) AS rn
    FROM f
    ORDER BY f.score DESC, f.nombre_completo, f.id
    LIMIT p_limit OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'resumen', (SELECT jsonb_build_object(
                  'avg', coalesce(floor(avg(r.score::float8) FILTER (WHERE r.score >= 0) + 0.5)::integer, 0),
                  'excelentes', count(*) FILTER (WHERE r.nivel = 'Excelente'),
                  'buenos', count(*) FILTER (WHERE r.nivel = 'Bueno'),
                  'regulares', count(*) FILTER (WHERE r.nivel = 'Regular'),
                  'riesgosos', count(*) FILTER (WHERE r.nivel = 'Riesgoso'),
                  'criticos', count(*) FILTER (WHERE r.nivel = 'Crítico'),
                  'nuevos', count(*) FILTER (WHERE r.nivel = 'Nuevo'))
                FROM r),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'cliente_id', pg.id, 'id_cliente', pg.id_cliente, 'nombre_completo', pg.nombre_completo,
               'score', pg.score, 'nivel', pg.nivel, 'recomendacion', pg.recomendacion, 'icono', pg.icono,
               'totalPrestamos', pg.total_prestamos, 'prestamosLiquidados', pg.liquidados,
               'cuotasATiempo', pg.a_tiempo, 'cuotasTotales', pg.totales, 'cuotasPagadasTarde', pg.tarde,
               'cuotasVencidas', pg.vencidas, 'saldoActual', pg.saldo,
               'diasAtrasoPromedio', floor(pg.avg_dias + 0.5)::integer, 'maxDiasAtraso', pg.max_dias,
               'montoHistorico', pg.monto_historico, 'diasGracia', pg.gracia
             ) ORDER BY pg.rn)
      FROM pagina pg), '[]'::jsonb)
  )
  );
END;
$function$;

-- Cada parte de _lead_score sin redondear. La suma, entre 0 y 100, es la calificación (lo vigila la prueba 41).
CREATE OR REPLACE FUNCTION public._lead_score_partes(p_total_prestamos int, p_liquidados int, p_a_tiempo int, p_totales int, p_tarde int, p_vencidas int, p_avg_dias double precision, p_max_dias int, p_monto_historico numeric, p_gracia int)
RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'pago', CASE WHEN p_totales > 0 THEN (p_a_tiempo + p_tarde)::float8 / p_totales * 45 ELSE 0 END,
    'puntual', CASE WHEN p_a_tiempo + p_tarde > 0 THEN p_a_tiempo::float8 / (p_a_tiempo + p_tarde) * 15 ELSE 0 END,
    'terminados', CASE WHEN p_total_prestamos > 0 THEN p_liquidados::float8 / p_total_prestamos * 15 ELSE 0 END,
    'cantidad', CASE WHEN p_total_prestamos >= 4 THEN 6 WHEN p_total_prestamos >= 2 THEN 3 ELSE 0 END,
    'monto', CASE WHEN p_monto_historico >= 15000 THEN 4 WHEN p_monto_historico >= 5000 THEN 2 ELSE 0 END,
    'vencidas', -least(20, p_vencidas * 3),
    'atraso', CASE WHEN r <= 0 THEN 0 WHEN r <= 7 THEN -(r * 0.3) WHEN r <= 30 THEN -(2 + (r - 7) * 0.35) WHEN r <= 90 THEN -(10 + (r - 30) * 0.17) ELSE -20 END,
    'promedio', -least(10, greatest(0, p_avg_dias - p_gracia) * 0.3))
  FROM (SELECT greatest(0, p_max_dias - p_gracia)::float8 AS r) x
$$;

-- Con los permisos de quien consulta (RLS): ve exactamente las mismas cuotas que en el listado.
CREATE OR REPLACE FUNCTION public.scoring_cliente(p_cliente uuid, p_hoy date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_hoy date := coalesce(p_hoy, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_emp uuid := public.get_user_empresa_id();
  c record;
  b jsonb;
  g int;
  v_avg double precision;
  v_futuras int;
  v_abiertos int;
  v_cuotas jsonb;
  v_creditos jsonb;
BEGIN
  IF NOT public.tiene_permiso('scoring', 'ver') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  SELECT id, id_cliente, nombre_completo, telefono, ingresos, gastos_mensuales, aval_nombre, ref1_nombre INTO c FROM clientes WHERE id = p_cliente AND empresa_id = v_emp AND activo;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este cliente no existe, está inactivo o no está asignado a ti' USING ERRCODE = '42501'; END IF;
  SELECT x INTO b FROM jsonb_array_elements(public.lead_scoring_listado(c.nombre_completo, NULL, v_hoy, 100000, 0)->'rows') x WHERE (x->>'cliente_id')::uuid = p_cliente;
  g := (b->>'diasGracia')::int;

  WITH q AS (
    SELECT a.id, a.status, a.num_cuota, a.fecha_vencimiento AS vence, a.fecha_pagada AS pagada, coalesce(a.saldo_total, 0) AS saldo, p.id AS prestamo, p.id_prestamo AS folio, x.dias, v_hoy - a.fecha_vencimiento AS diff,
           -- Mismas reglas del listado.
           CASE WHEN a.status = 'Pagada' THEN CASE WHEN x.dias <= g THEN 'a_tiempo' ELSE 'tarde' END
                WHEN a.status = 'Vencida' OR v_hoy - a.fecha_vencimiento > g THEN 'vencida'
                WHEN v_hoy - a.fecha_vencimiento >= 0 THEN 'por_pagar' ELSE 'futura' END AS estado
      FROM amortizacion a JOIN prestamos p ON p.id = a.prestamo_id
      CROSS JOIN LATERAL (SELECT CASE WHEN a.status = 'Pagada' AND a.fecha_pagada IS NOT NULL THEN greatest(0, a.fecha_pagada - a.fecha_vencimiento) ELSE coalesce(a.dias_atraso, 0) END AS dias) x
     WHERE p.cliente_id = p_cliente AND p.empresa_id = v_emp AND a.empresa_id = v_emp
  ), r AS (SELECT q.*, CASE WHEN estado IN ('a_tiempo', 'tarde') THEN dias WHEN estado = 'vencida' THEN CASE WHEN status = 'Vencida' AND dias > 0 THEN dias ELSE greatest(0, diff) END ELSE 0 END AS atraso FROM q),
  k AS (SELECT prestamo, count(*) FILTER (WHERE estado = 'a_tiempo') AS a_tiempo, count(*) FILTER (WHERE estado = 'tarde') AS tarde, count(*) FILTER (WHERE estado = 'vencida') AS vencidas, sum(saldo) AS saldo, max(atraso) AS peor FROM r GROUP BY prestamo)
  SELECT (SELECT count(*) FROM r WHERE estado IN ('futura', 'por_pagar')),
         (SELECT jsonb_agg(jsonb_build_object('folio', folio, 'cuota', num_cuota, 'vence', vence, 'pagada', pagada, 'dias', atraso, 'estado', estado) ORDER BY vence, folio, num_cuota)
            FROM (SELECT * FROM r WHERE estado <> 'futura' ORDER BY (estado = 'vencida') DESC, vence DESC, folio DESC, num_cuota DESC LIMIT 36) u),
         (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'folio', p.id_prestamo, 'fecha', coalesce(p.fecha_registro, p.created_at::date), 'monto', p.monto_solicitado, 'cuotas', p.num_cuotas, 'frecuencia', p.frecuencia, 'estado', p.estado,
                            'aTiempo', coalesce(k.a_tiempo, 0), 'tarde', coalesce(k.tarde, 0), 'vencidas', coalesce(k.vencidas, 0), 'saldo', coalesce(k.saldo, 0), 'peor', coalesce(k.peor, 0)) ORDER BY coalesce(p.fecha_registro, p.created_at::date) DESC, p.id_prestamo DESC)
            FROM prestamos p LEFT JOIN k ON k.prestamo = p.id WHERE p.cliente_id = p_cliente AND p.empresa_id = v_emp)
    INTO v_futuras, v_cuotas, v_creditos;

  -- El promedio exacto: el listado lo entrega redondeado.
  SELECT coalesce(avg(d), 0) INTO v_avg FROM (
    SELECT CASE WHEN a.status = 'Vencida' THEN CASE WHEN coalesce(a.dias_atraso, 0) > 0 THEN a.dias_atraso ELSE greatest(0, v_hoy - a.fecha_vencimiento) END
                WHEN a.status IS DISTINCT FROM 'Pagada' AND v_hoy - a.fecha_vencimiento > g THEN v_hoy - a.fecha_vencimiento END AS d
      FROM amortizacion a JOIN prestamos p ON p.id = a.prestamo_id WHERE p.cliente_id = p_cliente AND p.empresa_id = v_emp AND a.empresa_id = v_emp) z WHERE d IS NOT NULL;
  SELECT count(*) INTO v_abiertos FROM jsonb_array_elements(coalesce(v_creditos, '[]')) x WHERE x->>'estado' NOT IN ('Liquidado', 'Cancelado');

  RETURN (
    WITH n AS (SELECT (b->>'totalPrestamos')::int AS tot, (b->>'prestamosLiquidados')::int AS liq, (b->>'cuotasATiempo')::int AS ati, (b->>'cuotasTotales')::int AS cuo, (b->>'cuotasPagadasTarde')::int AS tar,
                      (b->>'cuotasVencidas')::int AS ven, (b->>'maxDiasAtraso')::int AS maxd, (b->>'saldoActual')::numeric AS sal, (b->>'montoHistorico')::numeric AS mon)
    SELECT jsonb_build_object(
      'cliente', b, 'telefono', c.telefono, 'promedio', round(v_avg::numeric, 1),
      'partes', CASE WHEN (b->>'score')::int >= 0 THEN public._lead_score_partes(n.tot, n.liq, n.ati, n.cuo, n.tar, n.ven, v_avg, n.maxd, n.mon, g) END,
      'abiertos', v_abiertos, 'futuras', v_futuras,
      -- Qué calificación tendría si… (misma fórmula con los datos cambiados).
      'escenarios', CASE WHEN n.tot > 0 THEN jsonb_build_object(
        'alCorriente', CASE WHEN n.ven > 0 THEN (SELECT score FROM public._lead_score(n.tot, n.liq, n.ati, n.cuo, n.tar + n.ven, 0, 0, 0, 0, n.mon, g)) END,
        'seis', (SELECT score FROM public._lead_score(n.tot, n.liq, n.ati + 6, n.cuo + 6, n.tar + n.ven, 0, 0, 0, 0, n.mon, g)),
        'terminar', CASE WHEN v_abiertos > 0 THEN (SELECT score FROM public._lead_score(n.tot, n.liq + v_abiertos, n.ati + v_futuras, n.ati + v_futuras + n.tar + n.ven, n.tar + n.ven, 0, 0, 0, 0, n.mon, g)) END) END,
      'creditos', coalesce(v_creditos, '[]'), 'cuotas', coalesce(v_cuotas, '[]'),
      'promesasRotas', (SELECT count(*) FROM promesas_pago m JOIN prestamos p ON p.id = m.prestamo_id WHERE p.cliente_id = p_cliente AND p.empresa_id = v_emp AND (m.status = 'Incumplida' OR (m.status = 'Pendiente' AND m.fecha_prometida < v_hoy))),
      'faltan', to_jsonb(array_remove(ARRAY[CASE WHEN coalesce(c.ingresos, 0) = 0 THEN 'cuánto gana' END, CASE WHEN c.gastos_mensuales IS NULL THEN 'cuánto gasta' END,
                                       CASE WHEN nullif(btrim(c.aval_nombre), '') IS NULL THEN 'un aval' END, CASE WHEN nullif(btrim(c.ref1_nombre), '') IS NULL THEN 'una referencia' END,
                                       CASE WHEN nullif(btrim(c.telefono), '') IS NULL THEN 'su teléfono' END], NULL)),
      'riesgo', public.riesgo_cliente(p_cliente))
    FROM n);
END $$;

REVOKE ALL ON FUNCTION public.scoring_cliente(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scoring_cliente(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public._lead_score_partes(int, int, int, int, int, int, double precision, int, numeric, int) TO authenticated;
