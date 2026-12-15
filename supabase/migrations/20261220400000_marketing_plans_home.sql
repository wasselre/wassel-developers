-- Marketing «الخطط» and «الرئيسية» (owner, 15 Dec 2026: research/marketing-product/APPROVED-STRUCTURE.md;
-- docs/marketing/plans.md and docs/marketing/home.md).
--
-- Plans: four kinds in one model (annual, project launch, seasonal, monthly) on one timeline.
--   app_mkt_plans            the plans; a root Marketing table (client and identity, row boundary, write guard, link check)
--   app_mkt_plan_stages      a plan's stages (a launch's teaser, opening, steady sales and last units; an annual's quarters)
--   app_mkt_plan_shares      what each project (or the company itself) gets of a plan's budget, and its role in it
--   app_mkt_plan_items       work planned in a plan that is not a post or a campaign by itself (a viewing day, a shoot),
--                            or a line that points at one post or one campaign
--   app_mkt_plan_changes     every change with its reason, who made it (a person or the agent) and the version it
--                            belongs to; a snapshot is kept when a version is sent for approval or approved
-- Each post (mos_content) and each campaign (mos_campaigns) belongs to at most one plan: the new column mkt_plan_id
-- (mos_campaigns.plan_id is the older campaign-brief table's). A line that points at a campaign carries no budget of its
-- own: the campaign's budget is counted once, on its plan. The monthly plan gathers the month's work from every plan and
-- adds the company's regular content; nothing it gathers is counted on it.
--
-- Home: one list of everything waiting for approval, and the agent's log.
--   app_mkt_approval_requests  a piece of work sent for approval (a plan, content, publishing, spend), by a person or the
--                              agent, with what approving allows and why now. Deciding follows the client's approval path
--                              (app_mkt_approval_paths, docs/marketing/clients.md); without one, the kind's own approving
--                              permission decides.
--   app_mkt_agent_log          what the agent did and why, in every area; written by the agent (service role), read by
--                              approvals and Home.
--
-- The old batch planner's batches become monthly plans: every post a batch made joins the monthly plan of its month.
-- Only derived rows are written; no company value is in this file.
--
-- Access (AGENTS.md "Access comes from workspace roles"), new Marketing keys, seeded to the roles doing that work today:
--   plans.manage     ← content.plan, campaigns.manage            make and change plans, their stages and work
--   plans.budget     ← campaigns.manage, content.override       set a plan's budget and its shares
--   plans.suggest    ← content.plan, campaigns.manage            ask the agent for a draft plan
--   plans.approve    ← content.override                         approve a plan where the client has no approval path
--   approvals.view   ← overview.view                            see the approvals list on Home
--   agent_log.view   ← overview.view                            see the agent's log
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('plans.manage', 'marketing', false, false, 'Manage marketing plans',
   'إدارة خطط التسويق', 15, 'marketing'),
  ('plans.budget', 'marketing', false, false, 'Marketing plan budgets',
   'ميزانيات خطط التسويق', 16, 'marketing'),
  ('plans.suggest', 'marketing', false, false, 'Ask the agent for a draft plan', 'طلب مسودة خطة من الوكيل', 17, 'marketing'),
  ('plans.approve', 'marketing', false, false, 'Approve plans of clients that have no approval path of their own',
   'اعتماد خطط العملاء الذين ليس لهم مسار اعتماد خاص', 18, 'marketing'),
  ('approvals.view', 'marketing', false, false, 'See the list of work waiting for approval on Home',
   'عرض ما ينتظر الاعتماد في الرئيسية', 2, 'marketing'),
  ('agent_log.view', 'marketing', false, false, 'See what the agent did and why', 'عرض ما نفّذه الوكيل وسببه', 3, 'marketing')
ON CONFLICT (key) DO NOTHING;

WITH follows(held, added) AS (VALUES
  -- plans.view opened the empty section for these roles already (20261217600000); a role made since then that plans
  -- content (the External agency role) gets it too, or it could make plans it cannot open.
  ('content.plan', 'plans.view'),
  ('content.plan', 'plans.manage'), ('campaigns.manage', 'plans.manage'),
  ('campaigns.manage', 'plans.budget'), ('content.override', 'plans.budget'),
  ('content.plan', 'plans.suggest'), ('campaigns.manage', 'plans.suggest'),
  ('content.override', 'plans.approve'),
  ('overview.view', 'approvals.view'),
  ('overview.view', 'agent_log.view'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN follows f ON f.held = rp.permission_key
 WHERE rp.scope IS DISTINCT FROM 'none'
   -- The External agency role prepares and drafts: it never approves or sets budgets (docs/marketing/clients.md).
   AND NOT (r.key = 'external_agency' AND f.added IN ('plans.approve', 'plans.budget'))
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- plans
CREATE TABLE public.app_mkt_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('annual', 'launch', 'seasonal', 'monthly')),
  -- A monthly plan has no name of its own: its month names it.
  name text CHECK (name IS NULL OR char_length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'changes', 'archived')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  month date,
  -- The annual plan it takes its budget from (any kind but annual).
  parent_id uuid REFERENCES public.app_mkt_plans(id) ON DELETE SET NULL,
  project_id uuid,
  project_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(project_ids) = 'array'),
  -- {sales, visits, bookings, leads, reach_pct, known_source_pct, note}: what the plan is for.
  goal jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(goal) = 'object'),
  budget numeric(14, 2) CHECK (budget IS NULL OR budget >= 0),
  -- The plan's idea (a season's idea, a launch's focus) and what it learned.
  idea text CHECK (idea IS NULL OR char_length(idea) <= 2000),
  -- Posts a week per platform, and the regular content's themes [{theme, how_often, about}].
  cadence jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(cadence) = 'object'),
  themes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(themes) = 'array' AND jsonb_array_length(themes) <= 12),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  approved_version integer,
  drafted_by_agent boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  archived_at timestamptz,
  CONSTRAINT app_mkt_plans_dates CHECK (ends_on >= starts_on AND ends_on - starts_on <= 400),
  CONSTRAINT app_mkt_plans_launch_project CHECK (kind <> 'launch' OR project_id IS NOT NULL),
  CONSTRAINT app_mkt_plans_monthly_month CHECK (kind <> 'monthly' OR (month IS NOT NULL AND extract(day FROM month) = 1
    AND starts_on = month AND ends_on = (month + interval '1 month' - interval '1 day')::date)),
  CONSTRAINT app_mkt_plans_named CHECK (kind = 'monthly' OR name IS NOT NULL),
  CONSTRAINT app_mkt_plans_no_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX app_mkt_plans_dates ON public.app_mkt_plans(starts_on, ends_on);
CREATE INDEX app_mkt_plans_parent ON public.app_mkt_plans(parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE public.app_mkt_plan_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.app_mkt_plans(id) ON DELETE CASCADE,
  ord integer NOT NULL CHECK (ord BETWEEN 1 AND 12),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  purpose text CHECK (purpose IS NULL OR char_length(purpose) <= 500),
  budget numeric(14, 2) CHECK (budget IS NULL OR budget >= 0)
);
CREATE INDEX app_mkt_plan_stages_plan ON public.app_mkt_plan_stages(plan_id, ord);

CREATE TABLE public.app_mkt_plan_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.app_mkt_plans(id) ON DELETE CASCADE,
  -- No project: the company's own share (greetings, presence).
  project_id uuid,
  role text CHECK (role IS NULL OR char_length(role) <= 300),
  budget numeric(14, 2) CHECK (budget IS NULL OR budget >= 0)
);
CREATE UNIQUE INDEX app_mkt_plan_shares_one ON public.app_mkt_plan_shares(plan_id, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE public.app_mkt_plan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.app_mkt_plans(id) ON DELETE CASCADE,
  stage_id uuid REFERENCES public.app_mkt_plan_stages(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('post', 'campaign', 'event', 'shoot', 'series', 'other')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  -- A line that points at a post or a campaign takes its dates and budget from it: one change shows everywhere.
  starts_on date,
  ends_on date,
  channels text[] NOT NULL DEFAULT '{}',
  budget numeric(14, 2) CHECK (budget IS NULL OR budget >= 0),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('idea', 'planned', 'doing', 'done', 'cancelled')),
  project_id uuid,
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE SET NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_mkt_plan_items_dates CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT app_mkt_plan_items_one_link CHECK (content_id IS NULL OR campaign_id IS NULL),
  -- A campaign's budget is the campaign's: counted once.
  CONSTRAINT app_mkt_plan_items_campaign_budget CHECK (campaign_id IS NULL OR budget IS NULL)
);
CREATE INDEX app_mkt_plan_items_plan ON public.app_mkt_plan_items(plan_id);
CREATE UNIQUE INDEX app_mkt_plan_items_content ON public.app_mkt_plan_items(content_id) WHERE content_id IS NOT NULL;
CREATE UNIQUE INDEX app_mkt_plan_items_campaign ON public.app_mkt_plan_items(campaign_id) WHERE campaign_id IS NOT NULL;

CREATE TABLE public.app_mkt_plan_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.app_mkt_plans(id) ON DELETE CASCADE,
  version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('created', 'edited', 'sent', 'approved', 'changes', 'rejected', 'archived', 'suggested', 'moved', 'gathered',
                                   -- Market's approved «plan change» opportunity: summary is the change, reason the approver's note.
                                   'market_suggestion')),
  summary text NOT NULL CHECK (char_length(summary) <= 500),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  by_agent boolean NOT NULL DEFAULT false,
  by_user uuid REFERENCES public.users(id) ON DELETE SET NULL,
  snapshot jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_mkt_plan_changes_plan ON public.app_mkt_plan_changes(plan_id, at DESC);

-- Each post and campaign belongs to at most one plan.
ALTER TABLE public.mos_content ADD COLUMN mkt_plan_id uuid REFERENCES public.app_mkt_plans(id) ON DELETE SET NULL;
-- 20261220100000_marketing_campaigns.sql may have added the column already, without its key.
ALTER TABLE public.mos_campaigns ADD COLUMN IF NOT EXISTS mkt_plan_id uuid;
ALTER TABLE public.mos_campaigns DROP CONSTRAINT IF EXISTS mos_campaigns_mkt_plan_id_fkey;
ALTER TABLE public.mos_campaigns ADD CONSTRAINT mos_campaigns_mkt_plan_id_fkey FOREIGN KEY (mkt_plan_id) REFERENCES public.app_mkt_plans(id) ON DELETE SET NULL;
ALTER TABLE public.app_content_batches ADD COLUMN mkt_plan_id uuid REFERENCES public.app_mkt_plans(id) ON DELETE SET NULL;
CREATE INDEX mos_content_mkt_plan ON public.mos_content(mkt_plan_id) WHERE mkt_plan_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS mos_campaigns_mkt_plan ON public.mos_campaigns(mkt_plan_id) WHERE mkt_plan_id IS NOT NULL;

-- ---------------------------------------------------------------- approvals list and the agent's log
CREATE TABLE public.app_mkt_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL CHECK (subject IN ('plan', 'content', 'publishing', 'spend', 'report')),
  subject_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  -- A line under the title: what kind of work and how much ("حملة · 80,000 ر.س").
  summary text CHECK (summary IS NULL OR char_length(summary) <= 300),
  -- What approving allows, line by line, and what it does not.
  scope jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scope) = 'array' AND jsonb_array_length(scope) <= 10),
  excludes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(excludes) = 'array' AND jsonb_array_length(excludes) <= 10),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  amount numeric(14, 2) CHECK (amount IS NULL OR amount >= 0),
  project_id uuid,
  -- Where the work itself opens, inside the app (a relative path).
  link text CHECK (link IS NULL OR link ~ '^/m(/|$)'),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'changes', 'rejected', 'withdrawn')),
  by_agent boolean NOT NULL DEFAULT false,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  -- The round of the client's approval path this request asks: every request starts a new one at its first step.
  round integer NOT NULL DEFAULT 1 CHECK (round >= 1)
);
-- One open request per piece of work.
CREATE UNIQUE INDEX app_mkt_approval_requests_open ON public.app_mkt_approval_requests(subject, subject_id) WHERE status = 'waiting';
CREATE INDEX app_mkt_approval_requests_status ON public.app_mkt_approval_requests(status, requested_at DESC);

CREATE TABLE public.app_mkt_agent_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area text NOT NULL CHECK (area IN ('plans', 'presence', 'studio', 'market', 'campaigns', 'engagement', 'results')),
  -- done: it did it within its limits; proposed: it is waiting for approval; held: it stopped at a limit; failed.
  outcome text NOT NULL CHECK (outcome IN ('done', 'proposed', 'held', 'failed')),
  summary_ar text NOT NULL CHECK (char_length(summary_ar) BETWEEN 1 AND 300),
  summary_en text NOT NULL CHECK (char_length(summary_en) BETWEEN 1 AND 300),
  reason_ar text CHECK (reason_ar IS NULL OR char_length(reason_ar) <= 1000),
  reason_en text CHECK (reason_en IS NULL OR char_length(reason_en) <= 1000),
  subject text CHECK (subject IS NULL OR char_length(subject) <= 40),
  subject_id uuid,
  project_id uuid,
  request_id uuid REFERENCES public.app_mkt_approval_requests(id) ON DELETE SET NULL,
  link text CHECK (link IS NULL OR link ~ '^/m(/|$)'),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_mkt_agent_log_at ON public.app_mkt_agent_log(at DESC);

-- ---------------------------------------------------------------- client ownership on the three new roots
-- The same pattern as docs/marketing/clients.md: client and identity columns, the write guard, the restrictive row
-- boundary and the link check.
DO $$
DECLARE
  tbl text;
  links jsonb := jsonb_build_object(
    'app_mkt_plans', ARRAY['project_id=project', 'project_ids=projects', 'parent_id=app_mkt_plans'],
    'app_mkt_approval_requests', ARRAY['project_id=project'],
    'app_mkt_agent_log', ARRAY['project_id=project']);
