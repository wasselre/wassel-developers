-- The «التالي» line names the person who will get the task (owner, 2026-10-21).
--
-- sales_next_action_preview named the client's owner for every "owner" next
-- action. sales_allocate gives the owner the task only while they are an
-- active, available sales agent with room that day; otherwise the project
-- agent or the least-loaded agent gets it. So for a client owned by one of
-- the 8 Oct import's names-only reps (not on the sales team), the screen
-- read «مسندة إلى يوسف المجادعة» while the call was created for Yousef Saleh
-- (overflow; booking call of 21 Oct, 19:01). The same happened whenever the
-- owner was at capacity, unavailable or off the live-response shift.
--
-- sales_allocate's choice (live-response shift, owner / project / overflow
-- tiers, unknown project) moves unchanged into sales_allocate_pick, which
-- only reads. sales_allocate calls it and keeps its locks, the answered-
-- inbound and engine-named person rules, the time move, absence cover and
-- the writes. The preview asks sales_allocate_pick who an "owner" next action
-- goes to, moves the time into that person's covered period unless it is
-- fixed (as allocation does), then applies absence cover as before. Nobody
-- picked → no person (the screen says «يُوزَّع تلقائياً»).
--
-- No data changes: a client's owner stays put (20261020110000).
-- sales_allocate and sales_next_action_preview were the live definitions
-- (md5 51381ed8…, 33dcb544…).
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));

