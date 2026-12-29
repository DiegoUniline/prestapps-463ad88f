// Mantiene vivos los números por QR: anota lo que pasa con cada conexión, los reconecta y recupera lo que faltó.
import { borrarInstancia, duenoInstancia, esQr, estadoInstancia, EvolutionError, evolutionConfigurado, mensajesDesde, pedirQr, reiniciar } from "./evolution.ts";
import { llamarFuncion, despues, procesarCola } from "./http.ts";
import { citaQr, fechaQr, leerMensajeQr, type MensajeQr, reaccionQr, telefonoQr } from "./mensaje-qr.ts";
import { copiarMedio } from "./medios.ts";

// Los clientes de base de las funciones son de versiones distintas.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Evento { error?: string; numero_id?: string; empresa_id?: string; cambio?: boolean; desde?: string | null }
export async function anotar(db: Db, instancia: string, evento: "conectado" | "caida" | "cerrado", numero: string | null = null, codigo: number | null = null): Promise<Evento> {
  const { data, error } = await db.rpc("wa_qr_evento", { p_instancia: instancia, p_evento: evento, p_numero: numero, p_codigo: codigo });
  if (error) throw new Error(error.message);
  return data as Evento;
}

/** Quedó en línea: sale lo que esperaba y se recupera lo que llegó mientras tanto. */
export async function conectado(db: Db, instancia: string, numero: string | null): Promise<Evento> {
  const e = await anotar(db, instancia, "conectado", numero);
  if (e.error === "repetido") await borrarInstancia(instancia);
  if (e.error || !e.cambio) return e;
  procesarCola(e.empresa_id!);
  // WhatsApp entrega lo atrasado durante los primeros segundos.
  if (e.desde) despues(pausa(20_000).then(() => recuperar(db, instancia, new Date(Date.parse(e.desde!) - 60_000).toISOString())));
  return e;
}

/** WhatsApp cerró la sesión: esa conexión ya no sirve y se pide otro código. */
export async function cerrado(db: Db, instancia: string, codigo: number | null) {
  const e = await anotar(db, instancia, "cerrado", null, codigo);
  if (e.cambio) await borrarInstancia(instancia);
}

/** Guarda un mensaje en la bandeja. Repetirlo no lo duplica. */
export async function guardarMensaje(db: Db, instancia: string, m: MensajeQr, origen: "sistema" | "celular") {
  const externo_id = m.key?.id, mio = m.key?.fromMe === true, telefono = telefonoQr(m.key);
  if (!externo_id || !telefono) {
    if (m.key?.remoteJid?.endsWith("@lid")) console.error("Mensaje de un contacto sin teléfono visible");
    return;
  }
  const { data: n, error: eN } = await db.from("wa_numeros").select("empresa_id, sistema").eq("conexion_id", instancia).maybeSingle();
  if (eN) throw new Error(eN.message);
  // Lo que manda el número de FINAMEC puede llevar códigos de acceso: no se guarda.
  if (!n || (n.sistema && mio)) return;
  const r = reaccionQr(m);
  if (r) {
    const { error } = await db.rpc("wa_reaccion", { p_externo: r.externo, p_emoji: r.emoji, p_lado: mio ? "negocio" : "cliente", p_empresa: n.empresa_id });
    if (error) throw new Error(error.message);
    return;
  }
  const l = leerMensajeQr(m);
  if (!l) return;
  const { data, error } = await db.rpc("wa_guardar_mensaje", { p: {
    conexion_id: instancia, telefono, externo_id, tipo: l.tipo, texto: l.texto, archivo: l.archivo, nombre: mio ? null : m.pushName, creado_en: fechaQr(m.messageTimestamp),
    responde_a: citaQr(m), direccion: mio ? "saliente" : "entrante", origen: mio ? origen : "cliente",
  } });
  if (error) throw new Error(error.message);
  if (data.error || !data.nuevo) return;
  if (l.archivo) despues(copiarMedio(db, data.mensaje_id));
  if (data.contestar) llamarFuncion("ia-responder", { conversacion_id: data.conversacion_id, mensaje_id: data.mensaje_id });
}

