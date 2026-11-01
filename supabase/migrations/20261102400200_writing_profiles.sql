-- The writer (Phase 6): writing profiles and the cards they write.
--
-- A writing profile is one way of writing, learned from one company's posts of
-- one post type. The AI finds the post types itself, drafts a profile with three
-- checked samples, a person approves it, a brief picks a profile, and the
-- profile writes the card.
--
-- The source system learned from a competitor collection a new company does not
-- have. Here a company learns from mos_writing_posts: its own past posts and
-- examples someone pasted. Nothing reads competitor tables.
--
--   profile_read     every post: describe it, find the types. Stops for a person.
--   profile_build    one picked type becomes a draft profile, then its samples
--   profile_samples  a version writes three posts for a project, each checked
--   write            a card's brief becomes words, checked against the facts
--
-- Long AI work never holds an HTTP request: /api/marketing-studio inserts a job,
-- the writer's own worker claims it (FOR UPDATE SKIP LOCKED) and the browser
-- follows the rows through Realtime. A job writes to a card only while the card
-- is still at the step it was queued for. A failure a job gives up on is written
-- to its run, profile or card here, in the same transaction, so nothing waits on
-- work that stopped. studio.view reads; only the service role writes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.mos_writing_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- The company's own switch. The worker also needs its capability (config/studio-writer.json).
  is_enabled boolean NOT NULL DEFAULT false,
  default_profile_id uuid,
  writer_model text NOT NULL DEFAULT 'claude-opus-5-5' CHECK (char_length(writer_model) BETWEEN 1 AND 80),
  reader_model text NOT NULL DEFAULT 'claude-sonnet-5-5' CHECK (char_length(reader_model) BETWEEN 1 AND 80),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.mos_writing_settings(id) VALUES (true);

-- What a profile learns from: the company's own posts, and pasted examples.
CREATE TABLE public.mos_writing_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('own_post', 'pasted', 'content')),
  post_type text NOT NULL DEFAULT 'image' CHECK (post_type IN ('image', 'carousel', 'video', 'text')),
  platform text CHECK (platform IS NULL OR char_length(platform) <= 40),
  -- The words on the design, one entry per slide.
  slides text[] NOT NULL DEFAULT '{}',
  caption text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 6000),
  likes integer NOT NULL DEFAULT 0 CHECK (likes >= 0),
  published_on date,
  post_url text CHECK (post_url IS NULL OR char_length(post_url) <= 500),
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mos_writing_posts_has_words CHECK (cardinality(slides) > 0 OR btrim(caption) <> '')
);
CREATE UNIQUE INDEX mos_writing_posts_one_per_content ON public.mos_writing_posts (content_id) WHERE content_id IS NOT NULL AND archived_at IS NULL;
CREATE INDEX mos_writing_posts_recent ON public.mos_writing_posts (published_on DESC NULLS LAST, id) WHERE archived_at IS NULL;

-- One reading at a time.
CREATE TABLE public.mos_writing_learn_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'reading', 'types_ready', 'failed', 'cancelled')),
  stage text,
  -- Counts the page shows while it reads: posts, described, types.
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- NULL until a price is known: unknown is never zero.
  cost_usd numeric,
  error text,
  requested_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX mos_writing_learn_runs_one_active ON public.mos_writing_learn_runs ((true)) WHERE status IN ('queued', 'reading');
CREATE INDEX mos_writing_learn_runs_recent ON public.mos_writing_learn_runs (created_at DESC);

