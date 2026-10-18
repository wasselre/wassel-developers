-- WhatsApp replies (owner, 2026-10-18).
--
-- 1. A client message marks a WhatsApp follow-up «العميل ردّ» only when it was
--    sent after the task was made. The ManyChat copy can arrive late (on
--    2026-10-13 a 20:01 tap was captured at 20:26), and sales_intake marked the
--    follow-up made at 20:24 as replied at 20:01, due at once.
-- 2. A button tap, or an answer to the bot's own question (registration name,
--    phone…), is the bot's conversation, not a reply to us: capture_manychat
--    passes bot_tap (mc_is_button_tap / mc_answers_bot_question) and
--    sales_intake then marks no follow-up, ends no sequence and supersedes
--    nothing. Level Zero reply tracking already ignored taps.
-- 3. A call result where the client was reached (anything but no_answer,
--    invalid_number, caller_unreached) on a call-channel task replaces the
--    client's older open WhatsApp check-ins: they are cancelled
--    (cancel_reason call_reached) and the client's WhatsApp sequence ends.
--    It runs before the engine, so a check-in the result schedules is a new one.
-- 4. Data: the follow-ups wrongly marked replied go back to normal check-ins
--    at their planned time (from the change history; 2 days later at 16:00
--    for one made before the history began); then rule 3 is applied to open
--    check-ins that a later reached call already answered.
--
-- sales_intake and capture_manychat are the live definitions with only these
-- changes (live md5 fba694d8… and b9c67424… before this migration).
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('alk-sales-transaction', 0));

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_intake(p_event text, p_source text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE cid uuid; matches uuid[]; phone text; task uuid; existing uuid; c jsonb; stamp timestamptz; answered boolean; missed boolean;
 bot boolean := coalesce((p_data->>'bot_tap')::boolean, false);
BEGIN
 IF p_source NOT IN ('lead_form','campaign','whatsapp','whatsapp_ad','inbound_call','missed_call') OR length(trim(p_event))=0 THEN RAISE EXCEPTION 'Invalid intake source or event'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 SELECT client_id INTO cid FROM alk_sales_interactions WHERE event_key=p_event; IF cid IS NOT NULL THEN RETURN cid; END IF;
 phone:=public.ksa_phone_canon(p_data->>'phone');
 IF phone IS NULL OR length(phone)<8 THEN RAISE EXCEPTION 'A valid phone is required'; END IF;
 SELECT array_agg(r.id ORDER BY r.created_at,r.id) INTO matches FROM records r JOIN models m ON m.id=r.model_id
 WHERE m.name='clients' AND public.ksa_phone_canon(r.data->>'phone_number')=phone;
 IF coalesce(array_length(matches,1),0)>1 THEN RAISE EXCEPTION 'Multiple clients match this phone; manager review required'; END IF;
 cid:=matches[1]; stamp:=coalesce(nullif(p_data->>'at','')::timestamptz,now());
 answered:=p_source='inbound_call' AND p_data->>'status'='completed'; missed:=p_source='missed_call';
 IF cid IS NULL THEN
 cid:=gen_random_uuid();
 INSERT INTO records(id,model_id,data) SELECT cid,id,jsonb_build_object('client_name',coalesce(p_data->>'name',phone),'phone_number',phone,
 'initial_action','none','creation_source',p_source,'client_sources',jsonb_build_array(p_source),
 'original_campaign_id',p_data->>'campaign_id','original_ad_id',p_data->>'ad_id','original_form_id',p_data->>'form_id',
 'main_project_id',p_data->>'main_project_id','campaign_id',p_data->>'campaign_id','ad_id',p_data->>'ad_id','form_id',p_data->>'form_id','form_project_id',p_data->>'project_id') FROM models WHERE name='clients';
 task:=alkhoyool_private.sales_task(cid,'appointment_booking_call',stamp,'initial:'||cid::text,
 jsonb_build_object('missed_call_id',CASE WHEN missed THEN p_data->>'call_id' END,'priority',CASE WHEN missed THEN 'high' ELSE 'normal' END,
 'initial_contact_satisfied',answered,'completed_by_call_id',CASE WHEN answered THEN p_data->>'call_id' END,
 'handled_by',CASE WHEN answered THEN p_data->>'agent_id' END));
 ELSE
 IF p_source IN ('whatsapp','whatsapp_ad') THEN
 UPDATE records SET data=data||jsonb_build_object('is_retired',false,'reactivated_at',stamp,'reactivation_source','whatsapp') WHERE id=cid AND data->>'is_retired'='true';
 -- A button tap or an answer to the bot's own question is the bot's conversation,
 -- not a reply to us (owner, 2026-10-18): it marks nothing and ends nothing.
 IF NOT bot THEN
 PERFORM alkhoyool_private.sales_customer_replied(cid,stamp,p_source);
 -- Only a follow-up that existed when the client wrote is answered by it: a
 -- message captured late (the ManyChat copy can lag) never marks a newer task.
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='whatsapp_follow_up'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') AND f.created_at<=stamp ORDER BY f.created_at,f.id LIMIT 1;
 -- A ManyChat message no longer opens a WhatsApp follow-up: Level Zero's reply
 -- tracking handles it. A follow-up someone made on purpose is still marked.
 IF existing IS NOT NULL THEN task:=existing;
 ELSIF p_event !~ '^manychat(_catch_up)?:' THEN task:=alkhoyool_private.sales_task(cid,'whatsapp_follow_up',stamp,p_event,'{"whatsapp_state":"replied"}'); END IF;
 IF task IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('whatsapp_state','replied','followup_status','open','client_messaged_at',stamp,'scheduled_datetime',stamp,'fired_at',NULL) WHERE id=task; END IF;
 PERFORM alkhoyool_private.sales_supersede(cid,coalesce((SELECT p.catalog->'milestones'->'customer_reply'->'supersedes' FROM alk_sales_policy p WHERE p.id),'[]'::jsonb),'customer_reply',task);
 END IF;
 ELSIF missed OR answered THEN
 IF answered THEN PERFORM alkhoyool_private.sales_customer_replied(cid,stamp,p_source); END IF;
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='appointment_booking_call'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') ORDER BY f.created_at,f.id LIMIT 1;
 task:=coalesce(existing,alkhoyool_private.sales_task(cid,'appointment_booking_call',stamp,p_event));
 UPDATE records SET data=data||jsonb_build_object('missed_call_id',CASE WHEN missed THEN p_data->>'call_id' END,
 'priority',CASE WHEN missed THEN 'high' ELSE 'normal' END,'initial_contact_satisfied',answered,'handled_by',CASE WHEN answered THEN p_data->>'agent_id' END,
 'completed_by_call_id',CASE WHEN answered THEN p_data->>'call_id' END,'scheduled_datetime',stamp) WHERE id=task;
 END IF;
 END IF;
 SELECT data INTO c FROM records WHERE id=cid;
 IF answered AND nullif(p_data->>'agent_id','') IS NOT NULL AND alkhoyool_private.sales_routable((p_data->>'agent_id')::uuid,alkhoyool_private.sales_task_type_id(alkhoyool_private.workspace_of_kind('sales'),'appointment_booking_call')) THEN
 PERFORM set_config('alk.sales_reassigning','true',true);
 UPDATE records SET data=data||jsonb_build_object('sales_rep',p_data->>'agent_id','handled_by',p_data->>'agent_id','coverage',alkhoyool_private.sales_id(c->'client_owner') IS DISTINCT FROM p_data->>'agent_id',
 'original_allocation_agent',(SELECT agent_id FROM alk_sales_allocations WHERE task_id=task),'routing_reason','answered_inbound') WHERE id=task;
 PERFORM set_config('alk.sales_reassigning','false',true);
 END IF;
 INSERT INTO alk_sales_interactions(event_key,client_id,source,payload) VALUES(p_event,cid,p_source,p_data);
 IF answered AND nullif(p_data->>'outcome','') IS NOT NULL THEN
 UPDATE records SET data=data||coalesce(p_data->'outcome_fields','{}'::jsonb)||jsonb_build_object('call_result',p_data->>'outcome','actual_datetime',stamp,'followup_status','completed') WHERE id=task;
 END IF;
 RETURN cid;
END $function$;

CREATE OR REPLACE FUNCTION alkhoyool_private.capture_manychat(p alkhoyool_manychat_items)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); c public.alkhoyool_manychat_contacts; phone text; company text; key text;
  cid uuid; contact uuid; human boolean; err text; ob uuid; reaction boolean;
