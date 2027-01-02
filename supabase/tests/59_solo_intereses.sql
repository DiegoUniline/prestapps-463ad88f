-- Préstamo de solo intereses: un interés por periodo sobre el capital que queda, abonos cuando se pueda y liquidación.
BEGIN;
SET LOCAL TimeZone = 'America/Mexico_City';
SELECT tests.as_postgres();
ALTER TABLE public.pagos ALTER COLUMN created_at SET DEFAULT clock_timestamp();  -- en una sola transacción now() no avanza
CREATE TEMP TABLE t (n text PRIMARY KEY, id uuid, f text); GRANT ALL ON t TO authenticated, service_role;
CREATE FUNCTION pg_temp.crear(n text, primero date, registro date, mas jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := (public.crear_prestamo(jsonb_build_object('cliente_id', tests.id('cli_a'), 'monto_solicitado', 10000, 'monto_total_pagar', 10000, 'tasa_interes', 5, 'num_cuotas', 2, 'frecuencia', 'mensual', 'modalidad', 'interes',
    'fecha_primer_pago', primero, 'fecha_registro', registro, 'caja_id', tests.id('caja_a1'), 'ruta_id', tests.id('ruta_a'), 'cobrador_id', tests.id('cob_a'), 'tipo_mora', 'fijo', 'valor_mora', 0) || mas, '[]')->>'prestamo_id')::uuid;
  INSERT INTO t (n, id) VALUES (n, v); RETURN v;
END $$;
CREATE FUNCTION pg_temp.i(x text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t WHERE n = x $$;
CREATE FUNCTION pg_temp.cobrar(x text, monto numeric, dia date DEFAULT current_date, op jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.registrar_pago_completo(pg_temp.i(x), tests.id('emp_a'), tests.id('caja_a1'), tests.id('cob_a'), tests.id('ruta_a'), NULL, monto, 'Efectivo', dia, NULL, NULL, NULL, op) $$;
CREATE FUNCTION pg_temp.foto(x text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(concat_ws('|', CASE WHEN es_capital THEN 'K' ELSE num_cuota::text END, trim_scale(interes), trim_scale(saldo_total), status), ' ' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = (SELECT id FROM t WHERE n = x) $$;
CREATE FUNCTION pg_temp.ultimo(x text) RETURNS public.pagos LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.pagos WHERE prestamo_id = (SELECT id FROM t WHERE n = x) AND NOT anulado ORDER BY fecha_pago DESC, created_at DESC, id DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.partes(x text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$ SELECT concat_ws('|', trim_scale(aplicado_mora), trim_scale(aplicado_interes), trim_scale(aplicado_capital), trim_scale(abono_capital), trim_scale(interes_ahorrado)) FROM pg_temp.ultimo(x) $$;
CREATE FUNCTION pg_temp.rehacer(x text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN PERFORM set_config('request.jwt.claims', '', true); PERFORM public.rebuild_amortizacion((SELECT id FROM t WHERE n = x)); RETURN pg_temp.foto(x); END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, service_role;
SELECT tests.as_user(tests.id('admin_a'));

-- ── Alta ──
SELECT tests.throws($$SELECT pg_temp.crear('x', NULL, current_date)$$, 'P0001', '%fecha del primer pago%', 'pide la fecha del primer pago');
SELECT tests.throws($$SELECT pg_temp.crear('x', current_date + 30, current_date, '{"tasa_interes": 0}')$$, 'P0001', '%tasa%', 'y la tasa');
SELECT tests.lives($$SELECT pg_temp.crear('a', (current_date + interval '1 month')::date, current_date)$$, 'se crea');
SELECT tests.eq(pg_temp.foto('a'), '1|500|500|Pendiente K|0|10000|Pendiente', 'un interés y el capital aparte');
SELECT tests.eq((SELECT concat_ws('|', num_cuotas, trim_scale(monto_total_pagar), estado) FROM public.prestamos WHERE id = pg_temp.i('a')), '2|10500|Activo', 'el préstamo lo resume');

-- ── Solo interés, interés y abono ──
SELECT tests.eq((SELECT concat_ws('|', o->>'tipo', (o->>'debe')::float8, (o->>'liquida')::float8, (o->'sigue'->>'interes')::numeric::float8) FROM public.cobro_opciones(pg_temp.i('a'), 2500) o), 'interes|500|10500|400', 'vista previa: abonar 2,000 baja el interés a 400');
SELECT tests.lives($$SELECT pg_temp.cobrar('a', 500)$$, 'paga solo el interés');
SELECT tests.eq(pg_temp.foto('a'), '1|500|0|Pagada 2|500|500|Pendiente K|0|10000|Pendiente', 'el capital sigue igual y aparece el siguiente');
SELECT tests.eq((public.cobro_opciones(pg_temp.i('a'), 0)->>'debe')::numeric, 0::numeric, 'el siguiente todavía no se debe');
SELECT tests.lives($$SELECT pg_temp.cobrar('a', 2000)$$, 'otro día abona a capital');
SELECT tests.eq(pg_temp.partes('a'), '0|0|2000|2000|0', 'todo va a capital');
SELECT tests.eq(pg_temp.foto('a'), '1|500|0|Pagada 2|400|400|Pendiente K|0|8000|Pendiente', 'el siguiente interés es sobre lo que queda');
SELECT tests.eq(public.actualizar_estados_prestamos(tests.id('emp_a')) IS NOT NULL AND (SELECT estado::text = 'Activo' FROM public.prestamos WHERE id = pg_temp.i('a')), true, 'tener los intereses al día no lo liquida');
UPDATE t SET f = pg_temp.foto('a') WHERE n = 'a';
SELECT tests.as_postgres();
SELECT tests.eq(pg_temp.rehacer('a'), (SELECT f FROM t WHERE n = 'a'), 'recalcular no cambia nada');
SELECT tests.eq((SELECT concat_ws('|', r->>'tipo', (r->>'capital_debe')::float8, (r->>'proxima_monto')::float8) FROM public._recibo_datos((pg_temp.ultimo('a')).id) r), 'interes|8000|400', 'el recibo dice cuánto capital debe');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT pg_temp.cobrar('a', 8001)$$, 'P0001', '%mayor al saldo pendiente%', 'no se cobra de más');
SELECT tests.lives($$SELECT public.revertir_pago((pg_temp.ultimo('a')).id, 'Error', tests.id('admin_a'))$$, 'se anula el abono');
SELECT tests.eq(pg_temp.foto('a'), '1|500|0|Pagada 2|500|500|Pendiente K|0|10000|Pendiente', 'y el capital regresa');
SELECT tests.lives($$SELECT public.editar_pago((pg_temp.ultimo('a')).id, 1500, 'Efectivo', tests.id('caja_a1'))$$, 'se corrige el monto de un pago');
SELECT tests.eq(pg_temp.foto('a'), '1|500|0|Pagada 2|450|450|Pendiente K|0|9000|Pendiente', 'y se reparte de nuevo');
SELECT tests.eq((pg_temp.cobrar('a', 9000)->>'liquidado')::boolean, true, 'pagar todo el capital lo liquida, sin cobrar el periodo que no empieza');
SELECT tests.eq(pg_temp.foto('a'), '1|500|0|Pagada K|0|0|Pagada', 'no quedan intereses pendientes');
SELECT tests.eq((SELECT concat_ws('|', estado, trim_scale(monto_total_pagar)) FROM public.prestamos WHERE id = pg_temp.i('a')), 'Liquidado|10500', 'queda liquidado');
SELECT tests.throws($$SELECT pg_temp.cobrar('a', 1)$$, 'P0001', '%ya está liquidado%', 'ya no acepta pagos');
SELECT tests.lives($$SELECT public.revertir_pago((pg_temp.ultimo('a')).id, 'Error', tests.id('admin_a'))$$, 'anular la liquidación lo reabre');
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = pg_temp.i('a')), 'Activo', 'activo otra vez');

-- ── Atrasado: se acumulan intereses, no interés sobre interés ──
SELECT tests.lives($$SELECT pg_temp.crear('b', (current_date - interval '2 months' - interval '5 days')::date, (current_date - interval '3 months' - interval '5 days')::date, '{"valor_mora": 10}')$$, 'uno con tres intereses vencidos');
SELECT tests.eq((SELECT string_agg(concat_ws('|', trim_scale(interes), status), ' ' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = pg_temp.i('b') AND NOT es_capital), '500|Vencida 500|Vencida 500|Vencida 500|Pendiente', 'cada uno de 500 y el que corre');
SELECT tests.eq((SELECT sum(saldo_mora) = 10 * sum(greatest(0, current_date - fecha_vencimiento)) AND bool_and(saldo_mora = 0) FILTER (WHERE es_capital) FROM public.amortizacion WHERE prestamo_id = pg_temp.i('b')), true, 'el recargo es por interés vencido, el capital no genera');
SELECT public.actualizar_estados_prestamos(tests.id('emp_a'));
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = pg_temp.i('b')), 'Vencido', 'aparece vencido');
UPDATE t SET f = pg_temp.foto('b') WHERE n = 'b';
SELECT tests.throws($$SELECT pg_temp.cobrar('b', 1000, current_date, '{"mora": 100}')$$, 'P0001', '%motivo%', 'condonar pide motivo');
-- Recargos condonados y los cuatro intereses con un abono de 1,000.
SELECT tests.lives($$SELECT pg_temp.cobrar('b', 3000, current_date, jsonb_build_object('motivo', 'Acuerdo', 'mora', (SELECT sum(saldo_mora) FROM public.amortizacion WHERE prestamo_id = pg_temp.i('b'))))$$, 'condona los recargos y abona');
SELECT tests.eq(pg_temp.partes('b'), '0|2000|1000|1000|0', 'cuatro intereses y mil a capital');
SELECT tests.eq(pg_temp.foto('b'), '1|500|0|Pagada 2|500|0|Pagada 3|500|0|Pagada 4|500|0|Pagada 5|450|450|Pendiente K|0|9000|Pendiente', 'el siguiente ya es sobre 9,000');
SELECT tests.as_postgres();
SELECT tests.eq(pg_temp.rehacer('b'), '1|500|0|Pagada 2|500|0|Pagada 3|500|0|Pagada 4|500|0|Pagada 5|450|450|Pendiente K|0|9000|Pendiente', 'recalcular conserva lo condonado');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives($$SELECT public.revertir_pago((pg_temp.ultimo('b')).id, 'Error', tests.id('admin_a'))$$, 'se anula');
SELECT tests.eq(pg_temp.foto('b'), (SELECT f FROM t WHERE n = 'b'), 'recargos e intereses se vuelven a deber');
-- Un pago con fecha de antes cambia los intereses que siguieron.
SELECT tests.lives($$SELECT pg_temp.cobrar('b', 5500, (SELECT fecha_vencimiento FROM public.amortizacion WHERE prestamo_id = pg_temp.i('b') AND num_cuota = 1))$$, 'un pago que no se había anotado');
SELECT tests.eq((SELECT string_agg(trim_scale(interes)::text, ' ' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = pg_temp.i('b') AND NOT es_capital), '500 250 250 250', 'los siguientes eran sobre 5,000');
SELECT tests.throws($$SELECT public.liquidar_prestamo(pg_temp.i('b'), tests.id('caja_a1'), 'solo_capital')$$, 'P0001', '%motivo%', 'liquidar condonando pide motivo');
SELECT tests.eq((public.liquidar_prestamo(pg_temp.i('b'), tests.id('caja_a1'), 'solo_capital', p_nota => 'Cliente antiguo')->>'monto')::numeric, 5000::numeric, 'liquida con el capital que queda');
SELECT tests.eq((SELECT concat_ws('|', p.estado, sum(a.saldo_total)::float8, sum(a.descuento_interes)::float8) FROM public.prestamos p JOIN public.amortizacion a ON a.prestamo_id = p.id WHERE p.id = pg_temp.i('b') GROUP BY p.estado), 'Liquidado|0|750', 'perdona tres intereses de 250');

-- ── Interés por días al liquidar ──
SELECT tests.lives($$SELECT pg_temp.crear('c', current_date + 20, current_date - 10, '{"interes_por_dias": true}')$$, 'uno que cobra por días');
SELECT tests.eq((SELECT concat_ws('|', (o->>'debe')::numeric::float8, (o->>'ahorro')::numeric::float8, (o->>'liquida')::numeric::float8) FROM public.cobro_opciones(pg_temp.i('c'), 0) o), '500|333.33|10166.67', 'a 10 de 30 días solo debe un tercio');
SELECT tests.throws($$SELECT pg_temp.cobrar('c', 10500)$$, 'P0001', '%10,166.67%', 'no cobra el periodo completo');
SELECT tests.eq((public.liquidar_prestamo(pg_temp.i('c'), tests.id('caja_a1'), 'completo')->>'monto')::numeric, 10166.67, 'liquidar cobra los días');
SELECT tests.eq(pg_temp.partes('c'), '0|166.67|10000|0|333.33', 'y anota lo que no se cobró');
SELECT tests.lives($$SELECT public.revertir_pago((pg_temp.ultimo('c')).id, 'Error', tests.id('admin_a'))$$, 'se anula');
SELECT tests.eq(pg_temp.foto('c'), '1|500|500|Pendiente K|0|10000|Pendiente', 'y se debe el periodo completo');
SELECT tests.eq((pg_temp.cobrar('c', 10166.67)->>'liquidado')::boolean, true, 'cobrar esa cantidad también lo liquida');

-- ── Fechas ──
SELECT tests.as_postgres();
SELECT tests.eq((SELECT string_agg(to_char(public._si_fecha(p, k, '2027-01-31'), 'MM-DD'), ' ' ORDER BY k) FROM (SELECT (jsonb_populate_record(NULL::public.prestamos, '{"frecuencia": "mensual", "fecha_primer_pago": "2027-01-31", "dias_ignorados": [0]}')).*) p, generate_series(1, 4) k),
  '02-01 03-01 03-31 04-30', 'el día 31 no se recorre y salta los domingos');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives($$SELECT pg_temp.crear('d', current_date + 7, current_date, '{"frecuencia": "semanal"}')$$, 'uno semanal');
SELECT tests.lives($$SELECT public.editar_prestamo(pg_temp.i('d'), jsonb_build_object('fecha_siguiente_pago', current_date + 9))$$, 'cambia el día de pago');
SELECT tests.lives($$SELECT pg_temp.cobrar('d', 500)$$, 'paga');
SELECT tests.eq((SELECT string_agg((fecha_vencimiento - current_date)::text, ' ' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = pg_temp.i('d')), '9 16 23', 'los siguientes salen del día nuevo');
SELECT tests.lives($$SELECT public.editar_prestamo(pg_temp.i('d'), '{"tasa_interes": 4}')$$, 'cambia la tasa');
SELECT tests.eq(pg_temp.foto('d'), '1|500|0|Pagada 2|400|400|Pendiente K|0|10000|Pendiente', 'aplica desde el periodo que no ha empezado');

-- ── La madrugada abre los periodos nuevos ──
SELECT tests.as_postgres();
UPDATE public.pagos SET fecha_pago = fecha_pago - 30 WHERE prestamo_id = pg_temp.i('d');
UPDATE public.amortizacion SET fecha_vencimiento = fecha_vencimiento - 30 WHERE prestamo_id = pg_temp.i('d');
UPDATE public.prestamos SET fecha_registro = fecha_registro - 30, fecha_primer_pago = fecha_primer_pago - 30, ancla_fecha = ancla_fecha - 30 WHERE id = pg_temp.i('d');
SELECT public.recalcular_mora_empresa(tests.id('emp_a'));
SELECT tests.eq((SELECT string_agg(concat_ws('|', CASE WHEN es_capital THEN 'K' ELSE trim_scale(interes)::text END, fecha_vencimiento - current_date, status), ' ' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = pg_temp.i('d')),
  '500|-21|Pagada 400|-14|Vencida 400|-7|Vencida 400|0|Pendiente K|7|Pendiente', 'debe dos, hoy le toca otro y el capital no se atrasa');
SELECT tests.eq((SELECT count(*) FROM public.historial_cambios WHERE registro_id = pg_temp.i('d') AND despues ? 'num_cuotas'), 0::bigint, 'eso no se anota como cambio de alguien');

-- ── Cliente, contrato y renovación ──
SELECT tests.eq(public._si_liquida(pg_temp.i('d')), 11200::numeric, 'lo que debe hoy');
SELECT tests.eq((public._cli_aplicar(tests.id('emp_a'), jsonb_build_array(jsonb_build_object('prestamo', pg_temp.i('d'), 'monto', 12000)), tests.id('caja_a1'), 'Transferencia', current_date)->>'sobra')::numeric, 800::numeric, 'si el cliente paga de más en línea, sobra lo justo');
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = pg_temp.i('d')), 'Liquidado', 'y queda liquidado');
SELECT tests.eq((SELECT (d->>'texto' LIKE '%interés del 5% mensual sobre el capital%$500.00%' AND d->>'pagare' LIKE '%a la vista%$10,000.00%' AND d->'cuotas' = '[]')::boolean AND d->>'texto' NOT LIKE '%{{%' AND d->>'pagare' NOT LIKE '%{{%' FROM public._contrato_documento(pg_temp.i('a'), true) d), true, 'contrato y pagaré propios');
SELECT tests.eq((SELECT count(*) FROM public._prestar_clientes(tests.id('emp_a')) WHERE prestamo_id IN (SELECT id FROM t)), 0::bigint, 'no se ofrece renovarlo solo');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public._si_reconstruir(pg_temp.i('a'))$$, '42501', NULL, 'las funciones internas no se llaman desde fuera');
SELECT tests.eq((SELECT concat_ws('|', x->>'cuotas', (x->>'cuotaMonto')::float8, (x->>'saldo')::float8) FROM jsonb_array_elements(public.ruta_hoy(NULL, pg_temp.i('a'))) x), '0|0|9000', 'en la ruta: el siguiente periodo no se cobra y liquidar son 9,000');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(public._si_liquida(pg_temp.i('a')), NULL::numeric, 'otra empresa no ve cuánto debe');
ROLLBACK;
