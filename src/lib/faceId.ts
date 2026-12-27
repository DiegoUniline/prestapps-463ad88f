import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";
import { puente, type MotivoFace } from "@/lib/puente";

/**
 * Entrar con la cara o la huella (llave de acceso / WebAuthn). La llave privada vive en el chip del teléfono y nunca sale:
 * el servidor manda un reto, el teléfono lo firma solo si reconoce a la persona y el servidor revisa la firma.
 * Aquí solo se recuerda de quién es la llave; la contraseña no se guarda en ningún lado.
 */
export interface Recordada {
  userId: string; email: string; nombre: string;
  /** Id de la llave en este equipo (base64url) y su id en el servidor (null si se creó en otro equipo). */
  credencial: string; passkeyId: string | null;
  /** Pedirla al abrir la app, aunque la sesión siga viva. */
  pedir: boolean;
  /** PIN de la ruta sin señal, cifrado con un secreto que solo entrega el chip. false: este equipo no lo permite. */
  pin?: { iv: string; datos: string } | false;
}

const CLAVE = "finamec-face", ABIERTO = "finamec-face-abierto";
const leer = (): Recordada | null => {
  try { const r = JSON.parse(localStorage.getItem(CLAVE) || "null") as Recordada | null; return r?.userId && r.credencial ? r : null; } catch { return null; }
};
const VENTANA_MS = 5 * 60_000;
// Propia y no la de pwa.ts: ese archivo depende de este y al arrancar todavía no existe.
const instalada = () => !!puente() || matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** Instalada: cada vez que se abre. En el navegador: otra pestaña o recargar no la vuelve a pedir. */
const abiertoAntes = () => {
  try { return instalada() ? sessionStorage.getItem(ABIERTO) === "1" : Date.now() - Number(localStorage.getItem(ABIERTO) || 0) < VENTANA_MS; } catch { return true; }
};

interface Estado { admite: boolean | null; recordada: Recordada | null; cerrado: boolean }
const inicial = leer();
export const useFaceId = create<Estado>(() => ({ admite: null, recordada: inicial, cerrado: !!inicial?.pedir && !abiertoAntes() }));

export function recordar(r: Recordada | null) {
  try { if (r) localStorage.setItem(CLAVE, JSON.stringify(r)); else localStorage.removeItem(CLAVE); } catch { /* sin espacio: vale mientras la app siga abierta */ }
  useFaceId.setState({ recordada: r });
  if (!r) void puente()?.face.olvidar().catch(() => {});
}
const cambiar = (c: Partial<Recordada>) => { const r = useFaceId.getState().recordada; if (r) recordar({ ...r, ...c }); };
export const pedirAlAbrir = (pedir: boolean) => { cambiar({ pedir }); void puente()?.sesion.acomodar().catch(() => {}); };

/** Al ocultar o cerrar la ventana: desde aquí cuentan los minutos. */
export function marcarUso() {
  if (useFaceId.getState().cerrado || !useFaceId.getState().recordada) return;
  try { sessionStorage.setItem(ABIERTO, "1"); localStorage.setItem(ABIERTO, String(Date.now())); } catch { /* sin almacenamiento */ }
}
export function abrirCandado() {
  if (useFaceId.getState().cerrado) useFaceId.setState({ cerrado: false });
  marcarUso();
}
export function cerrarCandado() {
  if (!useFaceId.getState().recordada?.pedir) return;
  try { sessionStorage.removeItem(ABIERTO); localStorage.removeItem(ABIERTO); } catch { /* sin almacenamiento */ }
  useFaceId.setState({ cerrado: true });
}

/** Quien acaba de cerrar sesión no quiere que se la pidan de inmediato. */
export const salida = { reciente: false, conContrasena: false };
export const marcarSalida = () => { salida.reciente = true; };
export const preferirContrasena = () => { salida.conContrasena = true; };

/** Las llaves solo sirven en el dominio donde se crearon. */
const DOMINIO = /(^|\.)finamec\.com$|^localhost$/;
const RP = () => (location.hostname === "localhost" ? "localhost" : "finamec.com");
export async function revisarEquipo() {
  if (useFaceId.getState().admite != null) return;
  const app = puente();
  if (app) {
    const d = await app.face.disponible().catch(() => null);
    nombreEnApp = d?.nombre ?? null;
    // En pausa o sin permiso sí existe: al usarla se explica qué hacer.
    useFaceId.setState({ admite: !!d && d.motivo !== "sin_registrar" && d.motivo !== "fallo" });
    return;
  }
  const P = window.PublicKeyCredential;
  const admite = !!P && DOMINIO.test(location.hostname) && (await P.isUserVerifyingPlatformAuthenticatorAvailable?.().catch(() => false)) === true;
  useFaceId.setState({ admite });
}

