// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { responder, type Turno } from "../../functions/_shared/asistente";
import { pedirGemini } from "../../functions/_shared/gemini";

const t: Turno = {
  perfil: { empresa: "Demo", asistente: "Sofía", tono: "amable", informacion: "", modelo: "modelo-x" }, empresa_id: "e", telefono: "525500000000", tipo: "cliente", nombre: "Ana",
  historial: [{ de: "contacto", tipo: "texto", texto: "¿Cuánto debo?", hora: "10:00" }],
};
const uso = { promptTokenCount: 100, cachedContentTokenCount: 40, candidatesTokenCount: 10, thoughtsTokenCount: 5 };
const llama = (name: string, args = {}) => ({ candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ functionCall: { id: "f1", name, args }, thoughtSignature: "firma" }] } }], usageMetadata: uso });
const dice = (text: string, finishReason = "STOP") => ({ candidates: [{ finishReason, content: { parts: [{ text: "pienso", thought: true }, { text }] } }], usageMetadata: uso });

function montar(...respuestas: ([number, unknown])[]) {
  const pedidos: { url: string; h: Record<string, string>; b: { contents: { role: string; parts: Record<string, unknown>[] }[]; toolConfig: { functionCallingConfig: { mode: string } } } }[] = [];
  const hacer = (async (url: string, o: RequestInit) => {
    pedidos.push({ url, h: o.headers as Record<string, string>, b: JSON.parse(o.body as string) });
    const [status, datos] = respuestas.length > 1 ? respuestas.shift()! : respuestas[0];
    return new Response(JSON.stringify(datos), { status });
  }) as unknown as typeof fetch;
  const rpc = vi.fn(async () => ({ data: { creditos: [{ debe: 500 }] }, error: null }));
  return { pedidos, rpc, ir: (x = t) => responder({ rpc } as never, x, (m, p) => pedirGemini(m, p, hacer, "llave", 0)) };
}

describe("asistente", () => {
  it("consulta, devuelve la firma intacta y contesta", async () => {
    const m = montar([200, llama("consultar_creditos", { nombre_completo: "" })], [200, dice("Debes **$500.00**")]);
    expect(await m.ir()).toEqual({ ok: true, texto: "Debes *$500.00*", pase: null, uso: [120, 80, 30] });
    expect(m.rpc).toHaveBeenCalledWith("wa_ia_cliente", { p_empresa: "e", p_telefono: "525500000000", p_nombre: null });
    const c = m.pedidos[1].b.contents;
    expect(c[1].parts[0].thoughtSignature).toBe("firma");
    expect(c[2].parts[0]).toEqual({ functionResponse: { name: "consultar_creditos", id: "f1", response: { resultado: { creditos: [{ debe: 500 }] } } } });
    expect(m.pedidos[0].url).not.toContain("llave");
    expect(m.pedidos[0].h["x-goog-api-key"]).toBe("llave");
  });
  it("un desconocido no puede consultar créditos aunque el modelo lo pida", async () => {
    const m = montar([200, llama("consultar_creditos")], [200, llama("resumen_del_dia")], [200, dice("Te paso con alguien")]);
    expect((await m.ir({ ...t, tipo: "desconocido" })).ok).toBe(true);
    expect(m.rpc).not.toHaveBeenCalled();
  });
  it("conserva el pase a persona aunque falle después", async () => {
    const r = await montar([200, llama("pasar_a_persona", { motivo: "Quiere descuento", respuesta_sugerida: "Hola" })], [400, {}]).ir();
    expect(r).toMatchObject({ ok: false, pase: { motivo: "Quiere descuento", sugerencia: "Hola" }, uso: [60, 40, 15] });
  });
  it("reintenta si está saturado y no insiste si la llave falla", async () => {
    const a = montar([503, {}], [429, {}], [200, dice("Hola")]);
    expect((await a.ir()).texto).toBe("Hola");
    const b = montar([403, {}]);
    expect((await b.ir()).ok).toBe(false);
    expect(b.pedidos).toHaveLength(1);
  });
  it("no manda textos cortados ni consulta sin fin", async () => {
    expect((await montar([200, dice("Debes $5", "MAX_TOKENS")]).ir()).ok).toBe(false);
    const m = montar([200, llama("consultar_creditos")]);
    expect((await m.ir()).ok).toBe(false);
    expect(m.pedidos.map((p) => p.b.toolConfig.functionCallingConfig.mode)).toEqual(["AUTO", "AUTO", "AUTO", "AUTO", "NONE"]);
  });
});
