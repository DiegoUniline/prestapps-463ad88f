-- Hades: WhatsApp oficial y cobros con link de pago (Stripe) por empresa, comprobante de pago
-- creado en el servidor y pagos en línea aplicados una sola vez. Se puede aplicar más de una vez.
-- La llave de Hades y el secreto de sus avisos viven solo en las Edge Functions, nunca aquí.

-- ── 1. Vínculo de cada empresa con Hades ─────────────────────────
CREATE TABLE IF NOT EXISTS public.hades_config (
  empresa_id         uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  perfil_id          text UNIQUE,
  wa_conexion_id     text UNIQUE,
  wa_numero          text,
  wa_estado          text,
  plantillas         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {nombre: estado en Meta}
  stripe_conexion_id text UNIQUE,
  stripe_estado      text,
  caja_id            uuid REFERENCES public.cajas(id) ON DELETE SET NULL,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.hades_config.caja_id IS 'Caja donde entran los pagos en línea';

-- Último mensaje que escribió cada cliente: WhatsApp solo permite texto libre 24 h después.
CREATE TABLE IF NOT EXISTS public.hades_contactos (
  empresa_id      uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefono        text NOT NULL,
  ultimo_entrante timestamptz NOT NULL,
  PRIMARY KEY (empresa_id, telefono)
);

-- ── 2. Cobros en línea ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cobros_linea (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id  uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  prestamo_id uuid REFERENCES public.prestamos(id) ON DELETE SET NULL,
  cuota_id    uuid,
  monto       numeric NOT NULL CHECK (monto > 0),
  concepto    text NOT NULL,
  conexion_id text NOT NULL,
  cobro_id    text UNIQUE,
  link        text,
  estado      text NOT NULL DEFAULT 'creando',
  pago_id     uuid UNIQUE,          -- sin FK: si se borra el pago, el cobro no se vuelve a aplicar
  revisar     text,                 -- motivo por el que una persona debe revisarlo
  verificado_at timestamptz,        -- última consulta a Hades (orden de la revisión periódica)
  creado_por  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  pagado_at   timestamptz,
  CONSTRAINT cobros_linea_estado_chk CHECK (estado IN ('creando', 'pendiente', 'pagado', 'cancelado', 'error'))
);
-- Un solo link abierto por préstamo: dos links vivos permitirían pagar doble.
CREATE UNIQUE INDEX IF NOT EXISTS cobros_linea_abierto_uq ON public.cobros_linea (prestamo_id)
  WHERE estado IN ('creando', 'pendiente');
CREATE INDEX IF NOT EXISTS cobros_linea_empresa_idx ON public.cobros_linea (empresa_id, created_at DESC);

-- La empresa solo consulta; escriben las Edge Functions.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hades_config', 'hades_contactos', 'cobros_linea'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;
GRANT SELECT ON public.hades_config, public.cobros_linea TO authenticated;
DROP POLICY IF EXISTS hades_config_select ON public.hades_config;
CREATE POLICY hades_config_select ON public.hades_config FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id()));
-- El subselect respeta la RLS de prestamos: cada quien ve los cobros de su cartera.
DROP POLICY IF EXISTS cobros_linea_select ON public.cobros_linea;
CREATE POLICY cobros_linea_select ON public.cobros_linea FOR SELECT TO authenticated
  USING (empresa_id = (SELECT public.get_user_empresa_id())
         AND ((SELECT public.has_role(auth.uid(), 'admin'::public.app_role))
              OR prestamo_id IN (SELECT id FROM public.prestamos)));

