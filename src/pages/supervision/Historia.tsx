import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Banknote, CalendarX, FilePlus2, Footprints, Handshake, MessageCircle, Phone, Undo2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { CUOTA, gestionDe, motivoDe, RESULTADO, textoResultado, type Evento, type Historia as Datos, type Letra, type TipoAbono } from "@/lib/historia";
import { COLOR_SITUACION, cuando } from "@/lib/promesas";
import { enlaceWhatsApp } from "@/lib/ruta";
import { horaCorta, pedir } from "@/lib/supervision";
import { $$, cn, fmtDate } from "@/lib/utils";
import { CuadroCuota, LeyendaCuotas } from "./Tira";

const ICONO: Record<Evento["tipo"], LucideIcon> = { abono: Banknote, anulado: Undo2, cuota: CalendarX, promesa: Handshake, gestion: Footprints, credito: FilePlus2 };
const dias = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;
const VISTAS: { valor: "todo" | Evento["tipo"]; texto: string }[] = [
  { valor: "todo", texto: "Todo" }, { valor: "abono", texto: "Abonos" }, { valor: "cuota", texto: "Faltas" }, { valor: "promesa", texto: "Promesas" }, { valor: "gestion", texto: "Visitas" },
];

function detalle(e: Evento): { titulo: string; chip?: { texto: string; clase: string }; nota: string } {
  const d = e.d;
  switch (e.tipo) {
    case "abono": {
      const r = d.resultado as TipoAbono;
      return {
        titulo: `Abonó ${$$(d.monto)}`, chip: { texto: textoResultado(r, d.monto, d.recargo, d.toca), clase: RESULTADO[r].clase },
        nota: [r === "adelanto" ? "No debía nada" : `Le tocaba ${$$(d.toca)}`, d.recargo ? `${$$(d.recargo)} fue recargo` : "", d.queda ? `quedó debiendo ${$$(d.queda)}` : "quedó al corriente", d.metodo].filter(Boolean).join(" · "),
      };
    }
    case "anulado": return { titulo: `Pago anulado de ${$$(d.monto)}`, nota: d.motivo ?? "" };
    case "cuota": return d.letra === "d"
      ? { titulo: `No pagó la cuota ${d.cuota} a tiempo`, chip: { texto: `Pagó ${dias(d.dias ?? 0)} después`, clase: RESULTADO.menos.clase }, nota: `${$$(d.monto)} · pagada el ${fmtDate(d.pagada)}` }
      : { titulo: `${d.letra === "p" ? "Pagó incompleta" : "No pagó"} la cuota ${d.cuota}`, chip: { texto: `${dias(d.dias ?? 0)} de atraso`, clase: RESULTADO.nada.clase }, nota: $$(d.monto) };
    case "promesa": return { titulo: `Prometió ${$$(d.monto)} para el ${fmtDate(d.fecha)}`, chip: { texto: d.situacion!, clase: COLOR_SITUACION[d.situacion!] }, nota: d.notas ?? "" };
    case "gestion": return { titulo: `${gestionDe(d.gestion)}: ${motivoDe(d.resultado).toLowerCase() || "sin resultado"}`, nota: d.notas ?? "" };
    default: return { titulo: `Se le prestaron ${$$(d.monto)}`, nota: `${d.cuotas ? `${d.cuotas} cuotas` : "Solo intereses"} · ${d.frecuencia}` };
  }
}

const Dato = ({ valor, texto, alerta }: { valor: string | number; texto: string; alerta?: boolean }) => (
  <div className="min-w-0 rounded-xl border bg-card p-3"><p className={cn("kpi-num truncate text-xl font-extrabold tabular-nums", alerta && "text-destructive")}>{valor}</p><p className="text-xs text-muted-foreground">{texto}</p></div>
);

