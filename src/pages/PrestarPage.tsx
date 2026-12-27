import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Minus, Plus, Send } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { mensajeDe, montoInicial, mover, nivelRiesgo, primerNombre, repartir, totales, type Candidato, type GrupoOferta, type PrestarHoy } from "@/lib/prestar";
import { de100 } from "@/lib/riesgo";
import { pedir } from "@/lib/supervision";
import { $$, cn, errorMessage, fmtDate } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";
import { Ofertas } from "./prestar/Ofertas";

const GRUPOS: { id: GrupoOferta | null; texto: string }[] = [{ id: null, texto: "Todos" }, { id: "terminaron", texto: "Terminaron" }, { id: "por_terminar", texto: "Por terminar" }, { id: "dejaron", texto: "Dejaron de pedir" }];
const RIESGO = { bajo: "bg-success/10 text-success", medio: "bg-warning/15 text-[#8A5A00] dark:text-warning", alto: "bg-destructive/10 text-destructive" };
const pestana = (activa: boolean) => cn("h-11 shrink-0 rounded-xl px-4 text-sm font-semibold transition-colors", activa ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300 dark:bg-zinc-700 dark:text-zinc-100");

const porque = (c: Candidato) => [
  `Pagó ${c.puntuales} de ${c.debidas} a tiempo`,
  c.grupo === "por_terminar" ? `${c.faltan === 1 ? "le falta 1 pago" : `le faltan ${c.faltan} pagos`} (${$$(c.debe)})` : `terminó el ${fmtDate(c.termino)}`,
].join(" · ");
/** *negritas* de WhatsApp. */
const conNegritas = (t: string) => t.split(/\*([^*]+)\*/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : x));

