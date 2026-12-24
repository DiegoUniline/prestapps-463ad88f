-- Elimina lo que nadie usa: tablas cobradores (vacía; los cobradores son usuarios en profiles) y folios
-- (el folio lo pone un trigger de prestamos), y funciones sin llamadas.

DO $$
DECLARE
  r record;
  v_def text;
BEGIN
  IF to_regclass('public.cobradores') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.cobradores) THEN
      RAISE EXCEPTION 'La tabla cobradores tiene datos; revisarlos antes de eliminarla';
    END IF;
  END IF;

  -- registrar_pago: la guarda del cobrador solo mira profiles.
  FOR r IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'registrar_pago' LOOP
    v_def := replace(pg_get_functiondef(r.oid),
      ' AND NOT EXISTS (SELECT 1 FROM public.cobradores WHERE id = p_cobrador_id AND empresa_id = public.get_user_empresa_id())', '');
    EXECUTE v_def;
  END LOOP;

  FOR r IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'liquidar_ruta' LOOP
    v_def := replace(pg_get_functiondef(r.oid), $old$    SELECT nombre, porcentaje_comision INTO v_nombre, v_pct
      FROM public.cobradores WHERE id = p_cobrador_id AND empresa_id = v_emp FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El cobrador no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
    END IF;
$old$, $new$    RAISE EXCEPTION 'El cobrador no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
$new$);
    EXECUTE v_def;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public._integ_cobrador_ok(p_id uuid, p_empresa uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT p_id IS NULL OR EXISTS (SELECT 1 FROM public.profiles WHERE id = p_id AND empresa_id = p_empresa)
$$;

CREATE OR REPLACE FUNCTION public._integ_ajustar_efectivo(p_id uuid, p_empresa uuid, p_delta numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_id IS NULL OR coalesce(p_delta, 0) = 0 THEN RETURN; END IF;
  UPDATE public.profiles SET efectivo_en_mano = GREATEST(0, coalesce(efectivo_en_mano, 0) + p_delta)
   WHERE id = p_id AND empresa_id = p_empresa;
END $function$;

DROP FUNCTION IF EXISTS public.gestiones_resumen(uuid[]);
DROP FUNCTION IF EXISTS public.estados_cuenta_clientes();
DROP FUNCTION IF EXISTS public.next_folio(uuid, text);
DROP FUNCTION IF EXISTS public.notif_cleanup();
DROP FUNCTION IF EXISTS public.sync_saldo_caja();

-- Ninguna función puede seguir leyendo las tablas que se van.
DO $$
DECLARE
  v text;
BEGIN
  SELECT string_agg(proname, ', ') INTO v FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace AND prosrc ~ 'public\.(cobradores|folios)\M';
  IF v IS NOT NULL THEN RAISE EXCEPTION 'Aún usan cobradores/folios: %', v; END IF;
END $$;

DROP TABLE IF EXISTS public.cobradores;
DROP TABLE IF EXISTS public.folios;
