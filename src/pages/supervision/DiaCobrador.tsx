import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { EvidenciaVisita } from "@/components/EvidenciaVisita";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { MOTIVOS, textoDistancia } from "@/lib/ruta";
import { pedir, type Movimiento } from "@/lib/supervision";
import { $$, cn, fmtDate } from "@/lib/utils";
import MapaDia from "./MapaDia";

const hora = (h: string) => new Date(h).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Mexico_City" });
const mover = (dia: string, n: number) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Los cobros y visitas de una persona en un día, en orden y en el mapa. */
export default function DiaCobrador({ persona, diaInicial, cerrar }: { persona: { id: string; nombre: string }; diaInicial: string; cerrar: () => void }) {
  const hoy = hoyNegocio();
  const [dia, setDia] = useState(diaInicial);
  const { data: movs, isLoading, error } = useQuery({
    queryKey: ["supervision", "dia", persona.id, dia],
    queryFn: () => pedir<Movimiento[]>("supervision_dia", { p_cobrador: persona.id, p_dia: dia }),
  });
  const vigentes = (movs ?? []).filter((m) => !m.anulado);
  const cobrado = vigentes.reduce((s, m) => s + Number(m.monto ?? 0), 0);
  const conPunto = vigentes.filter((m) => m.lat && m.lng);

  return (
    <Sheet open onOpenChange={(o) => !o && cerrar()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="text-left">
          <SheetTitle>{persona.nombre}</SheetTitle>
          <SheetDescription>{vigentes.length} {vigentes.length === 1 ? "registro" : "registros"} · {$$(cobrado)} cobrados</SheetDescription>
        </SheetHeader>
        <div className="my-4 flex items-center justify-between rounded-lg bg-muted p-1">
          <Button variant="ghost" size="icon" aria-label="Día anterior" onClick={() => setDia(mover(dia, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="text-sm font-semibold">{dia === hoy ? "Hoy" : fmtDate(dia)}</span>
          <Button variant="ghost" size="icon" aria-label="Día siguiente" disabled={dia >= hoy} onClick={() => setDia(mover(dia, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        {isLoading ? <Skeleton className="h-72 w-full" /> : error ? <p className="py-10 text-center text-sm text-destructive">No se pudo cargar el día. Revisa tu conexión.</p> : !movs?.length ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Sin cobros ni visitas este día.</p>
        ) : (
          <>
            {conPunto.length > 0 && <MapaDia key={dia} movs={conPunto} />}
            <ol className="mt-4 divide-y divide-border/60">
              {movs.map((m) => {
                const n = conPunto.indexOf(m) + 1;
                return (
                  <li key={m.id} className={cn("flex gap-3 py-3", m.anulado && "opacity-60")}>
                    <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">{hora(m.hora)}{n > 0 && <b className="block text-foreground">N.º {n}</b>}</span>
                    <div className="min-w-0 flex-1">
                      <Link to={`/prestamos/${m.prestamoId}`} className="block truncate text-sm font-semibold hover:underline">{m.cliente}</Link>
                      <p className="text-xs text-muted-foreground">{m.anulado ? "Cobro anulado" : m.tipo === "pago" ? m.metodo : MOTIVOS.find((x) => x.valor === m.resultado)?.texto ?? "Visita"}</p>
                      {m.lejos && m.metros != null && <p className="text-xs font-medium text-destructive">A {textoDistancia(m.metros / 1000)} del domicilio</p>}
                      {m.tipo === "visita" && <EvidenciaVisita foto={m.foto} lat={null} lng={null} precision={null} />}
                    </div>
                    {m.monto != null && <span className={cn("kpi-num shrink-0 text-sm font-bold tabular-nums", m.anulado && "line-through")}>{$$(Number(m.monto))}</span>}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
