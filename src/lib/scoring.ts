import { evaluar, type RiesgoCliente } from "./riesgo";
import { $$ } from "./utils";

export type Nivel = "Excelente" | "Bueno" | "Regular" | "Riesgoso" | "Crítico" | "Nuevo";
export interface ClienteScore {
  cliente_id: string; id_cliente: string; nombre_completo: string;
  score: number; nivel: Nivel; recomendacion: string;
  icono: "prestar" | "aumentar" | "avales" | "no_prestar" | "vencimiento";
  totalPrestamos: number; prestamosLiquidados: number;
  cuotasATiempo: number; cuotasTotales: number; cuotasPagadasTarde: number; cuotasVencidas: number;
  saldoActual: number; diasAtrasoPromedio: number; maxDiasAtraso: number; montoHistorico: number; diasGracia: number;
}
export type Parte = "pago" | "puntual" | "terminados" | "cantidad" | "monto" | "vencidas" | "atraso" | "promedio";
export type EstadoCuota = "a_tiempo" | "tarde" | "vencida" | "por_pagar";
export interface CreditoScore { id: string; folio: string | null; fecha: string; monto: number; cuotas: number; frecuencia: string; estado: string; aTiempo: number; tarde: number; vencidas: number; saldo: number; peor: number }
export interface CuotaScore { folio: string | null; cuota: number; vence: string; pagada: string | null; dias: number; estado: EstadoCuota }
/** RPC scoring_cliente. */
export interface DetalleScore {
  cliente: ClienteScore; telefono: string | null; promedio: number;
  partes: Record<Parte, number> | null;
  abiertos: number; futuras: number;
  escenarios: { alCorriente: number | null; seis: number; terminar: number | null } | null;
  creditos: CreditoScore[]; cuotas: CuotaScore[];
  promesasRotas: number; faltan: string[];
  riesgo: RiesgoCliente;
}

export const nivelDe = (n: number): Nivel => (n < 0 ? "Nuevo" : n >= 85 ? "Excelente" : n >= 70 ? "Bueno" : n >= 50 ? "Regular" : n >= 30 ? "Riesgoso" : "Crítico");
export const NIVELES: { nivel: Nivel; desde: number; hasta: number; barra: string; texto: string; chip: string }[] = [
  { nivel: "Crítico", desde: 0, hasta: 29, barra: "bg-red-500", texto: "text-red-700 dark:text-red-400", chip: "bg-red-100 dark:bg-red-900/40 border-red-200 dark:border-red-800" },
  { nivel: "Riesgoso", desde: 30, hasta: 49, barra: "bg-orange-500", texto: "text-orange-700 dark:text-orange-400", chip: "bg-orange-100 dark:bg-orange-900/40 border-orange-200 dark:border-orange-800" },
  { nivel: "Regular", desde: 50, hasta: 69, barra: "bg-amber-500", texto: "text-amber-700 dark:text-amber-400", chip: "bg-amber-100 dark:bg-amber-900/40 border-amber-200 dark:border-amber-800" },
  { nivel: "Bueno", desde: 70, hasta: 84, barra: "bg-blue-500", texto: "text-blue-700 dark:text-blue-400", chip: "bg-blue-100 dark:bg-blue-900/40 border-blue-200 dark:border-blue-800" },
  { nivel: "Excelente", desde: 85, hasta: 100, barra: "bg-emerald-500", texto: "text-emerald-700 dark:text-emerald-400", chip: "bg-emerald-100 dark:bg-emerald-900/40 border-emerald-200 dark:border-emerald-800" },
];
const NUEVO = { nivel: "Nuevo" as Nivel, desde: -1, hasta: -1, barra: "bg-slate-400", texto: "text-slate-600 dark:text-slate-400", chip: "bg-slate-100 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800" };
export const estiloNivel = (n: Nivel) => NIVELES.find((x) => x.nivel === n) ?? NUEVO;

export const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const semanas = (n: number) => plural(n, "semana", "semanas");

export interface Veredicto { respuesta: "si" | "condicion" | "no"; titulo: string; detalle: string; monto: number | null; semanas: number }

