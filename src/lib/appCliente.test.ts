import { expect, it } from "vitest";
import { cuando, dinero, franja, loQueToca, primerPago, repartoDe, siguienteNivel, tira, tocan, totalDe, type InicioCli, type PrestamoCli } from "./appCliente";

const p = (id: string, cuotas: [string, number][], extra: Partial<PrestamoCli> = {}): PrestamoCli => ({
  id, folio: id, cliente: "c", nombre: null, monto: 5000, frecuencia: "semanal", oficina: false, pagado: 0, promesa: null,
  saldo: cuotas.reduce((s, c) => s + c[1], 0), cuotas: cuotas.map(([fecha, debe], i) => ({ n: i + 1, fecha, monto: 500, debe, recargo: 0 })), ...extra,
});
const d = (prestamos: PrestamoCli[], hoy = "2026-12-29") => ({ hoy, prestamos }) as InicioCli;
const a = p("a", [["2026-12-26", 0], ["2027-01-02", 500], ["2027-01-09", 500], ["2027-01-16", 500]]);
const b = p("b", [["2027-01-02", 400], ["2027-01-09", 400.5]]);
const c = p("c", [["2027-01-05", 300], ["2027-01-12", 300]]);

it("junta los préstamos que vencen el mismo día y deja fuera los demás", () => {
  expect(loQueToca(d([a, b, c]))).toEqual({ fecha: "2027-01-02", atrasado: false, monto: 900, prestamos: ["a", "b"] });
});
it("con atraso suma lo vencido y lo de hoy", () => {
  const x = p("x", [["2026-12-15", 120], ["2026-12-29", 500], ["2027-01-05", 500]]);
  expect(loQueToca(d([x, a]))).toEqual({ fecha: "2026-12-15", atrasado: true, monto: 620, prestamos: ["x"] });
  expect(tocan(x, "2026-12-29")).toHaveLength(2);
});
it("lo que está en cobranza legal o pagado no se cobra aquí", () => {
  expect(loQueToca(d([p("j", [["2026-12-01", 500]], { oficina: true })]))).toBeNull();
  expect(loQueToca(d([]))).toBeNull();
});
it("reparte: lo que toca, un pago más, todo", () => {
  expect(totalDe(repartoDe([a, b], "2026-12-29", "toca"))).toBe(900);
  expect(repartoDe([a, b], "2026-12-29", "mas")).toEqual([{ prestamo: "a", monto: 1000 }, { prestamo: "b", monto: 800.5 }]);
  expect(totalDe(repartoDe([a, b], "2026-12-29", "todo"))).toBe(2300.5);
});
it("otra cantidad va primero a lo más viejo y nunca pasa de lo que debe", () => {
  expect(repartoDe([a, b], "2026-12-29", "otro", 700)).toEqual([{ prestamo: "a", monto: 500 }, { prestamo: "b", monto: 200 }]);
  expect(totalDe(repartoDe([a, b], "2026-12-29", "otro", 99999))).toBe(2300.5);
  expect(repartoDe([a, b], "2026-12-29", "otro", 0)).toEqual([]);
});
it("dice cuándo en palabras", () => {
  expect([cuando("2026-12-29", "2026-12-29"), cuando("2026-12-30", "2026-12-29"), cuando("2027-01-02", "2026-12-29"), cuando("2027-01-05", "2026-12-29"), cuando("2026-12-22", "2026-12-29")])
    .toEqual(["hoy", "mañana", "el sábado", "el 5 de enero", "el 22 de diciembre"]);
});
it("la tira de días siempre incluye el día que toca", () => {
  expect(tira("2026-12-29", "2027-01-02")[0]).toBe("2026-12-29");
  expect(tira("2026-12-29", "2027-01-20").at(-1)).toBe("2027-01-20");
  expect(tira("2026-12-29", "2026-12-10")[0]).toBe("2026-12-29");
});
it("horas, dinero y primer pago", () => {
  expect([franja(10), franja(12), franja(16)]).toEqual(["10 a 12", "12 a 2", "4 a 6"]);
  expect([dinero(1500), dinero(1500.5, "Q")]).toEqual(["$1,500", "Q1,500.50"]);
  expect([primerPago("2026-12-29", "semanal"), primerPago("2027-01-31", "mensual"), primerPago("2026-12-29", "mensual")]).toEqual(["2027-01-05", "2027-02-28", "2027-01-29"]);
});
it("siguiente nivel", () => {
  const niveles = [{ nombre: "Bronce", pagos: 0, monto: null }, { nombre: "Plata", pagos: 12, monto: 5000 }, { nombre: "Oro", pagos: 24, monto: 8000 }];
  expect(siguienteNivel({ total: 22, buenos: 20, actual: 1, niveles, historial: [] })).toMatchObject({ nombre: "Oro", faltan: 4 });
  expect(siguienteNivel({ total: 40, buenos: 40, actual: 2, niveles, historial: [] })).toBeNull();
});
