-- App del cliente (/c/<empresa>): ve sus préstamos, paga, mueve su visita y pide renovación.
-- El cliente entra con un código por WhatsApp y nunca toca tablas: todo pasa por cli_app con su token.

CREATE TABLE IF NOT EXISTS public.app_cliente (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  contratada boolean NOT NULL DEFAULT false,
  precio numeric CHECK (precio >= 0),
  activa boolean NOT NULL DEFAULT false,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'),
  color text NOT NULL DEFAULT '#D90D45' CHECK (color ~ '^#[0-9A-F]{6}$'),
  banco text, titular text, cuenta text,
  whatsapp text,
  visitas boolean NOT NULL DEFAULT true,
  dias_mover integer NOT NULL DEFAULT 7 CHECK (dias_mover BETWEEN 0 AND 30),
  renovar boolean NOT NULL DEFAULT true,
  planes uuid[] NOT NULL DEFAULT '{}',
  niveles jsonb NOT NULL DEFAULT '[{"nombre":"Bronce","pagos":0,"monto":null},{"nombre":"Plata","pagos":12,"monto":null},{"nombre":"Oro","pagos":24,"monto":null}]',
  -- De aquí sale la clave diaria del cobrador; nunca se entrega.
  secreto text NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
/* codigo_hash null: el teléfono no es de un cliente. Se responde lo mismo para no revelar quién lo es. */
CREATE TABLE IF NOT EXISTS public.cli_codigos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefono text NOT NULL, codigo_hash text, ip text,
  intentos integer NOT NULL DEFAULT 0, usado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cli_codigos_tel ON public.cli_codigos (empresa_id, telefono, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cli_codigos_fecha ON public.cli_codigos (created_at);
CREATE TABLE IF NOT EXISTS public.cli_sesiones (
  token_hash text PRIMARY KEY,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefono text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), usado_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cli_sesiones_tel ON public.cli_sesiones (empresa_id, telefono);
CREATE TABLE IF NOT EXISTS public.cli_ajustes (
  cliente_id uuid PRIMARY KEY REFERENCES public.clientes(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  hora integer CHECK (hora IN (10, 12, 16, 18)),
  invitado_at timestamptz, entro_at timestamptz, visto_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_cli_ajustes_emp ON public.cli_ajustes (empresa_id);
CREATE TABLE IF NOT EXISTS public.cli_transferencias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  telefono text NOT NULL,
  monto numeric NOT NULL CHECK (monto > 0),
  reparto jsonb NOT NULL,
  foto text NOT NULL UNIQUE,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
  motivo text, pago_id uuid, revisado_por uuid, revisado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cli_transferencias ON public.cli_transferencias (empresa_id, estado, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cli_transferencias_cli ON public.cli_transferencias (cliente_id);

/* Un solo cobro con tarjeta para varios préstamos: [{prestamo, monto}]. */
ALTER TABLE public.cobros_linea ADD COLUMN IF NOT EXISTS reparto jsonb;
ALTER TABLE public.cobros_linea ADD COLUMN IF NOT EXISTS cliente_telefono text;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_cliente', 'cli_codigos', 'cli_sesiones', 'cli_ajustes', 'cli_transferencias'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.%I FROM public, anon, authenticated; GRANT ALL ON public.%I TO service_role', t, t, t);
  END LOOP;
END $$;

/* ───────────── Piezas ───────────── */

CREATE OR REPLACE FUNCTION public._cli_hash(p_token text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

/* La misma clave la ven el cliente y su cobrador; cambia cada día. */
CREATE OR REPLACE FUNCTION public._cli_clave(p_emp uuid, p_cliente uuid, p_dia date) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT lpad((('x' || left(public._cli_hash(a.secreto || p_cliente || p_dia), 7))::bit(28)::int % 10000)::text, 4, '0') FROM app_cliente a WHERE a.empresa_id = p_emp
$$;

/* CLABE (18) o tarjeta (16) con su dígito verificador: un número mal escrito manda el dinero a otro. */
CREATE OR REPLACE FUNCTION public._cuenta_valida(p text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p ~ '^\d{18}$' THEN (10 - (SELECT sum(substr(p, i, 1)::int * (ARRAY[3, 7, 1])[1 + (i - 1) % 3] % 10) FROM generate_series(1, 17) i) % 10) % 10 = right(p, 1)::int
    WHEN p ~ '^\d{16}$' THEN (SELECT sum(CASE WHEN i % 2 = 1 THEN d * 2 - CASE WHEN d > 4 THEN 9 ELSE 0 END ELSE d END) FROM (SELECT i, substr(p, i, 1)::int d FROM generate_series(1, 16) i) z) % 10 = 0
    ELSE false END
$$;

/* Lo que ve el cobrador de un cliente que usa la app: la clave de hoy y a qué hora prefiere. Solo de su cartera. */
CREATE OR REPLACE FUNCTION public._cli_ruta(p_cliente uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('clave', public._cli_clave(j.empresa_id, j.cliente_id, (now() AT TIME ZONE 'America/Mexico_City')::date), 'hora', j.hora)
    FROM cli_ajustes j JOIN app_cliente a ON a.empresa_id = j.empresa_id AND a.contratada AND a.activa AND a.visitas
   WHERE j.cliente_id = p_cliente AND j.entro_at IS NOT NULL AND j.empresa_id = (SELECT public.get_user_empresa_id())
     AND EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = p_cliente AND public._prestamo_en_alcance(p.id))
$$;
DO $$ DECLARE d text := pg_get_functiondef('public.ruta_hoy(uuid,uuid)'::regprocedure); BEGIN
  IF position('_cli_ruta' IN d) = 0 THEN
    IF position($q$'encargo', CASE WHEN enc.a_id$q$ IN d) = 0 THEN RAISE EXCEPTION 'ruta_hoy cambió: revisa dónde va la clave'; END IF;
    EXECUTE replace(d, $q$'encargo', CASE WHEN enc.a_id$q$, $q$'app', public._cli_ruta(p.cliente_id), 'encargo', CASE WHEN enc.a_id$q$);
  END IF;
END $$;

/* Revisa que cada parte sea de un préstamo de estos clientes y no pase de lo que debe. */
CREATE OR REPLACE FUNCTION public._cli_reparto(p_emp uuid, p_clientes uuid[], p_reparto jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record; v jsonb := '[]'; v_debe numeric;
BEGIN
  IF jsonb_typeof(p_reparto) IS DISTINCT FROM 'array' OR jsonb_array_length(p_reparto) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Elige qué quieres pagar'; END IF;
  FOR x IN SELECT y.prestamo, round(sum(y.monto), 2) AS monto FROM jsonb_to_recordset(p_reparto) AS y(prestamo uuid, monto numeric) GROUP BY 1 ORDER BY 1 LOOP
    IF NOT coalesce(x.monto > 0, false) THEN RAISE EXCEPTION 'El monto debe ser mayor a cero'; END IF;
    SELECT sum(a.saldo_total) INTO v_debe FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0
     WHERE p.id = x.prestamo AND p.empresa_id = p_emp AND p.cliente_id = ANY (p_clientes) AND p.estado::text IN ('Activo', 'Al día', 'Vencido');
    IF coalesce(v_debe, 0) <= 0 THEN RAISE EXCEPTION 'Este préstamo ya no se puede pagar aquí. Actualiza la pantalla.'; END IF;
    IF x.monto > round(v_debe, 2) THEN RAISE EXCEPTION 'Solo debes % de ese préstamo. Actualiza la pantalla.', public._integ_fmt(v_debe); END IF;
    v := v || jsonb_build_object('prestamo', x.prestamo, 'monto', x.monto);
  END LOOP;
  RETURN v;
END $$;

/* Registra un pago repartido. En cada préstamo: por cuota, primero mora, luego interés y capital. Lo que no cabe se devuelve en "sobra". */
CREATE OR REPLACE FUNCTION public._cli_aplicar(p_emp uuid, p_reparto jsonb, p_caja uuid, p_metodo text, p_fecha date) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x record; p prestamos; a amortizacion; v_resta numeric; m numeric; i numeric; c numeric; v_dist jsonb; v_pago uuid; v_pagos uuid[] := '{}'; v_sobra numeric := 0;
BEGIN
  FOR x IN SELECT * FROM jsonb_to_recordset(p_reparto) AS y(prestamo uuid, monto numeric) ORDER BY prestamo LOOP
    SELECT * INTO p FROM prestamos WHERE id = x.prestamo AND empresa_id = p_emp FOR UPDATE;
    v_resta := round(x.monto, 2);
    v_dist := '[]';
    IF p.id IS NOT NULL AND p.estado::text NOT IN ('Liquidado', 'Cancelado', 'Reestructurado') THEN
      FOR a IN SELECT * FROM amortizacion WHERE prestamo_id = p.id AND status IS DISTINCT FROM 'Pagada' AND coalesce(saldo_total, 0) > 0 ORDER BY num_cuota FOR UPDATE LOOP
        EXIT WHEN v_resta <= 0;
        m := least(v_resta, round(coalesce(a.saldo_mora, 0), 2)); v_resta := v_resta - m;
        i := least(v_resta, round(coalesce(a.saldo_interes, 0), 2)); v_resta := v_resta - i;
        c := least(v_resta, round(coalesce(a.saldo_capital, 0), 2)); v_resta := v_resta - c;
        v_dist := v_dist || jsonb_build_object('cuotaId', a.id, 'mora', m, 'interes', i, 'capital', c);
      END LOOP;
    END IF;
    IF v_resta < round(x.monto, 2) THEN
      -- Sin cobrador: nadie tiene ese dinero en la mano.
      v_pago := (public._pagos_registrar_pago(p.id, p_emp, p_caja, NULL, p.ruta_id, round(x.monto, 2) - v_resta, p_metodo, p_fecha, NULL, NULL, v_dist)->>'pago_id')::uuid;
      IF v_pago IS NULL THEN RAISE EXCEPTION 'no se obtuvo el pago registrado'; END IF;
      v_pagos := v_pagos || v_pago;
    END IF;
    v_sobra := v_sobra + v_resta;
  END LOOP;
  IF cardinality(v_pagos) > 1 THEN UPDATE pagos SET grupo_id = v_pagos[1] WHERE id = ANY (v_pagos); END IF;
  RETURN jsonb_build_object('pagos', to_jsonb(v_pagos), 'sobra', v_sobra);
END $$;

/* Tarjeta: un cobro con reparto usa _cli_aplicar; los links de siempre siguen igual. */
DO $$ BEGIN
  IF to_regprocedure('public._cobro_linea_aplicar_uno(uuid)') IS NULL THEN
    ALTER FUNCTION public.cobro_linea_aplicar(uuid) RENAME TO _cobro_linea_aplicar_uno;
  ELSIF position('_cobro_linea_aplicar_uno' IN pg_get_functiondef('public.cobro_linea_aplicar(uuid)'::regprocedure)) = 0 THEN
    -- Se volvió a crear la original: se conserva la más reciente.
    DROP FUNCTION public._cobro_linea_aplicar_uno(uuid);
    ALTER FUNCTION public.cobro_linea_aplicar(uuid) RENAME TO _cobro_linea_aplicar_uno;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.cobro_linea_aplicar(p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE c cobros_linea; v_caja uuid; r jsonb;
BEGIN
  SELECT * INTO c FROM cobros_linea WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El cobro no existe'; END IF;
  IF c.reparto IS NULL THEN RETURN public._cobro_linea_aplicar_uno(p_id); END IF;
  IF c.pago_id IS NOT NULL THEN RETURN jsonb_build_object('pago_id', c.pago_id, 'repetido', true); END IF;
  UPDATE cobros_linea SET estado = 'pagado', pagado_at = coalesce(pagado_at, now()) WHERE id = c.id;
  BEGIN
    SELECT ca.id INTO v_caja FROM hades_config h JOIN cajas ca ON ca.id = h.caja_id AND ca.empresa_id = c.empresa_id WHERE h.empresa_id = c.empresa_id;
    IF v_caja IS NULL THEN RAISE EXCEPTION 'falta elegir la caja de los pagos en línea'; END IF;
    r := public._cli_aplicar(c.empresa_id, c.reparto, v_caja, 'Pago en línea', (now() AT TIME ZONE 'America/Mexico_City')::date);
    IF jsonb_array_length(r->'pagos') = 0 THEN RAISE EXCEPTION 'el préstamo no tiene saldo pendiente'; END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.cobro_linea_revisar(c.id, format('El cliente pagó %s en línea y no se pudo aplicar: %s', public._integ_fmt(c.monto), SQLERRM));
    RETURN jsonb_build_object('pago_id', NULL, 'error', SQLERRM);
  END;
  UPDATE cobros_linea SET pago_id = (r->'pagos'->>0)::uuid, revisar = NULL WHERE id = c.id;
  IF (r->>'sobra')::numeric > 0 THEN
    PERFORM public.cobro_linea_revisar(c.id, format('El cliente pagó %s de más en línea', public._integ_fmt((r->>'sobra')::numeric)));
  END IF;
  RETURN jsonb_build_object('pago_id', r->'pagos'->>0, 'sobrante', (r->>'sobra')::numeric);
END $$;

/* ¿El link con reparto todavía cabe en lo que debe? Si no, se cancela para que no pague de más. */
CREATE OR REPLACE FUNCTION public.cobro_linea_cabe(p_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN c.reparto IS NULL THEN coalesce((SELECT a.saldo_total FROM amortizacion a WHERE a.id = c.cuota_id), 0) >= c.monto - 0.009
    ELSE NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(c.reparto) AS y(prestamo uuid, monto numeric) JOIN prestamos p ON p.id = y.prestamo
           WHERE p.estado::text IN ('Liquidado', 'Cancelado', 'Reestructurado')
              OR coalesce((SELECT sum(a.saldo_total) FROM amortizacion a WHERE a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada'), 0) < y.monto - 0.009) END
    FROM cobros_linea c WHERE c.id = p_id
$$;

/* ───────────── Entrada con código (la llama la función del servidor, que manda el WhatsApp) ───────────── */

CREATE OR REPLACE FUNCTION public.cli_empresa(p_slug text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('nombre', e.nombre, 'color', a.color, 'lada', coalesce(nullif(e.lada_pais, ''), '52'), 'slug', a.slug)
    FROM app_cliente a JOIN empresas e ON e.id = a.empresa_id WHERE a.slug = lower(btrim(p_slug)) AND a.contratada AND a.activa
$$;

CREATE OR REPLACE FUNCTION public.cli_codigo_pedir(p_slug text, p_telefono text, p_hash text, p_ip text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE e record; v_tel text; v_es boolean;
BEGIN
  SELECT a.empresa_id, m.nombre, m.lada_pais INTO e FROM app_cliente a JOIN empresas m ON m.id = a.empresa_id WHERE a.slug = lower(btrim(p_slug)) AND a.contratada AND a.activa;
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta app no está disponible'; END IF;
  v_tel := public._wa_tel(p_telefono, e.lada_pais);
  IF v_tel IS NULL OR length(regexp_replace(p_telefono, '\D', '', 'g')) NOT BETWEEN 8 AND 15 THEN RAISE EXCEPTION 'Escribe tu celular completo'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cli_codigo_' || e.empresa_id));
  DELETE FROM cli_codigos WHERE created_at < now() - interval '2 days';
  IF (SELECT count(*) FROM cli_codigos WHERE empresa_id = e.empresa_id AND telefono = v_tel AND created_at > now() - interval '15 minutes') >= 3
     OR (SELECT count(*) FROM cli_codigos WHERE ip = p_ip AND created_at > now() - interval '15 minutes') >= 15
     OR (SELECT count(*) FROM cli_codigos WHERE empresa_id = e.empresa_id AND telefono = v_tel AND created_at > now() - interval '1 day') >= 10
     OR (SELECT count(*) FROM cli_codigos WHERE empresa_id = e.empresa_id AND codigo_hash IS NOT NULL AND created_at > now() - interval '1 day') >= 1000 THEN
    RAISE EXCEPTION 'Pediste varios códigos seguidos. Espera 15 minutos.';
  END IF;
  v_es := cardinality(public._wa_clientes(e.empresa_id, v_tel)) > 0;
  INSERT INTO cli_codigos (empresa_id, telefono, codigo_hash, ip) VALUES (e.empresa_id, v_tel, CASE WHEN v_es THEN p_hash END, p_ip);
  RETURN jsonb_build_object('enviar', v_es, 'empresa', e.nombre, 'telefono', v_tel);
END $$;

/* true si el código es correcto. No lanza error al fallar: así el intento queda contado. */
CREATE OR REPLACE FUNCTION public.cli_entrar(p_slug text, p_telefono text, p_hash text, p_token text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid; v_tel text; c cli_codigos;
BEGIN
  SELECT a.empresa_id, public._wa_tel(p_telefono, m.lada_pais) INTO v_emp, v_tel FROM app_cliente a JOIN empresas m ON m.id = a.empresa_id WHERE a.slug = lower(btrim(p_slug)) AND a.contratada AND a.activa;
  SELECT * INTO c FROM cli_codigos WHERE empresa_id = v_emp AND telefono = v_tel ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR c.usado OR c.intentos >= 5 OR c.created_at < now() - interval '10 minutes' THEN RETURN false; END IF;
  UPDATE cli_codigos SET intentos = intentos + 1, usado = (codigo_hash IS NOT DISTINCT FROM p_hash) WHERE id = c.id;
  IF c.codigo_hash IS DISTINCT FROM p_hash OR length(coalesce(p_token, '')) < 40 THEN RETURN false; END IF;
  DELETE FROM cli_sesiones WHERE usado_at < now() - interval '180 days';
  INSERT INTO cli_sesiones (token_hash, empresa_id, telefono) VALUES (public._cli_hash(p_token), v_emp, v_tel);
  INSERT INTO cli_ajustes (cliente_id, empresa_id, entro_at) SELECT x, v_emp, now() FROM unnest(public._wa_clientes(v_emp, v_tel)) x
  ON CONFLICT (cliente_id) DO UPDATE SET entro_at = coalesce(cli_ajustes.entro_at, now());
  RETURN true;
END $$;

/* La sesión vive por teléfono: si la empresa cambia el teléfono del cliente, el anterior deja de ver sus datos. */
CREATE OR REPLACE FUNCTION public._cli_sesion(p_token text, OUT empresa uuid, OUT tel text, OUT clientes uuid[]) LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v text := public._cli_hash(p_token);
BEGIN
  SELECT s.empresa_id, s.telefono, public._wa_clientes(s.empresa_id, s.telefono) INTO empresa, tel, clientes
    FROM cli_sesiones s JOIN app_cliente a ON a.empresa_id = s.empresa_id AND a.contratada AND a.activa WHERE s.token_hash = v AND s.usado_at > now() - interval '180 days';
  IF empresa IS NULL OR cardinality(clientes) = 0 THEN RAISE EXCEPTION 'Vuelve a entrar con tu celular' USING ERRCODE = '28000'; END IF;
  UPDATE cli_sesiones SET usado_at = now() WHERE token_hash = v AND usado_at < now() - interval '12 hours';
END $$;

/* ───────────── Lo que ve el cliente ───────────── */

CREATE OR REPLACE FUNCTION public._cli_nivel(p_emp uuid, p_clientes uuid[]) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH q AS (
    -- Igual que en Riesgo: hasta 3 días después cuenta como puntual.
    SELECT a.fecha_vencimiento AS f, a.num_cuota, a.status = 'Pagada' AND coalesce(a.fecha_pagada, a.fecha_vencimiento) - a.fecha_vencimiento <= 3 AS bien
      FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id
     WHERE p.empresa_id = p_emp AND p.cliente_id = ANY (p_clientes) AND p.estado::text NOT IN ('Cancelado', 'Reestructurado') AND NOT coalesce(a.pagada_inicial, false)
       AND (a.status = 'Pagada' OR a.fecha_vencimiento < (now() AT TIME ZONE 'America/Mexico_City')::date - 3)
  ), t AS (SELECT count(*) AS n, count(*) FILTER (WHERE bien) AS buenos FROM q),
  l AS (SELECT x.o - 1 AS i, x.j->>'nombre' AS nombre, (x.j->>'pagos')::int AS pagos, (x.j->>'monto')::numeric AS monto FROM app_cliente c, jsonb_array_elements(c.niveles) WITH ORDINALITY x(j, o) WHERE c.empresa_id = p_emp)
  SELECT jsonb_build_object('total', t.n, 'buenos', t.buenos, 'actual', (SELECT max(i) FROM l WHERE pagos <= t.buenos),
    'niveles', (SELECT jsonb_agg(jsonb_build_object('nombre', nombre, 'pagos', pagos, 'monto', monto) ORDER BY i) FROM l),
    'historial', (SELECT coalesce(jsonb_agg(z.bien ORDER BY z.f, z.num_cuota), '[]') FROM (SELECT * FROM q ORDER BY f DESC, num_cuota DESC LIMIT 28) z)) FROM t
$$;

/* Cuánto puede renovar y en qué planes. Null si no aplica: el cliente no ve ninguna oferta. */
CREATE OR REPLACE FUNCTION public._cli_renovar(p_emp uuid, p_clientes uuid[]) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE k app_cliente; c record; n jsonb; v_nivel numeric; v_tope numeric; v_planes jsonb; v_debe numeric;
BEGIN
  SELECT * INTO k FROM app_cliente WHERE empresa_id = p_emp;
  IF NOT k.renovar THEN RETURN NULL; END IF;
  SELECT z.* INTO c FROM unnest(p_clientes) u CROSS JOIN LATERAL public._prestar_clientes(p_emp, u) z ORDER BY z.tope DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  n := public._cli_nivel(p_emp, p_clientes);
  v_nivel := (n->'niveles'->(n->>'actual')::int->>'monto')::numeric;
  v_tope := least(c.tope, v_nivel);
  v_debe := round(coalesce(c.debe, 0), 2);
  IF v_tope < 100 OR v_tope <= v_debe THEN RETURN NULL; END IF;
  SELECT jsonb_agg(jsonb_build_object('id', q.id, 'cuotas', q.num_cuotas, 'interes', q.tasa_interes / 100, 'frecuencia', q.frecuencia) ORDER BY q.num_cuotas, q.id) INTO v_planes
    FROM cat_cuotas q WHERE q.empresa_id = p_emp AND q.activo AND q.modalidad = 'fijo' AND q.num_cuotas > 0 AND q.id = ANY (k.planes);
  RETURN jsonb_build_object('cliente', c.cliente_id, 'prestamo', c.prestamo_id, 'tope', v_tope, 'debe', v_debe,
    'planes', coalesce(v_planes, jsonb_build_array(jsonb_build_object('id', NULL, 'cuotas', c.cuotas, 'interes', c.interes, 'frecuencia', c.frecuencia))));
END $$;

CREATE OR REPLACE FUNCTION public._cli_inicio(p_emp uuid, p_tel text, p_clientes uuid[]) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  k app_cliente; e empresas; v_prestamos jsonb; v_visita jsonb; v_cli uuid;
BEGIN
  SELECT * INTO k FROM app_cliente WHERE empresa_id = p_emp;
  SELECT * INTO e FROM empresas WHERE id = p_emp;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'folio', p.id_prestamo, 'cliente', p.cliente_id, 'nombre', CASE WHEN cardinality(p_clientes) > 1 THEN c.nombre_completo END,
      'monto', p.monto_solicitado, 'frecuencia', p.frecuencia, 'oficina', p.estado::text = 'Juridico',
      'saldo', a.saldo, 'pagado', greatest(0, a.pagado), 'cuotas', a.cuotas, 'promesa', pr.fecha) ORDER BY a.sig NULLS LAST, p.id_prestamo), '[]') INTO v_prestamos
    FROM prestamos p JOIN clientes c ON c.id = p.cliente_id
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(z.saldo_total) FILTER (WHERE z.status IS DISTINCT FROM 'Pagada'), 0) AS saldo,
             coalesce(sum(coalesce(z.capital_pagado, 0) + coalesce(z.interes_pagado, 0) + coalesce(z.mora_pagada, 0)), 0) AS pagado,
             min(z.fecha_vencimiento) FILTER (WHERE z.status IS DISTINCT FROM 'Pagada' AND z.saldo_total > 0.009) AS sig,
             jsonb_agg(jsonb_build_object('n', z.num_cuota, 'fecha', z.fecha_vencimiento, 'monto', z.capital_interes, 'debe', CASE WHEN z.status = 'Pagada' THEN 0 ELSE greatest(0, coalesce(z.saldo_total, 0)) END,
               'recargo', CASE WHEN z.status = 'Pagada' THEN 0 ELSE coalesce(z.saldo_mora, 0) END) ORDER BY z.num_cuota) AS cuotas
        FROM amortizacion z WHERE z.prestamo_id = p.id) a
    LEFT JOIN LATERAL (SELECT max(q.fecha_prometida) AS fecha FROM promesas_pago q WHERE q.prestamo_id = p.id AND q.status = 'Pendiente' AND q.fecha_prometida >= v_hoy) pr ON true
   WHERE p.empresa_id = p_emp AND p.cliente_id = ANY (p_clientes) AND p.estado::text IN ('Activo', 'Al día', 'Vencido', 'Juridico') AND a.saldo > 0.009;

  -- La visita que sigue: del préstamo con cobrador que vence primero.
  IF k.visitas THEN
    SELECT jsonb_build_object('cliente', x.cliente_id, 'fecha', greatest(v_hoy, coalesce(x.promesa, x.vence)), 'movida', x.promesa IS NOT NULL, 'cobrador', u.nombre_completo,
             'hora', coalesce(j.hora, public._hora_pago(x.cliente_id)), 'elegida', j.hora, 'clave', public._cli_clave(p_emp, x.cliente_id, v_hoy),
             'mover', CASE WHEN x.promesa IS NULL AND k.dias_mover > 0 AND x.vence >= v_hoy THEN k.dias_mover ELSE 0 END), x.cliente_id INTO v_visita, v_cli
      FROM (SELECT p.cliente_id, coalesce(en.a_id, p.cobrador_id) AS cob, min(a.fecha_vencimiento) AS vence,
                   (SELECT max(q.fecha_prometida) FROM promesas_pago q WHERE q.prestamo_id = p.id AND q.status = 'Pendiente' AND q.fecha_prometida >= v_hoy) AS promesa
              FROM prestamos p JOIN amortizacion a ON a.prestamo_id = p.id AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009
              LEFT JOIN encargos en ON en.empresa_id = p_emp AND en.cliente_id = p.cliente_id AND en.dia = v_hoy AND en.a_id IS NOT NULL
             WHERE p.empresa_id = p_emp AND p.cliente_id = ANY (p_clientes) AND p.estado::text IN ('Activo', 'Al día', 'Vencido')
             GROUP BY p.id, p.cliente_id, p.cobrador_id, en.a_id ORDER BY min(a.fecha_vencimiento), p.id LIMIT 1) x
      JOIN profiles u ON u.id = x.cob LEFT JOIN cli_ajustes j ON j.cliente_id = x.cliente_id;
  END IF;

  RETURN jsonb_build_object('hoy', v_hoy,
    'empresa', jsonb_build_object('nombre', e.nombre, 'telefono', nullif(e.telefono, ''), 'whatsapp', coalesce(nullif(k.whatsapp, ''), public._wa_tel(e.telefono, e.lada_pais)), 'simbolo', coalesce(e.moneda_simbolo, '$'), 'color', k.color, 'slug', k.slug),
    'nombre', (SELECT initcap(split_part(btrim(nombre_completo), ' ', 1)) FROM clientes WHERE id = coalesce(v_cli, p_clientes[1])),
    'prestamos', v_prestamos, 'visita', v_visita, 'nivel', public._cli_nivel(p_emp, p_clientes), 'renovar', public._cli_renovar(p_emp, p_clientes),
    'solicitud', (SELECT jsonb_build_object('monto', s.monto_solicitado, 'fecha', s.created_at) FROM solicitudes_prestamo s WHERE s.empresa_id = p_emp AND s.cliente_id = ANY (p_clientes) AND s.status = 'Pendiente' ORDER BY s.created_at DESC LIMIT 1),
    'transferencia', CASE WHEN k.cuenta IS NOT NULL THEN jsonb_build_object('banco', k.banco, 'titular', k.titular, 'cuenta', k.cuenta) END,
    'tarjeta', e.moneda_codigo = 'MXN' AND EXISTS (SELECT 1 FROM hades_config h WHERE h.empresa_id = p_emp AND h.stripe_estado = 'activo' AND h.stripe_conexion_id IS NOT NULL AND h.caja_id IS NOT NULL),
    'revision', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'monto', t.monto, 'estado', t.estado, 'motivo', t.motivo, 'fecha', t.created_at) ORDER BY t.created_at DESC), '[]') FROM cli_transferencias t
                  WHERE t.empresa_id = p_emp AND t.cliente_id = ANY (p_clientes) AND (t.estado = 'pendiente' OR (t.estado = 'rechazada' AND t.revisado_at > now() - interval '7 days'))),
    'pagos', (SELECT coalesce(jsonb_agg(z.j ORDER BY z.f DESC), '[]') FROM (
        SELECT max(g.created_at) AS f, jsonb_build_object('codigo', min(g.codigo), 'fecha', min(g.fecha_pago), 'creado', max(g.created_at), 'monto', sum(g.monto_recibido), 'metodo', min(coalesce(g.metodo_pago, 'Efectivo')),
                 'partes', jsonb_agg(jsonb_build_object('prestamo', g.prestamo_id, 'prestado', p.monto_solicitado, 'monto', g.monto_recibido, 'pagadas', b.pagadas, 'cuotas', b.n) ORDER BY g.id)) AS j
          FROM pagos g JOIN prestamos p ON p.id = g.prestamo_id CROSS JOIN LATERAL (SELECT count(*) AS n, count(*) FILTER (WHERE status = 'Pagada') AS pagadas FROM amortizacion WHERE prestamo_id = p.id) b
         WHERE p.empresa_id = p_emp AND p.cliente_id = ANY (p_clientes) AND NOT coalesce(g.anulado, false) GROUP BY coalesce(g.grupo_id, g.id) ORDER BY 1 DESC LIMIT 20) z));
END $$;

/* Datos para el contrato y el estado de cuenta en PDF. */
CREATE OR REPLACE FUNCTION public._cli_documento(p_emp uuid, p_clientes uuid[], p_prestamo uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('empresa', e.nombre, 'logo', e.logo_url,
    'cliente', jsonb_build_object('nombre', c.nombre_completo, 'dni', c.dni, 'direccion', c.direccion, 'telefono', c.telefono),
    'prestamo', jsonb_build_object('folio', p.id_prestamo, 'modalidad', p.modalidad, 'monto', p.monto_solicitado, 'total', p.monto_total_pagar, 'cuotas', p.num_cuotas, 'frecuencia', p.frecuencia, 'tasa', p.tasa_interes,
      'cuota', p.cuota_calculada, 'redondeada', p.cuota_redondeada, 'gastos', p.gastos_legales, 'tipo_mora', p.tipo_mora, 'valor_mora', p.valor_mora, 'estado', p.estado, 'registro', p.fecha_registro, 'primer_pago', p.fecha_primer_pago),
    'cuotas', (SELECT jsonb_agg(jsonb_build_object('num_cuota', a.num_cuota, 'capital', a.capital, 'interes', a.interes, 'capital_interes', a.capital_interes, 'fecha_vencimiento', a.fecha_vencimiento, 'dias_atraso', coalesce(a.dias_atraso, 0),
      'mora', coalesce(a.mora, 0), 'saldo_total', coalesce(a.saldo_total, 0), 'status', a.status, 'fecha_pagada', a.fecha_pagada, 'capital_pagado', coalesce(a.capital_pagado, 0), 'interes_pagado', coalesce(a.interes_pagado, 0), 'mora_pagada', coalesce(a.mora_pagada, 0)) ORDER BY a.num_cuota) FROM amortizacion a WHERE a.prestamo_id = p.id),
    'pagos', (SELECT coalesce(jsonb_agg(jsonb_build_object('created_at', g.fecha_pago, 'monto_recibido', g.monto_recibido, 'aplicado_mora', coalesce(g.aplicado_mora, 0), 'aplicado_interes', coalesce(g.aplicado_interes, 0),
      'aplicado_capital', coalesce(g.aplicado_capital, 0), 'metodo_pago', g.metodo_pago, 'cajaNombre', '') ORDER BY g.fecha_pago, g.created_at), '[]') FROM pagos g WHERE g.prestamo_id = p.id AND NOT coalesce(g.anulado, false)))
    FROM prestamos p JOIN clientes c ON c.id = p.cliente_id JOIN empresas e ON e.id = p.empresa_id WHERE p.id = p_prestamo AND p.empresa_id = p_emp AND p.cliente_id = ANY (p_clientes)
$$;

/* Única puerta del cliente. */
CREATE OR REPLACE FUNCTION public.cli_app(p_token text, p_accion text, p_datos jsonb DEFAULT '{}') RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  s record; k app_cliente; r jsonb; v_cli uuid; v_fecha date; v_vence date; v_n integer := 0; x record; p prestamos; q cat_cuotas; v_monto numeric; v_nombre text; v_debe numeric;
BEGIN
  IF p_accion = 'salir' THEN DELETE FROM cli_sesiones WHERE token_hash = public._cli_hash(p_token); RETURN 'true'; END IF;
  SELECT * INTO s FROM public._cli_sesion(p_token);
  SELECT * INTO k FROM app_cliente WHERE empresa_id = s.empresa;

  IF p_accion = 'inicio' THEN
    UPDATE cli_ajustes SET visto_at = now() WHERE cliente_id = ANY (s.clientes) AND (visto_at IS NULL OR visto_at < now() - interval '1 hour');
  ELSIF p_accion = 'documento' THEN
    RETURN public._cli_documento(s.empresa, s.clientes, (p_datos->>'prestamo')::uuid);

  ELSIF p_accion = 'hora' THEN
    IF NOT k.visitas THEN RAISE EXCEPTION 'Pregunta el horario en la oficina'; END IF;
    INSERT INTO cli_ajustes (cliente_id, empresa_id, hora) SELECT c, s.empresa, (p_datos->>'hora')::int FROM unnest(s.clientes) c
    ON CONFLICT (cliente_id) DO UPDATE SET hora = EXCLUDED.hora;

  ELSIF p_accion = 'mover' THEN
    -- Solo quien va al corriente, una vez por pago y sin pasar de los días que da la empresa. Queda como promesa; no perdona recargos.
    r := public._cli_inicio(s.empresa, s.tel, s.clientes)->'visita';
    v_fecha := (p_datos->>'fecha')::date;
    v_cli := (r->>'cliente')::uuid;
    PERFORM pg_advisory_xact_lock(hashtext('cli_mover_' || v_cli));
    r := public._cli_inicio(s.empresa, s.tel, s.clientes)->'visita';
    v_vence := (r->>'fecha')::date;
    IF v_cli IS NULL OR coalesce((r->>'mover')::int, 0) = 0 OR EXISTS (SELECT 1 FROM prestamos l JOIN amortizacion a ON a.prestamo_id = l.id WHERE l.cliente_id = v_cli AND l.empresa_id = s.empresa AND l.estado::text IN ('Activo', 'Al día', 'Vencido', 'Juridico')
         AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009 AND a.fecha_vencimiento < v_hoy) THEN
      RAISE EXCEPTION 'Este pago ya no se puede mover aquí. Escríbele a la oficina.';
    END IF;
    IF v_fecha IS NULL OR v_fecha <= v_vence OR v_fecha > v_vence + k.dias_mover THEN RAISE EXCEPTION 'Elige un día de aquí al %', to_char(v_vence + k.dias_mover, 'DD/MM/YYYY'); END IF;
    FOR x IN SELECT a.id AS cuota, a.prestamo_id, a.saldo_total, l.cobrador_id FROM prestamos l JOIN amortizacion a ON a.prestamo_id = l.id
              WHERE l.cliente_id = v_cli AND l.empresa_id = s.empresa AND l.estado::text IN ('Activo', 'Al día', 'Vencido') AND a.fecha_vencimiento = v_vence AND a.status IS DISTINCT FROM 'Pagada' AND a.saldo_total > 0.009 LOOP
      PERFORM public._pagos_promesa(s.empresa, x.prestamo_id, x.cuota, x.saldo_total, v_fecha, 'La pidió el cliente desde su app');
      v_n := v_n + 1;
      v_monto := coalesce(v_monto, 0) + x.saldo_total;
    END LOOP;
    IF v_n = 0 THEN RAISE EXCEPTION 'Este pago ya no se puede mover aquí. Escríbele a la oficina.'; END IF;
    SELECT nombre_completo INTO v_nombre FROM clientes WHERE id = v_cli;
    INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link)
    SELECT DISTINCT s.empresa, l.cobrador_id, 'promesa', v_nombre || ' movió su pago', format('Pagará %s el %s.', public._integ_fmt(v_monto), to_char(v_fecha, 'DD/MM/YYYY')), '/mi-cobranza'
      FROM prestamos l WHERE l.cliente_id = v_cli AND l.empresa_id = s.empresa AND l.cobrador_id IS NOT NULL AND l.estado::text IN ('Activo', 'Al día', 'Vencido');

  ELSIF p_accion = 'renovar' THEN
    PERFORM pg_advisory_xact_lock(hashtext('renovar_' || s.clientes[1]::text));
    r := public._cli_renovar(s.empresa, s.clientes);
    IF r IS NULL THEN RAISE EXCEPTION 'Por ahora no se puede pedir desde aquí. Escríbele a la oficina.'; END IF;
    v_cli := (r->>'cliente')::uuid;
    PERFORM pg_advisory_xact_lock(hashtext('renovar_' || v_cli::text));
    v_monto := round((p_datos->>'monto')::numeric);
    v_debe := (r->>'debe')::numeric;
    IF v_monto IS NULL OR v_monto < 100 OR v_monto <= v_debe OR v_monto > (r->>'tope')::numeric THEN RAISE EXCEPTION 'Elige un monto de hasta %', public._integ_fmt((r->>'tope')::numeric); END IF;
    SELECT * INTO p FROM prestamos WHERE id = (r->>'prestamo')::uuid;
    IF nullif(p_datos->>'plan', '') IS NOT NULL THEN
      SELECT * INTO q FROM cat_cuotas WHERE id = (p_datos->>'plan')::uuid AND empresa_id = s.empresa AND activo AND modalidad = 'fijo' AND id = ANY (k.planes);
      IF NOT FOUND THEN RAISE EXCEPTION 'Ese plan ya no está disponible. Actualiza la pantalla.'; END IF;
      p.num_cuotas := q.num_cuotas; p.tasa_interes := q.tasa_interes; p.frecuencia := q.frecuencia; p.modalidad := q.modalidad; p.tipo_mora := q.tipo_mora; p.valor_mora := q.valor_mora;
    ELSIF r->'planes'->0->>'id' IS NOT NULL THEN RAISE EXCEPTION 'Elige en cuántos pagos';
    END IF;
    INSERT INTO solicitudes_prestamo (cliente_id, empresa_id, monto_solicitado, tasa_interes, num_cuotas, frecuencia, modalidad, fecha_primer_pago, gastos_legales, tipo_mora, valor_mora, ruta_id, caja_id, cobrador_id, notas)
    VALUES (v_cli, s.empresa, v_monto, p.tasa_interes, p.num_cuotas, p.frecuencia, p.modalidad,
            (v_hoy + CASE p.frecuencia::text WHEN 'diario' THEN interval '1 day' WHEN 'quincenal' THEN interval '15 days' WHEN 'mensual' THEN interval '1 month' ELSE interval '7 days' END)::date,
            0, p.tipo_mora, p.valor_mora, p.ruta_id,
            coalesce((SELECT id FROM cajas WHERE id = p.caja_id AND activo), (SELECT id FROM cajas WHERE empresa_id = s.empresa AND activo ORDER BY saldo_actual DESC, id LIMIT 1)), p.cobrador_id,
            'La pidió desde su app' || CASE WHEN v_debe > 0.009 THEN '. Aún debe ' || public._integ_fmt(v_debe) || ': descuéntalo al entregar' ELSE '' END);
    SELECT nombre_completo INTO v_nombre FROM clientes WHERE id = v_cli;
    PERFORM public.notif_emit_admins(s.empresa, v_nombre || ' quiere renovar', format('Pidió %s desde su app.', public._integ_fmt(v_monto)), 'solicitud', '/solicitudes');
  ELSE RAISE EXCEPTION 'Acción desconocida';
  END IF;
  RETURN public._cli_inicio(s.empresa, s.tel, s.clientes);
END $$;

/* ───────────── Pagos: los pide la función del servidor con el token del cliente ───────────── */

CREATE OR REPLACE FUNCTION public.cli_cobro_preparar(p_token text, p_reparto jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s record; h hades_config; v jsonb; v_total numeric; v_folios text;
BEGIN
  SELECT * INTO s FROM public._cli_sesion(p_token);
  SELECT * INTO h FROM hades_config WHERE empresa_id = s.empresa;
  IF NOT FOUND OR h.stripe_estado IS DISTINCT FROM 'activo' OR h.stripe_conexion_id IS NULL OR h.caja_id IS NULL OR (SELECT moneda_codigo FROM empresas WHERE id = s.empresa) IS DISTINCT FROM 'MXN' THEN
    RAISE EXCEPTION 'El pago con tarjeta no está disponible';
  END IF;
  v := public._cli_reparto(s.empresa, s.clientes, p_reparto);
  SELECT sum((x->>'monto')::numeric), string_agg(coalesce(p.id_prestamo, 'PRE-' || left(p.id::text, 8)), ', ' ORDER BY p.id) INTO v_total, v_folios FROM jsonb_array_elements(v) x JOIN prestamos p ON p.id = (x->>'prestamo')::uuid;
  IF v_total < 10 THEN RAISE EXCEPTION 'El pago mínimo con tarjeta es de $10'; END IF;
  RETURN jsonb_build_object('empresa', s.empresa, 'telefono', s.tel, 'conexion', h.stripe_conexion_id, 'reparto', v, 'monto', v_total, 'concepto', left('Pago de ' || v_folios, 200),
    -- Links abiertos que tocan los mismos préstamos: se cancelan antes de crear otro.
    'abiertos', (SELECT coalesce(jsonb_agg(c.id), '[]') FROM cobros_linea c WHERE c.empresa_id = s.empresa AND c.estado IN ('creando', 'pendiente') AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(v) x WHERE c.prestamo_id = (x->>'prestamo')::uuid OR c.reparto @> jsonb_build_array(jsonb_build_object('prestamo', x->>'prestamo')))));
END $$;

/* Cobro que pidió este mismo teléfono. */
CREATE OR REPLACE FUNCTION public.cli_cobro_mio(p_token text, p_id uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM public._cli_sesion(p_token);
  RETURN EXISTS (SELECT 1 FROM cobros_linea WHERE id = p_id AND empresa_id = s.empresa AND cliente_telefono = s.tel);
END $$;

/* p_foto null: solo revisa que se pueda, antes de subir la foto. */
CREATE OR REPLACE FUNCTION public.cli_transferir(p_token text, p_reparto jsonb, p_foto text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE s record; v jsonb; v_total numeric; v_cli uuid; v_id uuid;
BEGIN
  SELECT * INTO s FROM public._cli_sesion(p_token);
  IF (SELECT cuenta FROM app_cliente WHERE empresa_id = s.empresa) IS NULL THEN RAISE EXCEPTION 'La transferencia no está disponible'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cli_transf_' || s.empresa || s.tel));
  IF (SELECT count(*) FROM cli_transferencias WHERE empresa_id = s.empresa AND telefono = s.tel AND estado = 'pendiente') >= 3 THEN RAISE EXCEPTION 'Ya mandaste 3 comprobantes. Espera a que los revisen.'; END IF;
  v := public._cli_reparto(s.empresa, s.clientes, p_reparto);
  IF p_foto IS NULL THEN RETURN jsonb_build_object('empresa', s.empresa); END IF;
  SELECT sum((x->>'monto')::numeric), (array_agg(p.cliente_id ORDER BY p.id))[1] INTO v_total, v_cli FROM jsonb_array_elements(v) x JOIN prestamos p ON p.id = (x->>'prestamo')::uuid;
  INSERT INTO cli_transferencias (empresa_id, cliente_id, telefono, monto, reparto, foto) VALUES (s.empresa, v_cli, s.tel, v_total, v, p_foto) RETURNING id INTO v_id;
  PERFORM public.notif_emit_admins(s.empresa, 'Transferencia por revisar', (SELECT nombre_completo FROM clientes WHERE id = v_cli) || ' mandó un comprobante de ' || public._integ_fmt(v_total) || '.', 'pago', '/app-clientes');
  RETURN jsonb_build_object('id', v_id);
END $$;

/* ───────────── Administración ───────────── */

CREATE OR REPLACE FUNCTION public._app_cliente_admin() RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v uuid := public.get_user_empresa_id();
BEGIN
  IF v IS NULL OR NOT (public.is_super_admin() OR public.has_role(auth.uid(), 'admin'::app_role)) THEN RAISE EXCEPTION 'Solo un administrador puede ver esto' USING ERRCODE = '42501'; END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.app_cliente_panel() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._app_cliente_admin(); k app_cliente;
BEGIN
  SELECT * INTO k FROM app_cliente WHERE empresa_id = v_emp;
  IF k.empresa_id IS NULL OR NOT k.contratada THEN RETURN jsonb_build_object('contratada', false); END IF;
  RETURN jsonb_build_object('contratada', true, 'config', to_jsonb(k) - 'secreto' - 'contratada' - 'precio',
    'planes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nombre', q.nombre, 'cuotas', q.num_cuotas, 'tasa', q.tasa_interes, 'frecuencia', q.frecuencia) ORDER BY q.num_cuotas), '[]') FROM cat_cuotas q WHERE q.empresa_id = v_emp AND q.activo AND q.modalidad = 'fijo' AND q.num_cuotas > 0),
    'tarjeta', EXISTS (SELECT 1 FROM hades_config h WHERE h.empresa_id = v_emp AND h.stripe_estado = 'activo' AND h.caja_id IS NOT NULL),
    'whatsapp', EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = v_emp AND activo),
    'cajas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre) ORDER BY nombre), '[]') FROM cajas WHERE empresa_id = v_emp AND activo),
    'transferencias', (SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.pendiente DESC, z.fecha DESC), '[]') FROM (
        SELECT t.id, t.estado = 'pendiente' AS pendiente, t.estado, t.monto, t.foto, t.motivo, t.created_at AS fecha, c.nombre_completo AS cliente,
               (SELECT jsonb_agg(jsonb_build_object('folio', p.id_prestamo, 'monto', (x->>'monto')::numeric) ORDER BY p.id_prestamo) FROM jsonb_array_elements(t.reparto) x JOIN prestamos p ON p.id = (x->>'prestamo')::uuid) AS partes
          FROM cli_transferencias t JOIN clientes c ON c.id = t.cliente_id WHERE t.empresa_id = v_emp ORDER BY (t.estado = 'pendiente') DESC, t.created_at DESC LIMIT 100) z),
    'clientes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre_completo, 'telefono', c.telefono, 'valido', public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais)) IS NOT NULL, 'invitado', j.invitado_at, 'entro', j.entro_at, 'visto', j.visto_at) ORDER BY c.nombre_completo), '[]')
        FROM clientes c JOIN empresas e ON e.id = c.empresa_id LEFT JOIN cli_ajustes j ON j.cliente_id = c.id
       WHERE c.empresa_id = v_emp AND coalesce(c.activo, true) AND EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.id AND p.estado::text IN ('Activo', 'Al día', 'Vencido'))));
