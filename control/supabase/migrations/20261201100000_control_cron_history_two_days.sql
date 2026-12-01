-- wd-control keeps two days of scheduler history, not seven: the company chain's
-- 20261201100100_cron_history_two_days.sql (Dammam move plan, finding #16; approved 2026-12-01).
-- The hourly job control-cron-history-trim (20261129130000) now passes the window itself, so the retention
-- is written in cron.job: finished runs older than 2 days go, each job keeps its newest 10 runs, and runs
-- under way or without a time stay. cron.schedule with the job's own name updates that job in place,
-- keeping its id and history. Same job, same schedule, no new function; it reads and writes only
-- cron.job_run_details and makes no outbound request. Applies only to wd-control.
BEGIN;

DO $trim$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('control-cron-history-trim', '41 * * * *', $cmd$select control_private.cron_history_trim(interval '2 days')$cmd$);
  END IF;
END
$trim$;

DO $check$
BEGIN
  IF to_regprocedure('control_private.cron_history_trim(interval,integer)') IS NULL THEN
    RAISE EXCEPTION 'cron history trim: function missing';
  END IF;
  -- Nested, not joined with AND: one condition is planned whole, and cron.job exists only with pg_cron.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF (SELECT count(*) FROM cron.job WHERE jobname = 'control-cron-history-trim') <> 1
       OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'control-cron-history-trim' AND schedule = '41 * * * *'
                        AND command = $cmd$select control_private.cron_history_trim(interval '2 days')$cmd$ AND active) THEN
      RAISE EXCEPTION 'cron history trim: job not keeping two days';
    END IF;
  END IF;
END
$check$;

COMMIT;
