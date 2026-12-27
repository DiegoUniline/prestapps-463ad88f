-- Supervisión: avance, avisos, reasignación, topes y metas.
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c2', 'cob2@test.mx');
INSERT INTO public.profiles (id, empresa_id, nombre_completo) VALUES ('00000000-0000-0000-0000-0000000000c2', tests.id('emp_a'), 'Cobrador Dos');
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-0000-0000-0000000000c2', 'cobrador');
INSERT INTO public.rutas (id, empresa_id, nombre) VALUES ('00000000-0000-0000-0000-0000000000d2', tests.id('emp_a'), 'Ruta Dos');
CREATE FUNCTION pg_temp.fila(p_nombre text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(public.supervision_hoy()->'equipo') x WHERE x->>'nombre' = p_nombre $$;
CREATE FUNCTION pg_temp.aviso(p_tipo text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(public.supervision_avisos()) x WHERE x->>'tipo' = p_tipo LIMIT 1 $$;
CREATE FUNCTION pg_temp.cobro(p_monto numeric, p_lat double precision DEFAULT 19.4, p_id uuid DEFAULT gen_random_uuid(), p_hecha timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.ejecutar_operacion(p_id, 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_caja_id', tests.id('caja_a1'), 'p_monto', p_monto, 'p_metodo', 'Efectivo',
    'p_fecha_pago', (now() AT TIME ZONE 'America/Mexico_City')::date, 'p_gps_lat', p_lat, 'p_gps_lng', -99.1, 'p_distribution', NULL, 'p_hecha_en', p_hecha)) $$;

-- ── Quién entra ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws('SELECT public.supervision_hoy()', '42501', NULL, 'el cobrador no ve la supervisión');
SELECT tests.throws('SELECT public.supervision_avisos()', '42501', NULL, 'ni los avisos');
SELECT tests.throws('SELECT public.cartera_opciones()', '42501', NULL, 'ni las opciones de cartera');
SELECT tests.throws(format('SELECT public.supervision_dia(%L, current_date)', tests.id('cob_a')), '42501', NULL, 'ni el día de nadie');
SELECT tests.throws(format('SELECT public.cartera_reasignar(%L, %L, ''x'')', tests.id('cob_a'), '00000000-0000-0000-0000-0000000000c2'), '42501', NULL, 'ni reasigna');
SELECT tests.throws(format('SELECT public.cobrador_limites(%L, 1, 1)', tests.id('cob_a')), '42501', NULL, 'ni cambia su tope');
SELECT tests.throws('SELECT * FROM public.reasignaciones', '42501', NULL, 'el historial no se lee directo');
SELECT tests.throws('SELECT * FROM public._supervision_movs(NULL, now(), now())', '42501', NULL, 'las funciones internas están cerradas');
SELECT tests.as_anon();
SELECT tests.throws('SELECT public.supervision_hoy()', '42501', NULL, 'sin sesión no hay supervisión');

-- ── Tope, meta y avance ──
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.throws(format('SELECT public.cobrador_limites(%L, 600, 1000)', tests.id('cob_a')), '42501', NULL, 'el supervisor no cambia topes');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format('SELECT public.cobrador_limites(%L, 600, 1000)', tests.id('cob_a')), 'el administrador pone tope y meta');
SELECT tests.throws(format('SELECT public.cobrador_limites(%L, 0, NULL)', tests.id('cob_a')), 'P0001', NULL, 'un tope de cero no vale');
SELECT tests.throws(format('SELECT public.cobrador_limites(%L, 600, NULL)', tests.id('cob_b')), '42501', NULL, 'ni el de otra empresa');
SELECT tests.eq((pg_temp.fila('Cobrador A')->>'visitas')::int, 1, 'le toca una visita');
SELECT tests.eq((pg_temp.fila('Cobrador A')->>'atendidos')::int, 0, 'aún no la hace');
SELECT tests.ok(pg_temp.fila('Cobrador Dos') IS NOT NULL, 'un cobrador sin cartera también aparece');
SELECT tests.ok(pg_temp.fila('Cobrador B') IS NULL, 'el de otra empresa no');

SELECT tests.as_user(tests.id('cob_a'));
SELECT pg_temp.cobro(50, 19.5);
SELECT tests.eq((public.mi_jornada()->'limites'->>'meta')::numeric, 1000::numeric, 'el cobrador ve su meta');
SELECT tests.eq((public.mi_jornada()->'limites'->>'enMano')::numeric, 550::numeric, 'y su efectivo en mano');
RESET ROLE;
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'Tope de efectivo superado'), 0::bigint, 'bajo el tope no avisa');
SELECT tests.as_user(tests.id('cob_a'));
SELECT pg_temp.cobro(60); SELECT pg_temp.cobro(5);
RESET ROLE;
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'Tope de efectivo superado' AND user_id = tests.id('admin_a')), 1::bigint, 'al pasarse avisa una sola vez');

SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((pg_temp.fila('Cobrador A')->>'cobrado')::numeric, 115::numeric, 'suma lo cobrado hoy');
SELECT tests.eq((pg_temp.fila('Cobrador A')->>'atendidos')::int, 1, 'cuenta la visita hecha');
SELECT tests.eq((pg_temp.fila('Cobrador A')->>'tope')::numeric, 600::numeric, 'muestra el tope');
SELECT tests.ok(pg_temp.fila('Cobrador A')->'punto'->>'lat' IN ('19.4', '19.5'), 'y el último punto');
SELECT tests.eq((SELECT (x->>'cobradoHoy')::numeric FROM jsonb_array_elements(public.supervision_hoy()->'paradas') x WHERE x->>'id' = tests.id('pre_a')::text), 115::numeric, 'el cliente aparece con lo que abonó');
SELECT tests.eq((public.supervision_hoy()->>'recuperado')::numeric, 115::numeric, 'lo cobrado cubrió cuotas de días anteriores');
SELECT tests.eq((SELECT sum((x->>'monto')::numeric) FROM jsonb_array_elements(public.supervision_hoy()->'serie') x WHERE (x->>'dia')::date = (now() AT TIME ZONE 'America/Mexico_City')::date), 115::numeric, 'y suma en la gráfica del día');
RESET ROLE;
SAVEPOINT ubicacion;
UPDATE public.clientes SET gps_lat = NULL, gps_lng = NULL WHERE id = tests.id('cli_a');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((SELECT x->>'aprox' FROM jsonb_array_elements(public.supervision_hoy()->'paradas') x WHERE x->>'id' = tests.id('pre_a')::text), 'true', 'sin domicilio ubicado usa donde pagó');
ROLLBACK TO ubicacion;
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.supervision_hoy()->'paradas') x WHERE x->>'id' = tests.id('pre_a')::text), 0::bigint, 'otra empresa no ve a sus clientes');
SELECT tests.as_user(tests.id('sup_a'));

-- ── Avisos ──
SELECT tests.eq((pg_temp.aviso('lejos')->>'n')::int, 1, 'avisa el cobro a 11 km del domicilio');
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.supervision_dia(tests.id('cob_a'), (now() AT TIME ZONE 'America/Mexico_City')::date)) x WHERE (x->>'lejos')::boolean), 1::bigint, 'el detalle marca cuál');
SELECT tests.eq(jsonb_array_length(public.supervision_dia(tests.id('cob_a'), (now() AT TIME ZONE 'America/Mexico_City')::date)), 3, 'el detalle trae los tres cobros');
SELECT tests.lives($$SELECT public.supervision_revisar(pg_temp.aviso('lejos')->>'clave', 1, 'Paga en su trabajo')$$, 'el supervisor lo marca revisado');
SELECT tests.ok(pg_temp.aviso('lejos') IS NULL, 'ya no aparece');
SELECT tests.throws($$SELECT public.supervision_revisar('lejos:inventado', 1)$$, 'P0001', NULL, 'no se revisa algo que no existe');
SELECT tests.as_user(tests.id('cob_a'));
SELECT pg_temp.cobro(5, 19.6);
SELECT public.operacion_rechazada('00000000-0000-0000-0000-0000000000e1', 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_monto', 99), 'Saldo menor');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((pg_temp.aviso('lejos')->>'n')::int, 2, 'si aparece otro caso, el aviso regresa');
SELECT tests.eq((pg_temp.aviso('rechazado')->>'total')::numeric, 99::numeric, 'el supervisor ve el cobro que no se pudo registrar');
SELECT tests.ok(pg_temp.aviso('anulados') IS NULL, 'sin anulaciones repetidas no hay aviso');
RESET ROLE;
UPDATE public.pagos SET anulado = true, anulado_en = now() WHERE prestamo_id = tests.id('pre_a') AND monto_recibido = 5;
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((pg_temp.aviso('anulados')->>'n')::int, 2, 'dos anulaciones el mismo día avisan');
SELECT tests.eq((pg_temp.aviso('lejos')->>'n')::int, 1, 'lo anulado ya no cuenta como lejos') WHERE pg_temp.aviso('lejos') IS NOT NULL;
RESET ROLE;
-- Seis clientes sin domicilio cobrados en el mismo punto.
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo) SELECT md5('mc' || i)::uuid, tests.id('emp_a'), 'MC-' || i, 'Mismo ' || i FROM generate_series(1, 6) i;
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, ruta_id, cobrador_id, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado)
  SELECT md5('mp' || i)::uuid, 'MP-' || i, tests.id('emp_a'), md5('mc' || i)::uuid, tests.id('caja_a1'), CASE WHEN i < 6 THEN tests.id('ruta_a') END, CASE WHEN i < 6 THEN tests.id('cob_a') END, 100, 120, 'semanal', 'fijo', 1, 20, '2026-09-01', 'Activo' FROM generate_series(1, 6) i;
