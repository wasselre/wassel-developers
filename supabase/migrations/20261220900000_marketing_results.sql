-- Marketing «النتائج» (Results): from spend to sales value and return, first and last source, the client's journey,
-- reports for management and per client, the Marketing tab of a project's page in Projects & Inventory, and a
-- required source on Sales' new clients (owner, 15 Dec 2026; research/marketing-product/APPROVED-STRUCTURE.md;
-- docs/marketing/results.md).
--
-- It builds on what exists: client_attributions (every touch of a client), app_attribution_stamps (each visit and
-- reservation keeps the client's first and last touch as known when it was made, never rewritten) and Meta's
-- imported spend (app_meta_insights_daily). A sale counts for the campaign that brought the client, months later
-- too: the cohort view follows the clients who arrived in a period through to today.
--
-- Unknown is never zero. Spend is known, partial ("at least") or unknown; a sale without a price leaves the sales
-- value partial; a cost per sale or a return is worked out only from known numbers.
--
-- Every reader filters by marketing client (docs/marketing/clients.md): a row's client is its credited campaign's,
-- else its project's (app_private.mkt_project_client), else the company itself. Only mkt_visible_clients(), and the
-- chosen one. app_campaign_cost_report gains the same filter.
--
-- Keys (coordinator decisions, owner may reverse), seeded so that the people who saw these numbers before still do:
--   performance.funnel_view, performance.journey_view ← campaigns.cost_report (they saw cost per reservation)
--   performance.sources_view, performance.reports_view ← performance.view
--   performance.reports_manage                         ← campaigns.manage
--   projects.marketing_view (Projects & Inventory)     ← projects.edit (not the outside viewer)
--   clients.source_rule (Sales)                        ← board.settings.manage
-- The journey shows a client's name only to someone who may see that client in Sales; others see a masked label.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('performance.funnel_view', 'marketing', false, false, 'See results from spend to sales value and return on ad spend', 'عرض النتائج من الإنفاق حتى قيمة المبيعات والعائد على الإنفاق', 33, 'marketing'),
  ('performance.sources_view', 'marketing', false, false, 'See clients'' first and last source', 'عرض المصدر الأول والمصدر الأخير للعملاء', 34, 'marketing'),
  ('performance.journey_view', 'marketing', false, false, 'See each client''s journey from first contact to purchase', 'عرض رحلة العميل من أول تواصل حتى الشراء', 35, 'marketing'),
  ('performance.reports_view', 'marketing', false, false, 'See results reports', 'عرض تقارير النتائج', 36, 'marketing'),
  ('performance.reports_manage', 'marketing', false, false, 'Prepare and issue results reports', 'إعداد تقارير النتائج وإصدارها', 37, 'marketing'),
  ('projects.marketing_view', 'inventory', false, false, 'See the Marketing tab on a project''s page', 'عرض تبويب التسويق في صفحة المشروع', 40, 'inventory'),
  ('clients.source_rule', 'sales', false, false, 'Choose whether a new client''s source must be recorded', 'تحديد ما إذا كان تسجيل مصدر العميل الجديد إلزاميًا', 60, 'sales')
ON CONFLICT (key) DO NOTHING;

WITH follows(kind, held, added) AS (VALUES
  ('marketing', 'campaigns.cost_report', 'performance.funnel_view'),
  ('marketing', 'campaigns.cost_report', 'performance.journey_view'),
  ('marketing', 'performance.view', 'performance.sources_view'),
  ('marketing', 'performance.view', 'performance.reports_view'),
  ('marketing', 'campaigns.manage', 'performance.reports_manage'),
  ('inventory', 'projects.edit', 'projects.marketing_view'),
  ('sales', 'board.settings.manage', 'clients.source_rule'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id
  JOIN follows f ON f.held = rp.permission_key AND f.kind = w.kind
 WHERE rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- small helpers
-- The project of a Sales record (client, visit, reservation), or NULL.
CREATE FUNCTION app_private.mkt_record_project(p_data jsonb) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.lz_uuid(app_private.sales_id(p_data->'project_master_id')),
                  app_private.lz_uuid(app_private.sales_id(p_data->'project_id')),
                  app_private.lz_uuid(app_private.sales_id(p_data->'main_project_id'))) $$;

-- Where a client came from, as one key: the touch's channel (a corrected touch naming a campaign is a paid ad),
-- else what the client answered to «كيف عرفت عنا؟», else not recorded. Nothing is guessed.
CREATE FUNCTION app_private.mkt_source_key(p_touch jsonb, p_answer text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_touch) = 'object' AND nullif(p_touch->>'channel', '') IS NOT NULL THEN 'channel:' || (p_touch->>'channel')
    WHEN jsonb_typeof(p_touch) = 'object' AND (nullif(p_touch->>'campaign_id', '') IS NOT NULL OR nullif(p_touch->>'meta_campaign_id', '') IS NOT NULL) THEN 'channel:paid_ad'
    WHEN nullif(btrim(p_answer), '') IS NOT NULL THEN 'answer:' || btrim(p_answer)
    ELSE 'not_recorded' END $$;

-- The marketing client a result belongs to: the credited campaign's, else the project's, else the company itself.
CREATE FUNCTION app_private.mkt_result_client(p_touch jsonb, p_project uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((SELECT c.mkt_client_id FROM public.mos_campaigns c WHERE c.id = app_private.lz_uuid(p_touch->>'campaign_id')),
                  app_private.mkt_project_client(p_project)) $$;

-- A client may be counted in the chosen scope: visible to the caller, the chosen client when one is chosen.
CREATE FUNCTION app_private.mkt_results_scope(p_client uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_client IS NULL THEN RETURN app_private.mkt_visible_clients(); END IF;
  PERFORM app_private.mkt_require_client(p_client);
  RETURN ARRAY[p_client];
END $$;

-- ---------------------------------------------------------------- spend that is not Meta's import
-- Spend outside Meta's import: other ad platforms, and offline costs a person recorded. When the campaigns area's
-- app_private.mkt_campaign_spend exists (migration 20261220100000_marketing_campaigns), its per-platform spend for the
-- period is used, a platform counted known only when that function says so; campaigns it does not cover, and every
-- campaign before it exists, fall back to spend recorded on the campaign's non-Meta executions whose dates fall inside
-- the period. The function is looked up when it runs, so either migration may land first and neither overwrites the
-- other. A platform's period spend is placed on the period's first day: a month split shows it in that month.
CREATE FUNCTION app_private.mkt_results_other_spend(p_from date, p_to date)
RETURNS TABLE(campaign_id uuid, platform text, day date, amount numeric, inside boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  shared boolean := to_regprocedure('app_private.mkt_campaign_spend(uuid,date,date,text)') IS NOT NULL;
  covered uuid[] := '{}';
BEGIN
  IF shared THEN
    IF to_regclass('public.app_ad_platform_objects') IS NOT NULL THEN
      EXECUTE $q$SELECT coalesce(array_agg(DISTINCT o.campaign_ref::uuid), '{}') FROM public.app_ad_platform_objects o
                 WHERE o.campaign_ref ~ '^[0-9a-f-]{36}$'$q$ INTO covered;
    END IF;
    RETURN QUERY EXECUTE $q$
      SELECT c.id, k.key, $1, nullif(k.value->>'spend', '')::numeric, (k.value->>'status') = 'known'
        FROM public.mos_campaigns c
        CROSS JOIN LATERAL jsonb_each(coalesce(app_private.mkt_campaign_spend(c.id, $1, $2, 'covered')->'platforms', '{}'::jsonb)) k
       WHERE k.key <> 'meta' AND nullif(k.value->>'spend', '') IS NOT NULL$q$ USING p_from, p_to;
  END IF;
  RETURN QUERY
  SELECT e.campaign_id, coalesce(nullif(lower(e.platform), ''), 'other'), e.starts_on, e.spend,
         e.starts_on >= p_from AND coalesce(e.ends_on, e.starts_on) <= p_to
    FROM public.mos_campaign_executions e
   WHERE e.archived_at IS NULL AND e.spend IS NOT NULL AND e.campaign_id IS NOT NULL AND e.starts_on IS NOT NULL
     AND e.starts_on <= p_to AND coalesce(e.ends_on, e.starts_on) >= p_from
     AND coalesce(e.platform_campaign_id, '') !~ '^[0-9]{5,25}$'
     AND lower(coalesce(e.platform, '')) NOT IN ('meta', 'facebook', 'instagram', 'messenger', 'whatsapp_ads')
     AND NOT (shared AND e.campaign_id = ANY (covered));
END $$;

-- ---------------------------------------------------------------- the events behind every number
-- In the cohort view a later step is credited as the Paid ads report credits it: a person's correction of that visit
-- or reservation first, then the touch stamped on it when it happened (app_private.attribution_effective, frozen at
-- the step's time); a record with neither falls back to how the client arrived (first) or to the last touch known
-- when the step happened (last). A sale months later counts for the ad that brought the client back.
CREATE FUNCTION app_private.mkt_cohort_touch(p_record uuid, p_client uuid, p_arrival jsonb, p_model text, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(nullif(app_private.attribution_effective(p_record, p_model), 'null'::jsonb),
    CASE WHEN p_model = 'last' AND p_at IS NOT NULL
      THEN coalesce(nullif(app_private.attribution_asof(p_client, p_at)->'last', 'null'::jsonb), p_arrival) ELSE p_arrival END) $$;

-- One row per step: interest (a new client), visit, booking (a signed reservation), sale.
--   basis 'period': what happened in the period, each step credited by its own stamp (as known when it was made).
--   basis 'cohort': the clients who arrived in the period and every later step of theirs through today, credited to
--                   how the client arrived, so a sale counts for its original campaign months later.
-- A client's touch at arrival is the one known within an hour of the client being added (the ad, website or
-- intake writes its touch just after the client).
CREATE FUNCTION app_private.mkt_results_events(p_from date, p_to date, p_model text, p_basis text)
RETURNS TABLE(e_kind text, e_record uuid, e_client uuid, e_day date, e_touch jsonb, e_project uuid, e_value numeric,
              e_cancelled boolean, e_answer text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH tz AS (SELECT app_private.ws_tz(app_private.workspace_of_kind('sales')) AS z),
  clients AS (
    SELECT r.id, r.data, r.created_at, (r.created_at AT TIME ZONE (SELECT z FROM tz))::date AS day
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'),
  arrived AS (
    SELECT c.*, app_private.attribution_asof(c.id, c.created_at + interval '1 hour')->p_model AS touch
      FROM clients c WHERE c.day BETWEEN p_from AND p_to),
  visits AS (
    SELECT r.id, r.data, r.created_at, (r.created_at AT TIME ZONE (SELECT z FROM tz))::date AS day,
           app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) AS client
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'),
  res AS (
    SELECT r.id, r.data, r.created_at, app_private.reservation_signed(r) AS signed,
           (app_private.reservation_signed_at(r) AT TIME ZONE (SELECT z FROM tz))::date AS signed_day,
           (r.created_at AT TIME ZONE (SELECT z FROM tz))::date AS made_day,
           (public.try_timestamptz(r.data->>'sold_at') AT TIME ZONE (SELECT z FROM tz))::date AS sold_day,
           r.data->>'reservation_status' AS status,
           app_private.reservation_signed_at(r) AS signed_at, public.try_timestamptz(r.data->>'sold_at') AS sold_at,
           app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) AS client
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'),
  answers AS (SELECT c.id, c.data->>'heard_about_us' AS answer FROM clients c)
  SELECT 'interest', a.id, a.id, a.day, a.touch, app_private.mkt_record_project(a.data), NULL::numeric, false, a.data->>'heard_about_us'
    FROM arrived a
  UNION ALL
  SELECT 'visit', v.id, v.client, v.day, app_private.attribution_effective(v.id, p_model), app_private.mkt_record_project(v.data), NULL, false,
         (SELECT x.answer FROM answers x WHERE x.id = v.client)
    FROM visits v WHERE p_basis = 'period' AND v.day BETWEEN p_from AND p_to
  UNION ALL
  SELECT 'booking', x.id, x.client, x.signed_day, app_private.attribution_effective(x.id, p_model), app_private.mkt_record_project(x.data), NULL,
         coalesce(x.status, '') IN ('cancelled', 'expired'), (SELECT y.answer FROM answers y WHERE y.id = x.client)
    FROM res x WHERE p_basis = 'period' AND x.signed AND x.signed_day BETWEEN p_from AND p_to
  UNION ALL
  SELECT 'sale', x.id, x.client, x.sold_day, app_private.attribution_effective(x.id, p_model), app_private.mkt_record_project(x.data),
         app_private.commerce_num(x.data->>'agreed_price'), false, (SELECT y.answer FROM answers y WHERE y.id = x.client)
    FROM res x WHERE p_basis = 'period' AND x.status = 'sold' AND x.sold_day BETWEEN p_from AND p_to
  UNION ALL
  SELECT 'visit', v.id, v.client, v.day, app_private.mkt_cohort_touch(v.id, a.id, a.touch, p_model, v.created_at), coalesce(app_private.mkt_record_project(v.data), app_private.mkt_record_project(a.data)), NULL, false,
         a.data->>'heard_about_us'
    FROM visits v JOIN arrived a ON a.id = v.client WHERE p_basis = 'cohort' AND v.created_at >= a.created_at
  UNION ALL
  SELECT 'booking', x.id, x.client, coalesce(x.signed_day, x.made_day),
         app_private.mkt_cohort_touch(x.id, a.id, a.touch, p_model, coalesce(x.signed_at, x.created_at)),
         coalesce(app_private.mkt_record_project(x.data), app_private.mkt_record_project(a.data)), NULL,
         coalesce(x.status, '') IN ('cancelled', 'expired'), a.data->>'heard_about_us'
    FROM res x JOIN arrived a ON a.id = x.client WHERE p_basis = 'cohort' AND x.signed
  UNION ALL
  SELECT 'sale', x.id, x.client, coalesce(x.sold_day, x.made_day),
         app_private.mkt_cohort_touch(x.id, a.id, a.touch, p_model, coalesce(x.sold_at, x.created_at)),
         coalesce(app_private.mkt_record_project(x.data), app_private.mkt_record_project(a.data)),
         app_private.commerce_num(x.data->>'agreed_price'), false, a.data->>'heard_about_us'
    FROM res x JOIN arrived a ON a.id = x.client WHERE p_basis = 'cohort' AND x.status = 'sold' $$;

-- ---------------------------------------------------------------- the numbers
-- p: from, to (dates), model ('last' | 'first'), basis ('period' | 'cohort'), group ('campaign' | 'source' |
-- 'project' | 'month'), client (a marketing client, or none for every client the caller sees), project,
-- compare (default true: the same length just before, for "what changed and why").
-- No permission check: the public readers below check theirs, a report checks its own.
CREATE FUNCTION app_private.mkt_results_compute(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  d_from date; d_to date; model text; basis text; grp text; cli uuid; proj uuid; v_scope uuid[]; compare boolean;
  st app_private.meta_insights_state; tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  covered_from date; covered_to date; coverage text; out_rows jsonb; totals jsonb; prev jsonb := NULL; spend_total jsonb;
BEGIN
  d_from := (p->>'from')::date; d_to := (p->>'to')::date;
  model := coalesce(nullif(p->>'model', ''), 'last'); basis := coalesce(nullif(p->>'basis', ''), 'period');
  grp := coalesce(nullif(p->>'group', ''), 'campaign');
  cli := app_private.lz_uuid(p->>'client'); proj := app_private.lz_uuid(p->>'project');
  compare := coalesce((p->>'compare')::boolean, true);
  IF d_from IS NULL OR d_to IS NULL OR d_to < d_from OR d_to - d_from > 366 THEN
    RAISE EXCEPTION 'report_period: Choose a period of up to a year' USING ERRCODE = 'WS422';
  END IF;
  IF model NOT IN ('first', 'last') THEN RAISE EXCEPTION 'report_model: Choose first or last touch' USING ERRCODE = 'WS422'; END IF;
  IF basis NOT IN ('period', 'cohort') THEN RAISE EXCEPTION 'report_basis: Choose period or cohort' USING ERRCODE = 'WS422'; END IF;
  IF grp NOT IN ('campaign', 'source', 'project', 'month') THEN RAISE EXCEPTION 'report_group: Choose how to group' USING ERRCODE = 'WS422'; END IF;
  v_scope := app_private.mkt_results_scope(cli);

  SELECT * INTO st FROM app_private.meta_insights_state WHERE singleton;
  covered_from := st.backfilled_from;
  covered_to := (st.last_success_at AT TIME ZONE coalesce(nullif(st.timezone, ''), tz))::date;
  coverage := CASE WHEN st.last_success_at IS NULL OR covered_from IS NULL THEN 'never_imported'
    WHEN d_from >= covered_from AND d_to <= covered_to THEN 'covered' ELSE 'outside_import' END;

  CREATE TEMP TABLE IF NOT EXISTS mkt_results_ev (k text, rec uuid, client uuid, day date, touch jsonb, project uuid, value numeric,
    cancelled boolean, answer text, gkey text) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS mkt_results_spend (campaign_id uuid, project uuid, month text, amount numeric, status text) ON COMMIT DROP;
  TRUNCATE mkt_results_ev; TRUNCATE mkt_results_spend;

  INSERT INTO mkt_results_ev
  SELECT e.e_kind, e.e_record, e.e_client, e.e_day, e.e_touch, e.e_project, e.e_value, e.e_cancelled, e.e_answer,
    CASE grp
      WHEN 'campaign' THEN coalesce(nullif(e.e_touch->>'campaign_id', ''), 'meta:' || nullif(e.e_touch->>'meta_campaign_id', ''), 'none')
      WHEN 'source' THEN app_private.mkt_source_key(e.e_touch, e.e_answer)
      WHEN 'project' THEN coalesce(e.e_project::text, 'none')
      ELSE to_char(e.e_day, 'YYYY-MM') END
    FROM app_private.mkt_results_events(d_from, d_to, model, basis) e
   WHERE app_private.mkt_result_client(e.e_touch, e.e_project) = ANY (v_scope)
     AND (proj IS NULL OR e.e_project = proj);

  -- Spend per campaign of the scope. A campaign counts when it spent, brought a result, or ran in the period.
  WITH camp AS (
    SELECT c.id, c.project_id, app_private.meta_campaigns_of(c.id) AS meta_ids
      FROM public.mos_campaigns c
     WHERE c.mkt_client_id = ANY (v_scope)
       AND (proj IS NULL OR c.project_id = proj OR coalesce(to_jsonb(c.project_ids), '[]'::jsonb) ? proj::text)),
  meta_days AS (
    SELECT c.id, d.day, sum(d.spend) AS amount FROM camp c JOIN public.app_meta_insights_daily d
        ON d.level = 'campaign' AND d.meta_id = ANY (c.meta_ids) AND d.day BETWEEN d_from AND d_to
     GROUP BY c.id, d.day),
  other AS (SELECT o.* FROM app_private.mkt_results_other_spend(d_from, d_to) o WHERE o.campaign_id IN (SELECT id FROM camp)),
  judged AS (
    SELECT c.id, c.project_id,
      cardinality(c.meta_ids) > 0 AS has_meta,
      (SELECT count(*) FROM unnest(c.meta_ids) k WHERE NOT EXISTS (SELECT 1 FROM public.app_meta_objects o WHERE o.meta_id = k)
          AND NOT EXISTS (SELECT 1 FROM public.app_meta_insights_daily d WHERE d.meta_id = k)) AS unknown_meta,
      EXISTS (SELECT 1 FROM other o WHERE o.campaign_id = c.id) AS has_other,
      EXISTS (SELECT 1 FROM other o WHERE o.campaign_id = c.id AND NOT o.inside) AS other_outside,
      EXISTS (SELECT 1 FROM meta_days m WHERE m.id = c.id AND m.amount > 0) AS spent_meta,
      EXISTS (SELECT 1 FROM mkt_results_ev e WHERE e.touch->>'campaign_id' = c.id::text) AS brought,
      EXISTS (SELECT 1 FROM public.mos_campaigns x WHERE x.id = c.id AND x.archived_at IS NULL
                AND coalesce(x.starts_on, d_from) <= d_to AND coalesce(x.ends_on, d_to) >= d_from
                AND coalesce(x.status, '') NOT IN ('draft', 'cancelled')) AS ran
      FROM camp c),
  status AS (
    SELECT j.*,
      CASE WHEN NOT j.has_meta AND NOT j.has_other THEN 'unknown'
           WHEN j.has_meta AND (coverage = 'never_imported' OR j.unknown_meta > 0) THEN CASE WHEN j.has_other THEN 'partial' ELSE 'unknown' END
           WHEN j.has_meta AND coverage = 'outside_import' THEN 'partial'
           WHEN j.other_outside THEN 'partial'
           ELSE 'known' END AS st
      FROM judged j WHERE j.spent_meta OR j.has_other OR j.brought OR j.ran)
  INSERT INTO mkt_results_spend
  SELECT s.id, s.project_id, to_char(m.day, 'YYYY-MM'), m.amount, s.st FROM status s JOIN meta_days m ON m.id = s.id
   WHERE s.st <> 'unknown' OR m.amount > 0
  UNION ALL
  SELECT s.id, s.project_id, to_char(o.day, 'YYYY-MM'), o.amount, s.st FROM status s JOIN other o ON o.campaign_id = s.id AND o.inside
  UNION ALL
  -- A row with no amount keeps every included campaign's status in the totals.
  SELECT s.id, s.project_id, NULL, 0, s.st FROM status s;

  -- Each group's spend: a campaign's own, a project's campaigns', a month's days; paid ads hold all spend by source.
  WITH g AS (
    SELECT CASE grp WHEN 'campaign' THEN s.campaign_id::text WHEN 'project' THEN coalesce(s.project::text, 'none')
                    WHEN 'source' THEN 'channel:paid_ad' ELSE s.month END AS gkey, s.amount, s.status
      FROM mkt_results_spend s WHERE grp <> 'month' OR s.month IS NOT NULL),
  spend AS (
    SELECT g.gkey, sum(g.amount) AS amount,
      CASE WHEN bool_and(g.status = 'known') THEN 'known' WHEN bool_or(g.status IN ('known', 'partial')) OR sum(g.amount) > 0 THEN 'partial' ELSE 'unknown' END AS st
      FROM g GROUP BY g.gkey),
  counts AS (
    SELECT e.gkey,
      count(*) FILTER (WHERE e.k = 'interest') AS interested, count(*) FILTER (WHERE e.k = 'visit') AS visits,
      count(*) FILTER (WHERE e.k = 'booking') AS bookings, count(*) FILTER (WHERE e.k = 'booking' AND e.cancelled) AS cancelled,
      count(*) FILTER (WHERE e.k = 'sale') AS sales, sum(e.value) FILTER (WHERE e.k = 'sale') AS value,
      count(*) FILTER (WHERE e.k = 'sale' AND e.value IS NULL) AS value_unknown
      FROM mkt_results_ev e GROUP BY e.gkey),
  keys AS (SELECT gkey FROM counts UNION SELECT gkey FROM spend),
  joined AS (
    SELECT k.gkey, coalesce(c.interested, 0) AS interested, coalesce(c.visits, 0) AS visits, coalesce(c.bookings, 0) AS bookings,
      coalesce(c.cancelled, 0) AS cancelled, coalesce(c.sales, 0) AS sales, coalesce(c.value, 0) AS value, coalesce(c.value_unknown, 0) AS value_unknown,
      s.amount AS spend, coalesce(s.st, CASE WHEN grp = 'campaign' AND k.gkey NOT LIKE 'meta:%' AND k.gkey <> 'none' THEN 'unknown' ELSE 'none' END) AS spend_status
      FROM keys k LEFT JOIN counts c ON c.gkey = k.gkey LEFT JOIN spend s ON s.gkey = k.gkey)
  SELECT coalesce(jsonb_agg(app_private.mkt_results_line(j.gkey, j.interested, j.visits, j.bookings, j.cancelled, j.sales, j.value,
      j.value_unknown, j.spend, j.spend_status)
      || jsonb_build_object('label', CASE
           WHEN grp = 'campaign' AND j.gkey LIKE 'meta:%' THEN (SELECT o.name FROM public.app_meta_objects o WHERE o.meta_id = substr(j.gkey, 6) LIMIT 1)
           WHEN grp = 'campaign' THEN (SELECT c.name FROM public.mos_campaigns c WHERE c.id::text = j.gkey)
           WHEN grp = 'project' THEN (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id::text = j.gkey)
           END)
      ORDER BY j.sales DESC, j.bookings DESC, coalesce(j.spend, 0) DESC, j.interested DESC, j.gkey), '[]')
    INTO out_rows FROM joined j;

  -- Totals over the whole scope.
  WITH s AS (SELECT sum(amount) AS amount,
      CASE WHEN count(*) = 0 THEN 'none' WHEN bool_and(status = 'known') THEN 'known'
           WHEN bool_or(status IN ('known', 'partial')) OR sum(amount) > 0 THEN 'partial' ELSE 'unknown' END AS st FROM mkt_results_spend)
  SELECT jsonb_build_object('amount', s.amount, 'st', s.st) INTO spend_total FROM s;
  SELECT app_private.mkt_results_line('total',
      count(*) FILTER (WHERE e.k = 'interest'), count(*) FILTER (WHERE e.k = 'visit'), count(*) FILTER (WHERE e.k = 'booking'),
      count(*) FILTER (WHERE e.k = 'booking' AND e.cancelled), count(*) FILTER (WHERE e.k = 'sale'),
      coalesce(sum(e.value) FILTER (WHERE e.k = 'sale'), 0), count(*) FILTER (WHERE e.k = 'sale' AND e.value IS NULL),
      (spend_total->>'amount')::numeric, spend_total->>'st')
    INTO totals FROM mkt_results_ev e;

  IF compare THEN
    prev := app_private.mkt_results_compute(p || jsonb_build_object('from', d_from - (d_to - d_from + 1), 'to', d_from - 1, 'compare', false));
  END IF;

  RETURN jsonb_build_object('from', d_from, 'to', d_to, 'model', model, 'basis', basis, 'group', grp, 'client', cli, 'project', proj,
    'currency', st.currency,
    'coverage', jsonb_build_object('state', coverage, 'covered_from', covered_from, 'covered_to', covered_to, 'last_success_at', st.last_success_at),
    'totals', totals, 'rows', out_rows,
    'previous', CASE WHEN prev IS NULL THEN NULL ELSE jsonb_build_object('from', prev->'from', 'to', prev->'to', 'totals', prev->'totals', 'rows', prev->'rows') END);
END $$;

-- One line of numbers, with what can be worked out from them. Unknown stays null with its status.
CREATE FUNCTION app_private.mkt_results_line(p_key text, p_interested bigint, p_visits bigint, p_bookings bigint, p_cancelled bigint,
  p_sales bigint, p_value numeric, p_value_unknown bigint, p_spend numeric, p_spend_status text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH v AS (SELECT
    CASE WHEN p_sales = 0 OR p_value_unknown = 0 THEN 'known' WHEN p_value_unknown < p_sales THEN 'partial' ELSE 'unknown' END AS value_status,
    CASE WHEN p_spend_status IN ('known', 'partial') THEN coalesce(p_spend, 0) END AS spend)
  SELECT jsonb_build_object('key', p_key, 'interested', p_interested, 'visits', p_visits, 'bookings', p_bookings,
    'cancelled', p_cancelled, 'sales', p_sales,
    'sales_value', CASE WHEN v.value_status = 'unknown' THEN NULL ELSE round(coalesce(p_value, 0), 2) END,
    'value_status', v.value_status, 'value_unknown', p_value_unknown,
    'spend', CASE WHEN p_spend_status IN ('known', 'partial') THEN round(v.spend, 2) END, 'spend_status', p_spend_status,
    'cost_per_booking', CASE WHEN p_spend_status = 'known' AND p_bookings > 0 THEN round(v.spend / p_bookings, 2) END,
    'cost_per_sale', CASE WHEN p_spend_status = 'known' AND p_sales > 0 THEN round(v.spend / p_sales, 2) END,
    'roas', CASE WHEN p_spend_status = 'known' AND v.spend > 0 AND v.value_status <> 'unknown' THEN round(coalesce(p_value, 0) / v.spend, 2) END,
    'roas_status', CASE WHEN p_spend_status <> 'known' OR coalesce(v.spend, 0) = 0 OR v.value_status = 'unknown' THEN 'unknown'
                        WHEN v.value_status = 'partial' THEN 'at_least' ELSE 'known' END)
    FROM v $$;

CREATE FUNCTION app_private.mkt_results_reader(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('marketing', p_key)) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

-- The Results page: the funnel through to sales value and return.
CREATE FUNCTION public.app_mkt_results(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE stamped integer;
BEGIN
  PERFORM app_private.mkt_results_reader('performance.funnel_view');
  stamped := app_private.attribution_sweep(5000);
  RETURN app_private.mkt_results_compute(coalesce(p, '{}'::jsonb)) || jsonb_build_object('stamped_now', stamped);
END $$;

-- ---------------------------------------------------------------- first and last source
-- For the clients who arrived in the period: what brought each first and what touched them last (before their
-- latest step, as recorded now), side by side with what each source led to, credited both ways.
CREATE FUNCTION app_private.mkt_sources_compute(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE base jsonb := coalesce(p, '{}'::jsonb) || jsonb_build_object('group', 'source', 'basis', 'cohort', 'compare', false);
  first_ jsonb; last_ jsonb; pairs jsonb; v_scope uuid[]; proj uuid; tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
BEGIN
  first_ := app_private.mkt_results_compute(base || jsonb_build_object('model', 'first'));
  last_ := app_private.mkt_results_compute(base || jsonb_build_object('model', 'last'));
  v_scope := app_private.mkt_results_scope(app_private.lz_uuid(p->>'client'));
  proj := app_private.lz_uuid(p->>'project');
  WITH arrived AS (
    SELECT r.id, r.data, app_private.attribution_asof(r.id, r.created_at + interval '1 hour')->'first' AS t_first,
           app_private.attribution_asof(r.id, now())->'last' AS t_last
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'
     WHERE (r.created_at AT TIME ZONE tz)::date BETWEEN (p->>'from')::date AND (p->>'to')::date),
  keyed AS (
    SELECT app_private.mkt_source_key(a.t_first, a.data->>'heard_about_us') AS f, app_private.mkt_source_key(a.t_last, a.data->>'heard_about_us') AS l,
           a.t_first->>'campaign_id' AS fc, a.t_last->>'campaign_id' AS lc
      FROM arrived a
     WHERE app_private.mkt_result_client(a.t_first, app_private.mkt_record_project(a.data)) = ANY (v_scope)
       AND (proj IS NULL OR app_private.mkt_record_project(a.data) = proj))
  SELECT coalesce(jsonb_agg(jsonb_build_object('first', k.f, 'last', k.l, 'clients', k.n, 'changed_campaign', k.changed) ORDER BY k.n DESC, k.f, k.l), '[]')
    INTO pairs FROM (SELECT f, l, count(*) AS n, count(*) FILTER (WHERE fc IS DISTINCT FROM lc) AS changed FROM keyed GROUP BY f, l) k;
  RETURN jsonb_build_object('from', p->'from', 'to', p->'to', 'currency', first_->'currency', 'coverage', first_->'coverage',
    'first', first_->'rows', 'last', last_->'rows', 'totals', first_->'totals', 'pairs', pairs);
END $$;

CREATE FUNCTION public.app_mkt_sources(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.mkt_results_reader('performance.sources_view');
  PERFORM app_private.attribution_sweep(5000);
  RETURN app_private.mkt_sources_compute(p);
END $$;

-- ---------------------------------------------------------------- the client's journey
-- A client's label: their name to someone who may see them in Sales; otherwise «عميل» and a short code.
CREATE FUNCTION app_private.mkt_client_label(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.can_see_client(p_client)
    THEN jsonb_build_object('name', (SELECT nullif(btrim(r.data->>'client_name'), '') FROM public.records r WHERE r.id = p_client), 'masked', false, 'code', upper(left(replace(p_client::text, '-', ''), 6)))
    ELSE jsonb_build_object('name', NULL, 'masked', true, 'code', upper(left(replace(p_client::text, '-', ''), 6))) END $$;

-- Every step of one client, oldest first: touches, ad arrivals, visits, signed reservations, sales.
CREATE FUNCTION app_private.mkt_journey_steps(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH steps AS (
    SELECT a.occurred_at AS at, 'touch' AS kind, jsonb_build_object('channel', a.channel, 'source', a.source, 'touch_type', a.touch_type,
             'campaign_id', a.campaign_id, 'campaign', (SELECT c.name FROM public.mos_campaigns c WHERE c.id = a.campaign_id), 'note', left(a.note, 200)) AS detail
      FROM public.client_attributions a
     WHERE a.client_record_id = p_client AND NOT EXISTS (SELECT 1 FROM public.client_attributions s WHERE s.supersedes_id = a.id)
    UNION ALL
    SELECT l.event_at, 'ad_arrival', jsonb_build_object('ad', l.label, 'campaign_id', l.campaign_id,
             'campaign', (SELECT c.name FROM public.mos_campaigns c WHERE c.id = l.campaign_id), 'new_client', l.new_client)
      FROM public.app_ad_leads l WHERE l.client_id = p_client AND l.outcome NOT IN ('test_number', 'error')
    UNION ALL
    SELECT r.created_at, 'added', jsonb_build_object('how', r.data->>'creation_source', 'answer', r.data->>'heard_about_us')
      FROM public.records r WHERE r.id = p_client
    UNION ALL
    SELECT r.created_at, 'visit', jsonb_build_object('project', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = app_private.mkt_record_project(r.data)))
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'visits'
     WHERE app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) = p_client
    UNION ALL
    SELECT coalesce(app_private.reservation_signed_at(r), r.created_at), 'booking', jsonb_build_object('number', r.data->>'reservation_number',
             'project', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = app_private.mkt_record_project(r.data)),
             'status', r.data->>'reservation_status', 'time_known', app_private.reservation_signed_at(r) IS NOT NULL)
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
     WHERE app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) = p_client AND app_private.reservation_signed(r)
    UNION ALL
    SELECT public.try_timestamptz(r.data->>'sold_at'), 'sale', jsonb_build_object('number', r.data->>'reservation_number',
             'project', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = app_private.mkt_record_project(r.data)),
             'value', app_private.commerce_num(r.data->>'agreed_price'))
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
     WHERE app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) = p_client AND r.data->>'reservation_status' = 'sold')
  SELECT coalesce(jsonb_agg(jsonb_build_object('at', s.at, 'kind', s.kind) || s.detail ORDER BY s.at NULLS LAST, array_position(ARRAY['ad_arrival', 'touch', 'added', 'visit', 'booking', 'sale'], s.kind)), '[]') FROM steps s $$;

-- The journeys of the clients who arrived in the period (or, with step, those who reached it in the period), newest
-- first, with the most common paths. p: from, to, client, project, step ('any' | 'visit' | 'booking' | 'sale'),
-- limit (up to 100), offset.
CREATE FUNCTION app_private.mkt_journeys_compute(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_scope uuid[]; proj uuid; step text := coalesce(nullif(p->>'step', ''), 'any'); lim int := least(greatest(coalesce((p->>'limit')::int, 50), 1), 100);
  off int := greatest(coalesce((p->>'offset')::int, 0), 0); tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  d_from date := (p->>'from')::date; d_to date := (p->>'to')::date; list jsonb; patterns jsonb; total int;
BEGIN
  IF d_from IS NULL OR d_to IS NULL OR d_to < d_from OR d_to - d_from > 366 THEN
    RAISE EXCEPTION 'report_period: Choose a period of up to a year' USING ERRCODE = 'WS422';
  END IF;
  IF step NOT IN ('any', 'visit', 'booking', 'sale') THEN RAISE EXCEPTION 'journey_step: Choose a step' USING ERRCODE = 'WS422'; END IF;
  v_scope := app_private.mkt_results_scope(app_private.lz_uuid(p->>'client'));
  proj := app_private.lz_uuid(p->>'project');
  CREATE TEMP TABLE IF NOT EXISTS mkt_journeys (client uuid, added timestamptz, t_first jsonb, t_last jsonb, answer text, project uuid,
    visited boolean, booked boolean, sold boolean, sold_at timestamptz, value numeric) ON COMMIT DROP;
  TRUNCATE mkt_journeys;
  WITH clients AS (
    SELECT r.id, r.data, r.created_at FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'),
  steps AS (
    SELECT app_private.lz_uuid(app_private.sales_id(r.data->'client_id')) AS client, m.name AS model, r.created_at,
           CASE WHEN m.name = 'reservations' THEN app_private.reservation_signed(r) END AS signed,
           r.data->>'reservation_status' AS status, public.try_timestamptz(r.data->>'sold_at') AS sold_at,
           app_private.commerce_num(r.data->>'agreed_price') AS value
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('visits', 'reservations')),
  picked AS (
    SELECT c.* FROM clients c
     WHERE CASE step
       WHEN 'any' THEN (c.created_at AT TIME ZONE tz)::date BETWEEN d_from AND d_to
       WHEN 'visit' THEN EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.model = 'visits' AND (s.created_at AT TIME ZONE tz)::date BETWEEN d_from AND d_to)
       WHEN 'booking' THEN EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.signed AND (s.created_at AT TIME ZONE tz)::date BETWEEN d_from AND d_to)
       ELSE EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.status = 'sold' AND (s.sold_at AT TIME ZONE tz)::date BETWEEN d_from AND d_to) END)
  INSERT INTO mkt_journeys
  SELECT c.id, c.created_at, app_private.attribution_asof(c.id, c.created_at + interval '1 hour')->'first',
         app_private.attribution_asof(c.id, now())->'last', c.data->>'heard_about_us', app_private.mkt_record_project(c.data),
         EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.model = 'visits'),
         EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.signed),
         EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.status = 'sold'),
         (SELECT min(s.sold_at) FROM steps s WHERE s.client = c.id AND s.status = 'sold'),
         (SELECT sum(s.value) FROM steps s WHERE s.client = c.id AND s.status = 'sold')
    FROM picked c;
  DELETE FROM mkt_journeys j WHERE NOT (app_private.mkt_result_client(j.t_first, j.project) = ANY (v_scope)) OR (proj IS NOT NULL AND j.project IS DISTINCT FROM proj);

  SELECT count(*) INTO total FROM mkt_journeys;
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.added DESC, x.client), '[]') INTO list FROM (
    SELECT j.client, j.added, jsonb_build_object('client_id', j.client, 'label', app_private.mkt_client_label(j.client), 'added_at', j.added,
        'first', app_private.mkt_source_key(j.t_first, j.answer), 'first_campaign', (SELECT c.name FROM public.mos_campaigns c WHERE c.id::text = j.t_first->>'campaign_id'),
        'last', app_private.mkt_source_key(j.t_last, j.answer), 'last_campaign', (SELECT c.name FROM public.mos_campaigns c WHERE c.id::text = j.t_last->>'campaign_id'),
        'project', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = j.project),
        'reached', CASE WHEN j.sold THEN 'sale' WHEN j.booked THEN 'booking' WHEN j.visited THEN 'visit' ELSE 'interest' END,
        'days_to_sale', CASE WHEN j.sold_at IS NOT NULL THEN greatest(0, (j.sold_at::date - j.added::date)) END,
        'value', j.value) AS j
      FROM mkt_journeys j ORDER BY j.added DESC, j.client LIMIT lim OFFSET off) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('first', y.f, 'reached', y.r, 'clients', y.n, 'median_days_to_sale', y.md) ORDER BY y.n DESC, y.f, y.r), '[]')
    INTO patterns FROM (
      SELECT app_private.mkt_source_key(j.t_first, j.answer) AS f,
             CASE WHEN j.sold THEN 'sale' WHEN j.booked THEN 'booking' WHEN j.visited THEN 'visit' ELSE 'interest' END AS r,
             count(*) AS n, percentile_disc(0.5) WITHIN GROUP (ORDER BY greatest(0, j.sold_at::date - j.added::date)) FILTER (WHERE j.sold_at IS NOT NULL) AS md
        FROM mkt_journeys j GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 20) y;
  RETURN jsonb_build_object('from', d_from, 'to', d_to, 'step', step, 'total', total, 'limit', lim, 'offset', off, 'journeys', list, 'patterns', patterns);
