import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { firmaCompleta, PAGARE_BASE, selloDe } from "./tramite";

describe("trámite en el celular", () => {
  it("un punto o una rayita no son firma", () => {
    expect(firmaCompleta([[10, 10]], 300)).toBe(false);
    expect(firmaCompleta([[10, 10, 11, 10, 12, 10, 13, 10, 14, 10, 15, 10, 16, 10, 17, 10]], 300)).toBe(false);
    expect(firmaCompleta([Array.from({ length: 20 }, (_, i) => (i % 2 ? 40 : i * 8))], 300)).toBe(true);
  });
  it("calcula el sello de un archivo", async () => {
    const f = { arrayBuffer: async () => new TextEncoder().encode("abc").buffer } as Blob;
    expect(await selloDe(f)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("el pagaré que se ve en Configuración es el mismo que se firma", () => {
    const sql = readFileSync("supabase/migrations/20270114100000_tramite_movil.sql", "utf8");
    expect(sql).toContain(PAGARE_BASE.replace(/\n/g, "\\n"));
  });
});
