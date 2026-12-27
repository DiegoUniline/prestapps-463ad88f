import { Archive, Bot, Check, Hand, MessageSquarePlus, Search } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cuandoLista, type Conversacion, type FiltroChat, type Panel } from "@/lib/mensajes";
import { iniciales } from "@/lib/supervision";
import { cn } from "@/lib/utils";

export const Cara = ({ c, className }: { c: Pick<Conversacion, "nombre" | "tipo">; className?: string }) => (
  <Avatar className={cn("h-10 w-10 shrink-0", className)}><AvatarFallback className={cn("text-xs font-bold", c.tipo === "cliente" ? "bg-primary/10 text-primary" : c.tipo === "equipo" ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}>{c.nombre.startsWith("+") ? "?" : iniciales(c.nombre)}</AvatarFallback></Avatar>
);

export function Lista({ panel, chats, cuentas, cargando, error, reintentar, filtro, setFiltro, numero, setNumero, buscar, setBuscar, abierto, abrir, nuevo }: {
  panel: Panel; chats: Conversacion[]; cuentas: Partial<Record<FiltroChat, number>>; cargando: boolean; error: boolean; reintentar: () => void; filtro: FiltroChat; setFiltro: (f: FiltroChat) => void;
  numero: string; setNumero: (n: string) => void; buscar: string; setBuscar: (t: string) => void; abierto: string | null; abrir: (id: string) => void; nuevo?: () => void;
}) {
  const filtros: { v: FiltroChat; t: string }[] = [
    { v: "todas", t: "Todas" }, { v: "sin_leer", t: "Sin leer" }, { v: "esperan", t: "Esperan persona" }, { v: "mias", t: "Mías" }, ...(panel.ia ? [{ v: "ia" as const, t: "Asistente" }] : []), { v: "archivadas", t: "Archivadas" },
  ];
  return (
    <section aria-label="Conversaciones" className="flex min-h-0 w-full flex-col bg-card md:w-[340px] md:shrink-0 md:border-r">
      <div className="space-y-3 p-3">
        <div className="flex items-center justify-between"><h1 className="text-lg font-bold">Mensajes</h1>{nuevo && <Button size="sm" onClick={nuevo}><MessageSquarePlus className="mr-1.5 h-4 w-4" />Nuevo chat</Button>}</div>
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar chat" placeholder="Nombre o teléfono" className="pl-9" /></div>
        {panel.numeros.length > 1 && (
          <Select value={numero} onValueChange={setNumero}>
            <SelectTrigger aria-label="Número de WhatsApp" className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="todos">Todos los números</SelectItem>{panel.numeros.map((n) => <SelectItem key={n.id} value={n.id}>{n.nombre || n.numero}{n.estado !== "activo" && " (desconectado)"}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar chats">
          {filtros.map((f) => <button key={f.v} type="button" aria-pressed={filtro === f.v} onClick={() => setFiltro(f.v)} className={cn("h-8 shrink-0 rounded-full px-3 text-xs font-semibold", filtro === f.v ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300 dark:bg-zinc-700 dark:text-zinc-100")}>{f.t}{!!cuentas[f.v] && <span className="ml-1 tabular-nums">{cuentas[f.v]}</span>}</button>)}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-t">
        {cargando ? <div className="space-y-3 p-3">{[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-14 w-full" />)}</div>
          : error ? <p className="p-8 text-center text-sm">No se pudieron cargar los chats. <Button variant="link" className="px-1" onClick={reintentar}>Reintentar</Button></p>
          : !chats.length ? <p className="p-10 text-center text-sm text-muted-foreground">{buscar || filtro !== "todas" ? "Ningún chat coincide." : "Aquí aparecerán los mensajes que lleguen a tu WhatsApp."}</p>
          : <ul>{chats.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => abrir(c.id)} aria-current={abierto === c.id || undefined} className={cn("flex w-full items-center gap-3 border-b border-border/50 px-3 py-3 text-left hover:bg-muted/70", abierto === c.id && "bg-primary/10 hover:bg-primary/10")}>
                <Cara c={c} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2"><b className={cn("min-w-0 flex-1 truncate text-sm", c.no_leidos ? "font-bold" : "font-semibold")}>{c.nombre}</b><time className={cn("shrink-0 text-[11px] tabular-nums", c.no_leidos ? "font-semibold text-primary" : "text-muted-foreground")}>{cuandoLista(c.ultimo_mensaje_at)}</time></span>
                  <span className="flex items-center gap-1.5">
                    <span className={cn("min-w-0 flex-1 truncate text-xs", c.no_leidos ? "font-medium" : "text-muted-foreground")}>{c.ultima_direccion === "saliente" && <Check className="mr-1 inline h-3.5 w-3.5" aria-label="Enviado" />}{c.vista_previa || "Chat nuevo"}</span>
                    {c.espera_persona ? <Hand className="h-4 w-4 shrink-0 text-amber-600" aria-label="Espera a una persona" /> : c.archivada ? <Archive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Archivado" /> : panel.ia && c.atiende === "ia" ? <Bot className="h-4 w-4 shrink-0 text-violet-600" aria-label="Lo atiende el asistente" /> : null}
                    {c.no_leidos > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{c.no_leidos > 99 ? "99+" : c.no_leidos}</span>}
                  </span>
                </span>
              </button>
            </li>))}</ul>}
      </div>
    </section>
  );
}
