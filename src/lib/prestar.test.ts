import { describe, expect, it } from "vitest";
import { mensajeDe, montoInicial, mover, pagoDe, repartir, totales, type Candidato } from "./prestar";

const c = (id: string, x: Partial<Candidato> = {}) => ({ id, cliente: "TERE RUIZ", telefono: "52555", grupo: "terminaron", ultimo: 2000, tope: 2300, interes: 0.2, cuotas: 8, frecuencia: "semanal", prob: 0.1, ...x }) as Candidato;

describe("volver a prestar", () => {
  it("mueve el monto por pasos sin pasar del tope", () => {
    expect(mover(2000, 2300, 1)).toBe(2300);
    expect(mover(2300, 2300, -1)).toBe(2000);
    expect(mover(900, 1200, 1)).toBe(1000);
    expect(mover(100, 1200, -1)).toBe(100);
  });
  it("empieza en lo último que pidió o en su tope", () => {
    expect(montoInicial({ ultimo: 2050, tope: 2300 })).toBe(2000);
    expect(montoInicial({ ultimo: 5000, tope: 2300 })).toBe(2300);
  });
  it("reparte primero a los de menor riesgo y no gasta de más", () => {
    const l = [c("a", { prob: 0.2 }), c("b", { prob: 0.05 }), c("c", { prob: 0.01, telefono: null })];
    expect([...repartir(l, {}, 3000)]).toEqual(["b"]);
    expect(totales(l, {}, new Set(["a", "b"]), 0.5)).toEqual({ n: 2, monto: 4000, interes: 800, riesgo: 250 });
  });
  it("la vista previa dice lo mismo que el servidor", () => {
    expect(pagoDe(2000, 0.2, 8)).toBe(300);
    expect(pagoDe(1000, 0, 3)).toBe(334);
    const d = { empresa: "Mi Empresa", simbolo: "$", textos: { terminaron: "Hola, {nombre}. En {empresa} hasta *{monto}*. {pagos}. {enlace}", por_terminar: "", dejaron: "" } };
    expect(mensajeDe(d, c("a"), 2000)).toBe("Hola, Tere. En Mi Empresa hasta *$2,000*. 8 pagos de $300 por semana. finamec.com/o/…");
  });
});
