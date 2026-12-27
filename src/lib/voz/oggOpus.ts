// Chrome, Edge y Android graban WebM/Opus y WhatsApp solo recibe notas de voz en OGG/Opus.
// Se cambia de «caja» sin volver a codificar: se leen los paquetes Opus del WebM y se escriben en páginas Ogg (RFC 7845).

const ID = { SEGMENTO: 0x18538067, CLUSTER: 0x1f43b675, PISTAS: 0x1654ae6b, PISTA: 0xae, GRUPO: 0xa0, BLOQUE_SIMPLE: 0xa3, BLOQUE: 0xa1, NUM_PISTA: 0xd7, CODEC: 0x86, PRIVADO: 0x63a2 }
const MAESTROS = new Set([ID.SEGMENTO, ID.CLUSTER, ID.PISTAS, ID.PISTA, ID.GRUPO])

const byte = (b: Uint8Array, i: number): number => {
  const x = b[i]
  if (x === undefined) throw new Error('WebM cortado')
  return x
}

/** Entero de tamaño variable de EBML. `id` conserva el bit marcador (así se escriben los ID). */
function vint(b: Uint8Array, i: number, id: boolean): { v: number; n: number; desconocido: boolean } {
  const p = byte(b, i)
  let n = 1
  let m = 0x80
  while (n <= 8 && !(p & m)) {
    n++
    m >>= 1
  }
  if (n > 8) throw new Error('WebM inválido')
  let v = id ? p : p & (m - 1)
  let todos = (p & (m - 1)) === m - 1
  for (let k = 1; k < n; k++) {
    const x = byte(b, i + k)
    v = v * 256 + x
    if (x !== 0xff) todos = false
  }
  return { v, n, desconocido: !id && todos }
}

/** Paquetes Opus del WebM y la cabecera OpusHead (si viene). */
export function leerWebmOpus(b: Uint8Array): { cabecera: Uint8Array | null; paquetes: Uint8Array[] } {
  if (vint(b, 0, true).v !== 0x1a45dfa3) throw new Error('No es un archivo WebM')
  const paquetes: Uint8Array[] = []
  let cabecera: Uint8Array | null = null
  let pista: number | null = null
  let numActual: number | null = null
  let codecActual = ''
  let i = 0
  while (i < b.length) {
    const id = vint(b, i, true)
    const t = vint(b, i + id.n, false)
    const ini = i + id.n + t.n
    if (ini > b.length) break
    const fin = t.desconocido ? b.length : Math.min(b.length, ini + t.v)
    if (MAESTROS.has(id.v)) {
      if (id.v === ID.PISTA) {
        numActual = null
        codecActual = ''
      }
      i = ini // se entra al contenido (sirve también con tamaño desconocido, como graba MediaRecorder)
      continue
    }
    const datos = b.subarray(ini, fin)
    if (id.v === ID.NUM_PISTA) numActual = datos.reduce((a, x) => a * 256 + x, 0)
    else if (id.v === ID.CODEC) codecActual = new TextDecoder().decode(datos)
    else if (id.v === ID.PRIVADO && codecActual === 'A_OPUS') cabecera = datos.slice()
    if (codecActual === 'A_OPUS' && numActual != null && pista == null) pista = numActual
    if ((id.v === ID.BLOQUE_SIMPLE || id.v === ID.BLOQUE) && datos.length > 4) {
      const num = vint(datos, 0, false)
      const banderas = byte(datos, num.n + 2)
      if (pista == null || num.v === pista) {
        if (banderas & 0x06) throw new Error('WebM con paquetes agrupados (no soportado)')
        paquetes.push(datos.slice(num.n + 3))
      }
    }
    i = fin
  }
  if (!paquetes.length) throw new Error('La grabación no trae audio Opus')
  return { cabecera, paquetes }
}

