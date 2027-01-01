import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { usePlan } from "@/hooks/usePlan";
import { useCan } from "@/hooks/usePermisos";
import { de100, evaluar, pedirRiesgo, type Propuesta, type RiesgoCliente } from "@/lib/riesgo";
import { $$, cn } from "@/lib/utils";

const semanas = (n: number) => { const s = Math.max(1, Math.round(n)); return `${s} ${s === 1 ? "semana" : "semanas"}`; };

function Control({ texto, valor, ...p }: { texto: string; valor: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }) {
  return (
    <div>
      <p className="mb-2 flex justify-between text-[13px]"><span className="text-muted-foreground">{texto}</span><span className="kpi-num font-semibold tabular-nums">{valor}</span></p>
      <Slider aria-label={texto} value={[p.value]} min={p.min} max={p.max} step={p.step} onValueChange={([n]) => p.onChange(n)} />
    </div>
  );
}

/**
 * Cuánto prestarle a un cliente. Con `propuesta` evalúa lo que se está capturando; sin ella deja probar montos y plazos.
 * Solo aconseja: no impide prestar.
 */
export function RiesgoClienteCard({ clienteId, propuesta, usarMonto, probar }: {
  clienteId: string; propuesta?: Propuesta; usarMonto?: (n: number) => void;
  /** Solo para probar montos y plazos: las razones ya están en la pantalla. */
  probar?: RiesgoCliente;
}) {
  const { incluye } = usePlan();
  const puede = useCan("scoring", "ver") && incluye("riesgo");
  const { data: r, isLoading, error } = useQuery({
    queryKey: ["riesgo", "cliente", clienteId], enabled: puede && !!clienteId && !probar, initialData: probar, staleTime: 60_000,
    queryFn: () => pedirRiesgo<RiesgoCliente>("riesgo_cliente", { p_cliente: clienteId }),
  });
  const [prueba, setPrueba] = useState<{ monto?: number; semanas?: number }>({});
  if (!puede || error) return null;
  if (isLoading || !r) return <Skeleton className="h-64 w-full rounded-xl" />;

  const base = { semanas: Math.max(1, Math.round(r.ultimo?.semanas ?? 12)), interes: r.ultimo?.interes ?? 0.2 };
  const completa = !!propuesta && propuesta.monto > 0 && propuesta.semanas > 0;
  const sugerido = evaluar(r, { ...base, monto: 0 });
  const x: Propuesta = completa ? propuesta! : { interes: base.interes, semanas: prueba.semanas ?? base.semanas, monto: prueba.monto ?? (sugerido.hasta || sugerido.alTerminar || r.ultimo?.monto || 1000) };
  const e = evaluar(r, x);
  const limite = de100(r.empresa.limite);
  const excede = e.prob > r.empresa.limite && !e.yaCumplio;

  const consejo = {
    debe: { titulo: "Espera a que se ponga al corriente", detalle: `Debe ${$$(r.vencido)} vencidos y lleva ${r.atraso} días de atraso.` },
    plazo: { titulo: e.semanasMax >= 1 ? `Baja el plazo a ${semanas(e.semanasMax)}` : "Pasa tu límite de riesgo", detalle: `A ${semanas(x.semanas)} pasa tu límite de ${limite} de cada 100.` },
    monto: e.hasta
      ? { titulo: `Mejor hasta ${$$(e.hasta)}`, detalle: `Pagaría ${$$(e.semanal)} por semana${r.pagoMax ? ` y lo más que ha pagado bien son ${$$(r.pagoMax)}` : "; es más de lo que sueles prestar la primera vez"}.` }
      : { titulo: "Espera a que termine lo que debe", detalle: r.pagoMax == null ? "Aún no lleva suficientes cuotas para saber cómo paga." : `Ya paga ${$$(r.carga)} por semana, cerca de lo más que ha demostrado.` },
    ok: { titulo: "Sí se le puede prestar", detalle: e.hasta != null ? `Hasta ${$$(e.hasta)} a ${semanas(x.semanas)}.` : `Dentro de tu límite de ${limite} de cada 100.` },
  }[e.veredicto];

  const razones: { texto: string; bien: boolean | null }[] = [
    r.n ? { texto: `Pagó a tiempo ${r.a} de ${r.n} cuotas`, bien: r.a / r.n >= 0.7 } : { texto: "No tiene historia contigo", bien: null },
    ...(r.nr >= 3 ? [{ texto: `De sus últimas ${r.nr}, ${r.ar} a tiempo`, bien: r.ar / r.nr >= 0.7 }] : []),
    ...(r.terminados ? [{ texto: `Terminó ${r.terminados} ${r.terminados === 1 ? "crédito" : "créditos"}`, bien: true }] : []),
    ...(r.pagoMax ? [{ texto: `Lo más que ha pagado bien: ${$$(r.pagoMax)} por semana`, bien: null }] : []),
    ...(r.carga > 0 ? [{ texto: `Hoy ya paga ${$$(r.carga)} por semana`, bien: null }] : []),
  ];
  const cuando = [
    r.vencido > 0 && `Cuando pague los ${$$(r.vencido)} vencidos.`,
    !!e.alTerminar && e.alTerminar > (e.hasta ?? 0) && `Al terminar lo que debe: hasta ${$$(e.alTerminar)}.`,
    r.vencido <= 0 && !!e.conSeis && e.conSeis > (e.hasta ?? 0) && `Con 6 pagos puntuales más: hasta ${$$(e.conSeis)}.`,
  ].filter(Boolean) as string[];
  const maximo = Math.max(2000, Math.ceil(((Math.max(e.hasta ?? 0, e.alTerminar ?? 0, r.ultimo?.monto ?? 0) || 5000) * 2) / 1000) * 1000);

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">{probar ? "Prueba otro monto o plazo" : "¿Cuánto prestarle?"}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className={cn("rounded-2xl p-4", e.veredicto === "ok" ? "bg-success/10" : "bg-destructive/10")}>
          <p className="text-base font-bold">{consejo.titulo}</p>
          <p className="text-[13px] text-muted-foreground">{consejo.detalle}</p>
          {usarMonto && e.veredicto === "monto" && !!e.hasta && <Button size="sm" variant="outline" className="mt-3" onClick={() => usarMonto(e.hasta!)}>Usar {$$(e.hasta)}</Button>}
        </div>

        <div>
          <p className="flex items-baseline gap-2"><span className={cn("kpi-num shrink-0 text-4xl font-bold tabular-nums", excede && "text-destructive")}>{de100(e.prob)}</span>
            <span className="text-[13px] leading-tight">de cada 100 clientes así se atrasarían más de 30 días</span></p>
          <div className="relative mt-3 h-2 rounded-full bg-muted">
            <div className={cn("h-full rounded-full", excede ? "bg-destructive" : "bg-success")} style={{ width: `${e.prob * 100}%` }} />
            <div className="absolute -top-1 h-4 w-0.5 bg-foreground" style={{ left: `${r.empresa.limite * 100}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Tu límite es {limite}.{e.yaCumplio && " Se respeta el plazo porque ya terminó bien uno así."} Con los datos que hay, el número real puede estar entre {de100(e.banda[0])} y {de100(e.banda[1])}.</p>
        </div>

        {!completa && (
          <div className="space-y-4">
            <Control texto="Monto" valor={$$(x.monto)} value={x.monto} min={500} max={maximo} step={100} onChange={(monto) => setPrueba((p) => ({ ...p, monto }))} />
            <Control texto="Plazo" valor={semanas(x.semanas)} value={x.semanas} min={1} max={Math.max(26, base.semanas)} step={1} onChange={(s) => setPrueba((p) => ({ ...p, semanas: s }))} />
          </div>
        )}

        <dl className="grid grid-cols-3 gap-2 text-center">
          {[["Interés si paga", e.ganancia], ["Pérdida esperada", e.perdida], ["Te quedaría", e.queda]].map(([t, v]) => (
            <div key={t as string} className="rounded-xl bg-muted/60 px-2 py-2.5"><dt className="text-[11px] text-muted-foreground">{t}</dt><dd className="kpi-num text-sm font-bold tabular-nums">{(v as number) < 0 && "-"}{$$(Math.abs(Math.round(v as number)))}</dd></div>
          ))}
        </dl>

        {!probar && <div>
          <p className="mb-1 text-[13px] font-semibold">Por qué</p>
          <ul className="space-y-1 text-[13px]">
            {razones.map((z) => <li key={z.texto} className="flex justify-between gap-3"><span>{z.texto}</span>{z.bien != null && <span className={cn("shrink-0 font-medium", z.bien ? "text-success" : "text-destructive")}>{z.bien ? "A favor" : "En contra"}</span>}</li>)}
          </ul>
        </div>}
        {!probar && cuando.length > 0 && <div><p className="mb-1 text-[13px] font-semibold">Cuándo más</p>{cuando.map((t) => <p key={t} className="text-[13px]">{t}</p>)}</div>}
      </CardContent>
    </Card>
  );
}
