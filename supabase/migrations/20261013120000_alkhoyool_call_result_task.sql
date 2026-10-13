-- «تسجيل نتيجة المكالمة» — register call result (owner, 2026-10-13; docs/call-result.md).
--
-- Every incoming Maqsam call now leaves work behind:
-- 1. Answered, and the caller is a client with an open task: the call lands on
--    that task (client_called_*); its result is recorded there.
-- 2. Answered otherwise (a known client with no open task, or a number that is
--    not a client): a «تسجيل نتيجة المكالمة» task for whoever answered. A
--    number that is not a client gets NO client profile on arrival any more
--    (no initial booking call either): the task carries only the caller's phone.
-- 3. Missed from a number that is not a client: the same task as a callback,
--    timed by the missed-call service rule (as the initial booking call was).
--    A known client's missed call keeps its «معاودة اتصال فائت» task.
--    A second call from the same number joins the open task.
-- The person then says who called (alk_call_result_save): a supplier,
-- contractor or other caller (the number is kept in alk_phone_directory, and
-- the next call from it comes pre-classified); a client asking for maintenance
-- (project + unit; the profile is created if needed and closed as an owner,
-- «مغلق ناجح», with every open task closed and no follow-up); or a client
-- interested in buying (the profile is created and the task stays open: its
-- result and next action are recorded like a first booking call).
-- The task page shows its calls (time, summary, transcript), and whoever can
-- see the task may play their recordings.
-- Calls captured before this migration keep the tasks they already made.
BEGIN;

-- ---------------------------------------------------------------- numbers that are not clients
CREATE TABLE IF NOT EXISTS public.alk_phone_directory (
  phone text PRIMARY KEY CHECK (char_length(phone) BETWEEN 8 AND 20),
  kind text NOT NULL CHECK (kind IN ('supplier', 'contractor', 'other')),
  name text CHECK (char_length(name) <= 120),
  note text CHECK (char_length(note) <= 1000),
  classified_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  classified_at timestamptz NOT NULL DEFAULT now(),
  source_task_id uuid
);
ALTER TABLE public.alk_phone_directory ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_phone_directory FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_phone_directory TO service_role;
GRANT SELECT ON public.alk_phone_directory TO authenticated;
DROP POLICY IF EXISTS alk_phone_directory_read ON public.alk_phone_directory;
CREATE POLICY alk_phone_directory_read ON public.alk_phone_directory FOR SELECT TO authenticated USING (alkhoyool_private.sales_member());

-- ---------------------------------------------------------------- catalog: the task type
-- Appended exactly as src/lib/salesProcess/config.ts generates it (config/sales-catalog.json).
UPDATE public.alk_sales_policy SET catalog = jsonb_set(catalog, '{followup_types}', (catalog->'followup_types') || jsonb_build_array($type${"type":"register_call_result","label_ar":"تسجيل نتيجة المكالمة","label_en":"Register call result","objective_ar":"تحديد المتصل ثم تسجيل نتيجة المكالمة والإجراء التالي","objective_en":"Identify the caller, then record the call result and the next action","primary_channel":"call","context_blocks":["lead_source","preferred_project"],"preference_summary_fields":["budget","location","preferred_unit_type","preferred_area","preferred_language"],"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":2,"unit":"days"},"variants":[{"when":{"recorded_by_role":"customer_service","recorded_by_owner":false},"create_followup_type":"evening_intro_call","delay":{"value":0,"unit":"next_open"},"coverage":"sales","note_en":"Evening introduction call by the salesperson, first sales period","note_ar":"مكالمة تعريف مسائية من مسؤول المبيعات في أول فترة مبيعات"}]}},{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_booking_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true,"secondary":true}],"system_outcomes":[{"value":"maintenance_owner","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مغلق ناجح","status":"تم الإفراغ"},"is_terminal":true},{"value":"caller_supplier","requires":{"actual_datetime":true},"is_terminal":true},{"value":"caller_contractor","requires":{"actual_datetime":true},"is_terminal":true},{"value":"caller_other","requires":{"actual_datetime":true},"is_terminal":true},{"value":"caller_unreached","requires":{"actual_datetime":true},"is_terminal":true}]}$type$::jsonb))
WHERE id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(catalog->'followup_types') t WHERE t->>'type' = 'register_call_result');

-- A Sales task type for whoever answers calls (agents and customer service).
DO $types$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); tid uuid;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
  VALUES (ws, 'register_call_result', 'Register call result', 'تسجيل نتيجة المكالمة', 'work', 1, 'days', 20)
  ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tid;
  IF tid IS NOT NULL THEN
    INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
    SELECT tid, r.id FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key IN ('agent', 'customer_service') ON CONFLICT DO NOTHING;
  END IF;
END $types$;

INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
SELECT catalog, NULL, 'Register call result task type (migration 20261013120000)' FROM public.alk_sales_policy WHERE id;

