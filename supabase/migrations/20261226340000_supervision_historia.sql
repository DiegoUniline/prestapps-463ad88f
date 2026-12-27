-- Supervisión: quién tenía que pagar cada día y si abonó exacto, de más o de menos; historia completa del cliente.
-- Las promesas ya no se quedan en «Pendiente»: su situación sale de los pagos. Se puede aplicar más de una vez.

-- ── Situación real de una promesa ────────────────────────────────
CREATE OR REPLACE FUNCTION public._promesa_situacion(p public.promesas_pago) RETURNS text
 LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p.status IN ('Cancelada', 'Cumplida') THEN p.status
    WHEN x.a_tiempo >= p.monto_prometido - 1 THEN 'Cumplida'
    WHEN x.total >= p.monto_prometido - 1 THEN 'Pagada tarde'
    WHEN EXISTS (SELECT 1 FROM promesas_pago n WHERE n.prestamo_id = p.prestamo_id AND n.created_at > p.created_at
                    AND (n.created_at AT TIME ZONE 'America/Mexico_City')::date <= p.fecha_prometida) THEN 'Reprogramada'
    WHEN p.fecha_prometida < (now() AT TIME ZONE 'America/Mexico_City')::date THEN 'Vencida'
    ELSE 'Pendiente' END
    FROM (SELECT coalesce(sum(g.monto_recibido) FILTER (WHERE g.fecha_pago <= p.fecha_prometida), 0) AS a_tiempo, coalesce(sum(g.monto_recibido), 0) AS total
            FROM pagos g WHERE g.prestamo_id = p.prestamo_id AND g.created_at > p.created_at AND NOT coalesce(g.anulado, false)) x
$$;

CREATE OR REPLACE FUNCTION public.promesas_resumen() RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'public' SET jit TO 'off' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE v_emp uuid := public.get_user_empresa_id();
BEGIN
  IF v_emp IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('total', count(*), 'pendientes', count(*) FILTER (WHERE s = 'Pendiente'), 'vencidas', count(*) FILTER (WHERE s = 'Vencida'),
            'cumplidas', count(*) FILTER (WHERE s IN ('Cumplida', 'Pagada tarde')), 'monto', coalesce(sum(m) FILTER (WHERE s IN ('Pendiente', 'Vencida')), 0),
            'montoVencido', coalesce(sum(m) FILTER (WHERE s = 'Vencida'), 0))
            FROM (SELECT public._promesa_situacion(pp) AS s, coalesce(pp.monto_prometido, 0) AS m FROM promesas_pago pp WHERE pp.empresa_id = v_emp) x);
END $$;

CREATE OR REPLACE FUNCTION public.promesas_listado(p_situacion text DEFAULT NULL, p_limite integer DEFAULT 50, p_desde integer DEFAULT 0, p_prestamo uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path TO 'public' SET jit TO 'off' AS $$
  WITH x AS (
    SELECT pp.id, pp.prestamo_id, pp.fecha_prometida, pp.monto_prometido, pp.notas, pp.created_at, public._promesa_situacion(pp) AS s,
           c.nombre_completo AS cliente, c.id AS cliente_id, p.id_prestamo AS folio, u.nombre_completo AS cobrador
      FROM promesas_pago pp LEFT JOIN prestamos p ON p.id = pp.prestamo_id LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN profiles u ON u.id = p.cobrador_id
     WHERE pp.empresa_id = public.get_user_empresa_id() AND (p_prestamo IS NULL OR pp.prestamo_id = p_prestamo)
  ), f AS (SELECT * FROM x WHERE p_situacion IS NULL OR s = p_situacion OR (p_situacion = 'Cumplida' AND s = 'Pagada tarde')),
  -- Primero lo que hay que atender; lo ya resuelto, de lo más reciente a lo más viejo.
  o AS (SELECT *, s IN ('Pendiente', 'Vencida') AS abierta FROM f
         ORDER BY s IN ('Pendiente', 'Vencida') DESC, CASE WHEN s IN ('Pendiente', 'Vencida') THEN fecha_prometida END, fecha_prometida DESC, id
         LIMIT least(greatest(p_limite, 1), 500) OFFSET greatest(p_desde, 0))
  SELECT jsonb_build_object('total', (SELECT count(*) FROM f), 'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'prestamoId', prestamo_id, 'clienteId', cliente_id, 'cliente', cliente, 'folio', folio, 'cobrador', cobrador, 'fecha', fecha_prometida, 'monto', monto_prometido,
      'notas', notas, 'creada', created_at, 'situacion', s) ORDER BY abierta DESC, CASE WHEN abierta THEN fecha_prometida END, fecha_prometida DESC, id), '[]') FROM o))
