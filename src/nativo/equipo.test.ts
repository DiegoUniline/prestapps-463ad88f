import { expect, it } from "vitest";
import { nombreSeguro, rutaPropia } from "./equipo";

it("un aviso solo abre pantallas propias", () => {
  expect(rutaPropia("/mensajes?c=1")).toBe("/mensajes?c=1");
  for (const r of ["//malo.com", "https://malo.com", "javascript:1", "", null, 3]) expect(rutaPropia(r)).toBeNull();
});
it("el nombre del archivo no sale de su carpeta", () => {
  expect(nombreSeguro("../../a/b:c.pdf")).not.toMatch(/[/\\:]/);
  expect(nombreSeguro("...")).toBe("archivo");
});
