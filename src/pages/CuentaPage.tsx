import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Loader2, LogOut, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FaceIdAjuste } from "@/components/FaceId";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useCurrentUserRole } from "@/hooks/useCurrentUserRole";
import { useCola } from "@/lib/cola";
import { recordar } from "@/lib/faceId";
import { puente } from "@/lib/puente";
import { rpc } from "@/lib/supabaseQuery";
import { errorMessage } from "@/lib/utils";

const PALABRA = "ELIMINAR";

function Eliminar({ admin }: { admin: boolean }) {
  const { signOut } = useAuth();
  const pendientes = useCola((s) => s.items.length);
  const [abierta, setAbierta] = useState(false);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const listo = texto.trim().toUpperCase() === PALABRA;
  const eliminar = async () => {
    setOcupado(true);
    try {
      const { error } = await rpc("eliminar_mi_cuenta", { p_confirmacion: PALABRA });
      if (error) throw error;
      recordar(null);
      await signOut();
      toast.success("Tu cuenta se eliminó");
    } catch (e) {
      toast.error(errorMessage(e));
      setOcupado(false);
    }
  };
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm font-semibold text-destructive"><Trash2 className="h-4 w-4" />Eliminar mi cuenta</button>
      <Dialog open={abierta} onOpenChange={(o) => { if (!ocupado) { setAbierta(o); setTexto(""); } }}>
        <DialogContent className="max-w-[min(26rem,calc(100vw-2rem))] rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle>Eliminar mi cuenta</DialogTitle>
            <DialogDescription>No se puede deshacer.</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            <li>Se borran tu nombre, correo, teléfono y foto, y ya no podrás entrar.</li>
            <li>Los préstamos y pagos que registraste se quedan en tu empresa, sin tus datos.</li>
            {admin && <li><b>Si eres el único administrador, la empresa se cierra y nadie de tu equipo podrá entrar.</b></li>}
          </ul>
          {pendientes > 0
            ? <p role="alert" className="rounded-xl bg-muted p-3 text-sm">Tienes {pendientes === 1 ? "1 registro" : `${pendientes} registros`} sin subir. Conéctate y espera a que suban.</p>
            : (
              <>
                <label className="space-y-1.5 text-sm"><span>Escribe {PALABRA} para confirmar</span><Input value={texto} onChange={(e) => setTexto(e.target.value)} autoCapitalize="characters" autoComplete="off" autoCorrect="off" /></label>
                <Button type="button" variant="destructive" className="h-11 w-full" disabled={!listo || ocupado} onClick={() => void eliminar()}>{ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Eliminar mi cuenta</Button>
              </>
            )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function CuentaPage() {
  const { user, signOut } = useAuth();
  const { role } = useCurrentUserRole();
  const [version, setVersion] = useState("");
  useEffect(() => { void puente()?.version().then(setVersion, () => {}); }, []);
  const enlaces = [["/soporte", "Ayuda y soporte"], ["/privacidad", "Aviso de privacidad"], ["/terminos", "Términos de servicio"]];
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Mi cuenta</h1>
        <p className="truncate text-sm text-muted-foreground">{user?.email}</p>
      </div>
      <FaceIdAjuste />
      <nav className="divide-y rounded-2xl border border-border/70 bg-card">
        {enlaces.map(([a, t]) => <Link key={a} to={a} className="flex min-h-12 items-center justify-between px-4 text-sm font-semibold">{t}<ChevronRight className="h-4 w-4 text-muted-foreground" /></Link>)}
      </nav>
      <div className="divide-y rounded-2xl border border-border/70 bg-card">
        <button type="button" onClick={() => void signOut()} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm font-semibold"><LogOut className="h-4 w-4" />Cerrar sesión</button>
        <Eliminar admin={role === "admin"} />
      </div>
      {version && <p className="text-center text-xs text-muted-foreground">Versión {version}</p>}
    </div>
  );
}
