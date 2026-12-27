import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banknote, CalendarCheck, CalendarClock, FilePlus2, Link2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { PagoModal } from "@/components/PagoModal";
import { PromesaModal } from "@/components/PromesaModal";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useHadesConfig } from "@/hooks/useHadesConfig";
import { useCan } from "@/hooks/usePermisos";
import { llamarFuncion } from "@/lib/funciones";
import { textoCredito, type Conversacion, type Credito, type Ficha } from "@/lib/mensajes";
import { $$ } from "@/lib/utils";
import { cuotasPorCobrar, type CuotaPago } from "@/pages/cobrador-view/cuotas";
import { useCajasAll } from "@/pages/cobrador-view/hooks";
import type { Accion } from "./piezas";

type Que = "cobrar" | "promesa" | "link";

/** Cobrar, tomar promesa, mandar link y prestar sin salir del chat. */
export function useCredito(c: Conversacion, ficha: Ficha | undefined, poner: (t: string) => void) {
  const { empresaId } = useEmpresa();
  const ir = useNavigate(), qc = useQueryClient();
  const puedeCobrar = useCan("pagos", "agregar"), puedePrometer = useCan("promesas", "agregar"), puedePrestar = useCan("prestamos", "agregar"), puedeSolicitar = useCan("solicitudes", "agregar");
  const { data: cfg } = useHadesConfig();
  const { data: cajas = [] } = useCajasAll(empresaId);
  const [elige, setElige] = useState<Que | null>(null);
  const [abierto, setAbierto] = useState<{ que: Que; p: Credito; cuotas: CuotaPago[] } | null>(null);
  const creditos = ficha?.creditos ?? [];
  const alDia = () => void qc.invalidateQueries({ queryKey: ["wa", "ficha", c.id] });

  const empezar = useMutation({
    mutationFn: async ({ que, p }: { que: Que; p: Credito }) => {
      if (que === "link") {
        const { link, monto } = await llamarFuncion<{ link: string; monto: number }>("hades-cobro", { action: "crear", prestamo_id: p.id, enviar: false });
        poner(`Puedes pagar ${$$(monto)}${p.folio ? ` de tu crédito ${p.folio}` : ""} aquí: ${link}`);
        alDia();
        return;
      }
      const cuotas = await cuotasPorCobrar(p.id);
      if (!cuotas.length) throw new Error("Este crédito ya no tiene cuotas por cobrar");
      setAbierto({ que, p, cuotas });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const iniciar = (que: Que) => (creditos.length === 1 ? empezar.mutate({ que, p: creditos[0] }) : setElige(que));
  const cerrar = (o: boolean) => { if (!o) { setAbierto(null); alDia(); } };

  const hay = creditos.length > 0, cliente = c.cliente_id;
  const botones: (Accion | false)[] = [
    hay && puedeCobrar && { id: "cobrar", texto: "Cobrar", icono: Banknote, hacer: () => iniciar("cobrar") },
    hay && puedePrometer && { id: "promesa", texto: "Promesa", icono: CalendarCheck, hacer: () => iniciar("promesa") },
    hay && puedeCobrar && cfg?.stripe_estado === "activo" && { id: "link", texto: "Link de pago", icono: Link2, hacer: () => iniciar("link") },
    c.tipo === "cliente" && puedePrestar ? { id: "prestar", texto: "Nuevo préstamo", icono: FilePlus2, hacer: () => ir(cliente ? `/prestamos/nuevo?clienteId=${cliente}` : "/prestamos/nuevo") }
      : c.tipo !== "equipo" && puedeSolicitar && { id: "solicitud", texto: "Nueva solicitud", icono: FilePlus2, hacer: () => ir("/solicitudes/nueva") },
  ];
  const datos: Accion[] = hay ? [
    { id: "hoy", texto: "Lo que debe hoy", icono: Banknote, hacer: () => poner(textoCredito(creditos, "hoy")) },
    { id: "proximo", texto: "Su próximo pago", icono: CalendarClock, hacer: () => poner(textoCredito(creditos, "proximo")) },
    { id: "saldo", texto: "Su saldo total", icono: Wallet, hacer: () => poner(textoCredito(creditos, "saldo")) },
  ] : [];
  const primera = abierto?.cuotas[0];
  const dialogos = (
    <>
      {elige && (
        <Dialog open onOpenChange={(o) => !o && setElige(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader><DialogTitle>Elige el crédito</DialogTitle><DialogDescription>{c.nombre} tiene {creditos.length} créditos.</DialogDescription></DialogHeader>
            <ul className="space-y-2">{creditos.map((p) => <li key={p.id}><button type="button" onClick={() => { empezar.mutate({ que: elige, p }); setElige(null); }} className="flex w-full items-center justify-between gap-3 rounded-xl border bg-card p-3 text-left text-sm hover:border-primary"><span><b className="block">{p.folio ?? "Préstamo"}</b><span className="text-xs text-muted-foreground">Saldo {$$(p.saldo)}</span></span><span className={p.vencido > 0 ? "font-semibold text-destructive" : "text-success"}>{p.vencido > 0 ? `Debe ${$$(p.vencido)}` : "Al corriente"}</span></button></li>)}</ul>
          </DialogContent>
        </Dialog>
      )}
      {abierto?.que === "cobrar" && <PagoModal open onOpenChange={cerrar} prestamoId={abierto.p.id} cuotasPendientes={abierto.cuotas} cajas={cajas} montoInicial={abierto.p.vencido || primera?.saldo_total} />}
      {abierto?.que === "promesa" && primera && <PromesaModal open onOpenChange={cerrar} prestamoId={abierto.p.id} cuotaNum={primera.num_cuota} cuotaId={primera.id} saldoTotal={primera.saldo_total} fechaVencimiento={primera.fecha_vencimiento} />}
    </>
  );
  return { botones: botones.filter((a): a is Accion => !!a), datos, dialogos, ocupado: empezar.isPending };
}
