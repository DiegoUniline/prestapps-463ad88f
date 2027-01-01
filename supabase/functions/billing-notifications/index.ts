import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "npm:stripe@18.5.0";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { avisar, fecha, pesos } from "../_shared/avisos.ts";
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

const SUPER_ADMIN_EMAIL = (Deno.env.get("SUPER_ADMIN_EMAIL") || "diego.leon@uniline.mx").trim().toLowerCase();

type Caller = {
  service: boolean;
  userId: string | null;
  email: string | null;
  empresaId: string | null;
  roles: string[];
  superAdmin: boolean;
};

async function getCaller(req: Request, admin: SupabaseClient): Promise<Caller | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceKey && token === serviceKey) {
    return { service: true, userId: null, email: null, empresaId: null, roles: [], superAdmin: false };
  }
  const { data, error } = await admin.auth.getUser(token);
  const user = data?.user;
  if (error || !user) return null;
  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    admin.from("profiles").select("empresa_id").eq("id", user.id).maybeSingle(),
    admin.from("user_roles").select("role").eq("user_id", user.id),
  ]);
  const email = String(user.email || "").toLowerCase();
  return {
    service: false,
    userId: user.id,
    email,
    empresaId: profile?.empresa_id ?? null,
    roles: (roleRows || []).map((r: { role: string }) => r.role),
    superAdmin: !!email && email === SUPER_ADMIN_EMAIL,
  };
}

