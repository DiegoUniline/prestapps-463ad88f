import { sumarDias } from "@/lib/fechaNegocio";
import { rpc } from "@/lib/supabaseQuery";
import { fmtDate } from "@/lib/utils";

/** Lo que entrega la base en cli_app('inicio'). Montos y fechas ya filtrados al teléfono que entró. */
/** cap: el capital de un préstamo de solo intereses. luego: interés de un periodo que no ha empezado; se ve, no se debe. */
export interface CuotaCli { n: number; fecha: string; monto: number; debe: number; recargo: number; cap?: boolean; luego?: boolean }
export interface PrestamoCli {
  id: string; folio: string | null; cliente: string; nombre: string | null; monto: number; frecuencia: string; oficina: boolean;
  saldo: number; pagado: number; cuotas: CuotaCli[]; promesa: string | null; tipo?: string; tasa?: number | null;
}
export interface PagoCli {
  codigo: string; fecha: string; creado: string; monto: number; metodo: string;
  partes: { prestamo: string; prestado: number; monto: number; pagadas: number; cuotas: number }[];
}
export interface PlanCli { id: string | null; cuotas: number; interes: number; frecuencia: string }
export interface InicioCli {
  hoy: string; nombre: string;
  empresa: { nombre: string; telefono: string | null; whatsapp: string | null; simbolo: string; color: string; slug: string };
  prestamos: PrestamoCli[];
  visita: { cliente: string; fecha: string; movida: boolean; cobrador: string; hora: number | null; elegida: number | null; clave: string; mover: number } | null;
  nivel: { total: number; buenos: number; actual: number; niveles: { nombre: string; pagos: number; monto: number | null }[]; historial: boolean[] };
  renovar: { cliente: string; prestamo: string; tope: number; debe: number; planes: PlanCli[] } | null;
  solicitud: { monto: number; fecha: string } | null;
  transferencia: { banco: string; titular: string; cuenta: string } | null;
  tarjeta: boolean;
  revision: { id: string; monto: number; estado: "pendiente" | "rechazada"; motivo: string | null; fecha: string }[];
  pagos: PagoCli[];
}
export interface EmpresaCli { nombre: string; color: string; lada: string; slug: string }
export type Reparto = { prestamo: string; monto: number }[];

export class SesionVencida extends Error {}

