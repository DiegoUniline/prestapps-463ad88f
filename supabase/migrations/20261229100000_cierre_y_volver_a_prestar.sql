-- Cierre del día (nadie se queda sin atender) y Volver a prestar (ofertas por WhatsApp).

/* ───────────── Cierre del día ───────────── */

/* Qué se decidió con un cliente que se quedaba sin atender: quién lo visita (hoy o mañana) o por qué no se visita (a_id null). */
CREATE TABLE IF NOT EXISTS public.encargos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  creado date NOT NULL,
  dia date NOT NULL,
  de_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  a_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  motivo text,
  usuario_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, cliente_id, creado),
  CHECK (a_id IS NOT NULL OR btrim(coalesce(motivo, '')) <> '')
);
CREATE INDEX IF NOT EXISTS idx_encargos_dia ON public.encargos (empresa_id, dia);
CREATE INDEX IF NOT EXISTS idx_encargos_a ON public.encargos (a_id, dia);

CREATE TABLE IF NOT EXISTS public.cierres_dia (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  dia date NOT NULL,
  clientes integer NOT NULL, pagaron integer NOT NULL, visitados integer NOT NULL, reasignados integer NOT NULL, con_motivo integer NOT NULL,
  cobrado numeric NOT NULL DEFAULT 0, por_cobrar numeric NOT NULL DEFAULT 0,
  cerrado_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  cerrado_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, dia)
);
ALTER TABLE public.encargos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cierres_dia ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.encargos, public.cierres_dia FROM public, anon, authenticated;
GRANT ALL ON public.encargos, public.cierres_dia TO service_role;

/* Clientes que me encargaron. p_atras: lo cobrado sin señal puede subir días después. */
CREATE OR REPLACE FUNCTION public._mis_encargos(p_atras integer DEFAULT 0) RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(array_agg(DISTINCT cliente_id), '{}') FROM encargos
   WHERE a_id = auth.uid() AND empresa_id = public.get_user_empresa_id()
     AND dia BETWEEN (now() AT TIME ZONE 'America/Mexico_City')::date - p_atras AND (now() AT TIME ZONE 'America/Mexico_City')::date
$$;

CREATE OR REPLACE FUNCTION public._encargos_hoy() RETURNS TABLE(cliente_id uuid, a_id uuid, a text, de text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT DISTINCT ON (e.cliente_id) e.cliente_id, e.a_id, a.nombre_completo, d.nombre_completo
    FROM encargos e JOIN profiles a ON a.id = e.a_id LEFT JOIN profiles d ON d.id = e.de_id
   WHERE e.empresa_id = public.get_user_empresa_id() AND e.dia = (now() AT TIME ZONE 'America/Mexico_City')::date
   ORDER BY e.cliente_id, e.created_at DESC
$$;

CREATE OR REPLACE FUNCTION public._prestamo_en_alcance(p_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public._alcance_total() OR EXISTS (
    SELECT 1 FROM prestamos p
     WHERE p.id = p_id AND p.empresa_id = public.get_user_empresa_id()
       AND (p.cobrador_id = auth.uid() OR p.cliente_id = ANY (public._mis_encargos(3))
            OR (p.ruta_id = ANY (public._mis_rutas()) AND (p.cobrador_id IS NULL OR public.rol_actual() = 'supervisor'))))
$$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'prestamos' AND policyname = 'auth_select_prestamos') THEN
    ALTER POLICY auth_select_prestamos ON public.prestamos USING (
      empresa_id = (SELECT public.get_user_empresa_id()) AND ((SELECT public._alcance_total()) OR cobrador_id = (SELECT auth.uid())
        OR (ruta_id = ANY ((SELECT public._mis_rutas())::uuid[]) AND (cobrador_id IS NULL OR (SELECT public.rol_actual()) = 'supervisor'::public.app_role))
        OR cliente_id = ANY ((SELECT public._mis_encargos())::uuid[])));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ruta_hoy(p_cobrador uuid DEFAULT NULL::uuid, p_prestamo uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
AS $function$
  WITH enc AS MATERIALIZED (SELECT * FROM public._encargos_hoy()),
  h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy,
                    date_trunc('day', now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City' AS inicio,
                    public.get_user_empresa_id() AS emp, public.tiene_permiso('solicitudes', 'agregar') AS renovar)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'folio', p.id_prestamo, 'clienteId', p.cliente_id, 'cliente', coalesce(cl.nombre_completo, '—'),
    'telefono', nullif(cl.telefono, ''), 'direccion', nullif(cl.direccion, ''),
    'lat', nullif(cl.gps_lat, 0), 'lng', nullif(cl.gps_lng, 0),
    'ruta', ru.nombre, 'rutaId', p.ruta_id, 'cobradorId', p.cobrador_id,
    'cuotaId', am.sig->>'id', 'cuota', (am.sig->>'n')::int, 'cuotas', p.num_cuotas, 'vence', am.sig->>'f',
    'cuotaMonto', coalesce((am.sig->>'s')::numeric, 0),
    'debe', coalesce(am.debe, 0), 'vencidas', coalesce(am.vencidas, 0), 'atraso', coalesce(h.hoy - am.desde, 0),
    'mora', coalesce(am.mora, 0), 'saldo', coalesce(am.saldo, 0),
    'promesa', pr.j, 'visita', vi.j, 'cobradoHoy', coalesce(pg.total, 0),
    'hora', CASE WHEN am.debe > 0 THEN public._hora_pago(p.cliente_id) END,
    'renueva', CASE WHEN h.renovar AND coalesce(am.vencidas, 0) = 0 THEN public._renovacion_monto(p.id) END,
    -- Hoy lo visita otra persona: lo mandó supervisión.
    'encargo', CASE WHEN enc.a_id IS NOT NULL THEN jsonb_build_object('mio', p_cobrador IS NULL OR enc.a_id = p_cobrador, 'a', enc.a, 'de', enc.de) END) ORDER BY am.desde NULLS LAST, cl.nombre_completo), '[]'::jsonb)
  FROM h
  JOIN prestamos p ON p.empresa_id = h.emp
  LEFT JOIN clientes cl ON cl.id = p.cliente_id
  LEFT JOIN rutas ru ON ru.id = p.ruta_id
  LEFT JOIN enc ON enc.cliente_id = p.cliente_id
  LEFT JOIN LATERAL (
    SELECT sum(a.saldo_total) AS saldo, sum(a.saldo_mora) AS mora,
           sum(a.saldo_total) FILTER (WHERE a.fecha_vencimiento <= h.hoy) AS debe,
           count(*) FILTER (WHERE a.fecha_vencimiento < h.hoy) AS vencidas,
           min(a.fecha_vencimiento) FILTER (WHERE a.fecha_vencimiento < h.hoy) AS desde,
           (array_agg(jsonb_build_object('id', a.id, 'n', a.num_cuota, 'f', a.fecha_vencimiento, 's', a.saldo_total) ORDER BY a.num_cuota))[1] AS sig
      FROM amortizacion a WHERE a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND coalesce(a.saldo_total, 0) > 0
  ) am ON true
  LEFT JOIN LATERAL (
    SELECT sum(x.monto_recibido) AS total FROM pagos x
     WHERE x.prestamo_id = p.id AND NOT coalesce(x.anulado, false) AND x.created_at >= h.inicio AND x.fecha_pago >= h.hoy
  ) pg ON true
  LEFT JOIN LATERAL (
    -- La última promesa, mientras no se haya cobrado lo prometido.
    SELECT jsonb_build_object('fecha', u.fecha_prometida, 'monto', u.monto_prometido) AS j
      FROM (SELECT * FROM promesas_pago q WHERE q.prestamo_id = p.id AND q.status = 'Pendiente' ORDER BY q.created_at DESC LIMIT 1) u
     WHERE coalesce((SELECT sum(x.monto_recibido) FROM pagos x
                      WHERE x.prestamo_id = p.id AND NOT coalesce(x.anulado, false) AND x.created_at > u.created_at), 0) < u.monto_prometido
  ) pr ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object('resultado', g.resultado, 'hora', g.created_at) AS j FROM crm_gestiones g
     WHERE g.prestamo_id = p.id AND g.tipo_gestion = 'visita' AND g.created_at >= h.inicio ORDER BY g.created_at DESC LIMIT 1
  ) vi ON true
  WHERE (p_cobrador IS NULL OR p.cobrador_id = p_cobrador OR enc.a_id = p_cobrador) AND (p_prestamo IS NULL OR p.id = p_prestamo)
    AND (p.estado::text IN ('Activo', 'Al día', 'Vencido') OR (p.estado::text = 'Liquidado' AND pg.total > 0));
