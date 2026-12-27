import type Stripe from "npm:stripe@18.5.0";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";

interface Plan { id: string; nombre: string; precio_base_mes: number | string; stripe_product_id: string | null; stripe_price_id: string | null }

/** Producto y precio del plan en la cuenta de Stripe actual. Si no existen ahí (cambio de cuenta) o el precio cambió, los crea y los guarda. */
export async function planEnStripe(stripe: Stripe, db: SupabaseClient, plan: Plan): Promise<{ producto: string; precio: string }> {
  const centavos = Math.round(Number(plan.precio_base_mes) * 100);
  const siExiste = async <T>(p: Promise<T>) => {
    try { return await p; } catch (e) {
      if ((e as { code?: string }).code === "resource_missing") return null;
      throw e;
    }
  };
  const [prod, prec] = await Promise.all([
    plan.stripe_product_id ? siExiste(stripe.products.retrieve(plan.stripe_product_id)) : null,
    plan.stripe_price_id ? siExiste(stripe.prices.retrieve(plan.stripe_price_id)) : null,
  ]);
  if (prod?.active && prec?.active && prec.unit_amount === centavos) return { producto: prod.id, precio: prec.id };

  // Las claves evitan duplicados si dos personas contratan a la vez.
  const producto = prod?.active ? prod.id : (await stripe.products.create(
    { name: `FINAMEC ${plan.nombre}`, metadata: { plan_id: plan.id } }, { idempotencyKey: `plan-producto-${plan.id}` })).id;
  const precio = (await stripe.prices.create(
    { product: producto, currency: "mxn", unit_amount: centavos, recurring: { interval: "month" }, metadata: { plan_id: plan.id } },
    { idempotencyKey: `plan-precio-${producto}-${centavos}` })).id;
  const { error } = await db.from("planes").update({ stripe_product_id: producto, stripe_price_id: precio }).eq("id", plan.id);
  if (error) console.error("planEnStripe: no se guardó el plan", error.message);
  return { producto, precio };
}