BEGIN
  FOREACH tbl IN ARRAY ARRAY['app_mkt_plans', 'app_mkt_approval_requests', 'app_mkt_agent_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I
        ADD COLUMN mkt_client_id uuid NOT NULL DEFAULT %L REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
        ADD COLUMN mkt_identity_id uuid NOT NULL DEFAULT %L',
      tbl, app_private.mkt_default_client(), app_private.mkt_default_identity());
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (mkt_identity_id, mkt_client_id)
        REFERENCES public.app_mkt_identities(id, client_id)', tbl, tbl || '_mkt_identity');
    EXECUTE format('CREATE INDEX %I ON public.%I(mkt_client_id)', tbl || '_mkt_client', tbl);
    EXECUTE format('CREATE TRIGGER aa_mkt_owner BEFORE INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION app_private.mkt_owner_row()', tbl);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', tbl);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', tbl);
    EXECUTE format('CREATE POLICY app_mkt_client_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
        USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))
        WITH CHECK (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))', tbl);
    EXECUTE format('CREATE TRIGGER ab_mkt_links BEFORE INSERT OR UPDATE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION app_private.mkt_links_check(%s)', tbl,
      (SELECT string_agg(quote_literal(x), ', ') FROM jsonb_array_elements_text(links->tbl) x));
  END LOOP;
  FOREACH tbl IN ARRAY ARRAY['app_mkt_plan_stages', 'app_mkt_plan_shares', 'app_mkt_plan_items', 'app_mkt_plan_changes'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', tbl);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', tbl);
  END LOOP;
END $$;
-- Row security is on for every new table (written out so the chain check can see it).
ALTER TABLE public.app_mkt_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_plan_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_plan_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_plan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_plan_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_agent_log ENABLE ROW LEVEL SECURITY;
-- The browser reads plans through the functions below; the table itself is read by row security for the cache and
-- for Supabase's own tools.
GRANT SELECT ON public.app_mkt_plans TO authenticated;
CREATE POLICY app_mkt_plans_read ON public.app_mkt_plans FOR SELECT TO authenticated
  USING ((SELECT app_private.has('marketing', 'plans.view')));
-- One monthly plan per client and month.
CREATE UNIQUE INDEX app_mkt_plans_one_month ON public.app_mkt_plans(mkt_client_id, month) WHERE kind = 'monthly' AND archived_at IS NULL;

-- A post's or a campaign's plan is its client's.
CREATE FUNCTION app_private.mkt_plan_link_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.mkt_plan_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.mkt_plan_id IS DISTINCT FROM OLD.mkt_plan_id OR NEW.mkt_client_id IS DISTINCT FROM OLD.mkt_client_id)
     AND (SELECT p.mkt_client_id FROM public.app_mkt_plans p WHERE p.id = NEW.mkt_plan_id) IS DISTINCT FROM NEW.mkt_client_id THEN
    RAISE EXCEPTION 'mkt_client_mixed: mkt_plan_id belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ac_mkt_plan_link BEFORE INSERT OR UPDATE OF mkt_plan_id, mkt_client_id ON public.mos_content
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_plan_link_check();
CREATE TRIGGER ac_mkt_plan_link BEFORE INSERT OR UPDATE OF mkt_plan_id, mkt_client_id ON public.mos_campaigns
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_plan_link_check();
CREATE TRIGGER ac_mkt_plan_link BEFORE INSERT OR UPDATE OF mkt_plan_id, mkt_client_id ON public.app_content_batches
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_plan_link_check();

-- A post made by a batch that belongs to a plan joins that plan (the monthly plan's «اصنع منشورات الشهر»).
CREATE FUNCTION app_private.mkt_batch_post_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.batch_id IS NOT NULL AND NEW.mkt_plan_id IS NULL THEN
    NEW.mkt_plan_id := (SELECT b.mkt_plan_id FROM public.app_content_batches b WHERE b.id = NEW.batch_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ab_mkt_batch_plan BEFORE INSERT ON public.mos_content
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_batch_post_plan();

-- Work for approval belongs to its subject's client: plans now read app_mkt_plans (older plan ids are batches).
-- Only the 'plan' case changes (a plan, or an old batch); the function is edited in place so other areas' cases
-- (Results adds 'report') stay whichever migration ran first.
DO $subject$
DECLARE def text; changed text;
BEGIN
  def := pg_get_functiondef('app_private.mkt_subject_client(text, uuid)'::regprocedure);
  IF position('app_mkt_plans' IN def) = 0 THEN
    changed := replace(def, 'WHEN ''plan'' THEN (SELECT mkt_client_id FROM public.app_content_batches WHERE id = p_id)',
      'WHEN ''plan'' THEN coalesce((SELECT mkt_client_id FROM public.app_mkt_plans WHERE id = p_id),
                              (SELECT mkt_client_id FROM public.app_content_batches WHERE id = p_id))');
    IF changed = def THEN RAISE EXCEPTION 'mkt_subject_client changed shape; add the plan case by hand'; END IF;
    EXECUTE changed;
  END IF;
END $subject$;

-- ---------------------------------------------------------------- shared helpers
CREATE FUNCTION app_private.mkt_project_name(p_project uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT nullif(btrim(r.data->>'project_name'), '') FROM public.records r
   WHERE r.id = p_project AND r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'all_projects')
$$;

-- What a campaign has spent, from its executions; null when nothing was recorded (unknown is never zero).
CREATE FUNCTION app_private.mkt_campaign_spent(p_campaign uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT sum(e.spend) FROM public.mos_campaign_executions e WHERE e.campaign_id = p_campaign AND e.spend IS NOT NULL
$$;

-- A campaign's budget for plans: the approved one when the campaign has it (budget_approved, 20261220100000), else the
-- planned one. Read through to_jsonb so this works whether or not that column exists yet.
CREATE FUNCTION app_private.mkt_campaign_budget(c public.mos_campaigns) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((to_jsonb(c)->>'budget_approved')::numeric, c.budget_total)
$$;

-- A line's dates and budget: its post's or campaign's when it points at one.
CREATE FUNCTION app_private.mkt_plan_item_json(i public.app_mkt_plan_items) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', i.id, 'plan_id', i.plan_id, 'stage_id', i.stage_id, 'kind', i.kind, 'title', i.title,
    'starts_on', coalesce(c.starts_on, (ct.target_publish_at AT TIME ZONE 'Asia/Riyadh')::date, i.starts_on),
    'ends_on', coalesce(c.ends_on, (ct.target_publish_at AT TIME ZONE 'Asia/Riyadh')::date, i.ends_on),
    'channels', CASE WHEN ct.id IS NOT NULL AND cardinality(ct.organic_platforms) > 0 THEN to_jsonb(ct.organic_platforms) ELSE to_jsonb(i.channels) END,
    'budget', CASE WHEN c.id IS NOT NULL THEN app_private.mkt_campaign_budget(c) ELSE i.budget END,
    'spent', CASE WHEN c.id IS NOT NULL THEN app_private.mkt_campaign_spent(c.id) END,
    'status', i.status, 'project_id', coalesce(i.project_id, c.project_id, ct.project_id),
    'content_id', i.content_id, 'campaign_id', i.campaign_id, 'note', i.note,
    'linked_title', coalesce(c.name, ct.title), 'linked_status', coalesce(c.status, CASE WHEN ct.archived_at IS NOT NULL THEN 'archived' END))
  FROM (SELECT 1) one
  LEFT JOIN public.mos_campaigns c ON c.id = i.campaign_id
  LEFT JOIN public.mos_content ct ON ct.id = i.content_id
$$;

-- What a plan has committed: its own lines and campaigns (each counted once), and for an annual plan what it gave the
-- plans under it.
CREATE FUNCTION app_private.mkt_plan_json(p public.app_mkt_plans) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH camps AS (SELECT c.id, app_private.mkt_campaign_budget(c) AS budget_total, app_private.mkt_campaign_spent(c.id) AS spent
                   FROM public.mos_campaigns c WHERE c.mkt_plan_id = p.id AND c.archived_at IS NULL),
       lines AS (SELECT i.budget FROM public.app_mkt_plan_items i WHERE i.plan_id = p.id AND i.campaign_id IS NULL AND i.status <> 'cancelled')
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name, 'status', p.status, 'starts_on', p.starts_on,
    'ends_on', p.ends_on, 'month', p.month, 'parent_id', p.parent_id, 'project_id', p.project_id, 'project_ids', p.project_ids,
    'project_name', app_private.mkt_project_name(p.project_id), 'goal', p.goal, 'budget', p.budget, 'idea', p.idea,
    'cadence', p.cadence, 'themes', p.themes, 'version', p.version, 'approved_version', p.approved_version,
    'drafted_by_agent', p.drafted_by_agent, 'mkt_client_id', p.mkt_client_id, 'mkt_identity_id', p.mkt_identity_id,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'approved_at', p.approved_at, 'archived_at', p.archived_at,
    'committed', coalesce((SELECT sum(budget_total) FROM camps), 0) + coalesce((SELECT sum(budget) FROM lines), 0),
    -- A plan under a year takes its budget from it, or, with none set, what its own work costs.
    'allocated', CASE WHEN p.kind = 'annual' THEN coalesce((SELECT sum(coalesce(ch.budget,
                   (SELECT coalesce(sum(app_private.mkt_campaign_budget(c)), 0) FROM public.mos_campaigns c WHERE c.mkt_plan_id = ch.id AND c.archived_at IS NULL)
                   + (SELECT coalesce(sum(i.budget), 0) FROM public.app_mkt_plan_items i WHERE i.plan_id = ch.id AND i.campaign_id IS NULL AND i.status <> 'cancelled')))
                   FROM public.app_mkt_plans ch WHERE ch.parent_id = p.id AND ch.archived_at IS NULL), 0) END,
    -- Campaigns in the plan with no budget yet: the committed figure leaves them out and says so.
    'unpriced', (SELECT count(*) FROM camps WHERE budget_total IS NULL),
    'spent', (SELECT sum(spent) FROM camps),
    'counts', jsonb_build_object(
      'posts', (SELECT count(*) FROM public.mos_content c WHERE c.mkt_plan_id = p.id AND c.archived_at IS NULL),
      'campaigns', (SELECT count(*) FROM camps),
      'items', (SELECT count(*) FROM public.app_mkt_plan_items i WHERE i.plan_id = p.id AND i.status <> 'cancelled')),
    'request', (SELECT jsonb_build_object('id', r.id, 'status', r.status, 'requested_at', r.requested_at)
                  FROM public.app_mkt_approval_requests r WHERE r.subject = 'plan' AND r.subject_id = p.id
                 ORDER BY r.requested_at DESC LIMIT 1))
$$;

-- Clashes and overspend among a set of clients' plans (the agent's warnings, computed every time they are read).
CREATE FUNCTION app_private.mkt_plan_warnings(p_clients uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH live AS (SELECT * FROM public.app_mkt_plans p WHERE p.archived_at IS NULL AND p.mkt_client_id = ANY (p_clients)),
  money AS (SELECT l.id, (app_private.mkt_plan_json(l)) AS j FROM live l),
  w AS (
    -- A launch that starts inside a season covering the same project: it competes for the same buyers and team.
    SELECT jsonb_build_object('kind', 'date_clash', 'plan_id', l.id, 'other_id', s.id, 'client_id', l.mkt_client_id,
             'plan_name', l.name, 'other_name', s.name, 'date', l.starts_on, 'other_from', s.starts_on, 'other_to', s.ends_on,
             'suggested', s.starts_on - 14, 'project_id', l.project_id) AS x
      FROM live l JOIN live s ON s.kind = 'seasonal' AND s.mkt_client_id = l.mkt_client_id
     WHERE l.kind = 'launch' AND l.starts_on BETWEEN s.starts_on AND s.ends_on
       AND (jsonb_array_length(s.project_ids) = 0 OR s.project_ids ? l.project_id::text)
    UNION ALL
    -- Two launches of one project at the same time.
    SELECT jsonb_build_object('kind', 'launch_overlap', 'plan_id', a.id, 'other_id', b.id, 'client_id', a.mkt_client_id,
             'plan_name', a.name, 'other_name', b.name, 'project_id', a.project_id)
      FROM live a JOIN live b ON b.kind = 'launch' AND b.project_id = a.project_id AND b.id > a.id
     WHERE a.kind = 'launch' AND a.starts_on <= b.ends_on AND b.starts_on <= a.ends_on
    UNION ALL
    -- An annual plan whose own work and what it gave the plans under it come to more than it has.
    SELECT jsonb_build_object('kind', 'over_parent', 'plan_id', m.id, 'client_id', l.mkt_client_id, 'plan_name', l.name,
             'budget', l.budget, 'used', (m.j->>'allocated')::numeric + (m.j->>'committed')::numeric)
      FROM money m JOIN live l ON l.id = m.id
     WHERE l.kind = 'annual' AND l.budget IS NOT NULL AND (m.j->>'allocated')::numeric + (m.j->>'committed')::numeric > l.budget
    UNION ALL
    -- A plan whose work costs more than its budget.
    SELECT jsonb_build_object('kind', 'over_plan', 'plan_id', m.id, 'client_id', l.mkt_client_id, 'plan_name', l.name,
             'month', l.month, 'budget', l.budget, 'used', (m.j->>'committed')::numeric)
      FROM money m JOIN live l ON l.id = m.id
     WHERE l.kind <> 'annual' AND l.budget IS NOT NULL AND (m.j->>'committed')::numeric > l.budget
    UNION ALL
    -- Shares that add up to more than the plan's budget.
    SELECT jsonb_build_object('kind', 'shares_over', 'plan_id', l.id, 'client_id', l.mkt_client_id, 'plan_name', l.name,
             'budget', l.budget, 'used', s.total)
      FROM live l JOIN (SELECT plan_id, sum(budget) AS total FROM public.app_mkt_plan_shares GROUP BY plan_id) s ON s.plan_id = l.id
     WHERE l.budget IS NOT NULL AND s.total > l.budget
    UNION ALL
    -- Work dated outside its plan.
    SELECT jsonb_build_object('kind', 'item_outside', 'plan_id', l.id, 'client_id', l.mkt_client_id, 'plan_name', l.name,
             'month', l.month, 'item_id', i.id, 'item_title', i.title, 'from', (app_private.mkt_plan_item_json(i))->>'starts_on',
             'to', (app_private.mkt_plan_item_json(i))->>'ends_on')
      FROM live l JOIN public.app_mkt_plan_items i ON i.plan_id = l.id AND i.status <> 'cancelled'
     WHERE ((app_private.mkt_plan_item_json(i))->>'starts_on')::date < l.starts_on
        OR ((app_private.mkt_plan_item_json(i))->>'ends_on')::date > l.ends_on
    UNION ALL
    -- A campaign of the plan (without a line) that runs outside it, as after the plan was moved.
    SELECT jsonb_build_object('kind', 'item_outside', 'plan_id', l.id, 'client_id', l.mkt_client_id, 'plan_name', l.name,
             'month', l.month, 'campaign_id', c.id, 'item_title', c.name, 'from', c.starts_on, 'to', c.ends_on)
      FROM live l JOIN public.mos_campaigns c ON c.mkt_plan_id = l.id AND c.archived_at IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM public.app_mkt_plan_items i WHERE i.campaign_id = c.id AND i.plan_id = l.id)
       AND (c.starts_on < l.starts_on OR c.ends_on > l.ends_on)
    UNION ALL
    -- The plan's posts dated outside it, counted together.
    SELECT jsonb_build_object('kind', 'posts_outside', 'plan_id', l.id, 'client_id', l.mkt_client_id, 'plan_name', l.name,
             'month', l.month, 'count', count(*))
      FROM live l JOIN public.mos_content c ON c.mkt_plan_id = l.id AND c.archived_at IS NULL
     WHERE NOT EXISTS (SELECT 1 FROM public.app_mkt_plan_items i WHERE i.content_id = c.id AND i.plan_id = l.id)
       AND (c.target_publish_at AT TIME ZONE 'Asia/Riyadh')::date NOT BETWEEN l.starts_on AND l.ends_on
     GROUP BY l.id, l.mkt_client_id, l.name, l.month
    UNION ALL
    -- A plan whose dates run outside the annual plan it takes its budget from.
    SELECT jsonb_build_object('kind', 'outside_parent', 'plan_id', l.id, 'other_id', a.id, 'client_id', l.mkt_client_id,
             'plan_name', l.name, 'other_name', a.name, 'month', l.month)
      FROM live l JOIN live a ON a.id = l.parent_id
     WHERE l.starts_on < a.starts_on OR l.ends_on > a.ends_on)
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM w
$$;

