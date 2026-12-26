import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CreditCard, Loader2, MessageCircle, RefreshCw } from "lucide-react";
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

const TEXTOS = {
  whatsapp: {
    titulo: "WhatsApp oficial",
    descripcion: "Conecta tu número para enviar comprobantes, recordatorios y links de pago desde la cuenta oficial de tu empresa.",
    conectar: "Conectar WhatsApp",
    ruta: "/whatsapp?hades=listo",
    Icono: MessageCircle,
  },
  stripe: {
    titulo: "Links de pago",
    descripcion: "Conecta tu Stripe para que tus clientes paguen su cuota con un link. El dinero llega a tu cuenta y el pago se registra solo.",
    conectar: "Conectar Stripe",
    ruta: "/configuracion?tab=stripe&hades=listo",
    Icono: CreditCard,
  },
};

type Accion = { action: "enlace" | "sincronizar" | "desconectar" | "caja"; caja_id?: string };

export function HadesConexionCard({ canal }: { canal: "whatsapp" | "stripe" }) {
  const { empresaId } = useEmpresa();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: cfg, isLoading } = useHadesConfig();
  const { titulo, descripcion, conectar, ruta, Icono } = TEXTOS[canal];

  const id = canal === "stripe" ? cfg?.stripe_conexion_id : cfg?.wa_conexion_id;
  const activo = (canal === "stripe" ? cfg?.stripe_estado : cfg?.wa_estado) === "activo";
  const pendientes = Object.values((cfg?.plantillas ?? {}) as Record<string, string>).filter((e) => e !== "APPROVED").length;

  const { data: cajas } = useQuery({
    queryKey: ["cajas-select", empresaId],
    enabled: canal === "stripe" && !!id,
    queryFn: async () => (await supabase.from("cajas").select("id, nombre").eq("empresa_id", empresaId).order("nombre")).data ?? [],
  });

  const accion = useMutation({
    mutationFn: (a: Accion) => llamarFuncion<{ url?: string }>("hades-conexion", { ...a, canal, ruta }),
    onSuccess: async (r, a) => {
      if (r.url) { window.location.assign(r.url); return; }
      await queryClient.invalidateQueries({ queryKey: ["hades-config", empresaId] });
      if (canal === "whatsapp") queryClient.invalidateQueries({ queryKey: ["whatsapp-config", empresaId] });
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
          <Icono className="h-5 w-5 text-primary" /> {titulo}
          {id && <Badge variant={activo ? "default" : "destructive"}>{activo ? "Conectado" : "Sin conexión"}</Badge>}
        </CardTitle>
        <CardDescription>{id && canal === "whatsapp" && cfg?.wa_numero ? cfg.wa_numero : descripcion}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {activo && canal === "whatsapp" && pendientes > 0 && (
          <p className="text-sm text-muted-foreground">
            Meta está revisando {pendientes} plantillas. Mientras tanto solo se puede escribir a clientes que te mandaron mensaje en las últimas 24 horas.
          </p>
        )}
        {id && canal === "stripe" && (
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
              {ocupado ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Icono className="h-4 w-4 mr-2" />}
              {id ? "Volver a conectar" : conectar}
            </Button>
          )}
          {id && (
            <>
              <Button variant="outline" onClick={() => accion.mutate({ action: "sincronizar" })} disabled={ocupado}>
                <RefreshCw className="h-4 w-4 mr-2" /> Actualizar estado
              </Button>
              <Button
                variant="ghost" className="text-destructive hover:text-destructive" disabled={ocupado}
                onClick={() => window.confirm(`¿Desconectar ${canal === "stripe" ? "Stripe" : "WhatsApp"}?`) && accion.mutate({ action: "desconectar" })}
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