END $$;

CREATE FUNCTION public.app_mkt_journeys(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.mkt_results_reader('performance.journey_view');
  RETURN app_private.mkt_journeys_compute(coalesce(p, '{}'::jsonb));
END $$;

-- One client's journey. The client must belong to a marketing client the caller sees.
CREATE FUNCTION public.app_mkt_client_journey(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.records; t_first jsonb;
BEGIN
  PERFORM app_private.mkt_results_reader('performance.journey_view');
  SELECT x.* INTO r FROM public.records x JOIN public.models m ON m.id = x.model_id AND m.name = 'clients' WHERE x.id = p_client;
  IF r.id IS NULL THEN RAISE EXCEPTION 'client_not_found: No such client' USING ERRCODE = 'WS404'; END IF;
  t_first := app_private.attribution_asof(r.id, r.created_at + interval '1 hour')->'first';
  IF NOT (app_private.mkt_result_client(t_first, app_private.mkt_record_project(r.data)) = ANY (app_private.mkt_visible_clients())) THEN
    RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object('client_id', r.id, 'label', app_private.mkt_client_label(r.id), 'added_at', r.created_at,
    'first', app_private.mkt_source_key(t_first, r.data->>'heard_about_us'),
    'last', app_private.mkt_source_key(app_private.attribution_asof(r.id, now())->'last', r.data->>'heard_about_us'),
    'can_open', app_private.can_see_client(r.id), 'steps', app_private.mkt_journey_steps(r.id));
END $$;

-- ---------------------------------------------------------------- reports
CREATE TABLE public.app_mkt_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  -- management: for the company's own managers; client: for the marketing client it belongs to.
  audience text NOT NULL DEFAULT 'management' CHECK (audience IN ('management', 'client')),
  -- client: the report's client only; all_clients: every client the issuer sees (a management report of the company).
  scope text NOT NULL DEFAULT 'client' CHECK (scope IN ('client', 'all_clients')),
  period text NOT NULL DEFAULT 'last_month' CHECK (period IN ('last_7', 'last_30', 'this_month', 'last_month', 'last_quarter', 'custom')),
  model text NOT NULL DEFAULT 'last' CHECK (model IN ('first', 'last')),
  basis text NOT NULL DEFAULT 'period' CHECK (basis IN ('period', 'cohort')),
  project_id uuid,
  sections text[] NOT NULL DEFAULT ARRAY['summary', 'funnel', 'campaigns', 'sources', 'projects', 'journeys']
    CHECK (sections <@ ARRAY['summary', 'funnel', 'campaigns', 'sources', 'projects', 'journeys'] AND cardinality(sections) >= 1),
  intro text CHECK (intro IS NULL OR char_length(intro) <= 2000),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT app_mkt_reports_client_scope CHECK (audience = 'management' OR scope = 'client')
);

-- An issue: the numbers frozen when it was made, so a report sent never changes; the note says what happened and why.
CREATE TABLE public.app_mkt_report_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.app_mkt_reports(id) ON DELETE CASCADE,
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  numbers jsonb NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 4000),
  -- waiting: the client's approval path for reports is not done yet; issued: final; withdrawn: replaced or pulled.
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'issued', 'withdrawn')),
  made_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  made_at timestamptz NOT NULL DEFAULT now(),
  issued_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  issued_at timestamptz,
  withdrawn_at timestamptz
);
CREATE INDEX app_mkt_report_issues_report ON public.app_mkt_report_issues(report_id, made_at DESC);

