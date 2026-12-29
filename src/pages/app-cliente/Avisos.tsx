import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { Banknote, Bell, BellRing, CalendarClock, ChevronRight, MapPin, Megaphone, RefreshCw, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { SesionVencida } from "@/lib/appCliente";
import { activarCliente, apagarCliente, cliBandeja, equipo, fotoPromo, type AvisoCli, type Bandeja } from "@/lib/avisosCliente";
import { cn, fmtDate } from "@/lib/utils";
import { Arriba, Boton, claseBoton, enlaceOficina, GRIS, Hoja, useApp } from "./piezas";

/** Acciones sobre los avisos; deja la bandeja con lo que responde la base. */
function useAcciones() {
  const { token, slug, ponerB, vencida } = useApp();
  const [ocupado, setOcupado] = useState(false);
  const correr = async (f: () => Promise<Bandeja | null>) => {
    setOcupado(true);
    try { const b = await f(); if (b) ponerB(b); return b; } catch (e) {
      if (e instanceof SesionVencida) vencida(); else toast.error((e as Error).message);
      return null;
    } finally { setOcupado(false); }
  };
  return {
    ocupado,
    activar: async () => { const b = await correr(() => activarCliente(slug, token)); if (!b && equipo() === "bloqueado") toast("Los avisos están bloqueados. Permítelos en los ajustes de tu teléfono."); return b; },
    apagar: () => correr(() => apagarCliente(slug, token)),
    promos: (si: boolean) => correr(() => cliBandeja(token, "promos", { si })),
    /** De fondo: si falla, no estorba. */
    marcar: (accion: string, datos?: Record<string, unknown>) => void cliBandeja(token, accion, datos).then(ponerB, () => {}),
  };
}

const LUEGO = "cli_avisos_despues";
/** En el inicio: primero pregunta por los avisos de pago y luego, aparte, por las promociones. */
export function PedirAvisos() {
  const { b } = useApp();
  const { ocupado, activar, promos } = useAcciones();
  const [oculta, setOculta] = useState(() => { try { return Date.now() - Number(localStorage.getItem(LUEGO) || 0) < 15 * 86_400_000; } catch { return true; } });
  if (!b || equipo() !== "listo") return null;
  if (b.push) {
    if (b.push.promos !== null) return null;
    return (
      <section className="space-y-3.5 rounded-3xl bg-white p-[18px]">
        <p className="flex gap-3"><Megaphone className="mt-0.5 h-6 w-6 shrink-0" /><span className="text-[17px] font-bold leading-snug">¿Te avisamos también de promociones?<span className={cn("mt-0.5 block text-sm font-normal", GRIS)}>Las puedes apagar cuando quieras</span></span></p>
        <div className="flex gap-2.5"><Boton className="min-h-[52px] bg-[#E9E9ED] text-[#161619]" disabled={ocupado} onClick={() => void promos(false)}>No, gracias</Boton><Boton className="min-h-[52px]" disabled={ocupado} onClick={() => void promos(true)}>Sí</Boton></div>
      </section>
    );
  }
  if (oculta) return null;
  return (
    <section className="flex items-center gap-3 rounded-3xl bg-white p-4">
      <BellRing className="h-6 w-6 shrink-0" />
      <p className="min-w-0 flex-1 text-[15px] font-bold leading-snug">Que te avise antes de cada pago</p>
      <button type="button" disabled={ocupado} onClick={() => void activar()} className="h-11 rounded-xl bg-[#161619] px-4 text-sm font-bold text-white disabled:opacity-60">Activar</button>
      <button type="button" aria-label="Ahora no" onClick={() => { setOculta(true); try { localStorage.setItem(LUEGO, String(Date.now())); } catch { /* sin espacio */ } }} className="-mr-1 flex h-11 w-8 items-center justify-center"><X className={cn("h-5 w-5", GRIS)} /></button>
    </section>
  );
}

export function TarjetaPromo({ a }: { a: AvisoCli }) {
  const { base } = useApp();
  const { marcar } = useAcciones();
  return (
    <section className="relative overflow-hidden rounded-[28px] bg-white">
      <Link to={`${base}/promo/${a.promo!.id}`} className="block">
        {a.promo!.foto && <img src={fotoPromo(a.promo!.foto)} alt="" className="aspect-[2/1] w-full bg-[#E9E9ED] object-cover" />}
        <span className={cn("block p-[18px]", !a.promo!.foto && "pr-14")}><span className="block text-xl font-bold leading-tight tracking-tight">{a.titulo}</span><span className={cn("mt-1 line-clamp-2 text-[15px]", GRIS)}>{a.mensaje}</span></span>
      </Link>
      <button type="button" aria-label="Quitar promoción" onClick={() => marcar("cerrar", { id: a.promo!.id })} className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#161619]/75 text-white"><X className="h-4 w-4" /></span></button>
    </section>
  );
}

const ICONO: Record<string, typeof Bell> = { toca: CalendarClock, pago: Banknote, visita: MapPin, renovar: RefreshCw, solicitud: RefreshCw, transferencia: XCircle, promo: Megaphone };

function Interruptor({ t, d, v, poner, ocupado }: { t: string; d: string; v: boolean; poner: (v: boolean) => void; ocupado: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={v} disabled={ocupado} onClick={() => poner(!v)} className="flex min-h-[68px] w-full items-center gap-4 px-[18px] py-3 text-left disabled:opacity-60">
      <span className="min-w-0 flex-1"><span className="block text-base font-bold">{t}</span><span className={cn("block text-sm", GRIS)}>{d}</span></span>
      <span aria-hidden className={cn("flex h-8 w-[52px] shrink-0 items-center rounded-full p-1 transition-colors", v ? "bg-[#15803D]" : "bg-[#8E9099]")}><span className={cn("h-6 w-6 rounded-full bg-white transition-transform motion-reduce:transition-none", v && "translate-x-5")} /></span>
    </button>
  );
}

export function Avisos() {
  const { b, base, d } = useApp();
  const { ocupado, activar, apagar, promos, marcar } = useAcciones();
  const [estado] = useState(equipo);
  const [nuevos] = useState(() => new Set(b?.avisos.filter((a) => !a.leido).map((a) => a.id)));
  const hay = !!b?.avisos.some((a) => !a.leido);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (hay) marcar("leer"); }, [hay]);
  return (
    <Hoja>
      <Arriba titulo="Avisos" />
      <div className="flex flex-col gap-3 px-4 pb-8">
        {b && (
          <section className="divide-y divide-[#E9E9ED] overflow-hidden rounded-3xl bg-white">
            {estado === "listo" ? (
              <>
                <Interruptor t="Avisos de tus pagos" d="Cuándo te toca, tus recibos y tus visitas" v={!!b.push} ocupado={ocupado} poner={(v) => void (v ? activar() : apagar())} />
                {b.push && <Interruptor t="Promociones" d={`Lo nuevo de ${d.empresa.nombre}`} v={!!b.push.promos} ocupado={ocupado} poner={(v) => void promos(v)} />}
              </>
            ) : (
              <p className="p-[18px] text-[15px] leading-snug"><b className="block text-base">{estado === "instalar" ? "Recibe avisos en tu iPhone" : estado === "bloqueado" ? "Tu teléfono tiene los avisos bloqueados" : "Este navegador no recibe avisos"}</b>
                <span className={GRIS}>{estado === "instalar" ? "Toca Compartir, luego Agregar a inicio, y abre la app desde ahí." : estado === "bloqueado" ? "Permítelos en los ajustes de tu teléfono." : "Abre la app en Chrome para recibirlos. Aquí los puedes leer."}</span></p>
            )}
          </section>
        )}
        {b?.avisos.length === 0 && <div className="px-6 py-14 text-center"><Bell className={cn("mx-auto h-9 w-9", GRIS)} /><p className="mt-3 text-lg font-bold">Aún no tienes avisos</p></div>}
        {!!b?.avisos.length && (
          <ul className="divide-y divide-[#E9E9ED] overflow-hidden rounded-3xl bg-white">
            {b.avisos.map((a) => {
              const Icono = ICONO[a.tipo] ?? Bell;
              return (
                <li key={a.id}>
                  <Link to={a.link ? `${base}/${a.link}` : base} className="flex items-start gap-3.5 px-[18px] py-4">
                    <span aria-hidden className={cn("mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", nuevos.has(a.id) ? "bg-[var(--c)] text-white" : "bg-[#F1F1F4]")}><Icono className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1"><span className="block text-base font-bold leading-snug">{a.titulo}</span><span className={cn("mt-0.5 block text-sm leading-snug", GRIS)}>{a.mensaje}</span><span className={cn("mt-1 block text-[13px]", GRIS)}>{nuevos.has(a.id) && <b className="text-[#161619]">Nuevo · </b>}{fmtDate(a.fecha, "d 'de' MMMM")}</span></span>
                    <ChevronRight className={cn("mt-2.5 h-5 w-5 shrink-0", GRIS)} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Hoja>
  );
}

export function Promo() {
  const { id } = useParams();
  const { b, base, d } = useApp();
  const { marcar } = useAcciones();
  const ir = useNavigate();
  const a = b?.avisos.find((x) => x.promo?.id === id), oficina = enlaceOficina(d, `Hola, me interesa: ${a?.titulo ?? ""}`);
  const encontrada = !!a;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (encontrada) marcar("abrir", { id }); }, [encontrada, id]);
  if (!b) return <Hoja><Arriba titulo="Promoción" /></Hoja>;
  if (!a) return <Navigate to={base} replace />;
  const p = a.promo!, pide = p.boton === "prestamo" && !!d.renovar && !d.solicitud;
  return (
    <Hoja>
      <Arriba titulo={d.empresa.nombre} />
      <div className="flex flex-1 flex-col px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <article className="overflow-hidden rounded-[28px] bg-white">
          {p.foto && <img src={fotoPromo(p.foto)} alt="" className="max-h-[420px] w-full bg-[#E9E9ED] object-cover" />}
          <div className="p-[22px]"><h2 className="text-[30px] font-bold leading-[1.1] tracking-[-0.03em]">{a.titulo}</h2><p className="mt-3 whitespace-pre-line text-[17px] leading-relaxed">{a.mensaje}</p>
            {p.vence && <p className={cn("mt-4 text-[15px]", GRIS)}>Hasta el {fmtDate(p.vence, "d 'de' MMMM")}</p>}</div>
        </article>
        {p.boton !== "ninguno" && (
          <div className="mt-auto pt-5">
            {pide ? <Boton onClick={() => { marcar("tocar", { id }); ir(`${base}/renovar`); }}>Ver cuánto me prestan</Boton>
              : oficina && <a href={oficina} target="_blank" rel="noreferrer" onClick={() => marcar("tocar", { id })} className={cn(claseBoton, "min-h-[60px] bg-[var(--c)] text-white")}>Me interesa</a>}
          </div>
        )}
      </div>
    </Hoja>
  );
}
