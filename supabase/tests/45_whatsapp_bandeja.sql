-- Bandeja de WhatsApp: a quién le toca cada número, quién ve cada chat, y qué puede consultar y gastar el asistente.
BEGIN;
SELECT tests.as_postgres();
UPDATE public.profiles SET telefono = '55 5000 1111' WHERE id = tests.id('admin_a');
UPDATE public.profiles SET telefono = '+52 1 55 5000 2222' WHERE id = tests.id('cob_a');
INSERT INTO public.hades_config (empresa_id, perfil_id) VALUES (tests.id('emp_a'), 'P-A'), (tests.id('emp_b'), 'P-B');

-- ── Números ──
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[{"id":"W1","numero":"525511110001","estado":"activo"},{"id":"W2","numero":"525511110002","estado":"activo"}]');
SELECT public.wa_sincronizar_numeros(tests.id('emp_b'), '[{"id":"WB","numero":"525522220001","estado":"activo"}]');
SELECT tests.eq((SELECT array_agg(conexion_id) FROM public.wa_numeros WHERE principal AND empresa_id = tests.id('emp_a')), ARRAY['W1'], 'un solo principal');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT count(*) FROM public.wa_numeros), 2::bigint, 'el admin solo ve los números de su empresa');
SELECT tests.lives(format($$SELECT public.wa_numero_guardar((SELECT id FROM public.wa_numeros WHERE conexion_id = 'W2'), 'Ruta Norte', %L, false, true)$$, tests.id('cob_a')), 'asigna el número a un cobrador');
SELECT tests.throws(format($$SELECT public.wa_numero_guardar((SELECT id FROM public.wa_numeros WHERE conexion_id = 'W1'), 'x', %L, true, true)$$, tests.id('cob_a')), 'P0001', NULL, 'un cobrador no puede tener dos números');
SELECT tests.throws(format($$SELECT public.wa_numero_guardar((SELECT id FROM public.wa_numeros WHERE conexion_id = 'W1'), 'x', %L, true, true)$$, tests.id('cob_b')), 'P0001', NULL, 'ni asignarse a alguien de otra empresa');
SELECT tests.throws($$UPDATE public.wa_numeros SET cobrador_id = NULL$$, '42501', NULL, 'la tabla no se escribe directo');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT array_agg(conexion_id) FROM public.wa_numeros), ARRAY['W2'], 'el cobrador solo ve su número');
SELECT tests.throws($$SELECT public.wa_numero_guardar((SELECT id FROM public.wa_numeros LIMIT 1), 'x', NULL, true, true)$$, '42501', NULL, 'el cobrador no cambia números');

SELECT tests.as_postgres();
SELECT tests.eq(public.wa_numero_para(tests.id('emp_a'), '5551112222')->>'conexion_id', 'W2', 'el cliente recibe desde el número de su cobrador');
SELECT tests.eq(public.wa_numero_para(tests.id('emp_a'), '5599998888', tests.id('pago_a1'))->>'conexion_id', 'W2', 'también por el pago de referencia');
SELECT tests.eq(public.wa_numero_para(tests.id('emp_a'), '5599998888')->>'conexion_id', 'W1', 'quien no tiene cobrador, desde el principal');
SELECT tests.eq(public.wa_numero_para(tests.id('emp_c'), '5599998888'), NULL::jsonb, 'empresa sin números');
SAVEPOINT caido;
UPDATE public.wa_numeros SET estado = 'desconectado' WHERE conexion_id = 'W2';
SELECT tests.eq(public.wa_numero_para(tests.id('emp_a'), '5551112222')->>'conexion_id', 'W1', 'si el número del cobrador se cae, sale del principal');
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[{"id":"W1","numero":"525511110001","estado":"activo"},{"id":"W9","numero":"+52 1 55 1111 0002","estado":"activo"}]');
SELECT tests.eq((SELECT nombre || '|' || (cobrador_id = tests.id('cob_a')) FROM public.wa_numeros WHERE conexion_id = 'W9'), 'Ruta Norte|true', 'al reconectar conserva nombre, cobrador y chats');
ROLLBACK TO caido;

