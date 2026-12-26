import { useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { MARCA } from "@/config/marca";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { CampoContrasena } from "@/components/auth/CampoContrasena";

export default function LoginPage() {
  const { user, loading: authLoading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"login" | "forgot">("login");

  // Redirect if already logged in
  if (!authLoading && user) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      toast.error(error.message === "Invalid login credentials"
        ? "Credenciales inválidas. Verifica tu correo y contraseña."
        : error.message
      );
    }
    setLoading(false);
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      toast.error("Ingresa tu correo electrónico");
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Se envió un enlace de recuperación a tu correo");
      setMode("login");
    }
    setLoading(false);
  };

  const esLogin = mode === "login";

  return (
    <AuthLayout
      saludo="¡Hola! Entra para llevar"
      resaltado="los préstamos y la cobranza de tu empresa"
      descripcion="Préstamos, pagos, rutas y cajas en un solo lugar, con avisos por WhatsApp."
      titulo={esLogin ? "Entrar" : "Recuperar contraseña"}
      subtitulo={esLogin ? "Usa tu correo y contraseña." : "Te enviaremos un enlace de recuperación."}
    >
      <form onSubmit={esLogin ? handleLogin : handleForgotPassword} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-[13px]">Correo</Label>
          <Input id="email" type="email" autoComplete="username" className="bg-card" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>

        {esLogin && (
          <CampoContrasena id="password" label="Contraseña" autoComplete="current-password" value={password} onChange={setPassword} />
        )}

        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Cargando..." : esLogin ? "Entrar" : "Enviar enlace"}
        </Button>
      </form>

      <div className="text-center">
        <button type="button" onClick={() => setMode(esLogin ? "forgot" : "login")} className="text-sm font-semibold text-primary hover:underline">
          {esLogin ? "Olvidé mi contraseña" : "Volver a entrar"}
        </button>
      </div>

      <p className="text-center text-[13px] text-muted-foreground">
        <Link to="/registro" className="hover:text-primary hover:underline">Regístrate gratis</Link>
        {" · "}
        <Link to="/landing" className="hover:text-primary hover:underline">Conoce {MARCA.nombre}</Link>
      </p>
    </AuthLayout>
  );
}
