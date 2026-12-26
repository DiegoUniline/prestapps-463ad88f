import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { borrar, cifrarJson, descifrarJson, esteEquipo, guardar, leerTodo, type Cifrado } from "@/lib/boveda";
import { refrescarCobranzaPrestamo } from "@/lib/refrescarCobranza";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { prestamosDe, proyectar, type Parada } from "@/lib/ruta";
import { rpc } from "@/lib/supabaseQuery";
import { $$, errorMessage } from "@/lib/utils";
import { procesarColaWhatsApp } from "@/lib/whatsappCola";
import { useAuthStore } from "@/stores/authStore";
import { useEmpresaStore } from "@/stores/empresaStore";

/** Cobro o visita capturado en el teléfono. El id viaja con cada intento: el servidor lo aplica una sola vez. */
export interface Pendiente {
  id: string;
  userId: string;
  empresaId: string;
  tipo: "pago" | "visita";
  prestamoId: string;
  cliente: string;
  hechaEn: string;
  args: Record<string, unknown>;
  /** Foto WebP en base64; se sube antes que la visita. */
  foto?: string;
  /** El servidor la rechazó: necesita que alguien decida. */
  error?: string;
  avisado?: boolean;
}

export const useCola = create<{ items: Pendiente[]; userId: string | null; enviando: boolean }>(() => ({ items: [], userId: null, enviando: false }));

const ESPERA_CAPTURA = 8_000;
const ESPERA_FONDO = 25_000;
class SinRespuesta extends Error {}
class Rechazo extends Error {}

/** Rechazo del servidor (no se va a arreglar reintentando) frente a falla pasajera de red, sesión o carga. */
export function esRechazo(codigo: unknown): boolean {
  const c = String(codigo ?? "");
  return /^[0-9A-Z]{5}$/.test(c) && !/^(08|40|53|55|57|58|XX)/.test(c);
}

let qc: QueryClient | null = null;
/** Pide al sistema avisar cuando vuelva la señal, aunque la app se cierre (solo Android). */
async function avisarAlConectar() {
  try {
    const r = (await navigator.serviceWorker?.getRegistration()) as (ServiceWorkerRegistration & { sync?: { register(t: string): Promise<void> } }) | undefined;
    await r?.sync?.register("cola");
  } catch { /* sin soporte: se sube al abrir la app */ }
}

const enVuelo = new Set<string>();
const poner = (f: (l: Pendiente[]) => Pendiente[]) => useCola.setState((s) => ({ items: f(s.items) }));

async function persistir(p: Pendiente) {
  const { aes } = await esteEquipo();
  await guardar("cola", p.id, { id: p.id, userId: p.userId, hechaEn: p.hechaEn, ...(await cifrarJson(aes, p)) });
}

async function enviar(p: Pendiente, espera: number): Promise<{ repetida?: boolean }> {
  const corte = new AbortController();
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, mal) => { reloj = setTimeout(() => { corte.abort(); mal(new SinRespuesta()); }, espera); });
  const trabajo = (async () => {
    // Sin sesión vigente la petición saldría como anónima y parecería un rechazo.
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user.id !== p.userId) throw new SinRespuesta();
    let args = p.args;
    if (p.foto) {
      const bytes = Uint8Array.from(atob(p.foto), (c) => c.charCodeAt(0));
      const { error } = await supabase.storage.from("evidencias").upload(String(args.p_foto), new Blob([bytes], { type: "image/webp" }), { contentType: "image/webp" });
      const estado = Number((error as { statusCode?: string } | null)?.statusCode ?? 0);
      if (error && estado !== 409) {
        if (estado < 400 || estado >= 500 || estado === 401 || estado === 429) throw new SinRespuesta();
        args = { ...args, p_foto: null }; // foto inválida: la visita vale más que la foto
      }
    }
    if (corte.signal.aborted) throw new SinRespuesta();
    type Rpc = PromiseLike<{ data: { repetida?: boolean } | null; error: { message: string; code?: string } | null }> & { abortSignal(s: AbortSignal): Rpc };
    const { data, error } = await (rpc("ejecutar_operacion", { p_id: p.id, p_tipo: p.tipo, p_args: args }) as unknown as Rpc).abortSignal(corte.signal);
    if (error) {
      if (esRechazo(error.code)) throw new Rechazo(error.message);
      throw new SinRespuesta();
    }
    return data ?? {};
  })();
  trabajo.catch(() => {});
  try {
    return await Promise.race([trabajo, limite]);
  } catch (e) {
    throw e instanceof Rechazo ? e : new SinRespuesta();
  } finally {
    clearTimeout(reloj);
  }
}