/** La respuesta junta las dos lecturas (calificación y riesgo) y se queda con la más estricta. */
export function veredicto(d: DetalleScore): Veredicto {
  const { riesgo: r, cliente: c } = d;
  const usual = Math.max(1, Math.round(r.ultimo?.semanas ?? 12));
  const interes = r.ultimo?.interes ?? 0.2;
  const antes = evaluar(r, { semanas: usual, interes, monto: 0 });
  const plazo = antes.yaCumplio ? usual : Math.min(usual, Math.max(1, antes.semanasMax));
  const e = plazo === usual ? antes : evaluar(r, { semanas: plazo, interes, monto: 0 });
  const base = { monto: null, semanas: usual };
  const luego = antes.alTerminar ? ` Cuando termine: hasta ${$$(antes.alTerminar)}.` : "";

  if (r.vencido > 0 && r.atraso > 3) return { ...base, respuesta: "no", titulo: "No por ahora: primero que se ponga al corriente", detalle: `Debe ${$$(r.vencido)} vencidos y lleva ${plural(r.atraso, "día", "días")} de atraso.` };
  if (c.score >= 0 && c.score < 30) return { ...base, respuesta: "no", titulo: "No se le recomienda prestar", detalle: "Su historial contigo tiene más atrasos que pagos cumplidos." };
  if (antes.semanasMax < 1 && !antes.yaCumplio) return { ...base, respuesta: "no", titulo: "No por ahora: el riesgo pasa tu límite", detalle: "Con cualquier plazo, la probabilidad de que se atrase es más alta que la que aceptas." };
  if (e.hasta === 0) return { ...base, respuesta: "no", titulo: "No le prestes más hasta que termine lo que debe",
    detalle: r.pagoMax == null ? "Tiene un crédito en curso y aún no lleva suficientes cuotas para saber cómo paga." : `Ya paga ${$$(r.carga)} por semana, cerca de lo más que ha demostrado que puede pagar.${luego}` };

  const hasta = e.hasta;
  const hastaTexto = hasta ? `Hasta ${$$(hasta)} a ${semanas(plazo)}` : `A ${semanas(plazo)} máximo`;
  const conMonto = { monto: hasta, semanas: plazo };
  if (!r.creditos) return { ...conMonto, respuesta: "condicion", titulo: "Sí, pero empieza con poco", detalle: `${hastaTexto}${hasta ? ", lo que sueles prestar la primera vez" : ""}. No tiene historia contigo.` };
  if (c.score >= 0 && c.score < 50) return { ...conMonto, respuesta: "condicion", titulo: "Sí, solo con aval o garantía", detalle: `${hastaTexto}. Ha fallado seguido y conviene que alguien más responda.` };
  if (plazo < usual) return { ...conMonto, respuesta: "condicion", titulo: "Sí, pero a menos plazo", detalle: `${hastaTexto}. A ${semanas(usual)}, como la última vez, pasa tu límite de riesgo${r.ultimo && r.abiertos ? " y ese crédito todavía no lo termina" : ""}.` };
  if (c.score < 70) return { ...conMonto, respuesta: "condicion", titulo: "Sí, con cuidado", detalle: `${hastaTexto}. ${c.score < 0 ? "Aún tiene poca historia contigo." : "Paga, pero se ha atrasado; no le subas de ahí."}` };
  return { ...conMonto, respuesta: "si", titulo: "Sí se le puede prestar", detalle: `${hastaTexto}. ${antes.yaCumplio ? `Ya terminó bien un crédito de ${semanas(Math.round(r.largo!))}, así que se respeta ese plazo.` : "Ha cumplido y el riesgo está dentro de tu límite."}` };
}

export interface Razon { texto: string; dato?: string }
export function razones(d: DetalleScore): { favor: Razon[]; contra: Razon[] } {
  const { cliente: c, riesgo: r } = d;
  const favor: Razon[] = [], contra: Razon[] = [];
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;

  if (r.vencido > 0) contra.push({ texto: `Tiene ${plural(c.cuotasVencidas || 1, "cuota vencida", "cuotas vencidas")}; la más vieja, de hace ${plural(r.atraso, "día", "días")}`, dato: $$(r.vencido) });
  else if (r.n) favor.push({ texto: "Está al corriente: no debe nada vencido" });
  // Mismas cuentas que la calificación y los cuadros de cuotas, para que las cifras de la pantalla coincidan.
  const n = c.cuotasTotales, ultimas = d.cuotas.filter((q) => q.estado !== "por_pagar").sort((a, b) => a.vence.localeCompare(b.vence)).slice(-6), bien = ultimas.filter((q) => q.estado === "a_tiempo").length;
  if (n) (c.cuotasATiempo / n >= 0.7 ? favor : contra).push({ texto: `Pagó a tiempo ${c.cuotasATiempo} de ${n} cuotas`, dato: pct(c.cuotasATiempo, n) });
  if (n > 6 && ultimas.length === 6) (bien / 6 >= 0.7 ? favor : contra).push({ texto: `De sus últimas 6 cuotas, ${bien} a tiempo`, dato: pct(bien, 6) });
  if (r.terminados) favor.push({ texto: `Ya terminó de pagar ${plural(r.terminados, "crédito", "créditos")}`, ...(r.largo ? { dato: `hasta ${semanas(Math.max(1, Math.round(r.largo)))}` } : {}) });
  else if (r.creditos) contra.push({ texto: "Todavía no termina ningún crédito contigo" });
  if (r.pagoMax) favor.push({ texto: "Lo más que ha demostrado pagar por semana", dato: $$(r.pagoMax) });
  else if (r.n >= 3) contra.push({ texto: "No ha llevado bien ningún crédito completo: no se sabe cuánto aguanta" });
  if (r.carga > 0) (r.pagoMax && r.carga < r.pagoMax * 0.7 ? favor : contra).push({ texto: "Lo que hoy ya paga cada semana", dato: $$(r.carga) });
  if (r.libre != null) (r.carga <= r.libre * 0.3 ? favor : contra).push({ texto: "Le queda libre por semana, según sus ingresos y gastos", dato: $$(r.libre) });
  if (d.promesasRotas) contra.push({ texto: `Rompió ${plural(d.promesasRotas, "promesa de pago", "promesas de pago")}` });
  if (n < 10) contra.push({ texto: n ? `Solo le ha tocado pagar ${plural(n, "cuota", "cuotas")}: hay poca historia` : r.creditos ? "Aún no le vence ninguna cuota" : "No tiene historia contigo" });
  if (d.faltan.length) contra.push({ texto: `Falta en su ficha: ${d.faltan.join(", ").replace(/, ([^,]*)$/, " y $1")}` });
  return { favor, contra };
}

