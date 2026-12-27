import { beforeEach, describe, expect, it, vi } from "vitest";
import { abrirCandado, cerrarCandado, desbloquear, ligarPin, marcarUso, nombreFace, olvidarPinDeFace, pinConFace, recordar, useFaceId } from "./faceId";

const R = { userId: "u1", email: "ana@x.x", nombre: "Ana Ruiz", credencial: "AQID", passkeyId: "p1", pedir: true };
const secreto = new Uint8Array(32).fill(7).buffer;
const firma = (o: { id?: string; bits?: number; prf?: ArrayBuffer } = {}) => {
  const datos = new Uint8Array(37);
  datos[32] = o.bits ?? 5;
  return { id: o.id ?? "AQID", response: { authenticatorData: datos.buffer }, getClientExtensionResults: () => (o.prf ? { prf: { results: { first: o.prf } } } : {}) };
};
const get = vi.fn();
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); get.mockReset();
  Object.defineProperty(navigator, "credentials", { value: { get }, configurable: true });
  useFaceId.setState({ admite: true, cerrado: false });
  recordar({ ...R });
});

describe("Face ID", () => {
  it("se nombra como lo conoce la persona en su equipo", () => {
    expect(nombreFace("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 844, 5)).toBe("Face ID");
    expect(nombreFace("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 667, 5)).toBe("Touch ID");
    expect(nombreFace("Mozilla/5.0 (Macintosh)", 900, 0)).toBe("Touch ID");
    expect(nombreFace("Mozilla/5.0 (Windows NT 10.0)", 1080, 0)).toBe("Windows Hello");
    expect(nombreFace("Mozilla/5.0 (Linux; Android 14)", 900, 5)).toBe("rostro o huella");
  });
  it("solo abre si el teléfono comprobó a la persona con la misma llave", async () => {
    get.mockResolvedValueOnce(firma());
    expect(await desbloquear()).toEqual({ secreto: null });
    get.mockResolvedValueOnce(firma({ bits: 1 }));
    expect(await desbloquear()).toBeNull();
    get.mockResolvedValueOnce(firma({ id: "otra" }));
    expect(await desbloquear()).toBeNull();
    get.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    expect(await desbloquear()).toBeNull();
    expect(get.mock.calls[0][0].publicKey.userVerification).toBe("required");
  });
  it("el candado cierra solo si la persona lo pide al abrir", () => {
    cerrarCandado();
    expect(useFaceId.getState().cerrado).toBe(true);
    marcarUso(); // cerrado: no cuenta como uso
    expect(sessionStorage.length).toBe(0);
    abrirCandado();
    expect(useFaceId.getState().cerrado).toBe(false);
    recordar({ ...R, pedir: false });
    cerrarCandado();
    expect(useFaceId.getState().cerrado).toBe(false);
  });
  it("guarda el PIN cifrado y solo lo entrega con el secreto del chip", async () => {
    get.mockResolvedValueOnce(firma({ prf: secreto }));
    await ligarPin("u1", "482913");
    expect(localStorage.getItem("finamec-face")).not.toContain("482913");
    get.mockResolvedValueOnce(firma({ prf: secreto }));
    expect(await pinConFace()).toBe("482913");
    get.mockResolvedValueOnce(firma({ prf: new Uint8Array(32).buffer }));
    expect(await pinConFace()).toBeNull();
    expect(useFaceId.getState().recordada?.pin).toBeUndefined();
  });
  it("no liga el PIN de otra persona ni insiste si no se puede", async () => {
    await ligarPin("u2", "482913");
    expect(get).not.toHaveBeenCalled();
    get.mockResolvedValueOnce(firma());
    await ligarPin("u1", "482913");
    expect(useFaceId.getState().recordada?.pin).toBe(false);
    await ligarPin("u1", "482913");
    expect(get).toHaveBeenCalledTimes(1);
    olvidarPinDeFace();
    expect(useFaceId.getState().recordada?.pin).toBe(false);
  });
});
