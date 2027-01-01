-- Correo de bienvenida a quien registra su empresa en la página. Comparte la cola y los reintentos del aviso al dueño.
ALTER TABLE public.avisos_alta ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'dueno' CHECK (tipo IN ('dueno', 'bienvenida'));
ALTER TABLE public.avisos_alta DROP CONSTRAINT IF EXISTS avisos_alta_pkey;
ALTER TABLE public.avisos_alta ADD PRIMARY KEY (empresa_id, tipo);

-- Solo las altas de la página: a las que se crean desde el panel les escribe quien las crea.
CREATE OR REPLACE FUNCTION public.trg_suscripcion_bienvenida() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO avisos_alta (empresa_id, tipo) VALUES (NEW.empresa_id, 'bienvenida') ON CONFLICT DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Bienvenida de %: %', NEW.empresa_id, SQLERRM; -- el alta nunca se detiene por el correo
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS suscripcion_bienvenida ON public.suscripciones;
CREATE TRIGGER suscripcion_bienvenida AFTER INSERT ON public.suscripciones FOR EACH ROW
  WHEN (NEW.notas_admin LIKE 'Trial automático%') EXECUTE FUNCTION public.trg_suscripcion_bienvenida();

CREATE OR REPLACE FUNCTION public.avisos_alta_tomar() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r jsonb;
BEGIN
  WITH t AS (
    UPDATE avisos_alta v SET intentos = intentos + 1, proximo_intento = now() + interval '5 minutes' * (2 ^ intentos)
     WHERE (v.empresa_id, v.tipo) IN (SELECT empresa_id, tipo FROM avisos_alta WHERE enviado_at IS NULL AND intentos < 8 AND proximo_intento <= now()
                           ORDER BY proximo_intento LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING v.empresa_id, v.tipo)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'tipo', t.tipo, 'empresa', e.nombre, 'telefono', nullif(concat_ws(' ', '+' || nullif(e.lada_pais, ''), coalesce(nullif(e.telefono, ''), a.telefono)), '+' || e.lada_pais),
           'responsable', a.nombre_completo, 'correo', a.email, 'plan', p.nombre, 'estado', s.estado, 'vence', to_char(s.fecha_vencimiento, 'DD/MM/YYYY'),
           'sola', coalesce(s.notas_admin LIKE 'Trial automático%', false), 'fecha', to_char(e.created_at AT TIME ZONE 'America/Mexico_City', 'DD/MM/YYYY HH24:MI'),
           'total', (SELECT count(*) FROM empresas)) ORDER BY e.created_at), '[]')
    INTO r FROM t JOIN empresas e ON e.id = t.empresa_id
    LEFT JOIN LATERAL (SELECT f.nombre_completo, f.telefono, u.email FROM profiles f JOIN user_roles o ON o.user_id = f.id AND o.role = 'admin' LEFT JOIN auth.users u ON u.id = f.id
                        WHERE f.empresa_id = e.id ORDER BY f.created_at LIMIT 1) a ON true
    LEFT JOIN LATERAL (SELECT x.* FROM suscripciones x WHERE x.empresa_id = e.id ORDER BY x.creado_en DESC LIMIT 1) s ON true
    LEFT JOIN planes p ON p.id = s.plan_id;
  RETURN r;
END $$;

DROP FUNCTION IF EXISTS public.avisos_alta_resultado(uuid, text);
CREATE OR REPLACE FUNCTION public.avisos_alta_resultado(p_empresa uuid, p_error text, p_tipo text DEFAULT 'dueno') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE avisos_alta SET enviado_at = CASE WHEN p_error IS NULL THEN now() END, error = left(p_error, 300)
   WHERE empresa_id = p_empresa AND tipo = p_tipo AND enviado_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.trg_suscripcion_bienvenida(), public.avisos_alta_tomar(), public.avisos_alta_resultado(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.avisos_alta_tomar(), public.avisos_alta_resultado(uuid, text, text) TO service_role;
