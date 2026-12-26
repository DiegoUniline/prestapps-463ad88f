-- Hades: permisos, comprobante único por pago y cobros en línea aplicados una sola vez.
BEGIN;
SELECT tests.as_postgres();
INSERT INTO public.hades_config (empresa_id, perfil_id, wa_conexion_id, stripe_conexion_id, stripe_estado, caja_id)
VALUES (tests.id('emp_a'), 'P-A', 'W-A', 'S-A', 'activo', tests.id('caja_a1')),
       (tests.id('emp_b'), 'P-B', 'W-B', 'S-B', 'activo', tests.id('caja_b1'));
INSERT INTO public.hades_contactos VALUES (tests.id('emp_a'), '525551112222', now());
INSERT INTO public.cobros_linea (id, empresa_id, prestamo_id, cuota_id, monto, concepto, conexion_id, cobro_id, estado) VALUES
  ('00000000-0000-0000-0000-00000000c001', tests.id('emp_a'), tests.id('pre_a'), tests.id('cuota_a2'), 320, 'Cuota 2', 'S-A', 'h1', 'pendiente'),
  ('00000000-0000-0000-0000-00000000c002', tests.id('emp_b'), tests.id('pre_b'), tests.id('cuota_b1'), 5000, 'Cuota 1', 'S-B', 'h2', 'pendiente');

-- ── Permisos ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT array_agg(perfil_id) FROM public.hades_config), ARRAY['P-A'], 'solo ve el vínculo de su empresa');
SELECT tests.eq((SELECT array_agg(cobro_id) FROM public.cobros_linea), ARRAY['h1'], 'solo ve los cobros de su empresa');
SELECT tests.throws($$UPDATE public.hades_config SET wa_conexion_id = 'W-B'$$, '42501', NULL, 'el cliente no cambia su conexión');
SELECT tests.throws($$INSERT INTO public.hades_config (empresa_id) VALUES (gen_random_uuid())$$, '42501', NULL, 'el cliente no inserta conexiones');
SELECT tests.throws($$UPDATE public.cobros_linea SET estado = 'pagado'$$, '42501', NULL, 'el cliente no marca cobros como pagados');
SELECT tests.throws($$SELECT * FROM public.hades_contactos$$, '42501', NULL, 'el cliente no lee hades_contactos');
SELECT tests.throws($$SELECT public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c001')$$, '42501', NULL, 'el cliente no aplica cobros');
SELECT tests.throws($$SELECT public.cobro_linea_revisar('00000000-0000-0000-0000-00000000c001', 'x')$$, '42501', NULL, 'el cliente no marca cobros por revisar');
SELECT tests.throws(format($$SELECT public._recibo_datos(%L)$$, tests.id('pago_b1')), '42501', NULL, 'el cliente no arma recibos ajenos');
SELECT tests.throws(format($$INSERT INTO public.whatsapp_cola (empresa_id, telefono, mensaje, pago_id) VALUES (%L, '5551112222', 'x', gen_random_uuid())$$, tests.id('emp_a')),
                    '42501', NULL, 'el cliente no fija pago_id en la cola');
SELECT tests.throws(format($$INSERT INTO public.whatsapp_cola (empresa_id, telefono, mensaje, datos) VALUES (%L, '5551112222', 'x', '{}')$$, tests.id('emp_a')),
                    '42501', NULL, 'el cliente no fija datos en la cola');

-- ── Sin WhatsApp activo no hay recibo ──
SELECT tests.as_postgres();
SELECT tests.throws($$INSERT INTO public.cobros_linea (empresa_id, prestamo_id, monto, concepto, conexion_id)
                      SELECT empresa_id, prestamo_id, 1, 'x', 'S-A' FROM public.cobros_linea WHERE cobro_id = 'h1'$$,
                    '23505', NULL, 'un solo link abierto por préstamo');
INSERT INTO public.whatsapp_config (empresa_id, activo, enviar_recibo_pago)
VALUES (tests.id('emp_a'), true, false), (tests.id('emp_b'), true, true);
SET CONSTRAINTS ALL IMMEDIATE;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.registrar_pago_completo(%L, %L, %L, %L, NULL, %L, 20, 'Efectivo', current_date, NULL, NULL, %L)$$,
  tests.id('pre_a'), tests.id('emp_a'), tests.id('caja_a1'), tests.id('cob_a'), tests.id('admin_a'),
  jsonb_build_array(jsonb_build_object('cuotaId', tests.id('cuota_a1'), 'mora', 20))), 'pago con recibos apagados');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola), 0::bigint, 'recibos apagados: no se encola nada');

