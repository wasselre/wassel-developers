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
--   lost wake-up is retried; first it closes queued work the plan no longer offers (r1).
-- * public.ai_worker_features_in_plan(text[]) lets the worker's service role ask the plan
--   (app_private.ai_feature_in_plan, 20261112500002) which of its lanes' features are offered.
-- Every table and function of another migration is looked up first (to_regclass, to_regprocedure)
-- and reached through dynamic SQL, so the chain replays on a blank database. Additive.
-- r1 (review BW-1, BW-3, R6-RV-1, optional items):
-- * ai_worker_wake posts at most once per transaction (app.ai_worker_woken = txid), and the file
--   and designer triggers skip a statement that inserted no row (an enqueue refused or deduplicated).
-- * A plan or budget check that errors counts as not due for that lane, with a warning, instead of
--   failing every lane's due check.
-- * The designer counts only the kinds the worker's lane claims.
-- * app_private.ai_worker_close_not_offered(), on the same 5-minute timer: a queued file AI or
--   designer job whose feature the plan no longer offers is closed as feature_not_offered, with the
--   person-facing states the designer's own failure sets, so nothing waits forever.
-- * The last wake's pg_net request id is kept; public.ai_worker_wake_status() (service role) gives
--   the fleet report its response status and how long work has been due.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Is this feature's budget open and the feature in the plan? Both functions may be missing.
-- A check that errors counts as closed for this lane only, with a warning: a broken plan read
-- never makes the timer wake a machine every 5 minutes for work it cannot take.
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
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ai_worker_feature_open(%): % (counted as not due)', p_feature, SQLERRM;
  RETURN false;
END $$;

-- Whether the plan offers the feature; NULL when it cannot be told (no plan function, or an error).
CREATE OR REPLACE FUNCTION app_private.ai_worker_plan_offers(p_feature text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING p_feature;
  RETURN ok;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ai_worker_plan_offers(%): %', p_feature, SQLERRM;
  RETURN NULL;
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
                   WHERE kind = ANY (ARRAY['design_read', 'design_build', 'design_samples', 'design_make'])
                     AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes')))$q$ INTO due;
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

-- The oldest moment a lane's due work has been waiting since; NULL when nothing is due. Same lanes,
-- switches and plan/budget checks as ai_worker_due (a job gone quiet counts from its last sign of life).
CREATE OR REPLACE FUNCTION app_private.ai_worker_due_since() RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE since timestamptz; t timestamptz;
BEGIN
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL AND to_regclass('public.file_enrichment_settings') IS NOT NULL
     AND app_private.ai_worker_feature_open('file_tagging') THEN
    EXECUTE $q$SELECT min(CASE WHEN j.status = 'queued' THEN coalesce((to_jsonb(j)->>'not_before')::timestamptz, j.created_at) ELSE j.started_at + interval '30 minutes' END)
      FROM public.file_enrichment_jobs j
     WHERE EXISTS (SELECT 1 FROM public.file_enrichment_settings WHERE id AND is_enabled)
       AND ((j.status = 'queued' AND (to_jsonb(j)->>'not_before' IS NULL OR (to_jsonb(j)->>'not_before')::timestamptz <= now()))
         OR (j.status = 'running' AND j.started_at < now() - interval '30 minutes'))$q$ INTO t;
    since := least(since, t);
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL AND to_regclass('public.mos_design_settings') IS NOT NULL
     AND app_private.ai_worker_feature_open('image_design') THEN
    EXECUTE $q$SELECT min(CASE WHEN status = 'queued' THEN run_after ELSE heartbeat_at + interval '10 minutes' END) FROM public.mos_design_jobs
     WHERE EXISTS (SELECT 1 FROM public.mos_design_settings WHERE id AND is_enabled)
       AND kind = ANY (ARRAY['design_read', 'design_build', 'design_samples', 'design_make'])
       AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))$q$ INTO t;
    since := least(since, t);
  END IF;
  IF to_regclass('public.mos_writing_jobs') IS NOT NULL AND to_regclass('public.mos_writing_settings') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.mos_writing_jobs') AND attname = 'lane' AND NOT attisdropped)
     AND app_private.ai_worker_feature_open('studio_writer') THEN
    EXECUTE $q$SELECT min(CASE WHEN status = 'queued' THEN run_after ELSE heartbeat_at + interval '10 minutes' END) FROM public.mos_writing_jobs
     WHERE EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled)
       AND lane = 'worker' AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))$q$ INTO t;
    since := least(since, t);
  END IF;
  RETURN since;
