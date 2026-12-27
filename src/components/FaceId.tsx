import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { IconoFace } from "@/components/IconoFace";
import { Logo } from "@/components/shared/Logo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { supabase } from "@/integrations/supabase/client";
import { abrirCandado, activarFaceId, desbloquear, nombreFace, pedirAlAbrir, preferirContrasena, quitarFaceId, recordar, useFaceId, type Recordada } from "@/lib/faceId";
import { puente } from "@/lib/puente";
import { nombreEquipo } from "@/lib/sinConexion";
import { cn, fmtDateTime } from "@/lib/utils";

const useHoja = create<{ abierta: boolean }>(() => ({ abierta: false }));
export const abrirFaceId = () => useHoja.setState({ abierta: true });

const DESPUES = "finamec-face-despues";
const DIAS_30 = 30 * 86_400_000;

const primerNombre = (r: Recordada | null) => (r?.nombre || r?.email || "").trim().split(/[\s@]/)[0];

/** Saludo de la persona recordada en este equipo. */
export function QuienEs({ de, className }: { de: Recordada; className?: string }) {
  const iniciales = (de.nombre || de.email).split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  return (
    <div className={cn("text-center", className)}>
      <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-primary text-2xl font-bold text-primary-foreground" aria-hidden="true">{iniciales}</span>
      <h1 className="mt-4 text-2xl font-bold tracking-tight">Hola, {primerNombre(de)}</h1>
      <p className="mt-1 truncate text-[13px] text-muted-foreground">{de.email}</p>
    </div>
  );
}

export function BotonFace({ texto, alTocar }: { texto: string; alTocar: () => Promise<void> }) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <Button type="button" className="h-14 w-full gap-3 rounded-2xl text-base font-bold" disabled={ocupado} onClick={async () => { setOcupado(true); try { await alTocar(); } finally { setOcupado(false); } }}>
      {ocupado ? <Loader2 className="h-6 w-6 animate-spin" /> : <IconoFace className="h-6 w-6" />}{texto}
    </Button>
  );
}

/** Candado al abrir la app con la sesión viva. */
export function PantallaFace() {
  const { signOut } = useAuth();
  const quien = useFaceId((s) => s.recordada);
  const [aviso, setAviso] = useState(false);
  const abrir = useCallback(async () => {
    setAviso(false);
    if (await desbloquear()) abrirCandado(); else setAviso(true);
  }, []);
  useEffect(() => { void abrir(); }, [abrir]);
  if (!quien) return null;
  return (
    <div className="flex min-h-dvh flex-col items-center justify-between gap-8 bg-background px-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-[calc(3rem+env(safe-area-inset-top))]">
      <Logo className="h-8 w-auto" />
      <QuienEs de={quien} />
      <div className="w-full max-w-sm space-y-2 text-center">
        <p role="alert" className="min-h-5 text-[13px] text-muted-foreground">{aviso ? "No se reconoció. Toca el botón para intentar otra vez." : ""}</p>
        <BotonFace texto={`Entrar con ${nombreFace()}`} alTocar={abrir} />
        <button type="button" onClick={() => { preferirContrasena(); void signOut(); }} className="h-11 px-4 text-sm font-semibold text-muted-foreground">Usar mi contraseña</button>
      </div>
    </div>
  );
}

function useActivar(alListo?: () => void) {
  const { user } = useAuth();
  return async () => {
    if (!user) return;
    const { data } = await supabase.from("profiles").select("nombre_completo").eq("id", user.id).maybeSingle();
    const r = await activarFaceId({ userId: user.id, email: user.email ?? "", nombre: data?.nombre_completo || user.email || "" }, nombreEquipo());
    if (!r) { toast.info("No se activó. Puedes intentarlo cuando quieras"); return; }
    if (r.error) { toast.error(r.error); return; }
    toast.success(`Listo. Ya entras con ${nombreFace()}`);
    alListo?.();
  };
}

