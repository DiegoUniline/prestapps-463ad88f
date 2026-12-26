import { supabase } from "@/integrations/supabase/client";

/** Llama una Edge Function y, si falla, lanza el mensaje que respondió el servidor. */
export async function llamarFuncion<T>(nombre: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(nombre, { body });
  if (error) {
    const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
    const r = await ctx?.json?.().catch(() => null);
    throw new Error(r?.error || "No se pudo completar. Intenta de nuevo.");
  }
  return data as T;
}
