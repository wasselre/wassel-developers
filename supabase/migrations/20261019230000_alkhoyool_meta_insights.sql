-- Meta's own numbers in the app (owner, 2026-10-19; docs/ad-attribution.md).
--
-- The server reads the bound ad account's Insights (GET only, writesEnabled
-- stays false) and stores them here by Meta ID, so every campaign, ad set and
-- ad Meta reports is covered, whether or not the app holds it
-- (mos_execution_ads.platform_ad_id) or a ManyChat tag is linked to it
-- (alk_ad_tags.meta_ad_id). mos_ad_metrics_daily (keyed to app ads, no writer)
-- is left as it is.
--
--   alk_meta_objects             campaigns, ad sets and ads as last read: names,
--                                delivery status, budgets, budget remaining,
--                                learning stage, issues.
--   alk_meta_insights_daily      one row per object and day (account time zone).
--                                Each run replaces its window: today and the
--                                last days Meta still revises.
--   alk_meta_insights_total      since-start totals per object: reach and
--                                frequency do not add up across days or ads.
--   alk_meta_insights_placement  per ad, day, platform and position.
--   alk_meta_insights_runs       every import: when, why, what, how it ended.
--
-- Who runs an import: /api/meta-insights, called by pg_cron through the vault
-- secret (scripts/meta-insights/activate.sql, a reviewed capability change) or
-- by «تحديث الآن» in the tab. The database decides whether a run may start
-- (switched on, not running, due, not backing off after a rate limit) and holds
-- one lease at a time. Nothing here is scheduled by this migration and the
-- switch starts off.
BEGIN;

-- ---------------------------------------------------------------- what Meta has
CREATE TABLE public.alk_meta_objects (
  meta_id text PRIMARY KEY CHECK (meta_id ~ '^[0-9]{5,25}$'),
  level text NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  name text,
  campaign_meta_id text,
  adset_meta_id text,
  status text,
  configured_status text,
  effective_status text,
  objective text,
  optimization_goal text,
  -- Account currency, major units (Meta sends budgets in minor units).
  daily_budget numeric,
  lifetime_budget numeric,
  budget_remaining numeric,
  learning_stage text,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  info jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_time timestamptz,
  updated_time timestamptz,
  -- When the object list last included it; null = known from Insights only.
  listed_at timestamptz,
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_meta_objects_campaign ON public.alk_meta_objects (campaign_meta_id, level);

-- The numbers, as one set of columns in every insights table.
CREATE TABLE public.alk_meta_insights_daily (
  level text NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  meta_id text NOT NULL,
  day date NOT NULL,
  campaign_meta_id text,
  adset_meta_id text,
  spend numeric NOT NULL DEFAULT 0,
  impressions bigint NOT NULL DEFAULT 0,
  reach bigint,
  frequency numeric,
  clicks bigint NOT NULL DEFAULT 0,
  unique_clicks bigint,
  link_clicks bigint NOT NULL DEFAULT 0,
  unique_link_clicks bigint,
  outbound_clicks bigint,
  conversations bigint NOT NULL DEFAULT 0,
  first_replies bigint NOT NULL DEFAULT 0,
  depth2 bigint NOT NULL DEFAULT 0,
  depth3 bigint NOT NULL DEFAULT 0,
  post_engagement bigint NOT NULL DEFAULT 0,
  reactions bigint NOT NULL DEFAULT 0,
  comments bigint NOT NULL DEFAULT 0,
  saves bigint NOT NULL DEFAULT 0,
  shares bigint NOT NULL DEFAULT 0,
  profile_visits bigint NOT NULL DEFAULT 0,
  video_plays bigint NOT NULL DEFAULT 0,
  video_p25 bigint NOT NULL DEFAULT 0,
  video_p50 bigint NOT NULL DEFAULT 0,
  video_p75 bigint NOT NULL DEFAULT 0,
  video_p95 bigint NOT NULL DEFAULT 0,
  video_p100 bigint NOT NULL DEFAULT 0,
  thruplays bigint NOT NULL DEFAULT 0,
  video_avg_seconds numeric,
  -- Every action Meta reported: {action_type: value}, and its cost per action.
  actions jsonb NOT NULL DEFAULT '{}'::jsonb,
  costs jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Meta's own rates for the row (ctr, cpc, cpm, …), kept as reported.
  extra jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (level, meta_id, day)
);
CREATE INDEX alk_meta_insights_daily_campaign ON public.alk_meta_insights_daily (campaign_meta_id, day);
CREATE INDEX alk_meta_insights_daily_day ON public.alk_meta_insights_daily (level, day);

CREATE TABLE public.alk_meta_insights_total (LIKE public.alk_meta_insights_daily INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE public.alk_meta_insights_total DROP COLUMN day;
ALTER TABLE public.alk_meta_insights_total ADD COLUMN date_start date, ADD COLUMN date_stop date,
  ADD COLUMN quality_ranking text, ADD COLUMN engagement_rate_ranking text, ADD COLUMN conversion_rate_ranking text,
  ADD PRIMARY KEY (level, meta_id);
CREATE INDEX alk_meta_insights_total_campaign ON public.alk_meta_insights_total (campaign_meta_id);

CREATE TABLE public.alk_meta_insights_placement (
  meta_id text NOT NULL,
  day date NOT NULL,
  platform text NOT NULL,
  position text NOT NULL,
  campaign_meta_id text,
  adset_meta_id text,
  spend numeric NOT NULL DEFAULT 0,
  impressions bigint NOT NULL DEFAULT 0,
  reach bigint,
  clicks bigint NOT NULL DEFAULT 0,
  link_clicks bigint NOT NULL DEFAULT 0,
  conversations bigint NOT NULL DEFAULT 0,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meta_id, day, platform, position)
);
CREATE INDEX alk_meta_insights_placement_campaign ON public.alk_meta_insights_placement (campaign_meta_id, day);

-- ---------------------------------------------------------------- the imports
CREATE TABLE public.alk_meta_insights_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'rate_limited', 'error', 'expired')),
  since date,
  until date,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text CHECK (error IS NULL OR char_length(error) <= 500)
);
CREATE INDEX alk_meta_insights_runs_started ON public.alk_meta_insights_runs (started_at DESC);

