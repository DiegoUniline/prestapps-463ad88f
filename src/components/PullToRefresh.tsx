import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { empujar } from "@/lib/cola";

const UMBRAL = 80;

/** El dedo empezó dentro de algo que se desplaza o se arrastra por su cuenta (lista, mapa, control deslizante). */
function ajeno(t: EventTarget | null, limite: HTMLElement): boolean {
  let el = t instanceof Element ? t : null;
  if (el?.closest('.leaflet-container,[role="slider"],input,textarea,select')) return true;
  for (; el && el !== limite; el = el.parentElement) if (el.scrollTop > 0) return true;
  return false;
}

/** Arrastrar hacia abajo desde el inicio de la página sincroniza. */
export function PullToRefresh({ children }: { children: React.ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  const [distancia, setDistancia] = useState(0);
  const [activo, setActivo] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    let inicio: { x: number; y: number } | null = null;
    let jalando = false;
    let d = 0;
    let ocupado = false;
    const mover = (v: number) => { d = v; setDistancia(v); };

    const sincronizar = async () => {
      ocupado = true;
      setActivo(true);
      try {
        if (navigator.onLine) {
          await empujar();
          await queryClient.invalidateQueries({ refetchType: "all" });
          toast.success("Datos sincronizados");
        } else toast.info("Sin conexión. Se sincroniza al volver la señal");
      } finally {
        ocupado = false;
        setActivo(false);
      }
    };
    const alTocar = (e: TouchEvent) => {
      jalando = false;
      // La página completa se desplaza: solo cuenta si ya está hasta arriba.
      inicio = !ocupado && e.touches.length === 1 && window.scrollY <= 0 && !ajeno(e.target, el) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const alMover = (e: TouchEvent) => {
      if (!inicio) return;
      const dy = e.touches[0].clientY - inicio.y;
      if (!jalando) {
        if (dy <= 0 || Math.abs(e.touches[0].clientX - inicio.x) > dy) { inicio = null; return; }
        if (dy < 10) return;
        jalando = true;
      }
      if (e.cancelable) e.preventDefault();
      mover(Math.max(0, Math.min(dy * 0.5, 120)));
    };
    const alSoltar = () => {
      if (jalando && d >= UMBRAL) void sincronizar();
      inicio = null;
      jalando = false;
      if (d) mover(0);
    };

    el.addEventListener("touchstart", alTocar, { passive: true });
    el.addEventListener("touchmove", alMover, { passive: false });
    el.addEventListener("touchend", alSoltar, { passive: true });
    el.addEventListener("touchcancel", alSoltar, { passive: true });
    return () => {
      el.removeEventListener("touchstart", alTocar);
      el.removeEventListener("touchmove", alMover);
      el.removeEventListener("touchend", alSoltar);
      el.removeEventListener("touchcancel", alSoltar);
    };
  }, [queryClient]);

  const progreso = Math.min(distancia / UMBRAL, 1);
  return (
    <div ref={caja} className="relative flex-1 overflow-auto">
      <div className="flex items-center justify-center gap-2 overflow-hidden text-sm text-muted-foreground transition-[height] duration-200 ease-out" style={{ height: activo ? 48 : distancia, opacity: activo ? 1 : progreso }}>
        <Loader2 className={activo ? "h-5 w-5 animate-spin" : "h-5 w-5"} style={activo ? undefined : { transform: `rotate(${progreso * 360}deg)` }} />
        <span>{activo ? "Sincronizando…" : progreso >= 1 ? "Suelta para sincronizar" : "Arrastra para sincronizar"}</span>
      </div>
      {children}
    </div>
  );
}
