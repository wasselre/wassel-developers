-- The designer and its design profiles, in the Studio next to the writer.
--
-- A design profile is one way of designing, learned from one company's own past
-- designs of one type. The AI finds the design types itself, drafts a profile as a
-- set of settings a person edits on screen (where the words sit, how the headline,
-- price and details are drawn, the shading, which pictures suit it, and what the
-- designer may fix), draws samples with the real renderer and checks, and a person
-- approves it. A design then takes approved words from the writer, an approved
-- profile and the project's own pictures, and is drawn, checked and fixed (more sky
-- when words would cover the building), never redrawn from scratch.
--
-- A company learns from mos_design_learn_examples: images of its own designs that a
-- person uploaded or took from approved content. Nothing reads competitor tables.
--
--   design_read     every example: describe it, find the types. Stops for a person.
--   design_build    one picked type becomes a draft profile, then its samples
--   design_samples  a version draws three samples (and one vertical) for a project
--   design_make     a design's brief becomes drawn sizes, checked and fixed
--
-- Long work never holds an HTTP request: /api/marketing-studio inserts a job, the
-- designer's own worker claims it (FOR UPDATE SKIP LOCKED) and the browser follows
-- the rows through Realtime. What a job gives up on is written to its run, profile,
-- version or design here, in the same transaction. designer.view reads; only the
-- service role writes. Drawn pictures live in the private bucket studio-designer
-- and are shown through short signed links the endpoint makes.
--
-- AI use is the company's (docs/ai-billing.md): every call takes a hold under the
-- feature image_design, the queue takes nothing while that budget is closed, and a
-- job the budget refuses mid-way waits with its attempt given back. No table a
-- person reads holds a cost: people see AI use only on Settings > AI use. The job
-- queue, which records each job's cost, is the service role's alone.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
-- Seeding keeps this release from changing anyone's access: a role that opens,
-- makes or approves in the Studio does the same in the designer. The owner
-- changes it per role afterwards.
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('designer.view', 'marketing', false, false, 'Open the designer: design profiles and designs', 'فتح المصمم: ملفات التصميم والتصاميم', 38),
  ('designer.make', 'marketing', false, false, 'Design with the AI: learn from designs, draft profiles and draw designs', 'التصميم بالذكاء الاصطناعي: التعلم من التصاميم وإنشاء الملفات ورسم التصاميم', 39),
  ('designer.approve', 'marketing', false, false, 'Approve design profiles and finished designs', 'اعتماد ملفات التصميم والتصاميم المنتهية', 40)
ON CONFLICT (key) DO NOTHING;

WITH follows(held, added) AS (VALUES
  ('studio.view', 'designer.view'),
  ('studio.make', 'designer.make'),
  ('studio.approve', 'designer.approve'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT r.id, f.added, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN public.app_workspace_role_permissions p ON p.role_id = r.id
  JOIN follows f ON f.held = p.permission_key
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.mos_design_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- The company's own switch. The worker also needs its capability (config/studio-designer.json).
  is_enabled boolean NOT NULL DEFAULT false,
  -- Reads designs and pictures; drafts profiles.
  reader_model text NOT NULL DEFAULT 'claude-sonnet-5-5' CHECK (char_length(reader_model) BETWEEN 1 AND 80),
  builder_model text NOT NULL DEFAULT 'claude-opus-5-5' CHECK (char_length(builder_model) BETWEEN 1 AND 80),
  -- Paid picture edits (more sky painted around the real picture). Off until someone turns it on.
  picture_edits_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.mos_design_settings(id) VALUES (true);

-- What a profile learns from: images of the company's own designs.
CREATE TABLE public.mos_design_learn_examples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('upload', 'content')),
  platform text CHECK (platform IS NULL OR char_length(platform) <= 40),
  published_on date,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mos_design_learn_examples_one_per_file ON public.mos_design_learn_examples (file_id) WHERE archived_at IS NULL;
CREATE INDEX mos_design_learn_examples_recent ON public.mos_design_learn_examples (created_at DESC, id) WHERE archived_at IS NULL;

-- One reading at a time.
CREATE TABLE public.mos_design_learn_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'reading', 'types_ready', 'failed', 'cancelled')),
  stage text,
  -- Counts the page shows while it reads: examples, described, types.
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  requested_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX mos_design_learn_runs_one_active ON public.mos_design_learn_runs ((true)) WHERE status IN ('queued', 'reading');
CREATE INDEX mos_design_learn_runs_recent ON public.mos_design_learn_runs (created_at DESC);

