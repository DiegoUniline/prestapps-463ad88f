// Avisos a la app de Android por Google (Firebase Cloud Messaging, HTTP v1).
// Secreto FCM_LLAVE: el JSON de la cuenta de servicio de Firebase.
import type { AvisoApp } from "./apns.ts";

export interface LlaveFcm { project_id: string; client_email: string; private_key: string }
export const FCM = "https://fcm.googleapis.com/v1/";
const te = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** El permiso de Google dura una hora: se reutiliza 45 minutos. */
let permiso: { valor: Promise<string>; hecho: number } | null = null;
async function pedir(l: LlaveFcm, ahora: number) {
  const der = Uint8Array.from(atob(l.private_key.replace(/-----[A-Z ]+-----/g, "").replace(/\\n|\s/g, "")), (c) => c.charCodeAt(0));
  const llave = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const aud = "https://oauth2.googleapis.com/token";
  const cuerpo = `${b64(te.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })))}.${b64(te.encode(JSON.stringify({ iss: l.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud, iat: ahora, exp: ahora + 3600 })))}`;
  const firma = b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", llave, te.encode(cuerpo))));
  const r = await fetch(aud, { method: "POST", signal: AbortSignal.timeout(6000), body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${cuerpo}.${firma}` }) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.access_token) throw new Error(`permiso ${r.status} ${d?.error ?? ""}`);
  return String(d.access_token);
}
function permisoVigente(l: LlaveFcm) {
  const ahora = Math.floor(Date.now() / 1000);
  if (!permiso || ahora - permiso.hecho > 2700) {
    const valor = pedir(l, ahora);
    permiso = { valor, hecho: ahora };
    valor.catch(() => { permiso = null; });
  }
  return permiso.valor;
}

/** "caduca": la app se desinstaló o el identificador ya no vale. Reintenta las fallas pasajeras. */
export async function enviarFcm(endpoint: string, a: AvisoApp, l: LlaveFcm, esperas = [500, 2000]): Promise<"ok" | "caduca" | "falla"> {
  const token = endpoint.startsWith(FCM) ? endpoint.slice(FCM.length) : "";
  if (!/^[\w:-]{60,1024}$/.test(token)) return "caduca";
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${FCM}projects/${encodeURIComponent(l.project_id)}/messages:send`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
        headers: { authorization: `Bearer ${await permisoVigente(l)}`, "content-type": "application/json" },
        body: JSON.stringify({ message: {
          token, notification: { title: a.titulo, body: a.mensaje }, data: { url: a.link },
          android: { priority: "HIGH", ttl: "43200s", notification: { channel_id: "avisos", visibility: "PRIVATE", notification_count: a.sin_leer } },
        } }),
      });
      if (r.ok) { await r.body?.cancel(); return "ok"; }
      const e = (await r.json().catch(() => null))?.error;
      const motivo = String(e?.details?.find((d: { errorCode?: string }) => d.errorCode)?.errorCode ?? e?.status ?? "");
      if (motivo === "UNREGISTERED" || motivo === "SENDER_ID_MISMATCH") return "caduca";
      if (r.status === 401) permiso = null;
      console.error("fcm:", r.status, motivo);
      if (r.status !== 401 && r.status !== 429 && r.status < 500) return "falla";
    } catch (e) {
      console.error("fcm:", String(e));
    }
    if (i >= esperas.length) return "falla";
    await new Promise((ok) => setTimeout(ok, esperas[i]));
  }
}
