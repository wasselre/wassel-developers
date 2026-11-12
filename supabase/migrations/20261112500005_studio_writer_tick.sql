-- AI-12: the Studio writer runs on Vercel, with the Fly worker as its backup.
-- Every writer job has a lane. New jobs go to 'vercel', which /api/studio-writer-tick claims; a job
-- whose stage times out twice there moves to 'worker', which only the Fly worker claims. The Fly
-- worker also takes a 'vercel' job left waiting more than 2 minutes past its time (the Vercel tick
-- is off or failing there), so a company with a backup worker never strands a job. Jobs that exist
-- when this runs keep their runner, the Fly worker: they are set to 'worker'.
-- A company without a Fly worker (mos_writing_settings.backup_worker, false until onboarding
-- sets it) cannot finish a job that timed out twice on Vercel, so that job fails visibly with a
-- plain message instead of waiting for nothing.
-- The database timer app-studio-writer-tick posts every 15 seconds only while a 'vercel' job is
-- due and none is running, and only when the vault holds this company's address (app_origin) and
-- the timer's secret (studio_writer_tick_secret), so it is inert until onboarding sets it; the route
-- is served only while config/studio-writer.json activation.enabled is on. Same pattern as
-- app-whatsapp-cloud-tick (20261103210200). Additive: existing callers keep their signatures.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Existing rows get 'worker' (their runner until now); new rows default to 'vercel'.
ALTER TABLE public.mos_writing_jobs ADD COLUMN IF NOT EXISTS lane text NOT NULL DEFAULT 'worker' CHECK (lane IN ('vercel', 'worker'));
ALTER TABLE public.mos_writing_jobs ALTER COLUMN lane SET DEFAULT 'vercel';
-- Timeouts on the Vercel lane so far: the second moves the job to the worker.
ALTER TABLE public.mos_writing_jobs ADD COLUMN IF NOT EXISTS lane_timeouts integer NOT NULL DEFAULT 0;
-- Does this company run the Fly writer worker? Only then can a job move to lane 'worker'.
ALTER TABLE public.mos_writing_settings ADD COLUMN IF NOT EXISTS backup_worker boolean NOT NULL DEFAULT false;
-- The 'worker' lane's queue, as the Fly claim sees it: its own jobs, and 'vercel' jobs overdue by
-- more than 2 minutes. A Vercel run is quiet for at most 800 s (vercel.json maxDuration), so it is
-- only taken for gone after 14 minutes.
CREATE OR REPLACE FUNCTION app_private.writing_vercel_stale() RETURNS interval LANGUAGE sql IMMUTABLE AS $$ SELECT interval '14 minutes' $$;
CREATE OR REPLACE FUNCTION app_private.writing_vercel_overdue() RETURNS interval LANGUAGE sql IMMUTABLE AS $$ SELECT interval '2 minutes' $$;

-- The claim of 20261103800100_ai_budget_waits.sql, for one lane. The Vercel lane runs one job at a
-- time per company, as the worker does (config/studio-writer.json workerConcurrency 1).
CREATE OR REPLACE FUNCTION app_private.writing_job_claim(p_worker_id text, p_kinds text[], p_lane text)
 RETURNS SETOF public.mos_writing_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE job_id uuid; closed text;
BEGIN
  IF p_lane NOT IN ('vercel', 'worker') THEN RAISE EXCEPTION 'unknown writer lane %', p_lane; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled) THEN RETURN; END IF;
  closed := app_private.ai_budget_closed('studio_writer');
  IF closed IS NOT NULL THEN
    UPDATE public.mos_writing_jobs SET waiting_for = closed WHERE status = 'queued' AND kind = ANY (p_kinds) AND waiting_for IS DISTINCT FROM closed;
    RETURN;
  END IF;
  IF p_lane = 'vercel' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('mos-writing-lane:vercel', 0));
    IF EXISTS (SELECT 1 FROM public.mos_writing_jobs WHERE status = 'running' AND lane = 'vercel' AND heartbeat_at >= now() - app_private.writing_vercel_stale()) THEN RETURN; END IF;
  END IF;
  UPDATE public.mos_writing_jobs SET waiting_for = NULL WHERE status = 'queued' AND waiting_for IS NOT NULL AND run_after <= now();
  SELECT id INTO job_id FROM public.mos_writing_jobs
   WHERE status = 'queued' AND run_after <= now() AND kind = ANY (p_kinds)
     AND (lane = p_lane OR (p_lane = 'worker' AND lane = 'vercel' AND run_after < now() - app_private.writing_vercel_overdue()))
   ORDER BY run_after, created_at, id
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF job_id IS NULL THEN RETURN; END IF;
  -- An overdue 'vercel' job the Fly worker takes is the worker's from now on.
  RETURN QUERY UPDATE public.mos_writing_jobs
     SET status = 'running', worker_id = p_worker_id, attempts = attempts + 1, stage = NULL, heartbeat_at = now(),
         started_at = coalesce(started_at, now()), updated_at = now(), waiting_for = NULL, lane = p_lane
   WHERE id = job_id RETURNING *;
