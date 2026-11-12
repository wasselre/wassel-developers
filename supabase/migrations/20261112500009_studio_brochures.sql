-- AI-24: the Studio's brochure designer, ported from the source system (worker/src/brochures,
-- api/_lib/studio/brochureActions.ts, config/studio-brochures.json, docs/brochures.md).
--   mos_brochure_settings          the company's switch (off) and the two models (the source system's own)
--   mos_brochure_sources           the library: other companies' brochure PDFs a person added from Files
--   mos_brochure_source_pages      their pages: the picture and the AI's reading
--   mos_brochure_learn_runs        one reading of a set of library brochures, with its budget
--   mos_brochure_types             what a reading found: writing types and page design types
--   mos_brochure_profiles (+ _versions)  how to write AND design one kind of brochure
--   mos_brochures                  brochures made for the company's projects
--   mos_brochure_jobs              the AI worker's brochures lane (ingest, read, profile, make)
-- Access (AGENTS.md "Access comes from workspace roles"):
-- * studio.brochure_make «إنشاء البروشورات», seeded to every Marketing role holding studio.make: the library,
--   readings, profiles and making brochures.
-- * studio.brochure_release «اعتماد البروشورات للإرسال», seeded to every Marketing role holding studio.approve.
--   Only a released brochure can be sent or put into project material: a made PDF is kept internal_only, and
--   the triggers below refuse any change of its rights, and any link of it to a record, except through
--   public.mos_brochure_release (service role, called by the endpoint after it checked the key).
-- The AI feature brochure_design (20261112500002) is shown on AI use now that it is built. Work is refused
-- at enqueue while the plan does not offer it (a trigger on the queue), and work queued before the plan
-- changed is closed by the AI worker's timer (app_private.ai_worker_extra_lanes, 20261112500008).
-- A failure keeps the worker's words in `error` (for support) and a reason kind in `error_kind`
-- (app_private.brochure_reason), which the page turns into a translated message with what to do next.
-- Tables of other migrations are looked up first (to_regclass); the chain replays on a blank database.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
DO $perm$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NULL THEN RETURN; END IF;
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('studio.brochure_make', 'marketing', false, false, 'Make brochures', 'إنشاء البروشورات', 41),
    ('studio.brochure_release', 'marketing', false, false, 'Release brochures for sending', 'اعتماد البروشورات للإرسال', 42)
  ON CONFLICT (key) DO NOTHING;
  IF to_regclass('public.app_workspace_role_permissions') IS NULL THEN RETURN; END IF;
  WITH follows(held, added) AS (VALUES ('studio.make', 'studio.brochure_make'), ('studio.approve', 'studio.brochure_release'))
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT r.id, f.added, 'all'
    FROM public.app_workspace_roles r
    JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
    JOIN public.app_workspace_role_permissions p ON p.role_id = r.id
    JOIN follows f ON f.held = p.permission_key
  ON CONFLICT DO NOTHING;
END $perm$;

-- The feature is built: AI use shows it.
DO $feature$
BEGIN
  IF to_regclass('public.app_ai_features') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.app_ai_features') AND attname = 'shown' AND NOT attisdropped) THEN
    EXECUTE $q$UPDATE public.app_ai_features SET shown = true WHERE key = 'brochure_design'$q$;
  END IF;
END $feature$;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.mos_brochure_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- The company's own switch. The worker also needs its capability (config/studio-brochures.json).
  is_enabled boolean NOT NULL DEFAULT false,
  reader_model text NOT NULL DEFAULT 'claude-sonnet-5-5' CHECK (char_length(reader_model) BETWEEN 1 AND 80),
  writer_model text NOT NULL DEFAULT 'claude-opus-5-5' CHECK (char_length(writer_model) BETWEEN 1 AND 80),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.mos_brochure_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mos_brochure_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL UNIQUE,
  company_label text CHECK (company_label IS NULL OR char_length(company_label) <= 120),
  project_name text CHECK (project_name IS NULL OR char_length(project_name) <= 160),
  status text NOT NULL DEFAULT 'ingesting' CHECK (status IN ('ingesting', 'ready', 'failed', 'archived')),
  error text,
  error_kind text,
  pages integer NOT NULL DEFAULT 0,
  orientation text CHECK (orientation IS NULL OR orientation IN ('portrait', 'landscape', 'square')),
  digest jsonb,
  digest_model text,
  digest_cost_usd numeric,
  digested_at timestamptz,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mos_brochure_source_pages (
  source_id uuid NOT NULL REFERENCES public.mos_brochure_sources(id) ON DELETE CASCADE,
  page_no integer NOT NULL,
  image_path text NOT NULL,
  width integer,
  height integer,
  layer_text text,
  read jsonb,
  role text,
  layer_check text,
  model text,
  cost_usd numeric,
  read_at timestamptz,
  PRIMARY KEY (source_id, page_no)
);

