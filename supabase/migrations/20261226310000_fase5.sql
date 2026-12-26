-- Fase 5: recibo que el cliente puede comprobar, mejor hora para cobrar y renovación en la puerta.

-- ── Recibo verificable ──
-- 48 bits al azar: no se puede adivinar ni recorrer.
ALTER TABLE public.pagos ADD COLUMN IF NOT EXISTS codigo text NOT NULL DEFAULT upper(left(replace(gen_random_uuid()::text, '-', ''), 12));
CREATE UNIQUE INDEX IF NOT EXISTS pagos_codigo_key ON public.pagos (codigo);

CREATE OR REPLACE FUNCTION public._recibo_datos(p_pago_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'codigo', pg.codigo, 'empresa', e.nombre, 'empresa_telefono', e.telefono, 'empresa_direccion', e.direccion, 'simbolo', e.moneda_simbolo,
    'cliente', c.nombre_completo, 'dni', c.dni, 'telefono', c.telefono,
    'folio', coalesce(nullif(p.id_prestamo, ''), 'PRE-' || left(p.id::text, 8)),
    'fecha', to_char(pg.fecha_pago, 'DD/MM/YYYY'), 'metodo', coalesce(pg.metodo_pago, 'Efectivo'),
    'monto', pg.monto_recibido, 'mora', coalesce(pg.aplicado_mora, 0),
    'interes', coalesce(pg.aplicado_interes, 0), 'capital', coalesce(pg.aplicado_capital, 0),
    'descuento', (SELECT coalesce(sum(coalesce((d->>'mora')::numeric, 0) + coalesce((d->>'interes')::numeric, 0)), 0)
                    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(pg.descuentos) = 'array' THEN pg.descuentos ELSE '[]'::jsonb END) d),
    'cuotas_pagadas', a.pagadas, 'num_cuotas', p.num_cuotas, 'saldo', a.saldo,
    'proxima_fecha', to_char(prox.fecha_vencimiento, 'DD/MM/YYYY'), 'proxima_monto', prox.saldo_total,
    'cobrador', (SELECT nombre_completo FROM profiles WHERE id = pg.cobrador_id))
  FROM pagos pg
  JOIN prestamos p ON p.id = pg.prestamo_id
  JOIN clientes c ON c.id = p.cliente_id
  JOIN empresas e ON e.id = pg.empresa_id
  CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE status = 'Pagada') AS pagadas,
                             coalesce(sum(saldo_total) FILTER (WHERE status IS DISTINCT FROM 'Pagada'), 0) AS saldo
                        FROM amortizacion WHERE prestamo_id = p.id) a
  LEFT JOIN LATERAL (SELECT fecha_vencimiento, saldo_total FROM amortizacion
                      WHERE prestamo_id = p.id AND status IS DISTINCT FROM 'Pagada' AND saldo_total > 0.009
                      ORDER BY num_cuota LIMIT 1) prox ON true
  WHERE pg.id = p_pago_id
$function$;

