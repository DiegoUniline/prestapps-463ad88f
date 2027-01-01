// Manda el correo de cada empresa nueva. Lo despierta la base solo cuando hay pendientes; no recibe ni devuelve datos.
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { enviarCorreo, escapar, hayCorreo } from "../_shared/correo.ts";

interface Alta {
  id: string; empresa: string; telefono: string | null; responsable: string | null; correo: string | null; plan: string | null;
  estado: string | null; vence: string | null; sola: boolean; fecha: string; total: number;
}

const ESTADOS: Record<string, string> = { trial: "Prueba gratis", activa: "Activa", pendiente_pago: "Pendiente de pago" };

function cuerpo(a: Alta) {
  const filas: [string, string | null][] = [
    ["Empresa", a.empresa], ["Responsable", a.responsable], ["Correo", a.correo], ["Teléfono", a.telefono], ["Plan", a.plan ?? "Sin elegir"],
    ["Estado", a.estado && `${ESTADOS[a.estado] ?? a.estado}${a.vence ? `, vence el ${a.vence}` : ""}`],
    ["Cómo llegó", a.sola ? "Se registró en la página" : "La creaste desde el panel"], ["Fecha", a.fecha], ["Empresas en total", String(a.total)],
  ];
  return `<div style="font-family:Arial,sans-serif;color:#161619;max-width:520px"><h2 style="margin:0 0 12px">Nueva empresa en FINAMEC</h2>
<table style="border-collapse:collapse;width:100%">${filas.map(([k, v]) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #e4e4e7;color:#52525b;white-space:nowrap">${k}</td><td style="padding:8px 0;border-bottom:1px solid #e4e4e7">${escapar(v || "Sin dato")}</td></tr>`).join("")}</table>
<p style="margin:20px 0"><a href="https://finamec.com/super-admin" style="background:#D90D45;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block">Ver empresas</a></p></div>`;
}

Deno.serve(async () => {
  if (!hayCorreo()) return Response.json({ error: "Falta configurar el correo" }, { status: 503 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("avisos_alta_tomar");
  if (error) {
    console.error("[aviso-altas]", error.message);
    return Response.json({ error: "No se pudo revisar" }, { status: 500 });
  }
  for (const a of data as Alta[]) {
    const fallo = await enviarCorreo(`alta-${a.id}`, `Nueva empresa: ${a.empresa.replace(/\s+/g, " ").slice(0, 120)}`, cuerpo(a)).then(() => null, (e) => String(e?.message ?? e));
    if (fallo) console.error("[aviso-altas]", a.id, fallo);
    const { error: e2 } = await db.rpc("avisos_alta_resultado", { p_empresa: a.id, p_error: fallo });
    if (e2) console.error("[aviso-altas] resultado:", e2.message);
  }
  return Response.json({ ok: true });
});