-- The numbers of an issue never change; only its note while it waits, and its status forward.
CREATE FUNCTION app_private.mkt_report_issue_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'report_issue_kept: An issued report is kept; withdraw it instead' USING ERRCODE = 'WS409'; END IF;
  IF NEW.numbers IS DISTINCT FROM OLD.numbers OR NEW.period_from <> OLD.period_from OR NEW.period_to <> OLD.period_to OR NEW.report_id <> OLD.report_id THEN
    RAISE EXCEPTION 'report_issue_frozen: An issue''s numbers do not change; make a new issue' USING ERRCODE = 'WS409';
  END IF;
  IF OLD.status <> 'waiting' AND NEW.note IS DISTINCT FROM OLD.note THEN
    RAISE EXCEPTION 'report_issue_frozen: The note of an issued report does not change' USING ERRCODE = 'WS409';
  END IF;
  IF OLD.status = 'withdrawn' AND NEW.status <> 'withdrawn' THEN
    RAISE EXCEPTION 'report_issue_frozen: A withdrawn report stays withdrawn' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_mkt_report_issues_guard BEFORE UPDATE OR DELETE ON public.app_mkt_report_issues
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_report_issue_guard();

ALTER TABLE public.app_mkt_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_mkt_report_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_reports, public.app_mkt_report_issues FROM PUBLIC, anon, authenticated;