-- What the AI said about one example, kept so a later run reads only what is new.
CREATE TABLE public.mos_design_learn_example_reads (
  example_id uuid PRIMARY KEY REFERENCES public.mos_design_learn_examples(id) ON DELETE CASCADE,
  file_sig text NOT NULL,
  read jsonb NOT NULL,
  model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The design types one run found: the AI's own grouping. A person may rename, merge or pick.
CREATE TABLE public.mos_design_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.mos_design_learn_runs(id) ON DELETE CASCADE,
  key text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  definition_ar text NOT NULL DEFAULT '',
  definition_en text NOT NULL DEFAULT '',
  how_to_tell text NOT NULL DEFAULT '',
  typical_layout text NOT NULL DEFAULT '',
  -- drawable: drawn from a project's pictures and facts; needs_offer: needs an offer the facts do not hold.
  use_tag text NOT NULL DEFAULT 'other' CHECK (use_tag IN ('drawable', 'needs_offer', 'company_news', 'other')),
  example_ids uuid[] NOT NULL DEFAULT '{}',
  examples integer NOT NULL DEFAULT 0,
  first_example date,
  last_example date,
  selected boolean NOT NULL DEFAULT false,
  merged_into uuid REFERENCES public.mos_design_types(id) ON DELETE SET NULL,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, key)
);
CREATE INDEX mos_design_types_run ON public.mos_design_types (run_id, sort);

CREATE SEQUENCE public.mos_design_profile_no_seq AS integer;

CREATE TABLE public.mos_design_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- A stable number: it never changes and is never reused.
  profile_no integer NOT NULL DEFAULT nextval('public.mos_design_profile_no_seq') UNIQUE,
  type_id uuid REFERENCES public.mos_design_types(id) ON DELETE SET NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  status text NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'draft', 'approved', 'archived', 'failed')),
  error text,
  current_version integer NOT NULL DEFAULT 0,
  approved_version integer,
  sample_project_id uuid,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER SEQUENCE public.mos_design_profile_no_seq OWNED BY public.mos_design_profiles.profile_no;
CREATE INDEX mos_design_profiles_status ON public.mos_design_profiles (status, updated_at DESC);
-- One live profile per found type.
CREATE UNIQUE INDEX mos_design_profiles_one_per_type ON public.mos_design_profiles (type_id) WHERE type_id IS NOT NULL AND status IN ('building', 'draft', 'approved');

CREATE TABLE public.mos_design_profile_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.mos_design_profiles(id) ON DELETE CASCADE,
  version integer NOT NULL,
  -- The settings a person edits (src/lib/studioDesigner/core/designProfile.ts), and the written directions.
  settings jsonb NOT NULL,
  directions jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary_ar text NOT NULL DEFAULT '',
  summary_en text NOT NULL DEFAULT '',
  source text NOT NULL CHECK (source IN ('ai', 'human')),
  -- What the AI read to draft it: example count, model.
  built_from jsonb NOT NULL DEFAULT '{}'::jsonb,
  samples jsonb NOT NULL DEFAULT '[]'::jsonb,
  samples_status text NOT NULL DEFAULT 'none' CHECK (samples_status IN ('none', 'queued', 'running', 'done', 'failed')),
  samples_error text,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, version)
);

