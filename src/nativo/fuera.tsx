// Ocupa el lugar de las pantallas que no van en la app (vite.app.config.ts).
import { Navigate } from "react-router-dom";
import { Lock } from "lucide-react";
import { Logo } from "@/components/shared/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useAccesoApp } from "@/hooks/useAccesoApp";

export const Inicio = () => <Navigate to="/dashboard" replace />;
export const Entrar = () => <Navigate to="/login" replace />;
export const Nada = () => null;

/** La empresa está pausada. Aquí no se habla de planes ni de pagos. */
export function CuentaPausada() {
  const { signOut } = useAuth();
  const { blocked, loading } = useAccesoApp();
  if (!loading && !blocked) return <Navigate to="/dashboard" replace />;
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-16 text-center">
      <Logo className="h-8 w-auto" />
      <span className="mt-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-muted"><Lock className="h-7 w-7" /></span>
      <h1 className="text-xl font-bold">La cuenta de tu empresa está en pausa</h1>
      <p className="text-sm text-muted-foreground">Tus datos están guardados. Habla con el administrador de tu empresa.</p>
      <Button variant="outline" className="h-11 w-full" onClick={() => void signOut()}>Cerrar sesión</Button>
    </div>
  );
}
