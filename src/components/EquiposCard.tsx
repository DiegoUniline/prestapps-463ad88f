import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { rpc } from "@/lib/supabaseQuery";
import { useAuthStore } from "@/stores/authStore";
import { useEmpresaStore } from "@/stores/empresaStore";
import { fmtDateTime } from "@/lib/utils";

interface EquipoUso { id: string; usuarioId: string; usuario: string; nombre: string; pendientes: number; bloqueado: boolean; visto: string }

/** Teléfonos y computadoras con sesión: aquí se bloquea uno perdido o robado. */
export function EquiposCard() {
  const queryClient = useQueryClient();
  const esAdmin = useAuthStore((s) => s.role === "admin");
  const empresaId = useEmpresaStore((s) => s.empresaId);
  const { data = [] } = useQuery({
    queryKey: ["equipos", empresaId],
    enabled: esAdmin,
    queryFn: async () => {
      const { data, error } = await rpc<EquipoUso[]>("dispositivos_lista");
      if (error) throw error;
      return data ?? [];
    },
  });
  if (!esAdmin || !data.length) return null;

  const bloquear = async (e: EquipoUso) => {
    if (!e.bloqueado && !confirm(`Se cerrará la sesión de ${e.usuario} en ${e.nombre} y se borrará la ruta guardada cuando se conecte.${e.pendientes ? ` Tiene ${e.pendientes} registros sin subir que no se enviarán mientras esté bloqueado.` : ""} ¿Bloquear?`)) return;
    const { error } = await rpc("dispositivo_bloquear", { p_id: e.id, p_usuario: e.usuarioId, p_bloquear: !e.bloqueado });
    if (error) { toast.error(error.message); return; }
    toast.success(e.bloqueado ? "Equipo desbloqueado" : "Equipo bloqueado");
    void queryClient.invalidateQueries({ queryKey: ["equipos"] });
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Equipos</CardTitle>
        <p className="text-[13px] text-muted-foreground">Teléfonos y computadoras donde se ha iniciado sesión. Bloquea el que se pierda.</p>
      </CardHeader>
      <CardContent className="divide-y divide-border/60">
        {data.map((e) => (
          <div key={`${e.id}:${e.usuarioId}`} className="flex flex-wrap items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1 basis-48">
              <p className="truncate text-sm font-medium">{e.usuario} · {e.nombre}</p>
              <p className="text-xs text-muted-foreground">Último uso {fmtDateTime(e.visto)}
                {e.pendientes > 0 && <span className="font-semibold text-destructive"> · {e.pendientes} sin subir</span>}</p>
            </div>
            <Button variant={e.bloqueado ? "outline" : "ghost"} size="sm" className={e.bloqueado ? "" : "text-destructive"} onClick={() => bloquear(e)}>{e.bloqueado ? "Desbloquear" : "Bloquear"}</Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
