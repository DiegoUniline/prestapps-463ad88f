// Manda los avisos de FINAMEC a las empresas y al dueño de la plataforma, por correo y por WhatsApp. Lo despierta la base solo cuando hay pendientes; no recibe ni devuelve datos.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { boton, enviarCorreo, escapar, hayCorreo, plantilla } from "../_shared/correo.ts";
import { type Aviso, AVISOS, correoAviso, esDueno, limpio, llenar, llenarPropia, variablesPropia } from "../_shared/avisos.ts";
import { enviarSistema, leerSistema, numeroSistema } from "../_shared/wa-sistema.ts";
import { bienvenida } from "./bienvenida.ts";

const ESTADOS: Record<string, string> = { trial: "Prueba gratis", activa: "Activa", pendiente_pago: "Pendiente de pago" };

/** "+52 4421234567" → "+52 442 123 4567"; CDMX, Guadalajara y Monterrey: "+52 55 1234 5678" */
const telefono = (t: string) => t.replace(/\b(55|56|33|81)(\d{4})(\d{4})$/, "$1 $2 $3").replace(/\b(\d{3})(\d{3})(\d{4})$/, "$1 $2 $3");

function cuerpo(a: Aviso) {
  const tel = (a.telefono ?? "").replace(/\D/g, ""), nombre = (a.responsable ?? "").trim().split(/\s+/)[0];
  const saludo = `Hola${nombre ? ` ${nombre}` : ""}, gracias por registrar a ${a.empresa} en FINAMEC. ¿Te ayudo a dar de alta tu primer préstamo?`;
  const acciones = [
    tel.length >= 11 && boton("WhatsApp", `https://wa.me/${tel}?text=${encodeURIComponent(saludo)}`, "#15803D"),
    tel.length >= 11 && boton("Llamar", `tel:+${tel}`, "#161619"),
    a.correo && boton("Correo", `mailto:${encodeURIComponent(a.correo).replace("%40", "@")}`, "#F4F4F6", "#161619"),
  ].filter(Boolean);
  const filas: [string, string | null][] = [
    ["Responsable", a.responsable], ["Teléfono", a.telefono && telefono(a.telefono)], ["Correo", a.correo], ["Plan", a.plan ?? "Sin elegir"],
    ["Cómo llegó", a.sola ? "Se registró en la página" : "La creaste desde el panel"], ["Registro", a.fecha],
  ];
  const dato = (titulo: string, valor: string) => `<td width="50%" valign="top" bgcolor="#F4F4F6" style="background:#F4F4F6;border-radius:14px;padding:14px 16px"><div style="font-size:12px;line-height:16px;color:#5F5F68">${titulo}</div><div style="padding-top:3px;font-size:18px;line-height:24px;font-weight:800;color:#161619">${valor}</div></td>`;
  const hueco = `<td width="10" style="width:10px;font-size:0"><div style="width:10px">&nbsp;</div></td>`;
  return plantilla({
    previo: escapar(`${a.responsable || "Alguien"} acaba de dar de alta ${a.empresa}. Escríbele ahora.`),
    etiqueta: "Empresa nueva", titulo: escapar(a.empresa), bajada: `Ya son <b>${a.total}</b> empresas en FINAMEC.`,
    contenido: `${acciones.length ? `<div style="font-size:18px;line-height:25px;font-weight:800;padding-bottom:14px">Dale la bienvenida${nombre ? ` a ${escapar(nombre)}` : ""}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${acciones.map((b) => `<td width="${Math.floor(100 / acciones.length)}%">${b}</td>`).join(hueco)}</tr></table><div style="height:22px;line-height:22px;font-size:0">&nbsp;</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${dato("Estado", escapar(a.estado ? ESTADOS[a.estado] ?? a.estado : "Sin dato"))}${hueco}${dato("Vence", escapar(a.vence || "Sin fecha"))}</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 24px">${filas.map(([k, v], i) => `<tr><td valign="top" style="padding:12px 12px 12px 0;${i ? "border-top:1px solid #E4E4E7;" : ""}font-size:14px;line-height:20px;color:#5F5F68;white-space:nowrap">${k}</td><td align="right" style="padding:12px 0;${i ? "border-top:1px solid #E4E4E7;" : ""}font-size:14px;line-height:20px;font-weight:600;color:#161619;word-break:break-word">${escapar(v || "Sin dato")}</td></tr>`).join("")}</table>
${boton("Ver en el panel", "https://finamec.com/super-admin")}`,
    pie: "Te avisamos cada vez que se da de alta una empresa.",
  });
}

interface Resultado { error: string | null; destino: string | null; definitivo?: boolean }

async function porCorreo(a: Aviso): Promise<Resultado> {
  const destino = esDueno(a.tipo) ? null : a.correo;
  if (!hayCorreo()) return { error: "Falta configurar el correo", destino };
  if (!esDueno(a.tipo) && !a.correo) return { error: "Su administrador no tiene correo", destino, definitivo: true };
  const c = a.tipo === "dueno_alta" ? { asunto: `Nueva empresa: ${a.empresa.replace(/\s+/g, " ").slice(0, 120)}`, html: cuerpo(a) }
    : a.tipo === "bienvenida" ? { asunto: "Tu cuenta de FINAMEC ya está lista", html: bienvenida(a) } : correoAviso(a);
  await enviarCorreo(`aviso-${a.id}`, c.asunto, c.html, destino ?? undefined);
  return { error: null, destino };
}

async function porWhatsapp(db: SupabaseClient, a: Aviso): Promise<Resultado> {
  const n = await numeroSistema(db), dueno = esDueno(a.tipo);
  const destino = dueno ? (await leerSistema(db)).avisos_a : a.telefono;
  if (!destino) return { error: "Su administrador no tiene teléfono", destino, definitivo: true };
  if (n?.estado !== "activo") return { error: "El WhatsApp de FINAMEC está desconectado", destino };
  let nombre: string, v: string[], mensaje: string;
  if (a.tipo === "plantilla") {
    const { data: p, error } = await db.from("wa_sistema_plantillas").select("nombre, texto").eq("id", a.datos.plantilla).eq("quitada", false).maybeSingle();
    if (error) throw error;
    if (!p) return { error: "La plantilla se quitó", destino, definitivo: true };
    nombre = p.nombre; v = variablesPropia(p.texto, a); mensaje = llenarPropia(p.texto, v);
  } else {
    const d = AVISOS[a.tipo];
    nombre = d.nombre; v = d.variables(a); mensaje = llenar(d.texto, v);
  }
  const r = await enviarSistema(db, n, destino, nombre, v, `finamec-aviso-${a.id}`, { texto: mensaje, nombre: dueno ? undefined : limpio(a.empresa) || undefined });
  if (r.success || r.permanente) {
    // Sin empresa cuando es para el dueño: la empresa no lo ve en su historial.
    const { error } = await db.from("whatsapp_log").insert({
      empresa_id: dueno ? null : a.empresa_id, telefono: destino, tipo: a.tipo, mensaje, status: r.success ? "enviado" : "error", error_detalle: r.error, mensaje_id: r.mensajeId,
    });
    if (error) console.error("[avisos] historial:", error.message);
  }
  return { error: r.error, destino, definitivo: r.permanente };
}

Deno.serve(async () => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("avisos_plataforma_tomar");
  if (error) {
    console.error("[avisos]", error.message);
    return Response.json({ error: "No se pudo revisar" }, { status: 500 });
  }
  for (const a of data as Aviso[]) {
    let r: Resultado;
    try {
      r = !AVISOS[a.tipo] && !(a.tipo === "plantilla" && a.canal === "whatsapp") ? { error: "Aviso desconocido", destino: null, definitivo: true } : a.canal === "correo" ? await porCorreo(a) : await porWhatsapp(db, a);
    } catch (e) {
      r = { error: e instanceof Error ? e.message : String(e), destino: null };
    }
    if (r.error) console.error("[avisos]", a.tipo, a.canal, a.id, r.error);
    const { error: e2 } = await db.rpc("avisos_plataforma_resultado", { p_id: a.id, p_error: r.error, p_destino: r.destino, p_definitivo: !!r.definitivo });
    if (e2) console.error("[avisos] resultado:", e2.message);
  }
  return Response.json({ ok: true });
});
