-- Collection reminders (owner, 2026-11-01; docs/sales/brokers-and-collections.md).
--
-- A reminder is a follow-up task through the existing sales catalogue, for the client's
-- owner. Its timing is a workspace setting (reminder_days_before / reminder_days_after,
-- relative to the due date). Nothing is sent to a customer: the task only carries a
-- suggested message a person may copy.
--
-- The follow-up type is added to the live catalogue in place: other live edits are kept, a
-- version row is written and the result is validated. It is not listed under a stage: a
-- stage's list decides which clients count as open (sales_closed_stage), and instalments
-- can outlive the client's closed stage.
--
-- app_private.collection_reminder_tick decides what is due and is idempotent. It runs as a
-- step of app_ops_tick, and when someone opens Collections, because app_ops_tick is not
-- scheduled on any company yet (docs/level-zero-go-live.md) and scheduling it is a reviewed
-- capability change. This migration schedules nothing.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_instalment_reminders (
  instalment_id uuid NOT NULL REFERENCES public.app_instalments(id) ON DELETE CASCADE,
  -- A moved due date starts its reminders again.
  due_date date NOT NULL,
  -- Days from the due date: negative before it, positive after it.
  offset_days integer NOT NULL,
  task_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instalment_id, due_date, offset_days));
ALTER TABLE public.app_instalment_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_instalment_reminders FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the option lists
-- The task type and its two new outcomes in the follow-ups model (appended; nothing existing changes).
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb; additions jsonb;
  spec jsonb := $spec${
    "call_result": [
      {"value":"instalment_promised","label_ar":"وعد بالسداد","label_en":"Promised to pay"},
      {"value":"instalment_paid_reported","label_ar":"أفاد بأنه سدّد","label_en":"Says it is paid"}],
    "followup_type": [
      {"value":"instalment_collection_follow_up","label_ar":"متابعة تحصيل دفعة","label_en":"Instalment collection follow-up"}]
  }$spec$::jsonb;
BEGIN
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'followups' AND schema ? 'sections' LOOP
    new_sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections', '[]')) LOOP
      new_fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields', '[]')) LOOP
        additions := spec->(f->>'name');
        IF additions IS NOT NULL AND jsonb_typeof(f->'options') = 'array' THEN
          options := f->'options';
          FOR item IN SELECT value FROM jsonb_array_elements(additions) LOOP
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

-- ---------------------------------------------------------------- the catalogue
-- The task type (routable by Agent and Manager, like other planned follow-ups) and the live
-- catalogue, edited in place. src/lib/salesProcess/config.ts carries the same type.
DO $catalog$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); tid uuid; live jsonb; edited jsonb; errs text[];
  t jsonb := $type${"type":"instalment_collection_follow_up","label_ar":"متابعة تحصيل دفعة","label_en":"Instalment collection follow-up",
    "objective_ar":"تذكير العميل بالدفعة ومعرفة موعد السداد. لا يُرسل للعميل شيء تلقائياً.",
    "objective_en":"Remind the client of the instalment and find out when it will be paid. Nothing is sent to the client automatically.",
    "primary_channel":"call","stage":"حجز","context_blocks":["previous_attempts","latest_call_summary"],"preference_summary_fields":[],
    "allowed_outcomes":[
      {"value":"instalment_promised","requires":{"actual_datetime":true,"reschedule_contact_date":true},
       "next_action_preview":{"kind":"schedule_recontact","create_followup_type":"instalment_collection_follow_up","use_field":"reschedule_contact_date"}},
      {"value":"instalment_paid_reported","requires":{"actual_datetime":true},"waiting":"existing_work",
       "next_action_preview":{"kind":"none","note_en":"Whoever records payments enters it in the deal's schedule","note_ar":"يسجّلها المسؤول عن الدفعات في جدول الصفقة"}},
      {"value":"no_answer","requires":{"actual_datetime":true},
       "next_action_preview":{"kind":"create_followup","create_followup_type":"instalment_collection_follow_up","delay_days":1},
       "max_attempts":3,"on_max_attempts":{"next_action":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":1,"unit":"days"}},
         "note_en":"Three unanswered calls — continue on WhatsApp","note_ar":"ثلاث مكالمات بلا رد — المتابعة عبر واتساب"},"secondary":true},
      {"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},
       "next_action_preview":{"kind":"schedule_recontact","create_followup_type":"instalment_collection_follow_up","use_field":"reschedule_contact_date"},"secondary":true}
    ]}$type$::jsonb;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  INSERT INTO public.app_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
  VALUES (ws, 'instalment_collection_follow_up', 'Instalment collection follow-up', 'متابعة تحصيل دفعة', 'work', 1, 'days', 42)
  ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tid;
  IF tid IS NOT NULL THEN
    INSERT INTO public.app_task_type_roles(task_type_id, role_id)
    SELECT tid, r.id FROM public.app_workspace_roles r WHERE r.workspace_id = ws AND r.key IN ('agent', 'manager') ON CONFLICT DO NOTHING;
  END IF;
  SELECT catalog INTO live FROM public.app_sales_policy WHERE id;
  IF live IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(live->'followup_types') x WHERE x->>'type' = t->>'type') THEN RETURN; END IF;
  edited := jsonb_set(live, '{followup_types}', (live->'followup_types') || jsonb_build_array(t));
  errs := app_private.sales_catalog_validate(edited);
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The sales catalog with the collection follow-up is invalid: %', array_to_string(errs, '; '); END IF;
  UPDATE public.app_sales_policy SET catalog = edited WHERE id;
  INSERT INTO public.app_sales_policy_versions(catalog, saved_by, note)
  VALUES (edited, NULL, 'Instalment collection follow-up (migration 20261102200200)');
