-- Avisos y promociones de la app del cliente.
BEGIN;
SELECT tests.as_postgres();
INSERT INTO app_cliente (empresa_id, contratada, activa, slug) VALUES (tests.id('emp_a'), true, true, 'empresa-a'), (tests.id('emp_b'), true, true, 'empresa-b');
UPDATE clientes SET telefono = '5551112222', lada_pais = '52' WHERE id = tests.id('cli_a');
INSERT INTO cli_sesiones (token_hash, empresa_id, telefono) VALUES (public._cli_hash(repeat('x', 64)), tests.id('emp_a'), '525551112222');
INSERT INTO cli_ajustes (cliente_id, empresa_id, entro_at) VALUES (tests.id('cli_a'), tests.id('emp_a'), now());
CREATE TEMP TABLE eq ON COMMIT DROP AS SELECT jsonb_build_object('endpoint', 'https://fcm.googleapis.com/fcm/send/abc', 'p256dh', repeat('A', 87), 'auth', repeat('B', 22)) AS j;
GRANT SELECT ON eq TO anon, authenticated, service_role;

-- Aislamiento
SELECT tests.as_anon();
SELECT tests.throws($$SELECT * FROM public.cli_avisos$$, '42501', NULL, 'los avisos no se leen directo');
SELECT tests.throws($$SELECT * FROM public.cli_push_tomar()$$, '42501', NULL, 'la cola solo la toma el servidor');
SELECT tests.throws($$SELECT public.cli_avisos_diarios()$$, '42501', NULL, 'nadie dispara los avisos desde fuera');
SELECT tests.throws($$SELECT public.cli_bandeja('nada')$$, '28000', NULL, 'sin sesión no hay bandeja');
SELECT tests.eq(public.cli_bandeja(repeat('x', 64))->'push', 'null'::jsonb, 'empieza sin avisos en el teléfono');

-- Activar
SELECT tests.throws($$SELECT public.cli_bandeja(repeat('x', 64), 'activar', (SELECT j || '{"endpoint":"https://malo.com/x"}' FROM eq))$$, 'P0001', 'Este navegador no admite avisos', 'no acepta direcciones desconocidas');
SELECT tests.eq(public.cli_bandeja(repeat('x', 64), 'activar', (SELECT j FROM eq))->'push', '{"promos": null}'::jsonb, 'activa sus avisos y falta que diga si quiere promociones');

-- Lo que toca, una vez al día
SELECT tests.as_postgres();
UPDATE promesas_pago SET status = 'Cancelada' WHERE prestamo_id = tests.id('pre_a');
UPDATE amortizacion SET status = 'Pendiente', capital_pagado = 0, interes_pagado = 0, mora_pagada = 0, saldo_capital = capital, saldo_interes = interes, saldo_mora = 0, saldo_total = capital + interes, fecha_pagada = NULL,
       fecha_vencimiento = (now() AT TIME ZONE 'America/Mexico_City')::date + 1 + (num_cuota - 1) * 7 WHERE prestamo_id = tests.id('pre_a');
UPDATE prestamos SET estado = 'Activo' WHERE id = tests.id('pre_a');
SELECT tests.ok(public.cli_avisos_diarios() >= 1, 'salen los avisos del día');
SELECT tests.ok(EXISTS (SELECT 1 FROM cli_avisos WHERE tipo = 'toca' AND titulo LIKE 'Mañana te toca $%' AND por_enviar), 'avisa un día antes', (SELECT string_agg(titulo, ',') FROM cli_avisos));
SELECT public.cli_avisos_diarios();
SELECT tests.eq((SELECT count(*) FROM cli_avisos WHERE tipo = 'toca'), 1::bigint, 'no lo repite el mismo día');
DELETE FROM cli_avisos;
UPDATE amortizacion SET fecha_vencimiento = fecha_vencimiento - 2 WHERE prestamo_id = tests.id('pre_a');
SELECT public.cli_avisos_diarios();
SELECT tests.ok(EXISTS (SELECT 1 FROM cli_avisos WHERE titulo LIKE 'Tienes un pago atrasado de $%'), 'al día siguiente avisa el atraso');
DELETE FROM cli_avisos;
INSERT INTO promesas_pago (empresa_id, prestamo_id, monto_prometido, fecha_prometida, status) VALUES (tests.id('emp_a'), tests.id('pre_a'), 100, (now() AT TIME ZONE 'America/Mexico_City')::date + 3, 'Pendiente');
SELECT public.cli_avisos_diarios();
SELECT tests.eq((SELECT count(*) FROM cli_avisos WHERE tipo = 'toca'), 0::bigint, 'si prometió otro día no lo molesta');
UPDATE promesas_pago SET status = 'Cancelada' WHERE prestamo_id = tests.id('pre_a');

