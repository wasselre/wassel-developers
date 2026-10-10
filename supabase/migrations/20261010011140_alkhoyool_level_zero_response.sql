-- Level Zero, phases 1 and 2: capture every contact, watch connection health,
-- and hold someone responsible for answering every customer message.
-- * alk_contacts logs every WhatsApp (ManyChat mirror) and call (call_logs)
--   contact, linked to the client through the existing sales intake rules.
-- * alk_response_obligations: one open obligation per (company line, customer);
--   the oldest unanswered message sets the deadline, which is counted in
--   covered time from the workspace's shifts and targets (Phase 0 settings).
--   Only a person's reply or an answered call satisfies it.
-- * Missed inbound calls get a callback task; outside coverage it is due after
--   the next opening.
-- * alk_ops_tick (still NOT scheduled) reassigns at shift changes, warns the
--   backup, marks late work, notifies the supervisor and raises/resolves
--   connection-health alerts. Notifications are in-app rows only.
-- Nothing is activated: capture stays off until settings.capture.enabled is
-- set in a reviewed change, and customer-facing messages (the outside-hours
-- acknowledgement) are only ever written to alk_customer_outbox as held rows.
-- No hours, timezone, delays, people or role names are hard-coded: everything
-- reads alk_workspaces.settings, shifts and the coverage functions.
-- See docs/level-zero.md.
BEGIN;

-- ---------------------------------------------------------------- settings
-- Phase 0 normalization plus outside_hours.ack_template, health.stale_minutes
-- and capture {enabled, since}. A payload without health/capture keeps the
-- stored values, so a settings screen that does not know them never resets
-- the capture switch.
CREATE OR REPLACE FUNCTION alkhoyool_private.ops_settings_normalize(p_ws uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  tz text := coalesce(nullif(p->>'timezone',''), 'Asia/Riyadh');
  t jsonb := coalesce(p->'targets', '{}'::jsonb);
  e jsonb := coalesce(p->'escalation', '{}'::jsonb);
  o jsonb := coalesce(p->'outside_hours', '{}'::jsonb);
  stored jsonb := coalesce((SELECT w.settings FROM public.alk_workspaces w WHERE w.id = p_ws), '{}'::jsonb);
  h jsonb; cap jsonb;
  k text; v numeric; out_t jsonb := '{}'::jsonb; out_e jsonb; out_o jsonb; out_h jsonb; out_c jsonb; realtime jsonb; cov jsonb; since timestamptz;
  -- key, min, max, default
  limits jsonb := '{"message_response_minutes":[1,240,5],"first_call_minutes":[1,240,5],"missed_call_callback_minutes":[1,240,5],
    "inbound_answer_rate_pct":[1,100,95],"backlog_due_after_opening_minutes":[0,240,5]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Operating settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('timezone','targets','escalation','outside_hours','health','capture') THEN RAISE EXCEPTION 'Unknown operating setting %', k; END IF;
  END LOOP;
  h := coalesce(p->'health', stored->'health', '{}'::jsonb);
  cap := coalesce(p->'capture', stored->'capture', '{}'::jsonb);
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
    IF k NOT IN ('warn_backup_before_minutes','supervisor_role','supervisor_user_id','realtime_for','digest_every_minutes') THEN RAISE EXCEPTION 'Unknown escalation setting %', k; END IF;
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

  FOR k IN SELECT jsonb_object_keys(o) LOOP
    IF k NOT IN ('ack_enabled','ack_template','call_callback_after_opening_minutes') THEN RAISE EXCEPTION 'Unknown outside-hours setting %', k; END IF;
  END LOOP;
  IF o ? 'ack_enabled' AND jsonb_typeof(o->'ack_enabled') <> 'boolean' THEN RAISE EXCEPTION 'ack_enabled must be true or false'; END IF;
  IF coalesce(o->>'ack_template','outside_hours_ack') !~ '^[a-z0-9_]{1,80}$' THEN RAISE EXCEPTION 'The acknowledgement template must be a short key (a-z, 0-9, _)'; END IF;
  v := coalesce((o->>'call_callback_after_opening_minutes')::numeric, 15);
  IF v < 0 OR v > 240 OR v <> round(v) THEN RAISE EXCEPTION 'Outside-hours callback must be 0–240 minutes after opening'; END IF;
  -- The acknowledgement is only queued (held); sending stays off until a
  -- reviewed capability change enables customer-facing sends.
  out_o := jsonb_build_object('ack_enabled', coalesce((o->>'ack_enabled')::boolean, false), 'ack_template', coalesce(o->>'ack_template','outside_hours_ack'),
    'call_callback_after_opening_minutes', v::int);

  IF jsonb_typeof(h) <> 'object' THEN RAISE EXCEPTION 'Health settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(h) LOOP
    IF k NOT IN ('stale_minutes') THEN RAISE EXCEPTION 'Unknown health setting %', k; END IF;
  END LOOP;
  v := coalesce((h->>'stale_minutes')::numeric, 10);
  IF v < 1 OR v > 1440 OR v <> round(v) THEN RAISE EXCEPTION 'A connection is stale after 1–1440 minutes'; END IF;
  out_h := jsonb_build_object('stale_minutes', v::int);

  -- Contact capture is an activation switch: off by default. Messages and
  -- calls before "since" are history and never create work.
  IF jsonb_typeof(cap) <> 'object' THEN RAISE EXCEPTION 'Capture settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(cap) LOOP
    IF k NOT IN ('enabled','since') THEN RAISE EXCEPTION 'Unknown capture setting %', k; END IF;
  END LOOP;
  IF cap ? 'enabled' AND jsonb_typeof(cap->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'capture.enabled must be true or false'; END IF;
  since := nullif(cap->>'since','')::timestamptz;
  IF coalesce((cap->>'enabled')::boolean, false) AND since IS NULL THEN since := now(); END IF;
  out_c := jsonb_build_object('enabled', coalesce((cap->>'enabled')::boolean, false), 'since', since);

  RETURN jsonb_build_object('timezone', tz, 'targets', out_t, 'escalation', out_e, 'outside_hours', out_o, 'health', out_h, 'capture', out_c);
END $$;

-- Normalized operating settings of a workspace (stored values with defaults;
-- defaults when the stored values no longer validate).
CREATE FUNCTION alkhoyool_private.ws_ops(p_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s jsonb;
BEGIN
  SELECT w.settings INTO s FROM public.alk_workspaces w WHERE w.id = p_ws;
  s := coalesce(s, '{}'::jsonb);
  BEGIN
    RETURN alkhoyool_private.ops_settings_normalize(p_ws, jsonb_strip_nulls(jsonb_build_object('timezone', s->'timezone', 'targets', s->'targets',
      'escalation', s->'escalation', 'outside_hours', s->'outside_hours', 'health', s->'health', 'capture', s->'capture')));
  EXCEPTION WHEN OTHERS THEN
    RETURN alkhoyool_private.ops_settings_normalize(p_ws, '{"health":{},"capture":{}}'::jsonb);
  END;
END $$;

-- The settings screen also shows (and round-trips) health and capture.
CREATE OR REPLACE FUNCTION public.alk_coverage_workspace(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; tz text; day0 timestamptz; ops jsonb;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.can_configure(w.id) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  tz := alkhoyool_private.ws_tz(w.id);
  day0 := (now() AT TIME ZONE tz)::date::timestamp AT TIME ZONE tz;
  BEGIN
    ops := alkhoyool_private.ops_settings_normalize(w.id, jsonb_strip_nulls(jsonb_build_object(
      'timezone', w.settings->'timezone', 'targets', w.settings->'targets', 'escalation', w.settings->'escalation', 'outside_hours', w.settings->'outside_hours',
      'health', w.settings->'health', 'capture', w.settings->'capture')));
  EXCEPTION WHEN OTHERS THEN
    ops := alkhoyool_private.ops_settings_normalize(w.id, '{"health":{},"capture":{}}'::jsonb) || jsonb_build_object('invalid', SQLERRM);
  END;
  RETURN jsonb_build_object(
    'settings', ops,
    'shifts', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('members', coalesce((
        SELECT jsonb_agg(jsonb_build_object('user_id', sm.user_id, 'level', sm.level, 'sort', sm.sort) ORDER BY (sm.level = 'backup'), sm.sort)
          FROM public.alk_shift_members sm WHERE sm.shift_id = s.id), '[]'::jsonb))
      ORDER BY s.sort, s.start_time, s.name_en) FROM public.alk_shifts s WHERE s.workspace_id = w.id), '[]'::jsonb),
    'closures', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.starts_on) FROM public.alk_workspace_closures c
      WHERE c.workspace_id = w.id AND c.ends_on >= (now() AT TIME ZONE tz)::date - 30), '[]'::jsonb),
    'absences', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.starts_at) FROM public.alk_member_absences a
      WHERE a.workspace_id = w.id AND a.ends_at >= now() - interval '30 days'), '[]'::jsonb),
    'week', coalesce((SELECT jsonb_agg(jsonb_build_object('shift_id', x.shift_id, 'coverage', x.coverage, 'starts_at', x.starts_at, 'ends_at', x.ends_at) ORDER BY x.starts_at)
      FROM alkhoyool_private.ws_windows(w.id, NULL, day0, day0 + interval '7 days') x), '[]'::jsonb)
  );
