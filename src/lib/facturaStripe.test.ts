import { describe, expect, it } from "vitest";
import { pagoDeFactura, suscripcionDeFactura } from "../../supabase/functions/_shared/facturaStripe";

describe("factura de Stripe", () => {
  it("lee la suscripción en el formato anterior y en el nuevo", () => {
    expect(suscripcionDeFactura({ subscription: "sub_1", payment_intent: "pi_1" })).toBe("sub_1");
    expect(suscripcionDeFactura({ subscription: { id: "sub_2" } })).toBe("sub_2");
    expect(suscripcionDeFactura({ parent: { subscription_details: { subscription: "sub_3" } } })).toBe("sub_3");
    expect(pagoDeFactura({ payment_intent: "pi_1" })).toBe("pi_1");
  });
  it("una factura suelta no tiene suscripción", () => {
    expect(suscripcionDeFactura({ parent: null })).toBeNull();
    expect(pagoDeFactura({})).toBeNull();
  });
});
