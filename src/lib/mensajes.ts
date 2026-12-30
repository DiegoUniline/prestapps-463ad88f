import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { fechaNegocio, hoyNegocio, sumarDias } from "@/lib/fechaNegocio";
import { rpc } from "@/lib/supabaseQuery";
import { $$, fmtDate } from "@/lib/utils";

/** Las tablas wa_* todavía no están en los tipos generados. */
export const waDb = supabase as unknown as SupabaseClient;

export interface Numero { id: string; proveedor?: "oficial" | "qr"; nombre: string | null; numero: string | null; estado: string; cobrador_id: string | null; principal: boolean; contacto: string | null }
export interface Panel { ia: boolean; asistente: string | null; numeros: Numero[] }
export interface Conversacion {
  id: string; numero_id: string; telefono: string; nombre: string; tipo: "cliente" | "equipo" | "desconocido"; cliente_id: string | null; atiende: "ia" | "persona"; asignado_a: string | null;
  espera_persona: boolean; motivo: string | null; sugerencia: string | null; no_leidos: number; archivada: boolean; vista_previa: string; ultima_direccion: string | null;
  ultimo_mensaje_at: string; ultimo_entrante_at: string | null;
  estado: EstadoChat; pospuesta_hasta: string | null; etiquetas: string[]; fijada_por: string[]; espera_desde: string | null;
  /** Mensaje donde apareció lo que se buscó. */
  encontrado?: string;
}
export type EstadoChat = "abierta" | "en_espera" | "cerrada";
export type EstadoMensaje = "recibido" | "pendiente" | "enviado" | "entregado" | "leido" | "fallido";
export interface Mensaje {
  id: string; orden?: number; direccion: "entrante" | "saliente" | "nota"; tipo: string; texto: string; archivo: { id?: string; ruta?: string; mime?: string; nombre?: string; url?: string } | null;
  estado: EstadoMensaje; error: string | null; origen: "cliente" | "persona" | "ia" | "sistema" | "celular"; enviado_por: string | null; created_at: string;
  responde_a: string | null; reaccion_cliente: string | null; reaccion_negocio: string | null; eliminado_at: string | null; eliminado_por: string | null;
}
export interface Etiqueta { id: string; nombre: string; color: string }
export interface Programado { id: string; texto: string; enviar_el: string; estado: "pendiente" | "enviando" | "fallido"; error: string | null; creado_por: string | null; archivo: { nombre?: string } | null }
export interface Credito {
  id: string; folio: string | null; cliente: string; monto: number; frecuencia: string; cuotas: number; pagadas: number; saldo: number; vencido: number; cuotas_vencidas: number; recargos: number; dias_atraso: number;
  proxima: { cuota: number; fecha: string; monto: number } | null; promesa: { fecha: string; monto: number } | null; pagos: { fecha: string; monto: number; metodo: string | null }[];
}
export interface Ficha { clientes: { id: string; nombre: string; clave: string | null; direccion: string | null }[]; creditos: Credito[] }
export interface Respuesta { id: string; atajo: string; texto: string }

export const COLUMNAS_CHAT = "id, numero_id, telefono, nombre, tipo, cliente_id, atiende, asignado_a, espera_persona, motivo, sugerencia, no_leidos, archivada, vista_previa, ultima_direccion, ultimo_mensaje_at, ultimo_entrante_at, estado, pospuesta_hasta, etiquetas, fijada_por, espera_desde";
export const COLUMNAS_MENSAJE = "id, orden, direccion, tipo, texto, archivo, estado, error, origen, enviado_por, created_at, responde_a, reaccion_cliente, reaccion_negocio, eliminado_at, eliminado_por";

export async function pedirWa<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type Vista = "todas" | "mias" | "sin_asignar" | "ia" | "pospuestas";
export const pospuesta = (c: Pick<Conversacion, "pospuesta_hasta">, ahora: number) => !!c.pospuesta_hasta && Date.parse(c.pospuesta_hasta) > ahora;
/** Se cumplió la hora y nadie la ha abierto: vuelve a la lista como si acabara de llegar. */
const volvio = (c: Pick<Conversacion, "pospuesta_hasta">, ahora: number) => !!c.pospuesta_hasta && Date.parse(c.pospuesta_hasta) <= ahora;
export const sinLeer = (c: Pick<Conversacion, "pospuesta_hasta" | "no_leidos">, ahora: number) => c.no_leidos > 0 || volvio(c, ahora);
export const ultimoMomento = (c: Pick<Conversacion, "pospuesta_hasta" | "ultimo_mensaje_at">, ahora: number) =>
  volvio(c, ahora) && c.pospuesta_hasta! > c.ultimo_mensaje_at ? c.pospuesta_hasta! : c.ultimo_mensaje_at;

export function enVista(c: Conversacion, v: Vista, yo: string | null, conIa: boolean, ahora: number): boolean {
  if (v === "pospuestas") return pospuesta(c, ahora);
  if (pospuesta(c, ahora)) return false;
  const ia = conIa && c.atiende === "ia";
  return v === "mias" ? !!yo && c.asignado_a === yo : v === "sin_asignar" ? !ia && !c.asignado_a : v === "ia" ? ia : true;
}

