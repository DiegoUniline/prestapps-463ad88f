import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { supabase } from "@/integrations/supabase/client";
import { llamarFuncion } from "@/lib/funciones";
import { aCampo, cuandoSera, deCampo, opcionesPosponer, pedirWa, telefonoBonito, ventanaAbierta, waDb, type Conversacion, type Etiqueta, type Mensaje, type Respuesta } from "@/lib/mensajes";
import { cn } from "@/lib/utils";
import { Cara, COLORES } from "./piezas";

/** Elige un cliente y abre su chat en el número que le toca. */
export function NuevoChat({ cerrar, abrir }: { cerrar: () => void; abrir: (id: string) => void }) {
  const { empresaId } = useEmpresa();
  const [texto, setTexto] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(texto.replace(/[,()%*\\]/g, " ").trim()), 300); return () => clearTimeout(t); }, [texto]);
  const { data, isFetching } = useQuery({
    queryKey: ["wa", "buscar-cliente", empresaId, q], enabled: q.length >= 2,
    queryFn: async () => {
      const { data: d, error } = await supabase.from("clientes").select("id, nombre_completo, telefono").eq("empresa_id", empresaId).or(`nombre_completo.ilike.%${q}%,telefono.ilike.%${q}%`).order("nombre_completo").limit(20);
      if (error) throw error;
      return d;
    },
  });
  const abre = useMutation({ mutationFn: (id: string) => pedirWa<string>("wa_abrir", { p_cliente: id }), onSuccess: abrir, onError: (e: Error) => toast.error(e.message) });
  return (
    <Dialog open onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Nueva conversación</DialogTitle><DialogDescription>Busca al cliente por nombre o teléfono.</DialogDescription></DialogHeader>
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Cliente" placeholder="Nombre o teléfono" className="pl-9" /></div>
        <ul className="max-h-72 min-h-24 divide-y overflow-y-auto">
          {data?.map((x) => <li key={x.id}><button type="button" disabled={!x.telefono || abre.isPending} onClick={() => abre.mutate(x.id)} className="flex w-full items-center justify-between gap-2 px-1 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-50"><b className="truncate">{x.nombre_completo}</b><span className="shrink-0 text-xs text-muted-foreground">{x.telefono || "Sin teléfono"}</span></button></li>)}
          {q.length >= 2 && !data?.length && <li className="py-6 text-center text-sm text-muted-foreground">{isFetching ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : "Ningún cliente coincide."}</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function RespuestasRapidas({ lista, cerrar }: { lista: Respuesta[]; cerrar: () => void }) {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const [atajo, setAtajo] = useState("");
  const [texto, setTexto] = useState("");
  const alTerminar = { onSuccess: () => qc.invalidateQueries({ queryKey: ["wa", "respuestas"] }), onError: (e: Error) => toast.error(e.message) };
  const guardar = useMutation({
    mutationFn: async () => { const { error } = await waDb.from("wa_respuestas").upsert({ empresa_id: empresaId, atajo, texto: texto.trim() }, { onConflict: "empresa_id,atajo" }); if (error) throw error; setAtajo(""); setTexto(""); }, ...alTerminar,
  });
  const borrar = useMutation({ mutationFn: async (id: string) => { const { error } = await waDb.from("wa_respuestas").delete().eq("id", id); if (error) throw error; }, ...alTerminar });
  return (
    <Dialog open onOpenChange={(o) => !o && cerrar()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Respuestas rápidas</DialogTitle><DialogDescription>En el chat escribe / y el nombre para usarlas.</DialogDescription></DialogHeader>
        <ul className="divide-y">{lista.map((r) => (
          <li key={r.id} className="flex items-start gap-2 py-2"><button type="button" className="min-w-0 flex-1 text-left text-sm" title="Editar" onClick={() => { setAtajo(r.atajo); setTexto(r.texto); }}><b>/{r.atajo}</b><span className="block whitespace-pre-wrap text-muted-foreground">{r.texto}</span></button>
            <Button variant="ghost" size="icon" aria-label={`Borrar /${r.atajo}`} disabled={borrar.isPending} onClick={() => borrar.mutate(r.id)}><Trash2 className="h-4 w-4" /></Button></li>))}</ul>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
          <Input value={atajo} onChange={(e) => setAtajo(e.target.value.toLowerCase().replace(/\s/g, "-").replace(/[^a-z0-9_-]/g, "").slice(0, 30))} aria-label="Nombre" placeholder="Nombre corto, por ejemplo cuenta" />
          <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000} rows={3} aria-label="Texto" placeholder="Texto que se va a escribir" />
          <Button type="submit" className="w-full" disabled={!atajo || !texto.trim() || guardar.isPending}>{lista.some((r) => r.atajo === atajo) ? "Guardar cambios" : "Agregar respuesta"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const Marco = ({ titulo, detalle, cerrar, children }: { titulo: string; detalle: string; cerrar: () => void; children: ReactNode }) => (
  <Dialog open onOpenChange={(o) => !o && cerrar()}><DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md"><DialogHeader><DialogTitle>{titulo}</DialogTitle><DialogDescription>{detalle}</DialogDescription></DialogHeader>{children}</DialogContent></Dialog>
);
const OPCION = "flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border bg-card px-3 text-left text-sm hover:border-primary";

export function Asignar({ c, yo, equipo, cerrar, asignar }: { c: Conversacion; yo: string | null; equipo: { id: string; nombre: string }[]; cerrar: () => void; asignar: (id: string) => void }) {
  return (
    <Marco titulo="Asignar conversación" detalle={`Quién atiende a ${c.nombre}`} cerrar={cerrar}>
      <ul className="space-y-1.5">{equipo.map((p) => <li key={p.id}><button type="button" onClick={() => asignar(p.id)} className={OPCION}>{p.nombre || "Sin nombre"}{p.id === yo && " (tú)"}{c.asignado_a === p.id && <Check className="h-4 w-4 text-primary" />}</button></li>)}</ul>
    </Marco>
  );
}

export function Posponer({ ahora, cerrar, posponer }: { ahora: number; cerrar: () => void; posponer: (hasta: number) => void }) {
  const opciones = opcionesPosponer(ahora);
  const [fecha, setFecha] = useState(() => aCampo(opciones[1].hasta));
  const elegida = fecha ? deCampo(fecha).getTime() : NaN;
  return (
    <Marco titulo="Posponer" detalle="Sale de la lista y vuelve sola a la hora que elijas, o antes si el cliente escribe." cerrar={cerrar}>
      <div className="space-y-1.5">{opciones.map((o) => <button key={o.nombre} type="button" onClick={() => posponer(o.hasta)} className={OPCION}><b className="font-medium">{o.nombre}</b><span className="text-xs text-muted-foreground">{cuandoSera(new Date(o.hasta).toISOString(), ahora)}</span></button>)}</div>
      <div className="flex items-end gap-2"><label className="min-w-0 flex-1 text-sm font-medium">Otra fecha y hora<Input type="datetime-local" value={fecha} min={aCampo(ahora + 60_000)} max={aCampo(ahora + 89 * 86_400_000)} onChange={(e) => setFecha(e.target.value)} className="mt-1" /></label><Button disabled={!(elegida > ahora)} onClick={() => posponer(elegida)}>Posponer</Button></div>
    </Marco>
  );
}

export function Programar({ inicial, cierra, cerrar, programar }: { inicial: string; /** null = número por QR, sin límite de 24 horas. */ cierra: number | null; cerrar: () => void; programar: (texto: string, cuando: Date) => Promise<unknown> }) {
  const [ahora] = useState(() => Date.now());
  const paso = 5 * 60_000, redondo = (ms: number) => Math.ceil(ms / paso) * paso;
  // WhatsApp cierra a las 24 horas; se deja margen porque salen cada 5 minutos.
  const limite = cierra === null ? ahora + 89 * 86_400_000 : cierra - paso;
  const atajos = [{ nombre: "En 1 hora", hasta: redondo(ahora + 3_600_000) }, { nombre: "En 3 horas", hasta: redondo(ahora + 3 * 3_600_000) }, opcionesPosponer(ahora)[1]].filter((x) => x.hasta < limite);
  const [texto, setTexto] = useState(inicial);
  const [fecha, setFecha] = useState(() => (atajos[0] ? aCampo(atajos[0].hasta) : ""));
  const guardar = useMutation({ mutationFn: () => programar(texto.trim(), deCampo(fecha)), onSuccess: cerrar, onError: (e: Error) => toast.error(e.message) });
  return (
    <Marco titulo="Programar mensaje" detalle={cierra === null ? "Sale solo a la hora que elijas." : `Se puede hasta ${cuandoSera(new Date(limite).toISOString(), ahora)}, cuando WhatsApp cierra la conversación.`} cerrar={cerrar}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
        <Textarea autoFocus rows={4} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Mensaje" placeholder="Escribe el mensaje" />
        {atajos.length > 0 && <div role="group" aria-label="Atajos de hora" className="flex flex-wrap gap-1.5">{atajos.map((a) => <button key={a.nombre} type="button" aria-pressed={fecha === aCampo(a.hasta)} onClick={() => setFecha(aCampo(a.hasta))} className={cn("min-h-9 rounded-full border px-3 text-xs font-semibold", fecha === aCampo(a.hasta) ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}>{a.nombre}</button>)}</div>}
        <label className="block text-sm font-medium">Día y hora<Input type="datetime-local" required value={fecha} min={aCampo(ahora + 2 * 60_000)} max={aCampo(limite)} onChange={(e) => setFecha(e.target.value)} className="mt-1" /></label>
        <Button type="submit" className="w-full" disabled={!texto.trim() || !fecha || guardar.isPending}>Programar</Button>
      </form>
    </Marco>
  );
}

/** Pone y quita etiquetas del chat. Sin chat, solo administra el catálogo. */
export function Etiquetar({ c, etiquetas, crear, cerrar, guardar }: { c?: Conversacion; etiquetas: Etiqueta[]; crear: boolean; cerrar: () => void; guardar?: (ids: string[]) => void }) {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const [ids, setIds] = useState<string[]>(c?.etiquetas ?? []);
  const [nombre, setNombre] = useState("");
  const [color, setColor] = useState("rosa");
  const alTerminar = { onSuccess: () => qc.invalidateQueries({ queryKey: ["wa", "etiquetas"] }), onError: (e: Error) => toast.error(/duplicate|unique/i.test(e.message) ? "Ya hay una etiqueta con ese nombre" : e.message) };
  const agregar = useMutation({
    mutationFn: async () => { const { data, error } = await waDb.from("wa_etiquetas").insert({ empresa_id: empresaId, nombre: nombre.trim(), color }).select("id").single(); if (error) throw new Error(error.message); setIds((x) => [...x, data.id as string]); setNombre(""); }, ...alTerminar,
  });
  const borrar = useMutation({ mutationFn: async (id: string) => { const { error } = await waDb.from("wa_etiquetas").delete().eq("id", id); if (error) throw new Error(error.message); setIds((x) => x.filter((y) => y !== id)); }, ...alTerminar });
  return (
    <Marco titulo={c ? "Etiquetar" : "Etiquetas"} detalle={c ? c.nombre : "Para separar tus conversaciones"} cerrar={cerrar}>
      {!etiquetas.length && <p className="text-sm text-muted-foreground">Todavía no hay etiquetas.</p>}
      <ul className="space-y-1.5">{etiquetas.map((e) => (
        <li key={e.id} className="flex items-center gap-1">
          <button type="button" role={c ? "checkbox" : undefined} aria-checked={c ? ids.includes(e.id) : undefined} disabled={!c} onClick={() => setIds((x) => (x.includes(e.id) ? x.filter((y) => y !== e.id) : [...x, e.id]))} className={cn(OPCION, ids.includes(e.id) && "border-primary bg-primary/5")}><span className="flex items-center gap-2"><span className={cn("h-3 w-3 rounded-full", COLORES[e.color]?.punto)} />{e.nombre}</span>{ids.includes(e.id) && <Check className="h-4 w-4 text-primary" />}</button>
          {crear && !c && <Button variant="ghost" size="icon" aria-label={`Borrar ${e.nombre}`} disabled={borrar.isPending} onClick={() => window.confirm(`¿Borrar la etiqueta ${e.nombre}? Se quita de todas las conversaciones.`) && borrar.mutate(e.id)}><Trash2 className="h-4 w-4" /></Button>}
        </li>))}</ul>
      {crear && (
        <form className="space-y-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); agregar.mutate(); }}>
          <div className="flex gap-2"><Input value={nombre} maxLength={24} onChange={(e) => setNombre(e.target.value)} aria-label="Nueva etiqueta" placeholder="Nueva etiqueta" /><Button type="submit" size="icon" aria-label="Agregar etiqueta" className="shrink-0" disabled={!nombre.trim() || agregar.isPending}><Plus className="h-4 w-4" /></Button></div>
          <div role="radiogroup" aria-label="Color" className="flex gap-1">{Object.entries(COLORES).map(([k, v]) => <button key={k} type="button" role="radio" aria-checked={color === k} aria-label={k} title={k} onClick={() => setColor(k)} className={cn("grid h-9 w-9 place-items-center rounded-full", color === k && "ring-2 ring-foreground")}><span className={cn("h-5 w-5 rounded-full", v.punto)} /></button>)}</div>
        </form>
      )}
      {c && guardar && <Button onClick={() => guardar(ids)}>Guardar</Button>}
    </Marco>
  );
}

/** Manda el mismo texto a otra conversación que siga abierta en WhatsApp. */
export function Reenviar({ m, desde, chats, porQr, cerrar }: { m: Mensaje; desde: string; chats: Conversacion[]; /** Números sin límite de 24 horas. */ porQr: Set<string>; cerrar: () => void }) {
  const [q, setQ] = useState("");
  const enviar = useMutation({ mutationFn: (c: Conversacion) => llamarFuncion("wa-mensajes", { action: "enviar", conversacion_id: c.id, texto: m.texto, clave: crypto.randomUUID() }), onSuccess: (_r, c) => { toast.success(`Reenviado a ${c.nombre}`); cerrar(); }, onError: (e: Error) => toast.error(e.message) });
  const lista = chats.filter((c) => c.id !== desde && ventanaAbierta(c, undefined, porQr.has(c.numero_id)) && `${c.nombre} ${c.telefono}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 30);
  return (
    <Marco titulo="Reenviar" detalle={porQr.size ? "Elige a quién mandárselo." : "Solo aparecen los clientes que te escribieron en las últimas 24 horas."} cerrar={cerrar}>
      <p className="line-clamp-3 whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm">{m.texto}</p>
      <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conversación" placeholder="Buscar" />
      <ul className="max-h-64 space-y-1.5 overflow-y-auto">{lista.map((c) => <li key={c.id}><button type="button" disabled={enviar.isPending} onClick={() => enviar.mutate(c)} className={cn(OPCION, "justify-start py-2")}><Cara c={c} insignia={false} className="h-8 w-8" /><span className="min-w-0"><b className="block truncate font-medium">{c.nombre}</b><span className="text-xs text-muted-foreground">{telefonoBonito(c.telefono)}</span></span></button></li>)}
        {!lista.length && <li className="py-6 text-center text-sm text-muted-foreground">Ninguna conversación abierta coincide.</li>}</ul>
    </Marco>
  );
}
