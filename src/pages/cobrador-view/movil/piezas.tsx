import type { ReactNode } from "react";
import { MessageCircle, Phone } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { $$, cn, fmtDate } from "@/lib/utils";
import { enlaceWhatsApp, montoSugerido, MOTIVOS, textoDistancia, type Parada } from "@/lib/ruta";

export function Hoja({ abierta, cerrar, titulo, detalle, children }: {
  abierta: boolean; cerrar: () => void; titulo: string; detalle?: string; children: ReactNode;
}) {
  return (
    <Sheet open={abierta} onOpenChange={(o) => !o && cerrar()}>
      <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-3xl px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-5"
        onOpenAutoFocus={(e) => e.preventDefault()}>
        <SheetHeader className="space-y-0.5 pr-8 text-left">
          <SheetTitle className="truncate text-lg">{titulo}</SheetTitle>
          <SheetDescription className={cn("text-[13px]", !detalle && "sr-only")}>{detalle || titulo}</SheetDescription>
        </SheetHeader>
        <div className="mt-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

export function Ficha({ activa, onClick, children, className }: { activa: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" aria-pressed={activa} onClick={onClick}
      className={cn("min-h-11 rounded-xl px-3 text-[13px] font-semibold transition-colors",
        activa ? "bg-primary text-primary-foreground" : "bg-muted text-foreground", className)}>
      {children}
    </button>
  );
}

function estado(p: Parada, hoy: string): { texto: string; clase: string } {
  if (p.cobradoHoy > 0) return { texto: `Cobrado hoy ${$$(p.cobradoHoy)}`, clase: "text-success" };
  if (p.visita) return { texto: `Visitado: ${MOTIVOS.find((m) => m.valor === p.visita!.resultado)?.texto ?? "registrado"}`, clase: "text-muted-foreground" };
  if (p.promesa) {
    if (p.promesa.fecha === hoy) return { texto: `Prometió ${$$(p.promesa.monto)} para hoy`, clase: "text-primary" };
    if (p.promesa.fecha < hoy) return { texto: `No cumplió su promesa del ${fmtDate(p.promesa.fecha)}`, clase: "text-destructive" };
    return { texto: `Prometió ${$$(p.promesa.monto)} para el ${fmtDate(p.promesa.fecha)}`, clase: "text-primary" };
  }
  if (p.atraso > 0) return { texto: `${p.atraso} ${p.atraso === 1 ? "día" : "días"} de atraso · ${p.vencidas} ${p.vencidas === 1 ? "cuota" : "cuotas"}`, clase: "text-destructive" };
  if (p.debe > 0) return { texto: "Vence hoy", clase: "text-foreground" };
  return { texto: p.vence ? `Al corriente. Próxima ${fmtDate(p.vence)}` : "Sin saldo pendiente", clase: "text-muted-foreground" };
}

export function TarjetaParada({ p, hoy, km, numero, onCobrar, onVisita, onVer }: {
  p: Parada; hoy: string; km?: number | null; numero?: number; onCobrar: () => void; onVisita: () => void; onVer: () => void;
}) {
  const e = estado(p, hoy);
  return (
    <article className="rounded-2xl border border-border/70 bg-card p-3.5">
      <button type="button" onClick={onVer} className="flex w-full items-start justify-between gap-3 text-left">
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-bold">{numero ? `${numero}. ` : ""}{p.cliente}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {[km != null && textoDistancia(km), p.cuota && `Cuota ${p.cuota} de ${p.cuotas}`, p.direccion || p.ruta].filter(Boolean).join(" · ")}
          </span>
          <span className={cn("mt-1 block text-xs font-semibold", e.clase)}>{e.texto}</span>
        </span>
        <span className="kpi-num shrink-0 text-lg font-bold tabular-nums">{$$(montoSugerido(p, hoy))}</span>
      </button>
      <div className="mt-3 flex gap-2">
        {p.saldo > 0 && (
          <>
            <button type="button" onClick={onCobrar} className="h-12 flex-1 rounded-xl bg-primary text-sm font-bold text-primary-foreground active:opacity-80">Cobrar</button>
            <button type="button" onClick={onVisita} className="h-12 flex-1 rounded-xl bg-muted text-sm font-semibold active:opacity-80">No pagó</button>
          </>
        )}
        {p.telefono && (
          <>
            <a href={`tel:${p.telefono}`} aria-label={`Llamar a ${p.cliente}`} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-muted"><Phone className="h-5 w-5" /></a>
            <a href={enlaceWhatsApp(p.telefono)} target="_blank" rel="noreferrer" aria-label={`WhatsApp a ${p.cliente}`} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-muted text-success"><MessageCircle className="h-5 w-5" /></a>
          </>
        )}
      </div>
    </article>
  );
}

export function Aviso({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border px-5 py-10 text-center">
      <p className="text-sm font-semibold">{titulo}</p>
      {children && <p className="mt-1 text-[13px] text-muted-foreground">{children}</p>}
    </div>
  );
}
