import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Banknote, Camera, Check, Clock, Copy, CreditCard, ExternalLink, Landmark } from "lucide-react";
import { toast } from "sonner";
import { cuando, deInteres, franja, loQueToca, pagables, primerNombre, repartoDe, tocan, totalDe, unidad, type Modo } from "@/lib/appCliente";
import { llamarFuncion } from "@/lib/funciones";
import { aBase64, comprimirImagen } from "@/lib/imagen";
import { cn } from "@/lib/utils";
import { Arriba, Boton, Cabeza, Cifra, claseBoton, enlaceOficina, GRIS, Hoja, useApp } from "./piezas";

type Forma = "tarjeta" | "transferencia" | "efectivo";
interface Pendiente { id: string; link: string; t: number }

/** El cobro con tarjeta abierto sobrevive a cerrar la app mientras se paga en la otra ventana. */
const llave = (slug: string) => `cli_cobro_${slug}`;
const leer = (slug: string): Pendiente | null => {
  try { const p = JSON.parse(localStorage.getItem(llave(slug)) || "null") as Pendiente | null; return p && Date.now() - p.t < 86_400_000 ? p : null; } catch { return null; }
};
const guardar = (slug: string, p: Pendiente | null) => { try { if (p) localStorage.setItem(llave(slug), JSON.stringify(p)); else localStorage.removeItem(llave(slug)); } catch { /* sin espacio */ } };