$function$;

/* Cómo va cada cliente que tocaba hoy. "falta" = nadie lo ha atendido ni hay nada decidido. */
CREATE OR REPLACE FUNCTION public._cierre_clientes(p_emp uuid, p_paradas jsonb)
 RETURNS TABLE(cliente uuid, estado text, cobrador uuid, debe numeric, cobrado numeric, lat double precision, lng double precision, encargo jsonb)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy),
  c AS (
    SELECT coalesce(x."clienteId", x.id) AS id, bool_or(coalesce(x."cobradoHoy", 0) > 0) AS pago, bool_or(x.visita IS NOT NULL) AS visita, sum(x.debe) AS debe, sum(x."cobradoHoy") AS cobrado,
           (array_agg(x."cobradorId" ORDER BY x.atraso DESC, x.id) FILTER (WHERE x."cobradorId" IS NOT NULL))[1] AS cob, max(x.lat) AS lat, max(x.lng) AS lng
      FROM jsonb_to_recordset(p_paradas) AS x(id uuid, "clienteId" uuid, "cobradorId" uuid, atraso int, debe numeric, "cobradoHoy" numeric, visita jsonb, lat double precision, lng double precision)
     GROUP BY 1)
  SELECT c.id, CASE WHEN c.pago THEN 'pago' WHEN c.visita THEN 'sinPago' WHEN e.id IS NULL THEN 'falta' WHEN e.a_id IS NULL THEN 'motivo' ELSE 'reasignado' END,
         -- Quien lo tenía que ver hoy: a quien se lo encargaron ayer o su cobrador.
         coalesce((SELECT y.a_id FROM encargos y WHERE y.empresa_id = p_emp AND y.cliente_id = c.id AND y.dia = h.hoy AND y.creado < h.hoy ORDER BY y.created_at DESC LIMIT 1), c.cob),
         c.debe, coalesce(c.cobrado, 0), c.lat, c.lng,
         CASE WHEN e.id IS NOT NULL THEN jsonb_build_object('aId', e.a_id, 'a', (SELECT nombre_completo FROM profiles WHERE id = e.a_id), 'dia', e.dia, 'motivo', e.motivo) END
    FROM c CROSS JOIN h LEFT JOIN encargos e ON e.empresa_id = p_emp AND e.cliente_id = c.id AND e.creado = h.hoy
$$;

CREATE OR REPLACE FUNCTION public.cierre_dia() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_inicio timestamptz := v_hoy::timestamp AT TIME ZONE 'America/Mexico_City';
  s jsonb := public.supervision_hoy();
BEGIN
  RETURN (
    WITH c AS MATERIALIZED (SELECT * FROM public._cierre_clientes(v_emp, s->'paradas')),
    mv AS MATERIALIZED (SELECT quien, hora, lat, lng FROM public._supervision_movs(v_emp, v_inicio, 'infinity') WHERE NOT anulado AND lat IS NOT NULL)
    SELECT jsonb_build_object(
      'dia', v_hoy, 'paradas', s->'paradas', 'cobrado', s->'cobrado', 'puedeReasignar', s->'puedeReasignar', 'puedeCerrar', public._alcance_total(),
      'equipo', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q->'id', 'nombre', q->'nombre', 'activo', q->'activo', 'caja', q->'caja', 'ultimo', q->'ultimo', 'punto', q->'punto', 'visitas', q->'visitas',
          'atendidos', q->'atendidos', 'cobrado', q->'cobrado',
          'cerro', (SELECT max(j.cerrada_at) FROM jornadas j WHERE j.cobrador_id = (q->>'id')::uuid AND j.cerrada_at >= v_inicio)) ORDER BY q->>'nombre'), '[]') FROM jsonb_array_elements(s->'equipo') q),
      'extras', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.cliente, 'estado', c.estado, 'cobradorId', c.cobrador, 'encargo', c.encargo, 'cerca', k.j,
          'hora', CASE WHEN c.estado = 'falta' THEN public._hora_pago(c.cliente) END)), '[]')
        FROM c LEFT JOIN LATERAL (
          -- Lo más cerca que registró algo quien lo tenía que ver.
          SELECT jsonb_build_object('metros', round(z.m), 'hora', z.hora) AS j
            FROM (SELECT mv.hora, public._metros(mv.lat, mv.lng, c.lat, c.lng) AS m FROM mv WHERE c.estado = 'falta' AND c.lat IS NOT NULL AND mv.quien = c.cobrador ORDER BY 2 LIMIT 1) z
           WHERE z.m <= 300) k ON true),
      'cierres', (SELECT coalesce(jsonb_agg(to_jsonb(d) - 'empresa_id' - 'id' || jsonb_build_object('quien', p.nombre_completo) ORDER BY d.dia DESC), '[]')
                    FROM cierres_dia d LEFT JOIN profiles p ON p.id = d.cerrado_por WHERE d.empresa_id = v_emp AND d.dia > v_hoy - 14 AND public._alcance_total())));
