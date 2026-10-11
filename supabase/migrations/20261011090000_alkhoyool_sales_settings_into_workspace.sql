-- Sales settings move into Settings → Team → Workspaces → Sales (owner request,
-- 2026-10-11). The legacy Sales → Sales Settings page is removed; what only it
-- edited moves into the Sales workspace:
--   • per person: takes new leads (available) and project teams → Members,
--     saved with alk_sales_routing_save('member_routing_save');
--   • project interest signals, unknown project and whether cancelled tasks
--     count towards the day → General, saved with 'interest_save'.
-- The legacy save rewrote workspace membership and per-person capacity through
-- the alk_sales_agent_sync trigger (and removing a person there removed them
-- from the workspace). The trigger is dropped and the legacy save refuses.
-- alk_sales_agents keeps only what routing reads: available and project_ids
-- (role and daily_limit are retired; Roles and Capacity decide those).
BEGIN;

DROP TRIGGER IF EXISTS alk_sales_agent_sync ON public.alk_sales_agents;
DROP FUNCTION IF EXISTS alkhoyool_private.sales_agent_sync();
COMMENT ON COLUMN public.alk_sales_agents.daily_limit IS 'Retired: daily capacity lives in the Sales workspace (Capacity). Not read by routing.';
COMMENT ON TABLE public.alk_sales_agents IS 'Per-person Sales routing: available (takes new leads) and project_ids (project teams). Edited in Workspaces → Sales → Members.';

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_settings_save(p_config jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Sales settings moved to Settings → Team → Workspaces → Sales' USING ERRCODE = '0A000';
END $$;

-- What the Sales workspace screens show: routing per active member, the
-- project interest signals and the two routing rules.
CREATE FUNCTION public.alk_sales_routing_workspace(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; pol jsonb;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace;
  IF w.id IS NULL OR w.kind <> 'sales' THEN RAISE EXCEPTION 'Unknown Sales workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.can_configure(w.id) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  pol := alkhoyool_private.sales_policy_normalize(coalesce((SELECT config FROM public.alk_sales_policy WHERE id), '{}'::jsonb), false);
  RETURN jsonb_build_object(
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'available', coalesce(a.available, true),
        'project_ids', to_jsonb(coalesce(a.project_ids, '{}'::uuid[]))) ORDER BY m.user_id)
      FROM public.alk_workspace_members m LEFT JOIN public.alk_sales_agents a ON a.user_id = m.user_id
      WHERE m.workspace_id = w.id AND m.status = 'active'), '[]'::jsonb),
    'mappings', coalesce((SELECT jsonb_agg(jsonb_build_object('signal', x.signal, 'value', x.value, 'project_id', x.project_id) ORDER BY x.signal, x.value)
      FROM public.alk_sales_project_mappings x), '[]'::jsonb),
    'policy', jsonb_build_object('unknown_project', pol->'unknown_project', 'cancelled_tasks_count', pol->'cancelled_tasks_count'),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name, p.id) FROM (
        SELECT r.id, coalesce(nullif(r.data->>'project_name', ''), nullif(r.data->>'name_ar', ''), nullif(r.data->>'name_en', ''), r.id::text) AS name
        FROM public.records r JOIN public.models mo ON mo.id = r.model_id WHERE mo.name = 'all_projects') p), '[]'::jsonb));
END $$;