CREATE TABLE IF NOT EXISTS public.mos_brochure_learn_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text,
  source_ids uuid[] NOT NULL,
  budget_usd numeric NOT NULL DEFAULT 10 CHECK (budget_usd > 0 AND budget_usd <= 200),
  max_pages_per_brochure integer NOT NULL DEFAULT 30 CHECK (max_pages_per_brochure BETWEEN 3 AND 60),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'reading', 'types_ready', 'failed', 'cancelled')),
  stage text,
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  cost_usd numeric NOT NULL DEFAULT 0,
  error text,
  error_kind text,
  requested_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.mos_brochure_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.mos_brochure_learn_runs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('writing', 'page')),
  key text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  definition_ar text,
  definition_en text,
  spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  members jsonb NOT NULL DEFAULT '[]'::jsonb,
  member_count integer NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mos_brochure_types_run_idx ON public.mos_brochure_types (run_id, kind, sort);

CREATE SEQUENCE IF NOT EXISTS public.mos_brochure_profile_no_seq;
CREATE TABLE IF NOT EXISTS public.mos_brochure_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_no integer NOT NULL DEFAULT nextval('public.mos_brochure_profile_no_seq') UNIQUE,
  run_id uuid REFERENCES public.mos_brochure_learn_runs(id) ON DELETE SET NULL,
  writing_type_id uuid REFERENCES public.mos_brochure_types(id) ON DELETE SET NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  summary_ar text,
  summary_en text,
  status text NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'draft', 'approved', 'archived', 'failed')),
  error text,
  error_kind text,
  current_version integer,
  approved_version integer,
  sample_project_id uuid,
  created_by_user_id uuid,
  approved_by_user_id uuid,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mos_brochure_profile_versions (
  profile_id uuid NOT NULL REFERENCES public.mos_brochure_profiles(id) ON DELETE CASCADE,
  version integer NOT NULL,
  spec jsonb NOT NULL,
  source text NOT NULL DEFAULT 'ai' CHECK (source IN ('ai', 'human')),
  note text,
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, version)
);

CREATE SEQUENCE IF NOT EXISTS public.mos_brochure_no_seq;
CREATE TABLE IF NOT EXISTS public.mos_brochures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brochure_no integer NOT NULL DEFAULT nextval('public.mos_brochure_no_seq') UNIQUE,
  project_id uuid NOT NULL,
  profile_id uuid REFERENCES public.mos_brochure_profiles(id) ON DELETE SET NULL,
  profile_version integer,
  orientation text NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait', 'landscape')),
  language text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'ar_en')),
  is_sample boolean NOT NULL DEFAULT false,
  note text CHECK (note IS NULL OR char_length(note) <= 600),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed', 'cancelled')),
  stage text,
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  plan jsonb,
  pdf_file_id uuid,
  cost_usd numeric,
  error text,
  error_kind text,
  released_at timestamptz,
  released_by_user_id uuid,
  requested_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
-- One brochure at a time per project.
CREATE UNIQUE INDEX IF NOT EXISTS mos_brochures_one_live ON public.mos_brochures (project_id) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS mos_brochures_pdf_idx ON public.mos_brochures (pdf_file_id) WHERE pdf_file_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.mos_brochure_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('brochure_ingest', 'brochure_read', 'brochure_profile', 'brochure_make')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  error_kind text,
  stage text,
  waiting_for text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  worker_id text,
  heartbeat_at timestamptz,
  run_after timestamptz NOT NULL DEFAULT now(),
  cost_usd numeric,
  requested_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mos_brochure_jobs_due ON public.mos_brochure_jobs (run_after, created_at, id) WHERE status = 'queued';
