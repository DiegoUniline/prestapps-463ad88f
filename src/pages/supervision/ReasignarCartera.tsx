import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { pedir, type OpcionesCartera } from "@/lib/supervision";
import { $$, errorMessage, fmtDateTime } from "@/lib/utils";

const NADIE = "nadie";
const plural = (n: number) => `${n} ${n === 1 ? "préstamo" : "préstamos"}`;

/** Pasa la cartera vigente de una persona a otra, completa o por rutas. */
export default function ReasignarCartera({ deInicial, cerrar }: { deInicial?: string; cerrar: () => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["supervision", "cartera"], queryFn: () => pedir<OpcionesCartera>("cartera_opciones") });
  const [de, setDe] = useState(deInicial ?? "");
  const [a, setA] = useState("");
  const [fuera, setFuera] = useState<string[]>([]);
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState("");

  const personas = data?.personas ?? [];
  const nombre = (id: string) => (id === NADIE ? "Sin cobrador" : personas.find((p) => p.id === id)?.nombre ?? "—");
  const suyos = (data?.grupos ?? []).filter((g) => (g.cobradorId ?? NADIE) === de);
  const total = suyos.reduce((s, g) => s + g.prestamos, 0);
  const elegidos = suyos.filter((g) => !fuera.includes(g.rutaId ?? NADIE));
  const n = elegidos.reduce((s, g) => s + g.prestamos, 0);
  const origenes = [...new Set((data?.grupos ?? []).map((g) => g.cobradorId ?? NADIE))];
  const sinSubir = personas.find((p) => p.id === de)?.sinSubir ?? 0;
  // Lo que no tiene ruta solo se mueve con la cartera completa: el filtro del servidor es por ruta.
  const conRutas = suyos.length > 1 && suyos.every((g) => g.rutaId);

  const hacer = async (clave: string, fn: () => Promise<{ prestamos: number }>, ok: (n: number) => string) => {
    setOcupado(clave);
    try {
      const r = await fn();
      toast.success(ok(r.prestamos));
      void queryClient.invalidateQueries();
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setOcupado("");
    }
  };
  const mover = async () => {
    const listo = await hacer("mover", () => pedir("cartera_reasignar", {
      p_de: de === NADIE ? null : de, p_a: a, p_motivo: motivo, p_rutas: n === total ? null : elegidos.map((g) => g.rutaId),
    }), (x) => `${plural(x)} ahora con ${nombre(a)}`);
    if (listo) cerrar();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Reasignar cartera</DialogTitle>
          <DialogDescription>Cambia quién cobra los préstamos vigentes. Saldos y pagos no se modifican.</DialogDescription>
        </DialogHeader>
        {isLoading ? <Skeleton className="h-56 w-full" /> : error ? <p className="py-8 text-center text-sm text-destructive">No se pudo cargar la cartera.</p> : (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>De</Label>
                <SearchableSelect options={origenes.map((id) => ({ value: id, label: nombre(id) }))} value={de} onValueChange={(v) => { setDe(v); setFuera([]); }} placeholder="Elegir" /></div>
              <div className="space-y-1.5"><Label>A</Label>
                <SearchableSelect options={personas.filter((p) => p.activo && p.id !== de).map((p) => ({ value: p.id, label: p.nombre }))} value={a} onValueChange={setA} placeholder="Elegir" /></div>
            </div>
            {conRutas && (
              <fieldset className="space-y-1">
                <legend className="mb-1 text-sm font-medium">Rutas</legend>
                {suyos.map((g) => (
                  <label key={g.rutaId} className="flex min-h-10 items-center gap-3 text-sm">
                    <Checkbox checked={!fuera.includes(g.rutaId!)} onCheckedChange={(v) => setFuera(v ? fuera.filter((x) => x !== g.rutaId) : [...fuera, g.rutaId!])} />
                    <span className="flex-1">{g.ruta}</span><span className="text-xs text-muted-foreground">{plural(g.prestamos)}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="space-y-1.5"><Label htmlFor="motivo-cartera">Motivo</Label>
              <Input id="motivo-cartera" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder="Vacaciones, baja, reparto de rutas" /></div>
            {sinSubir > 0 && <p className="rounded-lg bg-muted p-3 text-[13px]">{nombre(de)} tiene {sinSubir} {sinSubir === 1 ? "registro" : "registros"} sin subir. Lo que ya cobró se aplicará cuando recupere la señal.</p>}
            <Button className="w-full" disabled={!!ocupado || !n || !a || a === de || !motivo.trim()} onClick={mover}>
              {ocupado === "mover" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{n ? `Mover ${plural(n)}` : "Mover cartera"}
            </Button>
            {!!data?.historial.length && (
              <section className="border-t border-border/60 pt-4">
                <h3 className="text-sm font-semibold">Cambios anteriores</h3>
                <ul className="divide-y divide-border/60">
                  {data.historial.map((h) => (
                    <li key={h.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1 text-[13px]">
                        <p className="font-medium">De {h.de} a {h.a}</p>
                        <p className="text-xs text-muted-foreground">{plural(h.prestamos)} · {$$(Number(h.saldo))} · {h.motivo}</p>
                        <p className="text-xs text-muted-foreground">{fmtDateTime(h.fecha)}{h.usuario && ` · ${h.usuario}`}</p>
                      </div>
                      {h.regresada ? <span className="text-xs text-muted-foreground">Regresada</span> : (
                        <Button variant="outline" size="sm" disabled={!!ocupado}
                          onClick={() => confirm(`Los préstamos que sigan con ${h.a} volverán a ${h.de}. ¿Regresar la cartera?`) && void hacer(h.id, () => pedir("cartera_regresar", { p_id: h.id }), (x) => `${plural(x)} de vuelta con ${h.de}`)}>
                          {ocupado === h.id && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Regresar
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
