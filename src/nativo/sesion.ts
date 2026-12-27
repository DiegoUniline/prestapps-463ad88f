import type { Puente } from "@/lib/puente";
import { Boveda } from "./plugins";

/**
 * La sesión se lee del llavero antes de abrir la app y se trabaja en memoria (supabase-js la consulta a cada rato).
 * Con Face ID o huella queda protegida: al abrir desde cero no hay sesión hasta que el teléfono reconoce a la persona.
 */
const SESION = "sesion", PIN = "pin";
const esSesion = (clave: string) => clave.endsWith("-auth-token");
let valor: string | null = null;

const anotar = (e: unknown) => console.error("app: llavero", e);
/** Una escritura a la vez: la última es la que queda. */
let fila: Promise<unknown> = Promise.resolve();
const enFila = (f: () => Promise<void>) => { const p = fila.then(f); fila = p.catch(anotar); return p; };

const deQuien = (v: string | null) => { try { return (JSON.parse(v ?? "null") as { user?: { id?: string } } | null)?.user?.id ?? null; } catch { return null; } };
/** Lo recuerda src/lib/faceId.ts. */
const recordada = () => { try { return JSON.parse(localStorage.getItem("finamec-face") || "null") as { userId: string; pedir: boolean } | null; } catch { return null; } };
const conFace = (v: string | null) => { const r = recordada(); return !!r && !!v && r.userId === deQuien(v) ? r : null; };

/** Con el teléfono bloqueado el llavero no deja guardar: se repite al volver. */
let falto: { v: string; fuera: boolean } | null = null;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !falto) return;
  const { v, fuera } = falto;
  void enFila(() => escribir(v, fuera)).catch(() => {});
});

async function escribir(v: string, fuera = false) {
  falto = { v, fuera };
  const face = conFace(v);
  if (face) await Boveda.guardar({ clave: SESION, valor: v, protegido: true });
  if (fuera || face?.pedir) await Boveda.borrar({ clave: SESION, protegido: false });
  else await Boveda.guardar({ clave: SESION, valor: v, protegido: false });
  falto = null;
}

export async function cargarSesion() {
  valor = (await Boveda.leer({ clave: SESION }).catch((e) => { anotar(e); return { valor: null }; })).valor;
}

export const sesion: Puente["sesion"] = {
  getItem: (clave) => (esSesion(clave) ? valor : localStorage.getItem(clave)),
  setItem(clave, v) {
    if (!esSesion(clave)) { localStorage.setItem(clave, v); return; }
    if (v === valor) return;
    valor = v;
    void enFila(() => escribir(v)).catch(() => {});
  },
  // El servidor ya no la acepta, o la persona cerró sesión del todo: tampoco sirve la protegida.
  removeItem(clave) {
    if (!esSesion(clave)) { localStorage.removeItem(clave); return; }
    const suya = !!conFace(valor);
    valor = null;
    falto = null;
    void enFila(async () => {
      await Boveda.borrar({ clave: SESION, protegido: false });
      if (suya) await Boveda.borrar({ clave: SESION, protegido: true });
    }).catch(() => {});
  },
  acomodar: () => { const v = valor; return v ? enFila(() => escribir(v)) : Promise.resolve(); },
  soltar() {
    const v = valor;
    valor = null;
    return v ? enFila(() => escribir(v, true)) : Promise.resolve();
  },
};

const MOTIVOS = ["cancelada", "bloqueada", "sin_registrar", "sin_permiso", "no_reconocida"] as const;
const motivoDe = (c: unknown) => MOTIVOS.find((m) => m === c) ?? "fallo";

const NOMBRES = { face: "Face ID", touch: "Touch ID", huella: "huella", rostro: "rostro", ninguna: "Face ID" } as const;

export const face: Puente["face"] = {
  async disponible() {
    const { tipo, motivo } = await Boveda.disponible();
    return { nombre: NOMBRES[tipo], motivo: tipo === "ninguna" ? "sin_registrar" : motivo ? motivoDe(motivo) : "" };
  },
  async abrir() {
    try {
      await fila;
      const { valores } = await Boveda.leerProtegido({ claves: [SESION, PIN] });
      return { sesion: valores[SESION] ?? null, pin: valores[PIN] ?? null };
    } catch (e) {
      return { motivo: motivoDe((e as { code?: string } | null)?.code) };
    }
  },
  guardarPin: (pin) => enFila(() => (pin ? Boveda.guardar({ clave: PIN, valor: pin, protegido: true }) : Boveda.borrar({ clave: PIN, protegido: true }))),
  olvidar: () => enFila(async () => {
    await Boveda.borrar({ clave: SESION, protegido: true });
    await Boveda.borrar({ clave: PIN, protegido: true });
  }),
};
