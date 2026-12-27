import { useState } from "react";
import { filtraPor } from "@/lib/tarjetaFiltro";
import type { QueryClient } from "@tanstack/react-query";
import type { ContextoPrecarga } from "@/lib/precargar";
import { useQuery, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { COLOR_SITUACION, cuando, promesas } from "@/lib/promesas";
import { rpc } from "@/lib/supabaseQuery";
import { usePaginacion, PAGE_SIZE } from "@/hooks/usePaginacion";
import { PaginacionControles } from "@/components/PaginacionControles";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, CalendarCheck, CircleCheck, DollarSign } from "lucide-react";
import { cn, $$, fmtDate } from "@/lib/utils";
const paginaOpts = (empresaId: string, page: number, status = "todas") => queryOptions({
  queryKey: ["promesas-all", empresaId, page, status],
  enabled: !!empresaId,
  placeholderData: keepPreviousData,
  queryFn: () => promesas({ situacion: status === "todas" ? undefined : status, limite: PAGE_SIZE, desde: page * PAGE_SIZE }),
});

function usePromesasPagina(empresaId: string, page: number, status: string) {
  return useQuery(paginaOpts(empresaId, page, status));
}

const resumenOpts = (empresaId: string) => queryOptions({
  queryKey: ["promesas-all", empresaId, "resumen"],
  enabled: !!empresaId,
  queryFn: async () => {
    const { data, error } = await rpc<{ total: number; pendientes: number; vencidas: number; cumplidas: number; monto: number }>("promesas_resumen");
    if (error) throw error;
    return data;
  },
});

function usePromesasResumen(empresaId: string) {
  return useQuery(resumenOpts(empresaId));
}

export default function PromesasPage() {
  const { empresaId } = useEmpresa();
  const [status, setStatus] = useState("todas");
  const [page, setPage] = usePaginacion(`${empresaId}|${status}`);
  const { data: pagina, isLoading, isFetching } = usePromesasPagina(empresaId, page, status);
  const { data: resumen, isLoading: loadingResumen } = usePromesasResumen(empresaId);
  const filas = pagina?.rows || [];
  const navigate = useNavigate();

  const n = (k: "total" | "pendientes" | "vencidas" | "cumplidas" | "monto") => Number(resumen?.[k] || 0);
  const kpis = [
    { label: "Vencidas", value: String(n("vencidas")), filtro: "Vencida", icon: AlertTriangle, accent: "text-destructive" },
    { label: "Pendientes", value: String(n("pendientes")), filtro: "Pendiente", icon: CalendarCheck, accent: "text-warning" },
    { label: "Cumplidas", value: `${n("cumplidas")} de ${n("total")}`, filtro: "Cumplida", icon: CircleCheck, accent: "text-success" },
    { label: "Por cobrar", value: $$(n("monto")), filtro: "", icon: DollarSign, accent: "text-primary" },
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
        )) : filas.length === 0 ? (
          <p className="text-center py-8 text-muted-foreground text-[13px]">No hay promesas de pago</p>
        ) : filas.map((p) => (
          <div key={p.id} role="button" tabIndex={0} onClick={() => navigate(`/prestamos/${p.prestamoId}`)} onKeyDown={(e) => e.key === "Enter" && navigate(`/prestamos/${p.prestamoId}`)} className="cursor-pointer bg-card rounded-lg border border-border p-3 shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)]">
            <div className="flex items-start justify-between">
              <div className="min-w-0">
                <p className="font-semibold text-[13px] truncate">{p.cliente || "—"}</p>
                <p className="text-[11px] text-muted-foreground">{fmtDate(p.fecha)} · {cuando(p.fecha)}</p>
              </div>
              <div className="text-right shrink-0 ml-2">
                <p className="font-bold text-[14px]">{$$(p.monto)}</p>
                <Badge className={cn("text-[10px] hover:opacity-100", COLOR_SITUACION[p.situacion])}>{p.situacion}</Badge>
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
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Situación</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <TableRow key={i}><TableCell colSpan={5} className="px-3 py-3"><Skeleton className="h-4 w-full" /></TableCell></TableRow>
              ))
            ) : filas.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground text-[13px]">No hay promesas de pago</TableCell></TableRow>
            ) : filas.map((p) => (
              <TableRow key={p.id} className="cursor-pointer border-b border-border/50 transition-colors" onClick={() => navigate(`/prestamos/${p.prestamoId}`)}>
                <TableCell className="px-3 text-[13px] font-medium">{p.cliente || "—"}<span className="block text-[11px] font-normal text-muted-foreground">{[p.folio, p.cobrador].filter(Boolean).join(" · ")}</span></TableCell>
                <TableCell className="whitespace-nowrap px-3 text-[13px]">{fmtDate(p.fecha)}<span className="block text-[11px] text-muted-foreground">{cuando(p.fecha)}</span></TableCell>
                <TableCell className="text-right font-semibold text-[13px] px-3">{$$(p.monto)}</TableCell>
                <TableCell className="text-[12px] text-muted-foreground px-3 max-w-[200px] truncate">{p.notas || "—"}</TableCell>
                <TableCell className="px-3">
                  <Badge className={cn("whitespace-nowrap", COLOR_SITUACION[p.situacion])}>{p.situacion}</Badge>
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
