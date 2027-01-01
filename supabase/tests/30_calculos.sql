-- Cálculos de cartera y cajas (20261224190000). Fixture pre_a: 4 cuotas de 250 + 50, mora 20, desembolso 1000 en caja_a1 (9400).
CREATE FUNCTION pg_temp.pagar(p_monto numeric, p_cuota text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.registrar_pago_completo(tests.id('pre_a'), NULL, tests.id('caja_a1'), tests.id('cob_a'), NULL, NULL, p_monto, 'Efectivo', '2026-10-12',
    NULL, NULL, jsonb_build_array(jsonb_build_object('cuotaId', tests.id(p_cuota), 'capital', p_monto - 50, 'interes', 50, 'mora', 0)))
$$;
CREATE FUNCTION pg_temp.caja(p text) RETURNS numeric LANGUAGE sql AS $$ SELECT saldo FROM public.caja_saldos(ARRAY[tests.id(p)]) $$;
CREATE FUNCTION pg_temp.debe() RETURNS numeric LANGUAGE sql AS $$ SELECT sum(saldo_total) FROM public.amortizacion WHERE prestamo_id = tests.id('pre_a') $$;
CREATE FUNCTION pg_temp.estado() RETURNS text LANGUAGE sql AS $$ SELECT estado::text FROM public.prestamos WHERE id = tests.id('pre_a') $$;

-- Liquidar condonando cierra el préstamo y no revive al editar una nota.
BEGIN;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.liquidar_prestamo(%L, %L, 'solo_capital', p_nota => 'Acuerdo')$$, tests.id('pre_a'), tests.id('caja_a1')), 'liquida solo capital');
SELECT tests.eq(pg_temp.estado() || ':' || pg_temp.debe()::numeric(12,2), 'Liquidado:0.00', 'solo capital deja el préstamo Liquidado en 0');
SELECT tests.eq(pg_temp.caja('caja_a1'), 10400::numeric, 'entra a caja solo el capital');
SELECT tests.lives(format($$SELECT public.editar_prestamo(%L, '{"notas": "x"}')$$, tests.id('pre_a')), 'edita nota de un liquidado');
SELECT tests.eq(pg_temp.estado() || ':' || pg_temp.debe()::numeric(12,2), 'Liquidado:0.00', 'el interés condonado no regresa');
SELECT tests.throws($$SELECT pg_temp.pagar(100, 'cuota_a2')$$, 'P0001', '%no acepta pagos%', 'un liquidado no acepta pagos');
ROLLBACK;

-- Sobrepago.
BEGIN;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT pg_temp.pagar(301, 'cuota_a2')$$, 'P0001', NULL, 'no se paga más de lo que debe la cuota');
SELECT tests.eq(pg_temp.caja('caja_a1'), 9400::numeric, 'el pago rechazado no entra a caja');
ROLLBACK;

-- Cancelar: solo regresa a caja lo que realmente salió, y anular después no revive saldos.
BEGIN;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.cancelar_prestamo(%L, 'x')$$, tests.id('pre_a')), 'cancela préstamo con desembolso');
SELECT tests.eq(pg_temp.caja('caja_a1'), 10400::numeric, 'regresa el desembolso de 1000');
SELECT tests.lives(format($$SELECT public.editar_prestamo(%L, '{"notas": "x", "valor_mora": 5}')$$, tests.id('pre_a')), 'edita un cancelado');
SELECT tests.eq(pg_temp.estado() || ':' || pg_temp.debe()::numeric(12,2), 'Cancelado:0.00', 'un cancelado no recupera saldo al editarlo');
ROLLBACK;
BEGIN;
SELECT tests.as_postgres();
DELETE FROM public.movimientos_caja WHERE prestamo_id = tests.id('pre_a') AND concepto = 'Desembolso préstamo';
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(pg_temp.caja('caja_a1'), 10400::numeric, 'una venta sin desembolso no resta efectivo');
SELECT tests.lives(format($$SELECT public.cancelar_prestamo(%L, 'x')$$, tests.id('pre_a')), 'cancela venta sin desembolso');
SELECT tests.eq(pg_temp.caja('caja_a1'), 10400::numeric, 'cancelar una venta no mete dinero que nunca salió');
ROLLBACK;

-- Pagar y anular deja todo como estaba.
BEGIN;
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.rebuild_amortizacion(tests.id('pre_a'));
CREATE TEMP TABLE antes AS SELECT pg_temp.debe() d;
SELECT tests.lives(format($$SELECT public.registrar_pago_completo(%L, NULL, %L, %L, NULL, NULL, 300, 'Efectivo', '2026-10-12', NULL, NULL, '[{"cuotaId": "%s", "capital": 250, "interes": 50, "mora": 0}]')$$,
                          tests.id('pre_a'), tests.id('caja_a1'), tests.id('cob_a'), tests.id('cuota_a4')), 'paga la cuota 4');
SELECT tests.eq(pg_temp.debe(), (SELECT d - 300 FROM antes), 'la deuda baja lo pagado');
SELECT tests.eq(pg_temp.caja('caja_a1'), 9700::numeric, 'la caja sube lo pagado');
SELECT tests.lives(format($$SELECT public.revertir_pago(%L, 'x', NULL)$$,
  (SELECT id FROM public.pagos WHERE prestamo_id = tests.id('pre_a') AND NOT anulado ORDER BY fecha_pago DESC LIMIT 1)), 'anula el pago');
SELECT tests.eq(pg_temp.debe(), (SELECT d FROM antes), 'la deuda regresa');
SELECT tests.eq(pg_temp.caja('caja_a1'), 9400::numeric, 'la caja regresa');
ROLLBACK;
