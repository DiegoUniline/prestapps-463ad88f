-- Avisos por la cola, pausa por desconexión, caducidad y un solo aviso a los administradores.
BEGIN;
SELECT tests.as_postgres();
DELETE FROM public.whatsapp_cola; DELETE FROM public.notificaciones; DELETE FROM public.whatsapp_log;
SELECT tests.as_service();
SELECT tests.eq((SELECT array_agg(t ORDER BY t) FROM public.whatsapp_cola_avisos(tests.id('emp_a'), 'aviso_vencido', '2026-12-26',
  '[{"telefono":"5213170000001","mensaje":"uno","datos":{}},{"telefono":"5213170000002","mensaje":"dos","datos":{}},{"telefono":"5213170000002","mensaje":"dos bis","datos":{}},{"telefono":"12","mensaje":"corto"}]') t),
  ARRAY['5213170000001', '5213170000002'], 'encola un aviso por teléfono y descarta los no válidos');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_avisos(tests.id('emp_a'), 'aviso_vencido', '2026-12-26', '[{"telefono":"5213170000001","mensaje":"uno"}]')), 0::bigint,
  'repetir el mismo día no duplica');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_avisos(tests.id('emp_a'), 'aviso_vencido', '2026-12-27', '[{"telefono":"5213170000001","mensaje":"uno"}]')), 1::bigint,
  'al día siguiente sí');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_avisos(tests.id('emp_b'), 'aviso_vencido', '2026-12-26', '[{"telefono":"5213170000001","mensaje":"uno"}]')), 1::bigint,
  'la clave es por empresa');
SELECT tests.as_postgres();
INSERT INTO public.whatsapp_cola (empresa_id, telefono, mensaje) VALUES (tests.id('emp_a'), '5213179999999', 'comprobante');
SELECT tests.as_service();
SELECT tests.eq((SELECT mensaje FROM public.whatsapp_cola_claim(1, tests.id('emp_a'))), 'comprobante', 'los comprobantes salen antes que los avisos');

CREATE TEMP TABLE c AS SELECT * FROM public.whatsapp_cola_claim(1, tests.id('emp_a'));
SELECT tests.eq(public.whatsapp_cola_pausar(tests.id('emp_a'), ARRAY(SELECT id FROM c), 'WhatsApp está desconectado.'), 3, 'pausa lo reclamado y lo pendiente');
SELECT tests.eq((SELECT estado || ':' || intentos || ':' || (proximo_intento = now() + interval '10 minutes')::text FROM public.whatsapp_cola WHERE id = (SELECT id FROM c)),
  'pendiente:0:true', 'la pausa no gasta intentos y espera 10 min');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_claim(50, tests.id('emp_a'))), 0::bigint, 'en pausa no se reclama nada');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_claim(50, tests.id('emp_b'))), 1::bigint, 'la otra empresa sigue enviando');
SELECT public.whatsapp_cola_pausar(tests.id('emp_a'), '{}', 'WhatsApp está desconectado.');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) > 0 AND count(*) = (SELECT count(*) FROM public.profiles p JOIN public.user_roles r ON r.user_id = p.id WHERE p.empresa_id = tests.id('emp_a') AND r.role IN ('admin', 'supervisor')) FROM public.notificaciones WHERE titulo = 'WhatsApp desconectado'), true, 'cada administrador recibe un solo aviso');

-- Caducidad
UPDATE public.whatsapp_cola SET caduca_at = now() - interval '1 min' WHERE empresa_id = tests.id('emp_a') AND clave LIKE '%:2026-12-26' AND estado = 'pendiente';
SELECT tests.as_service();
SELECT public.whatsapp_cola_claim(50, tests.id('emp_a'));
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola WHERE estado = 'error' AND ultimo_error LIKE 'No se envió a tiempo%'), 2::bigint, 'lo caducado queda como no enviado');
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_log WHERE status = 'error' AND tipo = 'aviso_vencido'), 2::bigint, 'y aparece en el historial');
SELECT tests.eq((SELECT count(*) FROM public.notificaciones WHERE titulo = 'WhatsApp falló'), 0::bigint, 'sin otro aviso si ya se avisó de la desconexión');
SELECT tests.as_service();
SELECT tests.eq((SELECT count(*) FROM public.whatsapp_cola_avisos(tests.id('emp_a'), 'aviso_vencido', '2026-12-26', '[{"telefono":"5213170000001","mensaje":"otra vez"}]')), 1::bigint,
  'un aviso fallido se puede volver a mandar el mismo día');

-- El cliente pagó mientras esperaba
SELECT tests.as_postgres();
CREATE TEMP TABLE q AS SELECT id FROM public.amortizacion WHERE status IN ('Pendiente', 'Parcial', 'Vencida') LIMIT 1;
SELECT tests.eq((SELECT count(*) FROM q), 1::bigint, 'hay una cuota pendiente de prueba');
DELETE FROM public.whatsapp_cola;
INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje, clave, datos) VALUES
  (tests.id('emp_a'), '5213170000001', 'aviso_vencido', 'debe', 'k1', jsonb_build_object('cuotas', ARRAY(SELECT id FROM q))),
  (tests.id('emp_a'), '5213170000002', 'aviso_vencido', 'pagó', 'k2', jsonb_build_object('cuotas', ARRAY[gen_random_uuid()]));
SELECT tests.as_service();
SELECT tests.eq((SELECT array_agg(mensaje) FROM public.whatsapp_cola_claim(50, tests.id('emp_a'))), ARRAY['debe'], 'no se le cobra a quien ya pagó');

SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.throws(format($$SELECT public.whatsapp_cola_avisos(%L, 'x', '2026-12-26', '[]')$$, tests.id('emp_a')), '42501', NULL, 'un usuario no puede encolar avisos directo');
SELECT tests.throws(format($$SELECT public.whatsapp_cola_pausar(%L, '{}', 'x')$$, tests.id('emp_a')), '42501', NULL, 'ni pausar la cola');
ROLLBACK;