CREATE FUNCTION app_private.mkt_plan_log(p_plan uuid, p_kind text, p_summary text, p_reason text, p_snapshot boolean DEFAULT false, p_agent boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_mkt_plans;
BEGIN
  SELECT * INTO p FROM public.app_mkt_plans WHERE id = p_plan;
  INSERT INTO public.app_mkt_plan_changes(plan_id, version, kind, summary, reason, by_agent, by_user, snapshot)
  VALUES (p_plan, p.version, p_kind, left(p_summary, 500), left(nullif(btrim(p_reason), ''), 1000), p_agent,
          CASE WHEN p_agent THEN NULL ELSE app_private.app_user_id() END,
          CASE WHEN p_snapshot THEN app_private.mkt_plan_json(p) || jsonb_build_object(
            'stages', (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.ord), '[]'::jsonb) FROM public.app_mkt_plan_stages s WHERE s.plan_id = p_plan),
            'shares', (SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) FROM public.app_mkt_plan_shares s WHERE s.plan_id = p_plan),
            'items', (SELECT coalesce(jsonb_agg(app_private.mkt_plan_item_json(i)), '[]'::jsonb) FROM public.app_mkt_plan_items i WHERE i.plan_id = p_plan)) END);
END $$;

-- A change to an approved or waiting plan opens its next version as a draft: the approved version stays on record.
-- p_reopen: the change alters what was approved (dates, budget, goal, stages, shares, money on a line), so an approved
-- plan opens a new version and a waiting request is withdrawn. Doing the plan's work (making its posts, gathering them,
-- a line's progress) changes nothing that was approved and keeps the plan as it is.
CREATE FUNCTION app_private.mkt_plan_touch(p_plan uuid, p_reopen boolean DEFAULT true) RETURNS public.app_mkt_plans
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_mkt_plans; old public.app_mkt_approval_requests;
BEGIN
  SELECT * INTO p FROM public.app_mkt_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found: No such plan' USING ERRCODE = 'WS404'; END IF;
  IF p.archived_at IS NOT NULL THEN RAISE EXCEPTION 'plan_archived: This plan is archived' USING ERRCODE = 'WS409'; END IF;
  IF p_reopen AND p.status IN ('approved', 'pending') THEN
    -- A waiting request is withdrawn: what was sent is no longer what would be approved.
    FOR old IN UPDATE public.app_mkt_approval_requests SET status = 'withdrawn', decided_at = now(), decided_by = app_private.app_user_id(),
           decision_note = 'plan changed'
     WHERE subject = 'plan' AND subject_id = p.id AND status = 'waiting' RETURNING * LOOP
      PERFORM app_private.mkt_request_decided(old);
    END LOOP;
    UPDATE public.app_mkt_plans SET status = 'draft', version = CASE WHEN p.status = 'approved' THEN version + 1 ELSE version END,
           updated_at = now(), updated_by = app_private.app_user_id()
     WHERE id = p.id RETURNING * INTO p;
  ELSE
    UPDATE public.app_mkt_plans SET updated_at = now(), updated_by = app_private.app_user_id() WHERE id = p.id RETURNING * INTO p;
  END IF;
  RETURN p;
END $$;

CREATE FUNCTION app_private.mkt_plan_editable(p_plan uuid, p_reopen boolean DEFAULT true) RETURNS public.app_mkt_plans
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_mkt_plans;
BEGIN
  PERFORM app_private.mkt_require('plans.manage');
  SELECT * INTO p FROM public.app_mkt_plans WHERE id = p_plan;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found: No such plan' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(p.mkt_client_id);
  RETURN app_private.mkt_plan_touch(p_plan, p_reopen);
END $$;

CREATE FUNCTION app_private.mkt_uuid(p jsonb, p_key text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := nullif(btrim(p->>p_key), '');
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'plan_invalid: % is not an id', p_key USING ERRCODE = 'WS422';
  END IF;
  RETURN v::uuid;
END $$;

CREATE FUNCTION app_private.mkt_amount(p jsonb, p_key text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := nullif(btrim(p->>p_key), '');
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~ '^[0-9]+(\.[0-9]{1,2})?$' OR v::numeric > 999999999999 THEN
    RAISE EXCEPTION 'plan_invalid: % must be an amount of zero or more', p_key USING ERRCODE = 'WS422';
  END IF;
  RETURN v::numeric;
END $$;

CREATE FUNCTION app_private.mkt_date(p jsonb, p_key text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := nullif(btrim(p->>p_key), '');
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'plan_invalid: % is not a date', p_key USING ERRCODE = 'WS422'; END IF;
  RETURN v::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'plan_invalid: % is not a date', p_key USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- reading plans
-- Every plan the caller sees that touches a period, with each one's money and the warnings among them, and the
-- latest changes. p_client null: «كل العملاء».
CREATE FUNCTION public.app_mkt_plans_list(p_client uuid DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL,
                                          p_project uuid DEFAULT NULL, p_archived boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE seen uuid[]; f date := coalesce(p_from, (date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh') - interval '2 months')::date);
  t date := coalesce(p_to, (date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh') + interval '10 months' - interval '1 day')::date);
BEGIN
  PERFORM app_private.mkt_require('plans.view');
  IF t < f OR t - f > 800 THEN RAISE EXCEPTION 'period_invalid: Choose up to two years' USING ERRCODE = 'WS422'; END IF;
  seen := app_private.mkt_visible_clients();
  IF p_client IS NOT NULL THEN
    PERFORM app_private.mkt_require_client(p_client);
    seen := ARRAY[p_client];
  END IF;
  RETURN jsonb_build_object('from', f, 'to', t,
    'plans', coalesce((SELECT jsonb_agg(app_private.mkt_plan_json(p) ORDER BY
        array_position(ARRAY['annual', 'launch', 'seasonal', 'monthly'], p.kind), p.starts_on, p.name)
      FROM public.app_mkt_plans p
     WHERE p.mkt_client_id = ANY (seen) AND p.starts_on <= t AND p.ends_on >= f
       AND (p_archived OR p.archived_at IS NULL)
       -- A monthly plan gathers every project's work, so it shows under any project.
       AND (p_project IS NULL OR p.kind = 'monthly' OR p.project_id = p_project OR p.project_ids ? p_project::text
            OR EXISTS (SELECT 1 FROM public.app_mkt_plan_shares s WHERE s.plan_id = p.id AND s.project_id = p_project))), '[]'::jsonb),
    'warnings', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(app_private.mkt_plan_warnings(seen)) x
                  WHERE p_project IS NULL OR x->>'project_id' IS NULL OR x->>'project_id' = p_project::text),
    'changes', coalesce((SELECT jsonb_agg(c ORDER BY (c->>'at') DESC) FROM (
        SELECT jsonb_build_object('id', ch.id, 'plan_id', ch.plan_id, 'plan_kind', p.kind, 'plan_name', p.name, 'month', p.month,
                 'kind', ch.kind, 'summary', ch.summary, 'reason', ch.reason, 'by_agent', ch.by_agent, 'by_user', ch.by_user,
                 'by_name', coalesce(u.name_ar, u.name_en), 'by_name_en', coalesce(u.name_en, u.name_ar), 'at', ch.at, 'version', ch.version) AS c
          FROM public.app_mkt_plan_changes ch JOIN public.app_mkt_plans p ON p.id = ch.plan_id
          LEFT JOIN public.users u ON u.id = ch.by_user
         WHERE p.mkt_client_id = ANY (seen) AND (p_project IS NULL OR p.project_id = p_project OR p.project_ids ? p_project::text)
         ORDER BY ch.at DESC LIMIT 12) z), '[]'::jsonb),
    'can', jsonb_build_object('manage', app_private.has('marketing', 'plans.manage'), 'budget', app_private.has('marketing', 'plans.budget'),
      'suggest', app_private.has('marketing', 'plans.suggest'), 'approve', app_private.has('marketing', 'plans.approve')));
END $$;

-- One plan in full. A monthly plan also gathers the month's work from every plan of its client.
CREATE FUNCTION public.app_mkt_plan_file(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_mkt_plans; out jsonb; gathered jsonb := NULL;
BEGIN
  PERFORM app_private.mkt_require('plans.view');
  SELECT * INTO p FROM public.app_mkt_plans WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found: No such plan' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(p.mkt_client_id);
  IF p.kind = 'monthly' THEN
    gathered := jsonb_build_object(
      -- Every line of any plan of this client dated in the month.
      'items', coalesce((SELECT jsonb_agg(j || jsonb_build_object('plan_kind', o.kind, 'plan_name', o.name, 'plan_month', o.month) ORDER BY j->>'starts_on')
          FROM public.app_mkt_plans o JOIN public.app_mkt_plan_items i ON i.plan_id = o.id AND i.status <> 'cancelled'
          CROSS JOIN LATERAL app_private.mkt_plan_item_json(i) j
         WHERE o.mkt_client_id = p.mkt_client_id AND o.archived_at IS NULL AND i.content_id IS NULL AND i.campaign_id IS NULL
           AND (j->>'starts_on')::date <= p.ends_on AND coalesce(j->>'ends_on', j->>'starts_on')::date >= p.starts_on), '[]'::jsonb),
      -- Every post dated in the month, with the plan it belongs to (none: shown as not in a plan, to be attached).
      'posts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'project_id', c.project_id,
            'at', c.target_publish_at, 'platforms', c.organic_platforms, 'plan_id', c.mkt_plan_id, 'plan_kind', o.kind,
            'plan_name', o.name, 'plan_month', o.month, 'purpose', c.purpose) ORDER BY c.target_publish_at)
          FROM public.mos_content c LEFT JOIN public.app_mkt_plans o ON o.id = c.mkt_plan_id
         WHERE c.mkt_client_id = p.mkt_client_id AND c.archived_at IS NULL AND c.rejected_at IS NULL
           AND (c.target_publish_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN p.starts_on AND p.ends_on), '[]'::jsonb),
      -- Every campaign running in the month; its budget stays on its own plan.
      'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'project_id', c.project_id,
            'starts_on', c.starts_on, 'ends_on', c.ends_on, 'budget', app_private.mkt_campaign_budget(c), 'status', c.status,
            'plan_id', c.mkt_plan_id, 'plan_kind', o.kind, 'plan_name', o.name, 'plan_month', o.month,
            -- The part of its budget that falls in this month, by its days.
            'month_share', CASE WHEN app_private.mkt_campaign_budget(c) IS NOT NULL AND c.starts_on IS NOT NULL AND c.ends_on IS NOT NULL
              THEN round(app_private.mkt_campaign_budget(c) * ((least(c.ends_on, p.ends_on) - greatest(c.starts_on, p.starts_on) + 1)::numeric
                                           / (c.ends_on - c.starts_on + 1)), 2) END) ORDER BY c.starts_on)
          FROM public.mos_campaigns c LEFT JOIN public.app_mkt_plans o ON o.id = c.mkt_plan_id
         WHERE c.mkt_client_id = p.mkt_client_id AND c.archived_at IS NULL
           AND coalesce(c.starts_on, p.ends_on) <= p.ends_on AND coalesce(c.ends_on, c.starts_on, p.starts_on) >= p.starts_on
           AND (c.starts_on IS NOT NULL OR c.ends_on IS NOT NULL)), '[]'::jsonb),
      -- What was spent in the month, from the campaigns' daily figures; null when nothing was recorded.
      'spent', (SELECT sum(d.spend) FROM public.mos_execution_daily d
                  JOIN public.mos_campaign_executions e ON e.id = d.execution_id
                  JOIN public.mos_campaigns c ON c.id = e.campaign_id AND c.mkt_client_id = p.mkt_client_id
                 WHERE d.day BETWEEN p.starts_on AND p.ends_on AND d.spend IS NOT NULL),
      -- Posts that went out in the month, per platform, against the cadence.
      'published', (SELECT coalesce(jsonb_object_agg(platform, n), '{}'::jsonb) FROM (
          SELECT x.platform, count(*) AS n FROM public.mos_publications x JOIN public.mos_content c ON c.id = x.content_id
           WHERE c.mkt_client_id = p.mkt_client_id AND x.status = 'published'
             AND (coalesce(x.published_at, x.scheduled_at) AT TIME ZONE 'Asia/Riyadh')::date BETWEEN p.starts_on AND p.ends_on
           GROUP BY x.platform) z));
  END IF;
  out := app_private.mkt_plan_json(p) || jsonb_build_object(
    'stages', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.ord) FROM public.app_mkt_plan_stages s WHERE s.plan_id = p.id), '[]'::jsonb),
    'shares', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('project_name', app_private.mkt_project_name(s.project_id))
                          ORDER BY s.project_id NULLS LAST) FROM public.app_mkt_plan_shares s WHERE s.plan_id = p.id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(app_private.mkt_plan_item_json(i) ORDER BY i.starts_on NULLS LAST, i.created_at)
                         FROM public.app_mkt_plan_items i WHERE i.plan_id = p.id), '[]'::jsonb),
    'posts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'at', c.target_publish_at,
                          'project_id', c.project_id, 'platforms', c.organic_platforms) ORDER BY c.target_publish_at NULLS LAST)
                         FROM public.mos_content c WHERE c.mkt_plan_id = p.id AND c.archived_at IS NULL), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
                          'budget', app_private.mkt_campaign_budget(c), 'status', c.status, 'project_id', c.project_id,
                          'spent', app_private.mkt_campaign_spent(c.id)) ORDER BY c.starts_on NULLS LAST)
                         FROM public.mos_campaigns c WHERE c.mkt_plan_id = p.id AND c.archived_at IS NULL), '[]'::jsonb),
    'children', coalesce((SELECT jsonb_agg(app_private.mkt_plan_json(ch) ORDER BY ch.starts_on)
                            FROM public.app_mkt_plans ch WHERE ch.parent_id = p.id AND ch.archived_at IS NULL), '[]'::jsonb),
    'parent', (SELECT jsonb_build_object('id', a.id, 'name', a.name, 'budget', a.budget) FROM public.app_mkt_plans a WHERE a.id = p.parent_id),
    'changes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ch.id, 'version', ch.version, 'kind', ch.kind, 'summary', ch.summary,
                           'reason', ch.reason, 'by_agent', ch.by_agent, 'by_name', coalesce(u.name_ar, u.name_en),
                           'by_name_en', coalesce(u.name_en, u.name_ar), 'at', ch.at, 'has_snapshot', ch.snapshot IS NOT NULL) ORDER BY ch.at DESC)
                           FROM public.app_mkt_plan_changes ch LEFT JOIN public.users u ON u.id = ch.by_user WHERE ch.plan_id = p.id), '[]'::jsonb),
    'warnings', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(app_private.mkt_plan_warnings(ARRAY[p.mkt_client_id])) x
                  WHERE x->>'plan_id' = p.id::text OR x->>'other_id' = p.id::text),
    'gathered', gathered,
    -- Posts made in one go for this plan (the batch planner), each one undone only while its posts are unstarted.
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'starts_on', b.starts_on, 'ends_on', b.ends_on,
                           'created_at', b.created_at) ORDER BY b.created_at DESC)
                           FROM public.app_content_batches b WHERE b.mkt_plan_id = p.id), '[]'::jsonb),
    'can', jsonb_build_object('manage', app_private.has('marketing', 'plans.manage'), 'budget', app_private.has('marketing', 'plans.budget'),
      'suggest', app_private.has('marketing', 'plans.suggest'), 'approve', app_private.has('marketing', 'plans.approve')));
  RETURN out;
