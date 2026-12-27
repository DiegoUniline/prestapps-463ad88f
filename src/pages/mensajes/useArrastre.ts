import { useRef, useState, type DragEvent } from 'react'

const traeArchivos = (d: DataTransfer) => [...d.types].includes('Files')

/**
 * Zona para soltar archivos (como WhatsApp Web). Solo reacciona cuando lo arrastrado son archivos:
 * texto, enlaces o elementos de otras pantallas siguen su curso normal. El contador evita que la capa
 * parpadee al pasar sobre los hijos de la zona (cada hijo dispara su propio dragenter/dragleave).
 */
export function useArrastreArchivos(alSoltar: (archivos: File[]) => void) {
  const [arrastrando, setArrastrando] = useState(false)
  const dentro = useRef(0)

  const zona = {
    onDragEnter(e: DragEvent<HTMLElement>) {
      if (!traeArchivos(e.dataTransfer)) return
      e.preventDefault()
      dentro.current += 1
      setArrastrando(true)
    },
    onDragOver(e: DragEvent<HTMLElement>) {
      if (!traeArchivos(e.dataTransfer)) return
      // Sin esto el navegador abriría el archivo en la pestaña al soltarlo.
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!traeArchivos(e.dataTransfer)) return
      dentro.current = Math.max(0, dentro.current - 1)
      if (dentro.current === 0) setArrastrando(false)
    },
    onDrop(e: DragEvent<HTMLElement>) {
      if (!traeArchivos(e.dataTransfer)) return
      e.preventDefault()
      dentro.current = 0
      setArrastrando(false)
      alSoltar(Array.from(e.dataTransfer.files))
    },
  }

  return { arrastrando, zona }
}