/** Muestras (a 48 kHz) de un paquete Opus según su byte TOC (RFC 6716 §3.1). */
export function muestras(p: Uint8Array): number {
  const toc = p[0]
  if (toc === undefined) return 0
  const conf = toc >> 3
  const ms = conf < 12 ? [10, 20, 40, 60][conf & 3]! : conf < 16 ? [10, 20][conf & 1]! : [2.5, 5, 10, 20][conf & 3]!
  const c = toc & 3
  const tramas = c === 0 ? 1 : c < 3 ? 2 : (p[1] ?? 0) & 0x3f
  return tramas * ms * 48
}

const TABLA = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1
    t[i] = r >>> 0
  }
  return t
})()

/** CRC de página Ogg (polinomio 0x04c11db7, sin reflejar). */
export function crcOgg(b: Uint8Array): number {
  let c = 0
  for (const x of b) c = ((c << 8) ^ TABLA[((c >>> 24) ^ x) & 0xff]!) >>> 0
  return c
}

function pagina(paquetes: Uint8Array[], granulo: number, serie: number, sec: number, tipo: number): Uint8Array {
  const lacing: number[] = []
  for (const p of paquetes) {
    let n = p.length
    while (n >= 255) {
      lacing.push(255)
      n -= 255
    }
    lacing.push(n)
  }
  const datos = paquetes.reduce((a, p) => a + p.length, 0)
  const b = new Uint8Array(27 + lacing.length + datos)
  const v = new DataView(b.buffer)
  b.set([0x4f, 0x67, 0x67, 0x53])
  b[5] = tipo
  v.setUint32(6, granulo % 0x100000000, true)
  v.setUint32(10, Math.floor(granulo / 0x100000000), true)
  v.setUint32(14, serie, true)
  v.setUint32(18, sec, true)
  b[26] = lacing.length
  b.set(lacing, 27)
  let o = 27 + lacing.length
  for (const p of paquetes) {
    b.set(p, o)
    o += p.length
  }
  v.setUint32(22, crcOgg(b), true)
  return b
}

const ascii = (s: string) => new TextEncoder().encode(s)

function cabeceraPorDefecto(): Uint8Array {
  const b = new Uint8Array(19)
  const v = new DataView(b.buffer)
  b.set(ascii('OpusHead'))
  b[8] = 1
  b[9] = 1
  v.setUint16(10, 312, true)
  v.setUint32(12, 48000, true)
  return b
}

/** WebM/Opus → OGG/Opus. */
export function webmAOgg(webm: Uint8Array): Uint8Array<ArrayBuffer> {
  const { cabecera, paquetes } = leerWebmOpus(webm)
  const head = cabecera && new TextDecoder().decode(cabecera.subarray(0, 8)) === 'OpusHead' ? cabecera : cabeceraPorDefecto()
  const vendedor = ascii('finamec')
  const tags = new Uint8Array(8 + 4 + vendedor.length + 4)
  const vt = new DataView(tags.buffer)
  tags.set(ascii('OpusTags'))
  vt.setUint32(8, vendedor.length, true)
  tags.set(vendedor, 12)
  const serie = (Math.random() * 0xffffffff) >>> 0
  const paginas = [pagina([head], 0, serie, 0, 0x02), pagina([tags], 0, serie, 1, 0)]
  let granulo = 0
  let grupo: Uint8Array[] = []
  let segs = 0
  let bytes = 0
  const vaciar = (ultima: boolean) => {
    paginas.push(pagina(grupo, granulo, serie, paginas.length, ultima ? 0x04 : 0))
    grupo = []
    segs = 0
    bytes = 0
  }
  paquetes.forEach((p, k) => {
    const s = Math.floor(p.length / 255) + 1
    if (grupo.length && (segs + s > 255 || bytes + p.length > 8000)) vaciar(false)
    grupo.push(p)
    segs += s
    bytes += p.length
    granulo += muestras(p)
    if (k === paquetes.length - 1) vaciar(true)
  })
  const out = new Uint8Array(paginas.reduce((a, p) => a + p.length, 0))
  let o = 0
  for (const p of paginas) {
    out.set(p, o)
    o += p.length
  }
  return out
}
