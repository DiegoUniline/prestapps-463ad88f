import { useState } from "react";
import { AlarmClock, Bot, BotOff, CheckCircle2, ChevronDown, ChevronRight, Hand, Loader2, Pin, Search, SquarePen, Tags, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cuandoLista, cuandoSera, enVista, pospuesta, sinLeer, textoEspera, ultimoMomento, type Conversacion, type Etiqueta, type Panel, type Vista } from "@/lib/mensajes";
import { cn } from "@/lib/utils";
import { Cara, colorPersona, COLORES, Etiquetas, Menu, PILDORA } from "./piezas";
import type { Acciones } from "./useAcciones";

export type FiltroEstado = "abierta" | "en_espera" | "cerrada" | "archivadas";
export interface Filtros { vista: Vista; estado: FiltroEstado; numero: string; etiquetas: string[]; sinLeer: boolean; buscar: string }
export const SIN_FILTROS: Filtros = { vista: "todas", estado: "abierta", numero: "todos", etiquetas: [], sinLeer: false, buscar: "" };
export const LIMITE = 200;

const ESTADOS: { v: FiltroEstado; t: string }[] = [{ v: "abierta", t: "Abiertas" }, { v: "en_espera", t: "En espera" }, { v: "cerrada", t: "Cerradas" }, { v: "archivadas", t: "Archivadas" }];
const CHIP = "inline-flex min-h-10 shrink-0 items-center gap-1 rounded-[7px] border px-2 text-xs font-medium md:min-h-7 md:px-1.5";
const AMBAR = "bg-amber-100 text-amber-900 dark:bg-amber-500/25 dark:text-amber-100";
const FIJADAS = "finamec.fijadas";

