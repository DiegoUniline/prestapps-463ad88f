/**
 * Datos de demostración para grabar videos (solo la empresa Uniline).
 * Genera el SQL: npx vite-node supabase/demo/generar.ts > demo.sql
 * Las fechas son relativas a hoy y las cuotas se calculan con las mismas fórmulas de la app.
 * Se niega a correr si la empresa ya tiene préstamos.
 */
import { addDays, format } from "date-fns";
import { calcularAmortizacion, calcularInteresTotal, type Frecuencia, type Modalidad } from "../../src/lib/financial";
import { hoyNegocioDate } from "../../src/lib/fechaNegocio";

type Tipo = "prestamo" | "venta_producto" | "venta_servicio" | "venta_seguro";
/** aldia: todo lo vencido pagado · atraso: deja `n` cuotas vencidas · parcial: además abona media cuota de la siguiente */
type Modo = "nuevo" | "aldia" | "atraso" | "parcial" | "liquidado" | "anticipado" | "descuento" | "cancelado" | "juridico" | "reestructurado" | "inicial";
interface Caso {
  tipo?: Tipo; frec: Frecuencia; mod?: Modalidad; monto: number; cuotas: number; tasa: number;
  /** Cuotas que ya vencieron antes de hoy (si `hoy`, la siguiente vence hoy). */
  vencidas: number; hoy?: boolean; modo: Modo; n?: number; mora?: ["fijo" | "porcentaje", number]; cuotaRed?: number; notas?: string; caja?: number;
}

const CLIENTES = 40;
const DIAS: Record<Frecuencia, number> = { diario: 1, semanal: 7, quincenal: 15, mensual: 30 };

