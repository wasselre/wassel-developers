-- Sales V1 S7, final-review fixes (test company review at 44002e31, 2026-11-16).
--
-- 1. BW-S7-2: mos_client_acquisition checked the legacy profile helper wassell_can_view_record, so everyday
--    workspace roles got MOS:ACQUISITION_FORBIDDEN on a client they can open. It now asks the clients record
--    type's own grant (app_private.record_allowed, as row security and the S1 chat functions do). The rest of
--    the body is the live definition (md5 of pg_get_functiondef checked on the test company before writing).
-- 2. BW-S7-3 (default chosen for the owner, reversible in Sales settings): a client a person enters by hand
--    (creation_source 'manual', a signed-in person, not a nested engine insert) stays theirs. New Sales policy
--    setting creator_keeps_client (default true), saved with the other routing rules (interest_save,
--    workspace.settings.manage). Imports and intake never carry creation_source 'manual', so they route as
--    before. With the setting off the client is routed as before.
-- 3. Routing never gives a task to someone who cannot see its client: every routed person, the engine-named
--    person, the person who answered and an absence cover must hold the clients record type's view key at
--    some scope (own scope then sees the client through the task, as sales_client_scope does).
-- 4. A task that belongs to an appointment (its reminders, its milestone tasks) goes to the appointment's rep,
--    or else to the client's owner, when that person can take it; otherwise routing picks as before.
-- 5. app_sales_new_client_owner: who will own a client the person is about to add (the form's «سيكون المسؤول»).
--    sales_allocate_pick's choice moves unchanged into sales_allocate_pick_data (client data in, reads only)
--    so the preview asks the same rule as allocation.
-- 6. BW-S7-9: files.ai_review only opens the files library now that File AI has no review step (S5): its
--    labels say so. Label only; no grant changes.
-- Backward compatible: functions replaced with the same signatures, one new function pair, one new trigger,
-- one new policy key with its default. No company data.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- 1. acquisition timeline
CREATE OR REPLACE FUNCTION public.mos_client_acquisition(p_client_record_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_rec public.records%ROWTYPE;
  v_out jsonb;
BEGIN
  SELECT * INTO v_rec FROM public.records WHERE id = p_client_record_id;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  IF app_private.record_allowed('view', 'clients', v_rec.id, v_rec.data, v_rec.created_by_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'MOS:ACQUISITION_FORBIDDEN — not permitted to view this client' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.occurred_at), '[]'::jsonb)
    INTO v_out
  FROM (
    SELECT
      e.id,
      e.occurred_at,
      e.touch_type,
      e.channel,
      e.source,
      e.note,
      ex.platform                                   AS platform,
      e.ad_id,
      ad.label                                      AS ad_name,
      s.name                                        AS ad_set_name,
      COALESCE(e.execution_id, ad.execution_id)     AS execution_id,
      ex.label                                      AS execution_label,
      COALESCE(e.campaign_id, ex.campaign_id)       AS campaign_id,
      c.name                                        AS campaign_name,
      c.offer                                       AS offer,
      COALESCE(c.project_id, NULLIF(c.project_ids->>0,'')::uuid) AS project_id,
      pr.data->>'project_name'                      AS project_name,
      COALESCE(ad.content_id, ex.content_id)        AS content_id,
      co.title                                      AS content_title
    FROM public.client_attributions_effective e
    LEFT JOIN public.mos_execution_ads       ad ON ad.id = e.ad_id
    LEFT JOIN public.mos_ad_sets             s  ON s.id  = ad.ad_set_id
    LEFT JOIN public.mos_campaign_executions ex ON ex.id = COALESCE(e.execution_id, ad.execution_id)
    LEFT JOIN public.mos_campaigns           c  ON c.id  = COALESCE(e.campaign_id, ex.campaign_id)
    LEFT JOIN public.mos_content             co ON co.id = COALESCE(ad.content_id, ex.content_id)
    LEFT JOIN public.unified_records         pr ON pr.id = COALESCE(c.project_id, NULLIF(c.project_ids->>0,'')::uuid)
    WHERE e.client_record_id = p_client_record_id
  ) t;

  RETURN v_out;
END; $function$;
REVOKE ALL ON FUNCTION public.mos_client_acquisition(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mos_client_acquisition(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------- 2. the setting
CREATE OR REPLACE FUNCTION app_private.sales_policy_normalize(p jsonb, p_check_types boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  defaults jsonb := '{"hot_lead_minutes":5,"whatsapp_wait_hours":24,"whatsapp_escalation_days":5,"after_visit_attempt_cap":3,"no_show_hours":24,
    "no_show_grace_minutes":120,
    "unknown_project":"any_available","cancelled_tasks_count":true,"creator_keeps_client":true,
    "default_contact_time":"10:00",
    "live_response_types":["missed_call_callback","appointment_booking_call","evening_intro_call"],"live_response_new_only":["appointment_booking_call"],
    "backstop_enabled":true,"backstop_grace_minutes":60,"backstop_followup_type":"whatsapp_follow_up","backstop_no_show_type":"no_show_recovery_call","backstop_max_per_tick":25,
    "overdue_notify_enabled":true,"overdue_notify_assignee_minutes":30,"overdue_escalate_minutes":240,"overdue_max_per_tick":100,
    "coverage_by_role":{"customer_service":"customer_service"},"default_coverage":"sales"}'::jsonb;
  ranges jsonb := '{"hot_lead_minutes":[1,120],"whatsapp_wait_hours":[1,168],"whatsapp_escalation_days":[2,30],"after_visit_attempt_cap":[1,20],
    "no_show_hours":[1,168],"no_show_grace_minutes":[10,10080],"backstop_grace_minutes":[5,1440],"backstop_max_per_tick":[1,500],"overdue_notify_assignee_minutes":[0,1440],
    "overdue_escalate_minutes":[1,10080],"overdue_max_per_tick":[1,1000]}'::jsonb;
  out jsonb; k text; v numeric; types text[]; x text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Invalid sales policy: it must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT defaults ? k THEN RAISE EXCEPTION 'Invalid sales policy: unknown setting %', k; END IF;
  END LOOP;
  out := defaults || jsonb_strip_nulls(p);
  FOR k IN SELECT jsonb_object_keys(ranges) LOOP
    BEGIN v := (out->>k)::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < (ranges->k->>0)::numeric OR v > (ranges->k->>1)::numeric THEN
      RAISE EXCEPTION 'Invalid sales policy: % must be a whole number between % and %', k, ranges->k->>0, ranges->k->>1;
    END IF;
    out := out || jsonb_build_object(k, v::int);
  END LOOP;
  IF out->>'unknown_project' NOT IN ('any_available','manager_queue') THEN RAISE EXCEPTION 'Invalid sales policy: unknown_project'; END IF;
  FOREACH k IN ARRAY ARRAY['cancelled_tasks_count','backstop_enabled','overdue_notify_enabled','creator_keeps_client'] LOOP
    IF jsonb_typeof(out->k) <> 'boolean' THEN RAISE EXCEPTION 'Invalid sales policy: % must be true or false', k; END IF;
  END LOOP;
  IF coalesce(out->>'default_contact_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Invalid sales policy: default_contact_time must be HH:MM'; END IF;
  SELECT array_agg(t->>'type') INTO types FROM public.app_sales_policy pol, jsonb_array_elements(pol.catalog->'followup_types') t;
  types := coalesce(types, '{}');
  FOREACH k IN ARRAY ARRAY['live_response_types','live_response_new_only'] LOOP
    IF jsonb_typeof(out->k) <> 'array' THEN RAISE EXCEPTION 'Invalid sales policy: % must be a list', k; END IF;
    FOR x IN SELECT jsonb_array_elements_text(out->k) LOOP
      IF p_check_types AND NOT x = ANY (types) THEN RAISE EXCEPTION 'Invalid sales policy: % lists unknown follow-up type %', k, x; END IF;
    END LOOP;
    out := out || jsonb_build_object(k, coalesce((SELECT jsonb_agg(DISTINCT y) FROM jsonb_array_elements_text(out->k) y), '[]'::jsonb));
  END LOOP;
  FOREACH k IN ARRAY ARRAY['backstop_followup_type','backstop_no_show_type'] LOOP
    IF p_check_types AND NOT coalesce(out->>k,'') = ANY (types) THEN RAISE EXCEPTION 'Invalid sales policy: % must be a catalog follow-up type', k; END IF;
  END LOOP;
  IF (out->>'overdue_escalate_minutes')::int < (out->>'overdue_notify_assignee_minutes')::int THEN
    RAISE EXCEPTION 'Invalid sales policy: the supervisor is alerted after the assignee';
  END IF;
  IF jsonb_typeof(out->'coverage_by_role') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(out->'coverage_by_role') e WHERE e.key !~ '^[a-z0-9_]{1,60}$' OR e.value NOT IN ('sales','customer_service')) THEN
    RAISE EXCEPTION 'Invalid sales policy: coverage_by_role maps role keys to sales or customer_service';
  END IF;
  IF out->>'default_coverage' NOT IN ('sales','customer_service') THEN RAISE EXCEPTION 'Invalid sales policy: default_coverage'; END IF;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.app_sales_routing_workspace(p_workspace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE w public.app_workspaces; pol jsonb;
BEGIN
  SELECT * INTO w FROM public.app_workspaces WHERE id = p_workspace;
  IF w.id IS NULL OR w.kind <> 'sales' THEN RAISE EXCEPTION 'Unknown Sales workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT app_private.can_configure(w.id) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  pol := app_private.sales_policy_normalize(coalesce((SELECT config FROM public.app_sales_policy WHERE id), '{}'::jsonb), false);
  RETURN jsonb_build_object(
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'available', coalesce(a.available, true),
        'project_ids', to_jsonb(coalesce(a.project_ids, '{}'::uuid[]))) ORDER BY m.user_id)
      FROM public.app_workspace_members m LEFT JOIN public.app_sales_agents a ON a.user_id = m.user_id
      WHERE m.workspace_id = w.id AND m.status = 'active'), '[]'::jsonb),
    'mappings', coalesce((SELECT jsonb_agg(jsonb_build_object('signal', x.signal, 'value', x.value, 'project_id', x.project_id) ORDER BY x.signal, x.value)
      FROM public.app_sales_project_mappings x), '[]'::jsonb),
    'policy', jsonb_build_object('unknown_project', pol->'unknown_project', 'cancelled_tasks_count', pol->'cancelled_tasks_count',
      'creator_keeps_client', pol->'creator_keeps_client'),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name, p.id) FROM (
        SELECT r.id, coalesce(nullif(r.data->>'project_name', ''), nullif(r.data->>'name_ar', ''), nullif(r.data->>'name_en', ''), r.id::text) AS name
        FROM public.records r JOIN public.models mo ON mo.id = r.model_id WHERE mo.name = 'all_projects') p), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.app_sales_routing_save(p_workspace uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  w public.app_workspaces; me uuid := app_private.app_user_id(); uid uuid; pid text; ids uuid[]; x jsonb; pol jsonb; prev jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.app_workspaces WHERE id = p_workspace FOR UPDATE;
  IF w.id IS NULL OR w.kind <> 'sales' THEN RAISE EXCEPTION 'Unknown Sales workspace' USING ERRCODE = 'P0002'; END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);

  IF p_action = 'member_routing_save' THEN
    -- {user_id, available, project_ids:[record ids of all_projects / our_projects]}
    PERFORM app_private.require(w.id, 'workspace.members.manage');
    uid := nullif(p_payload->>'user_id', '')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'Not an active member of this workspace'; END IF;
    IF jsonb_typeof(p_payload->'available') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'available must be true or false'; END IF;
    IF jsonb_typeof(coalesce(p_payload->'project_ids', '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'project_ids must be a list'; END IF;
    FOR pid IN SELECT jsonb_array_elements_text(coalesce(p_payload->'project_ids', '[]'::jsonb)) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models mo ON mo.id = r.model_id
          WHERE r.id::text = pid AND mo.name IN ('all_projects', 'our_projects')) THEN RAISE EXCEPTION 'Unknown project'; END IF;
    END LOOP;
    ids := ARRAY(SELECT DISTINCT app_private.sales_project_id(v)::uuid FROM jsonb_array_elements_text(coalesce(p_payload->'project_ids', '[]'::jsonb)) v);
    SELECT to_jsonb(a) - 'role' - 'daily_limit' INTO prev FROM public.app_sales_agents a WHERE a.user_id = uid;
    INSERT INTO public.app_sales_agents(user_id, role, available, project_ids) VALUES (uid, 'agent', (p_payload->>'available')::boolean, ids)
    ON CONFLICT (user_id) DO UPDATE SET available = excluded.available, project_ids = excluded.project_ids;
    p_payload := jsonb_build_object('user_id', uid, 'available', (p_payload->>'available')::boolean, 'project_ids', to_jsonb(ids), 'previous', prev);

  ELSIF p_action = 'interest_save' THEN
    -- {mappings:[{signal form|campaign|ad, value, project_id}], unknown_project any_available|manager_queue, cancelled_tasks_count,
    --  creator_keeps_client}
    PERFORM app_private.require(w.id, 'workspace.settings.manage');
    IF jsonb_typeof(coalesce(p_payload->'mappings', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_payload->'mappings', '[]'::jsonb)) > 500 THEN
      RAISE EXCEPTION 'mappings must be a list of at most 500'; END IF;
    FOR x IN SELECT value FROM jsonb_array_elements(coalesce(p_payload->'mappings', '[]'::jsonb)) LOOP
      IF coalesce(x->>'signal', '') NOT IN ('form', 'campaign', 'ad') THEN RAISE EXCEPTION 'A signal is form, campaign or ad'; END IF;
      IF length(trim(coalesce(x->>'value', ''))) = 0 THEN RAISE EXCEPTION 'Each signal needs its form, campaign or ad ID'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models mo ON mo.id = r.model_id
          WHERE r.id::text = x->>'project_id' AND mo.name IN ('all_projects', 'our_projects')) THEN RAISE EXCEPTION 'Each signal needs a project'; END IF;
    END LOOP;
    prev := jsonb_build_object('mappings', coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM public.app_sales_project_mappings m), '[]'::jsonb),
      'policy', (SELECT config FROM public.app_sales_policy WHERE id));
    DELETE FROM public.app_sales_project_mappings WHERE true;
    INSERT INTO public.app_sales_project_mappings(signal, value, project_id)
    SELECT DISTINCT e.value->>'signal', trim(e.value->>'value'), app_private.sales_project_id(e.value->>'project_id')::uuid
    FROM jsonb_array_elements(coalesce(p_payload->'mappings', '[]'::jsonb)) e
    ON CONFLICT DO NOTHING;
    SELECT config INTO pol FROM public.app_sales_policy WHERE id;
    pol := app_private.sales_policy_normalize(coalesce(pol, '{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object('unknown_project', p_payload->'unknown_project', 'cancelled_tasks_count', p_payload->'cancelled_tasks_count',
           'creator_keeps_client', p_payload->'creator_keeps_client')), false);
    UPDATE public.app_sales_policy SET config = pol WHERE id;
    p_payload := p_payload || jsonb_build_object('previous', prev);

  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action;
  END IF;

  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, w.id, p_action, p_payload);
  RETURN public.app_sales_routing_workspace(w.id);
