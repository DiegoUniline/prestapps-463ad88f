import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { rpc } from "@/lib/supabaseQuery";
import { procesarColaWhatsApp } from "@/lib/whatsappCola";
import { Clientes, type ClienteApp } from "./app-clientes/Clientes";
import { Promociones } from "./app-clientes/Promociones";
import { Configurar, type ConfigApp, type PlanApp } from "./app-clientes/Configurar";
import { Transferencias, type Transferencia } from "./app-clientes/Transferencias";

interface Panel {
  contratada: boolean; config: ConfigApp; planes: PlanApp[]; tarjeta: boolean; whatsapp: boolean;
  cajas: { id: string; nombre: string }[]; transferencias: Transferencia[]; clientes: ClienteApp[];
}
export type Hacer = (fn: string, args: Record<string, unknown>, ok: string | ((r: unknown) => string)) => Promise<boolean>;

/** Lo que el dueño administra de la app de sus clientes. */
export default function AppClientesPage() {
  const { empresaId } = useEmpresa();
  const qc = useQueryClient();
  const [q, setQ] = useSearchParams();
  const llave = ["app-clientes", empresaId];
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: llave, enabled: !!empresaId,
    queryFn: async () => { const { data, error } = await rpc<Panel>("app_cliente_panel"); if (error) throw error; return data!; },
  });
  const m = useMutation({
    mutationKey: ["app-clientes"],
    mutationFn: async ({ fn, args }: { fn: string; args: Record<string, unknown> }) => { const { data, error } = await rpc(fn, args); if (error) throw error; return data; },
  });
  const hacer: Hacer = async (fn, args, ok) => {
    try {
      const r = await m.mutateAsync({ fn, args });
      toast.success(typeof ok === "string" ? ok : ok(r));
      if (fn === "app_cliente_transferencia") invalidateFinanceQueries(qc);
      if (fn === "app_cliente_invitar" || fn === "app_cliente_transferencia") void procesarColaWhatsApp();
      await qc.invalidateQueries({ queryKey: llave });
      return true;
    } catch (e) { toast.error((e as Error).message); return false; }
  };
  const porRevisar = data?.contratada ? data.transferencias.filter((t) => t.pendiente).length : 0;
  const tab = q.get("tab") ?? (data?.config?.activa === false ? "configurar" : "transferencias");

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-60" /><Skeleton className="h-96 w-full" /></div>;
  if (isError || !data) return <p className="py-10 text-center text-sm">No se pudo cargar. <Button variant="link" className="px-1" onClick={() => refetch()}>Reintentar</Button></p>;
  if (!data.contratada) return (
    <>
      <PageHeader title="App de clientes" />
      <Card><CardContent className="mx-auto max-w-lg py-14 text-center"><p className="text-lg font-bold">Tu empresa todavía no la tiene</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Tus clientes ven cuánto deben, cuándo les toca y sus recibos. Pagan con tarjeta o suben su transferencia, y piden su renovación desde el celular.</p></CardContent></Card>
    </>
  );
  const enlace = `https://finamec.com/c/${data.config.slug}`;
  return (
    <div className="space-y-4">
      <PageHeader title="App de clientes" description={data.config.activa ? enlace.replace("https://", "") : "Apagada: tus clientes no pueden entrar"} actions={data.config.activa && (
        <>
          <Button variant="outline" onClick={() => navigator.clipboard.writeText(enlace).then(() => toast.success("Enlace copiado"), () => toast.error("No se pudo copiar"))}><Copy className="mr-2 h-4 w-4" />Copiar enlace</Button>
          <Button variant="outline" asChild><a href={`/c/${data.config.slug}`} target="_blank" rel="noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Abrir</a></Button>
        </>
      )} />
      <Tabs value={tab} onValueChange={(t) => setQ({ tab: t }, { replace: true })}>
        <TabsList className="grid h-auto w-full max-w-2xl grid-cols-2 sm:grid-cols-4"><TabsTrigger value="transferencias">Transferencias{porRevisar > 0 && ` (${porRevisar})`}</TabsTrigger><TabsTrigger value="clientes">Clientes</TabsTrigger><TabsTrigger value="promociones">Promociones</TabsTrigger><TabsTrigger value="configurar">Configurar</TabsTrigger></TabsList>
        <TabsContent value="transferencias" className="mt-4"><Transferencias lista={data.transferencias} cajas={data.cajas} conCuenta={!!data.config.cuenta} ocupado={m.isPending} hacer={hacer} /></TabsContent>
        <TabsContent value="clientes" className="mt-4"><Clientes lista={data.clientes} whatsapp={data.whatsapp} activa={data.config.activa} ocupado={m.isPending} hacer={hacer} /></TabsContent>
        <TabsContent value="promociones" className="mt-4"><Promociones color={data.config.color} activa={data.config.activa} ocupado={m.isPending} hacer={hacer} /></TabsContent>
        <TabsContent value="configurar" className="mt-4"><Configurar key={JSON.stringify(data.config)} c={data.config} planes={data.planes} tarjeta={data.tarjeta} ocupado={m.isPending} hacer={hacer} /></TabsContent>
      </Tabs>
    </div>
  );
}