-- Follow-up model: the task type and the outcomes the engine records.
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb; adds jsonb;
BEGIN
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'followups' AND schema ? 'sections' LOOP
    new_sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(m.schema->'sections') LOOP
      new_fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields', '[]')) LOOP
        adds := CASE f->>'name'
          WHEN 'followup_type' THEN '[{"value":"register_call_result","label_ar":"تسجيل نتيجة المكالمة","label_en":"Register call result"}]'::jsonb
          WHEN 'call_result' THEN $o$[{"value": "maintenance_owner", "label_ar": "عميل مالك — صيانة", "label_en": "Owner — maintenance"}, {"value": "caller_supplier", "label_ar": "مورد", "label_en": "Supplier"}, {"value": "caller_contractor", "label_ar": "مقاول", "label_en": "Contractor"}, {"value": "caller_other", "label_ar": "متصل آخر", "label_en": "Other caller"}, {"value": "caller_unreached", "label_ar": "تعذّر الوصول للمتصل", "label_en": "Caller not reached"}]$o$::jsonb END;
        IF adds IS NOT NULL AND jsonb_typeof(f->'options') = 'array' THEN
          options := f->'options';
          FOR item IN SELECT value FROM jsonb_array_elements(adds) LOOP
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value' = item->>'value') THEN
              options := options || jsonb_build_array(item || jsonb_build_object('id', gen_random_uuid()));
            END IF;
          END LOOP;
          f := jsonb_set(f, '{options}', options);
        END IF;
        new_fields := new_fields || jsonb_build_array(f);
      END LOOP;
      new_sections := new_sections || jsonb_build_array(jsonb_set(s, '{fields}', new_fields));
    END LOOP;
    UPDATE public.models SET schema = jsonb_set(m.schema, '{sections}', new_sections) WHERE id = m.id;
  END LOOP;
END $model$;

