import { apagarAvisos, ponerInsignia } from "@/lib/avisos";
import { create } from "zustand";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { cargarArranque, olvidarArranque } from "@/lib/arranque";
import { bloquear, olvidarPin } from "@/lib/boveda";
import { abrirCandado, alEntrar, cerrarCandado, marcarSalida, useFaceId } from "@/lib/faceId";
import { puente } from "@/lib/puente";
import { olvidarSesion, sesionGuardada } from "@/lib/sesion";

type AppRole = "admin" | "supervisor" | "cobrador";

interface AuthState {
  session: Session | null;
  user: User | null;
  loading: boolean;
  role: AppRole;
  roleLoading: boolean;
  /** El servidor ya confirmó el rol (o no respondió); antes puede ser el último conocido. */
  rolConfirmado: boolean;
  profileId: string | null;
  cobradorId: string | null;
  rutaIds: string[];
  inactivityTimer: ReturnType<typeof setTimeout> | null;
  _roleFetchedFor: string | null; // track which user we already fetched role for

  initialize: () => () => void;
  signOut: () => Promise<void>;
  fetchRole: (userId: string) => Promise<void>;
  resetInactivityTimer: () => void;
}

interface RolSesion { role: AppRole; cobradorId: string | null; rutaIds: string[] }
const ROL_KEY = "rol_sesion";

function leerRol(userId: string): RolSesion | null {
  try {
    const s = JSON.parse(localStorage.getItem(ROL_KEY) || "null") as (RolSesion & { userId: string }) | null;
    if (s?.userId !== userId || !["admin", "supervisor", "cobrador"].includes(s.role) || !Array.isArray(s.rutaIds)) return null;
    return { role: s.role, cobradorId: s.cobradorId ?? null, rutaIds: s.rutaIds };
  } catch {
    return null;
  }
}

function guardarRol(userId: string, rol: RolSesion) {
  try { localStorage.setItem(ROL_KEY, JSON.stringify({ userId, ...rol })); } catch { /* sin espacio */ }
}

const INACTIVITY_TIMEOUT = 30 * 60 * 1000; // 30 minutes

export const useAuthStore = create<AuthState>((set, get) => ({
  session: null,
  user: null,
  loading: true,
  role: "admin",
  roleLoading: true,
  rolConfirmado: false,
  profileId: null,
  cobradorId: null,
  rutaIds: [],
  inactivityTimer: null,
  _roleFetchedFor: null,

  initialize: () => {
    // Sin señal la sesión no se puede renovar: se abre con la guardada en vez de pedir la contraseña.
    const retomar = () => {
      const previa = sesionGuardada();
      if (!previa) return;
      set({ session: previa, user: previa.user, loading: false });
      void get().fetchRole(previa.user.id);
      get().resetInactivityTimer();
    };
    retomar();
    // Si ya venció, aquí se renueva; si el servidor la rechaza, llega SIGNED_OUT y vuelve a la entrada.
    const entrar = () => { retomar(); void supabase.auth.getSession(); };
    alEntrar.add(entrar);
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, nueva) => {
        const session = nueva ?? (event === "SIGNED_OUT" ? null : sesionGuardada());
        set({ session, user: session?.user ?? null, loading: false });
        if (session?.user) {
          // Only fetch role if not already fetched for this user
          if (get()._roleFetchedFor !== session.user.id) {
            setTimeout(() => get().fetchRole(session.user.id), 0);
          }
          get().resetInactivityTimer();
        } else {
          olvidarArranque();
          set({ role: "admin", roleLoading: false, cobradorId: null, rutaIds: [], _roleFetchedFor: null });
        }
      }
    );

    supabase.auth.getSession().then(({ data }) => {
      const session = data.session ?? sesionGuardada();
      set({ session, user: session?.user ?? null, loading: false });
      if (session?.user) {
        if (get()._roleFetchedFor !== session.user.id) {
          get().fetchRole(session.user.id);
        }
        get().resetInactivityTimer();
      } else {
        set({ roleLoading: false });
      }
    });

    // Activity listeners for inactivity timeout
    const events = ["mousedown", "keydown", "touchstart", "scroll"] as const;
    const handler = () => get().resetInactivityTimer();
    events.forEach((e) => document.addEventListener(e, handler, { passive: true }));

    return () => {
      alEntrar.delete(entrar);
      subscription.unsubscribe();
      events.forEach((e) => document.removeEventListener(e, handler));
      const timer = get().inactivityTimer;
      if (timer) clearTimeout(timer);
    };
  },

  signOut: async () => {
    marcarSalida();
    const timer = get().inactivityTimer;
    if (timer) clearTimeout(timer);
    const userId = get().user?.id;
    if (userId) await olvidarPin(userId);
    // Con la sesión aún vigente.
    if (userId) await Promise.race([apagarAvisos().catch(() => {}), new Promise((ok) => setTimeout(ok, 3000))]);
    ponerInsignia(0);
    set({ session: null, user: null, role: "admin", roleLoading: false, cobradorId: null, rutaIds: [], inactivityTimer: null, _roleFetchedFor: null });
    const app = puente();
    if (app && userId && useFaceId.getState().recordada?.userId === userId) {
      // Como en la app del banco: sale, y la siguiente vez entra con la cara.
      await app.sesion.soltar().catch(() => {});
      olvidarArranque();
      abrirCandado();
      return;
    }
    try {
      // Solo este equipo: el valor de fábrica cierra la sesión en todos.
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Already cleared state above
    }
    olvidarSesion();
    abrirCandado();
  },

  fetchRole: async (userId: string) => {
    // Deduplicate: skip if already fetched/fetching for this user
    if (get()._roleFetchedFor === userId) return;
    // Abre con el último rol conocido de este mismo usuario y lo confirma en segundo plano (el control real es RLS).
    const previo = leerRol(userId);
    set({ ...(previo ? { ...previo, profileId: userId } : {}), roleLoading: !previo, rolConfirmado: false, _roleFetchedFor: userId });
    try {
      const a = await cargarArranque(userId);
      if (get()._roleFetchedFor !== userId) return;
      const role: AppRole = a.roles.includes("admin")
        ? "admin"
        : a.roles.includes("supervisor")
        ? "supervisor"
        : a.roles.includes("cobrador")
        ? "cobrador"
        : "admin";
      const rol: RolSesion = {
        role,
        cobradorId: role === "cobrador" ? a.cobrador_id : null,
        rutaIds: role === "cobrador" ? a.rutas_cobrador : role === "supervisor" ? a.rutas_supervisor : [],
      };
      guardarRol(userId, rol);
      // Sin cambios no se toca el estado: evita repintar y volver a consultar.
      if (previo && JSON.stringify(previo) === JSON.stringify(rol)) return set({ rolConfirmado: true });
      set({ ...rol, profileId: userId, roleLoading: false, rolConfirmado: true });
    } catch {
      if (get()._roleFetchedFor === userId) set({ ...(previo ? {} : { role: "admin" as const }), roleLoading: false, rolConfirmado: true });
    }
  },

  resetInactivityTimer: () => {
    const prev = get().inactivityTimer;
    if (prev) clearTimeout(prev);
    if (!get().user) return;

    const timer = setTimeout(() => {
      // La sesión se recuerda hasta que la persona sale o le bloquean el equipo; quien tiene PIN lo vuelve a escribir.
      if (!get().user) return;
      bloquear();
      cerrarCandado();
    }, INACTIVITY_TIMEOUT);
    set({ inactivityTimer: timer });
  },
}));