END $$;

/* Decide uno o varios clientes: [{cliente, a, manana, fijo, motivo}]. fijo = además pasa sus créditos a esa persona. */
CREATE OR REPLACE FUNCTION public.cierre_resolver(p_items jsonb) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_n integer := 0;
  v_ids uuid[];
  x record;
BEGIN
  IF NOT public.tiene_permiso('prestamos', 'reasignar') THEN RAISE EXCEPTION 'No tienes permiso para reasignar clientes' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Elige al menos un cliente'; END IF;
  FOR x IN
    SELECT i.*, c.estado, c.cobrador, (c.cliente IS NOT NULL AND EXISTS (SELECT 1 FROM clientes k WHERE k.id = i.cliente AND k.empresa_id = v_emp)) AS es_mio,
           EXISTS (SELECT 1 FROM profiles p WHERE p.id = i.a AND p.empresa_id = v_emp AND p.activo) AS persona_ok
      FROM (SELECT DISTINCT ON (y.cliente) y.* FROM jsonb_to_recordset(p_items) AS y(cliente uuid, a uuid, manana boolean, fijo boolean, motivo text) ORDER BY y.cliente) i
      LEFT JOIN public._cierre_clientes(v_emp, public.supervision_hoy()->'paradas') c ON c.cliente = i.cliente
  LOOP
    IF NOT x.es_mio THEN RAISE EXCEPTION 'Este cliente no toca hoy o no está a tu cargo' USING ERRCODE = '42501'; END IF;
    -- Lo atendieron mientras tanto: ya no hay nada que decidir.
    CONTINUE WHEN x.estado IN ('pago', 'sinPago');
    IF x.a IS NOT NULL AND NOT x.persona_ok THEN RAISE EXCEPTION 'Esa persona no existe, está inactiva o no pertenece a tu empresa' USING ERRCODE = '42501'; END IF;
    IF x.a IS NULL AND btrim(coalesce(x.motivo, '')) = '' THEN RAISE EXCEPTION 'Escribe por qué no se visita'; END IF;
    INSERT INTO encargos (empresa_id, cliente_id, creado, dia, de_id, a_id, motivo, usuario_id)
    VALUES (v_emp, x.cliente, v_hoy, v_hoy + CASE WHEN coalesce(x.manana, false) THEN 1 ELSE 0 END, x.cobrador, x.a, nullif(left(btrim(x.motivo), 200), ''), auth.uid())
    ON CONFLICT (empresa_id, cliente_id, creado) DO UPDATE SET dia = EXCLUDED.dia, a_id = EXCLUDED.a_id, motivo = EXCLUDED.motivo, usuario_id = EXCLUDED.usuario_id, created_at = now();
    v_n := v_n + 1;
    IF x.fijo AND x.a IS NOT NULL THEN
      WITH u AS (UPDATE prestamos p SET cobrador_id = x.a WHERE p.empresa_id = v_emp AND p.cliente_id = x.cliente AND p.estado::text IN ('Activo', 'Al día', 'Vencido')
                    AND p.cobrador_id IS DISTINCT FROM x.a AND public._prestamo_en_alcance(p.id) RETURNING p.id)
      SELECT array_agg(id) INTO v_ids FROM u;
      IF v_ids IS NOT NULL THEN
        INSERT INTO reasignaciones (empresa_id, de_id, a_id, sin_cobrador, motivo, prestamos, rutas, saldo, usuario_id)
        VALUES (v_emp, x.cobrador, x.a, x.cobrador IS NULL, 'Cierre del día', v_ids, '{}',
                (SELECT coalesce(sum(saldo_total), 0) FROM amortizacion WHERE prestamo_id = ANY (v_ids) AND status IS DISTINCT FROM 'Pagada'), auth.uid());
      END IF;
    END IF;
  END LOOP;
  -- Un solo aviso por persona, no uno por cliente.
  INSERT INTO notificaciones (empresa_id, user_id, titulo, mensaje, tipo, link)
  SELECT v_emp, y.a, CASE WHEN y.manana THEN 'Te encargaron visitas para mañana' ELSE 'Te encargaron visitas para hoy' END,
         CASE WHEN y.n = 1 THEN 'Visita a ' || y.uno ELSE format('Son %s clientes. Ya están en tu ruta.', y.n) END, 'info', '/mi-cobranza'
    FROM (SELECT i.a, coalesce(i.manana, false) AS manana, count(DISTINCT i.cliente) AS n, min(k.nombre_completo) AS uno
            FROM jsonb_to_recordset(p_items) AS i(cliente uuid, a uuid, manana boolean)
            JOIN encargos e ON e.empresa_id = v_emp AND e.cliente_id = i.cliente AND e.creado = v_hoy AND e.a_id = i.a AND e.created_at = now()
            JOIN clientes k ON k.id = i.cliente GROUP BY 1, 2) y;
  RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION public.cierre_deshacer(p_cliente uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._supervisor_empresa(); v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  IF NOT public.tiene_permiso('prestamos', 'reasignar') OR NOT (public._alcance_total() OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = p_cliente AND public._prestamo_en_alcance(p.id))) THEN
    RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM cierres_dia WHERE empresa_id = v_emp AND dia = v_hoy) THEN RAISE EXCEPTION 'El día ya está cerrado'; END IF;
  DELETE FROM encargos WHERE empresa_id = v_emp AND cliente_id = p_cliente AND creado = v_hoy;
