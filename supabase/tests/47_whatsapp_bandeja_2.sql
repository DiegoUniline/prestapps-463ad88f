-- Bandeja de WhatsApp, segunda parte: citas, reacciones, etiquetas, posponer, cerrar, fijar, programar, buscar y quitar mensajes.
BEGIN;
SELECT tests.as_postgres();
INSERT INTO public.hades_config (empresa_id, perfil_id) VALUES (tests.id('emp_a'), 'P-A');
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[{"id":"W1","numero":"525511110001","estado":"activo"},{"id":"W2","numero":"525511110002","estado":"activo"}]');
UPDATE public.wa_numeros SET cobrador_id = tests.id('cob_a') WHERE conexion_id = 'W2';
CREATE FUNCTION pg_temp.m(con text, tel text, dir text, origen text, txt text, ext text, extra jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $$
  SELECT (public.wa_guardar_mensaje(jsonb_build_object('conexion_id', con, 'telefono', tel, 'direccion', dir, 'texto', txt, 'externo_id', ext, 'origen', origen, 'creado_en', clock_timestamp()) || extra)->>'conversacion_id')::uuid $$;
CREATE TEMP TABLE t AS SELECT pg_temp.m('W2', '5551112222', 'entrante', 'cliente', '¿Cuánto debo de mi crédito?', 'm1') AS c, pg_temp.m('W1', '525577776666', 'entrante', 'cliente', 'Info 100%', 'm2') AS otro;
GRANT SELECT ON t TO authenticated;
CREATE FUNCTION pg_temp.conv() RETURNS public.wa_conversaciones LANGUAGE sql AS $$ SELECT w FROM public.wa_conversaciones w JOIN t ON t.c = w.id $$;

-- ── Tiempo de espera y citas ──
SELECT tests.ok((pg_temp.conv()).espera_desde IS NOT NULL, 'cuenta desde el primer mensaje sin contestar');
SELECT pg_temp.m('W2', '5551112222', 'saliente', 'sistema', 'Recibo', 's1');
SELECT tests.ok((pg_temp.conv()).espera_desde IS NOT NULL, 'un aviso automático no cuenta como respuesta');
SELECT pg_temp.m('W2', '5551112222', 'saliente', 'persona', 'Debes $500', 's2', '{"responde_a":"m1"}');
SELECT tests.ok((pg_temp.conv()).espera_desde IS NULL, 'contestar termina la espera');
SELECT tests.eq((SELECT q.externo_id FROM public.wa_mensajes m JOIN public.wa_mensajes q ON q.id = m.responde_a WHERE m.externo_id = 's2'), 'm1', 'guarda a qué mensaje contesta');
SELECT pg_temp.m('W1', '525577776666', 'entrante', 'cliente', 'cita ajena', 'm3', '{"responde_a":"m1"}');
SELECT tests.ok((SELECT responde_a IS NULL FROM public.wa_mensajes WHERE externo_id = 'm3'), 'no cita mensajes de otro chat');
SELECT pg_temp.m('W2', '5551112222', 'saliente', 'sistema', 'Eco', 's3');
SELECT pg_temp.m('W2', '5551112222', 'saliente', 'persona', 'Eco', 's3', '{"responde_a":"m1"}');
SELECT tests.ok((SELECT responde_a IS NOT NULL AND origen = 'persona' FROM public.wa_mensajes WHERE externo_id = 's3'), 'si el aviso de Hades llegó antes, conserva la cita');

-- ── Reacciones, correcciones y borrados ──
SELECT public.wa_reaccion('s2', '👍', 'cliente'), public.wa_reaccion('m1', '🙏', 'negocio');
SELECT tests.eq((SELECT string_agg(coalesce(reaccion_cliente, '-') || coalesce(reaccion_negocio, '-'), ',' ORDER BY externo_id) FROM public.wa_mensajes WHERE externo_id IN ('m1', 's2')), '-🙏,👍-', 'cada lado guarda su reacción');
SELECT public.wa_reaccion('s2', '', 'cliente');
SELECT tests.ok((SELECT reaccion_cliente IS NULL FROM public.wa_mensajes WHERE externo_id = 's2'), 'vacía la quita');
SELECT public.wa_corregido('m1', '¿Cuánto debo hoy?'), public.wa_corregido('m3', NULL);
SELECT tests.eq((SELECT string_agg(texto || ':' || (eliminado_at IS NOT NULL), ',' ORDER BY externo_id) FROM public.wa_mensajes WHERE externo_id IN ('m1', 'm3')), '¿Cuánto debo hoy?:false,cita ajena:true', 'corregido y borrado por el cliente');

-- ── Etiquetas ──
SELECT tests.as_user(tests.id('admin_a'));
INSERT INTO public.wa_etiquetas (empresa_id, nombre, color) VALUES (tests.id('emp_a'), 'Renovar', 'verde'), (tests.id('emp_a'), 'Aclaración', 'rojo');
SELECT tests.throws(format($$INSERT INTO public.wa_etiquetas (empresa_id, nombre) VALUES (%L, 'x')$$, tests.id('emp_b')), '42501', NULL, 'no crea etiquetas en otra empresa');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq((SELECT count(*) FROM public.wa_etiquetas), 2::bigint, 'el cobrador ve las etiquetas');
SELECT tests.throws(format($$INSERT INTO public.wa_etiquetas (empresa_id, nombre) VALUES (%L, 'x')$$, tests.id('emp_a')), '42501', NULL, 'pero no las crea');
SELECT tests.lives($$SELECT public.wa_cambiar((SELECT c FROM t), jsonb_build_object('etiquetas', (SELECT jsonb_agg(id) FROM public.wa_etiquetas) || '["no-existe"]'))$$, 'etiqueta su chat');
SELECT tests.throws($$SELECT public.wa_cambiar((SELECT otro FROM t), '{"etiquetas":[]}')$$, '42501', NULL, 'no el de otros');
SELECT tests.as_user(tests.id('admin_a'));
DELETE FROM public.wa_etiquetas WHERE nombre = 'Aclaración';
SELECT tests.eq(cardinality((pg_temp.conv()).etiquetas), 1, 'borrar una etiqueta la quita de los chats');

-- ── Fijar, cerrar y posponer ──
SELECT public.wa_cambiar((SELECT c FROM t), '{"fijada":true}'), public.wa_cambiar((SELECT c FROM t), '{"fijada":true}');
SELECT tests.eq((pg_temp.conv()).fijada_por, ARRAY[tests.id('admin_a')], 'fijar dos veces no la repite');
SELECT tests.as_user(tests.id('cob_a'));
SELECT public.wa_cambiar((SELECT c FROM t), '{"fijada":false}');
SELECT tests.eq((pg_temp.conv()).fijada_por, ARRAY[tests.id('admin_a')], 'cada quien fija las suyas');
SELECT public.wa_cambiar((SELECT c FROM t), '{"estado":"cerrada"}');
SELECT tests.eq((pg_temp.conv()).estado, 'cerrada', 'cierra');
SELECT tests.throws($$SELECT public.wa_cambiar((SELECT c FROM t), '{"estado":"otra"}')$$, '23514', NULL, 'solo estados conocidos');
SELECT tests.throws($$SELECT public.wa_cambiar((SELECT c FROM t), jsonb_build_object('pospuesta_hasta', now() - interval '1 minute'))$$, 'P0001', NULL, 'no pospone al pasado');
SELECT public.wa_cambiar((SELECT c FROM t), jsonb_build_object('pospuesta_hasta', now() + interval '3 hours'));
SELECT public.wa_accion((SELECT c FROM t), 'leer');
SELECT tests.ok((pg_temp.conv()).pospuesta_hasta > now() AND (pg_temp.conv()).estado = 'abierta', 'pospuesta: sigue así aunque se lea');
SELECT tests.as_postgres();
SELECT pg_temp.m('W2', '5551112222', 'entrante', 'cliente', 'Oye', 'm5');
SELECT tests.ok((pg_temp.conv()).pospuesta_hasta IS NULL AND (pg_temp.conv()).estado = 'abierta', 'si el cliente escribe, vuelve');
UPDATE public.wa_conversaciones SET pospuesta_hasta = now() - interval '1 minute', no_leidos = 0 WHERE id = (SELECT c FROM t);
SELECT tests.as_user(tests.id('cob_a'));
SELECT public.wa_accion((SELECT c FROM t), 'leer');
SELECT tests.ok((pg_temp.conv()).pospuesta_hasta IS NULL, 'al abrir la que volvió deja de estar pospuesta');
SELECT public.wa_accion((SELECT c FROM t), 'tomar'), public.wa_accion((SELECT c FROM t), 'soltar');
SELECT tests.eq((pg_temp.conv()).atiende || coalesce((pg_temp.conv()).asignado_a::text, ''), 'persona', 'soltar la deja sin asignar');

-- ── Buscar ──
SELECT tests.eq((SELECT array_agg(texto) FROM public.wa_buscar('debo hoy')), ARRAY['¿Cuánto debo hoy?'], 'busca dentro de los mensajes');
SELECT tests.eq((SELECT count(*) FROM public.wa_buscar('Info')), 0::bigint, 'el cobrador no encuentra chats ajenos');
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT count(*) FROM public.wa_buscar('100%')) + (SELECT count(*) FROM public.wa_buscar('%%%')), 1::bigint, 'los comodines se buscan tal cual');
SELECT tests.eq((SELECT count(*) FROM public.wa_buscar('cita ajena')), 0::bigint, 'lo borrado no aparece');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM public.wa_buscar('debo')), 0::bigint, 'ni otra empresa');