-- The same work is never queued twice.
CREATE UNIQUE INDEX IF NOT EXISTS mos_brochure_jobs_one_live ON public.mos_brochure_jobs
  (kind, coalesce(input->>'brochure_id', input->>'profile_id', input->>'run_id', input->>'source_id', ''))
  WHERE status IN ('queued', 'running');

-- ---------------------------------------------------------------- access
DO $tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mos_brochure_settings', 'mos_brochure_sources', 'mos_brochure_source_pages', 'mos_brochure_learn_runs', 'mos_brochure_types',
    'mos_brochure_profiles', 'mos_brochure_profile_versions', 'mos_brochures', 'mos_brochure_jobs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN EXECUTE format('GRANT ALL ON public.%I TO service_role', t); END IF;
    -- The queue records each job's cost: nobody signed in reads it. Every other row follows the key.
    CONTINUE WHEN t = 'mos_brochure_jobs';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') AND to_regprocedure('app_private.has(text,text)') IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
      EXECUTE format('DROP POLICY IF EXISTS app_read ON public.%I', t);
      EXECUTE format($p$CREATE POLICY app_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'studio.brochure_make')) OR (SELECT app_private.has('marketing', 'studio.brochure_release')))$p$, t);
    END IF;
  END LOOP;
  REVOKE ALL ON SEQUENCE public.mos_brochure_profile_no_seq, public.mos_brochure_no_seq FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT USAGE, SELECT ON SEQUENCE public.mos_brochure_profile_no_seq, public.mos_brochure_no_seq TO service_role;
  END IF;
END $tables$;

