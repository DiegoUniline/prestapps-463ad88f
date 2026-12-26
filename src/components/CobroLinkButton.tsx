import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useHadesConfig } from "@/hooks/useHadesConfig";
import { useCan } from "@/hooks/usePermisos";
import { llamarFuncion } from "@/lib/funciones";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { $$ } from "@/lib/utils";

interface Resultado { link: string; monto: number; enviado: boolean }

/** Crea el link de pago de la cuota y lo manda al cliente por WhatsApp. */
export function CobroLinkButton({ prestamoId, cuota }: { prestamoId: string; cuota: { id: string; num_cuota: number } }) {
  const queryClient = useQueryClient();
  const { data: cfg } = useHadesConfig();
  const puedeCobrar = useCan("pagos", "agregar");

  const crear = useMutation({
    mutationFn: () => llamarFuncion<Resultado>("hades-cobro", { action: "crear", prestamo_id: prestamoId, cuota_id: cuota.id }),
    onSuccess: ({ link, monto, enviado }) =>
      toast.success(`Link por ${$$(monto)} ${enviado ? "en camino por WhatsApp" : "listo"}`, {
        duration: 15_000,
        action: {
          label: "Copiar link",
          onClick: () => navigator.clipboard.writeText(link).catch(() => toast.info(link)),
        },
      }),
    onError: (e: Error) => toast.error(e.message),
    // El servidor recalcula la mora y puede registrar un pago del link anterior: la pantalla se pone al día.
    onSettled: () => invalidateFinanceQueries(queryClient, { prestamoId }),
  });

  if (!puedeCobrar || cfg?.stripe_estado !== "activo") return null;

  return (
    <Button size="sm" variant="outline" className="h-8 text-[12px] md:text-[13px]" disabled={crear.isPending}
      onClick={() => window.confirm(`¿Enviar al cliente el link de pago de la cuota ${cuota.num_cuota}?`) && crear.mutate()}>
      {crear.isPending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Link2 className="h-3.5 w-3.5 mr-1" />}
      Cobrar con link
    </Button>
  );
}
