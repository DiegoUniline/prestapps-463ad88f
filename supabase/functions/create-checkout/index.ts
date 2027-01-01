import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "npm:stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { cambiarEnStripe, cotizar, PlanError, type SuscripcionActual } from "../_shared/cambioPlan.ts";
import { planEnStripe } from "../_shared/planStripe.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((o) => o.trim()).filter(Boolean);

const withCors = (handler: (req: Request) => Response | Promise<Response>) => async (req: Request) => {
  const res = await handler(req);
  const origin = req.headers.get("Origin") || "";
  const headers = new Headers(res.headers);
  if (!ALLOWED_ORIGINS.length) {
    headers.set("Access-Control-Allow-Origin", "*");
  } else {
    if (ALLOWED_ORIGINS.includes(origin)) headers.set("Access-Control-Allow-Origin", origin);
    else headers.delete("Access-Control-Allow-Origin");
    headers.append("Vary", "Origin");
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};

const logStep = (step: string, details?: unknown) => {
  const d = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[CREATE-CHECKOUT] ${step}${d}`);
};

serve(withCors(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  try {
    logStep("Function started");

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY not set");

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseClient.auth.getUser(token);
    if (userError) throw new Error(`Auth error: ${userError.message}`);
    const user = userData.user;
    if (!user?.email) throw new Error("User not found or no email");

    const { plan_id, num_usuarios = 1 } = await req.json();
    if (!plan_id) throw new Error("plan_id is required");

    // Get plan details
    const { data: plan, error: planError } = await supabaseClient
      .from("planes")
      .select("*")
      .eq("id", plan_id)
      .single();
    if (planError || !plan) throw new Error("Plan not found");
    logStep("Plan found", { nombre: plan.nombre, price_id: plan.stripe_price_id });

    // Get user profile for empresa_id
    const { data: profile } = await supabaseClient
      .from("profiles")
      .select("empresa_id")
      .eq("id", user.id)
      .single();
    if (!profile?.empresa_id) throw new Error("No empresa found for user");

    const [{ data: esAdmin }, { data: prev }, { count: activos }] = await Promise.all([
      supabaseClient.from("user_roles").select("user_id").eq("user_id", user.id).eq("role", "admin").limit(1),
      supabaseClient.from("suscripciones").select("plan_id, estado, num_usuarios, precio_base, precio_usuario_extra, stripe_subscription_id").eq("empresa_id", profile.empresa_id).maybeSingle(),
      supabaseClient.from("profiles").select("id", { count: "exact", head: true }).eq("empresa_id", profile.empresa_id).eq("activo", true),
    ]);
    if (!esAdmin?.length) throw new PlanError("Solo un administrador puede cambiar el plan");
    const actual = prev as SuscripcionActual | null;
    const c = cotizar(plan, num_usuarios, activos ?? 0, actual);
    logStep("Cotización", c);

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });

    // Con una suscripción viva se cambia esa misma.
    if (actual?.stripe_subscription_id && actual.estado !== "cancelada") {
      if (actual.plan_id === plan_id && actual.num_usuarios === c.usuarios && actual.estado === "activa") throw new PlanError("Ya tienes ese plan con esos usuarios");
      const { producto } = await planEnStripe(stripe, supabaseClient, plan);
      const metadata = { empresa_id: profile.empresa_id, plan_id, num_usuarios: String(c.usuarios) };
      if (await cambiarEnStripe(stripe, actual.stripe_subscription_id, ["activa", "gracia"].includes(actual.estado), producto, c, metadata)) {
        const { error } = await supabaseClient.from("suscripciones").update({
          plan_id, num_usuarios: c.usuarios, precio_base: c.precioBase, precio_usuario_extra: c.precioExtra, actualizado_en: new Date().toISOString(),
        }).eq("empresa_id", profile.empresa_id);
        if (error) throw error;
        return new Response(JSON.stringify({ cambiado: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // Find or create Stripe customer
    const customers = await stripe.customers.list({ email: user.email, limit: 1 });
    let customerId: string;
    if (customers.data.length > 0) {
      customerId = customers.data[0].id;
      logStep("Existing customer", { customerId });
    } else {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: { empresa_id: profile.empresa_id, user_id: user.id },
      });
      customerId = customer.id;
      logStep("Created customer", { customerId });
    }

    const { usuarios, extra: extraUsers, precioBase, precioExtra } = c;
    const enStripe = await planEnStripe(stripe, supabaseClient, plan);
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      precioBase === Number(plan.precio_base_mes)
        ? { price: enStripe.precio, quantity: 1 }
        : {
            price_data: {
              currency: "mxn",
              product: enStripe.producto,
              unit_amount: Math.round(precioBase * 100),
              recurring: { interval: "month" as const },
            },
            quantity: 1,
          },
    ];

    if (extraUsers > 0) {
      lineItems.push({
        price_data: {
          currency: "mxn",
          product: enStripe.producto,
          unit_amount: Math.round(precioExtra * 100),
          recurring: { interval: "month" as const },
        },
        quantity: extraUsers,
      });
    }

    const origin = req.headers.get("origin") || Deno.env.get("APP_URL") || "";

    // Calculate billing_cycle_anchor: 1st of next month at 00:00 UTC
    const now = new Date();
    const firstOfNextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));
    const anchorTimestamp = Math.floor(firstOfNextMonth.getTime() / 1000);

    logStep("Proration setup", {
      today: now.toISOString(),
      anchor: firstOfNextMonth.toISOString(),
      anchorUnix: anchorTimestamp,
    });

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      line_items: lineItems,
      mode: "subscription",
      success_url: `${origin}/mi-suscripcion?checkout=success`,
      cancel_url: `${origin}/mi-suscripcion?checkout=cancel`,
      metadata: {
        empresa_id: profile.empresa_id,
        plan_id: plan_id,
        num_usuarios: String(usuarios),
        precio_base: String(precioBase),
        precio_extra: String(precioExtra),
        proximo_cobro: firstOfNextMonth.toISOString().slice(0, 10),
      },
      // Con lo que se cotizó aquí activa el plan stripe-webhook al confirmarse el pago.
      subscription_data: {
        billing_cycle_anchor: anchorTimestamp,
        proration_behavior: "create_prorations",
        metadata: {
          empresa_id: profile.empresa_id,
          plan_id: plan_id,
          num_usuarios: String(usuarios),
        },
      },
    });

    logStep("Checkout session created", { sessionId: session.id });

    // Save preliminary subscription record
    const fechaProximoCobro = firstOfNextMonth.toISOString().split("T")[0];

    // Quien ya tiene acceso lo conserva aunque no termine de pagar.
    const conAcceso = ["activa", "trial", "gracia"].includes(actual?.estado ?? "");
    if (!conAcceso) await supabaseClient.from("suscripciones").upsert({
      empresa_id: profile.empresa_id,
      plan_id: plan_id,
      stripe_customer_id: customerId,
      num_usuarios: usuarios,
      precio_base: precioBase,
      precio_usuario_extra: precioExtra,
      periodicidad: "mensual",
      estado: "pendiente_pago",
      fecha_inicio: new Date().toISOString().split("T")[0],
      fecha_proximo_cobro: fechaProximoCobro,
      es_manual: false,
      actualizado_en: new Date().toISOString(),
    }, { onConflict: "empresa_id" }).select();

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: msg });
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: error instanceof PlanError ? 400 : 500,
    });
  }
}));
