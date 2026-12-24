-- usuarios_listado (20261224220000): solo administradores y solo su empresa.
BEGIN;
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT count(*) FROM jsonb_array_elements(public.usuarios_listado()) e WHERE (e->>'empresa_id')::uuid IS DISTINCT FROM tests.id('emp_a')), 0::bigint, 'admin: solo usuarios de su empresa');
SELECT tests.eq(public.usuarios_listado(tests.id('emp_b')), public.usuarios_listado(), 'admin: pedir otra empresa devuelve la suya');
SELECT tests.eq((SELECT e->>'email' || '|' || (e->>'rol') FROM jsonb_array_elements(public.usuarios_listado()) e WHERE (e->>'id')::uuid = tests.id('cob_a')), 'cob.a@test.mx|cobrador', 'correo y rol');
SELECT tests.eq((SELECT e->'rutas_asignadas' FROM jsonb_array_elements(public.usuarios_listado()) e WHERE (e->>'id')::uuid = tests.id('sup_a')), jsonb_build_array(tests.id('ruta_a')), 'rutas del supervisor');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.throws('SELECT public.usuarios_listado()', '42501', '%administradores%', 'supervisor no lista usuarios');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws('SELECT public.usuarios_listado()', '42501', '%administradores%', 'cobrador no lista usuarios');
SELECT tests.as_user(tests.id('super'));
SELECT tests.ok((SELECT bool_or((e->>'id')::uuid = tests.id('admin_b')) FROM jsonb_array_elements(public.usuarios_listado(tests.id('emp_b'))) e), 'super admin: puede pedir otra empresa');
SELECT tests.as_postgres();
SELECT tests.ok(NOT has_function_privilege('anon', 'public.usuarios_listado(uuid)', 'EXECUTE'), 'sin sesión no se puede llamar');
ROLLBACK;
