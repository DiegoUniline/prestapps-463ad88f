import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Código de las Edge Functions (Deno): la ruta va en una variable para que tsc no lo revise con los tipos del navegador.
const base = "../../supabase/functions/_shared/";
const { firmaValida, hades } = await import(/* @vite-ignore */ `${base}hades.ts`);
const { cuerpoMensaje, telefonoCanonico, PLANTILLAS, plantillaAlta } = await import(/* @vite-ignore */ `${base}whatsapp-hades.ts`);
const { AVISOS, CODIGO, correoAviso, llenar, limpio, llenarPropia, plantillaPropia, plantillasSistema, revisarTexto, variablesPropia } = await import(/* @vite-ignore */ `${base}avisos.ts`);

const T = 1_800_000_000;
const firma = (cuerpo: string, secreto: string, t = T) =>
  `t=${t},v1=${createHmac("sha256", secreto).update(`${t}.${cuerpo}`).digest("hex")}`;

describe("firma de los avisos de Hades", () => {
  it("acepta la firma correcta, también con el secreto nuevo durante una rotación", async () => {
    expect(await firmaValida("{}", firma("{}", "b"), ["a", "b"], T + 10)).toBe(true);
  });
  it("rechaza cuerpo cambiado, secreto distinto, aviso viejo y encabezado inválido", async () => {
    expect(await firmaValida("{ }", firma("{}", "a"), ["a"], T)).toBe(false);
    expect(await firmaValida("{}", firma("{}", "x"), ["a"], T)).toBe(false);
    expect(await firmaValida("{}", firma("{}", "a"), ["a"], T + 301)).toBe(false);
    expect(await firmaValida("{}", null, ["a"], T)).toBe(false);
    expect(await firmaValida("{}", firma("{}", ""), [], T)).toBe(false);
  });
});