END $$;

-- Store the new defaults (capture off) for the Sales workspace.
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

-- ---------------------------------------------------------------- tables
-- Every captured contact: one row per source event (idempotent).
CREATE TABLE public.alk_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('call','whatsapp')),
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  -- Our line: the call's company number, or "manychat:<account>" for the official WhatsApp line.
  company_number text NOT NULL CHECK (char_length(company_number) BETWEEN 1 AND 80),
  customer_phone text,
  arrived_at timestamptz NOT NULL,
  source_table text NOT NULL,
  source_id text NOT NULL,
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  owner_user_id uuid,
  -- Outbound only: a person (true) or automation/flows (false).
  human boolean,
  responded_by uuid,
  responder_label text,
  responded_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN ('message','reply','automated','answered','missed','outbound_answered','outbound_unanswered')),
  obligation_id uuid,
  task_id uuid,
  -- Why the contact could not be linked or routed (e.g. several clients share the phone).
  exception text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_id)
);
CREATE INDEX alk_contacts_thread ON public.alk_contacts(workspace_id, customer_phone, arrived_at DESC);
CREATE INDEX alk_contacts_client ON public.alk_contacts(client_id, arrived_at DESC);
CREATE INDEX alk_contacts_open_callbacks ON public.alk_contacts(arrived_at DESC) WHERE outcome = 'missed' AND task_id IS NOT NULL;

CREATE TABLE public.alk_response_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('whatsapp','call')),
  company_number text NOT NULL,
  customer_phone text NOT NULL,
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  first_arrival_at timestamptz NOT NULL,
  last_arrival_at timestamptz NOT NULL,
  -- NULL only when nothing is staffed in the coming weeks.
  due_at timestamptz,
  coverage text CHECK (coverage IS NULL OR coverage IN ('customer_service','sales')),
  outside_hours boolean NOT NULL DEFAULT false,
  assigned_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  backup_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','responded','no_reply_needed','late_open','late_responded')),
  -- When the deadline passed without an answer (equals due_at); kept after it is answered.
  late_at timestamptz,
  responded_at timestamptz,
  responded_by uuid,
  responder_label text,
  resolution text CHECK (resolution IS NULL OR resolution IN ('human_reply','answered_call','promised','thanks_or_emoji','spam','duplicate','not_sales','other')),
  resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000),
  source_ids uuid[] NOT NULL DEFAULT '{}',
  promised_task_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  backup_warned_at timestamptz,
  supervisor_notified_at timestamptz,
  digested_at timestamptz,
  -- Audit: every automatic step (opened, assigned, reassigned, warned, late, resolved) with its rule.
  events jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status IN ('open','late_open')) = (responded_at IS NULL))
);
CREATE UNIQUE INDEX alk_response_obligations_one_open ON public.alk_response_obligations(workspace_id, company_number, customer_phone) WHERE status IN ('open','late_open');
CREATE INDEX alk_response_obligations_due ON public.alk_response_obligations(workspace_id, status, due_at);
CREATE INDEX alk_response_obligations_assignee ON public.alk_response_obligations(assigned_user_id) WHERE status IN ('open','late_open');
CREATE INDEX alk_response_obligations_thread ON public.alk_response_obligations(workspace_id, customer_phone, responded_at DESC);
CREATE INDEX alk_response_obligations_late ON public.alk_response_obligations(workspace_id, late_at) WHERE late_at IS NOT NULL;
ALTER TABLE public.alk_contacts ADD CONSTRAINT alk_contacts_obligation FOREIGN KEY (obligation_id) REFERENCES public.alk_response_obligations(id) ON DELETE SET NULL;

-- Customer-facing messages the engine would send. There is no sender: rows are
-- held until a reviewed capability change adds one.
CREATE TABLE public.alk_customer_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('outside_hours_ack')),
  channel text NOT NULL CHECK (channel IN ('whatsapp')),
  company_number text NOT NULL,
  customer_phone text NOT NULL,
  obligation_id uuid REFERENCES public.alk_response_obligations(id) ON DELETE SET NULL,
  template text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'held_capability_off' CHECK (status IN ('held_capability_off','cancelled')),
  dedupe_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_contacts','alk_response_obligations','alk_customer_outbox'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;

