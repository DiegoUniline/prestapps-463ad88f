import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "npm:stripe@18.5.0";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { avisar, fecha, pesos } from "../_shared/avisos.ts";
import { pagoDeFactura, suscripcionDeFactura } from "../_shared/facturaStripe.ts";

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
  console.log(`[STRIPE-WEBHOOK] ${step}${d}`);
};

function getReadableError(code: string, message: string): string {
  const map: Record<string, string> = {
    card_declined: "Tu tarjeta fue rechazada por el banco",
    insufficient_funds: "Fondos insuficientes en la tarjeta",
    expired_card: "Tu tarjeta está vencida",
    incorrect_cvc: "El código de seguridad (CVC) es incorrecto",
    processing_error: "Error temporal al procesar el pago",
    lost_card: "La tarjeta fue reportada como perdida",
    stolen_card: "La tarjeta fue reportada como robada",
    generic_decline: "El banco rechazó la transacción",
    authentication_required: "Se requiere autenticación adicional (3D Secure)",
    payment_intent_payment_attempt_failed: "No se pudo completar el cobro",
  };
  return map[code] || message || "Error al procesar el pago";
}

// Pre-"basil" top-level fields; the current Stripe typings no longer declare them.
type ChargeLegacy = Stripe.Charge & { invoice?: string | Stripe.Invoice | null };

// Same semantics as `e?.message`: Error instances and plain error objects alike.
function errorMessage(e: unknown): string | undefined {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e && typeof e.message === "string") return e.message;
  return undefined;
}

// True when the subscription already has a paid invoice covering today.
async function hasPaidCurrentPeriod(supabase: SupabaseClient, suscripcionId: string): Promise<boolean> {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase
    .from("facturas")
    .select("id")
    .eq("suscripcion_id", suscripcionId)
    .eq("estado", "pagada")
    .lte("periodo_inicio", today)
    .gte("periodo_fin", today)
    .limit(1);
  return Array.isArray(data) && data.length > 0;
}