-- ── Quitar un mensaje del panel ──
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.wa_eliminar_mensaje((SELECT id FROM public.wa_mensajes WHERE externo_id = 'm5'))$$, '42501', NULL, 'el cobrador no quita mensajes');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.wa_eliminar_mensaje((SELECT id FROM public.wa_mensajes WHERE externo_id = 'm5'));
SELECT tests.eq((SELECT eliminado_por FROM public.wa_mensajes WHERE externo_id = 'm5'), tests.id('admin_a'), 'queda quién lo quitó');
SELECT tests.eq((pg_temp.conv()).vista_previa, 'Mensaje eliminado', 'y no se asoma en la lista');
SELECT tests.throws($$SELECT public.wa_eliminar_mensaje(gen_random_uuid())$$, '42501', NULL, 'un mensaje que no existe');

-- ── Programar ──
SELECT tests.as_user(tests.id('cob_a'));
CREATE TEMP TABLE p AS SELECT public.wa_programar((SELECT c FROM t), ' Recuerda tu pago ', now() + interval '2 hours') AS a, public.wa_programar((SELECT c FROM t), 'Otro', now() + interval '3 hours') AS b;
GRANT SELECT ON p TO authenticated;
SELECT tests.throws($$SELECT public.wa_programar((SELECT c FROM t), 'x', now() + interval '25 hours')$$, 'P0001', NULL, 'no fuera de las 24 horas');
SELECT tests.throws($$SELECT public.wa_programar((SELECT otro FROM t), 'x', now() + interval '1 hour')$$, '42501', NULL, 'ni en chats ajenos');
SELECT tests.throws($$UPDATE public.wa_programados SET texto = 'x'$$, '42501', NULL, 'la tabla no se escribe directo');
SELECT tests.throws($$SELECT public.wa_programados_tomar(5)$$, '42501', NULL, 'solo el servidor los manda');
SELECT public.wa_programado_cancelar((SELECT b FROM p));
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM public.wa_programados), 0::bigint, 'otra empresa no los ve');
SELECT tests.as_postgres();
SELECT tests.eq(public.wa_programados_tomar(5), '[]'::jsonb, 'antes de la hora no sale nada');
UPDATE public.wa_programados SET enviar_el = now() - interval '1 minute';
SELECT tests.eq((SELECT string_agg((x->>'texto') || '|' || (x->>'conexion_id') || '|' || (x->>'ventana'), ',') FROM jsonb_array_elements(public.wa_programados_tomar(5)) x), 'Recuerda tu pago|W2|true', 'sale el que toca, no el cancelado');
SELECT tests.eq(public.wa_programados_tomar(5), '[]'::jsonb, 'no se toma dos veces');
SELECT public.wa_programado_resultado((SELECT a FROM p), 'Sin respuesta', true);
SELECT tests.eq((SELECT estado FROM public.wa_programados WHERE id = (SELECT a FROM p)), 'pendiente', 'una falla pasajera se reintenta');
SELECT count(public.wa_programados_tomar(5));
SELECT public.wa_programado_resultado((SELECT a FROM p), 'Número inválido', false);
SELECT tests.eq((SELECT estado || '|' || error FROM public.wa_programados WHERE id = (SELECT a FROM p)), 'fallido|Número inválido', 'una definitiva queda con su motivo');
SELECT tests.ok(EXISTS (SELECT 1 FROM public.notificaciones WHERE user_id = tests.id('cob_a') AND titulo = 'No salió un mensaje programado'), 'y avisa');

-- Pase a persona: sigue contando la espera aunque la IA haya contestado.
UPDATE public.wa_conversaciones SET espera_desde = NULL, espera_persona = false WHERE id = (SELECT c FROM t);
SELECT public.wa_pasar((SELECT c FROM t), 'Pide descuento');
SELECT pg_temp.m('W2', '5551112222', 'saliente', 'ia', 'Te comunico', 'i1');
SELECT tests.ok((pg_temp.conv()).espera_desde IS NOT NULL, 'el pase a persona mantiene la espera');
SELECT * FROM (SELECT 1) fin;
ROLLBACK;
