import type { QueryClient } from "@tanstack/react-query";
import type { ContextoPrecarga } from "@/lib/precargar";
import { useState } from "react";
import { $$, errorMessage } from "@/lib/utils";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient, queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { rpc } from "@/lib/supabaseQuery";
import { useEmpresa } from "@/contexts/EmpresaContext";
import { toast } from "sonner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Plus, ArrowLeft, Pencil, Save, X, MapPin, Loader2 } from "lucide-react";

interface Ruta {
  id: string;
  nombre: string;
  descripcion: string | null;
  cobrador_id: string | null;
  created_at: string | null;
  cobradorNombre: string;
  prestamosCount: number;
}

const rutasOpts = (empresaId: string) => queryOptions({
  queryKey: ["rutas-page", empresaId],
  queryFn: async () => {
    const { data: rutas, error } = await supabase
      .from("rutas")
      .select("id, nombre, descripcion, cobrador_id, created_at")
      .eq("empresa_id", empresaId)
      .order("nombre");
    if (error) throw error;

    // Get cobrador names from profiles
    const cobIds = [...new Set((rutas || []).map(r => r.cobrador_id).filter((id): id is string => !!id))];
    const cobMap: Record<string, string> = {};
    if (cobIds.length) {
      const { data: profiles } = await supabase.from("profiles").select("id, nombre_completo").in("id", cobIds);
      for (const c of profiles || []) cobMap[c.id] = c.nombre_completo;
    }

    // Count prestamos per ruta (COUNT en SQL, sin tope de 1000 filas)
    const { data: conteos, error: cErr } = await rpc<{ ruta_id: string; total: number }[]>("prestamos_por_ruta");
    if (cErr) throw cErr;
    const countMap: Record<string, number> = {};
    for (const c of conteos || []) countMap[c.ruta_id] = Number(c.total || 0);

    return (rutas || []).map((r): Ruta => ({
      ...r,
      cobradorNombre: r.cobrador_id ? cobMap[r.cobrador_id] || "—" : "Sin asignar",
      prestamosCount: countMap[r.id] || 0,
    }));
  },
});

function useRutas(empresaId: string) {
  return useQuery(rutasOpts(empresaId));
}

function useCobradores(empresaId: string) {
  return useQuery({
    queryKey: ["cobradores-options", empresaId],
    enabled: !!empresaId,
    queryFn: async () => {
      // Perfiles activos de la empresa (pocos) y luego cuáles tienen rol cobrador
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, nombre_completo")
        .eq("empresa_id", empresaId)
        .eq("activo", true)
        .order("nombre_completo");
      if (!profiles?.length) return [];
      const { data: roles } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "cobrador")
        .in("user_id", profiles.map((p) => p.id));
      const cobradorIds = new Set((roles || []).map((r) => r.user_id));
      return profiles.filter((p) => cobradorIds.has(p.id)).map((p) => ({ id: p.id, nombre: p.nombre_completo }));
    },
  });
}

