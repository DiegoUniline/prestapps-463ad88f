// Conectar un WhatsApp por QR. Solo administradores de la empresa.
//   { action: "crear", numero_id?, telefono? }  → { numero_id }  con telefono da un código para escribirlo en el celular
//   { action: "estado", numero_id }             → { estado, qr?, codigo? }  se consulta mientras la ventana está abierta
//   { action: "desconectar", numero_id }
import { AppError, clienteServicio, despues, exigirSesion, json, servir, type SupabaseClient } from "../_shared/http.ts";
import { borrarInstancia, crearInstancia, duenoInstancia, estadoInstancia, EvolutionError, evolutionConfigurado, instanciaNueva, pedirQr } from "../_shared/evolution.ts";
import { conectado } from "../_shared/qr-conexion.ts";

const MAX_NUMEROS = 10;
interface Numero { id: string; conexion_id: string; estado: string; proveedor: string }

async function buscar(db: SupabaseClient, empresa: string, id: unknown): Promise<Numero> {
  const { data, error } = await db.from("wa_numeros").select("id, conexion_id, estado, proveedor").eq("empresa_id", empresa).eq("id", String(id)).eq("proveedor", "qr").maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError("Ese número no existe", 404);
  return data as Numero;
}

async function crear(db: SupabaseClient, empresa: string, body: Record<string, unknown>) {
  let telefono: string | undefined;
  if (body.telefono) {
    const { data: e } = await db.from("empresas").select("lada_pais").eq("id", empresa).single();
    telefono = (await db.rpc("_wa_tel", { p_tel: String(body.telefono), p_lada: e?.lada_pais })).data ?? undefined;
    if (!telefono || !/^\d{10,15}$/.test(telefono)) throw new AppError("Escribe el número completo de WhatsApp");
  }
  const { data: todos, error } = await db.from("wa_numeros").select("id, conexion_id, estado, proveedor").eq("empresa_id", empresa).eq("proveedor", "qr");
  if (error) throw error;
  const antes = body.numero_id ? await buscar(db, empresa, body.numero_id) : (todos as Numero[]).find((n) => n.estado === "conectando");
  if (antes?.estado === "activo") throw new AppError("Este número ya está conectado");
  if (!antes && todos.length >= MAX_NUMEROS) throw new AppError(`Puedes conectar hasta ${MAX_NUMEROS} números por QR`);

  const conexion_id = instanciaNueva();
  await crearInstancia(conexion_id, telefono);
  const { data: n, error: e2 } = antes
    ? await db.from("wa_numeros").update({ conexion_id, revisado_at: new Date().toISOString() }).eq("id", antes.id).eq("conexion_id", antes.conexion_id).select("id").maybeSingle()
    : await db.from("wa_numeros").insert({ empresa_id: empresa, conexion_id, proveedor: "qr", estado: "conectando", nombre: `Número ${todos.length + 1}` }).select("id").single();
  if (e2 || !n) {
    await borrarInstancia(conexion_id);
    throw e2 ?? new AppError("Alguien más está conectando este número. Intenta de nuevo.", 409);
  }
  if (antes) despues(borrarInstancia(antes.conexion_id));
  return { numero_id: n.id };
}

async function estado(db: SupabaseClient, n: Numero) {
  const e = await estadoInstancia(n.conexion_id);
  if (e === null) return { estado: "vencido" };
  if (e === "open") {
    const r = await conectado(db, n.conexion_id, await duenoInstancia(n.conexion_id));
    if (r.error === "repetido") throw new AppError("Ese número ya está conectado en tu empresa", 409);
    return { estado: "activo" };
  }
  const q = await pedirQr(n.conexion_id);
  return { estado: "esperando", qr: q.base64 ?? null, codigo: q.pairingCode ?? null };
}

async function desconectar(db: SupabaseClient, empresa: string, n: Numero) {
  if (n.estado === "conectando") {
    const { error } = await db.from("wa_numeros").delete().eq("id", n.id);
    if (error) throw error;
  } else {
    // Primero se marca: así el cierre no se avisa como una falla.
    const { error } = await db.from("wa_numeros").update({ estado: "desconectado", detalle: null, principal: false }).eq("id", n.id);
    if (error) throw error;
    await db.from("wa_caidas").update({ hasta: new Date().toISOString() }).eq("numero_id", n.id).is("hasta", null);
    const { error: e2 } = await db.rpc("_wa_principal", { p_empresa: empresa });
    if (e2) throw e2;
  }
  await borrarInstancia(n.conexion_id);
  return { ok: true };
}

servir(async (req) => {
  const db = clienteServicio();
  const s = await exigirSesion(req, db);
  if (!s.admin) throw new AppError("Solo un administrador puede conectar WhatsApp", 403);
  if (!evolutionConfigurado()) throw new AppError("La conexión por QR todavía no está disponible", 503);
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "crear") return json(await crear(db, s.empresaId, body));
    if (body.action === "estado") return json(await estado(db, await buscar(db, s.empresaId, body.numero_id)));
    if (body.action === "desconectar") return json(await desconectar(db, s.empresaId, await buscar(db, s.empresaId, body.numero_id)));
  } catch (e) {
    if (e instanceof EvolutionError) throw new AppError("El servidor de WhatsApp no respondió. Intenta en un momento.", 502);
    throw e;
  }
  throw new AppError("Acción desconocida");
});
