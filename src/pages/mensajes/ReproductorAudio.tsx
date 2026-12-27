import { Loader2, Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { descifrarOgg, formatoDuracion, necesitaDescifrar } from '@/lib/voz/audio'

/** Reproductor de notas de voz al estilo WhatsApp: play, barra y tiempo. Abre OGG/Opus también en iPhone. */
export function ReproductorAudio({ url }: { url: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  // Quien lo usa le pone key={url}: si la firma se renueva, empieza de cero.
  const [hayQueDescifrar] = useState(() => necesitaDescifrar(url, (t) => document.createElement('audio').canPlayType(t)))
  const [descifrado, setDescifrado] = useState<string | null>(null)
  const [estado, setEstado] = useState<'listo' | 'preparando' | 'sonando' | 'error'>(hayQueDescifrar ? 'preparando' : 'listo')
  const [tiempo, setTiempo] = useState(0)
  const [duracion, setDuracion] = useState(0)
  const [intento, setIntento] = useState(0)
  const fuente = hayQueDescifrar ? descifrado : url

  // iPhone: se descifra en cuanto el audio aparece, para que el toque lo reproduzca al instante
  // (Safari solo deja sonar audio dentro del mismo toque, no segundos después).
  useEffect(() => {
    if (!hayQueDescifrar) return
    let vigente = true
    let creada: string | null = null
    descifrarOgg(url).then(
      (r) => {
        creada = r.url
        if (!vigente) return URL.revokeObjectURL(r.url)
        setDescifrado(r.url)
        setDuracion(r.duracion)
        setEstado('listo')
      },
      () => vigente && setEstado('error'),
    )
    return () => {
      vigente = false
      if (creada) URL.revokeObjectURL(creada)
    }
  }, [hayQueDescifrar, url, intento])

  function alternar() {
    const el = audio.current
    if (!el || !fuente) return
    if (estado === 'sonando') return el.pause()
    // Si el navegador no deja sonar (permiso de audio), se queda en «listo» para volver a tocar.
    void el.play().catch(() => undefined)
  }

  function reintentar() {
    if (hayQueDescifrar && !descifrado) {
      setEstado('preparando')
      setIntento((i) => i + 1)
    } else {
      setEstado('listo')
      audio.current?.load()
    }
  }

  const avance = duracion > 0 ? Math.min(100, (tiempo / duracion) * 100) : 0
  return (
    <div className="mb-1 flex w-64 max-w-full items-center gap-2" data-reproductor="audio">
      <audio
        ref={audio}
        src={fuente ?? undefined}
        preload="metadata"
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setDuracion(d) }}
        onDurationChange={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setDuracion(d) }}
        onTimeUpdate={(e) => setTiempo(e.currentTarget.currentTime)}
        onPlay={() => setEstado('sonando')}
        onPause={() => setEstado((s) => (s === 'sonando' ? 'listo' : s))}
        onEnded={() => { setEstado('listo'); setTiempo(0) }}
        onError={() => { if (fuente) setEstado('error') }}
        className="hidden"
      />
      <button
        type="button"
        onClick={alternar}
        disabled={estado === 'preparando'}
        aria-label={estado === 'sonando' ? 'Pausar audio' : 'Reproducir audio'}
        className="grid size-10 shrink-0 place-items-center rounded-full text-foreground/80 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-60"
      >
        {estado === 'preparando' ? <Loader2 size={22} aria-hidden className="animate-spin" /> : estado === 'sonando' ? <Pause size={22} aria-hidden fill="currentColor" /> : <Play size={22} aria-hidden fill="currentColor" />}
      </button>
      <div className="min-w-0 flex-1">
        {estado === 'error' ? (
          <p className="text-xs text-destructive">No se pudo reproducir. <button type="button" onClick={reintentar} className="font-semibold text-primary underline">Reintentar</button></p>
        ) : (
          <>
            <input
              type="range"
              min={0}
              max={duracion || 0}
              step={0.1}
              value={tiempo}
              disabled={!duracion}
              aria-label="Avance del audio"
              onChange={(e) => { const t = Number(e.target.value); setTiempo(t); if (audio.current) audio.current.currentTime = t }}
              style={{ background: `linear-gradient(to right, hsl(var(--primary)) ${avance}%, color-mix(in oklab, currentColor 20%, transparent) ${avance}%)` }}
              className="h-1 w-full cursor-pointer appearance-none rounded-full accent-primary"
            />
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">{formatoDuracion(estado === 'listo' && tiempo === 0 ? duracion : tiempo)}</p>
          </>
        )}
      </div>
    </div>
  )
}
