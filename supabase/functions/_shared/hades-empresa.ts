// Vínculo de una empresa con Hades: qué cuentas conectó y en qué estado están.
import { hades, hadesLista } from "./hades.ts";
import type { SupabaseClient } from "./http.ts";
import { PLANTILLAS, plantillaAlta } from "./whatsapp-hades.ts";

export interface HadesConfig {
  empresa_id: string;
  perfil_id: string | null;
  wa_conexion_id: string | null;
  wa_numero: string | null;
  wa_estado: string | null;
  plantillas: Record<string, string>;
  stripe_conexion_id: string | null;
  stripe_estado: string | null;
  caja_id: string | null;
}

export interface Conexion {
  id: string;
  perfil_id?: string;
  canal: string;
  estado: string;
  numero?: string | null;
}

export async function leerConfig(db: SupabaseClient, empresaId: string): Promise<HadesConfig | null> {
  const { data, error } = await db.from("hades_config").select("*").eq("empresa_id", empresaId).maybeSingle();
  if (error) throw error;
  return data as HadesConfig | null;
}

export async function guardarConfig(db: SupabaseClient, empresaId: string, cambios: Partial<HadesConfig>) {
  const { error } = await db.from("hades_config")
    .update({ ...cambios, updated_at: new Date().toISOString() }).eq("empresa_id", empresaId);
  if (error) throw error;
}

/** La cuenta activa del canal; si no hay, la que ya estaba guardada (para mostrar por qué no funciona). */
export function elegirConexion(todas: Conexion[], perfilId: string, canal: string, actual: string | null) {
  const mias = todas.filter((c) => c.canal === canal && (!c.perfil_id || c.perfil_id === perfilId));
  const vigente = mias.find((c) => c.id === actual);
  return vigente?.estado === "activo" ? vigente : mias.find((c) => c.estado === "activo") ?? vigente ?? null;
}

/** Vuelve a leer de Hades las cuentas y plantillas de la empresa. */
export async function sincronizar(db: SupabaseClient, empresaId: string): Promise<HadesConfig | null> {
  const cfg = await leerConfig(db, empresaId);
  if (!cfg?.perfil_id) return cfg;
  const todas = await hadesLista<Conexion>("/conexiones", { perfil_id: cfg.perfil_id });
  const st = elegirConexion(todas, cfg.perfil_id, "stripe", cfg.stripe_conexion_id);
  const { error: eNum } = await db.rpc("wa_sincronizar_numeros", {
    p_empresa: empresaId,
    p_conexiones: todas.filter((c) => c.canal === "whatsapp" && (!c.perfil_id || c.perfil_id === cfg.perfil_id))
      .map((c) => ({ id: c.id, numero: c.numero ?? null, estado: c.estado })),
  });
  if (eNum) throw eNum;
  const { data: numeros, error: eLista } = await db.from("wa_numeros").select("id, conexion_id, numero, estado, plantillas, principal").eq("empresa_id", empresaId).eq("proveedor", "oficial").eq("sistema", false);
  if (eLista) throw eLista;
  // Cada número pertenece a su propia cuenta de Meta: las plantillas se aprueban por separado.
  await Promise.all(numeros.filter((n) => n.estado === "activo").map(async (n) => {
    n.plantillas = await sincronizarPlantillas(n.conexion_id, Object.fromEntries(Object.keys(PLANTILLAS).map((p) => [p, plantillaAlta(p)])));
    const { error } = await db.from("wa_numeros").update({ plantillas: n.plantillas }).eq("id", n.id);
    if (error) throw error;
  }));
  const wa = numeros.find((n) => n.principal) ?? numeros.find((n) => n.estado === "activo");
  const cambios: Partial<HadesConfig> = {
    wa_conexion_id: wa?.conexion_id ?? null,
    wa_numero: wa?.numero ?? null,
    wa_estado: wa?.estado ?? null,
    plantillas: wa?.plantillas ?? {},
    stripe_conexion_id: st?.id ?? cfg.stripe_conexion_id,
    stripe_estado: st?.estado ?? (cfg.stripe_conexion_id ? "desconectado" : null),
  };

  if (st?.estado === "activo" && !cfg.caja_id) {
    const { data: cajas } = await db.from("cajas").select("id").eq("empresa_id", empresaId).limit(2);
    if (cajas?.length === 1) cambios.caja_id = cajas[0].id;
  }
  if (wa && !cfg.wa_conexion_id) {
    // Primera vez con WhatsApp: se enciende con los comprobantes de pago. Si ya había ajustes, se respetan.
    const { data: ajustes, error } = await db.from("whatsapp_config").select("id").eq("empresa_id", empresaId).limit(1);
    if (error) throw error;
    if (!ajustes.length) {
      const { error: e } = await db.from("whatsapp_config").insert({ empresa_id: empresaId, activo: true, enviar_recibo_pago: true });
      if (e && e.code !== "23505") throw e;
    }
  }
  await guardarConfig(db, empresaId, cambios);
  return { ...cfg, ...cambios };
}

/** Pide a Meta las plantillas que falten y devuelve el estado de todas. */
export async function sincronizarPlantillas(conexionId: string, plantillas: Record<string, unknown>): Promise<Record<string, string>> {
  type Fila = { name?: string; nombre?: string; status?: string; estado?: string };
  const existentes = await hadesLista<Fila>("/plantillas", { conexion_id: conexionId });
  const estados: Record<string, string> = {};
  for (const p of existentes) {
    const nombre = p.name ?? p.nombre;
    if (nombre && nombre in plantillas) estados[nombre] = (p.status ?? p.estado ?? "PENDING").toUpperCase();
  }
  for (const [nombre, plantilla] of Object.entries(plantillas)) {
    if (estados[nombre]) continue;
    try {
      const r = await hades<{ estado?: string }>("/plantillas", { cuerpo: { conexion_id: conexionId, plantilla } });
      estados[nombre] = (r.estado ?? "PENDING").toUpperCase();
    } catch (e) {
      console.error("Plantilla", nombre, e instanceof Error ? e.message : e);
      estados[nombre] = "ERROR";
    }
  }
  return estados;
}
