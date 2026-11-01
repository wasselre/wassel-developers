-- The timed sales work runs from one tick: escalations, sequences, quality reviews, the
-- daily digest and collection reminders. Every company runs it, so it belongs in the chain.
-- Escalations start in log-only mode until a manager switches them on.
BEGIN;

DO $tick$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-ops-tick';
    PERFORM cron.schedule('app-ops-tick', '* * * * *', 'select public.app_ops_tick()');
  END IF;
END
$tick$;

COMMIT;
