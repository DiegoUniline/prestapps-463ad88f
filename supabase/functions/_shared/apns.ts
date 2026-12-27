// Avisos nativos de iPhone (APNs) con WebCrypto. La llave es el secreto APNS_LLAVE: {"kid","team","p8"}.
export interface LlaveApns { kid: string; team: string; p8: string }
export interface AvisoApp { titulo: string; mensaje: string; link: string; sin_leer: number }

const TEMA = "com.uniline.finamec";
export const APNS = "https://api.push.apple.com/3/device/";
const te = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Apple rechaza firmas nuevas demasiado seguidas y las de más de una hora: se reutiliza 45 minutos. */
let firma: { valor: Promise<string>; hecha: number } | null = null;
async function firmar(l: LlaveApns, ahora: number) {
  const der = Uint8Array.from(atob(l.p8.replace(/-----[A-Z ]+-----/g, "").replace(/\\n|\s/g, "")), (c) => c.charCodeAt(0));
  const llave = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const cuerpo = `${b64(te.encode(JSON.stringify({ alg: "ES256", kid: l.kid })))}.${b64(te.encode(JSON.stringify({ iss: l.team, iat: ahora })))}`;
  return `${cuerpo}.${b64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, llave, te.encode(cuerpo))))}`;
}
function firmaVigente(l: LlaveApns) {
  const ahora = Math.floor(Date.now() / 1000);
  if (!firma || ahora - firma.hecha > 2700) {
    const valor = firmar(l, ahora);
    firma = { valor, hecha: ahora };
    valor.catch(() => { firma = null; });
  }
  return firma.valor;
}

/** "caduca": la app se desinstaló o el identificador ya no vale. Reintenta las fallas pasajeras. */
export async function enviarApns(endpoint: string, a: AvisoApp, l: LlaveApns | null, esperas = [500, 2000]): Promise<"ok" | "caduca" | "falla"> {
  if (!new RegExp(`^${APNS.replace(/[.]/g, "\\.")}[0-9a-f]{32,256}$`).test(endpoint)) return "caduca";
  if (!l?.p8) return "falla";
  for (let i = 0; ; i++) {
    let estado = 0;
    try {
      const r = await fetch(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
        headers: { authorization: `bearer ${await firmaVigente(l)}`, "apns-topic": TEMA, "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": String(Math.floor(Date.now() / 1000) + 43200), "content-type": "application/json" },
        body: JSON.stringify({ aps: { alert: { title: a.titulo, body: a.mensaje }, sound: "default", badge: a.sin_leer }, url: a.link }),
      });
      estado = r.status;
      if (r.ok) { await r.body?.cancel(); return "ok"; }
      const motivo = String((await r.json().catch(() => null))?.reason ?? "");
      if (estado === 410 || motivo === "BadDeviceToken" || motivo === "Unregistered") return "caduca";
      if (motivo === "ExpiredProviderToken") firma = null;
      console.error("apns:", estado, motivo);
      if (estado !== 429 && estado < 500 && motivo !== "ExpiredProviderToken") return "falla";
    } catch (e) {
      console.error("apns:", String(e));
    }
    if (i >= esperas.length) return "falla";
    await new Promise((ok) => setTimeout(ok, esperas[i]));
  }
}
