import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PagoModal } from "@/components/PagoModal";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { hoyNegocio } from "@/lib/fechaNegocio";
import { montoSugerido, type Parada } from "@/lib/ruta";
import { rpc } from "@/lib/supabaseQuery";
import { cuotasPorCobrar, type CuotaPago } from "../cuotas";
import { useCajasAll } from "../hooks";
import { HojaCobro } from "./HojaCobro";
import { HojaCobroVarios } from "./HojaCobroVarios";
import { Aviso, Hoja } from "./piezas";
import { useComprobante } from "./useComprobante";

/** Cobrar a un cliente desde cualquier pantalla: trae sus créditos vigentes y abre el cobro que corresponde. */
export function CobrarCliente({ clienteId, nombre, cerrar }: { clienteId: string; nombre: string; cerrar: () => void }) {
  const { empresaId } = useEmpresa();
  const comprobante = useComprobante();
  const { data: cajas = [] } = useCajasAll(empresaId);
  const { data, error } = useQuery({
    queryKey: ["cliente-creditos", clienteId], staleTime: 0, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await rpc<{ creditos: Parada[]; otros: number }>("cliente_creditos", { p_cliente: clienteId });
      if (error || !data) throw error ?? new Error("Sin respuesta del servidor");
      return data;
    },
  });
  const [completo, setCompleto] = useState<{ parada: Parada; cuotas: CuotaPago[]; abono?: number } | null>(null);
  // Se conserva lo que se abrió: al guardar, la lista se actualiza por detrás del comprobante.
  const [abiertos, setAbiertos] = useState<Parada[] | null>(null);
  const vigentes = data?.creditos.filter((c) => c.saldo > 0);
  if (vigentes?.length && !abiertos) setAbiertos(vigentes);

  const abrirCompleto = async (p: Parada, abono?: number) => {
    try { setCompleto({ parada: p, cuotas: await cuotasPorCobrar(p.id), abono }); } catch { toast.error("No se pudieron cargar las cuotas"); }
  };

  if (completo) return (
    <PagoModal open onOpenChange={(o) => !o && cerrar()} prestamoId={completo.parada.id} cuotasPendientes={completo.cuotas} cajas={cajas}
      rutaId={completo.parada.rutaId} cobradorId={completo.parada.cobradorId} montoInicial={completo.abono ?? montoSugerido(completo.parada, hoyNegocio())} excedenteInicial={completo.abono ? "menos_cuotas" : undefined} />
  );
  if (!abiertos) return (
    <Hoja abierta cerrar={cerrar} titulo={nombre}>
      {error ? <Aviso titulo="No se pudieron cargar sus créditos">Revisa tu conexión.</Aviso>
        : vigentes ? <Aviso titulo="No tiene créditos por cobrar" /> : <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
    </Hoja>
  );
  return abiertos.length > 1
    ? <HojaCobroVarios creditos={abiertos} otros={data?.otros} cajas={cajas} cerrar={cerrar} masOpciones={(p) => abrirCompleto(p)} comprobante={comprobante} />
    : <HojaCobro parada={abiertos[0]} cajas={cajas} cerrar={cerrar} masOpciones={(abono) => abrirCompleto(abiertos[0], abono)} comprobante={comprobante} />;
}
