-- My Work needs policy, not every historic allocation. The Overview needs
-- today's workload and canonical workspace capacity, not retired agent roles.
BEGIN;

CREATE OR REPLACE FUNCTION app_private.sales_policy_read()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
  IF NOT app_private.sales_member() THEN
    RAISE EXCEPTION 'Sales membership required' USING ERRCODE='42501';
  END IF;
  RETURN (SELECT config FROM public.app_sales_policy WHERE id=true);
END $$;

CREATE OR REPLACE FUNCTION public.app_sales_policy_read()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,app_private,pg_temp AS $$
  SELECT app_private.sales_policy_read()
$$;

CREATE OR REPLACE FUNCTION app_private.sales_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE
  manager boolean;
  actor uuid;
  workspace uuid;
  followup_type uuid;
  today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
BEGIN
  IF NOT app_private.sales_member() THEN
    RAISE EXCEPTION 'Sales membership required' USING ERRCODE='42501';
  END IF;
  -- Evaluate actor/manager once, rather than repeating permission joins for
  -- every historical allocation. No authorization rule is weakened.
  manager := app_private.sales_manager();
  actor := app_private.sales_actor();
  workspace := app_private.workspace_of_kind('sales');
  SELECT id INTO followup_type FROM public.app_task_types
    WHERE workspace_id=workspace AND key='followup' AND active LIMIT 1;

  RETURN jsonb_build_object(
    'is_manager',manager,
    'policy',(SELECT config FROM public.app_sales_policy WHERE id=true),
    -- Compatibility fields for older clients. Current workload UI reads the
    -- canonical projection below and never interprets these retired fields.
    'agents',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb)
      FROM public.app_sales_agents a WHERE manager OR a.user_id=actor),
    'mappings',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]'::jsonb)
      FROM public.app_sales_project_mappings m),
    'allocations',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb)
      FROM public.app_sales_allocations a
      WHERE a.working_day=today AND (manager OR a.agent_id=actor)),
    'working_day',today,
    'workload_agents',(SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id',m.user_id,
      'available',coalesce(a.available,true),
      'capacity_per_day',app_private.ws_capacity(workspace,m.user_id,followup_type)
    ) ORDER BY m.user_id),'[]'::jsonb)
      FROM public.app_workspace_members m
      JOIN public.users u ON u.id=m.user_id AND u.is_active
      LEFT JOIN public.app_sales_agents a ON a.user_id=m.user_id
      WHERE m.workspace_id=workspace AND m.status='active'
        AND (manager OR m.user_id=actor)
        AND app_private.sales_routable(m.user_id))
  );
END $$;

REVOKE ALL ON FUNCTION app_private.sales_policy_read(),public.app_sales_policy_read()
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.sales_policy_read(),public.app_sales_policy_read()
  TO authenticated;
COMMIT;
