import { useCallback } from "react";
import { useAccesoApp } from "@/hooks/useAccesoApp";
import type { Funcion } from "@/lib/planes";

/** Qué funciones abre el plan de la empresa. Mientras no se sabe, no se cierra nada. */
export function usePlan() {
  const { data } = useAccesoApp();
  const f = data?.funciones;
  return { incluye: useCallback((x: Funcion) => !f || f.includes(x), [f]) };
}