INSERT INTO public.pagos (prestamo_id, empresa_id, caja_id, cobrador_id, monto_recibido, metodo_pago, fecha_pago, gps_lat, gps_lng)
  SELECT md5('mp' || i)::uuid, tests.id('emp_a'), tests.id('caja_a1'), tests.id('cob_a'), 10, 'Efectivo', (now() AT TIME ZONE 'America/Mexico_City')::date, 19.7, -99.2 FROM generate_series(1, 5) i;
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((pg_temp.aviso('juntos')->>'n')::int, 5, 'avisa varios clientes cobrados en el mismo sitio');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(jsonb_array_length(public.supervision_avisos()), 0, 'otra empresa no ve estos avisos');
SELECT tests.eq(jsonb_array_length(public.supervision_dia(tests.id('cob_a'), (now() AT TIME ZONE 'America/Mexico_City')::date)), 0, 'ni el día del cobrador');

-- ── Reasignar ──
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((public.supervision_hoy()->'sinAsignar'->>'prestamos')::int, NULL::int, 'el préstamo sin saldo no cuenta como sin asignar');
SELECT tests.throws(format('SELECT public.cartera_reasignar(%L, %L, '' '')', tests.id('cob_a'), '00000000-0000-0000-0000-0000000000c2'), 'P0001', '%motivo%', 'pide motivo');
SELECT tests.throws(format('SELECT public.cartera_reasignar(%L, %L, ''x'')', tests.id('cob_a'), tests.id('cob_b')), '42501', NULL, 'no se asigna a otra empresa');
SELECT tests.throws(format('SELECT public.cartera_reasignar(%L, %L, ''x'')', tests.id('cob_a'), tests.id('cob_a')), 'P0001', NULL, 'ni a la misma persona');
SELECT tests.eq((public.cartera_reasignar(tests.id('cob_a'), '00000000-0000-0000-0000-0000000000c2', 'Vacaciones')->>'prestamos')::int, 6, 'mueve toda la cartera');
SELECT tests.eq((SELECT count(*) FROM public.prestamos WHERE cobrador_id = tests.id('cob_a')), 0::bigint, 'el anterior se queda sin préstamos');
SELECT tests.eq((SELECT cobrador_id FROM public.rutas WHERE id = tests.id('ruta_a')), '00000000-0000-0000-0000-0000000000c2'::uuid, 'la ruta también cambia');
SELECT tests.eq(public.cartera_opciones()->'historial'->0->>'motivo', 'Vacaciones', 'queda en el historial');

SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT pg_temp.cobro(7, 19.4, gen_random_uuid(), NULL)$$, '42501', NULL, 'el anterior ya no cobra');
SELECT tests.lives($$SELECT pg_temp.cobro(7, 19.4, '00000000-0000-0000-0000-0000000000f1', now() - interval '2 hours')$$, 'lo que cobró sin señal antes del cambio sí se sube');
RESET ROLE;
UPDATE public.reasignaciones SET created_at = now() - interval '5 hours';
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT pg_temp.cobro(7, 19.4, gen_random_uuid(), now() - interval '2 hours')$$, '42501', NULL, 'lo posterior al cambio no');

RESET ROLE;
UPDATE public.prestamos SET cobrador_id = tests.id('sup_a') WHERE id = md5('mp1')::uuid;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((public.cartera_regresar((public.cartera_opciones()->'historial'->0->>'id')::uuid)->>'prestamos')::int, 5, 'regresa solo lo que seguía con el nuevo');
SELECT tests.eq((SELECT cobrador_id FROM public.rutas WHERE id = tests.id('ruta_a')), tests.id('cob_a'), 'la ruta vuelve');
SELECT tests.throws($$SELECT public.cartera_regresar((public.cartera_opciones()->'historial'->0->>'id')::uuid)$$, 'P0001', '%ya se regres%', 'no se regresa dos veces');
SELECT tests.eq((public.cartera_reasignar(NULL, '00000000-0000-0000-0000-0000000000c2', 'Reparto')->>'prestamos')::int, 1, 'reparte lo que no tenía cobrador');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.throws(format('SELECT public.cartera_reasignar(%L, %L, ''x'')', tests.id('cob_a'), '00000000-0000-0000-0000-0000000000c2'), '42501', NULL, 'el supervisor sin permiso de reasignar no puede');
RESET ROLE;
INSERT INTO public.role_permissions (empresa_id, role, module, action, allowed) VALUES (tests.id('emp_a'), 'supervisor', 'prestamos', 'reasignar', true);
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.throws(format('SELECT public.cartera_reasignar(%L, %L, ''x'')', '00000000-0000-0000-0000-0000000000c2', tests.id('cob_a')), 'P0001', '%No hay%', 'con permiso, solo mueve sus rutas');
SELECT tests.lives(format('SELECT public.cartera_reasignar(%L, %L, ''x'')', tests.id('cob_a'), '00000000-0000-0000-0000-0000000000c2'), 'y sí mueve las suyas');
ROLLBACK;
