import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Bot, CalendarClock, CheckCircle2, Clock3, EllipsisVertical, Hand, PanelRight, Paperclip, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fechaNegocio } from "@/lib/fechaNegocio";
import { llamarFuncion } from "@/lib/funciones";
import { cierraVentana, COLUMNAS_MENSAJE, cuandoSera, diaMsj, pedirWa, pegado, pospuesta, sinLeer, ventanaAbierta, waDb, type Conversacion, type Mensaje, type Panel, type Programado, type Respuesta } from "@/lib/mensajes";
import { cn } from "@/lib/utils";
import { Burbuja, esMedio, Nota, Texto } from "./Burbuja";
import { Compositor, type Adjunto, type ManejoCompositor } from "./Compositor";
import { Programar, Reenviar } from "./Dialogos";
import { useFicha } from "./FichaContacto";
import { Cara, Menu, type Accion } from "./piezas";
import type { Acciones } from "./useAcciones";
import { useArrastreArchivos } from "./useArrastre";
import { useCredito } from "./useCredito";
import { Visor } from "./Visor";

const TANDA = 60;
type Local = Mensaje & { clave: string; adjunto?: Adjunto };

/** La primera tanda de mensajes; también se pide al acercarse a la fila para que el chat abra al instante. */
export const consultaMensajes = (id: string, limite = TANDA) => ({
  queryKey: ["wa", "mensajes", id, limite],
  queryFn: async () => {
    const { data, error } = await waDb.from("wa_mensajes").select(COLUMNAS_MENSAJE).eq("conversacion_id", id).order("created_at", { ascending: false }).order("orden", { ascending: false }).limit(limite);
    if (error) throw error;
    return (data as Mensaje[]).reverse();
  },
});

/** Quién más está escribiendo en esta conversación. */
function useEscribiendo(id: string, yo: string | null) {
  const [quienes, setQuienes] = useState<Record<string, number>>({});
  const canal = useRef<ReturnType<typeof waDb.channel> | null>(null), ultimo = useRef(0);
  useEffect(() => {
    const c = waDb.channel(`wa-escribe-${id}`).on("broadcast", { event: "escribe" }, ({ payload }) => setQuienes((q) => ({ ...q, [String(payload?.id)]: Date.now() }))).subscribe();
    canal.current = c;
    const t = setInterval(() => setQuienes((q) => (Object.values(q).some((v) => Date.now() - v > 5000) ? Object.fromEntries(Object.entries(q).filter(([, v]) => Date.now() - v <= 5000)) : q)), 2000);
    return () => { clearInterval(t); void waDb.removeChannel(c); };
  }, [id]);
  const avisar = useCallback(() => { if (canal.current?.state === "joined" && Date.now() - ultimo.current > 2500) { ultimo.current = Date.now(); void canal.current?.send({ type: "broadcast", event: "escribe", payload: { id: yo } }); } }, [yo]);
  return { quienes: Object.keys(quienes).filter((x) => x !== yo), avisar };
}

