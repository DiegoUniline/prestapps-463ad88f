import type { QueryClient } from "@tanstack/react-query";
import { fechaNegocio, hoyNegocio } from "@/lib/fechaNegocio";
import { rpc } from "@/lib/supabaseQuery";

/** Un préstamo vigente en la ruta del cobrador (RPC ruta_hoy). */
export interface Parada {
  id: string;
  folio: string | null;
  clienteId: string;
  cliente: string;
  telefono: string | null;
  direccion: string | null;
  lat: number | null;
  lng: number | null;
  ruta: string | null;
  rutaId: string | null;
  cobradorId: string | null;
  cuotaId: string | null;
  cuota: number | null;
  cuotas: number | null;
  vence: string | null;
  cuotaMonto: number;
  debe: number;
  vencidas: number;
  atraso: number;
  mora: number;
  saldo: number;
  promesa: { fecha: string; monto: number } | null;
  visita: { resultado: string; hora: string } | null;
  cobradoHoy: number;
}

export type Grupo = "pendiente" | "promesa" | "listo" | null;

/**
 * Dónde va un préstamo hoy. Con promesa para después no se le vuelve a visitar; con promesa para hoy o
 * vencida sí. null: no le toca (al corriente y sin movimiento).
 */
export function grupoDe(p: Parada, hoy: string): Grupo {
  if (p.cobradoHoy > 0 || p.visita) return "listo";
  if (p.promesa) return p.promesa.fecha <= hoy ? "pendiente" : "promesa";
  return p.debe > 0 ? "pendiente" : null;
}

/** Monto que se propone cobrar: lo prometido para hoy, lo que debe a la fecha o la cuota siguiente. */
export function montoSugerido(p: Parada, hoy: string): number {
  if (p.promesa?.fecha === hoy) return Math.min(p.promesa.monto, p.saldo);
  return p.debe > 0 ? p.debe : p.cuotaMonto;
}

export type Orden = "atraso" | "cercania" | "promesas";
export type Punto = { lat: number; lng: number };

export function distanciaKm(a: Punto, b: Punto) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export const puntoDe = (p: Parada): Punto | null => (p.lat && p.lng ? { lat: Number(p.lat), lng: Number(p.lng) } : null);

export function ordenar(paradas: Parada[], orden: Orden, aqui: Punto | null): Parada[] {
  const porAtraso = (a: Parada, b: Parada) => b.atraso - a.atraso || b.debe - a.debe;
  const lista = [...paradas].sort(porAtraso);
  if (orden === "promesas") return lista.sort((a, b) => (a.promesa?.fecha ?? "9").localeCompare(b.promesa?.fecha ?? "9") || porAtraso(a, b));
  if (orden === "cercania" && aqui) {
    const d = new Map(lista.map((p) => { const q = puntoDe(p); return [p.id, q ? distanciaKm(aqui, q) : Infinity]; }));
    return lista.sort((a, b) => { const x = d.get(a.id)!, y = d.get(b.id)!; return x === y ? 0 : x - y; });
  }
  return lista;
}

export const textoDistancia = (km: number) => (km < 1 ? `${Math.round(km * 100) * 10} m` : `${km.toFixed(1)} km`);

export function urlMaps(p: Parada) {
  const q = puntoDe(p);
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${q.lat},${q.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.direccion || p.cliente)}`;
}

export function urlWaze(p: Parada) {
  const q = puntoDe(p);
  return q ? `https://waze.com/ul?ll=${q.lat},${q.lng}&navigate=yes` : `https://waze.com/ul?q=${encodeURIComponent(p.direccion || p.cliente)}`;
}

/** Teclado de montos: máximo dos decimales. */
export function teclear(valor: string, tecla: string): string {
  if (tecla === "⌫") return valor.slice(0, -1);
  if (tecla === ".") return valor.includes(".") ? valor : (valor || "0") + ".";
  if (/\.\d\d$/.test(valor) || valor.replace(".", "").length >= 9) return valor;
  return valor === "0" ? tecla : valor + tecla;
}

export async function traerRuta(cobradorId: string | null, prestamoId?: string): Promise<Parada[]> {
  const { data, error } = await rpc<Parada[]>("ruta_hoy", { p_cobrador: cobradorId, ...(prestamoId ? { p_prestamo: prestamoId } : {}) });
  if (error) throw error;
  return data ?? [];
}

