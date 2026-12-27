import { Settings2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { horaCorta, iniciales, type EstadoVisita, type Integrante } from "@/lib/supervision";
import { tarjetaFiltro } from "@/lib/tarjetaFiltro";
import { $$, cn } from "@/lib/utils";
import { BarraVisitas } from "./piezas";

const CAJA = { abierta: "Caja abierta", cerrada: "Entrega por recibir", recibida: "Entregó su caja" };
const pct = (n: number) => `${Math.round(n * 100)}%`;

export type Avance = Record<EstadoVisita, number> & { total: number; atendidos: number; operatividad: number; efectividad: number; porCobrar: number };

function Tarjeta({ p, a, lugar, elegido, elegir, verDia, limites }: { p: Integrante; a: Avance; lugar: number; elegido: boolean; elegir: () => void; verDia: () => void; limites?: () => void }) {
  const pasado = p.tope != null && p.enMano > p.tope;
  const notas = [
    pasado && `Pasó su tope de ${$$(p.tope!)}`,
    p.incumplidas > 0 && `${p.incumplidas} ${p.incumplidas === 1 ? "promesa vencida" : "promesas vencidas"}`,
    p.sinSubir > 0 && `${p.sinSubir} sin subir`,
    !p.ultimo && a.total > 0 && "Sin registros hoy",
  ].filter(Boolean);
  return (
    <div {...tarjetaFiltro(elegido, elegir)} aria-label={`Ver solo a ${p.nombre}`} className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-3">
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold", lugar === 1 && p.cobrado > 0 ? "bg-primary text-primary-foreground" : "bg-[#161619] text-white")}>{iniciales(p.nombre)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{p.nombre}{!p.activo && <span className="font-normal text-muted-foreground"> · Inactivo</span>}</p>
          <p className="truncate text-xs text-muted-foreground">{p.caja ? CAJA[p.caja] : "Sin abrir caja"}{p.ultimo && ` · ${horaCorta(p.ultimo)}`}</p>
        </div>
        <p className="kpi-num shrink-0 text-xl font-extrabold tabular-nums">{$$(p.cobrado)}</p>
      </div>
      <div>
        <BarraVisitas n={a} />
        <p className="mt-1.5 flex justify-between text-xs"><span><b className="tabular-nums">{a.atendidos} de {a.total}</b> visitas</span><span className="text-muted-foreground">{a.falta > 0 ? `${a.falta === 1 ? "Falta" : "Faltan"} ${a.falta}` : a.total ? "Terminó" : "Sin visitas"}</span></p>
        {p.meta != null && (
          <div className="mt-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-primary/15"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (p.cobrado / p.meta) * 100)}%` }} /></div>
            <p className="mt-1 text-xs"><b className="tabular-nums">{pct(p.cobrado / p.meta)}</b> de su meta de {$$(p.meta)}</p>
          </div>
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2 border-t border-border/60 pt-3 text-center">
        {[["Por cobrar", $$(a.porCobrar)], ["Efectividad", a.atendidos ? pct(a.efectividad) : "—"], ["En mano", $$(p.enMano)]].map(([k, v], i) => (
          <div key={k} className="min-w-0"><dd className={cn("kpi-num truncate text-sm font-bold tabular-nums", i === 2 && pasado && "text-destructive")}>{v}</dd><dt className="text-[11px] text-muted-foreground">{k}</dt></div>
        ))}
      </dl>
      {notas.length > 0 && <p className="flex items-start gap-1.5 text-xs font-medium"><TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-warning" />{notas.join(" · ")}</p>}
      <div className="mt-auto flex gap-2" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Button variant="outline" size="sm" className="flex-1" onClick={verDia}>Ver el día</Button>
        {limites && <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Meta y tope de ${p.nombre}`} title="Meta y tope" onClick={limites}><Settings2 className="h-4 w-4" /></Button>}
      </div>
    </div>
  );
}

export function EquipoHoy({ equipo, avance, quien, elegir, verDia, limites }: {
  equipo: Integrante[]; avance: (id: string) => Avance; quien: string | null; elegir: (id: string) => void; verDia: (p: Integrante) => void; limites?: (p: Integrante) => void;
}) {
  const orden = [...equipo].sort((a, b) => b.cobrado - a.cobrado || b.visitas - a.visitas || a.nombre.localeCompare(b.nombre));
  return (
    <section className="space-y-3">
      <h2 className="text-base font-bold">Equipo</h2>
      {orden.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {orden.map((p, i) => <Tarjeta key={p.id} p={p} a={avance(p.id)} lugar={i + 1} elegido={quien === p.id} elegir={() => elegir(p.id)} verDia={() => verDia(p)} limites={limites && (() => limites(p))} />)}
        </div>
      ) : <p className="rounded-xl border bg-card py-8 text-center text-sm text-muted-foreground">Aún no hay cobradores con préstamos asignados.</p>}
    </section>
  );
}
