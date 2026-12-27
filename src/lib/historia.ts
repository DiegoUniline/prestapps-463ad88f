import { MOTIVOS } from "@/lib/ruta";
import { $$ } from "@/lib/utils";
import type { Situacion } from "@/lib/promesas";

export type TipoAbono = "nada" | "exacto" | "mas" | "menos" | "adelanto";
export type Letra = "t" | "d" | "p" | "n" | "f";

/** Un crédito que tenía que pagar (o pagó) un día. */
export interface FilaDia {
  id: string; folio: string | null; clienteId: string; cliente: string; telefono: string | null; ruta: string | null; cobradorId: string | null; frecuencia: string;
  debia: number; toca: number; atraso: number; vence: string | null; saldo: number; mora: number; abono: number; recargo: number; tipo: TipoAbono; queda: number;
  hora: string | null; quien: string | null; visita: string | null;
  promesa: { fecha: string; monto: number; situacion: Situacion } | null;
  tira: string | null; ultimo: { fecha: string; monto: number } | null;
}
export interface CuotaHistoria { n: number; vence: string; monto: number; letra: Letra; pagada: string | null; saldo: number }
export interface Evento {
  dia: string; hora: string | null; tipo: "abono" | "anulado" | "cuota" | "promesa" | "gestion" | "credito"; folio: string | null; quien: string | null;
  d: { monto?: number; recargo?: number; toca?: number; resultado?: string; queda?: number; metodo?: string; motivo?: string; cuota?: number; letra?: Letra; pagada?: string; dias?: number;
       fecha?: string; situacion?: Situacion; notas?: string; gestion?: string; cuotas?: number; frecuencia?: string };
}
export interface Historia {
  cliente: { id: string; nombre: string; telefono: string | null; direccion: string | null };
  cuotas: { t: number; d: number; p: number; n: number; peor: number };
  abonos: { exacto: number; mas: number; menos: number; adelanto: number; total: number };
  promesas: { total: number; cumplidas: number; tarde: number; rotas: number; pendientes: number };
  visitas: number;
  creditos: { id: string; folio: string | null; estado: string; monto: number; frecuencia: string; fecha: string; cobrador: string | null; saldo: number; debe: number; recargos: number; cuotas: CuotaHistoria[] | null }[];
  eventos: Evento[];
}

export type Resultado = TipoAbono | "falta";
export const RESULTADO: Record<Resultado, { texto: string; clase: string }> = {
  exacto: { texto: "Exacto", clase: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-200" },
  mas: { texto: "De más", clase: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200" },
  adelanto: { texto: "Adelantó", clase: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200" },
  menos: { texto: "De menos", clase: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200" },
  nada: { texto: "No abonó", clase: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200" },
  falta: { texto: "Sin visitar", clase: "bg-zinc-200 text-zinc-800 dark:bg-zinc-600 dark:text-zinc-100" },
};
export const CUOTA: Record<Letra, { texto: string; color: string; signo: string }> = {
  t: { texto: "A tiempo", color: "#15803d", signo: "✓" },
  d: { texto: "Tarde", color: "#fbbf24", signo: "!" },
  p: { texto: "Incompleta", color: "#fdba74", signo: "½" },
  n: { texto: "No pagó", color: "#b91c1c", signo: "✕" },
  f: { texto: "Por vencer", color: "#d4d4d8", signo: "" },
};

export const resultadoDe = (f: Pick<FilaDia, "tipo" | "visita">): Resultado => (f.tipo === "nada" && !f.visita ? "falta" : f.tipo);

/** «De más +$200.00». El recargo no cuenta como abono a la cuota. */
export function textoResultado(tipo: Resultado, abono = 0, recargo = 0, toca = 0): string {
  const dif = abono - recargo - toca;
  return RESULTADO[tipo].texto + (tipo === "mas" ? ` +${$$(dif)}` : tipo === "menos" ? ` −${$$(-dif)}` : "");
}

const GESTION: Record<string, string> = { visita: "Visita", llamada: "Llamada", whatsapp: "WhatsApp" };
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
export const motivoDe = (v?: string | null) => (v ? MOTIVOS.find((m) => m.valor === v)?.texto ?? mayuscula(v) : "");
export const gestionDe = (v?: string) => (v ? GESTION[v] ?? mayuscula(v) : "Gestión");

export type FiltroDia = "todos" | Resultado | "atraso" | "promesa";
export function pasaDia(f: FilaDia, x: FiltroDia): boolean {
  if (x === "todos") return true;
  if (x === "atraso") return f.atraso > 0;
  if (x === "promesa") return !!f.promesa;
  const r = resultadoDe(f);
  return r === x || (x === "mas" && r === "adelanto");
}
