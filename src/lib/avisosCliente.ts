import { suscribir, suscripcion } from "@/lib/avisos";
import { SesionVencida } from "@/lib/appCliente";
import { esIos, estaInstalada } from "@/lib/pwa";
import { supabase } from "@/integrations/supabase/client";
import { rpc } from "@/lib/supabaseQuery";

export interface AvisoCli {
  id: string; tipo: string; titulo: string; mensaje: string; link: string; fecha: string; leido: boolean;
  promo: { id: string; foto: string | null; boton: "prestamo" | "oficina" | "ninguno"; vence: string | null; cerrada: boolean } | null;
}
/** `push` null: este teléfono no recibe avisos. `promos` null: falta que diga si quiere promociones. */
export interface Bandeja { avisos: AvisoCli[]; push: { promos: boolean | null } | null }

export async function cliBandeja(token: string, accion = "ver", datos: Record<string, unknown> = {}): Promise<Bandeja> {
  const { data, error } = await rpc<Bandeja>("cli_bandeja", { p_token: token, p_accion: accion, p_datos: datos });
  if (!error) return data!;
  const codigo = (error as { code?: string }).code;
  if (codigo === "28000") throw new SesionVencida(error.message);
  throw new Error(codigo === "P0001" ? error.message : "No se pudo completar. Revisa tu conexión e intenta otra vez.");
}

export const fotoPromo = (ruta: string) => supabase.storage.from("promos").getPublicUrl(ruta).data.publicUrl;

export type Equipo = "listo" | "instalar" | "bloqueado" | "no_admite";
/** Si este teléfono puede recibir avisos. En iPhone solo desde la pantalla de inicio. */
export function equipo(): Equipo {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return esIos && !estaInstalada() ? "instalar" : "no_admite";
  return Notification.permission === "denied" ? "bloqueado" : "listo";
}

const LOCAL = (slug: string) => `cli_avisos_${slug}`;
const recordar = (slug: string, endpoint: string | null) => { try { if (endpoint) localStorage.setItem(LOCAL(slug), endpoint); else localStorage.removeItem(LOCAL(slug)); } catch { /* sin espacio */ } };
const recordado = (slug: string) => { try { return localStorage.getItem(LOCAL(slug)); } catch { return null; } };
export const olvidarEquipo = (slug: string) => recordar(slug, null);

async function registrar(slug: string, token: string, s: PushSubscription) {
  const { endpoint, keys } = s.toJSON();
  const b = await cliBandeja(token, "activar", { endpoint, p256dh: keys?.p256dh, auth: keys?.auth });
  recordar(slug, endpoint!);
  return b;
}

/** Pide el permiso del teléfono. Devuelve null si la persona no lo dio. */
export async function activarCliente(slug: string, token: string): Promise<Bandeja | null> {
  if ((await Notification.requestPermission()) !== "granted") return null;
  return registrar(slug, token, await suscribir());
}

export async function apagarCliente(slug: string, token: string) {
  const b = await cliBandeja(token, "apagar");
  recordar(slug, null);
  return b; // la suscripción del navegador se queda: puede usarla otra empresa o el equipo
}

/** Vuelve a dar de alta el equipo si ya los tenía activos y el navegador cambió su dirección. */
export async function confirmarEquipo(slug: string, token: string, actual: () => Bandeja | undefined): Promise<Bandeja | null> {
  const antes = recordado(slug);
  if (!antes || equipo() !== "listo" || Notification.permission !== "granted") return null;
  try {
    const s = (await suscripcion()) ?? (await suscribir());
    return s.endpoint === antes && actual()?.push ? null : await registrar(slug, token, s);
  } catch { return null; }
}
