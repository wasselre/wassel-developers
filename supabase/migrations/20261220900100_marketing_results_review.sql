-- Marketing «النتائج»: fixes from the release review (business-workflow and release reviewers, 15 Dec 2026).
-- New file only; 20261220900000 is applied and stays as it is.
--   BW-3: «كيف عرفت عنا؟» is required only once a company switches the rule on (it was on by default). The setting row
--         nobody has saved yet is switched off; a row a person saved keeps that person's choice.
--   BW-6: a campaign a salesperson names from the client's answer is recorded with the right channel: an offline
--         campaign stays «حملة خارج المنصات», any other is a paid ad; an exhibition or billboard answer keeps its own source.
--   BW-2: an issue returns the latest request for changes, so its preparer sees what to change.
--   BW-8: a report issue waiting on the client's approval path is issued when its last step approves; nobody has to
--         come back and press «إصدار».
--   BW-12: the journeys' «حجز» filter dates a booking on its signing day, as the funnel does; the project tab no longer
--          computes a year it never showed.
--   BW-4: the project's Marketing tab shows its facts, and its plan and competitor comparison once those areas provide
--         public.app_mkt_project_plan_brief(uuid) and public.app_mkt_project_competition_brief(uuid).

-- ---------------------------------------------------------------- BW-3: the source rule is off until switched on
ALTER TABLE public.app_sales_source_settings ALTER COLUMN required SET DEFAULT false;
UPDATE public.app_sales_source_settings SET required = false WHERE updated_by IS NULL;

CREATE OR REPLACE FUNCTION public.app_sales_source_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('required', coalesce(s.required, false), 'ask_campaign', coalesce(s.ask_campaign, true),
    'can_change', app_private.is_foundation_administrator() OR app_private.has('sales', 'clients.source_rule'),
    'updated_at', s.updated_at)
    FROM (SELECT 1) one LEFT JOIN public.app_sales_source_settings s ON s.singleton $$;

CREATE OR REPLACE FUNCTION public.app_sales_source_settings_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'clients.source_rule')) THEN
    RAISE EXCEPTION 'permission_required: clients.source_rule' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_sales_source_settings(singleton, required, ask_campaign, updated_by, updated_at)
  VALUES (true, coalesce((p->>'required')::boolean, false), coalesce((p->>'ask_campaign')::boolean, true), me, now())
  ON CONFLICT (singleton) DO UPDATE SET
    required = coalesce((p->>'required')::boolean, app_sales_source_settings.required),
    ask_campaign = coalesce((p->>'ask_campaign')::boolean, app_sales_source_settings.ask_campaign),
    updated_by = me, updated_at = now();
  RETURN public.app_sales_source_settings();
END $$;

-- ---------------------------------------------------------------- BW-6: the source a named campaign records
-- An exhibition or billboard answer is more precise than an offline campaign's channel: keep the answer.
CREATE OR REPLACE FUNCTION app_private.mkt_source_key(p_touch jsonb, p_answer text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_touch) = 'object' AND p_touch->>'channel' = 'other' AND btrim(coalesce(p_answer, '')) IN ('exhibition', 'billboard')
      THEN 'answer:' || btrim(p_answer)
    WHEN jsonb_typeof(p_touch) = 'object' AND nullif(p_touch->>'channel', '') IS NOT NULL THEN 'channel:' || (p_touch->>'channel')
    WHEN jsonb_typeof(p_touch) = 'object' AND (nullif(p_touch->>'campaign_id', '') IS NOT NULL OR nullif(p_touch->>'meta_campaign_id', '') IS NOT NULL) THEN 'channel:paid_ad'
    WHEN nullif(btrim(p_answer), '') IS NOT NULL THEN 'answer:' || btrim(p_answer)
    ELSE 'not_recorded' END $$;

-- The campaign a hand-added client named.
CREATE OR REPLACE FUNCTION public.app_sales_source_campaign_set(p_client uuid, p_campaign uuid) RETURNS jsonb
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
          r.created_at, 'manual',
          CASE WHEN (SELECT c.kind FROM public.mos_campaigns c WHERE c.id = p_campaign) = 'offline' THEN 'other' ELSE 'paid_ad' END,
          'heard_about_us: ' || coalesce(r.data->>'heard_about_us', ''), me)
  RETURNING * INTO a;
  RETURN jsonb_build_object('ok', true, 'id', a.id);
END $$;

-- ---------------------------------------------------------------- BW-8, BW-13: an approval decides the waiting issue
-- The last step's approval issues it. A change request withdraws it: its numbers are frozen, so nobody can approve the
-- unchanged issue, and whoever prepares the report issues it again once changed (the request and its note stay on it).
CREATE FUNCTION app_private.mkt_report_issue_on_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.subject = 'report' THEN
    IF EXISTS (SELECT 1 FROM public.app_mkt_report_issues i WHERE i.id = NEW.subject_id AND i.status = 'waiting') THEN
      IF NEW.decision = 'changes' THEN
        UPDATE public.app_mkt_report_issues SET status = 'withdrawn', withdrawn_at = now()
         WHERE id = NEW.subject_id AND status = 'waiting';
      ELSIF NEW.decision = 'approved' AND (public.app_mkt_approval_state('report', NEW.subject_id)->>'done')::boolean THEN
        UPDATE public.app_mkt_report_issues SET status = 'issued', issued_by = NEW.decided_by, issued_at = now()
         WHERE id = NEW.subject_id AND status = 'waiting';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.mkt_report_issue_on_approval() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mkt_report_issue_on_approval AFTER INSERT ON public.app_mkt_approvals
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_report_issue_on_approval();

