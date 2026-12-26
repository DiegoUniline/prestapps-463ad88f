import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useMetodosPagoActivos } from "@/hooks/useCatalogos";
import { useUbicacion } from "@/hooks/useUbicacion";
import { useAuthStore } from "@/stores/authStore";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { esOperacionYaGuardada, rpcRegistrarPagoCompleto } from "@/lib/rpcIntegridad";
import { montoSugerido, teclear, type Parada } from "@/lib/ruta";
import { $$, cn, errorMessage } from "@/lib/utils";
import { Ficha, Hoja } from "./piezas";

const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];
const CAJA = "cobro:caja";
const SIN_CATALOGO = [{ id: "efectivo", nombre: "Efectivo" }];
const guardada = () => { try { return localStorage.getItem(CAJA) || ""; } catch { return ""; } };

export function HojaCobro({ parada: p, cajas, cerrar, masOpciones }: {
  parada: Parada; cajas: { id: string; nombre: string }[]; cerrar: () => void; masOpciones: () => void;
}) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const { data: catalogo } = useMetodosPagoActivos();
  const metodos = catalogo?.length ? catalogo : SIN_CATALOGO;
  const { ubicacion } = useUbicacion();
  const hoy = hoyNegocio();
  const [texto, setTexto] = useState(() => String(Math.round(montoSugerido(p, hoy) * 100) / 100));
  // La primera tecla reemplaza el monto propuesto.
  const [tocado, setTocado] = useState(false);
  const [elegido, setMetodo] = useState("");
  const metodo = elegido || (metodos.find((m) => m.nombre === "Efectivo") ?? metodos[0]).nombre;
  const [cajaElegida, setCaja] = useState(guardada);
  const [guardando, setGuardando] = useState(false);

  const caja = cajas.some((c) => c.id === cajaElegida) ? cajaElegida : cajas[0]?.id || "";
  const monto = Number(texto) || 0;
  const demas = monto - p.saldo > 0.005;

  const opciones = [
    { texto: "Cuota", valor: p.cuotaMonto },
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
      const res = await rpcRegistrarPagoCompleto({
        prestamoId: p.id, cajaId: caja, cobradorId: p.cobradorId || user?.id || null, rutaId: p.rutaId,
        monto, metodo, fechaPago: hoy, gpsLat: ubicacion?.lat ?? null, gpsLng: ubicacion?.lng ?? null, distribution: null,
      });
      try { localStorage.setItem(CAJA, caja); } catch { /* sin almacenamiento */ }
      invalidateFinanceQueries(queryClient, { prestamoId: p.id });
      toast.success(res.repetida ? `El pago de ${$$(monto)} ya estaba registrado; no se duplicó` : `Cobrado ${$$(monto)} a ${p.cliente}`);
      cerrar();
    } catch (err) {
      invalidateFinanceQueries(queryClient, { prestamoId: p.id });
      toast.error(errorMessage(err) || "No se pudo registrar el cobro");
      if (esOperacionYaGuardada(err)) cerrar();
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Hoja abierta cerrar={cerrar} titulo={p.cliente}
      detalle={[p.cuota && `Cuota ${p.cuota} de ${p.cuotas}`, `Saldo ${$$(p.saldo)}`, p.mora > 0 && `Mora ${$$(p.mora)}`].filter(Boolean).join(" · ")}>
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
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {TECLAS.map((t) => (
          <button key={t} type="button" aria-label={t === "⌫" ? "Borrar" : t} onClick={() => pulsar(t)} className="h-12 rounded-xl bg-muted/60 text-xl font-semibold active:bg-muted">{t}</button>
        ))}
      </div>
      {cajas.length > 1 && (
        <label className="mt-3 flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
          Entra a la caja
          <select value={caja} onChange={(e) => setCaja(e.target.value)} className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-2 text-sm text-foreground">
            {cajas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
      )}
      <button type="button" disabled={guardando || monto <= 0 || demas || !caja || !metodo} onClick={confirmar}
        className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
        {guardando && <Loader2 className="h-5 w-5 animate-spin" />}Confirmar {$$(monto)}
      </button>
      <button type="button" onClick={masOpciones} className="mt-1 h-11 w-full text-[13px] font-semibold text-muted-foreground">Descontar mora o cambiar fecha</button>
    </Hoja>
  );
}
