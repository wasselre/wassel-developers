-- Appointments (owner, 2026-10-18):
--
-- 1. No WhatsApp reminder on the appointment day «تذكير بالموعد» for now: the
--    catalog reminder appointment.reminders[day_whatsapp] is switched off (a
--    catalog version row records it; Settings can switch it back on). Any open
--    reminder task is cancelled. The day-before confirmation call is unchanged.
--
-- 2. A no-show is decided the next day. The sweep marked an appointment
--    «لم يحضر» no_show_grace_minutes (120) after its time, so the recovery call
--    appeared the same evening. Now it is marked once the appointment's day has
--    ended in the workspace timezone (and the grace has passed), so the
--    recovery call «استعادة موعد فائت» is created the next day, in the owner's
--    next period as before, only when no visit was recorded by then.
--    An appointment time saved without an offset ("2026-10-15T19:00", as the
--    booking form saves it) is read as workspace time for this rule.
--
-- 3. A visit recorded later clears the no-show. The visit already cancelled
--    the client's open recovery calls (catalog visit_recorded supersedes
--    no_show_recovery_call) but left the appointment «لم يحضر». Trigger
--    zz_alk_visit_clears_no_show (after zz_alk_sales_effects): when the visit
--    completed no appointment, the client's latest no-show appointment from
--    the 30 days before the visit (same project first) becomes completed
--    (completed_by_visit_id, no_show_cleared_at), and its recovery call is
--    cancelled (cancel_reason visit_recorded), also for a client in a closed
--    stage, where the engine does nothing.
--
-- 4. Old appointments are closed. 65 appointments from before go-live
--    (2025-07-20 .. 2026-02-14, created before task_scope.automatic_since)
--    were never resolved and filled the My Work appointments tab. They become
--    «منتهي» (completed) with closed_reason legacy_unresolved and their
--    previous status in status_before_close. «completed» is the one status the
--    engine treats as quiet: no milestone, no client status, no task
--    (cancelled would start the appointment_cancelled booking call).
--
-- sales_sweep is the live definition (20261011110000) with the no-show
-- condition changed. sales_effects is not replaced.
BEGIN;

-- ------------------------------------------------------------ appointment time
-- The moment an appointment value means: a value with an offset as written; a
-- value without one is wall-clock time in p_tz. NULL for an empty value.
CREATE OR REPLACE FUNCTION alkhoyool_private.appointment_at(p text, p_tz text) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN nullif(btrim(p), '') IS NULL THEN NULL
    WHEN btrim(p) ~ '\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|z|[+-]\d{2}(:?\d{2})?)$' THEN btrim(p)::timestamptz
    ELSE btrim(p)::timestamp AT TIME ZONE p_tz
  END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.appointment_at(text, text) FROM PUBLIC;

