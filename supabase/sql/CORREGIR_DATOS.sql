-- Corrige datos dejados por los cálculos anteriores a 20261224190000. Correr después de esa migración.
-- No borra nada y se puede repetir sin duplicar.
BEGIN;

-- 1) Reintegros de cancelaciones cuyo dinero nunca salió: una salida que los compensa.
INSERT INTO public.movimientos_caja (caja_id, empresa_id, tipo, monto, concepto, prestamo_id, created_at)
SELECT x.caja_id, x.empresa_id, 'salida', x.sobra,
       'Corrección cancelación ' || x.id_prestamo || ' — reintegro sin desembolso', x.prestamo_id, x.f + interval '1 second'
FROM (
  SELECT p.id AS prestamo_id, p.id_prestamo, p.empresa_id, m.caja_id,
         max(m.created_at) FILTER (WHERE m.concepto LIKE 'Cancelación préstamo%reintegro%') AS f,
         sum(CASE WHEN m.tipo = 'entrada' THEN m.monto ELSE -m.monto END)
           - coalesce((SELECT sum(g.monto_recibido) FROM public.pagos g
                       WHERE g.prestamo_id = p.id AND g.caja_id = m.caja_id AND NOT g.anulado), 0) AS sobra
  FROM public.prestamos p
  JOIN public.movimientos_caja m ON m.prestamo_id = p.id
  WHERE p.estado = 'Cancelado'
  GROUP BY p.id, m.caja_id
) x
WHERE x.f IS NOT NULL AND x.sobra > 0.01;

-- 2) Reestructurados con saldo: la deuda ya vive en el préstamo nuevo.
UPDATE public.amortizacion a
   SET saldo_capital = 0, saldo_interes = 0, saldo_mora = 0, saldo_total = 0
  FROM public.prestamos p
 WHERE p.id = a.prestamo_id AND p.estado = 'Reestructurado' AND a.saldo_total <> 0;

-- 3) Abiertos que ya no deben nada: se recalculan y quedan Liquidados.
SELECT public.rebuild_amortizacion(p.id)
  FROM public.prestamos p
 WHERE p.estado IN ('Activo', 'Vencido')
   AND (SELECT sum(a.saldo_total) FROM public.amortizacion a WHERE a.prestamo_id = p.id) = 0;

-- 4) Liquidados que un recálculo reabriría por mora no cobrada: su último pago queda como liquidación.
DO $$
DECLARE
  r record;
  v_reabre boolean;
BEGIN
  FOR r IN SELECT id FROM public.prestamos WHERE estado = 'Liquidado' LOOP
    BEGIN
      PERFORM public.rebuild_amortizacion(r.id);
      SELECT estado <> 'Liquidado' INTO v_reabre FROM public.prestamos WHERE id = r.id;
      RAISE EXCEPTION USING ERRCODE = 'ZZ001';  -- solo es una prueba: se deshace
    EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
    END;
    IF v_reabre THEN
      UPDATE public.pagos SET liquidacion = true
       WHERE id = (SELECT id FROM public.pagos WHERE prestamo_id = r.id AND NOT anulado
                    ORDER BY fecha_pago DESC, created_at DESC LIMIT 1);
    END IF;
  END LOOP;
END $$;

COMMIT;
