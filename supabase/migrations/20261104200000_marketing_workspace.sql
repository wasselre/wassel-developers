-- The marketing workspace, rebuilt around the developer's journey (docs/marketing-workspace.md):
-- a project's approved facts, the work made from them, where it went and what it brought.
-- Built from the 2026-11-03 marketing platform study and its source audit (gaps G1, G3, G4
-- closed here). Backward compatible: every change adds a column, an index, a table or a
-- function, or patches a shared function by exact text.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- Exact-text patch of a shared function, as 20261019130000_platform_first_formats.sql does.
CREATE FUNCTION pg_temp.mw_patch(p_fn regprocedure, p_edits jsonb) RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE def text := pg_get_functiondef(p_fn); e jsonb; n int;
BEGIN
  FOR e IN SELECT * FROM jsonb_array_elements(p_edits) LOOP
    n := (length(def) - length(replace(def, e->>0, ''))) / length(e->>0);
    IF n <> 1 THEN RAISE EXCEPTION 'patch of % expected the text once, found % times: %', p_fn, n, left(e->>0, 90); END IF;
    def := replace(def, e->>0, e->>1);
  END LOOP;
  EXECUTE def;
END $patch$;

-- ---------------------------------------------------------------- G1: one unresolved Meta change per object
-- An uncertain change is as open as an attempted one: nothing else is sent to that object until a
-- recheck settles it (api/_lib/meta/management.ts). Rows that would break the rule are never thrown
-- away to make the index fit; the release stops and names them.
DO $g1$
DECLARE dup text;
BEGIN
  IF to_regclass('public.app_meta_changes') IS NULL THEN RETURN; END IF;
  SELECT string_agg(meta_id || ' (' || n || ')', ', ') INTO dup
    FROM (SELECT meta_id, count(*) AS n FROM public.app_meta_changes WHERE status IN ('attempted', 'uncertain') GROUP BY 1 HAVING count(*) > 1) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION 'app_meta_changes: several unresolved changes for %; recheck them before this release', dup;
  END IF;
  CREATE UNIQUE INDEX app_meta_changes_one_unresolved ON public.app_meta_changes (meta_id) WHERE status IN ('attempted', 'uncertain');
  DROP INDEX IF EXISTS public.app_meta_changes_one_open;
END $g1$;

-- ---------------------------------------------------------------- G3: the creative round an ad was made from
-- A touch through an app ad names the content round the ad itself was built from (its creative
-- approval), not the newest round written before the touch: a newer round submitted but never
-- published must not take the ad's results. Ads made before rounds were kept on them say the round
-- is inferred. Stamps already written stay as they are (they are immutable).
CREATE OR REPLACE FUNCTION app_private.attribution_touch(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.client_attributions; lead record; ad record; obj record; exec_meta text; round_ integer; round_source text;
BEGIN
  SELECT * INTO a FROM public.client_attributions WHERE id = p_id;
  IF a.id IS NULL THEN RETURN NULL; END IF;
  SELECT l.meta_ad_id, l.project_id INTO lead FROM public.app_ad_leads l WHERE l.attribution_id = a.id ORDER BY l.event_at, l.id LIMIT 1;
  SELECT x.platform_ad_id, x.content_id, x.creative INTO ad FROM public.mos_execution_ads x WHERE x.id = a.ad_id;
  SELECT o.adset_meta_id, o.campaign_meta_id INTO obj FROM public.app_meta_objects o WHERE o.meta_id = coalesce(lead.meta_ad_id, ad.platform_ad_id);
  SELECT e.platform_campaign_id INTO exec_meta FROM public.mos_campaign_executions e WHERE e.id = a.execution_id AND e.platform_campaign_id ~ '^[0-9]{5,25}$';
  IF ad.content_id IS NOT NULL THEN
    IF ad.creative->'approval'->>'round' ~ '^[0-9]{1,6}$' THEN
      round_ := (ad.creative->'approval'->>'round')::integer; round_source := 'ad';
    ELSE
      SELECT max(v.round) INTO round_ FROM public.mos_content_versions v WHERE v.content_id = ad.content_id AND v.created_at <= a.occurred_at;
      IF round_ IS NOT NULL THEN round_source := 'inferred'; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'attribution_id', a.id, 'touch_type', a.touch_type, 'source', a.source, 'channel', a.channel,
    'occurred_at', a.occurred_at, 'recorded_at', a.created_at,
    'campaign_id', a.campaign_id, 'campaign_name', (SELECT c.name FROM public.mos_campaigns c WHERE c.id = a.campaign_id),
    'execution_id', a.execution_id, 'ad_row_id', a.ad_id, 'content_id', ad.content_id, 'content_round', round_, 'content_round_source', round_source,
    'meta_ad_id', coalesce(lead.meta_ad_id, ad.platform_ad_id), 'meta_adset_id', obj.adset_meta_id,
    'meta_campaign_id', coalesce(obj.campaign_meta_id, exec_meta), 'project_id', lead.project_id);