END $$;

-- A version's snapshot, to compare with the plan as it is.
CREATE FUNCTION public.app_mkt_plan_version(p_change uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ch public.app_mkt_plan_changes; cid uuid;
BEGIN
  PERFORM app_private.mkt_require('plans.view');
  SELECT * INTO ch FROM public.app_mkt_plan_changes WHERE id = p_change;
  IF NOT FOUND OR ch.snapshot IS NULL THEN RAISE EXCEPTION 'plan_not_found: No such version' USING ERRCODE = 'WS404'; END IF;
  SELECT mkt_client_id INTO cid FROM public.app_mkt_plans WHERE id = ch.plan_id;
  PERFORM app_private.mkt_require_client(cid);
  RETURN jsonb_build_object('version', ch.version, 'kind', ch.kind, 'at', ch.at, 'snapshot', ch.snapshot);
END $$;

-- ---------------------------------------------------------------- changing plans
-- Make or change a plan. p: {id?, kind, name, starts_on, ends_on, month, parent_id, project_id, project_ids, goal,
-- budget, idea, cadence, themes, client_id?, identity_id?, reason}. A budget needs plans.budget.
CREATE FUNCTION public.app_mkt_plan_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('plans.manage'); pl public.app_mkt_plans; plan_ref uuid := app_private.mkt_uuid(p, 'id');
  k text; m date; s date; e date; b numeric := app_private.mkt_amount(p, 'budget'); par public.app_mkt_plans;
  client uuid; ident uuid; nm text := nullif(btrim(p->>'name'), ''); what text[] := '{}';
BEGIN
  IF plan_ref IS NOT NULL THEN
    pl := app_private.mkt_plan_editable(plan_ref);
    k := pl.kind;
  ELSE
    k := p->>'kind';
    IF k IS NULL OR k NOT IN ('annual', 'launch', 'seasonal', 'monthly') THEN
      RAISE EXCEPTION 'plan_invalid: kind' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  m := CASE WHEN k = 'monthly' THEN date_trunc('month', coalesce(app_private.mkt_date(p, 'month'), pl.month))::date END;
  s := CASE WHEN k = 'monthly' THEN m ELSE coalesce(app_private.mkt_date(p, 'starts_on'), pl.starts_on) END;
  e := CASE WHEN k = 'monthly' THEN (m + interval '1 month' - interval '1 day')::date ELSE coalesce(app_private.mkt_date(p, 'ends_on'), pl.ends_on) END;
  IF s IS NULL OR e IS NULL THEN RAISE EXCEPTION 'plan_invalid: dates' USING ERRCODE = 'WS422'; END IF;
  IF e < s THEN RAISE EXCEPTION 'plan_invalid: ends_before_start' USING ERRCODE = 'WS422'; END IF;
  IF e - s > 400 THEN RAISE EXCEPTION 'plan_invalid: too_long' USING ERRCODE = 'WS422'; END IF;
  IF k <> 'monthly' AND coalesce(nm, pl.name) IS NULL THEN RAISE EXCEPTION 'plan_invalid: name' USING ERRCODE = 'WS422'; END IF;
  IF k = 'launch' AND coalesce(app_private.mkt_uuid(p, 'project_id'), pl.project_id) IS NULL THEN
    RAISE EXCEPTION 'plan_invalid: project_id' USING ERRCODE = 'WS422';
  END IF;
  IF p ? 'budget' AND b IS DISTINCT FROM pl.budget AND NOT app_private.has('marketing', 'plans.budget') THEN
    RAISE EXCEPTION 'permission_required: plans.budget' USING ERRCODE = 'WS403';
  END IF;
  IF p ? 'parent_id' AND app_private.mkt_uuid(p, 'parent_id') IS NOT NULL THEN
    SELECT * INTO par FROM public.app_mkt_plans WHERE id = app_private.mkt_uuid(p, 'parent_id') AND archived_at IS NULL;
    IF NOT FOUND OR par.kind <> 'annual' OR k = 'annual' THEN
      RAISE EXCEPTION 'plan_invalid: parent_id' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'project_ids' AND jsonb_typeof(p->'project_ids') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'plan_invalid: project_ids' USING ERRCODE = 'WS422';
  END IF;
  IF plan_ref IS NULL THEN
    client := coalesce(app_private.mkt_uuid(p, 'client_id'), CASE WHEN k = 'launch' THEN app_private.mkt_project_client(app_private.mkt_uuid(p, 'project_id')) END,
                       app_private.mkt_default_client());
    PERFORM app_private.mkt_require_client(client);
    ident := coalesce(app_private.mkt_uuid(p, 'identity_id'), CASE WHEN client = app_private.mkt_default_client() THEN app_private.mkt_default_identity()
                                                                   ELSE app_private.mkt_main_identity(client) END);
    IF k = 'monthly' AND EXISTS (SELECT 1 FROM public.app_mkt_plans x WHERE x.kind = 'monthly' AND x.mkt_client_id = client AND x.month = m AND x.archived_at IS NULL) THEN
      RAISE EXCEPTION 'plan_month_taken: This month already has its plan' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_mkt_plans(kind, name, starts_on, ends_on, month, parent_id, project_id, project_ids, goal, budget, idea,
                                     cadence, themes, created_by, updated_by, mkt_client_id, mkt_identity_id)
    VALUES (k, CASE WHEN k = 'monthly' THEN nm ELSE nm END, s, e, m, par.id, app_private.mkt_uuid(p, 'project_id'),
            coalesce(p->'project_ids', '[]'::jsonb), coalesce(p->'goal', '{}'::jsonb), b, nullif(btrim(p->>'idea'), ''),
            coalesce(p->'cadence', '{}'::jsonb), coalesce(p->'themes', '[]'::jsonb), me, me, client, ident)
    RETURNING * INTO pl;
    PERFORM app_private.mkt_plan_log(pl.id, 'created', 'created', p->>'reason');
  ELSE
    IF s <> pl.starts_on OR e <> pl.ends_on THEN what := what || 'dates'::text; END IF;
    IF p ? 'budget' AND b IS DISTINCT FROM pl.budget THEN what := what || 'budget'::text; END IF;
    IF p ? 'goal' AND p->'goal' IS DISTINCT FROM pl.goal THEN what := what || 'goal'::text; END IF;
    IF nm IS DISTINCT FROM pl.name AND p ? 'name' THEN what := what || 'name'::text; END IF;
    IF (p ? 'idea' AND nullif(btrim(p->>'idea'), '') IS DISTINCT FROM pl.idea) OR (p ? 'cadence' AND p->'cadence' IS DISTINCT FROM pl.cadence)
       OR (p ? 'themes' AND p->'themes' IS DISTINCT FROM pl.themes) THEN what := what || 'content'::text; END IF;
    IF p ? 'parent_id' AND par.id IS DISTINCT FROM pl.parent_id THEN what := what || 'parent'::text; END IF;
    IF (p ? 'project_id' AND app_private.mkt_uuid(p, 'project_id') IS DISTINCT FROM pl.project_id)
       OR (p ? 'project_ids' AND p->'project_ids' IS DISTINCT FROM pl.project_ids) THEN what := what || 'projects'::text; END IF;
    UPDATE public.app_mkt_plans SET
      name = CASE WHEN p ? 'name' THEN nm ELSE name END, starts_on = s, ends_on = e, month = m,
      parent_id = CASE WHEN p ? 'parent_id' THEN par.id ELSE parent_id END,
      project_id = CASE WHEN p ? 'project_id' THEN app_private.mkt_uuid(p, 'project_id') ELSE project_id END,
      project_ids = CASE WHEN p ? 'project_ids' THEN p->'project_ids' ELSE project_ids END,
      goal = CASE WHEN p ? 'goal' THEN p->'goal' ELSE goal END,
      budget = CASE WHEN p ? 'budget' THEN b ELSE budget END,
      idea = CASE WHEN p ? 'idea' THEN nullif(btrim(p->>'idea'), '') ELSE idea END,
      cadence = CASE WHEN p ? 'cadence' THEN p->'cadence' ELSE cadence END,
      themes = CASE WHEN p ? 'themes' THEN p->'themes' ELSE themes END,
      updated_at = now(), updated_by = me
    WHERE id = pl.id RETURNING * INTO pl;
    IF cardinality(what) > 0 THEN PERFORM app_private.mkt_plan_log(pl.id, 'edited', array_to_string(what, ','), p->>'reason'); END IF;
  END IF;
  RETURN app_private.mkt_plan_json(pl);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'plan_invalid: %', SQLERRM USING ERRCODE = 'WS422';
END $$;

-- Move a plan to new dates, its stages and its own lines with it (the agent's suggested date, or by hand).
CREATE FUNCTION public.app_mkt_plan_move(p_id uuid, p_starts_on date, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans; delta int;
BEGIN
  pl := app_private.mkt_plan_editable(p_id);
  IF pl.kind = 'monthly' THEN RAISE EXCEPTION 'plan_invalid: a monthly plan keeps its month' USING ERRCODE = 'WS422'; END IF;
  IF p_starts_on IS NULL THEN RAISE EXCEPTION 'plan_invalid: dates' USING ERRCODE = 'WS422'; END IF;
  delta := p_starts_on - pl.starts_on;
  IF delta = 0 THEN RETURN app_private.mkt_plan_json(pl); END IF;
  UPDATE public.app_mkt_plans SET starts_on = starts_on + delta, ends_on = ends_on + delta, updated_at = now() WHERE id = pl.id RETURNING * INTO pl;
  UPDATE public.app_mkt_plan_stages SET starts_on = starts_on + delta, ends_on = ends_on + delta WHERE plan_id = pl.id;
  UPDATE public.app_mkt_plan_items SET starts_on = starts_on + delta, ends_on = ends_on + delta, updated_at = now()
   WHERE plan_id = pl.id AND content_id IS NULL AND campaign_id IS NULL AND starts_on IS NOT NULL;
  PERFORM app_private.mkt_plan_log(pl.id, 'moved', 'dates:' || delta, p_reason);
  RETURN app_private.mkt_plan_json(pl);
END $$;

CREATE FUNCTION public.app_mkt_plan_archive(p_id uuid, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans;
BEGIN
  pl := app_private.mkt_plan_editable(p_id);
  UPDATE public.app_mkt_plans SET status = 'archived', archived_at = now() WHERE id = pl.id RETURNING * INTO pl;
  -- Its posts and campaigns stay; they simply no longer belong to a plan.
  UPDATE public.mos_content SET mkt_plan_id = NULL WHERE mkt_plan_id = pl.id;
  UPDATE public.mos_campaigns SET mkt_plan_id = NULL WHERE mkt_plan_id = pl.id;
  -- Its lines pointing at a post or campaign go with them, so another plan can take them.
  DELETE FROM public.app_mkt_plan_items WHERE plan_id = pl.id AND (content_id IS NOT NULL OR campaign_id IS NOT NULL);
  UPDATE public.app_mkt_plans SET parent_id = NULL WHERE parent_id = pl.id;
  PERFORM app_private.mkt_plan_log(pl.id, 'archived', 'archived', p_reason);
  RETURN app_private.mkt_plan_json(pl);
END $$;

-- Stages: p {id?, plan_id, ord, name, starts_on, ends_on, purpose, budget, delete?}.
CREATE FUNCTION public.app_mkt_plan_stage_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans; st public.app_mkt_plan_stages; sid uuid := app_private.mkt_uuid(p, 'id');
  pid uuid := app_private.mkt_uuid(p, 'plan_id'); b numeric := app_private.mkt_amount(p, 'budget');
BEGIN
  IF sid IS NOT NULL THEN SELECT * INTO st FROM public.app_mkt_plan_stages WHERE id = sid; pid := st.plan_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found: No such stage' USING ERRCODE = 'WS404'; END IF;
  END IF;
  pl := app_private.mkt_plan_editable(pid);
  IF p ? 'budget' AND b IS DISTINCT FROM st.budget AND NOT app_private.has('marketing', 'plans.budget') THEN
    RAISE EXCEPTION 'permission_required: plans.budget' USING ERRCODE = 'WS403';
  END IF;
  IF coalesce((p->>'delete')::boolean, false) THEN
    DELETE FROM public.app_mkt_plan_stages WHERE id = sid;
    PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'stage_removed:' || st.name, p->>'reason');
    RETURN jsonb_build_object('deleted', sid);
  END IF;
  IF sid IS NULL THEN
    INSERT INTO public.app_mkt_plan_stages(plan_id, ord, name, starts_on, ends_on, purpose, budget)
    VALUES (pl.id, coalesce((p->>'ord')::int, (SELECT coalesce(max(ord), 0) + 1 FROM public.app_mkt_plan_stages WHERE plan_id = pl.id)),
            btrim(p->>'name'), app_private.mkt_date(p, 'starts_on'), app_private.mkt_date(p, 'ends_on'), nullif(btrim(p->>'purpose'), ''), b)
    RETURNING * INTO st;
  ELSE
    UPDATE public.app_mkt_plan_stages SET ord = coalesce((p->>'ord')::int, ord), name = coalesce(btrim(p->>'name'), name),
      starts_on = coalesce(app_private.mkt_date(p, 'starts_on'), starts_on), ends_on = coalesce(app_private.mkt_date(p, 'ends_on'), ends_on),
      purpose = CASE WHEN p ? 'purpose' THEN nullif(btrim(p->>'purpose'), '') ELSE purpose END,
      budget = CASE WHEN p ? 'budget' THEN b ELSE budget END
    WHERE id = sid RETURNING * INTO st;
  END IF;
  PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'stage:' || st.name, p->>'reason');
  RETURN to_jsonb(st);
EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE EXCEPTION 'plan_invalid: stage' USING ERRCODE = 'WS422';
END $$;

-- Shares: p {plan_id, project_id (null = the company), role, budget, delete?}.
CREATE FUNCTION public.app_mkt_plan_share_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans; sh public.app_mkt_plan_shares; proj uuid := app_private.mkt_uuid(p, 'project_id');
  b numeric := app_private.mkt_amount(p, 'budget');
BEGIN
  pl := app_private.mkt_plan_editable(app_private.mkt_uuid(p, 'plan_id'));
  SELECT * INTO sh FROM public.app_mkt_plan_shares WHERE plan_id = pl.id AND project_id IS NOT DISTINCT FROM proj;
  -- Money changes only with plans.budget: setting a budget, changing one, or removing a share that holds one.
  IF ((p ? 'budget' AND b IS DISTINCT FROM sh.budget)
      OR (coalesce((p->>'delete')::boolean, false) AND sh.budget IS NOT NULL))
     AND NOT app_private.has('marketing', 'plans.budget') THEN
    RAISE EXCEPTION 'permission_required: plans.budget' USING ERRCODE = 'WS403';
  END IF;
  IF proj IS NOT NULL AND app_private.mkt_project_client(proj) <> pl.mkt_client_id THEN
    RAISE EXCEPTION 'mkt_client_mixed: project_id belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  IF coalesce((p->>'delete')::boolean, false) THEN
    DELETE FROM public.app_mkt_plan_shares WHERE plan_id = pl.id AND project_id IS NOT DISTINCT FROM proj;
    PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'share_removed', p->>'reason');
    RETURN jsonb_build_object('deleted', true);
  END IF;
  IF sh.plan_id IS NULL THEN
    INSERT INTO public.app_mkt_plan_shares(plan_id, project_id, role, budget) VALUES (pl.id, proj, nullif(btrim(p->>'role'), ''), b)
    RETURNING * INTO sh;
  ELSE
    UPDATE public.app_mkt_plan_shares SET role = CASE WHEN p ? 'role' THEN nullif(btrim(p->>'role'), '') ELSE role END,
           budget = CASE WHEN p ? 'budget' THEN b ELSE budget END
     WHERE plan_id = pl.id AND project_id IS NOT DISTINCT FROM proj RETURNING * INTO sh;
  END IF;
  PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'share', p->>'reason');
  RETURN to_jsonb(sh) || jsonb_build_object('project_name', app_private.mkt_project_name(proj));
