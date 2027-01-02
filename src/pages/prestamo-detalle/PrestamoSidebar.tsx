import { esInteres, nombreTipo, porPeriodo } from "@/lib/soloInteres";
import { Link } from "react-router-dom";
import { Route } from "lucide-react";
import { cn, $$, fmtDate, fmtDateTime } from "@/lib/utils";
import { estadoBadge, dashStr, type PrestamoDetalle, type CuotaAmort, type PagoRow } from "./utils";
import { SidebarField } from "./ui";

interface PrestamoSidebarProps {
  prestamo: PrestamoDetalle;
  cliente: PrestamoDetalle["clientes"];
  caja: PrestamoDetalle["cajas"];
  ruta: PrestamoDetalle["rutas"];
  cobradoresAll: { id: string; nombre: string }[];
  cuotasVencidas: number;
  diasMora: number;
  estado: string;
  isCancelado: boolean;
  proximaCuota: CuotaAmort | undefined;
  setReasignarOpen: (open: boolean) => void;
  ultimoPago: PagoRow | null;
}

export function PrestamoSidebar({
  prestamo, cliente, caja, ruta, cobradoresAll, cuotasVencidas, diasMora, estado,
  isCancelado, proximaCuota, setReasignarOpen, ultimoPago,
}: PrestamoSidebarProps) {
  const interes = esInteres(prestamo.modalidad);
  return (
    <div className="space-y-4 md:space-y-5">
      {/* Datos del Préstamo */}
      <div>
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground mb-3">Datos del Préstamo</h3>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-1 2xl:grid-cols-2">
          <SidebarField full label="CLIENTE" value={
            cliente ? <Link to={`/clientes/${cliente.id}`} className="text-primary hover:underline font-medium">{cliente.nombre_completo}</Link> : "—"
          } />
          <SidebarField label="EMPRESA" value={dashStr(prestamo.empresa)} />
          <SidebarField label="COBRADOR" value={cobradoresAll.find((c) => c.id === prestamo.cobrador_id)?.nombre || "Sin asignar"} />
          <SidebarField label="RUTA" value={
            <span className="flex items-center gap-1.5">
              {ruta?.nombre || "—"}
              {!isCancelado && <button onClick={() => setReasignarOpen(true)} className="text-primary hover:text-primary/80 transition-colors" title="Reasignar">
                <Route className="h-3 w-3" />
              </button>}
            </span>
          } />
          <SidebarField label="CAJA" value={caja?.nombre || "—"} />
          {prestamo.codigo_interno && (
            <SidebarField label="CÓD. INTERNO" value={<span className="font-mono font-semibold">{prestamo.codigo_interno}</span>} />
          )}
          <SidebarField label="F. REGISTRO" value={fmtDate(prestamo.fecha_registro)} />
          <SidebarField label="F. PRIMER PAGO" value={fmtDate(prestamo.fecha_primer_pago)} />
        </div>
      </div>

      <div className="border-t border-[hsl(220,14%,91%)]" />

      {/* Configuración del Crédito */}
      <div>
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground mb-3">Configuración del Crédito</h3>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-1 2xl:grid-cols-2">
          <SidebarField label="MODALIDAD" value={nombreTipo(prestamo.modalidad)} />
          <SidebarField label="MONTO" value={$$(prestamo.monto_solicitado)} />
          <SidebarField label={interes ? "PAGA" : "CUOTAS"} value={interes ? `Cada ${porPeriodo(prestamo.frecuencia)}, sin fecha final` : `${prestamo.num_cuotas} — ${prestamo.frecuencia}`} />
          <SidebarField label="TASA INTERÉS" value={prestamo.tasa_interes ? `${prestamo.tasa_interes}%` : "—"} />
          <SidebarField label={interes ? "INTERÉS ACTUAL" : "CUOTA"} value={$$(prestamo.cuota_calculada)} />
          {interes ? <SidebarField label="AL LIQUIDAR" value={prestamo.interes_por_dias ? "Solo días pasados" : "Periodo completo"} />
            : <SidebarField label="REDONDEADA" value={prestamo.cuota_redondeada ? $$(prestamo.cuota_redondeada) : "—"} />}
          <SidebarField label="MORA" value={prestamo.tipo_mora ? `${prestamo.tipo_mora} — ${prestamo.valor_mora}${prestamo.tipo_mora === "porcentaje" ? "%" : ""}` : "—"} />
          <SidebarField label="GASTOS LEG." value={$$(prestamo.gastos_legales)} />
        </div>
      </div>

      <div className="border-t border-[hsl(220,14%,91%)]" />

      {/* Estado del Préstamo */}
      <div>
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground mb-3">Estado del Préstamo</h3>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-1 2xl:grid-cols-2">
          <SidebarField label="ESTADO" value={
            <span className={cn("inline-flex items-center rounded-md px-2.5 py-0.5 text-[12px] font-medium", estadoBadge[estado])}>{estado}</span>
          } />
          {cuotasVencidas > 0 && (
            <SidebarField label="DÍAS MORA" value={<span className="text-destructive font-bold text-[14px]">{diasMora}</span>} />
          )}
          {proximaCuota && (
            <SidebarField full label={interes ? "PRÓXIMO INTERÉS" : "PRÓXIMA CUOTA"} value={`${interes ? "" : `#${proximaCuota.num_cuota} — `}${fmtDate(proximaCuota.fecha_vencimiento)} — ${$$(proximaCuota.capital_interes)}`} />
          )}
          {ultimoPago && (
            <SidebarField full label="ÚLTIMO PAGO" value={`${fmtDate(ultimoPago.created_at)} — ${$$(Number(ultimoPago.monto_recibido))}`} />
          )}
          {prestamo.notas && (
            <SidebarField full label="NOTAS" value={<span className="italic text-muted-foreground">{prestamo.notas}</span>} />
          )}
          {prestamo.reestructurado_de && (
            <SidebarField full label="REESTRUCTURADO DE" value={
              <Link to={`/prestamos/${prestamo.reestructurado_de}`} className="text-primary hover:underline text-[12px]">
                PRE-{prestamo.reestructurado_de.slice(0, 8)}
              </Link>
            } />
          )}
          {prestamo.cancelado_en && (
            <SidebarField full label="CANCELADO/REEST." value={
              <span className="text-destructive text-[12px]">
                {fmtDateTime(prestamo.cancelado_en)}
                {prestamo.motivo_cancelacion && <><br /><span className="italic text-muted-foreground">{prestamo.motivo_cancelacion}</span></>}
              </span>
            } />
          )}
        </div>
      </div>
    </div>
  );
}