const casos: Caso[] = [
  // Préstamos: cada frecuencia con interés fijo y sobre saldos insolutos
  { frec: "diario", monto: 3000, cuotas: 30, tasa: 20, vencidas: 12, hoy: true, modo: "aldia" },
  { frec: "diario", mod: "insolutos", monto: 5000, cuotas: 40, tasa: 25, vencidas: 15, hoy: true, modo: "atraso", n: 3, mora: ["fijo", 10] },
  { frec: "semanal", monto: 10000, cuotas: 16, tasa: 40, vencidas: 7, hoy: true, modo: "aldia", mora: ["fijo", 20] },
  { frec: "semanal", mod: "insolutos", monto: 15000, cuotas: 20, tasa: 45, vencidas: 9, hoy: true, modo: "aldia" },
  { frec: "quincenal", monto: 20000, cuotas: 12, tasa: 36, vencidas: 4, hoy: true, modo: "aldia", mora: ["porcentaje", 1] },
  { frec: "quincenal", mod: "insolutos", monto: 25000, cuotas: 10, tasa: 30, vencidas: 5, modo: "atraso", n: 1, mora: ["porcentaje", 1] },
  { frec: "mensual", monto: 50000, cuotas: 12, tasa: 48, vencidas: 4, modo: "aldia", mora: ["fijo", 50] },
  { frec: "mensual", mod: "insolutos", monto: 80000, cuotas: 18, tasa: 54, vencidas: 5, modo: "aldia" },
  // Ventas a crédito: productos, servicios y seguros
  { tipo: "venta_producto", frec: "semanal", monto: 6500, cuotas: 26, tasa: 35, vencidas: 10, hoy: true, modo: "aldia", notas: "Refrigerador" },
  { tipo: "venta_producto", frec: "quincenal", monto: 12800, cuotas: 12, tasa: 30, vencidas: 5, modo: "atraso", n: 2, mora: ["fijo", 15], notas: "Motocicleta" },
  { tipo: "venta_producto", frec: "mensual", mod: "insolutos", monto: 18500, cuotas: 12, tasa: 28, vencidas: 3, modo: "aldia", notas: "Sala y comedor" },
  { tipo: "venta_servicio", frec: "semanal", monto: 3200, cuotas: 8, tasa: 15, vencidas: 3, hoy: true, modo: "parcial", notas: "Instalación eléctrica" },
  { tipo: "venta_servicio", frec: "mensual", monto: 9000, cuotas: 6, tasa: 18, vencidas: 2, modo: "aldia", notas: "Tratamiento dental" },
  { tipo: "venta_seguro", frec: "mensual", monto: 7200, cuotas: 12, tasa: 10, vencidas: 4, modo: "aldia", notas: "Seguro de auto" },
  { tipo: "venta_seguro", frec: "quincenal", monto: 3600, cuotas: 8, tasa: 12, vencidas: 3, modo: "atraso", n: 1, mora: ["fijo", 10], notas: "Seguro de vida" },
  // Estados: recién creado, pago parcial, vencidos, liquidados, cancelado, jurídico, reestructurado y carga inicial
  { frec: "semanal", monto: 8000, cuotas: 12, tasa: 30, vencidas: 0, modo: "nuevo" },
  { frec: "quincenal", monto: 30000, cuotas: 14, tasa: 42, vencidas: 0, modo: "nuevo" },
  { frec: "semanal", monto: 5000, cuotas: 10, tasa: 25, vencidas: 4, hoy: true, modo: "parcial" },
  { frec: "semanal", monto: 7000, cuotas: 14, tasa: 35, vencidas: 8, hoy: true, modo: "atraso", n: 2, mora: ["fijo", 20] },
  { frec: "semanal", monto: 12000, cuotas: 16, tasa: 40, vencidas: 10, hoy: true, modo: "atraso", n: 4, mora: ["porcentaje", 1] },
  { frec: "mensual", monto: 40000, cuotas: 10, tasa: 40, vencidas: 5, modo: "atraso", n: 2, mora: ["fijo", 40] },
  { frec: "diario", monto: 2000, cuotas: 20, tasa: 20, vencidas: 14, hoy: true, modo: "atraso", n: 5, mora: ["fijo", 5] },
  { frec: "semanal", monto: 4000, cuotas: 8, tasa: 20, vencidas: 8, modo: "liquidado" },
  { frec: "quincenal", monto: 9000, cuotas: 6, tasa: 24, vencidas: 6, modo: "liquidado" },
  { tipo: "venta_producto", frec: "semanal", monto: 2800, cuotas: 10, tasa: 20, vencidas: 10, modo: "liquidado", notas: "Celular" },
  { frec: "mensual", monto: 20000, cuotas: 12, tasa: 36, vencidas: 4, modo: "anticipado" },
  { frec: "semanal", monto: 6000, cuotas: 12, tasa: 30, vencidas: 5, modo: "descuento" },
  { frec: "semanal", monto: 5000, cuotas: 10, tasa: 25, vencidas: 0, modo: "cancelado" },
  { frec: "mensual", monto: 35000, cuotas: 12, tasa: 48, vencidas: 7, modo: "juridico", n: 5, mora: ["fijo", 50] },
  { frec: "semanal", monto: 10000, cuotas: 12, tasa: 30, vencidas: 7, modo: "reestructurado", n: 3, mora: ["fijo", 15] },
  { frec: "semanal", monto: 14000, cuotas: 20, tasa: 45, vencidas: 9, hoy: true, modo: "inicial" },
  { frec: "semanal", monto: 6000, cuotas: 12, tasa: 27, cuotaRed: 650, vencidas: 5, hoy: true, modo: "aldia", notas: "Cuota redondeada" },
  // Cartera de volumen para que las listas y gráficas se vean llenas
  ...Array.from({ length: 18 }, (_, i): Caso => ({
    frec: (["semanal", "semanal", "quincenal", "semanal", "mensual", "diario"] as const)[i % 6],
    monto: 3000 + ((i * 3700) % 22000), cuotas: [12, 16, 10, 20, 12, 30][i % 6], tasa: [30, 40, 32, 45, 48, 20][i % 6],
    vencidas: [5, 9, 4, 12, 3, 10][i % 6], hoy: i % 3 !== 2, modo: i % 5 === 3 ? "atraso" : "aldia", n: 1 + (i % 2), mora: ["fijo", 15], caja: 1 + (i % 2),
  })),
];

const q = (v: unknown) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);
const iso = (d: Date) => format(d, "yyyy-MM-dd");
const hoy = hoyNegocioDate();
const sql: string[] = [];