END $$;

-- Lines: p {id?, plan_id, stage_id, kind, title, starts_on, ends_on, channels, budget, status, project_id,
-- content_id | campaign_id, note, move?, delete?}. Pointing at a post or a campaign moves it into this plan: it belongs
-- to one plan only, and a post or campaign already in another plan moves only with move=true.
CREATE FUNCTION public.app_mkt_plan_item_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans; it public.app_mkt_plan_items; iid uuid := app_private.mkt_uuid(p, 'id');
  pid uuid := app_private.mkt_uuid(p, 'plan_id'); cid uuid := app_private.mkt_uuid(p, 'content_id');
  gid uuid := app_private.mkt_uuid(p, 'campaign_id'); b numeric := app_private.mkt_amount(p, 'budget');
  other uuid; owner uuid; proj uuid := app_private.mkt_uuid(p, 'project_id'); stg uuid := app_private.mkt_uuid(p, 'stage_id');
  me uuid := app_private.app_user_id(); reopen boolean;
BEGIN
  IF iid IS NOT NULL THEN
    SELECT * INTO it FROM public.app_mkt_plan_items WHERE id = iid;
    IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found: No such line' USING ERRCODE = 'WS404'; END IF;
    pid := it.plan_id;
    IF NOT p ? 'content_id' THEN cid := it.content_id; END IF;
    IF NOT p ? 'campaign_id' THEN gid := it.campaign_id; END IF;
  END IF;
  -- Money or dates are what was approved; a line's progress, note or a post joining is the plan's work. A line linked to a
  -- post or campaign keeps no dates of its own (they are the post's or campaign's), so only an unlinked line's dates count.
  reopen := CASE
    WHEN coalesce((p->>'delete')::boolean, false) THEN it.budget IS NOT NULL OR it.campaign_id IS NOT NULL
    WHEN iid IS NULL THEN b IS NOT NULL OR gid IS NOT NULL
      OR (cid IS NULL AND (app_private.mkt_date(p, 'starts_on') IS NOT NULL OR app_private.mkt_date(p, 'ends_on') IS NOT NULL))
    ELSE (p ? 'budget' AND b IS DISTINCT FROM it.budget) OR gid IS DISTINCT FROM it.campaign_id
      OR (cid IS NULL AND gid IS NULL AND (
            (p ? 'starts_on' AND app_private.mkt_date(p, 'starts_on') IS DISTINCT FROM it.starts_on)
         OR (p ? 'ends_on' AND app_private.mkt_date(p, 'ends_on') IS DISTINCT FROM it.ends_on))) END;
  pl := app_private.mkt_plan_editable(pid, reopen);
  IF coalesce((p->>'delete')::boolean, false) THEN
    DELETE FROM public.app_mkt_plan_items WHERE id = iid;
    -- The post or campaign it pointed at leaves the plan with it.
    UPDATE public.mos_content SET mkt_plan_id = NULL WHERE id = it.content_id AND mkt_plan_id = pl.id;
    UPDATE public.mos_campaigns SET mkt_plan_id = NULL WHERE id = it.campaign_id AND mkt_plan_id = pl.id;
    PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'line_removed:' || it.title, p->>'reason');
    RETURN jsonb_build_object('deleted', iid);
  END IF;
  IF b IS NOT NULL AND b IS DISTINCT FROM it.budget AND NOT app_private.has('marketing', 'plans.budget') THEN
    RAISE EXCEPTION 'permission_required: plans.budget' USING ERRCODE = 'WS403';
  END IF;
  IF gid IS NOT NULL AND b IS NOT NULL THEN
    RAISE EXCEPTION 'plan_budget_twice: A campaign''s budget is set on the campaign' USING ERRCODE = 'WS422';
  END IF;
  IF stg IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_mkt_plan_stages s WHERE s.id = stg AND s.plan_id = pl.id) THEN
    RAISE EXCEPTION 'plan_invalid: stage_id' USING ERRCODE = 'WS422';
  END IF;
  IF proj IS NOT NULL AND app_private.mkt_project_client(proj) <> pl.mkt_client_id THEN
    RAISE EXCEPTION 'mkt_client_mixed: project_id belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  -- The post or campaign: this client's, and in no other plan unless moved on purpose.
  IF cid IS NOT NULL THEN
    SELECT mkt_client_id, mkt_plan_id INTO owner, other FROM public.mos_content WHERE id = cid;
    IF owner IS NULL THEN RAISE EXCEPTION 'content_not_found: No such post' USING ERRCODE = 'WS404'; END IF;
  ELSIF gid IS NOT NULL THEN
    SELECT mkt_client_id, mkt_plan_id INTO owner, other FROM public.mos_campaigns WHERE id = gid;
    IF owner IS NULL THEN RAISE EXCEPTION 'campaign_not_found: No such campaign' USING ERRCODE = 'WS404'; END IF;
  END IF;
  IF owner IS NOT NULL AND owner <> pl.mkt_client_id THEN
    RAISE EXCEPTION 'mkt_client_mixed: It belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  IF other IS NOT NULL AND other <> pl.id AND NOT coalesce((p->>'move')::boolean, false) THEN
    RAISE EXCEPTION 'plan_already: It belongs to another plan' USING ERRCODE = 'WS409';
  END IF;
  IF other IS NOT NULL AND other <> pl.id THEN
    -- Leaving its old plan, its line there goes too, and that plan records why.
    DELETE FROM public.app_mkt_plan_items WHERE (content_id = cid OR campaign_id = gid) AND plan_id = other;
    PERFORM app_private.mkt_plan_log(other, 'edited', 'moved_out', p->>'reason');
  END IF;
  -- A line left for it in an archived plan (made before archiving freed lines) does not hold it.
  DELETE FROM public.app_mkt_plan_items i USING public.app_mkt_plans x
   WHERE x.id = i.plan_id AND x.archived_at IS NOT NULL AND (i.content_id = cid OR i.campaign_id = gid);
  IF iid IS NULL THEN
    INSERT INTO public.app_mkt_plan_items(plan_id, stage_id, kind, title, starts_on, ends_on, channels, budget, status, project_id,
                                          content_id, campaign_id, note, created_by)
    VALUES (pl.id, stg, coalesce(p->>'kind', CASE WHEN cid IS NOT NULL THEN 'post' WHEN gid IS NOT NULL THEN 'campaign' ELSE 'other' END),
            coalesce(nullif(btrim(p->>'title'), ''), (SELECT title FROM public.mos_content WHERE id = cid), (SELECT name FROM public.mos_campaigns WHERE id = gid)),
            CASE WHEN cid IS NULL AND gid IS NULL THEN app_private.mkt_date(p, 'starts_on') END,
            CASE WHEN cid IS NULL AND gid IS NULL THEN app_private.mkt_date(p, 'ends_on') END,
            coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p->'channels', '[]'::jsonb))), '{}'), b,
            coalesce(p->>'status', 'planned'), proj, cid, gid, nullif(btrim(p->>'note'), ''), me)
    RETURNING * INTO it;
  ELSE
    UPDATE public.app_mkt_plan_items SET stage_id = CASE WHEN p ? 'stage_id' THEN stg ELSE stage_id END,
      kind = coalesce(p->>'kind', kind), title = coalesce(nullif(btrim(p->>'title'), ''), title),
      starts_on = CASE WHEN cid IS NOT NULL OR gid IS NOT NULL THEN NULL WHEN p ? 'starts_on' THEN app_private.mkt_date(p, 'starts_on') ELSE starts_on END,
      ends_on = CASE WHEN cid IS NOT NULL OR gid IS NOT NULL THEN NULL WHEN p ? 'ends_on' THEN app_private.mkt_date(p, 'ends_on') ELSE ends_on END,
      channels = CASE WHEN p ? 'channels' THEN coalesce(ARRAY(SELECT jsonb_array_elements_text(p->'channels')), '{}') ELSE channels END,
      budget = CASE WHEN gid IS NOT NULL THEN NULL WHEN p ? 'budget' THEN b ELSE budget END,
      status = coalesce(p->>'status', status), project_id = CASE WHEN p ? 'project_id' THEN proj ELSE project_id END,
      content_id = cid, campaign_id = gid, note = CASE WHEN p ? 'note' THEN nullif(btrim(p->>'note'), '') ELSE note END, updated_at = now()
    WHERE id = iid RETURNING * INTO it;
  END IF;
  IF cid IS NOT NULL THEN UPDATE public.mos_content SET mkt_plan_id = pl.id WHERE id = cid AND mkt_plan_id IS DISTINCT FROM pl.id; END IF;
  IF gid IS NOT NULL THEN UPDATE public.mos_campaigns SET mkt_plan_id = pl.id WHERE id = gid AND mkt_plan_id IS DISTINCT FROM pl.id; END IF;
  PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'line:' || it.title, p->>'reason');
  RETURN app_private.mkt_plan_item_json(it);
EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE EXCEPTION 'plan_invalid: line' USING ERRCODE = 'WS422';
WHEN unique_violation THEN
  RAISE EXCEPTION 'plan_already: It belongs to another plan' USING ERRCODE = 'WS409';