-- One row. enabled starts off; activation is a reviewed capability change.
CREATE TABLE alkhoyool_private.meta_insights_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  -- Scheduled runs: at most one per interval (pg_cron asks every 5 minutes).
  interval_minutes integer NOT NULL DEFAULT 15 CHECK (interval_minutes BETWEEN 5 AND 180),
  -- «تحديث الآن»: at most one start per this many seconds, whoever asks.
  manual_spacing_seconds integer NOT NULL DEFAULT 60 CHECK (manual_spacing_seconds BETWEEN 15 AND 3600),
  -- Today plus the days before it Meta may still revise.
  lookback_days integer NOT NULL DEFAULT 3 CHECK (lookback_days BETWEEN 1 AND 28),
  -- How far back the first run reads.
  backfill_days integer NOT NULL DEFAULT 90 CHECK (backfill_days BETWEEN 1 AND 1095),
  backfilled_from date,
  timezone text,
  currency text,
  lease uuid,
  lease_until timestamptz,
  run_id uuid,
  last_started_at timestamptz,
  last_success_at timestamptz,
  next_allowed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO alkhoyool_private.meta_insights_state DEFAULT VALUES;

ALTER TABLE public.alk_meta_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_meta_insights_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_meta_insights_total ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_meta_insights_placement ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_meta_insights_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE alkhoyool_private.meta_insights_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_meta_objects, public.alk_meta_insights_daily, public.alk_meta_insights_total, public.alk_meta_insights_placement,
  public.alk_meta_insights_runs, alkhoyool_private.meta_insights_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_meta_objects, public.alk_meta_insights_daily, public.alk_meta_insights_total, public.alk_meta_insights_placement,
  public.alk_meta_insights_runs TO service_role;

