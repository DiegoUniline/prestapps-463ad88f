// Links de pago para préstamos (Stripe de la empresa, por medio de Hades).
//   { action: "crear", prestamo_id, cuota_id?, enviar? } → { link, monto, enviado }
//   { action: "cancelar", id }
//   { action: "conciliar" }  solo servicio (whatsapp-cron): aplica lo pagado y cierra links que ya no van
import { HadesError, hadesConfigurado } from "../_shared/hades.ts";
import { leerConfig, sincronizar } from "../_shared/hades-empresa.ts";
import { actualizarCobro, cancelarCobro, type CobroLinea, crearEnHades, verificarCobro } from "../_shared/cobros.ts";
import { AppError, clienteServicio, esServicio, exigirSesion, json, procesarCola, type Sesion, servir, type SupabaseClient } from "../_shared/http.ts";

const CERRADOS = ["Liquidado", "Cancelado", "Reestructurado"];
const YA_PAGO = "El cliente ya pagó el link anterior. El pago quedó registrado; revisa el saldo.";

async function abiertoDe(db: SupabaseClient, prestamoId: string): Promise<CobroLinea | null> {
  const { data, error } = await db.from("cobros_linea").select("*")
    .eq("prestamo_id", prestamoId).in("estado", ["creando", "pendiente"]).maybeSingle();
  if (error) throw error;
  return data as CobroLinea | null;
}

/** Pide el link a Hades; si lo rechaza de forma definitiva, la fila se cierra para poder crear otro. */
async function completar(db: SupabaseClient, c: CobroLinea): Promise<CobroLinea> {
  if (c.estado !== "creando") return c;
  try {
    return await crearEnHades(db, c);
  } catch (e) {
    if (e instanceof HadesError && !e.transitorio) await actualizarCobro(db, c.id, { estado: "error", revisar: e.message });
    throw e;
  }
}

