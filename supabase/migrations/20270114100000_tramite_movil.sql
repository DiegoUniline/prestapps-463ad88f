-- Continuar en el celular: fotos de documentos y firma con el dedo desde un enlace de un solo uso (QR o WhatsApp).

ALTER TABLE public.empresa_config
  ADD COLUMN IF NOT EXISTS tramite_pasos jsonb NOT NULL DEFAULT '{"ine_frente": "si", "ine_reverso": "si", "selfie": "si", "domicilio": "si", "fachada": "opcional"}',
  ADD COLUMN IF NOT EXISTS pagare_activo boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pagare_plantilla text;
COMMENT ON COLUMN public.empresa_config.tramite_pasos IS 'Por foto: si (obligatoria), opcional o no';

CREATE TABLE IF NOT EXISTS public.tramites_movil (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  prestamo_id uuid,
  creado_por uuid NOT NULL,
  para text NOT NULL DEFAULT 'equipo' CHECK (para IN ('equipo', 'cliente')),
  token_hash text NOT NULL UNIQUE,
  sesion_hash text,
  codigo text NOT NULL UNIQUE,
  pasos jsonb NOT NULL DEFAULT '[]',
  documento jsonb,
  documento_hash text,
  firma jsonb,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'abierto', 'terminado', 'cancelado')),
  vence timestamptz NOT NULL,
  abierto_en timestamptz,
  terminado_en timestamptz,
  pdf_ruta text,
  pdf_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.tramites_movil.token_hash IS 'sha256 del enlace; el enlace completo solo lo ve quien lo crea';
COMMENT ON COLUMN public.tramites_movil.sesion_hash IS 'El enlace queda amarrado al primer celular que lo abre';
COMMENT ON COLUMN public.tramites_movil.documento IS 'Contrato y pagaré tal como estaban al crear el enlace: es lo que se lee y lo que se firma';