-- What the AI said about one post, kept so a later run describes only what changed.
CREATE TABLE public.mos_writing_post_reads (
  post_id uuid PRIMARY KEY REFERENCES public.mos_writing_posts(id) ON DELETE CASCADE,
  words_sig text NOT NULL,
  kind text NOT NULL,
  purpose text NOT NULL,
  structure text NOT NULL,
  model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The post types one run found: the AI's own grouping. A person may rename, merge or pick.
CREATE TABLE public.mos_writing_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.mos_writing_learn_runs(id) ON DELETE CASCADE,
  key text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  definition_ar text NOT NULL DEFAULT '',
  definition_en text NOT NULL DEFAULT '',
  how_to_tell text NOT NULL DEFAULT '',
  typical_structure text NOT NULL DEFAULT '',
  -- usable: written from project facts; needs_offer: needs an offer the facts do not hold.
  use_tag text NOT NULL DEFAULT 'other' CHECK (use_tag IN ('usable', 'needs_offer', 'company_news', 'other')),
  post_ids uuid[] NOT NULL DEFAULT '{}',
  posts integer NOT NULL DEFAULT 0,
  posts_with_words integer NOT NULL DEFAULT 0,
  median_likes numeric,
  first_post date,
  last_post date,
  selected boolean NOT NULL DEFAULT false,
  merged_into uuid REFERENCES public.mos_writing_types(id) ON DELETE SET NULL,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, key)
);
CREATE INDEX mos_writing_types_run ON public.mos_writing_types (run_id, sort);

CREATE SEQUENCE public.mos_writing_profile_no_seq AS integer;

CREATE TABLE public.mos_writing_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- A stable number: it never changes and is never reused.
  profile_no integer NOT NULL DEFAULT nextval('public.mos_writing_profile_no_seq') UNIQUE,
  type_id uuid REFERENCES public.mos_writing_types(id) ON DELETE SET NULL,
  -- learned: from this company's posts; starter: shipped with the product.
  origin text NOT NULL DEFAULT 'learned' CHECK (origin IN ('learned', 'starter')),
  name_ar text NOT NULL,
  name_en text NOT NULL,
  status text NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'draft', 'approved', 'archived', 'failed')),
  error text,
  current_version integer NOT NULL DEFAULT 0,
  approved_version integer,
  sample_project_id uuid,
  writer_model text NOT NULL DEFAULT 'claude-opus-5-5',
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER SEQUENCE public.mos_writing_profile_no_seq OWNED BY public.mos_writing_profiles.profile_no;
CREATE INDEX mos_writing_profiles_status ON public.mos_writing_profiles (status, updated_at DESC);
-- One live profile per found type.
CREATE UNIQUE INDEX mos_writing_profiles_one_per_type ON public.mos_writing_profiles (type_id) WHERE type_id IS NOT NULL AND status IN ('building', 'draft', 'approved');

ALTER TABLE public.mos_writing_settings
  ADD CONSTRAINT mos_writing_settings_default_profile FOREIGN KEY (default_profile_id) REFERENCES public.mos_writing_profiles(id) ON DELETE SET NULL;

CREATE TABLE public.mos_writing_profile_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.mos_writing_profiles(id) ON DELETE CASCADE,
  version integer NOT NULL,
  -- The profile itself: job, design, caption, extra rules, examples.
  spec jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('ai', 'human', 'starter')),
  -- What the AI read to draft it: post count, model, cost.
  built_from jsonb NOT NULL DEFAULT '{}'::jsonb,
  samples jsonb NOT NULL DEFAULT '[]'::jsonb,
  samples_status text NOT NULL DEFAULT 'none' CHECK (samples_status IN ('none', 'queued', 'running', 'done', 'failed')),
  samples_error text,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, version)
);

-- A brief and the words written for it: brief → writing → words → approved.
CREATE TABLE public.mos_writing_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  purpose text NOT NULL DEFAULT 'paid' CHECK (purpose IN ('paid', 'organic')),
  step text NOT NULL DEFAULT 'brief' CHECK (step IN ('brief', 'writing', 'words', 'approved')),
  brief jsonb NOT NULL DEFAULT '{}'::jsonb,
  draft jsonb,
  -- Why a person is needed: the last failure, in words.
  attention text,
  -- NULL until a price is known: unknown is never zero.
  ai_cost_usd numeric,
  -- The content item these words went to, once someone sent them.
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mos_writing_cards_recent ON public.mos_writing_cards (updated_at DESC) WHERE archived_at IS NULL;

CREATE TABLE public.mos_writing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('profile_read', 'profile_build', 'profile_samples', 'write')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  card_id uuid REFERENCES public.mos_writing_cards(id) ON DELETE CASCADE,
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  error_kind text,
  stage text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  worker_id text,
  heartbeat_at timestamptz,
  run_after timestamptz NOT NULL DEFAULT now(),
  cost_usd numeric,
  requested_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mos_writing_jobs_due ON public.mos_writing_jobs (run_after, created_at, id) WHERE status = 'queued';
