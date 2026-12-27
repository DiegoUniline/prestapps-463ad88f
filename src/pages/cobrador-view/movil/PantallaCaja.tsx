import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Ubicacion } from "@/hooks/useUbicacion";
import { traerMiJornada, type Jornada } from "@/lib/jornada";
import { rpc } from "@/lib/supabaseQuery";
import { $$, cn, errorMessage, fmtDateTime } from "@/lib/utils";
import { useCola } from "@/lib/cola";
import type { Parada } from "@/lib/ruta";
import type { CobroTicket } from "@/lib/ticket";
import { useUIStore } from "@/stores/uiStore";
import { Aviso } from "./piezas";
import type { Comprobante } from "./useComprobante";

function Fila({ texto, valor, fuerte, tono }: { texto: string; valor: ReactNode; fuerte?: boolean; tono?: string }) {
  return (
    <div className={cn("flex items-center justify-between py-2 text-sm", fuerte && "border-t border-border pt-3 text-base font-bold")}>
      <span className={cn(!fuerte && "text-muted-foreground")}>{texto}</span>
      <span className={cn("kpi-num tabular-nums", !fuerte && "font-semibold", tono)}>{valor}</span>
    </div>
  );
}

const Boton = ({ ocupado, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { ocupado: boolean }) => (
  <button type="button" {...p} className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-bold text-primary-foreground disabled:opacity-50">
    {ocupado && <Loader2 className="h-5 w-5 animate-spin" />}{children}
  </button>
);

const Monto = ({ etiqueta, ...p }: React.ComponentProps<typeof Input> & { etiqueta: string }) => (
  <label className="flex items-center gap-3 text-sm font-medium"><span className="w-24 shrink-0">{etiqueta}</span>
    <Input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0" className="h-12 flex-1 text-base" {...p} /></label>
);

function Entregada({ j }: { j: Jornada }) {
  return (
    <section className="rounded-2xl border border-border/70 bg-card p-4">
      <p className="text-sm font-bold">{j.estado === "recibida" ? "Última entrega recibida" : "Falta que reciban tu entrega"}</p>
      <p className="text-xs text-muted-foreground">Cerrada el {fmtDateTime(j.cerrada_at)}</p>
      <Fila texto={j.estado === "recibida" ? "Recibieron" : "Contaste"} valor={$$(Number(j.recibido ?? j.contado))} />
      {Number(j.diferencia) !== 0 && <Fila texto="Diferencia" valor={$$(Number(j.diferencia))} tono={Number(j.diferencia) < 0 ? "text-destructive" : undefined} />}
    </section>
  );
}

export function PantallaCaja({ faltan, verFaltan, ubicacion, comprobante, verPendientes }: { faltan: Parada[]; verFaltan: () => void; ubicacion: Ubicacion | null; comprobante: Comprobante; verPendientes: () => void }) {
  const pendientes = useCola((s) => s.items);
  const enLinea = useUIStore((s) => s.isOnline);
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["mi-jornada"], queryFn: traerMiJornada });
  const [fondo, setFondo] = useState("");
  const [gastos, setGastos] = useState("");
  const [gastosNota, setGastosNota] = useState("");
  const [contado, setContado] = useState("");
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const enviar = async (fn: string, args: Record<string, unknown>, ok: string) => {
    setOcupado(true);
    try {
      const { error } = await rpc(fn, { ...args, p_gps: ubicacion });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["mi-jornada"] });
      setContado(""); setMotivo(""); setGastos(""); setGastosNota(""); setFondo("");
      toast.success(ok);
    } catch (e) {
      toast.error(errorMessage(e) || "No se pudo guardar");
      void queryClient.invalidateQueries({ queryKey: ["mi-jornada"] });
    } finally {
      setOcupado(false);
    }
  };

  if (isLoading) return <Skeleton className="h-72 w-full rounded-2xl" />;
  if (error || !data) return <Aviso titulo="No se pudo cargar tu caja">Revisa tu conexión y desliza hacia abajo para actualizar.</Aviso>;

  // Lo cobrado sin señal ya está en la bolsa: cuenta en los totales aunque falte subirlo.
  const sinSubir = pendientes.filter((p) => p.tipo === "pago").map((p) => ({ id: p.id, cliente: p.cliente, monto: Number(p.args.p_monto), metodo: String(p.args.p_metodo), hora: p.hechaEn, porSubir: true,
    partes: (p.args.p_partes as { folio?: string; p_monto: number }[] | undefined)?.map((x) => ({ folio: x.folio, monto: x.p_monto })) }));
  const suma = (efectivo: boolean) => sinSubir.reduce((s, c) => s + ((c.metodo === "Efectivo") === efectivo ? c.monto : 0), 0);
  const j = data.jornada && { ...data.jornada, efectivo: Number(data.jornada.efectivo) + suma(true), otros: Number(data.jornada.otros) + suma(false), cobros: data.jornada.cobros + sinSubir.reduce((s, c) => s + (c.partes?.length ?? 1), 0) };
  // Los abonos de un mismo cobro se muestran juntos, como los entregó el cliente.
  const cobros: (Pick<CobroTicket, "id" | "cliente" | "monto" | "metodo" | "hora" | "porSubir" | "partes"> & { folio?: string | null })[] = [...sinSubir.reverse()];
  for (const c of data.cobros) {
    const parte = { folio: c.folio, monto: Number(c.monto) };
    const junto = c.grupo && cobros.find((x) => x.id === c.grupo);
    if (junto) { junto.monto = Math.round((junto.monto + parte.monto) * 100) / 100; junto.partes!.push(parte); }
    else cobros.push({ id: c.grupo || c.id, cliente: c.cliente, metodo: c.metodo, hora: c.hora, folio: c.grupo ? null : c.folio, monto: parte.monto, ...(c.grupo && { partes: [parte] }) });
  }
  const gasto = Number(gastos) || 0;
  const esperado = j ? Math.round((Number(j.fondo) + Number(j.efectivo) - gasto) * 100) / 100 : 0;
  const dif = contado === "" ? null : Math.round((Number(contado) - esperado) * 100) / 100;

  return (
    <div className="space-y-3">
      {!j ? (
        <>
          <section className="rounded-2xl border border-border/70 bg-card p-4">
            <h2 className="text-lg font-bold">Abrir caja</h2>
            <p className="mb-4 text-[13px] text-muted-foreground">Anota el efectivo con el que sales, por ejemplo para dar cambio. Si no llevas, déjalo vacío.{!enLinea && " Necesitas conexión; mientras, puedes cobrar."}</p>
            <Monto etiqueta="Fondo inicial" value={fondo} onChange={(e) => setFondo(e.target.value)} />
            <Boton ocupado={ocupado} disabled={ocupado || !enLinea} onClick={() => enviar("jornada_abrir", { p_fondo: Number(fondo) || 0 }, "Caja abierta")}>Abrir caja</Boton>
          </section>
          {data.ultima && <Entregada j={data.ultima} />}
        </>
      ) : (
        <section className="rounded-2xl border border-border/70 bg-card p-4">
          <h2 className="text-lg font-bold">Mi caja</h2>
          <p className="text-xs text-muted-foreground">Abierta el {fmtDateTime(j.abierta_at)} · Cobros: {j.cobros} · Visitas: {j.visitas}</p>
          <div className="mt-2">
            <Fila texto="Fondo inicial" valor={$$(Number(j.fondo))} />
            <Fila texto="Cobros en efectivo" valor={$$(Number(j.efectivo))} />
            {gasto > 0 && <Fila texto="Gastos" valor={`-${$$(gasto)}`} />}
            <Fila texto="Debes entregar" valor={$$(esperado)} fuerte />
            {Number(j.otros) > 0 && <Fila texto="Transferencias y otros" valor={$$(Number(j.otros))} />}
          </div>
          <div className="mt-4 space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-bold">Cerrar el día</h3>
            <Monto etiqueta="Gastos" value={gastos} onChange={(e) => setGastos(e.target.value)} />
            {gasto > 0 && <Input aria-label="En qué se gastó" placeholder="En qué se gastó" value={gastosNota} onChange={(e) => setGastosNota(e.target.value)} className="h-12 text-base" />}
            <Monto etiqueta="Contado" value={contado} onChange={(e) => setContado(e.target.value)} />
            {dif !== null && dif !== 0 && (
              <>
                <Fila texto={dif < 0 ? "Falta" : "Sobra"} valor={$$(Math.abs(dif))} tono={dif < 0 ? "text-destructive" : "text-primary"} />
                <Input aria-label="Motivo de la diferencia" placeholder="Motivo de la diferencia" value={motivo} onChange={(e) => setMotivo(e.target.value)} className="h-12 text-base" />
              </>
            )}
          </div>
          {faltan.length > 0 && (
            <div className="mt-4 rounded-xl bg-destructive/10 p-3.5">
              <p className="text-sm font-bold text-destructive">{faltan.length === 1 ? "Te falta 1 cliente por visitar" : `Te faltan ${faltan.length} clientes por visitar`}</p>
              <p className="mt-0.5 text-[13px]">{faltan.slice(0, 3).map((p) => p.cliente).join(", ")}{faltan.length > 3 && ` y ${faltan.length - 3} más`}. Si cierras así, le toca a supervisión decidir quién va.</p>
              <button type="button" onClick={verFaltan} className="mt-2.5 h-11 w-full rounded-xl bg-card text-sm font-bold">Ver quiénes faltan</button>
            </div>
          )}
          {(pendientes.length > 0 || !enLinea) && (
            <button type="button" onClick={verPendientes} className="mt-4 w-full rounded-xl bg-muted p-3 text-left text-[13px] font-medium">
              {pendientes.length ? `Antes de cerrar hay que subir ${pendientes.length} ${pendientes.length === 1 ? "registro" : "registros"}. Ver` : "Necesitas conexión para cerrar la caja"}
            </button>
          )}
          <Boton ocupado={ocupado} disabled={ocupado || !enLinea || pendientes.length > 0 || dif === null || Number(contado) < 0 || (dif !== 0 && !motivo.trim()) || (gasto > 0 && !gastosNota.trim())}
            onClick={() => confirm(`${faltan.length ? `Te ${faltan.length === 1 ? "falta 1 cliente" : `faltan ${faltan.length} clientes`} por visitar. ` : ""}Al cerrar ya no podrás cambiar el conteo. ¿Cerrar la caja?`) && enviar("jornada_cerrar",
              { p_id: j.id, p_contado: Number(contado), p_gastos: gasto, p_gastos_nota: gastosNota || null, p_motivo: dif ? motivo : null }, "Caja cerrada. Ya puedes entregar el efectivo")}>
            Entregar y cerrar
          </Boton>
        </section>
      )}
      {Number(data.enManoAntes) > 0 && (
        <p className="px-1 text-[13px] text-muted-foreground">Además tienes {$$(Number(data.enManoAntes))} de cobros en efectivo anteriores sin liquidar. No entran en este conteo.</p>
      )}
      <section>
        <h3 className="px-1 pb-2 text-sm font-bold">{j ? "Cobros de esta caja" : "Cobros sin caja abierta"}</h3>
        {cobros.length === 0 ? <Aviso titulo="Aún no hay cobros" /> : (
          <ul className="divide-y divide-border/60 rounded-2xl border border-border/70 bg-card">
            {cobros.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                <span className="min-w-0"><span className="block truncate font-medium">{c.cliente}</span><span className="text-xs text-muted-foreground">{fmtDateTime(c.hora)} · {c.metodo}{c.partes && ` · ${c.partes.length} créditos`}{c.porSubir && " · Por subir"}</span></span>
                <span className="flex shrink-0 items-center gap-1"><span className="kpi-num font-bold tabular-nums">{$$(Number(c.monto))}</span>
                  <button type="button" aria-label={`${comprobante.verbo} comprobante de ${c.cliente}`} onClick={() => void comprobante.dar({ ...c, copia: true })} className="flex h-11 w-11 items-center justify-center text-muted-foreground"><Printer className="h-5 w-5" /></button></span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
