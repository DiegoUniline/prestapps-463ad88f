import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, RotateCcw, SendHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { puente } from "@/lib/puente";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { llamarFuncion } from "@/lib/funciones";
import { pedirWa, waDb } from "@/lib/mensajes";
import { $$, cn } from "@/lib/utils";
import { Texto } from "@/pages/mensajes/Burbuja";

interface Config { contratada: boolean; limite: number; precio: number; activa: boolean; nombre: string; tono: string; informacion: string; clientes: boolean; cobradores: boolean; administracion: boolean; desconocidos: boolean }
const PUEDE = [
  ["clientes", "Clientes", "Cuánto deben, cuándo les toca, sus pagos y cómo pagar"],
  ["cobradores", "Cobradores", "A quién les falta cobrar, promesas y datos de sus clientes"],
  ["administracion", "Dueño y supervisores", "Cómo va el día, quién va atrasado y a quién conviene volver a prestar"],
  ["desconocidos", "Personas nuevas", "Información general; nunca datos de créditos"],
] as const;

function Pruebalo({ nombre }: { nombre: string }) {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const [como, setComo] = useState<"yo" | "nuevo">("yo");
  const [charla, setCharla] = useState<{ de: "contacto" | "asistente"; texto: string; pase?: string }[]>([]);
  const [texto, setTexto] = useState("");
  const fin = useRef<HTMLDivElement>(null);
  const probar = useMutation({
    mutationFn: (h: typeof charla) => llamarFuncion<{ texto: string; pase: { motivo: string } | null }>("ia-responder", { action: "probar", como, historial: h.map(({ de, texto: t }) => ({ de, texto: t })) }),
    onSuccess: (r) => { setCharla((c) => [...c, { de: "asistente", texto: r.texto, pase: r.pase?.motivo }]); void qc.invalidateQueries({ queryKey: ["wa", "ia-uso", empresaId] }); },
    onError: (e: Error) => { toast.error(e.message); setCharla((c) => { setTexto(c.at(-1)?.texto ?? ""); return c.slice(0, -1); }); },
  });
  useEffect(() => { const z = fin.current?.parentElement; if (z) z.scrollTop = z.scrollHeight; }, [charla, probar.isPending]);
  const mandar = (t: string) => { if (!t.trim() || probar.isPending) return; const h = [...charla, { de: "contacto" as const, texto: t.trim() }]; setCharla(h); setTexto(""); probar.mutate(h); };
  const ideas = como === "yo" ? ["¿Cómo vamos hoy?", "¿Quién va más atrasado?", "¿A quién conviene volver a prestar?"] : ["¿Qué necesito para un préstamo?", "¿Cuánto debe Juan Pérez?"];
  return (
    <Card className="flex h-[560px] flex-col overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2"><CardTitle className="text-base">Pruébalo</CardTitle>{charla.length > 0 && <Button variant="ghost" size="sm" onClick={() => setCharla([])}><RotateCcw className="mr-1.5 h-4 w-4" />Empezar de nuevo</Button>}</div>
        <CardDescription>No manda nada por WhatsApp. Cada respuesta cuenta en tu paquete.</CardDescription>
        <Select value={como} onValueChange={(v) => { setComo(v as typeof como); setCharla([]); }}><SelectTrigger aria-label="Preguntar como"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="yo">Preguntar como yo</SelectItem><SelectItem value="nuevo">Preguntar como persona nueva</SelectItem></SelectContent></Select>
      </CardHeader>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto border-y bg-muted/60 p-3">
        {!charla.length && <div className="flex flex-wrap gap-2 pt-2">{ideas.map((i) => <button key={i} type="button" onClick={() => mandar(i)} className="rounded-full border bg-card px-3 py-2 text-sm hover:border-primary">{i}</button>)}</div>}
        {charla.map((m, i) => (
          <div key={i} className={cn("flex", m.de === "asistente" ? "justify-start" : "justify-end")}><div className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm shadow-sm", m.de === "asistente" ? "bg-card" : "bg-pink-100 dark:bg-primary/25")}>
            {m.de === "asistente" && <b className="block text-xs text-violet-800 dark:text-violet-200">{nombre}</b>}<Texto>{m.texto}</Texto>{m.pase && <span className="mt-1 block border-t pt-1 text-xs text-amber-800 dark:text-amber-200">Le avisaría a tu equipo: {m.pase}</span>}</div></div>))}
        {probar.isPending && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Escribiendo</p>}
        <div ref={fin} />
      </div>
      <form className="flex gap-2 p-3" onSubmit={(e) => { e.preventDefault(); mandar(texto); }}><Input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1500} aria-label="Pregunta" placeholder="Escribe una pregunta" /><Button type="submit" size="icon" aria-label="Preguntar" disabled={!texto.trim() || probar.isPending}><SendHorizontal className="h-4 w-4" /></Button></form>
    </Card>
  );
}

