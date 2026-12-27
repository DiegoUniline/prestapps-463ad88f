import { IconoFace } from "@/components/IconoFace";
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/shared/Logo";
import { useAuth } from "@/contexts/AuthContext";
import { LARGO_PIN } from "@/lib/boveda";
import { ligarPin, nombreFace, pinConFace, preferirContrasena, useFaceId } from "@/lib/faceId";
import { abrirConPin } from "@/lib/sinConexion";
import { useAuthStore } from "@/stores/authStore";
import { cn } from "@/lib/utils";

/** Puntos y teclado del PIN. `alCompletar` devuelve el aviso a mostrar si no se aceptó. */
export function TecladoPin({ titulo, alCompletar }: { titulo: string; alCompletar: (pin: string) => Promise<string | void> }) {
  const [pin, setPin] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const pulsar = useCallback((t: string) => {
    if (ocupado) return;
    setAviso("");
    setPin((v) => (t === "⌫" ? v.slice(0, -1) : (v + t).slice(0, LARGO_PIN)));
  }, [ocupado]);

  useEffect(() => {
    if (pin.length < LARGO_PIN) return;
    let vivo = true;
    setOcupado(true);
    alCompletar(pin).catch(() => "No se pudo revisar el PIN. Intenta de nuevo").then((a) => {
      if (!vivo) return;
      setAviso(a || "");
      setPin("");
      setOcupado(false);
    });
    return () => { vivo = false; };
    // Solo al completar los dígitos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) pulsar(e.key); else if (e.key === "Backspace") pulsar("⌫"); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [pulsar]);

  return (
    <div className="mx-auto w-full max-w-xs text-center">
      <h1 className="text-lg font-bold">{titulo}</h1>
      <div className="my-5 flex h-4 items-center justify-center gap-3" role="status" aria-label={`${pin.length} de ${LARGO_PIN} dígitos`}>
        {ocupado ? <Loader2 className="h-5 w-5 animate-spin text-primary" /> : Array.from({ length: LARGO_PIN }, (_, i) => (
          <span key={i} className={cn("h-3.5 w-3.5 rounded-full border-2 border-primary", i < pin.length && "bg-primary")} />
        ))}
      </div>
      <p className="mb-3 min-h-5 text-[13px] text-destructive" role="alert">{aviso}</p>
      <div className="grid grid-cols-3 gap-2">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((t, i) => t ? (
          <button key={i} type="button" aria-label={t === "⌫" ? "Borrar" : t} onClick={() => pulsar(t)} className="h-16 rounded-2xl bg-muted text-2xl font-semibold active:opacity-70">{t}</button>
        ) : <span key={i} />)}
      </div>
    </div>
  );
}

/** Bloqueo de la app: el PIN abre la ruta guardada aun sin señal. */
export function PantallaPin() {
  const { signOut } = useAuth();
  const nombre = useAuthStore((s) => s.user?.email);
  const userId = useAuthStore((s) => s.user?.id);
  const conFace = useFaceId((s) => s.recordada?.userId === userId && !!s.recordada?.pin);
  const face = useCallback(async () => {
    const pin = await pinConFace();
    if (pin) await abrirConPin(pin);
  }, []);
  // Se pide sola al abrir; si se cancela quedan el botón y el teclado.
  useEffect(() => { if (conFace) void face(); }, [conFace, face]);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background px-6 py-8">
      <Logo className="h-8 w-auto" />
      <div className="w-full">
        <TecladoPin titulo="Escribe tu PIN" alCompletar={async (pin) => {
          const r = await abrirConPin(pin);
          if (r === true) { if (userId) void ligarPin(userId, pin); return; }
          if (r === 0) {
            toast.error("Demasiados intentos. Entra con tu contraseña");
            await useAuthStore.getState().signOut();
            return;
          }
          return `PIN incorrecto. ${r === 1 ? "Queda 1 intento" : `Quedan ${r} intentos`}`;
        }} />
        {conFace && (
          <button type="button" onClick={face} className="mx-auto mt-4 flex h-12 items-center gap-2 rounded-xl px-4 text-[15px] font-bold text-primary"><IconoFace className="h-5 w-5" />Usar {nombreFace()}</button>
        )}
        <p className="mt-4 truncate text-center text-xs text-muted-foreground">{nombre}</p>
      </div>
      <button type="button" onClick={() => { preferirContrasena(); void signOut(); }} className="h-11 px-4 text-[13px] font-semibold text-muted-foreground">Olvidé mi PIN, entrar con contraseña</button>
    </div>
  );
}