async function crear(db: SupabaseClient, s: Sesion, body: { prestamo_id?: string; cuota_id?: string; enviar?: boolean }) {
  const { data: permitido } = await s.db.rpc("tiene_permiso", { p_module: "pagos", p_action: "agregar" });
  if (!permitido) throw new AppError("No tienes permiso para cobrar", 403);
  // Con la sesión del usuario: la RLS decide si el préstamo es de su cartera.
  const { data: p } = await s.db.from("prestamos")
    .select("id, id_prestamo, estado, num_cuotas, clientes(nombre_completo, telefono)")
    .eq("id", body.prestamo_id).eq("empresa_id", s.empresaId).maybeSingle();
  if (!p) throw new AppError("No se encontró el préstamo", 404);
  if (CERRADOS.includes(p.estado)) throw new AppError("El préstamo ya está cerrado");

  const [cfg, { data: empresa }] = await Promise.all([
    leerConfig(db, s.empresaId),
    db.from("empresas").select("nombre, moneda_codigo, moneda_simbolo").eq("id", s.empresaId).single(),
  ]);
  if (!cfg?.stripe_conexion_id || cfg.stripe_estado !== "activo") throw new AppError("Conecta tu cuenta de Stripe en Configuración");
  if (!cfg.caja_id) throw new AppError("Elige en Configuración la caja donde entran los pagos en línea");
  if (empresa?.moneda_codigo !== "MXN") throw new AppError("Los links de pago solo cobran en pesos mexicanos (MXN)");

  await db.rpc("recalcular_mora", { p_prestamo_id: p.id });
  const { data: cuotas, error } = await db.from("amortizacion").select("id, num_cuota, saldo_total")
    .eq("prestamo_id", p.id).gt("saldo_total", 0).order("num_cuota");
  if (error) throw error;
  const cuota = body.cuota_id ? cuotas.find((c) => c.id === body.cuota_id) : cuotas[0];
  if (!cuota) throw new AppError("Esa cuota ya está pagada");
  const monto = Math.round(Number(cuota.saldo_total) * 100) / 100;
  if (monto < 10) throw new AppError("El monto mínimo para cobrar en línea es $10.00");

  let cobro = await abiertoDe(db, p.id);
  if (cobro) {
    cobro = await completar(db, cobro);
    const estado = cobro.cuota_id === cuota.id && Number(cobro.monto) === monto && cobro.conexion_id === cfg.stripe_conexion_id
      ? await verificarCobro(db, cobro)
      : await cancelarCobro(db, cobro);
    if (estado === "pagado") {
      procesarCola(s.empresaId);
      throw new AppError(YA_PAGO, 409);
    }
    if (estado === "cancelado") cobro = null;
    else if (Number(cobro.monto) !== monto || cobro.cuota_id !== cuota.id) {
      throw new AppError("No se pudo cancelar el link anterior. Intenta de nuevo en unos minutos.", 409);
    }
  }
  const folio = p.id_prestamo || `PRE-${p.id.slice(0, 8)}`;
  if (!cobro) {
    const { data, error: e } = await db.from("cobros_linea").insert({
      empresa_id: s.empresaId, prestamo_id: p.id, cuota_id: cuota.id, monto, conexion_id: cfg.stripe_conexion_id,
      concepto: `Cuota ${cuota.num_cuota} de ${p.num_cuotas} · ${folio}`, creado_por: s.userId,
    }).select("*").single();
    if (e?.code === "23505") throw new AppError("Ya se está creando un link para este préstamo. Intenta de nuevo.", 409);
    if (e) throw e;
    cobro = await completar(db, data as CobroLinea);
  }

  const cliente = p.clientes as unknown as { nombre_completo: string; telefono: string | null } | null;
  let enviado = false;
  if (body.enviar !== false && cliente?.telefono) {
    const { data: wa } = await db.from("whatsapp_config").select("activo").eq("empresa_id", s.empresaId).maybeSingle();
    if (wa?.activo) {
      const importe = `${empresa.moneda_simbolo || "$"}${monto.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
      const { error: e } = await db.from("whatsapp_cola").insert({
        empresa_id: s.empresaId, telefono: cliente.telefono, tipo: "link_pago", referencia_id: p.id, creado_por: s.userId,
        mensaje: `Hola ${cliente.nombre_completo}, ya puedes pagar ${importe} de tu crédito ${folio} con ${empresa.nombre} en este enlace seguro:\n${cobro.link}\n\nTu pago se registra solo y te enviamos el comprobante.`,
        datos: { plantilla: "finamec_link_pago", variables: [cliente.nombre_completo, importe, folio, empresa.nombre, cobro.link] },
      });
      if (e) console.error("Link de pago no encolado:", e.message);
      else { enviado = true; procesarCola(s.empresaId); }
    }
  }
  return { id: cobro.id, link: cobro.link, monto, enviado };
}

async function cancelar(db: SupabaseClient, s: Sesion, id?: string) {
  const { data: permitido } = await s.db.rpc("tiene_permiso", { p_module: "pagos", p_action: "agregar" });
  if (!permitido) throw new AppError("No tienes permiso para cancelar links", 403);
  const { data } = await s.db.from("cobros_linea").select("*").eq("id", id).eq("empresa_id", s.empresaId).maybeSingle();
  if (!data) throw new AppError("No se encontró el link", 404);
  const c = await completar(db, data as CobroLinea);
  if (c.estado !== "pendiente") return { estado: c.estado };
  const estado = await cancelarCobro(db, c);
  if (estado === "pagado") throw new AppError(YA_PAGO, 409);
  if (estado !== "cancelado") throw new AppError("No se pudo cancelar el link. Intenta de nuevo.", 502);
  return { estado };
}

async function conciliar(db: SupabaseClient) {
  const hace30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [abiertos, sinAplicar] = await Promise.all([
    db.from("cobros_linea").select("*").in("estado", ["creando", "pendiente"])
      .order("verificado_at", { ascending: true, nullsFirst: true }).limit(60),
    db.from("cobros_linea").select("*").eq("estado", "pagado").is("pago_id", null).gte("created_at", hace30).limit(60),
  ]);
  if (abiertos.error) throw abiertos.error;
  if (sinAplicar.error) throw sinAplicar.error;
  const res = { revisados: 0, pagados: 0, cancelados: 0, errores: 0 };
  const limite = Date.now() + 90_000;
  for (const fila of [...sinAplicar.data, ...abiertos.data] as CobroLinea[]) {
    if (Date.now() > limite) break;
    res.revisados++;
    try {
      const c = await completar(db, fila);
      let estado = await verificarCobro(db, c);
      if (estado === "pendiente") {
        // Se cobró por otro lado: el link ya no debe poder pagarse.
        const { data: cuota, error } = await db.from("amortizacion").select("saldo_total").eq("id", c.cuota_id).maybeSingle();
        if (error) throw error;
        if (Number(cuota?.saldo_total ?? 0) < Number(c.monto) - 0.009) estado = await cancelarCobro(db, c);
      }
      if (estado === "pagado") res.pagados++;
      if (estado === "cancelado") res.cancelados++;
    } catch (e) {
      res.errores++;
      console.error("Conciliar", fila.id, e instanceof Error ? e.message : e);
    }
  }
  // Respaldo si se perdió el aviso de aprobación de una plantilla o de una conexión.
  const { data: cfgs } = await db.from("hades_config").select("empresa_id, wa_estado, plantillas").not("wa_conexion_id", "is", null);
  for (const c of cfgs ?? []) {
    const estados = Object.values(c.plantillas ?? {}) as string[];
    if (Date.now() > limite || (c.wa_estado === "activo" && estados.length && estados.every((e) => e === "APPROVED"))) continue;
    await sincronizar(db, c.empresa_id).catch((e) => console.error("Sincronizar", c.empresa_id, e instanceof Error ? e.message : e));
  }
  return res;
}

servir(async (req) => {
  if (!hadesConfigurado()) throw new AppError("Los pagos en línea todavía no están disponibles", 503);
  const db = clienteServicio();
  const body = await req.json().catch(() => ({}));
  if (body.action === "conciliar") {
    if (!esServicio(req)) throw new AppError("No autorizado", 401);
    return json(await conciliar(db));
  }
  const s = await exigirSesion(req, db);
  try {
    if (body.action === "crear") return json(await crear(db, s, body));
    if (body.action === "cancelar") return json(await cancelar(db, s, body.id));
  } catch (e) {
    if (e instanceof HadesError) throw new AppError(e.message, 502);
    throw e;
  }
  throw new AppError("Acción desconocida");
});
