// Arma los mensajes de WhatsApp que salen por Hades y las plantillas que Meta debe aprobar.
// Texto libre y archivos solo se permiten si el cliente escribió en las últimas 24 horas; fuera de
// eso WhatsApp exige una plantilla aprobada.
import { hades, HadesError } from "./hades.ts";

const EJ = { cliente: "Ana López", empresa: "Mi Empresa", folio: "PRE-0001", monto: "$500.00" };

/** Textos fijos: cambiar uno exige otro nombre para que Meta lo revise como plantilla nueva. */
export const PLANTILLAS: Record<string, { texto: string; ejemplo: string[]; categoria?: "MARKETING" }> = {
  finamec_recibo_pago: {
    texto: "Hola {{1}}, {{2}} recibió tu pago de {{3}}.\n\nFolio: {{4}}\nMétodo: {{5}}\nSaldo restante: {{6}}\nPróximo vencimiento: {{7}}\n\nGracias por tu pago.",
    ejemplo: [EJ.cliente, EJ.empresa, EJ.monto, EJ.folio, "Efectivo", "$1,500.00", "15/01/2027"],
  },
  finamec_cuota_por_vencer: {
    texto: "Hola {{1}}, {{2}} te recuerda que tu cuota {{3}} por {{4}} vence el {{5}}.\n\nSi ya la pagaste, no hagas caso de este mensaje.",
    ejemplo: [EJ.cliente, EJ.empresa, "#3 de 12", EJ.monto, "15/01/2027"],
  },
  finamec_cuota_vencida: {
    texto: "Hola {{1}}, {{2}} te informa que tienes un saldo vencido de {{3}} en las cuotas {{4}}.\n\nPonte en contacto con nosotros para ponerte al corriente. Si ya pagaste, no hagas caso de este mensaje.",
    ejemplo: [EJ.cliente, EJ.empresa, EJ.monto, "#3, #4"],
  },
  finamec_link_pago: {
    texto: "Hola {{1}}, ya puedes pagar {{2}} de tu crédito {{3}} con {{4}} en este enlace seguro:\n{{5}}\n\nTu pago se registra solo y te enviamos el comprobante.",
    ejemplo: [EJ.cliente, EJ.monto, EJ.folio, EJ.empresa, "https://api.hades.mx/v1/pagar/ejemplo"],
  },
  // Para volver a escribirle a quien no ha escrito en 24 horas.
  finamec_contacto: {
    texto: "Hola {{1}}, {{2}} quiere hablar contigo sobre tu crédito.\n\nResponde este mensaje y te atendemos.",
    ejemplo: [EJ.cliente, EJ.empresa],
  },
  finamec_app_cliente: {
    texto: "Hola {{1}}, ya puedes ver tus préstamos de {{2}} en tu celular: cuánto debes, cuándo te toca y tus recibos.\n\nEntra con tu número de celular:\n{{3}}\n\nNunca te pediremos contraseñas.",
    ejemplo: ["Ana", EJ.empresa, "https://finamec.com/c/ejemplo"],
  },
  finamec_tramite: {
    texto: "Hola {{1}}, {{2}} te invita a terminar tu trámite desde tu celular: fotos de tus documentos y tu firma. Toma unos 3 minutos.\n\nEntra aquí, el enlace vence en 48 horas:\n{{3}}\n\nNunca te pediremos contraseñas ni dinero.",
    ejemplo: ["Ana", EJ.empresa, "https://finamec.com/t/ejemplo"],
  },
  finamec_contrato_firmado: {
    texto: "Hola {{1}}, tu contrato con {{2}} quedó firmado. Descarga tu copia aquí:\n{{3}}\n\nGuárdala para cualquier aclaración.",
    ejemplo: ["Ana", EJ.empresa, "https://finamec.com/f/ejemplo"],
  },
  // Volver a prestar. Es promoción: Meta la rechaza como mensaje de servicio.
  finamec_oferta: {
    texto: "Hola, {{1}}. Has pagado muy bien y en {{2}} ya puedes pedir hasta {{3}}.\n\nSerían {{4}}.\n\nSi lo quieres, elige aquí cuánto:\n{{5}}\n\nSujeto a aprobación.",
    ejemplo: ["Ana", EJ.empresa, "$8,000", "12 pagos de $800 por semana", "https://finamec.com/o/ejemplo"],
    categoria: "MARKETING",
  },
};

