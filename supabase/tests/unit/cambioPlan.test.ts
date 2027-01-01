import { describe, expect, it, vi } from "vitest";
import { cambiarEnStripe, cotizar, type SuscripcionActual } from "../../functions/_shared/cambioPlan";

const basico = { id: "b", activo: true, precio_base_mes: 1200, precio_usuario_extra: 300, usuarios_incluidos: 3 };
const total = { id: "t", activo: true, precio_base_mes: 1500, precio_usuario_extra: 300, usuarios_incluidos: 5 };
const viejo = { id: "v", activo: false, precio_base_mes: 4500, precio_usuario_extra: 130, usuarios_incluidos: 10 };
const mia = (x: Partial<SuscripcionActual>): SuscripcionActual => ({ plan_id: "b", estado: "activa", num_usuarios: 3, precio_base: 1200, precio_usuario_extra: 300, stripe_subscription_id: "sub_1", ...x });

describe("cotizar", () => {
  it("cobra lo que dice cada plan", () => {
    expect(cotizar(basico, 3, 1, null).total).toBe(1200);
    expect(cotizar(basico, 5, 1, null).total).toBe(1800);
    expect(cotizar(total, 5, 1, null).total).toBe(1500);
    expect(cotizar(total, 8, 1, null)).toMatchObject({ usuarios: 8, extra: 3, total: 2400 });
  });
  it("nunca baja de los usuarios incluidos", () => expect(cotizar(total, 1, 1, null)).toMatchObject({ usuarios: 5, total: 1500 }));
  it("conserva el precio anterior solo en el mismo plan", () => {
    const todito = mia({ plan_id: "v", precio_base: 999, precio_usuario_extra: 130, num_usuarios: 10 });
    expect(cotizar(viejo, 12, 2, todito).total).toBe(999 + 260);
    expect(cotizar(total, 5, 2, todito).total).toBe(1500);
  });
  it("rechaza planes que ya no se venden, cantidades raras y dejar usuarios fuera", () => {
    expect(() => cotizar(viejo, 10, 1, null)).toThrow("ya no está disponible");
    expect(() => cotizar({ ...viejo, precio_base_mes: 0 }, 10, 1, mia({ plan_id: "v" }))).toThrow("ya no está disponible");
    for (const n of [1.5, 501, "x", NaN]) expect(() => cotizar(basico, n, 1, null)).toThrow("cantidad");
    expect(() => cotizar(basico, 3, 6, null)).toThrow("6 usuarios activos");
  });
});

describe("cambiar en Stripe", () => {
  const stripe = (status: string, update = vi.fn().mockResolvedValue({})) => ({
    update, s: { subscriptions: { update, retrieve: vi.fn().mockResolvedValue({ status, items: { data: [
      { id: "si_plan", quantity: 1, price: { unit_amount: 120000, product: { name: "FINAMEC Básico" } } },
      { id: "si_ia", quantity: 1, price: { unit_amount: 69000, product: { name: "Agente de IA para WhatsApp" } } }] } }) } } as never,
  });
  it("cambia la misma suscripción, cobra la diferencia y no toca el agente de IA", async () => {
    const { s, update } = stripe("active");
    expect(await cambiarEnStripe(s, "sub_1", true, "prod", cotizar(total, 7, 1, mia({})), {})).toBe(true);
    const p = update.mock.calls[0][1];
    expect(p.proration_behavior).toBe("always_invoice");
    expect(p.payment_behavior).toBe("error_if_incomplete");
    expect(p.items.filter((i: { deleted?: boolean }) => i.deleted)).toEqual([{ id: "si_plan", deleted: true }]);
    expect(p.items.slice(1).map((i: { quantity: number; price_data: { unit_amount: number } }) => [i.quantity, i.price_data.unit_amount])).toEqual([[1, 150000], [2, 30000]]);
  });
  it("si baja, deja saldo a favor", async () => {
    const { s, update } = stripe("active");
    await cambiarEnStripe(s, "sub_1", true, "prod", cotizar({ ...basico, precio_base_mes: 1000 }, 3, 1, null), {});
    expect(update.mock.calls[0][1].proration_behavior).toBe("create_prorations");
  });
  it("si ya se canceló toca contratar de nuevo; si debe, primero paga", async () => {
    expect(await cambiarEnStripe(stripe("canceled").s, "x", true, "p", cotizar(total, 5, 1, null), {})).toBe(false);
    await expect(cambiarEnStripe(stripe("past_due").s, "x", true, "p", cotizar(total, 5, 1, null), {})).rejects.toThrow("pago pendiente");
  });
  it("explica cuando la tarjeta no pasa o la suscripción es de la cuenta anterior", async () => {
    await expect(cambiarEnStripe(stripe("active", vi.fn().mockRejectedValue({ type: "StripeCardError" })).s, "x", true, "p", cotizar(total, 5, 1, null), {})).rejects.toThrow("tarjeta no pasó");
    const otra = { subscriptions: { retrieve: vi.fn().mockRejectedValue({ code: "resource_missing" }) } } as never;
    await expect(cambiarEnStripe(otra, "x", true, "p", cotizar(total, 5, 1, null), {})).rejects.toThrow("cuenta de cobro anterior");
    expect(await cambiarEnStripe(otra, "x", false, "p", cotizar(total, 5, 1, null), {})).toBe(false);
  });
});
