import type { EmpresaConfig } from "@/hooks/useEmpresaConfig";
import { $$, fmtDate, fmtDateTime } from "@/lib/utils";

export interface DatosTicket {
  empresa: { nombre: string; telefono?: string | null; direccion?: string | null };
  cobrador?: string | null;
  config?: Pick<EmpresaConfig, "ticket_encabezado" | "ticket_pie" | "ticket_campos">;
  /** Sitio donde el cliente comprueba su recibo. */
  sitio?: string;
}
export interface CobroTicket {
  id: string;
  cliente: string;
  telefono?: string | null;
  folio?: string | null;
  cuota?: number | null;
  cuotas?: number | null;
  monto: number;
  metodo: string;
  hora: string;
  saldo?: number | null;
  proxima?: string | null;
  porSubir?: boolean;
  copia?: boolean;
  /** Un cobro repartido entre varios créditos. */
  partes?: { folio?: string | null; cuota?: number | null; cuotas?: number | null; monto: number; saldo?: number | null }[];
}
export type Linea = { qr: string } | { t: string; estilo?: "centro" | "titulo" | "total" } | { izq: string; der: string } | "raya" | "";

/** Comprobante de cobro, igual para la impresora y para compartir como texto. */
export function lineasTicket(c: CobroTicket, d: DatosTicket): Linea[] {
  const ver = (k: keyof EmpresaConfig["ticket_campos"]) => d.config?.ticket_campos[k] !== false;
  const fila = (si: unknown, izq: string, der: unknown): Linea[] => (si && der ? [{ izq, der: String(der) }] : []);
  return [
    { t: d.empresa.nombre, estilo: "titulo" },
    ...[d.empresa.direccion, d.empresa.telefono && `Tel. ${d.empresa.telefono}`, d.config?.ticket_encabezado].filter(Boolean).map((t) => ({ t: String(t), estilo: "centro" as const })),
    "raya",
    { t: c.copia ? "COMPROBANTE DE PAGO (COPIA)" : "COMPROBANTE DE PAGO", estilo: "centro" },
    ...fila(ver("fecha_pago"), "Fecha", fmtDateTime(c.hora)),
    ...fila(ver("cliente_nombre"), "Cliente", c.cliente),
    ...fila(ver("cliente_telefono"), "Tel.", c.telefono),
    ...fila(ver("prestamo_id") && !c.partes, "Préstamo", c.folio),
    ...fila(c.cuotas && !c.partes, "Cuota", c.cuota && `${c.cuota} de ${c.cuotas}`),
    ...fila(ver("metodo_pago"), "Método", c.metodo),
    "raya",
    { t: `PAGO ${$$(c.monto)}`, estilo: "total" },
    ...(c.partes ?? []).flatMap((p): Linea[] => [
      { izq: [p.folio || "Crédito", p.cuotas && p.cuota && `cuota ${p.cuota} de ${p.cuotas}`].filter(Boolean).join(", "), der: $$(p.monto) },
      ...fila(ver("saldo_pendiente") && p.saldo != null, "  Saldo", $$(p.saldo ?? 0)),
    ]),
    ...(c.partes ? ["raya" as const] : []),
    ...fila(ver("saldo_pendiente") && c.saldo != null, c.partes ? "Saldo de estos créditos" : "Saldo restante", $$(c.saldo ?? 0)),
    ...fila(c.proxima, "Próximo pago", c.proxima && fmtDate(c.proxima)),
    "raya",
    ...fila(ver("cobrador"), "Cobró", d.cobrador),
    { izq: "Referencia", der: c.id.slice(0, 8).toUpperCase() },
    ...(d.sitio ? [{ qr: `${d.sitio}/r/${c.id}` }] : []),
    ...(c.porSubir ? [{ t: "Cobro sin conexión. Se registra al volver la señal.", estilo: "centro" as const }] : []),
    ...(d.config?.ticket_campos.firma_cliente ? ["", "raya", { t: "Firma del cliente", estilo: "centro" as const }] as Linea[] : []),
    ...(d.config?.ticket_campos.firma_cobrador ? ["", "raya", { t: "Firma del cobrador", estilo: "centro" as const }] as Linea[] : []),
    { t: d.config?.ticket_pie ?? "Gracias por su pago", estilo: "centro" },
  ];
}

export const textoTicket = (l: Linea[]) =>
  l.map((x) => (x === "" ? "" : x === "raya" ? "----------" : "qr" in x ? `Comprueba este recibo: ${x.qr}` : "t" in x ? x.t : `${x.izq}: ${x.der}`)).join("\n");

/** Parte un texto en renglones sin cortar palabras (salvo que una sola no quepa). */
function partir(t: string, ancho: number): string[] {
  const out = [""];
  for (const palabra of t.split(/\s+/).filter(Boolean)) {
    let p = palabra;
    if (out[out.length - 1] && out[out.length - 1].length + 1 + p.length > ancho) out.push("");
    while (p.length > ancho) { out[out.length - 1] = p.slice(0, ancho); p = p.slice(ancho); out.push(""); }
    out[out.length - 1] += (out[out.length - 1] ? " " : "") + p;
  }
  return out;
}

/** Muchas impresoras portátiles no traen acentos: se imprimen sin ellos para no descuadrar las columnas. */
const simple = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f¡¿]/g, "").replace(/[\u00a0\u202f]/g, " ").replace(/[^\x20-\x7e]/g, "?");

/** Bytes ESC/POS para papel de 58 mm (32 columnas) u 80 mm (48). */
export function escpos(lineas: Linea[], ancho: 58 | 80, conQr = false): Uint8Array {
  const col = ancho === 80 ? 48 : 32;
  const b: number[] = [0x1b, 0x40];
  const renglon = (t: string) => { for (const c of t) b.push(c.charCodeAt(0)); b.push(0x0a); };
  for (const l of lineas) {
    if (l === "" || l === "raya") { renglon(l ? "-".repeat(col) : ""); continue; }
    if ("qr" in l) {
      if (!conQr) continue;
      const n = l.qr.length + 3;
      renglon("");
      b.push(0x1b, 0x61, 1, 0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0, 0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, ancho === 80 ? 6 : 5, 0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31,
        0x1d, 0x28, 0x6b, n & 255, n >> 8, 0x31, 0x50, 0x30, ...Array.from(l.qr, (c) => c.charCodeAt(0)), 0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30);
      renglon("");
      renglon("Escanea para comprobar tu pago");
      b.push(0x1b, 0x61, 0);
      continue;
    }
    if ("t" in l) {
      const doble = l.estilo === "titulo" || l.estilo === "total";
      b.push(0x1b, 0x61, 1, 0x1b, 0x45, doble ? 1 : 0, 0x1d, 0x21, l.estilo === "total" ? 0x11 : l.estilo === "titulo" ? 0x01 : 0);
      partir(simple(l.t), l.estilo === "total" ? col / 2 : col).forEach(renglon);
      b.push(0x1d, 0x21, 0, 0x1b, 0x45, 0, 0x1b, 0x61, 0);
      continue;
    }
    const izq = simple(l.izq), der = simple(l.der);
    if (izq.length + der.length + 1 <= col) renglon(izq + " ".repeat(col - izq.length - der.length) + der);
    else { renglon(izq); partir(der, col).forEach((t) => renglon(t.padStart(col))); }
  }
  b.push(0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0);
  return new Uint8Array(b);
}
