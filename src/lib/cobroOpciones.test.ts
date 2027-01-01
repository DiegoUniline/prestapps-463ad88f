import { describe, expect, it } from "vitest";
import { puedeCondonar, repartirPago } from "./cobroOpciones";

const cuota = (n: number, mora: number, interes: number, capital: number) => ({ id: `c${n}`, num_cuota: n, saldo_mora: mora, saldo_interes: interes, saldo_capital: capital, saldo_total: mora + interes + capital });

describe("repartirPago", () => {
  const cuotas = [cuota(1, 70, 300, 1000), cuota(2, 30, 300, 1000)];
  it("cubre recargos, interés y capital en orden", () => {
    expect(repartirPago(cuotas, 1400).map((r) => [r.cuota, r.mora, r.interes, r.capital, r.cubierta])).toEqual([[1, 70, 300, 1000, true], [2, 30, 0, 0, false]]);
  });
  it("no cobra lo condonado, desde la cuota más vieja", () => {
    expect(repartirPago(cuotas, 1300, { mora: 80, interes: 0 })).toMatchObject([{ cuota: 1, mora: 0, total: 1300, cubierta: true }]);
    expect(repartirPago(cuotas, 1310, { mora: 80, interes: 100 })).toMatchObject([{ interes: 200, total: 1200, cubierta: true }, { cuota: 2, mora: 20, interes: 90, cubierta: false }]);
  });
  it("sin errores de centavos", () => {
    expect(repartirPago([cuota(1, 0.1, 0.2, 0.3)], 0.6)).toMatchObject([{ total: 0.6, cubierta: true }]);
  });
});

describe("puedeCondonar", () => {
  const base = { condonar: false, tope: 50, solicitud: null };
  const s = { id: "1", mora: 100, interes: 20, mora_toda: false, motivo: "x" };
  it("permiso o tope", () => {
    expect(puedeCondonar({ ...base, condonar: true }, { mora: 900, interes: 0 })).toBe(true);
    expect(puedeCondonar(base, { mora: 30, interes: 20 })).toBe(true);
    expect(puedeCondonar(base, { mora: 30, interes: 21 })).toBe(false);
  });
  it("autorización: solo aprobada y hasta lo autorizado", () => {
    expect(puedeCondonar({ ...base, solicitud: { ...s, estado: "pendiente" } }, { mora: 100, interes: 0 })).toBe(false);
    expect(puedeCondonar({ ...base, solicitud: { ...s, estado: "aprobada" } }, { mora: 100, interes: 20 })).toBe(true);
    expect(puedeCondonar({ ...base, solicitud: { ...s, estado: "aprobada" } }, { mora: 110, interes: 0 })).toBe(false);
    expect(puedeCondonar({ ...base, solicitud: { ...s, estado: "aprobada", mora_toda: true } }, { mora: 110, interes: 0 })).toBe(true);
  });
});