export default function PrestarPage() {
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["prestar-hoy", empresaId], enabled: !!empresaId, queryFn: () => pedir<PrestarHoy>("prestar_hoy") });
  const clave = `prestar-reserva-${empresaId}`;
  const [reserva, setReserva] = useState(() => localStorage.getItem(clave) ?? "");
  const [vista, setVista] = useState<"clientes" | "ofertas">("clientes");
  const [grupo, setGrupo] = useState<GrupoOferta | null>(null);
  const [montos, setMontos] = useState<Record<string, number>>({});
  const [tocados, setTocados] = useState<Set<string> | null>(null);
  const [ver, setVer] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const clientes = useMemo(() => data?.clientes ?? [], [data]);
  // Lo ofrecido que aún pueden aceptar ya está comprometido: no se ofrece dos veces el mismo dinero.
  const ofrecido = (data?.ofertas ?? []).reduce((s, o) => s + (o.estado === "enviada" ? Number(o.monto) : 0), 0);
  const parado = data ? Math.max(0, Number(data.caja) - Number(data.pedido) - ofrecido) : 0;
  const disponible = Math.max(0, parado - (Number(reserva) || 0));
  // Mientras no toques nada, propone a quienes acaban de terminar o ya casi, hasta donde alcance.
  const elegidos = useMemo(() => tocados ?? repartir(clientes.filter((c) => c.grupo !== "dejaron"), {}, disponible), [tocados, clientes, disponible]);
  const t = totales(clientes, montos, elegidos, Number(data?.perdida ?? 0));
  const visibles = clientes.filter((c) => !grupo || c.grupo === grupo);
  const actual = clientes.find((c) => c.id === ver) ?? clientes.find((c) => elegidos.has(c.id)) ?? clientes[0];
  const montoDe = (c: Candidato) => montos[c.id] ?? montoInicial(c);
  const seExcede = t.monto > disponible;

  const poner = (id: string) => { const s = new Set(elegidos); if (!s.delete(id)) s.add(id); setTocados(s); setVer(id); };
  const cambiar = (c: Candidato, hacia: 1 | -1) => {
    setMontos((x) => ({ ...x, [c.id]: mover(montoDe(c), c.tope, hacia) }));
    setTocados(new Set(elegidos)); setVer(c.id);
  };
  const hacer = async (fn: string, args: Record<string, unknown>, ok: string | ((r: number) => string)) => {
    setOcupado(true);
    try {
      const r = await pedir<number>(fn, args);
      toast.success(typeof ok === "string" ? ok : ok(r));
      return true;
    } catch (e) {
      toast.error(errorMessage(e) || "No se pudo guardar");
      return false;
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["prestar-hoy"] });
      setOcupado(false);
    }
  };
  const mandar = async () => {
    const p_items = clientes.filter((c) => elegidos.has(c.id)).map((c) => ({ cliente: c.id, monto: montoDe(c) }));
    if (await hacer("prestar_ofrecer", { p_items }, (n) => (n === 1 ? "La oferta va en camino" : `${n} ofertas van en camino`))) { setTocados(new Set()); setVista("ofertas"); }
  };

  return (
    <div className="space-y-4 pb-24 lg:pb-0">
      <PageHeader title="Volver a prestar" />
      {isLoading ? <><Skeleton className="h-52 w-full rounded-2xl" /><Skeleton className="h-96 w-full" /></> : !data ? (
        <Card><CardContent className="py-10 text-center text-sm">{error ? "No se pudo cargar la lista." : "Sin datos."} <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></CardContent></Card>
      ) : (
        <>
          <section className="rounded-2xl bg-[#161619] p-5 text-white md:p-7">
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
              <div className="min-w-0">
                <h2 className="text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">Tienes {$$(parado)} parados</h2>
                {(data.pedido > 0 || ofrecido > 0) && <p className="mt-2 text-sm text-white/70">Ya sin {[data.pedido > 0 && `${$$(data.pedido)} de solicitudes por aprobar`, ofrecido > 0 && `${$$(ofrecido)} de ofertas sin respuesta`].filter(Boolean).join(" ni ")}</p>}
              </div>
              <dl className="flex flex-wrap gap-x-8 gap-y-4">
                <div><dd className={cn("kpi-num text-2xl font-extrabold tabular-nums md:text-4xl", seExcede ? "text-[#FF8AA8]" : "text-[#4ADE80]")}>{$$(t.monto)}</dd><dt className="mt-1 text-sm text-white/70">vas a ofrecer</dt></div>
                <div><dd className="kpi-num text-2xl font-extrabold tabular-nums md:text-4xl">{$$(parado - t.monto)}</dd><dt className="mt-1 text-sm text-white/70">te quedan en caja</dt></div>
                {t.interes > 0 && <div><dd className="kpi-num text-2xl font-extrabold tabular-nums md:text-4xl">{$$(t.interes)}</dd><dt className="mt-1 text-sm text-white/70">de interés si todos pagan</dt></div>}
              </dl>
            </div>
            <div className="mt-6 h-4 overflow-hidden rounded-full bg-white/15"><div className={cn("h-full rounded-full transition-all", seExcede ? "bg-[#FF8AA8]" : "bg-primary")} style={{ width: `${parado ? Math.min(100, (t.monto / parado) * 100) : 0}%` }} /></div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-white/70">
              <label className="flex items-center gap-3">Deja siempre en caja
                <Input type="number" inputMode="numeric" min="0" step="1000" placeholder="0" value={reserva} onChange={(e) => { setReserva(e.target.value); localStorage.setItem(clave, e.target.value); }} className="h-10 w-32 border-white/20 bg-white/10 text-base text-white placeholder:text-white/50" /></label>
              {t.riesgo > 0 && <span>Por su riesgo, cuenta con perder cerca de {$$(t.riesgo)}</span>}
            </div>
          </section>

          <div className="flex gap-2" role="group" aria-label="Vista">
            <button type="button" aria-pressed={vista === "clientes"} onClick={() => setVista("clientes")} className={pestana(vista === "clientes")}>A quién prestarle ({clientes.length})</button>
            <button type="button" aria-pressed={vista === "ofertas"} onClick={() => setVista("ofertas")} className={pestana(vista === "ofertas")}>Ofertas ({data.ofertas.length})</button>
          </div>

          {vista === "ofertas" ? <Ofertas ofertas={data.ofertas} ocupado={ocupado} hacer={(fn, args, ok) => void hacer(fn, args, ok)} /> : !clientes.length ? (
            <Card><CardContent className="py-14 text-center"><p className="font-semibold">Hoy no hay a quién ofrecerle</p><p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Aquí salen los clientes que pagaron bien, no deben nada vencido y no tienen una solicitud en revisión.</p></CardContent></Card>
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[1fr_360px]">
              <Card className="overflow-hidden">
                <div className="flex items-center gap-2 overflow-x-auto border-b p-3">
                  {GRUPOS.map((g) => { const n = g.id ? clientes.filter((c) => c.grupo === g.id).length : clientes.length; return <button key={g.texto} type="button" aria-pressed={grupo === g.id} onClick={() => setGrupo(g.id)} className={cn(pestana(grupo === g.id), "h-9 px-3 text-[13px]")}>{g.texto} {n}</button>; })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-[13px]">
                  <span className="text-muted-foreground">{elegidos.size} {elegidos.size === 1 ? "elegido" : "elegidos"}</span>
                  <span className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setTocados(repartir(visibles, montos, disponible))}>Elegir los que alcancen</Button>
                    <Button variant="ghost" size="sm" disabled={!elegidos.size} onClick={() => setTocados(new Set())}>Quitar todos</Button>
                  </span>
                </div>
                <ul className="divide-y">
                  {visibles.map((c) => {
                    const si = elegidos.has(c.id), m = montoDe(c), nivel = nivelRiesgo(c.prob);
                    return (
                      <li key={c.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 transition-colors hover:bg-primary/5 sm:px-4", actual?.id === c.id && "lg:bg-primary/5")}>
                        <button type="button" role="checkbox" aria-checked={si} aria-label={`Ofrecer a ${c.cliente}`} disabled={!c.telefono} onClick={() => poner(c.id)} className="flex h-11 w-9 shrink-0 items-center justify-center disabled:opacity-40">
                          <span className={cn("flex h-7 w-7 items-center justify-center rounded-[10px] border-2", si ? "border-primary bg-primary text-primary-foreground" : "border-zinc-300 bg-card dark:border-zinc-600")}>{si && <Check className="h-4 w-4" strokeWidth={3} />}</span>
                        </button>
                        <button type="button" onClick={() => setVer(c.id)} className="min-w-0 flex-1 basis-40 text-left">
                          <span className="flex items-center gap-2"><span className="truncate font-semibold">{c.cliente}</span><span className={cn("shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold", RIESGO[nivel])} title={`${de100(c.prob)} de cada 100 clientes así se atrasan más de 30 días`}>Riesgo {nivel}</span></span>
                          <span className="block text-[13px] text-muted-foreground">{c.telefono ? porque(c) : "No tiene teléfono registrado"}</span>
                        </button>
                        <div className="ml-auto flex items-center gap-1">
                          <button type="button" aria-label={`Bajar el monto de ${c.cliente}`} disabled={m <= 100} onClick={() => cambiar(c, -1)} className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted disabled:opacity-40"><Minus className="h-4 w-4" /></button>
                          <span className="w-24 text-center"><span className="kpi-num block text-lg font-bold leading-tight tabular-nums">{$$(m)}</span><span className="block text-[11px] text-muted-foreground">{m >= c.tope ? "es su tope" : `hasta ${$$(c.tope)}`}</span></span>
                          <button type="button" aria-label={`Subir el monto de ${c.cliente}`} disabled={m >= c.tope} onClick={() => cambiar(c, 1)} className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted disabled:opacity-40"><Plus className="h-4 w-4" /></button>
                        </div>
                      </li>
                    );
                  })}
                  {!visibles.length && <li className="p-10 text-center text-sm text-muted-foreground">Nadie en este grupo.</li>}
                </ul>
              </Card>

              <div className="space-y-3 lg:sticky lg:top-4">
                {actual && (
                  <section className="rounded-2xl bg-[#E9DFD3] p-5 text-[#161619]">
                    <p className="mb-3 text-sm font-bold">Así le llega a {primerNombre(actual.cliente)}</p>
                    <p className="whitespace-pre-line rounded-[4px_18px_18px_18px] bg-white p-4 text-[15px] leading-relaxed">{conNegritas(mensajeDe(data, actual, montoDe(actual)))}</p>
                    <p className="mt-3 text-[13px] text-[#4B453D]">Si acepta, te llega la solicitud para aprobarla. Lleva el plazo y el interés de su último crédito.</p>
                    <Link to={`/prestamos/nuevo?clienteId=${actual.id}&monto=${montoDe(actual)}`} className="mt-3 inline-flex min-h-11 items-center text-sm font-bold underline underline-offset-4">Ya está conmigo: prestarle ahora</Link>
                  </section>
                )}
                {!data.whatsapp && <p className="rounded-xl bg-warning/15 px-4 py-3 text-sm">Para mandar ofertas <Link to="/whatsapp" className="font-bold underline">conecta tu WhatsApp</Link>.</p>}
                <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t bg-background/95 p-3 backdrop-blur md:bottom-0 lg:static lg:border-0 lg:bg-transparent lg:p-0">
                  <Button className="h-14 w-full rounded-2xl text-base font-bold" disabled={ocupado || !elegidos.size || !data.whatsapp || seExcede} onClick={() => setConfirmar(true)}>
                    {ocupado ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Send className="mr-2 h-5 w-5" />}{seExcede ? "Pasa de lo que tienes en caja" : !elegidos.size ? "Elige a quién ofrecerle" : elegidos.size === 1 ? "Mandar 1 oferta" : `Mandar ${elegidos.size} ofertas`}
                  </Button>
                </div>
                <p className="px-1 text-[13px] text-muted-foreground">Solo salen clientes que pagaron bien. El tope sale de su riesgo. Si no contestan, se les recuerda una vez a los 3 días.</p>
              </div>
            </div>
          )}

          <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
            <AlertDialogContent>
              <AlertDialogHeader><AlertDialogTitle>{t.n === 1 ? "¿Mandar 1 oferta?" : `¿Mandar ${t.n} ofertas?`}</AlertDialogTitle><AlertDialogDescription>Les llega un WhatsApp por {$$(t.monto)} en total. Nadie recibe dinero hasta que apruebes su solicitud.</AlertDialogDescription></AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Todavía no</AlertDialogCancel><AlertDialogAction onClick={() => void mandar()}>Mandar</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  );
}
