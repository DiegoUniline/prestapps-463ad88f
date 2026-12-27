-- Un cobro o una visita para varios créditos del mismo cliente.
BEGIN;
SELECT tests.as_postgres();
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo) VALUES ('00000000-0000-0000-0000-0000000000c9', tests.id('emp_a'), 'CLI-0099', 'Otro');
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, ruta_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado)
SELECT v.id, v.folio, tests.id('emp_a'), v.cli, tests.id('caja_a1'), v.ruta, v.cob, tests.id('admin_a'), 500, 600, 'semanal', 'fijo', 2, 20, '2026-09-01', 'Activo'
  FROM (VALUES ('00000000-0000-0000-0000-0000000000e2'::uuid, 'PRE-0012', tests.id('cli_a'), tests.id('ruta_a'), tests.id('cob_a')),
               ('00000000-0000-0000-0000-0000000000e3', 'PRE-0013', tests.id('cli_a'), NULL, tests.id('admin_a')),
               ('00000000-0000-0000-0000-0000000000e4', 'PRE-0014', '00000000-0000-0000-0000-0000000000c9', tests.id('ruta_a'), tests.id('cob_a'))) v(id, folio, cli, ruta, cob);
INSERT INTO public.amortizacion (id, prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT gen_random_uuid(), p.id, p.empresa_id, k, current_date - 10 + 7 * k, 250, 50, 300, 250, 50, 0, 0, 300, 'Pendiente' FROM public.prestamos p, generate_series(1, 2) k WHERE p.id_prestamo IN ('PRE-0012', 'PRE-0013', 'PRE-0014');
INSERT INTO public.whatsapp_config (empresa_id, activo, enviar_recibo_pago) VALUES (tests.id('emp_a'), true, true);
CREATE FUNCTION pg_temp.cobro(p_id text, p_total numeric, p_partes text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.ejecutar_operacion(p_id::uuid, 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_caja_id', tests.id('caja_a1'), 'p_monto', p_total, 'p_metodo', 'Efectivo',
    'p_fecha_pago', (now() AT TIME ZONE 'America/Mexico_City')::date, 'p_hecha_en', now(), 'p_partes',
    (SELECT jsonb_agg(jsonb_build_object('p_prestamo_id', CASE split_part(x, ':', 1) WHEN 'a' THEN tests.id('pre_a') ELSE ('00000000-0000-0000-0000-0000000000' || split_part(x, ':', 1))::uuid END,
       'p_monto', split_part(x, ':', 2)::numeric)) FROM unnest(string_to_array(p_partes, ',')) x))) $$;
CREATE FUNCTION pg_temp.saldo(p uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$ SELECT sum(saldo_total) FROM public.amortizacion WHERE prestamo_id = p $$;
CREATE FUNCTION pg_temp.caja() RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$ SELECT sum(monto_recibido) FROM public.pagos WHERE caja_id = tests.id('caja_a1') AND NOT coalesce(anulado, false) $$;
SELECT public.rebuild_amortizacion(tests.id('pre_a'));
CREATE TEMP TABLE antes AS SELECT pg_temp.caja() AS caja, pg_temp.saldo(tests.id('pre_a')) AS a; GRANT SELECT ON antes TO authenticated;

SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(jsonb_array_length(public.cliente_creditos(tests.id('cli_a'))->'creditos'), 2, 'el cobrador ve sus dos créditos del cliente');
SELECT tests.eq((public.cliente_creditos(tests.id('cli_a'))->>'otros')::int, 1, 'y sabe que tiene otro que no le toca');
SELECT tests.eq((public.cliente_creditos(tests.id('cli_b'))->>'otros')::int, 0, 'de otra empresa no sabe nada');
SELECT tests.throws($$SELECT pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 500, 'a:320,e2:100')$$, 'P0001', '%no suman%', 'las partes deben sumar lo recibido');
SELECT tests.throws($$SELECT pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 420, 'a:320,e4:100')$$, 'P0001', '%mismo cliente%', 'solo créditos del mismo cliente');
SELECT tests.throws($$SELECT pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 420, 'a:320,a:100')$$, 'P0001', '%no es válido%', 'sin créditos repetidos');
SELECT tests.throws($$SELECT pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 420, 'a:320,e3:100')$$, '42501', NULL, 'no cobra créditos de otro cobrador');
SELECT tests.throws($$SELECT pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 1020, 'a:320,e2:700')$$, 'P0001', '%mayor al saldo%', 'si uno falla');
SELECT tests.eq(pg_temp.saldo(tests.id('pre_a')), (SELECT a FROM antes), 'no se guarda ninguno');
SELECT tests.lives($$SELECT pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 420, 'a:320,e2:100')$$, 'cobra dos créditos juntos');
SELECT tests.eq((pg_temp.cobro('00000000-0000-0000-0000-00000000f001', 420, 'a:320,e2:100')->>'repetida')::boolean, true, 'reenviarlo no lo duplica');
SELECT tests.eq(pg_temp.caja() - (SELECT caja FROM antes), 420::numeric, 'la caja sube exactamente lo recibido');
SELECT tests.eq(pg_temp.saldo('00000000-0000-0000-0000-0000000000e2'), 500::numeric, 'cada crédito baja lo suyo');
SELECT tests.eq((SELECT count(DISTINCT x->>'grupo') || '|' || count(*) FROM jsonb_array_elements(public.mi_jornada()->'cobros') x WHERE x->>'grupo' IS NOT NULL), '1|2', 'mi caja sabe que fue un solo cobro');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE tipo = 'recibo'), 1::bigint, 'un solo comprobante por WhatsApp');
SELECT tests.ok((SELECT mensaje LIKE '%420.00%PRE-0001: $320.00%PRE-0012: $100.00, saldo $500.00%' AND jsonb_array_length(datos->'recibo'->'creditos') = 2 AND (datos->'recibo'->>'monto')::numeric = 420 FROM public.whatsapp_cola WHERE tipo = 'recibo'), 'con el total y lo de cada crédito');
SET CONSTRAINTS ALL DEFERRED;

