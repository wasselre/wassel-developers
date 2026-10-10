-- Level Zero, phase 5: monitoring, quality and proof — plus fixes for gaps
-- reported by phases 3 and 4. See docs/level-zero.md (Phase 5).
-- * alk_level_zero_report(from, to): the manager board (answer rate in
--   covered hours, message response, speed to lead, outside-hours handling,
--   the next-action invariant, overdue work, connection health, quality and
--   held customer messages), computed server-side with sales visibility
--   (managers everyone, others their own work). Time when contact capture was
--   off is reported as "not measured", never as success (alk_capture_log).
-- * Quality reviews: alk_quality_reviews (rubric + corrections, employee
--   acknowledges), generated weekly by alk_ops_tick per employee holding the
--   configured roles (settings.quality), one quality_review task per sampled
--   call or conversation for the employee's supervisor; idempotent per
--   employee-week (alk_quality_weeks).
-- * Daily digest: one in-app notification per day to the supervisor with
--   yesterday's numbers, after the first covered window opens.
-- * Go-live safety: settings.escalation.mode log_only (default) | live. In
--   log_only mode escalations (backup warnings, late replies, digests of late
--   replies, overdue notices) are written to alk_escalation_log and no
--   notification is created. config.overdue_notify_enabled and
--   overdue_max_per_tick; alk_level_zero_readiness() reports what activation
--   would touch.
-- * Gap fixes: agents may draft (and prepare) reservations for their own
--   clients; the foundation record_save accepts the checked inventory action
--   for non-owner Sales managers; "Switch to cash" sets the reservation's
--   payment method; indexes for the tick and report scans.
-- No cron, worker, webhook, external send or isolation change. Notifications
-- are in-app rows only. Nothing here is activated: alk_ops_tick stays
-- unscheduled and contact capture stays off.
BEGIN;

-- ================================================================ settings
-- Phase 2 normalization plus escalation.mode, quality and digest. A payload
-- without escalation.mode, quality or digest keeps the stored values, so a
-- screen that does not know them never resets the go-live switch.
CREATE OR REPLACE FUNCTION alkhoyool_private.ops_settings_normalize(p_ws uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  tz text := coalesce(nullif(p->>'timezone',''), 'Asia/Riyadh');
  t jsonb := coalesce(p->'targets', '{}'::jsonb);
  e jsonb := coalesce(p->'escalation', '{}'::jsonb);
  o jsonb := coalesce(p->'outside_hours', '{}'::jsonb);
  stored jsonb := coalesce((SELECT w.settings FROM public.alk_workspaces w WHERE w.id = p_ws), '{}'::jsonb);
  h jsonb; cap jsonb; q jsonb; dg jsonb;
  k text; v numeric; out_t jsonb := '{}'::jsonb; out_e jsonb; out_o jsonb; out_h jsonb; out_c jsonb; out_q jsonb; out_d jsonb;
  realtime jsonb; cov jsonb; since timestamptz; mode text; roles jsonb;
  limits jsonb := '{"message_response_minutes":[1,240,5],"first_call_minutes":[1,240,5],"missed_call_callback_minutes":[1,240,5],
    "inbound_answer_rate_pct":[1,100,95],"backlog_due_after_opening_minutes":[0,240,5]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Operating settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('timezone','targets','escalation','outside_hours','health','capture','quality','digest') THEN RAISE EXCEPTION 'Unknown operating setting %', k; END IF;
  END LOOP;
  h := coalesce(p->'health', stored->'health', '{}'::jsonb);
  cap := coalesce(p->'capture', stored->'capture', '{}'::jsonb);
  q := coalesce(p->'quality', stored->'quality', '{}'::jsonb);
  dg := coalesce(p->'digest', stored->'digest', '{}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = tz) THEN RAISE EXCEPTION 'Unknown timezone %', tz; END IF;

  FOR k IN SELECT jsonb_object_keys(t) LOOP
    IF k <> 'call_answer_coverages' AND NOT limits ? k THEN RAISE EXCEPTION 'Unknown target %', k; END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(limits) LOOP
    v := coalesce((t->>k)::numeric, (limits->k->>2)::numeric);
    IF v < (limits->k->>0)::numeric OR v > (limits->k->>1)::numeric OR v <> round(v) THEN
      RAISE EXCEPTION 'Target % must be a whole number between % and %', k, limits->k->>0, limits->k->>1;
    END IF;
    out_t := out_t || jsonb_build_object(k, v::int);
  END LOOP;
  cov := coalesce(t->'call_answer_coverages', '["customer_service","sales"]'::jsonb);
  IF jsonb_typeof(cov) <> 'array' OR jsonb_array_length(cov) = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(cov) c WHERE c NOT IN ('customer_service','sales')) THEN
    RAISE EXCEPTION 'Call answer coverages must list customer_service and/or sales';
  END IF;
  out_t := out_t || jsonb_build_object('call_answer_coverages', (SELECT jsonb_agg(DISTINCT c) FROM jsonb_array_elements_text(cov) c));

  FOR k IN SELECT jsonb_object_keys(e) LOOP
    IF k NOT IN ('warn_backup_before_minutes','supervisor_role','supervisor_user_id','realtime_for','digest_every_minutes','mode') THEN RAISE EXCEPTION 'Unknown escalation setting %', k; END IF;
  END LOOP;
  v := coalesce((e->>'warn_backup_before_minutes')::numeric, 2);
  IF v < 0 OR v > 60 OR v <> round(v) THEN RAISE EXCEPTION 'Warning time must be 0–60 minutes'; END IF;
  out_e := jsonb_build_object('warn_backup_before_minutes', v::int);
  v := coalesce((e->>'digest_every_minutes')::numeric, 120);
  IF v < 15 OR v > 1440 OR v <> round(v) THEN RAISE EXCEPTION 'Digest interval must be 15–1440 minutes'; END IF;
  out_e := out_e || jsonb_build_object('digest_every_minutes', v::int);
  k := nullif(e->>'supervisor_role','');
  IF k IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key = k) THEN RAISE EXCEPTION 'Unknown supervisor role %', k; END IF;
  out_e := out_e || jsonb_build_object('supervisor_role', coalesce(k, 'manager'));
  IF nullif(e->>'supervisor_user_id','') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(p_ws, (e->>'supervisor_user_id')::uuid)) THEN
      RAISE EXCEPTION 'The supervisor must be an active member of this workspace';
    END IF;
    out_e := out_e || jsonb_build_object('supervisor_user_id', e->>'supervisor_user_id');
  END IF;
  realtime := coalesce(e->'realtime_for', '["new_lead","active_customer"]'::jsonb);
  IF jsonb_typeof(realtime) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(realtime) x WHERE x NOT IN ('new_lead','active_customer','all')) THEN
    RAISE EXCEPTION 'Real-time alerts must list new_lead, active_customer or all';
  END IF;
  out_e := out_e || jsonb_build_object('realtime_for', coalesce((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(realtime) x), '[]'::jsonb));
  -- Go-live switch: escalations are only logged until the owner chooses live.
  mode := coalesce(nullif(e->>'mode',''), nullif(stored->'escalation'->>'mode',''), 'log_only');
  IF mode NOT IN ('log_only','live') THEN RAISE EXCEPTION 'Escalation mode must be log_only or live'; END IF;
  out_e := out_e || jsonb_build_object('mode', mode);

  FOR k IN SELECT jsonb_object_keys(o) LOOP
    IF k NOT IN ('ack_enabled','ack_template','call_callback_after_opening_minutes') THEN RAISE EXCEPTION 'Unknown outside-hours setting %', k; END IF;
  END LOOP;
  IF o ? 'ack_enabled' AND jsonb_typeof(o->'ack_enabled') <> 'boolean' THEN RAISE EXCEPTION 'ack_enabled must be true or false'; END IF;
  IF coalesce(o->>'ack_template','outside_hours_ack') !~ '^[a-z0-9_]{1,80}$' THEN RAISE EXCEPTION 'The acknowledgement template must be a short key (a-z, 0-9, _)'; END IF;
  v := coalesce((o->>'call_callback_after_opening_minutes')::numeric, 15);
  IF v < 0 OR v > 240 OR v <> round(v) THEN RAISE EXCEPTION 'Outside-hours callback must be 0–240 minutes after opening'; END IF;
  out_o := jsonb_build_object('ack_enabled', coalesce((o->>'ack_enabled')::boolean, false), 'ack_template', coalesce(o->>'ack_template','outside_hours_ack'),
    'call_callback_after_opening_minutes', v::int);

  IF jsonb_typeof(h) <> 'object' THEN RAISE EXCEPTION 'Health settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(h) LOOP
    IF k NOT IN ('stale_minutes') THEN RAISE EXCEPTION 'Unknown health setting %', k; END IF;
  END LOOP;
  v := coalesce((h->>'stale_minutes')::numeric, 10);
  IF v < 1 OR v > 1440 OR v <> round(v) THEN RAISE EXCEPTION 'A connection is stale after 1–1440 minutes'; END IF;
  out_h := jsonb_build_object('stale_minutes', v::int);

  IF jsonb_typeof(cap) <> 'object' THEN RAISE EXCEPTION 'Capture settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(cap) LOOP
    IF k NOT IN ('enabled','since') THEN RAISE EXCEPTION 'Unknown capture setting %', k; END IF;
  END LOOP;
  IF cap ? 'enabled' AND jsonb_typeof(cap->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'capture.enabled must be true or false'; END IF;
  since := nullif(cap->>'since','')::timestamptz;
  IF coalesce((cap->>'enabled')::boolean, false) AND since IS NULL THEN since := now(); END IF;
  out_c := jsonb_build_object('enabled', coalesce((cap->>'enabled')::boolean, false), 'since', since);

  -- Weekly quality reviews: who is reviewed, how many calls and conversations
  -- are sampled, on which weekday (0 = Sunday … 6 = Saturday).
  IF jsonb_typeof(q) <> 'object' THEN RAISE EXCEPTION 'Quality settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(q) LOOP
    IF k NOT IN ('enabled','calls_per_week','conversations_per_week','roles','weekday') THEN RAISE EXCEPTION 'Unknown quality setting %', k; END IF;
  END LOOP;
  IF q ? 'enabled' AND jsonb_typeof(q->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'quality.enabled must be true or false'; END IF;
  out_q := jsonb_build_object('enabled', coalesce((q->>'enabled')::boolean, true));
  FOREACH k IN ARRAY ARRAY['calls_per_week','conversations_per_week'] LOOP
    v := coalesce((q->>k)::numeric, 3);
    IF v < 0 OR v > 20 OR v <> round(v) THEN RAISE EXCEPTION 'Quality % must be a whole number between 0 and 20', replace(k, '_', ' '); END IF;
    out_q := out_q || jsonb_build_object(k, v::int);
  END LOOP;
  v := coalesce((q->>'weekday')::numeric, 4);
  IF v < 0 OR v > 6 OR v <> round(v) THEN RAISE EXCEPTION 'The quality review weekday must be 0 (Sunday) to 6 (Saturday)'; END IF;
  out_q := out_q || jsonb_build_object('weekday', v::int);
  IF q ? 'roles' THEN
    roles := q->'roles';
    IF jsonb_typeof(roles) <> 'array' THEN RAISE EXCEPTION 'Quality roles must be a list of role keys'; END IF;
    FOR k IN SELECT jsonb_array_elements_text(roles) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key = k) THEN RAISE EXCEPTION 'Unknown quality role %', k; END IF;
    END LOOP;
  ELSE
    roles := coalesce((SELECT jsonb_agg(r.key ORDER BY r.key) FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key IN ('customer_service','agent')), '[]'::jsonb);
  END IF;
  out_q := out_q || jsonb_build_object('roles', coalesce((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(roles) x), '[]'::jsonb));

  IF jsonb_typeof(dg) <> 'object' THEN RAISE EXCEPTION 'Digest settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(dg) LOOP
    IF k NOT IN ('daily_enabled') THEN RAISE EXCEPTION 'Unknown digest setting %', k; END IF;
  END LOOP;
  IF dg ? 'daily_enabled' AND jsonb_typeof(dg->'daily_enabled') <> 'boolean' THEN RAISE EXCEPTION 'digest.daily_enabled must be true or false'; END IF;
  out_d := jsonb_build_object('daily_enabled', coalesce((dg->>'daily_enabled')::boolean, true));

  RETURN jsonb_build_object('timezone', tz, 'targets', out_t, 'escalation', out_e, 'outside_hours', out_o, 'health', out_h, 'capture', out_c,
    'quality', out_q, 'digest', out_d);
END $$;

-- Sales timings: as in phase 4, plus overdue_notify_enabled (switch) and
-- overdue_max_per_tick (new overdue notices per tick).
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
    "overdue_notify_enabled":true,"overdue_notify_assignee_minutes":30,"overdue_escalate_minutes":240,"overdue_max_per_tick":100,
    "coverage_by_role":{"customer_service":"customer_service"},"default_coverage":"sales"}'::jsonb;
  ranges jsonb := '{"hot_lead_minutes":[1,120],"whatsapp_wait_hours":[1,168],"whatsapp_escalation_days":[2,30],"after_visit_attempt_cap":[1,20],
    "no_show_hours":[1,168],"no_show_grace_minutes":[10,10080],"backstop_grace_minutes":[5,1440],"backstop_max_per_tick":[1,500],"overdue_notify_assignee_minutes":[0,1440],
    "overdue_escalate_minutes":[1,10080],"overdue_max_per_tick":[1,1000]}'::jsonb;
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
  FOREACH k IN ARRAY ARRAY['cancelled_tasks_count','backstop_enabled','overdue_notify_enabled'] LOOP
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

