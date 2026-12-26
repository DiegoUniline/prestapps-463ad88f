import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useEmpresa } from "@/contexts/EmpresaContext";

/** Cuentas de WhatsApp y Stripe que la empresa conectó por medio de Hades. */
export function useHadesConfig() {
  const { empresaId } = useEmpresa();
  return useQuery({
    queryKey: ["hades-config", empresaId],
    enabled: !!empresaId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("hades_config")
        .select("wa_conexion_id, wa_numero, wa_estado, plantillas, stripe_conexion_id, stripe_estado, caja_id")
        .eq("empresa_id", empresaId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}
