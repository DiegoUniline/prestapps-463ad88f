import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { rpc } from "@/lib/supabaseQuery";
import { $$ } from "@/lib/utils";

interface Fila { id: string; nombre: string; contratada: boolean; activa: boolean; precio: number | null; slug: string | null; clientes: number; usan: number }

/** Tarifa propuesta según clientes con préstamo activo. Más de 2,000 se cotiza. */
const sugerido = (n: number) => (n <= 100 ? 490 : n <= 500 ? 990 : n <= 2000 ? 1990 : null);

function FilaEmpresa({ e, guardar, ocupado }: { e: Fila; guardar: (e: Fila) => void; ocupado: boolean }) {
  const [precio, setPrecio] = useState(e.precio == null ? "" : String(e.precio));
  useEffect(() => setPrecio(e.precio == null ? "" : String(e.precio)), [e.precio]);
  const p = precio.trim() === "" ? null : Number(precio), cambio = p !== (e.precio == null ? null : Number(e.precio)), s = sugerido(e.clientes);
  return (
    <TableRow>
      <TableCell className="px-3 text-sm font-semibold">{e.nombre}{e.contratada && <span className="block text-xs font-normal text-muted-foreground">{e.activa ? `finamec.com/c/${e.slug}` : "Apagada por la empresa"}</span>}</TableCell>
      <TableCell className="px-3"><Switch aria-label={`App de clientes contratada por ${e.nombre}`} checked={e.contratada} disabled={ocupado} onCheckedChange={(v) => guardar({ ...e, contratada: v, precio: p })} /></TableCell>
      <TableCell className="px-3"><Input type="number" min={0} aria-label={`Precio al mes de ${e.nombre}`} placeholder={s ? String(s) : "A cotizar"} className="h-9 w-28" value={precio} onChange={(x) => setPrecio(x.target.value)} /></TableCell>
      <TableCell className="px-3 text-right text-sm tabular-nums">{e.clientes}</TableCell>
      <TableCell className="px-3 text-right text-sm tabular-nums">{e.usan}</TableCell>
      <TableCell className="px-3"><Button size="sm" disabled={!cambio || (p != null && !(p >= 0)) || ocupado} onClick={() => guardar({ ...e, precio: p })}>Guardar</Button></TableCell>
    </TableRow>
  );
}

/** A qué empresas se les vende la app de clientes y cuántos la usan. */
export default function SuperAdminAppClientePage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["admin-app-cliente"], queryFn: async () => { const { data, error } = await rpc<Fila[]>("admin_app_cliente"); if (error) throw error; return data ?? []; } });
  const guardar = useMutation({
    mutationFn: async (e: Fila) => { const { error } = await rpc("admin_app_cliente_guardar", { p_empresa: e.id, p_contratada: e.contratada, p_precio: e.precio }); if (error) throw error; },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-app-cliente"] }); void qc.invalidateQueries({ queryKey: ["app-clientes"] }); toast.success("Guardado"); }, onError: (e: Error) => toast.error(e.message),
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <p className="py-10 text-center text-sm">No se pudo cargar. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>;
  const con = data.filter((e) => e.contratada);
  const tot = [["Empresas con la app", con.length], ["Ingreso al mes", $$(con.reduce((s, e) => s + Number(e.precio ?? 0), 0))], ["Clientes que la usan", con.reduce((s, e) => s + e.usan, 0)]] as const;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{tot.map(([t, v]) => <Card key={t}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{t}</p><p className="kpi-num text-xl font-bold tabular-nums">{v}</p></CardContent></Card>)}</div>
      <Card className="overflow-hidden"><div className="overflow-x-auto"><Table>
        <TableHeader><TableRow className="bg-table-header hover:bg-table-header">{["Empresa", "Contratada", "Precio al mes", "Clientes activos", "La usan", ""].map((h, i) => <TableHead key={i} className={`whitespace-nowrap px-3 text-[11px] font-semibold uppercase tracking-wider text-table-header-foreground ${i === 3 || i === 4 ? "text-right" : ""}`}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.map((e) => <FilaEmpresa key={e.id} e={e} ocupado={guardar.isPending} guardar={(x) => guardar.mutate(x)} />)}</TableBody>
      </Table></div></Card>
      <p className="text-xs text-muted-foreground">El precio aquí es solo para tu control: todavía no se suma solo a la suscripción. El número gris es el sugerido según sus clientes.</p>
    </div>
  );
}
