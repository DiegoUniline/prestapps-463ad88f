-- Bandeja de WhatsApp: varios números por empresa (cada uno puede ser de un cobrador), conversaciones,
-- mensajes y asistente de IA. El navegador solo lee (RLS); escriben las RPC y las Edge Functions.

-- ── 1. Tablas ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.wa_numeros (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id   uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  conexion_id  text NOT NULL UNIQUE,
  numero       text,
  nombre       text,
  estado       text NOT NULL DEFAULT 'activo',
  plantillas   jsonb NOT NULL DEFAULT '{}',
  cobrador_id  uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  principal    boolean NOT NULL DEFAULT false,
  ia_activa    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_numeros_empresa_idx ON public.wa_numeros (empresa_id);
CREATE UNIQUE INDEX IF NOT EXISTS wa_numeros_principal_uq ON public.wa_numeros (empresa_id) WHERE principal;
CREATE UNIQUE INDEX IF NOT EXISTS wa_numeros_cobrador_uq ON public.wa_numeros (cobrador_id) WHERE cobrador_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wa_conversaciones (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id         uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  numero_id          uuid NOT NULL REFERENCES public.wa_numeros (id) ON DELETE CASCADE,
  telefono           text NOT NULL,
  nombre             text NOT NULL DEFAULT '',
  tipo               text NOT NULL DEFAULT 'desconocido' CHECK (tipo IN ('cliente', 'equipo', 'desconocido')),
  cliente_id         uuid REFERENCES public.clientes (id) ON DELETE SET NULL,
  perfil_id          uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  atiende            text NOT NULL DEFAULT 'ia' CHECK (atiende IN ('ia', 'persona')),
  asignado_a         uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  espera_persona     boolean NOT NULL DEFAULT false,
  motivo             text,
  sugerencia         text,
  no_leidos          integer NOT NULL DEFAULT 0,
  archivada          boolean NOT NULL DEFAULT false,
  vista_previa       text NOT NULL DEFAULT '',
  ultima_direccion   text,
  ultimo_mensaje_at  timestamptz NOT NULL DEFAULT now(),
  ultimo_entrante_at timestamptz,
  ultima_persona_at  timestamptz,
  ia_mensaje_id      uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (numero_id, telefono)
);
CREATE INDEX IF NOT EXISTS wa_conversaciones_lista_idx ON public.wa_conversaciones (empresa_id, ultimo_mensaje_at DESC);
CREATE INDEX IF NOT EXISTS wa_conversaciones_cliente_idx ON public.wa_conversaciones (cliente_id);

CREATE TABLE IF NOT EXISTS public.wa_mensajes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  orden           bigint GENERATED ALWAYS AS IDENTITY,
  empresa_id      uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  conversacion_id uuid NOT NULL REFERENCES public.wa_conversaciones (id) ON DELETE CASCADE,
  direccion       text NOT NULL CHECK (direccion IN ('entrante', 'saliente', 'nota')),
  tipo            text NOT NULL DEFAULT 'texto',
  texto           text NOT NULL DEFAULT '',
  archivo         jsonb,
  externo_id      text,
  estado          text NOT NULL DEFAULT 'enviado' CHECK (estado IN ('recibido', 'pendiente', 'enviado', 'entregado', 'leido', 'fallido')),
  error           text,
  origen          text NOT NULL CHECK (origen IN ('cliente', 'persona', 'ia', 'sistema', 'celular')),
  enviado_por     uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, externo_id)
);
CREATE INDEX IF NOT EXISTS wa_mensajes_chat_idx ON public.wa_mensajes (conversacion_id, created_at DESC, orden DESC);
CREATE INDEX IF NOT EXISTS wa_mensajes_externo_idx ON public.wa_mensajes (externo_id);

CREATE TABLE IF NOT EXISTS public.wa_respuestas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  atajo      text NOT NULL CHECK (atajo ~ '^[a-z0-9_-]{1,30}$'),
  texto      text NOT NULL CHECK (length(texto) BETWEEN 1 AND 2000),
  UNIQUE (empresa_id, atajo)
);

-- contratada, limite y precio los fija el super admin; lo demás, la empresa.
CREATE TABLE IF NOT EXISTS public.wa_ia (
  empresa_id    uuid PRIMARY KEY REFERENCES public.empresas (id) ON DELETE CASCADE,
  contratada    boolean NOT NULL DEFAULT false,
  limite        integer NOT NULL DEFAULT 500 CHECK (limite >= 0),
  precio        numeric NOT NULL DEFAULT 690 CHECK (precio >= 0),
  activa        boolean NOT NULL DEFAULT false,
  nombre        text NOT NULL DEFAULT 'Asistente',
  tono          text NOT NULL DEFAULT 'amable' CHECK (tono IN ('amable', 'formal', 'directo')),
  informacion   text NOT NULL DEFAULT '',
  clientes      boolean NOT NULL DEFAULT true,
  cobradores    boolean NOT NULL DEFAULT true,
  administracion boolean NOT NULL DEFAULT true,
  desconocidos  boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS public.wa_ia_uso (
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  mes        date NOT NULL,
  respuestas integer NOT NULL DEFAULT 0,
  entrada    bigint NOT NULL DEFAULT 0,
  cache      bigint NOT NULL DEFAULT 0,
  salida     bigint NOT NULL DEFAULT 0,
  costo_usd  numeric NOT NULL DEFAULT 0,
  avisado    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (empresa_id, mes)
);
-- Modelo y su precio por millón de tokens (USD). Se cambia desde Super Admin, sin publicar código.
CREATE TABLE IF NOT EXISTS public.wa_ia_modelo (
  id      boolean PRIMARY KEY DEFAULT true CHECK (id),
  modelo  text NOT NULL DEFAULT '',
  entrada numeric NOT NULL DEFAULT 0,
  cache   numeric NOT NULL DEFAULT 0,
  salida  numeric NOT NULL DEFAULT 0
);
INSERT INTO public.wa_ia_modelo (id) VALUES (true) ON CONFLICT DO NOTHING;

INSERT INTO public.wa_numeros (empresa_id, conexion_id, numero, nombre, estado, plantillas, principal)
SELECT empresa_id, wa_conexion_id, wa_numero, 'Principal', coalesce(wa_estado, 'activo'), coalesce(plantillas, '{}'), true
  FROM public.hades_config WHERE wa_conexion_id IS NOT NULL
ON CONFLICT DO NOTHING;
-- La ventana de 24 h ahora es de cada número (wa_conversaciones.ultimo_entrante_at).
DROP TABLE IF EXISTS public.hades_contactos;

-- ── 2. Permiso «mensajes» ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tiene_permiso(p_module text, p_action text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_role public.app_role;
  v_allowed boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN coalesce(auth.role(), '') = 'service_role' OR current_user IN ('postgres', 'service_role');
  END IF;
  IF public.is_super_admin() THEN RETURN true; END IF;
  v_role := public.rol_actual();
  IF v_role IS NULL THEN RETURN false; END IF;

  SELECT rp.allowed INTO v_allowed
  FROM public.role_permissions rp
  WHERE rp.role = v_role AND rp.module = p_module AND rp.action = p_action
    AND (rp.empresa_id = public.get_user_empresa_id() OR rp.empresa_id IS NULL)
  ORDER BY rp.empresa_id NULLS LAST
  LIMIT 1;
  IF v_allowed IS NOT NULL THEN RETURN v_allowed; END IF;

  RETURN CASE v_role
    WHEN 'admin' THEN true
    WHEN 'supervisor' THEN p_module = ANY (ARRAY['dashboard','cobranza','mi_cobranza','prestamos','pagos','promesas',
                                                  'solicitudes','clientes','crm','scoring','mapa_gps','reportes','mensajes'])
                           AND p_action = ANY (ARRAY['ver','agregar','editar'])
    ELSE (p_module = ANY (ARRAY['dashboard','cobranza','mi_cobranza','prestamos','pagos','promesas','solicitudes','mensajes']) AND p_action = 'ver')
         OR (p_module = ANY (ARRAY['pagos','promesas','mensajes']) AND p_action = 'agregar')
  END;
END $function$;

-- ── 3. Quién ve qué ──────────────────────────────────────────────
-- Números propios: el del cobrador, o los de los cobradores que lleva el supervisor.
CREATE OR REPLACE FUNCTION public._wa_mis_numeros() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(array_agg(n.id), '{}') FROM wa_numeros n
   WHERE n.empresa_id = public.get_user_empresa_id()
     AND (public._alcance_total() OR n.cobrador_id = auth.uid()
          OR (public.rol_actual() = 'supervisor' AND n.cobrador_id IN (SELECT cobrador_id FROM rutas WHERE id = ANY (public._mis_rutas()))))
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_numeros', 'wa_conversaciones', 'wa_mensajes', 'wa_respuestas', 'wa_ia', 'wa_ia_uso', 'wa_ia_modelo'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;
GRANT SELECT ON public.wa_numeros, public.wa_conversaciones, public.wa_mensajes, public.wa_respuestas, public.wa_ia, public.wa_ia_uso TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.wa_respuestas TO authenticated;

DROP POLICY IF EXISTS wa_numeros_select ON public.wa_numeros;
CREATE POLICY wa_numeros_select ON public.wa_numeros FOR SELECT TO authenticated
  USING (id = ANY ((SELECT public._wa_mis_numeros())::uuid[]));

-- Lo que el equipo le pregunta al asistente solo lo ve quien lo preguntó y quien ve toda la empresa.
DROP POLICY IF EXISTS wa_conversaciones_select ON public.wa_conversaciones;
CREATE POLICY wa_conversaciones_select ON public.wa_conversaciones FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('mensajes', 'ver'))
         AND ((SELECT public._alcance_total())
              OR perfil_id = (SELECT auth.uid())
              OR (tipo <> 'equipo' AND (asignado_a = (SELECT auth.uid())
                   OR numero_id = ANY ((SELECT public._wa_mis_numeros())::uuid[])
                   OR ((SELECT public.rol_actual()) = 'supervisor' AND cliente_id IN (SELECT cliente_id FROM public.prestamos))))));

