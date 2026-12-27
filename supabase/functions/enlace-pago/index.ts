// Super Admin: enlaces de pago de un solo uso en la cuenta de Stripe de FINAMEC.
import Stripe from "npm:stripe@18.5.0";
import { AppError, clienteServicio, exigirSesion, json, servir } from "../_shared/http.ts";

const ORIGEN = "finamec-enlace";
const MINIMO = 10, MAXIMO = 500_000;

const resumen = (l: Stripe.PaymentLink) => ({
  id: l.id, url: l.url, concepto: l.metadata.concepto || "Pago", monto: Number(l.metadata.monto), creado: l.metadata.creado,
  estado: (l.restrictions?.completed_sessions?.count ?? 0) > 0 ? "pagado" : l.active ? "pendiente" : "cancelado",
});

servir(async (req) => {
  const { db } = await exigirSesion(req, clienteServicio());
  const { data: permitido, error } = await db.rpc("is_super_admin");
  if (error || permitido !== true) throw new AppError("Solo el super administrador puede crear enlaces", 403);

  const llave = Deno.env.get("STRIPE_SECRET_KEY")?.trim();
  if (!llave) throw new AppError("Falta guardar la clave de Stripe");
  const stripe = new Stripe(llave, { apiVersion: "2025-08-27.basil", httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2, timeout: 20_000 });
  const p = await req.json().catch(() => ({})) as { action?: string; monto?: unknown; concepto?: unknown; clave?: unknown; id?: unknown };

  try {
    if (p.action === "listar") {
      const { data } = await stripe.paymentLinks.list({ limit: 100 });
      return json({ enlaces: data.filter((l) => l.metadata.origen === ORIGEN).map(resumen) });
    }

    if (p.action === "crear") {
      const monto = Math.round(Number(p.monto) * 100) / 100;
      const concepto = String(p.concepto ?? "").trim().slice(0, 120);
      const clave = String(p.clave ?? "");
      if (!(monto >= MINIMO && monto <= MAXIMO)) throw new AppError(`El monto debe estar entre $${MINIMO} y $${MAXIMO.toLocaleString("es-MX")}`);
      if (!concepto) throw new AppError("Escribe el concepto");
      if (!/^[\w-]{16,64}$/.test(clave)) throw new AppError("Vuelve a intentarlo");
      // La misma clave no crea dos enlaces aunque se repita la petición.
      const precio = await stripe.prices.create(
        { currency: "mxn", unit_amount: Math.round(monto * 100), product_data: { name: concepto } },
        { idempotencyKey: `enlace-precio-${clave}` },
      );
      const enlace = await stripe.paymentLinks.create({
        line_items: [{ price: precio.id, quantity: 1 }],
        restrictions: { completed_sessions: { limit: 1 } },
        inactive_message: "Este enlace ya se pagó o se canceló.",
        metadata: { origen: ORIGEN, concepto, monto: monto.toFixed(2), creado: new Date(precio.created * 1000).toISOString() },
      }, { idempotencyKey: `enlace-${clave}` });
      return json(resumen(enlace));
    }

    if (p.action === "cancelar") {
      const id = String(p.id ?? "");
      if (!/^plink_\w+$/.test(id)) throw new AppError("Enlace no válido");
      const actual = await stripe.paymentLinks.retrieve(id);
      if (actual.metadata.origen !== ORIGEN) throw new AppError("Ese enlace no se creó aquí");
      return json(resumen(await stripe.paymentLinks.update(id, { active: false })));
    }
  } catch (e) {
    if (e instanceof Stripe.errors.StripeAuthenticationError) throw new AppError("Stripe no reconoce la clave guardada. Revisa STRIPE_SECRET_KEY.");
    if (e instanceof Stripe.errors.StripePermissionError) throw new AppError("La clave de Stripe no tiene permiso para crear enlaces de pago.");
    if (e instanceof Stripe.errors.StripeError) { console.error("enlace-pago", e.type, e.code, e.message); throw new AppError(`Stripe respondió: ${e.message}`); }
    throw e;
  }
  throw new AppError("Acción no válida");
});
