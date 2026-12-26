// Convierte el recibo a PNG dentro de la función.
import { initWasm, Resvg } from "npm:@resvg/resvg-wasm@2.6.2";
import { type ReciboDatos, reciboSvg, type TicketConfig } from "./recibo-imagen.ts";
import { INTER, WASM } from "./recibo-recursos.ts";

const abrir = async (b64: string) =>
  new Uint8Array(await new Response(
    new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer());

let motor: Promise<Uint8Array[]> | null = null;
const preparar = () => motor ??= (async () => {
  await initWasm(await abrir(WASM));
  return Promise.all(INTER.map(abrir));
})().catch((e) => { motor = null; throw e; });

export async function reciboPng(d: ReciboDatos, cfg: TicketConfig, logo?: string | null, sitio?: string): Promise<Uint8Array> {
  const fontBuffers = await preparar();
  const r = new Resvg(reciboSvg(d, cfg, logo, sitio).svg, { font: { fontBuffers, defaultFontFamily: "Inter" } });
  try {
    const img = r.render();
    try { return img.asPng(); } finally { img.free(); }
  } finally { r.free(); }
}

/** Logo de la empresa listo para incrustar. Sin logo o con un formato que no se dibuja, va su inicial. */
export async function cargarLogo(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const b = new Uint8Array(await res.arrayBuffer());
    const tipo = b[0] === 0x89 && b[1] === 0x50 ? "png" : b[0] === 0xff && b[1] === 0xd8 ? "jpeg" : null;
    if (!tipo || b.length > 600_000) return null;
    let s = "";
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    return `data:image/${tipo};base64,${btoa(s)}`;
  } catch { return null; }
}
