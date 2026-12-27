import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { Logo } from "@/components/shared/Logo";
import { LEGAL } from "@/config/legal";
import { MARCA } from "@/config/marca";

type Seccion = [titulo: string, ...parrafos: (string | string[])[]];
interface Documento { titulo: string; intro: string; secciones: Seccion[] }

const N = MARCA.nombre;
const RESPONSABLE = LEGAL.titular ? `${LEGAL.titular}${LEGAL.domicilio ? `, con domicilio en ${LEGAL.domicilio},` : ""}` : "Uniline, desarrollador de " + N + ",";

const PRIVACIDAD: Documento = {
  titulo: "Aviso de privacidad",
  intro: `${RESPONSABLE} es responsable de los datos de las personas que usan ${N}. ${N} es un sistema para que las empresas administren sus propios préstamos y su cobranza. No presta dinero ni decide a quién se le presta.`,
  secciones: [
    ["Datos de quien usa el sistema", [
      "Nombre, correo y teléfono, para crear tu cuenta y avisarte.",
      "Tu ubicación, solo cuando registras un cobro o una visita, o cuando abres el mapa. No se sigue tu recorrido en segundo plano.",
      "Las fotos, documentos y notas de voz que tú elijas adjuntar.",
      "Nombre del equipo, identificador para avisos y registro de errores, para que el sistema funcione y sea seguro.",
    ]],
    ["Face ID, Touch ID y huella", `La revisión la hace tu teléfono. ${N} nunca recibe ni guarda tu rostro ni tu huella: solo sabe si el teléfono te reconoció.`],
    ["Datos de los clientes de cada empresa", `Cada empresa registra a sus clientes: identificación, contacto, domicilio, préstamos, pagos y documentos. La empresa es la responsable de esos datos y de tener permiso para usarlos; ${N} los trata por encargo suyo. Si eres cliente de una empresa que usa ${N}, dirígete a ella; si nos escribes a nosotros, le pasamos tu solicitud.`],
    ["Para qué se usan", ["Dar el servicio: préstamos, pagos, rutas, cajas, recibos y reportes.", "Enviar los mensajes y avisos que la empresa configura.", "Proteger las cuentas, corregir errores y dar soporte."], "No vendemos datos, no mostramos publicidad y no seguimos tu actividad en otras apps o sitios."],
    ["Con quién se comparten", "Solo con proveedores necesarios para dar el servicio:", [
      "Supabase y Cloudflare: base de datos, archivos y publicación del sistema.",
      "Meta (WhatsApp) y Hades: envío y recepción de mensajes de WhatsApp.",
      "Stripe: cobros con tarjeta. No guardamos el número de las tarjetas.",
      "Google (Gemini): respuestas del asistente de inteligencia artificial, solo si la empresa lo activa.",
      "Círculo de Crédito: consulta de historial, solo si la empresa la usa y con autorización de la persona consultada.",
      "OpenStreetMap: imágenes de los mapas.",
      "Apple y Google: entrega de los avisos a tu teléfono.",
    ], "También se entregan datos cuando una autoridad lo pide conforme a la ley."],
    ["Asistente de inteligencia artificial", "Cuando una empresa lo activa, los mensajes de la conversación y los datos necesarios para contestar, como saldo y fechas de pago, se envían a Google Gemini para redactar la respuesta. El asistente no aprueba préstamos, no perdona recargos y no cambia saldos. En la app se te pide permiso antes de usar las conversaciones."],
    ["Cuánto tiempo se guardan", `Mientras la cuenta de la empresa esté abierta. Si eliminas tu usuario se borran tu nombre, correo, teléfono, foto y accesos; los pagos y préstamos que registraste se quedan en la empresa sin tus datos personales, porque son su contabilidad.`],
    ["Tus derechos", `Puedes pedir acceso, corrección, cancelación u oposición al uso de tus datos (derechos ARCO), o retirar tu permiso, escribiendo a ${LEGAL.correo} con tu nombre y lo que necesitas. Para eliminar tu usuario entra a Mi cuenta y elige Eliminar mi cuenta.`],
    ["Seguridad", "Los datos viajan cifrados, cada empresa solo ve los suyos y cada persona solo lo que su puesto permite."],
    ["Cambios", "Si este aviso cambia, la nueva versión se publica en esta página con su fecha."],
  ],
};

