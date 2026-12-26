import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { fechaNegocio, hoyNegocio } from "@/lib/fechaNegocio";
import { pedir, type Integrante, type SupervisionHoy } from "@/lib/supervision";
import { $$, cn } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";
import { AvisosPorRevisar } from "./supervision/AvisosPorRevisar";
import { LimitesCobrador } from "./supervision/LimitesCobrador";

const DiaCobrador = lazy(() => import("./supervision/DiaCobrador"));
const ReasignarCartera = lazy(() => import("./supervision/ReasignarCartera"));

const CAJA = { abierta: "Caja abierta", cerrada: "Entrega por recibir", recibida: "Entregó su caja" };
const hora = (h: string) => new Date(h).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Mexico_City" });

function Avance({ etiqueta, valor, parte }: { etiqueta: string; valor: string; parte: number }) {
  return (
    <div>
      <p className="flex justify-between gap-2 text-xs"><span className="text-muted-foreground">{etiqueta}</span><span className="font-semibold tabular-nums">{valor}</span></p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, parte * 100))}%` }} /></div>
    </div>
  );
}

function Persona({ p, verDia, limites }: { p: Integrante; verDia: () => void; limites?: () => void }) {
  const pasado = p.tope != null && p.enMano > p.tope;
  const notas = [
    p.promesas > 0 && `${p.promesas} ${p.promesas === 1 ? "promesa" : "promesas"} para hoy (${$$(p.prometido)})`,
    p.incumplidas > 0 && `${p.incumplidas} ${p.incumplidas === 1 ? "promesa vencida" : "promesas vencidas"}`,
    p.sinSubir > 0 && `${p.sinSubir} sin subir`,
  ].filter(Boolean);
  return (
    <li className="grid gap-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[1.3fr_1.4fr_1fr_auto] lg:items-center lg:gap-6">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{p.nombre}{!p.activo && <span className="font-normal text-muted-foreground"> · Inactivo</span>}</p>
        <p className="text-xs text-muted-foreground">{p.caja ? CAJA[p.caja] : "Sin abrir caja"}{p.ultimo && ` · Último registro ${hora(p.ultimo)}`}</p>
        {notas.length > 0 && <p className="mt-0.5 text-xs">{notas.join(" · ")}</p>}
      </div>
      <div className="space-y-2">
        <Avance etiqueta="Visitas" valor={`${p.atendidos} de ${p.visitas}`} parte={p.visitas ? p.atendidos / p.visitas : 0} />
        {p.meta ? <Avance etiqueta="Meta" valor={`${$$(p.cobrado)} de ${$$(p.meta)}`} parte={p.cobrado / p.meta} /> : (
          <p className="flex justify-between text-xs"><span className="text-muted-foreground">Cobrado hoy</span><span className="font-semibold tabular-nums">{$$(p.cobrado)}</span></p>
        )}
      </div>
      <div className="flex justify-between lg:block">
        <p className="text-xs text-muted-foreground">Efectivo en mano</p>
        <p className="text-right lg:text-left">
          <span className={cn("kpi-num text-sm font-bold tabular-nums", pasado && "text-destructive")}>{$$(p.enMano)}</span>
          {p.tope != null && <span className={cn("block text-xs", pasado ? "font-medium text-destructive" : "text-muted-foreground")}>{pasado ? "Pasó su tope de" : "Tope"} {$$(p.tope)}</span>}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" className="flex-1" onClick={verDia}>Ver el día</Button>
        {limites && <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Meta y tope de ${p.nombre}`} title="Meta y tope" onClick={limites}><Settings2 className="h-4 w-4" /></Button>}
      </div>
    </li>
  );
}

/** Cómo va el equipo hoy y qué hay que corregir antes de que termine el día. */
export default function SupervisionPage() {
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["supervision", "hoy", empresaId],
    enabled: !!empresaId,
    queryFn: () => pedir<SupervisionHoy>("supervision_hoy"),
    refetchInterval: 60_000,
  });
  const [dia, setDia] = useState<{ persona: { id: string; nombre: string }; dia: string } | null>(null);
  const [limites, setLimites] = useState<Integrante | null>(null);
  const [cartera, setCartera] = useState<{ de?: string } | null>(null);

  const equipo = data?.equipo ?? [];
  const libre = data?.sinAsignar;
  const suma = (k: "visitas" | "atendidos" | "enMano" | "promesas") => equipo.reduce((s, p) => s + Number(p[k]), 0) + (k !== "enMano" ? Number(libre?.[k] ?? 0) : 0);
  const verDia = (persona: { id: string; nombre: string }, d = hoyNegocio()) => setDia({ persona: { id: persona.id, nombre: persona.nombre }, dia: d });

  return (
    <div className="space-y-4">
      <PageHeader title="Supervisión" description="Avance de hoy" actions={data?.puedeReasignar && <Button variant="outline" onClick={() => setCartera({})}>Reasignar cartera</Button>} />
      {isLoading ? <><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></> : !data ? (
        <Card><CardContent className="py-10 text-center text-sm">{error ? "No se pudo cargar la supervisión." : "Sin datos."} <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></CardContent></Card>
      ) : (
        <>
          <Card>
            <CardContent className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 lg:grid-cols-4">
              {[["Cobrado hoy", $$(Number(data.cobrado))], ["Visitas", `${suma("atendidos")} de ${suma("visitas")}`], ["Efectivo en la calle", $$(suma("enMano"))], ["Promesas para hoy", String(suma("promesas"))]].map(([k, v]) => (
                <div key={k}><p className="text-xs text-muted-foreground">{k}</p><p className="kpi-num text-xl font-bold tabular-nums">{v}</p></div>
              ))}
            </CardContent>
          </Card>
          {libre && (
            <Card>
              <CardContent className="flex flex-wrap items-center gap-3 p-5">
                <p className="min-w-0 flex-1 basis-60 text-sm"><b>{libre.prestamos} {libre.prestamos === 1 ? "préstamo no tiene" : "préstamos no tienen"} cobrador.</b> Suman {$$(Number(libre.saldo))} y no aparecen en la ruta de nadie.</p>
                {data.puedeReasignar && <Button size="sm" onClick={() => setCartera({ de: "nadie" })}>Asignar</Button>}
              </CardContent>
            </Card>
          )}
          <AvisosPorRevisar verDia={verDia} />
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Equipo</CardTitle></CardHeader>
            <CardContent>
              {equipo.length ? (
                <ul className="divide-y divide-border/60">{equipo.map((p) => <Persona key={p.id} p={p} verDia={() => verDia(p, p.ultimo ? fechaNegocio(new Date(p.ultimo)) : undefined)} limites={data.puedeLimites ? () => setLimites(p) : undefined} />)}</ul>
              ) : <p className="py-6 text-center text-sm text-muted-foreground">Aún no hay cobradores con préstamos asignados.</p>}
            </CardContent>
          </Card>
        </>
      )}
      <Suspense fallback={null}>
        {dia && <DiaCobrador persona={dia.persona} diaInicial={dia.dia} cerrar={() => setDia(null)} />}
        {cartera && <ReasignarCartera deInicial={cartera.de} cerrar={() => setCartera(null)} />}
      </Suspense>
      {limites && <LimitesCobrador persona={limites} cerrar={() => setLimites(null)} />}
    </div>
  );
}
