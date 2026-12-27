-- Trabajo sin conexión: hora real, cobros rechazados y equipos.
BEGIN;
CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid);
INSERT INTO auth.sessions VALUES ('00000000-0000-0000-0000-00000000005e', tests.id('cob_a')), ('00000000-0000-0000-0000-00000000005f', tests.id('admin_a'));
CREATE TEMP TABLE h AS SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy; GRANT SELECT ON h TO authenticated;
CREATE FUNCTION pg_temp.cobro(p_id text, p_hecha timestamptz, p_monto numeric DEFAULT 10) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.ejecutar_operacion(p_id::uuid, 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_caja_id', tests.id('caja_a1'), 'p_monto', p_monto,
    'p_metodo', 'Efectivo', 'p_fecha_pago', (p_hecha AT TIME ZONE 'America/Mexico_City')::date, 'p_distribution', NULL, 'p_hecha_en', p_hecha)) $$;
CREATE FUNCTION pg_temp.dias(p_id text) RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$
  SELECT (SELECT hoy FROM h) - (SELECT fecha_pago FROM public.pagos WHERE id = (SELECT (resultado->>'pago_id')::uuid FROM public.operaciones WHERE id = p_id::uuid)) $$;

SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.lives($$SELECT pg_temp.cobro('00000000-0000-0000-0000-0000000000a1', now() - interval '24 hours')$$, 'se sube un cobro de ayer');
SELECT tests.eq(pg_temp.dias('00000000-0000-0000-0000-0000000000a1'), 1, 'el cobro de ayer conserva su fecha');
SELECT tests.eq((public.ruta_hoy(NULL, tests.id('pre_a'))->0->>'cobradoHoy')::numeric, 0::numeric, 'el cobro de ayer no cuenta como cobrado hoy');
SELECT tests.eq((pg_temp.cobro('00000000-0000-0000-0000-0000000000a1', now() - interval '24 hours 1 minute')->>'repetida')::boolean, true, 'reenviarlo no lo duplica aunque cambie la hora');
SELECT tests.lives($$SELECT pg_temp.cobro('00000000-0000-0000-0000-0000000000a2', now() - interval '30 days')$$, 'con el reloj mal puesto no se pierde el cobro');
SELECT tests.eq(pg_temp.dias('00000000-0000-0000-0000-0000000000a2'), 0, 'fuera de rango cuenta como hoy');
SELECT tests.lives($$SELECT pg_temp.cobro('00000000-0000-0000-0000-0000000000a3', now() + interval '3 days')$$, 'hora futura no se pierde');
SELECT tests.eq(pg_temp.dias('00000000-0000-0000-0000-0000000000a3'), 0, 'una hora futura cuenta como hoy');
SELECT tests.throws(format($$SELECT public.ejecutar_operacion(gen_random_uuid(), 'pago', jsonb_build_object('p_prestamo_id', %L, 'p_caja_id', %L, 'p_monto', 10, 'p_metodo', 'Efectivo', 'p_fecha_pago', current_date - 5))$$,
  tests.id('pre_a'), tests.id('caja_a1')), '42501', NULL, 'sin hora de captura el cobrador sigue sin poder cambiar la fecha');
