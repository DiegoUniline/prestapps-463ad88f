-- Fase 0 (20261226180000): operaciones sin duplicados, permisos por rol, efectivo en mano, autor e historial.
BEGIN;
-- Segundo préstamo de la empresa A, de otro cobrador (el admin), con su propio cliente.
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo) VALUES
  ('00000000-0000-0000-0000-0000000000a1', tests.id('emp_a'), 'CLI-0050', 'Cliente ajeno'),
  ('00000000-0000-0000-0000-0000000000a2', tests.id('emp_a'), 'CLI-0051', 'Cliente sin préstamo');
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, cobrador_id, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, estado)
VALUES ('00000000-0000-0000-0000-0000000000b1', 'PRE-0099', tests.id('emp_a'), '00000000-0000-0000-0000-0000000000a1', tests.id('admin_a'), 100, 100, 'semanal', 'fijo', 1, 0, 'Activo');
INSERT INTO public.amortizacion (id, prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
VALUES ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1', tests.id('emp_a'), 1, '2026-10-20', 100, 0, 100, 100, 0, 0, 0, 100, 'Pendiente');
CREATE FUNCTION pg_temp.args(p_monto numeric, p_metodo text DEFAULT 'Efectivo', p_fecha date DEFAULT (now() AT TIME ZONE 'America/Mexico_City')::date, p_cob uuid DEFAULT tests.id('cob_a'))
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_caja_id', tests.id('caja_a1'), 'p_cobrador_id', p_cob, 'p_ruta_id', NULL,
    'p_monto', p_monto, 'p_metodo', p_metodo, 'p_fecha_pago', p_fecha, 'p_gps_lat', random(),
    'p_distribution', jsonb_build_array(jsonb_build_object('cuotaId', tests.id('cuota_a4'), 'capital', p_monto, 'interes', 0, 'mora', 0)), 'p_descuentos', NULL)
$$;

-- ── Lectura del cobrador ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT string_agg(id_prestamo, ',') FROM public.prestamos), 'PRE-0001', 'cobrador solo ve sus préstamos');
SELECT tests.eq((SELECT string_agg(nombre_completo, ',') FROM public.clientes), 'Cliente A', 'cobrador solo ve los clientes de sus préstamos');
SELECT tests.eq((SELECT count(DISTINCT prestamo_id) FROM public.amortizacion), 1::bigint, 'cobrador solo ve sus cuotas');
SELECT tests.eq((SELECT count(*) FROM public.movimientos_caja), 0::bigint, 'cobrador no ve los movimientos de caja');
SELECT tests.eq((SELECT jsonb_array_length(public.cobrador_cobranza('2026-10-19', '2026-10-25', NULL))), 3, 'sin filtro de cobrador tampoco ve cartera ajena');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT count(*) FROM public.prestamos), 2::bigint, 'admin ve toda la empresa');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((SELECT string_agg(id_prestamo, ',') FROM public.prestamos), 'PRE-0001', 'supervisor ve los préstamos de sus rutas');
SELECT tests.eq((SELECT count(*) FROM public.clientes), 2::bigint, 'supervisor ve sus clientes y los que aún no tienen préstamo');
SELECT tests.as_postgres();
DELETE FROM public.supervisor_rutas WHERE supervisor_id = tests.id('sup_a');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((SELECT count(*) FROM public.prestamos), 2::bigint, 'supervisor sin rutas asignadas ve toda la empresa');