export const plantillaAlta = (nombre: string) => ({
  name: nombre,
  language: "es_MX",
  category: PLANTILLAS[nombre].categoria ?? "UTILITY",
  components: [{ type: "BODY", text: PLANTILLAS[nombre].texto, example: { body_text: [PLANTILLAS[nombre].ejemplo] } }],
});

export interface MensajeWa {
  telefono: string;
  texto: string;
  mediaUrl?: string | null;
  mediaTipo?: string | null;
  mediaNombre?: string | null;
  mediaMime?: string | null;
  /** Nota de voz ya subida a WhatsApp. */
  vozId?: string | null;
  /** Id de WhatsApp del mensaje que se está contestando. */
  respondeA?: string | null;
  plantilla?: string | null;
  variables?: unknown[] | null;
}

// Meta rechaza variables vacías, con saltos de línea o con más de 4 espacios seguidos.
export const variable = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim() || "-";

export function cuerpoMensaje(conexionId: string, m: MensajeWa, ventanaAbierta: boolean, estados: Record<string, string>) {
  const base = { conexion_id: conexionId, para: m.telefono, ...(ventanaAbierta && m.respondeA ? { responde_a: m.respondeA } : {}) };
  if (ventanaAbierta) {
    if (m.vozId) return { ...base, mensaje: { type: "audio", audio: { id: m.vozId, voice: true } } };
    if (m.mediaUrl && m.mediaTipo === "image") return { ...base, imagen: m.mediaUrl, texto: m.texto };
    if (m.mediaUrl && m.mediaTipo === "video") return { ...base, video: m.mediaUrl, texto: m.texto };
    if (m.mediaUrl && m.mediaTipo === "audio") return { ...base, audio: m.mediaUrl };
    if (m.mediaUrl) return { ...base, documento: { url: m.mediaUrl, nombre: m.mediaNombre || "documento.pdf" }, texto: m.texto };
    return { ...base, texto: m.texto };
  }
  if (!m.plantilla || !m.variables?.length) {
    throw new HadesError("El cliente no te ha escrito en las últimas 24 horas y WhatsApp no permite este mensaje", 409, "sin_ventana", false);
  }
  if (estados[m.plantilla]?.toUpperCase() !== "APPROVED") {
    throw new HadesError("Meta aún no aprueba la plantilla de este mensaje", 409, "plantilla_pendiente", true);
  }
  return {
    ...base,
    mensaje: {
      type: "template",
      template: {
        name: m.plantilla,
        language: { code: "es_MX" },
        components: [{ type: "body", parameters: m.variables.map((v) => ({ type: "text", text: variable(v) })) }],
      },
    },
  };
}

export interface ResultadoWa {
  success: boolean;
  error: string | null;
  /** El error no se arregla reintentando. */
  permanente?: boolean;
  mensajeId?: string | null;
}

export async function enviarPorHades(
  conexionId: string, m: MensajeWa, ventanaAbierta: boolean, estados: Record<string, string>, clave: string,
): Promise<ResultadoWa> {
  try {
    const d = await hades<{ mensaje_id?: string }>("/mensajes", { cuerpo: cuerpoMensaje(conexionId, m, ventanaAbierta, estados), clave });
    return { success: true, error: null, mensajeId: d.mensaje_id ?? null };
  } catch (e) {
    if (!(e instanceof HadesError)) throw e;
    return { success: false, error: e.message, permanente: !e.transitorio };
  }
}

/** Reacciona a un mensaje; vacío la quita. */
export async function reaccionarPorHades(conexionId: string, telefono: string, externoId: string, emoji: string) {
  await hades("/mensajes", { cuerpo: { conexion_id: conexionId, para: telefono, reaccion: { mensaje_id: externoId, emoji } }, clave: `finamec-reaccion-${crypto.randomUUID()}` });
}

/** Mismo formato para lo que se envía y lo que llega: 521… de México pasa a 52…. */
export const telefonoCanonico = (t: string) => t.replace(/\D/g, "").replace(/^521(\d{10})$/, "52$1");
