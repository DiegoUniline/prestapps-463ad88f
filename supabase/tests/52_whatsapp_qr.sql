-- WhatsApp por QR: conexión, caídas, revisión, uptime y convivencia con el oficial.
BEGIN;
SELECT tests.as_postgres();
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[{"id":"W1","numero":"525511110001","estado":"activo"}]');
CREATE FUNCTION pg_temp.qr(emp text, c text, est text DEFAULT 'conectando') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.wa_numeros (empresa_id, conexion_id, proveedor, estado, nombre) VALUES (tests.id(emp), c, 'qr', est, c) RETURNING id $$;
CREATE FUNCTION pg_temp.n(c text) RETURNS public.wa_numeros LANGUAGE sql AS $$ SELECT w FROM public.wa_numeros w WHERE conexion_id = c $$;
CREATE FUNCTION pg_temp.avisos() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.notificaciones WHERE titulo LIKE 'WhatsApp %' $$;
DELETE FROM public.whatsapp_config WHERE empresa_id = tests.id('emp_b');

-- ── Conectar ──
SELECT pg_temp.qr('emp_b', 'QB');
SELECT tests.ok(public.wa_numero_para(tests.id('emp_b'), '525500000001') IS NULL, 'mientras no escanea, sigue lo anterior');
SELECT tests.eq(public.wa_qr_evento('QB', 'caida')->>'cambio', 'false', 'esperando el código no cuenta como caída');
SELECT tests.eq((SELECT count(*) FROM public.wa_caidas), 0::bigint, 'ni se anota');
SELECT tests.eq(public.wa_qr_evento('QB', 'conectado', '5215522220001')->>'cambio', 'true', 'conecta');
SELECT tests.eq((pg_temp.n('QB')).numero, '525522220001', 'guarda el número sin el 1');
SELECT tests.ok((pg_temp.n('QB')).principal AND (pg_temp.n('QB')).estado = 'activo', 'queda como principal');
SELECT tests.ok((SELECT activo AND enviar_recibo_pago FROM public.whatsapp_config WHERE empresa_id = tests.id('emp_b')), 'enciende los comprobantes la primera vez');
SELECT tests.eq(public.wa_numero_para(tests.id('emp_b'), '525500000001')->>'ventana', 'true', 'por QR no hay límite de 24 horas');
SELECT tests.eq(public.wa_numero_para(tests.id('emp_b'), '525500000001')->>'proveedor', 'qr', 'dice por dónde sale');
SELECT tests.eq(public.wa_qr_evento('QB', 'conectado', '5215522220001')->>'cambio', 'false', 'el aviso repetido no hace nada');
SELECT tests.eq(public.wa_qr_evento('NADA', 'conectado')->>'error', 'numero', 'conexión desconocida');

-- ── Con el oficial ya conectado ──
SELECT pg_temp.qr('emp_a', 'QA');
SELECT public.wa_qr_evento('QA', 'conectado', '525533330001');
SELECT tests.ok((pg_temp.n('W1')).principal AND NOT (pg_temp.n('QA')).principal, 'el principal no cambia solo');
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[]');
SELECT tests.eq((pg_temp.n('QA')).estado, 'activo', 'leer las cuentas de Meta no apaga el QR');
SELECT tests.ok((pg_temp.n('QA')).principal, 'si el oficial se cae, el QR toma su lugar');
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[{"id":"W1","numero":"525511110001","estado":"activo"}]');

-- ── Mismo teléfono dos veces ──
SELECT pg_temp.qr('emp_a', 'QA2');
SELECT tests.eq(public.wa_qr_evento('QA2', 'conectado', '525533330001')->>'error', 'repetido', 'no conecta dos veces el mismo teléfono');

-- ── Caídas ──
SELECT public.wa_qr_evento('QA', 'caida', NULL, 503), public.wa_qr_evento('QA', 'caida', NULL, 503);
SELECT tests.eq((SELECT count(*) FROM public.wa_caidas WHERE hasta IS NULL), 1::bigint, 'una sola caída abierta');
SELECT tests.eq(pg_temp.avisos(), 0::bigint, 'un corte breve no molesta');
UPDATE public.wa_caidas SET desde = now() - interval '11 minutes' WHERE hasta IS NULL;
SELECT public.wa_qr_evento('QA', 'caida');
CREATE TEMP TABLE a1 AS SELECT pg_temp.avisos() AS n;
SELECT tests.ok((SELECT n > 0 FROM a1), 'si dura más de 10 minutos, avisa');
SELECT public.wa_qr_evento('QA', 'caida');
SELECT tests.eq(pg_temp.avisos(), (SELECT n FROM a1), 'una sola vez');
INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje, estado, proximo_intento, ultimo_error)
VALUES (tests.id('emp_a'), '525500000009', 'manual', 'espera', 'pendiente', now() + interval '1 hour', 'WhatsApp está desconectado. Se reconecta solo'),
       (tests.id('emp_a'), '525500000009', 'manual', 'otra', 'pendiente', now() + interval '1 hour', 'Otro error');
SELECT tests.ok((public.wa_qr_evento('QA', 'conectado')->>'desde') IS NOT NULL, 'al volver dice desde cuándo faltan mensajes');
SELECT tests.eq((SELECT string_agg(mensaje, ',') FROM public.whatsapp_cola WHERE mensaje IN ('espera', 'otra') AND proximo_intento <= now()), 'espera', 'sale solo lo que esperaba la conexión');
SELECT tests.eq((pg_temp.n('QA')).numero, '525533330001', 'sin dato conserva su número');