-- ── Mensajes ──
CREATE FUNCTION pg_temp.entra(con text, tel text, txt text, ext text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.wa_guardar_mensaje(jsonb_build_object('conexion_id', con, 'telefono', tel, 'direccion', 'entrante', 'texto', txt, 'externo_id', ext, 'origen', 'cliente', 'nombre', 'Perfil WA', 'creado_en', clock_timestamp())) $$;
CREATE TEMP TABLE t AS SELECT pg_temp.entra('W2', '5215551112222', 'Hola, ¿cuánto debo?', 'm1') AS cli, pg_temp.entra('W1', '525550001111', '¿Cómo vamos?', 'm2') AS due,
  pg_temp.entra('W2', '525550002222', '¿Quién me falta?', 'm3') AS cob, pg_temp.entra('W1', '525577776666', 'Info', 'm4') AS otro;
GRANT SELECT ON t TO authenticated;
SELECT tests.eq((SELECT array_agg(tipo || ':' || nombre ORDER BY tipo, nombre) FROM public.wa_conversaciones), ARRAY['cliente:Cliente A', 'desconocido:Perfil WA', 'equipo:Admin A', 'equipo:Cobrador A'], 'reconoce quién escribe');
SELECT tests.eq((SELECT pg_temp.entra('W2', '5215551112222', 'Hola, ¿cuánto debo?', 'm1')->>'nuevo'), 'false', 'un aviso repetido no duplica el mensaje');
SELECT tests.eq((SELECT cli->>'contestar' FROM t), 'false', 'sin asistente contratado no contesta la IA');
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE user_id = tests.id('cob_a') AND titulo = 'Mensaje de Cliente A'), 1::bigint, 'avisa al cobrador dueño del número');
SELECT tests.eq(public.wa_numero_para(tests.id('emp_a'), '5551112222')->>'ventana', 'true', 'la ventana de 24 h se abre en ese número');
SELECT tests.eq(pg_temp.entra('NO', '5215551112222', 'x', 'm9')->>'error', 'numero', 'un número desconocido no guarda nada');
SELECT public.wa_guardar_mensaje('{"conexion_id":"W2","telefono":"5551112222","direccion":"saliente","texto":"Recibo","externo_id":"s1","origen":"sistema"}');
SELECT public.wa_estado('s1', 'leido'), public.wa_estado('s1', 'entregado');
SELECT tests.eq((SELECT estado FROM public.wa_mensajes WHERE externo_id = 's1'), 'leido', 'un aviso atrasado no regresa el estado');

-- ── Quién ve qué ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT array_agg(nombre ORDER BY nombre) FROM public.wa_conversaciones), ARRAY['Cliente A', 'Cobrador A'], 'el cobrador ve los chats de su número y el suyo con el asistente');
SELECT tests.eq((SELECT count(*) FROM public.wa_mensajes), 3::bigint, 'y solo esos mensajes');
SELECT tests.throws(format($$SELECT public.wa_accion(%L, 'tomar')$$, (SELECT due->>'conversacion_id' FROM t)), '42501', NULL, 'no toma chats ajenos');
SELECT tests.throws(format($$SELECT public.wa_ficha(%L)$$, (SELECT due->>'conversacion_id' FROM t)), '42501', NULL, 'ni ve su ficha');
SELECT tests.eq((SELECT jsonb_array_length(public.wa_ficha((cli->>'conversacion_id')::uuid)->'creditos') FROM t), 1, 'la ficha trae el crédito del cliente');
SELECT tests.lives(format($$SELECT public.wa_accion(%L, 'tomar')$$, (SELECT cli->>'conversacion_id' FROM t)), 'toma el chat de su cliente');
SELECT tests.throws($$SELECT public.wa_guardar_mensaje('{}')$$, '42501', NULL, 'el navegador no guarda mensajes');
SELECT tests.throws(format($$SELECT public.wa_ia_equipo(%L, 'resumen')$$, tests.id('admin_a')), '42501', NULL, 'ni consulta como otro usuario');
SELECT tests.throws($$SELECT costo_usd FROM public.wa_ia_uso$$, '42501', NULL, 'el costo no se muestra a la empresa');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((SELECT array_agg(nombre) FROM public.wa_conversaciones), ARRAY['Cliente A'], 'el supervisor ve los de sus cobradores, no lo que preguntan al asistente');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM public.wa_conversaciones) + (SELECT count(*) FROM public.wa_mensajes), 0::bigint, 'otra empresa no ve nada');
SELECT tests.throws(format($$SELECT public.wa_abrir(%L)$$, tests.id('cli_a')), '42501', NULL, 'ni abre chats con clientes ajenos');
SELECT tests.as_anon();
SELECT tests.throws($$SELECT * FROM public.wa_mensajes$$, '42501', NULL, 'sin sesión no hay acceso');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public.wa_abrir(tests.id('cli_a')), (SELECT (cli->>'conversacion_id')::uuid FROM t), 'abrir el chat encuentra el que ya existe');

