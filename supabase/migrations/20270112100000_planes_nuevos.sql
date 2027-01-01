-- Tres planes con las funciones que abre cada uno. Los anteriores se ocultan, no se editan:
-- quien ya tenía uno conserva su precio, sus usuarios y todas las funciones.
ALTER TABLE public.planes ADD COLUMN IF NOT EXISTS funciones text[];
COMMENT ON COLUMN public.planes.funciones IS 'Funciones que abre el plan. NULL = todas (planes anteriores).';
UPDATE public.planes SET activo = false WHERE funciones IS NULL AND activo;

INSERT INTO public.planes (id, nombre, precio_base_mes, usuarios_incluidos, precio_usuario_extra, descripcion, activo, funciones) VALUES
  ('f1a00000-0000-4000-8000-000000000001', 'Básico', 1200, 3, 300, 'Presta, cobra y ten tus cuentas claras', true, '{}'),
  ('f1a00000-0000-4000-8000-000000000002', 'Profesional', 1380, 4, 300, 'Ubica tu cobranza y mide el riesgo', true, '{gps,riesgo,mensajes}'),
  ('f1a00000-0000-4000-8000-000000000003', 'Total', 1500, 5, 300, 'Todo FINAMEC para hacer crecer tu cartera', true, '{gps,riesgo,mensajes,supervision,cierre,crm,numeros,ia}')
ON CONFLICT (id) DO NOTHING;

-- La prueba gratis y las empresas sin plan lo tienen todo.
CREATE OR REPLACE FUNCTION public._plan_incluye(p_empresa uuid, p_funcion text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT s.estado = 'trial' OR p.funciones IS NULL OR p_funcion = ANY (p.funciones)
    FROM suscripciones s LEFT JOIN planes p ON p.id = s.plan_id WHERE s.empresa_id = p_empresa), true)
$$;
REVOKE ALL ON FUNCTION public._plan_incluye(uuid, text) FROM PUBLIC, anon, authenticated;

-- Al quedar activa la suscripción: sube o baja el límite de usuarios y pone o quita las 50 respuestas de IA del plan.
-- El asistente contratado aparte (con precio) no se toca.
CREATE OR REPLACE FUNCTION public.trg_suscripcion_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_f text[] := (SELECT funciones FROM planes WHERE id = NEW.plan_id);
BEGIN
  UPDATE empresas SET max_usuarios = NEW.num_usuarios
   WHERE id = NEW.empresa_id AND max_usuarios < 999 AND max_usuarios IS DISTINCT FROM NEW.num_usuarios;
  IF 'ia' = ANY (v_f) THEN
    INSERT INTO wa_ia (empresa_id, contratada, limite, precio) VALUES (NEW.empresa_id, true, 50, 0)
    ON CONFLICT (empresa_id) DO UPDATE SET contratada = true, limite = 50, precio = 0 WHERE NOT wa_ia.contratada;
  ELSE
    UPDATE wa_ia SET contratada = false, limite = 500, precio = 690 WHERE empresa_id = NEW.empresa_id AND contratada AND precio = 0 AND limite = 50;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.trg_suscripcion_plan() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS suscripcion_plan ON public.suscripciones;
CREATE TRIGGER suscripcion_plan AFTER INSERT OR UPDATE OF estado, plan_id, num_usuarios ON public.suscripciones
  FOR EACH ROW WHEN (NEW.estado = 'activa' AND NEW.num_usuarios > 0) EXECUTE FUNCTION public.trg_suscripcion_plan();

-- Quien ya pagaba más usuarios de los que podía crear.
UPDATE public.empresas e SET max_usuarios = s.num_usuarios
  FROM public.suscripciones s WHERE s.empresa_id = e.id AND s.estado = 'activa' AND e.max_usuarios < s.num_usuarios;

-- Más de un número de WhatsApp es del plan Total.
CREATE OR REPLACE FUNCTION public.trg_wa_numeros_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = NEW.empresa_id AND NOT sistema AND estado <> 'desconectado')
     AND NOT public._plan_incluye(NEW.empresa_id, 'numeros') THEN
    -- El oficial llega al sincronizar: se ignora para no tumbar lo demás.
    IF NEW.proveedor = 'oficial' THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'Tu plan incluye un número de WhatsApp';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trg_wa_numeros_plan() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_numeros_plan ON public.wa_numeros;
CREATE TRIGGER wa_numeros_plan BEFORE INSERT ON public.wa_numeros
  FOR EACH ROW WHEN (NOT NEW.sistema) EXECUTE FUNCTION public.trg_wa_numeros_plan();

-- Para las funciones del servidor: is_super_admin() de un correo que no es el de quien llama.
CREATE OR REPLACE FUNCTION public.es_correo_super_admin(p_correo text) RETURNS boolean
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_antes text := coalesce(current_setting('request.jwt.claims', true), ''); v_si boolean;
BEGIN
  IF coalesce(btrim(p_correo), '') = '' THEN RETURN false; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('email', lower(btrim(p_correo)))::text, true);
  v_si := public.is_super_admin();
  PERFORM set_config('request.jwt.claims', v_antes, true);
  RETURN coalesce(v_si, false);
END $$;
REVOKE ALL ON FUNCTION public.es_correo_super_admin(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.es_correo_super_admin(text) TO service_role;