END $$;

CREATE OR REPLACE FUNCTION public.app_cliente_guardar(p jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._app_cliente_admin(); v_slug text := lower(btrim(p->>'slug')); v_cta text := regexp_replace(coalesce(p->>'cuenta', ''), '\D', '', 'g'); v_wa text; n jsonb := p->'niveles';
BEGIN
  IF v_slug !~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$' THEN RAISE EXCEPTION 'El enlace lleva de 3 a 40 letras sin acentos, números o guiones'; END IF;
  IF EXISTS (SELECT 1 FROM app_cliente WHERE slug = v_slug AND empresa_id <> v_emp) THEN RAISE EXCEPTION 'Ese enlace ya lo usa otra empresa'; END IF;
  IF upper(p->>'color') NOT IN ('#D90D45', '#1D4ED8', '#15803D', '#7C3AED', '#C2410C', '#0F766E', '#161619') THEN RAISE EXCEPTION 'Elige un color de la lista'; END IF;
  IF v_cta <> '' THEN
    IF NOT public._cuenta_valida(v_cta) THEN RAISE EXCEPTION 'Revisa la CLABE o tarjeta: un número no coincide'; END IF;
    IF btrim(coalesce(p->>'banco', '')) = '' OR btrim(coalesce(p->>'titular', '')) = '' THEN RAISE EXCEPTION 'Escribe el banco y a nombre de quién está la cuenta'; END IF;
  END IF;
  IF btrim(coalesce(p->>'whatsapp', '')) <> '' THEN
    v_wa := public._wa_tel(p->>'whatsapp', (SELECT lada_pais FROM empresas WHERE id = v_emp));
    IF v_wa IS NULL OR length(v_wa) < 11 THEN RAISE EXCEPTION 'Revisa el WhatsApp de la oficina'; END IF;
  END IF;
  IF jsonb_typeof(n) IS DISTINCT FROM 'array' OR jsonb_array_length(n) <> 3 OR (n->0->>'pagos')::int <> 0 OR (n->1->>'pagos')::int < 1 OR (n->2->>'pagos')::int <= (n->1->>'pagos')::int
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(n) x WHERE btrim(coalesce(x->>'nombre', '')) = '' OR length(x->>'nombre') > 20 OR (x->>'monto')::numeric < 100) THEN
    RAISE EXCEPTION 'Revisa los niveles: cada uno pide más pagos que el anterior y su monto es de $100 o más';
  END IF;
  IF coalesce((n->1->>'monto')::numeric < (n->0->>'monto')::numeric, false) OR coalesce((n->2->>'monto')::numeric < (n->1->>'monto')::numeric, false) THEN RAISE EXCEPTION 'Cada nivel debe prestar igual o más que el anterior'; END IF;
  UPDATE app_cliente SET activa = (p->>'activa')::boolean, slug = v_slug, color = upper(p->>'color'), banco = nullif(btrim(p->>'banco'), ''), titular = nullif(btrim(p->>'titular'), ''), cuenta = nullif(v_cta, ''), whatsapp = v_wa,
         visitas = (p->>'visitas')::boolean, dias_mover = (p->>'dias_mover')::int, renovar = (p->>'renovar')::boolean,
         planes = ARRAY(SELECT q.id FROM cat_cuotas q WHERE q.empresa_id = v_emp AND q.id::text IN (SELECT jsonb_array_elements_text(p->'planes'))),
         niveles = (SELECT jsonb_agg(jsonb_build_object('nombre', btrim(x->>'nombre'), 'pagos', (x->>'pagos')::int, 'monto', (x->>'monto')::numeric) ORDER BY o) FROM jsonb_array_elements(n) WITH ORDINALITY y(x, o))
   WHERE empresa_id = v_emp AND contratada;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tu empresa todavía no tiene la app de clientes'; END IF;