-- What the AI saw in one project picture (subject, light, open sky), kept per file.
CREATE TABLE public.mos_design_picture_reads (
  file_id uuid PRIMARY KEY REFERENCES public.files(id) ON DELETE CASCADE,
  project_id uuid,
  read jsonb NOT NULL,
  model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mos_design_picture_reads_project ON public.mos_design_picture_reads (project_id);

-- A design: approved words + an approved profile → drawn sizes → approved.
CREATE TABLE public.mos_designs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The writer's approved words this design draws.
  card_id uuid REFERENCES public.mos_writing_cards(id) ON DELETE SET NULL,
  project_id uuid NOT NULL,
  profile_id uuid NOT NULL REFERENCES public.mos_design_profiles(id) ON DELETE RESTRICT,
  profile_version integer NOT NULL,
  purpose text NOT NULL DEFAULT 'paid' CHECK (purpose IN ('paid', 'organic')),
  formats text[] NOT NULL DEFAULT '{4x5,9x16}' CHECK (cardinality(formats) BETWEEN 1 AND 3 AND formats <@ ARRAY['4x5', '9x16', '16x19']),
  step text NOT NULL DEFAULT 'brief' CHECK (step IN ('brief', 'drawing', 'review', 'approved')),
  -- The words drawn, copied from the card when drawing starts.
  words jsonb,
  -- One entry per size: the drawn file in studio-designer, the picture used, the checks and what was fixed.
  renders jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Why a person is needed: the last failure, in words.
  attention text,
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mos_designs_recent ON public.mos_designs (updated_at DESC) WHERE archived_at IS NULL;

CREATE TABLE public.mos_design_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('design_read', 'design_build', 'design_samples', 'design_make')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  design_id uuid REFERENCES public.mos_designs(id) ON DELETE CASCADE,
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  error_kind text,
  stage text,
  -- Why a queued job is not taken: the AI budget's reason (docs/ai-billing.md); NULL when it may run.
  waiting_for text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  worker_id text,
  heartbeat_at timestamptz,
  run_after timestamptz NOT NULL DEFAULT now(),
  -- Wassel's cost of the job, NULL while unknown; the service role's alone.
  cost_usd numeric,
  requested_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mos_design_jobs_due ON public.mos_design_jobs (run_after, created_at, id) WHERE status = 'queued';
CREATE INDEX mos_design_jobs_running ON public.mos_design_jobs (heartbeat_at) WHERE status = 'running';
-- The same work is never queued twice.
CREATE UNIQUE INDEX mos_design_jobs_one_live ON public.mos_design_jobs
  (kind, coalesce(design_id::text, input->>'run_id', input->>'profile_id', ''), coalesce(input->>'version', ''))
  WHERE status IN ('queued', 'running');

-- ---------------------------------------------------------------- access
DO $tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mos_design_settings', 'mos_design_learn_examples', 'mos_design_learn_runs', 'mos_design_learn_example_reads', 'mos_design_types',
    'mos_design_profiles', 'mos_design_profile_versions', 'mos_design_picture_reads', 'mos_designs', 'mos_design_jobs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    -- The queue records each job's cost: nobody signed in reads it.
    CONTINUE WHEN t = 'mos_design_jobs';
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format($p$CREATE POLICY app_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'designer.view')))$p$, t);
  END LOOP;
END $tables$;
REVOKE ALL ON SEQUENCE public.mos_design_profile_no_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.mos_design_profile_no_seq TO service_role;

-- The browser follows the designer through these rows.
DO $publication$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['mos_design_learn_runs', 'mos_design_profiles', 'mos_design_profile_versions', 'mos_designs'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $publication$;

-- Drawn pictures: private, read only through the endpoint's signed links, written only by the service role.
DO $bucket$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('studio-designer', 'studio-designer', false, 26214400, ARRAY['image/jpeg', 'image/png'])
  ON CONFLICT (id) DO NOTHING;
END $bucket$;

-- ---------------------------------------------------------------- the queue
-- Nothing is claimed while the company's switch is off, nor while its AI budget for image
-- design is closed: queued work is marked as waiting and resumes by itself.
CREATE FUNCTION public.mos_design_job_claim(p_worker_id text, p_kinds text[]) RETURNS SETOF public.mos_design_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE job_id uuid; closed text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mos_design_settings WHERE id AND is_enabled) THEN RETURN; END IF;
  closed := app_private.ai_budget_closed('image_design');
  IF closed IS NOT NULL THEN
    UPDATE public.mos_design_jobs SET waiting_for = closed WHERE status = 'queued' AND kind = ANY (p_kinds) AND waiting_for IS DISTINCT FROM closed;
    RETURN;
  END IF;
  UPDATE public.mos_design_jobs SET waiting_for = NULL WHERE status = 'queued' AND waiting_for IS NOT NULL AND run_after <= now();
  SELECT id INTO job_id FROM public.mos_design_jobs
   WHERE status = 'queued' AND run_after <= now() AND kind = ANY (p_kinds)
   ORDER BY run_after, created_at, id
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF job_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.mos_design_jobs
     SET status = 'running', worker_id = p_worker_id, attempts = attempts + 1, stage = NULL, heartbeat_at = now(),
         started_at = coalesce(started_at, now()), updated_at = now(), waiting_for = NULL
   WHERE id = job_id RETURNING *;
