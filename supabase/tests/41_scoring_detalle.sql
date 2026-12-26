-- Detalle del Lead Scoring: el desglose suma la calificación y coincide con el listado.
BEGIN;
SELECT tests.as_postgres();
SELECT tests.eq((
  SELECT count(*) FROM generate_series(1, 5) t, generate_series(0, t, 2) l, unnest(ARRAY[0, 1, 7]) a, unnest(ARRAY[0, 3]) ta, unnest(ARRAY[0, 2, 9]) v,
         unnest(ARRAY[0, 5, 6, 20, 31, 95, 200]) d, unnest(ARRAY[1000, 5000, 20000]) m, unnest(ARRAY[0, 3]) g
    CROSS JOIN LATERAL public._lead_score(t, l, a, a + ta + v, ta, v, d * 0.7, d, 0, m, g) s
    CROSS JOIN LATERAL (SELECT sum(e.value::float8) AS suma FROM jsonb_each_text(public._lead_score_partes(t, l, a, a + ta + v, ta, v, d * 0.7, d, m, g)) e) p
   WHERE s.score >= 0 AND s.score <> greatest(0, least(100, floor(round(p.suma::numeric, 9) + 0.5)))
     AND abs(p.suma + 0.5 - round(p.suma + 0.5)) > 1e-6), 0::bigint, 'las partes suman la calificación en todos los casos');

SELECT tests.as_user(tests.id('admin_a'));
CREATE TEMP TABLE d AS SELECT public.scoring_cliente(tests.id('cli_a')) j;
SELECT tests.eq((SELECT (j#>>'{cliente,score}') || '|' || (j#>>'{cliente,nivel}') FROM d),
  (SELECT (x->>'score') || '|' || (x->>'nivel') FROM jsonb_array_elements(public.lead_scoring_listado()->'rows') x WHERE x->>'cliente_id' = tests.id('cli_a')::text), 'el detalle da la misma calificación que el listado');
SELECT tests.ok((SELECT abs(greatest(0, least(100, sum(e.value::float8))) - (SELECT (j#>>'{cliente,score}')::int FROM d)) <= 0.51 FROM d, jsonb_each_text(j->'partes') e), 'y el desglose la explica');
SELECT tests.eq((SELECT count(*) FROM d, jsonb_array_elements(j->'cuotas') x WHERE x->>'estado' = 'vencida'), (SELECT (j#>>'{cliente,cuotasVencidas}')::bigint FROM d), 'las cuotas vencidas que lista son las que cuenta');
SELECT tests.ok((SELECT (j#>>'{escenarios,alCorriente}')::int > (j#>>'{cliente,score}')::int AND (j#>>'{escenarios,terminar}')::int > (j#>>'{escenarios,alCorriente}')::int FROM d), 'ponerse al corriente sube la calificación, y terminar la sube más');
SELECT tests.ok((SELECT jsonb_array_length(j->'creditos') = (SELECT count(*) FROM public.prestamos WHERE cliente_id = tests.id('cli_a')) AND j->'riesgo'->'empresa' IS NOT NULL FROM d), 'trae sus créditos y su riesgo');
SELECT tests.throws(format($$SELECT public.scoring_cliente(%L)$$, tests.id('cli_b')), '42501', NULL, 'no abre clientes de otra empresa');
SELECT tests.as_postgres();
INSERT INTO public.clientes (id, empresa_id, id_cliente, nombre_completo) VALUES ('00000000-0000-0000-0000-0000000000c9', tests.id('emp_a'), 'CLI-0199', 'Sin historia');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.ok((SELECT (j#>>'{cliente,nivel}') = 'Nuevo' AND j->'partes' = 'null' AND j->'cuotas' = '[]' FROM (SELECT public.scoring_cliente('00000000-0000-0000-0000-0000000000c9') j) x), 'un cliente nuevo abre sin desglose');
SELECT tests.eq((SELECT nivel || score FROM public._lead_score(1, 0, 0, 0, 0, 0, 0, 0, 0, 1400, 0)), 'Nuevo-1', 'con su primer crédito sin cuotas vencidas no se califica como crítico');
SELECT tests.eq((SELECT (x->>'saldoActual')::numeric FROM jsonb_array_elements(public.lead_scoring_listado()->'rows') x WHERE x->>'cliente_id' = tests.id('cli_a')::text),
  (SELECT sum(a.saldo_total) FROM public.amortizacion a JOIN public.prestamos p ON p.id = a.prestamo_id WHERE p.cliente_id = tests.id('cli_a') AND a.status <> 'Pagada'), 'el saldo es todo lo que debe');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws(format($$SELECT public.scoring_cliente(%L)$$, tests.id('cli_a')), '42501', NULL, 'el cobrador no ve la calificación');
ROLLBACK;