serve(withCors(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!stripeKey || !webhookSecret) {
    logStep("ERROR", { message: "Missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET" });
    return new Response("Server misconfigured", { status: 500 });
  }

  const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  const body = await req.text();
  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    logStep("ERROR", { message: "No stripe-signature header" });
    return new Response("No signature", { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, sig, webhookSecret);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logStep("Signature verification failed", { message: msg });
    return new Response(`Webhook Error: ${msg}`, { status: 400 });
  }

  logStep("Event received", { type: event.type, id: event.id });

  // Dedupe: Stripe delivers at-least-once
  let eventRecorded = false;
  const { error: evErr } = await supabase.from("stripe_events").insert({ event_id: event.id, tipo: event.type });
  if (evErr) {
    if (evErr.code === "23505") {
      logStep("Duplicate event, skipping", { id: event.id });
      return new Response(JSON.stringify({ received: true, duplicate: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    logStep("Could not record event (continuing)", { error: evErr.message });
  } else {
    eventRecorded = true;
  }

  try {
    switch (event.type) {
      // ── Checkout completed: activate subscription ──
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const empresaId = session.metadata?.empresa_id;
        const planId = session.metadata?.plan_id;
        const numUsuarios = parseInt(session.metadata?.num_usuarios || "1");
        const subscriptionId = session.subscription as string;
        const customerId = session.customer as string;

        if (!empresaId) {
          logStep("No empresa_id in metadata, skipping");
          break;
        }

        logStep("Checkout completed", { empresaId, planId, subscriptionId, customerId });

        // Retrieve subscription to get payment method details
        let cardBrand: string | null = null;
        let cardLast4: string | null = null;
        let paymentMethodId: string | null = null;

        if (subscriptionId) {
          try {
            const sub = await stripe.subscriptions.retrieve(subscriptionId, {
              expand: ["default_payment_method"],
            });
            const pm = sub.default_payment_method as Stripe.PaymentMethod | null;
            if (pm?.card) {
              cardBrand = pm.card.brand;
              cardLast4 = pm.card.last4;
              paymentMethodId = pm.id;
            }
          } catch (e) {
            logStep("Could not retrieve payment method", { error: String(e) });
          }
        }

        // Cambio a esta cuenta de Stripe: la empresa ya está activa, solo se cambia quién le cobra.
        const traslado = session.metadata?.traslado === "1";
        // Contratado en Mi Suscripción: trae el plan y el precio que se cotizó.
        const contratado = Number(session.metadata?.precio_base) > 0;
        const { data: previa, error: previaError } = await supabase.from("suscripciones").select("stripe_subscription_id").eq("empresa_id", empresaId).maybeSingle();
        if (previaError) throw previaError;
        const cambios = supabase
          .from("suscripciones")
          .update({
            estado: "activa",
            stripe_subscription_id: subscriptionId,
            stripe_customer_id: customerId,
            stripe_payment_method_id: paymentMethodId,
            card_brand: cardBrand,
            card_last4: cardLast4,
            num_usuarios: numUsuarios,
            ...(traslado && { es_manual: false, fecha_vencimiento: null, fecha_proximo_cobro: session.metadata?.primer_cobro }),
            ...(contratado && {
              plan_id: planId, precio_base: Number(session.metadata?.precio_base), precio_usuario_extra: Number(session.metadata?.precio_extra),
              periodicidad: "mensual", es_manual: false, fecha_vencimiento: null, fecha_proximo_cobro: session.metadata?.proximo_cobro,
            }),
            actualizado_en: new Date().toISOString(),
          })
          .eq("empresa_id", empresaId);
        const { error: updateError } = await (traslado || contratado ? cambios : cambios.eq("estado", "pendiente_pago"));

        if (updateError) {
          // Stripe lo vuelve a mandar: ya pagó y tiene que quedar activo.
          throw new Error(`No se activó la suscripción: ${updateError.message}`);
        } else {
          logStep("Subscription activated", { empresaId });
          // Solo una suscripción por empresa: la anterior se cancela para no cobrar doble.
          const anterior = previa?.stripe_subscription_id;
          if (contratado && anterior && anterior !== subscriptionId) {
            try {
              await stripe.subscriptions.cancel(anterior, { prorate: true });
            } catch (e) {
              logStep("No se canceló la suscripción anterior", { anterior, error: String(e) });
            }
          }
        }
        break;
      }

      // ── Invoice paid: keep subscription active, log factura ──
      case "invoice.paid": {
        const invoice = event.data.object as Stripe.Invoice;
        const subscriptionId = suscripcionDeFactura(invoice);
        if (!subscriptionId) {
          logStep("Invoice without subscription, skipping", { invoice: invoice.id });
          break;
        }

        // Al guardar la tarjeta sin cobrar todavía, Stripe manda una factura en ceros: no es un pago.
        if (!invoice.amount_paid && invoice.billing_reason === "subscription_create") {
          logStep("Zero invoice on signup, skipping", { subscriptionId });
          break;
        }

        logStep("Invoice paid", { subscriptionId, amount: invoice.amount_paid });

        // Find suscripcion by stripe_subscription_id
        const { data: sub } = await supabase
          .from("suscripciones")
          .select("id, empresa_id, plan_id, num_usuarios, precio_base, descuento_porcentaje")
          .eq("stripe_subscription_id", subscriptionId)
          .single();

        if (!sub) {
          logStep("No matching subscription found for invoice");
          break;
        }

        // Update estado to activa and next billing date
        const nextBilling = invoice.lines?.data?.[0]?.period?.end;
        const fechaProximoCobro = nextBilling
          ? new Date(nextBilling * 1000).toISOString().split("T")[0]
          : undefined;

        await supabase
          .from("suscripciones")
          .update({
            estado: "activa",
            ...(fechaProximoCobro && { fecha_proximo_cobro: fechaProximoCobro }),
            actualizado_en: new Date().toISOString(),
          })
          .eq("id", sub.id);

        // Record factura
        const periodStart = invoice.lines?.data?.[0]?.period?.start;
        const periodEnd = invoice.lines?.data?.[0]?.period?.end;
        const now = new Date();
        const facNum = `FAC-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}${String(Math.floor(Math.random() * 9999)).padStart(4, "0")}`;

        const periodoInicio = periodStart ? new Date(periodStart * 1000).toISOString().split("T")[0] : now.toISOString().split("T")[0];
        const piId = pagoDeFactura(invoice);
        let facturaNumero = facNum;

        // Idempotent on stripe_invoice_id: reuse the row billing-cycle/billing-fix-drafts may have created
        const { data: facExistente } = await supabase
          .from("facturas")
          .select("id, numero_factura")
          .eq("stripe_invoice_id", invoice.id)
          .limit(1)
          .maybeSingle();

        let facPendiente: { id: string; numero_factura: string | null } | null = null;
        if (!facExistente) {
          const { data } = await supabase
            .from("facturas")
            .select("id, numero_factura")
            .eq("suscripcion_id", sub.id)
            .eq("periodo_inicio", periodoInicio)
            .is("stripe_invoice_id", null)
            .in("estado", ["procesando", "pendiente"])
            .limit(1)
            .maybeSingle();
          facPendiente = data;
        }

        const facDestino = facExistente || facPendiente;
        if (facDestino) {
          facturaNumero = facDestino.numero_factura || facNum;
          await supabase.from("facturas").update({
            estado: "pagada",
            fecha_pago: now.toISOString(),
            stripe_invoice_id: invoice.id,
            stripe_payment_intent_id: piId,
          }).eq("id", facDestino.id);
        } else {
          const { error: facErr } = await supabase.from("facturas").insert({
            empresa_id: sub.empresa_id,
            suscripcion_id: sub.id,
            numero_factura: facNum,
            periodo_inicio: periodoInicio,
            periodo_fin: periodEnd ? new Date(periodEnd * 1000).toISOString().split("T")[0] : now.toISOString().split("T")[0],
            num_usuarios: sub.num_usuarios,
            precio_unitario: sub.precio_base,
            descuento_porcentaje: sub.descuento_porcentaje || 0,
            subtotal: (invoice.amount_paid || 0) / 100,
            total: (invoice.amount_paid || 0) / 100,
            estado: "pagada",
            fecha_pago: now.toISOString(),
            stripe_invoice_id: invoice.id,
            stripe_payment_intent_id: piId,
          });
          if (facErr && facErr.code !== "23505") logStep("Error recording factura", { error: facErr.message });
        }

        logStep("Invoice recorded", { empresaId: sub.empresa_id });

        // Por correo y WhatsApp, a la empresa y al dueño. Lo manda aviso-altas.
        if (invoice.amount_paid) {
          const datos = { monto: pesos(invoice.amount_paid / 100), factura: facturaNumero, proximo: fecha(fechaProximoCobro) };
          await avisar(supabase, sub.empresa_id, "pago_recibido", String(invoice.id), datos);
          await avisar(supabase, sub.empresa_id, "dueno_pago", String(invoice.id), datos);
        }

        break;
      }

      // ── Subscription updated (e.g. past_due) ──
      case "customer.subscription.updated": {
        const sub = event.data.object as Stripe.Subscription;
        const subId = sub.id;

        let dbEstado: string;
        if (sub.status === "active" || sub.status === "trialing") dbEstado = "activa";
        else if (sub.status === "past_due") dbEstado = "gracia";
        else if (sub.status === "unpaid") dbEstado = "suspendida";
        else dbEstado = sub.status;

        logStep("Subscription updated", { subId, stripeStatus: sub.status, dbEstado });

        // Never downgrade an account that already paid the current period
        if (dbEstado === "gracia" || dbEstado === "suspendida") {
          const { data: dbSub } = await supabase
            .from("suscripciones")
            .select("id")
            .eq("stripe_subscription_id", subId)
            .maybeSingle();

          if (dbSub?.id && (await hasPaidCurrentPeriod(supabase, dbSub.id))) {
            logStep("Skip downgrade: current period already paid", { subId });
            break;
          }
        }

        await supabase
          .from("suscripciones")
          .update({ estado: dbEstado, actualizado_en: new Date().toISOString() })
          .eq("stripe_subscription_id", subId);

        break;
      }


      // ── Subscription deleted/cancelled ──
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        logStep("Subscription deleted", { subId: sub.id });

        await supabase
          .from("suscripciones")
          .update({ estado: "cancelada", actualizado_en: new Date().toISOString() })
          .eq("stripe_subscription_id", sub.id);

        break;
      }

      // ── Charge failed — notify admin via WhatsApp ──
      case "charge.failed": {
        const charge = event.data.object as Stripe.Charge;
        const customerEmail = charge.billing_details?.email || charge.receipt_email || "desconocido";
        const amount = ((charge.amount || 0) / 100).toFixed(2);
        const currency = (charge.currency || "mxn").toUpperCase();
        const failureMessage = charge.failure_message || "Error desconocido";
        const failureCode = charge.failure_code || "N/A";

        logStep("Charge failed", { customerEmail, amount, failureCode, failureMessage });

        // Find empresa by stripe customer
        const customerId = charge.customer as string;
        if (customerId) {
          const { data: suscripcionData } = await supabase
            .from("suscripciones")
            .select("id, empresa_id, stripe_subscription_id")
            .eq("stripe_customer_id", customerId)
            .maybeSingle();

          // Ignore charges coming from a duplicate / unlinked Stripe subscription
          let chargeSubId: string | null = null;
          try {
            const invoiceId = ((charge as ChargeLegacy).invoice as string) || null;
            if (invoiceId) {
              const inv = await stripe.invoices.retrieve(invoiceId);
              chargeSubId = suscripcionDeFactura(inv);
            }
          } catch (e) {
            logStep("Could not resolve invoice for charge", { error: String(e) });
          }

          if (
            chargeSubId && suscripcionData?.stripe_subscription_id &&
            chargeSubId !== suscripcionData.stripe_subscription_id
          ) {
            logStep("Skip failed-charge alert: duplicate subscription", { chargeSubId });
            break;
          }

          if (suscripcionData?.id && (await hasPaidCurrentPeriod(supabase, suscripcionData.id))) {
            logStep("Skip failed-charge alert: current period already paid");
            break;
          }

          if (suscripcionData?.empresa_id) {

            const monto = pesos((charge.amount || 0) / 100), motivo = getReadableError(failureCode, failureMessage);
            await avisar(supabase, suscripcionData.empresa_id, "pago_fallido", charge.id, { monto, motivo });
            await avisar(supabase, suscripcionData.empresa_id, "dueno_atencion", charge.id, { motivo: `No pasó el cobro de ${monto}: ${motivo}` });
          }
        }
        break;
      }

      // ── Payment intent failed ──
      case "payment_intent.payment_failed": {
        const pi = event.data.object as Stripe.PaymentIntent;
        logStep("Payment intent failed", { id: pi.id, status: pi.status });
        // Already handled by charge.failed above
        break;
      }

      default:
        logStep("Unhandled event type", { type: event.type });
    }

    return new Response(JSON.stringify({ received: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logStep("ERROR processing event", { message: msg });
    // Let Stripe's retry process the event again
    if (eventRecorded) await supabase.from("stripe_events").delete().eq("event_id", event.id);
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
}));
