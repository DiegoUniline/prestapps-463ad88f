import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MOTIVOS } from "@/lib/ruta";
import type { ClienteHoy } from "@/lib/supervision";
import { $$, cn } from "@/lib/utils";

const letra = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { weekday: "narrow", timeZone: "UTC" });
const largo = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export function CobroDiario({ dias, hoy }: { dias: { dia: string; monto: number }[]; hoy: string }) {
  const previos = dias.filter((d) => d.dia !== hoy);
  const promedio = previos.reduce((s, d) => s + d.monto, 0) / (previos.length || 1);
  const max = Math.max(...dias.map((d) => d.monto), 1);
  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex-row items-baseline justify-between space-y-0 pb-2">
        <CardTitle className="text-base">Cobrado por día</CardTitle>
        <p className="text-xs text-muted-foreground">Promedio diario <b className="tabular-nums text-foreground">{$$(promedio)}</b></p>
      </CardHeader>
      <CardContent>
        <div className="relative mt-8 h-40">
          <div className="absolute inset-x-0 z-10 border-t-[1.5px] border-dashed border-muted-foreground/70" style={{ bottom: `${(promedio / max) * 100}%` }} />
          <ul className="flex h-full items-end gap-1 border-b sm:gap-2">
            {dias.map((d) => (
              <li key={d.dia} tabIndex={0} aria-label={`${largo(d.dia)}: ${$$(d.monto)}`} className="group relative flex h-full flex-1 items-end justify-center outline-none">
                <div className={cn("w-full max-w-6 rounded-t transition-colors", d.dia === hoy ? "bg-primary" : "bg-zinc-300 group-hover:bg-zinc-400 group-focus:bg-zinc-400 dark:bg-zinc-600")} style={{ height: d.monto ? `max(3px, ${(d.monto / max) * 100}%)` : 0 }} />
                <div className="pointer-events-none absolute bottom-full z-20 mb-1 hidden whitespace-nowrap rounded-md bg-[#161619] px-2 py-1 text-center text-xs text-white shadow group-first:left-0 group-last:right-0 group-hover:block group-focus:block"><b className="block tabular-nums">{$$(d.monto)}</b><span className="opacity-75">{largo(d.dia)}</span></div>
              </li>
            ))}
          </ul>
        </div>
        <div aria-hidden className="mt-1 flex gap-1 sm:gap-2">{dias.map((d) => <span key={d.dia} className={cn("flex-1 text-center text-[11px] uppercase text-muted-foreground", d.dia === hoy && "font-bold normal-case text-foreground")}>{d.dia === hoy ? "Hoy" : letra(d.dia)}</span>)}</div>
      </CardContent>
    </Card>
  );
}

/** Qué pasó en las visitas que terminaron sin pago. */
export function PorQueNo({ clientes }: { clientes: ClienteHoy[] }) {
  const sin = clientes.filter((c) => c.estado === "sinPago");
  const filas = MOTIVOS.map((m) => ({ ...m, n: sin.filter((c) => c.visita?.resultado === m.valor).length })).sort((a, b) => b.n - a.n);
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Por qué no abonaron</CardTitle></CardHeader>
      <CardContent>
        {sin.length ? (
          <ul className="space-y-4">
            {filas.map((f) => (
              <li key={f.valor}>
                <p className="flex justify-between text-sm"><span>{f.texto}</span><b className="tabular-nums">{f.n}</b></p>
                <div className="mt-1 h-2 rounded-r bg-muted"><div className="h-full rounded-r bg-[#f59e0b]" style={{ width: `${(f.n / sin.length) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        ) : <p className="py-8 text-center text-sm text-muted-foreground">Ninguna visita sin pago hoy.</p>}
      </CardContent>
    </Card>
  );
}
