-- ManyChat messages no longer open «متابعة واتساب» tasks (owner, 2026-10-12).
--
-- Every WhatsApp message from an existing client — a typed message or a
-- button tap — went through sales_intake('manychat:…', 'whatsapp'), which
-- opened (or reopened) a whatsapp_follow_up task marked «العميل رد — دورك».
-- Nothing closed it when we replied; only recording a result by hand did. It
-- duplicated Level Zero's reply tracking, which opens only for messages that
-- need a person and closes on any reply (typed, flow from Live Chat, call).
-- 145 were open, all Ahmed's, all since go-live; 110 already answered.
--
-- alkhoyool_private.sales_intake: as 20261010023419, except an event from
-- ManyChat (manychat:… or manychat_catch_up:…) no longer creates the task. A
-- WhatsApp follow-up someone made on purpose (after a call, from the app) is
-- still marked replied; other sources are unchanged. The ManyChat-made tasks
-- still open are cancelled with cancel_reason 'reply_tracking'.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.sales_intake(p_event text, p_source text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE cid uuid; matches uuid[]; phone text; task uuid; existing uuid; c jsonb; stamp timestamptz; answered boolean; missed boolean;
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
 PERFORM alkhoyool_private.sales_customer_replied(cid,stamp,p_source);
 SELECT f.id INTO existing FROM records f JOIN models m ON m.id=f.model_id WHERE m.name='followups'
 AND alkhoyool_private.sales_id(f.data->'client_id')=cid::text AND alkhoyool_private.sales_id(f.data->'followup_type')='whatsapp_follow_up'
 AND coalesce(f.data->>'followup_status','open') IN ('open','in_progress') ORDER BY f.created_at,f.id LIMIT 1;
 -- A ManyChat message no longer opens a WhatsApp follow-up: Level Zero's reply
 -- tracking handles it. A follow-up someone made on purpose is still marked.
 IF existing IS NOT NULL THEN task:=existing;
 ELSIF p_event !~ '^manychat(_catch_up)?:' THEN task:=alkhoyool_private.sales_task(cid,'whatsapp_follow_up',stamp,p_event,'{"whatsapp_state":"replied"}'); END IF;
 IF task IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('whatsapp_state','replied','followup_status','open','client_messaged_at',stamp,'scheduled_datetime',stamp,'fired_at',NULL) WHERE id=task; END IF;
 PERFORM alkhoyool_private.sales_supersede(cid,coalesce((SELECT p.catalog->'milestones'->'customer_reply'->'supersedes' FROM alk_sales_policy p WHERE p.id),'[]'::jsonb),'customer_reply',task);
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

-- The ManyChat-made follow-ups still open: handled by the reply tracking.
DO $close$
DECLARE n int;
BEGIN
  UPDATE public.records r SET data = (r.data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled',
      'cancel_reason', 'reply_tracking', 'cancelled_at', now())
   WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'followups')
     AND alkhoyool_private.sales_id(r.data->'followup_type') = 'whatsapp_follow_up'
     AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     AND r.data->>'sales_event_key' ~ '^manychat(_catch_up)?:';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'ManyChat WhatsApp follow-ups closed: %', n;
END $close$;

COMMIT;
