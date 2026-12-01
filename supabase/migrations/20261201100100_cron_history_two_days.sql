-- Keep two days of scheduler history, not seven (Dammam move plan, finding #16; approved 2026-12-01).
--
-- pg_cron keeps a row for every run. With a timer every 5 seconds, seven days is about 276,000 runs and
-- half the test company's database (215 MB of 431 MB on 2026-12-01), which makes the dump for the move
-- bigger and slower. The hourly job app-cron-history-trim (20261103200200) now passes the window itself,
-- so the retention is written in cron.job: finished runs older than 2 days go, each job still keeps its
-- newest 10 runs whatever their age (the health page's last run for a job that runs rarely), and runs
-- under way or without a time stay. cron.schedule with the job's own name updates that job in place,
-- keeping its id and history. Same job, same schedule, no new function; it reads and writes only
-- cron.job_run_details and makes no outbound request.
BEGIN;

DO $trim$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('app-cron-history-trim', '41 * * * *', $cmd$select app_private.cron_history_trim(interval '2 days')$cmd$);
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
    IF (SELECT count(*) FROM cron.job WHERE jobname = 'app-cron-history-trim') <> 1
       OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'app-cron-history-trim' AND schedule = '41 * * * *'
                        AND command = $cmd$select app_private.cron_history_trim(interval '2 days')$cmd$ AND active) THEN
      RAISE EXCEPTION 'cron history trim: job not keeping two days';
    END IF;
  END IF;
END
$check$;

COMMIT;
