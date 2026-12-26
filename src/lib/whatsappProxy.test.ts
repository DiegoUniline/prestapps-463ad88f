import { describe, expect, it } from "vitest";
import { clasificar, clasificarRed } from "../../supabase/functions/_shared/whatsapp-proxy";

describe("respuestas del WhatsApp por QR", () => {
  it("un 200 con la conexión cerrada no es un envío", () => {
    expect(clasificar(200, { ok: false, error: "CONNECTION_CLOSED", needsReconnect: true })).toBe("desconectado");
  });
  it("un envío normal", () => {
    expect(clasificar(201, { key: { id: "3EB0" }, status: "PENDING" })).toBeNull();
    expect(clasificar(200, {})).toBeNull();
  });
  it("el socket a medio reiniciar cuenta como desconexión", () => {
    expect(clasificar(400, { response: { message: ["TypeError: Cannot read properties of undefined (reading 'id')"] } })).toBe("desconectado");
    expect(clasificar(500, { response: { message: "Cannot read properties of undefined (reading 'onWhatsApp')" } })).toBe("desconectado");
    expect(clasificar(500, { response: { message: "Connection Closed" } })).toBe("desconectado");
  });
  it("token, número sin WhatsApp, límite y fallas pasajeras", () => {
    expect(clasificar(401, { error: "Invalid or inactive API token" })).toBe("token");
    expect(clasificar(400, { response: { message: [{ jid: "52@s.whatsapp.net", exists: false }] } })).toBe("permanente");
    expect(clasificar(429, {})).toBe("limite");
    expect(clasificar(503, "")).toBe("transitorio");
    expect(clasificar(400, { error: "Unknown action" })).toBe("permanente");
    expect(clasificarRed("Rate limit exceeded for trace 01a. Retry after 527ms.")).toBe("limite");
    expect(clasificarRed("dns error")).toBe("transitorio");
  });
});
