import { useQuery } from "@tanstack/react-query";
import { rpc } from "@/lib/supabaseQuery";
import { enlacesExpediente, type ArchivoExpediente } from "@/lib/tramite";

/** Fotos y contratos firmados de un cliente, lo más nuevo primero. */
export function useExpediente(clienteId: string | undefined) {
  return useQuery({
    queryKey: ["expediente", clienteId],
    enabled: !!clienteId,
    queryFn: async () => {
      const { data, error } = await rpc<ArchivoExpediente[]>("expediente_ver", { p_cliente: clienteId });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Enlaces temporales de esas rutas. */
export function useEnlaces(rutas: string[]) {
  return useQuery({ queryKey: ["expediente-enlaces", ...rutas], enabled: rutas.length > 0, staleTime: 50 * 60_000, gcTime: 50 * 60_000, placeholderData: (antes) => antes, queryFn: () => enlacesExpediente(rutas) });
}
