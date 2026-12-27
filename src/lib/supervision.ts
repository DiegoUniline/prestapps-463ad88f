import { rpc } from "@/lib/supabaseQuery";

export interface Integrante {
  id: string; nombre: string; activo: boolean;
  prestamos: number; saldo: number; debe: number;
  visitas: number; atendidos: number;
  promesas: number; prometido: number; incumplidas: number;
  cobrado: number; efectivo: number; cobros: number; sinPago: number;
  ultimo: string | null; punto: { lat: number; lng: number; hora: string } | null;
  enMano: number; tope: number | null; meta: number | null;
  caja: "abierta" | "cerrada" | "recibida" | null;
  sinSubir: number;
}
/** Un crédito que toca hoy: ya se atendió, prometió para hoy o antes, o debe. */
export interface ParadaHoy {
  id: string; clienteId: string | null; cliente: string; telefono: string | null; direccion: string | null; ruta: string | null; cobradorId: string | null;
  lat: number | null; lng: number | null; /** La ubicación es de su último pago, no de su domicilio. */ aprox: boolean;
  debe: number; vencidas: number; atraso: number; saldo: number;
  promesa: { fecha: string; monto: number } | null; visita: { resultado: string; hora: string } | null; cobradoHoy: number; recuperado: number;
}
export interface SupervisionHoy {
  equipo: Integrante[];
  recuperado: number;
  paradas: ParadaHoy[];
  serie: { dia: string; quien: string | null; monto: number }[];
  sinAsignar: { prestamos: number; saldo: number; debe: number; visitas: number; atendidos: number; promesas: number } | null;
  cobrado: number;
  puedeReasignar: boolean;
  puedeLimites: boolean;
}
export interface AvisoSupervision {
  clave: string; tipo: "lejos" | "juntos" | "anulados" | "rechazado";
  cobradorId: string; cobrador: string; dia: string; n: number; total: number | null; prestamoId: string | null; detalle: string | null;
}
export interface Movimiento {
  id: string; tipo: "pago" | "visita"; hora: string; prestamoId: string; cliente: string;
  monto: number | null; metodo: string | null; resultado: string | null; foto: string | null; anulado: boolean;
  lat: number | null; lng: number | null; metros: number | null; lejos: boolean;
}
export interface OpcionesCartera {
  grupos: { cobradorId: string | null; rutaId: string | null; ruta: string | null; prestamos: number }[];
  personas: { id: string; nombre: string; activo: boolean; sinSubir: number }[];
  historial: { id: string; de: string; a: string; motivo: string; prestamos: number; saldo: number; usuario: string | null; fecha: string; regresada: string | null }[];
}

export async function pedir<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc<T>(fn, args);
  if (error) throw error;
  return data as T;
}

/** Texto de un aviso: describe lo que pasó, sin acusar. */
export function textoAviso(a: Pick<AvisoSupervision, "tipo" | "n">): { titulo: string; ayuda: string } {
  const uno = a.n === 1;
  switch (a.tipo) {
    case "lejos": return { titulo: `${a.n} ${uno ? "registro" : "registros"} a más de 300 m del domicilio`, ayuda: "Puede que el cliente pague en otro lugar o que su domicilio esté mal ubicado." };
    case "juntos": return { titulo: `${a.n} clientes cobrados en el mismo lugar`, ayuda: "Ninguno vive ahí. Puede ser un punto de reunión o un registro hecho al final del día." };
    case "anulados": return { titulo: `${a.n} cobros anulados en un día`, ayuda: "Revisa los motivos de anulación." };
    default: return { titulo: "Cobro sin registrar", ayuda: "El dinero se recibió sin señal y el sistema no pudo aplicarlo. Regístralo o acláralo con el cobrador." };
  }
}

export type EstadoVisita = "pago" | "sinPago" | "falta";
export interface ClienteHoy extends ParadaHoy { estado: EstadoVisita; creditos: number }

/** Verde y ámbar se distinguen también con daltonismo; además cada estado lleva su símbolo. */
export const ESTADOS: Record<EstadoVisita, { texto: string; color: string; signo: string }> = {
  pago: { texto: "Abonaron", color: "#15803d", signo: "✓" },
  sinPago: { texto: "No abonaron", color: "#f59e0b", signo: "✕" },
  falta: { texto: "Faltan por visitar", color: "#9ca3af", signo: "" },
};

/** Un renglón por cliente: quien tiene varios créditos cuenta una sola vez. */
export function clientesDeHoy(paradas: ParadaHoy[]): ClienteHoy[] {
  const m = new Map<string, ParadaHoy[]>();
  for (const p of paradas) { const k = p.clienteId ?? p.id; m.set(k, [...(m.get(k) ?? []), p]); }
  return [...m.values()].map((l) => {
    const suma = (k: "debe" | "saldo" | "vencidas" | "cobradoHoy" | "recuperado") => Math.round(l.reduce((s, p) => s + Number(p[k] ?? 0), 0) * 100) / 100;
    const cobradoHoy = suma("cobradoHoy");
    const visita = l.find((p) => p.visita)?.visita ?? null;
    return {
      ...l[0], creditos: l.length, debe: suma("debe"), saldo: suma("saldo"), vencidas: suma("vencidas"), cobradoHoy, recuperado: suma("recuperado"), visita,
      atraso: Math.max(...l.map((p) => p.atraso)), promesa: l.find((p) => p.promesa)?.promesa ?? null,
      estado: cobradoHoy > 0 ? "pago" : visita ? "sinPago" : "falta",
    };
  });
}

export function resumenDe(clientes: ClienteHoy[]) {
  const n = { pago: 0, sinPago: 0, falta: 0 };
  let porCobrar = 0, recuperado = 0;
  for (const c of clientes) { n[c.estado]++; porCobrar += c.debe; recuperado += c.recuperado; }
  const total = clientes.length, atendidos = n.pago + n.sinPago;
  return { ...n, total, atendidos, porCobrar, recuperado, operatividad: total ? atendidos / total : 0, efectividad: atendidos ? n.pago / atendidos : 0 };
}

/** Los últimos 14 días, con cero donde no hubo cobro. */
export function cobroPorDia(serie: SupervisionHoy["serie"], hoy: string, quien?: string | null) {
  const m = new Map<string, number>();
  for (const s of serie) if (!quien || s.quien === quien) m.set(s.dia, (m.get(s.dia) ?? 0) + Number(s.monto));
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date(`${hoy}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 13 + i);
    const dia = d.toISOString().slice(0, 10);
    return { dia, monto: m.get(dia) ?? 0 };
  });
}

export const iniciales = (nombre: string) => nombre.trim().split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? "").join("");
export const horaCorta = (h: string) => new Date(h).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Mexico_City" });
