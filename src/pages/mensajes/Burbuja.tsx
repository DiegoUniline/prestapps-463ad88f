import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertCircle, Ban, Bot, Check, CheckCheck, ChevronDown, Clock, Copy, Download, FileText, Forward, Loader2, Maximize2, Reply, RotateCw, Smile, SmilePlus, StickyNote, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { horaMsj, resumen, trozos, type EstadoMensaje, type Mensaje } from "@/lib/mensajes";
import { cn } from "@/lib/utils";
import { useGestosMensaje } from "./gestos";
import { Menu, useArchivo, type Accion } from "./piezas";
import { ReproductorAudio } from "./ReproductorAudio";

const ESTADO: Record<EstadoMensaje, string> = { recibido: "Recibido", pendiente: "Enviando", enviado: "Enviado", entregado: "Entregado", leido: "Leído", fallido: "No se envió" };
function Palomitas({ estado }: { estado: EstadoMensaje }) {
  const Icono = estado === "pendiente" ? Clock : estado === "fallido" ? AlertCircle : estado === "enviado" ? Check : CheckCheck;
  return <span title={ESTADO[estado]}><Icono aria-hidden className={cn("h-3.5 w-3.5", estado === "leido" && "text-blue-600 dark:text-sky-400", estado === "fallido" && "text-destructive")} /><span className="sr-only">{ESTADO[estado]}</span></span>;
}

export const Texto = ({ children }: { children: string }) => <>{trozos(children).map((x, i) => x.t === "negrita" ? <b key={i}>{x.v}</b> : x.t === "cursiva" ? <i key={i}>{x.v}</i>
  : x.t === "enlace" ? <a key={i} href={x.v} target="_blank" rel="noreferrer" className="break-all text-sky-700 underline underline-offset-2 dark:text-sky-300">{x.v}</a> : x.v)}</>;

const CON_ARCHIVO = ["imagen", "sticker", "audio", "video", "documento"];
export const esMedio = (m: Mensaje) => (m.tipo === "imagen" || m.tipo === "video") && !!m.archivo && !m.eliminado_at;

