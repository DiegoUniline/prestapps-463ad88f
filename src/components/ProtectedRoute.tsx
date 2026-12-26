import { useAuthStore } from "@/stores/authStore";
import { useEmpresaStore } from "@/stores/empresaStore";
import { useBoveda } from "@/lib/boveda";
import { PantallaPin } from "@/components/PantallaPin";
import { Navigate } from "react-router-dom";

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const loading = useAuthStore((s) => s.loading);

  const empresaLista = useEmpresaStore((s) => s.listaPara);

  const boveda = useBoveda((s) => (user && s.userId === user.id ? s.estado : "cargando"));

  // Espera a conocer la empresa: si no, cada pantalla consulta dos veces (empresa por defecto y la real).
  if (loading || (user && (empresaLista !== user.id || boveda === "cargando"))) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (boveda === "bloqueado") return <PantallaPin />;

  return <>{children}</>;
}
