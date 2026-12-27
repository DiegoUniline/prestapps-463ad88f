import { beforeEach, describe, expect, it, vi } from "vitest";

const { llavero, Boveda } = vi.hoisted(() => {
  const llavero = new Map<string, string>();
  const k = (o: { clave: string; protegido?: boolean }) => `${o.protegido ? "p" : "e"}:${o.clave}`;
  return {
    llavero,
    Boveda: {
      guardar: vi.fn(async (o: { clave: string; valor: string; protegido: boolean }) => { llavero.set(k(o), o.valor); }),
      leer: vi.fn(async (o: { clave: string }) => ({ valor: llavero.get(k(o)) ?? null })),
      leerProtegido: vi.fn(async (o: { claves: string[] }) => ({ valores: Object.fromEntries(o.claves.flatMap((c) => (llavero.has(`p:${c}`) ? [[c, llavero.get(`p:${c}`)!]] : []))) })),
      borrar: vi.fn(async (o: { clave: string; protegido: boolean }) => { llavero.delete(k(o)); }),
    },
  };
});
vi.mock("./plugins", () => ({ Boveda, Marco: {} }));
import { cargarSesion, face, sesion } from "./sesion";

const CLAVE = "sb-x-auth-token", de = (id: string, n = 1) => JSON.stringify({ user: { id }, n });
const recordar = (userId: string, pedir = true) => localStorage.setItem("finamec-face", JSON.stringify({ userId, pedir }));

describe("sesión en el llavero", () => {
  beforeEach(async () => { sesion.removeItem(CLAVE); await face.olvidar(); llavero.clear(); localStorage.clear(); });

  it("sin Face ID se recuerda y nunca toca el almacén del navegador", async () => {
    sesion.setItem(CLAVE, de("a"));
    await sesion.acomodar();
    expect(llavero.get("e:sesion")).toBe(de("a"));
    expect(localStorage.length).toBe(0);
    await cargarSesion();
    expect(sesion.getItem(CLAVE)).toBe(de("a"));
  });

  it("con Face ID al abrir solo queda la protegida, y se actualiza al renovarse", async () => {
    recordar("a");
    sesion.setItem(CLAVE, de("a"));
    sesion.setItem(CLAVE, de("a", 2));
    await sesion.acomodar();
    expect([...llavero]).toEqual([["p:sesion", de("a", 2)]]);
    await cargarSesion();
    expect(sesion.getItem(CLAVE)).toBeNull();
    expect(await face.abrir()).toEqual({ sesion: de("a", 2), pin: null });
  });

  it("cerrar sesión con Face ID la guarda para la próxima entrada", async () => {
    recordar("a", false);
    sesion.setItem(CLAVE, de("a"));
    await sesion.soltar();
    expect(sesion.getItem(CLAVE)).toBeNull();
    expect([...llavero.keys()]).toEqual(["p:sesion"]);
  });

  it("si el servidor la rechaza, la protegida tampoco sirve", async () => {
    recordar("a");
    sesion.setItem(CLAVE, de("a"));
    sesion.removeItem(CLAVE);
    await face.olvidar();
    expect(llavero.size).toBe(0);
  });

  it("otra persona que entra no toca la sesión protegida de la primera", async () => {
    recordar("a");
    sesion.setItem(CLAVE, de("a"));
    await sesion.soltar();
    sesion.setItem(CLAVE, de("b"));
    await sesion.acomodar();
    sesion.removeItem(CLAVE);
    expect((await face.abrir() as { sesion: string }).sesion).toBe(de("a"));
  });

  it("explica por qué no se pudo", async () => {
    Boveda.leerProtegido.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "cancelada" }));
    expect(await face.abrir()).toEqual({ motivo: "cancelada" });
    Boveda.leerProtegido.mockRejectedValueOnce(new Error("x"));
    expect(await face.abrir()).toEqual({ motivo: "fallo" });
  });

  it("si el iPhone estaba bloqueado, la guarda al volver", async () => {
    Boveda.guardar.mockRejectedValueOnce(new Error("bloqueado"));
    sesion.setItem(CLAVE, de("a"));
    await new Promise((r) => setTimeout(r, 5));
    expect(llavero.size).toBe(0);
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 5));
    expect(llavero.get("e:sesion")).toBe(de("a"));
  });
});
