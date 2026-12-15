-- Marketing «النتائج»: a project's «التسويق» tab opens for marketing people too (docs/marketing/results.md).
-- Coordinator decision, 15 Dec (owner may reverse): a marketing manager who cannot see the Marketing tab on a project is
-- backwards. Roles belong to one workspace, so Marketing gets its own key for the tab, seeded to the Marketing roles that
-- hold the Results view (performance.funnel_view); Projects & Inventory keeps projects.marketing_view for its editors.
-- Each part inside the tab still needs its own Marketing key (results, facts, plans, market, campaigns).
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort, module) VALUES
  ('performance.project_tab_view', 'marketing', false, false, 'See the Marketing tab on a project''s page in Projects & Inventory',
   'عرض تبويب التسويق في صفحة المشروع ضمن المشاريع والمخزون', 38, 'marketing')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'performance.project_tab_view', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE rp.permission_key = 'performance.funnel_view' AND rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.app_mkt_project_marketing(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  today date; cid uuid; seen uuid[]; demand jsonb; sources jsonb; campaigns jsonb; results jsonb; can_results boolean;
  can_facts boolean; can_plans boolean; can_market boolean; facts jsonb; plan jsonb; competition jsonb;
  plan_read boolean := false; competition_read boolean := false;
BEGIN
  -- Opened from Projects & Inventory (projects.marketing_view) or from Marketing (performance.project_tab_view): the tab
  -- is for marketing people as much as for the project's editors (coordinator, 15 Dec).
  IF me IS NULL OR NOT (app_private.is_foundation_administrator() OR app_private.has('inventory', 'projects.marketing_view')
                        OR app_private.has('marketing', 'performance.project_tab_view')) THEN
    RAISE EXCEPTION 'permission_required: projects.marketing_view or performance.project_tab_view' USING ERRCODE = 'WS403';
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

COMMIT;