export function Chat({ c, panel, yo, equipo, escribe, elimina, ahora, acciones, chats, volver, fichaVisible, alternarFicha, respuestas, administrar }: {
  c: Conversacion; panel: Panel; yo: string | null; equipo: { id: string; nombre: string }[]; escribe: boolean; elimina: boolean; ahora: number; acciones: Acciones; chats: Conversacion[];
  volver: () => void; fichaVisible: boolean; alternarFicha: () => void; respuestas: Respuesta[]; administrar?: () => void;
}) {
  const qc = useQueryClient();
  const [limite, setLimite] = useState(TANDA);
  const [locales, setLocales] = useState<Local[]>([]);
  const [citado, setCitado] = useState<Mensaje | null>(null);
  const [viendo, setViendo] = useState<string | null>(null);
  const [reenviando, setReenviando] = useState<Mensaje | null>(null);
  const [programando, setProgramando] = useState<{ texto: string; limpiar: () => void } | null>(null);
  const zona = useRef<HTMLDivElement>(null), abajo = useRef(true), alto = useRef(0), caja = useRef<ManejoCompositor>(null);
  const numero = panel.numeros.find((n) => n.id === c.numero_id);
  const conectado = !numero || numero.estado === "activo", qr = numero?.proveedor === "qr", abierta = ventanaAbierta(c, ahora, qr), asistente = panel.asistente;
  const nombreDe = (id: string | null) => (id === yo ? "Tú" : equipo.find((p) => p.id === id)?.nombre ?? null);
  const { quienes, avisar } = useEscribiendo(c.id, yo);
  const escribiendo = quienes.map(nombreDe).filter(Boolean);

  // Los mensajes nuevos avisan solos; esto trae las palomitas.
  const { data, isLoading, error, refetch } = useQuery({ ...consultaMensajes(c.id, limite), placeholderData: keepPreviousData, refetchInterval: 20_000 });
  const mensajes = useMemo<(Mensaje | Local)[]>(() => [...(data ?? []), ...locales], [data, locales]);
  const porId = useMemo(() => new Map(mensajes.map((m) => [m.id, m])), [mensajes]);
  const medios = useMemo(() => mensajes.filter(esMedio), [mensajes]);
  const programados = useQuery({
    queryKey: ["wa", "programados", c.id],
    queryFn: async () => { const { data: d, error: e } = await waDb.from("wa_programados").select("id, texto, enviar_el, estado, error, creado_por, archivo").eq("conversacion_id", c.id).in("estado", ["pendiente", "enviando", "fallido"]).order("enviar_el"); if (e) throw e; return d as Programado[]; },
  });

  const { leer } = acciones, pendiente = sinLeer(c, ahora);
  const actual = useRef(c);
  actual.current = c;
  useEffect(() => {
    if (!pendiente) return;
    const ver = () => { if (document.visibilityState === "visible") leer(actual.current); };
    ver();
    document.addEventListener("visibilitychange", ver);
    return () => document.removeEventListener("visibilitychange", ver);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llega algo nuevo
  }, [pendiente, c.ultimo_mensaje_at]);

  // Se queda hasta abajo si ya estaba abajo; al cargar anteriores conserva el lugar.
  useLayoutEffect(() => {
    const z = zona.current;
    if (!z) return;
    z.scrollTop = abajo.current ? z.scrollHeight : z.scrollTop + (z.scrollHeight - alto.current);
    alto.current = z.scrollHeight;
  }, [mensajes.length, isLoading]);
  // Una foto que termina de cargar o la caja que crece no deben tapar lo último.
  useEffect(() => {
    const z = zona.current;
    if (!z) return;
    const o = new ResizeObserver(() => { if (abajo.current) z.scrollTop = z.scrollHeight; alto.current = z.scrollHeight; });
    o.observe(z);
    if (z.firstElementChild) o.observe(z.firstElementChild);
    return () => o.disconnect();
  }, []);

  const refrescar = async () => { await refetch(); void qc.invalidateQueries({ queryKey: ["wa", "chats"] }); void qc.invalidateQueries({ queryKey: ["wa", "chat", c.id] }); };
  const mandar = async (m: Local, otraVez = false) => {
    setLocales((l) => (l.some((x) => x.clave === m.clave) ? l.map((x) => (x.clave === m.clave ? { ...m, estado: "pendiente", error: null } : x)) : [...l, m]));
    abajo.current = true;
    try {
      const r = await llamarFuncion<{ en_espera?: boolean }>("wa-mensajes", { action: m.tipo === "contacto" ? "contacto" : "enviar", conversacion_id: c.id, texto: m.texto, clave: m.clave, ...(otraVez ? { desde: m.created_at } : {}), ...(m.responde_a ? { responde_a: m.responde_a } : {}), ...(m.adjunto ? { archivo: { nombre: m.adjunto.nombre, tipo: m.adjunto.tipo, datos: m.adjunto.datos } } : {}) });
      await (r.en_espera ? programados.refetch() : refrescar());
      setLocales((l) => l.filter((x) => x.clave !== m.clave));
    } catch (e) {
      setLocales((l) => l.map((x) => (x.clave === m.clave ? { ...x, estado: "fallido", error: (e as Error).message } : x)));
    }
  };
  const nuevo = (texto: string, tipo: string, adjunto?: Adjunto, responde_a: string | null = null): Local => {
    const clave = crypto.randomUUID();
    return { id: clave, clave, direccion: "saliente", tipo, texto, estado: "pendiente", error: null, origen: "persona", enviado_por: yo, created_at: new Date().toISOString(), archivo: adjunto ? { url: adjunto.url, nombre: adjunto.nombre, mime: adjunto.tipo } : null, adjunto,
      responde_a, reaccion_cliente: null, reaccion_negocio: null, eliminado_at: null, eliminado_por: null };
  };
  const enviar = async (texto: string, archivos: Adjunto[]) => {
    const cita = citado?.id ?? null, tipoDe = (a: Adjunto) => (a.tipo.startsWith("image/") ? "imagen" : a.tipo === "video/mp4" ? "video" : a.tipo.startsWith("audio/") ? "audio" : "documento");
    // El texto va al pie del primer archivo; los audios no llevan pie.
    const conPie = archivos.length > 0 && tipoDe(archivos[0]) !== "audio";
    const lista = [...archivos.map((a, i) => nuevo(i === 0 && conPie ? texto : "", tipoDe(a), a, i === 0 ? cita : null)), ...(texto && !conPie ? [nuevo(texto, "texto", undefined, archivos.length ? null : cita)] : [])];
    setCitado(null);
    setLocales((l) => [...l, ...lista]);
    abajo.current = true;
    // Uno por uno, para que lleguen en orden.
    for (const m of lista) await mandar(m);
  };
  const eliminar = useMutation({ mutationFn: (m: Mensaje) => pedirWa("wa_eliminar_mensaje", { p_mensaje: m.id }), onSuccess: refrescar, onError: (e: Error) => toast.error(e.message) });
  const cancelar = useMutation({ mutationFn: (id: string) => pedirWa("wa_programado_cancelar", { p_programado: id }), onError: (e: Error) => toast.error(e.message), onSettled: () => programados.refetch() });

  const reintentar = useMutation({ mutationFn: (id: string) => pedirWa("wa_programado_reintentar", { p_programado: id }), onError: (e: Error) => toast.error(e.message), onSettled: () => programados.refetch() });

  const conIa = panel.ia && c.atiende === "ia", responde = escribe && conectado && abierta;
  const poner = (t: string) => (responde ? caja.current?.poner(t) : void navigator.clipboard?.writeText(t).then(() => toast.success("Texto copiado")).catch(() => toast.info(t)));
  const { data: ficha } = useFicha(c);
  const credito = useCredito(c, ficha, poner);
  const arrastre = useArrastreArchivos((f) => caja.current?.agregar(f));
  const todas = acciones.de(c);
  const principal = (conIa || !c.asignado_a ? todas.find((a) => a.id === "tomar") : undefined) ?? todas.find((a) => a.id === "reabrir" || a.id === "cerrar");
  const resto = todas.filter((a) => a !== principal);
  const enTelefono: Accion[] = [...credito.botones.map((a) => ({ ...a, grupo: "Crédito" })), ...(principal ? [principal, ...resto] : resto).map((a) => ({ ...a, grupo: "Conversación" }))];
  const atiende = conIa ? `Atiende ${asistente ?? "la IA"} (IA)` : c.asignado_a ? `Atiende ${c.asignado_a === yo ? "tú" : nombreDe(c.asignado_a) ?? "alguien"}` : "Sin asignar";
  const faltan = Math.floor((cierraVentana(c) - ahora) / 60_000);
  const bloqueo = !conectado ? "Este número está desconectado de WhatsApp." : !abierta ? "Pasaron 24 horas desde su último mensaje. Puedes dejar una nota interna." : null;
  const icono = "grid h-11 w-10 place-items-center rounded-[7px] text-muted-foreground hover:bg-muted hover:text-foreground md:h-8 md:w-8";

  return (
    <section aria-label={`Chat con ${c.nombre}`} className="flex min-h-0 min-w-0 flex-1 flex-col xl:min-w-[400px]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-1.5 md:gap-2.5 md:px-4">
        <button type="button" className="grid h-11 w-10 shrink-0 place-items-center md:hidden" aria-label="Volver a los chats" onClick={volver}><ArrowLeft className="h-5 w-5" /></button>
        <button type="button" onClick={alternarFicha} title="Ver la ficha del contacto" className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
          <Cara c={c} className="h-8 w-8" />
          <span className="min-w-0"><b className="block truncate text-sm font-semibold leading-5 hover:underline">{c.nombre}</b><span className="block truncate text-xs leading-4 text-muted-foreground">{[numero?.nombre || numero?.numero, atiende, pospuesta(c, ahora) && `Vuelve ${cuandoSera(c.pospuesta_hasta!, ahora)}`].filter(Boolean).join(" · ")}</span></span>
        </button>
        <div className="hidden shrink-0 items-center gap-1 md:flex">
          {principal && <button type="button" onClick={principal.hacer} title={principal.texto} className={cn("inline-flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-[12.5px] font-medium", principal.id === "cerrar" ? "bg-card hover:bg-muted" : "border-primary bg-primary text-primary-foreground hover:bg-primary/90")}>
            {principal.id === "tomar" ? <Hand className="h-[15px] w-[15px]" /> : principal.id === "cerrar" ? <CheckCircle2 className="h-[15px] w-[15px]" /> : <RotateCcw className="h-[15px] w-[15px]" />}<span className={principal.id === "tomar" ? undefined : "hidden min-[1500px]:inline"}>{principal.id === "tomar" ? "Tomar" : principal.texto}</span></button>}
          {credito.botones.map((a) => <button key={a.id} type="button" disabled={credito.ocupado} onClick={a.hacer} title={a.texto} className="inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-[7px] border bg-card px-2 text-[12.5px] font-medium hover:bg-muted disabled:opacity-50"><a.icono className="h-[15px] w-[15px]" /><span className={cn("sr-only", a.id === "cobrar" ? "min-[1500px]:not-sr-only" : "min-[1800px]:not-sr-only")}>{a.texto}</span></button>)}
          <Menu etiqueta="Más acciones" acciones={resto} className={icono}><EllipsisVertical className="h-[18px] w-[18px]" /></Menu>
        </div>
        <span className="md:hidden"><Menu etiqueta="Más acciones del chat" acciones={enTelefono} className={icono}><EllipsisVertical className="h-5 w-5" /></Menu></span>
        <button type="button" onClick={alternarFicha} aria-pressed={fichaVisible} aria-label={fichaVisible ? "Ocultar contacto" : "Ver contacto"} title={fichaVisible ? "Ocultar contacto" : "Ver contacto"} className={cn(icono, "shrink-0", fichaVisible && "bg-primary/10 text-primary")}><PanelRight className="h-[18px] w-[18px]" /></button>
      </header>

      {conIa && !c.espera_persona && c.estado !== "cerrada" ? (
        <p role="status" className="flex items-start gap-2 border-b border-violet-200 bg-violet-50 px-4 py-2 text-[12.5px] leading-[18px] text-violet-800 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-100"><Bot className="mt-0.5 h-4 w-4 shrink-0" /><span>Atiende <b>{asistente ?? "la IA"}</b> (IA).{escribe && " Si escribes, la IA se pausa y la conversación queda contigo."}</span></p>
      ) : c.espera_persona && (
        <div role="status" className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-[12.5px] leading-[18px] text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100">
          <p className="flex items-start gap-2"><Bot className="mt-0.5 h-4 w-4 shrink-0" /><span>{asistente ?? "La IA"} pide que siga una persona{c.motivo ? <>: <b>{c.motivo}</b></> : null}.{conIa && escribe && " Al tomarla o escribir, la IA se pausa."}</span></p>
          {c.sugerencia && responde && <div className="mt-2 flex items-end gap-3 rounded-lg bg-card p-2.5 text-[13px] text-foreground"><p className="max-h-24 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap"><span className="block text-xs font-semibold text-muted-foreground">Respuesta sugerida</span><Texto>{c.sugerencia}</Texto></p><Button size="sm" onClick={() => poner(c.sugerencia!)}>Usar</Button></div>}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col bg-[#f7f8fa] dark:bg-background" {...arrastre.zona}>
        {arrastre.arrastrando && responde && <div className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-[14px] border-2 border-dashed border-primary bg-pink-50/90 dark:bg-background/90"><p className="flex items-center gap-2 text-[15px] font-semibold text-primary"><Paperclip className="h-5 w-5" />Suelta aquí para enviar</p></div>}
        <div ref={zona} onScroll={(e) => { const z = e.currentTarget; abajo.current = z.scrollHeight - z.scrollTop - z.clientHeight < 80; alto.current = z.scrollHeight; }} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-5 md:px-6">
          <div>
            {isLoading ? <div className="space-y-3"><Skeleton className="h-14 w-2/3" /><Skeleton className="ml-auto h-14 w-1/2" /><Skeleton className="h-20 w-3/5" /></div>
              : error ? <p className="py-12 text-center text-sm">No se pudo cargar el chat. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>
              : !mensajes.length ? <p className="py-16 text-center text-sm text-muted-foreground">Todavía no hay mensajes con {c.nombre}.</p> : (
              <>
                {(data?.length ?? 0) >= limite && <div className="pb-3 text-center"><Button variant="outline" size="sm" onClick={() => { abajo.current = false; setLimite(limite + TANDA); }}>Ver anteriores</Button></div>}
                <ol aria-label={`Mensajes con ${c.nombre}`}>
                  {mensajes.map((m, i) => {
                    const antes = mensajes[i - 1], otroDia = !antes || fechaNegocio(antes.created_at) !== fechaNegocio(m.created_at), junto = pegado(antes, m);
                    return (
                      <li key={m.id} className={i === 0 ? "" : junto ? "mt-[3px]" : "mt-2.5"}>
                        {otroDia && <p className="my-2.5 text-center text-[11px] font-medium text-muted-foreground">{diaMsj(m.created_at)}</p>}
                        {m.direccion === "nota" ? <Nota m={m} autor={nombreDe(m.enviado_por)} /> : (
                          <Burbuja m={m} citado={m.responde_a ? porId.get(m.responde_a) ?? null : null} autor={nombreDe(m.enviado_por)} asistente={asistente} eliminadoPor={m.eliminado_por ? nombreDe(m.eliminado_por)?.toLowerCase() === "tú" ? "ti" : nombreDe(m.eliminado_por) : null} conAnterior={junto} conSiguiente={pegado(m, mensajes[i + 1])} ver={() => setViendo(m.id)}
                            responder={responde ? () => { setCitado(m); caja.current?.enfocar(); } : undefined} reenviar={escribe ? () => setReenviando(m) : undefined}
                            reaccionar={responde ? async (emoji) => { await llamarFuncion("wa-mensajes", { action: "reaccionar", conversacion_id: c.id, mensaje_id: m.id, emoji }); await refetch(); } : undefined}
                            eliminar={elimina ? () => { if (window.confirm("¿Eliminar este mensaje? Solo se quita de FINAMEC; el cliente lo sigue viendo en su WhatsApp.")) eliminar.mutate(m); } : undefined}
                            reintentar={"clave" in m && m.estado === "fallido" ? () => void mandar(m, true) : undefined} />
                        )}
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </div>
        </div>

        {!!programados.data?.length && (
          <section aria-label="Mensajes programados" className="border-t bg-card px-4 py-2 text-xs">
            <p className="flex items-center gap-1.5 font-semibold text-muted-foreground"><CalendarClock className="h-4 w-4" />{programados.data.some((p) => p.error) ? "Por salir" : "Programados"}</p>
            <ul className="mt-1 max-h-36 space-y-1 overflow-y-auto">{programados.data.map((p) => (
              <li key={p.id} className={cn("flex items-center gap-2 rounded-lg px-2 py-1.5", p.estado === "fallido" ? "bg-destructive/10" : "bg-muted")}>
                <div className="min-w-0 flex-1"><p className={cn("font-semibold first-letter:uppercase", p.estado === "fallido" && "text-destructive")}>{p.estado === "fallido" ? <><AlertCircle className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />No salió: {p.error}</> : p.error ? "Esperando a que WhatsApp se reconecte" : cuandoSera(p.enviar_el, ahora)}</p><p className="truncate text-muted-foreground" title={p.texto}>{p.texto || p.archivo?.nombre || "Archivo"}</p></div>
                {escribe && p.estado === "fallido" && <button type="button" disabled={reintentar.isPending} onClick={() => reintentar.mutate(p.id)} className="min-h-9 px-2 font-semibold disabled:opacity-50">Reintentar</button>}
                {escribe && p.estado !== "enviando" && <button type="button" disabled={cancelar.isPending} onClick={() => cancelar.mutate(p.id)} className="min-h-9 px-2 font-semibold text-destructive disabled:opacity-50">{p.estado === "fallido" ? "Quitar" : "Cancelar"}</button>}
              </li>))}</ul>
          </section>
        )}
        {escribe && conectado && !abierta && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100">
            <Clock3 className="h-3.5 w-3.5 shrink-0" />
            <p className="min-w-0 flex-1 basis-56">{c.ultimo_entrante_at ? "Pasaron 24 horas desde su último mensaje." : "Todavía no te ha escrito."} WhatsApp solo permite mandarle un saludo aprobado; cuando conteste podrás escribirle.</p>
            {numero?.contacto === "APPROVED" ? <Button size="sm" disabled={locales.some((l) => l.estado === "pendiente")} onClick={() => void mandar(nuevo("Saludo para retomar la conversación", "contacto"))}>Enviar saludo</Button> : <span>Meta todavía revisa el saludo de este número.</span>}
          </div>
        )}
        {escribe && !conectado && <p className="border-t bg-card px-4 py-2 text-center text-xs text-destructive">Este número está desconectado de WhatsApp.</p>}
        {escribiendo.length > 0 && <p aria-live="polite" className="px-4 py-1 text-xs italic text-muted-foreground">{escribiendo.length === 1 ? `${escribiendo[0]} está escribiendo…` : `${escribiendo.join(" y ")} están escribiendo…`}</p>}
        {escribe && <div className="pt-2"><Compositor manejo={caja} bloqueo={bloqueo} citado={citado} quitarCita={() => setCitado(null)} respuestas={respuestas} administrar={administrar} datosCredito={credito.datos} teclea={avisar}
          aviso={abierta && !qr ? <span title="Tiempo que queda para escribirle por WhatsApp" className="inline-flex items-center gap-1 whitespace-nowrap"><Clock3 className="h-3.5 w-3.5" /><span className="hidden min-[1500px]:inline">Ventana abierta: </span>{faltan >= 60 ? `${Math.floor(faltan / 60)} h` : `${Math.max(1, faltan)} min`}</span> : null}
          enviar={(t, a) => void enviar(t, a)} programar={(texto, limpiar) => setProgramando({ texto, limpiar })}
          anotar={async (t) => { await pedirWa("wa_nota", { p_id: c.id, p_texto: t }); abajo.current = true; await refetch(); }} /></div>}
      </div>
      {credito.dialogos}
      {viendo && <Visor medios={medios} inicial={viendo} cerrar={() => setViendo(null)} />}
      {reenviando && <Reenviar m={reenviando} desde={c.id} chats={chats} porQr={new Set(panel.numeros.filter((n) => n.proveedor === "qr").map((n) => n.id))} cerrar={() => setReenviando(null)} />}
      {programando && <Programar inicial={programando.texto} cierra={qr ? null : cierraVentana(c)} cerrar={() => setProgramando(null)} programar={async (t, cuando) => { await pedirWa("wa_programar", { p_id: c.id, p_texto: t, p_cuando: cuando.toISOString() }); programando.limpiar(); await programados.refetch(); }} />}
    </section>
  );
}
