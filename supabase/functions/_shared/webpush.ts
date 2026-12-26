// Web Push sin dependencias: cifrado aes128gcm (RFC 8291) y firma VAPID (RFC 8292) con WebCrypto.
const te = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const unir = (...p: Uint8Array[]) => {
  const r = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  p.reduce((i, x) => (r.set(x, i), i + x.length), 0);
  return r;
};
const EC = { name: "ECDH", namedCurve: "P-256" } as const;

export interface LlaveVapid { x: string; y: string; d: string }
export interface Destino { endpoint: string; p256dh: string; auth: string }

async function hkdf(sal: Uint8Array, secreto: Uint8Array, info: Uint8Array, largo: number) {
  const k = await crypto.subtle.importKey("raw", secreto as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: sal as BufferSource, info: info as BufferSource }, k, largo * 8));
}

/** `prueba` fija la sal y la llave efímera para comparar con el ejemplo del estándar. */
export async function cifrarAviso(texto: string, d: Destino, prueba?: { sal: Uint8Array; par: CryptoKeyPair }): Promise<Uint8Array> {
  const cliente = deB64(d.p256dh);
  const par = prueba?.par ?? (await crypto.subtle.generateKey(EC, true, ["deriveBits"])) as CryptoKeyPair;
  const sal = prueba?.sal ?? crypto.getRandomValues(new Uint8Array(16));
  const propia = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  const publica = await crypto.subtle.importKey("raw", cliente, EC, false, []);
  const comun = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: publica }, par.privateKey, 256));
  const ikm = await hkdf(deB64(d.auth), comun, unir(te.encode("WebPush: info\0"), cliente, propia), 32);
  const llave = await crypto.subtle.importKey("raw", (await hkdf(sal, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16)) as BufferSource, "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(sal, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const datos = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, llave, unir(te.encode(texto), new Uint8Array([2])) as BufferSource));
  return unir(sal, new Uint8Array([0, 0, 16, 0, propia.length]), propia, datos);
}

export async function firmaVapid(endpoint: string, v: LlaveVapid, contacto: string): Promise<string> {
  const llave = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: v.x, y: v.y, d: v.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const parte = (o: unknown) => b64(te.encode(JSON.stringify(o)));
  const cuerpo = `${parte({ typ: "JWT", alg: "ES256" })}.${parte({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contacto })}`;
  const firma = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, llave, te.encode(cuerpo)));
  return `vapid t=${cuerpo}.${b64(firma)}, k=${b64(unir(new Uint8Array([4]), deB64(v.x), deB64(v.y)))}`;
}

const PERMITIDOS = /^https:\/\/(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;

/** "caduca": ese equipo ya no existe y hay que olvidarlo. Reintenta las fallas pasajeras. */
export async function enviarAviso(d: Destino, contenido: unknown, v: LlaveVapid, contacto: string, esperas = [500, 2000]): Promise<"ok" | "caduca" | "falla"> {
  if (!PERMITIDOS.test(d.endpoint)) return "caduca";
  let cuerpo: Uint8Array;
  let firma: string;
  try {
    [cuerpo, firma] = await Promise.all([cifrarAviso(JSON.stringify(contenido), d), firmaVapid(d.endpoint, v, contacto)]);
  } catch (e) {
    console.error("push cifrado:", e);
    return "caduca"; // llaves del equipo inválidas
  }
  for (let i = 0; ; i++) {
    let estado = 0;
    try {
      const r = await fetch(d.endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(6000), body: cuerpo as BodyInit,
        headers: { Authorization: firma, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "high" },
      });
      estado = r.status;
      if (r.ok) { await r.body?.cancel(); return "ok"; }
      const detalle = (await r.text()).slice(0, 200);
      if (estado === 404 || estado === 410) return "caduca";
      console.error("push:", new URL(d.endpoint).host, estado, detalle);
    } catch (e) {
      console.error("push:", new URL(d.endpoint).host, String(e));
    }
    if ((estado && estado !== 429 && estado < 500) || i >= esperas.length) return "falla";
    await new Promise((ok) => setTimeout(ok, esperas[i]));
  }
}
