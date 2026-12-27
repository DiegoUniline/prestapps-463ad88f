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
