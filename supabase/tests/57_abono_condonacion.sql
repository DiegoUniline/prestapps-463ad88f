-- Cobro de más (adelantar, menos cuotas, cuota más baja) y condonación con permiso, tope o autorización.
BEGIN;
SET LOCAL TimeZone = 'America/Mexico_City';  -- de noche la fecha de México y la UTC son distintas
SELECT tests.as_postgres();
CREATE FUNCTION pg_temp.p(n text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000057' || n)::uuid $$;
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, ruta_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado, tipo_mora, valor_mora)
SELECT pg_temp.p(v.n), 'PRE-57' || v.n, tests.id('emp_a'), tests.id('cli_a'), tests.id('caja_a1'), tests.id('ruta_a'), tests.id('cob_a'), tests.id('admin_a'), 10000, 13000, 'semanal', v.m::public.prestamo_modalidad, 10, 30, current_date - 35, 'Activo', 'fijo', v.mora
  FROM (VALUES ('01', 'fijo', 0), ('02', 'insolutos', 0), ('03', 'fijo', 10)) v(n, m, mora);
-- La cuota 5 vence hoy. En insolutos el interés baja con el capital.
INSERT INTO public.amortizacion (id, prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT gen_random_uuid(), p.id, p.empresa_id, k, current_date - 35 + 7 * k, 1000, i, 1000 + i, 1000, i, 0, 0, 1000 + i, 'Pendiente'
  FROM public.prestamos p, generate_series(1, 10) k, LATERAL (SELECT CASE WHEN p.modalidad = 'insolutos' THEN 50 * (11 - k) ELSE 300 END AS i) z WHERE p.id_prestamo LIKE 'PRE-57%';
INSERT INTO public.pagos (prestamo_id, empresa_id, caja_id, cobrador_id, ruta_id, registrado_por, monto_recibido, metodo_pago, fecha_pago, created_at, anulado)
SELECT p.id, p.empresa_id, p.caja_id, p.cobrador_id, p.ruta_id, tests.id('cob_a'), a.capital_interes, 'Efectivo', a.fecha_vencimiento, a.fecha_vencimiento + interval '12 hours', false
  FROM public.prestamos p JOIN public.amortizacion a ON a.prestamo_id = p.id WHERE p.id_prestamo IN ('PRE-5701', 'PRE-5702') AND a.num_cuota <= 4;
SELECT public.rebuild_amortizacion(p.id) FROM public.prestamos p WHERE p.id_prestamo LIKE 'PRE-57%';

-- Dentro de la prueba todo ocurre en la misma transacción: se marca el orden real de los pagos.
CREATE FUNCTION pg_temp.sello(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE public.pagos SET created_at = clock_timestamp() WHERE id = p_id $$;
CREATE FUNCTION pg_temp.cobrar(n text, p_monto numeric, p_op jsonb, p_id uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  r := public.ejecutar_operacion(p_id, 'pago', jsonb_build_object('p_prestamo_id', pg_temp.p(n), 'p_caja_id', tests.id('caja_a1'), 'p_monto', p_monto, 'p_metodo', 'Efectivo',
    'p_fecha_pago', (now() AT TIME ZONE 'America/Mexico_City')::date, 'p_descuentos', p_op));
  PERFORM pg_temp.sello((r->>'pago_id')::uuid);
  RETURN r;
END $$;
-- "pendientes | cuota siguiente | saldo | interés pendiente"
CREATE FUNCTION pg_temp.como(n text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FILTER (WHERE saldo_total > 0) || '|' || trim_scale((array_agg(saldo_total ORDER BY num_cuota) FILTER (WHERE saldo_total > 0))[1]) || '|' || trim_scale(sum(saldo_total)) || '|' || trim_scale(sum(saldo_interes))
    FROM public.amortizacion WHERE prestamo_id = pg_temp.p(n) $$;
CREATE FUNCTION pg_temp.foto(n text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(concat_ws(',', num_cuota, trim_scale(capital), trim_scale(interes), trim_scale(capital_interes), trim_scale(capital_pagado), trim_scale(interes_pagado), trim_scale(mora_pagada), trim_scale(saldo_capital), trim_scale(saldo_interes), trim_scale(saldo_mora),
      trim_scale(saldo_total), status, fecha_pagada, trim_scale(descuento_mora), trim_scale(descuento_interes), trim_scale(capital_abonado), trim_scale(interes_ahorrado)), E'\n' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = pg_temp.p(n) $$;
CREATE FUNCTION pg_temp.ultimo(n text) RETURNS public.pagos LANGUAGE sql SECURITY DEFINER AS $$ SELECT g FROM public.pagos g WHERE prestamo_id = pg_temp.p(n) AND NOT anulado ORDER BY fecha_pago DESC, created_at DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.rehacer(n text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN PERFORM public.rebuild_amortizacion(pg_temp.p(n)); RETURN pg_temp.foto(n); END $$;
CREATE TEMP TABLE inicio AS SELECT n, pg_temp.foto(n) AS f FROM unnest(ARRAY['01', '02', '03']) n; GRANT SELECT ON inicio TO authenticated;

-- ── Vista previa ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((public.cobro_opciones(pg_temp.p('01'), 4300)->>'sobra')::numeric, 3000::numeric, 'de 4,300 sobran 3,000 después de la cuota de hoy');
SELECT tests.eq((SELECT string_agg(k || ':' || (j->>'cuotas') || ':' || trim_scale((j->>'cuota')::numeric) || ':' || trim_scale((j->>'saldo')::numeric) || ':' || trim_scale((j->>'ahorro')::numeric), ' ' ORDER BY k) FROM jsonb_each(public.cobro_opciones(pg_temp.p('01'), 4300)->'opciones') o(k, j)),
  'adelantar:3:1300:3500:0 menor_cuota:5:520:2600:900 menos_cuotas:2:1300:2600:900', 'las tres opciones del ejemplo');
SELECT tests.eq(public.cobro_opciones(pg_temp.p('01'), 1300)->'opciones', 'null'::jsonb, 'si no sobra, no pregunta');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws($$SELECT public.cobro_opciones(pg_temp.p('01'), 4300)$$, '42501', NULL, 'otra empresa no ve nada');

-- ── Menos cuotas ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((public.cobro_opciones(pg_temp.p('01'), 4300)->>'abono')::boolean, false, 'el cobrador no abona a capital si no le dieron permiso');
SELECT tests.throws($$SELECT pg_temp.cobrar('01', 4300, '{"excedente": "menos_cuotas"}')$$, '42501', '%abonar a capital%', 'y el servidor lo impide');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT pg_temp.cobrar('01', 4300, '{"excedente": "otra"}')$$, 'P0001', '%inválida%', 'opción desconocida');
SELECT tests.throws($$SELECT pg_temp.cobrar('01', 6301, '{"excedente": "menos_cuotas"}')$$, 'P0001', '%6,300.00 queda liquidado%', 'no recibe más de lo que liquida');
SELECT tests.lives($$SELECT pg_temp.cobrar('01', 4300, '{"excedente": "menos_cuotas"}', '00000000-0000-0000-0000-000000005701')$$, 'abona a capital con menos cuotas');
SELECT tests.eq((pg_temp.cobrar('01', 4300, '{"excedente": "menos_cuotas"}', '00000000-0000-0000-0000-000000005701')->>'repetida')::boolean, true, 'reenviarlo no lo duplica');
SELECT tests.eq(pg_temp.como('01'), '2|1300|2600|600', 'le quedan 2 cuotas de 1,300');
SELECT tests.eq((SELECT trim_scale((g).aplicado_capital) || '|' || trim_scale((g).aplicado_interes) || '|' || trim_scale((g).abono_capital) || '|' || trim_scale((g).interes_ahorrado) FROM (SELECT pg_temp.ultimo('01') AS g) x), '4000|300|3000|900', 'el pago dice cuánto fue abono y cuánto se dejó de ganar');
SELECT tests.as_postgres();
SELECT tests.eq((public._recibo_datos((pg_temp.ultimo('01')).id)->>'abono')::numeric::int || '|' || (public._recibo_datos((pg_temp.ultimo('01')).id)->>'ahorro')::numeric::int, '3000|900', 'el recibo lo trae');
SELECT tests.eq((SELECT trim_scale(sum(capital + capital_abonado)) || '|' || trim_scale(sum(interes + interes_ahorrado)) FROM public.amortizacion WHERE prestamo_id = pg_temp.p('01')), '10000|3000', 'lo pactado se conserva');
SELECT tests.eq((SELECT trim_scale(debia) || '|' || trim_scale(saldo) FROM public._credito_al(pg_temp.p('01'), current_date + 1)), '0|2600', 'la historia no lo marca como deuda');
CREATE TEMP TABLE f AS SELECT pg_temp.foto('01') AS antes;
SELECT tests.eq(pg_temp.rehacer('01'), (SELECT antes FROM f), 'recalcular el crédito no cambia nada');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws(format($$SELECT public.registrar_pago_completo(pg_temp.p('01'), NULL, %L, NULL, NULL, NULL, 100, 'Efectivo', current_date - 3, NULL, NULL, NULL, '{"excedente": "menos_cuotas"}')$$, tests.id('caja_a1')), 'P0001', '%último pago%', 'sin fecha anterior al último pago');
SELECT tests.lives(format($$SELECT public.editar_pago(%L, 3300, 'Efectivo', %L)$$, (pg_temp.ultimo('01')).id, tests.id('caja_a1')), 'se corrige el monto');
SELECT tests.eq(pg_temp.como('01'), '3|1300|3900|900', 'y el abono se recalcula');
SELECT tests.lives(format($$SELECT public.revertir_pago(%L, 'Error', %L)$$, (pg_temp.ultimo('01')).id, tests.id('admin_a')), 'se anula');
SELECT tests.eq(pg_temp.foto('01'), (SELECT f FROM inicio WHERE n = '01'), 'todo vuelve a como estaba');

-- ── Cuota más baja ──
SELECT tests.lives($$SELECT pg_temp.cobrar('01', 4300, '{"excedente": "menor_cuota"}')$$, 'abona a capital con cuota más baja');
SELECT tests.eq(pg_temp.como('01'), '5|520|2600|600', 'le quedan 5 cuotas de 520');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT string_agg(DISTINCT status, ',') FROM public.amortizacion WHERE prestamo_id = pg_temp.p('01') AND num_cuota > 5), 'Pendiente', 'siguen pendientes, no a medias');
DELETE FROM f; INSERT INTO f SELECT pg_temp.foto('01');
SELECT tests.eq(pg_temp.rehacer('01'), (SELECT antes FROM f), 'recalcular no cambia nada');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives($$SELECT pg_temp.cobrar('01', 1000, NULL)$$, 'después paga normal');
SELECT tests.eq(pg_temp.como('01'), '4|40|1600|360', 'y se adelantan las cuotas nuevas');
SELECT tests.throws($$SELECT pg_temp.cobrar('01', 1601, NULL)$$, 'P0001', '%mayor al saldo%', 'sin pasarse del saldo nuevo');

-- Un abono por todo el capital que falta liquida el crédito.
SELECT tests.as_postgres();
UPDATE public.pagos SET anulado = true WHERE prestamo_id = pg_temp.p('01') AND fecha_pago = (now() AT TIME ZONE 'America/Mexico_City')::date;
SELECT tests.eq(pg_temp.rehacer('01'), (SELECT f FROM inicio WHERE n = '01'), 'sin esos pagos regresa a lo pactado');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((pg_temp.cobrar('01', 6300, '{"excedente": "menor_cuota"}')->>'liquidado')::boolean, true, 'abonar todo el capital lo liquida');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = pg_temp.p('01')), 'Liquidado', 'y queda liquidado');
SELECT tests.as_user(tests.id('admin_a'));

-- ── Saldos insolutos: el interés se recalcula sobre el capital que queda ──
SELECT tests.eq((SELECT string_agg(k || ':' || (j->>'cuotas') || ':' || trim_scale((j->>'saldo')::numeric) || ':' || trim_scale((j->>'ahorro')::numeric), ' ' ORDER BY k) FROM jsonb_each(public.cobro_opciones(pg_temp.p('02'), 4300)->'opciones') o(k, j)),
  'adelantar:3:2750:0 menor_cuota:5:2300:450 menos_cuotas:2:2150:600', 'insolutos: menos cuotas ahorra más');
SELECT tests.lives($$SELECT pg_temp.cobrar('02', 4300, '{"excedente": "menos_cuotas"}')$$, 'abona en insolutos');
SELECT tests.eq(pg_temp.como('02'), '2|1100|2150|150', 'quedan 1,100 y 1,050');
SELECT tests.as_postgres();
DELETE FROM f; INSERT INTO f SELECT pg_temp.foto('02');
SELECT tests.eq(pg_temp.rehacer('02'), (SELECT antes FROM f), 'insolutos: recalcular no cambia nada');

-- ── Condonar: crédito 3, sin pagos, 10 diarios de recargo ──
SELECT tests.eq((SELECT trim_scale(sum(saldo_mora)) FROM public.amortizacion WHERE prestamo_id = pg_temp.p('03')), 700::numeric, 'debe 700 de recargos');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT pg_temp.cobrar('03', 1000, '{"mora": 100, "motivo": "Hospital"}')$$, '42501', '%autorización para condonar $100.00%', 'el cobrador no condona por su cuenta');
SELECT tests.throws(format($$SELECT public.liquidar_prestamo(pg_temp.p('03'), %L, 'solo_capital', p_nota => 'x')$$, tests.id('caja_a1')), '42501', '%autorización%', 'tampoco al liquidar');
SELECT tests.throws(format($$SELECT public.registrar_pago_completo(pg_temp.p('03'), NULL, %L, NULL, NULL, NULL, 300, 'Efectivo', current_date, NULL, NULL, NULL, (SELECT jsonb_build_array(jsonb_build_object('cuota_id', id, 'monto', 5)) FROM public.amortizacion WHERE prestamo_id = pg_temp.p('03') AND num_cuota = 1))$$, tests.id('caja_a1')), '42501', '%autorización%', 'ni con la app anterior');
-- Tope
SELECT tests.as_postgres();
INSERT INTO public.empresa_config (empresa_id, condonacion_tope) SELECT tests.id('emp_a'), 50 WHERE NOT EXISTS (SELECT 1 FROM public.empresa_config WHERE empresa_id = tests.id('emp_a'));
UPDATE public.empresa_config SET condonacion_tope = 50 WHERE empresa_id = tests.id('emp_a');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT pg_temp.cobrar('03', 100, '{"mora": 30}')$$, 'P0001', '%motivo%', 'siempre pide motivo');
SELECT tests.lives($$SELECT pg_temp.cobrar('03', 100, '{"mora": 30, "motivo": "Lluvia"}')$$, 'hasta su tope sí puede');
SELECT tests.eq((public.cobro_opciones(pg_temp.p('03'), 0)->>'tope')::numeric, 20::numeric, 'le quedan 20 para hoy en ese crédito');
SELECT tests.throws($$SELECT pg_temp.cobrar('03', 100, '{"mora": 30, "motivo": "Lluvia"}')$$, '42501', NULL, 'no lo brinca con varios cobros');
-- Solicitud
SELECT tests.throws($$SELECT public.condonacion_solicitar(pg_temp.p('03'), 9000, 0, 'x')$$, 'P0001', '%más de lo que debe%', 'no se pide más de lo que debe');
SELECT tests.lives($$SELECT public.condonacion_solicitar(pg_temp.p('03'), 300, 100, 'Perdió el trabajo')$$, 'pide autorización');
SELECT tests.lives($$SELECT public.condonacion_solicitar(pg_temp.p('03'), 400, 100, 'Perdió el trabajo')$$, 'y la corrige sin duplicarla');
SELECT tests.eq(public.cobro_opciones(pg_temp.p('03'), 0)->'solicitud'->>'estado', 'pendiente', 've que está pendiente');
SELECT tests.eq(public.condonaciones_pendientes(), '[]'::jsonb, 'el cobrador no ve la lista para autorizar');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.condonacion_solicitudes), 1::bigint, 'una sola solicitud');
SELECT tests.ok(EXISTS (SELECT 1 FROM public.notificaciones WHERE user_id = tests.id('admin_a') AND mensaje LIKE '%$400.00 de recargos y $100.00 de interés%Perdió el trabajo'), 'le avisa al administrador');
CREATE TEMP TABLE s AS SELECT id FROM public.condonacion_solicitudes; GRANT SELECT ON s TO authenticated;
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.condonacion_resolver((SELECT id FROM s), true)$$, '42501', NULL, 'el cobrador no se autoriza solo');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws($$SELECT public.condonacion_resolver((SELECT id FROM s), true)$$, '42501', NULL, 'otra empresa tampoco');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(jsonb_array_length(public.condonaciones_pendientes(pg_temp.p('03'))), 1, 'el administrador la ve');
SELECT tests.lives($$SELECT public.condonacion_resolver((SELECT id FROM s), true)$$, 'y la autoriza');
SELECT tests.throws($$SELECT public.condonacion_resolver((SELECT id FROM s), false)$$, 'P0001', '%ya fue aprobada%', 'una sola vez');
CREATE TEMP TABLE a3 AS SELECT pg_temp.foto('03') AS f; GRANT SELECT ON a3 TO authenticated;
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT pg_temp.cobrar('03', 500, '{"mora": 400, "interes": 150, "motivo": "Perdió el trabajo"}')$$, '42501', NULL, 'no pasa de lo autorizado');
SELECT tests.lives($$SELECT pg_temp.cobrar('03', 500, '{"mora": 400, "interes": 100, "motivo": "Perdió el trabajo"}')$$, 'condona lo autorizado');
SELECT tests.eq((SELECT (g).motivo_condonacion || '|' || ((g).condonacion_solicitud_id = (SELECT id FROM s)) || '|' || (g).monto_recibido FROM (SELECT pg_temp.ultimo('03') AS g) x), 'Perdió el trabajo|true|500.00', 'queda el motivo y quién autorizó');
SELECT tests.throws($$SELECT pg_temp.cobrar('03', 500, '{"mora": 100, "motivo": "Otra"}')$$, '42501', NULL, 'la autorización sirve para un cobro');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT trim_scale(sum(descuento_mora)) || '|' || trim_scale(sum(descuento_interes)) FROM public.amortizacion WHERE prestamo_id = pg_temp.p('03')), '430|100', 'condonado por concepto');
DELETE FROM f; INSERT INTO f SELECT pg_temp.foto('03');
SELECT tests.eq(pg_temp.rehacer('03'), (SELECT antes FROM f), 'recalcular conserva lo condonado');
SELECT tests.eq((public._recibo_datos((pg_temp.ultimo('03')).id)->>'descuento')::numeric, 500::numeric, 'el recibo dice lo condonado');
-- Reporte
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT string_agg(concat_ws(':', trim_scale((r->>'total')::numeric), r->>'motivo', (r->>'autorizo') IS NOT NULL), ' ' ORDER BY (r->>'total')::numeric) FROM jsonb_array_elements(public.condonaciones_reporte(current_date - 1, current_date + 1)) r WHERE (r->>'total')::numeric > 0),
  '30:Lluvia:f 500:Perdió el trabajo:t', 'el reporte trae motivo y autorización');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(public.condonaciones_reporte(current_date - 1, current_date + 1), '[]'::jsonb, 'otra empresa no lo ve');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.revertir_pago(%L, 'Error', %L)$$, (pg_temp.ultimo('03')).id, tests.id('admin_a')), 'se anula el cobro con condonación');
