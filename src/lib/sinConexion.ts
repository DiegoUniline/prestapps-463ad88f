import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { bloquear, cifrarJson, descifrarJson, esteEquipo, guardar, leer, olvidarPin, prepararBoveda, probarPin, useBoveda, type Cifrado } from "@/lib/boveda";
import { abrirCandado, cerrarCandado, marcarUso, recordar } from "@/lib/faceId";
import { useCola } from "@/lib/cola";
import { rpc } from "@/lib/supabaseQuery";
import { useAuthStore } from "@/stores/authStore";
import { useEmpresaStore } from "@/stores/empresaStore";

/** Consultas que se conservan en el teléfono para trabajar sin señal. */
const CLAVES = new Set(["ruta-hoy", "cat-metodos-pago-activos", "cajas-all", "mi-jornada", "empresa-config", "ticket-datos"]);
export const VIGENCIA_MS = 24 * 3600_000;
const OCULTA_MS = 5 * 60_000;
const LATIDO_MS = 10 * 60_000;

interface Copia { empresaId: string; consultas: { k: readonly unknown[]; d: unknown; t: number }[] }

let qc: QueryClient | null = null;

async function guardarCopia() {
  const { llave, userId } = useBoveda.getState();
  if (!llave || !userId || !qc) return;
  const consultas = qc.getQueryCache().getAll().filter((q) => CLAVES.has(String(q.queryKey[0])) && q.state.data !== undefined)
    .map((q) => ({ k: q.queryKey, d: q.state.data, t: q.state.dataUpdatedAt }));
  if (!consultas.some((c) => c.k[0] === "ruta-hoy")) return;
  const copia: Copia = { empresaId: useEmpresaStore.getState().empresaId, consultas };
  await guardar("kv", `ruta:${userId}`, await cifrarJson(llave, copia)).catch(() => {});
}

/** Abre con el PIN y pone en pantalla lo guardado (hasta 24 h). Devuelve los intentos que quedan si falla. */
export async function abrirConPin(pin: string): Promise<true | number> {
  const { userId } = useBoveda.getState();
  if (!userId) return 0;
  const llave = await probarPin(userId, pin);
  if (typeof llave === "number") return llave;
  try {
    const c = await leer<Cifrado>("kv", `ruta:${userId}`);
    const copia = c && (await descifrarJson<Copia>(llave, c));
    if (qc && copia && copia.empresaId === useEmpresaStore.getState().empresaId) {
      for (const { k, d, t } of copia.consultas) {
        if (Date.now() - t < VIGENCIA_MS && (qc.getQueryState(k)?.dataUpdatedAt ?? 0) < t) qc.setQueryData(k, d, { updatedAt: t });
      }
    }
  } catch { /* copia dañada: se vuelve a descargar */ }
  if (useBoveda.getState().userId === userId) useBoveda.setState({ llave, estado: "abierto" });
  abrirCandado();
  return true;
}

export function nombreEquipo() {
  const ua = navigator.userAgent;
  const so = /iPhone|iPad/.exec(ua)?.[0] ?? (/Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : "Otro equipo");
  const modelo = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1]?.replace(/ Build.*/, "");
  return modelo && modelo !== "K" ? `${so} ${modelo}` : so;
}

let ultimo = 0;
/** Avisa que el equipo sigue en uso y cuánto le falta subir. Si fue bloqueado, borra lo guardado y sale. */
async function latido(forzar = false) {
  const { user, signOut } = useAuthStore.getState();
  if (!user || !navigator.onLine || (!forzar && Date.now() - ultimo < LATIDO_MS)) return;
  ultimo = Date.now();
  try {
    const { data } = await rpc<boolean>("dispositivo_latido", {
      p_id: (await esteEquipo()).id, p_nombre: nombreEquipo(), p_pendientes: useCola.getState().items.length,
    });
    if (data !== true || useAuthStore.getState().user?.id !== user.id) return;
    await olvidarPin(user.id);
    recordar(null);
    await signOut();
    toast.error("Este equipo fue bloqueado. Habla con tu administrador", { duration: 20000 });
  } catch { /* se intenta en la siguiente */ }
}

export function iniciarSinConexion(queryClient: QueryClient): () => void {
  qc = queryClient;
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const programar = () => { clearTimeout(reloj); reloj = setTimeout(() => void guardarCopia(), 1200); };
  const usuario = () => {
    void prepararBoveda(useAuthStore.getState().user?.id ?? null);
    ultimo = 0;
    setTimeout(() => void latido(), 4000);
  };
  if (!useAuthStore.getState().loading) usuario();
  let oculta = 0;
  const visible = () => {
    if (document.visibilityState === "hidden") { oculta = Date.now(); marcarUso(); void guardarCopia(); return; }
    if (oculta && Date.now() - oculta > OCULTA_MS) { bloquear(); cerrarCandado(); }
    oculta = 0;
    void latido();
  };
  document.addEventListener("visibilitychange", visible);
  const cadaRato = setInterval(() => void latido(), LATIDO_MS);
  const bajas = [
    useAuthStore.subscribe((s, p) => { if (s.user?.id !== p.user?.id || (p.loading && !s.loading)) usuario(); }),
    queryClient.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "success" && CLAVES.has(String(e.query.queryKey[0]))) programar();
    }),
    useBoveda.subscribe((s, p) => { if (s.llave && s.llave !== p.llave) programar(); }),
    // Al cambiar lo pendiente, el administrador lo ve al día.
    useCola.subscribe((s, p) => { if (s.items.length !== p.items.length && s.userId === p.userId) setTimeout(() => void latido(true), 3000); }),
  ];
  return () => {
    clearTimeout(reloj);
    clearInterval(cadaRato);
    document.removeEventListener("visibilitychange", visible);
    bajas.forEach((b) => b());
  };
}
