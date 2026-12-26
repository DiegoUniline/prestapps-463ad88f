import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCan } from "@/hooks/usePermisos";
import { rpc } from "@/lib/supabaseQuery";

interface Sugerencia { cliente_id: string; cliente: string; direccion: string | null; lat: number; lng: number; dias: number }

/** Domicilios que se pueden deducir de los cobros: alguien los revisa antes de guardarlos. */
export function UbicacionesSugeridas() {
  const puede = useCan("clientes", "editar");
  const queryClient = useQueryClient();
  const [guardando, setGuardando] = useState<string | null>(null);
  const { data = [] } = useQuery({
    queryKey: ["ubicaciones-sugeridas"],
    enabled: puede,
    queryFn: async () => {
      const { data, error } = await rpc<Sugerencia[]>("ubicaciones_sugeridas");
      if (error) throw error;
      return data ?? [];
    },
  });
  if (!puede || !data.length) return null;

  const guardar = async (s: Sugerencia) => {
    setGuardando(s.cliente_id);
    const { error } = await rpc("cliente_guardar_ubicacion", { p_cliente: s.cliente_id, p_lat: s.lat, p_lng: s.lng });
    setGuardando(null);
    if (error) { toast.error(error.message); return; }
    queryClient.setQueryData<Sugerencia[]>(["ubicaciones-sugeridas"], (l) => l?.filter((x) => x.cliente_id !== s.cliente_id));
    for (const k of ["mapa-puntos", "mapa-totales", "ruta-hoy"]) void queryClient.invalidateQueries({ queryKey: [k] });
    toast.success(`Ubicación de ${s.cliente} guardada`);
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Ubicaciones sugeridas ({data.length})</CardTitle>
        <p className="text-[13px] text-muted-foreground">Clientes sin ubicación a los que se les ha cobrado varios días en el mismo punto. Revisa el mapa antes de guardar.</p>
      </CardHeader>
      <CardContent className="max-h-80 divide-y divide-border/60 overflow-y-auto">
        {data.map((s) => (
          <div key={s.cliente_id} className="flex flex-wrap items-center gap-2 py-2.5">
            <div className="min-w-0 flex-1 basis-48"><p className="truncate text-sm font-medium">{s.cliente}</p>
              <p className="truncate text-xs text-muted-foreground">Cobros en {s.dias} días · {s.direccion || "Sin dirección"}</p></div>
            <Button variant="outline" size="sm" asChild><a href={`https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`} target="_blank" rel="noreferrer">Ver punto</a></Button>
            <Button size="sm" disabled={guardando === s.cliente_id} onClick={() => guardar(s)}>Guardar</Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
