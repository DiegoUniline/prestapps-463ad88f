// Una vuelta de generateContent de Gemini con herramientas. La llave vive en el secreto GEMINI_API_KEY.
declare const Deno: { env: { get(k: string): string | undefined } };

export interface Herramienta { name: string; description: string; parameters?: Record<string, unknown> }
export interface Contenido { role: string; parts: Record<string, unknown>[] }
export interface Pedido { sistema: string; contents: Contenido[]; herramientas: Herramienta[]; consultar: boolean }
export interface Vuelta {
  contenido: Contenido;
  llamadas: { id: string | null; name: string; args: Record<string, unknown> }[];
  texto: string;
  /** Tokens: entrada nueva, leídos de caché y salida (el razonamiento se cobra como salida). */
  uso: [number, number, number];
}

interface Respuesta {
  candidates?: { finishReason?: string; content?: { parts?: Record<string, unknown>[] } }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: Record<string, unknown>;
}

class Definitivo extends Error {}

/** Lo que el administrador puede arreglar, en palabras simples. */
export function motivoGemini(e: unknown): string | null {
  const m = e instanceof Error ? e.message : "";
  if (/respondió 429|\(402\)/.test(m)) return "Google no tiene saldo o cupo para tu clave de Gemini. Revisa la facturación del proyecto en Google AI Studio.";
  if (/\((401|403)\)|API key/i.test(m)) return "Google no acepta la clave de Gemini. Revisa GEMINI_API_KEY en Supabase.";
  if (/\(404\)/.test(m)) return "El modelo de Gemini no existe. Revísalo en Super Admin, Asistente IA.";
  if (/Falta el secreto/.test(m)) return "Falta guardar GEMINI_API_KEY en Supabase.";
  return null;
}
const entero = (v: unknown) => (typeof v === "number" && v > 0 ? Math.round(v) : 0);

export function leerVuelta(datos: unknown): Vuelta {
  const d = (datos ?? {}) as Respuesta;
  const c = d.candidates?.[0];
  const parts: Record<string, unknown>[] = Array.isArray(c?.content?.parts) ? c.content.parts : [];
  const llamadas: Vuelta["llamadas"] = [];
  let texto = "";
  for (const p of parts) {
    const f = p.functionCall as { id?: string; name?: string; args?: Record<string, unknown> } | undefined;
    if (f?.name) llamadas.push({ id: f.id ?? null, name: f.name, args: f.args ?? {} });
    else if (p.thought !== true && typeof p.text === "string") texto += p.text;
  }
  // Un texto cortado o bloqueado no se manda.
  if (!llamadas.length && (c?.finishReason !== "STOP" || !texto.trim())) throw new Error(`Gemini terminó por ${c?.finishReason ?? d.promptFeedback?.blockReason ?? "respuesta vacía"}`);
  const u = d.usageMetadata ?? {}, cache = entero(u.cachedContentTokenCount);
  return { contenido: { role: "model", parts }, llamadas, texto, uso: [Math.max(0, entero(u.promptTokenCount) - cache), cache, entero(u.candidatesTokenCount) + entero(u.thoughtsTokenCount)] };
}

export async function pedirGemini(modelo: string, p: Pedido, hacer: typeof fetch = fetch, llave = Deno.env.get("GEMINI_API_KEY"), pausa = 1500): Promise<Vuelta> {
  if (!llave) throw new Error("Falta el secreto GEMINI_API_KEY");
  if (!/^[A-Za-z0-9._-]{2,80}$/.test(modelo)) throw new Error("Modelo no válido");
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: p.sistema }] },
    contents: p.contents,
    tools: [{ functionDeclarations: p.herramientas }],
    toolConfig: { functionCallingConfig: { mode: p.consultar ? "AUTO" : "NONE" } },
    generationConfig: { thinkingConfig: { thinkingLevel: "low" }, maxOutputTokens: 4096, temperature: 0.4 },
  });
  for (let i = 0; ; i++) {
    try {
      const r = await hacer(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: "POST", headers: { "x-goog-api-key": llave, "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(30_000),
      });
      const datos = await r.json().catch(() => null);
      // Llave, crédito o pedido inválido: repetir no lo arregla.
      if ([400, 401, 402, 403, 404].includes(r.status)) throw new Definitivo(`Gemini rechazó el pedido (${r.status}): ${String(datos?.error?.message ?? "").slice(0, 200)}`);
      if (!r.ok) throw new Error(`Gemini respondió ${r.status}: ${String(datos?.error?.message ?? "").slice(0, 400)}`);
      return leerVuelta(datos);
    } catch (e) {
      if (e instanceof Definitivo || i === 2) throw e;
      await new Promise((x) => setTimeout(x, pausa * (i + 1)));
    }
  }
}
