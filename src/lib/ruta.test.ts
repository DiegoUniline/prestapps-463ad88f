import { describe, expect, it } from "vitest";
import { esBuenaHora, grupoDe, montoSugerido, ordenar, teclear, textoHora, type Parada } from "./ruta";

const p = (x: Partial<Parada>) => ({ id: "x", debe: 0, saldo: 1000, cuotaMonto: 200, atraso: 0, cobradoHoy: 0, promesa: null, visita: null, lat: null, lng: null, ...x }) as Parada;
const HOY = "2026-12-26";

describe("ruta del día", () => {
  it("separa pendientes, promesas y listos", () => {
    expect(grupoDe(p({ debe: 200 }), HOY)).toBe("pendiente");
    expect(grupoDe(p({}), HOY)).toBeNull();
    expect(grupoDe(p({ debe: 200, promesa: { fecha: "2026-12-28", monto: 100 } }), HOY)).toBe("promesa");
    expect(grupoDe(p({ debe: 200, promesa: { fecha: HOY, monto: 100 } }), HOY)).toBe("pendiente");
    expect(grupoDe(p({ debe: 200, promesa: { fecha: "2026-12-20", monto: 100 } }), HOY)).toBe("pendiente");
    expect(grupoDe(p({ debe: 200, cobradoHoy: 50 }), HOY)).toBe("listo");
  });

  it("propone lo prometido, lo que debe o la cuota", () => {
    expect(montoSugerido(p({ debe: 500, promesa: { fecha: HOY, monto: 350 } }), HOY)).toBe(350);
    expect(montoSugerido(p({ debe: 500, promesa: { fecha: "2026-12-20", monto: 350 } }), HOY)).toBe(500);
    expect(montoSugerido(p({ debe: 500 }), HOY)).toBe(500);
    expect(montoSugerido(p({}), HOY)).toBe(200);
  });

  it("ordena por cercanía y deja al final a quien no tiene ubicación", () => {
    const l = [p({ id: "sin", atraso: 90 }), p({ id: "lejos", lat: 20, lng: -99 }), p({ id: "cerca", lat: 19.41, lng: -99 })];
    expect(ordenar(l, "cercania", { lat: 19.4, lng: -99 }).map((x) => x.id)).toEqual(["cerca", "lejos", "sin"]);
    expect(ordenar(l, "cercania", null)[0].id).toBe("sin");
  });

  it("teclea montos con dos decimales como máximo", () => {
    expect(["4", "8", ".", "5", "0", "9", "."].reduce(teclear, "")).toBe("48.50");
    expect(teclear("", ".")).toBe("0.");
    expect(teclear("48", "⌫")).toBe("4");
  });

  it("dice la franja en que suele pagar", () => {
    expect(textoHora(11)).toBe("de 11 am a 1 pm");
    expect(textoHora(16)).toBe("de 4 a 6 pm");
    expect(textoHora(22)).toBe("de 10 pm a 12 am");
    expect([17, 18, 19, 20].map((h) => esBuenaHora(12, new Date(`2026-12-26T${h}:30:00Z`)))).toEqual([false, true, true, false]);
  });
});