-- ================================================================ tables
-- Every escalation the engine raised, in both modes. In log_only mode this is
-- the only trace (baseline week); in live mode notified = true and the
-- notification row exists too. dedupe_key mirrors the notification's.
CREATE TABLE public.alk_escalation_log (
  id bigserial PRIMARY KEY,
  workspace_id uuid REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  at timestamptz NOT NULL,
  kind text NOT NULL,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  mode text NOT NULL CHECK (mode IN ('log_only','live')),
  notified boolean NOT NULL DEFAULT false,
  title_en text, title_ar text, body_en text, body_ar text, url text,
  dedupe_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_escalation_log_at ON public.alk_escalation_log(workspace_id, at DESC);

-- When contact capture was switched on and off (from settings.capture), so a
-- report can tell "not measured" from "nothing happened".
CREATE TABLE public.alk_capture_log (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid
);
CREATE INDEX alk_capture_log_at ON public.alk_capture_log(workspace_id, at);

-- Weekly sampling ledger: one row per employee and week (idempotency), then
-- one assignment per sampled call or conversation with its review task.
CREATE TABLE public.alk_quality_weeks (
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  employee_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  week_start date NOT NULL,
  reviewer_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  generated_at timestamptz NOT NULL,
  calls_requested int NOT NULL, conversations_requested int NOT NULL,
  calls_found int NOT NULL, conversations_found int NOT NULL,
  note text,
  PRIMARY KEY (workspace_id, employee_user_id, week_start)
);

CREATE TABLE public.alk_quality_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  employee_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reviewer_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  week_start date NOT NULL,
  subject_kind text NOT NULL CHECK (subject_kind IN ('call','conversation')),
  -- call: alk_contacts.id; conversation: alk_response_obligations.id
  subject_id uuid NOT NULL,
  subject_at timestamptz,
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  task_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  review_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_user_id, week_start, subject_kind, subject_id)
);
CREATE INDEX alk_quality_assignments_reviewer ON public.alk_quality_assignments(reviewer_user_id) WHERE review_id IS NULL;
CREATE INDEX alk_quality_assignments_week ON public.alk_quality_assignments(workspace_id, week_start);
CREATE INDEX alk_quality_assignments_task ON public.alk_quality_assignments(task_id);

CREATE TABLE public.alk_quality_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  employee_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reviewer_user_id uuid NOT NULL REFERENCES public.users(id),
  subject_kind text NOT NULL CHECK (subject_kind IN ('call','conversation')),
  subject_id uuid NOT NULL,
  assignment_id uuid REFERENCES public.alk_quality_assignments(id) ON DELETE SET NULL,
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  -- identified_self_company, answered_question, accurate_information,
  -- clear_next_step, accurate_record: each pass | fail | na.
  scores jsonb NOT NULL,
  corrections text CHECK (corrections IS NULL OR char_length(corrections) <= 2000),
  -- Optional assistant hints; the reviewer's scores are always the result.
  ai_flags jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged')),
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_quality_reviews_employee ON public.alk_quality_reviews(employee_user_id, reviewed_at DESC);
CREATE INDEX alk_quality_reviews_open ON public.alk_quality_reviews(workspace_id, reviewed_at) WHERE status = 'open';
ALTER TABLE public.alk_quality_assignments ADD CONSTRAINT alk_quality_assignments_review FOREIGN KEY (review_id) REFERENCES public.alk_quality_reviews(id) ON DELETE SET NULL;

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_escalation_log','alk_capture_log','alk_quality_weeks','alk_quality_assignments','alk_quality_reviews'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;

-- Managers and those who assign work see every review; reviewers what they
-- reviewed; employees their own. Changes go through the RPCs below only.
CREATE FUNCTION alkhoyool_private.quality_manager() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$ SELECT coalesce(alkhoyool_private.sales_member() AND (alkhoyool_private.sales_manager() OR alkhoyool_private.has('sales','followups.assign')), false) $$;

CREATE POLICY alk_escalation_read ON public.alk_escalation_log FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.quality_manager()));
CREATE POLICY alk_capture_log_read ON public.alk_capture_log FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.sales_member()));
CREATE POLICY alk_quality_weeks_read ON public.alk_quality_weeks FOR SELECT TO authenticated
  USING ((SELECT alkhoyool_private.quality_manager()) OR reviewer_user_id = (SELECT alkhoyool_private.app_user_id()));
CREATE POLICY alk_quality_assignments_read ON public.alk_quality_assignments FOR SELECT TO authenticated
  USING ((SELECT alkhoyool_private.quality_manager()) OR reviewer_user_id = (SELECT alkhoyool_private.app_user_id()));
CREATE POLICY alk_quality_reviews_read ON public.alk_quality_reviews FOR SELECT TO authenticated
  USING ((SELECT alkhoyool_private.quality_manager()) OR reviewer_user_id = (SELECT alkhoyool_private.app_user_id())
    OR employee_user_id = (SELECT alkhoyool_private.app_user_id()));

