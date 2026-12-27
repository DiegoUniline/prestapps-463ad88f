import { textoHora } from "@/lib/ruta";
import { clientesDeHoy, horaCorta, type ClienteHoy, type ParadaHoy } from "@/lib/supervision";

export type EstadoCierre = "pago" | "sinPago" | "falta" | "reasignado" | "motivo";
export interface Encargo { aId: string | null; a: string | null; dia: string; motivo: string | null }
export interface PersonaCierre {
  id: string; nombre: string; activo: boolean; caja: "abierta" | "cerrada" | "recibida" | null; ultimo: string | null; punto: { lat: number; lng: number; hora: string } | null;
  visitas: number; atendidos: number; cobrado: number; cerro: string | null;
}
export interface CierreGuardado { dia: string; clientes: number; pagaron: number; visitados: number; reasignados: number; con_motivo: number; cobrado: number; cerrado_at: string; quien: string | null }
interface Extra { id: string; estado: EstadoCierre; cobradorId: string | null; encargo: Encargo | null; cerca: { metros: number; hora: string } | null; hora: number | null }
export interface CierreDia {
  dia: string; cobrado: number; puedeReasignar: boolean; puedeCerrar: boolean;
  paradas: ParadaHoy[]; extras: Extra[]; equipo: PersonaCierre[]; cierres: CierreGuardado[];
}
export type ClienteCierre = Omit<ClienteHoy, "estado"> & { clave: string; estado: EstadoCierre; encargo: Encargo | null; cerca: Extra["cerca"]; horaPago: number | null };

export const COLOR: Record<EstadoCierre, { texto: string; fondo: string; tinta: string }> = {
  pago: { texto: "Pagó", fondo: "#15803D", tinta: "#fff" },
  sinPago: { texto: "Visitado, no pagó", fondo: "#F0A500", tinta: "#161619" },
  falta: { texto: "Sin atender", fondo: "#D90D45", tinta: "#fff" },
  reasignado: { texto: "Reasignado", fondo: "#2563EB", tinta: "#fff" },
  motivo: { texto: "Con motivo", fondo: "#52525B", tinta: "#fff" },
};

export function clientesDelCierre(d: Pick<CierreDia, "paradas" | "extras">): ClienteCierre[] {
  const extras = new Map(d.extras.map((x) => [x.id, x]));
  return clientesDeHoy(d.paradas).map((c) => {
    const clave = c.clienteId ?? c.id;
    const x = extras.get(clave);
    return { ...c, clave, estado: x?.estado ?? c.estado, cobradorId: x ? x.cobradorId : c.cobradorId, encargo: x?.encargo ?? null, cerca: x?.cerca ?? null, horaPago: x?.hora ?? null };
  });
}

const corto = (nombre: string) => nombre.trim().split(/\s+/)[0];

/** Por qué nadie lo atendió: solo lo que consta en el sistema. */
export function porQue(c: ClienteCierre, equipo: PersonaCierre[]): string {
  const p = equipo.find((x) => x.id === c.cobradorId);
  const partes = [
    !p ? "Nadie lo tiene asignado."
      : c.cerca ? `${corto(p.nombre)} registró algo a ${Math.max(10, Math.round(c.cerca.metros / 10) * 10)} metros a las ${horaCorta(c.cerca.hora)} y no lo visitó.`
      : p.cerro && p.caja !== "abierta" ? `${corto(p.nombre)} cerró su caja a las ${horaCorta(p.cerro)} sin visitarlo.`
      : p.ultimo ? `${corto(p.nombre)} sigue en ruta. Su último registro fue a las ${horaCorta(p.ultimo)}.`
      : `${corto(p.nombre)} no ha registrado nada hoy.`,
    c.promesa?.fecha && c.promesa.monto ? "Prometió pagar." : "",
    c.horaPago != null ? `Suele pagar ${textoHora(c.horaPago)}.` : "",
  ];
  return partes.filter(Boolean).join(" ");
}

export interface Decision { cliente: string; a: string | null; manana: boolean; fijo: boolean; motivo?: string }

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180));
const horaDe = (d: Date) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", hour: "numeric", hourCycle: "h23" }).format(d));

/**
 * A quién mandar con cada cliente. Primero su propio cobrador; si ya cerró o no tiene, el más cercano
 * que siga en la calle, repartiendo la carga. Después de las 7 pm, o si nadie sigue en la calle, queda para mañana.
 */
export function proponer(clientes: ClienteCierre[], equipo: PersonaCierre[], ahora = new Date()): Decision[] {
  const tarde = horaDe(ahora) >= 19;
  const activos = equipo.filter((p) => p.activo);
  const enCalle = (p: PersonaCierre) => !p.cerro || p.caja === "abierta";
  const carga = new Map(activos.map((p) => [p.id, Math.max(0, p.visitas - p.atendidos)]));
  return clientes.map((c) => {
    const suyo = activos.find((p) => p.id === c.cobradorId);
    let elegido = suyo && (tarde || enCalle(suyo)) ? suyo : undefined;
    if (!elegido) {
      const libres = tarde ? [] : activos.filter(enCalle);
      const costo = (p: PersonaCierre) => (c.lat && c.lng && p.punto ? km({ lat: c.lat, lng: c.lng }, p.punto) : 5) + 0.5 * (carga.get(p.id) ?? 0);
      const mejores = (l: PersonaCierre[]) => [...l].sort((a, b) => costo(a) - costo(b))[0];
      elegido = mejores(libres) ?? suyo ?? mejores(activos);
    }
    if (elegido && elegido.id !== c.cobradorId) carga.set(elegido.id, (carga.get(elegido.id) ?? 0) + 1);
    return { cliente: c.clave, a: elegido?.id ?? null, manana: tarde || !elegido || !enCalle(elegido), fijo: !c.cobradorId };
  });
}

/** Texto del botón: qué va a pasar exactamente. */
export function accion(d: Decision, c: Pick<ClienteCierre, "cobradorId">, equipo: PersonaCierre[]): string {
  const p = equipo.find((x) => x.id === d.a);
  if (!p) return "Elige quién lo visita";
  const cuando = d.manana ? "mañana" : "hoy";
  return `${d.a === c.cobradorId ? "Regresar" : "Mandar"} a ${corto(p.nombre)} ${cuando}`;
}
