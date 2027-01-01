import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { cotizar, PlanError, type SuscripcionActual } from "../_shared/cambioPlan.ts";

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
  console.log(`[SELECT-PLAN] ${step}${d}`);
};

serve(withCors(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  try {
    logStep("Function started");

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError) throw new Error(`Auth error: ${userError.message}`);
    const user = userData.user;
    if (!user) throw new Error("User not found");

    const { data: profile } = await supabase
      .from("profiles")
      .select("empresa_id")
      .eq("id", user.id)
      .single();
    if (!profile?.empresa_id) throw new Error("No empresa found");
    const empresaId = profile.empresa_id;
    logStep("User authenticated", { userId: user.id, empresaId });

    const { plan_id, num_usuarios: pedidos = 1 } = await req.json();
    if (!plan_id) throw new Error("plan_id is required");

    // Get plan
    const { data: plan, error: planErr } = await supabase
      .from("planes")
      .select("*")
      .eq("id", plan_id)
      .single();
    if (planErr || !plan) throw new Error("Plan not found");
    logStep("Plan found", { nombre: plan.nombre, precio: plan.precio_base_mes });

    const now = new Date();
    const today = now.toISOString().split("T")[0];

    const [{ data: esAdmin }, { data: prev }, { count: activos }] = await Promise.all([
      supabase.from("user_roles").select("user_id").eq("user_id", user.id).eq("role", "admin").limit(1),
      supabase.from("suscripciones").select("plan_id, estado, num_usuarios, precio_base, precio_usuario_extra, stripe_subscription_id").eq("empresa_id", empresaId).maybeSingle(),
      supabase.from("profiles").select("id", { count: "exact", head: true }).eq("empresa_id", empresaId).eq("activo", true),
    ]);
    if (!esAdmin?.length) throw new PlanError("Solo un administrador puede elegir el plan");
    const actual = prev as SuscripcionActual | null;
    if (actual?.estado === "activa") throw new PlanError("Ya tienes un plan activo");
    if (actual?.estado === "gracia" && actual.stripe_subscription_id) throw new PlanError("Tienes un pago pendiente. Ponte al corriente y después cambia de plan.");
    const { usuarios: num_usuarios, precioBase, precioExtra, total: subtotal } = cotizar(plan, pedidos, activos ?? 0, actual);

    // Calculate proration: from today to end of month
    const diasEnMes = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const diaActual = now.getDate();
    const diasRestantes = diasEnMes - diaActual + 1; // including today
    const esPrimerDia = diaActual === 1;
    const esProrrateo = !esPrimerDia;

    const total = esProrrateo
      ? Math.round((subtotal / diasEnMes) * diasRestantes * 100) / 100
      : subtotal;

    const periodoInicio = today;
    const periodoFin = new Date(now.getFullYear(), now.getMonth() + 1, 0)
      .toISOString().split("T")[0];
    const firstOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    logStep("Cost calculated", { subtotal, total, diasRestantes, esProrrateo });

    // Update subscription
    const subData = {
      empresa_id: empresaId,
      plan_id: plan_id,
      num_usuarios,
      precio_base: precioBase,
      precio_usuario_extra: precioExtra,
      periodicidad: "mensual",
      estado: "pendiente_pago",
      es_manual: true,
      fecha_inicio: today,
      fecha_proximo_cobro: firstOfNextMonth.toISOString().split("T")[0],
      actualizado_en: now.toISOString(),
    };

    // Upsert subscription (replace trial or existing)
    const { data: existingSub } = await supabase
      .from("suscripciones")
      .select("id")
      .eq("empresa_id", empresaId)
      .limit(1)
      .maybeSingle();

    let suscripcionId: string;
    if (existingSub) {
      const { data: updated, error: upErr } = await supabase
        .from("suscripciones")
        .update(subData)
        .eq("id", existingSub.id)
        .select("id")
        .single();
      if (upErr) throw new Error(`Error updating subscription: ${upErr.message}`);
      suscripcionId = updated.id;
      logStep("Subscription updated", { id: suscripcionId });
    } else {
      const { data: created, error: crErr } = await supabase
        .from("suscripciones")
        .insert(subData)
        .select("id")
        .single();
      if (crErr) throw new Error(`Error creating subscription: ${crErr.message}`);
      suscripcionId = created.id;
      logStep("Subscription created", { id: suscripcionId });
    }

    // Delete any existing pending invoices for this empresa
    await supabase
      .from("facturas")
      .delete()
      .eq("empresa_id", empresaId)
      .eq("estado", "pendiente");

    // Generate invoice
    const facNum = `FAC-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}${String(Math.floor(Math.random() * 9999)).padStart(4, "0")}`;

    const { data: factura, error: facErr } = await supabase
      .from("facturas")
      .insert({
        empresa_id: empresaId,
        suscripcion_id: suscripcionId,
        numero_factura: facNum,
        periodo_inicio: periodoInicio,
        periodo_fin: periodoFin,
        num_usuarios,
        precio_unitario: precioBase,
        subtotal,
        total,
        descuento_porcentaje: 0,
        estado: "pendiente",
        es_prorrateo: esProrrateo,
        fecha_vencimiento: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select()
      .single();

    if (facErr) throw new Error(`Error creating invoice: ${facErr.message}`);
    logStep("Invoice created", { id: factura.id, total, esProrrateo });

    return new Response(JSON.stringify({
      success: true,
      suscripcion_id: suscripcionId,
      factura: {
        id: factura.id,
        numero_factura: facNum,
        total,
        subtotal,
        es_prorrateo: esProrrateo,
        dias_cobrados: diasRestantes,
        periodo_inicio: periodoInicio,
        periodo_fin: periodoFin,
      },
      plan_nombre: plan.nombre,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: msg });
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
}));
