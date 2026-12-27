import { puente } from "@/lib/puente";
import { esIos, estaInstalada } from "@/lib/pwa";

/** Guarda un archivo. En la app instalada del iPhone, que no tiene descargas, abre la hoja de compartir. */
export async function guardarArchivo(datos: Blob, nombre: string): Promise<void> {
  const app = puente();
  if (app) return app.compartir(datos, nombre);
  if (esIos && estaInstalada()) {
    const files = [new File([datos], nombre, { type: datos.type.split(";")[0] })];
    if (navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return; // la persona la cerró
      }
    }
  }
  const url = URL.createObjectURL(datos);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const guardarPdf = (doc: { output(tipo: "blob"): Blob }, nombre: string) => guardarArchivo(doc.output("blob"), nombre);

/** Abre un enlace. Teléfono y mensajes van directo a su app; si el sistema impide la ventana nueva, usa la actual. */
export function abrirEnlace(url: string) {
  if (/^(tel|sms|mailto):/i.test(url)) { window.location.href = url; return; }
  const v = window.open(url, "_blank");
  if (v) v.opener = null;
  else window.location.href = url;
}
