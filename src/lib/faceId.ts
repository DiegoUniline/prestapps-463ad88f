import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";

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
const instalada = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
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
}
const cambiar = (c: Partial<Recordada>) => { const r = useFaceId.getState().recordada; if (r) recordar({ ...r, ...c }); };
export const pedirAlAbrir = (pedir: boolean) => cambiar({ pedir });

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
  const P = window.PublicKeyCredential;
  const admite = !!P && DOMINIO.test(location.hostname) && (await P.isUserVerifyingPlatformAuthenticatorAvailable?.().catch(() => false)) === true;
  useFaceId.setState({ admite });
}

/** Como la conoce la persona en su equipo. */
export function nombreFace(ua = navigator.userAgent, alto = Math.max(screen.width, screen.height), toques = navigator.maxTouchPoints): string {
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
export const olvidarPinDeFace = () => { if (useFaceId.getState().recordada?.pin) cambiar({ pin: undefined }); };

/** Después de escribir el PIN: pide la cara una vez y lo deja ligado. Si no se puede o no quiere, no insiste. */
export async function ligarPin(userId: string, pin: string) {
  const r = useFaceId.getState().recordada;
  if (r?.userId !== userId || r.pin !== undefined || useFaceId.getState().admite === false) return;
  const d = await desbloquear(true);
  if (!d?.secreto) return cambiar({ pin: false });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llaveDe(d.secreto), new TextEncoder().encode(pin));
  cambiar({ pin: { iv: b64u(iv), datos: b64u(datos) } });
}
export async function pinConFace(): Promise<string | null> {
  const p = useFaceId.getState().recordada?.pin;
  if (!p) return null;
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
