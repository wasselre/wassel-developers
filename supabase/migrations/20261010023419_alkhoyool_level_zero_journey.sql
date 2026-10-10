-- Level Zero, phase 4: the sales journey, configured in the catalog.
-- * Qualification: a customer-service "Interested" becomes an evening
--   introduction call by the owner (catalog variant on who recorded it);
--   unanswered calls retry in the next shift period, then an introduction and
--   a weekly WhatsApp sequence; interested clients who stop answering get
--   their own sequence. Sequences end in the client status Unresponsive; a
--   reply (WhatsApp or answered call) ends them and reopens normal handling.
-- * Sequence steps run in "task" mode (a WhatsApp task for the owner with the
--   suggested message). "auto" mode only writes held rows to
--   alk_customer_outbox (status held_capability_off): nothing is ever sent.
-- * Appointments: reminders from the catalog (WhatsApp on the day at 09:00,
--   the day-before call kept), replaced on reschedule, removed on cancel;
--   no-show after config.no_show_grace_minutes → recovery call in the owner's
--   next period; same-day duplicate-visit guard; people's appointments need a
--   client, project, time and salesperson.
-- * After a visit: Interested (with a reason that picks the next action),
--   Requested reservation (completed by the reservation tool itself), Not
--   interested.
-- * Reservations: sent → signed form + payment evidence → confirmation by a
--   holder of the new reservations.confirm permission; document checkpoints
--   while waiting; discounts below the list price need the same permission;
--   refunds requested → approved → paid. Financing: every status creates the
--   next checkpoint; cash buyers skip financing.
-- * Fixes the phase 3 gap: a changed next action whose type already had an
--   open task now moves that task to the chosen time.
-- No hours, timezone, delays, people or role names are hard-coded: they come
-- from the catalog, alk_sales_policy.config and the workspace settings and
-- shifts. Seeds below are data. Nothing is sent, scheduled or activated.
-- See docs/level-zero.md (Phase 4).
BEGIN;

-- ---------------------------------------------------------------- permission
INSERT INTO public.alk_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
VALUES ('reservations.confirm', 'sales', false, false, 'Confirm reservations, approve discounts and refunds', 'تأكيد الحجوزات واعتماد الخصومات والمبالغ المستردة', 49)
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.alk_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'reservations.confirm', 'all' FROM public.alk_workspace_roles r
 WHERE r.workspace_id = alkhoyool_private.workspace_of_kind('sales') AND r.key = 'manager'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- tables
-- Held customer messages: sequence steps and appointment reminders in "auto"
-- mode join the outside-hours acknowledgement. There is still no sender.
ALTER TABLE public.alk_customer_outbox DROP CONSTRAINT alk_customer_outbox_kind_check;
ALTER TABLE public.alk_customer_outbox ADD CONSTRAINT alk_customer_outbox_kind_check
  CHECK (kind IN ('outside_hours_ack','sequence_step','appointment_reminder'));
ALTER TABLE public.alk_customer_outbox
  ADD COLUMN client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  ADD COLUMN source_id text,
  ADD COLUMN scheduled_for timestamptz,
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancel_reason text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 200);
CREATE INDEX alk_customer_outbox_client ON public.alk_customer_outbox(client_id, created_at DESC);
CREATE INDEX alk_customer_outbox_source ON public.alk_customer_outbox(source_id) WHERE status = 'held_capability_off';

ALTER TABLE public.alk_next_action_events DROP CONSTRAINT alk_next_action_events_kind_check;
ALTER TABLE public.alk_next_action_events ADD CONSTRAINT alk_next_action_events_kind_check
  CHECK (kind IN ('backstop','superseded','override','overdue_assignee','overdue_supervisor','sequence','reactivated','reminder'));

-- One running sequence per client. `definition` is the catalog sequence as it
-- was when the sequence started (later catalog edits apply to new ones).
CREATE TABLE public.alk_sales_sequence_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  sequence_key text NOT NULL,
  definition jsonb NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  started_at timestamptz NOT NULL,
  -- Step days count from here.
  anchor_at timestamptz NOT NULL,
  owner_user_id uuid,
  started_by_task_id uuid,
  rule text NOT NULL,
  -- The last step that fired (-1 = none yet) and its open task, if a person does it.
  step_index int NOT NULL DEFAULT -1,
  current_task_id uuid,
  last_due_at timestamptz,
  -- When the current step counts as missed (the next step's time) or, after the
  -- last step, when the sequence ends if nobody acted on it.
  next_at timestamptz,
  ended_at timestamptz,
  end_reason text,
  events jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX alk_sales_sequence_runs_one_active ON public.alk_sales_sequence_runs(client_id) WHERE status = 'active';
CREATE INDEX alk_sales_sequence_runs_due ON public.alk_sales_sequence_runs(next_at) WHERE status = 'active';
ALTER TABLE public.alk_sales_sequence_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_sales_sequence_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.alk_sales_sequence_runs TO authenticated;
GRANT ALL ON public.alk_sales_sequence_runs TO service_role;
CREATE POLICY alkhoyool_account_boundary ON public.alk_sales_sequence_runs AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alk_sequence_read ON public.alk_sales_sequence_runs FOR SELECT TO authenticated
  USING (alkhoyool_private.response_visible(client_id, owner_user_id, NULL));

-- ---------------------------------------------------------------- policy (config)
-- As before, plus no_show_grace_minutes (default 120): a visit not recorded
-- this long after the appointment is a no-show. no_show_hours stays accepted
-- for the legacy page but no longer decides anything.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_policy_normalize(p jsonb, p_check_types boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  defaults jsonb := '{"hot_lead_minutes":5,"whatsapp_wait_hours":24,"whatsapp_escalation_days":5,"after_visit_attempt_cap":3,"no_show_hours":24,
    "no_show_grace_minutes":120,
    "unknown_project":"any_available","cancelled_tasks_count":true,
    "default_contact_time":"10:00",
    "live_response_types":["missed_call_callback","appointment_booking_call","evening_intro_call"],"live_response_new_only":["appointment_booking_call"],
    "backstop_enabled":true,"backstop_grace_minutes":60,"backstop_followup_type":"whatsapp_follow_up","backstop_no_show_type":"no_show_recovery_call","backstop_max_per_tick":25,
    "overdue_notify_assignee_minutes":30,"overdue_escalate_minutes":240,
    "coverage_by_role":{"customer_service":"customer_service"},"default_coverage":"sales"}'::jsonb;
  ranges jsonb := '{"hot_lead_minutes":[1,120],"whatsapp_wait_hours":[1,168],"whatsapp_escalation_days":[2,30],"after_visit_attempt_cap":[1,20],
    "no_show_hours":[1,168],"no_show_grace_minutes":[10,10080],"backstop_grace_minutes":[5,1440],"backstop_max_per_tick":[1,500],"overdue_notify_assignee_minutes":[0,1440],
    "overdue_escalate_minutes":[1,10080]}'::jsonb;
  out jsonb; k text; v numeric; types text[]; x text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Invalid sales policy: it must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT defaults ? k THEN RAISE EXCEPTION 'Invalid sales policy: unknown setting %', k; END IF;
  END LOOP;
  out := defaults || jsonb_strip_nulls(p);
  FOR k IN SELECT jsonb_object_keys(ranges) LOOP
    BEGIN v := (out->>k)::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < (ranges->k->>0)::numeric OR v > (ranges->k->>1)::numeric THEN
      RAISE EXCEPTION 'Invalid sales policy: % must be a whole number between % and %', k, ranges->k->>0, ranges->k->>1;
    END IF;
    out := out || jsonb_build_object(k, v::int);
  END LOOP;
  IF out->>'unknown_project' NOT IN ('any_available','manager_queue') THEN RAISE EXCEPTION 'Invalid sales policy: unknown_project'; END IF;
  FOREACH k IN ARRAY ARRAY['cancelled_tasks_count','backstop_enabled'] LOOP
    IF jsonb_typeof(out->k) <> 'boolean' THEN RAISE EXCEPTION 'Invalid sales policy: % must be true or false', k; END IF;
  END LOOP;
  IF coalesce(out->>'default_contact_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Invalid sales policy: default_contact_time must be HH:MM'; END IF;
  SELECT array_agg(t->>'type') INTO types FROM public.alk_sales_policy pol, jsonb_array_elements(pol.catalog->'followup_types') t;
  types := coalesce(types, '{}');
  FOREACH k IN ARRAY ARRAY['live_response_types','live_response_new_only'] LOOP
    IF jsonb_typeof(out->k) <> 'array' THEN RAISE EXCEPTION 'Invalid sales policy: % must be a list', k; END IF;
    FOR x IN SELECT jsonb_array_elements_text(out->k) LOOP
      IF p_check_types AND NOT x = ANY (types) THEN RAISE EXCEPTION 'Invalid sales policy: % lists unknown follow-up type %', k, x; END IF;
    END LOOP;
    out := out || jsonb_build_object(k, coalesce((SELECT jsonb_agg(DISTINCT y) FROM jsonb_array_elements_text(out->k) y), '[]'::jsonb));
  END LOOP;
  FOREACH k IN ARRAY ARRAY['backstop_followup_type','backstop_no_show_type'] LOOP
    IF p_check_types AND NOT coalesce(out->>k,'') = ANY (types) THEN RAISE EXCEPTION 'Invalid sales policy: % must be a catalog follow-up type', k; END IF;
  END LOOP;
  IF (out->>'overdue_escalate_minutes')::int < (out->>'overdue_notify_assignee_minutes')::int THEN
    RAISE EXCEPTION 'Invalid sales policy: the supervisor is alerted after the assignee';
  END IF;
  IF jsonb_typeof(out->'coverage_by_role') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(out->'coverage_by_role') e WHERE e.key !~ '^[a-z0-9_]{1,60}$' OR e.value NOT IN ('sales','customer_service')) THEN
    RAISE EXCEPTION 'Invalid sales policy: coverage_by_role maps role keys to sales or customer_service';
  END IF;
  IF out->>'default_coverage' NOT IN ('sales','customer_service') THEN RAISE EXCEPTION 'Invalid sales policy: default_coverage'; END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- small helpers
-- A variant condition. Every given part must hold: a field of the completed
-- task (field + equals | present), the client's stage or status, whether the
-- person who recorded the outcome holds a Sales role, and whether that person
-- is the client's owner.
CREATE FUNCTION alkhoyool_private.sales_when_ctx(p_cond jsonb, p_data jsonb, p_client jsonb, p_recorder uuid, p_owner uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid; stage text;
BEGIN
  IF p_cond IS NULL OR jsonb_typeof(p_cond) <> 'object'
     OR NOT (p_cond ?| ARRAY['field','client_stage','client_status','recorded_by_role','recorded_by_owner']) THEN RETURN false; END IF;
  IF nullif(p_cond->>'field','') IS NOT NULL AND NOT alkhoyool_private.sales_when(p_cond, p_data) THEN RETURN false; END IF;
  IF p_cond ? 'client_stage' THEN
    stage := coalesce(nullif(p_client->>'client_stage',''), alkhoyool_private.sales_first_stage((SELECT catalog FROM public.alk_sales_policy WHERE id)));
    IF stage IS DISTINCT FROM p_cond->>'client_stage' THEN RETURN false; END IF;
  END IF;
  IF p_cond ? 'client_status' AND (p_client->>'client_status') IS DISTINCT FROM (p_cond->>'client_status') THEN RETURN false; END IF;
  IF p_cond ? 'recorded_by_role' THEN
    ws := alkhoyool_private.workspace_of_kind('sales');
    IF p_recorder IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key = p_cond->>'recorded_by_role'
         AND r.id IN (SELECT alkhoyool_private.user_role_ids(ws, p_recorder))) THEN RETURN false; END IF;
  END IF;
  IF p_cond ? 'recorded_by_owner'
     AND coalesce(p_recorder IS NOT NULL AND p_recorder = p_owner, false) IS DISTINCT FROM (p_cond->>'recorded_by_owner')::boolean THEN RETURN false; END IF;
  RETURN true;
END $$;

-- A delay in days taken from a catalog setting: the reservation document
-- checkpoint, or the financing checkpoint of a status (the event record's
-- status, else the client's latest financing record).
CREATE FUNCTION alkhoyool_private.sales_delay_ref(p_cat jsonb, p_ref text, p_client uuid, p_record jsonb) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE st text;
BEGIN
  IF p_ref = 'reservation.followup_days' THEN
    RETURN coalesce(nullif(p_cat->'reservation'->>'followup_days','')::int, 1);
  ELSIF p_ref = 'financing.checkpoint_days' THEN
    st := nullif(p_record->>'financing_status','');
    IF st IS NULL THEN
      SELECT f.data->>'financing_status' INTO st FROM public.records f JOIN public.models m ON m.id = f.model_id
       WHERE m.name = 'financing' AND alkhoyool_private.sales_id(f.data->'client_id') = p_client::text ORDER BY f.updated_at DESC, f.created_at DESC LIMIT 1;
    END IF;
    RETURN coalesce(nullif(p_cat->'financing'->'statuses'->st->>'checkpoint_days','')::int, nullif(p_cat->'financing'->>'checkpoint_days','')::int, 3);
  END IF;
  RETURN 1;
END $$;

-- A status that ends outreach (the end status of a catalog sequence).
CREATE FUNCTION alkhoyool_private.sales_dormant_status(p_cat jsonb, p_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_status IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(p_cat->'sequences') = 'object' THEN p_cat->'sequences' ELSE '{}'::jsonb END) s
  WHERE s.value->>'end_status' = p_status) $$;

-- The due time of a sequence step: N days after the anchor (at the step's
-- time or the default contact time; day 0 = the anchor), inside the person's
-- covered time.
CREATE FUNCTION alkhoyool_private.sales_sequence_step_due(p_ws uuid, p_step jsonb, p_anchor timestamptz, p_user uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$ SELECT alkhoyool_private.sales_due(p_ws,
  jsonb_build_object('delay', jsonb_build_object('value', coalesce(nullif(p_step->>'day','')::int, 0), 'unit', 'days'))
  || CASE WHEN nullif(p_step->>'at_time','') IS NOT NULL THEN jsonb_build_object('at_time', p_step->>'at_time') ELSE '{}'::jsonb END,
  p_anchor, p_user) $$;

-- A new task even when the client already has an open task of the same type
-- (sequence steps). Idempotent by event key, like sales_task.
CREATE FUNCTION alkhoyool_private.sales_task_distinct(p_client uuid, p_type text, p_due timestamptz, p_event text, p_extra jsonb DEFAULT '{}') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE task uuid; c jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-client:'||p_client::text,0));
  SELECT id INTO task FROM public.records WHERE data->>'sales_event_key' = p_event;
  IF task IS NOT NULL THEN RETURN task; END IF;
  SELECT data INTO c FROM public.records WHERE id = p_client;
  task := gen_random_uuid();
  INSERT INTO public.records(id, model_id, data) SELECT task, m.id, jsonb_build_object('client_id', p_client, 'client_name', c->>'client_name', 'client_phone', c->>'phone_number',
    'followup_type', jsonb_build_array(p_type), 'scheduled_datetime', p_due, 'followup_status', 'open', 'followup_number', 1, 'sales_event_key', p_event,
    'sales_engine', 'alkhoyool-v1') || coalesce(p_extra, '{}'::jsonb)
  FROM public.models m WHERE m.name = 'followups';
  RETURN task;
END $$;

-- Our WhatsApp line for a held message: the line the customer last wrote to.
CREATE FUNCTION alkhoyool_private.sales_outbox_line(p_client uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce((SELECT c.company_number FROM public.alk_contacts c WHERE c.client_id = p_client AND c.channel = 'whatsapp'
  ORDER BY c.arrived_at DESC LIMIT 1), 'official') $$;

-- Held messages that will not be needed any more.
CREATE FUNCTION alkhoyool_private.sales_outbox_cancel(p_client uuid, p_source text, p_reason text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n int;
BEGIN
  UPDATE public.alk_customer_outbox SET status = 'cancelled', cancelled_at = now(), cancel_reason = left(p_reason, 200)
   WHERE status = 'held_capability_off' AND kind IN ('sequence_step','appointment_reminder')
     AND (p_client IS NULL OR client_id = p_client) AND (p_source IS NULL OR source_id = p_source);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ---------------------------------------------------------------- sequences
-- The sequence steps are fired one at a time. A step in "task" mode is a task
-- for the owner (future-dated until its day); a step in "auto" mode is a held
-- outbox row and the next step fires at once. After the last step the
-- sequence ends when its task is resolved, or end_after_days after it.
CREATE FUNCTION alkhoyool_private.sales_sequence_fire(p_run uuid, p_now timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r public.alk_sales_sequence_runs; ws uuid := alkhoyool_private.workspace_of_kind('sales'); steps jsonb; n int; idx int; step jsonb;
  due timestamptz; task uuid; owner uuid; ttype text; c jsonb; phone text; end_days int;
BEGIN
  LOOP
    SELECT * INTO r FROM public.alk_sales_sequence_runs WHERE id = p_run FOR UPDATE;
    IF r.id IS NULL OR r.status <> 'active' THEN RETURN; END IF;
    steps := r.definition->'steps'; n := jsonb_array_length(steps); idx := r.step_index + 1;
    end_days := coalesce(nullif(r.definition->>'end_after_days','')::int, 2);
    SELECT data INTO c FROM public.records WHERE id = r.client_id;
    owner := coalesce(alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c->'client_owner')), r.owner_user_id);
    IF idx >= n THEN
      UPDATE public.alk_sales_sequence_runs SET next_at = coalesce(last_due_at, p_now) + make_interval(days => end_days) WHERE id = r.id;
      RETURN;
    END IF;
    step := steps->idx;
    due := alkhoyool_private.sales_sequence_step_due(ws, step, r.anchor_at, owner);
    ttype := coalesce(nullif(r.definition->>'task_type',''), 'whatsapp_follow_up');
    IF coalesce(step->>'mode','task') = 'auto' THEN
      phone := public.ksa_phone_canon(c->>'phone_number');
      IF phone IS NOT NULL THEN
        INSERT INTO public.alk_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, template, payload, dedupe_key, client_id, source_id, scheduled_for)
        VALUES (ws, 'sequence_step', 'whatsapp', alkhoyool_private.sales_outbox_line(r.client_id), phone, coalesce(step->>'template_key','sequence_step'),
          jsonb_build_object('run_id', r.id, 'sequence', r.sequence_key, 'step', idx + 1, 'steps', n, 'day', step->'day', 'owner', owner,
            'message_ar', step->'message_ar', 'message_en', step->'message_en'),
          'sequence:' || r.id || ':' || idx, r.client_id, r.id::text, due)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
      UPDATE public.alk_sales_sequence_runs SET step_index = idx, current_task_id = NULL, last_due_at = due,
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'step_held', 'step', idx + 1, 'due_at', due, 'rule', 'mode:auto',
          'note', CASE WHEN phone IS NULL THEN 'no customer phone' END))
       WHERE id = r.id;
      CONTINUE;
    END IF;
    task := alkhoyool_private.sales_task_distinct(r.client_id, ttype, due, 'sequence:' || r.id || ':' || idx,
      jsonb_build_object('sequence_run_id', r.id, 'sequence_key', r.sequence_key, 'sequence_step', idx + 1, 'sequence_steps', n, 'sequence_day', step->'day',
        'suggested_template', step->>'template_key', 'suggested_message_ar', step->>'message_ar', 'suggested_message_en', step->>'message_en',
        'level_zero_rule', 'sequence', 'next_action_rule', 'sequence:' || r.sequence_key || ':step' || (idx + 1)));
    UPDATE public.alk_sales_sequence_runs SET step_index = idx, current_task_id = task, last_due_at = due,
      next_at = CASE WHEN idx + 1 < n THEN alkhoyool_private.sales_sequence_step_due(ws, steps->(idx + 1), r.anchor_at, owner) ELSE due + make_interval(days => end_days) END,
      owner_user_id = coalesce(owner_user_id, (SELECT alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(x.data->'client_owner')) FROM public.records x WHERE x.id = r.client_id)),
      events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'step_task', 'step', idx + 1, 'due_at', due, 'task', task))
     WHERE id = r.id;
    RETURN;
  END LOOP;
END $$;

