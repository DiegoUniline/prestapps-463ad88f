import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/shared/Logo";
import { mover, pagoDe, porFrecuencia } from "@/lib/prestar";
import { rpc } from "@/lib/supabaseQuery";
import { errorMessage, fmtDate } from "@/lib/utils";

interface OfertaPublica {
  empresa: string; telefono: string | null; simbolo: string; nombre: string; monto: number; interes: number; cuotas: number; frecuencia: string; vence: string;
  aceptado: number | null; estado: "enviada" | "aceptada" | "rechazada" | "vencida";
}

/** Lo que abre el cliente desde el WhatsApp: elige cuánto quiere y lo pide. La empresa lo aprueba después. */
export default function OfertaPublicaPage() {
  const { codigo = "" } = useParams();
  const queryClient = useQueryClient();
  const llave = ["oferta-publica", codigo];
  const { data: o, isLoading, error, refetch } = useQuery({
    queryKey: llave, staleTime: Infinity, gcTime: 0, retry: 1, refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await rpc<OfertaPublica | null>("oferta_publica", { p_codigo: codigo });
      if (error) throw error;
      return data ?? null;
    },
  });
  const [monto, setMonto] = useState<number | null>(null);
  const [mandando, setMandando] = useState<"si" | "no" | null>(null);
  const quiere = monto ?? Number(o?.monto ?? 0);
  const dinero = (n: number) => (o?.simbolo ?? "$") + Math.round(Number(n)).toLocaleString("en-US");

  const responder = async (p_monto: number | null) => {
    setMandando(p_monto == null ? "no" : "si");
    const { data, error } = await rpc<OfertaPublica>("oferta_responder", { p_codigo: codigo, p_monto });
    setMandando(null);
    if (error) return void toast.error((error as { code?: string }).code === "P0001" ? errorMessage(error) : "No se pudo enviar. Revisa tu conexión e intenta otra vez.");
    queryClient.setQueryData(llave, data);
    window.scrollTo(0, 0);
  };
  const llamar = o?.telefono && <a href={`tel:${o.telefono}`} className="mt-5 flex h-12 items-center justify-center rounded-xl bg-muted text-sm font-semibold">Llamar a {o.empresa}</a>;

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm space-y-6">
        <section className="overflow-hidden rounded-3xl border border-border/70 bg-card">
          {isLoading ? <div className="flex justify-center py-24"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>
            : error ? (
              <div className="px-6 py-14 text-center"><h1 className="text-lg font-bold">No se pudo abrir</h1><p className="mt-1 text-sm text-muted-foreground">Revisa tu conexión e intenta otra vez.</p>
                <button type="button" onClick={() => refetch()} className="mt-5 h-12 w-full rounded-xl bg-muted text-sm font-semibold">Reintentar</button></div>
            ) : !o || o.estado === "vencida" ? (
              <div className="px-6 py-14 text-center"><Clock className="mx-auto h-12 w-12 text-warning" /><h1 className="mt-4 text-xl font-bold">Esta oferta ya no está disponible</h1><p className="mt-1 text-sm text-muted-foreground">{o ? `Si todavía te interesa, pregúntale a ${o.empresa}.` : "Revisa que el enlace esté completo."}</p>{llamar}</div>
            ) : o.estado === "aceptada" ? (
              <div className="px-6 py-14 text-center"><CheckCircle2 className="mx-auto h-14 w-14 text-success" /><h1 className="mt-4 text-2xl font-bold">Listo, {o.nombre}</h1><p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">Pediste <b className="text-foreground">{dinero(Number(o.aceptado))}</b>. {o.empresa} va a revisar tu solicitud y te avisa.</p>{llamar}</div>
            ) : o.estado === "rechazada" ? (
              <div className="px-6 py-14 text-center"><h1 className="text-xl font-bold">Gracias por avisar</h1><p className="mt-1 text-sm text-muted-foreground">Cuando lo necesites, escríbele a {o.empresa}.</p>{llamar}</div>
            ) : (
              <>
                <div className="bg-[#161619] px-6 py-7 text-white">
                  <p className="text-sm text-white/70">{o.empresa}</p>
                  <h1 className="mt-1 text-2xl font-bold leading-tight">{o.nombre}, puedes pedir hasta {dinero(o.monto)}</h1>
                </div>
                <div className="px-6 py-6">
                  <p className="text-center text-sm font-semibold text-muted-foreground">¿Cuánto quieres?</p>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <button type="button" aria-label="Menos" disabled={quiere <= Math.min(100, o.monto)} onClick={() => setMonto(mover(quiere, o.monto, -1))} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-muted disabled:opacity-40"><Minus className="h-6 w-6" /></button>
                    <p aria-live="polite" className="kpi-num text-4xl font-extrabold tabular-nums">{dinero(quiere)}</p>
                    <button type="button" aria-label="Más" disabled={quiere >= o.monto} onClick={() => setMonto(mover(quiere, o.monto, 1))} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-muted disabled:opacity-40"><Plus className="h-6 w-6" /></button>
                  </div>
                  <p className="mt-5 rounded-2xl bg-muted p-4 text-center text-[15px]">{o.cuotas} {o.cuotas === 1 ? "pago" : "pagos"} de <b className="text-lg">{dinero(pagoDe(quiere, Number(o.interes), o.cuotas))}</b> {porFrecuencia(o.frecuencia)}
                    <span className="mt-1 block text-[13px] text-muted-foreground">Pagas {dinero(pagoDe(quiere, Number(o.interes), o.cuotas) * o.cuotas)} en total</span></p>
                  <button type="button" disabled={!!mandando} onClick={() => void responder(quiere)} className="mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-lg font-bold text-primary-foreground disabled:opacity-60">{mandando === "si" && <Loader2 className="h-5 w-5 animate-spin" />}Los quiero</button>
                  <button type="button" disabled={!!mandando} onClick={() => void responder(null)} className="mt-2 h-12 w-full rounded-xl text-sm font-semibold text-muted-foreground">Ahora no, gracias</button>
                  <p className="mt-3 text-center text-xs text-muted-foreground">Sujeto a aprobación de {o.empresa}. Vigente hasta el {fmtDate(o.vence)}.</p>
                </div>
              </>
            )}
        </section>
        <div className="flex justify-center"><Logo className="h-7 w-auto" /></div>
      </div>
    </main>
  );
}