-- ================================================================ indexes (tick and report scans)
-- records: follow-up/appointment status per model (overdue, backstop, sweep,
-- board), client per model (sales_task de-duplication, client scope, report)
-- and the sales event key (every engine-created task looks it up).
CREATE INDEX IF NOT EXISTS alk_records_model_followup_status ON public.records (model_id, (coalesce(data->>'followup_status','open')));
CREATE INDEX IF NOT EXISTS alk_records_model_appointment_status ON public.records (model_id, (coalesce(data->>'appointment_status','scheduled')));
CREATE INDEX IF NOT EXISTS alk_records_model_client ON public.records (model_id, (alkhoyool_private.sales_id(data->'client_id')));
CREATE INDEX IF NOT EXISTS alk_records_sales_event_key ON public.records ((data->>'sales_event_key'));
CREATE INDEX IF NOT EXISTS alk_contacts_range ON public.alk_contacts(workspace_id, channel, arrived_at);
CREATE INDEX IF NOT EXISTS alk_response_obligations_arrival ON public.alk_response_obligations(workspace_id, first_arrival_at);
CREATE INDEX IF NOT EXISTS alk_customer_outbox_created ON public.alk_customer_outbox(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS alk_sales_interactions_client ON public.alk_sales_interactions(client_id);

-- ================================================================ escalation log / notify
CREATE FUNCTION alkhoyool_private.lz_escalation_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['level_zero_backup_warning','level_zero_late','level_zero_digest','level_zero_overdue','level_zero_overdue_escalation'] $$;

-- In-app notification (deduplicated), never a push, message or email.
-- Escalation kinds are always logged; in log_only mode no notification is
-- created. A key logged during log_only never notifies later (no burst when
-- the owner switches to live).
CREATE OR REPLACE FUNCTION alkhoyool_private.lz_notify(p_user uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text,
  p_url text, p_dedupe text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid; mode text;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  IF p_kind = ANY (alkhoyool_private.lz_escalation_kinds()) THEN
    ws := alkhoyool_private.workspace_of_kind('sales');
    mode := coalesce(alkhoyool_private.ws_ops(ws)->'escalation'->>'mode', 'log_only');
    INSERT INTO public.alk_escalation_log(workspace_id, at, kind, user_id, mode, notified, title_en, title_ar, body_en, body_ar, url, dedupe_key)
    VALUES (ws, coalesce(p_at, now()), p_kind, p_user, mode, mode = 'live', p_title_en, p_title_ar, p_body_en, p_body_ar, p_url, p_dedupe)
    ON CONFLICT (dedupe_key) DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    IF mode = 'log_only' THEN RETURN true; END IF;
  END IF;
  INSERT INTO public.notifications(user_id, workspace, kind, title_ar, title_en, body_ar, body_en, url, dedupe_key, created_at)
  VALUES (p_user, 'sales', p_kind, p_title_ar, p_title_en, p_body_ar, p_body_en, p_url, p_dedupe, coalesce(p_at, now()))
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN FOUND;
END $$;

-- ================================================================ capture periods
CREATE FUNCTION alkhoyool_private.capture_log_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE was boolean := coalesce((OLD.settings->'capture'->>'enabled')::boolean, false); now_on boolean := coalesce((NEW.settings->'capture'->>'enabled')::boolean, false);
BEGIN
  IF was IS DISTINCT FROM now_on OR (now_on AND (NEW.settings->'capture'->>'since') IS DISTINCT FROM (OLD.settings->'capture'->>'since')) THEN
    INSERT INTO public.alk_capture_log(workspace_id, enabled, at, recorded_by)
    VALUES (NEW.id, now_on, CASE WHEN now_on THEN coalesce(nullif(NEW.settings->'capture'->>'since','')::timestamptz, now()) ELSE now() END,
      alkhoyool_private.app_user_id());
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_capture_log AFTER UPDATE OF settings ON public.alk_workspaces
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.capture_log_settings();
INSERT INTO public.alk_capture_log(workspace_id, enabled, at)
SELECT w.id, true, coalesce(nullif(w.settings->'capture'->>'since','')::timestamptz, now()) FROM public.alk_workspaces w
 WHERE w.kind = 'sales' AND coalesce((w.settings->'capture'->>'enabled')::boolean, false);

-- Periods inside [from, to) when capture was on.
CREATE FUNCTION alkhoyool_private.lz_capture_windows(p_ws uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH ev AS (SELECT l.enabled, l.at, lead(l.at) OVER (ORDER BY l.at, l.id) AS next_at FROM public.alk_capture_log l WHERE l.workspace_id = p_ws)
  SELECT greatest(ev.at, p_from), least(coalesce(ev.next_at, 'infinity'::timestamptz), p_to) FROM ev
   WHERE ev.enabled AND greatest(ev.at, p_from) < least(coalesce(ev.next_at, 'infinity'::timestamptz), p_to)
$$;

-- ================================================================ the next-action invariant
-- As in phase 4, plus: a quality_review task is about the employee, not the
-- client, so it never counts as the client's next action.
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
      bool_or(coalesce(t.data->>'followup_status','open') IN ('open','in_progress','scheduled')
        AND coalesce(alkhoyool_private.sales_id(t.data->'followup_type'),'') <> 'quality_review') AS has_open,
      max(greatest(t.updated_at, t.created_at)) FILTER (WHERE coalesce(alkhoyool_private.sales_id(t.data->'followup_type'),'') <> 'quality_review') AS last_at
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

-- ================================================================ overdue escalation (switch + cap)
-- As in phase 3, plus config.overdue_notify_enabled (off = count only) and
-- at most config.overdue_max_per_tick new notices per run. Quality review
-- tasks are the reviewer's own and are included.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_overdue_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cfg jsonb := alkhoyool_private.sales_config(); ws uuid := alkhoyool_private.workspace_of_kind('sales'); t record; rep uuid; sup uuid; due timestamptz;
  notify interval := make_interval(mins => (cfg->>'overdue_notify_assignee_minutes')::int); escalate interval := make_interval(mins => (cfg->>'overdue_escalate_minutes')::int);
  label text; tz text := alkhoyool_private.ws_tz(ws); assignee int := 0; supervisor int := 0; stamp text; cap int := (cfg->>'overdue_max_per_tick')::int; capped boolean := false;
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
BEGIN
  IF NOT coalesce((cfg->>'overdue_notify_enabled')::boolean, true) THEN
    RETURN jsonb_build_object('enabled', false, 'overdue', (SELECT count(*) FROM public.records r WHERE r.model_id = fm
      AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress') AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response'
      AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL AND (r.data->>'scheduled_datetime')::timestamptz + notify <= p_now));
  END IF;
  FOR t IN SELECT r.id, r.data FROM public.records r
     WHERE r.model_id = fm
       AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
       AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response'
       AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL
       AND (r.data->>'scheduled_datetime')::timestamptz + notify <= p_now
     ORDER BY (r.data->>'scheduled_datetime')::timestamptz LOOP
    IF assignee + supervisor >= cap THEN capped := true; EXIT; END IF;
    due := (t.data->>'scheduled_datetime')::timestamptz;
    rep := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'sales_rep'));
    label := coalesce(nullif(t.data->>'client_name',''), nullif(t.data->>'client_phone',''), t.id::text);
    stamp := to_char(due AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI');
    IF rep IS NOT NULL AND alkhoyool_private.lz_notify(rep, 'level_zero_overdue', 'Overdue task: ' || label, 'مهمة متأخرة: ' || label,
         'It was due ' || stamp || '. The due time is kept.', 'كانت مستحقة ' || stamp || '. لا يتغير الموعد.',
         '/model/followups/' || t.id, 'overdue_assignee:' || t.id || ':' || floor(extract(epoch FROM due))::bigint, p_now) THEN
      assignee := assignee + 1;
      INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
      VALUES (p_now, nullif(alkhoyool_private.sales_id(t.data->'client_id'),'')::uuid, t.id, 'overdue_assignee', 'config.overdue_notify_assignee_minutes', jsonb_build_object('due_at', due, 'user', rep));
    END IF;
    IF due + escalate <= p_now OR rep IS NULL THEN
      sup := alkhoyool_private.ws_supervisor(ws, rep);
      IF sup IS NOT NULL AND alkhoyool_private.lz_notify(sup, 'level_zero_overdue_escalation', 'Overdue task escalated: ' || label, 'تصعيد مهمة متأخرة: ' || label,
           'Due ' || stamp || CASE WHEN rep IS NULL THEN ', unassigned.' ELSE '.' END, 'مستحقة ' || stamp || CASE WHEN rep IS NULL THEN '، بلا مسؤول.' ELSE '.' END,
           '/model/followups/' || t.id, 'overdue_supervisor:' || t.id || ':' || floor(extract(epoch FROM due))::bigint, p_now) THEN
        supervisor := supervisor + 1;
        INSERT INTO public.alk_next_action_events(at, client_id, task_id, kind, rule, detail)
        VALUES (p_now, nullif(alkhoyool_private.sales_id(t.data->'client_id'),'')::uuid, t.id, 'overdue_supervisor', 'config.overdue_escalate_minutes', jsonb_build_object('due_at', due, 'user', sup, 'assignee', rep));
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('assignee_notified', assignee, 'supervisor_notified', supervisor, 'capped', capped);
END $$;

-- ================================================================ the report
CREATE FUNCTION alkhoyool_private.lz_median(p numeric[]) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN cardinality(p) = 0 THEN NULL ELSE round((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY x) FROM unnest(p) x)::numeric, 1) END $$;

CREATE FUNCTION alkhoyool_private.lz_pct(p_num numeric, p_den numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN coalesce(p_den, 0) = 0 THEN NULL ELSE round(p_num * 100.0 / p_den, 1) END $$;

CREATE FUNCTION alkhoyool_private.lz_user_name(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE WHEN p_user IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', u.id, 'en', u.name_en, 'ar', u.name_ar) FROM public.users u WHERE u.id = p_user) END $$;

-- Everything the Level Zero board shows for [p_from, p_to), as seen by
-- p_viewer (p_all: everyone's work). Called by alk_level_zero_report and by
-- the daily digest (p_all, no viewer).
CREATE FUNCTION alkhoyool_private.lz_report(p_ws uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid, p_all boolean, p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  ops jsonb := alkhoyool_private.ws_ops(p_ws); cfg jsonb := alkhoyool_private.sales_config(); tz text := alkhoyool_private.ws_tz(p_ws);
  upto timestamptz := least(p_to, p_now); covs text[]; cap tstzmultirange; any_cov tstzmultirange; call_cov tstzmultirange;
  cap_min numeric; range_min numeric; measured boolean; capture jsonb; fm uuid; cm uuid;
  calls jsonb; messages jsonb; stl jsonb; outside jsonb; inv jsonb; overdue jsonb; health jsonb; quality jsonb; outbox jsonb;
  first_call int := (ops->'targets'->>'first_call_minutes')::int;
  notify_min int := (cfg->>'overdue_notify_assignee_minutes')::int; escalate_min int := (cfg->>'overdue_escalate_minutes')::int;
BEGIN
  SELECT id INTO fm FROM public.models WHERE name = 'followups';
  SELECT id INTO cm FROM public.models WHERE name = 'clients';
  covs := ARRAY(SELECT jsonb_array_elements_text(ops->'targets'->'call_answer_coverages'));
  SELECT coalesce(range_agg(tstzrange(w.starts_at, w.ends_at)), '{}'::tstzmultirange) INTO cap FROM alkhoyool_private.lz_capture_windows(p_ws, p_from, upto) w;
  SELECT coalesce(range_agg(tstzrange(w.starts_at, w.ends_at)), '{}'::tstzmultirange) INTO any_cov FROM alkhoyool_private.ws_windows(p_ws, NULL, p_from, p_to) w;
  SELECT coalesce(range_agg(tstzrange(w.starts_at, w.ends_at)), '{}'::tstzmultirange) INTO call_cov FROM alkhoyool_private.ws_windows(p_ws, NULL, p_from, p_to) w
   WHERE w.coverage = ANY (covs);
  SELECT coalesce(sum(extract(epoch FROM upper(r) - lower(r)) / 60), 0) INTO cap_min FROM unnest(cap) r;
  range_min := greatest(extract(epoch FROM upto - p_from) / 60, 0);
  measured := cap_min > 0;
  capture := jsonb_build_object('enabled_now', (ops->'capture'->>'enabled')::boolean, 'since', ops->'capture'->'since',
    'status', CASE WHEN NOT measured THEN 'off' WHEN cap_min + 0.5 < range_min THEN 'partial' ELSE 'full' END,
    'measured_minutes', round(cap_min), 'range_minutes', round(range_min),
    'windows', coalesce((SELECT jsonb_agg(jsonb_build_object('from', lower(r), 'to', upper(r)) ORDER BY lower(r)) FROM unnest(cap) r), '[]'::jsonb));

  -- Inbound calls in covered time (configured coverage kinds), measured time only.
  WITH c AS (
    SELECT x.*, x.arrived_at <@ call_cov AS in_cov,
      lower(coalesce(x.detail->>'status','')) IN ('abandoned','dropped') AS abandoned,
      (x.responded_by IS NOT NULL OR nullif(x.responder_label,'') IS NOT NULL) AS by_person,
      t.data->>'followup_status' AS cb_status
    FROM public.alk_contacts x LEFT JOIN public.records t ON t.id = x.task_id
    WHERE x.workspace_id = p_ws AND x.channel = 'call' AND x.direction = 'inbound' AND x.arrived_at >= p_from AND x.arrived_at < p_to AND x.arrived_at <@ cap
      AND (p_all OR x.responded_by = p_viewer OR x.owner_user_id = p_viewer)),
  k AS (SELECT * FROM c WHERE in_cov)
  SELECT jsonb_build_object('measured', measured,
    'total', (SELECT count(*) FROM k),
    'human_answered', (SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person),
    'missing_evidence', (SELECT count(*) FROM k WHERE outcome = 'answered' AND NOT by_person),
    'missed', (SELECT count(*) FROM k WHERE outcome = 'missed' AND NOT abandoned),
    'abandoned', (SELECT count(*) FROM k WHERE outcome = 'missed' AND abandoned),
    'callbacks_done', (SELECT count(*) FROM k WHERE outcome = 'missed' AND cb_status = 'completed'),
    'callbacks_pending', (SELECT count(*) FROM k WHERE outcome = 'missed' AND task_id IS NOT NULL AND coalesce(cb_status,'open') IN ('open','in_progress')),
    'outside_coverage', (SELECT count(*) FROM c WHERE NOT in_cov),
    'rate_pct', CASE WHEN measured THEN alkhoyool_private.lz_pct((SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person), (SELECT count(*) FROM k)) END,
    'target_pct', (ops->'targets'->>'inbound_answer_rate_pct')::int,
    'coverages', to_jsonb(covs),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'client_id', client_id, 'customer_phone', customer_phone, 'arrived_at', arrived_at,
        'kind', CASE WHEN outcome = 'answered' AND NOT by_person THEN 'missing_evidence' WHEN abandoned THEN 'abandoned' ELSE 'missed' END,
        'callback', CASE WHEN task_id IS NULL THEN NULL WHEN cb_status = 'completed' THEN 'done' WHEN coalesce(cb_status,'open') IN ('open','in_progress') THEN 'pending' ELSE cb_status END,
        'task_id', task_id, 'client_name', (SELECT data->>'client_name' FROM public.records WHERE id = k.client_id)) ORDER BY arrived_at DESC)
      FROM (SELECT * FROM k WHERE outcome = 'missed' OR NOT by_person ORDER BY arrived_at DESC LIMIT 200) k), '[]'::jsonb))
  INTO calls;

  -- Message response: obligations whose oldest message arrived in covered time
  -- in the range (outside-hours backlog has its own card below).
  WITH o AS (
    SELECT x.*, x.status = 'open' AND (x.due_at IS NULL OR x.due_at > p_now) AS running,
      x.status = 'late_open' OR (x.status = 'open' AND x.due_at <= p_now) AS late_now
    FROM public.alk_response_obligations x
    WHERE x.workspace_id = p_ws AND NOT x.outside_hours AND x.first_arrival_at >= p_from AND x.first_arrival_at < p_to AND x.first_arrival_at <@ cap
      AND (p_all OR x.assigned_user_id = p_viewer OR x.responded_by = p_viewer))
  SELECT jsonb_build_object('measured', measured,
    'total', (SELECT count(*) FROM o),
    'on_time', (SELECT count(*) FROM o WHERE status = 'responded' OR (status = 'no_reply_needed' AND late_at IS NULL)),
    'late_responded', (SELECT count(*) FROM o WHERE status = 'late_responded' OR (status = 'no_reply_needed' AND late_at IS NOT NULL)),
    'late_open', (SELECT count(*) FROM o WHERE late_now),
    'open', (SELECT count(*) FROM o WHERE running),
    'no_reply_needed', (SELECT count(*) FROM o WHERE status = 'no_reply_needed'),
    'pct_on_time', CASE WHEN measured THEN alkhoyool_private.lz_pct((SELECT count(*) FROM o WHERE status = 'responded' OR (status = 'no_reply_needed' AND late_at IS NULL)),
      (SELECT count(*) FROM o WHERE NOT running)) END,
    'median_minutes', alkhoyool_private.lz_median(ARRAY(SELECT extract(epoch FROM responded_at - first_arrival_at)::numeric / 60 FROM o
      WHERE status IN ('responded','late_responded') AND responded_at IS NOT NULL)),
    'target_minutes', (ops->'targets'->>'message_response_minutes')::int,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'client_id', client_id, 'customer_phone', customer_phone, 'channel', channel,
        'first_arrival_at', first_arrival_at, 'due_at', due_at, 'responded_at', responded_at, 'status', status,
        'kind', CASE WHEN running THEN 'open' WHEN late_now THEN 'late_open' ELSE 'late_responded' END,
        'minutes', CASE WHEN responded_at IS NOT NULL THEN round(extract(epoch FROM responded_at - first_arrival_at)::numeric / 60, 1) END,
        'assigned', alkhoyool_private.lz_user_name(assigned_user_id), 'client_name', (SELECT data->>'client_name' FROM public.records WHERE id = o2.client_id))
        ORDER BY first_arrival_at DESC)
      FROM (SELECT * FROM o WHERE running OR late_now OR status = 'late_responded' ORDER BY first_arrival_at DESC LIMIT 200) o2), '[]'::jsonb))
  INTO messages;

  -- Speed to lead: new clients created in covered, measured time; the first
  -- human contact is an answered call, a person's WhatsApp reply or the
  -- completed first task with a real conversation outcome.
  WITH arr AS (
    -- Arrival: the record's creation, or the intake event time when earlier
    -- (intake stamps the contact time of the message or call that created it).
    SELECT c.id, c.data, least(c.created_at, (SELECT min(nullif(i.payload->>'at','')::timestamptz) FROM public.alk_sales_interactions i WHERE i.client_id = c.id)) AS arrived_at
    FROM public.records c WHERE c.model_id = cm),
  l AS (
    SELECT c.id, c.arrived_at, c.data->>'client_name' AS client_name,
      alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(c.data->'client_owner')) AS owner_id,
      (SELECT min(v) FROM (
         SELECT min(CASE WHEN x.outcome = 'reply' THEN x.arrived_at ELSE coalesce(x.responded_at, x.arrived_at) END) AS v FROM public.alk_contacts x
          WHERE x.client_id = c.id AND x.arrived_at >= c.arrived_at - interval '10 minutes'
            AND (x.outcome IN ('answered','outbound_answered') OR (x.outcome = 'reply' AND coalesce(x.human, true)))
         UNION ALL
         SELECT min(nullif(t.data->>'actual_datetime','')::timestamptz) FROM public.records t
          WHERE t.model_id = fm AND alkhoyool_private.sales_id(t.data->'client_id') = c.id::text AND t.data->>'followup_status' = 'completed'
            AND t.data->>'sales_event_key' = 'initial:' || c.id::text
            AND coalesce(t.data->>'call_result','') NOT IN ('no_answer','no_response','no_message_sent','invalid_number','duplicate')) z) AS first_contact
    FROM arr c
    WHERE c.arrived_at >= p_from AND c.arrived_at < p_to AND c.arrived_at <@ cap AND c.arrived_at <@ any_cov),
  lv AS (SELECT l.*, greatest(extract(epoch FROM first_contact - arrived_at) / 60, 0)::numeric AS minutes FROM l
    WHERE p_all OR l.owner_id = p_viewer)
  SELECT jsonb_build_object('measured', measured,
    'leads', (SELECT count(*) FROM lv),
    'contacted', (SELECT count(*) FROM lv WHERE first_contact IS NOT NULL),
    'median_minutes', alkhoyool_private.lz_median(ARRAY(SELECT minutes FROM lv WHERE first_contact IS NOT NULL)),
    'within_target', (SELECT count(*) FROM lv WHERE first_contact IS NOT NULL AND minutes <= first_call),
    'over_target', (SELECT count(*) FROM lv WHERE (first_contact IS NOT NULL AND minutes > first_call)
      OR (first_contact IS NULL AND p_now > arrived_at + make_interval(mins => first_call))),
    'target_minutes', first_call,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', id, 'client_name', client_name, 'arrived_at', arrived_at, 'first_contact_at', first_contact,
        'minutes', round(minutes, 1), 'owner', alkhoyool_private.lz_user_name(owner_id)) ORDER BY arrived_at DESC)
      FROM (SELECT * FROM lv WHERE (first_contact IS NOT NULL AND minutes > first_call) OR (first_contact IS NULL AND p_now > arrived_at + make_interval(mins => first_call))
        ORDER BY arrived_at DESC LIMIT 200) lv2), '[]'::jsonb))
  INTO stl;

  -- Outside hours: backlog obligations and outside-hours callbacks vs deadlines.
  WITH o AS (
    SELECT x.* FROM public.alk_response_obligations x
     WHERE x.workspace_id = p_ws AND x.outside_hours AND x.first_arrival_at >= p_from AND x.first_arrival_at < p_to AND x.first_arrival_at <@ cap
       AND (p_all OR x.assigned_user_id = p_viewer OR x.responded_by = p_viewer)),
  cb AS (
    SELECT x.id, x.client_id, x.customer_phone, x.arrived_at, x.task_id, nullif(x.detail->>'callback_due_at','')::timestamptz AS due,
      t.data->>'followup_status' AS st, nullif(t.data->>'actual_datetime','')::timestamptz AS done_at
    FROM public.alk_contacts x LEFT JOIN public.records t ON t.id = x.task_id
    WHERE x.workspace_id = p_ws AND x.channel = 'call' AND x.direction = 'inbound' AND x.outcome = 'missed' AND x.arrived_at >= p_from AND x.arrived_at < p_to
      AND x.arrived_at <@ cap AND NOT (x.arrived_at <@ any_cov) AND (p_all OR x.owner_user_id = p_viewer OR alkhoyool_private.sales_id(t.data->'sales_rep') = p_viewer::text))
  SELECT jsonb_build_object('measured', measured,
    'backlog_total', (SELECT count(*) FROM o),
    'backlog_on_time', (SELECT count(*) FROM o WHERE status IN ('responded','no_reply_needed') AND late_at IS NULL),
    'backlog_late', (SELECT count(*) FROM o WHERE late_at IS NOT NULL OR status = 'late_open' OR (status = 'open' AND due_at <= p_now)),
    'backlog_pending', (SELECT count(*) FROM o WHERE status = 'open' AND (due_at IS NULL OR due_at > p_now)),
    'callbacks_total', (SELECT count(*) FROM cb),
    'callbacks_on_time', (SELECT count(*) FROM cb WHERE st = 'completed' AND (due IS NULL OR done_at <= due)),
    'callbacks_late', (SELECT count(*) FROM cb WHERE (st = 'completed' AND due IS NOT NULL AND done_at > due) OR (coalesce(st,'open') IN ('open','in_progress') AND due IS NOT NULL AND p_now > due)),
    'callbacks_pending', (SELECT count(*) FROM cb WHERE coalesce(st,'open') IN ('open','in_progress') AND (due IS NULL OR p_now <= due)),
    'items', coalesce((SELECT jsonb_agg(i ORDER BY i->>'at' DESC) FROM (
        SELECT jsonb_build_object('kind', 'message', 'id', id, 'client_id', client_id, 'customer_phone', customer_phone, 'at', first_arrival_at, 'due_at', due_at,
          'done_at', responded_at, 'status', status) AS i FROM o WHERE late_at IS NOT NULL OR status IN ('late_open','open')
        UNION ALL
        SELECT jsonb_build_object('kind', 'callback', 'id', id, 'client_id', client_id, 'customer_phone', customer_phone, 'at', arrived_at, 'due_at', due,
          'done_at', done_at, 'status', coalesce(st, 'none'), 'task_id', task_id) FROM cb
        LIMIT 200) z), '[]'::jsonb))
  INTO outside;

  -- The invariant (current state, not the range): active clients without a next action.
  WITH s AS (SELECT * FROM alkhoyool_private.sales_stranded(p_now, interval '0') WHERE p_all OR owner_id = p_viewer)
  SELECT jsonb_build_object('count', (SELECT count(*) FROM s),
    'past_grace', (SELECT count(*) FROM s WHERE quiet_since <= p_now - make_interval(mins => (cfg->>'backstop_grace_minutes')::int)),
    'grace_minutes', (cfg->>'backstop_grace_minutes')::int, 'target', 0,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', s2.client_id, 'client_name', c.data->>'client_name', 'owner', alkhoyool_private.lz_user_name(s2.owner_id),
        'quiet_since', s2.quiet_since) ORDER BY s2.quiet_since)
      FROM (SELECT * FROM s ORDER BY quiet_since LIMIT 200) s2 JOIN public.records c ON c.id = s2.client_id), '[]'::jsonb))
  INTO inv;

  -- Overdue work now, by assignee, age and escalation state.
  WITH t AS (
    SELECT r.id, r.data->>'client_name' AS client_name, nullif(alkhoyool_private.sales_id(r.data->'client_id'),'') AS client_id,
      alkhoyool_private.sales_id(r.data->'followup_type') AS type,
      alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(r.data->'sales_rep')) AS rep, (r.data->>'scheduled_datetime')::timestamptz AS due
    FROM public.records r
    WHERE r.model_id = fm AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
      AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response' AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL
      AND (r.data->>'scheduled_datetime')::timestamptz <= p_now
      AND (p_all OR alkhoyool_private.sales_id(r.data->'sales_rep') = p_viewer::text)),
  te AS (SELECT t.*, extract(epoch FROM p_now - due) / 60 AS age,
      CASE WHEN extract(epoch FROM p_now - due) / 60 >= escalate_min THEN 'escalated' WHEN extract(epoch FROM p_now - due) / 60 >= notify_min THEN 'assignee_notified' ELSE 'new' END AS state,
      EXISTS (SELECT 1 FROM public.alk_escalation_log g WHERE g.dedupe_key IN ('overdue_assignee:' || t.id || ':' || floor(extract(epoch FROM t.due))::bigint,
        'overdue_supervisor:' || t.id || ':' || floor(extract(epoch FROM t.due))::bigint)) AS recorded
    FROM t)
  SELECT jsonb_build_object('count', (SELECT count(*) FROM te), 'escalated', (SELECT count(*) FROM te WHERE state = 'escalated'),
    'assignee_notified', (SELECT count(*) FROM te WHERE state = 'assignee_notified'), 'recorded', (SELECT count(*) FROM te WHERE recorded),
    'notify_minutes', notify_min, 'escalate_minutes', escalate_min,
    'by_assignee', coalesce((SELECT jsonb_agg(jsonb_build_object('user', alkhoyool_private.lz_user_name(rep), 'user_id', rep, 'count', n, 'oldest_minutes', round(oldest),
        'escalated', esc) ORDER BY n DESC)
      FROM (SELECT rep, count(*) AS n, max(age) AS oldest, count(*) FILTER (WHERE state = 'escalated') AS esc FROM te GROUP BY rep) g), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', id, 'client_id', client_id, 'client_name', client_name, 'type', type, 'due_at', due,
        'age_minutes', round(age), 'state', state, 'recorded', recorded, 'assignee', alkhoyool_private.lz_user_name(rep)) ORDER BY due)
      FROM (SELECT * FROM te ORDER BY due LIMIT 200) te2), '[]'::jsonb))
  INTO overdue;

  health := jsonb_build_object(
    'channels', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.channel_key) FROM alkhoyool_private.channel_health(p_now) h), '[]'::jsonb),
    'alerts', CASE WHEN p_all THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'severity', a.severity, 'detail', a.detail, 'created_at', a.created_at)
        ORDER BY a.created_at DESC) FROM (SELECT * FROM public.system_alerts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 50) a), '[]'::jsonb) ELSE '[]'::jsonb END);

  -- Quality: reviews done vs required for weeks starting in the range; open corrections.
  WITH a AS (
    SELECT x.* FROM public.alk_quality_assignments x
     WHERE x.workspace_id = p_ws AND x.week_start >= (p_from AT TIME ZONE tz)::date - 6 AND x.week_start < (p_to AT TIME ZONE tz)::date
       AND (p_all OR x.employee_user_id = p_viewer OR x.reviewer_user_id = p_viewer)),
  rv AS (
    SELECT x.* FROM public.alk_quality_reviews x
     WHERE x.workspace_id = p_ws AND x.status = 'open' AND nullif(btrim(coalesce(x.corrections,'')),'') IS NOT NULL
       AND (p_all OR x.employee_user_id = p_viewer OR x.reviewer_user_id = p_viewer))
  SELECT jsonb_build_object('required', (SELECT count(*) FROM a), 'done', (SELECT count(*) FROM a WHERE review_id IS NOT NULL),
    'open_corrections', (SELECT count(*) FROM rv),
    'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('assignment_id', id, 'employee', alkhoyool_private.lz_user_name(employee_user_id),
        'reviewer', alkhoyool_private.lz_user_name(reviewer_user_id), 'subject_kind', subject_kind, 'subject_at', subject_at, 'client_id', client_id, 'task_id', task_id,
        'week_start', week_start) ORDER BY subject_at) FROM (SELECT * FROM a WHERE review_id IS NULL ORDER BY subject_at LIMIT 200) a2), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('review_id', id, 'employee', alkhoyool_private.lz_user_name(employee_user_id),
        'reviewer', alkhoyool_private.lz_user_name(reviewer_user_id), 'reviewed_at', reviewed_at, 'corrections', corrections, 'subject_kind', subject_kind)
        ORDER BY reviewed_at DESC) FROM (SELECT * FROM rv ORDER BY reviewed_at DESC LIMIT 200) rv2), '[]'::jsonb))
  INTO quality;

  -- Customer-facing messages that would have been sent (held; nothing is sent).
  IF p_all THEN
    SELECT jsonb_build_object('held', count(*) FILTER (WHERE status = 'held_capability_off'), 'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
      'by_kind', coalesce((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*) AS n FROM public.alk_customer_outbox
        WHERE workspace_id = p_ws AND created_at >= p_from AND created_at < p_to AND status = 'held_capability_off' GROUP BY kind) k), '{}'::jsonb),
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'template', template, 'customer_phone', customer_phone, 'client_id', client_id,
          'scheduled_for', scheduled_for, 'created_at', created_at, 'status', status) ORDER BY created_at DESC)
        FROM (SELECT * FROM public.alk_customer_outbox WHERE workspace_id = p_ws AND created_at >= p_from AND created_at < p_to ORDER BY created_at DESC LIMIT 100) b), '[]'::jsonb))
    INTO outbox FROM public.alk_customer_outbox WHERE workspace_id = p_ws AND created_at >= p_from AND created_at < p_to;
  END IF;

  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'now', p_now, 'timezone', tz, 'is_manager', p_all,
    'targets', ops->'targets', 'escalation_mode', ops->'escalation'->>'mode', 'capture', capture,
    'calls', calls, 'messages', messages, 'speed_to_lead', stl, 'outside_hours', outside, 'invariant', inv, 'overdue', overdue,
    'health', health, 'quality', quality, 'outbox', outbox);
