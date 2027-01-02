-- Préstamos de solo intereses: cada periodo se cobra el interés del capital que queda y el capital se abona cuando se pueda.
-- Cada interés es un renglón de amortizacion; el capital va en un renglón aparte (es_capital) que siempre queda al final y nunca se atrasa.
-- Todo sale de _si_reconstruir: rehace la historia con los pagos, igual que rebuild_amortizacion en los demás préstamos.

ALTER TABLE public.prestamos ADD COLUMN IF NOT EXISTS interes_por_dias boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dias_ignorados smallint[] NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS ancla_fecha date, ADD COLUMN IF NOT EXISTS ancla_num integer;
ALTER TABLE public.amortizacion ADD COLUMN IF NOT EXISTS es_capital boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS tasa numeric;
ALTER TABLE public.empresa_config ADD COLUMN IF NOT EXISTS interes_por_dias boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS contrato_interes text, ADD COLUMN IF NOT EXISTS pagare_interes text;

-- Cuándo toca el pago n. El mensual sale siempre de la fecha pactada, para que el día 31 no se recorra.
CREATE OR REPLACE FUNCTION public._si_fecha(p prestamos, p_num integer, p_anterior date) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $$
DECLARE d date;
BEGIN
  IF p_num <= coalesce(p.ancla_num, 1) THEN d := CASE WHEN p_num = coalesce(p.ancla_num, 1) THEN coalesce(p.ancla_fecha, p.fecha_primer_pago) ELSE p_anterior END; END IF;
  d := coalesce(d, CASE p.frecuencia::text WHEN 'diario' THEN p_anterior + 1 WHEN 'quincenal' THEN p_anterior + 15
         WHEN 'mensual' THEN (coalesce(p.ancla_fecha, p.fecha_primer_pago) + make_interval(months => p_num - coalesce(p.ancla_num, 1)))::date ELSE p_anterior + 7 END);
  FOR i IN 1..6 LOOP EXIT WHEN NOT extract(dow FROM d)::smallint = ANY (p.dias_ignorados); d := d + 1; END LOOP;
  RETURN d;
END $$;

-- Deja listo el periodo n con el interés del capital que había al empezar.
CREATE OR REPLACE FUNCTION public._si_periodo(p prestamos, p_num integer, p_capital numeric, p_anterior date, p_hoy date) RETURNS date
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE a amortizacion; v_abierto boolean := p_num > 1 AND p_anterior >= p_hoy; v_tasa numeric; v_int numeric; v_fecha date;
BEGIN
  SELECT * INTO a FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota = p_num;
  -- Un periodo que todavía no empieza toma la tasa y la fecha vigentes; los que ya empezaron no cambian.
  v_tasa := CASE WHEN a.tasa IS NULL OR v_abierto THEN coalesce(p.tasa_interes, 0) ELSE a.tasa END;
  v_fecha := CASE WHEN a.id IS NULL OR (v_abierto AND p_num > coalesce(p.ancla_num, 1)) THEN public._si_fecha(p, p_num, p_anterior) ELSE a.fecha_vencimiento END;
  v_int := round(p_capital * v_tasa / 100, 2);
  IF a.id IS NULL THEN
    INSERT INTO amortizacion (prestamo_id, empresa_id, num_cuota, fecha_vencimiento, capital) VALUES (p.id, p.empresa_id, p_num, v_fecha, 0) RETURNING * INTO a;
  END IF;
  UPDATE amortizacion SET fecha_vencimiento = v_fecha, tasa = v_tasa, capital = 0, interes = v_int, capital_interes = v_int, capital_pagado = 0, interes_pagado = 0, mora_pagada = 0,
    mora = 0, descuento_mora = 0, descuento_interes = 0, interes_ahorrado = 0, saldo_capital = 0, saldo_interes = v_int, saldo_mora = 0, saldo_total = v_int,
    status = CASE WHEN status = 'Prometida' THEN status ELSE 'Pendiente' END, fecha_pagada = NULL, dias_atraso = 0, fecha_calculo = p_hoy WHERE id = a.id;
  RETURN v_fecha;
END $$;

CREATE OR REPLACE FUNCTION public._si_mora(p prestamos, p_interes numeric, p_vence date, p_dia date) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT greatest(0, p_dia - p_vence) * CASE WHEN coalesce(p.valor_mora, 0) <= 0 THEN 0 WHEN p.tipo_mora::text = 'porcentaje' THEN p_interes * p.valor_mora / 100 ELSE p.valor_mora END
$$;

-- Interés del periodo en curso que no se cobra si liquida ese día (solo si el préstamo cobra por días).
CREATE OR REPLACE FUNCTION public._si_ahorro(p prestamos, p_interes numeric, p_inicio date, p_vence date, p_dia date) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p.interes_por_dias AND p_dia < p_vence AND p_vence > p_inicio THEN round(p_interes * (p_vence - greatest(p_dia, p_inicio)) / (p_vence - p_inicio), 2) ELSE 0 END
$$;

