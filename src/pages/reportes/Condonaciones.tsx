import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { Link } from "react-router-dom";
import { CondonacionesPendientes } from "@/components/CondonacionesPendientes";
import { Skeleton } from "@/components/ui/skeleton";
import { $$, cn, fmtDate } from "@/lib/utils";

export type Condonacion = {
  id: string; prestamo: string; fecha: string; cliente: string; folio: string | null; quien: string; autorizo: string | null;
  mora: number; interes: number; total: number; motivo: string | null; abono: number; ahorro: number; liquidacion: boolean;
};

export const COLUMNAS_CONDONACIONES = [
  { key: "fecha", header: "Fecha", format: "date" as const },
  { key: "cliente", header: "Cliente" },
  { key: "folio", header: "Crédito" },
  { key: "quien", header: "Lo registró" },
  { key: "autorizo", header: "Autorizó" },
  { key: "mora", header: "Recargos", format: "money" as const, align: "right" },
  { key: "interes", header: "Interés", format: "money" as const, align: "right" },
  { key: "total", header: "Condonado", format: "money" as const, align: "right" },
  { key: "abono", header: "Abono a capital", format: "money" as const, align: "right" },
  { key: "ahorro", header: "Interés no ganado", format: "money" as const, align: "right" },
  { key: "motivo", header: "Motivo" },
];

const suma = (l: Condonacion[], k: "mora" | "interes" | "total" | "abono" | "ahorro") => l.reduce((t, r) => t + Number(r[k]), 0);
export const totalesCondonaciones = (l: Condonacion[]) => ({ mora: suma(l, "mora"), interes: suma(l, "interes"), total: suma(l, "total"), abono: suma(l, "abono"), ahorro: suma(l, "ahorro") });

function Grupo({ titulo, filas }: { titulo: string; filas: [string, Condonacion[]][] }) {
  const con = filas.map(([k, l]) => ({ k, total: suma(l, "total"), veces: l.filter((r) => r.total > 0).length })).filter((f) => f.total > 0);
  const max = Math.max(1, ...con.map((f) => f.total));
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="text-[15px] font-bold">{titulo}</h3>
      {con.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">Nada condonado</p>}
      <ul className="mt-3 space-y-3">
        {con.map((f) => (
          <li key={f.k}>
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate font-medium first-letter:uppercase">{f.k}</span>
              <span className="shrink-0 tabular-nums"><b>{$$(f.total)}</b> <span className="text-muted-foreground">en {f.veces}</span></span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(2, (f.total / max) * 100)}%` }} /></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const agrupar = (l: Condonacion[], clave: (r: Condonacion) => string) => {
  const m = new Map<string, Condonacion[]>();
  for (const r of l) m.set(clave(r), [...(m.get(clave(r)) ?? []), r]);
  return [...m];
};

/** Lo que se dejó de cobrar: condonaciones e interés de los abonos a capital, por persona y por mes. */
export function Condonaciones({ filas, cargando }: { filas: Condonacion[]; cargando: boolean }) {
  const t = totalesCondonaciones(filas);
  const personas = agrupar(filas, (r) => r.quien).sort((a, b) => suma(b[1], "total") - suma(a[1], "total"));
  const meses = agrupar(filas, (r) => r.fecha.slice(0, 7)).sort((a, b) => b[0].localeCompare(a[0]))
    .map(([k, l]): [string, Condonacion[]] => [format(parseISO(`${k}-01`), "MMMM yyyy", { locale: es }), l]);
  const cifras = [
    { texto: "Condonado", valor: t.total, color: "text-primary" }, { texto: "Recargos", valor: t.mora }, { texto: "Interés", valor: t.interes },
    { texto: "Abonado a capital", valor: t.abono, color: "text-[#15803D] dark:text-[#4ADE80]" }, { texto: "Interés que no se ganó", valor: t.ahorro },
  ];
  return (
    <div className="space-y-3">
      <CondonacionesPendientes />
      {cargando ? <Skeleton className="h-64 rounded-xl" /> : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {cifras.map((c, i) => (
              <div key={c.texto} className={cn("rounded-xl border bg-card p-3", i === 0 && "col-span-2 sm:col-span-1")}>
                <p className="text-[12px] text-muted-foreground">{c.texto}</p>
                <p className={cn("kpi-num text-xl font-bold tabular-nums", c.color)}>{$$(c.valor)}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2"><Grupo titulo="Por persona" filas={personas} /><Grupo titulo="Por mes" filas={meses} /></div>
          <ul className="divide-y rounded-xl border bg-card">
            {filas.length === 0 && <li className="p-8 text-center text-[13px] text-muted-foreground">Sin condonaciones ni abonos a capital en estas fechas</li>}
            {filas.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 p-3 hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px]"><Link to={`/prestamos/${r.prestamo}`} className="font-bold hover:underline">{r.cliente}</Link> <span className="text-[12px] text-muted-foreground">{r.folio}</span></p>
                  <p className="text-[12px] text-muted-foreground">{[fmtDate(r.fecha), r.quien, r.autorizo && `Autorizó ${r.autorizo}`, r.liquidacion && "Liquidación"].filter(Boolean).join(" · ")}</p>
                  {r.motivo && <p className="text-[13px]">“{r.motivo}”</p>}
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-0.5 text-[13px] tabular-nums sm:block sm:text-right">
                  {r.total > 0 && <p>Condonado <b>{$$(r.total)}</b></p>}
                  {r.abono > 0 && <p className="text-muted-foreground">Abono <b className="text-foreground">{$$(r.abono)}</b>{r.ahorro > 0 && `, sin ganar ${$$(r.ahorro)}`}</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
