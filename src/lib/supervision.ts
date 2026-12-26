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
export interface SupervisionHoy {
  equipo: Integrante[];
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
