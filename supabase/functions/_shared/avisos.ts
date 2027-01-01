// Lo que FINAMEC le avisa a las empresas: el mismo aviso por correo y por WhatsApp. Puro: sin red ni base.
import { boton, escapar, plantilla } from "./correo.ts";

/** Una fila de avisos_plataforma_tomar(). */
export interface Aviso {
  id: string; tipo: string; canal: "correo" | "whatsapp"; clave: string; datos: Record<string, string | number | null>;
  empresa_id: string; empresa: string; telefono: string | null; responsable: string | null; correo: string | null; plan: string | null;
  estado: string | null; vence: string | null; sola: boolean; fecha: string; total: number;
}

interface Correo { asunto: string; etiqueta: string; titulo: string; bajada: string; filas?: [string, string][]; texto?: string; boton?: [string, string] }
interface Definicion {
  titulo: string;
  /** Plantilla de Meta. Cambiar el texto exige otro nombre, para que lo revise como nueva. */
  nombre: string; texto: string; ejemplo: string[];
  variables: (a: Aviso) => string[];
  /** Sin esto, el correo se arma aparte (altas). */
  correo?: (a: Aviso) => Correo;
}

/** Los nombres los escribe quien se registra, tal vez con el teléfono o correo de otra persona: si traen una liga, no se repiten. */
export const limpio = (t: string | null | undefined) => {
  const s = (t ?? "").replace(/\s+/g, " ").trim();
  return s && s.length <= 60 && !/https?:|www\.|\.[a-z]{2,}|[@/\\]/i.test(s) ? s : "";
};
const nombre = (a: Aviso) => limpio(a.responsable).split(" ")[0] || "qué tal";
const empresa = (a: Aviso) => limpio(a.empresa) || "tu empresa";
const d = (a: Aviso, k: string) => String(a.datos?.[k] ?? "").trim() || "Sin dato";
const SUSCRIPCION = "https://finamec.com/mi-suscripcion";
const liga = (a: Aviso) => (/^https:\/\//.test(String(a.datos?.link ?? "")) ? String(a.datos.link) : SUSCRIPCION);

export const AVISOS: Record<string, Definicion> = {
  bienvenida: {
    titulo: "Bienvenida", nombre: "finamec_sis_bienvenida",
    texto: "Hola {{1}}, la cuenta de {{2}} en FINAMEC ya está activa.\n\nTu prueba gratis termina el {{3}}.\n\nEntra con tu correo y contraseña:\nhttps://finamec.com/login\n\nSi necesitas ayuda para configurarla, responde este mensaje.",
    ejemplo: ["Ana", "Mi Empresa", "08/01/2027"],
    variables: (a) => [nombre(a), empresa(a), a.vence ?? "en 7 días"],
  },
  prueba_por_vencer: {
    titulo: "La prueba termina mañana", nombre: "finamec_sis_prueba_termina",
    texto: "Hola {{1}}, la prueba gratis de {{2}} en FINAMEC termina el {{3}}.\n\nPara seguir usando tu cuenta, elige tu plan aquí:\nhttps://finamec.com/mi-suscripcion\n\nTu información se conserva.",
    ejemplo: ["Ana", "Mi Empresa", "08/01/2027"],
    variables: (a) => [nombre(a), empresa(a), a.vence ?? "mañana"],
    correo: (a) => ({
      asunto: "Tu prueba de FINAMEC termina mañana", etiqueta: "Tu prueba gratis", titulo: "Termina mañana", bajada: `Elige tu plan para que <b>${escapar(empresa(a))}</b> siga trabajando sin pausa.`,
      filas: [["Último día", a.vence ?? "Mañana"]], texto: "Tus clientes, préstamos y pagos se conservan tal como los dejaste.", boton: ["Elegir mi plan", SUSCRIPCION],
    }),
  },
  pago_recibido: {
    titulo: "Pago recibido", nombre: "finamec_sis_pago_recibido",
    texto: "Hola {{1}}, recibimos el pago de la suscripción de {{2}} en FINAMEC.\n\nMonto: {{3}}\nFactura: {{4}}\nPróximo cobro: {{5}}\n\nGracias por tu pago.",
    ejemplo: ["Ana", "Mi Empresa", "$999.00 MXN", "FAC-2027-0001", "01/02/2027"],
    variables: (a) => [nombre(a), empresa(a), d(a, "monto"), d(a, "factura"), d(a, "proximo")],
    correo: (a) => ({
      asunto: "Recibimos tu pago", etiqueta: "Pago recibido", titulo: d(a, "monto"), bajada: `La suscripción de <b>${escapar(empresa(a))}</b> está al día.`,
      filas: [["Factura", d(a, "factura")], ["Próximo cobro", d(a, "proximo")]], texto: "Gracias por tu pago.", boton: ["Ver mi suscripción", SUSCRIPCION],
    }),
  },
  pago_fallido: {
    titulo: "No pasó el cobro", nombre: "finamec_sis_pago_fallido",
    texto: "Hola {{1}}, no pudimos cobrar la suscripción de {{2}} en FINAMEC.\n\nMonto: {{3}}\nMotivo: {{4}}\n\nRevisa o cambia tu tarjeta aquí:\nhttps://finamec.com/mi-suscripcion\n\nSi necesitas ayuda, responde este mensaje.",
    ejemplo: ["Ana", "Mi Empresa", "$999.00 MXN", "Fondos insuficientes"],
    variables: (a) => [nombre(a), empresa(a), d(a, "monto"), d(a, "motivo")],
    correo: (a) => ({
      asunto: "No pudimos cobrar tu suscripción", etiqueta: "Cobro pendiente", titulo: "Tu pago no pasó", bajada: `No pudimos cobrar la suscripción de <b>${escapar(empresa(a))}</b>.`,
      filas: [["Monto", d(a, "monto")], ["Motivo", d(a, "motivo")]], texto: "Revisa que tu tarjeta tenga fondos o cambia a otra.", boton: ["Revisar mi tarjeta", SUSCRIPCION],
    }),
  },
  factura_lista: {
    titulo: "Factura del mes", nombre: "finamec_sis_factura",
    texto: "Hola {{1}}, ya está la factura de {{2}} en FINAMEC.\n\nFactura: {{3}}\nTotal: {{4}}\nForma de pago: {{5}}\n\nPuedes verla aquí:\nhttps://finamec.com/mi-suscripcion\n\nSi tienes dudas, responde este mensaje.",
    ejemplo: ["Ana", "Mi Empresa", "FAC-2027-0001", "$999.00 MXN", "Se cobra a tu tarjeta"],
    variables: (a) => [nombre(a), empresa(a), d(a, "factura"), d(a, "monto"), d(a, "forma")],
    correo: (a) => ({
      asunto: `Tu factura ${d(a, "factura")}`, etiqueta: "Factura del mes", titulo: d(a, "monto"), bajada: `Ya está la factura de <b>${escapar(empresa(a))}</b>.`,
      filas: [["Factura", d(a, "factura")], ["Forma de pago", d(a, "forma")]], boton: ["Ver mi factura", SUSCRIPCION],
    }),
  },
  pago_pendiente: {
    titulo: "Pago pendiente", nombre: "finamec_sis_pago_pendiente",
    texto: "Hola {{1}}, la suscripción de {{2}} en FINAMEC sigue pendiente de pago.\n\nTiempo para pagar antes de que se pause el servicio: {{3}}.\n\nPaga aquí:\nhttps://finamec.com/mi-suscripcion\n\nSi ya pagaste, no hagas caso de este mensaje.",
    ejemplo: ["Ana", "Mi Empresa", "2 días"],
    variables: (a) => [nombre(a), empresa(a), d(a, "plazo")],
    correo: (a) => ({
      asunto: "Tu suscripción está pendiente de pago", etiqueta: "Pago pendiente", titulo: `Te queda${a.datos?.plazo === "1 día" ? "" : "n"} ${d(a, "plazo")}`,
      bajada: `Después de ese plazo se pausa el servicio de <b>${escapar(empresa(a))}</b>.`, texto: "Si ya pagaste, no hagas caso de este correo.", boton: ["Pagar mi suscripción", SUSCRIPCION],
    }),
  },
  cuenta_pausada: {
    titulo: "Cuenta pausada", nombre: "finamec_sis_cuenta_pausada",
    texto: "Hola {{1}}, el servicio de {{2}} en FINAMEC está en pausa porque no recibimos el pago.\n\nPara reactivarlo, paga aquí:\nhttps://finamec.com/mi-suscripcion\n\nTu información está segura. Si necesitas ayuda, responde este mensaje.",
    ejemplo: ["Ana", "Mi Empresa"],
    variables: (a) => [nombre(a), empresa(a)],
    correo: (a) => ({
      asunto: "Pausamos tu cuenta de FINAMEC", etiqueta: "Cuenta en pausa", titulo: "No recibimos tu pago", bajada: `El servicio de <b>${escapar(empresa(a))}</b> está en pausa.`,
      texto: "Al pagar se reactiva. Tu información está segura: no se borra nada.", boton: ["Reactivar mi cuenta", SUSCRIPCION],
    }),
  },
  suscripcion_por_vencer: {
    titulo: "La suscripción vence mañana", nombre: "finamec_sis_suscripcion_vence",
    texto: "Hola {{1}}, la suscripción de {{2}} en FINAMEC vence el {{3}}.\n\nPlan: {{4}}\n\nRenueva aquí:\n{{5}}\n\nSi ya pagaste, no hagas caso de este mensaje.",
    ejemplo: ["Ana", "Mi Empresa", "08/01/2027", "Básico", SUSCRIPCION],
    variables: (a) => [nombre(a), empresa(a), a.vence ?? "mañana", a.plan ?? "Sin elegir", liga(a)],
    correo: (a) => ({
      asunto: "Tu suscripción vence mañana", etiqueta: "Renueva tu plan", titulo: "Vence mañana", bajada: `Renueva para que <b>${escapar(empresa(a))}</b> siga trabajando sin pausa.`,
      filas: [["Plan", a.plan ?? "Sin elegir"], ["Vence", a.vence ?? "Mañana"]], boton: ["Renovar ahora", liga(a)],
    }),
  },
  cobros_fallidos: {
    titulo: "Cobros a clientes que no pasaron", nombre: "finamec_sis_cobros_fallidos",
    texto: "Hola {{1}}, hoy no pasaron {{2}} cobros automáticos a clientes de {{3}}.\n\nRevisa sus tarjetas en FINAMEC:\nhttps://finamec.com\n\nSi necesitas ayuda, responde este mensaje.",
    ejemplo: ["Ana", "3", "Mi Empresa"],
    variables: (a) => [nombre(a), d(a, "cuantos"), empresa(a)],
    correo: (a) => ({
      asunto: "Cobros automáticos que no pasaron", etiqueta: "Cobros a tus clientes", titulo: `${d(a, "cuantos")} sin cobrar hoy`, bajada: `Son cobros automáticos a clientes de <b>${escapar(empresa(a))}</b>.`,
      texto: "Revisa la tarjeta de cada cliente en FINAMEC.", boton: ["Entrar a FINAMEC", "https://finamec.com"],
    }),
  },
  // Al dueño de la plataforma.
  dueno_alta: {
    titulo: "A ti: empresa nueva", nombre: "finamec_sis_dueno_alta",
    texto: "Se registró una empresa en FINAMEC.\n\nEmpresa: {{1}}\nResponsable: {{2}}\nTeléfono: {{3}}\nCorreo: {{4}}\n\nRevísala en el panel de administración.",
    ejemplo: ["Mi Empresa", "Ana López", "+52 555 111 2222", "ana@ejemplo.com"],
    variables: (a) => [a.empresa, a.responsable ?? "", a.telefono ? `+${a.telefono}` : "", a.correo ?? ""],
  },
  dueno_pago: {
    titulo: "A ti: una empresa pagó", nombre: "finamec_sis_dueno_pago",
    texto: "Una empresa pagó su suscripción de FINAMEC.\n\nEmpresa: {{1}}\nMonto: {{2}}\nFactura: {{3}}\n\nRevísala en el panel de administración.",
    ejemplo: ["Mi Empresa", "$999.00 MXN", "FAC-2027-0001"],
    variables: (a) => [a.empresa, d(a, "monto"), d(a, "factura")],
    correo: (a) => ({
      asunto: `${a.empresa.replace(/\s+/g, " ").slice(0, 80)} pagó ${d(a, "monto")}`, etiqueta: "Pago de una empresa", titulo: d(a, "monto"), bajada: `<b>${escapar(a.empresa)}</b> pagó su suscripción.`,
      filas: [["Factura", d(a, "factura")], ["Próximo cobro", d(a, "proximo")]], boton: ["Ver en el panel", "https://finamec.com/super-admin"],
    }),
  },
  dueno_atencion: {
    titulo: "A ti: una empresa no pagó", nombre: "finamec_sis_dueno_atencion",
    texto: "Una empresa de FINAMEC necesita seguimiento.\n\nEmpresa: {{1}}\nMotivo: {{2}}\n\nRevísala en el panel de administración.",
    ejemplo: ["Mi Empresa", "No pasó el cobro de $999.00 MXN"],
    variables: (a) => [a.empresa, d(a, "motivo")],
    correo: (a) => ({
      asunto: `Revisa a ${a.empresa.replace(/\s+/g, " ").slice(0, 80)}`, etiqueta: "Necesita seguimiento", titulo: a.empresa, bajada: escapar(d(a, "motivo")), boton: ["Ver en el panel", "https://finamec.com/super-admin"],
    }),
  },
};

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }> };

