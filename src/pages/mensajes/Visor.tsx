import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Loader2, RotateCw, X } from "lucide-react";
import { horaMsj, type Mensaje } from "@/lib/mensajes";
import { useArchivo } from "./piezas";

const BOTON = "grid h-11 w-11 place-items-center rounded-full hover:bg-white/10";

/** Fotos y videos de la conversación a pantalla completa: flechas, teclado o deslizar. */
export function Visor({ medios, inicial, cerrar }: { medios: Mensaje[]; inicial: string; cerrar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), toque = useRef<{ x: number; y: number } | null>(null);
  const [i, setI] = useState(() => Math.max(0, medios.findIndex((m) => m.id === inicial)));
  const m = medios[Math.min(i, medios.length - 1)];
  const ir = (p: number) => setI((n) => Math.min(medios.length - 1, Math.max(0, n + p)));
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  if (!m) return null;
  return (
    <dialog ref={ref} aria-label={`${m.tipo === "video" ? "Video" : "Foto"} ${i + 1} de ${medios.length}`} onClose={cerrar} onKeyDown={(e) => { if (e.key === "ArrowLeft") ir(-1); if (e.key === "ArrowRight") ir(1); }}
      onTouchStart={(e) => { toque.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={(e) => { const a = toque.current, t = e.changedTouches[0]; toque.current = null; if (a && Math.abs(t.clientX - a.x) > 50 && Math.abs(t.clientX - a.x) > Math.abs(t.clientY - a.y)) ir(t.clientX < a.x ? 1 : -1); }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-[#161619]/95 p-0 text-white">
      <div className="flex h-full flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
        <header className="flex items-center gap-2 px-2 py-2 md:px-4">
          <button type="button" aria-label="Cerrar" onClick={() => ref.current?.close()} className={BOTON}><X className="h-5 w-5" /></button>
          <p className="min-w-0 flex-1 truncate text-sm text-white/80">{i + 1} de {medios.length} · {m.direccion === "entrante" ? "Cliente" : "Enviado"} · {horaMsj(m.created_at)}</p>
          <Descargar key={m.id} m={m} />
        </header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 md:px-16">
          <Medio key={m.id} m={m} />
          {i > 0 && <button type="button" aria-label="Anterior" onClick={() => ir(-1)} className={`${BOTON} absolute left-1 bg-black/40 md:left-4`}><ChevronLeft className="h-6 w-6" /></button>}
          {i < medios.length - 1 && <button type="button" aria-label="Siguiente" onClick={() => ir(1)} className={`${BOTON} absolute right-1 bg-black/40 md:right-4`}><ChevronRight className="h-6 w-6" /></button>}
        </div>
        {m.texto && <p className="mx-auto max-h-24 max-w-3xl overflow-y-auto whitespace-pre-wrap break-words px-4 py-3 text-center">{m.texto}</p>}
      </div>
    </dialog>
  );
}

function Medio({ m }: { m: Mensaje }) {
  const a = useArchivo(m);
  if (a.error) return <button type="button" onClick={() => void a.pedir().catch(() => undefined)} className="flex items-center gap-2"><RotateCw className="h-4 w-4" />No se pudo cargar. Reintentar</button>;
  if (!a.url) return <Loader2 className="h-8 w-8 animate-spin" />;
  return m.tipo === "video" ? <video controls autoPlay playsInline src={a.url} className="max-h-full max-w-full" /> : <img src={a.url} alt={m.texto || "Foto"} className="max-h-full max-w-full object-contain" />;
}
function Descargar({ m }: { m: Mensaje }) {
  const { url } = useArchivo(m);
  return url ? <a href={url} target="_blank" rel="noreferrer" download={m.archivo?.nombre || true} aria-label="Descargar" className={BOTON}><Download className="h-5 w-5" /></a> : null;
}