SELECT tests.lives(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000a4', 'visita', jsonb_build_object('p_prestamo_id', %L, 'p_resultado', 'sin_dinero', 'p_hecha_en', now() - interval '26 hours'))$$, tests.id('pre_a')), 'se sube una visita de ayer');
SELECT tests.eq((SELECT count(*) FROM public.crm_gestiones WHERE resultado = 'sin_dinero' AND created_at = now() - interval '26 hours'), 1::bigint, 'la visita conserva su hora');

-- ── Rechazados ──
SELECT tests.throws($$SELECT pg_temp.cobro('00000000-0000-0000-0000-0000000000b1', now(), 99999)$$, 'P0001', '%mayor al saldo%', 'cobrar de más se rechaza');
SELECT tests.lives(format($$SELECT public.operacion_rechazada('00000000-0000-0000-0000-0000000000b1', 'pago', jsonb_build_object('p_prestamo_id', %L, 'p_monto', 350, 'p_hecha_en', now()), 'Saldo menor')$$, tests.id('pre_a')), 'avisa el cobro rechazado');
SELECT public.operacion_rechazada('00000000-0000-0000-0000-0000000000b1', 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_monto', 350), 'Saldo menor');
SELECT public.operacion_rechazada('00000000-0000-0000-0000-0000000000a1', 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_monto', 10), 'x');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'Cobro sin registrar'), 1::bigint, 'un solo aviso al administrador, y ninguno si sí se guardó');
SELECT tests.ok((SELECT mensaje LIKE '%Cobrador A cobró%350%Cliente A%Saldo menor%' FROM public.notificaciones WHERE titulo = 'Cobro sin registrar'), 'el aviso dice quién, cuánto, a quién y por qué');
SELECT tests.as_user(tests.id('cob_a'));
SELECT public.operacion_rechazada('00000000-0000-0000-0000-0000000000b1', 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_monto', 350), 'Saldo menor', true);
SELECT public.operacion_rechazada('00000000-0000-0000-0000-0000000000b1', 'pago', jsonb_build_object('p_prestamo_id', tests.id('pre_a'), 'p_monto', 350), 'Saldo menor', true);
SELECT tests.eq((SELECT count(*) FROM public.operaciones_rechazadas), 0::bigint, 'el cobrador no lee los rechazados');
SELECT tests.throws($$DELETE FROM public.operaciones_rechazadas$$, '42501', NULL, 'ni los borra');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo LIKE 'Cobro descartado%'), 1::bigint, 'descartarlo avisa una vez');
SELECT tests.eq((SELECT count(*) FROM public.operaciones_rechazadas WHERE descartada_at IS NOT NULL), 1::bigint, 'queda registro del descarte');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM public.operaciones_rechazadas), 0::bigint, 'otra empresa no los ve');

-- ── Equipos ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"session_id":"00000000-0000-0000-0000-00000000005e"}')::text, true);
SELECT tests.eq(public.dispositivo_latido('00000000-0000-0000-0000-0000000000d1', 'Android', 2), false, 'equipo nuevo sin bloqueo');
SELECT tests.throws($$SELECT public.dispositivos_lista()$$, '42501', NULL, 'el cobrador no ve los equipos');
SELECT tests.throws(format($$SELECT public.dispositivo_bloquear('00000000-0000-0000-0000-0000000000d1', %L, false)$$, tests.id('cob_a')), '42501', NULL, 'el cobrador no se desbloquea');
SELECT tests.throws($$SELECT * FROM public.dispositivos$$, '42501', NULL, 'la tabla no se lee directo');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(public.dispositivos_lista(), '[]'::jsonb, 'otra empresa no ve el equipo');
SELECT tests.throws(format($$SELECT public.dispositivo_bloquear('00000000-0000-0000-0000-0000000000d1', %L, true)$$, tests.id('cob_a')), '42501', NULL, 'otra empresa no lo bloquea');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT (j->>'usuario') || '|' || (j->>'nombre') || '|' || (j->>'pendientes') FROM (SELECT public.dispositivos_lista()->0 AS j) x), 'Cobrador A|Android|2', 'el administrador ve el equipo y lo que falta subir');
SELECT tests.lives(format($$SELECT public.dispositivo_bloquear('00000000-0000-0000-0000-0000000000d1', %L, true)$$, tests.id('cob_a')), 'bloquea el equipo');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT string_agg(right(id::text, 2), ',') FROM auth.sessions), '5f', 'cierra solo la sesión de ese equipo');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public.dispositivo_latido('00000000-0000-0000-0000-0000000000d1', 'Android', 2), true, 'el equipo se entera del bloqueo');
SELECT tests.eq(public.dispositivo_latido('00000000-0000-0000-0000-0000000000d2', 'Otro', 0), false, 'otro equipo de la misma persona sigue libre');
ROLLBACK;