let nombreEnApp: string | null = null;
/** Como la conoce la persona en su equipo. */
export function nombreFace(ua = navigator.userAgent, alto = Math.max(screen.width, screen.height), toques = navigator.maxTouchPoints): string {
  if (nombreEnApp) return nombreEnApp;
  if (/iPhone/.test(ua)) return alto <= 736 ? "Touch ID" : "Face ID";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && toques > 1)) return "Face ID o Touch ID";
  if (/Macintosh/.test(ua)) return "Touch ID";
  if (/Windows/.test(ua)) return "Windows Hello";
  return "rostro o huella";
}

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytes = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const azar = () => crypto.getRandomValues(new Uint8Array(32));

/** null: la persona canceló o no la reconoció. */
type Resultado = { error: string | null } | null;
const cancelo = (e: unknown) => ["NotAllowedError", "AbortError"].includes((e as { name?: string } | null)?.name ?? "");
const FALLO = "No se pudo usar. Revisa tu conexión e intenta otra vez.";
const MENSAJES: Record<string, string> = {
  passkey_disabled: "Esta forma de entrar todavía no está activada.",
  too_many_passkeys: "Ya la tienes en demasiados equipos. Quita alguno que no uses.",
  webauthn_credential_not_found: "Ya no está activa en este equipo. Entra con tu contraseña.",
  webauthn_challenge_expired: "Tardó demasiado. Intenta otra vez.",
  user_banned: "Tu usuario está desactivado. Habla con tu administrador.",
};
const mensaje = (e: { code?: string }) => MENSAJES[e.code ?? ""] ?? FALLO;

// ── App del teléfono: el llavero del teléfono guarda la sesión y solo la entrega al reconocer la cara ──
const telefono = () => puente()?.equipo ?? "teléfono";
const EN_APP: Record<MotivoFace, (n: string) => string | null> = {
  cancelada: () => null,
  bloqueada: (n) => `Entrar con ${n} está en pausa por varios intentos. Bloquea tu ${telefono()} y desbloquéalo con tu código.`,
  sin_registrar: (n) => `Configura ${n} en Ajustes de tu ${telefono()}.`,
  sin_permiso: (n) => `Permite ${n} en Ajustes de tu ${telefono()}, FINAMEC.`,
  no_reconocida: () => "No te reconoció. Intenta otra vez.",
  fallo: () => "No se pudo usar. Intenta otra vez.",
};
/** El PIN llega junto con la sesión: así la cara se pide una sola vez al abrir. */
let pinLeido: { pin: string; hasta: number } | null = null;
/** authStore y empresaStore abren aquí con la sesión que entregó el llavero, aun sin señal. */
export const alEntrar = new Set<() => void>();

async function abrirLlavero(): Promise<{ sesion: string | null } | { error: string | null }> {
  const r = await puente()!.face.abrir();
  if ("motivo" in r) return { error: EN_APP[r.motivo](nombreFace()) };
  pinLeido = r.pin ? { pin: r.pin, hasta: Date.now() + 20_000 } : null;
  return { sesion: r.sesion };
}
async function activarEnApp(quien: { userId: string; email: string; nombre: string }): Promise<Resultado> {
  const app = puente()!;
  const { motivo } = await app.face.disponible();
  if (motivo) return { error: EN_APP[motivo](nombreFace()) };
  recordar({ ...quien, credencial: "app", passkeyId: null, pedir: true });
  try {
    await app.sesion.acomodar();
    const r = await abrirLlavero();
    if ("sesion" in r && r.sesion) { abrirCandado(); return { error: null }; }
    recordar(null);
    await app.sesion.acomodar();
    return "error" in r ? (r.error ? { error: r.error } : null) : { error: EN_APP.fallo(nombreFace()) };
  } catch {
    recordar(null);
    await app.sesion.acomodar().catch(() => {});
    return { error: `Tu ${telefono()} necesita un código de desbloqueo para guardar tu entrada.` };
  }
}
async function entrarEnApp(): Promise<Resultado> {
  const r = await abrirLlavero();
  if ("error" in r) return r.error ? { error: r.error } : null;
  if (!r.sesion) {
    recordar(null);
    try { localStorage.removeItem("finamec-face-despues"); } catch { /* sin almacenamiento */ }
    return { error: `Entra una vez con tu contraseña para volver a activar ${nombreFace()}.` };
  }
  puente()!.sesion.setItem("app-auth-token", r.sesion);
  abrirCandado();
  alEntrar.forEach((f) => f());
  return { error: null };
}