END $$;
REVOKE ALL ON FUNCTION app_private.attribution_touch(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- G4: a queued post keeps its account
-- The queue records the provider account the post was approved and queued for. The runner holds
-- a job whose platform account was replaced before the handoff, and looks an attempted one up on
-- the account it went to (api/_lib/instagram/runner.ts).
DO $g4$
BEGIN
  IF to_regprocedure('public.app_instagram_service(text,jsonb)') IS NULL THEN RETURN; END IF;
  PERFORM pg_temp.mw_patch('public.app_instagram_service(text,jsonb)'::regprocedure, jsonb_build_array(jsonb_build_array(
    $o$VALUES(e.id,e.content_id,e.publication_id,app_private.mk_placement_snapshot(e.snapshot)) RETURNING * INTO j;$o$,
    $n$VALUES(e.id,e.content_id,e.publication_id,app_private.mk_placement_snapshot(e.snapshot)||jsonb_build_object('destination',jsonb_strip_nulls(jsonb_build_object('bundle_account_id',p_payload->>'bundle_account_id','external_id',p_payload->>'external_id','handle',p_payload->>'handle')))) RETURNING * INTO j;$n$)));
  REVOKE ALL ON FUNCTION public.app_instagram_service(text,jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.app_instagram_service(text,jsonb) TO service_role;
END $g4$;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('overview.view', 'marketing', false, false, 'See the marketing home: what needs you and every project''s journey', 'عرض الصفحة الرئيسية للتسويق: ما ينتظرك ومسار كل مشروع', 1),
  ('facts.view', 'marketing', false, false, 'See projects'' marketing facts and the work made for them', 'عرض حقائق المشاريع التسويقية وما صُنع لها', 2),
  ('facts.approve', 'marketing', false, false, 'Approve the facts marketing may use for a project', 'اعتماد الحقائق التي يستخدمها التسويق لمشروع', 3),
  ('content.recheck', 'marketing', false, false, 'Confirm that an approved design or post still holds after its project''s facts changed', 'تأكيد أن تصميمًا أو منشورًا معتمدًا ما زال صحيحًا بعد تغيّر حقائق مشروعه', 4),
  ('rules.view', 'marketing', false, false, 'See ad rules and their checks', 'عرض قواعد الإعلانات وفحوصها', 40),
  ('rules.manage', 'marketing', false, false, 'Create, change, switch on and check ad rules (they only notify)', 'إنشاء قواعد الإعلانات وتعديلها وتشغيلها وفحصها (تنبّه فقط)', 41)
ON CONFLICT (key) DO NOTHING;

-- The home is for everyone in marketing; the rest go to the roles that already hold the matching access.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'overview.view', 'all'
  FROM public.app_workspace_roles r JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
ON CONFLICT (role_id, permission_key) DO NOTHING;
WITH follows(held, added) AS (VALUES
  ('content.view', 'facts.view'), ('campaigns.view', 'facts.view'), ('studio.view', 'facts.view'),
  ('campaigns.manage', 'facts.approve'),
  ('studio.approve', 'content.recheck'), ('content.override', 'content.recheck'),
  ('campaigns.view', 'rules.view'), ('campaigns.manage', 'rules.manage'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN follows f ON f.held = rp.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE FUNCTION app_private.mw_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT app_private.has('marketing', p_key) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

CREATE FUNCTION app_private.mw_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'marketing_immutable: this history is never changed; add a new entry instead' USING ERRCODE = 'WS403'; END $$;

-- ---------------------------------------------------------------- approved facts
-- What marketing may quote about a project is the quotable part of its record, kept by the
-- rollup triggers (the writer quotes the same fields). Counts are shown, not fingerprinted:
-- one sale does not make every design stale; a new starting price does.
CREATE FUNCTION app_private.mw_facts_live(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'quotable', jsonb_strip_nulls(jsonb_build_object(
      'project_name', d->'project_name', 'project_status', d->'project_status', 'construction_status', d->'construction_status',
      'price', d->'available_price_range', 'area', d->'available_area_range', 'bedrooms', d->'bedroom_range', 'unit_types', d->'unit_types',
      'handover_date', d->'handover_date', 'down_payment_percent', d->'down_payment_percent',
      'during_construction_percent', d->'during_construction_percent', 'on_handover_percent', d->'on_handover_percent',
      'post_handover_months', d->'post_handover_months', 'payment_plan_summary', d->'payment_plan_summary',
      'location', d->'location', 'city_name', d->'city_name', 'features', d->'features', 'services', d->'services',
      'sold_out', CASE WHEN d->>'available_units' ~ '^[0-9]+(\.[0-9]+)?$' THEN to_jsonb((d->>'available_units')::numeric = 0) END)),
    'counts', jsonb_strip_nulls(jsonb_build_object('available_units', d->'available_units', 'unit_count', d->'unit_count')))
  FROM (SELECT r.data AS d FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects' WHERE r.id = p_project) x
$$;

CREATE FUNCTION app_private.mw_fingerprint(p_facts jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT md5(coalesce(p_facts->'quotable', '{}'::jsonb)::text)
$$;

-- What changed between two sets of quotable facts, key by key.
CREATE FUNCTION app_private.mw_facts_diff(p_before jsonb, p_after jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', k, 'before', b -> k, 'after', a -> k) ORDER BY k), '[]'::jsonb)
    FROM (SELECT coalesce(p_before, '{}'::jsonb) AS b, coalesce(p_after, '{}'::jsonb) AS a) x,
         LATERAL (SELECT jsonb_object_keys(x.b) AS k UNION SELECT jsonb_object_keys(x.a)) keys
   WHERE (b -> k) IS DISTINCT FROM (a -> k)
$$;

-- Every approval of a project's facts. Never changed: a later approval adds a version.
CREATE TABLE public.app_marketing_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  facts jsonb NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{32}$'),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version));
CREATE TRIGGER app_marketing_facts_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_facts
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable();
ALTER TABLE public.app_marketing_facts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_marketing_facts FROM PUBLIC, anon, authenticated;

-- The facts as they stood when content was approved, kept in its approval.
CREATE FUNCTION app_private.mw_facts_stamp(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE live jsonb; fp text; v public.app_marketing_facts;
BEGIN
  IF p_project IS NULL THEN RETURN NULL; END IF;
  live := app_private.mw_facts_live(p_project);
  IF live IS NULL THEN RETURN NULL; END IF;
  fp := app_private.mw_fingerprint(live);
  SELECT * INTO v FROM public.app_marketing_facts f WHERE f.project_id = p_project ORDER BY f.version DESC LIMIT 1;
  RETURN jsonb_build_object('fingerprint', fp, 'quotable', live->'quotable',
    'approved_version', CASE WHEN v.fingerprint = fp THEN v.version END, 'at', now());
END $$;

-- Is approved content still true to its project? current, confirmed (still holds, a person said so
-- for these facts), stale (with what changed), unchecked (approved before facts were kept),
-- no_project, project_missing or not_approved.
CREATE FUNCTION app_private.mw_freshness(c public.mos_content) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a jsonb := c.data->'app_approval'; stamp jsonb; live jsonb; fp text; confirmed timestamptz;
BEGIN
  IF a IS NULL THEN RETURN jsonb_build_object('state', 'not_approved'); END IF;
  IF c.project_id IS NULL THEN RETURN jsonb_build_object('state', 'no_project'); END IF;
  stamp := a->'facts';
  IF jsonb_typeof(stamp) IS DISTINCT FROM 'object' OR stamp->>'fingerprint' IS NULL THEN RETURN jsonb_build_object('state', 'unchecked'); END IF;
  live := app_private.mw_facts_live(c.project_id);
  IF live IS NULL THEN RETURN jsonb_build_object('state', 'project_missing'); END IF;
  fp := app_private.mw_fingerprint(live);
  IF fp = stamp->>'fingerprint' THEN RETURN jsonb_build_object('state', 'current', 'approved_version', stamp->'approved_version'); END IF;
  SELECT max(ev.at) INTO confirmed FROM public.mos_content_events ev
   WHERE ev.content_id = c.id AND ev.kind = 'facts_confirmed' AND ev.detail->>'fingerprint' = fp AND ev.detail->>'round' = a->>'round';
  IF confirmed IS NOT NULL THEN RETURN jsonb_build_object('state', 'confirmed', 'confirmed_at', confirmed); END IF;
  RETURN jsonb_build_object('state', 'stale', 'changes', app_private.mw_facts_diff(stamp->'quotable', live->'quotable'));
END $$;

-- Nothing whose project facts changed since approval is scheduled, released or put into an ad.
CREATE FUNCTION app_private.mw_require_current(c public.mos_content) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := app_private.mw_freshness(c);
BEGIN
  IF f->>'state' IN ('stale', 'project_missing') THEN
    RAISE EXCEPTION 'MARKETING:FACTS_CHANGED %', c.title USING ERRCODE = 'WS409',
      DETAIL = 'The project''s facts changed after this was approved. Confirm it still holds, or revise it.';
  END IF;
END $$;

-- Final approval records the project's facts; scheduling and the publishing queue check them.
DO $content$
BEGIN
  IF to_regprocedure('public.app_marketing(text,jsonb)') IS NOT NULL THEN
    PERFORM pg_temp.mw_patch('public.app_marketing(text,jsonb)'::regprocedure, jsonb_build_array(
      jsonb_build_array(
        $o$'files',files_snapshot,'approved_by',actor,'approved_at',now());$o$,
        $n$'files',files_snapshot,'approved_by',actor,'approved_at',now(),'facts',app_private.mw_facts_stamp(member.project_id));$n$),
      jsonb_build_array(
        $o$IF (p_payload->>'scheduled_at')::timestamptz<=now() THEN RAISE EXCEPTION 'MARKETING:FUTURE_DATE_REQUIRED'; END IF;$o$,
        $n$PERFORM app_private.mw_require_current(c);
    IF (p_payload->>'scheduled_at')::timestamptz<=now() THEN RAISE EXCEPTION 'MARKETING:FUTURE_DATE_REQUIRED'; END IF;$n$),
      -- Saving a campaign preset never worked: "id" here is the function's variable, so the conflict
      -- target named no constraint (plpgsql_check: no unique constraint matching ON CONFLICT).
      jsonb_build_array(
        $o$ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar,name_en=EXCLUDED.name_en,settings=EXCLUDED.settings;$o$,
        $n$ON CONFLICT ON CONSTRAINT app_marketing_presets_pkey DO UPDATE SET name_ar=EXCLUDED.name_ar,name_en=EXCLUDED.name_en,settings=EXCLUDED.settings;$n$)));
  END IF;
  IF to_regprocedure('public.app_instagram_service(text,jsonb)') IS NOT NULL THEN
    PERFORM pg_temp.mw_patch('public.app_instagram_service(text,jsonb)'::regprocedure, jsonb_build_array(jsonb_build_array(
      $o$IF (e.snapshot->>'scheduled_at')::timestamptz < now()+interval '2 minutes' THEN RAISE EXCEPTION 'INSTAGRAM:SCHEDULE_AT_LEAST_TWO_MINUTES_AHEAD'; END IF;$o$,
      $n$PERFORM app_private.mw_require_current(c);
    IF (e.snapshot->>'scheduled_at')::timestamptz < now()+interval '2 minutes' THEN RAISE EXCEPTION 'INSTAGRAM:SCHEDULE_AT_LEAST_TWO_MINUTES_AHEAD'; END IF;$n$)));
  END IF;
  IF to_regprocedure('public.app_meta_workflow_service(text,jsonb)') IS NOT NULL THEN
    PERFORM pg_temp.mw_patch('public.app_meta_workflow_service(text,jsonb)'::regprocedure, jsonb_build_array(jsonb_build_array(
      $o$ -- No stale approval is allowed to continue building creatives/ads.$o$,
      $n$ -- No content whose project facts changed since approval goes into an ad.
 FOR item IN SELECT value FROM jsonb_array_elements(p.plan->'content') LOOP
  PERFORM app_private.mw_require_current(mc) FROM public.mos_content mc WHERE mc.id=(item->>'id')::uuid;
 END LOOP;
 -- No stale approval is allowed to continue building creatives/ads.$n$)));
  END IF;
END $content$;

-- The content under a Meta object whose facts changed: turning that object on waits for a person.
CREATE FUNCTION public.app_marketing_object_stale(p_meta_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('content_id', c.id, 'title', c.title)), '[]'::jsonb)
    FROM public.app_meta_objects o
    JOIN public.mos_execution_ads x ON x.platform_ad_id = o.meta_id AND x.archived_at IS NULL
    JOIN public.mos_content c ON c.id = x.content_id
   WHERE (o.meta_id = p_meta_id OR o.adset_meta_id = p_meta_id OR o.campaign_meta_id = p_meta_id) AND o.level = 'ad'
     AND app_private.mw_freshness(c)->>'state' IN ('stale', 'project_missing')
$$;

-- ---------------------------------------------------------------- the plan
-- A target date is planning only: it never creates a publication, a job or anything outbound
-- (scheduling stays the publishing path's, with its own permission). Notes sit on a day.
CREATE TABLE public.app_marketing_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL,
  project_id uuid,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz);
CREATE INDEX app_marketing_notes_day ON public.app_marketing_notes(day) WHERE archived_at IS NULL;
ALTER TABLE public.app_marketing_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_marketing_notes FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- notify-only rules
-- A rule watches Meta objects over a window and tells people when its conditions match. It never
-- changes anything at Meta. Every save is a version; every check keeps what it read and decided.
CREATE TABLE public.app_marketing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  enabled boolean NOT NULL DEFAULT false,
  definition jsonb NOT NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz);
CREATE TABLE public.app_marketing_rule_versions (
  rule_id uuid NOT NULL REFERENCES public.app_marketing_rules(id),
  version integer NOT NULL,
  name text NOT NULL,
  enabled boolean NOT NULL,
  definition jsonb NOT NULL,
  saved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, version));
CREATE TABLE public.app_marketing_rule_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES public.app_marketing_rules(id),
  rule_version integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('completed', 'skipped')),
  reason text,
  window_from date, window_to date, data_as_of timestamptz, coverage jsonb,
  checked integer NOT NULL DEFAULT 0, matched integer NOT NULL DEFAULT 0, excluded integer NOT NULL DEFAULT 0,
  held integer NOT NULL DEFAULT 0, notices integer NOT NULL DEFAULT 0,
  checked_by uuid REFERENCES public.users(id) ON DELETE SET NULL);
CREATE INDEX app_marketing_rule_runs_rule ON public.app_marketing_rule_runs(rule_id, at DESC);
CREATE TABLE public.app_marketing_rule_results (
  -- A check writes its results, then its run with the final counts (runs are never updated).
  run_id uuid NOT NULL REFERENCES public.app_marketing_rule_runs(id) DEFERRABLE INITIALLY DEFERRED,
  rule_id uuid NOT NULL REFERENCES public.app_marketing_rules(id),
  meta_id text NOT NULL,
  level text NOT NULL,
  name text,
  outcome text NOT NULL CHECK (outcome IN ('no_match', 'excluded', 'matched', 'held')),
  reason text,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  conditions jsonb NOT NULL DEFAULT '[]'::jsonb,
  notified boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, meta_id));
