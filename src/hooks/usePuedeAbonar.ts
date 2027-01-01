import { useCan } from "@/hooks/usePermisos";
import { useEmpresaConfig } from "@/hooks/useEmpresaConfig";

/** ¿Puede abonar a capital? Su permiso y que la empresa lo acepte. El control real lo hace la base. */
export function usePuedeAbonar(): boolean {
  const permiso = useCan("pagos", "abono_capital");
  const { data } = useEmpresaConfig();
  return permiso && !!data?.permite_abono_capital;
}
