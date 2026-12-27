import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, type LucideIcon } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { llamarFuncion } from "@/lib/funciones";
import type { Conversacion, Etiqueta, Mensaje } from "@/lib/mensajes";
import { iniciales } from "@/lib/supervision";
import { cn } from "@/lib/utils";

export interface Accion { id: string; texto: string; icono: LucideIcon; hacer: () => void; grupo?: string }

/** Menú de acciones; las seguidas del mismo grupo van juntas con su título. */
export function Menu({ etiqueta, acciones, children, className, align = "end", open, onOpenChange, sinFoco }: {
  etiqueta: string; acciones: Accion[]; children: ReactNode; className?: string; align?: "start" | "end"; open?: boolean; onOpenChange?: (o: boolean) => void; sinFoco?: boolean;
}) {
  if (!acciones.length) return null;
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild><button type="button" aria-label={etiqueta} title={etiqueta} className={className}>{children}</button></DropdownMenuTrigger>
      <DropdownMenuContent align={align} collisionPadding={8} onCloseAutoFocus={(e) => sinFoco && e.preventDefault()} className="max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-52 overflow-y-auto">
        {acciones.map((a, i) => {
          const cambia = a.grupo !== acciones[i - 1]?.grupo;
          return (
            <div key={a.id}>
              {cambia && i > 0 && <DropdownMenuSeparator />}
              {cambia && a.grupo && <DropdownMenuLabel className="px-2 py-1 text-xs font-semibold text-muted-foreground">{a.grupo}</DropdownMenuLabel>}
              <DropdownMenuItem onSelect={a.hacer} className="min-h-11 gap-3 md:min-h-8 md:text-[13px]"><a.icono className="h-4 w-4 text-muted-foreground" />{a.texto}</DropdownMenuItem>
            </div>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const Cara = ({ c, className, insignia = true }: { c: Pick<Conversacion, "nombre" | "tipo">; className?: string; insignia?: boolean }) => (
  <span className="relative block shrink-0">
    <Avatar className={cn("h-9 w-9", className)}><AvatarFallback className={cn("text-xs font-semibold", c.tipo === "cliente" ? "bg-primary/10 text-primary" : c.tipo === "equipo" ? "bg-foreground text-background" : "bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-200")}>{c.nombre.startsWith("+") ? "?" : iniciales(c.nombre)}</AvatarFallback></Avatar>
    {insignia && <span aria-hidden className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-[#25D366] text-white ring-2 ring-card"><MessageCircle className="h-2.5 w-2.5" strokeWidth={3} /></span>}
  </span>
);

export const PILDORA = "inline-flex h-[18px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] px-1.5 text-[11px] font-medium";
const PERSONAS = ["bg-sky-100 text-sky-800 dark:bg-sky-500/25 dark:text-sky-100", "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/25 dark:text-emerald-100", "bg-orange-100 text-orange-800 dark:bg-orange-500/25 dark:text-orange-100",
  "bg-teal-100 text-teal-800 dark:bg-teal-500/25 dark:text-teal-100", "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/25 dark:text-indigo-100"];
/** Misma persona, mismo color. */
export const colorPersona = (nombre: string) => PERSONAS[[...nombre].reduce((s, l) => (s * 9 + l.codePointAt(0)!) >>> 0, 0) % PERSONAS.length];

export const COLORES: Record<string, { pildora: string; punto: string }> = {
  gris: { pildora: "bg-zinc-200 text-zinc-700 dark:bg-zinc-600 dark:text-zinc-100", punto: "bg-zinc-500" },
  rosa: { pildora: "bg-pink-100 text-pink-800 dark:bg-pink-500/25 dark:text-pink-100", punto: "bg-pink-500" },
  rojo: { pildora: "bg-red-100 text-red-800 dark:bg-red-500/25 dark:text-red-100", punto: "bg-red-600" },
  naranja: { pildora: "bg-amber-100 text-amber-900 dark:bg-amber-500/25 dark:text-amber-100", punto: "bg-amber-500" },
  verde: { pildora: "bg-green-100 text-green-800 dark:bg-green-500/25 dark:text-green-100", punto: "bg-green-600" },
  azul: { pildora: "bg-blue-100 text-blue-800 dark:bg-blue-500/25 dark:text-blue-100", punto: "bg-blue-600" },
  morado: { pildora: "bg-violet-100 text-violet-800 dark:bg-violet-500/25 dark:text-violet-100", punto: "bg-violet-600" },
};
export function Etiquetas({ ids, catalogo, maximo = 2 }: { ids: string[]; catalogo: Etiqueta[]; maximo?: number }) {
  const lista = catalogo.filter((e) => ids.includes(e.id));
  if (!lista.length) return null;
  return (
    <span className="flex min-w-0 items-center gap-1" title={lista.map((e) => e.nombre).join(", ")}>
      {lista.slice(0, maximo).map((e) => <span key={e.id} className={cn(PILDORA, "min-w-0 max-w-[90px] shrink", COLORES[e.color]?.pildora)}><span className="truncate">{e.nombre}</span></span>)}
      {lista.length > maximo && <span className={cn(PILDORA, "bg-muted px-1 text-muted-foreground")}>+{lista.length - maximo}</span>}
    </span>
  );
}

/** Se renueva cada minuto para «Espera 2 h», la ventana de 24 horas y las pospuestas que vuelven. */
export function useAhora() {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setAhora(Date.now()), 60_000); return () => clearInterval(t); }, []);
  return ahora;
}

const pedirUrl = (id: string) => llamarFuncion<{ url: string }>("wa-mensajes", { action: "archivo", mensaje_id: id }).then((r) => r.url);
export function useArchivo(m: Mensaje, activo = true) {
  const local = m.archivo?.url?.startsWith("blob:") ? m.archivo.url : undefined;
  const q = useQuery({ queryKey: ["wa", "archivo", m.id], enabled: activo && !!m.archivo && !local, staleTime: 50 * 60_000, retry: false, queryFn: () => pedirUrl(m.id) });
  return { url: local ?? q.data, error: q.isError, cargando: q.isFetching, pedir: () => (local ? Promise.resolve(local) : q.refetch().then((r) => { if (r.data) return r.data; throw new Error("No se pudo abrir el archivo"); })) };
}