/** Deja el aviso en la cola (correo y WhatsApp). La clave evita repetirlo. Nunca lanza: un aviso no detiene un cobro. */
export async function avisar(db: Rpc, empresaId: string, tipo: string, clave: string, datos: Record<string, unknown> = {}) {
  const { error } = await db.rpc("avisar_plataforma", { p_empresa: empresaId, p_tipo: tipo, p_clave: clave, p_datos: datos });
  if (error) console.error("Aviso", tipo, clave, error.message);
}

export const pesos = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;
/** "2027-01-31" → "31/01/2027" */
export const fecha = (f: string | null | undefined) => (f ?? "").slice(0, 10).split("-").reverse().join("/") || null;

export const esDueno = (tipo: string) => tipo.startsWith("dueno_");

/** El mensaje ya con sus datos, para guardarlo y mostrarlo. */
export const llenar = (texto: string, variables: string[]) => texto.replace(/\{\{(\d+)\}\}/g, (_, i) => variables[Number(i) - 1] || "-");

/** Datos que puede llevar una plantilla propia: se escriben {empresa} y se llenan solos con cada empresa. */
export const DATOS: Record<string, { ejemplo: string; valor: (a: Pick<Aviso, "empresa" | "responsable" | "plan" | "vence">) => string }> = {
  nombre: { ejemplo: "Ana", valor: (a) => limpio(a.responsable).split(" ")[0] || "qué tal" },
  empresa: { ejemplo: "Mi Empresa", valor: (a) => limpio(a.empresa) || "tu empresa" },
  plan: { ejemplo: "Básico", valor: (a) => a.plan ?? "Sin elegir" },
  vence: { ejemplo: "08/01/2027", valor: (a) => a.vence ?? "Sin fecha" },
};
export interface Propia { id: string; nombre: string; titulo: string; categoria: "UTILITY" | "MARKETING"; texto: string }

