// Notas de voz: se graban con el navegador y se entregan en OGG/Opus.
import { webmAOgg } from './oggOpus'

/** WhatsApp acepta hasta 16 MB; a ~32 kbps eso son horas, pero una nota de voz larga se corta a los 15 min. */
export const MAXIMO_SEGUNDOS = 15 * 60
export const NOMBRE_NOTA = 'nota-de-voz.ogg'

export interface Grabacion {
  /** Termina y entrega el archivo listo para enviar. */
  terminar: () => Promise<File>
  /** Descarta lo grabado y suelta el micrófono. */
  cancelar: () => void
}

export function sePuedeGrabar(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && formatoDeGrabacion() !== null
}

/** Mensaje claro cuando el navegador no deja usar el micrófono. */
export function errorDeMicrofono(e: unknown): string {
  const nombre = e instanceof Error ? e.name : ''
  if (nombre === 'NotAllowedError' || nombre === 'SecurityError')
    return 'Permite el micrófono para grabar notas de voz (en el candado de la barra de direcciones).'
  if (nombre === 'NotFoundError') return 'No encontramos un micrófono en este aparato.'
  return 'No se pudo usar el micrófono. Intenta de nuevo.'
}

/** Formatos que intenta el navegador. */
const FORMATOS = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'] as const

export function formatoDeGrabacion(): string | null {
  if (typeof MediaRecorder === 'undefined') return null
  return FORMATOS.find((t) => MediaRecorder.isTypeSupported(t)) ?? null
}

/**
 * Convierte lo grabado en el archivo a enviar: OGG tal cual (Firefox), WebM → OGG sin recodificar (Chrome, Edge,
 * Android) y MP4/AAC como audio normal (Safari sin Opus): WhatsApp solo hace nota de voz con OGG/Opus.
 */
export async function archivoDeGrabacion(crudo: Blob, tipo: string): Promise<File> {
  const base = tipo.split(';')[0]!.trim()
  if (base === 'audio/ogg') return new File([crudo], NOMBRE_NOTA, { type: 'audio/ogg' })
  if (base === 'audio/webm') return new File([webmAOgg(new Uint8Array(await crudo.arrayBuffer()))], NOMBRE_NOTA, { type: 'audio/ogg' })
  return new File([crudo], 'nota-de-voz.m4a', { type: 'audio/mp4' })
}

/** Pide el micrófono y empieza a grabar. Debe llamarse dentro del toque o clic. */
export async function empezarGrabacion(): Promise<Grabacion> {
  const tipo = formatoDeGrabacion()
  if (!tipo) throw new Error('Este navegador no puede grabar audio')
  const flujo = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const soltar = () => flujo.getTracks().forEach((t) => t.stop())
  let grabador: MediaRecorder
  try {
    grabador = new MediaRecorder(flujo, { mimeType: tipo, audioBitsPerSecond: 32000 })
  } catch (e) {
    soltar()
    throw e
  }
  const partes: Blob[] = []
  grabador.ondataavailable = (e) => {
    if (e.data.size) partes.push(e.data)
  }
  const detenido = new Promise<void>((ok) => {
    grabador.onstop = () => ok()
  })
  grabador.start(250)
  const parar = async () => {
    if (grabador.state !== 'inactive') grabador.stop()
    await detenido
    soltar()
  }
  return {
    terminar: async () => {
      await parar()
      const real = grabador.mimeType || tipo
      return archivoDeGrabacion(new Blob(partes, { type: real.split(';')[0] ?? '' }), real)
    },
    cancelar: () => {
      void parar()
    },
  }
}
