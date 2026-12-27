import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { CalendarClock, FileText, Film, HandCoins, Loader2, Mic, Paperclip, Plus, Send, StickyNote, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { aBase64, comprimirImagen } from "@/lib/imagen";
import { buscaAtajo, resumen, type Mensaje, type Respuesta } from "@/lib/mensajes";
import { sePuedeGrabar } from "@/lib/voz/grabadora";
import { cn } from "@/lib/utils";
import { GrabadoraVoz } from "./GrabadoraVoz";
import { Menu, type Accion } from "./piezas";

export interface Adjunto { nombre: string; tipo: string; datos: string; url: string }
export interface ManejoCompositor { agregar: (f: File[]) => void; poner: (t: string) => void; enfocar: () => void }

const MB = 1024 * 1024, MAX_ARCHIVOS = 10;
const POR_EXTENSION: Record<string, string> = {
  pdf: "application/pdf", txt: "text/plain", doc: "application/msword", xls: "application/vnd.ms-excel", mp4: "video/mp4", "3gp": "video/3gpp", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", amr: "audio/amr", ogg: "audio/ogg",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const ACEPTA = `image/*,${Object.keys(POR_EXTENSION).map((x) => `.${x}`).join(",")}`;

export async function preparar(f: File): Promise<Adjunto> {
  // WhatsApp no recibe WebP ni HEIC como foto.
  const imagen = f.type.startsWith("image/");
  const tipo = imagen ? "image/jpeg" : POR_EXTENSION[f.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!tipo) throw new Error(`WhatsApp no recibe «${f.name}»`);
  const blob = imagen ? await comprimirImagen(f, 1600, 0.8, "image/jpeg").catch(() => { throw new Error(`No se pudo leer «${f.name}»`); }) : f;
  if (blob.size > 15 * MB) throw new Error(`«${f.name}» pesa más de 15 MB`);
  return { nombre: imagen ? f.name.replace(/\.\w+$/, "") + ".jpg" : f.name, tipo, datos: await aBase64(blob), url: URL.createObjectURL(blob) };
}

const BOTON = "grid h-11 w-10 shrink-0 place-items-center rounded-[7px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 md:h-9 md:w-9";

export function Compositor({ manejo, bloqueo, aviso, citado, quitarCita, respuestas, administrar, datosCredito, enviar, anotar, programar, teclea }: {
  manejo: Ref<ManejoCompositor>; /** Por qué no se le puede escribir; las notas siempre se pueden. */ bloqueo: string | null; aviso: ReactNode; citado: Mensaje | null; quitarCita: () => void; respuestas: Respuesta[]; administrar?: () => void; datosCredito: Accion[];
  enviar: (texto: string, archivos: Adjunto[]) => void; anotar: (texto: string) => Promise<unknown>; programar: (texto: string, limpiar: () => void) => void; teclea: () => void;
}) {
  const caja = useRef<HTMLTextAreaElement>(null), elegir = useRef<HTMLInputElement>(null);
  const [texto, setTexto] = useState("");
  const [nota, setNota] = useState(false);
  const [archivos, setArchivos] = useState<Adjunto[]>([]);
  const [cargando, setCargando] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [i, setI] = useState(0);
  const enNota = (nota || !!bloqueo) && !citado;
  const atajos = enNota || archivos.length ? null : buscaAtajo(texto, respuestas);
  const voz = !enNota && !texto.trim() && !archivos.length && !cargando && sePuedeGrabar();

  useLayoutEffect(() => { const t = caja.current; if (t) { t.style.height = "auto"; t.style.height = `${Math.min(t.scrollHeight + 2, 200)}px`; } }, [texto]);
  useEffect(() => setI(0), [texto]);
  const enfocar = () => setTimeout(() => { const t = caja.current; t?.focus(); t?.setSelectionRange(t.value.length, t.value.length); });

  const agregar = async (lista: File[]) => {
    if (bloqueo) { toast.info(bloqueo); return; }
    setNota(false);
    const caben = lista.slice(0, Math.max(0, MAX_ARCHIVOS - archivos.length));
    if (caben.length < lista.length) toast.info(`Se mandan hasta ${MAX_ARCHIVOS} archivos a la vez`);
    setCargando((n) => n + caben.length);
    for (const f of caben) {
      try { const a = await preparar(f); setArchivos((x) => [...x, a]); } catch (e) { toast.error((e as Error).message); }
      setCargando((n) => n - 1);
    }
    enfocar();
  };
  const poner = (t: string) => { setNota(false); setTexto((x) => (x.trim() && !x.startsWith("/") ? `${x.trimEnd()}\n${t}` : t)); enfocar(); };
  useImperativeHandle(manejo, () => ({ agregar: (f) => void agregar(f), poner, enfocar }));

  const mandar = async () => {
    const t = texto.trim();
    if (guardando || cargando || (!t && !archivos.length)) return;
    if (enNota) {
      setGuardando(true);
      try { await anotar(t); setTexto(""); } catch (e) { toast.error((e as Error).message); } finally { setGuardando(false); }
      return;
    }
    enviar(t, archivos);
    setTexto(""); setArchivos([]); enfocar();
  };
  const usar = (r: Respuesta) => { setTexto(r.texto); enfocar(); };

  return (
    <div className={cn("relative mx-2 mb-2 rounded-xl border px-2.5 pb-2 pt-2 md:mx-4 md:mb-3 md:px-3", enNota ? "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10" : "bg-card")}>
      <div className="mb-2 flex items-center gap-1">
        <div role="tablist" aria-label="Tipo de mensaje" className="flex shrink-0 items-center gap-1">
          <button type="button" role="tab" aria-selected={!enNota} disabled={!!bloqueo} onClick={() => { setNota(false); enfocar(); }} className={cn("h-9 rounded-[7px] px-2.5 text-[12.5px] font-semibold disabled:opacity-50 md:h-7", !enNota ? "bg-primary/10 text-primary" : "text-muted-foreground")}>Responder</button>
          <button type="button" role="tab" aria-selected={enNota} onClick={() => { quitarCita(); setNota(true); enfocar(); }} className={cn("inline-flex h-9 items-center gap-1 rounded-[7px] px-2.5 text-[12.5px] font-semibold md:h-7", enNota ? "bg-card text-amber-900 dark:text-amber-200" : "text-muted-foreground hover:bg-muted")}><StickyNote className="h-3.5 w-3.5" />Nota interna</button>
        </div>
        {!enNota && <Menu etiqueta="Datos del crédito" align="start" sinFoco acciones={datosCredito} className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-[7px] px-2.5 text-[12.5px] font-semibold text-muted-foreground hover:bg-muted md:h-7"><HandCoins className="h-4 w-4 md:h-3.5 md:w-3.5" /><span className="hidden sm:inline">Datos del crédito</span></Menu>}
        <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{enNota ? "Solo la ve tu equipo" : aviso}</span>
      </div>

      {citado && (
        <div className="mb-2 flex items-start gap-2 rounded-lg border-l-[3px] border-primary bg-muted px-3 py-1.5 text-xs">
          <div className="min-w-0 flex-1"><p className="font-semibold text-primary">Respondiendo a {citado.direccion === "saliente" ? "tu mensaje" : "el cliente"}</p><p className="truncate text-muted-foreground">{resumen(citado)}</p></div>
          <button type="button" aria-label="Quitar cita" onClick={quitarCita} className="grid h-8 w-8 place-items-center"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {atajos && (
        <div className="absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-xl border bg-popover p-1 shadow-lg" role="listbox" aria-label="Respuestas rápidas">
          {atajos.map((r, n) => <button key={r.id} type="button" role="option" aria-selected={n === i} onMouseDown={(e) => { e.preventDefault(); usar(r); }} className={cn("flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-[13px]", n === i ? "bg-primary/10" : "hover:bg-muted")}><Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /><span className="min-w-0"><b>/{r.atajo}</b><span className="block truncate text-xs text-muted-foreground">{r.texto}</span></span></button>)}
          {!atajos.length && <p className="px-3 py-2 text-[13px] text-muted-foreground">Sin respuestas rápidas con ese nombre.</p>}
          {administrar && <button type="button" onMouseDown={(e) => { e.preventDefault(); administrar(); }} className="block w-full border-t px-3 py-2 text-left text-[13px] font-semibold text-primary">Editar respuestas rápidas</button>}
        </div>
      )}

      {(archivos.length > 0 || cargando > 0) && !enNota && (
        <ul aria-label="Archivos por enviar" className="mb-2 flex gap-2.5 overflow-x-auto pb-1 pr-1.5 pt-2">
          {archivos.map((a, n) => (
            <li key={a.url} title={a.nombre} className="relative shrink-0">
              {a.tipo.startsWith("image/") ? <img src={a.url} alt={a.nombre} className="h-[72px] w-[72px] rounded-lg border object-cover" />
                : a.tipo.startsWith("video/") ? <span className="relative block"><video src={a.url} muted preload="metadata" className="h-[72px] w-[72px] rounded-lg border bg-black object-cover" /><Film className="absolute bottom-1 left-1 h-4 w-4 text-white" /></span>
                : <span className="flex h-[72px] w-44 items-center gap-2 rounded-lg border bg-muted px-2.5 text-xs">{a.tipo.startsWith("audio/") ? <Mic className="h-5 w-5 shrink-0 text-primary" /> : <FileText className="h-5 w-5 shrink-0 text-primary" />}<b className="min-w-0 truncate">{a.nombre}</b></span>}
              <button type="button" aria-label={`Quitar ${a.nombre}`} onClick={() => setArchivos((x) => x.filter((_, k) => k !== n))} className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full border border-card bg-foreground text-background"><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
          {cargando > 0 && <li role="status" className="grid h-[72px] w-[72px] shrink-0 place-items-center rounded-lg border bg-muted"><Loader2 className="h-5 w-5 animate-spin" /></li>}
          {archivos.length < MAX_ARCHIVOS && <li><button type="button" aria-label="Agregar más archivos" onClick={() => elegir.current?.click()} className="grid h-[72px] w-[72px] place-items-center rounded-lg border-2 border-dashed text-muted-foreground hover:border-primary hover:text-primary"><Plus className="h-5 w-5" /></button></li>}
        </ul>
      )}

      <div className="relative flex items-end gap-1.5">
        {!enNota && <>
          <input ref={elegir} type="file" multiple accept={ACEPTA} className="hidden" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; if (l.length) void agregar(l); }} />
          <button type="button" aria-label="Adjuntar archivo" title="Adjuntar foto, video, audio o documento" onClick={() => elegir.current?.click()} className={BOTON}><Paperclip className="h-5 w-5" /></button>
        </>}
        <textarea ref={caja} rows={1} value={texto} maxLength={enNota ? 2000 : 4000} aria-label={enNota ? "Nota interna" : "Mensaje para el cliente"}
          placeholder={enNota ? "Escribe una nota para tu equipo" : archivos.length ? "Agrega un mensaje (opcional)" : "Escribe un mensaje"}
          onChange={(e) => { setTexto(e.target.value); if (!enNota && e.target.value.trim()) teclea(); }}
          onPaste={(e) => { const l = [...e.clipboardData.files]; if (l.length && !enNota) { e.preventDefault(); void agregar(l); } }}
          onKeyDown={(e) => {
            if (atajos?.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setI((i + (e.key === "ArrowDown" ? 1 : atajos.length - 1)) % atajos.length); return; }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); usar(atajos[i] ?? atajos[0]); return; }
              if (e.key === "Escape") { setTexto(""); return; }
            }
            // En el celular Enter hace un renglón nuevo, como en WhatsApp.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void mandar(); }
          }}
          className={cn("max-h-[200px] min-h-11 min-w-0 flex-1 resize-none rounded-lg border px-2.5 py-2.5 text-base leading-5 outline-none placeholder:text-muted-foreground md:min-h-9 md:py-2 md:text-sm", enNota ? "border-amber-300 bg-card focus:border-amber-500" : "border-transparent bg-muted focus:border-border focus:bg-card")} />
        {!enNota && !archivos.length && <button type="button" aria-label="Programar mensaje" title="Programar para más tarde" onClick={() => programar(texto.trim(), () => setTexto(""))} className={BOTON}><CalendarClock className="h-5 w-5" /></button>}
        {voz ? <GrabadoraVoz deshabilitado={false} alError={(m) => toast.error(m)} alGrabar={async (f) => enviar("", [await preparar(f)])} />
          : <button type="button" aria-label={enNota ? "Guardar nota" : "Enviar"} disabled={guardando || cargando > 0 || (!texto.trim() && !archivos.length)} onClick={() => void mandar()} className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-[9px] text-white disabled:opacity-40 md:h-9 md:w-9", enNota ? "bg-amber-700" : "bg-primary")}>{enNota ? <StickyNote className="h-[18px] w-[18px]" /> : <Send className="h-[18px] w-[18px]" />}</button>}
      </div>
    </div>
  );
}
