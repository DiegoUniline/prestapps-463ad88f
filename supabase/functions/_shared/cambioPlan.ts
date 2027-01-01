import type Stripe from "npm:stripe@18.5.0";

export interface PlanVenta { id: string; activo: boolean | null; precio_base_mes: number | string; precio_usuario_extra: number | string; usuarios_incluidos: number }
export interface SuscripcionActual { plan_id: string | null; estado: string; num_usuarios: number; precio_base: number | string; precio_usuario_extra: number | string; stripe_subscription_id: string | null }

export const DE_IA = /^Agente de IA/;
/** Un error que la persona puede entender y resolver. */
export class PlanError extends Error {}

/** Revisa lo que pide la empresa y dice a qué precio. Conserva su precio anterior solo mientras siga en el mismo plan. */
export function cotizar(plan: PlanVenta, pedidos: unknown, usuariosActivos: number, actual: SuscripcionActual | null) {
  const mismo = actual?.plan_id === plan.id;
  if ((!plan.activo && !mismo) || !(Number(plan.precio_base_mes) > 0)) throw new PlanError("Ese plan ya no está disponible. Elige otro.");
  const n = Number(pedidos);
  if (!Number.isInteger(n) || n > 500) throw new PlanError("Revisa la cantidad de usuarios");
  const usuarios = Math.max(n, plan.usuarios_incluidos);
  if (usuariosActivos > usuarios) throw new PlanError(`Tienes ${usuariosActivos} usuarios activos. Agrégalos al plan o desactiva los que no uses.`);
  const menor = (previo: number | string | undefined, nuevo: number | string) => mismo && Number(previo) > 0 ? Math.min(Number(previo), Number(nuevo)) : Number(nuevo);
  const precioBase = menor(actual?.precio_base, plan.precio_base_mes), precioExtra = menor(actual?.precio_usuario_extra, plan.precio_usuario_extra);
  const extra = usuarios - plan.usuarios_incluidos;
  return { usuarios, extra, precioBase, precioExtra, total: precioBase + extra * precioExtra };
}
export type Cotizacion = ReturnType<typeof cotizar>;

const precio = (product: string, pesos: number) => ({ currency: "mxn", product, unit_amount: Math.round(pesos * 100), recurring: { interval: "month" as const } });

/**
 * Cambia el plan en la misma suscripción de Stripe: otra suscripción cobraría doble.
 * Devuelve false si ya no hay una viva y toca contratar de nuevo.
 */
export async function cambiarEnStripe(stripe: Stripe, id: string, alCorriente: boolean, producto: string, c: Cotizacion, metadata: Record<string, string>): Promise<boolean> {
  let s: Stripe.Subscription;
  try {
    s = await stripe.subscriptions.retrieve(id, { expand: ["items.data.price.product"] });
  } catch (e) {
    if ((e as { code?: string }).code !== "resource_missing") throw e;
    if (!alCorriente) return false;
    throw new PlanError("Tu suscripción está en nuestra cuenta de cobro anterior. Escríbenos y te cambiamos el plan.");
  }
  if (["canceled", "incomplete", "incomplete_expired"].includes(s.status)) return false;
  if (s.status !== "active" && s.status !== "trialing") throw new PlanError("Tienes un pago pendiente. Ponte al corriente y después cambia de plan.");

  const delPlan = s.items.data.filter((i) => !DE_IA.test((i.price.product as Stripe.Product).name ?? ""));
  const antes = delPlan.reduce((t, i) => t + (i.price.unit_amount ?? 0) * (i.quantity ?? 1), 0);
  try {
    await stripe.subscriptions.update(id, {
      items: [
        ...delPlan.map((i) => ({ id: i.id, deleted: true })),
        { price_data: precio(producto, c.precioBase), quantity: 1 },
        ...(c.extra ? [{ price_data: precio(producto, c.precioExtra), quantity: c.extra }] : []),
      ],
      // Si sube, la diferencia de este mes se cobra ahora; si baja, queda a favor para el siguiente cobro.
      proration_behavior: Math.round(c.total * 100) > antes ? "always_invoice" : "create_prorations",
      // Si la tarjeta no pasa, no cambia nada.
      payment_behavior: "error_if_incomplete",
      metadata,
    });
  } catch (e) {
    if ((e as { type?: string }).type === "StripeCardError" || (e as { statusCode?: number }).statusCode === 402) throw new PlanError("Tu tarjeta no pasó, así que sigues con tu plan de antes. Cámbiala en «Administrar pago» e intenta de nuevo.");
    throw e;
  }
  return true;
}
