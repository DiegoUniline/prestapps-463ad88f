/// <reference lib="webworker" />
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] };

// ── App guardada en el equipo ──
// Las respuestas de Supabase (datos financieros) nunca se guardan aquí; solo logotipos y archivos públicos.
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));
registerRoute(
  /^https:\/\/daxhtnqvvyfbsvyktdnk\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
  new CacheFirst({
    cacheName: "supabase-storage-public-cache",
    plugins: [new CacheableResponsePlugin({ statuses: [200] }), new ExpirationPlugin({ maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 60, purgeOnQuotaError: true })],
  }),
);

// ── Versiones ──
// La versión nueva espera a que la app la active (src/lib/pwa.ts), para no recargar a media captura.
// Excepción: quien trae una versión anterior a este esquema, que no sabe activarla, se actualiza de inmediato.
const ESQUEMA = "finamec-esquema-2";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.has(ESQUEMA).then((ya) => (ya ? undefined : self.skipWaiting())));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(Promise.all([caches.open(ESQUEMA), self.clients.claim()]));
});
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") void self.skipWaiting();
});

// ── Avisos con la app cerrada ──
const ventanas = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });
const mostrar = (titulo: string, cuerpo: string, url: string, tag: string, extra: { icon?: string; image?: string; badge?: string } = {}) =>
  self.registration.showNotification(titulo, { body: cuerpo, tag, lang: "es-MX", icon: "/marca/icon-192.png?v=1", badge: "/marca/insignia-96.png?v=1", data: { url }, ...extra } as NotificationOptions);

/** App del cliente: el aviso lleva la inicial y el color de su empresa. */
async function iconoEmpresa(letra: string, color: string): Promise<string | undefined> {
  try {
    const c = new OffscreenCanvas(192, 192), x = c.getContext("2d")!;
    x.fillStyle = color;
    x.fillRect(0, 0, 192, 192);
    x.fillStyle = "#fff";
    x.font = "700 100px system-ui, sans-serif";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText(letra, 96, 104);
    const b = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    return `data:image/png;base64,${btoa(b.reduce((s, n) => s + String.fromCharCode(n), ""))}`;
  } catch { return undefined; } // sin dibujo se usa el icono de siempre
}
/** "/c/empresa" si es de la app de un cliente; "" si es del equipo. */
const zona = (ruta: string) => /^\/c\/[^/?]+/.exec(ruta)?.[0] ?? "";

self.addEventListener("push", (e) => {
  let d: { titulo?: string; mensaje?: string; link?: string; tag?: string; sin_leer?: number; letra?: string; color?: string; imagen?: string } = {};
  try { d = e.data?.json() ?? {}; } catch { /* aviso sin contenido */ }
  e.waitUntil((async () => {
    const icon = d.letra ? await iconoEmpresa(d.letra, d.color || "#161619") : undefined;
    await mostrar(d.titulo || "FINAMEC", d.mensaje || "Tienes un aviso nuevo", d.link || "/dashboard", d.tag || "aviso", { ...(icon && { icon }), ...(d.imagen && { image: d.imagen }) });
    const abiertas = await ventanas();
    abiertas.forEach((v) => v.postMessage({ tipo: "avisos" }));
    // Con la app abierta la insignia la pone la campana, que ya sabe cuáles se leyeron.
    if (!abiertas.length && d.sin_leer) await self.navigator.setAppBadge?.(d.sin_leer).catch(() => {});
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const pedida = new URL(String(e.notification.data?.url || "/dashboard"), self.location.origin);
  const destino = pedida.origin === self.location.origin ? pedida.pathname + pedida.search : "/dashboard";
  e.waitUntil((async () => {
    const v = (await ventanas()).find((w) => zona(new URL(w.url).pathname) === zona(destino));
    if (!v) return void (await self.clients.openWindow(destino));
    await v.focus().catch(() => {});
    v.postMessage({ tipo: "abrir", url: destino });
  })());
});

// ── Volvió la señal (Android) ──
// Subir exige la sesión de la app: si está abierta se le pide; si está cerrada se avisa a la persona.
const pendientes = () => new Promise<number>((ok) => {
  const r = indexedDB.open("finamec");
  r.onupgradeneeded = () => r.transaction?.abort(); // no existe: no hay nada guardado
  r.onerror = () => ok(0);
  r.onsuccess = () => {
    const c = r.result.transaction("cola").objectStore("cola").count();
    c.onsuccess = () => { r.result.close(); ok(c.result); };
    c.onerror = () => { r.result.close(); ok(0); };
  };
});
self.addEventListener("sync", ((e: ExtendableEvent & { tag: string }) => {
  if (e.tag !== "cola") return;
  e.waitUntil((async () => {
    const abiertas = await ventanas();
    if (abiertas.length) return abiertas.forEach((v) => v.postMessage({ tipo: "subir" }));
    const n = await pendientes();
    if (n && Notification.permission === "granted") {
      await mostrar(n === 1 ? "Tienes 1 registro por subir" : `Tienes ${n} registros por subir`, "Ya hay señal. Abre FINAMEC para subirlo.", "/mi-cobranza", "cola");
    }
  })());
}) as EventListener);
