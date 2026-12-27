import { useRef, useState, type PointerEvent as EventoPuntero } from 'react'

/** Cuánto hay que mantener presionado para abrir el menú (como WhatsApp). */
const ESPERA_MENU_MS = 450
/** Cuánto hay que deslizar a la derecha para responder. */
const DISTANCIA_RESPONDER = 56
const TOPE = 72
const TOLERANCIA = 10

/**
 * Gestos táctiles de un mensaje: mantener presionado abre el menú y deslizar a la derecha responde.
 * Solo con el dedo; con mouse se usa el botón que aparece al pasar el cursor.
 */
export function useGestosMensaje({ alMenu, alResponder, puedeDeslizar }: { alMenu: () => void; alResponder: () => void; puedeDeslizar: boolean }) {
  const inicio = useRef<{ x: number; y: number; id: number } | null>(null)
  const reloj = useRef<ReturnType<typeof setTimeout> | null>(null)
  const modo = useRef<'nada' | 'deslizando' | 'vertical' | 'menu'>('nada')
  const [desplazamiento, setDesplazamiento] = useState(0)

  const cancelarReloj = () => {
    if (reloj.current) clearTimeout(reloj.current)
    reloj.current = null
  }

  const terminar = () => {
    cancelarReloj()
    if (modo.current === 'deslizando' && desplazamiento >= DISTANCIA_RESPONDER) alResponder()
    inicio.current = null
    modo.current = 'nada'
    setDesplazamiento(0)
  }

  return {
    desplazamiento,
    listoParaResponder: desplazamiento >= DISTANCIA_RESPONDER,
    manejadores: {
      onPointerDown: (e: EventoPuntero<HTMLElement>) => {
        if (e.pointerType === 'mouse') return
        inicio.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
        modo.current = 'nada'
        cancelarReloj()
        reloj.current = setTimeout(() => {
          modo.current = 'menu'
          navigator.vibrate?.(10)
          alMenu()
        }, ESPERA_MENU_MS)
      },
      onPointerMove: (e: EventoPuntero<HTMLElement>) => {
        const i = inicio.current
        if (!i || i.id !== e.pointerId || modo.current === 'menu' || modo.current === 'vertical') return
        const dx = e.clientX - i.x
        const dy = e.clientY - i.y
        if (modo.current === 'nada') {
          if (Math.abs(dx) < TOLERANCIA && Math.abs(dy) < TOLERANCIA) return
          cancelarReloj()
          modo.current = puedeDeslizar && dx > 0 && Math.abs(dx) > Math.abs(dy) ? 'deslizando' : 'vertical'
        }
        if (modo.current === 'deslizando') setDesplazamiento(Math.max(0, Math.min(TOPE, dx)))
      },
      onPointerUp: terminar,
      onPointerCancel: terminar,
      onContextMenu: (e: { preventDefault: () => void }) => {
        // En el teléfono, el menú del sistema (copiar/seleccionar) taparía el nuestro.
        if (inicio.current) e.preventDefault()
      },
    },
  }
}
