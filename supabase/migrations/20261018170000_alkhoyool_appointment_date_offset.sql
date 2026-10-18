-- Appointment times with their offset (2026-10-18).
--
-- The booking form saved an appointment time without an offset
-- ("2026-10-15T19:00"). The browser shows it as Riyadh time, but the engine
-- cast it with ::timestamptz, as UTC, so it believed the appointment was three
-- hours later: the confirmation call, the "before the appointment" checks and
-- visit matching were off. The form now saves "2026-10-15T19:00:00+03:00".
--
-- 1. appointment_text(value, tz): the same moment written as wall-clock time
--    in tz with tz's offset ("YYYY-MM-DDTHH:MM:SS+03:00"). A value without an
--    offset is wall-clock time in tz (appointment_at, 20261018120000).
--
-- 2. Trigger aa_alk_appointment_time (before aa_alk_sales_guard): an
--    appointment time written any other way (the generic record form and table,
--    an outcome's new_appointment_datetime copied by the engine, a UTC "Z"
--    time) is saved in that form, so every ::timestamptz reader (sales_stranded,
--    bot_call_apply, the guard) reads the right moment.
--
-- 3. sales_effects: an appointment is moved when its moment changes, not its
--    text, so rewriting a time with its offset fires nothing. Its anchor and
--    the visit-to-appointment match also read the time with appointment_at.
--    sales_effects is the live definition 20261013220000 (prosrc md5
--    859732cc4804479ac2c9ec2fbfc11726 on 2026-10-18) with those reads changed;
--    nothing else.
--
-- 4. Existing appointment times are rewritten in that form. On 2026-10-18:
--    94 appointments, 84 already "+03:00", 7 without an offset (booked from
--    tasks 2026-10-13..17, all past: 6 no_show, 1 cancelled) and 3 in UTC "Z"
--    (booked 2026-10-13, past). The rewrite checks that no task, client, sales
--    event, next-action event or outbox row changed, that every moment is the
--    same, and that no time is left in another form; otherwise the migration
--    fails and nothing is applied. The previous text is in record history
--    (alk_record_history, appointments).
BEGIN;

