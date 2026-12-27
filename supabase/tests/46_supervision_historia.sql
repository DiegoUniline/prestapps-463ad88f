-- Promesas con su situación real, abonos exactos/de más/de menos e historia del cliente.
BEGIN;
SELECT tests.eq(public._abono_tipo(0, 200), 'nada', 'sin abono');
SELECT tests.eq(public._abono_tipo(200.6, 200), 'exacto', 'un peso es redondeo');
SELECT tests.eq(public._abono_tipo(205, 201.5, 205), 'exacto', 'la cuota redondeada es exacta');
SELECT tests.eq(public._abono_tipo(150, 200), 'menos', 'de menos');
SELECT tests.eq(public._abono_tipo(400, 200), 'mas', 'de más');
SELECT tests.eq(public._abono_tipo(200, 0), 'adelanto', 'no le tocaba: adelantó');

CREATE TEMP TABLE d AS SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy;
GRANT SELECT ON d TO authenticated;
INSERT INTO public.clientes (id, empresa_id, nombre_completo, telefono) VALUES ('00000000-0000-0000-0000-00000000aa01', tests.id('emp_a'), 'Historia Uno', '5550001111');
INSERT INTO public.prestamos (id, empresa_id, cliente_id, cobrador_id, ruta_id, caja_id, monto_solicitado, num_cuotas, frecuencia, estado, fecha_registro, cuota_calculada, modalidad, id_prestamo)
  VALUES ('00000000-0000-0000-0000-00000000aa02', tests.id('emp_a'), '00000000-0000-0000-0000-00000000aa01', tests.id('cob_a'), tests.id('ruta_a'), tests.id('caja_a1'), 1000, 5, 'semanal', 'Activo', (SELECT hoy - 28 FROM d), 200, 'insolutos', 'H-1');
-- Vencieron hace 21 (a tiempo), 14 (tarde), 7 (parcial) y hoy.
INSERT INTO public.amortizacion (prestamo_id, empresa_id, num_cuota, capital, interes, capital_interes, fecha_vencimiento, capital_pagado, interes_pagado, saldo_capital, saldo_interes, saldo_mora, saldo_total, status, fecha_pagada)
SELECT '00000000-0000-0000-0000-00000000aa02', tests.id('emp_a'), n, 200, 0, 200, hoy - 28 + 7 * n, pag, 0, 200 - pag, 0, 0, 200 - pag, st, fp
  FROM d, LATERAL (VALUES (1, 200, 'Pagada', hoy - 21), (2, 200, 'Pagada', hoy - 7), (3, 150, 'Vencida', NULL), (4, 0, 'Pendiente', NULL), (5, 0, 'Pendiente', NULL)) v(n, pag, st, fp);
INSERT INTO public.pagos (prestamo_id, empresa_id, caja_id, cobrador_id, monto_recibido, aplicado_capital, aplicado_interes, aplicado_mora, metodo_pago, fecha_pago, created_at)
SELECT '00000000-0000-0000-0000-00000000aa02', tests.id('emp_a'), tests.id('caja_a1'), tests.id('cob_a'), m, m, 0, 0, 'Efectivo', hoy - x, now() - make_interval(days => x)
  FROM d, (VALUES (200, 21), (350, 7)) v(m, x);
INSERT INTO public.promesas_pago (prestamo_id, empresa_id, monto_prometido, fecha_prometida, status, created_at)
SELECT '00000000-0000-0000-0000-00000000aa02', tests.id('emp_a'), m, hoy + f, 'Pendiente', now() - make_interval(days => c)
  FROM d, (VALUES (200, -8, 10), (100, -6, 9), (500, -3, 6), (50, -1, 4)) v(m, f, c);

SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((SELECT string_agg(x->>'monto' || ' ' || (x->>'situacion'), ', ' ORDER BY (x->>'monto')::numeric) FROM jsonb_array_elements(public.promesas_listado(NULL, 50, 0, '00000000-0000-0000-0000-00000000aa02')->'rows') x),
  '50 Vencida, 100 Cumplida, 200 Pagada tarde, 500 Reprogramada', 'cada promesa con su situación real');