-- A report is a Marketing root: it belongs to a client and an identity, as every other (docs/marketing/clients.md).
DO $owner$
BEGIN
  EXECUTE format('ALTER TABLE public.app_mkt_reports
      ADD COLUMN mkt_client_id uuid NOT NULL DEFAULT %L REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
      ADD COLUMN mkt_identity_id uuid NOT NULL DEFAULT %L',
    app_private.mkt_default_client(), app_private.mkt_default_identity());
END $owner$;
ALTER TABLE public.app_mkt_reports ADD CONSTRAINT app_mkt_reports_mkt_identity FOREIGN KEY (mkt_identity_id, mkt_client_id)
  REFERENCES public.app_mkt_identities(id, client_id);
CREATE INDEX app_mkt_reports_mkt_client ON public.app_mkt_reports(mkt_client_id);
CREATE TRIGGER aa_mkt_owner BEFORE INSERT OR UPDATE OR DELETE ON public.app_mkt_reports
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_owner_row();
CREATE POLICY app_mkt_client_boundary ON public.app_mkt_reports AS RESTRICTIVE FOR ALL TO authenticated
  USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))
  WITH CHECK (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE TRIGGER ab_mkt_links BEFORE INSERT OR UPDATE ON public.app_mkt_reports
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_links_check('project_id=project');

-- Reports on the client approval path: the 'report' subject is an issue. The case is added to whatever the function
-- holds now, so other areas' cases stay.
DO $subject$
DECLARE def text; changed text;
BEGIN
  def := pg_get_functiondef('app_private.mkt_subject_client(text, uuid)'::regprocedure);
  IF position('WHEN ''report''' IN def) = 0 THEN
    changed := replace(def, 'ELSE NULL END;',
      'WHEN ''report'' THEN (SELECT r.mkt_client_id FROM public.app_mkt_report_issues i JOIN public.app_mkt_reports r ON r.id = i.report_id WHERE i.id = p_id)
    ELSE NULL END;');
    IF changed = def THEN RAISE EXCEPTION 'mkt_subject_client changed shape; add the report case by hand'; END IF;
    EXECUTE changed;
  END IF;
  -- The approval path accepts the report subject (the tables already allow it).
  def := pg_get_functiondef('public.app_mkt_approval_path_save(uuid, text, jsonb)'::regprocedure);
  IF def !~ 'p_subject NOT IN \([^)]*''report''' THEN
    changed := regexp_replace(def, '(p_subject NOT IN \([^)]*)\)', '\1, ''report'')');
    IF changed = def THEN RAISE EXCEPTION 'app_mkt_approval_path_save changed shape; add the report subject by hand'; END IF;
    EXECUTE changed;
  END IF;
END $subject$;

-- The period a report covers, ending on p_today (a day in the company's time zone).
CREATE FUNCTION app_private.mkt_report_period(p_period text, p_today date) RETURNS daterange
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_period
    WHEN 'last_7' THEN daterange(p_today - 6, p_today, '[]')
    WHEN 'last_30' THEN daterange(p_today - 29, p_today, '[]')
    WHEN 'this_month' THEN daterange(date_trunc('month', p_today)::date, p_today, '[]')
    WHEN 'last_quarter' THEN daterange((date_trunc('quarter', p_today) - interval '3 months')::date, (date_trunc('quarter', p_today) - interval '1 day')::date, '[]')
    ELSE daterange((date_trunc('month', p_today) - interval '1 month')::date, (date_trunc('month', p_today) - interval '1 day')::date, '[]') END $$;

CREATE FUNCTION app_private.mkt_report_json(r public.app_mkt_reports) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'name', r.name, 'audience', r.audience, 'scope', r.scope, 'period', r.period, 'model', r.model,
    'basis', r.basis, 'project_id', r.project_id, 'sections', to_jsonb(r.sections), 'intro', r.intro, 'client_id', r.mkt_client_id,
    'identity_id', r.mkt_identity_id, 'updated_at', r.updated_at, 'archived_at', r.archived_at,
    'issues', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'from', i.period_from, 'to', i.period_to, 'status', i.status,
        'made_at', i.made_at, 'issued_at', i.issued_at) ORDER BY i.made_at DESC) FROM (
          SELECT * FROM public.app_mkt_report_issues x WHERE x.report_id = r.id ORDER BY x.made_at DESC LIMIT 12) i), '[]')) $$;

