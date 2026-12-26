import { describe, expect, it } from "vitest";
import { escpos, lineasTicket, textoTicket } from "./ticket";
import { ponerAlDia, proyectar, type Parada } from "./ruta";
import { esRechazo } from "./cola";

const cobro = { id: "abcdef12-0000", cliente: "María Muñoz de la Garza y Hernández", monto: 1350.5, metodo: "Efectivo", hora: "2026-12-26T18:00:00Z", saldo: 870, folio: "P-1", cuota: 1, cuotas: 4 };
const renglones = (ancho: 58 | 80) => {
  const b = Array.from(escpos(lineasTicket(cobro, { empresa: { nombre: "Créditos Ñandú" }, cobrador: "Ana" }), ancho));
  // Quita los comandos (ESC @, ESC a/E n, GS ! n, GS V B 0) y deja el texto.
  const t: number[] = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 0x1b) i += b[i + 1] === 0x40 ? 1 : 2;
    else if (b[i] === 0x1d) i += b[i + 1] === 0x56 ? 3 : 2;
    else t.push(b[i]);
  }
  return String.fromCharCode(...t).split("\n");
};

describe("ticket", () => {
  it("respeta el ancho del papel y no manda acentos", () => {
    for (const [ancho, col] of [[58, 32], [80, 48]] as const) {
      const r = renglones(ancho);
      expect(Math.max(...r.map((x) => x.length))).toBeLessThanOrEqual(col);
      expect(r.join("")).toMatch(/^[\x20-\x7e]*$/);
      expect(r.join("\n")).toContain("Creditos Nandu");
      expect(r.some((x) => x.startsWith("Saldo restante") && x.endsWith("$870.00") && x.length === col)).toBe(true);
    }
  });

  it("marca copia y cobro sin subir, y quita los campos apagados", () => {
    const t = textoTicket(lineasTicket({ ...cobro, copia: true, porSubir: true }, { empresa: { nombre: "X" }, config: { ticket_encabezado: "", ticket_pie: "Gracias", ticket_campos: { saldo_pendiente: false } as never } }));
    expect(t).toContain("(COPIA)");
    expect(t).toContain("sin conexión");
    expect(t).not.toContain("Saldo restante");
    expect(t).toContain("Referencia: ABCDEF12");
  });
});

describe("código QR", () => {
  const l = lineasTicket(cobro, { empresa: { nombre: "X" }, sitio: "https://finamec.com" });
  it("solo se imprime si está encendido y lleva el largo correcto", () => {
    const url = "https://finamec.com/r/abcdef12-0000";
    const b = String.fromCharCode(...escpos(l, 58, true));
    const i = b.indexOf(url);
    expect(b.slice(i - 8, i)).toBe(String.fromCharCode(0x1d, 0x28, 0x6b, url.length + 3, 0, 0x31, 0x50, 0x30));
    expect(String.fromCharCode(...escpos(l, 58))).not.toContain("finamec.com");
    expect(textoTicket(l)).toContain(url);
  });
});

describe("sin conexión", () => {
  const p = { id: "a", debe: 500, saldo: 1220, cuotaMonto: 320, mora: 20, atraso: 8, vencidas: 2, vence: "2026-12-18", cobradoHoy: 0, visita: null, promesa: { fecha: "2026-12-26", monto: 300 } } as Parada;
  const pago = (monto: number, hechaEn = "2026-12-26T18:00:00Z") => ({ tipo: "pago" as const, prestamoId: "a", hechaEn, args: { p_monto: monto } });

  it("refleja en la ruta lo cobrado y aún sin subir", () => {
    expect(proyectar(p, [pago(500)], "2026-12-26")).toMatchObject({ debe: 0, saldo: 720, cobradoHoy: 500, atraso: 0, promesa: null });
    expect(proyectar(p, [pago(100), pago(100)], "2026-12-26")).toMatchObject({ debe: 300, saldo: 1020, cuotaMonto: 120, cobradoHoy: 200, atraso: 8 });
    expect(proyectar(p, [pago(100, "2026-12-25T18:00:00Z")], "2026-12-26")).toMatchObject({ saldo: 1120, cobradoHoy: 0 });
    expect(proyectar(p, [{ ...pago(100), prestamoId: "b" }], "2026-12-26")).toBe(p);
  });

  it("ajusta una ruta descargada ayer", () => {
    const ayer = { ...p, debe: 0, atraso: 0, vencidas: 0, vence: "2026-12-26", cobradoHoy: 90 };
    expect(ponerAlDia(ayer, "2026-12-25", "2026-12-26")).toMatchObject({ debe: 320, atraso: 0, cobradoHoy: 0 });
    expect(ponerAlDia(ayer, "2026-12-26", "2026-12-26")).toBe(ayer);
  });

  it("distingue un rechazo de una falla pasajera", () => {
    expect(["P0001", "42501", "FN409", "23503"].every(esRechazo)).toBe(true);
    expect(["", undefined, "PGRST301", "PGRST202", "40001", "57014", "08006", "53300", 503].some(esRechazo)).toBe(false);
  });
});