CREATE OR REPLACE FUNCTION public._si_reconstruir(p_prestamo uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET "TimeZone" TO 'America/Mexico_City' AS $$
DECLARE
  p prestamos; pg pagos; a amortizacion; v_cap uuid; k numeric; n integer := 1; d date; ini date; hoy date := CURRENT_DATE;
  resto numeric; debe numeric; ah numeric; x_m numeric; x_i numeric; m numeric; i numeric; c numeric; v_mora numeric; t_m numeric; t_i numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_prestamo::text));
  SELECT * INTO p FROM prestamos WHERE id = p_prestamo;
  IF NOT FOUND OR p.modalidad::text <> 'interes' OR p.estado::text IN ('Cancelado', 'Reestructurado') THEN RETURN; END IF;
  SELECT id INTO v_cap FROM amortizacion WHERE prestamo_id = p.id AND es_capital;
  IF v_cap IS NULL THEN
    INSERT INTO amortizacion (prestamo_id, empresa_id, num_cuota, fecha_vencimiento, es_capital, interes) VALUES (p.id, p.empresa_id, 2, p.fecha_primer_pago, true, 0) RETURNING id INTO v_cap;
  END IF;
  k := round(p.monto_solicitado, 2);
  ini := least(coalesce(p.fecha_registro, p.fecha_primer_pago), p.fecha_primer_pago);
  UPDATE amortizacion SET capital = k, interes = 0, capital_interes = k, capital_abonado = 0, capital_pagado = 0, interes_pagado = 0, mora_pagada = 0, mora = 0, saldo_mora = 0, dias_atraso = 0,
    descuento_mora = 0, descuento_interes = 0, saldo_capital = k, saldo_interes = 0, saldo_total = k, status = 'Pendiente', fecha_pagada = NULL, fecha_calculo = hoy WHERE id = v_cap;
  d := public._si_periodo(p, 1, k, ini, hoy);

  FOR pg IN SELECT * FROM pagos WHERE prestamo_id = p.id AND NOT coalesce(anulado, false) ORDER BY fecha_pago, created_at, id LOOP
    WHILE k > 0 AND d < pg.fecha_pago LOOP
      n := n + 1; ini := d; d := public._si_periodo(p, n, k, ini, hoy);
    END LOOP;
    -- Primero lo condonado en este cobro, y cuánto se debe ese día.
    debe := 0;
    FOR a IN SELECT * FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota <= n ORDER BY num_cuota LOOP
      CONTINUE WHEN a.status = 'Pagada';
      v_mora := round(public._si_mora(p, a.interes, a.fecha_vencimiento, pg.fecha_pago), 2);
      SELECT coalesce(sum((e->>'mora')::numeric), 0), coalesce(sum((e->>'interes')::numeric), 0) INTO x_m, x_i
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(pg.descuentos) = 'array' THEN pg.descuentos ELSE '[]' END) e WHERE (e->>'cuota_id')::uuid = a.id;
      x_i := least(x_i, a.saldo_interes);
      m := greatest(0, v_mora - a.mora_pagada - a.descuento_mora); x_m := least(x_m, m); m := m - x_m;
      UPDATE amortizacion SET mora = v_mora, descuento_mora = descuento_mora + x_m, descuento_interes = descuento_interes + x_i, saldo_interes = saldo_interes - x_i, saldo_mora = m,
        saldo_total = saldo_interes - x_i + m, status = CASE WHEN saldo_interes - x_i + m <= 0.009 THEN 'Pagada' ELSE status END, fecha_pagada = CASE WHEN saldo_interes - x_i + m <= 0.009 THEN pg.fecha_pago END WHERE id = a.id;
      debe := debe + a.saldo_interes - x_i + m;
    END LOOP;
    SELECT * INTO a FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota = n;
    ah := least(a.saldo_interes, public._si_ahorro(p, a.interes, ini, d, pg.fecha_pago));
    resto := round(pg.monto_recibido, 2);
    IF resto < debe - ah + k - 0.009 THEN ah := 0;
    ELSIF resto > debe - ah + k + 0.009 THEN
      RAISE EXCEPTION 'El pago (%) es mayor al saldo pendiente (%)', public._integ_fmt(resto), public._integ_fmt(debe - ah + k);
    END IF;
    IF ah > 0 THEN
      UPDATE amortizacion SET interes = interes - ah, capital_interes = capital_interes - ah, interes_ahorrado = ah, saldo_interes = saldo_interes - ah, saldo_total = saldo_total - ah,
        status = CASE WHEN saldo_total - ah <= 0.009 THEN 'Pagada' ELSE status END, fecha_pagada = CASE WHEN saldo_total - ah <= 0.009 THEN pg.fecha_pago END WHERE id = a.id;
    END IF;
    t_m := 0; t_i := 0;
    FOR a IN SELECT * FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota <= n AND status <> 'Pagada' ORDER BY num_cuota LOOP
      EXIT WHEN resto <= 0;
      m := least(resto, a.saldo_mora); resto := resto - m; i := least(resto, a.saldo_interes); resto := resto - i; t_m := t_m + m; t_i := t_i + i;
      UPDATE amortizacion SET mora_pagada = mora_pagada + m, interes_pagado = interes_pagado + i, saldo_mora = saldo_mora - m, saldo_interes = saldo_interes - i, saldo_total = a.saldo_total - m - i,
        status = CASE WHEN a.saldo_total - m - i <= 0.009 THEN 'Pagada' ELSE 'Parcial' END, fecha_pagada = CASE WHEN a.saldo_total - m - i <= 0.009 THEN pg.fecha_pago END WHERE id = a.id;
    END LOOP;
    c := least(resto, k); k := k - c;
    IF c > 0 THEN
      -- Mientras quede capital es un abono; el último pago lo liquida.
      UPDATE amortizacion SET capital = CASE WHEN k > 0 THEN k ELSE capital END, capital_interes = CASE WHEN k > 0 THEN k ELSE capital END, capital_abonado = capital_abonado + CASE WHEN k > 0 THEN c ELSE 0 END,
        capital_pagado = CASE WHEN k > 0 THEN 0 ELSE c END, saldo_capital = k, saldo_total = k, status = CASE WHEN k > 0 THEN 'Pendiente' ELSE 'Pagada' END, fecha_pagada = CASE WHEN k > 0 THEN NULL ELSE pg.fecha_pago END WHERE id = v_cap;
    END IF;
    UPDATE pagos SET aplicado_mora = t_m, aplicado_interes = t_i, aplicado_capital = c, abono_capital = CASE WHEN k > 0 THEN c ELSE 0 END, interes_ahorrado = ah WHERE id = pg.id
      AND (aplicado_mora, aplicado_interes, aplicado_capital, abono_capital, interes_ahorrado) IS DISTINCT FROM (t_m, t_i, c, CASE WHEN k > 0 THEN c ELSE 0 END, ah);
  END LOOP;

  IF k > 0 THEN
    WHILE d < hoy LOOP n := n + 1; ini := d; d := public._si_periodo(p, n, k, ini, hoy); END LOOP;
    -- Con el periodo ya pagado se muestra el que sigue.
    IF EXISTS (SELECT 1 FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota = n AND status = 'Pagada') THEN
      n := n + 1; d := public._si_periodo(p, n, k, d, hoy);
    END IF;
  END IF;
  DELETE FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota > n;
  UPDATE amortizacion SET num_cuota = n + 1, fecha_vencimiento = public._si_fecha(p, n + 1, d) WHERE id = v_cap;
  UPDATE amortizacion z SET dias_atraso = greatest(0, hoy - z.fecha_vencimiento), mora = y.mora, saldo_mora = y.sm, saldo_total = z.saldo_interes + y.sm,
    status = CASE WHEN z.status = 'Pendiente' AND hoy > z.fecha_vencimiento THEN 'Vencida' ELSE z.status END
  FROM (SELECT q.id, q.v AS mora, greatest(0, q.v - q.mora_pagada - q.descuento_mora) AS sm
          FROM (SELECT b.*, round(public._si_mora(p, b.interes, b.fecha_vencimiento, hoy), 2) AS v FROM amortizacion b WHERE b.prestamo_id = p.id AND NOT b.es_capital AND b.status <> 'Pagada') q) y
  WHERE z.id = y.id;
  UPDATE prestamos SET num_cuotas = n + 1, monto_total_pagar = round(p.monto_solicitado, 2) + (SELECT sum(interes) FROM amortizacion WHERE prestamo_id = p.id),
    cuota_calculada = (SELECT interes FROM amortizacion WHERE prestamo_id = p.id AND NOT es_capital AND num_cuota = n),
    estado = CASE WHEN k <= 0 THEN 'Liquidado' WHEN estado::text = 'Liquidado' THEN 'Activo' ELSE estado END WHERE id = p.id;
