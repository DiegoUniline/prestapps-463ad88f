-- Arranque de la app en una sola consulta: rol, rutas, empresa, permisos y últimos avisos del usuario.
-- Antes eran 5 o 6 viajes al servidor al abrir o recargar. SECURITY INVOKER: aplica la misma RLS que
-- las consultas sueltas que sustituye; solo devuelve lo del usuario que llama (auth.uid()).
CREATE OR REPLACE FUNCTION public.arranque_app()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
SET jit = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_emp uuid := public.get_user_empresa_id();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'empresa_id', v_emp,
    'roles', (SELECT coalesce(jsonb_agg(ur.role), '[]'::jsonb) FROM user_roles ur WHERE ur.user_id = v_uid),
    'cobrador_id', (SELECT c.id FROM public.get_cobrador_by_user(v_uid) c LIMIT 1),
    'rutas_cobrador', (SELECT coalesce(jsonb_agg(r.id ORDER BY r.id), '[]'::jsonb) FROM rutas r WHERE r.cobrador_id = v_uid),
    'rutas_supervisor', (SELECT coalesce(jsonb_agg(sr.ruta_id ORDER BY sr.ruta_id), '[]'::jsonb)
                         FROM supervisor_rutas sr WHERE sr.supervisor_id = v_uid),
    'empresas', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', e.id, 'nombre', e.nombre, 'moneda_simbolo', e.moneda_simbolo, 'moneda_codigo', e.moneda_codigo,
                    'activa', e.activa, 'dias_por_vencer', e.dias_por_vencer, 'corte_dia_semana', e.corte_dia_semana,
                    'corte_color_cobrado', e.corte_color_cobrado) ORDER BY e.nombre), '[]'::jsonb) FROM empresas e),
    'permisos', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', rp.id, 'empresa_id', rp.empresa_id, 'role', rp.role, 'module', rp.module,
                    'action', rp.action, 'allowed', rp.allowed)), '[]'::jsonb)
                 FROM role_permissions rp WHERE rp.empresa_id = v_emp),
    'avisos', (SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC), '[]'::jsonb)
               FROM (SELECT id, titulo, mensaje, tipo, link, leida, created_at
                     FROM notificaciones WHERE user_id = v_uid ORDER BY created_at DESC LIMIT 20) n)
  );
END $$;

REVOKE ALL ON FUNCTION public.arranque_app() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.arranque_app() TO authenticated;
