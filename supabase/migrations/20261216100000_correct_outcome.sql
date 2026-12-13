-- «تصحيح النتيجة» Correct outcome (owner, 13 Dec 2026; Sales review point 9 B; docs/correct-outcome.md).
--
-- An employee who closed a follow-up with the wrong outcome puts it right:
--   * alone, on the day the outcome was recorded (the workspace's time, Riyadh);
--   * later, or when a reservation, payment, financing, title transfer or sale came after it, as a request: nothing
--     changes until somebody with the new permission outcomes.approve (the manager role) approves.
-- An outcome about a deal (sale completed, payment received, the switch to cash) is corrected on the deal, not here.
--
-- What a correction undoes: the stage, status and milestones, the loss reason, the tasks and message series the wrong
-- outcome made, and the tasks, series, reminders and appointment changes it cancelled. What it never undoes: a
-- reservation or anything after it, a visit, an appointment booked since, a message already sent, the old outcome itself.
--
-- How it knows what to undo: every outcome now leaves a picture (app_sales_outcome_pictures) of what it changed, taken by
-- two triggers around sales_effects. An older outcome has none; outcome_picture rebuilds it from app_sales_events (the
-- outcome's exact moment) and app_record_history (the values before), and the employee confirms the stage.
--
-- The preview makes the real correction and takes it back, so it cannot say something else than what will happen.
-- This file changes no client, task or message. It makes the permission, two tables and the functions.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permission
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('outcomes.approve', 'sales', false, false, 'Approve late corrections of a recorded outcome', 'اعتماد التصحيح المتأخر لنتيجة مسجّلة', 43)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'outcomes.approve', 'all' FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales' WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
-- Read only through the functions below, after the same check as for the client: no grants to anybody.
CREATE TABLE public.app_sales_outcome_pictures (
  followup_id uuid PRIMARY KEY, -- no foreign key: a follow-up inserted as closed is not there yet when this is written
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  before jsonb,   -- only while the outcome runs
  changes jsonb,
  corrects uuid   -- this follow-up puts right the outcome of that one: one piece of work, counted once
);
CREATE INDEX app_sales_outcome_pictures_corrects ON public.app_sales_outcome_pictures (followup_id) WHERE corrects IS NOT NULL;
CREATE INDEX app_sales_outcome_pictures_client ON public.app_sales_outcome_pictures (client_id);

CREATE TABLE public.app_sales_outcome_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  followup_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  old_result text,
  result text NOT NULL,
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  choices jsonb NOT NULL DEFAULT '{}'::jsonb,
  why text[] NOT NULL,
  note text CHECK (char_length(note) <= 1000),
  reference text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'replaced')),
  requested_by uuid NOT NULL REFERENCES public.users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 1000),
  correction_id uuid
);
CREATE UNIQUE INDEX app_sales_outcome_requests_one_open ON public.app_sales_outcome_requests (followup_id) WHERE status = 'pending';
CREATE INDEX app_sales_outcome_requests_client ON public.app_sales_outcome_requests (client_id);

ALTER TABLE public.app_sales_outcome_pictures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_sales_outcome_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_sales_outcome_pictures, public.app_sales_outcome_requests FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the picture
-- The parts of a record an outcome can change. Nothing personal: no name, phone or note.
CREATE FUNCTION app_private.outcome_keys(p_data jsonb, p_what text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(k, p_data->k) FILTER (WHERE p_data ? k AND p_data->k <> 'null'::jsonb), '{}'::jsonb)
    FROM unnest(CASE p_what
      WHEN 'client' THEN ARRAY['client_stage', 'client_status', 'sales_milestones', 'dormant_previous_status', 'dormant_since', 'dormant_sequence']
      WHEN 'appointment' THEN ARRAY['appointment_status', 'appointment_date', 'project_id', 'units', 'sales_outcome_followup_id']
      WHEN 'moved' THEN ARRAY['scheduled_datetime', 'due_explicit', 'previous_followup_id', 'next_action_rule', 'override_applied_from', 'original_due_at']
      ELSE ARRAY['followup_type', 'followup_status', 'whatsapp_state', 'sales_rep', 'scheduled_datetime', 'service_due_at', 'due_explicit', 'previous_followup_id',
        'next_action_rule', 'override_applied_from', 'original_due_at', 'sales_event_key', 'appointment_id', 'appointment_reminder_key', 'sequence_run_id'] END) k
$$;

CREATE FUNCTION app_private.outcome_open(p_data jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
$$;

-- The client as they stand now: their sales fields, open tasks, running series, held messages and appointments.
CREATE FUNCTION app_private.outcome_snapshot(p_client uuid, p_except uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'client', (SELECT app_private.outcome_keys(c.data, 'client') FROM public.records c WHERE c.id = p_client),
    'owner', (SELECT app_private.sales_id(c.data->'client_owner') FROM public.records c WHERE c.id = p_client),
    'tasks', coalesce((SELECT jsonb_object_agg(t.id, app_private.outcome_keys(t.data, 'task')) FROM public.records t
       WHERE t.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'followups') AND app_private.sales_id(t.data->'client_id') = p_client::text
         AND app_private.outcome_open(t.data) AND t.id IS DISTINCT FROM p_except), '{}'::jsonb),
    'runs', coalesce((SELECT jsonb_object_agg(r.id, to_jsonb(r) - 'definition' - 'events') FROM public.app_sales_sequence_runs r
       WHERE r.client_id = p_client AND r.status = 'active'), '{}'::jsonb),
    'messages', coalesce((SELECT jsonb_agg(o.id) FROM public.app_customer_outbox o WHERE o.client_id = p_client AND o.status = 'held_capability_off'), '[]'::jsonb),
    'appointments', coalesce((SELECT jsonb_object_agg(a.id, app_private.outcome_keys(a.data, 'appointment')) FROM public.records a
       WHERE a.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'appointments') AND app_private.sales_id(a.data->'client_id') = p_client::text), '{}'::jsonb))
$$;