$$;

-- Lo que ya leía «Pendiente» directo de la tabla usa la situación real.
DO $$
DECLARE r record; d text; n text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('dashboard_kpis', 'pp.status = ''Pendiente''', 'public._promesa_situacion(pp) IN (''Pendiente'', ''Vencida'')'),
      ('auditoria_listado', 'pp.fecha_prometida::text, pp.status', 'pp.fecha_prometida::text, public._promesa_situacion(pp)'),
      ('scoring_cliente', '(m.status = ''Incumplida'' OR (m.status = ''Pendiente'' AND m.fecha_prometida < v_hoy))', 'public._promesa_situacion(m) IN (''Vencida'', ''Pagada tarde'')')
    ) v(fn, viejo, nuevo) LOOP
    SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = r.fn AND p.pronamespace = 'public'::regnamespace;
    CONTINUE WHEN d IS NULL OR strpos(d, '_promesa_situacion') > 0;
    n := replace(d, r.viejo, r.nuevo);
    IF n = d THEN RAISE EXCEPTION 'No se pudo actualizar %', r.fn; END IF;
    EXECUTE n;
  END LOOP;
END $$;

-- ── ¿Abonó exacto, de más o de menos? ────────────────────────────
-- toca = la cuota que correspondía ese día. Un peso de diferencia es redondeo.
CREATE OR REPLACE FUNCTION public._abono_tipo(p_abono numeric, p_toca numeric, p_redonda numeric DEFAULT NULL) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN coalesce(p_abono, 0) <= 0 THEN 'nada' WHEN coalesce(p_toca, 0) < 1 THEN 'adelanto'
              WHEN abs(p_abono - p_toca) <= 1 OR (abs(p_redonda - p_toca) <= 10 AND abs(p_abono - p_redonda) <= 1) THEN 'exacto'
              WHEN p_abono > p_toca THEN 'mas' ELSE 'menos' END
$$;

/* Cómo iba un crédito al empezar un día: lo que debía hasta entonces, su cuota y desde cuándo.
   Lo pagado se cuenta hacia atrás desde el saldo de hoy, para incluir descuentos y cuotas que ya venían pagadas. */
CREATE OR REPLACE FUNCTION public._credito_al(p_prestamo uuid, p_dia date, OUT debia numeric, OUT toca numeric, OUT desde date, OUT vence date, OUT saldo numeric)
 LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH c AS (SELECT z.fecha_vencimiento AS f, coalesce(z.capital_interes, 0) AS monto, coalesce(z.saldo_capital, 0) + coalesce(z.saldo_interes, 0) AS resta,
                    sum(coalesce(z.capital_interes, 0)) OVER (ORDER BY z.fecha_vencimiento, z.num_cuota) AS acum
               FROM amortizacion z WHERE z.prestamo_id = p_prestamo),
  g AS (SELECT greatest((SELECT coalesce(sum(monto - resta), 0) FROM c)
                 - (SELECT coalesce(sum(coalesce(x.aplicado_capital, 0) + coalesce(x.aplicado_interes, 0)), 0) FROM pagos x WHERE x.prestamo_id = p_prestamo AND NOT coalesce(x.anulado, false) AND x.fecha_pago >= p_dia), 0) AS pagado,
               (SELECT min(f) FROM c WHERE f >= p_dia) AS prox),
  t AS (SELECT c.*, g.pagado, g.prox, greatest(least(c.monto, c.acum - g.pagado), 0) AS falta FROM c, g)
  SELECT coalesce(sum(falta) FILTER (WHERE f <= p_dia), 0),
         -- La cuota de este periodo: la que vence hoy o la siguiente; si ya no hay, la última.
         least(coalesce(sum(falta) FILTER (WHERE f <= coalesce(prox, f)), 0), coalesce((array_agg(monto ORDER BY f = prox DESC NULLS LAST, f DESC))[1], 0)),
         min(f) FILTER (WHERE falta > 1 AND f < p_dia), min(f) FILTER (WHERE falta > 1 AND f >= p_dia), coalesce(sum(falta), 0)
    FROM t
