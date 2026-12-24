import { useQuery, useMutation, useQueryClient, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { PAGE_SIZE, pageRange } from "@/hooks/usePaginacion";
import type { Cliente, ClienteInsert } from "@/types/cliente";
import type { Enums, TablesInsert } from "@/integrations/supabase/types";

const CLIENTE_COLUMNS = `
  id, id_cliente, nombre_completo, telefono, correo,
  documento_identidad, dni, direccion, foto_cliente,
  gps_lat, gps_lng, activo, sexo, situacion_laboral,
  ingresos, estado_civil, dependientes, estado, created_at, empresa_id,
  fecha_nacimiento, tipo_vivienda, gastos_mensuales, notas,
  trabajo_empresa, trabajo_cargo, trabajo_telefono, trabajo_antiguedad, direccion_trabajo,
  ref1_nombre, ref1_telefono, ref1_parentesco,
  ref2_nombre, ref2_telefono, ref2_parentesco,
  aval_nombre, aval_telefono, aval_direccion, aval_dni, aval_parentesco,
  tipo_persona, rfc, razon_social, dom_calle, dom_numero, dom_colonia,
  dom_municipio, dom_ciudad, dom_estado, dom_cp
`;

/**
 * Valor seguro para un filtro `ilike` dentro de `.or()`: escapa comodines de LIKE (%, _ y barra invertida)
 * y lo envuelve en comillas dobles para que comas, puntos, dos puntos o paréntesis
 * del texto buscado no rompan la sintaxis de PostgREST.
 */
function ilikeOrValue(term: string) {
  const like = term.replace(/[\\%_]/g, (c) => `\\${c}`);
  const quoted = `%${like}%`.replace(/["\\]/g, (c) => `\\${c}`);
  return `"${quoted}"`;
}

const CLIENTE_LIST_COLUMNS = "id, id_cliente, nombre_completo, telefono, dni, situacion_laboral, estado, activo, created_at";

export type ClienteListado = Pick<
  Cliente,
  "id" | "id_cliente" | "nombre_completo" | "telefono" | "dni" | "situacion_laboral" | "estado" | "activo" | "created_at"
>;

interface ClientesFiltros { estado?: string; search?: string; empresaId?: string; page?: number; pageSize?: number }

/** Listado paginado en servidor: filtros, búsqueda y orden en PostgREST; solo la página visible. */
export function clientesOpts(filters: ClientesFiltros) {
  const page = filters.page ?? 0;
  const pageSize = filters.pageSize ?? PAGE_SIZE;
  return queryOptions({
    queryKey: ["clientes", filters.empresaId, filters.estado, filters.search, page, pageSize],
    enabled: !!filters.empresaId,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let query = supabase
        .from("clientes")
        .select(CLIENTE_LIST_COLUMNS, { count: "exact" })
        .eq("empresa_id", filters.empresaId ?? "")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });

      if (filters.estado && filters.estado !== "todos") {
        query = query.eq("estado", filters.estado as Enums<"cliente_estado">);
      }
      if (filters.search) {
        const pattern = ilikeOrValue(filters.search);
        query = query.or(
          `nombre_completo.ilike.${pattern},id_cliente.ilike.${pattern},telefono.ilike.${pattern},correo.ilike.${pattern}`
        );
      }

      const [from, to] = pageRange(page, pageSize);
      const { data, error, count } = await query.range(from, to);
      if (error) throw error;
      return { rows: (data || []) as ClienteListado[], total: count ?? 0 };
    },
  });
}

export function useClientes(filters: ClientesFiltros) {
  return useQuery(clientesOpts(filters));
}

export function useCliente(id: string | undefined) {
  return useQuery({
    queryKey: ["cliente", id],
    queryFn: async () => {
      if (!id) return null;
      const { data, error } = await supabase
        .from("clientes")
        .select(CLIENTE_COLUMNS)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as Cliente | null;
    },
    enabled: !!id,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreateCliente() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (cliente: ClienteInsert & { empresa_id?: string }) => {
      const { data, error } = await supabase
        .from("clientes")
        .insert(cliente as TablesInsert<"clientes">)
        .select()
        .single();
      if (error) throw error;
      return data as unknown as Cliente;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["clientes"] });
    },
  });
}

export function useUpdateCliente() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Cliente> & { id: string }) => {
      const { data, error } = await supabase
        .from("clientes")
        .update(updates)
        .eq("id", id)
        .select()
        .single();
      if (error) throw error;
      return data as unknown as Cliente;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["cliente", data.id], data);
      queryClient.invalidateQueries({ queryKey: ["clientes"] });
      queryClient.invalidateQueries({ queryKey: ["cliente", data.id] });
    },
  });
}

export function useDeleteCliente() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("clientes").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["clientes"] });
    },
  });
}
