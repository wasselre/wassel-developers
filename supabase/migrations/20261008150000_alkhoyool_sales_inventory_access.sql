-- Sales and Projects & Inventory on the workspace access model (phase 4).
-- * Sales agents and their daily limits live in the Sales workspace: the
--   legacy alk_sales_agents rows (still written by the Sales settings page)
--   sync into membership, roles and a personal capacity override. Availability
--   and project routing stay on alk_sales_agents.
-- * Follow-ups are a Sales task type; whoever holds a role responsible for it
--   is routed work, limited by workspace capacity. The routing tiers are
--   unchanged.
-- * Who sees which clients, follow-ups and conversations follows the role's
--   visibility (own / team / all) instead of the agent/manager split.
-- * Inventory and reservation entry points also accept the matching workspace
--   permissions; the administrator check itself is never narrowed.
BEGIN;

-- ---------------------------------------------------------------- task type
DO $seed$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); tt uuid;
BEGIN
  INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
  VALUES (ws, 'followup', 'Follow-up', 'متابعة', 'work', 1, 'days', 1)
  ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tt;
  IF tt IS NOT NULL THEN
    INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
    SELECT tt, r.id FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key = 'agent';
  END IF;
END $seed$;

-- Daily limit for a person and task type in any workspace (NULL = no limit).
CREATE FUNCTION alkhoyool_private.ws_capacity(p_workspace uuid, p_user uuid, p_task_type uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH roles AS (SELECT mr.role_id FROM public.alk_workspace_members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
    WHERE m.workspace_id = p_workspace AND m.user_id = p_user AND m.status = 'active')
  SELECT coalesce(
    (SELECT c.per_day FROM public.alk_capacity c WHERE c.workspace_id = p_workspace AND c.user_id = p_user AND c.task_type_id = p_task_type),
    (SELECT c.per_day FROM public.alk_capacity c WHERE c.workspace_id = p_workspace AND c.user_id = p_user AND c.task_type_id IS NULL),
    (SELECT max(c.per_day) FROM public.alk_capacity c WHERE c.workspace_id = p_workspace AND c.role_id IN (SELECT role_id FROM roles) AND c.task_type_id = p_task_type),
    (SELECT max(c.per_day) FROM public.alk_capacity c WHERE c.workspace_id = p_workspace AND c.role_id IN (SELECT role_id FROM roles) AND c.task_type_id IS NULL))
$$;

-- ---------------------------------------------------------------- legacy agent sync
CREATE FUNCTION alkhoyool_private.sales_agent_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); mid uuid; legacy_roles uuid[]; rid uuid; uid uuid;
BEGIN
  uid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  SELECT array_agg(id) INTO legacy_roles FROM public.alk_workspace_roles WHERE workspace_id = ws AND key IN ('agent','manager');
  IF TG_OP = 'DELETE' THEN
    UPDATE public.alk_workspace_members SET status = 'removed', updated_at = now() WHERE workspace_id = ws AND user_id = uid RETURNING id INTO mid;
    DELETE FROM public.alk_workspace_member_roles WHERE member_id = mid;
    DELETE FROM public.alk_capacity WHERE workspace_id = ws AND user_id = uid AND task_type_id IS NULL;
    RETURN OLD;
  END IF;
  INSERT INTO public.alk_workspace_members(workspace_id, user_id, status) VALUES (ws, uid, 'active')
  ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = 'active', updated_at = now() RETURNING id INTO mid;
  -- The legacy page only knows agent/manager; other workspace roles are kept.
  DELETE FROM public.alk_workspace_member_roles WHERE member_id = mid AND role_id = ANY(legacy_roles);
  SELECT id INTO rid FROM public.alk_workspace_roles WHERE workspace_id = ws AND key = NEW.role;
  IF rid IS NOT NULL THEN INSERT INTO public.alk_workspace_member_roles(member_id, role_id) VALUES (mid, rid) ON CONFLICT DO NOTHING; END IF;
  DELETE FROM public.alk_capacity WHERE workspace_id = ws AND user_id = uid AND task_type_id IS NULL;
  INSERT INTO public.alk_capacity(workspace_id, user_id, task_type_id, per_day) VALUES (ws, uid, NULL, NEW.daily_limit);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_agent_sync() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER alk_sales_agent_sync AFTER INSERT OR UPDATE OR DELETE ON public.alk_sales_agents
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.sales_agent_sync();
-- Backfill everyone already on the Sales team.
UPDATE public.alk_sales_agents SET role = role;

-- ---------------------------------------------------------------- who is routed work
-- Active Sales members holding a role responsible for follow-ups.
CREATE FUNCTION alkhoyool_private.sales_routable(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.alk_workspace_members m
  JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
  JOIN public.alk_task_type_roles ttr ON ttr.role_id = mr.role_id
  JOIN public.alk_task_types tt ON tt.id = ttr.task_type_id AND tt.key = 'followup' AND tt.active
  JOIN public.users u ON u.id = m.user_id AND u.is_active
  WHERE m.workspace_id = alkhoyool_private.workspace_of_kind('sales') AND m.user_id = p_user AND m.status = 'active') $$;

