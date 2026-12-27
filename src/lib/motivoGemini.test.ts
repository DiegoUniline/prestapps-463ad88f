import { expect, it } from "vitest";
import { motivoGemini } from "../../supabase/functions/_shared/gemini";

it("explica al dueño por qué Gemini no contestó", () => {
  expect(motivoGemini(new Error("Gemini respondió 429: quota"))).toContain("saldo o cupo");
  expect(motivoGemini(new Error("Gemini rechazó el pedido (403): denied"))).toContain("no acepta la clave");
  expect(motivoGemini(new Error("Gemini rechazó el pedido (400): API key not valid"))).toContain("no acepta la clave");
  expect(motivoGemini(new Error("Gemini rechazó el pedido (404): not found"))).toContain("modelo");
  expect(motivoGemini(new Error("Gemini respondió 503: overloaded"))).toBeNull();
});