const usados = (texto: string) => [...texto.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
/** Lo que Meta rechazaría, dicho claro. null = está bien. */
export function revisarTexto(texto: string): string | null {
  const t = texto.trim(), malo = usados(t).find((k) => !(k in DATOS));
  if (t.length < 10) return "Escribe el mensaje";
  if (t.length > 1000) return "El mensaje es muy largo: máximo 1,000 letras";
  if (malo) return `{${malo}} no existe. Usa: ${Object.keys(DATOS).map((k) => `{${k}}`).join(", ")}`;
  if (/[{}]/.test(t.replace(/\{\w+\}/g, ""))) return "Hay una llave { } suelta en el mensaje";
  if (/^\{\w+\}|\{\w+\}[.,;:!?]?$/.test(t)) return "El mensaje no puede empezar ni terminar con un dato. Agrega unas palabras";
  if (/\}\s*\{/.test(t)) return "Separa los datos con alguna palabra";
  if (/\n{3,}/.test(t)) return "Deja máximo un renglón vacío entre párrafos";
  return null;
}
/** {empresa} → {{1}}, en el orden en que aparecen. */
export const plantillaPropia = (p: Propia) => {
  const v = usados(p.texto); let i = 0;
  return {
    name: p.nombre, language: "es_MX", category: p.categoria,
    components: [{ type: "BODY", text: p.texto.replace(/\{\w+\}/g, () => `{{${++i}}}`), ...(v.length ? { example: { body_text: [v.map((k) => DATOS[k].ejemplo)] } } : {}) }],
  };
};
export const variablesPropia = (texto: string, a: Pick<Aviso, "empresa" | "responsable" | "plan" | "vence">) => usados(texto).map((k) => DATOS[k].valor(a));
export const llenarPropia = (texto: string, v: string[]) => { let i = 0; return texto.replace(/\{\w+\}/g, () => v[i++] || "-"); };

/** El código para entrar usa la plantilla de seguridad de Meta: el texto lo pone WhatsApp. */
export const CODIGO = "finamec_sis_codigo";

/** Todas las plantillas del número de FINAMEC, como se le piden a Meta. */
export const plantillasSistema = (): Record<string, unknown> => ({
  ...Object.fromEntries(Object.values(AVISOS).map((x) => [x.nombre, {
    name: x.nombre, language: "es_MX", category: "UTILITY", components: [{ type: "BODY", text: x.texto, example: { body_text: [x.ejemplo] } }],
  }])),
  [CODIGO]: {
    name: CODIGO, language: "es_MX", category: "AUTHENTICATION",
    components: [{ type: "BODY", add_security_recommendation: true }, { type: "FOOTER", code_expiration_minutes: 10 }, { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: "Copiar código" }] }],
  },
});