async function confirmar(p: Pendiente) {
  if (qc) {
    // La ruta en pantalla conserva el cobro mientras llega la respuesta fresca.
    for (const { queryKey, state } of qc.getQueryCache().findAll({ queryKey: ["ruta-hoy"] })) {
      qc.setQueryData<Parada[]>(queryKey, (l) => l?.map((x) => proyectar(x, [p])), { updatedAt: state.dataUpdatedAt });
    }
  }
  poner((l) => l.filter((x) => x.id !== p.id));
  await borrar("cola", p.id).catch(() => {}); // si no se borra, el siguiente envío responde "repetida"
  if (!qc) return;
  if (p.tipo === "pago") {
    procesarColaWhatsApp();
    invalidateFinanceQueries(qc, { prestamoId: prestamosDe(p) });
  } else {
    prestamosDe(p).forEach((id) => refrescarCobranzaPrestamo(qc!, id));
    for (const k of ["crm-gestiones", "promesas", "cobranza-diaria"]) void qc.invalidateQueries({ queryKey: [k] });
  }
}

const avisarRechazo = async (p: Pendiente, descartada = false) => {
  const { error } = await rpc("operacion_rechazada", { p_id: p.id, p_tipo: p.tipo, p_args: p.args, p_motivo: p.error || "Descartada", p_descartada: descartada });
  return !error;
};

/**
 * Guarda primero en el teléfono y luego intenta enviar. "guardado": ya está en el servidor; "pendiente": se
 * subirá solo. Si el servidor la rechaza en el momento, lanza el error y no queda nada pendiente.
 */
export async function capturar(d: Pick<Pendiente, "tipo" | "prestamoId" | "cliente" | "args" | "foto">): Promise<{ item: Pendiente; estado: "guardado" | "pendiente" }> {
  const userId = useAuthStore.getState().user?.id;
  if (!userId) throw new Error("Inicia sesión para continuar");
  const hechaEn = new Date().toISOString();
  const item: Pendiente = {
    ...d, id: crypto.randomUUID(), userId, empresaId: useEmpresaStore.getState().empresaId, hechaEn,
    args: { ...d.args, p_prestamo_id: d.prestamoId, p_hecha_en: hechaEn },
  };
  let enDisco = true;
  try { await persistir(item); } catch { enDisco = false; }
  enVuelo.add(item.id);
  poner((l) => [...l, item]);
  try {
    if (!navigator.onLine) throw new SinRespuesta();
    await enviar(item, ESPERA_CAPTURA);
    await confirmar(item);
    return { item, estado: "guardado" };
  } catch (e) {
    if (!(e instanceof SinRespuesta)) {
      poner((l) => l.filter((x) => x.id !== item.id));
      await borrar("cola", item.id).catch(() => {});
      if (qc) prestamosDe(item).forEach((id) => refrescarCobranzaPrestamo(qc!, id));
      throw e;
    }
    if (!enDisco) toast.warning("El teléfono no tiene espacio: no cierres la app hasta que vuelva la señal", { duration: 15000 });
    else void avisarAlConectar();
    return { item, estado: "pendiente" };
  } finally {
    enVuelo.delete(item.id);
  }
}

