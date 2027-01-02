import { nombreCuota } from "@/lib/soloInteres";
import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useUbicacion } from "@/hooks/useUbicacion";
import { useAuthStore } from "@/stores/authStore";
import { capturar } from "@/lib/cola";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { repartir, sumar, type Abonos, type Modo } from "@/lib/reparto";
import { agrupar, enlaceWhatsApp, montoSugerido, type Parada } from "@/lib/ruta";
import type { CobroTicket } from "@/lib/ticket";
import { $$, cn, errorMessage, fmtDateTime } from "@/lib/utils";
import { AvisoJuridico, Ficha, Hoja, SelectorCaja } from "./piezas";
import { useCajaMetodo } from "./useCajaMetodo";
import type { Comprobante } from "./useComprobante";

const MODOS: { id: Modo; texto: string; ayuda: string }[] = [
  { id: "atraso", texto: "Lo atrasado", ayuda: "Primero lo más atrasado; lo que sobra se adelanta." },
  { id: "iguales", texto: "Partes iguales", ayuda: "La misma cantidad a cada crédito." },
  { id: "elegir", texto: "Elegir", ayuda: "Marca los créditos y escribe cuánto a cada uno." },
];
const r2 = (n: number) => Math.round(n * 100) / 100;
const PROPIO = "w-full rounded-xl bg-muted text-sm font-semibold";

