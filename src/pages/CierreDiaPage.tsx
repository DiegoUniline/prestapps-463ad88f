import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { clientesDelCierre, COLOR, proponer, type CierreDia, type ClienteCierre, type Decision, type EstadoCierre } from "@/lib/cierre";
import { sumarDias } from "@/lib/fechaNegocio";
import { horaCorta, pedir } from "@/lib/supervision";
import { tarjetaFiltro } from "@/lib/tarjetaFiltro";
import { $$, cn, errorMessage, fmtDate } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";
import { Detalle } from "./cierre/Detalle";
import { ResolverTodos } from "./cierre/ResolverTodos";

const ORDEN: EstadoCierre[] = ["falta", "pago", "sinPago", "reasignado", "motivo"];
const iniciales = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? "").join("");

export default function CierreDiaPage() {
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const movil = useIsMobile();
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["supervision", "cierre", empresaId], enabled: !!empresaId, refetchInterval: 60_000,
    queryFn: () => pedir<CierreDia>("cierre_dia"),
  });
  const [filtro, setFiltro] = useState<EstadoCierre | null>(null);
  const [elegido, setElegido] = useState<string | null>(null);
  const [todos, setTodos] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const clientes = useMemo(() => (data ? clientesDelCierre(data) : []), [data]);
  const equipo = useMemo(() => data?.equipo ?? [], [data]);
  const n = useMemo(() => { const x = { pago: 0, sinPago: 0, falta: 0, reasignado: 0, motivo: 0 }; for (const c of clientes) x[c.estado]++; return x; }, [clientes]);
  const faltan = useMemo(() => clientes.filter((c) => c.estado === "falta"), [clientes]);
  const propuestas = useMemo(() => new Map(proponer(faltan, equipo).map((d) => [d.cliente, d])), [faltan, equipo]);
  const filas = useMemo(() => {
    const m = new Map<string, ClienteCierre[]>();
    for (const c of clientes) { const k = c.cobradorId ?? ""; const l = m.get(k); if (l) l.push(c); else m.set(k, [c]); }
    return [...m].map(([id, l]) => ({ id, nombre: equipo.find((p) => p.id === id)?.nombre ?? (id ? "Otro cobrador" : "Sin cobrador"), persona: equipo.find((p) => p.id === id), clientes: l, faltan: l.filter((c) => c.estado === "falta").length }))
      .sort((a, b) => b.faltan - a.faltan || a.nombre.localeCompare(b.nombre));
  }, [clientes, equipo]);

  const cerrado = data?.cierres.find((x) => x.dia === data.dia);
  const total = clientes.length;
  const listos = total - n.falta;
  const porCobrar = clientes.reduce((s, c) => s + c.debe, 0);
  // En computadora siempre hay alguien a la vista: el primero que falta.
  const actual = clientes.find((c) => c.clave === elegido) ?? (movil ? undefined : faltan[0] ?? clientes[0]);

  const hacer = async (fn: string, args: Record<string, unknown> | undefined, ok: string) => {
    setOcupado(true);
    try {
      await pedir(fn, args);
      toast.success(ok);
      setTodos(false);
      setElegido(null);
      return true;
    } catch (e) {
      toast.error(errorMessage(e) || "No se pudo guardar");
      return false;
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["supervision"] });
      setOcupado(false);
    }
  };
  const mandar = (l: Decision[]) => hacer("cierre_resolver", { p_items: l }, l.length === 1 ? (l[0].a ? "Listo. Ya le avisamos" : "Motivo guardado") : `${l.length} clientes resueltos. Ya les avisamos`);

  const detalle = actual && data && (
    <Detalle key={actual.clave + actual.estado} c={actual} hoy={data.dia} equipo={equipo} propuesta={propuestas.get(actual.clave) ?? { cliente: actual.clave, a: null, manana: false, fijo: false }} puede={data.puedeReasignar} cerrado={!!cerrado} ocupado={ocupado}
      decidir={(d) => void mandar([d])} deshacer={(p_cliente) => void hacer("cierre_deshacer", { p_cliente }, "Decisión deshecha")} />
  );

  return (
    <div className="space-y-4 pb-24 lg:pb-0">
      <PageHeader title="Cierre del día" description={data ? fmtDate(data.dia) : undefined} />
      {isLoading ? <><Skeleton className="h-44 w-full rounded-2xl" /><Skeleton className="h-96 w-full" /></> : !data ? (
        <Card><CardContent className="py-10 text-center text-sm">{error ? "No se pudo cargar el cierre." : "Sin datos."} <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></CardContent></Card>
      ) : (
        <>
          <section className="rounded-2xl bg-[#161619] p-5 text-white md:p-7">
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
              <div className="min-w-0">
                <h2 className="text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">{cerrado ? "Día cerrado" : !total ? "Hoy no hay cobros" : n.falta ? `${n.falta} sin atender` : "Nadie sin atender"}</h2>
                <p className="mt-2 text-sm text-white/70">{cerrado ? `${cerrado.quien ?? "Un administrador"} lo cerró a las ${horaCorta(cerrado.cerrado_at)}` : !total ? "Nadie tiene pago para hoy." : n.falta ? "El día se cierra cuando cada cliente tenga una respuesta." : "Ya puedes cerrar el día."}</p>
              </div>
              <dl className="flex gap-8">
                <div><dd className="kpi-num text-2xl font-extrabold tabular-nums text-[#4ADE80] md:text-4xl">{$$(data.cobrado)}</dd><dt className="mt-1 text-sm text-white/70">cobrado hoy</dt></div>
                <div><dd className="kpi-num text-2xl font-extrabold tabular-nums md:text-4xl">{$$(porCobrar)}</dd><dt className="mt-1 text-sm text-white/70">falta por cobrar</dt></div>
              </dl>
            </div>
            {total > 0 && (
              <>
                <div className="mt-6 flex h-4 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${listos} de ${total} clientes resueltos`}>
                  {(["pago", "sinPago", "reasignado", "motivo", "falta"] as const).map((e) => n[e] > 0 && <div key={e} style={{ flexGrow: n[e], background: e === "falta" ? "rgba(255,255,255,.22)" : COLOR[e].fondo }} />)}
                </div>
                <p className="mt-2 text-sm text-white/70"><b className="text-white">{listos} de {total}</b> clientes resueltos</p>
              </>
            )}
          </section>

          {total > 0 && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {ORDEN.map((e) => (
                  <div key={e} {...tarjetaFiltro(filtro === e, () => setFiltro((x) => (x === e ? null : e)))} className="flex items-center gap-3 rounded-xl border bg-card p-3.5">
                    <span aria-hidden className="h-9 w-2 shrink-0 rounded-full" style={{ background: COLOR[e].fondo }} />
                    <span className="min-w-0"><span className="kpi-num block text-2xl font-extrabold leading-none tabular-nums">{n[e]}</span><span className="mt-1 block text-[13px] leading-tight text-muted-foreground">{COLOR[e].texto}</span></span>
                  </div>
                ))}
              </div>

              <div className="grid items-start gap-4 lg:grid-cols-[1fr_380px]">
                <Card><CardContent className="divide-y p-0">
                  {filas.map((f) => {
                    const vistos = filtro ? f.clientes.filter((c) => c.estado === filtro) : f.clientes;
                    if (!vistos.length) return null;
                    return (
                      <div key={f.id || "sin"} className="p-4 md:p-5">
                        <div className="mb-3 flex items-baseline justify-between gap-3">
                          <h3 className="truncate text-base font-bold">{f.nombre}</h3>
                          <span className={cn("shrink-0 text-sm", f.faltan ? "font-semibold text-destructive" : "text-muted-foreground")}>{f.faltan ? `${f.faltan === 1 ? "Falta 1" : `Faltan ${f.faltan}`} de ${f.clientes.length}` : `${f.clientes.length} de ${f.clientes.length}`}{f.persona?.cerro && f.persona.caja !== "abierta" && <span className="font-normal text-muted-foreground"> · cerró {horaCorta(f.persona.cerro)}</span>}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {vistos.map((c) => (
                            <button key={c.clave} type="button" title={`${c.cliente}: ${COLOR[c.estado].texto}`} aria-label={`${c.cliente}: ${COLOR[c.estado].texto}`} aria-pressed={actual?.clave === c.clave} onClick={() => setElegido(c.clave)}
                              className={cn("relative flex h-11 w-11 items-center justify-center rounded-xl text-[13px] font-bold transition-transform hover:scale-105", actual?.clave === c.clave && "ring-2 ring-foreground ring-offset-2 ring-offset-card")}
                              style={{ background: COLOR[c.estado].fondo, color: COLOR[c.estado].tinta }}>{iniciales(c.cliente)}
                              {c.estado === "falta" && <span aria-hidden className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-card bg-[#161619] text-[9px] text-white">!</span>}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {filtro && !n[filtro] && <p className="p-10 text-center text-sm text-muted-foreground">Nadie en este grupo.</p>}
                </CardContent></Card>

                <div className="space-y-3 lg:sticky lg:top-4">
                  {!movil && <Card><CardContent className="p-5">{detalle}</CardContent></Card>}
                  {!cerrado && (data.puedeReasignar || data.puedeCerrar) && (
                    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t bg-background/95 p-3 backdrop-blur md:bottom-0 lg:static lg:border-0 lg:bg-transparent lg:p-0">
                      {n.falta > 0 ? (
                        <Button className="h-14 w-full rounded-2xl text-base font-bold" disabled={!data.puedeReasignar || ocupado} onClick={() => setTodos(true)}>{n.falta === 1 ? "Resolver el que falta" : `Resolver los ${n.falta} de una vez`}</Button>
                      ) : (
                        <Button className="h-14 w-full rounded-2xl bg-[#15803D] text-base font-bold text-white hover:bg-[#126B33]" disabled={!data.puedeCerrar || ocupado} onClick={() => void hacer("cierre_cerrar", undefined, "Día cerrado")}>{ocupado ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Lock className="mr-2 h-5 w-5" />}Cerrar el día</Button>
                      )}
                    </div>
                  )}
                  {!cerrado && !data.puedeCerrar && n.falta === 0 && <p className="px-1 text-sm text-muted-foreground">Lo cierra quien ve a todo el equipo.</p>}
                </div>
              </div>
            </>
          )}

          {data.cierres.length > 0 && (
            <Card><CardContent className="p-4 md:p-5">
              <h3 className="mb-3 text-base font-bold">Últimos 14 días</h3>
              <ol className="grid grid-cols-7 gap-2 lg:grid-cols-[repeat(14,minmax(0,1fr))]">
                {Array.from({ length: 14 }, (_, i) => sumarDias(data.dia, i - 13)).map((dia) => {
                  const x = data.cierres.find((y) => y.dia === dia);
                  return (
                    <li key={dia} title={x ? `${x.pagaron} pagaron, ${x.visitados} no pagaron, ${x.reasignados + x.con_motivo} se vieron después. Cobrado ${$$(x.cobrado)}` : "Sin cierre"} className={cn("rounded-xl p-2 text-center", x ? "bg-[#15803D] text-white" : "bg-muted text-muted-foreground")}>
                      <span className="block text-xs">{fmtDate(dia).slice(0, 5)}</span>
                      <span className="mt-1 flex h-5 items-center justify-center text-sm font-bold">{x ? <Check className="h-4 w-4" aria-label="Cerrado" /> : "–"}</span>
                    </li>
                  );
                })}
              </ol>
            </CardContent></Card>
          )}

          {movil && elegido && actual && (
            <Dialog open onOpenChange={(o) => !o && setElegido(null)}>
              <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-2xl"><DialogTitle className="sr-only">{actual.cliente}</DialogTitle><DialogDescription className="sr-only">Qué pasó hoy con este cliente</DialogDescription><div className="pt-3">{detalle}</div></DialogContent>
            </Dialog>
          )}
          {todos && faltan.length > 0 && <ResolverTodos clientes={faltan} equipo={equipo} ocupado={ocupado} cerrar={() => setTodos(false)} mandar={(l) => void mandar(l)} />}
        </>
      )}
    </div>
  );
}
