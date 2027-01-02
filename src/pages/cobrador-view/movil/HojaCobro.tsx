import { nombreCuota } from "@/lib/soloInteres";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { usePuedeAbonar } from "@/hooks/usePuedeAbonar";
import { useUbicacion } from "@/hooks/useUbicacion";
import { useAuthStore } from "@/stores/authStore";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { capturar } from "@/lib/cola";
import type { CobroTicket } from "@/lib/ticket";
import { montoSugerido, teclear, type Parada } from "@/lib/ruta";
import { $$, cn, errorMessage } from "@/lib/utils";
import { AvisoJuridico, Ficha, Hoja, SelectorCaja } from "./piezas";
import { useCajaMetodo } from "./useCajaMetodo";
import type { Comprobante } from "./useComprobante";

const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];

export function HojaCobro({ parada: p, cajas, cerrar, masOpciones, comprobante }: {
  parada: Parada; cajas: { id: string; nombre: string }[]; cerrar: () => void; masOpciones: (abono?: number) => void; comprobante: Comprobante;
}) {
  const user = useAuthStore((s) => s.user);
  const { metodos, metodo, setMetodo, caja, setCaja, recordar } = useCajaMetodo(cajas);
  const { ubicacion } = useUbicacion();
  const hoy = hoyNegocio();
  const [texto, setTexto] = useState(() => String(Math.round(montoSugerido(p, hoy) * 100) / 100));
  // La primera tecla reemplaza el monto propuesto.
  const [tocado, setTocado] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const monto = Number(texto) || 0;
  const soloInteres = p.cuotas === 0;
  const demas = monto - p.saldo > 0.005;

  // Lo que pasa de lo vencido y su cuota puede ir directo a capital.
  const sobra = monto - Math.max(p.debe, p.cuotaMonto);
  const puedeAbonar = usePuedeAbonar();

  const opciones = [
    { texto: soloInteres ? "Interés" : "Cuota", valor: p.cuotaMonto },
    { texto: "Al día", valor: p.debe },
    { texto: "Liquidar", valor: p.saldo },
  ].filter((o, i, l) => o.valor > 0 && l.findIndex((x) => x.valor === o.valor) === i);

  const pulsar = (t: string) => {
    setTexto((v) => (tocado ? teclear(v, t) : t === "⌫" ? "" : teclear("", t)));
    setTocado(true);
  };

  const confirmar = async () => {
    setGuardando(true);
    try {
      const { item, estado } = await capturar({
        tipo: "pago", prestamoId: p.id, cliente: p.cliente,
        args: {
          p_caja_id: caja, p_cobrador_id: p.cobradorId || user?.id || null, p_ruta_id: p.rutaId, p_monto: monto, p_metodo: metodo, p_fecha_pago: hoy,
          p_gps_lat: ubicacion?.lat ?? null, p_gps_lng: ubicacion?.lng ?? null, p_distribution: null, p_descuentos: null,
        },
      });
      recordar();
      const ticket: CobroTicket = {
        id: item.id, cliente: p.cliente, telefono: p.telefono, folio: p.folio, cuota: p.cuota, cuotas: p.cuotas, monto, metodo, hora: item.hechaEn,
        saldo: Math.max(0, Math.round((p.saldo - monto) * 100) / 100), porSubir: estado === "pendiente",
      };
      const opciones = { duration: 8000, action: { label: comprobante.verbo, onClick: () => void comprobante.dar(ticket) } };
      if (estado === "guardado") toast.success(`Cobrado ${$$(monto)} a ${p.cliente}`, opciones);
      else toast.info(`Cobro de ${$$(monto)} guardado en el teléfono. Se subirá al volver la señal`, opciones);
      comprobante.alCobrar(ticket);
      cerrar();
    } catch (err) {
      toast.error(errorMessage(err) || "No se pudo registrar el cobro");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Hoja abierta cerrar={cerrar} titulo={p.cliente}
      detalle={[soloInteres ? "Solo intereses" : p.cuota && nombreCuota(p.cuota, p.cuotas), `Saldo ${$$(p.saldo)}`, p.mora > 0 && `Mora ${$$(p.mora)}`].filter(Boolean).join(" · ")}>
      {p.juridico && <AvisoJuridico />}
      <p className={cn("kpi-num text-center text-5xl font-bold tabular-nums", demas && "text-destructive")} aria-live="polite">${texto || "0"}</p>
      <p className="mt-1 h-5 text-center text-xs text-destructive">{demas ? `Es más que su saldo de ${$$(p.saldo)}` : ""}</p>
      {opciones.length > 1 && (
        <div className="mt-2 flex gap-2">
          {opciones.map((o) => (
            <Ficha key={o.texto} className="flex-1" activa={Math.abs(monto - o.valor) < 0.005} onClick={() => { setTexto(String(o.valor)); setTocado(false); }}>{o.texto}</Ficha>
          ))}
        </div>
      )}
      <div className="mt-2 flex gap-2 overflow-x-auto">
        {metodos.map((m) => <Ficha key={m.id} className="flex-1 whitespace-nowrap" activa={metodo === m.nombre} onClick={() => setMetodo(m.nombre)}>{m.nombre}</Ficha>)}
      </div>
      {puedeAbonar && !soloInteres && sobra > 0.005 && !demas && monto < p.saldo - 0.005 && (
        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-3">
          <p className="min-w-0 flex-1 text-[13px] leading-snug"><b>Le sobran {$$(sobra)}.</b> Se adelantan sus cuotas.</p>
          <button type="button" onClick={() => masOpciones(monto)} className="h-10 shrink-0 rounded-xl border border-primary bg-card px-3 text-[13px] font-bold text-primary">Abonar a capital</button>
        </div>
      )}
      {soloInteres && sobra > 0.005 && !demas && monto < p.saldo - 0.005 && (
        <p className="mt-3 rounded-2xl border border-primary/30 bg-primary/5 p-3 text-[13px] leading-snug"><b>{$$(sobra)} van a capital.</b> Su siguiente interés baja.</p>
      )}
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {TECLAS.map((t) => (
          <button key={t} type="button" aria-label={t === "⌫" ? "Borrar" : t} onClick={() => pulsar(t)} className="h-12 rounded-xl bg-muted/60 text-xl font-semibold active:bg-muted">{t}</button>
        ))}
      </div>
      <SelectorCaja cajas={cajas} caja={caja} setCaja={setCaja} />
      <button type="button" disabled={guardando || monto <= 0 || demas || !caja || !metodo} onClick={confirmar}
        className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
        {guardando && <Loader2 className="h-5 w-5 animate-spin" />}Confirmar {$$(monto)}
      </button>
      <button type="button" onClick={() => masOpciones()} className="mt-1 h-11 w-full text-[13px] font-semibold text-muted-foreground">{soloInteres ? "Ver cómo queda, condonar o cambiar fecha" : "Condonar, abonar a capital o cambiar fecha"}</button>
    </Hoja>
  );
}
