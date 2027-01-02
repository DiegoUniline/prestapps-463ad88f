import { expect, it } from "vitest";
import { avance, fechaInteres, interesDe, nombreCuota, porEmpezar } from "./soloInteres";
import { loQueToca, repartoDe, tocan, totalDe, type InicioCli, type PrestamoCli } from "./appCliente";

it("fechas: iguales a las de la base", () => {
  expect([1, 2, 3, 4].map((n) => fechaInteres("2027-01-31", "mensual", n, [0]))).toEqual(["2027-02-01", "2027-03-01", "2027-03-31", "2027-04-30"]);
  expect([1, 2, 3].map((n) => fechaInteres("2027-01-04", "semanal", n))).toEqual(["2027-01-04", "2027-01-11", "2027-01-18"]);
  expect(fechaInteres("2027-01-01", "quincenal", 3)).toBe("2027-01-31");
});
it("interés y textos", () => {
  expect([interesDe(8000, 5), interesDe(333.33, 7.5)]).toEqual([400, 25]);
  expect([nombreCuota(3, 10), nombreCuota(3, 0), avance(2, 5), avance(2, 0)]).toEqual(["Cuota 3 de 10", "Interés 3", "2/5", "Solo interés"]);
});
it("un periodo no ha empezado mientras no venza el anterior", () => {
  const l = [{ num_cuota: 1, fecha_vencimiento: "2027-02-01" }, { num_cuota: 2, fecha_vencimiento: "2027-03-01" }, { num_cuota: 3, fecha_vencimiento: "2027-04-01", es_capital: true }];
  expect(l.map((c) => porEmpezar(l, c, "2027-02-01"))).toEqual([false, true, false]);
  expect(porEmpezar(l, l[1], "2027-02-02")).toBe(false);
});

const c = (n: number, fecha: string, debe: number, x = {}) => ({ n, fecha, monto: debe, debe, recargo: 0, ...x });
const p = (id: string, saldo: number, cuotas: PrestamoCli["cuotas"]): PrestamoCli => ({ id, folio: id, cliente: "c", nombre: null, monto: 10000, frecuencia: "mensual", oficina: false, pagado: 0, promesa: null, tipo: "interes", tasa: 5, saldo, cuotas });
const hoy = "2027-01-10";
const debe = p("a", 10500, [c(1, "2027-02-01", 500), c(2, "2027-03-01", 10000, { cap: true })]);
const pagado = p("b", 8000, [c(1, "2027-02-01", 0), c(2, "2027-03-01", 400, { luego: true }), c(3, "2027-04-01", 8000, { cap: true })]);

it("app del cliente: primero el interés y lo demás a capital", () => {
  expect(repartoDe([debe], hoy, "toca")).toEqual([{ prestamo: "a", monto: 500 }]);
  expect(totalDe(repartoDe([debe], hoy, "mas"))).toBe(500);
  expect(totalDe(repartoDe([debe], hoy, "todo"))).toBe(10500);
  expect(totalDe(repartoDe([debe], hoy, "otro", 2500))).toBe(2500);
});
it("con el periodo pagado no cobra el siguiente por adelantado", () => {
  expect(tocan(pagado, hoy)).toEqual([]);
  expect(repartoDe([pagado], hoy, "toca")).toEqual([]);
  expect(totalDe(repartoDe([pagado], hoy, "todo"))).toBe(8000);
  expect(totalDe(repartoDe([pagado], hoy, "otro", 99999))).toBe(8000);
  expect(loQueToca({ hoy, prestamos: [pagado] } as unknown as InicioCli)).toMatchObject({ fecha: "2027-03-01", monto: 400 });
});
it("si cobra por días, liquidar es menos que interés más capital", () => {
  expect(totalDe(repartoDe([{ ...debe, saldo: 10166.67 }], hoy, "todo"))).toBe(10166.67);
});