-- ---------------------------------------------------------------- scheduling
-- pg_cron's question every 5 minutes: is a scheduled run due?
CREATE FUNCTION alkhoyool_private.meta_insights_due(p_now timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.enabled
     AND (s.lease IS NULL OR s.lease_until < p_now)
     AND (s.last_started_at IS NULL OR s.last_started_at <= p_now - make_interval(mins => s.interval_minutes) + interval '30 seconds')
     AND (s.next_allowed_at IS NULL OR s.next_allowed_at <= p_now)
    FROM alkhoyool_private.meta_insights_state s WHERE s.singleton
$$;

-- Start a run (service role). Returns {outcome:'started', run_id, lease, …} or
-- {outcome: disabled | running | not_due | spacing | backoff, next_at?}.
CREATE FUNCTION public.alk_meta_insights_claim(p_trigger text, p_user uuid DEFAULT NULL, p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE s alkhoyool_private.meta_insights_state; v_run uuid; v_lease uuid := gen_random_uuid(); v_next timestamptz;
BEGIN
  IF p_trigger NOT IN ('schedule', 'manual') THEN RAISE EXCEPTION 'Unknown trigger' USING ERRCODE = '22023'; END IF;
  SELECT * INTO s FROM alkhoyool_private.meta_insights_state WHERE singleton FOR UPDATE;
  IF NOT s.enabled THEN RETURN jsonb_build_object('outcome', 'disabled'); END IF;
  -- A run that never finished: its lease lapses after 5 minutes.
  IF s.lease IS NOT NULL AND s.lease_until >= p_now THEN RETURN jsonb_build_object('outcome', 'running', 'next_at', s.lease_until); END IF;
  IF s.lease IS NOT NULL THEN
    UPDATE public.alk_meta_insights_runs SET status = 'expired', finished_at = p_now, error = 'The import stopped before it finished.'
     WHERE id = s.run_id AND status = 'running';
  END IF;
  IF s.next_allowed_at IS NOT NULL AND s.next_allowed_at > p_now THEN RETURN jsonb_build_object('outcome', 'backoff', 'next_at', s.next_allowed_at); END IF;
  IF p_trigger = 'schedule' THEN
    v_next := s.last_started_at + make_interval(mins => s.interval_minutes) - interval '30 seconds';
    IF v_next > p_now THEN RETURN jsonb_build_object('outcome', 'not_due', 'next_at', v_next); END IF;
  ELSE
    v_next := s.last_started_at + make_interval(secs => s.manual_spacing_seconds);
    IF v_next > p_now THEN RETURN jsonb_build_object('outcome', 'spacing', 'next_at', v_next); END IF;
  END IF;
  INSERT INTO public.alk_meta_insights_runs(trigger, requested_by, started_at) VALUES (p_trigger, p_user, p_now) RETURNING id INTO v_run;
  UPDATE alkhoyool_private.meta_insights_state SET lease = v_lease, lease_until = p_now + interval '5 minutes', run_id = v_run,
      last_started_at = p_now, updated_at = p_now WHERE singleton;
  RETURN jsonb_build_object('outcome', 'started', 'run_id', v_run, 'lease', v_lease, 'lookback_days', s.lookback_days,
    'backfill_days', s.backfill_days, 'backfilled_from', s.backfilled_from);
END $$;

CREATE FUNCTION alkhoyool_private.meta_insights_lease_ok(p_lease uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE v_run uuid;
BEGIN
  SELECT run_id INTO v_run FROM alkhoyool_private.meta_insights_state WHERE singleton AND lease = p_lease AND lease_until >= now();
  IF v_run IS NULL THEN RAISE EXCEPTION 'The import lease is no longer held' USING ERRCODE = '55P03'; END IF;
  RETURN v_run;
END $$;

-- ---------------------------------------------------------------- storing
-- The columns a row of numbers carries; anything else in a row is ignored.
CREATE FUNCTION alkhoyool_private.meta_num(p jsonb, k text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN jsonb_typeof(p->k) = 'number' THEN (p->>k)::numeric
                  WHEN jsonb_typeof(p->k) = 'string' AND p->>k ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (p->>k)::numeric END $$;

-- p: {account: {timezone, currency}?, objects: [...]?, daily: {level, since, until, rows}?,
--     totals: {level, rows}?, placements: {since, until, rows}?}. Each daily and
-- placement window is replaced whole: a day Meta no longer reports goes away.
CREATE FUNCTION public.alk_meta_insights_store(p_lease uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  v_run uuid := alkhoyool_private.meta_insights_lease_ok(p_lease);
  d jsonb := p->'daily'; t jsonb := p->'totals'; pl jsonb := p->'placements'; v_level text; n_obj integer := 0; n_day integer := 0; n_tot integer := 0; n_pl integer := 0;
  -- A number Meta left out counts 0 (jsonb_populate_record ignores column defaults).
  zero jsonb := '{"spend":0,"impressions":0,"clicks":0,"link_clicks":0,"conversations":0,"first_replies":0,"depth2":0,"depth3":0,
    "post_engagement":0,"reactions":0,"comments":0,"saves":0,"shares":0,"profile_visits":0,"video_plays":0,"video_p25":0,"video_p50":0,
    "video_p75":0,"video_p95":0,"video_p100":0,"thruplays":0,"actions":{},"costs":{},"extra":{}}';
BEGIN
  IF p ? 'account' THEN
    UPDATE alkhoyool_private.meta_insights_state
       SET timezone = coalesce(nullif(p->'account'->>'timezone', ''), timezone), currency = coalesce(nullif(p->'account'->>'currency', ''), currency), updated_at = now()
     WHERE singleton;
  END IF;

  IF jsonb_typeof(p->'objects') = 'array' THEN
    -- Listed objects replace what was known; objects seen only in Insights fill the gaps.
    INSERT INTO public.alk_meta_objects AS o (meta_id, level, name, campaign_meta_id, adset_meta_id, status, configured_status, effective_status, objective,
        optimization_goal, daily_budget, lifetime_budget, budget_remaining, learning_stage, issues, info, created_time, updated_time, listed_at, seen_at)
    SELECT x->>'meta_id', x->>'level', left(x->>'name', 400), x->>'campaign_meta_id', x->>'adset_meta_id', x->>'status', x->>'configured_status',
        x->>'effective_status', x->>'objective', x->>'optimization_goal', meta_num(x, 'daily_budget'), meta_num(x, 'lifetime_budget'),
        meta_num(x, 'budget_remaining'), x->>'learning_stage', coalesce(x->'issues', '[]'::jsonb), coalesce(x->'info', '{}'::jsonb),
        nullif(x->>'created_time', '')::timestamptz, nullif(x->>'updated_time', '')::timestamptz,
        CASE WHEN (x->>'listed')::boolean THEN now() END, now()
      FROM jsonb_array_elements(p->'objects') x
     WHERE x->>'meta_id' ~ '^[0-9]{5,25}$' AND x->>'level' IN ('campaign', 'adset', 'ad')
    ON CONFLICT (meta_id) DO UPDATE SET
      name = coalesce(EXCLUDED.name, o.name),
      campaign_meta_id = coalesce(EXCLUDED.campaign_meta_id, o.campaign_meta_id),
      adset_meta_id = coalesce(EXCLUDED.adset_meta_id, o.adset_meta_id),
      status = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.status ELSE o.status END,
      configured_status = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.configured_status ELSE o.configured_status END,
      effective_status = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.effective_status ELSE o.effective_status END,
      objective = coalesce(EXCLUDED.objective, o.objective),
      optimization_goal = coalesce(EXCLUDED.optimization_goal, o.optimization_goal),
      daily_budget = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.daily_budget ELSE o.daily_budget END,
      lifetime_budget = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.lifetime_budget ELSE o.lifetime_budget END,
      budget_remaining = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.budget_remaining ELSE o.budget_remaining END,
      learning_stage = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.learning_stage ELSE o.learning_stage END,
      issues = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.issues ELSE o.issues END,
      info = CASE WHEN EXCLUDED.listed_at IS NOT NULL THEN EXCLUDED.info ELSE o.info END,
      created_time = coalesce(EXCLUDED.created_time, o.created_time),
      updated_time = coalesce(EXCLUDED.updated_time, o.updated_time),
      listed_at = coalesce(EXCLUDED.listed_at, o.listed_at),
      seen_at = now();
    GET DIAGNOSTICS n_obj = ROW_COUNT;
  END IF;

  IF d IS NOT NULL THEN
    v_level := d->>'level';
    IF v_level NOT IN ('campaign', 'adset', 'ad') OR (d->>'since')::date IS NULL OR (d->>'until')::date < (d->>'since')::date THEN
      RAISE EXCEPTION 'Invalid daily window' USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.alk_meta_insights_daily WHERE level = v_level AND day BETWEEN (d->>'since')::date AND (d->>'until')::date;
    INSERT INTO public.alk_meta_insights_daily
    SELECT (jsonb_populate_record(NULL::public.alk_meta_insights_daily, zero || jsonb_strip_nulls(x) || jsonb_build_object('level', v_level, 'fetched_at', now()))).*
      FROM jsonb_array_elements(coalesce(d->'rows', '[]'::jsonb)) x
     WHERE x->>'meta_id' ~ '^[0-9]{5,25}$' AND (x->>'day')::date BETWEEN (d->>'since')::date AND (d->>'until')::date
    ON CONFLICT (level, meta_id, day) DO NOTHING;
    GET DIAGNOSTICS n_day = ROW_COUNT;
  END IF;

  IF t IS NOT NULL THEN
    v_level := t->>'level';
    IF v_level NOT IN ('campaign', 'adset', 'ad') THEN RAISE EXCEPTION 'Invalid level' USING ERRCODE = '22023'; END IF;
    -- Since-start totals: an object Meta stops reporting keeps its last totals.
    DELETE FROM public.alk_meta_insights_total WHERE level = v_level
       AND meta_id IN (SELECT x->>'meta_id' FROM jsonb_array_elements(coalesce(t->'rows', '[]'::jsonb)) x);
    INSERT INTO public.alk_meta_insights_total
    SELECT (jsonb_populate_record(NULL::public.alk_meta_insights_total, zero || jsonb_strip_nulls(x) || jsonb_build_object('level', v_level, 'fetched_at', now()))).*
      FROM jsonb_array_elements(coalesce(t->'rows', '[]'::jsonb)) x
     WHERE x->>'meta_id' ~ '^[0-9]{5,25}$'
    ON CONFLICT (level, meta_id) DO NOTHING;
    GET DIAGNOSTICS n_tot = ROW_COUNT;
  END IF;

  IF pl IS NOT NULL THEN
    IF (pl->>'since')::date IS NULL OR (pl->>'until')::date < (pl->>'since')::date THEN RAISE EXCEPTION 'Invalid placement window' USING ERRCODE = '22023'; END IF;
    DELETE FROM public.alk_meta_insights_placement WHERE day BETWEEN (pl->>'since')::date AND (pl->>'until')::date;
    INSERT INTO public.alk_meta_insights_placement
    SELECT (jsonb_populate_record(NULL::public.alk_meta_insights_placement, (zero - 'actions' - 'costs' - 'extra') || jsonb_strip_nulls(x) || jsonb_build_object('fetched_at', now()))).*
      FROM jsonb_array_elements(coalesce(pl->'rows', '[]'::jsonb)) x
     WHERE x->>'meta_id' ~ '^[0-9]{5,25}$' AND (x->>'day')::date BETWEEN (pl->>'since')::date AND (pl->>'until')::date
       AND coalesce(x->>'platform', '') <> '' AND coalesce(x->>'position', '') <> ''
    ON CONFLICT (meta_id, day, platform, position) DO NOTHING;
    GET DIAGNOSTICS n_pl = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('run_id', v_run, 'objects', n_obj, 'daily', n_day, 'totals', n_tot, 'placements', n_pl);
END $$;

-- End a run. p_status ok | partial | rate_limited | error. A rate limit waits
-- p_retry_seconds (60 s to 1 day) before the next run of either kind.
CREATE FUNCTION public.alk_meta_insights_finish(p_lease uuid, p_status text, p_since date DEFAULT NULL, p_until date DEFAULT NULL,
  p_counts jsonb DEFAULT '{}'::jsonb, p_warnings jsonb DEFAULT '[]'::jsonb, p_error text DEFAULT NULL, p_retry_seconds integer DEFAULT NULL,
  p_backfilled_from date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE v_run uuid;
BEGIN
  IF p_status NOT IN ('ok', 'partial', 'rate_limited', 'error') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE = '22023'; END IF;
  SELECT run_id INTO v_run FROM alkhoyool_private.meta_insights_state WHERE singleton AND lease = p_lease FOR UPDATE;
  IF v_run IS NULL THEN RETURN jsonb_build_object('outcome', 'lease_lost'); END IF;
  UPDATE public.alk_meta_insights_runs SET status = p_status, finished_at = now(), since = p_since, until = p_until,
      counts = coalesce(p_counts, '{}'::jsonb), warnings = coalesce(p_warnings, '[]'::jsonb), error = left(p_error, 500)
   WHERE id = v_run;
  UPDATE alkhoyool_private.meta_insights_state SET lease = NULL, lease_until = NULL,
      last_success_at = CASE WHEN p_status IN ('ok', 'partial') THEN now() ELSE last_success_at END,
      next_allowed_at = CASE WHEN p_status = 'rate_limited' THEN now() + make_interval(secs => greatest(60, least(86400, coalesce(p_retry_seconds, 300)))) END,
      backfilled_from = CASE WHEN p_backfilled_from IS NOT NULL THEN least(coalesce(backfilled_from, p_backfilled_from), p_backfilled_from) ELSE backfilled_from END,
      updated_at = now()
   WHERE singleton;
  -- The run log keeps 30 days.
  DELETE FROM public.alk_meta_insights_runs WHERE started_at < now() - interval '30 days';
  RETURN jsonb_build_object('outcome', 'finished', 'run_id', v_run);
END $$;

-- ---------------------------------------------------------------- reading (the tab, the dashboards)
-- Ad leads readers (Sales, Marketing, administrators) may see the numbers and
-- ask for «تحديث الآن»; the route then runs the import with the service role.
-- Returns {enabled, user_id} (the app user, for the run log).
CREATE FUNCTION public.alk_meta_insights_can_refresh() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.ad_leads_reader();
BEGIN
  RETURN jsonb_build_object('enabled', (SELECT enabled FROM alkhoyool_private.meta_insights_state WHERE singleton), 'user_id', me);
END $$;

-- The Meta campaigns behind an app campaign: its executions' Meta campaign
-- IDs, and the Meta campaigns of the ads linked to it.
CREATE FUNCTION alkhoyool_private.meta_campaigns_of(p_campaign uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  SELECT coalesce(array_agg(DISTINCT c), '{}') FROM (
    SELECT e.platform_campaign_id AS c FROM public.mos_campaign_executions e
     WHERE e.campaign_id = p_campaign AND e.platform_campaign_id ~ '^[0-9]{5,25}$'
    UNION
    SELECT o.campaign_meta_id FROM public.alk_ad_tags a
      JOIN public.alk_meta_objects o ON o.meta_id = a.meta_ad_id
      LEFT JOIN LATERAL (SELECT r.campaign_id FROM public.mos_resolve_ad(a.meta_ad_id) r) r ON true
     WHERE coalesce(r.campaign_id, a.campaign_id) = p_campaign AND o.campaign_meta_id IS NOT NULL) z
$$;

-- Sums of the daily numbers; rates are computed from them by the caller.
CREATE FUNCTION alkhoyool_private.meta_sum(r public.alk_meta_insights_daily[]) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN count(*) = 0 THEN NULL ELSE jsonb_build_object(
    'days', count(DISTINCT x.day), 'spend', round(sum(x.spend), 2), 'impressions', sum(x.impressions), 'clicks', sum(x.clicks),
    'link_clicks', sum(x.link_clicks), 'outbound_clicks', sum(x.outbound_clicks), 'conversations', sum(x.conversations),
    'first_replies', sum(x.first_replies), 'depth2', sum(x.depth2), 'depth3', sum(x.depth3), 'post_engagement', sum(x.post_engagement),
    'reactions', sum(x.reactions), 'comments', sum(x.comments), 'saves', sum(x.saves), 'shares', sum(x.shares), 'profile_visits', sum(x.profile_visits),
    'video_plays', sum(x.video_plays), 'video_p25', sum(x.video_p25), 'video_p50', sum(x.video_p50), 'video_p75', sum(x.video_p75),
    'video_p95', sum(x.video_p95), 'video_p100', sum(x.video_p100), 'thruplays', sum(x.thruplays),
    'video_watch_seconds', sum(coalesce(x.video_avg_seconds, 0) * x.video_plays),
    -- Every action type, summed.
    'actions', (SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
       SELECT a.key AS k, sum(CASE WHEN jsonb_typeof(a.value) = 'number' THEN a.value::text::numeric ELSE 0 END) AS v
         FROM unnest(r) y, jsonb_each(y.actions) a GROUP BY a.key) s)) END
    FROM unnest(r) x
$$;

-- Everything the campaign's «Ad leads» tab shows from Meta, for [p_from, p_to]
-- (account days). Ads linked to this campaign are always listed.
CREATE FUNCTION public.alk_meta_insights_campaign(p_campaign uuid, p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  s alkhoyool_private.meta_insights_state; ids text[]; f date; t date; v_today date; last_run jsonb;
BEGIN
  PERFORM alkhoyool_private.ad_leads_reader();
  SELECT * INTO s FROM alkhoyool_private.meta_insights_state WHERE singleton;
  v_today := (now() AT TIME ZONE coalesce(s.timezone, 'Asia/Riyadh'))::date;
  f := coalesce(p_from, '2000-01-01'::date); t := coalesce(p_to, v_today);
  ids := alkhoyool_private.meta_campaigns_of(p_campaign);
  SELECT to_jsonb(r) - 'requested_by' INTO last_run FROM public.alk_meta_insights_runs r ORDER BY r.started_at DESC LIMIT 1;
  RETURN jsonb_build_object(
    'enabled', s.enabled, 'timezone', s.timezone, 'currency', s.currency, 'today', v_today, 'from', f, 'to', t,
    'updated_at', s.last_success_at, 'running', s.lease IS NOT NULL AND s.lease_until >= now(), 'next_allowed_at', s.next_allowed_at,
    'last_run', last_run, 'meta_campaign_ids', to_jsonb(ids),
    'objects', coalesce((SELECT jsonb_agg(o.obj ORDER BY o.lvl, o.nm) FROM (
        SELECT CASE x.level WHEN 'campaign' THEN 0 WHEN 'adset' THEN 1 ELSE 2 END AS lvl, x.name AS nm,
          jsonb_build_object('meta_id', x.meta_id, 'level', x.level, 'name', x.name, 'campaign_meta_id', x.campaign_meta_id, 'adset_meta_id', x.adset_meta_id,
            'status', x.status, 'effective_status', x.effective_status, 'objective', x.objective, 'optimization_goal', x.optimization_goal,
            'daily_budget', x.daily_budget, 'lifetime_budget', x.lifetime_budget, 'budget_remaining', x.budget_remaining,
            'learning_stage', x.learning_stage, 'issues', x.issues, 'listed_at', x.listed_at,
            'period', (SELECT alkhoyool_private.meta_sum(array_agg(d)) FROM public.alk_meta_insights_daily d
                        WHERE d.level = x.level AND d.meta_id = x.meta_id AND d.day BETWEEN f AND t),
            'today', (SELECT alkhoyool_private.meta_sum(array_agg(d)) FROM public.alk_meta_insights_daily d
                       WHERE d.level = x.level AND d.meta_id = x.meta_id AND d.day = v_today),
            'total', (SELECT to_jsonb(tt) - 'level' - 'meta_id' - 'campaign_meta_id' - 'adset_meta_id' FROM public.alk_meta_insights_total tt
                       WHERE tt.level = x.level AND tt.meta_id = x.meta_id),
            'link', (SELECT jsonb_build_object('id', a.id, 'label', a.label, 'tag_id', a.tag_id, 'tag_name', a.tag_name)
                       FROM public.alk_ad_tags a WHERE a.meta_ad_id = x.meta_id AND x.level = 'ad' ORDER BY a.active DESC, a.updated_at DESC LIMIT 1)) AS obj
          FROM public.alk_meta_objects x
         WHERE x.campaign_meta_id = ANY (ids) OR x.meta_id = ANY (ids)
            OR (x.level = 'ad' AND x.meta_id IN (SELECT a.meta_ad_id FROM public.alk_ad_tags a WHERE a.campaign_id = p_campaign))) o), '[]'::jsonb),
    'days', coalesce((SELECT jsonb_agg(z.j ORDER BY z.day DESC) FROM (
        SELECT d.day, alkhoyool_private.meta_sum(array_agg(d)) || jsonb_build_object('day', d.day) AS j
          FROM public.alk_meta_insights_daily d WHERE d.level = 'campaign' AND d.meta_id = ANY (ids) AND d.day BETWEEN f AND t GROUP BY d.day) z), '[]'::jsonb),
    'placements', coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY z.spend DESC) FROM (
        SELECT p.platform, p.position, round(sum(p.spend), 2) AS spend, sum(p.impressions) AS impressions, sum(p.clicks) AS clicks,
               sum(p.link_clicks) AS link_clicks, sum(p.conversations) AS conversations
          FROM public.alk_meta_insights_placement p WHERE p.campaign_meta_id = ANY (ids) AND p.day BETWEEN f AND t GROUP BY p.platform, p.position) z), '[]'::jsonb));
END $$;

-- Meta spend behind a Sales dashboards «ads» group: these linked ads, or these
-- app campaigns' Meta campaigns, or (neither given: «everyone who came from an
-- ad») the whole account, over [p_from, p_to] (account days).
CREATE FUNCTION public.alk_meta_spend(p_ad_tag_ids uuid[] DEFAULT NULL, p_campaign_ids uuid[] DEFAULT NULL, p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE s alkhoyool_private.meta_insights_state; tz text; f date; t date; ads text[]; camps text[]; v numeric; v_days integer;
BEGIN
  PERFORM alkhoyool_private.ad_leads_reader();
  SELECT * INTO s FROM alkhoyool_private.meta_insights_state WHERE singleton;
  tz := coalesce(s.timezone, 'Asia/Riyadh');
  f := coalesce((p_from AT TIME ZONE tz)::date, '2000-01-01'::date); t := coalesce((p_to AT TIME ZONE tz)::date, (now() AT TIME ZONE tz)::date);
  SELECT coalesce(array_agg(DISTINCT a.meta_ad_id), '{}') INTO ads FROM public.alk_ad_tags a WHERE a.id = ANY (coalesce(p_ad_tag_ids, '{}'));
  SELECT coalesce(array_agg(DISTINCT c), '{}') INTO camps FROM unnest(coalesce(p_campaign_ids, '{}')) k, unnest(alkhoyool_private.meta_campaigns_of(k)) c;
  SELECT sum(d.spend), count(DISTINCT d.day) INTO v, v_days FROM public.alk_meta_insights_daily d
   WHERE d.day BETWEEN f AND t AND ((d.level = 'ad' AND d.meta_id = ANY (ads)) OR (d.level = 'campaign' AND d.meta_id = ANY (camps))
     OR (d.level = 'campaign' AND p_ad_tag_ids IS NULL AND p_campaign_ids IS NULL));
  RETURN jsonb_build_object('spend', round(coalesce(v, 0), 2), 'days', coalesce(v_days, 0), 'currency', s.currency, 'updated_at', s.last_success_at,
    'scope', CASE WHEN p_ad_tag_ids IS NULL AND p_campaign_ids IS NULL THEN 'account' ELSE 'chosen' END,
    'covered', (p_ad_tag_ids IS NULL AND p_campaign_ids IS NULL) OR cardinality(ads) + cardinality(camps) > 0);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.meta_insights_due(timestamptz), public.alk_meta_insights_claim(text, uuid, timestamptz),
  alkhoyool_private.meta_insights_lease_ok(uuid), alkhoyool_private.meta_num(jsonb, text), public.alk_meta_insights_store(uuid, jsonb),
  public.alk_meta_insights_finish(uuid, text, date, date, jsonb, jsonb, text, integer, date), public.alk_meta_insights_can_refresh(),
  alkhoyool_private.meta_campaigns_of(uuid), alkhoyool_private.meta_sum(public.alk_meta_insights_daily[]),
  public.alk_meta_insights_campaign(uuid, date, date), public.alk_meta_spend(uuid[], uuid[], timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_meta_insights_claim(text, uuid, timestamptz), public.alk_meta_insights_store(uuid, jsonb),
  public.alk_meta_insights_finish(uuid, text, date, date, jsonb, jsonb, text, integer, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_meta_insights_can_refresh(), public.alk_meta_insights_campaign(uuid, date, date),
  public.alk_meta_spend(uuid[], uuid[], timestamptz, timestamptz) TO authenticated, service_role;

COMMIT;
