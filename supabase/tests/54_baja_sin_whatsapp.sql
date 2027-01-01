-- Una empresa dada de baja no manda WhatsApp automáticos; las demás siguen igual.
BEGIN;
SELECT tests.as_postgres();
DELETE FROM public.whatsapp_cola;
INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje) VALUES (tests.id('emp_a'), '525512340001', 'recibo', 'antes'), (tests.id('emp_b'), '525512340002', 'recibo', 'otra');
INSERT INTO public.wa_numeros (empresa_id, conexion_id, proveedor, estado, nombre) VALUES (tests.id('emp_a'), 'QB', 'qr', 'activo', 'QB');
SELECT public.wa_guardar_mensaje('{"conexion_id":"QB","telefono":"5512340097","direccion":"entrante","origen":"cliente","externo_id":"qb1","texto":"hola"}');
CREATE TEMP TABLE c AS SELECT id, empresa_id, (SELECT m.id FROM public.wa_mensajes m WHERE m.conversacion_id = v.id) AS m FROM public.wa_conversaciones v WHERE telefono = '525512340097';
INSERT INTO public.wa_programados (empresa_id, conversacion_id, texto, enviar_el) SELECT empresa_id, id, 'ya toca', now() FROM c;
INSERT INTO public.wa_programados (empresa_id, conversacion_id, texto, enviar_el) SELECT empresa_id, id, 'mañana', now() + interval '1 day' FROM c;
INSERT INTO public.wa_programados (empresa_id, conversacion_id, texto, enviar_el) SELECT empresa_id, id, 'viejo', now() - interval '25 hours' FROM c;

SELECT tests.as_user(tests.id('super'));
UPDATE public.empresas SET activa = false WHERE id = tests.id('emp_a');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT activa FROM public.empresas WHERE id = tests.id('emp_a')), false, 'quedó de baja');

INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje) VALUES (tests.id('emp_a'), '525512340001', 'recibo', 'nuevo');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE mensaje = 'nuevo'), 0::bigint, 'un recibo nuevo no se encola');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_avisos(tests.id('emp_a'), 'aviso_vencido', current_date, '[{"telefono":"525512340001","mensaje":"debes"}]')), 0::bigint, 'ni los recordatorios del día');
SELECT tests.eq((SELECT string_agg(mensaje, ',') FROM public.whatsapp_cola_claim(50, NULL)), 'otra', 'solo sale lo de la otra empresa');
SELECT tests.eq((SELECT estado || '|' || ultimo_error FROM public.whatsapp_cola WHERE mensaje = 'antes'), 'error|No se envió: la empresa está dada de baja', 'lo que esperaba se cancela');
SELECT tests.eq(public.wa_programados_tomar(5), '[]'::jsonb, 'los programados no salen');
SELECT tests.eq((SELECT string_agg(texto || ':' || estado, ',' ORDER BY enviar_el) FROM public.wa_programados WHERE empresa_id = tests.id('emp_a')), 'viejo:cancelado,ya toca:cancelado,mañana:pendiente', 'se cancela solo lo que ya tocaba');
SELECT tests.eq((SELECT public.wa_ia_turno(id, m)->>'no' FROM c), 'empresa de baja', 'el asistente no contesta');

SELECT tests.as_user(tests.id('super'));
UPDATE public.empresas SET activa = true WHERE id = tests.id('emp_a');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_claim(50, tests.id('emp_a'))), 0::bigint, 'al reactivarla no sale lo viejo');
INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje) VALUES (tests.id('emp_a'), '525512340001', 'recibo', 'de vuelta');
SELECT tests.eq((SELECT string_agg(mensaje, ',') FROM public.whatsapp_cola_claim(50, tests.id('emp_a'))), 'de vuelta', 'y vuelve a mandar normal');
SELECT tests.eq((SELECT public.wa_ia_turno(id, m)->>'no' FROM c), 'atiende una persona', 'el asistente sigue su regla de siempre');
SELECT * FROM (SELECT 1) fin;
ROLLBACK;
