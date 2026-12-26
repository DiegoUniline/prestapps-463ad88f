-- La cobranza se puede pedir de un solo préstamo (tras un cobro ya no se baja la lista completa).
-- Se puede aplicar más de una vez.
DROP FUNCTION IF EXISTS public.cobrador_cobranza(date, date, uuid);
CREATE OR REPLACE FUNCTION public.cobrador_cobranza(p_desde date, p_hasta date, p_cobrador uuid DEFAULT NULL::uuid, p_prestamo uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_emp uuid := public.get_user_empresa_id();
  v_rest jsonb;
  v_out jsonb[] := '{}';
  r record;
  v_monto numeric;
  v_disp numeric;
  v_ref numeric;
  v_en_rango boolean;
BEGIN
  IF v_emp IS NULL OR p_desde IS NULL OR p_hasta IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT coalesce(jsonb_object_agg(x.prestamo_id, x.total), '{}'::jsonb) INTO v_rest
  FROM (
    SELECT pg.prestamo_id, sum(coalesce(pg.monto_recibido, 0)) AS total
    FROM pagos pg
    JOIN prestamos p ON p.id = pg.prestamo_id
    WHERE pg.empresa_id = v_emp AND pg.anulado = false
      AND pg.fecha_pago >= p_desde AND pg.fecha_pago <= p_hasta
      AND pg.prestamo_id IS NOT NULL AND (p_prestamo IS NULL OR pg.prestamo_id = p_prestamo)
      AND (p_cobrador IS NULL OR (pg.cobrador_id = p_cobrador AND p.cobrador_id = p_cobrador AND p.empresa_id = v_emp))
    GROUP BY pg.prestamo_id
  ) x;

  FOR r IN
    WITH base AS (
      SELECT a.*
      FROM amortizacion a
      JOIN prestamos p ON p.id = a.prestamo_id
      WHERE (CASE WHEN p_cobrador IS NULL THEN a.empresa_id = v_emp
                  ELSE p.empresa_id = v_emp AND p.cobrador_id = p_cobrador END)
        AND (p_prestamo IS NULL OR a.prestamo_id = p_prestamo)
    ),
    sel AS (
      SELECT b.id FROM base b
      WHERE (b.fecha_vencimiento >= p_desde AND b.fecha_vencimiento <= p_hasta)
         OR (b.fecha_vencimiento < p_desde AND b.status <> 'Pagada')
         OR (b.fecha_pagada >= p_desde AND b.fecha_pagada <= p_hasta)
      UNION
      SELECT b.id FROM base b
      WHERE p_cobrador IS NOT NULL
        AND v_rest ? b.prestamo_id::text
        AND (b.status IN ('Pagada', 'Parcial') OR b.capital_pagado > 0 OR b.interes_pagado > 0 OR b.mora_pagada > 0)
    )
    SELECT b.*, p.num_cuotas, p.cliente_id, p.ruta_id, p.cobrador_id, p.caja_id,
           cl.nombre_completo AS cliente_nombre, cl.telefono, cl.direccion, cl.gps_lat, cl.gps_lng,
           ru.nombre AS ruta_nombre,
           (SELECT coalesce(sum(pg.monto_recibido), 0) FROM pagos pg
             WHERE pg.cuota_id = b.id AND coalesce(pg.anulado, false) = false) AS pagado_cuota
    FROM base b
    JOIN sel ON sel.id = b.id
    JOIN prestamos p ON p.id = b.prestamo_id
    LEFT JOIN clientes cl ON cl.id = p.cliente_id
    LEFT JOIN rutas ru ON ru.id = p.ruta_id
    ORDER BY b.fecha_vencimiento, b.num_cuota
  LOOP
    v_monto := r.pagado_cuota;
    v_en_rango := r.fecha_pagada IS NOT NULL AND r.fecha_pagada >= p_desde AND r.fecha_pagada <= p_hasta;
    v_disp := coalesce((v_rest->>r.prestamo_id::text)::numeric, 0);
    IF v_monto <= 0 AND v_disp > 0 AND (v_en_rango OR r.status = 'Parcial') THEN
      v_ref := greatest(coalesce(r.capital_pagado, 0) + coalesce(r.interes_pagado, 0) + coalesce(r.mora_pagada, 0),
                        coalesce(r.capital_interes, 0) - coalesce(r.saldo_total, 0), 0);
      v_monto := least(v_disp, CASE WHEN v_ref > 0 THEN v_ref ELSE v_disp END);
      v_rest := jsonb_set(v_rest, ARRAY[r.prestamo_id::text], to_jsonb(greatest(0, v_disp - v_monto)));
    END IF;

    v_out := array_append(v_out, jsonb_build_object(
      'cuotaId', r.id,
      'prestamoId', r.prestamo_id,
      'clienteNombre', coalesce(r.cliente_nombre, '—'),
      'clienteId', coalesce(r.cliente_id::text, ''),
      'clienteTelefono', nullif(r.telefono, ''),
      'clienteDireccion', nullif(r.direccion, ''),
      'gpsLat', nullif(r.gps_lat::numeric, 0),
      'gpsLng', nullif(r.gps_lng::numeric, 0),
      'numCuota', r.num_cuota,
      'totalCuotas', coalesce(r.num_cuotas, 0),
      'capitalInteres', coalesce(r.capital_interes, 0),
      'saldoTotal', coalesce(r.saldo_total, 0),
      'saldoMora', coalesce(r.saldo_mora, 0),
      'saldoCapital', coalesce(r.saldo_capital, 0),
      'saldoInteres', coalesce(r.saldo_interes, 0),
      'moraPagada', coalesce(r.mora_pagada, 0),
      'interesPagado', coalesce(r.interes_pagado, 0),
      'capitalPagado', coalesce(r.capital_pagado, 0),
      'fechaVencimiento', r.fecha_vencimiento,
      'status', coalesce(r.status::text, 'Pendiente'),
      'diasAtraso', coalesce(r.dias_atraso, 0),
      'ruta', coalesce(r.ruta_nombre, 'Sin ruta'),
      'rutaId', r.ruta_id,
      'cobradorId', r.cobrador_id,
      'cajaId', r.caja_id,
      'pagada', r.status::text = 'Pagada',
      'cobradaEnRango', v_monto > 0 OR v_en_rango,
      'montoPagado', v_monto));
  END LOOP;

  RETURN to_jsonb(v_out);
END $function$;
REVOKE ALL ON FUNCTION public.cobrador_cobranza(date, date, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobrador_cobranza(date, date, uuid, uuid) TO authenticated;

-- Índices repetidos: queda idx_prestamos_caja_id, idx_prestamos_cliente_id e idx_pagos_cuota_id.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('idx_prestamos_caja', 'idx_prestamos_caja_id'), ('idx_prestamos_cliente', 'idx_prestamos_cliente_id'),
                                 ('idx_pagos_cuota', 'idx_pagos_cuota_id')) v(sobra, queda) LOOP
    IF to_regclass('public.' || r.queda) IS NOT NULL THEN EXECUTE format('DROP INDEX IF EXISTS public.%I', r.sobra); END IF;
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
