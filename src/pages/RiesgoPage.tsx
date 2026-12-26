import { tarjetaFiltro } from "@/lib/tarjetaFiltro";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { CobrarCliente } from "@/pages/cobrador-view/movil/CobrarCliente";
import { de100, pedirRiesgo, type CreditoEnRiesgo, type RiesgoCartera } from "@/lib/riesgo";
import { $$, cn, errorMessage } from "@/lib/utils";
import { useEmpresaStore } from "@/stores/empresaStore";

function Limite({ inicial, editable }: { inicial: number; editable: boolean }) {
  const queryClient = useQueryClient();
  const [n, setN] = useState(Math.round(inicial * 100));
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      await pedirRiesgo("riesgo_limite", { p_limite: n / 100 });
      await queryClient.invalidateQueries({ queryKey: ["riesgo"] });
      toast.success("Límite guardado");
    } catch (e) {
      toast.error(errorMessage(e) || "No se pudo guardar");
    } finally {
      setGuardando(false);
    }
  };
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Tu límite para prestar</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-[13px]">Aceptas que hasta <b className="kpi-num tabular-nums">{n} de cada 100</b> créditos se atrasen más de 30 días. Arriba de eso, al prestar te aconseja bajar el plazo.</p>
        {editable && (
          <div className="flex items-center gap-4">
            <Slider aria-label="Límite de riesgo" value={[n]} min={5} max={60} step={1} onValueChange={([v]) => setN(v)} />
            <Button size="sm" disabled={guardando || n === Math.round(inicial * 100)} onClick={guardar}>Guardar</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function RiesgoPage() {
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const { data: d, isLoading, error, refetch } = useQuery({ queryKey: ["riesgo", "cartera", empresaId], queryFn: () => pedirRiesgo<RiesgoCartera>("riesgo_cartera"), staleTime: 60_000 });
  const [cobrar, setCobrar] = useState<CreditoEnRiesgo | null>(null);
  const [todos, setTodos] = useState(false);
  const [pasados, setPasados] = useState(false);

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-48" /><Skeleton className="h-28 w-full" /><Skeleton className="h-72 w-full" /></div>;
  if (error || !d) return <div className="py-16 text-center"><p className="text-sm font-semibold">No se pudo calcular el riesgo</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Reintentar</Button></div>;

  const { empresa: e, comprobacion: c } = d;
  const ocho = d.pasan.find((p) => p.dias === 8);
  const enLista = pasados ? d.lista.filter((x) => x.atraso > 30) : d.lista;
  const lista = todos ? enLista : enLista.slice(0, 15);
  const cifras = [
    { t: "Por cobrar", v: $$(d.saldo), n: `${d.creditos} créditos` },
    { t: "En riesgo", v: $$(Math.round(d.enRiesgo)), n: "De pasar de 30 días de atraso en 6 meses" },
    { t: "Ya pasó de 30 días", v: $$(d.saldoPasados), n: `${d.pasados} ${d.pasados === 1 ? "crédito" : "créditos"}` },
    { t: "Pérdida esperada", v: $$(Math.round(d.perdida)), n: `Se pierden ${de100(e.perdida)} de cada $100 en los que se atrasan` },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Riesgo" description="A quién atender primero y qué tan probable es que no te paguen a tiempo" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cifras.map((x) => (
          <Card key={x.t} {...(x.t === "Ya pasó de 30 días" ? tarjetaFiltro(pasados, () => setPasados(!pasados)) : {})}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{x.t}</p><p className="kpi-num text-xl font-bold tabular-nums md:text-2xl">{x.v}</p><p className="text-[11px] text-muted-foreground">{x.n}</p></CardContent></Card>
        ))}
      </div>

      {e.creditos < 30 && <p className="rounded-xl bg-muted px-4 py-3 text-[13px]">Tienes {e.creditos} {e.creditos === 1 ? "crédito" : "créditos"} con 60 días o más. Mientras juntas 30, estas cifras son una referencia general y no el comportamiento de tus clientes.</p>}

      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr] lg:items-start">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">A quién atender hoy</CardTitle><p className="text-[13px] text-muted-foreground">Ordenado por dinero en riesgo, no por días de atraso</p></CardHeader>
          <CardContent>
            {lista.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Nadie tiene atraso</p> : (
              <ul className="divide-y divide-border/60">
                {lista.map((x) => (
                  <li key={x.id} className="flex items-center gap-3 py-2.5">
                    <Link to={`/cobranza/cliente/${x.clienteId}`} className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{x.cliente}</span>
                      <span className="block text-xs text-muted-foreground">{x.folio} · {x.atraso} {x.atraso === 1 ? "día" : "días"} · saldo {$$(x.saldo)}</span>
                    </Link>
                    <span className="flex shrink-0 flex-col items-end"><span className="kpi-num text-sm font-bold tabular-nums">{$$(Math.round(x.riesgo))}</span>
                      <span className={cn("text-[11px]", x.atraso > 30 ? "font-medium text-destructive" : "text-muted-foreground")}>{x.atraso > 30 ? "Pasó de 30 días" : `${de100(x.prob)} de cada 100`}</span></span>
                    <Button size="sm" variant="outline" onClick={() => setCobrar(x)}>Cobrar</Button>
                  </li>
                ))}
              </ul>
            )}
            {enLista.length > lista.length && <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => setTodos(true)}>Ver los {enLista.length}</Button>}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">{ocho ? `Con 8 días de atraso, ${de100(ocho.prob)} de cada 100 cuotas pasan de 30` : "Cuotas que pasan de 30 días"}</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-3">
                {d.pasan.map((p) => (
                  <li key={p.dias} className="grid grid-cols-[92px_1fr_32px] items-center gap-3 text-[13px]">
                    <span className="text-muted-foreground">{p.dias === 1 ? "1 día o más" : `${p.dias} o más`}</span>
                    <span className="h-3 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${p.prob * 100}%` }} /></span>
                    <span className="kpi-num text-right font-semibold tabular-nums">{de100(p.prob)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">Calculado con tus cuotas{(ocho?.n ?? 0) < 40 ? "; como aún son pocas, se completa con una referencia general" : ""}.</p>
            </CardContent>
          </Card>
          <Limite key={e.limite} inicial={e.limite} editable={d.puedeLimite} />
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">¿Qué tanto atina?</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 text-[13px]">
              <p>{e.creditos ? `De tus ${e.creditos} créditos con 60 días o más, ${e.malos} ${e.malos === 1 ? "pasó" : "pasaron"} de 30 días de atraso. La fórmula general esperaba ${Math.round(e.esperados)}, y ya se ajustó a tu empresa.` : "Aún no tienes créditos con 60 días o más: se usa la fórmula general."}</p>
              <p className="text-muted-foreground">{c.n ? `De ${c.n} créditos evaluados al prestarse esperaba ${Math.round(c.previstos)} atrasados y hubo ${c.malos}.` : "Desde ahora cada crédito nuevo guarda su probabilidad, para compararla después con lo que pasó."}</p>
            </CardContent>
          </Card>
        </div>
      </div>
      {cobrar && <CobrarCliente clienteId={cobrar.clienteId} nombre={cobrar.cliente} cerrar={() => setCobrar(null)} />}
    </div>
  );
}
