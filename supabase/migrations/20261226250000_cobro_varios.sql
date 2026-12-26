-- Un cobro (o una visita) para varios créditos del mismo cliente: se guarda todo o nada, con un solo comprobante.
-- Se puede aplicar más de una vez.

-- grupo_id = id de la operación que registró los abonos juntos.
ALTER TABLE public.pagos ADD COLUMN IF NOT EXISTS grupo_id uuid;
CREATE INDEX IF NOT EXISTS idx_pagos_grupo ON public.pagos (grupo_id) WHERE grupo_id IS NOT NULL;

-- ── Registro ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._operacion_partes(p_id uuid, p_tipo text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_partes jsonb := a->'p_partes';
  v_n integer;
  x record;
  r jsonb;
  v_ids jsonb := '[]'::jsonb;
BEGIN
  IF p_tipo NOT IN ('pago', 'visita') OR jsonb_typeof(v_partes) <> 'array' THEN RAISE EXCEPTION 'Tipo de operación inválido'; END IF;
  v_n := jsonb_array_length(v_partes);
  IF v_n NOT BETWEEN 1 AND 50 OR (SELECT count(DISTINCT e->>'p_prestamo_id') FROM jsonb_array_elements(v_partes) e) <> v_n THEN
    RAISE EXCEPTION 'El reparto entre créditos no es válido';
  END IF;
  IF (SELECT count(*) FROM prestamos p JOIN jsonb_array_elements(v_partes) e ON p.id = (e->>'p_prestamo_id')::uuid WHERE p.empresa_id = v_emp) <> v_n THEN
    RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(DISTINCT p.cliente_id) FROM prestamos p JOIN jsonb_array_elements(v_partes) e ON p.id = (e->>'p_prestamo_id')::uuid) <> 1 THEN
    RAISE EXCEPTION 'Los créditos deben ser del mismo cliente';
  END IF;
  IF p_tipo = 'pago' AND (SELECT round(coalesce(sum(round((e->>'p_monto')::numeric, 2)), 0), 2) FROM jsonb_array_elements(v_partes) e) IS DISTINCT FROM round((a->>'p_monto')::numeric, 2) THEN
    RAISE EXCEPTION 'Los abonos no suman lo que recibiste';
  END IF;

  -- Siempre en el mismo orden: dos cobros simultáneos al mismo cliente no se bloquean entre sí.
  FOR x IN SELECT e FROM jsonb_array_elements(v_partes) e ORDER BY e->>'p_prestamo_id' LOOP
    IF p_tipo = 'pago' THEN
      r := public.registrar_pago_completo(
        p_prestamo_id => (x.e->>'p_prestamo_id')::uuid, p_empresa_id => v_emp, p_caja_id => (a->>'p_caja_id')::uuid,
        p_cobrador_id => (x.e->>'p_cobrador_id')::uuid, p_ruta_id => (x.e->>'p_ruta_id')::uuid, p_registrado_por => auth.uid(),
        p_monto => (x.e->>'p_monto')::numeric, p_metodo => a->>'p_metodo', p_fecha_pago => (a->>'p_fecha_pago')::date,
        p_gps_lat => (a->>'p_gps_lat')::double precision, p_gps_lng => (a->>'p_gps_lng')::double precision);
      UPDATE pagos SET grupo_id = p_id WHERE id = (r->>'pago_id')::uuid;
      v_ids := v_ids || jsonb_build_array(r->'pago_id');
    ELSE
      r := public.registrar_visita(
        p_prestamo_id => (x.e->>'p_prestamo_id')::uuid, p_cliente_id => (a->>'p_cliente_id')::uuid, p_resultado => a->>'p_resultado',
        p_notas => a->>'p_notas', p_cuota_id => (x.e->>'p_cuota_id')::uuid, p_monto_promesa => (x.e->>'p_monto_promesa')::numeric,
        p_fecha_promesa => (a->>'p_fecha_promesa')::date, p_gps_lat => (a->>'p_gps_lat')::double precision, p_gps_lng => (a->>'p_gps_lng')::double precision,
        p_gps_precision => (a->>'p_gps_precision')::integer, p_foto => a->>'p_foto');
      v_ids := v_ids || jsonb_build_array(r->'gestion_id');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('grupo_id', p_id, 'ids', v_ids);
