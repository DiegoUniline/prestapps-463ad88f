-- Planes: qué abre cada uno, límite de usuarios, IA incluida y números de WhatsApp.
BEGIN;
CREATE FUNCTION pg_temp.plan(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('f1a00000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.pone(p_plan uuid, p_n int, p_estado text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.suscripciones (empresa_id, plan_id, num_usuarios, precio_base, estado) VALUES (tests.id('emp_a'), p_plan, p_n, 1, p_estado)
  ON CONFLICT (empresa_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, num_usuarios = EXCLUDED.num_usuarios, estado = EXCLUDED.estado $$;
CREATE FUNCTION pg_temp.abre(f text) RETURNS boolean LANGUAGE sql AS $$ SELECT public._plan_incluye(tests.id('emp_a'), f) $$;
CREATE FUNCTION pg_temp.max() RETURNS int LANGUAGE sql AS $$ SELECT max_usuarios FROM public.empresas WHERE id = tests.id('emp_a') $$;
CREATE FUNCTION pg_temp.ia() RETURNS text LANGUAGE sql AS $$ SELECT concat_ws('/', contratada::text, limite, precio::int) FROM public.wa_ia WHERE empresa_id = tests.id('emp_a') $$;
CREATE UNIQUE INDEX IF NOT EXISTS suscripciones_empresa_prueba ON public.suscripciones (empresa_id);
DELETE FROM public.suscripciones WHERE empresa_id = tests.id('emp_a');
DELETE FROM public.wa_numeros WHERE empresa_id = tests.id('emp_a');
DELETE FROM public.wa_ia WHERE empresa_id = tests.id('emp_a');

SELECT tests.eq((SELECT string_agg(nombre || ' ' || precio_base_mes::int || ' ' || usuarios_incluidos || ' ' || precio_usuario_extra::int, ', ' ORDER BY precio_base_mes) FROM public.planes WHERE activo),
  'Básico 1200 3 300, Profesional 1380 4 300, Total 1500 5 300', 'solo se venden los tres planes');
SELECT tests.eq(pg_temp.abre('crm'), true, 'sin suscripción no se cierra nada');
SELECT pg_temp.pone(pg_temp.plan(1), 3, 'trial');
SELECT tests.eq(pg_temp.abre('crm'), true, 'la prueba lo abre todo');
SELECT pg_temp.pone(pg_temp.plan(1), 3, 'activa');
SELECT tests.eq(pg_temp.abre('gps') OR pg_temp.abre('crm'), false, 'el Básico no trae GPS ni CRM');
SELECT tests.eq(pg_temp.max(), 3, 'al activar, su límite de usuarios es el que contrató');
SELECT pg_temp.pone(pg_temp.plan(2), 6, 'activa');
SELECT tests.eq(pg_temp.abre('gps') AND pg_temp.abre('riesgo') AND pg_temp.abre('mensajes') AND NOT pg_temp.abre('supervision'), true, 'el Profesional abre mapa, riesgo y mensajes');
SELECT tests.eq(pg_temp.max(), 6, 'pagar usuarios extra permite crearlos');
SELECT pg_temp.pone(pg_temp.plan(2), 9, 'pendiente_pago');
SELECT tests.eq(pg_temp.max(), 6, 'sin pagar no sube');
INSERT INTO public.planes (id, nombre, precio_base_mes, activo) VALUES ('00000000-0000-0000-0000-0000000000f1', 'Anterior', 999, false);
SELECT pg_temp.pone('00000000-0000-0000-0000-0000000000f1', 10, 'activa');
SELECT tests.eq(pg_temp.abre('crm') AND pg_temp.abre('numeros'), true, 'un plan anterior conserva todo');

-- IA incluida en el Total
SELECT pg_temp.pone(pg_temp.plan(3), 5, 'activa');
SELECT tests.eq(pg_temp.ia(), 'true/50/0', 'el Total trae 50 respuestas sin costo');
SELECT pg_temp.pone(pg_temp.plan(1), 5, 'activa');
SELECT tests.eq(pg_temp.ia(), 'false/500/690', 'al bajar de plan se quitan');
UPDATE public.wa_ia SET contratada = true WHERE empresa_id = tests.id('emp_a');
SELECT pg_temp.pone(pg_temp.plan(3), 5, 'activa');
SELECT pg_temp.pone(pg_temp.plan(1), 5, 'activa');
SELECT tests.eq(pg_temp.ia(), 'true/500/690', 'el agente contratado aparte no se toca');

-- Números de WhatsApp
INSERT INTO public.wa_numeros (empresa_id, conexion_id, proveedor, estado, nombre) VALUES (tests.id('emp_a'), 'P1', 'qr', 'activo', 'Uno');
SELECT tests.throws($$INSERT INTO public.wa_numeros (empresa_id, conexion_id, proveedor, estado, nombre) VALUES (tests.id('emp_a'), 'P2', 'qr', 'conectando', 'Dos')$$, 'P0001', 'Tu plan incluye un número de WhatsApp', 'el Básico tiene un solo número');
SELECT public.wa_sincronizar_numeros(tests.id('emp_a'), '[{"id":"P3","numero":"525511112222","estado":"activo"}]');
SELECT tests.eq((SELECT count(*) FROM public.wa_numeros WHERE empresa_id = tests.id('emp_a')), 1::bigint, 'tampoco entra otro por el lado oficial');
SELECT pg_temp.pone(pg_temp.plan(3), 5, 'activa');
INSERT INTO public.wa_numeros (empresa_id, conexion_id, proveedor, estado, nombre) VALUES (tests.id('emp_a'), 'P2', 'qr', 'conectando', 'Dos');
SELECT tests.eq((SELECT count(*) FROM public.wa_numeros WHERE empresa_id = tests.id('emp_a')), 2::bigint, 'el Total admite uno por cobrador');
-- Super admin por correo
CREATE OR REPLACE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$ SELECT coalesce(auth.jwt() ->> 'email', '') = 'super@prueba.mx' $$;
SELECT set_config('request.jwt.claims', '{"email":"otro@prueba.mx"}', true);
SELECT tests.eq(public.es_correo_super_admin(' Super@prueba.mx ') AND NOT public.es_correo_super_admin('otro@prueba.mx') AND NOT public.es_correo_super_admin(''), true, 'reconoce solo el correo del super admin');
SELECT tests.eq(current_setting('request.jwt.claims'), '{"email":"otro@prueba.mx"}', 'sin cambiar quién llama');
SELECT tests.eq(has_function_privilege('authenticated', 'public.es_correo_super_admin(text)', 'EXECUTE'), false, 'y solo el servidor puede preguntarlo');
SELECT * FROM (SELECT 1) fin;
ROLLBACK;
