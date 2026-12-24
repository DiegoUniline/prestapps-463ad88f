-- Aislamiento entre empresas: las escrituras de estas tablas se hacen con service_role (Edge Functions) o RPC.
DROP POLICY IF EXISTS all_select_empresas ON public.empresas;
DROP POLICY IF EXISTS auth_insert_empresas ON public.empresas;
DROP POLICY IF EXISTS auth_update_empresas ON public.empresas;
DROP POLICY IF EXISTS empresas_select ON public.empresas;
DROP POLICY IF EXISTS empresas_insert ON public.empresas;
DROP POLICY IF EXISTS empresas_update ON public.empresas;
CREATE POLICY empresas_select ON public.empresas FOR SELECT TO authenticated
  USING (id = (SELECT public.get_user_empresa_id()) OR (SELECT public.is_super_admin()));
CREATE POLICY empresas_insert ON public.empresas FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_super_admin()));
CREATE POLICY empresas_update ON public.empresas FOR UPDATE TO authenticated
  USING (id = (SELECT public.get_user_empresa_id()) OR (SELECT public.is_super_admin()))
  WITH CHECK (id = (SELECT public.get_user_empresa_id()) OR (SELECT public.is_super_admin()));

DROP POLICY IF EXISTS profiles_delete_service ON public.profiles;
DROP POLICY IF EXISTS profiles_insert_service ON public.profiles;
DROP POLICY IF EXISTS profiles_update_service ON public.profiles;

DROP POLICY IF EXISTS auth_insert_suscripciones ON public.suscripciones;
DROP POLICY IF EXISTS auth_update_suscripciones ON public.suscripciones;
DROP POLICY IF EXISTS auth_delete_suscripciones ON public.suscripciones;
DROP POLICY IF EXISTS auth_select_suscripciones ON public.suscripciones;
CREATE POLICY auth_select_suscripciones ON public.suscripciones FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) OR (SELECT public.is_super_admin()));

DROP POLICY IF EXISTS auth_insert_facturas ON public.facturas;
DROP POLICY IF EXISTS auth_update_facturas ON public.facturas;
DROP POLICY IF EXISTS auth_delete_facturas ON public.facturas;
DROP POLICY IF EXISTS auth_select_facturas ON public.facturas;
CREATE POLICY auth_select_facturas ON public.facturas FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) OR (SELECT public.is_super_admin()));

DROP POLICY IF EXISTS auth_insert_intentos ON public.intentos_cobro;
DROP POLICY IF EXISTS auth_select_intentos ON public.intentos_cobro;
CREATE POLICY auth_select_intentos ON public.intentos_cobro FOR SELECT TO authenticated
  USING ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS superadmin_all_system_templates ON public.system_notification_templates;
CREATE POLICY superadmin_all_system_templates ON public.system_notification_templates FOR ALL TO authenticated
  USING ((SELECT public.is_super_admin())) WITH CHECK ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS all_select_sup_rutas ON public.supervisor_rutas;
DROP POLICY IF EXISTS all_insert_sup_rutas ON public.supervisor_rutas;
DROP POLICY IF EXISTS all_update_sup_rutas ON public.supervisor_rutas;
DROP POLICY IF EXISTS all_delete_sup_rutas ON public.supervisor_rutas;
DROP POLICY IF EXISTS sup_rutas_select ON public.supervisor_rutas;
CREATE POLICY sup_rutas_select ON public.supervisor_rutas FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rutas r WHERE r.id = ruta_id AND r.empresa_id = (SELECT public.get_user_empresa_id())));

REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
