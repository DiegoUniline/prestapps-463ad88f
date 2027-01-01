import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { BadgeCheck, Loader2, MessageCircle, Plus, QrCode, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { usePlan } from "@/hooks/usePlan";
import { puente } from "@/lib/puente";
import { supabase } from "@/integrations/supabase/client";
import { llamarFuncion } from "@/lib/funciones";
import { pedirWa, telefonoBonito, waDb } from "@/lib/mensajes";
import { ConectarQr } from "./ConectarQr";

interface Fila { id: string; numero: string | null; nombre: string | null; estado: string; plantillas: Record<string, string>; cobrador_id: string | null; principal: boolean; ia_activa: boolean; proveedor: "oficial" | "qr"; detalle: string | null }
/** Cómo se ha portado la conexión por QR en los últimos 30 días. */
interface Salud { caida: string | null; cortes: number; pct: number | null }
const NADIE = "nadie";

function Numero({ n, salud, personas, conIa, ocupado, guardar, conectar, desconectar }: {
  n: Fila; salud?: Salud; personas: { id: string; nombre: string }[]; conIa: boolean; ocupado: boolean; guardar: (n: Fila) => void; conectar: () => void; desconectar: () => void;
}) {
  const [nombre, setNombre] = useState(n.nombre ?? "");
  useEffect(() => setNombre(n.nombre ?? ""), [n.nombre]);
  const activo = n.estado === "activo", qr = n.proveedor === "qr", nuevo = n.estado === "conectando", caida = activo && !!salud?.caida;
  const pendientes = Object.values(n.plantillas ?? {}).filter((e) => e !== "APPROVED").length;
  return (
    <li className="space-y-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`h-2.5 w-2.5 rounded-full ${caida || nuevo ? "bg-amber-500" : activo ? "bg-green-600" : "bg-destructive"}`} />
        <b className="tabular-nums">{n.numero ? telefonoBonito(n.numero) : "Número sin confirmar"}</b>
        <Badge variant="outline">{qr ? "Por QR" : "Oficial"}</Badge>
        {nuevo ? <Badge variant="secondary">Falta escanear</Badge> : !activo ? <Badge variant="destructive">Desconectado</Badge> : caida && <Badge variant="secondary">Reconectando…</Badge>}
        {n.principal && <Badge>Principal</Badge>}
        <span className="flex-1" />
        {!activo && <Button size="sm" onClick={conectar} disabled={ocupado}>{nuevo ? "Terminar de conectar" : "Volver a conectar"}</Button>}
        {nuevo && <Button size="sm" variant="ghost" disabled={ocupado} onClick={desconectar}>Cancelar</Button>}
        {activo && !n.principal && <Button size="sm" variant="outline" disabled={ocupado} onClick={() => guardar({ ...n, principal: true })}>Hacer principal</Button>}
        {activo && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={ocupado} onClick={() => window.confirm(`¿Desconectar ${n.nombre || n.numero || "este número"}? Sus chats se conservan.`) && desconectar()}>Desconectar</Button>}
      </div>
      {n.detalle && !activo && <p className="text-sm text-destructive">{n.detalle}</p>}
      {activo && salud?.pct != null && <p className="text-sm text-muted-foreground"><b className="tabular-nums text-foreground">{salud.pct}%</b> en línea en los últimos 30 días{salud.cortes > 0 && ` · ${salud.cortes} ${salud.cortes === 1 ? "corte" : "cortes"}`}</p>}
      {!nuevo && <div className="grid gap-4 sm:grid-cols-2">
        <div><Label htmlFor={`nombre-${n.id}`}>Nombre</Label>
          <Input id={`nombre-${n.id}`} className="mt-1" value={nombre} maxLength={40} disabled={ocupado} onChange={(e) => setNombre(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} onBlur={() => nombre.trim() && nombre.trim() !== n.nombre && guardar({ ...n, nombre: nombre.trim() })} /></div>
        <div><Label htmlFor={`quien-${n.id}`}>Quién lo atiende</Label>
          <Select value={n.cobrador_id ?? NADIE} disabled={ocupado} onValueChange={(v) => guardar({ ...n, cobrador_id: v === NADIE ? null : v })}>
            <SelectTrigger id={`quien-${n.id}`} className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={NADIE}>La oficina</SelectItem>{personas.map((p) => <SelectItem key={p.id} value={p.id}>{p.nombre}</SelectItem>)}</SelectContent>
          </Select></div>
      </div>}
      {conIa && !nuevo && <label className="flex items-center justify-between gap-3 text-sm">El asistente contesta en este número<Switch checked={n.ia_activa} disabled={ocupado} onCheckedChange={(v) => guardar({ ...n, ia_activa: v })} /></label>}
      {!qr && activo && pendientes > 0 && <p className="text-xs text-muted-foreground">Meta está revisando {pendientes} {pendientes === 1 ? "plantilla" : "plantillas"}. Mientras tanto solo se puede escribir a quien mandó mensaje en las últimas 24 horas.</p>}
    </li>
  );
}

/** Números de WhatsApp de la empresa: cada uno puede ser de un cobrador. */
export function NumerosCard({ conIa }: { conIa: boolean }) {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: numeros, isLoading, isError, refetch } = useQuery({
    queryKey: ["wa", "numeros", empresaId], enabled: !!empresaId,
    queryFn: async () => { const { data, error } = await waDb.from("wa_numeros").select("id, numero, nombre, estado, plantillas, cobrador_id, principal, ia_activa, proveedor, detalle").eq("empresa_id", empresaId).eq("sistema", false).order("principal", { ascending: false }).order("created_at"); if (error) throw error; return data as Fila[]; },
  });
  const [pregunta, setPregunta] = useState(false);
  const [qr, setQr] = useState<{ id?: string; numero?: string | null } | null>(null);
  const hayQr = !!numeros?.some((n) => n.proveedor === "qr" && n.estado === "activo");
  const { data: salud } = useQuery({ queryKey: ["wa", "salud", empresaId], enabled: hayQr, refetchInterval: 60_000, queryFn: () => pedirWa<Record<string, Salud>>("wa_salud") });
  const { data: personas = [] } = useQuery({
    queryKey: ["wa", "equipo", empresaId], enabled: !!empresaId, staleTime: 10 * 60_000,
    queryFn: async () => { const { data, error } = await supabase.from("profiles").select("id, nombre_completo").eq("empresa_id", empresaId).eq("activo", true).order("nombre_completo"); if (error) throw error; return data.map((p) => ({ id: p.id, nombre: p.nombre_completo ?? "" })); },
  });
  const refrescar = () => Promise.all([qc.invalidateQueries({ queryKey: ["wa"] }), qc.invalidateQueries({ queryKey: ["hades-config", empresaId] })]);
  const conexion = useMutation({
    mutationFn: (a: { action: "enlace" | "sincronizar" | "desconectar"; numero_id?: string }) => llamarFuncion<{ url?: string }>("hades-conexion", { ...a, canal: "whatsapp", ruta: "/whatsapp?hades=listo" }),
    onSuccess: async (r, a) => { if (r.url) { window.location.assign(r.url); return; } await refrescar(); toast.success(a.action === "desconectar" ? "Número desconectado" : "Números actualizados"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const quitarQr = useMutation({
    mutationFn: (numero_id: string) => llamarFuncion("evolution-conexion", { action: "desconectar", numero_id }),
    onSuccess: async () => { await refrescar(); toast.success("Listo"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const guardar = useMutation({
    mutationFn: (n: Fila) => pedirWa("wa_numero_guardar", { p_id: n.id, p_nombre: n.nombre, p_cobrador: n.cobrador_id, p_principal: n.principal, p_ia: n.ia_activa }),
    onSuccess: async () => { await refrescar(); toast.success("Guardado"); },
    onError: (e: Error) => { toast.error(e.message); void refetch(); },
  });
  // Al volver de conectar se lee el estado una vez.
  const { mutate } = conexion;
  const leido = useRef(false);
  useEffect(() => {
    if (params.get("hades") !== "listo" || leido.current) return;
    leido.current = true;
    mutate({ action: "sincronizar" });
    setParams((p) => { p.delete("hades"); p.delete("conexion_id"); return p; }, { replace: true });
  }, [params, setParams, mutate]);
  const { incluye } = usePlan();
  const lleno = !incluye("numeros") && !!numeros?.some((n) => n.estado !== "desconectado");
  const ocupado = conexion.isPending || guardar.isPending || quitarQr.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-5 w-5 text-primary" />Números de WhatsApp</CardTitle>
        <CardDescription>Conecta los que necesites y asigna cada uno a un cobrador. Los recibos y avisos de sus clientes salen de su número; los demás, del principal.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? <Skeleton className="h-32 w-full" /> : isError ? <p className="text-sm">No se pudieron cargar los números. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>
          : !!numeros?.length && <ul className="space-y-3">{numeros.map((n) => <Numero key={n.id} n={n} salud={salud?.[n.id]} personas={personas} conIa={conIa} ocupado={ocupado} guardar={guardar.mutate} conectar={() => (n.proveedor === "qr" ? setQr({ id: n.id, numero: n.numero }) : mutate({ action: "enlace" }))} desconectar={() => (n.proveedor === "qr" ? quitarQr.mutate(n.id) : mutate({ action: "desconectar", numero_id: n.id }))} />)}</ul>}
        <div className="flex flex-wrap gap-2">
          {!lleno && <Button onClick={() => setPregunta(true)} disabled={ocupado}>{conexion.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}{numeros?.length ? "Agregar número" : "Conectar WhatsApp"}</Button>}
          {numeros?.some((n) => n.proveedor === "oficial") && <Button variant="outline" onClick={() => mutate({ action: "sincronizar" })} disabled={ocupado}><RefreshCw className="mr-2 h-4 w-4" />Actualizar estado</Button>}
        </div>
        {lleno && !puente() && <p className="text-sm text-muted-foreground">Tu plan incluye un número. Con el plan Total cada cobrador tiene el suyo. <Link to="/mi-suscripcion" className="font-semibold text-primary">Ver planes</Link></p>}
        {pregunta && (
          <Dialog open onOpenChange={setPregunta}>
            <DialogContent className="max-w-lg">
              <DialogHeader><DialogTitle>¿Cómo quieres conectar tu WhatsApp?</DialogTitle><DialogDescription>Puedes tener de los dos al mismo tiempo.</DialogDescription></DialogHeader>
              <div className="grid gap-3">
                <button type="button" onClick={() => { setPregunta(false); mutate({ action: "enlace" }); }} className="flex gap-3 rounded-xl border p-4 text-left hover:border-primary">
                  <BadgeCheck className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
                  <span><b className="block">Oficial de Meta</b><span className="text-sm text-muted-foreground">No depende de un celular y es el más seguro para mandar muchos mensajes. Pide registro en Meta y plantillas aprobadas para escribir primero.</span></span>
                </button>
                <button type="button" onClick={() => { setPregunta(false); setQr({}); }} className="flex gap-3 rounded-xl border p-4 text-left hover:border-primary">
                  <QrCode className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
                  <span><b className="block">Por QR, con tu celular</b><span className="text-sm text-muted-foreground">Listo en un minuto y sin plantillas. No es oficial: WhatsApp puede bloquear el número si manda muchos mensajes a gente que no lo tiene guardado.</span></span>
                </button>
              </div>
            </DialogContent>
          </Dialog>
        )}
        {qr && <ConectarQr numeroId={qr.id} telefono={qr.numero} cerrar={(ok) => { setQr(null); void refrescar(); if (ok) toast.success("WhatsApp conectado"); }} />}
      </CardContent>
    </Card>
  );
}
