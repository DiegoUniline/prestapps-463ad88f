import { filtraPor } from "@/lib/tarjetaFiltro";

import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

import { FinamecWhatsApp } from "@/pages/whatsapp/FinamecWhatsApp";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { Label } from "@/components/ui/label";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MessageSquare, Search, Filter, CheckCircle2, XCircle, Ban, Eye, RefreshCw, Building2, Phone, Clock, Send, Wifi, WifiOff, Key } from "lucide-react";
import { format } from "date-fns";
import { es } from "date-fns/locale";

/* ── Shapes returned by the sa-notifications edge function (JSON, untyped at the boundary) ── */
/** whatsapp_log row with `empresas:empresa_id(nombre)`; created_at has a now() default. */
type SaWhatsAppLog = Omit<Tables<"whatsapp_log">, "created_at"> & {
  created_at: string;
  empresas: { nombre: string } | null;
};
/** whatsapp_config row with `empresas:empresa_id(nombre, telefono)`. */
type SaWaConfig = Tables<"whatsapp_config"> & {
  empresas: { nombre: string; telefono: string | null } | null;
};

/* ── helper to call the SA edge function ── */
async function saFetch<T = unknown>(action: string, method: "GET" | "POST" = "GET", body?: Record<string, unknown>): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const resp = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/sa-notifications?action=${action}`, {
    method,
    headers: {
      Authorization: `Bearer ${session?.access_token}`,
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      "Content-Type": "application/json",
    },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  if (!resp.ok) throw new Error((await resp.json().catch(() => null))?.error || "No se pudo completar. Intenta de nuevo.");
  return (await resp.json()) as T;
}

/* ────────────────────────────────────────────── */
/* Main Page                                      */
/* ────────────────────────────────────────────── */
export default function SuperAdminWhatsAppPage({ embedded }: { embedded?: boolean } = {}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [tipoFilter, setTipoFilter] = useState<string>("all");
  const [empresaFilter, setEmpresaFilter] = useState<string>("all");
  const [selectedLog, setSelectedLog] = useState<SaWhatsAppLog | null>(null);
  const [origenFilter, setOrigenFilter] = useState<string>("all");
  
  // Fetch ALL whatsapp logs via edge function (bypasses RLS)
  const { data: logs, isLoading: logsLoading } = useQuery({
    queryKey: ["sa-whatsapp-logs"],
    queryFn: () => saFetch<SaWhatsAppLog[]>("logs"),
  });

  // Fetch empresas
  const { data: empresas } = useQuery({
    queryKey: ["sa-empresas-list"],
    queryFn: () => saFetch<{ id: string; nombre: string }[]>("empresas"),
  });

  // Fetch WA configs for all empresas
  const { data: waConfigs, isLoading: configsLoading } = useQuery({
    queryKey: ["sa-wa-configs"],
    queryFn: () => saFetch<SaWaConfig[]>("wa-configs"),
  });

  // Get unique tipos
  const tipos = useMemo(() => {
    if (!logs) return [];
    return [...new Set<string>(logs.map((l) => l.tipo))].sort();
  }, [logs]);

  // Filter logs
  const filtered = useMemo(() => {
    if (!logs) return [];
    return logs.filter((l) => {
      if (statusFilter !== "all" && l.status !== statusFilter) return false;
      if (tipoFilter !== "all" && l.tipo !== tipoFilter) return false;
      if (search) {
        const s = search.toLowerCase();
        return (
          l.telefono?.toLowerCase().includes(s) ||
          l.mensaje?.toLowerCase().includes(s) ||
          l.tipo?.toLowerCase().includes(s)
        );
      }
      return true;
    });
  }, [logs, statusFilter, tipoFilter, search]);

  const getStatusIcon = (status: string) => {
    if (status === "enviado") return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
    if (status === "error") return <XCircle className="h-4 w-4 text-destructive" />;
    return <Ban className="h-4 w-4 text-muted-foreground" />;
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <PageHeader
          title="Centro de Notificaciones"
          description="Monitoreo global de mensajes WhatsApp y gestión de plantillas del sistema"
        />
      )}

      <Tabs defaultValue="config" className="space-y-4">
        <TabsList>
          <TabsTrigger value="config" className="gap-2">
            <Send className="h-4 w-4" /> Conexión y avisos
          </TabsTrigger>
          <TabsTrigger value="logs" className="gap-2">
            <MessageSquare className="h-4 w-4" /> Mensajes enviados
          </TabsTrigger>
        </TabsList>

        {/* ── TAB: Logs ── */}
        <TabsContent value="logs" className="space-y-4">
          <Card>
            <CardContent className="pt-4">
              <div className="flex flex-wrap gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Buscar teléfono, mensaje..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-10"
                  />
                </div>
                <Select value={tipoFilter} onValueChange={setTipoFilter}>
                  <SelectTrigger className="w-[180px]">
                    <Filter className="h-4 w-4 mr-2" />
                    <SelectValue placeholder="Tipo" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos los tipos</SelectItem>
                    {tipos.map((t: string) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    <SelectItem value="enviado">✅ Enviado</SelectItem>
                    <SelectItem value="error">❌ Error</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => queryClient.invalidateQueries({ queryKey: ["sa-whatsapp-logs"] })}
                >
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card {...filtraPor(statusFilter, "all", "all", setStatusFilter)}>
              <CardContent className="pt-4 text-center">
                <div className="kpi-num text-2xl font-bold">{logs?.length || 0}</div>
                <div className="text-xs text-muted-foreground">Total mensajes</div>
              </CardContent>
            </Card>
            <Card {...filtraPor(statusFilter, "enviado", "all", setStatusFilter)}>
              <CardContent className="pt-4 text-center">
                <div className="kpi-num text-2xl font-bold text-emerald-600">
                  {logs?.filter((l) => l.status === "enviado").length || 0}
                </div>
                <div className="text-xs text-muted-foreground">Enviados</div>
              </CardContent>
            </Card>
            <Card {...filtraPor(statusFilter, "error", "all", setStatusFilter)}>
              <CardContent className="pt-4 text-center">
                <div className="kpi-num text-2xl font-bold text-destructive">
                  {logs?.filter((l) => l.status === "error").length || 0}
                </div>
                <div className="text-xs text-muted-foreground">Errores</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 text-center">
                <div className="kpi-num text-2xl font-bold">{filtered.length}</div>
                <div className="text-xs text-muted-foreground">Filtrados</div>
              </CardContent>
            </Card>
          </div>

          {/* Table */}
          <Card>
            <CardContent className="p-0">
              <div className="overflow-auto max-h-[500px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[140px]">Fecha</TableHead>
                      <TableHead>Destinatario</TableHead>
                      <TableHead>Teléfono</TableHead>
                      <TableHead>Tipo</TableHead>
                      <TableHead className="w-[80px]">Status</TableHead>
                      <TableHead className="w-[60px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logsLoading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-12">
                          <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                          Cargando...
                        </TableCell>
                      </TableRow>
                    ) : filtered.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                          No se encontraron mensajes
                        </TableCell>
                      </TableRow>
                    ) : (
                      filtered.map((log) => (
                        <TableRow key={log.id} className="cursor-pointer" onClick={() => setSelectedLog(log)}>
                          <TableCell className="text-xs font-mono">
                            {format(new Date(log.created_at), "dd/MM/yyyy HH:mm", { locale: es })}
                          </TableCell>
                          <TableCell className="text-sm">
                            {log.empresas?.nombre || "—"}
                          </TableCell>
                          <TableCell className="text-sm font-mono">{log.telefono}</TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="text-xs">{log.tipo}</Badge>
                          </TableCell>
                          <TableCell>{getStatusIcon(log.status)}</TableCell>
                          <TableCell>
                            <Eye className="h-4 w-4 text-muted-foreground" />
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="config" className="space-y-4">
          <FinamecWhatsApp pedir={saFetch} />

          {/* ── Per-empresa configs ── */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Key className="h-5 w-5" />
                APIs de WhatsApp por Empresa (Cobranza)
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Cada empresa configura su propia API para enviar avisos de cobranza a sus clientes.
              </p>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Empresa</TableHead>
                      <TableHead>API URL</TableHead>
                      <TableHead>Token</TableHead>
                      <TableHead className="w-[100px]">Estado</TableHead>
                      <TableHead>Avisos</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {configsLoading ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8">
                          <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                          Cargando...
                        </TableCell>
                      </TableRow>
                    ) : !waConfigs?.length ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                          No hay configuraciones de WhatsApp
                        </TableCell>
                      </TableRow>
                    ) : (
                      waConfigs.map((cfg) => (
                        <TableRow key={cfg.id}>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              <Building2 className="h-4 w-4 text-muted-foreground" />
                              {cfg.empresas?.nombre || cfg.empresa_id?.slice(0, 8)}
                            </div>
                          </TableCell>
                          <TableCell>
                            <code className="text-xs bg-muted px-2 py-1 rounded break-all max-w-[250px] block">
                              {cfg.api_url || "—"}
                            </code>
                          </TableCell>
                          <TableCell>
                            <code className="text-xs bg-muted px-2 py-1 rounded">
                              {cfg.api_token ? `${cfg.api_token.slice(0, 8)}...${cfg.api_token.slice(-4)}` : "—"}
                            </code>
                          </TableCell>
                          <TableCell>
                            {cfg.activo ? (
                              <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20">
                                <Wifi className="h-3 w-3 mr-1" /> Activo
                              </Badge>
                            ) : (
                              <Badge variant="secondary">
                                <WifiOff className="h-3 w-3 mr-1" /> Inactivo
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex gap-1 flex-wrap">
                              {cfg.aviso_dia_antes && <Badge variant="outline" className="text-[10px]">Día antes</Badge>}
                              {cfg.aviso_vencido && <Badge variant="outline" className="text-[10px]">Vencido</Badge>}
                              {cfg.enviar_recibo_pago && <Badge variant="outline" className="text-[10px]">Recibo</Badge>}
                              {!cfg.aviso_dia_antes && !cfg.aviso_vencido && !cfg.enviar_recibo_pago && (
                                <span className="text-xs text-muted-foreground">Ninguno</span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Dialog: Log detail ── */}
      <Dialog open={!!selectedLog} onOpenChange={() => setSelectedLog(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5" />
              Detalle del mensaje
            </DialogTitle>
          </DialogHeader>
          {selectedLog && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <Label className="text-muted-foreground text-xs">Empresa</Label>
                  <div className="font-medium">{selectedLog.empresas?.nombre || "—"}</div>
                </div>
                <div>
                  <Label className="text-muted-foreground text-xs">Teléfono</Label>
                  <div className="font-mono flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5" /> {selectedLog.telefono}
                  </div>
                </div>
                <div>
                  <Label className="text-muted-foreground text-xs">Tipo</Label>
                  <Badge variant="secondary">{selectedLog.tipo}</Badge>
                </div>
                <div>
                  <Label className="text-muted-foreground text-xs">Status</Label>
                  <div className="flex items-center gap-1">
                    {getStatusIcon(selectedLog.status)}
                    <span className="capitalize">{selectedLog.status}</span>
                  </div>
                </div>
                <div className="col-span-2">
                  <Label className="text-muted-foreground text-xs">Fecha</Label>
                  <div className="flex items-center gap-1 text-sm">
                    <Clock className="h-3.5 w-3.5" />
                    {format(new Date(selectedLog.created_at), "dd 'de' MMMM yyyy, HH:mm:ss", { locale: es })}
                  </div>
                </div>
                {selectedLog.error_detalle && (
                  <div className="col-span-2">
                    <Label className="text-muted-foreground text-xs">Error</Label>
                    <div className="text-destructive text-sm bg-destructive/10 rounded p-2">
                      {selectedLog.error_detalle}
                    </div>
                  </div>
                )}
              </div>
              <div>
                <Label className="text-muted-foreground text-xs">Mensaje</Label>
                <div className="mt-1 bg-muted/50 rounded-lg p-3 text-sm whitespace-pre-wrap max-h-[250px] overflow-auto">
                  {selectedLog.mensaje || "Sin mensaje"}
                </div>
              </div>
              {selectedLog.imagen_url && (
                <div>
                  <Label className="text-muted-foreground text-xs">Imagen</Label>
                  <img src={selectedLog.imagen_url} alt="Adjunto" className="mt-1 rounded max-h-40" />
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
