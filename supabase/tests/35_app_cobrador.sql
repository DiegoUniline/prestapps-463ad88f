-- App del cobrador: ruta del día, visita con ubicación, reparto del cobro y jornada.
BEGIN;
SELECT tests.as_user(tests.id('cob_a'));
CREATE TEMP TABLE r AS SELECT public.ruta_hoy(tests.id('cob_a'))->0 AS j;
SELECT tests.eq((SELECT (j->>'cliente') || '|' || (j->>'cuota') || '|' || (j->>'cuotas') || '|' || (j->>'saldo') || '|' || (j->>'debe') || '|' || (j->>'mora') || '|' || (j->>'cuotaMonto') || '|' || (j->>'vencidas') FROM r),
  'Cliente A|1|4|1220|1220|20|320|4', 'ruta_hoy: cuota siguiente, saldo, adeudo y mora');
SELECT tests.eq((SELECT j->'promesa'->>'monto' FROM r), '300', 'ruta_hoy trae la promesa pendiente');
SELECT tests.eq(jsonb_array_length(public.ruta_hoy(NULL)), 1, 'el cobrador solo ve lo suyo aunque pida toda la empresa');
SELECT tests.eq(public.ruta_hoy(NULL, tests.id('pre_b')), '[]'::jsonb, 'ruta_hoy no trae préstamos de otra empresa');

-- ── Jornada ──
SELECT tests.eq(public.mi_jornada()->>'jornada', NULL, 'sin jornada abierta');
SELECT tests.throws($$SELECT public.jornada_abrir(-1)$$, 'P0001', '%negativo%', 'fondo negativo rechazado');
SELECT tests.eq((public.jornada_abrir(500)->'jornada'->>'fondo')::numeric, 500::numeric, 'abre con fondo');
SELECT tests.eq((public.jornada_abrir(900)->'jornada'->>'fondo')::numeric, 500::numeric, 'abrir dos veces no crea otra ni cambia el fondo');
SELECT tests.throws($$INSERT INTO public.jornadas (empresa_id, cobrador_id, desde) SELECT public.get_user_empresa_id(), auth.uid(), now()$$, '42501', NULL, 'nadie escribe jornadas a mano');
SELECT tests.throws($$UPDATE public.jornadas SET fondo = 0$$, '42501', NULL, 'nadie edita jornadas a mano');

-- Cobro sin distribución: el servidor reparte 350 = cuota 1 (20 mora + 50 interés + 250 capital) + 30 de interés de la cuota 2.
CREATE TEMP TABLE p AS SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000f1', 'pago', jsonb_build_object(
  'p_prestamo_id', tests.id('pre_a'), 'p_caja_id', tests.id('caja_a1'), 'p_monto', 350, 'p_metodo', 'Efectivo', 'p_fecha_pago', current_date, 'p_distribution', NULL)) AS j;
SELECT tests.eq((SELECT aplicado_mora || '|' || aplicado_interes || '|' || aplicado_capital FROM public.pagos WHERE id = (SELECT (j->>'pago_id')::uuid FROM p)), '20.00|80.00|250.00', 'el servidor reparte mora, interés y capital');
SELECT tests.eq((SELECT string_agg(num_cuota || ':' || saldo_total, ',' ORDER BY num_cuota) FROM public.amortizacion WHERE prestamo_id = tests.id('pre_a')), '1:0,2:270.00,3:300,4:300', 'saldos por cuota tras el reparto');
SELECT tests.throws(format($$SELECT public.registrar_pago_completo(%L, NULL, %L, NULL, NULL, NULL, 5000, 'Efectivo', current_date)$$, tests.id('pre_a'), tests.id('caja_a1')),
  'P0001', '%mayor al saldo pendiente%', 'cobrar de más se rechaza');
