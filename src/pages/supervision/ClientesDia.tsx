import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { hoyNegocio, sumarDias } from "@/lib/fechaNegocio";
import { motivoDe, pasaDia, RESULTADO, resultadoDe, textoResultado, type FilaDia, type FiltroDia } from "@/lib/historia";
import { COLOR_SITUACION, cuando } from "@/lib/promesas";
import { horaCorta, pedir } from "@/lib/supervision";
import { $$, cn, fmtDate } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";
import { LeyendaCuotas, Tira } from "./Tira";

const FILTROS: { valor: FiltroDia; texto: string }[] = [
  { valor: "todos", texto: "Todos" }, { valor: "falta", texto: "Sin visitar" }, { valor: "nada", texto: "No abonaron" }, { valor: "menos", texto: "De menos" },
  { valor: "exacto", texto: "Exacto" }, { valor: "mas", texto: "De más" }, { valor: "atraso", texto: "Atrasados" }, { valor: "promesa", texto: "Con promesa" },
];
const plano = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const POR_PAGINA = 40;

const Chip = ({ clase, children }: { clase: string; children: React.ReactNode }) => <span className={cn("inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums", clase)}>{children}</span>;
const Atraso = ({ n }: { n: number }) => n > 0 ? <span className="whitespace-nowrap font-semibold text-destructive">{n} {n === 1 ? "día" : "días"}</span> : <span className="whitespace-nowrap text-muted-foreground">Al corriente</span>;

function Abono({ f }: { f: FilaDia }) {
  const r = resultadoDe(f);
  return (
    <>
      <Chip clase={RESULTADO[r].clase}>{textoResultado(r, f.abono, f.recargo, f.toca)}</Chip>
      {f.visita && f.abono <= 0 && <span className="mt-0.5 block text-xs text-muted-foreground">{motivoDe(f.visita)}</span>}
    </>
  );
}
const Promete = ({ f }: { f: FilaDia }) => f.promesa ? (
  <>
    <Chip clase={COLOR_SITUACION[f.promesa.situacion]}>{f.promesa.situacion}</Chip>
    <span className="mt-0.5 block whitespace-nowrap text-xs text-muted-foreground">{$$(f.promesa.monto)} · {fmtDate(f.promesa.fecha)}</span>
  </>
) : <span className="text-muted-foreground">—</span>;

