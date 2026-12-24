import { rpc } from "@/lib/supabaseQuery";

/** Datos con los que abre la app (rpc arranque_app): un solo viaje en vez de una consulta por tabla. */
export interface Arranque {
  empresa_id: string | null;
  roles: string[];
  cobrador_id: string | null;
  rutas_cobrador: string[];
  rutas_supervisor: string[];
  empresas: { id: string; nombre: string; [columna: string]: unknown }[];
  permisos: unknown[];
  avisos: unknown[];
}

// Solo sirve para la apertura; pasado este tiempo, o una vez usado, cada pantalla vuelve a consultar lo suyo.
const VIGENCIA_MS = 10_000;

let actual: { userId: string; desde: number; promesa: Promise<Arranque>; usados: Set<string> } | null = null;

async function pedir(): Promise<Arranque> {
  let res = await rpc<Arranque>("arranque_app");
  if (res.error) res = await rpc<Arranque>("arranque_app");
  if (res.error || !res.data) throw new Error(res.error?.message || "No se pudo cargar la sesión");
  return res.data;
}

export function cargarArranque(userId: string): Promise<Arranque> {
  if (actual?.userId !== userId || Date.now() - actual.desde > VIGENCIA_MS) {
    const nuevo = { userId, desde: Date.now(), promesa: pedir(), usados: new Set<string>() };
    actual = nuevo;
    nuevo.promesa.catch(() => { if (actual === nuevo) actual = null; });
  }
  return actual.promesa;
}

export function olvidarArranque() {
  actual = null;
}

/** Entrega una parte del arranque en curso una única vez; null si no hay o ya se usó (hay que consultar). */
async function tomar(userId: string | undefined, parte: string): Promise<Arranque | null> {
  const a = actual;
  if (!a || !userId || a.userId !== userId || a.usados.has(parte) || Date.now() - a.desde > VIGENCIA_MS) return null;
  a.usados.add(parte);
  return a.promesa.catch(() => null);
}

export async function tomarPermisos(userId: string | undefined, empresaId: string): Promise<unknown[] | null> {
  const a = await tomar(userId, "permisos");
  return a && a.empresa_id === empresaId ? a.permisos : null;
}

export async function tomarAvisos(userId: string): Promise<unknown[] | null> {
  return (await tomar(userId, "avisos"))?.avisos ?? null;
}
