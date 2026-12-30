-- Reenviar lo que no salió y esperar a que WhatsApp vuelva.
BEGIN;
SELECT tests.as_postgres();
-- La base de prueba no trae Storage.
DO $$ BEGIN CREATE SCHEMA IF NOT EXISTS storage; CREATE TABLE IF NOT EXISTS storage.objects (bucket_id text, name text); END $$;
CREATE FUNCTION pg_temp.falla(clave text, tipo text, error text, media text DEFAULT NULL, media_tipo text DEFAULT NULL, ligado boolean DEFAULT true, hace interval DEFAULT '1 hour') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid; l uuid;
BEGIN
  INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje, estado, intentos, ultimo_error, media_url, media_tipo, created_at, caduca_at)
  VALUES (tests.id('emp_a'), '525512340099', tipo, clave, 'error', 6, error, media, media_tipo, now() - hace, now() - interval '1 minute') RETURNING id INTO c;
  INSERT INTO public.whatsapp_log (empresa_id, telefono, tipo, mensaje, status, error_detalle, cola_id, created_at)
  VALUES (tests.id('emp_a'), '525512340099', tipo, clave, 'error', error, CASE WHEN ligado THEN c END, now() - hace + interval '1 minute') RETURNING id INTO l;
  RETURN l;
END $$;
CREATE TEMP TABLE f AS SELECT pg_temp.falla('uno', 'recibo', 'WhatsApp está desconectado') AS uno,
  pg_temp.falla('viejo', 'manual', '{"waUploadToServer"}', ligado => false) AS viejo,
  pg_temp.falla('foto', 'recibo', 'x', 'https://x.co/storage/v1/object/public/empresa-assets/temp-receipts/a/nohay.png', 'image') AS foto,
  pg_temp.falla('pdf', 'documento', 'x', 'https://x.co/storage/v1/object/public/empresa-assets/temp-receipts/a/nohay.pdf', 'file') AS pdf,
  pg_temp.falla('malo', 'manual', '{"exists":false}') AS malo,
  pg_temp.falla('aviso', 'aviso_vencido', 'x', hace => '30 hours') AS aviso;
GRANT SELECT ON f TO authenticated;
CREATE FUNCTION pg_temp.c(m text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$ SELECT estado || '|' || intentos || '|' || (proximo_intento <= now() AND caduca_at > now()) || '|' || (media_url IS NULL) FROM public.whatsapp_cola WHERE mensaje = m $$;

SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws('SELECT public.whatsapp_reenviar(ARRAY[(SELECT uno FROM f)])', 'P0001', NULL, 'un cobrador no reenvía');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(public.whatsapp_reenviar(ARRAY[(SELECT uno FROM f)])->>'reenviados', '0', 'otra empresa tampoco');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(public.whatsapp_reenviar(ARRAY[(SELECT uno FROM f)])->>'reenviados', '1', 'reenvía');
SELECT tests.eq(pg_temp.c('uno'), 'pendiente|0|true|true', 'vuelve a la cola con todos sus intentos y sin caducar');
SELECT tests.eq(public.whatsapp_reenviar(ARRAY[(SELECT uno FROM f)])->'omitidos'->0->>'motivo', 'Ya se está reenviando', 'dos clics no lo duplican');
SELECT tests.eq(public.whatsapp_reenviar(ARRAY[(SELECT viejo FROM f)])->>'reenviados', '1', 'también los fallos de antes');
SELECT tests.eq(pg_temp.c('viejo'), 'pendiente|0|true|true', 'encuentra su fila');
SELECT tests.eq(public.whatsapp_reenviar(ARRAY[(SELECT foto FROM f)])->>'reenviados', '1', 'sin la imagen');
SELECT tests.eq(pg_temp.c('foto'), 'pendiente|0|true|true', 'sale como texto');
SELECT tests.ok(public.whatsapp_reenviar(ARRAY[(SELECT pdf FROM f)])->'omitidos'->0->>'motivo' LIKE 'El archivo ya no%', 'un documento sin archivo lo dice');
SELECT tests.ok(public.whatsapp_reenviar(ARRAY[(SELECT malo FROM f)])->'omitidos'->0->>'motivo' LIKE 'Ese número no tiene%', 'sin WhatsApp no insiste');
SELECT tests.ok(public.whatsapp_reenviar(ARRAY[(SELECT aviso FROM f)])->'omitidos'->0->>'motivo' LIKE 'Ese aviso ya pasó%', 'un aviso de ayer no sale hoy');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE telefono = '525512340099'), 6::bigint, 'no se crearon filas de más');
UPDATE public.whatsapp_cola SET estado = 'enviado' WHERE mensaje = 'uno';
UPDATE public.whatsapp_log SET reenviado_at = NULL WHERE mensaje = 'uno';
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq(public.whatsapp_reenviar(ARRAY[(SELECT uno FROM f)])->'omitidos'->0->>'motivo', 'Ese mensaje sí se envió', 'lo que ya salió no se repite');

