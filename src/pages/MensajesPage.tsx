import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { usePermisosRead } from "@/hooks/usePermisos";
import { useWaPanel } from "@/hooks/useWaPanel";
import { supabase } from "@/integrations/supabase/client";
import { COLUMNAS_CHAT, fragmento, pedirWa, waDb, type Conversacion, type Etiqueta, type Respuesta } from "@/lib/mensajes";
import { useAuthStore } from "@/stores/authStore";
import { cn } from "@/lib/utils";
import { BordeRedimensionable, useAnchoPanel } from "./mensajes/BordeRedimensionable";
import { Chat, consultaMensajes } from "./mensajes/Chat";
import { Etiquetar, NuevoChat, RespuestasRapidas } from "./mensajes/Dialogos";
import { FichaContacto } from "./mensajes/FichaContacto";
import { LIMITE, Lista, SIN_FILTROS, type Filtros } from "./mensajes/Lista";
import { useAhora } from "./mensajes/piezas";
import { useAcciones } from "./mensajes/useAcciones";

const ANCHA = "(min-width: 1280px)";

export default function MensajesPage() {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const yo = useAuthStore((s) => s.user?.id ?? null), role = useAuthStore((s) => s.role);
  const { isAllowed } = usePermisosRead();
  const [params, setParams] = useSearchParams();
  const id = params.get("c");
  const ahora = useAhora();
  const [filtros, setFiltros] = useState<Filtros>(SIN_FILTROS);
  const cambiar = (f: Partial<Filtros>) => setFiltros((x) => ({ ...x, ...f }));
  const [q, setQ] = useState("");
  const [dialogo, setDialogo] = useState<"nuevo" | "respuestas" | "etiquetas" | null>(null);
  // En pantallas anchas la ficha va siempre al lado; en las demás se abre encima.
  const [ficha, setFicha] = useState(() => window.matchMedia(ANCHA).matches);
  const [ancho, setAncho] = useAnchoPanel();
  const { estado, numero, buscar } = filtros;
  useEffect(() => { const t = setTimeout(() => setQ(buscar.replace(/[,()%*\\]/g, " ").trim()), 300); return () => clearTimeout(t); }, [buscar]);
  useEffect(() => { if (!window.matchMedia(ANCHA).matches) setFicha(false); }, [id]);

  const { data: panel, isLoading: cargandoPanel, isError: sinPanel, refetch: otraVez } = useWaPanel();
  const chats = useQuery({
    queryKey: ["wa", "chats", empresaId, estado, numero, q],
    enabled: !!empresaId && !!panel,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    queryFn: async () => {
      const base = () => {
        const x = waDb.from("wa_conversaciones").select(COLUMNAS_CHAT).eq("empresa_id", empresaId);
        return numero === "todos" ? x : x.eq("numero_id", numero);
      };
      const lista = async (x: ReturnType<typeof base>) => { const { data, error } = await x.order("ultimo_mensaje_at", { ascending: false }).limit(LIMITE); if (error) throw error; return data as unknown as Conversacion[]; };
      // Buscando se ven todas, también las cerradas y archivadas.
      if (q) {
        const [porNombre, enMensajes] = await Promise.all([
          lista(base().or(`nombre.ilike.%${q}%,telefono.ilike.%${q.replace(/\D/g, "") || q}%`)),
          q.length >= 3 ? pedirWa<{ conversacion_id: string; texto: string }[]>("wa_buscar", { p_texto: q }) : [],
        ]);
        const hallado = new Map(enMensajes.map((m) => [m.conversacion_id, fragmento(m.texto, q)]));
        const faltan = enMensajes.map((m) => m.conversacion_id).filter((x) => !porNombre.some((c) => c.id === x));
        const otros = faltan.length ? await lista(base().in("id", faltan)) : [];
        return [...porNombre, ...otros.map((c) => ({ ...c, encontrado: hallado.get(c.id) }))];
      }
      const x = () => (estado === "archivadas" ? base().eq("archivada", true) : base().eq("archivada", false).eq("estado", estado));
      // Las fijadas y pospuestas no se pierden aunque haya muchas más recientes.
      const [recientes, aparte] = await Promise.all([lista(x()), lista(x().or(`pospuesta_hasta.not.is.null${yo ? `,fijada_por.cs.{${yo}}` : ""}`))]);
      return [...recientes, ...aparte.filter((c) => !recientes.some((y) => y.id === c.id))];
    },
  });
  const enLista = chats.data?.find((c) => c.id === id);
  const { data: suelto, isFetched } = useQuery({
    queryKey: ["wa", "chat", id], enabled: !!id && !!panel,
    queryFn: async () => { const { data, error } = await waDb.from("wa_conversaciones").select(COLUMNAS_CHAT).eq("id", id).maybeSingle(); if (error) throw error; return data as unknown as Conversacion | null; },
  });
  const abierto = enLista ?? suelto ?? null;

  const { data: equipo = [] } = useQuery({
    queryKey: ["wa", "equipo", empresaId], enabled: !!empresaId, staleTime: 10 * 60_000,
    queryFn: async () => { const { data, error } = await supabase.from("profiles").select("id, nombre_completo").eq("empresa_id", empresaId).eq("activo", true).order("nombre_completo"); if (error) throw error; return data.map((p) => ({ id: p.id, nombre: p.nombre_completo ?? "" })); },
  });
  const { data: respuestas = [] } = useQuery({
    queryKey: ["wa", "respuestas", empresaId], enabled: !!empresaId && !!panel, staleTime: 10 * 60_000,
    queryFn: async () => { const { data, error } = await waDb.from("wa_respuestas").select("id, atajo, texto").eq("empresa_id", empresaId).order("atajo"); if (error) throw error; return data as Respuesta[]; },
  });

  const { data: etiquetas = [] } = useQuery({
    queryKey: ["wa", "etiquetas", empresaId], enabled: !!empresaId && !!panel, staleTime: 10 * 60_000,
    queryFn: async () => { const { data, error } = await waDb.from("wa_etiquetas").select("id, nombre, color").eq("empresa_id", empresaId).order("nombre"); if (error) throw error; return data as Etiqueta[]; },
  });

  // Se entera al momento de lo que llega; la consulta de cada minuto es por si se corta.
  useEffect(() => {
    if (!empresaId || !panel) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const tocados = new Set<string>();
    const canal = waDb.channel(`wa-${empresaId}`).on("postgres_changes", { event: "*", schema: "public", table: "wa_conversaciones", filter: `empresa_id=eq.${empresaId}` }, (e) => {
      const x = (e.new as { id?: string }).id;
      if (x) tocados.add(x);
      t ??= setTimeout(() => {
        t = undefined;
        void qc.invalidateQueries({ queryKey: ["wa", "chats"] });
        tocados.forEach((k) => { void qc.invalidateQueries({ queryKey: ["wa", "mensajes", k] }); void qc.invalidateQueries({ queryKey: ["wa", "chat", k] }); void qc.invalidateQueries({ queryKey: ["wa", "programados", k] }); });
        tocados.clear();
      }, 400);
    }).subscribe();
    return () => { clearTimeout(t); void waDb.removeChannel(canal); };
  }, [empresaId, panel, qc]);

  const abrir = useCallback((x: string | null) => setParams((p) => { if (x) p.set("c", x); else p.delete("c"); return p; }, { replace: !!id }), [setParams, id]);
  const acercarse = useCallback((x: string) => void qc.prefetchQuery({ ...consultaMensajes(x), staleTime: 30_000 }), [qc]);
  const escribe = isAllowed(role, "mensajes", "agregar"), edita = isAllowed(role, "mensajes", "editar");
  const acciones = useAcciones({ panel: panel ?? { ia: false, asistente: null, numeros: [] }, yo, equipo, escribe, etiquetas, crearEtiquetas: edita, ahora, salir: (x) => { if (x === id) abrir(null); } });

  if (cargandoPanel) return <div className="h-[60dvh] animate-pulse rounded-2xl bg-card" />;
  if (sinPanel || !panel) return <p className="py-16 text-center text-sm">No se pudieron cargar los mensajes. <Button variant="link" className="px-1" onClick={() => otraVez()}>Reintentar</Button></p>;
  if (!panel.numeros.length && !chats.isLoading && !chats.data?.length && !q && estado === "abierta") {
    return (
      <div className="mx-auto max-w-md rounded-2xl border bg-card p-8 text-center">
        <MessageCircle className="mx-auto h-12 w-12 text-primary" />
        <h1 className="mt-3 text-lg font-bold">Contesta tu WhatsApp desde aquí</h1>
        <p className="mt-1 text-sm text-muted-foreground">{role === "admin" ? "Conecta uno o varios números y asigna cada uno a un cobrador." : "Pide a tu administrador que te asigne un número de WhatsApp."}</p>
        {role === "admin" && <Button asChild className="mt-4"><Link to="/whatsapp">Conectar WhatsApp</Link></Button>}
      </div>
    );
  }
  const lista = chats.data ?? [];
  const panelFicha = abierto && ficha && (
    <FichaContacto c={abierto} verCliente={isAllowed(role, "clientes", "ver")} cerrar={() => setFicha(false)} etiquetas={etiquetas} etiquetar={acciones.de(abierto).find((a) => a.id === "etiquetar")?.hacer} numero={panel.numeros.length > 1 ? panel.numeros.find((n) => n.id === abierto.numero_id)?.nombre ?? undefined : undefined} />
  );

  return (
    <div className={cn("flex overflow-hidden bg-card md:static md:z-auto md:-m-6 md:h-[calc(100dvh-3.5rem)]", id ? "fixed inset-0 z-50 h-dvh" : "-mx-3 -my-4 h-[calc(100dvh-8.5rem)] sm:-m-4")}>
      <div className={cn("min-h-0 w-full md:block md:w-auto", id && "hidden")}>
        <Lista panel={panel} chats={lista} yo={yo} equipo={equipo} etiquetas={etiquetas} editarEtiquetas={edita ? () => setDialogo("etiquetas") : undefined} cargando={chats.isLoading} buscando={!!buscar.trim() && chats.isFetching} error={chats.isError} reintentar={() => void chats.refetch()}
          filtros={filtros} cambiar={cambiar} abierto={id} abrir={abrir} acercarse={acercarse} nuevo={escribe && panel.numeros.length ? () => setDialogo("nuevo") : undefined} acciones={acciones} escribe={escribe} ahora={ahora} />
      </div>
      {abierto ? (
        <>
          <Chat key={abierto.id} c={abierto} panel={panel} yo={yo} equipo={equipo} escribe={escribe} elimina={isAllowed(role, "mensajes", "eliminar")} ahora={ahora} acciones={acciones} chats={lista} volver={() => abrir(null)}
            fichaVisible={ficha} alternarFicha={() => setFicha(!ficha)} respuestas={respuestas} administrar={edita ? () => setDialogo("respuestas") : undefined} />
          {panelFicha && (
            <div className="fixed inset-0 z-50 flex justify-end bg-black/40 xl:relative xl:inset-auto xl:z-auto xl:shrink-0 xl:bg-transparent" onClick={(e) => e.target === e.currentTarget && setFicha(false)}>
              <aside aria-label="Información del contacto" style={{ "--ancho": `${ancho}px` } as CSSProperties} className="relative h-full w-full overflow-y-auto bg-background sm:w-[380px] xl:w-[var(--ancho)] xl:max-w-[40vw] xl:border-l">{panelFicha}</aside>
              <span className="hidden xl:absolute xl:inset-y-0 xl:left-0 xl:block"><BordeRedimensionable ancho={ancho} alCambiar={setAncho} /></span>
            </div>
          )}
        </>
      ) : (
        <div className={cn("flex-1 flex-col items-center justify-center gap-3 bg-[#f7f8fa] text-center text-sm text-muted-foreground dark:bg-background", id ? "flex" : "hidden md:flex")}>
          {id && !isFetched ? null : <><MessageCircle className="h-10 w-10" />{id ? "Este chat ya no existe o no está a tu cargo." : "Elige una conversación"}{id && <Button variant="outline" size="sm" onClick={() => abrir(null)}>Volver a los chats</Button>}</>}
        </div>
      )}
      {acciones.dialogos}
      {dialogo === "nuevo" && <NuevoChat cerrar={() => setDialogo(null)} abrir={(x) => { setDialogo(null); setFiltros(SIN_FILTROS); void qc.invalidateQueries({ queryKey: ["wa", "chats"] }); abrir(x); }} />}
      {dialogo === "respuestas" && <RespuestasRapidas lista={respuestas} cerrar={() => setDialogo(null)} />}
      {dialogo === "etiquetas" && <Etiquetar etiquetas={etiquetas} crear={edita} cerrar={() => setDialogo(null)} />}
    </div>
  );
}
