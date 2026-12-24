-- arranque_app (20261224210000): rol, rutas, empresa, permisos y avisos en una sola consulta.
BEGIN;
SELECT tests.as_postgres();
INSERT INTO public.role_permissions (empresa_id, role, module, action, allowed)
VALUES (tests.id('emp_a'), 'cobrador', 'pagos', 'agregar', false), (tests.id('emp_b'), 'cobrador', 'cajas', 'ver', true);
INSERT INTO public.notificaciones (empresa_id, user_id, tipo, titulo, created_at)
SELECT tests.id('emp_a'), tests.id('cob_a'), 'info', 'Aviso ' || i, now() + i * interval '1 minute' FROM generate_series(1, 25) i;
INSERT INTO public.notificaciones (empresa_id, user_id, tipo, titulo) VALUES (tests.id('emp_b'), tests.id('admin_b'), 'info', 'De B');

SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.eq(public.arranque_app()->'roles', '["cobrador"]'::jsonb, 'cobrador: su rol');
SELECT tests.eq((public.arranque_app()->>'cobrador_id')::uuid, tests.id('cob_a'), 'cobrador: su id');
SELECT tests.eq(public.arranque_app()->'rutas_cobrador', jsonb_build_array(tests.id('ruta_a')), 'cobrador: sus rutas');
SELECT tests.eq((public.arranque_app()->>'empresa_id')::uuid, tests.id('emp_a'), 'cobrador: su empresa');
SELECT tests.eq((SELECT string_agg(e->>'id', ',') FROM jsonb_array_elements(public.arranque_app()->'empresas') e), tests.id('emp_a')::text, 'solo ve su empresa');
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.arranque_app()->'permisos') p WHERE (p->>'empresa_id')::uuid <> tests.id('emp_a')), 0::bigint, 'ningún permiso de otra empresa');
SELECT tests.eq((SELECT p->>'allowed' FROM jsonb_array_elements(public.arranque_app()->'permisos') p WHERE p->>'role' = 'cobrador' AND p->>'module' = 'pagos' AND p->>'action' = 'agregar'), 'false', 'trae los permisos de la empresa');
SELECT tests.eq(jsonb_array_length(public.arranque_app()->'avisos'), 20, 'últimos 20 avisos');
SELECT tests.eq(public.arranque_app()->'avisos'->0->>'titulo', 'Aviso 25', 'avisos: el más reciente primero');

SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq(public.arranque_app()->'rutas_supervisor', jsonb_build_array(tests.id('ruta_a')), 'supervisor: sus rutas');
SELECT tests.eq(public.arranque_app()->'avisos', '[]'::jsonb, 'no ve avisos de otro usuario');

SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT string_agg(e->>'id', ',') FROM jsonb_array_elements(public.arranque_app()->'empresas') e), tests.id('emp_b')::text, 'admin B solo ve la empresa B');

SELECT tests.as_user(tests.id('sinemp'));
SELECT tests.eq(public.arranque_app()->>'empresa_id', NULL::text, 'usuario sin empresa: empresa nula');
SELECT tests.eq(public.arranque_app()->'permisos', '[]'::jsonb, 'usuario sin empresa: sin permisos');
SELECT tests.as_postgres();
SELECT tests.ok(NOT has_function_privilege('anon', 'public.arranque_app()', 'EXECUTE'), 'sin sesión no se puede llamar');
ROLLBACK;
