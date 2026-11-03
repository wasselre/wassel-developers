-- pg_cron keeps a row for every run of every job, about 9,000 a day on each company, and never
-- deletes them; only the run id is indexed, so the table only grows. Every hour, delete the runs
-- older than 7 days, but keep each job's newest 10 runs, so the company health page still shows a
-- last run for a job that runs rarely. Only finished runs (succeeded or failed) with a time are
-- trimmed. The job reads and writes only cron.job_run_details and makes no outbound request
-- (approved by the owner on 2026-11-03; listed with the database crons in AGENTS.md).
BEGIN;

CREATE OR REPLACE FUNCTION app_private.cron_history_trim(p_keep interval DEFAULT interval '7 days', p_keep_runs integer DEFAULT 10)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  trimmed bigint;
BEGIN
  -- No scheduler on this database: nothing is known, so nothing is trimmed.
  IF to_regclass('cron.job_run_details') IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_keep IS NULL OR p_keep < interval '1 day' OR p_keep_runs IS NULL OR p_keep_runs < 1 THEN
    RAISE EXCEPTION 'Keep at least one day of history and one run per job' USING ERRCODE = 'WS422';
  END IF;
  WITH ranked AS (
    SELECT runid, row_number() OVER (PARTITION BY jobid ORDER BY runid DESC) AS newest
      FROM cron.job_run_details
  )
  DELETE FROM cron.job_run_details d
   USING ranked r
   WHERE r.runid = d.runid
     AND r.newest > p_keep_runs
     AND d.status IN ('succeeded', 'failed')
     AND coalesce(d.end_time, d.start_time) < now() - p_keep;
  GET DIAGNOSTICS trimmed = ROW_COUNT;
  RETURN trimmed;
END
$fn$;

REVOKE ALL ON FUNCTION app_private.cron_history_trim(interval, integer) FROM PUBLIC, anon, authenticated;

DO $trim$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-cron-history-trim';
    PERFORM cron.schedule('app-cron-history-trim', '41 * * * *', 'select app_private.cron_history_trim()');
  END IF;
END
$trim$;

DO $check$
BEGIN
  IF to_regprocedure('app_private.cron_history_trim(interval,integer)') IS NULL THEN
    RAISE EXCEPTION 'cron history trim: function missing';
  END IF;
  -- Nested, not joined with AND: one condition is planned whole, and cron.job exists only with pg_cron.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'app-cron-history-trim' AND schedule = '41 * * * *'
                     AND command = 'select app_private.cron_history_trim()' AND active) THEN
      RAISE EXCEPTION 'cron history trim: job not scheduled';
    END IF;
  END IF;
END
$check$;

COMMIT;