let enCurso: AbortController | null = null;
const nuevoTurno = () => { enCurso?.abort(); enCurso = new AbortController(); return enCurso.signal; };

interface OpcionesServidor { challenge: string; rpId?: string; timeout?: number }
const SAL_PIN = new TextEncoder().encode("finamec: PIN de la ruta sin señal");
const conPrf = () => ({ prf: { eval: { first: SAL_PIN } } }) as AuthenticationExtensionsClientInputs;

async function firmar(o: { reto: Uint8Array; rpId?: string; credencial?: string | null; prf?: boolean }) {
  return (await navigator.credentials.get({
    signal: nuevoTurno(),
    publicKey: {
      challenge: o.reto as BufferSource, userVerification: "required", timeout: 60_000, ...(o.rpId ? { rpId: o.rpId } : {}),
      // Con la llave conocida va directo a la cara, sin preguntar cuál cuenta.
      allowCredentials: o.credencial ? [{ type: "public-key", id: bytes(o.credencial) as BufferSource, transports: ["internal"] }] : [],
      ...(o.prf ? { extensions: conPrf() } : {}),
    },
  })) as PublicKeyCredential;
}

/** La activa en este equipo para quien ya entró con su contraseña. */
export async function activarFaceId(quien: { userId: string; email: string; nombre: string }, equipo: string): Promise<Resultado> {
  if (puente()) return activarEnApp(quien);
  const { data, error } = await supabase.auth.passkey.startRegistration();
  if (error || !data) return { error: mensaje(error ?? {}) };
  const s = data.options as unknown as { challenge: string; rp: PublicKeyCredentialRpEntity; user: { id: string; name: string; displayName: string }; pubKeyCredParams: PublicKeyCredentialParameters[]; excludeCredentials?: { id: string }[] };
  let c: PublicKeyCredential;
  try {
    c = (await navigator.credentials.create({
      signal: nuevoTurno(),
      publicKey: {
        rp: s.rp, pubKeyCredParams: s.pubKeyCredParams, challenge: bytes(s.challenge) as BufferSource, timeout: 60_000, attestation: "none",
        user: { id: bytes(s.user.id) as BufferSource, name: quien.email, displayName: quien.nombre },
        excludeCredentials: (s.excludeCredentials ?? []).map((x) => ({ type: "public-key", id: bytes(x.id) as BufferSource })),
        // Solo la cara o huella de este equipo, y siempre comprobando a la persona.
        authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", requireResidentKey: true, userVerification: "required" },
        extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential;
  } catch (e) {
    if ((e as { name?: string }).name === "InvalidStateError") return entrarConFaceId(); // la llave ya existe (otro navegador o la app instalada): se usa esa
    return cancelo(e) ? null : { error: FALLO };
  }
  const r = c.response as AuthenticatorAttestationResponse;
  const credential = {
    id: c.id, rawId: c.id, type: "public-key", authenticatorAttachment: c.authenticatorAttachment, clientExtensionResults: {},
    response: { clientDataJSON: b64u(r.clientDataJSON), attestationObject: b64u(r.attestationObject), transports: r.getTransports?.() ?? [] },
  };
  const v = await supabase.auth.passkey.verifyRegistration({ challengeId: data.challenge_id, credential: credential as never });
  if (v.error || !v.data) return { error: mensaje((v.error ?? {}) as { code?: string }) };
  void supabase.auth.passkey.update({ passkeyId: v.data.id, friendlyName: equipo });
  const puede = (c.getClientExtensionResults() as { prf?: { enabled?: boolean } }).prf?.enabled;
  recordar({ ...quien, credencial: c.id, passkeyId: v.data.id, pedir: true, ...(puede ? {} : { pin: false }) });
  abrirCandado();
  return { error: null };
}

/** Inicia sesión de verdad: el servidor revisa la firma y entrega la sesión. */
export async function entrarConFaceId(): Promise<Resultado> {
  if (puente()) return entrarEnApp();
  const previa = useFaceId.getState().recordada;
  const { data, error } = await supabase.auth.passkey.startAuthentication();
  if (error || !data) return { error: mensaje(error ?? {}) };
  const s = data.options as unknown as OpcionesServidor;
  let c: PublicKeyCredential;
  try {
    c = await firmar({ reto: bytes(s.challenge), rpId: s.rpId, credencial: previa?.credencial });
  } catch (e) {
    return cancelo(e) ? null : { error: FALLO };
  }
  const r = c.response as AuthenticatorAssertionResponse;
  const credential = {
    id: c.id, rawId: c.id, type: "public-key", authenticatorAttachment: c.authenticatorAttachment, clientExtensionResults: {},
    response: { clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature), ...(r.userHandle ? { userHandle: b64u(r.userHandle) } : {}) },
  };
  abrirCandado();
  const v = await supabase.auth.passkey.verifyAuthentication({ challengeId: data.challenge_id, credential: credential as never });
  if (v.error || !v.data?.user) {
    const codigo = (v.error as { code?: string } | null)?.code;
    if (codigo === "webauthn_credential_not_found") recordar(null);
    return { error: mensaje({ code: codigo }) };
  }
  const u = v.data.user;
  if (previa?.userId !== u.id || previa.credencial !== c.id) {
    recordar({ userId: u.id, email: u.email ?? "", nombre: String(u.user_metadata?.nombre_completo ?? u.user_metadata?.full_name ?? ""), credencial: c.id, passkeyId: null, pedir: true });
  }
  return { error: null };
}

/** Abre la app con la sesión que ya está en el equipo. La comprueba el propio teléfono, así que sirve sin señal. */
export async function desbloquear(prf = false): Promise<{ secreto: ArrayBuffer | null } | null> {
  const r = useFaceId.getState().recordada;
  if (!r) return null;
  if (puente()) return "sesion" in (await abrirLlavero()) ? { secreto: null } : null;
  try {
    const c = await firmar({ reto: azar(), rpId: RP(), credencial: r.credencial, prf });
    if (c.id !== r.credencial) return null;
    // Bit 2: el teléfono sí comprobó a la persona, no solo que tocó la pantalla.
    if (!(new Uint8Array((c.response as AuthenticatorAssertionResponse).authenticatorData)[32] & 4)) return null;
    return { secreto: (c.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } }).prf?.results?.first ?? null };
  } catch {
    return null;
  }
}

// ── PIN de la ruta sin señal: que la cara también lo abra ──
const llaveDe = (secreto: ArrayBuffer) => crypto.subtle.importKey("raw", secreto, "AES-GCM", false, ["encrypt", "decrypt"]);
export const olvidarPinDeFace = () => { pinLeido = null; void puente()?.face.guardarPin(null).catch(() => {}); if (useFaceId.getState().recordada?.pin) cambiar({ pin: undefined }); };

/** Después de escribir el PIN: pide la cara una vez y lo deja ligado. Si no se puede o no quiere, no insiste. */
export async function ligarPin(userId: string, pin: string) {
  const r = useFaceId.getState().recordada;
  if (r?.userId !== userId || r.pin !== undefined || useFaceId.getState().admite === false) return;
  const app = puente();
  if (app) { await app.face.guardarPin(pin).then(() => cambiar({ pin: { iv: "", datos: "" } }), () => {}); return; }
  const d = await desbloquear(true);
  if (!d?.secreto) return cambiar({ pin: false });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llaveDe(d.secreto), new TextEncoder().encode(pin));
  cambiar({ pin: { iv: b64u(iv), datos: b64u(datos) } });
}
export async function pinConFace(): Promise<string | null> {
  const p = useFaceId.getState().recordada?.pin;
  if (!p) return null;
  if (puente()) {
    if (!pinLeido || Date.now() > pinLeido.hasta) await abrirLlavero();
    const leido = pinLeido?.pin ?? null;
    pinLeido = null;
    return leido;
  }
  const d = await desbloquear(true);
  if (!d?.secreto) return null;
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(p.iv) as BufferSource }, await llaveDe(d.secreto), bytes(p.datos) as BufferSource));
  } catch {
    olvidarPinDeFace();
    return null;
  }
}

/** La quita del servidor y de este equipo: esa llave ya no abre nada. */
export async function quitarFaceId(passkeyId: string | null): Promise<boolean> {
  const r = useFaceId.getState().recordada;
  if (passkeyId) {
    const { error } = await supabase.auth.passkey.delete({ passkeyId });
    if (error) return false;
  }
  if (r && r.passkeyId === passkeyId) recordar(null);
  return true;
}