BEGIN
  IF ws IS NULL OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN NULL; END IF;
  key := p.account_id||':'||p.contact_id||':'||p.source_event_id;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'alkhoyool_manychat_items' AND source_id = key) THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
  phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  company := 'manychat:'||p.account_id;
  -- A person's live-chat message, not a flow/automation/broadcast, and not a failed send.
  human := p.direction = 'out' AND p.payload->>'bot' = 'false' AND nullif(p.payload->'senderSource'->>'user_id','') IS NOT NULL
    AND nullif(p.payload->'model'->>'error_code','') IS NULL;
  reaction := coalesce(p.payload->>'kind','') IN ('reaction','protocol','revoked');

  IF phone IS NULL THEN err := 'missing_phone';
  ELSIF p.direction = 'in' AND NOT reaction THEN
    -- Find or create the client exactly as any WhatsApp intake (existing,
    -- lost, closed and retired clients attach to their record).
    BEGIN
      cid := alkhoyool_private.sales_intake('manychat:'||key, 'whatsapp', jsonb_build_object('phone', phone, 'at', p.occurred_at, 'name', nullif(c.display_name,''),
        'bot_tap', alkhoyool_private.mc_is_button_tap(p) OR alkhoyool_private.mc_answers_bot_question(p)));
    EXCEPTION WHEN OTHERS THEN
      err := 'assignment_exception: '||SQLERRM; cid := NULL;
    END;
  ELSE
    cid := coalesce((SELECT l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = p.account_id AND l.contact_id = p.contact_id),
      alkhoyool_private.lz_client_by_phone(phone));
  END IF;

  INSERT INTO public.alk_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, exception, detail)
  VALUES (ws, 'whatsapp', CASE WHEN p.direction = 'in' THEN 'inbound' ELSE 'outbound' END, company, phone, p.occurred_at, 'alkhoyool_manychat_items', key,
    cid, alkhoyool_private.lz_client_owner(cid), CASE WHEN p.direction = 'out' THEN human END, NULL,
    CASE WHEN human THEN nullif(p.payload->>'authorLabel','') END, CASE WHEN p.direction = 'out' THEN p.occurred_at END,
    CASE WHEN p.direction = 'in' THEN 'message' WHEN human THEN 'reply' ELSE 'automated' END, err,
    jsonb_build_object('manychat_account_id', p.account_id, 'manychat_contact_id', p.contact_id, 'source_event_id', p.source_event_id,
      'kind', p.payload->>'kind', 'text', left(p.text_content, 200), 'sender_source_id', p.payload->'senderSource'->>'user_id'))
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL OR phone IS NULL THEN RETURN contact; END IF;

  IF p.direction = 'in' AND NOT reaction THEN
    ob := alkhoyool_private.response_arrival(ws, 'whatsapp', company, phone, cid, contact, p.occurred_at);
    UPDATE public.alk_contacts SET obligation_id = ob WHERE id = contact;
  ELSIF human THEN
    PERFORM alkhoyool_private.response_satisfy(ws, phone, company, p.occurred_at, NULL, nullif(p.payload->>'authorLabel',''), 'human_reply', contact);
  END IF;
  RETURN contact;
