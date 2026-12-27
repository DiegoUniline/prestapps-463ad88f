import { useAuthStore } from "@/stores/authStore";
import { useEmpresaStore } from "@/stores/empresaStore";
import { useBoveda } from "@/lib/boveda";
import { Arranque } from "@/components/shared/Arranque";
import { PantallaPin } from "@/components/PantallaPin";
import { FaceIdHoja, PantallaFace } from "@/components/FaceId";
import { useFaceId } from "@/lib/faceId";
import { Navigate, useLocation } from "react-router-dom";

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const { pathname, search } = useLocation();
  const loading = useAuthStore((s) => s.loading);

  const empresaLista = useEmpresaStore((s) => s.listaPara);

  const boveda = useBoveda((s) => (user && s.userId === user.id ? s.estado : "cargando"));

  const candado = useFaceId((s) => s.cerrado && !!user && s.recordada?.userId === user.id);

  // Espera a conocer la empresa: si no, cada pantalla consulta dos veces (empresa por defecto y la real).
  if (loading || (user && (empresaLista !== user.id || boveda === "cargando"))) {
    return <Arranque />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ de: pathname + search }} />;
  }

  if (boveda === "bloqueado") return <PantallaPin />;

  if (candado) return <PantallaFace />;

  return <>{children}<FaceIdHoja /></>;
}
