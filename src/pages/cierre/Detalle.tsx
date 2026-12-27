import { useState } from "react";
import { MessageCircle, Phone, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { accion, COLOR, porQue, type ClienteCierre, type Decision, type PersonaCierre } from "@/lib/cierre";
import { enlaceWhatsApp, MOTIVOS } from "@/lib/ruta";
import { horaCorta } from "@/lib/supervision";
import { $$, cn } from "@/lib/utils";

const MOTIVOS_CIERRE = ["Avisó que paga otro día", "Paga en oficina", "Está de viaje", "Hoy no se trabajó su zona"];

export function Dias({ manana, poner }: { manana: boolean; poner: (v: boolean) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Cuándo">
      {([[false, "Hoy"], [true, "Mañana"]] as const).map(([v, t]) => (
        <button key={t} type="button" aria-pressed={manana === v} onClick={() => poner(v)} className={cn("h-10 rounded-lg text-sm font-semibold transition-colors", manana === v ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-100")}>{t}</button>
      ))}
    </div>
  );
}

export function Personas({ valor, equipo, poner, className, etiqueta }: { valor: string | null; equipo: PersonaCierre[]; poner: (id: string) => void; className?: string; etiqueta: string }) {
  return (
    <select aria-label={etiqueta} value={valor ?? ""} onChange={(e) => poner(e.target.value)} className={cn("h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-sm font-semibold", className)}>
      {!valor && <option value="">Elige a alguien</option>}
      {equipo.filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.cerro && p.caja !== "abierta" ? " (ya cerró)" : ""}</option>)}
    </select>
  );
}

/** Un cliente: qué pasó con él y qué se decide. */
export function Detalle({ c, hoy, equipo, propuesta, puede, cerrado, ocupado, decidir, deshacer }: {
  c: ClienteCierre; hoy: string; equipo: PersonaCierre[]; propuesta: Decision; puede: boolean; cerrado: boolean; ocupado: boolean; decidir: (d: Decision) => void; deshacer: (cliente: string) => void;
}) {
  const [cambios, setCambios] = useState<Partial<Decision>>({});
  const [sinVisita, setSinVisita] = useState(false);
  const [motivo, setMotivo] = useState("");
  const d: Decision = { ...propuesta, ...cambios };
  const color = COLOR[c.estado];
  const e = c.encargo;
  const texto = c.estado === "falta" ? porQue(c, equipo)
    : c.estado === "pago" ? `Abonó ${$$(c.cobradoHoy)}${c.debe > 0 ? ` y todavía debe ${$$(c.debe)}` : ""}.`
    : c.estado === "sinPago" ? `${MOTIVOS.find((m) => m.valor === c.visita?.resultado)?.texto ?? "Se registró la visita"}${c.visita?.hora ? `, a las ${horaCorta(c.visita.hora)}` : ""}.`
    : c.estado === "motivo" ? `No se visita: ${e?.motivo}.` : `Lo visita ${e?.a} ${e && e.dia > hoy ? "mañana" : "hoy"}.`;
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold leading-tight">{c.cliente}</h2>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">{[equipo.find((p) => p.id === c.cobradorId)?.nombre ?? "Sin cobrador", c.atraso > 0 && `${c.atraso} ${c.atraso === 1 ? "día" : "días"} de atraso`].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="kpi-num shrink-0 text-xl font-bold tabular-nums">{$$(c.debe || c.cobradoHoy)}</span>
      </div>
      <span className="inline-block rounded-lg px-3 py-1.5 text-sm font-bold" style={{ background: color.fondo, color: color.tinta }}>{color.texto}</span>
      <p className="text-[15px] leading-relaxed text-muted-foreground">{texto}</p>
      {c.telefono && (
        <div className="grid grid-cols-2 gap-2">
          <a href={`tel:${c.telefono}`} className="flex h-11 items-center justify-center gap-2 rounded-xl bg-muted text-sm font-semibold"><Phone className="h-4 w-4" />Llamar</a>
          <a href={enlaceWhatsApp(c.telefono)} target="_blank" rel="noreferrer" className="flex h-11 items-center justify-center gap-2 rounded-xl bg-muted text-sm font-semibold"><MessageCircle className="h-4 w-4 text-success" />WhatsApp</a>
        </div>
      )}
      {puede && !cerrado && c.estado === "falta" && (sinVisita ? (
        <div className="space-y-3 border-t pt-4">
          <p className="text-sm font-bold">¿Por qué no se visita?</p>
          <div className="flex flex-wrap gap-2">
            {MOTIVOS_CIERRE.map((m) => <button key={m} type="button" aria-pressed={motivo === m} onClick={() => setMotivo(m)} className={cn("min-h-10 rounded-xl px-3 text-[13px] font-semibold", motivo === m ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-100")}>{m}</button>)}
          </div>
          <Input aria-label="Motivo" placeholder="Otro motivo" maxLength={200} value={motivo} onChange={(x) => setMotivo(x.target.value)} className="h-11" />
          <Button className="h-12 w-full text-base font-bold" disabled={ocupado || !motivo.trim()} onClick={() => decidir({ cliente: c.clave, a: null, manana: false, fijo: false, motivo: motivo.trim() })}>Guardar motivo</Button>
          <Button variant="ghost" className="w-full" onClick={() => setSinVisita(false)}>Mejor mandar a alguien</Button>
        </div>
      ) : (
        <div className="space-y-3 border-t pt-4">
          <Personas etiqueta="Quién lo visita" valor={d.a} equipo={equipo} poner={(a) => setCambios((x) => ({ ...x, a }))} />
          <Dias manana={d.manana} poner={(manana) => setCambios((x) => ({ ...x, manana }))} />
          {d.a !== c.cobradorId && (
            <label className="flex items-center gap-2.5 py-1 text-sm"><Checkbox checked={d.fijo} onCheckedChange={(v) => setCambios((x) => ({ ...x, fijo: v === true }))} />Dejárselo asignado de aquí en adelante</label>
          )}
          <Button className="h-12 w-full text-base font-bold" disabled={ocupado || !d.a} onClick={() => decidir(d)}>{accion(d, c, equipo)}</Button>
          <Button variant="ghost" className="w-full" onClick={() => setSinVisita(true)}>No se va a visitar</Button>
        </div>
      ))}
      {puede && !cerrado && (c.estado === "reasignado" || c.estado === "motivo") && (
        <Button variant="outline" className="h-11 w-full" disabled={ocupado} onClick={() => deshacer(c.clave)}><Undo2 className="mr-2 h-4 w-4" />Deshacer</Button>
      )}
    </div>
  );
}
