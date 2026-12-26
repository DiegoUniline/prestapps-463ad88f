import { $$, cn } from "@/lib/utils";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { rpc } from "@/lib/supabaseQuery";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { PAGE_SIZE } from "@/hooks/usePaginacion";
import { PaginacionControles } from "@/components/PaginacionControles";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, TrendingUp, ShieldCheck, Ban, UserPlus, ArrowUpCircle, ChevronRight } from "lucide-react";
import { estiloNivel, nivelDe, plural, type ClienteScore, type Nivel } from "@/lib/scoring";

// ── Data hook ──────────────────────────────────────────────────
// El score se calcula en SQL (_lead_score): lead_scoring_listado
// devuelve solo la página visible + total filtrado + resumen por nivel de todos los clientes activos.
interface LeadResumen { avg: number; excelentes: number; buenos: number; regulares: number; riesgosos: number; criticos: number; nuevos: number; }
interface LeadPagina { total: number; resumen: LeadResumen | null; rows: ClienteScore[]; }

function toLocalISODate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function useLeadScoring(empresaId: string, search: string, nivel: string, page: number) {
  return useQuery({
    queryKey: ["lead-scoring", empresaId, search, nivel, page],
    enabled: !!empresaId,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await rpc<LeadPagina>("lead_scoring_listado", {
        p_search: search || null,
        p_nivel: nivel === "todos" ? null : nivel,
        p_hoy: toLocalISODate(new Date()),
        p_limit: PAGE_SIZE,
        p_offset: page * PAGE_SIZE,
      });
      if (error) throw error;
      return {
        total: Number(data?.total || 0),
        resumen: data?.resumen || null,
        rows: (data?.rows || []).map((r) => ({
          ...r,
          saldoActual: Number(r.saldoActual || 0),
          montoHistorico: Number(r.montoHistorico || 0),
        })),
      } as LeadPagina;
    },
  });
}

