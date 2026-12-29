// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const base = "../../supabase/functions/_shared/";
const q = await import(/* @vite-ignore */ `${base}mensaje-qr.ts`);
const evo = await import(/* @vite-ignore */ `${base}evolution.ts`);
const { enviarWa } = await import(/* @vite-ignore */ `${base}whatsapp.ts`);

const I = "finamec-11111111-2222-4333-8444-555555555555";
const key = { id: "A1", remoteJid: "5215511112222@s.whatsapp.net", fromMe: false };

describe("mensajes que llegan por QR", () => {
  it("saca el teléfono y descarta grupos, estados y contactos ocultos", () => {
    expect(q.telefonoQr(key)).toBe("5215511112222");
    expect(q.telefonoQr({ remoteJid: "99@lid", remoteJidAlt: "525511112222@s.whatsapp.net" })).toBe("525511112222");
    for (const j of ["123-456@g.us", "status@broadcast", "99@lid", "1@newsletter"]) expect(q.telefonoQr({ remoteJid: j })).toBeNull();
  });
  it("lee texto, archivos envueltos, ubicación y contactos", () => {
    expect(q.leerMensajeQr({ key, message: { conversation: "Hola" } })).toEqual({ tipo: "texto", texto: "Hola", archivo: null });
    expect(q.leerMensajeQr({ key, message: { ephemeralMessage: { message: { imageMessage: { caption: "recibo", mimetype: "image/jpeg" } } } } }))
      .toEqual({ tipo: "imagen", texto: "recibo", archivo: { id: "A1", mime: "image/jpeg", nombre: undefined } });
    expect(q.leerMensajeQr({ key, message: { locationMessage: { degreesLatitude: 20.1, degreesLongitude: -103.2 } } }).texto).toContain("20.1,-103.2");
    expect(q.leerMensajeQr({ key, message: { contactMessage: { displayName: "Ana", vcard: "TEL;waid=525500001111:+52" } } }).texto).toBe("Contacto: Ana 525500001111");
  });
  it("ignora avisos internos y no pierde lo que no entiende", () => {
    expect(q.leerMensajeQr({ key, message: { protocolMessage: {}, messageContextInfo: {} } })).toBeNull();
    expect(q.leerMensajeQr({ key, message: {} })).toBeNull();
    expect(q.leerMensajeQr({ key, message: { algoNuevoMessage: { x: 1 } } }).texto).toContain("celular");
  });
  it("citas, reacciones, correcciones y borrados", () => {
    expect(q.citaQr({ contextInfo: { stanzaId: "Z" } })).toBe("Z");
    expect(q.citaQr({ message: { imageMessage: { contextInfo: { stanzaId: "Y" } } } })).toBe("Y");
    expect(q.reaccionQr({ message: { reactionMessage: { key: { id: "M" }, text: "👍" } } })).toEqual({ externo: "M", emoji: "👍" });
    expect(q.correccionQr({ key: { id: "M" }, type: "REVOKE" })).toEqual({ externo: "M", texto: null });
    expect(q.correccionQr({ key: { id: "M" }, type: "MESSAGE_EDIT", editedMessage: { conversation: "ya" } })).toEqual({ externo: "M", texto: "ya" });
    expect(q.correccionQr({ key: { id: "M" }, type: "EPHEMERAL_SETTING" })).toBeNull();
  });
});

describe("envío por QR", () => {
  const respuesta = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status });
  const nadie = { from: () => new Proxy({}, { get: (_t, p) => (p === "limit" ? async () => ({ data: [] }) : () => nadie.from()) }) };
  const red = vi.fn();
  let estado = "open";
  beforeEach(() => {
    vi.stubGlobal("Deno", { env: { get: (k: string) => ({ EVOLUTION_API_URL: "https://evo.test/", EVOLUTION_API_KEY: "k", EVOLUTION_WEBHOOK_SECRET: "s".repeat(40), SUPABASE_URL: "https://x" })[k] } });
    vi.stubGlobal("fetch", (u: string, o: unknown) => (u.includes("connectionState") ? Promise.resolve(respuesta(200, { instance: { state: estado } })) : red(u, o)));
    estado = "open";
    vi.stubGlobal("setTimeout", (f: () => void) => { queueMicrotask(f); return 0; });
    vi.spyOn(console, "error").mockImplementation(() => {});
    red.mockReset();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const mandar = () => enviarWa(nadie, I, { telefono: "525511112222", texto: "Hola" }, true, {}, "c");

  it("solo reconoce conexiones de FINAMEC", () => {
    expect(evo.esQr(I)).toBe(true);
    for (const x of ["finamec-", "otra", `${I}/../x`, "01HADES"]) expect(evo.esQr(x)).toBe(false);
  });
  it("cada conexión tiene su propio secreto", async () => {
    const s = await evo.secretoInstancia(I);
    expect(await evo.secretoValido(I, s)).toBe(true);
    expect(await evo.secretoValido(`${I.slice(0, -1)}6`, s)).toBe(false);
    expect(await evo.secretoValido(I, null)).toBe(false);
    expect(await evo.secretoValido(I, "")).toBe(false);
  });
  it("devuelve el id del mensaje", async () => {
    red.mockResolvedValue(respuesta(201, { key: { id: "OK" } }));
    expect(await mandar()).toMatchObject({ success: true, mensajeId: "OK" });
  });
  it("número sin WhatsApp: definitivo; conexión cerrada: se pausa sin insistir", async () => {
    red.mockResolvedValueOnce(respuesta(400, { response: { message: [{ exists: false }] } }));
    expect(await mandar()).toMatchObject({ success: false, permanente: true });
    red.mockResolvedValueOnce(respuesta(400, { response: { message: ["Error: Connection Closed"] } }));
    expect(await mandar()).toMatchObject({ success: false, fallo: "desconectado", permanente: false });
    red.mockResolvedValueOnce(respuesta(404, {}));
    expect(await mandar()).toMatchObject({ fallo: "desconectado" });
    expect(red).toHaveBeenCalledTimes(3);
  });
  it("sin conexión ni lo intenta: el servidor se queda colgado y podría mandarlo tarde", async () => {
    estado = "connecting";
    expect(await mandar()).toMatchObject({ success: false, fallo: "desconectado" });
    expect(red).not.toHaveBeenCalled();
  });
  it("error del servidor: reintenta; sin respuesta a tiempo: no arriesga un duplicado", async () => {
    red.mockResolvedValueOnce(respuesta(500, {})).mockResolvedValueOnce(respuesta(201, { key: { id: "B" } }));
    expect(await mandar()).toMatchObject({ success: true, mensajeId: "B" });
    red.mockReset();
    red.mockRejectedValue(new DOMException("t", "TimeoutError"));
    expect(await mandar()).toMatchObject({ success: false, fallo: "transitorio" });
    expect(red).toHaveBeenCalledTimes(1);
  });
  it("arma nota de voz, imagen y documento", () => {
    const m = { telefono: "1", texto: "t", mediaUrl: "u" };
    expect(evo.cuerpoQr({ ...m, mediaTipo: "voz" })[0]).toBe("sendWhatsAppAudio");
    expect(evo.cuerpoQr({ ...m, mediaTipo: "image", respondeA: "Q" })[1]).toMatchObject({ mediatype: "image", caption: "t", quoted: { key: { id: "Q" } } });
    expect(evo.cuerpoQr({ ...m, mediaTipo: "file", mediaNombre: "a.pdf" })[1]).toMatchObject({ mediatype: "document", fileName: "a.pdf" });
  });
});
