-- Sales operating rules (owner decisions, 2026-10-10), forward-only. Builds
-- on the Level Zero migrations (20261010005256 … 20261010033907) and the
-- catalog cleanup 20261010200000; see docs/level-zero.md (sections
-- "Working schedules", "Service rules", "Routing", "Call-button tap",
-- "ManyChat: the customer asks for a salesperson", "Reservation cancelled or
-- expired").
--
-- A. Working schedules replace "shifts with member lists" as the source of
--    who is on duty: a default weekly schedule per Sales role
--    (alk_role_schedules, with the role's coverage kind and level in
--    alk_role_coverage) and per-person overrides (alk_member_schedules:
--    different days/hours, another role on certain days, time off; dated or
--    recurring). ws_windows / ws_on_shift (and through them ws_covered,
--    ws_next_open, ws_period_after, ws_add_covered) and the per-person
--    sales_windows read them. Closures and absences keep working. The seeded
--    shifts and their members are copied into the new model; alk_shifts and
--    alk_shift_members are kept (read-only history), nothing is dropped.
-- B. Service rules (alk_service_rules, versioned in alk_service_rule_versions,
--    audited, saved through alk_coverage_save): reply on the official
--    WhatsApp, first call to a new lead, missed-call callback, inbound calls
--    answered — hours, target minutes and %, responsible role, clock start,
--    outside-hours handling. The response engine, the callback timing and the
--    new-lead first call read them; the Phase 0 targets stay as fallback.
-- C. The WhatsApp clock starts when the customer asks for a salesperson (a
--    configurable ManyChat tag or event captured by the mirror); until that
--    signal is configured and seen, the first message starts it and the board
--    flags it. Bot and flow messages never satisfy an obligation.
-- D. alk_followup_call_tap records the Call-button tap (first tap and every
--    tap, server time) on a follow-up; the new-lead and callback rules measure
--    from it (fallback: the result time, flagged).
-- E. Routing: each rule names who is responsible (a role, or whoever is on
--    duty); task-type roles stay as they are.
-- F. A personal / work WhatsApp number per Sales member (stored only).
-- G. A cancelled or expired reservation keeps the client in the reservation
--    stage with the status «حجز ملغي» / «حجز منتهي» and creates
--    cancelled_reservation_follow_up for the owner the next day (no
--    after-visit call). The live catalog is edited in place.
--
-- Nothing is sent, scheduled or activated: the missed-call apology is a held
-- alk_customer_outbox row (status held_capability_off), capture stays as it
-- is (off unless enabled), alk_ops_tick stays unscheduled. No cron, worker,
-- webhook, external send or isolation change.
BEGIN;

-- ================================================================ A. schedules: tables
-- The coverage kind a role provides while on duty (none = never counted as
-- coverage, e.g. the manager) and whether its holders are primary or backup.
CREATE TABLE public.alk_role_coverage (
  role_id uuid PRIMARY KEY REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  coverage text NOT NULL DEFAULT 'none' CHECK (coverage IN ('customer_service','sales','none')),
  level text NOT NULL DEFAULT 'primary' CHECK (level IN ('primary','backup')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_role_coverage_workspace ON public.alk_role_coverage(workspace_id);

-- A role's default week: one row per range (several ranges per role allowed).
CREATE TABLE public.alk_role_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  -- 0 = Sunday … 6 = Saturday (extract(dow)).
  days smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  start_time time NOT NULL,
  end_time time NOT NULL CHECK (end_time <= '24:00'::time),
  sort int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX alk_role_schedules_role ON public.alk_role_schedules(workspace_id, role_id);

-- A person's overrides:
--   mode work, role_id NULL  their own roles at these days/hours; while any such
--                            row applies on a day it replaces the role defaults
--                            that day (dated rows win over recurring ones)
--   mode work, role_id set   they work that role on these days/hours (added)
--   mode off                 not on duty in these days/hours (subtracted)
-- valid_from / valid_to (dates, inclusive) make a row dated; both empty = recurring.
CREATE TABLE public.alk_member_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role_id uuid REFERENCES public.alk_workspace_roles(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'work' CHECK (mode IN ('work','off')),
  level text CHECK (level IS NULL OR level IN ('primary','backup')),
  days smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  start_time time NOT NULL,
  end_time time NOT NULL CHECK (end_time <= '24:00'::time),
  valid_from date,
  valid_to date,
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from),
  CHECK (mode = 'work' OR role_id IS NULL)
);
CREATE INDEX alk_member_schedules_user ON public.alk_member_schedules(workspace_id, user_id);

-- F. Stored only: no capture, tracking or standards apply to these numbers.
CREATE TABLE public.alk_member_profiles (
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- Canonical KSA mobile (9665XXXXXXXX).
  work_whatsapp text CHECK (work_whatsapp IS NULL OR work_whatsapp ~ '^9665[0-9]{8}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

-- ================================================================ B. service rules: tables
CREATE TABLE public.alk_service_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[a-z0-9_]{1,60}$'),
  label_en text NOT NULL CHECK (char_length(label_en) BETWEEN 1 AND 120),
  label_ar text NOT NULL CHECK (char_length(label_ar) BETWEEN 1 AND 120),
  what text NOT NULL CHECK (what IN ('message_reply','new_lead_first_call','missed_call_callback','inbound_call_answer')),
  channel text NOT NULL CHECK (channel IN ('whatsapp','call')),
  -- Only the official number/channels for now; members' personal numbers are never in scope.
  lines text NOT NULL DEFAULT 'official' CHECK (lines IN ('official')),
  -- Calls: the company numbers that count as official (empty = every company call line).
  official_numbers text[] NOT NULL DEFAULT '{}',
  -- [{"days":[0..6],"start":"HH:MM","end":"HH:MM"}] in the workspace timezone.
  hours jsonb NOT NULL,
  target_minutes int CHECK (target_minutes IS NULL OR target_minutes BETWEEN 1 AND 1440),
  target_pct int NOT NULL DEFAULT 95 CHECK (target_pct BETWEEN 1 AND 100),
  -- 'on_duty' (whoever is on duty, with the task type's roles) or 'role:<key>'.
  responsible text NOT NULL,
  clock_start text NOT NULL CHECK (clock_start IN ('first_message','salesperson_requested','lead_arrival','missed_call','call_arrival')),
  -- How "the customer asked for a salesperson" is recognised (message_reply).
  clock_signal jsonb NOT NULL DEFAULT '{}'::jsonb,
  done_by text NOT NULL CHECK (done_by IN ('human_reply','call_tap','human_answer')),
  -- {"mode":"next_open"|"window"|"not_measured","after_open_minutes":n,"not_before":"HH:MM","due_by":"HH:MM"}
  outside jsonb NOT NULL DEFAULT '{"mode":"not_measured"}'::jsonb,
  -- Missed-call apology (held, never sent): {"enabled":bool,"template_key":..,"message_ar":..,"message_en":..}
  apology jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  -- When the configured clock signal was first captured (NULL = not seen yet → first-message fallback).
  signal_seen_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (workspace_id, key)
);
CREATE UNIQUE INDEX alk_service_rules_one_enabled ON public.alk_service_rules(workspace_id, what) WHERE enabled;

CREATE TABLE public.alk_service_rule_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  rules jsonb NOT NULL,
  saved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (note IS NULL OR char_length(note) <= 500)
);
CREATE INDEX alk_service_rule_versions_saved ON public.alk_service_rule_versions(workspace_id, saved_at DESC);

-- C. "The customer asked for a salesperson" before their message was captured:
-- the next message on the thread opens its obligation with this clock start.
CREATE TABLE public.alk_response_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  company_number text NOT NULL,
  customer_phone text NOT NULL,
  at timestamptz NOT NULL,
  source_id text NOT NULL UNIQUE,
  consumed_at timestamptz,
  obligation_id uuid REFERENCES public.alk_response_obligations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_response_signals_thread ON public.alk_response_signals(workspace_id, company_number, customer_phone, at DESC) WHERE consumed_at IS NULL;

-- Obligations remember which rule set their deadline and what started the clock.
ALTER TABLE public.alk_response_obligations
  ADD COLUMN rule_key text,
  ADD COLUMN clock_started_at timestamptz,
  ADD COLUMN clock_basis text CHECK (clock_basis IS NULL OR clock_basis IN ('first_message','first_message_fallback','salesperson_requested','human_conversation'));

-- The missed-call apology joins the held customer messages (still no sender).
ALTER TABLE public.alk_customer_outbox DROP CONSTRAINT alk_customer_outbox_kind_check;
ALTER TABLE public.alk_customer_outbox ADD CONSTRAINT alk_customer_outbox_kind_check
  CHECK (kind IN ('outside_hours_ack','sequence_step','appointment_reminder','missed_call_apology'));

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_role_coverage','alk_role_schedules','alk_member_schedules','alk_member_profiles','alk_service_rules',
    'alk_service_rule_versions','alk_response_signals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
  -- Participants read schedules and rules (My Work, dashboards); writes only through alk_coverage_save.
  FOREACH t IN ARRAY ARRAY['alk_role_coverage','alk_role_schedules','alk_member_schedules','alk_service_rules'] LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY alk_access_read ON public.%I FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_workspace_participant(workspace_id)))', t);
  END LOOP;
END $rls$;
-- Personal numbers: the person and those who configure the workspace.
GRANT SELECT ON public.alk_member_profiles TO authenticated;
CREATE POLICY alk_access_read ON public.alk_member_profiles FOR SELECT TO authenticated
  USING (user_id = (SELECT alkhoyool_private.app_user_id()) OR (SELECT alkhoyool_private.can_configure(workspace_id)));
GRANT SELECT ON public.alk_service_rule_versions TO authenticated;
CREATE POLICY alk_access_read ON public.alk_service_rule_versions FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.can_configure(workspace_id)));