export function Lista({ panel, chats, yo, equipo, etiquetas, editarEtiquetas, cargando, buscando, error, reintentar, filtros, cambiar, abierto, abrir, acercarse, nuevo, acciones, escribe, ahora }: {
  panel: Panel; chats: Conversacion[]; yo: string | null; equipo: { id: string; nombre: string }[]; etiquetas: Etiqueta[]; editarEtiquetas?: () => void; cargando: boolean; buscando: boolean; error: boolean; reintentar: () => void;
  filtros: Filtros; cambiar: (f: Partial<Filtros>) => void; abierto: string | null; abrir: (id: string) => void; acercarse: (id: string) => void; nuevo?: () => void; acciones: Acciones; escribe: boolean; ahora: number;
}) {
  const [fijadas, setFijadas] = useState(() => localStorage.getItem(FIJADAS) !== "no");
  const f = filtros, busca = !!f.buscar.trim();
  const vistas: { v: Vista; t: string }[] = [{ v: "todas", t: "Todas" }, { v: "mias", t: "Mías" }, { v: "sin_asignar", t: "Sin asignar" }, ...(panel.ia ? [{ v: "ia" as const, t: "IA" }] : []), { v: "pospuestas", t: "Pospuestas" }];
  // Al buscar se ve todo, también lo pospuesto.
  const visibles = chats.filter((c) => (busca && f.vista === "todas" ? true : enVista(c, f.vista, yo, panel.ia, ahora)) && (!f.sinLeer || sinLeer(c, ahora)) && (!f.etiquetas.length || c.etiquetas.some((e) => f.etiquetas.includes(e))))
    .sort((a, b) => ultimoMomento(b, ahora).localeCompare(ultimoMomento(a, ahora)));
  const arriba = visibles.filter((c) => yo && c.fijada_por.includes(yo)), resto = visibles.filter((c) => !arriba.includes(c));
  const sinLeerArriba = arriba.filter((c) => sinLeer(c, ahora)).length;
  const nombreDe = (id: string) => (id === yo ? "Tú" : equipo.find((p) => p.id === id)?.nombre ?? "Alguien");

  const fila = (c: Conversacion) => {
    const todas = acciones.de(c), conIa = panel.ia && c.atiende === "ia", cerrada = c.estado === "cerrada";
    const rapida = ["tomar", "asignar", "cerrar"].map((id) => todas.find((a) => a.id === id)).find(Boolean);
    const rapidas = [rapida, todas.find((a) => a.id === "posponer")].filter((a) => !!a);
    const nuevos = sinLeer(c, ahora), espera = textoEspera(c, panel.ia, ahora), asignado = c.asignado_a ? nombreDe(c.asignado_a) : null, activa = abierto === c.id;
    return (
      <li key={c.id} className="group relative border-b" onPointerEnter={() => acercarse(c.id)}>
        <button type="button" onClick={() => abrir(c.id)} aria-current={activa || undefined}
          className={cn("relative grid w-full grid-cols-[36px_minmax(0,1fr)] gap-2.5 px-3.5 py-2.5 text-left", activa ? "bg-primary/10 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-primary" : "hover:bg-muted/70")}>
          <span><Cara c={c} /></span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <b className={cn("min-w-0 flex-1 truncate text-[13.5px] leading-[18px]", nuevos ? "font-semibold" : "font-medium")}>{c.nombre}</b>
              {arriba.includes(c) && <Pin aria-label="Fijada" className="h-3 w-3 shrink-0 rotate-45 fill-current text-muted-foreground" />}
              <time className={cn("shrink-0 text-[11.5px] tabular-nums md:group-hover:invisible", nuevos ? "font-semibold text-primary" : "text-muted-foreground")}>{cuandoLista(ultimoMomento(c, ahora))}</time>
            </span>
            <span className="mt-0.5 flex items-center gap-2 pr-9 md:pr-0">
              <span className={cn("min-w-0 flex-1 truncate text-[12.5px] leading-[17px]", !nuevos && !c.encontrado && "text-muted-foreground")}>{c.encontrado && <Search className="mr-1 inline h-3 w-3 text-primary" />}{c.encontrado ?? (c.vista_previa || "Chat nuevo")}</span>
              {nuevos && <span role="img" aria-label={`${c.no_leidos || 1} sin leer`} title={`${c.no_leidos || 1} sin leer`} className="h-[7px] w-[7px] shrink-0 rounded-full bg-primary" />}
            </span>
            <span className={cn("mt-1.5 flex h-[18px] items-center gap-1 overflow-hidden", panel.ia && (conIa ? "pr-[104px]" : "pr-7"))}>
              {pospuesta(c, ahora) && <span className={cn(PILDORA, "bg-muted text-muted-foreground")}><AlarmClock className="h-3 w-3" />Vuelve {cuandoSera(c.pospuesta_hasta!, ahora)}</span>}
              {c.espera_persona && <span title={c.motivo ?? undefined} className={cn(PILDORA, AMBAR)}>Espera persona</span>}
              {c.estado === "en_espera" && <span className={cn(PILDORA, AMBAR)}>En espera</span>}
              {cerrada && <span className={cn(PILDORA, "border text-muted-foreground")}>Cerrada</span>}
              {c.archivada && <span className={cn(PILDORA, "border text-muted-foreground")}>Archivada</span>}
              <Etiquetas ids={c.etiquetas} catalogo={etiquetas} />
              {c.espera_persona && c.motivo ? <span className="min-w-0 truncate text-[11.5px] text-muted-foreground">{c.motivo}</span>
                : conIa ? null : asignado ? <span title={`Atiende ${asignado}`} className={cn(PILDORA, "min-w-0 shrink", colorPersona(asignado))}><span className="truncate">{asignado}</span></span>
                : !c.espera_persona && !cerrada && <span className={cn(PILDORA, AMBAR)}>Sin asignar</span>}
              {espera && <span title="El cliente espera respuesta" className={cn(PILDORA, "bg-red-100 text-red-800 dark:bg-red-500/25 dark:text-red-100")}><span className="h-[5px] w-[5px] rounded-full bg-current" />{espera}</span>}
            </span>
          </span>
        </button>
        {panel.ia && (
          <button type="button" disabled={!escribe || cerrada} onClick={() => (conIa ? acciones.tomar(c) : acciones.dejarIa(c))}
            aria-label={conIa ? `Pausar la IA y atender a ${c.nombre}` : `Devolver a la IA la conversación con ${c.nombre}`} title={conIa ? "La IA está contestando. Toca para atender tú." : "IA en pausa. Toca para devolvérsela."}
            className="absolute bottom-1 right-2.5 grid h-8 place-items-center disabled:pointer-events-none md:h-7">
            {conIa ? <span className={cn(PILDORA, "bg-violet-100 text-violet-700 dark:bg-violet-500/25 dark:text-violet-100")}><Bot className="h-3 w-3" />IA contestando</span>
              : <span className="grid h-[18px] w-[18px] place-items-center rounded-[5px] border bg-card text-muted-foreground"><BotOff className="h-3 w-3" /></span>}
          </button>
        )}
        <div className="absolute right-2 top-6 flex items-center transition-opacity focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 md:top-2 md:opacity-0 md:group-hover:opacity-100">
          {rapidas.map((a) => <button key={a.id} type="button" onClick={a.hacer} aria-label={`${a.texto}: ${c.nombre}`} title={a.texto} className="hidden h-6 w-6 place-items-center rounded-[5px] text-muted-foreground hover:bg-zinc-200 hover:text-foreground dark:hover:bg-zinc-700 md:grid">
            {a.id === "tomar" ? <Hand className="h-3.5 w-3.5" /> : a.id === "asignar" ? <UserPlus className="h-3.5 w-3.5" /> : a.id === "cerrar" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlarmClock className="h-3.5 w-3.5" />}</button>)}
          <Menu etiqueta={`Acciones de la conversación con ${c.nombre}`} acciones={todas} className="grid h-8 w-8 place-items-center rounded-[5px] text-muted-foreground hover:bg-zinc-200 hover:text-foreground dark:hover:bg-zinc-700 md:h-6 md:w-6"><ChevronDown className="h-4 w-4" /></Menu>
        </div>
      </li>
    );
  };

  return (
    <section aria-label="Conversaciones" className="flex h-full min-h-0 w-full flex-col bg-card md:w-[320px] md:shrink-0 md:border-r lg:w-[350px] 2xl:w-[380px]">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b px-3.5">
        <h1 className="text-[17px] font-semibold tracking-tight md:text-[15px]">Conversaciones</h1>
        <span className="text-[13px] font-medium tabular-nums text-muted-foreground">{cargando ? "" : visibles.length}</span>
        {nuevo && <button type="button" onClick={nuevo} aria-label="Nueva conversación" title="Nueva conversación" className="ml-auto grid h-11 w-11 place-items-center rounded-[7px] text-muted-foreground hover:bg-muted hover:text-foreground md:h-8 md:w-8"><SquarePen className="h-[17px] w-[17px]" /></button>}
      </div>
      <div className="relative mx-3 mb-2 mt-2.5">
        {buscando ? <Loader2 className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" /> : <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />}
        <input value={f.buscar} onChange={(e) => cambiar({ buscar: e.target.value })} aria-label="Buscar conversación" placeholder="Buscar por nombre, número o mensaje"
          className="h-11 w-full rounded-lg border border-transparent bg-muted pl-8 pr-9 text-base outline-none placeholder:text-muted-foreground focus:border-primary focus:bg-card md:h-8 md:text-[13px]" />
        {f.buscar && <button type="button" aria-label="Limpiar búsqueda" onClick={() => cambiar({ buscar: "" })} className="absolute right-1 top-1/2 grid h-9 w-8 -translate-y-1/2 place-items-center text-muted-foreground md:h-7"><X className="h-4 w-4" /></button>}
      </div>
      <div role="tablist" aria-label="Qué conversaciones ver" className="flex flex-wrap gap-x-0.5 gap-y-1 px-3 pb-1.5">
        {vistas.map(({ v, t }) => {
          const n = f.estado === "abierta" && !busca ? chats.filter((c) => enVista(c, v, yo, panel.ia, ahora) && sinLeer(c, ahora)).length : 0;
          return <button key={v} type="button" role="tab" aria-selected={f.vista === v} onClick={() => cambiar({ vista: v })} className={cn("inline-flex h-10 shrink-0 items-center gap-1 rounded-[7px] px-2 text-[13px] font-medium md:h-7 md:px-1.5 md:text-xs 2xl:px-2", f.vista === v ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{t}{n > 0 && <span className="rounded-[5px] bg-primary px-1 text-[11px] leading-4 text-primary-foreground tabular-nums">{n}</span>}</button>;
        })}
      </div>
      <div className="flex flex-wrap gap-1 border-b px-3 pb-2.5">
        <ChipSelect etiqueta="Estado" valor={f.estado} opciones={ESTADOS} cambiar={(estado) => cambiar({ estado: estado as FiltroEstado })} />
        {panel.numeros.length > 1 && <ChipSelect etiqueta="Número de WhatsApp" valor={f.numero} opciones={[{ v: "todos", t: "Números" }, ...panel.numeros.map((n) => ({ v: n.id, t: `${n.nombre || n.numero}${n.estado === "activo" ? "" : " (desconectado)"}` }))]} cambiar={(numero) => cambiar({ numero })} />}
        {(etiquetas.length > 0 || editarEtiquetas) && (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(CHIP, f.etiquetas.length ? "border-transparent bg-primary/10 text-primary" : "hover:bg-muted")}><Tags className="h-3.5 w-3.5 md:hidden 2xl:block" />Etiquetas{f.etiquetas.length > 0 && ` (${f.etiquetas.length})`}</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 min-w-48 overflow-y-auto">
              {etiquetas.map((e) => <DropdownMenuCheckboxItem key={e.id} checked={f.etiquetas.includes(e.id)} onSelect={(ev) => ev.preventDefault()} onCheckedChange={(si) => cambiar({ etiquetas: si ? [...f.etiquetas, e.id] : f.etiquetas.filter((x) => x !== e.id) })}><span className={cn("mr-2 h-2.5 w-2.5 rounded-full", COLORES[e.color]?.punto)} />{e.nombre}</DropdownMenuCheckboxItem>)}
              {editarEtiquetas && <>{etiquetas.length > 0 && <DropdownMenuSeparator />}<DropdownMenuItem onSelect={editarEtiquetas}>Editar etiquetas</DropdownMenuItem></>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <button type="button" aria-pressed={f.sinLeer} onClick={() => cambiar({ sinLeer: !f.sinLeer })} className={cn(CHIP, f.sinLeer ? "border-transparent bg-primary/10 text-primary" : "border-dashed text-muted-foreground hover:text-foreground")}>No leídas</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {cargando ? <ul aria-label="Cargando conversaciones">{[1, 2, 3, 4, 5, 6].map((i) => <li key={i} className="flex animate-pulse gap-2.5 border-b px-3.5 py-2.5"><span className="h-9 w-9 rounded-full bg-muted" /><span className="flex-1 space-y-2 py-1"><span className="block h-3 w-1/2 rounded bg-muted" /><span className="block h-3 w-3/4 rounded bg-muted" /></span></li>)}</ul>
          : error ? <p className="p-8 text-center text-sm">No se pudieron cargar los chats. <Button variant="link" className="px-1" onClick={reintentar}>Reintentar</Button></p>
          : !visibles.length ? <p className="px-6 py-12 text-center text-[13px] text-muted-foreground">{buscando ? "Buscando…" : busca || f.vista !== "todas" || f.estado !== "abierta" || f.numero !== "todos" || f.sinLeer || f.etiquetas.length ? "No hay conversaciones con estos filtros." : "Aquí aparecerán los mensajes que lleguen a tu WhatsApp."}</p>
          : <>
            {arriba.length > 0 && <>
              <button type="button" aria-expanded={fijadas} onClick={() => { localStorage.setItem(FIJADAS, fijadas ? "no" : "si"); setFijadas(!fijadas); }} className="sticky top-0 z-10 flex min-h-9 w-full items-center gap-1.5 border-b bg-card/95 px-3.5 text-xs font-semibold text-muted-foreground backdrop-blur hover:text-foreground md:min-h-8">
                <Pin className="h-3 w-3 rotate-45" />Fijadas ({arriba.length}){sinLeerArriba > 0 && <span className="rounded-[5px] bg-primary px-1 text-[11px] text-primary-foreground">{sinLeerArriba} sin leer</span>}{fijadas ? <ChevronDown className="ml-auto h-3.5 w-3.5" /> : <ChevronRight className="ml-auto h-3.5 w-3.5" />}
              </button>
              {fijadas && <ul aria-label="Conversaciones fijadas" className="border-b">{arriba.map(fila)}</ul>}
            </>}
            <ul aria-label="Conversaciones">{resto.map(fila)}</ul>
            {chats.length >= LIMITE && <p className="px-4 py-3 text-center text-xs text-muted-foreground">Se muestran las {LIMITE} más recientes.</p>}
          </>}
      </div>
    </section>
  );
}

function ChipSelect({ etiqueta, valor, opciones, cambiar }: { etiqueta: string; valor: string; opciones: { v: string; t: string }[]; cambiar: (v: string) => void }) {
  return (
    <span className="relative inline-flex min-w-0">
      <select aria-label={etiqueta} value={valor} onChange={(e) => cambiar(e.target.value)} className="min-h-10 max-w-44 appearance-none truncate rounded-[7px] border bg-card pl-2 pr-5 text-xs md:pl-1.5 font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:min-h-7">
        {opciones.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-1 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}
