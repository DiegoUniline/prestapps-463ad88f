import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { addMonths, format, startOfMonth } from "date-fns";
import { Copy, CreditCard, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { copiarEnlace } from "./copiar";
import { MARCA } from "@/config/marca";
import { llamarFuncion } from "@/lib/funciones";
import { $$, fmtDate } from "@/lib/utils";

interface Empresa { empresa_id: string; nombre: string; plan: string; estado: string; usuarios: number; monto: number }
interface Resultado { url: string; nombre: string; monto: number; primer_cobro: string }
/** El enlace dura 24 h y Stripe pide 48 h más antes del primer cobro. */
const alcanza = (d: Date) => d.getTime() - Date.now() > 4 * 86_400_000;

/** Enlace para que una empresa guarde su tarjeta y pague su mensualidad en la cuenta de Stripe actual. */
export function PasarSuscripcion() {
  const fechas = [1, 2, 3].map((n) => startOfMonth(addMonths(new Date(), n))).filter(alcanza).slice(0, 2).map((d) => format(d, "yyyy-MM-dd"));
  const [empresa, setEmpresa] = useState("");
  const [fecha, setFecha] = useState(fechas[0]);
  const clave = useRef(crypto.randomUUID());
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["admin-enlaces-empresas"], queryFn: () => llamarFuncion<{ empresas: Empresa[] }>("enlace-pago", { action: "empresas" }), retry: false });
  const crear = useMutation({
    mutationFn: () => llamarFuncion<Resultado>("enlace-pago", { action: "suscripcion", empresa_id: empresa, primer_cobro: fecha, clave: clave.current }),
    onError: (e: Error) => toast.error(e.message),
  });
  const cambiar = (f: (v: string) => void) => (v: string) => { clave.current = crypto.randomUUID(); crear.reset(); f(v); };
  const e = data?.empresas.find((x) => x.empresa_id === empresa), r = crear.data;
  const texto = r && `Hola, para tu suscripción de *${MARCA.nombre}* guarda tu tarjeta aquí. Hoy no se cobra nada: el primer cobro de *${$$(r.monto)}* es el ${fmtDate(r.primer_cobro)}.\n\n${r.url}\n\nEl enlace vence en 24 horas.`;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Suscripción mensual de una empresa</CardTitle><CardDescription>La empresa guarda su tarjeta hoy y se le cobra cada mes desde la fecha que elijas.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {isError ? <p className="text-sm">No se pudieron cargar las empresas. <Button variant="link" className="px-1" onClick={() => void refetch()}>Reintentar</Button></p> : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div><Label htmlFor="sus-empresa">Empresa</Label>
              <Select value={empresa} onValueChange={cambiar(setEmpresa)} disabled={isLoading}><SelectTrigger id="sus-empresa" className="mt-1 h-11"><SelectValue placeholder={isLoading ? "Cargando" : "Elige una empresa"} /></SelectTrigger>
                <SelectContent>{data?.empresas.map((x) => <SelectItem key={x.empresa_id} value={x.empresa_id}>{x.nombre}</SelectItem>)}</SelectContent></Select></div>
            <div><Label htmlFor="sus-fecha">Primer cobro</Label>
              <Select value={fecha} onValueChange={cambiar(setFecha)}><SelectTrigger id="sus-fecha" className="mt-1 h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{fechas.map((f) => <SelectItem key={f} value={f}>{fmtDate(f)}</SelectItem>)}</SelectContent></Select></div>
          </div>)}
        {e && <div className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-muted/50 px-4 py-3"><span className="text-sm">Plan {e.plan}, {e.usuarios} usuarios</span><span className="whitespace-nowrap text-xl font-bold tabular-nums">{$$(e.monto)}<span className="text-xs font-normal text-muted-foreground"> /mes</span></span></div>}
        {!r && <Button className="h-11 w-full sm:w-auto" disabled={!e || crear.isPending} onClick={() => crear.mutate()}>{crear.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}Crear enlace de suscripción</Button>}
        {r && texto && (
          <div className="space-y-3 rounded-xl border border-success/40 bg-success/10 p-4" role="status">
            <p className="text-sm font-semibold">Enlace listo para {r.nombre}. Vence en 24 horas.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="h-10 md:h-9" onClick={() => copiarEnlace(r.url)}><Copy className="mr-1.5 h-4 w-4" />Copiar</Button>
              <Button size="sm" variant="outline" className="h-10 md:h-9" asChild><a href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</a></Button>
            </div>
            <p className="text-sm">Si ya le cobras en otra cuenta de Stripe, cancela allá esa suscripción antes del {fmtDate(r.primer_cobro)} para no cobrarle doble.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