-- The last step passed without a reply: the client becomes the sequence's end
-- status (Unresponsive) and outreach stops. Owner and history stay.
CREATE FUNCTION alkhoyool_private.sales_sequence_end(p_run uuid, p_now timestamptz, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r public.alk_sales_sequence_runs; c jsonb; cat jsonb; ids uuid[];
BEGIN
  SELECT * INTO r FROM public.alk_sales_sequence_runs WHERE id = p_run FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'active' THEN RETURN; END IF;
  UPDATE public.alk_sales_sequence_runs SET status = 'completed', ended_at = p_now, end_reason = p_reason, next_at = NULL, current_task_id = NULL,
    events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'ended', 'rule', p_reason, 'status', r.definition->>'end_status'))
   WHERE id = r.id;
  WITH done AS (
    UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'sequence_completed', 'cancelled_at', p_now)
     WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups') AND data->>'sequence_run_id' = r.id::text
       AND coalesce(data->>'followup_status','open') IN ('open','in_progress','scheduled') RETURNING id)
  SELECT array_agg(id) INTO ids FROM done;
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  SELECT data INTO c FROM public.records WHERE id = r.client_id;
  IF nullif(r.definition->>'end_status','') IS NOT NULL AND NOT alkhoyool_private.sales_closed_stage(cat, c->>'client_stage') THEN
    UPDATE public.records SET data = data || jsonb_build_object('client_status', r.definition->>'end_status', 'dormant_previous_status', c->>'client_status',
      'dormant_since', p_now, 'dormant_sequence', r.sequence_key) WHERE id = r.client_id;
  END IF;
  INSERT INTO public.alk_next_action_events(at, client_id, kind, rule, detail)
  VALUES (p_now, r.client_id, 'sequence', 'catalog:sequences.' || r.sequence_key || '.end_status',
    jsonb_build_object('event', 'ended', 'run', r.id, 'reason', p_reason, 'status', r.definition->>'end_status', 'cancelled_tasks', to_jsonb(ids)));
END $$;

-- Ends one running sequence early (reply, appointment, closing outcome…):
-- its open step tasks and held messages are cancelled.
CREATE FUNCTION alkhoyool_private.sales_sequence_cancel(p_run uuid, p_reason text, p_except uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r public.alk_sales_sequence_runs; ids uuid[]; held int;
BEGIN
  SELECT * INTO r FROM public.alk_sales_sequence_runs WHERE id = p_run FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'active' THEN RETURN 0; END IF;
  UPDATE public.alk_sales_sequence_runs SET status = 'cancelled', ended_at = now(), end_reason = p_reason, next_at = NULL, current_task_id = NULL,
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'cancelled', 'rule', p_reason))
   WHERE id = r.id;
  WITH done AS (
    UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', p_reason, 'cancelled_at', now())
     WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups') AND data->>'sequence_run_id' = r.id::text AND id IS DISTINCT FROM p_except
       AND coalesce(data->>'followup_status','open') IN ('open','in_progress','scheduled') RETURNING id)
  SELECT array_agg(id) INTO ids FROM done;
  held := alkhoyool_private.sales_outbox_cancel(r.client_id, r.id::text, p_reason);
  INSERT INTO public.alk_next_action_events(client_id, kind, rule, detail)
  VALUES (r.client_id, 'sequence', p_reason, jsonb_build_object('event', 'cancelled', 'run', r.id, 'sequence', r.sequence_key, 'step', r.step_index + 1,
    'cancelled_tasks', to_jsonb(ids), 'held_messages_cancelled', held));
  RETURN 1;
END $$;

CREATE FUNCTION alkhoyool_private.sales_sequence_cancel_all(p_client uuid, p_reason text, p_except uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r uuid; n int := 0;
BEGIN
  IF p_client IS NULL THEN RETURN 0; END IF;
  FOR r IN SELECT id FROM public.alk_sales_sequence_runs WHERE client_id = p_client AND status = 'active' LOOP
    n := n + alkhoyool_private.sales_sequence_cancel(r, p_reason, p_except);
  END LOOP;
  RETURN n;
END $$;

-- Starts a catalog sequence for the client (a running one is replaced).
CREATE FUNCTION alkhoyool_private.sales_sequence_start(p_client uuid, p_key text, p_now timestamptz, p_rule text, p_task uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE seq jsonb; run uuid; owner uuid;
BEGIN
  SELECT catalog->'sequences'->p_key INTO seq FROM public.alk_sales_policy WHERE id;
  IF seq IS NULL OR jsonb_typeof(seq) <> 'object' OR jsonb_typeof(seq->'steps') <> 'array' OR jsonb_array_length(seq->'steps') = 0 THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_sequence_missing', 'error', jsonb_build_object('client_id', p_client, 'sequence', p_key, 'rule', p_rule));
    RETURN NULL;
  END IF;
  PERFORM alkhoyool_private.sales_sequence_cancel_all(p_client, 'replaced_by:' || p_key, NULL);
  owner := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id((SELECT data->'client_owner' FROM public.records WHERE id = p_client)));
  INSERT INTO public.alk_sales_sequence_runs(client_id, sequence_key, definition, started_at, anchor_at, owner_user_id, started_by_task_id, rule, events)
  VALUES (p_client, p_key, seq, p_now, p_now, owner, p_task, coalesce(p_rule, 'catalog'),
    jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'started', 'rule', p_rule, 'task', p_task)))
  RETURNING id INTO run;
  INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
  VALUES (p_now, p_client, p_task, 'sequence', coalesce(p_rule, 'catalog'), jsonb_build_object('event', 'started', 'run', run, 'sequence', p_key,
    'days', (SELECT jsonb_agg(s->'day') FROM jsonb_array_elements(seq->'steps') s)));
  PERFORM alkhoyool_private.sales_sequence_fire(run, p_now);
  RETURN run;
END $$;

-- The current step was resolved without a reply: the next step follows (or
-- the sequence ends after the last one).
CREATE FUNCTION alkhoyool_private.sales_sequence_advance(p_run uuid, p_now timestamptz, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r public.alk_sales_sequence_runs;
BEGIN
  SELECT * INTO r FROM public.alk_sales_sequence_runs WHERE id = p_run FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'active' THEN RETURN; END IF;
  UPDATE public.alk_sales_sequence_runs SET events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'step_resolved', 'step', r.step_index + 1, 'rule', p_reason)),
    current_task_id = NULL WHERE id = r.id;
  IF r.step_index + 1 >= jsonb_array_length(r.definition->'steps') THEN
    PERFORM alkhoyool_private.sales_sequence_end(r.id, p_now, 'sequence_completed');
  ELSE
    PERFORM alkhoyool_private.sales_sequence_fire(r.id, p_now);
  END IF;
END $$;

-- alk_ops_tick: a step nobody did by the next step's time is missed (its task
-- is cancelled and the next step fires); after the last step the sequence
-- ends end_after_days later. A step sent and waiting for a reply is left to
-- the WhatsApp sweep (its no-response continues the sequence).
CREATE FUNCTION alkhoyool_private.sales_sequence_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE r public.alk_sales_sequence_runs; t jsonb; fired int := 0; ended int := 0; waiting int := 0; failed int := 0;
BEGIN
  FOR r IN SELECT * FROM public.alk_sales_sequence_runs WHERE status = 'active' AND next_at <= p_now ORDER BY next_at LIMIT 200 LOOP
    BEGIN
      t := NULL;
      IF r.current_task_id IS NOT NULL THEN SELECT data INTO t FROM public.records WHERE id = r.current_task_id; END IF;
      IF t IS NOT NULL AND coalesce(t->>'followup_status','open') IN ('open','in_progress') AND t->>'whatsapp_state' = 'message_sent_waiting_response' THEN
        UPDATE public.alk_sales_sequence_runs SET next_at = greatest(next_at, nullif(t->>'scheduled_datetime','')::timestamptz) + interval '1 minute' WHERE id = r.id;
        waiting := waiting + 1;
        CONTINUE;
      END IF;
      IF t IS NOT NULL AND coalesce(t->>'followup_status','open') IN ('open','in_progress','scheduled') THEN
        UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', 'sequence_step_missed', 'cancelled_at', p_now)
         WHERE id = r.current_task_id;
        UPDATE public.alk_sales_sequence_runs SET events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'step_missed', 'step', r.step_index + 1, 'task', r.current_task_id)),
          current_task_id = NULL WHERE id = r.id;
      END IF;
      IF r.step_index + 1 >= jsonb_array_length(r.definition->'steps') THEN
        PERFORM alkhoyool_private.sales_sequence_end(r.id, p_now, 'sequence_completed');
        ended := ended + 1;
      ELSE
        PERFORM alkhoyool_private.sales_sequence_fire(r.id, p_now);
        fired := fired + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      failed := failed + 1;
      PERFORM alkhoyool_private.lz_alert('level_zero_sequence_failed', 'error', jsonb_build_object('run', r.id, 'client_id', r.client_id, 'error', SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('fired', fired, 'ended', ended, 'waiting_for_reply', waiting, 'failed', failed);
END $$;

-- A customer reply (WhatsApp, answered call): the running sequence ends
-- (catalog milestones.customer_reply.ends_sequences) and an Unresponsive
-- client returns to normal handling with the same owner.
CREATE FUNCTION alkhoyool_private.sales_reactivate(p_client uuid, p_at timestamptz, p_source text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE c jsonb; cat jsonb; back text;
BEGIN
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  SELECT data INTO c FROM public.records WHERE id = p_client;
  IF c IS NULL OR NOT alkhoyool_private.sales_dormant_status(cat, c->>'client_status') THEN RETURN false; END IF;
  back := coalesce(nullif(c->>'dormant_previous_status',''), nullif(c->>'client_stage',''), alkhoyool_private.sales_first_stage(cat));
  IF alkhoyool_private.sales_dormant_status(cat, back) THEN back := alkhoyool_private.sales_first_stage(cat); END IF;
  UPDATE public.records SET data = (data - 'dormant_since') || jsonb_build_object('client_status', back, 'reactivated_at', p_at, 'reactivation_source', p_source)
   WHERE id = p_client;
  INSERT INTO public.alk_next_action_events(at, client_id, kind, rule, detail)
  VALUES (p_at, p_client, 'reactivated', 'customer_reply', jsonb_build_object('from_status', c->>'client_status', 'to_status', back, 'source', p_source,
    'owner', c->'client_owner'));
  RETURN true;
END $$;

CREATE FUNCTION alkhoyool_private.sales_customer_replied(p_client uuid, p_at timestamptz, p_source text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  IF p_client IS NULL THEN RETURN; END IF;
  IF coalesce((SELECT (catalog->'milestones'->'customer_reply'->>'ends_sequences')::boolean FROM public.alk_sales_policy WHERE id), true) THEN
    PERFORM alkhoyool_private.sales_sequence_cancel_all(p_client, 'customer_reply', NULL);
  END IF;
  PERFORM alkhoyool_private.sales_reactivate(p_client, p_at, p_source);
END $$;

-- Every captured contact that is a customer reply or an answered call ends a
-- running sequence and reopens an Unresponsive client (phase 1/2 capture).
-- Never breaks the capture: failures become alerts.
CREATE FUNCTION alkhoyool_private.sales_contact_reply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  BEGIN
    PERFORM alkhoyool_private.sales_customer_replied(NEW.client_id, NEW.arrived_at, 'contact:' || NEW.channel || ':' || NEW.outcome);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_sequence_failed', 'error', jsonb_build_object('contact', NEW.id, 'client_id', NEW.client_id, 'error', SQLERRM));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_contact_reply AFTER INSERT ON public.alk_contacts FOR EACH ROW
  WHEN (NEW.client_id IS NOT NULL AND (NEW.outcome IN ('answered','outbound_answered') OR (NEW.outcome = 'message' AND NEW.direction = 'inbound')))
  EXECUTE FUNCTION alkhoyool_private.sales_contact_reply();

-- ---------------------------------------------------------------- appointments
-- Reminder tasks and held reminder messages of one appointment are removed
-- when it is moved, cancelled, missed or visited.
CREATE FUNCTION alkhoyool_private.sales_appointment_reminders_cancel(p_appt uuid, p_client uuid, p_reason text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ids uuid[]; held int;
BEGIN
  WITH done AS (
    UPDATE public.records SET data = (data - 'whatsapp_state') || jsonb_build_object('followup_status', 'cancelled', 'cancel_reason', p_reason, 'cancelled_at', now())
     WHERE model_id = (SELECT id FROM public.models WHERE name = 'followups') AND alkhoyool_private.sales_id(data->'appointment_id') = p_appt::text
       AND nullif(data->>'appointment_reminder_key','') IS NOT NULL AND coalesce(data->>'followup_status','open') IN ('open','in_progress','scheduled') RETURNING id)
  SELECT array_agg(id) INTO ids FROM done;
  held := alkhoyool_private.sales_outbox_cancel(p_client, p_appt::text, p_reason);
  IF ids IS NOT NULL OR held > 0 THEN
    INSERT INTO public.alk_next_action_events(client_id, kind, rule, detail)
    VALUES (p_client, 'reminder', p_reason, jsonb_build_object('event', 'cancelled', 'appointment', p_appt, 'tasks', to_jsonb(ids), 'held_messages', held));
  END IF;
  RETURN coalesce(cardinality(ids), 0) + held;
END $$;

-- Requested reservation from a follow-up: the reservation tool opened on the
-- task passes it as source_followup_id; the draft reservation completes it.
CREATE FUNCTION alkhoyool_private.sales_complete_from_reservation(p_task uuid, p_client uuid, p_reservation uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE t jsonb; cat jsonb;
BEGIN
  SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t IS NULL OR alkhoyool_private.sales_id(t->'client_id') IS DISTINCT FROM p_client::text OR coalesce(t->>'followup_status','open') NOT IN ('open','in_progress') THEN RETURN false; END IF;
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  IF alkhoyool_private.sales_outcome(cat, alkhoyool_private.sales_id(t->'followup_type'), 'reservation_requested', false) IS NULL THEN RETURN false; END IF;
  UPDATE public.records SET data = data || jsonb_build_object('call_result', 'reservation_requested', 'reservation_id', p_reservation, 'actual_datetime', now(),
    'followup_status', 'completed', 'whatsapp_state', NULL, 'completed_by_user', coalesce(alkhoyool_private.sales_actor()::text, t->>'completed_by_user'),
    'completed_by_reservation', true) WHERE id = p_task;
  RETURN true;
END $$;

-- ---------------------------------------------------------------- the next action
-- As in phase 3, plus: variants on the action that applies (also at the cap)
-- with conditions on the client and on who recorded the outcome; a variant
-- may record its own client status; delays from catalog settings
-- (delay_ref); and sequences (start_sequence, continue_sequence).
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_next_action(p_data jsonb, p_client uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cat jsonb; ws uuid := alkhoyool_private.workspace_of_kind('sales'); typ text := alkhoyool_private.sales_id(p_data->'followup_type');
  result text := p_data->>'call_result'; recipe jsonb; na jsonb; om jsonb := '{}'::jsonb; v jsonb; i int := 0; afield text; attempt int; maxa int;
  capped boolean := false; stage text; status text; next_type text; due timestamptz; explicit boolean := false; assignee text; who uuid; owner uuid;
  rule text; extra jsonb := '{}'::jsonb; f text; client jsonb; recorder uuid; kind text; seq jsonb; seqkey text; run public.alk_sales_sequence_runs;
  idx int; step jsonb; nsteps int; note_en text; note_ar text;
BEGIN
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  recipe := alkhoyool_private.sales_outcome(cat, typ, result, true);
  rule := 'catalog:' || coalesce(typ, '?') || '.' || coalesce(result, '?');
  IF recipe IS NULL THEN RETURN jsonb_build_object('kind', 'none', 'rule', rule || ':not_in_catalog', 'extra', '{}'::jsonb); END IF;
  stage := recipe->'client_update_preview'->>'stage';
  status := recipe->'client_update_preview'->>'status';
  na := coalesce(recipe->'next_action_preview', '{}'::jsonb);
  afield := coalesce(nullif(recipe->>'attempt_field',''), 'followup_number');
  attempt := coalesce(nullif(p_data->>afield,'')::int, 1);
  maxa := (recipe->>'max_attempts')::int;
  IF maxa IS NOT NULL AND attempt >= maxa THEN
    capped := true;
    om := CASE WHEN jsonb_typeof(recipe->'on_max_attempts') = 'object' THEN recipe->'on_max_attempts' ELSE '{}'::jsonb END;
    status := coalesce(om->>'status', status);
    na := CASE WHEN jsonb_typeof(om->'next_action') = 'object' THEN om->'next_action' WHEN om ? 'next_action' THEN '{"kind":"none"}'::jsonb ELSE na END;
    rule := rule || '.max_attempts';
  END IF;
  note_en := coalesce(CASE WHEN capped THEN om->>'note_en' END, na->>'note_en');
  note_ar := coalesce(CASE WHEN capped THEN om->>'note_ar' END, na->>'note_ar');
  SELECT r.data INTO client FROM public.records r WHERE r.id = p_client;
  owner := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(client->'client_owner'));
  recorder := coalesce(alkhoyool_private.lz_uuid(p_data->>'completed_by_user'), alkhoyool_private.sales_actor(),
    alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(p_data->'sales_rep')));
  FOR v IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(na->'variants') = 'array' THEN na->'variants' ELSE '[]'::jsonb END) LOOP
    i := i + 1;
    IF alkhoyool_private.sales_when_ctx(v->'when', p_data, client, recorder, owner) THEN
      na := (na - 'variants') || (v - 'when'); rule := rule || '.variant' || i;
      note_en := coalesce(v->>'note_en', note_en); note_ar := coalesce(v->>'note_ar', note_ar);
      EXIT;
    END IF;
  END LOOP;
  na := na - 'variants';
  IF nullif(na->>'client_status','') IS NOT NULL THEN status := na->>'client_status'; END IF;
  na := na - 'client_status';
  IF na ? 'delay_ref' THEN
    na := (na - 'delay_ref' - 'delay_days') || jsonb_build_object('delay', jsonb_build_object('value', alkhoyool_private.sales_delay_ref(cat, na->>'delay_ref', p_client, NULL), 'unit', 'days'));
  END IF;
  kind := coalesce(nullif(na->>'kind',''), 'create_followup');

  IF kind = 'start_sequence' THEN
    seqkey := na->>'sequence'; seq := cat->'sequences'->seqkey;
    IF seq IS NULL OR jsonb_typeof(seq) <> 'object' THEN
      RETURN jsonb_build_object('kind', 'none', 'rule', rule || ':unknown_sequence', 'stage', stage, 'status', status, 'extra', '{}'::jsonb);
    END IF;
    SELECT s.value INTO step FROM jsonb_array_elements(seq->'steps') WITH ORDINALITY s WHERE coalesce(s.value->>'mode','task') = 'task' ORDER BY s.ordinality LIMIT 1;
    RETURN jsonb_build_object('kind', 'sequence', 'sequence', seqkey, 'sequence_label_en', seq->>'label_en', 'sequence_label_ar', seq->>'label_ar',
      'step_days', (SELECT jsonb_agg((s->>'day')::int) FROM jsonb_array_elements(seq->'steps') s), 'end_status', seq->>'end_status',
      'type', CASE WHEN step IS NOT NULL THEN coalesce(nullif(seq->>'task_type',''), 'whatsapp_follow_up') END,
      'due_at', CASE WHEN step IS NOT NULL THEN alkhoyool_private.sales_sequence_step_due(ws, step, p_now, owner) END, 'explicit', false,
      'assignee', 'owner', 'assignee_user_id', owner, 'owner_user_id', owner, 'capped', capped, 'attempt', attempt, 'max_attempts', maxa,
      'stage', stage, 'status', status, 'terminal', false, 'waiting', NULL, 'extra', '{}'::jsonb, 'rule', rule || ':sequence:' || seqkey,
      'note_en', note_en, 'note_ar', note_ar);
  ELSIF kind = 'continue_sequence' THEN
    SELECT * INTO run FROM public.alk_sales_sequence_runs sr WHERE sr.id = alkhoyool_private.lz_uuid(p_data->>'sequence_run_id') AND sr.status = 'active';
    IF run.id IS NULL THEN
      RETURN jsonb_build_object('kind', 'none', 'waiting', 'existing_work', 'rule', rule || ':sequence_not_running', 'stage', stage, 'status', status,
        'terminal', false, 'extra', '{}'::jsonb, 'assignee', 'owner', 'owner_user_id', owner);
    END IF;
    nsteps := jsonb_array_length(run.definition->'steps');
    idx := run.step_index + 1;
    WHILE idx < nsteps AND coalesce(run.definition->'steps'->idx->>'mode','task') <> 'task' LOOP idx := idx + 1; END LOOP;
    IF idx >= nsteps THEN
      RETURN jsonb_build_object('kind', 'sequence_end', 'sequence', run.sequence_key, 'sequence_label_en', run.definition->>'label_en',
        'sequence_label_ar', run.definition->>'label_ar', 'end_status', run.definition->>'end_status', 'type', NULL, 'due_at', NULL, 'explicit', false,
        'assignee', 'owner', 'assignee_user_id', owner, 'owner_user_id', owner, 'capped', capped, 'attempt', attempt, 'max_attempts', maxa,
        'stage', stage, 'status', status, 'terminal', false, 'waiting', NULL, 'extra', '{}'::jsonb, 'rule', rule || ':sequence_end', 'note_en', note_en, 'note_ar', note_ar);
    END IF;
    step := run.definition->'steps'->idx;
    RETURN jsonb_build_object('kind', 'sequence_step', 'sequence', run.sequence_key, 'sequence_label_en', run.definition->>'label_en',
      'sequence_label_ar', run.definition->>'label_ar', 'step', idx + 1, 'steps', nsteps, 'end_status', run.definition->>'end_status',
      'type', coalesce(nullif(run.definition->>'task_type',''), 'whatsapp_follow_up'),
      'due_at', alkhoyool_private.sales_sequence_step_due(ws, step, run.anchor_at, coalesce(owner, run.owner_user_id)), 'explicit', false,
      'assignee', 'owner', 'assignee_user_id', coalesce(owner, run.owner_user_id), 'owner_user_id', owner, 'capped', capped, 'attempt', attempt, 'max_attempts', maxa,
      'stage', stage, 'status', status, 'terminal', false, 'waiting', NULL, 'extra', '{}'::jsonb, 'rule', rule || ':sequence_step', 'note_en', note_en, 'note_ar', note_ar);
  END IF;

  next_type := CASE WHEN kind = 'none' OR kind = 'book_appointment' THEN NULL ELSE nullif(na->>'create_followup_type', '') END;
  assignee := coalesce(nullif(na->>'assignee', ''), 'owner');
  who := CASE WHEN assignee = 'owner' THEN owner
              WHEN assignee = 'responder' THEN coalesce(alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(p_data->'sales_rep')),
                alkhoyool_private.lz_uuid(p_data->>'completed_by_user'), alkhoyool_private.sales_actor())
              WHEN assignee LIKE 'role:%' THEN alkhoyool_private.sales_role_pick(ws, substr(assignee, 6), p_now) END;
  IF next_type IS NOT NULL THEN
    IF nullif(na->>'use_field', '') IS NOT NULL AND nullif(p_data->>(na->>'use_field'), '') IS NOT NULL THEN
      due := (p_data->>(na->>'use_field'))::timestamptz; explicit := true;
    ELSE
      due := alkhoyool_private.sales_due(ws, na, p_now, who);
    END IF;
    extra := jsonb_build_object('followup_number', 1) || CASE WHEN jsonb_typeof(na->'set') = 'object' THEN na->'set' ELSE '{}'::jsonb END;
    FOR f IN SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(na->'carry') = 'array' THEN na->'carry' ELSE '[]'::jsonb END) LOOP
      extra := extra || jsonb_build_object(f, p_data->f);
    END LOOP;
    IF next_type = typ THEN
      extra := extra || jsonb_build_object(afield, CASE WHEN NOT capped AND (maxa IS NOT NULL OR result = 'no_answer') THEN attempt + 1 ELSE 1 END);
    END IF;
    IF nullif(na->>'priority', '') IS NOT NULL THEN extra := extra || jsonb_build_object('priority', na->>'priority'); END IF;
  END IF;
  RETURN jsonb_build_object('kind', CASE WHEN next_type IS NULL THEN 'none' ELSE 'followup' END, 'type', next_type, 'due_at', due, 'explicit', explicit,
    'assignee', assignee, 'assignee_user_id', who, 'owner_user_id', owner, 'capped', capped, 'attempt', attempt, 'max_attempts', maxa,
    'stage', stage, 'status', status, 'terminal', coalesce((recipe->>'is_terminal')::boolean, false), 'waiting', recipe->>'waiting',
    'extra', extra, 'rule', rule, 'note_en', note_en, 'note_ar', note_ar);
END $$;

-- ---------------------------------------------------------------- guard
-- As in phase 3, plus: the completing person is stamped (variants read it);
-- an outcome's choice is required/validated; a linked reservation must be the
-- client's; a same-day second visit to the same project is refused.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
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
 IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM records r JOIN models m ON m.id=r.model_id WHERE r.id=cid AND m.name='clients') THEN RAISE EXCEPTION 'A sales task requires a linked client'; END IF;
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

-- ---------------------------------------------------------------- effects
-- Rewritten from the phase 3 body (20261010014300). Additions:
-- * follow-up completion: sequences (start, continue, end) and their
--   cancellation when a step gets any other outcome; a closing outcome also
--   ends sequences and held messages; a changed next action whose type already
--   has an open task moves that task to the chosen time (phase 3 gap);
-- * appointments: reminders from catalog appointment.reminders (task or held
--   message), removed when the appointment moves, is cancelled, missed or visited;
-- * reservations: requested (completes the follow-up it came from), sent,
--   signed form and payment evidence statuses, confirmed (catalog
--   milestone reservation_confirmed: cash skips financing);
-- * financing: client status per status from catalog financing.statuses and a
--   checkpoint after every status;
-- * milestone creates: `when` on the event record and delay_ref; milestones
--   with ends_sequences end the running sequence.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_effects() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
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
 IF TG_OP='INSERT' OR (NEW.data->>'appointment_date') IS DISTINCT FROM (OLD.data->>'appointment_date') THEN
 stage:='موعد زيارة'; status:=CASE WHEN NEW.data->>'appointment_status'='rescheduled' THEN 'تمت إعادة الجدولة' ELSE 'تم حجز موعد' END;
 milestone:='appointment_booked'; anchor:=(NEW.data->>'appointment_date')::timestamptz;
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
 WHEN NEW.data->>'reservation_status'='cancelled' THEN 'تم إلغاء الحجز' ELSE 'انتهت مدة الحجز' END;
 IF status IN ('تم إلغاء الحجز','انتهت مدة الحجز') THEN milestone:='reservation_closed'; END IF;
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
 AND coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled') AND abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz,now()))))<259200
 ORDER BY (nullif(alkhoyool_private.sales_id(NEW.data->'project_id'),'') IS NOT NULL AND alkhoyool_private.sales_id(a.data->'project_id')=alkhoyool_private.sales_id(NEW.data->'project_id')) DESC,
   abs(extract(epoch FROM ((a.data->>'appointment_date')::timestamptz-now()))) LIMIT 1));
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
END $$;