/** Invitación (una vez cada 30 días en el teléfono) y ajustes desde el menú. */
export function FaceIdHoja() {
  const { user } = useAuth();
  const movil = useIsMobile();
  const { abierta } = useHoja();
  const { admite, recordada } = useFaceId();
  const activa = recordada?.userId === user?.id;

  useEffect(() => {
    if (!admite || activa || !movil) return;
    let reciente = true;
    try { reciente = Date.now() - Number(localStorage.getItem(DESPUES) || 0) < DIAS_30; } catch { /* sin almacenamiento: no se insiste */ }
    if (reciente) return;
    const t = setTimeout(abrirFaceId, 1500);
    return () => clearTimeout(t);
  }, [admite, activa, movil]);

  const cerrar = () => {
    useHoja.setState({ abierta: false });
    try { localStorage.setItem(DESPUES, String(Date.now())); } catch { /* sin espacio */ }
  };
  const activar = useActivar(cerrar);
  const nombre = nombreFace();

  return (
    <Dialog open={abierta && !!admite} onOpenChange={(o) => { if (!o) cerrar(); }}>
      <DialogContent className="max-w-[min(26rem,calc(100vw-2rem))] rounded-2xl">
        {activa ? (
          <>
            <DialogHeader className="text-left"><DialogTitle>Entrar con {nombre}</DialogTitle><DialogDescription>Activo en este equipo.</DialogDescription></DialogHeader>
            <Ajustes />
          </>
        ) : (
          <>
            <DialogHeader className="items-center text-center sm:text-center">
              <span className="mb-2 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary"><IconoFace className="h-9 w-9" /></span>
              <DialogTitle className="text-xl">Entra con {nombre}</DialogTitle>
              <DialogDescription className="text-[15px]">Sin escribir tu contraseña cada vez.</DialogDescription>
            </DialogHeader>
            <p className="flex gap-3 rounded-xl bg-muted p-3 text-[13px]"><ShieldCheck className="h-5 w-5 shrink-0 text-success" />Tu rostro y tu huella no salen de este equipo. FINAMEC nunca los recibe.</p>
            <BotonFace texto={`Activar ${nombre}`} alTocar={activar} />
            <button type="button" onClick={cerrar} className="h-11 text-sm font-semibold text-muted-foreground">Ahora no</button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Ajustes() {
  const queryClient = useQueryClient();
  const recordada = useFaceId((s) => s.recordada);
  const enApp = !!puente();
  const { data = [], isLoading } = useQuery({
    enabled: !enApp,
    queryKey: ["llaves-acceso", recordada?.userId, recordada?.credencial],
    queryFn: async () => {
      const { data, error } = await supabase.auth.passkey.list();
      if (error) throw error;
      return data ?? [];
    },
  });
  if (!recordada) return null;
  const quitar = async (id: string | null, donde: string) => {
    if (!confirm(`Ya no se podrá entrar así en ${donde}. ¿Quitar?`)) return;
    if (!(await quitarFaceId(id))) { toast.error("No se pudo quitar. Revisa tu conexión"); return; }
    toast.success("Quitado");
    void queryClient.invalidateQueries({ queryKey: ["llaves-acceso"] });
  };
  return (
    <div className="space-y-1">
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span>Pedirlo al abrir la app<span className="block text-xs text-muted-foreground">También después de 5 minutos sin usarla</span></span>
        <Switch checked={recordada.pedir} onCheckedChange={pedirAlAbrir} />
      </label>
      {enApp && (
        <Button type="button" variant="ghost" className="h-11 w-full text-destructive" onClick={() => { if (!confirm("La próxima vez entrarás con tu contraseña. ¿Quitar?")) return; recordar(null); void puente()?.sesion.acomodar(); toast.success("Quitado"); }}>Quitar de este {puente()?.equipo}</Button>
      )}
      {isLoading && <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />}
      <ul className="divide-y divide-border/60">
        {data.map((l) => {
          const este = l.id === recordada.passkeyId;
          const nombre = l.friendly_name || "Equipo";
          return (
            <li key={l.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{nombre}{este && <span className="text-success"> · este equipo</span>}</p>
                <p className="text-xs text-muted-foreground">{l.last_used_at ? `Último uso ${fmtDateTime(l.last_used_at)}` : `Activado ${fmtDateTime(l.created_at)}`}</p>
              </div>
              <Button type="button" variant="ghost" size="sm" className="h-11 text-destructive" onClick={() => quitar(l.id, nombre)}>Quitar</Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Lo mismo dentro del perfil del cobrador. */
export function FaceIdAjuste() {
  const { user } = useAuth();
  const { admite, recordada } = useFaceId();
  if (!admite) return null;
  const activa = recordada?.userId === user?.id;
  return (
    <section className="rounded-2xl border border-border/70 bg-card p-4">
      <h2 className="text-sm font-bold">Entrar con {nombreFace()}</h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">{activa ? "Activo en este teléfono." : "Entra sin escribir tu contraseña."}</p>
      <button type="button" onClick={abrirFaceId} className="mt-3 h-11 w-full rounded-xl bg-muted text-sm font-semibold">{activa ? "Ver ajustes" : "Activar"}</button>
    </section>
  );
}
