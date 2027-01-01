import { describe, expect, it } from "vitest";
import { limpio, reciboSvg, reciboTexto, type ReciboDatos } from "../../supabase/functions/_shared/recibo-imagen";

const d: ReciboDatos = {
  empresa: "Todo & Más", empresa_telefono: "8100000000", empresa_direccion: null, simbolo: "$", cliente: "Ana López ", dni: "", telefono: null,
  folio: "PRE-0887", fecha: "26/12/2026", metodo: "Efectivo", monto: 250, mora: 0, interes: 0, capital: 250, descuento: 0,
  cuotas_pagadas: 4, num_cuotas: 7, saldo: 500, proxima_fecha: "14/01/2027", proxima_monto: 100, cobrador: "Luis",
};

describe("recibo como imagen", () => {
  it("escapa el texto y no muestra ceros", () => {
    const { svg } = reciboSvg(d);
    expect(svg).toContain("Todo &amp; Más");
    expect(svg).toContain("$250.00");
    expect(svg).not.toContain("A mora");
    expect(svg).toContain("4 de 7 cuotas pagadas");
  });
  it("respeta los campos apagados y el crédito liquidado", () => {
    expect(reciboSvg(d, { ticket_campos: { cobrador: false } }).svg).not.toContain("Te atendió");
    expect(reciboSvg({ ...d, saldo: 0, proxima_fecha: null }).svg).toContain("Crédito liquidado");
  });
  it("separa el abono a capital y dice lo condonado", () => {
    const a = { ...d, capital: 4000, interes: 300, abono: 3000, ahorro: 900, descuento: 50 };
    const { svg } = reciboSvg(a);
    for (const t of ["$1,000.00", "Abono a capital", "$3,000.00", "Interés que ya no pagas", "$900.00", "Te condonamos"]) expect(svg).toContain(t);
    expect(reciboTexto("", a)).toContain("*Abono a capital:* $3,000.00. Ya no pagas $900.00 de interés");
    expect(svg).not.toContain("Descuento");
  });
  it("nombres con letras decoradas o emojis", () => {
    expect(limpio("KARLA 𝐂𝐎𝐒𝐒 😎 ")).toBe("KARLA COSS");
  });
  it("completa el mensaje corto y respeta el que ya trae las cifras", () => {
    const t = reciboTexto("Hola Ana López , confirmamos tu pago recibido. ¡Gracias!", d);
    expect(t).toContain("Hola Ana López, confirmamos");
    expect(t).toContain("*Pago:* $250.00");
    expect(t).toContain("*Próximo pago:* $100.00 el 14/01/2027");
    expect(reciboTexto("Pago por *$250.00*. Gracias", d)).toBe("Pago por *$250.00*. Gracias");
    expect(reciboTexto("", { ...d, proxima_fecha: "14/12/2026" })).toContain("venció el 14/12/2026");
  });

  it("lleva el enlace para comprobar el pago solo si hay código", () => {
    const c = { ...d, codigo: "A1B2C3D4E5F6" };
    expect(reciboTexto("Pago por *$250.00*. Gracias", c, "https://finamec.com/")).toBe("Pago por *$250.00*. Gracias\n\n🔎 Comprueba tu recibo: https://finamec.com/r/A1B2-C3D4-E5F6");
    expect(reciboTexto("", c, "https://finamec.com")).toContain("/r/A1B2-C3D4-E5F6");
    expect(reciboSvg(c, {}, null, "https://finamec.com").svg).toContain("finamec.com/r/A1B2-C3D4-E5F6");
    expect(reciboTexto("", d, "https://finamec.com")).not.toContain("/r/");
  });
});
