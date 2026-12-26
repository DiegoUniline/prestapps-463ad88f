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
});
