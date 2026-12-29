import { useState } from "react";
import { Navigate } from "react-router-dom";
import { cuando, mayuscula, primerPago, unidad } from "@/lib/appCliente";
import { pagoDe, pasoDe } from "@/lib/prestar";
import { cn } from "@/lib/utils";
import { Arriba, Boton, Cabeza, Cifra, Dato, GRIS, Hoja, useApp } from "./piezas";

export function Renovar() {
  const { d, base, $, hacer } = useApp();
  const r = d.renovar;
  const paso = r ? pasoDe(r.tope) : 100;
  // Empieza arriba de lo que debe: siempre recibe algo.
  const minimo = r ? Math.min(r.tope, Math.max(paso, (Math.floor(r.debe / paso) + 1) * paso)) : 0;
  const [monto, setMonto] = useState(r?.tope ?? 0);
  const [plan, setPlan] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  if (!r || d.solicitud) return <Navigate to={base} replace />;
  const p = r.planes[plan] ?? r.planes[0], cuota = (x: typeof p) => pagoDe(monto, Number(x.interes), x.cuotas);
  // La barra va por pasos; el último siempre es el tope aunque no sea redondo.
  const pasos = Math.ceil((r.tope - minimo) / paso);
  return (
    <Hoja>
      <Cabeza className="bg-[var(--c)]"><Arriba titulo={r.debe > 0 ? "Renovar mi préstamo" : "Pedir otro préstamo"} /><div className="space-y-1.5 px-[22px]"><p className="text-base font-semibold">Recibes en la mano</p><Cifra>{$(monto - r.debe)}</Cifra></div></Cabeza>
      <div className="flex flex-col gap-3.5 px-4 pt-[18px]">
        <section className="rounded-3xl bg-white px-5 pb-3.5 pt-5">
          <div className="flex items-baseline justify-between"><label htmlFor="cuanto" className="text-base font-semibold">Te prestan</label><span className="text-[26px] font-bold tabular-nums">{$(monto)}</span></div>
          {minimo < r.tope && (
            <>
              <input id="cuanto" type="range" min={0} max={pasos} value={Math.ceil((monto - minimo) / paso)} aria-valuetext={$(monto)} onChange={(e) => setMonto(Math.min(r.tope, minimo + Number(e.target.value) * paso))} className="mt-2 h-11 w-full accent-[var(--c)]" />
              <div className={cn("flex justify-between text-sm", GRIS)}><span>{$(minimo)}</span><span>{$(r.tope)}</span></div>
            </>
          )}
        </section>
        <div role="group" aria-label="En cuántos pagos" className={cn("grid gap-2", r.planes.length === 1 ? "grid-cols-1" : r.planes.length === 2 || r.planes.length === 4 ? "grid-cols-2" : "grid-cols-3")}>
          {r.planes.map((x, i) => (
            <button key={x.id ?? i} type="button" aria-pressed={i === plan} onClick={() => setPlan(i)} className={cn("flex min-h-[72px] flex-col items-center justify-center gap-0.5 rounded-[18px] px-1", i === plan ? "bg-[#161619] text-white" : "bg-white")}>
              <span className="text-[17px] font-bold tabular-nums">{$(cuota(x))}</span><span className="text-[13px]">{x.cuotas} {unidad(x.frecuencia, x.cuotas)}</span></button>
          ))}
        </div>
        <dl className="rounded-3xl bg-white px-5 py-1.5">
          <Dato k="Te prestan" v={$(monto)} />
          {r.debe > 0 && <Dato k="Liquidas lo que debes" v={`−${$(r.debe)}`} />}
          <Dato k={`Pagas por ${unidad(p.frecuencia, 1)}`} v={$(cuota(p))} />
          <Dato k="Pagas en total" v={$(cuota(p) * p.cuotas)} />
          <Dato k="Primer pago" v={mayuscula(cuando(primerPago(d.hoy, p.frecuencia), d.hoy))} />
        </dl>
      </div>
      <div className="mt-auto space-y-3 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6">
        <Boton cargando={ocupado} onClick={async () => { setOcupado(true); await hacer("renovar", { monto, plan: p.id }); setOcupado(false); }}>{r.debe > 0 ? "Pedir renovación" : "Pedir préstamo"}</Boton>
        <p className={cn("text-center text-sm", GRIS)}>Sujeto a aprobación. {d.empresa.nombre} lo revisa y te avisa.</p>
      </div>
    </Hoja>
  );
}
