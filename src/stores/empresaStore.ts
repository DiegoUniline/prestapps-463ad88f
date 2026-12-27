import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";
import { cargarArranque } from "@/lib/arranque";
import { alEntrar } from "@/lib/faceId";
import { sesionGuardada } from "@/lib/sesion";
import { setCurrencySymbol } from "@/lib/utils";

interface Empresa {
  id: string;
  nombre: string;
  moneda_simbolo?: string;
  moneda_codigo?: string;
  activa?: boolean;
  dias_por_vencer?: number;
  corte_dia_semana?: number;
  corte_color_cobrado?: string;
}

interface EmpresaState {
  empresaId: string;
  empresaNombre: string;
  monedaSimbolo: string;
  monedaCodigo: string;
  empresas: Empresa[];
  loading: boolean;
  _profileLoadedFor: string | null;
  /** Usuario para el que ya se conoce la empresa. */
  listaPara: string | null;

  setEmpresaId: (id: string) => Promise<void>;
  recargarEmpresas: () => Promise<void>;
  initialize: () => () => void;
}

const DEFAULT_EMPRESA = "00000000-0000-0000-0000-000000000001";
const SESION_KEY = "empresa_sesion";
const COLUMNAS = "id, nombre, moneda_simbolo, moneda_codigo, activa, dias_por_vencer, corte_dia_semana, corte_color_cobrado";

interface Sesion { userId: string; empresaId: string; empresas: Empresa[] }

function leerSesion(userId: string): Sesion | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESION_KEY) || "null") as Sesion | null;
    return s?.userId === userId && s.empresaId && Array.isArray(s.empresas) ? s : null;
  } catch {
    return null;
  }
}

function guardarSesion(s: Sesion) {
  try { localStorage.setItem(SESION_KEY, JSON.stringify(s)); } catch { /* sin espacio */ }
}

const visibles = (lista: Empresa[], empresaId: string) => lista.filter((e) => e.activa || e.id === empresaId);

function datosEmpresa(empresaId: string, empresas: Empresa[]) {
  const e = empresas.find((x) => x.id === empresaId);
  const monedaSimbolo = e?.moneda_simbolo || "$";
  setCurrencySymbol(monedaSimbolo);
  return { empresaId, empresas, empresaNombre: e?.nombre || "Empresa", monedaSimbolo, monedaCodigo: e?.moneda_codigo || "USD" };
}

export const EMPRESA_SWITCHED_EVENT = "empresa-switched";

export const useEmpresaStore = create<EmpresaState>((set, get) => ({
  empresaId: localStorage.getItem("empresa_id") || DEFAULT_EMPRESA,
  empresaNombre: "Empresa",
  monedaSimbolo: "$",
  monedaCodigo: "USD",
  empresas: [],
  loading: true,
  _profileLoadedFor: null,
  listaPara: null,

  setEmpresaId: async (id: string) => {
    localStorage.setItem("empresa_id", id);
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      await supabase.rpc("switch_empresa", { p_empresa_id: id });
    }
    set(datosEmpresa(id, get().empresas));
    if (session?.user) guardarSesion({ userId: session.user.id, empresaId: id, empresas: get().empresas });
    // Limpia la caché de React Query del tenant anterior (ver useEmpresaSwitchReset).
    // setTimeout: deja que React re-renderice con el nuevo empresaId antes de limpiar.
    if (typeof window !== "undefined") {
      setTimeout(() => window.dispatchEvent(new CustomEvent(EMPRESA_SWITCHED_EVENT, { detail: { empresaId: id } })), 0);
    }
  },

  recargarEmpresas: async () => {
    const { data } = await supabase.from("empresas").select(COLUMNAS).order("nombre");
    if (!data) return;
    const empresaId = get().empresaId;
    const empresas = visibles(data as Empresa[], empresaId);
    set(datosEmpresa(empresaId, empresas));
    const userId = get().listaPara;
    if (userId) guardarSesion({ userId, empresaId, empresas });
  },

  initialize: () => {
    // RLS: la lista de empresas solo es visible con sesión iniciada.
    const loadProfile = async (userId: string) => {
      if (get()._profileLoadedFor === userId) return;
      set({ _profileLoadedFor: userId });
      // Arranque inmediato con lo último conocido de este mismo usuario; se confirma en segundo plano.
      const previa = leerSesion(userId);
      if (previa) set({ ...datosEmpresa(previa.empresaId, previa.empresas), listaPara: userId, loading: false });
      try {
        const cambio = get().empresaId;
        const a = await cargarArranque(userId);
        // Cambió de usuario o de empresa mientras cargaba: esta respuesta ya no aplica.
        if (get()._profileLoadedFor !== userId || get().empresaId !== cambio) return;
        const empresaId = a.empresa_id || get().empresaId;
        const empresas = visibles(a.empresas as unknown as Empresa[], empresaId);
        localStorage.setItem("empresa_id", empresaId);
        set(datosEmpresa(empresaId, empresas));
        guardarSesion({ userId, empresaId, empresas });
      } catch {
        if (get()._profileLoadedFor === userId) set({ _profileLoadedFor: null });
      } finally {
        set({ listaPara: userId, loading: false });
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nueva) => {
      const session = nueva ?? (event === "SIGNED_OUT" ? null : sesionGuardada());
      if (session?.user) {
        setTimeout(() => loadProfile(session.user.id), 0);
      } else {
        set({ _profileLoadedFor: null, listaPara: null, empresas: [], loading: false });
      }
    });

    const retomar = () => { const s = sesionGuardada(); if (s) void loadProfile(s.user.id); };
    retomar();
    alEntrar.add(retomar);

    supabase.auth.getSession().then(({ data }) => {
      const session = data.session ?? sesionGuardada();
      if (session?.user) loadProfile(session.user.id);
      else set({ loading: false });
    });

    return () => { alEntrar.delete(retomar); subscription.unsubscribe(); };
  },
}));

/** Configuración de la empresa activa (ya cargada al iniciar; no consulta). */
export function useEmpresaActual(): Empresa | undefined {
  return useEmpresaStore((s) => s.empresas.find((e) => e.id === s.empresaId));
}