END $$;

-- The board RPC: managers (and those who assign work) see everyone's work,
-- everyone else their own. Range at most 93 days.
CREATE FUNCTION public.alk_level_zero_report(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Choose a valid date range'; END IF;
  IF p_to - p_from > interval '93 days' THEN RAISE EXCEPTION 'Choose a range of at most 93 days'; END IF;
  RETURN alkhoyool_private.lz_report(ws, p_from, p_to, me, alkhoyool_private.quality_manager(), now());
END $$;

-- ================================================================ quality reviews
CREATE FUNCTION alkhoyool_private.quality_scores_normalize(p jsonb, p_corrections text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE keys text[] := ARRAY['identified_self_company','answered_question','accurate_information','clear_next_step','accurate_record']; k text; out jsonb := '{}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Score every point of the rubric'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT k = ANY (keys) THEN RAISE EXCEPTION 'Unknown rubric point %', k; END IF;
  END LOOP;
  FOREACH k IN ARRAY keys LOOP
    IF coalesce(p->>k, '') NOT IN ('pass','fail','na') THEN RAISE EXCEPTION 'Score "%" as pass, fail or not applicable', replace(k, '_', ' '); END IF;
    out := out || jsonb_build_object(k, p->>k);
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(out) e WHERE e.value = 'fail') AND nullif(btrim(coalesce(p_corrections,'')),'') IS NULL THEN
    RAISE EXCEPTION 'Write the corrections for every failed point';
  END IF;
  RETURN out;
END $$;

-- Subjects an employee handled in [from, to): answered calls they took, and
-- WhatsApp obligations they answered (or that were assigned to them and
-- answered from the official line). Deterministic pseudo-random sample.
CREATE FUNCTION alkhoyool_private.quality_sample(p_ws uuid, p_employee uuid, p_from timestamptz, p_to timestamptz, p_kind text, p_n int)
RETURNS TABLE (subject_id uuid, subject_at timestamptz, client_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.id, s.at, s.client_id FROM (
    SELECT c.id, c.arrived_at AS at, c.client_id FROM public.alk_contacts c
     WHERE p_kind = 'call' AND c.workspace_id = p_ws AND c.channel = 'call' AND c.outcome IN ('answered','outbound_answered')
       AND c.responded_by = p_employee AND c.arrived_at >= p_from AND c.arrived_at < p_to AND c.client_id IS NOT NULL
    UNION ALL
    SELECT o.id, o.first_arrival_at, o.client_id FROM public.alk_response_obligations o
     WHERE p_kind = 'conversation' AND o.workspace_id = p_ws AND o.channel = 'whatsapp' AND o.status IN ('responded','late_responded')
       AND (o.responded_by = p_employee OR (o.responded_by IS NULL AND o.assigned_user_id = p_employee))
       AND o.first_arrival_at >= p_from AND o.first_arrival_at < p_to AND o.client_id IS NOT NULL) s
  ORDER BY md5(s.id::text || p_from::text) LIMIT greatest(p_n, 0)
$$;

-- Weekly generation (in alk_ops_tick): on settings.quality.weekday, once the
-- first covered window of the day has opened, for every active member holding
-- one of settings.quality.roles: sample this week's calls and conversations
-- and give the employee's supervisor one quality_review task per subject.
-- Idempotent per employee and week (alk_quality_weeks).
CREATE FUNCTION alkhoyool_private.quality_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ops jsonb; q jsonb; tz text; loc timestamp; day0 timestamptz; first_open timestamptz;
  due timestamptz; week date; wfrom timestamptz; emp record; reviewer uuid; s record; aid uuid; task uuid; fm uuid; c jsonb; n_calls int; n_conv int;
  employees int := 0; tasks int := 0;
BEGIN
  IF ws IS NULL THEN RETURN '{}'::jsonb; END IF;
  ops := alkhoyool_private.ws_ops(ws); q := ops->'quality';
  IF NOT coalesce((q->>'enabled')::boolean, true) THEN RETURN jsonb_build_object('skipped', 'disabled'); END IF;
  tz := alkhoyool_private.ws_tz(ws); loc := p_now AT TIME ZONE tz;
  IF extract(dow FROM loc)::int <> (q->>'weekday')::int THEN RETURN jsonb_build_object('skipped', 'not_the_review_day'); END IF;
  day0 := loc::date::timestamp AT TIME ZONE tz;
  SELECT min(w.starts_at), max(w.ends_at) INTO first_open, due FROM alkhoyool_private.ws_windows(ws, NULL, day0, day0 + interval '1 day') w;
  IF first_open IS NULL OR p_now < first_open THEN RETURN jsonb_build_object('skipped', 'before_opening'); END IF;
  week := loc::date - extract(dow FROM loc)::int;
  wfrom := week::timestamp AT TIME ZONE tz;
  SELECT id INTO fm FROM public.models WHERE name = 'followups';
  FOR emp IN SELECT DISTINCT m.user_id FROM public.alk_workspace_members m
      JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id JOIN public.alk_workspace_roles r ON r.id = mr.role_id
      JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.workspace_id = ws AND m.status = 'active' AND r.key IN (SELECT jsonb_array_elements_text(q->'roles'))
       AND NOT EXISTS (SELECT 1 FROM public.alk_quality_weeks qw WHERE qw.workspace_id = ws AND qw.employee_user_id = m.user_id AND qw.week_start = week)
     ORDER BY m.user_id LIMIT 50 LOOP
    reviewer := alkhoyool_private.ws_supervisor(ws, emp.user_id);
    IF reviewer IS NULL OR reviewer = emp.user_id THEN
      INSERT INTO public.alk_quality_weeks VALUES (ws, emp.user_id, week, NULL, p_now, (q->>'calls_per_week')::int, (q->>'conversations_per_week')::int, 0, 0, 'no_supervisor')
      ON CONFLICT DO NOTHING;
      CONTINUE;
    END IF;
    SELECT count(*) FILTER (WHERE k = 'call'), count(*) FILTER (WHERE k = 'conversation') INTO n_calls, n_conv FROM (
      SELECT 'call' AS k FROM alkhoyool_private.quality_sample(ws, emp.user_id, wfrom, p_now, 'call', (q->>'calls_per_week')::int)
      UNION ALL SELECT 'conversation' FROM alkhoyool_private.quality_sample(ws, emp.user_id, wfrom, p_now, 'conversation', (q->>'conversations_per_week')::int)) z;
    INSERT INTO public.alk_quality_weeks VALUES (ws, emp.user_id, week, reviewer, p_now, (q->>'calls_per_week')::int, (q->>'conversations_per_week')::int, n_calls, n_conv, NULL)
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN CONTINUE; END IF;
    employees := employees + 1;
    FOR s IN SELECT 'call' AS kind, x.* FROM alkhoyool_private.quality_sample(ws, emp.user_id, wfrom, p_now, 'call', (q->>'calls_per_week')::int) x
             UNION ALL SELECT 'conversation', x.* FROM alkhoyool_private.quality_sample(ws, emp.user_id, wfrom, p_now, 'conversation', (q->>'conversations_per_week')::int) x LOOP
      aid := NULL;
      INSERT INTO public.alk_quality_assignments(workspace_id, employee_user_id, reviewer_user_id, week_start, subject_kind, subject_id, subject_at, client_id)
      VALUES (ws, emp.user_id, reviewer, week, s.kind, s.subject_id, s.subject_at, s.client_id)
      ON CONFLICT DO NOTHING RETURNING id INTO aid;
      CONTINUE WHEN aid IS NULL;
      SELECT data INTO c FROM public.records WHERE id = s.client_id;
      -- The engine names the reviewer (sales_allocate honours alk.sales_assign_to).
      PERFORM set_config('alk.sales_assign_to', reviewer::text, true);
      PERFORM set_config('alk.sales_assign_rule', 'quality_reviewer', true);
      INSERT INTO public.records(model_id, data) VALUES (fm, jsonb_build_object('client_id', s.client_id, 'client_name', c->>'client_name', 'client_phone', c->>'phone_number',
        'followup_type', jsonb_build_array('quality_review'), 'scheduled_datetime', coalesce(due, p_now), 'followup_status', 'open', 'followup_number', 1,
        'sales_event_key', 'quality:' || aid::text, 'sales_engine', 'alkhoyool-v1', 'level_zero_rule', 'quality_review',
        'quality_assignment_id', aid, 'quality_employee_id', emp.user_id, 'quality_subject_kind', s.kind, 'quality_subject_id', s.subject_id))
      RETURNING id INTO task;
      PERFORM set_config('alk.sales_assign_to', '', true);
      PERFORM set_config('alk.sales_assign_rule', '', true);
      -- An absence cover may have taken it; otherwise make sure the reviewer holds it.
      IF (SELECT alkhoyool_private.sales_id(data->'sales_rep') FROM public.records WHERE id = task) IS DISTINCT FROM reviewer::text
         AND (SELECT data->>'routing_reason' FROM public.records WHERE id = task) IS DISTINCT FROM 'absence_cover' THEN
        PERFORM set_config('alk.sales_reassigning', 'true', true);
        UPDATE public.records SET data = data || jsonb_build_object('sales_rep', reviewer, 'handled_by', reviewer, 'routing_reason', 'quality_reviewer') WHERE id = task;
        PERFORM set_config('alk.sales_reassigning', 'false', true);
      END IF;
      UPDATE public.alk_quality_assignments SET task_id = task WHERE id = aid;
      tasks := tasks + 1;
    END LOOP;
    IF n_calls + n_conv > 0 THEN
      PERFORM alkhoyool_private.lz_notify(reviewer, 'level_zero_quality', 'Quality reviews this week: ' || (n_calls + n_conv),
        'مراجعات الجودة هذا الأسبوع: ' || (n_calls + n_conv),
        n_calls || ' calls and ' || n_conv || ' conversations of ' || coalesce((SELECT name_en FROM public.users WHERE id = emp.user_id), 'a team member') || ' to review.',
        n_calls || ' مكالمات و' || n_conv || ' محادثات لـ' || coalesce((SELECT name_ar FROM public.users WHERE id = emp.user_id), 'أحد الفريق') || ' للمراجعة.',
        '/sales-workspace/overview', 'quality_week:' || emp.user_id || ':' || week, p_now);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('week_start', week, 'employees', employees, 'tasks', tasks);
END $$;

-- Subject details for the review form.
CREATE FUNCTION alkhoyool_private.quality_subject(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.alk_contacts; o public.alk_response_obligations; cl record;
BEGIN
  IF p_kind = 'call' THEN
    SELECT * INTO c FROM public.alk_contacts WHERE id = p_id;
    IF c.id IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO cl FROM public.call_logs WHERE c.source_table = 'call_logs' AND id = alkhoyool_private.lz_uuid(c.source_id);
    RETURN jsonb_build_object('kind', 'call', 'id', c.id, 'at', c.arrived_at, 'direction', c.direction, 'customer_phone', c.customer_phone, 'client_id', c.client_id,
      'agent_name', coalesce(c.responder_label, cl.agent_name), 'duration_seconds', cl.duration_seconds, 'summary', cl.summary, 'has_recording', cl.recording_url IS NOT NULL,
      'call_log_id', cl.id);
  END IF;
  SELECT * INTO o FROM public.alk_response_obligations WHERE id = p_id;
  IF o.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('kind', 'conversation', 'id', o.id, 'at', o.first_arrival_at, 'customer_phone', o.customer_phone, 'client_id', o.client_id,
    'responded_at', o.responded_at, 'status', o.status, 'resolution', o.resolution,
    'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('at', x.arrived_at, 'direction', x.direction, 'text', x.detail->>'text', 'outcome', x.outcome,
        'by', x.responder_label) ORDER BY x.arrived_at)
      FROM (SELECT * FROM public.alk_contacts x WHERE x.workspace_id = o.workspace_id AND x.customer_phone = o.customer_phone AND x.channel = 'whatsapp'
        AND x.arrived_at >= o.first_arrival_at - interval '1 hour' AND x.arrived_at <= coalesce(o.responded_at, o.first_arrival_at) + interval '2 hours'
        ORDER BY x.arrived_at LIMIT 40) x), '[]'::jsonb));
