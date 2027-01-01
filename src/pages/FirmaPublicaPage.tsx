import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { BadgeCheck, Download, FileSearch, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/shared/Logo";
import { abrirEnlace } from "@/lib/archivos";
import { rpc } from "@/lib/supabaseQuery";
import { selloDe, tramite } from "@/lib/tramite";
import { fmtDateTime } from "@/lib/utils";

interface Firma { empresa: string; telefono: string | null; folio: string | null; monto: string | null; cliente: string; firmado: string; hash: string }

/** Comprobante de un contrato firmado en el celular: se llega por el código impreso en el PDF. */
export default function FirmaPublicaPage() {
  const { codigo = "" } = useParams();
  const archivo = useRef<HTMLInputElement>(null);
  const [cotejo, setCotejo] = useState<"igual" | "distinto" | null>(null);
  const [bajando, setBajando] = useState(false);
  const [falla, setFalla] = useState("");
  const { data: f, isLoading, error, refetch } = useQuery({
    queryKey: ["firma-publica", codigo], staleTime: 0, gcTime: 0, retry: 1,
    queryFn: async () => {
      const { data, error } = await rpc<Firma | null>("firma_publica", { p_codigo: codigo });
      if (error) throw error;
      return data ?? null;
    },
  });
  const bajar = async () => {
    setBajando(true);
    setFalla("");
    try { await abrirEnlace((await tramite<{ enlace: string }>({ action: "copia", codigo })).enlace); } catch (e) { setFalla((e as Error).message); } finally { setBajando(false); }
  };
  const btn = "flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:opacity-60";
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm space-y-6">
        <section className="overflow-hidden rounded-3xl border border-border/70 bg-card">
          {isLoading ? <div className="flex justify-center py-24"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>
            : error || !f ? (
              <div className="px-6 py-14 text-center">
                <ShieldAlert className="mx-auto h-12 w-12 text-warning" />
                <h1 className="mt-4 text-lg font-bold">{error ? "No se pudo consultar" : "No encontramos este contrato"}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{error ? "Revisa tu conexión e intenta otra vez." : "Revisa el código. Si viene así en un documento, desconfía de él."}</p>
                {error && <button type="button" onClick={() => refetch()} className={`${btn} mt-5 bg-muted`}>Reintentar</button>}
              </div>
            ) : (
              <>
                <div className="bg-[#15803D] px-6 py-7 text-center text-white">
                  <BadgeCheck className="mx-auto h-12 w-12" />
                  <h1 className="mt-2 text-xl font-bold">Contrato firmado</h1>
                  <p className="mt-0.5 text-sm text-white/85">{fmtDateTime(f.firmado)}</p>
                </div>
                <dl className="divide-y divide-border/60 px-6 py-2 text-sm">
                  {([["Empresa", f.empresa], ["Cliente", f.cliente], ["Préstamo", f.folio], ["Total a pagar", f.monto]] as [string, string | null][]).filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4 py-3"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>
                  ))}
                </dl>
                <div className="space-y-3 px-6 pb-6 pt-2">
                  <button type="button" disabled={bajando} onClick={bajar} className={`${btn} bg-[#D90D45] text-white`}>{bajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}Descargar el contrato</button>
                  <button type="button" onClick={() => archivo.current?.click()} className={`${btn} bg-muted`}><FileSearch className="h-4 w-4" />Comparar un archivo que tengo</button>
                  <input ref={archivo} type="file" accept="application/pdf" className="hidden" aria-label="Archivo para comparar" onChange={async (e) => { const x = e.target.files?.[0]; e.target.value = ""; if (x) setCotejo((await selloDe(x)) === f.hash ? "igual" : "distinto"); }} />
                  {cotejo === "igual" && <p role="status" className="flex items-start gap-2 rounded-xl bg-[#DCFCE7] p-3 text-sm font-medium text-[#14532D]"><ShieldCheck className="h-5 w-5 shrink-0" />Es idéntico al original. Nadie lo cambió.</p>}
                  {cotejo === "distinto" && <p role="alert" className="flex items-start gap-2 rounded-xl bg-[#FEF2F2] p-3 text-sm font-medium text-[#B91C1C]"><ShieldAlert className="h-5 w-5 shrink-0" />No es el original: es otro documento o alguien lo cambió.</p>}
                  {falla && <p role="alert" className="text-sm font-medium text-destructive">{falla}</p>}
                </div>
              </>
            )}
        </section>
        <div className="flex justify-center"><Logo className="h-7 w-auto" /></div>
      </div>
    </main>
  );
}
