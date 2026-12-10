-- WhatsApp assistant v2 (10 Dec 2026): seven new tools, each ending in something real for the team.
-- Approved by Saad. Read tools need only context; the four actions are made real here by the commit.
--   1. visit_times (read): the turn context carries the company's own visit calendar when it is set up
--      (app_private.site_slots: the website booking hours per weekday, slot length, capacity, notice and closed
--      days, less every booked visit), and as a fallback the team's days and hours (assistant policy) with the
--      open appointments of approved projects for the next 14 days (project and time only, never who).
--   2. similar_units, financing_estimate (read): no database change.
--   3. reserve_request: a row of app_reservation_requests (lead to keys, 20261103300500), source
--      whatsapp_assistant, made by the same reservation_request_create the website uses: the unit
--      attached, unit_unavailable when it is no longer open, and the client's owner gets a sales_request
--      task when the client has none open. Sales starts or declines it as any request.
--   4. callback_request: as a call request from the website (site_lead_task): the client's open call task is
--      brought forward to the asked time and labelled; with none open, a missed_call_callback task at that time.
--      The task's rep is notified.
--   5. lead_status: a review item for the rep (the client's stage is never written by the assistant).
--      not_now also stops the assistant's follow-ups and gives the rep a whatsapp_follow_up task on the
--      recontact date (30 days by default); lost stops the assistant's follow-ups.
--   6. send_brochure: the project's brochure PDF (a file linked to the project, category or name
--      brochure, PDF, may leave to clients, at most 15 MB), staged as media like unit plans. Studio
--      brochures count once released to the project (their link trigger refuses them before).
--   7. Questions (ask_rep), visit requests and changes (book_visit, change_visit) and visit reports (record_visit)
--      used to be review items only: a rep saw them only by opening the review list. Each now also makes a Sales
--      task and a notice to its rep (wa_agent_review_task); the review row stays for the answer relay.
--   8. lead_status carries the Sales result a rep would record (suggested_outcome, never saved by the assistant);
--      a hot lead notifies the rep.
--   9. The tick timer also wakes for due appointment reminders and after-visit messages.
-- Each action also leaves a review item, so the assistant's "waiting for the team" list shows it.
-- In-place patches (pg_temp.fn_patch), so every earlier fix to these functions stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- 2. financing_estimates: one boolean policy key (Settings → WhatsApp assistant), off unless the manager turns it on.
SELECT pg_temp.fn_patch('app_private.wa_agent_settings_check(jsonb)',
  $p$'broker_policy','handover','followups','knows_all_projects')$p$,
  $p$'broker_policy','handover','followups','knows_all_projects','financing_estimates')$p$,
  $p$IF p ? 'knows_all_projects' AND$p$,
  $p$IF p ? 'financing_estimates' AND jsonb_typeof(p->'financing_estimates') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid financing setting' USING ERRCODE='WS422'; END IF;
 IF p ? 'knows_all_projects' AND$p$);

-- Review items of the new kinds.
ALTER TABLE public.app_wa_agent_review DROP CONSTRAINT IF EXISTS app_wa_agent_review_kind_check;
ALTER TABLE public.app_wa_agent_review ADD CONSTRAINT app_wa_agent_review_kind_check
  CHECK (kind IN ('question','handoff','visit_request','visit_report','preferences','reserve_request','callback_request','lead_status'));

-- A reservation request may come from the WhatsApp assistant too.
ALTER TABLE public.app_reservation_requests DROP CONSTRAINT IF EXISTS app_reservation_requests_source_check;
ALTER TABLE public.app_reservation_requests ADD CONSTRAINT app_reservation_requests_source_check CHECK (source IN ('website', 'whatsapp_assistant'));
SELECT pg_temp.fn_patch('app_private.reservation_request_create(jsonb)',
  $p$IF src NOT IN ('website') THEN$p$,
  $p$IF src NOT IN ('website', 'whatsapp_assistant') THEN$p$);

