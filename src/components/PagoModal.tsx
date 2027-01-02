import { useMemo, useState } from "react";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { keepPreviousData, useQueryClient, useQuery } from "@tanstack/react-query";
import { useGeoLocation } from "@/hooks/useGeoLocation";
import { supabase } from "@/integrations/supabase/client";
import { esOperacionYaGuardada, rpcRegistrarPagoCompleto } from "@/lib/rpcIntegridad";
import { useCan } from "@/hooks/usePermisos";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useMetodosPagoActivos } from "@/hooks/useCatalogos";
import { useAuthStore } from "@/stores/authStore";
import { useCurrentUserRole } from "@/hooks/useCurrentUserRole";
import { toast } from "sonner";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { QuickCreateDialog, EntityType } from "@/components/shared/QuickCreateDialog";
import { Separator } from "@/components/ui/separator";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { ElegirExcedente, PanelCondonar } from "@/components/cobro";
import { CobroInteres } from "@/components/soloInteres";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { type Condonar, deInteres, type Excedente, leerCobroOpciones, puedeCondonar, repartirPago } from "@/lib/cobroOpciones";
import { cn, $$, errorMessage } from "@/lib/utils";
import { HandCoins, Info, Loader2, AlertTriangle, CalendarIcon } from "lucide-react";

interface Cuota {
  id: string;
  num_cuota: number;
  saldo_mora: number;
  saldo_interes: number;
  saldo_capital: number;
  saldo_total: number;
  mora_pagada: number;
  interes_pagado: number;
  capital_pagado: number;
  status: string;
  fecha_vencimiento: string;
}

interface PagoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prestamoId: string;
  cuotasPendientes: Cuota[];
  cajas: { id: string; nombre: string }[];
  rutaId?: string | null;
  cobradorId?: string | null;
  montoInicial?: number;
  /** Qué hacer con lo que sobre, si ya se eligió antes de abrir. */
  excedenteInicial?: Excedente;
}

const NADA: Condonar = { mora: 0, interes: 0, motivo: "" };