-- ------------------------------------------------------------ appointment text
CREATE OR REPLACE FUNCTION alkhoyool_private.appointment_text(p text, p_tz text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN t IS NULL THEN p ELSE
      to_char(t AT TIME ZONE p_tz, 'YYYY-MM-DD"T"HH24:MI:SS')
      || CASE WHEN date_trunc('second', t) = t THEN '' ELSE to_char(t AT TIME ZONE p_tz, '.US') END
      || CASE WHEN m < 0 THEN '-' ELSE '+' END || lpad((abs(m) / 60)::text, 2, '0') || ':' || lpad((abs(m) % 60)::text, 2, '0')
    END
  FROM (SELECT t, round(extract(epoch FROM (t AT TIME ZONE p_tz) - (t AT TIME ZONE 'UTC')) / 60)::int AS m
          FROM (SELECT alkhoyool_private.appointment_at(p, p_tz) AS t) a) b $$;
REVOKE ALL ON FUNCTION alkhoyool_private.appointment_text(text, text) FROM PUBLIC;

-- ------------------------------------------------------- saved with the offset
CREATE OR REPLACE FUNCTION alkhoyool_private.appointment_time_offset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE v text := btrim(NEW.data->>'appointment_date'); fixed text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'appointments') THEN RETURN NEW; END IF;
  IF v !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' THEN RETURN NEW; END IF;
  BEGIN
    fixed := alkhoyool_private.appointment_text(v, alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales')));
  EXCEPTION WHEN others THEN
    RETURN NEW; -- not a time: the sales guard refuses it
  END;
  IF fixed IS DISTINCT FROM NEW.data->>'appointment_date' THEN
    NEW.data := jsonb_set(NEW.data, '{appointment_date}', to_jsonb(fixed));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.appointment_time_offset() FROM PUBLIC;

-- ------------------------------------------------------------- sales effects
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_effects()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE n text; cid uuid; typ text; result text; recipe jsonb; na jsonb; next_type text; next_due timestamptz; task uuid; appt uuid;
 stage text; status text; event text; extra jsonb; c jsonb; cat jsonb; routing jsonb; ws uuid; ov jsonb; explicit boolean;
 milestone text; ms jsonb; cr jsonb; idx bigint; anchor timestamptz; skip_creates boolean := false; owner uuid; key text; due timestamptz; latest timestamptz;
 run uuid; rem jsonb; src uuid; cancel_reminders boolean := false; phone text; fstatus text; reused jsonb;
BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RETURN NULL; END IF;
 SELECT p.catalog INTO cat FROM alk_sales_policy p WHERE p.id;
 ws:=alkhoyool_private.workspace_of_kind('sales');
 cid:=CASE WHEN n='clients' THEN NEW.id ELSE nullif(alkhoyool_private.sales_id(CASE WHEN n IN ('phone_calls','chats') THEN NEW.data->'client_link' ELSE NEW.data->'client_id' END),'')::uuid END;
 IF n='followups' AND TG_OP='INSERT' THEN
 routing:=alkhoyool_private.sales_allocate(NEW.id,cid,coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()));
 -- Allocation metadata is stamped through an internal update. Its mutation is
 -- allowed only while nested in this trigger, never by a client request.
 UPDATE records SET data=data||routing WHERE id=NEW.id;
 END IF;
 IF cid IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-client:'||cid::text,0));
 SELECT data INTO c FROM records WHERE id=cid;
 extra:='{}';
 IF n='clients' THEN
 IF TG_OP='INSERT' AND coalesce(NEW.data->>'initial_action','call')<>'none' THEN
 IF NEW.data->>'initial_action'='inbound_answered' THEN RETURN NULL; END IF;
 task:=alkhoyool_private.sales_task(cid,CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN 'whatsapp_follow_up' ELSE 'appointment_booking_call' END,
 coalesce(nullif(NEW.data->>'initial_action_at','')::timestamptz,now()),'initial:'||cid::text,
 CASE WHEN NEW.data->>'initial_action'='whatsapp' THEN '{"whatsapp_state":"replied"}'::jsonb ELSE '{}'::jsonb END
 ||CASE WHEN nullif(NEW.data->>'initial_action_at','') IS NOT NULL THEN '{"due_explicit":true}'::jsonb ELSE '{}'::jsonb END);
 END IF;
 RETURN NULL;
 ELSIF n='followups' THEN
 IF NEW.data->>'followup_status'<>'completed' OR (TG_OP='UPDATE' AND OLD.data->>'followup_status'='completed') THEN RETURN NULL; END IF;
 event:='complete:'||NEW.id::text;
 INSERT INTO alk_sales_events(event_key,client_id) VALUES(event,cid) ON CONFLICT DO NOTHING; IF NOT FOUND THEN RETURN NULL; END IF;
 typ:=alkhoyool_private.sales_id(NEW.data->'followup_type'); result:=NEW.data->>'call_result';
 recipe:=alkhoyool_private.sales_outcome(cat,typ,result,true);
 na:=alkhoyool_private.sales_next_action(NEW.data,cid,now());
 stage:=na->>'stage'; status:=na->>'status';
 run:=alkhoyool_private.lz_uuid(NEW.data->>'sequence_run_id');
 ov:=NEW.data->'override_next_action';
 -- The appointment this outcome confirms, moves or cancels (catalog appointment_status).
 IF nullif(recipe->>'appointment_status','') IS NOT NULL THEN
 appt:=nullif(alkhoyool_private.sales_id(NEW.data->'appointment_id'),'')::uuid;
 IF appt IS NOT NULL THEN
 UPDATE records SET data=data||jsonb_build_object('sales_outcome_followup_id',NEW.id,'appointment_status',recipe->>'appointment_status')||
 CASE WHEN recipe->>'appointment_status'='rescheduled' THEN jsonb_build_object('appointment_date',NEW.data->>'new_appointment_datetime') ELSE '{}'::jsonb END WHERE id=appt;
 ELSIF recipe->>'appointment_status'='rescheduled' THEN
 INSERT INTO records(model_id,data) SELECT id,jsonb_build_object('client_id',cid,'appointment_date',NEW.data->>'new_appointment_datetime','appointment_status','rescheduled','source_followup_id',NEW.id) FROM models WHERE name='appointments';
 END IF;
 END IF;
 -- Later contact outcomes never erase a reached milestone. A deliberate
 -- terminal outcome (lost/won) still applies, as does a human reopening a lead.
 IF alkhoyool_private.sales_stage_order(stage)>=0
 AND alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL AND alkhoyool_private.sales_stage_order(stage)>=0 THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 IF (recipe->>'is_terminal')::boolean IS TRUE THEN
   PERFORM alkhoyool_private.sales_supersede(cid,NULL,'terminal_outcome',NEW.id);
   PERFORM alkhoyool_private.sales_sequence_cancel_all(cid,'terminal_outcome:'||coalesce(result,'?'),NEW.id);
   PERFORM alkhoyool_private.sales_outbox_cancel(cid,NULL,'terminal_outcome:'||coalesce(result,'?'));
 END IF;
 IF jsonb_typeof(recipe->'supersedes')='array' THEN PERFORM alkhoyool_private.sales_supersede(cid,recipe->'supersedes','outcome:'||result,NEW.id); END IF;
 IF nullif(NEW.data->>'completed_by_call_id','') IS NOT NULL THEN UPDATE records SET data=data||jsonb_build_object('linked_followup_id',NEW.id) WHERE id=(NEW.data->>'completed_by_call_id')::uuid; END IF;
 -- A sequence step answered with any other outcome (or a changed next action)
 -- ends its sequence; the outcome's own next action applies.
 IF run IS NOT NULL AND (jsonb_typeof(ov)='object' OR coalesce(na->>'kind','none') NOT IN ('sequence_step','sequence_end')) THEN
   PERFORM alkhoyool_private.sales_sequence_cancel(run,'outcome:'||coalesce(result,'?'),NEW.id);
 END IF;
 IF jsonb_typeof(ov)='object' THEN
 -- The employee changed the next action (type and time) with a reason.
 next_type:=ov->>'type'; next_due:=(ov->>'due_at')::timestamptz; explicit:=true;
 extra:=CASE WHEN next_type=na->>'type' THEN coalesce(na->'extra','{}'::jsonb) ELSE jsonb_build_object('followup_number',1) END;
 INSERT INTO alk_next_action_events(client_id,task_id,kind,rule,detail) VALUES(cid,NEW.id,'override',coalesce(NEW.data->>'override_reason','?'),
 jsonb_build_object('default',NEW.data->'default_next_action','chosen',ov,'note',NEW.data->>'override_note','by',NEW.data->>'override_by'));
 ELSIF na->>'kind'='sequence' THEN
 PERFORM alkhoyool_private.sales_sequence_start(cid,na->>'sequence',now(),na->>'rule',NEW.id);
 ELSIF na->>'kind' IN ('sequence_step','sequence_end') THEN
 PERFORM alkhoyool_private.sales_sequence_advance(run,now(),'outcome:'||coalesce(result,'?'));
 ELSE
 next_type:=na->>'type'; next_due:=(na->>'due_at')::timestamptz; explicit:=coalesce((na->>'explicit')::boolean,false); extra:=coalesce(na->'extra','{}'::jsonb);
 IF na->>'assignee' IS DISTINCT FROM 'owner' AND nullif(na->>'assignee_user_id','') IS NOT NULL THEN
 PERFORM set_config('alk.sales_assign_to',na->>'assignee_user_id',true);
 PERFORM set_config('alk.sales_assign_rule','catalog_assignee:'||(na->>'assignee'),true);
 END IF;
 END IF;
 IF next_type IS NOT NULL THEN
 task:=alkhoyool_private.sales_task(cid,next_type,next_due,event,extra||jsonb_build_object('previous_followup_id',NEW.id,'due_explicit',explicit,
 'next_action_rule',CASE WHEN jsonb_typeof(ov)='object' THEN 'override:'||coalesce(NEW.data->>'override_reason','?') ELSE na->>'rule' END));
 -- Phase 3 gap: the chosen type already had an open task (sales_task reuses
 -- it). The employee's chosen time applies to that task.
 SELECT data INTO reused FROM records WHERE id=task;
 IF jsonb_typeof(ov)='object' AND reused->>'sales_event_key' IS DISTINCT FROM event THEN
   UPDATE records SET data=data||jsonb_build_object('scheduled_datetime',next_due,'due_explicit',true,'previous_followup_id',NEW.id,
     'next_action_rule','override:'||coalesce(NEW.data->>'override_reason','?'),'override_applied_from',NEW.id,'original_due_at',reused->'scheduled_datetime') WHERE id=task;
   INSERT INTO alk_next_action_events(client_id,task_id,kind,rule,detail) VALUES(cid,task,'override','reused_open_task',
     jsonb_build_object('from_task',NEW.id,'previous_due_at',reused->'scheduled_datetime','chosen_due_at',next_due));
 END IF;
 END IF;
 PERFORM set_config('alk.sales_assign_to','',true);
 PERFORM set_config('alk.sales_assign_rule','',true);
 RETURN NULL;
 END IF;
 -- Record activity cannot silently reopen a closed deal. A new human outcome
 -- is required, consistent with returning-customer intake.
 IF alkhoyool_private.sales_closed_stage(cat,c->>'client_stage') THEN RETURN NULL; END IF;
 anchor:=now();
 IF n='appointments' THEN
 appt:=NEW.id;
 -- A move is a different moment, not a different text: the same time written
 -- with its offset is not a move (20261018170000).
 IF TG_OP='INSERT' OR alkhoyool_private.appointment_at(NEW.data->>'appointment_date',alkhoyool_private.ws_tz(ws))
   IS DISTINCT FROM alkhoyool_private.appointment_at(OLD.data->>'appointment_date',alkhoyool_private.ws_tz(ws)) THEN
 stage:='موعد زيارة'; status:=CASE WHEN NEW.data->>'appointment_status'='rescheduled' THEN 'تمت إعادة الجدولة' ELSE 'تم حجز موعد' END;
 milestone:='appointment_booked'; anchor:=alkhoyool_private.appointment_at(NEW.data->>'appointment_date',alkhoyool_private.ws_tz(ws));
 -- Booked from a task (the booking form passes it as source_followup_id): the
 -- booking is that task's result «تم حجز موعد» (2026-10-13), before the
 -- milestone below cancels the client's other open booking work.
 IF TG_OP='INSERT' THEN
   src:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->'source_followup_id'));
   IF src IS NOT NULL THEN PERFORM alkhoyool_private.sales_complete_from_appointment(src,cid,NEW.id); END IF;
 END IF;
 cancel_reminders:=TG_OP='UPDATE';
 ELSIF NEW.data->>'appointment_status'='confirmed' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'confirmed' THEN
 status:='تم تأكيد الحضور';
 ELSIF NEW.data->>'appointment_status'='no_show' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'no_show' THEN
 status:='لم يحضر الموعد'; milestone:='appointment_no_show'; cancel_reminders:=true;
 ELSIF NEW.data->>'appointment_status'='cancelled' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'cancelled' THEN
 status:='تم إلغاء الموعد'; milestone:='appointment_cancelled'; cancel_reminders:=true;
 -- An outcome that cancelled the appointment creates its own next task.
 skip_creates:=NEW.data->>'sales_outcome_followup_id' IS NOT NULL;
 ELSIF NEW.data->>'appointment_status'='completed' AND (OLD.data->>'appointment_status') IS DISTINCT FROM 'completed' THEN
 cancel_reminders:=true;
 END IF;
 IF cancel_reminders THEN PERFORM alkhoyool_private.sales_appointment_reminders_cancel(NEW.id,cid,coalesce(milestone,'appointment_completed')||CASE WHEN milestone='appointment_booked' THEN ':moved' ELSE '' END); END IF;
 ELSIF n='visits' AND TG_OP='INSERT' THEN
 stage:='زيارة'; status:='زار المشروع'; milestone:='visit_recorded';
 ELSIF n='offer_prices' AND NEW.data->>'offer_status' IN ('sent','accepted','signed') AND (TG_OP='INSERT' OR coalesce(OLD.data->>'offer_status','') NOT IN ('sent','accepted','signed')) THEN
 status:=CASE WHEN NEW.data->>'offer_status'='accepted' THEN 'تم قبول العرض' WHEN NEW.data->>'offer_status'='signed' THEN 'تم توقيع عرض السعر' ELSE 'تم إرسال عرض السعر' END;
 milestone:='offer_issued';
 ELSIF n='reservations' AND NEW.data->>'reservation_status'='draft' AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM 'draft') THEN
 stage:='طلب حجز'; status:='تم إنشاء طلب حجز'; milestone:='reservation_created';
 -- Requested from a follow-up (the reservation tool opened on the task):
 -- the draft reservation is the request and completes that task.
 src:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(NEW.data->'source_followup_id'));
 IF src IS NOT NULL THEN PERFORM alkhoyool_private.sales_complete_from_reservation(src,cid,NEW.id); END IF;
 ELSIF n='reservations' AND NEW.data->>'reservation_status'='confirmed' AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM 'confirmed') THEN
 stage:='حجز'; status:='تم تأكيد الحجز';
 milestone:=CASE WHEN cat->'milestones' ? 'reservation_confirmed' THEN 'reservation_confirmed' ELSE 'reservation_created' END;
 ELSIF n='reservations' AND TG_OP='UPDATE' AND NEW.data->>'reservation_status'='draft' AND nullif(NEW.data->>'sent_at','') IS NOT NULL AND nullif(OLD.data->>'sent_at','') IS NULL THEN
 status:='تم إرسال نموذج الحجز'; milestone:='reservation_sent';
 ELSIF n='reservations' AND TG_OP='UPDATE' AND NEW.data->>'reservation_status'='draft'
   AND ((nullif(NEW.data->>'payment_evidence_file_id','') IS NOT NULL AND nullif(OLD.data->>'payment_evidence_file_id','') IS NULL)
     OR (nullif(NEW.data->>'signed_document_file_id','') IS NOT NULL AND nullif(OLD.data->>'signed_document_file_id','') IS NULL)) THEN
 status:=CASE WHEN nullif(NEW.data->>'payment_evidence_file_id','') IS NOT NULL AND nullif(OLD.data->>'payment_evidence_file_id','') IS NULL THEN 'تم استلام دفعة الحجز' ELSE 'تم توقيع نموذج الحجز' END;
 ELSIF n='reservations' AND NEW.data->>'reservation_status' IN ('cancelled','expired') AND (TG_OP='INSERT' OR OLD.data->>'reservation_status' IS DISTINCT FROM NEW.data->>'reservation_status') THEN
 status:=CASE
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='confirmed' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم تأكيد الحجز'
 WHEN EXISTS(SELECT 1 FROM records other WHERE other.model_id=NEW.model_id AND other.id<>NEW.id AND alkhoyool_private.sales_id(other.data->'client_id')=cid::text AND other.data->>'reservation_status'='draft' AND (other.data->>'expires_at')::timestamptz>now()) THEN 'تم إنشاء طلب حجز'
 WHEN NEW.data->>'reservation_status'='cancelled' THEN 'حجز ملغي' ELSE 'حجز منتهي' END;
 IF status IN ('حجز ملغي','حجز منتهي') THEN milestone:='reservation_closed'; END IF;
 ELSIF n='financing' AND (TG_OP='INSERT' OR NEW.data->>'financing_status' IS DISTINCT FROM OLD.data->>'financing_status') THEN
 fstatus:=NEW.data->>'financing_status';
 IF fstatus='completed' THEN stage:='الإفراغ'; milestone:='financing_completed';
 ELSE stage:='تمويل';
 status:=coalesce(nullif(cat->'financing'->'statuses'->fstatus->>'client_status',''),
   CASE WHEN fstatus='bank_submitted' THEN 'البنك' WHEN fstatus='valuation' THEN 'التقييم' ELSE 'تم بدء التمويل' END);
 milestone:='financing_started'; END IF;
 ELSIF n='ownership_transfer' AND (TG_OP='INSERT' OR NEW.data->>'transfer_status' IS DISTINCT FROM OLD.data->>'transfer_status') THEN
 IF NEW.data->>'transfer_status'='completed' THEN
 stage:='مغلق ناجح'; status:='تم الإفراغ'; milestone:='transfer_completed';
 ELSE stage:='الإفراغ';
 IF NEW.data->>'transfer_status'='form_issued' THEN status:='تم إصدار نموذج الإفراغ'; END IF;
 milestone:='transfer_started'; END IF;
 END IF;
 ms:=CASE WHEN milestone IS NOT NULL AND jsonb_typeof(cat->'milestones'->milestone)='object' THEN cat->'milestones'->milestone END;
 IF ms IS NOT NULL THEN
 IF ms->'supersedes'='"all"'::jsonb THEN PERFORM alkhoyool_private.sales_supersede(cid,NULL,milestone,NULL);
 ELSIF jsonb_typeof(ms->'supersedes')='array' THEN PERFORM alkhoyool_private.sales_supersede(cid,ms->'supersedes',milestone,NULL); END IF;
 IF coalesce((ms->>'ends_sequences')::boolean,false) THEN PERFORM alkhoyool_private.sales_sequence_cancel_all(cid,milestone,NULL); END IF;
 IF ms->'supersedes'='"all"'::jsonb THEN PERFORM alkhoyool_private.sales_outbox_cancel(cid,NULL,milestone); END IF;
 END IF;
 IF n='visits' AND TG_OP='INSERT' THEN
 -- The visit completes the client's nearest open appointment (same project first).
 UPDATE records SET data=data||jsonb_build_object('appointment_status','completed','completed_by_visit_id',NEW.id)
 WHERE id=coalesce(nullif(NEW.data->>'appointment_id','')::uuid,(SELECT a.id FROM records a JOIN models m ON m.id=a.model_id WHERE m.name='appointments' AND alkhoyool_private.sales_id(a.data->'client_id')=cid::text
 AND coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled') AND abs(extract(epoch FROM (alkhoyool_private.appointment_at(a.data->>'appointment_date',alkhoyool_private.ws_tz(ws))-coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()))))<259200
 ORDER BY (nullif(alkhoyool_private.sales_id(NEW.data->'project_id'),'') IS NOT NULL AND alkhoyool_private.sales_id(a.data->'project_id')=alkhoyool_private.sales_id(NEW.data->'project_id')) DESC,
   abs(extract(epoch FROM (alkhoyool_private.appointment_at(a.data->>'appointment_date',alkhoyool_private.ws_tz(ws))-now()))) LIMIT 1));
 END IF;
 IF alkhoyool_private.sales_stage_order(c->>'client_stage')>alkhoyool_private.sales_stage_order(stage) THEN stage:=NULL; END IF;
 IF stage IS NOT NULL OR status IS NOT NULL THEN UPDATE records SET data=data||jsonb_strip_nulls(jsonb_build_object('client_stage',stage,'client_status',status))
 ||CASE WHEN stage IS NOT NULL THEN jsonb_build_object('sales_milestones',coalesce(data->'sales_milestones','{}'::jsonb)||
 CASE WHEN coalesce(data->'sales_milestones','{}'::jsonb) ? stage THEN '{}'::jsonb ELSE jsonb_build_object(stage,now()) END) ELSE '{}'::jsonb END WHERE id=cid; END IF;
 owner:=alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c->'client_owner'));
 IF ms IS NOT NULL AND NOT skip_creates AND jsonb_typeof(ms->'creates')='array' THEN
 FOR cr,idx IN SELECT x.value,x.ordinality FROM jsonb_array_elements(ms->'creates') WITH ORDINALITY x LOOP
 CONTINUE WHEN (cr->>'only_on_insert')::boolean IS TRUE AND TG_OP<>'INSERT';
 CONTINUE WHEN cr ? 'only_before_stage_order' AND alkhoyool_private.sales_stage_order(c->>'client_stage')>=(cr->>'only_before_stage_order')::int;
 CONTINUE WHEN (cr->>'only_if_future')::boolean IS TRUE AND NOT (anchor>now());
 CONTINUE WHEN jsonb_typeof(cr->'when')='object' AND NOT alkhoyool_private.sales_when(cr->'when',NEW.data);
 IF cr ? 'delay_ref' THEN
   cr:=(cr-'delay_ref'-'delay_days')||jsonb_build_object('delay',jsonb_build_object('value',alkhoyool_private.sales_delay_ref(cat,cr->>'delay_ref',cid,NEW.data),'unit','days'));
 END IF;
 latest:=CASE WHEN (cr->>'only_if_future')::boolean IS TRUE THEN anchor END;
 due:=alkhoyool_private.sales_due(ws,cr,anchor,owner,latest);
 IF (cr->>'not_before_now')::boolean IS TRUE THEN due:=greatest(now(),due); END IF;
 key:=CASE WHEN milestone='appointment_booked' THEN 'appointment:'||NEW.id::text||':'||anchor::text||':'||coalesce(cr->>'key',idx::text)
   ELSE n||':'||NEW.id::text||':'||milestone||':'||coalesce(NEW.data->>'appointment_status',NEW.data->>'financing_status',NEW.data->>'reservation_status','created')||':'||coalesce(cr->>'key',idx::text) END;
 extra:=CASE WHEN jsonb_typeof(cr->'set')='object' THEN cr->'set' ELSE '{}'::jsonb END
   ||CASE WHEN nullif(cr->>'link','') IS NOT NULL THEN jsonb_build_object(cr->>'link',NEW.id) ELSE '{}'::jsonb END
   ||CASE WHEN nullif(cr->>'priority','') IS NOT NULL THEN jsonb_build_object('priority',cr->>'priority') ELSE '{}'::jsonb END
   ||CASE WHEN n='reservations' THEN jsonb_build_object('reservation_id',NEW.id) WHEN n='financing' THEN jsonb_build_object('financing_id',NEW.id,'financing_status',fstatus) ELSE '{}'::jsonb END
   ||jsonb_build_object('next_action_rule','milestone:'||milestone||':'||coalesce(cr->>'key',idx::text),'due_explicit',latest IS NOT NULL);
 task:=alkhoyool_private.sales_task(cid,cr->>'type',due,key,extra);
 END LOOP;
 END IF;
 -- Appointment reminders (catalog appointment.reminders): a task for the
 -- owner, or a held message in "auto" mode; only before the appointment.
 IF milestone='appointment_booked' AND NOT skip_creates AND jsonb_typeof(cat->'appointment'->'reminders')='array' AND anchor>now() THEN
 FOR rem IN SELECT value FROM jsonb_array_elements(cat->'appointment'->'reminders') LOOP
 CONTINUE WHEN NOT coalesce((rem->>'enabled')::boolean,false) OR nullif(rem->>'type','') IS NULL;
 -- Booked for the same day: no confirmation call (owner, 2026-10-13).
 CONTINUE WHEN coalesce(rem->>'channel','call')='call'
   AND (anchor AT TIME ZONE alkhoyool_private.ws_tz(ws))::date=(now() AT TIME ZONE alkhoyool_private.ws_tz(ws))::date;
 IF coalesce(rem->>'channel','call')='whatsapp' THEN
   -- A message: the configured time in the workspace timezone (when the
   -- customer receives it), not moved into anyone's shift.
   due:=(((anchor AT TIME ZONE alkhoyool_private.ws_tz(ws))::date
     +coalesce(nullif(rem->'delay'->>'value','')::int,nullif(rem->>'delay_days','')::int,0)
     +coalesce(nullif(rem->>'at_time','')::time,(alkhoyool_private.sales_config()->>'default_contact_time')::time)) AT TIME ZONE alkhoyool_private.ws_tz(ws));
 ELSE
   -- A call: inside the owner's covered time, before the appointment.
   due:=alkhoyool_private.sales_due(ws,rem,anchor,owner,anchor);
 END IF;
 due:=greatest(now(),due);
 CONTINUE WHEN due>=anchor;
 IF coalesce(rem->>'mode','task')='auto' THEN
   phone:=public.ksa_phone_canon(c->>'phone_number');
   IF phone IS NOT NULL THEN
     INSERT INTO alk_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,source_id,scheduled_for)
     VALUES (ws,'appointment_reminder','whatsapp',alkhoyool_private.sales_outbox_line(cid),phone,coalesce(rem->>'template_key','appointment_reminder'),
       jsonb_build_object('appointment_id',NEW.id,'appointment_date',anchor,'reminder',rem->>'key','message_ar',rem->'message_ar','message_en',rem->'message_en','owner',owner),
       'appointment:'||NEW.id::text||':'||anchor::text||':reminder:'||(rem->>'key'),cid,NEW.id::text,due)
     ON CONFLICT (dedupe_key) DO NOTHING;
   END IF;
 ELSE
   task:=alkhoyool_private.sales_task(cid,rem->>'type',due,'appointment:'||NEW.id::text||':'||anchor::text||':reminder:'||(rem->>'key'),
     jsonb_build_object('appointment_id',NEW.id,'appointment_reminder_key',rem->>'key','due_explicit',true,
       'next_action_rule','catalog:appointment.reminders.'||(rem->>'key'))
     ||jsonb_strip_nulls(jsonb_build_object('suggested_template',rem->>'template_key','suggested_message_ar',rem->>'message_ar','suggested_message_en',rem->>'message_en')));
 END IF;
 END LOOP;
 END IF;
 RETURN NULL;
