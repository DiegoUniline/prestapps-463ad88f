import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, ChevronRight, Clock, LogOut, Smartphone, X, XCircle } from "lucide-react";
import { capitalDe, cuando, deInteres, franja, loQueToca, mayuscula, porPagar, primerNombre, tira, unidad, type PrestamoCli } from "@/lib/appCliente";
import { esIos, instalar, usePwa } from "@/lib/pwa";
import { cn, fmtDate } from "@/lib/utils";
import { PedirAvisos, TarjetaPromo } from "./Avisos";
import { Barras, Cabeza, Cifra, claseBoton, COLOR_OSCURO, enlaceOficina, GRIS, Hoja, Menu, useApp } from "./piezas";

export function TarjetaPrestamo({ p }: { p: PrestamoCli }) {
  const { d, base, $ } = useApp();
  if (deInteres(p)) {
    const capital = capitalDe(p), sigue = porPagar(p)[0], pc = Math.round((1 - capital / p.monto) * 100);
    return (
      <Link to={`${base}/prestamos?p=${p.id}`} className="block space-y-3 rounded-3xl bg-white p-[18px]">
        <span className="block"><span className={cn("block text-sm", GRIS)}>Préstamo de {$(p.monto)}{p.nombre && ` · ${primerNombre(p.nombre)}`}</span><span className="mt-0.5 block text-[23px] font-bold tracking-tight">Debes {$(capital)} de capital</span></span>
        <span aria-hidden className="block h-3 overflow-hidden rounded-full bg-[#E9E9ED]"><span className="block h-full rounded-full bg-[#15803D]" style={{ width: `${pc}%` }} /></span>
        <span className={cn("block text-sm", GRIS)}>{p.oficina ? "Este préstamo se paga en la oficina" : sigue && `Interés de ${$(sigue.debe)}, ${sigue.fecha < d.hoy ? "venció" : "vence"} ${cuando(sigue.fecha, d.hoy)}. Lo que pagues de más baja tu capital.`}</span>
      </Link>
    );
  }
  const faltan = porPagar(p), listos = p.cuotas.length - faltan.length, ultima = p.cuotas.at(-1);
  return (
    <Link to={`${base}/prestamos?p=${p.id}`} className="block space-y-3 rounded-3xl bg-white p-[18px]">
      <span className="flex items-start justify-between gap-3">
        <span><span className={cn("block text-sm", GRIS)}>Préstamo de {$(p.monto)}{p.nombre && ` · ${primerNombre(p.nombre)}`}</span><span className="mt-0.5 block text-[23px] font-bold tracking-tight">Te faltan {$(p.saldo)}</span></span>
        <span className="shrink-0 text-[15px] font-bold">{listos} de {p.cuotas.length}</span>
      </span>
      <Barras total={p.cuotas.length} listos={listos} siguiente />
      <span className={cn("block text-sm", GRIS)}>{p.oficina ? "Este préstamo se paga en la oficina" : faltan[0] && ultima && `${$(faltan[0].monto)} por ${unidad(p.frecuencia, 1)}, terminas ${ultima.fecha < d.hoy ? "en cuanto te pongas al corriente" : `el ${fmtDate(ultima.fecha, "d 'de' MMMM")}`}`}</span>
    </Link>
  );
}