-- Enviar: toma, reintenta y olvida equipos caducos
SELECT public._cli_avisar(tests.id('emp_a'), '525551112222', 'x', 'toca', 'Hola', 'Texto', 'pagar');
SELECT tests.as_service();
CREATE TEMP TABLE tom ON COMMIT DROP AS SELECT * FROM public.cli_push_tomar();
SELECT tests.eq((SELECT link || '|' || letra FROM tom), '/c/empresa-a/pagar|E', 'llega armado con la marca de la empresa');
SELECT tests.eq((SELECT count(*) FROM public.cli_push_tomar()), 0::bigint, 'no se manda dos veces');
SELECT public.cli_push_listo((SELECT array_agg(aviso) FROM tom), '{}', '{}');
SELECT tests.as_postgres();
SELECT tests.ok((SELECT NOT por_enviar AND enviado_at IS NOT NULL FROM cli_avisos WHERE clave = 'x'), 'queda enviado');
DELETE FROM cli_avisos;

-- Pago: sale al cerrar la operación, con recibo
SELECT tests.as_postgres();
INSERT INTO pagos (id, prestamo_id, empresa_id, monto_recibido, fecha_pago, metodo_pago) VALUES (md5('pg1')::uuid, tests.id('pre_a'), tests.id('emp_a'), 100, (now() AT TIME ZONE 'America/Mexico_City')::date, 'Efectivo'), (md5('pg2')::uuid, tests.id('pre_a'), tests.id('emp_a'), 50, (now() AT TIME ZONE 'America/Mexico_City')::date, 'Efectivo');
UPDATE pagos SET grupo_id = md5('pg1')::uuid WHERE id IN (md5('pg1')::uuid, md5('pg2')::uuid);
SET CONSTRAINTS ALL IMMEDIATE;
SELECT tests.eq((SELECT string_agg(titulo, ',') FROM cli_avisos WHERE tipo = 'pago'), 'Recibimos tu pago de $150', 'un cobro repartido da un solo aviso');
SELECT tests.ok((SELECT link LIKE 'recibo/%' FROM cli_avisos WHERE tipo = 'pago'), 'y abre su recibo');
SET CONSTRAINTS ALL DEFERRED;

-- Solicitud y transferencia
INSERT INTO cli_transferencias (id, empresa_id, cliente_id, telefono, monto, reparto, foto) VALUES (md5('tr')::uuid, tests.id('emp_a'), tests.id('cli_a'), '525551112222', 80, '[]', 'f1');
UPDATE cli_transferencias SET estado = 'rechazada', motivo = 'No se ve la foto' WHERE id = md5('tr')::uuid;
SELECT tests.eq((SELECT mensaje FROM cli_avisos WHERE tipo = 'transferencia'), 'No se ve la foto', 'le dice por qué no se aceptó');

-- Voy en camino
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public._cli_ruta(tests.id('cli_a'))->>'camino', 'false', 'todavía no avisa');
SELECT tests.lives($$SELECT public.cli_en_camino(tests.id('cli_a'))$$, 'el cobrador avisa que va');
SELECT tests.eq(public._cli_ruta(tests.id('cli_a'))->>'camino', 'true', 'y queda marcado');
SELECT tests.throws($$SELECT public.cli_en_camino(tests.id('cli_b'))$$, 'P0001', 'Este cliente no usa la app', 'no a clientes de otra empresa');
SELECT tests.throws($$SELECT public.app_cliente_promos()$$, '42501', NULL, 'un cobrador no manda promociones');