-- ── Un recibo por pago ──
UPDATE public.whatsapp_config SET enviar_recibo_pago = true;
SAVEPOINT historico;
INSERT INTO public.pagos (prestamo_id, empresa_id, caja_id, monto_recibido, metodo_pago, fecha_pago, created_at)
VALUES (tests.id('pre_a'), tests.id('emp_a'), tests.id('caja_a1'), 10, 'Transferencia', '2026-01-05', now() - interval '30 days');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola), 0::bigint, 'cargar pagos históricos no manda recibos');
ROLLBACK TO historico;
SET CONSTRAINTS ALL DEFERRED;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.registrar_pago_completo(%L, %L, %L, %L, NULL, %L, 300, 'Transferencia', '2026-10-05', NULL, NULL, %L)$$,
  tests.id('pre_a'), tests.id('emp_a'), tests.id('caja_a1'), tests.id('cob_a'), tests.id('admin_a'),
  jsonb_build_array(jsonb_build_object('cuotaId', tests.id('cuota_a1'), 'interes', 50, 'capital', 250))), 'pago con recibos encendidos');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola), 0::bigint, 'el recibo espera a que termine la transacción');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT tests.eq((SELECT array_agg(tipo || ':' || telefono || ':' || estado) FROM public.whatsapp_cola WHERE pago_id IS NOT NULL),
                ARRAY['recibo:5551112222:pendiente'], 'un recibo encolado por el pago');
SELECT tests.eq((SELECT datos->'variables' FROM public.whatsapp_cola WHERE pago_id IS NOT NULL),
                '["Cliente A", "Empresa A", "$300.00", "PRE-0001", "Transferencia", "$900.00", "15/09/2026"]'::jsonb, 'variables del recibo con el saldo ya actualizado');
SELECT tests.ok((SELECT mensaje LIKE '%*$300.00*%1 de 4%$900.00%' FROM public.whatsapp_cola WHERE pago_id IS NOT NULL), 'texto del recibo');
SELECT tests.throws($$INSERT INTO public.whatsapp_cola (empresa_id, telefono, mensaje, pago_id)
                      SELECT empresa_id, telefono, 'otro', pago_id FROM public.whatsapp_cola$$, '23505', NULL, 'no cabe un segundo recibo del mismo pago');

SELECT tests.as_user(tests.id('admin_a'));
INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje, referencia_id) VALUES
  (tests.id('emp_a'), '5551112222', 'recibo', '✅ Recibo de pago PRE-0001 por $300.00. Gracias por su pago.', tests.id('pre_a')),
  (tests.id('emp_a'), '5551112222', 'recibo', '📄 Recibo (reenvío) PRE-0001 por $300.00.', tests.id('pre_a'));
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE mensaje LIKE '✅ Recibo de pago %'), 0::bigint, 'el recibo del navegador anterior se descarta');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE mensaje LIKE '📄%'), 1::bigint, 'el reenvío manual sí se encola');

-- ── Un error en el recibo no deshace el pago ──
SELECT tests.as_postgres();
UPDATE public.clientes SET telefono = repeat('5', 40) WHERE id = tests.id('cli_b');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.lives(format($$SELECT public.registrar_pago_completo(%L, %L, %L, NULL, NULL, %L, 30, 'Efectivo', current_date, NULL, NULL, %L)$$,
  tests.id('pre_b'), tests.id('emp_b'), tests.id('caja_b1'), tests.id('admin_b'),
  jsonb_build_array(jsonb_build_object('cuotaId', tests.id('cuota_b1'), 'mora', 30))), 'teléfono inválido: el pago se guarda igual');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE empresa_id = tests.id('emp_b')), 0::bigint, 'teléfono inválido: sin recibo');

