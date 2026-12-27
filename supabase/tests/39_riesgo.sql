-- Riesgo: probabilidad, capacidad, cartera y permisos.
BEGIN;
SELECT tests.as_postgres();
SELECT tests.eq(round(public._riesgo_tasa(0, 0, 0, 0)::numeric, 4), 0.0224, 'sin historia queda la tasa base');
SELECT tests.ok(public._riesgo_tasa(30, 30, 6, 6) < public._riesgo_tasa(3, 3, 3, 3) AND public._riesgo_tasa(3, 3, 3, 3) < public._riesgo_tasa(0, 0, 0, 0), 'pagar puntual baja el riesgo, y más con más historia');
SELECT tests.ok(public._riesgo_tasa(30, 5, 6, 0) > public._riesgo_tasa(30, 25, 6, 0) AND public._riesgo_tasa(30, 25, 6, 0) > public._riesgo_tasa(30, 25, 6, 6), 'atrasarse lo sube, sobre todo si es reciente');

-- Cliente con 8 semanas pagadas a tiempo y un crédito nuevo de otro cliente sin historia.
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo) VALUES ('00000000-0000-0000-0000-0000000000c1', tests.id('emp_a'), 'CLI-0101', 'Puntual'), ('00000000-0000-0000-0000-0000000000c2', tests.id('emp_a'), 'CLI-0102', 'Nuevo');
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado, created_at)
VALUES ('00000000-0000-0000-0000-0000000000e1', 'PRE-0101', tests.id('emp_a'), '00000000-0000-0000-0000-0000000000c1', tests.id('caja_a1'), tests.id('cob_a'), tests.id('admin_a'), 2000, 2400, 'semanal', 'fijo', 8, 20, current_date - 70, 'Liquidado', now() - interval '70 days');
INSERT INTO public.amortizacion (id, prestamo_id, empresa_id, num_cuota, fecha_vencimiento, fecha_pagada, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT gen_random_uuid(), '00000000-0000-0000-0000-0000000000e1', tests.id('emp_a'), k, current_date - 70 + 7 * k, current_date - 70 + 7 * k, 250, 50, 300, 0, 0, 0, 0, 0, 'Pagada' FROM generate_series(1, 8) k;
SELECT tests.eq((SELECT count(*) FROM public.riesgo_evaluaciones), 0::bigint, 'un crédito cargado con fecha vieja no se anota');
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado)
VALUES ('00000000-0000-0000-0000-0000000000e2', 'PRE-0102', tests.id('emp_a'), '00000000-0000-0000-0000-0000000000c2', tests.id('caja_a1'), tests.id('cob_a'), tests.id('admin_a'), 2000, 2400, 'quincenal', 'fijo', 4, 20, current_date, 'Activo');
SELECT tests.ok((SELECT round(semanas, 1) = 8.6 AND prob BETWEEN 0.1 AND 0.4 FROM public.riesgo_evaluaciones WHERE prestamo_id = '00000000-0000-0000-0000-0000000000e2'), 'cada crédito nuevo guarda su probabilidad');

SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT (j->>'n') || '|' || (j->>'a') || '|' || (j->>'nr') || '|' || (j->>'terminados') || '|' || round((j->>'pagoMax')::numeric) || '|' || (j->>'atraso') || '|' || round((j#>>'{ultimo,interes}')::numeric, 2)
                   FROM (SELECT public.riesgo_cliente('00000000-0000-0000-0000-0000000000c1') j) x), '8|8|6|1|300|0|0.20', 'lee la historia del cliente puntual');
