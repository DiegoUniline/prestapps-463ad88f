import { IconoFace } from "@/components/IconoFace";
import { useCallback, useEffect, useState } from "react";
import { Navigate, Link, useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { MARCA } from "@/config/marca";
import { origenPublico, puente } from "@/lib/puente";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { BotonFace, QuienEs } from "@/components/FaceId";
import { abrirCandado, entrarConFaceId, nombreFace, recordar, salida, useFaceId } from "@/lib/faceId";
import { CampoContrasena } from "@/components/auth/CampoContrasena";

/** Ofrece guardar la contraseña en el llavero del equipo (iPhone lo hace solo al enviar el formulario). */
async function ofrecerGuardar(id: string, password: string) {
  const P = (window as unknown as { PasswordCredential?: new (d: { id: string; password: string }) => Credential }).PasswordCredential;
  if (P) await navigator.credentials.store(new P({ id, password })).catch(() => {});
}

export default function LoginPage() {
  const { user, loading: authLoading } = useAuth();
  const { state } = useLocation();
  const { admite, recordada } = useFaceId();
  const [conContrasena, setConContrasena] = useState(salida.conContrasena);
  // Vale para esta visita: la siguiente vez que salga vuelve el saludo.
  useEffect(() => () => { salida.conContrasena = false; }, []);
  const [email, setEmail] = useState(recordada?.email ?? "");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"login" | "forgot">("login");

  const saludar = !!recordada && admite !== false && !conContrasena && mode === "login";
  const sinSesion = !authLoading && !user;

  const conFace = useCallback(async () => {
    const r = await entrarConFaceId();
    if (r?.error) toast.error(r.error);
  }, []);
  // Al abrir la app se pide sola; quien acaba de cerrar sesión toca el botón.
  const pedirSola = saludar && !!admite && sinSesion && !salida.reciente;
  useEffect(() => { if (pedirSola) void conFace(); }, [pedirSola, conFace]);

  // Redirect if already logged in
  if (!authLoading && user) {
    // Un aviso o enlace abre su pantalla después de entrar; tras cerrar sesión puede ser otra persona.
    const de = (state as { de?: string } | null)?.de;
    return <Navigate to={de && !salida.reciente ? de : "/dashboard"} replace />;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    abrirCandado();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      toast.error(error.message === "Invalid login credentials"
        ? "Credenciales inválidas. Verifica tu correo y contraseña."
        : error.message
      );
    } else {
      void ofrecerGuardar(email, password);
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
      redirectTo: `${origenPublico()}/reset-password`,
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

  const marco = {
    saludo: "¡Hola! Entra para llevar",
    resaltado: "los préstamos y la cobranza de tu empresa",
    descripcion: "Préstamos, pagos, rutas y cajas en un solo lugar, con avisos por WhatsApp.",
  };

  if (saludar) {
    return (
      <AuthLayout {...marco}>
        <QuienEs de={recordada} className="py-4" />
        <div className="space-y-2">
          <BotonFace texto={`Entrar con ${nombreFace()}`} alTocar={conFace} />
          <Button type="button" variant="ghost" className="h-11 w-full font-semibold" onClick={() => setConContrasena(true)}>Usar mi contraseña</Button>
        </div>
        <p className="text-center">
          <button type="button" onClick={() => { recordar(null); setEmail(""); }} className="h-11 px-4 text-[13px] font-semibold text-muted-foreground hover:text-primary">No soy yo, entrar con otra cuenta</button>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      {...marco}
      titulo={esLogin ? "Entrar" : "Recuperar contraseña"}
      subtitulo={esLogin ? "Usa tu correo y contraseña." : "Te enviaremos un enlace de recuperación."}
    >
      <form onSubmit={esLogin ? handleLogin : handleForgotPassword} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-[13px]">Correo</Label>
          <Input id="email" name="username" type="email" autoComplete="username" className="bg-card" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>

        {esLogin && (
          <CampoContrasena id="password" label="Contraseña" autoComplete="current-password" value={password} onChange={setPassword} />
        )}

        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Cargando..." : esLogin ? "Entrar" : "Enviar enlace"}
        </Button>
        {esLogin && admite && (!puente() || recordada) && (
          <Button type="button" variant="outline" className="h-11 w-full gap-2" onClick={conFace}><IconoFace className="h-5 w-5" />Entrar con {nombreFace()}</Button>
        )}
      </form>

      <div className="text-center">
        <button type="button" onClick={() => setMode(esLogin ? "forgot" : "login")} className="text-sm font-semibold text-primary hover:underline">
          {esLogin ? "Olvidé mi contraseña" : "Volver a entrar"}
        </button>
      </div>

      <p className="text-center text-[13px] text-muted-foreground">
        {puente() ? <Link to="/privacidad" className="hover:text-primary hover:underline">Aviso de privacidad</Link> : (
          <>
            <Link to="/registro" className="hover:text-primary hover:underline">Regístrate gratis</Link>
            {" · "}
            <Link to="/landing" className="hover:text-primary hover:underline">Conoce {MARCA.nombre}</Link>
          </>
        )}
      </p>
    </AuthLayout>
  );
}
