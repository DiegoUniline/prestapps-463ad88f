// Qué se puede hacer con un cobro: lo que sobra y lo que se condona. Los números finales los da la base (cobro_opciones).
import { rpc } from "@/lib/supabaseQuery";

export type Excedente = "adelantar" | "menos_cuotas" | "menor_cuota";

export interface ResultadoOpcion { cuotas: number; cubre: number; saldo: number; ahorro: number; proxima: number; cuota: number; termina: string | null }

export interface SolicitudCondonar { id: string; estado: "pendiente" | "aprobada"; mora: number; interes: number; mora_toda: boolean; motivo: string }

export interface CobroOpciones {
  debe: number; sobra: number; mora: number; interes: number; liquida: number;
  opciones: Record<Excedente, ResultadoOpcion> | null;
  abono: boolean; condonar: boolean; tope: number; solicitud: SolicitudCondonar | null;
}

/** Solo en préstamos de solo intereses. */
export interface DatosInteres extends CobroOpciones {
  tipo: "interes"; capital: number; ahorro: number; vence: string; tasa: number;
  sigue: { capital: number; fecha: string; interes: number };
}
export const deInteres = (o: CobroOpciones | undefined): DatosInteres | null => (o && "tipo" in o && o.tipo === "interes" ? (o as DatosInteres) : null);

/** Viaja en `p_descuentos` del cobro. */
export interface OpcionesPago { excedente?: Exclude<Excedente, "adelantar">; mora?: number; interes?: number; motivo?: string }

export interface Condonar { mora: number; interes: number; motivo: string }

export async function leerCobroOpciones(prestamo: string, monto: number, fecha: string, c: Pick<Condonar, "mora" | "interes">): Promise<CobroOpciones> {
  const { data, error } = await rpc<CobroOpciones>("cobro_opciones", { p_prestamo: prestamo, p_monto: monto, p_fecha: fecha, p_mora: c.mora, p_interes: c.interes });
  if (error) throw error;
  return data!;
}

export async function pedirCondonacion(prestamo: string, c: Condonar) {
  const { error } = await rpc("condonacion_solicitar", { p_prestamo: prestamo, p_mora: c.mora, p_interes: c.interes, p_motivo: c.motivo });
  if (error) throw error;
}

/** ¿Puede condonar esto ahora? Mismo criterio que la base: permiso, tope del día o autorización. */
export function puedeCondonar(o: Pick<CobroOpciones, "condonar" | "tope" | "solicitud">, c: Pick<Condonar, "mora" | "interes">): boolean {
  if (o.condonar || c.mora + c.interes <= o.tope + 0.009) return true;
  const s = o.solicitud;
  return s?.estado === "aprobada" && (s.mora_toda || c.mora <= s.mora + 0.009) && c.interes <= s.interes + 0.009;
}

export interface CuotaSaldo { id: string; num_cuota: number; saldo_mora: number; saldo_interes: number; saldo_capital: number; saldo_total: number }
export interface Renglon { cuotaId: string; cuota: number; mora: number; interes: number; capital: number; total: number; cubierta: boolean }

const c2 = (n: number) => Math.round(n * 100) / 100;

/** Reparte un cobro cuota por cuota: recargos, interés y capital, sin contar lo condonado. */
export function repartirPago(cuotas: CuotaSaldo[], monto: number, condonado: Pick<Condonar, "mora" | "interes"> = { mora: 0, interes: 0 }): Renglon[] {
  let queda = c2(monto), m = condonado.mora, i = condonado.interes;
  const toma = (saldo: number) => { const x = c2(Math.min(saldo, queda)); queda = c2(queda - x); return x; };
  const quita = (saldo: number, disponible: number) => c2(Math.min(saldo, disponible));
  const out: Renglon[] = [];
  for (const c of cuotas) {
    if (c.saldo_total <= 0) continue;
    const dm = quita(c.saldo_mora, m), di = quita(c.saldo_interes, i);
    m = c2(m - dm); i = c2(i - di);
    if (queda <= 0) continue;
    const mora = toma(c2(c.saldo_mora - dm)), interes = toma(c2(c.saldo_interes - di)), capital = toma(c.saldo_capital), total = c2(mora + interes + capital);
    if (total > 0) out.push({ cuotaId: c.id, cuota: c.num_cuota, mora, interes, capital, total, cubierta: Math.abs(total + dm + di - c.saldo_total) < 0.01 });
  }
  return out;
}