-- ── Escritura directa del cobrador ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws(format($$INSERT INTO public.movimientos_caja (caja_id, empresa_id, tipo, monto) VALUES (%L, %L, 'salida', 999)$$, tests.id('caja_a1'), tests.id('emp_a')), '42501', NULL, 'cobrador no inserta movimientos de caja');
SELECT tests.throws(format($$INSERT INTO public.cortes (cobrador_id, caja_id, empresa_id) VALUES (%L, %L, %L)$$, tests.id('cob_a'), tests.id('caja_a1'), tests.id('emp_a')), '42501', NULL, 'cobrador no crea cortes');
SELECT tests.throws(format($$UPDATE public.promesas_pago SET status = 'Cumplida' WHERE empresa_id = %L$$, tests.id('emp_a')), '42501', NULL, 'cobrador no cambia promesas');
SELECT tests.eq(tests.rowcount($$UPDATE public.clientes SET telefono = '0'$$), 0::bigint, 'cobrador no edita clientes');
SELECT tests.eq(tests.rowcount($$DELETE FROM public.clientes$$), 0::bigint, 'cobrador no borra clientes');
SELECT tests.eq(tests.rowcount($$UPDATE public.cajas SET nombre = 'x'$$), 0::bigint, 'cobrador no edita cajas');
SELECT tests.eq(tests.rowcount($$UPDATE public.rutas SET nombre = 'x'$$), 0::bigint, 'cobrador no edita rutas');
SELECT tests.eq(tests.rowcount($$UPDATE public.prestamos SET cobro_automatico_stripe = true$$), 0::bigint, 'cobrador no activa cobro automático');
SELECT tests.throws(format($$SELECT public.reasignar_prestamo(%L, NULL, %L)$$, tests.id('pre_a'), tests.id('cob_a')), '42501', '%reasignar%', 'cobrador no reasigna');
SELECT tests.throws($$SELECT public.registrar_visita('00000000-0000-0000-0000-0000000000b1', NULL, 'otro')$$, '42501', '%asignado%', 'cobrador no registra visitas en préstamos ajenos');
SELECT tests.throws($$SELECT public.registrar_promesa_pago('00000000-0000-0000-0000-0000000000b1', NULL, 10, '2026-12-31')$$, '42501', '%asignado%', 'cobrador no registra promesas ajenas');
SELECT tests.throws(format($$SELECT public.registrar_pago_completo('00000000-0000-0000-0000-0000000000b1', NULL, %L, NULL, NULL, NULL, 10, 'Efectivo', current_date, NULL, NULL,
  '[{"cuotaId":"00000000-0000-0000-0000-0000000000c1","capital":10}]')$$, tests.id('caja_a1')), '42501', '%asignado%', 'cobrador no cobra préstamos ajenos');
SELECT tests.throws(format($$SELECT public.ejecutar_operacion(gen_random_uuid(), 'pago', %L)$$, pg_temp.args(10, 'Efectivo', '2026-09-01')), '42501', '%fecha de hoy%', 'cobrador no cobra con fecha pasada');

-- ── Reasignación ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws(format($$SELECT public.reasignar_prestamo(%L, NULL, %L)$$, tests.id('pre_a'), tests.id('cob_b')), '42501', '%cobrador%', 'no se asigna un cobrador de otra empresa');
SELECT tests.throws(format($$SELECT public.reasignar_prestamo(%L, NULL, NULL)$$, tests.id('pre_b')), '42501', NULL, 'no se reasigna un préstamo de otra empresa');
SELECT tests.lives(format($$SELECT public.reasignar_prestamo(%L, NULL, %L)$$, '00000000-0000-0000-0000-0000000000b1', tests.id('cob_a')), 'admin reasigna');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT count(*) FROM public.prestamos), 2::bigint, 'el cobrador ya ve el préstamo que le asignaron');

