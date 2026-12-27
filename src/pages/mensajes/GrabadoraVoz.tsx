import { ChevronLeft, Loader2, Mic, Send, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { formatoDuracion } from '@/lib/voz/audio'
import { empezarGrabacion, errorDeMicrofono, MAXIMO_SEGUNDOS, type Grabacion } from '@/lib/voz/grabadora'

/** Mantener presionado más que esto y soltar = enviar; un toque corto deja la grabación abierta con botones. */
const TOQUE_CORTO_MS = 400
/** Deslizar a la izquierda esta distancia mientras se mantiene presionado = cancelar. */
const DISTANCIA_CANCELAR = 90

type Estado = { fase: 'nada' } | { fase: 'iniciando' } | { fase: 'grabando'; sostenido: boolean } | { fase: 'enviando' }

/**
 * Notas de voz como WhatsApp. Mantener presionado el micrófono graba y al soltar envía;
 * deslizar a la izquierda cancela; un toque corto deja grabando con botones de borrar y enviar.
 */
export function GrabadoraVoz({ alGrabar, deshabilitado, alError }: { alGrabar: (archivo: File) => Promise<unknown>; deshabilitado: boolean; alError: (mensaje: string) => void }) {
  const [estado, setEstado] = useState<Estado>({ fase: 'nada' })
  const [segundos, setSegundos] = useState(0)
  const [arrastre, setArrastre] = useState(0)
  const grabacion = useRef<Grabacion | null>(null)
  const inicio = useRef<{ x: number; t: number } | null>(null)
  const soltoAntes = useRef(false)

  const grabando = estado.fase === 'grabando'
  useEffect(() => {
    if (!grabando) return
    const desde = Date.now()
    const reloj = setInterval(() => setSegundos(Math.floor((Date.now() - desde) / 1000)), 250)
    return () => clearInterval(reloj)
  }, [grabando])

  useEffect(() => () => grabacion.current?.cancelar(), [])

  async function enviar() {
    const g = grabacion.current
    if (!g) return
    grabacion.current = null
    setEstado({ fase: 'enviando' })
    try {
      const archivo = await g.terminar()
      await alGrabar(archivo)
    } catch {
      alError('No se pudo terminar la nota de voz. Intenta de nuevo.')
    }
    setEstado({ fase: 'nada' })
    setSegundos(0)
  }

  function cancelar() {
    grabacion.current?.cancelar()
    grabacion.current = null
    setEstado({ fase: 'nada' })
    setSegundos(0)
    setArrastre(0)
  }

  // Se corta solo al llegar al máximo, como WhatsApp.
  useEffect(() => {
    if (grabando && segundos >= MAXIMO_SEGUNDOS) void enviar()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- enviar usa refs; solo importa el tiempo
  }, [grabando, segundos])

  async function alPresionar(e: PointerEvent<HTMLButtonElement>) {
    if (estado.fase !== 'nada' || deshabilitado) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    inicio.current = { x: e.clientX, t: Date.now() }
    soltoAntes.current = false
    setEstado({ fase: 'iniciando' })
    try {
      grabacion.current = await empezarGrabacion()
    } catch (error) {
      setEstado({ fase: 'nada' })
      alError(errorDeMicrofono(error))
      return
    }
    setSegundos(0)
    // Si ya soltó mientras se pedía el micrófono, fue un toque: queda grabando con botones.
    setEstado({ fase: 'grabando', sostenido: !soltoAntes.current })
  }

  function alMover(e: PointerEvent<HTMLButtonElement>) {
    if (!inicio.current || estado.fase !== 'grabando' || !estado.sostenido) return
    const dx = Math.min(0, e.clientX - inicio.current.x)
    setArrastre(dx)
    if (-dx >= DISTANCIA_CANCELAR) {
      inicio.current = null
      cancelar()
    }
  }

  function alSoltar() {
    const i = inicio.current
    inicio.current = null
    setArrastre(0)
    if (!i) return
    if (estado.fase === 'iniciando') {
      soltoAntes.current = true
      return
    }
    if (estado.fase !== 'grabando' || !estado.sostenido) return
    if (Date.now() - i.t < TOQUE_CORTO_MS) setEstado({ fase: 'grabando', sostenido: false })
    else void enviar()
  }

  const boton = (
    <button
      type="button"
      onPointerDown={(e) => void alPresionar(e)}
      onPointerMove={alMover}
      onPointerUp={alSoltar}
      onPointerCancel={alSoltar}
      onContextMenu={(e) => e.preventDefault()}
      disabled={deshabilitado || estado.fase === 'enviando'}
      aria-label={grabando ? 'Grabando nota de voz' : 'Grabar nota de voz'}
      title="Mantén presionado para grabar"
      className={`grid size-11 shrink-0 touch-none place-items-center rounded-[9px] transition-transform md:size-9 select-none disabled:opacity-40 ${
        grabando && estado.sostenido ? 'scale-125 bg-destructive text-white' : 'bg-primary text-primary-foreground'
      }`}
    >
      {estado.fase === 'iniciando' || estado.fase === 'enviando' ? <Loader2 size={18} aria-hidden className="animate-spin" /> : <Mic size={20} aria-hidden />}
    </button>
  )

  const abierto = estado.fase === 'grabando' || estado.fase === 'enviando'
  const conBotones = estado.fase === 'grabando' && !estado.sostenido
  // El micrófono no cambia de lugar al empezar a grabar (si se recreara, se perdería el dedo que lo mantiene).
  // La barra de grabación tapa la caja de texto; el botón sigue siendo el último de la fila.
  return (
    <>
      {abierto ? (
        <div className="absolute inset-y-0 right-14 left-0 z-10 flex items-center gap-2 rounded-[9px] bg-card px-2" role="status" aria-live="polite">
          {conBotones ? (
            <button type="button" onClick={cancelar} aria-label="Borrar nota de voz" className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive">
              <Trash2 size={20} aria-hidden />
            </button>
          ) : null}
          <span aria-hidden className="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive" />
          <span className="text-base text-foreground tabular-nums">{formatoDuracion(segundos)}</span>
          <span className="sr-only">{estado.fase === 'enviando' ? 'Enviando nota de voz' : 'Grabando nota de voz'}</span>
          {estado.fase === 'grabando' && estado.sostenido ? (
            <span
              className="flex flex-1 items-center justify-end gap-1 text-xs text-muted-foreground"
              style={{ transform: `translateX(${arrastre}px)`, opacity: 1 - Math.min(0.8, -arrastre / DISTANCIA_CANCELAR) }}
            >
              <ChevronLeft size={16} aria-hidden /> Desliza para cancelar
            </span>
          ) : null}
        </div>
      ) : null}
      {conBotones ? (
        <button type="button" onClick={() => void enviar()} aria-label="Enviar nota de voz" className="grid size-11 shrink-0 place-items-center rounded-[9px] bg-primary text-primary-foreground md:size-9">
          <Send size={18} aria-hidden />
        </button>
      ) : (
        boton
      )}
    </>
  )
}