function RutasListPage() {
  const navigate = useNavigate();
  const { empresaId } = useEmpresa();
  const { data: rutas = [], isLoading } = useRutas(empresaId);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Rutas</h1>
        <Button size="sm" className="h-8 text-[13px]" onClick={() => navigate("/rutas/nuevo")}>
          <Plus className="h-3.5 w-3.5 mr-1.5" />Nueva Ruta
        </Button>
      </div>
      {/* MOBILE Cards */}
      <div className="md:hidden space-y-3">
        {isLoading ? Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="bg-card rounded-lg border border-border p-4"><Skeleton className="h-4 w-3/4 mb-2" /><Skeleton className="h-3 w-1/2" /></div>
        )) : rutas.length === 0 ? (
          <p className="text-center py-8 text-muted-foreground text-[13px]">No hay rutas registradas</p>
        ) : rutas.map((r) => (
          <div key={r.id} className="bg-card rounded-lg border border-border shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)] p-3 cursor-pointer active:bg-muted/50 transition-colors" onClick={() => navigate(`/rutas/${r.id}`)}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin className="h-4 w-4 text-primary shrink-0" />
                <p className="font-semibold text-[13px] truncate">{r.nombre}</p>
              </div>
              <span className="text-[12px] font-medium text-primary shrink-0 ml-2">{r.prestamosCount} prést.</span>
            </div>
            <div className="mt-1.5 text-[11px] text-muted-foreground">
              <p>Cobrador: {r.cobradorNombre}</p>
              {r.descripcion && <p className="truncate">{r.descripcion}</p>}
            </div>
          </div>
        ))}
      </div>

      {/* DESKTOP Table */}
      <div className="hidden md:block bg-card rounded-lg border border-border overflow-x-auto shadow-[0_1px_3px_0_hsl(0_0%_0%/0.04)]">
        <Table>
          <TableHeader>
            <TableRow className="bg-table-header hover:bg-table-header border-b">
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Nombre</TableHead>
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Cobrador</TableHead>
              <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Descripción</TableHead>
              <TableHead className="text-right text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2.5">Préstamos</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i}><TableCell colSpan={4} className="px-3 py-3"><Skeleton className="h-4 w-full" /></TableCell></TableRow>
              ))
            ) : rutas.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-8 text-muted-foreground text-[13px]">No hay rutas registradas</TableCell></TableRow>
            ) : rutas.map((r) => (
              <TableRow key={r.id} className="cursor-pointer border-b border-border/50 hover:bg-table-hover transition-colors" onClick={() => navigate(`/rutas/${r.id}`)}>
                <TableCell className="font-medium text-[13px] px-3"><div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-primary" />{r.nombre}</div></TableCell>
                <TableCell className="text-[13px] px-3">{r.cobradorNombre}</TableCell>
                <TableCell className="text-muted-foreground text-[13px] px-3">{r.descripcion || "—"}</TableCell>
                <TableCell className="text-right text-[13px] px-3">{r.prestamosCount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function RutaDetallePage() {
  const { id } = useParams();
  const isNew = id === "nuevo";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { empresaId } = useEmpresa();
  const { data: cobradores = [] } = useCobradores(empresaId);

  const { data: ruta, isLoading } = useQuery({
    queryKey: ["ruta-detalle", id],
    queryFn: async () => {
      if (isNew) return null;
      const { data, error } = await supabase.from("rutas").select("id, nombre, descripcion, cobrador_id, empresa_id, created_at").eq("id", id!).single();
      if (error) throw error;
      return data;
    },
    enabled: !isNew,
  });

  // Prestamos in this ruta
  const { data: prestamosRuta = [] } = useQuery({
    queryKey: ["prestamos-ruta", id],
    queryFn: async () => {
      const { data } = await supabase
        .from("prestamos")
        .select("id, monto_solicitado, estado, clientes ( nombre_completo )")
        .eq("ruta_id", id!)
        .not("estado", "in", '("Cancelado")')
        .order("created_at", { ascending: false });
      return data || [];
    },
    enabled: !isNew && !!id,
  });

  const [editing, setEditing] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [cobradorId, setCobradorId] = useState<string>("");

  // Sync form when ruta loads
  const [synced, setSynced] = useState(false);
  if (ruta && !synced) {
    setNombre(ruta.nombre);
    setDescripcion(ruta.descripcion || "");
    setCobradorId(ruta.cobrador_id || "__none__");
    setSynced(true);
  }

  const handleGuardar = async () => {
    if (!nombre.trim()) { toast.error("El nombre es requerido"); return; }
    setSaving(true);
    try {
      if (isNew) {
        const { error } = await supabase.from("rutas").insert({
          nombre: nombre.trim(),
          descripcion: descripcion.trim() || null,
          cobrador_id: cobradorId === "__none__" ? null : (cobradorId || null),
          empresa_id: empresaId,
        });
        if (error) throw error;
        toast.success("Ruta creada");
      } else {
        const { error } = await supabase.from("rutas").update({
          nombre: nombre.trim(),
          descripcion: descripcion.trim() || null,
          cobrador_id: cobradorId === "__none__" ? null : (cobradorId || null),
        }).eq("id", id!);
        if (error) throw error;
        toast.success("Ruta actualizada");
      }
      queryClient.invalidateQueries({ queryKey: ["rutas-page"] });
      queryClient.invalidateQueries({ queryKey: ["ruta-detalle", id] });
      if (isNew) navigate("/rutas");
      else setEditing(false);
    } catch (err) {
      toast.error("Error: " + errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (!isNew && isLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const cobradorNombre = cobradores.find((c) => c.id === cobradorId || c.id === (cobradorId === "__none__" ? null : cobradorId))?.nombre || "Sin asignar";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/rutas")}><ArrowLeft className="h-4 w-4" /></Button>
          <div>
            <div className="flex items-center gap-2"><p className="text-sm text-muted-foreground">Rutas</p><span className="text-sm text-muted-foreground">/</span><p className="text-sm">{isNew ? "Nueva" : nombre}</p></div>
            <h1 className="text-2xl font-bold">{isNew ? "Nueva Ruta" : nombre}</h1>
          </div>
        </div>
        <div className="flex gap-2">
          {editing ? (
            <>
              <Button variant="outline" onClick={() => isNew ? navigate("/rutas") : setEditing(false)}><X className="h-4 w-4 mr-2" />Descartar</Button>
              <Button onClick={handleGuardar} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}Guardar
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4 mr-2" />Editar</Button>
          )}
        </div>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Información</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-4">
          <div>
            <Label className="text-xs text-muted-foreground">Nombre</Label>
            {editing ? <Input value={nombre} onChange={(e) => setNombre(e.target.value)} /> : <p className="text-sm font-medium mt-1">{nombre || "—"}</p>}
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Cobrador</Label>
            {editing ? (
              <Select value={cobradorId} onValueChange={setCobradorId}>
                <SelectTrigger><SelectValue placeholder="Seleccionar cobrador" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Sin asignar</SelectItem>
                  {cobradores.map((c) => <SelectItem key={c.id} value={c.id}>{c.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : <p className="text-sm font-medium mt-1">{cobradorNombre}</p>}
          </div>
          <div className="col-span-2">
            <Label className="text-xs text-muted-foreground">Descripción</Label>
            {editing ? <Input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} /> : <p className="text-sm font-medium mt-1">{descripcion || "—"}</p>}
          </div>
        </CardContent>
      </Card>
      {!isNew && (
        <Card>
          <CardHeader><CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Préstamos en esta Ruta ({prestamosRuta.length})</CardTitle></CardHeader>
          <CardContent>
            {prestamosRuta.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No hay préstamos asignados a esta ruta</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-table-header hover:bg-table-header border-b">
                    <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2">Cliente</TableHead>
                    <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2 text-right">Monto</TableHead>
                    <TableHead className="text-[11px] uppercase tracking-wider font-semibold text-table-header-foreground px-3 py-2">Estado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prestamosRuta.map((p) => (
                    <TableRow key={p.id} className="border-b border-border/50 hover:bg-table-hover cursor-pointer" onClick={() => navigate(`/prestamos/${p.id}`)}>
                      <TableCell className="text-[13px] px-3">{p.clientes?.nombre_completo || "—"}</TableCell>
                      <TableCell className="text-[13px] px-3 text-right">{$$(Number(p.monto_solicitado))}</TableCell>
                      <TableCell className="text-[13px] px-3">{p.estado}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
      </div>
  );
}

export default function RutasPage() {
  const { id } = useParams();
  return id ? <RutaDetallePage /> : <RutasListPage />;
}

/** Consultas que se adelantan al apuntar el menú (ver lib/precargar). */
RutasPage.precargar = (qc: QueryClient, { empresaId }: ContextoPrecarga) => {
  void qc.prefetchQuery(rutasOpts(empresaId));
};
