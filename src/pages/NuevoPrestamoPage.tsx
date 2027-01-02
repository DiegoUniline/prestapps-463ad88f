import { ElegirTipo, VistaInteres } from "@/components/soloInteres";
import { useEmpresaConfig } from "@/hooks/useEmpresaConfig";
import { esInteres, interesDe, porPeriodo } from "@/lib/soloInteres";
import { Switch } from "@/components/ui/switch";
import { RiesgoClienteCard } from "@/components/RiesgoClienteCard";
import { semanasDe } from "@/lib/riesgo";
import { useState, useMemo } from "react";
import { invalidateFinanceQueries } from "@/lib/invalidateFinance";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useGeoLocation } from "@/hooks/useGeoLocation";
import { supabase } from "@/integrations/supabase/client";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { useFrecuenciasPagoActivas, usePlanesCuotasActivos, type PlanCuota } from "@/hooks/useCatalogos";
import { Button } from "@/components/ui/button";
import { SearchableSelect, SearchableOption } from "@/components/shared/SearchableSelect";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { QuickCreateDialog, EntityType } from "@/components/shared/QuickCreateDialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ArrowLeft, CalendarIcon, Save, AlertTriangle, CalendarOff } from "lucide-react";
import { calcularAmortizacion, calcularInteresTotal, validarCuotaRedondeada, type Frecuencia } from "@/lib/financial";
import { format, addDays, addWeeks, addMonths, parse, isValid } from "date-fns";
import { cn, $$ } from "@/lib/utils";
import { toast } from "sonner";
import { useCajasOptions, useRutasOptions } from "@/hooks/usePrestamos";
import { rpcCrearPrestamo } from "@/lib/rpcIntegridad";

function useClientesOptions(empresaId: string) {
  return useQuery({
    queryKey: ["clientes-options", empresaId],
    queryFn: async () => {
      const { data } = await supabase
        .from("clientes")
        .select("id, nombre_completo, id_cliente")
        .eq("activo", true)
        .eq("empresa_id", empresaId)
        .order("nombre_completo");
      return data || [];
    },
  });
}

interface CuotaPreview {
  num: number;
  fechaVencimiento: string;
  fechaISO: string;
  capital: number;
  interes: number;
  cuota: number;
  saldo: number;
}

// Day names for skip days UI
const DAY_LABELS = [
  { value: 0, label: "Dom" },
  { value: 1, label: "Lun" },
  { value: 2, label: "Mar" },
  { value: 3, label: "Mié" },
  { value: 4, label: "Jue" },
  { value: 5, label: "Vie" },
  { value: 6, label: "Sáb" },
];

