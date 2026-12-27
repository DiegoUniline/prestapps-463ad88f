-- Bandeja de WhatsApp como la de Conversa: responder citando, reacciones, etiquetas, posponer, cerrar, fijar,
-- mensajes programados, buscar dentro de los mensajes y quitar mensajes del panel.

-- ── 1. Columnas y tablas ─────────────────────────────────────────
ALTER TABLE public.wa_conversaciones
  ADD COLUMN IF NOT EXISTS estado          text NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'en_espera', 'cerrada')),
  -- Al cumplirse la hora la pantalla la vuelve a mostrar sola: no hace falta una tarea en el servidor.
  ADD COLUMN IF NOT EXISTS pospuesta_hasta timestamptz,
  ADD COLUMN IF NOT EXISTS etiquetas       uuid[] NOT NULL DEFAULT '{}',
  -- Cada quien fija las suyas.
  ADD COLUMN IF NOT EXISTS fijada_por      uuid[] NOT NULL DEFAULT '{}',
  -- Primer mensaje del cliente que nadie ha contestado.
  ADD COLUMN IF NOT EXISTS espera_desde    timestamptz;
UPDATE public.wa_conversaciones SET espera_desde = ultimo_entrante_at
 WHERE espera_desde IS NULL AND ultima_direccion = 'entrante' AND NOT archivada;

ALTER TABLE public.wa_mensajes
  ADD COLUMN IF NOT EXISTS responde_a       uuid REFERENCES public.wa_mensajes (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reaccion_cliente text,
  ADD COLUMN IF NOT EXISTS reaccion_negocio text,
  ADD COLUMN IF NOT EXISTS eliminado_at     timestamptz,
  ADD COLUMN IF NOT EXISTS eliminado_por    uuid REFERENCES public.profiles (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS wa_mensajes_responde_idx ON public.wa_mensajes (responde_a) WHERE responde_a IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wa_etiquetas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  nombre     text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 24),
  color      text NOT NULL DEFAULT 'gris' CHECK (color IN ('gris', 'rosa', 'rojo', 'naranja', 'verde', 'azul', 'morado')),
  UNIQUE (empresa_id, nombre)
);

CREATE TABLE IF NOT EXISTS public.wa_programados (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id      uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  conversacion_id uuid NOT NULL REFERENCES public.wa_conversaciones (id) ON DELETE CASCADE,
  texto           text NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
  enviar_el       timestamptz NOT NULL,
  estado          text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'enviando', 'enviado', 'cancelado', 'fallido')),
  intentos        integer NOT NULL DEFAULT 0,
  tomado_at       timestamptz,
  error           text,
  creado_por      uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_programados_salida_idx ON public.wa_programados (enviar_el) WHERE estado IN ('pendiente', 'enviando');
CREATE INDEX IF NOT EXISTS wa_programados_chat_idx ON public.wa_programados (conversacion_id);

ALTER TABLE public.wa_etiquetas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_programados ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_etiquetas, public.wa_programados FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wa_etiquetas, public.wa_programados TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wa_etiquetas TO authenticated;
GRANT SELECT ON public.wa_programados TO authenticated;

DROP POLICY IF EXISTS wa_etiquetas_select ON public.wa_etiquetas;
CREATE POLICY wa_etiquetas_select ON public.wa_etiquetas FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()));
DROP POLICY IF EXISTS wa_etiquetas_escribe ON public.wa_etiquetas;
CREATE POLICY wa_etiquetas_escribe ON public.wa_etiquetas FOR ALL TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('mensajes', 'editar')))
  WITH CHECK (empresa_id = (SELECT public.get_user_empresa_id()) AND (SELECT public.tiene_permiso('mensajes', 'editar')));
DROP POLICY IF EXISTS wa_programados_select ON public.wa_programados;
CREATE POLICY wa_programados_select ON public.wa_programados FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.wa_conversaciones c WHERE c.id = conversacion_id));

CREATE OR REPLACE FUNCTION public.trg_wa_etiqueta_borrada() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE wa_conversaciones SET etiquetas = array_remove(etiquetas, OLD.id) WHERE empresa_id = OLD.empresa_id AND OLD.id = ANY (etiquetas);
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS wa_etiqueta_borrada ON public.wa_etiquetas;
CREATE TRIGGER wa_etiqueta_borrada AFTER DELETE ON public.wa_etiquetas FOR EACH ROW EXECUTE FUNCTION public.trg_wa_etiqueta_borrada();

