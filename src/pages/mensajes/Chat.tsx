import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, Bot, Clock, Hand, Info, MoreVertical, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { fechaNegocio } from "@/lib/fechaNegocio";
import { llamarFuncion } from "@/lib/funciones";
import { COLUMNAS_MENSAJE, diaMsj, pedirWa, pegado, telefonoBonito, ventanaAbierta, waDb, type Conversacion, type Mensaje, type Panel, type Respuesta } from "@/lib/mensajes";
import { Burbuja, Texto } from "./Burbuja";
import { Compositor, type Adjunto } from "./Compositor";
import { Cara } from "./Lista";

const TANDA = 60;
type Local = Mensaje & { clave: string; adjunto?: Adjunto };

export function Chat({ c, panel, yo, equipo, puedeEscribir, volver, verFicha, respuestas, administrar }: {
  c: Conversacion; panel: Panel; yo: string | null; equipo: { id: string; nombre: string }[]; puedeEscribir: boolean; volver: () => void; verFicha: () => void; respuestas: Respuesta[]; administrar?: () => void;
}) {
  const qc = useQueryClient();
  const [limite, setLimite] = useState(TANDA);
  const [locales, setLocales] = useState<Local[]>([]);
  const [texto, setTexto] = useState("");
  const zona = useRef<HTMLDivElement>(null), abajo = useRef(true), alto = useRef(0);
  const numero = panel.numeros.find((n) => n.id === c.numero_id);
  const conectado = !numero || numero.estado === "activo";
  const abierta = ventanaAbierta(c);
  const nombreDe = (id: string | null) => (id === yo ? "Tú" : equipo.find((p) => p.id === id)?.nombre ?? null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["wa", "mensajes", c.id, limite],
    placeholderData: keepPreviousData,
    // Los mensajes nuevos avisan solos; esto trae las palomitas.
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data: d, error: e } = await waDb.from("wa_mensajes").select(COLUMNAS_MENSAJE).eq("conversacion_id", c.id).order("created_at", { ascending: false }).order("orden", { ascending: false }).limit(limite);
      if (e) throw e;
      return (d as Mensaje[]).reverse();
    },
  });
  const mensajes = useMemo<(Mensaje | Local)[]>(() => [...(data ?? []), ...locales], [data, locales]);

  const accion = useMutation({
    mutationFn: ({ a, valor }: { a: string; valor?: string }) => pedirWa("wa_accion", { p_id: c.id, p_accion: a, p_valor: valor ?? null }),
    onSuccess: (_r, { a }) => {
      void qc.invalidateQueries({ queryKey: ["wa", "chats"] }); void qc.invalidateQueries({ queryKey: ["wa", "chat", c.id] });
      if (a === "archivar" || a === "no_leida") volver();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const { mutate } = accion;
  const leido = c.no_leidos === 0;
  useEffect(() => {
    if (leido) return;
    const leer = () => { if (document.visibilityState === "visible") mutate({ a: "leer" }); };
    leer();
    document.addEventListener("visibilitychange", leer);
    return () => document.removeEventListener("visibilitychange", leer);
  }, [leido, c.ultimo_mensaje_at, mutate]);

  // Se queda hasta abajo si ya estaba abajo; al cargar anteriores conserva el lugar.
  useLayoutEffect(() => {
    const z = zona.current;
    if (!z) return;
    z.scrollTop = abajo.current ? z.scrollHeight : z.scrollTop + (z.scrollHeight - alto.current);
    alto.current = z.scrollHeight;
  }, [mensajes.length, isLoading]);

  const mandar = async (m: Local) => {
    setLocales((l) => [...l.filter((x) => x.clave !== m.clave), { ...m, estado: "pendiente", error: null }]);
    abajo.current = true;
    try {
      await llamarFuncion("wa-mensajes", { action: m.tipo === "contacto" ? "contacto" : "enviar", conversacion_id: c.id, texto: m.texto, clave: m.clave, ...(m.adjunto ? { archivo: { nombre: m.adjunto.nombre, tipo: m.adjunto.tipo, datos: m.adjunto.datos } } : {}) });
      await refetch();
      setLocales((l) => l.filter((x) => x.clave !== m.clave));
      void qc.invalidateQueries({ queryKey: ["wa", "chats"] }); void qc.invalidateQueries({ queryKey: ["wa", "chat", c.id] });
    } catch (e) {
      setLocales((l) => l.map((x) => (x.clave === m.clave ? { ...x, estado: "fallido", error: (e as Error).message } : x)));
    }
  };
  const nuevo = (t: string, tipo: string, adjunto?: Adjunto): Local => {
    const clave = crypto.randomUUID();
    return { id: clave, clave, direccion: "saliente", tipo, texto: t, estado: "pendiente", error: null, origen: "persona", enviado_por: yo, created_at: new Date().toISOString(), archivo: adjunto ? { url: adjunto.url, nombre: adjunto.nombre, mime: adjunto.tipo } : null, adjunto };
  };
  const enviar = (t: string, a?: Adjunto) => void mandar(nuevo(t, a ? (a.tipo.startsWith("image/") ? "imagen" : "documento") : "texto", a));

  const conIa = panel.ia && c.atiende === "ia";
  const atiende = conIa ? `Atiende ${panel.asistente ?? "el asistente"} (IA)` : c.asignado_a ? `Atiende ${c.asignado_a === yo ? "tú" : nombreDe(c.asignado_a) ?? "alguien de tu equipo"}` : "Sin atender";
  const plantillaLista = numero?.contacto === "APPROVED";

  return (
    <section aria-label={`Chat con ${c.nombre}`} className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/60">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-2 md:px-4">
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Volver a los chats" onClick={volver}><ArrowLeft className="h-5 w-5" /></Button>
        <button type="button" onClick={verFicha} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
          <Cara c={c} className="h-9 w-9" />
          <span className="min-w-0"><b className="block truncate text-sm">{c.nombre}</b><span className="block truncate text-xs text-muted-foreground">{[atiende, panel.numeros.length > 1 ? numero?.nombre : telefonoBonito(c.telefono)].filter(Boolean).join(" · ")}</span></span>
        </button>
        {puedeEscribir && (conIa ? <Button size="sm" variant="outline" disabled={accion.isPending} onClick={() => mutate({ a: "tomar" })}><Hand className="mr-1.5 h-4 w-4" />Tomar chat</Button>
          : panel.ia && <Button size="sm" variant="outline" disabled={accion.isPending} onClick={() => mutate({ a: "ia" })} title="Que vuelva a contestar el asistente"><Bot className="h-4 w-4 sm:mr-1.5" /><span className="sr-only sm:not-sr-only">Dejar al asistente</span></Button>)}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Más opciones"><MoreVertical className="h-5 w-5" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="xl:hidden" onClick={verFicha}><Info className="mr-2 h-4 w-4" />Ver información</DropdownMenuItem>
            {puedeEscribir && equipo.length > 0 && (
              <DropdownMenuSub><DropdownMenuSubTrigger><UserPlus className="mr-2 h-4 w-4" />Asignar a</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-72 overflow-y-auto">{equipo.map((p) => <DropdownMenuItem key={p.id} onClick={() => mutate({ a: "asignar", valor: p.id })}>{p.id === yo ? "Mí" : p.nombre}</DropdownMenuItem>)}</DropdownMenuSubContent></DropdownMenuSub>
            )}
            <DropdownMenuItem onClick={() => mutate({ a: "no_leida" })}><Clock className="mr-2 h-4 w-4" />Marcar como no leído</DropdownMenuItem>
            {puedeEscribir && <><DropdownMenuSeparator /><DropdownMenuItem onClick={() => mutate({ a: c.archivada ? "desarchivar" : "archivar" })}><Archive className="mr-2 h-4 w-4" />{c.archivada ? "Sacar de archivados" : "Archivar"}</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {c.espera_persona && (
        <div role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/15">
          <p className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-100"><Hand className="h-4 w-4 shrink-0" />{c.motivo || "Pidió hablar con una persona"}</p>
          {c.sugerencia && puedeEscribir && (
            <div className="mt-2 flex items-end gap-3 rounded-lg bg-card p-3"><p className="max-h-28 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap"><span className="block text-xs font-semibold text-muted-foreground">Respuesta sugerida</span><Texto>{c.sugerencia}</Texto></p><Button size="sm" onClick={() => setTexto(c.sugerencia!)}>Usar</Button></div>
          )}
        </div>
      )}

      <div ref={zona} onScroll={(e) => { const z = e.currentTarget; abajo.current = z.scrollHeight - z.scrollTop - z.clientHeight < 80; alto.current = z.scrollHeight; }} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 md:px-6">
        {isLoading ? <div className="space-y-3 pt-4"><Skeleton className="h-14 w-2/3" /><Skeleton className="ml-auto h-14 w-1/2" /><Skeleton className="h-20 w-3/5" /></div>
          : error ? <p className="py-12 text-center text-sm">No se pudo cargar el chat. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>
          : !mensajes.length ? <p className="py-16 text-center text-sm text-muted-foreground">Todavía no hay mensajes con {c.nombre}.</p> : (
          <>
            {(data?.length ?? 0) >= limite && <div className="py-2 text-center"><Button variant="outline" size="sm" onClick={() => { abajo.current = false; setLimite(limite + TANDA); }}>Ver anteriores</Button></div>}
            {mensajes.map((m, i) => {
              const antes = mensajes[i - 1], otroDia = !antes || fechaNegocio(antes.created_at) !== fechaNegocio(m.created_at);
              return (
                <Fragment key={m.id}>
                  {otroDia && <p className="my-3 text-center"><span className="rounded-full bg-card px-3 py-1 text-xs font-semibold text-muted-foreground shadow-sm">{diaMsj(m.created_at)}</span></p>}
                  <Burbuja m={m} autor={m.origen === "ia" ? panel.asistente : nombreDe(m.enviado_por)} conAnterior={pegado(antes, m)} conSiguiente={pegado(m, mensajes[i + 1])} reintentar={"clave" in m && m.estado === "fallido" ? () => void mandar(m) : undefined} />
                </Fragment>
              );
            })}
          </>
        )}
      </div>

      {puedeEscribir && !conectado && <p className="border-t bg-card px-4 py-2 text-center text-sm text-destructive">Este número está desconectado de WhatsApp.</p>}
      {puedeEscribir && conectado && !abierta && (
        <div className="flex flex-wrap items-center justify-center gap-3 border-t bg-card px-4 py-3 text-sm">
          <p className="min-w-0 flex-1 basis-64">{c.ultimo_entrante_at ? "Pasaron 24 horas desde su último mensaje." : "Todavía no te ha escrito."} WhatsApp solo permite mandarle un saludo aprobado; cuando conteste podrás escribirle.</p>
          {plantillaLista ? <Button size="sm" disabled={locales.some((l) => l.estado === "pendiente")} onClick={() => void mandar(nuevo("Saludo para retomar la conversación", "contacto"))}>Enviar saludo</Button> : <span className="text-xs text-muted-foreground">Meta todavía revisa el saludo de este número.</span>}
        </div>
      )}
      {puedeEscribir && <Compositor texto={texto} setTexto={setTexto} respuestas={respuestas} soloNota={!abierta || !conectado} enviar={enviar} administrar={administrar}
        anotar={async (t) => { await pedirWa("wa_nota", { p_id: c.id, p_texto: t }); abajo.current = true; await refetch(); }} />}
    </section>
  );
}