END $$;

CREATE OR REPLACE FUNCTION public.cierre_cerrar() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  s jsonb;
  r record;
  d public.cierres_dia;
BEGIN
  IF NOT public._alcance_total() THEN RAISE EXCEPTION 'Solo quien ve toda la empresa puede cerrar el día' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cierre_' || v_emp::text));
  s := public.supervision_hoy();
  SELECT count(*) AS n, count(*) FILTER (WHERE estado = 'pago') AS pago, count(*) FILTER (WHERE estado = 'sinPago') AS visita, count(*) FILTER (WHERE estado = 'reasignado') AS reasignado,
         count(*) FILTER (WHERE estado = 'motivo') AS motivo, count(*) FILTER (WHERE estado = 'falta') AS falta, coalesce(sum(debe), 0) AS debe
    INTO r FROM public._cierre_clientes(v_emp, s->'paradas');
  IF r.n = 0 THEN RAISE EXCEPTION 'Hoy no hay clientes por cobrar'; END IF;
  IF r.falta > 0 THEN RAISE EXCEPTION '%', CASE WHEN r.falta = 1 THEN 'Queda 1 cliente sin atender' ELSE format('Quedan %s clientes sin atender', r.falta) END; END IF;
  INSERT INTO cierres_dia AS z (empresa_id, dia, clientes, pagaron, visitados, reasignados, con_motivo, cobrado, por_cobrar, cerrado_por)
  VALUES (v_emp, v_hoy, r.n, r.pago, r.visita, r.reasignado, r.motivo, (s->>'cobrado')::numeric, r.debe, (SELECT id FROM profiles WHERE id = auth.uid()))
  ON CONFLICT (empresa_id, dia) DO UPDATE SET clientes = EXCLUDED.clientes, pagaron = EXCLUDED.pagaron, visitados = EXCLUDED.visitados, reasignados = EXCLUDED.reasignados,
     con_motivo = EXCLUDED.con_motivo, cobrado = EXCLUDED.cobrado, por_cobrar = EXCLUDED.por_cobrar, cerrado_por = EXCLUDED.cerrado_por, cerrado_at = now()
  RETURNING * INTO d;
  -- Lo encargado para hoy que no se alcanzó amanece en la ruta de quien lo tiene.
  UPDATE encargos e SET dia = v_hoy + 1 WHERE e.empresa_id = v_emp AND e.creado = v_hoy AND e.dia = v_hoy AND e.a_id IS NOT NULL
     AND e.cliente_id IN (SELECT cliente FROM public._cierre_clientes(v_emp, s->'paradas') WHERE estado = 'reasignado');
  PERFORM public.notif_emit_admins(v_emp, 'Día cerrado', format('%s clientes: %s pagaron, %s no pagaron y %s se visitan después. Cobrado: %s', r.n, r.pago, r.visita, r.reasignado + r.motivo, public._integ_fmt(d.cobrado)), 'success', '/cierre');
  RETURN to_jsonb(d);
END $$;

/* Cada noche avisa a los administradores de las empresas que trabajaron hoy y no han cerrado. */
CREATE OR REPLACE FUNCTION public.cierre_avisar() RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_inicio timestamptz := v_hoy::timestamp AT TIME ZONE 'America/Mexico_City';
  v_antes text := current_setting('request.jwt.claims', true);
  e record; v_n integer; v_total integer := 0;
BEGIN
  FOR e IN
    SELECT x.id, (SELECT p.id FROM profiles p JOIN user_roles u ON u.user_id = p.id AND u.role = 'admin' WHERE p.empresa_id = x.id AND p.activo ORDER BY p.created_at, p.id LIMIT 1) AS admin
      FROM empresas x
     WHERE (EXISTS (SELECT 1 FROM pagos g WHERE g.empresa_id = x.id AND g.created_at >= v_inicio) OR EXISTS (SELECT 1 FROM crm_gestiones g WHERE g.empresa_id = x.id AND g.tipo_gestion = 'visita' AND g.created_at >= v_inicio))
       AND NOT EXISTS (SELECT 1 FROM cierres_dia d WHERE d.empresa_id = x.id AND d.dia = v_hoy)
  LOOP
    CONTINUE WHEN e.admin IS NULL;
    BEGIN
      -- Se cuenta con los ojos de un administrador de esa empresa.
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', e.admin, 'role', 'authenticated')::text, true);
      SELECT count(*) INTO v_n FROM public._cierre_clientes(e.id, public.supervision_hoy()->'paradas') WHERE estado = 'falta';
      IF v_n > 0 THEN
        PERFORM public.notif_emit_admins(e.id, CASE WHEN v_n = 1 THEN 'Queda 1 cliente sin atender' ELSE format('Quedan %s clientes sin atender', v_n) END, 'Decide quién los visita y cierra el día.', 'warning', '/cierre');
        v_total := v_total + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'cierre %: %', e.id, SQLERRM;
    END;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(v_antes, ''), true);
  RETURN v_total;
END $$;

/* ───────────── Volver a prestar ───────────── */

CREATE TABLE IF NOT EXISTS public.ofertas_prestamo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  prestamo_id uuid NOT NULL REFERENCES public.prestamos(id) ON DELETE CASCADE,
  grupo text NOT NULL CHECK (grupo IN ('terminaron', 'por_terminar', 'dejaron')),
  monto numeric NOT NULL CHECK (monto > 0),
  interes numeric NOT NULL,
  num_cuotas integer NOT NULL,
  frecuencia text NOT NULL,
  codigo text NOT NULL UNIQUE DEFAULT left(replace(gen_random_uuid()::text, '-', ''), 20),
  estado text NOT NULL DEFAULT 'enviada' CHECK (estado IN ('enviada', 'aceptada', 'rechazada', 'vencida', 'cancelada')),
  telefono text NOT NULL,
  vence date NOT NULL,
  enviada_at timestamptz NOT NULL DEFAULT now(),
  recordada_at timestamptz,
  vista_at timestamptz,
  respondida_at timestamptz,
  monto_aceptado numeric,
  solicitud_id uuid REFERENCES public.solicitudes_prestamo(id) ON DELETE SET NULL,
  creado_por uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ofertas_viva ON public.ofertas_prestamo (cliente_id) WHERE estado = 'enviada';