SELECT tests.eq(pg_temp.foto('03'), (SELECT f FROM a3), 'lo condonado se vuelve a deber');

-- ── Condonar y abonar a capital en el mismo cobro; la empresa puede apagar los abonos ──
SELECT tests.eq((public.cobro_opciones(pg_temp.p('03'), 8000, NULL, 570)->>'debe')::numeric, 6500::numeric, 'vista previa con los recargos condonados');
SELECT tests.lives($$SELECT pg_temp.cobrar('03', 8000, '{"excedente": "menor_cuota", "mora": 570, "motivo": "Acuerdo"}')$$, 'condona y abona a la vez');
SELECT tests.eq(pg_temp.como('03'), '5|910|4550|1050', 'baja la cuota');
SELECT tests.as_postgres();
DELETE FROM f; INSERT INTO f SELECT pg_temp.foto('03');
SELECT tests.eq(pg_temp.rehacer('03'), (SELECT antes FROM f), 'recalcular no cambia nada');
UPDATE public.empresa_config SET permite_abono_capital = false WHERE empresa_id = tests.id('emp_a');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT pg_temp.cobrar('03', 2000, '{"excedente": "menor_cuota"}')$$, '42501', '%abonar a capital%', 'si la empresa no los permite, nadie abona a capital');
-- Liquidar condonando pide motivo y respeta lo condonado antes.
SELECT tests.throws(format($$SELECT public.liquidar_prestamo(pg_temp.p('03'), %L, 'solo_capital')$$, tests.id('caja_a1')), 'P0001', '%motivo%', 'liquidar condonando pide motivo');
SELECT tests.eq((public.liquidar_prestamo(pg_temp.p('03'), tests.id('caja_a1'), 'solo_capital', p_nota => 'Cliente antiguo')->>'monto')::numeric, 3500::numeric, 'liquida con el capital que queda');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT notas FROM public.prestamos WHERE id = pg_temp.p('03')), 'Liquidación solo capital (condonado: $1,050.00) · Motivo: Cliente antiguo', 'la nota dice el motivo');
SELECT tests.throws($$SET LOCAL ROLE authenticated; SELECT public._cobro_con_opciones(NULL, NULL, NULL, NULL, NULL, 1, NULL, NULL, NULL, NULL, '{}')$$, '42501', NULL, 'las funciones internas no se llaman desde fuera');
ROLLBACK;
