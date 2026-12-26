// Compatibility layer — bridges old Context API to Zustand stores
// Import this wherever useAuth() from AuthContext was used

import { useCola } from "@/lib/cola";
import { useAuthStore } from "@/stores/authStore";

/** Salir a mano. Lo pendiente se conserva en el teléfono, pero solo se sube al volver a entrar. */
async function salir() {
  const n = useCola.getState().items.length;
  if (!navigator.onLine && !confirm("Sin conexión no podrás volver a entrar. ¿Cerrar sesión?")) return;
  if (n && !confirm(`Tienes ${n} ${n === 1 ? "registro" : "registros"} sin subir. Se subirán cuando vuelvas a entrar en este teléfono. ¿Cerrar sesión?`)) return;
  await useAuthStore.getState().signOut();
}

export function useAuth() {
  const session = useAuthStore((s) => s.session);
  const user = useAuthStore((s) => s.user);
  const loading = useAuthStore((s) => s.loading);
  return { session, user, loading, signOut: salir };
}
