// Correos por Resend. Sin destinatario van al dueño de la plataforma (secreto CORREO_PARA).
const secreto = (n: string) => (Deno.env.get(n) || "").trim();

/** false = faltan secretos. */
export const hayCorreo = () => !!(secreto("RESEND_API_KEY") && secreto("CORREO_PARA"));

/** Resend no repite el mismo id durante 24 horas. Lanza si no salió. */
export async function enviarCorreo(id: string, asunto: string, html: string, para?: string) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${secreto("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": id },
    body: JSON.stringify({ from: secreto("CORREO_DE") || "FINAMEC <avisos@finamec.com>", to: [para || secreto("CORREO_PARA")], ...(para && { reply_to: "soporte@uniline.mx" }), subject: asunto, html }),
    signal: AbortSignal.timeout(20000),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.id) throw new Error(d?.message || `Resend contestó ${r.status}`);
}

export const escapar = (t: unknown) => String(t ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FUENTE = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Botón que también se ve bien en Outlook. El texto y la liga llegan ya escapados. */
export const boton = (texto: string, liga: string, fondo = "#D90D45", color = "#ffffff") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${fondo}" style="background:${fondo};border-radius:12px"><a href="${liga}" target="_blank" style="display:block;padding:15px 10px;${FUENTE};font-size:15px;line-height:20px;font-weight:700;color:${color};text-decoration:none;border-radius:12px">${texto}</a></td></tr></table>`;

/** Marco de todos los correos: logo, portada rosa, contenido y pie. Recibe HTML ya escapado. */
export const plantilla = (c: { previo: string; etiqueta: string; titulo: string; bajada: string; contenido: string; pie: string }) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>FINAMEC</title></head>
<body style="margin:0;padding:0;background:#F4F4F6;-webkit-text-size-adjust:100%"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${c.previo}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F4F6" style="background:#F4F4F6"><tr><td align="center" style="padding:28px 12px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;${FUENTE};color:#161619">
<tr><td style="padding:0 8px 20px"><a href="https://finamec.com" target="_blank"><img src="https://finamec.com/marca/logo.png" width="148" alt="FINAMEC" style="display:block;border:0;width:148px;height:auto;font-size:22px;font-weight:800;color:#161619"></a></td></tr>
<tr><td bgcolor="#D90D45" style="background:#D90D45;background-image:linear-gradient(135deg,#ED1450 0%,#B80A39 100%);border-radius:22px 22px 0 0;padding:34px 28px 32px;color:#ffffff">
<div style="font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#ffffff">${c.etiqueta}</div>
<div style="padding-top:10px;font-size:34px;line-height:40px;font-weight:800;letter-spacing:-0.6px;color:#ffffff;word-break:break-word">${c.titulo}</div>
<div style="padding-top:10px;font-size:16px;line-height:24px;color:#ffffff">${c.bajada}</div></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:0 0 22px 22px;padding:26px 28px 30px;font-size:15px;line-height:23px;color:#161619">${c.contenido}</td></tr>
<tr><td align="center" style="padding:22px 20px 0;font-size:12px;line-height:19px;color:#5F5F68">${c.pie}<br>FINAMEC · Crédito y cobranza inteligente</td></tr>
</table></td></tr></table></body></html>`;