-- Before: after sales_guard has accepted the outcome, before anything else changes.
CREATE FUNCTION app_private.outcome_picture_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT m.id FROM public.models m WHERE m.name = 'followups') THEN RETURN NEW; END IF;
  cid := app_private.lz_uuid(app_private.sales_id(NEW.data->'client_id'));
  IF cid IS NULL THEN RETURN NEW; END IF;
  BEGIN
    INSERT INTO public.app_sales_outcome_pictures(followup_id, client_id, before) VALUES (NEW.id, cid, app_private.outcome_snapshot(cid, NEW.id))
    ON CONFLICT (followup_id) DO UPDATE SET client_id = excluded.client_id, recorded_at = now(), before = excluded.before, changes = NULL;
  EXCEPTION WHEN OTHERS THEN -- a picture never stops an outcome; without one it is corrected like an old outcome
    PERFORM app_private.lz_alert('outcome_picture_failed', 'error', jsonb_build_object('task', NEW.id, 'step', 'before', 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NEW;
END $$;

-- After: the last trigger of the same row, so every effect of the outcome is done. What changed, and nothing else.
CREATE FUNCTION app_private.outcome_picture_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_sales_outcome_pictures; b jsonb; n jsonb; cid uuid; fm uuid := (SELECT m.id FROM public.models m WHERE m.name = 'followups');
BEGIN
  IF NEW.model_id IS DISTINCT FROM fm THEN RETURN NULL; END IF;
  BEGIN
    SELECT x.* INTO p FROM public.app_sales_outcome_pictures x WHERE x.followup_id = NEW.id AND x.before IS NOT NULL;
    IF NOT FOUND THEN RETURN NULL; END IF;
    b := p.before; cid := p.client_id; n := app_private.outcome_snapshot(cid, NEW.id);
    UPDATE public.app_sales_outcome_pictures SET before = NULL, changes = jsonb_build_object('source', 'picture', 'owner', b->'owner',
      'client', jsonb_build_object('before', b->'client', 'after', n->'client'),
      'cancelled', coalesce((SELECT jsonb_object_agg(t.id, x.value) FROM jsonb_each(b->'tasks') x JOIN public.records t ON t.id = x.key::uuid
         WHERE t.data->>'followup_status' = 'cancelled'), '{}'::jsonb),
      'moved', coalesce((SELECT jsonb_object_agg(x.key, jsonb_build_object('before', app_private.outcome_keys(x.value, 'moved'), 'after', app_private.outcome_keys(n->'tasks'->x.key, 'moved')))
         FROM jsonb_each(b->'tasks') x WHERE n->'tasks' ? x.key AND app_private.outcome_keys(x.value, 'moved') <> app_private.outcome_keys(n->'tasks'->x.key, 'moved')), '{}'::jsonb),
      'created', coalesce((SELECT jsonb_agg(x.key) FROM jsonb_each(n->'tasks') x WHERE NOT (b->'tasks' ? x.key)), '[]'::jsonb),
      'runs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'before', x.value, 'after', jsonb_build_object('status', r.status, 'step_index', r.step_index)))
         FROM jsonb_each(b->'runs') x JOIN public.app_sales_sequence_runs r ON r.id = x.key::uuid
         WHERE r.status <> x.value->>'status' OR r.step_index <> (x.value->>'step_index')::int), '[]'::jsonb),
      'runs_started', coalesce((SELECT jsonb_agg(x.key) FROM jsonb_each(n->'runs') x WHERE NOT (b->'runs' ? x.key)), '[]'::jsonb),
      'messages_cancelled', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(b->'messages') x WHERE NOT (n->'messages' @> jsonb_build_array(x))), '[]'::jsonb),
      'messages_created', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(n->'messages') x WHERE NOT (b->'messages' @> jsonb_build_array(x))), '[]'::jsonb),
      'appointments', coalesce((SELECT jsonb_object_agg(x.key, CASE WHEN b->'appointments' ? x.key THEN jsonb_build_object('before', b->'appointments'->x.key, 'after', x.value) ELSE '{"created":true}'::jsonb END)
         FROM jsonb_each(n->'appointments') x WHERE (b->'appointments'->x.key) IS DISTINCT FROM x.value), '{}'::jsonb))
     WHERE followup_id = NEW.id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app_private.lz_alert('outcome_picture_failed', 'error', jsonb_build_object('task', NEW.id, 'step', 'after', 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

-- Row triggers run by name: az_ is after aa_alk_sales_guard, zzzzz_ after zz_alk_sales_effects and the check-in rules.
CREATE TRIGGER az_app_outcome_picture_insert BEFORE INSERT ON public.records FOR EACH ROW
  WHEN (NEW.data->>'followup_status' = 'completed') EXECUTE FUNCTION app_private.outcome_picture_before();
CREATE TRIGGER az_app_outcome_picture_update BEFORE UPDATE ON public.records FOR EACH ROW
  WHEN (NEW.data->>'followup_status' = 'completed' AND OLD.data->>'followup_status' IS DISTINCT FROM 'completed') EXECUTE FUNCTION app_private.outcome_picture_before();
CREATE TRIGGER zzzzz_app_outcome_picture_insert AFTER INSERT ON public.records FOR EACH ROW
  WHEN (NEW.data->>'followup_status' = 'completed') EXECUTE FUNCTION app_private.outcome_picture_after();
CREATE TRIGGER zzzzz_app_outcome_picture_update AFTER UPDATE ON public.records FOR EACH ROW
  WHEN (NEW.data->>'followup_status' = 'completed' AND OLD.data->>'followup_status' IS DISTINCT FROM 'completed') EXECUTE FUNCTION app_private.outcome_picture_after();

-- When was this outcome recorded? A correction keeps the moment of the outcome it corrects.
CREATE FUNCTION app_private.outcome_at(p_f public.records) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(public.try_timestamptz(p_f.data->>'outcome_recorded_at'),
    (SELECT e.created_at FROM public.app_sales_events e WHERE e.event_key = 'complete:' || p_f.id::text),
    public.try_timestamptz(p_f.data->>'actual_datetime'), p_f.updated_at)
$$;

-- What an outcome changed: its picture, or for an older outcome the same thing rebuilt.
CREATE FUNCTION app_private.outcome_picture(p_f public.records) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE kept jsonb; v_at timestamptz; v_until timestamptz; cid uuid := app_private.lz_uuid(app_private.sales_id(p_f.data->'client_id')); cat jsonb; recipe jsonb; v_stage text; miles text[]; moved uuid[];
  fm uuid := p_f.model_id; am uuid := (SELECT m.id FROM public.models m WHERE m.name = 'appointments');
  h public.app_record_history; cb jsonb := '{}'; ca jsonb := '{}'; k text; v_source text := 'history'; v_step int := nullif(p_f.data->>'sequence_step', '')::int; v_run uuid := app_private.lz_uuid(p_f.data->>'sequence_run_id');
BEGIN
  SELECT p.changes INTO kept FROM public.app_sales_outcome_pictures p WHERE p.followup_id = p_f.id;
  IF kept IS NOT NULL THEN RETURN kept; END IF;
  SELECT p.catalog INTO cat FROM public.app_sales_policy p WHERE p.id;
  recipe := app_private.sales_outcome(cat, app_private.sales_id(p_f.data->'followup_type'), p_f.data->>'call_result', true);
  v_stage := coalesce(recipe->'client_update_preview'->'stage_by_lost_reason'->>(p_f.data->>'lost_reason'), recipe->'client_update_preview'->>'stage');
  SELECT e.created_at INTO v_at FROM public.app_sales_events e WHERE e.event_key = 'complete:' || p_f.id::text;
  -- The appointments this outcome changed. What followed from that change is the outcome's own doing; any other milestone of
  -- the same moment (a booking, a reservation that closed this follow-up) is not.
  moved := ARRAY(SELECT DISTINCT y.record_id FROM public.app_record_history y WHERE y.client_id = cid AND y.model_name = 'appointments' AND y.op = 'update' AND y.at >= v_at AND y.after->>'sales_outcome_followup_id' = p_f.id::text);
  miles := ARRAY['client_retired'] || CASE WHEN cardinality(moved) = 0 THEN ARRAY(SELECT jsonb_object_keys(coalesce(cat->'milestones', '{}'::jsonb))) ELSE '{}'::text[] END;
  -- The client's values before: the first change of each field from the outcome's moment on, and before the client's next outcome.
  IF v_at IS NOT NULL THEN
    SELECT least(v_at + interval '1 minute', min(e.created_at)) INTO v_until FROM public.app_sales_events e WHERE e.client_id = cid AND e.created_at > v_at;
    FOREACH k IN ARRAY ARRAY['client_stage', 'client_status', 'sales_milestones', 'dormant_previous_status', 'dormant_since', 'dormant_sequence'] LOOP
      SELECT x.* INTO h FROM public.app_record_history x WHERE x.record_id = cid AND x.op = 'update' AND k = ANY (x.changed) AND x.at >= v_at AND x.at < v_until ORDER BY x.id LIMIT 1;
      IF h.id IS NOT NULL THEN
        IF h.before ? k THEN cb := cb || jsonb_build_object(k, h.before->k); END IF;
        IF h.after ? k THEN ca := ca || jsonb_build_object(k, h.after->k); END IF;
      END IF;
    END LOOP;
  END IF;
  IF v_stage IS NOT NULL AND ca->>'client_stage' IS NULL THEN
    -- The outcome sets a stage, and the history does not say which one it replaced.
    v_source := 'none'; ca := ca || jsonb_build_object('client_stage', v_stage);
  END IF;
  RETURN jsonb_build_object('source', v_source, 'owner', NULL, 'client', jsonb_build_object('before', cb, 'after', ca),
    'cancelled', coalesce((SELECT jsonb_object_agg(t.id, (app_private.outcome_keys(t.data, 'task') - 'followup_status' - 'whatsapp_state')
          || app_private.outcome_keys(coalesce(x.before, '{}'::jsonb), 'task'))
        FROM public.records t LEFT JOIN LATERAL (SELECT y.before FROM public.app_record_history y WHERE y.record_id = t.id AND 'followup_status' = ANY (y.changed) AND y.at >= v_at
             AND y.after->>'followup_status' = 'cancelled' ORDER BY y.id LIMIT 1) x ON true
       WHERE v_at IS NOT NULL AND t.model_id = fm AND app_private.sales_id(t.data->'client_id') = cid::text AND t.data->>'followup_status' = 'cancelled'
         AND public.try_timestamptz(t.data->>'cancelled_at') = v_at AND NOT coalesce(t.data->>'cancel_reason', '') = ANY (miles)), '{}'::jsonb),
    'moved', coalesce((SELECT jsonb_object_agg(t.id, jsonb_build_object('before', jsonb_build_object('scheduled_datetime', t.data->'original_due_at'), 'after', app_private.outcome_keys(t.data, 'moved')))
        FROM public.records t WHERE t.model_id = fm AND app_private.sales_id(t.data->'client_id') = cid::text AND t.data->>'override_applied_from' = p_f.id::text AND app_private.outcome_open(t.data)), '{}'::jsonb),
    'created', coalesce((SELECT jsonb_agg(t.id) FROM public.records t WHERE t.model_id = fm AND app_private.sales_id(t.data->'client_id') = cid::text AND app_private.outcome_open(t.data)
         AND (t.data->>'sales_event_key' = 'complete:' || p_f.id::text OR (t.data->>'sequence_run_id' = v_run::text AND t.created_at = v_at)
           OR (t.created_at = v_at AND app_private.lz_uuid(app_private.sales_id(t.data->'appointment_id')) = ANY (moved)))), '[]'::jsonb),
    'runs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'after', jsonb_build_object('status', r.status, 'step_index', r.step_index),
          'before', (to_jsonb(r) - 'definition' - 'events') || jsonb_build_object('status', 'active', 'ended_at', NULL, 'end_reason', NULL, 'next_at', NULL, 'current_task_id', NULL)
            || CASE WHEN r.id = v_run AND v_step IS NOT NULL THEN jsonb_build_object('step_index', v_step - 1) ELSE '{}'::jsonb END))
        FROM public.app_sales_sequence_runs r WHERE r.client_id = cid AND v_at IS NOT NULL AND r.started_by_task_id IS DISTINCT FROM p_f.id
         AND ((r.status <> 'active' AND r.ended_at = v_at AND NOT coalesce(r.end_reason, '') = ANY (miles)) OR (r.id = v_run AND r.status = 'active' AND r.step_index = v_step))), '[]'::jsonb),
    'runs_started', coalesce((SELECT jsonb_agg(r.id) FROM public.app_sales_sequence_runs r WHERE r.client_id = cid AND r.started_by_task_id = p_f.id AND r.status = 'active'), '[]'::jsonb),
    'messages_cancelled', coalesce((SELECT jsonb_agg(o.id) FROM public.app_customer_outbox o WHERE o.client_id = cid AND o.status = 'cancelled' AND o.cancelled_at = v_at
         AND NOT coalesce(o.cancel_reason, '') = ANY (miles)), '[]'::jsonb),
    'messages_created', coalesce((SELECT jsonb_agg(o.id) FROM public.app_customer_outbox o WHERE o.client_id = cid AND o.status = 'held_capability_off' AND o.created_at = v_at), '[]'::jsonb),
    'appointments', coalesce((SELECT jsonb_object_agg(a.id, jsonb_build_object('before', b.v, 'after', b.v || app_private.outcome_keys(x.after, 'appointment')))
        FROM public.records a JOIN LATERAL (SELECT y.* FROM public.app_record_history y WHERE y.record_id = a.id AND y.op = 'update' AND y.at >= v_at AND y.after->>'sales_outcome_followup_id' = p_f.id::text ORDER BY y.id LIMIT 1) x ON true
         CROSS JOIN LATERAL (SELECT (app_private.outcome_keys(a.data, 'appointment') - x.changed) || app_private.outcome_keys(coalesce(x.before, '{}'::jsonb), 'appointment') AS v) b
       WHERE a.model_id = am AND app_private.sales_id(a.data->'client_id') = cid::text), '{}'::jsonb)
      || coalesce((SELECT jsonb_object_agg(a.id, '{"created":true}'::jsonb) FROM public.records a WHERE a.model_id = am AND app_private.sales_id(a.data->'client_id') = cid::text
         AND app_private.sales_id(a.data->'source_followup_id') = p_f.id::text AND a.created_at = v_at), '{}'::jsonb));
END $$;

-- ---------------------------------------------------------------- the rules
-- An outcome about a deal's money or sale. These are corrected on the deal; the one place that says which they are.
CREATE FUNCTION app_private.outcome_about_deal(p_result text, p_data jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_result, '') IN ('sale_completed', 'payment_received', 'instalment_paid_reported') OR coalesce(p_data->>'financing_next_step', '') = 'switch_to_cash'
$$;