$$;

/* Quién tenía que pagar un día, quién abonó y cuánto. */
CREATE OR REPLACE FUNCTION public.supervision_clientes(p_dia date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_ini timestamptz := p_dia::timestamp AT TIME ZONE 'America/Mexico_City';
  v_fin timestamptz := (p_dia + 1)::timestamp AT TIME ZONE 'America/Mexico_City';
  v_todo boolean := public._alcance_total();
  v_rutas uuid[] := public._mis_rutas();
BEGIN
  IF p_dia IS NULL OR p_dia > v_hoy THEN RAISE EXCEPTION 'Elige un día que ya haya empezado'; END IF;
  RETURN (
    WITH b AS (
      SELECT p.id, p.id_prestamo, p.cliente_id, p.cobrador_id, p.ruta_id, p.frecuencia, p.cuota_redondeada, a.*, g.abono, g.recargo, g.quien, g.hora AS hora_pago, v.resultado, v.quien AS visito, v.hora AS hora_visita, q.pr
        FROM prestamos p
        LEFT JOIN LATERAL (SELECT sum(x.monto_recibido) AS abono, sum(x.aplicado_mora) AS recargo, max(x.created_at) AS hora, (array_agg(coalesce(x.cobrador_id, x.registrado_por) ORDER BY x.created_at DESC))[1] AS quien
                             FROM pagos x WHERE x.prestamo_id = p.id AND x.fecha_pago = p_dia AND NOT coalesce(x.anulado, false)) g ON true
        LEFT JOIN LATERAL (SELECT y.resultado, y.registrado_por AS quien, y.created_at AS hora FROM crm_gestiones y
                            WHERE y.prestamo_id = p.id AND y.tipo_gestion = 'visita' AND y.created_at >= v_ini AND y.created_at < v_fin ORDER BY y.created_at DESC LIMIT 1) v ON true
        LEFT JOIN LATERAL (
          -- La promesa que estaba viva al empezar el día (o que se hizo ese día).
          SELECT m AS pr FROM promesas_pago m WHERE m.prestamo_id = p.id AND m.status IS DISTINCT FROM 'Cancelada' AND m.created_at < v_fin
             AND coalesce((SELECT sum(x.monto_recibido) FROM pagos x WHERE x.prestamo_id = p.id AND NOT coalesce(x.anulado, false) AND x.created_at > m.created_at AND x.fecha_pago < p_dia), 0) < m.monto_prometido
           ORDER BY m.created_at DESC LIMIT 1) q ON true
        CROSS JOIN LATERAL public._credito_al(p.id, p_dia) a
       WHERE p.empresa_id = v_emp AND coalesce(p.fecha_registro, (p.created_at AT TIME ZONE 'America/Mexico_City')::date) <= p_dia
         AND (p.estado::text IN ('Activo', 'Al día', 'Vencido', 'Liquidado') OR g.abono > 0)
         AND (v_todo OR p.ruta_id = ANY (v_rutas) OR p.cobrador_id = auth.uid())
    ), t AS (
      SELECT b.*, (b.pr).fecha_prometida AS promete, public._abono_tipo(b.abono - coalesce(b.recargo, 0), b.toca, b.cuota_redondeada) AS tipo FROM b
       WHERE b.abono > 0 OR b.resultado IS NOT NULL OR CASE WHEN (b.pr).id IS NOT NULL AND (b.pr).created_at < v_ini THEN (b.pr).fecha_prometida <= p_dia ELSE b.debia > 1 END
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'folio', t.id_prestamo, 'clienteId', t.cliente_id, 'cliente', coalesce(c.nombre_completo, '—'), 'telefono', nullif(c.telefono, ''), 'ruta', r.nombre, 'cobradorId', t.cobrador_id, 'frecuencia', t.frecuencia,
      'debia', t.debia, 'toca', t.toca, 'atraso', coalesce(p_dia - t.desde, 0), 'vence', t.vence, 'saldo', t.saldo, 'mora', coalesce(z.mora, 0), 'abono', coalesce(t.abono, 0), 'recargo', coalesce(t.recargo, 0), 'tipo', t.tipo,
      'queda', greatest(t.debia - coalesce(t.abono, 0) + coalesce(t.recargo, 0), 0), 'hora', coalesce(t.hora_pago, t.hora_visita), 'quien', coalesce(t.quien, t.visito), 'visita', t.resultado,
      'promesa', CASE WHEN (t.pr).id IS NOT NULL THEN jsonb_build_object('fecha', t.promete, 'monto', (t.pr).monto_prometido, 'situacion', public._promesa_situacion(t.pr)) END,
      'tira', u.j, 'ultimo', l.j) ORDER BY t.desde NULLS LAST, c.nombre_completo), '[]')
      FROM t LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN rutas r ON r.id = t.ruta_id
      LEFT JOIN LATERAL (SELECT sum(a.saldo_mora) AS mora FROM amortizacion a WHERE a.prestamo_id = t.id AND a.status IS DISTINCT FROM 'Pagada') z ON true
      -- Sus últimas diez cuotas: t a tiempo, d tarde, p parcial, n no pagó.
      LEFT JOIN LATERAL (SELECT string_agg(k.e, '' ORDER BY k.f, k.num_cuota) AS j FROM (
          SELECT a.fecha_vencimiento AS f, a.num_cuota, public._cuota_letra(a) AS e FROM amortizacion a
           WHERE a.prestamo_id = t.id AND a.fecha_vencimiento <= p_dia ORDER BY a.fecha_vencimiento DESC, a.num_cuota DESC LIMIT 10) k) u ON true
      LEFT JOIN LATERAL (SELECT jsonb_build_object('fecha', x.fecha_pago, 'monto', sum(x.monto_recibido)) AS j FROM pagos x
          WHERE x.prestamo_id = t.id AND x.fecha_pago < p_dia AND NOT coalesce(x.anulado, false) GROUP BY x.fecha_pago ORDER BY x.fecha_pago DESC LIMIT 1) l ON true);
