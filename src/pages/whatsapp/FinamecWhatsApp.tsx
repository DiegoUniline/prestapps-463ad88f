import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Loader2, MessageCircle, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { MARCA } from "@/config/marca";
import { telefonoBonito } from "@/lib/mensajes";

interface Datos {
  disponible: boolean; numero: string | null; estado: string | null; avisos_a: string; codigo: string | null;
  avisos: { tipo: string; titulo: string; texto: string; estado: string | null }[];
}
type Pedir = <T = unknown>(accion: string, metodo?: "GET" | "POST", cuerpo?: Record<string, unknown>) => Promise<T>;

function Estado({ e }: { e: string | null }) {
  if (e === "APPROVED") return <Badge className="bg-green-700 text-white hover:bg-green-700">Aprobado</Badge>;
  if (e === "REJECTED") return <Badge variant="destructive">Rechazado por Meta</Badge>;
  if (e === "ERROR" || e === "PAUSED" || e === "DISABLED") return <Badge variant="destructive">{e === "ERROR" ? "No se pudo pedir" : "Detenido por Meta"}</Badge>;
  return <Badge variant="secondary">{e ? "En revisión" : "Sin pedir"}</Badge>;
}

/** El número oficial con el que FINAMEC le escribe a las empresas, y los avisos que manda. */
export function FinamecWhatsApp({ pedir }: { pedir: Pedir }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["sa-wa-sistema"], queryFn: () => pedir<Datos>("wa-sistema") });
  const accion = useMutation({
    mutationFn: (a: { accion: "enlace" | "sincronizar" | "desconectar" | "prueba" | "avisos"; cuerpo?: Record<string, unknown>; listo: string }) => pedir<{ url?: string }>(`wa-sistema-${a.accion}`, "POST", a.cuerpo ?? {}),
    onSuccess: async (r, a) => {
      if (r.url) { window.location.assign(r.url); return; }
      await Promise.all([qc.invalidateQueries({ queryKey: ["sa-wa-sistema"] }), qc.invalidateQueries({ queryKey: ["sa-whatsapp-logs"] })]);
      toast.success(a.listo);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const { mutate, isPending: ocupado } = accion;
  // Al volver de conectar se lee el estado una vez.
  const leido = useRef(false);
  useEffect(() => {
    if (params.get("hades") !== "listo" || leido.current) return;
    leido.current = true;
    mutate({ accion: "sincronizar", listo: "Conexión actualizada" });
    setParams((p) => { p.delete("hades"); p.delete("conexion_id"); return p; }, { replace: true });
  }, [params, setParams, mutate]);
  const [tel, setTel] = useState("");
  const guardado = (data?.avisos_a ?? "").replace(/^52(?=\d{10}$)/, "");
  useEffect(() => setTel(guardado), [guardado]);

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) return <p className="text-sm">No se pudo cargar el WhatsApp de {MARCA.nombre}. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>;
  const activo = data.estado === "activo";
  const conectar = () => mutate({ accion: "enlace", listo: "" });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-5 w-5 text-primary" />WhatsApp de {MARCA.nombre}</CardTitle>
          <CardDescription>El número oficial con el que {MARCA.nombre} le escribe a tus empresas. Si contestan, sus mensajes llegan a Mensajes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {!data.disponible ? <p className="text-sm text-destructive">Falta la llave de Hades en el servidor.</p> : (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
              <span className={`h-2.5 w-2.5 rounded-full ${activo ? "bg-green-600" : "bg-destructive"}`} />
              <b className="tabular-nums">{data.numero ? telefonoBonito(data.numero.replace(/^521(?=\d{10}$)/, "52")) : activo ? "Número sin confirmar" : "Sin número"}</b>
              <Badge variant="outline">{activo ? "Conectado" : data.estado ? "Desconectado" : "Sin conectar"}</Badge>
              <span className="flex-1" />
              {!activo && <Button onClick={conectar} disabled={ocupado}>{ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{data.estado ? "Volver a conectar" : "Conectar WhatsApp"}</Button>}
              <Button variant="outline" onClick={() => mutate({ accion: "sincronizar", listo: "Estado actualizado" })} disabled={ocupado}><RefreshCw className="mr-2 h-4 w-4" />Actualizar estado</Button>
              {activo && <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={ocupado} onClick={() => window.confirm(`¿Desconectar el WhatsApp de ${MARCA.nombre}? Los avisos saldrán solo por correo.`) && mutate({ accion: "desconectar", listo: "Número desconectado" })}>Desconectar</Button>}
            </div>
          )}
          {!activo && <p className="text-sm text-muted-foreground">Mientras no haya número conectado, los avisos salen solo por correo.</p>}
          <form className="max-w-sm" onSubmit={(e) => { e.preventDefault(); mutate({ accion: "avisos", cuerpo: { telefono: tel }, listo: "Teléfono guardado" }); }}>
            <Label htmlFor="avisos-a">Tu teléfono para recibir avisos</Label>
            <div className="mt-1 flex gap-2">
              <Input id="avisos-a" type="tel" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} />
              <Button type="submit" variant="outline" disabled={ocupado || !tel.trim() || tel === guardado}>Guardar</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Avisos que se mandan solos</CardTitle>
          <CardDescription>Salen por correo y por WhatsApp. Meta revisa cada texto de WhatsApp antes de dejarlo salir.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-3 md:grid-cols-2">
            {data.avisos.map((a) => (
              <li key={a.tipo} className="flex flex-col rounded-xl border p-4">
                <div className="flex flex-wrap items-center gap-2"><b className="text-sm">{a.titulo}</b><span className="flex-1" /><Estado e={a.estado} /></div>
                <p className="mt-3 flex-1 whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-sm">{a.texto}</p>
                {activo && a.estado === "APPROVED" && <Button size="sm" variant="outline" className="mt-3 self-start" disabled={ocupado} onClick={() => mutate({ accion: "prueba", cuerpo: { tipo: a.tipo }, listo: "Prueba enviada a tu teléfono" })}><Send className="mr-2 h-4 w-4" />Mandarme una prueba</Button>}
              </li>
            ))}
            <li className="flex flex-col rounded-xl border p-4">
              <div className="flex flex-wrap items-center gap-2"><b className="text-sm">Código para entrar</b><span className="flex-1" /><Estado e={data.codigo} /></div>
              <p className="mt-3 flex-1 rounded-lg bg-muted/60 p-3 text-sm">Para la app del cliente y el registro. El texto lo pone WhatsApp, con botón para copiar el código. Solo sale por WhatsApp.</p>
            </li>
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