END $$;

-- Assignments to review: the reviewer's own (managers: everyone's), or every
-- assignment of one task.
CREATE FUNCTION public.alk_quality_queue(p_task uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); mgr boolean := alkhoyool_private.quality_manager();
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('is_manager', mgr, 'items', coalesce((SELECT jsonb_agg(jsonb_build_object('assignment_id', a.id, 'week_start', a.week_start,
      'employee', alkhoyool_private.lz_user_name(a.employee_user_id), 'reviewer', alkhoyool_private.lz_user_name(a.reviewer_user_id),
      'subject_kind', a.subject_kind, 'subject_id', a.subject_id, 'subject_at', a.subject_at, 'client_id', a.client_id,
      'client_name', (SELECT data->>'client_name' FROM public.records WHERE id = a.client_id), 'task_id', a.task_id,
      'subject', alkhoyool_private.quality_subject(a.subject_kind, a.subject_id),
      'review', (SELECT to_jsonb(r) FROM public.alk_quality_reviews r WHERE r.id = a.review_id)) ORDER BY a.subject_at)
    FROM public.alk_quality_assignments a
    WHERE (mgr OR a.reviewer_user_id = me) AND CASE WHEN p_task IS NULL THEN a.review_id IS NULL ELSE a.task_id = p_task END), '[]'::jsonb));