function Esperando({ p, cerrar }: { p: Pendiente; cerrar: () => void }) {
  const { token, base, d, actualizar } = useApp();
  const navigate = useNavigate();
  const [revisando, setRevisando] = useState(false);
  const ocupado = useRef(false);
  const revisar = async (aMano = false) => {
    if (ocupado.current) return;
    ocupado.current = true;
    if (aMano) setRevisando(true);
    try {
      const r = await llamarFuncion<{ estado: string; codigo: string | null }>("app-cliente", { action: "revisar", token, id: p.id });
      if (r.estado === "pagado") {
        await actualizar();
        cerrar();
        navigate(r.codigo ? `${base}/recibo/${r.codigo}?listo=1` : `${base}/recibido`, { replace: true });
      } else if (r.estado === "cancelado" || r.estado === "error") {
        cerrar();
        toast.error("Este pago ya no está disponible. Empieza otra vez.");
      } else if (aMano) toast("Todavía no aparece tu pago. Si ya pagaste, espera unos segundos.");
    } catch (e) { if (aMano) toast.error((e as Error).message); } finally { ocupado.current = false; setRevisando(false); }
  };
  useEffect(() => {
    // Seguido solo los primeros minutos; después, al volver a la pantalla.
    const hasta = Date.now() + 8 * 60_000;
    const t = setInterval(() => { if (document.visibilityState === "visible" && Date.now() < hasta) void revisar(); }, 5000);
    const volver = () => { if (document.visibilityState === "visible") void revisar(); };
    document.addEventListener("visibilitychange", volver);
    void revisar();
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", volver); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id]);
  return (
    <Hoja>
      <Cabeza><Arriba titulo="Pago con tarjeta" /><div className="px-[22px] pb-1"><Clock className="h-10 w-10 text-[#FFC53D]" /><p className="mt-3 text-[34px] font-bold leading-[1.08] tracking-[-0.03em]">Termina tu pago en la página que se abrió</p></div></Cabeza>
      <div className="space-y-2.5 px-4 pt-[18px]">
        <p className={cn("mx-1 pb-2 text-[15px] leading-relaxed", GRIS)}>En cuanto pagues, esta pantalla cambia sola y te llega el recibo de {d.empresa.nombre}.</p>
        <a href={p.link} target="_blank" rel="noreferrer" className={cn(claseBoton, "bg-[var(--c)] text-white")}>Abrir la página de pago<ExternalLink className="h-5 w-5" /></a>
        <Boton className="bg-white text-[#161619]" cargando={revisando} onClick={() => void revisar(true)}>Ya pagué</Boton>
        <button type="button" onClick={cerrar} className={cn("h-12 w-full text-[15px] font-semibold", GRIS)}>Pagar de otra forma</button>
      </div>
    </Hoja>
  );
}

export function Pagar() {
  const { d, base, $, token, actualizar } = useApp();
  const [q] = useSearchParams();
  const navigate = useNavigate();
  const lista = pagables(d), toca = loQueToca(d), uno = q.get("p");
  const [no, setNo] = useState<Set<string>>(() => new Set(lista.filter((p) => (uno ? p.id !== uno : !toca?.prestamos.includes(p.id))).map((p) => p.id)));
  const [modo, setModo] = useState<Modo>(() => (q.get("otra") || !totalDe(repartoDe(lista.filter((p) => !no.has(p.id)), d.hoy, "toca")) ? "otro" : "toca"));
  const [otro, setOtro] = useState("");
  const formas: Forma[] = [...(d.tarjeta ? ["tarjeta" as const] : []), ...(d.transferencia ? ["transferencia" as const] : []), "efectivo"];
  const [forma, setForma] = useState<Forma>(() => { const f = q.get("forma") as Forma; return formas.includes(f) ? f : formas[0]; });
  const [ocupado, setOcupado] = useState(false);
  const [cobro, setCobro] = useState<Pendiente | null>(() => leer(d.empresa.slug));
  const archivo = useRef<HTMLInputElement>(null);

  if (cobro) return <Esperando p={cobro} cerrar={() => { guardar(d.empresa.slug, null); setCobro(null); }} />;
  if (!lista.length) return <Hoja><Cabeza><Arriba titulo="Pagar" /><p className="px-[22px] text-[34px] font-bold leading-tight tracking-tight">No tienes nada por pagar aquí</p></Cabeza></Hoja>;

  const elegidos = lista.filter((p) => !no.has(p.id));
  const total = (m: Modo) => totalDe(repartoDe(elegidos, d.hoy, m));
  const reparto = repartoDe(elegidos, d.hoy, modo, Number(otro) || 0), monto = totalDe(reparto);
  const tope = total("todo"), atrasado = elegidos.some((p) => tocan(p, d.hoy)[0]?.fecha < d.hoy), frec = new Set(elegidos.map((p) => p.frecuencia));
  const u = frec.size === 1 ? [...frec][0] : "";
  const opciones = ([
    ["toca", total("toca"), atrasado ? "Atrasado" : u === "diario" ? "Hoy" : u ? `1 ${unidad(u, 1)}` : "1 pago"],
    ["mas", total("mas"), atrasado ? "Y el que sigue" : u ? `2 ${unidad(u, 2)}` : "2 pagos"],
    ["todo", tope, "Todo"],
  ] as [Modo, number, string][]).filter(([, m], i, a) => m > (i ? a[i - 1][1] : 0));
  const conInteres = elegidos.some(deInteres);
  const pasa = modo === "otro" && Number(otro) > tope + 0.009;
  const v = d.visita, oficina = enlaceOficina(d);

  const correr = async (f: () => Promise<void>) => {
    setOcupado(true);
    try { await f(); } catch (e) { toast.error((e as Error).message); void actualizar(); } finally { setOcupado(false); }
  };
  const tarjeta = () => {
    // La ventana se abre con el toque; después el navegador la bloquearía.
    const w = window.open("", "_blank");
    void correr(async () => {
      try {
        const r = await llamarFuncion<{ id: string; link: string }>("app-cliente", { action: "pagar", token, reparto });
        const p = { ...r, t: Date.now() };
        guardar(d.empresa.slug, p);
        setCobro(p);
        if (w) { w.opener = null; w.location.href = r.link; }
      } catch (e) { w?.close(); throw e; }
    });
  };
  const comprobante = (f?: File) => f && void correr(async () => {
    const foto = await comprimirImagen(f).catch(() => { throw new Error("No se pudo leer la foto. Intenta con otra."); });
    await llamarFuncion("app-cliente", { action: "transferir", token, reparto, foto: await aBase64(foto) });
    await actualizar();
    navigate(`${base}/enviado`, { replace: true });
  });
  const copiar = () => navigator.clipboard.writeText(d.transferencia!.cuenta).then(() => toast.success("Copiada"), () => toast.error("No se pudo copiar"));

  return (
    <Hoja>
      <Cabeza><Arriba titulo="Pagar" />
        <div className="space-y-[18px] px-[18px]">
          {modo === "otro" ? (
            <label className="flex items-baseline text-[60px] font-bold leading-none tracking-[-0.045em]">{d.empresa.simbolo}
              <input autoFocus inputMode="decimal" aria-label="Cuánto quieres pagar" placeholder="0" value={otro} onChange={(e) => setOtro(e.target.value.replace(/[^\d.]/g, "").replace(/^(\d{0,7}(?:\.\d{0,2})?).*$/, "$1"))} className="w-0 min-w-0 flex-1 bg-transparent outline-none placeholder:text-[#5F6169]" /></label>
          ) : <Cifra>{$(monto)}</Cifra>}
          <div className="flex gap-2">
            {opciones.map(([m, n, t]) => (
              <button key={m} type="button" aria-pressed={modo === m} onClick={() => setModo(m)} className={cn("flex min-h-[60px] flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1", modo === m ? "bg-white text-[#161619]" : "bg-[#26262B]")}><span className="text-base font-bold tabular-nums">{$(n)}</span><span className="text-[13px]">{t}</span></button>
            ))}
          </div>
          <button type="button" aria-pressed={modo === "otro"} onClick={() => setModo(modo === "otro" ? opciones[0][0] : "otro")} className="-my-2 h-11 text-[15px] font-semibold underline underline-offset-4">{modo === "otro" ? "Elegir una de estas" : "Otra cantidad"}</button>
          {conInteres && !pasa && <p className="text-[15px] leading-snug text-[#B4B5BD]">{opciones[0]?.[0] === "toca" ? "Primero se cubre el interés; lo demás baja tu capital." : "Ya pagaste el interés de este periodo. Lo que des baja tu capital."}</p>}
          {pasa && <p role="alert" className="text-[15px] font-semibold text-[#FFC53D]">Solo debes {$(tope)}</p>}
        </div>
      </Cabeza>
      <div className="flex flex-col gap-2.5 px-4 pt-[18px]">
        {lista.length > 1 && (
          <>
            <h2 className="mx-1 text-lg font-bold">¿A cuál préstamo?</h2>
            <div className="mb-2 rounded-3xl bg-white px-[18px] py-1">
              {lista.map((p) => {
                const on = !no.has(p.id), va = reparto.find((x) => x.prestamo === p.id)?.monto ?? 0, queda = Math.round((p.saldo - va) * 100) / 100;
                return (
                  <button key={p.id} type="button" role="checkbox" aria-checked={on} onClick={() => setNo((s) => { const n = new Set(s); if (on) n.add(p.id); else n.delete(p.id); return n; })} className="flex min-h-[70px] w-full items-center gap-3.5 text-left">
                    <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px]", on ? "bg-[var(--c)] text-white" : "bg-[#C9C9D0]")}>{on && <Check className="h-[18px] w-[18px]" />}</span>
                    <span className="flex-1"><span className="block text-base font-semibold">Préstamo de {$(p.monto)}{p.nombre && ` · ${primerNombre(p.nombre)}`}</span><span className={cn("block text-sm", GRIS)}>{!on ? "No pagar ahora" : queda <= 0 ? "Lo terminas de pagar" : `Te quedarían ${$(queda)}`}</span></span>
                    {on && <span className="text-lg font-bold tabular-nums">{$(va)}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <h2 className="mx-1 text-lg font-bold">¿Cómo pagas?</h2>
        <div className="flex gap-2">
          {([["tarjeta", "Tarjeta", CreditCard], ["transferencia", "Transferencia", Landmark], ["efectivo", "Efectivo", Banknote]] as const).filter(([k]) => formas.includes(k)).map(([k, t, Icono]) => (
            <button key={k} type="button" aria-pressed={forma === k} onClick={() => setForma(k)} className={cn("flex h-24 flex-1 flex-col items-center justify-center gap-2.5 rounded-[20px] border-[3px] bg-white text-sm font-bold", forma === k ? "border-[var(--c)]" : "border-white")}><Icono className="h-[26px] w-[26px]" />{t}</button>
          ))}
        </div>
        {forma === "tarjeta" && <p className={cn("mx-1 mt-1 text-[15px] leading-relaxed", GRIS)}>{monto > 0 && monto < 10 ? "El pago mínimo con tarjeta es de $10." : "Se registra al momento y te llega tu recibo."}</p>}
        {forma === "transferencia" && d.transferencia && (
          <section className="rounded-3xl bg-white p-[18px]">
            <p className={cn("text-sm", GRIS)}>{d.transferencia.banco} · {d.transferencia.titular}</p>
            <div className="mt-1 flex items-center justify-between gap-2"><p className="text-[18px] font-bold tabular-nums tracking-tight">{d.transferencia.cuenta.replace(d.transferencia.cuenta.length === 18 ? /^(\d{3})(\d{3})(\d{11})(\d)$/ : /(\d{4})(?=\d)/g, d.transferencia.cuenta.length === 18 ? "$1 $2 $3 $4" : "$1 ")}</p>
              <button type="button" onClick={() => void copiar()} aria-label="Copiar la cuenta" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F4F4F6]"><Copy className="h-5 w-5" /></button></div>
            <p className={cn("mt-2 text-sm leading-snug", GRIS)}>Transfiere {monto > 0 ? $(monto) : "la cantidad"} y sube la foto del comprobante. Lo que debes baja cuando la confirmen.</p>
          </section>
        )}
        {forma === "efectivo" && <p className={cn("mx-1 mt-1 text-[15px] leading-relaxed", GRIS)}>{v ? `${primerNombre(v.cobrador)} pasa ${cuando(v.fecha, d.hoy)}${v.hora != null ? ` de ${franja(v.hora)}` : ""}. Pídele la clave del día antes de pagarle.` : `Paga en la oficina de ${d.empresa.nombre}.`}</p>}
      </div>
      <div className="mt-auto px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6">
        <input ref={archivo} type="file" accept="image/*" className="hidden" aria-label="Foto del comprobante" onChange={(e) => { comprobante(e.target.files?.[0]); e.target.value = ""; }} />
        {forma === "efectivo" ? (
          v ? <Link to={`${base}/visita`} className={cn(claseBoton, "bg-[var(--c)] text-white")}>Ver la visita y la clave</Link>
            : oficina && <a href={oficina} className={cn(claseBoton, "bg-[var(--c)] text-white")}>Hablar con la oficina</a>
        ) : !elegidos.length ? <Boton disabled>Elige un préstamo</Boton>
          : forma === "tarjeta" ? <Boton cargando={ocupado} disabled={monto < 10 || pasa} onClick={tarjeta}>Pagar {$(monto)}</Boton>
            : <Boton cargando={ocupado} disabled={monto <= 0 || pasa} onClick={() => archivo.current?.click()}>{!ocupado && <Camera className="h-5 w-5" />}Subir comprobante de {$(monto)}</Boton>}
      </div>
    </Hoja>
  );
}