-- ── Sesión cerrada ──
SELECT public.wa_qr_evento('QA', 'cerrado', NULL, 401);
SELECT tests.ok((pg_temp.n('QA')).estado = 'desconectado' AND (pg_temp.n('QA')).detalle LIKE '%Escanea%', 'pide escanear otra vez');
SELECT tests.ok(pg_temp.avisos() > (SELECT n FROM a1), 'y avisa a los administradores');
SELECT tests.ok((pg_temp.n('W1')).principal, 'pasa a otro número conectado');
SELECT tests.eq(public.wa_qr_evento('QA', 'cerrado', NULL, 401)->>'cambio', 'false', 'el cierre repetido no vuelve a avisar');
SELECT public.wa_guardar_mensaje(jsonb_build_object('conexion_id', 'QA', 'telefono', '525500000009', 'direccion', 'entrante', 'texto', 'hola', 'externo_id', 'X1', 'origen', 'cliente'));
CREATE TEMP TABLE viejo AS SELECT id FROM public.wa_numeros WHERE conexion_id = 'QA';
SELECT public.wa_qr_evento('QA2', 'conectado', '5215533330001');
SELECT tests.eq((pg_temp.n('QA2')).id, (SELECT id FROM viejo), 'conectarlo como nuevo recupera su lugar y sus chats');
SELECT tests.eq((SELECT count(*) FROM public.wa_numeros WHERE empresa_id = tests.id('emp_a') AND proveedor = 'qr'), 1::bigint, 'sin duplicarlo');

-- ── Ids repetidos entre empresas ──
SELECT public.wa_guardar_mensaje(jsonb_build_object('conexion_id', 'QB', 'telefono', '525500000009', 'direccion', 'entrante', 'texto', 'original', 'externo_id', 'X1', 'origen', 'cliente'));
SELECT public.wa_corregido('X1', NULL, tests.id('emp_b')), public.wa_reaccion('X1', '👍', 'negocio', tests.id('emp_b'));
SELECT tests.ok((SELECT eliminado_at IS NULL AND reaccion_negocio IS NULL FROM public.wa_mensajes WHERE externo_id = 'X1' AND empresa_id = tests.id('emp_a')), 'un aviso no toca mensajes de otra empresa');

-- ── Revisión periódica ──
UPDATE public.wa_numeros SET revisado_at = now() - interval '11 minutes' WHERE conexion_id IN ('QA2', 'QB');
SELECT pg_temp.qr('emp_b', 'QVIEJO');
UPDATE public.wa_numeros SET created_at = now() - interval '2 hours' WHERE conexion_id = 'QVIEJO';
CREATE TEMP TABLE rev AS SELECT public.wa_qr_por_revisar() AS r;
SELECT tests.eq((SELECT jsonb_array_length(r->'revisar') FROM rev), 2, 'toca revisar los dos conectados');
SELECT tests.eq((SELECT r->'borrar' FROM rev), '["QVIEJO"]'::jsonb, 'quita el que nadie terminó de conectar');
SELECT tests.eq(jsonb_array_length(public.wa_qr_por_revisar()->'revisar'), 0, 'y no los repite enseguida');

-- ── Estabilidad y permisos ──
UPDATE public.wa_numeros SET conectado_at = now() - interval '10 days' WHERE conexion_id = 'QA2';
DELETE FROM public.wa_caidas;
INSERT INTO public.wa_caidas (numero_id, desde, hasta) SELECT id, now() - interval '5 days', now() - interval '4 days' FROM viejo;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT v->>'pct' FROM jsonb_each(public.wa_salud()) AS x(k, v)), '90.00', 'calcula el tiempo en línea, solo de mi empresa');
SELECT tests.throws($$SELECT public.wa_qr_evento('QA2', 'cerrado')$$, '42501', NULL, 'nadie finge una desconexión');
SELECT tests.throws($$SELECT public.wa_numero_sistema(NULL)$$, '42501', NULL, 'ni elige el número de FINAMEC');
SELECT tests.throws($$SELECT * FROM public.wa_caidas$$, '42501', NULL, 'las caídas no se leen directo');
SELECT tests.as_postgres();
SELECT public.wa_numero_sistema((SELECT id FROM viejo));
SELECT tests.ok((pg_temp.n('QA2')).sistema, 'FINAMEC usa ese número');
SELECT tests.throws($$SELECT public.wa_numero_sistema((SELECT id FROM public.wa_numeros WHERE conexion_id = 'W1'))$$, 'P0001', NULL, 'solo números por QR');

-- ── Pausar un número no detiene a la empresa ──
DELETE FROM public.whatsapp_cola;
INSERT INTO public.whatsapp_cola (empresa_id, telefono, tipo, mensaje, estado) VALUES (tests.id('emp_a'), '525500000001', 'manual', 'mio', 'enviando'), (tests.id('emp_a'), '525500000002', 'manual', 'ajeno', 'pendiente');
SELECT tests.eq(public.whatsapp_cola_pausar(tests.id('emp_a'), ARRAY(SELECT id FROM public.whatsapp_cola WHERE mensaje = 'mio'), 'WhatsApp está desconectado.', 2, true), 1, 'solo pausa sus mensajes');
ROLLBACK;