/** «Espera 2 h»: el cliente escribió y nadie le ha contestado. */
export function textoEspera(c: Conversacion, conIa: boolean, ahora: number): string | null {
  if (!c.espera_desde || c.estado === "cerrada" || c.archivada || (conIa && c.atiende === "ia") || pospuesta(c, ahora)) return null;
  const m = Math.floor((ahora - Date.parse(c.espera_desde)) / 60_000);
  return m < 15 ? null : m < 60 ? `Espera ${m} min` : m < 1440 ? `Espera ${Math.floor(m / 60)} h` : `Espera ${Math.floor(m / 1440)} d`;
}

const VENTANA_MS = (24 * 60 - 10) * 60_000;
/** WhatsApp solo deja escribir libre las 24 horas siguientes a su último mensaje. */
export const cierraVentana = (c: Pick<Conversacion, "ultimo_entrante_at">) => (c.ultimo_entrante_at ? Date.parse(c.ultimo_entrante_at) + VENTANA_MS : 0);
export const ventanaAbierta = (c: Pick<Conversacion, "ultimo_entrante_at">, ahora = Date.now(), qr = false) => qr || !!c.ultimo_entrante_at && ahora - Date.parse(c.ultimo_entrante_at) < VENTANA_MS;

const ZONA = "America/Mexico_City";
export const horaMsj = (f: string) => new Date(f).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ZONA });
export function diaMsj(f: string, hoy = hoyNegocio()): string {
  const d = fechaNegocio(f);
  return d === hoy ? "Hoy" : d === sumarDias(hoy, -1) ? "Ayer" : fmtDate(d);
}
export const cuandoLista = (f: string, hoy = hoyNegocio()) => (fechaNegocio(f) === hoy ? horaMsj(f) : diaMsj(f, hoy));

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const diaSemana = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
/** Hora de México (sin horario de verano) a partir de un campo de fecha y hora. */
export const deCampo = (v: string) => new Date(`${v}:00-06:00`);
export const aCampo = (ms: number) => { const f = new Date(ms).toISOString(); return `${fechaNegocio(f)}T${horaMsj(f)}`; };

export function cuandoSera(f: string, ahora: number): string {
  const d = fechaNegocio(f), hoy = fechaNegocio(new Date(ahora).toISOString());
  const dias = Math.round((Date.parse(d) - Date.parse(hoy)) / 86_400_000);
  return `${dias <= 0 ? "hoy" : dias === 1 ? "mañana" : dias < 7 ? `el ${DIAS[diaSemana(d)]}` : `el ${fmtDate(d)}`} ${horaMsj(f)}`;
}
/** Opciones de «Posponer»; el lunes siempre es el que viene. */
export function opcionesPosponer(ahora: number) {
  const hoy = fechaNegocio(new Date(ahora).toISOString());
  return [
    { nombre: "En 3 horas", hasta: ahora + 3 * 3_600_000 },
    { nombre: "Mañana 9:00", hasta: deCampo(`${sumarDias(hoy, 1)}T09:00`).getTime() },
    { nombre: "El lunes 9:00", hasta: deCampo(`${sumarDias(hoy, 8 - (diaSemana(hoy) || 7))}T09:00`).getTime() },
  ];
}

/** Trozo de un mensaje alrededor de lo que se buscó. */
export function fragmento(texto: string, busca: string): string {
  const t = texto.replace(/\s+/g, " "), i = t.toLowerCase().indexOf(busca.toLowerCase());
  return i > 24 ? `…${t.slice(i - 16)}` : t;
}
const TIPO: Record<string, string> = { imagen: "Foto", audio: "Nota de voz", video: "Video", documento: "Documento", sticker: "Sticker", ubicacion: "Ubicación", contacto: "Contacto" };
export const resumen = (m: Pick<Mensaje, "tipo" | "texto" | "eliminado_at">) => (m.eliminado_at ? "Mensaje eliminado" : m.texto || TIPO[m.tipo] || "Mensaje");

/** Texto para el cliente con los datos de sus créditos. */
export function textoCredito(creditos: Credito[], cual: "hoy" | "proximo" | "saldo"): string {
  const varios = creditos.length > 1;
  return creditos.map((p) => {
    const de = varios && p.folio ? ` de tu crédito ${p.folio}` : "";
    if (cual === "saldo") return `El saldo total${de} es de *${$$(p.saldo)}*. Llevas ${p.pagadas} de ${p.cuotas} pagos.`;
    if (cual === "hoy" && p.vencido > 0) return `Hoy debes *${$$(p.vencido)}*${de}${p.recargos > 0 ? `, con ${$$(p.recargos)} de recargos` : ""}.`;
    const al = cual === "hoy" ? `Vas al corriente${varios && p.folio ? ` con tu crédito ${p.folio}` : ""}. ` : "";
    return p.proxima ? `${al}Tu próximo pago${cual === "hoy" ? "" : de} es de *${$$(p.proxima.monto)}* el ${fmtDate(p.proxima.fecha)}.` : `${al}No tienes pagos pendientes${cual === "hoy" ? "" : de}.`;
  }).join("\n");
}

export const telefonoBonito = (t: string) => { const m = /^(\d{2})(\d{2})(\d{4})(\d{4})$/.exec(t); return m ? `+${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${t}`; };

/** Dos mensajes seguidos de la misma persona, con menos de 5 minutos, se pintan pegados. */
export function pegado(a: Mensaje | undefined, b: Mensaje | undefined): boolean {
  return !!a && !!b && a.direccion !== "nota" && a.direccion === b.direccion && a.origen === b.origen && a.enviado_por === b.enviado_por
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
