import { describe, expect, it } from "vitest";
import { accion, clientesDelCierre, porQue, proponer, type ClienteCierre, type PersonaCierre } from "./cierre";
import type { ParadaHoy } from "./supervision";

const persona = (id: string, x: Partial<PersonaCierre> = {}): PersonaCierre => ({ id, nombre: `${id} Pérez`, activo: true, caja: "abierta", ultimo: "2026-12-27T22:10:00Z", punto: null, visitas: 5, atendidos: 5, cobrado: 0, cerro: null, ...x });
const cliente = (clave: string, x: Partial<ClienteCierre> = {}) => ({ clave, id: clave, clienteId: clave, cliente: clave, cobradorId: "Luis", estado: "falta", lat: 19.4, lng: -99.1, promesa: null, cerca: null, horaPago: null, encargo: null, ...x }) as ClienteCierre;
const tarde4 = new Date("2026-12-27T22:30:00Z"), noche = new Date("2026-12-28T02:00:00Z");

describe("cierre del día", () => {
  it("junta los créditos del cliente y toma lo decidido por el servidor", () => {
    const parada = { id: "p1", clienteId: "c1", cliente: "Ana", cobradorId: "Luis", debe: 100, saldo: 100, vencidas: 0, cobradoHoy: 0, recuperado: 0, visita: null, promesa: null, atraso: 0 } as ParadaHoy;
    const [c] = clientesDelCierre({ paradas: [parada, { ...parada, id: "p2" }], extras: [{ id: "c1", estado: "reasignado", cobradorId: "Marta", encargo: { aId: "Marta", a: "Marta", dia: "2026-12-27", motivo: null }, cerca: null, hora: null }] });
    expect([c.debe, c.estado, c.cobradorId]).toEqual([200, "reasignado", "Marta"]);
  });
  it("explica por qué nadie lo atendió", () => {
    const eq = [persona("Luis"), persona("Marta", { caja: "cerrada", cerro: "2026-12-27T23:30:00Z" }), persona("Jorge", { ultimo: null, caja: null })];
    expect(porQue(cliente("a", { cobradorId: null }), eq)).toBe("Nadie lo tiene asignado.");
    expect(porQue(cliente("a", { cerca: { metros: 92, hora: "2026-12-27T22:12:00Z" } }), eq)).toBe("Luis registró algo a 90 metros a las 16:12 y no lo visitó.");
    expect(porQue(cliente("a", { cobradorId: "Marta" }), eq)).toBe("Marta cerró su caja a las 17:30 sin visitarlo.");
    expect(porQue(cliente("a", { cobradorId: "Jorge", horaPago: 18 }), eq)).toBe("Jorge no ha registrado nada hoy. Suele pagar de 6 a 8 pm.");
    expect(porQue(cliente("a"), eq)).toContain("sigue en ruta");
  });
  it("regresa a su cobrador si sigue en la calle", () => {
    const [d] = proponer([cliente("a")], [persona("Luis"), persona("Marta")], tarde4);
    expect(d).toMatchObject({ a: "Luis", manana: false, fijo: false });
    expect(accion(d, { cobradorId: "Luis" }, [persona("Luis")])).toBe("Regresar a Luis hoy");
  });
  it("manda al más cercano si su cobrador ya cerró", () => {
    const eq = [persona("Luis", { caja: "cerrada", cerro: "2026-12-27T22:00:00Z" }), persona("Lejos", { punto: { lat: 19.6, lng: -99.1, hora: "" } }), persona("Cerca", { punto: { lat: 19.401, lng: -99.1, hora: "" } })];
    expect(proponer([cliente("a")], eq, tarde4)[0]).toMatchObject({ a: "Cerca", manana: false });
  });
  it("reparte a los que nadie tiene y los deja fijos", () => {
    const r = proponer(["a", "b", "c", "d"].map((x) => cliente(x, { cobradorId: null, lat: null, lng: null })), [persona("Luis"), persona("Marta")], tarde4);
    expect(r.map((x) => x.a).sort()).toEqual(["Luis", "Luis", "Marta", "Marta"]);
    expect(r.every((x) => x.fijo)).toBe(true);
  });
  it("de noche, o si todos cerraron, queda para mañana", () => {
    const cerro = { caja: "cerrada" as const, cerro: "2026-12-27T22:00:00Z" };
    expect(proponer([cliente("a")], [persona("Luis")], noche)[0]).toMatchObject({ a: "Luis", manana: true });
    expect(proponer([cliente("a")], [persona("Luis", cerro), persona("Marta", cerro)], tarde4)[0]).toMatchObject({ a: "Luis", manana: true });
    expect(proponer([cliente("a")], [persona("Luis", { activo: false })], tarde4)[0].a).toBeNull();
  });
});