casos.forEach((c, i) => {
  const cliente = (i % CLIENTES) + 1;
  const paso = DIAS[c.frec];
  const mod = c.mod ?? "fijo";
  // La primera cuota se coloca hacia atrás para que `vencidas` cuotas queden antes de hoy.
  let primer = addDays(hoy, c.vencidas ? -(c.vencidas * paso) + (c.hoy ? 0 : Math.ceil(paso / 2)) : c.modo === "nuevo" || c.modo === "cancelado" ? paso - 2 : paso);
  let filas = calcularAmortizacion(c.monto, c.cuotas, c.tasa, mod, iso(primer), c.frec, c.cuotaRed);
  // Los meses no miden 30 días: se ajusta para no dejar cuotas de más vencidas.
  while (filas.filter((f) => f.fechaVencimiento < iso(hoy)).length > c.vencidas) { primer = addDays(primer, 1); filas = calcularAmortizacion(c.monto, c.cuotas, c.tasa, mod, iso(primer), c.frec, c.cuotaRed); }
  const alta = addDays(primer, -paso);
  const esVenta = !!c.tipo && c.tipo !== "prestamo";
  const total = c.monto + Math.round(calcularInteresTotal(c.monto, c.cuotas, c.tasa, mod) * 100) / 100;
  const prestamo = {
    cliente: `Cliente ${cliente}`, monto_solicitado: c.monto, monto_total_pagar: total, tasa_interes: c.tasa, num_cuotas: c.cuotas,
    frecuencia: c.frec, modalidad: mod, fecha_registro: iso(alta), fecha_primer_pago: iso(primer), tipo_mora: c.mora?.[0] ?? "fijo", valor_mora: c.mora?.[1] ?? 0,
    cuota_calculada: Math.round((total / c.cuotas) * 100) / 100, cuota_redondeada: c.cuotaRed ?? null, tipo_cuenta: c.tipo ?? "prestamo",
    notas: c.modo === "inicial" ? "[CARGA INICIAL] Demostración" : c.notas ?? null, codigo_interno: "",
  };
  const yaPagadas = c.modo === "inicial" ? 5 : 0;
  const cuotas = filas.map((f) => {
    const p = f.numCuota <= yaPagadas;
    return {
      num_cuota: f.numCuota, capital: f.capital, interes: f.interes, capital_interes: f.capitalInteres, fecha_vencimiento: f.fechaVencimiento,
      saldo_capital: p ? 0 : f.capital, saldo_interes: p ? 0 : f.interes, saldo_total: p ? 0 : f.capitalInteres,
      capital_pagado: p ? f.capital : 0, interes_pagado: p ? f.interes : 0, fecha_pagada: p ? f.fechaVencimiento : null, status: p ? "Pagada" : "Pendiente",
    };
  });
  const pagar = c.modo === "liquidado" ? c.cuotas : Math.max(0, c.vencidas - (["atraso", "juridico", "reestructurado"].includes(c.modo) ? c.n ?? 1 : 0));
  sql.push(`select pg_temp.caso(${q(JSON.stringify(prestamo))}, ${q(JSON.stringify(cuotas))}, ${(c.caja ?? 0) + 1}, ${1 + (i % 3)}, ${esVenta || c.modo === "inicial"}, ${pagar}, ${q(c.modo)}, ${q(i % 4 === 1 ? "Transferencia" : "Efectivo")});`);
});

