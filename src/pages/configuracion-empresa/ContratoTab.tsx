import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Save } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FOTOS, type Pide } from "@/lib/tramite";
import { useEmpresaConfig, useSaveEmpresaConfig, type EmpresaConfig, type ContratoCampos } from "@/hooks/useEmpresaConfig";

// ── Contract field labels ──
const CONTRATO_FIELD_LABELS: Record<keyof ContratoCampos, string> = {
  datos_cliente: "Sección de datos del cliente",
  datos_prestamo: "Condiciones del crédito",
  tabla_amortizacion: "Tabla de amortización / plan de pagos",
  clausula_mora: "Cláusula de mora",
  firma_cliente: "Línea de firma del cliente",
  firma_empresa: "Línea de firma de la empresa",
  notas: "Notas adicionales",
};

const CONTRATO_PLACEHOLDERS = [
  { tag: "{{cliente_nombre}}", desc: "Nombre del cliente" },
  { tag: "{{cliente_dni}}", desc: "Documento de identidad" },
  { tag: "{{cliente_documento}}", desc: "Tipo de documento" },
  { tag: "{{cliente_direccion}}", desc: "Dirección del cliente" },
  { tag: "{{cliente_telefono}}", desc: "Teléfono del cliente" },
  { tag: "{{monto_solicitado}}", desc: "Monto solicitado" },
  { tag: "{{monto_total_pagar}}", desc: "Monto total a pagar" },
  { tag: "{{num_cuotas}}", desc: "Número de cuotas" },
  { tag: "{{valor_cuota}}", desc: "Valor de cuota" },
  { tag: "{{frecuencia}}", desc: "Frecuencia de pago" },
  { tag: "{{modalidad}}", desc: "Modalidad del préstamo" },
  { tag: "{{tasa_interes}}", desc: "Tasa de interés" },
  { tag: "{{tipo_mora}}", desc: "Tipo de mora" },
  { tag: "{{valor_mora}}", desc: "Valor de mora" },
  { tag: "{{fecha_primer_pago}}", desc: "Fecha primer pago" },
  { tag: "{{fecha_registro}}", desc: "Fecha de registro" },
  { tag: "{{empresa_nombre}}", desc: "Nombre de la empresa" },
  { tag: "{{notas}}", desc: "Notas del préstamo" },
];

// ── Tab 3: Contrato ──
export function ContratoTab() {
  const { data: config, isLoading } = useEmpresaConfig();
  const saveConfig = useSaveEmpresaConfig();
  const [local, setLocal] = useState<EmpresaConfig | null>(null);

  useEffect(() => {
    if (config) setLocal({ ...config });
  }, [config]);

  if (isLoading || !local) {
    return <div className="flex justify-center p-12"><div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" /></div>;
  }

  const toggleField = (field: keyof ContratoCampos) => {
    setLocal({
      ...local,
      contrato_campos: { ...local.contrato_campos, [field]: !local.contrato_campos[field] },
    });
  };

  const insertPlaceholder = (tag: string) => {
    setLocal({
      ...local,
      contrato_plantilla: local.contrato_plantilla + " " + tag,
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Secciones */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Secciones del Contrato</CardTitle>
            <CardDescription>Activa o desactiva las secciones que aparecerán en el PDF</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(Object.keys(CONTRATO_FIELD_LABELS) as (keyof ContratoCampos)[]).map((field) => (
              <div key={field} className="flex items-center justify-between p-2 rounded-lg border">
                <span className="text-sm">{CONTRATO_FIELD_LABELS[field]}</span>
                <Switch
                  checked={local.contrato_campos[field]}
                  onCheckedChange={() => toggleField(field)}
                />
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Plantilla */}
        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Plantilla del Contrato</CardTitle>
              <CardDescription>
                Edita el texto del contrato. Usa los campos disponibles para insertar datos automáticamente.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label className="text-xs text-muted-foreground mb-2 block">Campos disponibles (clic para insertar):</Label>
                <div className="flex flex-wrap gap-1.5">
                  {CONTRATO_PLACEHOLDERS.map((p) => (
                    <button
                      key={p.tag}
                      type="button"
                      onClick={() => insertPlaceholder(p.tag)}
                      className="inline-flex items-center rounded border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-mono hover:bg-muted transition-colors"
                      title={p.desc}
                    >
                      {p.tag}
                    </button>
                  ))}
                </div>
              </div>
              <Textarea
                value={local.contrato_plantilla}
                onChange={(e) => setLocal({ ...local, contrato_plantilla: e.target.value })}
                rows={16}
                className="font-mono text-sm"
                placeholder="Escribe el texto del contrato aquí..."
              />
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Fotos en el celular</CardTitle>
            <CardDescription>Lo que se pide al usar "Continuar en el celular"</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {FOTOS.map((f) => (
              <div key={f.tipo} className="flex items-center justify-between gap-3 rounded-lg border p-2">
                <span className="text-sm">{f.nombre}</span>
                <Select value={local.tramite_pasos[f.tipo]} onValueChange={(v) => setLocal({ ...local, tramite_pasos: { ...local.tramite_pasos, [f.tipo]: v as Pide } })}>
                  <SelectTrigger className="h-9 w-32 shrink-0" aria-label={f.nombre}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="si">Obligatoria</SelectItem><SelectItem value="opcional">Opcional</SelectItem><SelectItem value="no">No pedir</SelectItem></SelectContent>
                </Select>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
            <div className="space-y-1.5">
              <CardTitle className="text-base">Pagaré</CardTitle>
              <CardDescription>Se firma junto con el contrato. Pide a tu abogado que revise este texto antes de usarlo.</CardDescription>
            </div>
            <Switch checked={local.pagare_activo} onCheckedChange={(v) => setLocal({ ...local, pagare_activo: v })} aria-label="Incluir pagaré" />
          </CardHeader>
          {local.pagare_activo && (
            <CardContent>
              <Textarea value={local.pagare_plantilla} onChange={(e) => setLocal({ ...local, pagare_plantilla: e.target.value })} rows={9} className="font-mono text-sm" aria-label="Texto del pagaré" />
              <p className="mt-2 text-xs text-muted-foreground">Además de los campos del contrato puedes usar {"{{folio}}"}, {"{{lugar_pago}}"}, {"{{fecha_ultimo_pago}}"} y {"{{fecha_hoy}}"}.</p>
            </CardContent>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Préstamos de solo intereses</CardTitle>
          <CardDescription>Estos préstamos no tienen cuotas ni fecha final, por eso llevan su propio texto. Pide a tu abogado que lo revise. Además de los campos de arriba puedes usar {"{{por_periodo}}"}.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          <div><Label htmlFor="contrato-interes" className="mb-2 block text-sm">Contrato</Label>
            <Textarea id="contrato-interes" value={local.contrato_interes} onChange={(e) => setLocal({ ...local, contrato_interes: e.target.value })} rows={14} className="font-mono text-sm" /></div>
          {local.pagare_activo && <div><Label htmlFor="pagare-interes" className="mb-2 block text-sm">Pagaré</Label>
            <Textarea id="pagare-interes" value={local.pagare_interes} onChange={(e) => setLocal({ ...local, pagare_interes: e.target.value })} rows={14} className="font-mono text-sm" /></div>}
        </CardContent>
      </Card>

      <Button onClick={() => saveConfig.mutate(local)} disabled={saveConfig.isPending} className="w-full">
        <Save className="h-4 w-4 mr-1" />
        {saveConfig.isPending ? "Guardando..." : "Guardar Configuración de Contrato"}
      </Button>
    </div>
  );
}
