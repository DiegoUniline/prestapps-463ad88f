-- Tarjetas que filtran: clientes con cuotas vencidas, candidatos elegibles y pagos con mora.
DROP FUNCTION IF EXISTS public.estados_cuenta_listado(text, integer, integer);
DROP FUNCTION IF EXISTS public.renovacion_candidatos(integer, integer);

CREATE OR REPLACE FUNCTION public.estados_cuenta_listado(p_search text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0, p_vencidos boolean DEFAULT false)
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
  WITH q AS (SELECT lower(nullif(p_search, '')) AS q),
  pr AS (
    SELECT p.id, p.cliente_id, p.cobrador_id
    FROM prestamos p
    WHERE p.empresa_id = v_emp AND p.estado IN ('Activo', 'Al día', 'Vencido')
  ),
  cu AS (
    SELECT pr.cliente_id,
           sum(coalesce(a.saldo_total, 0)) AS saldo_total,
           count(*) FILTER (WHERE a.status = 'Vencida') AS cuotas_vencidas,
           coalesce(sum(coalesce(a.saldo_total, 0)) FILTER (WHERE a.status = 'Vencida'), 0) AS saldo_moroso
    FROM amortizacion a
    JOIN pr ON pr.id = a.prestamo_id
    WHERE a.empresa_id = v_emp AND a.status <> 'Pagada'
    GROUP BY pr.cliente_id
  ),
  f AS (
    SELECT c.id, c.id_cliente, c.nombre_completo, cu.saldo_total, cu.cuotas_vencidas, cu.saldo_moroso
    FROM clientes c
    CROSS JOIN q
    JOIN cu ON cu.cliente_id = c.id
    WHERE c.empresa_id = v_emp
      AND c.activo = true
      AND (cu.saldo_total > 0 OR cu.cuotas_vencidas > 0)
      AND (NOT coalesce(p_vencidos, false) OR cu.cuotas_vencidas > 0)
      AND (q.q IS NULL OR strpos(lower(c.nombre_completo), q.q) > 0 OR strpos(lower(c.id_cliente), q.q) > 0)
  ),
  pagina AS (
    SELECT f.*, row_number() OVER (ORDER BY f.nombre_completo, f.id) AS rn
    FROM f
    ORDER BY f.nombre_completo, f.id
    LIMIT p_limit OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'saldo_total', (SELECT coalesce(sum(saldo_total), 0) FROM f),
    'saldo_moroso', (SELECT coalesce(sum(saldo_moroso), 0) FROM f),
    'cuotas_vencidas', (SELECT coalesce(sum(cuotas_vencidas), 0) FROM f),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'cliente_id', pg.id,
               'id_cliente', pg.id_cliente,
               'nombre_completo', pg.nombre_completo,
               'saldo_total', pg.saldo_total,
               'cuotas_vencidas', pg.cuotas_vencidas,
               'saldo_moroso', pg.saldo_moroso,
               'cobrador_nombre', (
                 SELECT pf.nombre_completo
                 FROM pr JOIN profiles pf ON pf.id = pr.cobrador_id
                 WHERE pr.cliente_id = pg.id AND coalesce(pf.nombre_completo, '') <> ''
                 ORDER BY pr.id LIMIT 1)
             ) ORDER BY pg.rn)
      FROM pagina pg), '[]'::jsonb)
  )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.renovacion_candidatos(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0, p_elegibles boolean DEFAULT false)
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
  WITH pr AS (
    SELECT p.id, p.monto_solicitado, p.monto_total_pagar, p.num_cuotas, p.frecuencia::text AS frecuencia,
           p.tasa_interes, p.modalidad::text AS modalidad, p.cliente_id, p.ruta_id, p.caja_id, p.cobrador_id,
           c.nombre_completo, c.telefono
    FROM prestamos p
    JOIN clientes c ON c.id = p.cliente_id
    WHERE p.empresa_id = v_emp AND p.estado IN ('Activo', 'Al día')
  ),
  ag AS (
    SELECT a.prestamo_id,
           count(*) AS total,
           count(*) FILTER (WHERE a.status = 'Pagada') AS pagadas,
           count(*) FILTER (WHERE a.status = 'Pagada' AND coalesce(a.dias_atraso, 0) <= 3) AS a_tiempo,
           sum(coalesce(a.saldo_total, 0)) AS saldo,
           greatest(0, max(coalesce(a.dias_atraso, 0))) AS max_atraso
    FROM amortizacion a
    JOIN pr ON pr.id = a.prestamo_id
    WHERE a.empresa_id = v_emp
    GROUP BY a.prestamo_id
  ),
  x AS (
    SELECT pr.*, ag.total, ag.pagadas, ag.saldo, ag.max_atraso,
           (ag.pagadas::float8 / ag.total) * 100 AS progreso,
           CASE WHEN ag.pagadas > 0 THEN floor((ag.a_tiempo::float8 / ag.pagadas) * 100 + 0.5)::integer ELSE 0 END AS score
    FROM pr JOIN ag ON ag.prestamo_id = pr.id
  ),
  c AS (
    SELECT x.*,
           (x.progreso >= 70 AND x.max_atraso <= 7) AS elegible,
           floor(coalesce(x.monto_solicitado, 0)::float8
                 * CASE WHEN x.score >= 90 THEN 1.3 WHEN x.score >= 70 THEN 1.15 ELSE 1 END + 0.5)::bigint AS monto_sugerido
    FROM x
    WHERE x.progreso >= 50
  ),
  pagina AS (
    SELECT c.*, row_number() OVER (ORDER BY c.progreso DESC, c.id) AS rn
    FROM c
    WHERE NOT coalesce(p_elegibles, false) OR c.elegible
    ORDER BY c.progreso DESC, c.id
    LIMIT p_limit OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM c),
    'elegibles', (SELECT count(*) FROM c WHERE c.elegible),
    'colocacion', (SELECT coalesce(sum(c.monto_sugerido), 0) FROM c WHERE c.elegible),
    'score_promedio', (SELECT coalesce(floor(avg(c.score::float8) + 0.5)::integer, 0) FROM c WHERE c.elegible),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', pg.id, 'monto_solicitado', pg.monto_solicitado, 'monto_total_pagar', pg.monto_total_pagar,
               'num_cuotas', pg.num_cuotas, 'frecuencia', pg.frecuencia, 'tasa_interes', pg.tasa_interes,
               'modalidad', pg.modalidad, 'cliente_id', pg.cliente_id, 'ruta_id', pg.ruta_id, 'caja_id', pg.caja_id,
               'cobrador_id', pg.cobrador_id,
               'cliente', jsonb_build_object('id', pg.cliente_id, 'nombre_completo', pg.nombre_completo, 'telefono', pg.telefono),
               'pagadas', pg.pagadas, 'total', pg.total, 'progreso', pg.progreso, 'pendientes', pg.total - pg.pagadas,
               'saldoRestante', pg.saldo, 'maxAtraso', pg.max_atraso, 'score', pg.score,
               'elegible', pg.elegible, 'montoSugerido', pg.monto_sugerido
             ) ORDER BY pg.rn)
      FROM pagina pg), '[]'::jsonb)
  )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.pagos_listado(p_filtros jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
AS $function$
DECLARE
  v_emp uuid := public.get_user_empresa_id();
  v_f jsonb := coalesce(p_filtros, '{}'::jsonb);
  v_q text := lower(nullif(v_f->>'search', ''));
  v_metodos text[];
  v_cajas text[];
  v_rutas text[];
  v_tz constant text := 'America/Mexico_City';
  v_desde_raw text := nullif(v_f->>'desde', '');
  v_hasta_raw text := nullif(v_f->>'hasta', '');
  v_desde timestamptz;
  v_hasta timestamptz;
  v_dir text := CASE WHEN v_f->>'sort_dir' = 'desc' THEN 'DESC' ELSE 'ASC' END;
  v_order text;
  v_sql text;
  v_result jsonb;
BEGIN
  IF v_emp IS NULL THEN
    RETURN jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  END IF;
  IF v_desde_raw IS NOT NULL THEN
    v_desde := (CASE WHEN v_desde_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN v_desde_raw::date
                     ELSE (v_desde_raw::timestamptz AT TIME ZONE v_tz)::date END)::timestamp AT TIME ZONE v_tz;
  END IF;
  IF v_hasta_raw IS NOT NULL THEN
    v_hasta := ((CASE WHEN v_hasta_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN v_hasta_raw::date
                      ELSE (v_hasta_raw::timestamptz AT TIME ZONE v_tz)::date END) + 1)::timestamp AT TIME ZONE v_tz;
  END IF;
  SELECT nullif(array_agg(x), '{}') INTO v_metodos FROM jsonb_array_elements_text(coalesce(v_f->'metodos', '[]'::jsonb)) x;
  SELECT nullif(array_agg(x), '{}') INTO v_cajas FROM jsonb_array_elements_text(coalesce(v_f->'cajas', '[]'::jsonb)) x;
  SELECT nullif(array_agg(x), '{}') INTO v_rutas FROM jsonb_array_elements_text(coalesce(v_f->'rutas', '[]'::jsonb)) x;

  v_order := CASE v_f->>'sort_key'
    WHEN 'fecha' THEN 'created_at ' || v_dir || CASE WHEN v_dir = 'ASC' THEN ' NULLS FIRST' ELSE ' NULLS LAST' END
    WHEN 'cliente' THEN 'cliente ' || v_dir
    WHEN 'shortId' THEN 'short_id ' || v_dir
    WHEN 'montoRecibido' THEN 'monto_recibido ' || v_dir
    WHEN 'aplicadoMora' THEN 'aplicado_mora ' || v_dir
    WHEN 'aplicadoInteres' THEN 'aplicado_interes ' || v_dir
    WHEN 'aplicadoCapital' THEN 'aplicado_capital ' || v_dir
    WHEN 'metodo' THEN 'metodo ' || v_dir
    WHEN 'caja' THEN 'caja ' || v_dir
    WHEN 'ruta' THEN 'ruta ' || v_dir
    ELSE NULL
  END;
  v_order := coalesce(v_order || ', ', '') || 'created_at DESC, id';

  v_sql := $q$
    WITH base AS (
      SELECT p.id, p.created_at, coalesce(p.anulado, false) AS anulado,
             coalesce(p.monto_recibido, 0) AS monto_recibido,
             coalesce(p.aplicado_mora, 0) AS aplicado_mora,
             coalesce(p.aplicado_interes, 0) AS aplicado_interes,
             coalesce(p.aplicado_capital, 0) AS aplicado_capital,
             coalesce(nullif(p.metodo_pago::text, ''), 'Efectivo') AS metodo,
             coalesce(nullif(cl.nombre_completo, ''), '—') AS cliente,
             coalesce(nullif(pr.id_prestamo, ''), 'PRE-' || left(coalesce(p.prestamo_id::text, ''), 8)) AS short_id,
             coalesce(nullif(cj.nombre, ''), '—') AS caja,
             coalesce(nullif(r.nombre, ''), '—') AS ruta
      FROM pagos p
      LEFT JOIN prestamos pr ON pr.id = p.prestamo_id
      LEFT JOIN clientes cl ON cl.id = pr.cliente_id
      LEFT JOIN rutas r ON r.id = pr.ruta_id
      LEFT JOIN cajas cj ON cj.id = p.caja_id
      WHERE p.empresa_id = $1
        AND (NOT $10::boolean OR (coalesce(p.aplicado_mora, 0) > 0 AND NOT coalesce(p.anulado, false)))
    ),
    filt AS (
      SELECT * FROM base
      WHERE ($2::text IS NULL OR strpos(lower(cliente), $2) > 0 OR strpos(lower(short_id), $2) > 0)
        AND ($3::text[] IS NULL OR metodo = ANY ($3))
        AND ($4::text[] IS NULL OR caja = ANY ($4))
        AND ($5::text[] IS NULL OR ruta = ANY ($5))
        AND (created_at IS NULL OR (($6::timestamptz IS NULL OR created_at >= $6) AND ($7::timestamptz IS NULL OR created_at < $7)))
    ),
    tot AS (
      SELECT count(*) AS total,
             count(*) FILTER (WHERE NOT anulado) AS total_validos,
             count(*) FILTER (WHERE anulado) AS total_anulados,
             coalesce(sum(monto_recibido) FILTER (WHERE NOT anulado), 0) AS sum_monto,
             coalesce(sum(aplicado_mora) FILTER (WHERE NOT anulado), 0) AS sum_mora,
             coalesce(sum(aplicado_interes) FILTER (WHERE NOT anulado), 0) AS sum_interes,
             coalesce(sum(aplicado_capital) FILTER (WHERE NOT anulado), 0) AS sum_capital
      FROM filt
    ),
    pagina AS (
      SELECT filt.*, row_number() OVER (ORDER BY $q$ || v_order || $q$) AS rn
      FROM filt ORDER BY $q$ || v_order || $q$ LIMIT $8 OFFSET $9
    ),
    filas AS (
      SELECT pg.rn, pg.id, p.prestamo_id, pg.created_at, p.anulado, p.cuota_id, p.caja_id, p.cobrador_id,
             to_jsonb(p.fecha_pago) #>> '{}' AS fecha_pago,
             pg.monto_recibido, pg.aplicado_mora, pg.aplicado_interes, pg.aplicado_capital,
             pg.metodo, pg.cliente, nullif(cl.telefono, '') AS cliente_telefono, pg.short_id, pg.caja, pg.ruta,
             coalesce(pr.num_cuotas, 0) AS num_cuotas
      FROM pagina pg
      JOIN pagos p ON p.id = pg.id
      LEFT JOIN prestamos pr ON pr.id = p.prestamo_id
      LEFT JOIN clientes cl ON cl.id = pr.cliente_id
    )
    SELECT jsonb_build_object(
      'total', tot.total,
      'total_validos', tot.total_validos,
      'total_anulados', tot.total_anulados,
      'sum_monto', tot.sum_monto,
      'sum_mora', tot.sum_mora,
      'sum_interes', tot.sum_interes,
      'sum_capital', tot.sum_capital,
      'empresa', (SELECT jsonb_build_object('nombre', e.nombre, 'telefono', e.telefono, 'direccion', e.direccion, 'logo_url', e.logo_url)
                  FROM empresas e WHERE e.id = $1),
      'rows', coalesce((SELECT jsonb_agg(to_jsonb(filas) - 'rn' ORDER BY filas.rn) FROM filas), '[]'::jsonb)
    )
    FROM tot
  $q$;

  EXECUTE v_sql INTO v_result
    USING v_emp, v_q, v_metodos, v_cajas, v_rutas, v_desde, v_hasta, p_limit, greatest(coalesce(p_offset, 0), 0),
          coalesce((v_f->>'con_mora')::boolean, false);
  RETURN v_result;
END;
$function$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.estados_cuenta_listado(text,integer,integer,boolean)', 'public.renovacion_candidatos(integer,integer,boolean)',
                           'public.pagos_listado(jsonb,integer,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- El aviso llevaba el título y el texto en el orden equivocado.
CREATE OR REPLACE FUNCTION public.cobro_linea_revisar(p_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.cobros_linea;
BEGIN
  UPDATE cobros_linea SET revisar = left(p_motivo, 500)
   WHERE id = p_id AND revisar IS DISTINCT FROM left(p_motivo, 500) RETURNING * INTO c;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.notif_emit_admins(c.empresa_id, 'Revisa un pago en línea', c.concepto || ': ' || c.revisar,
                                   'error', '/prestamos/' || c.prestamo_id);
END $$;
