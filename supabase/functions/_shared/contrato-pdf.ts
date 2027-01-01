// Arma el contrato firmado en PDF: contrato, pagaré y constancia de la firma.
import { PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb, StandardFonts } from "npm:pdf-lib@1.17.1";
import qrcode from "npm:qrcode-generator@2.0.4";

export interface Documento {
  empresa: { nombre: string; telefono?: string | null; direccion?: string | null; rfc?: string | null; logo?: string | null };
  cliente: { nombre: string; dni?: string | null; direccion?: string | null; telefono?: string | null };
  folio: string | null;
  fecha: string;
  campos: Record<string, boolean>;
  condiciones: [string, string | null][];
  texto: string;
  pagare: string | null;
  cuotas: (string | number)[][];
}
export interface Firma {
  trazos: number[][];
  ancho: number;
  alto: number;
  fecha: string;
  ip?: string | null;
  equipo?: string | null;
  lat?: number | null;
  lng?: number | null;
  precision?: number | null;
}
export interface ParaPdf {
  codigo: string;
  documento: Documento;
  documento_hash: string;
  firma: Firma;
  fotos: { tipo: string; hash: string; fecha: string }[];
}

export const NOMBRE_FOTO: Record<string, string> = {
  ine_frente: "Identificación, frente", ine_reverso: "Identificación, reverso", selfie: "Foto de su rostro",
  domicilio: "Comprobante de domicilio", fachada: "Casa o negocio",
};

const ANCHO = 612, ALTO = 792, M = 46, UTIL = ANCHO - M * 2;
const TINTA = rgb(0.086, 0.086, 0.098), GRIS = rgb(0.42, 0.45, 0.5), LINEA = rgb(0.87, 0.88, 0.9), FONDO = rgb(0.965, 0.965, 0.973), ROSA = rgb(0.929, 0.078, 0.314);

/** La letra del PDF no trae emojis ni otros alfabetos: lo que no se puede dibujar se quita. */
export const limpio = (t: unknown) => String(t ?? "").replace(/\t/g, " ").replace(/[^\n\x20-\x7e\xa0-\xff“”‘’–—…•€]/gu, "");

export const fechaHora = (iso: string) =>
  new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(",", "");

/** Los trazos como dibujo, recortados a lo que realmente se firmó. */
export function trazosSvg(f: Pick<Firma, "trazos">, ancho: number, alto: number) {
  const xs = f.trazos.flatMap((t) => t.filter((_, i) => i % 2 === 0)), ys = f.trazos.flatMap((t) => t.filter((_, i) => i % 2 === 1));
  const menor = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity), mayor = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
  const x0 = menor(xs), y0 = menor(ys), w = Math.max(1, mayor(xs) - x0), h = Math.max(1, mayor(ys) - y0);
  const e = Math.min(ancho / w, alto / h), dx = (ancho - w * e) / 2, dy = (alto - h * e) / 2;
  const p = (t: number[], i: number) => `${((t[i] - x0) * e + dx).toFixed(2)} ${((t[i + 1] - y0) * e + dy).toFixed(2)}`;
  return f.trazos.map((t) => {
    let d = `M ${p(t, 0)}`;
    if (t.length < 4) return `${d} l 0.6 0.6`;
    for (let i = 2; i < t.length; i += 2) d += ` L ${p(t, i)}`;
    return d;
  }).join(" ");
}

async function logoDe(pdf: PDFDocument, url: string | null | undefined): Promise<PDFImage | null> {
  if (!url) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length > 2_000_000) return null;
    return b[0] === 0x89 && b[1] === 0x50 ? await pdf.embedPng(b) : b[0] === 0xff && b[1] === 0xd8 ? await pdf.embedJpg(b) : null;
  } catch { return null; }
}

