-- Marketing Plans and Home, second batch (docs/marketing/plans.md, docs/marketing/home.md).
-- 1. The agent's log filters by project as well as by client.
-- 2. «خطة جديدة» offers only the chosen client's projects: app_mkt_plan_client_projects says which of the projects the
--    browser knows belong to a client. Access is unchanged: the same keys as before, no new permission.

-- ---------------------------------------------------------------- the agent's log, by project
-- Adding a parameter makes a new function, so the old one goes; callers name their arguments, so the old call shape
-- (client, area, before, limit) still works against the new one.
DROP FUNCTION IF EXISTS public.app_mkt_agent_log_list(uuid, text, timestamptz, integer);
CREATE FUNCTION public.app_mkt_agent_log_list(p_client uuid DEFAULT NULL, p_area text DEFAULT NULL, p_before timestamptz DEFAULT NULL,
                                              p_limit integer DEFAULT 30, p_project uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE seen uuid[]; lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
BEGIN
  PERFORM app_private.mkt_require('agent_log.view');
  seen := app_private.mkt_visible_clients();
  IF p_client IS NOT NULL THEN PERFORM app_private.mkt_require_client(p_client); seen := ARRAY[p_client]; END IF;
  RETURN jsonb_build_object('entries', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'at') DESC) FROM (
      SELECT to_jsonb(l) || jsonb_build_object('project_name', app_private.mkt_plan_project_name(l.project_id),
               'request_status', (SELECT r.status FROM public.app_mkt_approval_requests r WHERE r.id = l.request_id)) AS x
        FROM public.app_mkt_agent_log l
       WHERE l.mkt_client_id = ANY (seen) AND (p_area IS NULL OR l.area = p_area) AND (p_before IS NULL OR l.at < p_before)
         AND (p_project IS NULL OR l.project_id = p_project)
       ORDER BY l.at DESC LIMIT lim) z), '[]'::jsonb),
    'since_yesterday', (SELECT count(*) FROM public.app_mkt_agent_log l WHERE l.mkt_client_id = ANY (seen)
                          AND (p_project IS NULL OR l.project_id = p_project)
                          AND l.at >= ((date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') - interval '1 day') AT TIME ZONE 'Asia/Riyadh')));
END $$;

-- ---------------------------------------------------------------- a client's projects, for a new plan
-- Of the given projects, those that belong to the client (a project with no choice saved belongs to the company's own
-- client). Needs plans.view and sight of that client. Only projects of clients the caller can see are answered for, so
-- it never tells whether an id belongs to a client hidden from them; anything that is not a project id is skipped.
CREATE FUNCTION public.app_mkt_plan_client_projects(p_client uuid, p_projects jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.mkt_require('plans.view');
  IF p_client IS NULL THEN RETURN coalesce(p_projects, '[]'::jsonb); END IF;
  PERFORM app_private.mkt_require_client(p_client);
  RETURN coalesce((SELECT jsonb_agg(u.p ORDER BY u.ord) FROM jsonb_array_elements_text(coalesce(p_projects, '[]'::jsonb)) WITH ORDINALITY AS u(p, ord)
                    WHERE u.p ~ '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$'
                      AND EXISTS (SELECT 1 FROM app_private.mkt_market_our_projects(app_private.mkt_visible_clients()) o
                                   WHERE o.id = u.p::uuid AND o.client_id = p_client)), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.app_mkt_agent_log_list(uuid, text, timestamptz, integer, uuid),
  public.app_mkt_plan_client_projects(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_agent_log_list(uuid, text, timestamptz, integer, uuid),
  public.app_mkt_plan_client_projects(uuid, jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
