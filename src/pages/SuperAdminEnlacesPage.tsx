import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Link2, Loader2, MessageCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { llamarFuncion } from "@/lib/funciones";
import { $$, cn, fmtDateTime } from "@/lib/utils";
import { copiarEnlace } from "./enlaces/copiar";
import { PasarSuscripcion } from "./enlaces/PasarSuscripcion";

interface Enlace { id: string; url: string; concepto: string; monto: number; creado: string; estado: "pagado" | "pendiente" | "cancelado" }
const ESTADO = {
  pagado: { texto: "Pagado", clase: "bg-success/15 text-success" },
  pendiente: { texto: "Sin pagar", clase: "bg-warning/15 text-foreground" },
  cancelado: { texto: "Cancelado", clase: "bg-muted text-muted-foreground" },
};
const CLAVE = ["admin-enlaces-pago"];
const porWhatsApp = (e: Enlace) => `https://wa.me/?text=${encodeURIComponent(`${e.concepto}: ${$$(e.monto)}\nPaga aquí: ${e.url}`)}`;

function Acciones({ e }: { e: Enlace }) {
  return (
    <>
      <Button size="sm" variant="outline" className="h-10 md:h-9" onClick={() => copiarEnlace(e.url)}><Copy className="mr-1.5 h-4 w-4" />Copiar</Button>
      <Button size="sm" variant="outline" className="h-10 md:h-9" asChild><a href={porWhatsApp(e)} target="_blank" rel="noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</a></Button>
    </>
  );
}

/** Cobros sueltos con la cuenta de Stripe de la plataforma: un enlace por cobro, de un solo pago. */
export default function SuperAdminEnlacesPage() {
  const qc = useQueryClient();
  const [monto, setMonto] = useState("");
  const [concepto, setConcepto] = useState("");
  const [nuevo, setNuevo] = useState<Enlace | null>(null);
  const [cancelando, setCancelando] = useState<Enlace | null>(null);
  // Se renueva solo al terminar: reintentar tras un corte no crea dos enlaces.
  const clave = useRef(crypto.randomUUID());
  const lista = useQuery({ queryKey: CLAVE, queryFn: () => llamarFuncion<{ enlaces: Enlace[] }>("enlace-pago", { action: "listar" }), retry: false });
  const refrescar = () => void qc.invalidateQueries({ queryKey: CLAVE });

  const crear = useMutation({
    mutationFn: () => llamarFuncion<Enlace>("enlace-pago", { action: "crear", monto: Number(monto), concepto: concepto.trim(), clave: clave.current }),
    onSuccess: (e) => { clave.current = crypto.randomUUID(); setNuevo(e); setMonto(""); setConcepto(""); refrescar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const cancelar = useMutation({
    mutationFn: (id: string) => llamarFuncion<Enlace>("enlace-pago", { action: "cancelar", id }),
    onSuccess: (e) => { toast.success("Enlace cancelado"); if (nuevo?.id === e.id) setNuevo(null); refrescar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const cambiar = (f: (v: string) => void) => (v: string) => { clave.current = crypto.randomUUID(); f(v); };
  const vale = Number(monto) >= 10 && !!concepto.trim();

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Card>
        <CardHeader><CardTitle className="text-base">Crear enlace de pago</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); if (vale && !crear.isPending) crear.mutate(); }}>
            <div>
              <Label htmlFor="enlace-monto">Monto en pesos</Label>
              <div className="relative mt-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-xl font-bold text-muted-foreground">$</span>
                <Input id="enlace-monto" type="number" inputMode="decimal" min={10} step="0.01" required className="h-14 pl-8 text-2xl font-bold tabular-nums md:text-2xl" value={monto} onChange={(x) => cambiar(setMonto)(x.target.value)} /></div>
              <p className="mt-1 text-xs text-muted-foreground">Mínimo $10.</p>
            </div>
            <div><Label htmlFor="enlace-concepto">Concepto</Label><Input id="enlace-concepto" required maxLength={120} placeholder="Lo que verá quien paga" className="mt-1 h-11" value={concepto} onChange={(x) => cambiar(setConcepto)(x.target.value)} /></div>
            <Button type="submit" className="h-11 w-full" disabled={!vale || crear.isPending}>{crear.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />}Crear enlace</Button>
          </form>
          {nuevo && (
            <div className="space-y-3 rounded-xl border border-success/40 bg-success/10 p-4" role="status">
              <p className="text-sm font-semibold">Enlace listo por {$$(nuevo.monto)}</p>
              <a href={nuevo.url} target="_blank" rel="noreferrer" className="block break-all text-sm text-primary underline">{nuevo.url}</a>
              <div className="flex flex-wrap gap-2"><Acciones e={nuevo} /></div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
      <PasarSuscripcion />
      <Card className="overflow-hidden">
        <CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle className="text-base">Enlaces creados</CardTitle>
          <Button variant="ghost" size="icon" aria-label="Actualizar" disabled={lista.isFetching} onClick={() => void lista.refetch()}><RefreshCw className={cn("h-4 w-4", lista.isFetching && "animate-spin")} /></Button></CardHeader>
        {lista.isLoading ? <CardContent><Skeleton className="h-40 w-full" /></CardContent>
          : lista.isError ? <p className="px-6 pb-8 text-center text-sm">{lista.error.message} <Button variant="link" className="px-1" onClick={() => void lista.refetch()}>Reintentar</Button></p>
          : !lista.data?.enlaces.length ? <p className="px-6 pb-10 pt-4 text-center text-sm text-muted-foreground">Aquí verás tus enlaces y cuáles ya te pagaron.</p>
          : <ul className="divide-y border-t">{lista.data.enlaces.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 odd:bg-muted/30 hover:bg-muted/60 sm:px-6">
              <div className="min-w-0 flex-1 basis-40"><p className="truncate text-sm font-semibold">{e.concepto}</p><p className="text-xs text-muted-foreground">{fmtDateTime(e.creado)}</p></div>
              <span className="text-base font-bold tabular-nums">{$$(e.monto)}</span>
              <Badge variant="outline" className={cn("border-transparent", ESTADO[e.estado].clase)}>{ESTADO[e.estado].texto}</Badge>
              {e.estado === "pendiente" && <div className="flex w-full flex-wrap gap-2 xl:w-auto"><Acciones e={e} /><Button size="sm" variant="ghost" className="h-10 md:h-9" disabled={cancelar.isPending} onClick={() => setCancelando(e)}>Cancelar</Button></div>}
            </li>))}</ul>}
      </Card>
      </div>

      <AlertDialog open={!!cancelando} onOpenChange={(v) => !v && setCancelando(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>¿Cancelar este enlace?</AlertDialogTitle><AlertDialogDescription>{cancelando && `${cancelando.concepto}, ${$$(cancelando.monto)}. Quien lo tenga ya no podrá pagar.`}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Volver</AlertDialogCancel><AlertDialogAction onClick={() => cancelando && cancelar.mutate(cancelando.id)}>Cancelar enlace</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