-- ── 2. Guardar mensajes: citas, tiempo de espera y regreso a la bandeja ──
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

  INSERT INTO wa_mensajes (empresa_id, conversacion_id, direccion, tipo, texto, archivo, externo_id, responde_a, estado, error, origen, enviado_por, created_at)
  VALUES (n.empresa_id, c.id, v_dir, coalesce(p->>'tipo', 'texto'), left(coalesce(p->>'texto', ''), 8000), nullif(p->'archivo', 'null'), p->>'externo_id',
          (SELECT id FROM wa_mensajes WHERE conversacion_id = c.id AND externo_id = p->>'responde_a'),
          coalesce(p->>'estado', CASE WHEN v_entra THEN 'recibido' ELSE 'enviado' END), p->>'error', p->>'origen', (p->>'enviado_por')::uuid, v_cuando)
  ON CONFLICT (empresa_id, externo_id) DO NOTHING RETURNING id INTO v_id;
  -- El aviso de Hades puede llegar antes que nuestro propio registro: se queda quién lo mandó.
  IF v_id IS NULL THEN
    UPDATE wa_mensajes SET origen = p->>'origen', enviado_por = (p->>'enviado_por')::uuid
     WHERE empresa_id = n.empresa_id AND externo_id = p->>'externo_id' AND origen = 'sistema' AND p->>'origen' IN ('ia', 'persona');
    IF FOUND AND p->>'origen' = 'persona' THEN
      UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = (p->>'enviado_por')::uuid, ultima_persona_at = now(), espera_persona = false, motivo = NULL, sugerencia = NULL, no_leidos = 0, espera_desde = NULL WHERE id = c.id;
    END IF;
    IF p->>'responde_a' IS NOT NULL THEN
      UPDATE wa_mensajes m SET responde_a = q.id FROM wa_mensajes q
       WHERE m.conversacion_id = c.id AND m.externo_id = p->>'externo_id' AND m.responde_a IS NULL AND q.conversacion_id = c.id AND q.externo_id = p->>'responde_a';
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
         -- Si el cliente escribe, vuelve a la bandeja aunque estuviera cerrada o pospuesta.
         estado = CASE WHEN v_entra OR (p->>'origen' = 'persona' AND estado = 'cerrada') THEN 'abierta' ELSE estado END,
         pospuesta_hasta = CASE WHEN v_entra THEN NULL ELSE pospuesta_hasta END,
         espera_desde = CASE WHEN v_entra THEN coalesce(espera_desde, v_cuando) WHEN p->>'origen' IN ('persona', 'celular') OR (p->>'origen' = 'ia' AND NOT c.espera_persona) THEN NULL ELSE espera_desde END,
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

/* La IA pide una persona. No se apaga: sigue ayudando hasta que alguien tome el chat. */
CREATE OR REPLACE FUNCTION public.wa_pasar(p_conversacion uuid, p_motivo text, p_sugerencia text DEFAULT NULL) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_nuevo boolean; v_nombre text;
BEGIN
  SELECT NOT espera_persona, nombre INTO v_nuevo, v_nombre FROM wa_conversaciones WHERE id = p_conversacion FOR UPDATE;
  UPDATE wa_conversaciones SET espera_persona = true, motivo = left(p_motivo, 300), sugerencia = coalesce(nullif(left(p_sugerencia, 1500), ''), sugerencia),
         espera_desde = coalesce(espera_desde, ultimo_entrante_at, now()), pospuesta_hasta = NULL
   WHERE id = p_conversacion;
  IF v_nuevo THEN PERFORM public._wa_avisar(p_conversacion, v_nombre || ' necesita a una persona', p_motivo); END IF;
  RETURN coalesce(v_nuevo, false);
END $$;

