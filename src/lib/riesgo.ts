import { rpc } from "@/lib/supabaseQuery";

/** Datos de la empresa que corrigen el modelo (RPC _riesgo_empresa). */
export interface RiesgoEmpresa { creditos: number; malos: number; esperados: number; factor: number; perdida: number; primero: number | null; limite: number }
export interface RiesgoCliente {
  n: number; a: number; nr: number; ar: number;
  tasa: number;
  /** Semanas de plazo que ya cumplió y créditos que pasaron de 30 días. */
  cumplido: number; malos: number;
  /** El plazo más largo que terminó sin pasar de 30 días de atraso, y de cuánto era. */
  largo: number | null; montoLargo: number | null;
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
  Math.exp(-3.798 - 1.108 * ((a + 5.6) / (n + 8) - 0.7) - 2.171 * ((ar + 2.1) / (nr + 3) - 0.7));

/**
 * Credibilidad gamma-Poisson por cliente (Bühlmann), igual que _riesgo_prob: cada semana de plazo cumplida baja su riesgo
 * y cada crédito que pasó de 30 días lo sube. PESO es cuánto cuenta la referencia frente a su propia historia.
 */
const PESO = 5;
export const probabilidad = (lambda: number, r: Pick<RiesgoCliente, "cumplido" | "malos">, semanas: number) => {
  const base = PESO + lambda * r.cumplido;
  return 1 - (base / (base + lambda * semanas)) ** (PESO + r.malos);
};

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
  const prob = probabilidad(lambda, r, x.semanas);
  const sd = Math.sqrt(1 / 49 + 1 / (r.empresa.malos + 5) + 0.5 / (r.n + 4));
  const banda = [-1.28, 1.28].map((z) => probabilidad(lambda * Math.exp(z * sd), r, x.semanas)) as [number, number];
  const ganancia = x.monto * x.interes;
  const perdida = prob * r.empresa.perdida * x.monto;
  const dentro = prob <= r.empresa.limite;
  // No se le recorta un plazo que ya terminó bien, si el límite cae dentro del margen de error y el interés cubre al menos el doble de la pérdida.
  const yaCumplio = !dentro && r.malos === 0 && r.largo != null && x.semanas <= r.largo + 0.5 && banda[0] <= r.empresa.limite && 2 * prob * r.empresa.perdida <= x.interes;
  const semanasMax = Math.floor(((PESO + lambda * r.cumplido) * ((1 - r.empresa.limite) ** (-1 / (PESO + r.malos)) - 1)) / lambda);
  const normal = tope(r, x, r, r.carga);
  // Repetir lo que ya cumplió, no subirle.
  const hasta = yaCumplio && normal != null && r.montoLargo != null ? Math.min(normal, r.montoLargo) : normal;
  const alTerminar = r.abiertos ? tope({ ...r, abiertos: 0 }, x, r, 0) : null;
  // Seis cuotas puntuales más llenan la historia reciente.
  const conSeis = r.pagoMax == null ? null : tope(r, x, { nr: 6, ar: 6 }, r.carga);
  const veredicto: "debe" | "plazo" | "monto" | "ok" =
    r.vencido > 0 && r.atraso > 3 ? "debe" : !dentro && !yaCumplio ? "plazo" : hasta != null && x.monto > hasta ? "monto" : "ok";
  return { prob, banda, ganancia, perdida, queda: ganancia - perdida, semanal: (x.monto * (1 + x.interes)) / x.semanas, semanasMax, yaCumplio, hasta, alTerminar, conSeis, veredicto };
}
