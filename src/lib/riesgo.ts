import { rpc } from "@/lib/supabaseQuery";

/** Datos de la empresa que corrigen el modelo (RPC _riesgo_empresa). */
export interface RiesgoEmpresa { creditos: number; malos: number; esperados: number; factor: number; perdida: number; primero: number | null; limite: number }
export interface RiesgoCliente {
  n: number; a: number; nr: number; ar: number;
  tasa: number;
  creditos: number; terminados: number; abiertos: number;
  vencido: number; atraso: number;
  pagoMax: number | null; carga: number; libre: number | null;
  ultimo: { monto: number; semanas: number; interes: number | null } | null;
  empresa: RiesgoEmpresa;
}
export interface CreditoEnRiesgo { id: string; folio: string | null; clienteId: string; cliente: string; saldo: number; vencido: number; atraso: number; prob: number; riesgo: number }
export interface RiesgoCartera {
  saldo: number; creditos: number; pasados: number; saldoPasados: number; enRiesgo: number; perdida: number;
  pasan: { dias: number; n: number; malas: number; prob: number }[];
  empresa: RiesgoEmpresa; puedeLimite: boolean; lista: CreditoEnRiesgo[];
  comprobacion: { n: number; previstos: number; malos: number };
}

export async function pedirRiesgo<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(fn, args);
  if (error) throw error;
  return data as T;
}

const SEMANAS: Record<string, number> = { diario: 1 / 7, quincenal: 15 / 7, mensual: 30.4 / 7 };
export const semanasDe = (cuotas: number, frecuencia: string) => cuotas * (SEMANAS[frecuencia] ?? 1);
export const de100 = (p: number) => Math.min(99, Math.max(1, Math.round(p * 100)));
const abajo100 = (n: number) => Math.max(0, Math.floor(n / 100) * 100);

/** Misma fórmula que _riesgo_tasa en la base de datos. */
export const tasaSemanal = (n: number, a: number, nr: number, ar: number) =>
  Math.exp(-3.69 - 0.69 * ((a + 5.6) / (n + 8) - 0.7) - 1.01 * ((ar + 2.1) / (nr + 3) - 0.7));

/** Hasta cuánto se le puede subir el pago semanal: -25% a +25% según cómo pagó sus últimas 6 cuotas. */
const paso = (nr: number, ar: number) => 1 + 0.25 * Math.max(-1, Math.min(1, ((ar + 2.1) / (nr + 3) - 0.7) / 0.3));

export interface Propuesta { monto: number; semanas: number; interes: number }

function tope(r: RiesgoCliente, x: Propuesta, historia: { nr: number; ar: number }, carga: number): number | null {
  // Sin un crédito bien pagado, lo que la empresa suele prestar la primera vez.
  if (r.pagoMax == null) return r.abiertos && carga > 0 ? 0 : r.empresa.primero == null ? null : abajo100(r.empresa.primero);
  const semanal = Math.min(r.pagoMax * paso(historia.nr, historia.ar), r.libre == null ? Infinity : r.libre * 0.3) - carga;
  return abajo100((semanal * x.semanas) / (1 + x.interes));
}

export function evaluar(r: RiesgoCliente, x: Propuesta) {
  const lambda = r.tasa * r.empresa.factor;
  const prob = 1 - Math.exp(-lambda * x.semanas);
  const sd = Math.sqrt(1 / 49 + 1 / (r.empresa.malos + 5) + 0.5 / (r.n + 4));
  const banda = [-1.28, 1.28].map((z) => 1 - Math.exp(-lambda * Math.exp(z * sd) * x.semanas)) as [number, number];
  const ganancia = x.monto * x.interes;
  const perdida = prob * r.empresa.perdida * x.monto;
  const semanasMax = Math.floor(-Math.log(1 - r.empresa.limite) / lambda);
  const hasta = tope(r, x, r, r.carga);
  const alTerminar = r.abiertos ? tope({ ...r, abiertos: 0 }, x, r, 0) : null;
  // Seis cuotas puntuales más llenan la historia reciente.
  const conSeis = r.pagoMax == null ? null : tope(r, x, { nr: 6, ar: 6 }, r.carga);
  const veredicto: "debe" | "plazo" | "monto" | "ok" =
    r.vencido > 0 && r.atraso > 3 ? "debe" : prob > r.empresa.limite ? "plazo" : hasta != null && x.monto > hasta ? "monto" : "ok";
  return { prob, banda, ganancia, perdida, queda: ganancia - perdida, semanal: (x.monto * (1 + x.interes)) / x.semanas, semanasMax, hasta, alTerminar, conSeis, veredicto };
}
