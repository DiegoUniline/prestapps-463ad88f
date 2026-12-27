import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Banknote, CircleCheck, CircleX, Footprints, HandCoins, Handshake, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { fechaNegocio, hoyNegocio } from "@/lib/fechaNegocio";
import { clientesDeHoy, cobroPorDia, ESTADOS, horaCorta, pedir, resumenDe, type ClienteHoy, type EstadoVisita, type Integrante, type Movimiento, type SupervisionHoy } from "@/lib/supervision";
import { tarjetaFiltro } from "@/lib/tarjetaFiltro";
import { $$, cn } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";
import { AvisosPorRevisar } from "./supervision/AvisosPorRevisar";
import { ClientesDia } from "./supervision/ClientesDia";
import { CobroDiario, PorQueNo } from "./supervision/CobroDiario";
import { EquipoHoy } from "./supervision/EquipoHoy";
import { LimitesCobrador } from "./supervision/LimitesCobrador";
import { ListaClientes } from "./supervision/ListaClientes";
import { Anillo, BarraVisitas, Punto } from "./supervision/piezas";

const DiaCobrador = lazy(() => import("./supervision/DiaCobrador"));
const Historia = lazy(() => import("./supervision/Historia"));
const MapaVisitas = lazy(() => import("./supervision/MapaVisitas"));
const ReasignarCartera = lazy(() => import("./supervision/ReasignarCartera"));

type Filtro = EstadoVisita | "promesa" | "atraso" | null;
const pasa = (c: ClienteHoy, f: Filtro, hoy: string) => !f || (f === "promesa" ? c.promesa?.fecha === hoy : f === "atraso" ? c.recuperado > 0 : c.estado === f);
const TITULO: Record<Exclude<Filtro, null>, string> = { falta: "Faltan por visitar", sinPago: "No abonaron", pago: "Abonaron", promesa: "Prometieron para hoy", atraso: "Pagaron atrasos" };

function Dato({ icono: Icono, etiqueta, valor, nota, activa, alTocar }: { icono: LucideIcon; etiqueta: string; valor: string; nota: string; activa?: boolean; alTocar?: () => void }) {
  return (
    <div {...tarjetaFiltro(!!activa, alTocar)} className="rounded-xl border bg-card p-4">
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><Icono className="h-4 w-4 shrink-0" />{etiqueta}</p>
      <p className="kpi-num mt-1 truncate text-2xl font-extrabold tabular-nums">{valor}</p>
      <p className="truncate text-xs text-muted-foreground">{nota}</p>
    </div>
  );
}

