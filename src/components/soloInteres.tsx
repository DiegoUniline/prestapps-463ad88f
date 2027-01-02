import { useRef, useState } from "react";
import { Check, CircleDollarSign, Flag, PiggyBank, TrendingDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { DatosInteres } from "@/lib/cobroOpciones";
import { fechaInteres, interesDe, porPeriodo, TIPOS, type Tipo } from "@/lib/soloInteres";
import { $$, cn, fmtDate } from "@/lib/utils";

const c2 = (n: number) => Math.round(n * 100) / 100;

/** Cómo se paga el préstamo: se elige al crearlo. */
export function ElegirTipo({ valor, elegir }: { valor: string; elegir: (t: Tipo) => void }) {
  return (
    <div role="radiogroup" aria-label="Tipo de préstamo" className="grid gap-2 sm:grid-cols-3">
      {(Object.keys(TIPOS) as Tipo[]).map((t) => {
        const on = t === valor;
        return (
          <button key={t} type="button" role="radio" aria-checked={on} onClick={() => elegir(t)}
            className={cn("relative flex flex-col rounded-xl border-2 p-3 text-left transition-colors", on ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/50")}>
            <span className="block pr-5 text-[13px] font-bold">{TIPOS[t].nombre}</span>
            <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">{TIPOS[t].detalle}</span>
            {on && <Check className="absolute right-2.5 top-2.5 h-4 w-4 text-primary" />}
          </button>
        );
      })}
    </div>
  );
}

/** Qué pasa según lo que vaya pagando: al crear el préstamo. */
export function VistaInteres({ monto, tasa, frecuencia, primero, ignorados }: { monto: number; tasa: number; frecuencia: string; primero: string | null; ignorados: number[] }) {
  const [parte, setParte] = useState(20);
  if (monto <= 0 || tasa <= 0) return <p className="py-8 text-center text-[13px] text-muted-foreground">Escribe el monto y la tasa para ver cuánto paga.</p>;
  const interes = interesDe(monto, tasa), abono = c2((monto * parte) / 100), por = porPeriodo(frecuencia), despues = interesDe(monto - abono, tasa);
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[#161619] p-5 text-white">
        <p className="text-[13px] text-white/70">Paga de interés cada {por}</p>
        <p className="mt-1 text-4xl font-bold tabular-nums tracking-tight">{$$(interes)}</p>
        <p className="mt-2 text-[13px] text-white/70">{primero ? `Empieza el ${fmtDate(primero)}` : "Elige la fecha del primer pago"} y sigue mientras deba capital.</p>
      </div>
      <div className="rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[14px] font-bold">Si además abona a capital</p>
          <div className="flex gap-1.5">
            {[10, 20, 50].map((x) => <button key={x} type="button" aria-pressed={x === parte} onClick={() => setParte(x)} className={cn("h-8 rounded-full border px-3 text-[12px] font-semibold", x === parte ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>{x}%</button>)}
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[["Abona", $$(abono)], ["Queda debiendo", $$(monto - abono)], ["Siguiente interés", $$(despues)]].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-muted/50 px-2 py-2.5"><dt className="text-[11px] text-muted-foreground">{k}</dt><dd className="text-[15px] font-bold tabular-nums">{v}</dd></div>
          ))}
        </dl>
      </div>
      {primero && (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <p className="border-b px-4 py-3 text-[14px] font-bold">Si solo paga el interés</p>
          <ul>
            {[1, 2, 3, 4].map((n) => (
              <li key={n} className="flex items-center justify-between border-b px-4 py-2.5 text-[13px] last:border-0">
                <span>{fmtDate(fechaInteres(primero, frecuencia, n, ignorados))}</span>
                <span className="tabular-nums"><b>{$$(interes)}</b> <span className="text-muted-foreground">· debe {$$(monto)}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Las tres formas de cobrar un préstamo de solo intereses, y cómo queda. */
export function CobroInteres({ datos: d, texto, setTexto, condonado }: { datos: DatosInteres; texto: string; setTexto: (t: string) => void; condonado: number }) {
  const campo = useRef<HTMLInputElement>(null);
  const [libre, setLibre] = useState(false);
  const monto = Number(texto) || 0;
  const igual = (n: number) => n > 0 && Math.abs(monto - n) < 0.005;
  const actual = igual(d.liquida) ? "todo" : igual(d.debe) && !libre ? "interes" : libre || monto > d.debe ? "abono" : null;
  const pon = (n: number) => { setLibre(false); setTexto(n.toFixed(2)); };
  const pasa = monto > d.liquida + 0.009, liquida = igual(d.liquida), falta = c2(d.debe - monto), abono = liquida ? d.capital : Math.min(d.sobra, d.capital);
  const que = d.mora > 0 ? "Interés y recargos" : "Interés";
  const opciones = [
    { k: "interes", titulo: "Solo interés", cifra: d.debe > 0 ? $$(d.debe) : "Ya pagado", nota: d.debe > 0 ? "El capital sigue igual" : `El siguiente empieza el ${fmtDate(d.vence)}`, icono: CircleDollarSign, no: d.debe <= 0, hacer: () => pon(d.debe) },
    { k: "abono", titulo: d.debe > 0 ? "Interés y abono" : "Abono a capital", cifra: "Tú eliges", nota: "Baja el siguiente interés", icono: TrendingDown, no: false, hacer: () => { setLibre(true); setTexto(""); campo.current?.focus(); } },
    { k: "todo", titulo: "Liquidar", cifra: $$(d.liquida), nota: d.ahorro > 0 ? `No paga ${$$(d.ahorro)} de días que faltan` : "Termina el préstamo", icono: Flag, no: false, hacer: () => pon(d.liquida) },
  ];
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-2xl bg-[#161619] px-4 py-3 text-white">
        <div><p className="text-[12px] text-white/70">Debe de capital</p><p className="text-2xl font-bold tabular-nums">{$$(d.capital)}</p></div>
        <div className="text-right"><p className="text-[12px] text-white/70">{d.debe + condonado > 0 ? que : "Interés de este periodo"}</p><p className="text-lg font-bold tabular-nums">{d.debe + condonado > 0 ? $$(d.interes + d.mora) : "Pagado"}</p></div>
      </div>
      <div role="radiogroup" aria-label="Qué va a pagar" className="grid grid-cols-3 gap-2">
        {opciones.map(({ k, titulo, cifra, nota, icono: Icono, no, hacer }) => (
          <button key={k} type="button" role="radio" aria-checked={actual === k} disabled={no} onClick={hacer}
            className={cn("flex flex-col rounded-xl border-2 p-2.5 text-left transition-colors disabled:opacity-55 sm:p-3", actual === k ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/50")}>
            <Icono className={cn("h-5 w-5", actual === k ? "text-primary" : "text-muted-foreground")} />
            <span className="mt-1.5 text-[12px] font-bold leading-tight sm:text-[13px]">{titulo}</span>
            <span className="mt-1 text-[14px] font-bold leading-tight tabular-nums sm:text-lg">{cifra}</span>
            <span className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{nota}</span>
          </button>
        ))}
      </div>
      <div>
        <label htmlFor="monto-interes" className="text-[13px] font-semibold">Monto recibido</label>
        <div className="relative mt-1">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl font-bold text-muted-foreground">$</span>
          <Input id="monto-interes" ref={campo} type="number" inputMode="decimal" step="0.01" min="0" placeholder="0.00" value={texto} aria-invalid={pasa} onChange={(e) => { setLibre(true); setTexto(e.target.value); }} className={cn("h-14 pl-9 text-2xl font-bold", pasa && "border-destructive")} />
        </div>
        {pasa && <p role="alert" className="mt-1 text-[13px] text-destructive">Con {$$(d.liquida)} queda liquidado. Corrige el monto.</p>}
      </div>
      {monto > 0 && !pasa && (
        <div aria-live="polite" className="rounded-2xl border bg-card p-4">
          {falta > 0.009 && !liquida ? (
            <p className="text-[14px]"><b>Le faltan {$$(falta)}</b> para cubrir lo que debe de interés. El capital sigue en {$$(d.capital)}.</p>
          ) : (
            <>
              <dl className="space-y-1.5 text-[14px]">
                {([[que, liquida ? c2(d.liquida - d.capital) : d.debe], ["Abono a capital", abono]] as const).filter(([, n]) => n > 0.009).map(([k, n]) => (
                  <div key={k} className="flex justify-between"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{$$(n)}</dd></div>
                ))}
              </dl>
              <div className="mt-3 flex items-start gap-2.5 border-t pt-3">
                {liquida ? <Check className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" /> : <PiggyBank className="mt-0.5 h-5 w-5 shrink-0 text-primary" />}
                <p className="text-[14px] leading-snug">{liquida ? <b>El préstamo queda liquidado.</b>
                  : <>Queda debiendo <b>{$$(d.sigue.capital)}</b>. Su siguiente interés es de <b>{$$(d.sigue.interes)}</b>, el {fmtDate(d.sigue.fecha)}.</>}</p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Cuánto capital ha devuelto. */
export function AvanceCapital({ prestado, debe, interes }: { prestado: number; debe: number; interes: number }) {
  const pagado = c2(prestado - debe), pc = prestado > 0 ? Math.round((pagado / prestado) * 100) : 0;
  return (
    <section className="rounded-xl border bg-card px-4 py-4 md:px-6" aria-label="Avance del capital">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[15px] font-bold">{pagado > 0 ? `Ha abonado ${$$(pagado)} de ${$$(prestado)}` : `Debe los ${$$(prestado)} que se le prestaron`}</p>
        <p className="text-[13px] text-muted-foreground">Te ha dejado <b className="text-foreground">{$$(interes)}</b> de interés</p>
      </div>
      <div className="mt-3 h-3 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pc} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-[#15803D]" style={{ width: `${pc}%` }} /></div>
    </section>
  );
}