SELECT tests.ok((SELECT (j->>'vencido')::numeric > 0 AND (j->>'atraso')::int > 30 AND j->>'pagoMax' IS NULL FROM (SELECT public.riesgo_cliente(tests.id('cli_a')) j) x), 'y la del que debe');
SELECT tests.ok((SELECT (j#>>'{empresa,factor}')::numeric > 1 AND (j#>>'{empresa,creditos}')::int = 2 AND (j#>>'{empresa,malos}')::int = 1 FROM (SELECT public.riesgo_cliente(tests.id('cli_a')) j) x), 'una empresa con más atrasos que lo esperado corrige hacia arriba');
SELECT tests.throws(format($$SELECT public.riesgo_cliente(%L)$$, tests.id('cli_b')), '42501', NULL, 'no ve clientes de otra empresa');
SELECT tests.ok((SELECT j->'lista'->0->>'cliente' = 'Cliente A' AND (j->'lista'->0->>'prob')::numeric = 1 AND (j->>'pasados')::int = 1 AND jsonb_array_length(j->'lista') = 1 AND jsonb_array_length(j->'pasan') = 4 FROM (SELECT public.riesgo_cartera() j) x), 'la cartera pone primero al que más debe y ya pasó de 30 días');
SELECT tests.ok((SELECT (x->>'prob')::numeric BETWEEN 0 AND 1 FROM jsonb_array_elements(public.riesgo_cartera()->'pasan') x LIMIT 1), 'con probabilidades válidas');
SELECT tests.lives($$SELECT public.riesgo_limite(0.15)$$, 'el administrador cambia el límite');
SELECT tests.eq((public.riesgo_cartera()#>>'{empresa,limite}')::numeric, 0.15, 'y se aplica');
SELECT tests.throws($$SELECT public.riesgo_limite(0.9)$$, 'P0001', NULL, 'dentro de un rango');
SELECT tests.throws($$SELECT * FROM public.riesgo_evaluaciones$$, '42501', NULL, 'las tablas no se leen directo');
SELECT tests.throws(format($$SELECT public._riesgo_empresa(%L)$$, tests.id('emp_b')), '42501', NULL, 'ni las funciones internas');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((public.riesgo_cartera()#>>'{empresa,limite}')::numeric, 0.25, 'el límite es de cada empresa');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.lives($$SELECT public.riesgo_cartera()$$, 'el supervisor la consulta');
SELECT tests.throws($$SELECT public.riesgo_limite(0.2)$$, '42501', NULL, 'pero no cambia el límite');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.riesgo_cartera()$$, '42501', NULL, 'el cobrador no');
SELECT tests.throws(format($$SELECT public.riesgo_cliente(%L)$$, tests.id('cli_a')), '42501', NULL, 'ni por cliente');

SELECT tests.as_postgres();
-- Un crédito de 12 meses liquidado en 4: cuenta el año completo y sus 12 cuotas.
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo) VALUES ('00000000-0000-0000-0000-0000000000c3', tests.id('emp_a'), 'CLI-0103', 'Anticipado');
INSERT INTO public.prestamos (id, id_prestamo, empresa_id, cliente_id, caja_id, cobrador_id, generado_por, monto_solicitado, monto_total_pagar, frecuencia, modalidad, num_cuotas, tasa_interes, fecha_registro, estado, created_at)
VALUES ('00000000-0000-0000-0000-0000000000e3', 'PRE-0103', tests.id('emp_a'), '00000000-0000-0000-0000-0000000000c3', tests.id('caja_a1'), tests.id('cob_a'), tests.id('admin_a'), 20000, 27200, 'mensual', 'fijo', 12, 36, current_date - 130, 'Liquidado', now() - interval '130 days');
INSERT INTO public.amortizacion (id, prestamo_id, empresa_id, num_cuota, fecha_vencimiento, fecha_pagada, capital, interes, capital_interes, saldo_capital, saldo_interes, saldo_mora, mora, saldo_total, status)
SELECT gen_random_uuid(), '00000000-0000-0000-0000-0000000000e3', tests.id('emp_a'), k, current_date - 130 + 30 * k, least(current_date - 130 + 30 * k, current_date - 3), 1666, 600, 2266, 0, 0, 0, 0, 0, 'Pagada' FROM generate_series(1, 12) k;
SELECT tests.eq((SELECT n || '|' || a || '|' || nr || '|' || round(cumplido) || '|' || malos || '|' || round(largo) || '|' || monto_largo::int FROM public._riesgo_historia('00000000-0000-0000-0000-0000000000c3', current_date)), '12|12|6|51|0|51|20000', 'liquidar antes cuenta como plazo cumplido');
SELECT tests.eq((SELECT n || '|' || round(cumplido) || '|' || coalesce(largo::text, 'no') FROM public._riesgo_historia('00000000-0000-0000-0000-0000000000c3', current_date - 60)), '2|10|no', 'pero antes de liquidar solo cuenta lo que llevaba');
SELECT tests.ok(public._riesgo_prob(0.01, 52, 0, 52) < public._riesgo_prob(0.01, 0, 0, 52) AND public._riesgo_prob(0.01, 0, 1, 52) > public._riesgo_prob(0.01, 0, 0, 52), 'cumplir un plazo largo baja el riesgo y fallar lo sube');
SELECT tests.eq(round(public._riesgo_prob(0.02, 0, 0, 1)::numeric, 3), round((1 - exp(-0.02))::numeric, 3), 'sin historia da casi lo mismo que la tasa constante');
SELECT tests.ok(public._riesgo_ya_cumplio(0.0075, 52, 0, 52, 12, 52, 0.36, '{"malos":3,"limite":0.25,"perdida":0.28}') AND NOT public._riesgo_ya_cumplio(0.0075, 52, 0, 26, 12, 52, 0.36, '{"malos":3,"limite":0.25,"perdida":0.28}')
  AND NOT public._riesgo_ya_cumplio(0.0075, 52, 1, 52, 12, 52, 0.36, '{"malos":3,"limite":0.25,"perdida":0.28}') AND NOT public._riesgo_ya_cumplio(0.0075, 52, 0, 52, 12, 52, 0.05, '{"malos":3,"limite":0.25,"perdida":0.28}'), 'respeta el plazo que ya terminó, si no ha fallado y el interés cubre la pérdida');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT (j->>'n') || '|' || (j->>'largo') || '|' || (j->>'montoLargo')::numeric::int || '|' || (j->>'pagoMax' IS NOT NULL) FROM (SELECT public.riesgo_cliente('00000000-0000-0000-0000-0000000000c3') j) x), '12|51.4|20000|true', 'y la del que liquidó antes');
ROLLBACK;