-- Promociones
SELECT tests.as_postgres();
CREATE TEMP TABLE pr ON COMMIT DROP AS SELECT '{"titulo":"Préstamos sin aval","mensaje":"Esta semana hasta $5,000","foto":"","boton":"prestamo","publico":"todos","ruta":"","vence":""}'::jsonb AS j;
GRANT SELECT ON pr TO authenticated;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(public.app_cliente_promos()->'publico'->'todos', '[1, 0]'::jsonb, 'una persona usa la app y todavía no acepta promociones');
SELECT tests.throws($$SELECT public.app_cliente_promo_enviar((SELECT j || '{"titulo":""}' FROM pr))$$, 'P0001', 'El título lleva de 3 a 50 letras', 'pide título');
SELECT tests.throws($$SELECT public.app_cliente_promo_enviar((SELECT j || jsonb_build_object('foto', tests.id('emp_b') || '/' || tests.id('emp_b') || '.webp') FROM pr))$$, 'P0001', 'Vuelve a subir la foto', 'no usa fotos de otra empresa');
SELECT tests.as_postgres();
-- El horario depende de la hora en que corre la prueba.
DO $$ DECLARE d text := pg_get_functiondef('public.app_cliente_promo_enviar(jsonb)'::regprocedure); BEGIN
  PERFORM tests.ok(position('NOT BETWEEN 8 AND 20' IN d) > 0, 'solo de día');
  EXECUTE replace(d, 'NOT BETWEEN 8 AND 20', 'NOT BETWEEN 0 AND 23');
END $$;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT public.app_cliente_promo_enviar((SELECT j || '{"publico":"terminaron"}' FROM pr))$$, 'P0001', 'Nadie de ese grupo usa la app todavía', 'grupo vacío');
SELECT tests.eq(public.app_cliente_promo_enviar((SELECT j FROM pr)), 1, 'manda la promoción');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT por_enviar FROM cli_avisos WHERE tipo = 'promo'), false, 'sin su permiso no suena, solo se ve en la app');
SELECT tests.as_anon();
SELECT tests.eq(public.cli_bandeja(repeat('x', 64), 'promos', '{"si":true}')->'push'->>'promos', 'true', 'acepta promociones');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(public.app_cliente_promo_enviar((SELECT j || '{"titulo":"Segunda"}' FROM pr)), 1, 'una segunda');
SELECT tests.throws($$SELECT public.app_cliente_promo_enviar((SELECT j FROM pr))$$, 'P0001', NULL, 'máximo dos al día');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT por_enviar FROM cli_avisos WHERE titulo = 'Segunda'), true, 'con su permiso sí suena');
CREATE TEMP TABLE ids ON COMMIT DROP AS SELECT id, titulo FROM cli_promos; GRANT SELECT ON ids TO anon, authenticated;
SELECT tests.as_anon();
SELECT public.cli_bandeja(repeat('x', 64), 'tocar', (SELECT jsonb_build_object('id', id) FROM ids WHERE titulo = 'Segunda'));
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.ok((SELECT (x->>'abrieron')::int = 1 AND (x->>'tocaron')::int = 1 FROM jsonb_array_elements(public.app_cliente_promos()->'promos') x WHERE x->>'titulo' = 'Segunda'), 'cuenta quién la abrió');
SELECT tests.lives($$SELECT public.app_cliente_promo_quitar((SELECT id FROM ids WHERE titulo = 'Segunda'))$$, 'la quita');
SELECT tests.as_anon();
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.cli_bandeja(repeat('x', 64))->'avisos') x WHERE x->>'titulo' = 'Segunda'), 0::bigint, 'y el cliente ya no la ve');
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.cli_bandeja(repeat('x', 64), 'leer')->'avisos') x WHERE NOT (x->>'leido')::boolean), 0::bigint, 'marca todo leído');
SELECT tests.as_postgres();
SELECT public.cli_app(repeat('x', 64), 'salir');
SELECT tests.eq((SELECT count(*) FROM cli_push), 0::bigint, 'al salir ese teléfono deja de recibir');
ROLLBACK;