-- ---------------------------------------------------------------- the guard: a call result may wait for its client
-- As 20261010023419, except a register_call_result task may have no client,
-- and only the engine (alk_call_result_save) completes one that has none.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; requirement text; field text; routing jsonb; cat jsonb; sweeping boolean;
  ov jsonb; ov_due timestamptz; reason text; note text; dflt jsonb; ch jsonb; tz text; vday date; vproject text;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 IF n='clients' THEN
 IF nullif(NEW.data->>'main_project_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=(NEW.data->>'main_project_id')::uuid AND m.name IN ('our_projects','all_projects')) THEN RAISE EXCEPTION 'Invalid main project'; END IF;
 NEW.data:=NEW.data||jsonb_build_object('main_project_id',alkhoyool_private.sales_project_id(NEW.data->>'main_project_id'));
 IF TG_OP='INSERT' THEN
 NEW.data:=NEW.data||alkhoyool_private.sales_resolve_project(NEW.data);
 NEW.data:=jsonb_build_object('client_stage','جديد','client_status','جديد')||NEW.data;
 IF NEW.data ? 'ownership_project_id' THEN NEW.data:=NEW.data||jsonb_build_object('routing_project_changed',(NEW.data->>'ownership_project_id') IS DISTINCT FROM (NEW.data->>'main_project_id')); END IF;
 ELSIF (NEW.data->'client_owner') IS DISTINCT FROM (OLD.data->'client_owner') AND pg_trigger_depth()=1 AND NOT alkhoyool_private.sales_manager() THEN
 RAISE EXCEPTION 'Only a sales manager can transfer permanent ownership' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' AND NEW.data->>'phone_number' IS DISTINCT FROM OLD.data->>'phone_number' AND EXISTS(SELECT 1 FROM records r WHERE r.model_id=NEW.model_id AND r.id<>NEW.id AND public.ksa_phone_canon(r.data->>'phone_number')=public.ksa_phone_canon(NEW.data->>'phone_number')) THEN RAISE EXCEPTION 'This phone already belongs to another client'; END IF;
 IF TG_OP='UPDATE' AND (NEW.data->'main_project_id') IS DISTINCT FROM (OLD.data->'main_project_id') THEN
 NEW.data:=NEW.data||jsonb_build_object('routing_project_changed',true,'project_interest_state',CASE WHEN nullif(NEW.data->>'main_project_id','') IS NULL THEN 'unknown' ELSE 'explicit' END);
 END IF;
 ELSIF n='followups' THEN
 cid:=nullif(alkhoyool_private.sales_id(NEW.data->'client_id'),'')::uuid;
 -- An incoming call is registered before the caller is a client (docs/call-result.md).
 IF cid IS NULL AND alkhoyool_private.sales_id(NEW.data->'followup_type')='register_call_result' THEN NULL;
 ELSIF cid IS NULL OR NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=cid AND m.name='clients') THEN RAISE EXCEPTION 'A sales task requires a linked client'; END IF;
 IF TG_OP='UPDATE' THEN
 IF OLD.data->>'followup_status'='completed' AND (NEW.data->>'call_result' IS DISTINCT FROM OLD.data->>'call_result' OR NEW.data->>'followup_status' IS DISTINCT FROM 'completed') THEN
 RAISE EXCEPTION 'Completed sales history is immutable; record a new interaction'; END IF;
 IF pg_trigger_depth()=1 AND current_setting('alk.sales_reassigning',true) IS DISTINCT FROM 'true' AND (NEW.data->'client_id' IS DISTINCT FROM OLD.data->'client_id' OR NEW.data->'sales_rep' IS DISTINCT FROM OLD.data->'sales_rep') THEN
 RAISE EXCEPTION 'Client and task allocation are server-owned; use manager reassignment'; END IF;
 END IF;
 IF NEW.data->>'followup_status'='completed' AND (TG_OP='INSERT' OR OLD.data->>'followup_status' IS DISTINCT FROM 'completed') THEN
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 sweeping:=current_setting('alk.sales_sweeping',true)='true';
 SELECT catalog INTO cat FROM alk_sales_policy WHERE id;
 recipe:=alkhoyool_private.sales_outcome(cat,typ,result,sweeping);
 -- Who called comes first: only the engine closes a call result with no client.
 IF cid IS NULL AND NOT sweeping THEN RAISE EXCEPTION 'Say who called before recording the call result'; END IF;
 IF recipe IS NULL AND NOT (result='no_response' AND sweeping) THEN RAISE EXCEPTION 'Outcome is not allowed for this task type'; END IF;
 IF nullif(NEW.data->>'actual_datetime','') IS NULL THEN RAISE EXCEPTION 'Completion time is required'; END IF;
 PERFORM (NEW.data->>'actual_datetime')::timestamptz;
 -- Who recorded it (catalog variants may depend on it).
 IF nullif(NEW.data->>'completed_by_user','') IS NULL AND alkhoyool_private.sales_actor() IS NOT NULL THEN
   NEW.data:=NEW.data||jsonb_build_object('completed_by_user',alkhoyool_private.sales_actor());
 END IF;
 FOR requirement IN SELECT key FROM jsonb_each(coalesce(recipe->'requires','{}')) WHERE value='true'::jsonb LOOP
 field:=CASE requirement WHEN 'appointment_created' THEN 'appointment_id' ELSE requirement END;
 IF NEW.data->field IS NULL OR NEW.data->field='null'::jsonb OR NEW.data->>field='' OR NEW.data->field='[]'::jsonb THEN RAISE EXCEPTION 'Required outcome field missing: %',field; END IF;
 IF field IN ('appointment_id','visit','reservation_id') AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->field)) AND m.name=CASE field WHEN 'appointment_id' THEN 'appointments' WHEN 'visit' THEN 'visits' ELSE 'reservations' END AND alkhoyool_private.sales_id(r.data->'client_id')=cid::text) THEN RAISE EXCEPTION 'Outcome evidence belongs to another client'; END IF;
 IF field IN ('reschedule_contact_date','new_appointment_datetime') THEN PERFORM (NEW.data->>field)::timestamptz; END IF;
 END LOOP;
 -- The outcome's choice (e.g. the next step after a bank rejection).
 ch:=recipe->'choice';
 IF jsonb_typeof(ch)='object' THEN
   IF coalesce((ch->>'required')::boolean,false) AND nullif(NEW.data->>(ch->>'field'),'') IS NULL THEN RAISE EXCEPTION 'Choose the next step (%)', ch->>'field'; END IF;
   IF nullif(NEW.data->>(ch->>'field'),'') IS NOT NULL AND NOT (ch->'options') ? (NEW.data->>(ch->>'field')) THEN RAISE EXCEPTION 'Not an allowed choice for %', ch->>'field'; END IF;
 END IF;
 FOR field IN SELECT unnest(ARRAY['completed_by_call_id','completed_by_chat_id']) LOOP
 IF nullif(alkhoyool_private.sales_id(NEW.data->field),'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=alkhoyool_private.sales_id(NEW.data->field)::uuid AND m.name=CASE field WHEN 'completed_by_call_id' THEN 'phone_calls' ELSE 'chats' END AND alkhoyool_private.sales_id(r.data->'client_link')=cid::text) THEN RAISE EXCEPTION 'Interaction evidence belongs to another client or is unavailable'; END IF;
 END LOOP;
 -- A changed next action: a valid type and time, and why (docs/level-zero.md).
 ov:=NEW.data->'override_next_action';
 IF ov IS NOT NULL AND ov<>'null'::jsonb THEN
   IF jsonb_typeof(ov)<>'object' OR nullif(ov->>'type','') IS NULL OR nullif(ov->>'due_at','') IS NULL THEN RAISE EXCEPTION 'Choose the next task type and time'; END IF;
   IF coalesce((recipe->>'is_terminal')::boolean,false) THEN RAISE EXCEPTION 'A closing outcome has no next action to change'; END IF;
   IF alkhoyool_private.sales_type_config(cat,ov->>'type') IS NULL
      OR NOT EXISTS(SELECT 1 FROM alk_task_types tt WHERE tt.workspace_id=alkhoyool_private.workspace_of_kind('sales') AND tt.key=ov->>'type' AND tt.active) THEN
     RAISE EXCEPTION 'Unknown or inactive next task type %', ov->>'type'; END IF;
   BEGIN ov_due:=(ov->>'due_at')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Choose a valid time for the next action'; END;
   IF ov_due<now()-interval '1 hour' OR ov_due>now()+interval '366 days' THEN RAISE EXCEPTION 'The next action must be due within the coming year'; END IF;
   reason:=nullif(NEW.data->>'override_reason','');
   IF reason IS NULL OR reason NOT IN ('customer_request','better_time','waiting_on_customer','manager_instruction','other') THEN
     RAISE EXCEPTION 'Choose why the next action was changed'; END IF;
   note:=nullif(btrim(coalesce(NEW.data->>'override_note','')),'');
   IF reason='other' AND note IS NULL THEN RAISE EXCEPTION 'A note is required when the reason is "other"'; END IF;
   IF char_length(coalesce(note,''))>1000 THEN RAISE EXCEPTION 'The note is too long'; END IF;
   NEW.data:=NEW.data||jsonb_build_object('override_next_action',jsonb_build_object('type',ov->>'type','due_at',ov_due),'override_note',note,
     'override_by',coalesce(alkhoyool_private.sales_actor()::text,NEW.data->>'completed_by_user'),'override_at',now());
 ELSE
   NEW.data:=NEW.data-'override_next_action'-'override_reason'-'override_note';
 END IF;
 dflt:=alkhoyool_private.sales_next_action(NEW.data,cid,now());
 NEW.data:=NEW.data||jsonb_build_object('default_next_action',jsonb_strip_nulls(jsonb_build_object('kind',dflt->'kind','type',dflt->'type','due_at',dflt->'due_at',
   'assignee',dflt->'assignee','assignee_user_id',dflt->'assignee_user_id','rule',dflt->'rule','sequence',dflt->'sequence','step',dflt->'step')));
 NEW.data:=NEW.data||jsonb_build_object('whatsapp_state',NULL);
 END IF;
 ELSIF n='appointments' THEN
 IF nullif(NEW.data->>'appointment_date','') IS NULL THEN RAISE EXCEPTION 'Appointment time is required'; END IF;
 PERFORM (NEW.data->>'appointment_date')::timestamptz;
 ELSIF n='visits' AND TG_OP='INSERT' THEN
 -- Walk-in visits (no appointment) are allowed; the same client cannot have
 -- two visits to the same project on one day (workspace timezone).
 cid:=nullif(alkhoyool_private.sales_id(NEW.data->'client_id'),'')::uuid;
 vproject:=nullif(alkhoyool_private.sales_id(NEW.data->'project_id'),'');
 IF cid IS NOT NULL AND vproject IS NOT NULL THEN
   tz:=alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'));
   vday:=(coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()) AT TIME ZONE tz)::date;
   IF EXISTS(SELECT 1 FROM records v WHERE v.model_id=NEW.model_id AND v.id<>NEW.id AND alkhoyool_private.sales_id(v.data->'client_id')=cid::text
       AND alkhoyool_private.sales_id(v.data->'project_id')=vproject
       AND (coalesce(nullif(v.data->>'scheduled_datetime','')::timestamptz,v.created_at) AT TIME ZONE tz)::date=vday) THEN
     RAISE EXCEPTION 'This client''s visit to this project is already recorded for that day' USING ERRCODE='23505';
   END IF;
 END IF;
 END IF;
 RETURN NEW;
