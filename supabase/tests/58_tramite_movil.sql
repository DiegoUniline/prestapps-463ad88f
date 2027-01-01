-- Continuar en el celular: enlace de un solo uso, fotos, firma y expediente.
BEGIN;
SELECT tests.as_postgres();
CREATE FUNCTION pg_temp.p() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000005801'::uuid $$;
UPDATE public.clientes SET telefono = '5512345678', dni = 'IDMEX1', direccion = 'Calle 1' WHERE id = tests.id('cli_a');
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, ruta_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, fecha_primer_pago, cuota_calculada, estado, tipo_mora, valor_mora, notas)
VALUES (pg_temp.p(), 'PRE-5801', tests.id('emp_a'), tests.id('cli_a'), tests.id('caja_a1'), tests.id('ruta_a'), tests.id('cob_a'), tests.id('admin_a'), 2000, 2600, 'semanal', 'fijo', 2, 30, '2027-01-04', '2027-01-11', 1300, 'Activo', 'fijo', 10, 'Entrega en casa');
INSERT INTO public.amortizacion (prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT pg_temp.p(), tests.id('emp_a'), k, '2027-01-04'::date + 7 * k, 1000, 300, 1300, 1000, 300, 0, 0, 1300, 'Pendiente' FROM generate_series(1, 2) k;
INSERT INTO public.empresa_config (empresa_id) SELECT tests.id('emp_a') WHERE NOT EXISTS (SELECT 1 FROM public.empresa_config WHERE empresa_id = tests.id('emp_a'));
UPDATE public.empresa_config SET contrato_plantilla = E'Yo, {{cliente_nombre}}, debo {{monto_total_pagar}}.\n\nEl presente contrato se firma en la ciudad de ______________ a los ____ días del mes de ______________ del año ________.\n\n{{notas}}', contrato_campos = '{"firma_empresa": false}', pagare_plantilla = NULL, pagare_activo = true WHERE empresa_id = tests.id('emp_a');
CREATE TEMP TABLE t (n text PRIMARY KEY, j jsonb); GRANT ALL ON t TO authenticated, service_role;
CREATE FUNCTION pg_temp.tok(x text) RETURNS text LANGUAGE sql AS $$ SELECT j->>'token' FROM t WHERE n = x $$;
CREATE FUNCTION pg_temp.ide(x text) RETURNS uuid LANGUAGE sql AS $$ SELECT (j->>'id')::uuid FROM t WHERE n = x $$;
CREATE FUNCTION pg_temp.s(x text) RETURNS text LANGUAGE sql AS $$ SELECT repeat(x, 40) $$;

-- ── Crear ──
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws($$SELECT public.tramite_crear(tests.id('cli_a'), NULL, '[{"tipo": "selfie"}]', false)$$, '42501', NULL, 'otra empresa no crea enlaces de este cliente');
SELECT tests.eq(public.expediente_ver(tests.id('cli_a')), '[]'::jsonb, 'ni ve su expediente');
SELECT tests.throws($$SELECT public.contrato_texto(pg_temp.p())$$, '42501', NULL, 'ni lee su contrato');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws($$SELECT public.tramite_crear(tests.id('cli_a'), NULL, '[]', false)$$, 'P0001', '%al menos una%', 'hay que pedir algo');
SELECT tests.throws($$SELECT public.tramite_crear(tests.id('cli_a'), NULL, '[]', true)$$, 'P0001', '%hace falta un préstamo%', 'sin préstamo no hay qué firmar');
SELECT tests.throws($$SELECT public.tramite_crear(tests.id('cli_a'), pg_temp.p(), '[{"tipo": "otra"}]', false)$$, 'P0001', '%al menos una%', 'ignora fotos que no existen');
INSERT INTO t SELECT 'viejo', public.tramite_crear(tests.id('cli_a'), pg_temp.p(), '[{"tipo": "selfie"}]', false);
SELECT tests.as_user(tests.id('cob_a'));
INSERT INTO t SELECT 'uno', public.tramite_crear(tests.id('cli_a'), pg_temp.p(), '[{"tipo": "fachada", "obligatorio": false}, {"tipo": "ine_frente"}]', true);
SELECT tests.eq(length(pg_temp.tok('uno')), 32, 'el cobrador del cliente sí puede crear uno');
SELECT tests.eq(public.tramite_estado(pg_temp.ide('viejo'))->>'estado', 'cancelado', 'el enlace nuevo deja sin efecto el anterior');
SELECT tests.eq(public.contrato_texto(pg_temp.p())->>'texto' LIKE 'Yo, %, debo $2,600.00.%en la ciudad de ____%Entrega en casa', true, 'el PDF de siempre usa la plantilla de la empresa');
SELECT tests.throws($$SELECT * FROM public.tramites_movil$$, '42501', NULL, 'la tabla no se lee directo');
SELECT tests.throws($$SELECT public.tramite_abrir('x', 'y')$$, '42501', NULL, 'las funciones del celular solo las llama el servidor');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.tramites_movil WHERE token_hash = pg_temp.tok('uno')), 0::bigint, 'el enlace no se guarda en claro');

