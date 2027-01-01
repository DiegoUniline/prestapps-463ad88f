import { useState } from "react";
import { BadgeCheck, Loader2, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { ContinuarEnCelular } from "@/components/ContinuarEnCelular";
import { Button } from "@/components/ui/button";
import { useExpediente } from "@/hooks/useExpediente";
import { abrirEnlace } from "@/lib/archivos";
import { enlacesExpediente } from "@/lib/tramite";
import { fmtDate } from "@/lib/utils";

/** En el préstamo: firmar en el celular, o ver el contrato si ya está firmado. */
export function FirmaPrestamo({ prestamo, cliente, estado, folio }: { prestamo: { id: string }; cliente: { id: string; nombre_completo: string; telefono: string | null }; estado: string; folio: string }) {
  const { data, isSuccess } = useExpediente(cliente.id);
  const [abierto, setAbierto] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const firmado = data?.find((a) => a.tipo === "contrato" && a.prestamo === prestamo.id);
  const ver = async () => {
    setBuscando(true);
    try { void abrirEnlace((await enlacesExpediente([firmado!.ruta]))[firmado!.ruta]); } catch { toast.error("No se pudo abrir el contrato"); } finally { setBuscando(false); }
  };
  return (
    <>
      {firmado && (
        <Button variant="secondary" size="sm" className="h-8 bg-[#DCFCE7] text-[11px] text-[#14532D] hover:bg-[#BBF7D0] md:text-[12px]" disabled={buscando} onClick={ver}>
          {buscando ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <BadgeCheck className="mr-1 h-3.5 w-3.5" />}Firmado {fmtDate(firmado.fecha)}
        </Button>
      )}
      {isSuccess && (
        <Button variant="secondary" size="sm" className="h-8 text-[11px] text-muted-foreground hover:text-primary md:text-[12px]" onClick={() => setAbierto(true)}>
          <Smartphone className="mr-1 h-3.5 w-3.5" />{firmado ? "Pedir fotos o firma" : "Firmar en el celular"}
        </Button>
      )}
      <ContinuarEnCelular open={abierto} onOpenChange={setAbierto} clienteId={cliente.id} clienteNombre={cliente.nombre_completo} telefono={cliente.telefono} prestamo={{ id: prestamo.id, folio, firmable: !["Liquidado", "Cancelado", "Reestructurado"].includes(estado) }} />
    </>
  );
}