CREATE INDEX app_marketing_rule_notices ON public.app_marketing_rule_results(rule_id, meta_id, at DESC) WHERE notified;
CREATE INDEX app_marketing_rule_recent ON public.app_marketing_rule_results(at DESC) WHERE notified;
CREATE TRIGGER app_marketing_rule_versions_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_rule_versions
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable();
CREATE TRIGGER app_marketing_rule_runs_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_rule_runs
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable();
CREATE TRIGGER app_marketing_rule_results_immutable BEFORE UPDATE OR DELETE ON public.app_marketing_rule_results
  FOR EACH ROW EXECUTE FUNCTION app_private.mw_immutable();
ALTER TABLE public.app_marketing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_marketing_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_marketing_rule_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_marketing_rule_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_marketing_rules, public.app_marketing_rule_versions, public.app_marketing_rule_runs, public.app_marketing_rule_results
  FROM PUBLIC, anon, authenticated;

-- A definition the checker can run, or a named reason it cannot.
CREATE FUNCTION app_private.mw_rule_valid(d jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb; out jsonb;
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'rule_invalid: definition' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'level', '') NOT IN ('campaign', 'adset', 'ad') THEN RAISE EXCEPTION 'rule_invalid: level' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(d->>'window_days', '') !~ '^[0-9]{1,2}$' OR (d->>'window_days')::int NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'rule_invalid: window_days' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(d->'conditions') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'conditions') NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'rule_invalid: conditions' USING ERRCODE = 'WS422'; END IF;
  FOR c IN SELECT value FROM jsonb_array_elements(d->'conditions') LOOP
    IF coalesce(c->>'metric', '') NOT IN ('spend', 'impressions', 'link_clicks', 'ctr', 'conversations', 'cost_per_conversation', 'leads', 'cost_per_lead')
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
  IF jsonb_typeof(coalesce(d->'recipients', '[]'::jsonb)) IS DISTINCT FROM 'array' OR jsonb_array_length(coalesce(d->'recipients', '[]'::jsonb)) > 10
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(d->'recipients', '[]'::jsonb)) x WHERE x !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'rule_invalid: recipients' USING ERRCODE = 'WS422';
  END IF;
  out := jsonb_build_object('level', d->>'level', 'window_days', (d->>'window_days')::int, 'conditions', d->'conditions',
    'cooldown_hours', (d->>'cooldown_hours')::int, 'max_notices_per_day', (d->>'max_notices_per_day')::int,
    'cadence_minutes', coalesce(d->>'cadence_minutes', '60')::int, 'include_paused', coalesce((d->>'include_paused')::boolean, false),
    'recipients', coalesce(d->'recipients', '[]'::jsonb));
  IF d ? 'min_spend' THEN out := out || jsonb_build_object('min_spend', d->'min_spend'); END IF;
  IF d ? 'meta_ids' AND jsonb_array_length(d->'meta_ids') > 0 THEN out := out || jsonb_build_object('meta_ids', d->'meta_ids'); END IF;
  RETURN out;