-- ── Abrir ──
SELECT tests.eq(public.tramite_ver(pg_temp.tok('uno'), pg_temp.s('a'))->>'estado', 'pendiente', 'la vista previa no gasta el enlace');
SELECT tests.throws($$SELECT public.tramite_foto(pg_temp.tok('uno'), pg_temp.s('a'), 'ine_frente', NULL, NULL)$$, 'P0001', NULL, 'sin abrirlo no se suben fotos');
INSERT INTO t SELECT 'ab', public.tramite_abrir(pg_temp.tok('uno'), pg_temp.s('a'));
SELECT tests.eq((SELECT j->'pasos' FROM t WHERE n = 'ab'), '[{"tipo": "ine_frente", "obligatorio": true}, {"tipo": "fachada", "obligatorio": false}]'::jsonb, 'las fotos salen en su orden');
SELECT tests.eq((SELECT j->'documento'->>'texto' FROM t WHERE n = 'ab') LIKE '%se firma de forma electrónica el __/__/____.%Entrega en casa', true, 'sin renglones en blanco');
SELECT tests.eq((SELECT j->'documento'->>'pagare' FROM t WHERE n = 'ab') LIKE 'Debo y pagaré incondicionalmente%$2,600.00, en 2 pagos de $1,300.00%el 11/01/2027 y el último el 18/01/2027%', true, 'el pagaré lleva sus datos');
SELECT tests.eq((SELECT (j->'documento'->>'texto') || (j->'documento'->>'pagare') FROM t WHERE n = 'ab') ~ '\{\{', false, 'no quedan campos sin llenar');
SELECT tests.eq((SELECT j->'documento'->'cuotas'->1 FROM t WHERE n = 'ab'), '[2, "18/01/2027", "$1,000.00", "$300.00", "$1,300.00"]'::jsonb, 'y la tabla de pagos');
SELECT tests.eq(public.tramite_abrir(pg_temp.tok('uno'), pg_temp.s('a'))->>'estado', 'abierto', 'el mismo celular puede volver a entrar');
SELECT tests.throws($$SELECT public.tramite_abrir(pg_temp.tok('uno'), pg_temp.s('b'))$$, 'P0001', '%otro celular%', 'otro celular ya no entra');
SELECT tests.eq(public.tramite_ver(pg_temp.tok('uno'), pg_temp.s('b'))->>'estado', 'otro', 'y se le explica');
SELECT tests.throws($$SELECT public.tramite_abrir(pg_temp.tok('viejo'), pg_temp.s('a'))$$, 'P0001', '%ya no sirve%', 'el cancelado no abre');
SELECT tests.eq(public.tramite_ver('nada', 'x'), NULL::jsonb, 'un enlace inventado no dice nada');

