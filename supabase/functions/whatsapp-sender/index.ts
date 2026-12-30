import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { esQr } from "../_shared/evolution.ts";
import { revisarNumeros, revisarTrasFallo } from "../_shared/qr-conexion.ts";
import { enviarWa } from "../_shared/whatsapp.ts";
import type { ResultadoWa } from "../_shared/whatsapp-hades.ts";
import { enviarProgramados } from "../_shared/programados.ts";
import { clasificar, clasificarRed, MENSAJE_FALLO, SIN_WHATSAPP, type Fallo } from "../_shared/whatsapp-proxy.ts";
import { type ReciboDatos, reciboTexto, type TicketConfig } from "../_shared/recibo-imagen.ts";
import { cargarLogo, reciboPng } from "../_shared/recibo-png.ts";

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

/** Donde el cliente comprueba su recibo (/r/<codigo>). */
const SITIO = Deno.env.get("APP_URL") || "https://finamec.com";

// whatsapp_config.select("*"): only these columns are read.
interface WhatsappConfigRow {
  activo: boolean;
  api_url: string;
  api_token: string;
}

// whatsapp_cola row (whatsapp_cola_claim RETURNS SETOF public.whatsapp_cola)
interface ColaRow {
  id: string;
  empresa_id: string;
  telefono: string;
  tipo: string;
  mensaje: string | null;
  media_url: string | null;
  media_tipo: string | null;
  media_nombre: string | null;
  referencia_id: string | null;
  ultimo_error: string | null;
  created_at: string;
  // Solo del servidor: plantilla y variables para Meta, y datos del comprobante de pago.
  datos: { plantilla?: string; variables?: unknown[]; recibo?: ReciboDatos; cuotas?: string[] } | null;
}

/** Número por el que sale el mensaje: el del cobrador del cliente o el principal. null = conexión anterior con token. */
interface Numero {
  id: string;
  conexion_id: string;
  plantillas: Record<string, string>;
  /** El cliente escribió a ese número en las últimas 24 h (por QR siempre se puede). */
  ventana: boolean;
}

interface ClienteRecordatorio {
  nombre_completo: string;
  telefono: string | null;
}

interface PrestamoRecordatorio {
  id: string;
  cliente_id: string;
  num_cuotas: number;
  monto_solicitado: number;
  id_prestamo: string;
  clientes: ClienteRecordatorio | null;
}

interface CuotaRecordatorio {
  id: string;
  num_cuota: number;
  fecha_vencimiento: string;
  saldo_total: number | null;
  saldo_mora: number | null;
  saldo_capital: number | null;
  saldo_interes: number | null;
  capital_interes: number | null;
  prestamo_id: string;
  empresa_id: string | null;
  prestamos: PrestamoRecordatorio | null;
}

type CuotaConPrestamo = CuotaRecordatorio & { prestamo: PrestamoRecordatorio | null };

type WaPayload = Record<string, unknown>;

// Same semantics as `e?.message`: Error instances and plain error objects (e.g. PostgrestError) alike.
function errorMessage(e: unknown): string | undefined {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e && typeof e.message === "string") return e.message;
  return undefined;
}