SELECT tests.lives(format($$SELECT public.registrar_pago_completo(%L, NULL, %L, NULL, NULL, NULL, 70, 'Transferencia', current_date)$$, tests.id('pre_a'), tests.id('caja_a1')), 'transferencia sin distribución');
SELECT tests.eq((SELECT (j->>'cobradoHoy') || '|' || coalesce(j->>'promesa', 'sin') || '|' || (j->>'cuota') || '|' || (j->>'cuotaMonto') FROM (SELECT public.ruta_hoy(NULL, tests.id('pre_a'))->0 AS j) x),
  '420.00|sin|2|200.00', 'tras cobrar lo prometido la promesa desaparece de la ruta');

-- ── Visita ──
SELECT tests.lives(format($$SELECT public.ejecutar_operacion('00000000-0000-0000-0000-0000000000f2', 'visita', jsonb_build_object('p_prestamo_id', %L, 'p_resultado', 'no_encontrado',
  'p_gps_lat', 19.4, 'p_gps_lng', -99.1, 'p_gps_precision', 12, 'p_foto', %L || '/00000000-0000-0000-0000-0000000000aa.webp'))$$, tests.id('pre_a'), tests.id('emp_a')), 'visita con foto y ubicación');
SELECT tests.eq((SELECT gps_precision || '|' || gps_lat || '|' || (foto IS NOT NULL) FROM public.crm_gestiones WHERE resultado = 'no_encontrado' AND tipo_gestion = 'visita' AND prestamo_id = tests.id('pre_a') AND created_at = now()), '12|19.4|true', 'la visita guarda precisión, punto y foto');
SELECT tests.throws(format($$SELECT public.registrar_visita(%L, NULL, 'sin_dinero', p_foto => %L || '/00000000-0000-0000-0000-0000000000aa.webp')$$, tests.id('pre_a'), tests.id('emp_b')), '42501', NULL, 'foto de otra empresa rechazada');
SELECT tests.eq(public.ruta_hoy(NULL, tests.id('pre_a'))->0->'visita'->>'resultado', 'no_encontrado', 'la ruta muestra la visita de hoy');

-- ── Ubicación ──
SELECT tests.throws(format($$SELECT public.cliente_guardar_ubicacion(%L, 1, 1)$$, tests.id('cli_a')), '42501', NULL, 'el cobrador no corrige una ubicación existente');
SELECT tests.throws($$SELECT * FROM public.ubicaciones_sugeridas()$$, '42501', NULL, 'el cobrador no ve las sugerencias');
SELECT tests.as_postgres();
UPDATE public.clientes SET gps_lat = NULL, gps_lng = NULL WHERE id = tests.id('cli_a');
UPDATE public.pagos SET gps_lat = 19.5, gps_lng = -99.2 WHERE id IN (tests.id('pago_a1'), tests.id('pago_a4'));
SELECT tests.as_user(tests.id('admin_a'));
SELECT tests.eq((SELECT cliente || '|' || lat || '|' || dias FROM public.ubicaciones_sugeridas()), 'Cliente A|19.5|2', 'sugiere el punto donde se le cobró en 2 días');
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq((SELECT count(*) FROM public.ubicaciones_sugeridas()), 0::bigint, 'otra empresa no ve la sugerencia');
SELECT tests.as_user(tests.id('cob_a'));
SELECT tests.lives(format($$SELECT public.cliente_guardar_ubicacion(%L, 19.45, -99.15)$$, tests.id('cli_a')), 'el cobrador la pone cuando falta');