-- ── Cobro en línea ──
SELECT tests.as_service();
CREATE TEMP TABLE r1 AS SELECT public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c001') AS r;
CREATE TEMP TABLE r2 AS SELECT public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c001') AS r;
SELECT tests.as_postgres();
SELECT tests.ok((SELECT r1.r->>'pago_id' = r2.r->>'pago_id' AND (r2.r->>'repetido')::boolean FROM r1, r2), 'aplicar dos veces devuelve el mismo pago');
SELECT tests.eq((SELECT array_agg(monto_recibido::text || ':' || coalesce(cobrador_id::text, '-') || ':' || (caja_id = tests.id('caja_a1')))
                   FROM public.pagos WHERE metodo_pago = 'Pago en línea'), ARRAY['320.00:-:true'], 'un solo pago, sin cobrador y en la caja elegida');
SELECT tests.eq((SELECT array_agg(num_cuota || ':' || saldo_total::numeric(10,2) ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = tests.id('pre_a')),
                ARRAY['1:0.00', '2:0.00', '3:280.00', '4:300.00'], 'paga la cuota del link y el resto pasa a la siguiente');
SELECT tests.eq((SELECT estado || ':' || (pago_id IS NOT NULL) || ':' || coalesce(revisar, '-') FROM public.cobros_linea WHERE cobro_id = 'h1'),
                'pagado:true:-', 'el cobro queda pagado y ligado a su pago');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola w JOIN public.pagos p ON p.id = w.pago_id WHERE p.metodo_pago = 'Pago en línea'),
                1::bigint, 'el pago en línea también manda su recibo');

-- ── Pagó de más / no se puede aplicar ──
SELECT tests.as_service();
SELECT tests.eq((public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c002')->>'sobrante')::numeric, 3800::numeric, 'devuelve el sobrante');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT revisar FROM public.cobros_linea WHERE cobro_id = 'h2'), 'El cliente pagó $3,800.00 de más en línea', 'el sobrante queda por revisar');
SELECT tests.eq((SELECT estado::text FROM public.prestamos WHERE id = tests.id('pre_b')), 'Liquidado', 'el préstamo queda liquidado');
INSERT INTO public.cobros_linea (id, empresa_id, prestamo_id, monto, concepto, conexion_id, cobro_id, estado)
VALUES ('00000000-0000-0000-0000-00000000c003', tests.id('emp_b'), tests.id('pre_b'), 100, 'Tarde', 'S-B', 'h3', 'pendiente');
SELECT tests.as_service();
SELECT tests.eq(public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c003')->>'error', 'el préstamo ya está liquidado', 'préstamo cerrado: no truena, avisa');
SELECT public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c003') \g /dev/null
SELECT tests.as_postgres();
SELECT tests.eq((SELECT estado || ':' || (pago_id IS NULL) FROM public.cobros_linea WHERE cobro_id = 'h3'), 'pagado:true', 'queda pagado y sin pago ligado');
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'Revisa un pago en línea' AND mensaje LIKE 'Tarde%'), 1::bigint,
                'reintentar no repite el aviso al administrador');

-- ── Sin caja se puede corregir y volver a aplicar ──
UPDATE public.hades_config SET caja_id = NULL WHERE empresa_id = tests.id('emp_a');
INSERT INTO public.cobros_linea (id, empresa_id, prestamo_id, monto, concepto, conexion_id, cobro_id, estado)
VALUES ('00000000-0000-0000-0000-00000000c004', tests.id('emp_a'), tests.id('pre_a'), 100, 'Abono', 'S-A', 'h4', 'pendiente');
SELECT tests.ok(public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c004')->>'error' LIKE '%caja%', 'sin caja: queda por revisar');
UPDATE public.hades_config SET caja_id = tests.id('caja_a2') WHERE empresa_id = tests.id('emp_a');
SELECT tests.ok(public.cobro_linea_aplicar('00000000-0000-0000-0000-00000000c004')->>'pago_id' IS NOT NULL, 'con caja: se aplica al reintentar');
SELECT tests.eq((SELECT revisar FROM public.cobros_linea WHERE cobro_id = 'h4'), NULL::text, 'y deja de estar por revisar');
ROLLBACK;
