import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { toast } from "sonner";
import type { Json } from "@/integrations/supabase/types";
import { CONTRATO_INTERES, PAGARE_BASE, PAGARE_INTERES, PASOS_BASE, type PasosEmpresa } from "@/lib/tramite";

export type TicketCampos = {
  cliente_nombre: boolean;
  cliente_dni: boolean;
  cliente_telefono: boolean;
  prestamo_id: boolean;
  fecha_pago: boolean;
  monto_recibido: boolean;
  aplicado_mora: boolean;
  aplicado_interes: boolean;
  aplicado_capital: boolean;
  saldo_pendiente: boolean;
  metodo_pago: boolean;
  cobrador: boolean;
  firma_cliente: boolean;
  firma_cobrador: boolean;
};

export type ContratoCampos = {
  datos_cliente: boolean;
  datos_prestamo: boolean;
  tabla_amortizacion: boolean;
  clausula_mora: boolean;
  firma_cliente: boolean;
  firma_empresa: boolean;
  notas: boolean;
};

export interface EmpresaConfig {
  id: string;
  empresa_id: string;
  ticket_mostrar_logo: boolean;
  ticket_encabezado: string;
  ticket_pie: string;
  ticket_campos: TicketCampos;
  contrato_plantilla: string;
  contrato_campos: ContratoCampos;
  permite_abono_capital: boolean;
  condonacion_tope: number;
  /** Fotos que se piden en el celular: obligatoria, opcional o no */
  tramite_pasos: PasosEmpresa;
  pagare_activo: boolean;
  pagare_plantilla: string;
  /** Solo intereses: al liquidar antes, cobrar solo los días que pasaron. */
  interes_por_dias: boolean;
  contrato_interes: string;
  pagare_interes: string;
}

const DEFAULT_TICKET_CAMPOS: TicketCampos = {
  cliente_nombre: true, cliente_dni: true, cliente_telefono: true,
  prestamo_id: true, fecha_pago: true, monto_recibido: true,
  aplicado_mora: true, aplicado_interes: true, aplicado_capital: true,
  saldo_pendiente: true, metodo_pago: true, cobrador: true,
  firma_cliente: false, firma_cobrador: false,
};

const DEFAULT_CONTRATO_CAMPOS: ContratoCampos = {
  datos_cliente: true, datos_prestamo: true, tabla_amortizacion: true,
  clausula_mora: true, firma_cliente: true, firma_empresa: true, notas: true,
};

const DEFAULT_CONTRATO_PLANTILLA = `Por medio del presente documento, el cliente {{cliente_nombre}}, identificado con {{cliente_documento}} {{cliente_dni}}, con domicilio en {{cliente_direccion}}, se compromete al pago de la cantidad de {{monto_total_pagar}} en {{num_cuotas}} cuotas de {{valor_cuota}} con frecuencia {{frecuencia}}, bajo la modalidad de {{modalidad}} con una tasa de interés del {{tasa_interes}}%.

El primer pago deberá realizarse el día {{fecha_primer_pago}}.

El incumplimiento de pago generará una mora de tipo {{tipo_mora}} con un valor de {{valor_mora}} sobre el saldo de la cuota vencida.

El presente contrato se firma en la ciudad de ______________ a los ____ días del mes de ______________ del año ________.

{{notas}}`;

