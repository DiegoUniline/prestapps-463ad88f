-- Avisos en el teléfono con la app cerrada (Web Push).
-- Cada fila nueva de notificaciones entra a push_cola y se llama a la función push-avisos, que la cifra y la envía.

CREATE TABLE IF NOT EXISTS public.push_suscripciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  pagos boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_suscripciones_user_idx ON public.push_suscripciones (user_id);

CREATE TABLE IF NOT EXISTS public.push_cola (
  notificacion_id uuid PRIMARY KEY REFERENCES public.notificaciones(id) ON DELETE CASCADE,
  creada_en timestamptz NOT NULL DEFAULT now(),
  tomada_en timestamptz,
  intentos int NOT NULL DEFAULT 0
);

-- Sin acceso directo: solo por las funciones de abajo.
ALTER TABLE public.push_suscripciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_cola ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_suscripciones, public.push_cola FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.push_suscribir(p_endpoint text, p_p256dh text, p_auth text, p_pagos boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE = '42501'; END IF;
  -- Solo servicios de avisos conocidos: el servidor hará peticiones a esta dirección.
  IF p_endpoint IS NULL OR length(p_endpoint) > 1000
     OR p_endpoint !~ '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     OR p_p256dh !~ '^[A-Za-z0-9_-]{87}=?$' OR p_auth !~ '^[A-Za-z0-9_-]{22}(==)?$' THEN
    RAISE EXCEPTION 'Este navegador no admite avisos';
  END IF;
  INSERT INTO push_suscripciones (user_id, endpoint, p256dh, auth, pagos)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth, coalesce(p_pagos, false))
  ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, pagos = excluded.pagos, updated_at = now();
  DELETE FROM push_suscripciones WHERE id IN (
    SELECT id FROM push_suscripciones WHERE user_id = auth.uid() ORDER BY updated_at DESC OFFSET 10);
END $$;

-- La dirección es secreta del equipo: quien la conoce es ese equipo, aunque ahora entre otra persona.
CREATE OR REPLACE FUNCTION public.push_baja(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  DELETE FROM push_suscripciones WHERE endpoint = p_endpoint AND auth.uid() IS NOT NULL;
$$;

-- Aparta lo pendiente y lo entrega armado por equipo. Varios avisos juntos llegan como uno solo.
CREATE OR REPLACE FUNCTION public.push_tomar()
RETURNS TABLE (suscripcion_id uuid, endpoint text, p256dh text, auth text, avisos uuid[], titulo text, mensaje text, link text, sin_leer int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
#variable_conflict use_column
BEGIN
  DELETE FROM push_cola WHERE creada_en < now() - interval '1 day' OR (intentos >= 4 AND tomada_en < now() - interval '2 minutes');
  RETURN QUERY
  WITH tomadas AS (
    UPDATE push_cola c SET intentos = c.intentos + 1, tomada_en = now()
      FROM (SELECT q.notificacion_id FROM push_cola q WHERE q.tomada_en IS NULL OR q.tomada_en < now() - interval '2 minutes'
             ORDER BY q.creada_en LIMIT 1000 FOR UPDATE SKIP LOCKED) x
     WHERE c.notificacion_id = x.notificacion_id RETURNING c.notificacion_id
  )
  SELECT s.id, s.endpoint, s.p256dh, s.auth, n.ids,
         CASE WHEN n.cuantos = 1 THEN n.titulo ELSE format('Tienes %s avisos nuevos', n.cuantos) END,
         CASE WHEN n.cuantos = 1 THEN coalesce(n.mensaje, '') ELSE n.titulo END,
         CASE WHEN n.cuantos = 1 AND n.link LIKE '/%' THEN n.link ELSE '/dashboard' END,
         (SELECT least(count(*), 99)::int FROM notificaciones l WHERE l.user_id = s.user_id AND NOT l.leida)
    FROM push_suscripciones s
    JOIN profiles p ON p.id = s.user_id AND p.activo IS DISTINCT FROM false
   CROSS JOIN LATERAL (
     SELECT count(*) AS cuantos, array_agg(a.id) AS ids,
            (array_agg(a.titulo ORDER BY a.created_at DESC))[1] AS titulo,
            (array_agg(a.mensaje ORDER BY a.created_at DESC))[1] AS mensaje,
            (array_agg(a.link ORDER BY a.created_at DESC))[1] AS link
       FROM tomadas t JOIN notificaciones a ON a.id = t.notificacion_id
      WHERE a.user_id = s.user_id AND (s.pagos OR a.tipo <> 'success')) n
   WHERE n.cuantos > 0;
END $$;

CREATE OR REPLACE FUNCTION public.push_listo(p_avisos uuid[], p_caducas uuid[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  DELETE FROM push_cola WHERE notificacion_id = ANY (p_avisos);
  DELETE FROM push_suscripciones WHERE id = ANY (p_caducas);
$$;

-- Una falla de los avisos nunca detiene el cobro que los originó.
CREATE OR REPLACE FUNCTION public.trg_push_encolar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO push_cola (notificacion_id)
  SELECT n.id FROM nuevas n
   WHERE EXISTS (SELECT 1 FROM push_suscripciones s WHERE s.user_id = n.user_id AND (s.pagos OR n.tipo <> 'success'))
  ON CONFLICT DO NOTHING;
  IF FOUND AND to_regnamespace('net') IS NOT NULL THEN
    EXECUTE $q$ SELECT net.http_post(url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/push-avisos', body := '{}'::jsonb, timeout_milliseconds := 20000) $q$;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'push: %', SQLERRM;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS push_encolar ON public.notificaciones;
CREATE TRIGGER push_encolar AFTER INSERT ON public.notificaciones
  REFERENCING NEW TABLE AS nuevas FOR EACH STATEMENT EXECUTE FUNCTION public.trg_push_encolar();

REVOKE ALL ON FUNCTION public.push_suscribir(text, text, text, boolean), public.push_baja(text), public.push_tomar(), public.push_listo(uuid[], uuid[]), public.trg_push_encolar() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_suscribir(text, text, text, boolean), public.push_baja(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_tomar(), public.push_listo(uuid[], uuid[]) TO service_role;
