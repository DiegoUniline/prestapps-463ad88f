import type { OpcionesPago } from "@/lib/cobroOpciones";
import { rpc } from "@/lib/supabaseQuery";
import { useAuthStore } from "@/stores/authStore";
import { procesarColaWhatsApp } from "@/lib/whatsappCola";

/**
 * Wrappers de las RPC transaccionales (supabase/migrations/20261012150000_rpc_integridad.sql).
 * Cada flujo de dinero es UNA llamada = una transacción; si falla, no queda nada a medias.
 * Lanzan Error con el mensaje (en español) que devuelve la base de datos.
 */
async function callRpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(fn, args);
  if (error) throw Object.assign(new Error(error.message || "Error en el servidor"), { code: (error as { code?: string }).code });
  return data as T;
}

/** El servidor no confirmó: la operación pudo guardarse o no. Un rechazo real trae código de Postgres. */
function esErrorSinConfirmar(err: unknown): boolean {
  return !/^([0-9A-Z]{5}|PGRST[1-9]\d+)$/.test(String((err as { code?: unknown })?.code ?? ""));
}

/** El intento anterior sí se guardó, con otros datos. */
export function esOperacionYaGuardada(err: unknown): boolean {
  return (err as { code?: unknown })?.code === "FN409";
}

type ArgsOperacion = { p_prestamo_id: string } & Record<string, unknown>;

/**
 * Operación que se aplica una sola vez aunque se reenvíe (RPC ejecutar_operacion). El id se guarda en el
 * dispositivo hasta que el servidor responde: cerrar la ventana o recargar no crea un segundo cobro.
 */
async function operacion<T>(tipo: "pago" | "liquidacion" | "visita" | "promesa", args: ArgsOperacion) {
  const clave = `op:${useAuthStore.getState().user?.id}:${tipo}:${args.p_prestamo_id}`;
  let id = "";
  try {
    id = localStorage.getItem(clave) || crypto.randomUUID();
    localStorage.setItem(clave, id);
  } catch {
    id = id || crypto.randomUUID(); // sin almacenamiento solo se pierde la protección entre recargas
  }
  const cerrar = () => {
    try { localStorage.removeItem(clave); } catch { /* sin almacenamiento */ }
  };
  try {
    const res = await callRpc<T & { repetida?: boolean }>("ejecutar_operacion", { p_id: id, p_tipo: tipo, p_args: args });
    cerrar();
    // El comprobante lo crea la base al guardar el pago; esto solo adelanta su envío.
    if (tipo === "pago" || tipo === "liquidacion") procesarColaWhatsApp();
    return res;
  } catch (err) {
    if (esErrorSinConfirmar(err)) throw new Error("No hubo respuesta del servidor. Vuelve a confirmar: no se duplicará.");
    cerrar();
    throw err;
  }
}

export function rpcReasignarPrestamo(prestamoId: string, rutaId: string | null, cobradorId: string | null) {
  return callRpc<void>("reasignar_prestamo", { p_prestamo_id: prestamoId, p_ruta_id: rutaId, p_cobrador_id: cobradorId });
}

export function rpcTransferirCaja(origenId: string, destinoId: string, monto: number, concepto?: string | null) {
  return callRpc<{ salida_id: string; entrada_id: string }>("transferir_caja", {
    p_origen: origenId,
    p_destino: destinoId,
    p_monto: monto,
    p_concepto: concepto ?? null,
  });
}

export function rpcRegistrarMovimientoCaja(cajaId: string, tipo: "entrada" | "salida", monto: number, concepto?: string | null) {
  return callRpc<{ movimiento_id: string }>("registrar_movimiento_caja", {
    p_caja_id: cajaId,
    p_tipo: tipo,
    p_monto: monto,
    p_concepto: concepto ?? null,
  });
}

export interface LiquidarRutaResult {
  corte_id: string;
  pagos: number;
  total_cobrado: number;
  monto_efectivo: number;
  monto_comision: number;
}

export function rpcLiquidarRuta(args: {
  cobradorId: string;
  pagoIds: string[];
  cajaId: string;
  periodoHasta?: string | null;
  concepto?: string | null;
  conceptoComision?: string | null;
}) {
  return callRpc<LiquidarRutaResult>("liquidar_ruta", {
    p_cobrador_id: args.cobradorId,
    p_pago_ids: args.pagoIds,
    p_caja_id: args.cajaId,
    p_periodo_hasta: args.periodoHasta ?? null,
    p_concepto: args.concepto ?? null,
    p_concepto_comision: args.conceptoComision ?? null,
  });
}

export interface DesembolsoInput {
  caja_id: string;
  monto: number;
  concepto: string;
}

export function rpcCrearPrestamo(
  prestamo: Record<string, unknown>,
  cuotas: Record<string, unknown>[],
  desembolso?: DesembolsoInput | null,
  solicitudId?: string | null,
) {
  return callRpc<{ prestamo_id: string; id_prestamo: string; codigo_interno: string | null }>("crear_prestamo", {
    p_prestamo: prestamo,
    p_cuotas: cuotas,
    p_desembolso: desembolso ?? null,
    p_solicitud_id: solicitudId ?? null,
  });
}