function Archivo({ m, ver }: { m: Mensaje; ver: () => void }) {
  const visible = m.tipo !== "documento";
  const { url, error, cargando, pedir } = useArchivo(m, visible);
  const abrir = useMutation({ mutationFn: pedir, onSuccess: (u) => window.open(u, "_blank", "noopener"), onError: (e: Error) => toast.error(e.message) });
  if (!m.archivo) return <p className="mb-1 rounded-[10px] bg-black/5 px-3 py-2 text-xs text-muted-foreground dark:bg-white/10">El archivo ya no está disponible</p>;
  if (visible && error) return <button type="button" onClick={() => void pedir().catch(() => undefined)} className="mb-1 flex items-center gap-2 rounded-[10px] bg-black/5 px-3 py-2 text-xs dark:bg-white/10"><RotateCw className="h-3.5 w-3.5" />No se pudo cargar. Reintentar</button>;
  if (visible && !url) return <div role="status" className={cn("mb-1 grid max-w-full place-items-center rounded-[10px] bg-black/5 dark:bg-white/10", m.tipo === "audio" ? "h-12 w-64" : "h-40 w-64")}>{cargando && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}</div>;
  if (m.tipo === "audio") return <ReproductorAudio key={url} url={url!} />;
  if (m.tipo === "video") return (
    <div className="relative mb-1"><video controls preload="metadata" playsInline src={url} className="max-h-80 w-72 max-w-full rounded-[10px] bg-black" />
      <button type="button" onClick={ver} aria-label="Ver video en pantalla completa" className="absolute left-1.5 top-1.5 grid h-9 w-9 place-items-center rounded-full bg-black/50 text-white hover:bg-black/70"><Maximize2 className="h-4 w-4" /></button></div>
  );
  if (m.tipo === "sticker") return <img src={url} alt="Sticker" className="mb-1 h-32 w-32 object-contain" />;
  if (visible) return <button type="button" onClick={ver} aria-label="Ver foto completa" className="mb-1 block overflow-hidden rounded-[10px]"><img src={url} alt={m.texto || "Foto"} loading="lazy" className="max-h-80 min-h-24 w-72 max-w-full object-cover" /></button>;
  return (
    <button type="button" disabled={abrir.isPending} onClick={() => abrir.mutate()} className="mb-1 flex w-72 max-w-full items-center gap-2 rounded-[10px] bg-black/5 px-3 py-2.5 text-left hover:bg-black/10 dark:bg-white/10">
      <FileText className="h-5 w-5 shrink-0 text-primary" /><span className="min-w-0 flex-1 truncate font-semibold">{m.archivo.nombre || m.texto || "Documento"}</span>
      {abrir.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 shrink-0 text-primary" />}
    </button>
  );
}

const EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
function Reacciones({ actual, sale, elegir, cerrar }: { actual: string | null; sale: boolean; elegir: (e: string) => Promise<unknown>; cerrar: () => void }) {
  const poner = useMutation({ mutationFn: elegir, onSuccess: cerrar, onError: (e: Error) => toast.error(e.message) });
  return (
    <div role="dialog" aria-label="Reaccionar al mensaje" onKeyDown={(e) => e.key === "Escape" && cerrar()} className={cn("absolute bottom-full z-20 mb-1 flex items-center gap-0.5 rounded-full border bg-card p-1 shadow-lg", sale ? "right-0" : "left-0")}>
      {EMOJIS.map((e, i) => <button key={e} type="button" autoFocus={i === 0} disabled={poner.isPending} aria-pressed={actual === e} aria-label={actual === e ? `Quitar ${e}` : `Reaccionar ${e}`} onClick={() => poner.mutate(actual === e ? "" : e)}
        className={cn("grid h-10 w-10 place-items-center rounded-full text-xl transition-transform hover:scale-110 disabled:opacity-50", actual === e && "bg-primary/15", poner.isPending && poner.variables === e && "animate-pulse")}>{e}</button>)}
      <button type="button" onClick={cerrar} aria-label="Cerrar" className="grid h-10 w-10 place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
    </div>
  );
}

export interface PropsBurbuja {
  m: Mensaje; citado: Mensaje | null; autor: string | null; asistente: string | null; eliminadoPor: string | null; conAnterior: boolean; conSiguiente: boolean; ver: () => void;
  responder?: () => void; reaccionar?: (emoji: string) => Promise<unknown>; reenviar?: () => void; eliminar?: () => void; reintentar?: () => void;
}
export function Burbuja({ m, citado, autor, asistente, eliminadoPor, conAnterior, conSiguiente, ver, responder, reaccionar, reenviar, eliminar, reintentar }: PropsBurbuja) {
  const [menu, setMenu] = useState(false), [eligiendo, setEligiendo] = useState(false);
  const sale = m.direccion === "saliente", ia = m.origen === "ia", borrado = !!m.eliminado_at, fallo = m.estado === "fallido", local = m.estado === "pendiente" || fallo;
  const reacciona = reaccionar && !local && !borrado;
  const lista: (Accion | false | undefined)[] = borrado ? [] : [
    responder && !local && { id: "responder", texto: "Responder", icono: Reply, hacer: responder },
    reacciona && { id: "reaccionar", texto: "Reaccionar", icono: SmilePlus, hacer: () => setEligiendo(true) },
    reenviar && !!m.texto && !local && { id: "reenviar", texto: "Reenviar", icono: Forward, hacer: reenviar },
    !!m.texto && { id: "copiar", texto: "Copiar texto", icono: Copy, hacer: () => void navigator.clipboard?.writeText(m.texto).catch(() => undefined) },
    eliminar && !local && { id: "eliminar", texto: "Eliminar", icono: Trash2, hacer: eliminar },
  ];
  const acciones = lista.filter((a): a is Accion => !!a);
  const { desplazamiento, listoParaResponder, manejadores } = useGestosMensaje({ alMenu: () => acciones.length > 0 && setMenu(true), alResponder: () => responder?.(), puedeDeslizar: !!responder && !local && !borrado });

  const firma = !sale || ia || conSiguiente ? null : m.origen === "sistema" ? "Aviso automático" : m.origen === "celular" ? "Desde el celular" : autor;
  const hora = `${firma ? `${firma} · ` : ""}${horaMsj(m.created_at)}`;
  const meta = <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] leading-4 tabular-nums text-muted-foreground"><time dateTime={m.created_at}>{hora}</time>{sale && <Palomitas estado={m.estado} />}</span>;
  // Como WhatsApp: al final del texto va un hueco invisible del ancho de la hora y la hora se pinta encima.
  const conHora = (hijo: ReactNode, clase?: string) => <div className="relative"><p className={cn("whitespace-pre-wrap break-words", clase)}>{hijo}<span aria-hidden data-hora={hora} className={cn("invisible inline-block whitespace-nowrap pl-2.5 text-[11px] leading-3 tabular-nums after:content-[attr(data-hora)]", sale && "pr-[19px]")} /></p><span className="absolute -bottom-1 right-0">{meta}</span></div>;
  const conTexto = !!m.texto && !(m.tipo === "documento" && m.texto === m.archivo?.nombre);

  return (
    <div className={cn("group relative flex touch-pan-y", sale ? "justify-end" : "justify-start")} {...manejadores}>
      {desplazamiento > 0 && <span aria-hidden className="absolute left-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-card shadow-sm" style={{ opacity: Math.min(1, desplazamiento / 56) }}><Reply className={cn("h-4 w-4", listoParaResponder ? "text-primary" : "text-muted-foreground")} /></span>}
      <div className={cn("relative max-w-[85%] rounded-xl border px-[11px] py-2 text-[14px] leading-[1.45] [-webkit-touch-callout:none] select-none md:max-w-[62%] md:select-text md:text-[13.5px]",
        !sale ? "bg-card" : ia ? "border-transparent bg-[#e8ebef] dark:bg-zinc-700" : "border-transparent bg-[#fcdfe7] dark:bg-[#5a2536]",
        conAnterior && (sale ? "rounded-tr" : "rounded-tl"), fallo && "ring-1 ring-destructive/40", menu && "ring-2 ring-primary/30", !borrado && (m.reaccion_cliente || m.reaccion_negocio) && "mb-5", !desplazamiento && "transition-transform")}
        style={desplazamiento ? { transform: `translateX(${desplazamiento}px)` } : undefined}>
        {eligiendo && reaccionar && <Reacciones actual={m.reaccion_negocio} sale={sale} elegir={reaccionar} cerrar={() => setEligiendo(false)} />}
        {!borrado && (m.reaccion_cliente || m.reaccion_negocio) && (
          <span className={cn("absolute -bottom-5 z-10 flex gap-0.5", sale ? "right-2" : "left-2")}>
            {m.reaccion_cliente && <span title="Reacción del cliente" className="rounded-full border bg-card px-1.5 text-sm leading-6 shadow-sm">{m.reaccion_cliente}</span>}
            {m.reaccion_negocio && <span title="Tu reacción" className="rounded-full border border-primary/40 bg-card px-1.5 text-sm leading-6 shadow-sm">{m.reaccion_negocio}</span>}
          </span>
        )}
        <span className="pointer-events-none absolute right-1.5 top-1 z-10">
          <Menu etiqueta="Opciones del mensaje" acciones={acciones} open={menu} onOpenChange={setMenu} align={sale ? "end" : "start"} sinFoco className="pointer-events-none grid h-7 w-7 place-items-center rounded-full bg-card text-muted-foreground opacity-0 shadow-sm focus-visible:opacity-100 aria-expanded:opacity-100 md:pointer-events-auto md:group-hover:opacity-100"><ChevronDown className="h-4 w-4" /></Menu>
        </span>
        {ia && !conAnterior && <p className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold text-violet-700 dark:text-violet-200"><Bot className="h-3 w-3" />{asistente ?? "Asistente"} · IA</p>}
        {citado && !borrado && <div className="mb-1.5 rounded-lg border-l-[3px] border-primary bg-black/5 px-2.5 py-1 text-xs dark:bg-white/10"><p className="font-semibold text-primary">{citado.direccion === "saliente" ? "Tú" : "Cliente"}</p><p className="line-clamp-2 text-muted-foreground">{resumen(citado)}</p></div>}
        {borrado ? conHora(<><Ban className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" />{!m.eliminado_por && !sale ? "El cliente eliminó este mensaje" : `Mensaje eliminado${eliminadoPor ? ` por ${eliminadoPor}` : ""}`}</>, "italic text-muted-foreground") : <>
          {CON_ARCHIVO.includes(m.tipo) && <Archivo m={m} ver={ver} />}
          {conTexto ? conHora(<Texto>{m.texto}</Texto>) : <span className="mt-0.5 flex justify-end">{meta}</span>}
        </>}
        {fallo && <p className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-destructive/20 pt-1.5 text-xs text-destructive"><span className="min-w-0 flex-1">{m.error || "WhatsApp no lo entregó"}</span>{reintentar && <button type="button" onClick={reintentar} className="inline-flex min-h-8 items-center gap-1 font-semibold"><RotateCw className="h-3.5 w-3.5" />Reintentar</button>}</p>}
        {reacciona && !eligiendo && <button type="button" aria-label="Reaccionar" title="Reaccionar" onClick={() => setEligiendo(true)} className={cn("absolute top-1/2 hidden h-8 w-8 -translate-y-1/2 place-items-center rounded-full border bg-card text-muted-foreground opacity-0 shadow-sm hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 md:grid", sale ? "right-full mr-1.5" : "left-full ml-1.5")}><Smile className="h-[18px] w-[18px]" /></button>}
      </div>
    </div>
  );
}

export const Nota = ({ m, autor }: { m: Mensaje; autor: string | null }) => (
  <div className="mx-auto w-full max-w-xl rounded-[14px] border border-amber-300 bg-amber-50 px-3.5 py-2 text-[13.5px] dark:border-amber-500/40 dark:bg-amber-500/15">
    <p className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200"><StickyNote className="h-3.5 w-3.5" />Nota interna{autor && ` · ${autor}`} · {horaMsj(m.created_at)}</p>
    <p className="whitespace-pre-wrap break-words">{m.texto}</p>
  </div>
);
