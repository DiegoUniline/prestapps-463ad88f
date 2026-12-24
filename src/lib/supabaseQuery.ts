import { supabase } from "@/integrations/supabase/client";

/**
 * Fetches ALL rows from a Supabase query by paginating in chunks of `pageSize`.
 * Supabase has a default limit of 1000 rows — this function loops until all rows are retrieved.
 * Pass a query builder (before calling .then or awaiting) — the function will add .range() automatically.
 *
 * Offset pagination is only correct with a total, stable order: without it Postgres may return
 * overlapping/missing rows between pages. If the builder is not already ordered by `tiebreaker`
 * (default "id"), it is appended as the LAST order column, so the caller's order is preserved.
 * Pass `{ tiebreaker: null }` only for builders whose result has no unique column.
 */
export interface PageableQuery<T> {
  range(from: number, to: number): PromiseLike<{ data: T[] | null; error: unknown }>;
  order(column: string, options?: { ascending?: boolean }): PageableQuery<T>;
}

export async function fetchAllRows<T>(
  queryBuilder: PageableQuery<T>,
  pageSize = 1000,
  opts: { tiebreaker?: string | null } = {}
): Promise<T[]> {
  const tiebreaker = opts.tiebreaker === undefined ? "id" : opts.tiebreaker;
  if (tiebreaker && typeof queryBuilder?.order === "function") {
    const url = (queryBuilder as unknown as { url?: URL }).url;
    const current: string = url?.searchParams?.get("order") || "";
    const ordered = current.split(",").some((part) => part.split(".")[0] === tiebreaker);
    if (!ordered) queryBuilder = queryBuilder.order(tiebreaker, { ascending: true });
  }

  const all: T[] = [];
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const { data, error } = await queryBuilder.range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...(data as T[]));
    if (data.length < pageSize) {
      hasMore = false;
    } else {
      from += pageSize;
    }
  }

  return all;
}

/**
 * Calls a Postgres RPC that is not (yet) in the generated Database types.
 */
export function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: T | null; error: { message: string } | null }> {
  type UntypedRpc = { rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: T | null; error: { message: string } | null }> };
  return (supabase as unknown as UntypedRpc).rpc(fn, args);
}