-- ---------------------------------------------------------------- access
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_manager() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT alkhoyool_private.is_foundation_administrator()
  OR alkhoyool_private.has('sales','workspace.settings.manage')
  OR EXISTS(SELECT 1 FROM public.alk_sales_agents WHERE user_id=alkhoyool_private.sales_actor() AND role='manager') $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT alkhoyool_private.is_foundation_administrator()
  OR alkhoyool_private.is_workspace_participant(alkhoyool_private.workspace_of_kind('sales'))
  OR EXISTS(SELECT 1 FROM public.alk_sales_agents WHERE user_id=alkhoyool_private.sales_actor()) $$;

-- A client is visible under a permission's visibility: all; the owner is me
-- (own) or in my team (team); or there is open follow-up work on the client
-- assigned to me (or my team).
CREATE FUNCTION alkhoyool_private.sales_client_scope(p_client uuid, p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE s text := alkhoyool_private.can('sales', p_key); me text := alkhoyool_private.sales_actor()::text; owner text; people text[];
BEGIN
 IF alkhoyool_private.is_foundation_administrator() OR s = 'all' THEN RETURN true; END IF;
 IF s = 'none' OR me IS NULL THEN RETURN false; END IF;
 people := CASE WHEN s = 'team' THEN ARRAY(SELECT x::text FROM alkhoyool_private.team_user_ids(alkhoyool_private.workspace_of_kind('sales')) x) ELSE ARRAY[me] END;
 SELECT alkhoyool_private.sales_id(c.data->'client_owner') INTO owner FROM public.records c WHERE c.id = p_client;
 IF owner = ANY(people) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM public.records t JOIN public.models m ON m.id=t.model_id WHERE m.name='followups'
   AND alkhoyool_private.sales_id(t.data->'client_id')=p_client::text AND alkhoyool_private.sales_id(t.data->'sales_rep')=ANY(people)
   AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress'));
END $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_client_access(p_client uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
 SELECT alkhoyool_private.sales_member() AND alkhoyool_private.sales_client_scope(p_client, 'clients.view') $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_record_access(p_model uuid,p_id uuid,p_data jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE n text; cid text; rep text;
BEGIN
 SELECT name INTO n FROM models WHERE id=p_model;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats','our_projects','all_projects','project_details','units','regions','cities','districts','countries') THEN RETURN false; END IF;
 IF alkhoyool_private.is_foundation_administrator() THEN RETURN true; END IF;
 IF NOT alkhoyool_private.sales_member() THEN RETURN false; END IF;
 IF n IN ('our_projects','all_projects','project_details','units','regions','cities','districts','countries') THEN RETURN true; END IF;
 IF n='clients' THEN RETURN alkhoyool_private.sales_client_scope(p_id,'clients.view'); END IF;
 IF n='followups' THEN
   rep:=nullif(alkhoyool_private.sales_id(p_data->'sales_rep'),'');
   -- Unassigned work is visible to whoever can assign it.
   IF rep IS NULL THEN RETURN alkhoyool_private.has('sales','followups.assign'); END IF;
   RETURN alkhoyool_private.sees('sales','followups.view',rep::uuid);
 END IF;
 cid:=alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN p_data->'client_link' ELSE p_data->'client_id' END);
 IF cid IS NULL THEN RETURN false; END IF;
 RETURN alkhoyool_private.sales_client_scope(cid::uuid, CASE WHEN n IN ('phone_calls','chats') THEN 'conversations.view' ELSE 'clients.view' END);
END $$;

-- ---------------------------------------------------------------- routing
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_allocate(p_task uuid,p_client uuid,p_due timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE day date; c jsonb; owner_id text; project_id text; picked uuid; why text; existing public.alk_sales_allocations%ROWTYPE;
  ws uuid := alkhoyool_private.workspace_of_kind('sales'); followup uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 day:=(p_due AT TIME ZONE 'Asia/Riyadh')::date;
 -- Serialize selection and insertion for this working day. Count and allocate
 -- under the SAME transaction lock; parallel leads cannot overbook a threshold.
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-day:'||day::text,0));
 SELECT * INTO existing FROM alk_sales_allocations WHERE task_id=p_task;
 IF FOUND THEN RETURN jsonb_build_object('sales_rep',existing.agent_id,'allocation_day',existing.working_day,'routing_reason',existing.reason); END IF;
 SELECT id INTO followup FROM alk_task_types WHERE workspace_id=ws AND key='followup';
 SELECT data INTO c FROM records WHERE id=p_client FOR UPDATE;
 owner_id:=alkhoyool_private.sales_id(c->'client_owner'); project_id:=nullif(c->>'main_project_id','');
 -- Routable people come from the Sales workspace; availability and project
 -- routing from alk_sales_agents; daily limits from workspace capacity.
 WITH agents AS (
 SELECT m.user_id, coalesce(a.available,true) AS available, coalesce(a.project_ids,'{}'::uuid[]) AS project_ids,
   coalesce(alkhoyool_private.ws_capacity(ws,m.user_id,followup),100000) AS daily_limit
 FROM alk_workspace_members m LEFT JOIN alk_sales_agents a ON a.user_id=m.user_id
 WHERE m.workspace_id=ws AND m.status='active' AND alkhoyool_private.sales_routable(m.user_id)
 ), loads AS (
 SELECT a.*, (SELECT count(*) FROM alk_sales_allocations l JOIN records t ON t.id=l.task_id
 WHERE l.agent_id=a.user_id AND l.working_day=day AND
 ((SELECT (config->>'cancelled_tasks_count')::boolean FROM alk_sales_policy) OR coalesce(t.data->>'followup_status','open')<>'cancelled')) AS load
 FROM agents a WHERE a.available
 ), ranked AS (
 SELECT *,CASE
 WHEN load<daily_limit AND user_id::text=owner_id AND coalesce((c->>'routing_project_changed')::boolean,false)=false THEN 1
 WHEN load<daily_limit AND project_id IS NOT NULL AND project_id::uuid=ANY(project_ids) THEN 2
 WHEN load<daily_limit THEN 3 ELSE 4 END tier FROM loads)
 SELECT user_id,CASE tier WHEN 1 THEN 'owner' WHEN 2 THEN 'project' WHEN 3 THEN 'overflow' ELSE 'everyone_full' END
 INTO picked,why FROM ranked ORDER BY tier,load,user_id LIMIT 1;
 IF project_id IS NULL AND (SELECT config->>'unknown_project' FROM alk_sales_policy)='manager_queue' THEN picked:=NULL; why:='unknown_project'; END IF;
 IF EXISTS(SELECT 1 FROM records t WHERE t.id=p_task AND t.data->>'initial_contact_satisfied'='true'
     AND nullif(t.data->>'handled_by','') IS NOT NULL AND alkhoyool_private.sales_routable((t.data->>'handled_by')::uuid)) THEN
 SELECT (data->>'handled_by')::uuid INTO picked FROM records WHERE id=p_task;why:='answered_inbound'; END IF;
 why:=coalesce(why,'no_available_agent');
 INSERT INTO alk_sales_allocations(task_id,agent_id,working_day,reason,project_id) VALUES(p_task,picked,day,why,project_id::uuid);
 IF picked IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('routing_project_changed',false,'last_routed_project_id',project_id) WHERE id=p_client; END IF;
 IF owner_id IS NULL AND picked IS NOT NULL THEN
 UPDATE records SET data=data||jsonb_build_object('client_owner',picked,'ownership_project_id',project_id) WHERE id=p_client;
 END IF;
 RETURN jsonb_build_object('sales_rep',picked,'allocation_day',day,'routing_reason',why,'coverage',owner_id IS NOT NULL AND owner_id IS DISTINCT FROM picked::text);
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.ws_capacity(uuid,uuid,uuid)','alkhoyool_private.sales_routable(uuid)','alkhoyool_private.sales_client_scope(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $grants$;

-- ---------------------------------------------------------------- inventory & reservations
-- Widen each administrator-only entry check with the workspace permission for
-- that action. The administrator check stays first and unchanged.
DO $widen$
DECLARE r record; d text; guard text := 'IF NOT alkhoyool_private.is_foundation_administrator() THEN';
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('alkhoyool_private','inventory_action', 'alkhoyool_private.is_foundation_administrator() OR (p_action=''settings'' AND alkhoyool_private.has(''inventory'',''prices.edit'')) OR (p_action IN (''block'',''unblock'') AND alkhoyool_private.has(''inventory'',''projects.edit'')) OR (p_action NOT IN (''settings'',''block'',''unblock'') AND (alkhoyool_private.has(''sales'',''reservations.manage'') OR alkhoyool_private.has(''inventory'',''projects.edit'')))'),
    ('public','alkhoyool_inventory_snapshot', 'alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has(''inventory'',''projects.view'') OR alkhoyool_private.has(''sales'',''reservations.manage'')'),
    ('alkhoyool_private','inventory_attach_document', 'alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has(''sales'',''reservations.manage'')')
  ) v(nsp, fn, expr) LOOP
    FOR d IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = r.nsp AND p.proname = r.fn LOOP
      IF position(guard IN d) = 0 THEN RAISE EXCEPTION 'Entry check not found in %.%', r.nsp, r.fn; END IF;
      EXECUTE replace(d, guard, 'IF NOT (' || r.expr || ') THEN');
    END LOOP;
  END LOOP;
  -- Reservation generation and entry controls: every administrator check in
  -- these functions also accepts reservations.manage.
  FOR d IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public','alkhoyool_private') AND (p.proname LIKE '%reservation%') AND pg_get_functiondef(p.oid) LIKE '%' || guard || '%' LOOP
    EXECUTE replace(d, guard, 'IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has(''sales'',''reservations.manage'')) THEN');
  END LOOP;
END $widen$;

NOTIFY pgrst, 'reload schema';
COMMIT;