-- 1. Open appointments of approved projects, next 14 days: project and time only.
CREATE OR REPLACE FUNCTION app_private.wa_agent_booked_visits() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', q.pid, 'at', q.at) ORDER BY q.at), '[]'::jsonb) FROM (
    SELECT app_private.wa_agent_project(app_private.sales_id(a.data->'project_id')) pid, (a.data->>'appointment_date')::timestamptz at
      FROM public.records a JOIN public.models m ON m.id = a.model_id AND m.name = 'appointments'
     WHERE coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
       AND (a.data->>'appointment_date') ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}'
       AND (a.data->>'appointment_date')::timestamptz BETWEEN now() - interval '1 hour' AND now() + interval '14 days'
     ORDER BY 2 LIMIT 500) q
   WHERE EXISTS (SELECT 1 FROM public.app_wa_agent_projects ap WHERE ap.project_id = q.pid AND ap.enabled)
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_booked_visits() FROM PUBLIC, anon, authenticated;

-- The company's visit calendar, or [] where it is not set up (or the website module is not installed).
CREATE OR REPLACE FUNCTION app_private.wa_agent_visit_slots() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE out_ jsonb;
BEGIN
  IF to_regprocedure('app_private.site_slots(timestamptz)') IS NULL THEN RETURN '[]'::jsonb; END IF;
  EXECUTE 'SELECT app_private.site_slots(now())' INTO out_;
  RETURN CASE WHEN jsonb_typeof(out_) = 'array' THEN out_ ELSE '[]'::jsonb END;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'assistant visit calendar unavailable: %', SQLERRM;
  RETURN '[]'::jsonb;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_visit_slots() FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'offers',app_private.wa_agent_client_offers(c.client_id),$p$,
  $p$'offers',app_private.wa_agent_client_offers(c.client_id),'visit_slots',app_private.wa_agent_visit_slots(),'booked_visits',app_private.wa_agent_booked_visits(),'team_hours',(SELECT jsonb_build_object('work_days',pol.config->'work_days','start_hour',pol.config->'start_hour','end_hour',pol.config->'end_hour') FROM public.app_wa_agent_policy pol WHERE pol.id),$p$);

