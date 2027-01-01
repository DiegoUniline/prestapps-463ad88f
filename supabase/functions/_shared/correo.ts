// Correos internos al dueño de la plataforma, por Resend. El destinatario va en el secreto CORREO_PARA.
const secreto = (n: string) => (Deno.env.get(n) || "").trim();

/** false = faltan secretos. */
export const hayCorreo = () => !!(secreto("RESEND_API_KEY") && secreto("CORREO_PARA"));

/** Resend no repite el mismo id durante 24 horas. Lanza si no salió. */
export async function enviarCorreo(id: string, asunto: string, html: string) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${secreto("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": id },
    body: JSON.stringify({ from: secreto("CORREO_DE") || "FINAMEC <avisos@finamec.com>", to: [secreto("CORREO_PARA")], subject: asunto, html }),
    signal: AbortSignal.timeout(20000),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.id) throw new Error(d?.message || `Resend contestó ${r.status}`);
}

export const escapar = (t: unknown) => String(t ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
