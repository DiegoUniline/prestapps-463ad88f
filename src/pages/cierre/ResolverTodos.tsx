import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { proponer, type ClienteCierre, type Decision, type PersonaCierre } from "@/lib/cierre";
import { $$ } from "@/lib/utils";
import { Dias, Personas } from "./Detalle";

/** El reparto propuesto para todos los que faltan: se revisa, se cambia y se manda de una vez. */
export function ResolverTodos({ clientes, equipo, ocupado, cerrar, mandar }: { clientes: ClienteCierre[]; equipo: PersonaCierre[]; ocupado: boolean; cerrar: () => void; mandar: (l: Decision[]) => void }) {
  const base = useMemo(() => proponer(clientes, equipo), [clientes, equipo]);
  const [cambios, setCambios] = useState<Record<string, string>>({});
  const [manana, setManana] = useState(() => base.some((d) => d.manana));
  const plan = base.map((d) => ({ ...d, a: cambios[d.cliente] ?? d.a, manana }));
  const nombres = new Map(equipo.map((p) => [p.id, p.nombre]));
  const porPersona = [...plan.reduce((m, d) => (d.a ? m.set(d.a, (m.get(d.a) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const sinPersona = plan.some((d) => !d.a);
  const fijos = plan.filter((d) => d.fijo).length;
  return (
    <Dialog open onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-4 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Resolver {clientes.length === 1 ? "1 cliente" : `los ${clientes.length} clientes`}</DialogTitle>
          <DialogDescription>{porPersona.length ? porPersona.map(([id, n]) => `${nombres.get(id)}: ${n}`).join(" · ") : "Elige quién los visita."}</DialogDescription>
        </DialogHeader>
        <Dias manana={manana} poner={setManana} />
        <ul className="-mx-6 min-h-0 flex-1 divide-y overflow-y-auto border-y px-6">
          {clientes.map((c, i) => (
            <li key={c.clave} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{c.cliente}</span><span className="block text-xs text-muted-foreground">{$$(c.debe)}{!c.cobradorId && " · Sin cobrador"}</span></span>
              <Personas etiqueta={`Quién visita a ${c.cliente}`} valor={plan[i].a} equipo={equipo} poner={(a) => setCambios((x) => ({ ...x, [c.clave]: a }))} className="w-44 shrink-0 sm:w-52" />
            </li>
          ))}
        </ul>
        {fijos > 0 && <p className="text-[13px] text-muted-foreground">{fijos === 1 ? "El cliente que no tenía cobrador se queda asignado" : `Los ${fijos} que no tenían cobrador se quedan asignados`} a esa persona.</p>}
        <Button className="h-12 text-base font-bold" disabled={ocupado || sinPersona} onClick={() => mandar(plan)}>{ocupado && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}Mandar a visitarlos {manana ? "mañana" : "hoy"}</Button>
      </DialogContent>
    </Dialog>
  );
}
