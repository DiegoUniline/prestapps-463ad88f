// WhatsApp de FINAMEC (no el de cada empresa): manda los códigos para entrar.
import type { SupabaseClient } from "./http.ts";

interface Config { api_url: string; api_token: string }

export async function configSistema(db: SupabaseClient): Promise<Config | null> {
  const { data, error } = await db.from("system_notification_templates").select("message_template").eq("template_key", "__system_wa_config").maybeSingle();
  if (error) throw error;
  try {
    const c = JSON.parse(data?.message_template || "{}") as Partial<Config>;
    return c.api_url && c.api_token ? c as Config : null;
  } catch {
    return null;
  }
}

/** En México WhatsApp puede tener el número con o sin el 1. */
export function variantes(tel: string): string[] {
  const mx = /^521?(\d{10})$/.exec(tel);
  return mx ? [`52${mx[1]}`, `521${mx[1]}`] : [tel];
}

export async function enviarSistema(cfg: Config, telefono: string, mensaje: string, intentos = 3): Promise<boolean> {
  for (let i = 0; i < intentos; i++) {
    if (i) await new Promise((r) => setTimeout(r, 800 * i));
    for (const phone of variantes(telefono)) {
      try {
        const r = await fetch(cfg.api_url, {
          method: "POST",
          headers: { "x-api-token": cfg.api_token, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "send-text", phone, message: mensaje }),
          signal: AbortSignal.timeout(12_000),
        });
        await r.body?.cancel();
        if (r.ok) return true;
        console.error("WhatsApp del sistema", r.status);
      } catch (e) {
        console.error("WhatsApp del sistema", e instanceof Error ? e.message : e);
      }
    }
  }
  return false;
}
