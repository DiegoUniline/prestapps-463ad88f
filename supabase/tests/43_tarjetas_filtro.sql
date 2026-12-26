-- Tarjetas que filtran: la lista coincide con lo que dice la tarjeta.
BEGIN;
SELECT tests.as_user(tests.id('admin_a'));
CREATE TEMP TABLE e AS SELECT public.estados_cuenta_listado(NULL, 1000, 0) t, public.estados_cuenta_listado(NULL, 1000, 0, true) v;
SELECT tests.eq((SELECT (v->>'total')::int FROM e), (SELECT count(*)::int FROM e, jsonb_array_elements(t->'rows') r WHERE (r->>'cuotas_vencidas')::int > 0), 'clientes con cuotas vencidas');
SELECT tests.eq((SELECT v->>'cuotas_vencidas' FROM e), (SELECT t->>'cuotas_vencidas' FROM e), 'el total de vencidas no cambia al filtrar');
CREATE TEMP TABLE p AS SELECT public.pagos_listado('{}', 1000, 0) t, public.pagos_listado('{"con_mora":true}', 1000, 0) v;
SELECT tests.eq((SELECT v->>'sum_mora' FROM p), (SELECT t->>'sum_mora' FROM p), 'la mora de los pagos filtrados es toda la mora');
SELECT tests.eq((SELECT count(*) FROM p, jsonb_array_elements(v->'rows') r WHERE (r->>'aplicado_mora')::numeric <= 0), 0::bigint, 'solo pagos con mora');
CREATE TEMP TABLE r AS SELECT public.renovacion_candidatos(1000, 0) t, public.renovacion_candidatos(1000, 0, true) v;
SELECT tests.eq((SELECT jsonb_array_length(v->'rows')::text FROM r), (SELECT v->>'elegibles' FROM r), 'solo candidatos elegibles');
SELECT tests.eq((SELECT v->>'total' FROM r), (SELECT t->>'total' FROM r), 'el total de candidatos no cambia');
ROLLBACK;
