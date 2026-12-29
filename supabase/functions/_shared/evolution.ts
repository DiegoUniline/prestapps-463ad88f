// WhatsApp por QR: habla con el servidor Evolution. La llave vive solo en los secretos de Supabase.
import { clasificar, type Fallo } from "./whatsapp-proxy.ts";
import type { MensajeWa, ResultadoWa } from "./whatsapp-hades.ts";

const url = () => (Deno.env.get("EVOLUTION_API_URL") || "").replace(/\/+$/, "");
const llave = () => Deno.env.get("EVOLUTION_API_KEY") || "";
const secreto = () => Deno.env.get("EVOLUTION_WEBHOOK_SECRET") || "";
export const evolutionConfigurado = () => !!url() && !!llave() && secreto().length >= 32;

const PREFIJO = "finamec-";
/** Una instancia nueva por cada vez que se escanea: no arrastra sesiones dañadas. */
export const instanciaNueva = () => PREFIJO + crypto.randomUUID();
/** El servidor es compartido con otros sistemas: solo se toca lo que creó FINAMEC. */
export const esQr = (conexion: string) => /^finamec-[0-9a-f-]{36}$/.test(conexion);

export class EvolutionError extends Error {
  constructor(message: string, readonly status: number, readonly fallo: Fallo, readonly ambiguo = false) { super(message); }
}

const TEXTO: Record<Fallo, string> = {
  desconectado: "WhatsApp está desconectado. Se reconecta solo; si no vuelve, escanea el código otra vez.",
  token: "WhatsApp está desconectado: el servidor rechazó la llave.",
  limite: "WhatsApp está recibiendo demasiados mensajes. Se reintenta solo.",
  transitorio: "El servidor de WhatsApp no respondió.",
  permanente: "WhatsApp no aceptó el mensaje.",
};

export async function evo<T>(ruta: string, o: { metodo?: string; cuerpo?: unknown; espera?: number } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url() + ruta, {
      method: o.metodo ?? (o.cuerpo === undefined ? "GET" : "POST"),
      headers: { apikey: llave(), ...(o.cuerpo === undefined ? {} : { "Content-Type": "application/json" }) },
      body: o.cuerpo === undefined ? undefined : JSON.stringify(o.cuerpo),
      signal: AbortSignal.timeout(o.espera ?? 15_000),
    });
  } catch (e) {
    // No se sabe si alcanzó a hacerlo.
    throw new EvolutionError(TEXTO.transitorio, 0, "transitorio", e instanceof DOMException && e.name === "TimeoutError");
  }
  const datos = await res.json().catch(() => null);
  if (res.ok && datos !== null && (datos as { error?: unknown }).error !== true) return datos as T;
  const fallo: Fallo = res.status === 404 ? "desconectado" : clasificar(res.ok ? 502 : res.status, datos) ?? "transitorio";
  const sinWhatsApp = JSON.stringify(datos ?? "").includes('"exists":false');
  console.error("Evolution", ruta.split("/").slice(0, 3).join("/"), res.status, sinWhatsApp ? "sin WhatsApp" : fallo);
  throw new EvolutionError(sinWhatsApp ? "Ese número no tiene WhatsApp." : TEXTO[fallo], res.status, fallo, res.status === 524 || res.status === 504);
}

const cod = encodeURIComponent;
const jid = (tel: string) => `${tel}@s.whatsapp.net`;

// ── Conexión ───────────────────────────────────────
export const EVENTOS = ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "MESSAGES_EDITED", "MESSAGES_DELETE", "SEND_MESSAGE", "CONNECTION_UPDATE"];