DROP POLICY IF EXISTS wa_mensajes_select ON public.wa_mensajes;
CREATE POLICY wa_mensajes_select ON public.wa_mensajes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.wa_conversaciones c WHERE c.id = conversacion_id));

DROP POLICY IF EXISTS wa_respuestas_select ON public.wa_respuestas;
CREATE POLICY wa_respuestas_select ON public.wa_respuestas FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()));
DROP POLICY IF EXISTS wa_respuestas_escribe ON public.wa_respuestas;
CREATE POLICY wa_respuestas_escribe ON public.wa_respuestas FOR ALL TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('mensajes', 'editar')))
  WITH CHECK (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('mensajes', 'editar')));

DROP POLICY IF EXISTS wa_ia_select ON public.wa_ia;
CREATE POLICY wa_ia_select ON public.wa_ia FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('whatsapp', 'ver')));
DROP POLICY IF EXISTS wa_ia_uso_select ON public.wa_ia_uso;
CREATE POLICY wa_ia_uso_select ON public.wa_ia_uso FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('whatsapp', 'ver')));
-- El costo real es dato de FINAMEC, no de la empresa.
REVOKE SELECT ON public.wa_ia_uso FROM authenticated;
GRANT SELECT (empresa_id, mes, respuestas) ON public.wa_ia_uso TO authenticated;

DO $$ BEGIN
  -- La pantalla se entera al momento, sin preguntar a cada rato.
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'wa_conversaciones') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.wa_conversaciones;
  END IF;
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit) VALUES ('wa-medios', 'wa-medios', false, 20971520) ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- ── 4. Utilidades ────────────────────────────────────────────────
-- Mismo formato para lo guardado y lo que manda WhatsApp: 5551112222, +52 1 555… → 525551112222.
CREATE OR REPLACE FUNCTION public._wa_tel(p_tel text, p_lada text) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN length(d) < 7 THEN NULL WHEN length(d) <= 10 THEN regexp_replace(coalesce(nullif(p_lada, ''), '52'), '\D', '', 'g') || d ELSE d END
    FROM (SELECT regexp_replace(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g'), '^521(\d{10})$', '52\1') AS d) x
$$;
CREATE OR REPLACE FUNCTION public._wa_plano(p text) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT btrim(regexp_replace(translate(lower(coalesce(p, '')), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', ' ', 'g'))
$$;
CREATE OR REPLACE FUNCTION public._wa_clientes(p_empresa uuid, p_telefono text) RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.created_at), '{}') FROM clientes c JOIN empresas e ON e.id = c.empresa_id
   WHERE c.empresa_id = p_empresa AND coalesce(c.activo, true) AND public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais)) = p_telefono
$$;

/* Créditos vigentes de esos clientes, como se le pueden contar a su dueño. */
CREATE OR REPLACE FUNCTION public._wa_creditos(p_empresa uuid, p_clientes uuid[]) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'folio', p.id_prestamo, 'cliente', c.nombre_completo, 'monto', p.monto_solicitado, 'frecuencia', p.frecuencia,
      'cuotas', a.cuotas, 'pagadas', a.pagadas, 'saldo', a.saldo, 'vencido', a.vencido, 'cuotas_vencidas', a.vencidas, 'recargos', a.mora,
      'dias_atraso', coalesce(h.hoy - a.desde, 0), 'proxima', a.proxima, 'promesa', (
        SELECT jsonb_build_object('fecha', q.fecha_prometida, 'monto', q.monto_prometido) FROM promesas_pago q
         WHERE q.prestamo_id = p.id AND public._promesa_situacion(q) IN ('Pendiente', 'Vencida') ORDER BY q.created_at DESC LIMIT 1),
      'pagos', (SELECT coalesce(jsonb_agg(x.j), '[]') FROM (
        SELECT jsonb_build_object('fecha', g.fecha_pago, 'monto', g.monto_recibido, 'metodo', g.metodo_pago, 'recibo', g.codigo) AS j FROM pagos g
         WHERE g.prestamo_id = p.id AND NOT coalesce(g.anulado, false) ORDER BY g.fecha_pago DESC, g.created_at DESC LIMIT 5) x)
    ) ORDER BY a.desde NULLS LAST, p.id_prestamo), '[]')
    FROM h, prestamos p JOIN clientes c ON c.id = p.cliente_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS cuotas, count(*) FILTER (WHERE NOT v.debe) AS pagadas, coalesce(sum(v.saldo_total) FILTER (WHERE v.debe), 0) AS saldo,
             coalesce(sum(v.saldo_total) FILTER (WHERE v.debe AND v.fecha_vencimiento < h.hoy), 0) AS vencido,
             count(*) FILTER (WHERE v.debe AND v.fecha_vencimiento < h.hoy) AS vencidas,
             coalesce(sum(v.saldo_mora) FILTER (WHERE v.debe), 0) AS mora,
             min(v.fecha_vencimiento) FILTER (WHERE v.debe AND v.fecha_vencimiento < h.hoy) AS desde,
             (array_agg(jsonb_build_object('cuota', v.num_cuota, 'fecha', v.fecha_vencimiento, 'monto', v.saldo_total) ORDER BY v.num_cuota)
               FILTER (WHERE v.debe AND v.fecha_vencimiento >= h.hoy))[1] AS proxima
        FROM (SELECT z.*, z.status IS DISTINCT FROM 'Pagada' AND coalesce(z.saldo_total, 0) > 0.009 AS debe FROM amortizacion z WHERE z.prestamo_id = p.id) v) a
   WHERE p.empresa_id = p_empresa AND p.cliente_id = ANY (p_clientes) AND p.estado::text IN ('Activo', 'Al día', 'Vencido')
