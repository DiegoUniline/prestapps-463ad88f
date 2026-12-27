import type { Session } from "@supabase/supabase-js";
import { puente } from "@/lib/puente";

const CLAVE = `sb-${new URL(import.meta.env.VITE_SUPABASE_URL || "http://local").hostname.split(".")[0]}-auth-token`;

/**
 * Sesión guardada en el equipo aunque ya haya vencido. Sin señal no se puede renovar y supabase-js responde
 * "sin sesión"; si el servidor la rechaza de verdad, la borra y aquí ya no aparece.
 */
export function sesionGuardada(): Session | null {
  try {
    const s = JSON.parse((puente()?.sesion ?? localStorage).getItem(CLAVE) || "null") as Session | null;
    return s?.user?.id && s.refresh_token ? s : null;
  } catch {
    return null;
  }
}

export function olvidarSesion() {
  try { (puente()?.sesion ?? localStorage).removeItem(CLAVE); } catch { /* sin almacenamiento */ }
}
