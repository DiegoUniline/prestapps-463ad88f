-- App de iPhone: registro para avisos nativos y eliminar la cuenta.
BEGIN;
SELECT tests.as_postgres();
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS encrypted_password text, ADD COLUMN IF NOT EXISTS email_change text, ADD COLUMN IF NOT EXISTS banned_until timestamptz;
CREATE TABLE IF NOT EXISTS auth.sessions (user_id uuid);
CREATE TABLE IF NOT EXISTS auth.identities (user_id uuid);
CREATE TABLE IF NOT EXISTS auth.webauthn_credentials (user_id uuid);
CREATE TABLE IF NOT EXISTS auth.one_time_tokens (user_id uuid);
INSERT INTO auth.sessions VALUES (tests.id('cob_a')), (tests.id('admin_a')), (tests.id('admin_b'));

SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format('SELECT public.push_suscribir_app(%L, true)', upper(repeat('ab', 32))), 'registra su iPhone');
SELECT tests.throws($$SELECT public.push_suscribir_app('../malo')$$, 'P0001', NULL, 'rechaza un identificador que no es de Apple');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT endpoint || pagos FROM push_suscripciones WHERE user_id = tests.id('admin_a')), 'https://api.push.apple.com/3/device/' || repeat('ab', 32) || 'true', 'queda con la dirección de Apple');
INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, link) VALUES (tests.id('emp_a'), tests.id('admin_a'), 'warning', 'Alerta', '/alertas');
SELECT tests.eq((SELECT endpoint FROM push_tomar() WHERE p256dh IS NULL), 'https://api.push.apple.com/3/device/' || repeat('ab', 32), 'el aviso sale también para el iPhone');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.push_baja('https://api.push.apple.com/3/device/' || repeat('ab', 32));
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM push_suscripciones WHERE user_id = tests.id('admin_a')), 0::bigint, 'al salir se quita');

-- Android: el identificador de Google distingue mayúsculas y no se toca.
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives(format('SELECT public.push_suscribir_app(%L)', 'cAbC_1-x:APA91b' || repeat('Zz9', 40)), 'registra su Android');
SELECT tests.throws(format('SELECT public.push_suscribir_app(%L)', repeat('a', 80) || '/../x'), 'P0001', NULL, 'rechaza uno con otra dirección');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT endpoint FROM push_suscripciones WHERE user_id = tests.id('admin_a')), 'https://fcm.googleapis.com/v1/cAbC_1-x:APA91b' || repeat('Zz9', 40), 'queda con la dirección de Google');
SELECT tests.as_user(tests.id('admin_a'));
SELECT public.push_baja('https://fcm.googleapis.com/v1/cAbC_1-x:APA91b' || repeat('Zz9', 40));
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM push_suscripciones WHERE user_id = tests.id('admin_a')), 0::bigint, 'al salir se quita también en Android');

-- Un cobrador se va: la empresa sigue y sus registros quedan sin datos personales.
UPDATE profiles SET telefono = '3170000000' WHERE id = tests.id('cob_a');
CREATE TEMP TABLE antes ON COMMIT DROP AS SELECT (SELECT count(*) FROM pagos WHERE empresa_id = tests.id('emp_a')) p, (SELECT count(*) FROM prestamos WHERE cobrador_id = tests.id('cob_a')) c;
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.throws($$SELECT public.eliminar_mi_cuenta('eliminar')$$, 'P0001', 'Escribe ELIMINAR para confirmar', 'pide confirmar');
SELECT tests.lives($$SELECT public.eliminar_mi_cuenta('ELIMINAR')$$, 'un cobrador elimina su cuenta');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT nombre_completo || coalesce(telefono, '-') || activo FROM profiles WHERE id = tests.id('cob_a')), 'Usuario eliminado-false', 'sin nombre, sin teléfono e inactivo');
SELECT tests.eq((SELECT count(*) FROM historial_cambios WHERE registro_id = tests.id('cob_a') AND (antes ?| '{nombre_completo,telefono}' OR despues ?| '{nombre_completo,telefono}')), 0::bigint, 'la auditoría tampoco los guarda');
SELECT tests.ok((SELECT email LIKE 'eliminado-%' AND banned_until > now() FROM auth.users WHERE id = tests.id('cob_a')), 'ya no puede entrar');
SELECT tests.eq((SELECT count(*) FROM auth.sessions WHERE user_id = tests.id('cob_a')) + (SELECT count(*) FROM user_roles WHERE user_id = tests.id('cob_a')), 0::bigint, 'sin sesiones ni permisos');
SELECT tests.ok((SELECT p = (SELECT count(*) FROM pagos WHERE empresa_id = tests.id('emp_a')) AND c = (SELECT count(*) FROM prestamos WHERE cobrador_id = tests.id('cob_a')) FROM antes), 'los pagos y préstamos de la empresa no cambian');
SELECT tests.ok((SELECT activa FROM empresas WHERE id = tests.id('emp_a')), 'la empresa sigue activa');
SELECT tests.ok(EXISTS (SELECT 1 FROM notificaciones WHERE user_id = tests.id('admin_a') AND titulo = 'Un usuario eliminó su cuenta'), 'su administrador se entera');

-- El último administrador cierra la empresa.
UPDATE user_roles SET role = 'cobrador' WHERE role = 'admin' AND user_id <> tests.id('admin_a') AND user_id IN (SELECT id FROM profiles WHERE empresa_id = tests.id('emp_a'));
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.lives($$SELECT public.eliminar_mi_cuenta('ELIMINAR')$$, 'el único administrador también puede');
SELECT tests.as_postgres();
SELECT tests.ok((SELECT NOT activa FROM empresas WHERE id = tests.id('emp_a')), 'su empresa se cierra');
SELECT tests.ok((SELECT activa FROM empresas WHERE id = tests.id('emp_b')), 'la otra empresa no se toca');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM suscripciones WHERE empresa_id = tests.id('emp_a') AND estado <> 'cancelada'), 'sin suscripción viva');
SELECT tests.as_user(tests.id('super'));
SELECT tests.throws($$SELECT public.eliminar_mi_cuenta('ELIMINAR')$$, 'P0001', NULL, 'la cuenta del sistema no se elimina así');
SELECT tests.as_anon();
SELECT tests.throws($$SELECT public.eliminar_mi_cuenta('ELIMINAR')$$, '42501', NULL, 'sin sesión no se puede');
ROLLBACK;