END $$;

-- Gather posts into a plan without a line each (a monthly plan's regular content, a batch's posts): p {plan_id,
-- content_ids[], batch_id?, move?}.
CREATE FUNCTION public.app_mkt_plan_attach(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans; ids uuid[]; bid uuid := app_private.mkt_uuid(p, 'batch_id'); n int; mv boolean := coalesce((p->>'move')::boolean, false);
BEGIN
  pl := app_private.mkt_plan_editable(app_private.mkt_uuid(p, 'plan_id'), false);
  ids := ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p->'content_ids', '[]'::jsonb)) x);
  -- Undo of a gather: the posts leave this plan and go back to none.
  IF coalesce((p->>'detach')::boolean, false) THEN
    UPDATE public.mos_content SET mkt_plan_id = NULL WHERE id = ANY (ids) AND mkt_plan_id = pl.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN PERFORM app_private.mkt_plan_log(pl.id, 'edited', 'content', p->>'reason'); END IF;
    RETURN jsonb_build_object('detached', n);
  END IF;
  IF bid IS NOT NULL THEN
    IF (SELECT mkt_client_id FROM public.app_content_batches WHERE id = bid) IS DISTINCT FROM pl.mkt_client_id THEN
      RAISE EXCEPTION 'mkt_client_mixed: The batch belongs to another client' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_content_batches SET mkt_plan_id = pl.id WHERE id = bid;
    ids := ids || ARRAY(SELECT c.id FROM public.mos_content c WHERE c.batch_id = bid);
  END IF;
  IF EXISTS (SELECT 1 FROM public.mos_content c WHERE c.id = ANY (ids) AND c.mkt_client_id <> pl.mkt_client_id) THEN
    RAISE EXCEPTION 'mkt_client_mixed: A post belongs to another client' USING ERRCODE = 'WS409';
  END IF;
  IF NOT mv AND EXISTS (SELECT 1 FROM public.mos_content c WHERE c.id = ANY (ids) AND c.mkt_plan_id IS NOT NULL AND c.mkt_plan_id <> pl.id) THEN
    RAISE EXCEPTION 'plan_already: A post belongs to another plan' USING ERRCODE = 'WS409';
  END IF;
  DELETE FROM public.app_mkt_plan_items WHERE content_id = ANY (ids) AND plan_id <> pl.id;
  UPDATE public.mos_content SET mkt_plan_id = pl.id WHERE id = ANY (ids) AND mkt_plan_id IS DISTINCT FROM pl.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN PERFORM app_private.mkt_plan_log(pl.id, 'gathered', 'posts:' || n, p->>'reason'); END IF;
  RETURN jsonb_build_object('attached', n);
END $$;

