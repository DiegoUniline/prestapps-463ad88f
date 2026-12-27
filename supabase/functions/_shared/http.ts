// CORS y sesión de las funciones nuevas (las anteriores llevan su propia copia).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";

export type { SupabaseClient };

const ORIGENES = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((o) => o.trim()).filter(Boolean);

export class AppError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function servir(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    let res: Response;
    try {
      res = req.method === "OPTIONS" ? new Response(null) : await handler(req);
    } catch (e) {
      const conocido = e instanceof AppError;
      if (!conocido) console.error(e);
      res = json({ error: conocido ? e.message : "No se pudo completar. Intenta de nuevo." }, conocido ? e.status : 500);
    }
    const origen = req.headers.get("Origin") || "";
    if (!ORIGENES.length) res.headers.set("Access-Control-Allow-Origin", "*");
    else if (ORIGENES.includes(origen)) res.headers.set("Access-Control-Allow-Origin", origen);
    res.headers.set("Vary", "Origin");
    res.headers.set("Access-Control-Allow-Headers", "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version");
    return res;
  });
}

export const clienteServicio = () =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

export const tokenDe = (req: Request) => (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
export const esServicio = (req: Request) => {
  const llave = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return !!llave && tokenDe(req) === llave;
};

export interface Sesion {
  userId: string;
  empresaId: string;
  admin: boolean;
  /** Cliente con los permisos del usuario (RLS). */
  db: SupabaseClient;
}

export async function exigirSesion(req: Request, servicio: SupabaseClient): Promise<Sesion> {
  const token = tokenDe(req);
  const { data } = token ? await servicio.auth.getUser(token) : { data: null };
  const user = data?.user;
  if (!user) throw new AppError("Inicia sesión de nuevo", 401);
  const [{ data: perfil }, { data: roles }] = await Promise.all([
    servicio.from("profiles").select("empresa_id").eq("id", user.id).maybeSingle(),
    servicio.from("user_roles").select("role").eq("user_id", user.id),
  ]);
  if (!perfil?.empresa_id) throw new AppError("Tu usuario no tiene empresa asignada", 403);
  return {
    userId: user.id,
    empresaId: perfil.empresa_id,
    admin: (roles ?? []).some((r: { role: string }) => r.role === "admin"),
    db: createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    }),
  };
}

/** Sigue trabajando después de responder. */
export function despues(tarea: Promise<unknown>) {
  const p = tarea.catch((e) => console.error(e));
  (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p);
}

/** Llama a otra función del servidor sin esperar su resultado. */
export function llamarFuncion(nombre: string, cuerpo: unknown) {
  despues(fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/${nombre}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  }).then((r) => r.body?.cancel()));
}

/** Manda ya lo que haya en la cola de WhatsApp. Si falla, lo recoge la revisión periódica. */
export function procesarCola(empresaId: string) {
  llamarFuncion("whatsapp-sender", { action: "process-queue", empresa_id: empresaId });
}
