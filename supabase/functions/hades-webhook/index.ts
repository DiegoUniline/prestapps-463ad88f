// Avisos de Hades. Se responde 200 solo si se atendió: con un 5xx Hades reintenta hasta 22 h. Todo lo
// que hace es repetible, así que un aviso duplicado no cambia nada.
import { firmaValida } from "../_shared/hades.ts";
import { sincronizar } from "../_shared/hades-empresa.ts";
import { type CobroLinea, revisar, verificarCobro } from "../_shared/cobros.ts";
import { AppError, clienteServicio, json, procesarCola, servir, type SupabaseClient } from "../_shared/http.ts";
import { telefonoCanonico } from "../_shared/whatsapp-hades.ts";

interface Evento {
  id?: string;
  tipo?: string;
  creado_en?: string;
  perfil?: { id?: string };
  conexion?: { id?: string };
  datos?: Record<string, unknown> & {
    mensaje?: { from?: string };
    contacto?: { wa_id?: string };
    estado?: { id?: string; errors?: { title?: string; message?: string }[] };
  };
}

/** La documentación no detalla el cuerpo de pago.*: se busca nuestro cobro entre todos sus textos. */
function textos(v: unknown, out: Set<string> = new Set(), nivel = 0): Set<string> {
  if (typeof v === "string") { if (v.length <= 100 && out.size < 100) out.add(v); }
  else if (v && typeof v === "object" && nivel < 6) for (const x of Object.values(v)) textos(x, out, nivel + 1);
  return out;
}

async function empresaDe(db: SupabaseClient, e: Evento): Promise<string | null> {
  const buscar = async (col: string, id?: string) => {
    if (!id) return null;
    const { data, error } = await db.from("hades_config").select("empresa_id").eq(col, id).maybeSingle();
    if (error) throw error;
    return data?.empresa_id as string | null ?? null;
  };
  return await buscar("perfil_id", e.perfil?.id) ?? await buscar("wa_conexion_id", e.conexion?.id);
}

async function pago(db: SupabaseClient, e: Evento) {
  const { data, error } = await db.from("cobros_linea").select("*").in("cobro_id", [...textos(e.datos)]);
  if (error) throw error;
  for (const c of (data ?? []) as CobroLinea[]) {
    if (e.tipo === "pago.reembolsado" || e.tipo === "pago.contracargo") {
      await revisar(db, c.id, e.tipo === "pago.reembolsado"
        ? "Se reembolsó este pago en Stripe. Si ya está registrado, anúlalo."
        : "El cliente abrió una disputa por este pago en Stripe.");
    } else {
      await verificarCobro(db, c);
      procesarCola(c.empresa_id);
    }
  }
}

async function mensajeRecibido(db: SupabaseClient, e: Evento) {
  const empresa_id = await empresaDe(db, e);
  const telefono = telefonoCanonico(e.datos?.contacto?.wa_id ?? e.datos?.mensaje?.from ?? "");
  if (!empresa_id || !telefono) return;
  const cuando = Date.parse(e.creado_en ?? "");
  const ultimo_entrante = new Date(Math.min(Number.isNaN(cuando) ? Date.now() : cuando, Date.now())).toISOString();
  // Un aviso atrasado no debe regresar la hora del último mensaje.
  const { error } = await db.from("hades_contactos")
    .upsert({ empresa_id, telefono, ultimo_entrante }, { onConflict: "empresa_id,telefono", ignoreDuplicates: true });
  if (error) throw error;
  const { error: e2 } = await db.from("hades_contactos").update({ ultimo_entrante })
    .eq("empresa_id", empresa_id).eq("telefono", telefono).lt("ultimo_entrante", ultimo_entrante);
  if (e2) throw e2;
}

async function mensajeFallido(db: SupabaseClient, e: Evento) {
  const estado = e.datos?.estado;
  if (!estado?.id) return;
  const err = estado.errors?.[0];
  const { error } = await db.from("whatsapp_log")
    .update({ status: "error", error_detalle: err?.message || err?.title || "WhatsApp no pudo entregar el mensaje" })
    .eq("mensaje_id", estado.id);
  if (error) throw error;
}

servir(async (req) => {
  if (req.method !== "POST") throw new AppError("Método no permitido", 405);
  const cuerpo = await req.text();
  if (!await firmaValida(cuerpo, req.headers.get("Hades-Firma"))) throw new AppError("Firma inválida", 401);
  const e = JSON.parse(cuerpo) as Evento;
  const tipo = e.tipo ?? "";
  const db = clienteServicio();

  if (tipo.startsWith("pago.")) await pago(db, e);
  else if (tipo === "mensaje.recibido") await mensajeRecibido(db, e);
  else if (tipo === "mensaje.fallido") await mensajeFallido(db, e);
  else if (tipo.startsWith("conexion.") || tipo === "plantilla.estado") {
    const empresa = await empresaDe(db, e);
    if (empresa) await sincronizar(db, empresa);
  }
  return json({ ok: true });
});