CREATE TABLE IF NOT EXISTS public.expediente_archivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  prestamo_id uuid,
  tramite_id uuid,
  tipo text NOT NULL CHECK (tipo IN ('ine_frente', 'ine_reverso', 'selfie', 'domicilio', 'fachada', 'contrato')),
  ruta text NOT NULL UNIQUE,
  hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tramites_movil_empresa_fkey') THEN
    ALTER TABLE public.tramites_movil
      ADD CONSTRAINT tramites_movil_empresa_fkey FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE CASCADE,
      ADD CONSTRAINT tramites_movil_cliente_fkey FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE CASCADE,
      ADD CONSTRAINT tramites_movil_prestamo_fkey FOREIGN KEY (prestamo_id) REFERENCES public.prestamos(id) ON DELETE CASCADE;
    ALTER TABLE public.expediente_archivos
      ADD CONSTRAINT expediente_archivos_empresa_fkey FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE CASCADE,
      ADD CONSTRAINT expediente_archivos_cliente_fkey FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE CASCADE,
      ADD CONSTRAINT expediente_archivos_prestamo_fkey FOREIGN KEY (prestamo_id) REFERENCES public.prestamos(id) ON DELETE SET NULL,
      ADD CONSTRAINT expediente_archivos_tramite_fkey FOREIGN KEY (tramite_id) REFERENCES public.tramites_movil(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS tramites_movil_cliente_idx ON public.tramites_movil (cliente_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tramites_movil_prestamo_idx ON public.tramites_movil (prestamo_id);
CREATE INDEX IF NOT EXISTS tramites_movil_empresa_idx ON public.tramites_movil (empresa_id);
CREATE INDEX IF NOT EXISTS expediente_archivos_cliente_idx ON public.expediente_archivos (cliente_id, created_at DESC);
CREATE INDEX IF NOT EXISTS expediente_archivos_empresa_idx ON public.expediente_archivos (empresa_id);
CREATE INDEX IF NOT EXISTS expediente_archivos_prestamo_idx ON public.expediente_archivos (prestamo_id);
CREATE INDEX IF NOT EXISTS expediente_archivos_tramite_idx ON public.expediente_archivos (tramite_id);
-- Sin políticas: solo se usan por las funciones de abajo.
ALTER TABLE public.tramites_movil ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expediente_archivos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tramites_movil, public.expediente_archivos FROM anon, authenticated;
GRANT ALL ON public.tramites_movil, public.expediente_archivos TO service_role;

-- ── Quién puede ver el expediente: quien ve al cliente ──
CREATE OR REPLACE FUNCTION public._cliente_en_alcance(p_cliente uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM clientes c WHERE c.id = p_cliente AND c.empresa_id = public.get_user_empresa_id()
    AND (public._alcance_total() OR EXISTS (SELECT 1 FROM prestamos p WHERE p.cliente_id = c.id AND public._prestamo_en_alcance(p.id))
         OR ((public.tiene_permiso('clientes', 'ver') OR public._puede_alta_cliente()) AND public._cliente_sin_prestamo(c.id))))
$$;

CREATE OR REPLACE FUNCTION public._expediente_mio(p_ruta text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM expediente_archivos a WHERE a.ruta = p_ruta AND a.empresa_id = public.get_user_empresa_id() AND public._cliente_en_alcance(a.cliente_id))
$$;

-- ── Contrato y pagaré ──
CREATE OR REPLACE FUNCTION public._contrato_llenar(p_texto text, p_datos jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $$
DECLARE k text; v text;
BEGIN
  FOR k, v IN SELECT * FROM jsonb_each_text(p_datos) LOOP p_texto := replace(p_texto, '{{' || k || '}}', coalesce(v, '')); END LOOP;
  RETURN btrim(regexp_replace(p_texto, '\n{3,}', E'\n\n', 'g'), E' \n');
END $$;

CREATE OR REPLACE FUNCTION public._contrato_documento(p_prestamo uuid, p_electronico boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  p prestamos; c clientes; e empresas; k empresa_config; s text; d jsonb; v_dir text; v_hoy text; v_ult text; v_campos jsonb; v_cuota text; v_txt text;
  v_base text := E'Por medio del presente documento, el cliente {{cliente_nombre}}, identificado con {{cliente_documento}} {{cliente_dni}}, con domicilio en {{cliente_direccion}}, se compromete al pago de la cantidad de {{monto_total_pagar}} en {{num_cuotas}} cuotas de {{valor_cuota}} con frecuencia {{frecuencia}}, bajo la modalidad de {{modalidad}} con una tasa de interés del {{tasa_interes}}%.\n\nEl primer pago deberá realizarse el día {{fecha_primer_pago}}.\n\nEl incumplimiento de pago generará una mora de tipo {{tipo_mora}} con un valor de {{valor_mora}} sobre el saldo de la cuota vencida.\n\nEl presente contrato se firma en la ciudad de ______________ a los ____ días del mes de ______________ del año ________.\n\n{{notas}}';
  v_pag text := E'Debo y pagaré incondicionalmente por este pagaré a la orden de {{empresa_nombre}}, en {{lugar_pago}}, la cantidad de {{monto_total_pagar}}, en {{num_cuotas}} pagos de {{valor_cuota}}, con frecuencia {{frecuencia}}. El primero vence el {{fecha_primer_pago}} y el último el {{fecha_ultimo_pago}}.\n\nSi no pago a tiempo cualquiera de ellos, se podrá exigir de inmediato todo lo que falte, y se causarán intereses moratorios de {{valor_mora}} según lo pactado en el contrato {{folio}}, hasta que quede pagado por completo.\n\nSuscrito el {{fecha_hoy}} por {{cliente_nombre}}, con domicilio en {{cliente_direccion}}.';
BEGIN
  SELECT * INTO p FROM prestamos WHERE id = p_prestamo;
  SELECT * INTO c FROM clientes WHERE id = p.cliente_id;
  SELECT * INTO e FROM empresas WHERE id = p.empresa_id;
  SELECT * INTO k FROM empresa_config WHERE empresa_id = p.empresa_id;
  s := coalesce(e.moneda_simbolo, '$');
  v_dir := coalesce(nullif(btrim(c.direccion), ''), nullif(concat_ws(', ', nullif(btrim(concat_ws(' ', c.dom_calle, c.dom_numero)), ''), nullif(btrim(c.dom_colonia), ''), nullif(btrim(c.dom_ciudad), ''), nullif(btrim(c.dom_estado), '')), ''), 'el registrado con la empresa');
  v_hoy := to_char(now() AT TIME ZONE 'America/Mexico_City', 'DD/MM/YYYY');
  SELECT to_char(max(fecha_vencimiento), 'DD/MM/YYYY'), coalesce(p.fecha_primer_pago, min(fecha_vencimiento)) INTO v_ult, p.fecha_primer_pago FROM amortizacion WHERE prestamo_id = p.id;
  v_campos := '{"datos_cliente": true, "datos_prestamo": true, "tabla_amortizacion": true, "clausula_mora": true, "firma_cliente": true, "firma_empresa": true, "notas": true}'::jsonb || coalesce(k.contrato_campos, '{}');
  v_cuota := s || to_char(coalesce(nullif(p.cuota_redondeada, 0), nullif(p.cuota_calculada, 0), (SELECT capital_interes FROM amortizacion WHERE prestamo_id = p.id ORDER BY num_cuota LIMIT 1), 0), 'FM999,999,990.00');
  d := jsonb_build_object(
    'cliente_nombre', c.nombre_completo, 'cliente_dni', coalesce(nullif(c.dni, ''), 'sin número'), 'cliente_documento', coalesce(c.documento_identidad::text, 'documento'), 'cliente_direccion', v_dir, 'cliente_telefono', c.telefono,
    'monto_solicitado', s || to_char(p.monto_solicitado, 'FM999,999,990.00'), 'monto_total_pagar', s || to_char(p.monto_total_pagar, 'FM999,999,990.00'), 'num_cuotas', p.num_cuotas, 'valor_cuota', v_cuota,
    'frecuencia', p.frecuencia, 'modalidad', CASE WHEN p.modalidad::text = 'fijo' THEN 'interés fijo' ELSE 'saldos insolutos' END, 'tasa_interes', trim_scale(coalesce(p.tasa_interes, 0)), 'tipo_mora', p.tipo_mora,
    'valor_mora', CASE WHEN p.tipo_mora::text = 'porcentaje' THEN trim_scale(coalesce(p.valor_mora, 0)) || '%' ELSE s || to_char(coalesce(p.valor_mora, 0), 'FM999,999,990.00') END,
    'fecha_primer_pago', to_char(p.fecha_primer_pago, 'DD/MM/YYYY'), 'fecha_registro', to_char(p.fecha_registro, 'DD/MM/YYYY'), 'fecha_ultimo_pago', v_ult, 'fecha_hoy', v_hoy, 'folio', p.id_prestamo,
    'empresa_nombre', e.nombre, 'lugar_pago', coalesce('el domicilio ubicado en ' || nullif(btrim(e.direccion), ''), 'el domicilio de la empresa'),
    'notas', CASE WHEN (v_campos->>'notas')::boolean THEN nullif(btrim(p.notas), '') END);
  v_txt := coalesce(nullif(btrim(k.contrato_plantilla), ''), v_base);
  IF NOT (v_campos->>'clausula_mora')::boolean THEN v_txt := regexp_replace(v_txt, 'El incumplimiento de pago generará una mora [^\n]*', ''); END IF;
  -- Los renglones en blanco para llenar a mano no van en un documento que se firma en el celular.
  IF p_electronico THEN
    v_txt := regexp_replace(v_txt, 'El presente contrato se firma en la ciudad de _+ a los _+ días del mes de _+ del año _+\.', 'El presente contrato se firma de forma electrónica el ' || v_hoy || '.');
  END IF;
  RETURN jsonb_build_object(
    'empresa', jsonb_build_object('nombre', e.nombre, 'telefono', e.telefono, 'direccion', e.direccion, 'rfc', e.ruc, 'logo', e.logo_url),
    'cliente', jsonb_build_object('nombre', c.nombre_completo, 'dni', c.dni, 'direccion', v_dir, 'telefono', c.telefono),
    'folio', p.id_prestamo, 'fecha', v_hoy, 'campos', v_campos,
    'condiciones', (SELECT jsonb_agg(x) FROM jsonb_array_elements(jsonb_build_array(
      jsonb_build_array('Te prestan', d->>'monto_solicitado'), jsonb_build_array('Total a pagar', d->>'monto_total_pagar'), jsonb_build_array('Pagos', p.num_cuotas || ' de ' || v_cuota), jsonb_build_array('Frecuencia', initcap(p.frecuencia::text)),
      jsonb_build_array('Interés', (d->>'tasa_interes') || '% · ' || (d->>'modalidad')), jsonb_build_array('Recargo por atraso', d->>'valor_mora'), jsonb_build_array('Primer pago', d->>'fecha_primer_pago'), jsonb_build_array('Último pago', v_ult))) x
      WHERE x->>0 <> 'Recargo por atraso' OR (v_campos->>'clausula_mora')::boolean),
    'texto', public._contrato_llenar(v_txt, d),
    'pagare', CASE WHEN p_electronico AND coalesce(k.pagare_activo, true) THEN public._contrato_llenar(coalesce(nullif(btrim(k.pagare_plantilla), ''), v_pag), d) END,
    'cuotas', CASE WHEN (v_campos->>'tabla_amortizacion')::boolean THEN (SELECT coalesce(jsonb_agg(jsonb_build_array(a.num_cuota, to_char(a.fecha_vencimiento, 'DD/MM/YYYY'), s || to_char(a.capital, 'FM999,999,990.00'), s || to_char(a.interes, 'FM999,999,990.00'), s || to_char(a.capital_interes, 'FM999,999,990.00')) ORDER BY a.num_cuota), '[]')
                            FROM amortizacion a WHERE a.prestamo_id = p.id) ELSE '[]' END);
END $$;

-- El texto del contrato con la plantilla de la empresa, para el PDF de siempre.
CREATE OR REPLACE FUNCTION public.contrato_texto(p_prestamo uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo AND empresa_id = public._integ_empresa()) THEN RAISE EXCEPTION 'El préstamo no existe o no pertenece a tu empresa' USING ERRCODE = '42501'; END IF;
  PERFORM public._exigir_prestamo(p_prestamo);
  d := public._contrato_documento(p_prestamo, false);
  RETURN jsonb_build_object('texto', d->'texto', 'campos', d->'campos');
END $$;

-- El contrato que baja el cliente en su app lleva el mismo texto.
DO $$ DECLARE v text; v_a text := 'RETURN public._cli_documento(s.empresa, s.clientes, (p_datos->>''prestamo'')::uuid);';
BEGIN
  IF to_regprocedure('public.cli_app(text, text, jsonb)') IS NULL THEN RETURN; END IF;
  v := pg_get_functiondef('public.cli_app(text, text, jsonb)'::regprocedure);
  IF position('_contrato_documento' in v) > 0 THEN RETURN; END IF;
  IF position(v_a in v) = 0 THEN RAISE EXCEPTION 'cli_app cambió: no se encontró el documento'; END IF;
  EXECUTE replace(v, v_a, E'r := public._cli_documento(s.empresa, s.clientes, (p_datos->>''prestamo'')::uuid);\n    RETURN r || (SELECT jsonb_build_object(''texto'', dc.j->''texto'', ''campos'', dc.j->''campos'') FROM public._contrato_documento((p_datos->>''prestamo'')::uuid, false) dc(j));');
END $$;

-- ── Lo que usa la empresa ──
CREATE OR REPLACE FUNCTION public.tramite_crear(p_cliente uuid, p_prestamo uuid, p_pasos jsonb, p_firma boolean, p_para text DEFAULT 'equipo') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_emp uuid := public._integ_empresa(); c clientes; e empresas; v_tok text := replace(gen_random_uuid()::text, '-', ''); v_id uuid; v_doc jsonb; v_pasos jsonb; v_tel text; v_nom text; v_vence timestamptz; v_enl text;
BEGIN
  SELECT * INTO c FROM clientes WHERE id = p_cliente AND empresa_id = v_emp;
  IF NOT FOUND OR NOT public._cliente_en_alcance(p_cliente) THEN RAISE EXCEPTION 'El cliente no existe o no está asignado a ti' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM empresas WHERE id = v_emp;
  IF p_prestamo IS NOT NULL THEN
    PERFORM public._exigir_prestamo(p_prestamo);
    IF NOT EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo AND cliente_id = p_cliente AND empresa_id = v_emp) THEN RAISE EXCEPTION 'El préstamo no es de este cliente' USING ERRCODE = '42501'; END IF;
  END IF;
  IF p_firma THEN
    IF p_prestamo IS NULL THEN RAISE EXCEPTION 'Para firmar hace falta un préstamo'; END IF;
    IF EXISTS (SELECT 1 FROM prestamos WHERE id = p_prestamo AND estado::text IN ('Liquidado', 'Cancelado', 'Reestructurado')) THEN RAISE EXCEPTION 'Este préstamo ya no se puede firmar'; END IF;
    v_doc := public._contrato_documento(p_prestamo, true);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('tipo', t.tipo, 'obligatorio', coalesce((x->>'obligatorio')::boolean, true)) ORDER BY t.n), '[]') INTO v_pasos
    FROM (VALUES (1, 'ine_frente'), (2, 'ine_reverso'), (3, 'selfie'), (4, 'domicilio'), (5, 'fachada')) t(n, tipo) JOIN jsonb_array_elements(coalesce(p_pasos, '[]')) x ON x->>'tipo' = t.tipo;
  IF v_pasos = '[]' AND v_doc IS NULL THEN RAISE EXCEPTION 'Elige al menos una foto o la firma'; END IF;
  IF p_para NOT IN ('equipo', 'cliente') THEN RAISE EXCEPTION 'Opción inválida'; END IF;
  IF p_para = 'cliente' THEN
    v_tel := public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais));
    IF v_tel IS NULL THEN RAISE EXCEPTION 'El cliente no tiene un teléfono válido'; END IF;
    IF NOT EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = v_emp AND activo) THEN RAISE EXCEPTION 'Conecta WhatsApp para mandarle el enlace'; END IF;
  END IF;
  IF (SELECT count(*) FROM tramites_movil WHERE empresa_id = v_emp AND created_at > now() - interval '1 hour') >= 120 THEN RAISE EXCEPTION 'Se crearon muchos enlaces en la última hora. Espera un poco.'; END IF;

  -- Un enlace nuevo deja sin efecto los que nadie terminó.
  UPDATE tramites_movil SET estado = 'cancelado' WHERE cliente_id = p_cliente AND prestamo_id IS NOT DISTINCT FROM p_prestamo AND estado IN ('pendiente', 'abierto');
  v_vence := now() + CASE p_para WHEN 'cliente' THEN interval '48 hours' ELSE interval '30 minutes' END;
  INSERT INTO tramites_movil (empresa_id, cliente_id, prestamo_id, creado_por, para, token_hash, codigo, pasos, documento, documento_hash, vence)
  VALUES (v_emp, p_cliente, p_prestamo, auth.uid(), p_para, encode(sha256(v_tok::bytea), 'hex'), upper(right(replace(gen_random_uuid()::text, '-', ''), 20)), v_pasos, v_doc, encode(sha256(convert_to(v_doc::text, 'UTF8')), 'hex'), v_vence) RETURNING id INTO v_id;
  v_enl := 'https://finamec.com/t/' || v_tok;
  IF p_para = 'cliente' THEN
    v_nom := initcap(split_part(btrim(c.nombre_completo), ' ', 1));
    INSERT INTO whatsapp_cola (empresa_id, telefono, tipo, mensaje, referencia_id, datos, clave, caduca_at, creado_por)
    VALUES (v_emp, v_tel, 'tramite', format(E'Hola, %s 👋\n\n*%s* te invita a terminar tu trámite desde tu celular%s. Toma unos 3 minutos.\n\nEntra aquí:\n%s\n\nEl enlace es solo para ti y vence en 48 horas. Nunca te pediremos contraseñas ni dinero.', v_nom, e.nombre,
              CASE WHEN v_doc IS NULL THEN ': fotos de tus documentos' WHEN v_pasos = '[]' THEN ': tu firma' ELSE ': fotos de tus documentos y tu firma' END, v_enl),
            p_prestamo, jsonb_build_object('plantilla', 'finamec_tramite', 'variables', jsonb_build_array(v_nom, e.nombre, v_enl)), 'tramite:' || v_id, v_vence, auth.uid());
  END IF;
  RETURN jsonb_build_object('id', v_id, 'token', v_tok, 'vence', v_vence);
