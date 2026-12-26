import { useState } from "react";
import { filtraPor } from "@/lib/tarjetaFiltro";
import type { QueryClient } from "@tanstack/react-query";
import type { ContextoPrecarga } from "@/lib/precargar";
import { useQuery, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { rpc } from "@/lib/supabaseQuery";
import { usePaginacion, pageRange, PAGE_SIZE } from "@/hooks/usePaginacion";
import { PaginacionControles } from "@/components/PaginacionControles";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { CalendarCheck, Hash, DollarSign, AlertTriangle } from "lucide-react";
import { cn, $$ } from "@/lib/utils";
const paginaOpts = (empresaId: string, page: number, status = "todas") => queryOptions({
  queryKey: ["promesas-all", empresaId, page, status],
  enabled: !!empresaId,
  placeholderData: keepPreviousData,
  queryFn: async () => {
    const [from, to] = pageRange(page);
    let q = supabase
      .from("promesas_pago")
      .select(`id, fecha_prometida, monto_prometido, notas, status, prestamos!promesas_pago_prestamo_id_fkey ( clientes ( nombre_completo ) )`, { count: "exact" })
      .eq("empresa_id", empresaId);
    if (status !== "todas") q = q.eq("status", status as "Pendiente" | "Vencida");
    const { data, error, count } = await q
      .order("fecha_prometida", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return { rows: data || [], total: count ?? 0 };
  },
});

function usePromesasPagina(empresaId: string, page: number, status: string) {
  return useQuery(paginaOpts(empresaId, page, status));
}

const resumenOpts = (empresaId: string) => queryOptions({
  queryKey: ["promesas-all", empresaId, "resumen"],
  enabled: !!empresaId,
  queryFn: async () => {
    const { data, error } = await rpc<{ total: number; pendientes: number; vencidas: number; monto: number }>("promesas_resumen");
    if (error) throw error;
    return data;
  },
});

function usePromesasResumen(empresaId: string) {
  return useQuery(resumenOpts(empresaId));
}

const statusBadge: Record<string, string> = {
  Pendiente: "bg-warning text-warning-foreground",
  Cumplida: "bg-success text-success-foreground",
  Vencida: "bg-destructive text-destructive-foreground",
  Cancelada: "bg-muted text-muted-foreground",
};

export default function PromesasPage() {
  const { empresaId } = useEmpresa();
  const [status, setStatus] = useState("todas");
  const [page, setPage] = usePaginacion(`${empresaId}|${status}`);
  const { data: pagina, isLoading, isFetching } = usePromesasPagina(empresaId, page, status);
  const { data: resumen, isLoading: loadingResumen } = usePromesasResumen(empresaId);
  const promesas = pagina?.rows || [];

  const totalPromesas = Number(resumen?.total || 0);
  const pendientes = Number(resumen?.pendientes || 0);
  const vencidas = Number(resumen?.vencidas || 0);
  const montoTotal = Number(resumen?.monto || 0);

  const kpis = [
    { label: "Total Promesas", value: String(totalPromesas), filtro: "todas", icon: Hash, accent: "text-primary" },
    { label: "Pendientes", value: String(pendientes), filtro: "Pendiente", icon: CalendarCheck, accent: "text-warning" },
    { label: "Vencidas", value: String(vencidas), filtro: "Vencida", icon: AlertTriangle, accent: "text-destructive" },
    { label: "Monto Prometido", value: $$(montoTotal), filtro: "", icon: DollarSign, accent: "text-success" },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Promesas de Pago</h1>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="bg-card rounded-lg border border-border px-4 py-3 shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)]" {...(k.filtro ? filtraPor(status, k.filtro, "todas", setStatus) : {})}>
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">{k.label}</p>
              <k.icon className={cn("h-4 w-4", k.accent)} />
            </div>
            <p className="kpi-num text-lg font-semibold mt-1">{loadingResumen ? "—" : k.value}</p>
          </div>
        ))}
      </div>

      {/* MOBILE Cards */}
      <div className="md:hidden space-y-2">
        {isLoading ? Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="bg-card rounded-lg border border-border p-4"><Skeleton className="h-4 w-3/4 mb-2" /><Skeleton className="h-3 w-1/2" /></div>
        )) : promesas.length === 0 ? (
          <p className="text-center py-8 text-muted-foreground text-[13px]">No hay promesas de pago</p>
        ) : promesas.map((p) => (
          <div key={p.id} className="bg-card rounded-lg border border-border p-3 shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)]">
            <div className="flex items-start justify-between">
              <div className="min-w-0">
                <p className="font-semibold text-[13px] truncate">{p.prestamos?.clientes?.nombre_completo || "—"}</p>
                <p className="text-[11px] text-muted-foreground">{p.fecha_prometida}</p>
              </div>
              <div className="text-right shrink-0 ml-2">
                <p className="font-bold text-[14px]">{$$(Number(p.monto_prometido))}</p>
                <Badge className={cn("text-[9px]", statusBadge[p.status ?? ""] || "bg-muted text-muted-foreground")}>{p.status}</Badge>
              </div>
            </div>
            {p.notas && <p className="text-[11px] text-muted-foreground mt-1 truncate">{p.notas}</p>}
          </div>
        ))}
      </div>

      {/* DESKTOP Table */}
      <div className="hidden md:block bg-card rounded-lg border border-border overflow-x-auto shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)]">
        <Table>
          <TableHeader>
            <TableRow className="bg-table-header hover:bg-table-header border-b">
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Cliente</TableHead>
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Fecha Prometida</TableHead>
              <TableHead className="text-right text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Monto</TableHead>
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Notas</TableHead>
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Estado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <TableRow key={i}><TableCell colSpan={5} className="px-3 py-3"><Skeleton className="h-4 w-full" /></TableCell></TableRow>
              ))
            ) : promesas.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground text-[13px]">No hay promesas de pago</TableCell></TableRow>
            ) : promesas.map((p) => (
              <TableRow key={p.id} className="border-b border-border/50 transition-colors">
                <TableCell className="font-medium text-[13px] px-3">{p.prestamos?.clientes?.nombre_completo || "—"}</TableCell>
                <TableCell className="text-[13px] px-3">{p.fecha_prometida}</TableCell>
                <TableCell className="text-right font-semibold text-[13px] px-3">{$$(Number(p.monto_prometido))}</TableCell>
                <TableCell className="text-[12px] text-muted-foreground px-3 max-w-[200px] truncate">{p.notas || "—"}</TableCell>
                <TableCell className="px-3">
                  <Badge className={statusBadge[p.status ?? ""] || "bg-muted text-muted-foreground"}>{p.status}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <PaginacionControles page={page} pageSize={PAGE_SIZE} total={pagina?.total} onPageChange={setPage} isFetching={isFetching} />
      </div>
  );
}

/** Consultas que se adelantan al apuntar el menú (ver lib/precargar). */
PromesasPage.precargar = (qc: QueryClient, { empresaId }: ContextoPrecarga) => {
  void qc.prefetchQuery(paginaOpts(empresaId, 0));
  void qc.prefetchQuery(resumenOpts(empresaId));
};
