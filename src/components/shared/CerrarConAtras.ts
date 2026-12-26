import { useEffect, useState } from "react";

type Vigia = { onclose: (() => void) | null; destroy(): void };

/** En Android, el botón Atrás cierra la ventana abierta en vez de salir de la pantalla. */
export function CerrarConAtras() {
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    const Clase = (window as { CloseWatcher?: new () => Vigia }).CloseWatcher;
    if (!Clase || !matchMedia("(pointer: coarse)").matches) return;
    const v = new Clase();
    v.onclose = () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      setVuelta((n) => n + 1); // por si la ventana no permitió cerrarse
    };
    return () => { v.onclose = null; v.destroy(); };
  }, [vuelta]);
  return null;
}
