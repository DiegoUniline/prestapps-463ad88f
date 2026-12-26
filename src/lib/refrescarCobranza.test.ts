import { describe, expect, it } from "vitest";
import { reemplazarPrestamo } from "./refrescarCobranza";
import type { CuotaCobrador } from "@/pages/cobrador-view/types";

const c = (cuotaId: string, prestamoId: string, fechaVencimiento: string, numCuota: number, saldoTotal = 100) =>
  ({ cuotaId, prestamoId, fechaVencimiento, numCuota, saldoTotal }) as CuotaCobrador;

describe("reemplazarPrestamo", () => {
  const lista = [c("a1", "A", "2026-01-01", 1), c("b1", "B", "2026-01-02", 1), c("a2", "A", "2026-01-08", 2)];

  it("cambia solo las cuotas del préstamo y conserva el orden", () => {
    const r = reemplazarPrestamo(lista, "A", [c("a1", "A", "2026-01-01", 1, 0), c("a2", "A", "2026-01-08", 2, 40)]);
    expect(r.map((x) => [x.cuotaId, x.saldoTotal])).toEqual([["a1", 0], ["b1", 100], ["a2", 40]]);
  });

  it("quita el préstamo cuando ya no tiene nada en el periodo", () => {
    expect(reemplazarPrestamo(lista, "A", []).map((x) => x.cuotaId)).toEqual(["b1"]);
  });
});