$$;

CREATE OR REPLACE FUNCTION public._wa_avisar(p_conversacion uuid, p_titulo text, p_mensaje text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  INSERT INTO notificaciones (empresa_id, user_id, titulo, mensaje, tipo, link)
  SELECT c.empresa_id, p.id, p_titulo, left(p_mensaje, 200), 'info', '/mensajes?c=' || c.id
    FROM wa_conversaciones c JOIN wa_numeros n ON n.id = c.numero_id
    JOIN profiles p ON p.empresa_id = c.empresa_id AND coalesce(p.activo, true)
     AND CASE WHEN coalesce(c.asignado_a, CASE WHEN c.tipo <> 'equipo' THEN n.cobrador_id END) IS NOT NULL
              THEN p.id = coalesce(c.asignado_a, n.cobrador_id)
              ELSE EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = p.id AND r.role = 'admin') END
   WHERE c.id = p_conversacion
$$;

-- ── 5. Lo que llaman las Edge Functions ──────────────────────────
/* p_conexiones: [{id, numero, estado}] de WhatsApp en Hades. Un número que se vuelve a conectar conserva sus conversaciones. */
CREATE OR REPLACE FUNCTION public.wa_sincronizar_numeros(p_empresa uuid, p_conexiones jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('wa_num_' || p_empresa));
  FOR x IN SELECT * FROM jsonb_to_recordset(p_conexiones) t(id text, numero text, estado text) LOOP
    UPDATE wa_numeros SET numero = coalesce(x.numero, numero), estado = x.estado WHERE conexion_id = x.id AND empresa_id = p_empresa;
    CONTINUE WHEN FOUND;
    CONTINUE WHEN x.estado <> 'activo';
    UPDATE wa_numeros SET conexion_id = x.id, estado = x.estado, plantillas = '{}'
     WHERE id = (SELECT id FROM wa_numeros WHERE empresa_id = p_empresa AND public._wa_tel(numero, '52') = public._wa_tel(x.numero, '52')
                    AND conexion_id NOT IN (SELECT y->>'id' FROM jsonb_array_elements(p_conexiones) y) LIMIT 1);
    CONTINUE WHEN FOUND;
    INSERT INTO wa_numeros (empresa_id, conexion_id, numero, nombre, estado)
    VALUES (p_empresa, x.id, x.numero, 'Número ' || (SELECT count(*) + 1 FROM wa_numeros WHERE empresa_id = p_empresa), x.estado)
    ON CONFLICT (conexion_id) DO NOTHING;
  END LOOP;
  UPDATE wa_numeros SET estado = 'desconectado'
   WHERE empresa_id = p_empresa AND conexion_id NOT IN (SELECT y->>'id' FROM jsonb_array_elements(p_conexiones) y);
  -- Siempre hay un principal, y de preferencia uno conectado que no sea de un cobrador.
  IF NOT EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = p_empresa AND principal AND estado = 'activo')
     AND EXISTS (SELECT 1 FROM wa_numeros WHERE empresa_id = p_empresa AND estado = 'activo') THEN
    UPDATE wa_numeros SET principal = false WHERE empresa_id = p_empresa AND principal;
    UPDATE wa_numeros SET principal = true WHERE id = (
      SELECT id FROM wa_numeros WHERE empresa_id = p_empresa AND estado = 'activo' ORDER BY cobrador_id IS NOT NULL, created_at LIMIT 1);
  END IF;
END $$;

/* Desde qué número se le escribe a ese teléfono: el del cobrador de su crédito o el principal. */
CREATE OR REPLACE FUNCTION public.wa_numero_para(p_empresa uuid, p_telefono text, p_referencia uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH t AS (SELECT public._wa_tel(p_telefono, (SELECT lada_pais FROM empresas WHERE id = p_empresa)) AS tel),
  cob AS (
    SELECT coalesce(p.cobrador_id, r.cobrador_id) AS id
      FROM prestamos p LEFT JOIN rutas r ON r.id = p.ruta_id
     WHERE p.empresa_id = p_empresa AND coalesce(p.cobrador_id, r.cobrador_id) IS NOT NULL
       AND (p.id = p_referencia OR p.id = (SELECT prestamo_id FROM pagos WHERE id = p_referencia) OR p.cliente_id = ANY (public._wa_clientes(p_empresa, (SELECT tel FROM t))))
     ORDER BY (p.id = p_referencia) IS TRUE DESC, p.estado::text IN ('Activo', 'Al día', 'Vencido') DESC, p.created_at DESC LIMIT 1)
  SELECT jsonb_build_object('id', n.id, 'conexion_id', n.conexion_id, 'plantillas', n.plantillas,
           -- Con margen, por si se cierra mientras viaja el mensaje.
           'ventana', EXISTS (SELECT 1 FROM wa_conversaciones c, t WHERE c.numero_id = n.id AND c.telefono = t.tel AND c.ultimo_entrante_at > now() - interval '23 hours 50 minutes'))
    FROM wa_numeros n
   WHERE n.empresa_id = p_empresa AND (n.estado = 'activo' OR n.principal)
     AND (n.principal OR n.cobrador_id = (SELECT id FROM cob))
   ORDER BY n.estado = 'activo' DESC, n.principal LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public._wa_ia_encendida(p_empresa uuid, p_numero uuid, p_tipo text, p_perfil uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT i.contratada AND i.activa AND n.ia_activa AND CASE p_tipo
      WHEN 'cliente' THEN i.clientes WHEN 'desconocido' THEN i.desconocidos
      ELSE CASE WHEN EXISTS (SELECT 1 FROM user_roles WHERE user_id = p_perfil AND role IN ('admin', 'supervisor')) THEN i.administracion ELSE i.cobradores END END
    FROM wa_ia i JOIN wa_numeros n ON n.id = p_numero WHERE i.empresa_id = p_empresa), false)
$$;

