import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { COLOR_SITUACION, type Promesa } from "@/lib/promesas";
import { $$, cn, fmtDate } from "@/lib/utils";

const Situacion = ({ p }: { p: Promesa }) => <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", COLOR_SITUACION[p.situacion])}>{p.situacion}</span>;

export function TabPromesas({ promesas, nueva }: { promesas: Promesa[]; nueva?: () => void }) {
  return (
    <>
      {nueva && <div className="flex justify-end border-b border-border px-5 py-2.5"><Button variant="outline" size="sm" onClick={nueva}><Plus className="mr-1 h-3.5 w-3.5" />Nueva promesa</Button></div>}
      {!promesas.length ? <p className="py-8 text-center text-[13px] text-muted-foreground">Sin promesas</p> : (
        <>
          <div className="space-y-2 p-3 md:hidden">
            {promesas.map((p) => (
              <div key={p.id} className="rounded-lg border bg-card p-3">
                <div className="mb-1 flex items-center justify-between"><Situacion p={p} /><span className="text-[14px] font-bold">{$$(p.monto)}</span></div>
                <p className="text-xs">Para el {fmtDate(p.fecha)} <span className="text-muted-foreground">· registrada el {fmtDate(p.creada)}</span></p>
                {p.notas && <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{p.notas}</p>}
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader><TableRow className="bg-table-header hover:bg-table-header">{["Para el día", "Monto", "Notas", "Situación", "Registrada"].map((h) => <TableHead key={h} className="whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-table-header-foreground">{h}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {promesas.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="px-3 text-[13px]">{fmtDate(p.fecha)}</TableCell>
                    <TableCell className="px-3 text-[13px] font-medium">{$$(p.monto)}</TableCell>
                    <TableCell className="max-w-[240px] truncate px-3 text-[12px] text-muted-foreground">{p.notas || "—"}</TableCell>
                    <TableCell className="px-3"><Situacion p={p} /></TableCell>
                    <TableCell className="px-3 text-[12px] text-muted-foreground">{fmtDate(p.creada)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
