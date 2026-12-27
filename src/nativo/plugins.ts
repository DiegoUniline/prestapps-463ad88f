import { registerPlugin } from "@capacitor/core";

/** ios/App/App/BovedaPlugin.swift y android/…/BovedaPlugin.java */
export const Boveda = registerPlugin<{
  disponible(): Promise<{ tipo: "face" | "touch" | "huella" | "rostro" | "ninguna"; motivo: string }>;
  guardar(o: { clave: string; valor: string; protegido: boolean }): Promise<void>;
  leer(o: { clave: string }): Promise<{ valor: string | null }>;
  leerProtegido(o: { claves: string[] }): Promise<{ valores: Record<string, string> }>;
  borrar(o: { clave: string; protegido: boolean }): Promise<void>;
}>("Boveda");

/** ios/App/App/MainViewController.swift y android/…/MarcoPlugin.java */
export const Marco = registerPlugin<{
  lista(): Promise<void>;
  /** `abajo`: detrás de los botones de Android. */
  tema(o: { color: string; abajo?: string; oscuro: boolean }): Promise<void>;
  insignia(o: { numero: number }): Promise<void>;
}>("Marco");
