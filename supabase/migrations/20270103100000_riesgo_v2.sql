-- Riesgo v2. Corrige tres errores que inflaban el riesgo de quien paga bien créditos largos:
--   1. Las cuotas pagadas antes de vencer no contaban como historia.
--   2. Un crédito liquidado antes salía del cálculo a medio plazo, como si el resto siguiera en duda (riesgo competitivo).
--      Ahora cuenta el plazo completo que cumplió.
--   3. Terminar un crédito de 52 semanas pesaba igual que terminar uno de 12 días con las mismas cuotas.
--
-- Modelo (credibilidad gamma-Poisson por cliente, Bühlmann):
--   l = tasa(puntualidad) * factor de la empresa;  E = semanas de plazo ya cumplidas;  D = veces que pasó de 30 días
--   prob(S semanas) = 1 - ((5 + l*E) / (5 + l*E + l*S)) ^ (5 + D)
-- Con E = 0 y D = 0 casi coincide con 1 - exp(-l*S). El 5 es el peso de la referencia frente a la historia del cliente.
-- Coeficientes ajustados con 233 créditos con 60 días o más (49 pasaron de 30 días). Validación cruzada por cliente:
-- AUC 0.71, 46 previstos contra 49 reales. Solo hay 3 créditos de 40 semanas o más: ahí es una extrapolación.
-- Se puede aplicar más de una vez.

CREATE OR REPLACE FUNCTION public._riesgo_tasa(n bigint, a bigint, nr bigint, ar bigint) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $$
  SELECT exp(-3.798 - 1.108 * ((coalesce(a, 0) + 8 * 0.7) / (coalesce(n, 0) + 8) - 0.7) - 2.171 * ((coalesce(ar, 0) + 3 * 0.7) / (coalesce(nr, 0) + 3) - 0.7))
$$;

CREATE OR REPLACE FUNCTION public._riesgo_prob(p_tasa double precision, p_cumplido double precision, p_malos bigint, p_semanas double precision) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $$
  SELECT 1 - power((5 + p_tasa * coalesce(p_cumplido, 0)) / (5 + p_tasa * (coalesce(p_cumplido, 0) + p_semanas)), 5 + coalesce(p_malos, 0))
$$;

/* No se le recorta un plazo que ya terminó sin pasar de 30 días de atraso, si el límite cae dentro del margen de error
   y el interés cubre al menos el doble de la pérdida esperada. Igual que evaluar() en src/lib/riesgo.ts. */
