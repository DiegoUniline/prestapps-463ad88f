import type { QueryClient } from "@tanstack/react-query";
import { refrescarRutaPrestamo } from "@/lib/ruta";
import { rpc } from "@/lib/supabaseQuery";
import type { CuotaCobrador } from "@/pages/cobrador-view/types";

/** Lista con las cuotas de un préstamo cambiadas por las nuevas, en el orden del servidor. */
export function reemplazarPrestamo(lista: CuotaCobrador[], prestamoId: string, nuevas: CuotaCobrador[]): CuotaCobrador[] {
  return [...lista.filter((c) => c.prestamoId !== prestamoId), ...nuevas]
    .sort((a, b) => a.fechaVencimiento.localeCompare(b.fechaVencimiento) || a.numCuota - b.numCuota);
}

/**
 * Pone al día un solo préstamo en las listas de cobranza ya descargadas, sin volver a bajarlas.
 * Si no hay respuesta, se marca la lista para descargarse completa.
 */
export function refrescarCobranzaPrestamo(queryClient: QueryClient, prestamoId: string) {
  refrescarRutaPrestamo(queryClient, prestamoId);
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ["cobrador-cobranza"] })) {
    const { queryKey } = query;
    // Sin datos, ya marcada o fuera de pantalla: se descarga completa cuando toque.
    if (!query.state.data || query.state.isInvalidated || query.state.fetchStatus !== "idle" || !query.isActive()) {
      void queryClient.invalidateQueries({ queryKey, exact: true });
      continue;
    }
    const [, p_desde, p_hasta, , p_cobrador] = queryKey;
    void Promise.resolve(rpc<CuotaCobrador[]>("cobrador_cobranza", { p_desde, p_hasta, p_cobrador, p_prestamo: prestamoId })).then(
      ({ data, error }) => {
        if (error || !data) throw error ?? new Error("Sin respuesta");
        queryClient.setQueryData<CuotaCobrador[]>(queryKey, (lista) => lista && reemplazarPrestamo(lista, prestamoId, data));
      },
    ).catch(() => queryClient.invalidateQueries({ queryKey, exact: true }));
  }
}