END $$;

-- A job the AI budget refused mid-way goes back to the queue with its attempt given back.
CREATE FUNCTION public.mos_design_job_wait(p_job_id uuid, p_worker_id text, p_reason text, p_until timestamptz DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE j public.mos_design_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_design_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
  UPDATE public.mos_design_jobs
     SET status = 'queued', worker_id = NULL, heartbeat_at = NULL, stage = NULL, attempts = greatest(0, attempts - 1),
         waiting_for = coalesce(p_reason, 'budget_reached'), run_after = greatest(coalesce(p_until, now() + interval '10 minutes'), now() + interval '1 minute'),
         updated_at = now()
   WHERE id = j.id;
  RETURN 'waiting';
END $$;

-- The heartbeat. False tells the job to stop: it was cancelled or swept.
CREATE FUNCTION public.mos_design_job_stage(p_job_id uuid, p_worker_id text, p_stage text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.mos_design_jobs SET stage = left(p_stage, 80), heartbeat_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'running' AND worker_id = p_worker_id;
  RETURN FOUND;
END $$;

-- Only a job still running under this worker can finish: cancel and watchdog win races.
CREATE FUNCTION public.mos_design_job_complete(p_job_id uuid, p_worker_id text, p_result jsonb, p_cost_usd numeric) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.mos_design_jobs
     SET status = 'done', result = p_result, cost_usd = p_cost_usd, stage = NULL, error = NULL, error_kind = NULL, finished_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'running' AND worker_id = p_worker_id;
  RETURN FOUND;
END $$;

-- What a person sees when a job gave up for good.
CREATE FUNCTION app_private.design_job_gave_up(j public.mos_design_jobs, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE msg text := left(coalesce(nullif(btrim(p_error), ''), 'The work stopped before it finished.'), 2000);
BEGIN
  IF j.kind = 'design_read' AND j.input ? 'run_id' THEN
    UPDATE public.mos_design_learn_runs SET status = 'failed', error = msg, finished_at = now(), updated_at = now()
     WHERE id = (j.input->>'run_id')::uuid AND status IN ('queued', 'reading');
  ELSIF j.kind = 'design_build' AND j.input ? 'profile_id' THEN
    UPDATE public.mos_design_profiles SET status = 'failed', error = msg, updated_at = now()
     WHERE id = (j.input->>'profile_id')::uuid AND status = 'building';
  ELSIF j.kind = 'design_samples' AND j.input ? 'profile_id' THEN
    UPDATE public.mos_design_profile_versions SET samples_status = 'failed', samples_error = msg
     WHERE profile_id = (j.input->>'profile_id')::uuid AND version = (j.input->>'version')::integer AND samples_status IN ('queued', 'running');
  ELSIF j.kind = 'design_make' AND j.design_id IS NOT NULL THEN
    UPDATE public.mos_designs SET step = 'brief', attention = left(msg, 500), updated_at = now()
     WHERE id = j.design_id AND step = 'drawing';
  END IF;
END $$;

-- 'retry': queued again with a growing wait. 'failed': the job gave up. 'ignored': it no longer owns the row.
CREATE FUNCTION public.mos_design_job_fail(p_job_id uuid, p_worker_id text, p_error text, p_error_kind text, p_retry boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_design_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_design_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
  IF p_retry AND j.attempts < j.max_attempts THEN
    UPDATE public.mos_design_jobs
       SET status = 'queued', run_after = now() + make_interval(secs => 30 * power(2, j.attempts - 1)), worker_id = NULL, heartbeat_at = NULL, stage = NULL,
           error = left(p_error, 2000), error_kind = p_error_kind, updated_at = now()
     WHERE id = j.id;
    RETURN 'retry';
  END IF;
  UPDATE public.mos_design_jobs
     SET status = 'failed', stage = NULL, error = left(p_error, 2000), error_kind = p_error_kind, finished_at = now(), updated_at = now()
   WHERE id = j.id;
  PERFORM app_private.design_job_gave_up(j, p_error);
  RETURN 'failed';
END $$;

-- A running job whose heartbeat stopped goes back in the queue, or gives up.
CREATE FUNCTION public.mos_design_jobs_watchdog(p_stale interval DEFAULT interval '10 minutes') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_design_jobs; n integer := 0; msg text := 'The work stopped before it finished. Start it again.';
BEGIN
  FOR j IN SELECT * FROM public.mos_design_jobs WHERE status = 'running' AND heartbeat_at < now() - p_stale FOR UPDATE SKIP LOCKED LOOP
    n := n + 1;
    IF j.attempts < j.max_attempts THEN
      UPDATE public.mos_design_jobs SET status = 'queued', run_after = now(), worker_id = NULL, heartbeat_at = NULL, stage = NULL, error_kind = 'swept', updated_at = now()
       WHERE id = j.id;
    ELSE
      UPDATE public.mos_design_jobs SET status = 'failed', stage = NULL, error = msg, error_kind = 'swept', finished_at = now(), updated_at = now()
       WHERE id = j.id;
      PERFORM app_private.design_job_gave_up(j, msg);
    END IF;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.mos_design_job_claim(text, text[]), public.mos_design_job_wait(uuid, text, text, timestamptz), public.mos_design_job_stage(uuid, text, text),
  public.mos_design_job_complete(uuid, text, jsonb, numeric), public.mos_design_job_fail(uuid, text, text, text, boolean),
  public.mos_design_jobs_watchdog(interval), app_private.design_job_gave_up(public.mos_design_jobs, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mos_design_job_claim(text, text[]), public.mos_design_job_wait(uuid, text, text, timestamptz), public.mos_design_job_stage(uuid, text, text),
  public.mos_design_job_complete(uuid, text, jsonb, numeric), public.mos_design_job_fail(uuid, text, text, text, boolean),
  public.mos_design_jobs_watchdog(interval) TO service_role;

-- ---------------------------------------------------------------- the price of a picture edit
-- More sky is painted by fal's Bria Expand; every call takes a hold and is metered into
-- ai_usage as one image under image_design. Without this row its cost would be unknown,
-- and an unknown cost is never billed.
INSERT INTO public.ai_price_book(provider, model, unit_price, unit_kind, source)
VALUES ('fal', 'fal-ai/bria/expand', 0.04, 'image',
  'fal pricing API https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/bria/expand, read 2026-11-03: unit_price 0.04 USD per generation.')
ON CONFLICT (provider, model, effective_from) DO NOTHING;

-- ---------------------------------------------------------------- the setup checklist
-- Brand (name, logo, colours), examples to learn from, approved words, one approved
-- profile. The company profile is read when this deployment has one.
CREATE FUNCTION public.app_designer_setup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_marketing_brand; s public.mos_design_settings; company jsonb := '{}'::jsonb; examples integer; words integer; approved integer;
BEGIN
  IF NOT app_private.has('marketing', 'designer.view') THEN RAISE EXCEPTION 'Permission required: designer' USING ERRCODE = '42501'; END IF;
  SELECT * INTO b FROM public.app_marketing_brand WHERE id;
  SELECT * INTO s FROM public.mos_design_settings WHERE id;
  IF to_regprocedure('public.app_company_profile_public()') IS NOT NULL THEN
    EXECUTE 'SELECT public.app_company_profile_public()' INTO company;
  END IF;
  SELECT count(*) INTO examples FROM public.mos_design_learn_examples WHERE archived_at IS NULL;
  SELECT count(*) INTO words FROM public.mos_writing_cards WHERE step = 'approved' AND archived_at IS NULL;
  SELECT count(*) INTO approved FROM public.mos_design_profiles WHERE status = 'approved' AND approved_version IS NOT NULL;
  RETURN jsonb_build_object(
    'enabled', coalesce(s.is_enabled, false),
    'picture_edits_enabled', coalesce(s.picture_edits_enabled, false),
    'brand_named', coalesce(nullif(b.name_ar, ''), nullif(b.name_en, ''), nullif(company->>'display_name_ar', ''), nullif(company->>'display_name_en', '')) IS NOT NULL,
    'logo_set', b.logo_file_id IS NOT NULL,
    'colors', coalesce(jsonb_array_length(b.colors), 0),
    'examples', examples, 'approved_words', words, 'approved_profiles', approved);
END $$;
REVOKE ALL ON FUNCTION public.app_designer_setup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_designer_setup() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