export async function contratoPdf(d: ParaPdf, sitio: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const [N, B] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const doc = d.documento, logo = await logoDe(pdf, doc.empresa.logo), cuando = fechaHora(d.firma.fecha);
  pdf.setTitle(limpio(`Contrato ${doc.folio ?? d.codigo}`));
  pdf.setAuthor(limpio(doc.empresa.nombre));
  pdf.setCreator("FINAMEC");

  let pag!: PDFPage, y = 0;
  const escribir = (t: unknown, x: number, yy: number, tam = 9.5, f: PDFFont = N, color = TINTA) => pag.drawText(limpio(t).replace(/\n/g, " "), { x, y: yy, size: tam, font: f, color });
  const partir = (t: unknown, ancho: number, tam: number, f: PDFFont) => limpio(t).split("\n").flatMap((parrafo) => {
    const lineas: string[] = [];
    let l = "";
    for (let palabra of parrafo.split(" ")) {
      while (f.widthOfTextAtSize(palabra, tam) > ancho) {
        let n = palabra.length;
        while (n > 1 && f.widthOfTextAtSize(palabra.slice(0, n), tam) > ancho) n--;
        if (l) { lineas.push(l); l = ""; }
        lineas.push(palabra.slice(0, n));
        palabra = palabra.slice(n);
      }
      const junto = l ? `${l} ${palabra}` : palabra;
      if (f.widthOfTextAtSize(junto, tam) > ancho) { lineas.push(l); l = palabra; } else l = junto;
    }
    return [...lineas, l];
  });
  const nueva = (titulo: string) => {
    pag = pdf.addPage([ANCHO, ALTO]);
    pag.drawRectangle({ x: 0, y: ALTO - 5, width: ANCHO, height: 5, color: ROSA });
    let x = M;
    if (logo) {
      const e = Math.min(90 / logo.width, 34 / logo.height);
      pag.drawImage(logo, { x, y: ALTO - 58, width: logo.width * e, height: logo.height * e });
      x += logo.width * e + 12;
    }
    escribir(titulo, x, ALTO - 38, 15, B);
    escribir(partir(doc.empresa.nombre, 300, 9, N)[0], x, ALTO - 52, 9, N, GRIS);
    const der = (t: string, yy: number, f = N, c = GRIS) => escribir(t, ANCHO - M - f.widthOfTextAtSize(limpio(t), 9), yy, 9, f, c);
    if (doc.folio) der(doc.folio, ALTO - 38, B, TINTA);
    der(doc.fecha, ALTO - 52);
    pag.drawLine({ start: { x: M, y: ALTO - 68 }, end: { x: ANCHO - M, y: ALTO - 68 }, thickness: 0.7, color: LINEA });
    y = ALTO - 92;
  };
  let titulo = "Contrato de préstamo";
  const cabe = (alto: number) => { if (y - alto < 62) nueva(titulo); };
  const parrafos = (t: string, tam = 10) => {
    for (const l of partir(t, UTIL, tam, N)) { cabe(tam * 1.5); if (l) escribir(l, M, y, tam); y -= l ? tam * 1.5 : tam * 0.8; }
  };
  const seccion = (t: string) => { cabe(60); escribir(t, M, y, 11, B); y -= 18; };
  const datos = (filas: [string, unknown][]) => {
    const col = UTIL / 2;
    for (let i = 0; i < filas.length; i += 2) {
      const par = filas.slice(i, i + 2).map(([k, v]) => ({ k, l: partir(v || "—", col - 20, 10, B) }));
      const alto = 20 + Math.max(...par.map((p) => p.l.length)) * 13;
      cabe(alto + 6);
      par.forEach((p, n) => {
        pag.drawRectangle({ x: M + n * col + (n ? 3 : 0), y: y - alto + 12, width: col - 3, height: alto, color: FONDO });
        escribir(p.k, M + n * col + 10, y, 8, N, GRIS);
        p.l.forEach((l, j) => escribir(l, M + n * col + 10, y - 13 - j * 13, 10, B));
      });
      y -= alto + 6;
    }
    y -= 8;
  };
  const firmas = (empresa: boolean) => {
    cabe(118);
    y -= 66;
    const w = 220;
    pag.drawSvgPath(trazosSvg(d.firma, w - 30, 60), { x: M + 15, y: y + 64, borderColor: rgb(0.05, 0.1, 0.35), borderWidth: 1.5 });
    const bajo = (x: number, l1: string, l2: string) => {
      pag.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.8, color: TINTA });
      escribir(partir(l1, w, 9, B)[0], x, y - 13, 9, B);
      escribir(l2, x, y - 25, 8, N, GRIS);
    };
    bajo(M, doc.cliente.nombre, `Firmó en su celular el ${cuando}`);
    if (empresa) bajo(ANCHO - M - w, doc.empresa.nombre, "Por la empresa");
    y -= 46;
  };

  nueva(titulo);
  if (doc.campos.datos_cliente) {
    seccion("Cliente");
    datos([["Nombre", doc.cliente.nombre], ["Identificación", doc.cliente.dni], ["Domicilio", doc.cliente.direccion], ["Teléfono", doc.cliente.telefono]]);
  }
  if (doc.campos.datos_prestamo) {
    seccion("Condiciones");
    datos(doc.condiciones);
  }
  seccion("Contrato");
  parrafos(doc.texto);
  y -= 12;
  if (doc.cuotas.length) {
    const cols = [M + 8, M + 50, M + 170, M + 275, M + 385], cabeza = ["#", "Fecha", "Capital", "Interés", "Pago"];
    const encabezar = () => {
      pag.drawRectangle({ x: M, y: y - 6, width: UTIL, height: 19, color: FONDO });
      cabeza.forEach((t, i) => escribir(t, cols[i], y, 8.5, B, GRIS));
      y -= 19;
    };
    cabe(80);
    seccion("Tus pagos");
    encabezar();
    for (const c of doc.cuotas) {
      if (y - 16 < 62) { nueva(titulo); encabezar(); }
      c.forEach((t, i) => escribir(t, cols[i], y, 9, i === 4 ? B : N));
      pag.drawLine({ start: { x: M, y: y - 5 }, end: { x: ANCHO - M, y: y - 5 }, thickness: 0.4, color: LINEA });
      y -= 16;
    }
    y -= 12;
  }
  firmas(!!doc.campos.firma_empresa);

  if (doc.pagare) {
    titulo = "Pagaré";
    nueva(titulo);
    const total = doc.condiciones.find(([k]) => k === "Total a pagar")?.[1] ?? "";
    pag.drawRectangle({ x: M, y: y - 26, width: UTIL, height: 38, color: FONDO });
    escribir("Bueno por", M + 12, y - 9, 10, N, GRIS);
    escribir(total, M + 70, y - 11, 15, B);
    y -= 52;
    parrafos(doc.pagare, 11);
    firmas(false);
  }

  titulo = "Constancia de firma";
  nueva(titulo);
  parrafos(`${doc.cliente.nombre} leyó este documento en su celular, aceptó firmarlo de forma electrónica y trazó su firma con el dedo.`);
  y -= 10;
  const lugar = d.firma.lat != null && d.firma.lng != null ? `${d.firma.lat.toFixed(5)}, ${d.firma.lng.toFixed(5)}${d.firma.precision ? ` (a ${Math.round(d.firma.precision)} m)` : ""}` : "No compartió su ubicación";
  datos([["Fecha y hora (centro de México)", cuando], ["Ubicación", lugar], ["Equipo", d.firma.equipo], ["Dirección de internet", d.firma.ip]]);
  const sello = (t: string, h: string, extra = "") => {
    cabe(30);
    escribir(t, M, y, 9, B);
    if (extra) escribir(extra, ANCHO - M - N.widthOfTextAtSize(extra, 8.5), y, 8.5, N, GRIS);
    escribir(h, M, y - 12, 7.5, N, GRIS);
    y -= 29;
  };
  seccion("Sellos");
  sello("Contrato que leyó y aceptó", d.documento_hash);
  for (const f of d.fotos) sello(NOMBRE_FOTO[f.tipo] ?? f.tipo, f.hash, fechaHora(f.fecha));
  cabe(120);
  y -= 6;
  const enlace = `${sitio}/f/${d.codigo}`, qr = qrcode(0, "M");
  qr.addData(enlace);
  qr.make();
  const n = qr.getModuleCount(), lado = 92 / n;
  for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) if (qr.isDark(f, c)) pag.drawRectangle({ x: M + c * lado, y: y - (f + 1) * lado, width: lado + 0.15, height: lado + 0.15, color: TINTA });
  escribir("Comprueba que esta copia no fue alterada", M + 110, y - 24, 11, B);
  partir("Escanea el código o entra a la dirección de abajo. Ahí puedes descargar el original y comparar tu archivo.", UTIL - 110, 9, N).forEach((l, i) => escribir(l, M + 110, y - 40 - i * 13, 9, N, GRIS));
  escribir(enlace.replace("https://", ""), M + 110, y - 74, 9, B, ROSA);

  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    const pie = limpio(`${doc.folio ? `${doc.folio} · ` : ""}Firma ${d.codigo} · Página ${i + 1} de ${paginas.length}`);
    p.drawText(pie, { x: (ANCHO - N.widthOfTextAtSize(pie, 8)) / 2, y: 30, size: 8, font: N, color: GRIS });
  });
  return pdf.save();
}
