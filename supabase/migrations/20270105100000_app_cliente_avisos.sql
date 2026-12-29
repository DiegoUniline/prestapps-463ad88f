-- App del cliente: avisos en el teléfono (Web Push) y promociones que manda la empresa.
-- Todo aviso queda en la bandeja de la app; suena solo en los teléfonos que lo aceptaron. Las promociones se aceptan aparte.

CREATE TABLE IF NOT EXISTS public.cli_push (
  token_hash text PRIMARY KEY REFERENCES public.cli_sesiones(token_hash) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefono text NOT NULL,
  endpoint text NOT NULL, p256dh text NOT NULL, auth text NOT NULL,
  promos boolean, -- null: todavía no contesta si quiere promociones
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, endpoint)
);
CREATE INDEX IF NOT EXISTS idx_cli_push_tel ON public.cli_push (empresa_id, telefono);

CREATE TABLE IF NOT EXISTS public.cli_promos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  titulo text NOT NULL, mensaje text NOT NULL, foto text,
  boton text NOT NULL CHECK (boton IN ('prestamo', 'oficina', 'ninguno')),
  publico text NOT NULL CHECK (publico IN ('todos', 'corriente', 'atrasados', 'terminaron', 'ruta')),
  ruta_id uuid REFERENCES public.rutas(id) ON DELETE SET NULL,
  vence date, retirada boolean NOT NULL DEFAULT false,
  creado_por uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cli_promos_emp ON public.cli_promos (empresa_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.cli_avisos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefono text NOT NULL,
  clave text NOT NULL, -- evita repetir el mismo aviso
  tipo text NOT NULL, titulo text NOT NULL, mensaje text NOT NULL, link text NOT NULL DEFAULT '',
  promo_id uuid REFERENCES public.cli_promos(id) ON DELETE CASCADE,
  clientes uuid[],
  leido_at timestamptz, abierto_at timestamptz, toco_at timestamptz, cerrado_at timestamptz,
  por_enviar boolean NOT NULL DEFAULT false, tomado_at timestamptz, intentos integer NOT NULL DEFAULT 0, enviado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, telefono, clave)
);
CREATE INDEX IF NOT EXISTS idx_cli_avisos_tel ON public.cli_avisos (empresa_id, telefono, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cli_avisos_cola ON public.cli_avisos (created_at) WHERE por_enviar;
CREATE INDEX IF NOT EXISTS idx_cli_avisos_promo ON public.cli_avisos (promo_id) WHERE promo_id IS NOT NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['cli_push', 'cli_promos', 'cli_avisos'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.%I FROM public, anon, authenticated; GRANT ALL ON public.%I TO service_role', t, t, t);
  END LOOP;
END $$;

/* ───────────── Mandar ───────────── */

CREATE OR REPLACE FUNCTION public._cli_dinero(p_emp uuid, p numeric) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((SELECT nullif(moneda_simbolo, '') FROM empresas WHERE id = p_emp), '$') || regexp_replace(to_char(coalesce(p, 0), 'FM999,999,999,990.00'), '\.00$', '')
$$;

/* Teléfono del cliente si tiene la app abierta en algún equipo; si no, null. */
CREATE OR REPLACE FUNCTION public._cli_tel_app(p_cliente uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT t.tel FROM clientes c JOIN empresas e ON e.id = c.empresa_id JOIN app_cliente a ON a.empresa_id = e.id AND a.contratada AND a.activa
   CROSS JOIN LATERAL (SELECT public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais)) AS tel) t
   WHERE c.id = p_cliente AND coalesce(c.activo, true) AND EXISTS (SELECT 1 FROM cli_sesiones s WHERE s.empresa_id = c.empresa_id AND s.telefono = t.tel)
$$;

CREATE OR REPLACE FUNCTION public._cli_avisar(p_emp uuid, p_tel text, p_clave text, p_tipo text, p_titulo text, p_mensaje text, p_link text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  INSERT INTO cli_avisos (empresa_id, telefono, clave, tipo, titulo, mensaje, link, por_enviar)
  SELECT p_emp, p_tel, p_clave, p_tipo, p_titulo, p_mensaje, p_link, EXISTS (SELECT 1 FROM cli_push WHERE empresa_id = p_emp AND telefono = p_tel) WHERE p_tel IS NOT NULL
  ON CONFLICT DO NOTHING
$$;

/* Una falla del envío nunca detiene el cobro que lo originó. */
CREATE OR REPLACE FUNCTION public.trg_cli_push() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM nuevos WHERE por_enviar) AND to_regnamespace('net') IS NOT NULL THEN
    EXECUTE $q$ SELECT net.http_post(url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/cli-push', body := '{}'::jsonb, timeout_milliseconds := 20000) $q$;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cli-push: %', SQLERRM;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cli_push ON public.cli_avisos;
CREATE TRIGGER cli_push AFTER INSERT ON public.cli_avisos REFERENCING NEW TABLE AS nuevos FOR EACH STATEMENT EXECUTE FUNCTION public.trg_cli_push();

/* Aparta lo pendiente, un renglón por teléfono. Los avisos de pago salen antes que las promociones. */
CREATE OR REPLACE FUNCTION public.cli_push_tomar()
RETURNS TABLE (aviso uuid, equipo text, endpoint text, p256dh text, auth text, titulo text, mensaje text, link text, letra text, color text, foto text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
#variable_conflict use_column
BEGIN
  UPDATE cli_avisos SET por_enviar = false WHERE por_enviar AND (created_at < now() - interval '12 hours' OR (intentos >= 4 AND tomado_at < now() - interval '2 minutes'));
  RETURN QUERY
  WITH t AS (
    UPDATE cli_avisos v SET intentos = v.intentos + 1, tomado_at = now()
      FROM (SELECT q.id FROM cli_avisos q WHERE q.por_enviar AND (q.tomado_at IS NULL OR q.tomado_at < now() - interval '2 minutes') ORDER BY q.promo_id IS NOT NULL, q.created_at LIMIT 400 FOR UPDATE SKIP LOCKED) x
     WHERE v.id = x.id RETURNING v.*)
  SELECT t.id, s.token_hash, s.endpoint, s.p256dh, s.auth, t.titulo, t.mensaje, rtrim('/c/' || a.slug || '/' || t.link, '/'), upper(left(btrim(e.nombre), 1)), a.color, p.foto
    FROM t LEFT JOIN cli_promos p ON p.id = t.promo_id
    LEFT JOIN app_cliente a ON a.empresa_id = t.empresa_id AND a.contratada AND a.activa AND NOT coalesce(p.retirada, false)
    LEFT JOIN empresas e ON e.id = a.empresa_id
    LEFT JOIN cli_push s ON s.empresa_id = a.empresa_id AND s.telefono = t.telefono AND (t.promo_id IS NULL OR s.promos);
END $$;

CREATE OR REPLACE FUNCTION public.cli_push_listo(p_enviados uuid[], p_quitar uuid[], p_caducas text[]) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE cli_avisos SET por_enviar = false, enviado_at = now() WHERE id = ANY (p_enviados);
  UPDATE cli_avisos SET por_enviar = false WHERE id = ANY (p_quitar) AND por_enviar;
  DELETE FROM cli_push WHERE token_hash = ANY (p_caducas);
$$;

/* ───────────── Avisos automáticos ───────────── */

/* Al cerrar la operación: un cobro a varios préstamos ya quedó agrupado y sale un solo aviso. */
CREATE OR REPLACE FUNCTION public.trg_cli_pago() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_cli uuid; v_emp uuid; v_tel text; v_grupo uuid; v_monto numeric; v_codigo text; v_saldo numeric;
BEGIN
  SELECT p.cliente_id, p.empresa_id, coalesce(g.grupo_id, g.id) INTO v_cli, v_emp, v_grupo FROM pagos g JOIN prestamos p ON p.id = g.prestamo_id
   WHERE g.id = NEW.id AND NOT coalesce(g.anulado, false) AND g.fecha_pago >= (now() AT TIME ZONE 'America/Mexico_City')::date - 7;
  IF v_cli IS NULL THEN RETURN NULL; END IF;
  v_tel := public._cli_tel_app(v_cli);
  IF v_tel IS NULL THEN RETURN NULL; END IF;
  SELECT sum(monto_recibido), min(codigo) INTO v_monto, v_codigo FROM pagos WHERE (id = v_grupo OR grupo_id = v_grupo) AND NOT coalesce(anulado, false);
  IF coalesce(v_monto, 0) <= 0 THEN RETURN NULL; END IF;
  SELECT coalesce(sum(a.saldo_total), 0) INTO v_saldo FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada'
   WHERE p.cliente_id = v_cli AND p.empresa_id = v_emp AND p.estado::text IN ('Activo', 'Al día', 'Vencido', 'Juridico');
  PERFORM public._cli_avisar(v_emp, v_tel, 'pago:' || v_grupo, 'pago', 'Recibimos tu pago de ' || public._cli_dinero(v_emp, v_monto),
    CASE WHEN v_saldo > 0.009 THEN 'Te faltan ' || public._cli_dinero(v_emp, v_saldo) || '. Aquí está tu recibo.' ELSE 'Ya no debes nada. Aquí está tu recibo.' END, coalesce('recibo/' || v_codigo, ''));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'aviso de pago: %', SQLERRM;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cli_pago ON public.pagos;
CREATE CONSTRAINT TRIGGER cli_pago AFTER INSERT ON public.pagos DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trg_cli_pago();

CREATE OR REPLACE FUNCTION public.trg_cli_transferencia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._cli_avisar(NEW.empresa_id, NEW.telefono, 'transferencia:' || NEW.id, 'transferencia', 'No se aceptó tu transferencia de ' || public._cli_dinero(NEW.empresa_id, NEW.monto), coalesce(NEW.motivo, 'Escríbele a la oficina.'), '');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'aviso de transferencia: %', SQLERRM; RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cli_transferencia ON public.cli_transferencias;
CREATE TRIGGER cli_transferencia AFTER UPDATE OF estado ON public.cli_transferencias FOR EACH ROW WHEN (NEW.estado = 'rechazada' AND OLD.estado IS DISTINCT FROM 'rechazada') EXECUTE FUNCTION public.trg_cli_transferencia();

CREATE OR REPLACE FUNCTION public.trg_cli_solicitud() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_si boolean := NEW.status::text = 'Aprobada'; v_monto text := public._cli_dinero(NEW.empresa_id, NEW.monto_solicitado);
BEGIN
  PERFORM public._cli_avisar(NEW.empresa_id, public._cli_tel_app(NEW.cliente_id), 'solicitud:' || NEW.id, 'solicitud',
    CASE WHEN v_si THEN 'Tu préstamo de ' || v_monto || ' quedó aprobado' ELSE 'No se aprobó tu solicitud de ' || v_monto END,
    CASE WHEN v_si THEN 'Aquí ves cuándo te toca cada pago.' ELSE 'Escríbele a la oficina para saber por qué.' END, CASE WHEN v_si THEN 'prestamos' ELSE '' END);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'aviso de solicitud: %', SQLERRM; RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cli_solicitud ON public.solicitudes_prestamo;
CREATE TRIGGER cli_solicitud AFTER UPDATE OF status ON public.solicitudes_prestamo FOR EACH ROW WHEN (NEW.status::text IN ('Aprobada', 'Rechazada') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.trg_cli_solicitud();

/* El cobrador avisa que va para allá. Una vez al día por cliente. */
CREATE OR REPLACE FUNCTION public.cli_en_camino(p_cliente uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public.get_user_empresa_id(); v_nombre text;
BEGIN
  IF public._cli_ruta(p_cliente) IS NULL THEN RAISE EXCEPTION 'Este cliente no usa la app' USING ERRCODE = 'P0001'; END IF;
  SELECT initcap(split_part(btrim(nombre_completo), ' ', 1)) INTO v_nombre FROM profiles WHERE id = auth.uid();
  PERFORM public._cli_avisar(v_emp, public._cli_tel_app(p_cliente), 'camino:' || (now() AT TIME ZONE 'America/Mexico_City')::date, 'visita', coalesce(nullif(v_nombre, ''), 'Tu cobrador') || ' va en camino', 'Antes de pagarle, pídele su clave de hoy. Aquí la ves.', 'visita');
END $$;

CREATE OR REPLACE FUNCTION public._cli_ruta(p_cliente uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('clave', public._cli_clave(j.empresa_id, j.cliente_id, h.hoy), 'hora', j.hora,
      'camino', EXISTS (SELECT 1 FROM cli_avisos v WHERE v.empresa_id = j.empresa_id AND v.telefono = t.tel AND v.clave = 'camino:' || h.hoy), 'puede', t.tel IS NOT NULL)
    FROM cli_ajustes j JOIN app_cliente a ON a.empresa_id = j.empresa_id AND a.contratada AND a.activa AND a.visitas
    CROSS JOIN (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy) h CROSS JOIN LATERAL (SELECT public._cli_tel_app(p_cliente) AS tel) t
   WHERE j.cliente_id = p_cliente AND j.entro_at IS NOT NULL AND j.empresa_id = (SELECT public.get_user_empresa_id())
     AND EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = p_cliente AND public._prestamo_en_alcance(p.id))
$$;

/* Quienes tienen la app y cómo van. Un teléfono puede ser de varios clientes. */
CREATE OR REPLACE FUNCTION public._cli_publico(p_emp uuid) RETURNS TABLE (tel text, clientes uuid[], debe boolean, atrasado boolean, rutas uuid[], push boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH u AS (SELECT DISTINCT s.telefono FROM cli_sesiones s WHERE s.empresa_id = p_emp AND s.usado_at > now() - interval '180 days'),
  c AS MATERIALIZED (SELECT c.id, public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais)) AS tel FROM clientes c JOIN empresas e ON e.id = c.empresa_id WHERE c.empresa_id = p_emp AND coalesce(c.activo, true)),
  g AS (SELECT c.tel, array_agg(c.id) AS clientes FROM c JOIN u ON u.telefono = c.tel GROUP BY c.tel)
  SELECT g.tel, g.clientes, coalesce(x.debe, false), coalesce(x.atrasado, false), coalesce(x.rutas, '{}'), EXISTS (SELECT 1 FROM cli_push s WHERE s.empresa_id = p_emp AND s.telefono = g.tel AND s.promos)
    FROM g LEFT JOIN LATERAL (
      SELECT true AS debe, bool_or(a.fecha_vencimiento < (now() AT TIME ZONE 'America/Mexico_City')::date) AS atrasado, array_agg(DISTINCT p.ruta_id) FILTER (WHERE p.ruta_id IS NOT NULL) AS rutas
        FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009
       WHERE p.cliente_id = ANY (g.clientes) AND p.empresa_id = p_emp AND p.estado::text IN ('Activo', 'Al día', 'Vencido', 'Juridico') HAVING count(*) > 0) x ON true
$$;

/* Una vez al día: lo que toca hoy o mañana, lo atrasado y quién ya puede renovar. Máximo un aviso de pago por día. */
CREATE OR REPLACE FUNCTION public.cli_avisos_diarios() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date; k record; x record; r jsonb; v_n integer := 0; v integer;
BEGIN
  FOR k IN SELECT empresa_id, renovar FROM app_cliente WHERE contratada AND activa LOOP
    BEGIN
      INSERT INTO cli_avisos (empresa_id, telefono, clave, tipo, titulo, mensaje, link, por_enviar)
      SELECT k.empresa_id, z.tel, 'toca:' || v_hoy, 'toca',
             CASE WHEN z.atrasado > 0 THEN 'Tienes un pago atrasado de ' || public._cli_dinero(k.empresa_id, z.atrasado) WHEN z.de_hoy > 0 THEN 'Hoy te toca ' || public._cli_dinero(k.empresa_id, z.de_hoy) ELSE 'Mañana te toca ' || public._cli_dinero(k.empresa_id, z.manana) END,
             CASE WHEN z.atrasado > 0 THEN 'Paga desde aquí o escríbele a la oficina.' ELSE 'Toca para pagar o ver tu préstamo.' END, 'pagar',
             EXISTS (SELECT 1 FROM cli_push s WHERE s.empresa_id = k.empresa_id AND s.telefono = z.tel)
        FROM (SELECT u.tel, coalesce(sum(q.debe) FILTER (WHERE q.dia < v_hoy), 0) AS atrasado, min(q.dia) FILTER (WHERE q.dia < v_hoy) AS desde,
                     coalesce(sum(q.debe) FILTER (WHERE q.dia = v_hoy), 0) AS de_hoy, coalesce(sum(q.debe) FILTER (WHERE q.dia = v_hoy + 1), 0) AS manana
                FROM public._cli_publico(k.empresa_id) u CROSS JOIN LATERAL (
                  -- Si prometió otro día, ese es el que cuenta.
                  SELECT a.saldo_total AS debe, CASE WHEN a.fecha_vencimiento <= pr.fecha THEN pr.fecha ELSE a.fecha_vencimiento END AS dia
                    FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009
                    LEFT JOIN LATERAL (SELECT max(o.fecha_prometida) AS fecha FROM promesas_pago o WHERE o.prestamo_id = p.id AND o.status = 'Pendiente' AND o.fecha_prometida >= v_hoy) pr ON true
                   WHERE p.cliente_id = ANY (u.clientes) AND p.empresa_id = k.empresa_id AND p.estado::text IN ('Activo', 'Al día', 'Vencido') AND a.fecha_vencimiento <= v_hoy + 1) q
               WHERE u.debe GROUP BY u.tel) z
       WHERE CASE WHEN z.atrasado > 0 THEN v_hoy - z.desde IN (1, 3, 7, 14, 21, 30) OR z.de_hoy > 0 ELSE z.de_hoy > 0 OR z.manana > 0 END
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v = ROW_COUNT; v_n := v_n + v;
      IF k.renovar THEN
        FOR x IN SELECT u.tel, u.clientes FROM public._cli_publico(k.empresa_id) u
                  WHERE NOT u.atrasado AND EXISTS (SELECT 1 FROM pagos g JOIN prestamos p ON p.id = g.prestamo_id WHERE p.cliente_id = ANY (u.clientes) AND g.empresa_id = k.empresa_id AND g.created_at > now() - interval '26 hours' AND NOT coalesce(g.anulado, false))
                    AND NOT EXISTS (SELECT 1 FROM cli_avisos v2 WHERE v2.empresa_id = k.empresa_id AND v2.telefono = u.tel AND v2.tipo = 'renovar' AND v2.created_at > now() - interval '30 days') LOOP
          r := public._cli_renovar(k.empresa_id, x.clientes);
          IF r IS NOT NULL THEN
            PERFORM public._cli_avisar(k.empresa_id, x.tel, 'renovar:' || v_hoy, 'renovar', CASE WHEN (r->>'debe')::numeric > 0 THEN 'Ya puedes renovar' ELSE 'Ya puedes pedir otra vez' END, 'Hasta ' || public._cli_dinero(k.empresa_id, (r->>'tope')::numeric) || '. Mira cuánto recibes y cuánto pagarías.', 'renovar');
            v_n := v_n + 1;
          END IF;
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'avisos de %: %', k.empresa_id, SQLERRM;
    END;
  END LOOP;
  DELETE FROM cli_avisos WHERE created_at < now() - CASE WHEN promo_id IS NULL THEN interval '90 days' ELSE interval '1 year' END;
  RETURN v_n;
END $$;
DO $$ BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    EXECUTE $q$ SELECT cron.schedule('app-cliente-avisos', '4 16 * * *', 'SELECT public.cli_avisos_diarios()') $q$; -- 10:04 en México
  END IF;
END $$;

/* ───────────── Lo que ve y decide el cliente ───────────── */

CREATE OR REPLACE FUNCTION public.cli_bandeja(p_token text, p_accion text DEFAULT 'ver', p_datos jsonb DEFAULT '{}') RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s record; v_hash text := public._cli_hash(p_token); v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date; v_id uuid; v_avisos jsonb; v_end text := p_datos->>'endpoint';
BEGIN
  SELECT * INTO s FROM public._cli_sesion(p_token);
  IF p_accion IN ('abrir', 'tocar', 'cerrar') THEN
    v_id := (p_datos->>'id')::uuid;
    UPDATE cli_avisos SET leido_at = coalesce(leido_at, now()), abierto_at = CASE WHEN p_accion = 'cerrar' THEN abierto_at ELSE coalesce(abierto_at, now()) END,
           toco_at = CASE WHEN p_accion = 'tocar' THEN coalesce(toco_at, now()) ELSE toco_at END, cerrado_at = CASE WHEN p_accion = 'cerrar' THEN now() ELSE cerrado_at END
     WHERE empresa_id = s.empresa AND telefono = s.tel AND promo_id = v_id;
  ELSIF p_accion = 'leer' THEN
    UPDATE cli_avisos SET leido_at = now() WHERE empresa_id = s.empresa AND telefono = s.tel AND leido_at IS NULL;
  ELSIF p_accion = 'activar' THEN
    -- Solo servicios de avisos conocidos: el servidor hará peticiones a esta dirección.
    IF v_end IS NULL OR length(v_end) > 1000 OR v_end !~ '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
       OR coalesce(p_datos->>'p256dh', '') !~ '^[A-Za-z0-9_-]{87}=?$' OR coalesce(p_datos->>'auth', '') !~ '^[A-Za-z0-9_-]{22}(==)?$' THEN
      RAISE EXCEPTION 'Este navegador no admite avisos';
    END IF;
    DELETE FROM cli_push WHERE empresa_id = s.empresa AND endpoint = v_end AND token_hash <> v_hash;
    INSERT INTO cli_push (token_hash, empresa_id, telefono, endpoint, p256dh, auth) VALUES (v_hash, s.empresa, s.tel, v_end, p_datos->>'p256dh', p_datos->>'auth')
    ON CONFLICT (token_hash) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  ELSIF p_accion = 'promos' THEN
    UPDATE cli_push SET promos = (p_datos->>'si')::boolean, updated_at = now() WHERE token_hash = v_hash;
  ELSIF p_accion = 'apagar' THEN
    DELETE FROM cli_push WHERE token_hash = v_hash;
  ELSIF p_accion <> 'ver' THEN RAISE EXCEPTION 'Acción desconocida';
  END IF;
  SELECT coalesce(jsonb_agg(z.j ORDER BY z.created_at DESC), '[]') INTO v_avisos FROM (
    SELECT v.created_at, jsonb_build_object('id', v.id, 'tipo', v.tipo, 'titulo', v.titulo, 'mensaje', v.mensaje, 'link', v.link, 'fecha', v.created_at, 'leido', v.leido_at IS NOT NULL,
             'promo', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id', p.id, 'foto', p.foto, 'boton', p.boton, 'vence', p.vence, 'cerrada', v.cerrado_at IS NOT NULL OR v.created_at < now() - interval '14 days') END) AS j
      FROM cli_avisos v LEFT JOIN cli_promos p ON p.id = v.promo_id
     WHERE v.empresa_id = s.empresa AND v.telefono = s.tel AND (v.promo_id IS NULL OR (NOT p.retirada AND (p.vence IS NULL OR p.vence >= v_hoy))) ORDER BY v.created_at DESC LIMIT 40) z;
  RETURN jsonb_build_object('avisos', v_avisos, 'push', (SELECT jsonb_build_object('promos', promos) FROM cli_push WHERE token_hash = v_hash));
END $$;

/* ───────────── Promociones: las manda la empresa ───────────── */

CREATE OR REPLACE FUNCTION public.app_cliente_promos() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._app_cliente_admin(); r jsonb;
BEGIN
  WITH u AS MATERIALIZED (SELECT * FROM public._cli_publico(v_emp))
  SELECT jsonb_build_object(
    'publico', jsonb_build_object(
      'todos', (SELECT jsonb_build_array(count(*), count(*) FILTER (WHERE push)) FROM u),
      'corriente', (SELECT jsonb_build_array(count(*), count(*) FILTER (WHERE push)) FROM u WHERE debe AND NOT atrasado),
      'atrasados', (SELECT jsonb_build_array(count(*), count(*) FILTER (WHERE push)) FROM u WHERE atrasado),
      'terminaron', (SELECT jsonb_build_array(count(*), count(*) FILTER (WHERE push)) FROM u WHERE NOT debe)),
    'rutas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'nombre', t.nombre, 'cuantos', jsonb_build_array(t.n, t.p)) ORDER BY t.nombre), '[]') FROM (
        SELECT o.id, o.nombre, count(*) AS n, count(*) FILTER (WHERE u.push) AS p FROM u CROSS JOIN LATERAL unnest(u.rutas) x JOIN rutas o ON o.id = x GROUP BY o.id, o.nombre) t)) INTO r;
  RETURN r || jsonb_build_object('promos', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.fecha DESC), '[]') FROM (
      SELECT p.id, p.titulo, p.mensaje, p.foto, p.boton, p.publico, o.nombre AS ruta, p.vence, p.retirada, p.created_at AS fecha, n.*
        FROM cli_promos p LEFT JOIN rutas o ON o.id = p.ruta_id CROSS JOIN LATERAL (
          SELECT count(*) AS personas, count(v.enviado_at) AS avisados, count(v.abierto_at) AS abrieron, count(v.toco_at) AS tocaron,
                 count(*) FILTER (WHERE v.abierto_at IS NOT NULL AND EXISTS (SELECT 1 FROM solicitudes_prestamo q WHERE q.empresa_id = v_emp AND q.cliente_id = ANY (v.clientes) AND q.created_at >= v.abierto_at AND q.created_at < v.abierto_at + interval '15 days' AND q.notas LIKE 'La pidió desde su app%')) AS pidieron
            FROM cli_avisos v WHERE v.promo_id = p.id) n
       WHERE p.empresa_id = v_emp ORDER BY p.created_at DESC LIMIT 30) z));