-- ── Asistente ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT public.wa_ia_guardar('{"activa":true}')$$, 'P0001', NULL, 'sin contratarlo no se enciende');
SELECT tests.throws(format($$SELECT public.admin_wa_ia_guardar(%L, true, 500, 0)$$, tests.id('emp_a')), '42501', NULL, 'la empresa no se lo activa sola');
SELECT tests.as_user(tests.id('super'));
SELECT public.admin_wa_ia_guardar(tests.id('emp_a'), true, 2, 690), public.admin_wa_ia_modelo('x', 4, 0.2, 20);
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives($$SELECT public.wa_ia_guardar('{"activa":true,"tono":"directo"}')$$, 'contratado, la empresa lo enciende');
SELECT tests.as_postgres();
SELECT tests.eq(pg_temp.entra('W2', '5551112222', '¿Hola?', 'm5')->>'contestar', 'false', 'mientras una persona atiende, la IA calla');
UPDATE public.wa_conversaciones SET ultima_persona_at = now() - interval '13 hours' WHERE telefono = '525551112222';
CREATE TEMP TABLE u AS SELECT pg_temp.entra('W2', '5551112222', '¿Y mi saldo?', 'm6') AS j;
SELECT tests.eq((SELECT j->>'contestar' FROM u), 'true', 'a las 12 horas sin contestar vuelve la IA');
CREATE TEMP TABLE v AS SELECT public.wa_ia_turno((j->>'conversacion_id')::uuid, (j->>'mensaje_id')::uuid) AS a, NULL::jsonb AS b FROM u;
SELECT tests.eq((SELECT (a->>'tipo') || '|' || (a#>>'{historial,-1,texto}') FROM v), 'cliente|¿Y mi saldo?', 'el turno lleva la conversación');
SELECT tests.eq((SELECT public.wa_ia_turno((j->>'conversacion_id')::uuid, (j->>'mensaje_id')::uuid)->>'no' FROM u), 'ya se atendió', 'el mismo mensaje no se contesta dos veces');
SELECT public.wa_ia_anotar(tests.id('emp_a'), true, 1000000, 0, 100000);
SELECT tests.eq((SELECT respuestas || '|' || costo_usd::numeric(9,2) FROM public.wa_ia_uso), '1|6.00', 'cuenta la respuesta y su costo');
SELECT tests.ok(public.wa_ia_apartar(tests.id('emp_a')), 'queda una respuesta');
SELECT tests.ok(NOT public.wa_ia_apartar(tests.id('emp_a')) AND NOT public.wa_ia_apartar(tests.id('emp_a')), 'pasado el límite ya no contesta');
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'El asistente llegó a su límite' AND user_id = tests.id('admin_a')), 1::bigint, 'y avisa una sola vez');
SELECT public.wa_ia_anotar(tests.id('emp_a'), false, 0, 0, 0);
SELECT tests.ok(public.wa_ia_apartar(tests.id('emp_a')), 'una falla no se cobra');

-- Consultas del cliente: solo lo suyo, y con nombre si comparte teléfono.
SELECT tests.eq((SELECT (public.wa_ia_cliente(tests.id('emp_a'), '525551112222')#>>'{creditos,0,folio}')), 'PRE-0001', 'el cliente ve su crédito');
SELECT tests.eq(public.wa_ia_cliente(tests.id('emp_b'), '525551112222')->>'error', 'Este teléfono no está registrado', 'en otra empresa no hay nada que contarle');
UPDATE public.clientes SET nombre_completo = 'María Pérez Soto' WHERE id = tests.id('cli_a');
INSERT INTO public.clientes (empresa_id, id_cliente, nombre_completo, telefono) VALUES (tests.id('emp_a'), 'CLI-0099', 'Juan Pérez Soto', '+52 5551112222');
SELECT tests.ok(public.wa_ia_cliente(tests.id('emp_a'), '525551112222') ? 'error' AND public.wa_ia_cliente(tests.id('emp_a'), '525551112222', 'Perez Soto') ? 'error'
            AND public.wa_ia_cliente(tests.id('emp_a'), '525551112222', 'Ana Gómez') ? 'error', 'teléfono compartido: no da datos sin el nombre exacto');
SELECT tests.eq(jsonb_array_length(public.wa_ia_cliente(tests.id('emp_a'), '525551112222', 'maria perez soto')->'creditos'), 1, 'con el nombre correcto, sí');

-- Consultas del equipo: cada quien con su cartera y sus permisos.
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado)
VALUES (md5('otro')::uuid, 'PRE-0077', tests.id('emp_a'), (SELECT id FROM public.clientes WHERE id_cliente = 'CLI-0099'), tests.id('caja_a1'), 1000, 1200, 'semanal', 'fijo', 1, 20, '2026-09-01', 'Activo');
INSERT INTO public.amortizacion (prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
VALUES (md5('otro')::uuid, tests.id('emp_a'), 1, '2026-09-08', 1000, 200, 1200, 1000, 200, 0, 0, 1200, 'Vencida');
SELECT tests.eq((public.wa_ia_equipo(tests.id('admin_a'), 'resumen')->>'creditos_activos')::int, 2, 'el dueño ve toda la cartera');
SELECT tests.eq((public.wa_ia_equipo(tests.id('cob_a'), 'resumen')->>'creditos_activos')::int, 1, 'el cobrador solo la suya');
SELECT tests.eq((public.wa_ia_equipo(tests.id('cob_a'), 'pendientes', '{"filtro":"atrasados"}')#>>'{lista,0,cliente}'), 'María Pérez Soto', 'sus atrasados');
SELECT tests.eq(jsonb_array_length(public.wa_ia_equipo(tests.id('cob_a'), 'cliente', '{"texto":"Juan Pérez"}')->'clientes'), 0, 'no encuentra clientes de otros');
SELECT tests.eq(jsonb_array_length(public.wa_ia_equipo(tests.id('admin_a'), 'cliente', '{"texto":"juan pérez"}')->'clientes'), 1, 'el dueño sí, sin importar acentos');
SELECT tests.eq(jsonb_array_length(public.wa_ia_equipo(tests.id('admin_a'), 'cliente', '{"texto":"Cliente B"}')->'clientes'), 0, 'nunca los de otra empresa');
SELECT tests.ok(public.wa_ia_equipo(tests.id('cob_a'), 'prestar') ? 'error' AND public.wa_ia_equipo(tests.id('admin_a'), 'prestar') ? 'clientes', 'la calificación solo para quien tiene permiso');
SELECT tests.ok(public.wa_ia_equipo(tests.id('sinemp'), 'resumen') ? 'error', 'sin empresa no hay consultas');
SELECT tests.eq(coalesce(current_setting('request.jwt.claim.sub', true), ''), '', 'no deja puesta la identidad de nadie');

-- Pase a persona: avisa una vez y no apaga al asistente.
SELECT tests.ok(public.wa_pasar((j->>'conversacion_id')::uuid, 'Pide descuento', 'Con gusto lo reviso') AND NOT public.wa_pasar((j->>'conversacion_id')::uuid, 'Insiste', NULL), 'solo el primer pase avisa') FROM u;
SELECT tests.eq((SELECT atiende || '|' || sugerencia FROM public.wa_conversaciones WHERE telefono = '525551112222'), 'ia|Con gusto lo reviso', 'la IA sigue y queda la respuesta sugerida');
SELECT public.wa_guardar_mensaje(jsonb_build_object('numero_id', (SELECT id FROM public.wa_numeros WHERE conexion_id = 'W2'), 'telefono', '5551112222', 'direccion', 'saliente', 'texto', 'Yo te atiendo', 'externo_id', 'p1', 'origen', 'celular'));
SELECT tests.eq((SELECT atiende || '|' || espera_persona || '|' || no_leidos FROM public.wa_conversaciones WHERE telefono = '525551112222'), 'persona|false|0', 'contestar desde el celular también lo toma');
SELECT * FROM (SELECT 1) fin;
ROLLBACK;
