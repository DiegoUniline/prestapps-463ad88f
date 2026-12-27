import { CUOTA, type Letra } from "@/lib/historia";
import { cn } from "@/lib/utils";

export function CuadroCuota({ letra, titulo, className }: { letra: Letra; titulo?: string; className?: string }) {
  const c = CUOTA[letra];
  return (
    <span title={titulo ?? c.texto} className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-extrabold", className)}
      style={{ background: c.color, color: letra === "t" || letra === "n" ? "#fff" : "#161619" }}><span aria-hidden>{c.signo}</span><span className="sr-only">{titulo ?? c.texto}</span></span>
  );
}

/** Sus últimas cuotas, de la más vieja a la más nueva. */
export const Tira = ({ letras }: { letras: string | null }) => letras
  ? <span className="inline-flex gap-0.5">{[...letras].map((l, i) => <CuadroCuota key={i} letra={l as Letra} className="h-4 w-4 text-[9px]" />)}</span>
  : <span className="text-xs text-muted-foreground">Primer pago</span>;

export const LeyendaCuotas = () => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {(["t", "d", "p", "n"] as const).map((l) => <li key={l} className="flex items-center gap-1.5"><CuadroCuota letra={l} className="h-4 w-4 text-[9px]" />{CUOTA[l].texto}</li>)}
  </ul>
);