-- ================================================================ A. schedules: who is on duty
-- Every duty window in [p_from, p_to) in the workspace timezone, closures cut out:
--   source 'role'          the role's own hours (no person) — "when the role works"
--   source 'role_default'  a holder of the role on the role's hours (days without a personal schedule)
--   source 'personal'      a person's own schedule, once per coverage role they hold
--   source 'role_on_day'   a person working another role on certain days
-- A person's "off" rows are cut out of their windows. Only explicit roles of
-- active members of active accounts count (never the workspace default role).
CREATE FUNCTION alkhoyool_private.ws_duty(p_ws uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (source_id uuid, user_id uuid, role_id uuid, coverage text, level text, source text, joined timestamptz, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH tz AS (SELECT alkhoyool_private.ws_tz(p_ws) AS z),
  span AS (
    SELECT g::date AS day, extract(dow FROM g)::smallint AS dow FROM tz,
      generate_series(((p_from AT TIME ZONE tz.z)::date - 1)::timestamp, ((p_to AT TIME ZONE tz.z)::date + 1)::timestamp, interval '1 day') g),
  rc AS (SELECT c.role_id, c.coverage, c.level FROM public.alk_role_coverage c WHERE c.workspace_id = p_ws AND c.coverage <> 'none'),
  members AS (
    SELECT m.id AS member_id, m.user_id, m.created_at AS joined FROM public.alk_workspace_members m
      JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.workspace_id = p_ws AND m.status = 'active'),
  held AS (SELECT m.user_id, m.joined, mr.role_id FROM members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.member_id),
  ms AS (
    SELECT s.id, s.user_id, s.role_id, s.mode, s.level, s.days, s.start_time, s.end_time,
      (s.valid_from IS NOT NULL OR s.valid_to IS NOT NULL) AS dated, d.day, d.dow
    FROM public.alk_member_schedules s CROSS JOIN span d
    WHERE s.workspace_id = p_ws AND (s.valid_from IS NULL OR s.valid_from <= d.day) AND (s.valid_to IS NULL OR d.day <= s.valid_to)),
  -- The personal schedule that applies on a day: dated rows win over recurring ones.
  own AS (
    SELECT x.* FROM ms x
     WHERE x.role_id IS NULL AND x.mode = 'work'
       AND (x.dated OR NOT EXISTS (SELECT 1 FROM ms y WHERE y.user_id = x.user_id AND y.day = x.day AND y.role_id IS NULL AND y.mode = 'work' AND y.dated))),
  own_days AS (SELECT DISTINCT o.user_id, o.day FROM own o),
  occ AS (
    SELECT rs.id AS source_id, NULL::uuid AS user_id, rs.role_id, rc.coverage, rc.level, 'role'::text AS source, NULL::timestamptz AS joined, d.day,
      tstzrange((d.day + rs.start_time) AT TIME ZONE tz.z, (d.day + rs.end_time) AT TIME ZONE tz.z, '[)') AS r
    FROM public.alk_role_schedules rs JOIN rc ON rc.role_id = rs.role_id CROSS JOIN span d CROSS JOIN tz
    WHERE rs.workspace_id = p_ws AND d.dow = ANY (rs.days)
    UNION ALL
    SELECT rs.id, h.user_id, rs.role_id, rc.coverage, rc.level, 'role_default', h.joined, d.day,
      tstzrange((d.day + rs.start_time) AT TIME ZONE tz.z, (d.day + rs.end_time) AT TIME ZONE tz.z, '[)')
    FROM held h JOIN rc ON rc.role_id = h.role_id JOIN public.alk_role_schedules rs ON rs.role_id = h.role_id CROSS JOIN span d CROSS JOIN tz
    WHERE d.dow = ANY (rs.days) AND NOT EXISTS (SELECT 1 FROM own_days o WHERE o.user_id = h.user_id AND o.day = d.day)
    UNION ALL
    SELECT o.id, o.user_id, h.role_id, rc.coverage, coalesce(o.level, rc.level), 'personal', h.joined, o.day,
      tstzrange((o.day + o.start_time) AT TIME ZONE tz.z, (o.day + o.end_time) AT TIME ZONE tz.z, '[)')
    FROM own o JOIN held h ON h.user_id = o.user_id JOIN rc ON rc.role_id = h.role_id CROSS JOIN tz
    WHERE o.dow = ANY (o.days)
    UNION ALL
    SELECT x.id, x.user_id, x.role_id, rc.coverage, coalesce(x.level, rc.level), 'role_on_day', m.joined, x.day,
      tstzrange((x.day + x.start_time) AT TIME ZONE tz.z, (x.day + x.end_time) AT TIME ZONE tz.z, '[)')
    FROM ms x JOIN members m ON m.user_id = x.user_id JOIN rc ON rc.role_id = x.role_id CROSS JOIN tz
    WHERE x.role_id IS NOT NULL AND x.mode = 'work' AND x.dow = ANY (x.days)
  )
  SELECT o.source_id, o.user_id, o.role_id, o.coverage, o.level, o.source, o.joined, lower(x), upper(x)
  FROM occ o CROSS JOIN tz
  CROSS JOIN LATERAL unnest(
    tstzmultirange(o.r)
    - coalesce((
      SELECT range_agg(CASE WHEN c.from_time IS NULL
        THEN tstzrange(o.day::timestamp AT TIME ZONE tz.z, (o.day + 1)::timestamp AT TIME ZONE tz.z, '[)')
        ELSE tstzrange((o.day + c.from_time) AT TIME ZONE tz.z, (o.day + c.to_time) AT TIME ZONE tz.z, '[)') END)
      FROM public.alk_workspace_closures c
      WHERE c.workspace_id = p_ws AND o.day BETWEEN c.starts_on AND c.ends_on AND (c.coverage IS NULL OR c.coverage = o.coverage)), '{}'::tstzmultirange)
    - CASE WHEN o.user_id IS NULL THEN '{}'::tstzmultirange ELSE coalesce((
      SELECT range_agg(tstzrange((f.day + f.start_time) AT TIME ZONE tz.z, (f.day + f.end_time) AT TIME ZONE tz.z, '[)'))
      FROM ms f WHERE f.user_id = o.user_id AND f.day = o.day AND f.mode = 'off' AND f.dow = ANY (f.days)), '{}'::tstzmultirange) END
  ) x
  WHERE upper(x) > p_from AND lower(x) < p_to
$$;

-- Covered windows (the hours anyone may be on duty): every coverage role's
-- own hours plus people's personal and other-role windows, closures cut out.
-- Same signature as Phase 0 (shift_id = the schedule row); p_coverage NULL = any.
CREATE OR REPLACE FUNCTION alkhoyool_private.ws_windows(p_ws uuid, p_coverage text, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (shift_id uuid, coverage text, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT d.source_id, d.coverage, d.starts_at, d.ends_at FROM alkhoyool_private.ws_duty(p_ws, p_from, p_to) d
   WHERE d.source IN ('role','personal','role_on_day') AND (p_coverage IS NULL OR d.coverage = p_coverage)
$$;

-- People on duty at p_at, primaries first (then by membership age). An absent
-- person is replaced by their cover (covering_for names the absent person);
-- an absent person without a cover is left out. Same signature as Phase 0.
CREATE OR REPLACE FUNCTION alkhoyool_private.ws_on_shift(p_ws uuid, p_coverage text, p_at timestamptz)
RETURNS TABLE (user_id uuid, level text, covering_for uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH staffed AS (
    SELECT d.user_id, min(CASE WHEN d.level = 'primary' THEN 0 ELSE 1 END) AS lv, min(d.joined) AS joined
      FROM alkhoyool_private.ws_duty(p_ws, p_at, p_at + interval '1 second') d
     WHERE d.user_id IS NOT NULL AND d.starts_at <= p_at AND p_at < d.ends_at AND (p_coverage IS NULL OR d.coverage = p_coverage)
     GROUP BY d.user_id
  ), absent AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, a.cover_user_id FROM public.alk_member_absences a
     WHERE a.workspace_id = p_ws AND a.starts_at <= p_at AND p_at < a.ends_at
     ORDER BY a.user_id, a.starts_at DESC
  ), people AS (
    SELECT st.user_id, st.lv, st.joined, NULL::uuid AS covering_for FROM staffed st
     WHERE NOT EXISTS (SELECT 1 FROM absent a WHERE a.user_id = st.user_id)
    UNION ALL
    SELECT a.cover_user_id, st.lv, st.joined, st.user_id FROM staffed st JOIN absent a ON a.user_id = st.user_id
     WHERE a.cover_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM absent a2 WHERE a2.user_id = a.cover_user_id)
  ), one AS (
    SELECT DISTINCT ON (p.user_id) p.user_id, p.lv, p.joined, p.covering_for FROM people p
      JOIN public.users u ON u.id = p.user_id AND u.is_active
     ORDER BY p.user_id, p.lv, p.covering_for NULLS FIRST, p.joined
  )
  SELECT one.user_id, CASE WHEN one.lv = 0 THEN 'primary' ELSE 'backup' END, one.covering_for FROM one ORDER BY one.lv, one.joined, one.user_id
$$;

-- Covered windows for a person (planned work is moved into them): their own
-- duty windows; without any in the range, the coverage of their roles (role
-- coverage, else config.coverage_by_role, else config.default_coverage).
-- p_coverage forces a kind ('any' = every kind). Same signature as Phase 3.
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_windows(p_ws uuid, p_user uuid, p_coverage text, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cfg jsonb; kind text;
BEGIN
  IF p_coverage = 'any' OR (p_user IS NULL AND p_coverage IS NULL) THEN
    RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, NULL, p_from, p_to) w; RETURN;
  END IF;
  IF p_coverage IN ('sales','customer_service') THEN
    RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_from, p_to) w; RETURN;
  END IF;
  RETURN QUERY SELECT d.starts_at, d.ends_at FROM alkhoyool_private.ws_duty(p_ws, p_from, p_to) d WHERE d.user_id = p_user AND d.source <> 'role';
  IF FOUND THEN RETURN; END IF;
  SELECT c.coverage INTO kind FROM public.alk_role_coverage c
   WHERE c.role_id IN (SELECT alkhoyool_private.user_role_ids(p_ws, p_user)) AND c.coverage <> 'none'
   ORDER BY (c.coverage = 'sales') DESC LIMIT 1;
  IF kind IS NULL THEN
    cfg := alkhoyool_private.sales_config();
    SELECT cfg->'coverage_by_role'->>r.key INTO kind FROM public.alk_workspace_roles r
     WHERE r.id IN (SELECT alkhoyool_private.user_role_ids(p_ws, p_user)) AND cfg->'coverage_by_role' ? r.key ORDER BY r.key LIMIT 1;
    kind := coalesce(kind, cfg->>'default_coverage');
  END IF;
  RETURN QUERY SELECT w.starts_at, w.ends_at FROM alkhoyool_private.ws_windows(p_ws, kind, p_from, p_to) w;
END $$;

-- ================================================================ B. service rules: validation and time
CREATE FUNCTION alkhoyool_private.sr_hhmm(p text, p_allow24 boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(p ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR (p_allow24 AND p = '24:00'), false) $$;

-- The one place a service rule is validated and defaulted. Unknown keys are
-- rejected; read-only fields of a loaded rule (id, signal_seen_at, …) are
-- accepted and ignored so the screen can send a rule back as it got it.
CREATE FUNCTION alkhoyool_private.sr_normalize(p_ws uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE k text; what text; hours jsonb := '[]'::jsonb; x jsonb; days jsonb; o jsonb; out_o jsonb; sig jsonb; out_sig jsonb := '{}'::jsonb; ap jsonb; out_ap jsonb := '{}'::jsonb;
  v numeric; resp text; nums text[] := '{}'; n text; mode text; tmin int; pct int; label text; allowed_clock text[]; allowed_modes text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'A service rule must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('id','key','label_en','label_ar','what','channel','lines','official_numbers','hours','target_minutes','target_pct','responsible','clock_start',
                 'clock_signal','done_by','outside','apology','enabled','sort','workspace_id','signal_seen_at','updated_at','updated_by') THEN
      RAISE EXCEPTION 'Unknown service rule setting %', k; END IF;
  END LOOP;
  IF coalesce(p->>'key','') !~ '^[a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'A service rule needs a key (a-z, 0-9, _)'; END IF;
  label := p->>'key';
  IF char_length(btrim(coalesce(p->>'label_en',''))) NOT BETWEEN 1 AND 120 OR char_length(btrim(coalesce(p->>'label_ar',''))) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Service rule %: give it an English and an Arabic name (up to 120 characters)', label; END IF;
  what := p->>'what';
  IF what IS NULL OR what NOT IN ('message_reply','new_lead_first_call','missed_call_callback','inbound_call_answer') THEN
    RAISE EXCEPTION 'Service rule %: what must be message_reply, new_lead_first_call, missed_call_callback or inbound_call_answer', label; END IF;
  IF coalesce(p->>'lines','official') <> 'official' THEN RAISE EXCEPTION 'Service rule %: only the official number and channels are measured for now', label; END IF;

  -- Calls may name the company numbers that count as official.
  IF p ? 'official_numbers' AND p->'official_numbers' <> 'null'::jsonb THEN
    IF jsonb_typeof(p->'official_numbers') <> 'array' OR jsonb_array_length(p->'official_numbers') > 20 THEN
      RAISE EXCEPTION 'Service rule %: official numbers must be a list (up to 20)', label; END IF;
    FOR n IN SELECT jsonb_array_elements_text(p->'official_numbers') LOOP
      CONTINUE WHEN btrim(n) = '';
      IF what = 'message_reply' THEN RAISE EXCEPTION 'Service rule %: the official WhatsApp is the ManyChat line; numbers apply to calls only', label; END IF;
      IF public.ksa_phone_canon(n) IS NULL OR public.ksa_phone_canon(n) !~ '^966[0-9]{8,9}$' THEN RAISE EXCEPTION 'Service rule %: % is not a valid KSA number', label, n; END IF;
      nums := nums || public.ksa_phone_canon(n);
    END LOOP;
  END IF;

  -- Hours: 1–14 ranges, each with days and HH:MM–HH:MM (end up to 24:00).
  IF jsonb_typeof(p->'hours') <> 'array' OR jsonb_array_length(p->'hours') NOT BETWEEN 1 AND 14 THEN
    RAISE EXCEPTION 'Service rule %: give 1 to 14 day/hour ranges', label; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p->'hours') LOOP
    days := x->'days';
    IF jsonb_typeof(x) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(x) y WHERE y NOT IN ('days','start','end'))
       OR jsonb_typeof(days) <> 'array' OR jsonb_array_length(days) NOT BETWEEN 1 AND 7
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(days) e WHERE jsonb_typeof(e) <> 'number' OR (e #>> '{}') !~ '^[0-6]$')
       OR (SELECT count(*) <> count(DISTINCT e #>> '{}') FROM jsonb_array_elements(days) e)
       OR NOT alkhoyool_private.sr_hhmm(x->>'start', false) OR NOT alkhoyool_private.sr_hhmm(x->>'end', true)
       OR (x->>'end')::time <= (x->>'start')::time THEN
      RAISE EXCEPTION 'Service rule %: every range needs days (0 = Sunday … 6 = Saturday) and a start before its end (HH:MM, up to 24:00)', label;
    END IF;
    hours := hours || jsonb_build_array(jsonb_build_object('days', (SELECT jsonb_agg((e #>> '{}')::int ORDER BY (e #>> '{}')::int) FROM jsonb_array_elements(days) e),
      'start', x->>'start', 'end', x->>'end'));
  END LOOP;

  IF what = 'inbound_call_answer' THEN
    IF nullif(p->>'target_minutes','') IS NOT NULL THEN RAISE EXCEPTION 'Service rule %: the answer rate has a percentage target only', label; END IF;
    tmin := NULL;
  ELSE
    BEGIN v := (p->>'target_minutes')::numeric; EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < 1 OR v > 1440 THEN RAISE EXCEPTION 'Service rule %: the target must be 1–1440 minutes', label; END IF;
    tmin := v::int;
  END IF;
  BEGIN v := coalesce((p->>'target_pct')::numeric, 95); EXCEPTION WHEN OTHERS THEN v := NULL; END;
  IF v IS NULL OR v <> round(v) OR v < 1 OR v > 100 THEN RAISE EXCEPTION 'Service rule %: the target percentage must be 1–100', label; END IF;
  pct := v::int;

  resp := coalesce(nullif(p->>'responsible',''), 'on_duty');
  IF resp <> 'on_duty' AND NOT (resp ~ '^role:[a-z0-9_]{1,60}$' AND EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key = substr(resp, 6))) THEN
    RAISE EXCEPTION 'Service rule %: responsible must be on_duty or role:<an existing role>', label; END IF;

  allowed_clock := CASE what WHEN 'message_reply' THEN ARRAY['first_message','salesperson_requested'] WHEN 'new_lead_first_call' THEN ARRAY['lead_arrival']
    WHEN 'missed_call_callback' THEN ARRAY['missed_call'] ELSE ARRAY['call_arrival'] END;
  IF NOT coalesce(p->>'clock_start', allowed_clock[1]) = ANY (allowed_clock) THEN
    RAISE EXCEPTION 'Service rule %: the clock can start at %', label, array_to_string(allowed_clock, ' or '); END IF;

  -- How "the customer asked for a salesperson" is recognised in the ManyChat mirror.
  sig := coalesce(p->'clock_signal', '{}'::jsonb);
  IF what = 'message_reply' THEN
    IF jsonb_typeof(sig) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(sig) y WHERE y NOT IN ('kind','value','event_type','field','human_session_hours')) THEN
      RAISE EXCEPTION 'Service rule %: the signal has kind, value, event_type, field and human_session_hours', label; END IF;
    IF coalesce(sig->>'kind','none') NOT IN ('none','tag','event') THEN RAISE EXCEPTION 'Service rule %: the signal kind is none, tag or event', label; END IF;
    IF char_length(coalesce(sig->>'value','')) > 120 THEN RAISE EXCEPTION 'Service rule %: the signal value is too long', label; END IF;
    IF coalesce(sig->>'event_type','') !~ '^([a-z0-9_]{1,60})?$' THEN RAISE EXCEPTION 'Service rule %: the event type is a ManyChat event name (a-z, 0-9, _)', label; END IF;
    IF coalesce(sig->>'field','') !~ '^([A-Za-z0-9_.]{1,60})?$' THEN RAISE EXCEPTION 'Service rule %: the field is a key of the ManyChat event (letters, digits, _ and .)', label; END IF;
    IF coalesce(sig->>'kind','none') = 'event' AND coalesce(sig->>'event_type','') = '' THEN RAISE EXCEPTION 'Service rule %: name the ManyChat event type', label; END IF;
    BEGIN v := coalesce((sig->>'human_session_hours')::numeric, 24); EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < 1 OR v > 168 THEN RAISE EXCEPTION 'Service rule %: a conversation with a person lasts 1–168 hours', label; END IF;
    out_sig := jsonb_build_object('kind', coalesce(sig->>'kind','none'), 'value', btrim(coalesce(sig->>'value','')),
      'event_type', coalesce(nullif(sig->>'event_type',''), CASE WHEN sig->>'kind' = 'tag' THEN 'tag_added' ELSE '' END),
      'field', coalesce(sig->>'field',''), 'human_session_hours', v::int);
  END IF;

  -- Outside the rule's hours.
  o := coalesce(p->'outside', '{}'::jsonb);
  IF jsonb_typeof(o) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(o) y WHERE y NOT IN ('mode','after_open_minutes','not_before','due_by')) THEN
    RAISE EXCEPTION 'Service rule %: outside hours has mode, after_open_minutes, not_before and due_by', label; END IF;
  allowed_modes := CASE what WHEN 'inbound_call_answer' THEN ARRAY['not_measured'] ELSE ARRAY['next_open','window','not_measured'] END;
  mode := coalesce(nullif(o->>'mode',''), allowed_modes[1]);
  IF NOT mode = ANY (allowed_modes) THEN RAISE EXCEPTION 'Service rule %: outside hours must be %', label, array_to_string(allowed_modes, ', '); END IF;
  BEGIN v := coalesce((o->>'after_open_minutes')::numeric, 15); EXCEPTION WHEN OTHERS THEN v := NULL; END;
  IF v IS NULL OR v <> round(v) OR v < 0 OR v > 240 THEN RAISE EXCEPTION 'Service rule %: due 0–240 minutes after the opening', label; END IF;
  out_o := jsonb_build_object('mode', mode, 'after_open_minutes', v::int);
  IF mode = 'window' THEN
    IF NOT alkhoyool_private.sr_hhmm(o->>'not_before', false) OR NOT alkhoyool_private.sr_hhmm(o->>'due_by', false) OR (o->>'due_by')::time < (o->>'not_before')::time THEN
      RAISE EXCEPTION 'Service rule %: the outside-hours window needs "not before" and "due by" times (HH:MM, due by not earlier)', label; END IF;
    out_o := out_o || jsonb_build_object('not_before', o->>'not_before', 'due_by', o->>'due_by');
  END IF;

  -- The missed-call apology: a held message only (sending stays off).
  ap := coalesce(p->'apology', '{}'::jsonb);
  IF what = 'missed_call_callback' THEN
    IF jsonb_typeof(ap) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(ap) y WHERE y NOT IN ('enabled','template_key','message_ar','message_en')) THEN
      RAISE EXCEPTION 'Service rule %: the apology has enabled, template_key, message_ar and message_en', label; END IF;
    IF ap ? 'enabled' AND jsonb_typeof(ap->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'Service rule %: apology enabled must be true or false', label; END IF;
    IF coalesce(nullif(ap->>'template_key',''), 'missed_call_apology') !~ '^[a-z0-9_]{1,80}$' THEN RAISE EXCEPTION 'Service rule %: the apology template is a short key (a-z, 0-9, _)', label; END IF;
    IF char_length(coalesce(ap->>'message_ar','')) > 1000 OR char_length(coalesce(ap->>'message_en','')) > 1000 THEN RAISE EXCEPTION 'Service rule %: the apology message is too long', label; END IF;
    IF coalesce((ap->>'enabled')::boolean, false) AND btrim(coalesce(ap->>'message_ar','')) = '' AND btrim(coalesce(ap->>'message_en','')) = '' THEN
      RAISE EXCEPTION 'Service rule %: write the apology message', label; END IF;
    out_ap := jsonb_build_object('enabled', coalesce((ap->>'enabled')::boolean, false), 'template_key', coalesce(nullif(ap->>'template_key',''), 'missed_call_apology'),
      'message_ar', coalesce(ap->>'message_ar',''), 'message_en', coalesce(ap->>'message_en',''));
  ELSIF ap <> '{}'::jsonb AND ap <> 'null'::jsonb THEN
    RAISE EXCEPTION 'Service rule %: only the missed-call rule has an apology message', label;
  END IF;

  IF p ? 'enabled' AND jsonb_typeof(p->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'Service rule %: enabled must be true or false', label; END IF;
  BEGIN v := coalesce((p->>'sort')::numeric, 0); EXCEPTION WHEN OTHERS THEN v := NULL; END;
  IF v IS NULL OR v <> round(v) OR v < 0 OR v > 1000 THEN RAISE EXCEPTION 'Service rule %: sort must be 0–1000', label; END IF;

  RETURN jsonb_build_object('key', p->>'key', 'label_en', btrim(p->>'label_en'), 'label_ar', btrim(p->>'label_ar'), 'what', what,
    'channel', CASE WHEN what = 'message_reply' THEN 'whatsapp' ELSE 'call' END, 'lines', 'official',
    'official_numbers', to_jsonb(CASE WHEN what = 'message_reply' THEN '{}'::text[] ELSE ARRAY(SELECT DISTINCT u FROM unnest(nums) u ORDER BY u) END),
    'hours', hours, 'target_minutes', tmin, 'target_pct', pct, 'responsible', resp,
    'clock_start', coalesce(p->>'clock_start', allowed_clock[1]), 'clock_signal', out_sig,
    'done_by', CASE what WHEN 'message_reply' THEN 'human_reply' WHEN 'inbound_call_answer' THEN 'human_answer' ELSE 'call_tap' END,
    'outside', out_o, 'apology', out_ap, 'enabled', coalesce((p->>'enabled')::boolean, true), 'sort', coalesce((p->>'sort')::int, 0));
END $$;

-- The rule in force for one kind of work (NULL = none enabled → the Phase 0 settings apply).
CREATE FUNCTION alkhoyool_private.sr_rule(p_ws uuid, p_what text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT to_jsonb(r) FROM public.alk_service_rules r WHERE r.workspace_id = p_ws AND r.what = p_what AND r.enabled ORDER BY r.sort, r.key LIMIT 1 $$;

-- The coverage kind of the rule's responsible role (NULL for "whoever is on duty").
CREATE FUNCTION alkhoyool_private.sr_coverage(p_ws uuid, p_rule jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE WHEN p_rule->>'responsible' LIKE 'role:%' THEN (
    SELECT nullif(c.coverage, 'none') FROM public.alk_workspace_roles r JOIN public.alk_role_coverage c ON c.role_id = r.id
     WHERE r.workspace_id = p_ws AND r.key = substr(p_rule->>'responsible', 6)) END $$;

-- A configured "asks for a salesperson" signal (a tag name/ID or an event type).
CREATE FUNCTION alkhoyool_private.sr_signal_configured(p_rule jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(p_rule->>'clock_start' = 'salesperson_requested' AND CASE p_rule->'clock_signal'->>'kind'
    WHEN 'tag' THEN coalesce(p_rule->'clock_signal'->>'value','') <> ''
    WHEN 'event' THEN coalesce(p_rule->'clock_signal'->>'event_type','') <> '' ELSE false END, false) $$;

-- The rule's own hours in [p_from, p_to), closures cut out (closures for every
-- coverage, or for the coverage of the rule's responsible role).
CREATE FUNCTION alkhoyool_private.sr_windows(p_ws uuid, p_rule jsonb, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH tz AS (SELECT alkhoyool_private.ws_tz(p_ws) AS z),
  kind AS (SELECT alkhoyool_private.sr_coverage(p_ws, p_rule) AS k),
  span AS (
    SELECT g::date AS day, extract(dow FROM g)::int AS dow FROM tz,
      generate_series(((p_from AT TIME ZONE tz.z)::date - 1)::timestamp, ((p_to AT TIME ZONE tz.z)::date + 1)::timestamp, interval '1 day') g),
  h AS (SELECT x->'days' AS days, (x->>'start')::time AS s, (x->>'end')::time AS e FROM jsonb_array_elements(coalesce(p_rule->'hours','[]'::jsonb)) x),
  occ AS (
    SELECT d.day, tstzrange((d.day + h.s) AT TIME ZONE tz.z, (d.day + h.e) AT TIME ZONE tz.z, '[)') AS r
    FROM h CROSS JOIN span d CROSS JOIN tz WHERE h.days @> to_jsonb(d.dow))
  SELECT lower(x), upper(x) FROM occ CROSS JOIN tz CROSS JOIN kind
  CROSS JOIN LATERAL unnest(tstzmultirange(occ.r) - coalesce((
    SELECT range_agg(CASE WHEN c.from_time IS NULL
      THEN tstzrange(occ.day::timestamp AT TIME ZONE tz.z, (occ.day + 1)::timestamp AT TIME ZONE tz.z, '[)')
      ELSE tstzrange((occ.day + c.from_time) AT TIME ZONE tz.z, (occ.day + c.to_time) AT TIME ZONE tz.z, '[)') END)
    FROM public.alk_workspace_closures c
    WHERE c.workspace_id = p_ws AND occ.day BETWEEN c.starts_on AND c.ends_on AND (c.coverage IS NULL OR c.coverage = kind.k)), '{}'::tstzmultirange)) x
  WHERE upper(x) > p_from AND lower(x) < p_to
$$;

CREATE FUNCTION alkhoyool_private.sr_covered(p_ws uuid, p_rule jsonb, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM alkhoyool_private.sr_windows(p_ws, p_rule, p_at, p_at + interval '1 second') w WHERE w.starts_at <= p_at AND p_at < w.ends_at) $$;

CREATE FUNCTION alkhoyool_private.sr_next_open(p_ws uuid, p_rule jsonb, p_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT min(greatest(w.starts_at, p_at)) FROM alkhoyool_private.sr_windows(p_ws, p_rule, p_at, p_at + interval '31 days') w WHERE w.ends_at > p_at $$;

-- Minutes of the rule's hours added to p_at (a deadline that pauses outside them).
CREATE FUNCTION alkhoyool_private.sr_add_covered(p_ws uuid, p_rule jsonb, p_at timestamptz, p_minutes numeric) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE remaining interval := make_interval(secs => (greatest(p_minutes, 0) * 60)::double precision); cursor_at timestamptz := p_at; s timestamptz; w record;
BEGIN
  FOR w IN SELECT x.starts_at, x.ends_at FROM alkhoyool_private.sr_windows(p_ws, p_rule, p_at, p_at + interval '62 days') x
            WHERE x.ends_at > p_at ORDER BY x.starts_at, x.ends_at LOOP
    s := greatest(w.starts_at, cursor_at);
    CONTINUE WHEN s >= w.ends_at;
    IF w.ends_at - s >= remaining THEN RETURN s + remaining; END IF;
    remaining := remaining - (w.ends_at - s);
    cursor_at := w.ends_at;
  END LOOP;
  RETURN NULL;
END $$;

-- When work that arrives at p_at under this rule is scheduled and due:
--   inside the hours   scheduled now, due after target_minutes of the rule's hours
--   outside, next_open scheduled at the next opening, due after_open_minutes later
--   outside, window    on the day of the next opening: scheduled not before
--                      not_before (nor before the opening), due by due_by — or
--                      after_open_minutes after that day's first opening if later
--   outside, not_measured  scheduled at the next opening, no deadline
-- E.g. 08–22 Sun–Thu / 16–22 Fri–Sat, window 12:00–13:00, +5: Sun 02:00 →
-- 12:00 / 13:00; Thu 23:00 → Fri 16:00 / 16:05; Sun 07:30 → 12:00 / 13:00.
CREATE FUNCTION alkhoyool_private.sr_due(p_ws uuid, p_rule jsonb, p_at timestamptz,
  OUT scheduled_at timestamptz, OUT due_at timestamptz, OUT inside boolean, OUT next_open timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE tz text := alkhoyool_private.ws_tz(p_ws); o jsonb := coalesce(p_rule->'outside', '{}'::jsonb); after interval; day date; first_open timestamptz;
BEGIN
  IF p_rule IS NULL THEN RETURN; END IF;
  after := make_interval(mins => coalesce((o->>'after_open_minutes')::int, 0));
  IF alkhoyool_private.sr_covered(p_ws, p_rule, p_at) THEN
    inside := true; scheduled_at := p_at; next_open := p_at;
    due_at := CASE WHEN nullif(p_rule->>'target_minutes','') IS NOT NULL THEN alkhoyool_private.sr_add_covered(p_ws, p_rule, p_at, (p_rule->>'target_minutes')::numeric) END;
    RETURN;
  END IF;
  inside := false;
  next_open := alkhoyool_private.sr_next_open(p_ws, p_rule, p_at);
  IF next_open IS NULL THEN scheduled_at := p_at; RETURN; END IF;
  IF o->>'mode' = 'window' THEN
    day := (next_open AT TIME ZONE tz)::date;
    SELECT min(w.starts_at) INTO first_open FROM alkhoyool_private.sr_windows(p_ws, p_rule, day::timestamp AT TIME ZONE tz, (day + 1)::timestamp AT TIME ZONE tz) w
     WHERE (w.starts_at AT TIME ZONE tz)::date = day;
    scheduled_at := greatest((day + (o->>'not_before')::time) AT TIME ZONE tz, next_open);
    due_at := greatest((day + (o->>'due_by')::time) AT TIME ZONE tz, coalesce(first_open, next_open) + after, next_open + after);
  ELSIF o->>'mode' = 'next_open' THEN
    scheduled_at := next_open; due_at := next_open + after;
  ELSE
    scheduled_at := next_open; due_at := NULL;
  END IF;
END $$;

-- Holders of a role (explicit roles of active members), absent people
-- replaced by their cover, on-duty people first, then by membership age.
CREATE FUNCTION alkhoyool_private.sr_people(p_ws uuid, p_role_key text, p_at timestamptz)
RETURNS TABLE (user_id uuid, covering_for uuid, on_duty boolean, joined timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH holders AS (
    SELECT DISTINCT m.user_id, m.created_at AS joined FROM public.alk_workspace_members m
      JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
      JOIN public.alk_workspace_roles r ON r.id = mr.role_id AND r.key = p_role_key
      JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.workspace_id = p_ws AND m.status = 'active'),
  absent AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, a.cover_user_id FROM public.alk_member_absences a
     WHERE a.workspace_id = p_ws AND a.starts_at <= p_at AND p_at < a.ends_at ORDER BY a.user_id, a.starts_at DESC),
  people AS (
    SELECT h.user_id, NULL::uuid AS covering_for, h.joined FROM holders h WHERE NOT EXISTS (SELECT 1 FROM absent a WHERE a.user_id = h.user_id)
    UNION ALL
    SELECT a.cover_user_id, h.user_id, h.joined FROM holders h JOIN absent a ON a.user_id = h.user_id
     WHERE a.cover_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM absent a2 WHERE a2.user_id = a.cover_user_id)),
  duty AS (SELECT s.user_id FROM alkhoyool_private.ws_on_shift(p_ws, NULL, p_at) s),
  one AS (SELECT DISTINCT ON (p.user_id) p.user_id, p.covering_for, p.joined FROM people p JOIN public.users u ON u.id = p.user_id AND u.is_active
           ORDER BY p.user_id, p.covering_for NULLS FIRST, p.joined)
  SELECT one.user_id, one.covering_for, EXISTS (SELECT 1 FROM duty d WHERE d.user_id = one.user_id), one.joined FROM one
   ORDER BY EXISTS (SELECT 1 FROM duty d WHERE d.user_id = one.user_id) DESC, one.joined, one.user_id
$$;

-- A member's personal / work number: never in scope of capture or rules.
CREATE FUNCTION alkhoyool_private.sr_personal_number(p_ws uuid, p_phone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT p_phone IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_member_profiles mp WHERE mp.workspace_id = p_ws AND mp.work_whatsapp = p_phone) $$;

-- ================================================================ B/C. the response engine reads the rules
-- Deadline for a message whose clock starts at p_at: the "message_reply" rule
-- (its hours, target and outside-hours handling); without an enabled rule the
-- Phase 0 targets as before.
CREATE OR REPLACE FUNCTION alkhoyool_private.response_due(p_ws uuid, p_at timestamptz,
  OUT due_at timestamptz, OUT coverage text, OUT outside_hours boolean, OUT next_open timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ops jsonb; cs timestamptz; sl timestamptz; sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); d record;
BEGIN
  IF sr IS NOT NULL THEN
    SELECT * INTO d FROM alkhoyool_private.sr_due(p_ws, sr, p_at);
    due_at := d.due_at; outside_hours := NOT coalesce(d.inside, false); next_open := coalesce(d.next_open, p_at);
    coverage := coalesce(alkhoyool_private.sr_coverage(p_ws, sr),
      CASE WHEN alkhoyool_private.ws_covered(p_ws, 'customer_service', p_at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(p_ws, 'sales', p_at) THEN 'sales' END);
    RETURN;
  END IF;
  ops := alkhoyool_private.ws_ops(p_ws);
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

-- Missed-call callback deadline: the "missed_call_callback" rule; else Phase 0.
CREATE OR REPLACE FUNCTION alkhoyool_private.callback_due(p_ws uuid, p_at timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ops jsonb; sr jsonb := alkhoyool_private.sr_rule(p_ws, 'missed_call_callback');
BEGIN
  IF sr IS NOT NULL THEN RETURN (SELECT d.due_at FROM alkhoyool_private.sr_due(p_ws, sr, p_at) d); END IF;
  ops := alkhoyool_private.ws_ops(p_ws);
  IF alkhoyool_private.ws_covered(p_ws, NULL, p_at) THEN
    RETURN alkhoyool_private.ws_add_covered(p_ws, NULL, p_at, (ops->'targets'->>'missed_call_callback_minutes')::numeric);
  END IF;
  RETURN alkhoyool_private.ws_next_open(p_ws, NULL, p_at) + make_interval(mins => (ops->'outside_hours'->>'call_callback_after_opening_minutes')::int);
END $$;

-- Who answers a message: the rule's responsible role (E) — the client's owner
-- when they hold it, else a holder on duty, else any holder (the rule's hours,
-- not the role's schedule, decide when they are responsible); the backup is
-- another holder, else someone on duty. "on_duty" (or nobody holding the
-- role): the Phase 2 routing — the coverage on duty, owner first.
CREATE OR REPLACE FUNCTION alkhoyool_private.response_route(p_ws uuid, p_client uuid, p_at timestamptz,
  OUT coverage text, OUT assigned_user_id uuid, OUT backup_user_id uuid, OUT rule text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE owner uuid := alkhoyool_private.lz_client_owner(p_client); sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); rk text;
BEGIN
  IF sr IS NOT NULL AND sr->>'responsible' LIKE 'role:%' THEN
    rk := substr(sr->>'responsible', 6);
    SELECT p.user_id INTO assigned_user_id FROM alkhoyool_private.sr_people(p_ws, rk, p_at) p WHERE p.user_id = owner;
    IF assigned_user_id IS NOT NULL THEN rule := 'responsible_role_owner:' || rk;
    ELSE
      SELECT p.user_id INTO assigned_user_id FROM alkhoyool_private.sr_people(p_ws, rk, p_at) p LIMIT 1;
      rule := 'responsible_role:' || rk;
    END IF;
    IF assigned_user_id IS NOT NULL THEN
      coverage := coalesce(alkhoyool_private.sr_coverage(p_ws, sr),
        CASE WHEN alkhoyool_private.ws_covered(p_ws, 'customer_service', p_at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(p_ws, 'sales', p_at) THEN 'sales' END);
      SELECT p.user_id INTO backup_user_id FROM alkhoyool_private.sr_people(p_ws, rk, p_at) p WHERE p.user_id <> assigned_user_id LIMIT 1;
      IF backup_user_id IS NULL THEN
        SELECT s.user_id INTO backup_user_id FROM alkhoyool_private.ws_on_shift(p_ws, NULL, p_at) WITH ORDINALITY s(user_id, level, covering_for, n)
         WHERE s.user_id <> assigned_user_id ORDER BY (s.level = 'backup') DESC, s.n LIMIT 1;
      END IF;
      RETURN;
    END IF;
    rule := NULL;
  END IF;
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

-- May this person keep an open obligation at p_at? A holder of the rule's
-- responsible role (not absent); otherwise someone on duty in that coverage.
CREATE FUNCTION alkhoyool_private.response_eligible(p_ws uuid, p_user uuid, p_coverage text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); rk text;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  IF sr IS NOT NULL AND sr->>'responsible' LIKE 'role:%' THEN
    rk := substr(sr->>'responsible', 6);
    IF EXISTS (SELECT 1 FROM alkhoyool_private.sr_people(p_ws, rk, p_at)) THEN
      RETURN EXISTS (SELECT 1 FROM alkhoyool_private.sr_people(p_ws, rk, p_at) p WHERE p.user_id = p_user);
    END IF;
  END IF;
  RETURN EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(p_ws, p_coverage, p_at) s WHERE s.user_id = p_user);
END $$;

-- Opens an obligation for one or more inbound messages: the clock starts at
-- p_clock (first message, the salesperson request, or the message itself in a
-- conversation a person is already having); the oldest message is p_first.
CREATE FUNCTION alkhoyool_private.response_open(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid,
  p_contacts uuid[], p_first timestamptz, p_clock timestamptz, p_basis text, p_rule text, p_signal uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE d record; r record; ops jsonb := alkhoyool_private.ws_ops(p_ws); new_id uuid; answered record; last_at timestamptz;
BEGIN
  SELECT * INTO d FROM alkhoyool_private.response_due(p_ws, p_clock);
  SELECT * INTO r FROM alkhoyool_private.response_route(p_ws, p_client, p_clock);
  SELECT max(c.arrived_at) INTO last_at FROM public.alk_contacts c WHERE c.id = ANY (p_contacts);
  INSERT INTO public.alk_response_obligations(workspace_id, channel, company_number, customer_phone, client_id, first_arrival_at, last_arrival_at,
    due_at, coverage, outside_hours, assigned_user_id, backup_user_id, source_ids, rule_key, clock_started_at, clock_basis, events)
  VALUES (p_ws, p_channel, p_company, p_phone, p_client, p_first, greatest(p_first, coalesce(last_at, p_first)), d.due_at, coalesce(r.coverage, d.coverage),
    d.outside_hours, r.assigned_user_id, r.backup_user_id, p_contacts, p_rule, p_clock, p_basis,
    jsonb_build_array(jsonb_build_object('at', p_clock, 'event', 'opened',
        'rule', CASE WHEN d.outside_hours THEN 'outside_hours_backlog' ELSE 'covered_response_target' END, 'service_rule', p_rule,
        'clock', p_basis, 'clock_started_at', p_clock, 'due_at', d.due_at),
      jsonb_build_object('at', p_clock, 'event', 'assigned', 'rule', r.rule, 'user', r.assigned_user_id, 'backup', r.backup_user_id)))
  RETURNING alk_response_obligations.id INTO new_id;
  UPDATE public.alk_contacts SET obligation_id = new_id, detail = detail - 'awaiting_signal' WHERE id = ANY (p_contacts);
  IF p_signal IS NOT NULL THEN UPDATE public.alk_response_signals SET consumed_at = now(), obligation_id = new_id WHERE id = p_signal; END IF;

  -- A person already answered after these messages (collected out of order).
  SELECT c.arrived_at, c.responded_by, c.responder_label, c.id, c.outcome INTO answered FROM public.alk_contacts c
   WHERE c.workspace_id = p_ws AND c.customer_phone = p_phone AND c.arrived_at >= p_first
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
      jsonb_build_object('next_open', d.next_open, 'timezone', alkhoyool_private.ws_tz(p_ws), 'arrived_at', p_first),
      'outside_hours_ack:'||p_ws::text||':'||p_company||':'||p_phone||':'||coalesce(d.next_open::text, 'none'))
    ON CONFLICT (dedupe_key) DO NOTHING;
    UPDATE public.alk_response_obligations SET events = events || jsonb_build_array(jsonb_build_object('at', p_clock, 'event', 'acknowledgement_held',
      'rule', 'outside_hours.ack_enabled', 'template', ops->'outside_hours'->>'ack_template')) WHERE alk_response_obligations.id = new_id;
  END IF;
  RETURN new_id;
END $$;

-- An inbound message at p_at: attach to the thread's open obligation, or to
-- the obligation a later answer already resolved; otherwise open one. With a
-- configured and seen "asks for a salesperson" signal, a message in a bot
-- conversation waits for it (the contact is marked awaiting_signal): the
-- clock starts at the signal, or now when a person is already talking with
-- the customer (a person's reply within the rule's human_session_hours), or
-- at a signal captured just before this message. Without the signal the
-- first message starts the clock (basis first_message_fallback, flagged).
CREATE OR REPLACE FUNCTION alkhoyool_private.response_arrival(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid,
  p_contact uuid, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o public.alk_response_obligations; d record; sr jsonb; basis text; clock timestamptz := p_at; sig public.alk_response_signals; hrs int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-response:'||p_ws::text||':'||p_company||':'||p_phone, 0));
  SELECT * INTO o FROM public.alk_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND status IN ('open','late_open') FOR UPDATE;
  IF o.id IS NOT NULL THEN
    IF p_at < o.first_arrival_at AND o.status = 'open' THEN
      IF coalesce(o.clock_basis, 'first_message') IN ('first_message','first_message_fallback') THEN
        SELECT * INTO d FROM alkhoyool_private.response_due(p_ws, p_at);
        UPDATE public.alk_response_obligations SET first_arrival_at = p_at, clock_started_at = least(coalesce(clock_started_at, p_at), p_at),
          due_at = least(due_at, d.due_at) WHERE id = o.id;
      ELSE
        UPDATE public.alk_response_obligations SET first_arrival_at = p_at WHERE id = o.id;
      END IF;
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

  sr := alkhoyool_private.sr_rule(p_ws, 'message_reply');
  basis := CASE WHEN sr IS NOT NULL AND sr->>'clock_start' = 'salesperson_requested' THEN 'first_message_fallback' ELSE 'first_message' END;
  IF p_channel = 'whatsapp' AND alkhoyool_private.sr_signal_configured(sr) AND sr->>'signal_seen_at' IS NOT NULL THEN
    hrs := coalesce((sr->'clock_signal'->>'human_session_hours')::int, 24);
    IF EXISTS (SELECT 1 FROM public.alk_contacts c WHERE c.workspace_id = p_ws AND c.company_number = p_company AND c.customer_phone = p_phone
                 AND c.outcome = 'reply' AND c.arrived_at <= p_at AND c.arrived_at > p_at - make_interval(hours => hrs)) THEN
      basis := 'human_conversation';
    ELSE
      SELECT * INTO sig FROM public.alk_response_signals s WHERE s.workspace_id = p_ws AND s.company_number = p_company AND s.customer_phone = p_phone
         AND s.consumed_at IS NULL AND s.at <= p_at AND s.at > p_at - make_interval(hours => hrs) ORDER BY s.at DESC LIMIT 1 FOR UPDATE;
      IF sig.id IS NULL THEN
        UPDATE public.alk_contacts SET detail = detail || jsonb_build_object('awaiting_signal', true, 'service_rule', sr->>'key') WHERE id = p_contact;
        RETURN NULL;
      END IF;
      basis := 'salesperson_requested'; clock := sig.at;
    END IF;
  END IF;
  RETURN alkhoyool_private.response_open(p_ws, p_channel, p_company, p_phone, p_client, ARRAY[p_contact], p_at, clock, basis, sr->>'key', sig.id);
END $$;

-- The customer asked for a salesperson at p_at (the configured ManyChat
-- signal). The rule records that the signal is present; the messages waiting
-- for it since the last person's reply open their obligation with the clock
-- starting now. Without waiting messages the signal is kept for the next
-- message. An obligation already running is only annotated.
CREATE FUNCTION alkhoyool_private.response_signal(p_ws uuid, p_company text, p_phone text, p_client uuid, p_at timestamptz, p_source text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); o public.alk_response_obligations; ids uuid[]; first_at timestamptz; last_reply timestamptz;
BEGIN
  IF NOT alkhoyool_private.sr_signal_configured(sr) OR p_phone IS NULL THEN RETURN NULL; END IF;
  UPDATE public.alk_service_rules SET signal_seen_at = p_at WHERE id = (sr->>'id')::uuid AND (signal_seen_at IS NULL OR signal_seen_at > p_at);
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-response:'||p_ws::text||':'||p_company||':'||p_phone, 0));
  SELECT * INTO o FROM public.alk_response_obligations WHERE workspace_id = p_ws AND company_number = p_company AND customer_phone = p_phone
    AND status IN ('open','late_open') FOR UPDATE;
  IF o.id IS NOT NULL THEN
    UPDATE public.alk_response_obligations SET events = events || jsonb_build_array(jsonb_build_object('at', p_at, 'event', 'salesperson_requested',
      'rule', sr->>'key', 'source', p_source)) WHERE id = o.id;
    RETURN o.id;
  END IF;
  SELECT max(c.arrived_at) INTO last_reply FROM public.alk_contacts c
   WHERE c.workspace_id = p_ws AND c.company_number = p_company AND c.customer_phone = p_phone AND c.outcome = 'reply' AND c.arrived_at <= p_at;
  SELECT array_agg(c.id ORDER BY c.arrived_at), min(c.arrived_at) INTO ids, first_at FROM public.alk_contacts c
   WHERE c.workspace_id = p_ws AND c.company_number = p_company AND c.customer_phone = p_phone AND c.direction = 'inbound' AND c.outcome = 'message'
     AND c.obligation_id IS NULL AND c.detail->>'awaiting_signal' = 'true' AND c.arrived_at <= p_at AND c.arrived_at > coalesce(last_reply, '-infinity'::timestamptz);
  IF ids IS NOT NULL THEN
    RETURN alkhoyool_private.response_open(p_ws, 'whatsapp', p_company, p_phone, p_client, ids, first_at, p_at, 'salesperson_requested', sr->>'key', NULL);
  END IF;
  INSERT INTO public.alk_response_signals(workspace_id, company_number, customer_phone, at, source_id) VALUES (p_ws, p_company, p_phone, p_at, p_source)
  ON CONFLICT (source_id) DO NOTHING;
  RETURN NULL;
END $$;

-- A ManyChat system event (tag added, field set, …) matching the rule's signal.
CREATE FUNCTION alkhoyool_private.capture_manychat_signal(p public.alkhoyool_manychat_items) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); sr jsonb; sig jsonb; m jsonb; val text; v text; c public.alkhoyool_manychat_contacts; phone text; cid uuid;
BEGIN
  IF ws IS NULL OR p.channel <> 'whatsapp' OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN NULL; END IF;
  sr := alkhoyool_private.sr_rule(ws, 'message_reply');
  IF NOT alkhoyool_private.sr_signal_configured(sr) THEN RETURN NULL; END IF;
  sig := sr->'clock_signal';
  IF coalesce(p.payload->>'sourceEventType','') <> coalesce(nullif(sig->>'event_type',''), 'tag_added') THEN RETURN NULL; END IF;
  m := coalesce(p.payload->'model', '{}'::jsonb);
  IF sig->>'kind' = 'tag' THEN
    val := lower(btrim(sig->>'value'));
    IF NOT coalesce(val = ANY (ARRAY[lower(m->>'tag_id'), lower(m->>'id'), lower(m->>'tag_name'), lower(m->>'name'), lower(m->>'title'),
        lower(m->'tag'->>'id'), lower(m->'tag'->>'name')]), false) THEN RETURN NULL; END IF;
  ELSIF coalesce(sig->>'field','') <> '' THEN
    v := m #>> string_to_array(sig->>'field', '.');
    IF v IS NULL OR (coalesce(sig->>'value','') <> '' AND lower(v) <> lower(sig->>'value')) THEN RETURN NULL; END IF;
  END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
  phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  IF phone IS NULL THEN RETURN NULL; END IF;
  cid := coalesce((SELECT l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = p.account_id AND l.contact_id = p.contact_id),
    alkhoyool_private.lz_client_by_phone(phone));
  RETURN alkhoyool_private.response_signal(ws, 'manychat:'||p.account_id, phone, cid, p.occurred_at,
    'manychat:'||p.account_id||':'||p.contact_id||':'||p.source_event_id);
END $$;

-- The mirror trigger: messages as before (Phase 1); system events may carry
-- the salesperson-request signal. Never breaks the collector.
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_manychat_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.channel <> 'whatsapp' THEN RETURN NULL; END IF;
  IF NEW.item_kind = 'system' THEN
    BEGIN
      PERFORM alkhoyool_private.capture_manychat_signal(NEW);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'signal',
        'contact_id', NEW.contact_id, 'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
    RETURN NULL;
  END IF;
  IF NEW.item_kind <> 'message' OR NEW.direction IS NULL THEN RETURN NULL; END IF;
  BEGIN
    PERFORM alkhoyool_private.capture_manychat(NEW);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items',
      'contact_id', NEW.contact_id, 'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

-- The escalation tick keeps an assignee who is still eligible under the rule
-- (a holder of the responsible role keeps the message outside their own
-- schedule). Only that condition changes; the latest body (20261010011140,
-- notifications through lz_notify of 20261010033907) is kept.
DO $tick$
DECLARE d text; old_text text := 'NOT EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(ws, r.coverage, p_now) s WHERE s.user_id = o.assigned_user_id)';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'response_tick';
  IF d IS NULL OR position(old_text IN d) = 0 THEN RAISE EXCEPTION 'Reassignment condition not found in response_tick'; END IF;
  EXECUTE replace(d, old_text, 'NOT alkhoyool_private.response_eligible(ws, o.assigned_user_id, r.coverage, p_now)');
END $tick$;

-- ================================================================ B/D. calls and call tasks
-- As in Phase 1, plus: calls on a member's personal / work number are not
-- captured (F); a missed call's callback is scheduled and due by the
-- "missed_call_callback" rule (no morning calls outside its hours); every
-- missed call queues the rule's apology as a HELD outbox row (never sent).
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_call(p public.call_logs) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); inbound boolean := p.direction = 'inbound'; result text; phone text; company text;
  at timestamptz := coalesce(p.creation_time, p.created_at); key text; cid uuid; matches int; err text; contact uuid; task uuid; due timestamptz; fresh boolean := false;
  sr jsonb; t record; timing jsonb := '{}'::jsonb; ap jsonb;
BEGIN
  result := CASE WHEN p.status IN ('active','ringing') THEN NULL
                 WHEN p.status = 'completed' THEN CASE WHEN inbound THEN 'answered' ELSE 'outbound_answered' END
                 ELSE CASE WHEN inbound THEN 'missed' ELSE 'outbound_unanswered' END END;
  IF result IS NULL OR ws IS NULL OR NOT alkhoyool_private.capture_on(ws, at) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alk_contacts WHERE source_table = 'call_logs' AND source_id = p.id::text) THEN RETURN NULL; END IF;
  phone := public.ksa_phone_canon(p.contact_phone);
  company := coalesce(public.ksa_phone_canon(CASE WHEN inbound THEN p.callee_number ELSE p.caller_number END), 'calls:'||p.provider);
  -- Personal numbers are stored only: no capture, tracking or standards.
  IF alkhoyool_private.sr_personal_number(ws, company) THEN RETURN NULL; END IF;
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
  ELSIF result = 'missed' THEN
    sr := alkhoyool_private.sr_rule(ws, 'missed_call_callback');
    IF sr IS NOT NULL THEN
      SELECT * INTO t FROM alkhoyool_private.sr_due(ws, sr, at);
      due := t.due_at;
      timing := jsonb_build_object('scheduled_datetime', coalesce(t.scheduled_at, at), 'service_rule', sr->>'key', 'service_what', 'missed_call_callback',
        'service_arrived_at', at, 'service_due_at', t.due_at, 'service_inside_hours', t.inside, 'service_responsible', sr->>'responsible');
      -- The apology: held until a reviewed sender exists and the owner approves (docs/level-zero.md).
      ap := sr->'apology';
      IF phone IS NOT NULL AND coalesce((ap->>'enabled')::boolean, false) THEN
        INSERT INTO public.alk_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, template, payload, dedupe_key, client_id, source_id, scheduled_for)
        VALUES (ws, 'missed_call_apology', 'whatsapp', 'official', phone, coalesce(nullif(ap->>'template_key',''), 'missed_call_apology'),
          jsonb_build_object('call_id', p.id, 'called_at', at, 'company_number', company, 'message_ar', ap->'message_ar', 'message_en', ap->'message_en', 'rule', sr->>'key'),
          'missed_call_apology:'||p.id::text, cid, p.id::text, at)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
    ELSE
      due := alkhoyool_private.callback_due(ws, at);
      timing := jsonb_build_object('scheduled_datetime', coalesce(due, at));
    END IF;
    IF cid IS NOT NULL THEN
      IF fresh THEN
        SELECT r.id INTO task FROM public.records r WHERE r.data->>'sales_event_key' = 'initial:'||cid::text;
        UPDATE public.records SET data = data || timing || jsonb_build_object('callback_due_at', due, 'level_zero_rule', 'missed_call_callback') WHERE id = task;
      ELSE
        task := alkhoyool_private.sales_task(cid, 'missed_call_callback', coalesce((timing->>'scheduled_datetime')::timestamptz, due, at), 'callback:'||p.id::text,
          timing || jsonb_build_object('missed_call_id', p.id, 'priority', 'high', 'callback_due_at', due, 'level_zero_rule', 'missed_call_callback'));
      END IF;
    END IF;
    UPDATE public.alk_contacts SET task_id = task, detail = detail || jsonb_build_object('callback_due_at', due, 'service_rule', sr->>'key',
      'inside_hours', (timing->>'service_inside_hours')::boolean) WHERE id = contact;
  END IF;
  RETURN contact;
END $$;

-- New-lead first calls and missed-call callbacks created by the intake (or
-- anywhere else) are timed by their rule before they are allocated:
-- scheduled_datetime = when it may be done (never before the rule's "not
-- before" time outside hours), service_due_at = the deadline. A time a person
-- chose (due_explicit) and tasks already timed are left alone.
CREATE FUNCTION alkhoyool_private.service_task_timing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid; typ text; what text; sr jsonb; t record; arrival timestamptz;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NEW; END IF;
  IF NEW.data ? 'service_rule' OR coalesce((NEW.data->>'due_explicit')::boolean, false) THEN RETURN NEW; END IF;
  typ := alkhoyool_private.sales_id(NEW.data->'followup_type');
  IF nullif(NEW.data->>'missed_call_id','') IS NOT NULL AND typ IN ('missed_call_callback','appointment_booking_call') THEN what := 'missed_call_callback';
  ELSIF typ = 'appointment_booking_call' AND NEW.data->>'sales_event_key' = 'initial:' || alkhoyool_private.sales_id(NEW.data->'client_id')
    AND NOT coalesce((NEW.data->>'initial_contact_satisfied')::boolean, false) THEN what := 'new_lead_first_call';
  ELSE RETURN NEW; END IF;
  ws := alkhoyool_private.workspace_of_kind('sales');
  sr := alkhoyool_private.sr_rule(ws, what);
  IF sr IS NULL THEN RETURN NEW; END IF;
  arrival := coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz, now());
  SELECT * INTO t FROM alkhoyool_private.sr_due(ws, sr, arrival);
  NEW.data := NEW.data || jsonb_build_object('scheduled_datetime', coalesce(t.scheduled_at, arrival), 'service_rule', sr->>'key', 'service_what', what,
    'service_arrived_at', arrival, 'service_due_at', t.due_at, 'service_inside_hours', t.inside, 'service_responsible', sr->>'responsible')
    || CASE WHEN what = 'missed_call_callback' THEN jsonb_build_object('callback_due_at', t.due_at) ELSE '{}'::jsonb END;
  RETURN NEW;
END $$;
-- After aa_alk_sales_guard (the guard leaves new tasks' times alone).
CREATE TRIGGER ab_alk_service_task_timing BEFORE INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.service_task_timing();

-- E. A rule whose responsible is a role: once allocated, the task goes to a
-- holder of that role (on duty first; the client's owner is unchanged). The
-- default ("whoever is on duty") keeps the live-response allocation.
CREATE FUNCTION alkhoyool_private.service_task_assign() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid; rk text; at timestamptz; picked uuid; current_rep text; c jsonb;
BEGIN
  IF coalesce(NEW.data->>'service_responsible','') NOT LIKE 'role:%' THEN RETURN NULL; END IF;
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NULL; END IF;
  ws := alkhoyool_private.workspace_of_kind('sales');
  rk := substr(NEW.data->>'service_responsible', 6);
  SELECT r.data INTO c FROM public.records r WHERE r.id = NEW.id;
  at := coalesce(nullif(c->>'scheduled_datetime','')::timestamptz, now());
  current_rep := alkhoyool_private.sales_id(c->'sales_rep');
  SELECT p.user_id INTO picked FROM alkhoyool_private.sr_people(ws, rk, at) p
   ORDER BY (p.user_id::text = alkhoyool_private.sales_id((SELECT x.data->'client_owner' FROM public.records x WHERE x.id::text = alkhoyool_private.sales_id(c->'client_id')))) DESC
   LIMIT 1;
  IF picked IS NULL OR picked::text IS NOT DISTINCT FROM current_rep THEN RETURN NULL; END IF;
  PERFORM set_config('alk.sales_reassigning', 'true', true);
  UPDATE public.records SET data = data || jsonb_build_object('sales_rep', picked, 'routing_reason', 'service_rule_role:' || rk, 'service_assigned_from', current_rep)
   WHERE id = NEW.id;
  UPDATE public.alk_sales_allocations SET agent_id = picked, reason = 'service_rule_role:' || rk WHERE task_id = NEW.id;
  PERFORM set_config('alk.sales_reassigning', 'false', true);
  RETURN NULL;
END $$;
-- After zz_alk_sales_effects has allocated the task.
CREATE TRIGGER zzz_alk_service_task_assign AFTER INSERT ON public.records FOR EACH ROW
  WHEN (NEW.data->>'service_responsible' LIKE 'role:%') EXECUTE FUNCTION alkhoyool_private.service_task_assign();

-- D. The Call-button tap on a follow-up: the first tap is call_started_at
-- (kept), every tap is listed in call_taps (server time; a repeat within two
-- seconds by the same person is the same tap). Only the assignee, Sales
-- managers and those who assign work may log it; completed or cancelled tasks
-- are left unchanged.
CREATE FUNCTION public.alk_followup_call_tap(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.sales_actor(); t jsonb; taps jsonb; last jsonb; ts timestamptz := now();
BEGIN
  IF me IS NULL OR NOT alkhoyool_private.sales_member() THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups' FOR UPDATE OF r;
  IF t IS NULL THEN RAISE EXCEPTION 'Unknown task' USING ERRCODE = 'P0002'; END IF;
  IF alkhoyool_private.sales_id(t->'sales_rep') IS DISTINCT FROM me::text AND NOT alkhoyool_private.sales_manager() AND NOT alkhoyool_private.has('sales', 'followups.assign') THEN
    RAISE EXCEPTION 'Only the person assigned to this task can log its call' USING ERRCODE = '42501';
  END IF;
  taps := CASE WHEN jsonb_typeof(t->'call_taps') = 'array' THEN t->'call_taps' ELSE '[]'::jsonb END;
  IF coalesce(t->>'followup_status','open') NOT IN ('open','in_progress','scheduled') THEN
    RETURN jsonb_build_object('logged', false, 'reason', 'task_closed', 'call_started_at', t->'call_started_at', 'taps', jsonb_array_length(taps));
  END IF;
  last := taps->(jsonb_array_length(taps) - 1);
  IF last IS NOT NULL AND last->>'by' = me::text AND (last->>'at')::timestamptz > ts - interval '2 seconds' THEN
    RETURN jsonb_build_object('logged', false, 'reason', 'repeat', 'call_started_at', t->'call_started_at', 'taps', jsonb_array_length(taps));
  END IF;
  IF jsonb_array_length(taps) >= 50 THEN
    RETURN jsonb_build_object('logged', false, 'reason', 'limit', 'call_started_at', t->'call_started_at', 'taps', jsonb_array_length(taps));
  END IF;
  UPDATE public.records SET data = data || jsonb_build_object(
      'call_started_at', coalesce(data->'call_started_at', to_jsonb(ts)),
      'call_started_by', coalesce(data->'call_started_by', to_jsonb(me)),
      'call_taps', taps || jsonb_build_array(jsonb_build_object('at', ts, 'by', me)))
   WHERE id = p_task RETURNING data INTO t;
  RETURN jsonb_build_object('logged', true, 'call_started_at', t->'call_started_at', 'taps', jsonb_array_length(t->'call_taps'));
END $$;

-- ================================================================ settings RPCs
-- The coverage configuration for the settings screens: operating settings,
-- role schedules (coverage, level, ranges), people's overrides, personal
-- numbers, closures, absences, the service rules (+ recent versions), and the
-- next seven days: covered windows and who is on duty when. The old shifts
-- are returned read-only as legacy_shifts.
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
      'health', w.settings->'health', 'capture', w.settings->'capture', 'quality', w.settings->'quality', 'digest', w.settings->'digest')));
  EXCEPTION WHEN OTHERS THEN
    ops := alkhoyool_private.ops_settings_normalize(w.id, '{"health":{},"capture":{}}'::jsonb) || jsonb_build_object('invalid', SQLERRM);
  END;
  RETURN jsonb_build_object(
    'settings', ops,
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('role_id', r.id, 'key', r.key, 'name_en', r.name_en, 'name_ar', r.name_ar,
        'coverage', coalesce(c.coverage, 'none'), 'level', coalesce(c.level, 'primary'),
        'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'days', s.days, 'start_time', s.start_time, 'end_time', s.end_time, 'sort', s.sort)
           ORDER BY s.sort, s.start_time) FROM public.alk_role_schedules s WHERE s.role_id = r.id), '[]'::jsonb),
        'holders', (SELECT count(*) FROM public.alk_workspace_members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
           JOIN public.users u ON u.id = m.user_id AND u.is_active WHERE m.workspace_id = w.id AND m.status = 'active' AND mr.role_id = r.id))
      ORDER BY r.created_at, r.name_en) FROM public.alk_workspace_roles r LEFT JOIN public.alk_role_coverage c ON c.role_id = r.id WHERE r.workspace_id = w.id), '[]'::jsonb),
    'member_schedules', coalesce((SELECT jsonb_agg(to_jsonb(s) - 'workspace_id' ORDER BY s.user_id, s.sort, s.valid_from NULLS FIRST, s.start_time)
      FROM public.alk_member_schedules s WHERE s.workspace_id = w.id AND (s.valid_to IS NULL OR s.valid_to >= (now() AT TIME ZONE tz)::date - 30)), '[]'::jsonb),
    'member_profiles', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', mp.user_id, 'work_whatsapp', mp.work_whatsapp))
      FROM public.alk_member_profiles mp WHERE mp.workspace_id = w.id), '[]'::jsonb),
    'service_rules', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'workspace_id' || jsonb_build_object('signal_configured', alkhoyool_private.sr_signal_configured(to_jsonb(r)))
      ORDER BY r.sort, r.key) FROM public.alk_service_rules r WHERE r.workspace_id = w.id), '[]'::jsonb),
    'service_rule_versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'saved_at', v.saved_at, 'saved_by', v.saved_by, 'note', v.note) ORDER BY v.saved_at DESC)
      FROM (SELECT * FROM public.alk_service_rule_versions WHERE workspace_id = w.id ORDER BY saved_at DESC LIMIT 10) v), '[]'::jsonb),
    'legacy_shifts', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object('members', coalesce((
        SELECT jsonb_agg(jsonb_build_object('user_id', sm.user_id, 'level', sm.level, 'sort', sm.sort) ORDER BY (sm.level = 'backup'), sm.sort)
          FROM public.alk_shift_members sm WHERE sm.shift_id = s.id), '[]'::jsonb))
      ORDER BY s.sort, s.start_time, s.name_en) FROM public.alk_shifts s WHERE s.workspace_id = w.id), '[]'::jsonb),
    'closures', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.starts_on) FROM public.alk_workspace_closures c
      WHERE c.workspace_id = w.id AND c.ends_on >= (now() AT TIME ZONE tz)::date - 30), '[]'::jsonb),
    'absences', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.starts_at) FROM public.alk_member_absences a
      WHERE a.workspace_id = w.id AND a.ends_at >= now() - interval '30 days'), '[]'::jsonb),
    'week', coalesce((SELECT jsonb_agg(jsonb_build_object('shift_id', x.shift_id, 'coverage', x.coverage, 'starts_at', x.starts_at, 'ends_at', x.ends_at) ORDER BY x.starts_at)
      FROM alkhoyool_private.ws_windows(w.id, NULL, day0, day0 + interval '7 days') x), '[]'::jsonb),
    'duty', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', d.user_id, 'role_id', d.role_id, 'coverage', d.coverage, 'level', d.level, 'source', d.source,
        'starts_at', d.starts_at, 'ends_at', d.ends_at) ORDER BY d.starts_at, d.joined)
      FROM alkhoyool_private.ws_duty(w.id, day0, day0 + interval '7 days') d WHERE d.user_id IS NOT NULL), '[]'::jsonb),
    'role_hours', coalesce((SELECT jsonb_agg(jsonb_build_object('role_id', d.role_id, 'coverage', d.coverage, 'starts_at', d.starts_at, 'ends_at', d.ends_at) ORDER BY d.starts_at)
      FROM alkhoyool_private.ws_duty(w.id, day0, day0 + interval '7 days') d WHERE d.source = 'role'), '[]'::jsonb),
    'week_from', day0
  );
