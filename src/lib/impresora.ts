/** Impresora térmica por Web Bluetooth (Chrome en Android o computadora; Safari no lo admite). */
interface Canal { properties: { write: boolean; writeWithoutResponse: boolean }; writeValueWithoutResponse(b: BufferSource): Promise<void>; writeValueWithResponse(b: BufferSource): Promise<void> }
interface Gatt { connected: boolean; connect(): Promise<Gatt>; disconnect(): void; getPrimaryServices(): Promise<{ getCharacteristics(): Promise<Canal[]> }[]> }
interface Aparato extends EventTarget { id: string; name?: string; gatt?: Gatt }
interface Bluetooth { requestDevice(o: unknown): Promise<Aparato>; getDevices?(): Promise<Aparato[]> }

const SERVICIOS = [
  "000018f0-0000-1000-8000-00805f9b34fb", "0000ff00-0000-1000-8000-00805f9b34fb", "0000ffe0-0000-1000-8000-00805f9b34fb",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", "49535343-fe7d-4ae5-8fa9-9fafd205e455",
];
const AJUSTES = "impresora";

export interface AjustesImpresora { ancho: 58 | 80; auto: boolean; qr?: boolean; aparato?: string }
export function ajustesImpresora(): AjustesImpresora {
  try { return { ancho: 58, auto: true, ...JSON.parse(localStorage.getItem(AJUSTES) || "{}") }; } catch { return { ancho: 58, auto: true }; }
}
export function guardarAjustes(a: Partial<AjustesImpresora>) {
  try { localStorage.setItem(AJUSTES, JSON.stringify({ ...ajustesImpresora(), ...a })); } catch { /* sin almacenamiento */ }
}

const bt = () => (navigator as unknown as { bluetooth?: Bluetooth }).bluetooth;
export const admiteImpresora = () => !!bt() && window.isSecureContext;

let conexion: { aparato: Aparato; canal: Canal } | null = null;
export const impresoraLista = () => !!conexion?.aparato.gatt?.connected;

const conTope = <T,>(p: Promise<T>, ms: number, mensaje: string) =>
  Promise.race([p, new Promise<never>((_, mal) => setTimeout(() => mal(new Error(mensaje)), ms))]);

async function enlazar(aparato: Aparato) {
  const gatt = await conTope(aparato.gatt!.connect(), 10_000, "La impresora no respondió. Revisa que esté encendida y cerca");
  const canales = (await Promise.all((await gatt.getPrimaryServices()).map((s) => s.getCharacteristics()))).flat();
  // Sin acuse primero: algunas impresoras nunca contestan y el envío se quedaría esperando.
  const canal = canales.find((c) => c.properties.writeWithoutResponse) ?? canales.find((c) => c.properties.write);
  if (!canal) { gatt.disconnect(); throw new Error("Ese equipo no es una impresora compatible"); }
  conexion = { aparato, canal };
  guardarAjustes({ aparato: aparato.id });
}

/** Debe llamarse desde un toque: el navegador solo así abre la lista de equipos. */
export async function conectarImpresora(elegirOtra = false) {
  if (!admiteImpresora()) throw new Error("Este navegador no imprime por Bluetooth. Usa Chrome en Android");
  if (!elegirOtra) {
    if (impresoraLista()) return;
    // Ya autorizada: se reconecta sin volver a elegir (si el navegador lo permite).
    const previa = conexion?.aparato ?? (await bt()!.getDevices?.().catch(() => []))?.find((a) => a.id === ajustesImpresora().aparato);
    if (previa) { try { await enlazar(previa); return; } catch { conexion = null; } }
  }
  await enlazar(await bt()!.requestDevice({ acceptAllDevices: true, optionalServices: SERVICIOS }).catch((e: Error) => {
    if (e.name === "NotFoundError") throw new Error("No elegiste impresora");
    if (e.name === "SecurityError") throw new Error("Toca Imprimir otra vez para elegir la impresora");
    throw e;
  }));
}

let turno: Promise<unknown> = Promise.resolve();
/** Un ticket a la vez y en trozos: las impresoras portátiles pierden datos si llega todo junto. */
export function imprimir(bytes: Uint8Array): Promise<void> {
  const trabajo = turno.then(async () => {
    if (!impresoraLista()) throw new Error("La impresora se desconectó");
    const { canal } = conexion!;
    for (let i = 0; i < bytes.length; i += 100) {
      const trozo = bytes.slice(i, i + 100);
      await conTope(canal.properties.writeWithoutResponse ? canal.writeValueWithoutResponse(trozo) : canal.writeValueWithResponse(trozo), 4000, "La impresora no respondió. Revisa el papel y que esté encendida");
      await new Promise((r) => setTimeout(r, 30));
    }
  });
  turno = trabajo.catch(() => {});
  return trabajo;
}