-- ---------------------------------------------------------------- small helpers
CREATE FUNCTION alkhoyool_private.lz_uuid(p text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::uuid END $$;

-- The one client with this canonical phone (NULL when none or several).
CREATE FUNCTION alkhoyool_private.lz_client_by_phone(p_phone text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE WHEN count(*) = 1 THEN (array_agg(r.id))[1] END FROM public.records r JOIN public.models m ON m.id = r.model_id
  WHERE m.name = 'clients' AND p_phone IS NOT NULL AND public.ksa_phone_canon(r.data->>'phone_number') = p_phone $$;

CREATE FUNCTION alkhoyool_private.lz_client_owner(p_client uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(r.data->'client_owner')) FROM public.records r WHERE r.id = p_client $$;

-- In-app notification (deduplicated). Never a push, message or email.
CREATE FUNCTION alkhoyool_private.lz_notify(p_user uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text,
  p_url text, p_dedupe text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  INSERT INTO public.notifications(user_id, workspace, kind, title_ar, title_en, body_ar, body_en, url, dedupe_key, created_at)
  VALUES (p_user, 'sales', p_kind, p_title_ar, p_title_en, p_body_ar, p_body_en, p_url, p_dedupe, p_at)
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN FOUND;
END $$;

CREATE FUNCTION alkhoyool_private.lz_alert(p_kind text, p_severity text, p_detail jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.system_alerts(kind, severity, detail) VALUES (p_kind, p_severity, coalesce(p_detail, '{}'::jsonb));
EXCEPTION WHEN OTHERS THEN NULL; -- reporting a failure must never become the failure
END $$;

-- Who may see an obligation or contact: managers; the assignee, backup or
-- owner; anyone who sees the client's conversations; unlinked ones for those
-- who assign work.
CREATE FUNCTION alkhoyool_private.response_visible(p_client uuid, p_user_a uuid, p_user_b uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$ SELECT coalesce(alkhoyool_private.sales_member() AND (
    alkhoyool_private.sales_manager()
    OR alkhoyool_private.sales_actor() = p_user_a OR alkhoyool_private.sales_actor() = p_user_b
    OR (p_client IS NOT NULL AND alkhoyool_private.sales_client_scope(p_client, 'conversations.view'))
    OR (p_client IS NULL AND alkhoyool_private.has('sales', 'followups.assign'))), false) $$;

CREATE POLICY alk_response_read ON public.alk_response_obligations FOR SELECT TO authenticated
  USING (alkhoyool_private.response_visible(client_id, assigned_user_id, backup_user_id));
CREATE POLICY alk_contact_read ON public.alk_contacts FOR SELECT TO authenticated
  USING (alkhoyool_private.response_visible(client_id, owner_user_id, responded_by));
CREATE POLICY alk_outbox_read ON public.alk_customer_outbox FOR SELECT TO authenticated
  USING ((SELECT alkhoyool_private.sales_manager()));

-- ---------------------------------------------------------------- deadlines and routing
-- Deadline for a message arriving at p_at. Covered: the response target in
-- covered minutes (any coverage, so customer service hands over to sales
-- seamlessly); the coverage kind is customer service while it is covered,
-- else sales. Outside coverage: the next opening plus the backlog offset.
CREATE FUNCTION alkhoyool_private.response_due(p_ws uuid, p_at timestamptz,
  OUT due_at timestamptz, OUT coverage text, OUT outside_hours boolean, OUT next_open timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ops jsonb := alkhoyool_private.ws_ops(p_ws); cs timestamptz; sl timestamptz;
BEGIN
  IF alkhoyool_private.ws_covered(p_ws, NULL, p_at) THEN
    coverage := CASE WHEN alkhoyool_private.ws_covered(p_ws, 'customer_service', p_at) THEN 'customer_service' ELSE 'sales' END;
    due_at := alkhoyool_private.ws_add_covered(p_ws, NULL, p_at, (ops->'targets'->>'message_response_minutes')::numeric);
    outside_hours := false; next_open := p_at;
  ELSE
    cs := alkhoyool_private.ws_next_open(p_ws, 'customer_service', p_at);
    sl := alkhoyool_private.ws_next_open(p_ws, 'sales', p_at);
    coverage := CASE WHEN cs IS NOT NULL AND (sl IS NULL OR cs <= sl) THEN 'customer_service' WHEN sl IS NOT NULL THEN 'sales' END;
    next_open := least(cs, sl);
    due_at := next_open + make_interval(mins => (ops->'targets'->>'backlog_due_after_opening_minutes')::int);
    outside_hours := true;
  END IF;
END $$;

-- Missed-call callback deadline: the callback target in covered minutes, or
-- the next opening plus the outside-hours callback offset.
CREATE FUNCTION alkhoyool_private.callback_due(p_ws uuid, p_at timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ops jsonb := alkhoyool_private.ws_ops(p_ws);
BEGIN
  IF alkhoyool_private.ws_covered(p_ws, NULL, p_at) THEN
    RETURN alkhoyool_private.ws_add_covered(p_ws, NULL, p_at, (ops->'targets'->>'missed_call_callback_minutes')::numeric);
  END IF;
  RETURN alkhoyool_private.ws_next_open(p_ws, NULL, p_at) + make_interval(mins => (ops->'outside_hours'->>'call_callback_after_opening_minutes')::int);
END $$;

-- Who answers at p_at: the coverage on duty (customer service first), the
-- client's owner when on that shift, else the first primary on shift; the
-- backup is the first backup on shift (else another person on shift).
-- Nobody on shift: no assignee until the next tick inside coverage.
CREATE FUNCTION alkhoyool_private.response_route(p_ws uuid, p_client uuid, p_at timestamptz,
  OUT coverage text, OUT assigned_user_id uuid, OUT backup_user_id uuid, OUT rule text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE owner uuid := alkhoyool_private.lz_client_owner(p_client);
BEGIN
  coverage := CASE WHEN alkhoyool_private.ws_covered(p_ws, 'customer_service', p_at) THEN 'customer_service'
                   WHEN alkhoyool_private.ws_covered(p_ws, 'sales', p_at) THEN 'sales' END;
  IF coverage IS NULL THEN rule := 'nobody_on_shift'; RETURN; END IF;
  SELECT s.user_id INTO assigned_user_id FROM alkhoyool_private.ws_on_shift(p_ws, coverage, p_at) s WHERE s.user_id = owner;
  IF assigned_user_id IS NOT NULL THEN rule := 'owner_on_shift';
  ELSE
    SELECT s.user_id INTO assigned_user_id FROM alkhoyool_private.ws_on_shift(p_ws, coverage, p_at) WITH ORDINALITY s(user_id, level, covering_for, n)
      ORDER BY (s.level = 'backup'), s.n LIMIT 1;
    rule := CASE WHEN assigned_user_id IS NULL THEN 'nobody_on_shift' ELSE 'first_on_shift' END;
  END IF;
  SELECT s.user_id INTO backup_user_id FROM alkhoyool_private.ws_on_shift(p_ws, coverage, p_at) WITH ORDINALITY s(user_id, level, covering_for, n)
    WHERE s.user_id IS DISTINCT FROM assigned_user_id ORDER BY (s.level = 'backup') DESC, s.n LIMIT 1;
END $$;

-- new_lead (no client yet, or still New), active_customer (any open stage),
-- other (closed, lost, retired): decides real-time vs digest alerts.
CREATE FUNCTION alkhoyool_private.response_category(p_client uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE
  WHEN p_client IS NULL OR NOT EXISTS (SELECT 1 FROM public.records WHERE id = p_client) THEN 'new_lead'
  WHEN (SELECT coalesce(data->>'is_retired','false') = 'true' OR data->>'client_stage' IN ('مغلق ناجح','خاسر','غير مؤهل','يريد إيجار') FROM public.records WHERE id = p_client) THEN 'other'
  WHEN (SELECT coalesce(data->>'client_stage','جديد') = 'جديد' FROM public.records WHERE id = p_client) THEN 'new_lead'
  ELSE 'active_customer' END $$;

-- ---------------------------------------------------------------- obligations
-- A human response at p_at satisfies the open obligations of the thread: a
-- person's message on the same line, or an answered call with the customer
-- (p_company NULL = any line). Late when after the deadline.
CREATE FUNCTION alkhoyool_private.response_satisfy(p_ws uuid, p_phone text, p_company text, p_at timestamptz,
  p_by uuid, p_label text, p_kind text, p_contact uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o record; n int := 0; late boolean;
BEGIN
  IF p_phone IS NULL THEN RETURN 0; END IF;
  FOR o IN SELECT * FROM public.alk_response_obligations WHERE workspace_id = p_ws AND customer_phone = p_phone AND status IN ('open','late_open')
    AND first_arrival_at <= p_at AND (p_company IS NULL OR company_number = p_company) FOR UPDATE LOOP
    late := o.status = 'late_open' OR (o.due_at IS NOT NULL AND p_at > o.due_at);
    UPDATE public.alk_response_obligations SET status = CASE WHEN late THEN 'late_responded' ELSE 'responded' END,
      late_at = CASE WHEN late THEN coalesce(late_at, due_at) END, responded_at = p_at, responded_by = p_by, responder_label = p_label,
      resolution = p_kind, updated_at = now(),
      events = events || jsonb_build_array(jsonb_build_object('at', p_at, 'event', 'responded', 'rule', p_kind, 'by', p_by, 'contact', p_contact, 'late', late))
    WHERE id = o.id;
    UPDATE public.alk_contacts SET responded_at = p_at, responded_by = p_by, responder_label = p_label WHERE obligation_id = o.id AND direction = 'inbound';
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- An inbound message at p_at: attach to the thread's open obligation (the
-- oldest unanswered message keeps the deadline), attach a late-collected
-- message to the obligation its later reply already answered, or open a new
-- obligation with deadline, coverage, assignee and backup. Outside coverage
-- the acknowledgement is queued as a held outbox row when enabled.
CREATE FUNCTION alkhoyool_private.response_arrival(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid,
  p_contact uuid, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o public.alk_response_obligations; d record; r record; ops jsonb; new_id uuid; answered record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-response:'||p_ws::text||':'||p_company||':'||p_phone, 0));
  SELECT * INTO o FROM public.alk_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND status IN ('open','late_open') FOR UPDATE;
  IF o.id IS NOT NULL THEN
    IF p_at < o.first_arrival_at AND o.status = 'open' THEN
      SELECT * INTO d FROM alkhoyool_private.response_due(p_ws, p_at);
      UPDATE public.alk_response_obligations SET first_arrival_at = p_at, due_at = least(due_at, d.due_at) WHERE id = o.id;
    END IF;
    UPDATE public.alk_response_obligations SET source_ids = array_append(source_ids, p_contact), last_arrival_at = greatest(last_arrival_at, p_at),
      client_id = coalesce(client_id, p_client), updated_at = now() WHERE id = o.id;
    RETURN o.id;
  END IF;

  -- Collected after its answer: belongs to the obligation that answer resolved.
  SELECT * INTO o FROM public.alk_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND responded_at > p_at ORDER BY responded_at LIMIT 1 FOR UPDATE;
  IF o.id IS NOT NULL THEN
    UPDATE public.alk_response_obligations SET source_ids = array_append(source_ids, p_contact), client_id = coalesce(client_id, p_client),
      first_arrival_at = least(first_arrival_at, p_at), updated_at = now() WHERE id = o.id;
    RETURN o.id;
  END IF;

  ops := alkhoyool_private.ws_ops(p_ws);
  SELECT * INTO d FROM alkhoyool_private.response_due(p_ws, p_at);
  SELECT * INTO r FROM alkhoyool_private.response_route(p_ws, p_client, p_at);
  INSERT INTO public.alk_response_obligations(workspace_id, channel, company_number, customer_phone, client_id, first_arrival_at, last_arrival_at,
    due_at, coverage, outside_hours, assigned_user_id, backup_user_id, source_ids, events)
  VALUES (p_ws, p_channel, p_company, p_phone, p_client, p_at, p_at, d.due_at, coalesce(r.coverage, d.coverage), d.outside_hours,
    r.assigned_user_id, r.backup_user_id, ARRAY[p_contact],
    jsonb_build_array(jsonb_build_object('at', p_at, 'event', 'opened', 'rule', CASE WHEN d.outside_hours THEN 'outside_hours_backlog' ELSE 'covered_response_target' END,
      'due_at', d.due_at), jsonb_build_object('at', p_at, 'event', 'assigned', 'rule', r.rule, 'user', r.assigned_user_id, 'backup', r.backup_user_id)))
  RETURNING alk_response_obligations.id INTO new_id;

  -- A person already answered after this message (collected out of order).
  SELECT c.arrived_at, c.responded_by, c.responder_label, c.id, c.outcome INTO answered FROM public.alk_contacts c
   WHERE c.workspace_id = p_ws AND c.customer_phone = p_phone AND c.arrived_at >= p_at
     AND ((c.outcome = 'reply' AND c.company_number = p_company) OR c.outcome IN ('answered','outbound_answered'))
   ORDER BY c.arrived_at LIMIT 1;
  IF answered.id IS NOT NULL THEN
    PERFORM alkhoyool_private.response_satisfy(p_ws, p_phone, p_company, answered.arrived_at, answered.responded_by, answered.responder_label,
      CASE WHEN answered.outcome = 'reply' THEN 'human_reply' ELSE 'answered_call' END, answered.id);
    RETURN new_id;
  END IF;

  IF d.outside_hours AND (ops->'outside_hours'->>'ack_enabled')::boolean THEN
    INSERT INTO public.alk_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, obligation_id, template, payload, dedupe_key)
    VALUES (p_ws, 'outside_hours_ack', p_channel, p_company, p_phone, new_id, ops->'outside_hours'->>'ack_template',
      jsonb_build_object('next_open', d.next_open, 'timezone', alkhoyool_private.ws_tz(p_ws), 'arrived_at', p_at),
      'outside_hours_ack:'||p_ws::text||':'||p_company||':'||p_phone||':'||coalesce(d.next_open::text, 'none'))
    ON CONFLICT (dedupe_key) DO NOTHING;
    UPDATE public.alk_response_obligations SET events = events || jsonb_build_array(jsonb_build_object('at', p_at, 'event', 'acknowledgement_held',
      'rule', 'outside_hours.ack_enabled', 'template', ops->'outside_hours'->>'ack_template')) WHERE alk_response_obligations.id = new_id;
  END IF;
  RETURN new_id;
END $$;

-- ---------------------------------------------------------------- capture: WhatsApp (ManyChat mirror)
-- Fast gate shared by the capture triggers.
CREATE FUNCTION alkhoyool_private.capture_on(p_ws uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce((SELECT (w.settings->'capture'->>'enabled')::boolean AND p_at >= (w.settings->'capture'->>'since')::timestamptz
  FROM public.alk_workspaces w WHERE w.id = p_ws), false) $$;

CREATE FUNCTION alkhoyool_private.capture_manychat(p public.alkhoyool_manychat_items) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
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
      cid := alkhoyool_private.sales_intake('manychat:'||key, 'whatsapp', jsonb_build_object('phone', phone, 'at', p.occurred_at, 'name', nullif(c.display_name,'')));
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
END $$;

-- Never breaks the collector: any failure becomes a system alert.
CREATE FUNCTION alkhoyool_private.capture_manychat_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.channel <> 'whatsapp' OR NEW.item_kind <> 'message' OR NEW.direction IS NULL THEN RETURN NULL; END IF;
  BEGIN
    PERFORM alkhoyool_private.capture_manychat(NEW);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items',
      'contact_id', NEW.contact_id, 'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_capture_contact AFTER INSERT ON public.alkhoyool_manychat_items
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.capture_manychat_item();

-- ---------------------------------------------------------------- capture: calls (call_logs)
-- One contact per finished call. Inbound calls link or create the client with
-- the same intake events the Maqsam mirror uses ("maqsam:<id>:answered|missed"),
-- so a later mirror of the same call is a no-op. A missed call from a new
-- number keeps the intake's first call as its callback; for a known client a
-- missed_call_callback task is created. Answered calls satisfy open message
-- obligations of the customer.
CREATE FUNCTION alkhoyool_private.capture_call(p public.call_logs) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); inbound boolean := p.direction = 'inbound'; result text; phone text; company text;
  at timestamptz := coalesce(p.creation_time, p.created_at); key text; cid uuid; matches int; err text; contact uuid; task uuid; due timestamptz; fresh boolean := false;
BEGIN
  result := CASE WHEN p.status IN ('active','ringing') THEN NULL
                 WHEN p.status = 'completed' THEN CASE WHEN inbound THEN 'answered' ELSE 'outbound_answered' END
                 ELSE CASE WHEN inbound THEN 'missed' ELSE 'outbound_unanswered' END END;
  IF result IS NULL OR ws IS NULL OR NOT alkhoyool_private.capture_on(ws, at) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'call_logs' AND source_id = p.id::text) THEN RETURN NULL; END IF;
  phone := public.ksa_phone_canon(p.contact_phone);
  company := coalesce(public.ksa_phone_canon(CASE WHEN inbound THEN p.callee_number ELSE p.caller_number END), 'calls:'||p.provider);
  key := CASE WHEN p.provider = 'maqsam' THEN 'maqsam:' ELSE 'call:' END||p.id::text||':'||CASE WHEN result = 'answered' THEN 'answered' ELSE 'missed' END;

  IF inbound THEN
    SELECT count(*) INTO matches FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'clients' AND phone IS NOT NULL AND public.ksa_phone_canon(r.data->>'phone_number') = phone;
    BEGIN
      IF result = 'answered' THEN
        cid := alkhoyool_private.sales_intake(key, 'inbound_call', jsonb_build_object('phone', phone, 'call_id', p.id, 'at', at, 'status', 'completed', 'agent_id', p.agent_user_id));
      ELSIF matches = 0 THEN
        cid := alkhoyool_private.sales_intake(key, 'missed_call', jsonb_build_object('phone', phone, 'call_id', p.id, 'at', at, 'status', p.status));
        fresh := true;
      ELSE
        -- Known client: record the interaction (and consume the event) without re-dating other work.
        cid := alkhoyool_private.sales_intake(key, 'inbound_call', jsonb_build_object('phone', phone, 'call_id', p.id, 'at', at, 'status', p.status));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      err := 'assignment_exception: '||SQLERRM; cid := NULL;
    END;
  ELSE
    cid := alkhoyool_private.lz_client_by_phone(phone);
  END IF;

  INSERT INTO public.alk_contacts(workspace_id, channel, direction, company_number, customer_phone, arrived_at, source_table, source_id, client_id,
    owner_user_id, human, responded_by, responder_label, responded_at, outcome, exception, detail)
  VALUES (ws, 'call', CASE WHEN inbound THEN 'inbound' ELSE 'outbound' END, company, phone, at, 'call_logs', p.id::text, cid,
    alkhoyool_private.lz_client_owner(cid), CASE WHEN NOT inbound THEN true END,
    CASE WHEN result IN ('answered','outbound_answered') THEN p.agent_user_id END, CASE WHEN result IN ('answered','outbound_answered') THEN p.agent_name END,
    CASE WHEN result IN ('answered','outbound_answered') THEN coalesce(p.pickup_time, at) END, result, err,
    jsonb_build_object('provider', p.provider, 'status', p.status, 'duration_seconds', p.duration_seconds))
  ON CONFLICT (source_table, source_id) DO NOTHING RETURNING id INTO contact;
  IF contact IS NULL THEN RETURN NULL; END IF;

  IF result IN ('answered','outbound_answered') THEN
    PERFORM alkhoyool_private.response_satisfy(ws, phone, NULL, coalesce(p.pickup_time, at), p.agent_user_id, p.agent_name, 'answered_call', contact);
  ELSIF result = 'missed' AND cid IS NOT NULL THEN
    due := alkhoyool_private.callback_due(ws, at);
    IF fresh THEN
      SELECT r.id INTO task FROM public.records r WHERE r.data->>'sales_event_key' = 'initial:'||cid::text;
      UPDATE public.records SET data = data || jsonb_build_object('scheduled_datetime', coalesce(due, at), 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback')
       WHERE id = task;
    ELSE
      task := alkhoyool_private.sales_task(cid, 'missed_call_callback', coalesce(due, at), 'callback:'||p.id::text,
        jsonb_build_object('missed_call_id', p.id, 'priority', 'high', 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback'));
    END IF;
    UPDATE public.alk_contacts SET task_id = task, detail = detail || jsonb_build_object('callback_due_at', due) WHERE id = contact;
  END IF;
  RETURN contact;
END $$;

CREATE FUNCTION alkhoyool_private.capture_call_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  BEGIN
    PERFORM alkhoyool_private.capture_call(NEW);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'call_logs', 'call_id', NEW.id,
      'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs
  FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.capture_call_log();

-- ---------------------------------------------------------------- connection health
-- One row per monitored channel. status: off (not enabled), error (the source
-- reports an error), stale (no successful activity for health.stale_minutes),
-- ok. Optional sources are skipped when their tables do not exist.
CREATE FUNCTION alkhoyool_private.channel_health(p_now timestamptz)
RETURNS TABLE (channel_key text, label_en text, label_ar text, enabled boolean, last_ok_at timestamptz, error text, status text, detail jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE stale interval := make_interval(mins => (alkhoyool_private.ws_ops(alkhoyool_private.workspace_of_kind('sales'))->'health'->>'stale_minutes')::int);
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (alkhoyool_private.sales_member() OR alkhoyool_private.has('technical', 'connections.view')) THEN RETURN; END IF;
  IF to_regclass('public.alkhoyool_manychat_collector') IS NOT NULL THEN
    RETURN QUERY SELECT 'manychat_collector'::text, 'WhatsApp (ManyChat) collector'::text, 'جامع رسائل واتساب (ManyChat)'::text, c.enabled, c.heartbeat_at, c.error_code,
      CASE WHEN NOT c.enabled THEN 'off' WHEN c.error_code IS NOT NULL THEN 'error' WHEN c.heartbeat_at IS NULL OR c.heartbeat_at < p_now - stale THEN 'stale' ELSE 'ok' END,
      jsonb_build_object('account_id', c.account_id, 'last_source_read_at', c.last_source_read_at, 'last_cycle_at', c.last_cycle_at)
    FROM public.alkhoyool_manychat_collector c;
  END IF;
  IF to_regclass('public.alkhoyool_manychat_sync') IS NOT NULL AND to_regclass('public.alkhoyool_manychat_collector') IS NOT NULL THEN
    RETURN QUERY SELECT 'manychat_sync'::text, 'WhatsApp (ManyChat) history sync'::text, 'مزامنة سجل واتساب (ManyChat)'::text, coalesce(c.enabled, false), s.last_successful_at,
      CASE WHEN s.state = 'error' THEN 'sync_error' END,
      CASE WHEN NOT coalesce(c.enabled, false) THEN 'off' WHEN s.state = 'error' THEN 'error' WHEN s.last_successful_at IS NULL OR s.last_successful_at < p_now - stale THEN 'stale' ELSE 'ok' END,
      jsonb_build_object('state', s.state, 'conversations_completed', s.conversations_completed)
    FROM public.alkhoyool_manychat_sync s LEFT JOIN public.alkhoyool_manychat_collector c ON c.account_id = s.account_id;
  END IF;
  IF to_regclass('public.alkhoyool_manychat_reply_settings') IS NOT NULL THEN
    RETURN QUERY SELECT 'manychat_replies'::text, 'WhatsApp (ManyChat) reply sender'::text, 'مرسل ردود واتساب (ManyChat)'::text, (r.requests_enabled AND r.worker_enabled), r.worker_heartbeat_at,
      CASE WHEN EXISTS (SELECT 1 FROM public.alkhoyool_manychat_reply_outbox x WHERE x.state = 'uncertain') THEN 'send_uncertain' END,
      CASE WHEN NOT (r.requests_enabled AND r.worker_enabled) THEN 'off'
           WHEN EXISTS (SELECT 1 FROM public.alkhoyool_manychat_reply_outbox x WHERE x.state = 'uncertain') THEN 'error'
           WHEN r.worker_heartbeat_at IS NULL OR r.worker_heartbeat_at < p_now - stale THEN 'stale' ELSE 'ok' END,
      jsonb_build_object('account_id', r.account_id)
    FROM public.alkhoyool_manychat_reply_settings r;
  END IF;
  IF to_regclass('public.alk_maqsam_sync') IS NOT NULL THEN
    -- A sync that has never run is off.
    RETURN QUERY EXECUTE $q$ SELECT 'maqsam_sync'::text, 'Calls (Maqsam) sync'::text, 'مزامنة المكالمات (مقسم)'::text,
      (m.last_success_at IS NOT NULL OR m.last_error IS NOT NULL), m.last_success_at, m.last_error,
      CASE WHEN m.last_success_at IS NULL AND m.last_error IS NULL THEN 'off' WHEN m.last_error IS NOT NULL THEN 'error'
           WHEN m.last_success_at IS NULL OR m.last_success_at < $1 - $2 THEN 'stale' ELSE 'ok' END,
      jsonb_build_object('cursor_at', m.cursor_at) FROM public.alk_maqsam_sync m $q$ USING p_now, stale;
  END IF;
  IF to_regclass('public.alk_whatsapp_connections') IS NOT NULL THEN
    -- The registry has no heartbeat yet: an enabled, verified line reports ok.
    RETURN QUERY SELECT 'whatsapp:'||w.session_name, coalesce(nullif(w.label_en,''), w.session_name), coalesce(nullif(w.label_ar,''), w.session_name),
      w.inbound_enabled, CASE WHEN w.inbound_enabled THEN w.updated_at END, NULL::text, CASE WHEN w.inbound_enabled THEN 'ok' ELSE 'off' END,
      jsonb_build_object('purpose', w.purpose, 'heartbeat', 'unavailable')
    FROM public.alk_whatsapp_connections w;
  END IF;
END $$;

CREATE VIEW public.alk_channel_health WITH (security_invoker = true) AS
  SELECT * FROM alkhoyool_private.channel_health(now());
REVOKE ALL ON public.alk_channel_health FROM PUBLIC, anon;
GRANT SELECT ON public.alk_channel_health TO authenticated, service_role;

-- Raise one alert per stale/erroring enabled channel (deduplicated by kind)
-- and notify the supervisor; resolve the alert when the channel recovers or
-- is switched off.
CREATE FUNCTION alkhoyool_private.health_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE h record; ws uuid := alkhoyool_private.workspace_of_kind('sales'); alert bigint; raised int := 0; resolved int := 0; n int;
BEGIN
  FOR h IN SELECT * FROM alkhoyool_private.channel_health(p_now) LOOP
    IF h.enabled AND h.status IN ('stale','error') THEN
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'level_zero_channel:'||h.channel_key AND resolved_at IS NULL);
      INSERT INTO public.system_alerts(kind, severity, detail, created_at)
      VALUES ('level_zero_channel:'||h.channel_key, CASE WHEN h.status = 'error' THEN 'error' ELSE 'warning' END,
        jsonb_build_object('channel', h.channel_key, 'status', h.status, 'last_ok_at', h.last_ok_at, 'error', h.error), p_now)
      RETURNING id INTO alert;
      PERFORM alkhoyool_private.lz_notify(alkhoyool_private.ws_supervisor(ws, NULL), 'level_zero_channel',
        h.label_en||CASE WHEN h.status = 'error' THEN ' reports an error' ELSE ' has stopped updating' END,
        h.label_ar||CASE WHEN h.status = 'error' THEN ' يبلّغ عن خطأ' ELSE ' توقف عن التحديث' END,
        'Data may be incomplete since '||coalesce(to_char(h.last_ok_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI'), 'it was enabled')||'.',
        'قد تكون البيانات ناقصة منذ '||coalesce(to_char(h.last_ok_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'YYYY-MM-DD HH24:MI'), 'التفعيل')||'.',
        '/sales-workspace/overview', 'level_zero_channel:'||alert, p_now);
      raised := raised + 1;
    ELSE
      UPDATE public.system_alerts SET resolved_at = p_now WHERE kind = 'level_zero_channel:'||h.channel_key AND resolved_at IS NULL;
      GET DIAGNOSTICS n = ROW_COUNT; resolved := resolved + n;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('raised', raised, 'resolved', resolved);
END $$;

-- ---------------------------------------------------------------- escalation tick
-- For every open obligation: hand it to whoever is on shift now when the
-- assignee is not (the deadline never moves); warn the backup shortly before
-- the deadline; at the deadline mark it late and alert the supervisor at once
-- for new leads / active customers (settings.escalation.realtime_for), else
-- collect it into a digest sent at most every digest_every_minutes.
CREATE FUNCTION alkhoyool_private.response_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ops jsonb; o record; r record; warn interval; realtime jsonb; cat text; sup uuid;
  name text; reassigned int := 0; warned int := 0; late int := 0; digests int := 0; bucket bigint; d record; url text := '/sales-workspace/work-queue';
BEGIN
  IF ws IS NULL THEN RETURN '{}'::jsonb; END IF;
  ops := alkhoyool_private.ws_ops(ws);
  warn := make_interval(mins => (ops->'escalation'->>'warn_backup_before_minutes')::int);
  realtime := ops->'escalation'->'realtime_for';
  FOR o IN SELECT * FROM public.alk_response_obligations WHERE workspace_id = ws AND status IN ('open','late_open') ORDER BY first_arrival_at FOR UPDATE LOOP
    name := coalesce((SELECT nullif(data->>'client_name','') FROM public.records WHERE id = o.client_id), o.customer_phone);
    SELECT * INTO r FROM alkhoyool_private.response_route(ws, o.client_id, p_now);
    IF r.assigned_user_id IS NOT NULL AND r.assigned_user_id IS DISTINCT FROM o.assigned_user_id
       AND (o.assigned_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(ws, r.coverage, p_now) s WHERE s.user_id = o.assigned_user_id)) THEN
      UPDATE public.alk_response_obligations SET assigned_user_id = r.assigned_user_id, backup_user_id = r.backup_user_id, coverage = r.coverage, updated_at = now(),
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', CASE WHEN o.assigned_user_id IS NULL THEN 'assigned' ELSE 'reassigned' END,
          'rule', CASE WHEN o.assigned_user_id IS NULL THEN r.rule ELSE 'shift_change_' || r.rule END, 'user', r.assigned_user_id, 'previous', o.assigned_user_id, 'backup', r.backup_user_id))
      WHERE id = o.id;
      o.assigned_user_id := r.assigned_user_id; o.backup_user_id := r.backup_user_id;
      reassigned := reassigned + 1;
    ELSIF r.backup_user_id IS NOT NULL AND o.backup_user_id IS NULL AND r.assigned_user_id IS NOT DISTINCT FROM o.assigned_user_id THEN
      UPDATE public.alk_response_obligations SET backup_user_id = r.backup_user_id, updated_at = now() WHERE id = o.id;
      o.backup_user_id := r.backup_user_id;
    END IF;
    CONTINUE WHEN o.due_at IS NULL;

    IF o.status = 'open' AND o.backup_warned_at IS NULL AND o.backup_user_id IS NOT NULL AND p_now >= o.due_at - warn AND p_now < o.due_at THEN
      PERFORM alkhoyool_private.lz_notify(o.backup_user_id, 'level_zero_backup_warning', 'Reply needed soon: '||name, 'رد مطلوب قريباً: '||name,
        'A customer message is still unanswered. Deadline '||to_char(o.due_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'HH24:MI')||'.',
        'رسالة عميل لم يُرد عليها بعد. المهلة '||to_char(o.due_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'HH24:MI')||'.',
        url, 'level_zero_warn:'||o.id, p_now);
      UPDATE public.alk_response_obligations SET backup_warned_at = p_now,
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'backup_warned', 'rule', 'escalation.warn_backup_before_minutes', 'user', o.backup_user_id))
      WHERE id = o.id;
      warned := warned + 1;
    END IF;

    IF o.status = 'open' AND p_now >= o.due_at THEN
      cat := alkhoyool_private.response_category(o.client_id);
      UPDATE public.alk_response_obligations SET status = 'late_open', late_at = o.due_at, updated_at = now(),
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'late', 'rule', 'due_at_passed', 'category', cat))
      WHERE id = o.id;
      IF realtime ? 'all' OR realtime ? cat THEN
        sup := alkhoyool_private.ws_supervisor(ws, o.assigned_user_id);
        PERFORM alkhoyool_private.lz_notify(sup, 'level_zero_late', 'Late reply: '||name, 'رد متأخر: '||name,
          'The reply deadline '||to_char(o.due_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'HH24:MI')||' has passed.',
          'انقضت مهلة الرد '||to_char(o.due_at AT TIME ZONE alkhoyool_private.ws_tz(ws), 'HH24:MI')||'.',
          url, 'level_zero_late:'||o.id, p_now);
        UPDATE public.alk_response_obligations SET supervisor_notified_at = p_now,
          events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'supervisor_alerted', 'rule', 'escalation.realtime_for', 'user', sup))
        WHERE id = o.id;
      END IF;
      late := late + 1;
    END IF;
  END LOOP;

  -- Digest of late work that was not alerted in real time.
  bucket := floor(extract(epoch FROM p_now) / (60 * (ops->'escalation'->>'digest_every_minutes')::int));
  FOR d IN SELECT alkhoyool_private.ws_supervisor(ws, o2.assigned_user_id) AS sup, array_agg(o2.id) AS ids, count(*) AS n
    FROM public.alk_response_obligations o2
    WHERE o2.workspace_id = ws AND o2.status = 'late_open' AND o2.supervisor_notified_at IS NULL AND o2.digested_at IS NULL
    GROUP BY 1 LOOP
    CONTINUE WHEN d.sup IS NULL;
    IF alkhoyool_private.lz_notify(d.sup, 'level_zero_digest', d.n||' late replies', d.n||' ردود متأخرة',
         'Customer messages past their reply deadline (lost, closed or retired clients).', 'رسائل عملاء تجاوزت مهلة الرد (عملاء خاسرون أو مغلقون أو مؤرشفون).',
         url, 'level_zero_digest:'||ws||':'||d.sup||':'||bucket, p_now) THEN
      UPDATE public.alk_response_obligations SET digested_at = p_now,
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'digested', 'rule', 'escalation.digest_every_minutes', 'user', d.sup))
      WHERE id = ANY (d.ids);
      digests := digests + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('reassigned', reassigned, 'backup_warned', warned, 'late', late, 'digests', digests);
END $$;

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
  RETURN result;
END $$;

-- ---------------------------------------------------------------- people's actions
-- The assignee, the backup, anyone on shift now, and those who assign work
-- may resolve an obligation they can see.
CREATE FUNCTION alkhoyool_private.response_take(p_id uuid) RETURNS public.alk_response_obligations
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE o public.alk_response_obligations; me uuid := alkhoyool_private.sales_actor();
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM public.alk_response_obligations WHERE id = p_id FOR UPDATE;
  IF o.id IS NULL OR NOT alkhoyool_private.response_visible(o.client_id, o.assigned_user_id, o.backup_user_id) THEN RAISE EXCEPTION 'Unknown obligation' USING ERRCODE = 'P0002'; END IF;
  IF NOT (me = o.assigned_user_id OR me = o.backup_user_id OR alkhoyool_private.sales_manager() OR alkhoyool_private.has('sales', 'followups.assign')
          OR EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(o.workspace_id, NULL, now()) s WHERE s.user_id = me)) THEN
    RAISE EXCEPTION 'Only the assignee, the backup or someone on shift can resolve this' USING ERRCODE = '42501';
  END IF;
  IF o.status NOT IN ('open','late_open') THEN RAISE EXCEPTION 'This message has already been handled'; END IF;
  RETURN o;
END $$;

CREATE FUNCTION alkhoyool_private.response_no_reply(p_id uuid, p_reason text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE o public.alk_response_obligations; me uuid := alkhoyool_private.sales_actor(); note text := nullif(btrim(coalesce(p_note,'')),''); late boolean;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('thanks_or_emoji','spam','duplicate','not_sales','other') THEN RAISE EXCEPTION 'Choose why no reply is needed'; END IF;
  IF p_reason = 'other' AND note IS NULL THEN RAISE EXCEPTION 'A note is required when the reason is "other"'; END IF;
  IF char_length(coalesce(note,'')) > 1000 THEN RAISE EXCEPTION 'The note is too long'; END IF;
  o := alkhoyool_private.response_take(p_id);
  late := o.status = 'late_open' OR (o.due_at IS NOT NULL AND now() > o.due_at);
  UPDATE public.alk_response_obligations SET status = 'no_reply_needed', late_at = CASE WHEN late THEN coalesce(late_at, due_at) END,
    responded_at = now(), responded_by = me, resolution = p_reason, resolution_note = note, updated_at = now(),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'no_reply_needed', 'rule', p_reason, 'by', me))
  WHERE id = o.id RETURNING * INTO o;
  UPDATE public.alk_contacts SET responded_at = o.responded_at, responded_by = me WHERE obligation_id = o.id AND direction = 'inbound';
  RETURN to_jsonb(o);