-- ── Fotos y firma ──
SELECT tests.throws($$SELECT public.tramite_firmar(pg_temp.tok('uno'), pg_temp.s('a'), '{"trazos": []}')$$, 'P0001', '%Falta una foto%', 'no firma sin las fotos obligatorias');
SELECT tests.throws($$SELECT public.tramite_foto(pg_temp.tok('uno'), pg_temp.s('a'), 'selfie', 'r/0', 'h')$$, 'P0001', '%no se pidió%', 'no acepta fotos que no se pidieron');
SELECT public.tramite_foto(pg_temp.tok('uno'), pg_temp.s('a'), 'ine_frente', 'r/1', 'h1');
SELECT tests.eq(public.tramite_foto(pg_temp.tok('uno'), pg_temp.s('a'), 'ine_frente', 'r/2', 'h2')->>'anterior', 'r/1', 'repetir la foto reemplaza la anterior');
SELECT tests.throws($$SELECT public.tramite_firmar(pg_temp.tok('uno'), pg_temp.s('a'), NULL)$$, 'P0001', '%Falta tu firma%', 'no termina sin firma');
SELECT tests.throws($$SELECT public.tramite_terminar(pg_temp.tok('uno'), pg_temp.s('a'), 'r/3', 'h3', NULL)$$, 'P0001', '%Falta tu firma%', 'tampoco saltándose el paso');
-- El préstamo cambia después de crear el enlace: se firma lo que se leyó.
UPDATE public.prestamos SET monto_total_pagar = 9999 WHERE id = pg_temp.p();
INSERT INTO t SELECT 'fi', public.tramite_firmar(pg_temp.tok('uno'), pg_temp.s('a'), '{"trazos": [[1, 1, 9, 9]], "fecha": "1999-01-01"}');
SELECT tests.eq((SELECT j->'documento' FROM t WHERE n = 'fi'), (SELECT j->'documento' FROM t WHERE n = 'ab'), 'firma exactamente el documento que leyó');
SELECT tests.eq((SELECT (j->'firma'->>'fecha')::timestamptz > now() - interval '1 minute' FROM t WHERE n = 'fi'), true, 'la hora la pone el servidor');
SELECT tests.eq((SELECT j->'fotos'->0->>'hash' || jsonb_array_length(j->'fotos') FROM t WHERE n = 'fi'), 'h21', 'con el sello de sus fotos');
INSERT INTO public.whatsapp_config (empresa_id, activo) SELECT tests.id('emp_a'), true WHERE NOT EXISTS (SELECT 1 FROM public.whatsapp_config WHERE empresa_id = tests.id('emp_a'));
UPDATE public.whatsapp_config SET activo = true WHERE empresa_id = tests.id('emp_a');
INSERT INTO t SELECT 'te', public.tramite_terminar(pg_temp.tok('uno'), pg_temp.s('a'), 'r/3.pdf', 'h3', 'https://x/y.pdf');
SELECT tests.eq((SELECT length(j->>'codigo') FROM t WHERE n = 'te'), 20, 'queda terminado con su código');
SELECT tests.eq((public.tramite_terminar(pg_temp.tok('uno'), pg_temp.s('a'), 'r/4.pdf', 'h4', NULL)->>'repetido')::boolean, true, 'terminar dos veces no lo duplica');
SELECT tests.eq((public.tramite_firmar(pg_temp.tok('uno'), pg_temp.s('a'), '{"trazos": []}')->>'terminado')::boolean, true, 'ni cambia la firma');
SELECT tests.throws($$SELECT public.tramite_foto(pg_temp.tok('uno'), pg_temp.s('a'), 'ine_frente', 'r/9', 'h9')$$, 'P0001', '%ya se terminó%', 'ni las fotos');
SELECT tests.eq((SELECT media_tipo || '|' || media_nombre || '|' || telefono FROM public.whatsapp_cola WHERE clave = 'firma:' || pg_temp.ide('uno')), 'file|contrato-firmado-PRE-5801.pdf|525512345678', 'se encola la copia del cliente');
SELECT tests.eq((SELECT titulo FROM public.notificaciones WHERE user_id = tests.id('cob_a') AND tipo = 'tramite'), 'Contrato firmado', 'avisa a quien lo pidió');

