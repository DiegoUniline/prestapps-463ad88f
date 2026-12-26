import type { QueryClient } from "@tanstack/react-query";
import { refrescarCobranzaPrestamo } from "@/lib/refrescarCobranza";

/**
 * Invalidate ALL finance-related queries so balances, kardex, movimientos,
 * cobradores, prestamos, etc. stay in sync after any financial mutation.
 *
 * Call this after: pagos, anulaciones, edición de pagos, desembolsos,
 * gastos, traspasos, liquidaciones, comisiones, etc.
 *
 * Uses the default refetchType ("active"): only mounted queries refetch now;
 * inactive ones are marked stale and refetch when their screen mounts again
 * (no query in the app disables refetchOnMount). Refetching every cached
 * finance query ("all") re-downloaded whole tables after each payment.
 */
export function invalidateFinanceQueries(
  queryClient: QueryClient,
  opts?: { prestamoId?: string | string[] }
) {
  const prestamos = [opts?.prestamoId ?? []].flat();
  // Cajas & kardex (all 4 keys + related)
  queryClient.invalidateQueries({ queryKey: ["cajas-all"] });
  queryClient.invalidateQueries({ queryKey: ["cajas-page"] });
  queryClient.invalidateQueries({ queryKey: ["cajas-options"] });
  queryClient.invalidateQueries({ queryKey: ["prestamos-by-caja"] });
  queryClient.invalidateQueries({ queryKey: ["kardex-all"] });
  queryClient.invalidateQueries({ queryKey: ["caja-kardex"] });
  queryClient.invalidateQueries({ queryKey: ["caja-detalle"] });
  queryClient.invalidateQueries({ queryKey: ["movimientos-all"] });
  queryClient.invalidateQueries({ queryKey: ["caja-saldo-real"] });
  queryClient.invalidateQueries({ queryKey: ["caja-stats"] });
  queryClient.invalidateQueries({ queryKey: ["caja-flujo-real"] });
  queryClient.invalidateQueries({ queryKey: ["caja-prestamos-source"] });
  queryClient.invalidateQueries({ queryKey: ["caja-pagos-source"] });
  queryClient.invalidateQueries({ queryKey: ["caja-transferencias-source"] });

  // Cobradores & liquidaciones
  queryClient.invalidateQueries({ queryKey: ["cobradores"] });
  queryClient.invalidateQueries({ queryKey: ["profiles-cobradores"] });
  queryClient.invalidateQueries({ queryKey: ["liquidaciones"] });
  queryClient.invalidateQueries({ queryKey: ["cortes"] });

  // Préstamos
  queryClient.invalidateQueries({ queryKey: ["prestamos-list"] });
  queryClient.invalidateQueries({ queryKey: ["prestamos-list-v2"] });

  // Gastos & comisiones
  queryClient.invalidateQueries({ queryKey: ["gastos"] });
  queryClient.invalidateQueries({ queryKey: ["comisiones-pagadas"] });

  // Pagos globales
  queryClient.invalidateQueries({ queryKey: ["pagos-all"] });
  queryClient.invalidateQueries({ queryKey: ["cobranza-diaria"] });
  queryClient.invalidateQueries({ queryKey: ["cobrador-pagos"] });
  queryClient.invalidateQueries({ queryKey: ["cobrador-resumen-semanal"] });
  queryClient.invalidateQueries({ queryKey: ["cobrador-perfil"] });
  prestamos.forEach((id) => refrescarCobranzaPrestamo(queryClient, id));
  if (!prestamos.length) {
    queryClient.invalidateQueries({ queryKey: ["cobrador-cobranza"] });
    queryClient.invalidateQueries({ queryKey: ["ruta-hoy"] });
    queryClient.invalidateQueries({ queryKey: ["mi-jornada"] });
  }
  queryClient.invalidateQueries({ queryKey: ["cobranza-cuentas"] });
  queryClient.invalidateQueries({ queryKey: ["cobranza-pagos-cliente"] });
  queryClient.invalidateQueries({ queryKey: ["cliente-creditos"] });
  queryClient.invalidateQueries({ queryKey: ["riesgo"] });

  // Per-prestamo if provided
  for (const id of prestamos) {
    queryClient.invalidateQueries({ queryKey: ["amortizacion", id] });
    queryClient.invalidateQueries({ queryKey: ["pagos", id] });
    queryClient.invalidateQueries({ queryKey: ["prestamo-detalle", id] });
  }
}