END $$;

-- Covered windows for reports (the calls dashboard's working hours).
CREATE OR REPLACE FUNCTION public.alk_coverage_windows(p_kind text, p_coverages text[], p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind(p_kind);
BEGIN
  IF ws IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.is_workspace_participant(ws) THEN RAISE EXCEPTION 'Workspace access required' USING ERRCODE = '42501'; END IF;
  IF p_to <= p_from OR p_to - p_from > interval '800 days' THEN RAISE EXCEPTION 'Choose a range of at most 800 days'; END IF;
  RETURN jsonb_build_object(
    'timezone', alkhoyool_private.ws_tz(ws),
    'configured', EXISTS (SELECT 1 FROM public.alk_role_schedules s JOIN public.alk_role_coverage c ON c.role_id = s.role_id
       WHERE s.workspace_id = ws AND c.coverage <> 'none' AND (p_coverages IS NULL OR c.coverage = ANY (p_coverages))),
    'windows', coalesce((SELECT jsonb_agg(jsonb_build_object('coverage', x.coverage, 'starts_at', x.starts_at, 'ends_at', x.ends_at) ORDER BY x.starts_at)
      FROM alkhoyool_private.ws_windows(ws, NULL, p_from, p_to) x WHERE p_coverages IS NULL OR x.coverage = ANY (p_coverages)), '[]'::jsonb));
END $$;

-- A new version row: every rule of the workspace as saved.
CREATE FUNCTION alkhoyool_private.sr_snapshot(p_ws uuid, p_by uuid, p_note text) RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ INSERT INTO public.alk_service_rule_versions(workspace_id, rules, saved_by, note)
  SELECT p_ws, coalesce(jsonb_agg(to_jsonb(r) - 'workspace_id' ORDER BY r.sort, r.key), '[]'::jsonb), p_by, left(p_note, 500) FROM public.alk_service_rules r WHERE r.workspace_id = p_ws
  RETURNING id $$;

-- Ranges of a schedule payload → validated rows' values.
CREATE FUNCTION alkhoyool_private.schedule_days(p jsonb) RETURNS smallint[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE out smallint[];
BEGIN
  IF jsonb_typeof(p) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p) e WHERE (e #>> '{}') !~ '^[0-6]$') THEN
    RAISE EXCEPTION 'Days are 0 (Sunday) … 6 (Saturday)'; END IF;
  SELECT coalesce(array_agg(DISTINCT (e #>> '{}')::smallint ORDER BY (e #>> '{}')::smallint), '{}') INTO out FROM jsonb_array_elements(p) e;
  IF cardinality(out) = 0 THEN RAISE EXCEPTION 'Choose at least one day'; END IF;
  RETURN out;
END $$;

-- All coverage writes. Returns the refreshed configuration. Shifts are
-- replaced by role schedules and personal schedules (shift_save refuses).
CREATE OR REPLACE FUNCTION public.alk_coverage_save(p_workspace uuid, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); sid uuid; x jsonb; uid uuid; rid uuid; n jsonb; old public.alk_service_rules; pos int := 0;
  phone text; ttl int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace FOR UPDATE;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);

  IF p_action = 'ops_settings_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    UPDATE public.alk_workspaces SET settings = settings || alkhoyool_private.ops_settings_normalize(w.id, p_payload), updated_at = now() WHERE id = w.id;

  ELSIF p_action IN ('shift_save','shift_delete') THEN
    RAISE EXCEPTION 'Shifts were replaced by working schedules: set a role''s schedule in Roles and a person''s days, hours or extra role in Members';

  ELSIF p_action = 'role_schedule_save' THEN
    -- {role_id, coverage, level, ranges:[{days, start_time, end_time}]} — replaces the role's ranges.
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    rid := nullif(p_payload->>'role_id','')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.id = rid AND r.workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown role'; END IF;
    IF coalesce(p_payload->>'coverage','none') NOT IN ('customer_service','sales','none') THEN RAISE EXCEPTION 'Coverage is customer_service, sales or none'; END IF;
    IF coalesce(p_payload->>'level','primary') NOT IN ('primary','backup') THEN RAISE EXCEPTION 'Level is primary or backup'; END IF;
    IF jsonb_typeof(coalesce(p_payload->'ranges','[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_payload->'ranges','[]'::jsonb)) > 14 THEN
      RAISE EXCEPTION 'A role has at most 14 ranges'; END IF;
    INSERT INTO public.alk_role_coverage(role_id, workspace_id, coverage, level) VALUES (rid, w.id, coalesce(p_payload->>'coverage','none'), coalesce(p_payload->>'level','primary'))
    ON CONFLICT (role_id) DO UPDATE SET coverage = excluded.coverage, level = excluded.level, updated_at = now();
    DELETE FROM public.alk_role_schedules WHERE role_id = rid;
    FOR x IN SELECT value FROM jsonb_array_elements(coalesce(p_payload->'ranges','[]'::jsonb)) LOOP
      pos := pos + 1;
      INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort)
      VALUES (w.id, rid, alkhoyool_private.schedule_days(x->'days'), (x->>'start_time')::time, (x->>'end_time')::time, pos);
    END LOOP;

  ELSIF p_action = 'member_schedule_save' THEN
    -- {id?, user_id, role_id?, mode work|off, level?, days, start_time, end_time, valid_from?, valid_to?, note?}
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    uid := nullif(p_payload->>'user_id','')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'A schedule belongs to an active member of this workspace'; END IF;
    rid := nullif(p_payload->>'role_id','')::uuid;
    IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.id = rid AND r.workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown role'; END IF;
    IF coalesce(p_payload->>'mode','work') NOT IN ('work','off') THEN RAISE EXCEPTION 'Mode is work or off'; END IF;
    IF coalesce(p_payload->>'mode','work') = 'off' AND rid IS NOT NULL THEN RAISE EXCEPTION 'Time off applies to the person, not a role'; END IF;
    IF nullif(p_payload->>'level','') IS NOT NULL AND p_payload->>'level' NOT IN ('primary','backup') THEN RAISE EXCEPTION 'Level is primary or backup'; END IF;
    sid := nullif(p_payload->>'id','')::uuid;
    IF sid IS NULL THEN
      INSERT INTO public.alk_member_schedules(workspace_id, user_id, role_id, mode, level, days, start_time, end_time, valid_from, valid_to, note, sort)
      VALUES (w.id, uid, rid, coalesce(p_payload->>'mode','work'), nullif(p_payload->>'level',''), alkhoyool_private.schedule_days(p_payload->'days'),
        (p_payload->>'start_time')::time, (p_payload->>'end_time')::time, nullif(p_payload->>'valid_from','')::date, nullif(p_payload->>'valid_to','')::date,
        nullif(btrim(coalesce(p_payload->>'note','')),''), coalesce((p_payload->>'sort')::int, 0));
    ELSE
      UPDATE public.alk_member_schedules SET user_id = uid, role_id = rid, mode = coalesce(p_payload->>'mode','work'), level = nullif(p_payload->>'level',''),
        days = alkhoyool_private.schedule_days(p_payload->'days'), start_time = (p_payload->>'start_time')::time, end_time = (p_payload->>'end_time')::time,
        valid_from = nullif(p_payload->>'valid_from','')::date, valid_to = nullif(p_payload->>'valid_to','')::date,
        note = nullif(btrim(coalesce(p_payload->>'note','')),''), sort = coalesce((p_payload->>'sort')::int, sort), updated_at = now()
      WHERE id = sid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown schedule'; END IF;
    END IF;

  ELSIF p_action = 'member_schedule_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    DELETE FROM public.alk_member_schedules WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSIF p_action = 'member_profile_save' THEN
    -- {user_id, work_whatsapp} — a personal / work WhatsApp number (stored only).
    PERFORM alkhoyool_private.require(w.id, 'workspace.members.manage');
    uid := nullif(p_payload->>'user_id','')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'The number belongs to an active member of this workspace'; END IF;
    phone := nullif(btrim(coalesce(p_payload->>'work_whatsapp','')),'');
    IF phone IS NOT NULL THEN
      phone := public.ksa_phone_canon(phone);
      IF phone IS NULL OR phone !~ '^9665[0-9]{8}$' THEN RAISE EXCEPTION 'Enter a Saudi mobile number (05XXXXXXXX or +9665XXXXXXXX)'; END IF;
    END IF;
    INSERT INTO public.alk_member_profiles(workspace_id, user_id, work_whatsapp) VALUES (w.id, uid, phone)
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET work_whatsapp = excluded.work_whatsapp, updated_at = now();

  ELSIF p_action = 'service_rule_save' THEN
    -- One rule (by key); validated, versioned and audited. Changing the
    -- salesperson-request signal resets "seen" until the new signal arrives.
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    n := alkhoyool_private.sr_normalize(w.id, p_payload - 'note');
    SELECT * INTO old FROM public.alk_service_rules WHERE workspace_id = w.id AND key = n->>'key' FOR UPDATE;
    IF (n->>'enabled')::boolean AND EXISTS (SELECT 1 FROM public.alk_service_rules r WHERE r.workspace_id = w.id AND r.what = n->>'what' AND r.enabled AND r.key <> n->>'key') THEN
      RAISE EXCEPTION 'Another enabled rule already covers this kind of work; switch it off first'; END IF;
    INSERT INTO public.alk_service_rules(workspace_id, key, label_en, label_ar, what, channel, lines, official_numbers, hours, target_minutes, target_pct,
      responsible, clock_start, clock_signal, done_by, outside, apology, enabled, sort, updated_by)
    VALUES (w.id, n->>'key', n->>'label_en', n->>'label_ar', n->>'what', n->>'channel', n->>'lines', ARRAY(SELECT jsonb_array_elements_text(n->'official_numbers')),
      n->'hours', (n->>'target_minutes')::int, (n->>'target_pct')::int, n->>'responsible', n->>'clock_start', n->'clock_signal', n->>'done_by', n->'outside', n->'apology',
      (n->>'enabled')::boolean, (n->>'sort')::int, me)
    ON CONFLICT (workspace_id, key) DO UPDATE SET label_en = excluded.label_en, label_ar = excluded.label_ar, what = excluded.what, channel = excluded.channel,
      lines = excluded.lines, official_numbers = excluded.official_numbers, hours = excluded.hours, target_minutes = excluded.target_minutes,
      target_pct = excluded.target_pct, responsible = excluded.responsible, clock_start = excluded.clock_start, clock_signal = excluded.clock_signal,
      done_by = excluded.done_by, outside = excluded.outside, apology = excluded.apology, enabled = excluded.enabled, sort = excluded.sort,
      signal_seen_at = CASE WHEN alk_service_rules.clock_signal IS DISTINCT FROM excluded.clock_signal OR alk_service_rules.clock_start IS DISTINCT FROM excluded.clock_start
        THEN NULL ELSE alk_service_rules.signal_seen_at END,
      updated_at = now(), updated_by = me;
    PERFORM alkhoyool_private.sr_snapshot(w.id, me, coalesce(nullif(btrim(coalesce(p_payload->>'note','')),''), 'Saved ' || (n->>'key')));
    p_payload := n || jsonb_build_object('previous', CASE WHEN old.id IS NULL THEN NULL ELSE to_jsonb(old) - 'workspace_id' END);

  ELSIF p_action = 'closure_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    sid := nullif(p_payload->>'id','')::uuid;
    IF sid IS NULL THEN
      INSERT INTO public.alk_workspace_closures(workspace_id, kind, label, starts_on, ends_on, coverage, from_time, to_time)
      VALUES (w.id, coalesce(nullif(p_payload->>'kind',''),'holiday'), p_payload->>'label', (p_payload->>'starts_on')::date,
        coalesce(nullif(p_payload->>'ends_on','')::date, (p_payload->>'starts_on')::date), nullif(p_payload->>'coverage',''),
        nullif(p_payload->>'from_time','')::time, nullif(p_payload->>'to_time','')::time);
    ELSE
      UPDATE public.alk_workspace_closures SET kind = coalesce(nullif(p_payload->>'kind',''),'holiday'), label = p_payload->>'label',
        starts_on = (p_payload->>'starts_on')::date, ends_on = coalesce(nullif(p_payload->>'ends_on','')::date, (p_payload->>'starts_on')::date),
        coverage = nullif(p_payload->>'coverage',''), from_time = nullif(p_payload->>'from_time','')::time, to_time = nullif(p_payload->>'to_time','')::time
      WHERE id = sid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown closure'; END IF;
    END IF;

  ELSIF p_action = 'closure_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    DELETE FROM public.alk_workspace_closures WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSIF p_action = 'absence_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    uid := (p_payload->>'user_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(w.id, uid)) THEN RAISE EXCEPTION 'The absent person must be an active member of this workspace'; END IF;
    IF nullif(p_payload->>'cover_user_id','') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(w.id, (p_payload->>'cover_user_id')::uuid)) THEN
      RAISE EXCEPTION 'The cover must be an active member of this workspace';
    END IF;
    sid := nullif(p_payload->>'id','')::uuid;
    IF sid IS NULL THEN
      INSERT INTO public.alk_member_absences(workspace_id, user_id, starts_at, ends_at, cover_user_id, note)
      VALUES (w.id, uid, (p_payload->>'starts_at')::timestamptz, (p_payload->>'ends_at')::timestamptz, nullif(p_payload->>'cover_user_id','')::uuid, nullif(p_payload->>'note',''));
    ELSE
      UPDATE public.alk_member_absences SET user_id = uid, starts_at = (p_payload->>'starts_at')::timestamptz, ends_at = (p_payload->>'ends_at')::timestamptz,
        cover_user_id = nullif(p_payload->>'cover_user_id','')::uuid, note = nullif(p_payload->>'note','')
      WHERE id = sid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown absence'; END IF;
    END IF;

  ELSIF p_action = 'absence_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    DELETE FROM public.alk_member_absences WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSE
    RAISE EXCEPTION 'Unknown action %', p_action;
  END IF;

  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, w.id, p_action, p_payload);
  RETURN public.alk_coverage_workspace(w.id);
END $$;

-- ================================================================ readiness
-- As in Phase 5, with working schedules instead of shifts ("shifts" now lists
-- each coverage role: its holders and whether any of them is primary) and the
-- service rules (enabled, hours, responsible role staffed, signal status).
CREATE OR REPLACE FUNCTION public.alk_level_zero_readiness() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ops jsonb; cfg jsonb := alkhoyool_private.sales_config(); tz text; fm uuid;
  stranded int; overdue_a int; overdue_s int; assignees int; cron_installed boolean; job jsonb; shifts jsonb; closures jsonb; held jsonb; per_tick int; rules jsonb;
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
  shifts := coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name_en', r.name_en, 'name_ar', r.name_ar, 'coverage', c.coverage, 'level', c.level,
      'ranges', (SELECT count(*) FROM public.alk_role_schedules s WHERE s.role_id = r.id),
      'primaries', CASE WHEN c.level = 'primary' THEN h.n ELSE 0 END, 'members', h.n) ORDER BY r.created_at, r.name_en)
    FROM public.alk_workspace_roles r JOIN public.alk_role_coverage c ON c.role_id = r.id AND c.coverage <> 'none'
    CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.alk_workspace_members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
       JOIN public.users u ON u.id = m.user_id AND u.is_active WHERE m.workspace_id = ws AND m.status = 'active' AND mr.role_id = r.id) h
    WHERE r.workspace_id = ws AND EXISTS (SELECT 1 FROM public.alk_role_schedules s WHERE s.role_id = r.id)), '[]'::jsonb);
  closures := coalesce((SELECT jsonb_agg(jsonb_build_object('label', c.label, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'coverage', c.coverage) ORDER BY c.starts_on)
    FROM (SELECT * FROM public.alk_workspace_closures WHERE workspace_id = ws AND ends_on >= (now() AT TIME ZONE tz)::date ORDER BY starts_on LIMIT 10) c), '[]'::jsonb);
  held := coalesce((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*) AS n FROM public.alk_customer_outbox
    WHERE workspace_id = ws AND status = 'held_capability_off' GROUP BY kind) k), '{}'::jsonb);
  rules := coalesce((SELECT jsonb_agg(jsonb_build_object('key', r.key, 'label_en', r.label_en, 'label_ar', r.label_ar, 'what', r.what, 'enabled', r.enabled,
      'target_minutes', r.target_minutes, 'target_pct', r.target_pct, 'responsible', r.responsible, 'hours', r.hours,
      'responsible_staffed', CASE WHEN r.responsible LIKE 'role:%' THEN EXISTS (SELECT 1 FROM alkhoyool_private.sr_people(ws, substr(r.responsible, 6), now())) ELSE true END,
      'signal', CASE WHEN r.what = 'message_reply' THEN jsonb_build_object('clock_start', r.clock_start, 'configured', alkhoyool_private.sr_signal_configured(to_jsonb(r)),
        'seen_at', r.signal_seen_at) END) ORDER BY r.sort, r.key)
    FROM public.alk_service_rules r WHERE r.workspace_id = ws), '[]'::jsonb);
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
    'on_duty_now', (SELECT count(*) FROM alkhoyool_private.ws_on_shift(ws, NULL, now())),
    'service_rules', rules,
    'closures', closures, 'held_outbox', held,
    'held_outbox_total', (SELECT coalesce(sum(value::int), 0) FROM jsonb_each_text(held)),
    'escalations_logged', (SELECT count(*) FROM public.alk_escalation_log WHERE workspace_id = ws AND mode = 'log_only'));