END $$;

/* Aprobar registra el pago en la caja elegida; rechazar pide el motivo, que el cliente ve en su app. */
CREATE OR REPLACE FUNCTION public.app_cliente_transferencia(p_id uuid, p_aprobar boolean, p_caja uuid DEFAULT NULL, p_motivo text DEFAULT NULL) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._app_cliente_admin(); t cli_transferencias; r jsonb;
BEGIN
  SELECT * INTO t FROM cli_transferencias WHERE id = p_id AND empresa_id = v_emp FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la transferencia'; END IF;
  IF t.estado <> 'pendiente' THEN RAISE EXCEPTION 'Esta transferencia ya se revisó'; END IF;
  IF p_aprobar THEN
    IF NOT EXISTS (SELECT 1 FROM cajas WHERE id = p_caja AND empresa_id = v_emp AND activo) THEN RAISE EXCEPTION 'Elige la caja donde entró el dinero'; END IF;
    r := public._cli_aplicar(v_emp, t.reparto, p_caja, 'Transferencia', (t.created_at AT TIME ZONE 'America/Mexico_City')::date);
    IF (r->>'sobra')::numeric > 0 THEN RAISE EXCEPTION 'El cliente ya no debe tanto: sobran %. Rechaza el comprobante y registra el pago a mano.', public._integ_fmt((r->>'sobra')::numeric); END IF;
    UPDATE cli_transferencias SET estado = 'aprobada', pago_id = (r->'pagos'->>0)::uuid, revisado_por = auth.uid(), revisado_at = now() WHERE id = t.id;
  ELSE
    IF btrim(coalesce(p_motivo, '')) = '' THEN RAISE EXCEPTION 'Escribe por qué, para que el cliente lo sepa'; END IF;
    UPDATE cli_transferencias SET estado = 'rechazada', motivo = left(btrim(p_motivo), 200), revisado_por = auth.uid(), revisado_at = now() WHERE id = t.id;
  END IF;
