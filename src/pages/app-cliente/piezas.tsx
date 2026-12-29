import { createContext, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronLeft, CreditCard, Home, Loader2, Star } from "lucide-react";
import { dinero, type InicioCli } from "@/lib/appCliente";
import type { Bandeja } from "@/lib/avisosCliente";
import { cn } from "@/lib/utils";

/** Datos y acciones del cliente que ya entró. */
export interface App {
  d: InicioCli; token: string; base: string; slug: string;
  /** Avisos y promociones; null mientras carga. */
  b: Bandeja | null; ponerB: (b: Bandeja) => void;
  /** Cambia algo en la base y deja la pantalla con lo que responde. */
  hacer: (accion: string, datos: Record<string, unknown>) => Promise<boolean>;
  actualizar: () => Promise<InicioCli | undefined>;
  vencida: () => void; salir: () => void;
}
export const AppCtx = createContext<App | null>(null);
export const useApp = () => {
  const a = useContext(AppCtx)!;
  return { ...a, $: (n: number) => dinero(n, a.d.empresa.simbolo) };
};

export const GRIS = "text-[#5F6169]";
/** El color de la empresa puede ser casi negro: sobre fondo oscuro se aclara para que el botón se vea. */
export const COLOR_OSCURO = "bg-[var(--cd)]";

export const Hoja = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("mx-auto flex min-h-[100dvh] w-full max-w-md flex-col bg-[#F4F4F6] text-[#161619]", className)}>{children}</div>
);

export const Cabeza = ({ children, className }: { children: ReactNode; className?: string }) => (
  <section className={cn("rounded-b-[34px] bg-[#161619] pb-6 pt-[env(safe-area-inset-top)] text-white", className)}>{children}</section>
);

export function Arriba({ titulo, a }: { titulo: string; a?: string }) {
  const { base } = useApp();
  return (
    <header className="flex h-16 items-center gap-1 px-3">
      <Link to={a ?? base} aria-label="Volver" className="flex h-12 w-12 items-center justify-center rounded-2xl"><ChevronLeft className="h-7 w-7" /></Link>
      <h1 className="min-w-0 truncate text-lg font-bold">{titulo}</h1>
    </header>
  );
}

export const Cifra = ({ children }: { children: ReactNode }) => (
  <p className={cn("font-bold leading-none tracking-[-0.045em] tabular-nums", String(children).length > 8 ? "text-[48px]" : "text-[68px]")}>{children}</p>
);

type BotonP = React.ButtonHTMLAttributes<HTMLButtonElement> & { cargando?: boolean };
export const Boton = ({ className, cargando, children, disabled, ...p }: BotonP) => (
  <button type="button" disabled={disabled || cargando} className={cn("flex min-h-[60px] w-full items-center justify-center gap-2 rounded-[18px] bg-[var(--c)] px-4 text-[17px] font-bold text-white disabled:opacity-60", className)} {...p}>
    {cargando && <Loader2 className="h-5 w-5 animate-spin" />}{children}
  </button>
);
export const claseBoton = "flex min-h-[58px] flex-1 items-center justify-center gap-2 rounded-[18px] px-3 text-center text-[16px] font-bold";

/** Un cuadro por pago; con muchos, una sola barra. */
export function Barras({ total, listos, alto = "h-6", siguiente }: { total: number; listos: number; alto?: string; siguiente?: boolean }) {
  const texto = `${listos} de ${total} pagos hechos`;
  if (total > 20) return <div role="img" aria-label={texto} className={cn("overflow-hidden rounded-lg bg-[#E1E1E6]", alto)}><div className="h-full rounded-lg bg-[#15803D]" style={{ width: `${(listos / total) * 100}%` }} /></div>;
  return (
    <div role="img" aria-label={texto} className="flex gap-1">
      {Array.from({ length: total }, (_, i) => <span key={i} className={cn("flex-1 rounded-md", alto, i < listos ? "bg-[#15803D]" : siguiente && i === listos ? "bg-[#F7B3C6]" : "bg-[#E1E1E6]")} />)}
    </div>
  );
}

export const Dato = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex justify-between gap-4 border-b border-[#E9E9ED] py-3 text-[15px] last:border-0"><dt className={cn("shrink-0", GRIS)}>{k}</dt><dd className="text-right font-bold">{v}</dd></div>
);

export function Menu({ en }: { en: "inicio" | "prestamos" | "visita" | "nivel" }) {
  const { base, d } = useApp();
  const tabs = [["inicio", "Inicio", Home, ""], ["prestamos", "Préstamos", CreditCard, "/prestamos"], ...(d.visita ? [["visita", "Visitas", CalendarDays, "/visita"]] : []), ["nivel", "Mi nivel", Star, "/nivel"]] as [string, string, typeof Home, string][];
  return (
    <nav aria-label="Secciones" className="sticky bottom-0 z-10 mt-auto pt-6">
      <div className="flex rounded-t-[28px] bg-white px-2 pb-[calc(0.6rem+env(safe-area-inset-bottom))] pt-2 shadow-[0_-6px_24px_rgba(22,22,25,0.06)]">
        {tabs.map(([k, t, Icono, ruta]) => (
          <Link key={k} to={base + ruta} aria-current={k === en ? "page" : undefined} className={cn("flex h-[54px] flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium", k === en ? "font-bold text-[var(--c)]" : GRIS)}>
            <Icono className="h-6 w-6" />{t}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export const enlaceOficina = (d: InicioCli, texto = "") => {
  const { whatsapp, telefono } = d.empresa;
  return whatsapp ? `https://wa.me/${whatsapp}${texto ? `?text=${encodeURIComponent(texto)}` : ""}` : telefono ? `tel:${telefono}` : null;
};
