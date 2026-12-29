import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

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

    if (action === "templates") {
      const { data, error } = await supabase
        .from("system_notification_templates")
        .select("*");
      if (error) throw error;
      return new Response(JSON.stringify(data), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "save-template" && req.method === "POST") {
      const body = await req.json();
      const { template_key, message_template } = body;

      const { data: existing } = await supabase
        .from("system_notification_templates")
        .select("id")
        .eq("template_key", template_key)
        .maybeSingle();

      if (existing) {
        const { error } = await supabase
          .from("system_notification_templates")
          .update({ message_template, updated_at: new Date().toISOString() })
          .eq("id", existing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("system_notification_templates")
          .insert({ template_key, message_template });
        if (error) throw error;
      }

      return new Response(JSON.stringify({ success: true }), {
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

    if (action === "system-wa-config") {
      const { data, error } = await supabase
        .from("system_notification_templates")
        .select("message_template")
        .eq("template_key", "__system_wa_config")
        .maybeSingle();
      if (error) throw error;
      let config = { api_url: "", api_token: "" };
      try { config = JSON.parse(data?.message_template || "{}"); } catch {}
      // Números por QR que pueden mandar los avisos y códigos de FINAMEC.
      const { data: numeros, error: eNum } = await supabase.from("wa_numeros")
        .select("id, nombre, numero, sistema, estado, empresas(nombre)").eq("proveedor", "qr").neq("estado", "conectando").order("created_at");
      if (eNum) throw eNum;
      return new Response(JSON.stringify({ ...config, numeros }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "save-system-wa-numero" && req.method === "POST") {
      const { numero_id } = await req.json();
      const { error } = await supabase.rpc("wa_numero_sistema", { p_id: numero_id || null });
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "save-system-wa-config" && req.method === "POST") {
      const body = await req.json();
      const { api_url, api_token } = body;
      const configJson = JSON.stringify({ api_url: api_url || "", api_token: api_token || "" });

      const { data: existing } = await supabase
        .from("system_notification_templates")
        .select("id")
        .eq("template_key", "__system_wa_config")
        .maybeSingle();

      if (existing) {
        const { error } = await supabase
          .from("system_notification_templates")
          .update({ message_template: configJson, updated_at: new Date().toISOString() })
          .eq("id", existing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("system_notification_templates")
          .insert({ template_key: "__system_wa_config", message_template: configJson });
        if (error) throw error;
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
}));
