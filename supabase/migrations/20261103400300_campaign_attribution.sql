-- Campaign identity follows the client into visits and reservations, and each campaign's cost per
-- signed reservation (owner, 2026-11-02; build plan wave 5; Nuzul audit M01; docs/campaign-results.md).
--
-- Source history already exists: client_attributions holds every touch of a client (the first,
-- then each later one) with the app campaign, execution and ad row, and app_ad_leads holds the Meta
-- ad of an ad arrival. What was missing is the link to what came after.
--
-- app_attribution_stamps: one row per visit or reservation record, keyed by the record's id, made
-- once and never changed. It holds two touches, each a full identity (app campaign and its name,
-- execution, ad row, content and its version round, Meta ad, ad set and campaign, project):
--   first touch = the client's first recorded touch, as known when the record was created;
--   last touch  = the most recent touch at or before the record was created, as recorded by then.
-- "As known then" means only touches recorded (created_at) by the record's own creation, with a
-- correction (supersedes_id) counting only if it too was recorded by then. So a stamp taken late
-- is the stamp that would have been taken at once, and renaming an ad, relinking it to another
-- campaign or correcting the source history later never rewrites it.
-- Stamps are taken by app_private.attribution_sweep, which every report call runs first. Sales
-- records are not touched: no trigger is added to them.
--
-- app_attribution_overrides: a person's correction (who, when, why), added on top. Reports use
-- the latest correction and show the original beside it.
--
-- app_campaign_cost_report: per app campaign, Meta spend (from app_meta_insights_daily) over the
-- period, arrivals, visits, signed reservations, sales, and cost per signed reservation. Spend is
-- known only when the import covered the whole period and every Meta campaign of the app campaign
-- is in the bound account; otherwise it is partial or unknown, never zero, and the cost is empty
-- with the reason.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('campaigns.cost_report', 'marketing', false, false, 'See each campaign''s cost per signed reservation', 'عرض تكلفة الحجز الموقّع لكل حملة', 31),
  ('attribution.override', 'marketing', false, false, 'Correct which campaign a visit or reservation is credited to', 'تصحيح الحملة التي تُنسب إليها زيارة أو حجز', 32)
ON CONFLICT (key) DO NOTHING;