export async function cliApp<T = InicioCli>(token: string, accion: string, datos: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await rpc<T>("cli_app", { p_token: token, p_accion: accion, p_datos: datos });
  if (!error) return data as T;
  const codigo = (error as { code?: string }).code;
  if (codigo === "28000") throw new SesionVencida(error.message);
  throw new Error(codigo === "P0001" ? error.message : "No se pudo completar. Revisa tu conexión e intenta otra vez.");
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const DEBE = 0.009;

export const dinero = (n: number, simbolo = "$") => {
  const v = r2(n);
  return simbolo + v.toLocaleString("en-US", Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const deInteres = (p: PrestamoCli) => p.tipo === "interes";
export const capitalDe = (p: PrestamoCli) => p.cuotas.find((c) => c.cap)?.debe ?? 0;
export const porPagar = (p: PrestamoCli) => p.cuotas.filter((c) => c.debe > DEBE && !c.cap);
/** Lo que se puede pagar ya. En solo intereses: los periodos que empezaron y, al final, el capital. */
const renglones = (p: PrestamoCli): CuotaCli[] => {
  if (!deInteres(p)) return porPagar(p);
  const ya = porPagar(p).filter((c) => !c.luego), resto = r2(p.saldo - ya.reduce((s, c) => s + c.debe, 0));
  return resto > DEBE ? [...ya, { n: 0, fecha: "9999-12-31", monto: resto, debe: resto, recargo: 0, cap: true }] : ya;
};
/** Los que se pagan desde la app: en cobranza legal se arregla en la oficina. */
export const pagables = (d: InicioCli) => d.prestamos.filter((p) => !p.oficina && porPagar(p).length > 0);

/** Cuotas atrasadas y de hoy; si va al corriente, la que sigue. */
export function tocan(p: PrestamoCli, hoy: string): CuotaCli[] {
  const faltan = porPagar(p).filter((c) => !c.luego), ya = faltan.filter((c) => c.fecha <= hoy);
  return ya.length ? ya : faltan.slice(0, 1);
}

/** Lo que tiene que pagar ahora: qué día, cuánto y de cuáles préstamos. */
export function loQueToca(d: InicioCli): { fecha: string; atrasado: boolean; monto: number; prestamos: string[] } | null {
  const lista = pagables(d);
  if (!lista.length) return null;
  const primera = lista.map((p) => porPagar(p)[0].fecha).sort()[0];
  const hasta = primera <= d.hoy ? d.hoy : primera;
  const con = lista.filter((p) => porPagar(p)[0].fecha <= hasta);
  return {
    fecha: primera, atrasado: primera < d.hoy, prestamos: con.map((p) => p.id),
    monto: r2(con.reduce((s, p) => s + porPagar(p).filter((c) => c.fecha <= hasta).reduce((t, c) => t + c.debe, 0), 0)),
  };
}

export type Modo = "toca" | "mas" | "todo" | "otro";

/** Cuánto va a cada préstamo elegido. «otro» se reparte empezando por lo más viejo. */
export function repartoDe(elegidos: PrestamoCli[], hoy: string, modo: Modo, otro = 0): Reparto {
  const suma = (l: CuotaCli[]) => r2(l.reduce((s, c) => s + c.debe, 0));
  if (modo !== "otro") {
    return elegidos.map((p) => {
      const faltan = renglones(p);
      if (modo === "todo" && deInteres(p)) return { prestamo: p.id, monto: r2(p.saldo) };
      return { prestamo: p.id, monto: suma(modo === "todo" ? faltan : faltan.slice(0, tocan(p, hoy).length + (modo === "mas" && !deInteres(p) ? 1 : 0))) };
    }).filter((x) => x.monto > 0);
  }
  let queda = r2(otro);
  const a = new Map<string, number>();
  for (const { id, c } of elegidos.flatMap((p) => renglones(p).map((c) => ({ id: p.id, c }))).sort((x, y) => x.c.fecha.localeCompare(y.c.fecha) || x.id.localeCompare(y.id))) {
    const parte = Math.min(queda, c.debe);
    if (parte <= 0) break;
    a.set(id, r2((a.get(id) ?? 0) + parte));
    queda = r2(queda - parte);
  }
  return [...a].map(([prestamo, monto]) => ({ prestamo, monto }));
}
export const totalDe = (r: Reparto) => r2(r.reduce((s, x) => s + x.monto, 0));

const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** "hoy", "mañana", "el sábado", "el 9 de enero" */
export function cuando(fecha: string, hoy: string): string {
  const n = dias(hoy, fecha);
  if (n === 0) return "hoy";
  if (n === 1) return "mañana";
  return n > 1 && n < 7 ? `el ${fmtDate(fecha, "EEEE")}` : `el ${fmtDate(fecha, "d 'de' MMMM")}`;
}
export const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const primerNombre = (n: string) => { const p = n.trim().split(/\s+/)[0] ?? ""; return mayuscula(p.toLowerCase()); };

/** Tira de 8 días que siempre incluye el día que toca. */
export function tira(hoy: string, fecha: string): string[] {
  const n = dias(hoy, fecha), desde = n > 7 ? sumarDias(fecha, -7) : hoy;
  return Array.from({ length: 8 }, (_, i) => sumarDias(desde, i));
}

export const HORAS = [10, 12, 16, 18];
export const franja = (h: number) => `${h % 12 || 12} a ${(h + 2) % 12 || 12}`;

const UNIDAD: Record<string, [string, string]> = { diario: ["día", "días"], semanal: ["semana", "semanas"], quincenal: ["quincena", "quincenas"], mensual: ["mes", "meses"] };
export const unidad = (f: string, n: number) => (UNIDAD[f] ?? ["pago", "pagos"])[n === 1 ? 0 : 1];

/** Primer pago si le prestaran hoy (igual que la solicitud en la base). */
export function primerPago(hoy: string, frecuencia: string): string {
  if (frecuencia !== "mensual") return sumarDias(hoy, frecuencia === "diario" ? 1 : frecuencia === "quincenal" ? 15 : 7);
  const [y, m, d] = hoy.split("-").map(Number);
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, ultimo))).toISOString().split("T")[0];
}

/** Nivel siguiente y cuántos pagos a tiempo faltan; null si ya está en el más alto. */
export function siguienteNivel(n: InicioCli["nivel"]) {
  const s = n.niveles[n.actual + 1];
  return s ? { ...s, faltan: Math.max(1, s.pagos - n.buenos) } : null;
}