END $$;

-- ================================================================ the board: one card per service rule
-- For [p_from, p_to) as seen by p_viewer (p_all: everyone). Only captured
-- time is measured ("No data — capture off" otherwise, never 0% or 100%).
-- Each rule: total, on time, late, pending, % on time vs its target, inside /
-- outside its hours, misses per person and how the time was measured:
--   message_reply        obligations on the official WhatsApp (ManyChat line); the
--                        clock basis (salesperson request / conversation with a
--                        person / first message, and the flagged fallback)
--   new_lead_first_call  each new lead's first call task, from the Call-button tap
--                        (else the result time, flagged "result time")
--   missed_call_callback each missed inbound call on an official line: the tap on
--                        its callback task, else an outbound call to the customer,
--                        else the result time
--   inbound_call_answer  inbound calls on official lines inside the rule's hours:
--                        answered by a person ÷ all (outside its hours: excluded)
CREATE FUNCTION alkhoyool_private.lz_service_rules(p_ws uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid, p_all boolean, p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE upto timestamptz := least(p_to, p_now); cap tstzmultirange; measured boolean; r public.alk_service_rules; rule jsonb; win tstzmultirange;
  one jsonb; out jsonb := '[]'::jsonb; fm uuid; tmin int;
BEGIN
  SELECT id INTO fm FROM public.models WHERE name = 'followups';
  SELECT coalesce(range_agg(tstzrange(w.starts_at, w.ends_at)), '{}'::tstzmultirange) INTO cap FROM alkhoyool_private.lz_capture_windows(p_ws, p_from, upto) w;
  measured := NOT isempty(cap);
  FOR r IN SELECT * FROM public.alk_service_rules WHERE workspace_id = p_ws ORDER BY sort, key LOOP
    rule := to_jsonb(r);
    tmin := r.target_minutes;
    SELECT coalesce(range_agg(tstzrange(w.starts_at, w.ends_at)), '{}'::tstzmultirange) INTO win FROM alkhoyool_private.sr_windows(p_ws, rule, p_from, p_to) w;

    IF r.what = 'message_reply' THEN
      WITH o AS (
        SELECT x.*, coalesce(x.clock_started_at, x.first_arrival_at) AS clock,
          CASE WHEN x.status = 'responded' OR (x.status = 'no_reply_needed' AND x.late_at IS NULL) THEN 'on_time'
               WHEN x.status = 'open' AND (x.due_at IS NULL OR x.due_at > p_now) THEN 'pending' ELSE 'late' END AS res
        FROM public.alk_response_obligations x
        WHERE x.workspace_id = p_ws AND x.channel = 'whatsapp' AND x.company_number LIKE 'manychat:%'
          AND coalesce(x.clock_started_at, x.first_arrival_at) >= p_from AND coalesce(x.clock_started_at, x.first_arrival_at) < p_to
          AND coalesce(x.clock_started_at, x.first_arrival_at) <@ cap
          AND (p_all OR x.assigned_user_id = p_viewer OR x.responded_by = p_viewer))
      SELECT jsonb_build_object(
        'total', count(*), 'on_time', count(*) FILTER (WHERE res = 'on_time'), 'late', count(*) FILTER (WHERE res = 'late'), 'pending', count(*) FILTER (WHERE res = 'pending'),
        'pct_on_time', alkhoyool_private.lz_pct(count(*) FILTER (WHERE res = 'on_time'), count(*) FILTER (WHERE res <> 'pending')),
        'inside', jsonb_build_object('total', count(*) FILTER (WHERE NOT outside_hours), 'on_time', count(*) FILTER (WHERE NOT outside_hours AND res = 'on_time'),
          'pct', alkhoyool_private.lz_pct(count(*) FILTER (WHERE NOT outside_hours AND res = 'on_time'), count(*) FILTER (WHERE NOT outside_hours AND res <> 'pending'))),
        'outside', jsonb_build_object('total', count(*) FILTER (WHERE outside_hours), 'on_time', count(*) FILTER (WHERE outside_hours AND res = 'on_time'),
          'pct', alkhoyool_private.lz_pct(count(*) FILTER (WHERE outside_hours AND res = 'on_time'), count(*) FILTER (WHERE outside_hours AND res <> 'pending'))),
        'median_minutes', alkhoyool_private.lz_median(ARRAY(SELECT extract(epoch FROM o2.responded_at - o2.clock)::numeric / 60 FROM o o2
          WHERE o2.status IN ('responded','late_responded') AND o2.responded_at IS NOT NULL)),
        'basis', jsonb_build_object(
          'salesperson_requested', count(*) FILTER (WHERE clock_basis = 'salesperson_requested'),
          'human_conversation', count(*) FILTER (WHERE clock_basis = 'human_conversation'),
          'first_message', count(*) FILTER (WHERE coalesce(clock_basis, 'first_message') = 'first_message'),
          'first_message_fallback', count(*) FILTER (WHERE clock_basis = 'first_message_fallback')),
        'by_person', coalesce((SELECT jsonb_agg(jsonb_build_object('user', alkhoyool_private.lz_user_name(g.u), 'user_id', g.u, 'total', g.n, 'misses', g.m) ORDER BY g.m DESC, g.n DESC)
          FROM (SELECT o3.assigned_user_id AS u, count(*) AS n, count(*) FILTER (WHERE o3.res = 'late') AS m FROM o o3 GROUP BY 1) g), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o4.id, 'client_id', o4.client_id, 'customer_phone', o4.customer_phone, 'at', o4.clock,
            'first_arrival_at', o4.first_arrival_at, 'due_at', o4.due_at, 'done_at', o4.responded_at, 'result', o4.res, 'inside', NOT o4.outside_hours,
            'basis', coalesce(o4.clock_basis, 'first_message'), 'assigned', alkhoyool_private.lz_user_name(o4.assigned_user_id),
            'client_name', (SELECT c.data->>'client_name' FROM public.records c WHERE c.id = o4.client_id)) ORDER BY o4.clock DESC)
          FROM (SELECT * FROM o WHERE res <> 'on_time' OR clock_basis = 'first_message_fallback' ORDER BY clock DESC LIMIT 200) o4), '[]'::jsonb))
      INTO one FROM o;
      one := one || jsonb_build_object('awaiting_signal', (SELECT count(*) FROM public.alk_contacts c WHERE c.workspace_id = p_ws AND c.obligation_id IS NULL
          AND c.detail->>'awaiting_signal' = 'true' AND c.arrived_at >= p_from AND c.arrived_at < p_to AND c.arrived_at <@ cap),
        'signal', jsonb_build_object('clock_start', r.clock_start, 'configured', alkhoyool_private.sr_signal_configured(rule), 'seen_at', r.signal_seen_at,
          'kind', r.clock_signal->>'kind', 'value', r.clock_signal->>'value', 'event_type', r.clock_signal->>'event_type'));

    ELSIF r.what = 'new_lead_first_call' THEN
      WITH t AS (
        SELECT x.id, x.data, alkhoyool_private.sales_id(x.data->'client_id') AS client_id,
          alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(x.data->'sales_rep')) AS rep,
          coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) AS arrived,
          nullif(x.data->>'call_started_at','')::timestamptz AS tap,
          CASE WHEN x.data->>'followup_status' = 'completed' THEN nullif(x.data->>'actual_datetime','')::timestamptz END AS result_at,
          (x.data->>'service_inside_hours')::boolean AS inside0, nullif(x.data->>'service_due_at','')::timestamptz AS due0
        FROM public.records x
        WHERE x.model_id = fm AND x.data->>'sales_event_key' = 'initial:' || alkhoyool_private.sales_id(x.data->'client_id')
          AND alkhoyool_private.sales_id(x.data->'followup_type') = 'appointment_booking_call'
          AND coalesce(x.data->>'service_what', 'new_lead_first_call') = 'new_lead_first_call'
          AND nullif(x.data->>'missed_call_id','') IS NULL AND NOT coalesce((x.data->>'initial_contact_satisfied')::boolean, false)
          AND coalesce(x.data->>'followup_status','open') <> 'cancelled'
          AND coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) >= p_from
          AND coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) < p_to
          AND coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) <@ cap),
      t2 AS (
        SELECT t.*, coalesce(t.inside0, t.arrived <@ win) AS inside,
          coalesce(t.due0, CASE WHEN tmin IS NOT NULL THEN alkhoyool_private.sr_add_covered(p_ws, rule, t.arrived, tmin) END) AS due,
          coalesce(t.tap, t.result_at) AS done_at, CASE WHEN t.tap IS NOT NULL THEN 'tap' WHEN t.result_at IS NOT NULL THEN 'result_time' END AS basis
        FROM t WHERE p_all OR t.rep = p_viewer),
      t3 AS (SELECT t2.*, CASE WHEN t2.done_at IS NOT NULL AND (t2.due IS NULL OR t2.done_at <= t2.due) THEN 'on_time'
          WHEN t2.done_at IS NULL AND (t2.due IS NULL OR p_now <= t2.due) THEN 'pending' ELSE 'late' END AS res FROM t2)
      SELECT jsonb_build_object(
        'total', count(*), 'on_time', count(*) FILTER (WHERE res = 'on_time'), 'late', count(*) FILTER (WHERE res = 'late'), 'pending', count(*) FILTER (WHERE res = 'pending'),
        'pct_on_time', alkhoyool_private.lz_pct(count(*) FILTER (WHERE res = 'on_time'), count(*) FILTER (WHERE res <> 'pending')),
        'inside', jsonb_build_object('total', count(*) FILTER (WHERE inside), 'on_time', count(*) FILTER (WHERE inside AND res = 'on_time'),
          'pct', alkhoyool_private.lz_pct(count(*) FILTER (WHERE inside AND res = 'on_time'), count(*) FILTER (WHERE inside AND res <> 'pending'))),
        'outside', jsonb_build_object('total', count(*) FILTER (WHERE NOT inside), 'on_time', count(*) FILTER (WHERE NOT inside AND res = 'on_time'),
          'pct', alkhoyool_private.lz_pct(count(*) FILTER (WHERE NOT inside AND res = 'on_time'), count(*) FILTER (WHERE NOT inside AND res <> 'pending'))),
        'median_minutes', alkhoyool_private.lz_median(ARRAY(SELECT greatest(extract(epoch FROM t4.done_at - t4.arrived), 0)::numeric / 60 FROM t3 t4 WHERE t4.done_at IS NOT NULL AND t4.inside)),
        'basis', jsonb_build_object('tap', count(*) FILTER (WHERE basis = 'tap'), 'result_time', count(*) FILTER (WHERE basis = 'result_time')),
        'by_person', coalesce((SELECT jsonb_agg(jsonb_build_object('user', alkhoyool_private.lz_user_name(g.u), 'user_id', g.u, 'total', g.n, 'misses', g.m) ORDER BY g.m DESC, g.n DESC)
          FROM (SELECT t5.rep AS u, count(*) AS n, count(*) FILTER (WHERE t5.res = 'late') AS m FROM t3 t5 GROUP BY 1) g), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', t6.id, 'client_id', t6.client_id, 'client_name', t6.data->>'client_name', 'at', t6.arrived,
            'due_at', t6.due, 'scheduled_at', t6.data->>'scheduled_datetime', 'done_at', t6.done_at, 'basis', t6.basis, 'result', t6.res, 'inside', t6.inside,
            'assigned', alkhoyool_private.lz_user_name(t6.rep)) ORDER BY t6.arrived DESC)
          FROM (SELECT * FROM t3 WHERE res <> 'on_time' OR basis = 'result_time' ORDER BY arrived DESC LIMIT 200) t6), '[]'::jsonb))
      INTO one FROM t3;

    ELSIF r.what = 'missed_call_callback' THEN
      WITH m AS (
        SELECT x.id, x.client_id, x.customer_phone, x.arrived_at, x.task_id, x.company_number, t.data AS td,
          alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')) AS rep,
          coalesce(nullif(t.data->>'service_due_at','')::timestamptz, nullif(x.detail->>'callback_due_at','')::timestamptz) AS due0,
          coalesce((t.data->>'service_inside_hours')::boolean, (x.detail->>'inside_hours')::boolean, x.arrived_at <@ win) AS inside,
          nullif(t.data->>'call_started_at','')::timestamptz AS tap,
          (SELECT min(y.arrived_at) FROM public.alk_contacts y WHERE y.workspace_id = p_ws AND y.channel = 'call' AND y.direction = 'outbound'
             AND y.customer_phone = x.customer_phone AND y.arrived_at > x.arrived_at) AS called_back,
          CASE WHEN t.data->>'followup_status' = 'completed' THEN nullif(t.data->>'actual_datetime','')::timestamptz END AS result_at
        FROM public.alk_contacts x LEFT JOIN public.records t ON t.id = x.task_id
        WHERE x.workspace_id = p_ws AND x.channel = 'call' AND x.direction = 'inbound' AND x.outcome = 'missed'
          AND (cardinality(r.official_numbers) = 0 OR x.company_number = ANY (r.official_numbers))
          AND x.arrived_at >= p_from AND x.arrived_at < p_to AND x.arrived_at <@ cap),
      m2 AS (
        SELECT m.*, coalesce(m.due0, CASE WHEN tmin IS NOT NULL THEN alkhoyool_private.sr_add_covered(p_ws, rule, m.arrived_at, tmin) END) AS due,
          coalesce(m.tap, least(m.called_back, m.result_at)) AS done_at,
          CASE WHEN m.tap IS NOT NULL THEN 'tap' WHEN m.called_back IS NOT NULL AND (m.result_at IS NULL OR m.called_back <= m.result_at) THEN 'outbound_call'
               WHEN m.result_at IS NOT NULL THEN 'result_time' END AS basis
        FROM m WHERE p_all OR m.rep = p_viewer OR (SELECT x2.owner_user_id FROM public.alk_contacts x2 WHERE x2.id = m.id) = p_viewer),
      m3 AS (SELECT m2.*, CASE WHEN m2.done_at IS NOT NULL AND (m2.due IS NULL OR m2.done_at <= m2.due) THEN 'on_time'
          WHEN m2.done_at IS NULL AND (m2.due IS NULL OR p_now <= m2.due) THEN 'pending' ELSE 'late' END AS res FROM m2)
      SELECT jsonb_build_object(
        'total', count(*), 'on_time', count(*) FILTER (WHERE res = 'on_time'), 'late', count(*) FILTER (WHERE res = 'late'), 'pending', count(*) FILTER (WHERE res = 'pending'),
        'pct_on_time', alkhoyool_private.lz_pct(count(*) FILTER (WHERE res = 'on_time'), count(*) FILTER (WHERE res <> 'pending')),
        'inside', jsonb_build_object('total', count(*) FILTER (WHERE inside), 'on_time', count(*) FILTER (WHERE inside AND res = 'on_time'),
          'pct', alkhoyool_private.lz_pct(count(*) FILTER (WHERE inside AND res = 'on_time'), count(*) FILTER (WHERE inside AND res <> 'pending'))),
        'outside', jsonb_build_object('total', count(*) FILTER (WHERE NOT inside), 'on_time', count(*) FILTER (WHERE NOT inside AND res = 'on_time'),
          'pct', alkhoyool_private.lz_pct(count(*) FILTER (WHERE NOT inside AND res = 'on_time'), count(*) FILTER (WHERE NOT inside AND res <> 'pending'))),
        'basis', jsonb_build_object('tap', count(*) FILTER (WHERE basis = 'tap'), 'outbound_call', count(*) FILTER (WHERE basis = 'outbound_call'),
          'result_time', count(*) FILTER (WHERE basis = 'result_time')),
        'apologies_held', (SELECT count(*) FROM public.alk_customer_outbox b WHERE b.workspace_id = p_ws AND b.kind = 'missed_call_apology'
          AND coalesce(b.scheduled_for, b.created_at) >= p_from AND coalesce(b.scheduled_for, b.created_at) < p_to AND b.status = 'held_capability_off'),
        'by_person', coalesce((SELECT jsonb_agg(jsonb_build_object('user', alkhoyool_private.lz_user_name(g.u), 'user_id', g.u, 'total', g.n, 'misses', g.m) ORDER BY g.m DESC, g.n DESC)
          FROM (SELECT m4.rep AS u, count(*) AS n, count(*) FILTER (WHERE m4.res = 'late') AS m FROM m3 m4 GROUP BY 1) g), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('contact_id', m5.id, 'task_id', m5.task_id, 'client_id', m5.client_id, 'customer_phone', m5.customer_phone,
            'client_name', m5.td->>'client_name', 'at', m5.arrived_at, 'due_at', m5.due, 'done_at', m5.done_at, 'basis', m5.basis, 'result', m5.res, 'inside', m5.inside,
            'assigned', alkhoyool_private.lz_user_name(m5.rep)) ORDER BY m5.arrived_at DESC)
          FROM (SELECT * FROM m3 WHERE res <> 'on_time' OR basis = 'result_time' ORDER BY arrived_at DESC LIMIT 200) m5), '[]'::jsonb))
      INTO one FROM m3;

    ELSE -- inbound_call_answer
      WITH c AS (
        SELECT x.*, x.arrived_at <@ win AS inside, (x.responded_by IS NOT NULL OR nullif(x.responder_label,'') IS NOT NULL) AS by_person
        FROM public.alk_contacts x
        WHERE x.workspace_id = p_ws AND x.channel = 'call' AND x.direction = 'inbound'
          AND (cardinality(r.official_numbers) = 0 OR x.company_number = ANY (r.official_numbers))
          AND x.arrived_at >= p_from AND x.arrived_at < p_to AND x.arrived_at <@ cap
          AND (p_all OR x.responded_by = p_viewer OR x.owner_user_id = p_viewer)),
      k AS (SELECT * FROM c WHERE inside)
      SELECT jsonb_build_object(
        'total', (SELECT count(*) FROM k), 'on_time', (SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person),
        'late', (SELECT count(*) FROM k WHERE NOT (outcome = 'answered' AND by_person)), 'pending', 0,
        'answered', (SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person),
        'missed', (SELECT count(*) FROM k WHERE outcome = 'missed'), 'missing_evidence', (SELECT count(*) FROM k WHERE outcome = 'answered' AND NOT by_person),
        'pct_on_time', alkhoyool_private.lz_pct((SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person), (SELECT count(*) FROM k)),
        'inside', jsonb_build_object('total', (SELECT count(*) FROM k), 'on_time', (SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person),
          'pct', alkhoyool_private.lz_pct((SELECT count(*) FROM k WHERE outcome = 'answered' AND by_person), (SELECT count(*) FROM k))),
        'outside', jsonb_build_object('total', (SELECT count(*) FROM c WHERE NOT inside), 'excluded', true,
          'answered', (SELECT count(*) FROM c WHERE NOT inside AND outcome = 'answered' AND by_person)),
        'by_person', coalesce((SELECT jsonb_agg(jsonb_build_object('user', alkhoyool_private.lz_user_name(g.u), 'user_id', g.u, 'total', g.n, 'misses', 0) ORDER BY g.n DESC)
          FROM (SELECT k2.responded_by AS u, count(*) AS n FROM k k2 WHERE k2.outcome = 'answered' AND k2.responded_by IS NOT NULL GROUP BY 1) g), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('contact_id', k3.id, 'client_id', k3.client_id, 'customer_phone', k3.customer_phone, 'at', k3.arrived_at,
            'result', CASE WHEN k3.outcome = 'answered' AND NOT k3.by_person THEN 'missing_evidence' ELSE 'missed' END, 'inside', true,
            'client_name', (SELECT cl.data->>'client_name' FROM public.records cl WHERE cl.id = k3.client_id)) ORDER BY k3.arrived_at DESC)
          FROM (SELECT * FROM k WHERE NOT (outcome = 'answered' AND by_person) ORDER BY arrived_at DESC LIMIT 200) k3), '[]'::jsonb))
      INTO one;
    END IF;

    IF NOT measured THEN one := one || jsonb_build_object('pct_on_time', NULL); END IF;
    out := out || jsonb_build_array(one || jsonb_build_object('key', r.key, 'label_en', r.label_en, 'label_ar', r.label_ar, 'what', r.what, 'enabled', r.enabled,
      'measured', measured, 'target_minutes', r.target_minutes, 'target_pct', r.target_pct, 'responsible', r.responsible, 'hours', r.hours, 'outside_rule', r.outside,
      'meets', CASE WHEN NOT measured OR one->>'pct_on_time' IS NULL THEN NULL ELSE (one->>'pct_on_time')::numeric >= r.target_pct END));
  END LOOP;
  RETURN out;