-- ── 3. Comprobante de pago en la cola de WhatsApp ────────────────
-- El cliente no tiene permiso de escribir estas columnas (los GRANT de la cola son por columna).
ALTER TABLE public.whatsapp_cola ADD COLUMN IF NOT EXISTS pago_id uuid;
ALTER TABLE public.whatsapp_cola ADD COLUMN IF NOT EXISTS datos jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_cola_pago_uq ON public.whatsapp_cola (pago_id) WHERE pago_id IS NOT NULL;
COMMENT ON COLUMN public.whatsapp_cola.datos IS 'Del servidor: {plantilla, variables, recibo} para armar el mensaje';
-- Id del mensaje en WhatsApp: permite marcar como error un envío que Meta no entregó.
ALTER TABLE public.whatsapp_log ADD COLUMN IF NOT EXISTS mensaje_id text;
CREATE INDEX IF NOT EXISTS whatsapp_log_mensaje_idx ON public.whatsapp_log (mensaje_id) WHERE mensaje_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public._recibo_datos(p_pago_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'empresa', e.nombre, 'empresa_telefono', e.telefono, 'empresa_direccion', e.direccion, 'simbolo', e.moneda_simbolo,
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
$$;

-- Corre al confirmar la transacción del pago, con saldos y descuentos ya definitivos. Un error
-- aquí se registra y nunca deshace el pago.
CREATE OR REPLACE FUNCTION public.trg_encolar_recibo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  r jsonb;
  m record;
  v_msg text;
  v_monto text;
  v_saldo text;
  v_prox text;
BEGIN
  -- Pagos con historia (cargas o respaldos de otro sistema): el cliente ya recibió su comprobante.
  IF NEW.created_at < now() - interval '1 hour' THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = NEW.empresa_id AND activo AND enviar_recibo_pago)
     OR NOT EXISTS (SELECT 1 FROM pagos WHERE id = NEW.id AND NOT coalesce(anulado, false)) THEN
    RETURN NULL;
  END IF;
  r := public._recibo_datos(NEW.id);
  IF length(coalesce(r->>'telefono', '')) < 6 THEN RETURN NULL; END IF;

  -- Sin símbolo: las plantillas de la empresa ya lo traen escrito.
  v_monto := ltrim(public._integ_fmt((r->>'monto')::numeric), '$');
  v_saldo := ltrim(public._integ_fmt((r->>'saldo')::numeric), '$');
  v_prox := coalesce(r->>'proxima_fecha', 'sin pagos pendientes');
  SELECT nullif(btrim(mensaje), '') INTO v_msg FROM whatsapp_templates
   WHERE empresa_id = NEW.empresa_id AND tipo = 'recibo_pago' AND activo LIMIT 1;
  v_msg := coalesce(v_msg, E'✅ *Recibo de Pago*\n\nHola {cliente}, confirmamos tu pago por *${monto_recibido}*.\n\nFolio: {folio}\nMétodo: {metodo_pago}\nCuotas pagadas: {cuota_num}\nSaldo restante: ${saldo_restante}\nPróximo vencimiento: {proxima_cuota}\n\n¡Gracias por tu pago!');
  FOR m IN SELECT * FROM (VALUES
      ('{monto_recibido}', v_monto), ('{folio}', r->>'folio'),
      ('{metodo_pago}', r->>'metodo'), ('{cuota_num}', (r->>'cuotas_pagadas') || ' de ' || (r->>'num_cuotas')),
      ('{saldo_restante}', v_saldo), ('{proxima_cuota}', v_prox), ('{cliente}', r->>'cliente')) v(k, val)
  LOOP v_msg := replace(v_msg, m.k, coalesce(m.val, '')); END LOOP;

  INSERT INTO whatsapp_cola (empresa_id, telefono, tipo, mensaje, referencia_id, pago_id, datos, creado_por)
  VALUES (NEW.empresa_id, r->>'telefono', 'recibo', v_msg, NEW.prestamo_id, NEW.id,
          jsonb_build_object('plantilla', 'finamec_recibo_pago', 'recibo', r, 'variables', jsonb_build_array(
            r->>'cliente', r->>'empresa', (r->>'simbolo') || v_monto, r->>'folio',
            r->>'metodo', (r->>'simbolo') || v_saldo, v_prox)), NEW.registrado_por)
  ON CONFLICT (pago_id) WHERE pago_id IS NOT NULL DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Recibo del pago % no encolado: %', NEW.id, SQLERRM;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS pagos_recibo_whatsapp ON public.pagos;
CREATE CONSTRAINT TRIGGER pagos_recibo_whatsapp AFTER INSERT ON public.pagos
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trg_encolar_recibo();

-- Una pestaña abierta con la versión anterior de la app todavía manda su propio recibo: se descarta
-- si el servidor ya encoló el de ese pago. Los reenvíos manuales llevan otro texto y sí pasan.
CREATE OR REPLACE FUNCTION public.trg_recibo_duplicado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.mensaje LIKE '✅ Recibo de pago %' AND EXISTS (
       SELECT 1 FROM whatsapp_cola WHERE empresa_id = NEW.empresa_id AND referencia_id = NEW.referencia_id
          AND pago_id IS NOT NULL AND created_at > now() - interval '10 minutes') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS whatsapp_cola_recibo_duplicado ON public.whatsapp_cola;
CREATE TRIGGER whatsapp_cola_recibo_duplicado BEFORE INSERT ON public.whatsapp_cola
  FOR EACH ROW WHEN (NEW.pago_id IS NULL AND NEW.tipo = 'recibo') EXECUTE FUNCTION public.trg_recibo_duplicado();