END $$;

-- Record a review for an assignment. The reviewer's scores are the result
-- (ai_flags are hints only). When every assignment of the task is reviewed,
-- the quality_review task is completed. The employee is told in-app.
CREATE FUNCTION public.alk_quality_review_save(p_assignment uuid, p_scores jsonb, p_corrections text DEFAULT NULL, p_ai_flags jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); a public.alk_quality_assignments; s jsonb; corr text := nullif(btrim(coalesce(p_corrections,'')),''); rid uuid;
  fails int; t public.records;
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM public.alk_quality_assignments WHERE id = p_assignment FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Unknown review' USING ERRCODE = 'P0002'; END IF;
  IF NOT (a.reviewer_user_id = me OR alkhoyool_private.quality_manager()) THEN RAISE EXCEPTION 'Only the reviewer or a manager can record this review' USING ERRCODE = '42501'; END IF;
  IF a.employee_user_id = me THEN RAISE EXCEPTION 'You cannot review your own work' USING ERRCODE = '42501'; END IF;
  IF a.review_id IS NOT NULL THEN RAISE EXCEPTION 'This call or conversation has already been reviewed'; END IF;
  IF char_length(coalesce(corr,'')) > 2000 THEN RAISE EXCEPTION 'The corrections are too long'; END IF;
  IF p_ai_flags IS NOT NULL AND jsonb_typeof(p_ai_flags) NOT IN ('object','array') THEN RAISE EXCEPTION 'Invalid assistant flags'; END IF;
  s := alkhoyool_private.quality_scores_normalize(p_scores, corr);
  INSERT INTO public.alk_quality_reviews(workspace_id, employee_user_id, reviewer_user_id, subject_kind, subject_id, assignment_id, client_id, scores, corrections, ai_flags)
  VALUES (a.workspace_id, a.employee_user_id, me, a.subject_kind, a.subject_id, a.id, a.client_id, s, corr, p_ai_flags) RETURNING id INTO rid;
  UPDATE public.alk_quality_assignments SET review_id = rid WHERE id = a.id;
  SELECT count(*) INTO fails FROM jsonb_each_text(s) e WHERE e.value = 'fail';
  IF a.task_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_quality_assignments x WHERE x.task_id = a.task_id AND x.review_id IS NULL) THEN
    SELECT * INTO t FROM public.records WHERE id = a.task_id FOR UPDATE;
    IF coalesce(t.data->>'followup_status','open') IN ('open','in_progress') THEN
      UPDATE public.records SET data = data || jsonb_build_object('followup_status', 'completed', 'call_result', 'review_completed', 'actual_datetime', now(),
        'completed_by_user', me, 'quality_review_id', rid,
        'outcome_notes', CASE WHEN fails = 0 THEN 'Quality review recorded: no failed points.' ELSE 'Quality review recorded: ' || fails || ' failed point(s); corrections sent to the employee.' END)
       WHERE id = a.task_id;
    END IF;
  END IF;
  PERFORM alkhoyool_private.lz_notify(a.employee_user_id, 'level_zero_quality_review',
    CASE WHEN fails = 0 THEN 'Quality review: all points passed' ELSE 'Quality review: ' || fails || ' correction(s) to read' END,
    CASE WHEN fails = 0 THEN 'مراجعة الجودة: كل النقاط مستوفاة' ELSE 'مراجعة الجودة: ' || fails || ' تصحيحات للاطلاع' END,
    left(coalesce(corr, ''), 300), left(coalesce(corr, ''), 300), '/sales-workspace/work-queue', 'quality_review:' || rid, now());
  RETURN (SELECT to_jsonb(r) FROM public.alk_quality_reviews r WHERE r.id = rid);
END $$;

-- The employee's own reviews (My Work) and acknowledging a correction.
CREATE FUNCTION public.alk_quality_my_reviews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor();
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reviewed_at', r.reviewed_at, 'subject_kind', r.subject_kind, 'client_id', r.client_id,
      'client_name', (SELECT data->>'client_name' FROM public.records WHERE id = r.client_id), 'scores', r.scores, 'corrections', r.corrections,
      'status', r.status, 'acknowledged_at', r.acknowledged_at, 'reviewer', alkhoyool_private.lz_user_name(r.reviewer_user_id)) ORDER BY (r.status = 'open') DESC, r.reviewed_at DESC)
    FROM (SELECT * FROM public.alk_quality_reviews WHERE employee_user_id = me AND (status = 'open' OR reviewed_at > now() - interval '30 days') ORDER BY reviewed_at DESC LIMIT 50) r), '[]'::jsonb);
END $$;

CREATE FUNCTION public.alk_quality_review_acknowledge(p_review uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); r public.alk_quality_reviews;
BEGIN
  SELECT * INTO r FROM public.alk_quality_reviews WHERE id = p_review FOR UPDATE;
  IF r.id IS NULL OR me IS NULL OR r.employee_user_id <> me THEN RAISE EXCEPTION 'Only the reviewed employee can acknowledge this review' USING ERRCODE = '42501'; END IF;
  IF r.status = 'open' THEN
    UPDATE public.alk_quality_reviews SET status = 'acknowledged', acknowledged_at = now() WHERE id = r.id RETURNING * INTO r;
  END IF;
  RETURN to_jsonb(r);
END $$;

-- ================================================================ daily digest
-- Once per day, after the first covered window opens: yesterday's numbers
-- to the supervisor (in-app). A report, not an escalation: created in both
-- escalation modes. A day without coverage sends nothing.
CREATE FUNCTION alkhoyool_private.lz_digest_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ops jsonb; tz text; today date; day0 timestamptz; first_open timestamptz; sup uuid; key text; r jsonb;
  en text; ar text; nd_en text := 'No data — capture off'; nd_ar text := 'لا توجد بيانات — التسجيل متوقف';
  f_rate text; f_msg text; f_stl text;
