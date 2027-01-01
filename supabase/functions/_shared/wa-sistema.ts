// WhatsApp de FINAMEC (no el de cada empresa): número oficial conectado por Hades. Manda códigos para entrar y avisos a las empresas.
import { CODIGO, plantillaPropia, plantillasSistema, type Propia } from "./avisos.ts";
import { hades, HadesError, hadesLista } from "./hades.ts";
import { type Conexion, elegirConexion, sincronizarPlantillas } from "./hades-empresa.ts";
import type { SupabaseClient } from "./http.ts";
import { telefonoCanonico, variable } from "./whatsapp-hades.ts";

export interface NumeroSistema { id: string; empresa_id: string; conexion_id: string; numero: string | null; estado: string; plantillas: Record<string, string> }

export async function numeroSistema(db: SupabaseClient): Promise<NumeroSistema | null> {
  const { data, error } = await db.from("wa_numeros").select("id, empresa_id, conexion_id, numero, estado, plantillas").eq("sistema", true).maybeSingle();
  if (error) throw error;
  return data as NumeroSistema | null;
}

/** El número listo para mandar, o null. */
export async function configSistema(db: SupabaseClient): Promise<NumeroSistema | null> {
  const n = await numeroSistema(db);
  return n?.estado === "activo" ? n : null;
}

export async function leerSistema(db: SupabaseClient) {
  const { data, error } = await db.from("wa_sistema").select("perfil_id, empresa_id, avisos_a").single();
  if (error) throw error;
  return data as { perfil_id: string | null; empresa_id: string | null; avisos_a: string };
}

/** El perfil de FINAMEC en Hades; lo crea la primera vez. */
export async function perfilSistema(db: SupabaseClient, empresaId: string): Promise<string> {
  const c = await leerSistema(db);
  if (c.perfil_id) return c.perfil_id;
  const p = await hades<{ id: string }>("/perfiles", { cuerpo: { nombre: "FINAMEC (avisos)", referencia_externa: "finamec-sistema" } });
  const { error } = await db.from("wa_sistema").update({ perfil_id: p.id, empresa_id: empresaId }).eq("id", true).is("perfil_id", null);
  if (error) throw error;
  return (await leerSistema(db)).perfil_id!;
}

export async function propias(db: SupabaseClient): Promise<Propia[]> {
  const { data, error } = await db.from("wa_sistema_plantillas").select("id, nombre, titulo, categoria, texto").eq("quitada", false).order("created_at", { ascending: false });
  if (error) throw error;
  return data as Propia[];
}

/** Vuelve a leer de Hades el número de FINAMEC y pide a Meta las plantillas que falten. */
export async function sincronizarSistema(db: SupabaseClient): Promise<void> {
  const [cfg, actual] = await Promise.all([leerSistema(db), numeroSistema(db)]);
  if (!cfg.perfil_id || !cfg.empresa_id) return;
  const todas = await hadesLista<Conexion>("/conexiones", { perfil_id: cfg.perfil_id });
  const c = elegirConexion(todas, cfg.perfil_id, "whatsapp", actual?.conexion_id ?? null);
  if (!c && !actual) return;
  const { data: id, error } = await db.rpc("wa_sistema_guardar", {
    p_empresa: cfg.empresa_id, p_conexion: c?.id ?? actual!.conexion_id, p_numero: c?.numero ?? null, p_estado: c?.estado ?? "desconectado",
  });
  if (error) throw error;
  if (c?.estado !== "activo") return;
  const todasPlantillas = { ...plantillasSistema(), ...Object.fromEntries((await propias(db)).map((p) => [p.nombre, plantillaPropia(p)])) };
  const { error: e2 } = await db.from("wa_numeros").update({ plantillas: await sincronizarPlantillas(c.id, todasPlantillas) }).eq("id", id);
  if (e2) throw e2;
}

export interface ResultadoSistema { success: boolean; error: string | null; permanente: boolean; mensajeId: string | null }

/** Manda una plantilla de FINAMEC. Hades reintenta lo pasajero; nunca lanza: quien llama decide qué hacer si no salió. */
export async function enviarSistema(
  db: SupabaseClient, n: NumeroSistema, telefono: string, plantilla: string, variables: string[], clave: string, guardar: { texto: string; nombre?: string },
): Promise<ResultadoSistema> {
  const para = telefonoCanonico(telefono);
  const params = variables.map((v) => ({ type: "text", text: variable(v) }));
  try {
    if (n.plantillas[plantilla]?.toUpperCase() !== "APPROVED") throw new HadesError("Meta aún no aprueba la plantilla de este mensaje", 409, "plantilla_pendiente", true);
    const r = await hades<{ mensaje_id?: string }>("/mensajes", {
      clave,
      cuerpo: {
        conexion_id: n.conexion_id, para, mensaje: {
          type: "template", template: {
            name: plantilla, language: { code: "es_MX" },
            components: [...(params.length ? [{ type: "body", parameters: params }] : []), ...(plantilla === CODIGO ? [{ type: "button", sub_type: "url", index: "0", parameters: params }] : [])],
          },
        },
      },
    });
    const mensajeId = r.mensaje_id ?? null;
    if (mensajeId) {
      // Queda en Mensajes para entender la conversación si contestan. El aviso ya salió: esto no lo detiene.
      const { error } = await db.rpc("wa_guardar_mensaje", { p: { numero_id: n.id, telefono: para, direccion: "saliente", origen: "sistema", externo_id: mensajeId, texto: guardar.texto, nombre: guardar.nombre } });
      if (error) console.error("WhatsApp de FINAMEC, guardar:", error.message);
    }
    return { success: true, error: null, permanente: false, mensajeId };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("WhatsApp de FINAMEC", plantilla, error);
    return { success: false, error, permanente: e instanceof HadesError && !e.transitorio, mensajeId: null };
  }
}

/** El código no se guarda en ningún lado. */
export const enviarCodigo = (db: SupabaseClient, n: NumeroSistema, telefono: string, codigo: string) =>
  enviarSistema(db, n, telefono, CODIGO, [codigo], `finamec-codigo-${crypto.randomUUID()}`, { texto: "Código para entrar" });
