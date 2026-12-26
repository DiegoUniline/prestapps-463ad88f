// Comprobante de pago en PDF, con los campos que la empresa eligió en Configuración → Ticket.
import { PDFDocument, type PDFFont, rgb, StandardFonts } from "npm:pdf-lib@1.17.1";

/** Lo arma public._recibo_datos al registrar el pago. */
export interface ReciboDatos {
  empresa: string; empresa_telefono: string | null; empresa_direccion: string | null; simbolo: string;
  cliente: string; dni: string | null; telefono: string | null; folio: string; fecha: string; metodo: string;
  monto: number; mora: number; interes: number; capital: number; descuento: number;
  cuotas_pagadas: number; num_cuotas: number; saldo: number;
  /** Un cobro repartido entre varios créditos. */
  creditos?: { folio: string; monto: number; saldo: number }[];
  proxima_fecha: string | null; proxima_monto: number | null; cobrador: string | null;
}

export interface TicketConfig {
  ticket_encabezado?: string | null;
  ticket_pie?: string | null;
  ticket_campos?: Record<string, boolean> | null;
}

const ANCHO = 300, MARGEN = 20, UTIL = ANCHO - MARGEN * 2;
const GRIS = rgb(0.45, 0.45, 0.45), NEGRO = rgb(0.1, 0.1, 0.1), LINEA = rgb(0.85, 0.85, 0.85);

/** La letra estándar de PDF no tiene emojis ni algunos símbolos: se quitan en vez de fallar. */
function limpio(f: PDFFont, t: string): string {
  return [...t.replace(/\s+/g, " ").trim()].filter((c) => {
    try { f.encodeText(c); return true; } catch { return false; }
  }).join("").trim();
}

function partir(f: PDFFont, t: string, tam: number, ancho: number): string[] {
  const out: string[] = [];
  let linea = "";
  for (let p of limpio(f, t).split(" ")) {
    while (f.widthOfTextAtSize(p, tam) > ancho) {
      let n = p.length - 1;
      while (n > 1 && f.widthOfTextAtSize(p.slice(0, n), tam) > ancho) n--;
      if (linea) { out.push(linea); linea = ""; }
      out.push(p.slice(0, n));
      p = p.slice(n);
    }
    const junto = linea ? `${linea} ${p}` : p;
    if (f.widthOfTextAtSize(junto, tam) > ancho) { out.push(linea); linea = p; } else linea = junto;
  }
  if (linea) out.push(linea);
  return out;
}

export async function reciboPdf(d: ReciboDatos, cfg: TicketConfig = {}): Promise<Uint8Array> {
  const ver = (campo: string) => cfg.ticket_campos?.[campo] ?? true;
  const $ = (n: number | null) => d.simbolo + Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);

  // Se dibuja de arriba hacia abajo sobre una lista para conocer el alto de la página al final.
  const pasos: ((p: ReturnType<PDFDocument["addPage"]>, alto: number) => void)[] = [];
  let y = MARGEN;
  const centrado = (t: string | null | undefined, tam: number, f = normal, color = NEGRO) => {
    for (const l of partir(f, t || "", tam, UTIL)) {
      const yy = y + tam;
      pasos.push((p, alto) => p.drawText(l, { x: (ANCHO - f.widthOfTextAtSize(l, tam)) / 2, y: alto - yy, size: tam, font: f, color }));
      y += tam + 4;
    }
  };
  const raya = () => {
    const yy = y + 6;
    pasos.push((p, alto) => p.drawLine({ start: { x: MARGEN, y: alto - yy }, end: { x: ANCHO - MARGEN, y: alto - yy }, color: LINEA, thickness: 1 }));
    y += 14;
  };
  const fila = (etiqueta: string, valor: string | number | null, tam = 10, f = negrita) => {
    if (valor === null || valor === "") return;
    const x0 = MARGEN + f.widthOfTextAtSize(limpio(f, etiqueta), tam) + 10;
    partir(f, String(valor), tam, ANCHO - MARGEN - x0).forEach((l, i) => {
      const yy = y + tam;
      pasos.push((p, alto) => {
        if (i === 0) p.drawText(limpio(f, etiqueta), { x: MARGEN, y: alto - yy, size: tam, font: tam > 10 ? f : normal, color: tam > 10 ? NEGRO : GRIS });
        p.drawText(l, { x: ANCHO - MARGEN - f.widthOfTextAtSize(l, tam), y: alto - yy, size: tam, font: f, color: NEGRO });
      });
      y += tam + 5;
    });
  };

  centrado(cfg.ticket_encabezado || d.empresa, 14, negrita);
  if (d.empresa_telefono) centrado(`Tel. ${d.empresa_telefono}`, 9, normal, GRIS);
  centrado(d.empresa_direccion, 9, normal, GRIS);
  y += 4;
  centrado("Comprobante de pago", 11, negrita);
  raya();
  if (ver("prestamo_id")) fila("Folio", d.folio);
  if (ver("fecha_pago")) fila("Fecha", d.fecha);
  if (ver("metodo_pago")) fila("Método", d.metodo);
  if (ver("cliente_nombre")) fila("Cliente", d.cliente);
  if (ver("cliente_dni")) fila("Documento", d.dni);
  if (ver("cliente_telefono")) fila("Teléfono", d.telefono);
  raya();
  if (ver("aplicado_mora")) fila("A mora", $(d.mora));
  if (ver("aplicado_interes")) fila("A interés", $(d.interes));
  if (ver("aplicado_capital")) fila("A capital", $(d.capital));
  if (d.descuento > 0) fila("Descuento", $(d.descuento));
  if (ver("monto_recibido")) { y += 4; fila("Total pagado", $(d.monto), 14); }
  raya();
  const varios = (d.creditos?.length ?? 0) > 1 ? d.creditos! : [];
  for (const c of varios) {
    fila(c.folio, $(c.monto));
    if (ver("saldo_pendiente")) fila("Saldo", $(c.saldo), 10, normal);
  }
  if (varios.length) raya();
  else fila("Cuotas pagadas", `${d.cuotas_pagadas} de ${d.num_cuotas}`);
  if (ver("saldo_pendiente")) fila(varios.length ? "Saldo de estos créditos" : "Saldo restante", $(d.saldo));
  if (d.proxima_fecha) fila("Próximo vencimiento", `${d.proxima_fecha} · ${$(d.proxima_monto)}`);
  if (ver("cobrador")) fila("Cobrador", d.cobrador);
  raya();
  centrado(cfg.ticket_pie || "Gracias por su pago", 9, normal, GRIS);

  const alto = y + MARGEN;
  const pagina = doc.addPage([ANCHO, alto]);
  for (const p of pasos) p(pagina, alto);
  doc.setTitle(`Comprobante ${d.folio}`);
  return doc.save();
}