END $$;

-- Cómo va: lo pregunta la pantalla de la computadora mientras tiene el código abierto.
CREATE OR REPLACE FUNCTION public.tramite_estado(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('estado', CASE WHEN t.estado IN ('pendiente', 'abierto') AND t.vence <= now() THEN 'vencido' ELSE t.estado END, 'firmado', t.firma IS NOT NULL, 'pdf', t.pdf_ruta,
           'fotos', (SELECT coalesce(jsonb_object_agg(a.tipo, a.ruta), '{}') FROM expediente_archivos a WHERE a.tramite_id = t.id AND a.tipo <> 'contrato'))
    FROM tramites_movil t WHERE t.id = p_id AND t.empresa_id = public.get_user_empresa_id() AND public._cliente_en_alcance(t.cliente_id)
$$;

CREATE OR REPLACE FUNCTION public.tramite_cancelar(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH t AS (UPDATE tramites_movil SET estado = 'cancelado' WHERE id = p_id AND empresa_id = public.get_user_empresa_id() AND public._cliente_en_alcance(cliente_id) AND estado IN ('pendiente', 'abierto') RETURNING id)
  DELETE FROM whatsapp_cola q USING t WHERE q.clave = 'tramite:' || t.id AND q.estado IN ('pendiente', 'error')
$$;

-- Fotos y contratos firmados de un cliente, lo más nuevo primero.
CREATE OR REPLACE FUNCTION public.expediente_ver(p_cliente uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN public._cliente_en_alcance(p_cliente) THEN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo, 'ruta', a.ruta, 'fecha', a.created_at, 'prestamo', a.prestamo_id, 'folio', p.id_prestamo, 'codigo', CASE WHEN a.tipo = 'contrato' THEN t.codigo END) ORDER BY a.created_at DESC)
      FROM expediente_archivos a LEFT JOIN tramites_movil t ON t.id = a.tramite_id LEFT JOIN prestamos p ON p.id = a.prestamo_id WHERE a.cliente_id = p_cliente), '[]') ELSE '[]' END
