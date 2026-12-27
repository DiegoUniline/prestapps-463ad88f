-- App de Android: el identificador de Google (FCM) se guarda junto a los de Apple. Los de Apple son solo hexadecimales.
CREATE OR REPLACE FUNCTION public.push_suscribir_app(p_token text, p_pagos boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_destino text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE = '42501'; END IF;
  v_destino := CASE
    WHEN lower(p_token) ~ '^([0-9a-f]{2}){16,128}$' THEN 'https://api.push.apple.com/3/device/' || lower(p_token)
    WHEN p_token ~ '^[A-Za-z0-9_:-]+$' AND length(p_token) BETWEEN 60 AND 1024 THEN 'https://fcm.googleapis.com/v1/' || p_token
  END;
  IF v_destino IS NULL THEN RAISE EXCEPTION 'Este teléfono no admite avisos'; END IF;
  INSERT INTO push_suscripciones (user_id, endpoint, pagos)
  VALUES (auth.uid(), v_destino, coalesce(p_pagos, false))
  ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, pagos = excluded.pagos, updated_at = now();
  DELETE FROM push_suscripciones WHERE id IN (
    SELECT id FROM push_suscripciones WHERE user_id = auth.uid() ORDER BY updated_at DESC OFFSET 10);
END $$;
