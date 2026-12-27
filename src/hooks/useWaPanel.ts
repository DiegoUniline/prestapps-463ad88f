import { useQuery } from "@tanstack/react-query";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { usePermisosRead } from "@/hooks/usePermisos";
import { useAuthStore } from "@/stores/authStore";
import { pedirWa, type Panel } from "@/lib/mensajes";

/** Números de WhatsApp que ve el usuario y si hay asistente. */
export function useWaPanel() {
  const { empresaId } = useEmpresa();
  return useQuery({
    queryKey: ["wa", "panel", empresaId],
    enabled: !!empresaId,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => pedirWa<Panel>("wa_panel"),
  });
}

/** «Mensajes» sale en el menú al administrador y a quien tenga un número de WhatsApp a su cargo. */
export function useVerMensajes(): boolean {
  const role = useAuthStore((s) => s.role);
  const { isAllowed } = usePermisosRead();
  const { data } = useWaPanel();
  return !!data && isAllowed(role, "mensajes", "ver") && (role === "admin" || data.numeros.length > 0);
}