export default function NuevoPrestamoPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { empresaId, empresaNombre } = useEmpresa();

  const { data: clientes = [] } = useClientesOptions(empresaId);
  const { data: cajas = [] } = useCajasOptions(empresaId);
  const { data: rutas = [] } = useRutasOptions(empresaId);
  const { data: frecuencias = [] } = useFrecuenciasPagoActivas();
  const { data: planesCuotas = [] } = usePlanesCuotasActivos();
  const geo = useGeoLocation();

  // Desde Renovaciones y Scoring llega el cliente y el monto sugerido.
  const [params] = useSearchParams();
  const [clienteId, setClienteId] = useState(params.get("clienteId") ?? "");
  const [montoSolicitado, setMontoSolicitado] = useState(params.get("monto") ?? "");
  const [tasaInteres, setTasaInteres] = useState("");
  const [numCuotas, setNumCuotas] = useState("");
  const [frecuencia, setFrecuencia] = useState<string>("semanal");
  const [modalidad, setModalidad] = useState<string>("fijo");
  const [fechaPrimerPago, setFechaPrimerPago] = useState<Date>();
  const [cajaId, setCajaId] = useState("");
  const [rutaId, setRutaId] = useState("");
  const [gastosLegales, setGastosLegales] = useState("");
  const [tipoMora, setTipoMora] = useState<string>("porcentaje");
  const [valorMora, setValorMora] = useState("");
  const [notas, setNotas] = useState("");
  const [codigoInterno, setCodigoInterno] = useState("");
  const [tipoCuenta, setTipoCuenta] = useState<string>("prestamo");
  const [diasIgnorados, setDiasIgnorados] = useState<number[]>([]);

  const [cuotaOverride, setCuotaOverride] = useState("");
  const [esInicial, setEsInicial] = useState(false);
  const [cuotasCubiertas, setCuotasCubiertas] = useState("");
  const [montoPagadoInicial, setMontoPagadoInicial] = useState("");
  const [inicialMode, setInicialMode] = useState<"cuotas" | "monto">("cuotas");
  const [fechaTexto, setFechaTexto] = useState("");
  const [quickCreate, setQuickCreate] = useState<EntityType | null>(null);

  // Cálculos
  const monto = parseFloat(montoSolicitado) || 0;
  const tasa = parseFloat(tasaInteres) || 0;
  const soloInteres = esInteres(modalidad);
  const cuotas = soloInteres ? 0 : parseInt(numCuotas) || 0;
  const { data: config } = useEmpresaConfig();
  const [porDias, setPorDias] = useState<boolean | null>(null);
  const interesPorDias = porDias ?? config?.interes_por_dias ?? false;

  const interesTotal = calcularInteresTotal(monto, cuotas, tasa, modalidad);
  const montoTotalPagar = monto + interesTotal;
  const cuotaCalculada = cuotas > 0 ? montoTotalPagar / cuotas : 0;
  // Redondeo por defecto al peso; si deja la última cuota inválida (préstamos pequeños) se usa la cuota exacta.
  const cuotaRedondeoDefault = cuotas > 0 && validarCuotaRedondeada(monto, cuotas, tasa, Math.ceil(cuotaCalculada)) === null
    ? Math.ceil(cuotaCalculada)
    : Math.round(cuotaCalculada * 100) / 100;
  const cuotaFinal = cuotaOverride ? parseFloat(cuotaOverride) || cuotaCalculada : cuotaRedondeoDefault;

  // Recalcular total real (última cuota se ajusta)
  const totalConCuotaFinal = montoTotalPagar; // el total real no cambia, solo la distribución

  // Calcular cuotas cubiertas según modo
  const numCuotasCubiertas = useMemo(() => {
    if (!esInicial) return 0;
    if (inicialMode === "cuotas") return parseInt(cuotasCubiertas) || 0;
    // Modo monto: calcular cuántas cuotas completas cubre
    const pagado = parseFloat(montoPagadoInicial) || 0;
    if (pagado <= 0 || cuotaFinal <= 0) return 0;
    return Math.min(Math.floor(pagado / cuotaFinal), cuotas);
  }, [esInicial, inicialMode, cuotasCubiertas, montoPagadoInicial, cuotaFinal, cuotas]);

  // Resumen de carga inicial
  const resumenInicial = useMemo(() => {
    if (!esInicial || cuotas <= 0) return null;
    const cubiertas = numCuotasCubiertas;
    const pendientes = cuotas - cubiertas;
    const montoCubierto = cubiertas * cuotaFinal;
    const montoPendiente = montoTotalPagar - montoCubierto;
    return { cubiertas, pendientes, montoCubierto, montoPendiente: Math.max(0, montoPendiente) };
  }, [esInicial, numCuotasCubiertas, cuotas, cuotaFinal, montoTotalPagar]);

  // Tabla de amortización en tiempo real
  const { amortizacion, errorAmortizacion } = useMemo((): { amortizacion: CuotaPreview[]; errorAmortizacion: string | null } => {
    if (monto <= 0 || cuotas <= 0) return { amortizacion: [], errorAmortizacion: null };
    const baseDate = fechaPrimerPago || new Date();
    const freq = frecuencia as Frecuencia;

    try {
      const error = modalidad === "fijo" ? validarCuotaRedondeada(monto, cuotas, tasa, cuotaFinal) : null;
      if (error) return { amortizacion: [], errorAmortizacion: error };
      const rows = calcularAmortizacion(
        monto, cuotas, tasa, modalidad === "fijo" ? "fijo" : "insolutos", format(baseDate, "yyyy-MM-dd"), freq,
        modalidad === "fijo" ? cuotaFinal : undefined, diasIgnorados
      );
      return {
        amortizacion: rows.map((r) => ({
          num: r.numCuota,
          fechaVencimiento: format(parse(r.fechaVencimiento, "yyyy-MM-dd", new Date()), "dd/MM/yyyy"),
          fechaISO: r.fechaVencimiento,
          capital: r.capital,
          interes: r.interes,
          cuota: r.capitalInteres,
          saldo: r.saldoCapital,
        })),
        errorAmortizacion: null,
      };
    } catch (err) {
      return { amortizacion: [], errorAmortizacion: err instanceof Error ? err.message : "No se pudo calcular la amortización" };
    }
  }, [monto, cuotas, cuotaFinal, frecuencia, modalidad, tasa, fechaPrimerPago, diasIgnorados]);

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!clienteId || !monto || (!cuotas && !soloInteres)) {
        throw new Error("Completa los campos obligatorios");
      }
      if (soloInteres && !(tasa > 0)) throw new Error("Escribe la tasa de interés");
      if (soloInteres && !fechaPrimerPago) throw new Error("Elige la fecha del primer pago");
      if (errorAmortizacion) throw new Error(errorAmortizacion);

      const esVenta = tipoCuenta !== "prestamo";

      // Require caja for non-initial prestamos
      if (!esInicial && !esVenta && !cajaId) {
        throw new Error("Selecciona una caja antes de crear el préstamo");
      }

      const prestamoRow = {
        cliente_id: clienteId,
        monto_solicitado: monto,
        monto_total_pagar: montoTotalPagar,
        tasa_interes: tasa,
        // En solo intereses la base crea los pagos conforme pasan los periodos.
        num_cuotas: soloInteres ? 2 : cuotas,
        ...(soloInteres && { interes_por_dias: interesPorDias, dias_ignorados: diasIgnorados }),
        frecuencia,
        modalidad,
        fecha_primer_pago: fechaPrimerPago ? format(fechaPrimerPago, "yyyy-MM-dd") : null,
        caja_id: cajaId || null,
        ruta_id: rutaId || null,
        gastos_legales: parseFloat(gastosLegales) || 0,
        tipo_mora: tipoMora,
        valor_mora: parseFloat(valorMora) || 0,
        empresa: empresaNombre || null,
        notas: esInicial ? `[CARGA INICIAL] ${notas || ""}`.trim() : notas || null,
        // Vacío => el servidor asigna el siguiente PRE-XXXX de la empresa
        codigo_interno: codigoInterno.trim() || null,
        tipo_cuenta: tipoCuenta,
        cuota_calculada: soloInteres ? interesDe(monto, tasa) : cuotaCalculada,
        cuota_redondeada: soloInteres ? null : cuotaFinal,
        gps_lat: geo.lat,
        gps_lng: geo.lng,
      };

      const numCubiertas = numCuotasCubiertas;
      const cuotasInsert = amortizacion.map((c) => {
        const yaPagada = c.num <= numCubiertas;
        return {
          num_cuota: c.num,
          capital: c.capital,
          interes: c.interes,
          capital_interes: c.cuota,
          fecha_vencimiento: c.fechaISO,
          saldo_capital: yaPagada ? 0 : c.capital,
          saldo_interes: yaPagada ? 0 : c.interes,
          saldo_total: yaPagada ? 0 : c.cuota,
          capital_pagado: yaPagada ? c.capital : 0,
          interes_pagado: yaPagada ? c.interes : 0,
          fecha_pagada: yaPagada ? format(new Date(), "yyyy-MM-dd") : null,
          status: yaPagada ? "Pagada" : "Pendiente",
        };
      });

      // Salida de caja ONLY if NOT carga inicial AND NOT a sale
      const desembolso = !esInicial && !esVenta && cajaId
        ? { caja_id: cajaId, monto, concepto: "Desembolso préstamo" }
        : null;

      // Préstamo + cuotas + desembolso en una sola transacción (valida saldo de caja bajo bloqueo)
      const res = await rpcCrearPrestamo(prestamoRow, cuotasInsert, desembolso);
      const data = { id: res.prestamo_id };

      // Para carga inicial, recalcular mora en cuotas vencidas pendientes
      if (esInicial && amortizacion.length > 0 && numCubiertas < cuotas) {
        await supabase.rpc("recalcular_mora", { p_prestamo_id: data.id });
      }

      return data;
    },
    onSuccess: (data) => {
      toast.success(tipoCuenta === "prestamo" ? "Préstamo creado exitosamente" : "Venta creada exitosamente");
      invalidateFinanceQueries(queryClient);
      navigate(`/prestamos/${data.id}`);
    },
    onError: (err) => {
      toast.error(err.message || "Error al crear préstamo");
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => navigate("/prestamos")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <h1 className="text-xl font-semibold">
          {tipoCuenta === "prestamo" ? "Nuevo Préstamo" : "Nueva Venta a Crédito"}
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* LEFT — Form */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {tipoCuenta === "prestamo" ? "Datos del Préstamo" : "Datos de la Venta"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Tipo de Cuenta */}
            <div className="space-y-1.5">
              <Label className="text-[13px]">Tipo de Cuenta *</Label>
              <SearchableSelect
                options={[
                  { value: "prestamo", label: "💰 Préstamo" },
                  { value: "venta_seguro", label: "🛡️ Venta de Seguro" },
                  { value: "venta_producto", label: "📦 Venta de Producto" },
                  { value: "venta_servicio", label: "🔧 Venta de Servicio" },
                ]}
                value={tipoCuenta}
                onValueChange={setTipoCuenta}
                placeholder="Tipo de cuenta"
              />
              {tipoCuenta !== "prestamo" && (
                <p className="text-[11px] text-muted-foreground">Las ventas no descuentan de caja al crear, solo suman al cobrar.</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-[13px]">¿Cómo lo va a pagar?</Label>
              <ElegirTipo valor={modalidad} elegir={setModalidad} />
            </div>

            {/* Plan de cuotas (pre-fill) */}
            {planesCuotas.length > 0 && !soloInteres && (
              <div className="space-y-1.5">
                <Label className="text-[13px]">Plan de Cuotas</Label>
                <SearchableSelect
                  options={planesCuotas.map((p) => ({
                    value: p.id,
                    label: p.nombre,
                    subtitle: `${p.num_cuotas} cuotas · ${p.tasa_interes}% · ${p.frecuencia}`,
                  }))}
                  value=""
                  onValueChange={(planId) => {
                    const plan = planesCuotas.find((p) => p.id === planId);
                    if (plan) {
                      setNumCuotas(String(plan.num_cuotas));
                      setTasaInteres(String(plan.tasa_interes));
                      setFrecuencia(plan.frecuencia);
                      setModalidad(plan.modalidad);
                      setTipoMora(plan.tipo_mora);
                      setValorMora(String(plan.valor_mora));
                    }
                  }}
                  placeholder="Seleccionar plan (opcional)"
                  searchPlaceholder="Buscar plan..."
                />
                <p className="text-[11px] text-muted-foreground">Selecciona un plan para pre-llenar cuotas, tasa, frecuencia y mora.</p>
              </div>
            )}
            {/* Código Interno + Cliente */}
            <div className="grid grid-cols-[120px_1fr] gap-3">
              <div className="space-y-1.5">
                <Label className="text-[13px]">Cód. Interno</Label>
                <Input value={codigoInterno} onChange={(e) => setCodigoInterno(e.target.value)} placeholder="Automático (PRE-XXXX)" className="h-9 text-sm font-mono" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px]">Cliente *</Label>
                <SearchableSelect
                  options={clientes.map((c) => ({ value: c.id, label: c.nombre_completo, subtitle: c.id_cliente }))}
                  value={clienteId}
                  onValueChange={setClienteId}
                  placeholder="Buscar cliente..."
                  searchPlaceholder="Nombre o código..."
                  onCreate={() => setQuickCreate("cliente")}
                  createLabel="Crear nuevo cliente"
                />
              </div>
            </div>

            {/* Caja + Ruta */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[13px]">Caja {tipoCuenta === "prestamo" && !esInicial ? "*" : ""}</Label>
                <SearchableSelect
                  options={cajas.map((c) => ({ value: c.id, label: c.nombre, subtitle: `Saldo: ${$$(Number(c.saldo_actual || 0))}` }))}
                  value={cajaId}
                  onValueChange={setCajaId}
                  placeholder="Seleccionar caja"
                  onCreate={() => setQuickCreate("caja")}
                  createLabel="Crear nueva caja"
                />
                {cajaId && (() => {
                  const cajaSelec = cajas.find((c) => c.id === cajaId);
                  const saldo = Number(cajaSelec?.saldo_actual || 0);
                  return (
                    <p className={cn("text-[11px] font-medium", saldo > 0 ? "text-green-600" : "text-destructive")}>
                      Disponible: {$$(saldo)}
                    </p>
                  );
                })()}
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px]">Ruta</Label>
                <SearchableSelect
                  options={rutas.map((r) => ({ value: r.id, label: r.nombre }))}
                  value={rutaId}
                  onValueChange={setRutaId}
                  placeholder="Seleccionar ruta"
                  onCreate={() => setQuickCreate("ruta")}
                  createLabel="Crear nueva ruta"
                />
              </div>
            </div>

            {/* Monto + Tasa + Cuotas */}
            <div className={cn("grid grid-cols-1 gap-3", soloInteres ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
              <div className="space-y-1.5">
                <Label className="text-[13px]">Monto *</Label>
                <Input type="number" min="0" value={montoSolicitado} onChange={(e) => setMontoSolicitado(e.target.value)} placeholder="0.00" />
                {(() => {
                  if (esInicial || tipoCuenta !== "prestamo" || !cajaId || !monto) return null;
                  const cajaSelec = cajas.find((c) => c.id === cajaId);
                  const saldo = Number(cajaSelec?.saldo_actual || 0);
                  if (monto > saldo) {
                    return (
                      <p className="text-[11px] text-destructive flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3" /> Excede el saldo en caja ({$$(saldo)})
                      </p>
                    );
                  }
                  return null;
                })()}
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px]">{soloInteres ? `Interés por ${porPeriodo(frecuencia)} (%) *` : "Tasa (%)"}</Label>
                <Input type="number" min="0" value={tasaInteres} onChange={(e) => setTasaInteres(e.target.value)} placeholder="0" />
              </div>
              {!soloInteres && <div className="space-y-1.5">
                <Label className="text-[13px]">Cuotas *</Label>
                <Input type="number" min="1" value={numCuotas} onChange={(e) => setNumCuotas(e.target.value)} placeholder="0" />
              </div>}
            </div>

            {/* Frecuencia */}
            <div>
              <div className="space-y-1.5">
                <Label className="text-[13px]">Frecuencia</Label>
                <SearchableSelect
                  options={(frecuencias.length > 0
                    ? frecuencias.map((f) => ({ value: f.nombre, label: f.nombre.charAt(0).toUpperCase() + f.nombre.slice(1) }))
                    : [
                        { value: "diario", label: "Diario" },
                        { value: "semanal", label: "Semanal" },
                        { value: "quincenal", label: "Quincenal" },
                        { value: "mensual", label: "Mensual" },
                      ]
                  )}
                  value={frecuencia}
                  onValueChange={setFrecuencia}
                  placeholder="Frecuencia"
                />
              </div>
            </div>

            {/* Cuota fija override */}
            {monto > 0 && cuotas > 0 && modalidad === "fijo" && (
              <div className="space-y-1.5">
                <Label className="text-[13px]">
                  Cuota Fija
                  <span className="text-muted-foreground ml-1">(calculada: {$$(cuotaRedondeoDefault)})</span>
                </Label>
                <Input
                  type="number"
                  min="0"
                  value={cuotaOverride}
                  onChange={(e) => setCuotaOverride(e.target.value)}
                  placeholder={String(cuotaRedondeoDefault)}
                />
                <p className="text-[11px] text-muted-foreground">Déjalo vacío para usar la cuota calculada, o escribe un valor personalizado.</p>
                {errorAmortizacion && (
                  <p className="flex items-start gap-1 text-[11px] text-destructive">
                    <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" /> {errorAmortizacion}
                  </p>
                )}
              </div>
            )}

            {/* Fecha primer pago */}
            <div className="space-y-1.5">
              <Label className="text-[13px]">Fecha Primer Pago{soloInteres && " *"}</Label>
              <div className="flex gap-2">
                <Input
                  placeholder="dd/mm/aaaa"
                  value={fechaTexto}
                  onChange={(e) => {
                    let raw = e.target.value.replace(/[^\d]/g, "");
                    if (raw.length > 8) raw = raw.slice(0, 8);
                    let formatted = raw;
                    if (raw.length > 4) {
                      formatted = raw.slice(0, 2) + "/" + raw.slice(2, 4) + "/" + raw.slice(4);
                    } else if (raw.length > 2) {
                      formatted = raw.slice(0, 2) + "/" + raw.slice(2);
                    }
                    setFechaTexto(formatted);
                    if (formatted.length === 10) {
                      const parsed = parse(formatted, "dd/MM/yyyy", new Date());
                      if (isValid(parsed)) setFechaPrimerPago(parsed);
                    }
                  }}
                  maxLength={10}
                  className="flex-1"
                />
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="icon" className="shrink-0">
                      <CalendarIcon className="h-4 w-4" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={fechaPrimerPago}
                      onSelect={(d) => {
                        setFechaPrimerPago(d);
                        if (d) setFechaTexto(format(d, "dd/MM/yyyy"));
                      }}
                      className="p-3 pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {/* Ignorar días */}
            <div className="space-y-1.5">
              <Label className="text-[13px] flex items-center gap-1.5">
                <CalendarOff className="h-3.5 w-3.5" /> Ignorar días
              </Label>
              <div className="flex gap-1.5 flex-wrap">
                {DAY_LABELS.map((d) => {
                  const active = diasIgnorados.includes(d.value);
                  return (
                    <button
                      key={d.value}
                      type="button"
                      onClick={() =>
                        setDiasIgnorados((prev) => {
                          if (active) return prev.filter((v) => v !== d.value);
                          if (prev.length >= 6) return prev; // al menos 1 día debe quedar
                          return [...prev, d.value];
                        })
                      }
                      className={cn(
                        "px-2.5 py-1 rounded-md text-xs font-medium border transition-colors",
                        active
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-muted/50 text-muted-foreground border-border hover:bg-muted"
                      )}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Si una cuota cae en un día ignorado, se moverá al siguiente día hábil.
              </p>
            </div>


            {soloInteres && (
              <label className="flex items-start gap-3 rounded-lg border p-3">
                <Switch checked={interesPorDias} onCheckedChange={setPorDias} className="mt-0.5" />
                <span><span className="block text-[13px] font-medium">Si liquida antes, cobrar solo los días que pasaron</span>
                  <span className="block text-[11px] text-muted-foreground">Apagado: al liquidar paga completo el interés del periodo que ya empezó.</span></span>
              </label>
            )}

            {/* Carga inicial checkbox - only for prestamos */}
            {tipoCuenta === "prestamo" && (
            <>
            <label className="flex items-start gap-3 p-3 rounded-lg border cursor-pointer hover:bg-muted/50">
              <Checkbox
                checked={esInicial}
                onCheckedChange={(v) => setEsInicial(!!v)}
                className="mt-0.5"
              />
              <div>
                <p className="text-[13px] font-medium">Préstamo inicial (carga de cartera)</p>
                <p className="text-[11px] text-muted-foreground">{soloInteres ? "No descontará el monto de la caja. Escribe el capital que debe hoy y la fecha de su siguiente pago." : "No descontará el monto de la caja. Útil para cargar préstamos existentes al sistema."}</p>
              </div>
            </label>

            {esInicial && cuotas > 0 && (
              <div className="space-y-3 pl-1 border-l-2 border-primary/20 ml-1 pl-4">
                {/* Mode selector */}
                <div className="space-y-1.5">
                  <Label className="text-[13px]">¿Cómo deseas indicar lo pagado?</Label>
                  <Select value={inicialMode} onValueChange={(v) => setInicialMode(v as "cuotas" | "monto")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cuotas">Por número de cuotas</SelectItem>
                      <SelectItem value="monto">Por monto pagado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {inicialMode === "cuotas" ? (
                  <div className="space-y-1.5">
                    <Label className="text-[13px]">Cuotas ya pagadas</Label>
                    <Input
                      type="number"
                      min="0"
                      max={cuotas}
                      value={cuotasCubiertas}
                      onChange={(e) => setCuotasCubiertas(e.target.value)}
                      placeholder={`0 de ${cuotas}`}
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label className="text-[13px]">Monto total pagado</Label>
                    <Input
                      type="number"
                      min="0"
                      value={montoPagadoInicial}
                      onChange={(e) => setMontoPagadoInicial(e.target.value)}
                      placeholder="0.00"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Se liquidarán las cuotas completas que cubra este monto ({numCuotasCubiertas} de {cuotas}).
                    </p>
                  </div>
                )}

                {/* Resumen */}
                {resumenInicial && resumenInicial.cubiertas > 0 && (
                  <div className="bg-muted/50 rounded-lg p-3 space-y-1">
                    <p className="text-[12px] font-semibold">Resumen de carga</p>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
                      <span className="text-muted-foreground">Cuotas pagadas:</span>
                      <span className="font-medium">{resumenInicial.cubiertas} de {cuotas}</span>
                      <span className="text-muted-foreground">Monto cubierto:</span>
                      <span className="font-medium">{$$(resumenInicial.montoCubierto)}</span>
                      <span className="text-muted-foreground">Cuotas pendientes:</span>
                      <span className="font-medium text-destructive">{resumenInicial.pendientes}</span>
                      <span className="text-muted-foreground">Deuda restante:</span>
                      <span className="font-medium text-destructive">{$$(resumenInicial.montoPendiente)}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-1">
                      Las cuotas pendientes con fecha vencida se marcarán con mora automáticamente.
                    </p>
                  </div>
                )}
              </div>
            )}
            </>
            )}

            {tipoCuenta === "prestamo" && !esInicial && !cajaId && (
              <div className="flex items-center gap-2 text-warning text-sm">
                <AlertTriangle className="h-4 w-4" />
                <span>Sin caja asignada — no se registrará movimiento de salida.</span>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[13px]">Gastos Legales</Label>
                <Input type="number" min="0" value={gastosLegales} onChange={(e) => setGastosLegales(e.target.value)} placeholder="0.00" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px]">Tipo Mora</Label>
                <Select value={tipoMora} onValueChange={setTipoMora}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="porcentaje">% por día</SelectItem>
                    <SelectItem value="fijo">Fijo por día</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-[13px]">Mora / día</Label>
                <Input type="number" min="0" value={valorMora} onChange={(e) => setValorMora(e.target.value)} placeholder="0" />
              </div>
            </div>

            {/* Empresa */}
            <div className="space-y-1.5">
              <Label className="text-[13px]">Empresa</Label>
              <Input value={empresaNombre || ""} disabled className="bg-muted/50" />
            </div>

            {/* Notas */}
            <div className="space-y-1.5">
              <Label className="text-[13px]">Notas</Label>
              <Textarea value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Observaciones..." rows={2} />
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => navigate("/prestamos")}>Cancelar</Button>
              <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !!errorAmortizacion || (!esInicial && tipoCuenta === "prestamo" && !!cajaId && monto > Number(cajas.find((c) => c.id === cajaId)?.saldo_actual || 0))}>
                <Save className="h-4 w-4 mr-1.5" />
                {createMutation.isPending ? "Guardando..." : tipoCuenta === "prestamo" ? "Crear Préstamo" : "Crear Venta"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* RIGHT — Live preview */}
        <div className="space-y-4">
        {clienteId && !esInicial && tipoCuenta === "prestamo" && (
          <RiesgoClienteCard key={clienteId} clienteId={clienteId} usarMonto={(n) => setMontoSolicitado(String(n))}
            propuesta={soloInteres ? { monto, semanas: 26, interes: (tasa / 100) * (26 / semanasDe(1, frecuencia)) } : { monto, semanas: semanasDe(cuotas, frecuencia), interes: monto > 0 ? interesTotal / monto : 0 }} />
        )}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{soloInteres ? "Así va a pagar" : "Vista previa de Amortización"}</CardTitle>
          </CardHeader>
          <CardContent>
            {soloInteres ? (
              <VistaInteres monto={monto} tasa={tasa} frecuencia={frecuencia} primero={fechaPrimerPago ? format(fechaPrimerPago, "yyyy-MM-dd") : null} ignorados={diasIgnorados} />
            ) : errorAmortizacion ? (
              <p className="flex items-center justify-center gap-2 text-[13px] text-destructive py-8 text-center">
                <AlertTriangle className="h-4 w-4 shrink-0" /> {errorAmortizacion}
              </p>
            ) : amortizacion.length === 0 ? (
              <p className="text-[13px] text-muted-foreground py-8 text-center">
                Ingresa monto, tasa y cuotas para ver la tabla en tiempo real.
              </p>
            ) : (
              <>
                {/* Summary strip */}
                <div className="grid grid-cols-3 gap-3 mb-4">
                  <div className="bg-muted/50 rounded-lg px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Total a Pagar</p>
                    <p className="text-sm font-semibold">{$$(totalConCuotaFinal)}</p>
                  </div>
                  <div className="bg-muted/50 rounded-lg px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Cuota Fija</p>
                    <p className="text-sm font-semibold">{$$(cuotaFinal)}</p>
                  </div>
                  <div className="bg-muted/50 rounded-lg px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Mora / día</p>
                    <p className="text-sm font-semibold">
                      {tipoMora === "porcentaje"
                        ? `${parseFloat(valorMora) || 0}%`
                        : $$(parseFloat(valorMora) || 0)}
                    </p>
                  </div>
                </div>

                <div className="border rounded-lg overflow-x-auto max-h-[500px] overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-table-header hover:bg-table-header">
                        <TableHead className="text-[11px] px-2 py-2">#</TableHead>
                        <TableHead className="text-[11px] px-2 py-2">Vencimiento</TableHead>
                        <TableHead className="text-[11px] px-2 py-2 text-right">Capital</TableHead>
                        <TableHead className="text-[11px] px-2 py-2 text-right">Interés</TableHead>
                        <TableHead className="text-[11px] px-2 py-2 text-right">Cuota</TableHead>
                        <TableHead className="text-[11px] px-2 py-2 text-right">Saldo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {amortizacion.map((c) => {
                        const yaPagada = c.num <= numCuotasCubiertas;
                        return (
                          <TableRow key={c.num} className={cn("border-b border-border/50", yaPagada && "opacity-50 line-through")}>
                            <TableCell className="text-[12px] px-2 py-1.5 font-medium">{c.num} {yaPagada && "✓"}</TableCell>
                            <TableCell className="text-[12px] px-2 py-1.5 text-muted-foreground">{c.fechaVencimiento}</TableCell>
                            <TableCell className="text-[12px] px-2 py-1.5 text-right">{$$(c.capital)}</TableCell>
                            <TableCell className="text-[12px] px-2 py-1.5 text-right">{$$(c.interes)}</TableCell>
                            <TableCell className="text-[12px] px-2 py-1.5 text-right font-medium">{$$(c.cuota)}</TableCell>
                            <TableCell className="text-[12px] px-2 py-1.5 text-right">{yaPagada ? "$0.00" : $$(c.saldo)}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </CardContent>
        </Card>
        </div>
      </div>
      {quickCreate && (
        <QuickCreateDialog
          entityType={quickCreate}
          open={!!quickCreate}
          onOpenChange={(open) => { if (!open) setQuickCreate(null); }}
          onCreated={(id, label) => {
            if (quickCreate === "cliente") setClienteId(id);
            else if (quickCreate === "caja") setCajaId(id);
            else if (quickCreate === "ruta") setRutaId(id);
            setQuickCreate(null);
          }}
        />
      )}
    </div>
  );
}