END $$;

-- The last wake this database sent: pg_net's request id, for the fleet report.
CREATE TABLE IF NOT EXISTS app_private.ai_worker_wake_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_request_id bigint,
  last_posted_at timestamptz
);
REVOKE ALL ON TABLE app_private.ai_worker_wake_state FROM PUBLIC;

-- Posts one wake, at most once per transaction (a statement enqueueing 25 files, or 25 enqueues in
-- one transaction, wake once). True when a post was queued. Never raises: a job's insert must not
-- fail for it.
CREATE OR REPLACE FUNCTION app_private.ai_worker_wake() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE wake_url text; wake_secret text; request_id bigint; tx text := txid_current()::text;
BEGIN
  IF current_setting('app.ai_worker_woken', true) = tx THEN RETURN false; END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO wake_url USING 'ai_worker_url';
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO wake_secret USING 'ai_worker_secret';
  IF coalesce(btrim(wake_url), '') = '' OR coalesce(btrim(wake_secret), '') = '' THEN RETURN false; END IF;
  IF NOT app_private.ai_worker_due() THEN RETURN false; END IF;
  EXECUTE 'SELECT net.http_post(url := $1, body := $2, params := $3, headers := $4, timeout_milliseconds := $5)'
    INTO request_id
    USING rtrim(btrim(wake_url), '/') || '/wake', '{}'::jsonb, '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || btrim(wake_secret)), 10000;
  PERFORM set_config('app.ai_worker_woken', tx, true);
  INSERT INTO app_private.ai_worker_wake_state(id, last_request_id, last_posted_at) VALUES (true, request_id, now())
  ON CONFLICT (id) DO UPDATE SET last_request_id = EXCLUDED.last_request_id, last_posted_at = EXCLUDED.last_posted_at;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ai_worker_wake: %', SQLERRM;
  RETURN false;
END $$;

-- File AI and the designer: a statement that inserted no row (an enqueue refused or deduplicated)
-- wakes nothing.
CREATE OR REPLACE FUNCTION app_private.tg_ai_worker_wake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM new_rows) THEN PERFORM app_private.ai_worker_wake(); END IF;
  RETURN NULL;
END $$;

-- Queued work whose feature the plan no longer offers is closed, never left waiting: the file
-- job as feature_not_offered (as worker/src/fileAi/refusal.ts would), the designer's job through
-- its own give-up so its run, profile or design shows the reason. Only when the plan says no; an
-- unknown answer closes nothing. Returns how many jobs it closed.
CREATE OR REPLACE FUNCTION app_private.ai_worker_close_not_offered() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer := 0; k integer; jid uuid;
  file_msg constant text := 'File reading is not in your plan. Ask Wassel. / قراءة الملفات ليست ضمن باقتك. تواصل مع وصل.';
  design_msg constant text := 'Image design is not in your plan. Ask Wassel. / تصميم الصور ليس ضمن باقتك. تواصل مع وصل.';