END $$;

-- Lo que debe un día: recargos e interés de los periodos que ya empezaron, y el capital. Nada si es de otro tipo.
CREATE OR REPLACE FUNCTION public._si_deuda(p_prestamo uuid, p_dia date)
RETURNS TABLE(mora numeric, interes numeric, capital numeric, ahorro numeric, tasa numeric, num integer, vence date, sigue date)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH p AS (SELECT * FROM prestamos WHERE id = p_prestamo AND modalidad::text = 'interes'),
  a AS (SELECT z.*, coalesce(lag(z.fecha_vencimiento) OVER (ORDER BY z.num_cuota), (SELECT least(coalesce(fecha_registro, fecha_primer_pago), fecha_primer_pago) FROM p)) AS inicio
          FROM amortizacion z WHERE z.prestamo_id = (SELECT id FROM p) AND NOT z.es_capital),
  u AS (SELECT * FROM a WHERE num_cuota = coalesce((SELECT min(num_cuota) FROM a WHERE fecha_vencimiento >= p_dia), (SELECT max(num_cuota) FROM a)))
  SELECT coalesce((SELECT sum(round(a.saldo_mora, 2)) FROM a WHERE a.num_cuota <= u.num_cuota), 0), coalesce((SELECT sum(round(a.saldo_interes, 2)) FROM a WHERE a.num_cuota <= u.num_cuota), 0),
         coalesce((SELECT sum(round(z.saldo_capital, 2)) FROM amortizacion z WHERE z.prestamo_id = u.prestamo_id AND z.es_capital), 0),
         least(u.saldo_interes, public._si_ahorro(p.*::prestamos, u.interes, u.inicio, u.fecha_vencimiento, p_dia)),
         coalesce(p.tasa_interes, 0), u.num_cuota, u.fecha_vencimiento, public._si_fecha(p.*::prestamos, u.num_cuota + 1, u.fecha_vencimiento)
    FROM u, p
