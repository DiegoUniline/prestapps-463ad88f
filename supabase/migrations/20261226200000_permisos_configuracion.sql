-- Configuración, catálogos, solicitudes, WhatsApp y archivos: cada quien cambia solo lo que su rol
-- permite, también fuera de la app. Se puede aplicar más de una vez.

DO $$
DECLARE
  r record;
  e text := 'empresa_id = (SELECT public.get_user_empresa_id())';
BEGIN
  FOR r IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
            AND tablename IN ('empresas', 'empresa_config', 'whatsapp_config', 'whatsapp_templates', 'whatsapp_log', 'solicitudes_prestamo',
                              'stripe_charges_log', 'stripe_connect_accounts', 'stripe_payment_methods', 'cat_estados_civiles',
                              'cat_estados_prestamo', 'cat_frecuencias_pago', 'cat_metodos_pago', 'cat_situaciones_laborales', 'cat_tipos_documento')
  LOOP EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename); END LOOP;

  -- Catálogos
  FOR r IN SELECT unnest(ARRAY['cat_estados_civiles', 'cat_estados_prestamo', 'cat_frecuencias_pago', 'cat_metodos_pago',
                               'cat_situaciones_laborales', 'cat_tipos_documento']) AS t LOOP
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s AND (SELECT public.tiene_permiso('catalogos', 'agregar')))$p$, r.t || '_insert', r.t, e);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%3$s AND (SELECT public.tiene_permiso('catalogos', 'editar'))) WITH CHECK (%3$s)$p$, r.t || '_update', r.t, e);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s AND (SELECT public.tiene_permiso('catalogos', 'eliminar')))$p$, r.t || '_delete', r.t, e);
  END LOOP;

  -- Ajustes de la empresa y de WhatsApp
  FOR r IN SELECT * FROM (VALUES ('empresa_config', 'configuracion'), ('whatsapp_config', 'whatsapp'), ('whatsapp_templates', 'whatsapp')) v(t, m) LOOP
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s AND (SELECT public.tiene_permiso(%L, 'editar')))$p$, r.t || '_insert', r.t, e, r.m);
    EXECUTE format($p$CREATE POLICY %1$I ON public.%2$I FOR UPDATE TO authenticated USING (%3$s AND (SELECT public.tiene_permiso(%4$L, 'editar'))) WITH CHECK (%3$s)$p$, r.t || '_update', r.t, e, r.m);
  END LOOP;

  -- Solicitudes
  EXECUTE format($p$CREATE POLICY solicitudes_prestamo_insert ON public.solicitudes_prestamo FOR INSERT TO authenticated
    WITH CHECK (%s AND (SELECT public.tiene_permiso('solicitudes', 'agregar')))$p$, e);
  EXECUTE format($p$CREATE POLICY solicitudes_prestamo_update ON public.solicitudes_prestamo FOR UPDATE TO authenticated
    USING (%1$s AND (SELECT public.tiene_permiso('solicitudes', 'editar') OR public.tiene_permiso('solicitudes', 'aprobar_solicitud')
                         OR public.tiene_permiso('solicitudes', 'rechazar_solicitud'))) WITH CHECK (%1$s)$p$, e);
END $$;

-- Empresa
CREATE POLICY empresas_insert ON public.empresas FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_super_admin()));
CREATE POLICY empresas_update ON public.empresas FOR UPDATE TO authenticated
  USING ((SELECT public.is_super_admin()) OR (id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('configuracion', 'editar'))))
  WITH CHECK ((SELECT public.is_super_admin()) OR id = (SELECT public.get_user_empresa_id()));

-- El plan, el límite de usuarios y el estado de la empresa los decide FINAMEC, no la empresa.
CREATE OR REPLACE FUNCTION public.trg_empresas_plan() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_super_admin()
     AND (NEW.id, NEW.plan, NEW.max_usuarios, NEW.activa, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.plan, OLD.max_usuarios, OLD.activa, OLD.created_at) THEN
    RAISE EXCEPTION 'El plan y el estado de la empresa no se pueden cambiar desde aquí' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trg_empresas_plan() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS empresas_plan ON public.empresas;