END $catalog$;

-- ---------------------------------------------------------------- what is due
-- For each open line: the latest reminder day that has come, once. A line that starts late
-- (a schedule entered after its dates) gets one task, not every day it missed. The engine
-- keeps one open task of this type per client, so several lines share it.
CREATE FUNCTION app_private.collection_reminder_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); rules jsonb; today date; offsets integer[]; l app_private.instalment_line;
  typ text := 'instalment_collection_follow_up'; off_ integer; due timestamptz; task uuid; made integer := 0; failed integer := 0;
  unit_no text; amt text;
BEGIN
  IF ws IS NULL THEN RETURN jsonb_build_object('enabled', false); END IF;
  rules := app_private.collection_rules(ws);
  IF NOT (rules->>'reminders_enabled')::boolean THEN RETURN jsonb_build_object('enabled', false, 'created', 0); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_sales_policy p, jsonb_array_elements(p.catalog->'followup_types') x WHERE p.id AND x->>'type' = typ) THEN
    RETURN jsonb_build_object('enabled', false, 'reason', 'type_not_in_catalog');
  END IF;
  today := (p_now AT TIME ZONE app_private.ws_tz(ws))::date;
  SELECT array_agg(x.o) INTO offsets FROM (
    SELECT -(app_private.commerce_num(v)::integer) AS o FROM jsonb_array_elements_text(rules->'reminder_days_before') v
    UNION SELECT app_private.commerce_num(v)::integer FROM jsonb_array_elements_text(rules->'reminder_days_after') v) x;
  IF offsets IS NULL THEN RETURN jsonb_build_object('enabled', true, 'created', 0); END IF;
  FOR l IN SELECT x.* FROM app_private.instalment_lines(ws, today) x
            WHERE x.active AND x.status IN ('due', 'partly_paid', 'overdue') ORDER BY x.due_date, x.id LOOP
    SELECT max(o) INTO off_ FROM unnest(offsets) o WHERE l.due_date + o <= today;
    CONTINUE WHEN off_ IS NULL;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.app_instalment_reminders r WHERE r.instalment_id = l.id AND r.due_date = l.due_date AND r.offset_days >= off_);
    BEGIN
      SELECT u.data->>'unit_number' INTO unit_no FROM public.records u WHERE u.id = l.unit_id;
      amt := to_char(l.outstanding, 'FM999,999,999,990.00');
      due := app_private.sales_due(ws, '{"delay":{"value":0,"unit":"next_open"}}'::jsonb, p_now, l.owner_id);
      task := app_private.sales_task(l.client_id, typ, due, 'instalment:' || l.id::text || ':' || l.due_date::text || ':' || off_::text,
        jsonb_build_object('reservation_id', l.reservation_id, 'collection_instalment_id', l.id, 'collection_due_date', l.due_date, 'collection_amount', l.outstanding,
          'next_action_rule', 'collections:reminder:' || off_::text,
          -- Shown to the person on the task, who may copy it. Nothing sends it.
          'suggested_message_ar', 'السلام عليكم، نذكّركم بالدفعة المستحقة بتاريخ ' || l.due_date::text || ' بمبلغ ' || amt || ' ر.س' || coalesce(' للوحدة ' || unit_no, '') || '.',
          'suggested_message_en', 'Hello, a reminder of the instalment due on ' || l.due_date::text || ' for SAR ' || amt || coalesce(' on unit ' || unit_no, '') || '.'));
      INSERT INTO public.app_instalment_reminders(instalment_id, due_date, offset_days, task_id) VALUES (l.id, l.due_date, off_, task)
      ON CONFLICT DO NOTHING;
      PERFORM app_private.commerce_log('instalment', l.id, 'collection_reminder', l.reservation_id,
        jsonb_build_object('offset_days', off_, 'task_id', task, 'due_date', l.due_date), true);
      made := made + 1;
    EXCEPTION WHEN OTHERS THEN
      failed := failed + 1;
      PERFORM app_private.lz_alert('collection_reminder_failed', 'error', jsonb_build_object('instalment_id', l.id, 'error', SQLERRM));
    END;
    EXIT WHEN made >= 500;
  END LOOP;
  RETURN jsonb_build_object('enabled', true, 'created', made, 'failed', failed);
