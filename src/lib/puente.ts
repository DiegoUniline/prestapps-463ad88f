/**
 * Lo que la app del teléfono (Capacitor) hace distinto del navegador. La registra src/nativo/main.tsx antes de cargar nada más;
 * en la web queda en null, así que aquí no se importa nada de Capacitor.
 */
export type MotivoFace = "cancelada" | "bloqueada" | "sin_registrar" | "sin_permiso" | "no_reconocida" | "fallo";

export interface Puente {
  /** Como se le dice al teléfono en los mensajes. */
  equipo: "iPhone" | "teléfono";
  /** Sesión de Supabase: vive en el llavero del teléfono, no en el navegador. */
  sesion: {
    getItem(clave: string): string | null;
    setItem(clave: string, valor: string): void;
    removeItem(clave: string): void;
    /** Vuelve a guardar según si se pide la cara al abrir. */
    acomodar(): Promise<void>;
    /** Sale sin olvidar: la siguiente entrada es con la cara. */
    soltar(): Promise<void>;
  };
  face: {
    disponible(): Promise<{ nombre: string; motivo: MotivoFace | "" }>;
    /** Pide la cara y entrega lo guardado. */
    abrir(): Promise<{ sesion: string | null; pin: string | null } | { motivo: MotivoFace }>;
    guardarPin(pin: string | null): Promise<void>;
    olvidar(): Promise<void>;
  };
  avisos: {
    permiso(pedir?: boolean): Promise<"granted" | "denied" | "prompt">;
    token(): Promise<string>;
    insignia(n: number): void;
    /** Abre la pantalla del aviso tocado, también si fue el que abrió la app. */
    alTocar(abrir: (ruta: string) => void): () => void;
  };
  compartir(datos: Blob, nombre: string): Promise<void>;
  version(): Promise<string>;
}

let actual: Puente | null = null;
export const puente = () => actual;
export const registrarPuente = (p: Puente | null) => { actual = p; };

/** Dirección para enlaces que se abren fuera: la app vive en una dirección interna que nadie más puede abrir. */
export const origenPublico = () => (actual ? "https://finamec.com" : window.location.origin);

/** Pantallas del operador y de la suscripción: solo en la web. */
const SOLO_WEB = new Set(["/super-admin", "/super-admin?tab=circulo", "/sa-buro", "/empresas", "/mi-suscripcion"]);
export const seVeAqui = (ruta: string) => !actual || !SOLO_WEB.has(ruta);