END $$;

-- One check of one rule: what it read, what it excluded and why, what matched, what it told people.
CREATE FUNCTION app_private.mw_rule_check(p_rule uuid, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_marketing_rules; d jsonb; st app_private.meta_insights_state; tz text; t date; f date; cov jsonb;
  run uuid := gen_random_uuid(); o record; m jsonb; c jsonb; v numeric; ok boolean; outcome text; why text; notify boolean;
  n_checked int := 0; n_matched int := 0; n_excluded int := 0; n_held int := 0; n_notices int := 0; today_notices int; paused_by jsonb;
BEGIN
  SELECT * INTO r FROM public.app_marketing_rules WHERE id = p_rule AND archived_at IS NULL FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
  d := r.definition;
  SELECT * INTO st FROM app_private.meta_insights_state WHERE singleton;
  tz := coalesce(nullif(st.timezone, ''), 'Asia/Riyadh');
  t := (now() AT TIME ZONE tz)::date;
  f := t - ((d->>'window_days')::int - 1);
  cov := app_private.meta_import_coverage(f, t);
  IF cov->>'state' <> 'covered' OR st.last_success_at IS NULL OR st.last_success_at < now() - interval '36 hours' THEN
    INSERT INTO public.app_marketing_rule_runs(id, rule_id, rule_version, status, reason, window_from, window_to, data_as_of, coverage, checked_by)
    VALUES (run, r.id, r.version, 'skipped',
      CASE WHEN cov->>'state' = 'never_imported' THEN 'data_not_imported' WHEN cov->>'state' <> 'covered' THEN 'data_partial' ELSE 'data_stale' END,
      f, t, st.last_success_at, cov, p_actor);
    RETURN run;
  END IF;
  SELECT count(*) INTO today_notices FROM public.app_marketing_rule_results x
   WHERE x.rule_id = r.id AND x.notified AND (x.at AT TIME ZONE tz)::date = t;
  FOR o IN
    SELECT ob.meta_id, ob.level, ob.name, ob.status, ob.effective_status
      FROM public.app_meta_objects ob
     WHERE ob.level = d->>'level'
       AND (NOT d ? 'meta_ids' OR ob.meta_id IN (SELECT jsonb_array_elements_text(d->'meta_ids')))
     ORDER BY ob.meta_id
  LOOP
    n_checked := n_checked + 1;
    SELECT jsonb_build_object('spend', coalesce(sum(i.spend), 0), 'impressions', coalesce(sum(i.impressions), 0),
             'link_clicks', coalesce(sum(i.link_clicks), 0), 'conversations', coalesce(sum(i.conversations), 0))
      INTO m FROM public.app_meta_insights_daily i WHERE i.level = o.level AND i.meta_id = o.meta_id AND i.day BETWEEN f AND t;
    m := m || jsonb_build_object('leads', (
      SELECT count(DISTINCT l.client_id) FROM public.app_ad_leads l LEFT JOIN public.app_meta_objects a ON a.meta_id = l.meta_ad_id AND a.level = 'ad'
       WHERE l.client_id IS NOT NULL AND (l.event_at AT TIME ZONE tz)::date BETWEEN f AND t
         AND CASE o.level WHEN 'ad' THEN l.meta_ad_id = o.meta_id WHEN 'adset' THEN a.adset_meta_id = o.meta_id ELSE a.campaign_meta_id = o.meta_id END));
    m := m || jsonb_build_object(
      'ctr', CASE WHEN (m->>'impressions')::numeric > 0 THEN round((m->>'link_clicks')::numeric * 100 / (m->>'impressions')::numeric, 2) END,
      'cost_per_conversation', CASE WHEN (m->>'conversations')::numeric > 0 THEN round((m->>'spend')::numeric / (m->>'conversations')::numeric, 2) END,
      'cost_per_lead', CASE WHEN (m->>'leads')::numeric > 0 THEN round((m->>'spend')::numeric / (m->>'leads')::numeric, 2) END,
      'status', o.status, 'effective_status', o.effective_status);
    -- A person's pause stands: it is shown with every result and never undone by a rule.
    SELECT jsonb_build_object('by', ch.requested_by, 'at', ch.finished_at) INTO paused_by FROM public.app_meta_changes ch
     WHERE ch.meta_id = o.meta_id AND ch.status = 'confirmed' AND ch.action IN ('pause', 'resume') ORDER BY ch.created_at DESC LIMIT 1;
    IF paused_by IS NOT NULL AND coalesce(o.status, '') = 'PAUSED' THEN m := m || jsonb_build_object('paused_by_person', paused_by); END IF;
    outcome := NULL; why := NULL; notify := false; c := '[]'::jsonb;
    IF EXISTS (SELECT 1 FROM public.app_meta_changes ch WHERE ch.meta_id = o.meta_id AND ch.status IN ('attempted', 'uncertain')) THEN
      outcome := 'excluded'; why := 'change_unresolved';
    ELSIF coalesce(o.status, '') IN ('PAUSED', 'ARCHIVED', 'DELETED') AND NOT (d->>'include_paused')::boolean THEN
      outcome := 'excluded'; why := 'paused';
    ELSIF d ? 'min_spend' AND (m->>'spend')::numeric < (d->>'min_spend')::numeric THEN
      outcome := 'excluded'; why := 'not_enough_data';
    ELSE
      ok := true;
      FOR c IN SELECT value FROM jsonb_array_elements(d->'conditions') LOOP
        v := (m->>(c->>'metric'))::numeric;
        IF v IS NULL THEN ok := NULL; EXIT; END IF;
        ok := ok AND CASE c->>'op' WHEN '>' THEN v > (c->>'value')::numeric WHEN '>=' THEN v >= (c->>'value')::numeric
                                   WHEN '<' THEN v < (c->>'value')::numeric ELSE v <= (c->>'value')::numeric END;
      END LOOP;
      c := d->'conditions';
      IF ok IS NULL THEN outcome := 'excluded'; why := 'not_enough_data';
      ELSIF NOT ok THEN outcome := 'no_match';
      ELSIF EXISTS (SELECT 1 FROM public.app_marketing_rule_results x WHERE x.rule_id = r.id AND x.meta_id = o.meta_id AND x.notified
                     AND x.at > now() - make_interval(hours => (d->>'cooldown_hours')::int)) THEN
        outcome := 'held'; why := 'cooldown';
      ELSIF today_notices >= (d->>'max_notices_per_day')::int THEN
        outcome := 'held'; why := 'daily_limit';
      ELSE
        outcome := 'matched'; notify := true; today_notices := today_notices + 1;
      END IF;
    END IF;
    INSERT INTO public.app_marketing_rule_results(run_id, rule_id, meta_id, level, name, outcome, reason, metrics, conditions, notified)
    VALUES (run, r.id, o.meta_id, o.level, o.name, outcome, why, m, c, notify);
    IF outcome = 'excluded' THEN n_excluded := n_excluded + 1; ELSIF outcome = 'held' THEN n_held := n_held + 1; END IF;
    IF outcome IN ('matched', 'held') THEN n_matched := n_matched + 1; END IF;
    IF notify THEN n_notices := n_notices + 1; END IF;
  END LOOP;
  INSERT INTO public.app_marketing_rule_runs(id, rule_id, rule_version, status, window_from, window_to, data_as_of, coverage,
    checked, matched, excluded, held, notices, checked_by)
  VALUES (run, r.id, r.version, 'completed', f, t, st.last_success_at, cov, n_checked, n_matched, n_excluded, n_held, n_notices, p_actor);
  RETURN run;
END $$;

-- ---------------------------------------------------------------- what the screens read
CREATE FUNCTION public.app_marketing_view(p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; pid uuid; live jsonb; out jsonb; projects_model uuid;
BEGIN
  SELECT m.id INTO projects_model FROM public.models m WHERE m.name = 'all_projects';
  IF p_action = 'projects' THEN
    me := app_private.mw_require('facts.view');
    SELECT coalesce(jsonb_agg(row ORDER BY row->>'name'), '[]'::jsonb) INTO out FROM (
      SELECT jsonb_build_object('id', r.id, 'name', coalesce(r.data->>'project_name', ''), 'live', l.facts, 'fingerprint', app_private.mw_fingerprint(l.facts),
        'approved', (SELECT jsonb_build_object('version', f.version, 'fingerprint', f.fingerprint, 'approved_at', f.approved_at, 'approved_by', f.approved_by)
                       FROM public.app_marketing_facts f WHERE f.project_id = r.id ORDER BY f.version DESC LIMIT 1),
        'content', (SELECT jsonb_build_object('total', count(*),
                      'stale', count(*) FILTER (WHERE fr->>'state' IN ('stale', 'project_missing')),
                      'approved', count(*) FILTER (WHERE fr->>'state' IN ('current', 'confirmed', 'unchecked')),
                      'in_progress', count(*) FILTER (WHERE fr->>'state' = 'not_approved'))
                      FROM (SELECT app_private.mw_freshness(c) AS fr FROM public.mos_content c WHERE c.project_id = r.id AND c.archived_at IS NULL) z),
        'campaigns', (SELECT count(*) FROM public.mos_campaigns mc WHERE mc.project_id = r.id AND mc.archived_at IS NULL)) AS row
        FROM public.records r CROSS JOIN LATERAL (SELECT app_private.mw_facts_live(r.id) AS facts) l
       WHERE r.model_id = projects_model) q;
    RETURN jsonb_build_object('projects', out);
  ELSIF p_action = 'project' THEN
    me := app_private.mw_require('facts.view');
    pid := nullif(p_payload->>'project_id', '')::uuid;
    live := app_private.mw_facts_live(pid);
    IF live IS NULL THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'WS422'; END IF;
    RETURN jsonb_build_object('id', pid, 'live', live, 'fingerprint', app_private.mw_fingerprint(live),
      'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', f.version, 'facts', f.facts, 'fingerprint', f.fingerprint, 'note', f.note,
                     'approved_at', f.approved_at, 'approved_by', f.approved_by) ORDER BY f.version DESC), '[]'::jsonb)
                     FROM public.app_marketing_facts f WHERE f.project_id = pid),
      'changes', (SELECT app_private.mw_facts_diff(f.facts->'quotable', live->'quotable') FROM public.app_marketing_facts f
                   WHERE f.project_id = pid ORDER BY f.version DESC LIMIT 1),
      'content', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'freshness', app_private.mw_freshness(c)) ORDER BY c.created_at DESC), '[]'::jsonb)
                    FROM public.mos_content c WHERE c.project_id = pid AND c.archived_at IS NULL));
  ELSIF p_action = 'freshness' THEN
    -- Badges on the work lists: whoever sees the work sees whether it still holds.
    IF NOT (app_private.has('marketing', 'overview.view') OR app_private.has('marketing', 'content.view') OR app_private.has('marketing', 'facts.view')) THEN
      PERFORM app_private.mw_require('content.view');
    END IF;
    RETURN (SELECT coalesce(jsonb_object_agg(c.id, app_private.mw_freshness(c)), '{}'::jsonb) FROM public.mos_content c
             WHERE c.archived_at IS NULL AND c.data ? 'app_approval'
               AND (jsonb_typeof(p_payload->'ids') IS DISTINCT FROM 'array' OR c.id::text IN (SELECT jsonb_array_elements_text(p_payload->'ids'))));
  ELSIF p_action = 'attention' THEN
    me := app_private.mw_require('overview.view');
    -- Each list follows the key of the screen it opens.
    RETURN jsonb_build_object(
      'stale', CASE WHEN app_private.has('marketing', 'content.view') OR app_private.has('marketing', 'facts.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'project_id', c.project_id, 'changes', fr->'changes')), '[]'::jsonb)
                     FROM (SELECT c0.*, app_private.mw_freshness(c0) AS fr FROM public.mos_content c0 WHERE c0.archived_at IS NULL AND c0.data ? 'app_approval') c
                    WHERE fr->>'state' IN ('stale', 'project_missing')) END,
      'facts_changed', CASE WHEN app_private.has('marketing', 'facts.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.data->>'project_name', 'version', f.version)), '[]'::jsonb)
                     FROM public.records r JOIN LATERAL (SELECT * FROM public.app_marketing_facts f0 WHERE f0.project_id = r.id ORDER BY f0.version DESC LIMIT 1) f ON true
                    WHERE r.model_id = projects_model AND f.fingerprint <> app_private.mw_fingerprint(app_private.mw_facts_live(r.id))) END,
      'meta_changes', CASE WHEN app_private.has('marketing', 'campaigns.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ch.id, 'meta_id', ch.meta_id, 'action', ch.action, 'status', ch.status, 'created_at', ch.created_at,
                     'name', (SELECT o.name FROM public.app_meta_objects o WHERE o.meta_id = ch.meta_id)) ORDER BY ch.created_at), '[]'::jsonb)
                     FROM public.app_meta_changes ch WHERE ch.status IN ('attempted', 'uncertain')) END,
      'notices', CASE WHEN app_private.has('marketing', 'rules.view') THEN
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('rule_id', x.rule_id, 'rule', ru.name, 'meta_id', x.meta_id, 'name', x.name, 'at', x.at, 'metrics', x.metrics) ORDER BY x.at DESC), '[]'::jsonb)
                     FROM (SELECT * FROM public.app_marketing_rule_results y WHERE y.notified AND y.at > now() - interval '7 days' ORDER BY y.at DESC LIMIT 50) x
                     JOIN public.app_marketing_rules ru ON ru.id = x.rule_id) END);
  ELSIF p_action = 'readiness' THEN
    me := app_private.mw_require('overview.view');
    RETURN jsonb_build_object(
      'brand', (SELECT jsonb_build_object('name', coalesce(nullif(b.name_ar, ''), nullif(b.name_en, '')) IS NOT NULL, 'logo', b.logo_file_id IS NOT NULL)
                  FROM public.app_marketing_brand b LIMIT 1),
      'projects', (SELECT jsonb_build_object('total', count(*), 'approved', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.app_marketing_facts f WHERE f.project_id = r.id)))
                     FROM public.records r WHERE r.model_id = projects_model),
      'accounts', (SELECT coalesce(jsonb_agg(jsonb_build_object('platform', a.platform, 'handle', a.handle, 'connected', a.is_connected, 'can_publish', a.can_publish)
                     ORDER BY a.platform), '[]'::jsonb) FROM public.mos_platform_accounts a WHERE a.archived_at IS NULL),
      'meta', (SELECT jsonb_build_object('imported_at', s.last_success_at, 'from', s.backfilled_from, 'enabled', s.enabled, 'currency', s.currency, 'timezone', s.timezone,
                 'objects', (SELECT count(*) FROM public.app_meta_objects))
                 FROM app_private.meta_insights_state s WHERE s.singleton),
      'ad_settings', (SELECT jsonb_build_object('saved_audience', s.saved_audience_id IS NOT NULL, 'destination', s.default_destination, 'currency', s.currency)
                        FROM public.app_marketing_ad_settings s LIMIT 1),
      'writer', (SELECT jsonb_build_object('enabled', w.is_enabled) FROM public.mos_writing_settings w LIMIT 1),
      'rules', (SELECT jsonb_build_object('total', count(*), 'enabled', count(*) FILTER (WHERE ru.enabled)) FROM public.app_marketing_rules ru WHERE ru.archived_at IS NULL),
      'automatic_rule_checks', false);
  ELSIF p_action = 'notes' THEN
    me := app_private.mw_require('content.view');
    IF nullif(p_payload->>'from', '') IS NULL OR nullif(p_payload->>'to', '') IS NULL OR (p_payload->>'to')::date < (p_payload->>'from')::date
       OR (p_payload->>'to')::date - (p_payload->>'from')::date > 120 THEN
      RAISE EXCEPTION 'period_invalid: Choose up to four months' USING ERRCODE = 'WS422';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'day', n.day, 'project_id', n.project_id, 'body', n.body, 'created_by', n.created_by,
        'created_at', n.created_at) ORDER BY n.day, n.created_at), '[]'::jsonb)
      FROM public.app_marketing_notes n WHERE n.archived_at IS NULL AND n.day BETWEEN (p_payload->>'from')::date AND (p_payload->>'to')::date);
  ELSIF p_action = 'rules' THEN
    me := app_private.mw_require('rules.view');
    RETURN jsonb_build_object('rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ru.id, 'name', ru.name, 'version', ru.version, 'enabled', ru.enabled,
        'definition', ru.definition, 'updated_at', ru.updated_at,
        'last_run', (SELECT to_jsonb(x) FROM public.app_marketing_rule_runs x WHERE x.rule_id = ru.id ORDER BY x.at DESC LIMIT 1)) ORDER BY ru.created_at), '[]'::jsonb)
      FROM public.app_marketing_rules ru WHERE ru.archived_at IS NULL));
  ELSIF p_action = 'rule' THEN
    me := app_private.mw_require('rules.view');
    RETURN (SELECT jsonb_build_object('rule', to_jsonb(ru),
        'versions', (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version DESC), '[]'::jsonb) FROM public.app_marketing_rule_versions v WHERE v.rule_id = ru.id),
        'runs', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC), '[]'::jsonb) FROM (SELECT * FROM public.app_marketing_rule_runs y WHERE y.rule_id = ru.id ORDER BY y.at DESC LIMIT 20) x),
        'results', (SELECT coalesce(jsonb_agg(to_jsonb(rr) ORDER BY rr.outcome, rr.meta_id), '[]'::jsonb) FROM public.app_marketing_rule_results rr
                     WHERE rr.run_id = (SELECT y.id FROM public.app_marketing_rule_runs y WHERE y.rule_id = ru.id ORDER BY y.at DESC LIMIT 1)))
      FROM public.app_marketing_rules ru WHERE ru.id = nullif(p_payload->>'id', '')::uuid);
  END IF;
  RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- what people decide