-- ---------------------------------------------------------------- intake
-- As in phase 3, plus: a WhatsApp message or an answered call from a known
-- client ends the running sequence and reopens an Unresponsive client
-- (sales_customer_replied), before the reply task is found or created.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_intake(p_event text,p_source text,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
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
 IF existing IS NULL THEN task:=alkhoyool_private.sales_task(cid,'whatsapp_follow_up',stamp,p_event,'{"whatsapp_state":"replied"}'); ELSE task:=existing; END IF;
 UPDATE records SET data=data||jsonb_build_object('whatsapp_state','replied','followup_status','open','client_messaged_at',stamp,'scheduled_datetime',stamp,'fired_at',NULL) WHERE id=task;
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
END $$;

-- ---------------------------------------------------------------- sweep
-- As before (WhatsApp waits, appointment no-shows), with the no-show grace
-- from config.no_show_grace_minutes.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_sweep(p_now timestamptz DEFAULT now()) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$ DECLARE r record; total int:=0; grace int; BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 PERFORM set_config('alk.sales_sweeping','true',true);
 grace:=(alkhoyool_private.sales_config()->>'no_show_grace_minutes')::int;
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='followups' AND t.data->>'whatsapp_state'='message_sent_waiting_response'
 AND t.data->>'followup_status'='in_progress' AND (t.data->>'scheduled_datetime')::timestamptz<=p_now FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('call_result','no_response','sales_system_outcome',true,'followup_status','completed','actual_datetime',p_now) WHERE id=r.id; total:=total+1;
 END LOOP;
 FOR r IN SELECT t.id FROM records t JOIN models m ON m.id=t.model_id WHERE m.name='appointments' AND coalesce(t.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled')
 AND (t.data->>'appointment_date')::timestamptz+make_interval(mins=>grace)<=p_now FOR UPDATE OF t LOOP
 UPDATE records SET data=data||jsonb_build_object('appointment_status','no_show','no_show_rule','config.no_show_grace_minutes') WHERE id=r.id; total:=total+1;
 END LOOP;
 PERFORM set_config('alk.sales_sweeping','false',true);
 RETURN total;
END $$;

-- ---------------------------------------------------------------- invariant backstop
-- As in phase 3, plus: a running sequence is a dated waiting checkpoint, a
-- client in a sequence's end status (Unresponsive) is not chased, and the
-- appointment grace is config.no_show_grace_minutes.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_stranded(p_now timestamptz, p_grace interval)
RETURNS TABLE (client_id uuid, owner_id uuid, quiet_since timestamptz, last_appointment_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  WITH pol AS (SELECT p.catalog AS cat, alkhoyool_private.sales_config() AS cfg FROM public.alk_sales_policy p WHERE p.id),
  active_stages AS (
    SELECT s->>'value' AS v FROM pol, jsonb_array_elements(pol.cat->'stages') s
     WHERE jsonb_array_length(coalesce(s->'followup_types','[]'::jsonb)) > 0 AND NOT coalesce((s->>'is_suspended')::boolean, false)),
  dormant AS (
    SELECT DISTINCT q.value->>'end_status' AS v FROM pol, jsonb_each(CASE WHEN jsonb_typeof(pol.cat->'sequences') = 'object' THEN pol.cat->'sequences' ELSE '{}'::jsonb END) q
     WHERE nullif(q.value->>'end_status','') IS NOT NULL),
  tasks AS (
    SELECT alkhoyool_private.sales_id(t.data->'client_id') AS cid,
      bool_or(coalesce(t.data->>'followup_status','open') IN ('open','in_progress','scheduled')) AS has_open,
      max(greatest(t.updated_at, t.created_at)) AS last_at
    FROM public.records t WHERE t.model_id = (SELECT id FROM public.models WHERE name = 'followups') GROUP BY 1),
  appts AS (
    SELECT alkhoyool_private.sales_id(a.data->'client_id') AS cid,
      bool_or(coalesce(a.data->>'appointment_status','scheduled') IN ('scheduled','confirmed','rescheduled')
        AND (a.data->>'appointment_date')::timestamptz + make_interval(mins => (SELECT (pol.cfg->>'no_show_grace_minutes')::int FROM pol)) > p_now) AS upcoming,
      (array_agg(a.data->>'appointment_status' ORDER BY (a.data->>'appointment_date')::timestamptz DESC))[1] AS last_status
    FROM public.records a WHERE a.model_id = (SELECT id FROM public.models WHERE name = 'appointments') AND nullif(a.data->>'appointment_date','') IS NOT NULL GROUP BY 1)
  SELECT c.id, alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c.data->'client_owner')), greatest(c.created_at, tk.last_at), ap.last_status
  FROM public.records c
  LEFT JOIN tasks tk ON tk.cid = c.id::text
  LEFT JOIN appts ap ON ap.cid = c.id::text
  WHERE c.model_id = (SELECT id FROM public.models WHERE name = 'clients')
    AND coalesce(c.data->>'is_retired','false') <> 'true'
    AND coalesce(nullif(c.data->>'client_stage',''), (SELECT alkhoyool_private.sales_first_stage(pol.cat) FROM pol)) IN (SELECT v FROM active_stages)
    AND coalesce(c.data->>'client_status','') NOT IN (SELECT v FROM dormant)
    AND NOT EXISTS (SELECT 1 FROM public.alk_sales_sequence_runs sr WHERE sr.client_id = c.id AND sr.status = 'active')
    AND NOT coalesce(tk.has_open, false) AND NOT coalesce(ap.upcoming, false)
    AND greatest(c.created_at, tk.last_at) <= p_now - p_grace
$$;

-- ---------------------------------------------------------------- people's saves
-- As before (20261007101311), plus: an appointment needs a client, a project,
-- a time and a salesperson (default: the client's owner, else the person
-- saving it).
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid,p_expected_version integer) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,alkhoyool_private,pg_temp AS $$
DECLARE previous public.records%ROWTYPE; n text; actor uuid; appt_client uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-transaction',0));
 actor:=alkhoyool_private.sales_actor();
 IF actor IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE='42501'; END IF;
 SELECT name INTO n FROM models WHERE id=p_model_id;
 IF n NOT IN ('clients','followups','appointments','visits','offer_prices','reservations','financing','ownership_transfer','phone_calls','chats') THEN RAISE EXCEPTION 'Unsupported sales model'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alk-sales-save:'||p_id::text,0));
 IF n='appointments' THEN
 appt_client:=nullif(alkhoyool_private.sales_id(p_data->'client_id'),'')::uuid;
 IF appt_client IS NULL THEN RAISE EXCEPTION 'Choose the appointment client'; END IF;
 IF nullif(p_data->>'appointment_date','') IS NULL THEN RAISE EXCEPTION 'Choose the appointment date and time'; END IF;
 IF nullif(alkhoyool_private.sales_id(p_data->'project_id'),'') IS NULL THEN RAISE EXCEPTION 'Choose the appointment project'; END IF;
 IF nullif(alkhoyool_private.sales_id(p_data->'sales_rep'),'') IS NULL THEN
   p_data:=p_data||jsonb_build_object('sales_rep',coalesce(nullif(alkhoyool_private.sales_id((SELECT data->'client_owner' FROM records WHERE id=appt_client)),''),actor::text));
 END IF;
 END IF;
 SELECT * INTO previous FROM records WHERE id=p_id FOR UPDATE;
 IF FOUND THEN
 IF n='chats' AND NOT alkhoyool_private.sales_manager() AND (p_data->'wid' IS DISTINCT FROM previous.data->'wid' OR p_data->'phone' IS DISTINCT FROM previous.data->'phone' OR p_data->'client_link' IS DISTINCT FROM previous.data->'client_link') THEN RAISE EXCEPTION 'Conversation identity is server-owned'; END IF;
 IF previous.model_id<>p_model_id OR NOT alkhoyool_private.sales_record_access(previous.model_id,previous.id,previous.data) THEN RAISE EXCEPTION 'Sales record access denied' USING ERRCODE='42501'; END IF;
 IF n='clients' AND (p_data->'routing_project_changed' IS DISTINCT FROM previous.data->'routing_project_changed' OR p_data->'last_routed_project_id' IS DISTINCT FROM previous.data->'last_routed_project_id') THEN RAISE EXCEPTION 'Routing snapshots are server-owned'; END IF;
 IF n='clients' AND (p_data->'original_campaign_id' IS DISTINCT FROM previous.data->'original_campaign_id' OR p_data->'original_ad_id' IS DISTINCT FROM previous.data->'original_ad_id' OR p_data->'original_form_id' IS DISTINCT FROM previous.data->'original_form_id') THEN RAISE EXCEPTION 'Original acquisition attribution is immutable'; END IF;
 IF n='followups' AND p_data->'whatsapp_state' IS DISTINCT FROM previous.data->'whatsapp_state' AND NOT (p_data->>'followup_status'='completed' AND coalesce(p_data->'whatsapp_state','null'::jsonb)='null'::jsonb) THEN RAISE EXCEPTION 'Conversation state uses checked engine actions'; END IF;
 IF n='followups' AND EXISTS(SELECT 1 FROM unnest(ARRAY['client_id','sales_rep','followup_type','allocation_day','routing_reason','coverage','sales_event_key','initial_contact_satisfied','handled_by','sent_at','first_whatsapp_sent_at','whatsapp_attempt_number','sequence_run_id','appointment_reminder_key']) f WHERE p_data->f IS DISTINCT FROM previous.data->f) THEN RAISE EXCEPTION 'Routing and conversation state use checked engine actions'; END IF;
 IF p_expected_version IS NULL OR previous.version<>p_expected_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE='WS409'; END IF;
 IF n='clients' AND (previous.data->'client_stage' IS DISTINCT FROM p_data->'client_stage' OR previous.data->'client_status' IS DISTINCT FROM p_data->'client_status') THEN RAISE EXCEPTION 'Sales stage/status advance through recorded outcomes'; END IF;
 IF n='clients' AND EXISTS(SELECT 1 FROM unnest(ARRAY['sales_milestones','sales_stage_before_v2','dormant_previous_status','dormant_since','dormant_sequence']) f WHERE p_data->f IS DISTINCT FROM previous.data->f) THEN RAISE EXCEPTION 'Sales milestone history is server-owned'; END IF;
 UPDATE records SET data=p_data,updated_at=now() WHERE id=p_id;
 ELSE
 IF n='chats' AND NOT alkhoyool_private.sales_manager() AND NOT EXISTS(SELECT 1 FROM records c JOIN models m ON m.id=c.model_id WHERE m.name='clients' AND c.id=nullif(alkhoyool_private.sales_id(p_data->'client_link'),'')::uuid AND public.ksa_phone_canon(c.data->>'phone_number')=public.ksa_phone_canon(p_data->>'phone') AND public.ksa_phone_canon(c.data->>'phone_number')||'@c.us'=p_data->>'wid') THEN RAISE EXCEPTION 'Conversation phone must match the accessible client'; END IF;
 IF n='phone_calls' AND NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Provider records require manager or reviewed integration'; END IF;
 IF n='clients' THEN
 p_data:=p_data-'sales_milestones'-'sales_stage_before_v2'-'client_stage'-'client_status'-'dormant_previous_status'-'dormant_since'-'dormant_sequence';
 IF length(coalesce(public.ksa_phone_canon(p_data->>'phone_number'),''))<8 THEN RAISE EXCEPTION 'A valid client phone is required'; END IF;
 IF EXISTS(SELECT 1 FROM records r WHERE r.model_id=p_model_id AND public.ksa_phone_canon(r.data->>'phone_number')=public.ksa_phone_canon(p_data->>'phone_number')) THEN RAISE EXCEPTION 'This phone already belongs to a client; open the existing record'; END IF;
 IF coalesce(p_data->>'initial_action','') NOT IN ('call','whatsapp','scheduled_call','none') THEN RAISE EXCEPTION 'Choose the manual client initial action'; END IF;
 IF p_data->>'initial_action'='scheduled_call' AND nullif(p_data->>'initial_action_at','') IS NULL THEN RAISE EXCEPTION 'Choose the scheduled contact time'; END IF;
 IF nullif(alkhoyool_private.sales_id(p_data->'client_owner'),'') IS NOT NULL AND NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Permanent ownership is assigned automatically'; END IF;
 ELSE
 IF n='followups' AND NOT alkhoyool_private.sales_client_access(nullif(alkhoyool_private.sales_id(p_data->'client_id'),'')::uuid) THEN RAISE EXCEPTION 'Client access denied' USING ERRCODE='42501'; END IF;
 IF NOT alkhoyool_private.sales_record_access(p_model_id,p_id,p_data) THEN RAISE EXCEPTION 'Client access denied' USING ERRCODE='42501'; END IF;
 END IF;
 IF n='clients' AND p_data->>'initial_action'='none' AND NOT alkhoyool_private.sales_manager() THEN p_data:=p_data||jsonb_build_object('client_owner',actor,'ownership_project_id',alkhoyool_private.sales_resolve_project(p_data)->>'main_project_id'); END IF;
 INSERT INTO records(id,model_id,data,created_by_user_id) VALUES(p_id,p_model_id,p_data,actor);
 END IF;
 RETURN p_id;
END $$;

