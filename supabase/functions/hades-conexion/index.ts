// La empresa conecta su WhatsApp y su Stripe por medio de Hades. Solo administradores.
//   { action: "enlace", canal: "whatsapp"|"stripe", ruta } → { url } para conectar la cuenta
//   { action: "sincronizar" }                               → vuelve a leer el estado
//   { action: "caja", caja_id }                             → caja de los pagos en línea
//   { action: "desconectar", canal: "stripe" } | { action: "desconectar", numero_id }
import { hades, HadesError, hadesConfigurado } from "../_shared/hades.ts";
import { guardarConfig, leerConfig, sincronizar } from "../_shared/hades-empresa.ts";
import { AppError, clienteServicio, exigirSesion, json, servir, type SupabaseClient } from "../_shared/http.ts";

async function perfilDe(db: SupabaseClient, empresaId: string): Promise<string> {
  const { error } = await db.from("hades_config").upsert({ empresa_id: empresaId }, { onConflict: "empresa_id", ignoreDuplicates: true });
  if (error) throw error;
  const cfg = await leerConfig(db, empresaId);
  if (cfg?.perfil_id) return cfg.perfil_id;
  const { data: empresa } = await db.from("empresas").select("nombre").eq("id", empresaId).single();
  const perfil = await hades<{ id: string }>("/perfiles", { cuerpo: { nombre: empresa?.nombre || "Empresa", referencia_externa: empresaId } });
  // Dos clics a la vez: gana el primero que se guarda.
  const { error: e2 } = await db.from("hades_config").update({ perfil_id: perfil.id }).eq("empresa_id", empresaId).is("perfil_id", null);
  if (e2) throw e2;
  return (await leerConfig(db, empresaId))!.perfil_id!;
}

servir(async (req) => {
  const db = clienteServicio();
  const sesion = await exigirSesion(req, db);
  if (!sesion.admin) throw new AppError("Solo un administrador puede conectar cuentas", 403);
  if (!hadesConfigurado()) throw new AppError("Esta conexión todavía no está disponible", 503);
  const body = await req.json().catch(() => ({}));
  const { empresaId } = sesion;
  const canal = body.canal === "stripe" ? "stripe" : body.canal === "whatsapp" ? "whatsapp" : null;

  try {
    switch (body.action) {
      case "enlace": {
        const origen = req.headers.get("Origin") || "";
        if (!canal || !/^https?:\/\//.test(origen)) throw new AppError("Solicitud inválida");
        const ruta = /^\/[a-z0-9\-/?=&]*$/i.test(body.ruta || "") && !body.ruta.startsWith("//") ? body.ruta : "/";
        const r = await hades<{ url: string }>("/enlaces", {
          cuerpo: { perfil_id: await perfilDe(db, empresaId), url_retorno: origen + ruta, ...(canal === "stripe" ? { canal } : {}) },
        });
        return json({ url: r.url });
      }
      case "sincronizar":
        return json({ config: await sincronizar(db, empresaId) });
      case "caja": {
        const { data: caja } = await db.from("cajas").select("id").eq("id", body.caja_id).eq("empresa_id", empresaId).maybeSingle();
        if (!caja) throw new AppError("La caja no existe");
        await guardarConfig(db, empresaId, { caja_id: caja.id });
        return json({ ok: true });
      }
      case "desconectar": {
        const cfg = await leerConfig(db, empresaId);
        const { data: numero } = canal === "stripe" ? { data: null }
          : await db.from("wa_numeros").select("id, conexion_id").eq("id", body.numero_id).eq("empresa_id", empresaId).eq("proveedor", "oficial").eq("sistema", false).maybeSingle();
        const id = canal === "stripe" ? cfg?.stripe_conexion_id : numero?.conexion_id;
        if (!id) throw new AppError("No hay una cuenta conectada");
        if (canal === "stripe") {
          const { count } = await db.from("cobros_linea").select("id", { count: "exact", head: true })
            .eq("empresa_id", empresaId).in("estado", ["creando", "pendiente"]);
          if (count) throw new AppError(`Hay ${count} links de pago abiertos. Cancélalos antes de desconectar.`);
        }
        try {
          await hades(`/conexiones/${encodeURIComponent(id)}`, { metodo: "DELETE" });
        } catch (e) {
          if (!(e instanceof HadesError && e.status === 404)) throw e;
        }
        if (canal === "stripe") {
          await guardarConfig(db, empresaId, { stripe_conexion_id: null, stripe_estado: null });
          return json({ ok: true });
        }
        // Sus chats se conservan; si queda otro número conectado, ese pasa a ser el principal.
        const { error } = await db.from("wa_numeros").update({ estado: "desconectado", principal: false }).eq("id", numero!.id);
        if (error) throw error;
        await sincronizar(db, empresaId);
        return json({ ok: true });
      }
      default:
        throw new AppError("Acción desconocida");
    }
  } catch (e) {
    if (e instanceof HadesError) throw new AppError(e.message, 502);
    throw e;
  }
});
