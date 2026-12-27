import { create } from "zustand";
import { empujar } from "@/lib/cola";
import { puente } from "@/lib/puente";

interface InstalarEvento extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }

const ua = navigator.userAgent;
export const esIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const estaInstalada = () => !!puente() || matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export const usePwa = create<{ nueva: boolean; evento: InstalarEvento | null; instalada: boolean }>(() => ({ nueva: false, evento: null, instalada: estaInstalada() }));

const REVISAR_MS = 30 * 60_000;
/** Con más de 5 minutos fuera la app ya se bloquea sola: recargar entonces no interrumpe a nadie. */
const AUSENCIA_MS = 5 * 60_000;

let activar: ((recargar?: boolean) => Promise<void>) | null = null;
let registro: ServiceWorkerRegistration | undefined;
let revisada = Date.now();
/** Alguien escribió algo en la pantalla actual. */
let escrito = false;

const ocupada = () => escrito || !!document.querySelector('[role="dialog"],[role="alertdialog"]');
export const pantallaNueva = () => { escrito = false; };

export function aplicarActualizacion() {
  if (activar) void activar(true);
  // Si el navegador no avisa del cambio, se recarga de todos modos.
  setTimeout(() => window.location.reload(), 4000);
}

/** Busca una versión nueva. Devuelve si hay una lista para activarse. */
export async function buscarActualizacion(): Promise<boolean> {
  revisada = Date.now();
  if (!registro || !navigator.onLine) return usePwa.getState().nueva;
  await registro.update().catch(() => {});
  const w = registro.installing;
  if (w) await new Promise<void>((ok) => { w.addEventListener("statechange", () => w.state !== "installing" && ok()); setTimeout(ok, 30_000); });
  return !!registro.waiting;
}

export async function instalar(): Promise<void> {
  const { evento } = usePwa.getState();
  if (!evento) return;
  await evento.prompt();
  await evento.userChoice;
  usePwa.setState({ evento: null }); // el navegador solo permite usarlo una vez
}

/** Mensajes del service worker: abrir una pantalla, refrescar avisos o subir lo pendiente. */
export function escucharSw(abrir: (url: string) => void): () => void {
  const app = puente();
  if (app) return app.avisos.alTocar(abrir);
  const alLlegar = (e: MessageEvent) => {
    if (e.data?.tipo === "abrir" && typeof e.data.url === "string") abrir(e.data.url);
    else if (e.data?.tipo === "avisos") window.dispatchEvent(new Event("app:avisos"));
    else if (e.data?.tipo === "subir") void empujar();
  };
  navigator.serviceWorker?.addEventListener("message", alLlegar);
  return () => navigator.serviceWorker?.removeEventListener("message", alLlegar);
}

export function iniciarPwa() {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); usePwa.setState({ evento: e as InstalarEvento }); });
  window.addEventListener("appinstalled", () => usePwa.setState({ evento: null, instalada: true }));
  document.addEventListener("input", () => { escrito = true; }, true);

  // En desarrollo no se registra: serviría archivos viejos.
  if (!import.meta.env.PROD) return;
  void import("virtual:pwa-register").then(({ registerSW }) => {
    activar = registerSW({
      onNeedRefresh: () => usePwa.setState({ nueva: true }),
      onRegisteredSW: (_url, r) => { registro = r; },
    });
  });

  let oculta = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { oculta = Date.now(); return; }
    const fuera = oculta ? Date.now() - oculta : 0;
    oculta = 0;
    if (usePwa.getState().nueva && fuera > AUSENCIA_MS && !ocupada()) aplicarActualizacion();
    else if (Date.now() - revisada > REVISAR_MS) void buscarActualizacion();
  });
  setInterval(() => { if (document.visibilityState === "visible") void buscarActualizacion(); }, REVISAR_MS);
}
