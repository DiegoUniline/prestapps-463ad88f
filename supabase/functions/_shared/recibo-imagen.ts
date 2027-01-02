// Recibo de pago como imagen: se ve completo en el chat sin abrir nada.
import { ANCHOS } from "./recibo-anchos.ts";

/** Lo arma public._recibo_datos al registrar el pago. */
export interface ReciboDatos {
  /** Con él cualquiera confirma el pago en <sitio>/r/<codigo>. */
  codigo?: string;
  empresa: string; empresa_telefono: string | null; empresa_direccion: string | null; simbolo: string;
  cliente: string; dni: string | null; telefono: string | null; folio: string; fecha: string; metodo: string;
  monto: number; mora: number; interes: number; capital: number; descuento: number;
  /** Parte del capital que se abonó de más y el interés que por eso ya no se cobra. */
  abono?: number; ahorro?: number;
  cuotas_pagadas: number; num_cuotas: number; saldo: number; tipo?: string; capital_debe?: number | null;
  /** Un cobro repartido entre varios créditos. */
  creditos?: { folio: string; monto: number; saldo: number }[];
  proxima_fecha: string | null; proxima_monto: number | null; cobrador: string | null;
}

export interface TicketConfig {
  ticket_encabezado?: string | null;
  ticket_pie?: string | null;
  ticket_campos?: Record<string, boolean> | null;
}

type Peso = 500 | 700;
const ANCHO = 900, M = 56, UTIL = ANCHO - M * 2;
const TINTA = "#161619", GRIS = "#6B7280", LINEA = "#E5E7EB", FONDO = "#F4F5F7", VERDE = "#15803D";

/** Quita lo que la letra no puede dibujar; las letras "decoradas" de los nombres (𝐊𝐀𝐑𝐋𝐀) vuelven a normales. */
export const limpio = (t: string | null | undefined) =>
  [...(t ?? "").normalize("NFKC").normalize("NFC").replace(/\s+/g, " ")].filter((c) => c in ANCHOS[500]).join("").replace(/ +/g, " ").trim();

const ancho = (t: string, tam: number, peso: Peso) => [...t].reduce((s, c) => s + (ANCHOS[peso][c] ?? 600), 0) * tam / 1000;
const xml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function cabe(t: string, tam: number, peso: Peso, max: number): string {
  if (ancho(t, tam, peso) <= max) return t;
  let s = t;
  while (s && ancho(s + "...", tam, peso) > max) s = s.slice(0, -1);
  return s.trimEnd() + "...";
}

function renglones(t: string, tam: number, peso: Peso, max: number, tope: number): string[] {
  const out: string[] = [];
  let l = "";
  for (const p of t.split(" ")) {
    const j = l ? `${l} ${p}` : p;
    if (l && ancho(j, tam, peso) > max) { out.push(l); l = p; } else l = j;
  }
  if (l) out.push(l);
  if (out.length > tope) out.splice(tope - 1, out.length, out.slice(tope - 1).join(" "));
  return out.map((x) => cabe(x, tam, peso, max));
}

const dia = (f: string) => f.split("/").reverse().join("");
/** La siguiente cuota ya venció el día del pago. */
export const vaAtrasado = (d: ReciboDatos) => !!d.proxima_fecha && dia(d.proxima_fecha) < dia(d.fecha.slice(0, 10));
export const dinero = (d: ReciboDatos, n: number | null) =>
  d.simbolo + Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const partido = (c: string) => c.match(/.{1,4}/g)!.join("-");
const enlaceRecibo = (d: ReciboDatos, sitio?: string) => (sitio && d.codigo ? `${sitio.replace(/\/$/, "")}/r/${partido(d.codigo)}` : null);

