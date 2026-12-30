export interface RegistroWa {
  id: string; telefono: string; tipo: string; mensaje: string | null; status: string; error_detalle: string | null; created_at: string | null; reenviado_at: string | null;
}

/** Por qué no salió, en palabras. */
export function motivoFallo(detalle: string | null): string {
  const d = detalle ?? "";
  if (d.includes('"exists":false') || d.includes("no tiene WhatsApp")) return "Ese número no tiene WhatsApp";
  if (/undefined \(reading|connection[_ ](closed|lost)|desconectado/i.test(d)) return "WhatsApp estaba desconectado";
  if (!d || d.trim().startsWith("{")) return "WhatsApp no aceptó el mensaje";
  return d.slice(0, 120);
}

/** Para reenviar varios de un jalón: solo lo que puede salir esta vez. */
export const sePuedeReenviar = (l: RegistroWa) =>
  l.status === "error" && !l.reenviado_at && l.tipo !== "prueba" && motivoFallo(l.error_detalle) !== "Ese número no tiene WhatsApp"
  && !(l.tipo.startsWith("aviso") && Date.now() - Date.parse(l.created_at ?? "") > 20 * 3_600_000);
