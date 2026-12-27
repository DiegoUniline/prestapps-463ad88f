-- Cierre del día (nadie sin atender) y ofertas para volver a prestar.
BEGIN;
SELECT tests.as_postgres();
CREATE TEMP TABLE d AS SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy;
GRANT SELECT ON d TO authenticated, anon;
INSERT INTO tests.ids (nombre, id) SELECT n, md5(n)::uuid FROM unnest(ARRAY['cob_a2', 'cli_n', 'pre_n', 'cli_t', 'pre_t', 'cli_p', 'pre_p', 'cli_d', 'pre_d', 'cli_m', 'pre_m']) n;
INSERT INTO auth.users (id, email) VALUES (tests.id('cob_a2'), 'cob.a2@test.mx');
INSERT INTO public.profiles (id, empresa_id, nombre_completo) VALUES (tests.id('cob_a2'), tests.id('emp_a'), 'Marta');
INSERT INTO public.user_roles (user_id, role) VALUES (tests.id('cob_a2'), 'cobrador');
-- cli_n: vence hoy y nadie lo tiene. cli_t: terminó hace poco. cli_p: le falta 1 de 8. cli_d: terminó hace 5 meses. cli_m: terminó, pero pagaba tarde.
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo, telefono, gps_lat, gps_lng)
SELECT tests.id(c), tests.id('emp_a'), 'C-' || c, n, t, 19.4, -99.1 FROM (VALUES ('cli_n', 'NADIE LOPEZ', '5550000011'), ('cli_t', 'TERE RUIZ', '5550000012'), ('cli_p', 'Pablo Paz', '5550000013'), ('cli_d', 'Dora Díaz', NULL), ('cli_m', 'Malo Mora', '5550000015')) v(c, n, t);
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado, created_at)
SELECT tests.id('pre_' || k), 'Z-' || k, tests.id('emp_a'), tests.id('cli_' || k), tests.id('caja_a1'), CASE WHEN k <> 'n' THEN tests.id('cob_a') END, tests.id('admin_a'), 2000, 2400, 'semanal', 'fijo', 8, 20, hoy - ini, e::public.prestamo_estado, now() - make_interval(days => ini)
  FROM d, (VALUES ('n', 14, 'Activo'), ('t', 70, 'Liquidado'), ('p', 50, 'Activo'), ('d', 206, 'Liquidado'), ('m', 70, 'Liquidado')) v(k, ini, e);