-- The reports of the clients the caller sees (one client, or all of them).
CREATE FUNCTION public.app_mkt_reports_list(p_client uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_scope uuid[];
BEGIN
  PERFORM app_private.mkt_results_reader('performance.reports_view');
  v_scope := app_private.mkt_results_scope(p_client);
  RETURN jsonb_build_object('can_manage', app_private.is_foundation_administrator() OR app_private.has('marketing', 'performance.reports_manage'),
    'reports', coalesce((SELECT jsonb_agg(app_private.mkt_report_json(r) ORDER BY r.archived_at NULLS FIRST, r.updated_at DESC)
      FROM public.app_mkt_reports r WHERE r.mkt_client_id = ANY (v_scope)), '[]'));
END $$;

-- Add or change a report. p: id (to change), name, audience, scope, period, model, basis, project_id, sections, intro,
-- client_id (a new report's client; it stays), identity_id, archived (true archives, false brings back).
CREATE FUNCTION public.app_mkt_report_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_results_reader('performance.reports_manage'); r public.app_mkt_reports; rid uuid := app_private.lz_uuid(p->>'id');
  cid uuid; secs text[];
BEGIN
  secs := CASE WHEN jsonb_typeof(p->'sections') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'sections')) END;
  IF rid IS NULL THEN
    cid := coalesce(app_private.lz_uuid(p->>'client_id'), app_private.mkt_default_client());
    PERFORM app_private.mkt_require_client(cid);
    INSERT INTO public.app_mkt_reports(name, audience, scope, period, model, basis, project_id, sections, intro, mkt_client_id, mkt_identity_id,
      created_by, updated_by)
    VALUES (btrim(coalesce(p->>'name', '')), coalesce(nullif(p->>'audience', ''), 'management'),
      coalesce(nullif(p->>'scope', ''), 'client'), coalesce(nullif(p->>'period', ''), 'last_month'), coalesce(nullif(p->>'model', ''), 'last'),
      coalesce(nullif(p->>'basis', ''), 'period'), app_private.lz_uuid(p->>'project_id'),
      coalesce(secs, ARRAY['summary', 'funnel', 'campaigns', 'sources', 'projects', 'journeys']), nullif(btrim(p->>'intro'), ''),
      cid, coalesce(app_private.lz_uuid(p->>'identity_id'), CASE WHEN cid = app_private.mkt_default_client() THEN app_private.mkt_default_identity() ELSE app_private.mkt_main_identity(cid) END),
      me, me)
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.app_mkt_reports WHERE id = rid FOR UPDATE;
    IF r.id IS NULL THEN RAISE EXCEPTION 'report_not_found: No such report' USING ERRCODE = 'WS404'; END IF;
    PERFORM app_private.mkt_require_client(r.mkt_client_id);
    UPDATE public.app_mkt_reports SET
      name = CASE WHEN p ? 'name' THEN btrim(coalesce(p->>'name', '')) ELSE name END,
      audience = coalesce(nullif(p->>'audience', ''), audience), scope = coalesce(nullif(p->>'scope', ''), scope),
      period = coalesce(nullif(p->>'period', ''), period), model = coalesce(nullif(p->>'model', ''), model), basis = coalesce(nullif(p->>'basis', ''), basis),
      project_id = CASE WHEN p ? 'project_id' THEN app_private.lz_uuid(p->>'project_id') ELSE project_id END,
      sections = coalesce(secs, sections), intro = CASE WHEN p ? 'intro' THEN nullif(btrim(p->>'intro'), '') ELSE intro END,
      mkt_identity_id = coalesce(app_private.lz_uuid(p->>'identity_id'), mkt_identity_id),
      archived_at = CASE WHEN p ? 'archived' THEN CASE WHEN (p->>'archived')::boolean THEN coalesce(archived_at, now()) END ELSE archived_at END,
      updated_by = me, updated_at = now()
     WHERE id = rid RETURNING * INTO r;
  END IF;
  IF r.scope = 'all_clients' AND r.mkt_client_id <> app_private.mkt_default_client() THEN
    RAISE EXCEPTION 'report_scope: A report of every client belongs to the company itself' USING ERRCODE = 'WS422';
  END IF;
  RETURN app_private.mkt_report_json(r);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'report_invalid: %', SQLERRM USING ERRCODE = 'WS422';
