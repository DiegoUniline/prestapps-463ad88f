import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { fechaNegocio, hoyNegocio, sumarDias } from "@/lib/fechaNegocio";
import { rpc } from "@/lib/supabaseQuery";
import { fmtDate } from "@/lib/utils";

/** Las tablas wa_* todavía no están en los tipos generados. */
export const waDb = supabase as unknown as SupabaseClient;

export interface Numero { id: string; nombre: string | null; numero: string | null; estado: string; cobrador_id: string | null; principal: boolean; contacto: string | null }
export interface Panel { ia: boolean; asistente: string | null; numeros: Numero[] }
export interface Conversacion {
  id: string; numero_id: string; telefono: string; nombre: string; tipo: "cliente" | "equipo" | "desconocido"; cliente_id: string | null; atiende: "ia" | "persona"; asignado_a: string | null;
  espera_persona: boolean; motivo: string | null; sugerencia: string | null; no_leidos: number; archivada: boolean; vista_previa: string; ultima_direccion: string | null;
  ultimo_mensaje_at: string; ultimo_entrante_at: string | null;
}
export type EstadoMensaje = "recibido" | "pendiente" | "enviado" | "entregado" | "leido" | "fallido";
export interface Mensaje {
  id: string; orden?: number; direccion: "entrante" | "saliente" | "nota"; tipo: string; texto: string; archivo: { id?: string; ruta?: string; mime?: string; nombre?: string; url?: string } | null;
  estado: EstadoMensaje; error: string | null; origen: "cliente" | "persona" | "ia" | "sistema" | "celular"; enviado_por: string | null; created_at: string;
}
export interface Credito {
  id: string; folio: string | null; cliente: string; monto: number; frecuencia: string; cuotas: number; pagadas: number; saldo: number; vencido: number; cuotas_vencidas: number; recargos: number; dias_atraso: number;
  proxima: { cuota: number; fecha: string; monto: number } | null; promesa: { fecha: string; monto: number } | null; pagos: { fecha: string; monto: number; metodo: string | null }[];
}
export interface Ficha { clientes: { id: string; nombre: string; clave: string | null; direccion: string | null }[]; creditos: Credito[] }
export interface Respuesta { id: string; atajo: string; texto: string }

export const COLUMNAS_CHAT = "id, numero_id, telefono, nombre, tipo, cliente_id, atiende, asignado_a, espera_persona, motivo, sugerencia, no_leidos, archivada, vista_previa, ultima_direccion, ultimo_mensaje_at, ultimo_entrante_at";
export const COLUMNAS_MENSAJE = "id, orden, direccion, tipo, texto, archivo, estado, error, origen, enviado_por, created_at";

export async function pedirWa<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type FiltroChat = "todas" | "sin_leer" | "esperan" | "mias" | "ia" | "archivadas";
export function pasaChat(c: Conversacion, f: FiltroChat, yo: string | null, conIa: boolean): boolean {
  switch (f) {
    case "sin_leer": return c.no_leidos > 0;
    case "esperan": return c.espera_persona;
    case "mias": return c.asignado_a === yo;
    case "ia": return conIa && c.atiende === "ia";
    default: return true;
  }
}

const VENTANA_MS = (24 * 60 - 10) * 60_000;
/** WhatsApp solo deja escribir libre las 24 horas siguientes a su último mensaje. */
export const ventanaAbierta = (c: Pick<Conversacion, "ultimo_entrante_at">, ahora = Date.now()) => !!c.ultimo_entrante_at && ahora - Date.parse(c.ultimo_entrante_at) < VENTANA_MS;

const ZONA = "America/Mexico_City";
export const horaMsj = (f: string) => new Date(f).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ZONA });
export function diaMsj(f: string, hoy = hoyNegocio()): string {
  const d = fechaNegocio(f);
  return d === hoy ? "Hoy" : d === sumarDias(hoy, -1) ? "Ayer" : fmtDate(d);
}
export const cuandoLista = (f: string, hoy = hoyNegocio()) => (fechaNegocio(f) === hoy ? horaMsj(f) : diaMsj(f, hoy));

export const telefonoBonito = (t: string) => { const m = /^(\d{2})(\d{2})(\d{4})(\d{4})$/.exec(t); return m ? `+${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${t}`; };

/** Dos mensajes seguidos de la misma persona, con menos de 5 minutos, se pintan pegados. */
export function pegado(a: Mensaje | undefined, b: Mensaje | undefined): boolean {
  return !!a && !!b && a.direccion === b.direccion && a.origen === b.origen && a.enviado_por === b.enviado_por
    && fechaNegocio(a.created_at) === fechaNegocio(b.created_at) && Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) < 5 * 60_000;
}

export type Trozo = { t: "texto" | "negrita" | "cursiva" | "enlace"; v: string };
/** *negrita*, _cursiva_ y enlaces, como los pinta WhatsApp. */
export function trozos(texto: string): Trozo[] {
  const r: Trozo[] = [];
  let i = 0;
  for (const m of texto.matchAll(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])|(?<![\p{L}\p{N}])\*(\S(?:[^*\n]*\S)?)\*(?![\p{L}\p{N}])|(?<![\p{L}\p{N}_])_(\S(?:[^_\n]*\S)?)_(?![\p{L}\p{N}_])/gu)) {
    if (m.index > i) r.push({ t: "texto", v: texto.slice(i, m.index) });
    r.push(m[1] ? { t: "enlace", v: m[1] } : m[2] ? { t: "negrita", v: m[2] } : { t: "cursiva", v: m[3] });
    i = m.index + m[0].length;
  }
  if (i < texto.length) r.push({ t: "texto", v: texto.slice(i) });
  return r;
}

/** «/cu» al inicio busca entre las respuestas rápidas. null = no está buscando. */
export function buscaAtajo(texto: string, lista: Respuesta[]): Respuesta[] | null {
  const m = /^\/([a-z0-9_-]*)$/i.exec(texto);
  return m ? lista.filter((r) => r.atajo.startsWith(m[1].toLowerCase())) : null;
}
