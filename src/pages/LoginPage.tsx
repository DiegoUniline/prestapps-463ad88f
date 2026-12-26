import { useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Eye, EyeOff } from "lucide-react";
import logoMarca from "@/assets/logo-marca.webp";

/** Cliente → cobro en el celular → pagado. Solo decorativa. */
function Ilustracion() {
  return (
    <svg viewBox="0 0 360 180" className="w-full h-auto text-foreground" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 172h352" className="text-border" />
      <circle cx="26" cy="22" r="3" className="text-muted-foreground" fill="currentColor" stroke="none" />
      <circle cx="327" cy="36" r="3.5" className="text-warning" fill="currentColor" stroke="none" />
      {/* Ficha del cliente */}
      <rect x="18" y="44" width="86" height="106" rx="8" />
      <circle cx="61" cy="72" r="14" className="fill-muted" />
      <path d="M40 98h42M45 112h32" />
      <rect x="42" y="124" width="38" height="12" rx="4" className="fill-success/20" stroke="none" />
      <g className="text-primary" strokeDasharray="4 5"><path d="M106 96c12-10 24-10 34-3M244 86c12-12 22-13 34-8" /></g>
      {/* Celular con el cobro */}
      <rect x="142" y="8" width="100" height="164" rx="15" className="fill-card" />
      <path d="M180 19h24" />
      <text x="192" y="52" textAnchor="middle" fontSize="19" fontWeight="700" fill="currentColor" stroke="none">$1,250</text>
      <rect x="153" y="64" width="78" height="20" rx="5" /><path d="M161 74h30" className="text-muted-foreground" />
      <rect x="153" y="90" width="78" height="20" rx="5" className="fill-primary/10" /><path d="M161 100h44" className="text-primary" />
      <rect x="153" y="136" width="78" height="24" rx="12" className="fill-primary" stroke="none" />
      <path d="m184 148 6 6 11-12" className="text-primary-foreground" />
      {/* Pagado */}
      <circle cx="306" cy="84" r="24" /><path d="m295 85 8 8 15-17" className="text-success" strokeWidth="3.2" />
      <g className="text-primary"><rect x="274" y="122" width="64" height="20" rx="4" className="fill-card" />
        <text x="306" y="136" textAnchor="middle" fontSize="10" fontWeight="700" letterSpacing="1" fill="currentColor" stroke="none">PAGADO</text></g>
    </svg>
  );
}

export default function LoginPage() {
  const { user, loading: authLoading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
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
    <div className="min-h-screen flex items-center justify-center p-4 bg-[linear-gradient(155deg,hsl(345_90%_58%),hsl(345_88%_46%)_45%,hsl(345_92%_30%))]">
      <main className="w-full max-w-md md:max-w-4xl grid md:grid-cols-2 rounded-2xl overflow-hidden bg-card text-card-foreground shadow-2xl">
        <section className="hidden md:flex flex-col justify-between gap-10 p-10">
          <div className="space-y-4">
            <h1 className="text-[28px] leading-8 font-bold tracking-tight">
              ¡Hola! Entra para llevar <span className="text-primary">los préstamos y la cobranza de tu empresa</span>
            </h1>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              Préstamos, pagos, rutas y cajas en un solo lugar, con avisos por WhatsApp.
            </p>
          </div>
          <Ilustracion />
        </section>

        <section className="bg-background p-6 sm:p-10 space-y-6">
          <div className="flex items-center justify-center gap-3">
            <img src={logoMarca} alt="" width={143} height={174} className="h-12 w-auto dark:brightness-150" />
            <span className="text-3xl font-extrabold tracking-tight">PrestApp</span>
          </div>

          <div className="space-y-1">
            <h2 className="text-base font-bold">{esLogin ? "Entrar" : "Recuperar contraseña"}</h2>
            <p className="text-sm text-muted-foreground">
              {esLogin ? "Usa tu correo y contraseña." : "Te enviaremos un enlace de recuperación."}
            </p>
          </div>

          <form onSubmit={esLogin ? handleLogin : handleForgotPassword} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email" className="text-[13px]">Correo</Label>
              <Input id="email" type="email" autoComplete="username" className="bg-card" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>

            {esLogin && (
              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-[13px]">Contraseña</Label>
                <div className="relative">
                  <Input
                    id="password" type={showPassword ? "text" : "password"} autoComplete="current-password" className="bg-card pr-11"
                    value={password} onChange={(e) => setPassword(e.target.value)} required
                  />
                  <button
                    type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                    className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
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
            <Link to="/landing" className="hover:text-primary hover:underline">Conoce PrestApp</Link>
          </p>
        </section>
      </main>
    </div>
  );
}
