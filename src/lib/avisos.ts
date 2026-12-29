import { create } from "zustand";
import { rpc } from "@/lib/supabaseQuery";
import { puente } from "@/lib/puente";
import { esIos, estaInstalada } from "@/lib/pwa";

/** Llave pública de los avisos; su pareja privada es el secreto VAPID_KEYS de la función push-avisos. */
const LLAVE = "BL8RHD0mrhHqGoEMp_reey01Mp_euH01Ioh0Au9EFtpwJdEoyLSobIH3JL2w_6QOVgdXhXn5xx1rGYaLCmAZ7-k";
const LOCAL = "avisos_equipo";

type Estado = "cargando" | "no_admite" | "instalar" | "bloqueado" | "apagado" | "activo";
export const useAvisos = create<{ estado: Estado; pagos: boolean }>(() => ({ estado: "cargando", pagos: false }));

interface Guardado { userId: string; pagos: boolean }
const leer = (): Guardado | null => { try { return JSON.parse(localStorage.getItem(LOCAL) || "null"); } catch { return null; } };
const anotar = (g: Guardado | null) => { try { if (g) localStorage.setItem(LOCAL, JSON.stringify(g)); else localStorage.removeItem(LOCAL); } catch { /* sin espacio */ } };

export const suscripcion = async () => (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription() ?? null;
const bytes = (b: string) => Uint8Array.from(atob(b.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Con el permiso ya dado, la dirección de avisos de este navegador. */
export async function suscribir(): Promise<PushSubscription> {
  const r = await navigator.serviceWorker.getRegistration();
  if (!r) throw new Error("La app aún se está preparando. Intenta en unos segundos");
  return (await r.pushManager.getSubscription()) ?? (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(LLAVE) }));
}

async function registrar(s: PushSubscription, g: Guardado) {
  const { endpoint, keys } = s.toJSON();
  const { error } = await rpc("push_suscribir", { p_endpoint: endpoint, p_p256dh: keys?.p256dh, p_auth: keys?.auth, p_pagos: g.pagos });
  if (error) throw new Error(error.message);
  anotar(g);
  useAvisos.setState({ estado: "activo", pagos: g.pagos });
}

// ── App del teléfono: avisos de Apple o de Google en vez de los del navegador ──
/** Igual que en push_suscribir_app. */
const destino = (token: string) => (/^[0-9a-f]+$/.test(token) ? "https://api.push.apple.com/3/device/" : "https://fcm.googleapis.com/v1/") + token;
const EN_APP = "avisos_app", TOKEN_APP = "avisos_token";
/** Cada persona que usa este teléfono conserva su preferencia aunque cierre sesión. */
const preferencias = (): Record<string, { pagos: boolean }> => { try { return JSON.parse(localStorage.getItem(EN_APP) || "{}"); } catch { return {}; } };
const preferir = (userId: string, p: { pagos: boolean } | null) => {
  const { [userId]: _, ...otras } = preferencias();
  try { localStorage.setItem(EN_APP, JSON.stringify(p ? { ...otras, [userId]: p } : otras)); } catch { /* sin espacio */ }
};
async function registrarApp(userId: string, pagos: boolean) {
  const token = await puente()!.avisos.token();
  const { error } = await rpc("push_suscribir_app", { p_token: token, p_pagos: pagos });
  if (error) throw new Error(error.message);
  try { localStorage.setItem(TOKEN_APP, token); } catch { /* sin espacio */ }
  preferir(userId, { pagos });
  useAvisos.setState({ estado: "activo", pagos });
}
async function prepararApp(userId: string) {
  const permiso = await puente()!.avisos.permiso();
  if (permiso === "denied") { useAvisos.setState({ estado: "bloqueado" }); return; }
  const p = preferencias()[userId];
  if (!p || permiso !== "granted") { useAvisos.setState({ estado: "apagado", pagos: false }); return; }
  useAvisos.setState({ estado: "activo", pagos: p.pagos });
  if (navigator.onLine) await registrarApp(userId, p.pagos).catch(() => {});
}
async function quitarApp() {
  const token = localStorage.getItem(TOKEN_APP);
  if (!token) return;
  localStorage.removeItem(TOKEN_APP);
  await rpc("push_baja", { p_endpoint: destino(token) }).then(() => {}, () => {});
}

async function quitar() {
  if (puente()) return quitarApp();
  const s = await suscripcion();
  anotar(null);
  if (!s) return;
  await rpc("push_baja", { p_endpoint: s.endpoint }).then(() => {}, () => {});
  await s.unsubscribe().catch(() => false);
}

/** Al abrir: confirma la suscripción de este usuario, o la quita si era de otra persona. */
export async function prepararAvisos(userId: string) {
  if (puente()) return prepararApp(userId);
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
  const app = puente();
  if (app) {
    if ((await app.avisos.permiso(true)) === "granted") return registrarApp(userId, pagos);
    useAvisos.setState({ estado: "bloqueado" });
    throw new Error(`Permite los avisos en Ajustes de tu ${app.equipo}, FINAMEC`);
  }
  if ((await Notification.requestPermission()) !== "granted") {
    const negado = Notification.permission === "denied";
    useAvisos.setState({ estado: negado ? "bloqueado" : "apagado" });
    if (negado) throw new Error("El teléfono tiene bloqueados los avisos de FINAMEC. Permítelos en los ajustes de la app");
    return;
  }
  await registrar(await suscribir(), { userId, pagos });
}

/** `userId`: la persona los apagó con el botón. Sin él, solo sale de este equipo y al volver a entrar se encienden. */
export async function apagarAvisos(userId?: string) {
  if (userId) preferir(userId, null);
  await quitar();
  useAvisos.setState({ estado: "apagado", pagos: false });
}

/** Número sobre el icono de la app. */
export function ponerInsignia(n: number) {
  const app = puente();
  if (app) { app.avisos.insignia(n); return; }
  const nav = navigator as { setAppBadge?(n: number): Promise<void>; clearAppBadge?(): Promise<void> };
  void (n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {});
}
