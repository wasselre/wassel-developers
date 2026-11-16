-- Sales V1 S7, recheck 1 (test company review of 2fcf038f, 2026-11-17).
--
-- 1. BW-S7-3a: a client its creator keeps (creator_keeps_client on, entered by hand, an owner who may take its
--    tasks) is the creator's all the way: its first call, the appointment booked from it and the confirmation
--    call. Before, the first call went to the new-lead duty (duty_assign_task, «duty_least_busy:new_lead_calls»),
--    the appointment took that person as its rep, and the confirmation followed, so two people could call the
--    same new customer. app_private.client_kept_by names the creator; sales_allocate gives them the task,
--    duty_assign_task leaves it with them, and an appointment of such a client gets the owner as its rep.
--    With the setting off nothing changes; app_sales_new_client_owner also says who makes the first call.
-- 2. BW-S7-11: app_client_summary returns when the summary was queued and the server's time, so the card counts
--    "not running" from the queue, not from opening the page.
-- Backward compatible: functions replaced with the same signatures (two new keys in two answers), one new
-- function and one new trigger. No company data.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- 1. who keeps a client
-- The creator of a client entered by hand while the setting is on, when they may still take its tasks; else NULL.
CREATE OR REPLACE FUNCTION app_private.client_kept_by(p_client uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
  SELECT o.owner FROM (
    SELECT app_private.lz_uuid(app_private.sales_id(r.data->'client_owner')) AS owner, r.data->>'creation_source' AS source
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'clients' WHERE r.id = p_client) o
   WHERE o.source = 'manual' AND o.owner IS NOT NULL
     AND coalesce((app_private.sales_config()->>'creator_keeps_client')::boolean, true)
     AND app_private.sales_can_take(o.owner)
$$;
REVOKE ALL ON FUNCTION app_private.client_kept_by(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.sales_allocate(p_task uuid, p_client uuid, p_due timestamptz)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE day date; t jsonb; owner_id text; project_id text; picked uuid; why text; existing public.app_sales_allocations%ROWTYPE;
  ws uuid := app_private.workspace_of_kind('sales'); cat jsonb; typ text; tt uuid; owner_type uuid;
  live boolean; cov text; hint uuid; covering uuid; covering_for uuid; due timestamptz := p_due;
  keep boolean; tconf jsonb; pick jsonb; out jsonb; appt uuid; rep uuid; answered uuid; kept uuid;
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
 -- A client its creator keeps (creator_keeps_client): its tasks are the creator's, the first call included.
 kept:=app_private.client_kept_by(p_client);
 IF kept IS NOT NULL THEN picked:=kept; why:='creator_keeps'; END IF;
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

-- The live duty_assign_task, leaving a kept client's task with its creator.
CREATE OR REPLACE FUNCTION app_private.duty_assign_task(p_task uuid, p_reason text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); c jsonb; v_duty text; at timestamptz; x record; current_rep text; tz text; v_name text; due timestamptz;
BEGIN
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_task;
  IF c IS NULL OR coalesce(c->>'service_responsible','') NOT LIKE 'duty:%' OR coalesce(c->>'followup_status','open') NOT IN ('open','in_progress') THEN RETURN NULL; END IF;
  -- A client its creator keeps: the task stays with the creator (sales_allocate gave it to them).
  IF app_private.client_kept_by(nullif(app_private.sales_id(c->'client_id'),'')::uuid) IS NOT NULL THEN RETURN NULL; END IF;
  v_duty := substr(c->>'service_responsible', 6);
  at := coalesce(p_at, nullif(c->>'scheduled_datetime','')::timestamptz, now());
  SELECT * INTO x FROM app_private.duty_route_at(ws, v_duty, nullif(app_private.sales_id(c->'client_id'),'')::uuid, at, p_task);
  IF x.user_id IS NULL THEN RETURN NULL; END IF;
  current_rep := app_private.sales_id(c->'sales_rep');
  PERFORM set_config('alk.sales_reassigning', 'true', true);
  IF x.user_id::text IS DISTINCT FROM current_rep THEN
    UPDATE public.records SET data = data || jsonb_build_object('sales_rep', x.user_id, 'routing_reason', x.rule, 'service_assigned_from', current_rep,
        'service_duty', v_duty, 'service_duty_holder', x.user_id, 'service_routed_at', x.routed_at, 'service_route_reason', p_reason)
     WHERE id = p_task;
    UPDATE public.app_sales_allocations SET agent_id = x.user_id, reason = x.rule WHERE task_id = p_task;
  ELSIF c->>'service_duty_holder' IS DISTINCT FROM x.user_id::text OR c->>'service_duty' IS NULL THEN
    UPDATE public.records SET data = data || jsonb_build_object('routing_reason', x.rule, 'service_duty', v_duty, 'service_duty_holder', x.user_id,
        'service_routed_at', x.routed_at, 'service_route_reason', p_reason) WHERE id = p_task;
    UPDATE public.app_sales_allocations SET reason = x.rule WHERE task_id = p_task;
  END IF;
  PERFORM set_config('alk.sales_reassigning', 'false', true);
  IF c->>'service_what' = 'missed_call_callback' OR c->>'service_lead_kind' = 'ad' THEN
    tz := app_private.ws_tz(ws);
    v_name := coalesce(nullif(c->>'client_name',''), c->>'client_phone', '');
    due := nullif(c->>'service_due_at','')::timestamptz;
    PERFORM app_private.lz_notify(x.user_id, 'level_zero_duty_call',
      CASE WHEN c->>'service_what' = 'missed_call_callback' THEN 'Call back a missed call: ' ELSE 'New ad lead — call now: ' END || v_name,
      CASE WHEN c->>'service_what' = 'missed_call_callback' THEN 'معاودة اتصال بمكالمة فائتة: ' ELSE 'عميل جديد من إعلان — اتصل الآن: ' END || v_name,
      CASE WHEN due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      CASE WHEN due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      '/sales-workspace/work-queue', 'duty_task:' || p_task || ':' || x.user_id, now());
  END IF;
  RETURN x.user_id;
END $function$;
REVOKE ALL ON FUNCTION app_private.duty_assign_task(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- An appointment of a kept client is the creator's: its confirmation call follows its rep.
CREATE OR REPLACE FUNCTION app_private.appointment_kept_rep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
DECLARE kept uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'appointments') THEN RETURN NEW; END IF;
  kept := app_private.client_kept_by(app_private.lz_uuid(app_private.sales_id(NEW.data->'client_id')));
  IF kept IS NOT NULL AND app_private.sales_id(NEW.data->'sales_rep') IS DISTINCT FROM kept::text THEN
    NEW.data := NEW.data || jsonb_build_object('sales_rep', kept);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.appointment_kept_rep() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ab_app_appointment_kept_rep ON public.records;
CREATE TRIGGER ab_app_appointment_kept_rep BEFORE INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION app_private.appointment_kept_rep();

CREATE OR REPLACE FUNCTION public.app_sales_new_client_owner(p_project uuid DEFAULT NULL, p_action text DEFAULT 'call') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
DECLARE me uuid := app_private.app_user_id(); ws uuid := app_private.workspace_of_kind('sales'); owner_type uuid;
  keeps boolean; mine boolean; typ text; pick jsonb; who uuid; rule text; caller uuid; sr jsonb; d record;
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  owner_type := app_private.sales_task_type_id(ws, 'followup');
  keeps := coalesce((app_private.sales_config()->>'creator_keeps_client')::boolean, true);
  mine := app_private.sales_routable(me, owner_type);
  IF keeps AND mine THEN
    who := me; rule := 'creator'; caller := CASE WHEN coalesce(p_action, 'call') = 'none' THEN NULL ELSE me END;
  ELSE
    typ := CASE coalesce(p_action, 'call') WHEN 'whatsapp' THEN 'whatsapp_follow_up' WHEN 'none' THEN NULL ELSE 'appointment_booking_call' END;
    IF typ IS NOT NULL THEN
      pick := app_private.sales_allocate_pick_data(typ, jsonb_build_object('main_project_id', p_project), now());
      who := (pick->>'user_id')::uuid;
      caller := who;
      -- The first call of a new lead may belong to a duty (Settings: service rules): its holder makes it.
      IF typ = 'appointment_booking_call' THEN
        sr := app_private.sr_rule(ws, 'new_lead_first_call');
        IF sr IS NOT NULL AND sr->>'responsible' LIKE 'duty:%' THEN
          SELECT * INTO d FROM app_private.duty_route_at(ws, substr(sr->>'responsible', 6), NULL, now(), NULL);
          IF d.user_id IS NOT NULL THEN caller := d.user_id; END IF;
        END IF;
      END IF;
      IF who IS NOT NULL AND NOT app_private.sales_routable(who, owner_type) THEN who := NULL; END IF;
    END IF;
    rule := CASE WHEN who IS NULL THEN 'later' ELSE 'routing' END;
  END IF;
  RETURN jsonb_build_object('rule', rule, 'user_id', who, 'is_me', who = me, 'creator_keeps', keeps, 'me_can_own', mine,
    'name_ar', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = who),
    'name_en', (SELECT coalesce(nullif(u.name_en, ''), u.name_ar) FROM public.users u WHERE u.id = who),
    'first_call_user_id', caller, 'first_call_is_me', caller = me,
    'first_call_name_ar', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = caller),
    'first_call_name_en', (SELECT coalesce(nullif(u.name_en, ''), u.name_ar) FROM public.users u WHERE u.id = caller));