-- ------------------------------------------------------------------- sweep
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_sweep(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$ DECLARE r record; total int:=0; grace int; since timestamptz; tz text; BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM set_config('alk.sales_sweeping','true',true);
 grace:=(alkhoyool_private.sales_config()->>'no_show_grace_minutes')::int;
 tz:=alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'));
 -- Only work created since go-live (NULL scope = everything, as before).
 since:=(SELECT nullif(w.settings->'task_scope'->>'automatic_since','')::timestamptz FROM public.alk_workspaces w WHERE w.kind='sales' LIMIT 1);
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='followups' AND t.data->>'whatsapp_state'='message_sent_waiting_response'
 AND t.data->>'followup_status'='in_progress' AND (t.data->>'scheduled_datetime')::timestamptz<=p_now
 AND (since IS NULL OR t.created_at>=since) FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('call_result','no_response','sales_system_outcome',true,'followup_status','completed','actual_datetime',p_now) WHERE id=r.id; total:=total+1;
 END LOOP;
 -- A no-show once the appointment's day has ended (owner, 2026-10-18) and the
 -- grace has passed: the recovery call is the next day's work.
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='appointments' AND coalesce(t.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled')
 AND alkhoyool_private.appointment_at(t.data->>'appointment_date',tz)+make_interval(mins=>grace)<=p_now
 AND (alkhoyool_private.appointment_at(t.data->>'appointment_date',tz) AT TIME ZONE tz)::date<(p_now AT TIME ZONE tz)::date
 AND (since IS NULL OR t.created_at>=since) FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('appointment_status','no_show','no_show_rule','next_day') WHERE id=r.id; total:=total+1;
 END LOOP;
 PERFORM set_config('alk.sales_sweeping','false',true);
 RETURN total;
END $function$;

-- ------------------------------------------------- a later visit clears a no-show
CREATE OR REPLACE FUNCTION alkhoyool_private.visit_clears_no_show() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE cid text; tz text; vt timestamptz; appt uuid; project text; ids uuid[];
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'visits') THEN RETURN NULL; END IF;
  cid := nullif(alkhoyool_private.sales_id(NEW.data->'client_id'), '');
  IF cid IS NULL THEN RETURN NULL; END IF;
  -- The visit already completed an appointment (its own link, or an open one).
  IF EXISTS (SELECT 1 FROM public.records a WHERE a.model_id = (SELECT id FROM public.models WHERE name = 'appointments')
              AND a.data->>'completed_by_visit_id' = NEW.id::text) THEN RETURN NULL; END IF;
  tz := alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'));
  vt := coalesce(alkhoyool_private.appointment_at(NEW.data->>'scheduled_datetime', tz), now());
  project := nullif(alkhoyool_private.sales_id(NEW.data->'project_id'), '');
  SELECT a.id INTO appt FROM public.records a
   WHERE a.model_id = (SELECT id FROM public.models WHERE name = 'appointments')
     AND alkhoyool_private.sales_id(a.data->'client_id') = cid
     AND a.data->>'appointment_status' = 'no_show'
     AND alkhoyool_private.appointment_at(a.data->>'appointment_date', tz) BETWEEN vt - interval '30 days' AND vt + interval '1 day'
   ORDER BY (project IS NOT NULL AND alkhoyool_private.sales_id(a.data->'project_id') = project) DESC,
            alkhoyool_private.appointment_at(a.data->>'appointment_date', tz) DESC
   LIMIT 1 FOR UPDATE;
  IF appt IS NULL THEN RETURN NULL; END IF;
  UPDATE public.records SET data = data || jsonb_build_object('appointment_status', 'completed', 'completed_by_visit_id', NEW.id, 'no_show_cleared_at', now())
   WHERE id = appt;
  WITH done AS (
    UPDATE public.records r SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'visit_recorded', 'cancelled_at', now())
     WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups')
       AND alkhoyool_private.sales_id(data->'followup_type') = 'no_show_recovery_call'
       AND alkhoyool_private.sales_id(data->'appointment_id') = appt::text
       AND coalesce(data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
    RETURNING r.id)
  SELECT array_agg(id) INTO ids FROM done;
  IF ids IS NOT NULL THEN
    INSERT INTO public.alk_next_action_events(client_id, kind, rule, detail)
    VALUES (cid::uuid, 'superseded', 'visit_recorded', jsonb_build_object('tasks', to_jsonb(ids), 'types', '["no_show_recovery_call"]'::jsonb, 'appointment_id', appt));
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.visit_clears_no_show() FROM PUBLIC;
DROP TRIGGER IF EXISTS zz_alk_visit_clears_no_show ON public.records;
CREATE TRIGGER zz_alk_visit_clears_no_show AFTER INSERT ON public.records
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.visit_clears_no_show();

-- --------------------------------------------- no WhatsApp reminder on the day
DO $catalog$
DECLARE live jsonb; edited jsonb; errs text[];
BEGIN
  SELECT catalog INTO live FROM public.alk_sales_policy WHERE id;
  SELECT jsonb_set(live, '{appointment,reminders}', jsonb_agg(CASE WHEN r->>'key' = 'day_whatsapp' THEN r || '{"enabled":false}'::jsonb ELSE r END ORDER BY o))
    INTO edited FROM jsonb_array_elements(live->'appointment'->'reminders') WITH ORDINALITY x(r, o);
  IF edited IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(live->'appointment'->'reminders') r WHERE r->>'key' = 'day_whatsapp') THEN
    RAISE EXCEPTION 'appointment.reminders[day_whatsapp] not found in the live catalog';
  END IF;
  errs := alkhoyool_private.sales_catalog_validate(edited);
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The sales catalog without the WhatsApp reminder is invalid: %', array_to_string(errs, '; '); END IF;
  IF edited IS DISTINCT FROM live THEN
    UPDATE public.alk_sales_policy SET catalog = edited WHERE id;
    INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
    VALUES (edited, NULL, 'WhatsApp appointment reminder switched off (owner, migration 20261018120000)');
  END IF;
END $catalog$;

UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'owner_request',
    'cancel_note', 'WhatsApp appointment reminder switched off (2026-10-18)', 'cancelled_at', now())
 WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups')
   AND alkhoyool_private.sales_id(data->'followup_type') = 'appointment_reminder'
   AND coalesce(data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled');

-- ------------------------------------------------------ close old appointments
UPDATE public.records a SET data = a.data || jsonb_build_object('appointment_status', 'completed', 'closed_reason', 'legacy_unresolved',
    'status_before_close', coalesce(a.data->>'appointment_status', 'scheduled'), 'closed_at', now())
 WHERE a.model_id = (SELECT id FROM public.models WHERE name = 'appointments')
   AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
   AND a.created_at < (SELECT nullif(w.settings->'task_scope'->>'automatic_since', '')::timestamptz FROM public.alk_workspaces w WHERE w.kind = 'sales' LIMIT 1)
   AND alkhoyool_private.appointment_at(a.data->>'appointment_date', alkhoyool_private.ws_tz(alkhoyool_private.workspace_of_kind('sales'))) < now();

COMMIT;
