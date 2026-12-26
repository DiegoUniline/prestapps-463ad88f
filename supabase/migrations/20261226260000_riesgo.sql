-- Riesgo: probabilidad de que un crédito pase de 30 días de atraso, cuánto aguanta el cliente y qué atender primero.
-- Solo aconseja: no bloquea ni autoriza préstamos. Se puede aplicar más de una vez.
--
-- Modelo (supervivencia con tasa constante): prob = 1 - exp(-tasa * semanas de plazo)
--   tasa semanal = exp(b0 + b1*(puntualidad - 0.7) + b2*(puntualidad reciente - 0.7)) * factor de la empresa
-- La puntualidad se acerca a 70% cuando hay pocas cuotas (credibilidad), y el factor de la empresa se acerca a 1 cuando
-- hay pocos créditos malos. Coeficientes ajustados con 230 créditos con 60 días o más (49 pasaron de 30 días);
-- validación cruzada por cliente: AUC 0.69. No usa sexo, edad ni otros datos personales.

CREATE TABLE IF NOT EXISTS public.riesgo_config (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  limite numeric NOT NULL DEFAULT 0.25 CHECK (limite BETWEEN 0.02 AND 0.6),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
-- Lo que el modelo dijo al dar cada crédito, para compararlo después con lo que pasó.
CREATE TABLE IF NOT EXISTS public.riesgo_evaluaciones (
  prestamo_id uuid PRIMARY KEY REFERENCES public.prestamos(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  prob numeric NOT NULL,
  semanas numeric NOT NULL,
  modelo text NOT NULL DEFAULT 'v1',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_riesgo_evaluaciones_empresa ON public.riesgo_evaluaciones (empresa_id);
ALTER TABLE public.riesgo_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.riesgo_evaluaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.riesgo_config, public.riesgo_evaluaciones FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._semanas_por_cuota(p_frecuencia text) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $$
  SELECT CASE p_frecuencia WHEN 'diario' THEN 1 / 7.0 WHEN 'quincenal' THEN 15 / 7.0 WHEN 'mensual' THEN 30.4 / 7 ELSE 1 END::double precision
$$;

-- n = cuotas vencidas que se conocían, a = las pagadas a más tardar 3 días después; las de "r" son las últimas 6.
CREATE OR REPLACE FUNCTION public._riesgo_tasa(n bigint, a bigint, nr bigint, ar bigint) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $$
  SELECT exp(-3.69 - 0.69 * ((coalesce(a, 0) + 8 * 0.7) / (coalesce(n, 0) + 8) - 0.7) - 1.01 * ((coalesce(ar, 0) + 3 * 0.7) / (coalesce(nr, 0) + 3) - 0.7))
$$;

-- Cómo venía pagando el cliente en una fecha, sin contar un crédito.
CREATE OR REPLACE FUNCTION public._riesgo_historial(p_cliente uuid, p_ref date, p_sin uuid DEFAULT NULL)
RETURNS TABLE (n bigint, a bigint, nr bigint, ar bigint)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT count(*), count(*) FILTER (WHERE atraso <= 3), count(*) FILTER (WHERE k <= 6), count(*) FILTER (WHERE k <= 6 AND atraso <= 3)
    FROM (SELECT least(CASE WHEN c.status = 'Pagada' THEN coalesce(c.fecha_pagada, c.fecha_vencimiento) ELSE p_ref END, p_ref) - c.fecha_vencimiento AS atraso,
                 row_number() OVER (ORDER BY c.fecha_vencimiento DESC, c.id) AS k
            FROM prestamos p JOIN amortizacion c ON c.prestamo_id = p.id
           WHERE p.cliente_id = p_cliente AND p.id IS DISTINCT FROM p_sin AND p.estado::text <> 'Cancelado'
             AND c.fecha_vencimiento < p_ref AND NOT coalesce(c.pagada_inicial, false)) x
$$;

-- Cada crédito de la empresa: qué tan expuesto estuvo y si alguna cuota pasó de 30 días.
CREATE OR REPLACE FUNCTION public._riesgo_creditos(p_emp uuid)
RETURNS TABLE (prestamo_id uuid, cliente_id uuid, fecha date, monto numeric, semanas double precision, malo boolean, expuesto double precision, vencido numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy)
  SELECT p.id, p.cliente_id, f.d, p.monto_solicitado, greatest(1, (q.fin - f.d) / 7.0)::double precision, q.malo IS NOT NULL,
         greatest(1, (coalesce(q.malo, least(q.fin, h.hoy, CASE WHEN q.abiertas = 0 THEN greatest(q.pagado, f.d) END)) - f.d) / 7.0)::double precision, q.vencido
    FROM h CROSS JOIN prestamos p CROSS JOIN LATERAL (SELECT coalesce(p.fecha_registro, (p.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d) f
    JOIN LATERAL (
      SELECT max(c.fecha_vencimiento) AS fin, max(c.fecha_pagada) AS pagado, count(*) FILTER (WHERE c.status IS DISTINCT FROM 'Pagada') AS abiertas,
             min(c.fecha_vencimiento) FILTER (WHERE CASE WHEN c.status = 'Pagada' THEN coalesce(c.fecha_pagada, c.fecha_vencimiento) ELSE h.hoy END - c.fecha_vencimiento > 30) AS malo,
             coalesce(sum(c.saldo_total) FILTER (WHERE c.status IS DISTINCT FROM 'Pagada' AND h.hoy - c.fecha_vencimiento > 30), 0) AS vencido
        FROM amortizacion c WHERE c.prestamo_id = p.id AND NOT coalesce(c.pagada_inicial, false)) q ON q.fin IS NOT NULL
   WHERE p.empresa_id = p_emp AND p.estado::text <> 'Cancelado'
$$;

-- Corrección por empresa (credibilidad gamma-Poisson): créditos que se atrasaron contra los que el modelo esperaba.
CREATE OR REPLACE FUNCTION public._riesgo_empresa(p_emp uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH c AS (SELECT * FROM public._riesgo_creditos(p_emp)),
  m AS (SELECT c.*, public._riesgo_tasa(x.n, x.a, x.nr, x.ar) AS tasa FROM c CROSS JOIN LATERAL public._riesgo_historial(c.cliente_id, c.fecha, c.prestamo_id) x
         WHERE c.fecha <= (now() AT TIME ZONE 'America/Mexico_City')::date - 60),
  t AS (SELECT count(*) AS n, count(*) FILTER (WHERE malo) AS malos, coalesce(sum(tasa * expuesto), 0) AS esperados,
               coalesce(sum(vencido) FILTER (WHERE malo), 0) AS vencido, coalesce(sum(monto) FILTER (WHERE malo), 0) AS monto_malo FROM m)
  SELECT jsonb_build_object('creditos', t.n, 'malos', t.malos, 'esperados', round(t.esperados::numeric, 1),
    'factor', least(5, greatest(0.3, (t.malos + 5) / (t.esperados + 5))),
    -- De cada peso prestado en un crédito que se atrasa, cuánto sigue vencido. Parte de 20% con el peso de 5 créditos.
    'perdida', least(1, (t.vencido + 5 * 0.2 * coalesce(t.monto_malo / nullif(t.malos, 0), 1)) / (t.monto_malo + 5 * coalesce(t.monto_malo / nullif(t.malos, 0), 1))),
    'primero', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY y.monto) FROM (SELECT DISTINCT ON (c.cliente_id) c.monto FROM c ORDER BY c.cliente_id, c.fecha) y HAVING count(*) >= 5),
    'limite', coalesce((SELECT limite FROM riesgo_config WHERE empresa_id = p_emp), 0.25)) FROM t
$$;

CREATE OR REPLACE FUNCTION public._riesgo_permiso() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.tiene_permiso('scoring', 'ver') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  RETURN public._integ_empresa();
END $$;

-- ── Un cliente ───────────────────────────────────────────────────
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
  SELECT * INTO h FROM public._riesgo_historial(p_cliente, v_hoy);
  RETURN (
    WITH p AS (
      SELECT x.id, coalesce(x.fecha_registro, (x.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d, x.monto_solicitado AS monto, x.monto_total_pagar AS total, x.num_cuotas, x.frecuencia::text AS frecuencia,
             x.monto_total_pagar / greatest(1, x.num_cuotas) / public._semanas_por_cuota(x.frecuencia::text) AS semanal,
             q.saldo, q.vencido, q.atraso, q.debidas, q.puntuales, CASE WHEN q.saldo > 0 THEN 'infinity'::date ELSE q.fin END AS fin, q.peor
        FROM prestamos x CROSS JOIN LATERAL (
          SELECT coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada'), 0) AS saldo,
                 coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada' AND a.fecha_vencimiento < v_hoy), 0) AS vencido,
                 coalesce(max(v_hoy - a.fecha_vencimiento) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009), 0) AS atraso,
                 count(*) FILTER (WHERE a.fecha_vencimiento < v_hoy) AS debidas,
                 count(*) FILTER (WHERE a.fecha_vencimiento < v_hoy AND a.status = 'Pagada' AND coalesce(a.fecha_pagada, a.fecha_vencimiento) - a.fecha_vencimiento <= 3) AS puntuales,
                 max(CASE WHEN a.status = 'Pagada' THEN coalesce(a.fecha_pagada, a.fecha_vencimiento) ELSE v_hoy END - a.fecha_vencimiento) AS peor,
                 max(coalesce(a.fecha_pagada, a.fecha_vencimiento)) AS fin
            FROM amortizacion a WHERE a.prestamo_id = x.id) q
       WHERE x.cliente_id = p_cliente AND x.estado::text <> 'Cancelado'
    ), bien AS (SELECT * FROM p WHERE debidas >= 3 AND puntuales >= 0.7 * debidas AND peor <= 30)
    SELECT jsonb_build_object(
      'n', h.n, 'a', h.a, 'nr', h.nr, 'ar', h.ar, 'tasa', public._riesgo_tasa(h.n, h.a, h.nr, h.ar),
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

-- ── La cartera ───────────────────────────────────────────────────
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
                       ELSE (1 - exp(-public._riesgo_tasa(h.n, h.a, h.nr, h.ar) * (e->>'factor')::double precision * least(v.faltan, 26)))::numeric END AS prob
        FROM v CROSS JOIN LATERAL public._riesgo_historial(v.cliente_id, v_hoy) h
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

CREATE OR REPLACE FUNCTION public.riesgo_limite(p_limite numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._integ_empresa();
BEGIN
  IF NOT (public.is_super_admin() OR public.has_role(auth.uid(), 'admin')) THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 0.02 AND 0.6 THEN RAISE EXCEPTION 'El límite debe estar entre 2 y 60 de cada 100'; END IF;
  INSERT INTO riesgo_config (empresa_id, limite, updated_by) VALUES (v_emp, p_limite, auth.uid())
  ON CONFLICT (empresa_id) DO UPDATE SET limite = excluded.limite, updated_at = now(), updated_by = excluded.updated_by;
END $$;

-- ── Anotar lo previsto en cada crédito nuevo ─────────────────────
CREATE OR REPLACE FUNCTION public.trg_riesgo_evaluar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  h record;
  v_d date := coalesce(NEW.fecha_registro, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_sem double precision := greatest(1, coalesce(NEW.num_cuotas, 1) * public._semanas_por_cuota(NEW.frecuencia::text));
BEGIN
  -- Cargas de créditos viejos: no es una decisión de hoy.
  IF NEW.created_at < now() - interval '1 day' OR v_d < current_date - 7 THEN RETURN NULL; END IF;
  SELECT * INTO h FROM public._riesgo_historial(NEW.cliente_id, v_d, NEW.id);
  INSERT INTO riesgo_evaluaciones (prestamo_id, empresa_id, prob, semanas)
  VALUES (NEW.id, NEW.empresa_id, 1 - exp(-public._riesgo_tasa(h.n, h.a, h.nr, h.ar) * ((public._riesgo_empresa(NEW.empresa_id))->>'factor')::double precision * v_sem), v_sem)
  ON CONFLICT (prestamo_id) DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Riesgo del préstamo % sin anotar: %', NEW.id, SQLERRM;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS riesgo_evaluar ON public.prestamos;
CREATE TRIGGER riesgo_evaluar AFTER INSERT ON public.prestamos FOR EACH ROW EXECUTE FUNCTION public.trg_riesgo_evaluar();

REVOKE EXECUTE ON FUNCTION public._semanas_por_cuota(text), public._riesgo_tasa(bigint, bigint, bigint, bigint), public._riesgo_historial(uuid, date, uuid), public._riesgo_creditos(uuid),
  public._riesgo_empresa(uuid), public._riesgo_permiso(), public.trg_riesgo_evaluar(), public.riesgo_cliente(uuid), public.riesgo_cartera(), public.riesgo_limite(numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.riesgo_cliente(uuid), public.riesgo_cartera(), public.riesgo_limite(numeric) TO authenticated;