-- ---------------------------------------------------------------- BW-2: an issue says what changes were asked for
CREATE OR REPLACE FUNCTION public.app_mkt_report_issue_get(p_issue uuid) RETURNS jsonb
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
    -- The latest request for changes, which starts a new round: the preparer withdraws and issues again.
    'changes_asked', (SELECT jsonb_build_object('note', a.note, 'at', a.decided_at,
                        'by', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = a.decided_by))
                        FROM public.app_mkt_approvals a WHERE a.subject = 'report' AND a.subject_id = i.id AND a.decision = 'changes'
                       ORDER BY a.decided_at DESC LIMIT 1),
    'can_manage', app_private.is_foundation_administrator() OR app_private.has('marketing', 'performance.reports_manage'));
END $$;

-- ---------------------------------------------------------------- BW-12: journeys date a booking on its signing day
CREATE OR REPLACE FUNCTION app_private.mkt_journeys_compute(p jsonb) RETURNS jsonb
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
           CASE WHEN m.name = 'reservations' THEN app_private.reservation_signed_at(r) END AS signed_at,
           r.data->>'reservation_status' AS status, public.try_timestamptz(r.data->>'sold_at') AS sold_at,
           app_private.commerce_num(r.data->>'agreed_price') AS value
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('visits', 'reservations')),
  picked AS (
    SELECT c.* FROM clients c
     WHERE CASE step
       WHEN 'any' THEN (c.created_at AT TIME ZONE tz)::date BETWEEN d_from AND d_to
       WHEN 'visit' THEN EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.model = 'visits' AND (s.created_at AT TIME ZONE tz)::date BETWEEN d_from AND d_to)
       WHEN 'booking' THEN EXISTS (SELECT 1 FROM steps s WHERE s.client = c.id AND s.signed AND (coalesce(s.signed_at, s.created_at) AT TIME ZONE tz)::date BETWEEN d_from AND d_to)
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

-- ---------------------------------------------------------------- BW-4: the project tab's facts, plan and competition
CREATE OR REPLACE FUNCTION public.app_mkt_project_marketing(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  today date; cid uuid; seen uuid[]; demand jsonb; sources jsonb; campaigns jsonb; results jsonb; can_results boolean;
  can_facts boolean; can_plans boolean; can_market boolean; facts jsonb; plan jsonb; competition jsonb;
  plan_read boolean := false; competition_read boolean := false;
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
  END IF;

  can_facts := app_private.is_foundation_administrator() OR app_private.has('marketing', 'facts.view');
  can_plans := app_private.is_foundation_administrator() OR app_private.has('marketing', 'plans.view');
  can_market := app_private.is_foundation_administrator() OR app_private.has('marketing', 'market_watch.competitors_view');
  -- The facts marketing quotes, live from the project, and whether a person approved them as they stand.
  IF can_facts THEN
    SELECT jsonb_build_object('quotable', l.live->'quotable', 'counts', l.live->'counts',
             'approved_version', f.version, 'approved_at', f.approved_at,
             'current', f.fingerprint IS NOT NULL AND f.fingerprint = app_private.mw_fingerprint(l.live))
      INTO facts
      FROM (SELECT app_private.mw_facts_live(p_project) AS live) l
      LEFT JOIN LATERAL (SELECT x.version, x.approved_at, x.fingerprint FROM public.app_marketing_facts x
                          WHERE x.project_id = p_project ORDER BY x.version DESC LIMIT 1) f ON true;
  END IF;
  -- The plan and the competitor comparison come from their own areas when those are installed (each checks its own
  -- access and answers null when it has nothing); a failure there never stops this tab. `read` says whether the area
  -- answered, so the tab never says «no plan» when it could not tell (N-3).
  IF can_plans AND to_regprocedure('public.app_mkt_project_plan_brief(uuid)') IS NOT NULL THEN
    BEGIN EXECUTE 'SELECT public.app_mkt_project_plan_brief($1)' INTO plan USING p_project; plan_read := true;
    EXCEPTION WHEN OTHERS THEN plan := NULL; END;
  END IF;
  IF can_market AND to_regprocedure('public.app_mkt_project_competition_brief(uuid)') IS NOT NULL THEN
    BEGIN EXECUTE 'SELECT public.app_mkt_project_competition_brief($1)' INTO competition USING p_project; competition_read := true;
    EXCEPTION WHEN OTHERS THEN competition := NULL; END;
  END IF;

  RETURN jsonb_build_object('project_id', p_project, 'visible', true,
    'name', (SELECT r.data->>'project_name' FROM public.records r WHERE r.id = p_project),
    'client', (SELECT app_private.mkt_client_json(k) FROM public.app_mkt_clients k WHERE k.id = cid),
    'publishing', (SELECT jsonb_build_object('publish_as', mp.publish_as) FROM public.app_mkt_projects mp WHERE mp.project_id = p_project),
    'demand', jsonb_build_object('months', demand, 'sources_90_days', sources),
    'campaigns', campaigns,
    'results', CASE WHEN can_results THEN jsonb_build_object('last_90_days', results) END,
    'facts', facts, 'plan', plan, 'competition', competition,
    'read', jsonb_build_object('plan', plan_read, 'competition', competition_read),
    'can', jsonb_build_object('results', can_results, 'facts', can_facts, 'plans', can_plans, 'market', can_market,
      'campaigns', app_private.is_foundation_administrator() OR app_private.has('marketing', 'campaigns.view')));
END $$;