-- ---------------------------------------------------------------- reservations (inventory actions)
-- The latest body (20261007111625, entry check widened by 20261008150000),
-- plus the Level Zero reservation journey:
-- * draft_reservation stores payment_method (cash | financing) and the
--   follow-up it was requested from; a price below the unit list price needs
--   reservations.confirm (or a system owner);
-- * mark_reservation_sent, attach_reservation_file (signed_document |
--   payment_evidence), set_payment_method;
-- * confirm_reservation needs: sent, the signed form, the payment evidence and
--   reservations.confirm (system owners pass). Sending or paying alone
--   confirms nothing;
-- * request_refund (only with recorded payment evidence, on a cancelled or
--   expired reservation), approve_refund and mark_refund_paid (both need
--   reservations.confirm).
CREATE OR REPLACE FUNCTION alkhoyool_private.inventory_action(p_action text,p_unit uuid DEFAULT NULL,p_transaction uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,alkhoyool_private AS $f$
<<inventory_operation>>
DECLARE u public.records%ROWTYPE; tx public.records%ROWTYPE; r record; actor uuid;
  um uuid; pm uuid; om uuid; rm uuid; cm uuid; fm uuid; project uuid; client uuid;
  new_tx_id uuid; mid uuid; status text; before_status text; d jsonb; price numeric; lim numeric; discount numeric;
  snapshot jsonb; template jsonb; template_model uuid; deadline timestamptz; kind text;
  can_confirm boolean; file uuid; fkind text; amount numeric; cap numeric; missing text[];
BEGIN
 IF NOT (alkhoyool_private.is_foundation_administrator() OR (p_action='settings' AND alkhoyool_private.has('inventory','prices.edit')) OR (p_action IN ('block','unblock') AND alkhoyool_private.has('inventory','projects.edit')) OR (p_action NOT IN ('settings','block','unblock') AND (alkhoyool_private.has('sales','reservations.manage') OR alkhoyool_private.has('inventory','projects.edit')))) THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 SELECT id INTO actor FROM public.users WHERE auth_uid=auth.uid() AND is_active;
 can_confirm:=alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.confirm');
 SELECT id INTO um FROM public.models WHERE name='units';
 SELECT id INTO pm FROM public.models WHERE name='all_projects';
 SELECT id INTO om FROM public.models WHERE name='offer_prices';
 SELECT id INTO rm FROM public.models WHERE name='reservations';
 SELECT id INTO cm FROM public.models WHERE name='clients';
 SELECT id INTO fm FROM public.models WHERE name='followups';
 PERFORM set_config('alkhoyool.inventory_action','on',true);
 IF p_action='settings' THEN
   UPDATE public.alkhoyool_inventory_settings SET discount_limit=(p_payload->>'discount_limit')::numeric WHERE id;
   PERFORM set_config('alkhoyool.inventory_action','off',true);
   RETURN jsonb_build_object('discount_limit',(SELECT discount_limit FROM public.alkhoyool_inventory_settings WHERE id));
 END IF;
 IF p_action='refresh' THEN
   -- Stable lock order. Expiry needs no worker/cron and is also enforced before every write.
   PERFORM id FROM public.records WHERE model_id=um ORDER BY id FOR UPDATE;
   FOR r IN SELECT id FROM public.records WHERE model_id=um ORDER BY id LOOP
     PERFORM alkhoyool_private.inventory_action('expire',r.id);
   END LOOP;
   PERFORM set_config('alkhoyool.inventory_action','off',true);
   RETURN '{}'::jsonb;
 END IF;
 SELECT * INTO STRICT u FROM public.records WHERE id=p_unit AND model_id=um FOR UPDATE;
 before_status:=u.data->>'unit_status';
 project:=alkhoyool_private.inventory_id(u.data->'project_id');
 IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=project AND model_id=pm) THEN RAISE EXCEPTION 'Unit must link to a project master'; END IF;
 FOR r IN SELECT * FROM public.records WHERE model_id IN (om,rm) AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit
   AND ((model_id=om AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz<=now())
     OR (model_id=rm AND data->>'reservation_status' IN ('draft','confirmed') AND (data->>'expires_at')::timestamptz<=now())) ORDER BY id FOR UPDATE
 LOOP
   UPDATE public.records SET data=data||jsonb_build_object(CASE WHEN r.model_id=om THEN 'offer_status' ELSE 'reservation_status' END,'expired'),updated_at=now(),version=version+1 WHERE records.id=r.id;
   INSERT INTO public.alkhoyool_inventory_events(unit_id,transaction_id,action,actor_id,before_status,after_status) VALUES(p_unit,r.id,'expired',actor,before_status,alkhoyool_private.inventory_reconcile(p_unit));
 END LOOP;
 status:=alkhoyool_private.inventory_reconcile(p_unit);
 SELECT * INTO u FROM public.records WHERE id=p_unit;
 IF p_action='expire' THEN PERFORM set_config('alkhoyool.inventory_action','off',true); RETURN jsonb_build_object('unit',to_jsonb(u)); END IF;
 IF p_transaction IS NOT NULL THEN
   SELECT * INTO STRICT tx FROM public.records WHERE records.id=p_transaction AND model_id IN (om,rm) FOR UPDATE;
   IF alkhoyool_private.inventory_id(tx.data->'unit_id') IS DISTINCT FROM p_unit THEN RAISE EXCEPTION 'Transaction belongs to another unit'; END IF;
 END IF;
 IF p_action IN ('draft_offer','draft_reservation') THEN
   IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
   mid:=CASE WHEN p_action='draft_offer' THEN om ELSE rm END;
   IF p_transaction IS NOT NULL AND (tx.model_id<>mid OR COALESCE(tx.data->>'offer_status',tx.data->>'reservation_status')<>'draft') THEN RAISE EXCEPTION 'Only drafts can be edited'; END IF;
   IF p_transaction IS NOT NULL AND (p_payload->>'expected_version')::integer IS DISTINCT FROM tx.version THEN RAISE EXCEPTION 'Draft changed; refresh and reopen it before editing' USING ERRCODE='40001'; END IF;
   IF p_transaction IS NOT NULL AND EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=p_transaction) THEN RAISE EXCEPTION 'Generated reservation is immutable; cancel it and create a new reservation'; END IF;
   client:=alkhoyool_private.inventory_id(p_payload->'client_id');
   IF NOT EXISTS(SELECT 1 FROM public.records WHERE records.id=client AND model_id=cm) THEN RAISE EXCEPTION 'Choose an existing client'; END IF;
   price:=(p_payload->>CASE WHEN mid=om THEN 'offer_amount' ELSE 'agreed_price' END)::numeric;
   IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'A positive agreed/offered price is required'; END IF;
   deadline:=(p_payload->>CASE WHEN mid=om THEN 'valid_until' ELSE 'expires_at' END)::timestamptz;
   IF deadline IS NULL OR deadline<=now() THEN RAISE EXCEPTION 'Expiry must be in the future'; END IF;
   IF NULLIF(p_payload->>'sales_rep','') IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=(p_payload->>'sales_rep')::uuid AND is_active) THEN RAISE EXCEPTION 'Choose an active sales representative'; END IF;
   d:=jsonb_build_object('unit_id',p_unit,'client_id',client,'project_master_id',project,'project_id',project,'sales_rep',p_payload->>'sales_rep','notes',COALESCE(p_payload->>'notes',''),'terms',COALESCE(p_payload->>'terms',''),'document_template_id',NULLIF(p_payload->>'template_id',''));
   IF mid=om THEN
     d:=d||jsonb_build_object('offer_status','draft','offer_amount',price,'offer_date',COALESCE(p_payload->>'offer_date',now()::text),'valid_until',deadline);
   ELSE
     IF COALESCE((p_payload->>'reservation_amount')::numeric,-1)<0 OR (p_payload->>'reservation_amount')::numeric>price THEN RAISE EXCEPTION 'Invalid reservation amount'; END IF;
     IF COALESCE(p_payload->>'payment_status','pending') NOT IN ('pending','paid','cheque_received') THEN RAISE EXCEPTION 'Invalid payment status'; END IF;
     -- Discount control: below the unit list price needs reservations.confirm.
     IF nullif(u.data->>'total_price','') IS NOT NULL AND price<(u.data->>'total_price')::numeric AND NOT can_confirm THEN
       RAISE EXCEPTION 'A price below the list price needs approval by someone who can confirm reservations' USING ERRCODE='42501';
     END IF;
     IF nullif(p_payload->>'payment_method','') IS NOT NULL AND p_payload->>'payment_method' NOT IN ('cash','financing') THEN RAISE EXCEPTION 'Payment method must be cash or financing'; END IF;
     d:=d||jsonb_build_object('reservation_status','draft','agreed_price',price,'reservation_amount',(p_payload->>'reservation_amount')::numeric,'payment_status',COALESCE(p_payload->>'payment_status','pending'),'reservation_date',COALESCE(p_payload->>'reservation_date',now()::text),'expires_at',deadline);
     IF nullif(p_payload->>'payment_method','') IS NOT NULL THEN d:=d||jsonb_build_object('payment_method',p_payload->>'payment_method'); END IF;
     IF nullif(u.data->>'total_price','') IS NOT NULL AND price<(u.data->>'total_price')::numeric THEN
       d:=d||jsonb_build_object('list_price_at_request',(u.data->>'total_price')::numeric,'discount_approved_by',actor);
     END IF;
     -- The follow-up the request came from (completed by the engine).
     IF nullif(p_payload->>'source_followup_id','') IS NOT NULL THEN
       IF NOT EXISTS(SELECT 1 FROM public.records f WHERE f.id=alkhoyool_private.inventory_id(p_payload->'source_followup_id') AND f.model_id=fm
           AND alkhoyool_private.inventory_id(f.data->'client_id')=client) THEN RAISE EXCEPTION 'The follow-up belongs to another client'; END IF;
       d:=d||jsonb_build_object('source_followup_id',p_payload->>'source_followup_id');
     END IF;
     IF NULLIF(p_payload->>'offer_id','') IS NOT NULL THEN
       IF NOT EXISTS(SELECT 1 FROM public.records WHERE records.id=(p_payload->>'offer_id')::uuid AND model_id=om AND alkhoyool_private.inventory_id(data->'unit_id')=p_unit AND alkhoyool_private.inventory_id(data->'client_id')=client AND data->>'offer_status' IN ('sent','accepted','signed') AND (data->>'valid_until')::timestamptz>now()) THEN RAISE EXCEPTION 'Linked offer must be active for this client and unit'; END IF;
       d:=d||jsonb_build_object('offer_id',p_payload->>'offer_id');
     END IF;
   END IF;
   new_tx_id:=COALESCE(p_transaction,gen_random_uuid());
   PERFORM alkhoyool_private.record_save(mid,new_tx_id,d,actor,CASE WHEN p_transaction IS NOT NULL THEN tx.version ELSE NULL END);
   IF NOT EXISTS(SELECT 1 FROM public.records WHERE id=new_tx_id AND model_id=mid AND data @> d) THEN RAISE EXCEPTION 'Record save was blocked; refresh before retrying'; END IF;
 ELSIF p_action IN ('issue_offer','approve_offer','accept_offer','reject_offer') THEN
   IF tx.id IS NULL OR tx.model_id<>om THEN RAISE EXCEPTION 'Choose a price offer'; END IF;
   IF p_action IN ('issue_offer','approve_offer') THEN
     IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'valid_until')::timestamptz<=now() THEN RAISE EXCEPTION 'Offer has expired'; END IF;
     IF tx.data->>'offer_status' NOT IN ('draft','pending_approval') THEN RAISE EXCEPTION 'Offer is already issued or closed'; END IF;
     IF p_action='approve_offer' AND tx.data->>'offer_status'<>'pending_approval' THEN RAISE EXCEPTION 'Offer is not awaiting approval'; END IF;
     price:=(u.data->>'total_price')::numeric;
     IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'Set a positive unit list price before issuing'; END IF;
     discount:=greatest(0,(price-(tx.data->>'offer_amount')::numeric)/price*100);
     SELECT discount_limit INTO lim FROM public.alkhoyool_inventory_settings WHERE id;
     d:=tx.data||jsonb_build_object('list_price_at_issue',price,'discount_percent',discount);
     IF discount>lim AND p_action<>'approve_offer' THEN d:=d||'{"offer_status":"pending_approval"}';
     ELSE d:=d||jsonb_build_object('offer_status','sent','issued_at',now(),'approved_by',CASE WHEN p_action='approve_offer' THEN actor ELSE NULL END); kind:='offer'; END IF;
   ELSE
     IF tx.data->>'offer_status' NOT IN ('sent','accepted','signed','pending_approval','draft') THEN RAISE EXCEPTION 'Offer is closed'; END IF;
     IF p_action='accept_offer' AND tx.data->>'offer_status' NOT IN ('sent','signed') THEN RAISE EXCEPTION 'Only an issued offer can be accepted'; END IF;
     d:=tx.data||jsonb_build_object('offer_status',CASE WHEN p_action='accept_offer' THEN 'accepted' ELSE 'rejected' END);
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action IN ('confirm_reservation','cancel_reservation') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF p_action='confirm_reservation' THEN
     IF tx.data->>'reservation_status'<>'draft' THEN RAISE EXCEPTION 'Only a draft can be confirmed'; END IF;
     IF status NOT IN ('available','under_offer','requested_reservation') THEN RAISE EXCEPTION 'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() THEN RAISE EXCEPTION 'Reservation has expired'; END IF;
     -- Level Zero gates: sending or paying alone confirms nothing.
     missing:=ARRAY[]::text[];
     IF nullif(tx.data->>'sent_at','') IS NULL THEN missing:=missing||'the reservation form was not marked as sent'::text; END IF;
     IF nullif(tx.data->>'signed_document_file_id','') IS NULL THEN missing:=missing||'the signed reservation form is not attached'::text; END IF;
     IF nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN missing:=missing||'the payment evidence is not attached'::text; END IF;
     IF cardinality(missing)>0 THEN RAISE EXCEPTION 'The reservation cannot be confirmed yet: %', array_to_string(missing,'; '); END IF;
     IF NOT can_confirm THEN RAISE EXCEPTION 'Confirming a reservation needs the reservations.confirm permission' USING ERRCODE='42501'; END IF;
     IF tx.data->>'offer_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.records offer WHERE offer.id=alkhoyool_private.inventory_id(tx.data->'offer_id') AND offer.model_id=om AND alkhoyool_private.inventory_id(offer.data->'unit_id')=p_unit AND alkhoyool_private.inventory_id(offer.data->'client_id')=alkhoyool_private.inventory_id(tx.data->'client_id') AND offer.data->>'offer_status' IN ('sent','accepted','signed') AND (offer.data->>'valid_until')::timestamptz>now()) THEN RAISE EXCEPTION 'Linked offer is no longer active'; END IF;
     price:=(u.data->>'total_price')::numeric;
     SELECT discount_limit INTO lim FROM public.alkhoyool_inventory_settings WHERE id;
     IF price IS NULL OR price<=0 THEN RAISE EXCEPTION 'Set a positive unit list price before confirming'; END IF;
     IF greatest(0,(price-(tx.data->>'agreed_price')::numeric)/price*100)>lim AND NOT EXISTS(SELECT 1 FROM public.records offer WHERE offer.id=alkhoyool_private.inventory_id(tx.data->'offer_id') AND offer.data->>'approved_by' IS NOT NULL AND (offer.data->>'offer_amount')::numeric=(tx.data->>'agreed_price')::numeric) THEN RAISE EXCEPTION 'Discounted reservation requires a matching approved price offer'; END IF;
     d:=tx.data||jsonb_build_object('reservation_status','confirmed','confirmed_at',now(),'confirmed_by',actor); kind:='reservation';
   ELSE
     IF tx.data->>'reservation_status' NOT IN ('draft','confirmed') THEN RAISE EXCEPTION 'Reservation is closed'; END IF;
     d:=tx.data||jsonb_build_object('reservation_status','cancelled','cancelled_at',now(),'cancelled_by',actor);
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action IN ('mark_reservation_sent','attach_reservation_file','set_payment_method') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF tx.data->>'reservation_status'<>'draft' THEN RAISE EXCEPTION 'Only a requested reservation can be changed'; END IF;
   IF (tx.data->>'expires_at')::timestamptz<=now() THEN RAISE EXCEPTION 'Reservation has expired'; END IF;
   IF p_action='mark_reservation_sent' THEN
     IF coalesce(p_payload->>'channel','whatsapp') NOT IN ('whatsapp','email','in_person','other') THEN RAISE EXCEPTION 'Choose how the form was sent'; END IF;
     d:=CASE WHEN nullif(tx.data->>'sent_at','') IS NOT NULL THEN tx.data
        ELSE tx.data||jsonb_build_object('sent_at',now(),'sent_by',actor,'sent_channel',coalesce(p_payload->>'channel','whatsapp')) END;
   ELSIF p_action='attach_reservation_file' THEN
     fkind:=p_payload->>'kind';
     IF fkind IS NULL OR fkind NOT IN ('signed_document','payment_evidence') THEN RAISE EXCEPTION 'Choose the signed form or the payment evidence'; END IF;
     BEGIN file:=(p_payload->>'file_id')::uuid; EXCEPTION WHEN OTHERS THEN file:=NULL; END;
     IF file IS NULL OR NOT EXISTS(SELECT 1 FROM public.files WHERE id=file) THEN RAISE EXCEPTION 'Upload the file to this reservation first'; END IF;
     d:=tx.data||jsonb_build_object(fkind||'_file_id',file,fkind||'_at',now(),fkind||'_by',actor);
   ELSE
     IF coalesce(p_payload->>'payment_method','') NOT IN ('cash','financing') THEN RAISE EXCEPTION 'Payment method must be cash or financing'; END IF;
     d:=tx.data||jsonb_build_object('payment_method',p_payload->>'payment_method');
   END IF;
   new_tx_id:=tx.id;
   IF d IS DISTINCT FROM tx.data THEN UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id; END IF;
 ELSIF p_action IN ('request_refund','approve_refund','mark_refund_paid') THEN
   IF tx.id IS NULL OR tx.model_id<>rm THEN RAISE EXCEPTION 'Choose a reservation'; END IF;
   IF tx.data->>'reservation_status' NOT IN ('cancelled','expired') THEN RAISE EXCEPTION 'Only a cancelled or expired reservation can be refunded'; END IF;
   IF nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'A refund needs recorded payment evidence'; END IF;
   IF p_action='request_refund' THEN
     IF nullif(tx.data->>'refund_status','') IS NOT NULL THEN RAISE EXCEPTION 'A refund is already %', tx.data->>'refund_status'; END IF;
     BEGIN amount:=(p_payload->>'refund_amount')::numeric; EXCEPTION WHEN OTHERS THEN amount:=NULL; END;
     cap:=CASE WHEN coalesce(nullif(tx.data->>'reservation_amount','')::numeric,0)>0 THEN (tx.data->>'reservation_amount')::numeric ELSE (tx.data->>'agreed_price')::numeric END;
     IF amount IS NULL OR amount<=0 OR amount>cap THEN RAISE EXCEPTION 'The refund amount must be more than 0 and at most %', cap; END IF;
     d:=tx.data||jsonb_build_object('refund_status','requested','refund_amount',amount,'refund_requested_at',now(),'refund_requested_by',actor,
       'refund_note',left(coalesce(p_payload->>'notes',''),500));
   ELSE
     IF NOT can_confirm THEN RAISE EXCEPTION 'Refunds are approved and paid by someone with the reservations.confirm permission' USING ERRCODE='42501'; END IF;
     IF p_action='approve_refund' AND tx.data->>'refund_status' IS DISTINCT FROM 'requested' THEN RAISE EXCEPTION 'No refund is awaiting approval'; END IF;
     IF p_action='mark_refund_paid' AND tx.data->>'refund_status' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Only an approved refund can be marked as paid'; END IF;
     d:=tx.data||CASE WHEN p_action='approve_refund' THEN jsonb_build_object('refund_status','approved','refund_approved_at',now(),'refund_approved_by',actor)
                      ELSE jsonb_build_object('refund_status','paid','refund_paid_at',now(),'refund_paid_by',actor) END;
   END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=d,updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
 ELSIF p_action='sell' THEN
   IF status<>'reserved' OR tx.id IS NULL OR tx.model_id<>rm OR tx.data->>'reservation_status'<>'confirmed' THEN RAISE EXCEPTION 'A confirmed reservation is required to record the sale'; END IF;
   new_tx_id:=tx.id; UPDATE public.records SET data=data||jsonb_build_object('reservation_status','sold','sold_at',now()),updated_at=now(),version=version+1 WHERE records.id=new_tx_id;
   UPDATE public.records SET data=data||'{"unit_status":"sold"}',updated_at=now(),version=version+1 WHERE records.id=p_unit;
 ELSIF p_action IN ('block','unblock') THEN
   IF (p_action='block' AND status NOT IN ('available','under_offer','requested_reservation')) OR (p_action='unblock' AND status<>'blocked') THEN RAISE EXCEPTION 'Invalid management hold transition'; END IF;
   IF NULLIF(btrim(p_payload->>'notes'),'') IS NULL THEN RAISE EXCEPTION 'A management reason is required'; END IF;
   UPDATE public.records SET data=data||jsonb_build_object('management_hold',p_action='block','unit_status','available'),updated_at=now(),version=version+1 WHERE records.id=p_unit;
 ELSE RAISE EXCEPTION 'Unknown inventory action';
 END IF;
 status:=alkhoyool_private.inventory_reconcile(p_unit);
 INSERT INTO public.alkhoyool_inventory_events(unit_id,transaction_id,action,before_status,after_status,actor_id,details)
 VALUES(p_unit,new_tx_id,p_action,before_status,status,actor,jsonb_strip_nulls(jsonb_build_object('notes',p_payload->>'notes','kind',p_payload->>'kind','file_id',p_payload->>'file_id',
   'payment_method',p_payload->>'payment_method','refund_amount',p_payload->>'refund_amount','channel',p_payload->>'channel')));
 IF kind IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.alkhoyool_inventory_documents WHERE transaction_id=new_tx_id AND alkhoyool_inventory_documents.kind=inventory_operation.kind) THEN
   SELECT data INTO d FROM public.records WHERE records.id=new_tx_id;
   snapshot:=d||jsonb_build_object('transaction_id',new_tx_id,'unit_number',u.data->>'unit_number','unit_type',u.data->>'unit_type','unit_area',u.data->'unit_area','total_price',u.data->'total_price','payment_plans',u.data->'payment_plans','project_name',(SELECT data->>'project_name' FROM public.records WHERE records.id=project),'client_name',(SELECT COALESCE(data->>'client_name',data->>'name',data->>'name_en') FROM public.records WHERE records.id=alkhoyool_private.inventory_id(d->'client_id')),'sales_rep',(SELECT COALESCE(name_ar,name_en) FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),'today',to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD'));
   snapshot:=snapshot||jsonb_build_object('client_phone',(SELECT COALESCE(data->>'client_phone',data->>'phone',data->>'mobile') FROM public.records WHERE records.id=alkhoyool_private.inventory_id(d->'client_id')),
     'sales_rep_ar',(SELECT name_ar FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),'sales_rep_en',(SELECT name_en FROM public.users WHERE users.id=alkhoyool_private.inventory_id(d->'sales_rep')),
     'unit_type_labels',(SELECT option FROM public.models model CROSS JOIN LATERAL jsonb_array_elements(model.schema->'sections') section CROSS JOIN LATERAL jsonb_array_elements(section->'fields') field CROSS JOIN LATERAL jsonb_array_elements(field->'options') option WHERE model.id=um AND field->>'name'='unit_type' AND option->>'value'=u.data->>'unit_type' LIMIT 1));
   IF NULLIF(COALESCE(p_payload->>'template_id',d->>'document_template_id'),'') IS NOT NULL THEN
     SELECT wd.content_json INTO STRICT template FROM public.document_templates dt JOIN public.wassel_documents wd ON wd.file_id=dt.file_id WHERE dt.id=COALESCE(NULLIF(p_payload->>'template_id',''),d->>'document_template_id')::uuid AND dt.is_active AND dt.model_id=CASE WHEN kind='offer' THEN om ELSE rm END;
   ELSE
     template:=p_payload->'template_json';
   END IF;
   IF template->>'type' IS DISTINCT FROM 'doc' OR jsonb_typeof(template->'content') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'A document template snapshot is required to issue'; END IF;
   INSERT INTO public.alkhoyool_inventory_documents(unit_id,transaction_id,kind,language,snapshot,template_json)
     VALUES(p_unit,new_tx_id,kind,CASE WHEN p_payload->>'language'='en' THEN 'en' ELSE 'ar' END,snapshot,template);
   -- Local follow-up record, no workflow execution or external send. A
   -- confirmed reservation's next step comes from the sales engine
   -- (catalog milestone reservation_confirmed: financing, cash or payment), so
   -- only offers keep this legacy follow-up.
   IF fm IS NOT NULL AND kind='offer' THEN
     PERFORM alkhoyool_private.record_save(fm,gen_random_uuid(),jsonb_build_object('client_id',d->'client_id','followup_type',jsonb_build_array(CASE WHEN kind='offer' THEN 'offer_follow_up' ELSE 'reservation_payment_follow_up' END),'followup_status','open','scheduled_datetime',now()+interval '1 day','sales_rep',d->'sales_rep','inventory_transaction_id',new_tx_id),actor,NULL);
   END IF;
 END IF;
 PERFORM set_config('alkhoyool.inventory_action','off',true);
 RETURN jsonb_build_object('transaction_id',new_tx_id,'status',status);
END $f$;

-- ---------------------------------------------------------------- catalog validation
CREATE FUNCTION alkhoyool_private.sales_action_yields2(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(jsonb_typeof(p) = 'object' AND (
  (nullif(p->>'create_followup_type','') IS NOT NULL AND coalesce(p->>'kind','create_followup') NOT IN ('none','start_sequence','continue_sequence','book_appointment'))
  OR p->>'kind' = 'book_appointment'
  OR (p->>'kind' = 'start_sequence' AND nullif(p->>'sequence','') IS NOT NULL)
  OR p->>'kind' = 'continue_sequence'), false) $$;

-- A variant condition (or, for milestone tasks, a condition on the event record).
CREATE FUNCTION alkhoyool_private.sales_validate_when(w jsonb, p_path text, p_stages text[], p_roles text[], p_record_only boolean) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; k text; allowed text[];
BEGIN
  IF w IS NULL OR jsonb_typeof(w) <> 'object' THEN RETURN ARRAY[p_path || ': when must be an object']; END IF;
  allowed := CASE WHEN p_record_only THEN ARRAY['field','equals','present']
    ELSE ARRAY['field','equals','present','client_stage','client_status','recorded_by_role','recorded_by_owner'] END;
  FOR k IN SELECT jsonb_object_keys(w) LOOP
    IF NOT k = ANY (allowed) THEN e := e || format('%s: unknown condition "%s"', p_path, k); END IF;
  END LOOP;
  IF NOT (w ?| ARRAY['field','client_stage','client_status','recorded_by_role','recorded_by_owner']) THEN
    e := e || format('%s: a condition needs a field, a client stage or status, or who recorded it', p_path); END IF;
  IF (w ? 'equals' OR w ? 'present') AND NOT w ? 'field' THEN e := e || format('%s: equals/present need a field', p_path); END IF;
  IF w ? 'field' AND coalesce(w->>'field','') !~ '^[a-z_]{1,60}$' THEN e := e || format('%s: field must be a task field name', p_path); END IF;
  IF w ? 'equals' AND jsonb_typeof(w->'equals') NOT IN ('string','number','boolean') THEN e := e || format('%s: equals must be a value', p_path); END IF;
  IF w ? 'present' AND jsonb_typeof(w->'present') <> 'boolean' THEN e := e || format('%s: present must be true or false', p_path); END IF;
  IF w ? 'client_stage' AND NOT coalesce(w->>'client_stage','') = ANY (p_stages) THEN e := e || format('%s: unknown stage "%s"', p_path, w->>'client_stage'); END IF;
  IF w ? 'client_status' AND (jsonb_typeof(w->'client_status') <> 'string' OR char_length(w->>'client_status') NOT BETWEEN 1 AND 60) THEN e := e || format('%s: client_status must be a status', p_path); END IF;
  IF w ? 'recorded_by_role' AND NOT coalesce(w->>'recorded_by_role','') = ANY (p_roles) THEN e := e || format('%s: unknown Sales role "%s"', p_path, w->>'recorded_by_role'); END IF;
  IF w ? 'recorded_by_owner' AND jsonb_typeof(w->'recorded_by_owner') <> 'boolean' THEN e := e || format('%s: recorded_by_owner must be true or false', p_path); END IF;
  RETURN e;
END $$;

-- One next action (or a milestone task, or an appointment reminder when
-- p_kind = 'reminder').
CREATE FUNCTION alkhoyool_private.sales_check_action(p jsonb, p_path text, p_types text[], p_roles text[], p_stages text[], p_sequences text[], p_kind text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; k text; unit text; v numeric; lo numeric; hi numeric; x jsonb; allowed text[]; val jsonb; milestone boolean := p_kind IN ('milestone','reminder');
  protected text[] := ARRAY['client_id','client_name','client_phone','sales_rep','followup_type','followup_status','scheduled_datetime','sales_event_key',
    'allocation_day','routing_reason','coverage','handled_by','initial_contact_satisfied','call_result','actual_datetime','previous_followup_id','due_explicit',
    'sequence_run_id','appointment_reminder_key'];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN ARRAY[p_path || ': the next action must be an object']; END IF;
  allowed := CASE p_kind
    WHEN 'milestone' THEN ARRAY['type','key','delay','delay_days','delay_ref','at_time','coverage','priority','set','only_before_stage_order','only_on_insert','only_if_future','not_before_now','link','note_ar','note_en','when']
    WHEN 'reminder' THEN ARRAY['type','key','delay','delay_days','at_time','enabled','mode','channel','template_key','message_ar','message_en']
    ELSE ARRAY['kind','create_followup_type','delay_days','delay','delay_ref','at_time','coverage','assignee','priority','use_field','note_ar','note_en','variants','carry','set','sequence','client_status'] END;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT k = ANY (allowed) THEN e := e || format('%s: unknown key "%s"', p_path, k); END IF;
  END LOOP;
  IF milestone THEN
    IF nullif(p->>'type','') IS NULL OR NOT (p->>'type') = ANY (p_types) THEN e := e || format('%s: unknown follow-up type "%s"', p_path, coalesce(p->>'type','')); END IF;
    IF p ? 'key' AND coalesce(p->>'key','') !~ '^[a-z0-9_]{1,30}$' THEN e := e || format('%s: key must be a short identifier', p_path); END IF;
    IF p ? 'link' AND coalesce(p->>'link','') NOT IN ('appointment_id','visit') THEN e := e || format('%s: link must be appointment_id or visit', p_path); END IF;
    IF p ? 'only_before_stage_order' AND (jsonb_typeof(p->'only_before_stage_order') <> 'number' OR (p->>'only_before_stage_order')::numeric NOT BETWEEN 0 AND 20) THEN
      e := e || format('%s: only_before_stage_order must be 0–20', p_path); END IF;
    FOREACH k IN ARRAY ARRAY['only_on_insert','only_if_future','not_before_now','enabled'] LOOP
      IF p ? k AND jsonb_typeof(p->k) <> 'boolean' THEN e := e || format('%s: %s must be true or false', p_path, k); END IF;
    END LOOP;
    IF p ? 'when' THEN e := e || alkhoyool_private.sales_validate_when(p->'when', p_path || ' (when)', p_stages, p_roles, true); END IF;
    IF p_kind = 'reminder' THEN
      IF jsonb_typeof(p->'enabled') IS DISTINCT FROM 'boolean' THEN e := e || format('%s: say whether the reminder is on (enabled)', p_path); END IF;
      IF nullif(p->>'key','') IS NULL THEN e := e || format('%s: every reminder needs a key', p_path); END IF;
      IF p ? 'mode' AND coalesce(p->>'mode','') NOT IN ('task','auto') THEN e := e || format('%s: mode must be task or auto', p_path); END IF;
      IF p ? 'channel' AND coalesce(p->>'channel','') NOT IN ('whatsapp','call') THEN e := e || format('%s: channel must be whatsapp or call', p_path); END IF;
      IF p->>'mode' = 'auto' AND (coalesce(p->>'channel','whatsapp') <> 'whatsapp' OR coalesce(p->>'template_key','') !~ '^[a-z0-9_]{1,60}$') THEN
        e := e || format('%s: an automatic reminder is a WhatsApp message with a template key', p_path); END IF;
      IF p ? 'template_key' AND coalesce(p->>'template_key','') !~ '^[a-z0-9_]{1,60}$' THEN e := e || format('%s: template_key must be a-z, 0-9 and _', p_path); END IF;
      FOREACH k IN ARRAY ARRAY['message_ar','message_en'] LOOP
        IF p ? k AND (jsonb_typeof(p->k) <> 'string' OR char_length(p->>k) > 1000) THEN e := e || format('%s: %s must be text up to 1000 characters', p_path, k); END IF;
      END LOOP;
    END IF;
  ELSE
    IF p ? 'kind' AND coalesce(p->>'kind','') NOT IN ('create_followup','book_appointment','schedule_recontact','create_offer','start_sequence','continue_sequence','none') THEN
      e := e || format('%s: unknown kind "%s"', p_path, p->>'kind'); END IF;
    IF coalesce(p->>'kind','') IN ('create_followup','schedule_recontact') AND nullif(p->>'create_followup_type','') IS NULL THEN
      e := e || format('%s: choose the follow-up type to create', p_path); END IF;
    IF p->>'kind' = 'start_sequence' AND nullif(p->>'sequence','') IS NULL THEN e := e || format('%s: choose the sequence to start', p_path); END IF;
    IF p ? 'sequence' AND NOT coalesce(p->>'sequence','') = ANY (p_sequences) THEN e := e || format('%s: unknown sequence "%s"', p_path, coalesce(p->>'sequence','')); END IF;
    IF nullif(p->>'create_followup_type','') IS NOT NULL AND NOT (p->>'create_followup_type') = ANY (p_types) THEN
      e := e || format('%s: unknown follow-up type "%s"', p_path, p->>'create_followup_type'); END IF;
    IF p ? 'use_field' AND coalesce(p->>'use_field','') NOT IN ('reschedule_contact_date','new_appointment_datetime') THEN
      e := e || format('%s: use_field must be reschedule_contact_date or new_appointment_datetime', p_path); END IF;
    IF p ? 'assignee' AND NOT (coalesce(p->>'assignee','') IN ('owner','responder') OR (p->>'assignee' LIKE 'role:%' AND substr(p->>'assignee', 6) = ANY (p_roles))) THEN
      e := e || format('%s: assignee must be owner, responder or role:<a Sales role key>', p_path); END IF;
    IF p ? 'client_status' AND (jsonb_typeof(p->'client_status') <> 'string' OR char_length(p->>'client_status') NOT BETWEEN 1 AND 60) THEN
      e := e || format('%s: client_status must be a status', p_path); END IF;
    IF p ? 'variants' THEN
      IF jsonb_typeof(p->'variants') <> 'array' THEN e := e || format('%s: variants must be a list', p_path);
      ELSE
        FOR x IN SELECT value FROM jsonb_array_elements(p->'variants') LOOP
          IF jsonb_typeof(x) <> 'object' OR NOT x ? 'when' THEN e := e || format('%s: each variant needs a when condition', p_path);
          ELSE
            e := e || alkhoyool_private.sales_validate_when(x->'when', p_path || ' (variant)', p_stages, p_roles, false);
            IF x ? 'variants' THEN e := e || format('%s: a variant cannot have variants', p_path); END IF;
            e := e || alkhoyool_private.sales_check_action(x - 'when', p_path || ' (variant)', p_types, p_roles, p_stages, p_sequences, 'action');
          END IF;
        END LOOP;
      END IF;
    END IF;
    IF p ? 'carry' AND (jsonb_typeof(p->'carry') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'carry') c WHERE jsonb_typeof(c) <> 'string' OR c #>> '{}' !~ '^[a-z_]{1,60}$' OR (c #>> '{}') = ANY (protected))) THEN
      e := e || format('%s: carry lists task field names', p_path); END IF;
  END IF;
  IF p ? 'delay' THEN
    IF jsonb_typeof(p->'delay') <> 'object' OR NOT (p->'delay' ? 'unit') OR EXISTS (SELECT 1 FROM jsonb_object_keys(p->'delay') d WHERE d NOT IN ('value','unit')) THEN
      e := e || format('%s: delay must be {value, unit}', p_path);
    ELSE
      unit := p->'delay'->>'unit';
      BEGIN v := coalesce((p->'delay'->>'value')::numeric, 0); EXCEPTION WHEN OTHERS THEN v := NULL; END;
      lo := CASE unit WHEN 'days' THEN CASE WHEN milestone THEN -30 ELSE 0 END WHEN 'at_time' THEN CASE WHEN milestone THEN -30 ELSE 0 END ELSE 0 END;
      hi := CASE unit WHEN 'minutes' THEN 1440 WHEN 'hours' THEN 168 WHEN 'days' THEN 365 WHEN 'at_time' THEN 365 ELSE 0 END;
      IF unit IS NULL OR unit NOT IN ('minutes','hours','days','next_period','next_open','at_time') OR (p_kind = 'reminder' AND unit NOT IN ('days','at_time')) THEN
        e := e || format('%s: unknown delay unit "%s"', p_path, coalesce(unit,''));
      ELSIF v IS NULL OR v <> round(v) OR v < lo OR v > hi THEN
        e := e || format('%s: a delay in %s must be a whole number from %s to %s', p_path, unit, lo, hi);
      END IF;
    END IF;
  END IF;
  IF p ? 'delay_days' THEN
    BEGIN v := (p->>'delay_days')::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < (CASE WHEN milestone THEN -30 ELSE 0 END) OR v > 365 THEN e := e || format('%s: delay_days must be a whole number of days up to 365', p_path); END IF;
  END IF;
  IF p ? 'delay_ref' AND coalesce(p->>'delay_ref','') NOT IN ('reservation.followup_days','financing.checkpoint_days') THEN
    e := e || format('%s: delay_ref must be reservation.followup_days or financing.checkpoint_days', p_path); END IF;
  IF p ? 'at_time' AND coalesce(p->>'at_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN e := e || format('%s: at_time must be HH:MM', p_path); END IF;
  IF p ? 'coverage' AND coalesce(p->>'coverage','') NOT IN ('sales','customer_service','any') THEN e := e || format('%s: coverage must be sales, customer_service or any', p_path); END IF;
  IF p ? 'priority' AND coalesce(p->>'priority','') NOT IN ('low','normal','high') THEN e := e || format('%s: priority must be low, normal or high', p_path); END IF;
  IF p ? 'set' THEN
    IF jsonb_typeof(p->'set') <> 'object' THEN e := e || format('%s: set must be an object', p_path);
    ELSE
      FOR k, val IN SELECT s.key, s.value FROM jsonb_each(p->'set') s LOOP
        IF k !~ '^[a-z_]{1,60}$' OR k = ANY (protected) OR jsonb_typeof(val) NOT IN ('string','number','boolean') THEN
          e := e || format('%s: set cannot write "%s"', p_path, k); END IF;
      END LOOP;
    END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['note_ar','note_en'] LOOP
    IF p ? k AND (jsonb_typeof(p->k) <> 'string' OR char_length(p->>k) > 300) THEN e := e || format('%s: %s must be text up to 300 characters', p_path, k); END IF;
  END LOOP;
  RETURN e;
END $$;

CREATE FUNCTION alkhoyool_private.sales_check_outcome(o jsonb, p_type text, p_types text[], p_stages text[], p_roles text[], p_sequences text[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; k text; path text; na jsonb; om jsonb; yields boolean; terminal boolean; v numeric; ch jsonb;
BEGIN
  IF jsonb_typeof(o) <> 'object' OR coalesce(o->>'value','') !~ '^[a-z0-9_]{1,60}$' THEN RETURN ARRAY[p_type || ': every outcome needs a value (a-z, 0-9, _)']; END IF;
  path := p_type || ' → ' || (o->>'value');
  FOR k IN SELECT jsonb_object_keys(o) LOOP
    IF k NOT IN ('value','requires','client_update_preview','next_action_preview','is_terminal','max_attempts','on_max_attempts','attempt_field','supersedes','waiting',
                 'appointment_status','secondary','choice') THEN
      e := e || format('%s: unknown key "%s"', path, k); END IF;
  END LOOP;
  IF o ? 'requires' AND (jsonb_typeof(o->'requires') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(o->'requires') r
      WHERE r.key NOT IN ('actual_datetime','appointment_id','appointment_created','visit','reschedule_contact_date','new_appointment_datetime','lost_reason','outcome_notes',
                          'client_request_ready','reservation_id')
         OR jsonb_typeof(r.value) <> 'boolean')) THEN
    e := e || format('%s: requires lists known fields as true/false', path); END IF;
  IF o ? 'client_update_preview' THEN
    IF jsonb_typeof(o->'client_update_preview') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(o->'client_update_preview') x WHERE x NOT IN ('stage','status','note_ar','note_en')) THEN
      e := e || format('%s: client_update_preview has stage, status and notes only', path);
    ELSIF nullif(o->'client_update_preview'->>'stage','') IS NOT NULL AND NOT (o->'client_update_preview'->>'stage') = ANY (p_stages) THEN
      e := e || format('%s: unknown stage "%s"', path, o->'client_update_preview'->>'stage');
    END IF;
  END IF;
  IF o ? 'is_terminal' AND jsonb_typeof(o->'is_terminal') <> 'boolean' THEN e := e || format('%s: is_terminal must be true or false', path); END IF;
  IF o ? 'secondary' AND jsonb_typeof(o->'secondary') <> 'boolean' THEN e := e || format('%s: secondary must be true or false', path); END IF;
  IF o ? 'waiting' AND coalesce(o->>'waiting','') NOT IN ('appointment','existing_work','customer_reply') THEN e := e || format('%s: waiting must be appointment, existing_work or customer_reply', path); END IF;
  IF o ? 'appointment_status' AND coalesce(o->>'appointment_status','') NOT IN ('confirmed','rescheduled','cancelled') THEN e := e || format('%s: appointment_status must be confirmed, rescheduled or cancelled', path); END IF;
  IF o ? 'attempt_field' AND coalesce(o->>'attempt_field','') !~ '^[a-z_]{1,60}$' THEN e := e || format('%s: attempt_field must be a task field name', path); END IF;
  IF o ? 'supersedes' AND (jsonb_typeof(o->'supersedes') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(o->'supersedes') s WHERE NOT s = ANY (p_types))) THEN
    e := e || format('%s: supersedes lists follow-up types of this catalog', path); END IF;
  IF o ? 'choice' THEN
    ch := o->'choice';
    IF jsonb_typeof(ch) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(ch) x WHERE x NOT IN ('field','options','required'))
       OR coalesce(ch->>'field','') !~ '^[a-z_]{1,60}$' OR (ch->>'field') = ANY (ARRAY['client_id','sales_rep','followup_type','followup_status','call_result','scheduled_datetime','sequence_run_id'])
       OR jsonb_typeof(ch->'options') <> 'array' OR jsonb_array_length(ch->'options') NOT BETWEEN 1 AND 12
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(ch->'options') x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' !~ '^[a-z0-9_]{1,60}$')
       OR (SELECT count(*) <> count(DISTINCT x) FROM jsonb_array_elements_text(ch->'options') x)
       OR (ch ? 'required' AND jsonb_typeof(ch->'required') <> 'boolean') THEN
      e := e || format('%s: choice needs a task field, 1–12 distinct options and required true/false', path);
    END IF;
  END IF;
  na := o->'next_action_preview';
  IF na IS NOT NULL THEN e := e || alkhoyool_private.sales_check_action(na, path, p_types, p_roles, p_stages, p_sequences, 'action'); END IF;
  terminal := coalesce((o->>'is_terminal')::boolean, false);
  yields := alkhoyool_private.sales_action_yields2(na) OR nullif(o->>'waiting','') IS NOT NULL;
  IF NOT terminal AND NOT yields THEN
    e := e || format('%s: a non-terminal outcome needs a next action, a waiting state, an appointment or a sequence', path); END IF;
  IF o ? 'max_attempts' THEN
    BEGIN v := (o->>'max_attempts')::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < 1 OR v > 50 THEN e := e || format('%s: max_attempts must be 1–50', path); END IF;
    om := o->'on_max_attempts';
    IF om IS NULL OR jsonb_typeof(om) <> 'object' THEN e := e || format('%s: say what happens at the maximum (on_max_attempts)', path);
    ELSE
      IF EXISTS (SELECT 1 FROM jsonb_object_keys(om) x WHERE x NOT IN ('status','next_action','note_ar','note_en')) THEN e := e || format('%s: on_max_attempts has status, next_action and notes only', path); END IF;
      IF jsonb_typeof(om->'next_action') = 'object' THEN e := e || alkhoyool_private.sales_check_action(om->'next_action', path || ' (at maximum)', p_types, p_roles, p_stages, p_sequences, 'action'); END IF;
      IF NOT terminal AND NOT (alkhoyool_private.sales_action_yields2(CASE WHEN om ? 'next_action' THEN om->'next_action' ELSE na END) OR nullif(o->>'waiting','') IS NOT NULL) THEN
        e := e || format('%s: at the maximum attempts the client would have no next action', path); END IF;
    END IF;
  ELSIF o ? 'on_max_attempts' THEN
    e := e || format('%s: on_max_attempts needs max_attempts', path);
  END IF;
  RETURN e;
END $$;

-- Every problem with a catalog (empty = valid). Phase 3 checks, plus the
-- phase 4 sections: sequences, appointment reminders, reservation and
-- financing checkpoints, and the new milestones.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_catalog_validate(p jsonb) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE e text[] := '{}'; ws uuid := alkhoyool_private.workspace_of_kind('sales'); k text; t jsonb; o jsonb; s jsonb; types text[]; stages text[]; roles text[];
  seen text[] := '{}'; outs text[]; label text; m record; cr jsonb; cfg jsonb; x text; sequences text[]; q record; st jsonb; prev numeric; i int; keys text[]; fs record;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN ARRAY['The catalog must be an object']; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('stages','followup_types','milestones','sequences','appointment','reservation','financing') THEN e := e || format('Unknown catalog key "%s"', k); END IF;
  END LOOP;
  IF jsonb_typeof(p->'stages') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'followup_types') IS DISTINCT FROM 'array' THEN
    RETURN e || 'The catalog needs a list of stages and a list of follow-up types'::text; END IF;
  SELECT coalesce(array_agg(x2->>'type'), '{}') INTO types FROM jsonb_array_elements(p->'followup_types') x2 WHERE jsonb_typeof(x2) = 'object';
  SELECT coalesce(array_agg(x2->>'value'), '{}') INTO stages FROM jsonb_array_elements(p->'stages') x2 WHERE jsonb_typeof(x2) = 'object';
  SELECT coalesce(array_agg(r.key), '{}') INTO roles FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key IS NOT NULL;
  sequences := CASE WHEN jsonb_typeof(p->'sequences') = 'object' THEN ARRAY(SELECT jsonb_object_keys(p->'sequences')) ELSE '{}'::text[] END;
  FOR s IN SELECT value FROM jsonb_array_elements(p->'stages') LOOP
    IF jsonb_typeof(s) <> 'object' OR nullif(s->>'value','') IS NULL THEN e := e || 'Every stage needs a value'::text; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(s) x2 WHERE x2 NOT IN ('value','label_ar','label_en','order','color','followup_types','is_suspended')) THEN
      e := e || format('Stage %s: unknown key', s->>'value'); END IF;
    IF jsonb_typeof(s->'order') <> 'number' THEN e := e || format('Stage %s: order must be a number', s->>'value'); END IF;
    IF jsonb_typeof(coalesce(s->'followup_types','[]'::jsonb)) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(s->'followup_types','[]'::jsonb)) y WHERE NOT y = ANY (types)) THEN
      e := e || format('Stage %s: lists a follow-up type that is not in the catalog', s->>'value'); END IF;
  END LOOP;
  IF (SELECT count(*) <> count(DISTINCT v) FROM unnest(stages) v) THEN e := e || 'Stage values must be unique'::text; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements(p->'followup_types') LOOP
    label := coalesce(nullif(t->>'type',''), '?');
    IF jsonb_typeof(t) <> 'object' OR label !~ '^[a-z0-9_]{1,60}$' THEN e := e || format('Follow-up type "%s": the key must use a-z, 0-9 and _', label); CONTINUE; END IF;
    IF label = ANY (seen) THEN e := e || format('Follow-up type %s appears twice', label); END IF;
    seen := seen || label;
    FOR k IN SELECT jsonb_object_keys(t) LOOP
      IF k NOT IN ('type','label_ar','label_en','objective_ar','objective_en','primary_channel','stage','context_blocks','preference_summary_fields',
                   'allowed_outcomes','system_outcomes','keep_due','script') THEN e := e || format('%s: unknown key "%s"', label, k); END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.alk_task_types tt WHERE tt.workspace_id = ws AND tt.key = label AND tt.active) THEN
      e := e || format('%s: not an active Sales task type (add or switch it on in Task types & workflows)', label); END IF;
    IF nullif(t->>'label_en','') IS NULL OR nullif(t->>'label_ar','') IS NULL THEN e := e || format('%s: needs English and Arabic labels', label); END IF;
    IF nullif(t->>'stage','') IS NOT NULL AND NOT (t->>'stage') = ANY (stages) THEN e := e || format('%s: unknown stage "%s"', label, t->>'stage'); END IF;
    IF t ? 'primary_channel' AND coalesce(t->>'primary_channel','') NOT IN ('call','whatsapp','manual') THEN e := e || format('%s: channel must be call, whatsapp or manual', label); END IF;
    IF t ? 'keep_due' AND jsonb_typeof(t->'keep_due') <> 'boolean' THEN e := e || format('%s: keep_due must be true or false', label); END IF;
    IF jsonb_typeof(t->'allowed_outcomes') IS DISTINCT FROM 'array' OR jsonb_array_length(t->'allowed_outcomes') = 0 THEN
      e := e || format('%s: needs at least one outcome', label); CONTINUE; END IF;
    IF t ? 'system_outcomes' AND jsonb_typeof(t->'system_outcomes') <> 'array' THEN e := e || format('%s: system_outcomes must be a list', label); CONTINUE; END IF;
    outs := '{}';
    FOR o IN SELECT value FROM jsonb_array_elements(t->'allowed_outcomes' || coalesce(t->'system_outcomes', '[]'::jsonb)) LOOP
      IF (o->>'value') = ANY (outs) THEN e := e || format('%s: outcome %s appears twice', label, o->>'value'); END IF;
      outs := outs || (o->>'value');
      e := e || alkhoyool_private.sales_check_outcome(o, label, types, stages, roles, sequences);
    END LOOP;
  END LOOP;
  IF p ? 'milestones' THEN
    IF jsonb_typeof(p->'milestones') <> 'object' THEN e := e || 'milestones must be an object'::text;
    ELSE
      FOR m IN SELECT key, value FROM jsonb_each(p->'milestones') LOOP
        IF m.key NOT IN ('appointment_booked','appointment_no_show','appointment_cancelled','visit_recorded','offer_issued','reservation_created','reservation_sent',
                         'reservation_confirmed','reservation_closed','financing_started','financing_completed','transfer_started','transfer_completed','customer_reply') THEN
          e := e || format('Unknown milestone "%s"', m.key); CONTINUE; END IF;
        IF jsonb_typeof(m.value) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(m.value) x2 WHERE x2 NOT IN ('label_en','label_ar','supersedes','creates','ends_sequences')) THEN
          e := e || format('Milestone %s: label_en, label_ar, supersedes, creates and ends_sequences only', m.key); CONTINUE; END IF;
        IF m.value ? 'ends_sequences' AND jsonb_typeof(m.value->'ends_sequences') <> 'boolean' THEN e := e || format('Milestone %s: ends_sequences must be true or false', m.key); END IF;
        IF m.value ? 'supersedes' AND m.value->'supersedes' <> '"all"'::jsonb AND (jsonb_typeof(m.value->'supersedes') <> 'array'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(m.value->'supersedes') y WHERE NOT y = ANY (types))) THEN
          e := e || format('Milestone %s: supersedes is "all" or a list of catalog follow-up types', m.key); END IF;
        IF m.value ? 'creates' THEN
          IF jsonb_typeof(m.value->'creates') <> 'array' THEN e := e || format('Milestone %s: creates must be a list', m.key);
          ELSE
            FOR cr IN SELECT value FROM jsonb_array_elements(m.value->'creates') LOOP
              e := e || alkhoyool_private.sales_check_action(cr, 'Milestone ' || m.key, types, roles, stages, sequences, 'milestone');
            END LOOP;
          END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;
  -- Sequences.
  IF p ? 'sequences' THEN
    IF jsonb_typeof(p->'sequences') <> 'object' THEN e := e || 'sequences must be an object'::text;
    ELSE
      FOR q IN SELECT key, value FROM jsonb_each(p->'sequences') LOOP
        label := 'Sequence ' || q.key;
        IF q.key !~ '^[a-z0-9_]{1,40}$' THEN e := e || format('%s: the key must use a-z, 0-9 and _', label); END IF;
        IF jsonb_typeof(q.value) <> 'object' THEN e := e || format('%s: must be an object', label); CONTINUE; END IF;
        FOR k IN SELECT jsonb_object_keys(q.value) LOOP
          IF k NOT IN ('label_en','label_ar','task_type','steps','end_status','end_after_days') THEN e := e || format('%s: unknown key "%s"', label, k); END IF;
        END LOOP;
        IF nullif(q.value->>'label_en','') IS NULL OR nullif(q.value->>'label_ar','') IS NULL OR char_length(q.value->>'label_en') > 120 OR char_length(q.value->>'label_ar') > 120 THEN
          e := e || format('%s: needs English and Arabic labels (up to 120 characters)', label); END IF;
        IF q.value ? 'task_type' AND NOT coalesce(q.value->>'task_type','') = ANY (types) THEN e := e || format('%s: unknown follow-up type "%s"', label, q.value->>'task_type'); END IF;
        IF NOT q.value ? 'task_type' AND NOT 'whatsapp_follow_up' = ANY (types) THEN e := e || format('%s: choose the task type of its steps', label); END IF;
        IF nullif(q.value->>'end_status','') IS NULL OR char_length(q.value->>'end_status') > 60 THEN e := e || format('%s: choose the client status at the end', label); END IF;
        IF q.value ? 'end_after_days' AND (jsonb_typeof(q.value->'end_after_days') <> 'number' OR (q.value->>'end_after_days')::numeric NOT BETWEEN 0 AND 30
           OR (q.value->>'end_after_days')::numeric <> round((q.value->>'end_after_days')::numeric)) THEN
          e := e || format('%s: end_after_days must be a whole number 0–30', label); END IF;
        IF jsonb_typeof(q.value->'steps') <> 'array' OR jsonb_array_length(q.value->'steps') NOT BETWEEN 1 AND 20 THEN
          e := e || format('%s: needs 1–20 steps', label); CONTINUE; END IF;
        prev := -1; i := 0;
        FOR st IN SELECT value FROM jsonb_array_elements(q.value->'steps') LOOP
          i := i + 1;
          IF jsonb_typeof(st) <> 'object' THEN e := e || format('%s step %s: must be an object', label, i); CONTINUE; END IF;
          FOR k IN SELECT jsonb_object_keys(st) LOOP
            IF k NOT IN ('day','channel','mode','template_key','at_time','message_ar','message_en') THEN e := e || format('%s step %s: unknown key "%s"', label, i, k); END IF;
          END LOOP;
          IF jsonb_typeof(st->'day') <> 'number' OR (st->>'day')::numeric <> round((st->>'day')::numeric) OR (st->>'day')::numeric NOT BETWEEN 0 AND 365 THEN
            e := e || format('%s step %s: day must be a whole number 0–365', label, i);
          ELSIF (st->>'day')::numeric <= prev THEN
            e := e || format('%s step %s: days must increase', label, i);
          ELSE prev := (st->>'day')::numeric;
          END IF;
          IF coalesce(st->>'channel','') <> 'whatsapp' THEN e := e || format('%s step %s: channel must be whatsapp', label, i); END IF;
          IF coalesce(st->>'mode','') NOT IN ('task','auto') THEN e := e || format('%s step %s: mode must be task or auto', label, i); END IF;
          IF coalesce(st->>'template_key','') !~ '^[a-z0-9_]{1,60}$' THEN e := e || format('%s step %s: template_key must be a-z, 0-9 and _', label, i); END IF;
          IF st ? 'at_time' AND coalesce(st->>'at_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN e := e || format('%s step %s: at_time must be HH:MM', label, i); END IF;
          FOREACH k IN ARRAY ARRAY['message_ar','message_en'] LOOP
            IF st ? k AND (jsonb_typeof(st->k) <> 'string' OR char_length(st->>k) > 1000) THEN e := e || format('%s step %s: %s must be text up to 1000 characters', label, i, k); END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END IF;
  END IF;
  -- Appointment reminders.
  IF p ? 'appointment' THEN
    IF jsonb_typeof(p->'appointment') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p->'appointment') x2 WHERE x2 <> 'reminders')
       OR jsonb_typeof(p->'appointment'->'reminders') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'appointment'->'reminders') > 10 THEN
      e := e || 'appointment must be {reminders: [up to 10]}'::text;
    ELSE
      keys := '{}';
      FOR cr IN SELECT value FROM jsonb_array_elements(p->'appointment'->'reminders') LOOP
        e := e || alkhoyool_private.sales_check_action(cr, 'Appointment reminder ' || coalesce(cr->>'key','?'), types, roles, stages, sequences, 'reminder');
        IF (cr->>'key') = ANY (keys) THEN e := e || format('Appointment reminder %s appears twice', cr->>'key'); END IF;
        keys := keys || (cr->>'key');
      END LOOP;
    END IF;
  END IF;
  -- Reservation and financing checkpoints.
  IF p ? 'reservation' AND (jsonb_typeof(p->'reservation') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p->'reservation') x2 WHERE x2 <> 'followup_days')
     OR jsonb_typeof(p->'reservation'->'followup_days') IS DISTINCT FROM 'number' OR (p->'reservation'->>'followup_days')::numeric NOT BETWEEN 1 AND 30
     OR (p->'reservation'->>'followup_days')::numeric <> round((p->'reservation'->>'followup_days')::numeric)) THEN
    e := e || 'reservation.followup_days must be a whole number of days 1–30'::text;
  END IF;
  IF p ? 'financing' THEN
    IF jsonb_typeof(p->'financing') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p->'financing') x2 WHERE x2 NOT IN ('checkpoint_days','statuses'))
       OR jsonb_typeof(p->'financing'->'checkpoint_days') IS DISTINCT FROM 'number' OR (p->'financing'->>'checkpoint_days')::numeric NOT BETWEEN 1 AND 60
       OR (p->'financing'->>'checkpoint_days')::numeric <> round((p->'financing'->>'checkpoint_days')::numeric)
       OR (p->'financing' ? 'statuses' AND jsonb_typeof(p->'financing'->'statuses') <> 'object') THEN
      e := e || 'financing needs checkpoint_days (1–60) and an object of statuses'::text;
    ELSE
      FOR fs IN SELECT key, value FROM jsonb_each(coalesce(p->'financing'->'statuses','{}'::jsonb)) LOOP
        IF fs.key NOT IN ('documents_required','bank_submitted','valuation','approval','checks','contract','rejected','valuation_below_price') THEN
          e := e || format('Financing status "%s" is not a financing status', fs.key); CONTINUE; END IF;
        IF jsonb_typeof(fs.value) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(fs.value) x2 WHERE x2 NOT IN ('client_status','checkpoint_days')) THEN
          e := e || format('Financing status %s: client_status and checkpoint_days only', fs.key); CONTINUE; END IF;
        IF fs.value ? 'checkpoint_days' AND (jsonb_typeof(fs.value->'checkpoint_days') <> 'number' OR (fs.value->>'checkpoint_days')::numeric NOT BETWEEN 1 AND 60
           OR (fs.value->>'checkpoint_days')::numeric <> round((fs.value->>'checkpoint_days')::numeric)) THEN
          e := e || format('Financing status %s: checkpoint_days must be a whole number 1–60', fs.key); END IF;
        IF fs.value ? 'client_status' AND (jsonb_typeof(fs.value->'client_status') <> 'string' OR char_length(fs.value->>'client_status') NOT BETWEEN 1 AND 60) THEN
          e := e || format('Financing status %s: client_status must be a status', fs.key); END IF;
      END LOOP;
    END IF;
  END IF;
  cfg := alkhoyool_private.sales_config();
  FOR x IN SELECT jsonb_array_elements_text(cfg->'live_response_types') UNION SELECT cfg->>'backstop_followup_type' UNION SELECT cfg->>'backstop_no_show_type' LOOP
    IF NOT x = ANY (types) THEN e := e || format('Sales timings use follow-up type "%s", which this catalog does not have', x); END IF;
  END LOOP;
  RETURN e;