-- ── Expediente y comprobante ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT string_agg(x->>'tipo', ',' ORDER BY x->>'tipo') FROM jsonb_array_elements(public.expediente_ver(tests.id('cli_a'))) x), 'contrato,ine_frente', 'queda en el expediente');
SELECT tests.eq(public.tramite_estado(pg_temp.ide('uno'))->>'pdf', 'r/3.pdf', 'la computadora ve el contrato');
SELECT tests.eq(public._expediente_mio('r/3.pdf'), true, 'y puede abrir el archivo');
SELECT tests.throws($$SELECT public.expediente_borrar((SELECT (x->>'id')::uuid FROM jsonb_array_elements(public.expediente_ver(tests.id('cli_a'))) x WHERE x->>'tipo' = 'contrato'))$$, NULL, NULL, 'el contrato firmado no se borra');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(public._expediente_mio('r/3.pdf'), false, 'otra empresa no');
SELECT tests.eq(public.tramite_estado(pg_temp.ide('uno')), NULL::jsonb, 'ni ve el trámite');
SELECT tests.as_postgres();
SELECT tests.eq(public.firma_publica((SELECT j->>'codigo' FROM t WHERE n = 'te')) ?| ARRAY['ruta', 'dni', 'direccion'], false, 'sin datos personales');
SELECT tests.eq(public.firma_publica((SELECT j->>'codigo' FROM t WHERE n = 'te'))->>'monto', '$2,600.00', 'con el monto firmado');
SELECT tests.eq(public.firma_publica('XX'), NULL::jsonb, 'un código inventado no existe');
SELECT tests.eq(has_function_privilege('anon', 'public.firma_publica(text)', 'execute') AND NOT has_function_privilege('anon', 'public.tramite_crear(uuid, uuid, jsonb, boolean, text)', 'execute'), true, 'sin sesión solo se consulta el comprobante');

-- ── Por WhatsApp, solo fotos, vencido ──
SELECT tests.as_user(tests.id('admin_a'));
INSERT INTO t SELECT 'wa', public.tramite_crear(tests.id('cli_a'), NULL, '[{"tipo": "selfie"}]', false, 'cliente');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT mensaje LIKE '%https://finamec.com/t/' || pg_temp.tok('wa') || '%' AND caduca_at > now() + interval '47 hours' FROM public.whatsapp_cola WHERE clave = 'tramite:' || pg_temp.ide('wa')), true, 'le manda el enlace al cliente');
SELECT public.tramite_abrir(pg_temp.tok('wa'), pg_temp.s('c'));
SELECT tests.throws($$SELECT public.tramite_terminar(pg_temp.tok('wa'), pg_temp.s('c'), NULL, NULL, NULL)$$, 'P0001', '%Falta una foto%', 'sin la foto no termina');
SELECT public.tramite_foto(pg_temp.tok('wa'), pg_temp.s('c'), 'selfie', 'r/5', 'h5');
SELECT tests.eq(public.tramite_terminar(pg_temp.tok('wa'), pg_temp.s('c'), 'r/otro.pdf', 'h', NULL)->>'codigo', NULL::text, 'solo fotos: termina sin contrato');
SELECT tests.as_user(tests.id('admin_a'));
INSERT INTO t SELECT 've', public.tramite_crear(tests.id('cli_a'), NULL, '[{"tipo": "selfie"}]', false, 'cliente');
SELECT public.tramite_cancelar(pg_temp.ide('ve'));
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE clave = 'tramite:' || pg_temp.ide('ve')), 0::bigint, 'cancelarlo también quita el mensaje que no ha salido');
SELECT tests.as_user(tests.id('admin_a'));
INSERT INTO t SELECT 've2', public.tramite_crear(tests.id('cli_a'), NULL, '[{"tipo": "selfie"}]', false);
SELECT tests.as_postgres();
UPDATE public.tramites_movil SET vence = now() - interval '1 second' WHERE id = pg_temp.ide('ve2');
SELECT tests.eq(public.tramite_ver(pg_temp.tok('ve2'), 'x')->>'estado', 'vencido', 'dice que venció');
SELECT tests.throws($$SELECT public.tramite_abrir(pg_temp.tok('ve2'), pg_temp.s('d'))$$, 'P0001', NULL, 'y no abre');
DELETE FROM public.prestamos WHERE id = pg_temp.p();
SELECT tests.eq((SELECT count(*) FROM public.tramites_movil WHERE id = pg_temp.ide('uno')), 0::bigint, 'borrar el préstamo borra su trámite');
ROLLBACK;
