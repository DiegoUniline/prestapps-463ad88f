import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Estado, type Pedir } from "./estadoPlantilla";

export interface Propia { id: string; titulo: string; categoria: string; texto: string; estado: string | null }
interface Dato { clave: string; ejemplo: string }
const NOMBRES: Record<string, string> = { nombre: "Nombre", empresa: "Empresa", plan: "Plan", vence: "Vencimiento" };
const ejemplo = (texto: string, datos: Dato[]) => texto.replace(/\{(\w+)\}/g, (x, k) => datos.find((d) => d.clave === k)?.ejemplo ?? x);

function Nueva({ pedir, datos, cerrar }: { pedir: Pedir; datos: Dato[]; cerrar: () => void }) {
  const qc = useQueryClient();
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [categoria, setCategoria] = useState<"UTILITY" | "MARKETING">("UTILITY");
  const caja = useRef<HTMLTextAreaElement>(null);
  const alta = useMutation({
    mutationFn: () => pedir<{ pedida: boolean }>("wa-sistema-plantilla", "POST", { titulo, texto, categoria }),
    onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ["sa-wa-sistema"] }); toast.success(r.pedida ? "Enviada a Meta para revisión" : "Guardada. Se manda a Meta al conectar tu número"); cerrar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const poner = (clave: string) => {
    const t = caja.current, i = t?.selectionStart ?? texto.length, f = t?.selectionEnd ?? i, d = `{${clave}}`;
    setTexto(texto.slice(0, i) + d + texto.slice(f));
    requestAnimationFrame(() => { t?.focus(); t?.setSelectionRange(i + d.length, i + d.length); });
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !alta.isPending && cerrar()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader><DialogTitle>Nueva plantilla</DialogTitle><DialogDescription>Meta la revisa antes de que puedas mandarla. Después ya no se puede cambiar el texto.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); alta.mutate(); }}>
          <div><Label htmlFor="pl-titulo">Nombre</Label><Input id="pl-titulo" className="mt-1" maxLength={60} required value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Aviso de mantenimiento" /></div>
          <fieldset><legend className="text-sm font-medium">Tipo</legend>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              {([["UTILITY", "Aviso", "Sobre su cuenta o su servicio"], ["MARKETING", "Promoción", "Ofertas, novedades e invitaciones"]] as const).map(([v, t, d]) => (
                <label key={v} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${categoria === v ? "border-primary" : ""}`}>
                  <input type="radio" name="pl-tipo" className="mt-0.5 accent-primary" checked={categoria === v} onChange={() => setCategoria(v)} /><span><b className="block">{t}</b><span className="text-muted-foreground">{d}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <Label htmlFor="pl-texto">Mensaje</Label>
            <Textarea id="pl-texto" ref={caja} className="mt-1" rows={6} maxLength={1000} required value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Hola {nombre}, hoy a las 10 de la noche FINAMEC estará en mantenimiento por una hora." />
            <div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-sm text-muted-foreground">Poner dato:</span>
              {datos.map((d) => <Button key={d.clave} type="button" size="sm" variant="outline" onClick={() => poner(d.clave)}>{NOMBRES[d.clave] ?? d.clave}</Button>)}</div>
          </div>
          {texto.trim() && <div><p className="text-sm font-medium">Así le llega</p><p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-sm">{ejemplo(texto, datos)}</p></div>}
          <DialogFooter><Button type="button" variant="ghost" onClick={cerrar} disabled={alta.isPending}>Cancelar</Button><Button type="submit" disabled={alta.isPending || !titulo.trim() || !texto.trim()}>{alta.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Enviar a revisión</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Enviar({ p, pedir, datos, cerrar }: { p: Propia; pedir: Pedir; datos: Dato[]; cerrar: () => void }) {
  const qc = useQueryClient();
  const [envio] = useState(() => crypto.randomUUID());
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["sa-empresas-envio"], queryFn: () => pedir<{ id: string; nombre: string; activa: boolean | null }[]>("empresas") });
  const empresas = (data ?? []).filter((e) => e.activa !== false), todas = !!empresas.length && elegidas.size === empresas.length;
  const mandar = useMutation({
    mutationFn: () => pedir<{ empresas: number }>("wa-sistema-enviar", "POST", { id: p.id, envio, empresas: [...elegidas] }),
    onSuccess: async (r) => { toast.success(`Enviando a ${r.empresas} ${r.empresas === 1 ? "empresa" : "empresas"}`); await qc.invalidateQueries({ queryKey: ["sa-whatsapp-logs"] }); cerrar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const marcar = (id: string, si: boolean) => setElegidas((v) => { const n = new Set(v); if (si) n.add(id); else n.delete(id); return n; });
  return (
    <Dialog open onOpenChange={(v) => !v && !mandar.isPending && cerrar()}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>Enviar «{p.titulo}»</DialogTitle><DialogDescription>Le llega por WhatsApp al administrador de cada empresa.</DialogDescription></DialogHeader>
        <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-sm">{ejemplo(p.texto, datos)}</p>
        {isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : isError ? <p className="text-sm">No se pudieron cargar las empresas. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p> : (
          <div className="rounded-xl border">
            <label className="flex items-center gap-3 border-b p-3 text-sm font-medium"><Checkbox checked={todas} onCheckedChange={(v) => setElegidas(v ? new Set(empresas.map((e) => e.id)) : new Set())} />Todas ({empresas.length})</label>
            <div className="max-h-56 overflow-y-auto">{empresas.map((e) => <label key={e.id} className="flex items-center gap-3 p-3 text-sm"><Checkbox checked={elegidas.has(e.id)} onCheckedChange={(v) => marcar(e.id, v === true)} />{e.nombre}</label>)}</div>
          </div>
        )}
        <DialogFooter><Button variant="ghost" onClick={cerrar} disabled={mandar.isPending}>Cancelar</Button><Button onClick={() => mandar.mutate()} disabled={mandar.isPending || !elegidas.size}>{mandar.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}{elegidas.size ? `Enviar a ${elegidas.size} ${elegidas.size === 1 ? "empresa" : "empresas"}` : "Elige empresas"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Plantillas que escribe el super admin para mandarle mensajes a sus empresas. */
export function PlantillasFinamec({ pedir, propias, datos, activo }: { pedir: Pedir; propias: Propia[]; datos: Dato[]; activo: boolean }) {
  const qc = useQueryClient();
  const [nueva, setNueva] = useState(false);
  const [enviar, setEnviar] = useState<Propia | null>(null);
  const accion = useMutation({
    mutationFn: (a: { accion: "prueba" | "quitar"; id: string }) => pedir(`wa-sistema-${a.accion}`, "POST", { id: a.id }),
    onSuccess: async (_, a) => { await Promise.all([qc.invalidateQueries({ queryKey: ["sa-wa-sistema"] }), qc.invalidateQueries({ queryKey: ["sa-whatsapp-logs"] })]); toast.success(a.accion === "prueba" ? "Prueba enviada a tu teléfono" : "Plantilla quitada"); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5"><CardTitle className="text-base">Mis plantillas</CardTitle><CardDescription>Mensajes que tú escribes y mandas a las empresas que elijas.</CardDescription></div>
        <Button onClick={() => setNueva(true)}><Plus className="mr-2 h-4 w-4" />Nueva plantilla</Button>
      </CardHeader>
      <CardContent>
        {!propias.length ? <p className="text-sm text-muted-foreground">Todavía no tienes plantillas.</p> : (
          <ul className="grid gap-3 md:grid-cols-2">{propias.map((p) => (
            <li key={p.id} className="flex flex-col rounded-xl border p-4">
              <div className="flex flex-wrap items-center gap-2"><b className="break-words text-sm">{p.titulo}</b><Badge variant="outline">{p.categoria === "MARKETING" ? "Promoción" : "Aviso"}</Badge><span className="flex-1" /><Estado e={p.estado} /></div>
              <p className="mt-3 flex-1 whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-sm">{ejemplo(p.texto, datos)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {activo && p.estado === "APPROVED" && <><Button size="sm" onClick={() => setEnviar(p)}><Send className="mr-2 h-4 w-4" />Enviar</Button><Button size="sm" variant="outline" disabled={accion.isPending} onClick={() => accion.mutate({ accion: "prueba", id: p.id })}>Mandarme una prueba</Button></>}
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={accion.isPending} onClick={() => window.confirm(`¿Quitar «${p.titulo}»?`) && accion.mutate({ accion: "quitar", id: p.id })}>Quitar</Button>
              </div>
            </li>))}</ul>
        )}
      </CardContent>
      {nueva && <Nueva pedir={pedir} datos={datos} cerrar={() => setNueva(false)} />}
      {enviar && <Enviar p={enviar} pedir={pedir} datos={datos} cerrar={() => setEnviar(null)} />}
    </Card>
  );
}
