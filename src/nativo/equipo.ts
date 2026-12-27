import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Geolocation } from "@capacitor/geolocation";
import { PushNotifications } from "@capacitor/push-notifications";
import { Share } from "@capacitor/share";
import type { Puente } from "@/lib/puente";
import { Marco } from "./plugins";

const anotar = (e: unknown) => console.error("app:", e);
const android = Capacitor.getPlatform() === "android";
export const equipo: Puente["equipo"] = android ? "teléfono" : "iPhone";

/** Sin rutas ni caracteres que el teléfono no acepta en un archivo. */
export const nombreSeguro = (n: string) => n.replace(/[\\/:*?"<>|\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(-120) || "archivo";

const enBase64 = (b: Blob) => new Promise<string>((ok, mal) => {
  const l = new FileReader();
  l.onload = () => ok(String(l.result).split(",")[1] ?? "");
  l.onerror = () => mal(l.error);
  l.readAsDataURL(b);
});

/** La app no tiene descargas: abre la hoja de compartir, donde se guarda en Archivos o Fotos, se manda o se imprime. */
export async function compartir(datos: Blob, nombre: string) {
  const { uri } = await Filesystem.writeFile({ path: `compartir/${nombreSeguro(nombre)}`, data: await enBase64(datos), directory: Directory.Cache, recursive: true });
  try {
    await Share.share({ files: [uri] });
  } catch (e) {
    if (!/cancel/i.test((e as Error)?.message ?? "")) throw e; // cerrar la hoja no es un error
  }
}

/** Solo pantallas propias: lo que llegue en un aviso o enlace nunca abre otra dirección. */
export const rutaPropia = (r: unknown) => (typeof r === "string" && /^\/(?!\/)[\w\-/?=&.%]*$/.test(r) ? r : null);

let abrirRuta: ((r: string) => void) | null = null;
let pendiente: string | null = null;
function ir(r: unknown) {
  const ruta = rutaPropia(r);
  if (!ruta) return;
  if (abrirRuta) abrirRuta(ruta); else pendiente = ruta;
}

const ESPERA_MS = 15_000;
export const avisos: Puente["avisos"] = {
  async permiso(pedir) {
    const { receive } = await (pedir ? PushNotifications.requestPermissions() : PushNotifications.checkPermissions());
    return receive === "granted" || receive === "denied" ? receive : "prompt";
  },
  async token() {
    let soltar = () => {};
    try {
      return await new Promise<string>((ok, mal) => {
        const reloj = setTimeout(() => mal(new Error("El teléfono tardó en responder. Intenta de nuevo")), ESPERA_MS);
        const oidos = Promise.all([
          PushNotifications.addListener("registration", (t) => ok(android ? t.value : t.value.toLowerCase())),
          PushNotifications.addListener("registrationError", (e) => mal(new Error(e.error))),
        ]);
        soltar = () => { clearTimeout(reloj); void oidos.then((l) => l.forEach((x) => void x.remove())); };
        oidos.then(() => PushNotifications.register()).catch(mal);
      });
    } finally {
      soltar();
    }
  },
  insignia: (numero) => void Marco.insignia({ numero }).catch(anotar),
  alTocar(abrir) {
    abrirRuta = abrir;
    if (pendiente) { const r = pendiente; pendiente = null; abrir(r); }
    return () => { abrirRuta = null; };
  },
};

/** Los permisos se piden una vez, a nombre de la app y no de una página web. */
function ubicacionDelTelefono() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition = (bien, mal, o) => {
    Geolocation.getCurrentPosition({ enableHighAccuracy: o?.enableHighAccuracy, timeout: o?.timeout, maximumAge: o?.maximumAge })
      .then((p) => bien(p as unknown as GeolocationPosition))
      .catch((e: { message?: string }) => mal?.({ code: 1, message: e?.message ?? "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError));
  };
}

/** WhatsApp, Mapas y llamadas van a su app; lo demás se abre encima de FINAMEC. */
const DE_OTRA_APP = /^(https?:\/\/(wa\.me|api\.whatsapp\.com|maps\.apple\.com|maps\.app\.goo\.gl|www\.google\.com\/maps|waze\.com|www\.waze\.com)|(tel|sms|mailto|whatsapp|maps|geo|comgooglemaps|waze):)/i;
function enlacesDelTelefono() {
  window.open = (url) => {
    const u = String(url ?? "");
    if (DE_OTRA_APP.test(u)) window.location.href = u;
    else if (/^https?:/i.test(u)) void Browser.open({ url: u }).catch(anotar);
    else if (u.startsWith("blob:")) void fetch(u).then((r) => r.blob()).then((b) => compartir(b, `archivo.${b.type.split("/")[1]?.split(";")[0] || "pdf"}`)).catch(anotar);
    return {} as Window;
  };
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[target=_blank]") as HTMLAnchorElement | null;
    if (!a || !/^https?:/.test(a.href)) return;
    e.preventDefault();
    window.open(a.href);
  });
}

/** Lo de arriba (hora y batería) toma el color de la pantalla. */
function colorDeArriba() {
  const raiz = document.documentElement;
  let antes = "";
  const ajustar = () => {
    const oscuro = raiz.classList.contains("dark");
    const acceso = !!document.querySelector("[data-acceso]");
    const color = acceso ? "#F4346A" : oscuro ? "#0D0E12" : "#F6F7F9";
    if (antes === color + oscuro) return;
    antes = color + oscuro;
    void Marco.tema({ color, abajo: acceso ? "#93062E" : color, oscuro: oscuro || acceso }).catch(anotar);
  };
  ajustar();
  let espera = false;
  new MutationObserver(() => {
    if (espera) return;
    espera = true;
    requestAnimationFrame(() => { espera = false; ajustar(); });
  }).observe(raiz, { attributes: true, attributeFilter: ["class"], childList: true, subtree: true });
}

/** Botón o gesto de volver de Android: cierra lo que esté encima, regresa una pantalla o deja la app en segundo plano. */
function botonVolver() {
  if (!android) return;
  App.addListener("backButton", ({ canGoBack }) => {
    const encima = [...document.querySelectorAll('[data-state="open"]:is([role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"])')].pop();
    if (encima) (encima.contains(document.activeElement) ? document.activeElement! : encima).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    else if (canGoBack && !document.querySelector("[data-acceso]") && location.pathname !== "/") history.back();
    else void App.minimizeApp().catch(anotar);
  }).catch(anotar);
  // Canal de los avisos: con sonido y a la vista. Su nombre sale en los ajustes del teléfono.
  PushNotifications.createChannel({ id: "avisos", name: "Avisos de FINAMEC", importance: 4, visibility: 0 }).catch(anotar);
}

export const version = async () => { const i = await App.getInfo(); return `${i.version} (${i.build})`; };

export function prepararEquipo() {
  document.documentElement.classList.add("nativa");
  ubicacionDelTelefono();
  enlacesDelTelefono();
  colorDeArriba();
  botonVolver();
  App.addListener("appUrlOpen", ({ url }) => { const m = /^finamec:\/\/(.*)$/.exec(url); if (m) ir(`/${m[1]}`); }).catch(anotar);
  PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => ir((notification.data as { url?: unknown })?.url)).catch(anotar);
  PushNotifications.addListener("pushNotificationReceived", () => { window.dispatchEvent(new Event("app:avisos")); }).catch(anotar);
}
export const yaAbrio = () => requestAnimationFrame(() => requestAnimationFrame(() => void Marco.lista().catch(anotar)));
