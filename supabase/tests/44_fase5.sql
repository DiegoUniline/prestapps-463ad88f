-- Recibo verificable, mejor hora y renovación en la puerta.
BEGIN;
SELECT tests.eq((SELECT count(*) - count(DISTINCT codigo) + count(*) FILTER (WHERE codigo !~ '^[0-9A-F]{12}$') FROM public.pagos), 0::bigint, 'cada pago tiene un código único');
SELECT tests.eq(public._recibo_datos(tests.id('pago_a1'))->>'codigo', (SELECT codigo FROM public.pagos WHERE id = tests.id('pago_a1')), 'el recibo lleva el código');
UPDATE public.clientes SET nombre_completo = 'María López Ruiz' WHERE id = tests.id('cli_a');
CREATE TEMP TABLE k AS SELECT codigo, id, monto_recibido FROM public.pagos WHERE id = tests.id('pago_a1'); GRANT SELECT ON k TO anon;
SELECT tests.as_anon();
CREATE TEMP TABLE pub AS SELECT public.recibo_publico(lower(substr(codigo, 1, 4) || '-' || substr(codigo, 5, 4) || '-' || substr(codigo, 9))) AS j FROM k;
SELECT tests.eq((SELECT (j->>'cliente') || '|' || (j->>'anulado') || '|' || ((j->>'monto')::numeric = (SELECT monto_recibido FROM k)) FROM pub), 'María L.|false|true', 'sin sesión confirma el pago con el nombre recortado');
SELECT tests.eq((SELECT j ?| ARRAY['dni', 'direccion', 'saldo', 'cobrador'] FROM pub), false, 'no expone datos personales ni el saldo');
SELECT tests.eq((SELECT public.recibo_publico(id::text)->>'cliente' FROM k), 'María L.', 'también acepta la referencia del pago');
SELECT tests.eq(public.recibo_publico('000000000000'), NULL::jsonb, 'un código inventado no devuelve nada');
SELECT tests.eq(public.recibo_publico('%'), NULL::jsonb, 'ni un comodín');
SELECT tests.as_postgres();
INSERT INTO public.operaciones (id, empresa_id, usuario_id, tipo, huella, resultado) VALUES ('00000000-0000-0000-0000-0000000000e1', tests.id('emp_a'), tests.id('cob_a'), 'pago', 'x', jsonb_build_object('pago_id', tests.id('pago_a1')));
SELECT tests.eq(public.recibo_publico('00000000-0000-0000-0000-0000000000e1')->>'cliente', 'María L.', 'la referencia del ticket impreso encuentra el pago');
UPDATE public.pagos SET anulado = true WHERE id = tests.id('pago_a1');
SELECT tests.eq((SELECT public.recibo_publico(codigo)->>'anulado' FROM k), 'true', 'avisa si el pago se anuló');
UPDATE public.pagos SET anulado = false WHERE id = tests.id('pago_a1');