-- New: the report for the roles that already see performance; corrections for those who manage campaigns.
WITH follows(held, added) AS (VALUES ('performance.view', 'campaigns.cost_report'), ('campaigns.manage', 'attribution.override'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN follows f ON f.held = rp.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_attribution_stamps (
  record_id uuid PRIMARY KEY,
  record_kind text NOT NULL CHECK (record_kind IN ('visit', 'reservation')),
  client_id uuid,
  -- The record's creation: touches are read as known then.
  as_of timestamptz NOT NULL,
  -- NULL when no touch was known then.
  first_touch jsonb,
  last_touch jsonb,
  stamped_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_attribution_stamps_kind ON public.app_attribution_stamps(record_kind, as_of);
CREATE INDEX app_attribution_stamps_last_campaign ON public.app_attribution_stamps((last_touch->>'campaign_id'));
CREATE INDEX app_attribution_stamps_first_campaign ON public.app_attribution_stamps((first_touch->>'campaign_id'));

CREATE TABLE public.app_attribution_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES public.app_attribution_stamps(record_id),
  model text NOT NULL CHECK (model IN ('first', 'last')),
  -- {campaign_id, campaign_name, meta_campaign_id} or {} for "no campaign".
  touch jsonb NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_attribution_overrides_record ON public.app_attribution_overrides(record_id, model, at DESC);

CREATE FUNCTION app_private.attribution_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'attribution_immutable: A stamp or a correction cannot be changed; add a correction instead' USING ERRCODE = 'WS403'; END $$;
CREATE TRIGGER app_attribution_stamps_immutable BEFORE UPDATE OR DELETE ON public.app_attribution_stamps
  FOR EACH ROW EXECUTE FUNCTION app_private.attribution_immutable();
CREATE TRIGGER app_attribution_overrides_immutable BEFORE UPDATE OR DELETE ON public.app_attribution_overrides
  FOR EACH ROW EXECUTE FUNCTION app_private.attribution_immutable();

ALTER TABLE public.app_attribution_stamps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_attribution_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_attribution_stamps, public.app_attribution_overrides FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- one touch, in full
CREATE FUNCTION app_private.attribution_touch(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.client_attributions; lead record; ad record; obj record; exec_meta text; round_ integer;
BEGIN
  SELECT * INTO a FROM public.client_attributions WHERE id = p_id;
  IF a.id IS NULL THEN RETURN NULL; END IF;
  SELECT l.meta_ad_id, l.project_id INTO lead FROM public.app_ad_leads l WHERE l.attribution_id = a.id ORDER BY l.event_at, l.id LIMIT 1;
  SELECT x.platform_ad_id, x.content_id INTO ad FROM public.mos_execution_ads x WHERE x.id = a.ad_id;
  SELECT o.adset_meta_id, o.campaign_meta_id INTO obj FROM public.app_meta_objects o WHERE o.meta_id = coalesce(lead.meta_ad_id, ad.platform_ad_id);
  SELECT e.platform_campaign_id INTO exec_meta FROM public.mos_campaign_executions e WHERE e.id = a.execution_id AND e.platform_campaign_id ~ '^[0-9]{5,25}$';
  IF ad.content_id IS NOT NULL THEN
    SELECT max(v.round) INTO round_ FROM public.mos_content_versions v WHERE v.content_id = ad.content_id AND v.created_at <= a.occurred_at;
  END IF;
  RETURN jsonb_build_object(
    'attribution_id', a.id, 'touch_type', a.touch_type, 'source', a.source, 'channel', a.channel,
    'occurred_at', a.occurred_at, 'recorded_at', a.created_at,
    'campaign_id', a.campaign_id, 'campaign_name', (SELECT c.name FROM public.mos_campaigns c WHERE c.id = a.campaign_id),
    'execution_id', a.execution_id, 'ad_row_id', a.ad_id, 'content_id', ad.content_id, 'content_round', round_,
    'meta_ad_id', coalesce(lead.meta_ad_id, ad.platform_ad_id), 'meta_adset_id', obj.adset_meta_id,
    'meta_campaign_id', coalesce(obj.campaign_meta_id, exec_meta), 'project_id', lead.project_id);
END $$;

-- The client's first and last touch as known at a moment (definitions at the top).
CREATE FUNCTION app_private.attribution_asof(p_client uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE first_id uuid; last_id uuid;
BEGIN
  IF p_client IS NULL THEN RETURN jsonb_build_object('first', NULL, 'last', NULL); END IF;
  WITH known AS (
    SELECT a.* FROM public.client_attributions a WHERE a.client_record_id = p_client AND a.created_at <= p_at AND a.occurred_at <= p_at),
  effective AS (SELECT k.* FROM known k WHERE NOT EXISTS (SELECT 1 FROM known s WHERE s.supersedes_id = k.id))
  SELECT (SELECT e.id FROM effective e ORDER BY (e.touch_type = 'first') DESC, e.occurred_at, e.created_at, e.id LIMIT 1),
         (SELECT e.id FROM effective e ORDER BY e.occurred_at DESC, e.created_at DESC, e.id DESC LIMIT 1)
    INTO first_id, last_id;
  RETURN jsonb_build_object('first', app_private.attribution_touch(first_id), 'last', app_private.attribution_touch(last_id));
END $$;

-- Stamp one visit or reservation record, once.
CREATE FUNCTION app_private.attribution_stamp(p_record uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.records; kind text; client uuid; touches jsonb; made uuid;
BEGIN
  SELECT x.* INTO r FROM public.records x WHERE x.id = p_record;
  SELECT CASE m.name WHEN 'visits' THEN 'visit' WHEN 'reservations' THEN 'reservation' END INTO kind FROM public.models m WHERE m.id = r.model_id;
  IF r.id IS NULL OR kind IS NULL THEN RETURN false; END IF;
  client := app_private.lz_uuid(app_private.sales_id(r.data->'client_id'));
  touches := app_private.attribution_asof(client, r.created_at);
  INSERT INTO public.app_attribution_stamps(record_id, record_kind, client_id, as_of, first_touch, last_touch)
  VALUES (r.id, kind, client, r.created_at, touches->'first', touches->'last')
  ON CONFLICT (record_id) DO NOTHING RETURNING record_id INTO made;
  RETURN made IS NOT NULL;
END $$;

-- Stamp the visits and reservations not stamped yet, oldest first; returns how many.
CREATE FUNCTION app_private.attribution_sweep(p_limit integer DEFAULT 5000) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT x.id FROM public.records x JOIN public.models m ON m.id = x.model_id AND m.name IN ('visits', 'reservations')
            WHERE NOT EXISTS (SELECT 1 FROM public.app_attribution_stamps s WHERE s.record_id = x.id)
            ORDER BY x.created_at, x.id LIMIT greatest(coalesce(p_limit, 5000), 1) LOOP
    IF app_private.attribution_stamp(r.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- The touch a report uses: the latest correction for that model, else the stamp's own.
CREATE FUNCTION app_private.attribution_effective(p_record uuid, p_model text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(
    (SELECT o.touch || jsonb_build_object('override_id', o.id) FROM public.app_attribution_overrides o
      WHERE o.record_id = p_record AND o.model = p_model ORDER BY o.at DESC, o.id DESC LIMIT 1),
    (SELECT CASE WHEN p_model = 'first' THEN s.first_touch ELSE s.last_touch END FROM public.app_attribution_stamps s WHERE s.record_id = p_record)) $$;

-- ---------------------------------------------------------------- reservations
-- Signed: the customer signed on the link, or the agent attached the paper-signed form; a
-- confirmed or sold reservation was signed (confirmation requires it).
CREATE FUNCTION app_private.reservation_signed(p_tx public.records) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_reservation_signatures s WHERE s.transaction_id = p_tx.id AND s.party = 'client')
      OR nullif(p_tx.data->>'client_signed_at', '') IS NOT NULL OR nullif(p_tx.data->>'signed_document_file_id', '') IS NOT NULL
      OR coalesce(p_tx.data->>'reservation_status', '') IN ('confirmed', 'sold') $$;

-- When it was signed, or NULL when that time was not kept (never guessed).
CREATE FUNCTION app_private.reservation_signed_at(p_tx public.records) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT s.signed_at FROM public.app_reservation_signatures s WHERE s.transaction_id = p_tx.id AND s.party = 'client'),
    public.try_timestamptz(p_tx.data->>'client_signed_at'), public.try_timestamptz(p_tx.data->>'signed_document_at')) $$;

-- ---------------------------------------------------------------- the report
CREATE FUNCTION app_private.cost_report_reader() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('marketing', 'campaigns.cost_report')) THEN
    RAISE EXCEPTION 'permission_required: campaigns.cost_report' USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

-- p_model 'last' (default) or 'first'. With p_campaign (an app campaign) or p_meta_campaign (a Meta
-- campaign no app campaign holds), the rows behind that line's numbers come back as well, read by
-- the same rules over the same period.
CREATE FUNCTION public.app_campaign_cost_report(p_from date, p_to date, p_model text DEFAULT 'last', p_campaign uuid DEFAULT NULL, p_meta_campaign text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st app_private.meta_insights_state; tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  covered_from date; covered_to date; coverage text; rows_ jsonb; unlinked jsonb; unattributed jsonb; detail jsonb; stamped integer;
BEGIN
  PERFORM app_private.cost_report_reader();
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'report_period: Choose a period of up to a year' USING ERRCODE = 'WS422';
  END IF;
  IF coalesce(p_model, '') NOT IN ('first', 'last') THEN RAISE EXCEPTION 'report_model: Choose first or last touch' USING ERRCODE = 'WS422'; END IF;
  stamped := app_private.attribution_sweep(5000);

  SELECT * INTO st FROM app_private.meta_insights_state WHERE singleton;
  covered_from := st.backfilled_from;
  covered_to := (st.last_success_at AT TIME ZONE coalesce(nullif(st.timezone, ''), tz))::date;
  coverage := CASE WHEN st.last_success_at IS NULL OR covered_from IS NULL THEN 'never_imported'
    WHEN p_from >= covered_from AND p_to <= covered_to THEN 'covered' ELSE 'outside_import' END;

  WITH reservations AS (
    SELECT r.id, r.data, r.created_at, app_private.reservation_signed(r) AS signed, app_private.reservation_signed_at(r) AS signed_at,
           app_private.attribution_effective(r.id, p_model) AS touch
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'),
  signed AS (
    SELECT x.*, (x.signed_at AT TIME ZONE tz)::date AS signed_day FROM reservations x WHERE x.signed),
  visits AS (
    SELECT r.id, (r.created_at AT TIME ZONE tz)::date AS day, app_private.attribution_effective(r.id, p_model) AS touch
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'),
  campaigns AS (
    SELECT c.id, c.name, c.status, c.archived_at, app_private.meta_campaigns_of(c.id) AS meta_ids FROM public.mos_campaigns c),
  numbers AS (
    SELECT c.id, c.name, c.status, c.archived_at, c.meta_ids,
      (SELECT sum(d.spend) FROM public.app_meta_insights_daily d WHERE d.level = 'campaign' AND d.meta_id = ANY(c.meta_ids) AND d.day BETWEEN p_from AND p_to) AS spend,
      (SELECT count(*) FROM unnest(c.meta_ids) k WHERE NOT EXISTS (SELECT 1 FROM public.app_meta_objects o WHERE o.meta_id = k)
         AND NOT EXISTS (SELECT 1 FROM public.app_meta_insights_daily d WHERE d.meta_id = k)) AS unknown_meta,
      (SELECT count(*) FROM public.app_ad_leads l WHERE l.campaign_id = c.id AND l.outcome NOT IN ('test_number', 'error')
         AND (l.event_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS arrivals,
      (SELECT count(*) FROM visits v WHERE v.touch->>'campaign_id' = c.id::text AND v.day BETWEEN p_from AND p_to) AS visits,
      (SELECT count(*) FROM signed s WHERE s.touch->>'campaign_id' = c.id::text AND s.signed_day BETWEEN p_from AND p_to) AS signed,
      (SELECT count(*) FROM signed s WHERE s.touch->>'campaign_id' = c.id::text AND s.signed_day BETWEEN p_from AND p_to
         AND s.data->>'reservation_status' IN ('cancelled', 'expired')) AS cancelled_after_signing,
      (SELECT count(*) FROM signed s WHERE s.touch->>'campaign_id' = c.id::text AND s.signed_at IS NULL
         AND (s.created_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS signed_time_unknown,
      (SELECT count(*) FROM reservations x WHERE x.touch->>'campaign_id' = c.id::text AND x.data->>'reservation_status' = 'sold'
         AND (public.try_timestamptz(x.data->>'sold_at') AT TIME ZONE tz)::date BETWEEN p_from AND p_to) AS sold
      FROM campaigns c),
  judged AS (
    SELECT n.*,
      CASE WHEN cardinality(n.meta_ids) = 0 THEN 'unknown' WHEN coverage = 'never_imported' THEN 'unknown' WHEN n.unknown_meta > 0 THEN 'unknown'
           WHEN coverage = 'outside_import' THEN 'partial' ELSE 'known' END AS spend_status,
      CASE WHEN cardinality(n.meta_ids) = 0 THEN 'no_meta_campaign' WHEN coverage = 'never_imported' THEN 'never_imported'
           WHEN n.unknown_meta > 0 THEN 'meta_campaign_not_in_account' WHEN coverage = 'outside_import' THEN 'outside_import' END AS spend_reason
      FROM numbers n)
  SELECT coalesce(jsonb_agg(jsonb_build_object('campaign_id', j.id, 'name', j.name, 'status', j.status, 'meta_campaign_ids', to_jsonb(j.meta_ids),
      'spend', CASE WHEN j.spend_status = 'known' THEN coalesce(j.spend, 0) WHEN j.spend_status = 'partial' THEN j.spend END,
      'spend_status', j.spend_status, 'spend_reason', j.spend_reason,
      'arrivals', j.arrivals, 'visits', j.visits, 'signed', j.signed, 'cancelled_after_signing', j.cancelled_after_signing,
      'signed_time_unknown', j.signed_time_unknown, 'sold', j.sold,
      'cost_per_signed', CASE WHEN j.spend_status = 'known' AND j.signed > 0 THEN round(coalesce(j.spend, 0) / j.signed, 2) END,
      'cost_reason', CASE WHEN j.spend_status = 'unknown' THEN 'spend_unknown' WHEN j.spend_status = 'partial' THEN 'spend_partial'
                          WHEN j.signed = 0 THEN 'no_signed_reservations' END)
      ORDER BY j.signed DESC, coalesce(j.spend, 0) DESC, j.name, j.id), '[]')
    INTO rows_ FROM judged j
   WHERE j.archived_at IS NULL OR j.signed > 0 OR j.visits > 0 OR j.arrivals > 0 OR coalesce(j.spend, 0) > 0;

  -- Meta campaigns with spend in the period that no app campaign holds: their own line.
  WITH held AS (SELECT DISTINCT k FROM public.mos_campaigns c, unnest(app_private.meta_campaigns_of(c.id)) k),
  spent AS (
    SELECT d.meta_id, sum(d.spend) AS spend FROM public.app_meta_insights_daily d
     WHERE d.level = 'campaign' AND d.day BETWEEN p_from AND p_to AND d.meta_id NOT IN (SELECT k FROM held)
     GROUP BY d.meta_id),
  credited AS (
    SELECT r.id, app_private.attribution_effective(r.id, p_model) AS touch, app_private.reservation_signed_at(r) AS signed_at
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations' WHERE app_private.reservation_signed(r))
  SELECT coalesce(jsonb_agg(jsonb_build_object('meta_campaign_id', s.meta_id, 'name', (SELECT o.name FROM public.app_meta_objects o WHERE o.meta_id = s.meta_id),
      'spend', CASE WHEN coverage = 'covered' THEN s.spend END, 'spend_known_part', s.spend,
      'spend_status', CASE WHEN coverage = 'covered' THEN 'known' ELSE 'partial' END,
      'signed', (SELECT count(*) FROM credited x WHERE x.touch->>'meta_campaign_id' = s.meta_id AND x.touch->>'campaign_id' IS NULL
         AND (x.signed_at AT TIME ZONE tz)::date BETWEEN p_from AND p_to)) ORDER BY s.spend DESC, s.meta_id), '[]')
    INTO unlinked FROM spent s;

  -- Signed reservations in the period that no campaign touched, so the totals add up.
  SELECT jsonb_build_object('signed', count(*) FILTER (WHERE x.touch IS NULL OR (x.touch->>'campaign_id' IS NULL AND x.touch->>'meta_campaign_id' IS NULL)),
      'signed_total', count(*))
    INTO unattributed FROM (
      SELECT app_private.attribution_effective(r.id, p_model) AS touch FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
       WHERE app_private.reservation_signed(r) AND (app_private.reservation_signed_at(r) AT TIME ZONE tz)::date BETWEEN p_from AND p_to) x;

  IF p_campaign IS NOT NULL OR p_meta_campaign IS NOT NULL THEN
    -- The rows behind one line. Reservations only by number, project and unit: no client details.
    SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', r.id, 'number', r.data->>'reservation_number',
        'project', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = app_private.lz_uuid(coalesce(r.data->>'project_master_id', r.data->>'project_id'))),
        'unit', (SELECT u.data->>'unit_number' FROM public.records u WHERE u.id = app_private.inventory_id(r.data->'unit_id')),
        'status', r.data->>'reservation_status', 'signed_at', app_private.reservation_signed_at(r), 'sold_at', r.data->>'sold_at',
        'touch', app_private.attribution_effective(r.id, p_model),
        'stamped', (SELECT CASE WHEN p_model = 'first' THEN s.first_touch ELSE s.last_touch END FROM public.app_attribution_stamps s WHERE s.record_id = r.id),
        'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'touch', o.touch, 'reason', o.reason, 'at', o.at,
            'by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = o.actor_id)) ORDER BY o.at DESC, o.id DESC)
          FROM public.app_attribution_overrides o WHERE o.record_id = r.id AND o.model = p_model), '[]'))
        ORDER BY app_private.reservation_signed_at(r), r.id), '[]')
      INTO detail
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
     WHERE app_private.reservation_signed(r)
       AND (app_private.reservation_signed_at(r) AT TIME ZONE tz)::date BETWEEN p_from AND p_to
       AND CASE WHEN p_campaign IS NOT NULL THEN app_private.attribution_effective(r.id, p_model)->>'campaign_id' = p_campaign::text
                ELSE app_private.attribution_effective(r.id, p_model)->>'meta_campaign_id' = p_meta_campaign
                 AND app_private.attribution_effective(r.id, p_model)->>'campaign_id' IS NULL END;
  END IF;

  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'model', p_model, 'currency', st.currency, 'stamped_now', stamped,
    'coverage', jsonb_build_object('state', coverage, 'covered_from', covered_from, 'covered_to', covered_to, 'last_success_at', st.last_success_at,
      'enabled', st.enabled),
    'campaigns', rows_, 'unlinked_meta', unlinked, 'unattributed', unattributed, 'reservations', detail,
    'can_correct', app_private.is_foundation_administrator() OR app_private.has('marketing', 'attribution.override'));
END $$;

-- A person corrects which campaign one visit or reservation is credited to. The stamp stays.
CREATE FUNCTION public.app_attribution_correct(p_record uuid, p_model text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); me uuid := app_private.app_user_id(); camp uuid; meta text; reason text; touch jsonb; o public.app_attribution_overrides;
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('marketing', 'attribution.override')) THEN
    RAISE EXCEPTION 'permission_required: attribution.override' USING ERRCODE = 'WS403';
  END IF;
  IF coalesce(p_model, '') NOT IN ('first', 'last') THEN RAISE EXCEPTION 'report_model: Choose first or last touch' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.attribution_stamp(p_record);
  IF NOT EXISTS (SELECT 1 FROM public.app_attribution_stamps WHERE record_id = p_record) THEN
    RAISE EXCEPTION 'record_not_found: Choose a visit or a reservation' USING ERRCODE = 'WS404';
  END IF;
  reason := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
  IF reason IS NULL OR char_length(reason) < 3 THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  camp := app_private.lz_uuid(p->>'campaign_id');
  meta := nullif(p->>'meta_campaign_id', '');
  IF camp IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mos_campaigns c WHERE c.id = camp) THEN
    RAISE EXCEPTION 'campaign_not_found: Choose a campaign' USING ERRCODE = 'WS404';
  END IF;
  IF meta IS NOT NULL AND meta !~ '^[0-9]{5,25}$' THEN RAISE EXCEPTION 'meta_campaign: Write a Meta campaign number' USING ERRCODE = 'WS422'; END IF;
  touch := CASE WHEN camp IS NULL AND meta IS NULL THEN '{}'::jsonb
    ELSE jsonb_strip_nulls(jsonb_build_object('campaign_id', camp, 'campaign_name', (SELECT c.name FROM public.mos_campaigns c WHERE c.id = camp),
      'meta_campaign_id', coalesce(meta, (SELECT (app_private.meta_campaigns_of(camp))[1] WHERE camp IS NOT NULL)), 'corrected', true)) END;
  INSERT INTO public.app_attribution_overrides(record_id, model, touch, reason, actor_id) VALUES (p_record, p_model, touch, reason, me) RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'id', o.id);
END $$;

REVOKE ALL ON FUNCTION app_private.attribution_touch(uuid), app_private.attribution_asof(uuid, timestamptz), app_private.attribution_stamp(uuid),
  app_private.attribution_sweep(integer), app_private.attribution_effective(uuid, text), app_private.reservation_signed(public.records),
  app_private.reservation_signed_at(public.records), app_private.cost_report_reader(), app_private.attribution_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_campaign_cost_report(date, date, text, uuid, text), public.app_attribution_correct(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_campaign_cost_report(date, date, text, uuid, text), public.app_attribution_correct(uuid, text, jsonb) TO authenticated;

COMMIT;
