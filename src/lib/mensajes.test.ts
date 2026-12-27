import { describe, expect, it } from "vitest";
import { buscaAtajo, cuandoLista, cuandoSera, diaMsj, enVista, fragmento, opcionesPosponer, pegado, sinLeer, telefonoBonito, textoCredito, textoEspera, trozos, ventanaAbierta, type Conversacion, type Credito, type Mensaje } from "./mensajes";

const m = (x: Partial<Mensaje>) => ({ direccion: "saliente", origen: "persona", enviado_por: "u", created_at: "2026-12-27T18:00:00Z", ...x }) as Mensaje;
const c = (x: Partial<Conversacion>) => ({ no_leidos: 0, espera_persona: false, asignado_a: null, atiende: "ia", estado: "abierta", pospuesta_hasta: null, espera_desde: null, ultimo_mensaje_at: "2026-12-27T17:00:00Z", ...x }) as Conversacion;

describe("mensajes", () => {
  it("la ventana de WhatsApp cierra antes de las 24 horas", () => {
    const t = Date.parse("2026-12-27T18:00:00Z");
    expect(ventanaAbierta({ ultimo_entrante_at: "2026-12-26T18:15:00Z" }, t)).toBe(true);
    expect(ventanaAbierta({ ultimo_entrante_at: "2026-12-26T18:05:00Z" }, t)).toBe(false);
    expect(ventanaAbierta({ ultimo_entrante_at: null }, t)).toBe(false);
  });
  it("usa el día de México", () => {
    expect(diaMsj("2026-12-28T03:00:00Z", "2026-12-27")).toBe("Hoy");
    expect(diaMsj("2026-12-27T03:00:00Z", "2026-12-27")).toBe("Ayer");
    expect(cuandoLista("2026-12-20T18:00:00Z", "2026-12-27")).toBe("20/12/2026");
    expect(cuandoLista("2026-12-27T18:05:00Z", "2026-12-27")).toBe("12:05");
  });
  it("pinta negritas y enlaces sin romper montos ni palabras", () => {
    expect(trozos("Debes *$500.00* paga en https://finamec.com/r/abc.")).toEqual([
      { t: "texto", v: "Debes " }, { t: "negrita", v: "$500.00" }, { t: "texto", v: " paga en " }, { t: "enlace", v: "https://finamec.com/r/abc" }, { t: "texto", v: "." }]);
    expect(trozos("2*3*4 y a_b_c")).toEqual([{ t: "texto", v: "2*3*4 y a_b_c" }]);
  });
  it("junta mensajes seguidos de la misma persona", () => {
    expect(pegado(m({}), m({ created_at: "2026-12-27T18:03:00Z" }))).toBe(true);
    expect(pegado(m({}), m({ created_at: "2026-12-27T18:09:00Z" }))).toBe(false);
    expect(pegado(m({}), m({ origen: "ia", enviado_por: null }))).toBe(false);
    expect(pegado(undefined, m({}))).toBe(false);
  });
  it("filtra chats y respuestas rápidas", () => {
    const t = Date.parse("2026-12-27T18:00:00Z");
    expect(enVista(c({ asignado_a: "yo" }), "mias", "yo", true, t)).toBe(true);
    expect(enVista(c({}), "ia", "yo", false, t)).toBe(false);
    expect(enVista(c({}), "sin_asignar", "yo", true, t)).toBe(false);
    expect(enVista(c({}), "sin_asignar", "yo", false, t)).toBe(true);
    const dormida = c({ pospuesta_hasta: "2026-12-27T20:00:00Z" });
    expect([enVista(dormida, "todas", "yo", true, t), enVista(dormida, "pospuestas", "yo", true, t), sinLeer(dormida, t)]).toEqual([false, true, false]);
    expect([enVista(dormida, "todas", "yo", true, t + 3 * 3_600_000), sinLeer(dormida, t + 3 * 3_600_000)]).toEqual([true, true]);
    const l = [{ id: "1", atajo: "cuenta", texto: "x" }, { id: "2", atajo: "hola", texto: "y" }];
    expect(buscaAtajo("/cu", l)?.map((r) => r.id)).toEqual(["1"]);
    expect(buscaAtajo("hola /cu", l)).toBeNull();
    expect(telefonoBonito("525551112222")).toBe("+52 55 5111 2222");
  });
  it("dice cuánto lleva esperando el cliente", () => {
    const t = Date.parse("2026-12-27T18:00:00Z"), x = (min: number, y = {}) => textoEspera(c({ atiende: "persona", espera_desde: new Date(t - min * 60_000).toISOString(), ...y }), true, t);
    expect([x(10), x(40), x(130), x(3000), x(40, { atiende: "ia" }), x(40, { estado: "cerrada" })]).toEqual([null, "Espera 40 min", "Espera 2 h", "Espera 2 d", null, null]);
  });
  it("pospone con la hora de México", () => {
    // Domingo 27 de diciembre, 23:30 en México (ya es lunes en UTC).
    const t = Date.parse("2026-12-28T05:30:00Z");
    expect(opcionesPosponer(t).map((o) => new Date(o.hasta).toISOString())).toEqual(["2026-12-28T08:30:00.000Z", "2026-12-28T15:00:00.000Z", "2026-12-28T15:00:00.000Z"]);
    expect(cuandoSera("2026-12-28T15:00:00Z", t)).toBe("mañana 09:00");
    expect(cuandoSera("2026-12-30T15:00:00Z", t)).toBe("el miércoles 09:00");
  });
  it("escribe los datos del crédito y recorta lo buscado", () => {
    const p = { folio: "PRE-1", saldo: 5000, pagadas: 3, cuotas: 10, vencido: 0, recargos: 0, proxima: { cuota: 4, fecha: "2027-01-03", monto: 500 } } as Credito;
    expect(textoCredito([p], "hoy")).toBe("Vas al corriente. Tu próximo pago es de *$500.00* el 03/01/2027.");
    expect(textoCredito([{ ...p, vencido: 700, recargos: 200 }, p], "hoy")).toBe("Hoy debes *$700.00* de tu crédito PRE-1, con $200.00 de recargos.\nVas al corriente con tu crédito PRE-1. Tu próximo pago es de *$500.00* el 03/01/2027.");
    expect(fragmento("Buenas tardes, le quería preguntar cuánto debo", "cuánto")).toBe("…uería preguntar cuánto debo");
  });
});
