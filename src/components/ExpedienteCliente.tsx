import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileSignature, FolderOpen, Loader2, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ContinuarEnCelular } from "@/components/ContinuarEnCelular";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PhotoLightbox } from "@/components/shared/PhotoLightbox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useEnlaces, useExpediente } from "@/hooks/useExpediente";
import { useCan } from "@/hooks/usePermisos";
import { abrirEnlace } from "@/lib/archivos";
import { rpc } from "@/lib/supabaseQuery";
import { FOTOS, nombreFoto, type ArchivoExpediente } from "@/lib/tramite";
import { fmtDate, fmtDateTime } from "@/lib/utils";

/** Pestaña Documentos del cliente: sus fotos y sus contratos firmados. */
export function ExpedienteCliente({ clienteId, nombre, telefono }: { clienteId: string; nombre: string; telefono: string | null }) {
  const qc = useQueryClient();
  const borrar = useCan("clientes", "editar");
  const { data = [], isLoading, error, refetch } = useExpediente(clienteId);
  const lugar = (a: ArchivoExpediente) => FOTOS.findIndex((f) => f.tipo === a.tipo);
  const fotos = data.filter((a) => a.tipo !== "contrato").sort((a, b) => lugar(a) - lugar(b)), contratos = data.filter((a) => a.tipo === "contrato");
  const { data: enlaces } = useEnlaces(data.map((a) => a.ruta));
  const [pedir, setPedir] = useState(false);
  const [vista, setVista] = useState<ArchivoExpediente | null>(null);
  const [quitar, setQuitar] = useState<ArchivoExpediente | null>(null);

  const eliminar = async () => {
    const { error: e } = await rpc("expediente_borrar", { p_id: quitar!.id });
    if (e) toast.error(e.message);
    else { toast.success("Foto borrada"); await qc.invalidateQueries({ queryKey: ["expediente", clienteId] }); }
    setQuitar(null);
  };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 gap-3">
          <CardTitle className="text-base">Fotos</CardTitle>
          <Button size="sm" className="h-10 bg-[#D90D45] hover:bg-[#B90A3A]" onClick={() => setPedir(true)}><Smartphone className="mr-1.5 h-4 w-4" />Continuar en el celular</Button>
        </CardHeader>
        <CardContent>
          {isLoading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            : error ? <div className="py-8 text-center"><p className="text-sm text-muted-foreground">No se pudieron cargar.</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Reintentar</Button></div>
            : !fotos.length ? <div className="py-10 text-center"><FolderOpen className="mx-auto h-10 w-10 text-muted-foreground/60" /><p className="mt-3 text-sm font-semibold">Aún no hay fotos</p><p className="text-sm text-muted-foreground">Pide la INE, la selfie y el comprobante desde un celular.</p></div>
            : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {fotos.map((a) => (
                  <li key={a.id} className="group relative">
                    <button type="button" onClick={() => setVista(a)} className="block w-full text-left">
                      <span className="block aspect-[4/3] overflow-hidden rounded-xl bg-muted">{enlaces?.[a.ruta] && <img src={enlaces[a.ruta]} alt={nombreFoto(a.tipo)} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />}</span>
                      <span className="mt-1.5 block truncate text-sm font-semibold">{nombreFoto(a.tipo)}</span>
                      <span className="block text-xs text-muted-foreground">{fmtDate(a.fecha)}</span>
                    </button>
                    {borrar && <button type="button" aria-label={`Borrar ${nombreFoto(a.tipo)}`} onClick={() => setQuitar(a)} className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-lg bg-black/60 text-white hover:bg-black/80"><Trash2 className="h-4 w-4" /></button>}
                  </li>
                ))}
              </ul>
            )}
        </CardContent>
      </Card>
      {contratos.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Contratos firmados</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/70">
              {contratos.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#DCFCE7]"><FileSignature className="h-5 w-5 text-[#15803D]" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{a.folio ?? "Contrato"}</span><span className="block text-xs text-muted-foreground">Firmado el {fmtDateTime(a.fecha)}</span></span>
                  <Button variant="outline" size="sm" className="h-10" disabled={!enlaces?.[a.ruta]} onClick={() => void abrirEnlace(enlaces![a.ruta])}>Ver PDF</Button>
                  {a.codigo && <Button variant="ghost" size="sm" className="h-10" onClick={() => void abrirEnlace(`/f/${a.codigo}`)}><ExternalLink className="mr-1 h-4 w-4" />Comprobante</Button>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <ContinuarEnCelular open={pedir} onOpenChange={setPedir} clienteId={clienteId} clienteNombre={nombre} telefono={telefono} />
      {vista && enlaces?.[vista.ruta] && <PhotoLightbox open onOpenChange={(v) => !v && setVista(null)} src={enlaces[vista.ruta]} alt={nombreFoto(vista.tipo)} />}
      <ConfirmDialog open={!!quitar} onOpenChange={(v) => !v && setQuitar(null)} title="Borrar foto" description={quitar ? `Se borrará "${nombreFoto(quitar.tipo)}" del ${fmtDate(quitar.fecha)}. No se puede recuperar.` : ""} onConfirm={eliminar} />
    </div>
  );
}
