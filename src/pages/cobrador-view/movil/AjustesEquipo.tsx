import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { FaceIdAjuste } from "@/components/FaceId";
import { olvidarPin, useBoveda } from "@/lib/boveda";
import { admiteImpresora, ajustesImpresora, conectarImpresora, guardarAjustes, imprimir } from "@/lib/impresora";
import { escpos } from "@/lib/ticket";
import { puente } from "@/lib/puente";
import { errorMessage } from "@/lib/utils";
import { Ficha } from "./piezas";

/** PIN e impresora de este teléfono. */
export function AjustesEquipo({ crearPin }: { crearPin: () => void }) {
  const { estado, userId } = useBoveda();
  const [imp, setImp] = useState(ajustesImpresora);
  const [ocupado, setOcupado] = useState(false);
  const cambiar = (a: Partial<typeof imp>) => { guardarAjustes(a); setImp(ajustesImpresora()); };

  const probar = async () => {
    setOcupado(true);
    try {
      await conectarImpresora(true);
      await imprimir(escpos([{ t: "FINAMEC", estilo: "titulo" }, "raya", { t: "Impresora lista", estilo: "centro" }, { izq: "Papel", der: `${imp.ancho} mm` }], imp.ancho));
      toast.success("Impresora conectada");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <>
      <FaceIdAjuste />
      <section className="rounded-2xl border border-border/70 bg-card p-4">
        <h2 className="text-sm font-bold">Trabajar sin señal</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{estado === "abierto" ? "Tu ruta se guarda cifrada en este teléfono por 24 horas." : "Crea un PIN para guardar tu ruta y abrirla sin internet."}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={crearPin} className="h-11 flex-1 rounded-xl bg-muted text-sm font-semibold">{estado === "abierto" ? "Cambiar PIN" : "Crear PIN"}</button>
          {estado === "abierto" && userId && (
            <button type="button" onClick={() => confirm("Se borrará la ruta guardada en este teléfono. ¿Quitar el PIN?") && void olvidarPin(userId)} className="h-11 flex-1 rounded-xl bg-muted text-sm font-semibold">Quitar PIN</button>
          )}
        </div>
      </section>
      <section className="rounded-2xl border border-border/70 bg-card p-4">
        <h2 className="text-sm font-bold">Impresora de comprobantes</h2>
        {admiteImpresora() ? (
          <>
            <div className="mt-3 flex gap-2">
              {([58, 80] as const).map((a) => <Ficha key={a} className="flex-1" activa={imp.ancho === a} onClick={() => cambiar({ ancho: a })}>Papel de {a} mm</Ficha>)}
            </div>
            <label className="mt-3 flex min-h-11 items-center justify-between text-sm">Imprimir al cobrar<Switch checked={imp.auto} onCheckedChange={(auto) => cambiar({ auto })} /></label>
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm"><span>Código QR para comprobar el pago<span className="block text-xs text-muted-foreground">Apágalo si tu impresora saca signos raros</span></span><Switch checked={!!imp.qr} onCheckedChange={(qr) => cambiar({ qr })} /></label>
            <button type="button" disabled={ocupado} onClick={probar} className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-muted text-sm font-semibold disabled:opacity-50">
              {ocupado && <Loader2 className="h-4 w-4 animate-spin" />}Conectar y probar
            </button>
          </>
        ) : <p className="mt-0.5 text-[13px] text-muted-foreground">{puente() ? "El comprobante se comparte por WhatsApp, mensaje o AirPrint." : "Este navegador no imprime por Bluetooth: el comprobante se comparte por WhatsApp o mensaje. Para imprimir, usa Chrome en Android."}</p>}
      </section>
      <Link to="/cuenta" className="flex min-h-12 items-center justify-between rounded-2xl border border-border/70 bg-card px-4 text-sm font-bold">Mi cuenta y privacidad<ChevronRight className="h-4 w-4 text-muted-foreground" /></Link>
    </>
  );
}