END $$;

-- Make an issue of a report for a period (its own period ending today, unless from/to are given): the numbers are
-- worked out now and frozen. With an approval path for the client's reports it waits for it; without one it is issued.
CREATE FUNCTION public.app_mkt_report_issue(p_report uuid, p jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_results_reader('performance.reports_manage'); r public.app_mkt_reports; i public.app_mkt_report_issues;
  today date := (now() AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date; span daterange; d_from date; d_to date;
  base jsonb; numbers jsonb; has_path boolean;
BEGIN
  SELECT * INTO r FROM public.app_mkt_reports WHERE id = p_report;
  IF r.id IS NULL THEN RAISE EXCEPTION 'report_not_found: No such report' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  IF r.archived_at IS NOT NULL THEN RAISE EXCEPTION 'report_archived: Bring the report back before issuing it' USING ERRCODE = 'WS409'; END IF;
  span := app_private.mkt_report_period(r.period, today);
  d_from := coalesce((p->>'from')::date, lower(span)); d_to := coalesce((p->>'to')::date, upper(span) - 1);
  PERFORM app_private.attribution_sweep(5000);
  base := jsonb_build_object('from', d_from, 'to', d_to, 'model', r.model, 'basis', r.basis, 'project', r.project_id,
    'client', CASE WHEN r.scope = 'client' THEN r.mkt_client_id END);
  numbers := jsonb_build_object(
    'campaigns', app_private.mkt_results_compute(base || '{"group":"campaign"}'::jsonb),
    'projects', CASE WHEN 'projects' = ANY (r.sections) THEN app_private.mkt_results_compute(base || '{"group":"project","compare":false}'::jsonb) END,
    'months', app_private.mkt_results_compute(base || '{"group":"month","compare":false}'::jsonb),
    'sources', CASE WHEN 'sources' = ANY (r.sections) THEN app_private.mkt_sources_compute(base) END,
    -- Journeys go out as paths only: no client's name leaves in a report.
    'journeys', CASE WHEN 'journeys' = ANY (r.sections) THEN (app_private.mkt_journeys_compute(base || '{"limit":1}'::jsonb))->'patterns' END,
    'report', jsonb_build_object('name', r.name, 'audience', r.audience, 'scope', r.scope, 'sections', to_jsonb(r.sections), 'intro', r.intro,
      'client', (SELECT app_private.mkt_client_json(c) FROM public.app_mkt_clients c WHERE c.id = r.mkt_client_id),
      'project', (SELECT pr.data->>'project_name' FROM public.records pr WHERE pr.id = r.project_id)));
  has_path := EXISTS (SELECT 1 FROM public.app_mkt_approval_paths ap WHERE ap.client_id = r.mkt_client_id AND ap.subject = 'report'
                        AND jsonb_array_length(ap.steps) > 0);
  INSERT INTO public.app_mkt_report_issues(report_id, period_from, period_to, numbers, note, status, made_by, issued_by, issued_at)
  VALUES (r.id, d_from, d_to, numbers, nullif(btrim(p->>'note'), ''), CASE WHEN has_path THEN 'waiting' ELSE 'issued' END, me,
          CASE WHEN has_path THEN NULL ELSE me END, CASE WHEN has_path THEN NULL ELSE now() END)
  RETURNING * INTO i;
  RETURN public.app_mkt_report_issue_get(i.id);
END $$;

CREATE FUNCTION public.app_mkt_report_issue_get(p_issue uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_mkt_report_issues; r public.app_mkt_reports;
BEGIN
  PERFORM app_private.mkt_results_reader('performance.reports_view');
  SELECT * INTO i FROM public.app_mkt_report_issues WHERE id = p_issue;
  IF i.id IS NULL THEN RAISE EXCEPTION 'report_not_found: No such report' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO r FROM public.app_mkt_reports WHERE id = i.report_id;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  RETURN jsonb_build_object('id', i.id, 'report', app_private.mkt_report_json(r), 'from', i.period_from, 'to', i.period_to,
    'numbers', i.numbers, 'note', i.note, 'status', i.status, 'made_at', i.made_at, 'issued_at', i.issued_at, 'withdrawn_at', i.withdrawn_at,
    'made_by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = i.made_by),
    'approval', CASE WHEN i.status = 'waiting' THEN public.app_mkt_approval_state('report', i.id) END,
    'can_manage', app_private.is_foundation_administrator() OR app_private.has('marketing', 'performance.reports_manage'));
END $$;

-- While an issue waits: change its note, issue it once its approval path is done, or withdraw it.
CREATE FUNCTION public.app_mkt_report_issue_act(p_issue uuid, p_action text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_results_reader('performance.reports_manage'); i public.app_mkt_report_issues; r public.app_mkt_reports;
BEGIN
  SELECT * INTO i FROM public.app_mkt_report_issues WHERE id = p_issue FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'report_not_found: No such report' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO r FROM public.app_mkt_reports WHERE id = i.report_id;
  PERFORM app_private.mkt_require_client(r.mkt_client_id);
  IF p_action = 'note' THEN
    IF i.status <> 'waiting' THEN RAISE EXCEPTION 'report_issue_frozen: The note of an issued report does not change' USING ERRCODE = 'WS409'; END IF;
    IF char_length(coalesce(p_note, '')) > 4000 THEN RAISE EXCEPTION 'report_invalid: note' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_mkt_report_issues SET note = nullif(btrim(p_note), '') WHERE id = i.id;
  ELSIF p_action = 'issue' THEN
    IF i.status <> 'waiting' THEN RAISE EXCEPTION 'report_issue_frozen: This report is not waiting' USING ERRCODE = 'WS409'; END IF;
    IF NOT (public.app_mkt_approval_state('report', i.id)->>'done')::boolean THEN
      RAISE EXCEPTION 'report_waiting_approval: The client''s approval path is not done' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_mkt_report_issues SET status = 'issued', issued_by = me, issued_at = now() WHERE id = i.id;
  ELSIF p_action = 'withdraw' THEN
    IF i.status = 'withdrawn' THEN RETURN public.app_mkt_report_issue_get(i.id); END IF;
    UPDATE public.app_mkt_report_issues SET status = 'withdrawn', withdrawn_at = now() WHERE id = i.id;
  ELSE
    RAISE EXCEPTION 'report_action: Choose note, issue or withdraw' USING ERRCODE = 'WS422';
  END IF;
  RETURN public.app_mkt_report_issue_get(i.id);
END $$;

-- ---------------------------------------------------------------- the project page's Marketing tab
-- Projects & Inventory → a project → «التسويق»: its marketing client and how it publishes, its demand (new interested
-- clients per month and where they came from), its campaigns, and, for someone who may see them, its results.
-- Facts come from the Marketing facts reader; plans and competitors open their sections filtered by the project.
CREATE FUNCTION public.app_mkt_project_marketing(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  today date; cid uuid; seen uuid[]; demand jsonb; sources jsonb; campaigns jsonb; results jsonb; results_all jsonb; can_results boolean;
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('inventory', 'projects.marketing_view')) THEN
    RAISE EXCEPTION 'permission_required: projects.marketing_view' USING ERRCODE = 'WS403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = p_project) THEN
    RAISE EXCEPTION 'project_not_found: No such project' USING ERRCODE = 'WS404';
  END IF;
  today := (now() AT TIME ZONE tz)::date;
  cid := app_private.mkt_project_client(p_project);
  seen := app_private.mkt_visible_clients();
  IF NOT (cid = ANY (seen)) THEN
    RETURN jsonb_build_object('project_id', p_project, 'visible', false);
  END IF;

  WITH c AS (
    SELECT r.id, r.data, r.created_at, (r.created_at AT TIME ZONE tz)::date AS day
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'
     WHERE app_private.mkt_record_project(r.data) = p_project AND r.created_at >= (date_trunc('month', today) - interval '5 months')),
  months AS (SELECT to_char(g, 'YYYY-MM') AS month FROM generate_series(date_trunc('month', today) - interval '5 months', date_trunc('month', today), interval '1 month') g)
  SELECT jsonb_agg(jsonb_build_object('month', mo.month, 'interested', (SELECT count(*) FROM c WHERE to_char(c.day, 'YYYY-MM') = mo.month)) ORDER BY mo.month)
    INTO demand FROM months mo;
  WITH c AS (
    SELECT r.id, r.data, r.created_at FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients'
     WHERE app_private.mkt_record_project(r.data) = p_project AND r.created_at >= now() - interval '90 days')
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.k, 'clients', s.n) ORDER BY s.n DESC, s.k), '[]') INTO sources
    FROM (SELECT app_private.mkt_source_key(app_private.attribution_asof(c.id, c.created_at + interval '1 hour')->'first', c.data->>'heard_about_us') AS k,
                 count(*) AS n FROM c GROUP BY 1) s;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'status', x.status, 'kind', x.kind, 'starts_on', x.starts_on,
      'ends_on', x.ends_on, 'budget_total', x.budget_total, 'archived', x.archived_at IS NOT NULL)
      ORDER BY x.archived_at NULLS FIRST, x.starts_on DESC NULLS LAST, x.name), '[]')
    INTO campaigns FROM public.mos_campaigns x
   WHERE (x.project_id = p_project OR coalesce(to_jsonb(x.project_ids), '[]'::jsonb) ? p_project::text) AND x.mkt_client_id = ANY (seen);

  can_results := app_private.is_foundation_administrator() OR app_private.has('marketing', 'performance.funnel_view');
  IF can_results THEN
    PERFORM app_private.attribution_sweep(5000);
    results := app_private.mkt_results_compute(jsonb_build_object('from', today - 89, 'to', today, 'project', p_project, 'group', 'campaign', 'basis', 'period'));
    results_all := app_private.mkt_results_compute(jsonb_build_object('from', today - 365, 'to', today, 'project', p_project, 'group', 'month', 'basis', 'cohort', 'compare', false));
  END IF;

  RETURN jsonb_build_object('project_id', p_project, 'visible', true,
    'name', (SELECT r.data->>'project_name' FROM public.records r WHERE r.id = p_project),
    'client', (SELECT app_private.mkt_client_json(k) FROM public.app_mkt_clients k WHERE k.id = cid),
    'publishing', (SELECT jsonb_build_object('publish_as', mp.publish_as) FROM public.app_mkt_projects mp WHERE mp.project_id = p_project),
    'demand', jsonb_build_object('months', demand, 'sources_90_days', sources),
    'campaigns', campaigns,
    'results', CASE WHEN can_results THEN jsonb_build_object('last_90_days', results, 'cohort_year', results_all) END,
    'can', jsonb_build_object('results', can_results,
      'facts', app_private.is_foundation_administrator() OR app_private.has('marketing', 'facts.view'),
      'plans', app_private.is_foundation_administrator() OR app_private.has('marketing', 'plans.view'),
      'market', app_private.is_foundation_administrator() OR app_private.has('marketing', 'market_watch.view'),
      'campaigns', app_private.is_foundation_administrator() OR app_private.has('marketing', 'campaigns.view')));