BEGIN
  IF to_regclass('public.file_enrichment_jobs') IS NOT NULL AND app_private.ai_worker_plan_offers('file_tagging') IS FALSE THEN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.file_enrichment_jobs') AND attname = 'error_kind' AND NOT attisdropped) THEN
      EXECUTE $q$UPDATE public.file_enrichment_jobs SET status = 'failed', finished_at = now(), error = $1, error_kind = 'feature_not_offered'
                  WHERE status = 'queued'$q$ USING file_msg;
    ELSE
      EXECUTE $q$UPDATE public.file_enrichment_jobs SET status = 'failed', finished_at = now(), error = $1 WHERE status = 'queued'$q$ USING file_msg;
    END IF;
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL AND app_private.ai_worker_plan_offers('image_design') IS FALSE THEN
    FOR jid IN EXECUTE $q$UPDATE public.mos_design_jobs SET status = 'failed', stage = NULL, error = $1, error_kind = 'feature_not_offered',
                           finished_at = now(), updated_at = now() WHERE status = 'queued' RETURNING id$q$ USING design_msg LOOP
      n := n + 1;
      IF to_regprocedure('app_private.design_job_gave_up(public.mos_design_jobs,text)') IS NOT NULL THEN
        EXECUTE 'SELECT app_private.design_job_gave_up(j, $1) FROM public.mos_design_jobs j WHERE j.id = $2' USING design_msg, jid;
      END IF;
    END LOOP;
  END IF;
  RETURN n;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'ai_worker_close_not_offered: %', SQLERRM;
  RETURN 0;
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
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.file_enrichment_jobs REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake();
  END IF;
  IF to_regclass('public.mos_design_jobs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS ai_worker_wake ON public.mos_design_jobs;
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.mos_design_jobs REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake();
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

-- For the fleet report (infra/ai-worker/README.md): is the wake configured, is work due and since
-- when, and what did pg_net get back for the last wake. No secret and no address in the answer.
CREATE OR REPLACE FUNCTION public.ai_worker_wake_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st app_private.ai_worker_wake_state; since timestamptz; configured boolean := false; resp jsonb;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) = 2 FROM vault.decrypted_secrets WHERE name IN ('ai_worker_url', 'ai_worker_secret') AND coalesce(btrim(decrypted_secret), '') <> ''$q$ INTO configured;
  END IF;
  SELECT * INTO st FROM app_private.ai_worker_wake_state WHERE id;
  since := app_private.ai_worker_due_since();
  IF st.last_request_id IS NOT NULL AND to_regclass('net._http_response') IS NOT NULL THEN
    EXECUTE $q$SELECT jsonb_build_object('status_code', r.status_code, 'timed_out', r.timed_out, 'error', left(r.error_msg, 300), 'answered_at', r.created)
                 FROM net._http_response r WHERE r.id = $1$q$ INTO resp USING st.last_request_id;
  END IF;
  RETURN jsonb_build_object(
    'configured', configured,
    'due', since IS NOT NULL,
    'due_since', since,
    'due_seconds', CASE WHEN since IS NULL THEN NULL ELSE greatest(0, extract(epoch FROM now() - since))::bigint END,
    'last_posted_at', st.last_posted_at,
    'last_request_id', st.last_request_id,
    'last_response', resp);
END $$;

REVOKE ALL ON FUNCTION app_private.ai_worker_feature_open(text), app_private.ai_worker_due(), app_private.ai_worker_wake(),
  app_private.tg_ai_worker_wake(), app_private.tg_ai_worker_wake_writer(), public.ai_worker_features_in_plan(text[]),
  app_private.ai_worker_plan_offers(text), app_private.ai_worker_due_since(), app_private.ai_worker_close_not_offered(),
  public.ai_worker_wake_status() FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.ai_worker_features_in_plan(text[]), public.ai_worker_wake_status() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.ai_worker_features_in_plan(text[]), public.ai_worker_wake_status() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.ai_worker_features_in_plan(text[]), public.ai_worker_wake_status() TO service_role;
  END IF;
END $grants$;

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-ai-worker-rewake';
    PERFORM cron.schedule('app-ai-worker-rewake', '*/5 * * * *', $job$select app_private.ai_worker_close_not_offered(); select app_private.ai_worker_wake();$job$);
  END IF;
END $cron$;

NOTIFY pgrst, 'reload schema';
COMMIT;
