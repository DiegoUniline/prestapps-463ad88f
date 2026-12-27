import type { ReactNode } from "react";
import { ESTADOS, type EstadoVisita } from "@/lib/supervision";
import { cn } from "@/lib/utils";

const ORDEN: EstadoVisita[] = ["pago", "sinPago", "falta"];

/** Barra de visitas: cuántos abonaron, cuántos no y cuántos faltan. */
export function BarraVisitas({ n, alto = "h-2", oscuro }: { n: Record<EstadoVisita, number>; alto?: string; oscuro?: boolean }) {
  const texto = ORDEN.map((e) => `${ESTADOS[e].texto}: ${n[e]}`).join(". ");
  if (!ORDEN.some((e) => n[e])) return <div className={cn("rounded-full", alto, oscuro ? "bg-white/15" : "bg-muted")} role="img" aria-label="Sin visitas para hoy" />;
  return (
    <div className={cn("flex gap-0.5 overflow-hidden rounded-full", alto)} role="img" aria-label={texto} title={texto}>
      {ORDEN.map((e) => n[e] > 0 && <div key={e} style={{ flexGrow: n[e], background: e === "falta" ? (oscuro ? "rgba(255,255,255,.22)" : "#d4d4d8") : ESTADOS[e].color }} />)}
    </div>
  );
}

export function Punto({ estado, className }: { estado: EstadoVisita; className?: string }) {
  const falta = estado === "falta";
  return (
    <span aria-hidden className={cn("inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold", falta && "border-2 border-zinc-500 bg-white", className)}
      style={falta ? undefined : { background: ESTADOS[estado].color, color: estado === "pago" ? "#fff" : "#161619" }}>{ESTADOS[estado].signo}</span>
  );
}

export function Anillo({ parte, children }: { parte: number; children: ReactNode }) {
  const r = 42, largo = 2 * Math.PI * r;
  return (
    <div className="relative h-24 w-24 shrink-0 md:h-28 md:w-28">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,.15)" strokeWidth="9" />
        {parte > 0 && <circle cx="50" cy="50" r={r} fill="none" stroke="hsl(var(--primary))" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${Math.min(1, parte) * largo} ${largo}`} className="transition-[stroke-dasharray] duration-700" />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}
