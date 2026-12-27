import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, MapPinOff, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { MOTIVOS } from "@/lib/ruta";
import type { ClienteHoy } from "@/lib/supervision";
import { $$, cn } from "@/lib/utils";
import { Punto } from "./piezas";

const plano = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const detalle = (c: ClienteHoy) => c.estado === "sinPago" ? MOTIVOS.find((m) => m.valor === c.visita?.resultado)?.texto ?? "Visitado"
  : c.promesa ? "Prometió pagar" : c.atraso > 0 ? `${c.atraso} ${c.atraso === 1 ? "día" : "días"} de atraso` : c.estado === "falta" ? "Vence hoy" : "";

/** Quién abonó, quién no y a quién falta visitar. Tocar un renglón lo ubica en el mapa. */
export function ListaClientes({ clientes, nombres, elegido, elegir, abrir }: { clientes: ClienteHoy[]; nombres: Map<string, string>; elegido: string | null; elegir: (id: string) => void; abrir: (clienteId: string) => void }) {
  const [buscar, setBuscar] = useState("");
  const lista = useMemo(() => { const q = plano(buscar.trim()); return q ? clientes.filter((c) => plano(c.cliente).includes(q)) : clientes; }, [clientes, buscar]);
  const caja = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const li = elegido && caja.current?.querySelector<HTMLElement>(`[data-id="${elegido}"]`);
    if (li && caja.current) caja.current.scrollTo({ top: li.offsetTop - caja.current.offsetTop - 60, behavior: "smooth" });
  }, [elegido]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative border-b border-border/60 p-3">
        <Search className="pointer-events-none absolute left-6 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar cliente" placeholder="Buscar cliente" className="pl-9" />
      </div>
      <ul ref={caja} className="max-h-[420px] flex-1 divide-y divide-border/60 overflow-y-auto lg:max-h-none">
        {lista.map((c) => (
          <li key={c.id} data-id={c.id} className={cn("flex items-center transition-colors hover:bg-primary/5", c.id === elegido && "bg-primary/10")}>
            <button type="button" onClick={() => elegir(c.id)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-left">
              <Punto estado={c.estado} className="h-5 w-5 text-[11px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{c.cliente}</span>
                <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                  {!(c.lat && c.lng) && <MapPinOff className="h-3 w-3 shrink-0" aria-label="Sin ubicación" />}
                  <span className="truncate">{[c.cobradorId ? nombres.get(c.cobradorId) : "Sin cobrador", detalle(c)].filter(Boolean).join(" · ")}</span>
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                {c.cobradoHoy > 0 && <span className="kpi-num text-sm font-bold tabular-nums">{$$(c.cobradoHoy)}</span>}
                {c.debe > 0 && <span className={cn("kpi-num tabular-nums", c.cobradoHoy > 0 ? "text-xs text-muted-foreground" : "text-sm font-bold")}>{c.cobradoHoy > 0 ? `Debe ${$$(c.debe)}` : $$(c.debe)}</span>}
              </span>
            </button>
            {c.clienteId && <button type="button" onClick={() => abrir(c.clienteId!)} aria-label={`Historia de ${c.cliente}`} title="Ver su historia" className="flex h-11 w-10 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"><ChevronRight className="h-4 w-4" /></button>}
          </li>
        ))}
        {!lista.length && <li className="px-4 py-10 text-center text-sm text-muted-foreground">Nadie en esta lista.</li>}
      </ul>
    </div>
  );
}