const DESPUES = "cli_instalar_despues";
function Instalar() {
  const { d } = useApp();
  const { evento, instalada } = usePwa();
  const [oculta, setOculta] = useState(() => { try { return Date.now() - Number(localStorage.getItem(DESPUES) || 0) < 30 * 86_400_000; } catch { return true; } });
  if (instalada || oculta || (!evento && !esIos)) return null;
  const cerrar = () => { setOculta(true); try { localStorage.setItem(DESPUES, String(Date.now())); } catch { /* sin espacio */ } };
  return (
    <section className="flex items-center gap-3 rounded-3xl bg-white p-4">
      <Smartphone className="h-6 w-6 shrink-0" />
      <p className="min-w-0 flex-1 text-sm leading-snug"><b className="block text-[15px]">Ten {d.empresa.nombre} a la mano</b>{evento ? "Ponla en tu pantalla de inicio" : <>Toca Compartir y luego <b>Agregar a inicio</b>. Así te avisa antes de cada pago</>}</p>
      {evento && <button type="button" onClick={() => void instalar()} className="h-11 rounded-xl bg-[#161619] px-4 text-sm font-bold text-white">Agregar</button>}
      <button type="button" onClick={cerrar} aria-label="Ahora no" className="-mr-1 flex h-11 w-8 items-center justify-center"><X className={cn("h-5 w-5", GRIS)} /></button>
    </section>
  );
}