function ScoreBar({ score }: { score: number }) {
  if (score < 0) {
    return (
      <div className="flex items-center gap-2 min-w-[120px]">
        <div className="flex-1 h-2 rounded-full bg-muted" />
        <span className="text-xs font-medium text-muted-foreground w-8 text-right">N/A</span>
      </div>
    );
  }

  const color = estiloNivel(nivelDe(score)).barra;

  return (
    <div className="flex items-center gap-2 min-w-[120px]">
      <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${score}%` }} />
      </div>
      <span className="text-xs font-bold tabular-nums w-8 text-right">{score}</span>
    </div>
  );
}

function IconoAccion({ tipo }: { tipo: ClienteScore["icono"] }) {
  switch (tipo) {
    case "aumentar": return <ArrowUpCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    case "prestar": return <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />;
    case "avales": return <UserPlus className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case "no_prestar": return <Ban className="h-4 w-4 text-red-600 dark:text-red-400" />;
    case "vencimiento": return <TrendingUp className="h-4 w-4 text-primary" />;
  }
}


// ── Page component ─────────────────────────────────────────────
export default function LeadScoringPage() {
  const { empresaId } = useEmpresa();
  const navigate = useNavigate();
  // Búsqueda, filtro y página viven en la dirección: al volver del detalle todo sigue igual.
  const [params, setParams] = useSearchParams();
  const search = params.get("q") ?? "";
  const filtroNivel = params.get("nivel") ?? "todos";
  const page = Math.max(0, Number(params.get("p")) || 0);
  const poner = (cambios: Record<string, string>) =>
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      Object.entries(cambios).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
      return n;
    }, { replace: true });
  const filtrar = (nivel: string) => poner({ nivel: nivel === "todos" ? "" : nivel, p: "" });
  const setPage = (n: number | ((prev: number) => number)) => { const v = typeof n === "function" ? n(page) : n; poner({ p: v > 0 ? String(v) : "" }); };
  const debouncedSearch = useDebouncedValue(search, 300);
  const { data: pagina, isLoading, isFetching } = useLeadScoring(empresaId, debouncedSearch, filtroNivel, page);

  const filtered = pagina?.rows || [];
  const totals: LeadResumen = pagina?.resumen || { avg: 0, excelentes: 0, buenos: 0, regulares: 0, riesgosos: 0, criticos: 0, nuevos: 0 };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Lead Scoring</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Toca un cliente para ver por qué sí o por qué no prestarle</p>
        </div>
      </div>

      {/* Cuántos hay en cada nivel: al tocar uno se filtra la lista */}
      <div className="grid grid-cols-4 gap-2 md:gap-3 lg:grid-cols-7">
        <div className="col-span-2 rounded-lg border bg-card p-2.5 md:p-3 lg:col-span-1">
          <p className="text-xs text-muted-foreground">Promedio</p>
          <p className="kpi-num mt-1 text-2xl font-bold">{totals.avg}</p>
        </div>
        {([["Excelente", "Excelentes", totals.excelentes], ["Bueno", "Buenos", totals.buenos], ["Regular", "Regulares", totals.regulares], ["Riesgoso", "Riesgosos", totals.riesgosos], ["Crítico", "Críticos", totals.criticos], ["Nuevo", "Nuevos", totals.nuevos]] as [Nivel, string, number][]).map(([nivel, nombre, n]) => (
          <button key={nivel} type="button" aria-pressed={filtroNivel === nivel} onClick={() => filtrar(filtroNivel === nivel ? "todos" : nivel)}
            className={cn("min-w-0 rounded-lg border bg-card p-2.5 text-left md:p-3 transition-colors hover:bg-muted/50", filtroNivel === nivel && "border-primary ring-1 ring-primary")}>
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground md:gap-1.5 md:text-xs"><span className={cn("h-2 w-2 shrink-0 rounded-full", estiloNivel(nivel).barra)} />{nombre}</span>
            <span className="kpi-num mt-1 block text-2xl font-bold">{n}</span>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Buscar cliente..." value={search} onChange={(e) => poner({ q: e.target.value, p: "" })} className="pl-9" />
        </div>
        <Select value={filtroNivel} onValueChange={filtrar}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos</SelectItem>
            <SelectItem value="Excelente">Excelente</SelectItem>
            <SelectItem value="Bueno">Bueno</SelectItem>
            <SelectItem value="Regular">Regular</SelectItem>
            <SelectItem value="Riesgoso">Riesgoso</SelectItem>
            <SelectItem value="Crítico">Crítico</SelectItem>
            <SelectItem value="Nuevo">Nuevo (sin historial)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
        </div>
      ) : (
        <>
        {/* Teléfono: una fila por cliente, sin deslizar de lado */}
        <ul className="divide-y divide-border/60 rounded-lg border bg-card md:hidden">
          {filtered.length === 0 && <li className="py-8 text-center text-[13px] text-muted-foreground">No se encontraron clientes</li>}
          {filtered.map((s) => (
            <li key={s.cliente_id}>
              <Link to={`/scoring/${s.cliente_id}`} className="flex items-center gap-3 px-3 py-3 active:bg-muted">
                <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-base font-bold tabular-nums", estiloNivel(s.nivel).chip, estiloNivel(s.nivel).texto)}>{s.score < 0 ? "–" : s.score}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{s.nombre_completo}</span>
                  <span className="block text-xs text-muted-foreground">{s.nivel} · {s.saldoActual > 0 ? `debe ${$$(s.saldoActual)}` : "no debe"}{s.cuotasVencidas > 0 && <span className="font-medium text-destructive"> · {plural(s.cuotasVencidas, "vencida", "vencidas")}</span>}</span>
                </span>
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
        <div className="hidden md:block bg-card rounded-lg border border-border overflow-x-auto shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)]">
          <Table>
            <TableHeader>
              <TableRow className="bg-table-header hover:bg-table-header border-b">
                <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">ID</TableHead>
                <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Cliente</TableHead>
                <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Score</TableHead>
                <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Nivel</TableHead>
                <TableHead className="text-center text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Préstamos</TableHead>
                <TableHead className="text-center text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">A Tiempo</TableHead>
                <TableHead className="text-center text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Vencidas</TableHead>
                <TableHead className="text-right text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Saldo</TableHead>
                <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5 min-w-[280px]">Recomendación</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-8 text-muted-foreground text-[13px]">
                    No se encontraron clientes
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((s) => {
                  const cfg = estiloNivel(s.nivel);
                  return (
                    <TableRow
                      key={s.cliente_id}
                      className="cursor-pointer border-b border-border/50 hover:bg-table-hover transition-colors"
                      onClick={() => navigate(`/scoring/${s.cliente_id}`)}
                    >
                      <TableCell className="font-mono text-[12px] px-3">{s.id_cliente}</TableCell>
                      <TableCell className="font-medium text-[13px] px-3"><Link to={`/scoring/${s.cliente_id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{s.nombre_completo}</Link></TableCell>
                      <TableCell className="px-3"><ScoreBar score={s.score} /></TableCell>
                      <TableCell className="px-3">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${cfg.chip} ${cfg.texto}`}>
                          {s.nivel}
                        </span>
                      </TableCell>
                      <TableCell className="text-center text-[13px] px-3">
                        <span className="font-semibold">{s.prestamosLiquidados}</span>
                        <span className="text-muted-foreground">/{s.totalPrestamos}</span>
                      </TableCell>
                      <TableCell className="text-center text-[13px] px-3">
                        {s.cuotasTotales > 0 ? (
                          <span className="font-semibold">{Math.round((s.cuotasATiempo / s.cuotasTotales) * 100)}%</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center px-3">
                        {s.cuotasVencidas > 0 ? (
                          <Badge variant="destructive" className="text-[11px]">{s.cuotasVencidas}</Badge>
                        ) : (
                          <span className="text-muted-foreground text-[13px]">0</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold text-[13px] px-3">{$$(s.saldoActual)}</TableCell>
                      <TableCell className="px-3">
                        <div className="flex items-start gap-2">
                          <IconoAccion tipo={s.icono} />
                          <span className="text-[12px] leading-snug text-muted-foreground">{s.recomendacion.replace(/^\S+ /, "")}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        </>
      )}
      {!isLoading && (
        <PaginacionControles page={page} pageSize={PAGE_SIZE} total={pagina?.total} onPageChange={setPage} isFetching={isFetching} />
      )}
    </div>
  );
}