END $$;

-- ---------------------------------------------------------------- preview
-- As in phase 3, plus: any outcome field the screen sends (e.g. the reason
-- for interest or the next step after a bank rejection) is taken into
-- account, and sequence labels come back.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_next_action_preview(p_task uuid, p_outcome text, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE t public.records%ROWTYPE; cid uuid; d jsonb; na jsonb; ws uuid := alkhoyool_private.workspace_of_kind('sales'); f jsonb := coalesce(p_fields, '{}'::jsonb);
  cat jsonb; who uuid; cover uuid; safe jsonb;
BEGIN
  SELECT r.* INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t.id IS NULL OR NOT alkhoyool_private.sales_member() OR NOT alkhoyool_private.sales_record_access(t.model_id, t.id, t.data) THEN
    RAISE EXCEPTION 'Task access denied' USING ERRCODE = '42501'; END IF;
  cid := nullif(alkhoyool_private.sales_id(t.data->'client_id'), '')::uuid;
  IF jsonb_typeof(f) <> 'object' THEN f := '{}'::jsonb; END IF;
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO safe FROM jsonb_each(f) e
   WHERE e.key ~ '^[a-z_]{1,60}$' AND jsonb_typeof(e.value) IN ('string','number','boolean')
     AND e.key NOT IN ('client_id','sales_rep','followup_type','followup_status','call_result','sequence_run_id','completed_by_user','followup_number','whatsapp_attempt_number');
  d := t.data || safe || jsonb_build_object('call_result', p_outcome);
  na := alkhoyool_private.sales_next_action(d, cid, now());
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  who := coalesce(alkhoyool_private.lz_uuid(na->>'assignee_user_id'), alkhoyool_private.lz_uuid(na->>'owner_user_id'));
  IF who IS NOT NULL AND na->>'due_at' IS NOT NULL THEN
    SELECT a.cover_user_id INTO cover FROM public.alk_member_absences a WHERE a.workspace_id = ws AND a.user_id = who
      AND a.starts_at <= (na->>'due_at')::timestamptz AND (na->>'due_at')::timestamptz < a.ends_at AND a.cover_user_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1;
  END IF;
  RETURN (na - 'extra') || jsonb_build_object(
    'type_label_en', alkhoyool_private.sales_type_config(cat, na->>'type')->>'label_en',
    'type_label_ar', alkhoyool_private.sales_type_config(cat, na->>'type')->>'label_ar',
    'person_user_id', coalesce(cover, who), 'covering_for', CASE WHEN cover IS NOT NULL THEN who END,
    'person_name_en', (SELECT u.name_en FROM public.users u WHERE u.id = coalesce(cover, who)),
    'person_name_ar', (SELECT u.name_ar FROM public.users u WHERE u.id = coalesce(cover, who)),
    'timezone', alkhoyool_private.ws_tz(ws));
END $$;

-- Held automatic messages (never sent) for the Sales settings screen.
CREATE FUNCTION alkhoyool_private.sales_held_messages(p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'held', (SELECT count(*) FROM public.alk_customer_outbox WHERE status = 'held_capability_off'),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'status', o.status, 'template', o.template, 'client_id', o.client_id,
        'client_name', c.data->>'client_name', 'scheduled_for', o.scheduled_for, 'created_at', o.created_at, 'payload', o.payload, 'cancel_reason', o.cancel_reason)
        ORDER BY o.created_at DESC)
      FROM (SELECT * FROM public.alk_customer_outbox ORDER BY created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) o
      LEFT JOIN public.records c ON c.id = o.client_id), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- ops tick