/* Guarda un mensaje (entrante o saliente) y dice si le toca contestar a la IA. Repetirlo no cambia nada. */
CREATE OR REPLACE FUNCTION public.wa_guardar_mensaje(p jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  n wa_numeros;
  c wa_conversaciones;
  v_tel text;
  v_cuando timestamptz := least(coalesce((p->>'creado_en')::timestamptz, now()), now());
  v_dir text := p->>'direccion';
  v_entra boolean := p->>'direccion' = 'entrante';
  v_clientes uuid[];
  v_perfil uuid;
  v_nombre text;
  v_id uuid;
  v_ia boolean;
  v_previa text;
BEGIN
  SELECT * INTO n FROM wa_numeros WHERE CASE WHEN p ? 'numero_id' THEN id = (p->>'numero_id')::uuid ELSE conexion_id = p->>'conexion_id' END;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'numero'); END IF;
  v_tel := public._wa_tel(p->>'telefono', (SELECT lada_pais FROM empresas WHERE id = n.empresa_id));
  IF v_tel IS NULL THEN RETURN jsonb_build_object('error', 'telefono'); END IF;

  INSERT INTO wa_conversaciones (empresa_id, numero_id, telefono, ultimo_mensaje_at) VALUES (n.empresa_id, n.id, v_tel, v_cuando)
  ON CONFLICT (numero_id, telefono) DO NOTHING;
  SELECT * INTO c FROM wa_conversaciones WHERE numero_id = n.id AND telefono = v_tel FOR UPDATE;

  INSERT INTO wa_mensajes (empresa_id, conversacion_id, direccion, tipo, texto, archivo, externo_id, estado, error, origen, enviado_por, created_at)
  VALUES (n.empresa_id, c.id, v_dir, coalesce(p->>'tipo', 'texto'), left(coalesce(p->>'texto', ''), 8000), nullif(p->'archivo', 'null'), p->>'externo_id',
          coalesce(p->>'estado', CASE WHEN v_entra THEN 'recibido' ELSE 'enviado' END), p->>'error', p->>'origen', (p->>'enviado_por')::uuid, v_cuando)
  ON CONFLICT (empresa_id, externo_id) DO NOTHING RETURNING id INTO v_id;
  -- El aviso de Hades puede llegar antes que nuestro propio registro: se queda quién lo mandó.
  IF v_id IS NULL THEN
    UPDATE wa_mensajes SET origen = p->>'origen', enviado_por = (p->>'enviado_por')::uuid
     WHERE empresa_id = n.empresa_id AND externo_id = p->>'externo_id' AND origen = 'sistema' AND p->>'origen' IN ('ia', 'persona');
    IF FOUND AND p->>'origen' = 'persona' THEN
      UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = (p->>'enviado_por')::uuid, ultima_persona_at = now(), espera_persona = false, motivo = NULL, sugerencia = NULL, no_leidos = 0 WHERE id = c.id;
    END IF;
    RETURN jsonb_build_object('conversacion_id', c.id, 'nuevo', false, 'contestar', false);
  END IF;

  -- Dos usuarios con el mismo teléfono: cuenta el de menos permisos.
  SELECT x.id, x.nombre_completo INTO v_perfil, v_nombre FROM profiles x JOIN empresas e ON e.id = x.empresa_id
   WHERE x.empresa_id = n.empresa_id AND coalesce(x.activo, true) AND public._wa_tel(x.telefono, e.lada_pais) = v_tel
     AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = x.id)
   ORDER BY EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = x.id AND r.role = 'admin'),
            EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = x.id AND r.role = 'supervisor') LIMIT 1;
  v_clientes := public._wa_clientes(n.empresa_id, v_tel);
  c.perfil_id := v_perfil;
  c.tipo := CASE WHEN v_perfil IS NOT NULL THEN 'equipo' WHEN cardinality(v_clientes) > 0 THEN 'cliente' ELSE 'desconocido' END;
  c.cliente_id := CASE WHEN v_perfil IS NULL AND cardinality(v_clientes) = 1 THEN v_clientes[1] END;
  c.nombre := coalesce(v_nombre, (SELECT string_agg(nombre_completo, ' / ' ORDER BY created_at) FROM (SELECT * FROM clientes WHERE id = ANY (v_clientes) ORDER BY created_at LIMIT 2) q),
                       nullif(btrim(p->>'nombre'), ''), nullif(c.nombre, ''), '+' || v_tel);

  v_ia := public._wa_ia_encendida(n.empresa_id, n.id, c.tipo, v_perfil);
  -- Quien tomó el chat deja de atenderlo a las 12 horas sin escribir: vuelve el asistente.
  IF v_entra AND v_ia AND c.atiende = 'persona' AND coalesce(c.ultima_persona_at, '-infinity') < now() - interval '12 hours' THEN
    c.atiende := 'ia'; c.asignado_a := NULL; c.espera_persona := false; c.motivo := NULL; c.sugerencia := NULL;
  END IF;
  IF p->>'origen' IN ('persona', 'celular') THEN
    c.atiende := 'persona'; c.ultima_persona_at := v_cuando; c.espera_persona := false; c.motivo := NULL; c.sugerencia := NULL;
    c.asignado_a := coalesce((p->>'enviado_por')::uuid, c.asignado_a);
  END IF;
  v_previa := left(regexp_replace(coalesce(nullif(p->>'texto', ''), CASE p->>'tipo' WHEN 'imagen' THEN '📷 Foto' WHEN 'audio' THEN '🎤 Audio'
    WHEN 'video' THEN '🎬 Video' WHEN 'documento' THEN '📄 Documento' WHEN 'ubicacion' THEN '📍 Ubicación' WHEN 'sticker' THEN 'Sticker' ELSE 'Mensaje' END), '\s+', ' ', 'g'), 140);

  UPDATE wa_conversaciones SET perfil_id = c.perfil_id, tipo = c.tipo, cliente_id = c.cliente_id, nombre = c.nombre, atiende = c.atiende,
         asignado_a = c.asignado_a, espera_persona = c.espera_persona, motivo = c.motivo, sugerencia = c.sugerencia, ultima_persona_at = c.ultima_persona_at,
         archivada = CASE WHEN v_entra THEN false ELSE archivada END,
         no_leidos = CASE WHEN v_entra THEN no_leidos + 1 WHEN p->>'origen' IN ('persona', 'celular') THEN 0 ELSE no_leidos END,
         ultimo_entrante_at = CASE WHEN v_entra THEN greatest(ultimo_entrante_at, v_cuando) ELSE ultimo_entrante_at END,
         vista_previa = CASE WHEN v_cuando >= ultimo_mensaje_at THEN v_previa ELSE vista_previa END,
         ultima_direccion = CASE WHEN v_cuando >= ultimo_mensaje_at THEN v_dir ELSE ultima_direccion END,
         ultimo_mensaje_at = greatest(ultimo_mensaje_at, v_cuando)
   WHERE id = c.id;
  v_ia := v_ia AND v_entra AND c.atiende = 'ia' AND v_cuando > now() - interval '15 minutes';
  IF v_entra AND NOT v_ia AND c.no_leidos = 0 THEN PERFORM public._wa_avisar(c.id, 'Mensaje de ' || c.nombre, v_previa); END IF;
  RETURN jsonb_build_object('empresa_id', n.empresa_id, 'conversacion_id', c.id, 'mensaje_id', v_id, 'nuevo', true, 'contestar', v_ia);
END $$;

/* Enviado → entregado → leído; un aviso atrasado no regresa el estado. */
CREATE OR REPLACE FUNCTION public.wa_estado(p_externo text, p_estado text, p_error text DEFAULT NULL) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE wa_mensajes SET estado = p_estado, error = p_error
   WHERE externo_id = p_externo AND direccion = 'saliente'
     AND array_position(ARRAY['pendiente', 'enviado', 'fallido', 'entregado', 'leido'], p_estado) > array_position(ARRAY['pendiente', 'enviado', 'fallido', 'entregado', 'leido'], estado)
$$;

/* La IA pide una persona. No se apaga: sigue ayudando hasta que alguien tome el chat. */
CREATE OR REPLACE FUNCTION public.wa_pasar(p_conversacion uuid, p_motivo text, p_sugerencia text DEFAULT NULL) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_nuevo boolean; v_nombre text;
BEGIN
  SELECT NOT espera_persona, nombre INTO v_nuevo, v_nombre FROM wa_conversaciones WHERE id = p_conversacion FOR UPDATE;
  UPDATE wa_conversaciones SET espera_persona = true, motivo = left(p_motivo, 300), sugerencia = coalesce(nullif(left(p_sugerencia, 1500), ''), sugerencia)
   WHERE id = p_conversacion;
  IF v_nuevo THEN PERFORM public._wa_avisar(p_conversacion, v_nombre || ' necesita a una persona', p_motivo); END IF;
  RETURN coalesce(v_nuevo, false);
