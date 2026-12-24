import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";
import { setCurrencySymbol } from "@/lib/utils";

interface Empresa {
  id: string;
  nombre: string;
  moneda_simbolo?: string;
  moneda_codigo?: string;
}

interface EmpresaState {
  empresaId: string;
  empresaNombre: string;
  monedaSimbolo: string;
  monedaCodigo: string;
  empresas: Empresa[];
  loading: boolean;
  _profileLoadedFor: string | null;

  setEmpresaId: (id: string) => Promise<void>;
  initialize: () => () => void;
}

const DEFAULT_EMPRESA = "00000000-0000-0000-0000-000000000001";
export const EMPRESA_SWITCHED_EVENT = "empresa-switched";

export const useEmpresaStore = create<EmpresaState>((set, get) => ({
  empresaId: localStorage.getItem("empresa_id") || DEFAULT_EMPRESA,
  empresaNombre: "Empresa",
  monedaSimbolo: "$",
  monedaCodigo: "USD",
  empresas: [],
  loading: true,
  _profileLoadedFor: null,

  setEmpresaId: async (id: string) => {
    localStorage.setItem("empresa_id", id);
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      await supabase.rpc("switch_empresa", { p_empresa_id: id });
    }
    const empresa = get().empresas.find((e) => e.id === id);
    const simbolo = empresa?.moneda_simbolo || "$";
    setCurrencySymbol(simbolo);
    set({
      empresaId: id,
      empresaNombre: empresa?.nombre || "Empresa",
      monedaSimbolo: simbolo,
    });
    // Limpia la caché de React Query del tenant anterior (ver useEmpresaSwitchReset).
    // setTimeout: deja que React re-renderice con el nuevo empresaId antes de limpiar.
    if (typeof window !== "undefined") {
      setTimeout(() => window.dispatchEvent(new CustomEvent(EMPRESA_SWITCHED_EVENT, { detail: { empresaId: id } })), 0);
    }
  },

  initialize: () => {
    // RLS: la lista de empresas solo es visible con sesión iniciada.
    const loadProfile = async (userId: string) => {
      if (get()._profileLoadedFor === userId) return;
      set({ _profileLoadedFor: userId, loading: true });
      try {
        const [{ data: profile }, { data }] = await Promise.all([
          supabase.from("profiles").select("empresa_id").eq("id", userId).single(),
          supabase
            .from("empresas")
            .select("id, nombre, moneda_simbolo, moneda_codigo")
            .eq("activa", true)
            .order("nombre"),
        ]);
        if (get()._profileLoadedFor !== userId) return;
        const empresas: Empresa[] = data || [];
        const empresaId = profile?.empresa_id || get().empresaId;
        const empresa = empresas.find((e) => e.id === empresaId);
        const simbolo = empresa?.moneda_simbolo || "$";
        setCurrencySymbol(simbolo);
        if (profile?.empresa_id) localStorage.setItem("empresa_id", profile.empresa_id);
        set({
          empresas,
          empresaId,
          empresaNombre: empresa?.nombre || "Empresa",
          monedaSimbolo: simbolo,
          monedaCodigo: empresa?.moneda_codigo || "USD",
        });
      } catch {
        if (get()._profileLoadedFor === userId) set({ _profileLoadedFor: null });
      } finally {
        set({ loading: false });
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        setTimeout(() => loadProfile(session.user.id), 0);
      } else {
        set({ _profileLoadedFor: null, empresas: [], loading: false });
      }
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) loadProfile(session.user.id);
      else set({ loading: false });
    });

    return () => subscription.unsubscribe();
  },
}));