export default function AsistenteTab() {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const { data: cfg, isLoading, isError, refetch } = useQuery({
    queryKey: ["wa", "ia", empresaId], enabled: !!empresaId,
    queryFn: async () => { const { data, error } = await waDb.from("wa_ia").select("*").eq("empresa_id", empresaId).maybeSingle(); if (error) throw error; return data as Config | null; },
  });
  const { data: usadas = 0 } = useQuery({
    queryKey: ["wa", "ia-uso", empresaId], enabled: !!cfg?.contratada,
    queryFn: async () => { const { data, error } = await waDb.from("wa_ia_uso").select("respuestas").eq("empresa_id", empresaId).eq("mes", `${hoyNegocio().slice(0, 7)}-01`).maybeSingle(); if (error) throw error; return Number(data?.respuestas ?? 0); },
  });
  const [f, setF] = useState<Config | null>(null);
  useEffect(() => { if (cfg) setF(cfg); }, [cfg]);
  const guardar = useMutation({
    mutationFn: (p: Partial<Config>) => pedirWa("wa_ia_guardar", { p }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["wa"] }); toast.success("Guardado"); },
    onError: (e: Error) => { toast.error(e.message); if (cfg) setF(cfg); },
  });

  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (isError) return <p className="py-10 text-center text-sm">No se pudo cargar el asistente. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>;
  if (!cfg?.contratada || !f) {
    return (
      <Card className="mx-auto max-w-2xl">
        <CardHeader className="text-center"><Bot className="mx-auto h-12 w-12 text-primary" /><CardTitle>Un asistente que contesta tu WhatsApp</CardTitle><CardDescription>Contesta a cualquier hora con los datos reales de tu sistema y le pasa el chat a tu equipo cuando hace falta una persona.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <ul className="grid gap-3 sm:grid-cols-2">{PUEDE.map(([k, t, d]) => <li key={k} className="rounded-xl border p-3"><b className="text-sm">{t}</b><p className="text-sm text-muted-foreground">{d}</p></li>)}</ul>
          <p className="text-sm text-muted-foreground">No aprueba préstamos, no perdona recargos y no cambia saldos.</p>
          {!puente() && <p className="rounded-xl bg-muted p-4 text-center"><b className="text-xl">{$$(cfg?.precio ?? 690)}</b> al mes, con {cfg?.limite ?? 500} respuestas incluidas.<span className="mt-1 block text-sm text-muted-foreground">Para contratarlo, escríbele a FINAMEC.</span></p>}
        </CardContent>
      </Card>
    );
  }
  const sin = f.nombre === cfg.nombre && f.tono === cfg.tono && f.informacion === cfg.informacion;
  const cambia = (k: "activa" | (typeof PUEDE)[number][0], v: boolean) => { setF({ ...f, [k]: v }); guardar.mutate({ [k]: v }); };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="space-y-4">
        <Card><CardContent className="space-y-4 p-5">
          <label className="flex items-center justify-between gap-3"><span><b>Asistente encendido</b><span className="block text-sm text-muted-foreground">{f.activa ? "Contesta los mensajes que llegan." : "Los mensajes quedan para tu equipo."}</span></span><Switch checked={f.activa} disabled={guardar.isPending} onCheckedChange={(v) => cambia("activa", v)} /></label>
          <div><p className="mb-1.5 flex justify-between text-sm"><span>Respuestas de este mes</span><b className="tabular-nums">{usadas} de {cfg.limite}</b></p><Progress value={cfg.limite ? Math.min(100, (usadas / cfg.limite) * 100) : 100} /></div>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">A quién le contesta</CardTitle></CardHeader><CardContent className="divide-y">
          {PUEDE.map(([k, t, d]) => <label key={k} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"><span className="text-sm"><b>{t}</b><span className="block text-muted-foreground">{d}</span></span><Switch checked={f[k]} disabled={guardar.isPending} onCheckedChange={(v) => cambia(k, v)} /></label>)}
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">Cómo contesta</CardTitle></CardHeader><CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div><Label htmlFor="ia-nombre">Nombre</Label><Input id="ia-nombre" className="mt-1" maxLength={30} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></div>
            <div><Label htmlFor="ia-tono">Tono</Label><Select value={f.tono} onValueChange={(tono) => setF({ ...f, tono })}><SelectTrigger id="ia-tono" className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="amable">Amable</SelectItem><SelectItem value="formal">Formal</SelectItem><SelectItem value="directo">Directo</SelectItem></SelectContent></Select></div>
          </div>
          <div><Label htmlFor="ia-info">Lo que debe saber de tu empresa</Label><Textarea id="ia-info" className="mt-1" rows={8} maxLength={4000} value={f.informacion} onChange={(e) => setF({ ...f, informacion: e.target.value })} placeholder={"Horario de oficina, requisitos para un préstamo, cuenta para transferencias, zonas que atienden…"} /><p className="mt-1 text-right text-xs tabular-nums text-muted-foreground">{f.informacion.length} de 4000</p></div>
          <Button disabled={sin || guardar.isPending || !f.nombre.trim()} onClick={() => guardar.mutate({ nombre: f.nombre, tono: f.tono, informacion: f.informacion })}>Guardar cambios</Button>
        </CardContent></Card>
      </div>
      <Pruebalo nombre={cfg.nombre} />
    </div>
  );
}
