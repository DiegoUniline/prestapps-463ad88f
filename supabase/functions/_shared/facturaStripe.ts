/** Stripe cambió dónde viene la suscripción de una factura (API 2025-03-31): antes `subscription`, ahora `parent.subscription_details`. Lee las dos. */
type ConId = string | { id: string } | null | undefined;
interface FacturaStripe {
  subscription?: ConId;
  payment_intent?: ConId;
  parent?: { subscription_details?: { subscription?: ConId } | null } | null;
}
const id = (v: ConId): string | null => (typeof v === "string" ? v : v?.id) || null;

export const suscripcionDeFactura = (f: unknown): string | null => {
  const x = f as FacturaStripe;
  return id(x.subscription) ?? id(x.parent?.subscription_details?.subscription);
};
export const pagoDeFactura = (f: unknown): string | null => id((f as FacturaStripe).payment_intent);