Deno.serve(withCors(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const body = (await req.json().catch(() => null)) || {};
    const { action } = body;
    const caller = await getCaller(req, supabase);

    // ── process-queue (whatsapp_cola) ──────────────────
    // Usuarios: solo su empresa. Service role / super admin: todas (o body.empresa_id).
    // Sin sesión (pg_cron con la clave publicable): todas, como máximo una vez por minuto.
    // Solo envía filas ya encoladas, así que es seguro e idempotente.
    if (action === "process-queue") {
      let empresaFiltro: string | null = null;
      if (caller?.service || caller?.superAdmin) {
        empresaFiltro = body.empresa_id || null;
      } else if (caller) {
        if (!caller.empresaId) {
          return new Response(JSON.stringify({ error: "Sin empresa asociada" }), {
            status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        empresaFiltro = caller.empresaId;
      } else {
        const { data: claimed, error: claimErr } = await supabase.rpc("cron_claim", { p_nombre: "whatsapp-queue", p_min_minutes: 1 });
        if (claimErr) console.error("[whatsapp-queue] cron_claim error:", claimErr.message);
        if (claimErr || claimed !== true) {
          return new Response(JSON.stringify({ skipped: true }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
      if (!empresaFiltro) await enviarProgramados(supabase).catch((e) => console.error("[programados]", errorMessage(e)));
      const [resumen] = await Promise.all([
        processQueue(supabase, supabaseUrl, empresaFiltro),
        empresaFiltro ? null : revisarNumeros(supabase).catch((e) => console.error("[whatsapp-qr]", errorMessage(e))),
      ]);
      return new Response(JSON.stringify({ success: true, ...resumen }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!caller) {
      return new Response(JSON.stringify({ error: "No autorizado" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const isPrivileged = caller.service || caller.superAdmin;
    const canManage = isPrivileged || caller.roles.includes("admin") || caller.roles.includes("supervisor");
    const empresa_id: string | null = isPrivileged ? (body.empresa_id || caller.empresaId) : caller.empresaId;

    if (!empresa_id) {
      return new Response(JSON.stringify({ error: "Sin empresa asociada" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if ((action === "send-reminder" || body.override_api_token) && !canManage) {
      return new Response(JSON.stringify({ error: "Solo administradores o supervisores pueden realizar esta acción" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Get WhatsApp config for the empresa
    const { data: config } = await supabase
      .from("whatsapp_config")
      .select("*")
      .eq("empresa_id", empresa_id)
      .single();

    const isTest = body.test === true;

    if (!config) {
      return new Response(JSON.stringify({ error: "WhatsApp no configurado para esta empresa" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Get empresa lada_pais for phone normalization
    const { data: empresaData } = await supabase
      .from("empresas")
      .select("lada_pais, nombre, moneda_simbolo")
      .eq("id", empresa_id)
      .single();
    const ladaPais = empresaData?.lada_pais || "52";

    if (!config.activo && !isTest) {
      return new Response(JSON.stringify({ error: "WhatsApp está inactivo para esta empresa. Actívalo en configuración." }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── send-text ────────────────────────────────
    if (action === "send-text") {
      const { message, tipo, referencia_id } = body;
      const phone = normalizePhone(body.phone || "", ladaPais);
      const tokenToUse = body.override_api_token || config.api_token;

      const result = await enviar(supabase, { ...config, api_token: tokenToUse }, await numeroPara(supabase, empresa_id, phone, referencia_id), {
        action: "send-text",
        phone,
        message,
      });

      // Log the message
      await supabase.from("whatsapp_log").insert({
        empresa_id,
        telefono: phone,
        tipo: tipo || "manual",
        mensaje: message,
        status: result.success ? "enviado" : "error",
        error_detalle: result.error || null,
        referencia_id: referencia_id || null,
        ...conMensajeId(result),
      });

      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── send-image ────────────────────────────────
    if (action === "send-image") {
      const { url, caption, tipo, referencia_id } = body;
      const phone = normalizePhone(body.phone || "", ladaPais);

      const result = await enviar(supabase, config, await numeroPara(supabase, empresa_id, phone, referencia_id), {
        action: "send-image",
        phone,
        url,
        caption: caption || "",
      });

      await supabase.from("whatsapp_log").insert({
        empresa_id,
        telefono: phone,
        tipo: tipo || "recibo",
        mensaje: caption || "",
        imagen_url: url,
        status: result.success ? "enviado" : "error",
        error_detalle: result.error || null,
        referencia_id: referencia_id || null,
        ...conMensajeId(result),
      });

      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── send-file ────────────────────────────────
    if (action === "send-file") {
      const { url, fileName, tipo, referencia_id } = body;
      const phone = normalizePhone(body.phone || "", ladaPais);

      const result = await enviar(supabase, config, await numeroPara(supabase, empresa_id, phone, referencia_id), {
        action: "send-file",
        phone,
        url,
        fileName: fileName || "documento.pdf",
      });

      await supabase.from("whatsapp_log").insert({
        empresa_id,
        telefono: phone,
        tipo: tipo || "documento",
        mensaje: fileName || "",
        status: result.success ? "enviado" : "error",
        error_detalle: result.error || null,
        referencia_id: referencia_id || null,
        ...conMensajeId(result),
      });

      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── send-receipt is now handled client-side (html-to-image → storage → send-image) ──

    // ── send-reminder (batch reminders) ────────────────────
    if (action === "send-reminder") {
      const { reminder_type } = body; // 'dia_antes' or 'vencido'

      // Recalculate mora before querying so saldo_total includes current late fees
      await supabase.rpc("recalcular_mora_empresa", { p_empresa_id: empresa_id });

      // Get template
      const templateTipo = reminder_type === "dia_antes" ? "aviso_dia_antes" : "aviso_vencido";
      const { data: template } = await supabase
        .from("whatsapp_templates")
        .select("mensaje")
        .eq("empresa_id", empresa_id)
        .eq("tipo", templateTipo)
        .single();

      if (!template) {
        return new Response(JSON.stringify({ success: false, error: `No hay plantilla configurada para "${templateTipo}". Configúrala en la pestaña Plantillas.` }), {
          status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Get cuotas to notify
      const fechaMx = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
      const todayStr = fechaMx(new Date());
      const buildQuery = () => {
        let query = supabase
          .from("amortizacion")
          .select(`
            id, num_cuota, fecha_vencimiento, saldo_total, saldo_mora, saldo_capital, saldo_interes, capital_interes,
            prestamo_id, empresa_id,
            prestamos!inner(id, cliente_id, num_cuotas, monto_solicitado,
          clientes!inner(nombre_completo, telefono),
              id_prestamo
            )
          `)
          .eq("empresa_id", empresa_id)
          .in("status", ["Pendiente", "Parcial", "Vencida"]);

        if (reminder_type === "dia_antes") {
          query = query.eq("fecha_vencimiento", fechaMx(new Date(Date.now() + 86_400_000)));
        } else {
          query = query.lt("fecha_vencimiento", todayStr);
        }
        return query.order("id", { ascending: true });
      };

      const PAGE = 1000;
      const cuotas: CuotaRecordatorio[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data: page, error: pageErr } = await buildQuery().range(from, from + PAGE - 1);
        if (pageErr) throw pageErr;
        // prestamos!inner / clientes!inner are many-to-one embeds: PostgREST returns objects, but the
        // untyped client's select parser infers arrays, hence the cast.
        cuotas.push(...((page || []) as unknown as CuotaRecordatorio[]));
        if (!page || page.length < PAGE) break;
      }

      // Phones already reminded today with this template (re-runs must not re-send)
      const yaAvisados = new Set<string>();
      for (let from = 0; ; from += PAGE) {
        const { data: logs, error: logErr } = await supabase
          .from("whatsapp_log")
          .select("telefono")
          .eq("empresa_id", empresa_id)
          .eq("tipo", templateTipo)
          .eq("status", "enviado")
          .gte("created_at", `${todayStr}T00:00:00-06:00`)
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (logErr) throw logErr;
        for (const l of (logs || [])) yaAvisados.add(l.telefono);
        if (!logs || logs.length < PAGE) break;
      }

      let errors = 0, skipped = 0;
      const filas: { telefono: string; mensaje: string; referencia_id: string | null; datos: Record<string, unknown> }[] = [];
      const detalles: { cliente: string; telefono: string; cuotas_detalle: string; monto_total: string; num_cuotas: number; status: string; error?: string }[] = [];
      const enCola = new Map<string, (typeof detalles)[number]>();

      // Group cuotas by client (using cliente_id from prestamo)
      const clienteMap = new Map<string, { cliente: ClienteRecordatorio | null | undefined; cuotasList: CuotaConPrestamo[] }>();
      for (const cuota of (cuotas || [])) {
        const prestamo = cuota.prestamos;
        const cliente = prestamo?.clientes;
        const clienteKey = prestamo?.cliente_id || cuota.prestamo_id;
        if (!clienteMap.has(clienteKey)) {
          clienteMap.set(clienteKey, { cliente, cuotasList: [] });
        }
        clienteMap.get(clienteKey)!.cuotasList.push({ ...cuota, prestamo });
      }

      for (const [, { cliente, cuotasList }] of clienteMap) {
        if (!cliente?.telefono) {
          const cuotasResumen = cuotasList.map(c => `#${c.num_cuota}`).join(", ");
          const montoTotal = cuotasList.reduce((sum: number, c) => sum + (c.saldo_total || 0), 0);
          detalles.push({ cliente: cliente?.nombre_completo || "Sin nombre", telefono: "Sin teléfono", cuotas_detalle: cuotasResumen, monto_total: montoTotal.toFixed(2), num_cuotas: cuotasList.length, status: "omitido", error: "Sin teléfono registrado" });
          continue;
        }

        // Build cuotas detail lines for the message
        const montoTotal = cuotasList.reduce((sum: number, c) => sum + (c.saldo_total || 0), 0);
        const moraTotal = cuotasList.reduce((sum: number, c) => sum + (c.saldo_mora || 0), 0);
        const saldoSinMora = montoTotal - moraTotal;
        const cuotasNums = cuotasList.map(c => `#${c.num_cuota}`).join(", ");
        const cuotasDetalle = cuotasList.map(c => {
          const fecha = c.fecha_vencimiento ? c.fecha_vencimiento.split("-").reverse().join("/") : "";
          return `• Cuota #${c.num_cuota} — ${fecha} — $${(c.saldo_total || 0).toFixed(2)}`;
        }).join("\n");

        const firstPrestamo = cuotasList[0]?.prestamo;
        const vars = {
          cliente: cliente.nombre_completo,
          telefono: cliente.telefono,
          cuota: cuotasNums,
          num_cuotas_vencidas: String(cuotasList.length),
          total_cuotas: String(firstPrestamo?.num_cuotas || ""),
          monto_cuota: montoTotal.toFixed(2),
          monto_total: montoTotal.toFixed(2),
          saldo_atrasado: saldoSinMora.toFixed(2),
          mora_total: moraTotal.toFixed(2),
          fecha_vencimiento: cuotasList[0]?.fecha_vencimiento ? cuotasList[0].fecha_vencimiento.split("-").reverse().join("/") : "",
          monto_prestamo: firstPrestamo?.monto_solicitado?.toFixed(2) || "0.00",
          detalle_cuotas: cuotasDetalle,
        };

        const message = replaceVariables(template.mensaje, vars);
        const normalizedPhone = normalizePhone(cliente.telefono, ladaPais);

        if (yaAvisados.has(normalizedPhone)) {
          skipped++;
          detalles.push({ cliente: cliente.nombre_completo, telefono: normalizedPhone, cuotas_detalle: cuotasNums, monto_total: montoTotal.toFixed(2), num_cuotas: cuotasList.length, status: "omitido", error: "Ya se envió este aviso hoy" });
          continue;
        }

        const monto = `${empresaData?.moneda_simbolo || "$"}${montoTotal.toFixed(2)}`;
        const empresaNombre = empresaData?.nombre || "tu financiera";
        const detalle = { cliente: cliente.nombre_completo, telefono: normalizedPhone, cuotas_detalle: cuotasNums, monto_total: montoTotal.toFixed(2), num_cuotas: cuotasList.length, status: "omitido", error: "Ya está en la cola o ya se envió hoy" };
        detalles.push(detalle);
        // Dos clientes con el mismo teléfono reciben un solo aviso al día, como hasta ahora.
        if (enCola.has(normalizedPhone)) continue;
        enCola.set(normalizedPhone, detalle);
        filas.push({
          telefono: normalizedPhone,
          mensaje: message,
          referencia_id: cuotasList[0]?.prestamo_id || null,
          datos: {
            cuotas: cuotasList.map((c) => c.id),
            ...(reminder_type === "dia_antes"
              ? { plantilla: "finamec_cuota_por_vencer", variables: [cliente.nombre_completo, empresaNombre, cuotasNums, monto, vars.fecha_vencimiento] }
              : { plantilla: "finamec_cuota_vencida", variables: [cliente.nombre_completo, empresaNombre, monto, cuotasNums] }),
          },
        });
      }

      // La cola los envía con ritmo, reintenta y se pausa si WhatsApp está desconectado.
      const encolados = new Set<string>();
      for (let i = 0; i < filas.length; i += 500) {
        const { data: tels, error: colaErr } = await supabase.rpc("whatsapp_cola_avisos", {
          p_empresa: empresa_id, p_tipo: templateTipo, p_dia: todayStr, p_filas: filas.slice(i, i + 500),
        });
        if (colaErr) throw colaErr;
        for (const t of (tels || []) as string[]) encolados.add(t);
      }
      for (const [tel, d] of enCola) {
        if (encolados.has(tel)) { d.status = "en_cola"; delete (d as { error?: string }).error; }
        else if (tel.length < 6 || tel.length > 32) { d.status = "error"; d.error = "Teléfono no válido"; errors++; }
        else skipped++;
      }

      return new Response(JSON.stringify({ success: true, encolados: encolados.size, errors, skipped, total: clienteMap.size, detalles }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: errorMessage(error) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));

// ── Cola (whatsapp_cola) ───────────────────────────
const QUEUE_BATCH = 50;
// Límite de Edge Functions ~150 s; un envío puede tardar ~65 s (3 intentos × 20 s + backoff).
const QUEUE_BUDGET_MS = 60_000;
// Supabase corta a ~30 llamadas por minuto entre Edge Functions, y el WhatsApp por QR lo es.
const LLAMADAS_POR_VUELTA = 24;
const RECIBOS_POR_VUELTA = 5;
// Separación entre mensajes de un mismo número por QR: en ráfaga se cae y WhatsApp lo bloquea.
const ritmo = () => new Promise((r) => setTimeout(r, 800 + Math.random() * 900));

async function processQueue(supabase: SupabaseClient, supabaseUrl: string, empresaId: string | null) {
  const started = Date.now();
  const { data: rows, error } = await supabase.rpc("whatsapp_cola_claim", { p_limit: QUEUE_BATCH, p_empresa: empresaId });
  if (error) throw error;

  const configs = new Map<string, { config: WhatsappConfigRow | null; lada: string }>();
  const getConfig = async (empresa: string) => {
    if (!configs.has(empresa)) {
      const [{ data: config }, { data: emp }] = await Promise.all([
        supabase.from("whatsapp_config").select("*").eq("empresa_id", empresa).maybeSingle(),
        supabase.from("empresas").select("lada_pais").eq("id", empresa).maybeSingle(),
      ]);
      configs.set(empresa, { config, lada: emp?.lada_pais || "52" });
    }
    return configs.get(empresa)!;
  };

  let sent = 0, retry = 0, failed = 0;
  const pendientes: string[] = [];
  // Por QR se pausa solo ese número; con la conexión anterior, toda la empresa.
  const pausadas = new Map<string, { empresa: string; qr: string | null; error: string; ids: string[] }>();
  const usados = new Set<string>();
  let llamadas = 0, dibujados = 0, sinCupo = false;

  for (const row of (rows || []) as ColaRow[]) {
    if (Date.now() - started > QUEUE_BUDGET_MS) {
      pendientes.push(row.id);
      continue;
    }
    try {
      const { config, lada } = await getConfig(row.empresa_id);
      const phone = normalizePhone(row.telefono || "", lada);
      const numero = await numeroPara(supabase, row.empresa_id, phone, row.referencia_id);
      const qr = numero && esQr(numero.conexion_id) ? numero.conexion_id : null;
      const pausada = pausadas.get(qr ?? row.empresa_id);
      if (pausada && (qr || !numero)) {
        pausada.ids.push(row.id);
        continue;
      }
      if (!numero && (sinCupo || llamadas >= LLAMADAS_POR_VUELTA)) {
        pendientes.push(row.id);
        continue;
      }
      if (!config || !config.activo) {
        const msg = !config ? "WhatsApp no configurado para esta empresa" : "WhatsApp está inactivo para esta empresa";
        await finishRow(supabase, supabaseUrl, row, { success: false, error: msg }, "", true);
        failed++;
        continue;
      }

      // Por el oficial y sin ventana sale por plantilla, que es solo texto: no se genera la imagen.
      const conImagen = row.datos?.recibo && (!numero || numero.ventana);
      // Dibujar gasta CPU y la función tiene un tope por vuelta.
      if (conImagen && dibujados >= RECIBOS_POR_VUELTA) {
        pendientes.push(row.id);
        continue;
      }
      if (row.datos?.recibo) row.mensaje = reciboTexto(row.mensaje, row.datos.recibo, SITIO);
      if (conImagen) dibujados++;
      const recibo = conImagen ? await subirRecibo(supabase, row, row.datos!.recibo!) : null;
      const payload: WaPayload = recibo
        ? { action: "send-image", phone, url: recibo, caption: row.mensaje || "" }
        : row.media_tipo === "image"
        ? { action: "send-image", phone, url: row.media_url, caption: row.mensaje || "" }
        : row.media_tipo === "file"
          ? { action: "send-file", phone, url: row.media_url, fileName: row.media_nombre || "documento.pdf" }
          : { action: "send-text", phone, message: row.mensaje || "" };

      if ((!numero && llamadas > 0) || (qr && usados.has(qr))) await ritmo();
      if (qr) usados.add(qr);
      const result: ResultadoWa & { fallo?: Fallo | null; attempts?: number } = await enviar(supabase, config, numero, payload, {
        plantilla: row.datos?.plantilla, variables: row.datos?.variables, clave: `finamec-cola-${row.id}`, desde: row.ultimo_error ? row.created_at : undefined,
      });
      llamadas += result.attempts ?? 0;
      if (result.fallo === "desconectado" || result.fallo === "token") {
        pausadas.set(qr ?? row.empresa_id, { empresa: row.empresa_id, qr, error: result.error || "WhatsApp está desconectado.", ids: [row.id] });
        continue;
      }
      if (result.fallo === "limite") {
        sinCupo = true;
        pendientes.push(row.id);
        continue;
      }
      const estado = await finishRow(supabase, supabaseUrl, row, result, phone, result.permanente === true, !!numero);
      if (estado === "enviado") sent++;
      else if (estado === "error") failed++;
      else retry++;
    } catch (e) {
      console.error("[whatsapp-queue] row error:", row.id, errorMessage(e) || e);
      try {
        await finishRow(supabase, supabaseUrl, row, { success: false, error: errorMessage(e) || "Error inesperado" }, "", false);
      } catch { /* el lease de 10 min lo devolverá a la cola */ }
      retry++;
    }
  }

  let enEspera = 0;
  for (const p of pausadas.values()) {
    const { data, error: pausaErr } = await supabase.rpc("whatsapp_cola_pausar", {
      p_empresa: p.empresa, p_ids: p.ids, p_error: p.error, ...(p.qr ? { p_solo_ids: true, p_minutos: 2 } : {}),
    });
    if (pausaErr) console.error("[whatsapp-queue] pausar:", p.empresa, pausaErr.message);
    enEspera += data ?? 0;
    if (p.qr) revisarTrasFallo(supabase, p.qr);
  }
  if (pendientes.length) {
    await supabase.rpc("whatsapp_cola_liberar", { p_ids: pendientes });
  }

  return { claimed: (rows || []).length, sent, retry, failed, released: pendientes.length, enEspera };
}

async function finishRow(
  supabase: SupabaseClient,
  supabaseUrl: string,
  row: ColaRow,
  result: ResultadoWa,
  phone: string,
  permanente: boolean,
  conservarArchivo = false,
): Promise<string | null> {
  const { data: estado, error } = await supabase.rpc("whatsapp_cola_resultado", {
    p_id: row.id,
    p_ok: result.success,
    p_error: result.error || null,
    p_permanente: permanente,
  });
  if (error) throw error;

  if (estado === "enviado" && row.datos?.cuotas?.length) {
    const { error: avisoErr } = await supabase.from("amortizacion").update({ avisado: true })
      .eq("empresa_id", row.empresa_id).in("id", row.datos.cuotas);
    if (avisoErr) console.error("[whatsapp-queue] avisado:", avisoErr.message);
  }
  if (estado === "enviado" || estado === "error") {
    const { error: logErr } = await supabase.from("whatsapp_log").insert({
      empresa_id: row.empresa_id,
      telefono: phone || row.telefono,
      tipo: row.tipo || "manual",
      mensaje: row.media_tipo === "file" ? (row.media_nombre || "") : (row.mensaje || ""),
      imagen_url: row.media_tipo === "image" ? row.media_url : null,
      status: estado,
      error_detalle: estado === "error" ? (result.error || null) : null,
      referencia_id: row.referencia_id || null,
      cola_id: row.id,
      ...conMensajeId(result),
    });
    if (logErr) console.error("[whatsapp-queue] log error:", logErr.message);
    // Si falló, el archivo se queda para poder reenviarlo. Meta y el servidor del QR lo descargan después
    // de aceptar el mensaje. En los dos casos lo borra limpieza-storage a los 2 días.
    if (estado === "enviado" && !conservarArchivo) await cleanupStorage(supabase, tempPaths(supabaseUrl, row));
  }
  return estado ?? null;
}

// Solo archivos temporales de la propia empresa en empresa-assets/temp-receipts/<empresa_id>/
function tempPaths(supabaseUrl: string, row: ColaRow): string[] {
  const prefix = `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/empresa-assets/`;
  if (row.datos?.recibo) return [`temp-receipts/${row.empresa_id}/${row.id}.png`];
  const url: string = row.media_url || "";
  if (!url.startsWith(prefix)) return [];
  const path = decodeURIComponent(url.slice(prefix.length).split("?")[0]);
  if (!path.startsWith(`temp-receipts/${row.empresa_id}/`) || path.includes("..")) return [];
  return [path];
}

// ── Proveedor de la empresa ────────────────────────
async function numeroPara(supabase: SupabaseClient, empresaId: string, telefono: string, referencia?: string | null): Promise<Numero | null> {
  const { data, error } = await supabase.rpc("wa_numero_para", { p_empresa: empresaId, p_telefono: telefono, p_referencia: referencia || null });
  if (error) throw error;
  return data as Numero | null;
}

async function enviar(
  supabase: SupabaseClient,
  config: WhatsappConfigRow,
  numero: Numero | null,
  payload: WaPayload,
  extra: { plantilla?: string; variables?: unknown[]; clave?: string; desde?: string } = {},
): Promise<ResultadoWa & { fallo?: Fallo | null }> {
  if (!numero) {
    if (!config.api_token) return { success: false, error: "WhatsApp está desconectado. Conecta tu número en Configuración → WhatsApp.", fallo: "desconectado" };
    const { caption, ...resto } = payload; // el proveedor actual solo acepta pie en imágenes
    return sendWhatsApp(config.api_url, config.api_token, payload.action === "send-image" ? payload : resto);
  }
  const telefono = String(payload.phone);
  const texto = String(payload.message ?? payload.caption ?? "");
  const r = await enviarWa(supabase, numero.conexion_id, {
    telefono,
    texto,
    mediaUrl: payload.url as string | undefined,
    mediaTipo: payload.action === "send-image" ? "image" : payload.action === "send-file" ? "file" : null,
    mediaNombre: payload.fileName as string | undefined,
    plantilla: extra.plantilla,
    variables: extra.variables,
  }, numero.ventana, numero.plantillas ?? {}, extra.clave ?? `finamec-directo-${crypto.randomUUID()}`, extra.desde);
  if (r.mensajeId) {
    // Que se vea en la bandeja; si no se pudo anotar, el mensaje ya salió.
    const { error } = await supabase.rpc("wa_guardar_mensaje", { p: {
      numero_id: numero.id, telefono, direccion: "saliente", origen: "sistema", externo_id: r.mensajeId, texto: texto || payload.fileName,
      tipo: payload.action === "send-image" ? "imagen" : payload.action === "send-file" ? "documento" : "texto",
      archivo: payload.url && numero.ventana ? { url: payload.url, nombre: payload.fileName } : null,
    } });
    if (error) console.error("[whatsapp] bandeja:", error.message);
  }
  return r;
}

const conMensajeId = (r: ResultadoWa) => (r.mensajeId ? { mensaje_id: r.mensajeId } : {});

// Recibo como imagen. Si no se puede generar o subir, el pago se avisa con el texto.
// La ruta depende de la fila: un reintento manda exactamente el mismo archivo.
async function subirRecibo(supabase: SupabaseClient, row: ColaRow, recibo: ReciboDatos) {
  try {
    const [{ data: cfg }, { data: emp }] = await Promise.all([
      supabase.from("empresa_config").select("ticket_mostrar_logo, ticket_encabezado, ticket_pie, ticket_campos").eq("empresa_id", row.empresa_id).maybeSingle(),
      supabase.from("empresas").select("logo_url").eq("id", row.empresa_id).maybeSingle(),
    ]);
    const logo = cfg?.ticket_mostrar_logo === false ? null : await cargarLogo(emp?.logo_url);
    const path = `temp-receipts/${row.empresa_id}/${row.id}.png`;
    const bucket = supabase.storage.from("empresa-assets");
    const { error } = await bucket.upload(path, await reciboPng(recibo, (cfg ?? {}) as TicketConfig, logo, SITIO), { contentType: "image/png", upsert: true });
    if (error) throw error;
    return bucket.getPublicUrl(path).data.publicUrl;
  } catch (e) {
    console.error("[whatsapp-queue] recibo:", row.id, errorMessage(e) || e);
    return null;
  }
}

// ── Helpers ────────────────────────────────────────
async function sendWhatsApp(apiUrl: string, apiToken: string, payload: WaPayload): Promise<ResultadoWa & { data: unknown; fallo: Fallo | null; attempts: number }> {
  // Solo se reintenta aquí lo pasajero. Desconectado, sin cupo o token malo: insistir lo empeora.
  const ESPERAS_MS = [0, 1500, 4000];
  let error: string | null = null, data: unknown = null, fallo: Fallo = "transitorio", attempts = 0;

  for (const espera of ESPERAS_MS) {
    if (espera) await new Promise((r) => setTimeout(r, espera));
    attempts++;
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "x-api-token": apiToken, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      data = await res.json().catch(() => ({}));
      const f = clasificar(res.status, data);
      if (!f) return { success: true, data, error: null, fallo: null, attempts };
      fallo = f;
      error = MENSAJE_FALLO[f] ?? (JSON.stringify(data).includes('"exists":false') ? SIN_WHATSAPP : JSON.stringify(data));
    } catch (e) {
      error = errorMessage(e) || "Error de red";
      fallo = clasificarRed(error);
    }
    if (fallo !== "transitorio") break;
  }
  return { success: false, data, error, fallo, attempts, permanente: fallo === "permanente" };
}

function replaceVariables(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    return vars[key] !== undefined ? String(vars[key]) : `{${key}}`;
  });
}

/**
 * Normalizes a phone number by stripping non-digits and prepending the country code if missing.
 * Handles Mexican numbers with 521 prefix (converts to 52).
 */
function normalizePhone(raw: string, ladaPais: string): string {
  // Strip everything except digits
  let digits = raw.replace(/\D/g, "");
  
  // If it already starts with the lada, return as-is
  if (digits.startsWith(ladaPais)) {
    // Special case: Mexico 521 → 52 (remove extra 1 after 52 for 13-digit numbers)
    if (ladaPais === "52" && digits.startsWith("521") && digits.length === 13) {
      digits = "52" + digits.slice(3);
    }
    return digits;
  }
  
  // If it starts with a + but different code, return digits as-is
  if (raw.trim().startsWith("+")) {
    return digits;
  }
  
  // Prepend lada
  return ladaPais + digits;
}

interface ReciboPago {
  folio?: string | null;
  metodo_pago?: string | null;
  aplicado_mora: number;
  aplicado_interes: number;
  aplicado_capital: number;
  descuento: number;
  monto_recibido: number;
  cuota_num?: number | string | null;
  saldo_restante: number;
  proxima_cuota?: string | null;
  monto_proxima?: number | null;
}

interface ReciboEmpresa {
  nombre?: string | null;
  telefono?: string | null;
  direccion?: string | null;
}

function buildReceiptHtml(
  pago: ReciboPago,
  empresa: ReciboEmpresa | null | undefined,
  cliente: { nombre?: string | null } | null | undefined,
  prestamo: { folio?: string | null; num_cuotas?: number | null } | null | undefined,
): string {
  const fecha = new Date().toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
  const $$ = (n: number | null | undefined) => `$${(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Courier New', monospace; background: #fff; width: 380px; padding: 20px; }
  .header { text-align: center; border-bottom: 2px dashed #333; padding-bottom: 12px; margin-bottom: 12px; }
  .header h1 { font-size: 18px; font-weight: bold; text-transform: uppercase; letter-spacing: 2px; }
  .header p { font-size: 11px; color: #555; margin-top: 4px; }
  .section { margin: 10px 0; }
  .section-title { font-size: 10px; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; color: #888; margin-bottom: 6px; }
  .row { display: flex; justify-content: space-between; font-size: 12px; padding: 2px 0; }
  .row .label { color: #555; }
  .row .value { font-weight: bold; text-align: right; }
  .divider { border-top: 1px dashed #ccc; margin: 10px 0; }
  .total-row { display: flex; justify-content: space-between; font-size: 16px; font-weight: bold; padding: 8px 0; border-top: 2px solid #333; border-bottom: 2px solid #333; margin: 10px 0; }
  .footer { text-align: center; font-size: 10px; color: #888; margin-top: 12px; padding-top: 12px; border-top: 2px dashed #333; }
  .badge { display: inline-block; background: #22c55e; color: #fff; padding: 2px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; text-transform: uppercase; }
</style></head>
<body>
  <div class="header">
    <h1>${empresa?.nombre || "Empresa"}</h1>
    ${empresa?.telefono ? `<p>Tel: ${empresa.telefono}</p>` : ""}
    ${empresa?.direccion ? `<p>${empresa.direccion}</p>` : ""}
    <p style="margin-top:8px"><span class="badge">✓ PAGO RECIBIDO</span></p>
  </div>

  <div class="section">
    <div class="section-title">Datos del Recibo</div>
    <div class="row"><span class="label">Folio:</span><span class="value">${pago?.folio || "---"}</span></div>
    <div class="row"><span class="label">Fecha:</span><span class="value">${fecha}</span></div>
    <div class="row"><span class="label">Método:</span><span class="value">${pago?.metodo_pago || "Efectivo"}</span></div>
  </div>

  <div class="divider"></div>

  <div class="section">
    <div class="section-title">Cliente</div>
    <div class="row"><span class="label">Nombre:</span><span class="value">${cliente?.nombre || "---"}</span></div>
    <div class="row"><span class="label">Préstamo:</span><span class="value">${prestamo?.folio || "---"}</span></div>
  </div>

  <div class="divider"></div>

  <div class="section">
    <div class="section-title">Desglose del Pago</div>
    <div class="row"><span class="label">A Mora:</span><span class="value">${$$(pago?.aplicado_mora)}</span></div>
    <div class="row"><span class="label">A Interés:</span><span class="value">${$$(pago?.aplicado_interes)}</span></div>
    <div class="row"><span class="label">A Capital:</span><span class="value">${$$(pago?.aplicado_capital)}</span></div>
    ${pago?.descuento > 0 ? `<div class="row"><span class="label">Descuento:</span><span class="value">-${$$(pago.descuento)}</span></div>` : ""}
  </div>

  <div class="total-row">
    <span>TOTAL PAGADO</span>
    <span>${$$(pago?.monto_recibido)}</span>
  </div>

  <div class="section">
    <div class="section-title">Saldo</div>
    <div class="row"><span class="label">Cuota:</span><span class="value">${pago?.cuota_num || "---"} de ${prestamo?.num_cuotas || "---"}</span></div>
    <div class="row"><span class="label">Saldo Restante:</span><span class="value">${$$(pago?.saldo_restante)}</span></div>
    ${pago?.proxima_cuota ? `<div class="row"><span class="label">Próx. Vencimiento:</span><span class="value">${pago.proxima_cuota}</span></div>` : ""}
    ${pago?.monto_proxima ? `<div class="row"><span class="label">Próx. Monto:</span><span class="value">${$$(pago.monto_proxima)}</span></div>` : ""}
  </div>

  <div class="footer">
    <p>Gracias por su pago</p>
    <p>${empresa?.nombre || ""} © ${new Date().getFullYear()}</p>
  </div>
</body></html>`;
}

async function generateReceiptImage(
  supabase: SupabaseClient,
  html: string,
  empresaId: string
): Promise<{ imageUrl: string | null; cleanupPaths: string[] }> {
  const cleanupPaths: string[] = [];
  try {
    const uid = crypto.randomUUID();

    // 1. Upload HTML to storage so thum.io can access it
    const htmlPath = `temp-receipts/${empresaId}/${uid}.html`;
    const { error: htmlErr } = await supabase.storage
      .from("empresa-assets")
      .upload(htmlPath, new TextEncoder().encode(html), { contentType: "text/html" });
    if (htmlErr) throw htmlErr;
    cleanupPaths.push(htmlPath);

    const { data: htmlUrlData } = supabase.storage
      .from("empresa-assets")
      .getPublicUrl(htmlPath);

    // 2. Screenshot the HTML page as PNG using thum.io (15s timeout)
    const screenshotUrl = `https://image.thum.io/get/width/400/crop/900/png/${htmlUrlData.publicUrl}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    const imgRes = await fetch(screenshotUrl, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!imgRes.ok) throw new Error(`Screenshot service: ${imgRes.status}`);

    const imgBytes = new Uint8Array(await imgRes.arrayBuffer());
    if (imgBytes.length < 500) throw new Error("Image too small");

    // 3. Upload the PNG image to storage
    const imgPath = `temp-receipts/${empresaId}/${uid}.png`;
    const { error: imgErr } = await supabase.storage
      .from("empresa-assets")
      .upload(imgPath, imgBytes, { contentType: "image/png" });
    if (imgErr) throw imgErr;
    cleanupPaths.push(imgPath);

    const { data: imgUrlData } = supabase.storage
      .from("empresa-assets")
      .getPublicUrl(imgPath);

    return { imageUrl: imgUrlData.publicUrl, cleanupPaths };
  } catch (e) {
    console.error("generateReceiptImage error:", e);
    return { imageUrl: null, cleanupPaths };
  }
}

async function cleanupStorage(supabase: SupabaseClient, paths: string[]) {
  if (paths.length === 0) return;
  try {
    await supabase.storage.from("empresa-assets").remove(paths);
  } catch (e) {
    console.error("Storage cleanup error:", e);
  }
}
