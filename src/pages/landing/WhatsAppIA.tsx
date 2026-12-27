import { useState } from "react";
import {
  ArrowRight, Banknote, Bot, CalendarCheck, Check, CheckCheck, FileText, Hand, HandCoins, LockKeyhole, MessageCircle,
  Mic, Search, StickyNote, UserRoundPlus, Users, UsersRound, type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { MARCA } from "@/config/marca";
import { Reveal } from "./Reveal";

const VENTAS = `https://wa.me/523171035768?text=${encodeURIComponent(`Hola, quiero ver el WhatsApp con agentes de IA de ${MARCA.nombre}`)}`;

/* ── Panel de WhatsApp ── */
const CHATS = [
  { i: "MP", nombre: "María Pérez", texto: "Claro, paso hoy a las 5", hora: "10:42", tag: "Promesa hoy", tono: "is-green", activo: true },
  { i: "JR", nombre: "Juan Ramírez", texto: "¿Cuánto me falta para liquidar?", hora: "10:38", tag: "IA contestando", tono: "is-ai", nuevo: true },
  { i: "LC", nombre: "Laura Campos", texto: "Ya deposité, le mando el recibo", hora: "10:21", tag: "Espera persona", tono: "is-amber", nuevo: true },
  { i: "RS", nombre: "Raúl Soto", texto: "Recibo enviado", hora: "9:57", tag: "Buen pagador", tono: "is-blue" },
];
const DEL_PANEL: { icono: LucideIcon; titulo: string; texto: string }[] = [
  { icono: UsersRound, titulo: "Un número por cobrador", texto: "Conecta el de la oficina y el de cada ruta. Cada quien ve sus chats; tú los ves todos." },
  { icono: HandCoins, titulo: "Cobra sin salir del chat", texto: "Registra el pago, la promesa o un nuevo préstamo al lado de la conversación." },
  { icono: FileText, titulo: "Recibos y avisos solos", texto: "El cliente recibe su comprobante al pagar y su recordatorio antes de que venza." },
  { icono: StickyNote, titulo: "Tu equipo, coordinado", texto: "Notas internas, etiquetas, respuestas rápidas y mensajes programados." },
];

export function PanelWhatsApp() {
  return (
    <section id="whatsapp" className="landing-section landing-wa-section">
      <div className="landing-container">
        <Reveal className="landing-section-heading landing-section-heading-split">
          <div><span className="landing-section-label">WhatsApp integrado</span><h2>Todos tus chats, <em>junto a lo que te deben.</em></h2></div>
          <p>Deja de perseguir conversaciones en cinco celulares. En {MARCA.nombre} contestas viendo el saldo, el atraso y las promesas de quien te escribe.</p>
        </Reveal>

        <Reveal className="landing-inbox">
          <div className="landing-inbox-list" aria-hidden="true">
            <div className="landing-inbox-title"><strong>Conversaciones</strong><b>24</b></div>
            <div className="landing-inbox-search"><Search /> Buscar por nombre o mensaje</div>
            <div className="landing-inbox-tabs"><span className="is-active">Todas</span><span>Mías</span><span>Sin asignar</span><span>IA</span></div>
            {CHATS.map((c) => (
              <div key={c.i} className={`landing-inbox-row ${c.activo ? "is-active" : ""}`}>
                <i>{c.i}</i>
                <div><p><strong>{c.nombre}</strong><time>{c.hora}</time></p><p><span>{c.texto}</span>{c.nuevo && <u />}</p><em className={c.tono}>{c.tag}</em></div>
              </div>
            ))}
          </div>
          <div className="landing-inbox-chat" role="img" aria-label="Ejemplo de una conversación con una clienta que promete pagar hoy">
            <div className="landing-inbox-head"><i>MP</i><div><strong>María Pérez</strong><small>Ruta Norte · Atiende Jorge</small></div><span><Banknote /> Cobrar</span><span><CalendarCheck /> Promesa</span></div>
            <div className="landing-inbox-body">
              <p className="is-in">Buenos días, ¿hoy me toca pagar?<small>10:36</small></p>
              <p className="is-out">Hola, María. Sí, hoy vence tu cuota de <b>$1,250.00</b>.<small>10:38 <CheckCheck /></small></p>
              <p className="is-note"><StickyNote /> <span><b>Nota interna</b> Siempre cumple, paga por la tarde.</span></p>
              <p className="is-in">Claro, paso hoy a las 5<small>10:42</small></p>
            </div>
            <div className="landing-inbox-write"><span>Escribe un mensaje</span><i><Mic /></i></div>
          </div>
          <div className="landing-inbox-client" aria-hidden="true">
            <i>MP</i><strong>María Pérez</strong><small>Cliente desde 2024</small>
            <dl><div><dt>Debe hoy</dt><dd className="is-red">$1,250</dd></div><div><dt>Saldo total</dt><dd>$8,750</dd></div><div><dt>Cuotas pagadas</dt><dd>5 de 12</dd></div><div><dt>Último pago</dt><dd>$1,250</dd></div></dl>
          </div>
        </Reveal>

        <div className="landing-wa-grid">
          {DEL_PANEL.map((x, i) => (
            <Reveal className="landing-wa-item" delay={i * 70} key={x.titulo}><span><x.icono /></span><h3>{x.titulo}</h3><p>{x.texto}</p></Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Agentes de IA ── */
interface Agente { id: string; icono: LucideIcon; para: string; frase: string; quien: string; chat: { yo?: boolean; texto: string }[]; hace: string[]; pase?: string }
const AGENTES: Agente[] = [
  {
    id: "clientes", icono: MessageCircle, para: "Para tus clientes", quien: "Cliente",
    frase: "Responde cuánto deben, a cualquier hora.",
    chat: [
      { texto: "¿Cuánto debo y cuándo me toca?" },
      { yo: true, texto: "Hola, Juan. Hoy debes *$1,250.00* y tu siguiente cuota es el 8 de enero. Tu saldo total es de *$6,400.00*." },
      { texto: "¿Me puedes quitar el recargo?" },
      { yo: true, texto: "Eso lo revisa una persona del equipo. Ya le avisé y te contesta por aquí." },
    ],
    hace: ["Saldo, atraso, cuotas y próxima fecha", "Últimos pagos y su recibo", "Pasa el chat a una persona con una respuesta sugerida"],
    pase: "Pide que le quiten un recargo",
  },
  {
    id: "equipo", icono: Users, para: "Para tu equipo", quien: "Tú o tus cobradores",
    frase: "Pregúntale a tu cartera como a un compañero.",
    chat: [
      { texto: "¿Cómo vamos hoy?" },
      { yo: true, texto: "Llevan cobrados *$33,420* de *$42,850* (78%). Faltan 9 clientes." },
      { texto: "¿A quién le puedo volver a prestar?" },
      { yo: true, texto: "Hay 3 con buena calificación y sin atrasos:\n• Raúl Soto\n• Ana Ruiz\n• Pedro Gil" },
    ],
    hace: ["Cobrado del día y avance por cobrador", "Quién debe, quién falta por visitar y qué promesas vencen", "Clientes listos para otro crédito"],
  },
  {
    id: "nuevos", icono: UserRoundPlus, para: "Para quien pide un préstamo", quien: "Número nuevo",
    frase: "Atiende al interesado y te lo entrega listo.",
    chat: [
      { texto: "Hola, ¿qué necesito para un préstamo?" },
      { yo: true, texto: "¡Hola! Te ayudo. ¿Me das tu nombre completo, tu colonia y cuánto necesitas?" },
      { texto: "Rosa Díaz, colonia Centro, unos $8,000" },
      { yo: true, texto: "Gracias, Rosa. Ya le pasé tus datos a un asesor y te contesta por aquí." },
    ],
    hace: ["Contesta requisitos y horarios que tú le escribes", "Pide nombre, colonia y monto", "Nunca promete una aprobación"],
    pase: "Quiere un préstamo de $8,000",
  },
];
const LIMITES = ["Quitar recargos", "Aprobar préstamos", "Registrar o cambiar pagos", "Dar datos a números desconocidos"];

const Negritas = ({ children }: { children: string }) => <>{children.split(/\*([^*]+)\*/).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}</>;

export function AgentesIA() {
  const [a, setA] = useState(AGENTES[0]);
  return (
    <section id="agentes" className="landing-section landing-ai-section">
      <div className="landing-ai-glow" aria-hidden="true" />
      <div className="landing-container">
        <Reveal className="landing-section-heading landing-section-heading-center is-light">
          <span className="landing-section-label">Agentes de IA</span>
          <h2>Contesta tu WhatsApp <em>mientras tú cobras.</em></h2>
          <p>El agente consulta tu cartera en ese momento y responde con el dato real. Cuando hace falta una persona, te avisa.</p>
        </Reveal>

        <div className="landing-ai-grid">
          <div className="landing-ai-tabs" role="tablist" aria-label="Agentes de IA">
            {AGENTES.map((x) => (
              <button key={x.id} type="button" role="tab" id={`agente-${x.id}`} aria-controls="agente-panel" aria-selected={a.id === x.id} className={a.id === x.id ? "is-active" : ""} onClick={() => setA(x)}>
                <span><x.icono /></span><div><strong>{x.para}</strong><small>{x.frase}</small></div>
              </button>
            ))}
          </div>

          <div id="agente-panel" role="tabpanel" aria-labelledby={`agente-${a.id}`} className="landing-ai-panel">
            <div className="landing-ai-phone">
              <div className="landing-ai-phone-head"><i><Bot /></i><div><strong>Sofía · Agente de IA</strong><small>{a.quien}</small></div></div>
              <div className="landing-ai-phone-body" key={a.id}>
                {a.chat.map((m, i) => <p key={i} className={m.yo ? "is-ai" : ""} style={{ animationDelay: `${150 + i * 450}ms` }}><Negritas>{m.texto}</Negritas></p>)}
                {a.pase && <div className="landing-ai-handoff" style={{ animationDelay: `${150 + a.chat.length * 450}ms` }}><Hand /><span><b>Aviso a tu equipo</b>{a.pase}</span></div>}
              </div>
            </div>
            <div className="landing-ai-does" key={`${a.id}-hace`}>
              <h3>{a.frase}</h3>
              {a.hace.map((h) => <span key={h}><Check /> {h}</span>)}
              <small>Conversación de ejemplo.</small>
            </div>
          </div>
        </div>

        <Reveal className="landing-ai-foot">
          <div className="landing-ai-limits">
            <span><LockKeyhole /></span>
            <div><strong>Tu dinero lo decides tú. El agente no puede:</strong><p>{LIMITES.map((l) => <i key={l}>{l}</i>)}</p></div>
          </div>
          <div className="landing-ai-price">
            <div><strong>$690</strong><span>/mes</span></div><small>500 respuestas al mes. Se agrega a tu plan.</small>
            <a href={VENTAS} target="_blank" rel="noreferrer"><Button className="landing-pill landing-pill-primary">Quiero mi agente <ArrowRight /></Button></a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