export function reciboSvg(d: ReciboDatos, cfg: TicketConfig = {}, logo?: string | null, sitio?: string): { svg: string; alto: number } {
  const ver = (campo: string) => cfg.ticket_campos?.[campo] ?? true;
  const $ = (n: number | null) => limpio(dinero(d, n));
  const g: string[] = [];
  let y = 0;
  const texto = (t: string, x: number, yy: number, tam: number, peso: Peso = 500, color = TINTA, ancla = "start") =>
    g.push(`<text x="${x}" y="${yy}" font-family="Inter" font-size="${tam}" font-weight="${peso}" fill="${color}" text-anchor="${ancla}">${xml(t)}</text>`);

  // Empresa
  const nombre = limpio(cfg.ticket_encabezado) || limpio(d.empresa) || "Recibo";
  if (logo) {
    g.push(`<image href="${logo}" x="${M}" y="44" width="96" height="96" preserveAspectRatio="xMidYMid meet"/>`);
  } else {
    g.push(`<circle cx="${M + 44}" cy="92" r="44" fill="${TINTA}"/>`);
    texto(nombre[0].toUpperCase(), M + 44, 108, 44, 700, "#FFFFFF", "middle");
  }
  const xe = M + 116, contacto = [limpio(d.empresa_telefono), limpio(d.empresa_direccion)].filter(Boolean).join(" · ");
  texto(cabe(nombre, 38, 700, ANCHO - M - xe), xe, contacto ? 88 : 105, 38, 700);
  if (contacto) texto(cabe(contacto, 25, 500, ANCHO - M - xe), xe, 126, 25, 500, GRIS);
  y = 176;

  // Lo que pagó
  g.push(`<rect x="${M}" y="${y}" width="${UTIL}" height="270" rx="28" fill="${VERDE}"/>`);
  g.push(`<circle cx="${M + 62}" cy="${y + 66}" r="26" fill="#FFFFFF"/><path d="M${M + 50} ${y + 67} l9 9 l17 -18" fill="none" stroke="${VERDE}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`);
  texto("Pago recibido", M + 104, y + 78, 34, 700, "#FFFFFF");
  const monto = $(d.monto);
  const tam = Math.min(96, 96 * (UTIL - 72) / ancho(monto, 96, 700));
  texto(monto, M + 36, y + 190, tam, 700, "#FFFFFF");
  const cuando = [ver("fecha_pago") && limpio(d.fecha), ver("metodo_pago") && limpio(d.metodo)].filter(Boolean).join(" · ");
  if (cuando) texto(cabe(cuando, 28, 500, UTIL - 72), M + 36, y + 238, 28, 500, "#FFFFFF");
  y += 270 + 28;

  // Detalle
  const varios = (d.creditos?.length ?? 0) > 1 ? d.creditos! : [];
  const fila = (etiqueta: string, valor: string | null | undefined) => {
    const v = limpio(valor);
    if (!v) return;
    const max = UTIL - ancho(etiqueta, 28, 500) - 32;
    texto(etiqueta, M, y + 34, 28, 500, GRIS);
    renglones(v, 29, 700, max, 2).forEach((l) => { texto(l, ANCHO - M, y + 34, 29, 700, TINTA, "end"); y += 38; });
    y += 12;
  };
  if (ver("cliente_nombre")) fila("Cliente", d.cliente);
  if (ver("cliente_dni")) fila("Documento", d.dni);
  if (ver("prestamo_id") && !varios.length) fila("Crédito", d.folio);
  for (const c of varios) fila(limpio(c.folio), ver("saldo_pendiente") ? `${$(c.monto)} · queda ${$(c.saldo)}` : $(c.monto));
  // El desglose solo aporta si el pago cubrió algo más que capital.
  const abono = Number(d.abono ?? 0), capital = Math.round((d.capital - abono) * 100) / 100;
  if (d.mora > 0 || d.interes > 0 || abono > 0) {
    if (ver("aplicado_capital") && capital > 0) fila("A capital", $(capital));
    if (ver("aplicado_interes") && d.interes > 0) fila("A interés", $(d.interes));
    if (ver("aplicado_mora") && d.mora > 0) fila("A mora", $(d.mora));
  }
  if (abono > 0) fila("Abono a capital", $(abono));
  if (Number(d.ahorro ?? 0) > 0) fila("Interés que ya no pagas", $(Number(d.ahorro)));
  if (d.descuento > 0) fila("Te condonamos", $(d.descuento));
  if (ver("cobrador")) fila("Te atendió", d.cobrador);
  y += 16;

  // Cómo va el crédito
  const liquidado = d.saldo <= 0;
  const interes = !varios.length && d.tipo === "interes", conCuotas = !varios.length && !interes && d.num_cuotas > 0, conSaldo = ver("saldo_pendiente"), debe = interes ? Number(d.capital_debe ?? d.saldo) : d.saldo;
  const conProxima = !liquidado && !!d.proxima_fecha;
  if (conCuotas || conSaldo || conProxima) {
    const y0 = y, i = g.length;
    let yy = y0 + 40;
    if (conSaldo) {
      if (liquidado) texto(varios.length ? "Créditos liquidados" : "Crédito liquidado", M + 36, yy + 32, 36, 700, VERDE);
      else {
        texto(varios.length ? "Te queda por pagar en total" : interes ? "Capital que debes" : "Te queda por pagar", M + 36, yy + 28, 28, 500, GRIS);
        texto($(debe), ANCHO - M - 36, yy + 32, 40, 700, TINTA, "end");
      }
      yy += 62;
    }
    if (conCuotas) {
      const parte = Math.min(1, Math.max(0, d.cuotas_pagadas / d.num_cuotas)), w = UTIL - 72;
      g.push(`<rect x="${M + 36}" y="${yy}" width="${w}" height="16" rx="8" fill="#DDE0E6"/>`);
      if (parte > 0) g.push(`<rect x="${M + 36}" y="${yy}" width="${Math.max(16, w * parte)}" height="16" rx="8" fill="${VERDE}"/>`);
      texto(`${d.cuotas_pagadas} de ${d.num_cuotas} cuotas pagadas`, M + 36, yy + 54, 26, 500, GRIS);
      yy += 78;
    }
    if (conProxima) {
      const tarde = vaAtrasado(d);
      texto(tarde ? (interes ? "Interés pendiente" : "Cuota pendiente") : interes ? "Próximo interés" : "Próximo pago", M + 36, yy + 28, 28, 500, GRIS);
      texto(`${$(d.proxima_monto)} · ${tarde ? "venció " : ""}${limpio(d.proxima_fecha)}`, ANCHO - M - 36, yy + 28, 28, 700, tarde ? "#B91C1C" : TINTA, "end");
      yy += 46;
    }
    yy += 24;
    g.splice(i, 0, `<rect x="${M}" y="${y0}" width="${UTIL}" height="${yy - y0}" rx="28" fill="${FONDO}"/>`);
    y = yy + 12;
  }

  y += 12;
  for (const l of renglones(limpio(cfg.ticket_pie) || "Gracias por tu pago", 26, 500, UTIL, 3)) { texto(l, ANCHO / 2, y + 28, 26, 500, GRIS, "middle"); y += 36; }
  const enlace = enlaceRecibo(d, sitio);
  if (enlace) {
    y += 14;
    texto("Comprueba este recibo en", ANCHO / 2, y + 24, 23, 500, GRIS, "middle");
    texto(limpio(enlace.replace(/^https?:\/\//, "")), ANCHO / 2, y + 58, 26, 700, TINTA, "middle");
    y += 62;
  }
  y += 44;
  g.unshift(`<rect width="${ANCHO}" height="${y}" fill="#FFFFFF"/>`);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO}" height="${y}" viewBox="0 0 ${ANCHO} ${y}">${g.join("")}</svg>`, alto: y };
}

/** Mensaje bajo la imagen: el texto de la empresa y, si no trae las cifras, lo esencial del pago. */
export function reciboTexto(mensaje: string | null | undefined, d: ReciboDatos, sitio?: string): string {
  const enlace = enlaceRecibo(d, sitio), pie = enlace ? `\n\n🔎 Comprueba tu recibo: ${enlace}` : "";
  const base = (mensaje ?? "").replace(/ +([,.!:])/g, "$1").trim();
  const monto = dinero(d, d.monto);
  if (base.includes(monto.replace(d.simbolo, "")) || base.includes(String(d.monto.toFixed(2)))) return base + pie;
  const varios = (d.creditos?.length ?? 0) > 1;
  return [
    base || `Hola ${d.cliente.trim()}, recibimos tu pago. ¡Gracias!`, "",
    `✅ *Pago:* ${monto}`,
    varios ? null : `📋 *Crédito:* ${d.folio}`,
    Number(d.abono ?? 0) > 0 ? `📉 *Abono a capital:* ${dinero(d, Number(d.abono))}${Number(d.ahorro ?? 0) > 0 ? `. Ya no pagas ${dinero(d, Number(d.ahorro))} de interés` : ""}` : null,
    d.descuento > 0 ? `🤝 *Te condonamos:* ${dinero(d, d.descuento)}` : null,
    d.saldo <= 0 ? "🎉 *Crédito liquidado*" : d.tipo === "interes" ? `💰 *Capital que debes:* ${dinero(d, Number(d.capital_debe ?? d.saldo))}` : `💰 *Te queda:* ${dinero(d, d.saldo)}`,
    d.saldo > 0 && d.proxima_fecha
      ? vaAtrasado(d) ? `⚠️ *${d.tipo === "interes" ? "Interés pendiente" : "Cuota pendiente"}:* ${dinero(d, d.proxima_monto)}, venció el ${d.proxima_fecha}` : `📅 *${d.tipo === "interes" ? "Próximo interés" : "Próximo pago"}:* ${dinero(d, d.proxima_monto)} el ${d.proxima_fecha}`
      : null,
  ].filter((l) => l !== null).join("\n") + pie;
}