END $$;

-- "I'll get back to you by …": a promised_answer task for the responder, due
-- when promised; the obligation counts as answered now.
CREATE FUNCTION alkhoyool_private.response_promise(p_id uuid, p_due timestamptz, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE o public.alk_response_obligations; me uuid := alkhoyool_private.sales_actor(); note text := nullif(btrim(coalesce(p_note,'')),''); task uuid; late boolean;
BEGIN
  IF p_due IS NULL OR p_due <= now() THEN RAISE EXCEPTION 'Choose a future time for the answer'; END IF;
  IF note IS NULL THEN RAISE EXCEPTION 'Say what you will get back with'; END IF;
  IF char_length(note) > 1000 THEN RAISE EXCEPTION 'The note is too long'; END IF;
  o := alkhoyool_private.response_take(p_id);
  IF o.client_id IS NULL THEN RAISE EXCEPTION 'Link this conversation to a client first'; END IF;
  task := alkhoyool_private.sales_task(o.client_id, 'promised_answer', p_due, 'promise:'||o.id::text,
    jsonb_build_object('promised_obligation_id', o.id, 'promise_note', note, 'promised_by', me, 'priority', 'high', 'level_zero_rule', 'promised_answer'));
  -- The responder keeps the promise; the original allocation slot is unchanged.
  PERFORM set_config('alk.sales_reassigning', 'true', true);
  UPDATE public.records SET data = data || jsonb_build_object('sales_rep', me, 'handled_by', me, 'routing_reason', 'promised_by_responder',
    'original_allocation_agent', (SELECT agent_id FROM public.alk_sales_allocations WHERE task_id = task),
    'coverage', alkhoyool_private.lz_client_owner(o.client_id) IS DISTINCT FROM me) WHERE id = task;
  PERFORM set_config('alk.sales_reassigning', 'false', true);
  late := o.status = 'late_open' OR (o.due_at IS NOT NULL AND now() > o.due_at);
  UPDATE public.alk_response_obligations SET status = CASE WHEN late THEN 'late_responded' ELSE 'responded' END,
    late_at = CASE WHEN late THEN coalesce(late_at, due_at) END, responded_at = now(), responded_by = me, resolution = 'promised',
    resolution_note = note, promised_task_id = task, updated_at = now(),
    events = events || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'promised', 'rule', 'promised_answer', 'by', me, 'task', task, 'due', p_due))
  WHERE id = o.id RETURNING * INTO o;
  UPDATE public.alk_contacts SET responded_at = o.responded_at, responded_by = me, task_id = task WHERE obligation_id = o.id AND direction = 'inbound';
  RETURN to_jsonb(o);