END $$;

CREATE OR REPLACE FUNCTION public._cuota_letra(a public.amortizacion) RETURNS text
 LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN a.status = 'Pagada' THEN CASE WHEN a.fecha_pagada > a.fecha_vencimiento THEN 'd' ELSE 't' END
              WHEN a.fecha_vencimiento >= (now() AT TIME ZONE 'America/Mexico_City')::date THEN 'f'
              WHEN coalesce(a.capital_pagado, 0) + coalesce(a.interes_pagado, 0) > 1 THEN 'p' ELSE 'n' END
$$;

/* Todo lo que ha pasado con un cliente: créditos, cuotas, abonos, promesas y visitas. */
CREATE OR REPLACE FUNCTION public.supervision_historia(p_cliente uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET jit TO 'off' AS $$
DECLARE
  v_emp uuid := public._supervisor_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_ids uuid[];
BEGIN
  SELECT array_agg(p.id) INTO v_ids FROM prestamos p WHERE p.cliente_id = p_cliente AND p.empresa_id = v_emp AND public._prestamo_en_alcance(p.id);
  IF v_ids IS NULL THEN RAISE EXCEPTION 'Este cliente no existe o no está en tus rutas' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH cu AS (
      SELECT a.*, p.id_prestamo AS folio, public._cuota_letra(a) AS letra, p.estado::text IN ('Cancelado', 'Reestructurado') AS cerrada
        FROM amortizacion a JOIN prestamos p ON p.id = a.prestamo_id WHERE a.prestamo_id = ANY (v_ids)
    ), ab AS (
      SELECT d.*, a.debia, a.toca, public._abono_tipo(d.monto - d.recargo, a.toca, p.cuota_redondeada) AS tipo, greatest(a.debia - d.monto + d.recargo, 0) AS queda, p.id_prestamo AS folio
        FROM (SELECT x.prestamo_id, x.fecha_pago, max(x.created_at) AS hora, sum(x.monto_recibido) AS monto, sum(coalesce(x.aplicado_mora, 0)) AS recargo, string_agg(DISTINCT coalesce(x.metodo_pago, 'Efectivo'), ', ') AS metodo,
                     (array_agg(coalesce(x.cobrador_id, x.registrado_por) ORDER BY x.created_at DESC))[1] AS quien
                FROM pagos x WHERE x.prestamo_id = ANY (v_ids) AND NOT coalesce(x.anulado, false) GROUP BY 1, 2) d
        JOIN prestamos p ON p.id = d.prestamo_id CROSS JOIN LATERAL public._credito_al(d.prestamo_id, d.fecha_pago) a
    ), pm AS (
      SELECT m.*, p.id_prestamo AS folio, public._promesa_situacion(m) AS s FROM promesas_pago m JOIN prestamos p ON p.id = m.prestamo_id WHERE m.prestamo_id = ANY (v_ids)
    ), ev AS (
      SELECT fecha_pago AS dia, hora, 'abono' AS tipo, folio, quien, jsonb_build_object('monto', monto, 'recargo', recargo, 'toca', toca, 'resultado', tipo, 'queda', queda, 'metodo', metodo) AS d FROM ab
      UNION ALL SELECT x.fecha_pago, x.created_at, 'anulado', p.id_prestamo, x.anulado_por, jsonb_build_object('monto', x.monto_recibido, 'motivo', x.motivo_anulacion) FROM pagos x JOIN prestamos p ON p.id = x.prestamo_id WHERE x.prestamo_id = ANY (v_ids) AND x.anulado
      UNION ALL SELECT fecha_vencimiento, NULL, 'cuota', folio, NULL, jsonb_build_object('cuota', num_cuota, 'monto', capital_interes, 'letra', letra, 'pagada', fecha_pagada, 'dias', coalesce(CASE WHEN status = 'Pagada' THEN fecha_pagada END, v_hoy) - fecha_vencimiento)
        FROM cu WHERE letra IN ('d', 'p', 'n') AND NOT cerrada
      UNION ALL SELECT (created_at AT TIME ZONE 'America/Mexico_City')::date, created_at, 'promesa', folio, registrado_por, jsonb_build_object('monto', monto_prometido, 'fecha', fecha_prometida, 'situacion', s, 'notas', notas) FROM pm
      UNION ALL SELECT (g.created_at AT TIME ZONE 'America/Mexico_City')::date, g.created_at, 'gestion', p.id_prestamo, g.registrado_por, jsonb_build_object('gestion', g.tipo_gestion, 'resultado', g.resultado, 'notas', g.notas)
        FROM crm_gestiones g JOIN prestamos p ON p.id = g.prestamo_id WHERE g.prestamo_id = ANY (v_ids)
      UNION ALL SELECT coalesce(p.fecha_registro, (p.created_at AT TIME ZONE 'America/Mexico_City')::date), NULL, 'credito', p.id_prestamo, p.generado_por, jsonb_build_object('monto', p.monto_solicitado, 'cuotas', p.num_cuotas, 'frecuencia', p.frecuencia)
        FROM prestamos p WHERE p.id = ANY (v_ids)
    )
    SELECT jsonb_build_object(
      'cliente', (SELECT jsonb_build_object('id', c.id, 'nombre', c.nombre_completo, 'telefono', nullif(c.telefono, ''), 'direccion', nullif(c.direccion, '')) FROM clientes c WHERE c.id = p_cliente),
      'cuotas', (SELECT jsonb_build_object('t', count(*) FILTER (WHERE letra = 't'), 'd', count(*) FILTER (WHERE letra = 'd'), 'p', count(*) FILTER (WHERE letra = 'p'), 'n', count(*) FILTER (WHERE letra = 'n'),
                   'peor', coalesce(max(coalesce(CASE WHEN status = 'Pagada' THEN fecha_pagada END, v_hoy) - fecha_vencimiento) FILTER (WHERE letra IN ('d', 'p', 'n')), 0)) FROM cu WHERE NOT cerrada),
      'abonos', (SELECT jsonb_build_object('exacto', count(*) FILTER (WHERE tipo = 'exacto'), 'mas', count(*) FILTER (WHERE tipo = 'mas'), 'menos', count(*) FILTER (WHERE tipo = 'menos'), 'adelanto', count(*) FILTER (WHERE tipo = 'adelanto'), 'total', coalesce(sum(monto), 0)) FROM ab),
      'promesas', (SELECT jsonb_build_object('total', count(*), 'cumplidas', count(*) FILTER (WHERE s = 'Cumplida'), 'tarde', count(*) FILTER (WHERE s = 'Pagada tarde'), 'rotas', count(*) FILTER (WHERE s = 'Vencida'), 'pendientes', count(*) FILTER (WHERE s = 'Pendiente')) FROM pm),
      'visitas', (SELECT count(*) FROM ev WHERE tipo = 'gestion' AND d->>'gestion' = 'visita'),
      'creditos', (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'folio', p.id_prestamo, 'estado', p.estado, 'monto', p.monto_solicitado, 'frecuencia', p.frecuencia, 'fecha', coalesce(p.fecha_registro, (p.created_at AT TIME ZONE 'America/Mexico_City')::date),
                     'cobrador', u.nombre_completo, 'saldo', q.saldo, 'debe', q.debe, 'recargos', q.mora, 'cuotas', q.j) ORDER BY p.estado::text IN ('Activo', 'Al día', 'Vencido') DESC, p.created_at DESC)
                     FROM prestamos p LEFT JOIN profiles u ON u.id = p.cobrador_id
                     LEFT JOIN LATERAL (SELECT coalesce(sum(cu.saldo_total), 0) AS saldo, coalesce(sum(cu.saldo_total) FILTER (WHERE cu.fecha_vencimiento <= v_hoy), 0) AS debe, coalesce(sum(cu.saldo_mora), 0) AS mora,
                                 jsonb_agg(jsonb_build_object('n', cu.num_cuota, 'vence', cu.fecha_vencimiento, 'monto', cu.capital_interes, 'letra', cu.letra, 'pagada', cu.fecha_pagada, 'saldo', cu.saldo_total) ORDER BY cu.num_cuota) AS j
                                 FROM cu WHERE cu.prestamo_id = p.id) q ON true WHERE p.id = ANY (v_ids)),
      'eventos', (SELECT coalesce(jsonb_agg(jsonb_build_object('dia', e.dia, 'hora', e.hora, 'tipo', e.tipo, 'folio', e.folio, 'quien', u.nombre_completo) || jsonb_build_object('d', e.d) ORDER BY e.dia DESC, e.hora DESC NULLS LAST), '[]')
                    FROM (SELECT * FROM ev ORDER BY dia DESC, hora DESC NULLS LAST LIMIT 400) e LEFT JOIN profiles u ON u.id = e.quien)));
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['_promesa_situacion(promesas_pago)', 'promesas_resumen()', 'promesas_listado(text,integer,integer,uuid)', 'supervision_clientes(date)', 'supervision_historia(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['_abono_tipo(numeric,numeric,numeric)', '_credito_al(uuid,date)', '_cuota_letra(amortizacion)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