-- 6. The project's brochure PDF, newest brochure first; NULL when it has none that may leave.
CREATE OR REPLACE FUNCTION app_private.wa_agent_project_brochure(p_project uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE f public.files; ok boolean;
BEGIN
  IF p_project IS NULL OR to_regclass('public.file_links') IS NULL THEN RETURN NULL; END IF;
  FOR f IN
    SELECT b.* FROM public.file_links l JOIN public.files b ON b.id = l.file_id
     WHERE l.record_id = p_project AND b.status = 'active' AND b.storage_bucket = 'wassel-files'
       AND lower(coalesce(b.mime_type, '')) = 'application/pdf'
       AND coalesce((to_jsonb(b)->>'size_bytes')::bigint, 0) <= 15000000
       AND (to_jsonb(b)->>'primary_category' = 'brochure' OR to_jsonb(b)->>'document_type' = 'brochure'
            OR (coalesce(to_jsonb(b)->>'title', '') || ' ' || coalesce(b.original_name, '')) ~* '(بروشور|كتي(ّ)?ب|brochure)')
       AND (coalesce(to_jsonb(b)->>'title', '') || ' ' || coalesce(b.original_name, '')) !~* '(سعر|أسعار|اسعار|قائمة الأسعار|price)'
     ORDER BY (to_jsonb(b)->>'primary_category' = 'brochure' OR to_jsonb(b)->>'document_type' = 'brochure') DESC,
       to_jsonb(b)->>'created_at' DESC NULLS LAST, b.id
     LIMIT 10
  LOOP
    ok := true;
    IF to_regprocedure('app_private.file_may_leave(public.files,text)') IS NOT NULL THEN
      EXECUTE 'SELECT app_private.file_may_leave($1, ''clients'')' INTO ok USING f;
    END IF;
    IF coalesce(ok, false) THEN RETURN f.id::text; END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_project_brochure(uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_project_media(uuid,jsonb)',
  $p$'photo_count', cardinality(app_private.wa_agent_project_photos(p_project)),$p$,
  $p$'photo_count', cardinality(app_private.wa_agent_project_photos(p_project)),
    'brochure_file', app_private.wa_agent_project_brochure(p_project) IS NOT NULL,$p$);

-- The claim and the last check before sending: a brochure must still be the project's brochure.
SELECT pg_temp.fn_patch('app_private.wa_agent_media_ok(jsonb)',
  $p$  ELSIF p->>'source' = 'project_photos' THEN$p$,
  $p$  ELSIF p->>'source' = 'brochure' THEN
    ok := f.id::text = app_private.wa_agent_project_brochure((p->>'project_id')::uuid);
  ELSIF p->>'source' = 'project_photos' THEN$p$);

-- 7. A notice to the rep who holds a task (else the client's owner), as the hand-over sends one; an alert when nobody holds it.
CREATE OR REPLACE FUNCTION app_private.wa_agent_task_notice(p_task uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text,
  p_event text, p_client uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE t jsonb; cl jsonb; rep uuid; who text;
BEGIN
  SELECT data INTO t FROM public.records WHERE id = p_task;
  SELECT data INTO cl FROM public.records WHERE id = coalesce(p_client, app_private.lz_uuid(app_private.sales_id(t->'client_id')));
  rep := coalesce(app_private.lz_uuid(app_private.sales_id(t->'sales_rep')), app_private.lz_uuid(app_private.sales_id(cl->'client_owner')));
  who := coalesce(nullif(t->>'client_name', ''), nullif(cl->>'client_name', ''), t->>'client_phone', cl->>'phone_number', '');
  IF rep IS NULL THEN
    PERFORM app_private.lz_alert('assistant_task_unassigned', 'warning', jsonb_build_object('task', p_task, 'client_id', p_client, 'kind', p_kind));
    RETURN NULL;
  END IF;
  PERFORM app_private.lz_notify(rep, p_kind, p_title_en || who, p_title_ar || who, p_body_en, p_body_ar, '/sales-workspace/work-queue', p_event || ':' || rep, now());
  RETURN rep;
EXCEPTION WHEN OTHERS THEN
  -- A notice is bookkeeping: the task and the turn stand without it.
  RAISE WARNING 'assistant task notice failed: %', SQLERRM;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_task_notice(uuid, text, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

-- 8. A review item that must reach a person becomes a Sales task too (the review row stays: relaying an answer
--    and the turn context read it). Never fails the turn: a failure is an alert, and the review item still stands.
--    question      -> promised_answer (one per question), due now.
--    visit_request -> as a website visit request (site_lead_task): the client's open call task brought forward to
--                     now and labelled with the asked time, else appointment_booking_call due now. The rep books
--                     the appointment from it (outcome appointment_booked); the assistant never confirms it.
--    change_visit  -> appointment_confirmation_call (one per request) naming the appointment and the change.
--    visit_report  -> follow_up_call_after_visit, labelled with the reported time.
CREATE OR REPLACE FUNCTION app_private.wa_agent_review_task(p_review uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE r public.app_wa_agent_review; task uuid; tz text; at_ timestamptz; pname text; extra jsonb; badge text; en text; ar text; open_task uuid;
BEGIN
  SELECT * INTO r FROM public.app_wa_agent_review WHERE id = p_review;
  IF r.id IS NULL OR r.client_id IS NULL OR r.kind NOT IN ('question', 'visit_request', 'visit_report') THEN RETURN NULL; END IF;
  tz := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  at_ := CASE WHEN r.payload->>'at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}' THEN (r.payload->>'at')::timestamptz END;
  SELECT nullif(p.data->>'project_name', '') INTO pname FROM public.records p WHERE p.id::text = r.payload->>'project_id';
  extra := jsonb_strip_nulls(jsonb_build_object('priority', 'high', 'assistant_review_id', r.id, 'assistant_review_kind', r.kind,
    'call_list_project_id', r.payload->>'project_id', 'assistant_customer_evidence', left(r.payload->>'customer_evidence', 500)));
  IF r.kind = 'question' THEN
    badge := 'واتساب: سؤال من العميل';
    task := app_private.sales_task_distinct(r.client_id, 'promised_answer', now(), 'assistant-question:' || r.id::text,
      extra || jsonb_build_object('due_explicit', true, 'assistant_question', left(r.payload->>'question', 1000)));
    en := 'The assistant needs your answer: '; ar := 'المساعد يحتاج إجابتك: ';
  ELSIF r.kind = 'visit_report' THEN
    badge := 'واتساب: زيارة يقول العميل إنها تمت' || coalesce(' ' || to_char(at_ AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI'), '') || coalesce(' · ' || pname, '');
    task := app_private.sales_task(r.client_id, 'follow_up_call_after_visit', now(), 'assistant-visit-report:' || r.id::text,
      extra || jsonb_build_object('due_explicit', true, 'assistant_visit_reported_at', at_));
    en := 'A customer says they visited: '; ar := 'عميل يقول إنه زار المشروع: ';
  ELSIF r.payload ? 'appointment_id' THEN
    badge := 'واتساب: ' || CASE WHEN r.payload->>'change' = 'cancel' THEN 'طلب إلغاء موعد' ELSE 'طلب تغيير موعد إلى ' || coalesce(to_char(at_ AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI'), '') END || coalesce(' · ' || pname, '');
    task := app_private.sales_task_distinct(r.client_id, 'appointment_confirmation_call', now(), 'assistant-visit-change:' || r.id::text,
      extra || jsonb_build_object('due_explicit', true, 'appointment_id', r.payload->>'appointment_id', 'assistant_visit_change', r.payload->>'change', 'assistant_visit_at', at_));
    en := CASE WHEN r.payload->>'change' = 'cancel' THEN 'A customer asks to cancel a visit: ' ELSE 'A customer asks to move a visit: ' END;
    ar := CASE WHEN r.payload->>'change' = 'cancel' THEN 'عميل يطلب إلغاء زيارة: ' ELSE 'عميل يطلب تغيير موعد زيارة: ' END;
  ELSE
    badge := 'واتساب: طلب زيارة' || coalesce(' ' || to_char(at_ AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI'), '') || coalesce(' · ' || pname, '');
    SELECT x.id INTO open_task FROM public.records x JOIN public.models mm ON mm.id = x.model_id
     WHERE mm.name = 'followups' AND app_private.sales_id(x.data->'client_id') = r.client_id::text
       AND app_private.sales_id(x.data->'followup_type') = ANY (app_private.call_task_types())
       AND coalesce(x.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     ORDER BY nullif(x.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
    IF open_task IS NOT NULL THEN
      UPDATE public.records SET data = data || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
          'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), now()))
       WHERE id = open_task;
      task := open_task;
    ELSE
      task := app_private.sales_task(r.client_id, 'appointment_booking_call', now(), 'assistant-visit:' || r.id::text, extra || jsonb_build_object('due_explicit', true));
    END IF;
    extra := extra || jsonb_strip_nulls(jsonb_build_object('assistant_visit_at', at_));
    en := 'A customer asks to visit: '; ar := 'عميل يطلب زيارة: ';
  END IF;
  -- The label and the assistant's fields also on a task the client already had.
  UPDATE public.records SET data = data || extra || jsonb_build_object('call_list_badge', left(badge, 200)) WHERE id = task;
  UPDATE public.app_wa_agent_review SET payload = payload || jsonb_build_object('task_id', task), updated_at = now() WHERE id = r.id;
  PERFORM app_private.wa_agent_task_notice(task, 'assistant_' || r.kind, en, ar,
    'Open the task in your work queue.', 'افتح المهمة في قائمة عملك.', 'assistant-review:' || r.id::text, r.client_id);
  RETURN task;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'assistant review task failed: %', SQLERRM;
  PERFORM app_private.lz_alert('assistant_review_task_failed', 'error', jsonb_build_object('review_id', p_review, 'error', SQLERRM));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_review_task(uuid) FROM PUBLIC, anon, authenticated;

-- 3 to 6. The commit.
SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$DECLARE j public.app_wa_agent_jobs;$p$,
  $p$DECLARE rq jsonb; quiet text; ctask uuid; tz text; rid uuid; ucode text; j public.app_wa_agent_jobs;$p$,
  $p$('project','unit_plan','project_photos','question','handoff','visit_request','visit_report','preferences','stop')$p$,
  $p$('project','unit_plan','project_photos','brochure','reserve_request','callback_request','lead_status','financing','question','handoff','visit_request','visit_report','preferences','stop')$p$,
  $p$  ELSIF a->>'kind'='stop' THEN$p$,
  $p$  ELSIF a->>'kind' IN ('brochure','reserve_request') AND a->>'project_id' IS NULL THEN RAISE EXCEPTION 'Project required' USING ERRCODE='WS422';
  ELSIF a->>'kind'='brochure' THEN
   IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.app_wa_agent_projects ap ON ap.project_id=r.id WHERE r.id=pid AND a->'revisions'->>r.id::text=r.version::text||':'||ap.version::text) THEN RAISE EXCEPTION 'Project facts changed' USING ERRCODE='WS409'; END IF;
   asset:=app_private.wa_agent_project_brochure(pid);
   IF asset IS NULL THEN RAISE EXCEPTION 'Brochure unavailable' USING ERRCODE='WS409'; END IF;
   INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','media','source','brochure','project_id',pid,'file_id',asset,'revisions',a->'revisions','language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1;
  ELSIF a->>'kind'='reserve_request' THEN
   IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=a->>'unit_id' AND m.name='units' AND app_private.wa_agent_project(app_private.sales_id(r.data->'project_id'))=pid) THEN RAISE EXCEPTION 'Unit outside project' USING ERRCODE='WS422'; END IF;
   BEGIN
    rq:=app_private.reservation_request_create(jsonb_build_object('client_id',c.client_id,'unit_id',a->>'unit_id','source','whatsapp_assistant','source_ref','wa-agent:'||j.id::text||':'||(a->>'unit_id'),
      'message',left(a->>'customer_evidence',1000),'lang',coalesce(p_plan->>'language','ar')));
   EXCEPTION WHEN OTHERS THEN
    rq:=jsonb_build_object('error',left(SQLERRM,300));
    PERFORM app_private.lz_alert('assistant_reservation_request_failed','error',jsonb_build_object('client_id',c.client_id,'unit_id',a->>'unit_id','error',SQLERRM));
   END;
   -- The rep's task names the unit (its code and project), whether the request made it or the client already had one open.
   ucode:=(SELECT coalesce(nullif(r.data->>'unit_code',''),nullif(r.data->>'code',''),r.id::text) FROM public.records r WHERE r.id::text=a->>'unit_id');
   BEGIN
    ctask:=coalesce(nullif(rq->>'task_id','')::uuid,(SELECT x.id FROM public.records x JOIN public.models mm ON mm.id=x.model_id WHERE mm.name='followups'
      AND app_private.sales_id(x.data->'client_id')=c.client_id::text AND coalesce(x.data->>'followup_status','open') IN ('open','in_progress','scheduled')
      ORDER BY nullif(x.data->>'scheduled_datetime','')::timestamptz NULLS LAST,x.created_at,x.id LIMIT 1));
    IF ctask IS NOT NULL THEN
     UPDATE public.records SET data=data||jsonb_build_object('assistant_reserve_unit_id',a->>'unit_id','assistant_reserve_unit_code',ucode,
       'call_list_badge',left('واتساب: طلب حجز '||ucode||coalesce(' · '||(SELECT nullif(pr.data->>'project_name','') FROM public.records pr WHERE pr.id=pid),''),200)) WHERE id=ctask;
    END IF;
   EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('assistant_reservation_label_failed','warning',jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
   END;
   INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,'reserve_request',a||jsonb_build_object('request',rq,'unit_code',ucode,'task_id',ctask));
  ELSIF a->>'kind'='callback_request' THEN
   IF a->>'at' IS NULL OR (a->>'at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}' OR (a->>'at')::timestamptz<=now() OR (a->>'at')::timestamptz>now()+interval '31 days' THEN RAISE EXCEPTION 'Invalid call time' USING ERRCODE='WS422'; END IF;
   ctask:=NULL;
   BEGIN
    tz:=app_private.ws_tz(app_private.workspace_of_kind('sales'));
    rq:=jsonb_build_object('priority','high','assistant_callback',true,'assistant_callback_at',(a->>'at')::timestamptz,
      'assistant_callback_note',left(coalesce(a->>'note',''),1000),'assistant_callback_evidence',left(coalesce(a->>'customer_evidence',''),500),
      'call_list_badge',left('واتساب: طلب اتصال '||to_char((a->>'at')::timestamptz AT TIME ZONE tz,'YYYY-MM-DD HH24:MI'),200));
    -- The client's open call task, as a website call request finds it (site_lead_task); else a new call-back task.
    SELECT x.id INTO ctask FROM public.records x JOIN public.models mm ON mm.id=x.model_id
     WHERE mm.name='followups' AND app_private.sales_id(x.data->'client_id')=c.client_id::text
       AND app_private.sales_id(x.data->'followup_type')=ANY(app_private.call_task_types())
       AND coalesce(x.data->>'followup_status','open') IN ('open','in_progress','scheduled')
     ORDER BY nullif(x.data->>'scheduled_datetime','')::timestamptz NULLS LAST,x.created_at,x.id LIMIT 1 FOR UPDATE OF x;
    IF ctask IS NOT NULL THEN
     UPDATE public.records SET data=data||rq||jsonb_build_object('original_due_at',coalesce(data->'original_due_at',data->'scheduled_datetime'),
       'scheduled_datetime',least(coalesce(nullif(data->>'scheduled_datetime','')::timestamptz,'infinity'::timestamptz),(a->>'at')::timestamptz)) WHERE id=ctask;
    ELSE
     ctask:=app_private.sales_task(c.client_id,'missed_call_callback',(a->>'at')::timestamptz,'assistant-callback:'||j.id::text,
       rq||jsonb_build_object('due_explicit',true,'scheduled_datetime',(a->>'at')::timestamptz));
    END IF;
    PERFORM app_private.wa_agent_task_notice(ctask,'assistant_callback','A customer asked to be called: ','طلب عميل أن تتصل به: ',
      'Open the task for the time they asked.','افتح المهمة لمعرفة الوقت الذي طلبه.','assistant-callback:'||j.id::text);
   EXCEPTION WHEN OTHERS THEN
    ctask:=NULL;
    PERFORM app_private.lz_alert('assistant_callback_task_failed','error',jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
   END;
   INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,'callback_request',a||jsonb_build_object('task_id',ctask));
  ELSIF a->>'kind'='financing' THEN
   -- A financing question (Sakani, a loan, eligibility) with the estimate: the rep gets the client's financing
   -- follow-up, due now; an open one is reused, never a second (scenario lab round 3). The assistant stays in the chat.
   ctask:=NULL;
   BEGIN
    ctask:=app_private.sales_task(c.client_id,'financing_follow_up',now(),'assistant-financing:'||j.id::text,
      jsonb_build_object('due_explicit',true,'assistant_financing',true,'assistant_financing_evidence',left(coalesce(a->>'customer_evidence',''),500),
        'call_list_badge',left('واتساب: سؤال تمويل · '||coalesce(a->>'customer_evidence',''),200)));
    PERFORM app_private.wa_agent_task_notice(ctask,'assistant_financing','A financing question on WhatsApp: ','سؤال تمويل على واتساب: ',
      'The assistant gave an estimate; the customer needs the financing steps.','أعطى المساعد تقديراً للقسط، والعميل يحتاج خطوات التمويل.','assistant-financing:'||j.id::text,c.client_id);
   EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('assistant_financing_task_failed','error',jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
   END;
  ELSIF a->>'kind'='lead_status' THEN
   IF coalesce(a->>'status','') NOT IN ('hot','warm','not_now','lost') OR (a->>'recontact_at' IS NOT NULL AND (a->>'status'<>'not_now' OR (a->>'recontact_at') !~ '^\d{4}-\d{2}-\d{2}$')) THEN RAISE EXCEPTION 'Invalid lead status' USING ERRCODE='WS422'; END IF;
   ctask:=NULL;
   IF a->>'status' IN ('not_now','lost') THEN quiet:=a->>'status'; END IF;
   IF a->>'status'='not_now' THEN
    -- The day 1/3/7 follow-ups end first, so the check-in below is never one of their own tasks (sales_task reuses an open one).
    PERFORM app_private.wa_agent_sequence_stop(c.client_id,'assistant_lead_not_now');
    BEGIN
     tz:=app_private.ws_tz(app_private.workspace_of_kind('sales'));
     ctask:=app_private.sales_task(c.client_id,'whatsapp_follow_up',
       (coalesce((a->>'recontact_at')::date,(now() AT TIME ZONE tz)::date+30)+time '10:00') AT TIME ZONE tz,'assistant-recontact:'||j.id::text,
       jsonb_build_object('due_explicit',true,'assistant_recontact',true,'assistant_lead_status_reason',left(coalesce(a->>'reason',''),500)));
     -- A task the rep already had keeps its date; it carries the date the customer named.
     UPDATE public.records SET data=data||jsonb_build_object('assistant_recontact',true,'assistant_recontact_at',coalesce(a->>'recontact_at',((now() AT TIME ZONE tz)::date+30)::text))
      WHERE id=ctask AND data->>'assistant_recontact_at' IS DISTINCT FROM coalesce(a->>'recontact_at',((now() AT TIME ZONE tz)::date+30)::text);
    EXCEPTION WHEN OTHERS THEN
     ctask:=NULL;
     PERFORM app_private.lz_alert('assistant_recontact_task_failed','warning',jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
    END;
   END IF;
   IF a->>'status'='hot' THEN
    -- A hot lead reaches the rep now, as a call due now in the work queue: the client's open call task is brought
    -- forward and labelled (site_lead_task's way), else a booking call is made. Scenario lab N6: a notice alone left no task.
    BEGIN
     rq:=jsonb_build_object('assistant_hot_lead',true,'call_list_badge',left('واتساب: عميل جاد · '||coalesce(nullif(a->>'customer_evidence',''),''),200));
     SELECT x.id INTO ctask FROM public.records x JOIN public.models mm ON mm.id=x.model_id
      WHERE mm.name='followups' AND app_private.sales_id(x.data->'client_id')=c.client_id::text
        AND app_private.sales_id(x.data->'followup_type')=ANY(app_private.call_task_types())
        AND coalesce(x.data->>'followup_status','open') IN ('open','in_progress','scheduled')
      ORDER BY nullif(x.data->>'scheduled_datetime','')::timestamptz NULLS LAST,x.created_at,x.id LIMIT 1 FOR UPDATE OF x;
     IF ctask IS NOT NULL THEN
      UPDATE public.records SET data=data||rq||jsonb_build_object('original_due_at',coalesce(data->'original_due_at',data->'scheduled_datetime'),
        'scheduled_datetime',least(coalesce(nullif(data->>'scheduled_datetime','')::timestamptz,'infinity'::timestamptz),now())) WHERE id=ctask;
     ELSE
      ctask:=app_private.sales_task(c.client_id,'appointment_booking_call',now(),'assistant-hot:'||j.id::text,rq||jsonb_build_object('due_explicit',true));
     END IF;
    EXCEPTION WHEN OTHERS THEN
     ctask:=NULL;
     PERFORM app_private.lz_alert('assistant_hot_lead_task_failed','error',jsonb_build_object('client_id',c.client_id,'error',SQLERRM));
    END;
    PERFORM app_private.wa_agent_task_notice(ctask,'assistant_hot_lead','A hot lead on WhatsApp: ','عميل جاد على واتساب: ',
      'Ready to visit or buy soon. Open the client and call.','جاهز للزيارة أو الشراء قريباً. افتح العميل واتصل به.','assistant-hot:'||j.id::text,c.client_id);
   END IF;
   -- The Sales result a rep would record (src/lib/salesProcess/outcomes.ts), proposed, never saved by the assistant.
   INSERT INTO public.app_wa_agent_review(job_id,session,chat_wid,client_id,kind,payload) VALUES(j.id,j.session,j.chat_wid,c.client_id,'lead_status',a||jsonb_build_object('task_id',ctask,
     'suggested_outcome',CASE a->>'status' WHEN 'hot' THEN 'interested' WHEN 'warm' THEN 'still_interested' WHEN 'not_now' THEN 'recontact_later' ELSE 'not_interested' END));
  ELSIF a->>'kind'='stop' THEN$p$,
  -- Questions, visit requests and visit reports: the review item as before, and now a task and a notice for the rep.
  $p$c.client_id,a->>'kind',a);$p$,
  $p$c.client_id,a->>'kind',a) RETURNING id INTO rid;
   IF a->>'kind' IN ('question','visit_request','visit_report') THEN PERFORM app_private.wa_agent_review_task(rid); END IF;$p$,
  -- not_now and lost: the assistant's own follow-ups stop, and this turn's reply does not restart them.
  $p$ ELSIF reply IS NOT NULL AND coalesce((p#>>'{followups,enabled}')::boolean,false)$p$,
  $p$ ELSIF reply IS NOT NULL AND quiet IS NULL AND coalesce((p#>>'{followups,enabled}')::boolean,false)$p$,
  $p$ IF c.client_id IS NOT NULL THEN UPDATE public.app_wa_agent_jobs SET client_version=$p$,
  $p$ IF quiet IS NOT NULL AND v_status='active' THEN PERFORM app_private.wa_agent_sequence_stop(c.client_id,'assistant_lead_'||quiet); END IF;
 IF c.client_id IS NOT NULL THEN UPDATE public.app_wa_agent_jobs SET client_version=$p$);

-- 9. The timer (app-wa-agent-tick) also wakes for due appointment reminders and after-visit messages, under the
--    same switches the follow-up sender (wa_agent_followup_tick, 20261209340000) uses. Before, only quiet-customer
--    follow-ups woke it, so these went out only when other work happened to wake it.
SELECT pg_temp.fn_patch('public.app_wa_agent_due()',
  $p$coalesce((SELECT (p.config #>> '{followups,enabled}')::boolean FROM public.app_wa_agent_policy p WHERE p.id), false)$p$,
  $p$EXISTS (SELECT 1 FROM public.app_wa_agent_policy p WHERE p.id AND (coalesce((p.config #>> '{followups,enabled}')::boolean, false)
               OR coalesce((p.config #>> '{followups,appointment_reminders}')::boolean, false) OR coalesce((p.config #>> '{followups,after_visit}')::boolean, false)))$p$,
  $p$o.kind = 'sequence_step' AND o.payload->>'sequence' = 'assistant_follow_up'$p$,
  $p$(SELECT (o.kind = 'sequence_step' AND o.payload->>'sequence' = 'assistant_follow_up' AND coalesce((x.config #>> '{followups,enabled}')::boolean, false))
                                  OR (o.kind = 'sequence_step' AND o.payload->>'sequence' = 'assistant_after_visit' AND coalesce((x.config #>> '{followups,after_visit}')::boolean, false))
                                  OR (o.kind = 'appointment_reminder' AND coalesce((x.config #>> '{followups,appointment_reminders}')::boolean, false))
                                FROM public.app_wa_agent_policy x WHERE x.id)$p$);

-- 10. The visit-day reminder's {{time}} is the time only, in the company's time zone, as the customer reads it:
--     «2:40 مساءً» / «2:40 pm». It was the full date and 24-hour time in Riyadh time (scenario lab, 10 Dec).
CREATE OR REPLACE FUNCTION app_private.wa_agent_clock(p_at timestamptz, p_lang text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
  SELECT to_char(l,'FMHH12:MI')||CASE WHEN p_lang='en' THEN CASE WHEN extract(hour FROM l)<12 THEN ' am' ELSE ' pm' END
                                      ELSE CASE WHEN extract(hour FROM l)<12 THEN ' صباحاً' ELSE ' مساءً' END END
    FROM (SELECT p_at AT TIME ZONE coalesce(app_private.ws_tz(app_private.workspace_of_kind('sales')),'Asia/Riyadh') l) t
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_clock(timestamptz,text) FROM PUBLIC;
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$'{{time}}',to_char((ap.data->>'appointment_date')::timestamptz AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI'))$p$,
  $p$'{{time}}',app_private.wa_agent_clock((ap.data->>'appointment_date')::timestamptz,lang))$p$);

COMMIT;
