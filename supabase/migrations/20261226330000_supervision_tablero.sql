-- Supervisión: clientes del día para el mapa y las listas, recuperado de atrasos y cobro de los últimos 14 días.
-- Se puede aplicar más de una vez.
CREATE OR REPLACE FUNCTION public.supervision_hoy()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET jit TO 'off'
AS $function$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_inicio timestamptz := (now() AT TIME ZONE 'America/Mexico_City')::date::timestamp AT TIME ZONE 'America/Mexico_City';
  v_todo boolean := public._alcance_total();
  v_rutas uuid[] := public._mis_rutas();
BEGIN
  RETURN (
  WITH r AS (
    SELECT x.*, (x.promesa->>'fecha')::date AS promete,
           -- Le toca hoy: ya se atendió, prometió para hoy o antes, o debe y no tiene promesa.
           (x."cobradoHoy" > 0 OR x.visita IS NOT NULL OR coalesce((x.promesa->>'fecha')::date <= v_hoy, x.debe > 0)) AS toca
      FROM jsonb_to_recordset(public.ruta_hoy()) AS x(folio text, cliente text, telefono text, direccion text, lat double precision, lng double precision, ruta text, atraso int, id uuid, "clienteId" uuid, "rutaId" uuid, "cobradorId" uuid, debe numeric, vencidas int, saldo numeric, promesa jsonb, visita jsonb, "cobradoHoy" numeric)
     WHERE v_todo OR x."rutaId" = ANY (v_rutas) OR x."cobradorId" = auth.uid()
  ), cartera AS (
    SELECT "cobradorId" AS cid, count(*) FILTER (WHERE saldo > 0) AS prestamos, sum(saldo) AS saldo, sum(debe) FILTER (WHERE toca) AS debe,
           count(DISTINCT coalesce("clienteId", id)) FILTER (WHERE toca) AS visitas, count(DISTINCT coalesce("clienteId", id)) FILTER (WHERE "cobradoHoy" > 0 OR visita IS NOT NULL) AS atendidos,
           count(*) FILTER (WHERE promete = v_hoy) AS promesas, coalesce(sum((promesa->>'monto')::numeric) FILTER (WHERE promete = v_hoy), 0) AS prometido,
           count(*) FILTER (WHERE promete < v_hoy) AS incumplidas
      FROM r GROUP BY 1
  ), movs AS MATERIALIZED (SELECT * FROM public._supervision_movs(v_emp, v_inicio, 'infinity') WHERE NOT anulado
  ), hechos AS (
    SELECT quien AS cid, coalesce(sum(monto) FILTER (WHERE dia >= v_hoy), 0) AS cobrado, coalesce(sum(monto) FILTER (WHERE dia >= v_hoy AND metodo = 'Efectivo'), 0) AS efectivo,
           count(*) FILTER (WHERE tipo = 'pago') AS cobros, count(*) FILTER (WHERE tipo = 'visita') AS sin_pago, max(hora) AS ultimo,
           (array_agg(jsonb_build_object('lat', lat, 'lng', lng, 'hora', hora) ORDER BY hora DESC) FILTER (WHERE lat IS NOT NULL))[1] AS punto
      FROM movs WHERE quien IS NOT NULL GROUP BY 1
  ), recuperado AS (
    -- De lo cobrado hoy, lo que cubrió cuotas de días anteriores (los pagos se aplican de la más vieja a la más nueva) y su mora.
    SELECT r.id, least(h.ci, greatest(a.tocaba - (a.pagado - h.ci), 0)) + h.mora AS m
      FROM r
      CROSS JOIN LATERAL (SELECT coalesce(sum(x.aplicado_capital + x.aplicado_interes), 0) AS ci, coalesce(sum(x.aplicado_mora), 0) AS mora FROM pagos x
                           WHERE x.prestamo_id = r.id AND NOT coalesce(x.anulado, false) AND x.created_at >= v_inicio AND x.fecha_pago >= v_hoy) h
      CROSS JOIN LATERAL (SELECT coalesce(sum(c.capital_interes) FILTER (WHERE c.fecha_vencimiento < v_hoy), 0) AS tocaba,
                                 coalesce(sum(c.capital_interes - c.saldo_capital - c.saldo_interes), 0) AS pagado FROM amortizacion c WHERE c.prestamo_id = r.id) a
     WHERE r."cobradoHoy" > 0
  ), gente AS (
    -- Quien tiene cartera o movimiento hoy; además, todos los cobradores activos si se ve la empresa completa.
    SELECT cid FROM cartera WHERE cid IS NOT NULL UNION SELECT cid FROM hechos
    UNION SELECT p.id FROM profiles p JOIN user_roles u ON u.user_id = p.id AND u.role = 'cobrador' WHERE v_todo AND p.empresa_id = v_emp AND p.activo
  ), eq AS (
    SELECT p.id, p.nombre_completo AS nombre, p.activo, p.tope_efectivo, p.meta_diaria, coalesce(p.efectivo_en_mano, 0) AS mano, c.*, h.*, j.estado, j.abierta_at, j.cerrada_at, d.pendientes
      FROM gente g JOIN profiles p ON p.id = g.cid AND p.empresa_id = v_emp
      LEFT JOIN cartera c ON c.cid = g.cid LEFT JOIN hechos h ON h.cid = g.cid
      LEFT JOIN LATERAL (SELECT * FROM jornadas x WHERE x.cobrador_id = p.id AND x.empresa_id = v_emp AND (x.estado <> 'recibida' OR x.cerrada_at >= v_inicio)
                          ORDER BY (x.estado = 'abierta') DESC, x.abierta_at DESC LIMIT 1) j ON true
      LEFT JOIN LATERAL (SELECT sum(x.pendientes)::int AS pendientes FROM dispositivos x WHERE x.usuario_id = p.id AND x.visto_at > now() - interval '7 days') d ON true
  )
  SELECT jsonb_build_object(
    'equipo', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'activo', e.activo, 'prestamos', coalesce(e.prestamos, 0), 'saldo', coalesce(e.saldo, 0),
        'debe', coalesce(e.debe, 0), 'visitas', coalesce(e.visitas, 0), 'atendidos', coalesce(e.atendidos, 0), 'promesas', coalesce(e.promesas, 0),
        'prometido', coalesce(e.prometido, 0), 'incumplidas', coalesce(e.incumplidas, 0), 'cobrado', coalesce(e.cobrado, 0), 'efectivo', coalesce(e.efectivo, 0),
        'cobros', coalesce(e.cobros, 0), 'sinPago', coalesce(e.sin_pago, 0), 'ultimo', e.ultimo, 'punto', e.punto, 'enMano', e.mano, 'tope', e.tope_efectivo,
        'meta', e.meta_diaria, 'caja', e.estado, 'sinSubir', coalesce(e.pendientes, 0)) ORDER BY coalesce(e.visitas, 0) DESC, e.nombre) FROM eq e), '[]'::jsonb),
    'sinAsignar', (SELECT jsonb_build_object('prestamos', prestamos, 'saldo', saldo, 'debe', coalesce(debe, 0), 'visitas', visitas, 'atendidos', atendidos, 'promesas', promesas)
                     FROM cartera WHERE cid IS NULL AND prestamos > 0),
    'cobrado', (SELECT coalesce(sum(monto) FILTER (WHERE dia >= v_hoy), 0) FROM movs),
    'recuperado', (SELECT coalesce(sum(m), 0) FROM recuperado),
    'paradas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'clienteId', r."clienteId", 'cliente', r.cliente, 'telefono', r.telefono, 'direccion', r.direccion, 'ruta', r.ruta,
        'cobradorId', r."cobradorId", 'lat', coalesce(r.lat, u.lat), 'lng', coalesce(r.lng, u.lng), 'aprox', r.lat IS NULL AND u.lat IS NOT NULL, 'debe', r.debe, 'vencidas', r.vencidas,
        'atraso', r.atraso, 'saldo', r.saldo, 'promesa', r.promesa, 'visita', r.visita, 'cobradoHoy', r."cobradoHoy", 'recuperado', coalesce(k.m, 0))
        ORDER BY r.atraso DESC, r.cliente), '[]'::jsonb)
      FROM r LEFT JOIN recuperado k ON k.id = r.id
      -- Sin domicilio ubicado: donde pagó la última vez.
      LEFT JOIN LATERAL (SELECT g.gps_lat AS lat, g.gps_lng AS lng FROM prestamos q JOIN pagos g ON g.prestamo_id = q.id
                          WHERE r.lat IS NULL AND q.cliente_id = r."clienteId" AND nullif(g.gps_lat, 0) IS NOT NULL AND NOT coalesce(g.anulado, false)
                          ORDER BY g.created_at DESC LIMIT 1) u ON true
     WHERE r.toca),
    'serie', (SELECT coalesce(jsonb_agg(jsonb_build_object('dia', s.dia, 'quien', s.quien, 'monto', s.monto)), '[]'::jsonb) FROM (
        SELECT x.fecha_pago AS dia, coalesce(x.cobrador_id, x.registrado_por) AS quien, sum(x.monto_recibido) AS monto
          FROM pagos x JOIN prestamos p ON p.id = x.prestamo_id
         WHERE x.empresa_id = v_emp AND x.fecha_pago BETWEEN v_hoy - 13 AND v_hoy AND NOT coalesce(x.anulado, false)
           AND (v_todo OR p.ruta_id = ANY (v_rutas) OR p.cobrador_id = auth.uid())
         GROUP BY 1, 2) s),
    'puedeReasignar', public.tiene_permiso('prestamos', 'reasignar'),
    'puedeLimites', public.is_super_admin() OR public.has_role(auth.uid(), 'admin')));
END $function$;
NOTIFY pgrst, 'reload schema';
