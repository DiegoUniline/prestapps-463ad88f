// Lee un mensaje como lo manda WhatsApp (Meta). Puro: sin red ni base.
type Archivo = { id?: string; mime_type?: string; caption?: string; filename?: string };
export interface MensajeMeta {
  id?: string;
  from?: string;
  to?: string;
  type?: string;
  text?: { body?: string };
  image?: Archivo; audio?: Archivo; video?: Archivo; document?: Archivo; sticker?: Archivo;
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  /** Mensaje que está contestando. */
  context?: { id?: string };
  reaction?: { message_id?: string; emoji?: string };
  revoke?: { original_message_id?: string };
  edit?: { original_message_id?: string; message?: MensajeMeta };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[] }[];
}
export interface MensajeLeido {
  tipo: string;
  texto: string;
  archivo: { id: string; mime?: string; nombre?: string } | null;
}

const TIPOS = { image: "imagen", audio: "audio", video: "video", document: "documento", sticker: "sticker" } as const;
// Ediciones, reacciones y avisos internos: no son un mensaje nuevo.
const IGNORAR = ["edit", "edited", "revoke", "revoked", "reaction", "system", "ephemeral", "protocol"];

/** Reacciones, borrados y correcciones: cambian un mensaje que ya existe. texto null = lo borró. */
export function leerCambio(m: MensajeMeta): { externo: string; emoji: string } | { externo: string; texto: string | null } | null {
  if (m.type === "reaction" && m.reaction?.message_id) return { externo: m.reaction.message_id, emoji: m.reaction.emoji ?? "" };
  if (m.type === "revoke" && m.revoke?.original_message_id) return { externo: m.revoke.original_message_id, texto: null };
  if (m.type === "edit" && m.edit?.original_message_id) {
    const n = m.edit.message;
    const texto = n?.text?.body ?? n?.image?.caption ?? n?.video?.caption ?? n?.document?.caption;
    return texto ? { externo: m.edit.original_message_id, texto } : null;
  }
  return null;
}

export function leerMensaje(m: MensajeMeta): MensajeLeido | null {
  const t = m.type ?? "text";
  if (IGNORAR.includes(t)) return null;
  if (t in TIPOS) {
    const k = t as keyof typeof TIPOS, a = m[k] ?? {};
    return { tipo: TIPOS[k], texto: a.caption ?? a.filename ?? "", archivo: a.id ? { id: a.id, mime: a.mime_type, nombre: a.filename } : null };
  }
  if (t === "location") {
    const l = m.location ?? {};
    return { tipo: "ubicacion", texto: [l.name, l.address, `https://www.google.com/maps?q=${l.latitude},${l.longitude}`].filter(Boolean).join("\n"), archivo: null };
  }
  if (t === "contacts") {
    return { tipo: "texto", texto: (m.contacts ?? []).map((c) => `Contacto: ${c.name?.formatted_name ?? ""} ${c.phones?.[0]?.phone ?? ""}`.trim()).join("\n"), archivo: null };
  }
  const texto = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  return { tipo: "texto", texto: texto || "[Mensaje que solo se puede ver en el celular]", archivo: null };
}
