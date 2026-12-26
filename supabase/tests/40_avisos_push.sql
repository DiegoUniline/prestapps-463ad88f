-- Avisos en el teléfono: suscripción, cola, agrupado y aislamiento.
BEGIN;
SELECT tests.as_postgres();
CREATE SCHEMA IF NOT EXISTS net;
CREATE TABLE net.llamadas (url text);
CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 1000) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.llamadas VALUES (url); SELECT 1::bigint $$;
CREATE FUNCTION pg_temp.avisar(p_user uuid, p_tipo text, p_titulos text[]) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link) SELECT tests.id('emp_a'), p_user, p_tipo, t, 'detalle ' || t, '/prestamos/1' FROM unnest(p_titulos) t $$;
CREATE FUNCTION pg_temp.url(k text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://fcm.googleapis.com/fcm/send/' || k $$;

SELECT pg_temp.avisar(tests.id('admin_a'), 'warning', ARRAY['sin equipo']);
SELECT tests.eq((SELECT count(*) FROM net.llamadas) + (SELECT count(*) FROM public.push_cola), 0::bigint, 'sin equipos registrados no se encola ni se llama a nadie');

SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format($$SELECT public.push_suscribir(%L, %L, %L)$$, pg_temp.url('uno'), repeat('B', 87), repeat('a', 22)), 'registra su equipo');
SELECT tests.throws(format($$SELECT public.push_suscribir('https://127.0.0.1/x', %L, %L)$$, repeat('B', 87), repeat('a', 22)), 'P0001', NULL, 'rechaza direcciones que no son de avisos');
SELECT tests.throws(format($$SELECT public.push_suscribir('https://fcm.googleapis.com.malo.mx/x', %L, %L)$$, repeat('B', 87), repeat('a', 22)), 'P0001', NULL, 'también las que lo aparentan');
SELECT tests.throws($$SELECT * FROM public.push_suscripciones$$, '42501', NULL, 'las llaves de los equipos no se leen directo');
SELECT tests.throws($$SELECT * FROM public.push_tomar()$$, '42501', NULL, 'solo el servidor toma la cola');
SELECT tests.throws($$SELECT public.push_listo('{}', '{}')$$, '42501', NULL, 'y solo él la vacía');

SELECT tests.as_postgres();
SELECT pg_temp.avisar(tests.id('admin_a'), 'success', ARRAY['Pago $100']);
SELECT tests.eq((SELECT count(*) FROM public.push_cola), 0::bigint, 'los pagos no avisan si no los pidió');
SELECT pg_temp.avisar(tests.id('admin_a'), 'warning', ARRAY['Tope superado']);
SELECT tests.eq((SELECT count(*) || ' ' || min(url) FROM net.llamadas), '1 https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/push-avisos', 'una alerta llama a la función');
CREATE TEMP TABLE t1 AS SELECT * FROM public.push_tomar();
SELECT tests.eq((SELECT titulo || '|' || mensaje || '|' || link || '|' || (sin_leer >= 3) FROM t1), 'Tope superado|detalle Tope superado|/prestamos/1|true', 'un aviso llega con su detalle y el número sin leer');
SELECT tests.eq((SELECT count(*) FROM public.push_tomar()), 0::bigint, 'lo apartado no se entrega dos veces');
UPDATE public.push_cola SET tomada_en = now() - interval '3 minutes';
SELECT tests.eq((SELECT count(*) FROM public.push_tomar()), 1::bigint, 'si no se confirmó, se vuelve a intentar');
SELECT public.push_listo((SELECT avisos FROM t1), '{}');
SELECT tests.eq((SELECT count(*) FROM public.push_cola), 0::bigint, 'al confirmar sale de la cola');

SELECT tests.as_user(tests.id('admin_a'));
SELECT public.push_suscribir(pg_temp.url('uno'), repeat('B', 87), repeat('a', 22), true);
SELECT tests.as_postgres();
SELECT pg_temp.avisar(tests.id('admin_a'), 'success', ARRAY['Pago $1', 'Pago $2', 'Pago $3']);
SELECT tests.eq((SELECT titulo || '|' || link FROM public.push_tomar()), 'Tienes 3 avisos nuevos|/dashboard', 'varios juntos llegan como uno solo');
SELECT public.push_listo(ARRAY(SELECT notificacion_id FROM public.push_cola), '{}');

-- El mismo equipo con otra persona, y una persona dada de baja.
SELECT tests.as_user(tests.id('cob_a'));
SELECT public.push_suscribir(pg_temp.url('uno'), repeat('B', 87), repeat('a', 22));
SELECT tests.as_postgres();
SELECT tests.eq((SELECT array_agg(user_id) FROM public.push_suscripciones), ARRAY[tests.id('cob_a')], 'un equipo solo recibe los avisos de quien lo usa');
SELECT pg_temp.avisar(tests.id('cob_a'), 'info', ARRAY['Nueva ruta']);
UPDATE public.profiles SET activo = false WHERE id = tests.id('cob_a');
SELECT tests.eq((SELECT count(*) FROM public.push_tomar()), 0::bigint, 'a un usuario inactivo no se le avisa');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.push_baja(pg_temp.url('uno'));
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.push_suscripciones), 0::bigint, 'el equipo se puede dar de baja');

-- Si el envío falla, el aviso (y el cobro que lo creó) se guarda igual.
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.push_suscribir(pg_temp.url('dos'), repeat('B', 87), repeat('a', 22), true);
SELECT tests.as_postgres();
CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 1000) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'caído'; END $$;
SELECT tests.lives($$SELECT pg_temp.avisar(tests.id('admin_a'), 'success', ARRAY['Pago seguro'])$$, 'una falla de los avisos no detiene la operación');
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'Pago seguro'), 1::bigint, 'y el aviso queda en la campana');
ROLLBACK;