-- ── 4. Aplicar un cobro pagado ───────────────────────────────────
-- Deja el motivo a la vista y avisa a los administradores (una vez por motivo).
CREATE OR REPLACE FUNCTION public.cobro_linea_revisar(p_id uuid, p_motivo text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c public.cobros_linea;
BEGIN
  UPDATE cobros_linea SET revisar = left(p_motivo, 500)
   WHERE id = p_id AND revisar IS DISTINCT FROM left(p_motivo, 500) RETURNING * INTO c;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.notif_emit_admins(c.empresa_id, 'pago_en_linea', 'Revisa un pago en línea',
                                   c.concepto || ': ' || c.revisar, '/prestamos/' || c.prestamo_id);
END $$;

-- Registra el pago de un cobro que Hades confirmó. Se puede llamar las veces que sea: el candado
-- de la fila y pago_id garantizan un solo pago. Si no se puede aplicar, el cobro queda como pagado
-- con el motivo en "revisar" (el dinero ya entró a la cuenta de la empresa).
CREATE OR REPLACE FUNCTION public.cobro_linea_aplicar(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  c public.cobros_linea;
  p public.prestamos;
  a public.amortizacion;
  v_caja uuid;
  v_resta numeric;
  v_mora numeric;
  v_int numeric;
  v_cap numeric;
  v_dist jsonb := '[]'::jsonb;
  v_pago uuid;
BEGIN
  SELECT * INTO c FROM cobros_linea WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El cobro no existe'; END IF;
  IF c.pago_id IS NOT NULL THEN
    RETURN jsonb_build_object('pago_id', c.pago_id, 'repetido', true);
  END IF;
  UPDATE cobros_linea SET estado = 'pagado', pagado_at = coalesce(pagado_at, now()) WHERE id = c.id;

  BEGIN
    SELECT * INTO p FROM prestamos WHERE id = c.prestamo_id AND empresa_id = c.empresa_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'el préstamo ya no existe'; END IF;
    IF p.estado IN ('Liquidado', 'Cancelado', 'Reestructurado') THEN
      RAISE EXCEPTION 'el préstamo ya está %', lower(p.estado::text);
    END IF;
    SELECT ca.id INTO v_caja FROM hades_config h JOIN cajas ca ON ca.id = h.caja_id AND ca.empresa_id = c.empresa_id
     WHERE h.empresa_id = c.empresa_id;
    IF v_caja IS NULL THEN RAISE EXCEPTION 'falta elegir la caja de los pagos en línea'; END IF;

    -- Primero la cuota del link y después las demás en orden; en cada una mora, interés y capital.
    v_resta := round(c.monto, 2);
    FOR a IN SELECT * FROM amortizacion WHERE prestamo_id = p.id AND coalesce(saldo_total, 0) > 0
              ORDER BY (id IS NOT DISTINCT FROM c.cuota_id) DESC, num_cuota FOR UPDATE
    LOOP
      EXIT WHEN v_resta <= 0;
      v_mora := least(v_resta, round(coalesce(a.saldo_mora, 0), 2));            v_resta := v_resta - v_mora;
      v_int := least(v_resta, round(coalesce(a.saldo_interes, 0), 2));          v_resta := v_resta - v_int;
      v_cap := least(v_resta, round(coalesce(a.saldo_capital, 0), 2));          v_resta := v_resta - v_cap;
      v_dist := v_dist || jsonb_build_object('cuotaId', a.id, 'mora', v_mora, 'interes', v_int, 'capital', v_cap);
    END LOOP;
    IF v_resta >= round(c.monto, 2) THEN RAISE EXCEPTION 'el préstamo no tiene saldo pendiente'; END IF;

    -- Sin cobrador: nadie tiene ese dinero en la mano ni genera comisión por él.
    v_pago := (public._pagos_registrar_pago(p.id, c.empresa_id, v_caja, NULL, p.ruta_id, round(c.monto, 2) - v_resta,
                 'Pago en línea', (now() AT TIME ZONE 'America/Mexico_City')::date, NULL, NULL, v_dist)->>'pago_id')::uuid;
    IF v_pago IS NULL THEN RAISE EXCEPTION 'no se obtuvo el pago registrado'; END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.cobro_linea_revisar(c.id, format('El cliente pagó %s en línea y no se pudo aplicar: %s',
                                                    public._integ_fmt(c.monto), SQLERRM));
    RETURN jsonb_build_object('pago_id', NULL, 'error', SQLERRM);
  END;

  UPDATE cobros_linea SET pago_id = v_pago, revisar = NULL WHERE id = c.id;
  IF v_resta > 0 THEN
    PERFORM public.cobro_linea_revisar(c.id, format('El cliente pagó %s de más en línea', public._integ_fmt(v_resta)));
  END IF;
  RETURN jsonb_build_object('pago_id', v_pago, 'sobrante', v_resta);
END $$;

REVOKE ALL ON FUNCTION public._recibo_datos(uuid), public.trg_encolar_recibo(), public.trg_recibo_duplicado(),
  public.cobro_linea_revisar(uuid, text), public.cobro_linea_aplicar(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cobro_linea_revisar(uuid, text), public.cobro_linea_aplicar(uuid) TO service_role;
