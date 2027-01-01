import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, HandHeart, X } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/usePermisos";
import { rpc } from "@/lib/supabaseQuery";
import { $$, errorMessage, fmtDate } from "@/lib/utils";

interface Pendiente { id: string; prestamo: string; cliente: string; folio: string | null; quien: string | null; mora: number; interes: number; motivo: string; fecha: string }

/** Lo que los cobradores piden condonar: de un crédito o de toda la empresa. Solo lo ve quien puede autorizar. */
export function CondonacionesPendientes({ prestamoId }: { prestamoId?: string }) {
  const puede = useCan("pagos", "condonar");
  const qc = useQueryClient();
  const { data = [] } = useQuery({
    queryKey: ["condonaciones-pendientes", prestamoId ?? null], enabled: puede, staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await rpc<Pendiente[]>("condonaciones_pendientes", { p_prestamo: prestamoId ?? null });
      if (error) throw error;
      return data ?? [];
    },
  });
  const resolver = useMutation({
    mutationFn: async (a: { id: string; aprobar: boolean }) => {
      const { error } = await rpc("condonacion_resolver", { p_id: a.id, p_aprobar: a.aprobar });
      if (error) throw error;
      return a.aprobar;
    },
    onSuccess: (si) => toast.success(si ? "Autorizado. Ya puede usarlo en su próximo cobro" : "No se autorizó"),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: ["condonaciones-pendientes"] }),
  });
  if (!puede || !data.length) return null;
  return (
    <section aria-label="Condonaciones por autorizar" className="space-y-2">
      {data.map((s) => (
        <div key={s.id} className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100 sm:flex-row sm:items-center">
          <HandHeart className="hidden h-6 w-6 shrink-0 sm:block" />
          <div className="min-w-0 flex-1">
            <p className="text-[14px]"><b>{s.quien ?? "Un cobrador"}</b> pide condonar <b>{$$(s.mora + s.interes)}</b>{!prestamoId && <> a <Link to={`/prestamos/${s.prestamo}`} className="font-bold underline underline-offset-2">{s.cliente}</Link></>}</p>
            <p className="text-[13px] opacity-80">{[s.mora > 0 && `Recargos ${$$(s.mora)}`, s.interes > 0 && `Interés ${$$(s.interes)}`, fmtDate(s.fecha)].filter(Boolean).join(" · ")}</p>
            <p className="mt-0.5 text-[13px]">“{s.motivo}”</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="flex-1 bg-card text-foreground" disabled={resolver.isPending} onClick={() => resolver.mutate({ id: s.id, aprobar: false })}><X className="mr-1 h-4 w-4" />Rechazar</Button>
            <Button size="sm" className="flex-1" disabled={resolver.isPending} onClick={() => resolver.mutate({ id: s.id, aprobar: true })}><Check className="mr-1 h-4 w-4" />Autorizar</Button>
          </div>
        </div>
      ))}
    </section>
  );
}
