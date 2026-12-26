import { describe, expect, it } from "vitest";
import { textoAviso } from "./supervision";

describe("textoAviso", () => {
  it("concuerda en número", () => {
    expect(textoAviso({ tipo: "lejos", n: 1 }).titulo).toBe("1 registro a más de 300 m del domicilio");
    expect(textoAviso({ tipo: "lejos", n: 3 }).titulo).toBe("3 registros a más de 300 m del domicilio");
  });
  it("explica cada tipo", () => {
    for (const tipo of ["lejos", "juntos", "anulados", "rechazado"] as const) expect(textoAviso({ tipo, n: 5 }).ayuda).toBeTruthy();
  });
});