END $$;

/* Manda el enlace por el WhatsApp de la empresa. A quien ya se invitó hoy no se le repite. */
CREATE OR REPLACE FUNCTION public.app_cliente_invitar(p_clientes uuid[]) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._app_cliente_admin(); k app_cliente; e empresas; x record; v_n integer := 0; v_enlace text; v_nombre text;
BEGIN
  SELECT * INTO k FROM app_cliente WHERE empresa_id = v_emp;
  IF NOT coalesce(k.contratada AND k.activa, false) THEN RAISE EXCEPTION 'Primero enciende la app en Configuración'; END IF;
  IF NOT EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = v_emp AND activo) THEN RAISE EXCEPTION 'Conecta el WhatsApp de tu empresa para mandar invitaciones'; END IF;
  IF coalesce(cardinality(p_clientes), 0) = 0 THEN RAISE EXCEPTION 'Elige al menos un cliente'; END IF;
  IF cardinality(p_clientes) > 200 THEN RAISE EXCEPTION 'Invita hasta 200 clientes a la vez'; END IF;
  SELECT * INTO e FROM empresas WHERE id = v_emp;
  v_enlace := 'https://finamec.com/c/' || k.slug;
  PERFORM pg_advisory_xact_lock(hashtext('cli_invitar_' || v_emp));
  FOR x IN SELECT DISTINCT ON (z.tel) z.* FROM (SELECT c.id, c.nombre_completo, public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais)) AS tel FROM clientes c LEFT JOIN cli_ajustes j ON j.cliente_id = c.id
             WHERE c.empresa_id = v_emp AND c.id = ANY (p_clientes) AND coalesce(c.activo, true) AND (j.invitado_at IS NULL OR j.invitado_at < now() - interval '20 hours')) z WHERE z.tel IS NOT NULL ORDER BY z.tel, z.id LOOP
    v_nombre := initcap(split_part(btrim(x.nombre_completo), ' ', 1));
    INSERT INTO whatsapp_cola (empresa_id, telefono, tipo, mensaje, datos, creado_por)
    VALUES (v_emp, x.tel, 'app_cliente', format(E'Hola, %s. Ya puedes ver tus préstamos de %s en tu celular: cuánto debes, cuándo te toca y tus recibos.\n\nEntra con tu número de celular:\n%s', v_nombre, e.nombre, v_enlace),
            jsonb_build_object('plantilla', 'finamec_app_cliente', 'variables', jsonb_build_array(v_nombre, e.nombre, v_enlace)), auth.uid());
    INSERT INTO cli_ajustes (cliente_id, empresa_id, invitado_at) VALUES (x.id, v_emp, now()) ON CONFLICT (cliente_id) DO UPDATE SET invitado_at = now();
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION public.admin_app_cliente() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'contratada', coalesce(a.contratada, false), 'activa', coalesce(a.activa, false), 'precio', a.precio, 'slug', a.slug,
      'clientes', (SELECT count(DISTINCT p.cliente_id) FROM prestamos p WHERE p.empresa_id = e.id AND p.estado::text IN ('Activo', 'Al día', 'Vencido')),
      'usan', (SELECT count(*) FROM cli_ajustes j WHERE j.empresa_id = e.id AND j.visto_at > now() - interval '30 days')) ORDER BY coalesce(a.contratada, false) DESC, e.nombre), '[]') FROM empresas e LEFT JOIN app_cliente a ON a.empresa_id = e.id);