export function Inicio() {
  const { d, b, base, $, salir } = useApp();
  const nuevos = b?.avisos.filter((a) => !a.leido).length ?? 0, promo = b?.avisos.find((a) => a.promo && !a.promo.cerrada);
  const toca = loQueToca(d), v = d.visita, r = d.renovar, oficina = enlaceOficina(d);
  const promesa = toca && d.prestamos.filter((p) => toca.prestamos.includes(p.id)).map((p) => p.promesa).filter(Boolean).sort()[0];
  const conPago = new Set(d.prestamos.filter((p) => !p.oficina).flatMap((p) => porPagar(p).map((c) => c.fecha)));
  const marcado = toca && (toca.atrasado ? d.hoy : toca.fecha);
  return (
    <Hoja>
      <Cabeza className="px-[18px]">
        <header className="flex h-20 items-center gap-3">
          <span aria-hidden className={cn("flex h-[46px] w-[46px] items-center justify-center rounded-2xl text-lg font-bold", COLOR_OSCURO)}>{d.nombre.charAt(0)}</span>
          <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-bold">Hola, {d.nombre}</h1><p className="truncate text-sm text-[#B4B5BD]">{d.empresa.nombre}</p></div>
          <Link to={`${base}/avisos`} aria-label={nuevos ? `Avisos: ${nuevos} sin leer` : "Avisos"} className="relative flex h-[46px] w-[46px] items-center justify-center rounded-2xl bg-[#26262B]"><Bell className="h-5 w-5" />
            {nuevos > 0 && <span className={cn("absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold ring-2 ring-[#161619]", COLOR_OSCURO)}>{nuevos > 9 ? "9+" : nuevos}</span>}</Link>
          <button type="button" aria-label="Cerrar sesión" onClick={() => confirm("¿Cerrar tu sesión en este teléfono?") && salir()} className="flex h-[46px] w-[46px] items-center justify-center rounded-2xl bg-[#26262B]"><LogOut className="h-5 w-5" /></button>
        </header>
        {toca ? (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <p className={cn("text-base", toca.atrasado ? "font-semibold text-[#FFC53D]" : "text-[#B4B5BD]")}>{toca.atrasado ? `Tienes un pago atrasado desde ${cuando(toca.fecha, d.hoy)}` : cuando(toca.fecha, d.hoy).startsWith("el ") && toca.fecha !== d.hoy ? `Te toca ${cuando(toca.fecha, d.hoy)}` : `${mayuscula(cuando(toca.fecha, d.hoy))} te toca`}</p>
              <Cifra>{$(toca.monto)}</Cifra>
              {promesa && <p className="pt-1 text-[15px] text-[#B4B5BD]">Quedaste de pagar {cuando(promesa, d.hoy)}</p>}
            </div>
            <div aria-hidden className="flex gap-[5px]">
              {tira(d.hoy, toca.fecha).map((f) => {
                const on = f === marcado;
                return (
                  <span key={f} className={cn("flex flex-1 flex-col items-center gap-1.5 rounded-[13px] py-2", on ? COLOR_OSCURO : "bg-[#26262B]")}>
                    <span className={cn("text-xs", !on && "text-[#B4B5BD]")}>{fmtDate(f, "EEEEE").toUpperCase()}</span><span className="text-base font-bold tabular-nums">{Number(f.slice(8))}</span>
                    <span className={cn("h-1.5 w-1.5 rounded-full", conPago.has(f) && (on ? "bg-white" : "bg-[#4ADE80]"))} />
                  </span>
                );
              })}
            </div>
            <div className="flex gap-2.5">
              <Link to={`${base}/pagar`} className={cn(claseBoton, COLOR_OSCURO)}>Pagar ahora</Link>
              {d.transferencia && <Link to={`${base}/pagar?forma=transferencia`} className={cn(claseBoton, "bg-[#26262B]")}>Ya transferí</Link>}
            </div>
          </div>
        ) : d.prestamos.length ? (
          <div className="space-y-4"><p className="text-[30px] font-bold leading-tight tracking-tight">Tu préstamo se atiende en la oficina</p>
            {oficina && <a href={oficina} className={cn(claseBoton, COLOR_OSCURO)}>Hablar con la oficina</a>}</div>
        ) : <p className="pb-2 text-[38px] font-bold leading-[1.05] tracking-[-0.03em]">No debes nada</p>}
      </Cabeza>
      <div className="flex flex-col gap-3 px-4 pt-4">
        <PedirAvisos />
        {d.revision.map((t) => (
          <div key={t.id} className="flex items-start gap-3 rounded-3xl bg-white p-[18px]">
            {t.estado === "pendiente" ? <Clock className="mt-0.5 h-6 w-6 shrink-0 text-[#B45309]" /> : <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#B91C1C]" />}
            <p className="text-sm leading-snug"><b className="block text-[15px]">{t.estado === "pendiente" ? `Están revisando tu transferencia de ${$(t.monto)}` : `No se aceptó tu transferencia de ${$(t.monto)}`}</b>
              <span className={GRIS}>{t.estado === "pendiente" ? "Cuando la confirmen baja lo que debes" : t.motivo}</span></p>
          </div>
        ))}
        {v && (
          <Link to={`${base}/visita`} className="flex items-center gap-3.5 rounded-3xl bg-white px-[18px] py-4">
            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FFC53D] text-lg font-bold">{primerNombre(v.cobrador).charAt(0)}</span>
            <span className="min-w-0 flex-1"><span className="block text-base font-bold">{primerNombre(v.cobrador)} pasa {cuando(v.fecha, d.hoy)}</span><span className={cn("block text-sm", GRIS)}>{v.hora != null ? `De ${franja(v.hora)}. ¿Otra hora?` : "Elige a qué hora te queda bien"}</span></span>
            <ChevronRight className={cn("h-5 w-5", GRIS)} />
          </Link>
        )}
        {promo && <TarjetaPromo a={promo} />}
        {d.prestamos.length > 0 && <h2 className="mx-1 mt-2 text-lg font-bold">Tus préstamos</h2>}
        {d.prestamos.map((p) => <TarjetaPrestamo key={p.id} p={p} />)}
        {d.solicitud ? (
          <section className="rounded-[28px] bg-white p-[22px]"><p className="text-lg font-bold">Pediste {$(d.solicitud.monto)}</p><p className={cn("mt-1 text-[15px]", GRIS)}>{d.empresa.nombre} lo está revisando y te avisa.</p></section>
        ) : r && (
          <section className="space-y-4 rounded-[28px] bg-[var(--c)] p-[22px] text-white">
            <div><p className="text-base font-semibold">{r.debe > 0 ? "Ya puedes renovar" : "Ya puedes pedir otra vez"}</p><p className="mt-1 text-[38px] font-bold leading-tight tracking-[-0.03em]">Hasta {$(r.tope)}</p></div>
            <Link to={`${base}/renovar`} className={cn(claseBoton, "bg-white text-[#161619]")}>Ver cuánto recibo</Link>
          </section>
        )}
        <Instalar />
      </div>
      <Menu en="inicio" />
    </Hoja>
  );
}