END $$;

-- ---------------------------------------------------------------- the task
-- One open call result per caller: another call from the same number joins it.
CREATE OR REPLACE FUNCTION alkhoyool_private.call_result_task(p public.call_logs, p_phone text, p_at timestamptz, p_client uuid, p_missed boolean,
  p_extra jsonb DEFAULT '{}'::jsonb) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE task uuid; c jsonb; dir public.alk_phone_directory; ev text := 'call_result:'||p.id::text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));
  SELECT id INTO task FROM public.records WHERE data->>'sales_event_key' = ev;
  IF task IS NOT NULL THEN RETURN task; END IF;
  SELECT r.id INTO task FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'followup_type') = 'register_call_result'
     AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress') AND public.ksa_phone_canon(r.data->>'caller_phone') = p_phone
   ORDER BY r.created_at, r.id LIMIT 1;
  IF task IS NOT NULL THEN
    UPDATE public.records SET data = data || jsonb_build_object('call_log_ids', coalesce(data->'call_log_ids', '[]'::jsonb) || to_jsonb(p.id::text),
        'call_count', coalesce((data->>'call_count')::int, 1) + 1, 'last_call_at', p_at)
      || CASE WHEN p_missed THEN '{}'::jsonb ELSE jsonb_strip_nulls(jsonb_build_object('call_missed', false, 'answered_call_id', p.id, 'answered_by', p.agent_user_id)) END
     WHERE id = task;
    RETURN task;
  END IF;
  IF p_client IS NOT NULL THEN SELECT data INTO c FROM public.records WHERE id = p_client; END IF;
  SELECT * INTO dir FROM public.alk_phone_directory WHERE phone = p_phone;
  task := gen_random_uuid();
  INSERT INTO public.records(id, model_id, data)
  SELECT task, m.id, jsonb_strip_nulls(jsonb_build_object(
      'client_id', p_client, 'client_name', coalesce(c->>'client_name', dir.name, p_phone), 'client_phone', coalesce(c->>'phone_number', p_phone),
      'caller_phone', p_phone, 'caller_kind', CASE WHEN p_client IS NOT NULL THEN 'client' ELSE dir.kind END, 'caller_known_name', dir.name,
      'followup_type', jsonb_build_array('register_call_result'), 'scheduled_datetime', p_at, 'followup_status', 'open', 'followup_number', 1,
      'sales_event_key', ev, 'sales_engine', 'alkhoyool-v1', 'priority', CASE WHEN p_missed THEN 'high' ELSE 'normal' END,
      'call_log_id', p.id, 'call_log_ids', jsonb_build_array(p.id::text), 'call_count', 1, 'call_at', p_at, 'last_call_at', p_at, 'call_missed', p_missed,
      -- An answered call goes to whoever answered it (sales_allocate: answered_inbound).
      'initial_contact_satisfied', CASE WHEN NOT p_missed THEN true END, 'handled_by', CASE WHEN NOT p_missed THEN p.agent_user_id END,
      'answered_call_id', CASE WHEN NOT p_missed THEN p.id END)) || p_extra
  FROM public.models m WHERE m.name = 'followups';
  RETURN task;
END $$;

