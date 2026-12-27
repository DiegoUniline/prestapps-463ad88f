// @vitest-environment node
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { APNS, enviarApns } from "../../supabase/functions/_shared/apns";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const llave = { kid: "ABCDEFGHIJ", team: "J2AW3GRD29", p8: privateKey.export({ type: "pkcs8", format: "pem" }) as string };
const equipo = APNS + "ab".repeat(32), aviso = { titulo: "Pago", mensaje: "Hola", link: "/pagos", sin_leer: 2 };
afterEach(() => vi.unstubAllGlobals());
const responde = (...r: [number, string?][]) => { const f = vi.fn(async (..._: unknown[]) => { const [s, reason] = r.shift()!; return new Response(reason ? JSON.stringify({ reason }) : null, { status: s }); }); vi.stubGlobal("fetch", f); return f; };

it("manda el aviso firmado para la app", async () => {
  const f = responde([200]);
  expect(await enviarApns(equipo, aviso, llave, [])).toBe("ok");
  const [url, o] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
  expect(url).toBe(equipo);
  expect(o.headers["apns-topic"]).toBe("com.uniline.finamec");
  expect(JSON.parse(o.body)).toEqual({ aps: { alert: { title: "Pago", body: "Hola" }, sound: "default", badge: 2 }, url: "/pagos" });
  const [h, c, s] = o.headers.authorization.slice(7).split(".");
  expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: createPublicKey(privateKey), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
});
it("reintenta fallas pasajeras y olvida equipos que ya no existen", async () => {
  const f = responde([503, "ServiceUnavailable"], [200]);
  expect(await enviarApns(equipo, aviso, llave, [0])).toBe("ok");
  expect(f).toHaveBeenCalledTimes(2);
  responde([410, "Unregistered"]);
  expect(await enviarApns(equipo, aviso, llave, [0])).toBe("caduca");
  responde([403, "InvalidProviderToken"]);
  expect(await enviarApns(equipo, aviso, llave, [0])).toBe("falla");
});
it("sin llave no manda nada, y nunca a otra dirección", async () => {
  const f = responde();
  expect(await enviarApns(equipo, aviso, null)).toBe("falla");
  expect(await enviarApns("https://malo.com/3/device/" + "ab".repeat(32), aviso, llave)).toBe("caduca");
  expect(f).not.toHaveBeenCalled();
});
