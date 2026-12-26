-- Ejecutar SOLO al hacer el cambio final (activa cobros automáticos y WhatsApp).
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
SELECT cron.schedule('auto-charge-daily','0 8 * * *',$job$
  SELECT
    net.http_post(
      url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/stripe-auto-charge',
      headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc"}'::jsonb,
      body := concat('{"time": "', now(), '"}')::jsonb
    ) AS request_id;
  $job$);
SELECT cron.schedule('billing-cycle-daily','0 6 * * *',$job$
  select
    net.http_post(
        url:='https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/billing-cycle',
        headers:='{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc"}'::jsonb,
        body:=concat('{"time": "', now(), '"}')::jsonb
    ) as request_id;
  $job$);
SELECT cron.schedule('whatsapp-daily-reminders','0 15 * * *',$job$
  SELECT net.http_post(
    url:='https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/whatsapp-cron',
    headers:='{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc"}'::jsonb,
    body:='{}'::jsonb
  ) AS request_id;
  $job$);
SELECT cron.schedule('billing-notifications-9am','0 15 * * *',$job$
  SELECT net.http_post(
    url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/billing-notifications',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc"}'::jsonb,
    body := '{}'::jsonb
  ) AS request_id;
  $job$);
SELECT cron.schedule('whatsapp-cola','* * * * *',$job$
    SELECT net.http_post(
      url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/whatsapp-sender',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc'),
      body := jsonb_build_object('action', 'process-queue'),
      timeout_milliseconds := 120000
    )
    WHERE EXISTS (SELECT 1 FROM public.whatsapp_cola
                   WHERE estado IN ('pendiente', 'enviando') AND proximo_intento <= now());
  $job$);
SELECT cron.schedule('limpieza-diaria','30 9 * * *',$job$
    DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';
    SELECT net.http_post(
      url := 'https://daxhtnqvvyfbsvyktdnk.supabase.co/functions/v1/limpieza-storage',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRheGh0bnF2dnlmYnN2eWt0ZG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMjc0MzcsImV4cCI6MjExMzcwMzQzN30.GB4FtNLONEhNO2xX0GcmCJ7mQXtMtQUJNZFG4cHoJcc'),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $job$);
-- Solo empresas vigentes. Mora por día y estados (Activo/Vencido) todos los días a las 00:10 de México, con o sin WhatsApp.
SELECT cron.schedule('mora-diaria','10 6 * * *',$job$
    SELECT count(public.recalcular_mora_empresa(e.id)), count(public.actualizar_estados_prestamos(e.id))
      FROM public.empresas e
     WHERE EXISTS (SELECT 1 FROM public.suscripciones s
                    WHERE s.empresa_id = e.id AND s.estado NOT IN ('cancelada', 'suspendida'));
  $job$);
