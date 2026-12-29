import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { cuando, franja, HORAS, mayuscula, primerNombre } from "@/lib/appCliente";
import { sumarDias } from "@/lib/fechaNegocio";
import { cn, fmtDate } from "@/lib/utils";
import { Arriba, Boton, Cabeza, enlaceOficina, GRIS, Hoja, Menu, useApp } from "./piezas";

export function Visita() {
  const { d, hacer } = useApp();
  const v = d.visita;
  const [mover, setMover] = useState(false);
  const [dia, setDia] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<number | "mover" | null>(null);
  if (!v) return <Hoja><Cabeza><Arriba titulo="Tu visita" /><p className="px-[22px] text-[34px] font-bold leading-tight tracking-tight">No tienes visitas programadas</p></Cabeza><Menu en="visita" /></Hoja>;
  const quien = primerNombre(v.cobrador), oficina = enlaceOficina(d);
  const dias = Array.from({ length: v.mover }, (_, i) => sumarDias(v.fecha, i + 1));
  return (
    <Hoja>
      <Cabeza className="bg-[#FFC53D] text-[#161619]"><Arriba titulo="Tu visita" />
        <div className="space-y-4 px-[22px]">
          <p className="text-[38px] font-bold leading-[1.05] tracking-[-0.03em]">{quien} pasa {cuando(v.fecha, d.hoy)}{v.hora != null && ` de ${franja(v.hora).replace(/ /g, "\u00A0")}`}</p>
          <div className="flex items-center gap-3.5"><span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[18px] bg-[#161619] text-[22px] font-bold text-white">{quien.charAt(0)}</span>
            <p><span className="block text-lg font-bold leading-tight">{v.cobrador}</span><span className="text-[15px]">Cobrador de {d.empresa.nombre}</span></p></div>
        </div>
      </Cabeza>
      <div className="flex flex-col gap-3.5 px-4 pt-[18px]">
        <section className="flex items-center gap-3.5 rounded-3xl bg-[#161619] px-5 py-[18px] text-white"><p className="flex-1 text-[15px] leading-snug">Antes de pagarle, pídele esta clave. Si no la sabe, no es él.<span className="mt-1 block text-[13px] text-[#B4B5BD]">Es la de hoy, mañana cambia</span></p><p className="text-[34px] font-bold tabular-nums tracking-[0.06em]">{v.clave}</p></section>
        <h2 className="mx-1 mt-1.5 text-lg font-bold">¿A qué hora te queda bien?</h2>
        <div className="grid grid-cols-2 gap-2">
          {HORAS.map((h) => <button key={h} type="button" aria-pressed={v.elegida === h} disabled={ocupado != null} onClick={async () => { setOcupado(h); await hacer("hora", { hora: h }); setOcupado(null); }} className={cn("min-h-[62px] rounded-[18px] text-base font-bold", v.elegida === h ? "bg-[#161619] text-white" : "bg-white", ocupado === h && "opacity-60")}>{franja(h)}</button>)}
        </div>
        <p className={cn("mx-1 text-sm", GRIS)}>{quien} ve la hora que elijas y hace lo posible por llegar.</p>
        {v.mover > 0 && (
          <>
            <button type="button" aria-expanded={mover} onClick={() => setMover(!mover)} className={cn("min-h-[62px] rounded-[18px] border-[3px] bg-white text-base font-bold", mover ? "border-[var(--c)]" : "border-white")}>Ese día no puedo pagar</button>
            {mover && (
              <section className="space-y-3 rounded-3xl bg-white p-4">
                <p className="text-[15px] font-semibold">¿Cuándo sí?</p>
                <div className="grid grid-cols-3 gap-2">{dias.map((f) => <button key={f} type="button" aria-pressed={dia === f} onClick={() => setDia(f)} className={cn("min-h-[54px] rounded-2xl text-[15px] font-bold", dia === f ? "bg-[#161619] text-white" : "bg-[#F4F4F6]")}>{mayuscula(fmtDate(f, "EEE d")).replace(".", "")}</button>)}</div>
                <p className={cn("text-sm leading-snug", GRIS)}>Solo se puede mover una vez. Si tu préstamo cobra recargo por atraso, sigue contando.</p>
                <Boton cargando={ocupado === "mover"} disabled={!dia} onClick={async () => { setOcupado("mover"); if (await hacer("mover", { fecha: dia })) { setMover(false); setDia(null); } setOcupado(null); }}>{dia ? `Pagar ${cuando(dia, d.hoy)}` : "Elige un día"}</Boton>
              </section>
            )}
          </>
        )}
        {oficina && <a href={oficina} className="flex min-h-[50px] items-center justify-center gap-2.5 text-base font-bold text-[#15803D]"><MessageCircle className="h-[22px] w-[22px]" />{d.empresa.whatsapp ? "Escribirle a la oficina" : "Llamar a la oficina"}</a>}
      </div>
      <Menu en="visita" />
    </Hoja>
  );
}