/** Cómo va el equipo hoy: a quién ya visitaron, quién abonó, quién falta y cuánto llevan. */
export default function SupervisionPage() {
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const { data, isLoading, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["supervision", "hoy", empresaId],
    enabled: !!empresaId,
    queryFn: () => pedir<SupervisionHoy>("supervision_hoy"),
    refetchInterval: 60_000,
  });
  const hoy = hoyNegocio();
  const [dia, setDia] = useState<{ persona: { id: string; nombre: string }; dia: string } | null>(null);
  const [limites, setLimites] = useState<Integrante | null>(null);
  const [cartera, setCartera] = useState<{ de?: string } | null>(null);
  const [historia, setHistoria] = useState<string | null>(null);
  const [quien, setQuien] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>(null);
  const [elegido, setElegido] = useState<string | null>(null);

  const equipo = useMemo(() => data?.equipo ?? [], [data]);
  const persona = equipo.find((p) => p.id === quien);
  const { data: recorrido = [] } = useQuery({
    queryKey: ["supervision", "dia", quien, hoy],
    enabled: !!persona,
    queryFn: () => pedir<Movimiento[]>("supervision_dia", { p_cobrador: quien, p_dia: hoy }),
    refetchInterval: 60_000,
  });
  const clientes = useMemo(() => clientesDeHoy((data?.paradas ?? []).filter((p) => !quien || p.cobradorId === quien)), [data, quien]);
  const visibles = useMemo(() => clientes.filter((c) => pasa(c, filtro, hoy)), [clientes, filtro, hoy]);
  const nombres = useMemo(() => new Map(equipo.map((p) => [p.id, p.nombre])), [equipo]);
  const avances = useMemo(() => new Map(equipo.map((p) => [p.id, resumenDe(clientesDeHoy((data?.paradas ?? []).filter((x) => x.cobradorId === p.id)))])), [equipo, data]);
  const gente = useMemo(() => (persona ? [persona] : equipo), [persona, equipo]);

  const r = resumenDe(clientes);
  const cobrado = Number(persona ? persona.cobrado : data?.cobrado ?? 0);
  const recuperado = persona ? r.recuperado : Number(data?.recuperado ?? 0);
  const enMano = gente.reduce((s, p) => s + Number(p.enMano), 0);
  const pasados = gente.filter((p) => p.tope != null && p.enMano > p.tope).length;
  const prometen = clientes.filter((c) => c.promesa?.fecha === hoy);
  const sinPunto = visibles.filter((c) => !(c.lat && c.lng)).length;
  const libre = data?.sinAsignar;

  const poner = (f: Filtro) => { setFiltro((x) => (x === f ? null : f)); setElegido(null); };
  const elegirPersona = (id: string | null) => { setQuien((x) => (x === id ? null : id)); setElegido(null); };
  const verDia = (p: { id: string; nombre: string }, d = hoy) => setDia({ persona: { id: p.id, nombre: p.nombre }, dia: d });

  return (
    <div className="space-y-4">
      <PageHeader title="Supervisión" description={dataUpdatedAt ? `Hoy, actualizado ${horaCorta(new Date(dataUpdatedAt).toISOString())}` : "Hoy"} actions={<>{data?.puedeReasignar && <Button variant="outline" onClick={() => setCartera({})}>Reasignar cartera</Button>}<Button asChild><Link to="/cierre">Cerrar el día</Link></Button></>} />
      {isLoading ? <><Skeleton className="h-44 w-full rounded-2xl" /><Skeleton className="h-24 w-full" /><Skeleton className="h-96 w-full" /></> : !data ? (
        <Card><CardContent className="py-10 text-center text-sm">{error ? "No se pudo cargar la supervisión." : "Sin datos."} <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></CardContent></Card>
      ) : (
        <>
          {equipo.length > 1 && (
            <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 md:mx-0 md:px-0" role="group" aria-label="Cobrador">
              {[{ id: null, nombre: "Todo el equipo" }, ...equipo].map((p) => (
                <button key={p.id ?? "todos"} type="button" aria-pressed={quien === p.id} onClick={() => (p.id ? elegirPersona(p.id) : setQuien(null))}
                  className={cn("h-9 shrink-0 rounded-full px-4 text-sm font-semibold transition-colors", quien === p.id ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300 dark:bg-zinc-700 dark:text-zinc-100")}>{p.nombre}</button>
              ))}
            </div>
          )}

          <section className="grid grid-cols-[1fr_auto] items-center gap-5 rounded-2xl bg-[#161619] p-5 text-white md:gap-6 md:grid-cols-[1.1fr_1.4fr_auto] md:p-7">
            <div className="min-w-0">
              <p className="text-sm text-white/70">{persona ? `${persona.nombre} lleva cobrado` : "Cobrado hoy"}</p>
              <p className="kpi-num truncate text-3xl font-extrabold tabular-nums sm:text-4xl xl:text-5xl">{$$(cobrado)}</p>
              <p className="mt-1 text-sm text-white/70">{r.porCobrar > 0 ? <>Faltan <b className="text-white">{$$(r.porCobrar)}</b> por cobrar</> : "Nada pendiente por cobrar"}</p>
            </div>
            <div className="order-last col-span-2 md:order-none md:col-span-1">
              <p className="mb-2 flex items-baseline justify-between text-sm"><b>{r.atendidos} de {r.total} clientes atendidos</b>{r.atendidos > 0 && <span className="text-white/70">{Math.round(r.efectividad * 100)}% abonó</span>}</p>
              <BarraVisitas n={r} alto="h-4" oscuro />
              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                {(["pago", "sinPago", "falta"] as const).map((e) => <li key={e} className="flex items-center gap-2"><Punto estado={e} /><b className="tabular-nums">{r[e]}</b><span className="text-white/70">{ESTADOS[e].texto}</span></li>)}
              </ul>
            </div>
            <Anillo parte={r.operatividad}><span className="kpi-num text-2xl font-extrabold tabular-nums">{Math.round(r.operatividad * 100)}%</span><span className="text-[10px] text-white/70 md:text-[11px]">Operatividad</span></Anillo>
          </section>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Dato icono={Footprints} etiqueta="Faltan por visitar" valor={String(r.falta)} nota={`${$$(clientes.reduce((s, c) => s + (c.estado === "falta" ? c.debe : 0), 0))} pendientes`} activa={filtro === "falta"} alTocar={() => poner("falta")} />
            <Dato icono={CircleX} etiqueta="No abonaron" valor={String(r.sinPago)} nota={`${$$(clientes.reduce((s, c) => s + (c.estado === "sinPago" ? c.debe : 0), 0))} sin cobrar`} activa={filtro === "sinPago"} alTocar={() => poner("sinPago")} />
            <Dato icono={CircleCheck} etiqueta="Abonaron" valor={String(r.pago)} nota={(() => { const n = clientes.filter((c) => c.estado === "pago" && c.debe > 0).length; return n ? `${n} aún ${n === 1 ? "debe" : "deben"}` : "Al corriente"; })()} activa={filtro === "pago"} alTocar={() => poner("pago")} />
            <Dato icono={HandCoins} etiqueta="Atrasos cobrados" valor={$$(recuperado)} nota={cobrado > 0 ? `${Math.min(100, Math.round((recuperado / cobrado) * 100))}% de lo cobrado` : "Aún sin cobros"} activa={filtro === "atraso"} alTocar={() => poner("atraso")} />
            <Dato icono={Handshake} etiqueta="Promesas de hoy" valor={String(prometen.length)} nota={`${$$(prometen.reduce((s, c) => s + Number(c.promesa!.monto), 0))} prometidos`} activa={filtro === "promesa"} alTocar={() => poner("promesa")} />
            <Dato icono={Banknote} etiqueta="Efectivo en la calle" valor={$$(enMano)} nota={pasados ? `${pasados} ${pasados === 1 ? "pasó su tope" : "pasaron su tope"}` : "Dentro de los topes"} />
          </div>

          <Card className="overflow-hidden">
            <div className="grid lg:h-[540px] lg:grid-cols-[1.7fr_1fr]">
              <div className="relative isolate h-80 lg:h-full">
                <Suspense fallback={<Skeleton className="h-full w-full rounded-none" />}>
                  <MapaVisitas clientes={visibles} equipo={gente} recorrido={persona ? recorrido : []} elegido={elegido} elegir={setElegido} vista={`${quien}|${filtro}`} />
                </Suspense>
                <ul className="absolute bottom-6 left-3 z-[1000] hidden space-y-1 sm:block rounded-lg bg-white/95 px-3 py-2 text-xs text-zinc-900 shadow-md">
                  {(["pago", "sinPago", "falta"] as const).map((e) => <li key={e} className="flex items-center gap-2"><Punto estado={e} />{ESTADOS[e].texto}</li>)}
                  <li className="flex items-center gap-2"><span aria-hidden className="h-4 w-4 rounded bg-primary" />Último registro del cobrador</li>
                </ul>
              </div>
              <div className="flex min-h-0 flex-col border-t lg:border-l lg:border-t-0">
                <div className="flex items-baseline justify-between gap-2 px-4 pt-4">
                  <h2 className="text-base font-bold">{filtro ? TITULO[filtro] : "Clientes de hoy"} ({visibles.length})</h2>
                  {filtro ? <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setFiltro(null)}>Ver todos</Button> : sinPunto > 0 && <span className="text-xs text-muted-foreground">{sinPunto} sin ubicación</span>}
                </div>
                <ListaClientes clientes={visibles} nombres={nombres} elegido={elegido} elegir={setElegido} abrir={setHistoria} />
              </div>
            </div>
          </Card>

          <ClientesDia quien={quien} nombres={nombres} abrir={setHistoria} />

          {libre && !quien && (
            <Card>
              <CardContent className="flex flex-wrap items-center gap-3 p-5">
                <p className="min-w-0 flex-1 basis-60 text-sm"><b>{libre.prestamos} {libre.prestamos === 1 ? "préstamo no tiene" : "préstamos no tienen"} cobrador.</b> Suman {$$(Number(libre.saldo))} y no aparecen en la ruta de nadie.</p>
                {data.puedeReasignar && <Button size="sm" onClick={() => setCartera({ de: "nadie" })}>Asignar</Button>}
              </CardContent>
            </Card>
          )}
          <EquipoHoy equipo={equipo} avance={(id) => avances.get(id) ?? resumenDe([])} quien={quien} elegir={elegirPersona} verDia={(p) => verDia(p, p.ultimo ? fechaNegocio(new Date(p.ultimo)) : undefined)} limites={data.puedeLimites ? setLimites : undefined} />
          <div className="grid gap-4 lg:grid-cols-3">
            <CobroDiario dias={cobroPorDia(data.serie, hoy, quien)} hoy={hoy} />
            <PorQueNo clientes={clientes} />
          </div>
          <AvisosPorRevisar verDia={verDia} />
        </>
      )}
      <Suspense fallback={null}>
        {dia && <DiaCobrador persona={dia.persona} diaInicial={dia.dia} cerrar={() => setDia(null)} />}
        {historia && <Historia clienteId={historia} cerrar={() => setHistoria(null)} />}
        {cartera && <ReasignarCartera deInicial={cartera.de} cerrar={() => setCartera(null)} />}
      </Suspense>
      {limites && <LimitesCobrador persona={limites} cerrar={() => setLimites(null)} />}
    </div>
  );
}
