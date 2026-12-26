import { rpc } from "@/lib/supabaseQuery";

export interface Jornada {
  id: string;
  cobrador_id: string;
  cobrador: string;
  estado: "abierta" | "cerrada" | "recibida";
  abierta_at: string;
  cerrada_at: string | null;
  fondo: number;
  gastos: number;
  gastos_nota: string | null;
  contado: number | null;
  diferencia: number | null;
  motivo: string | null;
  recibido: number | null;
  efectivo: number;
  otros: number;
  esperado: number;
  cobros: number;
  visitas: number;
}

export interface MiJornada {
  jornada: Jornada | null;
  ultima: Jornada | null;
  cobros: { id: string; cliente: string; monto: number; metodo: string; hora: string; folio?: string | null; grupo?: string | null }[];
  enManoAntes: number;
  limites?: { tope: number | null; meta: number | null; enMano: number };
}

async function pedir<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(fn, args);
  if (error || !data) throw error ?? new Error("Sin respuesta del servidor");
  return data;
}

export const traerMiJornada = () => pedir<MiJornada>("mi_jornada");
export const traerEntregas = () => pedir<Jornada[]>("jornadas_por_recibir");
export const recibirJornada = (j: Jornada, cajaId: string, recibido: number) =>
  pedir<{ diferencia: number }>("jornada_recibir", { p_id: j.id, p_caja: cajaId, p_recibido: recibido, p_esperado: j.esperado });
