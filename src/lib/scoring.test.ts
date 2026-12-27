import { describe, expect, it } from "vitest";
import { tasaSemanal, type RiesgoCliente } from "./riesgo";
import { comoSubir, filasPuntos, nivelDe, razones, veredicto, type ClienteScore, type DetalleScore, type EstadoCuota } from "./scoring";

const armar = (c: Partial<ClienteScore> = {}, r: Partial<RiesgoCliente> = {}, d: Partial<DetalleScore> = {}): DetalleScore => {
  const h = { n: 36, a: 33, nr: 6, ar: 6, cumplido: 36, malos: 0, largo: 12, montoLargo: 4000, ...r };
  return {
    cliente: { cliente_id: "1", id_cliente: "CLI-1", nombre_completo: "Ana", score: 80, nivel: "Bueno", recomendacion: "", icono: "prestar", totalPrestamos: 3, prestamosLiquidados: 3, cuotasATiempo: 33, cuotasTotales: 36, cuotasPagadasTarde: 3, cuotasVencidas: 0, saldoActual: 0, diasAtrasoPromedio: 0, maxDiasAtraso: 0, montoHistorico: 12000, diasGracia: 0, ...c },
    telefono: null, promedio: 0, partes: { pago: 45, puntual: 13.75, terminados: 15, cantidad: 3, monto: 2, vencidas: 0, atraso: 0, promedio: 0 }, abiertos: 0, futuras: 0, escenarios: { alCorriente: null, seis: 81, terminar: null },
    creditos: [], cuotas: [], promesasRotas: 0, faltan: [], ...d,
    riesgo: { ...h, tasa: tasaSemanal(h.n, h.a, h.nr, h.ar), creditos: 3, terminados: 3, abiertos: 0, vencido: 0, atraso: 0, pagoMax: 450, carga: 0, libre: null, ultimo: { monto: 4000, semanas: 12, interes: 0.2 }, ...r, empresa: { creditos: 100, malos: 20, esperados: 20, factor: 1, perdida: 0.2, primero: 3000, limite: 0.25 } },
  };
};

describe("scoring", () => {
  it("buen pagador: sí, con monto y plazo", () => {
    const v = veredicto(armar());
    expect(v).toMatchObject({ respuesta: "si", semanas: 12 });
    expect(v.monto).toBeGreaterThan(4000);
  });
  it("mismo plazo si ya lo terminó bien", () => {
    const v = veredicto(armar({}, { n: 12, a: 12, cumplido: 52, largo: 52, montoLargo: 20000, pagoMax: 520, ultimo: { monto: 20000, semanas: 52.1, interes: 0.36 }, tasa: tasaSemanal(12, 12, 6, 6) * 0.55 }));
    expect(v).toMatchObject({ respuesta: "si", semanas: 52 });
    expect(v.detalle).toContain("Ya terminó bien un crédito de 52 semanas");
  });
  it("lo vencido manda sobre cualquier calificación", () => expect(veredicto(armar({ score: 90 }, { vencido: 500, atraso: 9 }))).toMatchObject({ respuesta: "no", monto: null }));
  it("se queda con la lectura más estricta", () => {
    expect(veredicto(armar({ score: 20 })).respuesta).toBe("no");
    expect(veredicto(armar({ score: 40 })).titulo).toContain("aval");
    expect(veredicto(armar({ score: 60 })).respuesta).toBe("condicion");
    expect(veredicto(armar({ score: 72 }, { a: 8, ar: 0 }))).toMatchObject({ respuesta: "condicion", titulo: "Sí, pero a menos plazo" });
  });
  it("nuevo sin historia: empieza con lo usual; con su primer crédito en curso: espera", () => {
    const nada = { n: 0, a: 0, nr: 0, ar: 0, terminados: 0, pagoMax: null };
    expect(veredicto(armar({ score: -1, nivel: "Nuevo" }, { ...nada, creditos: 0, ultimo: null }))).toMatchObject({ respuesta: "condicion", monto: 3000 });
    expect(veredicto(armar({ score: -1, nivel: "Nuevo" }, { ...nada, creditos: 1, abiertos: 1, carga: 200 })).titulo).toContain("termine");
  });
  it("cada razón queda de un solo lado", () => {
    const { favor, contra } = razones(armar({ cuotasVencidas: 2 }, { vencido: 500, atraso: 40, ar: 1 }, { promesasRotas: 1, cuotas: (["a_tiempo", ...Array(5).fill("tarde")] as EstadoCuota[]).map((estado, i) => ({ folio: "P", cuota: i, vence: `2026-01-0${i + 1}`, pagada: null, dias: 0, estado })), faltan: ["un aval", "cuánto gana"] }));
    expect(contra.map((x) => x.texto).join("|")).toMatch(/2 cuotas vencidas.*últimas 6.*1 promesa.*un aval y cuánto gana/);
    expect(favor.some((x) => x.texto.includes("al corriente"))).toBe(false);
  });
  it("las filas suman la calificación", () => {
    const f = filasPuntos(armar());
    expect(f).toHaveLength(8);
    expect(Math.abs(f.reduce((s, x) => s + x.puntos, 0) - 78.75)).toBeLessThan(0.11);
    expect(filasPuntos(armar({}, {}, { partes: null }))).toEqual([]);
  });
  it("solo sugiere lo que sube la calificación", () => {
    expect(comoSubir(armar({ score: 80 }, {}, { escenarios: { alCorriente: null, seis: 80, terminar: null } }))).toEqual([]);
    expect(comoSubir(armar({ score: 20 }, { vencido: 100 }, { abiertos: 1, escenarios: { alCorriente: 60, seis: 65, terminar: 75 } })).map((x) => x.puntos)).toEqual([60, 65, 75]);
  });
  it("niveles", () => expect([-1, 0, 29, 30, 50, 70, 85, 100].map(nivelDe)).toEqual(["Nuevo", "Crítico", "Crítico", "Riesgoso", "Regular", "Bueno", "Excelente", "Excelente"]));
});
