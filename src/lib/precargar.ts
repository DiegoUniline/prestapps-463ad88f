import type { ComponentType } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/authStore";
import { useEmpresaStore } from "@/stores/empresaStore";

/** Contexto con el que una pantalla adelanta sus consultas (mismas claves que usa al montarse). */
export interface ContextoPrecarga {
  empresaId: string;
  userId: string;
  role: "admin" | "supervisor" | "cobrador";
  rutaIds: string[];
  cobradorId: string | null;
}

/** Una pantalla puede declarar `Pagina.precargar`: consultas que se piden al apuntar su enlace en el menú. */
export type PaginaPrecargable = ComponentType & { precargar?: (qc: QueryClient, ctx: ContextoPrecarga) => void };

const PAGINAS: Record<string, () => Promise<{ default: PaginaPrecargable }>> = {
  "/dashboard": () => import("@/pages/DashboardPage"),
  "/cobranza": () => import("@/pages/CobranzaDiariaPage"),
  "/mi-cobranza": () => import("@/pages/CobradorViewPage"),
  "/prestamos": () => import("@/pages/PrestamosPage"),
  "/pagos": () => import("@/pages/PagosPage"),
  "/promesas": () => import("@/pages/PromesasPage"),
  "/clientes": () => import("@/pages/ClientesPage"),
  "/cajas": () => import("@/pages/CajasPage"),
  "/rutas": () => import("@/pages/RutasPage"),
  "/usuarios": () => import("@/pages/UsuariosPage"),
};

/** Con el cursor se espera un momento: así recorrer el menú no dispara una consulta por renglón. */
const ESPERA_CURSOR_MS = 80;

function precargar(qc: QueryClient, ruta: string) {
  const pagina = PAGINAS[ruta];
  const { user, role, roleLoading, rutaIds, cobradorId } = useAuthStore.getState();
  const { empresaId, listaPara } = useEmpresaStore.getState();
  if (!pagina || !user || roleLoading || listaPara !== user.id || window.location.pathname === ruta) return;
  // El inicio de supervisores y cobradores redirige a otra pantalla.
  if (ruta === "/dashboard" && role !== "admin") return;
  pagina()
    .then((m) => m.default.precargar?.(qc, { empresaId, userId: user.id, role, rutaIds, cobradorId }))
    .catch(() => { /* sin red: la pantalla lo reintenta al abrirse */ });
}

function rutaDe(e: Event): string | null {
  const el = (e.target as Element | null)?.closest?.("a[href^='/'],[data-ruta]");
  const destino = el?.getAttribute("data-ruta") ?? el?.getAttribute("href");
  return destino ? destino.split("?")[0] : null;
}

/** Adelanta la pantalla al apuntar (computadora) o tocar (celular) un enlace del menú. */
export function iniciarPrecarga(qc: QueryClient): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alApuntar = (e: PointerEvent) => {
    clearTimeout(timer);
    if (e.pointerType !== "mouse") return;
    const ruta = rutaDe(e);
    if (ruta) timer = setTimeout(() => precargar(qc, ruta), ESPERA_CURSOR_MS);
  };
  const alTocar = (e: PointerEvent) => {
    const ruta = rutaDe(e);
    if (ruta) { clearTimeout(timer); precargar(qc, ruta); }
  };
  document.addEventListener("pointerover", alApuntar, { passive: true });
  document.addEventListener("pointerdown", alTocar, { passive: true });
  return () => {
    clearTimeout(timer);
    document.removeEventListener("pointerover", alApuntar);
    document.removeEventListener("pointerdown", alTocar);
  };
}
