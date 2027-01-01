-- Cobro de más: adelantar cuotas (como siempre) o abonar a capital, con menos cuotas o con cuotas más bajas.
-- Condonación de recargos e intereses con permiso, tope o autorización, y siempre con motivo.

ALTER TABLE public.amortizacion
  ADD COLUMN IF NOT EXISTS capital_abonado numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS interes_ahorrado numeric NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.amortizacion.capital_abonado IS 'Capital que salió de esta cuota por un abono a capital. capital + capital_abonado = lo pactado';
COMMENT ON COLUMN public.amortizacion.interes_ahorrado IS 'Interés que dejó de cobrarse por ese abono. interes + interes_ahorrado = lo pactado';

ALTER TABLE public.pagos
  ADD COLUMN IF NOT EXISTS excedente text,
  ADD COLUMN IF NOT EXISTS abono_capital numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS interes_ahorrado numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS motivo_condonacion text,
  ADD COLUMN IF NOT EXISTS condonacion_solicitud_id uuid;
ALTER TABLE public.pagos DROP CONSTRAINT IF EXISTS pagos_excedente_check;
ALTER TABLE public.pagos ADD CONSTRAINT pagos_excedente_check CHECK (excedente IN ('menos_cuotas', 'menor_cuota'));
COMMENT ON COLUMN public.pagos.excedente IS 'Qué se hizo con lo pagado de más. NULL: adelantó cuotas';
COMMENT ON COLUMN public.pagos.abono_capital IS 'Parte de aplicado_capital que fue abono a capital';

ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS permite_abono_capital boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS condonacion_tope numeric NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.empresa_config.condonacion_tope IS 'Lo que puede condonar por crédito y día quien no tiene el permiso de condonar';

