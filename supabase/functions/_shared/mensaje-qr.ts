// Lee los avisos de Evolution (WhatsApp por QR). Puro: sin red ni base.
import type { MensajeLeido } from "./mensaje-wa.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? v as Obj : {});
const txt = (v: unknown) => (typeof v === "string" ? v : "");

export interface LlaveQr { id?: string; remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean }
export interface MensajeQr { key?: LlaveQr; pushName?: string | null; message?: Obj | null; messageType?: string; messageTimestamp?: number | string; contextInfo?: Obj | null }

/** Teléfono del otro lado. null = grupo, estado, canal o contacto que WhatsApp oculta. */
export function telefonoQr(k: LlaveQr | undefined): string | null {
  for (const j of [k?.remoteJid, k?.remoteJidAlt]) {
    const m = /^(\d{7,15})(?::\d+)?@s\.whatsapp\.net$/.exec(j ?? "");
    if (m) return m[1];
  }
  return null;
}

/** Los mensajes temporales, de ver una vez y las correcciones vienen envueltos. */
function abrir(m: Obj): Obj {
  let x = m;
  for (let i = 0; i < 5; i++) {
    const k = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage", "editedMessage", "deviceSentMessage"].find((c) => obj(x[c]).message);
    if (!k) break;
    x = obj(obj(x[k]).message);
  }
  return x;
}

export function reaccionQr(m: MensajeQr): { externo: string; emoji: string } | null {
  const r = obj(abrir(obj(m.message)).reactionMessage), id = txt(obj(r.key).id);
  return id ? { externo: id, emoji: txt(r.text) } : null;
}

const MEDIOS = { imageMessage: "imagen", videoMessage: "video", ptvMessage: "video", audioMessage: "audio", documentMessage: "documento", stickerMessage: "sticker" } as const;
// Avisos internos de WhatsApp: no son un mensaje.
const IGNORAR = ["protocolMessage", "reactionMessage", "encReactionMessage", "senderKeyDistributionMessage", "pollUpdateMessage", "keepInChatMessage", "pinInChatMessage", "messageHistoryBundle", "placeholderMessage"];

export function leerMensajeQr(m: MensajeQr): MensajeLeido | null {
  const c = abrir(obj(m.message));
  for (const [k, tipo] of Object.entries(MEDIOS)) {
    if (!c[k]) continue;
    const a = obj(c[k]), nombre = txt(a.fileName) || undefined;
    return { tipo, texto: txt(a.caption) || nombre || "", archivo: m.key?.id ? { id: m.key.id, mime: txt(a.mimetype) || undefined, nombre } : null };
  }
  const u = obj(c.locationMessage ?? c.liveLocationMessage);
  if (u.degreesLatitude !== undefined) {
    return { tipo: "ubicacion", texto: [txt(u.name), txt(u.address), `https://www.google.com/maps?q=${u.degreesLatitude},${u.degreesLongitude}`].filter(Boolean).join("\n"), archivo: null };
  }
  const contactos = c.contactMessage ? [c.contactMessage] : obj(c.contactsArrayMessage).contacts as unknown[] | undefined;
  if (Array.isArray(contactos)) {
    return { tipo: "texto", texto: contactos.map((x) => `Contacto: ${txt(obj(x).displayName)} ${/waid=(\d+)/.exec(txt(obj(x).vcard))?.[1] ?? ""}`.trim()).join("\n"), archivo: null };
  }
  const texto = txt(c.conversation) || txt(obj(c.extendedTextMessage).text) || txt(obj(c.buttonsResponseMessage).selectedDisplayText)
    || txt(obj(c.templateButtonReplyMessage).selectedDisplayText) || txt(obj(c.listResponseMessage).title);
  if (texto) return { tipo: "texto", texto, archivo: null };
  const reales = Object.keys(c).filter((k) => c[k] && k !== "messageContextInfo" && !IGNORAR.includes(k));
  return reales.length ? { tipo: "texto", texto: "[Mensaje que solo se puede ver en el celular]", archivo: null } : null;
}

/** Id del mensaje que se está contestando. */
export function citaQr(m: MensajeQr): string | undefined {
  const directa = txt(obj(m.contextInfo).stanzaId);
  if (directa) return directa;
  for (const v of Object.values(abrir(obj(m.message)))) { const id = txt(obj(obj(v).contextInfo).stanzaId); if (id) return id; }
}

/** MESSAGES_EDITED: el cliente corrigió (texto) o borró (null) un mensaje. */
export function correccionQr(d: unknown): { externo: string; texto: string | null } | null {
  const p = obj(d), id = txt(obj(p.key).id);
  if (!id) return null;
  if (p.type === "REVOKE" || p.type === 0) return { externo: id, texto: null };
  const l = p.editedMessage ? leerMensajeQr({ message: obj(p.editedMessage) }) : null;
  return l?.texto ? { externo: id, texto: l.texto } : null;
}

export const ESTADO_QR: Record<string, string> = { SERVER_ACK: "enviado", DELIVERY_ACK: "entregado", READ: "leido", PLAYED: "leido", ERROR: "fallido" };

export function fechaQr(t: unknown): string | undefined {
  const n = Number(t);
  return n > 1_000_000_000 ? new Date(n * 1000).toISOString() : undefined;
}