CREATE INDEX mos_writing_jobs_running ON public.mos_writing_jobs (heartbeat_at) WHERE status = 'running';
-- The same work is never queued twice.
CREATE UNIQUE INDEX mos_writing_jobs_one_live ON public.mos_writing_jobs
  (kind, coalesce(card_id::text, input->>'run_id', input->>'profile_id', ''), coalesce(input->>'version', ''))
  WHERE status IN ('queued', 'running');

-- ---------------------------------------------------------------- access
DO $tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mos_writing_settings', 'mos_writing_posts', 'mos_writing_learn_runs', 'mos_writing_post_reads', 'mos_writing_types',
    'mos_writing_profiles', 'mos_writing_profile_versions', 'mos_writing_cards', 'mos_writing_jobs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format($p$CREATE POLICY app_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'studio.view')))$p$, t);
  END LOOP;
END $tables$;
REVOKE ALL ON SEQUENCE public.mos_writing_profile_no_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.mos_writing_profile_no_seq TO service_role;

-- The browser follows the writer through these rows.
DO $publication$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['mos_writing_jobs', 'mos_writing_learn_runs', 'mos_writing_profiles', 'mos_writing_profile_versions', 'mos_writing_cards'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $publication$;

-- ---------------------------------------------------------------- the queue
-- Nothing is claimed while the company's switch is off.
CREATE FUNCTION public.mos_writing_job_claim(p_worker_id text, p_kinds text[]) RETURNS SETOF public.mos_writing_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE job_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mos_writing_settings WHERE id AND is_enabled) THEN RETURN; END IF;
  SELECT id INTO job_id FROM public.mos_writing_jobs
   WHERE status = 'queued' AND run_after <= now() AND kind = ANY (p_kinds)
   ORDER BY run_after, created_at, id
   FOR UPDATE SKIP LOCKED LIMIT 1;
  IF job_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.mos_writing_jobs
     SET status = 'running', worker_id = p_worker_id, attempts = attempts + 1, stage = NULL, heartbeat_at = now(),
         started_at = coalesce(started_at, now()), updated_at = now()
   WHERE id = job_id RETURNING *;
END $$;

