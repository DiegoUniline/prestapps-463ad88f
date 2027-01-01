-- Correo al dueño de la plataforma por cada empresa nueva, se registre sola o la cree el panel.
CREATE TABLE IF NOT EXISTS public.avisos_alta (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  intentos integer NOT NULL DEFAULT 0,
  -- Un par de minutos: primero se crean su administrador y su suscripción. Si el registro falla, la empresa se borra y el aviso también.
  proximo_intento timestamptz NOT NULL DEFAULT now() + interval '2 minutes',
  enviado_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.avisos_alta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avisos_alta FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.avisos_alta TO service_role;
CREATE INDEX IF NOT EXISTS avisos_alta_pendientes_idx ON public.avisos_alta (proximo_intento) WHERE enviado_at IS NULL AND intentos < 8;

CREATE OR REPLACE FUNCTION public.trg_empresa_aviso_alta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO avisos_alta (empresa_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Aviso de alta de %: %', NEW.id, SQLERRM; -- el alta nunca se detiene por el aviso
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS empresa_aviso_alta ON public.empresas;
CREATE TRIGGER empresa_aviso_alta AFTER INSERT ON public.empresas FOR EACH ROW EXECUTE FUNCTION public.trg_empresa_aviso_alta();

-- Toma los que ya tocan y deja programado el siguiente intento por si este no termina.
CREATE OR REPLACE FUNCTION public.avisos_alta_tomar() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r jsonb;
BEGIN
  WITH t AS (
    UPDATE avisos_alta SET intentos = intentos + 1, proximo_intento = now() + interval '5 minutes' * (2 ^ intentos)
     WHERE empresa_id IN (SELECT empresa_id FROM avisos_alta WHERE enviado_at IS NULL AND intentos < 8 AND proximo_intento <= now()
                           ORDER BY proximo_intento LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING empresa_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'empresa', e.nombre, 'telefono', nullif(concat_ws(' ', '+' || nullif(e.lada_pais, ''), coalesce(nullif(e.telefono, ''), a.telefono)), '+' || e.lada_pais),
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

CREATE OR REPLACE FUNCTION public.avisos_alta_resultado(p_empresa uuid, p_error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE avisos_alta SET enviado_at = CASE WHEN p_error IS NULL THEN now() END, error = left(p_error, 300) WHERE empresa_id = p_empresa AND enviado_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.trg_empresa_aviso_alta(), public.avisos_alta_tomar(), public.avisos_alta_resultado(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.avisos_alta_tomar(), public.avisos_alta_resultado(uuid, text) TO service_role;