/** Objeto JSON guardado en la columna (o vacío si es nulo/no-objeto). */
function asObject(v: Json | null): Record<string, Json | undefined> {
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

const CONFIG_COLUMNS = `
  id, empresa_id, ticket_mostrar_logo, ticket_encabezado, ticket_pie,
  ticket_campos, contrato_plantilla, contrato_campos, permite_abono_capital, condonacion_tope,
  tramite_pasos, pagare_activo, pagare_plantilla, interes_por_dias, contrato_interes, pagare_interes
`;

export function useEmpresaConfig() {
  const { empresaId } = useEmpresa();
  return useQuery({
    queryKey: ["empresa-config", empresaId],
    queryFn: async (): Promise<EmpresaConfig> => {
      const { data, error } = await supabase
        .from("empresa_config")
        .select(CONFIG_COLUMNS)
        .eq("empresa_id", empresaId)
        .maybeSingle();
      if (error) throw error;
      if (data) {
        const d = data;
        return {
          id: d.id,
          empresa_id: d.empresa_id,
          ticket_mostrar_logo: d.ticket_mostrar_logo ?? true,
          ticket_encabezado: d.ticket_encabezado || "",
          ticket_pie: d.ticket_pie || "Gracias por su pago",
          ticket_campos: { ...DEFAULT_TICKET_CAMPOS, ...asObject(d.ticket_campos) },
          contrato_plantilla: d.contrato_plantilla || DEFAULT_CONTRATO_PLANTILLA,
          contrato_campos: { ...DEFAULT_CONTRATO_CAMPOS, ...asObject(d.contrato_campos) },
          permite_abono_capital: d.permite_abono_capital,
          condonacion_tope: Number(d.condonacion_tope),
          tramite_pasos: { ...PASOS_BASE, ...(asObject(d.tramite_pasos) as Partial<PasosEmpresa>) },
          pagare_activo: d.pagare_activo,
          pagare_plantilla: d.pagare_plantilla || PAGARE_BASE,
          interes_por_dias: d.interes_por_dias,
          contrato_interes: d.contrato_interes || CONTRATO_INTERES,
          pagare_interes: d.pagare_interes || PAGARE_INTERES,
        };
      }
      return {
        id: "",
        empresa_id: empresaId,
        ticket_mostrar_logo: true,
        ticket_encabezado: "",
        ticket_pie: "Gracias por su pago",
        ticket_campos: DEFAULT_TICKET_CAMPOS,
        contrato_plantilla: DEFAULT_CONTRATO_PLANTILLA,
        contrato_campos: DEFAULT_CONTRATO_CAMPOS,
        permite_abono_capital: true,
        condonacion_tope: 0,
        tramite_pasos: PASOS_BASE,
        pagare_activo: true,
        pagare_plantilla: PAGARE_BASE,
        interes_por_dias: false,
        contrato_interes: CONTRATO_INTERES,
        pagare_interes: PAGARE_INTERES,
      };
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useSaveEmpresaConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (config: EmpresaConfig) => {
      const payload = {
        empresa_id: config.empresa_id,
        ticket_mostrar_logo: config.ticket_mostrar_logo,
        ticket_encabezado: config.ticket_encabezado,
        ticket_pie: config.ticket_pie,
        ticket_campos: config.ticket_campos,
        contrato_plantilla: config.contrato_plantilla,
        contrato_campos: config.contrato_campos,
        permite_abono_capital: config.permite_abono_capital,
        condonacion_tope: config.condonacion_tope,
        tramite_pasos: config.tramite_pasos,
        pagare_activo: config.pagare_activo,
        // Sin cambios se guarda vacío: así sigue al texto estándar si se mejora.
        pagare_plantilla: config.pagare_plantilla.trim() === PAGARE_BASE ? null : config.pagare_plantilla.trim() || null,
        interes_por_dias: config.interes_por_dias,
        contrato_interes: config.contrato_interes.trim() === CONTRATO_INTERES ? null : config.contrato_interes.trim() || null,
        pagare_interes: config.pagare_interes.trim() === PAGARE_INTERES ? null : config.pagare_interes.trim() || null,
        updated_at: new Date().toISOString(),
      };

      if (config.id) {
        const { error } = await supabase
          .from("empresa_config")
          .update(payload)
          .eq("id", config.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("empresa_config")
          .insert(payload);
        if (error) throw error;
      }
    },
    onSuccess: (_, config) => {
      qc.invalidateQueries({ queryKey: ["empresa-config", config.empresa_id] });
      toast.success("Configuración guardada");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useUploadLogo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ empresaId, file }: { empresaId: string; file: File }) => {
      const ext = file.name.split(".").pop();
      const path = `logos/${empresaId}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from("empresa-assets")
        .upload(path, file, { upsert: true });
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage.from("empresa-assets").getPublicUrl(path);
      const logoUrl = urlData.publicUrl + "?t=" + Date.now();

      const { error: updateError } = await supabase
        .from("empresas")
        .update({ logo_url: logoUrl })
        .eq("id", empresaId);
      if (updateError) throw updateError;

      return logoUrl;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["empresas"] });
      qc.invalidateQueries({ queryKey: ["empresa-datos"] });
      toast.success("Logo actualizado");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