-- The heartbeat. False tells the job to stop: it was cancelled or swept.
CREATE FUNCTION public.mos_writing_job_stage(p_job_id uuid, p_worker_id text, p_stage text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.mos_writing_jobs SET stage = left(p_stage, 80), heartbeat_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'running' AND worker_id = p_worker_id;
  RETURN FOUND;
END $$;

-- Only a job still running under this worker can finish: cancel and watchdog win races.
CREATE FUNCTION public.mos_writing_job_complete(p_job_id uuid, p_worker_id text, p_result jsonb, p_cost_usd numeric) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.mos_writing_jobs
     SET status = 'done', result = p_result, cost_usd = p_cost_usd, stage = NULL, error = NULL, error_kind = NULL, finished_at = now(), updated_at = now()
   WHERE id = p_job_id AND status = 'running' AND worker_id = p_worker_id;
  RETURN FOUND;
END $$;

-- What a person sees when a job gave up for good.
CREATE FUNCTION app_private.writing_job_gave_up(j public.mos_writing_jobs, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE msg text := left(coalesce(nullif(btrim(p_error), ''), 'The work stopped before it finished.'), 2000);
BEGIN
  IF j.kind = 'profile_read' AND j.input ? 'run_id' THEN
    UPDATE public.mos_writing_learn_runs SET status = 'failed', error = msg, finished_at = now(), updated_at = now()
     WHERE id = (j.input->>'run_id')::uuid AND status IN ('queued', 'reading');
  ELSIF j.kind = 'profile_build' AND j.input ? 'profile_id' THEN
    UPDATE public.mos_writing_profiles SET status = 'failed', error = msg, updated_at = now()
     WHERE id = (j.input->>'profile_id')::uuid AND status = 'building';
  ELSIF j.kind = 'profile_samples' AND j.input ? 'profile_id' THEN
    UPDATE public.mos_writing_profile_versions SET samples_status = 'failed', samples_error = msg
     WHERE profile_id = (j.input->>'profile_id')::uuid AND version = (j.input->>'version')::integer AND samples_status IN ('queued', 'running');
  ELSIF j.kind = 'write' AND j.card_id IS NOT NULL THEN
    UPDATE public.mos_writing_cards SET step = 'brief', attention = left(msg, 500), updated_at = now()
     WHERE id = j.card_id AND step = 'writing';
  END IF;
END $$;

-- 'retry': queued again with a growing wait. 'failed': the job gave up. 'ignored': it no longer owns the row.
CREATE FUNCTION public.mos_writing_job_fail(p_job_id uuid, p_worker_id text, p_error text, p_error_kind text, p_retry boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_writing_jobs;
BEGIN
  SELECT * INTO j FROM public.mos_writing_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.worker_id IS DISTINCT FROM p_worker_id THEN RETURN 'ignored'; END IF;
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

-- A running job whose heartbeat stopped goes back in the queue, or gives up.
CREATE FUNCTION public.mos_writing_jobs_watchdog(p_stale interval DEFAULT interval '10 minutes') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j public.mos_writing_jobs; n integer := 0; msg text := 'The work stopped before it finished. Start it again.';
BEGIN
  FOR j IN SELECT * FROM public.mos_writing_jobs WHERE status = 'running' AND heartbeat_at < now() - p_stale FOR UPDATE SKIP LOCKED LOOP
    n := n + 1;
    IF j.attempts < j.max_attempts THEN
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

REVOKE ALL ON FUNCTION public.mos_writing_job_claim(text, text[]), public.mos_writing_job_stage(uuid, text, text),
  public.mos_writing_job_complete(uuid, text, jsonb, numeric), public.mos_writing_job_fail(uuid, text, text, text, boolean),
  public.mos_writing_jobs_watchdog(interval), app_private.writing_job_gave_up(public.mos_writing_jobs, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mos_writing_job_claim(text, text[]), public.mos_writing_job_stage(uuid, text, text),
  public.mos_writing_job_complete(uuid, text, jsonb, numeric), public.mos_writing_job_fail(uuid, text, text, text, boolean),
  public.mos_writing_jobs_watchdog(interval) TO service_role;

-- ---------------------------------------------------------------- the setup checklist
-- Brand, one project with facts, one approved profile. The company profile is read
-- when this deployment has one, and its absence is not an error.
CREATE FUNCTION public.app_writer_setup() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_marketing_brand; s public.mos_writing_settings; company jsonb := '{}'::jsonb; projects integer; approved integer;
BEGIN
  IF NOT app_private.has('marketing', 'studio.view') THEN RAISE EXCEPTION 'Permission required: studio' USING ERRCODE = '42501'; END IF;
  SELECT * INTO b FROM public.app_marketing_brand WHERE id;
  SELECT * INTO s FROM public.mos_writing_settings WHERE id;
  IF to_regprocedure('public.app_company_profile_public()') IS NOT NULL THEN
    EXECUTE 'SELECT public.app_company_profile_public()' INTO company;
  END IF;
  SELECT count(*) INTO projects FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'all_projects' AND coalesce(btrim(r.data->>'project_name'), '') <> ''
     AND (coalesce(r.data->>'project_status', '') <> '' OR coalesce(r.data->>'construction_status', '') <> '');
  SELECT count(*) INTO approved FROM public.mos_writing_profiles WHERE status = 'approved' AND approved_version IS NOT NULL;
  RETURN jsonb_build_object(
    'enabled', coalesce(s.is_enabled, false), 'default_profile_id', s.default_profile_id, 'writer_model', s.writer_model, 'reader_model', s.reader_model,
    'brand_named', coalesce(nullif(b.name_ar, ''), nullif(b.name_en, ''), nullif(company->>'display_name_ar', ''), nullif(company->>'display_name_en', '')) IS NOT NULL,
    'projects_with_facts', projects, 'approved_profiles', approved);
END $$;
REVOKE ALL ON FUNCTION public.app_writer_setup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_writer_setup() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
