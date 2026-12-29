// Cobros en línea: consulta a Hades y aplicación del pago, usadas por el webhook y la revisión periódica.
import { hades, HadesError } from "./hades.ts";
import type { SupabaseClient } from "./http.ts";

export interface CobroLinea {
  id: string;
  empresa_id: string;
  prestamo_id: string | null;
  cuota_id: string | null;
  monto: number;
  concepto: string;
  conexion_id: string;
  cobro_id: string | null;
  link: string | null;
  estado: "creando" | "pendiente" | "pagado" | "cancelado" | "error";
  pago_id: string | null;
  /** Un cobro para varios préstamos (app del cliente). */
  reparto?: { prestamo: string; monto: number }[] | null;
  cliente_telefono?: string | null;
}

export async function actualizarCobro(db: SupabaseClient, id: string, cambios: Record<string, unknown>) {
  const { error } = await db.from("cobros_linea").update(cambios).eq("id", id);
  if (error) throw error;
}

export async function revisar(db: SupabaseClient, id: string, motivo: string) {
  const { error } = await db.rpc("cobro_linea_revisar", { p_id: id, p_motivo: motivo });
  if (error) throw error;
}

/** Registra el pago (una sola vez aunque se llame varias). */
export async function aplicarCobro(db: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await db.rpc("cobro_linea_aplicar", { p_id: id });
  if (error) throw error;
  return (data as { pago_id: string | null }).pago_id;
}

/** Hades decide si está pagado; el contenido del aviso nunca basta para registrar un pago. */
export async function verificarCobro(db: SupabaseClient, c: CobroLinea): Promise<CobroLinea["estado"]> {
  if (c.estado === "pagado" && !c.pago_id) {
    await aplicarCobro(db, c.id);
    return "pagado";
  }
  // Un link cancelado aquí pudo pagarse un instante antes: también se consulta.
  if (!c.cobro_id || c.estado === "pagado") return c.estado;
  const { estado } = await hades<{ estado?: string }>(`/cobros/${encodeURIComponent(c.cobro_id)}`);
  if (estado === "pagado") {
    await aplicarCobro(db, c.id);
    return "pagado";
  }
  if (estado === "cancelado" || estado === "reembolsado") {
    await actualizarCobro(db, c.id, { estado: "cancelado", verificado_at: new Date().toISOString() });
    return "cancelado";
  }
  await actualizarCobro(db, c.id, { verificado_at: new Date().toISOString() });
  return c.estado;
}

/** Crea el cobro en Hades. El id de la fila es la clave: repetir devuelve el mismo link. */
export async function crearEnHades(db: SupabaseClient, c: CobroLinea): Promise<CobroLinea> {
  const r = await hades<{ cobro_id: string; link: string }>("/cobros", {
    cuerpo: { conexion_id: c.conexion_id, concepto: c.concepto, monto: Number(c.monto) },
    clave: `finamec-cobro-${c.id}`,
  });
  if (!r.cobro_id || !r.link) throw new Error("Hades no devolvió el link de pago");
  const cambios = { cobro_id: r.cobro_id, link: r.link, estado: "pendiente" as const };
  await actualizarCobro(db, c.id, cambios);
  return { ...c, ...cambios };
}

/** Pide el link a Hades; si lo rechaza de forma definitiva, la fila se cierra para poder crear otro. */
export async function completar(db: SupabaseClient, c: CobroLinea): Promise<CobroLinea> {
  if (c.estado !== "creando") return c;
  try {
    return await crearEnHades(db, c);
  } catch (e) {
    if (e instanceof HadesError && !e.transitorio) await actualizarCobro(db, c.id, { estado: "error", revisar: e.message });
    throw e;
  }
}

/** Cancela el link; si el cliente alcanzó a pagarlo, registra el pago. Devuelve el estado final. */
export async function cancelarCobro(db: SupabaseClient, c: CobroLinea): Promise<CobroLinea["estado"]> {
  try {
    await hades(`/cobros/${encodeURIComponent(c.cobro_id!)}/cancelar`, { metodo: "POST", cuerpo: {}, clave: `finamec-cancelar-${c.id}` });
  } catch (e) {
    // Ya pagado o ya cancelado: lo aclara la consulta de abajo.
    console.error("Cancelar cobro", c.id, e instanceof Error ? e.message : e);
  }
  return await verificarCobro(db, c);
}