END $$;
REVOKE ALL ON FUNCTION public.app_sales_new_client_owner(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_sales_new_client_owner(uuid, text) TO authenticated;

-- ---------------------------------------------------------------- 2. when the summary was queued
CREATE OR REPLACE FUNCTION public.app_client_summary(p_client uuid, p_check boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE s public.app_client_summaries; q public.app_client_summary_queue; latest timestamptz; stale boolean; live_wait text;
  tws uuid := app_private.workspace_of_kind('technical');
  in_plan boolean;
  manage_ai boolean;
BEGIN
  IF app_private.can('sales', 'client_summary.view') = 'none' THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  IF NOT app_private.client_summary_allowed(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  in_plan := app_private.ai_feature_in_plan('client_summary');
  manage_ai := app_private.has('technical', 'ai.usage_manage');
  SELECT * INTO s FROM public.app_client_summaries WHERE client_id = p_client;
  SELECT * INTO q FROM public.app_client_summary_queue WHERE client_id = p_client;
  IF in_plan AND q.client_id IS NOT NULL THEN live_wait := app_private.ai_budget_closed('client_summary'); END IF;
  IF p_check THEN latest := app_private.client_summary_latest(p_client); END IF;
  stale := s.client_id IS NULL OR (p_check AND latest IS NOT NULL AND (s.covered_until IS NULL OR latest > s.covered_until));
  IF stale AND p_check AND in_plan THEN PERFORM app_private.client_summary_enqueue(p_client, CASE WHEN s.client_id IS NULL THEN 'opened_no_summary' ELSE 'opened_new_activity' END); END IF;
  RETURN jsonb_build_object('summary', s.summary, 'covered_until', s.covered_until, 'generated_at', s.generated_at, 'mode', s.mode,
    'stale', stale, 'pending', in_plan AND EXISTS (SELECT 1 FROM public.app_client_summary_queue WHERE client_id = p_client),
    'queued_at', (SELECT requested_at FROM public.app_client_summary_queue WHERE client_id = p_client),
    'server_now', now(),
    'last_error', (SELECT last_error FROM public.app_client_summary_queue WHERE client_id = p_client AND attempts > 0),
    'waiting_for', live_wait,
    'billing_mode', app_private.ai_billing_mode(),
    'not_in_plan', NOT in_plan,
    'can_manage_ai', manage_ai,
    'support', CASE WHEN manage_ai THEN coalesce((SELECT support_contact FROM public.app_ai_billing_settings WHERE id), '{}'::jsonb) ELSE '{}'::jsonb END,
    'ask_admins', CASE WHEN live_wait IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
      FROM public.users u WHERE u.is_active AND app_private.user_scope(tws, u.id, 'ai.usage_manage') <> 'none') ELSE '[]'::jsonb END);
END $function$;