export const rutaHoyOpts = (empresaId: string, cobradorId: string | null) => ({
  queryKey: ["ruta-hoy", empresaId, cobradorId] as const,
  queryFn: () => traerRuta(cobradorId),
});

export const MOTIVOS = [
  { valor: "no_encontrado", texto: "No estaba" },
  { valor: "promesa_pago", texto: "Promete pagar" },
  { valor: "sin_dinero", texto: "Sin dinero" },
  { valor: "se_nego", texto: "Se negó" },
];

export const enlaceWhatsApp = (tel: string) => {
  const n = tel.replace(/\D/g, "");
  return `https://wa.me/${n.length === 10 ? `52${n}` : n}`;
};

/** Cobro o visita que aún no llega al servidor. */
export interface Movimiento { tipo: "pago" | "visita"; prestamoId: string; hechaEn: string; args: Record<string, unknown>; error?: string }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Cómo queda un préstamo con lo capturado en el teléfono y todavía sin subir. */
export function proyectar(p: Parada, movimientos: Movimiento[], hoy = hoyNegocio()): Parada {
  return movimientos.reduce<Parada>((x, m) => {
    if (m.prestamoId !== p.id) return x;
    const esHoy = fechaNegocio(m.hechaEn) === hoy;
    if (m.tipo === "visita") {
      const { p_resultado: resultado, p_fecha_promesa: fecha, p_monto_promesa: monto } = m.args;
      return {
        ...x,
        visita: esHoy ? { resultado: String(resultado), hora: m.hechaEn } : x.visita,
        promesa: resultado === "promesa_pago" && fecha ? { fecha: String(fecha), monto: Number(monto) } : x.promesa,
      };
    }
    const monto = Number(m.args.p_monto);
    const debe = Math.max(0, r2(x.debe - monto));
    const saldo = Math.max(0, r2(x.saldo - monto));
    return {
      ...x, saldo, debe,
      mora: Math.max(0, r2(x.mora - monto)),
      cuotaMonto: monto < x.cuotaMonto ? r2(x.cuotaMonto - monto) : Math.min(x.cuotaMonto, saldo),
      atraso: debe > 0 ? x.atraso : 0,
      vencidas: debe > 0 ? x.vencidas : 0,
      promesa: x.promesa && monto >= x.promesa.monto ? null : x.promesa,
      cobradoHoy: esHoy ? r2(x.cobradoHoy + monto) : x.cobradoHoy,
    };
  }, p);
}

/** Ruta descargada otro día: lo de "hoy" ya no aplica y la cuota siguiente pudo haber vencido. */
export function ponerAlDia(p: Parada, dia: string, hoy: string): Parada {
  if (dia >= hoy) return p;
  const vencio = !!p.vence && p.vence <= hoy;
  const dias = p.vence ? Math.round((Date.parse(hoy) - Date.parse(p.vence)) / 86400000) : 0;
  return {
    ...p, cobradoHoy: 0, visita: null,
    debe: vencio ? Math.max(p.debe, p.cuotaMonto) : p.debe,
    atraso: Math.max(p.atraso, dias, 0),
    vencidas: dias > 0 ? Math.max(p.vencidas, 1) : p.vencidas,
  };
}

/** Pone al día un solo préstamo en la ruta ya descargada. */
export function refrescarRutaPrestamo(queryClient: QueryClient, prestamoId: string) {
  void queryClient.invalidateQueries({ queryKey: ["mi-jornada"] });
  for (const { queryKey, state } of queryClient.getQueryCache().findAll({ queryKey: ["ruta-hoy"] })) {
    if (!state.data || state.fetchStatus !== "idle" || state.isInvalidated) {
      void queryClient.invalidateQueries({ queryKey, exact: true });
      continue;
    }
    traerRuta(queryKey[2] as string | null, prestamoId).then(([nueva]) => {
      queryClient.setQueryData<Parada[]>(queryKey, (l) => l && (nueva
        ? l.some((p) => p.id === prestamoId) ? l.map((p) => (p.id === prestamoId ? nueva : p)) : [...l, nueva]
        : l.filter((p) => p.id !== prestamoId)), { updatedAt: state.dataUpdatedAt });
    }).catch(() => queryClient.invalidateQueries({ queryKey, exact: true }));
  }
}
