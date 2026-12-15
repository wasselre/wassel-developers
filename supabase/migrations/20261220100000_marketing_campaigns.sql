-- Marketing «الحملات»: every campaign on every platform, offline campaigns with their own link or QR code, the
-- campaign the agent prepares (goal + budget → proposal → approval → launch → improvement within approved limits),
-- campaign rules that alert, suggest or act, and budget and spend per plan, campaign, platform and project
-- (owner, 15 Dec 2026, research/marketing-product/APPROVED-STRUCTURE.md; docs/marketing/campaigns.md).
--
-- Nothing here switches on spending or writing at a platform. An action that would change something at Meta is
-- queued (app_mkt_campaign_actions) and carried out by the server only through the existing management guards
-- (APP_META_MANAGE_ENABLED for a pause; spending stays off, so a budget change always waits); otherwise it waits
-- with its reason. Every reader filters by marketing client (docs/marketing/clients.md).
BEGIN;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('campaigns.offline', 'marketing', false, false,
   'Create offline campaigns (billboards, exhibitions, brochures, SMS) with their own links and QR codes',
   'إنشاء الحملات الميدانية (اللوحات والمعارض والبروشورات والرسائل) مع روابطها ورموزها الخاصة', 41),
  ('campaigns.agent_request', 'marketing', false, false,
   'Ask the agent to prepare a campaign from a project, a goal and a budget, and edit its proposal',
   'طلب حملة يجهزها الوكيل من المشروع والهدف والميزانية، وتعديل مقترحه', 42),
  ('campaigns.agent_approve', 'marketing', false, false,
   'Approve the agent''s campaign, its budget and what the agent may change, and stop the agent on a campaign',
   'اعتماد حملة الوكيل وميزانيتها وحدود تصرفه، وإيقاف تصرفه في الحملة', 43),
  ('campaigns.actions_decide', 'marketing', false, false,
   'Accept or refuse what the agent or a rule suggests for a campaign',
   'قبول ما يقترحه الوكيل أو القواعد على الحملات أو رفضه', 44),
  ('campaigns.budget_plan', 'marketing', false, false,
   'Set a campaign''s budget, decide budget requests and record costs paid outside the platforms',
   'تحديد ميزانية الحملة، والبت في طلبات الميزانية، وتسجيل التكاليف المدفوعة خارج المنصات', 45),
  ('campaigns.spend_export', 'marketing', false, false,
   'Export budgets and spend for finance', 'تصدير الميزانيات والإنفاق إلى المالية', 46),
  ('rules.act', 'marketing', false, false,
   'Let a campaign rule suggest a change or carry it out within an approved campaign',
   'السماح لقاعدة الحملات بأن تقترح تعديلًا أو تنفذه داخل حملة معتمدة', 47)
ON CONFLICT (key) DO NOTHING;

-- Seeded so the roles that already do this work keep doing it (coordinator decision, owner may reverse).
WITH follows(added, held) AS (VALUES
  ('campaigns.offline', 'campaigns.manage'),
  ('campaigns.agent_request', 'campaigns.manage'),
  ('campaigns.agent_approve', 'campaigns.activate'), ('campaigns.agent_approve', 'campaigns.budget'),
  ('campaigns.actions_decide', 'campaigns.push'),
  ('campaigns.budget_plan', 'campaigns.budget'), ('campaigns.budget_plan', 'campaigns.activate'),
  ('campaigns.spend_export', 'ads.spend_view'),
  ('rules.act', 'rules.manage'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT r.id, f.added, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN public.app_workspace_role_permissions p ON p.role_id = r.id
  JOIN follows f ON f.held = p.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- campaigns
ALTER TABLE public.mos_campaigns DROP CONSTRAINT mos_campaigns_kind_check;
ALTER TABLE public.mos_campaigns ADD CONSTRAINT mos_campaigns_kind_check CHECK (kind IN ('paid', 'organic', 'offline'));
ALTER TABLE public.mos_campaigns
  ADD COLUMN IF NOT EXISTS mkt_plan_id uuid,
  ADD COLUMN platforms text[] NOT NULL DEFAULT '{}'
    CHECK (platforms <@ ARRAY['meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x']::text[]),
  ADD COLUMN offline_medium text
    CHECK (offline_medium IS NULL OR offline_medium IN ('billboard', 'exhibition', 'brochure', 'sms', 'print', 'radio', 'event', 'other')),
  ADD COLUMN origin text NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'agent')),
  ADD COLUMN budget_approved numeric CHECK (budget_approved IS NULL OR budget_approved >= 0),
  ADD COLUMN budget_approved_at timestamptz,
  ADD COLUMN budget_approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN agent_state text NOT NULL DEFAULT 'off' CHECK (agent_state IN ('off', 'on', 'stopped')),
  ADD COLUMN agent_limits jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(agent_limits) = 'object');
ALTER TABLE public.mos_campaigns ADD CONSTRAINT mos_campaigns_offline_medium
  CHECK ((kind = 'offline') = (offline_medium IS NOT NULL)) NOT VALID;
CREATE INDEX IF NOT EXISTS mos_campaigns_mkt_plan ON public.mos_campaigns (mkt_plan_id) WHERE mkt_plan_id IS NOT NULL;
COMMENT ON COLUMN public.mos_campaigns.mkt_plan_id IS 'The Marketing plan the campaign belongs to (the Plans section owns the link). The legacy plan_id is the old planner''s.';
COMMENT ON COLUMN public.mos_campaigns.budget_approved IS 'The approved budget: the agent and the rules never spend beyond it. budget_total stays the planned figure.';

-- A source of a client can now be an offline campaign's link or code.
ALTER TABLE public.client_attributions DROP CONSTRAINT client_attributions_channel_check;
ALTER TABLE public.client_attributions ADD CONSTRAINT client_attributions_channel_check
  CHECK (channel IN ('paid_ad', 'organic', 'referral', 'direct', 'other', 'offline'));

-- ---------------------------------------------------------------- links and QR codes
CREATE TABLE public.app_mkt_campaign_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.mos_campaigns(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[0-9a-f]{8}$'),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  placement text NOT NULL CHECK (placement IN ('billboard', 'exhibition', 'brochure', 'sms', 'print', 'radio', 'event', 'flyer', 'other')),
  destination text NOT NULL CHECK (destination IN ('website', 'whatsapp', 'url')),
  target_url text CHECK (target_url IS NULL OR (target_url ~ '^https://[^\s]+$' AND char_length(target_url) <= 1000)),
  whatsapp_phone text CHECK (whatsapp_phone IS NULL OR whatsapp_phone ~ '^[0-9]{8,15}$'),
  whatsapp_text text CHECK (whatsapp_text IS NULL OR char_length(whatsapp_text) <= 300),
  active boolean NOT NULL DEFAULT true,
  hits integer NOT NULL DEFAULT 0,
  last_hit_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (destination <> 'whatsapp' OR whatsapp_phone IS NOT NULL),
  CHECK (destination = 'whatsapp' OR target_url IS NOT NULL));
CREATE INDEX app_mkt_campaign_links_campaign ON public.app_mkt_campaign_links (campaign_id);

CREATE TABLE public.app_mkt_campaign_link_days (
  link_id uuid NOT NULL REFERENCES public.app_mkt_campaign_links(id) ON DELETE CASCADE,
  day date NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (link_id, day));

-- Someone who wrote to the company's WhatsApp with a code. The client is found by phone, now or later.
CREATE TABLE public.app_mkt_campaign_link_arrivals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES public.app_mkt_campaign_links(id) ON DELETE CASCADE,
  message_id text NOT NULL UNIQUE,
  chat_wid text NOT NULL,
  phone text,
  at timestamptz NOT NULL,
  client_id uuid,
  attribution_id uuid REFERENCES public.client_attributions(id) ON DELETE SET NULL,
  resolved_at timestamptz);
CREATE INDEX app_mkt_campaign_link_arrivals_open ON public.app_mkt_campaign_link_arrivals (at) WHERE resolved_at IS NULL;
CREATE INDEX app_mkt_campaign_link_arrivals_link ON public.app_mkt_campaign_link_arrivals (link_id);

ALTER TABLE public.client_attributions ADD COLUMN mkt_link_id uuid REFERENCES public.app_mkt_campaign_links(id) ON DELETE SET NULL;
CREATE INDEX client_attributions_mkt_link ON public.client_attributions (mkt_link_id) WHERE mkt_link_id IS NOT NULL;

-- ---------------------------------------------------------------- costs outside the platforms
CREATE TABLE public.app_mkt_campaign_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.mos_campaigns(id) ON DELETE CASCADE,
  day date NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0 AND amount < 100000000),
  kind text NOT NULL CHECK (kind IN ('media', 'print', 'production', 'event', 'sms', 'other')),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 80),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_mkt_campaign_costs_campaign ON public.app_mkt_campaign_costs (campaign_id, day);

-- ---------------------------------------------------------------- budget requests
-- A campaign's budget, or an increase, waits here until someone with campaigns.budget_plan decides it, after
-- the client's spend approval path when it has one (app_mkt_approval_state('spend', campaign)).
CREATE TABLE public.app_mkt_campaign_budget_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.mos_campaigns(id) ON DELETE CASCADE,
  amount numeric NOT NULL CHECK (amount > 0 AND amount < 100000000),
  kind text NOT NULL CHECK (kind IN ('initial', 'increase')),
  reason_ar text CHECK (reason_ar IS NULL OR char_length(reason_ar) <= 500),
  reason_en text CHECK (reason_en IS NULL OR char_length(reason_en) <= 500),
  source text NOT NULL CHECK (source IN ('person', 'agent', 'rule')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'refused', 'withdrawn')),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 300));
CREATE UNIQUE INDEX app_mkt_campaign_budget_requests_one_open ON public.app_mkt_campaign_budget_requests (campaign_id) WHERE status = 'pending';

-- ---------------------------------------------------------------- the agent's proposals
-- Each proposal the agent prepares for a campaign, and each version a person edits. The old planner's table is archived.
CREATE TABLE public.app_mkt_campaign_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.mos_campaigns(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'superseded', 'discarded')),
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  feasibility jsonb NOT NULL DEFAULT '{}'::jsonb,
  engine_version text,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  approved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  superseded_by uuid REFERENCES public.app_mkt_campaign_proposals(id) ON DELETE SET NULL);
CREATE INDEX app_mkt_campaign_proposals_campaign ON public.app_mkt_campaign_proposals (campaign_id, created_at DESC);
CREATE UNIQUE INDEX app_mkt_campaign_proposals_one_open ON public.app_mkt_campaign_proposals (campaign_id) WHERE status = 'proposed';

-- ---------------------------------------------------------------- what the agent and the rules do
-- One row per change the agent or a rule wants, with its reason and what happened. "act" rows within the
-- campaign's approved limits run without asking; "suggest" rows wait for a person. The server carries out an
-- approved row only through the platform's existing guards; while those are off the row waits with the reason.
CREATE TABLE public.app_mkt_campaign_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES public.app_marketing_rules(id) ON DELETE SET NULL,
  rule_run_id uuid,
  source text NOT NULL CHECK (source IN ('agent', 'rule', 'person')),
  kind text NOT NULL CHECK (kind IN ('pause', 'resume', 'shift_budget', 'raise_budget', 'stop_campaign', 'launch', 'note')),
  platform text CHECK (platform IS NULL OR platform IN ('meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x', 'offline')),
  target jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(target) = 'object'),
  reason_ar text NOT NULL CHECK (char_length(reason_ar) BETWEEN 1 AND 500),
  reason_en text NOT NULL CHECK (char_length(reason_en) BETWEEN 1 AND 500),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  mode text NOT NULL CHECK (mode IN ('act', 'suggest', 'log')),
  status text NOT NULL CHECK (status IN ('proposed', 'approved', 'waiting', 'done', 'failed', 'refused', 'cancelled')),
  waiting_for text CHECK (waiting_for IS NULL OR waiting_for IN ('platform_changes_off', 'spending_off', 'launch_by_person',
    'not_supported_on_platform', 'budget_approval', 'no_platform_object')),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  done_at timestamptz,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (campaign_id IS NOT NULL OR rule_id IS NOT NULL));
CREATE INDEX app_mkt_campaign_actions_campaign ON public.app_mkt_campaign_actions (campaign_id, created_at DESC);
CREATE INDEX app_mkt_campaign_actions_due ON public.app_mkt_campaign_actions (created_at) WHERE status = 'approved';
CREATE INDEX app_mkt_campaign_actions_rule ON public.app_mkt_campaign_actions (rule_id, created_at DESC) WHERE rule_id IS NOT NULL;
CREATE UNIQUE INDEX app_mkt_campaign_actions_one_per_result ON public.app_mkt_campaign_actions (rule_run_id, (target->>'object')) WHERE rule_run_id IS NOT NULL;

-- Read through the functions below only.
ALTER TABLE public.app_mkt_campaign_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_campaign_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_campaign_link_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_campaign_link_arrivals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_campaign_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_campaign_budget_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_campaign_actions ENABLE ROW LEVEL SECURITY;
DO $t$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_mkt_campaign_proposals', 'app_mkt_campaign_links', 'app_mkt_campaign_link_days', 'app_mkt_campaign_link_arrivals',
    'app_mkt_campaign_costs', 'app_mkt_campaign_budget_requests', 'app_mkt_campaign_actions'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $t$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.mkt_tz() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.ws_tz(app_private.workspace_of_kind('sales')), 'Asia/Riyadh')
$$;

-- The client a campaign's child row belongs to; a reader refuses a row of a client the person does not see.
CREATE FUNCTION app_private.mkt_campaign_visible(p_campaign uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.mos_campaigns c WHERE c.id = p_campaign AND c.mkt_client_id = ANY (app_private.mkt_visible_clients()))
$$;

