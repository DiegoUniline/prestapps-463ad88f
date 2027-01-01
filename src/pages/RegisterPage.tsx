import { useState, useMemo } from "react";
import { useNavigate, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { errorMessage } from "@/lib/utils";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { CampoContrasena } from "@/components/auth/CampoContrasena";

const COUNTRY_CODES: { code: string; label: string; flag: string; digits: number[] }[] = [
  { code: "52", label: "México", flag: "🇲🇽", digits: [10] },
  { code: "1", label: "EE.UU. / Canadá", flag: "🇺🇸", digits: [10] },
  { code: "502", label: "Guatemala", flag: "🇬🇹", digits: [8] },
  { code: "503", label: "El Salvador", flag: "🇸🇻", digits: [8] },
  { code: "504", label: "Honduras", flag: "🇭🇳", digits: [8] },
  { code: "505", label: "Nicaragua", flag: "🇳🇮", digits: [8] },
  { code: "506", label: "Costa Rica", flag: "🇨🇷", digits: [8] },
  { code: "507", label: "Panamá", flag: "🇵🇦", digits: [7, 8] },
  { code: "51", label: "Perú", flag: "🇵🇪", digits: [9] },
  { code: "57", label: "Colombia", flag: "🇨🇴", digits: [10] },
  { code: "56", label: "Chile", flag: "🇨🇱", digits: [9] },
  { code: "54", label: "Argentina", flag: "🇦🇷", digits: [10] },
  { code: "593", label: "Ecuador", flag: "🇪🇨", digits: [9, 10] },
  { code: "591", label: "Bolivia", flag: "🇧🇴", digits: [8] },
  { code: "595", label: "Paraguay", flag: "🇵🇾", digits: [9] },
  { code: "598", label: "Uruguay", flag: "🇺🇾", digits: [8, 9] },
  { code: "58", label: "Venezuela", flag: "🇻🇪", digits: [10] },
  { code: "809", label: "Rep. Dominicana", flag: "🇩🇴", digits: [10] },
  { code: "34", label: "España", flag: "🇪🇸", digits: [9] },
];

export default function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    nombre_completo: "",
    email: "",
    password: "",
    nombre_empresa: "",
    telefono: "",
    lada_pais: "52",
  });
  const [loading, setLoading] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");

  const selectedCountry = useMemo(
    () => COUNTRY_CODES.find((c) => c.code === form.lada_pais) || COUNTRY_CODES[0],
    [form.lada_pais]
  );

  const phoneDigitsOnly = form.telefono.replace(/\D/g, "");
  const isPhoneValid = !!form.telefono.trim() && selectedCountry.digits.includes(phoneDigitsOnly.length);
  const expectedDigits = selectedCountry.digits.join(" ó ");

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!form.nombre_completo || !form.email || !form.password || !form.nombre_empresa) {
      toast.error("Completa todos los campos requeridos");
      return;
    }

    if (form.password.length < 6) {
      toast.error("La contraseña debe tener al menos 6 caracteres");
      return;
    }

    if (!isPhoneValid) {
      toast.error(`El teléfono para ${selectedCountry.label} debe tener ${expectedDigits} dígitos`);
      return;
    }

    if (!otpSent) {
      setLoading(true);
      try {
        const { data, error } = await supabase.functions.invoke("register-empresa", {
          body: {
            action: "send_otp",
            directo: true,
            email: form.email.trim().toLowerCase(),
            nombre_empresa: form.nombre_empresa.trim(),
            telefono: form.telefono.trim(),
            lada_pais: form.lada_pais,
          },
        });
        if (error) {
          const ctx = (error as { context?: { text?: () => Promise<string> } }).context;
          const txt = ctx?.text ? await ctx.text() : "";
          throw new Error((() => { try { return JSON.parse(txt).error; } catch { return error.message; } })());
        }
        if (data?.error) throw new Error(data.error);
        // El servidor decide si pide código; si no, la cuenta se crea de una vez.
        if (!data?.sin_codigo) {
          setOtpSent(true);
          toast.success("Te enviamos un código por WhatsApp");
          setLoading(false);
          return;
        }
      } catch (err) {
        toast.error(errorMessage(err) || "No se pudo crear la cuenta");
        setLoading(false);
        return;
      }
    } else if (otp.trim().length !== 6) {
      toast.error("Ingresa el código de 6 dígitos");
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("register-empresa", {
        body: {
          otp: otp.trim(),
          email: form.email.trim().toLowerCase(),
          password: form.password,
          nombre_completo: form.nombre_completo.trim(),
          nombre_empresa: form.nombre_empresa.trim(),
          telefono: form.telefono.trim() || null,
          lada_pais: form.lada_pais,
        },
      });

      if (error) {
        const ctx = (error as { context?: { text?: () => Promise<string> } }).context;
        const txt = ctx?.text ? await ctx.text() : "";
        throw new Error((() => { try { return JSON.parse(txt).error; } catch { return error.message; } })());
      }
      if (data?.error) throw new Error(data.error);

      toast.success("¡Cuenta creada exitosamente! Iniciando sesión...");

      const { error: loginError } = await supabase.auth.signInWithPassword({
        email: form.email.trim().toLowerCase(),
        password: form.password,
      });

      if (loginError) {
        toast.info("Cuenta creada. Inicia sesión con tus credenciales.");
        navigate("/login");
      } else {
        navigate("/dashboard");
      }
    } catch (err) {
      toast.error(errorMessage(err) || "Error al crear la cuenta");
    } finally {
      setLoading(false);
    }
  };

  const update = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <AuthLayout
      saludo="Crea tu cuenta y lleva"
      resaltado="tu cartera de préstamos en orden"
      descripcion="7 días gratis con acceso completo, sin tarjeta de crédito."
      titulo="Crear cuenta"
      subtitulo={<>Prueba gratis por <span className="font-semibold text-primary">7 días</span>, sin tarjeta.</>}
    >
      <form onSubmit={handleRegister} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="nombre_empresa" className="text-[13px]">Nombre de tu empresa *</Label>
          <Input
            id="nombre_empresa"
            value={form.nombre_empresa}
            onChange={(e) => update("nombre_empresa", e.target.value)}
            placeholder="Mi Financiera S.A."
            className="bg-card"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="nombre_completo" className="text-[13px]">Tu nombre completo *</Label>
          <Input
            id="nombre_completo"
            value={form.nombre_completo}
            onChange={(e) => update("nombre_completo", e.target.value)}
            placeholder="Juan Pérez"
            className="bg-card"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-[13px]">Correo electrónico *</Label>
          <Input
            id="email"
            type="email"
            value={form.email}
            onChange={(e) => update("email", e.target.value)}
            placeholder="juan@miempresa.com"
            className="bg-card"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="telefono" className="text-[13px]">WhatsApp *</Label>
          <div className="flex gap-2">
            <Select value={form.lada_pais} onValueChange={(v) => update("lada_pais", v)}>
              <SelectTrigger className="w-[116px] shrink-0 bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COUNTRY_CODES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    <span className="flex items-center gap-1.5">
                      <span>{c.flag}</span>
                      <span>+{c.code}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex-1">
              <Input
                id="telefono"
                value={form.telefono}
                onChange={(e) => update("telefono", e.target.value)}
                placeholder={`${expectedDigits} dígitos`}
                className="bg-card"
                inputMode="tel"
              />
            </div>
          </div>
          {form.telefono.trim() && !isPhoneValid && (
            <p className="text-xs text-destructive">
              {selectedCountry.flag} {selectedCountry.label} requiere {expectedDigits} dígitos (tienes {phoneDigitsOnly.length})
            </p>
          )}
        </div>

        <CampoContrasena
          id="password" label="Contraseña *" autoComplete="new-password" placeholder="Mínimo 6 caracteres" minLength={6}
          value={form.password} onChange={(v) => update("password", v)}
        />

        {otpSent && (
          <div className="space-y-2 rounded-md border p-3">
            <Label htmlFor="otp" className="text-[13px]">Código de verificación</Label>
            <Input
              id="otp"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              inputMode="numeric"
              autoFocus
              className="text-center text-lg tracking-[0.5em]"
            />
            <p className="text-xs text-muted-foreground">
              Lo enviamos por WhatsApp al +{form.lada_pais} {phoneDigitsOnly}.{" "}
              <button type="button" className="text-primary underline" onClick={() => { setOtpSent(false); setOtp(""); }}>
                Cambiar número / reenviar
              </button>
            </p>
          </div>
        )}

        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Creando cuenta..." : otpSent ? "Verificar y crear cuenta" : "Crear cuenta"}
        </Button>
      </form>

      <div className="space-y-3 text-center">
        <p className="text-sm text-muted-foreground">
          ¿Ya tienes cuenta?{" "}
          <Link to="/login" className="font-semibold text-primary hover:underline">Entrar</Link>
        </p>
        <p className="text-xs text-muted-foreground">
          Al registrarte aceptas los <Link to="/terminos" className="underline">términos de servicio</Link> y el <Link to="/privacidad" className="underline">aviso de privacidad</Link>.
        </p>
      </div>
    </AuthLayout>
  );
}
