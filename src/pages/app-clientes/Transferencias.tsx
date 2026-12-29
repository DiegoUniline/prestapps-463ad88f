import { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { $$, cn, fmtDateTime } from "@/lib/utils";
import type { Hacer } from "../AppClientesPage";

export interface Transferencia { id: string; pendiente: boolean; estado: "pendiente" | "aprobada" | "rechazada"; monto: number; foto: string; motivo: string | null; fecha: string; cliente: string; partes: { folio: string | null; monto: number }[] | null }

export function Transferencias({ lista, cajas, conCuenta, ocupado, hacer }: { lista: Transferencia[]; cajas: { id: string; nombre: string }[]; conCuenta: boolean; ocupado: boolean; hacer: Hacer }) {
  const [t, setT] = useState<Transferencia | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [caja, setCaja] = useState("");
  const [rechaza, setRechaza] = useState(false);
  const [motivo, setMotivo] = useState("");
  const abrir = async (x: Transferencia) => {
    setT(x); setUrl(null); setRechaza(false); setMotivo(""); setCaja(cajas.length === 1 ? cajas[0].id : caja);
    const { data, error } = await supabase.storage.from("evidencias").createSignedUrl(x.foto, 600);
    if (error) toast.error("No se pudo abrir la foto"); else setUrl(data.signedUrl);
  };
  const cerrar = () => setT(null);
  if (!lista.length) return <Card><CardContent className="py-14 text-center"><p className="font-semibold">No hay transferencias</p><p className="mt-1 text-sm text-muted-foreground">{conCuenta ? "Cuando un cliente suba su comprobante, lo revisas aquí." : "Escribe tu cuenta en Configurar para que tus clientes te puedan transferir."}</p></CardContent></Card>;
  return (
    <>
      <Card><ul className="divide-y">
        {lista.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
            <div className="min-w-0 flex-1 basis-52"><p className="truncate font-semibold">{x.cliente}</p>
              <p className="text-xs text-muted-foreground">{fmtDateTime(x.fecha)} · {x.partes?.map((p) => p.folio).filter(Boolean).join(", ")}</p>
              {!x.pendiente && <p className={cn("text-sm font-medium", x.estado === "aprobada" ? "text-success" : "text-destructive")}>{x.estado === "aprobada" ? "Aprobada" : `Rechazada: ${x.motivo}`}</p>}</div>
            <span className="kpi-num text-lg font-bold tabular-nums">{$$(x.monto)}</span>
            <Button size="sm" variant={x.pendiente ? "default" : "outline"} onClick={() => void abrir(x)}>{x.pendiente ? "Revisar" : "Ver foto"}</Button>
          </li>
        ))}
      </ul></Card>
      <Dialog open={!!t} onOpenChange={(o) => !o && cerrar()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
          {t && (
            <>
              <DialogHeader><DialogTitle>{$$(t.monto)} de {t.cliente}</DialogTitle><DialogDescription>{t.partes?.map((p) => `${p.folio ?? "Préstamo"}: ${$$(p.monto)}`).join(" · ")}</DialogDescription></DialogHeader>
              {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`Comprobante de ${t.cliente}`} className="max-h-[46dvh] w-full rounded-lg bg-muted object-contain" /></a> : <div className="flex h-48 items-center justify-center rounded-lg bg-muted"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
              {t.pendiente && (rechaza ? (
                <div className="space-y-3"><div><Label htmlFor="motivo">Por qué no se acepta</Label><Textarea id="motivo" autoFocus maxLength={200} className="mt-1" placeholder="El cliente lo ve en su app" value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
                  <div className="flex gap-2"><Button variant="outline" className="flex-1" onClick={() => setRechaza(false)}>Volver</Button><Button variant="destructive" className="flex-1" disabled={ocupado || !motivo.trim()} onClick={async () => { if (await hacer("app_cliente_transferencia", { p_id: t.id, p_aprobar: false, p_caja: null, p_motivo: motivo }, "Rechazada. El cliente ya lo ve")) cerrar(); }}>Rechazar</Button></div></div>
              ) : (
                <div className="space-y-3"><div><Label htmlFor="caja">¿A qué caja entró?</Label>
                  <Select value={caja} onValueChange={setCaja}><SelectTrigger id="caja" className="mt-1"><SelectValue placeholder="Elige la caja" /></SelectTrigger><SelectContent>{cajas.map((c) => <SelectItem key={c.id} value={c.id}>{c.nombre}</SelectItem>)}</SelectContent></Select></div>
                  <p className="text-xs text-muted-foreground">Confirma en tu banco que el dinero sí llegó. Al aprobar se registra el pago.</p>
                  <div className="flex gap-2"><Button variant="outline" className="flex-1" onClick={() => setRechaza(true)}><X className="mr-1 h-4 w-4" />Rechazar</Button><Button className="flex-1" disabled={ocupado || !caja} onClick={async () => { if (await hacer("app_cliente_transferencia", { p_id: t.id, p_aprobar: true, p_caja: caja, p_motivo: null }, "Pago registrado")) cerrar(); }}><Check className="mr-1 h-4 w-4" />Aprobar</Button></div></div>
              ))}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
