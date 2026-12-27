// Super Admin: enlaces de pago de un solo uso y de suscripción mensual en la cuenta de Stripe de FINAMEC.
import Stripe from "npm:stripe@18.5.0";
import { AppError, clienteServicio, exigirSesion, json, servir, type SupabaseClient } from "../_shared/http.ts";

const ORIGEN = "finamec-enlace";
const MINIMO = 10, MAXIMO = 500_000;

const resumen = (l: Stripe.PaymentLink) => ({
  id: l.id, url: l.url, concepto: l.metadata.concepto || "Pago", monto: Number(l.metadata.monto), creado: l.metadata.creado,
  estado: (l.restrictions?.completed_sessions?.count ?? 0) > 0 ? "pagado" : l.active ? "pendiente" : "cancelado",
});

interface Suscripcion {
  empresa_id: string; plan_id: string; estado: string; num_usuarios: number; precio_base: string; precio_usuario_extra: string;
  descuento_porcentaje: string | null; empresas: { nombre: string }; planes: { nombre: string; usuarios_incluidos: number } | null;
}

/** Lo que paga hoy cada empresa al mes: su precio, usuarios extra, asistente y descuento (igual que billing-cycle). */
async function mensualidades(servicio: SupabaseClient, empresaId?: string) {
  let q = servicio.from("suscripciones").select("empresa_id, plan_id, estado, num_usuarios, precio_base, precio_usuario_extra, descuento_porcentaje, empresas!inner(nombre), planes(nombre, usuarios_incluidos)");
  if (empresaId) q = q.eq("empresa_id", empresaId);
  const [subs, ia] = await Promise.all([q, servicio.from("wa_ia").select("empresa_id, precio").eq("contratada", true)]);
  if (subs.error) throw subs.error;
  if (ia.error) throw ia.error;
  const asistente = new Map((ia.data ?? []).map((a) => [a.empresa_id as string, Number(a.precio)]));
  return ((subs.data ?? []) as unknown as Suscripcion[]).map((s) => {
    const factor = 1 - Number(s.descuento_porcentaje || 0) / 100;
    const extra = Math.max(0, s.num_usuarios - (s.planes?.usuarios_incluidos || 1));
    const plan = Math.round((Number(s.precio_base) + extra * Number(s.precio_usuario_extra)) * factor * 100);
    const iaCentavos = Math.round((asistente.get(s.empresa_id) ?? 0) * factor * 100);
    return { empresa_id: s.empresa_id, plan_id: s.plan_id, nombre: s.empresas.nombre, plan: s.planes?.nombre || "Suscripción", estado: s.estado, usuarios: s.num_usuarios, centavosPlan: plan, centavosIa: iaCentavos, monto: (plan + iaCentavos) / 100 };
  }).filter((s) => s.centavosPlan > 0).sort((a, b) => a.nombre.localeCompare(b.nombre));
}

/** Correo del administrador más antiguo: el mismo con el que entra al portal de Stripe. */
async function clienteStripe(stripe: Stripe, servicio: SupabaseClient, empresaId: string, nombre: string) {
  const { data: perfiles } = await servicio.from("profiles").select("id").eq("empresa_id", empresaId).eq("activo", true).order("created_at");
  const ids = (perfiles ?? []).map((p) => p.id as string);
  const { data: admins } = await servicio.from("user_roles").select("user_id").eq("role", "admin").in("user_id", ids);
  const admin = ids.find((id) => admins?.some((a) => a.user_id === id));
  const correo = admin ? (await servicio.auth.admin.getUserById(admin)).data.user?.email : null;
  if (!correo) throw new AppError("Esa empresa no tiene un administrador con correo");
  const { data } = await stripe.customers.list({ email: correo, limit: 1 });
  return data[0]?.id ?? (await stripe.customers.create({ email: correo, name: nombre, metadata: { empresa_id: empresaId } })).id;
}

servir(async (req) => {
  const servicio = clienteServicio();
  const { db } = await exigirSesion(req, servicio);
  const { data: permitido, error } = await db.rpc("is_super_admin");
  if (error || permitido !== true) throw new AppError("Solo el super administrador puede crear enlaces", 403);

  const llave = Deno.env.get("STRIPE_SECRET_KEY")?.trim();
  if (!llave) throw new AppError("Falta guardar la clave de Stripe");
  const stripe = new Stripe(llave, { apiVersion: "2025-08-27.basil", httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2, timeout: 20_000 });
  const p = await req.json().catch(() => ({})) as { action?: string; monto?: unknown; concepto?: unknown; clave?: unknown; id?: unknown; empresa_id?: unknown; primer_cobro?: unknown };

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

    if (p.action === "empresas") {
      return json({ empresas: (await mensualidades(servicio)).map(({ empresa_id, nombre, plan, estado, usuarios, monto }) => ({ empresa_id, nombre, plan, estado, usuarios, monto })) });
    }

    // Guarda la tarjeta ahora y empieza a cobrar el día elegido; hasta entonces no se cobra nada.
    if (p.action === "suscripcion") {
      const fecha = String(p.primer_cobro ?? ""), clave = String(p.clave ?? "");
      if (!/^\d{4}-\d{2}-01$/.test(fecha)) throw new AppError("El primer cobro debe ser el día 1 de un mes");
      if (!/^[\w-]{16,64}$/.test(clave)) throw new AppError("Vuelve a intentarlo");
      const inicio = Date.parse(`${fecha}T12:00:00Z`);
      // El enlace dura 24 h y Stripe pide al menos 48 h entre la firma y el primer cobro.
      if (!(inicio - Date.now() > 73 * 3_600_000)) throw new AppError("Falta muy poco para esa fecha. Elige el mes siguiente.");
      if (inicio - Date.now() > 100 * 86_400_000) throw new AppError("Elige una fecha más cercana");
      const [s] = await mensualidades(servicio, String(p.empresa_id ?? ""));
      if (!s) throw new AppError("Esa empresa no tiene un precio mensual");
      const linea = (name: string, unit_amount: number) => ({ quantity: 1, price_data: { currency: "mxn", unit_amount, recurring: { interval: "month" as const }, product_data: { name } } });
      const metadata = { empresa_id: s.empresa_id, plan_id: s.plan_id, num_usuarios: String(s.usuarios), traslado: "1", primer_cobro: fecha };
      const app = (Deno.env.get("APP_URL") || "https://finamec.com").replace(/\/$/, "");
      const sesion = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: await clienteStripe(stripe, servicio, s.empresa_id, s.nombre),
        line_items: [linea(`FINAMEC ${s.plan}`, s.centavosPlan), ...(s.centavosIa ? [linea("Agente de IA para WhatsApp", s.centavosIa)] : [])],
        payment_method_collection: "always",
        subscription_data: { trial_end: Math.floor(inicio / 1000), metadata },
        metadata,
        success_url: `${app}/mi-suscripcion?checkout=success`,
        cancel_url: `${app}/mi-suscripcion`,
      }, { idempotencyKey: `traslado-${clave}` });
      return json({ url: sesion.url, nombre: s.nombre, monto: s.monto, primer_cobro: fecha });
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
