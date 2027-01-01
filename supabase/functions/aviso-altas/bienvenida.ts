import { boton, escapar, plantilla } from "../_shared/correo.ts";

/** El nombre lo escribe quien se registra, tal vez con el correo de otra persona: si trae una liga, no se repite. */
const limpio = (t: string | null) => {
  const s = (t ?? "").replace(/\s+/g, " ").trim();
  return s && s.length <= 60 && !/https?:|www\.|\.[a-z]{2,}|[@/\\]/i.test(s) ? s : "";
};
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const PASOS = [
  ["Pon dinero en tu caja", "Ya te creamos la Caja Principal. Solo registra con cuánto empiezas.", "/cajas"],
  ["Crea tu primera ruta", "Agrupa a tus clientes por zona o por día de cobro.", "/rutas"],
  ["Registra a un cliente", "Con su nombre y su WhatsApp es suficiente para empezar.", "/clientes"],
  ["Haz tu primer préstamo", "Elige monto y plazo. FINAMEC calcula las cuotas y las fechas.", "/prestamos/nuevo"],
];

export function bienvenida(a: { empresa: string; responsable: string | null; correo: string | null; vence: string | null }) {
  const nombre = limpio(a.responsable).split(" ")[0], empresa = limpio(a.empresa), [dia, mes] = (a.vence ?? "").split("/").map(Number);
  const limite = dia && MESES[mes - 1] ? `hasta el <b>${dia} de ${MESES[mes - 1]}</b>` : "durante tu prueba";
  const ayuda = `https://wa.me/523171035768?text=${encodeURIComponent("Hola, acabo de registrarme en FINAMEC y quiero ayuda para empezar.")}`;
  return plantilla({
    previo: "Tu primer préstamo en 4 pasos.", etiqueta: "Tu cuenta está lista", titulo: nombre ? `¡Hola, ${escapar(nombre)}!` : "¡Hola!",
    bajada: `${empresa ? `<b>${escapar(empresa)}</b> ya está en FINAMEC.` : "Tu empresa ya está en FINAMEC."} Úsalo gratis ${limite}.`,
    contenido: `<div style="font-size:18px;line-height:25px;font-weight:800;padding-bottom:6px">Tu primer préstamo en 4 pasos</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:22px">${PASOS.map(([t, d, ruta], i) => `<tr><td width="36" valign="top" style="width:36px;padding:14px 14px 14px 0;${i ? "border-top:1px solid #E4E4E7" : ""}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="36" height="36" align="center" valign="middle" bgcolor="#FDE7ED" style="width:36px;height:36px;background:#FDE7ED;border-radius:18px;font-size:16px;line-height:36px;font-weight:800;color:#B80A39">${i + 1}</td></tr></table></td><td valign="top" style="padding:14px 0;${i ? "border-top:1px solid #E4E4E7" : ""}"><a href="https://finamec.com${ruta}" target="_blank" style="font-size:16px;line-height:22px;font-weight:700;color:#161619;text-decoration:none">${t}</a><div style="font-size:14px;line-height:21px;color:#5F5F68">${d}</div></td></tr>`).join("")}</table>
${boton("Entrar a FINAMEC", "https://finamec.com/login")}
<div style="padding:12px 0 22px;text-align:center;font-size:13px;line-height:20px;color:#5F5F68;word-break:break-word">${a.correo ? `Entras con <b style="color:#161619">${escapar(a.correo)}</b> y la contraseña que elegiste.` : "Entras con tu correo y la contraseña que elegiste."}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#F4F4F6" style="background:#F4F4F6;border-radius:16px;padding:20px 18px"><div style="font-size:16px;line-height:22px;font-weight:800">¿Te ayudamos a empezar?</div><div style="padding:4px 0 14px;font-size:14px;line-height:21px;color:#5F5F68">Escríbenos por WhatsApp y lo configuramos contigo.</div>${boton("Pedir ayuda por WhatsApp", ayuda, "#15803D")}</td></tr></table>`,
    pie: "Recibes este correo porque alguien creó una cuenta en finamec.com con esta dirección. Si no fuiste tú, respóndenos y la quitamos.",
  });
}
