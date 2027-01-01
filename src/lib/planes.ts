/** Lo que se cierra por plan. Las mismas claves están en planes.funciones. */
export type Funcion = "gps" | "riesgo" | "mensajes" | "supervision" | "cierre" | "crm" | "numeros" | "ia";

/** Textos de los planes a la venta. El precio que se cobra es el de la base. */
export const PLANES = [
  {
    nombre: "Básico", precio: 1200, usuarios: 3, lema: "Presta, cobra y ten tus cuentas claras.", mas: null,
    trae: ["Préstamos y clientes sin límite", "Cobranza y ruta en el celular, aun sin señal", "Cajas, gastos y comisiones", "Recibos y recordatorios por WhatsApp", "Tickets, contratos y reportes"],
  },
  {
    nombre: "Profesional", precio: 1380, usuarios: 4, lema: "Ubica tu cobranza y mide el riesgo.", mas: "Todo lo del Básico, más:",
    trae: ["Mapa GPS de clientes y cobros", "Riesgo: a quién, cuánto y a qué plazo", "Calificación de cada cliente", "Bandeja para contestar WhatsApp"],
  },
  {
    nombre: "Total", precio: 1500, usuarios: 5, lema: "Todo FINAMEC para hacer crecer tu cartera.", mas: "Todo lo del Profesional, más:",
    trae: ["Supervisión de tu equipo en vivo", "Cierre del día y a quién volver a prestarle", "Un WhatsApp para cada cobrador", "CRM de cobranza", "50 respuestas de IA al mes"],
  },
] as const;
export const USUARIO_EXTRA = 300;
/** El que se recomienda. */
export const PLAN_ESTRELLA = "Total";

/** Desde qué plan se abre y para qué sirve. */
export const FUNCIONES: Record<Funcion, { titulo: string; desde: "Profesional" | "Total"; sirve: string }> = {
  gps: { titulo: "Mapa GPS", desde: "Profesional", sirve: "Ve en el mapa a tus clientes y dónde se hizo cada cobro." },
  riesgo: { titulo: "Riesgo y calificación", desde: "Profesional", sirve: "Sabe a quién prestarle, cuánto y a qué plazo antes de soltar el dinero." },
  mensajes: { titulo: "Bandeja de WhatsApp", desde: "Profesional", sirve: "Contesta a tus clientes desde el sistema, con su saldo a la vista." },
  supervision: { titulo: "Supervisión", desde: "Total", sirve: "Mira en vivo a quién visitó cada cobrador, cuánto lleva y quién no pagó." },
  cierre: { titulo: "Cierre del día y volver a prestar", desde: "Total", sirve: "Resuelve cada visita sin pago y encuentra a quién ya puedes volver a prestarle." },
  crm: { titulo: "CRM de cobranza", desde: "Total", sirve: "Da seguimiento a cada cliente atrasado hasta que pague." },
  numeros: { titulo: "Un WhatsApp para cada cobrador", desde: "Total", sirve: "Cada cobrador con su número, todo en la misma bandeja." },
  ia: { titulo: "Agente de IA", desde: "Total", sirve: "Contesta tu WhatsApp con los datos reales de tu sistema." },
};

const RUTAS: [string, Funcion][] = [
  ["/mapa-gps", "gps"], ["/riesgo", "riesgo"], ["/scoring", "riesgo"], ["/mensajes", "mensajes"],
  ["/supervision", "supervision"], ["/productividad", "supervision"], ["/cierre", "cierre"], ["/prestar", "cierre"], ["/crm", "crm"],
];
/** La función del plan que necesita una pantalla, si necesita alguna. */
export const funcionDeRuta = (ruta: string): Funcion | null => RUTAS.find(([r]) => ruta === r || ruta.startsWith(`${r}/`))?.[1] ?? null;