END $$;

CREATE OR REPLACE FUNCTION public._wa_mes() RETURNS date LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT date_trunc('month', now() AT TIME ZONE 'America/Mexico_City')::date $$;

/* Aparta una respuesta del paquete del mes. false = ya no hay. */
CREATE OR REPLACE FUNCTION public.wa_ia_apartar(p_empresa uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_lim integer; u wa_ia_uso;
BEGIN
  SELECT limite INTO v_lim FROM wa_ia WHERE empresa_id = p_empresa AND contratada;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO wa_ia_uso (empresa_id, mes) VALUES (p_empresa, public._wa_mes()) ON CONFLICT DO NOTHING;
  SELECT * INTO u FROM wa_ia_uso WHERE empresa_id = p_empresa AND mes = public._wa_mes() FOR UPDATE;
  IF u.respuestas < v_lim THEN
    UPDATE wa_ia_uso SET respuestas = respuestas + 1 WHERE empresa_id = p_empresa AND mes = u.mes;
    RETURN true;
  END IF;
  IF NOT u.avisado THEN
    UPDATE wa_ia_uso SET avisado = true WHERE empresa_id = p_empresa AND mes = u.mes;
    PERFORM notif_emit_admins(p_empresa, 'El asistente llegó a su límite', 'Se usaron las ' || v_lim || ' respuestas del mes. Los mensajes quedan para tu equipo.', 'warning', '/whatsapp?tab=asistente');
  END IF;
  RETURN false;
END $$;

/* Anota lo que costó. Si no se pudo contestar, la respuesta apartada se devuelve al paquete. */
CREATE OR REPLACE FUNCTION public.wa_ia_anotar(p_empresa uuid, p_ok boolean, p_entrada bigint, p_cache bigint, p_salida bigint) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE wa_ia_uso u SET respuestas = greatest(u.respuestas - CASE WHEN p_ok THEN 0 ELSE 1 END, 0),
         entrada = u.entrada + p_entrada, cache = u.cache + p_cache, salida = u.salida + p_salida,
         costo_usd = u.costo_usd + (p_entrada * m.entrada + p_cache * m.cache + p_salida * m.salida) / 1000000
    FROM wa_ia_modelo m WHERE u.empresa_id = p_empresa AND u.mes = public._wa_mes()
$$;

CREATE OR REPLACE FUNCTION public._wa_ia_perfil(p_empresa uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('empresa', e.nombre, 'telefono', e.telefono, 'direccion', e.direccion, 'simbolo', e.moneda_simbolo, 'moneda', e.moneda_codigo,
           'asistente', i.nombre, 'tono', i.tono, 'informacion', i.informacion, 'modelo', m.modelo)
    FROM empresas e JOIN wa_ia i ON i.empresa_id = e.id CROSS JOIN wa_ia_modelo m WHERE e.id = p_empresa
$$;

/* ¿Contesta la IA este mensaje? Devuelve la conversación, o por qué no. Un mensaje se atiende una sola vez. */
CREATE OR REPLACE FUNCTION public.wa_ia_turno(p_conversacion uuid, p_mensaje uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones; m wa_mensajes;
BEGIN
  SELECT * INTO c FROM wa_conversaciones WHERE id = p_conversacion FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('no', 'no existe'); END IF;
  SELECT * INTO m FROM wa_mensajes WHERE conversacion_id = c.id AND direccion <> 'nota' AND origen <> 'sistema' ORDER BY created_at DESC, orden DESC LIMIT 1;
  IF m.id IS DISTINCT FROM p_mensaje THEN RETURN jsonb_build_object('no', 'hay un mensaje más nuevo'); END IF;
  IF c.ia_mensaje_id = p_mensaje THEN RETURN jsonb_build_object('no', 'ya se atendió'); END IF;
  IF c.atiende <> 'ia' OR NOT public._wa_ia_encendida(c.empresa_id, c.numero_id, c.tipo, c.perfil_id) THEN RETURN jsonb_build_object('no', 'atiende una persona'); END IF;
  UPDATE wa_conversaciones SET ia_mensaje_id = p_mensaje WHERE id = c.id;
  -- 10 respuestas en 5 minutos: del otro lado hay otro bot.
  IF (SELECT count(*) FROM wa_mensajes WHERE conversacion_id = c.id AND origen = 'ia' AND created_at > now() - interval '5 minutes') >= 10 THEN
    PERFORM public.wa_pasar(c.id, 'El asistente contestó muchas veces seguidas; puede ser otro bot');
    RETURN jsonb_build_object('no', 'demasiadas respuestas');
  END IF;
  IF NOT public.wa_ia_apartar(c.empresa_id) THEN
    PERFORM public.wa_pasar(c.id, 'Se acabaron las respuestas del asistente de este mes');
    RETURN jsonb_build_object('no', 'sin respuestas');
  END IF;
  RETURN jsonb_build_object('perfil', public._wa_ia_perfil(c.empresa_id), 'empresa_id', c.empresa_id, 'numero_id', c.numero_id,
    'conexion_id', (SELECT conexion_id FROM wa_numeros WHERE id = c.numero_id), 'telefono', c.telefono, 'externo_id', m.externo_id,
    'tipo', c.tipo, 'nombre', c.nombre, 'usuario_id', c.perfil_id, 'pedido', c.espera_persona,
    'varios', c.tipo = 'cliente' AND c.cliente_id IS NULL,
    'historial', (SELECT jsonb_agg(jsonb_build_object('de', CASE WHEN h.direccion = 'entrante' THEN 'contacto' WHEN h.origen = 'ia' THEN 'asistente' WHEN h.origen = 'sistema' THEN 'aviso automático' ELSE 'persona del equipo' END,
                              'tipo', h.tipo, 'texto', left(h.texto, 1500), 'hora', to_char(h.created_at AT TIME ZONE 'America/Mexico_City', 'DD/MM HH24:MI')) ORDER BY h.created_at, h.orden)
                    FROM (SELECT * FROM wa_mensajes WHERE conversacion_id = c.id AND direccion <> 'nota' AND estado <> 'fallido' AND created_at > now() - interval '7 days'
                           ORDER BY created_at DESC, orden DESC LIMIT 24) h));
END $$;

/* Los créditos de quien escribe desde ese teléfono. Si lo comparten varios clientes hay que decir el nombre. */
CREATE OR REPLACE FUNCTION public.wa_ia_cliente(p_empresa uuid, p_telefono text, p_nombre text DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v uuid[] := public._wa_clientes(p_empresa, p_telefono); v_pal text[];
BEGIN
  IF cardinality(v) = 0 THEN RETURN jsonb_build_object('error', 'Este teléfono no está registrado'); END IF;
  IF cardinality(v) > 1 THEN
    SELECT array_agg(w) INTO v_pal FROM unnest(string_to_array(public._wa_plano(p_nombre), ' ')) w WHERE length(w) >= 2;
    IF coalesce(cardinality(v_pal), 0) < 2 THEN RETURN jsonb_build_object('error', 'Este teléfono lo usan varios clientes. Pide el nombre completo del titular'); END IF;
    SELECT array_agg(c.id) INTO v FROM clientes c
     WHERE c.id = ANY (v) AND v_pal <@ string_to_array(public._wa_plano(c.nombre_completo), ' ');
    IF coalesce(cardinality(v), 0) <> 1 THEN RETURN jsonb_build_object('error', 'Ese nombre no coincide con un cliente de este teléfono'); END IF;
  END IF;
  RETURN jsonb_build_object('creditos', public._wa_creditos(p_empresa, v));
END $$;

/* Consultas del equipo, con los permisos y la cartera de quien pregunta. */
CREATE OR REPLACE FUNCTION public.wa_ia_equipo(p_usuario uuid, p_consulta text, p_args jsonb DEFAULT '{}') RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_claims text := coalesce(current_setting('request.jwt.claims', true), '');
  v_sub text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_emp uuid;
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_ini timestamptz := v_hoy::timestamp AT TIME ZONE 'America/Mexico_City';
  v_txt text := public._wa_plano(p_args->>'texto');
  v_num text := regexp_replace(coalesce(p_args->>'texto', ''), '\D', '', 'g');
  v_ruta jsonb;
  r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_usuario, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', p_usuario::text, true);
  v_emp := public.get_user_empresa_id();
  IF v_emp IS NULL OR public.rol_actual() IS NULL THEN r := jsonb_build_object('error', 'Tu usuario no tiene acceso');
  ELSIF p_consulta IN ('resumen', 'pendientes') THEN
    IF NOT (public.tiene_permiso('mi_cobranza', 'ver') OR public.tiene_permiso('cobranza', 'ver')) THEN r := jsonb_build_object('error', 'No tienes permiso para ver la cobranza');
    ELSE
      SELECT coalesce(jsonb_agg(x || jsonb_build_object('cobrador', (SELECT nombre_completo FROM profiles WHERE id = (x->>'cobradorId')::uuid))), '[]') INTO v_ruta
        FROM jsonb_array_elements(public.ruta_hoy()) x WHERE public._prestamo_en_alcance((x->>'id')::uuid);
      IF p_consulta = 'resumen' THEN
        SELECT jsonb_build_object('fecha', v_hoy, 'falta_cobrar', coalesce(sum((x->>'debe')::numeric), 0), 'creditos_por_cobrar', count(*) FILTER (WHERE (x->>'debe')::numeric > 0),
                 'creditos_atrasados', count(*) FILTER (WHERE (x->>'vencidas')::int > 0), 'saldo_cartera', coalesce(sum((x->>'saldo')::numeric), 0), 'creditos_activos', count(*) FILTER (WHERE (x->>'saldo')::numeric > 0))
               || (SELECT jsonb_build_object('cobrado_hoy', coalesce(sum(g.monto_recibido), 0), 'pagos_hoy', count(*)) FROM pagos g
                    WHERE g.empresa_id = v_emp AND NOT coalesce(g.anulado, false) AND g.created_at >= v_ini AND g.fecha_pago >= v_hoy AND public._prestamo_en_alcance(g.prestamo_id))
               || jsonb_build_object('por_cobrador', (SELECT coalesce(jsonb_agg(q.j), '[]') FROM (
                    SELECT jsonb_build_object('cobrador', coalesce(y->>'cobrador', 'Sin cobrador'), 'cobrado_hoy', sum((y->>'cobradoHoy')::numeric), 'falta', sum((y->>'debe')::numeric),
                             'sin_visitar', count(*) FILTER (WHERE (y->>'debe')::numeric > 0 AND y->>'visita' IS NULL AND (y->>'cobradoHoy')::numeric = 0)) AS j
                      FROM jsonb_array_elements(v_ruta) y GROUP BY y->>'cobrador' ORDER BY sum((y->>'debe')::numeric) DESC LIMIT 30) q))
          INTO r FROM jsonb_array_elements(v_ruta) x;
      ELSE
        SELECT jsonb_build_object('total', count(*), 'suma', coalesce(sum((x->>'debe')::numeric), 0),
                 'lista', coalesce(jsonb_agg(jsonb_build_object('cliente', x->>'cliente', 'folio', x->>'folio', 'debe', x->'debe', 'cuotas_vencidas', x->'vencidas', 'dias_atraso', x->'atraso',
                   'cobrador', x->>'cobrador', 'promesa', x->'promesa', 'visita', x->'visita', 'suele_pagar_a_las', x->'hora') ORDER BY (x->>'atraso')::int DESC) FILTER (WHERE n <= 25), '[]'))
          INTO r FROM (
            SELECT x, row_number() OVER (ORDER BY (x->>'atraso')::int DESC, (x->>'debe')::numeric DESC) AS n FROM jsonb_array_elements(v_ruta) x
             WHERE (x->>'debe')::numeric > 0
               AND CASE p_args->>'filtro' WHEN 'atrasados' THEN (x->>'vencidas')::int > 0 WHEN 'sin_visitar' THEN x->>'visita' IS NULL AND (x->>'cobradoHoy')::numeric = 0 ELSE true END
               AND (coalesce(p_args->>'cobrador', '') = '' OR public._wa_plano(x->>'cobrador') LIKE '%' || public._wa_plano(p_args->>'cobrador') || '%')) z;
      END IF;
    END IF;
  ELSIF p_consulta = 'cliente' THEN
    IF length(v_txt) < 3 THEN r := jsonb_build_object('error', 'Escribe al menos 3 letras del nombre, el folio o el teléfono');
    ELSE
      SELECT jsonb_build_object('clientes', coalesce(jsonb_agg(jsonb_build_object('cliente', q.nombre_completo, 'telefono', q.telefono,
               'calificacion', q.nivel, 'creditos', public._wa_creditos(v_emp, ARRAY[q.id]))), '[]')) INTO r
        FROM (SELECT c.id, c.nombre_completo, c.telefono,
                     CASE WHEN public.tiene_permiso('scoring', 'ver') THEN (SELECT y->>'nivel' FROM jsonb_array_elements(public.lead_scoring_listado(c.nombre_completo, NULL, v_hoy, 50, 0)->'rows') y WHERE y->>'cliente_id' = c.id::text) END AS nivel
                FROM clientes c
               WHERE c.empresa_id = v_emp AND coalesce(c.activo, true)
                 AND (string_to_array(v_txt, ' ') <@ string_to_array(public._wa_plano(c.nombre_completo), ' ') OR public._wa_plano(c.nombre_completo) LIKE '%' || v_txt || '%'
                      OR (length(v_num) >= 7 AND regexp_replace(coalesce(c.telefono, ''), '\D', '', 'g') LIKE '%' || right(v_num, 10))
                      OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.id AND public._wa_plano(p.id_prestamo) = v_txt))
                 AND ((SELECT public._alcance_total()) OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.id AND public._prestamo_en_alcance(p.id)))
               ORDER BY c.nombre_completo LIMIT 5) q;
    END IF;
  ELSIF p_consulta = 'prestar' THEN
    IF NOT public.tiene_permiso('scoring', 'ver') THEN r := jsonb_build_object('error', 'No tienes permiso para ver calificaciones');
    ELSE
      SELECT jsonb_build_object('nota', 'Buena calificación y sin cuotas vencidas. La decisión es de la empresa', 'clientes', coalesce(jsonb_agg(q.j), '[]')) INTO r FROM (
        SELECT jsonb_build_object('cliente', y->>'nombre_completo', 'calificacion', y->>'nivel', 'puntos', y->'score', 'creditos_terminados', y->'prestamosLiquidados', 'debe_hoy', y->'saldoActual', 'prestado_antes', y->'montoHistorico') AS j
          FROM jsonb_array_elements(public.lead_scoring_listado(NULL, NULL, v_hoy, 100000, 0)->'rows') y
         WHERE y->>'nivel' IN ('Excelente', 'Bueno') AND (y->>'cuotasVencidas')::int = 0
           AND ((SELECT public._alcance_total()) OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = (y->>'cliente_id')::uuid AND public._prestamo_en_alcance(p.id)))
         ORDER BY (y->>'score')::int DESC, (y->>'saldoActual')::numeric LIMIT 12) q;
    END IF;
  ELSIF p_consulta = 'promesas' THEN
    IF NOT public.tiene_permiso('promesas', 'ver') THEN r := jsonb_build_object('error', 'No tienes permiso para ver promesas');
    ELSE
      SELECT jsonb_build_object('hoy', v_hoy, 'promesas', coalesce(jsonb_agg(q.j), '[]')) INTO r FROM (
        SELECT jsonb_build_object('cliente', c.nombre_completo, 'folio', p.id_prestamo, 'monto', m.monto_prometido, 'fecha', m.fecha_prometida, 'vencida', m.fecha_prometida < v_hoy) AS j
          FROM promesas_pago m JOIN prestamos p ON p.id = m.prestamo_id JOIN clientes c ON c.id = p.cliente_id
         WHERE p.empresa_id = v_emp AND public._promesa_situacion(m) IN ('Pendiente', 'Vencida') AND public._prestamo_en_alcance(p.id) ORDER BY m.fecha_prometida DESC LIMIT 25) q;
    END IF;
  ELSE r := jsonb_build_object('error', 'Consulta desconocida');
  END IF;
  PERFORM set_config('request.jwt.claims', v_claims, true), set_config('request.jwt.claim.sub', v_sub, true);
  RETURN r;
END $$;

-- ── 6. Lo que llama la pantalla ──────────────────────────────────
CREATE OR REPLACE FUNCTION public._wa_mia(p_id uuid, p_accion text) RETURNS public.wa_conversaciones
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones;
BEGIN
  SELECT * INTO c FROM wa_conversaciones WHERE id = p_id AND empresa_id = public.get_user_empresa_id();
  IF NOT FOUND OR NOT public.tiene_permiso('mensajes', p_accion) OR NOT (
       public._alcance_total() OR c.perfil_id = auth.uid()
       OR (c.tipo <> 'equipo' AND (c.asignado_a IS NOT DISTINCT FROM auth.uid() OR c.numero_id = ANY (public._wa_mis_numeros())
           OR (public.rol_actual() = 'supervisor' AND EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.cliente_id AND public._prestamo_en_alcance(p.id)))))) THEN
    RAISE EXCEPTION 'No tienes acceso a esta conversación' USING ERRCODE = '42501';
  END IF;
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.wa_accion(p_id uuid, p_accion text, p_valor uuid DEFAULT NULL) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones := public._wa_mia(p_id, CASE WHEN p_accion IN ('leer', 'no_leida') THEN 'ver' ELSE 'agregar' END);
BEGIN
  CASE p_accion
    WHEN 'leer' THEN UPDATE wa_conversaciones SET no_leidos = 0 WHERE id = c.id AND no_leidos > 0;
    WHEN 'no_leida' THEN UPDATE wa_conversaciones SET no_leidos = greatest(no_leidos, 1) WHERE id = c.id;
    WHEN 'tomar' THEN
      UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = auth.uid(), ultima_persona_at = now(), espera_persona = false, motivo = NULL WHERE id = c.id;
    WHEN 'asignar' THEN
      IF p_valor IS NULL OR NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_valor AND empresa_id = c.empresa_id AND coalesce(activo, true)) THEN RAISE EXCEPTION 'Elige a alguien de tu equipo'; END IF;
      UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = p_valor, ultima_persona_at = now(), espera_persona = false WHERE id = c.id;
      IF p_valor <> auth.uid() THEN PERFORM public._wa_avisar(c.id, 'Te asignaron un chat', c.nombre || ': ' || c.vista_previa); END IF;
    WHEN 'ia' THEN
      UPDATE wa_conversaciones SET atiende = 'ia', asignado_a = NULL, ultima_persona_at = NULL, espera_persona = false, motivo = NULL, sugerencia = NULL WHERE id = c.id;
    WHEN 'archivar' THEN UPDATE wa_conversaciones SET archivada = true, no_leidos = 0, espera_persona = false WHERE id = c.id;
    WHEN 'desarchivar' THEN UPDATE wa_conversaciones SET archivada = false WHERE id = c.id;
    ELSE RAISE EXCEPTION 'Acción desconocida';
  END CASE;
