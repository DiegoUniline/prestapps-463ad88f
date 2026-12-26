// Interpreta las respuestas del WhatsApp por QR. El proveedor contesta 200 aunque WhatsApp esté
// desconectado, así que el código HTTP no basta para dar un mensaje por enviado.

export type Fallo = "desconectado" | "token" | "limite" | "transitorio" | "permanente";

export const MENSAJE_FALLO: Partial<Record<Fallo, string>> = {
  desconectado: "WhatsApp está desconectado. Vuelve a vincular el número.",
  token: "La cuenta de WhatsApp está inactiva o su token no es válido.",
};

/** null = enviado. */
export function clasificar(status: number, data: unknown): Fallo | null {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (status >= 200 && status < 300 && d.ok !== false && !d.error) return null;
  const t = JSON.stringify(data ?? "").toLowerCase();
  // Un número sin WhatsApp no se arregla reintentando, aunque llegue junto con otros errores.
  if (t.includes('"exists":false')) return "permanente";
  // "reading 'id'" / "onWhatsApp": Evolution intentó usar un socket que aún no estaba listo.
  if (d.needsReconnect === true || t.includes("connection_closed") || t.includes("connection closed")
    || t.includes("reading 'id'") || t.includes("reading 'onwhatsapp'") || t.includes("reading 'user'")) return "desconectado";
  if (status === 401 || t.includes("api token") || t.includes("x-api-token")) return "token";
  if (status === 429 || t.includes("rate limit")) return "limite";
  if (status >= 500 || t.includes("timeout") || t.includes("econn")) return "transitorio";
  return "permanente";
}

/** Errores de red, incluido el límite de llamadas entre Edge Functions. */
export const clasificarRed = (mensaje: string): Fallo =>
  /rate limit exceeded/i.test(mensaje) ? "limite" : "transitorio";
