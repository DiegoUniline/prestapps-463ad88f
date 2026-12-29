import { ChevronRight, Gift } from "lucide-react";
import { siguienteNivel } from "@/lib/appCliente";
import { cn } from "@/lib/utils";
import { Arriba, Cabeza, COLOR_OSCURO, GRIS, Hoja, Menu, useApp } from "./piezas";

const ALTOS = [64, 108, 158];

export function Nivel() {
  const { d, $ } = useApp();
  const n = d.nivel, s = siguienteNivel(n), wa = d.empresa.whatsapp;
  const porSubir = s ? Math.min(s.faltan, Math.max(7 - (n.historial.length % 7 || 7), s.faltan > 14 ? 7 : s.faltan)) : 0;
  const invitar = `https://wa.me/?text=${encodeURIComponent(`Yo tengo mi préstamo con ${d.empresa.nombre}. Si te interesa, escríbeles aquí: https://wa.me/${wa}`)}`;
  return (
    <Hoja>
      <Cabeza><Arriba titulo="Mi nivel" />
        <div className="space-y-6 px-[22px]">
          <p className="text-[36px] font-bold leading-[1.08] tracking-[-0.03em]">{s ? `${s.faltan} ${s.faltan === 1 ? "pago" : "pagos"} más a tiempo y ${s.monto != null ? `puedes pedir hasta ${$(s.monto)}` : `subes a ${s.nombre}`}` : `Estás en ${n.niveles[n.actual].nombre}, el nivel más alto`}</p>
          <ol className="flex items-end gap-2.5">
            {n.niveles.map((x, i) => (
              <li key={x.nombre} aria-current={i === n.actual ? "true" : undefined} className="flex flex-1 flex-col gap-2.5 text-center">
                <span className="text-[16px] font-bold tabular-nums">{x.monto != null ? $(x.monto) : ""}</span>
                <span style={{ height: ALTOS[i] }} className={cn("flex items-end justify-center rounded-[20px] pb-3.5 text-[15px] font-bold", i === n.actual ? COLOR_OSCURO : "bg-[#26262B]", i < n.actual && "text-[#B4B5BD]")}>{x.nombre}{i === n.actual && ", tú"}</span>
              </li>
            ))}
          </ol>
        </div>
      </Cabeza>
      <div className="flex flex-col gap-3.5 px-4 pt-[18px]">
        <section className="space-y-3.5 rounded-3xl bg-white p-5">
          <div className="flex items-baseline justify-between"><h2 className="text-lg font-bold">Tus pagos</h2>{n.total > 0 && <p className={cn("text-[15px]", GRIS)}>{n.buenos} de {n.total} a tiempo</p>}</div>
          {n.total ? (
            <>
              <div role="img" aria-label={`${n.buenos} pagos a tiempo y ${n.total - n.buenos} tarde`} className="grid grid-cols-7 gap-1.5">
                {n.historial.map((b, i) => <span key={i} className={cn("aspect-square rounded-lg", b ? "bg-[#15803D]" : "bg-[#E0A100]")} />)}
                {Array.from({ length: porSubir }, (_, i) => <span key={`f${i}`} className="aspect-square rounded-lg border-2 border-dashed border-[#9A9BA3]" />)}
              </div>
              <div className={cn("flex gap-4 text-sm", GRIS)}>
                {([["bg-[#15803D]", "A tiempo"], ["bg-[#E0A100]", "Tarde"], ...(s ? [["border-2 border-dashed border-[#9A9BA3]", "Para subir"]] : [])] as string[][]).map(([c, t]) => <span key={t} className="flex items-center gap-1.5"><span className={cn("h-3 w-3 rounded", c)} />{t}</span>)}
              </div>
            </>
          ) : <p className={cn("text-[15px] leading-relaxed", GRIS)}>Aquí verás cada pago que hagas. Los que hagas a tiempo te suben de nivel.</p>}
          <p className={cn("text-sm leading-snug", GRIS)}>El monto final siempre lo aprueba {d.empresa.nombre}.</p>
        </section>
        {wa && (
          <a href={invitar} target="_blank" rel="noreferrer" className="flex items-center gap-3.5 rounded-3xl bg-white p-[18px]">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--cs)] text-[var(--c)]"><Gift className="h-6 w-6" /></span>
            <span className="flex-1"><span className="block text-base font-bold">Recomienda a alguien</span><span className={cn("block text-sm", GRIS)}>Manda el contacto por WhatsApp</span></span><ChevronRight className={cn("h-5 w-5", GRIS)} />
          </a>
        )}
      </div>
      <Menu en="nivel" />
    </Hoja>
  );
}
