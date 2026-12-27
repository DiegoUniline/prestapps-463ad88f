import { describe, expect, it } from "vitest";
import { buscaAtajo, cuandoLista, diaMsj, pasaChat, pegado, telefonoBonito, trozos, ventanaAbierta, type Conversacion, type Mensaje } from "./mensajes";

const m = (x: Partial<Mensaje>) => ({ direccion: "saliente", origen: "persona", enviado_por: "u", created_at: "2026-12-27T18:00:00Z", ...x }) as Mensaje;
const c = (x: Partial<Conversacion>) => ({ no_leidos: 0, espera_persona: false, asignado_a: null, atiende: "ia", ...x }) as Conversacion;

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
    expect(pasaChat(c({ asignado_a: "yo" }), "mias", "yo", true)).toBe(true);
    expect(pasaChat(c({}), "ia", "yo", false)).toBe(false);
    const l = [{ id: "1", atajo: "cuenta", texto: "x" }, { id: "2", atajo: "hola", texto: "y" }];
    expect(buscaAtajo("/cu", l)?.map((r) => r.id)).toEqual(["1"]);
    expect(buscaAtajo("hola /cu", l)).toBeNull();
    expect(telefonoBonito("525551112222")).toBe("+52 55 5111 2222");
  });
});
