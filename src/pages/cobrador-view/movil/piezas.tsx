import { nombreCuota } from "@/lib/soloInteres";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { BellRing, Check, Clock, MessageCircle, Phone, RefreshCw, Scale } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { rpc } from "@/lib/supabaseQuery";
import { $$, cn, fmtDate } from "@/lib/utils";
import { enlaceWhatsApp, esBuenaHora, montoSugerido, MOTIVOS, textoDistancia, textoHora, type Parada } from "@/lib/ruta";

export function Hoja({ abierta, cerrar, titulo, detalle, children }: {
  abierta: boolean; cerrar: () => void; titulo: string; detalle?: string; children: ReactNode;
}) {
  return (
    <Sheet open={abierta} onOpenChange={(o) => !o && cerrar()}>
      <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-3xl px-4 sm:mx-auto sm:max-w-md pb-[calc(1rem+env(safe-area-inset-bottom))] pt-5"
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

/** El crédito está en cobranza legal: se puede cobrar, pero quien cobra debe saberlo. */
export function AvisoJuridico({ folios }: { folios?: (string | null)[] }) {
  return (
    <p role="note" className="mb-3 flex items-start gap-2.5 rounded-2xl bg-amber-100 px-3.5 py-3 text-[13px] text-amber-950 dark:bg-amber-950 dark:text-amber-100">
      <Scale className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span><b>{folios?.length ? `${folios.join(", ")} en jurídico.` : "En jurídico."}</b> Puedes recibir el pago; el crédito sigue en jurídico hasta que se liquide.</span>
    </p>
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

export function SelectorCaja({ cajas, caja, setCaja }: { cajas: { id: string; nombre: string }[]; caja: string; setCaja: (id: string) => void }) {
  if (cajas.length < 2) return null;
  return (
    <label className="mt-3 flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
      Entra a la caja
      <select value={caja} onChange={(e) => setCaja(e.target.value)} className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-2 text-sm text-foreground">
        {cajas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
      </select>
    </label>
  );
}

function estado(p: Parada, hoy: string): { texto: string; clase: string } {
  if (p.cobradoHoy > 0) return { texto: `Cobrado hoy ${$$(p.cobradoHoy)}`, clase: "text-success" };
  if (p.visita) return { texto: `Visitado: ${MOTIVOS.find((m) => m.valor === p.visita!.resultado)?.texto ?? "registrado"}`, clase: "text-muted-foreground" };
  if (p.encargo && !p.encargo.mio) return { texto: `Hoy lo visita ${p.encargo.a}`, clase: "text-muted-foreground" };
  if (p.promesa) {
    if (p.promesa.fecha === hoy) return { texto: `Prometió ${$$(p.promesa.monto)} para hoy`, clase: "text-primary" };
    if (p.promesa.fecha < hoy) return { texto: `No cumplió su promesa del ${fmtDate(p.promesa.fecha)}`, clase: "text-destructive" };
    return { texto: `Prometió ${$$(p.promesa.monto)} para el ${fmtDate(p.promesa.fecha)}`, clase: "text-primary" };
  }
  if (p.atraso > 0) return { texto: `${p.atraso} ${p.atraso === 1 ? "día" : "días"} de atraso · ${p.vencidas} ${p.vencidas === 1 ? "cuota" : "cuotas"}`, clase: "text-destructive" };
  if (p.debe > 0) return { texto: "Vence hoy", clase: "text-foreground" };
  return { texto: p.vence ? `Al corriente. Próxima ${fmtDate(p.vence)}` : "Sin saldo pendiente", clase: "text-muted-foreground" };
}

/** Le avisa al cliente en su app que el cobrador va para allá. Una vez al día. */
function VoyEnCamino({ clienteId, avisado }: { clienteId: string; avisado: boolean }) {
  const [estado, setEstado] = useState<"" | "enviando" | "listo">(avisado ? "listo" : "");
  if (estado === "listo") return <p className="mt-3 flex min-h-11 items-center gap-2 rounded-xl bg-success/10 px-3 text-[13px] font-semibold text-success"><Check className="h-4 w-4 shrink-0" />Ya sabe que vas en camino</p>;
  const avisar = async () => {
    setEstado("enviando");
    const { error } = await rpc("cli_en_camino", { p_cliente: clienteId });
    if (error) toast.error((error as { code?: string }).code === "P0001" ? error.message : "No se pudo avisar. Revisa tu señal.");
    setEstado(error ? "" : "listo");
  };
  return <button type="button" disabled={estado === "enviando"} onClick={() => void avisar()} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-muted px-3 text-[13px] font-semibold active:opacity-80 disabled:opacity-60"><BellRing className="h-4 w-4 shrink-0" />Avisar que voy en camino</button>;
}

export function TarjetaParada({ p, hoy, km, numero, onCobrar, onVisita, onVer, onRenovar }: {
  p: Parada; hoy: string; km?: number | null; numero?: number; onCobrar: () => void; onVisita: () => void; onVer: (prestamoId: string) => void; onRenovar?: (p: Parada) => void;
}) {
  const e = estado(p, hoy);
  const falta = !p.cobradoHoy && !p.visita, pidio = falta ? p.app?.hora ?? null : null;
  const hora = pidio ?? (falta ? p.hora ?? null : null);
  const buena = hora != null && esBuenaHora(hora);
  const renovable = onRenovar && (p.creditos ?? [p]).filter((c) => c.renueva).sort((a, b) => b.renueva! - a.renueva!)[0];
  return (
    <article className="rounded-2xl border border-border/70 bg-card p-3.5">
      <button type="button" onClick={() => onVer(p.creditos?.[0].id ?? p.id)} className="flex w-full items-start justify-between gap-3 text-left">
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-bold">{numero ? `${numero}. ` : ""}{p.cliente}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {[km != null && textoDistancia(km), p.creditos ? `${p.creditos.length} créditos` : p.cuota && nombreCuota(p.cuota, p.cuotas), p.direccion || p.ruta].filter(Boolean).join(" · ")}
          </span>
          <span className={cn("mt-1 block text-xs font-semibold", e.clase)}>{e.texto}</span>
          {p.encargo?.mio && !p.cobradoHoy && !p.visita && <span className="mt-1.5 inline-block rounded-md bg-[#2563EB] px-2 py-0.5 text-[11px] font-bold text-white">Te lo encargó supervisión{p.encargo.de && p.encargo.de !== p.encargo.a ? ` · Era de ${p.encargo.de.split(" ")[0]}` : ""}</span>}
          {hora != null && <span className={cn("mt-1 flex items-center gap-1 text-xs", buena ? "font-semibold text-success" : "text-muted-foreground")}><Clock className="h-3.5 w-3.5 shrink-0" />{pidio != null ? "Te espera" : buena ? "Buena hora: suele pagar" : "Suele pagar"} {textoHora(hora)}</span>}
          {falta && p.app && <span className="mt-1.5 inline-block rounded-md bg-foreground px-2 py-0.5 text-xs font-bold tabular-nums text-background">Clave para el cliente: {p.app.clave}</span>}
        </span>
        <span className="kpi-num shrink-0 text-lg font-bold tabular-nums">{$$(montoSugerido(p, hoy))}</span>
      </button>
      {p.creditos && (
        <ul className="mt-2.5 divide-y divide-border/60 rounded-xl bg-muted/50 px-3">
          {p.creditos.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onVer(c.id)} className="flex min-h-11 w-full items-center justify-between gap-3 py-1.5 text-left text-[13px]">
                <span className="min-w-0"><span className="block truncate font-semibold">{c.folio}{c.cuota ? ` · ${nombreCuota(c.cuota, c.cuotas)}` : ""}</span>
                  <span className={cn("block truncate text-xs", estado(c, hoy).clase)}>{estado(c, hoy).texto}</span></span>
                <span className="kpi-num shrink-0 font-semibold tabular-nums">{$$(montoSugerido(c, hoy))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {renovable && (
        <button type="button" onClick={() => onRenovar!(renovable)} className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-xl bg-success/10 px-3 text-left text-[13px] font-semibold text-success">
          <RefreshCw className="h-4 w-4 shrink-0" /><span className="flex-1">Puede renovar hasta {$$(renovable.renueva!)}</span><span>Proponer</span>
        </button>
      )}
      {falta && p.app?.puede && <VoyEnCamino key={String(p.app.camino)} clienteId={p.clienteId} avisado={!!p.app.camino} />}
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