-- ── Operación única ──
SELECT tests.eq((public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e1', 'pago', pg_temp.args(10))) ? 'repetida', false, 'primer envío se aplica');
SELECT tests.eq((public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e1', 'pago', pg_temp.args(10)))->>'repetida', 'true', 'reenvío reconocido aunque cambie el GPS');
SELECT tests.throws(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e1', 'pago', %L)$$, pg_temp.args(20)), 'FN409', NULL, 'mismo id con otro monto se rechaza');
SELECT tests.throws(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e2', 'pago', %L)$$, pg_temp.args(99999)), NULL, NULL, 'un pago inválido falla');
SELECT tests.eq((public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e2', 'pago', pg_temp.args(10, 'Transferencia', (now() AT TIME ZONE 'America/Mexico_City')::date, tests.id('admin_a')))) ? 'repetida', false, 'y su id queda libre para corregirlo');
SELECT tests.lives(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e3', 'visita', %L), public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e3', 'visita', %L)$$,
  jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_resultado', 'otro'), jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_resultado', 'otro')), 'visita enviada dos veces');
SELECT tests.lives(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e4', 'promesa', %L)$$,
  jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_monto', 10, 'p_fecha', '2026-12-31')), 'promesa por operación');
SELECT tests.throws($$SELECT * FROM public.operaciones$$, '42501', NULL, 'operaciones no se lee desde la API');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e1', 'pago', %L)$$, pg_temp.args(10)), '42501', '%inválido%', 'otro usuario no reutiliza el id');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.pagos WHERE created_at = now() AND registrado_por = tests.id('cob_a')), 2::bigint, 'cinco envíos, dos pagos');
SELECT tests.eq((SELECT count(*) FROM public.crm_gestiones WHERE created_at = now()), 1::bigint, 'dos envíos, una visita');
SELECT tests.eq((SELECT bool_and(cobrador_id = tests.id('cob_a')) FROM public.pagos WHERE registrado_por = tests.id('cob_a') AND created_at = now()), true, 'el cobrador siempre cobra a su nombre');

-- ── Pagar todo liquida el préstamo ──
SAVEPOINT liq;
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((public.ejecutar_operacion('00000000-0000-0000-0000-0000000000e9', 'pago', jsonb_build_object(
    'p_prestamo_id', '00000000-0000-0000-0000-0000000000b1', 'p_caja_id', tests.id('caja_a1'), 'p_monto', 100, 'p_metodo', 'Efectivo',
    'p_fecha_pago', (now() AT TIME ZONE 'America/Mexico_City')::date,
    'p_distribution', '[{"cuotaId":"00000000-0000-0000-0000-0000000000c1","capital":100}]'::jsonb)))->>'liquidado', 'true', 'pagar todo el saldo devuelve liquidado');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = '00000000-0000-0000-0000-0000000000b1'), 'Liquidado', 'pagar todo el saldo deja el préstamo Liquidado');
ROLLBACK TO liq;

-- ── Efectivo en mano ──
SELECT tests.eq((SELECT efectivo_en_mano FROM public.profiles WHERE id = tests.id('cob_a')), 510::numeric, 'suma el pago en efectivo y no la transferencia');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.editar_pago(%L, 10, 'Efectivo', %L)$$, (SELECT id FROM public.pagos WHERE metodo_pago = 'Transferencia' AND registrado_por = tests.id('cob_a') AND created_at = now()), tests.id('caja_a1')), 'cambia la transferencia a efectivo');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT efectivo_en_mano FROM public.profiles WHERE id = tests.id('cob_a')), 520::numeric, 'corregir el método corrige el efectivo');
SELECT tests.eq((SELECT count(*) FROM public.movimientos_caja WHERE created_at = now() AND registrado_por IS NULL AND prestamo_id = tests.id('pre_a')), 0::bigint, 'todo movimiento nuevo tiene autor');

-- ── Historial ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$UPDATE public.clientes SET telefono = '5550009999' WHERE id = %L$$, tests.id('cli_a')), 'admin edita un cliente');
SELECT tests.eq((SELECT (antes->>'telefono') || '>' || (despues->>'telefono') || ':' || (SELECT count(*) FROM jsonb_object_keys(despues)) || ':' || usuario_id
                   FROM public.historial_cambios WHERE tabla = 'clientes' AND accion = 'update'), '5551112222>5550009999:1:' || tests.id('admin_a'), 'historial: solo el campo que cambió, antes, después y autor');
SELECT tests.eq((SELECT count(*) FROM public.historial_cambios WHERE tabla = 'prestamos' AND despues ? 'cobrador_id'), 1::bigint, 'la reasignación queda en el historial');
SELECT tests.eq(public.historial_listado('Cliente A', 10, 0)->'rows'->0->>'registro', 'Cliente A', 'historial_listado busca por nombre');
SELECT tests.eq((SELECT (e->'antes'->>'cobrador') || '>' || (e->'despues'->>'cobrador') FROM jsonb_array_elements(public.historial_listado('PRE-0099')->'rows') e WHERE e->>'tabla' = 'prestamos'),
                'Admin A>Cobrador A', 'historial_listado muestra nombres, no ids');
SELECT tests.throws($$DELETE FROM public.historial_cambios$$, '42501', NULL, 'admin no borra el historial');
SELECT tests.throws($$UPDATE public.historial_cambios SET usuario_id = NULL$$, '42501', NULL, 'admin no edita el historial');
SELECT tests.as_service();
SELECT tests.throws($$DELETE FROM public.historial_cambios$$, '42501', NULL, 'service_role tampoco borra el historial');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT count(*) FROM public.historial_cambios), 0::bigint, 'el cobrador no ve el historial');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM public.historial_cambios WHERE empresa_id <> tests.id('emp_b')), 0::bigint, 'otra empresa no ve el historial');
ROLLBACK;