/* Reacción a un mensaje ('' la quita). p_lado: cliente | negocio. */
CREATE OR REPLACE FUNCTION public.wa_reaccion(p_externo text, p_emoji text, p_lado text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emoji text := nullif(left(coalesce(p_emoji, ''), 16), '');
BEGIN
  UPDATE wa_mensajes SET reaccion_cliente = CASE WHEN p_lado = 'cliente' THEN v_emoji ELSE reaccion_cliente END,
         reaccion_negocio = CASE WHEN p_lado = 'negocio' THEN v_emoji ELSE reaccion_negocio END
   WHERE externo_id = p_externo;
  -- Tocar la conversación avisa a las pantallas abiertas.
  UPDATE wa_conversaciones SET no_leidos = no_leidos WHERE id IN (SELECT conversacion_id FROM wa_mensajes WHERE externo_id = p_externo);
END $$;

/* El cliente (o el celular del negocio) corrigió o borró un mensaje en WhatsApp. p_texto null = lo borró. */
CREATE OR REPLACE FUNCTION public.wa_corregido(p_externo text, p_texto text) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE wa_mensajes SET eliminado_at = CASE WHEN p_texto IS NULL THEN coalesce(eliminado_at, now()) ELSE eliminado_at END,
         texto = coalesce(left(p_texto, 8000), texto) WHERE externo_id = p_externo;
  UPDATE wa_conversaciones SET no_leidos = no_leidos WHERE id IN (SELECT conversacion_id FROM wa_mensajes WHERE externo_id = p_externo);
END $$;

-- ── 3. Lo que hace la pantalla ───────────────────────────────────
-- Con un chat sin persona ligada la condición daba NULL y dejaba pasar a cobradores de otros números.
CREATE OR REPLACE FUNCTION public._wa_mia(p_id uuid, p_accion text) RETURNS public.wa_conversaciones
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones;
BEGIN
  SELECT * INTO c FROM wa_conversaciones WHERE id = p_id AND empresa_id = public.get_user_empresa_id();
  IF NOT FOUND OR NOT public.tiene_permiso('mensajes', p_accion) OR NOT coalesce(
       public._alcance_total() OR c.perfil_id = auth.uid()
       OR (c.tipo <> 'equipo' AND (c.asignado_a IS NOT DISTINCT FROM auth.uid() OR c.numero_id = ANY (public._wa_mis_numeros())
           OR (public.rol_actual() = 'supervisor' AND EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.cliente_id AND public._prestamo_en_alcance(p.id))))), false) THEN
    RAISE EXCEPTION 'No tienes acceso a esta conversación' USING ERRCODE = '42501';
  END IF;
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.wa_accion(p_id uuid, p_accion text, p_valor uuid DEFAULT NULL) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones := public._wa_mia(p_id, CASE WHEN p_accion IN ('leer', 'no_leida') THEN 'ver' ELSE 'agregar' END);
BEGIN
  CASE p_accion
    WHEN 'leer' THEN
      UPDATE wa_conversaciones SET no_leidos = 0, pospuesta_hasta = CASE WHEN pospuesta_hasta > now() THEN pospuesta_hasta END
       WHERE id = c.id AND (no_leidos > 0 OR pospuesta_hasta <= now());
    WHEN 'no_leida' THEN UPDATE wa_conversaciones SET no_leidos = greatest(no_leidos, 1) WHERE id = c.id;
    WHEN 'tomar' THEN
      UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = auth.uid(), ultima_persona_at = now(), espera_persona = false, motivo = NULL,
             estado = CASE WHEN estado = 'cerrada' THEN 'abierta' ELSE estado END WHERE id = c.id;
    WHEN 'soltar' THEN UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = NULL, ultima_persona_at = now() WHERE id = c.id;
    WHEN 'asignar' THEN
      IF p_valor IS NULL OR NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_valor AND empresa_id = c.empresa_id AND coalesce(activo, true)) THEN RAISE EXCEPTION 'Elige a alguien de tu equipo'; END IF;
      UPDATE wa_conversaciones SET atiende = 'persona', asignado_a = p_valor, ultima_persona_at = now(), espera_persona = false WHERE id = c.id;
      IF p_valor <> auth.uid() THEN PERFORM public._wa_avisar(c.id, 'Te asignaron un chat', c.nombre || ': ' || c.vista_previa); END IF;
    WHEN 'ia' THEN
      UPDATE wa_conversaciones SET atiende = 'ia', asignado_a = NULL, ultima_persona_at = NULL, espera_persona = false, motivo = NULL, sugerencia = NULL WHERE id = c.id;
    WHEN 'archivar' THEN UPDATE wa_conversaciones SET archivada = true, no_leidos = 0, espera_persona = false, espera_desde = NULL, pospuesta_hasta = NULL WHERE id = c.id;
    WHEN 'desarchivar' THEN UPDATE wa_conversaciones SET archivada = false WHERE id = c.id;
    ELSE RAISE EXCEPTION 'Acción desconocida';
  END CASE;
END $$;