END $$;

-- The ops tick runs the reminders after the sequences (only that step is added; the latest
-- body of app_ops_tick is kept).
DO $tick$
DECLARE d text; anchor text := 'PERFORM app_private.lz_alert(''level_zero_tick_failed'', ''error'', jsonb_build_object(''step'', ''sequences'', ''error'', SQLERRM));
  END;';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'app_ops_tick';
  IF d IS NULL OR position(anchor IN d) = 0 THEN RAISE EXCEPTION 'Sequences step not found in app_ops_tick'; END IF;
  IF position('collection_reminder_tick' IN d) > 0 THEN RETURN; END IF;
  EXECUTE replace(d, anchor, anchor || '
  BEGIN
    result := result || jsonb_build_object(''collections'', app_private.collection_reminder_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object(''collections_error'', SQLERRM);
    PERFORM app_private.lz_alert(''level_zero_tick_failed'', ''error'', jsonb_build_object(''step'', ''collections'', ''error'', SQLERRM));
  END;');
END $tick$;

-- Opening Collections runs the same step: it grants nothing and creates only what the rules
-- already say is due, for the people it is due to.
CREATE FUNCTION public.app_collection_reminders_run() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.sales_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.commerce_require('collections.view');
  RETURN app_private.collection_reminder_tick(now());
END $$;

-- ---------------------------------------------------------------- a closed reservation
-- Its collection tasks end with it. The reminders stop by themselves: the lines are closed.
CREATE FUNCTION app_private.collection_on_reservation_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'reservations') THEN RETURN NULL; END IF;
  BEGIN
    WITH done AS (
      UPDATE public.records r SET data = (r.data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'reservation_closed', 'cancelled_at', now())
       WHERE r.model_id = (SELECT id FROM public.models WHERE name = 'followups') AND r.data->>'reservation_id' = NEW.id::text
         AND app_private.sales_id(r.data->'followup_type') = 'instalment_collection_follow_up'
         AND coalesce(r.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
      RETURNING r.id)
    SELECT array_agg(id) INTO ids FROM done;
    IF ids IS NOT NULL THEN
      INSERT INTO public.app_next_action_events(client_id, kind, rule, detail)
      VALUES (app_private.inventory_id(NEW.data->'client_id'), 'superseded', 'reservation_closed:collections', jsonb_build_object('tasks', to_jsonb(ids), 'reservation_id', NEW.id));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Collection tasks were not closed for reservation %: %', NEW.id, SQLERRM;
    PERFORM app_private.lz_alert('collection_close_failed', 'error', jsonb_build_object('reservation_id', NEW.id, 'error', SQLERRM));
  END;
  RETURN NULL;
END $$;

CREATE TRIGGER zz_app_collection_reservation_closed AFTER UPDATE OF data ON public.records FOR EACH ROW
  WHEN ((OLD.data->>'reservation_status') IS DISTINCT FROM (NEW.data->>'reservation_status')
    AND NEW.data->>'reservation_status' IN ('cancelled', 'expired'))
  EXECUTE FUNCTION app_private.collection_on_reservation_closed();

REVOKE ALL ON FUNCTION app_private.collection_reminder_tick(timestamptz), app_private.collection_on_reservation_closed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_collection_reminders_run() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_collection_reminders_run() TO authenticated;

COMMIT;
