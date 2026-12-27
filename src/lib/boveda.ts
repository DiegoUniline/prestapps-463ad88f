import { create } from "zustand";
import { olvidarPinDeFace } from "@/lib/faceId";

/**
 * Almacén del equipo (IndexedDB). Lo pendiente de subir se cifra con una llave del equipo que no se puede
 * exportar: se conserva aunque se olvide el PIN. La ruta (nombres, teléfonos, domicilios) además exige el PIN.
 */
export interface Cifrado { iv: Uint8Array; datos: ArrayBuffer }
interface Equipo { id: string; aes: CryptoKey; hmac: CryptoKey }
interface Pin { sal: Uint8Array; prueba: Cifrado; fallos: number }

export const LARGO_PIN = 6;
const MAX_FALLOS = 5;
const VUELTAS = 400_000;

const pedir = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });

let base: Promise<IDBDatabase> | null = null;
function abrirBase(): Promise<IDBDatabase> {
  if (!base) {
    base = new Promise<IDBDatabase>((ok, mal) => {
      const r = indexedDB.open("finamec", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("cola"); };
      r.onsuccess = () => { r.result.onclose = () => { base = null; }; ok(r.result); };
      r.onerror = () => mal(r.error);
    });
    base.catch(() => { base = null; });
  }
  return base;
}

type Almacen = "kv" | "cola";
export async function leer<T>(a: Almacen, clave: string): Promise<T | undefined> {
  return pedir((await abrirBase()).transaction(a).objectStore(a).get(clave)) as Promise<T | undefined>;
}
export async function leerTodo<T>(a: Almacen): Promise<T[]> {
  return pedir((await abrirBase()).transaction(a).objectStore(a).getAll()) as Promise<T[]>;
}
/** Termina cuando el dato ya quedó escrito, no solo aceptado. */
async function escribir(a: Almacen, fn: (s: IDBObjectStore) => void): Promise<void> {
  const tx = (await abrirBase()).transaction(a, "readwrite", { durability: "strict" });
  fn(tx.objectStore(a));
  await new Promise<void>((ok, mal) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => mal(tx.error); });
}
export const guardar = (a: Almacen, clave: string, valor: unknown) => escribir(a, (s) => { s.put(valor, clave); });
export const borrar = (a: Almacen, ...claves: string[]) => escribir(a, (s) => { claves.forEach((c) => s.delete(c)); });

let equipo: Promise<Equipo> | null = null;
export function esteEquipo(): Promise<Equipo> {
  if (!equipo) {
    equipo = (async () => {
      const previo = await leer<Equipo>("kv", "equipo");
      if (previo) return previo;
      const nuevo: Equipo = {
        id: crypto.randomUUID(),
        aes: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
        hmac: await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
      };
      // Otra pestaña pudo crearlo primero: vale el que quedó guardado.
      await escribir("kv", (s) => { const g = s.get("equipo"); g.onsuccess = () => { if (!g.result) s.put(nuevo, "equipo"); }; });
      void navigator.storage?.persist?.().catch(() => {});
      return (await leer<Equipo>("kv", "equipo"))!;
    })();
    equipo.catch(() => { equipo = null; });
  }
  return equipo;
}

export async function cifrar(llave: CryptoKey, datos: BufferSource): Promise<Cifrado> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, datos: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, llave, datos) };
}
export const descifrar = (llave: CryptoKey, c: Cifrado) => crypto.subtle.decrypt({ name: "AES-GCM", iv: c.iv as BufferSource }, llave, c.datos);
export const cifrarJson = (llave: CryptoKey, v: unknown) => cifrar(llave, new TextEncoder().encode(JSON.stringify(v)));
export const descifrarJson = async <T,>(llave: CryptoKey, c: Cifrado) => JSON.parse(new TextDecoder().decode(await descifrar(llave, c))) as T;

// ── PIN ──
type Estado = "cargando" | "sin_pin" | "bloqueado" | "abierto";
interface Boveda { estado: Estado; userId: string | null; llave: CryptoKey | null }
export const useBoveda = create<Boveda>(() => ({ estado: "cargando", userId: null, llave: null }));

/** El PIN se mezcla con la llave del equipo: copiar los datos a otro lado no basta para probar combinaciones. */
async function llaveDePin(pin: string, sal: Uint8Array): Promise<CryptoKey> {
  const mezcla = await crypto.subtle.sign("HMAC", (await esteEquipo()).hmac, new TextEncoder().encode(pin));
  const material = await crypto.subtle.importKey("raw", mezcla, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: sal as BufferSource, iterations: VUELTAS }, material,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Al cambiar de usuario: averigua si en este equipo tiene PIN. */
export async function prepararBoveda(userId: string | null) {
  if (useBoveda.getState().userId === userId && useBoveda.getState().estado !== "cargando") return;
  useBoveda.setState({ userId, llave: null, estado: userId ? "cargando" : "sin_pin" });
  if (!userId) return;
  const pin = await leer<Pin>("kv", `pin:${userId}`).catch(() => undefined);
  const s = useBoveda.getState();
  if (s.userId === userId && s.estado === "cargando") useBoveda.setState({ estado: pin ? "bloqueado" : "sin_pin" });
}

export async function crearPin(userId: string, pin: string) {
  olvidarPinDeFace();
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const llave = await llaveDePin(pin, sal);
  await borrar("kv", `ruta:${userId}`); // lo guardado con el PIN anterior ya no se puede leer
  await guardar("kv", `pin:${userId}`, { sal, prueba: await cifrar(llave, new Uint8Array(16)), fallos: 0 } satisfies Pin);
  useBoveda.setState({ userId, llave, estado: "abierto" });
}

/** Devuelve la llave, o cuántos intentos quedan (0: se borró el PIN y lo guardado). */
export async function probarPin(userId: string, pin: string): Promise<CryptoKey | number> {
  const p = await leer<Pin>("kv", `pin:${userId}`);
  if (!p) return 0;
  // Se cuenta antes de probar: cerrar la app a medio intento no lo regala.
  await guardar("kv", `pin:${userId}`, { ...p, fallos: p.fallos + 1 });
  const llave = await llaveDePin(pin, p.sal);
  try {
    await descifrar(llave, p.prueba);
  } catch {
    const quedan = MAX_FALLOS - p.fallos - 1;
    if (quedan <= 0) await olvidarPin(userId);
    return Math.max(0, quedan);
  }
  await guardar("kv", `pin:${userId}`, { ...p, fallos: 0 });
  return llave;
}

/** Borra el PIN y la ruta guardada; lo pendiente de subir se conserva. */
export async function olvidarPin(userId: string) {
  olvidarPinDeFace();
  await borrar("kv", `pin:${userId}`, `ruta:${userId}`).catch(() => {});
  if (useBoveda.getState().userId === userId) useBoveda.setState({ llave: null, estado: "sin_pin" });
}

export function bloquear() {
  if (useBoveda.getState().estado === "abierto") useBoveda.setState({ estado: "bloqueado", llave: null });
}