-- ── Mejor hora ── 4 días distintos: tres a las 11-12 y uno a las 18.
UPDATE public.pagos SET anulado = true WHERE prestamo_id IN (SELECT id FROM public.prestamos WHERE cliente_id = tests.id('cli_a'));
CREATE FUNCTION pg_temp.pago(d integer, h text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.pagos (prestamo_id, empresa_id, caja_id, monto_recibido, metodo_pago, fecha_pago, created_at)
  VALUES (tests.id('pre_a'), tests.id('emp_a'), tests.id('caja_a1'), 1, 'Efectivo', ((now() AT TIME ZONE 'America/Mexico_City')::date - d), (((now() AT TIME ZONE 'America/Mexico_City')::date - d) + h::time) AT TIME ZONE 'America/Mexico_City') $$;
SELECT pg_temp.pago(5, '11:10'), pg_temp.pago(6, '12:40'), pg_temp.pago(7, '11:55');
SELECT tests.eq(public._hora_pago(tests.id('cli_a')), NULL::integer, 'con 3 días no se adivina');
SELECT pg_temp.pago(8, '18:00');
SELECT tests.eq(public._hora_pago(tests.id('cli_a')), 11, 'franja de 11 a 1');
SELECT pg_temp.pago(9, '08:00');
SELECT tests.eq(public._hora_pago(tests.id('cli_a')), NULL::integer, '3 de 5 no es costumbre');

-- ── Renovación ── crédito casi pagado a tiempo.
UPDATE public.solicitudes_prestamo SET status = 'Rechazada' WHERE cliente_id = tests.id('cli_a');
UPDATE public.prestamos SET estado = 'Activo', monto_solicitado = 1000 WHERE id = tests.id('pre_a');
UPDATE public.amortizacion a SET dias_atraso = 0, status = CASE WHEN num_cuota <= 3 THEN 'Pagada' ELSE 'Pendiente' END, saldo_total = CASE WHEN num_cuota <= 3 THEN 0 ELSE 300 END,
  fecha_vencimiento = current_date + num_cuota - 4 + 5 * (num_cuota > 3)::int WHERE prestamo_id = tests.id('pre_a');
UPDATE public.amortizacion SET status = 'Pagada', saldo_total = 0 WHERE prestamo_id IN (SELECT id FROM public.prestamos WHERE cliente_id = tests.id('cli_a') AND id <> tests.id('pre_a'));
DELETE FROM public.role_permissions WHERE module = 'solicitudes' AND role = 'cobrador';
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public.ruta_hoy(NULL, tests.id('pre_a'))->0->>'renueva', NULL, 'sin permiso no se le ofrece');
SELECT tests.throws(format($$SELECT public.renovacion_solicitar(%L, 500)$$, tests.id('pre_a')), '42501', NULL, 'ni puede pedirla');
SELECT tests.as_postgres();
INSERT INTO public.role_permissions (role, module, action, allowed, empresa_id) VALUES ('cobrador', 'solicitudes', 'agregar', true, tests.id('emp_a'));
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public.ruta_hoy(NULL, tests.id('pre_a'))->0->>'renueva', '1000', 'con permiso: lo mismo que ya pagó');
SELECT tests.throws(format($$SELECT public.renovacion_solicitar(%L, 1001)$$, tests.id('pre_a')), 'P0001', '%hasta%', 'no pasa del tope');
SELECT tests.throws(format($$SELECT public.renovacion_solicitar(%L, 500)$$, tests.id('pre_b')), '42501', NULL, 'crédito de otra empresa rechazado');
CREATE TEMP TABLE s AS SELECT public.renovacion_solicitar(tests.id('pre_a'), 900, 'Quiere surtir') AS id;
SELECT tests.throws(format($$SELECT public.renovacion_solicitar(%L, 500)$$, tests.id('pre_a')), 'P0001', '%en revisión%', 'no se duplica');
SELECT tests.eq(public.ruta_hoy(NULL, tests.id('pre_a'))->0->>'renueva', NULL, 'ya pedida, deja de ofrecerse');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT status || '|' || monto_solicitado || '|' || (cobrador_id = tests.id('cob_a')) || '|' || (solicitado_por = tests.id('cob_a')) || '|' || (notas LIKE 'Renovación de %debe $300.00. Quiere surtir') || '|' || (fecha_primer_pago > current_date)
  FROM public.solicitudes_prestamo WHERE id = (SELECT id FROM s)), 'Pendiente|900.00|true|true|true|true', 'la solicitud queda lista para la oficina');
UPDATE public.solicitudes_prestamo SET status = 'Rechazada' WHERE id = (SELECT id FROM s);
UPDATE public.amortizacion SET fecha_vencimiento = current_date - 2 WHERE prestamo_id = tests.id('pre_a') AND num_cuota = 4;
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws(format($$SELECT public.renovacion_solicitar(%L, 500)$$, tests.id('pre_a')), 'P0001', '%todavía%', 'con algo vencido no se renueva');
ROLLBACK;