-- ── Cierre ── (los cobros de la prueba comparten hora: se separan del inicio)
SELECT tests.as_postgres();
UPDATE public.jornadas SET desde = now() - interval '1 hour';
SELECT tests.as_user(tests.id('cob_a'));
CREATE TEMP TABLE jo AS SELECT public.mi_jornada()->'jornada' AS j;
SELECT tests.eq((SELECT (j->>'efectivo')::numeric || '|' || (j->>'otros')::numeric || '|' || (j->>'cobros') || '|' || (j->>'esperado')::numeric || '|' || (j->>'visitas') FROM jo), '350.00|70.00|2|850.00|1', 'totales de la jornada: efectivo aparte de transferencias');
SELECT tests.eq((public.mi_jornada()->>'enManoAntes')::numeric, 400::numeric, 'efectivo de días anteriores aparte');
SELECT tests.throws(format($$SELECT public.jornada_cerrar(%L, 800, 30)$$, (SELECT j->>'id' FROM jo)), 'P0001', '%gastó%', 'gasto sin nota rechazado');
SELECT tests.throws(format($$SELECT public.jornada_cerrar(%L, 800, 30, 'Gasolina')$$, (SELECT j->>'id' FROM jo)), 'P0001', '%motivo%', 'diferencia sin motivo rechazada');
SELECT tests.eq((public.jornada_cerrar((SELECT (j->>'id')::uuid FROM jo), 800, 30, 'Gasolina', 'Cambio')->>'diferencia')::numeric, -20::numeric, 'cierra con faltante de 20');
SELECT tests.eq((public.jornada_cerrar((SELECT (j->>'id')::uuid FROM jo), 1, 0)->>'contado')::numeric, 800::numeric, 'cerrar dos veces no cambia el arqueo');
SELECT tests.throws(format($$SELECT public.jornada_recibir(%L, %L, 800, 820)$$, (SELECT j->>'id' FROM jo), tests.id('caja_a1')), '42501', NULL, 'el cobrador no recibe su propia entrega');
SELECT tests.throws($$SELECT public.jornadas_por_recibir()$$, '42501', NULL, 'el cobrador no ve las entregas');

-- ── Entrega ──
SELECT tests.as_user(tests.id('admin_b'));
SELECT tests.eq(public.jornadas_por_recibir(), '[]'::jsonb, 'otra empresa no ve la entrega');
SELECT tests.throws(format($$SELECT public.jornada_recibir(%L, %L, 800, 820)$$, (SELECT j->>'id' FROM jo), tests.id('caja_b1')), '42501', NULL, 'otra empresa no la recibe');
SELECT tests.as_user(tests.id('sup_a'));
SELECT tests.eq((public.jornadas_por_recibir()->0->>'esperado')::numeric, 820::numeric, 'el supervisor ve lo esperado');
SELECT tests.throws(format($$SELECT public.jornada_recibir(%L, %L, 800, 999)$$, (SELECT j->>'id' FROM jo), tests.id('caja_a1')), '40001', NULL, 'si los cobros cambiaron, vuelve a revisar');
CREATE TEMP TABLE antes AS SELECT saldo_actual AS s FROM public.cajas WHERE id = tests.id('caja_a1');
SELECT tests.eq((public.jornada_recibir((SELECT (j->>'id')::uuid FROM jo), tests.id('caja_a1'), 800, 820)->>'diferencia')::numeric, -20::numeric, 'recibe 800');
SELECT tests.eq((SELECT saldo_actual FROM public.cajas WHERE id = tests.id('caja_a1')) - (SELECT s FROM antes), -50::numeric, 'la caja baja solo por gastos (30) y faltante (20); los cobros ya estaban');
SELECT tests.eq((SELECT estado || '|' || recibido || '|' || (corte_id IS NOT NULL) FROM public.jornadas), 'recibida|800.00|true', 'jornada recibida con su corte');
SELECT tests.throws(format($$SELECT public.jornada_recibir(%L, %L, 800, 820)$$, (SELECT j->>'id' FROM jo), tests.id('caja_a1')), '40001', NULL, 'no se recibe dos veces');
SELECT tests.as_postgres();
SELECT tests.eq((SELECT count(*) FROM public.pagos WHERE corte_id = (SELECT corte_id FROM public.jornadas)), 2::bigint, 'el corte lleva solo los cobros de la jornada');
SELECT tests.eq((SELECT efectivo_en_mano FROM public.profiles WHERE id = tests.id('cob_a')), 500::numeric, 'el efectivo de antes sigue en mano');
ROLLBACK;