-- Did a reservation, payment, financing, title transfer or sale come, or change, after this moment? A cancelled one counts.
CREATE FUNCTION app_private.outcome_deal_since(p_client uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records r WHERE r.model_id IN (SELECT m.id FROM public.models m WHERE m.name IN ('reservations', 'financing', 'ownership_transfer'))
        AND app_private.sales_id(r.data->'client_id') = p_client::text AND (r.created_at >= p_at OR r.updated_at > p_at))
    OR EXISTS (SELECT 1 FROM public.app_instalment_schedules s LEFT JOIN public.app_instalments i ON i.schedule_id = s.id LEFT JOIN public.app_instalment_payments p ON p.instalment_id = i.id
        WHERE s.client_id = p_client AND greatest(s.updated_at, i.updated_at, p.recorded_at, p.voided_at) >= p_at)
    OR EXISTS (SELECT 1 FROM public.app_deal_settlements d LEFT JOIN public.app_deal_money_steps e ON e.settlement_id = d.id
        WHERE d.client_id = p_client AND greatest(d.decided_at, e.requested_at, e.approved_at, e.paid_at, e.closed_at) >= p_at)
    OR EXISTS (SELECT 1 FROM public.app_commissions c WHERE c.client_id = p_client AND greatest(c.created_at, c.approved_at, c.paid_at, c.cancelled_at) >= p_at)
$$;

-- The stage that visits, appointments and deals prove, from a moment on (null: ever).
CREATE FUNCTION app_private.outcome_proven_stage(p_client uuid, p_since timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT s.stage FROM (SELECT CASE m.name WHEN 'visits' THEN 'زيارة' WHEN 'appointments' THEN 'موعد زيارة'
        WHEN 'reservations' THEN CASE WHEN r.data->>'reservation_status' IN ('confirmed', 'sold') OR nullif(r.data->>'confirmed_at', '') IS NOT NULL THEN 'حجز' ELSE 'طلب حجز' END
        WHEN 'financing' THEN CASE WHEN r.data->>'financing_status' = 'completed' THEN 'الإفراغ' ELSE 'تمويل' END
        ELSE CASE WHEN r.data->>'transfer_status' = 'completed' THEN 'مغلق ناجح' ELSE 'الإفراغ' END END AS stage
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name IN ('visits', 'appointments', 'reservations', 'financing', 'ownership_transfer')
     WHERE app_private.sales_id(r.data->'client_id') = p_client::text AND (p_since IS NULL OR r.created_at >= p_since)) s
   ORDER BY app_private.sales_stage_order(s.stage) DESC LIMIT 1
$$;

-- Another outcome of this client was recorded after this one, and still stands.
CREATE FUNCTION app_private.outcome_later(p_f public.records) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records x WHERE x.model_id = p_f.model_id AND app_private.sales_id(x.data->'client_id') = app_private.sales_id(p_f.data->'client_id')
    AND x.id <> p_f.id AND x.data->>'followup_status' = 'completed' AND nullif(x.data->>'result_corrected_by', '') IS NULL
    AND app_private.outcome_at(x) > app_private.outcome_at(p_f))
$$;

-- May this person correct it, and how: direct, request or blocked. Access is checked by outcome_task.
CREATE FUNCTION app_private.outcome_gate(p_f public.records) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid := app_private.lz_uuid(app_private.sales_id(p_f.data->'client_id')); v_at timestamptz := app_private.outcome_at(p_f);
  tz text := app_private.ws_tz(app_private.workspace_of_kind('sales')); v_why text[] := '{}'; block text; approver boolean := app_private.has('sales', 'outcomes.approve');
BEGIN
  block := CASE WHEN nullif(p_f.data->>'result_corrected_by', '') IS NOT NULL THEN 'corrected'
    WHEN app_private.outcome_about_deal(p_f.data->>'call_result', p_f.data) THEN 'deal'
    WHEN (SELECT c.data->>'is_retired' FROM public.records c WHERE c.id = cid) = 'true' THEN 'retired' END;
  IF (v_at AT TIME ZONE tz)::date <> (now() AT TIME ZONE tz)::date THEN v_why := v_why || 'day'::text; END IF;
  IF app_private.outcome_deal_since(cid, v_at) THEN v_why := v_why || 'deal_since'::text; END IF;
  RETURN jsonb_build_object('mode', CASE WHEN block IS NOT NULL THEN 'blocked' WHEN cardinality(v_why) = 0 OR approver THEN 'direct' ELSE 'request' END,
    'blocked', block, 'why', to_jsonb(v_why), 'recorded_at', v_at, 'approver', approver);
END $$;

-- The closed follow-up, for somebody who may see the client and it: whoever recorded it, or sees the client's follow-ups.
CREATE FUNCTION app_private.outcome_task(p_followup uuid) RETURNS public.records
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.records; me uuid := app_private.sales_actor(); cid uuid;
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO f FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'followups' WHERE r.id = p_followup;
  cid := app_private.lz_uuid(app_private.sales_id(f.data->'client_id'));
  IF f.id IS NULL OR cid IS NULL OR NOT app_private.sales_client_access(cid)
     OR NOT (app_private.sales_record_access(f.model_id, f.id, f.data) OR coalesce(f.data->>'completed_by_user' = me::text, false)) THEN
    RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
  IF f.data->>'followup_status' IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Choose a closed follow-up'; END IF;
  RETURN f;
END $$;

-- Who gets a task that comes back: the person who had it; the client's owner today when the client has moved or that
-- person is gone; otherwise whom the usual routing names. A first call from a person's own line goes with its open reply.
CREATE FUNCTION app_private.outcome_task_person(p_client uuid, p_task jsonb, p_owner_then text, p_due timestamptz) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rep uuid := app_private.lz_uuid(app_private.sales_id(p_task->'sales_rep')); c jsonb; v_owner uuid; reply uuid;
BEGIN
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_client;
  v_owner := app_private.lz_uuid(app_private.sales_id(c->'client_owner'));
  IF c->>'creation_line' IS NOT NULL AND p_task->>'sales_event_key' = 'initial:' || p_client::text THEN
    SELECT o.assigned_user_id INTO reply FROM public.app_response_obligations o WHERE o.client_id = p_client AND o.company_number = 'waha:' || (c->>'creation_line')
       AND o.status IN ('open', 'late_open') ORDER BY o.created_at DESC LIMIT 1;
    IF app_private.sales_can_take(reply) THEN RETURN reply; END IF;
  END IF;
  IF p_owner_then IS NOT NULL AND rep::text = p_owner_then AND v_owner IS DISTINCT FROM rep THEN rep := v_owner; END IF;
  IF app_private.sales_can_take(rep) THEN RETURN rep; END IF;
  IF app_private.sales_can_take(v_owner) THEN RETURN v_owner; END IF;
  RETURN app_private.lz_uuid(app_private.sales_allocate_pick(app_private.sales_id(p_task->'followup_type'), p_client, p_due)->>'user_id');
END $$;