END $function$;

-- ---------------------------------------------------------------- 3. who may take a client's task
-- An active member of the Sales workspace who holds the clients record type's view key at some scope.
CREATE OR REPLACE FUNCTION app_private.sales_can_take(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
  SELECT p_user IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.users u ON u.id = m.user_id AND u.is_active
                 WHERE m.workspace_id = app_private.workspace_of_kind('sales') AND m.user_id = p_user AND m.status = 'active')
    AND app_private.user_scope(app_private.workspace_of_kind('sales'), p_user,
          coalesce((SELECT g.view_key FROM public.app_model_grants g WHERE g.model_name = 'clients'), 'clients.view')) <> 'none'
$$;
REVOKE ALL ON FUNCTION app_private.sales_can_take(uuid) FROM PUBLIC, anon, authenticated;

-- sales_allocate_pick's choice, from the client's data (so a client not yet saved can be asked about).
-- Unchanged from the live sales_allocate_pick except: the client's data is an argument, and only people who
-- may see clients are considered.
CREATE OR REPLACE FUNCTION app_private.sales_allocate_pick_data(p_type text, c jsonb, p_due timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $function$
DECLARE day date; owner_id text; project_id text; picked uuid; why text;
  ws uuid := app_private.workspace_of_kind('sales'); cfg jsonb := app_private.sales_config(); cat jsonb; tt uuid;
  live boolean := false; on_shift boolean; at timestamptz := p_due; cov text; lvl text;
  vk text := coalesce((SELECT g.view_key FROM public.app_model_grants g WHERE g.model_name = 'clients'), 'clients.view');
BEGIN
 c := coalesce(c, '{}'::jsonb);
 day:=(p_due AT TIME ZONE app_private.ws_tz(ws))::date;
 SELECT catalog INTO cat FROM app_sales_policy WHERE id;
 tt:=app_private.sales_task_type_id(ws,p_type);
 owner_id:=app_private.sales_id(c->'client_owner'); project_id:=nullif(c->>'main_project_id','');
 live:=coalesce(cfg->'live_response_types' ? p_type,false)
   AND (NOT coalesce(cfg->'live_response_new_only' ? p_type,false) OR coalesce(nullif(c->>'client_stage',''),app_private.sales_first_stage(cat))=app_private.sales_first_stage(cat));
 IF live THEN
   cov:=CASE WHEN app_private.ws_covered(ws,'customer_service',at) THEN 'customer_service' WHEN app_private.ws_covered(ws,'sales',at) THEN 'sales' END;
   IF cov IS NULL THEN
     at:=coalesce(app_private.ws_next_open(ws,NULL,p_due),p_due);
     cov:=CASE WHEN app_private.ws_covered(ws,'customer_service',at) THEN 'customer_service' WHEN app_private.ws_covered(ws,'sales',at) THEN 'sales' END;
   END IF;
 END IF;
 FOR pass IN 1..2 LOOP
   on_shift:=live AND pass=1 AND cov IS NOT NULL;
   WITH agents AS (
   SELECT m.user_id, coalesce(a.available,true) AS available, coalesce(a.project_ids,'{}'::uuid[]) AS project_ids,
     coalesce(app_private.ws_capacity(ws,m.user_id,tt),100000) AS daily_limit, s.level, s.n
   FROM app_workspace_members m LEFT JOIN app_sales_agents a ON a.user_id=m.user_id
   LEFT JOIN LATERAL (SELECT x.level, x.n FROM app_private.ws_on_shift(ws,cov,at) WITH ORDINALITY x(user_id,level,covering_for,n) WHERE x.user_id=m.user_id LIMIT 1) s ON on_shift
   WHERE m.workspace_id=ws AND m.status='active' AND app_private.sales_routable(m.user_id,tt) AND (NOT on_shift OR s.level IS NOT NULL)
     AND app_private.user_scope(ws,m.user_id,vk)<>'none'
   ), loads AS (
   SELECT a.*, (SELECT count(*) FROM app_sales_allocations l JOIN records x ON x.id=l.task_id
   WHERE l.agent_id=a.user_id AND l.working_day=day AND
   ((cfg->>'cancelled_tasks_count')::boolean OR coalesce(x.data->>'followup_status','open')<>'cancelled')) AS load
   FROM agents a WHERE a.available
   ), ranked AS (
   SELECT *,CASE
   WHEN load<daily_limit AND user_id::text=owner_id AND coalesce((c->>'routing_project_changed')::boolean,false)=false THEN 1
   WHEN load<daily_limit AND project_id IS NOT NULL AND project_id::uuid=ANY(project_ids) THEN 2
   WHEN load<daily_limit THEN 3 ELSE 4 END tier FROM loads)
   SELECT user_id,
     CASE WHEN on_shift THEN CASE WHEN tier=1 THEN 'on_shift_owner' WHEN tier=4 THEN 'on_shift_everyone_full' WHEN level='backup' THEN 'on_shift_backup' ELSE 'on_shift' END
          ELSE CASE tier WHEN 1 THEN 'owner' WHEN 2 THEN 'project' WHEN 3 THEN 'overflow' ELSE 'everyone_full' END END,
     level
   INTO picked,why,lvl FROM ranked
   ORDER BY CASE WHEN on_shift THEN (tier=4) ELSE false END, CASE WHEN on_shift THEN (level='backup') ELSE false END, tier,
     CASE WHEN on_shift THEN n END, load, user_id LIMIT 1;
   EXIT WHEN picked IS NOT NULL OR NOT on_shift;
 END LOOP;
 IF live AND NOT coalesce(why LIKE 'on_shift%',false) THEN why:=coalesce(why,'no_available_agent'); END IF;
 IF project_id IS NULL AND cfg->>'unknown_project'='manager_queue' THEN picked:=NULL; why:='unknown_project'; END IF;
 RETURN jsonb_build_object('user_id',picked,'rule',why,'live',live,'coverage',cov,'owner_id',owner_id,'project_id',project_id);
END $function$;
REVOKE ALL ON FUNCTION app_private.sales_allocate_pick_data(text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.sales_allocate_pick(p_type text, p_client uuid, p_due timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
  SELECT app_private.sales_allocate_pick_data(p_type, (SELECT r.data FROM public.records r WHERE r.id = p_client), p_due)
$$;
REVOKE ALL ON FUNCTION app_private.sales_allocate_pick(text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- The live sales_allocate, with: the person who answered, the engine-named person and an absence cover only
-- when they may see the client; an appointment's tasks to its rep, else the client's owner.
CREATE OR REPLACE FUNCTION app_private.sales_allocate(p_task uuid, p_client uuid, p_due timestamptz)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE day date; t jsonb; owner_id text; project_id text; picked uuid; why text; existing public.app_sales_allocations%ROWTYPE;
  ws uuid := app_private.workspace_of_kind('sales'); cat jsonb; typ text; tt uuid; owner_type uuid;
  live boolean; cov text; hint uuid; covering uuid; covering_for uuid; due timestamptz := p_due;
  keep boolean; tconf jsonb; pick jsonb; out jsonb; appt uuid; rep uuid; answered uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction',0));
 day:=(p_due AT TIME ZONE app_private.ws_tz(ws))::date;
 PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-day:'||day::text,0));
 SELECT * INTO existing FROM app_sales_allocations WHERE task_id=p_task;
 IF FOUND THEN RETURN jsonb_build_object('sales_rep',existing.agent_id,'allocation_day',existing.working_day,'routing_reason',existing.reason); END IF;
 SELECT catalog INTO cat FROM app_sales_policy WHERE id;
 SELECT data INTO t FROM records WHERE id=p_task;
 typ:=app_private.sales_id(t->'followup_type');
 tconf:=app_private.sales_type_config(cat,typ);
 tt:=app_private.sales_task_type_id(ws,typ);
 owner_type:=app_private.sales_task_type_id(ws,'followup');
 PERFORM 1 FROM records WHERE id=p_client FOR UPDATE;
 pick:=app_private.sales_allocate_pick(typ,p_client,p_due);
 picked:=(pick->>'user_id')::uuid; why:=pick->>'rule'; live:=(pick->>'live')::boolean; cov:=pick->>'coverage';
 owner_id:=pick->>'owner_id'; project_id:=pick->>'project_id';
 IF nullif(t->>'initial_contact_satisfied','')='true' THEN
   answered:=app_private.lz_uuid(t->>'handled_by');
   IF answered IS NOT NULL AND app_private.sales_routable(answered,tt) AND app_private.sales_can_take(answered) THEN
     picked:=answered; why:='answered_inbound';
   END IF;
 END IF;
 -- An appointment's tasks (its reminders and milestone tasks): the appointment's rep, else the client's owner.
 appt:=app_private.lz_uuid(app_private.sales_id(t->'appointment_id'));
 IF appt IS NULL AND coalesce(t->>'next_action_rule','') LIKE 'milestone:appointment%' THEN
   SELECT a.id INTO appt FROM records a JOIN models m ON m.id=a.model_id AND m.name='appointments'
    WHERE app_private.sales_id(a.data->'client_id')=p_client::text ORDER BY a.updated_at DESC, a.id LIMIT 1;
 END IF;
 IF appt IS NOT NULL THEN
   SELECT app_private.lz_uuid(app_private.sales_id(a.data->'sales_rep')) INTO rep FROM records a WHERE a.id=appt;
   IF app_private.sales_can_take(rep) THEN picked:=rep; why:='appointment_rep';
   ELSIF app_private.sales_can_take(app_private.lz_uuid(owner_id)) THEN picked:=app_private.lz_uuid(owner_id); why:='appointment_owner';
   END IF;
 END IF;
 -- A person named by the engine (catalog assignee responder / role:<key>).
 hint:=app_private.lz_uuid(current_setting('alk.sales_assign_to',true));
 IF hint IS NOT NULL AND EXISTS(SELECT 1 FROM app_private.user_role_ids(ws,hint)) AND app_private.sales_can_take(hint) THEN
   picked:=hint; why:=coalesce(nullif(current_setting('alk.sales_assign_rule',true),''),'catalog_assignee');
 END IF;
 why:=coalesce(why,'no_available_agent');
 keep:=live OR coalesce((t->>'due_explicit')::boolean,false) OR coalesce((tconf->>'keep_due')::boolean,false);
 IF picked IS NOT NULL AND NOT keep THEN due:=coalesce(app_private.sales_next_open(ws,picked,NULL,p_due),p_due); END IF;
 -- Absence cover: the cover does the work; the owner and allocation day stay.
 IF picked IS NOT NULL THEN
   SELECT a.cover_user_id INTO covering FROM app_member_absences a WHERE a.workspace_id=ws AND a.user_id=picked AND a.starts_at<=due AND due<a.ends_at
     AND a.cover_user_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1;
   IF covering IS NOT NULL AND app_private.sales_can_take(covering) THEN
     -- The cover does it when it was due for the absent person.
     covering_for:=picked; picked:=covering; why:='absence_cover';
   END IF;
 END IF;
 INSERT INTO app_sales_allocations(task_id,agent_id,working_day,reason,project_id) VALUES(p_task,picked,day,why,project_id::uuid);
 IF picked IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('routing_project_changed',false,'last_routed_project_id',project_id) WHERE id=p_client; END IF;
 -- Only people who may hold planned follow-ups become permanent owners
 -- (customer service answers new leads without owning them).
 IF owner_id IS NULL AND picked IS NOT NULL AND covering_for IS NULL AND app_private.sales_routable(picked,owner_type) THEN
 UPDATE records SET data=data||jsonb_build_object('client_owner',picked,'ownership_project_id',project_id) WHERE id=p_client;
 END IF;
 out:=jsonb_build_object('sales_rep',picked,'allocation_day',day,'routing_reason',why,
   'coverage',(owner_id IS NOT NULL AND owner_id IS DISTINCT FROM picked::text) OR covering_for IS NOT NULL);
 IF covering_for IS NOT NULL THEN out:=out||jsonb_build_object('covering_for',covering_for); END IF;
 IF live THEN out:=out||jsonb_build_object('live_response',true,'shift_coverage',cov); END IF;
 IF due IS DISTINCT FROM p_due THEN
   out:=out||jsonb_build_object('scheduled_datetime',due,'original_due_at',p_due,'due_adjusted_rule','assignee_next_covered_period');
 END IF;
 RETURN out;
END $function$;
REVOKE ALL ON FUNCTION app_private.sales_allocate(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- 2. the creator keeps a client entered by hand
CREATE OR REPLACE FUNCTION app_private.client_creator_keeps() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
DECLARE me uuid;
BEGIN
  IF pg_trigger_depth() > 1 OR coalesce(NEW.data->>'creation_source', '') <> 'manual'
     OR nullif(app_private.sales_id(NEW.data->'client_owner'), '') IS NOT NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'clients') THEN RETURN NEW; END IF;
  IF NOT coalesce((app_private.sales_config()->>'creator_keeps_client')::boolean, true) THEN RETURN NEW; END IF;
  me := app_private.app_user_id();
  IF me IS NULL OR NOT app_private.sales_routable(me, app_private.sales_task_type_id(app_private.workspace_of_kind('sales'), 'followup')) THEN
    RETURN NEW;
  END IF;
  NEW.data := NEW.data || jsonb_build_object('client_owner', me, 'ownership_project_id', NEW.data->'main_project_id', 'routing_project_changed', false);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.client_creator_keeps() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ab_app_creator_keeps_client ON public.records;
-- After aa_alk_sales_guard (alphabetical), so the main project is already resolved.
CREATE TRIGGER ab_app_creator_keeps_client BEFORE INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION app_private.client_creator_keeps();

-- ---------------------------------------------------------------- 5. who will own the client being added
CREATE OR REPLACE FUNCTION public.app_sales_new_client_owner(p_project uuid DEFAULT NULL, p_action text DEFAULT 'call') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
DECLARE me uuid := app_private.app_user_id(); ws uuid := app_private.workspace_of_kind('sales'); owner_type uuid;
  keeps boolean; mine boolean; typ text; pick jsonb; who uuid; rule text;
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  owner_type := app_private.sales_task_type_id(ws, 'followup');
  keeps := coalesce((app_private.sales_config()->>'creator_keeps_client')::boolean, true);
  mine := app_private.sales_routable(me, owner_type);
  IF keeps AND mine THEN
    who := me; rule := 'creator';
  ELSE
    typ := CASE coalesce(p_action, 'call') WHEN 'whatsapp' THEN 'whatsapp_follow_up' WHEN 'none' THEN NULL ELSE 'appointment_booking_call' END;
    IF typ IS NOT NULL THEN
      pick := app_private.sales_allocate_pick_data(typ, jsonb_build_object('main_project_id', p_project), now());
      who := (pick->>'user_id')::uuid;
      IF who IS NOT NULL AND NOT app_private.sales_routable(who, owner_type) THEN who := NULL; END IF;
    END IF;
    rule := CASE WHEN who IS NULL THEN 'later' ELSE 'routing' END;
  END IF;
  RETURN jsonb_build_object('rule', rule, 'user_id', who, 'is_me', who = me, 'creator_keeps', keeps, 'me_can_own', mine,
    'name_ar', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = who),
    'name_en', (SELECT coalesce(nullif(u.name_en, ''), u.name_ar) FROM public.users u WHERE u.id = who));
END $$;
REVOKE ALL ON FUNCTION public.app_sales_new_client_owner(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_sales_new_client_owner(uuid, text) TO authenticated;

-- ---------------------------------------------------------------- 6. files.ai_review opens the library only
UPDATE public.app_permission_catalog
   SET label_ar = 'فتح مكتبة الملفات (كانت لمراجعة اقتراحات الذكاء الاصطناعي)',
       label_en = 'Open the files library (was: review file AI suggestions)'
 WHERE key = 'files.ai_review';
