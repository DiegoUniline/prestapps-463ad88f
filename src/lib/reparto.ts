/** Reparto de un solo pago entre varios créditos. Todo se calcula en centavos. */
export interface Credito { id: string; debe: number; saldo: number; atraso: number; juridico?: boolean }
export type Modo = "atraso" | "iguales" | "elegir";
export type Abonos = Record<string, number>;

const cent = (n: number) => Math.round((n || 0) * 100);

/**
 * "atraso": primero lo vencido, empezando por el más atrasado y dejando al final lo que está en jurídico; lo que sobra se adelanta al crédito elegido
 * y después a los demás. "iguales": la misma parte a cada uno, sin pasar de su saldo.
 */
export function repartir(monto: number, modo: "atraso" | "iguales", creditos: Credito[], adelantarA?: string): { abonos: Abonos; sobra: number } {
  let resta = Math.max(0, cent(monto));
  const c = creditos.map((x) => ({ id: x.id, debe: Math.min(cent(x.debe), cent(x.saldo)), saldo: cent(x.saldo), atraso: x.atraso, juridico: !!x.juridico, abono: 0 }));
  const dar = (x: (typeof c)[number], tope: number) => {
    const n = Math.max(0, Math.min(resta, tope - x.abono));
    x.abono += n;
    resta -= n;
  };
  if (modo === "atraso") {
    const orden = [...c].sort((a, b) => Number(a.juridico) - Number(b.juridico) || b.atraso - a.atraso || b.debe - a.debe);
    orden.forEach((x) => dar(x, x.debe));
    orden.sort((a, b) => Number(b.id === adelantarA) - Number(a.id === adelantarA)).forEach((x) => dar(x, x.saldo));
  } else {
    // En pesos cerrados si se recibió un monto cerrado; al final se acomodan los centavos.
    for (const unidad of resta % 100 ? [1] : [100, 1]) {
      for (let libres = c.filter((x) => x.saldo > x.abono); libres.length && resta >= unidad; libres = c.filter((x) => x.saldo > x.abono)) {
        const parte = Math.floor(resta / libres.length / unidad) * unidad;
        const antes = resta;
        for (const x of libres) dar(x, Math.min(x.saldo, x.abono + (parte || unidad)));
        if (antes === resta) break;
      }
    }
  }
  return { abonos: Object.fromEntries(c.map((x) => [x.id, x.abono / 100])), sobra: resta / 100 };
}

export const sumar = (a: Abonos) => Object.values(a).reduce((s, n) => s + cent(n), 0) / 100;

/** Lo prometido entre los créditos que deben: completo si alcanza; si no, una parte a cada uno. */
export function repartirPromesa(monto: number, creditos: Credito[]): Abonos {
  const deben = creditos.filter((c) => c.debe > 0);
  if (!deben.length || monto >= sumar(Object.fromEntries(deben.map((c) => [c.id, c.debe])))) return repartir(monto, "atraso", creditos).abonos;
  return repartir(monto, "iguales", deben.map((c) => ({ ...c, saldo: Math.min(c.debe, c.saldo) }))).abonos;
}
