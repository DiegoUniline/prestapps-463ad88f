import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { recibirJornada, traerEntregas, type Jornada } from "@/lib/jornada";
import { $$, errorMessage, fmtDateTime } from "@/lib/utils";

const cifra = (n: unknown) => Math.round(Number(n || 0) * 100) / 100;

function Entrega({ j, cajas }: { j: Jornada; cajas: { id: string; nombre: string }[] }) {
  const queryClient = useQueryClient();
  // Lo que el cobrador vio al cerrar; si después se anuló o liquidó un cobro, ya no coincide.
  const alCerrar = cifra(cifra(j.contado) - cifra(j.diferencia));
  const cambio = alCerrar !== cifra(j.esperado);
  const [recibido, setRecibido] = useState(cambio ? "" : String(cifra(j.contado)));
  const [caja, setCaja] = useState(cajas.length === 1 ? cajas[0].id : "");
  const [ocupado, setOcupado] = useState(false);
  const dif = recibido === "" ? 0 : cifra(Number(recibido) - cifra(j.esperado));

  const recibir = async () => {
    setOcupado(true);
    try {
      await recibirJornada(j, caja, Number(recibido));
      toast.success(`Entrega de ${j.cobrador} recibida`);
      invalidateFinanceQueries(queryClient);
      for (const k of ["entregas", "pagos-no-liquidados", "historial-cortes"]) void queryClient.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      toast.error(errorMessage(e) || "No se pudo recibir");
      void queryClient.invalidateQueries({ queryKey: ["entregas"] });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="grid gap-4 border-t border-border/60 py-4 first:border-0 first:pt-0 last:pb-0 lg:grid-cols-[1.4fr_1fr]">
      <div>
        <p className="font-semibold">{j.cobrador}</p>
        <p className="text-xs text-muted-foreground">Cerró el {fmtDateTime(j.cerrada_at)} · Cobros: {j.cobros} · Visitas: {j.visitas}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          {[["Fondo", j.fondo], ["Efectivo cobrado", j.efectivo], ["Gastos", j.gastos], ["Debe entregar", j.esperado], ["Contó", j.contado], ["Transferencias y otros", j.otros]].map(([k, v]) => (
            <div key={k as string}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{$$(cifra(v))}</dd></div>
          ))}
        </dl>
        {j.gastos_nota && <p className="mt-2 text-[13px]">Gastos: {j.gastos_nota}</p>}
        {j.motivo && <p className="mt-1 text-[13px]">Motivo de la diferencia: {j.motivo}</p>}
        {cambio && <p className="mt-2 text-[13px] font-medium text-destructive">Los cobros cambiaron después del cierre: debía entregar {$$(alCerrar)} y ahora {$$(cifra(j.esperado))}. Vuelve a contar.</p>}
      </div>
      <div className="grid grid-cols-2 items-start gap-3">
        <div className="space-y-1.5"><Label htmlFor={`r-${j.id}`}>Efectivo recibido</Label>
          <Input id={`r-${j.id}`} type="number" inputMode="decimal" min="0" step="0.01" value={recibido} onChange={(e) => setRecibido(e.target.value)} /></div>
        <div className="space-y-1.5"><Label>Entra a la caja</Label>
          <SearchableSelect options={cajas.map((c) => ({ value: c.id, label: c.nombre }))} value={caja} onValueChange={setCaja} placeholder="Elegir caja" /></div>
        <p className="col-span-2 min-h-5 text-[13px]">{dif !== 0 && <>{dif < 0 ? "Faltan" : "Sobran"} <b>{$$(Math.abs(dif))}</b>. Se registrará en la caja.</>}</p>
        <Button className="col-span-2" disabled={ocupado || !caja || recibido === "" || Number(recibido) < 0} onClick={recibir}>
          {ocupado && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Recibir y liquidar
        </Button>
      </div>
    </div>
  );
}

/** Cajas que los cobradores ya cerraron en su teléfono y falta recibir. */
export function EntregasPorRecibir({ cajas }: { cajas: { id: string; nombre: string }[] }) {
  const { data = [] } = useQuery({ queryKey: ["entregas"], queryFn: traerEntregas });
  if (!data.length) return null;
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Entregas por recibir</CardTitle></CardHeader>
      <CardContent>{data.map((j) => <Entrega key={`${j.id}:${j.esperado}`} j={j} cajas={cajas} />)}</CardContent>
    </Card>
  );
}