CREATE OR REPLACE FUNCTION public._riesgo_ya_cumplio(p_tasa double precision, p_cumplido double precision, p_malos bigint, p_largo double precision, p_n bigint, p_semanas double precision, p_interes numeric, p_emp jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $$
  SELECT coalesce(p_malos = 0 AND p_semanas <= p_largo + 0.5
    AND public._riesgo_prob(p_tasa * exp(-1.28 * sqrt(1 / 49.0 + 1 / ((p_emp->>'malos')::numeric + 5) + 0.5 / (p_n + 4))::double precision), p_cumplido, p_malos, p_semanas) <= (p_emp->>'limite')::numeric
    AND 2 * public._riesgo_prob(p_tasa, p_cumplido, p_malos, p_semanas) * (p_emp->>'perdida')::numeric <= p_interes, false)
$$;

-- Cómo venía pagando el cliente en una fecha, sin contar un crédito. Las cuotas pagadas antes de vencer también cuentan.
-- cumplido = semanas de plazo que ya cumplió; malos = créditos que pasaron de 30 días; largo = el plazo más largo que terminó bien.
DROP FUNCTION IF EXISTS public._riesgo_historia(uuid, date, uuid);
CREATE FUNCTION public._riesgo_historia(p_cliente uuid, p_ref date, p_sin uuid DEFAULT NULL)
RETURNS TABLE (n bigint, a bigint, nr bigint, ar bigint, cumplido double precision, malos bigint, largo double precision, monto_largo numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH q AS MATERIALIZED (
    SELECT p.id, p.monto_solicitado AS monto, coalesce(p.fecha_registro, (p.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d, c.id AS cuota, c.fecha_vencimiento AS vence,
           CASE WHEN c.status = 'Pagada' AND coalesce(c.fecha_pagada, c.fecha_vencimiento) <= p_ref THEN coalesce(c.fecha_pagada, c.fecha_vencimiento) END AS pagada
      FROM prestamos p JOIN amortizacion c ON c.prestamo_id = p.id
     WHERE p.cliente_id = p_cliente AND p.id IS DISTINCT FROM p_sin AND p.estado::text <> 'Cancelado' AND NOT coalesce(c.pagada_inicial, false)
  ), k AS (
    SELECT coalesce(pagada, p_ref) - vence AS atraso, row_number() OVER (ORDER BY vence DESC, cuota) AS k FROM q WHERE vence < p_ref OR pagada IS NOT NULL
  ), c AS (
    SELECT id, monto, d, max(vence) AS fin, bool_and(pagada IS NOT NULL) AS terminado, min(vence) FILTER (WHERE coalesce(pagada, p_ref) - vence > 30) AS malo FROM q WHERE d <= p_ref GROUP BY 1, 2, 3
  ), e AS (SELECT c.*, greatest(0, (coalesce(malo, CASE WHEN terminado THEN fin ELSE least(fin, p_ref) END) - d) / 7.0) AS sem FROM c)
  SELECT x.*, y.cumplido, y.malos, z.sem, z.monto
    FROM (SELECT count(*), count(*) FILTER (WHERE atraso <= 3), count(*) FILTER (WHERE k <= 6), count(*) FILTER (WHERE k <= 6 AND atraso <= 3) FROM k) x
   CROSS JOIN (SELECT coalesce(sum(sem), 0)::double precision AS cumplido, count(malo) AS malos FROM e) y
    LEFT JOIN (SELECT sem::double precision, monto FROM e WHERE terminado AND malo IS NULL ORDER BY e.sem DESC, monto DESC LIMIT 1) z ON true
$$;

-- Cada crédito de la empresa. Quien liquida antes cumplió su plazo completo.
CREATE OR REPLACE FUNCTION public._riesgo_creditos(p_emp uuid)
RETURNS TABLE (prestamo_id uuid, cliente_id uuid, fecha date, monto numeric, semanas double precision, malo boolean, expuesto double precision, vencido numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy)
  SELECT p.id, p.cliente_id, f.d, p.monto_solicitado, greatest(1, (q.fin - f.d) / 7.0)::double precision, q.malo IS NOT NULL,
         greatest(1, (coalesce(q.malo, CASE WHEN q.abiertas = 0 THEN q.fin ELSE least(q.fin, h.hoy) END) - f.d) / 7.0)::double precision, q.vencido
    FROM h CROSS JOIN prestamos p CROSS JOIN LATERAL (SELECT coalesce(p.fecha_registro, (p.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d) f
    JOIN LATERAL (
      SELECT max(c.fecha_vencimiento) AS fin, count(*) FILTER (WHERE c.status IS DISTINCT FROM 'Pagada') AS abiertas,
             min(c.fecha_vencimiento) FILTER (WHERE CASE WHEN c.status = 'Pagada' THEN coalesce(c.fecha_pagada, c.fecha_vencimiento) ELSE h.hoy END - c.fecha_vencimiento > 30) AS malo,
             coalesce(sum(c.saldo_total) FILTER (WHERE c.status IS DISTINCT FROM 'Pagada' AND h.hoy - c.fecha_vencimiento > 30), 0) AS vencido
        FROM amortizacion c WHERE c.prestamo_id = p.id AND NOT coalesce(c.pagada_inicial, false)) q ON q.fin IS NOT NULL
   WHERE p.empresa_id = p_emp AND p.estado::text <> 'Cancelado'
$$;

CREATE OR REPLACE FUNCTION public._riesgo_empresa(p_emp uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH c AS (SELECT * FROM public._riesgo_creditos(p_emp)),
  m AS (SELECT c.*, public._riesgo_tasa(x.n, x.a, x.nr, x.ar) AS tasa, x.cumplido, x.malos AS antes FROM c CROSS JOIN LATERAL public._riesgo_historia(c.cliente_id, c.fecha, c.prestamo_id) x
         WHERE c.fecha <= (now() AT TIME ZONE 'America/Mexico_City')::date - 60),
  t AS (SELECT count(*) AS n, count(*) FILTER (WHERE malo) AS malos, coalesce(sum(tasa * (5 + antes) / (5 + tasa * cumplido) * expuesto), 0) AS esperados,
               coalesce(sum(vencido) FILTER (WHERE malo), 0) AS vencido, coalesce(sum(monto) FILTER (WHERE malo), 0) AS monto_malo FROM m)
  SELECT jsonb_build_object('creditos', t.n, 'malos', t.malos, 'esperados', round(t.esperados::numeric, 1),
    'factor', least(5, greatest(0.3, (t.malos + 5) / (t.esperados + 5))),
    -- De cada peso prestado en un crédito que se atrasa, cuánto sigue vencido. Parte de 20% con el peso de 5 créditos.
    'perdida', least(1, (t.vencido + 5 * 0.2 * coalesce(t.monto_malo / nullif(t.malos, 0), 1)) / (t.monto_malo + 5 * coalesce(t.monto_malo / nullif(t.malos, 0), 1))),
    'primero', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY y.monto) FROM (SELECT DISTINCT ON (c.cliente_id) c.monto FROM c ORDER BY c.cliente_id, c.fecha) y HAVING count(*) >= 5),
    'limite', coalesce((SELECT limite FROM riesgo_config WHERE empresa_id = p_emp), 0.25)) FROM t
$$;

CREATE OR REPLACE FUNCTION public.riesgo_cliente(p_cliente uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._riesgo_permiso();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  c public.clientes;
  h record;
BEGIN
  SELECT * INTO c FROM clientes WHERE id = p_cliente AND empresa_id = v_emp;
  IF NOT FOUND OR NOT (public._alcance_total() OR NOT EXISTS (SELECT 1 FROM prestamos WHERE cliente_id = p_cliente)
                       OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = p_cliente AND public._prestamo_en_alcance(p.id))) THEN
    RAISE EXCEPTION 'Este cliente no existe o no está asignado a ti' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO h FROM public._riesgo_historia(p_cliente, v_hoy);
  RETURN (
    WITH p AS (
      SELECT x.id, coalesce(x.fecha_registro, (x.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d, x.monto_solicitado AS monto, x.monto_total_pagar AS total, x.num_cuotas, x.frecuencia::text AS frecuencia,
             x.monto_total_pagar / greatest(1, x.num_cuotas) / public._semanas_por_cuota(x.frecuencia::text) AS semanal,
             q.saldo, q.vencido, q.atraso, q.debidas, q.puntuales, CASE WHEN q.saldo > 0 THEN 'infinity'::date ELSE q.fin END AS fin, q.peor
        FROM prestamos x CROSS JOIN LATERAL (
          SELECT coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada'), 0) AS saldo,
                 coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada' AND a.fecha_vencimiento < v_hoy), 0) AS vencido,
                 coalesce(max(v_hoy - a.fecha_vencimiento) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009), 0) AS atraso,
                 count(*) FILTER (WHERE a.fecha_vencimiento < v_hoy OR a.status = 'Pagada') AS debidas,
                 count(*) FILTER (WHERE a.status = 'Pagada' AND coalesce(a.fecha_pagada, a.fecha_vencimiento) - a.fecha_vencimiento <= 3) AS puntuales,
                 max(CASE WHEN a.status = 'Pagada' THEN coalesce(a.fecha_pagada, a.fecha_vencimiento) ELSE v_hoy END - a.fecha_vencimiento) AS peor,
                 max(coalesce(a.fecha_pagada, a.fecha_vencimiento)) AS fin
            FROM amortizacion a WHERE a.prestamo_id = x.id) q
       WHERE x.cliente_id = p_cliente AND x.estado::text <> 'Cancelado'
    ), bien AS (SELECT * FROM p WHERE debidas >= 3 AND puntuales >= 0.7 * debidas AND peor <= 30)
    SELECT jsonb_build_object(
      'n', h.n, 'a', h.a, 'nr', h.nr, 'ar', h.ar, 'tasa', public._riesgo_tasa(h.n, h.a, h.nr, h.ar),
      'cumplido', round(h.cumplido::numeric, 2), 'malos', h.malos, 'largo', round(h.largo::numeric, 1), 'montoLargo', h.monto_largo,
      'creditos', (SELECT count(*) FROM p), 'terminados', (SELECT count(*) FROM p WHERE saldo <= 0.009), 'abiertos', (SELECT count(*) FROM p WHERE saldo > 0.009),
      'vencido', (SELECT coalesce(sum(vencido), 0) FROM p), 'atraso', (SELECT greatest(0, coalesce(max(atraso), 0)) FROM p),
      -- Lo más que ha pagado bien por semana, sumando los créditos que llevaba a la vez.
      'pagoMax', (SELECT max((SELECT sum(z.semanal) FROM bien z WHERE z.d <= b.d AND z.fin >= b.d)) FROM bien b),
      'carga', (SELECT coalesce(sum(semanal), 0) FROM p WHERE saldo > 0.009),
      'libre', CASE WHEN coalesce(c.ingresos, 0) > 0 THEN greatest(0, c.ingresos - coalesce(c.gastos_mensuales, 0)) / (30.4 / 7) END,
      'ultimo', (SELECT jsonb_build_object('monto', monto, 'semanas', round((num_cuotas * public._semanas_por_cuota(frecuencia))::numeric, 1), 'interes', CASE WHEN monto > 0 THEN round(total / monto - 1, 4) END)
                   FROM p ORDER BY d DESC LIMIT 1),
      'empresa', public._riesgo_empresa(v_emp)));
END $$;

CREATE OR REPLACE FUNCTION public.riesgo_cartera() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._riesgo_permiso();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_todo boolean := public._alcance_total();
  v_rutas uuid[] := public._mis_rutas();
  e jsonb := public._riesgo_empresa(v_emp);
  v_pasan jsonb;
BEGIN
  -- De las cuotas que llegaron a tener X días de atraso, cuántas pasaron de 30. Con poca historia pesa la referencia (20 cuotas).
  SELECT jsonb_agg(jsonb_build_object('dias', g.dias, 'n', x.n, 'malas', x.malas, 'prob', (x.malas + 20 * g.base) / (x.n + 20)) ORDER BY g.dias) INTO v_pasan
    FROM (VALUES (1, 0.16), (4, 0.25), (8, 0.34), (15, 0.53)) g(dias, base)
    CROSS JOIN LATERAL (
      SELECT count(*) AS n, count(*) FILTER (WHERE t.atraso > 30) AS malas
        FROM (SELECT CASE WHEN c.status = 'Pagada' THEN coalesce(c.fecha_pagada, c.fecha_vencimiento) ELSE v_hoy END - c.fecha_vencimiento AS atraso
                FROM amortizacion c JOIN prestamos p ON p.id = c.prestamo_id
               WHERE c.empresa_id = v_emp AND p.empresa_id = v_emp AND p.estado::text <> 'Cancelado' AND NOT coalesce(c.pagada_inicial, false) AND c.fecha_vencimiento <= v_hoy - 31) t
       WHERE t.atraso >= g.dias) x;
  -- Al corriente: probabilidad en los próximos 6 meses, que es hasta donde hay datos para sostenerla.

  RETURN (
    WITH v AS MATERIALIZED (
      SELECT p.id, p.id_prestamo AS folio, p.cliente_id, cl.nombre_completo AS cliente, p.monto_solicitado AS monto, q.saldo, q.vencido, greatest(0, v_hoy - q.desde) AS atraso, greatest(0, q.fin - v_hoy) / 7.0 AS faltan
        FROM prestamos p JOIN clientes cl ON cl.id = p.cliente_id
        CROSS JOIN LATERAL (SELECT sum(a.saldo_total) AS saldo, coalesce(sum(a.saldo_total) FILTER (WHERE a.fecha_vencimiento < v_hoy), 0) AS vencido, min(a.fecha_vencimiento) AS desde, max(a.fecha_vencimiento) AS fin
                              FROM amortizacion a WHERE a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009) q
       WHERE p.empresa_id = v_emp AND p.estado::text IN ('Activo', 'Al día', 'Vencido') AND q.saldo > 0
         AND (v_todo OR p.ruta_id = ANY (v_rutas) OR p.cobrador_id = auth.uid())
    ), r AS (
      SELECT v.*, CASE WHEN v.atraso > 30 THEN 1
                       WHEN v.atraso > 0 THEN (SELECT (x->>'prob')::numeric FROM jsonb_array_elements(v_pasan) x WHERE (x->>'dias')::int <= v.atraso ORDER BY (x->>'dias')::int DESC LIMIT 1)
                       ELSE public._riesgo_prob(public._riesgo_tasa(h.n, h.a, h.nr, h.ar) * (e->>'factor')::double precision, h.cumplido, h.malos, least(v.faltan, 26))::numeric END AS prob
        FROM v CROSS JOIN LATERAL public._riesgo_historia(v.cliente_id, v_hoy) h
    )
    SELECT jsonb_build_object(
      'saldo', coalesce(sum(saldo), 0), 'creditos', count(*), 'pasados', count(*) FILTER (WHERE atraso > 30), 'saldoPasados', coalesce(sum(saldo) FILTER (WHERE atraso > 30), 0),
      'enRiesgo', round(coalesce(sum(prob * saldo), 0), 2), 'perdida', round(coalesce(sum(prob * least(saldo, monto * (e->>'perdida')::numeric)), 0), 2),
      'pasan', v_pasan, 'empresa', e, 'puedeLimite', public.is_super_admin() OR public.has_role(auth.uid(), 'admin'),
      'lista', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'folio', folio, 'clienteId', cliente_id, 'cliente', cliente, 'saldo', saldo, 'vencido', vencido, 'atraso', atraso, 'prob', round(prob, 3), 'riesgo', round(prob * saldo, 2)) ORDER BY prob * saldo DESC), '[]'::jsonb)
                  FROM (SELECT * FROM r WHERE atraso > 0 ORDER BY prob * saldo DESC LIMIT 100) l),
      -- Lo que se dijo al prestar contra lo que pasó, con créditos de 60 días o más.
      'comprobacion', (SELECT jsonb_build_object('n', count(*), 'previstos', round(coalesce(sum(1 - exp(ln(1 - least(ev.prob, 0.999)) * least(1, k.expuesto / ev.semanas))), 0)::numeric, 1), 'malos', count(*) FILTER (WHERE k.malo))
                         FROM riesgo_evaluaciones ev JOIN public._riesgo_creditos(v_emp) k ON k.prestamo_id = ev.prestamo_id WHERE ev.empresa_id = v_emp AND k.fecha <= v_hoy - 60))
      FROM r);
END $$;

CREATE OR REPLACE FUNCTION public.trg_riesgo_evaluar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  h record;
  v_d date := coalesce(NEW.fecha_registro, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_sem double precision := greatest(1, coalesce(NEW.num_cuotas, 1) * public._semanas_por_cuota(NEW.frecuencia::text));
BEGIN
  -- Cargas de créditos viejos: no es una decisión de hoy.
  IF NEW.created_at < now() - interval '1 day' OR v_d < current_date - 7 THEN RETURN NULL; END IF;
  SELECT * INTO h FROM public._riesgo_historia(NEW.cliente_id, v_d, NEW.id);
  INSERT INTO riesgo_evaluaciones (prestamo_id, empresa_id, prob, semanas, modelo)
  VALUES (NEW.id, NEW.empresa_id, public._riesgo_prob(public._riesgo_tasa(h.n, h.a, h.nr, h.ar) * ((public._riesgo_empresa(NEW.empresa_id))->>'factor')::double precision, h.cumplido, h.malos, v_sem), v_sem, 'v2')
  ON CONFLICT (prestamo_id) DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Riesgo del préstamo % sin anotar: %', NEW.id, SQLERRM;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public._prestar_clientes(p_emp uuid, p_cliente uuid DEFAULT NULL)
 RETURNS TABLE(cliente_id uuid, cliente text, telefono text, prestamo_id uuid, folio text, grupo text, ultimo numeric, tope numeric, interes numeric, cuotas integer, frecuencia text,
               semanas double precision, prob double precision, creditos bigint, puntuales bigint, debidas bigint, faltan bigint, debe numeric, termino date)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy, public._riesgo_empresa(p_emp) AS e),
  p AS MATERIALIZED (
    SELECT x.id, x.cliente_id, x.id_prestamo, coalesce(x.fecha_registro, (x.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d, x.created_at, x.monto_solicitado AS monto, x.monto_total_pagar AS total,
           x.num_cuotas, x.frecuencia::text AS frecuencia, x.estado::text AS estado, x.monto_total_pagar / greatest(1, x.num_cuotas) / public._semanas_por_cuota(x.frecuencia::text) AS semanal, q.*,
           (q.n_debidas >= 3 AND q.n_puntuales >= 0.7 * q.n_debidas AND q.peor <= 30) AS bien
      FROM h JOIN prestamos x ON x.empresa_id = p_emp AND x.estado::text <> 'Cancelado' AND (p_cliente IS NULL OR x.cliente_id = p_cliente)
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada'), 0) AS saldo,
               coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada' AND a.fecha_vencimiento < h.hoy), 0) AS vencido,
               count(*) AS n, count(*) FILTER (WHERE a.status = 'Pagada') AS pagadas,
               count(*) FILTER (WHERE a.fecha_vencimiento < h.hoy OR a.status = 'Pagada') AS n_debidas,
               count(*) FILTER (WHERE a.status = 'Pagada' AND coalesce(a.fecha_pagada, a.fecha_vencimiento) - a.fecha_vencimiento <= 3) AS n_puntuales,
               max(CASE WHEN a.status = 'Pagada' THEN coalesce(a.fecha_pagada, a.fecha_vencimiento) ELSE h.hoy END - a.fecha_vencimiento) AS peor,
               max(coalesce(a.fecha_pagada, a.fecha_vencimiento)) AS fin
          FROM amortizacion a WHERE a.prestamo_id = x.id) q
  ), c AS (
    SELECT p.cliente_id, count(*) AS creditos, sum(p.saldo) AS saldo, sum(p.vencido) AS vencido, count(*) FILTER (WHERE p.saldo > 0.009) AS abiertos,
           bool_and(p.pagadas >= 0.7 * p.n) FILTER (WHERE p.saldo > 0.009) AS casi, sum(p.n - p.pagadas) FILTER (WHERE p.saldo > 0.009) AS faltan, max(p.fin) AS fin,
           bool_or(p.estado IN ('Juridico', 'Reestructurado')) AS problema, (array_agg(p.id ORDER BY p.d DESC, p.created_at DESC))[1] AS ult
      FROM p GROUP BY 1
  ), y AS (
    SELECT c.*, k.nombre_completo, public._wa_tel(k.telefono, em.lada_pais) AS tel, u.id_prestamo, u.monto, u.total / u.monto - 1 AS interes, u.num_cuotas, u.frecuencia, u.num_cuotas * public._semanas_por_cuota(u.frecuencia) AS semanas,
           i.a, i.n, CASE WHEN c.abiertos > 0 THEN 'por_terminar' WHEN c.fin >= h.hoy - 60 THEN 'terminaron' ELSE 'dejaron' END AS grupo,
           (SELECT max((SELECT sum(z.semanal) FROM p z WHERE z.cliente_id = b.cliente_id AND z.bien AND z.d <= b.d AND (z.saldo > 0 OR z.fin >= b.d))) FROM p b WHERE b.cliente_id = c.cliente_id AND b.bien)
             * (1 + 0.25 * greatest(-1, least(1, ((i.ar + 2.1) / (i.nr + 3) - 0.7) / 0.3))) AS puede,
           CASE WHEN coalesce(k.ingresos, 0) > 0 THEN greatest(0, k.ingresos - coalesce(k.gastos_mensuales, 0)) / (30.4 / 7) * 0.3 END AS libre,
           public._riesgo_tasa(i.n, i.a, i.nr, i.ar) * (h.e->>'factor')::double precision AS lambda, i.cumplido, i.malos, i.largo, i.monto_largo, h.e
      FROM h CROSS JOIN c JOIN clientes k ON k.id = c.cliente_id AND k.empresa_id = p_emp AND k.estado::text <> 'Bloqueado' JOIN empresas em ON em.id = p_emp
      JOIN p u ON u.id = c.ult AND u.bien AND u.monto > 0
      CROSS JOIN LATERAL public._riesgo_historia(c.cliente_id, h.hoy) i
     WHERE NOT c.problema AND c.vencido <= 0.009 AND (c.abiertos = 0 OR c.casi)
       AND NOT EXISTS (SELECT 1 FROM solicitudes_prestamo s WHERE s.cliente_id = c.cliente_id AND s.status = 'Pendiente')
  )
  SELECT y.cliente_id, y.nombre_completo, y.tel, y.ult, y.id_prestamo, y.grupo, y.monto, t.tope, y.interes, y.num_cuotas, y.frecuencia, y.semanas, r.prob,
         y.creditos, y.a, y.n, coalesce(y.faltan, 0), y.saldo, y.fin
    FROM y CROSS JOIN LATERAL (SELECT public._riesgo_prob(y.lambda, y.cumplido, y.malos, y.semanas) AS prob) r
    CROSS JOIN LATERAL (SELECT r.prob <= (y.e->>'limite')::numeric AS dentro) l
    CROSS JOIN LATERAL (SELECT least(CASE WHEN NOT l.dentro THEN y.monto_largo END, floor(least(y.puede, y.libre) * y.semanas / (1 + y.interes) / 100) * 100)::numeric AS tope) t
   WHERE t.tope >= 100 AND (l.dentro OR public._riesgo_ya_cumplio(y.lambda, y.cumplido, y.malos, y.largo, y.n, y.semanas, y.interes, y.e))
$$;

REVOKE EXECUTE ON FUNCTION public._riesgo_prob(double precision, double precision, bigint, double precision), public._riesgo_historia(uuid, date, uuid),
  public._riesgo_ya_cumplio(double precision, double precision, bigint, double precision, bigint, double precision, numeric, jsonb) FROM PUBLIC, anon, authenticated;

-- La versión anterior ya no la usa nadie.
DROP FUNCTION IF EXISTS public._riesgo_historial(uuid, date, uuid);