RESET ROLE;
UPDATE public.promesas_pago SET created_at = now() - interval '4 days 1 hour' WHERE monto_prometido = 50 AND prestamo_id = '00000000-0000-0000-0000-00000000aa02';
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((public.promesas_resumen()->>'vencidas')::bigint, (public.promesas_listado('Vencida')->>'total')::bigint, 'el resumen y la lista cuadran');

CREATE FUNCTION pg_temp.fila(p_atras int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(public.supervision_clientes((SELECT hoy - p_atras FROM d))) x WHERE x->>'folio' = 'H-1' $$;
SELECT tests.eq((pg_temp.fila(0)->>'debia')::numeric, 250::numeric, 'hoy debe lo que le faltó y la de hoy');
SELECT tests.eq((pg_temp.fila(0)->>'toca')::numeric, 200::numeric, 'le toca una cuota');
SELECT tests.eq((pg_temp.fila(0)->>'atraso')::int, 7, 'siete días de atraso');
SELECT tests.eq(pg_temp.fila(0)->>'tipo', 'nada', 'aún no abona');
SELECT tests.eq(pg_temp.fila(0)->>'tira', 'tdpf', 'sus últimas cuotas');
SELECT tests.eq((pg_temp.fila(0)->'ultimo'->>'monto')::numeric, 350::numeric, 'su último abono');
SELECT tests.eq(pg_temp.fila(7)->>'tipo', 'mas', 'hace una semana abonó de más');
SELECT tests.eq((pg_temp.fila(7)->>'debia')::numeric, 400::numeric, 'cuando debía dos cuotas');
SELECT tests.eq((pg_temp.fila(7)->>'queda')::numeric, 50::numeric, 'y quedó debiendo 50');
SELECT tests.eq(pg_temp.fila(14)->>'tipo', 'nada', 'hace dos semanas no pagó');
SELECT tests.eq(pg_temp.fila(21)->>'tipo', 'exacto', 'la primera la pagó exacta');
SELECT tests.ok(pg_temp.fila(20) IS NULL, 'al corriente no aparece');
SELECT tests.throws('SELECT public.supervision_clientes(current_date + 3)', 'P0001', NULL, 'no hay futuro');

CREATE FUNCTION pg_temp.h() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.supervision_historia('00000000-0000-0000-0000-00000000aa01') $$;
SELECT tests.eq(pg_temp.h()->'cuotas', '{"t": 1, "d": 1, "p": 1, "n": 0, "peor": 7}'::jsonb, 'cuenta sus cuotas');
SELECT tests.eq((pg_temp.h()->'abonos'->>'exacto') || (pg_temp.h()->'abonos'->>'mas') || (pg_temp.h()->'abonos'->>'menos'), '110', 'y sus abonos');
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(pg_temp.h()->'eventos') e WHERE e->>'tipo' = 'promesa'), 4::bigint, 'la historia trae las promesas');
SELECT tests.eq((SELECT e->'d'->>'dias' FROM jsonb_array_elements(pg_temp.h()->'eventos') e WHERE e->>'tipo' = 'cuota' AND e->'d'->>'letra' = 'd'), '7', 'y la cuota pagada tarde');

SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws('SELECT pg_temp.h()', '42501', NULL, 'otra empresa no ve la historia');
SELECT tests.ok(pg_temp.fila(0) IS NULL, 'ni la lista');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws('SELECT pg_temp.h()', '42501', NULL, 'el cobrador tampoco');
SELECT tests.throws('SELECT public.supervision_clientes(current_date - 1)', '42501', NULL, 'ni la lista');
SELECT tests.throws('SELECT * FROM public._credito_al(NULL, current_date)', '42501', NULL, 'las funciones internas están cerradas');
SELECT tests.lives('SELECT public.promesas_listado()', 'sus promesas sí las ve');
SELECT tests.as_anon();
SELECT tests.throws('SELECT public.promesas_listado()', '42501', NULL, 'sin sesión no hay promesas');
ROLLBACK;