export function correoAviso(a: Aviso): { asunto: string; html: string } {
  const c = AVISOS[a.tipo].correo!(a), dueno = esDueno(a.tipo);
  const filas = (c.filas ?? []).map(([k, v], i) => { const b = i ? "border-top:1px solid #E4E4E7;" : ""; return `<tr><td valign="top" style="padding:12px 12px 12px 0;${b}font-size:14px;line-height:20px;color:#5F5F68;white-space:nowrap">${escapar(k)}</td><td align="right" style="padding:12px 0;${b}font-size:15px;line-height:20px;font-weight:700;color:#161619;word-break:break-word">${escapar(v)}</td></tr>`; }).join("");
  const ayuda = `https://wa.me/523171035768?text=${encodeURIComponent("Hola, necesito ayuda con mi suscripción de FINAMEC.")}`;
  const contenido = [
    filas && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:20px">${filas}</table>`,
    c.texto && `<div style="padding-bottom:20px;font-size:15px;line-height:23px;color:#161619">${c.texto}</div>`,
    c.boton && boton(c.boton[0], escapar(c.boton[1])),
    !dueno && `<div style="padding-top:18px;text-align:center;font-size:14px;line-height:21px;color:#5F5F68">¿Dudas? <a href="${ayuda}" target="_blank" style="color:#B80A39;font-weight:700;text-decoration:none">Escríbenos por WhatsApp</a></div>`,
  ].filter(Boolean).join("");
  return {
    asunto: c.asunto,
    html: plantilla({
      previo: c.bajada.replace(/<[^>]+>/g, ""), etiqueta: c.etiqueta, titulo: escapar(c.titulo), bajada: c.bajada, contenido,
      pie: dueno ? "Te avisamos de los pagos y pendientes de tus empresas." : "Recibes este correo porque administras una cuenta en finamec.com.",
    }),
  };
}
