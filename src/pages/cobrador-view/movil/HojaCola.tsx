import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { descartar, empujar, reintentar, useCola, type Pendiente } from "@/lib/cola";
import { MOTIVOS } from "@/lib/ruta";
import { $$, cn, errorMessage, fmtDateTime } from "@/lib/utils";
import { useUIStore } from "@/stores/uiStore";
import { Aviso, Hoja } from "./piezas";

/** Lo capturado en el teléfono que aún no está en el servidor. */
export function HojaCola({ cerrar }: { cerrar: () => void }) {
  const { items, enviando } = useCola();
  const enLinea = useUIStore((s) => s.isOnline);
  const [ocupado, setOcupado] = useState("");
  useEffect(() => { toast.dismiss(); }, []); // los avisos taparían los botones
  const hacer = async (p: Pendiente, fn: (p: Pendiente) => Promise<void>) => {
    setOcupado(p.id);
    try { await fn(p); } catch (e) { toast.error(errorMessage(e)); } finally { setOcupado(""); }
  };
  return (
    <Hoja abierta cerrar={cerrar} titulo="Por subir" detalle={enLinea ? "Se suben solos. No cierres sesión hasta que termine." : "Sin conexión. Se suben solos al volver la señal."}>
      {!items.length ? <Aviso titulo="Todo está al día" /> : (
        <ul className="space-y-2">
          {items.map((p) => (
            <li key={p.id} className={cn("rounded-2xl border p-3.5", p.error ? "border-destructive/50" : "border-border/70")}>
              <div className="flex justify-between gap-3">
                <span className="min-w-0"><span className="block truncate text-[15px] font-bold">{p.cliente}</span>
                  <span className="text-xs text-muted-foreground">{fmtDateTime(p.hechaEn)} · {p.tipo === "pago" ? String(p.args.p_metodo) : MOTIVOS.find((m) => m.valor === p.args.p_resultado)?.texto ?? "Visita"}</span></span>
                {p.tipo === "pago" && <span className="kpi-num shrink-0 text-lg font-bold tabular-nums">{$$(Number(p.args.p_monto))}</span>}
              </div>
              {p.error && (
                <>
                  <p className="mt-2 text-[13px] font-medium text-destructive">{p.error}</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" disabled={!!ocupado} onClick={() => hacer(p, reintentar)} className="h-11 flex-1 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50">Reintentar</button>
                    <button type="button" disabled={!!ocupado} className="h-11 flex-1 rounded-xl bg-muted text-sm font-semibold disabled:opacity-50"
                      onClick={() => confirm(p.tipo === "pago" ? `Los ${$$(Number(p.args.p_monto))} no quedarán registrados y se avisará a tu administrador. ¿Descartar?` : "¿Descartar esta visita?") && hacer(p, descartar)}>Descartar</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.some((p) => !p.error) && (
        <button type="button" disabled={enviando} onClick={() => { if (navigator.onLine) void empujar(); else toast.info("Aún no hay conexión"); }}
          className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
          {enviando && <Loader2 className="h-5 w-5 animate-spin" />}{enviando ? "Subiendo" : "Subir ahora"}
        </button>
      )}
    </Hoja>
  );
}
