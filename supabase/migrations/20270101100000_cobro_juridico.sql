-- Un crédito en jurídico se puede cobrar al abrir a su cliente. Sigue sin salir en la ruta del día.
DO $$ DECLARE d text := pg_get_functiondef('public.ruta_hoy(uuid,uuid)'::regprocedure); n text; BEGIN
  IF position('Juridico' IN d) > 0 THEN RETURN; END IF;
  n := replace(d, $q$OR (p.estado::text = 'Liquidado' AND pg.total > 0))$q$,
    $q$OR (p.estado::text = 'Liquidado' AND pg.total > 0) OR (p_prestamo IS NOT NULL AND p.estado::text = 'Juridico'))$q$);
  IF n = d THEN RAISE EXCEPTION 'ruta_hoy cambió: revisa los estados'; END IF;
  d := n;
  n := replace(d, $q$'cobradorId', p.cobrador_id,$q$, $q$'cobradorId', p.cobrador_id, 'juridico', p.estado::text = 'Juridico',$q$);
  IF n = d THEN RAISE EXCEPTION 'ruta_hoy cambió: revisa dónde va jurídico'; END IF;
  EXECUTE n;
END $$;