const primerDia = iso(addDays(hoy, -330));
console.log(`
create function pg_temp.dia(d date, h numeric default 11) returns timestamptz language sql as $f$ select (d + h * interval '1 hour') at time zone 'America/Mexico_City' $f$;
create temp table ctx as select e.id emp, (select p.id from profiles p where p.empresa_id = e.id order by p.created_at limit 1) usr,
  (select array_agg(c.id order by c.nombre = 'Caja Principal' desc, c.nombre) from cajas c where c.empresa_id = e.id and c.activo) cajas, array[]::uuid[] rutas
  from empresas e where e.nombre like 'Uniline%';
do $d$ begin
  if (select count(*) from ctx) <> 1 or (select usr is null or cardinality(cajas) < 3 from ctx) then raise exception 'Uniline no está lista para la demo'; end if;
  if exists (select 1 from prestamos where empresa_id = (select emp from ctx)) then raise exception 'Uniline ya tiene préstamos: no se carga otra vez'; end if;
end $d$;
-- Permiso de administrador solo durante esta transacción (se quita al final).
create temp table rol_temporal as select usr from ctx where not exists (select 1 from user_roles where user_id = ctx.usr and role = 'admin');
insert into user_roles (user_id, role) select usr, 'admin' from rol_temporal;
select set_config('request.jwt.claims', json_build_object('sub', usr, 'role', 'authenticated')::text, true) from ctx;

insert into rutas (nombre, empresa_id, cobrador_id) select n, emp, usr from ctx, unnest(array['Ruta Centro','Ruta Norte']) n;
update rutas set cobrador_id = (select usr from ctx) where empresa_id = (select emp from ctx) and cobrador_id is null;
update ctx set rutas = (select array_agg(id order by nombre) from rutas where empresa_id = emp);

-- Todos los clientes con nombre genérico. Teléfonos imposibles (550000…): ningún mensaje llega a una persona real.
with n as (select id, row_number() over (order by created_at, id) i from clientes where empresa_id = (select emp from ctx))
update clientes c set nombre_completo = 'Cliente ' || n.i, telefono = '55000000' || lpad(n.i::text, 2, '0'),
  rfc = case when c.rfc is null then null when c.tipo_persona = 'moral' then 'DEM010101A' || lpad(n.i::text, 2, '0') else 'DEMO010101A' || lpad(n.i::text, 2, '0') end,
  razon_social = case when c.razon_social is not null then 'Empresa Demo ' || n.i end,
  correo = 'cliente' || n.i || '@ejemplo.com', direccion = 'Calle Demo ' || n.i * 10 || ', Col. Centro',
  dom_calle = 'Calle Demo', dom_numero = (n.i * 10)::text, dom_colonia = 'Centro', dom_municipio = 'Ciudad Demo', dom_ciudad = 'Ciudad Demo', dom_estado = 'JAL', dom_cp = '00000'
  from n where n.id = c.id;
do $d$ declare v_emp uuid := (select emp from ctx); i int; begin
  for i in (select count(*) + 1 from clientes where empresa_id = v_emp)..${CLIENTES} loop
    insert into clientes (nombre_completo, empresa_id, telefono, correo, direccion, dni, gps_lat, gps_lng, activo, sexo, situacion_laboral, ingresos, gastos_mensuales,
      estado_civil, dependientes, created_at, trabajo_empresa, trabajo_cargo, ref1_nombre, ref1_telefono, ref1_parentesco, tipo_vivienda, fecha_nacimiento, notas)
    values ('Cliente ' || i, v_emp, '55000000' || lpad(i::text, 2, '0'), 'cliente' || i || '@ejemplo.com', 'Calle Demo ' || i * 10 || ', Col. Centro', 'DEMO' || lpad(i::text, 6, '0'),
      19.7700 + ((i * 37) % 41 - 20) * 0.0007, -104.3650 + ((i * 53) % 43 - 21) * 0.0007, true, (array['Masculino','Femenino'])[1 + i % 2]::sexo_tipo,
      (array['Empleado','Independiente','Pensionado'])[1 + i % 3]::situacion_laboral, 8000 + (i * 1300) % 18000, 4000 + (i * 700) % 6000,
      (array['Soltero','Casado','Unión libre'])[1 + i % 3]::estado_civil, i % 4, pg_temp.dia(date '${primerDia}' + i, 10),
      'Empresa Demo', 'Puesto ' || i, 'Referencia ' || i, '55000001' || lpad(i::text, 2, '0'), 'Familiar', (array['Propia','Rentada','Familiar'])[1 + i % 3], date '1975-01-15' + i * 260, 'Cliente de demostración');
  end loop;
end $d$;

select registrar_movimiento_caja(cajas[1], 'entrada', 900000, 'Capital inicial') from ctx;
select registrar_movimiento_caja(cajas[2], 'entrada', 300000, 'Capital inicial') from ctx;
select registrar_movimiento_caja(cajas[3], 'entrada', 300000, 'Capital inicial') from ctx;
update movimientos_caja set created_at = pg_temp.dia(date '${primerDia}', 9) where empresa_id = (select emp from ctx) and created_at = now();

-- Un préstamo o venta con su historia. now() es fijo en la transacción: lo recién insertado se reconoce por esa hora y se pasa a su fecha real.
create function pg_temp.fechar(v_id uuid, v_cuando timestamptz) returns void language sql as $f$
  update movimientos_caja set created_at = v_cuando where prestamo_id = v_id and created_at = now();
  update pagos set created_at = v_cuando where prestamo_id = v_id and created_at = now();
$f$;
create function pg_temp.pagar(v_id uuid, v_monto numeric, v_metodo text, v_caja uuid, v_ruta uuid, v_fecha date, v_hora numeric) returns void language plpgsql as $f$
declare r numeric := v_monto; a record; mo numeric; it numeric; ca numeric; x jsonb := '[]'; begin
  for a in select * from amortizacion where prestamo_id = v_id and saldo_total > 0 order by num_cuota loop
    exit when r <= 0;
    mo := least(r, a.saldo_mora); r := r - mo; it := least(r, a.saldo_interes); r := r - it; ca := least(r, a.saldo_capital); r := r - ca;
    x := x || jsonb_build_array(jsonb_build_object('cuotaId', a.id, 'mora', mo, 'interes', it, 'capital', ca));
  end loop;
  perform registrar_pago_completo(v_id, (select emp from ctx), v_caja, (select usr from ctx), v_ruta, (select usr from ctx), v_monto, v_metodo, v_fecha,
    19.77 + (random() - 0.5) * 0.02, -104.365 + (random() - 0.5) * 0.02, x, null);
  perform pg_temp.fechar(v_id, least(pg_temp.dia(v_fecha, v_hora), now() - interval '1 minute'));
end $f$;
create function pg_temp.caso(p jsonb, c jsonb, n_caja int, n_ruta int, sin_desembolso boolean, n_pagar int, modo text, metodo text) returns void language plpgsql as $f$
declare x ctx; v_id uuid; v_caja uuid; v_ruta uuid; a record; v_hoy date := (now() at time zone 'America/Mexico_City')::date; v_alta date := (p->>'fecha_registro')::date; k int := 0; v_saldo numeric; m int := 6; begin
  select * into x from ctx; v_caja := x.cajas[n_caja]; v_ruta := x.rutas[n_ruta];
  v_id := (crear_prestamo((p - 'cliente') || jsonb_build_object('cliente_id', (select id from clientes where empresa_id = x.emp and nombre_completo = p->>'cliente'), 'caja_id', v_caja, 'ruta_id', v_ruta,
      'cobrador_id', x.usr, 'generado_por', x.usr), c, case when sin_desembolso then null else jsonb_build_object('caja_id', v_caja, 'monto', (p->>'monto_solicitado')::numeric, 'concepto', 'Desembolso préstamo') end)->>'prestamo_id')::uuid;
  update prestamos set created_at = pg_temp.dia(v_alta, 10) where id = v_id;
  perform pg_temp.fechar(v_id, pg_temp.dia(v_alta, 10));
  for a in select * from amortizacion where prestamo_id = v_id and num_cuota <= n_pagar and saldo_total > 0 order by num_cuota loop
    k := k + 1;
    perform pg_temp.pagar(v_id, a.saldo_total, metodo, v_caja, v_ruta, least(a.fecha_vencimiento, v_hoy), 9 + (k * 5 + n_ruta) % 9);
  end loop;
  if modo = 'parcial' then
    perform pg_temp.pagar(v_id, (select round(saldo_total / 2) from amortizacion where prestamo_id = v_id and saldo_total > 0 order by num_cuota limit 1), metodo, v_caja, v_ruta, v_hoy - 1, 12);
  elsif modo in ('anticipado', 'descuento') then
    perform liquidar_prestamo(v_id, v_caja, case modo when 'anticipado' then 'completo' else 'descuento' end, 0, case modo when 'descuento' then 50 else 0 end);
    perform pg_temp.fechar(v_id, pg_temp.dia(v_hoy - 2, 13));
  elsif modo = 'cancelado' then
    perform cancelar_prestamo(v_id, 'El cliente ya no lo necesitó');
  elsif modo = 'juridico' then
    perform recalcular_mora(v_id); update prestamos set estado = 'Juridico' where id = v_id;
  elsif modo = 'reestructurado' then
    perform recalcular_mora(v_id);
    select round(sum(saldo_total) / m, 2) * m into v_saldo from amortizacion where prestamo_id = v_id;
    perform reestructurar_prestamo(v_id, (p - 'cliente') || jsonb_build_object('caja_id', v_caja, 'ruta_id', v_ruta, 'cobrador_id', x.usr, 'monto_solicitado', v_saldo, 'monto_total_pagar', v_saldo, 'tasa_interes', 0,
        'num_cuotas', m, 'cuota_calculada', v_saldo / m, 'cuota_redondeada', null, 'fecha_registro', v_hoy, 'fecha_primer_pago', v_hoy + 7, 'notas', 'Reestructura de demostración'),
      (select jsonb_agg(jsonb_build_object('num_cuota', i, 'capital', v_saldo / m, 'interes', 0, 'capital_interes', v_saldo / m, 'fecha_vencimiento', v_hoy + 7 * i, 'saldo_capital', v_saldo / m, 'saldo_interes', 0, 'saldo_total', v_saldo / m, 'status', 'Pendiente')) from generate_series(1, m) i),
      'Se acordaron pagos más chicos');
  end if;
end $f$;
${sql.join("\n")}

select recalcular_mora(id) from prestamos where empresa_id = (select emp from ctx) and estado not in ('Cancelado','Liquidado','Reestructurado');
select actualizar_estados_prestamos((select emp from ctx));

-- Promesas, visitas y solicitudes
do $d$ declare r record; i int := 0; x ctx; v_hoy date := (now() at time zone 'America/Mexico_City')::date; begin
  select * into x from ctx;
  for r in select distinct on (p.id) p.id, p.cliente_id, a.id cuota, a.saldo_total from prestamos p join amortizacion a on a.prestamo_id = p.id
           where p.empresa_id = x.emp and p.estado = 'Vencido' and a.saldo_total > 0 order by p.id, a.num_cuota loop
    i := i + 1;
    if i % 2 = 1 then perform registrar_promesa_pago(r.id, r.cuota, r.saldo_total, v_hoy + (i % 4), 'Pasa a pagar por la tarde');
    else perform registrar_visita(r.id, r.cliente_id, (array['sin_dinero','no_encontrado','se_nego'])[1 + (i / 2) % 3], 'Visita de demostración', r.cuota); end if;
  end loop;
  for i in 1..5 loop
    insert into solicitudes_prestamo (cliente_id, empresa_id, monto_solicitado, tasa_interes, num_cuotas, frecuencia, modalidad, fecha_primer_pago, ruta_id, caja_id, solicitado_por, status, notas, motivo_rechazo, rechazado_por, resuelto_en, created_at)
    select c.id, x.emp, 5000 * i, 30, 12, 'semanal', 'fijo', v_hoy + 7, x.rutas[1], x.cajas[1], x.usr, case when i = 5 then 'Rechazada' else 'Pendiente' end, 'Solicitud de demostración',
      case when i = 5 then 'Ingresos insuficientes' end, case when i = 5 then x.usr end, case when i = 5 then now() end, now() - i * interval '7 hours'
    from clientes c where c.empresa_id = x.emp and c.nombre_completo = 'Cliente ' || (30 + i);
  end loop;
  -- Gastos del mes
  for i in 1..8 loop
    perform registrar_movimiento_caja(x.cajas[1], 'salida', (array[450, 1200, 380, 2500, 620, 300, 950, 540])[i], (array['[Combustible] Gasolina ruta centro','[Servicios] Luz de la oficina','[Papelería] Recibos y tinta','[Renta] Renta de oficina','[Combustible] Gasolina ruta norte','[Teléfono] Recargas','[Mantenimiento] Servicio de moto','[Combustible] Gasolina'])[i]);
    update movimientos_caja set created_at = pg_temp.dia(v_hoy - (i * 5 - 4), 14) where empresa_id = x.emp and prestamo_id is null and created_at = now();
  end loop;
end $d$;

-- Cortes: lo cobrado hasta hace una semana ya está entregado; queda pendiente de liquidar lo de estos días.
select liquidar_ruta(usr, (select array_agg(id) from pagos where empresa_id = emp and not anulado and corte_id is null and fecha_pago < (now() at time zone 'America/Mexico_City')::date - 7), cajas[1]) from ctx;

-- Avisos generados por la carga: solo se dejan los últimos 10.
delete from notificaciones where empresa_id = (select emp from ctx) and created_at = now() and id not in (select id from notificaciones where empresa_id = (select emp from ctx) and created_at = now() limit 10);
delete from user_roles where role = 'admin' and user_id in (select usr from rol_temporal);
`);