-- Página pública: solo confirma el pago, con el nombre recortado. Acepta el código del recibo o la referencia del ticket impreso.
CREATE OR REPLACE FUNCTION public.recibo_publico(p_codigo text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v text := upper(regexp_replace(coalesce(p_codigo, ''), '[^0-9a-zA-Z]', '', 'g'));
  v_uuid uuid;
  v_ids uuid[];
BEGIN
  IF v ~ '^[0-9A-F]{12}$' THEN
    SELECT array_agg(y.id) INTO v_ids FROM pagos x JOIN pagos y ON y.id = x.id OR y.grupo_id = x.grupo_id WHERE x.codigo = v;
  ELSIF v ~ '^[0-9A-F]{32}$' THEN
    v_uuid := v::uuid;
    SELECT array_agg(p.id) INTO v_ids FROM pagos p
     WHERE p.id = v_uuid OR p.grupo_id = v_uuid
        OR p.id = (SELECT (o.resultado->>'pago_id')::uuid FROM operaciones o WHERE o.id = v_uuid AND o.tipo IN ('pago', 'liquidacion'));
  END IF;
  IF v_ids IS NULL THEN RETURN NULL; END IF;
  RETURN (
    SELECT jsonb_build_object(
      'empresa', min(e.nombre), 'telefono', min(e.telefono), 'simbolo', min(e.moneda_simbolo),
      'cliente', min(split_part(btrim(c.nombre_completo), ' ', 1) || coalesce(' ' || nullif(left(split_part(btrim(c.nombre_completo), ' ', 2), 1), '') || '.', '')),
      'monto', coalesce(sum(p.monto_recibido) FILTER (WHERE NOT coalesce(p.anulado, false)), 0),
      'metodo', min(p.metodo_pago), 'fecha', min(p.fecha_pago), 'registrado', min(p.created_at),
      'anulado', bool_and(coalesce(p.anulado, false)),
      'creditos', jsonb_agg(jsonb_build_object('folio', r.id_prestamo, 'monto', p.monto_recibido, 'anulado', coalesce(p.anulado, false)) ORDER BY r.id_prestamo))
      FROM pagos p JOIN prestamos r ON r.id = p.prestamo_id JOIN clientes c ON c.id = r.cliente_id JOIN empresas e ON e.id = p.empresa_id
     WHERE p.id = ANY (v_ids));
END $$;
REVOKE ALL ON FUNCTION public.recibo_publico(text) FROM public;
GRANT EXECUTE ON FUNCTION public.recibo_publico(text) TO anon, authenticated, service_role;

-- ── Mejor hora ──
-- Hora en que empieza la franja de 2 horas donde cayeron al menos 7 de cada 10 de sus pagos (mínimo 4 días). Si no hay costumbre clara, nada.
CREATE OR REPLACE FUNCTION public._hora_pago(p_cliente uuid)
 RETURNS integer LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
  WITH d AS MATERIALIZED (
    SELECT (x.created_at AT TIME ZONE 'America/Mexico_City')::date AS dia,
           extract(hour FROM min(x.created_at AT TIME ZONE 'America/Mexico_City'))::int AS h
      FROM prestamos q JOIN pagos x ON x.prestamo_id = q.id
     WHERE q.cliente_id = p_cliente AND NOT coalesce(x.anulado, false) AND x.created_at > now() - interval '180 days'
       AND x.fecha_pago = (x.created_at AT TIME ZONE 'America/Mexico_City')::date
     GROUP BY 1)
  SELECT a.h FROM (SELECT DISTINCT h FROM d) a JOIN d b ON b.h BETWEEN a.h AND a.h + 1
   GROUP BY a.h HAVING count(*) >= 0.7 * (SELECT count(*) FROM d) AND (SELECT count(*) FROM d) >= 4
   ORDER BY count(*) DESC, a.h LIMIT 1
$$;

-- ── Renovación en la puerta ──
ALTER TABLE public.solicitudes_prestamo ADD COLUMN IF NOT EXISTS cobrador_id uuid;

-- Misma regla que la pantalla Renovación (70 % pagado, sin atrasos de más de 7 días) y sin nada vencido en otro crédito.
-- En la puerta se ofrece lo mismo que ya demostró pagar; prestarle más lo decide la oficina.
CREATE OR REPLACE FUNCTION public._renovacion_monto(p_prestamo uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT p.monto_solicitado
    FROM prestamos p
    CROSS JOIN LATERAL (
      SELECT count(*) AS total, count(*) FILTER (WHERE status = 'Pagada') AS pagadas,
             coalesce(max(dias_atraso), 0) AS peor
        FROM amortizacion WHERE prestamo_id = p.id) a
   WHERE p.id = p_prestamo AND p.empresa_id = public.get_user_empresa_id() AND p.estado::text IN ('Activo', 'Al día')
     AND a.total > 0 AND a.pagadas >= 0.7 * a.total AND a.peor <= 7
     AND NOT EXISTS (SELECT 1 FROM solicitudes_prestamo s WHERE s.cliente_id = p.cliente_id AND s.empresa_id = p.empresa_id AND s.status = 'Pendiente')
     AND NOT EXISTS (SELECT 1 FROM prestamos q JOIN amortizacion v ON v.prestamo_id = q.id
                      WHERE q.cliente_id = p.cliente_id AND q.estado::text NOT IN ('Cancelado', 'Reestructurado')
                        AND v.status IS DISTINCT FROM 'Pagada' AND v.saldo_total > 0.009
                        AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Mexico_City')::date)
$$;

CREATE OR REPLACE FUNCTION public.renovacion_solicitar(p_prestamo uuid, p_monto numeric, p_notas text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_emp uuid := public._integ_empresa();
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  p public.prestamos;
  v_max numeric;
  v_saldo numeric;
  v_id uuid;
BEGIN
  IF NOT public.tiene_permiso('solicitudes', 'agregar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM prestamos WHERE id = p_prestamo AND empresa_id = v_emp;
  IF NOT FOUND OR NOT public._prestamo_en_alcance(p.id) THEN RAISE EXCEPTION 'Este crédito no existe o no está asignado a ti' USING ERRCODE = '42501'; END IF;
  -- Dos toques seguidos no crean dos solicitudes.
  PERFORM pg_advisory_xact_lock(hashtext('renovar_' || p.cliente_id::text));
  IF EXISTS (SELECT 1 FROM solicitudes_prestamo WHERE cliente_id = p.cliente_id AND empresa_id = v_emp AND status = 'Pendiente') THEN
    RAISE EXCEPTION 'Este cliente ya tiene una solicitud en revisión';
  END IF;
  v_max := public._renovacion_monto(p.id);
  IF v_max IS NULL THEN RAISE EXCEPTION 'Este crédito todavía no se puede renovar'; END IF;
  IF p_monto IS NULL OR p_monto <= 0 OR p_monto > v_max THEN RAISE EXCEPTION 'El monto debe ser de hasta %', public._integ_fmt(v_max); END IF;
  SELECT coalesce(sum(saldo_total), 0) INTO v_saldo FROM amortizacion WHERE prestamo_id = p.id AND status IS DISTINCT FROM 'Pagada';

  INSERT INTO solicitudes_prestamo (cliente_id, empresa_id, monto_solicitado, tasa_interes, num_cuotas, frecuencia, modalidad, fecha_primer_pago,
                                    gastos_legales, tipo_mora, valor_mora, ruta_id, caja_id, cobrador_id, solicitado_por, notas)
  VALUES (p.cliente_id, v_emp, round(p_monto, 2), p.tasa_interes, p.num_cuotas, p.frecuencia, p.modalidad,
          (v_hoy + CASE p.frecuencia::text WHEN 'diario' THEN interval '1 day' WHEN 'quincenal' THEN interval '15 days' WHEN 'mensual' THEN interval '1 month' ELSE interval '7 days' END)::date,
          0, p.tipo_mora, p.valor_mora, p.ruta_id, p.caja_id, p.cobrador_id, auth.uid(),
          'Renovación de ' || coalesce(p.id_prestamo, 'su crédito') || ', que aún debe ' || public._integ_fmt(v_saldo) || coalesce('. ' || nullif(btrim(left(p_notas, 500)), ''), ''))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.ruta_hoy(p_cobrador uuid DEFAULT NULL::uuid, p_prestamo uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
AS $function$
  WITH h AS (SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy,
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
    'renueva', CASE WHEN h.renovar AND coalesce(am.vencidas, 0) = 0 THEN public._renovacion_monto(p.id) END) ORDER BY am.desde NULLS LAST, cl.nombre_completo), '[]'::jsonb)
  FROM h
  JOIN prestamos p ON p.empresa_id = h.emp
  LEFT JOIN clientes cl ON cl.id = p.cliente_id
  LEFT JOIN rutas ru ON ru.id = p.ruta_id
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
  WHERE (p_cobrador IS NULL OR p.cobrador_id = p_cobrador) AND (p_prestamo IS NULL OR p.id = p_prestamo)
    AND (p.estado::text IN ('Activo', 'Al día', 'Vencido') OR (p.estado::text = 'Liquidado' AND pg.total > 0));
$function$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['_hora_pago(uuid)', '_renovacion_monto(uuid)', 'renovacion_solicitar(uuid,numeric,text)', 'ruta_hoy(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  REVOKE ALL ON FUNCTION public._recibo_datos(uuid) FROM public, anon, authenticated;
END $$;