$$;

CREATE OR REPLACE FUNCTION public._si_liquida(p_prestamo uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT mora + interes - ahorro + capital FROM public._si_deuda(p_prestamo, (now() AT TIME ZONE 'America/Mexico_City')::date)
$$;

-- Lo condonado se guarda en el pago después de registrarlo: con eso se rehacen los saldos.
CREATE OR REPLACE FUNCTION public.trg_si_descuentos() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN PERFORM public._si_reconstruir(NEW.prestamo_id); RETURN NULL; END $$;
DROP TRIGGER IF EXISTS si_descuentos ON public.pagos;
CREATE TRIGGER si_descuentos AFTER UPDATE OF descuentos ON public.pagos FOR EACH ROW WHEN (NEW.descuentos IS DISTINCT FROM OLD.descuentos) EXECUTE FUNCTION public.trg_si_descuentos();

DO $$ DECLARE f text; BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE '\_si\_%' OR p.proname = 'trg_si_descuentos') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;
-- ruta_hoy corre con los permisos del usuario: estas solo leen, y lo que se ve lo decide RLS.
GRANT EXECUTE ON FUNCTION public._si_fecha(prestamos, integer, date), public._si_ahorro(prestamos, numeric, date, date, date), public._si_deuda(uuid, date), public._si_liquida(uuid) TO authenticated;

