// Interpreta las respuestas del WhatsApp por QR. El proveedor contesta 200 aunque WhatsApp esté
// desconectado, así que el código HTTP no basta para dar un mensaje por enviado.

export type Fallo = "desconectado" | "token" | "limite" | "transitorio" | "permanente";

export const MENSAJE_FALLO: Partial<Record<Fallo, string>> = {
  desconectado: "WhatsApp está desconectado. Vuelve a vincular el número.",
  token: "La cuenta de WhatsApp está inactiva o su token no es válido.",
};

export const SIN_WHATSAPP = "Ese número no tiene WhatsApp.";
/** Evolution usó la conexión cuando ya no existía o aún no estaba lista («waUploadToServer» es al subir una imagen). */
const SIN_SOCKET = /undefined \(reading '(id|onwhatsapp|user|wauploadtoserver|sendmessage|relaymessage|ws|authstate)'\)|connection[_ ](closed|lost)|stream errored/;

/** null = enviado. */
export function clasificar(status: number, data: unknown): Fallo | null {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (status >= 200 && status < 300 && d.ok !== false && !d.error) return null;
  const t = JSON.stringify(data ?? "").toLowerCase();
  // Un número sin WhatsApp no se arregla reintentando, aunque llegue junto con otros errores.
  if (t.includes('"exists":false')) return "permanente";
  if (d.needsReconnect === true || SIN_SOCKET.test(t)) return "desconectado";
  if (status === 401 || t.includes("api token") || t.includes("x-api-token")) return "token";
  if (status === 429 || t.includes("rate limit")) return "limite";
  if (status >= 500 || t.includes("timeout") || t.includes("econn")) return "transitorio";
  return "permanente";
}

/** Errores de red, incluido el límite de llamadas entre Edge Functions. */
export const clasificarRed = (mensaje: string): Fallo =>
  /rate limit exceeded/i.test(mensaje) ? "limite" : "transitorio";
