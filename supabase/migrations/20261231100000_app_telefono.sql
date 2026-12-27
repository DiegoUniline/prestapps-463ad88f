-- App de iPhone: avisos nativos (APNs) y eliminar la cuenta desde la app.

-- ── Avisos nativos ──
-- Un iPhone con la app se guarda junto a los navegadores; sin p256dh/auth porque Apple cifra por su cuenta.
ALTER TABLE public.push_suscripciones ALTER COLUMN p256dh DROP NOT NULL, ALTER COLUMN auth DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.push_suscribir_app(p_token text, p_pagos boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE = '42501'; END IF;
  IF p_token IS NULL OR lower(p_token) !~ '^([0-9a-f]{2}){16,128}$' THEN RAISE EXCEPTION 'Este teléfono no admite avisos'; END IF;
  INSERT INTO push_suscripciones (user_id, endpoint, pagos)
  VALUES (auth.uid(), 'https://api.push.apple.com/3/device/' || lower(p_token), coalesce(p_pagos, false))
  ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, pagos = excluded.pagos, updated_at = now();
  DELETE FROM push_suscripciones WHERE id IN (
    SELECT id FROM push_suscripciones WHERE user_id = auth.uid() ORDER BY updated_at DESC OFFSET 10);
END $$;

-- ── Eliminar mi cuenta ──
-- Los pagos y préstamos son registros de la empresa y apuntan al usuario: se conserva el renglón sin ningún dato personal.
CREATE OR REPLACE FUNCTION public.eliminar_mi_cuenta(p_confirmacion text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_emp uuid;
  v_nombre text;
  v_empresa text;
  v_cierra boolean;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE = '42501'; END IF;
  IF coalesce(p_confirmacion, '') <> 'ELIMINAR' THEN RAISE EXCEPTION 'Escribe ELIMINAR para confirmar'; END IF;
  IF public.is_super_admin() THEN RAISE EXCEPTION 'La cuenta que administra el sistema no se elimina desde aquí'; END IF;
  SELECT empresa_id, nombre_completo INTO v_emp, v_nombre FROM profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No encontramos tu cuenta'; END IF;

  SELECT nombre INTO v_empresa FROM empresas WHERE id = v_emp FOR UPDATE;
  v_cierra := EXISTS (SELECT 1 FROM user_roles WHERE user_id = v_uid AND role = 'admin')
    AND NOT EXISTS (SELECT 1 FROM profiles p JOIN user_roles r ON r.user_id = p.id AND r.role = 'admin'
                     WHERE p.empresa_id = v_emp AND p.id <> v_uid AND p.activo);

  IF v_cierra THEN
    PERFORM set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true); -- el candado del plan es para personas; aquí lo cambia el sistema
    UPDATE empresas SET activa = false WHERE id = v_emp;
    UPDATE suscripciones SET estado = 'cancelada' WHERE empresa_id = v_emp;
    INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link)
    SELECT v_emp, u.id, 'warning', 'Una empresa eliminó su cuenta', coalesce(v_empresa, '') || '. Cancela su cobro en Stripe.', '/super-admin'
      FROM auth.users u WHERE lower(u.email) = 'diego.leon@uniline.mx';
  ELSE
    INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link)
    SELECT v_emp, p.id, 'warning', 'Un usuario eliminó su cuenta', coalesce(v_nombre, '') || '. Reasigna sus rutas y créditos si tenía.', '/usuarios'
      FROM profiles p JOIN user_roles r ON r.user_id = p.id AND r.role = 'admin'
     WHERE p.empresa_id = v_emp AND p.id <> v_uid AND p.activo;
  END IF;

  DELETE FROM push_suscripciones WHERE user_id = v_uid;
  DELETE FROM notificaciones WHERE user_id = v_uid;
  DELETE FROM user_roles WHERE user_id = v_uid;
  DELETE FROM supervisor_rutas WHERE supervisor_id = v_uid;
  UPDATE profiles SET nombre_completo = 'Usuario eliminado', telefono = NULL, direccion = NULL, foto_url = NULL, activo = false WHERE id = v_uid;
  -- La auditoría conserva qué se hizo, sin sus datos personales anteriores.
  UPDATE historial_cambios SET antes = antes - '{nombre_completo,telefono,direccion,foto_url}'::text[], despues = despues - '{nombre_completo,telefono,direccion,foto_url}'::text[]
   WHERE tabla = 'profiles' AND registro_id = v_uid;

  DELETE FROM auth.sessions WHERE user_id = v_uid;
  DELETE FROM auth.identities WHERE user_id = v_uid;
  DELETE FROM auth.webauthn_credentials WHERE user_id = v_uid;
  DELETE FROM auth.one_time_tokens WHERE user_id = v_uid;
  UPDATE auth.users SET email = 'eliminado-' || v_uid || '@finamec.invalid', phone = NULL, encrypted_password = '', raw_user_meta_data = '{}'::jsonb,
         email_change = '', banned_until = '2999-01-01' WHERE id = v_uid;
END $$;

REVOKE ALL ON FUNCTION public.push_suscribir_app(text, boolean), public.eliminar_mi_cuenta(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_suscribir_app(text, boolean), public.eliminar_mi_cuenta(text) TO authenticated;