-- ── Lo que ya existe aprende el tipo nuevo. Cada cambio exige encontrar su texto exacto. ──
CREATE FUNCTION pg_temp.parche(p_fn text, p_viejo text, p_nuevo text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o oid; d text;
BEGIN
  SELECT oid INTO STRICT o FROM pg_proc WHERE proname = p_fn AND pronamespace = 'public'::regnamespace;
  d := pg_get_functiondef(o);
  IF position(p_nuevo IN d) > 0 THEN RETURN; END IF;
  IF position(p_viejo IN d) = 0 THEN RAISE EXCEPTION 'No encontré qué cambiar en %: %', p_fn, left(p_viejo, 80); END IF;
  EXECUTE replace(d, p_viejo, p_nuevo);
END $$;

DO $mig$ BEGIN
  PERFORM pg_temp.parche('rebuild_amortizacion', 'PERFORM pg_advisory_xact_lock(hashtext(p_prestamo_id::text));',
    $p$PERFORM pg_advisory_xact_lock(hashtext(p_prestamo_id::text));
  IF EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo_id AND modalidad::text = 'interes') THEN PERFORM public._si_reconstruir(p_prestamo_id); RETURN; END IF;$p$);

  PERFORM pg_temp.parche('registrar_pago', 'FOR v_cuota IN SELECT * FROM jsonb_array_elements(p_distribution)
  LOOP
    v_total_capital :=', $p$IF EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo_id AND modalidad::text = 'interes') THEN
    -- Solo intereses: la base reparte; no usa la distribución que mande la pantalla.
    INSERT INTO pagos (prestamo_id, empresa_id, caja_id, cobrador_id, ruta_id, registrado_por, monto_recibido, aplicado_capital, aplicado_interes, aplicado_mora, metodo_pago, fecha_pago, gps_lat, gps_lng, anulado)
    VALUES (p_prestamo_id, p_empresa_id, p_caja_id, p_cobrador_id, p_ruta_id, p_registrado_por, p_monto, 0, 0, 0, p_metodo, p_fecha_pago, p_gps_lat, p_gps_lng, false) RETURNING id INTO v_pago_id;
    INSERT INTO movimientos_caja (caja_id, tipo, monto, prestamo_id, concepto, empresa_id)
    VALUES (p_caja_id, 'entrada', p_monto, p_prestamo_id, 'Pago préstamo ' || COALESCE(v_id_prestamo, p_prestamo_id::text), p_empresa_id);
    PERFORM public._si_reconstruir(p_prestamo_id);
    RETURN jsonb_build_object('pago_id', v_pago_id, 'liquidado', (SELECT estado::text = 'Liquidado' FROM prestamos WHERE id = p_prestamo_id));
  END IF;

  FOR v_cuota IN SELECT * FROM jsonb_array_elements(p_distribution)
  LOOP
    v_total_capital :=$p$);

  PERFORM pg_temp.parche('_cobro_con_opciones', $p$IF v_mora < 0 OR v_int < 0 THEN RAISE EXCEPTION 'Lo condonado no puede ser negativo'; END IF;$p$,
    $p$IF v_mora < 0 OR v_int < 0 THEN RAISE EXCEPTION 'Lo condonado no puede ser negativo'; END IF;
  IF EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo AND modalidad::text = 'interes') THEN v_modo := NULL; END IF;$p$);
  PERFORM pg_temp.parche('_cobro_con_opciones', 'condonacion_solicitud_id = v_sol, excedente = v_modo WHERE id = v_pago;',
    $p$condonacion_solicitud_id = v_sol, excedente = v_modo WHERE id = v_pago;
  v_res := v_res || jsonb_build_object('liquidado', (SELECT estado::text = 'Liquidado' FROM prestamos WHERE id = p_prestamo));$p$);

  -- Al liquidar no se cobra el periodo que todavía no empieza.
  PERFORM pg_temp.parche('liquidar_prestamo', 'FOR c IN
    SELECT * FROM public.amortizacion
     WHERE prestamo_id = p.id AND coalesce(saldo_total, 0) > 0', $p$IF p.modalidad::text = 'interes' THEN
    UPDATE public.amortizacion a SET saldo_interes = a.saldo_interes - s.ahorro, saldo_total = a.saldo_total - s.ahorro
      FROM public._si_deuda(p.id, coalesce(p_fecha_pago, (now() AT TIME ZONE 'America/Mexico_City')::date)) s WHERE a.prestamo_id = p.id AND a.num_cuota = s.num;
    DELETE FROM public.amortizacion a USING public._si_deuda(p.id, coalesce(p_fecha_pago, (now() AT TIME ZONE 'America/Mexico_City')::date)) s WHERE a.prestamo_id = p.id AND NOT a.es_capital AND a.num_cuota > s.num;
  END IF;

  FOR c IN
    SELECT * FROM public.amortizacion
     WHERE prestamo_id = p.id AND coalesce(saldo_total, 0) > 0$p$);

  PERFORM pg_temp.parche('cobro_opciones', 'v_lim := public._abono_limite(', $p$IF EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo AND modalidad::text = 'interes') THEN
    SELECT to_jsonb(y) INTO v_sol FROM (
      SELECT s.id, s.estado, s.mora, s.interes, s.mora_toda, s.motivo FROM condonacion_solicitudes s
       WHERE s.prestamo_id = p_prestamo AND s.solicitada_por = auth.uid() AND (s.estado = 'pendiente' OR s.id IN (SELECT id FROM public._condonacion_vigente(p_prestamo))) ORDER BY s.created_at DESC LIMIT 1) y;
    RETURN (
      SELECT jsonb_build_object('tipo', 'interes', 'debe', x.debe, 'sobra', x.sobra, 'mora', s.mora, 'interes', s.interes, 'capital', s.capital, 'ahorro', x.ahorro, 'vence', s.vence, 'tasa', s.tasa,
               'liquida', greatest(0, x.debe - x.ahorro) + s.capital, 'opciones', NULL,
               'sigue', jsonb_build_object('capital', greatest(0, s.capital - x.sobra), 'fecha', s.sigue, 'interes', round(greatest(0, s.capital - x.sobra) * s.tasa / 100, 2)),
               'abono', true, 'condonar', public.tiene_permiso('pagos', 'condonar'), 'tope', public._condonar_tope(p_prestamo), 'solicitud', v_sol)
        FROM public._si_deuda(p_prestamo, public._fecha_pago_permitida(coalesce(p_fecha, (now() AT TIME ZONE 'America/Mexico_City')::date))) s
        CROSS JOIN LATERAL (SELECT greatest(0, s.mora + s.interes - least(s.mora, greatest(0, coalesce(p_mora, 0))) - least(s.interes, greatest(0, coalesce(p_interes, 0)))) AS debe) e
        CROSS JOIN LATERAL (SELECT e.debe, greatest(0, round(coalesce(p_monto, 0), 2) - e.debe) AS sobra, least(s.ahorro, greatest(0, s.interes - greatest(0, coalesce(p_interes, 0)))) AS ahorro) x);
  END IF;
  v_lim := public._abono_limite($p$);

  -- Alta y edición
  PERFORM pg_temp.parche('crear_prestamo', 'v_cuotas := public._integ_insert_cuotas(v_id, v_emp, p_cuotas);', $p$IF v_p->>'modalidad' = 'interes' THEN
    IF coalesce((v_p->>'monto_solicitado')::numeric, 0) <= 0 OR coalesce((v_p->>'tasa_interes')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'Escribe el monto y la tasa de interés'; END IF;
    IF nullif(v_p->>'fecha_primer_pago', '') IS NULL THEN RAISE EXCEPTION 'Elige la fecha del primer pago'; END IF;
    PERFORM public._si_reconstruir(v_id);
    SELECT num_cuotas INTO v_cuotas FROM public.prestamos WHERE id = v_id;
  ELSE
    v_cuotas := public._integ_insert_cuotas(v_id, v_emp, p_cuotas);
  END IF;$p$);
  PERFORM pg_temp.parche('editar_prestamo', 'IF v_num = 1 THEN UPDATE public.prestamos SET fecha_primer_pago = v_fecha WHERE id = p.id; END IF;',
    'IF v_num = 1 THEN UPDATE public.prestamos SET fecha_primer_pago = v_fecha WHERE id = p.id; END IF;
        UPDATE public.prestamos SET ancla_fecha = v_fecha, ancla_num = v_num WHERE id = p.id AND modalidad::text = ''interes'';');
  PERFORM pg_temp.parche('editar_prestamo', 'OR (d ? ''tipo_mora'' AND', 'OR (p.modalidad::text = ''interes'' AND d ? ''tasa_interes'')
       OR (d ? ''tipo_mora'' AND');

  -- Cada madrugada nacen los periodos nuevos.
  PERFORM pg_temp.parche('recalcular_mora_empresa', 'PERFORM recalcular_mora(v_prestamo.id);', $p$IF v_prestamo.modalidad::text = 'interes' THEN
      BEGIN PERFORM public._si_reconstruir(v_prestamo.id); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Préstamo %: %', v_prestamo.id, SQLERRM; END;
    END IF;
    PERFORM recalcular_mora(v_prestamo.id);$p$);
  PERFORM pg_temp.parche('recalcular_mora_empresa', 'SELECT id FROM prestamos', 'SELECT id, modalidad FROM prestamos');

  -- Pagos del cliente desde su app o por link
  PERFORM pg_temp.parche('_cli_reparto', 'IF coalesce(v_debe, 0) <= 0 THEN', 'v_debe := coalesce(public._si_liquida(x.prestamo), v_debe);
    IF coalesce(v_debe, 0) <= 0 THEN');
  PERFORM pg_temp.parche('_cli_aplicar', $p$IN ('Liquidado', 'Cancelado', 'Reestructurado') THEN$p$, $p$IN ('Liquidado', 'Cancelado', 'Reestructurado') THEN
      IF p.modalidad::text = 'interes' THEN v_resta := greatest(0, v_resta - public._si_liquida(p.id)); END IF;$p$);
  PERFORM pg_temp.parche('_cli_aplicar', 'WHERE prestamo_id = p.id AND status', 'WHERE prestamo_id = p.id AND p.modalidad::text <> ''interes'' AND status');
  PERFORM pg_temp.parche('_cobro_linea_aplicar_uno', 'v_resta := round(c.monto, 2);', $p$v_resta := round(c.monto, 2);
    IF p.modalidad::text = 'interes' THEN v_resta := greatest(0, v_resta - public._si_liquida(p.id)); END IF;$p$);
  PERFORM pg_temp.parche('_cobro_linea_aplicar_uno', 'WHERE prestamo_id = p.id AND coalesce(saldo_total, 0) > 0', 'WHERE prestamo_id = p.id AND p.modalidad::text <> ''interes'' AND coalesce(saldo_total, 0) > 0');

  -- El número de pagos y el total crecen solos: no son un cambio hecho por alguien.
  PERFORM pg_temp.parche('trg_historial_cambios', 'AND k <> ALL (coalesce(TG_ARGV, ''{}''));', $p$AND k <> ALL (coalesce(TG_ARGV, '{}'))
         AND NOT (TG_TABLE_NAME = 'prestamos' AND n->>'modalidad' = 'interes' AND k IN ('num_cuotas', 'monto_total_pagar', 'cuota_calculada', 'ancla_fecha', 'ancla_num'));$p$);

  -- Riesgo y volver a prestar: un crédito sin plazo no dice cuánto puede pagar por cuota ni se renueva solo.
  PERFORM pg_temp.parche('trg_riesgo_evaluar', 'coalesce(NEW.num_cuotas, 1) * public._semanas_por_cuota(NEW.frecuencia::text)',
    $p$CASE WHEN NEW.modalidad::text = 'interes' THEN 26 ELSE coalesce(NEW.num_cuotas, 1) * public._semanas_por_cuota(NEW.frecuencia::text) END$p$);
  PERFORM pg_temp.parche('_prestar_clientes', '(q.n_debidas >= 3 AND', '(x.modalidad::text <> ''interes'' AND q.n_debidas >= 3 AND');
  PERFORM pg_temp.parche('_prestar_clientes', 'x.estado::text AS estado,', 'x.estado::text AS estado, x.modalidad::text AS tipo,');
  PERFORM pg_temp.parche('_prestar_clientes', 'bool_and(p.pagadas >= 0.7 * p.n)', 'bool_and(p.tipo <> ''interes'' AND p.pagadas >= 0.7 * p.n)');
  PERFORM pg_temp.parche('_renovacion_monto', 'WHERE p.id = p_prestamo AND', 'WHERE p.id = p_prestamo AND p.modalidad::text <> ''interes'' AND');
  PERFORM pg_temp.parche('renovacion_candidatos', 'WHERE p.empresa_id = v_emp AND p.estado IN', 'WHERE p.empresa_id = v_emp AND p.modalidad::text <> ''interes'' AND p.estado IN');
  PERFORM pg_temp.parche('riesgo_cliente', 'x.monto_total_pagar / greatest(1, x.num_cuotas) /', 'CASE WHEN x.modalidad::text = ''interes'' THEN x.cuota_calculada ELSE x.monto_total_pagar / greatest(1, x.num_cuotas) END /');

  -- Lo que se muestra: no hay "cuota 3 de 10", hay intereses y capital.
  PERFORM pg_temp.parche('_recibo_datos', '''num_cuotas'', p.num_cuotas,', $p$'num_cuotas', p.num_cuotas, 'tipo', p.modalidad,
    'capital_debe', CASE WHEN p.modalidad::text = 'interes' THEN (SELECT z.saldo_capital FROM amortizacion z WHERE z.prestamo_id = p.id AND z.es_capital) END,$p$);
  PERFORM pg_temp.parche('_recibo_datos', '''saldo'', a.saldo,', '''saldo'', coalesce(public._si_liquida(p.id), a.saldo),');
  PERFORM pg_temp.parche('ruta_hoy', '''cuotas'', p.num_cuotas,', '''cuotas'', CASE WHEN p.modalidad::text = ''interes'' THEN 0 ELSE p.num_cuotas END,');
  -- El periodo que todavía no empieza no se ofrece cobrar: lo que se dé antes va a capital.
  PERFORM pg_temp.parche('ruta_hoy', '''cuotaMonto'', coalesce((am.sig->>''s'')::numeric, 0),', $p$'cuotaMonto', CASE WHEN p.modalidad::text = 'interes' AND (am.sig->>'n')::int > (SELECT num FROM public._si_deuda(p.id, h.hoy)) THEN 0 ELSE coalesce((am.sig->>'s')::numeric, 0) END,$p$);
  PERFORM pg_temp.parche('ruta_hoy', '''saldo'', coalesce(am.saldo, 0),', '''saldo'', CASE WHEN p.modalidad::text = ''interes'' THEN public._si_liquida(p.id) ELSE coalesce(am.saldo, 0) END,');
  PERFORM pg_temp.parche('cobrador_cobranza', 'SELECT b.*, p.num_cuotas,', 'SELECT b.*, CASE WHEN p.modalidad::text = ''interes'' THEN 0 ELSE p.num_cuotas END AS num_cuotas,');
  PERFORM pg_temp.parche('cobranza_diaria', 'coalesce(pr.num_cuotas, 0)', 'CASE WHEN pr.modalidad::text = ''interes'' THEN 0 ELSE coalesce(pr.num_cuotas, 0) END');
  PERFORM pg_temp.parche('_cli_inicio', '''promesa'', pr.fecha) ORDER BY', $p$'promesa', pr.fecha, 'tipo', p.modalidad, 'tasa', p.tasa_interes) ORDER BY$p$);
  PERFORM pg_temp.parche('_cli_inicio', 'jsonb_build_object(''n'', z.num_cuota,', 'jsonb_build_object(''n'', z.num_cuota, ''cap'', z.es_capital, ''luego'', p.modalidad::text = ''interes'' AND NOT z.es_capital AND coalesce(z.antes >= v_hoy, false),');
  PERFORM pg_temp.parche('_cli_inicio', 'FROM amortizacion z WHERE z.prestamo_id = p.id) a', 'FROM (SELECT y.*, lag(y.fecha_vencimiento) OVER (ORDER BY y.num_cuota) AS antes FROM amortizacion y WHERE y.prestamo_id = p.id) z) a');
  PERFORM pg_temp.parche('_cli_inicio', '''saldo'', a.saldo,', '''saldo'', coalesce(public._si_liquida(p.id), a.saldo),');
  PERFORM pg_temp.parche('_cli_inicio', '''cuotas'', b.n)', '''cuotas'', CASE WHEN p.modalidad::text = ''interes'' THEN 0 ELSE b.n END)');
  PERFORM pg_temp.parche('_cli_documento', 'jsonb_build_object(''num_cuota'', a.num_cuota,', 'jsonb_build_object(''num_cuota'', a.num_cuota, ''es_capital'', a.es_capital,');

  PERFORM pg_temp.parche('prestamos_listado', '''totalCuotas'', coalesce(pr.num_cuotas, 0),', '''totalCuotas'', CASE WHEN pr.modalidad::text = ''interes'' THEN 0 ELSE coalesce(pr.num_cuotas, 0) END,');
  PERFORM pg_temp.parche('cobrador_cartera', '''cuotas'', p.num_cuotas,', '''cuotas'', CASE WHEN p.modalidad::text = ''interes'' THEN 0 ELSE p.num_cuotas END,');
  PERFORM pg_temp.parche('supervision_historia', '''cuotas'', p.num_cuotas,', '''cuotas'', CASE WHEN p.modalidad::text = ''interes'' THEN 0 ELSE p.num_cuotas END,');
  PERFORM pg_temp.parche('trg_encolar_recibo', '(r->>''cuotas_pagadas'') || '' de '' || (r->>''num_cuotas'')', 'CASE WHEN r->>''tipo'' = ''interes'' THEN ''solo intereses'' ELSE (r->>''cuotas_pagadas'') || '' de '' || (r->>''num_cuotas'') END');

  -- Contrato y pagaré propios de este tipo
  PERFORM pg_temp.parche('_contrato_documento', 'BEGIN
  SELECT * INTO p FROM prestamos', $p$  v_int boolean;
  v_base_i text := E'Por medio del presente documento, el cliente {{cliente_nombre}}, identificado con {{cliente_documento}} {{cliente_dni}}, con domicilio en {{cliente_direccion}}, recibe en préstamo la cantidad de {{monto_solicitado}} y se compromete a pagar un interés del {{tasa_interes}}% {{por_periodo}} sobre el capital que deba.\n\nEl primer pago de interés es de {{valor_cuota}} y deberá realizarse el día {{fecha_primer_pago}}; los siguientes se harán con frecuencia {{frecuencia}} mientras haya capital pendiente. El cliente puede abonar a capital en cualquier momento; cada abono reduce el interés de los periodos siguientes. El préstamo termina cuando se paga todo el capital y el interés que se deba.\n\nEl incumplimiento de pago generará una mora de tipo {{tipo_mora}} con un valor de {{valor_mora}} por día sobre el interés vencido.\n\nEl presente contrato se firma en la ciudad de ______________ a los ____ días del mes de ______________ del año ________.\n\n{{notas}}';
  v_pag_i text := E'Debo y pagaré incondicionalmente, a la vista, por este pagaré a la orden de {{empresa_nombre}}, en {{lugar_pago}}, la cantidad de {{monto_solicitado}}.\n\nLa cantidad anterior causará un interés del {{tasa_interes}}% {{por_periodo}} sobre el capital que deba, desde hoy y hasta su pago total. Si no pago a tiempo los intereses, se causarán intereses moratorios de {{valor_mora}} por día según lo pactado en el contrato {{folio}}.\n\nSuscrito el {{fecha_hoy}} por {{cliente_nombre}}, con domicilio en {{cliente_direccion}}.';
BEGIN
  SELECT * INTO p FROM prestamos$p$);
  PERFORM pg_temp.parche('_contrato_documento', 's := coalesce(e.moneda_simbolo, ''$'');', $p$s := coalesce(e.moneda_simbolo, '$');
  v_int := p.modalidad::text = 'interes';
  IF v_int THEN
    v_base := v_base_i; v_pag := v_pag_i; k.contrato_plantilla := k.contrato_interes; k.pagare_plantilla := k.pagare_interes;
    -- Lo que se firma es lo pactado al inicio, aunque ya haya abonos.
    p.cuota_redondeada := NULL; p.cuota_calculada := round(p.monto_solicitado * p.tasa_interes / 100, 2); p.monto_total_pagar := p.monto_solicitado;
  END IF;$p$);
  PERFORM pg_temp.parche('_contrato_documento', 'CASE WHEN p.modalidad::text = ''fijo'' THEN ''interés fijo'' ELSE', 'CASE WHEN v_int THEN ''solo intereses'' WHEN p.modalidad::text = ''fijo'' THEN ''interés fijo'' ELSE');
  PERFORM pg_temp.parche('_contrato_documento', '''empresa_nombre'', e.nombre,', $p$'por_periodo', CASE p.frecuencia::text WHEN 'diario' THEN 'diario' WHEN 'quincenal' THEN 'quincenal' WHEN 'mensual' THEN 'mensual' ELSE 'semanal' END, 'empresa_nombre', e.nombre,$p$);
  PERFORM set_config('check_function_bodies', 'off', true);  -- entre estos dos cambios el texto queda a medias
  PERFORM pg_temp.parche('_contrato_documento', 'jsonb_array_elements(jsonb_build_array(
      jsonb_build_array(''Te prestan''', $p$jsonb_array_elements(CASE WHEN v_int THEN jsonb_build_array(
      jsonb_build_array('Te prestan', d->>'monto_solicitado'), jsonb_build_array('Interés', (d->>'tasa_interes') || '% ' || (d->>'por_periodo')), jsonb_build_array('Primer interés', v_cuota), jsonb_build_array('Frecuencia', initcap(p.frecuencia::text)),
      jsonb_build_array('Primer pago', d->>'fecha_primer_pago'), jsonb_build_array('Capital', 'Cuando puedas'), jsonb_build_array('Recargo por atraso', d->>'valor_mora')) ELSE jsonb_build_array(
      jsonb_build_array('Te prestan'$p$);
  PERFORM pg_temp.parche('_contrato_documento', 'jsonb_build_array(''Último pago'', v_ult))) x', 'jsonb_build_array(''Último pago'', v_ult)) END) x');
  PERFORM set_config('check_function_bodies', 'on', true);
  PERFORM pg_temp.parche('_contrato_documento', 'CASE WHEN (v_campos->>''tabla_amortizacion'')::boolean THEN', 'CASE WHEN (v_campos->>''tabla_amortizacion'')::boolean AND NOT v_int THEN');
END $mig$;
