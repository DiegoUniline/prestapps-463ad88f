import { useEffect, useState } from "react";
import { CalendarClock, HandHeart, PiggyBank, Save } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useEmpresaConfig, useSaveEmpresaConfig } from "@/hooks/useEmpresaConfig";

// ── Tab: Cobros (abonos a capital y condonaciones) ──
export function CobrosTab() {
  const { data } = useEmpresaConfig();
  const guardar = useSaveEmpresaConfig();
  const [abono, setAbono] = useState(true);
  const [dias, setDias] = useState(false);
  const [tope, setTope] = useState("0");
  useEffect(() => { if (data) { setAbono(data.permite_abono_capital); setDias(data.interes_por_dias); setTope(String(data.condonacion_tope)); } }, [data]);
  if (!data) return <Skeleton className="h-64 max-w-2xl rounded-xl" />;
  const n = Number(tope), mal = !(n >= 0 && n <= 1_000_000);
  const permisos = <Link to="/permisos" className="font-semibold text-primary underline-offset-2 hover:underline">Permisos</Link>;
  return (
    <Card className="max-w-2xl">
      <CardContent className="divide-y p-0">
        <div className="flex items-start gap-4 p-5">
          <PiggyBank className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <label htmlFor="abono-capital" className="text-[15px] font-bold">Permitir abonos a capital</label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Si un cliente paga de más, se puede bajar su deuda: menos cuotas o cuota más baja. Dejas de ganar el interés de lo que ya no debe. Quién puede hacerlo se elige en {permisos}.</p>
          </div>
          <Switch id="abono-capital" checked={abono} onCheckedChange={setAbono} />
        </div>
        <div className="flex items-start gap-4 p-5">
          <HandHeart className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <label htmlFor="tope-condonar" className="text-[15px] font-bold">Lo que un cobrador puede condonar solo</label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Por crédito y por día. Arriba de eso te pide autorización. Con 0 siempre la pide. Quien tiene el permiso de condonar en {permisos} no tiene tope.</p>
            <div className="relative mt-3 w-44">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
              <Input id="tope-condonar" type="number" inputMode="decimal" min="0" step="1" value={tope} onChange={(e) => setTope(e.target.value)} aria-invalid={mal} className="h-11 pl-7 text-base font-semibold" />
            </div>
          </div>
        </div>
        <div className="flex items-start gap-4 p-5">
          <CalendarClock className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <label htmlFor="por-dias" className="text-[15px] font-bold">Solo intereses: cobrar por días al liquidar</label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Si el cliente liquida a medio periodo, paga solo los días que pasaron. Apagado, paga el periodo completo. Se aplica a los préstamos nuevos y se puede cambiar en cada uno al crearlo.</p>
          </div>
          <Switch id="por-dias" checked={dias} onCheckedChange={setDias} />
        </div>
        <div className="p-5">
          <Button disabled={mal || guardar.isPending} onClick={() => guardar.mutate({ ...data, permite_abono_capital: abono, interes_por_dias: dias, condonacion_tope: Math.round(n * 100) / 100 })}>
            <Save className="mr-1.5 h-4 w-4" />{guardar.isPending ? "Guardando" : "Guardar"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