CREATE OR REPLACE FUNCTION public.alk_ops_tick(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE result jsonb := jsonb_build_object('at', p_now, 'sales_sweep', public.alk_sales_sweep(p_now));
BEGIN
  BEGIN
    result := result || jsonb_build_object('responses', alkhoyool_private.response_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('responses_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'responses', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('health', alkhoyool_private.health_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('health_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'health', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('sequences', alkhoyool_private.sales_sequence_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('sequences_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'sequences', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('next_action', alkhoyool_private.sales_backstop_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('next_action_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'next_action', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('overdue', alkhoyool_private.sales_overdue_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('overdue_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'overdue', 'error', SQLERRM));
  END;
  RETURN result;
END $$;

CREATE FUNCTION public.alk_sales_held_messages(p_limit int DEFAULT 50) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.sales_held_messages(p_limit) $$;

-- ---------------------------------------------------------------- seed: task type, options, config, catalog
-- The new follow-up type is a Sales task type (agents and customer service).
DO $types$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); tid uuid;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
  VALUES (ws, 'appointment_reminder', 'Appointment reminder (WhatsApp)', 'تذكير الموعد عبر واتساب', 'work', 1, 'days', 40)
  ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tid;
  IF tid IS NOT NULL THEN
    INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
    SELECT tid, r.id FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key IN ('agent','customer_service') ON CONFLICT DO NOTHING;
  END IF;
END $types$;

-- Append new options (statuses, outcomes, the task type, financing statuses)
-- without touching existing options, fields or history.
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb; additions jsonb;
  spec jsonb := $spec${
    "clients": {"client_status": [
      {"value":"غير متجاوب","label_ar":"غير متجاوب","label_en":"Unresponsive"},
      {"value":"تم إرسال نموذج الحجز","label_ar":"تم إرسال نموذج الحجز","label_en":"Reservation form sent"},
      {"value":"تم توقيع نموذج الحجز","label_ar":"تم توقيع نموذج الحجز","label_en":"Reservation form signed"},
      {"value":"تم استلام دفعة الحجز","label_ar":"تم استلام دفعة الحجز","label_en":"Reservation payment received"},
      {"value":"موافقة التمويل","label_ar":"موافقة التمويل","label_en":"Financing approved"},
      {"value":"إصدار الشيكات","label_ar":"إصدار الشيكات","label_en":"Cheques issued"},
      {"value":"توقيع العقد","label_ar":"توقيع العقد","label_en":"Contract signed"},
      {"value":"رفض التمويل","label_ar":"رفض التمويل","label_en":"Financing rejected"},
      {"value":"التقييم أقل من السعر","label_ar":"التقييم أقل من السعر","label_en":"Valuation below price"}]},
    "followups": {
      "call_result": [
        {"value":"reservation_requested","label_ar":"طلب حجز","label_en":"Requested reservation"},
        {"value":"financing_rejected","label_ar":"رفض البنك التمويل","label_en":"Bank rejected the financing"},
        {"value":"valuation_below_price","label_ar":"التقييم أقل من السعر","label_en":"Valuation below the price"},
        {"value":"reminder_sent","label_ar":"تم إرسال التذكير","label_en":"Reminder sent"}],
      "followup_type": [
        {"value":"appointment_reminder","label_ar":"تذكير الموعد عبر واتساب","label_en":"Appointment reminder (WhatsApp)"}]},
    "financing": {"financing_status": [
      {"value":"rejected","label_ar":"رفض التمويل","label_en":"Rejected"},
      {"value":"valuation_below_price","label_ar":"التقييم أقل من السعر","label_en":"Valuation below price"}]}
  }$spec$::jsonb;
BEGIN
  FOR m IN SELECT id, name, schema FROM public.models WHERE name IN ('clients','followups','financing') LOOP
    new_sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections','[]')) LOOP
      new_fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields','[]')) LOOP
        additions := spec->m.name->(f->>'name');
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
    UPDATE public.models SET schema = jsonb_set(m.schema, '{sections}', new_sections) WHERE id = m.id AND m.schema ? 'sections';
  END LOOP;
END $model$;

-- The catalog exactly as src/lib/salesProcess/config.ts generates it
-- (config/sales-catalog.json). When the live catalog was edited after the
-- phase 3 seed, the edits are kept and only the new parts are added: the new
-- sections, follow-up types and milestones (old milestone tasks for
-- appointments stay; the WhatsApp reminder is added).
DO $catalog$
DECLARE seed jsonb := $seed${"stages":[{"value":"جديد","label_ar":"جديد","label_en":"New","order":0,"color":"#3B82F6","followup_types":["appointment_booking_call"]},{"value":"مهتم","label_ar":"مهتم","label_en":"Interested","order":1,"color":"#C09B5F","followup_types":["appointment_booking_call","whatsapp_follow_up","offer_follow_up"]},{"value":"موعد زيارة","label_ar":"تم حجز موعد","label_en":"Appointment Booked","order":2,"color":"#10B981","followup_types":["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call","appointment_reminder"]},{"value":"زيارة","label_ar":"زار المشروع","label_en":"Visited","order":3,"color":"#10B981","followup_types":["follow_up_call_after_visit","offer_follow_up"]},{"value":"طلب حجز","label_ar":"طلب حجز","label_en":"Requested Reservation","order":4,"color":"#C09B5F","followup_types":["reservation_payment_follow_up"]},{"value":"حجز","label_ar":"حجز","label_en":"Reservation","order":5,"color":"#10B981","followup_types":["reservation_payment_follow_up"]},{"value":"تمويل","label_ar":"تمويل","label_en":"Financing","order":6,"color":"#C09B5F","followup_types":["financing_follow_up"]},{"value":"الإفراغ","label_ar":"الإفراغ","label_en":"Ownership Transfer","order":7,"color":"#C09B5F","followup_types":["ownership_transfer_follow_up"]},{"value":"مغلق ناجح","label_ar":"مغلق ناجح","label_en":"Closed Won","order":8,"color":"#10B981","followup_types":[]},{"value":"غير مؤهل","label_ar":"غير مؤهل","label_en":"Unqualified","order":10,"color":"#6B7280","followup_types":[]},{"value":"خاسر","label_ar":"خاسر","label_en":"Lost","order":11,"color":"#8E4E3A","followup_types":[]},{"value":"يريد إيجار","label_ar":"يريد إيجار","label_en":"Wants Rent","order":12,"color":"#8E4E3A","followup_types":[]},{"value":"طلب غير مجاب","label_ar":"طلب غير مجاب","label_en":"Unanswered Request","order":13,"color":"#8B5CF6","followup_types":[],"is_suspended":true}],"followup_types":[{"type":"appointment_booking_call","label_ar":"مكالمة حجز موعد","label_en":"Appointment Booking Call","objective_ar":"حجز موعد زيارة للمشروع","objective_en":"Book a project visit","primary_channel":"call","stage":"مهتم","context_blocks":["lead_source","preferred_project"],"preference_summary_fields":["budget","location","preferred_unit_type","preferred_area","preferred_language"],"script":{"ar":["ما المنطقة التي تهمك؟","ما نطاق الميزانية المناسب لك؟","هل البحث للاستخدام الشخصي أم للاستثمار؟","هل يناسبك تحديد موعد زيارة قريبًا؟"],"en":["Which area interests you?","What budget range are you considering?","Personal use or investment?","Could we schedule a project visit soon?"]},"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":2,"unit":"days"},"variants":[{"when":{"recorded_by_role":"customer_service","recorded_by_owner":false},"create_followup_type":"evening_intro_call","delay":{"value":0,"unit":"next_open"},"coverage":"sales","note_en":"Evening introduction call by the salesperson, first sales period","note_ar":"مكالمة تعريف مسائية من مسؤول المبيعات في أول فترة مبيعات"}]}},{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_booking_call","use_field":"reschedule_contact_date"}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay":{"value":0,"unit":"next_period"},"coverage":"any","note_en":"No answer — call again in the next shift period","note_ar":"لا يوجد رد — معاودة الاتصال في الفترة التالية","variants":[{"when":{"field":"campaign_day","present":true},"create_followup_type":"whatsapp_follow_up","delay":{"value":1,"unit":"days"}},{"when":{"field":"escalation_reason","equals":"whatsapp_no_response_5d"},"create_followup_type":"whatsapp_follow_up","delay":{"value":1,"unit":"days"}},{"when":{"client_stage":"مهتم"},"kind":"start_sequence","sequence":"interested_silent"}]},"max_attempts":2,"on_max_attempts":{"status":"لا يوجد رد","next_action":{"kind":"start_sequence","sequence":"unknown_interest","variants":[{"when":{"client_stage":"مهتم"},"kind":"start_sequence","sequence":"interested_silent"}]},"note_en":"Two unanswered calls — introduction message, then weekly WhatsApp","note_ar":"مكالمتان بلا رد — رسالة تعريف ثم واتساب أسبوعي"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true,"secondary":true},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true,"secondary":true},{"value":"duplicate","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"مكرر"},"is_terminal":true,"secondary":true}]},{"type":"whatsapp_follow_up","label_ar":"متابعة واتساب","label_en":"WhatsApp Follow-up","objective_ar":"متابعة رد العميل على المشروع","objective_en":"Follow up on the client's response to the project","primary_channel":"whatsapp","stage":"مهتم","context_blocks":["whatsapp_status","preferred_project"],"preference_summary_fields":["budget","preferred_unit_type","preferred_language"],"script":{"ar":["أُرسل المشروع للعميل بعد المكالمة — تحقّق أولاً إن كان قد ردّ.","إن ردّ: أكمل المحادثة وسجّل النتيجة على هذه المهمة.","إن لم يردّ: أرسل رسالة تفقّد — مثال: «السلام عليكم، وش رأيك بالمشروع؟».","إن أعطى تفضيلات جديدة: حدّث تفضيلاته، راجع معلومات المشاريع والوحدات عند الحاجة."],"en":["The project was already sent after the call — first check whether the client replied.","If they replied: continue the conversation and record the outcome on this task.","If not: send a check-in — e.g. \"Hi, what did you think of the project?\".","If preferences changed: update them, review project information and units when useful."]},"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":5}},{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"request_offer","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"wants_rent","requires":{"actual_datetime":true},"client_update_preview":{"stage":"يريد إيجار","status":"يريد إيجار"},"is_terminal":true},{"value":"no_message_sent","requires":{"actual_datetime":true,"outcome_notes":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","use_field":"reschedule_contact_date","delay":{"value":0,"unit":"next_period"},"note_en":"No message sent — the next WhatsApp is on the chosen date, else in the next shift period","note_ar":"لم تُرسل رسالة — متابعة واتساب في التاريخ المحدد، وإلا في الفترة التالية","variants":[{"when":{"field":"sequence_run_id","present":true},"kind":"continue_sequence"}]}}],"system_outcomes":[{"value":"no_response","attempt_field":"whatsapp_attempt_number","max_attempts":2,"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":0,"carry":["first_whatsapp_sent_at"],"variants":[{"when":{"field":"sequence_run_id","present":true},"kind":"continue_sequence"}]},"on_max_attempts":{"next_action":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0,"set":{"escalation_reason":"whatsapp_no_response_5d"}}}}]},{"type":"appointment_confirmation_call","label_ar":"مكالمة تأكيد الموعد","label_en":"Appointment Confirmation Call","objective_ar":"ضمان حضور العميل للموعد","objective_en":"Ensure the client attends the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep","previous_confirmations"],"preference_summary_fields":["preferred_language"],"script":{"ar":["تأكيد تاريخ ووقت الموعد","تأكيد اسم المشروع وموقعه","هل تحتاج إلى الاتجاهات؟"],"en":["Confirm the appointment date and time","Confirm the project name and location","Do you need directions?"]},"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"},"waiting":"appointment","appointment_status":"confirmed"},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"waiting":"appointment","next_action_preview":{"kind":"none","note_en":"Keep the appointment and same-day confirmation. Reminder delivery requires the messaging capability.","note_ar":"الإبقاء على الموعد وتأكيد نفس اليوم. إرسال التذكير يتطلب تفعيل الرسائل."}},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime","note_en":"Update appointment + new confirmations","note_ar":"تحديث الموعد + متابعات تأكيد جديدة"},"appointment_status":"rescheduled"},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"appointment_status":"cancelled","next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"appointment_confirmation_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true}]},{"type":"same_day_appointment_confirmation","label_ar":"تأكيد الموعد في نفس اليوم","label_en":"Same-Day Appointment Confirmation","objective_ar":"تأكيد الحضور في يوم الموعد","objective_en":"Confirm attendance on the appointment day","primary_channel":"call","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status","sales_rep"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"attendance_confirmed","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"تم تأكيد الحضور"},"next_action_preview":{"kind":"none"},"waiting":"appointment","appointment_status":"confirmed"},{"value":"no_answer","requires":{"actual_datetime":true,"appointment_id":true},"client_update_preview":{"status":"لا يوجد رد"},"next_action_preview":{"kind":"none","note_en":"Same-day — keep appointment, flag risk","note_ar":"نفس اليوم — إبقاء الموعد مع الإشارة للخطورة"},"waiting":"appointment"},{"value":"rescheduled","requires":{"actual_datetime":true,"appointment_id":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"},"appointment_status":"rescheduled"},{"value":"appointment_cancelled_rebook","requires":{"actual_datetime":true,"appointment_id":true,"outcome_notes":true},"client_update_preview":{"status":"تم إلغاء الموعد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0},"appointment_status":"cancelled"}]},{"type":"no_show_recovery_call","label_ar":"مكالمة استرجاع بعد عدم الحضور","label_en":"No-Show Recovery Call","objective_ar":"استرجاع العملاء الذين فاتهم الموعد","objective_en":"Recover clients who missed the appointment","primary_channel":"call","stage":"موعد زيارة","context_blocks":["missed_appointment_date","appointment","previous_confirmations","reschedule_suggestion"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"rescheduled","requires":{"actual_datetime":true,"new_appointment_datetime":true},"client_update_preview":{"status":"تمت إعادة الجدولة"},"next_action_preview":{"kind":"book_appointment","use_field":"new_appointment_datetime"},"appointment_status":"rescheduled"},{"value":"still_interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"appointment_booking_call","delay_days":0}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"no_show_recovery_call","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"no_show_recovery_call","use_field":"reschedule_contact_date"}}]},{"type":"follow_up_call_after_visit","label_ar":"مكالمة متابعة بعد الزيارة","label_en":"After-Visit Follow-up","objective_ar":"متابعة قرار العميل بعد الزيارة وتجهيز الحجز عند الطلب","objective_en":"Understand the decision after the visit and prepare a reservation when requested","primary_channel":"call","stage":"زيارة","context_blocks":["visited_project","visit_date","visited_units","customer_feedback","budget","objections","offer_readiness"],"preference_summary_fields":["budget","preferred_unit_type"],"allowed_outcomes":[{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"status":"مهتم"},"choice":{"field":"interest_reason","options":["still_interested","needs_financing_info","family_discussion","requested_another_visit","visited_other_project"]},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":2,"unit":"days"},"variants":[{"when":{"field":"interest_reason","equals":"needs_financing_info"},"create_followup_type":"follow_up_call_after_visit","delay":{"value":2,"unit":"days"},"client_status":"يحتاج معلومات تمويل","note_en":"Send financing info on WhatsApp, then call","note_ar":"إرسال معلومات التمويل عبر واتساب ثم الاتصال"},{"when":{"field":"interest_reason","equals":"family_discussion"},"create_followup_type":"follow_up_call_after_visit","delay":{"value":3,"unit":"days"},"client_status":"نقاش عائلي"},{"when":{"field":"interest_reason","equals":"requested_another_visit"},"create_followup_type":"appointment_booking_call","delay":{"value":0,"unit":"days"},"note_en":"Arrange another visit; keep the sales stage","note_ar":"ترتيب زيارة أخرى مع الإبقاء على المرحلة"},{"when":{"field":"interest_reason","equals":"visited_other_project"},"create_followup_type":"follow_up_call_after_visit","delay":{"value":1,"unit":"days"},"client_status":"زار مشروعًا آخر — للمراجعة","note_en":"At risk: review and keep nurturing","note_ar":"عميل معرّض للخسارة: مراجعة واستمرار المتابعة"}]}},{"value":"reservation_requested","requires":{"actual_datetime":true,"reservation_id":true},"waiting":"existing_work","next_action_preview":{"kind":"none","note_en":"Open the reservation tool: the draft reservation is the request and creates the document checkpoints","note_ar":"افتح أداة الحجز: مسودة الحجز هي الطلب وتنشئ متابعات المستندات"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"خاسر","status":"غير مهتم"},"is_terminal":true},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"follow_up_call_after_visit","use_field":"reschedule_contact_date"},"secondary":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"follow_up_call_after_visit","delay_days":1},"secondary":true,"max_attempts":3,"on_max_attempts":{"status":"تعذّر التواصل بعد الزيارة","next_action":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":2,"unit":"days"}},"note_en":"After-visit calls stop at the attempt limit — continue on WhatsApp","note_ar":"تتوقف مكالمات ما بعد الزيارة عند الحد — المتابعة عبر واتساب"}},{"value":"request_offer","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"status":"تم طلب عرض سعر"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":0,"note_en":"Open an offer preparation task; no offer or price is invented.","note_ar":"إنشاء مهمة إعداد عرض السعر — دون إنشاء سعر افتراضي."},"secondary":true},{"value":"invalid_number","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"غير مؤهل","status":"رقم خاطئ"},"is_terminal":true,"secondary":true}]},{"type":"offer_follow_up","label_ar":"متابعة عرض السعر","label_en":"Offer Follow-up","objective_ar":"تحويل العرض إلى دفعة حجز","objective_en":"Convert the offer into a reservation payment","primary_channel":"call","context_blocks":["offer_details","preference_summary"],"preference_summary_fields":["budget"],"allowed_outcomes":[{"value":"offer_accepted","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم قبول العرض"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1,"note_en":"Prepare the reservation record when the client proceeds","note_ar":"تجهيز سجل الحجز عند رغبة العميل بالمضي"}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار القرار"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"needs_financing_info","requires":{"actual_datetime":true},"client_update_preview":{"status":"يحتاج معلومات تمويل"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":2}},{"value":"offer_rejected","requires":{"actual_datetime":true,"lost_reason":true},"client_update_preview":{"stage":"خاسر","status":"تم رفض العرض"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"offer_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"offer_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"reservation_payment_follow_up","label_ar":"متابعة الحجز","label_en":"Reservation Follow-up","objective_ar":"متابعة الحجز وتأكيده يدويًا ثم بدء التمويل عند الحاجة","objective_en":"Follow up the reservation, confirm it manually, and start financing when needed","primary_channel":"call","stage":"حجز","context_blocks":["offer_details"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم استلام دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1,"note_en":"Payment recorded; confirmation and financing remain separate agent actions","note_ar":"تم تسجيل الدفعة؛ تأكيد الحجز وبدء التمويل إجراءان منفصلان للموظف"}},{"value":"payment_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":2}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_payment_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"reservation_payment_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"financing_follow_up","label_ar":"متابعة التمويل","label_en":"Financing Follow-up","objective_ar":"متابعة مراحل التمويل البنكي حتى الإفراغ","objective_en":"Track financing stages toward title transfer","primary_channel":"call","stage":"تمويل","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_ref":"financing.checkpoint_days"}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"التقييم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_ref":"financing.checkpoint_days","note_en":"Payment recorded; the sale is closed only by “Sale completed”","note_ar":"تم تسجيل الدفعة؛ لا تُغلق الصفقة إلا بتسجيل «تم إتمام البيع»"}},{"value":"waiting_decision","requires":{"actual_datetime":true},"client_update_preview":{"status":"البنك"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_ref":"financing.checkpoint_days"}},{"value":"financing_rejected","requires":{"actual_datetime":true},"client_update_preview":{"status":"رفض التمويل"},"choice":{"field":"financing_next_step","options":["other_bank","switch_to_cash","cancel"],"required":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_ref":"financing.checkpoint_days","variants":[{"when":{"field":"financing_next_step","equals":"switch_to_cash"},"create_followup_type":"ownership_transfer_follow_up","delay":{"value":1,"unit":"days"},"note_en":"Cash purchase: continue to the ownership transfer","note_ar":"شراء نقدي: الانتقال إلى الإفراغ"},{"when":{"field":"financing_next_step","equals":"cancel"},"create_followup_type":"reservation_payment_follow_up","delay":{"value":0,"unit":"days"},"note_en":"Cancel the reservation and handle any refund in the reservation tool","note_ar":"ألغِ الحجز وعالج أي استرداد من أداة الحجز"}]}},{"value":"valuation_below_price","requires":{"actual_datetime":true},"client_update_preview":{"status":"التقييم أقل من السعر"},"choice":{"field":"financing_next_step","options":["other_bank","switch_to_cash","cancel"],"required":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_ref":"financing.checkpoint_days","variants":[{"when":{"field":"financing_next_step","equals":"switch_to_cash"},"create_followup_type":"ownership_transfer_follow_up","delay":{"value":1,"unit":"days"},"note_en":"Cash purchase: continue to the ownership transfer","note_ar":"شراء نقدي: الانتقال إلى الإفراغ"},{"when":{"field":"financing_next_step","equals":"cancel"},"create_followup_type":"reservation_payment_follow_up","delay":{"value":0,"unit":"days"},"note_en":"Cancel the reservation and handle any refund in the reservation tool","note_ar":"ألغِ الحجز وعالج أي استرداد من أداة الحجز"}]}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"financing_follow_up","delay_days":1}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"financing_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"ownership_transfer_follow_up","label_ar":"متابعة الإفراغ","label_en":"Ownership Transfer Follow-up","objective_ar":"إتمام نقل الملكية (الإفراغ) وإغلاق الصفقة","objective_en":"Complete the title transfer and close the deal","primary_channel":"call","stage":"الإفراغ","context_blocks":["preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم إصدار نموذج الإفراغ"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":2}},{"value":"sale_completed","requires":{"actual_datetime":true,"outcome_notes":true},"client_update_preview":{"stage":"مغلق ناجح","status":"تم الإفراغ"},"is_terminal":true},{"value":"payment_received","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1,"note_en":"Payment recorded; explicitly record Sale completed to close","note_ar":"تم تسجيل الدفعة؛ سجّل إتمام البيع لإغلاق الصفقة"}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"ownership_transfer_follow_up","delay_days":1}}]},{"type":"missed_call_callback","label_ar":"معاودة اتصال فائت","label_en":"Missed-call callback","objective_ar":"معاودة الاتصال بعميل لم يُرد على مكالمته خلال المهلة","objective_en":"Call back a customer whose call was missed, within the deadline","primary_channel":"call","context_blocks":["previous_attempts","latest_call_summary","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"callback_reached","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none","note_en":"Record any new sales outcome on the client’s own task","note_ar":"سجّل أي نتيجة بيع جديدة على مهمة العميل نفسها"},"waiting":"existing_work"},{"value":"no_answer","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":0,"note_en":"Callback unanswered — follow up on WhatsApp","note_ar":"لم يرد على معاودة الاتصال — متابعة عبر واتساب"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"missed_call_callback","use_field":"reschedule_contact_date"}}]},{"type":"promised_answer","label_ar":"رد موعود للعميل","label_en":"Promised answer","objective_ar":"العودة للعميل بالرد الذي وُعد به في الموعد المحدد","objective_en":"Get back to the customer with the answer you promised, on time","primary_channel":"whatsapp","keep_due":true,"context_blocks":["latest_whatsapp","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"answer_given","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none"},"waiting":"existing_work"},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"promised_answer","use_field":"reschedule_contact_date"}}]},{"type":"evening_intro_call","label_ar":"مكالمة تعريف مسائية","label_en":"Evening introduction call","objective_ar":"تعريف العميل بمسؤول المبيعات بعد اهتمامه، في أول فترة مبيعات","objective_en":"Introduce the salesperson to an interested customer in the first sales period","primary_channel":"call","stage":"مهتم","context_blocks":["lead_source","preferred_project","latest_call_summary"],"preference_summary_fields":["budget","preferred_unit_type","preferred_area"],"allowed_outcomes":[{"value":"appointment_booked","requires":{"actual_datetime":true,"appointment_created":true},"next_action_preview":{"kind":"book_appointment","note_en":"Create appointment → confirmation follow-ups","note_ar":"إنشاء موعد → متابعات تأكيد"}},{"value":"interested","requires":{"actual_datetime":true},"client_update_preview":{"stage":"مهتم","status":"مهتم"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد"},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":1,"note_en":"No answer — WhatsApp the next day","note_ar":"لا يوجد رد — متابعة واتساب في اليوم التالي"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"evening_intro_call","use_field":"reschedule_contact_date"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"غير مؤهل","status":"غير مهتم"},"is_terminal":true}]},{"type":"reservation_document_follow_up","label_ar":"متابعة مستندات الحجز","label_en":"Reservation documents follow-up","objective_ar":"الحصول على نموذج الحجز الموقّع وإثبات الدفع","objective_en":"Collect the signed reservation form and the payment evidence","primary_channel":"call","stage":"طلب حجز","context_blocks":["offer_details"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"documents_pending","requires":{"actual_datetime":true},"client_update_preview":{"status":"بانتظار دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_document_follow_up","delay_ref":"reservation.followup_days"}},{"value":"payment_received","requires":{"actual_datetime":true},"client_update_preview":{"status":"تم استلام دفعة الحجز"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_document_follow_up","delay_ref":"reservation.followup_days","note_en":"Attach the payment evidence to the reservation; an authorised person confirms it","note_ar":"أرفق إثبات الدفع بالحجز؛ يؤكد الحجزَ شخص مخوّل"}},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"reservation_document_follow_up","delay_ref":"reservation.followup_days"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"reservation_document_follow_up","use_field":"reschedule_contact_date"}}]},{"type":"quality_review","label_ar":"مراجعة الجودة","label_en":"Quality review","objective_ar":"مراجعة مكالمة أو محادثة وفق معايير الجودة وتسجيل التصحيحات","objective_en":"Review a call or conversation against the quality rubric and record corrections","primary_channel":"manual","context_blocks":["latest_call_summary","latest_whatsapp"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"review_completed","requires":{"actual_datetime":true,"outcome_notes":true},"next_action_preview":{"kind":"none","note_en":"The review is recorded; the client keeps their own follow-up","note_ar":"تم تسجيل المراجعة؛ يبقى للعميل متابعته الخاصة"},"waiting":"existing_work"}]},{"type":"appointment_reminder","label_ar":"تذكير الموعد عبر واتساب","label_en":"Appointment reminder (WhatsApp)","objective_ar":"تذكير العميل بموعد زيارته برسالة واتساب","objective_en":"Remind the client of the visit with a WhatsApp message","primary_channel":"whatsapp","stage":"موعد زيارة","context_blocks":["appointment","project_location","appointment_status"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"reminder_sent","requires":{"actual_datetime":true,"appointment_id":true},"next_action_preview":{"kind":"none"},"waiting":"appointment"},{"value":"no_message_sent","requires":{"actual_datetime":true,"outcome_notes":true},"next_action_preview":{"kind":"none","note_en":"No reminder sent; the appointment stays","note_ar":"لم يُرسل تذكير؛ يبقى الموعد قائماً"},"waiting":"appointment"}]}],"milestones":{"appointment_booked":{"label_en":"Appointment booked or moved","label_ar":"حجز موعد أو تغييره","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation"],"ends_sequences":true,"creates":[]},"appointment_no_show":{"label_en":"Appointment missed","label_ar":"لم يحضر الموعد","supersedes":["appointment_confirmation_call","same_day_appointment_confirmation","appointment_reminder"],"creates":[{"type":"no_show_recovery_call","delay":{"value":0,"unit":"next_period"},"link":"appointment_id"}]},"appointment_cancelled":{"label_en":"Appointment cancelled","label_ar":"إلغاء الموعد","supersedes":["appointment_confirmation_call","same_day_appointment_confirmation","no_show_recovery_call","appointment_reminder"],"creates":[{"type":"appointment_booking_call","delay_days":0}]},"visit_recorded":{"label_en":"Visit recorded","label_ar":"تسجيل زيارة","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","appointment_reminder"],"ends_sequences":true,"creates":[{"type":"follow_up_call_after_visit","delay_days":1,"only_before_stage_order":4,"link":"visit"}]},"offer_issued":{"label_en":"Price offer issued","label_ar":"إصدار عرض سعر","supersedes":["offer_follow_up"],"creates":[{"type":"offer_follow_up","delay_days":1,"only_before_stage_order":4}]},"reservation_created":{"label_en":"Reservation requested","label_ar":"طلب حجز","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up","reservation_document_follow_up"],"ends_sequences":true,"creates":[{"type":"reservation_document_follow_up","key":"documents","delay_ref":"reservation.followup_days","only_before_stage_order":6}]},"reservation_sent":{"label_en":"Reservation form sent","label_ar":"إرسال نموذج الحجز","supersedes":["reservation_document_follow_up"],"creates":[{"type":"reservation_document_follow_up","key":"sent","delay_ref":"reservation.followup_days","only_before_stage_order":6}]},"reservation_confirmed":{"label_en":"Reservation confirmed","label_ar":"تأكيد الحجز","supersedes":["appointment_booking_call","whatsapp_follow_up","no_show_recovery_call","appointment_confirmation_call","same_day_appointment_confirmation","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up","reservation_document_follow_up"],"ends_sequences":true,"creates":[{"type":"financing_follow_up","key":"financing","when":{"field":"payment_method","equals":"financing"},"delay_ref":"financing.checkpoint_days","only_before_stage_order":6},{"type":"ownership_transfer_follow_up","key":"cash","when":{"field":"payment_method","equals":"cash"},"delay_days":1,"only_before_stage_order":7},{"type":"reservation_payment_follow_up","key":"unknown","when":{"field":"payment_method","present":false},"delay_days":1,"only_before_stage_order":6}]},"reservation_closed":{"label_en":"Reservation cancelled or expired","label_ar":"إلغاء الحجز أو انتهاؤه","supersedes":["reservation_payment_follow_up","reservation_document_follow_up"]},"financing_started":{"label_en":"Financing started or updated","label_ar":"بدء التمويل أو تحديثه","supersedes":["appointment_booking_call","whatsapp_follow_up","follow_up_call_after_visit","offer_follow_up","reservation_payment_follow_up","reservation_document_follow_up","financing_follow_up"],"ends_sequences":true,"creates":[{"type":"financing_follow_up","key":"checkpoint","delay_ref":"financing.checkpoint_days","only_before_stage_order":7}]},"financing_completed":{"label_en":"Financing completed","label_ar":"اكتمال التمويل","supersedes":["financing_follow_up","reservation_payment_follow_up","offer_follow_up"],"creates":[{"type":"ownership_transfer_follow_up","delay_days":0}]},"transfer_started":{"label_en":"Ownership transfer started","label_ar":"بدء الإفراغ","supersedes":["financing_follow_up","reservation_payment_follow_up","offer_follow_up"],"creates":[{"type":"ownership_transfer_follow_up","delay_days":1,"only_on_insert":true}]},"transfer_completed":{"label_en":"Ownership transfer completed","label_ar":"اكتمال الإفراغ","supersedes":"all","ends_sequences":true},"customer_reply":{"label_en":"Customer replied (WhatsApp or answered call)","label_ar":"رد العميل (واتساب أو مكالمة مُجابة)","supersedes":[],"ends_sequences":true}},"sequences":{"unknown_interest":{"label_en":"Never reached: introduction, then weekly WhatsApp","label_ar":"لم نتمكن من الوصول: تعريف ثم واتساب أسبوعي","task_type":"whatsapp_follow_up","steps":[{"day":0,"channel":"whatsapp","mode":"task","template_key":"salesperson_introduction","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية، حاولنا التواصل معك بخصوص طلبك. متى يناسبك الاتصال؟","message_en":"Hello, this is {{salesperson}} from Alkhoyool. We tried to reach you about your enquiry. When is a good time to call?"},{"day":7,"channel":"whatsapp","mode":"task","template_key":"weekly_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":14,"channel":"whatsapp","mode":"task","template_key":"weekly_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":21,"channel":"whatsapp","mode":"task","template_key":"weekly_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":28,"channel":"whatsapp","mode":"task","template_key":"last_check_in","message_ar":"السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.","message_en":"Hello, this is our last follow-up message. We are here whenever you need us."}],"end_status":"غير متجاوب","end_after_days":2},"interested_silent":{"label_en":"Interested, stopped answering","label_ar":"مهتم وتوقف عن الرد","task_type":"whatsapp_follow_up","steps":[{"day":0,"channel":"whatsapp","mode":"task","template_key":"interested_check_in","message_ar":"السلام عليكم، حاولت الاتصال بك. هل ما زال المشروع يناسبك؟","message_en":"Hello, I tried to call you. Is the project still of interest?"},{"day":3,"channel":"whatsapp","mode":"task","template_key":"interested_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":7,"channel":"whatsapp","mode":"task","template_key":"weekly_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":14,"channel":"whatsapp","mode":"task","template_key":"weekly_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":21,"channel":"whatsapp","mode":"task","template_key":"weekly_check_in","message_ar":"السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟ يسعدني مساعدتك.","message_en":"Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property? Happy to help."},{"day":28,"channel":"whatsapp","mode":"task","template_key":"last_check_in","message_ar":"السلام عليكم، هذه آخر رسالة متابعة منّا. إن احتجت أي مساعدة فنحن هنا.","message_en":"Hello, this is our last follow-up message. We are here whenever you need us."}],"end_status":"غير متجاوب","end_after_days":2}},"appointment":{"reminders":[{"key":"day_before_call","type":"appointment_confirmation_call","delay":{"value":-1,"unit":"at_time"},"enabled":true,"channel":"call","mode":"task"},{"key":"same_day_call","type":"same_day_appointment_confirmation","delay":{"value":0,"unit":"at_time"},"enabled":false,"channel":"call","mode":"task"},{"key":"day_whatsapp","type":"appointment_reminder","delay":{"value":0,"unit":"at_time"},"at_time":"09:00","enabled":true,"channel":"whatsapp","mode":"task","template_key":"appointment_reminder","message_ar":"السلام عليكم، نذكّرك بموعد زيارتك اليوم في {{project}} الساعة {{time}}. بانتظارك.","message_en":"Hello, a reminder of your visit to {{project}} today at {{time}}. See you there."}]},"reservation":{"followup_days":1},"financing":{"checkpoint_days":3,"statuses":{"documents_required":{"client_status":"تم بدء التمويل"},"bank_submitted":{"client_status":"البنك"},"valuation":{"client_status":"التقييم"},"approval":{"client_status":"موافقة التمويل"},"checks":{"client_status":"إصدار الشيكات"},"contract":{"client_status":"توقيع العقد"},"rejected":{"client_status":"رفض التمويل","checkpoint_days":1},"valuation_below_price":{"client_status":"التقييم أقل من السعر","checkpoint_days":1}}}}$seed$::jsonb; live jsonb; edited boolean; t jsonb; k text; merged jsonb;
BEGIN
  SELECT catalog INTO live FROM public.alk_sales_policy WHERE id;
  IF live IS NULL THEN RETURN; END IF;
  edited := (SELECT count(*) FROM public.alk_sales_policy_versions) > 1;
  IF NOT edited THEN
    UPDATE public.alk_sales_policy SET catalog = seed WHERE id;
  ELSE
    merged := live;
    FOR t IN SELECT value FROM jsonb_array_elements(seed->'followup_types') LOOP
      IF alkhoyool_private.sales_type_config(merged, t->>'type') IS NULL THEN
        merged := jsonb_set(merged, '{followup_types}', (merged->'followup_types') || jsonb_build_array(t));
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['sequences','reservation','financing'] LOOP
      IF NOT merged ? k THEN merged := merged || jsonb_build_object(k, seed->k); END IF;
    END LOOP;
    IF NOT merged ? 'appointment' THEN
      merged := merged || jsonb_build_object('appointment', jsonb_build_object('reminders',
        CASE WHEN jsonb_array_length(coalesce(merged->'milestones'->'appointment_booked'->'creates','[]'::jsonb)) > 0
             THEN (SELECT coalesce(jsonb_agg(r), '[]'::jsonb) FROM jsonb_array_elements(seed->'appointment'->'reminders') r WHERE r->>'mode' IS NOT NULL AND r->>'type' = 'appointment_reminder')
             ELSE seed->'appointment'->'reminders' END));
    END IF;
    FOR k IN SELECT jsonb_object_keys(seed->'milestones') LOOP
      IF NOT (merged->'milestones') ? k THEN merged := jsonb_set(merged, ARRAY['milestones', k], seed->'milestones'->k); END IF;
    END LOOP;
    UPDATE public.alk_sales_policy SET catalog = merged WHERE id;
    RAISE NOTICE 'Level Zero phase 4: the live sales catalog was edited after the phase 3 seed; new parts were added and the edits kept.';
  END IF;
END $catalog$;

-- Timings: the evening introduction call goes to whoever is on shift (the
-- owner first), and the no-show grace becomes 120 minutes.
UPDATE public.alk_sales_policy SET config = alkhoyool_private.sales_policy_normalize(config
  || jsonb_build_object('live_response_types', coalesce(config->'live_response_types', '[]'::jsonb) ||
       CASE WHEN coalesce(config->'live_response_types', '[]'::jsonb) ? 'evening_intro_call' THEN '[]'::jsonb ELSE '["evening_intro_call"]'::jsonb END)
  || CASE WHEN config ? 'no_show_grace_minutes' THEN '{}'::jsonb ELSE '{"no_show_grace_minutes":120}'::jsonb END)
 WHERE id;

INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
SELECT catalog, NULL, 'Level Zero phase 4 sales journey (migration 20261010023419)' FROM public.alk_sales_policy WHERE id;

-- The seeded catalog must pass the validator the editor uses.
DO $check$
DECLARE errs text[];
BEGIN
  IF alkhoyool_private.workspace_of_kind('sales') IS NULL THEN RETURN; END IF;
  errs := alkhoyool_private.sales_catalog_validate((SELECT catalog FROM public.alk_sales_policy WHERE id));
  IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'Seeded sales catalog is invalid: %', array_to_string(errs, '; '); END IF;
END $check$;

-- ---------------------------------------------------------------- grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'alkhoyool_private.sales_when_ctx(jsonb,jsonb,jsonb,uuid,uuid)', 'alkhoyool_private.sales_delay_ref(jsonb,text,uuid,jsonb)',
    'alkhoyool_private.sales_dormant_status(jsonb,text)', 'alkhoyool_private.sales_sequence_step_due(uuid,jsonb,timestamptz,uuid)',
    'alkhoyool_private.sales_task_distinct(uuid,text,timestamptz,text,jsonb)', 'alkhoyool_private.sales_outbox_line(uuid)',
    'alkhoyool_private.sales_outbox_cancel(uuid,text,text)', 'alkhoyool_private.sales_sequence_fire(uuid,timestamptz)',
    'alkhoyool_private.sales_sequence_end(uuid,timestamptz,text)', 'alkhoyool_private.sales_sequence_cancel(uuid,text,uuid)',
    'alkhoyool_private.sales_sequence_cancel_all(uuid,text,uuid)', 'alkhoyool_private.sales_sequence_start(uuid,text,timestamptz,text,uuid)',
    'alkhoyool_private.sales_sequence_advance(uuid,timestamptz,text)', 'alkhoyool_private.sales_sequence_tick(timestamptz)',
    'alkhoyool_private.sales_reactivate(uuid,timestamptz,text)', 'alkhoyool_private.sales_customer_replied(uuid,timestamptz,text)',
    'alkhoyool_private.sales_contact_reply()', 'alkhoyool_private.sales_appointment_reminders_cancel(uuid,uuid,text)',
    'alkhoyool_private.sales_complete_from_reservation(uuid,uuid,uuid)', 'alkhoyool_private.sales_action_yields2(jsonb)',
    'alkhoyool_private.sales_validate_when(jsonb,text,text[],text[],boolean)', 'alkhoyool_private.sales_check_action(jsonb,text,text[],text[],text[],text[],text)',
    'alkhoyool_private.sales_check_outcome(jsonb,text,text[],text[],text[],text[])', 'alkhoyool_private.sales_held_messages(integer)',
    'public.alk_sales_held_messages(integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.sales_held_messages(integer)', 'public.alk_sales_held_messages(integer)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.sales_sequence_tick(timestamptz)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;
REVOKE ALL ON FUNCTION public.alk_ops_tick(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_ops_tick(timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
