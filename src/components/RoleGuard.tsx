import { useAuthStore } from "@/stores/authStore";
import { Navigate } from "react-router-dom";
import type { AppRole } from "@/types/index";
import { usePermisosRead, type PermisoAction, type PermisoModule } from "@/hooks/usePermisos";

interface RoleGuardProps {
  children: React.ReactNode;
  allowed?: AppRole[];
  module?: PermisoModule;
  action?: PermisoAction;
}

export default function RoleGuard({ children, allowed = [], module, action = "ver" }: RoleGuardProps) {
  const role = useAuthStore((s) => s.role);
  const loading = useAuthStore((s) => s.loading || s.roleLoading);
  const rolConfirmado = useAuthStore((s) => s.rolConfirmado);
  const { isAllowed, isLoading: permisosLoading, isFetching: permisosPorConfirmar } = usePermisosRead();

  const cargando = loading || (module && permisosLoading);
  const hasAccess = !cargando && (module ? isAllowed(role, module, action) : allowed.includes(role));
  // Con rol o permisos guardados se puede entrar de inmediato, pero no negar el acceso: eso espera al servidor.
  const porConfirmar = !hasAccess && (!rolConfirmado || (module && permisosPorConfirmar));

  if (cargando || porConfirmar) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
      </div>
    );
  }

  if (!hasAccess) {
    // Redirige a /dashboard (HomeRouter) que elige el primer módulo permitido
    // (HomeRouter no pasa por este guardia: no hay ciclo).
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}
