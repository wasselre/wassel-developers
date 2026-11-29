-- wd-control's scheduler history trim, the same rule as the company chain's 20261103200200_cron_history_trim.sql.
-- pg_cron keeps a row for every run of every job and never deletes them; with the line service's minute probe
-- that is about 1,800 rows a day here (pg_cron and the line-service timers were switched on 2026-11-29). Every
-- hour, delete the finished runs (succeeded or failed) older than 7 days, but keep each job's newest 10 runs, so
-- a job that runs rarely still shows its last runs. The job reads and writes only cron.job_run_details and makes
-- no outbound request. pg_net's own response table is already kept for 6 hours only. Applies only to wd-control.
BEGIN;

CREATE OR REPLACE FUNCTION control_private.cron_history_trim(p_keep interval DEFAULT interval '7 days', p_keep_runs integer DEFAULT 10)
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
    RAISE EXCEPTION 'Keep at least one day of history and one run per job';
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

REVOKE ALL ON FUNCTION control_private.cron_history_trim(interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.cron_history_trim(interval, integer) TO service_role;

DO $trim$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'control-cron-history-trim';
    PERFORM cron.schedule('control-cron-history-trim', '41 * * * *', 'select control_private.cron_history_trim()');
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
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'control-cron-history-trim' AND schedule = '41 * * * *'
                     AND command = 'select control_private.cron_history_trim()' AND active) THEN
      RAISE EXCEPTION 'cron history trim: job not scheduled';
    END IF;
  END IF;
END
$check$;

COMMIT;
