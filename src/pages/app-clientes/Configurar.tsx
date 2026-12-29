import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { unidad } from "@/lib/appCliente";
import { cn } from "@/lib/utils";
import type { Hacer } from "../AppClientesPage";

export interface ConfigApp {
  activa: boolean; slug: string; color: string; banco: string | null; titular: string | null; cuenta: string | null; whatsapp: string | null;
  visitas: boolean; dias_mover: number; renovar: boolean; planes: string[]; niveles: { nombre: string; pagos: number; monto: number | null }[];
}
export interface PlanApp { id: string; nombre: string; cuotas: number; tasa: number; frecuencia: string }
const COLORES = [["#D90D45", "Rosa"], ["#1D4ED8", "Azul"], ["#15803D", "Verde"], ["#7C3AED", "Morado"], ["#C2410C", "Naranja"], ["#0F766E", "Turquesa"], ["#161619", "Negro"]] as const;

const Seccion = ({ titulo, texto, children }: { titulo: string; texto?: ReactNode; children: ReactNode }) => <Card><CardHeader><CardTitle className="text-base">{titulo}</CardTitle>{texto && <CardDescription>{texto}</CardDescription>}</CardHeader><CardContent className="space-y-4">{children}</CardContent></Card>;
const Opcion = ({ id, t, d, v, poner }: { id: string; t: string; d: string; v: boolean; poner: (v: boolean) => void }) => (
  <div className="flex items-start justify-between gap-4"><Label htmlFor={id} className="leading-snug">{t}<span className="mt-0.5 block text-xs font-normal text-muted-foreground">{d}</span></Label><Switch id={id} checked={v} onCheckedChange={poner} /></div>
);