END $$;

-- ---------------------------------------------------------------- the client's source in Sales
-- «كيف عرفت عنا؟» is required on a new client a person adds by hand in Sales' three intakes (a new client, a lead
-- from a chat, a walk-in visit), unless the company turns the rule off. The intakes read this setting and will not
-- save without an answer. Clients the ads, website, calls, imports or a visit form's automatic link make are not
-- asked: they carry their source already, so the database adds no refusal of its own (it would stop those).
CREATE TABLE public.app_sales_source_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  required boolean NOT NULL DEFAULT true,
  -- After an answer of exhibition, billboard or ad, offer the campaign it came from (an offline campaign's touch).
  ask_campaign boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_sales_source_settings(singleton) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE public.app_sales_source_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_sales_source_settings FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_sales_source_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('required', coalesce(s.required, true), 'ask_campaign', coalesce(s.ask_campaign, true),
    'can_change', app_private.is_foundation_administrator() OR app_private.has('sales', 'clients.source_rule'),
    'updated_at', s.updated_at)
    FROM (SELECT 1) one LEFT JOIN public.app_sales_source_settings s ON s.singleton $$;

CREATE FUNCTION public.app_sales_source_settings_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'clients.source_rule')) THEN
    RAISE EXCEPTION 'permission_required: clients.source_rule' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_sales_source_settings(singleton, required, ask_campaign, updated_by, updated_at)
  VALUES (true, coalesce((p->>'required')::boolean, true), coalesce((p->>'ask_campaign')::boolean, true), me, now())
  ON CONFLICT (singleton) DO UPDATE SET
    required = coalesce((p->>'required')::boolean, app_sales_source_settings.required),
    ask_campaign = coalesce((p->>'ask_campaign')::boolean, app_sales_source_settings.ask_campaign),
    updated_by = me, updated_at = now();
  RETURN public.app_sales_source_settings();