CREATE FUNCTION app_private.mkt_campaign_require(p_campaign uuid) RETURNS public.mos_campaigns
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = p_campaign;
  IF c.id IS NULL OR NOT (c.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN
    RAISE EXCEPTION 'campaign_not_found: No such campaign' USING ERRCODE = 'WS404';
  END IF;
  RETURN c;
END $$;

CREATE FUNCTION app_private.mkt_num(p text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p ~ '^-?[0-9]+(\.[0-9]+)?$' THEN p::numeric END
$$;

-- What a campaign spent in a period, per platform, and whether each figure is complete. Meta: its imported
-- numbers, complete only when the import covered the whole period. Other platforms: their daily reports for the
-- campaigns this app created. Offline and other costs: what people recorded. Never a zero for "not known".
CREATE FUNCTION app_private.mkt_campaign_spend(p_campaign uuid, p_from date, p_to date, p_coverage text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE metas text[] := app_private.meta_campaigns_of(p_campaign); out jsonb := '{}'::jsonb; v numeric; st text; worst text := 'known';
  r record; costs numeric; total numeric := 0;
BEGIN
  IF cardinality(metas) > 0 THEN
    SELECT sum(d.spend) INTO v FROM public.app_meta_insights_daily d WHERE d.level = 'campaign' AND d.meta_id = ANY (metas) AND d.day BETWEEN p_from AND p_to;
    st := CASE WHEN p_coverage = 'never_imported' THEN 'unknown' WHEN p_coverage = 'outside_import' THEN 'partial' ELSE 'known' END;
    out := out || jsonb_build_object('meta', jsonb_build_object('spend', CASE WHEN st = 'known' THEN coalesce(v, 0) WHEN st = 'partial' THEN v END, 'status', st));
    IF st = 'unknown' THEN worst := 'unknown'; ELSIF st = 'partial' THEN worst := 'partial'; END IF;
    total := total + coalesce(v, 0);
  END IF;
  FOR r IN
    SELECT o.platform, sum(d.spend) AS spend, count(d.*) AS days
      FROM public.app_ad_platform_objects o
      LEFT JOIN public.app_ad_insights_daily d ON d.platform = o.platform AND d.external_id = o.external_id AND d.day BETWEEN p_from AND p_to
     WHERE o.kind = 'campaign' AND lower(o.campaign_ref) = p_campaign::text AND o.platform <> 'meta'
     GROUP BY o.platform
  LOOP
    st := CASE WHEN r.days > 0 THEN 'known' WHEN EXISTS (SELECT 1 FROM public.app_ad_insights_daily d2 JOIN public.app_ad_platform_objects o2
             ON o2.platform = d2.platform AND o2.external_id = d2.external_id WHERE o2.platform = r.platform AND lower(o2.campaign_ref) = p_campaign::text)
           THEN 'known' ELSE 'unknown' END;
    out := out || jsonb_build_object(r.platform, jsonb_build_object('spend', CASE WHEN st = 'known' THEN coalesce(r.spend, 0) END, 'status', st));
    IF st = 'unknown' AND worst <> 'unknown' THEN worst := 'unknown'; END IF;
    total := total + coalesce(r.spend, 0);
  END LOOP;
  SELECT sum(x.amount) INTO costs FROM public.app_mkt_campaign_costs x WHERE x.campaign_id = p_campaign AND x.day BETWEEN p_from AND p_to;
  IF costs IS NOT NULL THEN
    out := out || jsonb_build_object('offline', jsonb_build_object('spend', costs, 'status', 'known'));
    total := total + costs;
  END IF;
  RETURN jsonb_build_object('platforms', out,
    'total', CASE WHEN out = '{}'::jsonb THEN NULL WHEN worst = 'unknown' THEN NULL ELSE total END,
    'known_part', CASE WHEN out = '{}'::jsonb THEN NULL ELSE total END,
    'status', CASE WHEN out = '{}'::jsonb THEN 'none' ELSE worst END);
END $$;

-- Spend over the campaign's whole life, used against its approved budget.
CREATE FUNCTION app_private.mkt_campaign_spent_to_date(p_campaign uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.mkt_campaign_spend(c.id, coalesce(c.starts_on, (c.created_at AT TIME ZONE app_private.mkt_tz())::date),
           (now() AT TIME ZONE app_private.mkt_tz())::date,
           (app_private.meta_import_coverage(coalesce(c.starts_on, (c.created_at AT TIME ZONE app_private.mkt_tz())::date),
              (now() AT TIME ZONE app_private.mkt_tz())::date))->>'state')
    FROM public.mos_campaigns c WHERE c.id = p_campaign
$$;

-- From interest to sale for a set of campaigns, credited to the campaign of the record's last touch, as the
-- cost report does (app_campaign_cost_report). A sale counts for its campaign whenever it closes.
CREATE FUNCTION app_private.mkt_campaign_funnel(p_campaigns uuid[], p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE tz text := app_private.mkt_tz(); out jsonb;
BEGIN
  PERFORM app_private.attribution_sweep(2000);
  WITH ids AS (SELECT unnest(p_campaigns) AS id),
  interested AS (
    SELECT a.campaign_id, count(DISTINCT a.client_record_id) AS n FROM public.client_attributions a
     WHERE a.campaign_id = ANY (p_campaigns) AND (a.occurred_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to
       AND NOT EXISTS (SELECT 1 FROM public.client_attributions s WHERE s.supersedes_id = a.id)
     GROUP BY a.campaign_id),
  visits AS (
    SELECT (app_private.attribution_effective(r.id, 'last')->>'campaign_id')::uuid AS campaign_id, count(*) AS n
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'
     WHERE (r.created_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to
     GROUP BY 1),
  res AS (
    SELECT (app_private.attribution_effective(r.id, 'last')->>'campaign_id')::uuid AS campaign_id, r.data, r.created_at,
           app_private.reservation_signed(r) AS signed, app_private.reservation_signed_at(r) AS signed_at
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'),
  booked AS (
    SELECT x.campaign_id, count(*) FILTER (WHERE x.signed AND (coalesce(x.signed_at, x.created_at) AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS bookings,
           count(*) FILTER (WHERE x.data->>'reservation_status' = 'sold'
             AND (public.try_timestamptz(x.data->>'sold_at') AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS sales,
           sum(app_private.mkt_num(x.data->>'total_price')) FILTER (WHERE x.data->>'reservation_status' = 'sold'
             AND (public.try_timestamptz(x.data->>'sold_at') AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS value,
           count(*) FILTER (WHERE x.data->>'reservation_status' = 'sold' AND app_private.mkt_num(x.data->>'total_price') IS NULL
             AND (public.try_timestamptz(x.data->>'sold_at') AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS value_missing,
           count(*) FILTER (WHERE x.signed AND coalesce(x.data->>'reservation_status', '') NOT IN ('sold', 'cancelled', 'expired')) AS open_bookings
      FROM res x WHERE x.campaign_id = ANY (p_campaigns) GROUP BY x.campaign_id)
  SELECT coalesce(jsonb_object_agg(i.id, jsonb_build_object(
      'interested', coalesce(it.n, 0), 'visits', coalesce(v.n, 0), 'bookings', coalesce(b.bookings, 0), 'sales', coalesce(b.sales, 0),
      'value', CASE WHEN coalesce(b.sales, 0) = 0 THEN 0 WHEN coalesce(b.value_missing, 0) = 0 THEN b.value END,
      'value_known_part', b.value, 'value_missing', coalesce(b.value_missing, 0), 'open_bookings', coalesce(b.open_bookings, 0))), '{}'::jsonb)
    INTO out
    FROM ids i LEFT JOIN interested it ON it.campaign_id = i.id LEFT JOIN visits v ON v.campaign_id = i.id LEFT JOIN booked b ON b.campaign_id = i.id;
  RETURN out;
END $$;

-- The campaign's figures put together: spend, funnel, costs per step and return on ad spend. Return is the value
-- of sales credited to the campaign over its spend; it is not profit. Unknown stays unknown.
CREATE FUNCTION app_private.mkt_campaign_measures(p_spend jsonb, p_funnel jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'cost_per_interested', CASE WHEN s > 0 AND (p_funnel->>'interested')::numeric > 0 THEN round(s / (p_funnel->>'interested')::numeric) END,
    'cost_per_visit', CASE WHEN s > 0 AND (p_funnel->>'visits')::numeric > 0 THEN round(s / (p_funnel->>'visits')::numeric) END,
    'cost_per_booking', CASE WHEN s > 0 AND (p_funnel->>'bookings')::numeric > 0 THEN round(s / (p_funnel->>'bookings')::numeric) END,
    'cost_per_sale', CASE WHEN s > 0 AND (p_funnel->>'sales')::numeric > 0 THEN round(s / (p_funnel->>'sales')::numeric) END,
    'roas', CASE WHEN s > 0 AND p_funnel->>'value' IS NOT NULL AND (p_funnel->>'sales')::numeric > 0
                 THEN round((p_funnel->>'value')::numeric / s, 1) END)
    FROM (SELECT CASE WHEN p_spend->>'status' = 'known' THEN (p_spend->>'total')::numeric END AS s) x
$$;

CREATE FUNCTION app_private.mkt_campaign_period(p jsonb) RETURNS daterange
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f date := nullif(p->>'from', '')::date; t date := nullif(p->>'to', '')::date; today date := (now() AT TIME ZONE app_private.mkt_tz())::date;
BEGIN
  t := coalesce(t, today); f := coalesce(f, t - 89);
  IF t < f OR t - f > 731 THEN RAISE EXCEPTION 'report_period: Choose a period of up to two years' USING ERRCODE = 'WS422'; END IF;
  RETURN daterange(f, t, '[]');
END $$;

CREATE FUNCTION app_private.mkt_campaign_chosen_client(p jsonb) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c uuid := nullif(p->>'client', '')::uuid;
BEGIN
  IF c IS NOT NULL THEN PERFORM app_private.mkt_require_client(c); END IF;
  RETURN c;
END $$;

-- The client's spend approval lives in the shared approvals list (docs/marketing/home.md, Plans and Home). A budget
-- request or a proposal opens a «spend» request there when that list exists; its answer comes back through
-- app_private.mkt_on_request_decided. Without the list, or when opening failed, nothing waits.
ALTER TABLE public.app_mkt_campaign_budget_requests
  ADD COLUMN approval_request_id uuid,
  ADD COLUMN approval_status text CHECK (approval_status IS NULL OR approval_status IN ('waiting', 'approved', 'changes', 'rejected', 'withdrawn', 'unopened'));
ALTER TABLE public.app_mkt_campaign_proposals
  ADD COLUMN approval_request_id uuid,
  ADD COLUMN approval_status text CHECK (approval_status IS NULL OR approval_status IN ('waiting', 'approved', 'changes', 'rejected', 'withdrawn', 'unopened'));
CREATE INDEX app_mkt_campaign_budget_requests_approval ON public.app_mkt_campaign_budget_requests (approval_request_id) WHERE approval_request_id IS NOT NULL;
CREATE INDEX app_mkt_campaign_proposals_approval ON public.app_mkt_campaign_proposals (approval_request_id) WHERE approval_request_id IS NOT NULL;

-- True when nothing of this campaign waits on the client's spend approval.
CREATE FUNCTION app_private.mkt_campaign_spend_path_done(p_campaign uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = p_campaign AND b.status = 'pending'
                       AND b.approval_status IS NOT NULL AND b.approval_status <> 'approved')
     AND NOT EXISTS (SELECT 1 FROM public.app_mkt_campaign_proposals x WHERE x.campaign_id = p_campaign AND x.status = 'proposed'
                       AND x.approval_status IS NOT NULL AND x.approval_status <> 'approved');
$$;

-- Opens the client's «spend» request in the shared approvals list; NULL when the list does not exist or refused.
CREATE FUNCTION app_private.mkt_spend_approval_open(p_campaign uuid, p_title text, p_summary text, p_scope jsonb, p_amount numeric,
  p_reason text, p_by_agent boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; r jsonb;
BEGIN
  IF to_regprocedure('public.app_mkt_approval_request_open(jsonb)') IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = p_campaign;
  EXECUTE 'SELECT public.app_mkt_approval_request_open($1)' INTO r USING jsonb_build_object(
    'subject', 'spend', 'subject_id', p_campaign, 'title', left(p_title, 160), 'summary', left(coalesce(p_summary, ''), 500),
    'scope', coalesce(p_scope, '[]'::jsonb), 'excludes', '[]'::jsonb, 'reason', p_reason, 'amount', p_amount,
    'project_id', c.project_id, 'link', '/m/campaigns/' || p_campaign || '?tab=agent', 'by_agent', p_by_agent);
  RETURN nullif(coalesce(r->>'id', r->>'request_id'), '')::uuid;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_spend_approval_open: %', SQLERRM;
  RETURN NULL;
END $$;

-- True when the shared approvals list exists. Then a request it refused to open is 'unopened' and blocks approval:
-- the client's approval is never skipped without notice.
CREATE FUNCTION app_private.mkt_approvals_on() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT to_regprocedure('public.app_mkt_approval_request_open(jsonb)') IS NOT NULL $$;

-- One line in Home's agent log (app_mkt_agent_note); nothing when that log does not exist. Never fails the caller.
CREATE FUNCTION app_private.mkt_agent_log(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.app_mkt_agent_note(jsonb)') IS NULL THEN RETURN; END IF;
  EXECUTE 'SELECT public.app_mkt_agent_note($1)' USING jsonb_build_object('area', 'campaigns') || p;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_agent_log: %', SQLERRM;
END $$;

CREATE FUNCTION app_private.mkt_campaign_row(c public.mos_campaigns, p_spend jsonb, p_funnel jsonb, p_lifetime jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'ref', c.ref, 'name', c.name, 'kind', c.kind, 'status', c.status, 'origin', c.origin,
    'platforms', to_jsonb(c.platforms), 'offline_medium', c.offline_medium, 'objective', c.objective, 'goal', c.goal,
    'project_id', c.project_id, 'project_name', (SELECT r.data->>'project_name' FROM public.records r WHERE r.id = c.project_id),
    'mkt_client_id', c.mkt_client_id, 'mkt_identity_id', c.mkt_identity_id, 'mkt_plan_id', c.mkt_plan_id,
    'starts_on', c.starts_on, 'ends_on', c.ends_on, 'budget_planned', c.budget_total, 'budget_approved', c.budget_approved,
    'agent_state', c.agent_state, 'agent_limits', c.agent_limits, 'archived', c.archived_at IS NOT NULL,
    'meta_campaign_ids', to_jsonb(app_private.meta_campaigns_of(c.id)),
    'proposal', (SELECT jsonb_build_object('id', p.id, 'status', p.status, 'created_at', p.created_at) FROM public.app_mkt_campaign_proposals p
                  WHERE p.campaign_id = c.id AND p.status IN ('proposed', 'approved') ORDER BY p.created_at DESC LIMIT 1),
    'budget_request', (SELECT jsonb_build_object('id', b.id, 'amount', b.amount, 'kind', b.kind, 'source', b.source) FROM public.app_mkt_campaign_budget_requests b
                        WHERE b.campaign_id = c.id AND b.status = 'pending'),
    'waiting_actions', (SELECT count(*) FROM public.app_mkt_campaign_actions a WHERE a.campaign_id = c.id AND a.status = 'proposed'),
    'spend', p_spend, 'spent_to_date', p_lifetime, 'funnel', p_funnel, 'measures', app_private.mkt_campaign_measures(p_spend, p_funnel))
$$;

-- ---------------------------------------------------------------- the campaigns list
-- p: from, to, client, project, platform (meta|google_ads|…|offline), status (running|approval|planning|ended|all), kind.
CREATE FUNCTION public.app_mkt_campaigns(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.view'); period daterange := app_private.mkt_campaign_period(p);
  f date := lower(period); t date := upper(period) - 1; client uuid := app_private.mkt_campaign_chosen_client(p);
  project uuid := nullif(p->>'project', '')::uuid; platform text := nullif(p->>'platform', ''); status_ text := coalesce(nullif(p->>'status', ''), 'all');
  cov jsonb := app_private.meta_import_coverage(f, t); ids uuid[]; funnel jsonb; rows_ jsonb := '[]'::jsonb; c public.mos_campaigns;
  sp jsonb; life jsonb; fu jsonb; totals jsonb; attention jsonb; spend_sum numeric := 0; spend_unknown boolean := false; approved_sum numeric := 0;
BEGIN
  IF platform IS NOT NULL AND platform NOT IN ('meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x', 'offline') THEN
    RAISE EXCEPTION 'campaign_invalid: platform' USING ERRCODE = 'WS422';
  END IF;
  SELECT coalesce(array_agg(x.id), '{}') INTO ids FROM public.mos_campaigns x
   WHERE x.mkt_client_id = ANY (app_private.mkt_visible_clients())
     AND (client IS NULL OR x.mkt_client_id = client)
     AND (project IS NULL OR x.project_id = project OR x.project_ids ? project::text)
     AND x.kind IN ('paid', 'offline')
     AND (platform IS NULL OR (platform = 'offline' AND x.kind = 'offline') OR platform = ANY (x.platforms)
          OR (platform = 'meta' AND cardinality(app_private.meta_campaigns_of(x.id)) > 0))
     AND CASE status_
           WHEN 'running' THEN x.status IN ('active', 'paused') AND x.archived_at IS NULL
           WHEN 'approval' THEN x.archived_at IS NULL AND (EXISTS (SELECT 1 FROM public.app_mkt_campaign_proposals pl WHERE pl.campaign_id = x.id AND pl.status = 'proposed')
                                  OR EXISTS (SELECT 1 FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = x.id AND b.status = 'pending')
                                  OR EXISTS (SELECT 1 FROM public.app_mkt_campaign_actions a WHERE a.campaign_id = x.id AND a.status = 'proposed'))
           WHEN 'planning' THEN x.status = 'planning' AND x.archived_at IS NULL
           WHEN 'ended' THEN x.status IN ('done', 'cancelled') OR x.archived_at IS NOT NULL
           ELSE x.archived_at IS NULL OR x.updated_at > now() - interval '120 days' END
     AND (x.status IN ('planning', 'active', 'paused') OR ((x.starts_on IS NULL OR x.starts_on <= t) AND (x.ends_on IS NULL OR x.ends_on >= f)));
  funnel := app_private.mkt_campaign_funnel(ids, f, t);
  FOR c IN SELECT * FROM public.mos_campaigns x WHERE x.id = ANY (ids)
           ORDER BY CASE WHEN x.status IN ('active', 'paused') THEN 0 WHEN x.status = 'planning' THEN 1 ELSE 2 END, x.starts_on DESC NULLS FIRST, x.name LOOP
    sp := app_private.mkt_campaign_spend(c.id, f, t, cov->>'state');
    life := app_private.mkt_campaign_spent_to_date(c.id);
    fu := coalesce(funnel->(c.id::text), '{}'::jsonb);
    rows_ := rows_ || jsonb_build_array(app_private.mkt_campaign_row(c, sp, fu, life));
    IF sp->>'status' IN ('unknown', 'partial') THEN spend_unknown := true; END IF;
    spend_sum := spend_sum + coalesce((sp->>'known_part')::numeric, 0);
    approved_sum := approved_sum + CASE WHEN c.status IN ('active', 'paused', 'planning') AND c.archived_at IS NULL THEN coalesce(c.budget_approved, 0) ELSE 0 END;
  END LOOP;
  SELECT jsonb_build_object(
      'spend', CASE WHEN spend_unknown THEN NULL ELSE spend_sum END, 'spend_known_part', spend_sum, 'spend_complete', NOT spend_unknown,
      'budget_approved', approved_sum,
      'interested', sum((r->'funnel'->>'interested')::numeric), 'visits', sum((r->'funnel'->>'visits')::numeric),
      'bookings', sum((r->'funnel'->>'bookings')::numeric), 'sales', sum((r->'funnel'->>'sales')::numeric),
      'value', CASE WHEN bool_and(r->'funnel'->>'value' IS NOT NULL OR (r->'funnel'->>'sales')::numeric = 0) THEN sum(coalesce((r->'funnel'->>'value')::numeric, 0)) END,
      'value_known_part', sum(coalesce((r->'funnel'->>'value_known_part')::numeric, 0)))
    INTO totals FROM jsonb_array_elements(rows_) r;
  totals := coalesce(totals, '{}'::jsonb) || app_private.mkt_campaign_measures(
    jsonb_build_object('status', CASE WHEN spend_unknown THEN 'unknown' ELSE 'known' END, 'total', spend_sum), totals);
  -- What needs a person now: proposals, budget requests and suggested changes, newest first.
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'at' DESC), '[]'::jsonb) INTO attention FROM (
    SELECT jsonb_build_object('kind', 'proposal', 'campaign_id', pl.campaign_id, 'campaign', c2.name, 'at', pl.created_at,
             'amount', (pl.plan->>'budget')::numeric, 'approval_status', pl.approval_status,
             'path_done', pl.approval_status IS NULL OR pl.approval_status = 'approved') AS x
      FROM public.app_mkt_campaign_proposals pl JOIN public.mos_campaigns c2 ON c2.id = pl.campaign_id
     WHERE pl.status = 'proposed' AND c2.id = ANY (ids)
    UNION ALL
    SELECT jsonb_build_object('kind', 'budget_request', 'id', b.id, 'campaign_id', b.campaign_id, 'campaign', c2.name, 'at', b.requested_at,
             'amount', b.amount, 'reason_ar', b.reason_ar, 'reason_en', b.reason_en, 'approval_status', b.approval_status,
             'path_done', b.approval_status IS NULL OR b.approval_status = 'approved')
      FROM public.app_mkt_campaign_budget_requests b JOIN public.mos_campaigns c2 ON c2.id = b.campaign_id
     WHERE b.status = 'pending' AND c2.id = ANY (ids)
    UNION ALL
    SELECT jsonb_build_object('kind', 'action', 'id', a.id, 'campaign_id', a.campaign_id, 'campaign', c2.name, 'at', a.created_at,
             'action', a.kind, 'reason_ar', a.reason_ar, 'reason_en', a.reason_en, 'status', a.status, 'waiting_for', a.waiting_for)
      FROM public.app_mkt_campaign_actions a JOIN public.mos_campaigns c2 ON c2.id = a.campaign_id
     -- A change that could not run yet (a platform switch was off, or the object was not there) may be tried again.
     WHERE (a.status = 'proposed' OR (a.status = 'waiting' AND a.waiting_for IN ('platform_changes_off', 'spending_off', 'no_platform_object')))
       AND c2.id = ANY (ids)
    LIMIT 30) q;
  RETURN jsonb_build_object('from', f, 'to', t, 'coverage', cov,
    'currency', (SELECT s.currency FROM app_private.meta_insights_state s WHERE s.singleton),
    'campaigns', rows_, 'totals', totals, 'attention', attention,
    'can', jsonb_build_object('manage', app_private.has('marketing', 'campaigns.manage'), 'offline', app_private.has('marketing', 'campaigns.offline'),
      'agent_request', app_private.has('marketing', 'campaigns.agent_request'), 'agent_approve', app_private.has('marketing', 'campaigns.agent_approve'),
      'actions_decide', app_private.has('marketing', 'campaigns.actions_decide'), 'budget_plan', app_private.has('marketing', 'campaigns.budget_plan')));
END $$;

-- ---------------------------------------------------------------- one campaign
CREATE FUNCTION public.app_mkt_campaign(p_id uuid, p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.view'); c public.mos_campaigns := app_private.mkt_campaign_require(p_id);
  f date; t date; cov jsonb; sp jsonb; fu jsonb; tz text := app_private.mkt_tz(); metas text[] := app_private.meta_campaigns_of(p_id);
  weeks jsonb; ads jsonb; links jsonb; costs jsonb; actions jsonb; proposal jsonb; requests jsonb; platforms_ jsonb; contacted jsonb;
BEGIN
  -- From the campaign's start, or from when it was made when it starts later (people may come before the ads run).
  f := coalesce(nullif(p->>'from', '')::date, LEAST(coalesce(c.starts_on, (c.created_at AT TIME ZONE tz)::date), (c.created_at AT TIME ZONE tz)::date));
  t := coalesce(nullif(p->>'to', '')::date, LEAST(coalesce(c.ends_on, (now() AT TIME ZONE tz)::date), (now() AT TIME ZONE tz)::date));
  IF t < f THEN t := f; END IF;
  IF t - f > 731 THEN f := t - 731; END IF;
  cov := app_private.meta_import_coverage(f, t);
  sp := app_private.mkt_campaign_spend(c.id, f, t, cov->>'state');
  fu := coalesce(app_private.mkt_campaign_funnel(ARRAY[c.id], f, t)->(c.id::text), '{}'::jsonb);

  -- Visits per week, credited to this campaign.
  SELECT coalesce(jsonb_agg(jsonb_build_object('week', w.week, 'visits', w.n) ORDER BY w.week), '[]'::jsonb) INTO weeks FROM (
    -- Weeks start on Sunday (B6.5).
    SELECT (date_trunc('week', (r.created_at AT TIME ZONE tz) + interval '1 day') - interval '1 day')::date AS week, count(*) AS n
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'
     WHERE (r.created_at AT TIME ZONE tz)::date BETWEEN f AND t AND app_private.attribution_effective(r.id, 'last')->>'campaign_id' = c.id::text
     GROUP BY 1) w;

  -- Meta ads of the campaign: spend from the import, and what they brought, measured by visits and sales.
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'spend')::numeric DESC NULLS LAST), '[]'::jsonb) INTO ads FROM (
    SELECT jsonb_build_object('meta_id', o.meta_id, 'name', o.name, 'status', coalesce(o.effective_status, o.status), 'platform', 'meta',
      'spend', CASE WHEN cov->>'state' = 'covered' THEN coalesce((SELECT sum(d.spend) FROM public.app_meta_insights_daily d WHERE d.level = 'ad' AND d.meta_id = o.meta_id AND d.day BETWEEN f AND t), 0) END,
      'interested', (SELECT count(DISTINCT l.client_id) FROM public.app_ad_leads l WHERE l.meta_ad_id = o.meta_id AND l.client_id IS NOT NULL
                      AND (l.event_at AT TIME ZONE tz)::date BETWEEN f AND t),
      'visits', (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'
                  WHERE (r.created_at AT TIME ZONE tz)::date BETWEEN f AND t AND app_private.attribution_effective(r.id, 'last')->>'meta_ad_id' = o.meta_id),
      'bookings', (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
                  WHERE app_private.reservation_signed(r) AND app_private.attribution_effective(r.id, 'last')->>'meta_ad_id' = o.meta_id),
      'sales', (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
                  WHERE r.data->>'reservation_status' = 'sold' AND app_private.attribution_effective(r.id, 'last')->>'meta_ad_id' = o.meta_id),
      'paused_by_agent', EXISTS (SELECT 1 FROM public.app_mkt_campaign_actions a WHERE a.campaign_id = c.id AND a.kind = 'pause' AND a.status = 'done'
                                   AND a.target->>'meta_id' = o.meta_id)) AS x
      FROM public.app_meta_objects o WHERE o.level = 'ad' AND o.campaign_meta_id = ANY (metas)) q;
  ads := (SELECT coalesce(jsonb_agg(a || jsonb_build_object('cost_per_visit',
            CASE WHEN (a->>'spend')::numeric > 0 AND (a->>'visits')::numeric > 0 THEN round((a->>'spend')::numeric / (a->>'visits')::numeric) END)), '[]'::jsonb)
            FROM jsonb_array_elements(ads) a);

  -- Per platform: spend from sp, visits and sales by the touch's channel of origin.
  platforms_ := sp->'platforms';

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'code', l.code, 'label', l.label, 'placement', l.placement, 'destination', l.destination,
      'target_url', l.target_url, 'whatsapp_phone', l.whatsapp_phone, 'whatsapp_text', l.whatsapp_text, 'active', l.active,
      'hits', l.hits, 'last_hit_at', l.last_hit_at,
      'hits_in_period', (SELECT coalesce(sum(d.hits), 0) FROM public.app_mkt_campaign_link_days d WHERE d.link_id = l.id AND d.day BETWEEN f AND t),
      'messages', (SELECT count(*) FROM public.app_mkt_campaign_link_arrivals x WHERE x.link_id = l.id),
      'interested', (SELECT count(DISTINCT a.client_record_id) FROM public.client_attributions a WHERE a.mkt_link_id = l.id),
      'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'hits', d.hits) ORDER BY d.day), '[]'::jsonb)
                 FROM public.app_mkt_campaign_link_days d WHERE d.link_id = l.id AND d.day BETWEEN f AND t))
      ORDER BY l.created_at), '[]'::jsonb) INTO links FROM public.app_mkt_campaign_links l WHERE l.campaign_id = c.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'day', x.day, 'amount', x.amount, 'kind', x.kind, 'note', x.note, 'reference', x.reference,
      'by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = x.created_by)) ORDER BY x.day DESC, x.created_at DESC), '[]'::jsonb)
    INTO costs FROM public.app_mkt_campaign_costs x WHERE x.campaign_id = c.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'source', a.source, 'mode', a.mode, 'status', a.status, 'platform', a.platform,
      'target', a.target, 'reason_ar', a.reason_ar, 'reason_en', a.reason_en, 'evidence', a.evidence, 'waiting_for', a.waiting_for,
      'rule_id', a.rule_id, 'rule', (SELECT ru.name FROM public.app_marketing_rules ru WHERE ru.id = a.rule_id),
      'created_at', a.created_at, 'decided_at', a.decided_at, 'done_at', a.done_at, 'result', a.result,
      'decided_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = a.decided_by)) ORDER BY a.created_at DESC), '[]'::jsonb)
    INTO actions FROM (SELECT * FROM public.app_mkt_campaign_actions y WHERE y.campaign_id = c.id ORDER BY y.created_at DESC LIMIT 200) a;

  SELECT jsonb_build_object('id', pl.id, 'status', pl.status, 'input', pl.input, 'plan', pl.plan, 'feasibility', pl.feasibility,
      'created_at', pl.created_at, 'approved_at', pl.approved_at, 'approval_status', pl.approval_status,
      'path_done', pl.approval_status IS NULL OR pl.approval_status = 'approved',
      'versions', (SELECT count(*) FROM public.app_mkt_campaign_proposals z WHERE z.campaign_id = c.id))
    INTO proposal FROM public.app_mkt_campaign_proposals pl WHERE pl.campaign_id = c.id AND pl.status IN ('proposed', 'approved')
    ORDER BY pl.created_at DESC LIMIT 1;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'amount', b.amount, 'kind', b.kind, 'source', b.source, 'status', b.status,
      'reason_ar', b.reason_ar, 'reason_en', b.reason_en, 'requested_at', b.requested_at, 'decided_at', b.decided_at, 'decision_note', b.decision_note,
      'approval_status', b.approval_status, 'path_done', b.approval_status IS NULL OR b.approval_status = 'approved',
      'can_withdraw', b.status = 'pending' AND (b.requested_by IS NOT DISTINCT FROM app_private.app_user_id()
        OR (app_private.has('marketing', 'campaigns.budget_plan') AND app_private.has('marketing', 'campaigns.manage'))),
      'requested_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = b.requested_by),
      'decided_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = b.decided_by)) ORDER BY b.requested_at DESC), '[]'::jsonb)
    INTO requests FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = c.id;

  -- Lead quality: how many of the campaign's interested people the team reached, and how fast (from the Sales follow-ups).
  contacted := jsonb_build_object('interested', fu->'interested');

  RETURN jsonb_build_object('from', f, 'to', t, 'coverage', cov,
    'currency', (SELECT s.currency FROM app_private.meta_insights_state s WHERE s.singleton),
    'campaign', app_private.mkt_campaign_row(c, sp, fu, app_private.mkt_campaign_spent_to_date(c.id))
      || jsonb_build_object('note', c.note, 'audience', c.audience, 'offer', c.offer, 'destination_url', c.destination_url,
           'spend_path_done', app_private.mkt_campaign_spend_path_done(c.id)),
    'weeks', weeks, 'ads', ads, 'platforms', platforms_, 'links', links, 'costs', costs, 'actions', actions, 'proposal', proposal,
    'budget_requests', requests, 'quality', contacted,
    'whatsapp_lines', (SELECT coalesce(jsonb_agg(DISTINCT regexp_replace(w.paired_phone, '[^0-9]', '', 'g')), '[]'::jsonb)
                         FROM public.app_whatsapp_connections w WHERE coalesce(w.paired_phone, '') <> '' AND w.inbound_enabled),
    'can', jsonb_build_object('manage', app_private.has('marketing', 'campaigns.manage'), 'offline', app_private.has('marketing', 'campaigns.offline'),
      'agent_request', app_private.has('marketing', 'campaigns.agent_request'), 'agent_approve', app_private.has('marketing', 'campaigns.agent_approve'),
      'actions_decide', app_private.has('marketing', 'campaigns.actions_decide'), 'budget_plan', app_private.has('marketing', 'campaigns.budget_plan'),
      'push', app_private.has('marketing', 'campaigns.push')));
END $$;

-- ---------------------------------------------------------------- saving a campaign
-- p: id?, name, kind (paid|offline), offline_medium, platforms[], project_id, mkt_client_id, mkt_identity_id, mkt_plan_id,
-- starts_on, ends_on, budget_planned, objective, goal, note, audience, offer, destination_url, status.
CREATE FUNCTION public.app_mkt_campaign_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; kind_ text := coalesce(nullif(p->>'kind', ''), 'paid'); c public.mos_campaigns; cid uuid := nullif(p->>'id', '')::uuid;
  platforms_ text[]; client uuid := nullif(p->>'mkt_client_id', '')::uuid; identity uuid := nullif(p->>'mkt_identity_id', '')::uuid;
  status_ text := nullif(p->>'status', '');
BEGIN
  IF cid IS NOT NULL THEN
    c := app_private.mkt_campaign_require(cid);
    kind_ := c.kind;
  END IF;
  IF kind_ NOT IN ('paid', 'offline') THEN RAISE EXCEPTION 'campaign_invalid: kind' USING ERRCODE = 'WS422'; END IF;
  me := app_private.mkt_require(CASE kind_ WHEN 'offline' THEN 'campaigns.offline' ELSE 'campaigns.manage' END);
  IF char_length(btrim(coalesce(p->>'name', c.name, ''))) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'campaign_invalid: name' USING ERRCODE = 'WS422'; END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO platforms_ FROM jsonb_array_elements_text(coalesce(p->'platforms', to_jsonb(c.platforms), '[]'::jsonb)) x;
  IF kind_ = 'offline' THEN platforms_ := '{}'; END IF;
  IF NOT platforms_ <@ ARRAY['meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x'] THEN RAISE EXCEPTION 'campaign_invalid: platforms' USING ERRCODE = 'WS422'; END IF;
  IF kind_ = 'offline' AND coalesce(p->>'offline_medium', c.offline_medium, '') NOT IN ('billboard', 'exhibition', 'brochure', 'sms', 'print', 'radio', 'event', 'other') THEN
    RAISE EXCEPTION 'campaign_invalid: offline_medium' USING ERRCODE = 'WS422';
  END IF;
  IF p ? 'budget_planned' AND p->>'budget_planned' IS NOT NULL AND (app_private.mkt_num(p->>'budget_planned') IS NULL OR (p->>'budget_planned')::numeric < 0) THEN
    RAISE EXCEPTION 'campaign_invalid: budget' USING ERRCODE = 'WS422';
  END IF;
  IF status_ IS NOT NULL AND status_ NOT IN ('planning', 'active', 'paused', 'done', 'cancelled') THEN RAISE EXCEPTION 'campaign_invalid: status' USING ERRCODE = 'WS422'; END IF;
  -- The status here is the campaign's own in the app; it never turns anything on or off at a platform.
  IF client IS NOT NULL THEN PERFORM app_private.mkt_require_client(client); END IF;
  IF identity IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_mkt_identities i WHERE i.id = identity AND i.client_id = coalesce(client, app_private.mkt_default_client())) THEN
    RAISE EXCEPTION 'mkt_identity_other_client: The identity belongs to another client' USING ERRCODE = 'WS422';
  END IF;
  IF cid IS NULL THEN
    INSERT INTO public.mos_campaigns(name, kind, offline_medium, platforms, project_id, mkt_client_id, mkt_identity_id, mkt_plan_id, starts_on, ends_on,
        budget_total, objective, goal, note, audience, offer, destination_url, status, created_by_user_id)
    VALUES (btrim(p->>'name'), kind_, CASE WHEN kind_ = 'offline' THEN p->>'offline_medium' END, platforms_, nullif(p->>'project_id', '')::uuid,
        coalesce(client, app_private.mkt_default_client()), coalesce(identity, app_private.mkt_default_identity()),
        nullif(p->>'mkt_plan_id', '')::uuid, nullif(p->>'starts_on', '')::date, nullif(p->>'ends_on', '')::date,
        app_private.mkt_num(p->>'budget_planned'), coalesce(nullif(p->>'objective', ''), 'leads'), nullif(btrim(coalesce(p->>'goal', '')), ''),
        nullif(btrim(coalesce(p->>'note', '')), ''), nullif(btrim(coalesce(p->>'audience', '')), ''), nullif(btrim(coalesce(p->>'offer', '')), ''),
        nullif(btrim(coalesce(p->>'destination_url', '')), ''), coalesce(status_, 'planning'), me)
    RETURNING * INTO c;
  ELSE
    UPDATE public.mos_campaigns SET
      name = btrim(coalesce(p->>'name', name)),
      offline_medium = CASE WHEN kind_ = 'offline' THEN coalesce(p->>'offline_medium', offline_medium) END,
      platforms = platforms_,
      project_id = CASE WHEN p ? 'project_id' THEN nullif(p->>'project_id', '')::uuid ELSE project_id END,
      mkt_plan_id = CASE WHEN p ? 'mkt_plan_id' THEN nullif(p->>'mkt_plan_id', '')::uuid ELSE mkt_plan_id END,
      starts_on = CASE WHEN p ? 'starts_on' THEN nullif(p->>'starts_on', '')::date ELSE starts_on END,
      ends_on = CASE WHEN p ? 'ends_on' THEN nullif(p->>'ends_on', '')::date ELSE ends_on END,
      budget_total = CASE WHEN p ? 'budget_planned' THEN app_private.mkt_num(p->>'budget_planned') ELSE budget_total END,
      objective = coalesce(nullif(p->>'objective', ''), objective),
      goal = CASE WHEN p ? 'goal' THEN nullif(btrim(coalesce(p->>'goal', '')), '') ELSE goal END,
      note = CASE WHEN p ? 'note' THEN nullif(btrim(coalesce(p->>'note', '')), '') ELSE note END,
      audience = CASE WHEN p ? 'audience' THEN nullif(btrim(coalesce(p->>'audience', '')), '') ELSE audience END,
      offer = CASE WHEN p ? 'offer' THEN nullif(btrim(coalesce(p->>'offer', '')), '') ELSE offer END,
      destination_url = CASE WHEN p ? 'destination_url' THEN nullif(btrim(coalesce(p->>'destination_url', '')), '') ELSE destination_url END,
      status = coalesce(status_, status),
      archived_at = CASE WHEN p ? 'archived' THEN CASE WHEN (p->>'archived')::boolean THEN coalesce(archived_at, now()) END ELSE archived_at END,
      updated_at = now()
     WHERE id = cid RETURNING * INTO c;
  END IF;
  RETURN jsonb_build_object('id', c.id);
END $$;

-- ---------------------------------------------------------------- budget
-- A budget for the campaign, or an increase: one open request at a time.
CREATE FUNCTION public.app_mkt_campaign_budget_request(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); c public.mos_campaigns := app_private.mkt_campaign_require(nullif(p->>'campaign_id', '')::uuid);
  amount numeric := app_private.mkt_num(p->>'amount'); rid uuid;
BEGIN
  -- The key that runs this kind of campaign, or the budget holder's.
  IF NOT (app_private.has('marketing', CASE WHEN c.kind = 'offline' THEN 'campaigns.offline' ELSE 'campaigns.manage' END)
          OR app_private.has('marketing', 'campaigns.budget_plan')) THEN
    RAISE EXCEPTION 'access_denied: campaigns.manage is needed' USING ERRCODE = 'WS403';
  END IF;
  -- The agent's proposal carries its own budget and its own client approval; one waiting request at a time.
  IF EXISTS (SELECT 1 FROM public.app_mkt_campaign_proposals x WHERE x.campaign_id = c.id AND x.status = 'proposed') THEN
    RAISE EXCEPTION 'proposal_open: The agent''s proposal is waiting for approval' USING ERRCODE = 'WS409';
  END IF;
  IF amount IS NULL OR amount <= 0 THEN RAISE EXCEPTION 'campaign_invalid: amount' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = c.id AND b.status = 'pending') THEN
    RAISE EXCEPTION 'budget_request_open: This campaign already has a budget request waiting' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_mkt_campaign_budget_requests(campaign_id, amount, kind, reason_ar, reason_en, source, requested_by)
  VALUES (c.id, amount, CASE WHEN c.budget_approved IS NULL THEN 'initial' ELSE 'increase' END,
    nullif(btrim(coalesce(p->>'reason', '')), ''), nullif(btrim(coalesce(p->>'reason', '')), ''), 'person', me)
  RETURNING id INTO rid;
  RETURN jsonb_build_object('id', rid);
END $$;

-- Deciding a request: by a person on the campaign page, or by the client's answer in the approvals list.
CREATE FUNCTION app_private.mkt_budget_decide(p_id uuid, p_decision text, p_actor uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := p_actor; b public.app_mkt_campaign_budget_requests; c public.mos_campaigns;
  decision text := p_decision;
BEGIN
  SELECT * INTO b FROM public.app_mkt_campaign_budget_requests WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'budget_request_missing' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = b.campaign_id;
  IF b.status <> 'pending' THEN RAISE EXCEPTION 'budget_request_decided: Someone already decided this request' USING ERRCODE = 'WS409'; END IF;
  IF decision NOT IN ('approve', 'refuse') THEN RAISE EXCEPTION 'campaign_invalid: decision' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_mkt_campaign_budget_requests SET status = CASE decision WHEN 'approve' THEN 'approved' ELSE 'refused' END,
    decided_by = me, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') WHERE id = b.id;
  IF decision = 'approve' THEN
    UPDATE public.mos_campaigns SET budget_approved = coalesce(budget_approved, 0) + b.amount, budget_approved_at = now(), budget_approved_by = me,
      budget_total = GREATEST(coalesce(budget_total, 0), coalesce(budget_approved, 0) + b.amount), updated_at = now()
     WHERE id = c.id;
    -- The agent may never spend beyond the approved budget: its ceiling follows the approval.
    UPDATE public.mos_campaigns SET agent_limits = agent_limits || jsonb_build_object('max_total', budget_approved)
     WHERE id = c.id AND agent_limits ? 'max_total';
  END IF;
  -- An increase the agent or a rule asked for closes its action too.
  UPDATE public.app_mkt_campaign_actions SET status = CASE decision WHEN 'approve' THEN 'done' ELSE 'refused' END, decided_by = me, decided_at = now(),
    done_at = CASE decision WHEN 'approve' THEN now() END
   WHERE campaign_id = c.id AND kind = 'raise_budget' AND status IN ('proposed', 'waiting') AND waiting_for IS NOT DISTINCT FROM 'budget_approval';
  RETURN jsonb_build_object('id', b.id, 'status', CASE decision WHEN 'approve' THEN 'approved' ELSE 'refused' END);
END $$;

CREATE FUNCTION public.app_mkt_campaign_budget_decide(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.budget_plan'); b public.app_mkt_campaign_budget_requests; c public.mos_campaigns;
BEGIN
  SELECT * INTO b FROM public.app_mkt_campaign_budget_requests WHERE id = nullif(p->>'id', '')::uuid;
  IF b.id IS NULL THEN RAISE EXCEPTION 'budget_request_missing' USING ERRCODE = 'WS404'; END IF;
  c := app_private.mkt_campaign_require(b.campaign_id);
  -- While the client's spend approval is open, the answer comes from the approvals list, not from here.
  IF p->>'decision' = 'approve' AND b.approval_status IS NOT NULL AND b.approval_status <> 'approved' THEN
    RAISE EXCEPTION 'approval_path_open: The client''s spend approval is not complete yet' USING ERRCODE = 'WS409';
  END IF;
  RETURN app_private.mkt_budget_decide(b.id, p->>'decision', me, p->>'note');
END $$;

-- The person who asked, or a budget holder, withdraws a pending request, so it can be asked again (also a request whose
-- client approval could not be opened). The client's waiting approval is withdrawn with it, through the approvals list.
CREATE FUNCTION public.app_mkt_campaign_budget_withdraw(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); b public.app_mkt_campaign_budget_requests;
BEGIN
  SELECT * INTO b FROM public.app_mkt_campaign_budget_requests WHERE id = nullif(p->>'id', '')::uuid FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'budget_request_missing' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_campaign_require(b.campaign_id);
  -- The person who asked, or a budget holder who also manages campaigns (the client's list withdraws another person's
  -- request only for campaigns.manage, so nobody leaves a dead request there).
  IF NOT (b.requested_by IS NOT DISTINCT FROM me
          OR (app_private.has('marketing', 'campaigns.budget_plan') AND app_private.has('marketing', 'campaigns.manage'))) THEN
    RAISE EXCEPTION 'access_denied: campaigns.manage is needed' USING ERRCODE = 'WS403';
  END IF;
  IF b.status <> 'pending' THEN RAISE EXCEPTION 'budget_request_decided: Someone already decided this request' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_mkt_campaign_budget_requests SET status = 'withdrawn', decided_by = me, decided_at = now(), decision_note = CASE WHEN b.requested_by IS NOT DISTINCT FROM me THEN 'سحبه صاحب الطلب' ELSE 'سُحب الطلب' END
   WHERE id = b.id;
  -- The client's waiting approval is withdrawn too, as the same person (Plans and Home checks them). This request is
  -- already closed, so the answer it sends back (mkt_on_request_decided, 'withdrawn') finds nothing pending here.
  IF b.approval_request_id IS NOT NULL AND to_regprocedure('public.app_mkt_approval_request_withdraw(uuid)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT public.app_mkt_approval_request_withdraw($1)' USING b.approval_request_id;
    EXCEPTION WHEN OTHERS THEN
      -- Already answered (mkt_approval_done) or refused: the request here stays withdrawn either way.
      RAISE WARNING 'app_mkt_campaign_budget_withdraw: %', SQLERRM;
    END;
  END IF;
  RETURN jsonb_build_object('id', b.id, 'status', 'withdrawn');
END $$;

-- ---------------------------------------------------------------- costs outside the platforms
CREATE FUNCTION public.app_mkt_campaign_cost_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.budget_plan'); c public.mos_campaigns; rid uuid;
BEGIN
  IF p->>'delete' = 'true' THEN
    SELECT campaign_id INTO rid FROM public.app_mkt_campaign_costs WHERE id = nullif(p->>'id', '')::uuid;
    PERFORM app_private.mkt_campaign_require(rid);
    DELETE FROM public.app_mkt_campaign_costs WHERE id = nullif(p->>'id', '')::uuid;
    RETURN jsonb_build_object('deleted', true);
  END IF;
  c := app_private.mkt_campaign_require(nullif(p->>'campaign_id', '')::uuid);
  IF app_private.mkt_num(p->>'amount') IS NULL OR (p->>'amount')::numeric <= 0 THEN RAISE EXCEPTION 'campaign_invalid: amount' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(p->>'kind', '') NOT IN ('media', 'print', 'production', 'event', 'sms', 'other') THEN RAISE EXCEPTION 'campaign_invalid: kind' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_mkt_campaign_costs(campaign_id, day, amount, kind, note, reference, created_by)
  VALUES (c.id, coalesce(nullif(p->>'day', '')::date, (now() AT TIME ZONE app_private.mkt_tz())::date), (p->>'amount')::numeric, p->>'kind',
    nullif(btrim(coalesce(p->>'note', '')), ''), nullif(btrim(coalesce(p->>'reference', '')), ''), me)
  RETURNING id INTO rid;
  RETURN jsonb_build_object('id', rid);
END $$;

-- ---------------------------------------------------------------- links and codes
-- A WhatsApp link opens a chat with one of the company's connected lines, never another number.
CREATE FUNCTION app_private.mkt_company_line(p_digits text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_digits IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_whatsapp_connections w
    WHERE w.inbound_enabled AND regexp_replace(coalesce(w.paired_phone, ''), '[^0-9]', '', 'g') = p_digits) $$;

CREATE FUNCTION public.app_mkt_campaign_link_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.offline'); c public.mos_campaigns; l public.app_mkt_campaign_links; code_ text; tries int := 0;
  dest text := p->>'destination';
BEGIN
  IF nullif(p->>'id', '') IS NOT NULL THEN
    SELECT * INTO l FROM public.app_mkt_campaign_links WHERE id = (p->>'id')::uuid FOR UPDATE;
    IF l.id IS NULL THEN RAISE EXCEPTION 'link_missing' USING ERRCODE = 'WS404'; END IF;
    PERFORM app_private.mkt_campaign_require(l.campaign_id);
    -- A printed code never changes its destination kind; its label, address and switch may change.
    UPDATE public.app_mkt_campaign_links SET label = btrim(coalesce(p->>'label', label)),
      target_url = CASE WHEN p ? 'target_url' THEN nullif(btrim(p->>'target_url'), '') ELSE target_url END,
      whatsapp_phone = CASE WHEN p ? 'whatsapp_phone' THEN nullif(regexp_replace(coalesce(p->>'whatsapp_phone', ''), '[^0-9]', '', 'g'), '') ELSE whatsapp_phone END,
      whatsapp_text = CASE WHEN p ? 'whatsapp_text' THEN nullif(btrim(coalesce(p->>'whatsapp_text', '')), '') ELSE whatsapp_text END,
      active = coalesce((p->>'active')::boolean, active), updated_at = now()
     WHERE id = l.id RETURNING * INTO l;
    IF l.destination = 'whatsapp' AND NOT app_private.mkt_company_line(l.whatsapp_phone) THEN
      RAISE EXCEPTION 'link_invalid: whatsapp_phone' USING ERRCODE = 'WS422';
    END IF;
    RETURN jsonb_build_object('id', l.id, 'code', l.code);
  END IF;
  c := app_private.mkt_campaign_require(nullif(p->>'campaign_id', '')::uuid);
  IF coalesce(dest, '') NOT IN ('website', 'whatsapp', 'url') THEN RAISE EXCEPTION 'link_invalid: destination' USING ERRCODE = 'WS422'; END IF;
  IF dest = 'whatsapp' AND NOT app_private.mkt_company_line(nullif(regexp_replace(coalesce(p->>'whatsapp_phone', ''), '[^0-9]', '', 'g'), '')) THEN
    RAISE EXCEPTION 'link_invalid: whatsapp_phone' USING ERRCODE = 'WS422';
  END IF;
  LOOP
    code_ := substr(md5(gen_random_uuid()::text), 1, 8);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.app_mkt_campaign_links x WHERE x.code = code_);
    tries := tries + 1;
    IF tries > 20 THEN RAISE EXCEPTION 'link_code_exhausted' USING ERRCODE = 'WS500'; END IF;
  END LOOP;
  INSERT INTO public.app_mkt_campaign_links(campaign_id, code, label, placement, destination, target_url, whatsapp_phone, whatsapp_text, created_by)
  VALUES (c.id, code_, btrim(coalesce(p->>'label', '')), coalesce(nullif(p->>'placement', ''), coalesce(c.offline_medium, 'other')), dest,
    CASE WHEN dest <> 'whatsapp' THEN nullif(btrim(coalesce(p->>'target_url', '')), '') END,
    CASE WHEN dest = 'whatsapp' THEN nullif(regexp_replace(coalesce(p->>'whatsapp_phone', ''), '[^0-9]', '', 'g'), '') END,
    CASE WHEN dest = 'whatsapp' THEN nullif(btrim(coalesce(p->>'whatsapp_text', '')), '') END, me)
  RETURNING * INTO l;
  RETURN jsonb_build_object('id', l.id, 'code', l.code);
END $$;

-- The public address /c/<code>: counts the scan or click and says where it goes. Service role only.
CREATE TABLE public.app_mkt_campaign_link_minutes (
  link_id uuid NOT NULL REFERENCES public.app_mkt_campaign_links(id) ON DELETE CASCADE,
  minute timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (link_id, minute)
);
ALTER TABLE public.app_mkt_campaign_link_minutes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_campaign_link_minutes FROM anon, authenticated;
GRANT ALL ON public.app_mkt_campaign_link_minutes TO service_role;

CREATE FUNCTION public.app_mkt_campaign_link_hit(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_mkt_campaign_links; c public.mos_campaigns; day_ date := (now() AT TIME ZONE app_private.mkt_tz())::date; minute_hits integer;
BEGIN
  IF coalesce(p_code, '') !~ '^[0-9a-f]{8}$' THEN RETURN jsonb_build_object('found', false); END IF;
  SELECT * INTO l FROM public.app_mkt_campaign_links WHERE code = p_code;
  IF l.id IS NULL OR NOT l.active THEN RETURN jsonb_build_object('found', false); END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = l.campaign_id;
  -- Rate limit: past 120 scans of one link in a minute the redirect still works, but the scan is not counted, so a
  -- script cannot inflate a campaign's figures or load the database. Nothing about the person is recorded.
  INSERT INTO public.app_mkt_campaign_link_minutes(link_id, minute, hits) VALUES (l.id, date_trunc('minute', now()), 1)
  ON CONFLICT (link_id, minute) DO UPDATE SET hits = app_mkt_campaign_link_minutes.hits + 1 RETURNING hits INTO minute_hits;
  IF minute_hits <= 120 THEN
    UPDATE public.app_mkt_campaign_links SET hits = hits + 1, last_hit_at = now() WHERE id = l.id;
    INSERT INTO public.app_mkt_campaign_link_days(link_id, day, hits) VALUES (l.id, day_, 1)
    ON CONFLICT (link_id, day) DO UPDATE SET hits = app_mkt_campaign_link_days.hits + 1;
  END IF;
  DELETE FROM public.app_mkt_campaign_link_minutes WHERE link_id = l.id AND minute < now() - interval '10 minutes';
  RETURN jsonb_build_object('found', true, 'destination', l.destination, 'target_url', l.target_url, 'whatsapp_phone', l.whatsapp_phone,
    'whatsapp_text', l.whatsapp_text, 'code', l.code, 'placement', l.placement, 'campaign_ref', coalesce(c.ref, c.id::text));
END $$;

-- A WhatsApp message carrying a campaign code (WSL-xxxxxxxx): an arrival, credited to the campaign once the
-- client is known by phone. Never fails the message.
CREATE FUNCTION app_private.mkt_link_from_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE code_ text; l uuid; arrival uuid;
BEGIN
  code_ := lower(substring(NEW.body FROM '(?i)WSL-([0-9a-f]{8})'));
  IF code_ IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO l FROM public.app_mkt_campaign_links WHERE code = code_;
  IF l IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.app_mkt_campaign_link_arrivals(link_id, message_id, chat_wid, phone, at)
  VALUES (l, NEW.id, NEW.chat_wid, public.ksa_phone_canon(NEW.from_phone), NEW.date)
  ON CONFLICT (message_id) DO NOTHING RETURNING id INTO arrival;
  IF arrival IS NOT NULL THEN PERFORM app_private.mkt_link_arrivals_resolve(arrival); END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_link_from_message: %', SQLERRM;
  RETURN NULL;
END $$;

-- Credits open arrivals whose client is now known (one, or all open ones in the last 30 days).
CREATE FUNCTION app_private.mkt_link_arrivals_resolve(p_one uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x record; cid uuid; kind_ text; made uuid; n int := 0;
BEGIN
  FOR x IN SELECT a.*, l.campaign_id, l.label FROM public.app_mkt_campaign_link_arrivals a JOIN public.app_mkt_campaign_links l ON l.id = a.link_id
            WHERE a.resolved_at IS NULL AND (p_one IS NULL OR a.id = p_one) AND a.at > now() - interval '30 days'
            ORDER BY a.at LIMIT 500 FOR UPDATE OF a SKIP LOCKED LOOP
    cid := app_private.lz_client_by_phone(x.phone);
    CONTINUE WHEN cid IS NULL;
    -- The same code from the same client counts once.
    IF EXISTS (SELECT 1 FROM public.client_attributions e WHERE e.client_record_id = cid AND e.mkt_link_id = x.link_id) THEN
      UPDATE public.app_mkt_campaign_link_arrivals SET client_id = cid, resolved_at = now() WHERE id = x.id;
      CONTINUE;
    END IF;
    kind_ := CASE WHEN EXISTS (SELECT 1 FROM public.client_attributions e WHERE e.client_record_id = cid AND e.touch_type = 'first'
                                 AND NOT EXISTS (SELECT 1 FROM public.client_attributions s WHERE s.supersedes_id = e.id)) THEN 'last' ELSE 'first' END;
    INSERT INTO public.client_attributions(client_record_id, campaign_id, touch_type, occurred_at, source, note, channel, mkt_link_id)
    VALUES (cid, x.campaign_id, kind_, x.at, 'lead_form', left('WhatsApp code WSL-' || upper((SELECT code FROM public.app_mkt_campaign_links WHERE id = x.link_id)) || ': ' || x.label, 200),
      'offline', x.link_id)
    RETURNING id INTO made;
    UPDATE public.app_mkt_campaign_link_arrivals SET client_id = cid, attribution_id = made, resolved_at = now() WHERE id = x.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- When a client record is made or gets a phone, the codes that phone sent earlier are credited to their campaigns:
-- the capture queue makes the client after the first message. Never fails the record's save.
CREATE INDEX app_mkt_campaign_link_arrivals_phone ON public.app_mkt_campaign_link_arrivals (phone) WHERE resolved_at IS NULL;
CREATE FUNCTION app_private.mkt_link_arrivals_for_client() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ph text := public.ksa_phone_canon(NEW.data->>'phone_number'); x uuid;
BEGIN
  IF ph IS NULL THEN RETURN NULL; END IF;
  FOR x IN SELECT a.id FROM public.app_mkt_campaign_link_arrivals a WHERE a.resolved_at IS NULL AND a.phone = ph LIMIT 20 LOOP
    PERFORM app_private.mkt_link_arrivals_resolve(x);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_link_arrivals_for_client: %', SQLERRM;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_link_arrivals_new_client AFTER INSERT ON public.records
  FOR EACH ROW WHEN (NEW.data ? 'phone_number') EXECUTE FUNCTION app_private.mkt_link_arrivals_for_client();
CREATE TRIGGER zz_mkt_link_arrivals_client_phone AFTER UPDATE OF data ON public.records
  FOR EACH ROW WHEN (NEW.data->>'phone_number' IS DISTINCT FROM OLD.data->>'phone_number') EXECUTE FUNCTION app_private.mkt_link_arrivals_for_client();

CREATE TRIGGER zz_mkt_campaign_code AFTER INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.flow = 'in' AND NEW.body ~* 'WSL-[0-9a-f]{8}') EXECUTE FUNCTION app_private.mkt_link_from_message();

-- Website requests that came through a campaign's link carry utm_id wsl-<code>: an offline touch for that campaign.
CREATE OR REPLACE FUNCTION app_private.site_lead_touch(p_lead public.app_site_leads) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a jsonb := coalesce(p_lead.attribution, '{}'::jsonb); meta_ad text := a->>'ad_id'; meta_camp text := a->>'campaign_id';
  medium text := lower(coalesce(a->>'utm_medium', ''));
  google_camp text := CASE WHEN coalesce(p_lead.attribution, '{}'::jsonb) ?| ARRAY['gclid', 'gbraid', 'wbraid']
    AND p_lead.attribution->>'utm_id' ~ '^[0-9]{1,20}$' THEN p_lead.attribution->>'utm_id' END; google_credit boolean := false; r record; camp uuid; exec uuid; ad uuid; host text; own text[]; tagged boolean; seen text;
  link public.app_mkt_campaign_links;
BEGIN
  IF lower(coalesce(a->>'utm_id', '')) ~ '^wsl-[0-9a-f]{8}$' THEN
    SELECT * INTO link FROM public.app_mkt_campaign_links WHERE code = substr(lower(a->>'utm_id'), 5);
    IF link.id IS NOT NULL THEN
      RETURN jsonb_build_object('channel', 'offline', 'campaign_id', link.campaign_id, 'link_id', link.id,
        'note', left('Website, campaign link WSL-' || upper(link.code) || ': ' || link.label, 200));
    END IF;
  END IF;
  IF meta_ad IS NOT NULL THEN
    SELECT x.ad_id, x.execution_id, x.campaign_id INTO r FROM public.mos_resolve_ad(meta_ad) x;
    ad := r.ad_id; exec := r.execution_id;
    camp := coalesce(r.campaign_id, (SELECT t.campaign_id FROM public.app_ad_tags t
      WHERE t.meta_ad_id = meta_ad AND t.active AND t.workspace_id = app_private.workspace_of_kind('sales')));
  END IF;
  IF camp IS NULL AND meta_camp IS NOT NULL THEN
    camp := app_private.site_campaign_of(meta_camp);
    IF camp IS NOT NULL AND exec IS NULL THEN
      SELECT CASE WHEN count(*) = 1 THEN (array_agg(e.id))[1] END INTO exec FROM public.mos_campaign_executions e
       WHERE e.campaign_id = camp AND e.platform_campaign_id = meta_camp;
    END IF;
  END IF;
  IF camp IS NULL AND exec IS NULL AND ad IS NULL AND google_camp IS NOT NULL THEN
    camp := app_private.site_google_campaign_of(google_camp);
    google_credit := camp IS NOT NULL;
  END IF;
  seen := concat_ws(' ', 'utm_source=' || nullif(a->>'utm_source', ''), 'utm_medium=' || nullif(a->>'utm_medium', ''),
    'utm_campaign=' || nullif(a->>'utm_campaign', ''), 'ad ' || meta_ad, 'campaign ' || meta_camp,
    CASE WHEN google_credit THEN 'Google campaign ' || google_camp END,
    CASE WHEN a ? 'fbclid' THEN 'a Facebook or Instagram link' END);
  IF coalesce(ad, exec, camp) IS NOT NULL THEN
    RETURN jsonb_build_object('channel', 'paid_ad', 'campaign_id', camp, 'execution_id', exec, 'ad_id', ad, 'note', left('Website: ' || seen, 200));
  END IF;
  IF meta_ad IS NOT NULL OR meta_camp IS NOT NULL OR a ?| ARRAY['gclid', 'gbraid', 'wbraid', 'msclkid', 'ttclid', 'sccid', 'twclid']
     OR medium ~ '^(cpc|ppc|cpm|cpv|paid|paid[_ -]?social|paidsocial|ads?|display|banner|sponsored|retargeting)$' THEN
    RETURN jsonb_build_object('channel', 'other', 'note', left('Website: a paid click whose campaign is not in the app. ' || seen, 200));
  END IF;
  host := regexp_replace(lower(coalesce(substring(coalesce(p_lead.referrer, '') FROM '^[A-Za-z][A-Za-z0-9+.-]*://([^/:?#]+)'), '')), '^www\.', '');
  SELECT coalesce(array_agg(regexp_replace(d, '^www\.', '')), '{}') INTO own FROM public.app_site_settings s, unnest(s.domains) d WHERE s.id;
  IF host = ANY (own) THEN host := ''; END IF;
  tagged := a ?| ARRAY['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'fbclid'];
  IF medium IN ('organic', 'social', 'seo', 'post', 'story', 'bio', 'profile')
     OR (NOT tagged AND p_lead.referrer ~* '^https?://' AND host ~ ('(^|\.)(google\.[a-z.]+|bing\.com|yahoo\.com|duckduckgo\.com|yandex\.[a-z.]+|baidu\.com|ecosia\.org'
       || '|instagram\.com|facebook\.com|fb\.com|threads\.net|tiktok\.com|snapchat\.com|twitter\.com|x\.com|t\.co|linkedin\.com|lnkd\.in|youtube\.com|pinterest\.[a-z.]+|reddit\.com)$')) THEN
    RETURN jsonb_build_object('channel', 'organic', 'note', left('Website: ' || coalesce(nullif(seen, ''), 'from ' || host), 200));
  END IF;
  IF medium = 'referral' OR (NOT tagged AND host <> '') THEN
    RETURN jsonb_build_object('channel', 'referral', 'note', left('Website: ' || coalesce(nullif(seen, ''), 'from ' || host), 200));
  END IF;
  IF NOT tagged THEN RETURN jsonb_build_object('channel', 'direct', 'note', 'Website: no ad tags and no referring site'); END IF;
  RETURN jsonb_build_object('channel', 'other', 'note', left('Website: ' || seen, 200));
END $$;

-- A campaign link counts like an ad: first touch, then the latest, and it records which link.
CREATE OR REPLACE FUNCTION app_private.site_lead_attribute(p_lead public.app_site_leads, p_client uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t jsonb; kind text; made uuid; created_here boolean;
BEGIN
  IF p_lead.attribution_id IS NOT NULL OR p_client IS NULL THEN RETURN p_lead.attribution_id; END IF;
  t := app_private.site_lead_touch(p_lead);
  IF t->>'channel' IN ('paid_ad', 'offline') THEN
    kind := CASE WHEN EXISTS (SELECT 1 FROM public.client_attributions_effective e WHERE e.client_record_id = p_client AND e.touch_type = 'first')
                 THEN 'last' ELSE 'first' END;
  ELSE
    SELECT r.created_at >= p_lead.created_at INTO created_here FROM public.records r WHERE r.id = p_client;
    IF NOT coalesce(created_here, false) OR EXISTS (SELECT 1 FROM public.client_attributions_effective e WHERE e.client_record_id = p_client) THEN
      RETURN NULL;
    END IF;
    kind := 'first';
  END IF;
  INSERT INTO public.client_attributions(client_record_id, campaign_id, execution_id, ad_id, touch_type, occurred_at, source, note, channel, mkt_link_id)
  VALUES (p_client, (t->>'campaign_id')::uuid, (t->>'execution_id')::uuid, (t->>'ad_id')::uuid, kind, p_lead.created_at, 'lead_form', t->>'note', t->>'channel',
    (t->>'link_id')::uuid)
  RETURNING id INTO made;
  UPDATE public.app_site_leads SET attribution_id = made WHERE id = p_lead.id;
  RETURN made;
END $$;

-- ---------------------------------------------------------------- the campaign the agent prepares
-- The person gives the project, the goal and the budget; the agent reads the project's inventory, the company's own
-- past results, the connected platforms and the sales team's pace, and proposes the rest with a reason for each
-- choice. Estimates come only from the company's own results: with none, the proposal says so instead of guessing.
-- p: project_id, goal_kind (sell_units|visits|waitlist|awareness), goal_count, goal_text, budget, starts_on, ends_on,
-- mkt_client_id, mkt_plan_id, unit_type, campaign_id (to propose again for the same campaign), sales_capacity.
CREATE FUNCTION app_private.mkt_campaign_proposal_build(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE tz text := app_private.mkt_tz(); today date := (now() AT TIME ZONE tz)::date; project uuid := nullif(p->>'project_id', '')::uuid;
  budget numeric := app_private.mkt_num(p->>'budget'); goal_kind text := coalesce(nullif(p->>'goal_kind', ''), 'sell_units');
  d jsonb; facts jsonb; available numeric; connected text[]; hist record; cpv numeric; visit_to_sale numeric; weights jsonb; total_w numeric := 0;
  split jsonb := '[]'::jsonb; pl text; w numeric; reserve numeric; tiers jsonb := '[]'::jsonb; f numeric; weekly_visits numeric; weeks numeric;
  start_ date := coalesce(nullif(p->>'starts_on', '')::date, today + 7); end_ date; messages jsonb := '[]'::jsonb; audiences jsonb := '[]'::jsonb;
  landing jsonb; per_platform jsonb := '{}'::jsonb; client uuid; question jsonb; limits jsonb; reasons jsonb;
BEGIN
  IF budget IS NULL OR budget <= 0 THEN RAISE EXCEPTION 'proposal_invalid: budget' USING ERRCODE = 'WS422'; END IF;
  IF goal_kind NOT IN ('sell_units', 'visits', 'waitlist', 'awareness') THEN RAISE EXCEPTION 'proposal_invalid: goal' USING ERRCODE = 'WS422'; END IF;
  SELECT r.data INTO d FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.id = project;
  IF d IS NULL THEN RAISE EXCEPTION 'proposal_invalid: project' USING ERRCODE = 'WS422'; END IF;
  facts := app_private.mw_facts_live(project);
  available := app_private.mkt_num(d->>'available_units');
  client := coalesce(nullif(p->>'mkt_client_id', '')::uuid, app_private.mkt_project_client(project));
  end_ := coalesce(nullif(p->>'ends_on', '')::date, start_ + 55);
  weeks := GREATEST(1, ceil((end_ - start_ + 1) / 7.0));

  -- Platforms this client can advertise on now: its connected ad accounts, and Meta when the company's Meta connection is bound.
  SELECT coalesce(array_agg(DISTINCT CASE s.platform WHEN 'instagram' THEN 'meta' WHEN 'facebook' THEN 'meta' ELSE s.platform END), '{}') INTO connected
    FROM public.app_social_connections s
   WHERE s.health = 'connected' AND s.account_kind IN ('ad_account', 'customer', 'organization', 'business')
     AND s.platform IN ('meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x') AND s.mkt_client_id = client;
  IF NOT 'meta' = ANY (connected) AND EXISTS (SELECT 1 FROM app_private.meta_insights_state s WHERE s.singleton AND s.last_success_at IS NOT NULL)
     AND client = app_private.mkt_default_client() THEN
    connected := connected || 'meta';
  END IF;

  -- The company's own results over the last 180 days, for this client: cost per visit, and visits that became sales.
  WITH recent AS (SELECT c.id FROM public.mos_campaigns c WHERE c.mkt_client_id = client AND c.kind = 'paid'),
  f_ AS (SELECT app_private.mkt_campaign_funnel(ARRAY(SELECT id FROM recent), today - 180, today) AS fu),
  s_ AS (SELECT sum(coalesce((app_private.mkt_campaign_spend(r.id, today - 180, today, (app_private.meta_import_coverage(today - 180, today))->>'state')->>'known_part')::numeric, 0)) AS spend
           FROM recent r)
  SELECT (SELECT spend FROM s_) AS spend,
         (SELECT sum((v->>'visits')::numeric) FROM f_, jsonb_each(f_.fu) e(k, v)) AS visits,
         (SELECT sum((v->>'sales')::numeric) FROM f_, jsonb_each(f_.fu) e(k, v)) AS sales,
         (SELECT count(*) FROM recent) AS campaigns
    INTO hist;
  cpv := CASE WHEN hist.spend > 0 AND hist.visits >= 5 THEN round(hist.spend / hist.visits) END;
  visit_to_sale := CASE WHEN hist.visits >= 20 AND hist.sales > 0 THEN hist.sales / hist.visits END;

  -- Per platform cost per visit, where the company has one.
  SELECT coalesce(jsonb_object_agg(x.platform, x.cpv), '{}'::jsonb) INTO per_platform FROM (
    SELECT k AS platform, round(sum((v->>'spend')::numeric) / NULLIF(sum((v->>'visits')::numeric), 0)) AS cpv
      FROM (SELECT pl2 AS k, jsonb_build_object(
              'spend', coalesce((app_private.mkt_campaign_spend(c.id, today - 180, today, 'covered')->'platforms'->pl2->>'spend')::numeric, 0),
              'visits', CASE WHEN cardinality(c.platforms) = 1 THEN coalesce((app_private.mkt_campaign_funnel(ARRAY[c.id], today - 180, today)->(c.id::text)->>'visits')::numeric, 0) ELSE 0 END) AS v
              FROM public.mos_campaigns c, unnest(c.platforms) pl2 WHERE c.mkt_client_id = client AND c.kind = 'paid') y
     GROUP BY k HAVING sum((v->>'visits')::numeric) >= 5) x;

  -- How each platform serves the goal (the starting weights), then moved toward the cheaper visits the company has seen.
  weights := CASE goal_kind
    WHEN 'sell_units' THEN '{"meta": 45, "google_ads": 30, "snapchat": 20, "tiktok": 15, "x": 5, "linkedin": 5}'
    WHEN 'visits' THEN '{"meta": 40, "google_ads": 35, "snapchat": 20, "tiktok": 15, "x": 5, "linkedin": 5}'
    WHEN 'waitlist' THEN '{"meta": 45, "snapchat": 25, "tiktok": 25, "google_ads": 15, "x": 5, "linkedin": 5}'
    ELSE '{"meta": 35, "snapchat": 30, "tiktok": 30, "x": 10, "google_ads": 10, "linkedin": 5}' END::jsonb;
  reasons := jsonb_build_object(
    'meta', jsonb_build_array('يصل إلى العائلات والمهتمين بالسكن، ويتيح تجربة أكثر من رسالة', 'Reaches families and home seekers, and lets several messages be tested'),
    'google_ads', jsonb_build_array('يصل إلى من يبحث الآن عن وحدة مثلها', 'Reaches people searching for a home like this right now'),
    'snapchat', jsonb_build_array('حضور قوي لدى جمهور المنطقة، ومناسب للجولات المصورة', 'Strong local reach, and suited to filmed walk-throughs'),
    'tiktok', jsonb_build_array('يوسع الوصول بمقاطع قصيرة عن المشروع', 'Widens reach with short videos of the project'),
    'x', jsonb_build_array('يصل إلى المتابعين للأخبار العقارية', 'Reaches people who follow property news'),
    'linkedin', jsonb_build_array('يصل إلى المهنيين وأصحاب القرار', 'Reaches professionals and decision makers'));
  FOREACH pl IN ARRAY connected LOOP
    w := coalesce((weights->>pl)::numeric, 5);
    IF cpv IS NOT NULL AND per_platform ? pl THEN w := w * LEAST(2, GREATEST(0.5, cpv / NULLIF((per_platform->>pl)::numeric, 0))); END IF;
    weights := weights || jsonb_build_object(pl, w);
    total_w := total_w + w;
  END LOOP;
  reserve := round(budget * 0.05);
  IF total_w > 0 THEN
    FOREACH pl IN ARRAY connected LOOP
      split := split || jsonb_build_array(jsonb_build_object('platform', pl,
        'amount', round((budget - reserve) * (weights->>pl)::numeric / total_w / 100) * 100,
        'share', round((weights->>pl)::numeric * 95 / total_w),
        'reason_ar', reasons->pl->>0, 'reason_en', reasons->pl->>1,
        'cost_per_visit_seen', per_platform->pl));
    END LOOP;
    split := split || jsonb_build_array(jsonb_build_object('platform', 'reserve', 'amount', reserve, 'share', 5,
      'reason_ar', 'احتياطي لدعم الإعلان الأفضل بعد أسبوعين', 'reason_en', 'Held back to back the best ad after two weeks'));
  END IF;

  -- What each budget can be expected to bring, from the company's own cost per visit. No history: no numbers.
  FOREACH f IN ARRAY ARRAY[0.5, 1.0, 1.5] LOOP
    tiers := tiers || jsonb_build_array(jsonb_build_object('budget', round(budget * f / 1000) * 1000,
      'visits_low', CASE WHEN cpv IS NOT NULL THEN floor(budget * f / cpv * 0.85) END,
      'visits_high', CASE WHEN cpv IS NOT NULL THEN ceil(budget * f / cpv * 1.0) END,
      'sales_low', CASE WHEN cpv IS NOT NULL AND visit_to_sale IS NOT NULL THEN floor(budget * f / cpv * 0.85 * visit_to_sale) END,
      'sales_high', CASE WHEN cpv IS NOT NULL AND visit_to_sale IS NOT NULL THEN ceil(budget * f / cpv * visit_to_sale) END,
      'chosen', f = 1.0));
  END LOOP;

  -- The messages to test, from the project's approved facts (never a price or promise that is not in them).
  IF facts->'quotable'->>'area' IS NOT NULL THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'space', 'title_ar', 'المساحة', 'title_en', 'Space',
      'line_ar', 'مساحات ' || (facts->'quotable'->>'area') || ' م²', 'line_en', 'Homes of ' || (facts->'quotable'->>'area') || ' m²',
      'platforms', to_jsonb(ARRAY(SELECT x FROM unnest(connected) x WHERE x IN ('meta', 'snapchat', 'tiktok')))));
  END IF;
  IF facts->'quotable'->>'price' IS NOT NULL THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'price', 'title_ar', 'السعر', 'title_en', 'Price',
      'line_ar', 'الأسعار ' || (facts->'quotable'->>'price'), 'line_en', 'Prices ' || (facts->'quotable'->>'price'),
      'platforms', to_jsonb(connected)));
  END IF;
  IF coalesce(facts->'quotable'->>'location', facts->'quotable'->>'city_name') IS NOT NULL THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'location', 'title_ar', 'الموقع', 'title_en', 'Location',
      'line_ar', coalesce(facts->'quotable'->>'location', facts->'quotable'->>'city_name'), 'line_en', coalesce(facts->'quotable'->>'location', facts->'quotable'->>'city_name'),
      'platforms', to_jsonb(ARRAY(SELECT x FROM unnest(connected) x WHERE x IN ('meta', 'snapchat')))));
  END IF;
  IF facts->'quotable'->>'payment_plan_summary' IS NOT NULL OR facts->'quotable'->>'down_payment_percent' IS NOT NULL THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'payment', 'title_ar', 'خطة الدفع', 'title_en', 'Payment plan',
      'line_ar', coalesce(facts->'quotable'->>'payment_plan_summary', 'دفعة أولى ' || (facts->'quotable'->>'down_payment_percent') || '%'),
      'line_en', coalesce(facts->'quotable'->>'payment_plan_summary', (facts->'quotable'->>'down_payment_percent') || '% down payment'),
      'platforms', to_jsonb(connected)));
  END IF;
  IF 'google_ads' = ANY (connected) THEN
    messages := messages || jsonb_build_array(jsonb_build_object('angle', 'search', 'title_ar', 'إعلان بحث', 'title_en', 'Search ad',
      'line_ar', concat_ws(' | ', d->>'project_name', facts->'quotable'->>'area', facts->'quotable'->>'price'),
      'line_en', concat_ws(' | ', d->>'project_name', facts->'quotable'->>'area', facts->'quotable'->>'price'), 'platforms', '["google_ads"]'::jsonb));
  END IF;

  audiences := jsonb_build_array(
    jsonb_build_object('ar', 'المهتمون بالسكن في ' || coalesce(facts->'quotable'->>'city_name', 'منطقة المشروع'),
                       'en', 'Home seekers in ' || coalesce(facts->'quotable'->>'city_name', 'the project''s area'), 'kind', 'interest'));
  IF 'google_ads' = ANY (connected) THEN
    audiences := audiences || jsonb_build_array(jsonb_build_object('ar', 'من يبحث عن الشراء بكلمات المشروع ونوع الوحدة',
      'en', 'People searching to buy, by the project''s words and unit type', 'kind', 'search'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_site_settings s WHERE s.id) THEN
    audiences := audiences || jsonb_build_array(jsonb_build_object('ar', 'زاروا صفحة المشروع ولم يطلبوا', 'en', 'Visited the project page and did not ask', 'kind', 'retarget'));
  END IF;
  audiences := audiences || jsonb_build_array(jsonb_build_object('ar', 'يُستبعد من حجز أو اشترى', 'en', 'People who booked or bought are left out', 'kind', 'exclude'));

  landing := CASE WHEN EXISTS (SELECT 1 FROM public.app_site_settings s WHERE s.id)
    THEN jsonb_build_object('kind', 'website', 'ar', 'صفحة المشروع على موقع الشركة بأسعاره الحالية', 'en', 'The project''s page on the company website, at its current prices')
    ELSE jsonb_build_object('kind', 'whatsapp', 'ar', 'محادثة واتساب مع فريق المبيعات', 'en', 'A WhatsApp chat with the sales team') END;

  -- The sales team's pace: visits per week over the last four weeks, against what the campaign would bring.
  SELECT count(*) / 4.0 INTO weekly_visits FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'
   WHERE r.created_at > now() - interval '28 days';
  question := CASE WHEN cpv IS NOT NULL THEN jsonb_build_object('expected_weekly_visits', ceil(budget / cpv / weeks), 'current_weekly_visits', round(weekly_visits),
    'ar', 'هل يستطيع فريق المبيعات استقبال ' || ceil(budget / cpv / weeks) || ' زيارات أسبوعيًا؟ المعدل الحالي ' || round(weekly_visits) || ' للمشاريع كلها.',
    'en', 'Can the sales team take ' || ceil(budget / cpv / weeks) || ' visits a week? The current pace is ' || round(weekly_visits) || ' across all projects.') END;

  limits := jsonb_build_object('max_total', budget, 'shift_pct', 20, 'pause_cost_per_visit', CASE WHEN cpv IS NOT NULL THEN round(cpv * 1.5) END,
    'pause_after_visits', 5, 'stop_units_left', CASE WHEN available IS NOT NULL AND available > 4 THEN 2 END);

  RETURN jsonb_build_object('engine', 'wassel-campaign-1', 'project_id', project, 'project_name', d->>'project_name',
    'goal_kind', goal_kind, 'goal_count', app_private.mkt_num(p->>'goal_count'), 'goal_text', nullif(btrim(coalesce(p->>'goal_text', '')), ''),
    'budget', budget, 'starts_on', start_, 'ends_on', end_, 'weeks', weeks,
    'inventory', jsonb_build_object('available_units', available, 'price', facts->'quotable'->'price', 'area', facts->'quotable'->'area',
      'unit_types', facts->'quotable'->'unit_types', 'sold_out', facts->'quotable'->'sold_out'),
    'history', jsonb_build_object('campaigns', hist.campaigns, 'spend', hist.spend, 'visits', hist.visits, 'sales', hist.sales,
      'cost_per_visit', cpv, 'visit_to_sale', round(visit_to_sale, 3), 'per_platform', per_platform),
    'platforms', split, 'connected', to_jsonb(connected), 'tiers', tiers, 'audiences', audiences, 'messages', messages, 'landing', landing,
    'limits', limits, 'question', question,
    'steps', jsonb_build_array(
      jsonb_build_object('ar', 'قرأ المخزون', 'en', 'Read the inventory', 'detail', available),
      jsonb_build_object('ar', 'راجع نتائج حملات الشركة', 'en', 'Reviewed the company''s campaign results', 'detail', cpv),
      jsonb_build_object('ar', 'حدد الجمهور والمنصات المربوطة', 'en', 'Chose the audience and the connected platforms', 'detail', cardinality(connected)),
      jsonb_build_object('ar', 'وزّع الميزانية', 'en', 'Split the budget', 'detail', budget)));
END $$;

CREATE FUNCTION public.app_mkt_campaign_propose(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.agent_request'); plan jsonb; cid uuid := nullif(p->>'campaign_id', '')::uuid; c public.mos_campaigns;
  pid uuid; old uuid; client uuid := nullif(p->>'mkt_client_id', '')::uuid; project uuid := nullif(p->>'project_id', '')::uuid;
BEGIN
  IF client IS NOT NULL THEN PERFORM app_private.mkt_require_client(client); END IF;
  IF project IS NOT NULL AND client IS NULL AND NOT app_private.mkt_client_visible(app_private.mkt_project_client(project)) THEN
    RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403';
  END IF;
  plan := app_private.mkt_campaign_proposal_build(p);
  IF cid IS NULL THEN
    INSERT INTO public.mos_campaigns(name, kind, platforms, project_id, mkt_client_id, mkt_identity_id, mkt_plan_id, starts_on, ends_on, budget_total, objective, goal,
        origin, status, created_by_user_id)
    VALUES (left(coalesce(nullif(btrim(coalesce(p->>'name', '')), ''), (plan->>'project_name') || ' · ' || CASE plan->>'goal_kind'
              WHEN 'sell_units' THEN 'بيع وحدات' WHEN 'visits' THEN 'زيارات للموقع' WHEN 'waitlist' THEN 'قائمة اهتمام' ELSE 'حضور وثقة' END), 160),
        'paid', ARRAY(SELECT x->>'platform' FROM jsonb_array_elements(plan->'platforms') x WHERE x->>'platform' <> 'reserve'),
        project, coalesce(client, app_private.mkt_project_client(project), app_private.mkt_default_client()), app_private.mkt_default_identity(),
        nullif(p->>'mkt_plan_id', '')::uuid, (plan->>'starts_on')::date, (plan->>'ends_on')::date, (plan->>'budget')::numeric,
        CASE plan->>'goal_kind' WHEN 'sell_units' THEN 'sales' WHEN 'visits' THEN 'traffic' WHEN 'waitlist' THEN 'leads' ELSE 'awareness' END,
        plan->>'goal_text', 'agent', 'planning', me)
    RETURNING * INTO c;
  ELSE
    c := app_private.mkt_campaign_require(cid);
    IF c.origin <> 'agent' THEN RAISE EXCEPTION 'proposal_invalid: Only a campaign the agent prepares has a proposal' USING ERRCODE = 'WS422'; END IF;
  END IF;
  SELECT id INTO old FROM public.app_mkt_campaign_proposals WHERE campaign_id = c.id AND status = 'proposed' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF old IS NOT NULL THEN UPDATE public.app_mkt_campaign_proposals SET status = 'superseded', updated_at = now() WHERE id = old; END IF;
  INSERT INTO public.app_mkt_campaign_proposals(campaign_id, status, input, plan, feasibility, engine_version, created_by_user_id)
  VALUES (c.id, 'proposed', p - 'campaign_id', plan, jsonb_build_object('question', plan->'question', 'history', plan->'history'), plan->>'engine', me)
  RETURNING id INTO pid;
  IF old IS NOT NULL THEN UPDATE public.app_mkt_campaign_proposals SET superseded_by = pid WHERE id = old; END IF;
  INSERT INTO public.app_mkt_campaign_actions(campaign_id, source, kind, reason_ar, reason_en, evidence, mode, status)
  VALUES (c.id, 'agent', 'note', 'جهّز الوكيل مقترح الحملة', 'The agent prepared the campaign proposal', jsonb_build_object('proposal_id', pid), 'log', 'done');
  RETURN jsonb_build_object('campaign_id', c.id, 'proposal_id', pid);
END $$;

-- A person edits the proposal (platform split, audiences, messages, limits, dates, budget) before approving it.
CREATE FUNCTION public.app_mkt_campaign_proposal_edit(p_campaign uuid, p_plan jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.agent_request'); c public.mos_campaigns := app_private.mkt_campaign_require(p_campaign);
  cur public.app_mkt_campaign_proposals; merged jsonb; pid uuid; split_sum numeric;
BEGIN
  SELECT * INTO cur FROM public.app_mkt_campaign_proposals WHERE campaign_id = c.id AND status = 'proposed' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF cur.id IS NULL THEN RAISE EXCEPTION 'proposal_missing: There is no proposal waiting' USING ERRCODE = 'WS409'; END IF;
  IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'proposal_invalid' USING ERRCODE = 'WS422'; END IF;
  merged := cur.plan || (p_plan - ARRAY['engine', 'history', 'inventory', 'project_id', 'project_name', 'connected']);
  IF app_private.mkt_num(merged->>'budget') IS NULL OR (merged->>'budget')::numeric <= 0 THEN RAISE EXCEPTION 'proposal_invalid: budget' USING ERRCODE = 'WS422'; END IF;
  SELECT sum((x->>'amount')::numeric) INTO split_sum FROM jsonb_array_elements(merged->'platforms') x;
  IF split_sum IS NOT NULL AND split_sum > (merged->>'budget')::numeric THEN
    RAISE EXCEPTION 'proposal_invalid: The platform amounts add up to more than the budget' USING ERRCODE = 'WS422';
  END IF;
  IF app_private.mkt_num(merged->'limits'->>'max_total') IS NULL OR (merged->'limits'->>'max_total')::numeric > (merged->>'budget')::numeric THEN
    merged := jsonb_set(merged, '{limits,max_total}', to_jsonb((merged->>'budget')::numeric));
  END IF;
  UPDATE public.app_mkt_campaign_proposals SET status = 'superseded', updated_at = now() WHERE id = cur.id;
  INSERT INTO public.app_mkt_campaign_proposals(campaign_id, status, input, plan, feasibility, engine_version, created_by_user_id)
  VALUES (c.id, 'proposed', cur.input, merged || jsonb_build_object('edited_by_person', true), cur.feasibility, cur.engine_version, me) RETURNING id INTO pid;
  UPDATE public.app_mkt_campaign_proposals SET superseded_by = pid WHERE id = cur.id;
  UPDATE public.mos_campaigns SET budget_total = (merged->>'budget')::numeric, starts_on = coalesce((merged->>'starts_on')::date, starts_on),
    ends_on = coalesce((merged->>'ends_on')::date, ends_on),
    platforms = ARRAY(SELECT DISTINCT x->>'platform' FROM jsonb_array_elements(merged->'platforms') x
                      WHERE x->>'platform' IN ('meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x') AND coalesce((x->>'amount')::numeric, 0) > 0),
    updated_at = now() WHERE id = c.id;
  RETURN jsonb_build_object('proposal_id', pid);
END $$;

-- Approve: the budget, the platforms and what the agent may change without asking. Launch at each platform waits
-- for its own step (the paused campaign is made at the platform; switching it on is campaigns.activate's), so
-- approving never spends by itself. Discard: the campaign is cancelled with its proposal.
-- Approving or setting aside the open proposal: by a person, or by the client's answer in the approvals list.
CREATE FUNCTION app_private.mkt_proposal_decide(p_campaign uuid, p_decision text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := p_actor; c public.mos_campaigns;
  cur public.app_mkt_campaign_proposals; decision text := p_decision; pl jsonb;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = p_campaign;
  SELECT * INTO cur FROM public.app_mkt_campaign_proposals WHERE campaign_id = c.id AND status = 'proposed' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF cur.id IS NULL THEN RAISE EXCEPTION 'proposal_missing: There is no proposal waiting' USING ERRCODE = 'WS409'; END IF;
  IF decision NOT IN ('approve', 'discard') THEN RAISE EXCEPTION 'proposal_invalid: decision' USING ERRCODE = 'WS422'; END IF;
  IF decision = 'discard' THEN
    UPDATE public.app_mkt_campaign_proposals SET status = 'discarded', updated_at = now() WHERE id = cur.id;
    UPDATE public.mos_campaigns SET status = 'cancelled', updated_at = now() WHERE id = c.id AND status = 'planning';
    INSERT INTO public.app_mkt_campaign_actions(campaign_id, source, kind, reason_ar, reason_en, mode, status, decided_by, decided_at)
    VALUES (c.id, 'person', 'note', 'استُبعد مقترح الوكيل', 'The agent''s proposal was set aside', 'log', 'done', me, now());
    RETURN jsonb_build_object('status', 'discarded');
  END IF;
  UPDATE public.app_mkt_campaign_proposals SET status = 'approved', approved_at = now(), approved_by_user_id = me, updated_at = now() WHERE id = cur.id;
  UPDATE public.mos_campaigns SET budget_approved = (cur.plan->>'budget')::numeric, budget_total = (cur.plan->>'budget')::numeric,
    budget_approved_at = now(), budget_approved_by = me, agent_state = 'on',
    agent_limits = coalesce(cur.plan->'limits', '{}'::jsonb) || jsonb_build_object('max_total', (cur.plan->>'budget')::numeric),
    updated_at = now()
   WHERE id = c.id;
  INSERT INTO public.app_mkt_campaign_actions(campaign_id, source, kind, reason_ar, reason_en, evidence, mode, status, decided_by, decided_at)
  VALUES (c.id, 'person', 'note', 'اعتُمدت الحملة وميزانيتها وحدود تصرف الوكيل', 'The campaign, its budget and the agent''s limits were approved',
    jsonb_build_object('proposal_id', cur.id, 'budget', cur.plan->'budget', 'limits', cur.plan->'limits'), 'log', 'done', me, now());
  -- One launch step per platform: made paused at the platform by its own step, then switched on by campaigns.activate.
  FOR pl IN SELECT x FROM jsonb_array_elements(cur.plan->'platforms') x
             WHERE x->>'platform' IN ('meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x') AND coalesce((x->>'amount')::numeric, 0) > 0 LOOP
    INSERT INTO public.app_mkt_campaign_actions(campaign_id, source, kind, platform, target, reason_ar, reason_en, mode, status, waiting_for, decided_by, decided_at)
    VALUES (c.id, 'agent', 'launch', pl->>'platform', jsonb_build_object('amount', pl->'amount', 'starts_on', cur.plan->'starts_on', 'ends_on', cur.plan->'ends_on'),
      'إطلاق الحملة على المنصة بالمبلغ المعتمد', 'Launch the campaign on this platform with the approved amount', 'act', 'waiting', 'launch_by_person', me, now());
  END LOOP;
  RETURN jsonb_build_object('status', 'approved');
END $$;

CREATE FUNCTION public.app_mkt_campaign_proposal_decide(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.agent_approve'); c public.mos_campaigns := app_private.mkt_campaign_require(nullif(p->>'campaign_id', '')::uuid);
BEGIN
  IF p->>'decision' = 'approve' AND EXISTS (SELECT 1 FROM public.app_mkt_campaign_proposals x WHERE x.campaign_id = c.id AND x.status = 'proposed'
       AND x.approval_status IS NOT NULL AND x.approval_status <> 'approved') THEN
    RAISE EXCEPTION 'approval_path_open: The client''s spend approval is not complete yet' USING ERRCODE = 'WS409';
  END IF;
  RETURN app_private.mkt_proposal_decide(c.id, p->>'decision', me);
END $$;

-- Switch the agent on or off for a campaign, or change what it may do (within the approved budget).
CREATE FUNCTION public.app_mkt_campaign_agent_set(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.agent_approve'); c public.mos_campaigns := app_private.mkt_campaign_require(nullif(p->>'campaign_id', '')::uuid);
  lim jsonb := coalesce(p->'limits', c.agent_limits); state_ text := coalesce(nullif(p->>'state', ''), c.agent_state);
BEGIN
  IF state_ NOT IN ('on', 'stopped') THEN RAISE EXCEPTION 'agent_invalid: state' USING ERRCODE = 'WS422'; END IF;
  IF state_ = 'on' AND c.budget_approved IS NULL THEN RAISE EXCEPTION 'agent_invalid: The campaign needs an approved budget first' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(lim) IS DISTINCT FROM 'object'
     OR (lim ? 'shift_pct' AND (app_private.mkt_num(lim->>'shift_pct') IS NULL OR (lim->>'shift_pct')::numeric NOT BETWEEN 0 AND 50))
     OR (lim ? 'pause_cost_per_visit' AND lim->>'pause_cost_per_visit' IS NOT NULL AND app_private.mkt_num(lim->>'pause_cost_per_visit') IS NULL)
     OR (lim ? 'pause_after_visits' AND (app_private.mkt_num(lim->>'pause_after_visits') IS NULL OR (lim->>'pause_after_visits')::numeric NOT BETWEEN 1 AND 100)) THEN
    RAISE EXCEPTION 'agent_invalid: limits' USING ERRCODE = 'WS422';
  END IF;
  -- The ceiling is the approved budget, always: raising it is a budget request.
  lim := lim || jsonb_build_object('max_total', c.budget_approved);
  UPDATE public.mos_campaigns SET agent_state = state_, agent_limits = lim, updated_at = now() WHERE id = c.id;
  INSERT INTO public.app_mkt_campaign_actions(campaign_id, source, kind, reason_ar, reason_en, evidence, mode, status, decided_by, decided_at)
  VALUES (c.id, 'person', 'note',
    CASE WHEN state_ = 'stopped' THEN 'أُوقف تصرف الوكيل في الحملة' WHEN c.agent_state <> 'on' THEN 'شُغّل تصرف الوكيل في الحملة' ELSE 'عُدّلت حدود تصرف الوكيل' END,
    CASE WHEN state_ = 'stopped' THEN 'The agent was stopped on this campaign' WHEN c.agent_state <> 'on' THEN 'The agent was switched on for this campaign' ELSE 'The agent''s limits were changed' END,
    jsonb_build_object('limits', lim), 'log', 'done', me, now());
  RETURN jsonb_build_object('state', state_, 'limits', lim);
END $$;

-- ---------------------------------------------------------------- deciding suggested changes
CREATE FUNCTION public.app_mkt_campaign_action_decide(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.actions_decide'); a public.app_mkt_campaign_actions; decision text := p->>'decision';
BEGIN
  SELECT * INTO a FROM public.app_mkt_campaign_actions WHERE id = nullif(p->>'id', '')::uuid FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'action_missing' USING ERRCODE = 'WS404'; END IF;
  IF a.campaign_id IS NOT NULL THEN PERFORM app_private.mkt_campaign_require(a.campaign_id);
  ELSIF NOT EXISTS (SELECT 1 FROM public.app_marketing_rules r WHERE r.id = a.rule_id AND r.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN
    RAISE EXCEPTION 'action_missing' USING ERRCODE = 'WS404';
  END IF;
  IF a.status NOT IN ('proposed', 'waiting') THEN RAISE EXCEPTION 'action_decided: Someone already decided this' USING ERRCODE = 'WS409'; END IF;
  IF decision NOT IN ('approve', 'refuse', 'done') THEN RAISE EXCEPTION 'action_invalid: decision' USING ERRCODE = 'WS422'; END IF;
  -- A budget increase is a budget request: it goes to the people who decide budgets.
  -- Refused, as a person's request is, while another budget request or a proposal waits: the raise never rides on
  -- someone else's request.
  IF decision = 'approve' AND a.kind = 'raise_budget' THEN
    IF EXISTS (SELECT 1 FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = a.campaign_id AND b.status = 'pending') THEN
      RAISE EXCEPTION 'budget_request_open: This campaign already has a budget request waiting' USING ERRCODE = 'WS409';
    END IF;
    IF EXISTS (SELECT 1 FROM public.app_mkt_campaign_proposals x WHERE x.campaign_id = a.campaign_id AND x.status = 'proposed') THEN
      RAISE EXCEPTION 'proposal_open: The agent''s proposal is waiting for approval' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_mkt_campaign_budget_requests(campaign_id, amount, kind, reason_ar, reason_en, source, requested_by)
    VALUES (a.campaign_id, (a.target->>'amount')::numeric, 'increase', a.reason_ar, a.reason_en, a.source, me);
    UPDATE public.app_mkt_campaign_actions SET status = 'waiting', waiting_for = 'budget_approval', decided_by = me, decided_at = now() WHERE id = a.id;
    RETURN jsonb_build_object('status', 'waiting');
  END IF;
  -- A launch the person made at the platform by hand is marked done.
  IF decision = 'done' THEN
    IF a.kind <> 'launch' THEN RAISE EXCEPTION 'action_invalid: decision' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_mkt_campaign_actions SET status = 'done', done_at = now(), decided_by = me, decided_at = now() WHERE id = a.id;
    UPDATE public.mos_campaigns SET status = 'active', updated_at = now() WHERE id = a.campaign_id AND status = 'planning';
    RETURN jsonb_build_object('status', 'done');
  END IF;
  UPDATE public.app_mkt_campaign_actions SET status = CASE decision WHEN 'approve' THEN 'approved' ELSE 'refused' END, waiting_for = NULL,
    decided_by = me, decided_at = now() WHERE id = a.id;
  RETURN jsonb_build_object('status', CASE decision WHEN 'approve' THEN 'approved' ELSE 'refused' END);
END $$;

-- The server's queue: approved changes to carry out, and the record of what happened. Service role only.
CREATE FUNCTION public.app_mkt_campaign_actions_due(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'platform', a.platform, 'target', a.target, 'campaign_id', a.campaign_id,
           'meta_campaign_ids', CASE WHEN a.campaign_id IS NOT NULL THEN to_jsonb(app_private.meta_campaigns_of(a.campaign_id)) END) ORDER BY a.created_at), '[]'::jsonb)
    FROM (SELECT * FROM public.app_mkt_campaign_actions x WHERE x.status = 'approved' ORDER BY x.created_at LIMIT GREATEST(1, LEAST(p_limit, 100))) a
$$;

CREATE FUNCTION public.app_mkt_campaign_action_result(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st text := p->>'status';
BEGIN
  IF st NOT IN ('done', 'failed', 'waiting') THEN RAISE EXCEPTION 'action_invalid: status' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_mkt_campaign_actions SET status = st, waiting_for = CASE WHEN st = 'waiting' THEN p->>'waiting_for' END,
    done_at = CASE WHEN st IN ('done', 'failed') THEN now() END, result = p->'result'
   WHERE id = nullif(p->>'id', '')::uuid AND status = 'approved';
  -- Stopping a campaign at the platform stops it here too.
  IF st = 'done' THEN
    UPDATE public.mos_campaigns c SET status = 'paused', updated_at = now()
      FROM public.app_mkt_campaign_actions a WHERE a.id = nullif(p->>'id', '')::uuid AND a.kind = 'stop_campaign' AND c.id = a.campaign_id AND c.status = 'active';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- rules that alert, suggest or act
-- mode: alert (default; tells people), suggest (adds a change for a person to accept), act (carries it out within an
-- approved campaign, as far as the platform's switches allow). action: pause (the matched Meta object),
-- stop_campaign (every Meta campaign of the app campaign), raise_budget (a budget request). level app_campaign checks
-- the app's own campaigns: spend against budget, pace, cost per visit or booking, and units left in the project.
CREATE OR REPLACE FUNCTION app_private.mw_rule_valid(d jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb; out jsonb; lvl text := d->>'level'; metrics text[];
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'rule_invalid: definition' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(lvl, '') NOT IN ('campaign', 'adset', 'ad', 'app_campaign') THEN RAISE EXCEPTION 'rule_invalid: level' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'window_days', '') !~ '^[0-9]{1,2}$' OR (d->>'window_days')::int NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'rule_invalid: window_days' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(d->'conditions') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'conditions') NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'rule_invalid: conditions' USING ERRCODE = 'WS422'; END IF;
  metrics := CASE WHEN lvl = 'app_campaign'
    THEN ARRAY['spend', 'budget_used_pct', 'pace_pct', 'units_left', 'interested', 'visits', 'bookings', 'cost_per_visit', 'cost_per_booking', 'cost_per_interested']
    ELSE ARRAY['spend', 'impressions', 'link_clicks', 'ctr', 'conversations', 'cost_per_conversation', 'leads', 'cost_per_lead', 'visits', 'cost_per_visit'] END;
  FOR c IN SELECT value FROM jsonb_array_elements(d->'conditions') LOOP
    IF NOT coalesce(c->>'metric', '') = ANY (metrics)
       OR coalesce(c->>'op', '') NOT IN ('>', '>=', '<', '<=') OR jsonb_typeof(c->'value') IS DISTINCT FROM 'number' OR (c->>'value')::numeric < 0 THEN
      RAISE EXCEPTION 'rule_invalid: condition' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF d ? 'min_spend' AND (jsonb_typeof(d->'min_spend') IS DISTINCT FROM 'number' OR (d->>'min_spend')::numeric < 0) THEN RAISE EXCEPTION 'rule_invalid: min_spend' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'cooldown_hours', '') !~ '^[0-9]{1,3}$' OR (d->>'cooldown_hours')::int NOT BETWEEN 1 AND 168 THEN RAISE EXCEPTION 'rule_invalid: cooldown_hours' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'max_notices_per_day', '') !~ '^[0-9]{1,2}$' OR (d->>'max_notices_per_day')::int NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'rule_invalid: max_notices_per_day' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'cadence_minutes', '60') !~ '^[0-9]{2,4}$' OR coalesce(d->>'cadence_minutes', '60')::int NOT BETWEEN 15 AND 1440 THEN RAISE EXCEPTION 'rule_invalid: cadence_minutes' USING ERRCODE = 'WS422'; END IF;
  IF d ? 'meta_ids' AND (jsonb_typeof(d->'meta_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'meta_ids') > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(d->'meta_ids') x WHERE x !~ '^[0-9]{5,25}$')) THEN RAISE EXCEPTION 'rule_invalid: meta_ids' USING ERRCODE = 'WS422'; END IF;
  IF d ? 'campaign_ids' AND (jsonb_typeof(d->'campaign_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'campaign_ids') > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(d->'campaign_ids') x WHERE x !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
    RAISE EXCEPTION 'rule_invalid: campaign_ids' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_typeof(coalesce(d->'recipients', '[]'::jsonb)) IS DISTINCT FROM 'array' OR jsonb_array_length(coalesce(d->'recipients', '[]'::jsonb)) > 10
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(d->'recipients', '[]'::jsonb)) x WHERE x !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'rule_invalid: recipients' USING ERRCODE = 'WS422';
  END IF;
  IF coalesce(d->>'mode', 'alert') NOT IN ('alert', 'suggest', 'act') THEN RAISE EXCEPTION 'rule_invalid: mode' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'mode', 'alert') <> 'alert' THEN
    IF jsonb_typeof(d->'action') IS DISTINCT FROM 'object' OR coalesce(d->'action'->>'kind', '') NOT IN ('pause', 'stop_campaign', 'raise_budget') THEN
      RAISE EXCEPTION 'rule_invalid: action' USING ERRCODE = 'WS422';
    END IF;
    IF d->'action'->>'kind' = 'pause' AND lvl = 'app_campaign' THEN RAISE EXCEPTION 'rule_invalid: action' USING ERRCODE = 'WS422'; END IF;
    IF d->'action'->>'kind' IN ('stop_campaign', 'raise_budget') AND lvl <> 'app_campaign' THEN RAISE EXCEPTION 'rule_invalid: action' USING ERRCODE = 'WS422'; END IF;
    IF d->'action'->>'kind' = 'raise_budget' AND (jsonb_typeof(d->'action'->'amount') IS DISTINCT FROM 'number' OR (d->'action'->>'amount')::numeric <= 0) THEN
      RAISE EXCEPTION 'rule_invalid: action' USING ERRCODE = 'WS422';
    END IF;
    -- A budget increase is always a request a person decides, whatever the rule's mode.
  END IF;
  out := jsonb_build_object('level', lvl, 'window_days', (d->>'window_days')::int, 'conditions', d->'conditions',
    'cooldown_hours', (d->>'cooldown_hours')::int, 'max_notices_per_day', (d->>'max_notices_per_day')::int,
    'cadence_minutes', coalesce(d->>'cadence_minutes', '60')::int, 'include_paused', coalesce((d->>'include_paused')::boolean, false),
    'recipients', coalesce(d->'recipients', '[]'::jsonb), 'mode', coalesce(d->>'mode', 'alert'));
  IF coalesce(d->>'mode', 'alert') <> 'alert' THEN
    out := out || jsonb_build_object('action', jsonb_strip_nulls(jsonb_build_object('kind', d->'action'->>'kind', 'amount', d->'action'->'amount')));
  END IF;
  IF d ? 'min_spend' THEN out := out || jsonb_build_object('min_spend', d->'min_spend'); END IF;
  IF d ? 'meta_ids' AND jsonb_array_length(d->'meta_ids') > 0 THEN out := out || jsonb_build_object('meta_ids', d->'meta_ids'); END IF;
  IF d ? 'campaign_ids' AND jsonb_array_length(d->'campaign_ids') > 0 THEN out := out || jsonb_build_object('campaign_ids', d->'campaign_ids'); END IF;
  RETURN out;
END $$;

-- A rule that suggests or acts needs rules.act, however it is saved.
CREATE FUNCTION app_private.mkt_rule_mode_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND coalesce(NEW.definition->>'mode', 'alert') <> 'alert'
     AND (TG_OP = 'INSERT' OR NEW.definition->'mode' IS DISTINCT FROM OLD.definition->'mode' OR NEW.definition->'action' IS DISTINCT FROM OLD.definition->'action')
     AND NOT app_private.has('marketing', 'rules.act') THEN
    RAISE EXCEPTION 'access_denied: rules.act is needed' USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ab_mkt_rule_mode BEFORE INSERT OR UPDATE ON public.app_marketing_rules
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_rule_mode_guard();

-- The existing evaluator checks Meta objects; it becomes the "meta" half and gains visits and cost per visit.
ALTER FUNCTION app_private.mw_rule_check(uuid, uuid) RENAME TO mw_rule_check_meta;

-- Visits credited to a Meta object over a window, for the Meta half's visit metrics.
CREATE FUNCTION app_private.mkt_meta_object_visits(p_level text, p_meta_id text, p_from date, p_to date) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT count(*)::int FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'
   WHERE (r.created_at AT TIME ZONE app_private.mkt_tz())::date BETWEEN p_from AND p_to
     AND app_private.attribution_effective(r.id, 'last')->>(CASE p_level WHEN 'ad' THEN 'meta_ad_id' WHEN 'adset' THEN 'meta_adset_id' ELSE 'meta_campaign_id' END) = p_meta_id
$$;

-- The app's own campaigns, checked against a rule.
CREATE FUNCTION app_private.mkt_campaign_rule_check(p_rule uuid, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_marketing_rules; d jsonb; tz text := app_private.mkt_tz(); t date := (now() AT TIME ZONE tz)::date; f date; cov jsonb;
  run uuid := gen_random_uuid(); c public.mos_campaigns; m jsonb; cond_ jsonb; v numeric; lim numeric; cond boolean; any_false boolean; any_unknown boolean;
  outcome text; why text; notify boolean; recipients uuid[]; deliver boolean; quiet text; names text[] := '{}'; sp jsonb; life jsonb; fu jsonb; days int; elapsed int;
  n_checked int := 0; n_matched int := 0; n_excluded int := 0; n_held int := 0; n_notices int := 0; today_notices int; told int := 0; ids uuid[];
BEGIN
  SELECT * INTO r FROM public.app_marketing_rules WHERE id = p_rule AND archived_at IS NULL FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
  d := r.definition;
  f := t - ((d->>'window_days')::int - 1);
  cov := app_private.meta_import_coverage(f, t);
  SELECT array_agg(x::uuid) INTO recipients FROM jsonb_array_elements_text(coalesce(d->'recipients', '[]'::jsonb)) x WHERE app_private.mw_can_be_told(x::uuid);
  deliver := r.enabled AND (coalesce(array_length(recipients, 1), 0) > 0 OR coalesce(d->>'mode', 'alert') <> 'alert');
  quiet := CASE WHEN NOT r.enabled THEN 'rule_off' WHEN NOT deliver THEN 'no_recipients' END;
  SELECT count(*) INTO today_notices FROM public.app_marketing_rule_results x WHERE x.rule_id = r.id AND x.notified AND (x.at AT TIME ZONE tz)::date = t;
  SELECT coalesce(array_agg(x.id), '{}') INTO ids FROM public.mos_campaigns x
   WHERE x.mkt_client_id = r.mkt_client_id AND x.kind IN ('paid', 'offline') AND x.archived_at IS NULL
     AND (x.status = 'active' OR (coalesce((d->>'include_paused')::boolean, false) AND x.status = 'paused'))
     AND (NOT d ? 'campaign_ids' OR x.id::text IN (SELECT jsonb_array_elements_text(d->'campaign_ids')));
  fu := app_private.mkt_campaign_funnel(ids, f, t);
  FOR c IN SELECT * FROM public.mos_campaigns x WHERE x.id = ANY (ids) ORDER BY x.id LOOP
    n_checked := n_checked + 1;
    sp := app_private.mkt_campaign_spend(c.id, f, t, cov->>'state');
    life := app_private.mkt_campaign_spent_to_date(c.id);
    m := coalesce(fu->(c.id::text), '{}'::jsonb) || jsonb_build_object('spend', CASE WHEN sp->>'status' = 'known' THEN (sp->>'total')::numeric END);
    m := m || app_private.mkt_campaign_measures(sp, coalesce(fu->(c.id::text), '{}'::jsonb));
    m := m || jsonb_build_object(
      'budget_used_pct', CASE WHEN c.budget_approved > 0 AND life->>'status' = 'known' THEN round((life->>'total')::numeric * 100 / c.budget_approved) END,
      'units_left', CASE WHEN c.project_id IS NOT NULL THEN app_private.mkt_num((SELECT r2.data->>'available_units' FROM public.records r2 WHERE r2.id = c.project_id)) END);
    days := CASE WHEN c.starts_on IS NOT NULL AND c.ends_on IS NOT NULL THEN c.ends_on - c.starts_on + 1 END;
    elapsed := CASE WHEN c.starts_on IS NOT NULL THEN LEAST(coalesce(days, 100000), t - c.starts_on + 1) END;
    -- Pace: spend so far against the share of the budget the days so far would use; above 100 is ahead of plan.
    m := m || jsonb_build_object('pace_pct', CASE WHEN c.budget_approved > 0 AND days > 0 AND elapsed > 0 AND life->>'status' = 'known'
      THEN round((life->>'total')::numeric * 100 / (c.budget_approved * elapsed / days)) END);
    outcome := NULL; why := NULL; notify := false;
    IF d ? 'min_spend' AND coalesce((m->>'spend')::numeric, 0) < (d->>'min_spend')::numeric THEN
      outcome := 'excluded'; why := 'not_enough_data';
    ELSE
      any_false := false; any_unknown := false;
      FOR cond_ IN SELECT value FROM jsonb_array_elements(d->'conditions') LOOP
        v := (m->>(cond_->>'metric'))::numeric; lim := (cond_->>'value')::numeric;
        cond := CASE WHEN v IS NULL THEN NULL ELSE CASE cond_->>'op' WHEN '>' THEN v > lim WHEN '>=' THEN v >= lim WHEN '<' THEN v < lim ELSE v <= lim END END;
        IF cond IS NULL THEN any_unknown := true; ELSIF NOT cond THEN any_false := true; END IF;
      END LOOP;
      IF any_false THEN outcome := 'no_match';
      ELSIF any_unknown THEN outcome := 'excluded'; why := 'not_enough_data';
      ELSIF NOT deliver THEN outcome := 'matched'; why := quiet;
      ELSIF EXISTS (SELECT 1 FROM public.app_marketing_rule_results x WHERE x.rule_id = r.id AND x.meta_id = c.id::text AND x.notified
                     AND x.at > now() - make_interval(hours => (d->>'cooldown_hours')::int)) THEN
        outcome := 'held'; why := 'cooldown';
      ELSIF today_notices >= (d->>'max_notices_per_day')::int THEN
        outcome := 'held'; why := 'daily_limit';
      ELSE
        outcome := 'matched'; notify := true; today_notices := today_notices + 1;
        IF array_length(names, 1) IS NULL OR array_length(names, 1) < 5 THEN names := names || c.name; END IF;
      END IF;
    END IF;
    -- The result's meta_id holds the app campaign's id for this level, so the results list and cooldowns read alike.
    INSERT INTO public.app_marketing_rule_results(run_id, rule_id, meta_id, level, name, outcome, reason, metrics, conditions, notified)
    VALUES (run, r.id, c.id::text, 'campaign', c.name, outcome, why, m || jsonb_build_object('app_campaign_id', c.id), d->'conditions', notify);
    IF outcome = 'excluded' THEN n_excluded := n_excluded + 1; ELSIF outcome = 'held' THEN n_held := n_held + 1; END IF;
    IF outcome IN ('matched', 'held') THEN n_matched := n_matched + 1; END IF;
    IF notify THEN n_notices := n_notices + 1; END IF;
  END LOOP;
  IF n_notices > 0 AND coalesce(array_length(recipients, 1), 0) > 0 THEN
    told := public.notify_emit('marketing', 'marketing_rule_matched', ARRAY[]::text[], recipients,
      'قاعدة «' || r.name || '»: ' || n_notices || ' مطابقة', 'Rule "' || r.name || '": ' || n_notices || ' matched',
      array_to_string(names, '، ') || CASE WHEN n_notices > array_length(names, 1) THEN '، …' ELSE '' END,
      array_to_string(names, ', ') || CASE WHEN n_notices > array_length(names, 1) THEN ', …' ELSE '' END,
      '/m/rules/' || r.id, NULL::text[], 'marketing_rule:' || run::text);
  END IF;
  INSERT INTO public.app_marketing_rule_runs(id, rule_id, rule_version, status, window_from, window_to, data_as_of, coverage,
    checked, matched, excluded, held, notices, checked_by, told, automatic)
  VALUES (run, r.id, r.version, 'completed', f, t, (SELECT s.last_success_at FROM app_private.meta_insights_state s WHERE s.singleton), cov,
    n_checked, n_matched, n_excluded, n_held, n_notices, p_actor, coalesce(told, 0), p_actor IS NULL);
  RETURN run;
END $$;

-- The single entry point every caller already uses.
CREATE FUNCTION app_private.mw_rule_check(p_rule uuid, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF (SELECT definition->>'level' FROM public.app_marketing_rules WHERE id = p_rule) = 'app_campaign' THEN
    RETURN app_private.mkt_campaign_rule_check(p_rule, p_actor);
  END IF;
  RETURN app_private.mw_rule_check_meta(p_rule, p_actor);
END $$;

-- A Meta-level result: add visits and cost per visit to its numbers, and recheck conditions that use them.
CREATE FUNCTION app_private.mkt_rule_result_visits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d jsonb; run public.app_marketing_rule_runs; vis int; spend numeric; uses boolean; cond_ jsonb; v numeric; lim numeric; ok boolean := true; unknown boolean := false;
BEGIN
  IF NEW.metrics ? 'app_campaign_id' THEN RETURN NEW; END IF;
  SELECT definition INTO d FROM public.app_marketing_rules WHERE id = NEW.rule_id;
  uses := EXISTS (SELECT 1 FROM jsonb_array_elements(d->'conditions') x WHERE x->>'metric' IN ('visits', 'cost_per_visit'));
  IF NOT uses THEN RETURN NEW; END IF;
  SELECT * INTO run FROM public.app_marketing_rule_runs WHERE id = NEW.run_id;
  IF run.id IS NULL THEN
    -- Results are written before their run: use the rule's window.
    vis := app_private.mkt_meta_object_visits(NEW.level, NEW.meta_id, (now() AT TIME ZONE app_private.mkt_tz())::date - ((d->>'window_days')::int - 1),
             (now() AT TIME ZONE app_private.mkt_tz())::date);
  ELSE
    vis := app_private.mkt_meta_object_visits(NEW.level, NEW.meta_id, run.window_from, run.window_to);
  END IF;
  spend := (NEW.metrics->>'spend')::numeric;
  NEW.metrics := NEW.metrics || jsonb_build_object('visits', vis, 'cost_per_visit', CASE WHEN vis > 0 THEN round(spend / vis) END);
  -- The Meta half read these metrics as unknown; decide them now with the same rules.
  IF NEW.outcome IN ('excluded') AND NEW.reason = 'not_enough_data' OR NEW.outcome = 'matched' THEN
    FOR cond_ IN SELECT value FROM jsonb_array_elements(d->'conditions') LOOP
      v := (NEW.metrics->>(cond_->>'metric'))::numeric; lim := (cond_->>'value')::numeric;
      IF v IS NULL AND cond_->>'metric' = 'cost_per_visit' AND spend > 0 THEN
        v := spend;
        IF cond_->>'op' IN ('<', '<=') THEN v := NULL; END IF;
      END IF;
      IF v IS NULL THEN unknown := true;
      ELSIF NOT (CASE cond_->>'op' WHEN '>' THEN v > lim WHEN '>=' THEN v >= lim WHEN '<' THEN v < lim ELSE v <= lim END) THEN ok := false; END IF;
    END LOOP;
    IF NOT ok THEN NEW.outcome := 'no_match'; NEW.reason := NULL; NEW.notified := false;
    ELSIF unknown THEN NEW.outcome := 'excluded'; NEW.reason := 'not_enough_data'; NEW.notified := false;
    ELSIF NEW.outcome = 'excluded' THEN NEW.outcome := 'matched'; NEW.reason := 'rechecked'; NEW.notified := false;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aa_mkt_rule_visits BEFORE INSERT ON public.app_marketing_rule_results
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_rule_result_visits();

-- A match of a rule that suggests or acts becomes a change: waiting for a person (suggest), or approved to run
-- within an approved campaign whose agent is on (act). A budget increase always waits for a person.
CREATE FUNCTION app_private.mkt_rule_result_action() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ru public.app_marketing_rules; d jsonb; kind_ text; camp uuid; c public.mos_campaigns; mode_ text; st text; amount numeric; within boolean;
BEGIN
  IF NEW.outcome <> 'matched' OR NEW.reason IN ('rule_off') THEN RETURN NULL; END IF;
  SELECT * INTO ru FROM public.app_marketing_rules WHERE id = NEW.rule_id;
  d := ru.definition; mode_ := coalesce(d->>'mode', 'alert');
  IF mode_ = 'alert' OR NOT ru.enabled THEN RETURN NULL; END IF;
  kind_ := d->'action'->>'kind';
  IF NEW.metrics ? 'app_campaign_id' THEN
    camp := (NEW.metrics->>'app_campaign_id')::uuid;
  ELSE
    -- The app campaign that holds the matched Meta object, when exactly one does.
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(x.id))[1] END INTO camp FROM public.mos_campaigns x
     WHERE x.mkt_client_id = ru.mkt_client_id AND (SELECT coalesce(o.campaign_meta_id, NEW.meta_id) FROM public.app_meta_objects o WHERE o.meta_id = NEW.meta_id) = ANY (app_private.meta_campaigns_of(x.id));
  END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = camp;
  -- The same object waiting on the same rule is not added twice.
  IF EXISTS (SELECT 1 FROM public.app_mkt_campaign_actions a WHERE a.rule_id = ru.id AND a.status IN ('proposed', 'approved', 'waiting')
              AND a.target->>'object' = NEW.meta_id) THEN RETURN NULL; END IF;
  within := c.id IS NOT NULL AND c.agent_state = 'on' AND c.budget_approved IS NOT NULL;
  amount := (d->'action'->>'amount')::numeric;
  st := CASE WHEN kind_ = 'raise_budget' THEN 'proposed' WHEN mode_ = 'act' AND within THEN 'approved' ELSE 'proposed' END;
  -- The agent never spends beyond the approved budget: an increase over it is a request.
  INSERT INTO public.app_mkt_campaign_actions(campaign_id, rule_id, rule_run_id, source, kind, platform, target, reason_ar, reason_en, evidence, mode, status)
  VALUES (c.id, ru.id, NEW.run_id, 'rule', kind_,
    -- A pause matched a Meta object. A whole campaign stops where it runs: Meta when it is there, otherwise its first platform.
    CASE WHEN kind_ = 'raise_budget' THEN NULL WHEN kind_ = 'stop_campaign' AND c.id IS NOT NULL AND NOT ('meta' = ANY (c.platforms))
         THEN coalesce(c.platforms[1], 'meta') ELSE 'meta' END,
    jsonb_strip_nulls(jsonb_build_object('object', NEW.meta_id, 'meta_id', CASE WHEN kind_ = 'pause' THEN NEW.meta_id END,
      'level', NEW.level, 'name', NEW.name, 'amount', amount)),
    left(CASE kind_ WHEN 'pause' THEN 'إيقاف «' || coalesce(NEW.name, NEW.meta_id) || '» حسب قاعدة «' || ru.name || '»'
                    WHEN 'stop_campaign' THEN 'إيقاف الحملة «' || coalesce(NEW.name, '') || '» حسب قاعدة «' || ru.name || '»'
                    ELSE 'طلب زيادة الميزانية ' || amount || ' حسب قاعدة «' || ru.name || '»' END, 500),
    left(CASE kind_ WHEN 'pause' THEN 'Pause "' || coalesce(NEW.name, NEW.meta_id) || '" under the rule "' || ru.name || '"'
                    WHEN 'stop_campaign' THEN 'Stop the campaign "' || coalesce(NEW.name, '') || '" under the rule "' || ru.name || '"'
                    ELSE 'Ask for ' || amount || ' more budget under the rule "' || ru.name || '"' END, 500),
    jsonb_build_object('metrics', NEW.metrics, 'conditions', NEW.conditions, 'run_id', NEW.run_id), mode_, st)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_rule_result_action: %', SQLERRM;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_rule_action AFTER INSERT ON public.app_marketing_rule_results
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_rule_result_action();

-- Rules as a person sees them: only the clients they see, and the chosen client.
CREATE FUNCTION public.app_mkt_rules_view(p_action text, p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('rules.view'); client uuid := app_private.mkt_campaign_chosen_client(p); out jsonb; rid uuid := nullif(p->>'id', '')::uuid;
BEGIN
  IF p_action = 'rule' THEN
    IF NOT EXISTS (SELECT 1 FROM public.app_marketing_rules r WHERE r.id = rid AND r.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN
      RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS404';
    END IF;
    out := public.app_marketing_view('rule', jsonb_build_object('id', rid));
    RETURN out || jsonb_build_object('actions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'mode', a.mode,
        'campaign_id', a.campaign_id, 'campaign', (SELECT c.name FROM public.mos_campaigns c WHERE c.id = a.campaign_id), 'target', a.target,
        'reason_ar', a.reason_ar, 'reason_en', a.reason_en, 'waiting_for', a.waiting_for, 'created_at', a.created_at, 'done_at', a.done_at) ORDER BY a.created_at DESC), '[]'::jsonb)
        FROM (SELECT * FROM public.app_mkt_campaign_actions y WHERE y.rule_id = rid ORDER BY y.created_at DESC LIMIT 50) a),
      'can_act', app_private.has('marketing', 'rules.act'));
  ELSIF p_action = 'rules' THEN
    out := public.app_marketing_view('rules', '{}'::jsonb);
    RETURN out || jsonb_build_object('rules', (SELECT coalesce(jsonb_agg(x || jsonb_build_object(
          'mkt_client_id', r.mkt_client_id,
          'last_action', (SELECT jsonb_build_object('kind', a.kind, 'status', a.status, 'at', a.created_at) FROM public.app_mkt_campaign_actions a
                           WHERE a.rule_id = r.id ORDER BY a.created_at DESC LIMIT 1),
          'actions_waiting', (SELECT count(*) FROM public.app_mkt_campaign_actions a WHERE a.rule_id = r.id AND a.status = 'proposed'))), '[]'::jsonb)
        FROM jsonb_array_elements(out->'rules') x JOIN public.app_marketing_rules r ON r.id = (x->>'id')::uuid
       WHERE r.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND (client IS NULL OR r.mkt_client_id = client)),
      'campaigns', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'mkt_client_id', c.mkt_client_id) ORDER BY c.name), '[]'::jsonb)
                      FROM public.mos_campaigns c WHERE c.kind IN ('paid', 'offline') AND c.archived_at IS NULL AND c.status IN ('planning', 'active', 'paused')
                       AND c.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND (client IS NULL OR c.mkt_client_id = client)),
      'can_act', app_private.has('marketing', 'rules.act'));
  END IF;
  RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
END $$;

-- Saving, switching and checking a rule, for a client the person sees.
CREATE FUNCTION public.app_mkt_rules_act(p_action text, p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('rules.view'); rid uuid := nullif(p->>'id', '')::uuid; client uuid := nullif(p->>'mkt_client_id', '')::uuid; out jsonb;
BEGIN
  IF p_action NOT IN ('rule_save', 'rule_enable', 'rule_disable', 'rule_archive', 'rule_check') THEN
    RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_marketing_rules r WHERE r.id = rid AND r.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN
    RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS404';
  END IF;
  IF client IS NOT NULL THEN PERFORM app_private.mkt_require_client(client); END IF;
  -- Campaigns named by the rule must be the rule's client's.
  IF p_action = 'rule_save' AND jsonb_typeof(p->'definition'->'campaign_ids') = 'array' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(p->'definition'->'campaign_ids') x LEFT JOIN public.mos_campaigns c ON c.id::text = x
        WHERE c.id IS NULL OR c.mkt_client_id <> coalesce(client, (SELECT r.mkt_client_id FROM public.app_marketing_rules r WHERE r.id = rid), app_private.mkt_default_client())) THEN
    RAISE EXCEPTION 'rule_invalid: campaign_ids' USING ERRCODE = 'WS422';
  END IF;
  out := public.app_marketing_act(p_action, p - 'mkt_client_id');
  IF p_action = 'rule_save' AND rid IS NULL AND client IS NOT NULL AND client <> app_private.mkt_default_client() THEN
    -- The rule was just made for the company; it is moved to the chosen client inside this same call.
    PERFORM set_config('app.mkt_owner_move', 'on', true);
    UPDATE public.app_marketing_rules SET mkt_client_id = client, mkt_identity_id = app_private.mkt_default_identity() WHERE id = (out->>'id')::uuid;
    PERFORM set_config('app.mkt_owner_move', '', true);
  END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- budget and spend
-- p: from, to, client, project, platform. Approved, spent, remaining and waiting, per campaign, platform, plan and project.
-- A marketing plan's name from the Plans section (20261220400000), read when that table exists; never its id.
CREATE FUNCTION app_private.mkt_plan_name(p_plan uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n text;
BEGIN
  IF p_plan IS NULL OR to_regclass('public.app_mkt_plans') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT to_jsonb(x)->>''name'' FROM public.app_mkt_plans x WHERE x.id = $1' INTO n USING p_plan;
  RETURN n;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION public.app_mkt_budget(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require(NULL); period daterange := app_private.mkt_campaign_period(p); f date := lower(period); t date := upper(period) - 1;
  client uuid := app_private.mkt_campaign_chosen_client(p); project uuid := nullif(p->>'project', '')::uuid; platform text := nullif(p->>'platform', '');
  cov jsonb := app_private.meta_import_coverage(f, t); c public.mos_campaigns; rows_ jsonb := '[]'::jsonb; sp jsonb; life jsonb;
  by_platform jsonb := '{}'::jsonb; k text; v jsonb; unknown_ boolean := false; plans jsonb; projects jsonb; waiting numeric;
BEGIN
  IF NOT (app_private.has('marketing', 'ads.spend_view') OR app_private.has('marketing', 'campaigns.budget_plan') OR app_private.has('marketing', 'campaigns.view')) THEN
    RAISE EXCEPTION 'access_denied: ads.spend_view is needed' USING ERRCODE = 'WS403';
  END IF;
  FOR c IN SELECT * FROM public.mos_campaigns x
            WHERE x.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND (client IS NULL OR x.mkt_client_id = client)
              AND (project IS NULL OR x.project_id = project) AND x.kind IN ('paid', 'offline')
              AND (platform IS NULL OR (platform = 'offline' AND x.kind = 'offline') OR platform = ANY (x.platforms))
              AND (x.archived_at IS NULL OR x.updated_at > now() - interval '365 days') AND x.status <> 'cancelled'
              AND (x.status IN ('planning', 'active', 'paused') OR ((x.starts_on IS NULL OR x.starts_on <= t) AND (x.ends_on IS NULL OR x.ends_on >= f)))
            ORDER BY x.starts_on DESC NULLS FIRST, x.name LOOP
    sp := app_private.mkt_campaign_spend(c.id, f, t, cov->>'state');
    life := app_private.mkt_campaign_spent_to_date(c.id);
    IF sp->>'status' IN ('unknown', 'partial') THEN unknown_ := true; END IF;
    FOR k, v IN SELECT * FROM jsonb_each(sp->'platforms') LOOP
      by_platform := by_platform || jsonb_build_object(k, jsonb_build_object(
        'spend', coalesce((by_platform->k->>'spend')::numeric, 0) + coalesce((v->>'spend')::numeric, 0),
        'complete', coalesce((by_platform->k->>'complete')::boolean, true) AND v->>'status' = 'known'));
    END LOOP;
    rows_ := rows_ || jsonb_build_array(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'status', c.status, 'platforms', to_jsonb(c.platforms),
      'project_id', c.project_id, 'project_name', (SELECT r.data->>'project_name' FROM public.records r WHERE r.id = c.project_id),
      'mkt_plan_id', c.mkt_plan_id, 'mkt_client_id', c.mkt_client_id,
      'budget_planned', c.budget_total, 'budget_approved', c.budget_approved, 'spend', sp, 'spent_to_date', life,
      'remaining', CASE WHEN c.budget_approved IS NOT NULL AND life->>'status' = 'known' THEN c.budget_approved - (life->>'total')::numeric END,
      'pending', (SELECT b.amount FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = c.id AND b.status = 'pending'),
      'proposal_budget', (SELECT (pl.plan->>'budget')::numeric FROM public.app_mkt_campaign_proposals pl WHERE pl.campaign_id = c.id AND pl.status = 'proposed'
                            ORDER BY pl.created_at DESC LIMIT 1)));
  END LOOP;
  SELECT sum(coalesce((r->>'pending')::numeric, 0) + coalesce((r->>'proposal_budget')::numeric, 0)) INTO waiting FROM jsonb_array_elements(rows_) r;
  -- Per plan and per project: the campaigns' approved budgets and spend, each counted once.
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan_id', g.plan_id, 'plan_name', app_private.mkt_plan_name(nullif(g.plan_id::text, '')::uuid), 'approved', g.approved, 'spend', g.spend, 'campaigns', g.n)), '[]'::jsonb) INTO plans FROM (
    SELECT r->>'mkt_plan_id' AS plan_id, sum(coalesce((r->>'budget_approved')::numeric, 0)) AS approved,
           sum(coalesce((r->'spend'->>'known_part')::numeric, 0)) AS spend, count(*) AS n
      FROM jsonb_array_elements(rows_) r GROUP BY 1) g;
  SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', g.project_id, 'project_name', g.name, 'approved', g.approved, 'spend', g.spend, 'campaigns', g.n)), '[]'::jsonb) INTO projects FROM (
    SELECT r->>'project_id' AS project_id, min(r->>'project_name') AS name, sum(coalesce((r->>'budget_approved')::numeric, 0)) AS approved,
           sum(coalesce((r->'spend'->>'known_part')::numeric, 0)) AS spend, count(*) AS n
      FROM jsonb_array_elements(rows_) r GROUP BY 1) g;
  RETURN jsonb_build_object('from', f, 'to', t, 'coverage', cov,
    'currency', (SELECT s.currency FROM app_private.meta_insights_state s WHERE s.singleton),
    'totals', jsonb_build_object(
      'approved', (SELECT sum(coalesce((r->>'budget_approved')::numeric, 0)) FROM jsonb_array_elements(rows_) r WHERE r->>'status' IN ('planning', 'active', 'paused')),
      'spend', CASE WHEN unknown_ THEN NULL ELSE (SELECT sum(coalesce((r->'spend'->>'known_part')::numeric, 0)) FROM jsonb_array_elements(rows_) r) END,
      'spend_known_part', (SELECT sum(coalesce((r->'spend'->>'known_part')::numeric, 0)) FROM jsonb_array_elements(rows_) r),
      'remaining', (SELECT sum((r->>'remaining')::numeric) FROM jsonb_array_elements(rows_) r WHERE r->>'remaining' IS NOT NULL AND r->>'status' IN ('planning', 'active', 'paused')),
      'waiting', coalesce(waiting, 0)),
    'campaigns', rows_, 'platforms', by_platform, 'plans', plans, 'projects', projects,
    'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'campaign_id', b.campaign_id, 'campaign', c2.name, 'amount', b.amount, 'kind', b.kind,
                   'source', b.source, 'reason_ar', b.reason_ar, 'reason_en', b.reason_en, 'requested_at', b.requested_at,
                   'approval_status', b.approval_status,
                   'path_done', b.approval_status IS NULL OR b.approval_status = 'approved') ORDER BY b.requested_at), '[]'::jsonb)
                   FROM public.app_mkt_campaign_budget_requests b JOIN public.mos_campaigns c2 ON c2.id = b.campaign_id
                  WHERE b.status = 'pending' AND c2.mkt_client_id = ANY (app_private.mkt_visible_clients()) AND (client IS NULL OR c2.mkt_client_id = client)),
    'can', jsonb_build_object('budget_plan', app_private.has('marketing', 'campaigns.budget_plan'), 'export', app_private.has('marketing', 'campaigns.spend_export')));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.mkt_tz(), app_private.mkt_campaign_visible(uuid), app_private.mkt_campaign_require(uuid), app_private.mkt_num(text),
  app_private.mkt_campaign_spend(uuid, date, date, text), app_private.mkt_campaign_spent_to_date(uuid), app_private.mkt_campaign_funnel(uuid[], date, date),
  app_private.mkt_campaign_measures(jsonb, jsonb), app_private.mkt_campaign_period(jsonb), app_private.mkt_campaign_chosen_client(jsonb),
  app_private.mkt_campaign_spend_path_done(uuid), app_private.mkt_campaign_row(public.mos_campaigns, jsonb, jsonb, jsonb),
  app_private.mkt_link_from_message(), app_private.mkt_link_arrivals_resolve(uuid), app_private.mkt_campaign_proposal_build(jsonb),
  app_private.mkt_rule_mode_guard(), app_private.mkt_meta_object_visits(text, text, date, date), app_private.mkt_campaign_rule_check(uuid, uuid),
  app_private.mw_rule_check(uuid, uuid), app_private.mw_rule_check_meta(uuid, uuid), app_private.mkt_rule_result_visits(), app_private.mkt_rule_result_action(),
  app_private.site_lead_touch(public.app_site_leads), app_private.site_lead_attribute(public.app_site_leads, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_mkt_campaigns(jsonb), public.app_mkt_campaign(uuid, jsonb), public.app_mkt_campaign_save(jsonb),
  public.app_mkt_campaign_budget_request(jsonb), public.app_mkt_campaign_budget_decide(jsonb), public.app_mkt_campaign_cost_save(jsonb),
  public.app_mkt_campaign_link_save(jsonb), public.app_mkt_campaign_propose(jsonb), public.app_mkt_campaign_proposal_edit(uuid, jsonb),
  public.app_mkt_campaign_proposal_decide(jsonb), public.app_mkt_campaign_agent_set(jsonb), public.app_mkt_campaign_action_decide(jsonb),
  public.app_mkt_rules_view(text, jsonb), public.app_mkt_rules_act(text, jsonb), public.app_mkt_budget(jsonb),
  public.app_mkt_campaign_link_hit(text), public.app_mkt_campaign_actions_due(integer), public.app_mkt_campaign_action_result(jsonb)
  FROM PUBLIC, anon;
-- ---------------------------------------------------------------- the client's spend approval and Home's agent log
CREATE FUNCTION app_private.mkt_budget_request_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  aid := app_private.mkt_spend_approval_open(c.id,
    CASE NEW.kind WHEN 'initial' THEN 'ميزانية حملة ' ELSE 'زيادة ميزانية حملة ' END || c.name,
    coalesce(NEW.reason_ar, NEW.reason_en),
    jsonb_build_array(CASE NEW.kind WHEN 'initial' THEN 'ميزانية معتمدة ' ELSE 'زيادة على المعتمد ' END || NEW.amount || ' ر.س'),
    -- Only the agent itself, with nobody signed in (a rule's run), sends as the agent; a person's call is the person's.
    NEW.amount, coalesce(NEW.reason_ar, NEW.reason_en), NEW.source <> 'person' AND auth.uid() IS NULL);
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_budget_request_approval AFTER INSERT ON public.app_mkt_campaign_budget_requests
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION app_private.mkt_budget_request_opened();

CREATE FUNCTION app_private.mkt_proposal_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid; scope jsonb;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  SELECT coalesce(jsonb_agg(CASE x->>'platform' WHEN 'reserve' THEN 'احتياطي ' ELSE (x->>'platform') || ': ' END || (x->>'amount') || ' ر.س'), '[]'::jsonb)
    INTO scope FROM (SELECT x FROM jsonb_array_elements(coalesce(NEW.plan->'platforms', '[]'::jsonb)) x LIMIT 9) t;
  scope := scope || jsonb_build_array('من ' || coalesce(NEW.plan->>'starts_on', '') || ' إلى ' || coalesce(NEW.plan->>'ends_on', ''));
  aid := app_private.mkt_spend_approval_open(c.id, 'حملة يقترحها الوكيل: ' || c.name,
    'ميزانية ' || coalesce(NEW.plan->>'budget', '') || ' ر.س موزعة على المنصات المربوطة، مع حدود لتصرف الوكيل لا تتجاوز المعتمد.',
    scope, (NEW.plan->>'budget')::numeric, NEW.plan->>'goal_text', auth.uid() IS NULL);
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  PERFORM app_private.mkt_agent_log(jsonb_build_object('outcome', 'proposed',
    'summary_ar', 'جهّز الوكيل مقترح حملة «' || c.name || '»', 'summary_en', 'The agent prepared a campaign proposal for «' || c.name || '»',
    'subject', 'campaign', 'subject_id', c.id, 'project_id', c.project_id, 'request_id', aid, 'link', '/m/campaigns/' || c.id || '?tab=proposal',
    'client_id', c.mkt_client_id));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_proposal_approval AFTER INSERT ON public.app_mkt_campaign_proposals
  FOR EACH ROW WHEN (NEW.status = 'proposed') EXECUTE FUNCTION app_private.mkt_proposal_opened();

-- The approvals list calls this, when it exists, in the same transaction as a request's answer (docs/marketing/home.md).
-- Approved: the budget request or the proposal is applied by the person who approved. Rejected: the request is refused;
-- a proposal stays open, blocked, until it is edited (a new version asks again).
CREATE FUNCTION app_private.mkt_on_request_decided(p_request uuid, p_subject text, p_subject_id uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_mkt_campaign_budget_requests; x public.app_mkt_campaign_proposals; st text;
  me uuid := app_private.app_user_id();  -- the users row of the person who answered (never the sign-in id)
BEGIN
  IF p_subject IS DISTINCT FROM 'spend' THEN RETURN; END IF;
  st := CASE p_status WHEN 'approved' THEN 'approved' WHEN 'changes' THEN 'changes' WHEN 'rejected' THEN 'rejected' WHEN 'withdrawn' THEN 'withdrawn' END;
  IF st IS NULL THEN RETURN; END IF;
  SELECT * INTO b FROM public.app_mkt_campaign_budget_requests WHERE approval_request_id = p_request AND status = 'pending' FOR UPDATE;
  IF b.id IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_status = st WHERE id = b.id;
    IF st = 'approved' THEN PERFORM app_private.mkt_budget_decide(b.id, 'approve', me, 'اعتمدها العميل في قائمة الموافقات');
    ELSIF st = 'rejected' THEN PERFORM app_private.mkt_budget_decide(b.id, 'refuse', me, 'رفضها العميل في قائمة الموافقات');
    ELSE
      -- Changes asked for, or the request withdrawn: this request closes, so a new one can be asked.
      UPDATE public.app_mkt_campaign_budget_requests SET status = 'withdrawn', decided_by = me, decided_at = now(),
        decision_note = CASE st WHEN 'changes' THEN 'طلب العميل تعديلات' ELSE 'سُحب طلب الموافقة' END WHERE id = b.id;
      UPDATE public.app_mkt_campaign_actions SET status = 'refused', decided_by = me, decided_at = now()
       WHERE campaign_id = b.campaign_id AND kind = 'raise_budget' AND status = 'waiting' AND waiting_for IS NOT DISTINCT FROM 'budget_approval';
    END IF;
  END IF;
  SELECT * INTO x FROM public.app_mkt_campaign_proposals WHERE approval_request_id = p_request AND status = 'proposed' FOR UPDATE;
  IF x.id IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_status = st, updated_at = now() WHERE id = x.id;
    IF st = 'approved' THEN PERFORM app_private.mkt_proposal_decide(x.campaign_id, 'approve', me); END IF;
  END IF;
END $$;

-- What the agent or a rule suggested, did or could not do, in Home's agent log.
CREATE FUNCTION app_private.mkt_action_logged() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; outcome text;
BEGIN
  IF NEW.source = 'person' OR NEW.kind = 'note' THEN RETURN NULL; END IF;
  outcome := CASE NEW.status WHEN 'proposed' THEN 'proposed' WHEN 'done' THEN 'done' WHEN 'failed' THEN 'failed' WHEN 'waiting' THEN 'held' END;
  IF outcome IS NULL OR (TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status) THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  PERFORM app_private.mkt_agent_log(jsonb_build_object('outcome', outcome,
    'summary_ar', NEW.reason_ar || ' · ' || c.name, 'summary_en', NEW.reason_en || ' · ' || c.name,
    'reason_ar', CASE NEW.waiting_for WHEN 'platform_changes_off' THEN 'تغيير الإعلانات لدى المنصة غير مفعّل لهذه الشركة'
      WHEN 'spending_off' THEN 'الصرف من التطبيق غير مفعّل' WHEN 'launch_by_person' THEN 'يطلقها شخص من صفحة المنصة'
      WHEN 'not_supported_on_platform' THEN 'المنصة لا تتيح هذا التغيير من التطبيق' WHEN 'budget_approval' THEN 'بانتظار اعتماد الميزانية'
      WHEN 'no_platform_object' THEN 'لا يوجد للحملة ما يُغيَّر لدى المنصة' END,
    'reason_en', NEW.waiting_for, 'subject', 'campaign', 'subject_id', c.id, 'project_id', c.project_id,
    'link', '/m/campaigns/' || c.id || '?tab=agent', 'client_id', c.mkt_client_id));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_action_log AFTER INSERT OR UPDATE OF status ON public.app_mkt_campaign_actions
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_action_logged();

REVOKE ALL ON FUNCTION app_private.mkt_on_request_decided(uuid, text, uuid, text), app_private.mkt_budget_decide(uuid, text, uuid, text),
  app_private.mkt_proposal_decide(uuid, text, uuid), app_private.mkt_spend_approval_open(uuid, text, text, jsonb, numeric, text, boolean),
  app_private.mkt_agent_log(jsonb), app_private.mkt_approvals_on(), app_private.mkt_plan_name(uuid), app_private.mkt_company_line(text),
  app_private.mkt_link_arrivals_for_client() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.app_mkt_campaigns(jsonb), public.app_mkt_campaign(uuid, jsonb), public.app_mkt_campaign_save(jsonb),
  public.app_mkt_campaign_budget_request(jsonb), public.app_mkt_campaign_budget_decide(jsonb), public.app_mkt_campaign_cost_save(jsonb),
  public.app_mkt_campaign_link_save(jsonb), public.app_mkt_campaign_propose(jsonb), public.app_mkt_campaign_proposal_edit(uuid, jsonb),
  public.app_mkt_campaign_proposal_decide(jsonb), public.app_mkt_campaign_agent_set(jsonb), public.app_mkt_campaign_action_decide(jsonb),
  public.app_mkt_rules_view(text, jsonb), public.app_mkt_rules_act(text, jsonb), public.app_mkt_budget(jsonb),
  public.app_mkt_campaign_budget_withdraw(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.app_mkt_campaign_budget_withdraw(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_mkt_campaign_link_hit(text), public.app_mkt_campaign_actions_due(integer), public.app_mkt_campaign_action_result(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_campaign_link_hit(text), public.app_mkt_campaign_actions_due(integer), public.app_mkt_campaign_action_result(jsonb) TO service_role;

COMMIT;