/* p_cambio: {estado}, {pospuesta_hasta: fecha|null}, {etiquetas: [uuid]} o {fijada: true|false}. */
CREATE OR REPLACE FUNCTION public.wa_cambiar(p_id uuid, p_cambio jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  c wa_conversaciones := public._wa_mia(p_id, CASE WHEN p_cambio ? 'fijada' THEN 'ver' ELSE 'agregar' END);
  v_hasta timestamptz;
BEGIN
  IF p_cambio ? 'fijada' THEN
    UPDATE wa_conversaciones SET fijada_por = array_remove(fijada_por, auth.uid()) || CASE WHEN (p_cambio->>'fijada')::boolean THEN ARRAY[auth.uid()] ELSE '{}'::uuid[] END WHERE id = c.id;
  ELSIF p_cambio ? 'estado' THEN
    UPDATE wa_conversaciones SET estado = p_cambio->>'estado',
           no_leidos = CASE WHEN p_cambio->>'estado' = 'cerrada' THEN 0 ELSE no_leidos END,
           espera_desde = CASE WHEN p_cambio->>'estado' = 'cerrada' THEN NULL ELSE espera_desde END,
           espera_persona = espera_persona AND p_cambio->>'estado' <> 'cerrada',
           pospuesta_hasta = CASE WHEN p_cambio->>'estado' = 'abierta' THEN pospuesta_hasta END
     WHERE id = c.id;
  ELSIF p_cambio ? 'pospuesta_hasta' THEN
    v_hasta := (p_cambio->>'pospuesta_hasta')::timestamptz;
    IF v_hasta <= now() OR v_hasta > now() + interval '90 days' THEN RAISE EXCEPTION 'Elige una hora de los próximos 90 días'; END IF;
    UPDATE wa_conversaciones SET pospuesta_hasta = v_hasta, no_leidos = CASE WHEN v_hasta IS NULL THEN no_leidos ELSE 0 END,
           estado = CASE WHEN v_hasta IS NULL OR estado <> 'cerrada' THEN estado ELSE 'abierta' END WHERE id = c.id;
  ELSIF p_cambio ? 'etiquetas' THEN
    UPDATE wa_conversaciones SET etiquetas = (SELECT coalesce(array_agg(e.id ORDER BY e.nombre), '{}') FROM wa_etiquetas e
             WHERE e.empresa_id = c.empresa_id AND e.id::text IN (SELECT jsonb_array_elements_text(p_cambio->'etiquetas'))) WHERE id = c.id;
  ELSE RAISE EXCEPTION 'Acción desconocida';
  END IF;
END $$;

/* Busca dentro de los mensajes que puede ver quien pregunta. Trae el más reciente de cada chat. */
CREATE OR REPLACE FUNCTION public.wa_buscar(p_texto text) RETURNS TABLE (conversacion_id uuid, texto text)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT q.conversacion_id, q.texto FROM (
    SELECT DISTINCT ON (m.conversacion_id) m.conversacion_id, m.texto, m.created_at FROM wa_mensajes m
     WHERE length(btrim(p_texto)) >= 3 AND m.empresa_id = (SELECT public.get_user_empresa_id()) AND m.eliminado_at IS NULL
       AND m.texto ILIKE '%' || replace(replace(replace(btrim(p_texto), '\', '\\'), '%', '\%'), '_', '\_') || '%'
     ORDER BY m.conversacion_id, m.created_at DESC) q
   ORDER BY q.created_at DESC LIMIT 100
$$;

/* Quita un mensaje del panel. En WhatsApp el cliente lo sigue viendo; aquí queda quién lo quitó. */
CREATE OR REPLACE FUNCTION public.wa_eliminar_mensaje(p_mensaje uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones := public._wa_mia((SELECT conversacion_id FROM wa_mensajes WHERE id = p_mensaje), 'eliminar');
BEGIN
  UPDATE wa_mensajes SET eliminado_at = now(), eliminado_por = auth.uid() WHERE id = p_mensaje AND eliminado_at IS NULL;
  UPDATE wa_conversaciones SET vista_previa = 'Mensaje eliminado'
   WHERE id = c.id AND p_mensaje = (SELECT id FROM wa_mensajes WHERE conversacion_id = c.id AND direccion <> 'nota' ORDER BY created_at DESC, orden DESC LIMIT 1);
END $$;

-- ── 4. Mensajes programados ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.wa_programar(p_id uuid, p_texto text, p_cuando timestamptz) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c wa_conversaciones := public._wa_mia(p_id, 'agregar'); v_id uuid;
BEGIN
  IF btrim(coalesce(p_texto, '')) = '' THEN RAISE EXCEPTION 'Escribe el mensaje'; END IF;
  IF p_cuando IS NULL OR p_cuando <= now() THEN RAISE EXCEPTION 'Elige una hora que no haya pasado'; END IF;
  IF p_cuando > coalesce(c.ultimo_entrante_at, '-infinity') + interval '23 hours 45 minutes' THEN
    RAISE EXCEPTION 'WhatsApp solo deja escribir hasta 24 horas después de su último mensaje. Elige una hora antes';
  END IF;
  INSERT INTO wa_programados (empresa_id, conversacion_id, texto, enviar_el, creado_por)
  VALUES (c.empresa_id, c.id, left(btrim(p_texto), 4000), p_cuando, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.wa_programado_cancelar(p_programado uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._wa_mia((SELECT conversacion_id FROM wa_programados WHERE id = p_programado), 'agregar');
  UPDATE wa_programados SET estado = 'cancelado' WHERE id = p_programado AND estado IN ('pendiente', 'fallido');
  IF NOT FOUND THEN RAISE EXCEPTION 'Ese mensaje ya salió'; END IF;
END $$;

/* Aparta los que ya tocan. Uno que se quedó a medias se vuelve a tomar a los 10 minutos (Hades no lo manda dos veces). */
CREATE OR REPLACE FUNCTION public.wa_programados_tomar(p_limite integer DEFAULT 20) RETURNS jsonb
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH t AS (
    UPDATE wa_programados SET estado = 'enviando', intentos = intentos + 1, tomado_at = now()
     WHERE id IN (SELECT id FROM wa_programados
                   WHERE enviar_el <= now() AND (estado = 'pendiente' OR (estado = 'enviando' AND tomado_at < now() - interval '10 minutes'))
                   ORDER BY enviar_el LIMIT p_limite FOR UPDATE SKIP LOCKED)
    RETURNING *)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'texto', t.texto, 'creado_por', t.creado_por, 'telefono', c.telefono, 'numero_id', n.id,
           'conexion_id', n.conexion_id, 'conectado', n.estado = 'activo', 'ventana', coalesce(c.ultimo_entrante_at > now() - interval '23 hours 50 minutes', false))), '[]')
    FROM t JOIN wa_conversaciones c ON c.id = t.conversacion_id JOIN wa_numeros n ON n.id = c.numero_id
$$;

/* p_error null = salió. Una falla pasajera se reintenta hasta 5 veces. */
CREATE OR REPLACE FUNCTION public.wa_programado_resultado(p_programado uuid, p_error text, p_reintentar boolean DEFAULT false) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x wa_programados;
BEGIN
  UPDATE wa_programados SET error = left(p_error, 300), estado = CASE WHEN p_error IS NULL THEN 'enviado' WHEN p_reintentar AND intentos < 5 THEN 'pendiente' ELSE 'fallido' END
   WHERE id = p_programado AND estado = 'enviando' RETURNING * INTO x;
  IF x.estado = 'fallido' THEN PERFORM public._wa_avisar(x.conversacion_id, 'No salió un mensaje programado', x.texto); END IF;
END $$;

-- Viajan en la revisión de WhatsApp que ya corre cada 5 minutos; solo despierta a la función si hay algo que mandar.
DO $$
DECLARE j record;
BEGIN
  IF to_regnamespace('cron') IS NULL THEN RETURN; END IF;
  FOR j IN EXECUTE $q$SELECT jobid, command FROM cron.job WHERE jobname = 'whatsapp-cola' AND command NOT LIKE '%wa_programados%'$q$ LOOP
    EXECUTE 'SELECT cron.alter_job($1, command := $2)' USING j.jobid,
      replace(j.command, 'WHERE EXISTS (', 'WHERE EXISTS (SELECT 1 FROM public.wa_programados WHERE estado IN (''pendiente'', ''enviando'') AND enviar_el <= now()) OR EXISTS (');
  END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['wa_cambiar(uuid,jsonb)', 'wa_buscar(text)', 'wa_eliminar_mensaje(uuid)', 'wa_programar(uuid,text,timestamptz)', 'wa_programado_cancelar(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['wa_reaccion(text,text,text)', 'wa_corregido(text,text)', 'wa_programados_tomar(integer)', 'wa_programado_resultado(uuid,text,boolean)', 'trg_wa_etiqueta_borrada()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;
