import { Link, useParams, useSearchParams } from "react-router-dom";
import { Check, Clock, Share, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { cn, fmtDate } from "@/lib/utils";
import { Barras, claseBoton, Dato, Hoja, useApp } from "./piezas";

function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  const { base } = useApp();
  return (
    <Hoja className="bg-[#161619] text-white">
      <div className="px-6 pt-[calc(4rem+env(safe-area-inset-top))]"><span className="flex h-[60px] w-[60px] items-center justify-center rounded-[20px] bg-[#FFC53D] text-[#161619]"><Clock className="h-8 w-8" /></span>
        <h1 className="mt-5 text-[38px] font-bold leading-[1.05] tracking-[-0.03em]">{titulo}</h1><p className="mt-3 text-base leading-relaxed text-[#B4B5BD]">{texto}</p></div>
      <div className="mt-auto flex px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom))] pt-8"><Link to={base} replace className={cn(claseBoton, "bg-white text-[#161619]")}>Volver al inicio</Link></div>
    </Hoja>
  );
}
export function Enviado() {
  const { d } = useApp();
  return <Aviso titulo="Recibimos tu comprobante" texto={`${d.empresa.nombre} lo va a revisar. Lo que debes baja cuando lo confirmen, y aquí te decimos si hubo algún problema.`} />;
}
export function Recibido() {
  const { d } = useApp();
  return <Aviso titulo="Recibimos tu pago" texto={`${d.empresa.nombre} lo está registrando. En un momento verás tu recibo.`} />;
}

export function Recibo() {
  const { codigo = "" } = useParams();
  const [q] = useSearchParams();
  const { d, base, $ } = useApp();
  const g = d.pagos.find((x) => x.codigo === codigo), listo = q.has("listo");
  if (!g) return <Recibido />;
  const compartir = async () => {
    const url = `${location.origin}/r/${g.codigo}`, title = `Pago de ${$(g.monto)} a ${d.empresa.nombre}`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); toast.success("Enlace copiado"); }
    } catch (e) { if ((e as Error).name !== "AbortError") toast.error("No se pudo compartir"); }
  };
  return (
    <Hoja className="bg-[#15803D]">
      <div className="flex justify-end px-4 pt-[calc(0.75rem+env(safe-area-inset-top))]"><Link to={listo ? base : `${base}/prestamos`} replace className="flex h-12 items-center px-3 text-base font-bold text-white">Cerrar</Link></div>
      <div className="px-6 pb-6 text-white"><span className="flex h-[60px] w-[60px] items-center justify-center rounded-[20px] bg-white text-[#15803D]"><Check className="h-9 w-9" strokeWidth={2.5} /></span>
        <h1 className="mt-4 text-[38px] font-bold leading-[1.05] tracking-[-0.03em]">{listo ? "Quedó tu pago" : "Pagaste"} {listo && "de "}{$(g.monto)}</h1></div>
      <section className="mx-4 space-y-2.5 rounded-[28px] bg-white px-5 pb-3.5 pt-5">
        {listo && g.partes.map((x) => <div key={x.prestamo} className="space-y-2.5 pb-1.5"><p className="text-[15px] font-bold">Préstamo de {$(x.prestado)}{x.cuotas > 0 && `, ${x.pagadas} de ${x.cuotas}`}</p>{x.cuotas > 0 && <Barras total={x.cuotas} listos={x.pagadas} alto="h-8" />}</div>)}
        <dl>
          {!listo && g.partes.map((x) => <Dato key={x.prestamo} k={`Préstamo de ${$(x.prestado)}`} v={$(x.monto)} />)}
          <Dato k="Fecha" v={fmtDate(listo ? g.creado : g.fecha, listo ? "d 'de' MMMM, h:mm aaa" : "d 'de' MMMM 'de' yyyy")} />
          <Dato k="Forma de pago" v={g.metodo} />
          {listo && <Dato k="Te falta en total" v={$(d.prestamos.reduce((s, p) => s + p.saldo, 0))} />}
          <Dato k="Recibo" v={g.codigo.match(/.{1,4}/g)?.join("-")} />
        </dl>
        <p className="flex items-center gap-2 pb-1 text-sm font-semibold text-[#15803D]"><ShieldCheck className="h-5 w-5" />Registrado en {d.empresa.nombre}</p>
      </section>
      <div className="mt-auto flex gap-2.5 px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom))] pt-6">
        <button type="button" onClick={() => void compartir()} className={cn(claseBoton, "bg-white")}><Share className="h-5 w-5" />Compartir</button>
        <Link to={`${base}/nivel`} className={cn(claseBoton, "bg-[#161619] text-white")}>Ver mi nivel</Link>
      </div>
    </Hoja>
  );
}