$$;

-- Quitar una foto. El contrato firmado no se borra.
CREATE OR REPLACE FUNCTION public.expediente_borrar(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.tiene_permiso('clientes', 'editar') THEN RAISE EXCEPTION 'No tienes permiso para borrar fotos' USING ERRCODE = '42501'; END IF;
  DELETE FROM expediente_archivos WHERE id = p_id AND empresa_id = public.get_user_empresa_id() AND tipo <> 'contrato' AND public._cliente_en_alcance(cliente_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Esa foto ya no existe o no se puede borrar'; END IF;
END $$;

-- ── Lo que usa el celular, siempre a través de la función tramite-movil ──
CREATE OR REPLACE FUNCTION public._tramite_sesion(p_token text, p_sesion text) RETURNS public.tramites_movil
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t tramites_movil;
BEGIN
  SELECT * INTO t FROM tramites_movil WHERE token_hash = encode(sha256(coalesce(p_token, '')::bytea), 'hex') FOR UPDATE;
  IF NOT FOUND OR t.estado = 'cancelado' THEN RAISE EXCEPTION 'Este enlace ya no sirve. Pide uno nuevo.'; END IF;
  IF t.sesion_hash IS DISTINCT FROM encode(sha256(coalesce(p_sesion, '')::bytea), 'hex') THEN RAISE EXCEPTION 'Este enlace ya se abrió en otro celular. Pide uno nuevo.'; END IF;
  IF t.estado <> 'terminado' AND t.vence <= now() THEN RAISE EXCEPTION 'Este enlace ya venció. Pide uno nuevo.'; END IF;
  RETURN t;
END $$;

-- Antes de empezar solo se ve de quién es el trámite. No amarra el enlace: WhatsApp y otros lo abren para la vista previa.
CREATE OR REPLACE FUNCTION public.tramite_ver(p_token text, p_sesion text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('estado', CASE WHEN t.estado IN ('terminado', 'cancelado') THEN t.estado WHEN t.vence <= now() THEN 'vencido'
             WHEN t.sesion_hash IS NOT NULL AND t.sesion_hash IS DISTINCT FROM encode(sha256(coalesce(p_sesion, '')::bytea), 'hex') THEN 'otro' ELSE t.estado END,
           'empresa', e.nombre, 'logo', e.logo_url, 'nombre', initcap(split_part(btrim(c.nombre_completo), ' ', 1)), 'fotos', jsonb_array_length(t.pasos), 'firma', t.documento IS NOT NULL)
    FROM tramites_movil t JOIN empresas e ON e.id = t.empresa_id JOIN clientes c ON c.id = t.cliente_id WHERE t.token_hash = encode(sha256(coalesce(p_token, '')::bytea), 'hex')
$$;

CREATE OR REPLACE FUNCTION public.tramite_abrir(p_token text, p_sesion text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t tramites_movil;
BEGIN
  IF length(coalesce(p_sesion, '')) < 32 THEN RAISE EXCEPTION 'Abre el enlace de nuevo'; END IF;
  UPDATE tramites_movil SET sesion_hash = encode(sha256(p_sesion::bytea), 'hex'), estado = 'abierto', abierto_en = now(), vence = greatest(vence, now() + interval '1 hour')
   WHERE token_hash = encode(sha256(coalesce(p_token, '')::bytea), 'hex') AND estado = 'pendiente' AND sesion_hash IS NULL AND vence > now();
  t := public._tramite_sesion(p_token, p_sesion);
  RETURN jsonb_build_object('estado', t.estado, 'pasos', t.pasos, 'documento', t.documento, 'firmado', t.firma IS NOT NULL, 'codigo', CASE WHEN t.pdf_ruta IS NOT NULL THEN t.codigo END,
    'hechas', (SELECT coalesce(jsonb_agg(a.tipo), '[]') FROM expediente_archivos a WHERE a.tramite_id = t.id));
END $$;

-- Con p_ruta nula solo revisa que se pueda subir y dice en qué carpeta va.
CREATE OR REPLACE FUNCTION public.tramite_foto(p_token text, p_sesion text, p_tipo text, p_ruta text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t tramites_movil := public._tramite_sesion(p_token, p_sesion); v_antes text;
BEGIN
  IF t.estado <> 'abierto' THEN RAISE EXCEPTION 'Este trámite ya se terminó'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t.pasos) x WHERE x->>'tipo' = p_tipo) THEN RAISE EXCEPTION 'Esa foto no se pidió'; END IF;
  IF p_ruta IS NOT NULL THEN
    DELETE FROM expediente_archivos WHERE tramite_id = t.id AND tipo = p_tipo RETURNING ruta INTO v_antes;
    INSERT INTO expediente_archivos (empresa_id, cliente_id, prestamo_id, tramite_id, tipo, ruta, hash) VALUES (t.empresa_id, t.cliente_id, t.prestamo_id, t.id, p_tipo, p_ruta, p_hash);
  END IF;
  RETURN jsonb_build_object('empresa', t.empresa_id, 'anterior', v_antes);
END $$;

-- Guarda la firma y entrega lo necesario para armar el PDF. p_firma nula: no cambia la que ya estaba.
CREATE OR REPLACE FUNCTION public.tramite_firmar(p_token text, p_sesion text, p_firma jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t tramites_movil := public._tramite_sesion(p_token, p_sesion); v_falta text;
BEGIN
  IF t.estado = 'terminado' THEN RETURN jsonb_build_object('terminado', true, 'codigo', CASE WHEN t.pdf_ruta IS NOT NULL THEN t.codigo END); END IF;
  SELECT x->>'tipo' INTO v_falta FROM jsonb_array_elements(t.pasos) x WHERE (x->>'obligatorio')::boolean AND NOT EXISTS (SELECT 1 FROM expediente_archivos a WHERE a.tramite_id = t.id AND a.tipo = x->>'tipo') LIMIT 1;
  IF v_falta IS NOT NULL THEN RAISE EXCEPTION 'Falta una foto por tomar'; END IF;
  IF t.documento IS NOT NULL THEN
    IF p_firma IS NOT NULL THEN
      UPDATE tramites_movil SET firma = p_firma || jsonb_build_object('fecha', now()) WHERE id = t.id RETURNING * INTO t;
    END IF;
    IF t.firma IS NULL THEN RAISE EXCEPTION 'Falta tu firma'; END IF;
  END IF;
  RETURN jsonb_build_object('terminado', false, 'id', t.id, 'empresa', t.empresa_id, 'codigo', t.codigo, 'documento', t.documento, 'documento_hash', t.documento_hash, 'firma', t.firma,
    'fotos', (SELECT coalesce(jsonb_agg(jsonb_build_object('tipo', a.tipo, 'hash', a.hash, 'fecha', a.created_at) ORDER BY a.created_at), '[]') FROM expediente_archivos a WHERE a.tramite_id = t.id));
END $$;

CREATE OR REPLACE FUNCTION public.tramite_terminar(p_token text, p_sesion text, p_ruta text, p_hash text, p_copia text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t tramites_movil := public._tramite_sesion(p_token, p_sesion); c clientes; e empresas; v_tel text; v_nom text; v_enl text;
BEGIN
  IF t.estado = 'terminado' THEN RETURN jsonb_build_object('codigo', CASE WHEN t.pdf_ruta IS NOT NULL THEN t.codigo END, 'empresa', t.empresa_id, 'repetido', true); END IF;
  IF t.documento IS NOT NULL AND (t.firma IS NULL OR p_ruta IS NULL) THEN RAISE EXCEPTION 'Falta tu firma'; END IF;
  IF t.documento IS NULL THEN PERFORM public.tramite_firmar(p_token, p_sesion, NULL); p_ruta := NULL; p_hash := NULL; END IF;
  UPDATE tramites_movil SET estado = 'terminado', terminado_en = now(), pdf_ruta = p_ruta, pdf_hash = p_hash WHERE id = t.id;
  SELECT * INTO c FROM clientes WHERE id = t.cliente_id;
  SELECT * INTO e FROM empresas WHERE id = t.empresa_id;
  IF p_ruta IS NOT NULL THEN
    INSERT INTO expediente_archivos (empresa_id, cliente_id, prestamo_id, tramite_id, tipo, ruta, hash) VALUES (t.empresa_id, t.cliente_id, t.prestamo_id, t.id, 'contrato', p_ruta, p_hash);
  END IF;
  INSERT INTO notificaciones (empresa_id, user_id, tipo, titulo, mensaje, link)
  VALUES (t.empresa_id, t.creado_por, 'tramite', CASE WHEN p_ruta IS NULL THEN 'Fotos recibidas' ELSE 'Contrato firmado' END,
          c.nombre_completo || CASE WHEN p_ruta IS NULL THEN ' terminó de mandar sus fotos' ELSE ' firmó su contrato ' || coalesce(t.documento->>'folio', '') END, CASE WHEN t.prestamo_id IS NULL THEN '/clientes/' || t.cliente_id ELSE '/prestamos/' || t.prestamo_id END);
  -- La copia del cliente. Si no sale, el trámite ya quedó guardado.
  IF p_ruta IS NOT NULL THEN
    BEGIN
      v_tel := public._wa_tel(c.telefono, coalesce(c.lada_pais, e.lada_pais));
      IF v_tel IS NOT NULL AND EXISTS (SELECT 1 FROM whatsapp_config WHERE empresa_id = t.empresa_id AND activo) THEN
        v_nom := initcap(split_part(btrim(c.nombre_completo), ' ', 1)); v_enl := 'https://finamec.com/f/' || t.codigo;
        INSERT INTO whatsapp_cola (empresa_id, telefono, tipo, mensaje, media_url, media_tipo, media_nombre, referencia_id, datos, clave, creado_por)
        VALUES (t.empresa_id, v_tel, 'tramite', format(E'Listo, %s ✅\n\nTu contrato con *%s* quedó firmado. Esta es tu copia; guárdala.\n\nTambién la puedes descargar aquí:\n%s', v_nom, e.nombre, v_enl),
                p_copia, CASE WHEN p_copia IS NOT NULL THEN 'file' END, CASE WHEN p_copia IS NOT NULL THEN 'contrato-firmado-' || coalesce(t.documento->>'folio', t.codigo) || '.pdf' END, t.prestamo_id,
                jsonb_build_object('plantilla', 'finamec_contrato_firmado', 'variables', jsonb_build_array(v_nom, e.nombre, v_enl)), 'firma:' || t.id, t.creado_por);
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'tramite %: no se pudo encolar la copia: %', t.id, SQLERRM;
    END;
  END IF;
  RETURN jsonb_build_object('codigo', CASE WHEN p_ruta IS NOT NULL THEN t.codigo END, 'empresa', t.empresa_id);
END $$;

-- Comprobante público: el código viene impreso en el contrato firmado.
CREATE OR REPLACE FUNCTION public.firma_publica(p_codigo text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('empresa', e.nombre, 'telefono', e.telefono, 'folio', t.documento->>'folio', 'monto', (SELECT x->>1 FROM jsonb_array_elements(t.documento->'condiciones') x WHERE x->>0 = 'Total a pagar'),
           'cliente', split_part(btrim(c.nombre_completo), ' ', 1) || coalesce(' ' || nullif(left(split_part(btrim(c.nombre_completo), ' ', 2), 1), '') || '.', ''), 'firmado', t.firma->>'fecha', 'hash', t.pdf_hash)
    FROM tramites_movil t JOIN empresas e ON e.id = t.empresa_id JOIN clientes c ON c.id = t.cliente_id
   WHERE t.codigo = upper(regexp_replace(coalesce(p_codigo, ''), '[^0-9a-zA-Z]', '', 'g')) AND t.estado = 'terminado' AND t.pdf_ruta IS NOT NULL
$$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['_cliente_en_alcance(uuid)', '_contrato_llenar(text, jsonb)', '_contrato_documento(uuid, boolean)', '_tramite_sesion(text, text)', 'tramite_ver(text, text)', 'tramite_abrir(text, text)',
                           'tramite_foto(text, text, text, text, text)', 'tramite_firmar(text, text, jsonb)', 'tramite_terminar(text, text, text, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['_expediente_mio(text)', 'contrato_texto(uuid)', 'tramite_crear(uuid, uuid, jsonb, boolean, text)', 'tramite_estado(uuid)', 'tramite_cancelar(uuid)', 'expediente_ver(uuid)', 'expediente_borrar(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
  REVOKE ALL ON FUNCTION public.firma_publica(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.firma_publica(text) TO anon, authenticated, service_role;
END $$;

-- ── Archivos: almacén privado. Escribe solo el servidor; lee quien ve al cliente ──
DO $$ BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('expedientes', 'expedientes', false, 5242880, ARRAY['image/webp', 'image/jpeg', 'application/pdf']) ON CONFLICT (id) DO NOTHING;
    DROP POLICY IF EXISTS expedientes_select ON storage.objects;
    CREATE POLICY expedientes_select ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'expedientes' AND public._expediente_mio(name));
    -- Lo que ya no está en ningún expediente (foto repetida o cliente borrado) se limpia al día siguiente.
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.expedientes_huerfanos() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $q$
        SELECT o.name FROM storage.objects o WHERE o.bucket_id = 'expedientes' AND o.created_at < now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM public.expediente_archivos a WHERE a.ruta = o.name) LIMIT 1000
      $q$ $f$;
    REVOKE ALL ON FUNCTION public.expedientes_huerfanos() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.expedientes_huerfanos() TO service_role;
  END IF;
END $$;
