// @vitest-environment node
import { createECDH, createDecipheriv, hkdfSync, createPublicKey, verify, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const base = "../../supabase/functions/_shared/";
const { cifrarAviso, firmaVapid, enviarAviso } = await import(/* @vite-ignore */ `${base}webpush.ts`);
const u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

const equipo = () => {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const auth = Buffer.from("0123456789abcdef");
  return { e, auth, destino: { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: e.getPublicKey("base64url"), auth: auth.toString("base64url") } };
};
const vapid = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }) as { x: string; y: string; d: string };

describe("avisos push", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("cifra igual que el ejemplo del RFC 8291", async () => {
    const pub = u("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
    const jwk = { kty: "EC", crv: "P-256", d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", x: Buffer.from(pub.slice(1, 33)).toString("base64url"), y: Buffer.from(pub.slice(33)).toString("base64url") };
    const ec = { name: "ECDH", namedCurve: "P-256" };
    const par = { privateKey: await crypto.subtle.importKey("jwk", jwk, ec, false, ["deriveBits"]), publicKey: await crypto.subtle.importKey("raw", pub, ec, true, []) };
    const r = await cifrarAviso("When I grow up, I want to be a watermelon", {
      endpoint: "", p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg",
    }, { sal: u("DGv6ra1nlYgDCS1FRnbzlw"), par });
    expect(Buffer.from(r).toString("base64url")).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });

  it("solo el equipo lo descifra", async () => {
    const { e, auth, destino } = equipo();
    const b = Buffer.from(await cifrarAviso("Niño pagó $100 ✓", destino));
    const srv = b.subarray(21, 86);
    const h = (s: Uint8Array, k: Uint8Array, i: Uint8Array, n: number) => Buffer.from(hkdfSync("sha256", k, s, i, n));
    const ikm = h(auth, e.computeSecret(srv), Buffer.concat([Buffer.from("WebPush: info\0"), e.getPublicKey(), srv]), 32);
    const d = createDecipheriv("aes-128-gcm", h(b.subarray(0, 16), ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16), h(b.subarray(0, 16), ikm, Buffer.from("Content-Encoding: nonce\0"), 12));
    d.setAuthTag(b.subarray(-16));
    const claro = Buffer.concat([d.update(b.subarray(86, -16)), d.final()]);
    expect(claro.subarray(0, -1).toString()).toBe("Niño pagó $100 ✓");
  });

  it("firma con la llave del servidor", async () => {
    const f = await firmaVapid("https://fcm.googleapis.com/a/b", vapid, "https://ejemplo.mx");
    const [cab, cuerpo, firma] = /t=([^,]+)/.exec(f)![1].split(".");
    const llave = createPublicKey({ key: { kty: "EC", crv: "P-256", x: vapid.x, y: vapid.y }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${cab}.${cuerpo}`), { key: llave, dsaEncoding: "ieee-p1363" }, Buffer.from(firma, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(cuerpo, "base64url").toString()).aud).toBe("https://fcm.googleapis.com");
  });

  it("reintenta lo pasajero, olvida equipos caducos y no llama a otras direcciones", async () => {
    const { destino } = equipo();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const con = (...estados: number[]) => { const f = vi.fn(async () => new Response(null, { status: estados.shift()! })); vi.stubGlobal("fetch", f); return f; };
    let f = con(503, 201);
    expect(await enviarAviso(destino, {}, vapid, "https://x.mx", [0, 0])).toBe("ok");
    expect(f).toHaveBeenCalledTimes(2);
    con(410);
    expect(await enviarAviso(destino, {}, vapid, "https://x.mx", [0, 0])).toBe("caduca");
    f = con(500, 500, 500);
    expect(await enviarAviso(destino, {}, vapid, "https://x.mx", [0, 0])).toBe("falla");
    f = con(403);
    expect(await enviarAviso(destino, {}, vapid, "https://x.mx", [0, 0])).toBe("falla");
    f = con(200);
    expect(await enviarAviso({ ...destino, endpoint: "https://169.254.169.254/x" }, {}, vapid, "https://x.mx")).toBe("caduca");
    expect(f).not.toHaveBeenCalled();
  });
});