END $$;

-- Everything My Work and the Overview need, filtered to what the caller sees.
-- p_all: managers (and those who assign work) see every open obligation.
CREATE FUNCTION alkhoyool_private.response_board(p_all boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); ws uuid := alkhoyool_private.workspace_of_kind('sales'); tz text; day0 timestamptz;
  mgr boolean; on_shift boolean; ops jsonb;
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  tz := alkhoyool_private.ws_tz(ws);
  day0 := (now() AT TIME ZONE tz)::date::timestamp AT TIME ZONE tz;
  mgr := alkhoyool_private.sales_manager() OR alkhoyool_private.has('sales', 'followups.assign');
  on_shift := EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(ws, NULL, now()) s WHERE s.user_id = me);
  ops := alkhoyool_private.ws_ops(ws);
  RETURN jsonb_build_object(
    'now', now(), 'timezone', tz, 'is_manager', mgr, 'capture_enabled', (ops->'capture'->>'enabled')::boolean,
    'targets', ops->'targets',
    'obligations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'channel', o.channel, 'company_number', o.company_number,
        'customer_phone', o.customer_phone, 'client_id', o.client_id, 'client_name', c.data->>'client_name', 'client_stage', c.data->>'client_stage',
        'owner_user_id', alkhoyool_private.lz_client_owner(o.client_id), 'first_arrival_at', o.first_arrival_at, 'last_arrival_at', o.last_arrival_at,
        'due_at', o.due_at, 'status', o.status, 'coverage', o.coverage, 'outside_hours', o.outside_hours, 'assigned_user_id', o.assigned_user_id,
        'backup_user_id', o.backup_user_id, 'messages', cardinality(o.source_ids),
        'preview', (SELECT x.detail->>'text' FROM public.alk_contacts x WHERE x.obligation_id = o.id AND x.direction = 'inbound' ORDER BY x.arrived_at DESC LIMIT 1),
        'manychat_contact_id', (SELECT x.detail->>'manychat_contact_id' FROM public.alk_contacts x WHERE x.obligation_id = o.id ORDER BY x.arrived_at DESC LIMIT 1),
        'exception', (SELECT x.exception FROM public.alk_contacts x WHERE x.obligation_id = o.id AND x.exception IS NOT NULL LIMIT 1),
        'mine', o.assigned_user_id = me) ORDER BY o.due_at NULLS LAST, o.first_arrival_at)
      FROM public.alk_response_obligations o LEFT JOIN public.records c ON c.id = o.client_id
      WHERE o.workspace_id = ws AND o.status IN ('open','late_open')
        AND alkhoyool_private.response_visible(o.client_id, o.assigned_user_id, o.backup_user_id)
        AND ((p_all AND mgr) OR o.assigned_user_id = me OR o.backup_user_id = me OR (o.assigned_user_id IS NULL AND (mgr OR on_shift)))), '[]'::jsonb),
    'late_today', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'client_id', o.client_id, 'customer_phone', o.customer_phone,
        'client_name', c.data->>'client_name', 'due_at', o.due_at, 'responded_at', o.responded_at, 'status', o.status, 'assigned_user_id', o.assigned_user_id)
        ORDER BY o.late_at)
      FROM public.alk_response_obligations o LEFT JOIN public.records c ON c.id = o.client_id
      WHERE o.workspace_id = ws AND o.late_at >= day0 AND alkhoyool_private.response_visible(o.client_id, o.assigned_user_id, o.backup_user_id)), '[]'::jsonb),
    'missed_callbacks', coalesce((SELECT jsonb_agg(jsonb_build_object('contact_id', x.id, 'task_id', x.task_id, 'client_id', x.client_id,
        'customer_phone', x.customer_phone, 'client_name', c.data->>'client_name', 'arrived_at', x.arrived_at, 'due_at', t.data->>'scheduled_datetime',
        'sales_rep', t.data->>'sales_rep') ORDER BY x.arrived_at)
      FROM public.alk_contacts x JOIN public.records t ON t.id = x.task_id LEFT JOIN public.records c ON c.id = x.client_id
      WHERE x.workspace_id = ws AND x.outcome = 'missed' AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress','scheduled')
        AND alkhoyool_private.response_visible(x.client_id, alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')), x.owner_user_id)), '[]'::jsonb),
    'health', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.channel_key) FROM alkhoyool_private.channel_health(now()) h), '[]'::jsonb));
