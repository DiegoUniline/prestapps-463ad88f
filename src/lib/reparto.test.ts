import { describe, expect, it } from "vitest";
import { repartir, repartirPromesa, sumar } from "./reparto";
import { agrupar, grupoDe, montoSugerido, proyectar, type Parada } from "./ruta";
import { lineasTicket, textoTicket } from "./ticket";

const c = [{ id: "a", debe: 700, saldo: 2800, atraso: 15 }, { id: "b", debe: 650, saldo: 5200, atraso: 8 }, { id: "c", debe: 500, saldo: 4000, atraso: 1 }];
const HOY = "2026-12-26";
const p = (x: Partial<Parada>) => ({ id: "a", clienteId: "k", cliente: "Ana", folio: "P", debe: 0, saldo: 1000, cuotaMonto: 200, atraso: 0, vencidas: 0, mora: 0, cobradoHoy: 0, promesa: null, visita: null, lat: null, lng: null, vence: null, ...x }) as Parada;

describe("reparto", () => {
  it("cubre primero lo más atrasado", () => {
    expect(repartir(1500, "atraso", c)).toEqual({ abonos: { a: 700, b: 650, c: 150 }, sobra: 0 });
  });
  it("adelanta lo que sobra al crédito elegido y luego a los demás", () => {
    expect(repartir(2000, "atraso", c, "c").abonos).toEqual({ a: 700, b: 650, c: 650 });
    expect(repartir(6000, "atraso", c, "a").abonos).toEqual({ a: 2800, b: 2700, c: 500 });
    expect(repartir(12500, "atraso", c).sobra).toBe(500);
  });
  it("deja al final lo que está en jurídico, aunque sea lo más atrasado", () => {
    const j = [{ ...c[0], juridico: true }, c[1], c[2]];
    expect(repartir(1200, "atraso", j).abonos).toEqual({ a: 50, b: 650, c: 500 });
  });
  it("reparte igual, en pesos cerrados y sin pasar del saldo", () => {
    expect(repartir(1000, "iguales", c).abonos).toEqual({ a: 334, b: 333, c: 333 });
    expect(repartir(100.01, "iguales", c).abonos).toEqual({ a: 33.34, b: 33.34, c: 33.33 });
    expect(repartir(10000, "iguales", c).abonos).toEqual({ a: 2800, b: 3600, c: 3600 });
    expect(repartir(100, "iguales", [{ id: "x", debe: 0, saldo: 10.5, atraso: 0 }, { id: "y", debe: 0, saldo: 89.5, atraso: 0 }])).toEqual({ abonos: { x: 10.5, y: 89.5 }, sobra: 0 });
  });
  it("siempre reparte exactamente lo recibido", () => {
    for (let i = 1; i < 400; i++) {
      const m = Math.round(i * 3137.7) / 100;
      for (const modo of ["atraso", "iguales"] as const) {
        const { abonos, sobra } = repartir(m, modo, c);
        expect(Math.round((sumar(abonos) + sobra) * 100)).toBe(Math.round(m * 100));
        expect(c.every((x) => abonos[x.id] >= 0 && abonos[x.id] <= x.saldo)).toBe(true);
      }
    }
  });
  it("una promesa parcial toca a todos los que deben", () => {
    expect(repartirPromesa(300, [...c, { id: "d", debe: 0, saldo: 900, atraso: 0 }])).toEqual({ a: 100, b: 100, c: 100 });
    expect(repartirPromesa(1850, c)).toEqual({ a: 700, b: 650, c: 500 });
  });
});

describe("créditos de un mismo cliente", () => {
  const a = p({ id: "a", debe: 300, atraso: 9, vencidas: 2, saldo: 900 }), b = p({ id: "b", debe: 200, atraso: 2, vencidas: 1, saldo: 600 });
  it("se juntan en una sola visita", () => {
    const [x, y] = agrupar([a, p({ id: "z", clienteId: "otro", debe: 50 }), b]);
    expect(x).toMatchObject({ debe: 500, saldo: 1500, atraso: 9, vencidas: 3 });
    expect(x.creditos).toHaveLength(2);
    expect(y.creditos).toBeUndefined();
    expect(montoSugerido(x, HOY)).toBe(500);
  });
  it("sale de pendientes cuando se le atendió o prometió por todo lo que debe", () => {
    const futura = { fecha: "2026-12-30", monto: 100 };
    expect(grupoDe(agrupar([a, b])[0], HOY)).toBe("pendiente");
    expect(grupoDe(agrupar([{ ...a, promesa: futura }, b])[0], HOY)).toBe("pendiente");
    expect(montoSugerido(agrupar([{ ...a, promesa: futura }, b])[0], HOY)).toBe(200);
    expect(grupoDe(agrupar([{ ...a, promesa: futura }, { ...b, promesa: futura }])[0], HOY)).toBe("promesa");
    expect(grupoDe(agrupar([{ ...a, cobradoHoy: 300 }, b])[0], HOY)).toBe("listo");
  });
  it("un cobro sin subir baja cada crédito en lo suyo", () => {
    const m = { tipo: "pago" as const, prestamoId: "a", hechaEn: "2026-12-26T18:00:00Z", args: { p_monto: 400, p_partes: [{ p_prestamo_id: "a", p_monto: 300 }, { p_prestamo_id: "b", p_monto: 100 }] } };
    expect(proyectar(a, [m], HOY)).toMatchObject({ debe: 0, saldo: 600, cobradoHoy: 300 });
    expect(proyectar(b, [m], HOY)).toMatchObject({ debe: 100, saldo: 500, cobradoHoy: 100 });
    expect(proyectar(p({ id: "z" }), [m], HOY).cobradoHoy).toBe(0);
  });
  it("el comprobante detalla cada crédito", () => {
    const t = textoTicket(lineasTicket({ id: "abcdef12", cliente: "Ana", monto: 400, metodo: "Efectivo", hora: "2026-12-26T18:00:00Z", saldo: 1100,
      partes: [{ folio: "P-1", cuota: 5, cuotas: 8, monto: 300, saldo: 600 }, { folio: "P-2", monto: 100, saldo: 500 }] }, { empresa: { nombre: "X" } }));
    expect(t).toContain("P-1, cuota 5 de 8: $300.00");
    expect(t).toContain("P-2: $100.00");
    expect(t).toContain("Saldo de estos créditos: $1,100.00");
  });
});
