import { format } from "date-fns";
import { es } from "date-fns/locale";
import { $$ } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckCircle2, Clock, AlertTriangle, TrendingUp, CalendarCheck } from "lucide-react";
import type { CobranzaKpis } from "./types";
import type { ResumenSemanal } from "./hooks";
import { KPICard } from "./cards";

interface TabResumenProps {
  kpis: CobranzaKpis;
  resumenSemanal: ResumenSemanal | undefined;
  loadingResumen: boolean;
}

export function TabResumen({
  kpis, resumenSemanal, loadingResumen,
}: TabResumenProps) {
  return (
    <>
      <Card className="border-primary/20 bg-gradient-to-br from-primary/5 to-transparent">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarCheck className="h-4 w-4 text-primary" />
              <span className="text-sm font-semibold">Resumen Semanal</span>
            </div>
            {resumenSemanal && (
              <span className="text-[10px] text-muted-foreground">
                {format(resumenSemanal.start, "dd/MM", { locale: es })} — {format(resumenSemanal.end, "dd/MM", { locale: es })}
              </span>
            )}
          </div>
          {loadingResumen ? (
            <Skeleton className="h-16 w-full" />
          ) : resumenSemanal ? (
            <>
              <div className="flex items-end justify-between gap-4">
                <div className="flex-1 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Cobrado</span>
                    <span className="font-bold text-primary">{$$(resumenSemanal.cobrado)}</span>
                  </div>
                  <Progress value={resumenSemanal.pct} className="h-3" />
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Meta semanal</span>
                    <span className="font-semibold">{$$(resumenSemanal.total)}</span>
                  </div>
                </div>
                <div className="text-center shrink-0">
                  <span className="text-3xl" role="img" aria-label="estado">
                    {resumenSemanal.pct >= 100 ? "🎉" : resumenSemanal.pct >= 70 ? "😊" : resumenSemanal.pct >= 40 ? "😐" : "😟"}
                  </span>
                  <p className="text-[10px] font-bold text-primary mt-0.5">{resumenSemanal.pct.toFixed(0)}%</p>
                </div>
              </div>
              {resumenSemanal.porCobrar > 0 && (
                <p className="text-xs text-muted-foreground">
                  Falta por cobrar: <span className="font-semibold text-foreground">{$$(resumenSemanal.porCobrar)}</span>
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground text-center py-2">Sin datos para esta semana</p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-2">
        <KPICard label="Pendientes" value={kpis.pendientes.toString()} sub={$$(kpis.porCobrar)} icon={Clock} color="text-warning" />
        <KPICard label="Cobradas" value={kpis.cobradas.toString()} sub={$$(kpis.cobrado)} icon={CheckCircle2} color="text-emerald-600 dark:text-emerald-400" />
        <KPICard label="Mora" value={$$(kpis.mora)} icon={AlertTriangle} color="text-destructive" />
        <KPICard label="Eficiencia" value={`${kpis.pct.toFixed(0)}%`} icon={TrendingUp} color="text-primary" />
      </div>
    </>
  );
}