CREATE TABLE IF NOT EXISTS public.condonacion_solicitudes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  prestamo_id uuid NOT NULL,
  solicitada_por uuid NOT NULL,
  mora numeric NOT NULL DEFAULT 0 CHECK (mora >= 0),
  interes numeric NOT NULL DEFAULT 0 CHECK (interes >= 0),
  mora_toda boolean NOT NULL DEFAULT false,
  motivo text NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
  resuelta_por uuid,
  resuelta_en timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'condonacion_solicitudes_empresa_fkey') THEN
    ALTER TABLE public.condonacion_solicitudes ADD CONSTRAINT condonacion_solicitudes_empresa_fkey FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE CASCADE;
    ALTER TABLE public.condonacion_solicitudes ADD CONSTRAINT condonacion_solicitudes_prestamo_fkey FOREIGN KEY (prestamo_id) REFERENCES public.prestamos(id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS condonacion_solicitudes_prestamo_idx ON public.condonacion_solicitudes (prestamo_id, created_at DESC);
CREATE INDEX IF NOT EXISTS condonacion_solicitudes_pendientes_idx ON public.condonacion_solicitudes (empresa_id) WHERE estado = 'pendiente';
CREATE UNIQUE INDEX IF NOT EXISTS condonacion_solicitudes_una_idx ON public.condonacion_solicitudes (prestamo_id, solicitada_por) WHERE estado = 'pendiente';
ALTER TABLE public.condonacion_solicitudes ENABLE ROW LEVEL SECURITY; -- sin políticas: solo se usa por las funciones de abajo
REVOKE ALL ON public.condonacion_solicitudes FROM anon, authenticated;

-- ── Abono a capital ──
-- Hasta aquí llega lo que se debe cubrir antes de abonar: lo vencido y la cuota del periodo en curso.
CREATE OR REPLACE FUNCTION public._abono_limite(p_prestamo uuid, p_fecha date) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(min(fecha_vencimiento) FILTER (WHERE fecha_vencimiento >= p_fecha), max(fecha_vencimiento)) FROM amortizacion WHERE prestamo_id = p_prestamo
$$;

-- Cómo se reparte un abono entre las cuotas que siguen. menos_cuotas: se quitan de atrás hacia adelante; menor_cuota: baja parejo.
CREATE OR REPLACE FUNCTION public._abono_plan(p_prestamo uuid, p_limite date, p_monto numeric, p_modo text)
RETURNS TABLE (cuota_id uuid, num_cuota integer, capital numeric, interes numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH c AS (
    SELECT a.id, a.num_cuota AS n, round(a.saldo_capital, 2) AS sc, round(coalesce(a.saldo_interes, 0), 2) AS si,
           sum(round(a.saldo_capital, 2)) OVER (ORDER BY a.num_cuota DESC) AS desde,  -- capital de esta cuota en adelante
           sum(round(a.saldo_capital, 2)) OVER (ORDER BY a.num_cuota) AS hasta,
           sum(round(a.saldo_capital, 2)) OVER () AS todo
      FROM amortizacion a
     WHERE a.prestamo_id = p_prestamo AND NOT coalesce(a.pagada_inicial, false) AND a.fecha_vencimiento > p_limite AND a.saldo_capital > 0.004),
  x AS (
    SELECT c.*, least(round(p_monto, 2), c.todo) AS monto FROM c),
  r AS (
    SELECT x.*, CASE p_modo WHEN 'menos_cuotas' THEN least(x.sc, greatest(0, x.monto - (x.desde - x.sc)))
                            ELSE round(x.monto * x.hasta / x.todo, 2) - round(x.monto * (x.hasta - x.sc) / x.todo, 2) END AS cap
      FROM x)
  SELECT r.id, r.n, r.cap,
         -- Sobre saldos insolutos el interés de cada cuota depende del capital que queda; en interés fijo, de su propio capital.
         CASE WHEN p_modo = 'menos_cuotas' AND (SELECT modalidad::text FROM prestamos WHERE id = p_prestamo) = 'insolutos'
              THEN r.si - round(r.si * greatest(0, r.desde - r.monto) / r.desde, 2)
              ELSE round(r.si * r.cap / r.sc, 2) END
    FROM r WHERE r.monto > 0
$$;

-- Aplica el abono a las cuotas y lo anota en el pago. Devuelve el capital abonado.
CREATE OR REPLACE FUNCTION public._abono_aplicar(p_pago uuid, p_prestamo uuid, p_limite date, p_monto numeric, p_modo text, p_fecha date) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_plan jsonb; v_cap numeric; v_int numeric;
BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'), coalesce(sum(x.capital), 0), coalesce(sum(x.interes), 0) INTO v_plan, v_cap, v_int
    FROM public._abono_plan(p_prestamo, p_limite, p_monto, p_modo) x;
  UPDATE amortizacion a SET
    capital = a.capital - x.capital, interes = a.interes - x.interes, capital_interes = a.capital_interes - x.capital - x.interes,
    capital_abonado = a.capital_abonado + x.capital, interes_ahorrado = a.interes_ahorrado + x.interes,
    saldo_capital = a.saldo_capital - x.capital, saldo_interes = a.saldo_interes - x.interes, saldo_total = a.saldo_total - x.capital - x.interes,
    status = CASE WHEN a.saldo_total - x.capital - x.interes <= 0.009 THEN 'Pagada' ELSE a.status END,
    fecha_pagada = CASE WHEN a.saldo_total - x.capital - x.interes <= 0.009 THEN p_fecha ELSE a.fecha_pagada END
  FROM jsonb_to_recordset(v_plan) AS x(cuota_id uuid, capital numeric, interes numeric)
  WHERE a.id = x.cuota_id;
  UPDATE pagos SET abono_capital = v_cap, interes_ahorrado = v_int WHERE id = p_pago AND (abono_capital, interes_ahorrado) IS DISTINCT FROM (v_cap, v_int);
  RETURN v_cap;
END $$;

CREATE OR REPLACE FUNCTION public._puede_abonar() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.tiene_permiso('pagos', 'abono_capital')
     AND coalesce((SELECT bool_and(permite_abono_capital) FROM empresa_config WHERE empresa_id = public.get_user_empresa_id()), true)
$$;

-- ── Condonación ──
-- Lo que le queda del tope de hoy en este crédito a quien cobra.
CREATE OR REPLACE FUNCTION public._condonar_tope(p_prestamo uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT greatest(0, coalesce((SELECT max(condonacion_tope) FROM empresa_config WHERE empresa_id = public.get_user_empresa_id()), 0)
    - coalesce((SELECT sum(coalesce((d->>'mora')::numeric, 0) + coalesce((d->>'interes')::numeric, 0))
                  FROM pagos g, jsonb_array_elements(CASE WHEN jsonb_typeof(g.descuentos) = 'array' THEN g.descuentos ELSE '[]'::jsonb END) d
                 WHERE g.prestamo_id = p_prestamo AND g.registrado_por = auth.uid() AND NOT coalesce(g.anulado, false) AND g.condonacion_solicitud_id IS NULL
                   AND (g.created_at AT TIME ZONE 'America/Mexico_City')::date = (now() AT TIME ZONE 'America/Mexico_City')::date), 0))
$$;

-- La autorización vigente de un crédito: dura 3 días y sirve para un solo cobro (si ese cobro se anula, vuelve a servir).
CREATE OR REPLACE FUNCTION public._condonacion_vigente(p_prestamo uuid) RETURNS SETOF public.condonacion_solicitudes
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT s.* FROM condonacion_solicitudes s
   WHERE s.prestamo_id = p_prestamo AND s.estado = 'aprobada' AND s.resuelta_en > now() - interval '3 days' AND (auth.uid() IS NULL OR s.solicitada_por = auth.uid())
     AND NOT EXISTS (SELECT 1 FROM pagos g WHERE g.condonacion_solicitud_id = s.id AND NOT coalesce(g.anulado, false))
   ORDER BY s.resuelta_en DESC LIMIT 1
$$;

-- Deja pasar la condonación o la rechaza. Devuelve la autorización usada, si hizo falta.
CREATE OR REPLACE FUNCTION public._condonar_permitido(p_prestamo uuid, p_mora numeric, p_interes numeric) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  IF coalesce(p_mora, 0) + coalesce(p_interes, 0) <= 0.009 OR public.tiene_permiso('pagos', 'condonar')
     OR coalesce(p_mora, 0) + coalesce(p_interes, 0) <= public._condonar_tope(p_prestamo) + 0.009 THEN RETURN NULL; END IF;
  SELECT s.id INTO v_id FROM public._condonacion_vigente(p_prestamo) s
   WHERE (s.mora_toda OR coalesce(p_mora, 0) <= s.mora + 0.009) AND coalesce(p_interes, 0) <= s.interes + 0.009;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Necesitas autorización para condonar %', public._integ_fmt(coalesce(p_mora, 0) + coalesce(p_interes, 0)) USING ERRCODE = '42501'; END IF;
  RETURN v_id;
END $$;

-- Cobro con abono a capital o condonación. p_opciones: {excedente, mora, interes, motivo}. Los permisos de cobrar ya se revisaron.
CREATE OR REPLACE FUNCTION public._cobro_con_opciones(p_prestamo uuid, p_empresa uuid, p_caja uuid, p_cobrador uuid, p_ruta uuid, p_monto numeric, p_metodo text,
  p_fecha date, p_lat double precision, p_lng double precision, p_opciones jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_modo text := nullif(nullif(p_opciones->>'excedente', ''), 'adelantar');
  v_mora numeric := round(coalesce((p_opciones->>'mora')::numeric, 0), 2);
  v_int numeric := round(coalesce((p_opciones->>'interes')::numeric, 0), 2);
  v_motivo text := nullif(btrim(left(coalesce(p_opciones->>'motivo', ''), 300)), '');
  v_lim date := public._abono_limite(p_prestamo, p_fecha);
  v_resta numeric := round(p_monto, 2);
  v_sol uuid; a amortizacion; m numeric; i numeric; c numeric;
  v_desc jsonb := '[]'; v_dist jsonb := '[]'; v_plan jsonb; v_cap numeric; v_res jsonb; v_pago uuid;
BEGIN
  IF v_mora < 0 OR v_int < 0 THEN RAISE EXCEPTION 'Lo condonado no puede ser negativo'; END IF;
  IF v_modo IS NOT NULL THEN
    IF v_modo NOT IN ('menos_cuotas', 'menor_cuota') THEN RAISE EXCEPTION 'Opción de abono inválida'; END IF;
    IF NOT public._puede_abonar() THEN RAISE EXCEPTION 'No tienes permiso para abonar a capital' USING ERRCODE = '42501'; END IF;
    IF EXISTS (SELECT 1 FROM pagos WHERE prestamo_id = p_prestamo AND NOT coalesce(anulado, false) AND fecha_pago > p_fecha) THEN
      RAISE EXCEPTION 'Para abonar a capital, la fecha no puede ser anterior al último pago';
    END IF;
  END IF;

  IF v_mora + v_int > 0 THEN
    IF v_motivo IS NULL THEN RAISE EXCEPTION 'Escribe el motivo de la condonación'; END IF;
    v_sol := public._condonar_permitido(p_prestamo, v_mora, v_int);
    FOR a IN SELECT * FROM amortizacion WHERE prestamo_id = p_prestamo AND coalesce(saldo_total, 0) > 0 ORDER BY num_cuota FOR UPDATE LOOP
      EXIT WHEN v_mora + v_int <= 0;
      m := least(v_mora, round(coalesce(a.saldo_mora, 0), 2));
      i := CASE WHEN a.fecha_vencimiento <= v_lim THEN least(v_int, round(coalesce(a.saldo_interes, 0), 2)) ELSE 0 END;
      CONTINUE WHEN m + i <= 0;
      UPDATE amortizacion SET descuento_mora = coalesce(descuento_mora, 0) + m, descuento_interes = descuento_interes + i,
             saldo_mora = saldo_mora - m, saldo_interes = saldo_interes - i, saldo_total = saldo_total - m - i WHERE id = a.id;
      UPDATE amortizacion SET status = 'Pagada', fecha_pagada = p_fecha WHERE id = a.id AND saldo_total <= 0.009;
      v_desc := v_desc || jsonb_build_object('cuota_id', a.id, 'mora', m, 'interes', i);
      v_mora := v_mora - m; v_int := v_int - i;
    END LOOP;
    IF v_mora > 0 THEN RAISE EXCEPTION 'Los recargos que debe son menos de lo que quieres condonar'; END IF;
    IF v_int > 0 THEN RAISE EXCEPTION 'El interés que debe hoy es menos de lo que quieres condonar'; END IF;
  END IF;

  FOR a IN SELECT * FROM amortizacion WHERE prestamo_id = p_prestamo AND coalesce(saldo_total, 0) > 0 AND (v_modo IS NULL OR fecha_vencimiento <= v_lim) ORDER BY num_cuota FOR UPDATE LOOP
    EXIT WHEN v_resta <= 0;
    m := least(v_resta, round(coalesce(a.saldo_mora, 0), 2)); v_resta := v_resta - m;
    i := least(v_resta, round(coalesce(a.saldo_interes, 0), 2)); v_resta := v_resta - i;
    c := least(v_resta, round(coalesce(a.saldo_capital, 0), 2)); v_resta := v_resta - c;
    v_dist := v_dist || jsonb_build_object('cuotaId', a.id, 'mora', m, 'interes', i, 'capital', c);
  END LOOP;
  IF v_modo IS NOT NULL AND v_resta <= 0 THEN v_modo := NULL; END IF;
  IF v_modo IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('cuotaId', x.cuota_id, 'capital', x.capital)) FILTER (WHERE x.capital > 0), '[]'), coalesce(sum(x.capital), 0)
      INTO v_plan, v_cap FROM public._abono_plan(p_prestamo, v_lim, v_resta, v_modo) x;
    IF v_resta > v_cap + 0.009 THEN
      RAISE EXCEPTION 'Con % queda liquidado. Corrige el monto', public._integ_fmt(round(p_monto, 2) - v_resta + v_cap);
    END IF;
    v_dist := v_dist || v_plan;
  END IF;

  v_res := public._pagos_registrar_pago(p_prestamo, p_empresa, p_caja, p_cobrador, p_ruta, round(p_monto, 2), p_metodo, p_fecha, p_lat, p_lng, v_dist);
  v_pago := (v_res->>'pago_id')::uuid;
  UPDATE pagos SET descuentos = nullif(v_desc, '[]'), motivo_condonacion = CASE WHEN v_desc <> '[]' THEN v_motivo END,
         condonacion_solicitud_id = v_sol, excedente = v_modo WHERE id = v_pago;

  IF v_modo IS NOT NULL THEN
    -- El pago tomó ese capital como cuotas adelantadas: se regresa y se aplica como abono.
    UPDATE amortizacion z SET capital_pagado = z.capital_pagado - x.capital, saldo_capital = z.saldo_capital + x.capital, saldo_total = z.saldo_total + x.capital, fecha_pagada = NULL,
           status = CASE WHEN z.capital_pagado - x.capital + z.interes_pagado + z.mora_pagada > 0.009 THEN 'Parcial' ELSE 'Pendiente' END
      FROM jsonb_to_recordset(v_plan) AS x("cuotaId" uuid, capital numeric) WHERE z.id = x."cuotaId";
    PERFORM public._abono_aplicar(v_pago, p_prestamo, v_lim, v_resta, v_modo, p_fecha);
    PERFORM public.recalcular_mora(p_prestamo);
    IF NOT EXISTS (SELECT 1 FROM amortizacion WHERE prestamo_id = p_prestamo AND saldo_total > 0.009) THEN
      UPDATE prestamos SET estado = 'Liquidado' WHERE id = p_prestamo;
      v_res := v_res || '{"liquidado": true}';
    END IF;
  END IF;
  RETURN v_res;
END $$;

-- Qué pasaría con este cobro, sin guardar nada: lo que se debe hoy, lo que sobra y cada opción.
CREATE OR REPLACE FUNCTION public.cobro_opciones(p_prestamo uuid, p_monto numeric, p_fecha date DEFAULT NULL, p_mora numeric DEFAULT 0, p_interes numeric DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_lim date; v_mora numeric; v_int numeric; v_debe numeric; v_sobra numeric; v_cap numeric; v_op jsonb; v_sol jsonb;
BEGIN
  IF NOT public.tiene_permiso('pagos', 'agregar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo AND empresa_id = public._integ_empresa()) THEN
    RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501';
  END IF;
  PERFORM public._exigir_prestamo(p_prestamo);
  v_lim := public._abono_limite(p_prestamo, public._fecha_pago_permitida(coalesce(p_fecha, (now() AT TIME ZONE 'America/Mexico_City')::date)));
  SELECT coalesce(sum(round(saldo_mora, 2)), 0), coalesce(sum(round(saldo_interes, 2)) FILTER (WHERE fecha_vencimiento <= v_lim), 0),
         coalesce(sum(round(saldo_mora, 2) + round(saldo_interes, 2) + round(saldo_capital, 2)) FILTER (WHERE fecha_vencimiento <= v_lim), 0),
         coalesce(sum(round(saldo_capital, 2)) FILTER (WHERE fecha_vencimiento > v_lim), 0)
    INTO v_mora, v_int, v_debe, v_cap FROM amortizacion WHERE prestamo_id = p_prestamo AND coalesce(saldo_total, 0) > 0;
  v_debe := greatest(0, v_debe - least(v_mora, greatest(0, coalesce(p_mora, 0))) - least(v_int, greatest(0, coalesce(p_interes, 0))));
  v_sobra := greatest(0, round(coalesce(p_monto, 0), 2) - v_debe);

  IF v_sobra > 0.009 AND v_cap > 0 THEN
    WITH f AS (SELECT id, fecha_vencimiento AS fv, num_cuota AS n, round(saldo_capital, 2) + round(saldo_interes, 2) AS s,
                      sum(round(saldo_capital, 2) + round(saldo_interes, 2)) OVER (ORDER BY num_cuota) AS ac
                 FROM amortizacion WHERE prestamo_id = p_prestamo AND fecha_vencimiento > v_lim AND coalesce(saldo_total, 0) > 0),
    r AS (SELECT 'adelantar' AS modo, fv, n, greatest(0, least(s, ac - v_sobra)) AS queda, 0::numeric AS ahorro FROM f
          UNION ALL
          SELECT m.modo, f.fv, f.n, f.s - coalesce(x.capital + x.interes, 0), coalesce(x.interes, 0)
            FROM (VALUES ('menos_cuotas'), ('menor_cuota')) m(modo) CROSS JOIN f LEFT JOIN LATERAL public._abono_plan(p_prestamo, v_lim, v_sobra, m.modo) x ON x.cuota_id = f.id)
    SELECT jsonb_object_agg(t.modo, t.j) INTO v_op FROM (
      SELECT modo, jsonb_build_object('cuotas', count(*) FILTER (WHERE queda > 0.009), 'cubre', count(*) FILTER (WHERE queda <= 0.009), 'saldo', sum(queda), 'ahorro', sum(ahorro),
               'proxima', coalesce((array_agg(queda ORDER BY n) FILTER (WHERE queda > 0.009))[1], 0),
               -- La cuota que más se repite: la primera o la última pueden traer un resto.
               'cuota', coalesce(mode() WITHIN GROUP (ORDER BY queda) FILTER (WHERE queda > 0.009), 0),
               'termina', max(fv) FILTER (WHERE queda > 0.009)) AS j
        FROM r GROUP BY modo) t;
  END IF;

  SELECT to_jsonb(y) INTO v_sol FROM (
    SELECT s.id, s.estado, s.mora, s.interes, s.mora_toda, s.motivo FROM condonacion_solicitudes s
     WHERE s.prestamo_id = p_prestamo AND s.solicitada_por = auth.uid()
       AND ((s.estado = 'pendiente') OR s.id IN (SELECT id FROM public._condonacion_vigente(p_prestamo))) ORDER BY s.created_at DESC LIMIT 1) y;

  RETURN jsonb_build_object('debe', v_debe, 'sobra', v_sobra, 'mora', v_mora, 'interes', v_int, 'liquida', v_debe + v_cap, 'opciones', v_op,
    'abono', public._puede_abonar(), 'condonar', public.tiene_permiso('pagos', 'condonar'), 'tope', public._condonar_tope(p_prestamo), 'solicitud', v_sol);
END $$;

CREATE OR REPLACE FUNCTION public.condonacion_solicitar(p_prestamo uuid, p_mora numeric, p_interes numeric, p_motivo text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._integ_empresa(); v_id uuid; v_mora numeric; v_int numeric; v_cliente text; v_quien text; v_mot text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), '');
BEGIN
  IF NOT public.tiene_permiso('pagos', 'agregar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  SELECT c.nombre_completo INTO v_cliente FROM prestamos p JOIN clientes c ON c.id = p.cliente_id
   WHERE p.id = p_prestamo AND p.empresa_id = v_emp AND p.estado::text NOT IN ('Liquidado', 'Cancelado', 'Reestructurado');
  IF NOT FOUND THEN RAISE EXCEPTION 'El préstamo no existe o no acepta cambios' USING ERRCODE = '42501'; END IF;
  PERFORM public._exigir_prestamo(p_prestamo);
  IF v_mot IS NULL THEN RAISE EXCEPTION 'Escribe el motivo de la condonación'; END IF;
  p_mora := round(coalesce(p_mora, 0), 2); p_interes := round(coalesce(p_interes, 0), 2);
  IF p_mora < 0 OR p_interes < 0 OR p_mora + p_interes <= 0 THEN RAISE EXCEPTION 'Indica cuánto quieres condonar'; END IF;
  SELECT coalesce(sum(round(saldo_mora, 2)), 0), coalesce(sum(round(saldo_interes, 2)), 0) INTO v_mora, v_int FROM amortizacion WHERE prestamo_id = p_prestamo;
  IF p_mora > v_mora + 0.009 OR p_interes > v_int + 0.009 THEN RAISE EXCEPTION 'Es más de lo que debe de recargos o intereses'; END IF;
  INSERT INTO condonacion_solicitudes AS s (empresa_id, prestamo_id, solicitada_por, mora, interes, mora_toda, motivo)
  VALUES (v_emp, p_prestamo, auth.uid(), p_mora, p_interes, p_mora > 0 AND p_mora >= v_mora - 0.009, v_mot)
  ON CONFLICT (prestamo_id, solicitada_por) WHERE estado = 'pendiente'
  DO UPDATE SET mora = excluded.mora, interes = excluded.interes, mora_toda = excluded.mora_toda, motivo = excluded.motivo, created_at = now() RETURNING s.id INTO v_id;
  SELECT nombre_completo INTO v_quien FROM profiles WHERE id = auth.uid();
  INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link)
  SELECT v_emp, p.id, 'condonacion', 'Piden condonar ' || public._integ_fmt(p_mora + p_interes),
         format('%s pide condonar %s a %s: %s', coalesce(v_quien, 'Un cobrador'),
                concat_ws(' y ', CASE WHEN p_mora > 0 THEN public._integ_fmt(p_mora) || ' de recargos' END, CASE WHEN p_interes > 0 THEN public._integ_fmt(p_interes) || ' de interés' END), v_cliente, v_mot),
         '/prestamos/' || p_prestamo
    FROM profiles p WHERE p.empresa_id = v_emp AND coalesce(p.activo, true) AND p.id <> auth.uid()
     AND EXISTS (SELECT 1 FROM user_roles u WHERE u.user_id = p.id AND coalesce(
           (SELECT rp.allowed FROM role_permissions rp WHERE rp.role = u.role AND rp.module = 'pagos' AND rp.action = 'condonar' AND (rp.empresa_id = v_emp OR rp.empresa_id IS NULL)
             ORDER BY rp.empresa_id NULLS LAST LIMIT 1), u.role::text = 'admin'));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.condonacion_resolver(p_id uuid, p_aprobar boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s condonacion_solicitudes;
BEGIN
  IF NOT public.tiene_permiso('pagos', 'condonar') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM condonacion_solicitudes WHERE id = p_id AND empresa_id = public._integ_empresa() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La solicitud no existe' USING ERRCODE = '42501'; END IF;
  PERFORM public._exigir_prestamo(s.prestamo_id);
  IF s.estado <> 'pendiente' THEN RAISE EXCEPTION 'La solicitud ya fue %', s.estado; END IF;
  UPDATE condonacion_solicitudes SET estado = CASE WHEN p_aprobar THEN 'aprobada' ELSE 'rechazada' END, resuelta_por = auth.uid(), resuelta_en = now() WHERE id = p_id;
  INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link)
  SELECT s.empresa_id, s.solicitada_por, 'condonacion', CASE WHEN p_aprobar THEN 'Condonación autorizada' ELSE 'Condonación no autorizada' END,
         format('%s de %s.%s', public._integ_fmt(s.mora + s.interes), c.nombre_completo, CASE WHEN p_aprobar THEN ' Úsala en su próximo cobro, antes de 3 días' ELSE '' END), '/prestamos/' || s.prestamo_id
    FROM prestamos p JOIN clientes c ON c.id = p.cliente_id WHERE p.id = s.prestamo_id;
END $$;

-- Lo que espera autorización: de un crédito o de toda la empresa.
CREATE OR REPLACE FUNCTION public.condonaciones_pendientes(p_prestamo uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'prestamo', s.prestamo_id, 'cliente', c.nombre_completo, 'folio', p.id_prestamo, 'quien', f.nombre_completo,
           'mora', s.mora, 'interes', s.interes, 'motivo', s.motivo, 'fecha', s.created_at) ORDER BY s.created_at), '[]')
    FROM condonacion_solicitudes s JOIN prestamos p ON p.id = s.prestamo_id JOIN clientes c ON c.id = p.cliente_id LEFT JOIN profiles f ON f.id = s.solicitada_por
   WHERE s.empresa_id = public.get_user_empresa_id() AND s.estado = 'pendiente' AND public.tiene_permiso('pagos', 'condonar')
     AND (p_prestamo IS NULL OR s.prestamo_id = p_prestamo) AND public._prestamo_en_alcance(s.prestamo_id)
$$;

-- Lo condonado y el interés que se dejó de ganar por abonos a capital.
CREATE OR REPLACE FUNCTION public.condonaciones_reporte(p_desde date, p_hasta date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.tiene_permiso('reportes', 'ver') THEN RAISE EXCEPTION 'No tienes permiso para esta acción' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'prestamo', g.prestamo_id, 'fecha', g.fecha_pago, 'cliente', c.nombre_completo, 'folio', p.id_prestamo,
            'quien', coalesce(f.nombre_completo, 'Sistema'), 'autorizo', au.nombre_completo, 'mora', d.mora, 'interes', d.interes, 'total', d.mora + d.interes,
            'motivo', g.motivo_condonacion, 'abono', g.abono_capital, 'ahorro', g.interes_ahorrado, 'liquidacion', coalesce(g.liquidacion, false)) ORDER BY g.fecha_pago DESC, g.created_at DESC), '[]')
    FROM pagos g JOIN prestamos p ON p.id = g.prestamo_id JOIN clientes c ON c.id = p.cliente_id LEFT JOIN profiles f ON f.id = g.registrado_por
    LEFT JOIN condonacion_solicitudes s ON s.id = g.condonacion_solicitud_id LEFT JOIN profiles au ON au.id = s.resuelta_por
    CROSS JOIN LATERAL (SELECT coalesce(sum((e->>'mora')::numeric), 0) AS mora, coalesce(sum((e->>'interes')::numeric), 0) AS interes
                          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(g.descuentos) = 'array' THEN g.descuentos ELSE '[]'::jsonb END) e) d
   WHERE g.empresa_id = public.get_user_empresa_id() AND NOT coalesce(g.anulado, false) AND g.fecha_pago BETWEEN p_desde AND p_hasta
     AND (d.mora + d.interes > 0 OR g.abono_capital > 0) AND public._prestamo_en_alcance(g.prestamo_id));