CREATE INDEX IF NOT EXISTS idx_ofertas_empresa ON public.ofertas_prestamo (empresa_id, enviada_at DESC);
CREATE INDEX IF NOT EXISTS idx_ofertas_prestamo ON public.ofertas_prestamo (prestamo_id);
CREATE INDEX IF NOT EXISTS idx_ofertas_solicitud ON public.ofertas_prestamo (solicitud_id);
ALTER TABLE public.ofertas_prestamo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ofertas_prestamo FROM public, anon, authenticated;
GRANT ALL ON public.ofertas_prestamo TO service_role;

CREATE OR REPLACE FUNCTION public._prestar_empresa() RETURNS uuid
 LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
BEGIN
  IF NOT (public.is_super_admin() OR coalesce(public.rol_actual()::text = 'admin', false)) THEN RAISE EXCEPTION 'Solo un administrador puede ofrecer préstamos' USING ERRCODE = '42501'; END IF;
  RETURN public._integ_empresa();
END $$;

/* A quién se le puede volver a prestar y hasta cuánto. El tope es el mismo de Riesgo (tope() en src/lib/riesgo.ts):
   lo más que ha pagado bien por semana, ±25% según sus últimas 6 cuotas y nunca más del 30% de lo que le queda libre. */
CREATE OR REPLACE FUNCTION public._prestar_clientes(p_emp uuid, p_cliente uuid DEFAULT NULL)
 RETURNS TABLE(cliente_id uuid, cliente text, telefono text, prestamo_id uuid, folio text, grupo text, ultimo numeric, tope numeric, interes numeric, cuotas integer, frecuencia text,
               semanas double precision, prob double precision, creditos bigint, puntuales bigint, debidas bigint, faltan bigint, debe numeric, termino date)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy, public._riesgo_empresa(p_emp) AS e),
  p AS MATERIALIZED (
    SELECT x.id, x.cliente_id, x.id_prestamo, coalesce(x.fecha_registro, (x.created_at AT TIME ZONE 'America/Mexico_City')::date) AS d, x.created_at, x.monto_solicitado AS monto, x.monto_total_pagar AS total,
           x.num_cuotas, x.frecuencia::text AS frecuencia, x.estado::text AS estado, x.monto_total_pagar / greatest(1, x.num_cuotas) / public._semanas_por_cuota(x.frecuencia::text) AS semanal, q.*,
           (q.n_debidas >= 3 AND q.n_puntuales >= 0.7 * q.n_debidas AND q.peor <= 30) AS bien
      FROM h JOIN prestamos x ON x.empresa_id = p_emp AND x.estado::text <> 'Cancelado' AND (p_cliente IS NULL OR x.cliente_id = p_cliente)
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada'), 0) AS saldo,
               coalesce(sum(a.saldo_total) FILTER (WHERE a.status IS DISTINCT FROM 'Pagada' AND a.fecha_vencimiento < h.hoy), 0) AS vencido,
               count(*) AS n, count(*) FILTER (WHERE a.status = 'Pagada') AS pagadas,
               count(*) FILTER (WHERE a.fecha_vencimiento < h.hoy) AS n_debidas,
               count(*) FILTER (WHERE a.fecha_vencimiento < h.hoy AND a.status = 'Pagada' AND coalesce(a.fecha_pagada, a.fecha_vencimiento) - a.fecha_vencimiento <= 3) AS n_puntuales,
               max(CASE WHEN a.status = 'Pagada' THEN coalesce(a.fecha_pagada, a.fecha_vencimiento) ELSE h.hoy END - a.fecha_vencimiento) AS peor,
               max(coalesce(a.fecha_pagada, a.fecha_vencimiento)) AS fin
          FROM amortizacion a WHERE a.prestamo_id = x.id) q
  ), c AS (
    SELECT p.cliente_id, count(*) AS creditos, sum(p.saldo) AS saldo, sum(p.vencido) AS vencido, count(*) FILTER (WHERE p.saldo > 0.009) AS abiertos,
           bool_and(p.pagadas >= 0.7 * p.n) FILTER (WHERE p.saldo > 0.009) AS casi, sum(p.n - p.pagadas) FILTER (WHERE p.saldo > 0.009) AS faltan, max(p.fin) AS fin,
           bool_or(p.estado IN ('Juridico', 'Reestructurado')) AS problema, (array_agg(p.id ORDER BY p.d DESC, p.created_at DESC))[1] AS ult
      FROM p GROUP BY 1
  ), y AS (
    SELECT c.*, k.nombre_completo, public._wa_tel(k.telefono, em.lada_pais) AS tel, u.id_prestamo, u.monto, u.total / u.monto - 1 AS interes, u.num_cuotas, u.frecuencia, u.num_cuotas * public._semanas_por_cuota(u.frecuencia) AS semanas,
           i.a, i.n, CASE WHEN c.abiertos > 0 THEN 'por_terminar' WHEN c.fin >= h.hoy - 60 THEN 'terminaron' ELSE 'dejaron' END AS grupo,
           (SELECT max((SELECT sum(z.semanal) FROM p z WHERE z.cliente_id = b.cliente_id AND z.bien AND z.d <= b.d AND (z.saldo > 0 OR z.fin >= b.d))) FROM p b WHERE b.cliente_id = c.cliente_id AND b.bien)
             * (1 + 0.25 * greatest(-1, least(1, ((i.ar + 2.1) / (i.nr + 3) - 0.7) / 0.3))) AS puede,
           CASE WHEN coalesce(k.ingresos, 0) > 0 THEN greatest(0, k.ingresos - coalesce(k.gastos_mensuales, 0)) / (30.4 / 7) * 0.3 END AS libre,
           public._riesgo_tasa(i.n, i.a, i.nr, i.ar) * (h.e->>'factor')::numeric AS lambda, (h.e->>'limite')::numeric AS limite
      FROM h CROSS JOIN c JOIN clientes k ON k.id = c.cliente_id AND k.empresa_id = p_emp AND k.estado::text <> 'Bloqueado' JOIN empresas em ON em.id = p_emp
      JOIN p u ON u.id = c.ult AND u.bien AND u.monto > 0
      CROSS JOIN LATERAL public._riesgo_historial(c.cliente_id, h.hoy) i
     WHERE NOT c.problema AND c.vencido <= 0.009 AND (c.abiertos = 0 OR c.casi)
       AND NOT EXISTS (SELECT 1 FROM solicitudes_prestamo s WHERE s.cliente_id = c.cliente_id AND s.status = 'Pendiente')
  )
  SELECT y.cliente_id, y.nombre_completo, y.tel, y.ult, y.id_prestamo, y.grupo, y.monto, t.tope, y.interes, y.num_cuotas, y.frecuencia, y.semanas, 1 - exp(-y.lambda * y.semanas),
         y.creditos, y.a, y.n, coalesce(y.faltan, 0), y.saldo, y.fin
    FROM y CROSS JOIN LATERAL (SELECT (floor(least(y.puede, y.libre) * y.semanas / (1 + y.interes) / 100) * 100)::numeric AS tope) t
   WHERE t.tope >= 100 AND 1 - exp(-y.lambda * y.semanas) <= y.limite
