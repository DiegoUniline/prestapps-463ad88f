import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { puente } from "@/lib/puente";
import { useAuthStore } from "@/stores/authStore";

const CLAVE = "finamec-permiso-ia";
const aceptaron = (): string[] => { try { return JSON.parse(localStorage.getItem(CLAVE) || "[]"); } catch { return []; } };

/** En la app se pide permiso, una vez por persona, antes de las pantallas cuyos mensajes puede leer la IA de Google. */
export function PermisoIA({ children }: { children: ReactNode }) {
  const userId = useAuthStore((s) => s.user?.id ?? "");
  const navigate = useNavigate();
  const [listo, setListo] = useState(() => aceptaron().includes(userId));
  if (!puente() || listo) return <>{children}</>;
  const aceptar = () => {
    try { localStorage.setItem(CLAVE, JSON.stringify([...new Set([...aceptaron(), userId])])); } catch { /* sin espacio: vale por esta vez */ }
    setListo(true);
  };
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 px-4 py-10 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bot className="h-9 w-9" /></span>
      <h1 className="text-xl font-bold">Las conversaciones pueden usar inteligencia artificial</h1>
      <div className="space-y-3 rounded-2xl border bg-card p-4 text-left text-sm">
        <p>Si tu empresa activa el asistente, se envía a <b>Google Gemini</b> lo necesario para contestar: los mensajes del chat, el nombre del cliente, su saldo y sus fechas de pago.</p>
        <p>No aprueba préstamos ni cambia saldos. Tu administrador puede apagarlo cuando quiera.</p>
        <Link to="/privacidad" className="inline-flex h-11 items-center font-semibold text-primary">Leer el aviso de privacidad</Link>
      </div>
      <Button className="h-12 w-full" onClick={aceptar}>Aceptar y continuar</Button>
      <Button variant="ghost" className="h-11 w-full" onClick={() => navigate("/dashboard", { replace: true })}>Ahora no</Button>
    </div>
  );
}
