import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CreditCard, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useHadesConfig } from "@/hooks/useHadesConfig";
import { llamarFuncion } from "@/lib/funciones";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Accion = { action: "enlace" | "sincronizar" | "desconectar" | "caja"; caja_id?: string };

export function StripeConexionCard() {
  const { empresaId } = useEmpresa();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: cfg, isLoading } = useHadesConfig();
  const id = cfg?.stripe_conexion_id;
  const activo = cfg?.stripe_estado === "activo";

  const { data: cajas } = useQuery({
    queryKey: ["cajas-select", empresaId],
    enabled: !!id,
    queryFn: async () => (await supabase.from("cajas").select("id, nombre").eq("empresa_id", empresaId).order("nombre")).data ?? [],
  });

  const accion = useMutation({
    mutationFn: (a: Accion) => llamarFuncion<{ url?: string }>("hades-conexion", { ...a, canal: "stripe", ruta: "/configuracion?tab=stripe&hades=listo" }),
    onSuccess: async (r, a) => {
      if (r.url) { window.location.assign(r.url); return; }
      await queryClient.invalidateQueries({ queryKey: ["hades-config", empresaId] });
      toast.success(a.action === "desconectar" ? "Cuenta desconectada" : a.action === "caja" ? "Caja guardada" : "Estado actualizado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Al volver de conectar la cuenta se lee su estado una vez.
  const { mutate } = accion;
  const leido = useRef(false);
  useEffect(() => {
    if (params.get("hades") !== "listo" || leido.current) return;
    leido.current = true;
    mutate({ action: "sincronizar" });
    setParams((p) => { p.delete("hades"); p.delete("conexion_id"); return p; }, { replace: true });
  }, [params, setParams, mutate]);

  if (isLoading) return null;
  const ocupado = accion.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-primary" /> Links de pago
          {id && <Badge variant={activo ? "default" : "destructive"}>{activo ? "Conectado" : "Sin conexión"}</Badge>}
        </CardTitle>
        <CardDescription>Conecta tu Stripe para que tus clientes paguen su cuota con un link. El dinero llega a tu cuenta y el pago se registra solo.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {id && (
          <div className="max-w-xs">
            <Label htmlFor="caja-en-linea">Caja donde entran los pagos</Label>
            <Select value={cfg?.caja_id ?? ""} onValueChange={(caja_id) => accion.mutate({ action: "caja", caja_id })} disabled={ocupado}>
              <SelectTrigger id="caja-en-linea" className="mt-1"><SelectValue placeholder="Elige una caja" /></SelectTrigger>
              <SelectContent>
                {(cajas ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!activo && (
            <Button onClick={() => accion.mutate({ action: "enlace" })} disabled={ocupado}>
              {ocupado ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <CreditCard className="h-4 w-4 mr-2" />}
              {id ? "Volver a conectar" : "Conectar Stripe"}
            </Button>
          )}
          {id && (
            <>
              <Button variant="outline" onClick={() => accion.mutate({ action: "sincronizar" })} disabled={ocupado}>
                <RefreshCw className="h-4 w-4 mr-2" /> Actualizar estado
              </Button>
              <Button
                variant="ghost" className="text-destructive hover:text-destructive" disabled={ocupado}
                onClick={() => window.confirm("¿Desconectar Stripe?") && accion.mutate({ action: "desconectar" })}
              >
                Desconectar
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
