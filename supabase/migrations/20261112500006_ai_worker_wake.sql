-- AI-20: the database wakes the company's combined AI worker (`wd-<slug>-ai`, worker/src/aiWorker.ts)
-- when one of its lanes has a job, instead of a machine polling all day (plan C5).
-- * app_private.ai_worker_due() says whether any lane has work its claim would take now: file AI,
--   the designer, and the writer's backup lane ('worker' only; lane 'vercel' has its own tick).
--   A lane counts only while the company's switch is on, its AI feature is in the plan and its AI
--   budget is open, so a closed budget or a feature outside the plan never keeps a machine awake.
--   A running job gone quiet counts too, so a woken worker's watchdog can take it back.
-- * app_private.ai_worker_wake() posts to the vault's ai_worker_url + /wake with the bearer
--   ai_worker_secret through pg_net, only when both values exist and work is due. It never fails
--   the insert that called it. Tonight no company's vault holds them, so it is inert everywhere.
-- * Statement-level triggers on each lane's job table call it after an insert (and when a writer
--   job moves to lane 'worker'); later lanes add their own trigger.
-- * The timer app-ai-worker-rewake runs every 5 minutes and wakes again while work waits, so a
--   lost wake-up is retried.
-- * public.ai_worker_features_in_plan(text[]) lets the worker's service role ask the plan
--   (app_private.ai_feature_in_plan, 20261112500002) which of its lanes' features are offered.
-- Every table and function of another migration is looked up first (to_regclass, to_regprocedure)
-- and reached through dynamic SQL, so the chain replays on a blank database. Additive.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Is this feature's budget open and the feature in the plan? Both functions may be missing.
CREATE OR REPLACE FUNCTION app_private.ai_worker_feature_open(p_feature text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING p_feature;
    IF NOT coalesce(ok, false) THEN RETURN false; END IF;
  END IF;
  IF to_regprocedure('app_private.ai_budget_closed(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.ai_budget_closed($1) IS NULL' INTO ok USING p_feature;
    RETURN coalesce(ok, false);
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_worker_due() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE due boolean;
BEGIN
  -- File AI: a queued job whose wait is over, or one running for 30 minutes (its watchdog's limit).
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL AND to_regclass('public.file_enrichment_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.file_enrichment_settings WHERE id AND is_enabled)
      AND EXISTS (SELECT 1 FROM public.file_enrichment_jobs j
                   WHERE (j.status = 'queued' AND (to_jsonb(j)->>'not_before' IS NULL OR (to_jsonb(j)->>'not_before')::timestamptz <= now()))
                      OR (j.status = 'running' AND j.started_at < now() - interval '30 minutes'))$q$ INTO due;
    IF due AND app_private.ai_worker_feature_open('file_tagging') THEN RETURN true; END IF;
  END IF;
  -- The designer: a due queued job, or a running one gone quiet for its watchdog.
  IF to_regclass('public.mos_design_jobs') IS NOT NULL AND to_regclass('public.mos_design_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.mos_design_settings WHERE id AND is_enabled)
      AND EXISTS (SELECT 1 FROM public.mos_design_jobs
                   WHERE (status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))$q$ INTO due;
    IF due AND app_private.ai_worker_feature_open('image_design') THEN RETURN true; END IF;
  END IF;
  -- The writer's backup lane: lane 'worker' only.
  IF to_regclass('public.mos_writing_jobs') IS NOT NULL AND to_regclass('public.mos_writing_settings') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.mos_writing_jobs') AND attname = 'lane' AND NOT attisdropped) THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled)
      AND EXISTS (SELECT 1 FROM public.mos_writing_jobs
                   WHERE lane = 'worker' AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes')))$q$ INTO due;
    IF due AND app_private.ai_worker_feature_open('studio_writer') THEN RETURN true; END IF;
  END IF;
  RETURN false;
END $$;

-- Posts one wake. True when a post was queued. Never raises: a job's insert must not fail for it.
CREATE OR REPLACE FUNCTION app_private.ai_worker_wake() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE wake_url text; wake_secret text;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO wake_url USING 'ai_worker_url';
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO wake_secret USING 'ai_worker_secret';
  IF coalesce(btrim(wake_url), '') = '' OR coalesce(btrim(wake_secret), '') = '' THEN RETURN false; END IF;
  IF NOT app_private.ai_worker_due() THEN RETURN false; END IF;
  EXECUTE 'SELECT net.http_post(url := $1, body := $2, params := $3, headers := $4, timeout_milliseconds := $5)'
    USING rtrim(btrim(wake_url), '/') || '/wake', '{}'::jsonb, '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || btrim(wake_secret)), 10000;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ai_worker_wake: %', SQLERRM;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION app_private.tg_ai_worker_wake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.ai_worker_wake();
  RETURN NULL;
END $$;

-- A writer job reaches the worker by insert in lane 'worker', or by moving there after two
-- Vercel timeouts (20261112500005); its other updates (stages, heartbeats) wake nothing.
CREATE OR REPLACE FUNCTION app_private.tg_ai_worker_wake_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM new_rows WHERE lane = 'worker') THEN PERFORM app_private.ai_worker_wake(); END IF;
  ELSIF EXISTS (SELECT 1 FROM new_rows n JOIN old_rows o ON o.id = n.id WHERE n.lane = 'worker' AND o.lane IS DISTINCT FROM 'worker') THEN
    PERFORM app_private.ai_worker_wake();
  END IF;
  RETURN NULL;
END $$;

DO $triggers$
BEGIN
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS ai_worker_wake ON public.file_enrichment_jobs;
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.file_enrichment_jobs FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake();
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS ai_worker_wake ON public.mos_design_jobs;
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.mos_design_jobs FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake();
  END IF;
  IF to_regclass('public.mos_writing_jobs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.mos_writing_jobs') AND attname = 'lane' AND NOT attisdropped) THEN
    DROP TRIGGER IF EXISTS ai_worker_wake ON public.mos_writing_jobs;
    DROP TRIGGER IF EXISTS ai_worker_wake_moved ON public.mos_writing_jobs;
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.mos_writing_jobs REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake_writer();
    CREATE TRIGGER ai_worker_wake_moved AFTER UPDATE ON public.mos_writing_jobs REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake_writer();
  END IF;
END $triggers$;

-- The worker's service role asks which of its lanes' features the plan offers.
CREATE OR REPLACE FUNCTION public.ai_worker_features_in_plan(p_features text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out jsonb := '{}'::jsonb; f text; ok boolean;
BEGIN
  FOREACH f IN ARRAY coalesce(p_features, '{}'::text[]) LOOP
    ok := true;
    IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NOT NULL THEN
      EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING f;
    END IF;
    out := out || jsonb_build_object(f, coalesce(ok, false));
  END LOOP;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION app_private.ai_worker_feature_open(text), app_private.ai_worker_due(), app_private.ai_worker_wake(),
  app_private.tg_ai_worker_wake(), app_private.tg_ai_worker_wake_writer(), public.ai_worker_features_in_plan(text[]) FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.ai_worker_features_in_plan(text[]) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.ai_worker_features_in_plan(text[]) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.ai_worker_features_in_plan(text[]) TO service_role;
  END IF;
END $grants$;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-ai-worker-rewake';
    PERFORM cron.schedule('app-ai-worker-rewake', '*/5 * * * *', $job$select app_private.ai_worker_wake();$job$);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;