END $$;

-- The Phase 5 report (kept as lz_report_core) plus the service-rule cards.
-- (Guarded only so the phase 4 test suites can load this file without
-- phase 5; every release applies 20261010033907 first.)
DO $report$
BEGIN
  IF to_regprocedure('alkhoyool_private.lz_report(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)') IS NULL THEN RETURN; END IF;
  ALTER FUNCTION alkhoyool_private.lz_report(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz) RENAME TO lz_report_core;
  CREATE FUNCTION alkhoyool_private.lz_report(p_ws uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid, p_all boolean, p_now timestamptz)
  RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
  AS $fn$ SELECT alkhoyool_private.lz_report_core(p_ws, p_from, p_to, p_viewer, p_all, p_now)
    || jsonb_build_object('service_rules', alkhoyool_private.lz_service_rules(p_ws, p_from, p_to, p_viewer, p_all, p_now)) $fn$;
  REVOKE ALL ON FUNCTION alkhoyool_private.lz_report(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION alkhoyool_private.lz_report(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz) TO service_role;
END $report$;

-- ================================================================ G. reservation cancelled or expired
-- The client stays in the reservation stage (the stage never moves back) with
-- the status «حجز ملغي» (cancelled) or «حجز منتهي» (expired); the
-- reservation_closed milestone creates the owner's cancelled-reservation
-- follow-up (catalog). Only the two status literals change; the latest
-- sales_effects body (20261010023419) is kept.
DO $effects$
DECLARE d text; a text := '''تم إلغاء الحجز'' ELSE ''انتهت مدة الحجز'' END;'; b text := 'IF status IN (''تم إلغاء الحجز'',''انتهت مدة الحجز'') THEN milestone:=''reservation_closed''; END IF;';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'sales_effects';
  IF d IS NULL OR position(a IN d) = 0 OR position(b IN d) = 0 THEN RAISE EXCEPTION 'Reservation cancellation statuses not found in sales_effects'; END IF;
  d := replace(d, a, '''حجز ملغي'' ELSE ''حجز منتهي'' END;');
  d := replace(d, b, 'IF status IN (''حجز ملغي'',''حجز منتهي'') THEN milestone:=''reservation_closed''; END IF;');
  EXECUTE d;
END $effects$;

-- A new draft reservation opened from a follow-up completes it with the
-- type's reservation outcome: "Requested reservation" after a visit, "Wants
-- another unit" after a cancelled reservation (any outcome that requires the
-- reservation).
CREATE OR REPLACE FUNCTION alkhoyool_private.sales_complete_from_reservation(p_task uuid, p_client uuid, p_reservation uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE t jsonb; cat jsonb; outcome text;
BEGIN
  SELECT r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_task AND m.name = 'followups';
  IF t IS NULL OR alkhoyool_private.sales_id(t->'client_id') IS DISTINCT FROM p_client::text OR coalesce(t->>'followup_status','open') NOT IN ('open','in_progress') THEN RETURN false; END IF;
  SELECT catalog INTO cat FROM public.alk_sales_policy WHERE id;
  outcome := CASE WHEN alkhoyool_private.sales_outcome(cat, alkhoyool_private.sales_id(t->'followup_type'), 'reservation_requested', false) IS NOT NULL THEN 'reservation_requested'
    ELSE (SELECT o->>'value' FROM jsonb_array_elements(coalesce(alkhoyool_private.sales_type_config(cat, alkhoyool_private.sales_id(t->'followup_type'))->'allowed_outcomes','[]'::jsonb)) o
           WHERE coalesce((o->'requires'->>'reservation_id')::boolean, false) LIMIT 1) END;
  IF outcome IS NULL THEN RETURN false; END IF;
  UPDATE public.records SET data = data || jsonb_build_object('call_result', outcome, 'reservation_id', p_reservation, 'actual_datetime', now(),
    'followup_status', 'completed', 'whatsapp_state', NULL, 'completed_by_user', coalesce(alkhoyool_private.sales_actor()::text, t->>'completed_by_user'),
    'completed_by_reservation', true) WHERE id = p_task;
  RETURN true;
END $$;

-- The catalog with the cancelled-reservation follow-up: the type (as
-- src/lib/salesProcess/config.ts generates it) when missing, listed in the
-- reservation stages, and the reservation_closed milestone creating it the
-- next day — replacing an after-visit call there (or no task); any other
-- task a live edit put there is kept. Pure and idempotent.
CREATE FUNCTION alkhoyool_private.sales_catalog_with_cancelled_followup(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE c jsonb := p; s jsonb; stages jsonb := '[]'::jsonb; ms jsonb; creates jsonb; sup jsonb;
  t jsonb := $type${"type":"cancelled_reservation_follow_up","label_ar":"متابعة حجز ملغي","label_en":"Cancelled reservation follow-up","objective_ar":"معرفة رغبة العميل بعد إلغاء الحجز أو انتهائه: وحدة أخرى أو لاحقاً أو لا","objective_en":"Find out what the client wants after the reservation was cancelled or expired: another unit, later, or no","primary_channel":"call","stage":"حجز","context_blocks":["previous_attempts","latest_call_summary","preference_summary"],"preference_summary_fields":["budget","preferred_unit_type"],"allowed_outcomes":[{"value":"wants_another_unit","requires":{"actual_datetime":true,"reservation_id":true},"waiting":"existing_work","next_action_preview":{"kind":"none","note_en":"Open the reservation tool: the new draft reservation is the request and creates the document checkpoints","note_ar":"افتح أداة الحجز: مسودة الحجز الجديدة هي الطلب وتنشئ متابعات المستندات"}},{"value":"interested_later","requires":{"actual_datetime":true},"next_action_preview":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":2,"unit":"days"},"note_en":"Keep in touch on WhatsApp","note_ar":"متابعة عبر واتساب"}},{"value":"not_interested","requires":{"actual_datetime":true,"lost_reason":true,"outcome_notes":true},"client_update_preview":{"stage":"خاسر","status":"غير مهتم"},"is_terminal":true},{"value":"no_answer","requires":{"actual_datetime":true},"client_update_preview":{"status":"لا يوجد رد","note_en":"No answer — schedule retry","note_ar":"لا يوجد رد — جدولة محاولة"},"next_action_preview":{"kind":"create_followup","create_followup_type":"cancelled_reservation_follow_up","delay_days":1},"max_attempts":3,"on_max_attempts":{"next_action":{"kind":"create_followup","create_followup_type":"whatsapp_follow_up","delay":{"value":1,"unit":"days"}},"note_en":"Three unanswered calls — continue on WhatsApp","note_ar":"ثلاث مكالمات بلا رد — المتابعة عبر واتساب"},"secondary":true},{"value":"recontact_later","requires":{"actual_datetime":true,"reschedule_contact_date":true},"client_update_preview":{"status":"إعادة تواصل لاحقًا"},"next_action_preview":{"kind":"schedule_recontact","create_followup_type":"cancelled_reservation_follow_up","use_field":"reschedule_contact_date"},"secondary":true}]}$type$::jsonb;
  closed_creates jsonb := '[{"type":"cancelled_reservation_follow_up","key":"closed","delay":{"value":1,"unit":"days"}}]'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR jsonb_typeof(p->'followup_types') IS DISTINCT FROM 'array' THEN RETURN p; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(c->'followup_types') x WHERE x->>'type' = 'cancelled_reservation_follow_up') THEN
    c := jsonb_set(c, '{followup_types}', (c->'followup_types') || jsonb_build_array(t));
  END IF;
  IF jsonb_typeof(c->'stages') = 'array' THEN
    FOR s IN SELECT value FROM jsonb_array_elements(c->'stages') LOOP
      IF jsonb_typeof(s) = 'object' AND s->>'value' IN ('طلب حجز','حجز') AND jsonb_typeof(s->'followup_types') = 'array'
         AND NOT (s->'followup_types') ? 'cancelled_reservation_follow_up' THEN
        s := jsonb_set(s, '{followup_types}', (s->'followup_types') || '["cancelled_reservation_follow_up"]'::jsonb);
      END IF;
      stages := stages || jsonb_build_array(s);
    END LOOP;
    c := jsonb_set(c, '{stages}', stages);
  END IF;
  IF jsonb_typeof(c->'milestones') = 'object' AND jsonb_typeof(c->'milestones'->'reservation_closed') = 'object' THEN
    ms := c->'milestones'->'reservation_closed';
    creates := CASE WHEN jsonb_typeof(ms->'creates') = 'array' THEN ms->'creates' ELSE '[]'::jsonb END;
    -- The after-visit call (an older seed) and an empty list give way to the new task.
    creates := coalesce((SELECT jsonb_agg(x ORDER BY i) FROM jsonb_array_elements(creates) WITH ORDINALITY y(x, i) WHERE x->>'type' <> 'follow_up_call_after_visit'), '[]'::jsonb);
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(creates) x WHERE x->>'type' = 'cancelled_reservation_follow_up') AND jsonb_array_length(creates) = 0 THEN
      creates := closed_creates;
    END IF;
    sup := ms->'supersedes';
    IF jsonb_typeof(sup) = 'array' AND NOT sup ? 'financing_follow_up' THEN sup := sup || '["financing_follow_up"]'::jsonb; END IF;
    ms := jsonb_set(ms, '{creates}', creates);
    IF sup IS NOT NULL THEN ms := jsonb_set(ms, '{supersedes}', sup); END IF;
    c := jsonb_set(c, '{milestones,reservation_closed}', ms);
  END IF;
  RETURN c;
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.sales_catalog_with_cancelled_followup(jsonb) FROM PUBLIC, anon, authenticated;

-- Statuses, outcomes and the task type in the models' option lists
-- (appended; nothing existing changes).
DO $model$
DECLARE m record; s jsonb; f jsonb; new_sections jsonb; new_fields jsonb; options jsonb; item jsonb; additions jsonb;
  spec jsonb := $spec${
    "clients": {"client_status": [
      {"value":"حجز ملغي","label_ar":"حجز ملغي","label_en":"Cancelled reservation"},
      {"value":"حجز منتهي","label_ar":"حجز منتهي","label_en":"Expired reservation"}]},
    "followups": {
      "call_result": [
        {"value":"wants_another_unit","label_ar":"يريد وحدة أخرى","label_en":"Wants another unit"},
        {"value":"interested_later","label_ar":"مهتم لاحقاً","label_en":"Interested later"}],
      "followup_type": [
        {"value":"cancelled_reservation_follow_up","label_ar":"متابعة حجز ملغي","label_en":"Cancelled reservation follow-up"}]}
  }$spec$::jsonb;
BEGIN
  FOR m IN SELECT id, name, schema FROM public.models WHERE name IN ('clients','followups') LOOP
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

-- The task type (routable by Agent and Manager, like other planned follow-ups)
-- and the live catalog, edited in place (other live edits kept, a version row
-- written, validated).
DO $catalog$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); tid uuid; live jsonb; edited jsonb; errs text[];
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  INSERT INTO public.alk_task_types(workspace_id, key, name_en, name_ar, kind, duration_value, duration_unit, sort)
  VALUES (ws, 'cancelled_reservation_follow_up', 'Cancelled reservation follow-up', 'متابعة حجز ملغي', 'work', 1, 'days', 41)
  ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO tid;
  IF tid IS NOT NULL THEN
    INSERT INTO public.alk_task_type_roles(task_type_id, role_id)
    SELECT tid, r.id FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key IN ('agent','manager') ON CONFLICT DO NOTHING;
  END IF;
  SELECT catalog INTO live FROM public.alk_sales_policy WHERE id;
  IF live IS NULL THEN RETURN; END IF;
  edited := alkhoyool_private.sales_catalog_with_cancelled_followup(live);
  IF edited IS DISTINCT FROM live THEN
    errs := alkhoyool_private.sales_catalog_validate(edited);
    IF cardinality(errs) > 0 THEN RAISE EXCEPTION 'The sales catalog with the cancelled-reservation follow-up is invalid: %', array_to_string(errs, '; '); END IF;
    UPDATE public.alk_sales_policy SET catalog = edited WHERE id;
    INSERT INTO public.alk_sales_policy_versions(catalog, saved_by, note)
    VALUES (edited, NULL, 'Cancelled or expired reservation: stays in the reservation stage, cancelled-reservation follow-up the next day (migration 20261010200100)');
  END IF;
END $catalog$;

-- ================================================================ seeds and the move from shifts
-- Roles: Customer service → customer_service coverage, Agent → sales,
-- Manager → none (backup); other roles none. Role schedules come from the
-- active shifts (customer-service shifts → the Customer service role, sales
-- shifts → the Agent role); without shifts the owner's defaults
-- (Customer service Sun–Thu 08–16, Agent every day 16–22). Each person who
-- staffed a shift keeps that duty as "works <role> on these days" with their
-- level. Shifts and their members stay in place as history.
DO $schedules$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); cs uuid; ag uuid; mg uuid; s record; m record; rid uuid; pos int := 0;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  SELECT id INTO cs FROM public.alk_workspace_roles WHERE workspace_id = ws AND key = 'customer_service';
  SELECT id INTO ag FROM public.alk_workspace_roles WHERE workspace_id = ws AND key = 'agent';
  SELECT id INTO mg FROM public.alk_workspace_roles WHERE workspace_id = ws AND key = 'manager';
  INSERT INTO public.alk_role_coverage(role_id, workspace_id, coverage, level)
  SELECT r.id, ws, CASE r.key WHEN 'customer_service' THEN 'customer_service' WHEN 'agent' THEN 'sales' ELSE 'none' END,
    CASE r.key WHEN 'manager' THEN 'backup' ELSE 'primary' END
  FROM public.alk_workspace_roles r WHERE r.workspace_id = ws
  ON CONFLICT (role_id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.alk_role_schedules WHERE workspace_id = ws) THEN
    IF EXISTS (SELECT 1 FROM public.alk_shifts WHERE workspace_id = ws AND active) THEN
      FOR s IN SELECT * FROM public.alk_shifts WHERE workspace_id = ws AND active ORDER BY sort, start_time LOOP
        rid := CASE s.coverage WHEN 'customer_service' THEN cs ELSE ag END;
        CONTINUE WHEN rid IS NULL;
        pos := pos + 1;
        INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort) VALUES (ws, rid, s.days, s.start_time, s.end_time, pos);
        FOR m IN SELECT * FROM public.alk_shift_members sm WHERE sm.shift_id = s.id ORDER BY sm.sort LOOP
          INSERT INTO public.alk_member_schedules(workspace_id, user_id, role_id, mode, level, days, start_time, end_time, note, sort)
          SELECT ws, m.user_id, rid, 'work', m.level, s.days, s.start_time, s.end_time, left('From shift ' || s.name_en, 300), m.sort
           WHERE EXISTS (SELECT 1 FROM public.alk_workspace_members wm WHERE wm.workspace_id = ws AND wm.user_id = m.user_id AND wm.status = 'active');
        END LOOP;
      END LOOP;
    ELSE
      IF cs IS NOT NULL THEN INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort) VALUES (ws, cs, ARRAY[0,1,2,3,4]::smallint[], '08:00', '16:00', 1); END IF;
      IF ag IS NOT NULL THEN INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort) VALUES (ws, ag, ARRAY[0,1,2,3,4,5,6]::smallint[], '16:00', '22:00', 2); END IF;
    END IF;
  END IF;
