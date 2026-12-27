import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileText, Paperclip, SendHorizontal, StickyNote, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { aBase64, comprimirImagen } from "@/lib/imagen";
import { buscaAtajo, type Respuesta } from "@/lib/mensajes";
import { cn } from "@/lib/utils";

export interface Adjunto { nombre: string; tipo: string; datos: string; url: string }
const MAX = 5 * 1024 * 1024;
const ACEPTA = "image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt";
const POR_EXTENSION: Record<string, string> = {
  pdf: "application/pdf", txt: "text/plain", doc: "application/msword", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

async function preparar(f: File): Promise<Adjunto> {
  // WhatsApp no recibe WebP ni HEIC como foto.
  const imagen = f.type.startsWith("image/");
  const blob = imagen ? await comprimirImagen(f, 1600, 0.8, "image/jpeg") : f;
  const tipo = imagen ? "image/jpeg" : POR_EXTENSION[f.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!tipo) throw new Error("Solo se pueden mandar fotos, PDF, Word, Excel o texto");
  if (blob.size > MAX) throw new Error("El archivo pesa más de 5 MB");
  return { nombre: imagen ? f.name.replace(/\.\w+$/, "") + ".jpg" : f.name, tipo, datos: await aBase64(blob), url: URL.createObjectURL(blob) };
}

export function Compositor({ texto, setTexto, respuestas, soloNota, enviar, anotar, administrar }: {
  texto: string; setTexto: (t: string) => void; respuestas: Respuesta[]; soloNota: boolean; enviar: (texto: string, archivo?: Adjunto) => void; anotar: (texto: string) => Promise<unknown>; administrar?: () => void;
}) {
  const caja = useRef<HTMLTextAreaElement>(null), elegir = useRef<HTMLInputElement>(null);
  const [nota, setNota] = useState(false);
  const [archivo, setArchivo] = useState<Adjunto | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [i, setI] = useState(0);
  const enNota = nota || soloNota;
  const atajos = enNota ? null : buscaAtajo(texto, respuestas);

  useLayoutEffect(() => {
    const t = caja.current;
    if (t) { t.style.height = "auto"; t.style.height = `${Math.min(t.scrollHeight, 160)}px`; }
  }, [texto]);
  useEffect(() => setI(0), [texto]);

  const poner = (r: Respuesta) => { setTexto(r.texto); caja.current?.focus(); };
  const mandar = async () => {
    const t = texto.trim();
    if (ocupado || (!t && !archivo)) return;
    if (enNota) {
      setOcupado(true);
      try { await anotar(t); setTexto(""); setNota(false); } catch (e) { toast.error((e as Error).message); } finally { setOcupado(false); }
      return;
    }
    enviar(t, archivo ?? undefined);
    setTexto(""); setArchivo(null); caja.current?.focus();
  };
  const cargar = async (f?: File | null) => {
    if (!f) return;
    setOcupado(true);
    try { setArchivo(await preparar(f)); } catch (e) { toast.error((e as Error).message || "No se pudo leer el archivo"); } finally { setOcupado(false); }
  };

  return (
    <div className={cn("relative border-t bg-card p-2 md:p-3", enNota && "bg-amber-50 dark:bg-amber-500/10")}>
      {atajos && (
        <div className="absolute inset-x-2 bottom-full mb-1 max-h-60 overflow-y-auto rounded-xl border bg-popover shadow-lg" role="listbox" aria-label="Respuestas rápidas">
          {atajos.map((r, n) => <button key={r.id} type="button" role="option" aria-selected={n === i} onMouseDown={(e) => { e.preventDefault(); poner(r); }} className={cn("block w-full px-3 py-2 text-left text-sm", n === i && "bg-muted")}><b>/{r.atajo}</b><span className="block truncate text-xs text-muted-foreground">{r.texto}</span></button>)}
          {!atajos.length && <p className="px-3 py-2 text-sm text-muted-foreground">Sin respuestas rápidas con ese nombre.</p>}
          {administrar && <button type="button" onMouseDown={(e) => { e.preventDefault(); administrar(); }} className="block w-full border-t px-3 py-2 text-left text-sm font-semibold text-primary">Editar respuestas rápidas</button>}
        </div>
      )}
      {archivo && (
        <div className="mb-2 flex items-center gap-3 rounded-lg bg-muted p-2">
          {archivo.tipo.startsWith("image/") ? <img src={archivo.url} alt="" className="h-12 w-12 rounded object-cover" /> : <FileText className="h-8 w-8 text-primary" />}
          <span className="min-w-0 flex-1 truncate text-sm">{archivo.nombre}</span>
          <Button variant="ghost" size="icon" aria-label="Quitar archivo" onClick={() => setArchivo(null)}><X className="h-4 w-4" /></Button>
        </div>
      )}
      <div className="flex items-end gap-1">
        {!soloNota && <>
          <Button variant="ghost" size="icon" className="h-11 w-10 shrink-0" aria-label="Adjuntar archivo" title="Adjuntar" disabled={enNota || ocupado} onClick={() => elegir.current?.click()}><Paperclip className="h-5 w-5" /></Button>
          <input ref={elegir} type="file" accept={ACEPTA} className="hidden" onChange={(e) => { void cargar(e.target.files?.[0]); e.target.value = ""; }} />
          <Button variant="ghost" size="icon" className="hidden h-11 w-10 shrink-0 sm:inline-flex" aria-label="Respuestas rápidas" title="Respuestas rápidas" disabled={enNota} onClick={() => { setTexto("/"); caja.current?.focus(); }}><Zap className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" aria-pressed={nota} className={cn("h-11 w-10 shrink-0", nota && "bg-amber-200 text-amber-900 hover:bg-amber-200")} aria-label="Nota interna" title="Nota interna" onClick={() => { setNota(!nota); caja.current?.focus(); }}><StickyNote className="h-5 w-5" /></Button>
        </>}
        <textarea ref={caja} rows={1} value={texto} maxLength={enNota ? 2000 : 4000} aria-label={enNota ? "Nota interna" : "Mensaje"} placeholder={enNota ? "Nota que solo ve tu equipo" : "Escribe un mensaje"}
          onChange={(e) => setTexto(e.target.value)} onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f && !enNota) { e.preventDefault(); void cargar(f); } }}
          onKeyDown={(e) => {
            if (atajos?.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setI((i + (e.key === "ArrowDown" ? 1 : atajos.length - 1)) % atajos.length); return; }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); poner(atajos[i] ?? atajos[0]); return; }
              if (e.key === "Escape") { setTexto(""); return; }
            }
            // En el celular Enter hace un renglón nuevo, como en WhatsApp.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void mandar(); }
          }}
          className="max-h-40 min-h-11 flex-1 resize-none rounded-2xl border bg-background px-4 py-2.5 text-base leading-snug outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm" />
        <Button size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label={enNota ? "Guardar nota" : "Enviar"} disabled={ocupado || (!texto.trim() && !archivo)} onClick={() => void mandar()}><SendHorizontal className="h-5 w-5" /></Button>
      </div>
    </div>
  );
}