END $$;

CREATE OR REPLACE FUNCTION public.wa_nota(p_id uuid, p_texto text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones := public._wa_mia(p_id, 'agregar');
BEGIN
  IF btrim(coalesce(p_texto, '')) = '' THEN RAISE EXCEPTION 'Escribe la nota'; END IF;
  INSERT INTO wa_mensajes (empresa_id, conversacion_id, direccion, texto, origen, enviado_por)
  VALUES (c.empresa_id, c.id, 'nota', left(btrim(p_texto), 2000), 'persona', auth.uid());
END $$;

/* Datos del costado del chat. */
CREATE OR REPLACE FUNCTION public.wa_ficha(p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones := public._wa_mia(p_id, 'ver'); v uuid[];
BEGIN
  v := CASE WHEN c.tipo = 'cliente' THEN public._wa_clientes(c.empresa_id, c.telefono) ELSE '{}' END;
  RETURN jsonb_build_object(
    'clientes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre_completo, 'clave', x.id_cliente, 'direccion', x.direccion) ORDER BY x.nombre_completo), '[]') FROM clientes x
                  WHERE x.id = ANY (v) AND (public._alcance_total() OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = x.id AND public._prestamo_en_alcance(p.id)))),
    'creditos', (SELECT coalesce(jsonb_agg(y), '[]') FROM jsonb_array_elements(public._wa_creditos(c.empresa_id, v)) y WHERE public._prestamo_en_alcance((y->>'id')::uuid)));
