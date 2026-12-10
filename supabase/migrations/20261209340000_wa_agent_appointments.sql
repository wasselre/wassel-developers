-- WhatsApp assistant v2 (9 Dec 2026): appointments.
-- Real customers asked to visit in 39 of 775 old-CRM chats. Until now the assistant could only
-- stage a visit request; it could not see the customer's booked appointments, and nothing sent
-- the visit reminders Sales already creates, or followed up after a visit.
--   1. The turn context carries the customer's open appointments (up to 5, from a day ago on).
--      Moving or cancelling one stays a visit_request for staff (payload change + appointment_id):
--      only staff change an appointment, through the Sales follow-up as today.
--   2. Two new assistant switches, both off by default:
--      followups.appointment_reminders: the assistant sends the WhatsApp reminders Sales queues
--        for a booked appointment (catalog appointment.reminders in "auto" mode), with {{project}}
--        and {{time}} filled in; a reminder whose appointment moved, closed or passed is cancelled.
--      followups.after_visit: when a visit is recorded, one thank-you message 3 hours later.
--   Both go through the same follow-up sender, so mode, hours, opt-out, the reply cap and the
--   line checks apply exactly as for the quiet-customer follow-ups.
-- In-place patches (pg_temp.fn_patch), so every earlier fix stays.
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

-- 1. The customer's open appointments, soonest first.
CREATE OR REPLACE FUNCTION app_private.wa_agent_appointments(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(q.x ORDER BY q.at), '[]'::jsonb) FROM (
    SELECT (a.data->>'appointment_date')::timestamptz at,
           jsonb_build_object('id', a.id, 'at', a.data->>'appointment_date', 'status', coalesce(a.data->>'appointment_status', 'scheduled'),
             'project_id', app_private.wa_agent_project(app_private.sales_id(a.data->'project_id')), 'project', p.data->>'project_name') x
      FROM public.records a JOIN public.models m ON m.id = a.model_id AND m.name = 'appointments'
      LEFT JOIN public.records p ON p.id = app_private.wa_agent_project(app_private.sales_id(a.data->'project_id'))
     WHERE p_client IS NOT NULL AND app_private.sales_id(a.data->'client_id') = p_client::text
       AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
       AND (a.data->>'appointment_date') ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}'
       AND (a.data->>'appointment_date')::timestamptz > now() - interval '1 day'
     ORDER BY 1 LIMIT 5) q
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_appointments(uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'memory',c.memory->'summary',$p$,
  $p$'memory',c.memory->'summary','appointments',app_private.wa_agent_appointments(c.client_id),$p$);

-- 2. The two switches are booleans inside followups.
SELECT pg_temp.fn_patch('app_private.wa_agent_settings_check(jsonb)',
  $p$WHERE x NOT IN ('enabled','gaps_days'))$p$,
  $p$WHERE x NOT IN ('enabled','gaps_days','appointment_reminders','after_visit')) OR jsonb_typeof(coalesce(f->'appointment_reminders','false'::jsonb)) <> 'boolean' OR jsonb_typeof(coalesce(f->'after_visit','false'::jsonb)) <> 'boolean'$p$);