/** Toda la historia de un cliente en una hoja: cómo paga, qué prometió y qué pasó cada día. */
export default function Historia({ clienteId, cerrar }: { clienteId: string; cerrar: () => void }) {
  const [vista, setVista] = useState<(typeof VISTAS)[number]["valor"]>("todo");
  const { data: h, isLoading, error, refetch } = useQuery({
    queryKey: ["supervision", "historia", clienteId],
    queryFn: () => pedir<Datos>("supervision_historia", { p_cliente: clienteId }),
  });
  const eventos = (h?.eventos ?? []).filter((e) => vista === "todo" || e.tipo === vista || (vista === "abono" && e.tipo === "anulado"));
  const vencidas = h ? h.cuotas.t + h.cuotas.d + h.cuotas.p + h.cuotas.n : 0;
  const debe = (h?.creditos ?? []).reduce((s, c) => s + (["Cancelado", "Reestructurado"].includes(c.estado) ? 0 : Number(c.debe)), 0);

  return (
    <Sheet open onOpenChange={(o) => !o && cerrar()}>
      <SheetContent className="w-full overflow-y-auto bg-background p-4 sm:max-w-2xl sm:p-6">
        <SheetHeader className="pr-8 text-left">
          <SheetTitle className="text-xl">{h?.cliente.nombre ?? "Historia del cliente"}</SheetTitle>
          <SheetDescription>{h?.cliente.direccion ?? (h ? "Sin dirección" : "Cargando…")}</SheetDescription>
        </SheetHeader>
        {isLoading ? <div className="mt-4 space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-28 w-full" /><Skeleton className="h-72 w-full" /></div> : error || !h ? (
          <p className="py-12 text-center text-sm">{error instanceof Error && error.message.includes("rutas") ? error.message : "No se pudo cargar la historia."} <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-2">
              {h.cliente.telefono && <Button asChild size="sm"><a href={enlaceWhatsApp(h.cliente.telefono)} target="_blank" rel="noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</a></Button>}
              {h.cliente.telefono && <Button asChild size="sm" variant="outline"><a href={`tel:${h.cliente.telefono}`}><Phone className="mr-1.5 h-4 w-4" />Llamar</a></Button>}
              <Button asChild size="sm" variant="outline"><Link to={`/clientes/${clienteId}`}>Ver ficha</Link></Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Dato valor={$$(debe)} texto="Debe hoy" alerta={debe > 0} />
              <Dato valor={vencidas ? `${Math.round((h.cuotas.t / vencidas) * 100)}%` : "—"} texto="Cuotas a tiempo" />
              <Dato valor={h.promesas.total ? `${h.promesas.cumplidas} de ${h.promesas.total}` : "—"} texto="Promesas cumplidas" />
              <Dato valor={h.cuotas.peor > 0 ? dias(h.cuotas.peor) : "—"} texto="Mayor atraso" />
            </div>
            <section className="rounded-xl border bg-card p-4">
              <h3 className="text-sm font-bold">Cómo abona</h3>
              <div className="mt-2 grid grid-cols-4 gap-2 text-center">
                {([["exacto", h.abonos.exacto], ["mas", h.abonos.mas + h.abonos.adelanto], ["menos", h.abonos.menos], ["nada", h.cuotas.n]] as const).map(([k, n]) => (
                  <div key={k} className={cn("rounded-lg px-1 py-2", RESULTADO[k].clase)}><b className="kpi-num block text-lg tabular-nums">{n}</b><span className="text-[11px] font-medium">{k === "nada" ? "No pagó" : RESULTADO[k].texto}</span></div>
                ))}
              </div>
            </section>
            {h.creditos.map((c) => (
              <section key={c.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-sm font-bold"><Link to={`/prestamos/${c.id}`} className="hover:underline">{c.folio ?? "Préstamo"} · {$$(c.monto)}</Link></h3>
                  <span className="text-xs text-muted-foreground">{c.estado} · {fmtDate(c.fecha)}{c.cobrador && ` · ${c.cobrador}`}</span>
                </div>
                <p className="mt-0.5 text-sm">{Number(c.saldo) > 0 ? <>Saldo <b>{$$(c.saldo)}</b>{Number(c.recargos) > 0 && <span className="text-muted-foreground"> (incluye {$$(c.recargos)} de recargos)</span>}</> : "Sin saldo"}</p>
                {!!c.cuotas?.length && <div className="mt-3 flex flex-wrap gap-1">{c.cuotas.map((q) => <CuadroCuota key={q.n} letra={q.letra as Letra} titulo={`Cuota ${q.n}, ${fmtDate(q.vence)}, ${$$(q.monto)}: ${CUOTA[q.letra].texto.toLowerCase()}${q.pagada ? `, pagada el ${fmtDate(q.pagada)}` : ""}`} />)}</div>}
              </section>
            ))}
            <LeyendaCuotas />
            <section className="overflow-hidden rounded-xl border bg-card">
              <div className="flex gap-2 overflow-x-auto p-3" role="group" aria-label="Qué ver">
                {VISTAS.map((v) => <button key={v.valor} type="button" aria-pressed={vista === v.valor} onClick={() => setVista(v.valor)} className={cn("h-9 shrink-0 rounded-full px-3.5 text-sm font-semibold", vista === v.valor ? "bg-primary text-primary-foreground" : "bg-zinc-200 text-zinc-700 hover:bg-zinc-300 dark:bg-zinc-700 dark:text-zinc-100")}>{v.texto}</button>)}
              </div>
              <ol className="divide-y divide-border/60 border-t">
                {eventos.map((e, i) => {
                  const x = detalle(e), Icono = ICONO[e.tipo], otro = eventos[i - 1]?.dia !== e.dia;
                  return (
                    <li key={i} className="flex gap-3 px-4 py-3">
                      <span className="w-[86px] shrink-0 whitespace-nowrap text-xs tabular-nums">{otro && <><b className="block">{fmtDate(e.dia)}</b><span className="text-muted-foreground">{cuando(e.dia)}</span></>}</span>
                      <Icono className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">{x.titulo}{x.chip && <span className={cn("rounded-full px-2 py-0.5 text-xs", x.chip.clase)}>{x.chip.texto}</span>}</p>
                        <p className="text-xs text-muted-foreground">{[x.nota, h.creditos.length > 1 && e.folio, e.quien, e.hora && horaCorta(e.hora)].filter(Boolean).join(" · ")}</p>
                      </div>
                    </li>
                  );
                })}
                {!eventos.length && <li className="py-10 text-center text-sm text-muted-foreground">Nada que mostrar aquí.</li>}
              </ol>
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
