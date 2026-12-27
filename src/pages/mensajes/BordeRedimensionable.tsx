import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

const CLAVE = 'finamec.ancho-contacto'
const ANCHO_PANEL = { minimo: 300, inicial: 340, maximo: 760, paso: 40 } as const

const limitar = (n: number) => Math.min(ANCHO_PANEL.maximo, Math.max(ANCHO_PANEL.minimo, Math.round(n)))

function leerGuardado(): number {
  const guardado = Number(globalThis.localStorage?.getItem(CLAVE))
  return Number.isFinite(guardado) && guardado > 0 ? limitar(guardado) : ANCHO_PANEL.inicial
}

/** Ancho del panel del contacto: se arrastra su borde y se recuerda en este equipo. */
export function useAnchoPanel() {
  const [ancho, setAncho] = useState(leerGuardado)
  useEffect(() => {
    globalThis.localStorage?.setItem(CLAVE, String(ancho))
  }, [ancho])
  return [ancho, (n: number) => setAncho(limitar(n))] as const
}

/** Borde izquierdo del panel: arrastrar con el ratón, flechas con el teclado, doble clic regresa al ancho inicial. */
export function BordeRedimensionable({ ancho, alCambiar }: { ancho: number; alCambiar: (n: number) => void }) {
  const inicio = useRef<{ x: number; ancho: number } | null>(null)

  function alPresionar(e: PointerEvent<HTMLDivElement>) {
    inicio.current = { x: e.clientX, ancho }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function alMover(e: PointerEvent<HTMLDivElement>) {
    // El borde está a la izquierda: mover a la izquierda ensancha.
    if (inicio.current) alCambiar(inicio.current.ancho + inicio.current.x - e.clientX)
  }
  function alSoltar() {
    inicio.current = null
  }
  function alTeclear(e: KeyboardEvent<HTMLDivElement>) {
    const cambios: Record<string, number> = {
      ArrowLeft: ancho + ANCHO_PANEL.paso,
      ArrowRight: ancho - ANCHO_PANEL.paso,
      Home: ANCHO_PANEL.maximo,
      End: ANCHO_PANEL.minimo,
    }
    const nuevo = cambios[e.key]
    if (nuevo === undefined) return
    e.preventDefault()
    alCambiar(nuevo)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Ancho del panel del contacto"
      aria-valuemin={ANCHO_PANEL.minimo}
      aria-valuemax={ANCHO_PANEL.maximo}
      aria-valuenow={ancho}
      tabIndex={0}
      title="Arrastra para cambiar el ancho (doble clic: ancho normal)"
      onPointerDown={alPresionar}
      onPointerMove={alMover}
      onPointerUp={alSoltar}
      onPointerCancel={alSoltar}
      onDoubleClick={() => alCambiar(ANCHO_PANEL.inicial)}
      onKeyDown={alTeclear}
      className="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none"
    >
      <span aria-hidden className="mx-auto block h-full w-0.5 bg-transparent transition-colors group-hover:bg-primary group-focus-visible:bg-primary" />
    </div>
  )
}
