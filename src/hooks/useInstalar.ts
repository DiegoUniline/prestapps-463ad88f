import { create } from "zustand";
import { esIos, instalar, usePwa } from "@/lib/pwa";

/** Pasos para iPhone, que no permite instalar con un botón. */
export const useGuia = create<{ abierta: boolean }>(() => ({ abierta: false }));

/** Acción de instalar, o null si ya está instalada o este navegador no lo permite. */
export function useInstalar(): (() => void) | null {
  const { evento, instalada } = usePwa();
  if (instalada) return null;
  if (evento) return () => void instalar();
  return esIos ? () => useGuia.setState({ abierta: true }) : null;
}