END $$;

/* Abre (o encuentra) el chat de un cliente en el número que le toca. */
CREATE OR REPLACE FUNCTION public.wa_abrir(p_cliente uuid) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public.get_user_empresa_id(); x record; v_tel text; v_num uuid; v_id uuid;
BEGIN
  IF NOT public.tiene_permiso('mensajes', 'agregar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  SELECT c.*, e.lada_pais AS lada INTO x FROM clientes c JOIN empresas e ON e.id = c.empresa_id WHERE c.id = p_cliente AND c.empresa_id = v_emp;
  IF NOT FOUND OR NOT (public._alcance_total() OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = p_cliente AND public._prestamo_en_alcance(p.id))) THEN
    RAISE EXCEPTION 'Este cliente no existe o no está asignado a ti' USING ERRCODE = '42501';
  END IF;
  v_tel := public._wa_tel(x.telefono, coalesce(x.lada_pais, x.lada));
  IF v_tel IS NULL THEN RAISE EXCEPTION 'Este cliente no tiene teléfono'; END IF;
  v_num := (public.wa_numero_para(v_emp, v_tel)->>'id')::uuid;
  IF v_num IS NULL THEN RAISE EXCEPTION 'Conecta un número de WhatsApp primero'; END IF;
  INSERT INTO wa_conversaciones (empresa_id, numero_id, telefono, nombre, tipo, cliente_id)
  VALUES (v_emp, v_num, v_tel, x.nombre_completo, 'cliente', CASE WHEN cardinality(public._wa_clientes(v_emp, v_tel)) = 1 THEN p_cliente END)
  ON CONFLICT (numero_id, telefono) DO NOTHING;
  SELECT id INTO v_id FROM wa_conversaciones WHERE numero_id = v_num AND telefono = v_tel;
  -- Sin número propio, el chat sale del principal y queda a su nombre para poder verlo.
  UPDATE wa_conversaciones SET asignado_a = auth.uid()
   WHERE id = v_id AND asignado_a IS NULL AND tipo <> 'equipo' AND NOT public._alcance_total() AND NOT numero_id = ANY (public._wa_mis_numeros());
  RETURN v_id;