CREATE TRIGGER empresas_plan BEFORE UPDATE ON public.empresas FOR EACH ROW EXECUTE FUNCTION public.trg_empresas_plan();

-- Solo las escribe el servidor.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.stripe_charges_log, public.stripe_connect_accounts, public.stripe_payment_methods, public.whatsapp_log
  FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.empresas, public.empresa_config, public.whatsapp_config, public.whatsapp_templates, public.solicitudes_prestamo FROM anon;
REVOKE DELETE, TRUNCATE ON public.empresas, public.empresa_config, public.whatsapp_config, public.whatsapp_templates, public.solicitudes_prestamo FROM authenticated;

-- El token de WhatsApp permite mandar mensajes a nombre de la empresa: solo lo lee quien la configura.
REVOKE SELECT ON public.whatsapp_config FROM anon, authenticated;
DO $$
BEGIN
  EXECUTE (SELECT format('GRANT SELECT (%s) ON public.whatsapp_config TO authenticated', string_agg(quote_ident(column_name), ', '))
             FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'whatsapp_config' AND column_name <> 'api_token');
END $$;
CREATE OR REPLACE FUNCTION public.whatsapp_token() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT api_token FROM whatsapp_config WHERE empresa_id = public.get_user_empresa_id() AND public.tiene_permiso('whatsapp', 'editar')
$$;
REVOKE ALL ON FUNCTION public.whatsapp_token() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_token() TO authenticated;

-- Logo de la empresa (quien configura) o archivo temporal de sus mensajes.
CREATE OR REPLACE FUNCTION public._archivo_empresa(p_name text) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE split_part(p_name, '/', 1)
    WHEN 'temp-receipts' THEN split_part(p_name, '/', 2) = public.get_user_empresa_id()::text
    WHEN 'logos' THEN p_name ~ ('^logos/' || public.get_user_empresa_id() || '\.[A-Za-z0-9]+$') AND public.tiene_permiso('configuracion', 'editar')
    ELSE false END
$$;
REVOKE ALL ON FUNCTION public._archivo_empresa(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._archivo_empresa(text) TO authenticated;

-- ── Archivos (empresa-assets) ────────────────────────────────────
-- Los enlaces públicos siguen abriendo; lo que se cierra es listar, reemplazar y borrar lo ajeno.
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  DROP POLICY IF EXISTS public_select_empresa_assets ON storage.objects;
  DROP POLICY IF EXISTS auth_insert_empresa_assets ON storage.objects;
  DROP POLICY IF EXISTS auth_update_empresa_assets ON storage.objects;
  DROP POLICY IF EXISTS auth_delete_empresa_assets ON storage.objects;
  DROP POLICY IF EXISTS empresa_assets_select ON storage.objects;
  DROP POLICY IF EXISTS empresa_assets_insert ON storage.objects;
  DROP POLICY IF EXISTS empresa_assets_update ON storage.objects;
  DROP POLICY IF EXISTS empresa_assets_delete ON storage.objects;

  CREATE POLICY empresa_assets_select ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'empresa-assets' AND (owner_id = (SELECT auth.uid())::text OR public._archivo_empresa(name)));
  CREATE POLICY empresa_assets_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'empresa-assets' AND (public._archivo_empresa(name)
      OR (name ~ '^(clientes|mini)/[0-9a-f-]{36}\.webp$' AND (SELECT public.tiene_permiso('clientes', 'editar') OR public._puede_alta_cliente()))));
  CREATE POLICY empresa_assets_update ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id = 'empresa-assets' AND public._archivo_empresa(name))
    WITH CHECK (bucket_id = 'empresa-assets' AND public._archivo_empresa(name));
  CREATE POLICY empresa_assets_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'empresa-assets' AND public._archivo_empresa(name));

  UPDATE storage.buckets SET file_size_limit = 15728640, allowed_mime_types = ARRAY['image/*', 'application/pdf'] WHERE id = 'empresa-assets';
END $$;
