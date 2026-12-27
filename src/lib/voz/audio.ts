// Las notas de voz llegan en OGG/Opus y el iPhone no las abre: ahí se descifran y se reproducen como WAV.

/** ¿El archivo es OGG/Opus? Se mira la ruta, sin la firma (?token=…). */
export function esOgg(url: string): boolean {
  const ruta = url.split(/[?#]/)[0]!.toLowerCase()
  return ruta.endsWith('.ogg') || ruta.endsWith('.opus') || ruta.endsWith('.oga')
}

/** ¿Hay que descifrarlo aquí? Solo si es OGG y el navegador dice que no lo sabe abrir. */
export function necesitaDescifrar(url: string, puedeAbrir: (tipo: string) => string): boolean {
  if (!esOgg(url)) return false
  return puedeAbrir('audio/ogg; codecs="opus"') === '' && puedeAbrir('audio/ogg') === ''
}

/** Convierte las muestras descifradas en un WAV de 16 bits que cualquier navegador reproduce. */
export function aWav(canales: Float32Array[], frecuencia: number): Blob {
  const numCanales = Math.max(1, canales.length)
  const muestras = canales[0]?.length ?? 0
  const bytesDatos = muestras * numCanales * 2
  const buffer = new ArrayBuffer(44 + bytesDatos)
  const v = new DataView(buffer)
  const texto = (pos: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(pos + i, s.charCodeAt(i)) }
  texto(0, 'RIFF'); v.setUint32(4, 36 + bytesDatos, true); texto(8, 'WAVE')
  texto(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, numCanales, true)
  v.setUint32(24, frecuencia, true); v.setUint32(28, frecuencia * numCanales * 2, true)
  v.setUint16(32, numCanales * 2, true); v.setUint16(34, 16, true)
  texto(36, 'data'); v.setUint32(40, bytesDatos, true)
  let pos = 44
  for (let i = 0; i < muestras; i++) {
    for (let c = 0; c < numCanales; c++) {
      const s = Math.max(-1, Math.min(1, canales[c]?.[i] ?? 0))
      v.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      pos += 2
    }
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

/** Descarga el OGG y lo devuelve como dirección local (blob:) de un WAV. */
export async function descifrarOgg(url: string): Promise<{ url: string; duracion: number }> {
  const respuesta = await fetch(url)
  if (!respuesta.ok) throw new Error('No se pudo descargar el audio')
  const datos = new Uint8Array(await respuesta.arrayBuffer())
  const { OggOpusDecoder } = await import('ogg-opus-decoder')
  const decodificador = new OggOpusDecoder()
  try {
    await decodificador.ready
    const r = await decodificador.decodeFile(datos)
    if (!r.samplesDecoded) throw new Error('El audio está vacío o dañado')
    return { url: URL.createObjectURL(aWav(r.channelData, r.sampleRate)), duracion: r.samplesDecoded / r.sampleRate }
  } finally {
    decodificador.free()
  }
}

/** 75 → «1:15». */
export function formatoDuracion(segundos: number): string {
  if (!Number.isFinite(segundos) || segundos < 0) return '0:00'
  const s = Math.floor(segundos)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