END $schedules$;

-- The four service rules (owner decisions, 2026-10-10). Official channels only.
DO $rules$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); n jsonb; x jsonb;
BEGIN
  IF ws IS NULL OR EXISTS (SELECT 1 FROM public.alk_service_rules WHERE workspace_id = ws) THEN RETURN; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements($seed$[
    {"key":"official_whatsapp_reply","label_en":"Reply on the official WhatsApp","label_ar":"الرد على واتساب الرسمي","what":"message_reply",
     "hours":[{"days":[0,1,2,3,4,5,6],"start":"08:00","end":"21:00"}],"target_minutes":5,"target_pct":95,"responsible":"role:customer_service",
     "clock_start":"salesperson_requested","clock_signal":{"kind":"tag","value":"","event_type":"tag_added","human_session_hours":24},
     "outside":{"mode":"next_open","after_open_minutes":15},"sort":1},
    {"key":"new_lead_first_call","label_en":"First call to a new lead","label_ar":"أول اتصال بالعميل الجديد","what":"new_lead_first_call",
     "hours":[{"days":[0,1,2,3,4],"start":"08:00","end":"22:00"},{"days":[5,6],"start":"16:00","end":"22:00"}],"target_minutes":5,"target_pct":95,"responsible":"on_duty",
     "clock_start":"lead_arrival","outside":{"mode":"window","not_before":"12:00","due_by":"13:00","after_open_minutes":5},"sort":2},
    {"key":"missed_call_callback","label_en":"Call back a missed call","label_ar":"معاودة الاتصال بالمكالمة الفائتة","what":"missed_call_callback",
     "hours":[{"days":[0,1,2,3,4],"start":"08:00","end":"22:00"},{"days":[5,6],"start":"16:00","end":"22:00"}],"target_minutes":5,"target_pct":95,"responsible":"on_duty",
     "clock_start":"missed_call","outside":{"mode":"window","not_before":"12:00","due_by":"13:00","after_open_minutes":5},
     "apology":{"enabled":true,"template_key":"missed_call_apology",
       "message_ar":"نعتذر عن عدم الرد على اتصالك، سنعاود الاتصال بك في أقرب وقت. — الخيول العربية",
       "message_en":"Sorry we missed your call — we will call you back shortly. Alkhoyool"},"sort":3},
    {"key":"inbound_calls_answered","label_en":"Inbound calls answered","label_ar":"الرد على المكالمات الواردة","what":"inbound_call_answer",
     "hours":[{"days":[0,1,2,3,4],"start":"08:00","end":"16:00"}],"target_pct":95,"responsible":"role:customer_service",
     "clock_start":"call_arrival","outside":{"mode":"not_measured"},"sort":4}
  ]$seed$::jsonb) LOOP
    -- A role the workspace does not have: whoever is on duty instead.
    IF x->>'responsible' LIKE 'role:%' AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = ws AND r.key = substr(x->>'responsible', 6)) THEN
      x := x || '{"responsible":"on_duty"}'::jsonb;
    END IF;
    n := alkhoyool_private.sr_normalize(ws, x);
    INSERT INTO public.alk_service_rules(workspace_id, key, label_en, label_ar, what, channel, lines, official_numbers, hours, target_minutes, target_pct,
      responsible, clock_start, clock_signal, done_by, outside, apology, enabled, sort)
    VALUES (ws, n->>'key', n->>'label_en', n->>'label_ar', n->>'what', n->>'channel', n->>'lines', '{}', n->'hours', (n->>'target_minutes')::int, (n->>'target_pct')::int,
      n->>'responsible', n->>'clock_start', n->'clock_signal', n->>'done_by', n->'outside', n->'apology', true, (n->>'sort')::int);
  END LOOP;
  PERFORM alkhoyool_private.sr_snapshot(ws, NULL, 'Seeded service rules (migration 20261010200100)');