export function Configurar({ c, planes, tarjeta, ocupado, hacer }: { c: ConfigApp; planes: PlanApp[]; tarjeta: boolean; ocupado: boolean; hacer: Hacer }) {
  const [f, setF] = useState(() => ({ ...c, banco: c.banco ?? "", titular: c.titular ?? "", cuenta: c.cuenta ?? "", whatsapp: c.whatsapp ?? "", dias_mover: String(c.dias_mover), niveles: c.niveles.map((n) => ({ nombre: n.nombre, pagos: String(n.pagos), monto: n.monto == null ? "" : String(n.monto) })) }));
  const pon = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const nivel = (i: number, k: "nombre" | "pagos" | "monto", v: string) => pon("niveles", f.niveles.map((n, j) => (j === i ? { ...n, [k]: v } : n)));
  const guardar = () => hacer("app_cliente_guardar", { p: { ...f, dias_mover: Math.round(Number(f.dias_mover) || 0), niveles: f.niveles.map((n) => ({ nombre: n.nombre, pagos: Math.round(Number(n.pagos) || 0), monto: n.monto.trim() === "" ? null : Number(n.monto) })) } }, "Guardado");
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void guardar(); }}>
      <Seccion titulo="Tu app">
        <Opcion id="activa" t="Encendida" d="Tus clientes pueden entrar con su celular" v={f.activa} poner={(v) => pon("activa", v)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label htmlFor="slug">Enlace</Label><div className="mt-1 flex items-center rounded-md border bg-background pl-3 text-sm focus-within:ring-2 focus-within:ring-ring"><span className="text-muted-foreground">finamec.com/c/</span><Input id="slug" required value={f.slug} onChange={(e) => pon("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} className="border-0 pl-0.5 focus-visible:ring-0 focus-visible:ring-offset-0" /></div>{f.slug !== c.slug && <p className="mt-1 text-xs text-muted-foreground">El enlace anterior deja de funcionar.</p>}</div>
          <div><Label htmlFor="wa">WhatsApp de la oficina</Label><Input id="wa" type="tel" inputMode="tel" className="mt-1" placeholder="Si lo dejas vacío, usa el teléfono de tu empresa" value={f.whatsapp} onChange={(e) => pon("whatsapp", e.target.value)} /></div>
        </div>
        <div><p className="text-sm font-medium">Color</p><div role="radiogroup" aria-label="Color" className="mt-2 flex flex-wrap gap-2.5">{COLORES.map(([x, t]) => <button key={x} type="button" role="radio" aria-checked={f.color === x} aria-label={t} title={t} onClick={() => pon("color", x)} style={{ background: x }} className={cn("flex h-11 w-11 items-center justify-center rounded-xl text-white ring-offset-2 ring-offset-card", f.color === x && "ring-2 ring-foreground")}>{f.color === x && <Check className="h-5 w-5" />}</button>)}</div></div>
      </Seccion>
      <Seccion titulo="Cómo te pagan" texto={tarjeta ? "El pago con tarjeta ya está disponible en la app." : <>Para cobrar con tarjeta, <Link to="/configuracion" className="font-medium text-primary underline underline-offset-4">conecta tu Stripe</Link> y elige la caja donde entra el dinero.</>}>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><Label htmlFor="cuenta">CLABE o tarjeta</Label><Input id="cuenta" inputMode="numeric" className="mt-1 tabular-nums" value={f.cuenta} onChange={(e) => pon("cuenta", e.target.value.replace(/[^\d ]/g, "").slice(0, 24))} /></div>
          <div><Label htmlFor="banco">Banco</Label><Input id="banco" maxLength={40} className="mt-1" value={f.banco} onChange={(e) => pon("banco", e.target.value)} /></div>
          <div><Label htmlFor="titular">A nombre de</Label><Input id="titular" maxLength={80} className="mt-1" value={f.titular} onChange={(e) => pon("titular", e.target.value)} /></div>
        </div>
        <p className="text-xs text-muted-foreground">Déjalos vacíos si no recibes transferencias.</p>
      </Seccion>
      <Seccion titulo="Visitas">
        <Opcion id="visitas" t="Mostrar cuándo pasa el cobrador" d="El cliente elige su hora y ve la clave para confirmar que es él" v={f.visitas} poner={(v) => pon("visitas", v)} />
        <div className="flex items-center justify-between gap-4"><Label htmlFor="dias" className="leading-snug">Días que puede mover un pago<span className="mt-0.5 block text-xs font-normal text-muted-foreground">Solo si va al corriente y una vez por pago. Pon 0 para no permitirlo.</span></Label><Input id="dias" type="number" min={0} max={30} className="w-20" value={f.dias_mover} onChange={(e) => pon("dias_mover", e.target.value)} /></div>
      </Seccion>
      <Seccion titulo="Niveles y renovación" texto="Nunca ofrece más de lo que Riesgo calcula que aguanta el cliente. Tú apruebas cada solicitud.">
        <Opcion id="renovar" t="Dejar que pidan renovación" d="Llega a Solicitudes" v={f.renovar} poner={(v) => pon("renovar", v)} />
        <div className="space-y-3">
          <div aria-hidden className="grid grid-cols-3 gap-3 text-xs text-muted-foreground"><span>Nivel</span><span>Pagos a tiempo</span><span>Presta hasta</span></div>
          {f.niveles.map((n, i) => (
            <div key={i} className="grid grid-cols-3 gap-3">
              <Input aria-label={`Nombre del nivel ${i + 1}`} required maxLength={20} value={n.nombre} onChange={(e) => nivel(i, "nombre", e.target.value)} />
              <Input aria-label={`Pagos a tiempo para ${n.nombre}`} type="number" min={0} required disabled={i === 0} value={n.pagos} onChange={(e) => nivel(i, "pagos", e.target.value)} />
              <Input aria-label={`Monto de ${n.nombre}`} type="number" min={100} step="any" placeholder="Sin tope" value={n.monto} onChange={(e) => nivel(i, "monto", e.target.value)} />
            </div>
          ))}
        </div>
        {f.renovar && planes.length > 0 && (
          <fieldset><legend className="text-sm font-medium">Planes que puede elegir</legend><p className="text-xs text-muted-foreground">Si no marcas ninguno, se le ofrece el mismo plan de su último préstamo.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">{planes.map((p) => <label key={p.id} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm"><Checkbox checked={f.planes.includes(p.id)} onCheckedChange={(v) => pon("planes", v ? [...f.planes, p.id] : f.planes.filter((x) => x !== p.id))} /><span>{p.nombre}<span className="block text-xs text-muted-foreground">{p.cuotas} {unidad(p.frecuencia, p.cuotas)}, {p.tasa}% de interés</span></span></label>)}</div></fieldset>
        )}
      </Seccion>
      <div className="sticky bottom-20 z-10 flex justify-end md:bottom-4"><Button type="submit" size="lg" disabled={ocupado} className="shadow-lg">Guardar</Button></div>
    </form>
  );
}
