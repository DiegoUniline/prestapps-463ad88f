import { supabase } from "@/integrations/supabase/client";

/** Cuotas sin pagar de un préstamo, como las pide el formulario de pago. */
export async function cuotasPorCobrar(prestamoId: string) {
  const { data, error } = await supabase
    .from("amortizacion")
    .select("id, num_cuota, saldo_mora, saldo_interes, saldo_capital, saldo_total, mora_pagada, interes_pagado, capital_pagado, status, fecha_vencimiento")
    .eq("prestamo_id", prestamoId)
    .neq("status", "Pagada")
    .order("num_cuota");
  if (error) throw error;
  return (data || []).map((c) => ({
    id: c.id,
    num_cuota: c.num_cuota,
    saldo_mora: Number(c.saldo_mora || 0),
    saldo_interes: Number(c.saldo_interes || 0),
    saldo_capital: Number(c.saldo_capital || 0),
    saldo_total: Number(c.saldo_total || 0),
    mora_pagada: Number(c.mora_pagada || 0),
    interes_pagado: Number(c.interes_pagado || 0),
    capital_pagado: Number(c.capital_pagado || 0),
    status: c.status as string, // non-null: the .neq("status") filter excludes NULLs
    fecha_vencimiento: c.fecha_vencimiento,
  }));
}

export type CuotaPago = Awaited<ReturnType<typeof cuotasPorCobrar>>[number];