END $$;

CREATE OR REPLACE FUNCTION public.admin_app_cliente_guardar(p_empresa uuid, p_contratada boolean, p_precio numeric) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_base text; v_slug text; i integer := 1;
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  SELECT btrim(left(regexp_replace(translate(lower(nombre), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', '-', 'g'), 34), '-') INTO v_base FROM empresas WHERE id = p_empresa;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la empresa'; END IF;
  IF length(v_base) < 3 THEN v_base := 'empresa-' || left(p_empresa::text, 6); END IF;
  v_slug := v_base;
  WHILE EXISTS (SELECT 1 FROM app_cliente WHERE slug = v_slug AND empresa_id <> p_empresa) LOOP i := i + 1; v_slug := v_base || '-' || i; END LOOP;
  INSERT INTO app_cliente (empresa_id, contratada, precio, slug) VALUES (p_empresa, p_contratada, p_precio, v_slug)
  ON CONFLICT (empresa_id) DO UPDATE SET contratada = EXCLUDED.contratada, precio = EXCLUDED.precio;
END $$;

/* La foto del comprobante la abre solo un administrador de esa empresa. */
CREATE OR REPLACE FUNCTION public._cli_foto_mia(p_nombre text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM cli_transferencias t WHERE t.foto = p_nombre AND t.empresa_id = public.get_user_empresa_id()) AND (public.is_super_admin() OR public.has_role(auth.uid(), 'admin'::app_role))
$$;
DO $$ BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS evidencias_transferencias ON storage.objects;
    CREATE POLICY evidencias_transferencias ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'evidencias' AND public._cli_foto_mia(name));
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['app_cliente_panel()', 'app_cliente_guardar(jsonb)', 'app_cliente_transferencia(uuid,boolean,uuid,text)', 'app_cliente_invitar(uuid[])', 'admin_app_cliente()', 'admin_app_cliente_guardar(uuid,boolean,numeric)',
                           '_cli_ruta(uuid)', '_cli_foto_mia(text)', 'ruta_hoy(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon; GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['cli_empresa(text)', 'cli_app(text,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public; GRANT EXECUTE ON FUNCTION public.%s TO anon, authenticated, service_role', f, f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['_cli_hash(text)', '_cli_clave(uuid,uuid,date)', '_cuenta_valida(text)', '_cli_reparto(uuid,uuid[],jsonb)', '_cli_aplicar(uuid,jsonb,uuid,text,date)', '_cobro_linea_aplicar_uno(uuid)', 'cobro_linea_aplicar(uuid)', 'cobro_linea_cabe(uuid)',
                           'cli_codigo_pedir(text,text,text,text)', 'cli_entrar(text,text,text,text)', '_cli_sesion(text)', '_cli_nivel(uuid,uuid[])', '_cli_renovar(uuid,uuid[])', '_cli_inicio(uuid,text,uuid[])', '_cli_documento(uuid,uuid[],uuid)',
                           'cli_cobro_preparar(text,jsonb)', 'cli_cobro_mio(text,uuid)', 'cli_transferir(text,jsonb,text)', '_app_cliente_admin()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon, authenticated; GRANT EXECUTE ON FUNCTION public.%s TO service_role', f, f);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
