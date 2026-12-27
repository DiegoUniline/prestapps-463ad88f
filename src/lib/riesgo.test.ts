import { describe, expect, it } from "vitest";
import { evaluar, semanasDe, tasaSemanal, type RiesgoCliente } from "./riesgo";

const r = (x: Partial<RiesgoCliente> = {}): RiesgoCliente => {
  const h = { n: 36, a: 31, nr: 6, ar: 4, cumplido: 36, malos: 0, largo: 12, montoLargo: 4000, ...x };
  return { ...h, tasa: tasaSemanal(h.n, h.a, h.nr, h.ar), creditos: 3, terminados: 3, abiertos: 0, vencido: 0, atraso: 0, pagoMax: 450, carga: 0, libre: null, ultimo: null, ...x,
    empresa: { creditos: 100, malos: 20, esperados: 20, factor: 1, perdida: 0.2, primero: 3000, limite: 0.25, ...x.empresa } };
};
const doce = { monto: 4000, semanas: 12, interes: 0.2 };

describe("riesgo", () => {
  it("coincide con la base de datos sin historia", () => expect(tasaSemanal(0, 0, 0, 0)).toBeCloseTo(0.0224, 4));
  it("más plazo y peor historia suben la probabilidad", () => {
    expect(evaluar(r(), { ...doce, semanas: 24 }).prob).toBeGreaterThan(evaluar(r(), doce).prob);
    expect(evaluar(r({ a: 10, ar: 0 }), doce).prob).toBeGreaterThan(evaluar(r(), doce).prob);
    const e = evaluar(r(), doce);
    expect(e.banda[0]).toBeLessThan(e.prob);
    expect(e.banda[1]).toBeGreaterThan(e.prob);
  });
  it("propone lo que ya demostró pagar", () => {
    const e = evaluar(r(), doce);
    expect(e.hasta).toBe(4400);
    expect(e.conSeis!).toBeGreaterThan(e.hasta!);
    expect(e.veredicto).toBe("ok");
    expect(e.queda).toBeCloseTo(800 - e.prob * 800);
    expect(evaluar(r(), { ...doce, monto: 6000 }).veredicto).toBe("monto");
  });
  it("respeta sus ingresos y lo que ya está pagando", () => {
    expect(evaluar(r({ libre: 1000 }), doce).hasta).toBe(3000);
    const e = evaluar(r({ abiertos: 1, carga: 450 }), doce);
    expect(e.hasta).toBeLessThan(100);
    expect(e.alTerminar).toBe(4400);
  });
  it("cliente nuevo: el primer crédito usual; con atraso: primero que pague", () => {
    const nuevo = { n: 0, a: 0, nr: 0, ar: 0, pagoMax: null, creditos: 0, terminados: 0 };
    expect(evaluar(r(nuevo), doce).hasta).toBe(3000);
    expect(evaluar(r({ ...nuevo, abiertos: 1, carga: 300 }), doce).hasta).toBe(0);
    expect(evaluar(r({ vencido: 500, atraso: 9 }), doce).veredicto).toBe("debe");
  });
  it("con el plazo máximo queda dentro del límite", () => {
    const e = evaluar(r(), { ...doce, semanas: 40 });
    expect(e.veredicto).toBe("plazo");
    expect(evaluar(r(), { ...doce, semanas: e.semanasMax }).prob).toBeLessThanOrEqual(0.25);
  });
  // Terminó un crédito de 12 meses, todo a tiempo y antes de lo acordado.
  const cumplio = { n: 12, a: 12, nr: 6, ar: 6, cumplido: 52, largo: 52, montoLargo: 20000, pagoMax: 521.93, empresa: { creditos: 31, malos: 3, esperados: 10, factor: 0.55, perdida: 0.28, primero: 10600, limite: 0.25 } };
  it("no recorta el plazo que ya terminó bien, ni le sube el monto", () => {
    const x = { monto: 20000, semanas: 52, interes: 0.36 };
    const e = evaluar(r(cumplio), x);
    expect(e.prob).toBeLessThan(0.3);
    expect(e.veredicto).toBe("ok");
    expect(e.yaCumplio).toBe(true);
    expect(e.hasta).toBeLessThanOrEqual(20000);
    expect(evaluar(r(cumplio), { ...x, semanas: 78 }).veredicto).toBe("plazo");
    expect(evaluar(r({ ...cumplio, largo: 20 }), x).veredicto).toBe("plazo");
    expect(evaluar(r({ ...cumplio, malos: 1 }), x).veredicto).toBe("plazo");
    expect(evaluar(r(cumplio), { ...x, interes: 0.05 }).veredicto).toBe("plazo");
    expect(evaluar(r({ ...cumplio, cumplido: 0 }), x).prob).toBeGreaterThan(e.prob);
  });
  it("convierte el plazo a semanas", () => expect([semanasDe(28, "diario"), semanasDe(8, "semanal"), Math.round(semanasDe(6, "mensual"))]).toEqual([4, 8, 26]));
});