$$;

/* Textos con {nombre}, {empresa}, {monto}, {pagos} y {enlace}: los mismos se muestran en la vista previa. */
CREATE OR REPLACE FUNCTION public._oferta_texto(p_grupo text, p_recordatorio boolean DEFAULT false) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_recordatorio THEN E'Hola, {nombre}. Tu préstamo de hasta *{monto}* en {empresa} sigue disponible.\n\nSi lo quieres, elige aquí cuánto:\n{enlace}'
    ELSE 'Hola, {nombre}. ' || CASE p_grupo WHEN 'por_terminar' THEN 'Ya casi terminas tu crédito y has pagado muy bien.' WHEN 'dejaron' THEN 'Pagaste muy bien tu crédito y aquí sigues teniendo las puertas abiertas.' ELSE 'Terminaste tu crédito y pagaste muy bien.' END
      || E' En {empresa} ya puedes pedir hasta *{monto}*.\n\nSerían {pagos}.\n\nSi lo quieres, elige aquí cuánto:\n{enlace}' END || E'\n\nSujeto a aprobación.'
$$;

CREATE OR REPLACE FUNCTION public._oferta_pagos(p_monto numeric, p_interes numeric, p_cuotas integer, p_frecuencia text, p_simbolo text) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT format('%s %s de %s%s %s', p_cuotas, CASE WHEN p_cuotas = 1 THEN 'pago' ELSE 'pagos' END, p_simbolo, to_char(ceil(round(p_monto * (1 + p_interes) / greatest(1, p_cuotas), 2)), 'FM999,999,990'),
    CASE p_frecuencia WHEN 'diario' THEN 'por día' WHEN 'quincenal' THEN 'por quincena' WHEN 'mensual' THEN 'por mes' ELSE 'por semana' END)
$$;

/* Deja el mensaje en la cola del servidor, que lo manda con ritmo y reintenta. */
CREATE OR REPLACE FUNCTION public._oferta_encolar(p_oferta uuid, p_recordatorio boolean) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE o ofertas_prestamo; e empresas; v_nombre text; v_monto text; v_pagos text; v_enlace text; v_clave text;
BEGIN
  SELECT * INTO o FROM ofertas_prestamo WHERE id = p_oferta;
  SELECT * INTO e FROM empresas WHERE id = o.empresa_id;
  SELECT initcap(split_part(btrim(nombre_completo), ' ', 1)) INTO v_nombre FROM clientes WHERE id = o.cliente_id;
  v_monto := coalesce(e.moneda_simbolo, '$') || to_char(o.monto, 'FM999,999,990');
  v_pagos := public._oferta_pagos(o.monto, o.interes, o.num_cuotas, o.frecuencia, coalesce(e.moneda_simbolo, '$'));
  v_enlace := 'https://finamec.com/o/' || o.codigo;
  v_clave := 'oferta:' || o.id || CASE WHEN p_recordatorio THEN ':2' ELSE '' END;
  INSERT INTO whatsapp_cola AS q (empresa_id, telefono, tipo, mensaje, referencia_id, datos, clave, caduca_at, creado_por)
  VALUES (o.empresa_id, o.telefono, 'oferta',
          replace(replace(replace(replace(replace(public._oferta_texto(o.grupo, p_recordatorio), '{nombre}', v_nombre), '{empresa}', e.nombre), '{monto}', v_monto), '{pagos}', v_pagos), '{enlace}', v_enlace),
          o.prestamo_id, jsonb_build_object('plantilla', 'finamec_oferta', 'variables', jsonb_build_array(v_nombre, e.nombre, v_monto, v_pagos, v_enlace)), v_clave, now() + interval '24 hours', auth.uid())
  ON CONFLICT (empresa_id, clave) DO UPDATE SET estado = 'pendiente', intentos = 0, ultimo_error = NULL, proximo_intento = now(), caduca_at = EXCLUDED.caduca_at WHERE q.estado = 'error';
END $$;

