import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Clock } from "lucide-react";
import type { CuotaCobrador, PendienteGrupo } from "./types";
import { CuotaCard, EmptyCard, LoadingCards, PrestamoGroupCard } from "./cards";

interface TabCobranzaProps {
  pendientesGrupos: PendienteGrupo[];
  loadingCuotas: boolean;
  filtered: CuotaCobrador[];
  cobranzaSubTab: "por-cobrar" | "cobradas";
  setCobranzaSubTab: (value: "por-cobrar" | "cobradas") => void;
  collectedStopsCount: number;
  grupoExpanded: Set<string>;
  toggleGrupo: (prestamoId: string) => void;
  openPagoGrupo: (g: PendienteGrupo) => void;
  navigate: (path: string) => void;
  setDrawerPrestamoId: (id: string) => void;
  setDrawerOpen: (open: boolean) => void;
  setHistorialPrestamoId: (id: string) => void;
  setHistorialNombre: (nombre: string) => void;
  setHistorialOpen: (open: boolean) => void;
  setVisitaItem: (item: CuotaCobrador) => void;
  setVisitaOpen: (open: boolean) => void;
  setPromesaItem: (item: CuotaCobrador) => void;
  setPromesaOpen: (open: boolean) => void;
  cobradas: CuotaCobrador[];
  expanded: Set<string>;
  toggleExpand: (cuotaId: string) => void;
  openPago: (item: CuotaCobrador) => void;
  openHistorial: (item: CuotaCobrador) => void;
  openDrawer: (item: CuotaCobrador) => void;
  handleResend: (item: CuotaCobrador) => void;
  resending: string | null;
}

export function TabCobranza({
  pendientesGrupos, loadingCuotas, filtered, cobranzaSubTab,
  setCobranzaSubTab, collectedStopsCount, grupoExpanded, toggleGrupo, openPagoGrupo, navigate,
  setDrawerPrestamoId, setDrawerOpen, setHistorialPrestamoId, setHistorialNombre,
  setHistorialOpen, setVisitaItem, setVisitaOpen, setPromesaItem, setPromesaOpen, cobradas,
  expanded, toggleExpand, openPago, openHistorial, openDrawer, handleResend, resending,
}: TabCobranzaProps) {
  return (
    <>
      {loadingCuotas ? (
        <LoadingCards />
      ) : filtered.length === 0 ? (
        <EmptyCard icon={CheckCircle2} title="Sin cuotas en este rango" subtitle="No hay cuotas asignadas para este periodo." />
      ) : (
        <Tabs value={cobranzaSubTab} onValueChange={(v) => setCobranzaSubTab(v as "por-cobrar" | "cobradas")} className="w-full">
          <TabsList className="grid h-11 w-full grid-cols-2 rounded-xl">
            <TabsTrigger value="por-cobrar" className="gap-1 rounded-lg text-xs data-[state=active]:shadow-sm">
              <Clock className="h-3 w-3" />
              Por cobrar
              {pendientesGrupos.length > 0 && (
                <Badge variant="destructive" className="ml-0.5 h-4 min-w-4 text-[9px] px-1">{pendientesGrupos.length}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="cobradas" className="gap-1 rounded-lg text-xs data-[state=active]:shadow-sm">
              <CheckCircle2 className="h-3 w-3" />
              Cobradas
              {collectedStopsCount > 0 && (
                <Badge variant="secondary" className="ml-0.5 h-4 min-w-4 text-[9px] px-1">{collectedStopsCount}</Badge>
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="por-cobrar" className="mt-3 space-y-3">
            {pendientesGrupos.length === 0 ? (
              <EmptyCard icon={CheckCircle2} title="¡Todo cobrado!" subtitle="No tienes cuotas pendientes en este rango." />
            ) : pendientesGrupos.map((g) => (
              <PrestamoGroupCard
                key={g.prestamoId}
                grupo={g}
                expanded={grupoExpanded.has(g.prestamoId)}
                onToggleExpand={() => toggleGrupo(g.prestamoId)}
                onCobrar={() => openPagoGrupo(g)}
                onNavigate={navigate}
                onDrawer={() => { setDrawerPrestamoId(g.prestamoId); setDrawerOpen(true); }}
                onHistorial={() => { setHistorialPrestamoId(g.prestamoId); setHistorialNombre(g.clienteNombre); setHistorialOpen(true); }}
                onVisita={() => { setVisitaItem(g.cuotas[0]); setVisitaOpen(true); }}
                onPromesa={() => { setPromesaItem(g.cuotas[0]); setPromesaOpen(true); }}
              />
            ))}
          </TabsContent>

          <TabsContent value="cobradas" className="mt-3 space-y-2">
            {cobradas.length === 0 ? (
              <EmptyCard icon={Clock} title="Aún no cobras nada" subtitle="Las cuotas que cobres aparecerán aquí." />
            ) : cobradas.map((item) => (
              <CuotaCard
                key={item.cuotaId}
                item={item}
                expanded={expanded.has(item.cuotaId)}
                onToggleExpand={() => toggleExpand(item.cuotaId)}
                onCobrar={openPago}
                onNavigate={navigate}
                onVisita={(i) => { setVisitaItem(i); setVisitaOpen(true); }}
                onPromesa={(i) => { setPromesaItem(i); setPromesaOpen(true); }}
                onHistorial={openHistorial}
                onDrawer={openDrawer}
                onResend={handleResend}
              resending={resending === item.prestamoId}
            />
          ))}
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}