const TERMINOS: Documento = {
  titulo: "Términos de servicio",
  intro: `Al usar ${N} aceptas estas condiciones. El servicio lo ofrece ${RESPONSABLE.replace(/,$/, "")}.`,
  secciones: [
    ["Qué es el servicio", `${N} es un programa para administrar préstamos y cobranza de una empresa. No somos una entidad financiera, no otorgamos créditos, no recibimos dinero de los clientes de la empresa y no garantizamos que se le pague.`],
    ["Tu cuenta", "Las cuentas son para personas mayores de 18 años que trabajan en una empresa. Cuida tu contraseña y tu equipo: lo que se haga con tu usuario se registra a tu nombre. La empresa decide a quién da acceso y qué puede ver."],
    ["Responsabilidad de la empresa", [
      "Cumplir las leyes de su país sobre préstamos, intereses, cobranza y protección de datos.",
      "Registrar información verdadera y tener permiso para usar los datos de sus clientes.",
      "Cobrar con respeto. No se permite usar el servicio para amenazar, acosar, exhibir o engañar a nadie.",
      "Enviar mensajes de WhatsApp conforme a las reglas de WhatsApp.",
    ]],
    ["Cálculos y sugerencias", "Las calificaciones de riesgo, los montos sugeridos y las respuestas del asistente son apoyos. La decisión siempre es de la empresa."],
    ["Pago del servicio", "El plan, su precio y su renovación se acuerdan con la empresa al contratar. La empresa puede cancelar cuando quiera; la cancelación evita los siguientes cobros."],
    ["Suspensión", "Podemos suspender una cuenta por falta de pago, por un uso ilegal o porque ponga en riesgo a otras personas o al servicio."],
    ["Disponibilidad", "Trabajamos para que el servicio esté siempre disponible, pero puede fallar por mantenimiento o por causas de terceros, como internet o WhatsApp."],
    ["Tus datos", "La información que registras es de tu empresa. Puedes descargar tus reportes y pedir su eliminación al cerrar la cuenta."],
    ["Leyes aplicables", "Estas condiciones se rigen por las leyes de México."],
    ["Contacto", `${LEGAL.correo} y ${LEGAL.telefono}.`],
  ],
};

const SOPORTE: Documento = {
  titulo: "Ayuda y soporte",
  intro: `Escríbenos y dinos el nombre de tu empresa y qué estabas haciendo. Si puedes, manda una captura.`,
  secciones: [
    ["Olvidé mi contraseña", "En la pantalla de entrada toca Olvidé mi contraseña y abre el enlace que llega a tu correo. Si no tienes acceso a ese correo, pide a tu administrador que la cambie."],
    ["No tengo cuenta", `Las cuentas las crea el administrador de cada empresa. Si eres cliente de una empresa que te prestó, comunícate con ella: ${N} no otorga préstamos ni ve tu solicitud.`],
    ["Entrar con Face ID o huella", `Entra una vez con tu contraseña, abre Mi cuenta y activa Entrar con Face ID o con huella. Si cambias el rostro o la huella registrados en tu teléfono, tendrás que activarlo de nuevo.`],
    ["No me llegan avisos", `Toca la campana y actívalos. Si dice que están bloqueados, permítelos en Ajustes de tu teléfono, ${N}, Notificaciones.`],
    ["Eliminar mi cuenta", "Abre Mi cuenta y toca Eliminar mi cuenta. También puedes pedirlo por correo."],
  ],
};

const DOCUMENTOS: Record<string, Documento> = { "/privacidad": PRIVACIDAD, "/terminos": TERMINOS, "/soporte": SOPORTE };

export default function LegalPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const d = DOCUMENTOS[pathname] ?? SOPORTE;
  useEffect(() => {
    const antes = document.title;
    document.title = `${d.titulo} | ${N}`;
    window.scrollTo(0, 0);
    return () => { document.title = antes; };
  }, [d]);
  const volver = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/login"));
  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-1 border-b bg-background px-2">
        <button type="button" onClick={volver} aria-label="Volver" className="flex h-11 w-11 items-center justify-center rounded-xl"><ChevronLeft className="h-6 w-6" /></button>
        <Logo className="h-[22px] w-auto" />
      </header>
      <main className="mx-auto max-w-2xl px-4 pb-[calc(3rem+env(safe-area-inset-bottom))] pt-6">
        <h1 className="text-2xl font-bold tracking-tight">{d.titulo}</h1>
        {d !== SOPORTE && <p className="mt-1 text-[13px] text-muted-foreground">Actualizado el {LEGAL.actualizado}</p>}
        <p className="mt-4 text-[15px] leading-relaxed">{d.intro}</p>
        {d === SOPORTE && (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <a href={`mailto:${LEGAL.correo}`} className="rounded-2xl border bg-card p-4"><span className="block text-[13px] text-muted-foreground">Correo</span><b className="break-all">{LEGAL.correo}</b></a>
            <a href={`tel:+52${LEGAL.telefono.replace(/\D/g, "")}`} className="rounded-2xl border bg-card p-4"><span className="block text-[13px] text-muted-foreground">Teléfono</span><b>{LEGAL.telefono}</b></a>
          </div>
        )}
        <div className="mt-6 space-y-6 rounded-2xl border bg-card p-5">
          {d.secciones.map(([titulo, ...partes]) => (
            <section key={titulo}>
              <h2 className="font-bold">{titulo}</h2>
              {partes.map((p, i) => Array.isArray(p)
                ? <ul key={i} className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed">{p.map((x) => <li key={x}>{x}</li>)}</ul>
                : <p key={i} className="mt-2 text-[15px] leading-relaxed">{p}</p>)}
            </section>
          ))}
        </div>
        <nav className="mt-6 flex flex-wrap gap-x-5 text-sm font-semibold text-primary">
          {Object.entries(DOCUMENTOS).filter(([r]) => r !== pathname).map(([r, x]) => <Link key={r} to={r} className="flex h-11 items-center">{x.titulo}</Link>)}
        </nav>
      </main>
    </div>
  );
}