-- ---------------------------------------------------------------- putting back
-- Undoes what an outcome changed (p_pic). p_back false: only what it made is cancelled; nothing comes back.
-- p_choices: {"times": {task: time}, "appointments": {appointment: "back" | "leave"}, "stage": stage}.
-- Returns what happened, with "needs" for what the person still has to choose.
CREATE FUNCTION app_private.outcome_undo(p_f public.records, p_pic jsonb, p_choices jsonb, p_back boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid := app_private.lz_uuid(app_private.sales_id(p_f.data->'client_id')); fm uuid := p_f.model_id; tz text := app_private.ws_tz(app_private.workspace_of_kind('sales'));
  am uuid := (SELECT m.id FROM public.models m WHERE m.name = 'appointments'); x record; t public.records; a public.records; v_run public.app_sales_sequence_runs; b jsonb; d jsonb; v_due timestamptz; v_new timestamptz;
  v_why text; issues text[]; choice text; rep uuid; types text[]; appts_back uuid[] := '{}'; appts_left uuid[] := '{}'; runs_back uuid[] := '{}'; v_cancelled uuid[] := '{}'; runs_stopped uuid[] := '{}'; v_back uuid[] := '{}';
  stays jsonb := '[]'; appts jsonb := '[]'; needs_time uuid[] := '{}'; needs_appt uuid[] := '{}'; msgs_back int := 0; msgs_left int := 0; msgs_stopped int := 0; owner_now text;
BEGIN
  SELECT app_private.sales_id(c.data->'client_owner') INTO owner_now FROM public.records c WHERE c.id = cid;

  -- Appointments first: their reminders follow them.
  FOR x IN SELECT e.key, e.value FROM jsonb_each(p_pic->'appointments') e LOOP
    SELECT r.* INTO a FROM public.records r WHERE r.id = x.key::uuid FOR UPDATE;
    IF a.id IS NULL THEN CONTINUE; END IF;
    b := x.value->'before'; issues := '{}'; v_why := NULL;
    IF coalesce((x.value->>'created')::boolean, false) THEN v_why := 'booked';
    ELSIF NOT p_back THEN v_why := 'not_now';
    ELSIF app_private.outcome_keys(a.data, 'appointment') <> x.value->'after' THEN v_why := 'changed_since';
    ELSIF app_private.appointment_at(b->>'appointment_date', tz) IS NULL OR app_private.appointment_at(b->>'appointment_date', tz) <= now() THEN v_why := 'time_passed';
    ELSIF coalesce(b->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled') THEN
      IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE jsonb_typeof(a.data->'units') WHEN 'array' THEN a.data->'units' WHEN 'string' THEN jsonb_build_array(a.data->'units') ELSE '[]'::jsonb END) u
                  JOIN public.records r ON r.id = app_private.lz_uuid(u) WHERE r.data->>'unit_status' = 'sold') THEN issues := issues || 'unit_sold'::text; END IF;
      -- An hour apart or more is another time.
      IF EXISTS (SELECT 1 FROM public.records o WHERE o.model_id = am AND o.id <> a.id AND app_private.sales_id(o.data->'sales_rep') = app_private.sales_id(a.data->'sales_rep')
                  AND coalesce(o.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
                  AND abs(extract(epoch FROM app_private.appointment_at(o.data->>'appointment_date', tz) - app_private.appointment_at(b->>'appointment_date', tz))) < 3600) THEN issues := issues || 'employee_busy'::text; END IF;
      choice := p_choices->'appointments'->>x.key;
      IF cardinality(issues) > 0 AND coalesce(choice, '') NOT IN ('back', 'leave') THEN v_why := 'choose'; needs_appt := needs_appt || a.id;
      ELSIF cardinality(issues) > 0 AND choice = 'leave' THEN v_why := 'left'; END IF;
    END IF;
    IF v_why IS NULL THEN
      rep := app_private.lz_uuid(app_private.sales_id(a.data->'sales_rep'));
      IF (p_pic->>'owner' IS NOT NULL AND rep::text = p_pic->>'owner' AND owner_now IS DISTINCT FROM rep::text) OR NOT app_private.sales_can_take(rep) THEN rep := coalesce(app_private.lz_uuid(owner_now), rep); END IF;
      UPDATE public.records SET data = (data - 'sales_outcome_followup_id') || b || jsonb_build_object('sales_rep', rep, 'restored_by_correction_of', p_f.id) WHERE id = a.id;
      appts_back := appts_back || a.id;
    ELSE appts_left := appts_left || a.id; END IF;
    appts := appts || jsonb_build_object('id', a.id, 'at', coalesce(b->>'appointment_date', a.data->>'appointment_date'), 'project_id', app_private.sales_id(a.data->'project_id'), 'back', v_why IS NULL, 'why', v_why, 'issues', to_jsonb(issues),
      'now_at', a.data->>'appointment_date', 'now_status', a.data->>'appointment_status');
  END LOOP;

  -- What the wrong outcome made and is still waiting. Work of an appointment that stays, stays. The event key is freed,
  -- so the right outcome can make the same step again.
  FOR t IN SELECT r.* FROM jsonb_array_elements_text(p_pic->'created') c JOIN public.records r ON r.id = c::uuid WHERE app_private.outcome_open(r.data) LOOP
    IF app_private.lz_uuid(app_private.sales_id(t.data->'appointment_id')) = ANY (appts_left) THEN CONTINUE; END IF;
    UPDATE public.records SET data = (data - 'whatsapp_state' - 'sales_event_key') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'result_corrected',
      'cancelled_at', now(), 'cancelled_by_correction_of', p_f.id, 'corrected_event_key', t.data->'sales_event_key') WHERE id = t.id;
    v_cancelled := v_cancelled || t.id;
  END LOOP;
  FOR x IN SELECT e.key, e.value FROM jsonb_each(p_pic->'moved') e LOOP
    UPDATE public.records SET data = (data - ARRAY['scheduled_datetime', 'due_explicit', 'previous_followup_id', 'next_action_rule', 'override_applied_from', 'original_due_at']) || (x.value->'before')
     WHERE id = x.key::uuid AND app_private.outcome_open(data) AND app_private.outcome_keys(data, 'moved') = x.value->'after';
  END LOOP;
  FOR x IN SELECT r::uuid AS id FROM jsonb_array_elements_text(p_pic->'runs_started') r LOOP
    IF app_private.sales_sequence_cancel(x.id, 'result_corrected', NULL) = 1 THEN runs_stopped := runs_stopped || x.id; END IF;
  END LOOP;
  UPDATE public.app_customer_outbox o SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'result_corrected', dedupe_key = o.dedupe_key || ':corrected:' || p_f.id
   WHERE o.id IN (SELECT m::uuid FROM jsonb_array_elements_text(p_pic->'messages_created') m) AND o.status = 'held_capability_off' AND NOT coalesce(app_private.lz_uuid(o.source_id) = ANY (appts_left), false);
  GET DIAGNOSTICS msgs_stopped = ROW_COUNT;
  IF NOT p_back THEN
    RETURN jsonb_build_object('cancelled', to_jsonb(v_cancelled), 'runs_stopped', to_jsonb(runs_stopped), 'back', '[]'::jsonb, 'runs_back', '[]'::jsonb, 'appointments', appts, 'stays', stays,
      'messages', jsonb_build_object('back', 0, 'left', 0, 'stopped', msgs_stopped), 'needs_time', '[]'::jsonb, 'needs_appointment', '[]'::jsonb);
  END IF;

  -- Message series: on from the same step, unless something has moved them since or another series runs now.
  FOR x IN SELECT r FROM jsonb_array_elements(p_pic->'runs') r LOOP
    SELECT s.* INTO v_run FROM public.app_sales_sequence_runs s WHERE s.id = (x.r->>'id')::uuid FOR UPDATE;
    b := x.r->'before';
    IF v_run.id IS NULL OR v_run.status <> x.r->'after'->>'status' OR v_run.step_index <> (x.r->'after'->>'step_index')::int
       OR EXISTS (SELECT 1 FROM public.app_sales_sequence_runs s WHERE s.client_id = cid AND s.status = 'active' AND s.id <> v_run.id AND NOT s.id = ANY (runs_back)) THEN CONTINUE; END IF;
    UPDATE public.app_sales_sequence_runs SET status = 'active', ended_at = NULL, end_reason = NULL, step_index = (b->>'step_index')::int, current_task_id = app_private.lz_uuid(b->>'current_task_id'),
      last_due_at = (b->>'last_due_at')::timestamptz, owner_user_id = coalesce(app_private.lz_uuid(owner_now), owner_user_id),
      next_at = greatest((b->>'next_at')::timestamptz, now() + interval '1 day'),
      events = events || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'restored', 'rule', 'result_corrected', 'task', p_f.id)) WHERE id = v_run.id;
    runs_back := runs_back || v_run.id;
  END LOOP;

  -- Held messages: only those whose time is ahead, and whose series or appointment stands.
  FOR x IN SELECT o.* FROM jsonb_array_elements_text(p_pic->'messages_cancelled') m JOIN public.app_customer_outbox o ON o.id = m::uuid WHERE o.status = 'cancelled' LOOP
    IF x.scheduled_for > now() AND ((x.kind = 'sequence_step' AND app_private.lz_uuid(x.source_id) = ANY (runs_back))
        OR (x.kind = 'appointment_reminder' AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = app_private.lz_uuid(x.source_id) AND coalesce(r.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
              AND app_private.appointment_at(r.data->>'appointment_date', tz) = public.try_timestamptz(x.payload->>'appointment_date')))) THEN
      UPDATE public.app_customer_outbox SET status = 'held_capability_off', cancelled_at = NULL, cancel_reason = NULL, payload = payload || jsonb_build_object('owner', owner_now) WHERE id = x.id;
      msgs_back := msgs_back + 1;
    ELSE msgs_left := msgs_left + 1; END IF;
  END LOOP;

  -- The tasks it cancelled. One open task of a type, as everywhere: a newer one of the same type wins.
  types := ARRAY(SELECT DISTINCT app_private.sales_id(r.data->'followup_type') FROM public.records r WHERE r.model_id = fm AND app_private.sales_id(r.data->'client_id') = cid::text AND app_private.outcome_open(r.data));
  FOR x IN SELECT e.key::uuid AS id, e.value AS v FROM jsonb_each(p_pic->'cancelled') e ORDER BY e.value->>'scheduled_datetime' LOOP
    SELECT r.* INTO t FROM public.records r WHERE r.id = x.id FOR UPDATE;
    IF t.id IS NULL OR t.data->>'followup_status' <> 'cancelled' THEN CONTINUE; END IF;
    v_why := NULL; d := NULL;
    IF nullif(x.v->>'sequence_run_id', '') IS NOT NULL AND NOT app_private.lz_uuid(x.v->>'sequence_run_id') = ANY (runs_back) THEN v_why := 'series';
    ELSIF app_private.sales_id(x.v->'followup_type') = ANY (types) THEN v_why := 'newer_task'; END IF;
    IF v_why IS NULL AND (x.v ? 'appointment_reminder_key' OR app_private.sales_id(x.v->'followup_type') IN ('appointment_confirmation_call', 'same_day_appointment_confirmation', 'appointment_reminder')) THEN
      SELECT r.data INTO d FROM public.records r WHERE r.id = app_private.lz_uuid(app_private.sales_id(x.v->'appointment_id'));
      IF d IS NULL OR app_private.lz_uuid(app_private.sales_id(x.v->'appointment_id')) = ANY (appts_left) OR coalesce(d->>'appointment_status', 'scheduled') NOT IN ('scheduled', 'confirmed', 'rescheduled')
         OR app_private.appointment_at(d->>'appointment_date', tz) <= now() THEN v_why := 'appointment'; END IF;
    END IF;
    IF v_why IS NOT NULL THEN stays := stays || jsonb_build_object('id', t.id, 'type', app_private.sales_id(x.v->'followup_type'), 'due_at', x.v->'scheduled_datetime', 'why', v_why); CONTINUE; END IF;
    v_due := public.try_timestamptz(x.v->>'scheduled_datetime'); v_new := NULL;
    IF v_due IS NULL OR v_due <= now() THEN
      IF nullif(p_choices->'times'->>(t.id::text), '') IS NULL THEN needs_time := needs_time || t.id;
      ELSE
        v_new := public.try_timestamptz(p_choices->'times'->>(t.id::text));
        IF v_new IS NULL OR v_new <= now() OR v_new > now() + interval '366 days' THEN RAISE EXCEPTION 'Choose a time that is still ahead for the follow-up that comes back'; END IF;
        IF d IS NOT NULL AND v_new >= app_private.appointment_at(d->>'appointment_date', tz) THEN RAISE EXCEPTION 'Choose a time before the appointment'; END IF;
      END IF;
    END IF;
    rep := app_private.outcome_task_person(cid, x.v, p_pic->>'owner', coalesce(v_new, v_due, now()));
    UPDATE public.records SET data = (data - ARRAY['cancel_reason', 'cancelled_at', 'cancelled_by_system', 'cancelled_by_event_type', 'cancelled_by_event_id', 'cancelled_by_correction_of', 'replaced_by_call_task'])
        || jsonb_build_object('followup_status', coalesce(x.v->>'followup_status', 'open'), 'sales_rep', rep, 'restored_by_correction_of', p_f.id, 'restored_at', now())
        || CASE WHEN x.v ? 'whatsapp_state' THEN jsonb_build_object('whatsapp_state', x.v->'whatsapp_state') ELSE '{}'::jsonb END
        || CASE WHEN data ? 'service_duty_holder' THEN jsonb_build_object('service_duty_holder', rep) ELSE '{}'::jsonb END
        || CASE WHEN v_new IS NOT NULL THEN jsonb_build_object('scheduled_datetime', v_new, 'original_due_at', x.v->'scheduled_datetime', 'due_explicit', true)
             -- A deadline that was still ahead when the wrong outcome cancelled the task moves with it; a missed one stays missed.
             || CASE WHEN public.try_timestamptz(x.v->>'service_due_at') BETWEEN app_private.outcome_at(p_f) AND v_new THEN jsonb_build_object('service_due_at', v_new) ELSE '{}'::jsonb END ELSE '{}'::jsonb END
     WHERE id = t.id;
    UPDATE public.app_sales_allocations SET agent_id = rep, reason = 'result_corrected' WHERE task_id = t.id AND agent_id IS DISTINCT FROM rep;
    -- The series waits for its task.
    IF v_new IS NOT NULL THEN UPDATE public.app_sales_sequence_runs SET next_at = greatest(next_at, v_new + interval '1 day'), last_due_at = greatest(last_due_at, v_new) WHERE current_task_id = t.id AND id = ANY (runs_back); END IF;
    v_back := v_back || t.id;
  END LOOP;
  -- A series rebuilt from the history does not know its task.
  UPDATE public.app_sales_sequence_runs s SET current_task_id = r.id, next_at = greatest(s.next_at, public.try_timestamptz(r.data->>'scheduled_datetime') + interval '1 day')
    FROM public.records r WHERE s.id = ANY (runs_back) AND s.current_task_id IS NULL AND r.id = ANY (v_back) AND r.data->>'sequence_run_id' = s.id::text;
  RETURN jsonb_build_object('cancelled', to_jsonb(v_cancelled), 'runs_stopped', to_jsonb(runs_stopped), 'back', to_jsonb(v_back), 'runs_back', to_jsonb(runs_back), 'appointments', appts, 'stays', stays,
    'messages', jsonb_build_object('back', msgs_back, 'left', msgs_left, 'stopped', msgs_stopped), 'needs_time', to_jsonb(needs_time), 'needs_appointment', to_jsonb(needs_appt));
