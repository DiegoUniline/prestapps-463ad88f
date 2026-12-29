-- Acceso de muestra a la app del cliente: un teléfono ficticio con código fijo, para enseñarla sin WhatsApp.
-- Solo se da de alta desde la base; conserva los límites de intentos.
CREATE TABLE IF NOT EXISTS public.cli_demo (
  empresa_id uuid PRIMARY KEY REFERENCES public.app_cliente(empresa_id) ON DELETE CASCADE,
  telefono text NOT NULL,
  codigo_hash text NOT NULL
);
ALTER TABLE public.cli_demo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cli_demo FROM public, anon, authenticated;
GRANT SELECT ON public.cli_demo TO service_role;

CREATE OR REPLACE FUNCTION public.cli_codigo_pedir(p_slug text, p_telefono text, p_hash text, p_ip text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE e record; v_tel text; v_es boolean; v_demo text;
BEGIN
  SELECT a.empresa_id, m.nombre, m.lada_pais INTO e FROM app_cliente a JOIN empresas m ON m.id = a.empresa_id WHERE a.slug = lower(btrim(p_slug)) AND a.contratada AND a.activa;
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta app no está disponible'; END IF;
  v_tel := public._wa_tel(p_telefono, e.lada_pais);
  IF v_tel IS NULL OR length(regexp_replace(p_telefono, '\D', '', 'g')) NOT BETWEEN 8 AND 15 THEN RAISE EXCEPTION 'Escribe tu celular completo'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cli_codigo_' || e.empresa_id));
  DELETE FROM cli_codigos WHERE created_at < now() - interval '2 days';
  IF (SELECT count(*) FROM cli_codigos WHERE empresa_id = e.empresa_id AND telefono = v_tel AND created_at > now() - interval '15 minutes') >= 3
     OR (SELECT count(*) FROM cli_codigos WHERE ip = p_ip AND created_at > now() - interval '15 minutes') >= 15
     OR (SELECT count(*) FROM cli_codigos WHERE empresa_id = e.empresa_id AND telefono = v_tel AND created_at > now() - interval '1 day') >= 10
     OR (SELECT count(*) FROM cli_codigos WHERE empresa_id = e.empresa_id AND codigo_hash IS NOT NULL AND created_at > now() - interval '1 day') >= 1000 THEN
    RAISE EXCEPTION 'Pediste varios códigos seguidos. Espera 15 minutos.';
  END IF;
  v_es := cardinality(public._wa_clientes(e.empresa_id, v_tel)) > 0;
  SELECT codigo_hash INTO v_demo FROM cli_demo WHERE empresa_id = e.empresa_id AND telefono = v_tel;
  INSERT INTO cli_codigos (empresa_id, telefono, codigo_hash, ip) VALUES (e.empresa_id, v_tel, CASE WHEN v_es THEN coalesce(v_demo, p_hash) END, p_ip);
  RETURN jsonb_build_object('enviar', v_es AND v_demo IS NULL, 'empresa', e.nombre, 'telefono', v_tel);
END $$;

NOTIFY pgrst, 'reload schema';
