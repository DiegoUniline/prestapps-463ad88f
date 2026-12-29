// WhatsApp de FINAMEC (no el de cada empresa): códigos para entrar, avisos de pago y de registro.
import { enviarPorQr } from "./evolution.ts";
import { clasificar } from "./whatsapp-proxy.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from(t: string): any };

export type ConfigSistema = { api_url: string; api_token: string } | { conexion: string };

/** El número por QR que eligió el super admin; si no hay, el token anterior. */
export async function configSistema(db: Db): Promise<ConfigSistema | null> {
  const [{ data: n, error: e1 }, { data, error }] = await Promise.all([
    db.from("wa_numeros").select("conexion_id").eq("sistema", true).maybeSingle(),
    db.from("system_notification_templates").select("message_template").eq("template_key", "__system_wa_config").maybeSingle(),
  ]);
  if (e1 || error) throw e1 ?? error;
  if (n) return { conexion: n.conexion_id };
  try {
    const c = JSON.parse(data?.message_template || "{}") as { api_url?: string; api_token?: string };
    if (!c.api_token) return null;
    // La pantalla solo guarda el token: la dirección es la misma de las empresas.
    const api_url = c.api_url || (await db.from("whatsapp_config").select("api_url").limit(1).maybeSingle()).data?.api_url;
    return api_url ? { api_url, api_token: c.api_token } : null;
  } catch {
    return null;
  }
}

/** En México WhatsApp puede tener el número con o sin el 1. */
export function variantes(tel: string): string[] {
  const mx = /^521?(\d{10})$/.exec(tel);
  return mx ? [`52${mx[1]}`, `521${mx[1]}`] : [tel];
}

export interface ResultadoSistema { success: boolean; phoneUsed: string | null; error: string | null }

/** Manda un mensaje de FINAMEC. Reintenta lo pasajero y nunca lanza: quien llama decide qué hacer si no salió. */
export async function enviarSistema(cfg: ConfigSistema, telefono: string, mensaje: string, lada = "52"): Promise<ResultadoSistema> {
  const digitos = telefono.replace(/\D/g, "");
  const tels = variantes(digitos.length >= 8 && digitos.length <= 11 && !digitos.startsWith(lada) ? lada + digitos : digitos);
  let error = "WhatsApp no respondió";
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * i));
    if ("conexion" in cfg) {
      const r = await enviarPorQr(cfg.conexion, { telefono: tels[0], texto: mensaje });
      if (r.success) return { success: true, phoneUsed: tels[0], error: null };
      error = r.error ?? error;
      if (r.permanente || r.dudoso) break;
      continue;
    }
    for (const phone of tels) {
      try {
        const r = await fetch(cfg.api_url, {
          method: "POST",
          headers: { "x-api-token": cfg.api_token, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "send-text", phone, message: mensaje }),
          signal: AbortSignal.timeout(12_000),
        });
        const fallo = clasificar(r.status, await r.json().catch(() => ({})));
        if (!fallo) return { success: true, phoneUsed: phone, error: null };
        error = `${r.status} ${fallo}`;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
  }
  console.error("WhatsApp del sistema", error);
  return { success: false, phoneUsed: tels[0], error };
}
