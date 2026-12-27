import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { activarAvisos, apagarAvisos, useAvisos } from "@/lib/avisos";
import { errorMessage } from "@/lib/utils";
import { useAuthStore } from "@/stores/authStore";

const NOTA: Partial<Record<ReturnType<typeof useAvisos.getState>["estado"], string>> = {
  instalar: "Para recibirlos en tu iPhone, primero instala la app desde el menú.",
  bloqueado: "El teléfono los tiene bloqueados. Permítelos en los ajustes de FINAMEC.",
};

/** Avisos en este equipo aunque la app esté cerrada. */
export function AvisosEquipo() {
  const { user } = useAuth();
  const cobrador = useAuthStore((s) => s.role) === "cobrador";
  const { estado, pagos } = useAvisos();
  const [ocupado, setOcupado] = useState(false);
  if (!user || estado === "cargando" || estado === "no_admite") return null;
  const hacer = async (f: () => Promise<void>) => {
    setOcupado(true);
    try { await f(); } catch (e) { toast.error(errorMessage(e)); } finally { setOcupado(false); }
  };
  const activo = estado === "activo";
  return (
    <div className="border-t px-3 py-1.5 text-sm">
      <label className="flex min-h-11 items-center justify-between gap-3">
        <span>Recibir avisos con la app cerrada</span>
        <Switch checked={activo} disabled={ocupado || !!NOTA[estado]} onCheckedChange={(si) => hacer(() => (si ? activarAvisos(user.id) : apagarAvisos(user.id)))} />
      </label>
      {NOTA[estado] && <p className="pb-1.5 text-xs text-muted-foreground">{NOTA[estado]}</p>}
      {activo && !cobrador && (
        <label className="flex min-h-11 items-center justify-between gap-3">
          <span>También cada pago recibido</span>
          <Switch checked={pagos} disabled={ocupado} onCheckedChange={(si) => hacer(() => activarAvisos(user.id, si))} />
        </label>
      )}
    </div>
  );
}
