import { useEffect, useRef } from "react";

/** Recuadro para firmar con el dedo. Entrega los trazos como listas de x,y en puntos de pantalla. */
export function FirmaDedo({ trazos, onCambio, onMedida }: { trazos: number[][]; onCambio: (t: number[][]) => void; onMedida: (ancho: number, alto: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const actual = useRef<number[] | null>(null);
  const hechos = useRef(trazos);
  hechos.current = trazos;

  const pintar = () => {
    const c = ref.current, x = c?.getContext("2d");
    if (!c || !x) return;
    const k = window.devicePixelRatio || 1;
    x.setTransform(k, 0, 0, k, 0, 0);
    x.clearRect(0, 0, c.width, c.height);
    Object.assign(x, { lineWidth: 3, lineCap: "round", lineJoin: "round", strokeStyle: "#0E1A59" });
    for (const t of actual.current ? [...hechos.current, actual.current] : hechos.current) {
      x.beginPath();
      x.moveTo(t[0], t[1]);
      if (t.length < 4) x.lineTo(t[0] + 0.1, t[1]);
      for (let i = 2; i < t.length; i += 2) x.lineTo(t[i], t[i + 1]);
      x.stroke();
    }
  };
  useEffect(pintar, [trazos]);
  useEffect(() => {
    const c = ref.current!;
    const medir = () => {
      const { width, height } = c.getBoundingClientRect(), k = window.devicePixelRatio || 1;
      if (!width) return;
      c.width = Math.round(width * k);
      c.height = Math.round(height * k);
      onMedida(width, height);
      pintar();
    };
    const o = new ResizeObserver(medir);
    o.observe(c);
    return () => o.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const punto = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10];
  };
  const soltar = () => {
    if (!actual.current) return;
    const t = [...hechos.current, actual.current];
    actual.current = null;
    onCambio(t);
  };
  return (
    <canvas
      ref={ref} role="img" aria-label="Espacio para tu firma" className="block h-full w-full cursor-crosshair touch-none select-none"
      onPointerDown={(e) => { if (actual.current) return; e.currentTarget.setPointerCapture(e.pointerId); actual.current = punto(e); pintar(); }}
      onPointerMove={(e) => {
        if (!actual.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const t = actual.current;
        for (const p of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
          const [x, y] = punto(p);
          if (Math.hypot(x - t[t.length - 2], y - t[t.length - 1]) >= 1.5) t.push(x, y);
        }
        pintar();
      }}
      onPointerUp={soltar} onPointerCancel={soltar}
    />
  );
}