-- An answered inbound call: its client's open task, else a call result.
CREATE OR REPLACE FUNCTION alkhoyool_private.call_result_answered(p public.call_logs, p_key text, p_phone text, p_client uuid, p_at timestamptz) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE open_task uuid; open_type text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));
  IF p_client IS NOT NULL THEN
    -- As sales_intake for an answered call: the customer replied, and the interaction is kept.
    PERFORM alkhoyool_private.sales_customer_replied(p_client, p_at, 'inbound_call');
    INSERT INTO public.alk_sales_interactions(event_key, client_id, source, payload)
    VALUES (p_key, p_client, 'inbound_call', jsonb_build_object('phone', p_phone, 'call_id', p.id, 'at', p_at, 'status', 'completed', 'agent_id', p.agent_user_id))
    ON CONFLICT (event_key) DO NOTHING;
    SELECT f.id, alkhoyool_private.sales_id(f.data->'followup_type') INTO open_task, open_type FROM public.records f JOIN public.models m ON m.id = f.model_id
     WHERE m.name = 'followups' AND alkhoyool_private.sales_id(f.data->'client_id') = p_client::text
       AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress')
     ORDER BY (alkhoyool_private.sales_id(f.data->'followup_type') = 'register_call_result') DESC,
       nullif(f.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, f.created_at, f.id
     LIMIT 1;
    IF open_task IS NOT NULL AND open_type <> 'register_call_result' THEN
      UPDATE public.records SET data = data || jsonb_strip_nulls(jsonb_build_object('client_called_call_id', p.id, 'client_called_at', p_at,
          'client_called_by', p.agent_user_id, 'client_called_by_name', nullif(p.agent_name, '')))
       WHERE id = open_task;
      RETURN open_task;
    END IF;
  END IF;
  RETURN alkhoyool_private.call_result_task(p, p_phone, p_at, p_client, false);
END $$;

-- As 20261010200100, except answered calls (and missed calls from numbers that
-- are not clients) leave the work above instead of a client and a booking call.
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_call(p public.call_logs) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); inbound boolean := p.direction = 'inbound'; result text; phone text; company text;
  at timestamptz := coalesce(p.creation_time, p.created_at); key text; cid uuid; matches uuid[]; err text; contact uuid; task uuid; answered_task uuid; due timestamptz;
  sr jsonb; t record; timing jsonb := '{}'::jsonb; ap jsonb;
