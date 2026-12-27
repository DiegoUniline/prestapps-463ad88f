import { describe, expect, it } from "vitest";
import { pasaDia, resultadoDe, textoResultado, type FilaDia } from "./historia";
import { cuando } from "./promesas";
import { fmtDate } from "./utils";

const f = (x: Partial<FilaDia>) => ({ tipo: "nada", visita: null, atraso: 0, promesa: null, ...x }) as FilaDia;

describe("historia de abonos", () => {
  it("dice cuánto fue de más o de menos, sin contar el recargo", () => {
    expect(textoResultado("mas", 450, 50, 200)).toBe("De más +$200.00");
    expect(textoResultado("menos", 150, 0, 200)).toBe("De menos −$50.00");
    expect(textoResultado("exacto", 200, 0, 200)).toBe("Exacto");
  });
  it("distingue sin visitar de no abonó", () => {
    expect(resultadoDe(f({}))).toBe("falta");
    expect(resultadoDe(f({ visita: "sin_dinero" }))).toBe("nada");
    expect(pasaDia(f({ tipo: "adelanto" }), "mas")).toBe(true);
    expect(pasaDia(f({ atraso: 3 }), "atraso")).toBe(true);
  });
});
describe("fechas", () => {
  it("escribe el día igual en todo el sistema", () => {
    expect(fmtDate("2026-12-25")).toBe("25/12/2026");
    expect([cuando("2026-12-27", "2026-12-27"), cuando("2026-12-26", "2026-12-27"), cuando("2026-12-25", "2026-12-27"), cuando("2026-12-29", "2026-12-27")]).toEqual(["Hoy", "Ayer", "Hace 2 días", "En 2 días"]);
  });
});
