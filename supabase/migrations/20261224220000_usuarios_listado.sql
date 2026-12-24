-- Lista de Usuarios en una sola consulta. Sustituye a la acción "list" de la función manage-users en esa
-- pantalla (validaba la sesión, leía tres tablas y recorría todas las cuentas para obtener los correos).
-- SECURITY DEFINER solo porque el correo vive en auth.users; mismas reglas que manage-users:
-- administradores, y únicamente su empresa; el super admin puede pedir otra.
CREATE OR REPLACE FUNCTION public.usuarios_listado(p_empresa_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET jit = off
AS $$
DECLARE
  v_super boolean := public.is_super_admin();
  v_emp uuid := public.get_user_empresa_id();
BEGIN
  IF auth.uid() IS NULL OR NOT (v_super OR public.has_role(auth.uid(), 'admin')) THEN
    RAISE EXCEPTION 'Solo administradores pueden gestionar usuarios' USING ERRCODE = '42501';
  END IF;
  IF v_super THEN
    v_emp := coalesce(p_empresa_id, v_emp);
  END IF;
  IF v_emp IS NULL THEN
    RAISE EXCEPTION 'Sin empresa asociada' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'email', coalesce(u.email, ''),
      'rol', coalesce((SELECT ur.role::text FROM user_roles ur WHERE ur.user_id = p.id
                       ORDER BY array_position(ARRAY['admin','supervisor','cobrador'], ur.role::text) LIMIT 1), 'cobrador'),
      'rutas_asignadas', (SELECT coalesce(jsonb_agg(sr.ruta_id ORDER BY sr.ruta_id), '[]'::jsonb)
                          FROM supervisor_rutas sr WHERE sr.supervisor_id = p.id)
    ) ORDER BY p.nombre_completo, p.id), '[]'::jsonb)
    FROM profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    WHERE p.empresa_id = v_emp
  );
END $$;

REVOKE ALL ON FUNCTION public.usuarios_listado(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.usuarios_listado(uuid) TO authenticated;