END $$;

/* Lo que la pantalla necesita saber al abrir: números visibles y si hay asistente. */
CREATE OR REPLACE FUNCTION public.wa_panel() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'ia', coalesce((SELECT contratada AND activa FROM wa_ia WHERE empresa_id = public.get_user_empresa_id()), false),
    'asistente', (SELECT nombre FROM wa_ia WHERE empresa_id = public.get_user_empresa_id()),
    'numeros', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'nombre', n.nombre, 'numero', n.numero, 'estado', n.estado, 'cobrador_id', n.cobrador_id, 'principal', n.principal, 'contacto', n.plantillas->>'finamec_contacto')
                         ORDER BY n.principal DESC, n.created_at), '[]') FROM wa_numeros n WHERE n.id = ANY (public._wa_mis_numeros())))
$$;

CREATE OR REPLACE FUNCTION public.wa_numero_guardar(p_id uuid, p_nombre text, p_cobrador uuid, p_principal boolean, p_ia boolean) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public.get_user_empresa_id(); v_otro text;
BEGIN
  IF NOT public.tiene_permiso('whatsapp', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM wa_numeros WHERE id = p_id AND empresa_id = v_emp) THEN RAISE EXCEPTION 'Ese número no existe' USING ERRCODE = '42501'; END IF;
  IF p_cobrador IS NOT NULL AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_cobrador AND empresa_id = v_emp AND coalesce(activo, true)) THEN RAISE EXCEPTION 'Esa persona no es de tu empresa'; END IF;
  SELECT coalesce(nombre, numero) INTO v_otro FROM wa_numeros WHERE cobrador_id = p_cobrador AND id <> p_id;
  IF FOUND THEN RAISE EXCEPTION 'Ya tiene asignado el número «%»', v_otro; END IF;
  IF p_principal THEN UPDATE wa_numeros SET principal = false WHERE empresa_id = v_emp AND principal AND id <> p_id; END IF;
  -- Para quitar el principal hay que elegir otro.
  UPDATE wa_numeros SET nombre = coalesce(nullif(left(btrim(p_nombre), 40), ''), nombre), cobrador_id = p_cobrador, principal = principal OR p_principal, ia_activa = p_ia WHERE id = p_id;
  UPDATE hades_config h SET wa_conexion_id = n.conexion_id, wa_numero = n.numero, wa_estado = n.estado, plantillas = n.plantillas
    FROM wa_numeros n WHERE n.empresa_id = v_emp AND n.principal AND h.empresa_id = v_emp;
END $$;

CREATE OR REPLACE FUNCTION public.wa_ia_guardar(p jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public.get_user_empresa_id();
BEGIN
  IF NOT public.tiene_permiso('whatsapp', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  UPDATE wa_ia SET activa = coalesce((p->>'activa')::boolean, activa), nombre = coalesce(nullif(left(btrim(p->>'nombre'), 30), ''), nombre), tono = coalesce(p->>'tono', tono),
         informacion = coalesce(left(p->>'informacion', 4000), informacion), clientes = coalesce((p->>'clientes')::boolean, clientes),
         cobradores = coalesce((p->>'cobradores')::boolean, cobradores), administracion = coalesce((p->>'administracion')::boolean, administracion),
         desconocidos = coalesce((p->>'desconocidos')::boolean, desconocidos)
   WHERE empresa_id = v_emp AND contratada;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tu empresa todavía no tiene contratado el asistente'; END IF;
END $$;

-- ── 7. Super admin: a quién se le vende y cuánto cuesta ──────────
CREATE OR REPLACE FUNCTION public.admin_wa_ia() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('modelo', (SELECT to_jsonb(m) FROM wa_ia_modelo m), 'empresas', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'contratada', coalesce(i.contratada, false), 'activa', coalesce(i.activa, false), 'limite', coalesce(i.limite, 500), 'precio', coalesce(i.precio, 690),
             'numeros', (SELECT count(*) FROM wa_numeros n WHERE n.empresa_id = e.id AND n.estado = 'activo'), 'respuestas', coalesce(u.respuestas, 0), 'costo_usd', coalesce(u.costo_usd, 0)) ORDER BY coalesce(i.contratada, false) DESC, e.nombre), '[]')
      FROM empresas e LEFT JOIN wa_ia i ON i.empresa_id = e.id LEFT JOIN wa_ia_uso u ON u.empresa_id = e.id AND u.mes = public._wa_mes()));
END $$;
CREATE OR REPLACE FUNCTION public.admin_wa_ia_guardar(p_empresa uuid, p_contratada boolean, p_limite integer, p_precio numeric) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  INSERT INTO wa_ia (empresa_id, contratada, limite, precio) VALUES (p_empresa, p_contratada, p_limite, p_precio)
  ON CONFLICT (empresa_id) DO UPDATE SET contratada = EXCLUDED.contratada, limite = EXCLUDED.limite, precio = EXCLUDED.precio;
  -- Con más respuestas compradas, se vuelve a avisar cuando se acaben.
  UPDATE wa_ia_uso SET avisado = false WHERE empresa_id = p_empresa AND mes = public._wa_mes() AND respuestas < p_limite;
END $$;
CREATE OR REPLACE FUNCTION public.admin_wa_ia_modelo(p_modelo text, p_entrada numeric, p_cache numeric, p_salida numeric) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  UPDATE wa_ia_modelo SET modelo = btrim(p_modelo), entrada = p_entrada, cache = p_cache, salida = p_salida WHERE id;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['_wa_mis_numeros()', 'wa_accion(uuid,text,uuid)', 'wa_nota(uuid,text)', 'wa_ficha(uuid)', 'wa_abrir(uuid)', 'wa_panel()',
      'wa_numero_guardar(uuid,text,uuid,boolean,boolean)', 'wa_ia_guardar(jsonb)', 'admin_wa_ia()', 'admin_wa_ia_guardar(uuid,boolean,integer,numeric)', 'admin_wa_ia_modelo(text,numeric,numeric,numeric)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['_wa_tel(text,text)', '_wa_plano(text)', '_wa_clientes(uuid,text)', '_wa_creditos(uuid,uuid[])', '_wa_avisar(uuid,text,text)', '_wa_mia(uuid,text)', '_wa_mes()',
      '_wa_ia_encendida(uuid,uuid,text,uuid)', '_wa_ia_perfil(uuid)', 'wa_sincronizar_numeros(uuid,jsonb)', 'wa_numero_para(uuid,text,uuid)', 'wa_guardar_mensaje(jsonb)', 'wa_estado(text,text,text)',
      'wa_pasar(uuid,text,text)', 'wa_ia_apartar(uuid)', 'wa_ia_anotar(uuid,boolean,bigint,bigint,bigint)', 'wa_ia_turno(uuid,uuid)', 'wa_ia_cliente(uuid,text,text)', 'wa_ia_equipo(uuid,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;