END $$;

-- Campaigns a new client's answer may name: those running now or in the last 90 days, of the clients the person
-- may see (names only; any Sales member).
CREATE FUNCTION public.app_sales_source_campaigns() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE today date := (now() AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date;
BEGIN
  IF app_private.app_user_id() IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.sales_member()) THEN
    RAISE EXCEPTION 'permission_required: Sales membership' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'project_id', c.project_id) ORDER BY c.starts_on DESC NULLS LAST, c.name)
    FROM public.mos_campaigns c
   WHERE c.archived_at IS NULL AND coalesce(c.status, '') NOT IN ('draft', 'cancelled')
     AND coalesce(c.ends_on, today) >= today - 90 AND coalesce(c.starts_on, today) <= today + 30
     AND c.mkt_client_id = ANY (app_private.mkt_visible_clients())), '[]');
END $$;

-- The campaign a hand-added client named: a touch of its own (first if the client has none), so the results credit it.
CREATE FUNCTION public.app_sales_source_campaign_set(p_client uuid, p_campaign uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); r public.records; a public.client_attributions;
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.sales_member()) THEN
    RAISE EXCEPTION 'permission_required: Sales membership' USING ERRCODE = 'WS403';
  END IF;
  SELECT x.* INTO r FROM public.records x JOIN public.models m ON m.id = x.model_id AND m.name = 'clients' WHERE x.id = p_client;
  IF r.id IS NULL OR NOT app_private.can_see_client(r.id) THEN RAISE EXCEPTION 'client_not_found: No such client' USING ERRCODE = 'WS404'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mos_campaigns c WHERE c.id = p_campaign AND c.archived_at IS NULL
                   AND c.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN
    RAISE EXCEPTION 'campaign_not_found: Choose a campaign' USING ERRCODE = 'WS404';
  END IF;
  -- Named once, right after adding the client; never a later rewrite of where the client came from.
  IF r.created_at < now() - interval '1 day' THEN
    RAISE EXCEPTION 'source_campaign_late: The campaign is named when the client is added' USING ERRCODE = 'WS409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.client_attributions x WHERE x.client_record_id = r.id AND x.campaign_id = p_campaign AND x.source = 'manual') THEN
    RETURN jsonb_build_object('ok', true, 'already', true);
  END IF;
  INSERT INTO public.client_attributions(client_record_id, campaign_id, touch_type, occurred_at, source, channel, note, created_by_user_id)
  VALUES (r.id, p_campaign, CASE WHEN EXISTS (SELECT 1 FROM public.client_attributions x WHERE x.client_record_id = r.id) THEN 'last' ELSE 'first' END,
          r.created_at, 'manual', 'other', 'heard_about_us: ' || coalesce(r.data->>'heard_about_us', ''), me)
  RETURNING * INTO a;
  RETURN jsonb_build_object('ok', true, 'id', a.id);
END $$;

-- ---------------------------------------------------------------- the cost report filters by marketing client
DROP FUNCTION public.app_campaign_cost_report(date, date, text, uuid, text);
CREATE FUNCTION public.app_campaign_cost_report(p_from date, p_to date, p_model text DEFAULT 'last', p_campaign uuid DEFAULT NULL,
  p_meta_campaign text DEFAULT NULL, p_client uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st app_private.meta_insights_state; tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  covered_from date; covered_to date; coverage text; rows_ jsonb; unlinked jsonb; unattributed jsonb; detail jsonb; stamped integer;
  v_scope uuid[]; company boolean;
BEGIN
  PERFORM app_private.cost_report_reader();
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'report_period: Choose a period of up to a year' USING ERRCODE = 'WS422';
  END IF;
  IF coalesce(p_model, '') NOT IN ('first', 'last') THEN RAISE EXCEPTION 'report_model: Choose first or last touch' USING ERRCODE = 'WS422'; END IF;
  v_scope := app_private.mkt_results_scope(p_client);
  -- Meta campaigns no app campaign holds, and reservations no campaign touched, belong to the company itself.
  company := app_private.mkt_default_client() = ANY (v_scope);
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
    SELECT c.id, c.name, c.status, c.archived_at, app_private.meta_campaigns_of(c.id) AS meta_ids FROM public.mos_campaigns c
     WHERE c.mkt_client_id = ANY (v_scope)),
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

  IF company THEN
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
  ELSE
    unlinked := '[]'::jsonb;
  END IF;

  -- Signed reservations in the period of the clients in scope (by credited campaign, else project), and those no
  -- campaign touched, so the totals add up.
  SELECT jsonb_build_object('signed', count(*) FILTER (WHERE x.touch IS NULL OR (x.touch->>'campaign_id' IS NULL AND x.touch->>'meta_campaign_id' IS NULL)),
      'signed_total', count(*))
    INTO unattributed FROM (
      SELECT app_private.attribution_effective(r.id, p_model) AS touch, app_private.mkt_record_project(r.data) AS project
        FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
       WHERE app_private.reservation_signed(r) AND (app_private.reservation_signed_at(r) AT TIME ZONE tz)::date BETWEEN p_from AND p_to) x
   WHERE app_private.mkt_result_client(x.touch, x.project) = ANY (v_scope);

  IF p_campaign IS NOT NULL OR p_meta_campaign IS NOT NULL THEN
    IF p_campaign IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mos_campaigns c WHERE c.id = p_campaign AND c.mkt_client_id = ANY (v_scope)) THEN
      RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403';
    END IF;
    IF p_campaign IS NULL AND NOT company THEN
      RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403';
    END IF;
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

  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'model', p_model, 'currency', st.currency, 'stamped_now', stamped, 'client', p_client,
    'coverage', jsonb_build_object('state', coverage, 'covered_from', covered_from, 'covered_to', covered_to, 'last_success_at', st.last_success_at,
      'enabled', st.enabled),
    'campaigns', rows_, 'unlinked_meta', unlinked, 'unattributed', unattributed, 'reservations', detail,
    'can_correct', app_private.is_foundation_administrator() OR app_private.has('marketing', 'attribution.override'));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.mkt_record_project(jsonb), app_private.mkt_source_key(jsonb, text), app_private.mkt_result_client(jsonb, uuid),
  app_private.mkt_results_scope(uuid), app_private.mkt_results_other_spend(date, date), app_private.mkt_results_events(date, date, text, text),
  app_private.mkt_results_compute(jsonb), app_private.mkt_results_line(text, bigint, bigint, bigint, bigint, bigint, numeric, bigint, numeric, text),
  app_private.mkt_results_reader(text), app_private.mkt_sources_compute(jsonb), app_private.mkt_client_label(uuid),
  app_private.mkt_journey_steps(uuid), app_private.mkt_journeys_compute(jsonb), app_private.mkt_report_issue_guard(),
  app_private.mkt_report_period(text, date), app_private.mkt_report_json(public.app_mkt_reports)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_mkt_results(jsonb), public.app_mkt_sources(jsonb), public.app_mkt_journeys(jsonb),
  public.app_mkt_client_journey(uuid), public.app_mkt_reports_list(uuid), public.app_mkt_report_save(jsonb),
  public.app_mkt_report_issue(uuid, jsonb), public.app_mkt_report_issue_get(uuid), public.app_mkt_report_issue_act(uuid, text, text),
  public.app_mkt_project_marketing(uuid), public.app_sales_source_settings(), public.app_sales_source_settings_save(jsonb),
  public.app_sales_source_campaigns(), public.app_sales_source_campaign_set(uuid, uuid),
  public.app_campaign_cost_report(date, date, text, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_results(jsonb), public.app_mkt_sources(jsonb), public.app_mkt_journeys(jsonb),
  public.app_mkt_client_journey(uuid), public.app_mkt_reports_list(uuid), public.app_mkt_report_save(jsonb),
  public.app_mkt_report_issue(uuid, jsonb), public.app_mkt_report_issue_get(uuid), public.app_mkt_report_issue_act(uuid, text, text),
  public.app_mkt_project_marketing(uuid), public.app_sales_source_settings(), public.app_sales_source_settings_save(jsonb),
  public.app_sales_source_campaigns(), public.app_sales_source_campaign_set(uuid, uuid),
  public.app_campaign_cost_report(date, date, text, uuid, text, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