-- Who sales_allocate would pick for a task of p_type for the client due at
-- p_due, from the agents, shifts and loads as they stand. Reads only.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_allocate_pick(p_type text,p_client uuid,p_due timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE day date; c jsonb; owner_id text; project_id text; picked uuid; why text;
  ws uuid := alkhoyool_private.workspace_of_kind('sales'); cfg jsonb := alkhoyool_private.sales_config(); cat jsonb; tt uuid;
  live boolean := false; on_shift boolean; at timestamptz := p_due; cov text; lvl text;
BEGIN
 day:=(p_due AT TIME ZONE alkhoyool_private.ws_tz(ws))::date;
 SELECT catalog INTO cat FROM alk_sales_policy WHERE id;
 tt:=alkhoyool_private.sales_task_type_id(ws,p_type);
 SELECT data INTO c FROM records WHERE id=p_client;
 owner_id:=alkhoyool_private.sales_id(c->'client_owner'); project_id:=nullif(c->>'main_project_id','');
 live:=coalesce(cfg->'live_response_types' ? p_type,false)
   AND (NOT coalesce(cfg->'live_response_new_only' ? p_type,false) OR coalesce(nullif(c->>'client_stage',''),alkhoyool_private.sales_first_stage(cat))=alkhoyool_private.sales_first_stage(cat));
 IF live THEN
   cov:=CASE WHEN alkhoyool_private.ws_covered(ws,'customer_service',at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(ws,'sales',at) THEN 'sales' END;
   IF cov IS NULL THEN
     at:=coalesce(alkhoyool_private.ws_next_open(ws,NULL,p_due),p_due);
     cov:=CASE WHEN alkhoyool_private.ws_covered(ws,'customer_service',at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(ws,'sales',at) THEN 'sales' END;
   END IF;
 END IF;
 FOR pass IN 1..2 LOOP
   on_shift:=live AND pass=1 AND cov IS NOT NULL;
   WITH agents AS (
   SELECT m.user_id, coalesce(a.available,true) AS available, coalesce(a.project_ids,'{}'::uuid[]) AS project_ids,
     coalesce(alkhoyool_private.ws_capacity(ws,m.user_id,tt),100000) AS daily_limit, s.level, s.n
   FROM alk_workspace_members m LEFT JOIN alk_sales_agents a ON a.user_id=m.user_id
   LEFT JOIN LATERAL (SELECT x.level, x.n FROM alkhoyool_private.ws_on_shift(ws,cov,at) WITH ORDINALITY x(user_id,level,covering_for,n) WHERE x.user_id=m.user_id LIMIT 1) s ON on_shift
   WHERE m.workspace_id=ws AND m.status='active' AND alkhoyool_private.sales_routable(m.user_id,tt) AND (NOT on_shift OR s.level IS NOT NULL)
   ), loads AS (
   SELECT a.*, (SELECT count(*) FROM alk_sales_allocations l JOIN records x ON x.id=l.task_id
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
END $$;

-- As before; the choice of person is sales_allocate_pick's.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_allocate(p_task uuid,p_client uuid,p_due timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE day date; t jsonb; owner_id text; project_id text; picked uuid; why text; existing public.alk_sales_allocations%ROWTYPE;
  ws uuid := alkhoyool_private.workspace_of_kind('sales'); cat jsonb; typ text; tt uuid; owner_type uuid;
  live boolean; cov text; hint uuid; covering uuid; covering_for uuid; due timestamptz := p_due;
  keep boolean; tconf jsonb; pick jsonb; out jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 day:=(p_due AT TIME ZONE alkhoyool_private.ws_tz(ws))::date;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-day:'||day::text,0));
 SELECT * INTO existing FROM alk_sales_allocations WHERE task_id=p_task;
 IF FOUND THEN RETURN jsonb_build_object('sales_rep',existing.agent_id,'allocation_day',existing.working_day,'routing_reason',existing.reason); END IF;
 SELECT catalog INTO cat FROM alk_sales_policy WHERE id;
 SELECT data INTO t FROM records WHERE id=p_task;
 typ:=alkhoyool_private.sales_id(t->'followup_type');
 tconf:=alkhoyool_private.sales_type_config(cat,typ);
 tt:=alkhoyool_private.sales_task_type_id(ws,typ);
 owner_type:=alkhoyool_private.sales_task_type_id(ws,'followup');
 PERFORM 1 FROM records WHERE id=p_client FOR UPDATE;
 pick:=alkhoyool_private.sales_allocate_pick(typ,p_client,p_due);
 picked:=(pick->>'user_id')::uuid; why:=pick->>'rule'; live:=(pick->>'live')::boolean; cov:=pick->>'coverage';
 owner_id:=pick->>'owner_id'; project_id:=pick->>'project_id';
 IF EXISTS(SELECT 1 FROM records x WHERE x.id=p_task AND x.data->>'initial_contact_satisfied'='true'
     AND nullif(x.data->>'handled_by','') IS NOT NULL AND alkhoyool_private.sales_routable((x.data->>'handled_by')::uuid,tt)) THEN
 SELECT (data->>'handled_by')::uuid INTO picked FROM records WHERE id=p_task;why:='answered_inbound'; END IF;
 -- A person named by the engine (catalog assignee responder / role:<key>).
 hint:=alkhoyool_private.lz_uuid(current_setting('alk.sales_assign_to',true));
 IF hint IS NOT NULL AND EXISTS(SELECT 1 FROM alkhoyool_private.user_role_ids(ws,hint)) THEN
   picked:=hint; why:=coalesce(nullif(current_setting('alk.sales_assign_rule',true),''),'catalog_assignee');
 END IF;
 why:=coalesce(why,'no_available_agent');
 keep:=live OR coalesce((t->>'due_explicit')::boolean,false) OR coalesce((tconf->>'keep_due')::boolean,false);
 IF picked IS NOT NULL AND NOT keep THEN due:=coalesce(alkhoyool_private.sales_next_open(ws,picked,NULL,p_due),p_due); END IF;
 -- Absence cover: the cover does the work; the owner and allocation day stay.
 IF picked IS NOT NULL THEN
   SELECT a.cover_user_id INTO covering FROM alk_member_absences a WHERE a.workspace_id=ws AND a.user_id=picked AND a.starts_at<=due AND due<a.ends_at
     AND a.cover_user_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1;
   IF covering IS NOT NULL THEN
     -- The cover does it when it was due for the absent person.
     covering_for:=picked; picked:=covering; why:='absence_cover';
   END IF;
 END IF;
 INSERT INTO alk_sales_allocations(task_id,agent_id,working_day,reason,project_id) VALUES(p_task,picked,day,why,project_id::uuid);
 IF picked IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('routing_project_changed',false,'last_routed_project_id',project_id) WHERE id=p_client; END IF;
 -- Only people who may hold planned follow-ups become permanent owners
 -- (customer service answers new leads without owning them).
 IF owner_id IS NULL AND picked IS NOT NULL AND covering_for IS NULL AND alkhoyool_private.sales_routable(picked,owner_type) THEN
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
END $$;

-- As before, plus: an "owner" next action names whoever sales_allocate_pick
-- picks (not the stored owner), at the time allocation would give it.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_next_action_preview(p_task uuid, p_outcome text, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE t public.records%ROWTYPE; cid uuid; d jsonb; na jsonb; ws uuid := alkhoyool_private.workspace_of_kind('sales'); f jsonb := coalesce(p_fields, '{}'::jsonb);
  cat jsonb; who uuid; cover uuid; safe jsonb; pick jsonb; due timestamptz;
BEGIN
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t.id IS NULL OR NOT alkhoyool_private.sales_member() OR NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN
    RAISE EXCEPTION 'Task access denied' USING ERRCODE = '42501'; END IF;
  cid := nullif(alkhoyool_private.sales_id(t.data->'client_id'), '')::uuid;
  IF jsonb_typeof(f) <> 'object' THEN f := '{}'::jsonb; END IF;
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO safe FROM jsonb_each(f) e
   WHERE e.key ~ '^[a-z_]{1,60}$' AND jsonb_typeof(e.value) IN ('string','number','boolean')
     AND e.key NOT IN ('client_id','sales_rep','followup_type','followup_status','call_result','sequence_run_id','completed_by_user','followup_number','whatsapp_attempt_number');
  d := t.data || safe || jsonb_build_object('call_result', p_outcome);
  na := alkhoyool_private.sales_next_action(d, cid, now());
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  who := coalesce(alkhoyool_private.lz_uuid(na->>'assignee_user_id'), alkhoyool_private.lz_uuid(na->>'owner_user_id'));
  IF coalesce(na->>'assignee', 'owner') = 'owner' AND nullif(na->>'type', '') IS NOT NULL AND na->>'due_at' IS NOT NULL THEN
    due := (na->>'due_at')::timestamptz;
    pick := alkhoyool_private.sales_allocate_pick(na->>'type', cid, due);
    who := alkhoyool_private.lz_uuid(pick->>'user_id');
    IF who IS NOT NULL AND NOT ((pick->>'live')::boolean OR coalesce((na->>'explicit')::boolean, false)
        OR coalesce((alkhoyool_private.sales_type_config(cat, na->>'type')->>'keep_due')::boolean, false)) THEN
      due := coalesce(alkhoyool_private.sales_next_open(ws, who, NULL, due), due);
    END IF;
    na := na || jsonb_build_object('assignee_user_id', who, 'due_at', due, 'routing_reason', pick->>'rule');
  END IF;
  IF who IS NOT NULL AND na->>'due_at' IS NOT NULL THEN
    SELECT a.cover_user_id INTO cover FROM public.alk_member_absences a WHERE a.workspace_id = ws AND a.user_id = who
      AND a.starts_at <= (na->>'due_at')::timestamptz AND (na->>'due_at')::timestamptz < a.ends_at AND a.cover_user_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1;
  END IF;
  RETURN (na - 'extra') || jsonb_build_object(
    'type_label_en', alkhoyool_private.sales_type_config(cat, na->>'type')->>'label_en',
    'type_label_ar', alkhoyool_private.sales_type_config(cat, na->>'type')->>'label_ar',
    'person_user_id', coalesce(cover, who), 'covering_for', CASE WHEN cover IS NOT NULL THEN who END,
    'person_name_en', (SELECT u.name_en FROM public.users u WHERE u.id = coalesce(cover, who)),
    'person_name_ar', (SELECT u.name_ar FROM public.users u WHERE u.id = coalesce(cover, who)),
    'timezone', alkhoyool_private.ws_tz(ws));
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.sales_allocate_pick(text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
COMMIT;
