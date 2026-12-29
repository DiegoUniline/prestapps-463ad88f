import { useMemo, useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { tarjetaFiltro } from "@/lib/tarjetaFiltro";
import { cn, fmtDate } from "@/lib/utils";
import type { Hacer } from "../AppClientesPage";

export interface ClienteApp { id: string; nombre: string; telefono: string | null; valido: boolean; invitado: string | null; entro: string | null; visto: string | null }
type Filtro = "usan" | "invitados" | "faltan" | "sin" | null;
const de = (c: ClienteApp): Exclude<Filtro, null> => (c.entro ? "usan" : !c.valido ? "sin" : c.invitado ? "invitados" : "faltan");
const MAXIMO = 200;

export function Clientes({ lista, whatsapp, activa, ocupado, hacer }: { lista: ClienteApp[]; whatsapp: boolean; activa: boolean; ocupado: boolean; hacer: Hacer }) {
  const [filtro, setFiltro] = useState<Filtro>(null);
  const [busca, setBusca] = useState("");
  const [ids, setIds] = useState<Set<string>>(new Set());
  const vista = useMemo(() => { const b = busca.trim().toLowerCase(); return lista.filter((c) => (!filtro || de(c) === filtro) && (!b || c.nombre.toLowerCase().includes(b) || c.telefono?.includes(b))); }, [lista, filtro, busca]);
  const cuantos = (f: Filtro) => lista.filter((c) => de(c) === f).length;
  // Invitado hace menos de 20 horas: la base no lo repite.
  const puede = (c: ClienteApp) => c.valido && !(c.invitado && Date.now() - Date.parse(c.invitado) < 20 * 3_600_000);
  const elegibles = vista.filter((c) => puede(c) && !c.entro).slice(0, MAXIMO);
  const todos = elegibles.length > 0 && elegibles.every((c) => ids.has(c.id));
  const motivo = !activa ? "Primero enciende la app en Configurar" : !whatsapp ? "Conecta el WhatsApp de tu empresa para mandar invitaciones" : null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {([["usan", "Ya la usan"], ["invitados", "Invitados sin entrar"], ["faltan", "Sin invitar"], ["sin", "Sin celular válido"]] as const).map(([f, t]) => (
          <div key={f} {...tarjetaFiltro(filtro === f, () => setFiltro((x) => (x === f ? null : f)))} className="rounded-xl border bg-card p-4"><p className="kpi-num text-2xl font-extrabold tabular-nums">{cuantos(f)}</p><p className="mt-0.5 text-[13px] text-muted-foreground">{t}</p></div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Input aria-label="Buscar cliente" placeholder="Buscar por nombre o teléfono" className="max-w-sm bg-card" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <Button className="ml-auto" disabled={!!motivo || !ids.size || ocupado} onClick={async () => { if (await hacer("app_cliente_invitar", { p_clientes: [...ids] }, (n) => `${n} ${n === 1 ? "invitación en camino" : "invitaciones en camino"}`)) setIds(new Set()); }}><Send className="mr-2 h-4 w-4" />Invitar por WhatsApp{ids.size > 0 && ` (${ids.size})`}</Button>
      </div>
      {motivo && <p className="text-sm text-muted-foreground">{motivo}.</p>}
      <Card>
        <label className="flex items-center gap-3 border-b px-4 py-3 text-sm font-semibold"><Checkbox checked={todos} disabled={!elegibles.length} onCheckedChange={() => setIds(todos ? new Set() : new Set(elegibles.map((c) => c.id)))} />Elegir a los que faltan de entrar{elegibles.length === MAXIMO && ` (${MAXIMO} a la vez)`}</label>
        <ul className="divide-y">
          {vista.map((c) => (
            <li key={c.id}>
              <label className={cn("flex items-center gap-3 px-4 py-3", puede(c) && "cursor-pointer hover:bg-muted/50")}>
                <Checkbox checked={ids.has(c.id)} disabled={!puede(c) || (!ids.has(c.id) && ids.size >= MAXIMO)} onCheckedChange={(v) => setIds((s) => { const n = new Set(s); if (v) n.add(c.id); else n.delete(c.id); return n; })} />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.nombre}</span><span className="text-xs text-muted-foreground">{c.telefono || "Sin teléfono"}</span></span>
                <span className={cn("shrink-0 text-right text-xs", c.entro ? "font-semibold text-success" : c.valido ? "text-muted-foreground" : "text-destructive")}>{c.entro ? `Entró el ${fmtDate(c.visto ?? c.entro)}` : !c.valido ? "Revisa su celular" : c.invitado ? `Invitado el ${fmtDate(c.invitado)}` : "Sin invitar"}</span>
              </label>
            </li>
          ))}
          {!vista.length && <li className="p-10 text-center text-sm text-muted-foreground">{lista.length ? "Nadie en este grupo." : "Aún no tienes clientes con préstamos activos."}</li>}
        </ul>
      </Card>
    </div>
  );
}
