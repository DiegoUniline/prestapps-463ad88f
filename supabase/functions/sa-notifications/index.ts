import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { AVISOS, CODIGO, llenar } from "../_shared/avisos.ts";
import { hades, hadesConfigurado, HadesError } from "../_shared/hades.ts";
import { enviarSistema, leerSistema, numeroSistema, perfilSistema, sincronizarSistema } from "../_shared/wa-sistema.ts";
import { telefonoCanonico } from "../_shared/whatsapp-hades.ts";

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

const SUPER_ADMIN_EMAIL = "diego.leon@uniline.mx";

serve(withCors(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Verify super admin
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return new Response(JSON.stringify({ error: "No auth" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 401,
    });
  }

  const token = authHeader.replace("Bearer ", "");
  const { data: userData } = await supabase.auth.getUser(token);
  if (userData.user?.email !== SUPER_ADMIN_EMAIL) {
    return new Response(JSON.stringify({ error: "Not authorized" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 403,
    });
  }

  const url = new URL(req.url);
  const action = url.searchParams.get("action") || "logs";

  try {
    if (action === "logs") {
      const SYSTEM_TIPOS = [
        ...Object.keys(AVISOS),
        "factura_generada", "factura_generada_stripe", "pago_exitoso",
        "recordatorio_gracia", "suscripcion_suspendida",
        "recordatorio_vencimiento", "alerta_pago", "alerta_cobro_fallido", "test_factura",
      ];
      const { data, error } = await supabase
        .from("whatsapp_log")
        .select("*, empresas:empresa_id(nombre)")
        .in("tipo", SYSTEM_TIPOS)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "empresas") {
      const { data, error } = await supabase
        .from("empresas")
        .select("id, nombre")
        .order("nombre");
      if (error) throw error;
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "wa-configs") {
      const { data, error } = await supabase
        .from("whatsapp_config")
        .select("*, empresas:empresa_id(nombre, telefono)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const ok = (body: unknown) => new Response(JSON.stringify(body), { headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // ── WhatsApp de FINAMEC (número oficial por Hades) ──
    if (action === "wa-sistema") {
      const [cfg, n] = await Promise.all([leerSistema(supabase), numeroSistema(supabase)]);
      return ok({
        disponible: hadesConfigurado(), numero: n?.numero ?? null, estado: n?.estado ?? null, avisos_a: cfg.avisos_a, codigo: n?.plantillas[CODIGO] ?? null,
        avisos: Object.entries(AVISOS).map(([tipo, d]) => ({ tipo, titulo: d.titulo, texto: llenar(d.texto, d.ejemplo), estado: n?.plantillas[d.nombre] ?? null })),
      });
    }
    if (action.startsWith("wa-sistema-") && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (action === "wa-sistema-enlace") {
        const origen = req.headers.get("Origin") || "";
        if (!/^https?:\/\//.test(origen)) throw new Error("Solicitud inválida");
        const { data: perfil, error } = await supabase.from("profiles").select("empresa_id").eq("id", userData.user.id).single();
        if (error) throw error;
        if (!perfil.empresa_id) throw new Error("Tu usuario no tiene empresa asignada");
        const r = await hades<{ url: string }>("/enlaces", { cuerpo: { perfil_id: await perfilSistema(supabase, perfil.empresa_id), url_retorno: `${origen}/super-admin?tab=whatsapp&hades=listo` } });
        return ok({ url: r.url });
      }
      if (action === "wa-sistema-sincronizar") {
        await sincronizarSistema(supabase);
        return ok({ success: true });
      }
      if (action === "wa-sistema-avisos") {
        const tel = telefonoCanonico(String(body.telefono ?? ""));
        const avisos_a = tel.length === 10 ? `52${tel}` : tel;
        if (!/^\d{11,15}$/.test(avisos_a)) throw new Error("Escribe el teléfono a 10 dígitos");
        const { error } = await supabase.from("wa_sistema").update({ avisos_a }).eq("id", true);
        if (error) throw error;
        return ok({ success: true });
      }
      const n = await numeroSistema(supabase);
      if (!n) throw new Error("Conecta primero el WhatsApp de FINAMEC");
      if (action === "wa-sistema-prueba") {
        const d = AVISOS[String(body.tipo)];
        if (!d) throw new Error("Ese aviso no existe");
        const r = await enviarSistema(supabase, n, (await leerSistema(supabase)).avisos_a, d.nombre, d.ejemplo, `finamec-prueba-${crypto.randomUUID()}`, { texto: llenar(d.texto, d.ejemplo) });
        if (!r.success) throw new Error(r.error ?? "No se pudo enviar");
        return ok({ success: true });
      }
      if (action === "wa-sistema-desconectar") {
        try {
          await hades(`/conexiones/${encodeURIComponent(n.conexion_id)}`, { metodo: "DELETE" });
        } catch (e) {
          if (!(e instanceof HadesError && e.status === 404)) throw e;
        }
        const { error } = await supabase.from("wa_numeros").update({ estado: "desconectado" }).eq("id", n.id);
        if (error) throw error;
        return ok({ success: true });
      }
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : (error as { message?: string })?.message ?? String(error);
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
}));
