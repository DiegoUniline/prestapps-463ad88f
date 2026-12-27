import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy, RotateCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { fechaNegocio } from "@/lib/fechaNegocio";
import type { Oferta } from "@/lib/prestar";
import { tarjetaFiltro } from "@/lib/tarjetaFiltro";
import { $$, cn, fmtDate } from "@/lib/utils";

type Filtro = "espera" | "vio" | "acepto" | "no" | null;
const paso = (o: Oferta, f: Filtro) => !f || (f === "acepto" ? o.estado === "aceptada" : f === "vio" ? !!o.vista && o.estado === "enviada" : f === "espera" ? o.estado === "enviada" : o.estado === "rechazada" || o.estado === "vencida");

function estado(o: Oferta): { texto: string; clase: string } {
  if (o.estado === "aceptada") return { texto: o.solicitud === "Pendiente" ? `Aceptó ${$$(Number(o.aceptado))}. Falta tu aprobación` : `Aceptó ${$$(Number(o.aceptado))} · ${o.solicitud ?? "Solicitud eliminada"}`, clase: "text-success" };
  if (o.estado === "rechazada") return { texto: "Por ahora no le interesa", clase: "text-muted-foreground" };
  if (o.estado === "vencida") return { texto: o.vista ? "La vio y no contestó" : "No contestó", clase: "text-muted-foreground" };
  if (o.estado === "cancelada") return { texto: "Cancelada", clase: "text-muted-foreground" };
  if (o.envio === "error") return { texto: `No salió: ${o.error ?? "WhatsApp no la pudo mandar"}`, clase: "text-destructive" };
  if (o.vista) return { texto: "Ya la vio", clase: "text-primary" };
  return { texto: o.envio === "enviado" ? "Enviada" : "Saliendo…", clase: "text-foreground" };
}

export function Ofertas({ ofertas, ocupado, hacer }: { ofertas: Oferta[]; ocupado: boolean; hacer: (fn: string, args: Record<string, unknown>, ok: string) => void }) {
  const [filtro, setFiltro] = useState<Filtro>(null);
  const cuantas = (f: Filtro) => ofertas.filter((o) => paso(o, f)).length;
  const lista = ofertas.filter((o) => paso(o, filtro));
  const copiar = (o: Oferta) => navigator.clipboard.writeText(o.enlace).then(() => toast.success("Enlace copiado"), () => toast.error("No se pudo copiar"));
  if (!ofertas.length) return <Card><CardContent className="py-14 text-center"><p className="font-semibold">Aún no mandas ofertas</p><p className="mt-1 text-sm text-muted-foreground">Aquí verás quién la abrió, quién aceptó y quién no contestó.</p></CardContent></Card>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {([["espera", "Esperan respuesta"], ["vio", "Ya la vieron"], ["acepto", "Aceptaron"], ["no", "No la tomaron"]] as const).map(([f, t]) => (
          <div key={f} {...tarjetaFiltro(filtro === f, () => setFiltro((x) => (x === f ? null : f)))} className="rounded-xl border bg-card p-4"><p className="kpi-num text-2xl font-extrabold tabular-nums">{cuantas(f)}</p><p className="mt-0.5 text-[13px] text-muted-foreground">{t}</p></div>
        ))}
      </div>
      <Card><ul className="divide-y">
        {lista.map((o) => {
          const e = estado(o);
          return (
            <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
              <div className="min-w-0 flex-1 basis-52">
                <p className="truncate font-semibold">{o.cliente}</p>
                <p className={cn("text-sm font-medium", e.clase)}>{e.texto}</p>
                <p className="text-xs text-muted-foreground">Enviada {fmtDate(fechaNegocio(o.enviada))}{o.estado === "enviada" && ` · vence ${fmtDate(o.vence)}`}{o.recordada && " · con recordatorio"}</p>
              </div>
              <span className="kpi-num text-lg font-bold tabular-nums">{$$(o.monto)}</span>
              <div className="flex gap-1">
                {o.estado === "aceptada" && o.solicitud === "Pendiente" && <Button asChild size="sm"><Link to="/solicitudes">Revisar</Link></Button>}
                {o.estado === "enviada" && (
                  <>
                    {o.envio === "error" && <Button variant="ghost" size="icon" disabled={ocupado} aria-label={`Volver a mandar a ${o.cliente}`} title="Volver a mandar" onClick={() => hacer("prestar_reintentar", { p_oferta: o.id }, "Va de nuevo")}><RotateCw className="h-4 w-4" /></Button>}
                    <Button variant="ghost" size="icon" aria-label={`Copiar enlace de ${o.cliente}`} title="Copiar enlace" onClick={() => void copiar(o)}><Copy className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" disabled={ocupado} aria-label={`Cancelar oferta de ${o.cliente}`} title="Cancelar oferta" onClick={() => confirm(`¿Cancelar la oferta de ${o.cliente}? Su enlace dejará de servir.`) && hacer("prestar_cancelar", { p_oferta: o.id }, "Oferta cancelada")}><X className="h-4 w-4" /></Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
        {!lista.length && <li className="p-10 text-center text-sm text-muted-foreground">Nadie en este grupo.</li>}
      </ul></Card>
    </div>
  );
}
