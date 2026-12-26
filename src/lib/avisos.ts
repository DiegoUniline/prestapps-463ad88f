import { create } from "zustand";
import { rpc } from "@/lib/supabaseQuery";
import { esIos, estaInstalada } from "@/lib/pwa";

/** Llave pública de los avisos; su pareja privada es el secreto VAPID_KEYS de la función push-avisos. */
const LLAVE = "BL8RHD0mrhHqGoEMp_reey01Mp_euH01Ioh0Au9EFtpwJdEoyLSobIH3JL2w_6QOVgdXhXn5xx1rGYaLCmAZ7-k";
const LOCAL = "avisos_equipo";

type Estado = "cargando" | "no_admite" | "instalar" | "bloqueado" | "apagado" | "activo";
export const useAvisos = create<{ estado: Estado; pagos: boolean }>(() => ({ estado: "cargando", pagos: false }));

interface Guardado { userId: string; pagos: boolean }
const leer = (): Guardado | null => { try { return JSON.parse(localStorage.getItem(LOCAL) || "null"); } catch { return null; } };
const anotar = (g: Guardado | null) => { try { if (g) localStorage.setItem(LOCAL, JSON.stringify(g)); else localStorage.removeItem(LOCAL); } catch { /* sin espacio */ } };

const suscripcion = async () => (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription() ?? null;
const bytes = (b: string) => Uint8Array.from(atob(b.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function registrar(s: PushSubscription, g: Guardado) {
  const { endpoint, keys } = s.toJSON();
  const { error } = await rpc("push_suscribir", { p_endpoint: endpoint, p_p256dh: keys?.p256dh, p_auth: keys?.auth, p_pagos: g.pagos });
  if (error) throw new Error(error.message);
  anotar(g);
  useAvisos.setState({ estado: "activo", pagos: g.pagos });
}

async function quitar() {
  const s = await suscripcion();
  anotar(null);
  if (!s) return;
  await rpc("push_baja", { p_endpoint: s.endpoint }).then(() => {}, () => {});
  await s.unsubscribe().catch(() => false);
}

/** Al abrir: confirma la suscripción de este usuario, o la quita si era de otra persona. */
export async function prepararAvisos(userId: string) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    useAvisos.setState({ estado: esIos && !estaInstalada() ? "instalar" : "no_admite" });
    return;
  }
  if (Notification.permission === "denied") { useAvisos.setState({ estado: "bloqueado" }); return; }
  const g = leer();
  const s = await suscripcion().catch(() => null);
  if (!s || g?.userId !== userId) {
    if (s) await quitar();
    useAvisos.setState({ estado: "apagado", pagos: false });
    return;
  }
  useAvisos.setState({ estado: "activo", pagos: g.pagos });
  if (navigator.onLine) await registrar(s, g).catch(() => {});
}

export async function activarAvisos(userId: string, pagos = false) {
  if ((await Notification.requestPermission()) !== "granted") {
    const negado = Notification.permission === "denied";
    useAvisos.setState({ estado: negado ? "bloqueado" : "apagado" });
    if (negado) throw new Error("El teléfono tiene bloqueados los avisos de FINAMEC. Permítelos en los ajustes de la app");
    return;
  }
  const r = await navigator.serviceWorker.getRegistration();
  if (!r) throw new Error("La app aún se está preparando. Intenta en unos segundos");
  const s = (await r.pushManager.getSubscription()) ?? (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(LLAVE) }));
  await registrar(s, { userId, pagos });
}

export async function apagarAvisos() {
  await quitar();
  useAvisos.setState({ estado: "apagado", pagos: false });
}

/** Número sobre el icono de la app. */
export function ponerInsignia(n: number) {
  const nav = navigator as { setAppBadge?(n: number): Promise<void>; clearAppBadge?(): Promise<void> };
  void (n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {});
}