BEGIN
  result := CASE WHEN p.status IN ('active','ringing') THEN NULL
                 WHEN p.status = 'completed' THEN CASE WHEN inbound THEN 'answered' ELSE 'outbound_answered' END
                 ELSE CASE WHEN inbound THEN 'missed' ELSE 'outbound_unanswered' END END;
  IF result IS NULL OR ws IS NULL OR NOT alkhoyool_private.capture_on(ws, at) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'call_logs' AND source_id = p.id::text) THEN RETURN NULL; END IF;
  phone := public.ksa_phone_canon(p.contact_phone);
  company := coalesce(public.ksa_phone_canon(CASE WHEN inbound THEN p.callee_number ELSE p.caller_number END), 'calls:'||p.provider);
  -- Personal numbers are stored only: no capture, tracking or standards.
  IF alkhoyool_private.sr_personal_number(ws, company) THEN RETURN NULL; END IF;
  key := CASE WHEN p.provider = 'maqsam' THEN 'maqsam:' ELSE 'call:' END||p.id::text||':'||CASE WHEN result = 'answered' THEN 'answered' ELSE 'missed' END;

  IF inbound THEN
    SELECT array_agg(r.id ORDER BY r.created_at, r.id) INTO matches FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'clients' AND phone IS NOT NULL AND public.ksa_phone_canon(r.data->>'phone_number') = phone;
    BEGIN
      IF phone IS NULL OR length(phone) < 8 THEN RAISE EXCEPTION 'A valid phone is required'; END IF;
      IF coalesce(array_length(matches, 1), 0) > 1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
      cid := matches[1];
      IF result = 'answered' THEN
        answered_task := alkhoyool_private.call_result_answered(p, key, phone, cid, at);
      ELSIF cid IS NOT NULL THEN
        -- A known client's missed call is recorded (no task here); it is called back below.
        cid := alkhoyool_private.sales_intake(key, 'inbound_call', jsonb_build_object('phone', phone, 'call_id', p.id, 'at', at, 'status', p.status));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      err := 'assignment_exception: '||SQLERRM; cid := NULL; answered_task := NULL;
    END;
  ELSE
    cid := alkhoyool_private.lz_client_by_phone(phone);
  END IF;

  INSERT INTO public.alk_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, exception, detail)
  VALUES (ws, 'call', CASE WHEN inbound THEN 'inbound' ELSE 'outbound' END, company, phone, at, 'call_logs', p.id::text, cid,
    alkhoyool_private.lz_client_owner(cid), CASE WHEN NOT inbound THEN true END,
    CASE WHEN result IN ('answered','outbound_answered') THEN p.agent_user_id END, CASE WHEN result IN ('answered','outbound_answered') THEN p.agent_name END,
    CASE WHEN result IN ('answered','outbound_answered') THEN coalesce(p.pickup_time, at) END, result, err,
    jsonb_build_object('provider', p.provider, 'status', p.status, 'duration_seconds', p.duration_seconds)
      || CASE WHEN answered_task IS NOT NULL THEN jsonb_build_object('result_task_id', answered_task) ELSE '{}'::jsonb END)
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL THEN RETURN NULL; END IF;

  IF result IN ('answered','outbound_answered') THEN
    PERFORM alkhoyool_private.response_satisfy(ws, phone, NULL, coalesce(p.pickup_time, at), p.agent_user_id, p.agent_name, 'answered_call', contact);
  ELSIF result = 'missed' THEN
    sr := alkhoyool_private.sr_rule(ws, 'missed_call_callback');
    IF sr IS NOT NULL THEN
      SELECT * INTO t FROM alkhoyool_private.sr_due(ws, sr, at);
      due := t.due_at;
      timing := jsonb_build_object('scheduled_datetime', coalesce(t.scheduled_at, at), 'service_rule', sr->>'key', 'service_what', 'missed_call_callback',
        'service_arrived_at', at, 'service_due_at', t.due_at, 'service_inside_hours', t.inside, 'service_responsible', sr->>'responsible');
      -- The apology: held until a reviewed sender exists and the owner approves (docs/level-zero.md).
      ap := sr->'apology';
      IF phone IS NOT NULL AND coalesce((ap->>'enabled')::boolean, false) THEN
        INSERT INTO public.alk_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, template, payload, dedupe_key, client_id, source_id, scheduled_for)
        VALUES (ws, 'missed_call_apology', 'whatsapp', 'official', phone, coalesce(nullif(ap->>'template_key',''), 'missed_call_apology'),
          jsonb_build_object('call_id', p.id, 'called_at', at, 'company_number', company, 'message_ar', ap->'message_ar', 'message_en', ap->'message_en', 'rule', sr->>'key'),
          'missed_call_apology:'||p.id::text, cid, p.id::text, at)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
    ELSE
      due := alkhoyool_private.callback_due(ws, at);
      timing := jsonb_build_object('scheduled_datetime', coalesce(due, at));
    END IF;
    IF cid IS NOT NULL THEN
      task := alkhoyool_private.sales_task(cid, 'missed_call_callback', coalesce((timing->>'scheduled_datetime')::timestamptz, due, at), 'callback:'||p.id::text,
        timing || jsonb_build_object('missed_call_id', p.id, 'priority', 'high', 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback'));
    ELSIF err IS NULL THEN
      -- Not a client (yet): call back, then record who called.
      task := alkhoyool_private.call_result_task(p, phone, at, NULL, true,
        timing || jsonb_build_object('missed_call_id', p.id, 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback'));
    END IF;
    UPDATE public.alk_contacts SET task_id = task, detail = detail || jsonb_build_object('callback_due_at', due, 'service_rule', sr->>'key',
      'inside_hours', (timing->>'service_inside_hours')::boolean) WHERE id = contact;
  END IF;
  RETURN contact;
END $$;

-- ---------------------------------------------------------------- recording who called
-- p_action: not_client {caller_kind supplier|contractor|other, caller_name?, note?}
--           maintenance {project_id, unit_id, caller_name?, note?}
--           interested {caller_name?, project_id?}  → the task stays open, now with its client
--           unreached {retry_at?}  → called back with no answer: try again at retry_at, or close
CREATE OR REPLACE FUNCTION alkhoyool_private.call_result_save(p_task uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE t public.records; d jsonb; actor uuid; phone text; cid uuid; matches uuid[]; created boolean := false; kind text; who text; note text;
  proj uuid; unit uuid; c jsonb; result text; retry timestamptz; calls uuid[]; evidence uuid; payload jsonb := coalesce(p_payload, '{}'::jsonb);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));
  actor := alkhoyool_private.sales_actor();
  IF actor IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups' FOR UPDATE OF r;
  IF t.id IS NULL OR alkhoyool_private.sales_id(t.data->'followup_type') IS DISTINCT FROM 'register_call_result' THEN RAISE EXCEPTION 'Not a call result task'; END IF;
  IF NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN RAISE EXCEPTION 'Sales record access denied' USING ERRCODE = '42501'; END IF;
  IF coalesce(t.data->>'followup_status', 'open') NOT IN ('open', 'in_progress') THEN RAISE EXCEPTION 'This call result is already recorded'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-save:'||p_task::text, 0));
  d := t.data;
  phone := public.ksa_phone_canon(coalesce(d->>'caller_phone', d->>'client_phone'));
  cid := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(d->'client_id'));
  who := nullif(btrim(coalesce(payload->>'caller_name', '')), '');
  note := nullif(btrim(coalesce(payload->>'note', '')), '');
  IF char_length(coalesce(who, '')) > 120 THEN RAISE EXCEPTION 'The name is too long'; END IF;
  IF char_length(coalesce(note, '')) > 1000 THEN RAISE EXCEPTION 'The note is too long'; END IF;
  SELECT array_agg(DISTINCT x::uuid) INTO calls FROM jsonb_array_elements_text(coalesce(d->'call_log_ids', '[]'::jsonb) || coalesce(to_jsonb(d->>'call_log_id'), '[]'::jsonb)) x
   WHERE x ~* '^[0-9a-f-]{36}$';

  IF p_action = 'unreached' THEN
    retry := nullif(payload->>'retry_at', '')::timestamptz;
    IF retry IS NOT NULL THEN
      IF retry < now() - interval '1 hour' OR retry > now() + interval '30 days' THEN RAISE EXCEPTION 'Choose a time within the coming month'; END IF;
      UPDATE public.records SET data = data || jsonb_build_object('scheduled_datetime', retry, 'due_explicit', true, 'fired_at', NULL,
          'callback_attempts', coalesce((data->>'callback_attempts')::int, 0) + 1, 'last_attempt_at', now(), 'last_attempt_by', actor)
       WHERE id = p_task;
      RETURN jsonb_build_object('status', 'rescheduled', 'scheduled_datetime', retry);
    END IF;
    result := 'caller_unreached';
  ELSIF p_action = 'not_client' THEN
    kind := payload->>'caller_kind';
    IF kind IS NULL OR kind NOT IN ('supplier', 'contractor', 'other') THEN RAISE EXCEPTION 'Choose who called'; END IF;
    IF cid IS NOT NULL THEN RAISE EXCEPTION 'This number belongs to a client'; END IF;
    IF phone IS NULL OR length(phone) < 8 THEN RAISE EXCEPTION 'The caller''s number is missing'; END IF;
    INSERT INTO public.alk_phone_directory AS x (phone, kind, name, note, classified_by, classified_at, source_task_id)
    VALUES (phone, kind, coalesce(who, nullif(d->>'caller_known_name', '')), note, actor, now(), p_task)
    ON CONFLICT ON CONSTRAINT alk_phone_directory_pkey DO UPDATE SET kind = excluded.kind, name = coalesce(excluded.name, x.name), note = coalesce(excluded.note, x.note),
      classified_by = excluded.classified_by, classified_at = excluded.classified_at, source_task_id = excluded.source_task_id;
    result := 'caller_' || kind;
  ELSIF p_action IN ('maintenance', 'interested') THEN
    proj := alkhoyool_private.lz_uuid(payload->>'project_id');
    unit := alkhoyool_private.lz_uuid(payload->>'unit_id');
    IF proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = proj AND m.name IN ('all_projects', 'our_projects')) THEN
      RAISE EXCEPTION 'Choose a project from the list'; END IF;
    IF p_action = 'maintenance' THEN
      IF proj IS NULL OR unit IS NULL THEN RAISE EXCEPTION 'Choose the project and the unit'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
                      WHERE r.id = unit AND m.name = 'units' AND alkhoyool_private.sales_id(r.data->'project_id') = proj::text) THEN
        RAISE EXCEPTION 'This unit is not in the chosen project'; END IF;
    END IF;
    IF cid IS NULL THEN
      IF phone IS NULL OR length(phone) < 8 THEN RAISE EXCEPTION 'The caller''s number is missing'; END IF;
      -- The number may have become a client since the call.
      SELECT array_agg(r.id ORDER BY r.created_at, r.id) INTO matches FROM public.records r JOIN public.models m ON m.id = r.model_id
       WHERE m.name = 'clients' AND public.ksa_phone_canon(r.data->>'phone_number') = phone;
      IF coalesce(array_length(matches, 1), 0) > 1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
      cid := matches[1];
      IF cid IS NULL THEN
        cid := gen_random_uuid(); created := true;
        INSERT INTO public.records(id, model_id, data, created_by_user_id)
        SELECT cid, m.id, jsonb_strip_nulls(jsonb_build_object('client_name', coalesce(who, nullif(d->>'caller_known_name', ''), phone), 'phone_number', phone,
            'initial_action', 'none', 'creation_source', 'inbound_call', 'client_sources', jsonb_build_array('inbound_call'),
            'main_project_id', proj, 'first_contact_at', coalesce(d->>'call_at', d->>'scheduled_datetime'))), actor
        FROM public.models m WHERE m.name = 'clients';
      END IF;
      SELECT data INTO c FROM public.records WHERE id = cid;
      -- The task and its calls now belong to the client (the client is server-owned on a task).
      PERFORM set_config('alk.sales_reassigning', 'true', true);
      UPDATE public.records SET data = data || jsonb_build_object('client_id', cid, 'client_name', c->>'client_name', 'client_phone', c->>'phone_number')
       WHERE id = p_task;
      PERFORM set_config('alk.sales_reassigning', 'false', true);
      UPDATE public.records r SET data = r.data || jsonb_build_object('client_link', cid)
        FROM public.models m WHERE m.id = r.model_id AND m.name = 'phone_calls' AND r.id = ANY (calls) AND nullif(r.data->>'client_link', '') IS NULL;
      UPDATE public.call_logs SET contact_id = cid WHERE id = ANY (calls) AND contact_id IS NULL;
      UPDATE public.alk_contacts SET client_id = cid, owner_user_id = coalesce(owner_user_id, alkhoyool_private.lz_client_owner(cid))
       WHERE source_table = 'call_logs' AND source_id = ANY (calls::text[]) AND client_id IS NULL;
    END IF;
    IF proj IS NOT NULL THEN
      UPDATE public.records SET data = data || jsonb_build_object('main_project_id', proj) WHERE id = cid AND nullif(data->>'main_project_id', '') IS NULL;
    END IF;
    IF p_action = 'interested' THEN
      UPDATE public.records SET data = data || jsonb_strip_nulls(jsonb_build_object('caller_kind', 'client', 'call_kind', 'interested',
          'classified_at', now(), 'classified_by', actor, 'outcome_notes', note)) WHERE id = p_task;
      RETURN jsonb_build_object('status', 'open', 'client_id', cid, 'client_created', created);
    END IF;
    -- Maintenance: an owner. The unit is kept on the profile; the outcome closes the client.
    UPDATE public.records SET data = data || jsonb_build_object('owned_project_id', proj, 'owned_unit_id', unit,
        'owned_unit_ids', (SELECT coalesce(jsonb_agg(DISTINCT v), '[]'::jsonb) FROM jsonb_array_elements_text(coalesce(data->'owned_unit_ids', '[]'::jsonb) || to_jsonb(unit::text)) v),
        'maintenance_requested_at', now())
     WHERE id = cid;
    result := 'maintenance_owner';
  ELSE
    RAISE EXCEPTION 'Unknown call result action';
  END IF;

  -- The call that reached the client is the evidence, when it is the client's.
  IF cid IS NOT NULL THEN
    SELECT r.id INTO evidence FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'phone_calls' AND r.id = coalesce(alkhoyool_private.lz_uuid(d->>'answered_call_id'), alkhoyool_private.lz_uuid(d->>'call_log_id'))
       AND alkhoyool_private.sales_id(r.data->'client_link') = cid::text;
  END IF;
  -- System outcomes: recorded by the engine, never offered as buttons.
  PERFORM set_config('alk.sales_sweeping', 'true', true);
  UPDATE public.records SET data = data || jsonb_strip_nulls(jsonb_build_object('call_result', result, 'followup_status', 'completed', 'actual_datetime', now(),
      'completed_by_user', actor, 'caller_kind', CASE WHEN p_action = 'not_client' THEN kind WHEN p_action = 'maintenance' THEN 'client' END,
      'call_kind', CASE WHEN p_action = 'maintenance' THEN 'maintenance' END, 'caller_name', who, 'outcome_notes', note,
      'maintenance_project_id', CASE WHEN p_action = 'maintenance' THEN proj END, 'maintenance_unit_id', CASE WHEN p_action = 'maintenance' THEN unit END,
      'completed_by_call_id', evidence))
   WHERE id = p_task;
  PERFORM set_config('alk.sales_sweeping', 'false', true);
  RETURN jsonb_build_object('status', 'completed', 'call_result', result, 'client_id', cid, 'client_created', created);