END $$;

-- The stage this correction would put back, and whether the employee confirms it (an outcome without a picture).
CREATE FUNCTION app_private.outcome_stage_back(p_f public.records, p_pic jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid := app_private.lz_uuid(app_private.sales_id(p_f.data->'client_id')); b text := p_pic->'client'->'before'->>'client_stage'; af text := p_pic->'client'->'after'->>'client_stage';
  now_stage text; ours boolean; proven text; out_stage text; cat jsonb; confirm boolean;
BEGIN
  SELECT c.data->>'client_stage' INTO now_stage FROM public.records c WHERE c.id = cid;
  SELECT p.catalog INTO cat FROM public.app_sales_policy p WHERE p.id;
  -- Nothing else has set the stage since. Lost and Not qualified count as one when no outcome came after: 20261213200000
  -- has a tool that moves clients between them.
  ours := (af IS DISTINCT FROM b OR p_pic->>'source' = 'none')
    AND (now_stage = af OR (now_stage IN ('خاسر', 'غير مؤهل') AND af IN ('خاسر', 'غير مؤهل') AND NOT app_private.outcome_later(p_f)));
  ours := coalesce(ours, false);
  confirm := ours AND p_pic->>'source' <> 'picture';
  IF b IS NULL AND ours THEN b := coalesce(app_private.outcome_proven_stage(cid, NULL), app_private.sales_first_stage(cat)); END IF;
  out_stage := CASE WHEN ours THEN b ELSE now_stage END;
  proven := app_private.outcome_proven_stage(cid, app_private.outcome_at(p_f));
  -- A visit recorded on a lost client never moved the stage; now it counts.
  IF ours AND NOT app_private.sales_closed_stage(cat, out_stage) AND app_private.sales_stage_order(proven) > app_private.sales_stage_order(out_stage) THEN out_stage := proven; ELSE proven := NULL; END IF;
  RETURN jsonb_build_object('now', now_stage, 'stage', out_stage, 'ours', ours, 'confirm', confirm, 'source', p_pic->>'source', 'proven', proven,
    'allowed', CASE WHEN confirm THEN (SELECT jsonb_agg(s->>'value' ORDER BY (s->>'order')::int) FROM jsonb_array_elements(cat->'stages') s
       WHERE s->>'value' = out_stage OR app_private.sales_stage_order(s->>'value') BETWEEN greatest(0, app_private.sales_stage_order(coalesce(proven, 'جديد'))) AND 3) END);
END $$;

-- The client's fields: each one only if nothing has changed it since.
CREATE FUNCTION app_private.outcome_client_back(p_f public.records, p_pic jsonb, p_choices jsonb, p_status boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cid uuid := app_private.lz_uuid(app_private.sales_id(p_f.data->'client_id')); c jsonb; s jsonb := app_private.outcome_stage_back(p_f, p_pic); b jsonb := p_pic->'client'->'before'; af jsonb := p_pic->'client'->'after';
  v_stage text := s->>'stage'; k text; gone text[] := '{}'; put jsonb := '{}'; miles jsonb;
BEGIN
  SELECT r.data INTO c FROM public.records r WHERE r.id = cid FOR UPDATE;
  IF nullif(p_choices->>'stage', '') IS NOT NULL AND (s->>'confirm')::boolean THEN
    IF NOT (s->'allowed' ? (p_choices->>'stage')) THEN RAISE EXCEPTION 'Choose one of the proposed stages'; END IF;
    v_stage := p_choices->>'stage';
  END IF;
  IF v_stage IS NOT NULL AND v_stage IS DISTINCT FROM c->>'client_stage' THEN put := put || jsonb_build_object('client_stage', v_stage); END IF;
  FOREACH k IN ARRAY CASE WHEN p_status THEN ARRAY['client_status', 'dormant_previous_status', 'dormant_since', 'dormant_sequence'] ELSE ARRAY[]::text[] END LOOP
    IF (b->k) IS DISTINCT FROM (af->k) AND nullif(c->k, 'null'::jsonb) IS NOT DISTINCT FROM (af->k) THEN
      IF b ? k THEN put := put || jsonb_build_object(k, b->k); ELSE gone := gone || k; END IF;
    END IF;
  END LOOP;
  -- A milestone the wrong outcome reached, unless the client really is that far.
  miles := coalesce(c->'sales_milestones', '{}'::jsonb);
  FOR k IN SELECT jsonb_object_keys(coalesce(af->'sales_milestones', '{}'::jsonb)) LOOP
    IF NOT (coalesce(b->'sales_milestones', '{}'::jsonb) ? k) AND (miles->k) = (af->'sales_milestones'->k) AND app_private.sales_stage_order(k) > app_private.sales_stage_order(v_stage) THEN miles := miles - k; END IF;
  END LOOP;
  IF app_private.sales_stage_order(v_stage) > 0 AND NOT (miles ? v_stage) AND put ? 'client_stage' AND v_stage IS DISTINCT FROM b->>'client_stage' THEN miles := miles || jsonb_build_object(v_stage, now()); END IF;
  IF miles <> coalesce(c->'sales_milestones', '{}'::jsonb) THEN put := put || jsonb_build_object('sales_milestones', miles); END IF;
  IF put <> '{}'::jsonb OR cardinality(gone) > 0 THEN UPDATE public.records SET data = (data - gone) || put WHERE id = cid; END IF;
END $$;

-- ---------------------------------------------------------------- the correction itself
-- p_kind 'mistake': the old outcome was wrong; the right one keeps its day and employee.
-- p_kind 'callback': the old outcome was true and the client called back (app_callback_correct); the new one is today's.
CREATE FUNCTION app_private.outcome_apply(p_followup uuid, p_result text, p_fields jsonb, p_choices jsonb, p_reference text, p_kind text, p_by uuid, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.records; cid uuid; cat jsonb; typ text; recipe jsonb; c0 jsonb; c1 jsonb; v_before jsonb; undo jsonb; pic jsonb; later boolean; v_at timestamptz; g uuid := gen_random_uuid(); d jsonb; extra jsonb; stage_back jsonb;
  mistake boolean := p_kind = 'mistake'; v_stage text; choices jsonb := CASE WHEN jsonb_typeof(p_choices) = 'object' THEN p_choices ELSE '{}'::jsonb END; needs text[] := '{}'; open_now jsonb; rep text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  SELECT r.* INTO f FROM public.records r WHERE r.id = p_followup FOR UPDATE;
  cid := app_private.lz_uuid(app_private.sales_id(f.data->'client_id'));
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-client:' || cid::text, 0));
  IF nullif(f.data->>'result_corrected_by', '') IS NOT NULL THEN RAISE EXCEPTION 'This follow-up was already corrected; choose the newer one'; END IF;
  SELECT p.catalog INTO cat FROM public.app_sales_policy p WHERE p.id;
  typ := app_private.sales_id(f.data->'followup_type');
  recipe := app_private.sales_outcome(cat, typ, p_result, false);
  IF recipe IS NULL THEN RAISE EXCEPTION 'Outcome is not allowed for this task type'; END IF;
  -- Only plain values, and nothing the engine owns.
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO extra FROM jsonb_each(CASE WHEN jsonb_typeof(p_fields) = 'object' THEN p_fields ELSE '{}'::jsonb END) e
   WHERE e.key = ANY (ARRAY['outcome_notes', 'lost_reason', 'reschedule_contact_date', 'new_appointment_datetime', 'appointment_id', 'visit', 'reservation_id', coalesce(recipe->'choice'->>'field', '')])
     AND jsonb_typeof(e.value) IN ('string', 'number', 'boolean') AND btrim(e.value #>> '{}') <> '' AND char_length(e.value #>> '{}') <= 4000;
  IF NOT coalesce((recipe->'requires'->>'lost_reason')::boolean, false) THEN extra := extra - 'lost_reason'; END IF;
  -- The same outcome is a correction only when its loss reason was the mistake: the reason decides Lost or Not qualified.
  IF p_result = f.data->>'call_result' AND NOT (mistake AND extra ? 'lost_reason' AND extra->>'lost_reason' IS DISTINCT FROM f.data->>'lost_reason') THEN RAISE EXCEPTION 'Choose a different result'; END IF;
  IF mistake AND app_private.outcome_about_deal(p_result, extra) THEN RAISE EXCEPTION 'Outcomes about a deal are corrected on the deal'; END IF;

  v_at := app_private.outcome_at(f); pic := app_private.outcome_picture(f); later := app_private.outcome_later(f); stage_back := app_private.outcome_stage_back(f, pic);
  c0 := (SELECT r.data FROM public.records r WHERE r.id = cid); v_before := app_private.outcome_snapshot(cid, NULL);

  PERFORM set_config('alk.sales_undo', 'true', true); PERFORM set_config('alk.sales_reassigning', 'true', true);
  -- The client and the tasks go back first; then the old follow-up says who corrected it, and keeps its outcome.
  -- A later outcome keeps the status and the next task: then only the stage and the loss reason are put right (and see
  -- below, when that leaves the client without any next step).
  IF mistake AND later THEN undo := jsonb_build_object('cancelled', '[]'::jsonb, 'runs_stopped', '[]'::jsonb, 'back', '[]'::jsonb, 'appointments', '[]'::jsonb, 'stays', '[]'::jsonb, 'messages', '{"back":0,"left":0,"stopped":0}'::jsonb, 'needs_time', '[]'::jsonb, 'needs_appointment', '[]'::jsonb);
  ELSE undo := app_private.outcome_undo(f, pic, choices, NOT later); END IF;
  PERFORM app_private.outcome_client_back(f, pic, choices, NOT later);
  UPDATE public.records SET data = data || jsonb_build_object('result_corrected_by', g, 'result_corrected_to', p_result, 'result_corrected_at', now(), 'result_corrected_by_user', p_by, 'result_correction_kind', p_kind)
   WHERE id = f.id;

  -- The right outcome: a follow-up of its own, with what the old one was about. A mistake put right is no second piece of
  -- work: it has no due time and no place in anybody's day, so the on-time share and the workload don't move.
  rep := CASE WHEN mistake THEN app_private.sales_id(f.data->'sales_rep') ELSE p_by::text END;
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO d FROM jsonb_each(f.data) e WHERE e.value <> 'null'::jsonb
     AND e.key IN ('client_id', 'client_name', 'client_phone', 'followup_type', 'followup_number', 'whatsapp_attempt_number', 'appointment_id', 'appointment_date', 'appointment_project', 'visit', 'visited_projects', 'reservation_id',
       'financing_id', 'financing_status', 'payment_method', 'campaign_day', 'escalation_reason', 'first_whatsapp_sent_at', 'missed_call_id', 'sequence_run_id', 'sequence_key', 'sequence_step', 'sequence_steps', 'sequence_day',
       'completed_by_call_id', 'completed_by_chat_id');
  IF NOT mistake THEN d := d - 'completed_by_call_id' - 'completed_by_chat_id'; END IF;
  IF p_result = 'appointment_booked' THEN d := d - 'appointment_id'; END IF; -- the window says which appointment
  d := d || jsonb_strip_nulls(jsonb_build_object('followup_status', 'open', 'sales_rep', rep, 'scheduled_datetime', CASE WHEN NOT mistake THEN now() END, 'due_explicit', true,
    'previous_followup_id', f.id, 'corrects_followup_id', f.id, 'corrected_result_from', f.data->>'call_result', 'correction_kind', p_kind, 'correction_reference', p_reference, 'correction_request_id', p_request,
    'corrected_by_user', p_by, 'correction_approved_by', CASE WHEN p_request IS NOT NULL THEN app_private.sales_actor() END, 'outcome_recorded_at', CASE WHEN mistake THEN v_at END,
    'contact_channel', CASE WHEN NOT mistake THEN 'outside_unified_number' END, 'creation_source', CASE WHEN mistake THEN 'outcome_correction' ELSE 'callback_correction' END, 'sales_event_key', 'outcome_correction:' || f.id::text));
  extra := extra || jsonb_strip_nulls(jsonb_build_object('followup_status', 'completed', 'call_result', p_result,
    'actual_datetime', CASE WHEN mistake THEN coalesce(public.try_timestamptz(f.data->>'actual_datetime'), v_at) + interval '1 millisecond' ELSE now() END,
    'completed_by_user', CASE WHEN mistake THEN coalesce(nullif(f.data->>'completed_by_user', ''), rep, p_by::text) ELSE p_by::text END));
  IF mistake AND later THEN
    -- Closed at once, with the engine quiet: no next task, no status.
    INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (g, f.model_id, d || extra, p_by);
    INSERT INTO public.app_sales_events(event_key, client_id) VALUES ('complete:' || g::text, cid) ON CONFLICT DO NOTHING;
    c1 := app_private.outcome_keys((SELECT r.data FROM public.records r WHERE r.id = cid), 'client');
    v_stage := coalesce(nullif(recipe->'client_update_preview'->'stage_by_lost_reason'->>(extra->>'lost_reason'), ''), recipe->'client_update_preview'->>'stage');
    IF v_stage IS NOT NULL AND (stage_back->>'ours')::boolean AND NOT (app_private.sales_stage_order(v_stage) >= 0 AND app_private.sales_stage_order(c1->>'client_stage') > app_private.sales_stage_order(v_stage)) THEN
      UPDATE public.records SET data = data || jsonb_build_object('client_stage', v_stage) || CASE WHEN app_private.sales_stage_order(v_stage) >= 0 THEN jsonb_build_object('sales_milestones',
        jsonb_build_object(v_stage, now()) || coalesce(data->'sales_milestones', '{}'::jsonb)) ELSE '{}'::jsonb END WHERE id = cid;
    END IF;
    -- An active client is never left without a next step: with nothing open and no series running, what the wrong outcome
    -- cancelled comes back.
    IF NOT app_private.sales_closed_stage(cat, (SELECT r.data->>'client_stage' FROM public.records r WHERE r.id = cid))
       AND NOT EXISTS (SELECT 1 FROM public.records t WHERE t.model_id = f.model_id AND app_private.sales_id(t.data->'client_id') = cid::text AND app_private.outcome_open(t.data))
       AND NOT EXISTS (SELECT 1 FROM public.app_sales_sequence_runs s WHERE s.client_id = cid AND s.status = 'active') THEN
      undo := app_private.outcome_undo(f, pic, choices, true);
    END IF;
    UPDATE public.app_sales_outcome_pictures SET changes = changes || jsonb_build_object('client', jsonb_build_object('before', c1,
      'after', (SELECT app_private.outcome_keys(r.data, 'client') FROM public.records r WHERE r.id = cid))) WHERE followup_id = g;
  ELSE
    -- Opened, then closed like any follow-up, so every rule that follows an outcome runs. Not routed: it is recorded work.
    INSERT INTO public.records(id, model_id, data, created_by_user_id) VALUES (g, f.model_id, d, p_by);
    PERFORM set_config('alk.sales_undo', '', true);
    UPDATE public.records SET data = data || extra WHERE id = g;
  END IF;
  PERFORM set_config('alk.sales_undo', '', true); PERFORM set_config('alk.sales_reassigning', '', true);
  IF mistake THEN
    INSERT INTO public.app_sales_outcome_pictures(followup_id, client_id, corrects) VALUES (g, cid, f.id) ON CONFLICT (followup_id) DO UPDATE SET corrects = excluded.corrects;
  ELSE
    INSERT INTO public.app_sales_allocations(task_id, agent_id, working_day, reason)
    VALUES (g, p_by, (now() AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date, 'callback_correction') ON CONFLICT (task_id) DO NOTHING;
  END IF;
  UPDATE public.app_sales_outcome_requests SET status = 'replaced', decided_at = now(), decided_by = app_private.sales_actor() WHERE followup_id = f.id AND status = 'pending' AND id IS DISTINCT FROM p_request;

  -- What the person sees, read from the result.
  SELECT r.data INTO c1 FROM public.records r WHERE r.id = cid;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'type', app_private.sales_id(t.data->'followup_type'), 'due_at', t.data->>'scheduled_datetime', 'person', app_private.sales_id(t.data->'sales_rep'),
      'how', CASE WHEN undo->'back' ? (t.id::text) THEN 'back' WHEN NOT (v_before->'tasks' ? (t.id::text)) THEN 'new' ELSE 'kept' END, 'needs_time', undo->'needs_time' ? (t.id::text),
      'original_due_at', t.data->>'original_due_at') ORDER BY t.data->>'scheduled_datetime'), '[]'::jsonb) INTO open_now
    FROM public.records t WHERE t.model_id = f.model_id AND app_private.sales_id(t.data->'client_id') = cid::text AND app_private.outcome_open(t.data);
  IF open_now @> '[{"needs_time":true}]'::jsonb THEN needs := needs || 'time'::text; END IF;
  IF jsonb_array_length(undo->'needs_appointment') > 0 THEN needs := needs || 'appointment'::text; END IF;
  IF (stage_back->>'confirm')::boolean AND nullif(choices->>'stage', '') IS NULL AND mistake THEN needs := needs || 'stage'::text; END IF;
  -- An appointment booked from the old follow-up stays; it was there before the outcome ran, so the picture does not name it.
  IF f.data->>'call_result' = 'appointment_booked' THEN
    undo := jsonb_set(undo, '{appointments}', (undo->'appointments') || coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'at', a.data->>'appointment_date', 'project_id', app_private.sales_id(a.data->'project_id'),
        'back', false, 'why', 'booked', 'issues', '[]'::jsonb, 'now_at', a.data->>'appointment_date', 'now_status', a.data->>'appointment_status'))
      FROM public.records a WHERE a.id = app_private.lz_uuid(app_private.sales_id(f.data->'appointment_id')) AND NOT undo->'appointments' @> jsonb_build_array(jsonb_build_object('id', a.id))
       AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')), '[]'::jsonb));
  END IF;
  INSERT INTO public.app_next_action_events(client_id, task_id, kind, rule, detail)
  VALUES (cid, g, 'superseded', 'result_corrected:' || CASE WHEN mistake THEN 'mistake' ELSE 'callback_outside_unified_number' END, jsonb_build_object('corrected', f.id, 'from', f.data->>'call_result', 'to', p_result, 'by', p_by,
    'request', p_request, 'stage_from', c0->>'client_stage', 'stage_to', c1->>'client_stage', 'undone', undo - 'stays'));
  RETURN jsonb_build_object('correction_id', g, 'corrected', f.id, 'from', f.data->>'call_result', 'to', p_result, 'later_outcome', later, 'needs', to_jsonb(needs), 'stage_choice', stage_back,
    'client', jsonb_build_object('stage', jsonb_build_array(c0->>'client_stage', c1->>'client_stage'), 'status', jsonb_build_array(c0->>'client_status', c1->>'client_status'), 'lost_reason', jsonb_build_array(c0->>'lost_reason', c1->>'lost_reason')),
    'open', open_now,
    'stopped', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'type', app_private.sales_id(t.data->'followup_type'), 'due_at', t.data->>'scheduled_datetime')) FROM public.records t
       WHERE t.id IN (SELECT o::uuid FROM jsonb_object_keys(v_before->'tasks') o) AND t.data->>'followup_status' = 'cancelled'), '[]'::jsonb),
    'stays_cancelled', undo->'stays', 'appointments', undo->'appointments', 'messages', undo->'messages',
    'series', coalesce((SELECT jsonb_agg(jsonb_build_object('sequence', s.sequence_key, 'change', CASE WHEN s.status <> 'active' THEN 'stopped' WHEN s.started_by_task_id = g THEN 'started' ELSE 'back' END))
       FROM public.app_sales_sequence_runs s WHERE s.client_id = cid AND (s.status = 'active') <> (v_before->'runs' ? (s.id::text))), '[]'::jsonb),
    'cancelled_tasks', undo->'cancelled', 'cancelled_sequences', undo->'runs_stopped');
