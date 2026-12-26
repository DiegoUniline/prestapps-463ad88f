-- Configuración, catálogos, WhatsApp y archivos según el rol.
BEGIN;
SELECT tests.as_postgres();
-- El esquema simulado no trae la RLS de los catálogos (la base real sí).
ALTER TABLE public.cat_metodos_pago ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prueba_select ON public.cat_metodos_pago;
CREATE POLICY prueba_select ON public.cat_metodos_pago FOR SELECT USING (true);
INSERT INTO public.whatsapp_config (empresa_id, activo, api_token) VALUES (tests.id('emp_a'), true, 'tok-a'), (tests.id('emp_b'), true, 'tok-b');
INSERT INTO public.empresa_config (empresa_id) SELECT tests.id('emp_a') WHERE NOT EXISTS (SELECT 1 FROM public.empresa_config WHERE empresa_id = tests.id('emp_a'));

-- ── Cobrador ──
SELECT tests.as_user(tests.id('cob_a'));
WITH u AS (UPDATE public.empresas SET nombre = 'x' RETURNING 1) SELECT tests.eq((SELECT count(*) FROM u), 0::bigint, 'cobrador no cambia la empresa');
WITH u AS (UPDATE public.empresa_config SET ticket_pie = 'x' RETURNING 1) SELECT tests.eq((SELECT count(*) FROM u), 0::bigint, 'cobrador no cambia el ticket');
WITH u AS (UPDATE public.whatsapp_config SET activo = false RETURNING 1) SELECT tests.eq((SELECT count(*) FROM u), 0::bigint, 'cobrador no apaga WhatsApp');
SELECT tests.eq((SELECT activo FROM public.whatsapp_config), true, 'cobrador sí sabe si WhatsApp está activo');
SELECT tests.throws($$SELECT api_token FROM public.whatsapp_config$$, '42501', NULL, 'cobrador no lee el token');
SELECT tests.eq(public.whatsapp_token(), NULL, 'whatsapp_token vacío para el cobrador');
SELECT tests.throws(format($$INSERT INTO public.cat_metodos_pago (empresa_id, nombre) VALUES (%L, 'x')$$, tests.id('emp_a')), '42501', NULL, 'cobrador no agrega métodos de pago');
WITH d AS (DELETE FROM public.cat_metodos_pago RETURNING 1) SELECT tests.eq((SELECT count(*) FROM d), 0::bigint, 'cobrador no borra catálogos');
WITH u AS (UPDATE public.solicitudes_prestamo SET notas = 'x' RETURNING 1) SELECT tests.eq((SELECT count(*) FROM u), 0::bigint, 'cobrador no cambia solicitudes');
SELECT tests.throws(format($$INSERT INTO public.whatsapp_log (empresa_id, telefono, tipo) VALUES (%L, '1', 'x')$$, tests.id('emp_a')), '42501', NULL, 'nadie escribe la bitácora de WhatsApp desde la app');
SELECT tests.throws($$UPDATE public.stripe_connect_accounts SET stripe_account_id = 'x'$$, '42501', NULL, 'nadie cambia la cuenta de Stripe desde la app');
SELECT tests.ok(public._archivo_empresa('temp-receipts/' || tests.id('emp_a') || '/x.png'), 'archivo temporal propio');
SELECT tests.ok(NOT public._archivo_empresa('temp-receipts/' || tests.id('emp_b') || '/x.png'), 'archivo temporal ajeno');
SELECT tests.ok(NOT public._archivo_empresa('logos/' || tests.id('emp_a') || '.png'), 'cobrador no cambia el logo');

-- ── Supervisor ──
SELECT tests.as_user(tests.id('sup_a'));
WITH u AS (UPDATE public.solicitudes_prestamo SET notas = 'x' RETURNING 1) SELECT tests.eq((SELECT count(*) FROM u), 1::bigint, 'supervisor atiende solicitudes de su empresa');
WITH u AS (UPDATE public.empresas SET nombre = 'x' RETURNING 1) SELECT tests.eq((SELECT count(*) FROM u), 0::bigint, 'supervisor no cambia la empresa');

-- ── Administrador ──
SELECT tests.as_user(tests.id('admin_a'));
WITH u AS (UPDATE public.empresas SET telefono = '55', moneda_codigo = 'MXN' RETURNING id) SELECT tests.eq((SELECT array_agg(id) FROM u), ARRAY[tests.id('emp_a')], 'admin cambia solo su empresa');
SELECT tests.throws($$UPDATE public.empresas SET max_usuarios = 999$$, '42501', '%plan%', 'admin no se sube el límite de usuarios');
SELECT tests.throws($$UPDATE public.empresas SET plan = 'otro'$$, '42501', '%plan%', 'admin no cambia su plan');
SELECT tests.throws($$UPDATE public.empresas SET activa = NOT activa$$, '42501', '%plan%', 'admin no se reactiva');
SELECT tests.eq(public.whatsapp_token(), 'tok-a', 'admin lee el token de su empresa');
WITH u AS (UPDATE public.whatsapp_config SET api_token = 'nuevo', activo = true RETURNING empresa_id) SELECT tests.eq((SELECT array_agg(empresa_id) FROM u), ARRAY[tests.id('emp_a')], 'admin cambia el token de su empresa');
SELECT tests.lives(format($$INSERT INTO public.cat_metodos_pago (empresa_id, nombre) VALUES (%L, 'Prueba')$$, tests.id('emp_a')), 'admin agrega métodos de pago');
SELECT tests.throws(format($$INSERT INTO public.cat_metodos_pago (empresa_id, nombre) VALUES (%L, 'Prueba')$$, tests.id('emp_b')), '42501', NULL, 'admin no toca catálogos ajenos');
SELECT tests.ok(public._archivo_empresa('logos/' || tests.id('emp_a') || '.png'), 'admin cambia su logo');
SELECT tests.ok(NOT public._archivo_empresa('logos/' || tests.id('emp_b') || '.png'), 'admin no cambia un logo ajeno');

-- ── FINAMEC ──
SELECT tests.as_user(tests.id('super'));
SELECT tests.lives(format($$UPDATE public.empresas SET max_usuarios = 50, activa = true WHERE id = %L$$, tests.id('emp_b')), 'super admin administra empresas');
ROLLBACK;
