import { useCallback, useEffect, useState } from "react";

export interface Ubicacion { lat: number; lng: number; precision: number }

/** Lectura de GPS (hasta 8 s). Nunca bloquea: si no hay permiso o señal, queda en null. */
export function useUbicacion(activo = true) {
  const [ubicacion, setUbicacion] = useState<Ubicacion | null>(null);
  const [buscando, setBuscando] = useState(false);
  const leer = useCallback(() => {
    if (!navigator.geolocation) return;
    setBuscando(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { setUbicacion({ lat: coords.latitude, lng: coords.longitude, precision: Math.round(coords.accuracy) }); setBuscando(false); },
      () => setBuscando(false),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  }, []);
  useEffect(() => { if (activo) leer(); }, [activo, leer]);
  return { ubicacion, buscando, leer };
}