END $$;

-- The engine is quiet while a correction puts things back; the right outcome then goes through it as usual.
CREATE FUNCTION pg_temp.fn_patch(p_sig text, p_count int, p_from text, p_to text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text := pg_get_functiondef(p_sig::regprocedure); found_n int := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
BEGIN
  IF found_n <> p_count THEN RAISE EXCEPTION '%: expected this text % time(s), found %: %', p_sig, p_count, found_n, left(p_from, 140); END IF;
  EXECUTE replace(def, p_from, p_to);
END $$;
SELECT pg_temp.fn_patch('app_private.sales_effects()', 1, $p$BEGIN
 SELECT name INTO n FROM models WHERE id=NEW.model_id;$p$, $p$BEGIN
 -- A correction is putting things back (20261216100000): nothing follows from that.
 IF current_setting('alk.sales_undo',true)='true' THEN RETURN NULL; END IF;
 SELECT name INTO n FROM models WHERE id=NEW.model_id;$p$);
-- The client's loss reason is their latest one that still stands.
SELECT pg_temp.fn_patch('public.recalc_client_derived_data(uuid,text)', 1, $p$      AND nullif(f.data->>'lost_reason','') IS NOT NULL
$p$, $p$      AND nullif(f.data->>'lost_reason','') IS NOT NULL
      AND nullif(f.data->>'result_corrected_by','') IS NULL
$p$);
-- That function runs at every save of a client's follow-up and read every follow-up, call and chat of the company each time.
-- A correction and its preview save several in one go: with 12,000 clients the preview held the sales lock for 5 seconds,
-- and with these two indexes for less than a tenth of one.
CREATE INDEX IF NOT EXISTS app_records_followup_client ON public.records (model_id, public._followup_client_id_of(data), created_at DESC)
  WHERE public._followup_client_id_of(data) IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_records_linked_client ON public.records (model_id, public._link_client_id_of(data))
  WHERE public._link_client_id_of(data) IS NOT NULL;
-- A corrected outcome is one piece of work: the home page's finished tasks and the dashboards' task counts take the first
-- outcome only. The board, the key numbers and the service standards count by the due time, which a correction has not.
SELECT pg_temp.fn_patch('public.app_home_period(text)', 1, $p$      FROM public.records t WHERE t.model_id = m_f
$p$, $p$      FROM public.records t WHERE t.model_id = m_f AND t.data->>'correction_kind' IS DISTINCT FROM 'mistake'
$p$);
SELECT pg_temp.fn_patch('public.app_dashboard_card(jsonb,text,integer,integer)', 1, $p$     WHERE e.at IS NOT NULL AND (NOT (p_spec ? 'kinds')$p$, $p$     WHERE e.at IS NOT NULL AND NOT (e.kind IN ('task_created', 'task_done') AND e.source_id IN (SELECT o.followup_id::text FROM public.app_sales_outcome_pictures o WHERE o.corrects IS NOT NULL))
       AND (NOT (p_spec ? 'kinds')$p$);

-- ---------------------------------------------------------------- what the app calls
-- The window's start: what was recorded, may it be corrected and how.
CREATE FUNCTION public.app_outcome_open(p_followup uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.records := app_private.outcome_task(p_followup); cid uuid := app_private.lz_uuid(app_private.sales_id(f.data->'client_id')); gate jsonb := app_private.outcome_gate(f); me uuid := app_private.sales_actor();
BEGIN
  RETURN jsonb_build_object('gate', gate, 'later_outcome', app_private.outcome_later(f), 'stage', CASE WHEN gate->>'mode' <> 'blocked' THEN app_private.outcome_stage_back(f, app_private.outcome_picture(f)) END,
    'followup', jsonb_build_object('id', f.id, 'type', app_private.sales_id(f.data->'followup_type'), 'result', f.data->>'call_result', 'lost_reason', f.data->>'lost_reason', 'notes', f.data->>'outcome_notes',
      'at', app_private.outcome_at(f), 'by', coalesce(nullif(f.data->>'completed_by_user', ''), app_private.sales_id(f.data->'sales_rep'))),
    'client', (SELECT jsonb_build_object('id', c.id, 'name', c.data->>'client_name', 'stage', c.data->>'client_stage', 'status', c.data->>'client_status') FROM public.records c WHERE c.id = cid),
    'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'at', a.data->>'appointment_date', 'project_id', app_private.sales_id(a.data->'project_id'))) FROM public.records a
       WHERE a.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'appointments') AND app_private.sales_id(a.data->'client_id') = cid::text
         AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')), '[]'::jsonb),
    'request', (SELECT jsonb_build_object('id', q.id, 'result', q.result, 'fields', q.fields, 'choices', q.choices, 'note', q.note, 'why', q.why, 'requested_by', q.requested_by, 'requested_at', q.requested_at,
        'mine', q.requested_by = me) FROM public.app_sales_outcome_requests q WHERE q.followup_id = f.id AND q.status = 'pending'));
END $$;

-- What would change. The correction is really made and then taken back: the block below is rolled back as a whole, the
-- answer is kept in a variable. Nothing is left: no record, history, version, message or notice.
CREATE FUNCTION app_private.outcome_try(p_followup uuid, p_result text, p_fields jsonb, p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE report jsonb;
BEGIN
  BEGIN
    report := app_private.outcome_apply(p_followup, p_result, p_fields, p_choices, NULL, 'mistake', app_private.sales_actor(), NULL);
    RAISE EXCEPTION 'taken back' USING ERRCODE = 'WSPRV';
  EXCEPTION WHEN SQLSTATE 'WSPRV' THEN NULL;
  END;
  RETURN report - ARRAY['correction_id', 'cancelled_tasks', 'cancelled_sequences'];
END $$;

CREATE FUNCTION public.app_outcome_preview(p_followup uuid, p_result text, p_fields jsonb, p_choices jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE gate jsonb := app_private.outcome_gate(app_private.outcome_task(p_followup));
BEGIN
  IF gate->>'mode' = 'blocked' THEN RETURN jsonb_build_object('gate', gate); END IF;
  RETURN app_private.outcome_try(p_followup, p_result, p_fields, p_choices) || jsonb_build_object('gate', gate);
END $$;

CREATE FUNCTION app_private.outcome_refuse(p_report jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_report->'needs' ? 'stage' THEN RAISE EXCEPTION 'Confirm the stage the client goes back to'; END IF;
  IF p_report->'needs' ? 'appointment' THEN RAISE EXCEPTION 'Choose what happens to the appointment'; END IF;
  IF p_report->'needs' ? 'time' THEN RAISE EXCEPTION 'Choose a new time for the follow-ups that come back'; END IF;
END $$;

CREATE FUNCTION app_private.outcome_blocked(p_gate jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_gate->>'blocked' = 'corrected' THEN RAISE EXCEPTION 'This follow-up was already corrected; choose the newer one';
  ELSIF p_gate->>'blocked' = 'deal' THEN RAISE EXCEPTION 'Outcomes about a deal are corrected on the deal';
  ELSIF p_gate->>'blocked' = 'retired' THEN RAISE EXCEPTION 'This client is retired; bring them back first'; END IF;
END $$;

-- Correct it, or ask the manager. The same press twice does it once.
CREATE FUNCTION public.app_outcome_correct(p_followup uuid, p_result text, p_fields jsonb, p_choices jsonb, p_reference text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f public.records; gate jsonb; me uuid; report jsonb; prior uuid; q public.app_sales_outcome_requests; who record; ws uuid := app_private.workspace_of_kind('sales'); cname text; mname record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  f := app_private.outcome_task(p_followup); me := app_private.sales_actor();
  IF p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{8,80}$' THEN RAISE EXCEPTION 'reference is required'; END IF;
  SELECT r.id INTO prior FROM public.records r WHERE r.id = app_private.lz_uuid(f.data->>'result_corrected_by') AND r.data->>'correction_reference' = p_reference;
  IF prior IS NOT NULL THEN RETURN jsonb_build_object('status', 'corrected', 'replayed', true, 'correction_id', prior); END IF;
  SELECT x.* INTO q FROM public.app_sales_outcome_requests x WHERE x.reference = p_reference;
  IF q.id IS NOT NULL THEN
    IF q.requested_by <> me OR q.followup_id <> f.id THEN RAISE EXCEPTION 'reference is already used'; END IF;
    RETURN jsonb_build_object('status', 'requested', 'replayed', true, 'request_id', q.id);
  END IF;
  gate := app_private.outcome_gate(f);
  PERFORM app_private.outcome_blocked(gate);
  IF gate->>'mode' = 'direct' THEN
    report := app_private.outcome_apply(f.id, p_result, p_fields, p_choices, p_reference, 'mistake', me, NULL);
    PERFORM app_private.outcome_refuse(report);
    RETURN report || jsonb_build_object('status', 'corrected', 'replayed', false);
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_sales_outcome_requests x WHERE x.followup_id = f.id AND x.status = 'pending') THEN RAISE EXCEPTION 'A correction of this follow-up is already waiting for the manager'; END IF;
  report := app_private.outcome_try(f.id, p_result, p_fields, p_choices); -- it must be possible before anybody is asked
  PERFORM app_private.outcome_refuse(report);
  INSERT INTO public.app_sales_outcome_requests(followup_id, client_id, old_result, result, fields, choices, why, note, reference, requested_by)
  VALUES (f.id, app_private.lz_uuid(app_private.sales_id(f.data->'client_id')), f.data->>'call_result', p_result, coalesce(p_fields, '{}'::jsonb), coalesce(p_choices, '{}'::jsonb),
    ARRAY(SELECT jsonb_array_elements_text(gate->'why')), nullif(btrim(p_note), ''), p_reference, me) RETURNING * INTO q;
  SELECT c.data->>'client_name' INTO cname FROM public.records c WHERE c.id = q.client_id;
  SELECT coalesce(nullif(u.name_en, ''), u.name_ar) AS en, coalesce(nullif(u.name_ar, ''), u.name_en) AS ar INTO mname FROM public.users u WHERE u.id = me;
  FOR who IN SELECT DISTINCT m.user_id FROM public.app_workspace_members m WHERE m.workspace_id = ws AND m.status = 'active' AND m.user_id <> me AND app_private.user_scope(ws, m.user_id, 'outcomes.approve') <> 'none' LOOP
    PERFORM app_private.lz_notify(who.user_id, 'outcome_correction_request', 'Correction to approve: ' || coalesce(cname, 'client'), 'تصحيح بانتظار اعتمادك: ' || coalesce(cname, 'عميل'),
      mname.en || ' asks to correct an outcome. Nothing has changed yet.', mname.ar || ' يطلب تصحيح نتيجة. لم يتغير شيء بعد.', '/model/clients/' || q.client_id || '?outcome=' || f.id, 'outcome_request:' || q.id || ':' || who.user_id, now());
  END LOOP;
  RETURN jsonb_build_object('status', 'requested', 'replayed', false, 'request_id', q.id, 'why', to_jsonb(q.why));
END $$;

-- approve: somebody with outcomes.approve; reject: the same, with a reason; withdraw: whoever asked.
CREATE FUNCTION public.app_outcome_decide(p_request uuid, p_action text, p_note text DEFAULT NULL, p_choices jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE q public.app_sales_outcome_requests; f public.records; gate jsonb; me uuid := app_private.sales_actor(); report jsonb := '{}'; cname text; done text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT x.* INTO q FROM public.app_sales_outcome_requests x WHERE x.id = p_request FOR UPDATE;
  IF q.id IS NULL OR NOT (q.requested_by = me OR app_private.has('sales', 'outcomes.approve')) THEN RAISE EXCEPTION 'Request not found' USING ERRCODE = '42501'; END IF;
  done := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' WHEN 'withdraw' THEN 'withdrawn' END;
  IF done IS NULL THEN RAISE EXCEPTION 'Unknown action'; END IF;
  IF p_action = 'withdraw' AND q.requested_by <> me THEN RAISE EXCEPTION 'Only the person who asked can withdraw it' USING ERRCODE = '42501'; END IF;
  IF p_action <> 'withdraw' AND NOT app_private.has('sales', 'outcomes.approve') THEN RAISE EXCEPTION 'Only a manager can decide this' USING ERRCODE = '42501'; END IF;
  IF q.status <> 'pending' THEN
    IF q.status = done THEN RETURN jsonb_build_object('status', q.status, 'replayed', true, 'correction_id', q.correction_id); END IF;
    RAISE EXCEPTION 'This request was already decided'; END IF;
  IF p_action = 'reject' AND nullif(btrim(coalesce(p_note, '')), '') IS NULL THEN RAISE EXCEPTION 'Write why it is rejected'; END IF;
  IF p_action = 'approve' THEN
    f := app_private.outcome_task(q.followup_id); gate := app_private.outcome_gate(f);
    PERFORM app_private.outcome_blocked(gate);
    report := app_private.outcome_apply(f.id, q.result, q.fields, q.choices || coalesce(p_choices, '{}'::jsonb), q.reference, 'mistake', q.requested_by, q.id);
    PERFORM app_private.outcome_refuse(report);
  END IF;
  UPDATE public.app_sales_outcome_requests SET status = done, decided_by = me, decided_at = now(), decision_note = nullif(btrim(p_note), ''), correction_id = (report->>'correction_id')::uuid WHERE id = q.id;
  IF p_action <> 'withdraw' AND q.requested_by <> me THEN
    SELECT c.data->>'client_name' INTO cname FROM public.records c WHERE c.id = q.client_id;
    PERFORM app_private.lz_notify(q.requested_by, 'outcome_correction_decided',
      CASE done WHEN 'approved' THEN 'Correction approved: ' ELSE 'Correction rejected: ' END || coalesce(cname, 'client'), CASE done WHEN 'approved' THEN 'اعتُمد التصحيح: ' ELSE 'رُفض التصحيح: ' END || coalesce(cname, 'عميل'),
      coalesce(nullif(btrim(p_note), ''), 'The client and their follow-ups are updated.'), coalesce(nullif(btrim(p_note), ''), 'تم تحديث العميل ومتابعاته.'),
      '/model/clients/' || q.client_id, 'outcome_decided:' || q.id, now());
  END IF;
  RETURN report || jsonb_build_object('status', done, 'replayed', false);
END $$;

-- The requests waiting: all for whoever approves, else one's own. p_client: of one client.
CREATE FUNCTION public.app_outcome_requests(p_client uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.sales_actor(); approver boolean := app_private.has('sales', 'outcomes.approve');
BEGIN
  IF me IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('approver', approver, 'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'followup_id', q.followup_id, 'client_id', q.client_id, 'client_name', c.data->>'client_name',
      'from', q.old_result, 'to', q.result, 'why', q.why, 'note', q.note, 'requested_by', q.requested_by, 'requested_at', q.requested_at, 'mine', q.requested_by = me) ORDER BY q.requested_at)
    FROM public.app_sales_outcome_requests q JOIN public.records c ON c.id = q.client_id
   WHERE q.status = 'pending' AND (p_client IS NULL OR q.client_id = p_client) AND (approver OR q.requested_by = me) AND app_private.sales_client_access(q.client_id)), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- the call-back tool, on the same undo
-- «تسجيل اتصال عميل من خارج الرقم الموحد»: free for a client who had not answered, as before. For any other outcome it
-- follows the rules above, so it is no way around the manager. The signature, the checks and the answer stay.
CREATE OR REPLACE FUNCTION public.app_callback_correct(p_followup uuid, p_result text, p_fields jsonb, p_reference text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp' AS $$
DECLARE actor uuid; f public.records; fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); cid uuid; prior uuid; gate jsonb; report jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-sales-transaction', 0));
  actor := app_private.sales_actor();
  IF actor IS NULL OR NOT app_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  IF p_reference IS NULL OR p_reference !~ '^[A-Za-z0-9_-]{8,80}$' THEN RAISE EXCEPTION 'reference is required'; END IF;
  -- The same press twice records one correction.
  SELECT r.id INTO prior FROM public.records r WHERE r.model_id = fm AND r.data->>'correction_reference' = p_reference;
  IF prior IS NOT NULL THEN RETURN jsonb_build_object('replayed', true, 'correction_id', prior, 'created', app_private.callback_created_work(prior)); END IF;
  SELECT r.* INTO f FROM public.records r WHERE r.id = p_followup AND r.model_id = fm FOR UPDATE;
  IF f.id IS NULL OR f.data->>'followup_status' IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Choose a closed follow-up'; END IF;
  IF nullif(f.data->>'result_corrected_by', '') IS NOT NULL THEN RAISE EXCEPTION 'This follow-up was already corrected; choose the newer one'; END IF;
  cid := nullif(app_private.sales_id(f.data->'client_id'), '')::uuid;
  IF cid IS NULL OR NOT app_private.sales_client_access(cid) OR NOT app_private.sales_record_access(f.model_id, f.id, f.data) THEN RAISE EXCEPTION 'You cannot see this client' USING ERRCODE = '42501'; END IF;
  IF coalesce(f.data->>'call_result', '') NOT IN ('no_answer', 'no_response') THEN
    gate := app_private.outcome_gate(f);
    PERFORM app_private.outcome_blocked(gate);
    IF gate->>'mode' <> 'direct' THEN RAISE EXCEPTION 'A manager approves this correction; use Correct outcome'; END IF;
  END IF;
  report := app_private.outcome_apply(f.id, p_result, p_fields, '{}'::jsonb, p_reference, 'callback', actor, NULL);
  -- This tool has no place to choose a time or say what happens to an appointment.
  IF report->'needs' ?| ARRAY['time', 'appointment'] THEN RAISE EXCEPTION 'Something that comes back needs your choice; use Correct outcome'; END IF;
  RETURN jsonb_build_object('replayed', false, 'correction_id', report->'correction_id', 'corrected', f.id, 'from', f.data->>'call_result', 'to', p_result,
    'cancelled_tasks', report->'cancelled_tasks', 'cancelled_sequences', report->'cancelled_sequences', 'created', app_private.callback_created_work((report->>'correction_id')::uuid));
END $$;

-- ---------------------------------------------------------------- rights
REVOKE ALL ON FUNCTION app_private.outcome_keys(jsonb, text), app_private.outcome_open(jsonb), app_private.outcome_snapshot(uuid, uuid), app_private.outcome_picture_before(), app_private.outcome_picture_after(),
  app_private.outcome_at(public.records), app_private.outcome_picture(public.records), app_private.outcome_about_deal(text, jsonb), app_private.outcome_deal_since(uuid, timestamptz), app_private.outcome_proven_stage(uuid, timestamptz),
  app_private.outcome_later(public.records), app_private.outcome_gate(public.records), app_private.outcome_task(uuid), app_private.outcome_task_person(uuid, jsonb, text, timestamptz), app_private.outcome_undo(public.records, jsonb, jsonb, boolean),
  app_private.outcome_stage_back(public.records, jsonb), app_private.outcome_client_back(public.records, jsonb, jsonb, boolean), app_private.outcome_apply(uuid, text, jsonb, jsonb, text, text, uuid, uuid),
  app_private.outcome_try(uuid, text, jsonb, jsonb), app_private.outcome_refuse(jsonb), app_private.outcome_blocked(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_outcome_open(uuid), public.app_outcome_preview(uuid, text, jsonb, jsonb), public.app_outcome_correct(uuid, text, jsonb, jsonb, text, text),
  public.app_outcome_decide(uuid, text, text, jsonb), public.app_outcome_requests(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.app_outcome_open(uuid), public.app_outcome_preview(uuid, text, jsonb, jsonb), public.app_outcome_correct(uuid, text, jsonb, jsonb, text, text),
  public.app_outcome_decide(uuid, text, text, jsonb), public.app_outcome_requests(uuid) TO authenticated;
COMMIT;