CREATE FUNCTION public.app_marketing_act(p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; pid uuid; live jsonb; fp text; latest public.app_marketing_facts; c public.mos_content; fr jsonb;
  r public.app_marketing_rules; d jsonb; rid uuid; run uuid;
BEGIN
  IF p_action = 'approve_facts' THEN
    me := app_private.mw_require('facts.approve');
    pid := nullif(p_payload->>'project_id', '')::uuid;
    PERFORM pg_advisory_xact_lock(hashtext('app_marketing_facts:' || coalesce(pid::text, '')));
    live := app_private.mw_facts_live(pid);
    IF live IS NULL THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'WS422'; END IF;
    fp := app_private.mw_fingerprint(live);
    -- The person approves the facts they saw: if inventory moved since, they look again.
    IF p_payload ? 'fingerprint' AND p_payload->>'fingerprint' IS DISTINCT FROM fp THEN
      RAISE EXCEPTION 'source_changed: The project''s facts changed while you were reviewing them' USING ERRCODE = 'WS409';
    END IF;
    SELECT * INTO latest FROM public.app_marketing_facts f WHERE f.project_id = pid ORDER BY f.version DESC LIMIT 1;
    IF latest.fingerprint = fp THEN RETURN jsonb_build_object('version', latest.version, 'unchanged', true); END IF;
    INSERT INTO public.app_marketing_facts(project_id, version, facts, fingerprint, note, approved_by)
    VALUES (pid, coalesce(latest.version, 0) + 1, live, fp, nullif(btrim(coalesce(p_payload->>'note', '')), ''), me)
    RETURNING * INTO latest;
    RETURN jsonb_build_object('version', latest.version, 'unchanged', false);
  ELSIF p_action = 'confirm_content' THEN
    me := app_private.mw_require('content.recheck');
    SELECT * INTO c FROM public.mos_content mc WHERE mc.id = nullif(p_payload->>'content_id', '')::uuid AND mc.archived_at IS NULL FOR UPDATE;
    IF c.id IS NULL THEN RAISE EXCEPTION 'content_not_found' USING ERRCODE = 'WS422'; END IF;
    fr := app_private.mw_freshness(c);
    IF fr->>'state' <> 'stale' THEN RETURN jsonb_build_object('state', fr->>'state'); END IF;
    INSERT INTO public.mos_content_events(content_id, kind, actor_user_id, detail)
    VALUES (c.id, 'facts_confirmed', me, jsonb_build_object('fingerprint', app_private.mw_fingerprint(app_private.mw_facts_live(c.project_id)),
      'round', c.data->'app_approval'->'round', 'changes', fr->'changes', 'note', nullif(btrim(coalesce(p_payload->>'note', '')), '')));
    RETURN jsonb_build_object('state', 'confirmed');
  ELSIF p_action = 'plan_date' THEN
    me := app_private.mw_require('content.plan');
    SELECT * INTO c FROM public.mos_content mc WHERE mc.id = nullif(p_payload->>'content_id', '')::uuid AND mc.archived_at IS NULL FOR UPDATE;
    IF c.id IS NULL THEN RAISE EXCEPTION 'content_not_found' USING ERRCODE = 'WS422'; END IF;
    -- An instant with its zone, never a wall clock (Postgres would read it as UTC).
    IF nullif(p_payload->>'target_publish_at', '') IS NOT NULL AND p_payload->>'target_publish_at' !~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' THEN
      RAISE EXCEPTION 'date_invalid: The date needs its time zone' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.mos_content SET target_publish_at = nullif(p_payload->>'target_publish_at', '')::timestamptz, updated_at = now() WHERE id = c.id;
    INSERT INTO public.mos_content_events(content_id, kind, actor_user_id, detail)
    VALUES (c.id, 'planned_date', me, jsonb_build_object('before', c.target_publish_at, 'after', nullif(p_payload->>'target_publish_at', '')::timestamptz));
    RETURN jsonb_build_object('id', c.id, 'target_publish_at', nullif(p_payload->>'target_publish_at', '')::timestamptz);
  ELSIF p_action = 'note_add' THEN
    me := app_private.mw_require('content.plan');
    IF nullif(p_payload->>'day', '') IS NULL OR char_length(btrim(coalesce(p_payload->>'body', ''))) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'note_invalid: A note needs a day and up to 500 characters' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_marketing_notes(day, project_id, body, created_by)
    VALUES ((p_payload->>'day')::date, nullif(p_payload->>'project_id', '')::uuid, btrim(p_payload->>'body'), me) RETURNING id INTO rid;
    RETURN jsonb_build_object('id', rid);
  ELSIF p_action = 'note_archive' THEN
    me := app_private.mw_require('content.plan');
    UPDATE public.app_marketing_notes SET archived_at = now() WHERE id = nullif(p_payload->>'id', '')::uuid AND archived_at IS NULL RETURNING id INTO rid;
    IF rid IS NULL THEN RAISE EXCEPTION 'note_not_found' USING ERRCODE = 'WS422'; END IF;
    RETURN jsonb_build_object('id', rid);
  ELSIF p_action = 'rule_save' THEN
    me := app_private.mw_require('rules.manage');
    d := app_private.mw_rule_valid(p_payload->'definition');
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(d->'recipients') x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x::uuid AND u.is_active)) THEN
      RAISE EXCEPTION 'rule_invalid: recipients' USING ERRCODE = 'WS422';
    END IF;
    IF char_length(btrim(coalesce(p_payload->>'name', ''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'rule_invalid: name' USING ERRCODE = 'WS422'; END IF;
    rid := nullif(p_payload->>'id', '')::uuid;
    IF rid IS NULL THEN
      INSERT INTO public.app_marketing_rules(name, definition, created_by, updated_by) VALUES (btrim(p_payload->>'name'), d, me, me) RETURNING * INTO r;
    ELSE
      SELECT * INTO r FROM public.app_marketing_rules WHERE id = rid AND archived_at IS NULL FOR UPDATE;
      IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
      IF (p_payload->>'expected_version')::int IS DISTINCT FROM r.version THEN
        RAISE EXCEPTION 'version_mismatch: Someone changed this rule; reload it' USING ERRCODE = 'WS409';
      END IF;
      UPDATE public.app_marketing_rules SET name = btrim(p_payload->>'name'), definition = d, version = version + 1, updated_by = me, updated_at = now()
       WHERE id = rid RETURNING * INTO r;
    END IF;
    INSERT INTO public.app_marketing_rule_versions(rule_id, version, name, enabled, definition, saved_by) VALUES (r.id, r.version, r.name, r.enabled, r.definition, me);
    RETURN jsonb_build_object('id', r.id, 'version', r.version);
  ELSIF p_action IN ('rule_enable', 'rule_disable', 'rule_archive') THEN
    me := app_private.mw_require('rules.manage');
    SELECT * INTO r FROM public.app_marketing_rules WHERE id = nullif(p_payload->>'id', '')::uuid AND archived_at IS NULL FOR UPDATE;
    IF r.id IS NULL THEN RAISE EXCEPTION 'rule_not_found' USING ERRCODE = 'WS422'; END IF;
    IF (p_payload->>'expected_version')::int IS DISTINCT FROM r.version THEN
      RAISE EXCEPTION 'version_mismatch: Someone changed this rule; reload it' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_marketing_rules SET enabled = (p_action = 'rule_enable'), version = version + 1, updated_by = me, updated_at = now(),
      archived_at = CASE WHEN p_action = 'rule_archive' THEN now() END
     WHERE id = r.id RETURNING * INTO r;
    INSERT INTO public.app_marketing_rule_versions(rule_id, version, name, enabled, definition, saved_by) VALUES (r.id, r.version, r.name, r.enabled, r.definition, me);
    RETURN jsonb_build_object('id', r.id, 'version', r.version, 'enabled', r.enabled);
  ELSIF p_action = 'rule_check' THEN
    me := app_private.mw_require('rules.manage');
    run := app_private.mw_rule_check(nullif(p_payload->>'id', '')::uuid, me);
    RETURN (SELECT to_jsonb(x) FROM public.app_marketing_rule_runs x WHERE x.id = run);
  END IF;
  RAISE EXCEPTION 'unknown_action: %', p_action USING ERRCODE = 'WS422';
END $$;

DO $grants$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['app_private.mw_require(text)', 'app_private.mw_facts_live(uuid)', 'app_private.mw_fingerprint(jsonb)',
    'app_private.mw_facts_diff(jsonb,jsonb)', 'app_private.mw_facts_stamp(uuid)', 'app_private.mw_freshness(public.mos_content)',
    'app_private.mw_rule_valid(jsonb)', 'app_private.mw_rule_check(uuid,uuid)', 'app_private.mw_immutable()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
  -- The publishing queue runs as the service role and checks freshness before every handoff.
  REVOKE ALL ON FUNCTION app_private.mw_require_current(public.mos_content) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION app_private.mw_require_current(public.mos_content) TO service_role;
  REVOKE ALL ON FUNCTION public.app_marketing_object_stale(text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.app_marketing_object_stale(text) TO service_role;
  REVOKE ALL ON FUNCTION public.app_marketing_view(text, jsonb), public.app_marketing_act(text, jsonb) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.app_marketing_view(text, jsonb), public.app_marketing_act(text, jsonb) TO authenticated;
END $grants$;

COMMIT;
