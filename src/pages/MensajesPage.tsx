import { useCallback, useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { usePermisosRead } from "@/hooks/usePermisos";
import { useWaPanel } from "@/hooks/useWaPanel";
import { supabase } from "@/integrations/supabase/client";
import { COLUMNAS_CHAT, pasaChat, waDb, type Conversacion, type FiltroChat, type Respuesta } from "@/lib/mensajes";
import { useAuthStore } from "@/stores/authStore";
import { cn } from "@/lib/utils";
import { Chat } from "./mensajes/Chat";
import { NuevoChat, RespuestasRapidas } from "./mensajes/Dialogos";
import { FichaContacto } from "./mensajes/FichaContacto";
import { Lista } from "./mensajes/Lista";

const LIMITE = 200;

export default function MensajesPage() {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const yo = useAuthStore((s) => s.user?.id ?? null), role = useAuthStore((s) => s.role);
  const { isAllowed } = usePermisosRead();
  const [params, setParams] = useSearchParams();
  const id = params.get("c");
  const [filtro, setFiltro] = useState<FiltroChat>("todas");
  const [numero, setNumero] = useState("todos");
  const [buscar, setBuscar] = useState("");
  const [q, setQ] = useState("");
  const [dialogo, setDialogo] = useState<"nuevo" | "respuestas" | "ficha" | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(buscar.replace(/[,()%*\\]/g, " ").trim()), 300); return () => clearTimeout(t); }, [buscar]);

  const { data: panel, isLoading: cargandoPanel, isError: sinPanel, refetch: otraVez } = useWaPanel();
  const archivadas = filtro === "archivadas";
  const chats = useQuery({
    queryKey: ["wa", "chats", empresaId, archivadas, numero, q],
    enabled: !!empresaId && !!panel,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    queryFn: async () => {
      let x = waDb.from("wa_conversaciones").select(COLUMNAS_CHAT).eq("empresa_id", empresaId);
      // Buscando se ven todos, también los archivados.
      if (!q) x = x.eq("archivada", archivadas); else if (archivadas) x = x.eq("archivada", true);
      if (numero !== "todos") x = x.eq("numero_id", numero);
      if (q) x = x.or(`nombre.ilike.%${q}%,telefono.ilike.%${q.replace(/\D/g, "") || q}%`);
      const { data, error } = await x.order("ultimo_mensaje_at", { ascending: false }).limit(LIMITE);
      if (error) throw error;
      return data as unknown as Conversacion[];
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
        tocados.forEach((k) => { void qc.invalidateQueries({ queryKey: ["wa", "mensajes", k] }); void qc.invalidateQueries({ queryKey: ["wa", "chat", k] }); });
        tocados.clear();
      }, 400);
    }).subscribe();
    return () => { clearTimeout(t); void waDb.removeChannel(canal); };
  }, [empresaId, panel, qc]);

  const abrir = useCallback((x: string | null) => setParams((p) => { if (x) p.set("c", x); else p.delete("c"); return p; }, { replace: !!id }), [setParams, id]);
  const ia = !!panel?.ia;
  const lista = useMemo(() => (chats.data ?? []).filter((c) => pasaChat(c, filtro, yo, ia)), [chats.data, filtro, yo, ia]);
  const cuentas = useMemo(() => (archivadas ? {} : { sin_leer: (chats.data ?? []).filter((c) => c.no_leidos > 0).length, esperan: (chats.data ?? []).filter((c) => c.espera_persona).length }), [chats.data, archivadas]);

  if (cargandoPanel) return <div className="h-[60dvh] animate-pulse rounded-2xl bg-card" />;
  if (sinPanel || !panel) return <p className="py-16 text-center text-sm">No se pudieron cargar los mensajes. <Button variant="link" className="px-1" onClick={() => otraVez()}>Reintentar</Button></p>;
  if (!panel.numeros.length && !chats.data?.length) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border bg-card p-8 text-center">
        <MessageCircle className="mx-auto h-12 w-12 text-primary" />
        <h1 className="mt-3 text-lg font-bold">Contesta tu WhatsApp desde aquí</h1>
        <p className="mt-1 text-sm text-muted-foreground">{role === "admin" ? "Conecta uno o varios números y asigna cada uno a un cobrador." : "Pide a tu administrador que te asigne un número de WhatsApp."}</p>
        {role === "admin" && <Button asChild className="mt-4"><Link to="/whatsapp">Conectar WhatsApp</Link></Button>}
      </div>
    );
  }
  const escribe = isAllowed(role, "mensajes", "agregar");
  const verCliente = isAllowed(role, "clientes", "ver");

  return (
    <div className={cn("flex overflow-hidden bg-card md:h-[calc(100dvh-6.5rem)] md:rounded-2xl md:border md:shadow-sm", id ? "fixed inset-0 z-50 h-dvh md:static md:z-auto" : "-mx-3 -my-4 h-[calc(100dvh-8.5rem)] sm:-m-4 md:m-0")}>
      <div className={cn("min-h-0 w-full md:flex md:w-auto", id && "hidden")}>
        <div className="flex h-full min-h-0 w-full"><Lista panel={panel} chats={lista} cuentas={cuentas} cargando={chats.isLoading} error={chats.isError} reintentar={() => void chats.refetch()} filtro={filtro} setFiltro={setFiltro}
          numero={numero} setNumero={setNumero} buscar={buscar} setBuscar={setBuscar} abierto={id} abrir={abrir} nuevo={escribe && panel.numeros.length ? () => setDialogo("nuevo") : undefined} /></div>
      </div>
      {abierto ? (
        <>
          <Chat key={abierto.id} c={abierto} panel={panel} yo={yo} equipo={equipo} puedeEscribir={escribe} volver={() => abrir(null)} verFicha={() => setDialogo("ficha")} respuestas={respuestas} administrar={isAllowed(role, "mensajes", "editar") ? () => setDialogo("respuestas") : undefined} />
          <aside aria-label="Información del contacto" className="hidden w-80 shrink-0 overflow-y-auto border-l bg-background p-4 xl:block"><FichaContacto c={abierto} verCliente={verCliente} /></aside>
        </>
      ) : (
        <div className={cn("flex-1 flex-col items-center justify-center gap-3 bg-muted/60 text-center text-sm text-muted-foreground", id ? "flex" : "hidden md:flex")}>
          {id && !isFetched ? null : <><MessageCircle className="h-10 w-10" />{id ? "Este chat ya no existe o no está a tu cargo." : "Elige un chat para leerlo y contestar."}{id && <Button variant="outline" size="sm" onClick={() => abrir(null)}>Volver a los chats</Button>}</>}
        </div>
      )}
      {dialogo === "nuevo" && <NuevoChat cerrar={() => setDialogo(null)} abrir={(x) => { setDialogo(null); setFiltro("todas"); void qc.invalidateQueries({ queryKey: ["wa", "chats"] }); abrir(x); }} />}
      {dialogo === "respuestas" && <RespuestasRapidas lista={respuestas} cerrar={() => setDialogo(null)} />}
      {dialogo === "ficha" && abierto && <Sheet open onOpenChange={() => setDialogo(null)}><SheetContent className="w-full overflow-y-auto bg-background sm:max-w-sm"><SheetHeader className="sr-only"><SheetTitle>Información del contacto</SheetTitle><SheetDescription>{abierto.nombre}</SheetDescription></SheetHeader><div className="mt-6"><FichaContacto c={abierto} verCliente={verCliente} /></div></SheetContent></Sheet>}
    </div>
  );
}
