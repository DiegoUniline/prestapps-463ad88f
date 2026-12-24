/** Miniatura (128 px) de una foto de cliente, para listas. La foto completa muestra el pagaré y debe leerse. */
export function miniatura(url: string): string {
  return url.replace("/empresa-assets/clientes/", "/empresa-assets/mini/");
}

/**
 * Convierte una foto a WebP (máx. `lado` px por lado). Safari no codifica WebP desde canvas,
 * así que ahí se usa un codificador WASM que solo se descarga cuando hace falta.
 */
export async function comprimirImagen(file: File, lado = 1600, calidad = 0.6): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * escala));
  canvas.height = Math.max(1, Math.round(bmp.height * escala));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo procesar la imagen");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", calidad));
  if (blob?.type === "image/webp") return blob;
  const { default: encode } = await import("@jsquash/webp/encode");
  const buf = await encode(ctx.getImageData(0, 0, canvas.width, canvas.height), { quality: calidad * 100 });
  return new Blob([buf], { type: "image/webp" });
}