DO $publication$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['mos_brochure_sources', 'mos_brochure_learn_runs', 'mos_brochure_profiles', 'mos_brochures'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $publication$;

-- Library page pictures: private, written only by the service role, shown through the endpoint's signed links.
DO $bucket$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('brochure-library', 'brochure-library', false, 10485760, ARRAY['image/jpeg'])
  ON CONFLICT (id) DO NOTHING;
END $bucket$;

-- ---------------------------------------------------------------- refused at enqueue outside the plan
CREATE OR REPLACE FUNCTION app_private.brochure_in_plan() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF to_regprocedure('app_private.ai_feature_in_plan(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.ai_feature_in_plan($1)' INTO ok USING 'brochure_design';
  RETURN coalesce(ok, false);
END $$;

CREATE OR REPLACE FUNCTION app_private.tg_brochure_job_in_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.brochure_in_plan() THEN
    RAISE EXCEPTION 'brochure_not_in_plan: brochure design is not in the plan' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mos_brochure_jobs_in_plan ON public.mos_brochure_jobs;
CREATE TRIGGER mos_brochure_jobs_in_plan BEFORE INSERT ON public.mos_brochure_jobs
  FOR EACH ROW EXECUTE FUNCTION app_private.tg_brochure_job_in_plan();

-- ---------------------------------------------------------------- the queue (the designer's pattern)
CREATE OR REPLACE FUNCTION public.mos_brochure_job_claim(p_worker_id text, p_kinds text[]) RETURNS SETOF public.mos_brochure_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE job_id uuid; closed text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mos_brochure_settings WHERE id AND is_enabled) THEN RETURN; END IF;
  IF to_regprocedure('app_private.ai_budget_closed(text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.ai_budget_closed($1)' INTO closed USING 'brochure_design';
  END IF;
  IF closed IS NOT NULL THEN
    UPDATE public.mos_brochure_jobs SET waiting_for = closed WHERE status = 'queued' AND kind = ANY (p_kinds) AND waiting_for IS DISTINCT FROM closed;
    RETURN;
  END IF;
  UPDATE public.mos_brochure_jobs SET waiting_for = NULL WHERE status = 'queued' AND waiting_for IS NOT NULL AND run_after <= now();
  SELECT id INTO job_id FROM public.mos_brochure_jobs
   WHERE status = 'queued' AND run_after <= now() AND kind = ANY (p_kinds)
   ORDER BY run_after, created_at, id
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF job_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.mos_brochure_jobs
     SET status = 'running', worker_id = p_worker_id, attempts = attempts + 1, stage = NULL, heartbeat_at = now(),
         started_at = coalesce(started_at, now()), updated_at = now(), waiting_for = NULL
   WHERE id = job_id RETURNING *;
END $$;

CREATE OR REPLACE FUNCTION public.mos_brochure_job_wait(p_job_id uuid, p_worker_id text, p_reason text, p_until timestamptz DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE j public.mos_brochure_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_brochure_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
  UPDATE public.mos_brochure_jobs
     SET status = 'queued', worker_id = NULL, heartbeat_at = NULL, stage = NULL, attempts = greatest(0, attempts - 1),
         waiting_for = coalesce(p_reason, 'budget_reached'), run_after = greatest(coalesce(p_until, now() + interval '10 minutes'), now() + interval '1 minute'),
         updated_at = now()
   WHERE id = j.id;
  RETURN 'waiting';
END $$;

CREATE OR REPLACE FUNCTION public.mos_brochure_job_stage(p_job_id uuid, p_worker_id text, p_stage text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.mos_brochure_jobs SET stage = left(p_stage, 80), heartbeat_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'running' AND worker_id = p_worker_id;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.mos_brochure_job_complete(p_job_id uuid, p_worker_id text, p_result jsonb, p_cost_usd numeric) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.mos_brochure_jobs
     SET status = 'done', result = p_result, cost_usd = p_cost_usd, stage = NULL, error = NULL, error_kind = NULL, finished_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'running' AND worker_id = p_worker_id;
  RETURN FOUND;
END $$;

-- The reason kind a person is shown (src/pages/Marketing/studio/brochures/reasons.ts turns it into words):
-- not_in_plan, stopped, no_brand, budget, no_pictures, too_little, bad_pdf, too_few_read, provider, other.
CREATE OR REPLACE FUNCTION app_private.brochure_reason(p_kind text, p_error text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_kind = 'feature_not_offered' THEN 'not_in_plan'
    WHEN p_kind = 'swept' THEN 'stopped'
    WHEN coalesce(p_error, '') ~* 'Brand page' THEN 'no_brand'
    WHEN coalesce(p_error, '') ~* '^budget' THEN 'budget'
    WHEN coalesce(p_error, '') ~* '^no_pictures' THEN 'no_pictures'
    WHEN coalesce(p_error, '') ~* 'pages could be filled' THEN 'too_little'
    WHEN coalesce(p_error, '') ~* 'not a PDF|no pages that could be drawn' THEN 'bad_pdf'
    WHEN coalesce(p_error, '') ~* 'brochures could be digested' THEN 'too_few_read'
    WHEN p_kind = 'transient' OR coalesce(p_error, '') ~* 'provider:|overloaded|credit balance|quota|api.?key|\m40[12]\M|\m5[0-9][0-9]\M' THEN 'provider'
    ELSE 'other' END
$$;

-- What a person sees when a job gave up for good (the source system's brochureJobFailed, now in SQL).
CREATE OR REPLACE FUNCTION app_private.brochure_job_gave_up(j public.mos_brochure_jobs, p_error text, p_kind text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE msg text := left(coalesce(nullif(btrim(p_error), ''), 'The work stopped before it finished.'), 1000);
  why text := app_private.brochure_reason(p_kind, p_error);
BEGIN
  IF j.kind = 'brochure_make' AND j.input ? 'brochure_id' THEN
    UPDATE public.mos_brochures SET status = 'failed', stage = NULL, error = msg, error_kind = why, updated_at = now()
     WHERE id = (j.input->>'brochure_id')::uuid AND status IN ('queued', 'running');
  ELSIF j.kind = 'brochure_profile' AND j.input ? 'profile_id' THEN
    UPDATE public.mos_brochure_profiles SET status = CASE WHEN current_version IS NOT NULL THEN 'draft' ELSE 'failed' END, error = msg, error_kind = why, updated_at = now()
     WHERE id = (j.input->>'profile_id')::uuid AND status = 'building';
  ELSIF j.kind = 'brochure_read' AND j.input ? 'run_id' THEN
    UPDATE public.mos_brochure_learn_runs SET status = 'failed', error = msg, error_kind = why, finished_at = now(), updated_at = now()
     WHERE id = (j.input->>'run_id')::uuid AND status IN ('queued', 'reading');
  ELSIF j.kind = 'brochure_ingest' AND j.input ? 'source_id' THEN
    UPDATE public.mos_brochure_sources SET status = 'failed', error = msg, error_kind = why, updated_at = now()
     WHERE id = (j.input->>'source_id')::uuid AND status = 'ingesting';
  END IF;
END $$;

-- A brochure retried after a passing error stays waiting, so it still counts as being made and can be cancelled.
-- While it is retried it shows no error: only a give-up writes one.
CREATE OR REPLACE FUNCTION public.mos_brochure_job_fail(p_job_id uuid, p_worker_id text, p_error text, p_error_kind text, p_retry boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_brochure_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_brochure_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
  IF p_retry AND j.attempts < j.max_attempts THEN
    UPDATE public.mos_brochure_jobs
       SET status = 'queued', run_after = now() + make_interval(secs => 30 * power(2, j.attempts - 1)), worker_id = NULL, heartbeat_at = NULL, stage = NULL,
           error = left(p_error, 2000), error_kind = p_error_kind, updated_at = now()
     WHERE id = j.id;
    IF j.kind = 'brochure_make' AND j.input ? 'brochure_id' THEN
      UPDATE public.mos_brochures SET status = 'queued', stage = 'retrying', error = NULL, error_kind = NULL, updated_at = now()
       WHERE id = (j.input->>'brochure_id')::uuid AND status IN ('queued', 'running');
    END IF;
    RETURN 'retry';
  END IF;
  UPDATE public.mos_brochure_jobs
     SET status = 'failed', stage = NULL, error = left(p_error, 2000), error_kind = p_error_kind, finished_at = now(), updated_at = now()
   WHERE id = j.id;
  PERFORM app_private.brochure_job_gave_up(j, p_error, p_error_kind);
  RETURN 'failed';
END $$;

CREATE OR REPLACE FUNCTION public.mos_brochure_jobs_watchdog(p_stale interval DEFAULT interval '10 minutes') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_brochure_jobs; n integer := 0; msg text := 'The work stopped before it finished. Start it again.';
BEGIN
  FOR j IN SELECT * FROM public.mos_brochure_jobs WHERE status = 'running' AND heartbeat_at < now() - p_stale FOR UPDATE SKIP LOCKED LOOP
    n := n + 1;
    IF j.attempts < j.max_attempts THEN
      UPDATE public.mos_brochure_jobs SET status = 'queued', run_after = now(), worker_id = NULL, heartbeat_at = NULL, stage = NULL, error_kind = 'swept', updated_at = now()
       WHERE id = j.id;
    ELSE
      UPDATE public.mos_brochure_jobs SET status = 'failed', stage = NULL, error = msg, error_kind = 'swept', finished_at = now(), updated_at = now()
       WHERE id = j.id;
      PERFORM app_private.brochure_job_gave_up(j, msg, 'swept');
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- ---------------------------------------------------------------- only a released brochure leaves
-- A made brochure's PDF is internal_only. Its rights, kind and origin change only inside
-- mos_brochure_release / mos_brochure_unrelease (app.brochure_rights = 'on'); nothing links it to a
-- record (project material) before it is released. Both guards run as their owner (SECURITY DEFINER,
-- fixed search_path): a signed-in person without the brochure permissions cannot read mos_brochures,
-- and a guard reading it as that person would see no brochure and let the change through.
CREATE OR REPLACE FUNCTION app_private.tg_files_brochure_rights_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.brochure_rights', true), '') = 'on' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.mos_brochures b WHERE b.pdf_file_id = OLD.id)
     AND (NEW.usage_rights IS DISTINCT FROM OLD.usage_rights OR NEW.document_type IS DISTINCT FROM OLD.document_type
          OR NEW.origin IS DISTINCT FROM OLD.origin OR NEW.confidentiality IS DISTINCT FROM OLD.confidentiality) THEN
    RAISE EXCEPTION 'brochure_rights: an AI brochure is sent only once released from its brochure page' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app_private.tg_file_links_brochure_released() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.mos_brochures b WHERE b.pdf_file_id = NEW.file_id AND b.released_at IS NULL) THEN
    RAISE EXCEPTION 'brochure_not_released: release the brochure before it becomes project material' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DO $guards$
BEGIN
  IF to_regclass('public.files') IS NOT NULL
     AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('public.files')
           AND attname IN ('usage_rights', 'document_type', 'origin', 'confidentiality') AND NOT attisdropped) = 4 THEN
    DROP TRIGGER IF EXISTS files_brochure_rights_guard ON public.files;
    CREATE TRIGGER files_brochure_rights_guard BEFORE UPDATE OF usage_rights, document_type, origin, confidentiality ON public.files
      FOR EACH ROW EXECUTE FUNCTION app_private.tg_files_brochure_rights_guard();
  END IF;
  IF to_regclass('public.file_links') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS file_links_brochure_released ON public.file_links;
    CREATE TRIGGER file_links_brochure_released BEFORE INSERT ON public.file_links
      FOR EACH ROW EXECUTE FUNCTION app_private.tg_file_links_brochure_released();
  END IF;
END $guards$;

-- The release. The endpoint calls it only after checking studio.brochure_release (service role only).
-- 'released', 'already', 'not_ready', 'blocked' (made without contact lines), 'archived', 'not_found'.
CREATE OR REPLACE FUNCTION public.mos_brochure_release(p_id uuid, p_actor uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.mos_brochures; archived timestamptz; n integer;
BEGIN
  SELECT * INTO b FROM public.mos_brochures WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL THEN RETURN 'not_found'; END IF;
  IF b.released_at IS NOT NULL THEN RETURN 'already'; END IF;
  IF b.status <> 'ready' OR b.pdf_file_id IS NULL THEN RETURN 'not_ready'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(b.issues, '[]'::jsonb)) i WHERE i->>'kind' = 'no_contact') THEN RETURN 'blocked'; END IF;
  IF to_regclass('public.files') IS NOT NULL THEN
    EXECUTE 'SELECT archived_at FROM public.files WHERE id = $1' INTO archived USING b.pdf_file_id;
    IF archived IS NOT NULL THEN RETURN 'archived'; END IF;
    PERFORM set_config('app.brochure_rights', 'on', true);
    EXECUTE $q$UPDATE public.files SET usage_rights = 'approved', confidentiality = 'public', title = replace(coalesce(title, ''), ' · نموذج ملف', ''), updated_at = now()
                WHERE id = $1 AND archived_at IS NULL$q$ USING b.pdf_file_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    PERFORM set_config('app.brochure_rights', '', true);
    IF n = 0 THEN RETURN 'archived'; END IF;
  END IF;
  UPDATE public.mos_brochures SET released_at = now(), released_by_user_id = p_actor, updated_at = now() WHERE id = b.id;
  RETURN 'released';
END $$;

-- Stop sending it: the PDF goes back to internal only. True when it was released.
CREATE OR REPLACE FUNCTION public.mos_brochure_unrelease(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.mos_brochures;
BEGIN
  SELECT * INTO b FROM public.mos_brochures WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL OR b.released_at IS NULL THEN RETURN false; END IF;
  IF to_regclass('public.files') IS NOT NULL AND b.pdf_file_id IS NOT NULL THEN
    PERFORM set_config('app.brochure_rights', 'on', true);
    EXECUTE $q$UPDATE public.files SET usage_rights = 'internal_only', confidentiality = 'internal', updated_at = now() WHERE id = $1$q$ USING b.pdf_file_id;
    PERFORM set_config('app.brochure_rights', '', true);
  END IF;
  UPDATE public.mos_brochures SET released_at = NULL, released_by_user_id = NULL, updated_at = now() WHERE id = b.id;
  RETURN true;
END $$;

-- ---------------------------------------------------------------- the AI worker's wake
CREATE OR REPLACE FUNCTION app_private.brochures_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.mos_brochure_settings WHERE id AND is_enabled)
     AND EXISTS (SELECT 1 FROM public.mos_brochure_jobs
                  WHERE (status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))
$$;

CREATE OR REPLACE FUNCTION app_private.brochures_due_since() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT min(CASE WHEN status = 'queued' THEN run_after ELSE heartbeat_at + interval '10 minutes' END)
    FROM public.mos_brochure_jobs
   WHERE EXISTS (SELECT 1 FROM public.mos_brochure_settings WHERE id AND is_enabled)
     AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND heartbeat_at < now() - interval '10 minutes'))
$$;

-- Queued work the plan no longer offers is closed through the job's own give-up, so its row says why.
CREATE OR REPLACE FUNCTION app_private.brochures_close_not_offered() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_brochure_jobs; n integer := 0;
  msg constant text := 'Brochure design is not in your plan. / تصميم البروشورات ليس ضمن باقتك.';
BEGIN
  FOR j IN UPDATE public.mos_brochure_jobs SET status = 'failed', error = msg, error_kind = 'feature_not_offered', finished_at = now(), updated_at = now()
            WHERE status = 'queued' RETURNING * LOOP
    n := n + 1;
    PERFORM app_private.brochure_job_gave_up(j, msg, 'feature_not_offered');
  END LOOP;
  RETURN n;
END $$;

DO $wake$
BEGIN
  IF to_regclass('app_private.ai_worker_extra_lanes') IS NOT NULL THEN
    INSERT INTO app_private.ai_worker_extra_lanes(key, feature, due_fn, since_fn, close_fn)
    VALUES ('brochures', 'brochure_design', 'app_private.brochures_due', 'app_private.brochures_due_since', 'app_private.brochures_close_not_offered')
    ON CONFLICT (key) DO UPDATE SET feature = EXCLUDED.feature, due_fn = EXCLUDED.due_fn, since_fn = EXCLUDED.since_fn, close_fn = EXCLUDED.close_fn;
  END IF;
  IF to_regprocedure('app_private.tg_ai_worker_wake()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS ai_worker_wake ON public.mos_brochure_jobs;
    CREATE TRIGGER ai_worker_wake AFTER INSERT ON public.mos_brochure_jobs REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION app_private.tg_ai_worker_wake();
  END IF;
END $wake$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public.mos_brochure_job_claim(text, text[]), public.mos_brochure_job_wait(uuid, text, text, timestamptz),
  public.mos_brochure_job_stage(uuid, text, text), public.mos_brochure_job_complete(uuid, text, jsonb, numeric),
  public.mos_brochure_job_fail(uuid, text, text, text, boolean), public.mos_brochure_jobs_watchdog(interval),
  public.mos_brochure_release(uuid, uuid), public.mos_brochure_unrelease(uuid),
  app_private.brochure_job_gave_up(public.mos_brochure_jobs, text, text), app_private.brochure_reason(text, text), app_private.brochure_in_plan(), app_private.tg_brochure_job_in_plan(),
  app_private.tg_files_brochure_rights_guard(), app_private.tg_file_links_brochure_released(),
  app_private.brochures_due(), app_private.brochures_due_since(), app_private.brochures_close_not_offered() FROM PUBLIC;
DO $fgrants$
DECLARE r text;
  fns constant text := 'public.mos_brochure_job_claim(text, text[]), public.mos_brochure_job_wait(uuid, text, text, timestamptz), public.mos_brochure_job_stage(uuid, text, text), public.mos_brochure_job_complete(uuid, text, jsonb, numeric), public.mos_brochure_job_fail(uuid, text, text, text, boolean), public.mos_brochure_jobs_watchdog(interval), public.mos_brochure_release(uuid, uuid), public.mos_brochure_unrelease(uuid)';
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fns, r); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fns); END IF;
END $fgrants$;

NOTIFY pgrst, 'reload schema';
COMMIT;