/** Cada instancia firma con su propio secreto: conocer uno no sirve para hacerse pasar por otra. */
export async function secretoInstancia(instancia: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(instancia))), (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function secretoValido(instancia: string, recibido: string | null) {
  if (!secreto() || !recibido) return false;
  const bien = await secretoInstancia(instancia);
  let d = bien.length ^ recibido.length;
  for (let i = 0; i < bien.length; i++) d |= bien.charCodeAt(i) ^ (recibido.charCodeAt(i) || 0);
  return d === 0;
}

/** Con teléfono da un código para escribirlo en el celular; sin él, un QR. */
export const crearInstancia = async (instancia: string, telefono?: string) =>
  await evo("/instance/create", {
    espera: 30_000,
    cuerpo: {
      instanceName: instancia, integration: "WHATSAPP-BAILEYS", qrcode: true, ...(telefono ? { number: telefono } : {}),
      // Sin historial ni grupos y sin marcar «en línea»: gasta menos y el celular sigue sonando.
      rejectCall: false, groupsIgnore: true, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false,
      webhook: {
        enabled: true, url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/evolution-webhook`, byEvents: false, base64: false, events: EVENTOS,
        headers: { "x-finamec-secreto": await secretoInstancia(instancia), "Content-Type": "application/json" },
      },
    },
  });

export async function borrarInstancia(instancia: string) {
  if (!esQr(instancia)) return;
  await evo(`/instance/delete/${cod(instancia)}`, { metodo: "DELETE" }).catch((e) => { if (!(e instanceof EvolutionError && e.status === 404)) console.error("Borrar conexión:", e.message); });
}

/** null = la conexión ya no existe en el servidor. */
export async function estadoInstancia(instancia: string): Promise<string | null> {
  try {
    return (await evo<{ instance?: { state?: string } }>(`/instance/connectionState/${cod(instancia)}`, { espera: 10_000 })).instance?.state ?? null;
  } catch (e) {
    if (e instanceof EvolutionError && e.status === 404) return null;
    throw e;
  }
}
export interface Qr { base64?: string; code?: string; pairingCode?: string | null }
export const pedirQr = (instancia: string) => evo<Qr>(`/instance/connect/${cod(instancia)}`, { espera: 20_000 });
export const reiniciar = (instancia: string) => evo(`/instance/restart/${cod(instancia)}`, { cuerpo: {}, espera: 20_000 });

/** Teléfono que escaneó el código. */
export async function duenoInstancia(instancia: string): Promise<string | null> {
  const l = await evo<{ name?: string; ownerJid?: string | null }[]>(`/instance/fetchInstances?instanceName=${cod(instancia)}`);
  return l.find((x) => x.name === instancia)?.ownerJid?.split(/[:@]/)[0] ?? null;
}

// ── Mensajes ───────────────────────────────────────
export function cuerpoQr(m: MensajeWa): [string, Record<string, unknown>] {
  const base = { number: m.telefono, ...(m.respondeA ? { quoted: { key: { id: m.respondeA } } } : {}) };
  if (!m.mediaUrl) return ["sendText", { ...base, text: m.texto, linkPreview: false }];
  if (m.mediaTipo === "voz") return ["sendWhatsAppAudio", { ...base, audio: m.mediaUrl, encoding: true }];
  const tipo = ["image", "video", "audio"].includes(m.mediaTipo ?? "") ? m.mediaTipo : "document";
  return ["sendMedia", { ...base, mediatype: tipo, media: m.mediaUrl, ...(m.mediaMime ? { mimetype: m.mediaMime } : {}), ...(tipo === "document" ? { fileName: m.mediaNombre || "documento.pdf" } : {}), ...(m.texto && tipo !== "audio" ? { caption: m.texto } : {}) }];
}

/** Manda una vez. «dudoso»: no contestó a tiempo y pudo haber salido. */
export async function enviarPorQr(instancia: string, m: MensajeWa): Promise<ResultadoWa & { fallo?: Fallo; dudoso?: boolean }> {
  const [ruta, cuerpo] = cuerpoQr(m);
  try {
    // Sin conexión el servidor no contesta error: se queda esperando y podría mandarlo más tarde.
    if (await estadoInstancia(instancia) !== "open") return { success: false, error: TEXTO.desconectado, fallo: "desconectado", permanente: false };
    const r = await evo<{ key?: { id?: string } }>(`/message/${ruta}/${cod(instancia)}`, { cuerpo, espera: m.mediaUrl ? 50_000 : 30_000 });
    return { success: true, error: null, mensajeId: r.key?.id ?? null };
  } catch (e) {
    if (!(e instanceof EvolutionError)) throw e;
    return { success: false, error: e.message, fallo: e.fallo, permanente: e.fallo === "permanente", dudoso: e.ambiguo };
  }
}

export const reaccionarPorQr = (instancia: string, tel: string, id: string, mio: boolean, emoji: string) =>
  evo(`/message/sendReaction/${cod(instancia)}`, { cuerpo: { key: { id, remoteJid: jid(tel), fromMe: mio }, reaction: emoji } });

/** Palomitas azules y «escribiendo…». */
export async function leidoYEscribiendo(instancia: string, tel: string, id: string) {
  await evo(`/chat/markMessageAsRead/${cod(instancia)}`, { cuerpo: { readMessages: [{ id, fromMe: false, remoteJid: jid(tel) }] } }).catch(() => {});
  await evo(`/chat/sendPresence/${cod(instancia)}`, { cuerpo: { number: tel, presence: "composing", delay: 15_000 }, espera: 25_000 }).catch(() => {});
}

export async function medioQr(instancia: string, id: string): Promise<{ datos: Uint8Array; tipo: string }> {
  const r = await evo<{ base64?: string; mimetype?: string }>(`/chat/getBase64FromMediaMessage/${cod(instancia)}`, { cuerpo: { message: { key: { id } }, convertToMp4: false }, espera: 45_000 });
  if (!r.base64) throw new Error("WhatsApp no entregó el archivo");
  return { datos: Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0)), tipo: r.mimetype ?? "" };
}

/** Mensajes que guardó el servidor desde una fecha, del más viejo al más nuevo. */
export async function mensajesDesde(instancia: string, desde: string): Promise<unknown[]> {
  const todos: unknown[] = [];
  const hasta = new Date(Date.now() + 60_000).toISOString();
  for (let page = 1; page <= 10; page++) {
    const r = await evo<{ messages?: { pages?: number; records?: unknown[] } }>(`/chat/findMessages/${cod(instancia)}`, { cuerpo: { where: { messageTimestamp: { gte: desde, lte: hasta } }, page, offset: 100 }, espera: 20_000 });
    todos.push(...(r.messages?.records ?? []));
    if (page >= (r.messages?.pages ?? 1)) break;
  }
  return todos.reverse();
}
