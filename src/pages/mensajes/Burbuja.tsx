import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, Bot, Check, CheckCheck, Clock, Download, FileText, Loader2, RotateCw, Smartphone, StickyNote } from "lucide-react";
import { toast } from "sonner";
import { llamarFuncion } from "@/lib/funciones";
import { horaMsj, trozos, type EstadoMensaje, type Mensaje } from "@/lib/mensajes";
import { cn } from "@/lib/utils";

const ESTADO: Record<EstadoMensaje, string> = { recibido: "Recibido", pendiente: "Enviando", enviado: "Enviado", entregado: "Entregado", leido: "Leído", fallido: "No se envió" };
function Palomitas({ estado }: { estado: EstadoMensaje }) {
  const Icono = estado === "pendiente" ? Clock : estado === "fallido" ? AlertCircle : estado === "enviado" ? Check : CheckCheck;
  return <span title={ESTADO[estado]}><Icono aria-hidden className={cn("h-3.5 w-3.5", estado === "leido" && "text-sky-600", estado === "fallido" && "text-destructive")} /><span className="sr-only">{ESTADO[estado]}</span></span>;
}

export const Texto = ({ children }: { children: string }) => <>{trozos(children).map((x, i) => x.t === "negrita" ? <b key={i}>{x.v}</b> : x.t === "cursiva" ? <i key={i}>{x.v}</i>
  : x.t === "enlace" ? <a key={i} href={x.v} target="_blank" rel="noreferrer" className="break-all text-sky-700 underline underline-offset-2 dark:text-sky-300">{x.v}</a> : x.v)}</>;

const pedirUrl = (id: string) => llamarFuncion<{ url: string }>("wa-mensajes", { action: "archivo", mensaje_id: id }).then((r) => r.url);

function Archivo({ m }: { m: Mensaje }) {
  const visible = ["imagen", "sticker", "audio", "video"].includes(m.tipo);
  const { data: url, isLoading, isError, refetch } = useQuery({
    queryKey: ["wa", "archivo", m.id], enabled: visible && !!m.archivo && !m.archivo.url?.startsWith("blob:"), staleTime: 50 * 60_000, retry: false, queryFn: () => pedirUrl(m.id),
  });
  const abrir = useMutation({ mutationFn: () => pedirUrl(m.id), onSuccess: (u) => window.open(u, "_blank", "noopener"), onError: (e: Error) => toast.error(e.message) });
  const src = m.archivo?.url ?? url;
  if (!m.archivo) return <p className="mb-1 rounded-lg bg-black/5 px-3 py-2 text-xs text-muted-foreground dark:bg-white/10">El archivo ya no está disponible</p>;
  if (visible && isError) return <button type="button" onClick={() => refetch()} className="mb-1 flex items-center gap-2 rounded-lg bg-black/5 px-3 py-2 text-xs dark:bg-white/10"><RotateCw className="h-3.5 w-3.5" />No se pudo cargar. Reintentar</button>;
  if (visible && (isLoading || !src)) return <div className={cn("mb-1 grid place-items-center rounded-lg bg-black/5 dark:bg-white/10", m.tipo === "audio" ? "h-12 w-56" : "h-40 w-56")}><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (m.tipo === "audio") return <audio controls preload="none" src={src} className="mb-1 h-11 w-64 max-w-full" />;
  if (m.tipo === "video") return <video controls preload="metadata" src={src} className="mb-1 max-h-80 w-64 max-w-full rounded-lg bg-black" />;
  if (visible) return <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={m.texto || "Foto"} className={cn("mb-1 rounded-lg object-cover", m.tipo === "sticker" ? "h-32 w-32" : "max-h-80 min-h-24 w-64 max-w-full")} /></a>;
  return (
    <button type="button" disabled={abrir.isPending} onClick={() => abrir.mutate()} className="mb-1 flex w-64 max-w-full items-center gap-3 rounded-lg bg-black/5 px-3 py-2.5 text-left hover:bg-black/10 dark:bg-white/10">
      <FileText className="h-6 w-6 shrink-0 text-primary" /><span className="min-w-0 flex-1 truncate text-sm font-medium">{m.archivo.nombre || m.texto || "Documento"}</span>
      {abrir.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 shrink-0" />}
    </button>
  );
}

export function Burbuja({ m, autor, conAnterior, conSiguiente, reintentar }: { m: Mensaje; autor: string | null; conAnterior: boolean; conSiguiente: boolean; reintentar?: () => void }) {
  if (m.direccion === "nota") {
    return (
      <div className="mx-auto my-2 max-w-[min(85%,34rem)] rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-500/40 dark:bg-amber-500/15">
        <p className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200"><StickyNote className="h-3.5 w-3.5" />{autor === "Tú" ? "Tu nota" : `Nota de ${autor ?? "tu equipo"}`} · solo la ve tu equipo</p>
        <p className="whitespace-pre-wrap break-words">{m.texto}</p>
        <p className="text-right text-[11px] tabular-nums text-muted-foreground">{horaMsj(m.created_at)}</p>
      </div>
    );
  }
  const sale = m.direccion === "saliente", ia = m.origen === "ia";
  const etiqueta = ia ? autor ?? "Asistente" : m.origen === "sistema" ? "Aviso automático" : m.origen === "celular" ? "Desde el celular" : autor;
  const nombreDoc = m.tipo === "documento" && m.texto === m.archivo?.nombre;
  return (
    <div className={cn("flex", sale ? "justify-end" : "justify-start", conAnterior ? "mt-0.5" : "mt-3")}>
      <div className="max-w-[min(85%,34rem)]">
        <div className={cn("rounded-2xl px-3 py-2 text-[15px] leading-snug shadow-sm md:text-sm", ia ? "bg-violet-100 dark:bg-violet-500/25" : sale ? "bg-pink-100 dark:bg-primary/25" : "bg-card",
          sale ? conSiguiente || "rounded-br-md" : conSiguiente || "rounded-bl-md")}>
          {sale && !conAnterior && etiqueta && <p className={cn("mb-0.5 flex items-center gap-1 text-xs font-semibold", ia ? "text-violet-800 dark:text-violet-200" : "text-primary")}>
            {ia ? <Bot className="h-3.5 w-3.5" /> : m.origen === "celular" ? <Smartphone className="h-3.5 w-3.5" /> : null}{etiqueta}</p>}
          {["imagen", "sticker", "audio", "video", "documento"].includes(m.tipo) && <Archivo m={m} />}
          {m.texto && !nombreDoc && <p className="whitespace-pre-wrap break-words"><Texto>{m.texto}</Texto></p>}
          <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] tabular-nums text-muted-foreground">{horaMsj(m.created_at)}{sale && <Palomitas estado={m.estado} />}</p>
        </div>
        {m.estado === "fallido" && <p className="mt-1 text-right text-xs text-destructive">{m.error || "WhatsApp no lo entregó"}{reintentar && <button type="button" onClick={reintentar} className="ml-2 inline-flex items-center gap-1 font-semibold underline"><RotateCw className="h-3 w-3" />Reintentar</button>}</p>}
      </div>
    </div>
  );
}