-- Un mensaje de la bandeja espera sin gastar intentos.
SELECT tests.as_postgres();
INSERT INTO public.wa_numeros (empresa_id, conexion_id, proveedor, estado, nombre) VALUES (tests.id('emp_a'), 'QX', 'qr', 'activo', 'QX');
SELECT public.wa_guardar_mensaje('{"conexion_id":"QX","telefono":"5512340098","direccion":"entrante","origen":"cliente","externo_id":"qx1","texto":"hola"}');
CREATE TEMP TABLE g AS WITH x AS (INSERT INTO public.wa_programados (empresa_id, conversacion_id, texto, enviar_el, archivo)
  SELECT empresa_id, id, '', now(), '{"ruta":"a/b.pdf"}' FROM public.wa_conversaciones WHERE telefono = '525512340098' RETURNING id) SELECT id FROM x;
GRANT SELECT ON g TO authenticated;
SELECT tests.throws($$INSERT INTO public.wa_programados (empresa_id, conversacion_id, texto, enviar_el) SELECT empresa_id, conversacion_id, '', now() FROM public.wa_programados LIMIT 1$$, '23514', NULL, 'vacío no');
DO $$ BEGIN FOR i IN 1..8 LOOP PERFORM public.wa_programados_tomar(5); PERFORM public.wa_programado_resultado((SELECT id FROM g), 'WhatsApp está desconectado', true, true); END LOOP; END $$;
SELECT tests.eq((SELECT estado || '|' || intentos FROM public.wa_programados WHERE id = (SELECT id FROM g)), 'pendiente|0', 'aguanta la desconexión');
UPDATE public.wa_numeros SET estado = 'desconectado' WHERE conexion_id = 'QX';
SELECT tests.eq(public.wa_programados_tomar(5), '[]'::jsonb, 'con el número desconectado no se toma');
UPDATE public.wa_programados SET enviar_el = now() - interval '25 hours' WHERE id = (SELECT id FROM g);
SELECT public.wa_programados_tomar(5);
SELECT tests.eq((SELECT estado FROM public.wa_programados WHERE id = (SELECT id FROM g)), 'fallido', 'al día se da por perdido');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.throws('SELECT public.wa_programado_reintentar((SELECT id FROM g))', NULL, NULL, 'otra empresa no lo reintenta');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.wa_programado_reintentar((SELECT id FROM g));
SELECT tests.as_postgres();
UPDATE public.wa_numeros SET estado = 'activo' WHERE conexion_id = 'QX';
SELECT tests.ok((SELECT (x->>'archivo') IS NOT NULL AND (x->>'desde') IS NOT NULL FROM jsonb_array_elements(public.wa_programados_tomar(5)) x), 'se reintenta con su archivo y revisando si ya había salido');
SELECT * FROM (SELECT 1) fin;
ROLLBACK;