END $$;
REVOKE EXECUTE ON FUNCTION public._operacion_partes(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE
  d text := pg_get_functiondef('public.ejecutar_operacion(uuid,text,jsonb)'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%_operacion_partes%' THEN RETURN; END IF;
  n := replace(d, '  CASE p_tipo
    WHEN ''pago'' THEN', '  IF jsonb_typeof(a->''p_partes'') = ''array'' THEN
    v_res := public._operacion_partes(p_id, p_tipo, a);
  ELSE
  CASE p_tipo
    WHEN ''pago'' THEN');
  n := replace(n, '  END CASE;
', '  END CASE;
  END IF;
');
  n := replace(n, 'WHERE id = (v_res->>''gestion_id'')::uuid;',
    'WHERE id = (v_res->>''gestion_id'')::uuid OR id IN (SELECT i::uuid FROM jsonb_array_elements_text(v_res->''ids'') i);');
  IF n NOT LIKE '%_operacion_partes%' OR n NOT LIKE '%END IF;%PERFORM set_config(''app.hecha_en'', '''', true)%' OR n NOT LIKE '%v_res->''ids''%' THEN
    RAISE EXCEPTION 'ejecutar_operacion cambió: revisa la migración';
  END IF;
  EXECUTE n;
END $do$;

-- ── Anular el cobro completo ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revertir_cobro(p_grupo uuid, p_motivo text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_id uuid;
  n integer := 0;
BEGIN
  IF coalesce(btrim(p_motivo), '') = '' THEN RAISE EXCEPTION 'Indica el motivo'; END IF;
  FOR v_id IN SELECT id FROM pagos WHERE grupo_id = p_grupo AND empresa_id = v_emp AND NOT coalesce(anulado, false) ORDER BY prestamo_id LOOP
    PERFORM public.revertir_pago(v_id, p_motivo, auth.uid());
    n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'Este cobro no existe o ya está anulado'; END IF;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.revertir_cobro(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revertir_cobro(uuid, text) TO authenticated;

-- ── Créditos de un cliente para cobrarlos juntos ─────────────────
CREATE OR REPLACE FUNCTION public._creditos_de_otros(p_cliente uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT count(*)::int FROM prestamos p WHERE p.cliente_id = p_cliente AND p.empresa_id = public.get_user_empresa_id()
     AND p.estado::text IN ('Activo', 'Al día', 'Vencido') AND NOT public._prestamo_en_alcance(p.id)
     AND EXISTS (SELECT 1 FROM prestamos q WHERE q.cliente_id = p_cliente AND public._prestamo_en_alcance(q.id))
$$;
CREATE OR REPLACE FUNCTION public.cliente_creditos(p_cliente uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
  SELECT jsonb_build_object(
    'creditos', (SELECT coalesce(jsonb_agg(j), '[]'::jsonb) FROM prestamos p CROSS JOIN LATERAL jsonb_array_elements(public.ruta_hoy(NULL, p.id)) j
                  WHERE p.cliente_id = p_cliente AND p.empresa_id = public.get_user_empresa_id()),
    'otros', public._creditos_de_otros(p_cliente))
$$;
REVOKE EXECUTE ON FUNCTION public._creditos_de_otros(uuid), public.cliente_creditos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._creditos_de_otros(uuid), public.cliente_creditos(uuid) TO authenticated;

-- ── Un solo comprobante ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._recibo_grupo(p_grupo uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH x AS (SELECT pg.id, public._recibo_datos(pg.id) AS r,
                    (SELECT min(fecha_vencimiento) FROM amortizacion WHERE prestamo_id = pg.prestamo_id AND status IS DISTINCT FROM 'Pagada' AND saldo_total > 0.009) AS prox
               FROM pagos pg WHERE pg.grupo_id = p_grupo AND NOT coalesce(pg.anulado, false))
  SELECT (SELECT r FROM x ORDER BY prox NULLS LAST, id LIMIT 1) || jsonb_build_object(
    'folio', string_agg(r->>'folio', ', ' ORDER BY r->>'folio'),
    'monto', sum((r->>'monto')::numeric), 'mora', sum((r->>'mora')::numeric), 'interes', sum((r->>'interes')::numeric), 'capital', sum((r->>'capital')::numeric),
    'descuento', 0, 'cuotas_pagadas', sum((r->>'cuotas_pagadas')::int), 'num_cuotas', sum((r->>'num_cuotas')::int), 'saldo', sum((r->>'saldo')::numeric),
    'creditos', jsonb_agg(jsonb_build_object('folio', r->>'folio', 'monto', (r->>'monto')::numeric, 'saldo', (r->>'saldo')::numeric) ORDER BY r->>'folio'))
  FROM x HAVING count(*) > 0
$$;
REVOKE EXECUTE ON FUNCTION public._recibo_grupo(uuid) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE
  d text := pg_get_functiondef('public.trg_encolar_recibo()'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%_recibo_grupo%' THEN RETURN; END IF;
  n := replace(d, '  r := public._recibo_datos(NEW.id);
', '  r := public._recibo_datos(NEW.id);
  -- Abonos a varios créditos: el primero lleva el comprobante de todos.
  SELECT CASE WHEN g.primero = NEW.id THEN public._recibo_grupo(g.grupo_id) ELSE ''{}''::jsonb END INTO v_grupo
    FROM (SELECT y.grupo_id, (array_agg(z.id ORDER BY z.id))[1] AS primero FROM pagos y JOIN pagos z ON z.grupo_id = y.grupo_id AND NOT coalesce(z.anulado, false)
           WHERE y.id = NEW.id GROUP BY 1) g;
  IF v_grupo = ''{}''::jsonb THEN RETURN NULL; END IF;
  r := coalesce(v_grupo, r);
');
  n := replace(n, '  v_prox text;
', '  v_prox text;
  v_grupo jsonb;
');
  n := replace(n, '  INSERT INTO whatsapp_cola', '  IF jsonb_array_length(coalesce(r->''creditos'', ''[]''::jsonb)) > 1 THEN
    v_msg := v_msg || E''\n'' || (SELECT string_agg(format(E''\n%s: %s, saldo %s'', c->>''folio'', public._integ_fmt((c->>''monto'')::numeric), public._integ_fmt((c->>''saldo'')::numeric)), '''')
                                  FROM jsonb_array_elements(r->''creditos'') c);
  END IF;

  INSERT INTO whatsapp_cola');
  IF n NOT LIKE '%v_grupo jsonb;%' OR n NOT LIKE '%_recibo_grupo%' OR n NOT LIKE '%string_agg(format%' THEN RAISE EXCEPTION 'trg_encolar_recibo cambió: revisa la migración'; END IF;
  EXECUTE n;
END $do$;

-- ── Mi caja: qué abonos fueron un mismo cobro ────────────────────
DO $do$
DECLARE
  d text := pg_get_functiondef('public.mi_jornada()'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%grupo_id%' THEN RETURN; END IF;
  n := replace(d, '''monto'', x.monto_recibido,', '''monto'', x.monto_recibido, ''grupo'', x.grupo_id, ''folio'', p.id_prestamo,');
  IF n = d THEN RAISE EXCEPTION 'mi_jornada cambió: revisa la migración'; END IF;
  EXECUTE n;
END $do$;

-- ── Supervisión: una visita es un cliente, no un crédito ─────────
DO $do$
DECLARE
  d text := pg_get_functiondef('public.supervision_hoy()'::regprocedure);
  n text;
BEGIN
  IF d LIKE '%"clienteId"%' THEN RETURN; END IF;
  n := replace(d, 'AS x(id uuid,', 'AS x(id uuid, "clienteId" uuid,');
  n := replace(n, 'count(*) FILTER (WHERE toca) AS visitas, count(*) FILTER (WHERE "cobradoHoy" > 0 OR visita IS NOT NULL) AS atendidos',
                  'count(DISTINCT coalesce("clienteId", id)) FILTER (WHERE toca) AS visitas, count(DISTINCT coalesce("clienteId", id)) FILTER (WHERE "cobradoHoy" > 0 OR visita IS NOT NULL) AS atendidos');
  IF n NOT LIKE '%"clienteId" uuid%' OR n NOT LIKE '%count(DISTINCT%' THEN RAISE EXCEPTION 'supervision_hoy cambió: revisa la migración'; END IF;
  EXECUTE n;
END $do$;