END $$;

-- ── Cambios puntuales a las funciones que ya existen ──
DO $mig$
DECLARE
  x record; v_def text; v_f text;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    -- Recalcular un crédito: primero vuelve a lo pactado y después repite cada pago con su abono y su condonación.
    (1, 'rebuild_amortizacion', E'r_m numeric; r_i numeric; r_c numeric;', E'r_m numeric; r_i numeric; r_c numeric;\n  v_lim date; /*abono*/'),
    (2, 'rebuild_amortizacion', E'  UPDATE amortizacion SET\n    capital_pagado = 0, interes_pagado = 0,',
        E'  UPDATE amortizacion SET capital = capital + capital_abonado, interes = interes + interes_ahorrado, capital_interes = capital_interes + capital_abonado + interes_ahorrado,\n    capital_abonado = 0, interes_ahorrado = 0\n  WHERE prestamo_id = p_prestamo_id AND (capital_abonado <> 0 OR interes_ahorrado <> 0);\n\n  UPDATE amortizacion SET\n    capital_pagado = 0, interes_pagado = 0, /*pactado*/'),
    (3, 'rebuild_amortizacion', 'aplicado_capital, aplicado_interes, aplicado_mora FROM pagos', 'aplicado_capital, aplicado_interes, aplicado_mora, excedente, descuentos FROM pagos'),
    (4, 'rebuild_amortizacion', E't_m := 0; t_i := 0; t_c := 0;\n',
        E't_m := 0; t_i := 0; t_c := 0;\n    v_lim := CASE WHEN v_pago.excedente IS NOT NULL THEN public._abono_limite(p_prestamo_id, v_pago.fecha_pago) END;\n'
        || E'    IF NOT v_pago.liquidacion AND jsonb_typeof(v_pago.descuentos) = ''array'' THEN\n      UPDATE amortizacion a SET descuento_interes = a.descuento_interes + e.i, saldo_interes = a.saldo_interes - e.i, saldo_total = a.saldo_total - e.i,\n        status = CASE WHEN a.saldo_total - e.i <= 0.009 THEN ''Pagada'' ELSE a.status END, fecha_pagada = CASE WHEN a.saldo_total - e.i <= 0.009 THEN v_pago.fecha_pago END\n'
        || E'      FROM (SELECT am.id, least(am.saldo_interes, (d->>''interes'')::numeric) AS i FROM jsonb_array_elements(v_pago.descuentos) d JOIN amortizacion am ON am.id = (d->>''cuota_id'')::uuid) e\n      WHERE a.id = e.id AND a.prestamo_id = p_prestamo_id AND NOT a.pagada_inicial AND e.i > 0;\n    END IF;\n'),
    (5, 'rebuild_amortizacion', E'NOT pagada_inicial AND saldo_total > 0.009\n      ORDER BY num_cuota', E'NOT pagada_inicial AND saldo_total > 0.009 AND (v_lim IS NULL OR fecha_vencimiento <= v_lim)\n      ORDER BY num_cuota'),
    (6, 'rebuild_amortizacion', 'descuento_interes = v_cuota.saldo_interes - v_i,', 'descuento_interes = descuento_interes + v_cuota.saldo_interes - v_i,'),
    (7, 'rebuild_amortizacion', E'    IF NOT v_pago.liquidacion THEN\n      UPDATE pagos SET aplicado_mora', E'    IF v_lim IS NOT NULL THEN t_c := t_c + public._abono_aplicar(v_pago.id, p_prestamo_id, v_lim, v_resto, v_pago.excedente, v_pago.fecha_pago); END IF;\n\n    IF NOT v_pago.liquidacion THEN\n      UPDATE pagos SET aplicado_mora'),
    -- Cobrar: con opciones va por su propio camino; el descuento de mora de antes también pide permiso.
    (8, 'registrar_pago_completo', E'  IF p_distribution IS NOT NULL AND jsonb_typeof(p_distribution) = ''array'' AND EXISTS (',
        E'  /*opciones*/ IF jsonb_typeof(p_descuentos) = ''object'' THEN\n    RETURN public._cobro_con_opciones(p_prestamo_id, v_emp, p_caja_id, p_cobrador_id, p_ruta_id, p_monto, p_metodo, p_fecha_pago, p_gps_lat, p_gps_lng, p_descuentos);\n  END IF;\n\n  IF p_distribution IS NOT NULL AND jsonb_typeof(p_distribution) = ''array'' AND EXISTS ('),
    (9, 'registrar_pago_completo', E'THEN RAISE EXCEPTION ''Descuentos inválidos''; END IF;', E'THEN RAISE EXCEPTION ''Descuentos inválidos''; END IF;\n    PERFORM public._condonar_permitido(p_prestamo_id, (SELECT sum(greatest(0, (e->>''monto'')::numeric)) FROM jsonb_array_elements(p_descuentos) e), 0);'),
    -- Liquidar condonando: permiso y motivo.
    (10, 'liquidar_prestamo', E'  v_descs jsonb := ''[]''::jsonb;\n', E'  v_descs jsonb := ''[]''::jsonb;\n  v_motivo text := nullif(btrim(left(coalesce(p_nota, ''''), 500)), '''');\n  v_sol uuid;\n'),
    (11, 'liquidar_prestamo', 'descuento_interes = GREATEST(0, s_int - i_apl),', 'descuento_interes = descuento_interes + GREATEST(0, s_int - i_apl),'),
    (12, 'liquidar_prestamo', E'THEN RAISE EXCEPTION ''El préstamo no tiene saldo por liquidar''; END IF;',
        E'THEN RAISE EXCEPTION ''El préstamo no tiene saldo por liquidar''; END IF;\n  IF v_cond > 0.009 THEN\n    SELECT public._condonar_permitido(p.id, sum((e->>''mora'')::numeric), sum((e->>''interes'')::numeric)) INTO v_sol FROM jsonb_array_elements(v_descs) e;\n    IF v_motivo IS NULL THEN RAISE EXCEPTION ''Escribe el motivo de la condonación''; END IF;\n    IF v_motivo LIKE ''Liquidación%'' THEN v_motivo := NULL; END IF; -- nota automática de la app anterior\n  END IF;'),
    (13, 'liquidar_prestamo', E'  v_nota := nullif(btrim(left(coalesce(p_nota, ''''), 500)), '''');', E'  v_nota := CASE WHEN v_cond <= 0.009 OR v_motivo IS NULL THEN nullif(btrim(left(coalesce(p_nota, ''''), 500)), '''') END;'),
    (14, 'liquidar_prestamo', E'  UPDATE public.prestamos SET notas = v_nota WHERE id = p.id;', E'  IF v_cond > 0.009 AND v_motivo IS NOT NULL THEN v_nota := v_nota || '' · Motivo: '' || v_motivo; END IF;\n  UPDATE public.prestamos SET notas = v_nota WHERE id = p.id;'),
    (15, 'liquidar_prestamo', 'UPDATE public.pagos SET liquidacion = true, descuentos = nullif(v_descs, ''[]''::jsonb) WHERE', 'UPDATE public.pagos SET liquidacion = true, descuentos = nullif(v_descs, ''[]''::jsonb), condonacion_solicitud_id = v_sol, motivo_condonacion = CASE WHEN v_cond > 0.009 THEN v_motivo END WHERE'),
    -- Lo abonado a capital no salió de las cuotas que quedan.
    (16, '_credito_al', 'sum(coalesce(x.aplicado_capital, 0) + coalesce(x.aplicado_interes, 0))', 'sum(coalesce(x.aplicado_capital, 0) - coalesce(x.abono_capital, 0) + coalesce(x.aplicado_interes, 0))'),
    (17, 'dashboard_kpis', 'sum(coalesce(a.capital_pagado, 0)) AS cp', 'sum(coalesce(a.capital_pagado, 0) + coalesce(a.capital_abonado, 0)) AS cp'),
    (18, '_cli_inicio', 'sum(coalesce(z.capital_pagado, 0) + coalesce(z.interes_pagado, 0)', 'sum(coalesce(z.capital_pagado, 0) + coalesce(z.capital_abonado, 0) + coalesce(z.interes_pagado, 0)'),
    (19, '_recibo_datos', E'    ''descuento'', (SELECT', E'    ''abono'', pg.abono_capital, ''abono_modo'', pg.excedente, ''ahorro'', pg.interes_ahorrado,\n    ''descuento'', (SELECT'),
    (20, '_recibo_grupo', E'    ''descuento'', 0,', E'    ''descuento'', 0, ''abono'', 0, ''ahorro'', 0,')
  ) AS t(orden, f, viejo, nuevo) ORDER BY orden LOOP
    v_def := pg_get_functiondef((SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = x.f));
    CONTINUE WHEN position(x.nuevo IN v_def) > 0;
    IF position(x.viejo IN v_def) = 0 THEN RAISE EXCEPTION 'La función % no es la esperada (cambio %)', x.f, x.orden; END IF;
    EXECUTE replace(v_def, x.viejo, x.nuevo);
  END LOOP;

  FOREACH v_f IN ARRAY ARRAY['_abono_limite', '_abono_plan', '_abono_aplicar', '_puede_abonar', '_condonar_tope', '_condonacion_vigente', '_condonar_permitido', '_cobro_con_opciones'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', (SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = v_f));
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', (SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = v_f));
  END LOOP;
  FOREACH v_f IN ARRAY ARRAY['cobro_opciones', 'condonacion_solicitar', 'condonacion_resolver', 'condonaciones_pendientes', 'condonaciones_reporte'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', (SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = v_f));
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', (SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = v_f));
  END LOOP;
END $mig$;
