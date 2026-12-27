import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, AlarmClockOff, Archive, ArchiveRestore, Bot, CheckCheck, CheckCircle2, CircleDot, Clock3, Hand, Pin, PinOff, RotateCcw, Tag, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { pedirWa, pospuesta, sinLeer, type Conversacion, type Etiqueta, type Panel } from "@/lib/mensajes";
import { Asignar, Etiquetar, Posponer } from "./Dialogos";
import type { Accion } from "./piezas";

type Cambio = { c: Conversacion; ver: Partial<Conversacion>; accion?: string; valor?: string; cambio?: Record<string, unknown> };

/** Lo que se puede hacer con una conversación: las mismas reglas en la fila y dentro del chat. */
export function useAcciones({ panel, yo, equipo, escribe, etiquetas, crearEtiquetas, ahora, salir }: {
  panel: Panel; yo: string | null; equipo: { id: string; nombre: string }[]; escribe: boolean; etiquetas: Etiqueta[]; crearEtiquetas: boolean; ahora: number; salir: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [dialogo, setDialogo] = useState<{ que: "asignar" | "etiquetar" | "posponer"; c: Conversacion } | null>(null);
  const { mutate } = useMutation({
    mutationFn: ({ c, accion, valor, cambio }: Cambio) => (cambio ? pedirWa("wa_cambiar", { p_id: c.id, p_cambio: cambio }) : pedirWa("wa_accion", { p_id: c.id, p_accion: accion, p_valor: valor ?? null })),
    // Se ve al momento; si el servidor no lo acepta, la lista se vuelve a pedir.
    onMutate: ({ c, ver }) => {
      const pon = (x: Conversacion) => (x.id === c.id ? { ...x, ...ver } : x);
      qc.setQueriesData<Conversacion[]>({ queryKey: ["wa", "chats"] }, (l) => l?.map(pon));
      qc.setQueryData<Conversacion | null>(["wa", "chat", c.id], (x) => x && pon(x));
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: (_r, _e, { c }) => { void qc.invalidateQueries({ queryKey: ["wa", "chats"] }); void qc.invalidateQueries({ queryKey: ["wa", "chat", c.id] }); },
  });
  const tomar = (c: Conversacion) => mutate({ c, accion: "tomar", ver: { atiende: "persona", asignado_a: yo, espera_persona: false, motivo: null, estado: c.estado === "cerrada" ? "abierta" : c.estado } });
  const dejarIa = (c: Conversacion) => mutate({ c, accion: "ia", ver: { atiende: "ia", asignado_a: null, espera_persona: false, motivo: null, sugerencia: null } });
  const estado = (c: Conversacion, e: Conversacion["estado"]) => mutate({ c, cambio: { estado: e }, ver: { estado: e, ...(e === "cerrada" ? { no_leidos: 0, espera_desde: null, espera_persona: false } : {}) } });

  const de = (c: Conversacion): Accion[] => {
    const ia = panel.ia && c.atiende === "ia", fija = !!yo && c.fijada_por.includes(yo), cerrada = c.estado === "cerrada";
    const l: (Accion | false)[] = [
      { id: "fijar", texto: fija ? "Desfijar" : "Fijar arriba", icono: fija ? PinOff : Pin, hacer: () => mutate({ c, cambio: { fijada: !fija }, ver: { fijada_por: fija ? c.fijada_por.filter((x) => x !== yo) : [...c.fijada_por, yo!] } }) },
      sinLeer(c, ahora) ? { id: "leida", texto: "Marcar como leída", icono: CheckCheck, hacer: () => mutate({ c, accion: "leer", ver: { no_leidos: 0, ...(pospuesta(c, ahora) ? {} : { pospuesta_hasta: null }) } }) }
        : { id: "no_leida", texto: "Marcar como no leída", icono: CircleDot, hacer: () => { mutate({ c, accion: "no_leida", ver: { no_leidos: 1 } }); salir(c.id); } },
      escribe && (etiquetas.length > 0 || crearEtiquetas) && { id: "etiquetar", texto: "Etiquetar", icono: Tag, hacer: () => setDialogo({ que: "etiquetar", c }) },
      escribe && c.asignado_a !== yo && { id: "tomar", texto: "Tomar conversación", icono: Hand, hacer: () => tomar(c) },
      escribe && panel.ia && !ia && !cerrada && { id: "ia", texto: `Devolver a ${panel.asistente ?? "la IA"} (IA)`, icono: Bot, hacer: () => dejarIa(c) },
      escribe && !ia && c.asignado_a === yo && { id: "soltar", texto: "Soltar", icono: Hand, hacer: () => mutate({ c, accion: "soltar", ver: { asignado_a: null } }) },
      escribe && equipo.length > 1 && { id: "asignar", texto: "Asignar a alguien", icono: UserPlus, hacer: () => setDialogo({ que: "asignar", c }) },
      escribe && c.estado === "abierta" && { id: "en_espera", texto: "Poner en espera", icono: Clock3, hacer: () => estado(c, "en_espera") },
      escribe && c.estado === "en_espera" && { id: "reactivar", texto: "Reactivar", icono: RotateCcw, hacer: () => estado(c, "abierta") },
      escribe && !cerrada && !c.archivada && { id: "posponer", texto: "Posponer", icono: AlarmClock, hacer: () => setDialogo({ que: "posponer", c }) },
      escribe && pospuesta(c, ahora) && { id: "volver", texto: "Quitar pospuesta", icono: AlarmClockOff, hacer: () => mutate({ c, cambio: { pospuesta_hasta: null }, ver: { pospuesta_hasta: null } }) },
      escribe && (cerrada ? { id: "reabrir", texto: "Reabrir", icono: RotateCcw, hacer: () => estado(c, "abierta") } : { id: "cerrar", texto: "Cerrar", icono: CheckCircle2, hacer: () => { estado(c, "cerrada"); salir(c.id); } }),
      escribe && (c.archivada ? { id: "archivar", texto: "Sacar de archivadas", icono: ArchiveRestore, hacer: () => mutate({ c, accion: "desarchivar", ver: { archivada: false } }) }
        : { id: "archivar", texto: "Archivar", icono: Archive, hacer: () => { mutate({ c, accion: "archivar", ver: { archivada: true, no_leidos: 0 } }); salir(c.id); } }),
    ];
    return l.filter((a): a is Accion => !!a);
  };

  const cerrar = () => setDialogo(null);
  const dialogos = !dialogo ? null : dialogo.que === "asignar" ? <Asignar c={dialogo.c} yo={yo} equipo={equipo} cerrar={cerrar} asignar={(p) => { mutate({ c: dialogo.c, accion: "asignar", valor: p, ver: { atiende: "persona", asignado_a: p, espera_persona: false } }); cerrar(); }} />
    : dialogo.que === "etiquetar" ? <Etiquetar c={dialogo.c} etiquetas={etiquetas} crear={crearEtiquetas} cerrar={cerrar} guardar={(ids) => { mutate({ c: dialogo.c, cambio: { etiquetas: ids }, ver: { etiquetas: ids } }); cerrar(); }} />
    : <Posponer ahora={ahora} cerrar={cerrar} posponer={(h) => { const pospuesta_hasta = new Date(h).toISOString(); mutate({ c: dialogo.c, cambio: { pospuesta_hasta }, ver: { pospuesta_hasta, no_leidos: 0 } }); salir(dialogo.c.id); cerrar(); }} />;
  return { de, tomar, dejarIa, leer: (c: Conversacion) => mutate({ c, accion: "leer", ver: { no_leidos: 0, ...(pospuesta(c, Date.now()) ? {} : { pospuesta_hasta: null }) } }), dialogos };
}
export type Acciones = ReturnType<typeof useAcciones>;
