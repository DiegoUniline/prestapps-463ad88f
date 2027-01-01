// Correos internos por el Apps Script de la cuenta de Google del dueño. El destinatario está fijo en el script: aquí no se elige.

/** false = falta configurarlo en los secretos. */
export const hayCorreo = () => !!(Deno.env.get("CORREO_URL") && Deno.env.get("CORREO_CLAVE"));

/** El mismo id no se manda dos veces. Lanza si no salió. */
export async function enviarCorreo(id: string, asunto: string, html: string) {
  const r = await fetch(Deno.env.get("CORREO_URL")!, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clave: Deno.env.get("CORREO_CLAVE"), id, asunto, html }),
    signal: AbortSignal.timeout(30000),
  });
  // Google contesta 200 con una página aunque el script falle: solo cuenta su propio "ok".
  const d = await r.json().catch(() => null);
  if (!d?.ok) throw new Error(d?.error || `El script de correo contestó ${r.status}`);
}

export const escapar = (t: unknown) => String(t ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