END $rules$;

-- ================================================================ grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'alkhoyool_private.ws_duty(uuid,timestamptz,timestamptz)', 'alkhoyool_private.sr_hhmm(text,boolean)', 'alkhoyool_private.sr_normalize(uuid,jsonb)',
    'alkhoyool_private.sr_rule(uuid,text)', 'alkhoyool_private.sr_coverage(uuid,jsonb)', 'alkhoyool_private.sr_signal_configured(jsonb)',
    'alkhoyool_private.sr_windows(uuid,jsonb,timestamptz,timestamptz)', 'alkhoyool_private.sr_covered(uuid,jsonb,timestamptz)',
    'alkhoyool_private.sr_next_open(uuid,jsonb,timestamptz)', 'alkhoyool_private.sr_add_covered(uuid,jsonb,timestamptz,numeric)',
    'alkhoyool_private.sr_due(uuid,jsonb,timestamptz)', 'alkhoyool_private.sr_people(uuid,text,timestamptz)', 'alkhoyool_private.sr_personal_number(uuid,text)',
    'alkhoyool_private.response_eligible(uuid,uuid,text,timestamptz)',
    'alkhoyool_private.response_open(uuid,text,text,text,uuid,uuid[],timestamptz,timestamptz,text,text,uuid)',
    'alkhoyool_private.response_signal(uuid,text,text,uuid,timestamptz,text)', 'alkhoyool_private.capture_manychat_signal(public.alkhoyool_manychat_items)',
    'alkhoyool_private.service_task_timing()', 'alkhoyool_private.service_task_assign()', 'alkhoyool_private.sr_snapshot(uuid,uuid,text)',
    'alkhoyool_private.schedule_days(jsonb)', 'alkhoyool_private.lz_service_rules(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)',
    'public.alk_followup_call_tap(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- As the Phase 0 time functions: callable by signed-in people (other definer functions use them).
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.ws_duty(uuid,timestamptz,timestamptz)', 'public.alk_followup_call_tap(uuid)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.ws_duty(uuid,timestamptz,timestamptz)',
    'alkhoyool_private.lz_service_rules(uuid,timestamptz,timestamptz,uuid,boolean,timestamptz)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;
