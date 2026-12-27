import { describe, expect, it } from "vitest";
import { clientesDeHoy, cobroPorDia, resumenDe, textoAviso, type ParadaHoy } from "./supervision";

describe("textoAviso", () => {
  it("concuerda en número", () => {
    expect(textoAviso({ tipo: "lejos", n: 1 }).titulo).toBe("1 registro a más de 300 m del domicilio");
    expect(textoAviso({ tipo: "lejos", n: 3 }).titulo).toBe("3 registros a más de 300 m del domicilio");
  });
  it("explica cada tipo", () => {
    for (const tipo of ["lejos", "juntos", "anulados", "rechazado"] as const) expect(textoAviso({ tipo, n: 5 }).ayuda).toBeTruthy();
  });
});

const parada = (x: Partial<ParadaHoy>): ParadaHoy => ({ id: "p1", clienteId: "c1", cliente: "Ana", telefono: null, direccion: null, ruta: null, cobradorId: "u1", lat: null, lng: null, aprox: false,
  debe: 0, vencidas: 0, atraso: 0, saldo: 0, promesa: null, visita: null, cobradoHoy: 0, recuperado: 0, ...x });

describe("tablero del día", () => {
  const clientes = clientesDeHoy([
    parada({ debe: 100, atraso: 3 }), parada({ id: "p2", debe: 50, cobradoHoy: 200, recuperado: 80 }),
    parada({ id: "p3", clienteId: "c2", debe: 300, visita: { resultado: "sin_dinero", hora: "" } }),
    parada({ id: "p4", clienteId: "c3", debe: 10.1 }), parada({ id: "p5", clienteId: null, debe: 0.2 }),
  ]);
  it("cuenta clientes, no créditos", () => {
    expect(clientes.map((c) => c.estado)).toEqual(["pago", "sinPago", "falta", "falta"]);
    expect(clientes[0]).toMatchObject({ creditos: 2, debe: 150, atraso: 3 });
  });
  it("resume avance y efectividad", () => {
    expect(resumenDe(clientes)).toMatchObject({ total: 4, atendidos: 2, operatividad: 0.5, efectividad: 0.5, recuperado: 80 });
    expect(resumenDe([])).toMatchObject({ operatividad: 0, efectividad: 0 });
  });
  it("rellena los días sin cobro", () => {
    const d = cobroPorDia([{ dia: "2026-03-01", quien: "a", monto: 5 }, { dia: "2026-03-01", quien: "b", monto: 7 }], "2026-03-02", "a");
    expect(d).toHaveLength(14);
    expect(d.slice(-2)).toEqual([{ dia: "2026-03-01", monto: 5 }, { dia: "2026-03-02", monto: 0 }]);
  });
});