export async function recuperar(db: Db, instancia: string, desde: string) {
  const todos = await mensajesDesde(instancia, desde) as MensajeQr[];
  const { data: n } = await db.from("wa_numeros").select("empresa_id").eq("conexion_id", instancia).maybeSingle();
  if (!n) return;
  const ya = new Set<string>();
  for (let i = 0; i < todos.length; i += 100) {
    const { data, error } = await db.from("wa_mensajes").select("externo_id").eq("empresa_id", n.empresa_id).in("externo_id", todos.slice(i, i + 100).map((m) => m.key?.id).filter(Boolean));
    if (error) throw new Error(error.message);
    for (const x of data) ya.add(x.externo_id);
  }
  // Del celular o del sistema no se distingue aquí: «sistema» no le quita el chat al asistente.
  for (const m of todos) if (!ya.has(m.key?.id ?? "")) await guardarMensaje(db, instancia, m, "sistema");
}

/** Pregunta cómo está un número y, si se cayó, lo levanta. */
export async function revisar(db: Db, instancia: string, caida: string | null = null) {
  let estado: string | null;
  try {
    estado = await estadoInstancia(instancia);
  } catch (e) {
    if (!(e instanceof EvolutionError)) throw e;
    await anotar(db, instancia, "caida", null, e.status || null);
    return;
  }
  if (estado === null) return await cerrado(db, instancia, 404);
  if (estado === "open") { await conectado(db, instancia, null); return; }
  await anotar(db, instancia, "caida");
  // Atorado conectando: se le da un rato antes de forzarlo.
  if (estado === "connecting") {
    if (caida && Date.now() - Date.parse(caida) > 5 * 60_000) await reiniciar(instancia).catch((e) => console.error("Reiniciar:", e.message));
  } else {
    await pedirQr(instancia).catch((e) => console.error("Reconectar:", e.message));
  }
  for (let i = 0; i < 4; i++) {
    await pausa(3000);
    estado = await estadoInstancia(instancia).catch(() => "error");
    if (estado === "open") { await conectado(db, instancia, await duenoInstancia(instancia).catch(() => null)); return; }
  }
  // Pide un código nuevo: la sesión ya no existe.
  if (estado === "connecting" && (await pedirQr(instancia).catch(() => null))?.code) await cerrado(db, instancia, 401);
}

/** Un envío falló por desconexión: se revisa sin hacer esperar a nadie. */
export function revisarTrasFallo(db: Db, instancia: string) {
  despues((async () => {
    if (await estadoInstancia(instancia) !== "open") return await revisar(db, instancia);
    // Dice que está en línea pero no manda: si sigue igual al reintentar, se reinicia.
    const e = await anotar(db, instancia, "caida");
    if (e.desde && Date.now() - Date.parse(e.desde) > 90_000) await reiniciar(instancia);
  })());
}

/** Revisión periódica: viaja en la tarea de la cola y solo mira los números que ya tocan. */
export async function revisarNumeros(db: Db) {
  if (!evolutionConfigurado()) return;
  const { data, error } = await db.rpc("wa_qr_por_revisar", { p_limite: 20 });
  if (error) throw new Error(error.message);
  const t = data as { revisar: { conexion_id: string; caida: string | null; desde: string }[]; borrar: string[] };
  await Promise.all([
    ...t.borrar.filter(esQr).map(borrarInstancia),
    ...t.revisar.map(async (n) => {
      await revisar(db, n.conexion_id, n.caida);
      if (!n.caida) await recuperar(db, n.conexion_id, n.desde);
    }).map((p) => p.catch((e) => console.error("Revisar número:", e instanceof Error ? e.message : e))),
  ]);
}