export interface FilaPuntos { parte: Parte; titulo: string; porque: string; puntos: number; tope: number }
export function filasPuntos(d: DetalleScore): FilaPuntos[] {
  const p = d.partes;
  if (!p) return [];
  const c = d.cliente, pagadas = c.cuotasATiempo + c.cuotasPagadasTarde, gracia = c.diasGracia ? ` (contando ${plural(c.diasGracia, "día", "días")} de gracia)` : "";
  const f = (parte: Parte, titulo: string, tope: number, porque: string) => ({ parte, titulo, tope, porque, puntos: Math.round(p[parte] * 10) / 10 || 0 });
  return [
    f("pago", "Paga sus cuotas", 45, c.cuotasTotales ? `Pagó ${pagadas} de las ${c.cuotasTotales} que ya le tocaban, aunque fuera tarde.` : "Aún no le toca pagar ninguna."),
    f("puntual", "Paga a tiempo", 15, pagadas ? `${c.cuotasATiempo} de las ${pagadas} que pagó fueron puntuales${gracia}.` : "No ha pagado ninguna cuota."),
    f("terminados", "Termina sus créditos", 15, `Terminó ${c.prestamosLiquidados} de ${plural(c.totalPrestamos, "crédito", "créditos")}.`),
    f("cantidad", "Créditos que ha tenido", 6, c.totalPrestamos >= 4 ? `Lleva ${c.totalPrestamos}: ya es cliente conocido.` : `Lleva ${c.totalPrestamos}. Con ${c.totalPrestamos >= 2 ? "4 llega al máximo" : "2 gana 3 puntos y con 4, los 6"}.`),
    f("monto", "Dinero que se le ha prestado", 4, `${$$(c.montoHistorico)} en total. ${c.montoHistorico >= 15000 ? "Pasa de $15,000." : `Con ${c.montoHistorico >= 5000 ? "$15,000 llega al máximo" : "$5,000 gana 2 puntos y con $15,000, los 4"}.`}`),
    f("vencidas", "Cuotas vencidas hoy", -20, c.cuotasVencidas ? `Tiene ${c.cuotasVencidas}; cada una quita 3 puntos, hasta 20.` : "No tiene ninguna."),
    f("atraso", "Su cuota más atrasada", -20, c.maxDiasAtraso ? `Lleva ${plural(c.maxDiasAtraso, "día", "días")} sin pagarse; a más días, más puntos quita.` : "No tiene atraso."),
    f("promedio", "Atraso promedio", -10, d.promedio ? `Lo vencido tiene en promedio ${d.promedio} días. Quita 0.3 puntos por día, hasta 10.` : "No tiene atraso."),
  ];
}

/** Qué la haría subir, de lo que falta más cerca a lo más lejano. Solo lo que de verdad la sube. */
export function comoSubir(d: DetalleScore): { texto: string; puntos: number }[] {
  const e = d.escenarios;
  if (!e) return [];
  const debe = (e.alCorriente != null);
  let previo = Math.max(0, d.cliente.score);
  return ([
    e.alCorriente != null && { texto: `Paga lo vencido (${$$(d.riesgo.vencido)})`, puntos: e.alCorriente },
    { texto: `${debe ? "Además paga" : "Paga"} 6 cuotas a tiempo`, puntos: e.seis },
    e.terminar != null && { texto: d.abiertos === 1 ? "Termina a tiempo el crédito que tiene" : `Termina a tiempo los ${d.abiertos} créditos que tiene`, puntos: e.terminar },
  ].filter(Boolean) as { texto: string; puntos: number }[]).filter((x) => { const sube = x.puntos > previo; if (sube) previo = x.puntos; return sube; });
}