CREATE FUNCTION public.alk_sales_routing_save(p_workspace uuid, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); uid uuid; pid text; ids uuid[]; x jsonb; pol jsonb; prev jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace FOR UPDATE;
  IF w.id IS NULL OR w.kind <> 'sales' THEN RAISE EXCEPTION 'Unknown Sales workspace' USING ERRCODE = 'P0002'; END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);

  IF p_action = 'member_routing_save' THEN
    -- {user_id, available, project_ids:[record ids of all_projects / our_projects]}
    PERFORM alkhoyool_private.require(w.id, 'workspace.members.manage');
    uid := nullif(p_payload->>'user_id', '')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'Not an active member of this workspace'; END IF;
    IF jsonb_typeof(p_payload->'available') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'available must be true or false'; END IF;
    IF jsonb_typeof(coalesce(p_payload->'project_ids', '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'project_ids must be a list'; END IF;
    FOR pid IN SELECT jsonb_array_elements_text(coalesce(p_payload->'project_ids', '[]'::jsonb)) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models mo ON mo.id = r.model_id
          WHERE r.id::text = pid AND mo.name IN ('all_projects', 'our_projects')) THEN RAISE EXCEPTION 'Unknown project'; END IF;
    END LOOP;
    ids := ARRAY(SELECT DISTINCT alkhoyool_private.sales_project_id(v)::uuid FROM jsonb_array_elements_text(coalesce(p_payload->'project_ids', '[]'::jsonb)) v);
    SELECT to_jsonb(a) - 'role' - 'daily_limit' INTO prev FROM public.alk_sales_agents a WHERE a.user_id = uid;
    INSERT INTO public.alk_sales_agents(user_id, role, available, project_ids) VALUES (uid, 'agent', (p_payload->>'available')::boolean, ids)
    ON CONFLICT (user_id) DO UPDATE SET available = excluded.available, project_ids = excluded.project_ids;
    p_payload := jsonb_build_object('user_id', uid, 'available', (p_payload->>'available')::boolean, 'project_ids', to_jsonb(ids), 'previous', prev);

  ELSIF p_action = 'interest_save' THEN
    -- {mappings:[{signal form|campaign|ad, value, project_id}], unknown_project any_available|manager_queue, cancelled_tasks_count}
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    IF jsonb_typeof(coalesce(p_payload->'mappings', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_payload->'mappings', '[]'::jsonb)) > 500 THEN
      RAISE EXCEPTION 'mappings must be a list of at most 500'; END IF;
    FOR x IN SELECT value FROM jsonb_array_elements(coalesce(p_payload->'mappings', '[]'::jsonb)) LOOP
      IF coalesce(x->>'signal', '') NOT IN ('form', 'campaign', 'ad') THEN RAISE EXCEPTION 'A signal is form, campaign or ad'; END IF;
      IF length(trim(coalesce(x->>'value', ''))) = 0 THEN RAISE EXCEPTION 'Each signal needs its form, campaign or ad ID'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models mo ON mo.id = r.model_id
          WHERE r.id::text = x->>'project_id' AND mo.name IN ('all_projects', 'our_projects')) THEN RAISE EXCEPTION 'Each signal needs a project'; END IF;
    END LOOP;
    prev := jsonb_build_object('mappings', coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM public.alk_sales_project_mappings m), '[]'::jsonb));
    DELETE FROM public.alk_sales_project_mappings WHERE true;
    INSERT INTO public.alk_sales_project_mappings(signal, value, project_id)
    SELECT DISTINCT e.value->>'signal', trim(e.value->>'value'), alkhoyool_private.sales_project_id(e.value->>'project_id')::uuid
    FROM jsonb_array_elements(coalesce(p_payload->'mappings', '[]'::jsonb)) e
    ON CONFLICT DO NOTHING;
    SELECT config INTO pol FROM public.alk_sales_policy WHERE id;
    pol := alkhoyool_private.sales_policy_normalize(coalesce(pol, '{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object('unknown_project', p_payload->'unknown_project', 'cancelled_tasks_count', p_payload->'cancelled_tasks_count')), false);
    UPDATE public.alk_sales_policy SET config = pol WHERE id;
    p_payload := p_payload || jsonb_build_object('previous', prev);

  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action;
  END IF;

  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, w.id, p_action, p_payload);
  RETURN public.alk_sales_routing_workspace(w.id);
END $$;

REVOKE ALL ON FUNCTION public.alk_sales_routing_workspace(uuid), public.alk_sales_routing_save(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_sales_routing_workspace(uuid), public.alk_sales_routing_save(uuid, text, jsonb) TO authenticated;

COMMIT;