describe("mensaje de WhatsApp por Hades", () => {
  const m = { telefono: "525551112222", texto: "Hola", plantilla: "finamec_recibo_pago", variables: ["Ana\nLópez", ""] };
  it("con ventana abierta manda texto o archivo", () => {
    expect(cuerpoMensaje("C", m, true, {})).toEqual({ conexion_id: "C", para: "525551112222", texto: "Hola" });
    expect(cuerpoMensaje("C", { ...m, mediaUrl: "https://x/a.pdf", mediaTipo: "file", mediaNombre: "a.pdf" }, true, {}).documento)
      .toEqual({ url: "https://x/a.pdf", nombre: "a.pdf" });
  });
  it("sin ventana usa la plantilla aprobada, con variables que Meta acepta", () => {
    const c = cuerpoMensaje("C", m, false, { finamec_recibo_pago: "APPROVED" });
    expect(c.mensaje.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(["Ana López", "-"]);
  });
  it("sin ventana ni plantilla: error definitivo; plantilla en revisión: se reintenta", () => {
    expect(() => cuerpoMensaje("C", { telefono: "1", texto: "x" }, false, {})).toThrow(expect.objectContaining({ transitorio: false }));
    expect(() => cuerpoMensaje("C", m, false, { finamec_recibo_pago: "PENDING" })).toThrow(expect.objectContaining({ transitorio: true }));
  });
  it("cada plantilla trae un ejemplo por variable", () => {
    for (const nombre of Object.keys(PLANTILLAS)) {
      const { text, example } = plantillaAlta(nombre).components[0];
      expect(new Set(text.match(/\{\{\d+\}\}/g)).size).toBe(example.body_text[0].length);
    }
  });
  it("unifica los celulares de México", () => {
    expect(telefonoCanonico("+521 55 5111 2222")).toBe("525551112222");
  });
});

describe("avisos de FINAMEC a las empresas", () => {
  const a = { id: "1", tipo: "", canal: "whatsapp", clave: "k", empresa: "Mi <b>Empresa</b>", responsable: "Ana López", telefono: "525551112222", correo: "a@b.mx", plan: "Básico", vence: "08/01/2027", fecha: "", total: 1, sola: true,
    datos: { monto: "$999.00 MXN", factura: "FAC-1", proximo: "01/02/2027", motivo: "Fondos", forma: "Tarjeta", plazo: "2 días", cuantos: 3, link: "https://x.mx/p" } };
  it("cada plantilla recibe justo las variables que pide y Meta acepta su forma", () => {
    for (const d of Object.values(AVISOS) as { nombre: string; texto: string; ejemplo: string[]; variables: (x: typeof a) => string[] }[]) {
      const pide = new Set(d.texto.match(/\{\{\d+\}\}/g)).size;
      expect([d.nombre, d.ejemplo.length, d.variables(a).length]).toEqual([d.nombre, pide, pide]);
      expect(d.texto).not.toMatch(/^\{\{|\}\}$|\n{3}/);
      expect(d.texto.length).toBeLessThan(1024);
      expect(llenar(d.texto, d.variables(a))).not.toContain("{{");
    }
    expect(Object.keys(plantillasSistema())).toHaveLength(Object.keys(AVISOS).length + 1);
    expect(plantillasSistema()[CODIGO].category).toBe("AUTHENTICATION");
  });
  it("todos tienen correo, sin dejar pasar HTML de los nombres", () => {
    for (const tipo of Object.keys(AVISOS).filter((t) => t !== "bienvenida" && t !== "dueno_alta")) {
      const c = correoAviso({ ...a, tipo });
      expect(c.asunto).toBeTruthy();
      expect(c.html).not.toContain("<b>Empresa</b>");
      expect(c.html).not.toMatch(/undefined|null|\{\{/);
    }
  });
  it("plantilla propia: numera los datos y los llena con cada empresa", () => {
    const texto = "Hola {nombre}, {empresa} ya puede usar esto. Gracias, {nombre}, por seguir.";
    expect(plantillaPropia({ nombre: "n", categoria: "UTILITY", texto }).components[0]).toEqual({ type: "BODY", text: "Hola {{1}}, {{2}} ya puede usar esto. Gracias, {{3}}, por seguir.", example: { body_text: [["Ana", "Mi Empresa", "Ana"]] } });
    expect(llenarPropia(texto, variablesPropia(texto, { ...a, empresa: "Valle" }))).toBe("Hola Ana, Valle ya puede usar esto. Gracias, Ana, por seguir.");
    expect(plantillaPropia({ nombre: "n", categoria: "UTILITY", texto: "Sin datos aquí" }).components[0].example).toBeUndefined();
  });
  it("plantilla propia: avisa lo que Meta rechazaría", () => {
    expect(revisarTexto("Hola {nombre}, todo listo.")).toBeNull();
    for (const t of ["Hola", "{nombre}, todo listo ya", "Te esperamos, {nombre}.", "Hola {nombre} {empresa} listo", "Hola {apellido}, todo listo", "Hola {{1}}, todo listo", "Hola\n\n\n\ntodo listo"]) expect(revisarTexto(t)).toBeTruthy();
  });
  it("no repite nombres que traen una liga", () => {
    expect(limpio("Gana en premio.com")).toBe("");
    expect(limpio(" Ana  López ")).toBe("Ana López");
  });
});

describe("cliente de Hades", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("AbortSignal", { timeout: () => undefined }); // jsdom no lo trae
    vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "HADES_API_KEY" ? "hk_live_x" : undefined) } });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const respuesta = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it("reintenta fallas pasajeras con la misma clave", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respuesta(502, { error: { codigo: "meta", mensaje: "x" } }))
      .mockResolvedValueOnce(respuesta(200, { data: { ok: 1 } }));
    vi.stubGlobal("fetch", fetchMock);
    const [r] = await Promise.all([hades("/mensajes", { cuerpo: {}, clave: "k1" }), vi.runAllTimersAsync()]);
    expect(r).toEqual({ ok: 1 });
    expect(fetchMock.mock.calls.map((c) => c[1].headers["Idempotency-Key"])).toEqual(["k1", "k1"]);
  });
  it("no repite lo definitivo ni un POST sin clave", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => respuesta(400, { error: { codigo: "datos_invalidos", mensaje: "Falta para" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(hades("/mensajes", { cuerpo: {}, clave: "k" })).rejects.toMatchObject({ message: "Falta para", transitorio: false });
    fetchMock.mockImplementation(async () => respuesta(502, {}));
    await expect(hades("/perfiles", { cuerpo: {} })).rejects.toMatchObject({ transitorio: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

const { leerMensaje } = await import(/* @vite-ignore */ `${base}mensaje-wa.ts`);
describe("mensajes que llegan de WhatsApp", () => {
  it("lee texto, botones, archivos y ubicación", () => {
    expect(leerMensaje({ type: "text", text: { body: "Hola" } })).toEqual({ tipo: "texto", texto: "Hola", archivo: null });
    expect(leerMensaje({ type: "interactive", interactive: { button_reply: { title: "Sí" } } }).texto).toBe("Sí");
    expect(leerMensaje({ type: "image", image: { id: "9", mime_type: "image/jpeg", caption: "Mi pago" } })).toEqual({ tipo: "imagen", texto: "Mi pago", archivo: { id: "9", mime: "image/jpeg", nombre: undefined } });
    expect(leerMensaje({ type: "location", location: { latitude: 19, longitude: -99 } }).texto).toContain("q=19,-99");
  });
  it("ignora reacciones y ediciones, y avisa de lo que no se puede ver", () => {
    expect(leerMensaje({ type: "reaction" })).toBeNull();
    expect(leerMensaje({ type: "edit" })).toBeNull();
    expect(leerMensaje({ type: "unsupported" }).texto).toContain("celular");
  });
});