END $$;

CREATE OR REPLACE FUNCTION public.alk_call_result_save(p_task uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'alkhoyool_private', 'pg_temp'
AS $$ SELECT alkhoyool_private.call_result_save(p_task, p_action, p_payload) $$;

REVOKE ALL ON FUNCTION alkhoyool_private.call_result_task(public.call_logs, text, timestamptz, uuid, boolean, jsonb),
  alkhoyool_private.call_result_answered(public.call_logs, text, text, uuid, timestamptz),
  alkhoyool_private.call_result_save(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.call_result_save(uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_call_result_save(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_call_result_save(uuid, text, jsonb) TO authenticated;

-- ---------------------------------------------------------------- the task's calls (top of the task page)
-- The calls a task is about: the call(s) that made it, the missed call, or the
-- call a client made about it. The person who can see the task reads their time,
-- summary and transcript here (a number that is not a client has no client to
-- grant the usual call access), and may play their recordings (below).
CREATE OR REPLACE FUNCTION alkhoyool_private.task_call_ids(d jsonb) RETURNS uuid[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT coalesce(array_agg(DISTINCT x::uuid), '{}'::uuid[]) FROM (
    SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(d->'call_log_ids') = 'array' THEN d->'call_log_ids' ELSE '[]'::jsonb END) AS x
    UNION ALL SELECT unnest(ARRAY[d->>'call_log_id', d->>'answered_call_id', d->>'missed_call_id', d->>'client_called_call_id'])) s
  WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

CREATE OR REPLACE FUNCTION alkhoyool_private.task_calls(p_task uuid) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
DECLARE t public.records; pc uuid;
BEGIN
  IF alkhoyool_private.sales_actor() IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t.id IS NULL OR NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN RAISE EXCEPTION 'Sales record access denied' USING ERRCODE = '42501'; END IF;
  SELECT id INTO pc FROM public.models WHERE name = 'phone_calls';
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'direction', c.direction, 'status', c.status, 'at', c.creation_time,
        'duration_seconds', coalesce(c.duration_seconds, (r.data->>'duration_seconds')::numeric::int), 'agent_name', coalesce(nullif(c.agent_name, ''), r.data->>'agent_name'),
        'summary', coalesce(nullif(r.data->>'ai_summary', ''), nullif(r.data->>'maqsam_summary_ar', ''), nullif(c.summary, '')),
        'transcript', coalesce(nullif(r.data->>'transcription_text', ''), nullif(c.transcription->>'text', '')),
        'recording_status', r.data->>'maqsam_recording_status',
        'recording_file_id', (SELECT f.id FROM public.files f WHERE f.model_id = pc AND f.record_id = c.id AND f.storage_bucket = 'call-recordings'
                               ORDER BY f.created_at DESC LIMIT 1))
      ORDER BY c.creation_time DESC)
    FROM public.call_logs c LEFT JOIN public.records r ON r.id = c.id
    WHERE c.id = ANY (alkhoyool_private.task_call_ids(t.data))), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.alk_task_calls(p_task uuid) RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'alkhoyool_private', 'pg_temp'
AS $$ SELECT alkhoyool_private.task_calls(p_task) $$;

-- A call's recording may be played by whoever can see the task that call made
-- (or landed on) — captured calls only, through alk_contacts. Managers and
-- administrators keep their wider access (20261011235000).
CREATE OR REPLACE FUNCTION alkhoyool_private.call_recording_visible(p_call uuid) RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 COST 1000
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $$
  SELECT p_call IS NOT NULL AND alkhoyool_private.sales_member() AND EXISTS (
    SELECT 1 FROM public.alk_contacts c JOIN public.records t ON t.id = coalesce(c.task_id, alkhoyool_private.lz_uuid(c.detail->>'result_task_id'))
     WHERE c.source_table = 'call_logs' AND c.source_id = p_call::text AND alkhoyool_private.sales_record_access(t.model_id, t.id, t.data))
$$;

DROP POLICY IF EXISTS alk_call_task_recordings_read ON public.files;
CREATE POLICY alk_call_task_recordings_read ON public.files FOR SELECT TO authenticated
  USING (CASE WHEN storage_bucket = 'call-recordings' THEN alkhoyool_private.call_recording_visible(record_id) ELSE false END);
DROP POLICY IF EXISTS alk_call_task_recordings_read ON storage.objects;
CREATE POLICY alk_call_task_recordings_read ON storage.objects FOR SELECT TO authenticated
  USING (CASE WHEN bucket_id = 'call-recordings' THEN EXISTS (SELECT 1 FROM public.files f WHERE f.storage_bucket = objects.bucket_id
    AND f.storage_path = objects.name AND alkhoyool_private.call_recording_visible(f.record_id)) ELSE false END);

REVOKE ALL ON FUNCTION alkhoyool_private.task_call_ids(jsonb), alkhoyool_private.task_calls(uuid), alkhoyool_private.call_recording_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.task_calls(uuid), alkhoyool_private.call_recording_visible(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_task_calls(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_task_calls(uuid) TO authenticated;

COMMIT;