CREATE OR REPLACE FUNCTION public.prestar_hoy() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._prestar_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  RETURN jsonb_build_object(
    'caja', (SELECT coalesce(sum(saldo_actual), 0) FROM cajas WHERE empresa_id = v_emp AND activo),
    'pedido', (SELECT coalesce(sum(monto_solicitado), 0) FROM solicitudes_prestamo WHERE empresa_id = v_emp AND status = 'Pendiente'),
    'perdida', (public._riesgo_empresa(v_emp)->>'perdida')::numeric,
    'whatsapp', EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = v_emp AND activo),
    'empresa', (SELECT nombre FROM empresas WHERE id = v_emp),
    'simbolo', (SELECT coalesce(moneda_simbolo, '$') FROM empresas WHERE id = v_emp),
    'textos', (SELECT jsonb_object_agg(g, public._oferta_texto(g)) FROM unnest(ARRAY['terminaron', 'por_terminar', 'dejaron']) g),
    'clientes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.cliente_id, 'cliente', c.cliente, 'telefono', c.telefono, 'prestamoId', c.prestamo_id, 'folio', c.folio, 'grupo', c.grupo, 'ultimo', c.ultimo, 'tope', c.tope,
        'interes', c.interes, 'cuotas', c.cuotas, 'frecuencia', c.frecuencia, 'prob', round(c.prob::numeric, 4), 'creditos', c.creditos, 'puntuales', c.puntuales, 'debidas', c.debidas, 'faltan', c.faltan, 'debe', c.debe, 'termino', c.termino)
        ORDER BY c.prob, c.tope DESC), '[]') FROM public._prestar_clientes(v_emp) c
        -- A quien ya se le ofreció se le deja descansar 30 días.
        WHERE NOT EXISTS (SELECT 1 FROM ofertas_prestamo o WHERE o.cliente_id = c.cliente_id AND o.estado <> 'cancelada' AND o.enviada_at > now() - interval '30 days')),
    'ofertas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'clienteId', o.cliente_id, 'cliente', k.nombre_completo, 'monto', o.monto, 'aceptado', o.monto_aceptado, 'estado', CASE WHEN o.estado = 'enviada' AND o.vence < v_hoy THEN 'vencida' ELSE o.estado END,
        'enviada', o.enviada_at, 'vista', o.vista_at, 'recordada', o.recordada_at, 'respondida', o.respondida_at, 'vence', o.vence, 'enlace', 'https://finamec.com/o/' || o.codigo,
        'solicitud', s.status, 'envio', q.estado, 'error', q.ultimo_error) ORDER BY o.enviada_at DESC), '[]')
      FROM (SELECT * FROM ofertas_prestamo WHERE empresa_id = v_emp AND enviada_at > now() - interval '60 days' ORDER BY enviada_at DESC LIMIT 300) o
      JOIN clientes k ON k.id = o.cliente_id LEFT JOIN solicitudes_prestamo s ON s.id = o.solicitud_id
      LEFT JOIN LATERAL (SELECT estado, ultimo_error FROM whatsapp_cola w WHERE w.empresa_id = v_emp AND w.clave IN ('oferta:' || o.id, 'oferta:' || o.id || ':2') ORDER BY w.created_at DESC LIMIT 1) q ON true));
END $$;

/* [{cliente, monto}]. El servidor vuelve a revisar a cada uno; devuelve cuántas ofertas salieron. */
CREATE OR REPLACE FUNCTION public.prestar_ofrecer(p_items jsonb) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_emp uuid := public._prestar_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  x record; v_id uuid; v_n integer := 0;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Elige al menos un cliente'; END IF;
  IF NOT EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = v_emp AND activo) THEN RAISE EXCEPTION 'Conecta el WhatsApp de tu empresa para mandar ofertas'; END IF;
  -- Dos toques seguidos no mandan dos mensajes.
  PERFORM pg_advisory_xact_lock(hashtext('ofertas_' || v_emp::text));
  UPDATE ofertas_prestamo SET estado = 'vencida' WHERE empresa_id = v_emp AND estado = 'enviada' AND vence < v_hoy;
  FOR x IN
    SELECT i.monto, c.* FROM (SELECT DISTINCT ON (y.cliente) y.* FROM jsonb_to_recordset(p_items) AS y(cliente uuid, monto numeric) ORDER BY y.cliente) i
      JOIN public._prestar_clientes(v_emp) c ON c.cliente_id = i.cliente
     WHERE c.telefono IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ofertas_prestamo o WHERE o.cliente_id = i.cliente AND o.estado <> 'cancelada' AND o.enviada_at > now() - interval '30 days')
  LOOP
    IF x.monto IS NULL OR x.monto < 100 OR x.monto > x.tope THEN RAISE EXCEPTION 'A % se le puede ofrecer hasta %', x.cliente, public._integ_fmt(x.tope); END IF;
    INSERT INTO ofertas_prestamo (empresa_id, cliente_id, prestamo_id, grupo, monto, interes, num_cuotas, frecuencia, telefono, vence, creado_por)
    VALUES (v_emp, x.cliente_id, x.prestamo_id, x.grupo, round(x.monto), x.interes, x.cuotas, x.frecuencia, x.telefono, v_hoy + 7, auth.uid()) RETURNING id INTO v_id;
    PERFORM public._oferta_encolar(v_id, false);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $$;

