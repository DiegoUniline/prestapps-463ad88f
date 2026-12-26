import { useState } from "react";
import { aplicarActualizacion, usePwa } from "@/lib/pwa";

/** Versión nueva lista. Nunca recarga sola mientras alguien captura. */
export function UpdateBanner() {
  const nueva = usePwa((s) => s.nueva);
  const [despues, setDespues] = useState(false);
  const [cargando, setCargando] = useState(false);
  if (!nueva || despues) return null;
  return (
    <div role="status" className="fixed inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[100] mx-auto flex max-w-md items-center gap-1 rounded-2xl bg-foreground py-2 pl-4 pr-2 text-background shadow-xl animate-in slide-in-from-top">
      <p className="flex-1 text-sm font-semibold">Hay una versión nueva</p>
      <button type="button" onClick={() => setDespues(true)} className="h-10 rounded-xl px-3 text-sm font-semibold opacity-70">Después</button>
      <button type="button" disabled={cargando} onClick={() => { setCargando(true); aplicarActualizacion(); }} className="h-10 rounded-xl bg-primary px-3.5 text-sm font-bold text-primary-foreground">
        {cargando ? "Actualizando" : "Actualizar"}
      </button>
    </div>
  );
}
