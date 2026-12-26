import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useEmpresaConfig } from "@/hooks/useEmpresaConfig";
import { supabase } from "@/integrations/supabase/client";
import { admiteImpresora, ajustesImpresora, conectarImpresora, imprimir, impresoraLista } from "@/lib/impresora";
import { escpos, lineasTicket, textoTicket, type CobroTicket } from "@/lib/ticket";
import { errorMessage } from "@/lib/utils";
import { useAuthStore } from "@/stores/authStore";

/** Comprobante de un cobro: impresora Bluetooth donde se puede; si no, compartirlo como texto. */
export function useComprobante() {
  const { empresaId, empresaNombre } = useEmpresa();
  const userId = useAuthStore((s) => s.user?.id);
  const { data: config } = useEmpresaConfig();
  const { data } = useQuery({
    queryKey: ["ticket-datos", empresaId, userId],
    enabled: !!empresaId && !!userId,
    staleTime: 3600_000,
    queryFn: async () => {
      const [e, p] = await Promise.all([
        supabase.from("empresas").select("nombre, telefono, direccion").eq("id", empresaId).single(),
        supabase.from("profiles").select("nombre_completo").eq("id", userId!).single(),
      ]);
      if (e.error || p.error) throw e.error ?? p.error;
      return { empresa: e.data, cobrador: p.data.nombre_completo };
    },
  });
  const lineas = useCallback((c: CobroTicket) => lineasTicket(c, { empresa: data?.empresa ?? { nombre: empresaNombre }, cobrador: data?.cobrador, config, sitio: window.location.origin }), [data, empresaNombre, config]);
  const conBluetooth = admiteImpresora();

  const dar = useCallback(async (c: CobroTicket) => {
    try {
      if (conBluetooth) {
        await conectarImpresora();
        await imprimir(escpos(lineas(c), ajustesImpresora().ancho, ajustesImpresora().qr));
        toast.success("Comprobante impreso");
      } else if (navigator.share) {
        await navigator.share({ text: textoTicket(lineas(c)) });
      } else {
        await navigator.clipboard.writeText(textoTicket(lineas(c)));
        toast.success("Comprobante copiado");
      }
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") toast.error(errorMessage(e) || "No se pudo entregar el comprobante");
    }
  }, [conBluetooth, lineas]);

  /** Tras cobrar: imprime solo si la impresora ya está conectada. */
  const alCobrar = useCallback((c: CobroTicket) => {
    if (impresoraLista() && ajustesImpresora().auto) void dar(c);
  }, [dar]);

  return { dar, alCobrar, texto: (c: CobroTicket) => textoTicket(lineas(c)), verbo: conBluetooth ? "Imprimir" : "Compartir" };
}
export type Comprobante = ReturnType<typeof useComprobante>;