/** Quién tenía que pagar un día, cuánto le tocaba, cuánto abonó y cómo viene pagando. */
export function ClientesDia({ quien, nombres, abrir }: { quien: string | null; nombres: Map<string, string>; abrir: (clienteId: string) => void }) {
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const hoy = hoyNegocio();
  const [dia, setDia] = useState(hoy);
  const [filtro, setFiltro] = useState<FiltroDia>("todos");
  const [buscar, setBuscar] = useState("");
  const [ver, setVer] = useState(POR_PAGINA);
  const { data, isLoading, isPlaceholderData, error, refetch } = useQuery({
    queryKey: ["supervision", "clientes", empresaId, dia],
    enabled: !!empresaId,
    queryFn: () => pedir<FilaDia[]>("supervision_clientes", { p_dia: dia }),
    placeholderData: keepPreviousData,
    refetchInterval: dia === hoy ? 60_000 : false,
  });
  const base = useMemo(() => {
    const q = plano(buscar.trim());
    return (data ?? []).filter((f) => (!quien || f.cobradorId === quien) && (!q || plano(`${f.cliente} ${f.folio ?? ""}`).includes(q)));
  }, [data, quien, buscar]);
  const filas = useMemo(() => base.filter((f) => pasaDia(f, filtro)), [base, filtro]);
  const suma = (k: "debia" | "abono" | "queda") => filas.reduce((s, f) => s + Number(f[k]), 0);
  const poner = (d: string) => { if (d && d <= hoy) { setDia(d); setVer(POR_PAGINA); } };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-base font-bold">Quién tenía que pagar</h2>
          <p className="text-sm text-muted-foreground">{filas.length} {filas.length === 1 ? "crédito" : "créditos"} · debían {$$(suma("debia"))} · abonaron <b className="text-foreground">{$$(suma("abono"))}</b></p>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Día anterior" onClick={() => poner(sumarDias(dia, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <label className="relative flex h-9 min-w-28 cursor-pointer items-center justify-center px-2 text-sm font-semibold tabular-nums">
            {dia === hoy ? "Hoy" : fmtDate(dia, "EEE dd/MM/yyyy")}
            <input type="date" max={hoy} value={dia} aria-label="Elegir día" className="absolute inset-0 cursor-pointer opacity-0" onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* el navegador lo abre solo */ } }} onChange={(e) => poner(e.target.value)} />
          </label>
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Día siguiente" disabled={dia >= hoy} onClick={() => poner(sumarDias(dia, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar cliente o folio" placeholder="Cliente o folio" className="pl-9" />
        </div>
      </div>
      <div className="flex gap-2 overflow-x-auto px-4 pb-4" role="group" aria-label="Filtrar">
        {FILTROS.map((x) => {
          const n = base.filter((f) => pasaDia(f, x.valor)).length, activo = filtro === x.valor;
          return <button key={x.valor} type="button" aria-pressed={activo} onClick={() => setFiltro(activo ? "todos" : x.valor)}
            className={cn("h-9 shrink-0 rounded-full px-3.5 text-sm font-semibold transition-colors", activo ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300 dark:bg-zinc-700 dark:text-zinc-100")}>{x.texto} <span className="tabular-nums opacity-80">{n}</span></button>;
        })}
      </div>
      {isLoading ? <div className="space-y-2 p-4 pt-0">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        : error ? <p className="py-10 text-center text-sm">No se pudo cargar la lista. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>
        : !filas.length ? <p className="border-t py-10 text-center text-sm text-muted-foreground">{base.length ? "Nadie en este filtro." : "Nadie tenía que pagar este día."}</p> : (
        <div className={cn(isPlaceholderData && "opacity-60")}>
          <div className="hidden lg:block">
            <Table>
              <TableHeader><TableRow className="bg-table-header hover:bg-table-header">
                {["Cliente", "Atraso", "Le tocaba", "Abonó", "Resultado", "Quedó debiendo", "Promesa", "Últimas cuotas"].map((h, i) => <TableHead key={h} className={cn("whitespace-nowrap px-3 text-[11px] font-semibold uppercase tracking-wider text-table-header-foreground", [2, 3, 5].includes(i) && "text-right")}>{h}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>
                {filas.slice(0, ver).map((f) => (
                  <TableRow key={f.id} className="cursor-pointer" onClick={() => abrir(f.clienteId)}>
                    <TableCell className="max-w-[230px] px-3 py-2.5"><button type="button" className="block max-w-full truncate text-left text-sm font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); abrir(f.clienteId); }}>{f.cliente}</button><span className="block truncate text-xs text-muted-foreground">{[f.folio, f.cobradorId ? nombres.get(f.cobradorId) ?? f.ruta : "Sin cobrador"].filter(Boolean).join(" · ")}</span></TableCell>
                    <TableCell className="px-3 text-sm"><Atraso n={f.atraso} /></TableCell>
                    <TableCell className="px-3 text-right text-sm tabular-nums">{f.toca > 0 ? $$(f.toca) : "—"}{f.debia > f.toca + 1 && <span className="block text-xs text-muted-foreground">debía {$$(f.debia)}</span>}</TableCell>
                    <TableCell className="px-3 text-right text-sm font-bold tabular-nums">{f.abono > 0 ? $$(f.abono) : "—"}{f.abono > 0 && f.hora && <span className="block text-xs font-normal text-muted-foreground">{horaCorta(f.hora)}</span>}</TableCell>
                    <TableCell className="px-3"><Abono f={f} /></TableCell>
                    <TableCell className="px-3 text-right text-sm tabular-nums">{f.queda > 0 ? $$(f.queda) : "—"}{dia === hoy && f.mora > 0 && <span className="block text-xs text-muted-foreground">+ {$$(f.mora)} de recargo</span>}</TableCell>
                    <TableCell className="px-3 text-sm"><Promete f={f} /></TableCell>
                    <TableCell className="px-3"><Tira letras={f.tira} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y divide-border/60 border-t lg:hidden">
            {filas.slice(0, ver).map((f) => (
              <li key={f.id}><button type="button" onClick={() => abrir(f.clienteId)} className="w-full space-y-2 px-4 py-3 text-left active:bg-primary/5">
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0"><span className="block truncate text-sm font-semibold">{f.cliente}</span><span className="block truncate text-xs text-muted-foreground">{f.cobradorId ? nombres.get(f.cobradorId) ?? f.ruta : "Sin cobrador"}</span></span>
                  <span className="shrink-0 text-right"><Abono f={f} /></span>
                </span>
                <span className="grid grid-cols-3 gap-2 text-sm tabular-nums">
                  {([["Le tocaba", f.toca > 0 ? $$(f.toca) : "—"], ["Abonó", f.abono > 0 ? $$(f.abono) : "—"], ["Debe", f.queda > 0 ? $$(f.queda) : "—"]] as const).map(([k, v]) => <span key={k} className="min-w-0"><span className="block text-[11px] text-muted-foreground">{k}</span><b className="block truncate">{v}</b></span>)}
                </span>
                <span className="flex items-center justify-between gap-2 text-xs"><Tira letras={f.tira} /><Atraso n={f.atraso} /></span>
                {f.promesa && <span className="block text-xs">Prometió {$$(f.promesa.monto)} para el {fmtDate(f.promesa.fecha)} ({f.promesa.situacion === "Pendiente" ? cuando(f.promesa.fecha).toLowerCase() : f.promesa.situacion.toLowerCase()})</span>}
              </button></li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
            <LeyendaCuotas />
            {filas.length > ver && <Button variant="outline" size="sm" onClick={() => setVer((v) => v + POR_PAGINA)}>Ver más ({filas.length - ver})</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}