INSERT INTO public.amortizacion (prestamo_id, empresa_id, num_cuota, fecha_vencimiento, fecha_pagada, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT tests.id('pre_' || k), tests.id('emp_a'), i, hoy - ini + 7 * i, CASE WHEN i <= pag THEN hoy - ini + 7 * i + tarde END, 250, 50, 300, CASE WHEN i <= pag THEN 0 ELSE 250 END, CASE WHEN i <= pag THEN 0 ELSE 50 END, 0, 0, CASE WHEN i <= pag THEN 0 ELSE 300 END, CASE WHEN i <= pag THEN 'Pagada' ELSE 'Pendiente' END
  FROM d, (VALUES ('n', 14, 1, 0), ('t', 70, 8, 0), ('p', 50, 7, 0), ('d', 206, 8, 1), ('m', 70, 8, 12)) v(k, ini, pag, tarde), generate_series(1, 8) i;

-- ───────── Cierre ─────────
CREATE FUNCTION pg_temp.ex(p text) RETURNS jsonb LANGUAGE sql AS $$ SELECT x FROM jsonb_array_elements(public.cierre_dia()->'extras') x WHERE x->>'id' = tests.id(p)::text $$;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT string_agg(x->>'estado', ',') FROM jsonb_array_elements(public.cierre_dia()->'extras') x), 'falta,falta', 'dos clientes tocan hoy y nadie los ha visto');
SELECT tests.eq(pg_temp.ex('cli_n')->>'cobradorId', NULL, 'uno no tiene quién lo cobre');
SELECT tests.throws('SELECT public.cierre_cerrar()', 'P0001', 'Quedan 2 clientes sin atender', 'no se cierra con gente sin atender');
SELECT tests.throws(format($$SELECT public.cierre_resolver('[{"cliente":"%s"}]')$$, tests.id('cli_n')), 'P0001', NULL, 'dejarlo sin visita pide el motivo');
SELECT tests.throws(format($$SELECT public.cierre_resolver('[{"cliente":"%s","a":"%s"}]')$$, tests.id('cli_n'), tests.id('cob_b')), '42501', NULL, 'no se manda a alguien de otra empresa');
SELECT tests.throws(format($$SELECT public.cierre_resolver('[{"cliente":"%s","a":"%s"}]')$$, tests.id('cli_b'), tests.id('cob_a')), '42501', NULL, 'ni a un cliente ajeno');
SELECT tests.eq(public.cierre_resolver(jsonb_build_array(jsonb_build_object('cliente', tests.id('cli_a'), 'a', tests.id('cob_a2')), jsonb_build_object('cliente', tests.id('cli_n'), 'a', tests.id('cob_a2'), 'fijo', true))), 2, 'los dos se encargan a Marta');
SELECT tests.eq(pg_temp.ex('cli_a')->>'estado' || (pg_temp.ex('cli_a')->'encargo'->>'a'), 'reasignadoMarta', 'quedan reasignados');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT cobrador_id FROM public.prestamos WHERE id = tests.id('pre_a')), tests.id('cob_a'), 'encargar por hoy no cambia de cartera');
SELECT tests.eq((SELECT cobrador_id FROM public.prestamos WHERE id = tests.id('pre_n')), tests.id('cob_a2'), 'dejarlo fijo sí');
SELECT tests.eq((SELECT count(*) || min(mensaje) FROM public.notificaciones WHERE user_id = tests.id('cob_a2')), '1Son 2 clientes. Ya están en tu ruta.', 'Marta recibe un solo aviso');

SELECT tests.as_user(tests.id('cob_a2'));
SELECT tests.eq((SELECT (x->'encargo'->>'mio') || (x->'encargo'->>'de') FROM jsonb_array_elements(public.ruta_hoy(tests.id('cob_a2'))) x WHERE x->>'id' = tests.id('pre_a')::text), 'trueCobrador A', 'le aparece en su ruta');
SELECT tests.lives(format($$SELECT public.registrar_visita(p_prestamo_id => %L, p_cliente_id => %L, p_resultado => 'no_encontrado')$$, tests.id('pre_a'), tests.id('cli_a')), 'y puede registrar la visita');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT x->'encargo'->>'mio' FROM jsonb_array_elements(public.ruta_hoy(tests.id('cob_a'))) x WHERE x->>'id' = tests.id('pre_a')::text), 'false', 'su cobrador ve que hoy va otra persona');
SELECT tests.throws('SELECT public.cierre_dia()', '42501', NULL, 'un cobrador no ve el cierre');
SELECT tests.throws('SELECT * FROM public.encargos', '42501', NULL, 'ni lee la tabla');

SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq(pg_temp.ex('cli_a')->>'estado', 'sinPago', 'ya visitado cuenta como visitado');
SELECT tests.throws('SELECT public.cierre_cerrar()', '42501', NULL, 'un supervisor de una sola ruta no cierra el día de todos');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.cierre_deshacer(tests.id('cli_n'));
SELECT tests.eq(pg_temp.ex('cli_n')->>'estado', 'falta', 'se puede deshacer');
SELECT tests.as_postgres();
SELECT tests.eq(public.cierre_avisar(), 1, 'en la noche avisa a la empresa que no ha cerrado');
SELECT tests.ok(EXISTS (SELECT 1 FROM public.notificaciones WHERE user_id = tests.id('admin_a') AND titulo = 'Queda 1 cliente sin atender'), 'con cuántos faltan');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.cierre_resolver(jsonb_build_array(jsonb_build_object('cliente', tests.id('cli_n'), 'a', tests.id('cob_a2'))));
SELECT tests.eq((SELECT (c->>'clientes') || (c->>'visitados') || (c->>'reasignados') FROM (SELECT public.cierre_cerrar() c) x), '211', 'cierra con todos resueltos');
SELECT tests.eq(jsonb_array_length(public.cierre_dia()->'cierres'), 1, 'queda en el historial');
SELECT tests.throws(format('SELECT public.cierre_deshacer(%L)', tests.id('cli_n')), 'P0001', NULL, 'cerrado ya no se deshace');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT dia - creado FROM public.encargos WHERE cliente_id = tests.id('cli_n')), 1, 'lo que no se alcanzó pasa a mañana');
SELECT tests.eq(public.cierre_avisar(), 0, 'cerrado ya no avisa');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.cierre_dia()->'extras') x WHERE x->>'id' = tests.id('cli_a')::text), 'otra empresa no ve nada');

-- ───────── Volver a prestar ─────────
SELECT tests.as_postgres();
DELETE FROM public.whatsapp_config WHERE empresa_id = tests.id('emp_a');
INSERT INTO public.whatsapp_config (empresa_id, activo, api_url, api_token) VALUES (tests.id('emp_a'), false, 'https://x.test', 'x');
CREATE FUNCTION pg_temp.c(p text) RETURNS jsonb LANGUAGE sql AS $$ SELECT x FROM jsonb_array_elements(public.prestar_hoy()->'clientes') x WHERE x->>'id' = tests.id(p)::text $$;
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.riesgo_limite(0.5);
SELECT tests.eq((SELECT string_agg(x->>'grupo', ',' ORDER BY x->>'cliente') FROM jsonb_array_elements(public.prestar_hoy()->'clientes') x), 'dejaron,por_terminar,terminaron', 'solo quien pagó bien, cada quien en su grupo');
-- 300 por semana + 16.7% por ser puntual, 8 semanas, 20% de interés.
SELECT tests.eq((pg_temp.c('cli_t')->>'tope')::numeric, 2300::numeric, 'el tope es el de Riesgo');
SELECT tests.eq((pg_temp.c('cli_p')->>'faltan') || (pg_temp.c('cli_p')->>'debe'), '1300', 'le falta un pago de 300');
SELECT tests.throws(format($$SELECT public.prestar_ofrecer('[{"cliente":"%s","monto":1000}]')$$, tests.id('cli_t')), 'P0001', 'Conecta el WhatsApp de tu empresa para mandar ofertas', 'sin WhatsApp no se manda');
SELECT tests.as_postgres();
UPDATE public.whatsapp_config SET activo = true WHERE empresa_id = tests.id('emp_a');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws(format($$SELECT public.prestar_ofrecer('[{"cliente":"%s","monto":2600}]')$$, tests.id('cli_t')), 'P0001', NULL, 'no más del tope');
SELECT tests.eq(public.prestar_ofrecer(format('[{"cliente":"%s","monto":2000},{"cliente":"%s","monto":2300},{"cliente":"%s","monto":500},{"cliente":"%s","monto":500}]', tests.id('cli_t'), tests.id('cli_p'), tests.id('cli_d'), tests.id('cli_m'))::jsonb), 2, 'sale a quien tiene teléfono y pagó bien');
SELECT tests.eq(public.prestar_ofrecer(format('[{"cliente":"%s","monto":2000}]', tests.id('cli_t'))::jsonb), 0, 'no se repite en 30 días');
SELECT tests.ok(pg_temp.c('cli_t') IS NULL, 'y sale de la lista');
SELECT tests.as_postgres();
SELECT tests.ok((SELECT mensaje LIKE 'Hola, Tere. Terminaste%hasta *$2,000*%Serían 8 pagos de $300 por semana.%https://finamec.com/o/%' AND telefono = '525550000012' FROM public.whatsapp_cola WHERE tipo = 'oferta' AND mensaje LIKE '%Tere%'), 'el mensaje dice cuánto y cómo se paga');
CREATE TEMP TABLE o AS SELECT cliente_id, codigo, id FROM public.ofertas_prestamo;
GRANT SELECT ON o TO anon, authenticated;
CREATE FUNCTION pg_temp.cod(p text) RETURNS text LANGUAGE sql AS $$ SELECT codigo FROM o WHERE cliente_id = tests.id(p) $$;

SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.throws('SELECT public.prestar_hoy()', '42501', NULL, 'solo el administrador');
SELECT tests.as_anon();
SELECT tests.eq(public.oferta_publica('nada'), NULL::jsonb, 'un enlace inventado no dice nada');
SELECT tests.eq((SELECT (j->>'nombre') || (j->>'estado') || (j ? 'cliente')::text FROM (SELECT public.oferta_publica(pg_temp.cod('cli_t')) j) x), 'Tereenviadafalse', 'el cliente ve su oferta sin iniciar sesión');
SELECT tests.throws(format($$SELECT public.oferta_responder(%L, 9000)$$, pg_temp.cod('cli_t')), 'P0001', NULL, 'no puede pedir más');
SELECT tests.eq(public.oferta_responder(pg_temp.cod('cli_t'), 1500)->>'estado', 'aceptada', 'acepta');
SELECT tests.eq(public.oferta_responder(pg_temp.cod('cli_t'), 1500)->>'estado', 'aceptada', 'dos veces es lo mismo');
SELECT tests.throws('SELECT * FROM public.ofertas_prestamo', '42501', NULL, 'la tabla no se lee');
SELECT tests.throws('SELECT public.ofertas_recordar()', '42501', NULL, 'el recordatorio es del servidor');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) || '|' || min(status) || '|' || min(monto_solicitado)::int || '|' || min(num_cuotas) FROM public.solicitudes_prestamo WHERE cliente_id = tests.id('cli_t')), '1|Pendiente|1500|8', 'llega una sola solicitud por aprobar');

SELECT tests.eq(public.ofertas_recordar(), 0, 'antes de 3 días no recuerda');
UPDATE public.ofertas_prestamo SET enviada_at = now() - interval '3 days' WHERE cliente_id = tests.id('cli_p');
SELECT tests.eq(public.ofertas_recordar(), 1, 'a los 3 días recuerda');
SELECT tests.eq(public.ofertas_recordar(), 0, 'una sola vez');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE tipo = 'oferta'), 3::bigint, 'dos ofertas y un recordatorio');
-- Se atrasó después de la oferta: ya no la puede tomar.
UPDATE public.amortizacion SET fecha_vencimiento = (SELECT hoy - 2 FROM d) WHERE prestamo_id = tests.id('pre_p') AND num_cuota = 8;
SELECT tests.as_anon();
SELECT tests.eq(public.oferta_responder(pg_temp.cod('cli_p'), 500)->>'estado', 'vencida', 'si ya debe, la oferta no se toma');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.solicitudes_prestamo WHERE cliente_id = tests.id('cli_p')), 0::bigint, 'ni deja solicitud');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws(format('SELECT public.prestar_cancelar(%L)', (SELECT id FROM o WHERE cliente_id = tests.id('cli_p'))), 'P0001', NULL, 'otra empresa no la cancela');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format('SELECT public.prestar_cancelar(%L)', (SELECT id FROM o WHERE cliente_id = tests.id('cli_p'))), 'la suya sí');
SELECT tests.eq((SELECT string_agg(x->>'estado', ',' ORDER BY x->>'estado') FROM jsonb_array_elements(public.prestar_hoy()->'ofertas') x), 'aceptada,cancelada', 'y se ve cómo quedó cada una');
ROLLBACK;
