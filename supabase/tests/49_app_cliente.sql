-- App del cliente: entrada, aislamiento, pagos repartidos, transferencias, mover el pago y renovar.
BEGIN;
SELECT tests.as_postgres();

SELECT tests.ok(public._cuenta_valida('002010077777777771'), 'CLABE correcta');
SELECT tests.ok(NOT public._cuenta_valida('002010077777777772'), 'CLABE con un número mal');
SELECT tests.ok(public._cuenta_valida('4111111111111111'), 'tarjeta correcta');
SELECT tests.ok(NOT public._cuenta_valida('4111111111111112') AND NOT public._cuenta_valida('123') AND NOT public._cuenta_valida(''), 'tarjeta mal o incompleta');

-- Contratar: solo superadministrador
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT public.admin_app_cliente()$$, '42501', 'No autorizado', 'un admin no ve la lista de empresas');
SELECT tests.throws($$SELECT public.admin_app_cliente_guardar(tests.id('emp_a'), true, 0)$$, '42501', 'No autorizado', 'un admin no se la contrata solo');
SELECT tests.eq(public.app_cliente_panel()->>'contratada', 'false', 'sin contratar no hay panel');
SELECT tests.as_user(tests.id('super'));
SELECT tests.lives($$SELECT public.admin_app_cliente_guardar(tests.id('emp_a'), true, 490)$$, 'el superadministrador la contrata');
SELECT tests.lives($$SELECT public.admin_app_cliente_guardar(tests.id('emp_b'), true, NULL)$$, 'y a otra empresa sin precio');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT slug FROM app_cliente WHERE empresa_id = tests.id('emp_a')), 'empresa-a', 'el enlace sale del nombre');

-- Configurar
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.app_cliente_panel()$$, '42501', 'Solo un administrador puede ver esto', 'un cobrador no entra al panel');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(public.app_cliente_panel()->'config'->>'secreto', NULL, 'el secreto no se entrega');
CREATE TEMP TABLE cfg ON COMMIT DROP AS SELECT '{"activa":true,"slug":"empresa-a","color":"#D90D45","banco":"BBVA","titular":"Empresa A","cuenta":"002010077777777771","whatsapp":"","visitas":true,"dias_mover":7,"renovar":true,"planes":[],
  "niveles":[{"nombre":"Bronce","pagos":0,"monto":null},{"nombre":"Plata","pagos":12,"monto":5000},{"nombre":"Oro","pagos":24,"monto":8000}]}'::jsonb AS c;
SELECT tests.throws($$SELECT public.app_cliente_guardar((SELECT c || '{"slug":"empresa-b"}' FROM cfg))$$, 'P0001', 'Ese enlace ya lo usa otra empresa', 'no se roba el enlace de otra');
SELECT tests.throws($$SELECT public.app_cliente_guardar((SELECT c || '{"cuenta":"002010077777777772"}' FROM cfg))$$, 'P0001', 'Revisa la CLABE o tarjeta: un número no coincide', 'no guarda una CLABE mala');
SELECT tests.throws($$SELECT public.app_cliente_guardar((SELECT c || '{"color":"#FFFFFF"}' FROM cfg))$$, 'P0001', 'Elige un color de la lista', 'no acepta un color ilegible');
SELECT tests.lives($$SELECT public.app_cliente_guardar((SELECT c FROM cfg))$$, 'guarda la configuración');

