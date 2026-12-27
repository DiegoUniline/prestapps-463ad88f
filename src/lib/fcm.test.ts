// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enviarFcm, FCM } from "../../supabase/functions/_shared/fcm";

const llave = { project_id: "finamec", client_email: "a@b.iam", private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
const token = "cAbC_1-x:APA91b" + "Zz9".repeat(40);
const aviso = { titulo: "Pago", mensaje: "Recibido", link: "/pagos", sin_leer: 3 };
const responder = (...r: [number, unknown][]) => {
  const f = vi.fn(async (url: string, _o: RequestInit) => {
    if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }));
    const [status, cuerpo] = r.length > 1 ? r.shift()! : r[0];
    return new Response(JSON.stringify(cuerpo), { status });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("avisos de Android", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("lo manda al proyecto con la pantalla que abre", async () => {
    const f = responder([200, {}]);
    expect(await enviarFcm(FCM + token, aviso, llave)).toBe("ok");
    const [url, o] = f.mock.calls.at(-1)!;
    expect(url).toBe(`${FCM}projects/finamec/messages:send`);
    expect(JSON.parse(String(o.body)).message).toMatchObject({ token, data: { url: "/pagos" }, android: { notification: { channel_id: "avisos" } } });
  });
  it("una dirección ajena no recibe nada y una app desinstalada caduca", async () => {
    const f = responder([404, { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }]);
    expect(await enviarFcm("https://otro.com/x", aviso, llave)).toBe("caduca");
    expect(f).not.toHaveBeenCalled();
    expect(await enviarFcm(FCM + token, aviso, llave)).toBe("caduca");
  });
  it("reintenta lo pasajero y no insiste en lo demás", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    responder([503, {}], [200, {}]);
    expect(await enviarFcm(FCM + token, aviso, llave, [0, 0])).toBe("ok");
    responder([403, { error: { status: "PERMISSION_DENIED" } }]);
    expect(await enviarFcm(FCM + token, aviso, llave, [0, 0])).toBe("falla");
  });
});
