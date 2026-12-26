import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { CampoContrasena } from "@/components/auth/CampoContrasena";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";

export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    // Check for recovery token in URL hash
    const hash = window.location.hash;
    if (!hash.includes("type=recovery")) {
      toast.error("Enlace de recuperación inválido");
      navigate("/login");
    }
  }, [navigate]);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      toast.error("Las contraseñas no coinciden");
      return;
    }
    if (password.length < 6) {
      toast.error("La contraseña debe tener al menos 6 caracteres");
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Contraseña actualizada exitosamente");
      navigate("/dashboard");
    }
    setLoading(false);
  };

  return (
    <AuthLayout
      saludo="Ya casi. Elige tu"
      resaltado="nueva contraseña"
      descripcion="Al guardarla entras directo a tu cuenta."
      titulo="Nueva contraseña"
      subtitulo="Escríbela dos veces, con al menos 6 caracteres."
    >
      <form onSubmit={handleReset} className="space-y-4">
        <CampoContrasena id="password" label="Nueva contraseña" autoComplete="new-password" value={password} onChange={setPassword} />
        <CampoContrasena id="confirmar" label="Confirmar contraseña" autoComplete="new-password" value={confirmPassword} onChange={setConfirmPassword} />
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Actualizando..." : "Actualizar contraseña"}
        </Button>
      </form>
    </AuthLayout>
  );
}