-- ---------------------------------------------------------------- approvals (one list for every kind of work)
-- The key that approves a kind of work where its client has no approval path.
CREATE FUNCTION app_private.mkt_decide_key(p_subject text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_subject WHEN 'plan' THEN 'plans.approve' WHEN 'content' THEN 'content.override'
    WHEN 'publishing' THEN 'publishing.publish' WHEN 'spend' THEN 'campaigns.activate' WHEN 'report' THEN 'content.override' END
$$;
-- The key that sends a kind of work for approval.
CREATE FUNCTION app_private.mkt_request_key(p_subject text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_subject WHEN 'plan' THEN 'plans.manage' WHEN 'content' THEN 'content.plan'
    WHEN 'publishing' THEN 'publishing.schedule' WHEN 'spend' THEN 'campaigns.manage' WHEN 'report' THEN 'performance.view' END
$$;

-- Who may ask for a kind of work to be approved. A campaign's budget is asked for from several places (an offline
-- campaign, the budget plan, a proposal the agent drafted at a person's request), so any of those keys sends it.
CREATE FUNCTION app_private.mkt_can_request(p_subject text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_subject = 'spend'
    THEN app_private.has('marketing', 'campaigns.manage') OR app_private.has('marketing', 'campaigns.offline')
      OR app_private.has('marketing', 'campaigns.budget_plan') OR app_private.has('marketing', 'campaigns.agent_request')
    ELSE app_private.has('marketing', app_private.mkt_request_key(p_subject)) END
$$;

CREATE FUNCTION app_private.mkt_has_path(p_client uuid, p_subject text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_mkt_approval_paths ap WHERE ap.client_id = p_client AND ap.subject = p_subject
                   AND jsonb_array_length(ap.steps) > 0)
$$;

-- Send work for approval. p {subject, subject_id, title, summary, scope[], excludes[], reason, amount, project_id, link,
-- by_agent}. A person needs the kind's sending key; by_agent only from the agent itself (the service role). A newer
-- request replaces a waiting one for the same work.
CREATE FUNCTION public.app_mkt_approval_request_open(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE subj text := p->>'subject'; sid uuid := app_private.mkt_uuid(p, 'subject_id'); cid uuid; r public.app_mkt_approval_requests;
  me uuid := app_private.app_user_id(); agent boolean := coalesce((p->>'by_agent')::boolean, false);
  old public.app_mkt_approval_requests; rnd int;
BEGIN
  IF subj IS NULL OR subj NOT IN ('plan', 'content', 'publishing', 'spend', 'report') OR sid IS NULL THEN
    RAISE EXCEPTION 'mkt_approval_subject: Unknown kind of work' USING ERRCODE = 'WS422';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    PERFORM app_private.mkt_require(NULL);
    IF NOT app_private.mkt_can_request(subj) THEN
      RAISE EXCEPTION 'access_denied: %', app_private.mkt_request_key(subj) USING ERRCODE = 'WS403';
    END IF;
    IF agent THEN RAISE EXCEPTION 'access_denied: Only the agent sends as the agent' USING ERRCODE = 'WS403'; END IF;
  END IF;
  cid := app_private.mkt_subject_client(subj, sid);
  IF cid IS NULL THEN RAISE EXCEPTION 'mkt_approval_missing: Nothing to approve' USING ERRCODE = 'WS404'; END IF;
  IF auth.uid() IS NOT NULL THEN PERFORM app_private.mkt_require_client(cid); END IF;
  IF nullif(btrim(p->>'title'), '') IS NULL THEN RAISE EXCEPTION 'mkt_approval_title: A title is needed' USING ERRCODE = 'WS422'; END IF;
  -- A plan goes through app_mkt_plan_send, which marks it waiting and keeps the version sent.
  IF subj = 'plan' AND auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_mkt_plans WHERE id = sid) AND NOT coalesce(current_setting('app.mkt_plan_send', true), '') = 'on' THEN
    RAISE EXCEPTION 'plan_use_send: Send the plan from its page' USING ERRCODE = 'WS409';
  END IF;
  FOR old IN UPDATE public.app_mkt_approval_requests SET status = 'withdrawn', decided_at = now(), decided_by = me, decision_note = 'replaced'
   WHERE subject = subj AND subject_id = sid AND status = 'waiting' RETURNING * LOOP
    PERFORM app_private.mkt_request_decided(old);
  END LOOP;
  -- A new round on the client's path: no answer given to an earlier request counts for this one.
  rnd := 1 + greatest(coalesce((SELECT max(a.round) FROM public.app_mkt_approvals a WHERE a.subject = subj AND a.subject_id = sid), 0),
                      coalesce((SELECT max(q.round) FROM public.app_mkt_approval_requests q WHERE q.subject = subj AND q.subject_id = sid), 0),
                      (SELECT count(*) FROM public.app_mkt_approvals a WHERE a.subject = subj AND a.subject_id = sid AND a.decision = 'changes'));
  INSERT INTO public.app_mkt_approval_requests(subject, subject_id, title, summary, scope, excludes, reason, amount, project_id, link,
                                               by_agent, requested_by, mkt_client_id, mkt_identity_id, round)
  VALUES (subj, sid, btrim(p->>'title'), nullif(btrim(p->>'summary'), ''), coalesce(p->'scope', '[]'::jsonb), coalesce(p->'excludes', '[]'::jsonb),
          nullif(btrim(p->>'reason'), ''), app_private.mkt_amount(p, 'amount'), app_private.mkt_uuid(p, 'project_id'),
          nullif(btrim(p->>'link'), ''), agent, CASE WHEN agent THEN NULL ELSE me END, cid,
          CASE WHEN cid = app_private.mkt_default_client() THEN app_private.mkt_default_identity() ELSE app_private.mkt_main_identity(cid) END, rnd)
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- Where a request stands: its client's path (steps, next step, whether the caller answers it), or the kind's own key.
CREATE FUNCTION app_private.mkt_request_state(r public.app_mkt_approval_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st jsonb; steps jsonb := '[]'::jsonb; s jsonb;
BEGIN
  IF app_private.mkt_has_path(r.mkt_client_id, r.subject) THEN
    st := public.app_mkt_approval_state(r.subject, r.subject_id);
    FOR s IN SELECT jsonb_array_elements(st->'steps') LOOP
      steps := steps || jsonb_build_array(s || jsonb_build_object(
        'name', CASE s->>'who'
          WHEN 'role' THEN (SELECT coalesce(ro.name_ar, ro.name_en) FROM public.app_workspace_roles ro WHERE ro.id = (s->>'role_id')::uuid)
          WHEN 'person' THEN (SELECT coalesce(u.name_ar, u.name_en) FROM public.users u WHERE u.id = (s->>'user_id')::uuid)
          ELSE s->>'label' END,
        'name_en', CASE s->>'who'
          WHEN 'role' THEN (SELECT coalesce(ro.name_en, ro.name_ar) FROM public.app_workspace_roles ro WHERE ro.id = (s->>'role_id')::uuid)
          WHEN 'person' THEN (SELECT coalesce(u.name_en, u.name_ar) FROM public.users u WHERE u.id = (s->>'user_id')::uuid)
          ELSE s->>'label' END,
        'decided_by_name', (SELECT coalesce(u.name_ar, u.name_en) FROM public.users u WHERE u.id = (s->>'decided_by')::uuid)));
    END LOOP;
    RETURN jsonb_build_object('path', true, 'steps', steps, 'next_step', st->'next_step', 'round', st->'round',
      'can_decide', r.status = 'waiting' AND (st->>'can_decide')::boolean);
  END IF;
  RETURN jsonb_build_object('path', false, 'steps', '[]'::jsonb, 'key', app_private.mkt_decide_key(r.subject),
    'can_decide', r.status = 'waiting' AND (app_private.is_system_owner() OR app_private.has('marketing', app_private.mkt_decide_key(r.subject))));
END $$;

CREATE FUNCTION app_private.mkt_request_json(r public.app_mkt_approval_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT to_jsonb(r) || jsonb_build_object(
    'project_name', app_private.mkt_project_name(r.project_id),
    'requested_by_name', (SELECT coalesce(u.name_ar, u.name_en) FROM public.users u WHERE u.id = r.requested_by),
    'requested_by_name_en', (SELECT coalesce(u.name_en, u.name_ar) FROM public.users u WHERE u.id = r.requested_by),
    'decided_by_name', (SELECT coalesce(u.name_ar, u.name_en) FROM public.users u WHERE u.id = r.decided_by),
    'decided_by_name_en', (SELECT coalesce(u.name_en, u.name_ar) FROM public.users u WHERE u.id = r.decided_by),
    'state', app_private.mkt_request_state(r),
    'plan', CASE WHEN r.subject = 'plan' THEN (SELECT jsonb_build_object('kind', p.kind, 'name', p.name, 'month', p.month,
              'version', p.version, 'budget', p.budget, 'starts_on', p.starts_on, 'ends_on', p.ends_on)
              FROM public.app_mkt_plans p WHERE p.id = r.subject_id) END)
$$;

-- Approve, ask for changes or turn down. With a path, the client's next step answers; approved at its last step.
-- Without one, the kind's own key decides in one step. A plan follows its request.
-- Tells the area that owns the work how its request ended: an area defines
-- app_private.mkt_on_request_decided(p_request uuid, p_subject text, p_subject_id uuid, p_status text) in its own
-- migration (Campaigns for 'spend'), and it runs in the same transaction; until one exists nothing happens.
CREATE FUNCTION app_private.mkt_request_decided(r public.app_mkt_approval_requests) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF to_regprocedure('app_private.mkt_on_request_decided(uuid,text,uuid,text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.mkt_on_request_decided($1, $2, $3, $4)' USING r.id, r.subject, r.subject_id, r.status;
  END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_request_decided(public.app_mkt_approval_requests) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_mkt_approval_request_decide(p_id uuid, p_decision text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); r public.app_mkt_approval_requests; st jsonb; final text;
BEGIN
  IF p_decision NOT IN ('approved', 'changes', 'rejected') THEN
    RAISE EXCEPTION 'mkt_approval_decision: Approve, ask for changes or turn it down' USING ERRCODE = 'WS422';
  END IF;
  IF p_decision IN ('changes', 'rejected') AND coalesce(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'mkt_approval_note: Say why' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO r FROM public.app_mkt_approval_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'mkt_approval_missing: Nothing to approve' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  IF r.status <> 'waiting' THEN RAISE EXCEPTION 'mkt_approval_done: Nothing is waiting for approval' USING ERRCODE = 'WS409'; END IF;
  st := app_private.mkt_request_state(r);
  -- A path step names its own approver, who answers it with or without Home's list; without a path, the list's key too.
  IF NOT (st->>'path')::boolean AND NOT app_private.has('marketing', 'approvals.view') AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'permission_required: approvals.view' USING ERRCODE = 'WS403';
  END IF;
  IF NOT (st->>'can_decide')::boolean THEN
    RAISE EXCEPTION 'mkt_approval_not_yours: This step is someone else''s' USING ERRCODE = 'WS403';
  END IF;
  IF (st->>'path')::boolean AND p_decision <> 'rejected' THEN
    st := public.app_mkt_approval_decide(r.subject, r.subject_id, p_decision, p_note);
    final := CASE WHEN p_decision = 'changes' THEN 'changes' WHEN (st->>'done')::boolean THEN 'approved' END;
  ELSE
    final := p_decision;
  END IF;
  IF final IS NOT NULL THEN
    UPDATE public.app_mkt_approval_requests SET status = final, decided_by = me, decided_at = now(), decision_note = nullif(btrim(p_note), '')
     WHERE id = r.id RETURNING * INTO r;
    IF r.subject = 'plan' AND EXISTS (SELECT 1 FROM public.app_mkt_plans WHERE id = r.subject_id) THEN
      UPDATE public.app_mkt_plans SET status = CASE final WHEN 'approved' THEN 'approved' WHEN 'changes' THEN 'changes' ELSE 'draft' END,
             approved_version = CASE WHEN final = 'approved' THEN version ELSE approved_version END,
             approved_at = CASE WHEN final = 'approved' THEN now() ELSE approved_at END
       WHERE id = r.subject_id;
      PERFORM app_private.mkt_plan_log(r.subject_id, final, final, p_note, final = 'approved');
    END IF;
    PERFORM app_private.mkt_request_decided(r);
  END IF;
  RETURN app_private.mkt_request_json(r);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'mkt_approval_taken: Someone answered this step a moment ago' USING ERRCODE = 'WS409';
END $$;

CREATE FUNCTION public.app_mkt_approval_request_withdraw(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); r public.app_mkt_approval_requests;
BEGIN
  SELECT * INTO r FROM public.app_mkt_approval_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'mkt_approval_missing: Nothing to approve' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  IF r.status <> 'waiting' THEN RAISE EXCEPTION 'mkt_approval_done: Nothing is waiting for approval' USING ERRCODE = 'WS409'; END IF;
  -- Someone else's request is withdrawn only with the kind's main key (campaigns.manage for spend).
  IF r.requested_by IS DISTINCT FROM me AND NOT app_private.has('marketing', app_private.mkt_request_key(r.subject)) THEN
    RAISE EXCEPTION 'permission_required: %', app_private.mkt_request_key(r.subject) USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.app_mkt_approval_requests SET status = 'withdrawn', decided_by = me, decided_at = now() WHERE id = r.id RETURNING * INTO r;
  PERFORM app_private.mkt_request_decided(r);
  IF r.subject = 'plan' THEN
    UPDATE public.app_mkt_plans SET status = 'draft' WHERE id = r.subject_id AND status = 'pending';
    PERFORM app_private.mkt_plan_log(r.subject_id, 'edited', 'withdrawn', NULL);
  END IF;
  RETURN app_private.mkt_request_json(r);
END $$;

-- Send a plan for approval: its version is kept as sent.
CREATE FUNCTION public.app_mkt_plan_send(p_id uuid, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl public.app_mkt_plans; r jsonb; nm text;
BEGIN
  PERFORM app_private.mkt_require('plans.manage');
  SELECT * INTO pl FROM public.app_mkt_plans WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found: No such plan' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(pl.mkt_client_id);
  IF pl.archived_at IS NOT NULL THEN RAISE EXCEPTION 'plan_archived: This plan is archived' USING ERRCODE = 'WS409'; END IF;
  IF pl.status IN ('pending', 'approved') THEN RAISE EXCEPTION 'plan_sent: This version is already sent or approved' USING ERRCODE = 'WS409'; END IF;
  nm := coalesce(pl.name, to_char(pl.month, 'YYYY-MM'));
  PERFORM set_config('app.mkt_plan_send', 'on', true);
  r := public.app_mkt_approval_request_open(jsonb_build_object('subject', 'plan', 'subject_id', pl.id, 'title', nm,
         'summary', pl.kind, 'amount', pl.budget, 'project_id', pl.project_id, 'reason', nullif(btrim(p_note), ''),
         'link', '/m/plans/' || pl.id));
  PERFORM set_config('app.mkt_plan_send', '', true);
  UPDATE public.app_mkt_plans SET status = 'pending', updated_at = now() WHERE id = pl.id;
  PERFORM app_private.mkt_plan_log(pl.id, 'sent', 'sent', p_note, true);
  RETURN r;
END $$;

-- Home's one list: what waits on the caller, what they sent, and what was decided in the last 14 days.
CREATE FUNCTION public.app_mkt_approvals_inbox(p_client uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('approvals.view'); seen uuid[] := app_private.mkt_visible_clients(); waiting jsonb;
BEGIN
  IF p_client IS NOT NULL THEN PERFORM app_private.mkt_require_client(p_client); seen := ARRAY[p_client]; END IF;
  waiting := coalesce((SELECT jsonb_agg(app_private.mkt_request_json(r) ORDER BY r.requested_at)
                         FROM public.app_mkt_approval_requests r WHERE r.status = 'waiting' AND r.mkt_client_id = ANY (seen)), '[]'::jsonb);
  RETURN jsonb_build_object(
    'waiting', waiting,
    'decided', coalesce((SELECT jsonb_agg(app_private.mkt_request_json(r) ORDER BY r.decided_at DESC)
                           FROM public.app_mkt_approval_requests r
                          WHERE r.status IN ('approved', 'changes', 'rejected') AND r.decided_at > now() - interval '14 days'
                            AND r.mkt_client_id = ANY (seen)), '[]'::jsonb),
    'me', me);
END $$;

-- ---------------------------------------------------------------- the agent's log
-- The agent writes here in every area (service role only). p {client_id, area, outcome, summary_ar, summary_en, reason_ar,
-- reason_en, subject, subject_id, project_id, request_id, link}.
CREATE FUNCTION public.app_mkt_agent_note(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid := coalesce(app_private.mkt_uuid(p, 'client_id'), app_private.mkt_default_client()); l public.app_mkt_agent_log;
BEGIN
  INSERT INTO public.app_mkt_agent_log(area, outcome, summary_ar, summary_en, reason_ar, reason_en, subject, subject_id, project_id,
                                       request_id, link, mkt_client_id, mkt_identity_id)
  VALUES (p->>'area', p->>'outcome', btrim(p->>'summary_ar'), btrim(p->>'summary_en'), nullif(btrim(p->>'reason_ar'), ''),
          nullif(btrim(p->>'reason_en'), ''), nullif(p->>'subject', ''), app_private.mkt_uuid(p, 'subject_id'),
          app_private.mkt_uuid(p, 'project_id'), app_private.mkt_uuid(p, 'request_id'), nullif(btrim(p->>'link'), ''), cid,
          CASE WHEN cid = app_private.mkt_default_client() THEN app_private.mkt_default_identity() ELSE app_private.mkt_main_identity(cid) END)
  RETURNING * INTO l;
  RETURN to_jsonb(l);
EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE EXCEPTION 'agent_note_invalid: %', SQLERRM USING ERRCODE = 'WS422';
END $$;

CREATE FUNCTION public.app_mkt_agent_log_list(p_client uuid DEFAULT NULL, p_area text DEFAULT NULL, p_before timestamptz DEFAULT NULL,
                                              p_limit integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE seen uuid[]; lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
BEGIN
  PERFORM app_private.mkt_require('agent_log.view');
  seen := app_private.mkt_visible_clients();
  IF p_client IS NOT NULL THEN PERFORM app_private.mkt_require_client(p_client); seen := ARRAY[p_client]; END IF;
  RETURN jsonb_build_object('entries', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'at') DESC) FROM (
      SELECT to_jsonb(l) || jsonb_build_object('project_name', app_private.mkt_project_name(l.project_id),
               'request_status', (SELECT r.status FROM public.app_mkt_approval_requests r WHERE r.id = l.request_id)) AS x
        FROM public.app_mkt_agent_log l
       WHERE l.mkt_client_id = ANY (seen) AND (p_area IS NULL OR l.area = p_area) AND (p_before IS NULL OR l.at < p_before)
       ORDER BY l.at DESC LIMIT lim) z), '[]'::jsonb),
    'since_yesterday', (SELECT count(*) FROM public.app_mkt_agent_log l WHERE l.mkt_client_id = ANY (seen)
                          AND l.at >= ((date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') - interval '1 day') AT TIME ZONE 'Asia/Riyadh')));
END $$;

-- ---------------------------------------------------------------- the agent drafts a plan
-- From a kind, a goal, a budget and dates, the agent drafts stages, shares, cadence and themes, each with its reason, and
-- records it in its log. Nothing is sent or approved: the draft waits for a person. p {kind, name, starts_on, ends_on,
-- month, project_id, project_ids, goal, budget, parent_id, client_id}.
CREATE FUNCTION public.app_mkt_plan_suggest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pl jsonb; pid uuid; k text := p->>'kind'; s date; e date; len int; b numeric := app_private.mkt_amount(p, 'budget');
  projs uuid[]; n int; pr uuid; posts jsonb; plat text; per numeric; why_ar text; why_en text; cid uuid;
  stages jsonb := '[]'::jsonb; st jsonb; ord int := 0; d0 date; weeks numeric;
BEGIN
  PERFORM app_private.mkt_require('plans.suggest');
  PERFORM app_private.mkt_require('plans.manage');
  IF k IS NULL OR k NOT IN ('annual', 'launch', 'seasonal', 'monthly') THEN RAISE EXCEPTION 'plan_invalid: kind' USING ERRCODE = 'WS422'; END IF;
  -- Without plans.budget the draft carries no amounts.
  IF b IS NOT NULL AND NOT app_private.has('marketing', 'plans.budget') THEN b := NULL; END IF;
  pl := public.app_mkt_plan_save((p - 'budget') || jsonb_build_object('budget', b, 'reason', 'agent draft'));
  pid := (pl->>'id')::uuid;
  UPDATE public.app_mkt_plans SET drafted_by_agent = true WHERE id = pid;
  s := (pl->>'starts_on')::date; e := (pl->>'ends_on')::date; len := e - s + 1; cid := (pl->>'mkt_client_id')::uuid;

  IF k = 'launch' THEN
    -- Four stages over the period; the budget weighs on the opening and the steady sales.
    FOR st IN SELECT jsonb_array_elements('[["التشويق","Teaser",0.15,0.15,"قائمة اهتمام قبل الإعلان عن الأسعار"],
                                            ["الافتتاح","Opening",0.20,0.30,"حملة الإطلاق ويوم معاينة"],
                                            ["البيع المستمر","Steady sales",0.45,0.40,"حملات حسب الفئات الأعلى طلبًا والأكثر توفرًا"],
                                            ["الدفعة الأخيرة","Last units",0.20,0.15,"آخر الوحدات"]]'::jsonb) LOOP
      ord := ord + 1;
      d0 := s + floor(len * coalesce((SELECT sum((x->>2)::numeric) FROM jsonb_array_elements(stages) x), 0))::int;
      INSERT INTO public.app_mkt_plan_stages(plan_id, ord, name, starts_on, ends_on, purpose, budget)
      VALUES (pid, ord, st->>0, least(d0, e),
              CASE WHEN ord = 4 THEN e ELSE least(e, s + floor(len * (coalesce((SELECT sum((x->>2)::numeric) FROM jsonb_array_elements(stages) x), 0) + (st->>2)::numeric))::int - 1) END,
              st->>4, CASE WHEN b IS NOT NULL THEN round(b * (st->>3)::numeric, 0) END);
      stages := stages || jsonb_build_array(st);
    END LOOP;
    why_ar := 'هذه مسودة على قالب إطلاق معتاد، وليست مبنية على نتائج سابقة لهذا العميل: أربع مراحل، التشويق 15% من المدة والافتتاح 20% والبيع المستمر 45% والدفعة الأخيرة 20%، ومعظم الميزانية للافتتاح والبيع المستمر (30% و40%). عدّل المراحل والمبالغ بما تعرفه عن المشروع.';
    why_en := 'A draft on a common launch template, not built on this client''s past results: four stages, teaser 15% of the time, opening 20%, steady sales 45% and last units 20%, with most of the budget on the opening and steady sales (30% and 40%). Adjust the stages and amounts to what you know of the project.';
  ELSIF k = 'seasonal' OR k = 'annual' THEN
    -- Shares by project: the projects named, or every project the client markets; equal when nothing else is known.
    projs := ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p->'project_ids', '[]'::jsonb)) x);
    n := cardinality(projs);
    IF n > 0 THEN
      FOREACH pr IN ARRAY projs LOOP
        INSERT INTO public.app_mkt_plan_shares(plan_id, project_id, budget)
        VALUES (pid, pr, CASE WHEN b IS NOT NULL THEN round(b * (CASE WHEN k = 'annual' THEN 0.67 ELSE 0.85 END) / n, 0) END)
        ON CONFLICT DO NOTHING;
      END LOOP;
      INSERT INTO public.app_mkt_plan_shares(plan_id, project_id, role, budget)
      VALUES (pid, NULL, CASE WHEN k = 'annual' THEN 'فرص ومشاريع لاحقة' ELSE 'تهنئة ومحتوى مجتمعي باسم الشركة' END,
              CASE WHEN b IS NOT NULL THEN b - (SELECT coalesce(sum(budget), 0) FROM public.app_mkt_plan_shares WHERE plan_id = pid AND project_id IS NOT NULL) END);
    END IF;
    IF k = 'annual' THEN
      FOR ord IN 1..4 LOOP
        d0 := (date_trunc('quarter', s) + ((ord - 1) * interval '3 months'))::date;
        CONTINUE WHEN d0 > e;
        INSERT INTO public.app_mkt_plan_stages(plan_id, ord, name, starts_on, ends_on)
        VALUES (pid, ord, 'الربع ' || (ARRAY['الأول', 'الثاني', 'الثالث', 'الرابع'])[ord], greatest(d0, s),
                least((d0 + interval '3 months' - interval '1 day')::date, e));
      END LOOP;
      IF n > 0 THEN
        why_ar := 'هذه مسودة على قالب، وليست مبنية على نتائج سابقة: ثلثا الميزانية للمشاريع المختارة بالتساوي، والثلث للفرص والمشاريع اللاحقة، وأربعة أرباع للسنة. عدّل التوزيع بما تعرفه عن كل مشروع.';
        why_en := 'A draft on a template, not built on past results: two thirds of the budget shared equally between the chosen projects, a third kept for opportunities and later projects, and the year in four quarters. Adjust the split to what you know of each project.';
      ELSE
        why_ar := 'هذه مسودة على قالب: قسّم الوكيل السنة إلى أربعة أرباع، ولم يوزّع الميزانية لأنه لم تُختر مشاريع. أضف المشاريع وحصصها.';
        why_en := 'A draft on a template: the agent split the year into four quarters and shared no budget, because no projects were chosen. Add the projects and their shares.';
      END IF;
    ELSIF n > 0 THEN
      why_ar := 'هذه مسودة على قالب، وليست مبنية على نتائج سابقة: 85% من ميزانية الموسم للمشاريع المختارة بالتساوي، و15% لمحتوى الشركة في الموسم. غيّر دور كل مشروع ومخصصه حسب ما بقي من وحداته.';
      why_en := 'A draft on a template, not built on past results: 85% of the season''s budget shared equally between the chosen projects and 15% for the company''s own content in the season. Change each project''s role and share by the units it has left.';
    ELSE
      why_ar := 'هذه مسودة على قالب: لم تُختر مشاريع، فلم يوزّع الوكيل الميزانية. أضف المشاريع ودور كل منها في الموسم.';
      why_en := 'A draft on a template: no projects were chosen, so the agent shared no budget. Add the projects and each one''s part in the season.';
    END IF;
  ELSE
    -- Monthly: the cadence the client kept over the last 90 days per platform, or a light default, and four themes.
    SELECT coalesce(jsonb_object_agg(x.platform, ceil(x.n / (90 / 7.0))), '{}'::jsonb) INTO posts
      FROM (SELECT x.platform, count(*)::numeric AS n FROM public.mos_publications x JOIN public.mos_content c ON c.id = x.content_id
             WHERE c.mkt_client_id = cid AND x.status = 'published' AND coalesce(x.published_at, x.scheduled_at) > now() - interval '90 days'
             GROUP BY x.platform) x;
    IF posts = '{}'::jsonb THEN
      posts := '{"instagram": 3, "tiktok": 2, "snapchat": 2, "x": 2}'::jsonb;
      why_ar := 'لم يُنشر شيء في آخر 90 يومًا، فاقترح الوكيل وتيرة خفيفة يمكن الالتزام بها، وأربعة محاور ثابتة: التوعية والثقة والمعيشة والمجتمع.';
      why_en := 'Nothing was published in the last 90 days, so the agent suggests a light pace the team can keep, and four steady themes: awareness, trust, living and community.';
    ELSE
      why_ar := 'أبقى الوكيل وتيرة كل منصة كما نشرتم في آخر 90 يومًا، وأضاف أربعة محاور ثابتة: التوعية والثقة والمعيشة والمجتمع.';
      why_en := 'The agent kept each platform''s pace as you published over the last 90 days, and added four steady themes: awareness, trust, living and community.';
    END IF;
    UPDATE public.app_mkt_plans SET cadence = posts,
      themes = '[{"theme":"توعية","how_often":"أسبوعيًا","about":"أسئلة العملاء المتكررة قبل الشراء"},
                 {"theme":"ثقة","how_often":"مرتان في الشهر","about":"تقدم البناء بصور حقيقية"},
                 {"theme":"معيشة","how_often":"أسبوعيًا","about":"ركن واحد من البيت وطريقة استخدامه"},
                 {"theme":"مجتمع","how_often":"مرة في الشهر","about":"الحي وجيرانه، وقصص السكان بعد موافقتهم"}]'::jsonb
     WHERE id = pid;
  END IF;
  PERFORM app_private.mkt_plan_log(pid, 'suggested', 'agent_draft', why_ar, false, true);
  PERFORM public.app_mkt_agent_note(jsonb_build_object('client_id', cid, 'area', 'plans', 'outcome', 'done',
    'summary_ar', 'جهّز مسودة ' || CASE k WHEN 'annual' THEN 'خطة سنوية' WHEN 'launch' THEN 'خطة إطلاق' WHEN 'seasonal' THEN 'خطة موسمية' ELSE 'خطة شهرية' END
                  || coalesce(': ' || (pl->>'name'), ''),
    'summary_en', 'Drafted ' || CASE k WHEN 'annual' THEN 'an annual plan' WHEN 'launch' THEN 'a launch plan' WHEN 'seasonal' THEN 'a seasonal plan' ELSE 'a monthly plan' END
                  || coalesce(': ' || (pl->>'name'), ''),
    'reason_ar', why_ar, 'reason_en', why_en, 'subject', 'plan', 'subject_id', pid, 'project_id', pl->>'project_id',
    'link', '/m/plans/' || pid));
  RETURN public.app_mkt_plan_file(pid);
END $$;

-- The client's path counts a round per request: app_mkt_approval_state (20261217700000) takes the latest request's
-- round when it is later than the rounds its own change answers make. Edited in place so other areas' edits stay.
DO $round$
DECLARE def text; changed text;
BEGIN
  def := pg_get_functiondef('public.app_mkt_approval_state(text, uuid)'::regprocedure);
  IF position('app_mkt_approval_requests' IN def) = 0 THEN
    changed := replace(def, 'rnd := 1 + (SELECT count(*) FROM public.app_mkt_approvals a WHERE a.subject = p_subject AND a.subject_id = p_id AND a.decision = ''changes'');',
      'rnd := greatest(1 + (SELECT count(*) FROM public.app_mkt_approvals a WHERE a.subject = p_subject AND a.subject_id = p_id AND a.decision = ''changes''),
                   coalesce((SELECT max(q.round) FROM public.app_mkt_approval_requests q WHERE q.subject = p_subject AND q.subject_id = p_id), 0));');
    IF changed = def THEN RAISE EXCEPTION 'app_mkt_approval_state changed shape; add the request round by hand'; END IF;
    EXECUTE changed;
  END IF;
END $round$;

-- ---------------------------------------------------------------- the old batches join monthly plans
-- Each client's posts made by a batch join the monthly plan of the month they are dated in (the batch's first day when
-- undated); the monthly plan is made, as a draft, where the month has none.
DO $$
DECLARE r record; pid uuid;
BEGIN
  FOR r IN
    SELECT DISTINCT c.mkt_client_id AS client, c.mkt_identity_id AS identity,
           date_trunc('month', coalesce((c.target_publish_at AT TIME ZONE 'Asia/Riyadh')::date, b.starts_on))::date AS month
      FROM public.mos_content c JOIN public.app_content_batches b ON b.id = c.batch_id
     WHERE c.mkt_plan_id IS NULL
  LOOP
    SELECT id INTO pid FROM public.app_mkt_plans WHERE kind = 'monthly' AND mkt_client_id = r.client AND month = r.month AND archived_at IS NULL;
    IF pid IS NULL THEN
      INSERT INTO public.app_mkt_plans(kind, starts_on, ends_on, month, mkt_client_id, mkt_identity_id)
      VALUES ('monthly', r.month, (r.month + interval '1 month' - interval '1 day')::date, r.month, r.client,
              coalesce((SELECT i.id FROM public.app_mkt_identities i WHERE i.client_id = r.client AND i.is_main), r.identity))
      RETURNING id INTO pid;
      INSERT INTO public.app_mkt_plan_changes(plan_id, version, kind, summary, reason)
      VALUES (pid, 1, 'created', 'from_batches', 'Posts made by the batch planner joined their month''s plan');
    END IF;
    UPDATE public.mos_content c SET mkt_plan_id = pid
      FROM public.app_content_batches b
     WHERE b.id = c.batch_id AND c.mkt_plan_id IS NULL AND c.mkt_client_id = r.client
       AND date_trunc('month', coalesce((c.target_publish_at AT TIME ZONE 'Asia/Riyadh')::date, b.starts_on))::date = r.month;
    UPDATE public.app_content_batches b SET mkt_plan_id = pid
     WHERE b.mkt_plan_id IS NULL AND b.mkt_client_id = r.client AND date_trunc('month', b.starts_on)::date = r.month;
    pid := NULL;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.mkt_plan_link_check(), app_private.mkt_batch_post_plan(), app_private.mkt_project_name(uuid),
  app_private.mkt_campaign_spent(uuid), app_private.mkt_campaign_budget(public.mos_campaigns), app_private.mkt_plan_item_json(public.app_mkt_plan_items), app_private.mkt_plan_json(public.app_mkt_plans),
  app_private.mkt_plan_warnings(uuid[]), app_private.mkt_plan_log(uuid, text, text, text, boolean, boolean), app_private.mkt_plan_touch(uuid, boolean),
  app_private.mkt_plan_editable(uuid, boolean), app_private.mkt_uuid(jsonb, text), app_private.mkt_amount(jsonb, text), app_private.mkt_date(jsonb, text),
  app_private.mkt_decide_key(text), app_private.mkt_request_key(text), app_private.mkt_can_request(text), app_private.mkt_has_path(uuid, text),
  app_private.mkt_request_state(public.app_mkt_approval_requests), app_private.mkt_request_json(public.app_mkt_approval_requests)
  FROM PUBLIC, anon, authenticated;
-- The project's plan in brief, for the project page's Marketing tab (Projects & Inventory). The plan that runs today
-- (a launch before a season, a season before a month, a month before the year), else the next one, else the last one.
-- Null when the caller has no plans.view, sees none of the plan's clients, or the project has no plan.
CREATE FUNCTION public.app_mkt_project_plan_brief(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_mkt_plans; j jsonb; today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  goal text;
BEGIN
  IF p_project IS NULL OR NOT app_private.has('marketing', 'plans.view') THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.app_mkt_plans x
   WHERE x.archived_at IS NULL AND x.mkt_client_id = ANY (app_private.mkt_visible_clients())
     AND (x.project_id = p_project OR x.project_ids ? p_project::text
          OR EXISTS (SELECT 1 FROM public.app_mkt_plan_shares s WHERE s.plan_id = x.id AND s.project_id = p_project))
   ORDER BY CASE WHEN today BETWEEN x.starts_on AND x.ends_on THEN 0 WHEN x.starts_on > today THEN 1 ELSE 2 END,
            array_position(ARRAY['launch', 'seasonal', 'monthly', 'annual'], x.kind),
            CASE WHEN x.starts_on > today THEN x.starts_on END, x.ends_on DESC
   LIMIT 1;
  IF p.id IS NULL THEN RETURN NULL; END IF;
  j := app_private.mkt_plan_json(p);
  goal := left(btrim(regexp_replace(coalesce(p.goal->>'text', ''), '\s+', ' ', 'g')), 80);
  RETURN jsonb_build_object(
    'title_ar', coalesce(p.name, CASE p.kind WHEN 'annual' THEN 'الخطة السنوية' WHEN 'launch' THEN 'خطة الإطلاق' WHEN 'seasonal' THEN 'خطة الموسم' ELSE 'خطة الشهر' END),
    'title_en', coalesce(p.name, CASE p.kind WHEN 'annual' THEN 'Annual plan' WHEN 'launch' THEN 'Launch plan' WHEN 'seasonal' THEN 'Season plan' ELSE 'Monthly plan' END),
    'status_ar', CASE p.status WHEN 'draft' THEN 'مسودة' WHEN 'pending' THEN 'تنتظر الاعتماد' WHEN 'approved' THEN 'معتمدة' WHEN 'changes' THEN 'طُلب تعديلها' ELSE 'مؤرشفة' END,
    'status_en', CASE p.status WHEN 'draft' THEN 'Draft' WHEN 'pending' THEN 'Waiting for approval' WHEN 'approved' THEN 'Approved' WHEN 'changes' THEN 'Changes asked' ELSE 'Archived' END,
    -- value is text for the period and goal, a number for money (SAR) and the reservations aimed at; an unknown figure is left out, never zero.
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('label_ar', l_ar, 'label_en', l_en, 'kind', k, 'value', v) ORDER BY n)
       FROM (VALUES
         (1, 'المدة', 'Period', 'period', to_jsonb(p.starts_on::text || '/' || p.ends_on::text)),
         (2, 'الميزانية', 'Budget', 'money', to_jsonb(p.budget)),
         (3, 'الملتزم به', 'Committed', 'money', j->'committed'),
         (4, 'المصروف', 'Spent', 'money', j->'spent'),
         (5, 'الهدف', 'Goal', 'text', to_jsonb(nullif(goal, ''))),
         (6, 'الحجوزات المستهدفة', 'Reservations aimed at', 'count', p.goal->'reservations')) x(n, l_ar, l_en, k, v)
      WHERE v IS NOT NULL AND v <> 'null'::jsonb), '[]'::jsonb),
    'link', '/m/plans/' || p.id);
END $$;
REVOKE ALL ON FUNCTION public.app_mkt_project_plan_brief(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_project_plan_brief(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.app_mkt_plans_list(uuid, date, date, uuid, boolean), public.app_mkt_plan_file(uuid), public.app_mkt_plan_version(uuid),
  public.app_mkt_plan_save(jsonb), public.app_mkt_plan_move(uuid, date, text), public.app_mkt_plan_archive(uuid, text),
  public.app_mkt_plan_stage_save(jsonb), public.app_mkt_plan_share_save(jsonb), public.app_mkt_plan_item_save(jsonb), public.app_mkt_plan_attach(jsonb),
  public.app_mkt_approval_request_open(jsonb), public.app_mkt_approval_request_decide(uuid, text, text), public.app_mkt_approval_request_withdraw(uuid),
  public.app_mkt_plan_send(uuid, text), public.app_mkt_approvals_inbox(uuid), public.app_mkt_agent_note(jsonb),
  public.app_mkt_agent_log_list(uuid, text, timestamptz, integer), public.app_mkt_plan_suggest(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_plans_list(uuid, date, date, uuid, boolean), public.app_mkt_plan_file(uuid), public.app_mkt_plan_version(uuid),
  public.app_mkt_plan_save(jsonb), public.app_mkt_plan_move(uuid, date, text), public.app_mkt_plan_archive(uuid, text),
  public.app_mkt_plan_stage_save(jsonb), public.app_mkt_plan_share_save(jsonb), public.app_mkt_plan_item_save(jsonb), public.app_mkt_plan_attach(jsonb),
  public.app_mkt_approval_request_open(jsonb), public.app_mkt_approval_request_decide(uuid, text, text), public.app_mkt_approval_request_withdraw(uuid),
  public.app_mkt_plan_send(uuid, text), public.app_mkt_approvals_inbox(uuid), public.app_mkt_agent_log_list(uuid, text, timestamptz, integer),
  public.app_mkt_plan_suggest(jsonb) TO authenticated, service_role;
-- Only the agent writes its log.
REVOKE ALL ON FUNCTION public.app_mkt_agent_note(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_agent_note(jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
