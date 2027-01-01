import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck2, Check, ChevronDown, Clock3, HandHeart, ListMinus, Loader2, ShieldCheck, TrendingDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type CobroOpciones, type Condonar, type Excedente, pedirCondonacion, puedeCondonar } from "@/lib/cobroOpciones";
import { $$, cn, errorMessage, fmtDate } from "@/lib/utils";

const MODOS: { modo: Excedente; titulo: string; icono: typeof ListMinus }[] = [
  { modo: "adelantar", titulo: "Adelantar", icono: CalendarCheck2 },
  { modo: "menos_cuotas", titulo: "Menos cuotas", icono: ListMinus },
  { modo: "menor_cuota", titulo: "Cuota más baja", icono: TrendingDown },
];

/** ¿Qué hacemos con lo que sobra? Solo aparece si pagó de más y su empresa permite abonar a capital. */
export function ElegirExcedente({ datos, modo, elegir }: { datos: CobroOpciones; modo: Excedente; elegir: (m: Excedente) => void }) {
  if (!datos.opciones) return null;
  return (
    <section className="rounded-2xl border bg-card p-3" aria-label="Qué hacer con lo que sobra">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-[15px] font-bold">¿Qué hacemos con lo de más?</h3>
        <p className="text-[13px] text-muted-foreground">Le sobran <b className="text-foreground">{$$(datos.sobra)}</b></p>
      </div>
      <div role="radiogroup" className="mt-2.5 grid gap-2 sm:grid-cols-3">
        {MODOS.map(({ modo: m, titulo, icono: Icono }) => {
          const o = datos.opciones![m], activo = m === modo, abono = m !== "adelantar";
          return (
            <button key={m} type="button" role="radio" aria-checked={activo} onClick={() => elegir(m)}
              className={cn("relative flex flex-col rounded-xl border-2 p-3 text-left transition-colors", activo ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/50")}>
              <span className="flex items-center gap-2 pr-5 text-[13px] font-bold"><Icono className={cn("h-4 w-4 shrink-0", activo ? "text-primary" : "text-muted-foreground")} />{titulo}</span>
              <span className="text-[11px] text-muted-foreground">{abono ? "Abono a capital" : o.cubre > 0 ? `Cubre ${o.cubre} ${o.cubre === 1 ? "cuota" : "cuotas"} más` : "Abona a la siguiente"}</span>
              <span className="mt-2 text-lg font-bold leading-tight tabular-nums">{o.cuotas === 0 ? "Liquidado" : <>{o.cuotas} <span className="text-[13px] font-semibold">de</span> {$$(o.cuota)}</>}</span>
              <span className="text-[11px] text-muted-foreground">Sigue debiendo {$$(o.saldo)}</span>
              {o.termina && <span className="text-[11px] text-muted-foreground">Termina el {fmtDate(o.termina)}</span>}
              <span className={cn("mt-2 self-start rounded-lg px-2 py-0.5 text-[11px] font-semibold", o.ahorro > 0 ? "bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-300" : "bg-muted text-muted-foreground")}>
                {o.ahorro > 0 ? `Dejas de ganar ${$$(o.ahorro)}` : "Ganas lo mismo"}
              </span>
              {activo && <Check className="absolute right-2.5 top-2.5 h-4 w-4 text-primary" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const MOTIVOS = ["Enfermedad", "Perdió el trabajo", "Acuerdo de pago", "Buen cliente"];

export function Motivo({ valor, cambiar }: { valor: string; cambiar: (v: string) => void }) {
  return (
    <div>
      <label htmlFor="motivo-condonar" className="text-[13px] font-semibold">Motivo</label>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {MOTIVOS.map((m) => (
          <button key={m} type="button" aria-pressed={valor === m} onClick={() => cambiar(m)}
            className={cn("rounded-full border px-3 py-1.5 text-[12px] font-medium", valor === m ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>{m}</button>
        ))}
      </div>
      <Input id="motivo-condonar" value={valor} maxLength={300} onChange={(e) => cambiar(e.target.value)} placeholder="¿Por qué se le perdona?" className="mt-2 h-10" />
    </div>
  );
}

/** Autorización para condonar: pedirla, esperarla o usarla. Nada que mostrar si ya puede. */
export function Autorizacion({ prestamoId, datos, c }: { prestamoId: string; datos: CobroOpciones; c: Condonar }) {
  const qc = useQueryClient();
  const pedir = useMutation({
    mutationFn: () => pedirCondonacion(prestamoId, c),
    onSuccess: () => { toast.success("Solicitud enviada. Te avisamos en cuanto la autoricen"); void qc.invalidateQueries({ queryKey: ["cobro-opciones", prestamoId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const s = datos.solicitud, total = c.mora + c.interes;
  if (total <= 0 || puedeCondonar(datos, c)) {
    return s?.estado === "aprobada" && !datos.condonar
      ? <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] font-medium text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300"><ShieldCheck className="h-4 w-4 shrink-0" />Autorizado: {$$(s.mora + s.interes)}. Sirve para este cobro.</p> : null;
  }
  const igual = s?.estado === "pendiente" && Math.abs(s.mora - c.mora) < 0.01 && Math.abs(s.interes - c.interes) < 0.01;
  return (
    <div className="rounded-xl bg-amber-50 p-3 text-amber-950 dark:bg-amber-400/10 dark:text-amber-200">
      {igual ? (
        <p className="flex items-center gap-2 text-[13px] font-medium"><Clock3 className="h-4 w-4 shrink-0" />Esperando autorización de {$$(total)}. Puedes cobrar sin condonar.</p>
      ) : (
        <>
          <p className="text-[13px]">Para condonar {$$(total)} necesitas autorización{datos.tope > 0 ? `. Por tu cuenta puedes hasta ${$$(datos.tope)}` : ""}.</p>
          <Button type="button" size="sm" className="mt-2 w-full" disabled={!c.motivo.trim() || pedir.isPending} onClick={() => pedir.mutate()}>
            {pedir.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{c.motivo.trim() ? "Pedir autorización" : "Escribe el motivo"}
          </Button>
        </>
      )}
    </div>
  );
}

function Concepto({ titulo, debe, valor, cambiar }: { titulo: string; debe: number; valor: number; cambiar: (v: number) => void }) {
  const [texto, setTexto] = useState(valor ? String(valor) : "");
  const poner = (v: number) => { const x = Math.round(v * 100) / 100; setTexto(x ? String(x) : ""); cambiar(x); };
  if (debe <= 0.009) return null;
  const mal = valor > debe + 0.009;
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold">{titulo}</span>
        <span className="text-[12px] text-muted-foreground">Debe {$$(debe)}</span>
      </div>
      <div className="mt-2 flex gap-1.5">
        <div className="relative min-w-0 flex-1">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
          <Input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" aria-label={`Condonar ${titulo.toLowerCase()}`} aria-invalid={mal} value={texto}
            onChange={(e) => { setTexto(e.target.value); cambiar(Math.max(0, Math.round((Number(e.target.value) || 0) * 100) / 100)); }} className={cn("h-10 pl-7", mal && "border-destructive")} />
        </div>
        {[50, 100].map((pc) => {
          const v = Math.round(debe * pc) / 100, on = valor > 0 && Math.abs(valor - v) < 0.005;
          return <button key={pc} type="button" aria-pressed={on} onClick={() => poner(on ? 0 : v)}
            className={cn("h-10 rounded-lg border px-3 text-[13px] font-semibold", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>{pc === 100 ? "Todo" : `${pc}%`}</button>;
        })}
      </div>
      {mal && <p className="mt-1 text-[12px] text-destructive">Es más de lo que debe</p>}
    </div>
  );
}

export function PanelCondonar({ prestamoId, datos, c, cambiar }: { prestamoId: string; datos: CobroOpciones; c: Condonar; cambiar: (c: Condonar) => void }) {
  const s = datos.solicitud;
  const [abierto, setAbierto] = useState(c.mora + c.interes > 0);
  const [vez, setVez] = useState(0);
  if (datos.mora + datos.interes <= 0.009) return null;
  const total = c.mora + c.interes;
  return (
    <section className="rounded-2xl border bg-muted/40">
      <button type="button" aria-expanded={abierto} onClick={() => { if (abierto) cambiar({ mora: 0, interes: 0, motivo: "" }); setAbierto(!abierto); }} className="flex min-h-12 w-full items-center gap-2.5 px-3 text-left">
        <HandHeart className="h-5 w-5 shrink-0 text-primary" />
        <span className="flex-1 text-[14px] font-bold">Condonar recargos o intereses</span>
        {total > 0 ? <span className="text-[14px] font-bold tabular-nums">{$$(total)}</span>
          : s && <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-semibold">{s.estado === "aprobada" ? "Autorizado" : "En espera"}</span>}
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", abierto && "rotate-180")} />
      </button>
      {abierto && (
        <div className="space-y-3 border-t p-3">
          {s?.estado === "aprobada" && total === 0 && (
            <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => { cambiar({ mora: s.mora_toda ? datos.mora : Math.min(s.mora, datos.mora), interes: Math.min(s.interes, datos.interes), motivo: s.motivo }); setVez(vez + 1); }}>
              <ShieldCheck className="mr-1.5 h-4 w-4" />Usar lo autorizado: {$$(s.mora + s.interes)}
            </Button>
          )}
          <div key={vez} className="grid gap-2 sm:grid-cols-2">
            <Concepto titulo="Recargos" debe={datos.mora} valor={c.mora} cambiar={(mora) => cambiar({ ...c, mora })} />
            <Concepto titulo="Interés" debe={datos.interes} valor={c.interes} cambiar={(interes) => cambiar({ ...c, interes })} />
          </div>
          {total > 0 && <Motivo valor={c.motivo} cambiar={(motivo) => cambiar({ ...c, motivo })} />}
          <Autorizacion prestamoId={prestamoId} datos={datos} c={c} />
        </div>
      )}
    </section>
  );
}
