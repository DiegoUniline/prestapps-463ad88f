import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Tag, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { pedirWa, telefonoBonito, type Conversacion, type Etiqueta, type Ficha } from "@/lib/mensajes";
import { $$, cn, fmtDate } from "@/lib/utils";
import { Cara, Etiquetas } from "./piezas";

const Linea = ({ t, v, rojo }: { t: string; v: string; rojo?: boolean }) => <p className="flex justify-between gap-2 text-sm"><span className="text-muted-foreground">{t}</span><b className={cn("tabular-nums", rojo && "text-destructive")}>{v}</b></p>;

export const useFicha = (c: Conversacion) => useQuery({ queryKey: ["wa", "ficha", c.id], staleTime: 60_000, enabled: c.tipo === "cliente", queryFn: () => pedirWa<Ficha>("wa_ficha", { p_id: c.id }) });

/** Quién es y qué debe, al lado del chat. */
export function FichaContacto({ c, verCliente, cerrar, etiquetas, etiquetar, numero }: { c: Conversacion; verCliente: boolean; cerrar: () => void; etiquetas: Etiqueta[]; etiquetar?: () => void; numero?: string }) {
  const { data, isLoading, isError } = useFicha(c);
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center"><h2 className="flex-1 text-sm font-semibold">Contacto</h2><button type="button" onClick={cerrar} aria-label="Cerrar contacto" className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="h-[18px] w-[18px]" /></button></div>
      <div className="flex flex-col items-center gap-1 text-center"><Cara c={c} insignia={false} className="h-16 w-16 text-lg" /><b className="mt-1">{c.nombre}</b><a href={`tel:+${c.telefono}`} className="text-sm text-muted-foreground hover:underline">{telefonoBonito(c.telefono)}</a>{numero && <p className="text-xs text-muted-foreground">Escribe a {numero}</p>}</div>
      {(etiquetar || c.etiquetas.length > 0) && <div className="flex flex-wrap items-center justify-center gap-1.5"><Etiquetas ids={c.etiquetas} catalogo={etiquetas} maximo={20} />{etiquetar && <button type="button" onClick={etiquetar} className="inline-flex min-h-8 items-center gap-1 rounded-[7px] px-2 text-xs font-semibold text-primary hover:bg-primary/10"><Tag className="h-3.5 w-3.5" />Etiquetar</button>}</div>}
      {c.tipo === "equipo" && <p className="rounded-xl border bg-card p-3 text-center text-sm">Es parte de tu equipo.</p>}
      {c.tipo === "desconocido" && <p className="rounded-xl border bg-card p-3 text-center text-sm">Este número no está registrado como cliente. El asistente no le da información de créditos.</p>}
      {isLoading && <Skeleton className="h-40 w-full" />}
      {isError && <p className="text-center text-sm text-muted-foreground">No se pudo cargar su información.</p>}
      {data?.clientes.map((x) => (
        <div key={x.id} className="rounded-xl border bg-card p-3 text-sm">
          {verCliente ? <Link to={`/clientes/${x.id}`} className="font-semibold text-primary hover:underline">{data.clientes.length > 1 ? x.nombre : "Ver cliente"}</Link> : data.clientes.length > 1 && <b>{x.nombre}</b>}
          {x.direccion && <p className="mt-1 flex gap-1.5 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5 shrink-0" />{x.direccion}</p>}
        </div>
      ))}
      {data && c.tipo === "cliente" && !data.creditos.length && <p className="rounded-xl border bg-card p-3 text-center text-sm text-muted-foreground">Sin créditos activos.</p>}
      {data?.creditos.map((p) => (
        <Link key={p.id} to={`/prestamos/${p.id}`} className="block space-y-1.5 rounded-xl border bg-card p-3 hover:border-primary">
          <p className="flex items-baseline justify-between"><b className="text-sm">{p.folio ?? "Préstamo"}</b><span className={cn("text-xs font-semibold", p.dias_atraso > 0 ? "text-destructive" : "text-success")}>{p.dias_atraso > 0 ? `${p.dias_atraso} días de atraso` : "Al corriente"}</span></p>
          {(data.clientes.length > 1) && <p className="text-xs text-muted-foreground">{p.cliente}</p>}
          <Linea t="Debe hoy" v={$$(p.vencido)} rojo={p.vencido > 0} /><Linea t="Saldo total" v={$$(p.saldo)} /><Linea t="Cuotas pagadas" v={`${p.pagadas} de ${p.cuotas}`} />
          {p.proxima && <Linea t={`Próxima, ${fmtDate(p.proxima.fecha)}`} v={$$(p.proxima.monto)} />}
          {p.promesa && <Linea t={`Prometió, ${fmtDate(p.promesa.fecha)}`} v={$$(p.promesa.monto)} />}
          {p.pagos[0] && <Linea t={`Último pago, ${fmtDate(p.pagos[0].fecha)}`} v={$$(p.pagos[0].monto)} />}
        </Link>
      ))}
    </div>
  );
}