BEGIN
  IF ws IS NULL THEN RETURN '{}'::jsonb; END IF;
  ops := alkhoyool_private.ws_ops(ws);
  IF NOT coalesce((ops->'digest'->>'daily_enabled')::boolean, true) THEN RETURN jsonb_build_object('skipped', 'disabled'); END IF;
  tz := alkhoyool_private.ws_tz(ws); today := (p_now AT TIME ZONE tz)::date; day0 := today::timestamp AT TIME ZONE tz;
  SELECT min(w.starts_at) INTO first_open FROM alkhoyool_private.ws_windows(ws, NULL, day0, day0 + interval '1 day') w;
  IF first_open IS NULL OR p_now < first_open THEN RETURN jsonb_build_object('skipped', 'before_opening'); END IF;
  sup := alkhoyool_private.ws_supervisor(ws, NULL);
  IF sup IS NULL THEN RETURN jsonb_build_object('skipped', 'no_supervisor'); END IF;
  key := 'level_zero_daily_digest:' || ws || ':' || (today - 1);
  IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key = key) THEN RETURN jsonb_build_object('skipped', 'already_sent'); END IF;
  r := alkhoyool_private.lz_report(ws, (today - 1)::timestamp AT TIME ZONE tz, day0, NULL, true, p_now);
  f_rate := CASE WHEN NOT (r->'calls'->>'measured')::boolean THEN NULL WHEN r->'calls'->>'rate_pct' IS NULL THEN '—' ELSE (r->'calls'->>'rate_pct') || '%' END;
  f_msg := CASE WHEN NOT (r->'messages'->>'measured')::boolean THEN NULL WHEN r->'messages'->>'pct_on_time' IS NULL THEN '—' ELSE (r->'messages'->>'pct_on_time') || '%' END;
  f_stl := CASE WHEN NOT (r->'speed_to_lead'->>'measured')::boolean THEN NULL WHEN r->'speed_to_lead'->>'median_minutes' IS NULL THEN '—' ELSE (r->'speed_to_lead'->>'median_minutes') END;
  en := 'Answer rate: ' || coalesce(f_rate, nd_en) || ' (target ' || (r->'calls'->>'target_pct') || '%). Replies on time: ' || coalesce(f_msg, nd_en)
    || '. Speed to lead (median min): ' || coalesce(f_stl, nd_en) || '. Clients without a next action: ' || (r->'invariant'->>'count')
    || '. Overdue tasks: ' || (r->'overdue'->>'count') || '. Quality reviews: ' || (r->'quality'->>'done') || '/' || (r->'quality'->>'required') || '.';
  ar := 'نسبة الرد: ' || coalesce(f_rate, nd_ar) || ' (المستهدف ' || (r->'calls'->>'target_pct') || '٪). الردود في الوقت: ' || coalesce(f_msg, nd_ar)
    || '. سرعة التواصل مع العميل الجديد (الوسيط بالدقائق): ' || coalesce(f_stl, nd_ar) || '. عملاء بلا إجراء تالٍ: ' || (r->'invariant'->>'count')
    || '. مهام متأخرة: ' || (r->'overdue'->>'count') || '. مراجعات الجودة: ' || (r->'quality'->>'done') || '/' || (r->'quality'->>'required') || '.';
  PERFORM alkhoyool_private.lz_notify(sup, 'level_zero_daily_digest', 'Level Zero yesterday (' || (today - 1) || ')', 'المستوى صفر أمس (' || (today - 1) || ')',
    en, ar, '/sales-workspace/overview', key, p_now);
  RETURN jsonb_build_object('sent', true, 'day', today - 1);
END $$;

-- ================================================================ ops tick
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
  BEGIN
    result := result || jsonb_build_object('quality', alkhoyool_private.quality_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('quality_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'quality', 'error', SQLERRM));
  END;
  BEGIN
    result := result || jsonb_build_object('digest', alkhoyool_private.lz_digest_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object('digest_error', SQLERRM);
    PERFORM alkhoyool_private.lz_alert('level_zero_tick_failed', 'error', jsonb_build_object('step', 'digest', 'error', SQLERRM));
  END;
  RETURN result;
END $$;

-- ================================================================ go-live readiness
-- What switching on would touch, for the manager (Phase 7 checklist).
CREATE FUNCTION public.alk_level_zero_readiness() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ops jsonb; cfg jsonb := alkhoyool_private.sales_config(); tz text; fm uuid;
  stranded int; overdue_a int; overdue_s int; assignees int; cron_installed boolean; job jsonb; shifts jsonb; closures jsonb; held jsonb; per_tick int;
BEGIN
  IF NOT alkhoyool_private.sales_manager() THEN RAISE EXCEPTION 'Sales manager access required' USING ERRCODE = '42501'; END IF;
  ops := alkhoyool_private.ws_ops(ws); tz := alkhoyool_private.ws_tz(ws);
  SELECT id INTO fm FROM public.models WHERE name = 'followups';
  SELECT count(*) INTO stranded FROM alkhoyool_private.sales_stranded(now(), make_interval(mins => (cfg->>'backstop_grace_minutes')::int));
  per_tick := (cfg->>'backstop_max_per_tick')::int;
  SELECT count(*) FILTER (WHERE due + make_interval(mins => (cfg->>'overdue_notify_assignee_minutes')::int) <= now()),
         count(*) FILTER (WHERE due + make_interval(mins => (cfg->>'overdue_escalate_minutes')::int) <= now()), count(DISTINCT rep)
    INTO overdue_a, overdue_s, assignees
    FROM (SELECT (r.data->>'scheduled_datetime')::timestamptz AS due, alkhoyool_private.sales_id(r.data->'sales_rep') AS rep FROM public.records r
           WHERE r.model_id = fm AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
             AND coalesce(r.data->>'whatsapp_state','') <> 'message_sent_waiting_response' AND nullif(r.data->>'scheduled_datetime','') IS NOT NULL) x;
  shifts := coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name_en', s.name_en, 'name_ar', s.name_ar, 'coverage', s.coverage,
      'primaries', (SELECT count(*) FROM public.alk_shift_members m WHERE m.shift_id = s.id AND m.level = 'primary'),
      'members', (SELECT count(*) FROM public.alk_shift_members m WHERE m.shift_id = s.id)) ORDER BY s.sort, s.name_en)
    FROM public.alk_shifts s WHERE s.workspace_id = ws AND s.active), '[]'::jsonb);
  closures := coalesce((SELECT jsonb_agg(jsonb_build_object('label', c.label, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'coverage', c.coverage) ORDER BY c.starts_on)
    FROM (SELECT * FROM public.alk_workspace_closures WHERE workspace_id = ws AND ends_on >= (now() AT TIME ZONE tz)::date ORDER BY starts_on LIMIT 10) c), '[]'::jsonb);
  held := coalesce((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*) AS n FROM public.alk_customer_outbox
    WHERE workspace_id = ws AND status = 'held_capability_off' GROUP BY kind) k), '{}'::jsonb);
  cron_installed := to_regclass('cron.job') IS NOT NULL;
  IF cron_installed THEN
    BEGIN
      EXECUTE 'SELECT jsonb_build_object(''schedule'', schedule, ''active'', active) FROM cron.job WHERE jobname = $1 LIMIT 1' INTO job USING 'alk-ops-tick';
    EXCEPTION WHEN OTHERS THEN job := jsonb_build_object('error', SQLERRM);
    END;
  END IF;
  RETURN jsonb_build_object('now', now(), 'timezone', tz,
    'capture', ops->'capture', 'escalation_mode', ops->'escalation'->>'mode', 'quality', ops->'quality', 'digest', ops->'digest',
    'tick', jsonb_build_object('pg_cron_installed', cron_installed, 'scheduled', job IS NOT NULL AND NOT job ? 'error', 'job', job),
    'backstop', jsonb_build_object('enabled', (cfg->>'backstop_enabled')::boolean, 'clients', stranded, 'per_tick', per_tick,
      'minutes_to_clear', CASE WHEN stranded = 0 THEN 0 ELSE ceil(stranded::numeric / per_tick) END, 'grace_minutes', (cfg->>'backstop_grace_minutes')::int),
    'overdue', jsonb_build_object('enabled', (cfg->>'overdue_notify_enabled')::boolean, 'would_notify_assignee', overdue_a, 'would_escalate', overdue_s,
      'assignees', assignees, 'per_tick', (cfg->>'overdue_max_per_tick')::int),
    'shifts', shifts,
    'shifts_without_primary', (SELECT count(*) FROM jsonb_array_elements(shifts) s WHERE (s->>'primaries')::int = 0),
    'closures', closures, 'held_outbox', held,
    'held_outbox_total', (SELECT coalesce(sum(value::int), 0) FROM jsonb_each_text(held)),
    'escalations_logged', (SELECT count(*) FROM public.alk_escalation_log WHERE workspace_id = ws AND mode = 'log_only'));
END $$;

-- Go-live switches in one place (escalation mode in the workspace settings;
-- backstop and overdue notices in the sales timings). Manager only; audited.
CREATE FUNCTION public.alk_level_zero_switches_save(p_switches jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); k text; cfg jsonb; esc jsonb;
BEGIN
  PERFORM alkhoyool_private.require(ws, 'workspace.settings.manage');
  IF p_switches IS NULL OR jsonb_typeof(p_switches) <> 'object' THEN RAISE EXCEPTION 'Choose the switches to change'; END IF;
  FOR k IN SELECT jsonb_object_keys(p_switches) LOOP
    IF k NOT IN ('escalation_mode','backstop_enabled','overdue_notify_enabled') THEN RAISE EXCEPTION 'Unknown switch %', k; END IF;
  END LOOP;
  IF p_switches ? 'escalation_mode' THEN
    esc := (alkhoyool_private.ws_ops(ws)->'escalation') || jsonb_build_object('mode', p_switches->>'escalation_mode');
    UPDATE public.alk_workspaces SET settings = settings || alkhoyool_private.ops_settings_normalize(ws, jsonb_build_object('escalation', esc)), updated_at = now() WHERE id = ws;
  END IF;
  IF p_switches ?| ARRAY['backstop_enabled','overdue_notify_enabled'] THEN
    cfg := alkhoyool_private.sales_config();
    IF p_switches ? 'backstop_enabled' THEN cfg := cfg || jsonb_build_object('backstop_enabled', p_switches->'backstop_enabled'); END IF;
    IF p_switches ? 'overdue_notify_enabled' THEN cfg := cfg || jsonb_build_object('overdue_notify_enabled', p_switches->'overdue_notify_enabled'); END IF;
    UPDATE public.alk_sales_policy SET config = alkhoyool_private.sales_policy_normalize(cfg) WHERE id;
  END IF;
  INSERT INTO public.alk_access_audit(workspace_id, actor_user_id, action, payload)
  VALUES (ws, alkhoyool_private.app_user_id(), 'level_zero_switches_save', p_switches);
  RETURN public.alk_level_zero_readiness();
END $$;

-- ================================================================ reservations: agents' own clients
-- Agents may draft (and prepare: mark sent, attach the signed form or payment
-- evidence, set the payment method) a reservation for a client they own.
-- Confirm, cancel, refunds, blocks and every other action stay with holders
-- of reservations.manage / reservations.confirm.
CREATE FUNCTION alkhoyool_private.inventory_own_client(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$ SELECT coalesce(alkhoyool_private.sales_member() AND alkhoyool_private.sales_actor() IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.records c JOIN public.models m ON m.id = c.model_id
   WHERE c.id = p_client AND m.name = 'clients' AND alkhoyool_private.sales_id(c.data->'client_owner') = alkhoyool_private.sales_actor()::text), false) $$;

CREATE FUNCTION alkhoyool_private.inventory_own_draft(p_action text, p_unit uuid, p_transaction uuid, p_payload jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); tx public.records; client uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('draft_reservation','mark_reservation_sent','attach_reservation_file','set_payment_method') OR me IS NULL THEN RETURN false; END IF;
  IF p_transaction IS NOT NULL THEN
    SELECT * INTO tx FROM public.records WHERE id = p_transaction AND model_id = (SELECT id FROM public.models WHERE name = 'reservations');
    IF tx.id IS NULL OR alkhoyool_private.inventory_id(tx.data->'sales_rep') IS DISTINCT FROM me THEN RETURN false; END IF;
    client := alkhoyool_private.inventory_id(tx.data->'client_id');
    IF p_action = 'draft_reservation' AND alkhoyool_private.inventory_id(p_payload->'client_id') IS DISTINCT FROM client THEN RETURN false; END IF;
  ELSE
    IF p_action <> 'draft_reservation' THEN RETURN false; END IF;
    client := alkhoyool_private.inventory_id(p_payload->'client_id');
  END IF;
  IF p_action = 'draft_reservation' AND nullif(p_payload->>'sales_rep','') IS DISTINCT FROM me::text THEN RETURN false; END IF;
  RETURN alkhoyool_private.inventory_own_client(client);
END $$;