END $$;

-- The Fly worker's claim keeps its name and signature: the 'worker' lane, and overdue 'vercel' jobs.
CREATE OR REPLACE FUNCTION public.mos_writing_job_claim(p_worker_id text, p_kinds text[])
 RETURNS SETOF public.mos_writing_jobs
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT * FROM app_private.writing_job_claim(p_worker_id, p_kinds, 'worker')
$$;

-- The Vercel tick's claim: only the 'vercel' lane.
CREATE OR REPLACE FUNCTION public.mos_writing_job_claim_vercel(p_worker_id text, p_kinds text[])
 RETURNS SETOF public.mos_writing_jobs
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT * FROM app_private.writing_job_claim(p_worker_id, p_kinds, 'vercel')
$$;

-- A timeout on the Vercel lane gives its attempt back and counts; the second moves the job to
-- the worker, or, with no Fly worker here, fails it with a message the person can act on (the
-- Studio page shows it in Arabic too, src/lib/studioWriter/client.ts writerAttentionText). On the
-- worker lane, and for any other error, as 20261102400200_writing_profiles.sql.
-- The message depends on what the job was doing (UI-R5-3): only reading pasted posts can be helped
-- by a smaller batch.
CREATE OR REPLACE FUNCTION app_private.writing_job_too_large(p_kind text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE p_kind
              WHEN 'profile_read' THEN 'Too many posts to read at once. Paste them in smaller batches.'
              WHEN 'write' THEN 'Writing this card took too long and stopped. Your brief is kept; shorten it and write again.'
              ELSE 'This took too long and stopped. Try again; if it stops again, contact Wassel support.'
            END $$;
CREATE OR REPLACE FUNCTION app_private.writing_job_lane_timeout(p_job_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_writing_jobs; msg text;
BEGIN
  SELECT * INTO j FROM public.mos_writing_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL THEN RETURN 'ignored'; END IF;
  msg := app_private.writing_job_too_large(j.kind);
  IF j.lane_timeouts + 1 >= 2 AND NOT coalesce((SELECT backup_worker FROM public.mos_writing_settings WHERE id), false) THEN
    UPDATE public.mos_writing_jobs
       SET status = 'failed', worker_id = NULL, heartbeat_at = NULL, stage = NULL, lane_timeouts = lane_timeouts + 1,
           error = msg, error_kind = 'too_large', finished_at = now(), updated_at = now()
     WHERE id = j.id;
    PERFORM app_private.writing_job_gave_up(j, msg);
    RETURN 'failed';
  END IF;
  UPDATE public.mos_writing_jobs
     SET status = 'queued', worker_id = NULL, heartbeat_at = NULL, stage = NULL, attempts = greatest(0, attempts - 1),
         lane_timeouts = lane_timeouts + 1, lane = CASE WHEN lane_timeouts + 1 >= 2 THEN 'worker' ELSE lane END,
         run_after = now() + interval '30 seconds', error_kind = 'timeout', updated_at = now()
   WHERE id = j.id;
  RETURN CASE WHEN j.lane_timeouts + 1 >= 2 THEN 'moved_to_worker' ELSE 'retry' END;
END $$;

CREATE OR REPLACE FUNCTION public.mos_writing_job_fail(p_job_id uuid, p_worker_id text, p_error text, p_error_kind text, p_retry boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_writing_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_writing_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
  IF p_error_kind = 'timeout' AND j.lane = 'vercel' THEN
    UPDATE public.mos_writing_jobs SET error = left(p_error, 2000) WHERE id = j.id;
    RETURN app_private.writing_job_lane_timeout(j.id);
  END IF;
  IF p_retry AND j.attempts < j.max_attempts THEN
    UPDATE public.mos_writing_jobs
       SET status = 'queued', run_after = now() + make_interval(secs => 30 * power(2, j.attempts - 1)), worker_id = NULL, heartbeat_at = NULL, stage = NULL,
           error = left(p_error, 2000), error_kind = p_error_kind, updated_at = now()
     WHERE id = j.id;
    RETURN 'retry';
  END IF;
  UPDATE public.mos_writing_jobs
     SET status = 'failed', stage = NULL, error = left(p_error, 2000), error_kind = p_error_kind, finished_at = now(), updated_at = now()
   WHERE id = j.id;
  PERFORM app_private.writing_job_gave_up(j, p_error);
  RETURN 'failed';
END $$;

-- A Vercel run that went quiet was cut off at the function's time limit: that is a timeout too.
-- Only once it has been quiet longer than the function may run (14 minutes against 800 s), so a
-- long stage that is still streaming is never swept and run twice.
CREATE OR REPLACE FUNCTION public.mos_writing_jobs_watchdog(p_stale interval DEFAULT interval '10 minutes') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_writing_jobs; n integer := 0; msg text := 'The work stopped before it finished. Start it again.';
BEGIN
  FOR j IN SELECT * FROM public.mos_writing_jobs
            WHERE status = 'running'
              AND heartbeat_at < now() - CASE WHEN lane = 'vercel' THEN greatest(p_stale, app_private.writing_vercel_stale()) ELSE p_stale END
            FOR UPDATE SKIP LOCKED LOOP
    n := n + 1;
    IF j.lane = 'vercel' THEN
      PERFORM app_private.writing_job_lane_timeout(j.id);
    ELSIF j.attempts < j.max_attempts THEN
      UPDATE public.mos_writing_jobs SET status = 'queued', run_after = now(), worker_id = NULL, heartbeat_at = NULL, stage = NULL, error_kind = 'swept', updated_at = now()
       WHERE id = j.id;
    ELSE
      UPDATE public.mos_writing_jobs SET status = 'failed', stage = NULL, error = msg, error_kind = 'swept', finished_at = now(), updated_at = now()
       WHERE id = j.id;
      PERFORM app_private.writing_job_gave_up(j, msg);
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- Is there anything for /api/studio-writer-tick to do? A Vercel run gone quiet for the watchdog, or a
-- due 'vercel' job while none is running, the company's writer is on and the AI budget is open.
-- While the budget is closed the tick is not called, so its claim cannot label the waiting jobs;
-- this check does it instead (waiting_for, which ai_waiting() counts and the usage page shows),
-- and clears the label once the budget opens, as the claim would.
CREATE OR REPLACE FUNCTION public.mos_writing_vercel_due() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE closed text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.mos_writing_jobs WHERE status = 'running' AND lane = 'vercel' AND heartbeat_at < now() - app_private.writing_vercel_stale()) THEN RETURN true; END IF;
  closed := app_private.ai_budget_closed('studio_writer');
  IF closed IS NOT NULL THEN
    UPDATE public.mos_writing_jobs SET waiting_for = closed
     WHERE status = 'queued' AND lane = 'vercel' AND waiting_for IS DISTINCT FROM closed;
    RETURN false;
  END IF;
  UPDATE public.mos_writing_jobs SET waiting_for = NULL
   WHERE status = 'queued' AND lane = 'vercel' AND waiting_for IS NOT NULL AND run_after <= now();
  RETURN EXISTS (SELECT 1 FROM public.mos_writing_jobs WHERE status = 'queued' AND lane = 'vercel' AND run_after <= now())
     AND NOT EXISTS (SELECT 1 FROM public.mos_writing_jobs WHERE status = 'running' AND lane = 'vercel' AND heartbeat_at >= now() - app_private.writing_vercel_stale());
END $$;

REVOKE ALL ON FUNCTION app_private.writing_job_claim(text, text[], text), app_private.writing_job_lane_timeout(uuid),
  app_private.writing_vercel_stale(), app_private.writing_vercel_overdue(), app_private.writing_job_too_large(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mos_writing_job_claim(text, text[]), public.mos_writing_job_claim_vercel(text, text[]),
  public.mos_writing_job_fail(uuid, text, text, text, boolean), public.mos_writing_jobs_watchdog(interval), public.mos_writing_vercel_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mos_writing_job_claim(text, text[]), public.mos_writing_job_claim_vercel(text, text[]),
  public.mos_writing_job_fail(uuid, text, text, text, boolean), public.mos_writing_jobs_watchdog(interval), public.mos_writing_vercel_due() TO service_role;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-studio-writer-tick';
    PERFORM cron.schedule('app-studio-writer-tick', '15 seconds', $job$
  select net.http_post(
    url:=rtrim((select decrypted_secret from vault.decrypted_secrets where name='app_origin'),'/')||'/api/studio-writer-tick',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='studio_writer_tick_secret')),
    body:='{}'::jsonb, timeout_milliseconds:=60000)
  where public.mos_writing_vercel_due()
    and exists (select 1 from vault.decrypted_secrets where name='studio_writer_tick_secret')
    and exists (select 1 from vault.decrypted_secrets where name='app_origin');
$job$);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;