/** Un solo pago del cliente repartido entre sus créditos: se guarda todo junto y con un solo comprobante. */
export function HojaCobroVarios({ creditos: todos, cajas, cerrar, masOpciones, comprobante, otros = 0 }: {
  creditos: Parada[]; cajas: { id: string; nombre: string }[]; cerrar: () => void; masOpciones: (p: Parada) => void; comprobante: Comprobante;
  /** Créditos vigentes del cliente que cobra otra persona. */
  otros?: number;
}) {
  const [creditos] = useState(() => todos.filter((c) => c.saldo > 0).sort((a, b) => Number(!!a.juridico) - Number(!!b.juridico) || b.atraso - a.atraso || b.debe - a.debe));
  const enJuridico = creditos.filter((c) => c.juridico), normales = creditos.filter((c) => !c.juridico);
  const user = useAuthStore((s) => s.user);
  const { ubicacion } = useUbicacion();
  const { metodos, metodo, setMetodo, caja, setCaja, recordar } = useCajaMetodo(cajas);
  const hoy = hoyNegocio();
  const { cliente, telefono, clienteId } = creditos[0];
  const total = (k: "debe" | "saldo" | "cuotaMonto") => r2(creditos.reduce((s, c) => s + c[k], 0));
  const debe = total("debe"), saldo = total("saldo");

  const [texto, setTexto] = useState(() => String(montoSugerido({ ...agrupar(normales.length ? normales : creditos)[0], creditos: undefined }, hoy)));
  const [modo, setModo] = useState<Modo>("atraso");
  const [adelanto, setAdelanto] = useState<string>();
  const [propios, setPropios] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [hecho, setHecho] = useState<CobroTicket | null>(null);

  const monto = r2(Number(texto) || 0);
  const auto = modo === "elegir" ? null : repartir(monto, modo, creditos, adelanto ?? creditos.find((c) => c.saldo - c.debe > 0.005)?.id);
  const abonos: Abonos = auto?.abonos ?? Object.fromEntries(creditos.map((c) => [c.id, r2(Number(propios[c.id]) || 0)]));
  const falta = r2(monto - sumar(abonos));
  const activos = creditos.filter((c) => abonos[c.id] > 0);
  const pasado = creditos.find((c) => abonos[c.id] - c.saldo > 0.005);
  const problema = monto - saldo > 0.005 ? `Es más que lo que debe en total, ${$$(saldo)}`
    : pasado ? `${pasado.folio} solo debe ${$$(pasado.saldo)}`
    : falta > 0 ? `Faltan ${$$(falta)} por repartir` : falta < 0 ? `Repartiste ${$$(-falta)} de más` : "";
  const conLugar = creditos.filter((c) => c.saldo - c.debe > 0.005);
  const destino = adelanto ?? conLugar[0]?.id;
  const extra = modo === "atraso" && !problema ? r2(monto - debe) : 0;

  const opciones = [{ texto: "Al día", valor: debe }, { texto: "Una cuota de cada uno", valor: total("cuotaMonto") }, { texto: "Liquidar todo", valor: saldo }]
    .filter((o, i, l) => o.valor > 0 && l.findIndex((x) => x.valor === o.valor) === i);

  const cambiarModo = (m: Modo) => {
    if (m === "elegir") setPropios(Object.fromEntries(activos.map((c) => [c.id, String(abonos[c.id])])));
    setModo(m);
  };
  const marcar = (c: Parada) => setPropios((v) => {
    if (Number(v[c.id])) return { ...v, [c.id]: "" };
    return { ...v, [c.id]: String(Math.min(c.saldo, falta > 0 ? falta : c.debe || c.cuotaMonto)) };
  });

  const confirmar = async () => {
    setGuardando(true);
    try {
      const partes = activos.map((c) => ({ p_prestamo_id: c.id, p_monto: abonos[c.id], p_cobrador_id: c.cobradorId || user?.id || null, p_ruta_id: c.rutaId, folio: c.folio }));
      const { item, estado } = await capturar({
        tipo: "pago", prestamoId: partes[0].p_prestamo_id, cliente,
        args: {
          p_cliente_id: clienteId, p_caja_id: caja, p_cobrador_id: partes[0].p_cobrador_id, p_ruta_id: partes[0].p_ruta_id, p_monto: monto, p_metodo: metodo, p_fecha_pago: hoy,
          p_gps_lat: ubicacion?.lat ?? null, p_gps_lng: ubicacion?.lng ?? null, p_distribution: null, p_descuentos: null,
          ...(partes.length > 1 && { p_partes: partes }),
        },
      });
      recordar();
      const detalle = activos.map((c) => ({ folio: c.folio, cuota: c.cuota, cuotas: c.cuotas, monto: abonos[c.id], saldo: r2(c.saldo - abonos[c.id]) }));
      const ticket: CobroTicket = {
        id: item.id, cliente, telefono, metodo, hora: item.hechaEn, porSubir: estado === "pendiente",
        ...(detalle.length > 1 ? { monto, saldo: r2(detalle.reduce((s, d) => s + d.saldo, 0)), partes: detalle } : detalle[0]),
      };
      comprobante.alCobrar(ticket);
      setHecho(ticket);
    } catch (err) {
      toast.error(errorMessage(err) || "No se pudo registrar el cobro");
    } finally {
      setGuardando(false);
    }
  };

  if (hecho) {
    const filas = hecho.partes ?? [{ folio: hecho.folio, cuota: hecho.cuota, cuotas: hecho.cuotas, monto: hecho.monto, saldo: hecho.saldo }];
    return (
      <Hoja abierta cerrar={cerrar} titulo="Cobro guardado" detalle={hecho.porSubir ? "Está en el teléfono y se subirá al volver la señal" : filas.length > 1 ? `${filas.length} abonos en una sola operación` : cliente}>
        <div className="rounded-2xl border border-border/70 p-4">
          <p className="text-center text-[13px] text-muted-foreground">Recibimos de {cliente}</p>
          <p className="kpi-num text-center text-4xl font-bold tabular-nums">{$$(hecho.monto)}</p>
          <p className="mt-1 text-center text-xs text-muted-foreground">{hecho.metodo} · {fmtDateTime(hecho.hora)}</p>
          <ul className="mt-3 divide-y divide-border/60 border-y border-border/60">
            {filas.map((f) => (
              <li key={f.folio} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span><span className="block font-semibold">{f.folio}</span>{f.cuota ? <span className="text-xs text-muted-foreground">{nombreCuota(f.cuota, f.cuotas)}</span> : null}</span>
                <span className="flex flex-col items-end"><span className="kpi-num font-bold tabular-nums">{$$(f.monto)}</span><span className="text-xs text-muted-foreground">Saldo {$$(f.saldo ?? 0)}</span></span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between pt-3 text-sm font-bold"><span>{hecho.partes ? "Saldo de estos créditos" : "Saldo restante"}</span><span className="kpi-num tabular-nums">{$$(hecho.saldo ?? 0)}</span></p>
        </div>
        <div className="mt-3 flex gap-2">
          {telefono && <a href={`${enlaceWhatsApp(telefono)}?text=${encodeURIComponent(comprobante.texto(hecho))}`} target="_blank" rel="noreferrer" className={cn(PROPIO, "flex h-12 flex-1 items-center justify-center")}>WhatsApp</a>}
          <button type="button" onClick={() => void comprobante.dar(hecho)} className={cn(PROPIO, "h-12 flex-1")}>{comprobante.verbo}</button>
        </div>
        <button type="button" onClick={cerrar} className="mt-2 h-14 w-full rounded-2xl bg-primary text-base font-bold text-primary-foreground">Listo</button>
      </Hoja>
    );
  }

  return (
    <Hoja abierta cerrar={cerrar} titulo={cliente} detalle={`${creditos.length} créditos · ${debe > 0 ? `Debe ${$$(debe)}` : "Al corriente"} · Saldo ${$$(saldo)}`}>
      {enJuridico.length > 0 && <AvisoJuridico folios={enJuridico.map((c) => c.folio)} />}
      <label className="flex items-center gap-3 rounded-2xl bg-muted/60 px-4 text-sm font-semibold">Recibí
        <span className="ml-auto text-3xl font-bold">$</span>
        <Input type="number" inputMode="decimal" min="0" step="0.01" value={texto} onFocus={(e) => e.target.select()} onChange={(e) => setTexto(e.target.value)}
          className="kpi-num h-16 w-40 border-0 bg-transparent px-0 text-left text-3xl font-bold tabular-nums shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 md:text-3xl" />
      </label>
      <div className="mt-2 flex gap-2">
        {opciones.map((o) => <Ficha key={o.texto} className="flex-1 px-2 leading-tight" activa={Math.abs(monto - o.valor) < 0.005} onClick={() => setTexto(String(o.valor))}>{o.texto}</Ficha>)}
      </div>

      <p className="mb-2 mt-4 text-[13px] font-semibold">¿Cómo se reparte?</p>
      <div className="flex gap-2">
        {MODOS.map((m) => <Ficha key={m.id} className="flex-1 px-2" activa={modo === m.id} onClick={() => cambiarModo(m.id)}>{m.texto}</Ficha>)}
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">{MODOS.find((m) => m.id === modo)!.ayuda}</p>

      <ul className="mt-2 divide-y divide-border/60 rounded-2xl border border-border/70">
        {creditos.map((c) => {
          const a = abonos[c.id];
          const queda = r2(c.saldo - a), faltan = r2(c.debe - a);
          const efecto = a <= 0 ? "Sin abono" : queda <= 0 ? "Queda liquidado" : faltan > 0 ? `Quedan ${$$(faltan)} vencidos` : `Al día, saldo ${$$(queda)}`;
          const datos = (
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-sm font-semibold">{c.folio}{c.cuota ? ` · ${nombreCuota(c.cuota, c.cuotas)}` : ""}</span>
              <span className={cn("block truncate text-xs", c.atraso > 0 ? "text-destructive" : "text-muted-foreground")}>{c.debe > 0 ? `Debe ${$$(c.debe)}${c.atraso > 0 ? `, ${c.atraso} ${c.atraso === 1 ? "día" : "días"}` : ""}` : `Al corriente, saldo ${$$(c.saldo)}`}</span>
              <span className={cn("block truncate text-xs", a > 0 && faltan <= 0 ? "font-medium text-success" : "text-muted-foreground")}>{efecto}</span>
            </span>
          );
          return (
            <li key={c.id} className={cn("flex items-center gap-3 px-3.5 py-2.5", a <= 0 && modo !== "elegir" && "opacity-60")}>
              {modo === "elegir" ? (
                <>
                  <button type="button" role="checkbox" aria-checked={a > 0} aria-label={`Abonar a ${c.folio}`} onClick={() => marcar(c)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                    <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2", a > 0 ? "border-primary bg-primary text-primary-foreground" : "border-input")}>{a > 0 && <Check className="h-4 w-4" />}</span>
                    {datos}
                  </button>
                  <Input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" aria-label={`Abono a ${c.folio}`} value={propios[c.id] ?? ""} onFocus={(e) => e.target.select()}
                    onChange={(e) => setPropios((v) => ({ ...v, [c.id]: e.target.value }))} className="kpi-num h-12 w-24 shrink-0 text-right text-base font-bold tabular-nums" />
                </>
              ) : <>{datos}<span className="kpi-num shrink-0 text-lg font-bold tabular-nums">{$$(a)}</span></>}
            </li>
          );
        })}
      </ul>

      {extra > 0 && monto < saldo && conLugar.length > 1 && (
        <div className="mt-3">
          <p className="mb-1.5 text-[13px]">{debe > 0 ? <>Sobran <b>{$$(extra)}</b>. Adelantar a:</> : "Adelantar a:"}</p>
          <div className="flex gap-2 overflow-x-auto">
            {conLugar.map((c) => <Ficha key={c.id} className="flex-1 whitespace-nowrap" activa={destino === c.id} onClick={() => setAdelanto(c.id)}>{c.folio}</Ficha>)}
          </div>
        </div>
      )}
      <div className="mt-3 flex gap-2 overflow-x-auto">
        {metodos.map((m) => <Ficha key={m.id} className="flex-1 whitespace-nowrap" activa={metodo === m.nombre} onClick={() => setMetodo(m.nombre)}>{m.nombre}</Ficha>)}
      </div>
      <SelectorCaja cajas={cajas} caja={caja} setCaja={setCaja} />
      {otros > 0 && <p className="mt-3 text-xs text-muted-foreground">Tiene {otros === 1 ? "otro crédito que cobra" : `otros ${otros} créditos que cobra`} otra persona.</p>}
      <div className="sticky bottom-[calc(-1rem-env(safe-area-inset-bottom))] -mx-4 mt-3 bg-card px-4 pb-4 pt-2">
      <p className={cn("min-h-5 text-center text-xs", problema && monto > 0 ? "font-medium text-destructive" : "text-muted-foreground")} aria-live="polite">
        {problema && monto > 0 ? problema : activos.length > 1 ? `Se guardan los ${activos.length} abonos juntos, con un solo comprobante` : ""}
      </p>
      <button type="button" disabled={guardando || monto <= 0 || !!problema || !caja || !metodo} onClick={confirmar}
        className="mt-1 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
        {guardando && <Loader2 className="h-5 w-5 animate-spin" />}Cobrar {$$(monto)}
      </button>
      </div>
      {activos.length === 1 && <button type="button" onClick={() => masOpciones(activos[0])} className="mt-1 h-11 w-full text-[13px] font-semibold text-muted-foreground">Condonar, abonar a capital o cambiar fecha en {activos[0].folio}</button>}
    </Hoja>
  );
}