-- Entrada
SELECT tests.as_anon();
SELECT tests.eq(public.cli_empresa('EMPRESA-A')->>'nombre', 'Empresa A', 'la portada solo da el nombre y el color');
SELECT tests.eq(public.cli_empresa('empresa-b'), NULL, 'apagada no aparece');
SELECT tests.throws($$SELECT public.cli_codigo_pedir('empresa-a','5551112222','h','ip')$$, '42501', NULL, 'el navegador no pide códigos directo');
SELECT tests.throws($$SELECT * FROM public.cli_sesiones$$, '42501', NULL, 'las sesiones no se leen');
SELECT tests.throws($$SELECT public.cli_app('nada','inicio')$$, '28000', 'Vuelve a entrar con tu celular', 'sin sesión no hay datos');
SELECT tests.as_service();
SELECT tests.eq(public.cli_codigo_pedir('empresa-a', '5559999999', 'h1', 'ip1')->>'enviar', 'false', 'un teléfono sin registro no recibe código');
SELECT tests.eq(public.cli_entrar('empresa-a', '5559999999', 'h1', repeat('x', 64)), false, 'ni puede entrar con él');
SELECT tests.eq(public.cli_codigo_pedir('empresa-a', '555 111 2222', 'h2', 'ip1')->>'enviar', 'true', 'un cliente sí');
SELECT tests.eq(public.cli_entrar('empresa-a', '5551112222', 'mal', repeat('x', 64)), false, 'código equivocado');
SELECT tests.eq(public.cli_entrar('empresa-a', '5551112222', 'h2', repeat('x', 64)), true, 'código correcto');
SELECT tests.eq(public.cli_entrar('empresa-a', '5551112222', 'h2', repeat('y', 64)), false, 'el código sirve una vez');
SELECT public.cli_codigo_pedir('empresa-a', '5551112222', 'h3', 'ip1');
SELECT public.cli_entrar('empresa-a', '5551112222', 'mal' || i, repeat('y', 64)) FROM generate_series(1, 5) i;
SELECT tests.eq(public.cli_entrar('empresa-a', '5551112222', 'h3', repeat('y', 64)), false, 'a los 5 intentos se cierra');
SELECT public.cli_codigo_pedir('empresa-a', '5551112222', 'h4', 'ip1');
SELECT tests.throws($$SELECT public.cli_codigo_pedir('empresa-a','5551112222','h5','ip1')$$, 'P0001', 'Pediste varios códigos seguidos. Espera 15 minutos.', 'máximo 3 códigos seguidos');
SELECT tests.as_postgres();
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM cli_sesiones WHERE token_hash = repeat('x', 64)), 'el token no se guarda, solo su huella');

-- Acceso de muestra
INSERT INTO clientes (id, empresa_id, id_cliente, nombre_completo, telefono) VALUES (md5('demo')::uuid, tests.id('emp_a'), 'CLI-DEMO', 'Muestra', '5500000077');
INSERT INTO cli_demo (empresa_id, telefono, codigo_hash) VALUES (tests.id('emp_a'), '525500000077', 'fijo');
SELECT tests.as_service();
SELECT tests.eq(public.cli_codigo_pedir('empresa-a', '5500000077', 'otro', 'ip2')->>'enviar', 'false', 'al de muestra no se le manda WhatsApp');
SELECT tests.eq(public.cli_entrar('empresa-a', '5500000077', 'otro', repeat('d', 64)), false, 'solo sirve su código fijo');
SELECT tests.eq(public.cli_entrar('empresa-a', '5500000077', 'fijo', repeat('d', 64)), true, 'entra con el código fijo');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT * FROM public.cli_demo$$, '42501', NULL, 'el acceso de muestra no se lee');
SELECT tests.as_postgres();
DELETE FROM cli_sesiones WHERE telefono = '525500000077'; DELETE FROM cli_codigos WHERE telefono = '525500000077'; DELETE FROM cli_demo; DELETE FROM cli_ajustes WHERE cliente_id = md5('demo')::uuid; DELETE FROM clientes WHERE id = md5('demo')::uuid;