END $$;

CREATE OR REPLACE FUNCTION public.app_cliente_promo_enviar(p jsonb) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._app_cliente_admin(); v_ahora timestamp := now() AT TIME ZONE 'America/Mexico_City'; v_titulo text := btrim(coalesce(p->>'titulo', '')); v_msj text := btrim(coalesce(p->>'mensaje', ''));
  v_foto text := nullif(p->>'foto', ''); v_pub text := p->>'publico'; v_ruta uuid := nullif(p->>'ruta', '')::uuid; v_vence date := nullif(p->>'vence', '')::date; v_id uuid; v_n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_cliente WHERE empresa_id = v_emp AND contratada AND activa) THEN RAISE EXCEPTION 'Primero enciende la app en Configurar'; END IF;
  IF length(v_titulo) NOT BETWEEN 3 AND 50 THEN RAISE EXCEPTION 'El título lleva de 3 a 50 letras'; END IF;
  IF length(v_msj) NOT BETWEEN 3 AND 200 THEN RAISE EXCEPTION 'El mensaje lleva de 3 a 200 letras'; END IF;
  IF v_foto IS NOT NULL AND v_foto !~ ('^' || v_emp || '/[0-9a-f-]{36}\.webp$') THEN RAISE EXCEPTION 'Vuelve a subir la foto'; END IF;
  IF coalesce(v_pub, '') NOT IN ('todos', 'corriente', 'atrasados', 'terminaron', 'ruta') OR coalesce(p->>'boton', '') NOT IN ('prestamo', 'oficina', 'ninguno') THEN RAISE EXCEPTION 'Elige a quién se la mandas'; END IF;
  IF v_pub = 'ruta' AND NOT EXISTS (SELECT 1 FROM rutas WHERE id = v_ruta AND empresa_id = v_emp) THEN RAISE EXCEPTION 'Elige la ruta'; END IF;
  IF v_vence < v_ahora::date THEN RAISE EXCEPTION 'La fecha en que termina ya pasó'; END IF;
  IF extract(hour FROM v_ahora) NOT BETWEEN 8 AND 20 THEN RAISE EXCEPTION 'Las promociones se mandan de 8 de la mañana a 9 de la noche'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cli_promo_' || v_emp));
  IF (SELECT count(*) FROM cli_promos WHERE empresa_id = v_emp AND (created_at AT TIME ZONE 'America/Mexico_City')::date = v_ahora::date) >= 2 THEN RAISE EXCEPTION 'Ya mandaste 2 promociones hoy. Mándala mañana para no cansar a tus clientes.'; END IF;
  INSERT INTO cli_promos (empresa_id, titulo, mensaje, foto, boton, publico, ruta_id, vence, creado_por)
  VALUES (v_emp, v_titulo, v_msj, v_foto, p->>'boton', v_pub, CASE WHEN v_pub = 'ruta' THEN v_ruta END, v_vence, auth.uid()) RETURNING id INTO v_id;
  INSERT INTO cli_avisos (empresa_id, telefono, clave, tipo, titulo, mensaje, link, promo_id, clientes, por_enviar)
  SELECT v_emp, u.tel, 'promo:' || v_id, 'promo', v_titulo, v_msj, 'promo/' || v_id, v_id, u.clientes, u.push FROM public._cli_publico(v_emp) u
   WHERE CASE v_pub WHEN 'todos' THEN true WHEN 'corriente' THEN u.debe AND NOT u.atrasado WHEN 'atrasados' THEN u.atrasado WHEN 'terminaron' THEN NOT u.debe ELSE v_ruta = ANY (u.rutas) END;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RAISE EXCEPTION 'Nadie de ese grupo usa la app todavía'; END IF;
  RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION public.app_cliente_promo_quitar(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  UPDATE cli_promos SET retirada = true WHERE id = p_id AND empresa_id = public._app_cliente_admin();
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la promoción'; END IF;
END $$;

/* Fotos de promociones: públicas (las abre el teléfono del cliente); solo un administrador las sube. */
CREATE OR REPLACE FUNCTION public._promo_foto_mia(p_nombre text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p_nombre ~ ('^' || public.get_user_empresa_id() || '/[0-9a-f-]{36}\.webp$') AND (public.is_super_admin() OR public.has_role(auth.uid(), 'admin'::app_role))
$$;
DO $$ BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('promos', 'promos', true, 1048576, ARRAY['image/webp']) ON CONFLICT (id) DO NOTHING;
    DROP POLICY IF EXISTS promos_insert ON storage.objects;
    CREATE POLICY promos_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'promos' AND public._promo_foto_mia(name));
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['cli_en_camino(uuid)', 'app_cliente_promos()', 'app_cliente_promo_enviar(jsonb)', 'app_cliente_promo_quitar(uuid)', '_promo_foto_mia(text)', '_cli_ruta(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  REVOKE ALL ON FUNCTION public.cli_bandeja(text, text, jsonb) FROM public;
  GRANT EXECUTE ON FUNCTION public.cli_bandeja(text, text, jsonb) TO anon, authenticated, service_role;
  FOREACH f IN ARRAY ARRAY['_cli_dinero(uuid,numeric)', '_cli_tel_app(uuid)', '_cli_avisar(uuid,text,text,text,text,text,text)', 'trg_cli_push()', 'cli_push_tomar()', 'cli_push_listo(uuid[],uuid[],text[])', 'trg_cli_pago()',
                           'trg_cli_transferencia()', 'trg_cli_solicitud()', '_cli_publico(uuid)', 'cli_avisos_diarios()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