-- 3. The follow-up sender also takes appointment reminders and the after-visit message.
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$job uuid; queued integer:=0;$p$,
  $p$job uuid; ap public.records; pname text; queued integer:=0;$p$,
  $p$IF NOT coalesce((p#>>'{followups,enabled}')::boolean,false) THEN RETURN$p$,
  $p$IF NOT (coalesce((p#>>'{followups,enabled}')::boolean,false) OR coalesce((p#>>'{followups,appointment_reminders}')::boolean,false) OR coalesce((p#>>'{followups,after_visit}')::boolean,false)) THEN RETURN$p$,
  $p$kind='sequence_step' AND payload->>'sequence'='assistant_follow_up'$p$,
  $p$(kind='sequence_step' AND payload->>'sequence'='assistant_follow_up' AND coalesce((p#>>'{followups,enabled}')::boolean,false)
     OR kind='sequence_step' AND payload->>'sequence'='assistant_after_visit' AND coalesce((p#>>'{followups,after_visit}')::boolean,false)
     OR kind='appointment_reminder' AND coalesce((p#>>'{followups,appointment_reminders}')::boolean,false))$p$,
  $p$  INSERT INTO public.app_wa_agent_jobs(session,chat_wid,status,claimed_version,policy_version,client_version,plan)$p$,
  $p$  IF o.kind='appointment_reminder' THEN
   -- The appointment must still be open, at the same time, and ahead.
   SELECT a.* INTO ap FROM public.records a WHERE a.id::text=o.payload->>'appointment_id';
   IF NOT FOUND OR coalesce(ap.data->>'appointment_status','scheduled') NOT IN ('scheduled','confirmed','rescheduled')
      OR (ap.data->>'appointment_date') !~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}'
      OR (ap.data->>'appointment_date')::timestamptz IS DISTINCT FROM (o.payload->>'appointment_date')::timestamptz
      OR (ap.data->>'appointment_date')::timestamptz<=now() THEN
    UPDATE public.app_customer_outbox SET status='cancelled',cancelled_at=now(),cancel_reason='appointment_changed' WHERE id=o.id; ended:=ended+1; CONTINUE;
   END IF;
   SELECT pr.data->>'project_name' INTO pname FROM public.records pr WHERE pr.id=app_private.wa_agent_project(app_private.sales_id(ap.data->'project_id'));
   txt:=replace(replace(txt,'{{project}}',coalesce(pname,'')),'{{time}}',to_char((ap.data->>'appointment_date')::timestamptz AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI'));
  END IF;
  INSERT INTO public.app_wa_agent_jobs(session,chat_wid,status,claimed_version,policy_version,client_version,plan)$p$);

-- 4. After a visit: one thank-you message, queued for the follow-up sender. Never blocks the visit.
CREATE OR REPLACE FUNCTION app_private.wa_agent_after_visit(p_client uuid, p_visit public.records) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE p jsonb; phone text; line text; pname text; at timestamptz;
BEGIN
  SELECT config INTO p FROM public.app_wa_agent_policy WHERE id;
  IF p_client IS NULL OR NOT coalesce((p#>>'{followups,after_visit}')::boolean, false) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_wa_agent_conversations WHERE client_id = p_client) THEN RETURN; END IF;
  phone := public.ksa_phone_canon((SELECT r.data->>'phone_number' FROM public.records r WHERE r.id = p_client));
  line := app_private.sales_outbox_line(p_client);
  IF phone IS NULL OR line IS NULL THEN RETURN; END IF;
  SELECT pr.data->>'project_name' INTO pname FROM public.records pr WHERE pr.id = app_private.wa_agent_project(app_private.sales_id(p_visit.data->'project_id'));
  at := greatest(now(), CASE WHEN (p_visit.data->>'scheduled_datetime') ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}' THEN (p_visit.data->>'scheduled_datetime')::timestamptz ELSE now() END) + interval '3 hours';
  INSERT INTO public.app_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, template, payload, dedupe_key, client_id, source_id, scheduled_for)
  VALUES (app_private.workspace_of_kind('sales'), 'sequence_step', 'whatsapp', line, phone, 'assistant_after_visit',
    jsonb_build_object('sequence', 'assistant_after_visit', 'step', 'after_visit', 'visit_id', p_visit.id,
      'message_ar', CASE WHEN pname IS NULL THEN 'شكراً لزيارتك اليوم. إذا عندك أي سؤال أنا حاضر.' ELSE 'شكراً لزيارتك مشروع ' || pname || ' اليوم. إذا عندك أي سؤال أنا حاضر.' END,
      'message_en', CASE WHEN pname IS NULL THEN 'Thank you for visiting today. If you have any question, I am here.' ELSE 'Thank you for visiting ' || pname || ' today. If you have any question, I am here.' END),
    'assistant_after_visit:' || p_visit.id::text, p_client, p_visit.id::text, at)
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'assistant after-visit message skipped: %', SQLERRM;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_after_visit(uuid, public.records) FROM PUBLIC, anon, authenticated;

-- The visit trigger calls it, next to completing the client's appointment.
SELECT pg_temp.fn_patch('app_private.sales_effects()',
  $p$ -- The visit completes the client's nearest open appointment (same project first).$p$,
  $p$ PERFORM app_private.wa_agent_after_visit(cid, NEW);
 -- The visit completes the client's nearest open appointment (same project first).$p$);

COMMIT;