-- Lo que ve
CREATE TEMP TABLE v ON COMMIT DROP AS SELECT public.cli_app(repeat('x', 64), 'inicio') AS j;
GRANT SELECT ON v TO authenticated;
SELECT tests.eq((SELECT jsonb_array_length(j->'prestamos') FROM v), 1, 've su préstamo');
SELECT tests.eq((SELECT j->'prestamos'->0->>'folio' FROM v), 'PRE-0001', 'y solo el suyo');
SELECT tests.eq((SELECT (j->'prestamos'->0->>'saldo')::numeric FROM v), 1220::numeric, 'con su saldo');
SELECT tests.eq((SELECT j->'visita'->>'cobrador' FROM v), (SELECT nombre_completo FROM profiles WHERE id = tests.id('cob_a')), 've quién lo visita');
SELECT tests.ok((SELECT j->'visita'->>'clave' FROM v) ~ '^\d{4}$', 'con una clave de 4 números');
SELECT tests.eq((SELECT j->'renovar' FROM v), 'null'::jsonb, 'con atraso no se le ofrece renovar');
SELECT tests.eq((SELECT j->'tarjeta' FROM v), 'false'::jsonb, 'sin Stripe no hay tarjeta');
SELECT tests.eq(public.cli_app(repeat('x', 64), 'documento', jsonb_build_object('prestamo', tests.id('pre_b'))), NULL, 'no abre el contrato de otra empresa');
SELECT tests.eq(public.cli_app(repeat('x', 64), 'documento', jsonb_build_object('prestamo', tests.id('pre_a')))->'prestamo'->>'folio', 'PRE-0001', 'abre el suyo');

-- El cobrador ve la misma clave
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public._cli_ruta(tests.id('cli_a'))->>'clave', (SELECT j->'visita'->>'clave' FROM v), 'el cobrador ve la misma clave');
SELECT tests.as_user(tests.id('cob_b'));
SELECT tests.eq(public._cli_ruta(tests.id('cli_a')), NULL, 'otra empresa no la ve');
SELECT tests.as_postgres();

-- Hora y mover
SELECT tests.eq(public.cli_app(repeat('x', 64), 'hora', '{"hora":16}')->'visita'->>'hora', '16', 'elige su hora');
SELECT tests.throws($$SELECT public.cli_app(repeat('x', 64), 'hora', '{"hora":3}')$$, '23514', NULL, 'no una hora cualquiera');
SELECT tests.throws(format($$SELECT public.cli_app(repeat('x', 64), 'mover', '{"fecha":"%s"}')$$, current_date + 3), 'P0001', 'Este pago ya no se puede mover aquí. Escríbele a la oficina.', 'con atraso no se mueve');