-- ── Visita y promesa a todos ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.lives(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-00000000f002', 'visita', jsonb_build_object('p_prestamo_id', %L, 'p_resultado', 'promesa_pago', 'p_fecha_promesa', current_date + 2,
  'p_hecha_en', now() - interval '3 hours', 'p_partes', jsonb_build_array(jsonb_build_object('p_prestamo_id', %L, 'p_monto_promesa', 200), jsonb_build_object('p_prestamo_id', '00000000-0000-0000-0000-0000000000e2', 'p_monto_promesa', 150))))$$, tests.id('pre_a'), tests.id('pre_a')), 'una visita para los dos créditos');
SELECT tests.eq((SELECT count(*) || '|' || sum(monto_prometido) FROM public.promesas_pago WHERE fecha_prometida = current_date + 2), '2|350.00', 'una promesa por crédito');
SELECT tests.eq((SELECT count(*) FROM public.crm_gestiones WHERE resultado = 'promesa_pago' AND created_at = now() - interval '3 hours'), 2::bigint, 'con la hora en que se hizo');

-- ── Supervisión cuenta clientes ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT (e->>'visitas') || '|' || (e->>'atendidos') FROM jsonb_array_elements(public.supervision_hoy()->'equipo') e WHERE e->>'id' = tests.id('cob_a')::text), '2|1', 'dos créditos del mismo cliente son una visita');

-- ── Anular ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.revertir_cobro('00000000-0000-0000-0000-00000000f001', 'x')$$, '42501', NULL, 'el cobrador no anula');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws($$SELECT public.revertir_cobro('00000000-0000-0000-0000-00000000f001', 'x')$$, 'P0001', '%no existe%', 'otra empresa tampoco');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT public.revertir_cobro('00000000-0000-0000-0000-00000000f001', ' ')$$, 'P0001', '%motivo%', 'pide motivo');
SELECT tests.eq(public.revertir_cobro('00000000-0000-0000-0000-00000000f001', 'Error'), 2, 'anula el cobro completo');
SELECT tests.eq(pg_temp.saldo(tests.id('pre_a')) || '|' || pg_temp.saldo('00000000-0000-0000-0000-0000000000e2'), (SELECT a FROM antes) || '|600', 'y los saldos regresan');
SELECT tests.throws($$SELECT public.revertir_cobro('00000000-0000-0000-0000-00000000f001', 'Error')$$, 'P0001', '%ya está anulado%', 'solo una vez');
-- ── Jurídico: se cobra al abrir al cliente, pero no sale en la ruta ──
SELECT tests.as_postgres();
UPDATE public.prestamos SET estado = 'Juridico' WHERE id = '00000000-0000-0000-0000-0000000000e4';
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.ruta_hoy(tests.id('cob_a'))) x WHERE x->>'folio' = 'PRE-0014'), 0::bigint, 'un crédito en jurídico no sale en la ruta');
SELECT tests.eq((public.cliente_creditos('00000000-0000-0000-0000-0000000000c9')->'creditos'->0->>'juridico')::boolean, true, 'al abrir al cliente sale marcado');
SELECT tests.lives($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-00000000f0e4', 'pago', jsonb_build_object('p_prestamo_id', '00000000-0000-0000-0000-0000000000e4', 'p_caja_id', tests.id('caja_a1'), 'p_monto', 100, 'p_metodo', 'Efectivo', 'p_fecha_pago', (now() AT TIME ZONE 'America/Mexico_City')::date, 'p_hecha_en', now()))$$, 'se le puede cobrar');
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = '00000000-0000-0000-0000-0000000000e4') || pg_temp.saldo('00000000-0000-0000-0000-0000000000e4'), 'Juridico500.00', 'baja el saldo y sigue en jurídico');
ROLLBACK;