-- Widen the entry checks in place (the latest bodies are kept; only the
-- guard line changes, as 20261008150000 did).
DO $widen$
DECLARE d text; old_guard text; new_guard text;
BEGIN
  -- inventory_action (body from 20261010023419).
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'inventory_action';
  old_guard := 'IF NOT (alkhoyool_private.is_foundation_administrator() OR (p_action=''settings''';
  IF position(old_guard IN d) = 0 THEN RAISE EXCEPTION 'Entry check not found in inventory_action'; END IF;
  EXECUTE replace(d, old_guard, 'IF NOT (alkhoyool_private.inventory_own_draft(p_action,p_unit,p_transaction,p_payload) OR alkhoyool_private.is_foundation_administrator() OR (p_action=''settings''');
  -- reservation_document (generation from the reservation tool).
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'reservation_document';
  old_guard := 'IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has(''sales'',''reservations.manage'')) THEN';
  IF position(old_guard IN d) = 0 THEN RAISE EXCEPTION 'Entry check not found in reservation_document'; END IF;
  EXECUTE replace(d, old_guard, 'IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has(''sales'',''reservations.manage'') OR alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id(p_payload->''client_id''))) THEN');
  -- inventory_attach_document (preserving the generated PDF).
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'inventory_attach_document';
  IF position(old_guard IN d) = 0 THEN RAISE EXCEPTION 'Entry check not found in inventory_attach_document'; END IF;
  EXECUTE replace(d, old_guard, 'IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has(''sales'',''reservations.manage'') OR alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id((SELECT doc.snapshot->''client_id'' FROM public.alkhoyool_inventory_documents doc WHERE doc.id=p_document)))) THEN');
END $widen$;

-- The generated document, for callers who may not read the whole inventory
-- snapshot (an agent drafting for an own client).
CREATE FUNCTION public.alkhoyool_reservation_document_read(p_document uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE d public.alkhoyool_inventory_documents;
BEGIN
  SELECT * INTO d FROM public.alkhoyool_inventory_documents WHERE id = p_document;
  IF d.id IS NULL OR NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage')
      OR alkhoyool_private.inventory_own_client(alkhoyool_private.inventory_id(d.snapshot->'client_id'))) THEN
    RAISE EXCEPTION 'Reservation document not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN to_jsonb(d);
END $$;

-- ================================================================ record_save (foundation)
-- The latest body (20261005161532, administrator check added by
-- 20261005163030). The administrator check now also accepts the checked
-- inventory action (alkhoyool.inventory_action = on, set only inside
-- alkhoyool_private.inventory_action after its own permission check) for
-- the transaction models it writes, so a Sales manager who is not a system
-- owner can draft reservations and offers. Every other caller and model
-- behaves exactly as before.
CREATE OR REPLACE FUNCTION alkhoyool_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO pg_catalog, public, extensions, pg_temp
AS $function$
DECLARE v_model record; v_table text; v_existing_version int; v_user uuid; v_headers jsonb; v_claims jsonb; v_session text; v_block_mode text;
BEGIN
  IF NOT (alkhoyool_private.is_foundation_administrator()
      OR (current_setting('alkhoyool.inventory_action', true) = 'on'
          AND EXISTS (SELECT 1 FROM public.models m WHERE m.id = p_model_id AND m.name IN ('offer_prices','reservations','followups')))) THEN
    RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501';
  END IF;
  BEGIN v_claims := nullif(current_setting('request.jwt.claims', true),'')::jsonb; EXCEPTION WHEN others THEN v_claims := NULL; END;
  v_session := v_claims->>'session_id';
  IF v_session IS NOT NULL THEN
    SELECT s.mode INTO v_block_mode FROM public.session_save_blocks s WHERE s.session_id = v_session AND s.blocked_until > now();
    IF FOUND THEN
      IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
      RAISE EXCEPTION 'conflict_storm_blocked: this session is rate-limited after repeated version conflicts'
        USING ERRCODE='WS429', HINT='reload the page to continue';
    END IF;
  END IF;
  v_block_mode := NULL;
  SELECT b.mode INTO v_block_mode FROM public.record_save_blocks b WHERE b.record_id = p_id AND b.blocked_until > now();
  IF FOUND THEN
    IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
    IF v_block_mode IS DISTINCT FROM 'noop_stale' THEN
      RAISE EXCEPTION 'conflict_storm_blocked: saves to record % are temporarily blocked after a retry storm', p_id
        USING ERRCODE='WS409', HINT='reload the record; the block clears automatically';
    END IF;
  END IF;
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'model % not found', p_model_id; END IF;
  IF v_model.is_hardcoded THEN
    v_table := public.freeze_safe_ident(v_model.name);
    EXECUTE format('INSERT INTO public.%I (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', v_table) USING p_id;
    PERFORM public.freeze_apply_row(p_model_id, p_id, p_data, p_created_by, p_expected_version);
  ELSE
    IF p_expected_version IS NOT NULL THEN
      SELECT version INTO v_existing_version FROM records WHERE id = p_id FOR UPDATE;
      IF FOUND AND v_existing_version <> p_expected_version THEN
        IF v_block_mode = 'noop_stale' THEN
          RETURN p_id;
        END IF;
        v_user := auth.uid();
        BEGIN v_headers := nullif(current_setting('request.headers', true),'')::jsonb; EXCEPTION WHEN others THEN v_headers := NULL; END;
        RAISE LOG 'record_save_conflict v2 record=% model=% user=% session=% role=% tab=% build=% expected=% current=% ip=% client=% referer=% path=% ua=%',
          p_id, p_model_id, v_user, v_session, v_claims->>'role', v_headers->>'x-wassel-tab', v_headers->>'x-wassel-build',
          p_expected_version, v_existing_version, coalesce(v_headers->>'x-forwarded-for',v_headers->>'x-real-ip',v_headers->>'cf-connecting-ip'),
          v_headers->>'x-client-info', v_headers->>'referer', current_setting('request.path', true), v_headers->>'user-agent';
        RAISE EXCEPTION 'version_mismatch: record was edited by another user (loaded v%, current v%) [record=% model=% user=% session=% role=%]',
          p_expected_version, v_existing_version, p_id, p_model_id, v_user, v_session, v_claims->>'role'
          USING ERRCODE='WS409', HINT='reload the record to see latest changes';
      END IF;
    END IF;
    INSERT INTO records (id, model_id, data, created_by_user_id) VALUES (p_id, p_model_id, p_data, p_created_by)
    ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data,
      created_by_user_id = COALESCE(records.created_by_user_id, EXCLUDED.created_by_user_id), updated_at = now();
  END IF;
  RETURN p_id;
END;
$function$;

-- ================================================================ switch to cash
-- A financing problem resolved with "switch to cash" sets the client's open
-- reservation (draft or confirmed, latest first) to payment_method cash. The
-- catalog variant already creates the ownership-transfer checkpoint.
CREATE FUNCTION alkhoyool_private.sales_switch_to_cash() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE cid text; rm uuid; tx public.records; actor uuid := alkhoyool_private.sales_actor();
BEGIN
  IF (SELECT name FROM public.models WHERE id = NEW.model_id) <> 'followups' THEN RETURN NULL; END IF;
  cid := nullif(alkhoyool_private.sales_id(NEW.data->'client_id'),'');
  SELECT id INTO rm FROM public.models WHERE name = 'reservations';
  IF cid IS NULL OR rm IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO tx FROM public.records r WHERE r.model_id = rm AND alkhoyool_private.sales_id(r.data->'client_id') = cid
     AND r.data->>'reservation_status' IN ('draft','confirmed') ORDER BY r.created_at DESC LIMIT 1 FOR UPDATE;
  IF tx.id IS NULL OR tx.data->>'payment_method' = 'cash' THEN RETURN NULL; END IF;
  PERFORM set_config('alkhoyool.inventory_action', 'on', true);
  UPDATE public.records SET data = data || jsonb_build_object('payment_method', 'cash', 'payment_method_previous', tx.data->'payment_method',
      'payment_method_changed_at', now(), 'payment_method_rule', 'financing_next_step:switch_to_cash', 'payment_method_followup_id', NEW.id),
    updated_at = now(), version = version + 1 WHERE id = tx.id;
  PERFORM set_config('alkhoyool.inventory_action', 'off', true);
  IF alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(tx.data->'unit_id')) IS NOT NULL THEN
    INSERT INTO public.alkhoyool_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id, details)
    VALUES (alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(tx.data->'unit_id')), tx.id, 'set_payment_method', tx.data->>'reservation_status', tx.data->>'reservation_status',
      (SELECT id FROM public.users WHERE id = actor), jsonb_build_object('payment_method', 'cash', 'rule', 'financing_next_step:switch_to_cash', 'followup_id', NEW.id));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_switch_to_cash AFTER UPDATE ON public.records FOR EACH ROW
  WHEN (NEW.data->>'financing_next_step' = 'switch_to_cash' AND NEW.data->>'followup_status' = 'completed' AND OLD.data->>'followup_status' IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION alkhoyool_private.sales_switch_to_cash();

-- ================================================================ grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'alkhoyool_private.lz_escalation_kinds()', 'alkhoyool_private.capture_log_settings()', 'alkhoyool_private.lz_capture_windows(uuid,timestamptz,timestamptz)',
    'alkhoyool_private.lz_median(numeric[])', 'alkhoyool_private.lz_pct(numeric,numeric)', 'alkhoyool_private.lz_user_name(uuid)',
    'alkhoyool_private.lz_report(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)', 'alkhoyool_private.quality_scores_normalize(jsonb,text)',
    'alkhoyool_private.quality_sample(uuid,uuid,timestamptz,timestamptz,text,integer)', 'alkhoyool_private.quality_tick(timestamptz)',
    'alkhoyool_private.quality_subject(text,uuid)', 'alkhoyool_private.lz_digest_tick(timestamptz)', 'alkhoyool_private.sales_switch_to_cash()',
    'alkhoyool_private.quality_manager()', 'alkhoyool_private.inventory_own_client(uuid)', 'alkhoyool_private.inventory_own_draft(text,uuid,uuid,jsonb)',
    'public.alk_level_zero_report(timestamptz,timestamptz)', 'public.alk_quality_queue(uuid)', 'public.alk_quality_review_save(uuid,jsonb,text,jsonb)',
    'public.alk_quality_my_reviews()', 'public.alk_quality_review_acknowledge(uuid)', 'public.alk_level_zero_readiness()',
    'public.alk_level_zero_switches_save(jsonb)', 'public.alkhoyool_reservation_document_read(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- RLS predicates, entry checks evaluated as the caller, and the people-facing RPCs.
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.quality_manager()', 'alkhoyool_private.inventory_own_client(uuid)', 'alkhoyool_private.inventory_own_draft(text,uuid,uuid,jsonb)',
    'public.alk_level_zero_report(timestamptz,timestamptz)', 'public.alk_quality_queue(uuid)', 'public.alk_quality_review_save(uuid,jsonb,text,jsonb)',
    'public.alk_quality_my_reviews()', 'public.alk_quality_review_acknowledge(uuid)', 'public.alk_level_zero_readiness()',
    'public.alk_level_zero_switches_save(jsonb)', 'public.alkhoyool_reservation_document_read(uuid)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.quality_tick(timestamptz)', 'alkhoyool_private.lz_digest_tick(timestamptz)',
    'alkhoyool_private.lz_report(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;
REVOKE ALL ON FUNCTION public.alk_ops_tick(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_ops_tick(timestamptz) TO service_role;

-- ================================================================ store the new defaults
UPDATE public.alk_sales_policy SET config = alkhoyool_private.sales_policy_normalize(config) WHERE id;
DO $settings$
DECLARE w record;
BEGIN
  FOR w IN SELECT id FROM public.alk_workspaces WHERE kind = 'sales' AND settings ? 'targets' LOOP
    BEGIN
      UPDATE public.alk_workspaces SET settings = settings || alkhoyool_private.ws_ops(w.id), updated_at = now() WHERE id = w.id;
    EXCEPTION WHEN OTHERS THEN NULL; -- stored settings invalid: the screen flags it; nothing else changes
    END;
  END LOOP;
END $settings$;

NOTIFY pgrst, 'reload schema';
COMMIT;