-- Transferencia
SELECT tests.as_service();
SELECT tests.throws(format($$SELECT public.cli_transferir(repeat('x', 64), '[{"prestamo":"%s","monto":100}]', 'f')$$, tests.id('pre_b')), 'P0001', 'Este préstamo ya no se puede pagar aquí. Actualiza la pantalla.', 'no paga préstamos ajenos');
SELECT tests.throws(format($$SELECT public.cli_transferir(repeat('x', 64), '[{"prestamo":"%s","monto":5000}]', 'f')$$, tests.id('pre_a')), 'P0001', 'Solo debes $1,220.00 de ese préstamo. Actualiza la pantalla.', 'ni más de lo que debe');
SELECT tests.throws(format($$SELECT public.cli_transferir(repeat('x', 64), '[{"prestamo":"%s","monto":-5}]', 'f')$$, tests.id('pre_a')), 'P0001', 'El monto debe ser mayor a cero', 'ni negativo');
SELECT public.cli_transferir(repeat('x', 64), jsonb_build_array(jsonb_build_object('prestamo', tests.id('pre_a'), 'monto', 400)), 'foto' || i) FROM generate_series(1, 3) i;
SELECT tests.throws(format($$SELECT public.cli_transferir(repeat('x', 64), '[{"prestamo":"%s","monto":10}]', 'f4')$$, tests.id('pre_a')), 'P0001', 'Ya mandaste 3 comprobantes. Espera a que los revisen.', 'máximo 3 por revisar');
SELECT tests.as_postgres();
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT id, foto, estado FROM cli_transferencias;
GRANT SELECT ON t, v, cfg TO authenticated;
SELECT tests.eq((SELECT sum(saldo_total) FROM amortizacion WHERE prestamo_id = tests.id('pre_a')), 1220::numeric, 'mandar el comprobante no mueve saldos');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto1'), true, tests.id('caja_b1'))$$, 'P0001', 'No se encontró la transferencia', 'otra empresa no la aprueba');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto1'), true, tests.id('caja_a1'))$$, '42501', 'Solo un administrador puede ver esto', 'un cobrador tampoco');
SELECT tests.ok(NOT public._cli_foto_mia('foto1'), 'ni abre la foto');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.ok(public._cli_foto_mia('foto1'), 'el administrador sí abre la foto');
SELECT tests.throws($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto1'), true, tests.id('caja_b1'))$$, 'P0001', 'Elige la caja donde entró el dinero', 'la caja es de su empresa');
SELECT tests.lives($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto1'), true, tests.id('caja_a1'))$$, 'la aprueba');
SELECT tests.throws($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto1'), true, tests.id('caja_a1'))$$, 'P0001', 'Esta transferencia ya se revisó', 'no se cobra dos veces');
SELECT tests.throws($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto2'), false)$$, 'P0001', 'Escribe por qué, para que el cliente lo sepa', 'rechazar pide motivo');
SELECT tests.lives($$SELECT public.app_cliente_transferencia((SELECT id FROM t WHERE foto='foto2'), false, NULL, 'No se ve el folio')$$, 'la rechaza');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT sum(saldo_total) FROM amortizacion WHERE prestamo_id = tests.id('pre_a')), 820::numeric, 'al aprobar baja el saldo');
SELECT tests.eq((SELECT saldo_total FROM amortizacion WHERE id = tests.id('cuota_a1')), 0::numeric, 'primero la cuota más vieja con su recargo');
SELECT tests.eq((SELECT format('%s|%s|%s', p.metodo_pago, p.monto_recibido::int, p.cobrador_id IS NULL) FROM pagos p JOIN cli_transferencias x ON x.pago_id = p.id), 'Transferencia|400|t', 'queda como transferencia y sin efectivo en la mano del cobrador');
SELECT tests.eq((public.cli_app(repeat('x', 64), 'inicio')->'pagos'->0->>'monto')::numeric, 400::numeric, 'el cliente ve su pago');

-- Dos préstamos en un solo pago con tarjeta
INSERT INTO prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, ruta_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado)
VALUES (md5('pre_a2')::uuid, 'PRE-0009', tests.id('emp_a'), tests.id('cli_a'), tests.id('caja_a1'), tests.id('ruta_a'), tests.id('cob_a'), tests.id('admin_a'), 500, 600, 'semanal', 'fijo', 2, 20, current_date, 'Activo');
INSERT INTO amortizacion (id, prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT md5('c2' || i)::uuid, md5('pre_a2')::uuid, tests.id('emp_a'), i, current_date + 2 + 7 * i, 250, 50, 300, 250, 50, 0, 0, 300, 'Pendiente' FROM generate_series(1, 2) i;
INSERT INTO hades_config (empresa_id, stripe_conexion_id, stripe_estado, caja_id) VALUES (tests.id('emp_a'), 'S1', 'activo', tests.id('caja_a1'))
ON CONFLICT (empresa_id) DO UPDATE SET stripe_conexion_id = 'S1', stripe_estado = 'activo', caja_id = tests.id('caja_a1');
UPDATE empresas SET moneda_codigo = 'MXN' WHERE id = tests.id('emp_a');
CREATE TEMP TABLE rep ON COMMIT DROP AS SELECT jsonb_build_array(jsonb_build_object('prestamo', tests.id('pre_a'), 'monto', 220), jsonb_build_object('prestamo', md5('pre_a2')::uuid, 'monto', 300)) AS r;
CREATE TEMP TABLE pr ON COMMIT DROP AS SELECT public.cli_cobro_preparar(repeat('x', 64), r) AS j FROM rep;
SELECT tests.eq((SELECT (j->>'monto')::numeric FROM pr), 520::numeric, 'suma los dos préstamos');
SELECT tests.throws(format($$SELECT public.cli_cobro_preparar(repeat('x', 64), '[{"prestamo":"%s","monto":5}]')$$, tests.id('pre_a')), 'P0001', 'El pago mínimo con tarjeta es de $10', 'mínimo $10');
INSERT INTO cobros_linea (id, empresa_id, prestamo_id, monto, concepto, conexion_id, cobro_id, estado, reparto, cliente_telefono)
SELECT md5('cob1')::uuid, tests.id('emp_a'), (r->0->>'prestamo')::uuid, 520, 'Pago', 'S1', 'c1', 'pendiente', r, '525551112222' FROM rep;
SELECT tests.ok(public.cobro_linea_cabe(md5('cob1')::uuid), 'el link cabe en lo que debe');
SELECT tests.ok(public.cli_cobro_mio(repeat('x', 64), md5('cob1')::uuid), 'el cobro es de este cliente');
SELECT tests.eq((SELECT jsonb_array_length(public.cli_cobro_preparar(repeat('x', 64), jsonb_build_array(r->1))->'abiertos') FROM rep), 1, 'encuentra el link abierto aunque sea del segundo préstamo');
SELECT tests.ok(public.cobro_linea_aplicar(md5('cob1')::uuid)->>'pago_id' IS NOT NULL, 'se aplica');
SELECT tests.eq(public.cobro_linea_aplicar(md5('cob1')::uuid)->>'repetido', 'true', 'una sola vez');
SELECT tests.eq((SELECT count(*) FROM pagos g WHERE g.grupo_id = (SELECT pago_id FROM cobros_linea WHERE id = md5('cob1')::uuid)), 2::bigint, 'son dos pagos en un mismo recibo');
SELECT tests.eq((SELECT sum(saldo_total) FROM amortizacion WHERE prestamo_id = md5('pre_a2')::uuid), 300::numeric, 'baja el segundo préstamo');
SELECT tests.eq((SELECT sum(saldo_total) FROM amortizacion WHERE prestamo_id = tests.id('pre_a')), 600::numeric, 'y el primero');
SELECT tests.eq((SELECT jsonb_array_length(x->'partes') FROM jsonb_array_elements(public.cli_app(repeat('x', 64), 'inicio')->'pagos') x WHERE (x->>'monto')::numeric = 520), 2, 'el cliente lo ve como un solo pago');
INSERT INTO cobros_linea (id, empresa_id, prestamo_id, monto, concepto, conexion_id, cobro_id, estado, reparto) SELECT md5('cob2')::uuid, tests.id('emp_a'), md5('pre_a2')::uuid, 350, 'Pago', 'S1', 'c2', 'pendiente', jsonb_build_array(jsonb_build_object('prestamo', md5('pre_a2')::uuid, 'monto', 350));
SELECT tests.ok(NOT public.cobro_linea_cabe(md5('cob2')::uuid), 'un link que ya no cabe se detecta');
SELECT tests.eq((public.cobro_linea_aplicar(md5('cob2')::uuid)->>'sobrante')::numeric, 50::numeric, 'si pagó de más se aplica lo que cabe');
SELECT tests.ok((SELECT revisar IS NOT NULL FROM cobros_linea WHERE id = md5('cob2')::uuid), 'y avisa para revisar el sobrante');

-- Mover el pago estando al corriente
UPDATE amortizacion SET fecha_vencimiento = current_date + 2 + num_cuota * 7 WHERE prestamo_id = tests.id('pre_a') AND status IS DISTINCT FROM 'Pagada';
UPDATE promesas_pago SET status = 'Cancelada' WHERE prestamo_id = tests.id('pre_a');
CREATE TEMP TABLE vis ON COMMIT DROP AS SELECT public.cli_app(repeat('x', 64), 'inicio')->'visita' AS j;
SELECT tests.eq((SELECT (j->>'mover')::int FROM vis), 7, 'al corriente puede mover 7 días');
SELECT tests.throws(format($$SELECT public.cli_app(repeat('x', 64), 'mover', '{"fecha":"%s"}')$$, (SELECT (j->>'fecha')::date + 8 FROM vis)), 'P0001', NULL, 'no más de 7 días');
SELECT tests.eq(public.cli_app(repeat('x', 64), 'mover', jsonb_build_object('fecha', (SELECT (j->>'fecha')::date + 3 FROM vis)))->'visita'->>'movida', 'true', 'mueve su pago');
SELECT tests.throws(format($$SELECT public.cli_app(repeat('x', 64), 'mover', '{"fecha":"%s"}')$$, (SELECT (j->>'fecha')::date + 5 FROM vis)), 'P0001', 'Este pago ya no se puede mover aquí. Escríbele a la oficina.', 'solo una vez');
SELECT tests.ok(EXISTS (SELECT 1 FROM notificaciones WHERE user_id = tests.id('cob_a') AND titulo LIKE '%movió su pago'), 'se avisa al cobrador');

-- Renovar: solo hasta lo que permite el riesgo y el nivel, y solo deja solicitud
UPDATE solicitudes_prestamo SET status = 'Rechazada' WHERE cliente_id = tests.id('cli_a');
UPDATE amortizacion SET status = 'Pagada', saldo_total = 0, saldo_capital = 0, saldo_interes = 0, saldo_mora = 0, fecha_pagada = fecha_vencimiento, fecha_vencimiento = fecha_vencimiento WHERE prestamo_id IN (tests.id('pre_a'), md5('pre_a2')::uuid);
UPDATE amortizacion SET fecha_vencimiento = current_date - 40 + num_cuota * 7, fecha_pagada = current_date - 40 + num_cuota * 7 WHERE prestamo_id = tests.id('pre_a');
UPDATE prestamos SET fecha_registro = current_date - 60, estado = 'Liquidado' WHERE id = tests.id('pre_a');
DELETE FROM pagos WHERE prestamo_id = md5('pre_a2')::uuid; DELETE FROM amortizacion WHERE prestamo_id = md5('pre_a2')::uuid; UPDATE prestamos SET estado = 'Cancelado' WHERE id = md5('pre_a2')::uuid;
CREATE TEMP TABLE ren ON COMMIT DROP AS SELECT public.cli_app(repeat('x', 64), 'inicio')->'renovar' AS j;
SELECT tests.ok((SELECT (j->>'tope')::numeric >= 100 FROM ren), 'quien pagó bien puede renovar', (SELECT j::text FROM ren));
SELECT tests.throws(format($$SELECT public.cli_app(repeat('x', 64), 'renovar', '{"monto":%s}')$$, (SELECT (j->>'tope')::numeric + 100 FROM ren)), 'P0001', NULL, 'no pide más de su tope');
SELECT tests.ok(public.cli_app(repeat('x', 64), 'renovar', '{"monto":200}')->'solicitud'->>'monto' IS NOT NULL, 'pide la renovación');
SELECT tests.eq((SELECT count(*) FROM solicitudes_prestamo WHERE cliente_id = tests.id('cli_a') AND status = 'Pendiente'), 1::bigint, 'queda una solicitud por aprobar');
SELECT tests.throws($$SELECT public.cli_app(repeat('x', 64), 'renovar', '{"monto":200}')$$, 'P0001', 'Por ahora no se puede pedir desde aquí. Escríbele a la oficina.', 'no se duplica');

-- Invitar
DELETE FROM whatsapp_config WHERE empresa_id = tests.id('emp_a'); INSERT INTO whatsapp_config (empresa_id, activo) VALUES (tests.id('emp_a'), true);
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(public.app_cliente_invitar(ARRAY[tests.id('cli_a'), tests.id('cli_b')]), 1, 'invita solo a los suyos');
SELECT tests.eq(public.app_cliente_invitar(ARRAY[tests.id('cli_a')]), 0, 'no repite el mismo día');
SELECT tests.as_postgres();

-- Cambió de teléfono o se apagó: la sesión deja de servir
UPDATE clientes SET telefono = '5550001111' WHERE id = tests.id('cli_a');
SELECT tests.throws($$SELECT public.cli_app(repeat('x', 64), 'inicio')$$, '28000', NULL, 'con otro teléfono la sesión anterior no ve nada');
UPDATE clientes SET telefono = '5551112222' WHERE id = tests.id('cli_a');
SELECT tests.eq(public.cli_app(repeat('x', 64), 'salir'), 'true'::jsonb, 'salir');
SELECT tests.throws($$SELECT public.cli_app(repeat('x', 64), 'inicio')$$, '28000', NULL, 'después de salir ya no entra');
ROLLBACK;