END $function$;

DROP TRIGGER IF EXISTS aa_alk_appointment_time ON public.records;
CREATE TRIGGER aa_alk_appointment_time BEFORE INSERT OR UPDATE ON public.records
  FOR EACH ROW WHEN ((NEW.data->>'appointment_date') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$')
  EXECUTE FUNCTION alkhoyool_private.appointment_time_offset();

-- ------------------------------------------------ rewrite the existing times
DO $rewrite$
DECLARE
  tz text := alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'));
  appts uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  canonical constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$';
  targets uuid[]; clients text[]; before_state text; after_state text; moments text; moments_after text; n int; left_over int;
BEGIN
  SELECT coalesce(array_agg(id ORDER BY id), '{}'), coalesce(array_agg(DISTINCT alkhoyool_private.sales_id(data->'client_id')), '{}')
    INTO targets, clients
    FROM public.records
   WHERE model_id = appts AND nullif(btrim(data->>'appointment_date'), '') IS NOT NULL AND data->>'appointment_date' !~ canonical;
  -- Everything the engine could touch for these clients.
  before_state := (SELECT md5(coalesce(string_agg(r.id::text || r.data::text, ',' ORDER BY r.id), ''))
                     FROM public.records r JOIN public.models m ON m.id = r.model_id
                    WHERE (m.name = 'clients' AND r.id::text = ANY (clients))
                       OR (m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'client_id') = ANY (clients)))
    || '/' || (SELECT count(*) FROM public.records WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups'))
    || '/' || (SELECT count(*) FROM public.alk_sales_events) || '/' || (SELECT count(*) FROM public.alk_next_action_events)
    || '/' || (SELECT count(*) FROM public.alk_customer_outbox);
  moments := (SELECT string_agg(id::text || '=' || alkhoyool_private.appointment_at(data->>'appointment_date', tz)::text, ',' ORDER BY id)
                FROM public.records WHERE id = ANY (targets));

  UPDATE public.records SET data = data || jsonb_build_object('appointment_date', alkhoyool_private.appointment_text(data->>'appointment_date', tz))
   WHERE id = ANY (targets);
  GET DIAGNOSTICS n = ROW_COUNT;

  after_state := (SELECT md5(coalesce(string_agg(r.id::text || r.data::text, ',' ORDER BY r.id), ''))
                    FROM public.records r JOIN public.models m ON m.id = r.model_id
                   WHERE (m.name = 'clients' AND r.id::text = ANY (clients))
                      OR (m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'client_id') = ANY (clients)))
    || '/' || (SELECT count(*) FROM public.records WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups'))
    || '/' || (SELECT count(*) FROM public.alk_sales_events) || '/' || (SELECT count(*) FROM public.alk_next_action_events)
    || '/' || (SELECT count(*) FROM public.alk_customer_outbox);
  moments_after := (SELECT string_agg(id::text || '=' || (data->>'appointment_date')::timestamptz::text, ',' ORDER BY id)
                      FROM public.records WHERE id = ANY (targets));
  SELECT count(*) INTO left_over FROM public.records
   WHERE model_id = appts AND nullif(btrim(data->>'appointment_date'), '') IS NOT NULL AND data->>'appointment_date' !~ canonical;

  IF after_state IS DISTINCT FROM before_state THEN RAISE EXCEPTION 'Rewriting appointment times changed tasks, clients or events'; END IF;
  IF moments_after IS DISTINCT FROM moments THEN RAISE EXCEPTION 'Rewriting appointment times changed a moment'; END IF;
  IF left_over > 0 THEN RAISE EXCEPTION '% appointment times are still in another form', left_over; END IF;
  RAISE NOTICE 'appointment times rewritten with their offset: %', n;
END $rewrite$;

COMMIT;
