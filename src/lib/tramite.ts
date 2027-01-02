import { supabase } from "@/integrations/supabase/client";

/** El enlace del celular siempre apunta al sitio público, aunque se genere desde la app instalada. */
export const SITIO = "https://finamec.com";

export type TipoFoto = "ine_frente" | "ine_reverso" | "selfie" | "domicilio" | "fachada";
export type Pide = "si" | "opcional" | "no";
export type PasosEmpresa = Record<TipoFoto, Pide>;

export const FOTOS: { tipo: TipoFoto; nombre: string; titulo: string; ayuda: string; frontal?: boolean }[] = [
  { tipo: "ine_frente", nombre: "INE, frente", titulo: "Tu INE por el frente", ayuda: "Ponla sobre una mesa, con luz y sin reflejos. Deben leerse todos los datos." },
  { tipo: "ine_reverso", nombre: "INE, reverso", titulo: "Tu INE por atrás", ayuda: "Ahora voltéala. Que se vean completos los códigos." },
  { tipo: "selfie", nombre: "Selfie", titulo: "Una foto de tu rostro", ayuda: "De frente, con luz, sin lentes ni gorra.", frontal: true },
  { tipo: "domicilio", nombre: "Comprobante de domicilio", titulo: "Tu comprobante de domicilio", ayuda: "Un recibo de luz, agua o teléfono reciente. Que se lean el nombre y la dirección." },
  { tipo: "fachada", nombre: "Casa o negocio", titulo: "Tu casa o negocio", ayuda: "Desde la calle, que se vea la entrada completa." },
];
export const nombreFoto = (t: string) => FOTOS.find((f) => f.tipo === t)?.nombre ?? t;
export const PASOS_BASE: PasosEmpresa = { ine_frente: "si", ine_reverso: "si", selfie: "si", domicilio: "si", fachada: "opcional" };

export const PAGARE_BASE = `Debo y pagaré incondicionalmente por este pagaré a la orden de {{empresa_nombre}}, en {{lugar_pago}}, la cantidad de {{monto_total_pagar}}, en {{num_cuotas}} pagos de {{valor_cuota}}, con frecuencia {{frecuencia}}. El primero vence el {{fecha_primer_pago}} y el último el {{fecha_ultimo_pago}}.

Si no pago a tiempo cualquiera de ellos, se podrá exigir de inmediato todo lo que falte, y se causarán intereses moratorios de {{valor_mora}} según lo pactado en el contrato {{folio}}, hasta que quede pagado por completo.

Suscrito el {{fecha_hoy}} por {{cliente_nombre}}, con domicilio en {{cliente_direccion}}.`;

export interface ArchivoExpediente { id: string; tipo: TipoFoto | "contrato"; ruta: string; fecha: string; prestamo: string | null; folio: string | null; codigo: string | null }

export class TramiteError extends Error {}

/** Llama a la función del celular. Los errores que ya vienen escritos para la persona se muestran tal cual. */
export async function tramite<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("tramite-movil", { body });
  if (!error) return data as T;
  const res = (error as { context?: unknown }).context;
  if (res instanceof Response) {
    const m = (await res.json().catch(() => null))?.error;
    if (res.status < 500 && typeof m === "string") throw new TramiteError(m);
  }
  throw new Error("No se pudo conectar. Revisa tu internet e intenta de nuevo.");
}

/** Enlaces temporales de archivos del expediente; solo salen los que la persona puede ver. */
export async function enlacesExpediente(rutas: string[]): Promise<Record<string, string>> {
  if (!rutas.length) return {};
  const { data, error } = await supabase.storage.from("expedientes").createSignedUrls(rutas, 3600);
  if (error) throw error;
  return Object.fromEntries((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : [])));
}

/** ¿Hay firma? Un punto o una rayita no cuentan. Misma regla que el servidor. */
export function firmaCompleta(trazos: number[][], ancho: number) {
  let puntos = 0, largo = 0;
  for (const t of trazos) {
    puntos += t.length / 2;
    for (let i = 2; i < t.length; i += 2) largo += Math.hypot(t[i] - t[i - 2], t[i + 1] - t[i - 1]);
  }
  return puntos >= 8 && largo >= ancho * 0.25;
}

export async function selloDe(f: Blob) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Textos de los préstamos de solo intereses; los mismos que usa la base cuando la empresa no escribió los suyos. */
export const CONTRATO_INTERES = `Por medio del presente documento, el cliente {{cliente_nombre}}, identificado con {{cliente_documento}} {{cliente_dni}}, con domicilio en {{cliente_direccion}}, recibe en préstamo la cantidad de {{monto_solicitado}} y se compromete a pagar un interés del {{tasa_interes}}% {{por_periodo}} sobre el capital que deba.

El primer pago de interés es de {{valor_cuota}} y deberá realizarse el día {{fecha_primer_pago}}; los siguientes se harán con frecuencia {{frecuencia}} mientras haya capital pendiente. El cliente puede abonar a capital en cualquier momento; cada abono reduce el interés de los periodos siguientes. El préstamo termina cuando se paga todo el capital y el interés que se deba.

El incumplimiento de pago generará una mora de tipo {{tipo_mora}} con un valor de {{valor_mora}} por día sobre el interés vencido.

El presente contrato se firma en la ciudad de ______________ a los ____ días del mes de ______________ del año ________.

{{notas}}`;

export const PAGARE_INTERES = `Debo y pagaré incondicionalmente, a la vista, por este pagaré a la orden de {{empresa_nombre}}, en {{lugar_pago}}, la cantidad de {{monto_solicitado}}.

La cantidad anterior causará un interés del {{tasa_interes}}% {{por_periodo}} sobre el capital que deba, desde hoy y hasta su pago total. Si no pago a tiempo los intereses, se causarán intereses moratorios de {{valor_mora}} por día según lo pactado en el contrato {{folio}}.

Suscrito el {{fecha_hoy}} por {{cliente_nombre}}, con domicilio en {{cliente_direccion}}.`;
