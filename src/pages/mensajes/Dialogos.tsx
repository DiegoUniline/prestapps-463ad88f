import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { supabase } from "@/integrations/supabase/client";
import { pedirWa, waDb, type Respuesta } from "@/lib/mensajes";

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
        <DialogHeader><DialogTitle>Nuevo chat</DialogTitle><DialogDescription>Busca al cliente por nombre o teléfono.</DialogDescription></DialogHeader>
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
