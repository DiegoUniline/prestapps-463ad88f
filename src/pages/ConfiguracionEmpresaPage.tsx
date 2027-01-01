import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Building2, Receipt, FileText, CreditCard, HandCoins, CalendarCheck, Send, ShieldAlert } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { StripeConexionCard } from "@/components/StripeConexionCard";
import { PurgeDataSection } from "@/components/PurgeDataSection";
import { DatosGeneralesTab } from "@/pages/configuracion-empresa/DatosGeneralesTab";
import { TicketTab } from "@/pages/configuracion-empresa/TicketTab";
import { ContratoTab } from "@/pages/configuracion-empresa/ContratoTab";
import { CobrosTab } from "@/pages/configuracion-empresa/CobrosTab";
import { CorteSemanalTab } from "@/pages/configuracion-empresa/CorteSemanalTab";
import { SimuladorTab } from "@/pages/configuracion-empresa/SimuladorTab";

export default function ConfiguracionEmpresaPage() {
  const [params] = useSearchParams();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Configuración de la Empresa</h1>
        <p className="text-muted-foreground text-sm mt-1">Logo, datos, tickets, contratos, corte semanal, simulador y pagos con tarjeta</p>
      </div>

      <Tabs defaultValue={["stripe", "cobros"].includes(params.get("tab") ?? "") ? params.get("tab")! : "datos"} className="space-y-4">
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="datos" className="gap-1.5">
            <Building2 className="h-4 w-4" /> Datos Generales
          </TabsTrigger>
          <TabsTrigger value="ticket" className="gap-1.5">
            <Receipt className="h-4 w-4" /> Ticket de Pago
          </TabsTrigger>
          <TabsTrigger value="contrato" className="gap-1.5">
            <FileText className="h-4 w-4" /> Contrato
          </TabsTrigger>
          <TabsTrigger value="simulador" className="gap-1.5">
            <Send className="h-4 w-4" /> Simulador
          </TabsTrigger>
          <TabsTrigger value="corte" className="gap-1.5">
            <CalendarCheck className="h-4 w-4" /> Corte Semanal
          </TabsTrigger>
          <TabsTrigger value="cobros" className="gap-1.5">
            <HandCoins className="h-4 w-4" /> Cobros
          </TabsTrigger>
          <TabsTrigger value="stripe" className="gap-1.5">
            <CreditCard className="h-4 w-4" /> Stripe
          </TabsTrigger>
          <TabsTrigger value="peligro" className="gap-1.5 text-destructive hover:text-destructive data-[state=active]:bg-destructive data-[state=active]:text-destructive-foreground">
            <ShieldAlert className="h-4 w-4" /> Peligro
          </TabsTrigger>
        </TabsList>

        <TabsContent value="datos">
          <DatosGeneralesTab />
        </TabsContent>
        <TabsContent value="ticket">
          <TicketTab />
        </TabsContent>
        <TabsContent value="contrato">
          <ContratoTab />
        </TabsContent>
        <TabsContent value="simulador">
          <SimuladorTab />
        </TabsContent>
        <TabsContent value="corte">
          <CorteSemanalTab />
        </TabsContent>
        <TabsContent value="cobros">
          <CobrosTab />
        </TabsContent>
        <TabsContent value="stripe">
          <StripeConexionCard />
        </TabsContent>
        <TabsContent value="peligro">
          <PurgeDataSection />
        </TabsContent>
      </Tabs>
    </div>
  );
}
