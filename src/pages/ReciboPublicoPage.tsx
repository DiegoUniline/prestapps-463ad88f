import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { Logo } from "@/components/shared/Logo";
import { rpc } from "@/lib/supabaseQuery";
import { fmtDate, fmtDateTime } from "@/lib/utils";

interface ReciboPublico {
  empresa: string; telefono: string | null; simbolo: string; cliente: string; monto: number; metodo: string; fecha: string; registrado: string; anulado: boolean;
  creditos: { folio: string | null; monto: number; anulado: boolean }[];
}

/** Lo que abre el cliente desde su recibo: confirma que el pago sí quedó registrado. */
export default function ReciboPublicoPage() {
  const { codigo = "" } = useParams();
  const { data: r, isLoading, error, refetch } = useQuery({
    queryKey: ["recibo-publico", codigo], staleTime: 0, gcTime: 0, retry: 1,
    queryFn: async () => {
      const { data, error } = await rpc<ReciboPublico | null>("recibo_publico", { p_codigo: codigo });
      if (error) throw error;
      return data ?? null;
    },
  });
  const dinero = (n: number) => (r?.simbolo ?? "$") + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const parcial = !!r && !r.anulado && r.creditos.some((c) => c.anulado);

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm space-y-6">
        <section className="overflow-hidden rounded-3xl border border-border/70 bg-card">
          {isLoading ? <div className="flex justify-center py-24"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>
            : error ? (
              <div className="px-6 py-14 text-center">
                <h1 className="text-lg font-bold">No se pudo consultar</h1>
                <p className="mt-1 text-sm text-muted-foreground">Revisa tu conexión e intenta otra vez.</p>
                <button type="button" onClick={() => refetch()} className="mt-5 h-12 w-full rounded-xl bg-muted text-sm font-semibold">Reintentar</button>
              </div>
            ) : !r ? (
              <div className="px-6 py-14 text-center">
                <Clock className="mx-auto h-12 w-12 text-warning" />
                <h1 className="mt-4 text-lg font-bold">Este pago aún no aparece</h1>
                <p className="mt-1 text-sm text-muted-foreground">Si te cobraron sin señal, puede tardar unas horas en registrarse. Si mañana sigue igual, muéstrale tu recibo a la empresa.</p>
              </div>
            ) : (
              <>
                <div className={`px-6 py-7 text-center text-white ${r.anulado ? "bg-[#B91C1C]" : "bg-[#15803D]"}`}>
                  {r.anulado ? <XCircle className="mx-auto h-11 w-11" /> : <CheckCircle2 className="mx-auto h-11 w-11" />}
                  <h1 className="mt-2 text-lg font-bold">{r.anulado ? "Este pago fue anulado" : "Pago registrado"}</h1>
                  <p className="kpi-num mt-1 text-4xl font-bold tabular-nums">{dinero(r.anulado ? r.creditos.reduce((s, c) => s + Number(c.monto), 0) : r.monto)}</p>
                </div>
                <dl className="divide-y divide-border/60 px-6 py-2 text-sm">
                  {([["Empresa", r.empresa], ["Cliente", r.cliente], ["Fecha del pago", fmtDate(r.fecha)], ["Método", r.metodo],
                    ...r.creditos.map((c) => [r.creditos.length > 1 ? c.folio ?? "Crédito" : "Crédito", r.creditos.length > 1 ? `${dinero(c.monto)}${c.anulado ? " (anulado)" : ""}` : c.folio]),
                    ["Registrado", fmtDateTime(r.registrado)]] as [string, string | null][]).filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4 py-3"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>
                  ))}
                </dl>
                {(r.anulado || parcial) && <p className="px-6 pb-3 text-[13px] text-muted-foreground">{r.anulado ? "La empresa canceló este registro." : "Una parte de este pago fue anulada."} Si no sabes por qué, pregúntale.</p>}
                {r.telefono && <div className="px-6 pb-6 pt-2"><a href={`tel:${r.telefono}`} className="flex h-12 items-center justify-center rounded-xl bg-muted text-sm font-semibold">Llamar a la empresa</a></div>}
              </>
            )}
        </section>
        <div className="flex justify-center"><Logo className="h-7 w-auto" /></div>
      </div>
    </main>
  );
}