export function rpcCancelarPrestamo(prestamoId: string, motivo: string) {
  return callRpc<{ prestamo_id: string }>("cancelar_prestamo", { p_prestamo_id: prestamoId, p_motivo: motivo });
}

export function rpcReestructurarPrestamo(
  prestamoId: string,
  nuevo: Record<string, unknown>,
  cuotas: Record<string, unknown>[],
  motivo: string,
) {
  return callRpc<{ prestamo_id: string }>("reestructurar_prestamo", {
    p_prestamo_id: prestamoId,
    p_nuevo: nuevo,
    p_cuotas: cuotas,
    p_motivo: motivo,
  });
}

export function rpcEditarPago(args: {
  pagoId: string;
  monto: number;
  metodo: string;
  cajaId: string | null;
  cobradorId?: string | null;
}) {
  return callRpc<{ pago_id: string }>("editar_pago", {
    p_pago_id: args.pagoId,
    p_monto: args.monto,
    p_metodo: args.metodo,
    p_caja_id: args.cajaId || null,
    p_cobrador_id: args.cobradorId ?? null,
  });
}

export function rpcSiguienteIdCliente() {
  return callRpc<string>("siguiente_id_cliente", {});
}

// ── Pagos (supabase/migrations/20261013120000_pagos_integridad.sql) ─────────────

export interface RegistrarPagoArgs {
  prestamoId: string;
  cajaId: string;
  cobradorId: string | null;
  rutaId: string | null;
  monto: number;
  metodo: string;
  fechaPago: string;
  gpsLat: number | null;
  gpsLng: number | null;
  /** null: el servidor reparte el monto (mora, interés y capital, cuota por cuota). */
  distribution: { cuotaId: string; mora: number; interes: number; capital: number }[] | null;
  /** Qué hacer con lo que sobra y qué se condona. Con esto el servidor reparte y no usa `distribution`. */
  opciones?: OpcionesPago | null;
}

export function rpcRegistrarPagoCompleto(a: RegistrarPagoArgs) {
  return operacion<{ pago_id: string; liquidado: boolean }>("pago", {
    p_prestamo_id: a.prestamoId,
    p_caja_id: a.cajaId,
    p_cobrador_id: a.cobradorId,
    p_ruta_id: a.rutaId,
    p_monto: a.monto,
    p_metodo: a.metodo,
    p_fecha_pago: a.fechaPago,
    p_gps_lat: a.gpsLat,
    p_gps_lng: a.gpsLng,
    p_distribution: a.distribution,
    p_descuentos: a.opciones ?? null,
  });
}

export function rpcLiquidarPrestamo(a: {
  prestamoId: string;
  cajaId: string;
  modo: "completo" | "solo_capital" | "descuento";
  descMoraPct: number;
  descInteresPct: number;
  cobradorId: string | null;
  rutaId: string | null;
  fechaPago: string;
  gpsLat: number | null;
  gpsLng: number | null;
  montoEsperado: number;
  nota: string;
}) {
  return operacion<{ prestamo_id: string; monto: number; condonado: number; cuotas: number }>("liquidacion", {
    p_prestamo_id: a.prestamoId,
    p_caja_id: a.cajaId,
    p_modo: a.modo,
    p_desc_mora_pct: a.descMoraPct,
    p_desc_interes_pct: a.descInteresPct,
    p_cobrador_id: a.cobradorId,
    p_ruta_id: a.rutaId,
    p_fecha_pago: a.fechaPago,
    p_gps_lat: a.gpsLat,
    p_gps_lng: a.gpsLng,
    p_monto_esperado: a.montoEsperado,
    p_nota: a.nota,
  });
}

export function rpcRegistrarPromesaPago(prestamoId: string, cuotaId: string | null, monto: number, fecha: string, notas?: string | null) {
  return operacion<{ promesa_id: string }>("promesa", {
    p_prestamo_id: prestamoId,
    p_cuota_id: cuotaId,
    p_monto: monto,
    p_fecha: fecha,
    p_notas: notas ?? null,
  });
}

export function rpcRegistrarVisita(a: {
  prestamoId: string;
  clienteId: string | null;
  resultado: string;
  notas?: string | null;
  cuotaId?: string | null;
  montoPromesa?: number | null;
  fechaPromesa?: string | null;
  ubicacion?: { lat: number; lng: number; precision: number } | null;
  foto?: string | null;
}) {
  return operacion<{ gestion_id: string; promesa_id: string | null }>("visita", {
    p_prestamo_id: a.prestamoId,
    p_cliente_id: a.clienteId,
    p_resultado: a.resultado,
    p_notas: a.notas ?? null,
    p_cuota_id: a.cuotaId ?? null,
    p_monto_promesa: a.montoPromesa ?? null,
    p_fecha_promesa: a.fechaPromesa ?? null,
    p_gps_lat: a.ubicacion?.lat ?? null,
    p_gps_lng: a.ubicacion?.lng ?? null,
    p_gps_precision: a.ubicacion?.precision ?? null,
    p_foto: a.foto ?? null,
  });
}

export function rpcEditarPrestamo(prestamoId: string, datos: Record<string, unknown>) {
  return callRpc<{ prestamo_id: string; caja_cambio: boolean }>("editar_prestamo", {
    p_prestamo_id: prestamoId,
    p_datos: datos,
  });
}
