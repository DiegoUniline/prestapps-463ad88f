// Préstamos de solo intereses. Los saldos los calcula la base (_si_reconstruir); aquí solo textos y vistas previas.
import { addDays, addMonths, format } from "date-fns";
import { parseLocalDate } from "@/lib/utils";

export const TIPOS = {
  fijo: { nombre: "Cuota fija", corto: "Interés fijo", detalle: "Paga lo mismo cada vez y sabe cuándo termina." },
  insolutos: { nombre: "Saldos insolutos", corto: "Saldos insolutos", detalle: "Paga interés solo de lo que debe; la cuota va bajando." },
  interes: { nombre: "Solo intereses", corto: "Solo intereses", detalle: "Paga el interés de cada periodo y abona a capital cuando puede." },
} as const;
export type Tipo = keyof typeof TIPOS;

export const esInteres = (modalidad: string | null | undefined) => modalidad === "interes";
export const nombreTipo = (modalidad: string | null | undefined) => TIPOS[modalidad as Tipo]?.corto ?? "—";

/** "Cuota 3 de 10"; sin total de cuotas es un préstamo de solo intereses. */
export const nombreCuota = (n: number, total: number | null | undefined) => (total ? `Cuota ${n} de ${total}` : `Interés ${n}`);
export const avance = (pagadas: number, total: number | null | undefined) => (total ? `${pagadas}/${total}` : "Solo interés");

const POR: Record<string, string> = { diario: "día", semanal: "semana", quincenal: "quincena", mensual: "mes" };
export const porPeriodo = (frecuencia: string) => POR[frecuencia] ?? "periodo";

const c2 = (n: number) => Math.round(n * 100) / 100;
export const interesDe = (capital: number, tasa: number) => c2((capital * tasa) / 100);

/** Fecha del pago n (1, 2, 3…), igual que _si_fecha: el mensual siempre sale del primer pago. */
export function fechaInteres(primero: string, frecuencia: string, n: number, ignorados: number[] = []): string {
  const base = parseLocalDate(primero);
  const mover = (d: Date) => { for (let i = 0; i < 6 && ignorados.includes(d.getDay()); i++) d = addDays(d, 1); return d; };
  let d = mover(base);
  if (frecuencia === "mensual") d = mover(addMonths(base, n - 1));
  else for (let i = 1; i < n; i++) d = mover(addDays(d, frecuencia === "diario" ? 1 : frecuencia === "quincenal" ? 15 : 7));
  return format(d, "yyyy-MM-dd");
}

/** El renglón del periodo que todavía no empieza: se muestra, pero no se debe. */
export function porEmpezar<T extends { es_capital?: boolean | null; num_cuota: number; fecha_vencimiento: string }>(cuotas: T[], c: T, hoy: string): boolean {
  if (c.es_capital) return false;
  const antes = cuotas.find((x) => !x.es_capital && x.num_cuota === c.num_cuota - 1);
  return !!antes && antes.fecha_vencimiento >= hoy;
}
