import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { pedirWa } from "@/lib/mensajes";
import { $$ } from "@/lib/utils";

interface Fila { id: string; nombre: string; contratada: boolean; activa: boolean; limite: number; precio: number; numeros: number; respuestas: number; costo_usd: number }
interface Modelo { modelo: string; entrada: number; cache: number; salida: number }

function FilaEmpresa({ e, guardar, ocupado }: { e: Fila; guardar: (e: Fila) => void; ocupado: boolean }) {
  const [limite, setLimite] = useState(String(e.limite));
  const [precio, setPrecio] = useState(String(e.precio));
  useEffect(() => { setLimite(String(e.limite)); setPrecio(String(e.precio)); }, [e.limite, e.precio]);
  const l = Math.round(Number(limite)), p = Number(precio);
  const vale = limite !== "" && precio !== "" && l >= 0 && p >= 0, cambio = l !== e.limite || p !== Number(e.precio);
  return (
    <TableRow>
      <TableCell className="px-3 text-sm font-semibold">{e.nombre}<span className="block text-xs font-normal text-muted-foreground">{e.numeros} {e.numeros === 1 ? "número" : "números"}{e.contratada && (e.activa ? " · encendido" : " · apagado por la empresa")}</span></TableCell>
      <TableCell className="px-3"><Switch aria-label={`Asistente contratado por ${e.nombre}`} checked={e.contratada} disabled={ocupado} onCheckedChange={(v) => guardar({ ...e, contratada: v })} /></TableCell>
      <TableCell className="px-3"><Input type="number" min={0} aria-label="Respuestas al mes" className="h-9 w-24" value={limite} onChange={(x) => setLimite(x.target.value)} /></TableCell>
      <TableCell className="px-3"><Input type="number" min={0} aria-label="Precio al mes" className="h-9 w-24" value={precio} onChange={(x) => setPrecio(x.target.value)} /></TableCell>
      <TableCell className="px-3 text-right text-sm tabular-nums">{e.respuestas}</TableCell>
      <TableCell className="px-3 text-right text-sm tabular-nums">{Number(e.costo_usd).toFixed(2)} USD</TableCell>
      <TableCell className="px-3"><Button size="sm" disabled={!cambio || !vale || ocupado} onClick={() => guardar({ ...e, limite: l, precio: p })}>Guardar</Button></TableCell>
    </TableRow>
  );
}

/** A qué empresas se les vende el asistente, cuánto usan y cuánto cuesta. */
export default function SuperAdminAsistentePage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["admin-wa-ia"], queryFn: () => pedirWa<{ modelo: Modelo; empresas: Fila[] }>("admin_wa_ia") });
  const [m, setM] = useState<Record<keyof Modelo, string> | null>(null);
  useEffect(() => { if (data) setM({ modelo: data.modelo.modelo, entrada: String(data.modelo.entrada), cache: String(data.modelo.cache), salida: String(data.modelo.salida) }); }, [data]);
  const guardar = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-wa-ia"] }); toast.success("Guardado"); }, onError: (e: Error) => toast.error(e.message),
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <p className="py-10 text-center text-sm">No se pudo cargar. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>;
  const activas = data.empresas.filter((e) => e.contratada);
  const tot = [["Empresas con asistente", activas.length], ["Ingreso al mes", $$(activas.reduce((s, e) => s + Number(e.precio), 0))], ["Respuestas del mes", data.empresas.reduce((s, e) => s + e.respuestas, 0)], ["Costo del mes", `${data.empresas.reduce((s, e) => s + Number(e.costo_usd), 0).toFixed(2)} USD`]] as const;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tot.map(([t, v]) => <Card key={t}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{t}</p><p className="kpi-num text-xl font-bold tabular-nums">{v}</p></CardContent></Card>)}</div>
      <Card className="overflow-hidden"><div className="overflow-x-auto"><Table>
        <TableHeader><TableRow className="bg-table-header hover:bg-table-header">{["Empresa", "Contratado", "Respuestas", "Precio", "Usadas", "Costo", ""].map((h, i) => <TableHead key={i} className={`whitespace-nowrap px-3 text-[11px] font-semibold uppercase tracking-wider text-table-header-foreground ${i === 4 || i === 5 ? "text-right" : ""}`}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.empresas.map((e) => <FilaEmpresa key={e.id} e={e} ocupado={guardar.isPending} guardar={(x) => guardar.mutate(() => pedirWa("admin_wa_ia_guardar", { p_empresa: x.id, p_contratada: x.contratada, p_limite: x.limite, p_precio: x.precio }))} />)}</TableBody>
      </Table></div></Card>
      {m && <Card><CardHeader><CardTitle className="text-base">Modelo</CardTitle><CardDescription>Precio en dólares por millón de tokens. Sirve para calcular el costo de cada empresa.</CardDescription></CardHeader><CardContent>
        <form className="grid items-end gap-3 sm:grid-cols-5" onSubmit={(x) => { x.preventDefault(); guardar.mutate(() => pedirWa("admin_wa_ia_modelo", { p_modelo: m.modelo, p_entrada: Number(m.entrada), p_cache: Number(m.cache), p_salida: Number(m.salida) })); }}>
          {([["modelo", "Nombre"], ["entrada", "Entrada"], ["cache", "Entrada repetida"], ["salida", "Salida"]] as const).map(([k, t]) => <div key={k}><Label htmlFor={`m-${k}`}>{t}</Label><Input id={`m-${k}`} className="mt-1" type={k === "modelo" ? "text" : "number"} step="any" min={0} required value={m[k]} onChange={(x) => setM({ ...m, [k]: x.target.value })} /></div>)}
          <Button type="submit" disabled={guardar.isPending}>Guardar</Button>
        </form></CardContent></Card>}
    </div>
  );
}