let vuelta: Promise<void> | null = null;
/** Sube lo pendiente en orden, un envío a la vez. */
export function empujar(): Promise<void> {
  vuelta ??= (async () => {
    const userId = useAuthStore.getState().user?.id;
    const { empresaId } = useEmpresaStore.getState();
    const mios = () => useCola.getState().items.filter((p) => p.userId === userId && p.empresaId === empresaId && !enVuelo.has(p.id));
    if (!userId || !navigator.onLine || !mios().length) return;
    useCola.setState({ enviando: true });
    let subidos = 0;
    for (const p of mios()) {
      if (p.error) {
        if (!p.avisado && (await avisarRechazo(p).catch(() => false))) await cambiar({ ...p, avisado: true });
        continue;
      }
      enVuelo.add(p.id);
      try {
        await enviar(p, ESPERA_FONDO);
        await confirmar(p);
        subidos++;
      } catch (e) {
        if (e instanceof SinRespuesta) break;
        const malo = { ...p, error: errorMessage(e) || "Rechazada por el servidor" };
        malo.avisado = await avisarRechazo(malo).catch(() => false);
        await cambiar(malo);
        toast.error(`${p.tipo === "pago" ? `El cobro de ${$$(Number(p.args.p_monto))}` : "La visita"} a ${p.cliente} no se pudo registrar. Revísalo en Por subir`, { duration: 15000 });
      } finally {
        enVuelo.delete(p.id);
      }
    }
    if (subidos) toast.success(subidos === 1 ? "Se subió 1 registro pendiente" : `Se subieron ${subidos} registros pendientes`);
  })().finally(() => { vuelta = null; useCola.setState({ enviando: false }); });
  return vuelta;
}

async function cambiar(p: Pendiente) {
  poner((l) => l.map((x) => (x.id === p.id ? p : x)));
  await persistir(p).catch(() => {});
}

export async function reintentar(p: Pendiente) {
  await cambiar({ ...p, error: undefined, avisado: undefined });
  await vuelta;
  await empujar();
}

/** Quita un registro rechazado. Si era un cobro, el administrador recibe el aviso: por eso requiere conexión. */
export async function descartar(p: Pendiente) {
  if (!(await avisarRechazo(p, true).catch(() => false))) throw new Error("Necesitas conexión para descartarlo");
  poner((l) => l.filter((x) => x.id !== p.id));
  await borrar("cola", p.id);
  if (qc) prestamosDe(p).forEach((id) => refrescarCobranzaPrestamo(qc!, id));
}

async function cargar(userId: string | null) {
  if (useCola.getState().userId === userId) return;
  useCola.setState({ items: [], userId });
  if (!userId) return;
  try {
    const { aes } = await esteEquipo();
    const filas = (await leerTodo<Cifrado & { userId: string }>("cola")).filter((f) => f.userId === userId);
    const leidos = (await Promise.all(filas.map((f) => descifrarJson<Pendiente>(aes, f).catch(() => null)))).filter((x): x is Pendiente => !!x);
    if (useCola.getState().userId !== userId) return;
    poner((l) => [...leidos.filter((x) => !l.some((y) => y.id === x.id)), ...l].sort((a, b) => a.hechaEn.localeCompare(b.hechaEn)));
    void empujar();
  } catch { /* sin almacenamiento: no hay nada guardado */ }
}

export function iniciarCola(queryClient: QueryClient): () => void {
  qc = queryClient;
  const usuario = () => void cargar(useAuthStore.getState().user?.id ?? null);
  usuario();
  const bajas = [useAuthStore.subscribe((s, p) => { if (s.user?.id !== p.user?.id) usuario(); }), useEmpresaStore.subscribe((s, p) => { if (s.empresaId !== p.empresaId) void empujar(); })];
  const alVolver = () => {
    if (document.visibilityState === "visible") void empujar();
  };
  const alConectar = () => {
    void empujar().then(() => { for (const k of ["ruta-hoy", "mi-jornada"]) void queryClient.invalidateQueries({ queryKey: [k] }); });
  };
  window.addEventListener("online", alConectar);
  document.addEventListener("visibilitychange", alVolver);
  // "En línea" del teléfono no garantiza internet: mientras haya pendientes se intenta cada 30 s.
  const reloj = setInterval(() => { if (useCola.getState().items.some((p) => !p.error || !p.avisado)) alVolver(); }, 30_000);
  return () => {
    bajas.forEach((b) => b());
    window.removeEventListener("online", alConectar);
    document.removeEventListener("visibilitychange", alVolver);
    clearInterval(reloj);
  };
}
