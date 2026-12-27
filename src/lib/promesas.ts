import { rpc } from "@/lib/supabaseQuery";
import { fechaNegocio, hoyNegocio } from "@/lib/fechaNegocio";

/** Sale de los pagos, no de un estado capturado a mano. */
export type Situacion = "Pendiente" | "Vencida" | "Cumplida" | "Pagada tarde" | "Reprogramada" | "Cancelada";
export interface Promesa {
  id: string; prestamoId: string; clienteId: string | null; cliente: string | null; folio: string | null; cobrador: string | null;
  fecha: string; monto: number; notas: string | null; creada: string; situacion: Situacion;
}
export const COLOR_SITUACION: Record<Situacion, string> = {
  Pendiente: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  Vencida: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
  Cumplida: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-200",
  "Pagada tarde": "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200",
  Reprogramada: "bg-zinc-200 text-zinc-800 dark:bg-zinc-600 dark:text-zinc-100",
  Cancelada: "bg-zinc-200 text-zinc-800 dark:bg-zinc-600 dark:text-zinc-100",
};

export async function promesas(o: { situacion?: string; limite?: number; desde?: number; prestamo?: string }) {
  const { data, error } = await rpc<{ total: number; rows: Promesa[] }>("promesas_listado", { p_situacion: o.situacion ?? null, p_limite: o.limite ?? 50, p_desde: o.desde ?? 0, p_prestamo: o.prestamo ?? null });
  if (error) throw error;
  return data ?? { total: 0, rows: [] };
}

/** «Hoy», «Ayer», «Hace 3 días», «En 2 días». */
export function cuando(fecha: string, hoy = hoyNegocio()): string {
  const n = Math.round((Date.parse(fechaNegocio(fecha)) - Date.parse(hoy)) / 86_400_000);
  if (Number.isNaN(n)) return "";
  if (n === 0) return "Hoy";
  if (n === 1) return "Mañana";
  if (n === -1) return "Ayer";
  return n > 0 ? `En ${n} días` : `Hace ${-n} días`;
}