END $function$;

-- ------------------------------------------------- a reached call replaces older check-ins
CREATE OR REPLACE FUNCTION alkhoyool_private.wa_checkins_replaced_by_call(p_client uuid, p_call_task uuid, p_before timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
  WITH done AS (
    UPDATE public.records r SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'call_reached',
        'cancelled_at', now(), 'replaced_by_call_task', p_call_task)
     WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND alkhoyool_private.sales_id(data->'client_id') = p_client::text
       AND alkhoyool_private.sales_id(data->'followup_type') = 'whatsapp_follow_up'
       AND coalesce(data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
       AND r.created_at < p_before
    RETURNING r.id)
  SELECT array_agg(id) INTO ids FROM done;
  IF ids IS NOT NULL THEN
    INSERT INTO public.alk_next_action_events(client_id, kind, rule, detail)
    VALUES (p_client, 'superseded', 'call_reached', jsonb_build_object('tasks', to_jsonb(ids), 'types', '["whatsapp_follow_up"]'::jsonb, 'call_task', p_call_task));
  END IF;
  RETURN coalesce(cardinality(ids), 0);
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.wa_checkins_replaced_by_call(uuid, uuid, timestamptz) FROM PUBLIC;

-- Results that mean the client was not reached.
CREATE OR REPLACE FUNCTION alkhoyool_private.call_result_reached(p_result text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(p_result, '') IS NOT NULL AND p_result NOT IN ('no_answer', 'invalid_number', 'caller_unreached')
$$;

CREATE OR REPLACE FUNCTION alkhoyool_private.wa_checkin_call_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE typ text; channel text; cid uuid;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NULL; END IF;
  IF NEW.data->>'followup_status' IS DISTINCT FROM 'completed' OR OLD.data->>'followup_status' = 'completed' THEN RETURN NULL; END IF;
  IF NOT alkhoyool_private.call_result_reached(NEW.data->>'call_result') THEN RETURN NULL; END IF;
  typ := alkhoyool_private.sales_id(NEW.data->'followup_type');
  SELECT t->>'primary_channel' INTO channel FROM public.alk_sales_policy p, jsonb_array_elements(p.catalog->'followup_types') t WHERE p.id AND t->>'type' = typ LIMIT 1;
  IF coalesce(channel, CASE WHEN typ LIKE '%\_call' OR typ LIKE '%call\_%' THEN 'call' END) IS DISTINCT FROM 'call' THEN RETURN NULL; END IF;
  cid := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->'client_id'));
  IF cid IS NULL THEN RETURN NULL; END IF;
  BEGIN
    PERFORM alkhoyool_private.wa_checkins_replaced_by_call(cid, NEW.id, now());
    PERFORM alkhoyool_private.sales_sequence_cancel_all(cid, 'call_reached', NEW.id);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('wa_checkin_call_failed', 'error', jsonb_build_object('task', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.wa_checkin_call_trigger() FROM PUBLIC;
-- Before zz_alk_sales_effects (triggers run in name order): the older check-ins go first, so
-- the result's own next step (sales_task reuses an open task of the same type) is a fresh one.
DROP TRIGGER IF EXISTS zz_alk_reached_call_checkins ON public.records;
CREATE TRIGGER zz_alk_reached_call_checkins AFTER UPDATE ON public.records
  FOR EACH ROW WHEN (NEW.data->>'followup_status' = 'completed' AND OLD.data->>'followup_status' IS DISTINCT FROM 'completed') EXECUTE FUNCTION alkhoyool_private.wa_checkin_call_trigger();

-- ---------------------------------------------------------------------- data
-- The follow-ups marked replied by a message older than the task: back to normal check-ins.
DO $fix$
DECLARE r record; planned timestamptz; n int := 0;
BEGIN
  FOR r IN SELECT f.id, f.created_at, f.data FROM public.records f
     WHERE f.model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND alkhoyool_private.sales_id(f.data->'followup_type') = 'whatsapp_follow_up'
       AND f.data->>'whatsapp_state' = 'replied' AND coalesce(f.data->>'followup_status', 'open') IN ('open', 'in_progress')
       AND nullif(f.data->>'client_messaged_at', '') IS NOT NULL AND (f.data->>'client_messaged_at')::timestamptz < f.created_at
  LOOP
    -- The due time it was made with (change history), else 2 days later at 16:00 Riyadh.
    SELECT nullif(h.after->>'scheduled_datetime', '')::timestamptz INTO planned FROM public.alk_record_history h
     WHERE h.record_id = r.id AND h.op = 'create' ORDER BY h.at LIMIT 1;
    planned := coalesce(planned, ((r.created_at AT TIME ZONE 'Asia/Riyadh')::date + 2 + time '16:00') AT TIME ZONE 'Asia/Riyadh');
    UPDATE public.records SET data = (data - 'whatsapp_state' - 'client_messaged_at') || jsonb_build_object('scheduled_datetime', planned,
        'reply_marking_corrected', jsonb_build_object('at', now(), 'was_client_messaged_at', r.data->>'client_messaged_at', 'was_due', r.data->>'scheduled_datetime'))
     WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Replied markings corrected: %', n;
END $fix$;

-- Open check-ins that a later reached call on the same client already answered.
DO $retro$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT DISTINCT ON (w.id) w.id AS checkin, c.id AS call_task, alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(w.data->'client_id')) AS cid
      FROM public.records w
      JOIN public.records c ON c.model_id = w.model_id
       AND alkhoyool_private.sales_id(c.data->'client_id') = alkhoyool_private.sales_id(w.data->'client_id')
       AND c.data->>'followup_status' = 'completed' AND alkhoyool_private.call_result_reached(c.data->>'call_result')
       AND nullif(c.data->>'actual_datetime', '') IS NOT NULL AND (c.data->>'actual_datetime')::timestamptz > w.created_at
       AND (SELECT t->>'primary_channel' FROM public.alk_sales_policy p, jsonb_array_elements(p.catalog->'followup_types') t
             WHERE p.id AND t->>'type' = alkhoyool_private.sales_id(c.data->'followup_type') LIMIT 1) = 'call'
     WHERE w.model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND alkhoyool_private.sales_id(w.data->'followup_type') = 'whatsapp_follow_up'
       AND coalesce(w.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     ORDER BY w.id, (c.data->>'actual_datetime')::timestamptz
  LOOP
    UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'call_reached',
        'cancelled_at', now(), 'replaced_by_call_task', r.call_task)
     WHERE id = r.checkin;
    INSERT INTO public.alk_next_action_events(client_id, kind, rule, detail)
    VALUES (r.cid, 'superseded', 'call_reached', jsonb_build_object('tasks', jsonb_build_array(r.checkin), 'types', '["whatsapp_follow_up"]'::jsonb, 'call_task', r.call_task, 'backfill', true));
    PERFORM alkhoyool_private.sales_sequence_cancel_all(r.cid, 'call_reached', r.call_task);
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Check-ins replaced by an earlier reached call: %', n;
END $retro$;

COMMIT;
