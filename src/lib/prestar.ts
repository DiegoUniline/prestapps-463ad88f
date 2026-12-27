export type GrupoOferta = "terminaron" | "por_terminar" | "dejaron";
export interface Candidato {
  id: string; cliente: string; telefono: string | null; prestamoId: string; folio: string | null; grupo: GrupoOferta;
  ultimo: number; tope: number; interes: number; cuotas: number; frecuencia: string; prob: number;
  creditos: number; puntuales: number; debidas: number; faltan: number; debe: number; termino: string;
}
export interface Oferta {
  id: string; clienteId: string; cliente: string; monto: number; aceptado: number | null; estado: "enviada" | "aceptada" | "rechazada" | "vencida" | "cancelada";
  enviada: string; vista: string | null; recordada: string | null; respondida: string | null; vence: string; enlace: string;
  solicitud: string | null; envio: "pendiente" | "enviando" | "enviado" | "error" | null; error: string | null;
}
export interface PrestarHoy {
  caja: number; pedido: number; perdida: number; whatsapp: boolean; empresa: string; simbolo: string;
  textos: Record<GrupoOferta, string>; clientes: Candidato[]; ofertas: Oferta[];
}

const POR: Record<string, string> = { diario: "por día", quincenal: "por quincena", mensual: "por mes" };
export const porFrecuencia = (f: string) => POR[f] ?? "por semana";

/** Mismo redondeo que la solicitud al aprobarse: hacia arriba, al peso. */
export const pagoDe = (monto: number, interes: number, cuotas: number) => Math.ceil(Math.round(((monto * (1 + interes)) / Math.max(1, cuotas)) * 100) / 100);
export const pasoDe = (tope: number) => (tope > 2000 ? 500 : 100);

/** Sube o baja al siguiente múltiplo del paso, sin pasar del tope ni bajar de 100. */
export function mover(monto: number, tope: number, hacia: 1 | -1): number {
  const paso = pasoDe(tope);
  const x = hacia > 0 ? Math.floor(monto / paso) * paso + paso : Math.ceil(monto / paso) * paso - paso;
  return Math.max(Math.min(100, tope), Math.min(tope, x));
}

/** Empieza en lo último que pidió, sin pasar de lo que aguanta. */
export const montoInicial = (c: Pick<Candidato, "ultimo" | "tope">) => Math.max(100, Math.min(c.tope, Math.floor(c.ultimo / 100) * 100));

/** Elige de menor a mayor riesgo hasta donde alcance el dinero. */
export function repartir(clientes: Candidato[], montos: Record<string, number>, disponible: number): Set<string> {
  const elegidos = new Set<string>();
  let queda = disponible;
  for (const c of [...clientes].sort((a, b) => a.prob - b.prob || b.tope - a.tope)) {
    const m = montos[c.id] ?? montoInicial(c);
    if (!c.telefono || m > queda) continue;
    elegidos.add(c.id);
    queda -= m;
  }
  return elegidos;
}

export function totales(clientes: Candidato[], montos: Record<string, number>, elegidos: Set<string>, perdida: number) {
  let monto = 0, interes = 0, riesgo = 0;
  for (const c of clientes) {
    if (!elegidos.has(c.id)) continue;
    const m = montos[c.id] ?? montoInicial(c);
    monto += m; interes += m * c.interes; riesgo += c.prob * perdida * m;
  }
  return { n: elegidos.size, monto, interes: Math.round(interes), riesgo: Math.round(riesgo) };
}

const miles = (n: number) => Math.round(n).toLocaleString("en-US");
export const primerNombre = (n: string) => { const p = n.trim().split(/\s+/)[0] ?? ""; return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase(); };

/** El mismo texto que arma el servidor (_oferta_encolar), para la vista previa. */
export function mensajeDe(d: Pick<PrestarHoy, "textos" | "empresa" | "simbolo">, c: Candidato, monto: number): string {
  return d.textos[c.grupo].replace("{nombre}", primerNombre(c.cliente)).replace("{empresa}", d.empresa).replace("{monto}", d.simbolo + miles(monto))
    .replace("{pagos}", `${c.cuotas} ${c.cuotas === 1 ? "pago" : "pagos"} de ${d.simbolo}${miles(pagoDe(monto, c.interes, c.cuotas))} ${porFrecuencia(c.frecuencia)}`).replace("{enlace}", "finamec.com/o/…");
}

export const nivelRiesgo = (prob: number) => (prob <= 0.1 ? "bajo" : prob <= 0.2 ? "medio" : "alto") as "bajo" | "medio" | "alto";