// Service role and super admin run freely; any other caller (e.g. pg_cron with the anon key) is throttled.
async function cronGate(req: Request, admin: SupabaseClient, nombre: string): Promise<Response | null> {
  const caller = await getCaller(req, admin);
  if (caller?.service || caller?.superAdmin) return null;
  const { data: claimed, error } = await admin.rpc("cron_claim", { p_nombre: nombre, p_min_minutes: 50 });
  if (error) console.error(`[${nombre}] cron_claim error:`, error.message);
  if (error || claimed !== true) {
    return new Response(JSON.stringify({ skipped: true }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  return null;
}

const logStep = (step: string, details?: unknown) => {
  const d = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[BILLING-NOTIF] ${step}${d}`);
};

const DIAS_GRACIA = 3;

interface AdminProfile {
  id: string;
  telefono: string | null;
  nombre_completo: string;
}

interface NotificationResult {
  empresa_id: string;
  action: string;
  daysLeft?: number;
  count?: number;
}

// Same semantics as `e?.message`: Error instances and plain error objects alike.
function errorMessage(e: unknown): string | undefined {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e && typeof e.message === "string") return e.message;
  return undefined;
}

async function getEmpresaAdmins(supabase: SupabaseClient, empresaId: string): Promise<AdminProfile[]> {
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, telefono, nombre_completo")
    .eq("empresa_id", empresaId);
  const ids = (profiles || []).map((p: AdminProfile) => p.id);
  if (!ids.length) return [];
  const { data: admins } = await supabase
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin")
    .in("user_id", ids);
  const adminSet = new Set((admins || []).map((a: { user_id: string }) => a.user_id));
  return (profiles || []).filter((p: AdminProfile) => adminSet.has(p.id));
}

serve(withCors(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } },
  );

  const gate = await cronGate(req, supabase, "billing-notifications");
  if (gate) return gate;

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const stripe = stripeKey ? new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" }) : null;

  const now = new Date();
  const today = now.toISOString().split("T")[0];
  const results: NotificationResult[] = [];

  try {
    logStep("Function started", { today });

    // Los avisos se dejan en la cola (avisos_plataforma): salen por correo y WhatsApp y su clave evita repetirlos.

    // 1. Facturas de hoy
    const { data: todayInvoices } = await supabase
      .from("facturas")
      .select("id, empresa_id, numero_factura, total, fecha_vencimiento, suscripciones!suscripcion_id(stripe_subscription_id)")
      .eq("periodo_inicio", today)
      .is("fecha_pago", null);
    for (const f of todayInvoices || []) {
      const sub = f.suscripciones as unknown as { stripe_subscription_id: string | null } | null;
      if (!sub) continue;
      const limite = fecha(f.fecha_vencimiento);
      await avisar(supabase, f.empresa_id, "factura_lista", f.id, {
        factura: f.numero_factura, monto: pesos(Number(f.total)),
        forma: sub.stripe_subscription_id ? "Se cobra a tu tarjeta" : limite ? `Págala antes del ${limite}` : `Tienes ${DIAS_GRACIA} días para pagarla`,
      });
      results.push({ empresa_id: f.empresa_id, action: "factura_notificada" });
    }

    // 2. Pagos de hoy. Los de Stripe ya los avisó stripe-webhook con la misma clave.
    const { data: paidToday } = await supabase
      .from("facturas")
      .select("id, empresa_id, numero_factura, total, stripe_invoice_id, suscripciones!suscripcion_id(fecha_proximo_cobro)")
      .eq("estado", "pagada")
      .gt("total", 0)
      .gte("fecha_pago", today);
    for (const f of paidToday || []) {
      const sub = f.suscripciones as unknown as { fecha_proximo_cobro: string | null } | null;
      if (!sub) continue;
      const datos = { monto: pesos(Number(f.total)), factura: f.numero_factura, proximo: fecha(sub.fecha_proximo_cobro) };
      await avisar(supabase, f.empresa_id, "pago_recibido", f.stripe_invoice_id ?? f.id, datos);
      await avisar(supabase, f.empresa_id, "dueno_pago", f.stripe_invoice_id ?? f.id, datos);
      results.push({ empresa_id: f.empresa_id, action: "pago_notificado" });
    }

    // 3. Días de gracia
    const { data: graciaSubs } = await supabase
      .from("suscripciones")
      .select("id, empresa_id, actualizado_en")
      .eq("estado", "gracia");
    for (const sub of graciaSubs || []) {
      const desde = sub.actualizado_en ? new Date(sub.actualizado_en) : now;
      const daysLeft = DIAS_GRACIA - Math.floor((now.getTime() - desde.getTime()) / 86_400_000);
      if (daysLeft <= 0) continue;
      await avisar(supabase, sub.empresa_id, "pago_pendiente", `${sub.id}:${today}`, { plazo: daysLeft === 1 ? "1 día" : `${daysLeft} días` });
      results.push({ empresa_id: sub.empresa_id, action: "gracia_reminder", daysLeft });
    }

    // 4. Pausadas hoy
    const { data: suspendedSubs } = await supabase
      .from("suscripciones")
      .select("id, empresa_id")
      .eq("estado", "suspendida")
      .gte("actualizado_en", today);
    for (const sub of suspendedSubs || []) {
      await avisar(supabase, sub.empresa_id, "cuenta_pausada", `${sub.id}:${today}`);
      await avisar(supabase, sub.empresa_id, "dueno_atencion", `pausa:${sub.id}:${today}`, { motivo: "No pagó a tiempo y su servicio se pausó" });
      results.push({ empresa_id: sub.empresa_id, action: "suspension_notificada" });
    }

    // 5. Vencen mañana, con su liga de pago. Las pruebas gratis las avisa la base (avisos_prueba_por_vencer).
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const tomorrowStr = tomorrow.toISOString().split("T")[0];

    const { data: expiringSubs } = await supabase
      .from("suscripciones")
      .select("*, planes(*)")
      .eq("estado", "activa")
      .eq("fecha_vencimiento", tomorrowStr);

    for (const sub of (expiringSubs || [])) {
      try {
        const { data: empData } = await supabase
          .from("empresas")
          .select("nombre")
          .eq("id", sub.empresa_id)
          .single();
        const empresaNombre = empData?.nombre || "tu empresa";

        // Get admin for Stripe checkout
        const adminProfile = (await getEmpresaAdmins(supabase, sub.empresa_id))[0];
        if (!adminProfile) continue;

        const { data: authData } = await supabase.auth.admin.getUserById(adminProfile.id);
        const adminEmail = authData?.user?.email;

        let checkoutUrl = "";

        if (stripe && sub.plan_id && sub.planes) {
          try {
            let customerId = sub.stripe_customer_id;
            if (!customerId && adminEmail) {
              const customers = await stripe.customers.list({ email: adminEmail, limit: 1 });
              if (customers.data.length > 0) {
                customerId = customers.data[0].id;
              } else {
                const customer = await stripe.customers.create({
                  email: adminEmail,
                  name: adminProfile.nombre_completo || empresaNombre,
                  metadata: { empresa_id: sub.empresa_id },
                });
                customerId = customer.id;
              }
            }

            const extraUsers = Math.max(0, sub.num_usuarios - (sub.planes?.usuarios_incluidos || 1));
            const enStripe = await planEnStripe(stripe, supabase, sub.planes);
            const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [{ price: enStripe.precio, quantity: 1 }];
            if (extraUsers > 0) {
              lineItems.push({
                price_data: {
                  currency: "mxn",
                  product: enStripe.producto,
                  unit_amount: Math.round(sub.precio_usuario_extra * 100),
                  recurring: { interval: "month" as const },
                },
                quantity: extraUsers,
              });
            }

            const postExpiry = new Date(tomorrow.getTime() + 24 * 60 * 60 * 1000);
            const nextFirst = new Date(Date.UTC(postExpiry.getUTCFullYear(), postExpiry.getUTCMonth() + 1, 1));
            const anchorTs = Math.floor(nextFirst.getTime() / 1000);

            const sessionParams: Stripe.Checkout.SessionCreateParams = {
              line_items: lineItems,
              mode: "subscription",
              success_url: `${Deno.env.get("APP_URL")}/mi-suscripcion?checkout=success`,
              cancel_url: `${Deno.env.get("APP_URL")}/mi-suscripcion?checkout=cancel`,
              metadata: { empresa_id: sub.empresa_id, plan_id: sub.plan_id, num_usuarios: String(sub.num_usuarios), renewal: "true" },
              subscription_data: {
                billing_cycle_anchor: anchorTs,
                proration_behavior: "create_prorations",
                metadata: { empresa_id: sub.empresa_id, plan_id: sub.plan_id, num_usuarios: String(sub.num_usuarios) },
              },
            };
            if (customerId) sessionParams.customer = customerId;
            else if (adminEmail) sessionParams.customer_email = adminEmail;

            const session = await stripe.checkout.sessions.create(sessionParams);
            checkoutUrl = session.url || "";
          } catch (stripeErr) {
            logStep("Error creating checkout", { empresa_id: sub.empresa_id, error: errorMessage(stripeErr) });
          }
        }

        await avisar(supabase, sub.empresa_id, "suscripcion_por_vencer", `${sub.id}:${tomorrowStr}`, { link: checkoutUrl });
        results.push({ empresa_id: sub.empresa_id, action: "expiration_reminder" });
      } catch (err) {
        logStep("Error expiration reminder", { empresa_id: sub.empresa_id, error: errorMessage(err) });
      }
    }

    // 6. Cobros automáticos a clientes de las empresas que no pasaron hoy
    const { data: failedCharges } = await supabase
      .from("stripe_charges_log")
      .select("empresa_id")
      .eq("status", "failed")
      .gte("created_at", today);
    const porEmpresa = new Map<string, number>();
    for (const c of failedCharges || []) porEmpresa.set(c.empresa_id, (porEmpresa.get(c.empresa_id) ?? 0) + 1);
    for (const [empresaId, count] of porEmpresa) {
      await avisar(supabase, empresaId, "cobros_fallidos", `${empresaId}:${today}`, { cuantos: count });
      results.push({ empresa_id: empresaId, action: "cobro_fallido_notificado", count });
    }

    logStep("Billing notifications complete", { resultsCount: results.length });

    return new Response(JSON.stringify({ success: true, processed: results.length, results }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: msg });
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
}));