END $$;

CREATE FUNCTION public.alk_response_board(p_all boolean DEFAULT false) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.response_board(p_all) $$;
CREATE FUNCTION public.alk_obligation_no_reply_needed(p_id uuid, p_reason text, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.response_no_reply(p_id, p_reason, p_note) $$;
CREATE FUNCTION public.alk_obligation_promise(p_id uuid, p_due_at timestamptz, p_note text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
  SET search_path = pg_catalog, alkhoyool_private, pg_temp AS $$ SELECT alkhoyool_private.response_promise(p_id, p_due_at, p_note) $$;

-- ---------------------------------------------------------------- grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'alkhoyool_private.ws_ops(uuid)', 'alkhoyool_private.lz_uuid(text)', 'alkhoyool_private.lz_client_by_phone(text)', 'alkhoyool_private.lz_client_owner(uuid)',
    'alkhoyool_private.lz_notify(uuid,text,text,text,text,text,text,text,timestamptz)', 'alkhoyool_private.lz_alert(text,text,jsonb)',
    'alkhoyool_private.response_visible(uuid,uuid,uuid)', 'alkhoyool_private.response_due(uuid,timestamptz)', 'alkhoyool_private.callback_due(uuid,timestamptz)',
    'alkhoyool_private.response_route(uuid,uuid,timestamptz)', 'alkhoyool_private.response_category(uuid)',
    'alkhoyool_private.response_satisfy(uuid,text,text,timestamptz,uuid,text,text,uuid)', 'alkhoyool_private.response_arrival(uuid,text,text,text,uuid,uuid,timestamptz)',
    'alkhoyool_private.capture_on(uuid,timestamptz)', 'alkhoyool_private.capture_manychat(public.alkhoyool_manychat_items)', 'alkhoyool_private.capture_manychat_item()',
    'alkhoyool_private.capture_call(public.call_logs)', 'alkhoyool_private.capture_call_log()', 'alkhoyool_private.channel_health(timestamptz)',
    'alkhoyool_private.health_tick(timestamptz)', 'alkhoyool_private.response_tick(timestamptz)', 'alkhoyool_private.response_take(uuid)',
    'alkhoyool_private.response_no_reply(uuid,text,text)', 'alkhoyool_private.response_promise(uuid,timestamptz,text)', 'alkhoyool_private.response_board(boolean)',
    'public.alk_response_board(boolean)', 'public.alk_obligation_no_reply_needed(uuid,text,text)', 'public.alk_obligation_promise(uuid,timestamptz,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- RLS predicates, the health view and the people-facing actions.
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.response_visible(uuid,uuid,uuid)',
    'alkhoyool_private.channel_health(timestamptz)', 'alkhoyool_private.response_no_reply(uuid,text,text)', 'alkhoyool_private.response_promise(uuid,timestamptz,text)',
    'alkhoyool_private.response_board(boolean)', 'public.alk_response_board(boolean)', 'public.alk_obligation_no_reply_needed(uuid,text,text)',
    'public.alk_obligation_promise(uuid,timestamptz,text)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.response_tick(timestamptz)', 'alkhoyool_private.health_tick(timestamptz)', 'alkhoyool_private.channel_health(timestamptz)',
    'alkhoyool_private.ws_ops(uuid)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;

-- ---------------------------------------------------------------- sales catalog
-- Two follow-up types, appended exactly as src/lib/salesProcess/config.ts
-- generates them (config/sales-catalog.json).
UPDATE public.alk_sales_policy SET catalog = jsonb_set(catalog, '{followup_types}', (catalog->'followup_types') || $types$[{"type":"missed_call_callback","label_ar":"معاودة اتصال فائت","label_en":"Missed-call callback","objective_ar":"معاودة الاتصال بعميل لم يُرد على مكالمته خلال المهلة","objective_en":"Call back a customer whose call was missed, within the deadline","primary_channel":"call","context_blocks":["previous_attempts","latest_call_summary","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"callback_reached","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none","note_en":"Record any new sales outcome on the client’s own task","note_ar":"سجّل أي نتيجة بيع جديدة على مهمة العميل نفسها"}},{"value":"no_answer","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay_days":0,"note_en":"Callback unanswered — follow up on WhatsApp","note_ar":"لم يرد على معاودة الاتصال — متابعة عبر واتساب"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"missed_call_callback","use_field":"reschedule_contact_date"}}]},{"type":"promised_answer","label_ar":"رد موعود للعميل","label_en":"Promised answer","objective_ar":"العودة للعميل بالرد الذي وُعد به في الموعد المحدد","objective_en":"Get back to the customer with the answer you promised, on time","primary_channel":"whatsapp","context_blocks":["latest_whatsapp","preference_summary"],"preference_summary_fields":[],"allowed_outcomes":[{"value":"answer_given","requires":{"actual_datetime":true},"next_action_preview":{"kind":"none"}},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"promised_answer","use_field":"reschedule_contact_date"}}]}]$types$::jsonb)
WHERE id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(catalog->'followup_types') t WHERE t->>'type' IN ('missed_call_callback','promised_answer'));

-- Append the new outcome and task-type choices to the follow-up model without
-- touching existing options, fields or history.
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb;
BEGIN
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'followups' LOOP
    new_sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections','[]')) LOOP
      new_fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields','[]')) LOOP
        IF f->>'name' IN ('call_result','followup_type') AND jsonb_typeof(f->'options') = 'array' THEN
          options := f->'options';
          FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN f->>'name' = 'call_result' THEN
            '[{"value":"callback_reached","label_ar":"تم التواصل مع العميل","label_en":"Reached the client"},
              {"value":"answer_given","label_ar":"تم تزويد العميل بالرد","label_en":"Answer given"}]'::jsonb ELSE
            '[{"value":"missed_call_callback","label_ar":"معاودة اتصال فائت","label_en":"Missed-call callback"},
              {"value":"promised_answer","label_ar":"رد موعود للعميل","label_en":"Promised answer"}]'::jsonb END) LOOP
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

NOTIFY pgrst, 'reload schema';
COMMIT;