/* Vuelve a mandar una que no salió. */
CREATE OR REPLACE FUNCTION public.prestar_reintentar(p_oferta uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._prestar_empresa();
BEGIN
  PERFORM 1 FROM ofertas_prestamo WHERE id = p_oferta AND empresa_id = v_emp AND estado = 'enviada' AND vence >= (now() AT TIME ZONE 'America/Mexico_City')::date;
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta oferta ya no está vigente'; END IF;
  PERFORM public._oferta_encolar(p_oferta, (SELECT recordada_at IS NOT NULL FROM ofertas_prestamo WHERE id = p_oferta));
END $$;

CREATE OR REPLACE FUNCTION public.prestar_cancelar(p_oferta uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._prestar_empresa();
BEGIN
  UPDATE ofertas_prestamo SET estado = 'cancelada', respondida_at = now() WHERE id = p_oferta AND empresa_id = v_emp AND estado = 'enviada';
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta oferta ya no está vigente'; END IF;
  UPDATE whatsapp_cola SET estado = 'error', ultimo_error = 'Oferta cancelada' WHERE empresa_id = v_emp AND clave IN ('oferta:' || p_oferta, 'oferta:' || p_oferta || ':2') AND estado = 'pendiente';
END $$;

/* ¿El cliente todavía puede tomarla? No si ya debe, ya pidió o ya le prestaron. */
CREATE OR REPLACE FUNCTION public._oferta_vigente(o public.ofertas_prestamo) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT o.estado = 'enviada' AND o.vence >= (now() AT TIME ZONE 'America/Mexico_City')::date
     AND NOT EXISTS (SELECT 1 FROM solicitudes_prestamo s WHERE s.cliente_id = o.cliente_id AND s.status = 'Pendiente')
     AND NOT EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = o.cliente_id AND p.created_at > o.enviada_at AND p.estado::text <> 'Cancelado')
     AND NOT EXISTS (SELECT 1 FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id WHERE p.cliente_id = o.cliente_id AND p.estado::text <> 'Cancelado'
                       AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009 AND a.fecha_vencimiento < (now() AT TIME ZONE 'America/Mexico_City')::date)
$$;

/* Lo que ve el cliente al abrir su enlace. Sin sesión: solo su primer nombre y las condiciones. */
CREATE OR REPLACE FUNCTION public.oferta_publica(p_codigo text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE o ofertas_prestamo;
BEGIN
  UPDATE ofertas_prestamo SET vista_at = coalesce(vista_at, now()) WHERE codigo = lower(btrim(p_codigo)) RETURNING * INTO o;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('empresa', e.nombre, 'telefono', e.telefono, 'simbolo', coalesce(e.moneda_simbolo, '$'), 'nombre', initcap(split_part(btrim(k.nombre_completo), ' ', 1)), 'monto', o.monto, 'interes', o.interes,
           'cuotas', o.num_cuotas, 'frecuencia', o.frecuencia, 'vence', o.vence, 'aceptado', o.monto_aceptado,
           'estado', CASE WHEN o.estado IN ('aceptada', 'rechazada') THEN o.estado WHEN public._oferta_vigente(o) THEN 'enviada' ELSE 'vencida' END)
            FROM empresas e, clientes k WHERE e.id = o.empresa_id AND k.id = o.cliente_id);
END $$;

/* p_monto null = no le interesa. Aceptar solo deja la solicitud para que la empresa la apruebe: no mueve dinero. */
CREATE OR REPLACE FUNCTION public.oferta_responder(p_codigo text, p_monto numeric DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  o ofertas_prestamo; p prestamos; v_id uuid; v_debe numeric;
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  SELECT * INTO o FROM ofertas_prestamo WHERE codigo = lower(btrim(p_codigo)) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Tocar dos veces deja la misma respuesta.
  IF o.estado = 'enviada' AND p_monto IS NULL THEN
    UPDATE ofertas_prestamo SET estado = 'rechazada', respondida_at = now() WHERE id = o.id;
  ELSIF o.estado = 'enviada' THEN
    PERFORM pg_advisory_xact_lock(hashtext('renovar_' || o.cliente_id::text));
    IF public._oferta_vigente(o) THEN
      IF p_monto < least(100, o.monto) OR p_monto > o.monto THEN RAISE EXCEPTION 'Elige un monto de hasta %', public._integ_fmt(o.monto); END IF;
      SELECT * INTO p FROM prestamos WHERE id = o.prestamo_id;
      SELECT coalesce(sum(a.saldo_total), 0) INTO v_debe FROM prestamos q JOIN amortizacion a ON a.prestamo_id = q.id
       WHERE q.cliente_id = o.cliente_id AND q.estado::text <> 'Cancelado' AND a.status IS DISTINCT FROM 'Pagada';
      INSERT INTO solicitudes_prestamo (cliente_id, empresa_id, monto_solicitado, tasa_interes, num_cuotas, frecuencia, modalidad, fecha_primer_pago,
                                        gastos_legales, tipo_mora, valor_mora, ruta_id, caja_id, cobrador_id, solicitado_por, notas)
      VALUES (o.cliente_id, o.empresa_id, round(p_monto), p.tasa_interes, p.num_cuotas, p.frecuencia, p.modalidad,
              (v_hoy + CASE p.frecuencia::text WHEN 'diario' THEN interval '1 day' WHEN 'quincenal' THEN interval '15 days' WHEN 'mensual' THEN interval '1 month' ELSE interval '7 days' END)::date,
              0, p.tipo_mora, p.valor_mora, p.ruta_id,
              coalesce((SELECT id FROM cajas WHERE id = p.caja_id AND activo), (SELECT id FROM cajas WHERE empresa_id = o.empresa_id AND activo ORDER BY saldo_actual DESC, id LIMIT 1)),
              p.cobrador_id, o.creado_por,
              'Aceptó desde su enlace la oferta de hasta ' || public._integ_fmt(o.monto) || CASE WHEN v_debe > 0.009 THEN '. Aún debe ' || public._integ_fmt(v_debe) || ': descuéntalo o espera a que termine' ELSE '' END)
      RETURNING id INTO v_id;
      UPDATE ofertas_prestamo SET estado = 'aceptada', respondida_at = now(), monto_aceptado = round(p_monto), solicitud_id = v_id WHERE id = o.id;
    END IF;
  END IF;
  RETURN public.oferta_publica(p_codigo);
END $$;

/* Una vez al día (viaja en whatsapp-cron): recuerda una sola vez a los 3 días y cierra las que vencieron o ya no aplican. */
CREATE OR REPLACE FUNCTION public.ofertas_recordar() RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE o ofertas_prestamo; v_n integer := 0;
BEGIN
  UPDATE ofertas_prestamo SET estado = 'vencida' WHERE estado = 'enviada' AND vence < (now() AT TIME ZONE 'America/Mexico_City')::date;
  FOR o IN SELECT x.* FROM ofertas_prestamo x JOIN whatsapp_config w ON w.empresa_id = x.empresa_id AND w.activo
            WHERE x.estado = 'enviada' AND x.recordada_at IS NULL AND x.enviada_at <= now() - interval '2 days 20 hours' LIMIT 500 FOR UPDATE OF x SKIP LOCKED LOOP
    IF public._oferta_vigente(o) THEN
      PERFORM public._oferta_encolar(o.id, true);
      UPDATE ofertas_prestamo SET recordada_at = now() WHERE id = o.id;
      v_n := v_n + 1;
    ELSE
      UPDATE ofertas_prestamo SET estado = 'cancelada', respondida_at = now() WHERE id = o.id;
    END IF;
  END LOOP;
  RETURN v_n;
END $$;

/* ───────────── Permisos y tarea de la noche ───────────── */
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['cierre_dia()', 'cierre_resolver(jsonb)', 'cierre_deshacer(uuid)', 'cierre_cerrar()', 'prestar_hoy()', 'prestar_ofrecer(jsonb)', 'prestar_reintentar(uuid)', 'prestar_cancelar(uuid)',
                           '_mis_encargos(integer)', '_encargos_hoy()', 'ruta_hoy(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['oferta_publica(text)', 'oferta_responder(text,numeric)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public; GRANT EXECUTE ON FUNCTION public.%s TO anon, authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['_cierre_clientes(uuid,jsonb)', '_prestar_clientes(uuid,uuid)', '_prestar_empresa()', '_oferta_texto(text,boolean)', '_oferta_pagos(numeric,numeric,integer,text,text)', '_oferta_encolar(uuid,boolean)',
                           '_oferta_vigente(public.ofertas_prestamo)', 'ofertas_recordar()', 'cierre_avisar()', '_prestamo_en_alcance(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;

-- 7:30 pm de México, una vez al día.
DO $$ BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    EXECUTE $q$ SELECT cron.schedule('cierre-del-dia', '30 1 * * *', 'SELECT public.cierre_avisar()') $q$;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