export function PagoModal({ open, onOpenChange, prestamoId, cuotasPendientes, cajas, rutaId, cobradorId, montoInicial, excedenteInicial = "adelantar" }: PagoModalProps) {
  const queryClient = useQueryClient();
  const { empresaId } = useEmpresa();
  const geo = useGeoLocation();
  const user = useAuthStore((s) => s.user);
  const { role } = useCurrentUserRole();
  const { data: metodosPago = [] } = useMetodosPagoActivos();

  // Only admin can override the cobrador assignment
  const isAdmin = role === "admin";
  // Sin permiso de editar pagos, el servidor registra siempre la fecha de hoy
  const puedeCambiarFecha = useCan("pagos", "editar");
  const { data: cobradores = [] } = useQuery({
    queryKey: ["profiles-cobradores", empresaId],
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, nombre_completo")
        .eq("empresa_id", empresaId)
        .eq("activo", true)
        .order("nombre_completo");
      return data || [];
    },
    enabled: isAdmin && open,
  });

  const [montoRecibido, setMontoRecibido] = useState("");
  const [modo, setModo] = useState<Excedente>(excedenteInicial);
  const [condonar, setCondonar] = useState<Condonar>(NADA);
  const [metodo, setMetodo] = useState("");
  const [cajaId, setCajaId] = useState(cajas[0]?.id || "");
  const [fechaPago, setFechaPago] = useState<Date>(new Date());
  const [selectedCobradorId, setSelectedCobradorId] = useState<string>(cobradorId || "");
  const [saving, setSaving] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [quickCreate, setQuickCreate] = useState<EntityType | null>(null);

  // Set default payment method when catalog loads
  if (metodosPago.length > 0 && !metodo) {
    setMetodo(metodosPago[0].nombre);
  }
  // Las cajas pueden llegar después de abrir la pantalla
  if (cajas.length > 0 && !cajaId) {
    setCajaId(cajas[0].id);
  }

  // Sync selectedCobradorId: prefer prop, fallback to current user
  if (open && !initialized) {
    if (cobradorId) {
      setSelectedCobradorId(cobradorId);
    } else if (user?.id) {
      setSelectedCobradorId(user.id);
    }
  }
  if (!open && selectedCobradorId !== (cobradorId || user?.id || "")) {
    setSelectedCobradorId(cobradorId || user?.id || "");
  }

  // Pre-fill monto when modal opens with montoInicial
  if (open && montoInicial && !initialized) {
    setMontoRecibido(montoInicial.toFixed(2));
    setInitialized(true);
  }
  if (!open && initialized) {
    setInitialized(false);
  }

  const totalAdeudado = cuotasPendientes.reduce((s, c) => s + c.saldo_total, 0);
  const montoNum = parseFloat(montoRecibido) || 0;
  const condonado = Math.round((condonar.mora + condonar.interes) * 100) / 100;

  // La base dice cuánto sobra, cómo queda con cada opción y qué puede condonar este usuario.
  const pedido = { monto: montoNum, fecha: format(fechaPago, "yyyy-MM-dd"), mora: condonar.mora, interes: condonar.interes };
  const clave = useDebouncedValue(JSON.stringify(pedido), 350);
  const { data: datos, isPlaceholderData, isFetching } = useQuery({
    queryKey: ["cobro-opciones", prestamoId, clave],
    queryFn: () => { const q = JSON.parse(clave) as typeof pedido; return leerCobroOpciones(prestamoId, q.monto, q.fecha, q); },
    enabled: open && !!prestamoId,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const alDia = !!datos && !isPlaceholderData && !isFetching && clave === JSON.stringify(pedido);
  const ofrece = !!datos?.abono && !!datos.opciones;
  const abono = ofrece && modo !== "adelantar" ? datos.sobra : 0;

  // Solo intereses: la base reparte y dice cómo queda.
  const interes = deInteres(datos);
  // Se propone solo el interés que ya se debe: lo demás sería un abono a capital que nadie pidió.
  const [propuesto, setPropuesto] = useState(false);
  if (!open && propuesto) setPropuesto(false);
  if (open && interes && alDia && !propuesto) {
    setPropuesto(true);
    if (montoNum === (montoInicial ?? 0)) setMontoRecibido(interes.debe > 0 ? interes.debe.toFixed(2) : "");
  }

  const distribution = useMemo(() => repartirPago(cuotasPendientes, montoNum - abono, condonar), [cuotasPendientes, montoNum, abono, condonar]);
  const totalAplicado = distribution.reduce((s, d) => s + d.total, 0) + abono;
  const sobrante = abono > 0 ? 0 : montoNum - totalAplicado;
  const cuotasCubiertas = distribution.filter((d) => d.cubierta).length;

  const conOpciones = abono > 0 || condonado > 0;
  const condonaBien = condonado === 0 || (!!datos && condonar.mora <= datos.mora + 0.009 && condonar.interes <= datos.interes + 0.009 && !!condonar.motivo.trim() && puedeCondonar(datos, condonar));
  // Con abono o condonación se confirma solo con los números recién calculados.
  const canSubmit = interes ? montoNum > 0 && cajaId && condonaBien && alDia && montoNum <= interes.liquida + 0.009 && !saving : montoNum > 0 && cajaId && totalAplicado > 0 && condonaBien && (!conOpciones || alDia) && sobrante <= 0.01 && !saving;

  const handleSubmit = async () => {
    setSaving(true);
    try {
      const effectiveCobradorId = selectedCobradorId || cobradorId || null;
      const fechaPagoStr = format(fechaPago, "yyyy-MM-dd");

      // Build distribution JSONB for the RPC
      const distJsonb = distribution.map((d) => ({
        cuotaId: d.cuotaId,
        mora: d.mora,
        interes: d.interes,
        capital: d.capital,
      }));

      // Una sola transacción: condonación + pago + amortización + caja + cobrador + estado
      const res = await rpcRegistrarPagoCompleto({
        prestamoId,
        cajaId,
        cobradorId: effectiveCobradorId,
        rutaId: rutaId || null,
        monto: montoNum,
        metodo,
        fechaPago: fechaPagoStr,
        gpsLat: geo.lat ?? null,
        gpsLng: geo.lng ?? null,
        distribution: interes || conOpciones ? null : distJsonb,
        opciones: conOpciones ? {
          ...(abono > 0 && modo !== "adelantar" && { excedente: modo }),
          ...(condonado > 0 && { mora: condonar.mora, interes: condonar.interes, motivo: condonar.motivo.trim() }),
        } : null,
      });

      // Invalidate all finance-related queries
      invalidateFinanceQueries(queryClient, { prestamoId });

      toast.success(res.repetida
        ? `El pago de ${$$(montoNum)} ya estaba registrado; no se duplicó`
        : `Pago de ${$$(montoNum)} registrado correctamente`);

      onOpenChange(false);
      setMontoRecibido("");
      setCondonar(NADA);
      setModo("adelantar");
      setFechaPago(new Date());
    } catch (err) {
      const msg = errorMessage(err) || String(err);
      // Sin respuesta del servidor el pago pudo guardarse: se muestra lo que hay en la base.
      invalidateFinanceQueries(queryClient, { prestamoId });
      if (esOperacionYaGuardada(err)) {
        toast.error(msg);
        onOpenChange(false);
      } else {
        toast.error("Error al registrar pago: " + msg);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] p-0 gap-0 max-h-[90vh] flex flex-col">
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle className="flex items-center gap-2 text-base">
            <HandCoins className="h-4 w-4 text-primary" />
            Registrar Pago
          </DialogTitle>
        </DialogHeader>

        <div className="px-5 space-y-4 pb-4 overflow-y-auto flex-1 min-h-0">
          {/* Summary bar */}
          {interes && <CobroInteres datos={interes} texto={montoRecibido} setTexto={setMontoRecibido} condonado={condonado} />}
          {!interes && <div className="bg-secondary rounded-lg px-4 py-3 flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">Total Adeudado</p>
              <p className="kpi-num text-lg font-semibold">{$$(totalAdeudado)}</p>
            </div>
            <div className="text-right">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-medium">Cuotas Pendientes</p>
              <p className="kpi-num text-lg font-semibold">{cuotasPendientes.filter(c => c.saldo_total > 0).length}</p>
            </div>
          </div>}

          {/* Input fields — 2x2 grid */}
          <div className="grid grid-cols-2 gap-3">
            {!interes && <div className="col-span-2">
              <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Monto Recibido ($)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={montoRecibido}
                onChange={(e) => setMontoRecibido(e.target.value)}
                className="mt-1 h-12 text-xl font-bold"
                autoFocus
              />
            </div>}
            {datos && (ofrece || datos.mora + datos.interes > 0.009) && (
              <div className="col-span-2 space-y-3">
                {ofrece && <ElegirExcedente datos={datos} modo={modo} elegir={setModo} />}
                <PanelCondonar prestamoId={prestamoId} datos={datos} c={condonar} cambiar={setCondonar} />
              </div>
            )}
            <div>
              <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Método de Pago</Label>
              <SearchableSelect
                options={metodosPago.map((m) => ({ value: m.nombre, label: m.nombre }))}
                value={metodo}
                onValueChange={setMetodo}
                placeholder="Seleccionar..."
                triggerClassName="mt-1"
                onCreate={() => setQuickCreate("metodo_pago")}
                createLabel="Crear método de pago"
              />
              {metodosPago.find((m) => m.nombre === metodo)?.requiere_validacion && (
                <div className="flex items-center gap-1.5 mt-1.5 text-amber-600 text-[11px]">
                  <AlertTriangle className="h-3 w-3" />
                  <span>Este método requiere validación de comprobante</span>
                </div>
              )}
            </div>
            <div>
              <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Caja Destino</Label>
              <SearchableSelect
                options={cajas.map((c) => ({ value: c.id, label: c.nombre }))}
                value={cajaId}
                onValueChange={setCajaId}
                placeholder="Seleccionar..."
                triggerClassName="mt-1"
                onCreate={() => setQuickCreate("caja")}
                createLabel="Crear nueva caja"
              />
            </div>
            {/* Cobrador selector — only admin can change it */}
            {isAdmin && (
              <div className="col-span-2">
                <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Cobrador (comisión)</Label>
                <SearchableSelect
                  options={cobradores.map((c) => ({ value: c.id, label: c.nombre_completo }))}
                  value={selectedCobradorId}
                  onValueChange={setSelectedCobradorId}
                  placeholder="Sin asignar"
                  triggerClassName="mt-1"
                />
                <p className="text-[10px] text-muted-foreground mt-1">
                  Se pre-asigna el cobrador del préstamo. Solo cambia si es necesario.
                </p>
              </div>
            )}
            {/* Read-only: Registrado por & Fecha/hora */}
            <div>
              <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Registrado por</Label>
              <Input
                value={user?.email || "—"}
                readOnly
                disabled
                className="mt-1 h-9 text-[13px] bg-muted"
              />
            </div>
            <div>
              <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Fecha/hora registro</Label>
              <Input
                value={format(new Date(), "dd/MM/yyyy HH:mm")}
                readOnly
                disabled
                className="mt-1 h-9 text-[13px] bg-muted"
              />
            </div>
            {puedeCambiarFecha && (
              <div className="col-span-2">
                <Label className="text-[12px] uppercase tracking-wider text-muted-foreground">Fecha de Pago</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      className={cn(
                        "mt-1 w-full h-9 justify-start text-left text-[13px] font-normal",
                        !fechaPago && "text-muted-foreground"
                      )}
                    >
                      <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                      {fechaPago ? format(fechaPago, "dd/MM/yyyy") : "Seleccionar fecha"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={fechaPago}
                      onSelect={(d) => d && setFechaPago(d)}
                      initialFocus
                      className={cn("p-3 pointer-events-auto")}
                    />
                  </PopoverContent>
                </Popover>
                <p className="text-[10px] text-muted-foreground mt-1">
                  Fecha en que se realizó el pago. El sistema registra automáticamente cuándo y quién lo capturó.
                </p>
              </div>
            )}
          </div>

          {/* Payment summary: Monto a Pagar vs Monto Pagado */}
          {!interes && (montoNum > 0 || condonado > 0) && (() => {
            // Monto a Pagar = valor de la cuota actual (saldo_capital + saldo_interes + saldo_mora)
            const cuotaActual = cuotasPendientes.find(c => c.saldo_total > 0);
            const montoCuota = datos && datos.debe + condonado > 0 ? datos.debe + condonado : cuotaActual ? cuotaActual.saldo_total : 0;
            const montoAPagar = Math.max(0, montoCuota - condonado);
            const diferencia = montoNum - montoAPagar;
            const isDeMenos = diferencia < -0.01;
            const isExacto = Math.abs(diferencia) <= 0.01;
            const isDeMas = diferencia > 0.01;
            return (
              <div className="bg-primary/5 border border-primary/20 rounded-lg px-4 py-3 space-y-2">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Monto a Pagar</p>
                    <p className="text-[15px] font-bold">{$$(montoAPagar)}</p>
                    {condonado > 0 && (
                      <p className="text-[10px] text-muted-foreground">({$$(montoCuota)} - {$$(condonado)} condonado)</p>
                    )}
                    {!condonado && cuotaActual && (
                      <p className="text-[10px] text-muted-foreground">{datos && datos.debe > 0 ? "Vencido y cuota de hoy" : `Cuota #${cuotaActual.num_cuota}`}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Monto Pagado</p>
                    <p className={cn("text-[15px] font-bold truncate", isDeMenos && "text-destructive", isExacto && "text-green-600", isDeMas && "text-blue-600")}>{$$(montoNum)}</p>
                    <p className={cn("text-[10px] font-medium", isDeMenos && "text-destructive", isExacto && "text-green-600", isDeMas && "text-blue-600")}>
                      {isDeMenos && `▼ ${$$( Math.abs(diferencia))} de menos`}
                      {isExacto && "✓ Exacto"}
                      {isDeMas && `▲ ${$$(diferencia)} de más`}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Monto a Aplicar</p>
                    <p className="text-[15px] font-bold text-primary truncate">{$$(montoNum + condonado)}</p>
                    {condonado > 0 && (
                      <p className="text-[10px] text-muted-foreground">({$$(montoNum)} + {$$(condonado)} condonado)</p>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Distribution preview */}
          {!interes && totalAplicado > 0 && (
            <>
              <Separator />
              <div>
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-2">
                  Distribución del pago
                </p>
                <div className="border rounded-lg overflow-hidden">
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="bg-table-header text-table-header-foreground">
                        <th className="px-3 py-1.5 text-left font-semibold text-[11px] uppercase tracking-wider">Cuota</th>
                        <th className="px-3 py-1.5 text-right font-semibold text-[11px] uppercase tracking-wider">A Mora</th>
                        <th className="px-3 py-1.5 text-right font-semibold text-[11px] uppercase tracking-wider">A Interés</th>
                        <th className="px-3 py-1.5 text-right font-semibold text-[11px] uppercase tracking-wider">A Capital</th>
                        <th className="px-3 py-1.5 text-right font-semibold text-[11px] uppercase tracking-wider">Total</th>
                        <th className="px-3 py-1.5 text-center font-semibold text-[11px] uppercase tracking-wider">Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {distribution.map((d) => {
                        const fullPaid = d.cubierta;
                        return (
                          <tr key={d.cuota} className="border-t border-border/50">
                            <td className="px-3 py-1.5 font-medium">#{d.cuota}</td>
                            <td className={cn("px-3 py-1.5 text-right", d.mora > 0 ? "text-destructive font-medium" : "text-muted-foreground/50")}>{$$(d.mora)}</td>
                            <td className={cn("px-3 py-1.5 text-right", d.interes === 0 && "text-muted-foreground/50")}>{$$(d.interes)}</td>
                            <td className={cn("px-3 py-1.5 text-right", d.capital === 0 && "text-muted-foreground/50")}>{$$(d.capital)}</td>
                            <td className="px-3 py-1.5 text-right font-medium">{$$(d.total)}</td>
                            <td className="px-3 py-1.5 text-center">
                              <span className={cn(
                                "inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-medium",
                                fullPaid ? "bg-badge-activo text-badge-activo-foreground" : "bg-badge-aldia text-badge-aldia-foreground"
                              )}>
                                {fullPaid ? "Cubierta" : "Parcial"}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {abono > 0 && (
                        <tr className="border-t border-border/50 bg-primary/5">
                          <td colSpan={3} className="px-3 py-1.5 font-semibold text-primary">Abono a capital</td>
                          <td className="px-3 py-1.5 text-right font-medium">{$$(abono)}</td>
                          <td className="px-3 py-1.5 text-right font-medium">{$$(abono)}</td>
                          <td />
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t bg-table-header font-semibold text-[12px]">
                        <td className="px-3 py-1.5">Total</td>
                        <td className="px-3 py-1.5 text-right">{$$(distribution.reduce((s, d) => s + d.mora, 0))}</td>
                        <td className="px-3 py-1.5 text-right">{$$(distribution.reduce((s, d) => s + d.interes, 0))}</td>
                        <td className="px-3 py-1.5 text-right">{$$(distribution.reduce((s, d) => s + d.capital, 0) + abono)}</td>
                        <td className="px-3 py-1.5 text-right">{$$(totalAplicado)}</td>
                        <td className="px-3 py-1.5 text-center text-muted-foreground">{cuotasCubiertas} cubierta{cuotasCubiertas !== 1 ? "s" : ""}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {sobrante > 0.01 && (
                <div className="bg-badge-juridico/30 border border-warning/30 rounded-lg px-4 py-2 text-[12px] text-warning-foreground flex items-center gap-2">
                  <Info className="h-3.5 w-3.5" />
                  Sobrante de <strong>{$$(sobrante)}</strong> — el préstamo debe menos que eso. Corrige el monto.
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="px-5 py-3 border-t bg-secondary/30">
          <Button variant="outline" size="sm" className="h-8 text-[13px]" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button size="sm" className="h-8 text-[13px]" disabled={!canSubmit} onClick={handleSubmit}>
            {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <HandCoins className="h-3.5 w-3.5 mr-1.5" />}
            {saving ? "Procesando..." : "Confirmar Pago"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {quickCreate && (
        <QuickCreateDialog
          entityType={quickCreate}
          open={!!quickCreate}
          onOpenChange={(open) => { if (!open) setQuickCreate(null); }}
          onCreated={(id, label) => {
            if (quickCreate === "metodo_pago") setMetodo(label);
            else if (quickCreate === "caja") setCajaId(id);
            setQuickCreate(null);
          }}
        />
      )}
    </Dialog>
  );
}
