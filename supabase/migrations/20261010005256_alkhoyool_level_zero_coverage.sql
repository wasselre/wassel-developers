-- Level Zero, phase 0: operating calendar and coverage per workspace.
-- Shifts say when each kind of coverage (customer service, sales) is staffed
-- and by whom (primary / backup); closures remove time from shifts (holidays,
-- exceptional closures); absences hand a person's shift time to a cover.
-- Operating targets and escalation settings live in alk_workspaces.settings.
-- Everything is edited from Settings → Workspaces and written only through
-- alk_coverage_save, which checks permissions and writes alk_access_audit.
-- No hours, timezone or people are hard-coded in the time functions: they
-- read these tables and settings. Nothing here is scheduled or sends anything.
-- See docs/level-zero.md.
BEGIN;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.alk_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  coverage text NOT NULL CHECK (coverage IN ('customer_service','sales')),
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 80),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 80),
  -- 0 = Sunday … 6 = Saturday (extract(dow)).
  days smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  start_time time NOT NULL,
  -- Up to 24:00; shifts do not cross midnight (use two shifts instead).
  end_time time NOT NULL CHECK (end_time <= '24:00'::time),
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX alk_shifts_workspace ON public.alk_shifts(workspace_id, coverage);

CREATE TABLE public.alk_shift_members (
  shift_id uuid NOT NULL REFERENCES public.alk_shifts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  level text NOT NULL DEFAULT 'primary' CHECK (level IN ('primary','backup')),
  sort int NOT NULL DEFAULT 0,
  PRIMARY KEY (shift_id, user_id)
);
CREATE INDEX alk_shift_members_user ON public.alk_shift_members(user_id);

CREATE TABLE public.alk_workspace_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'holiday' CHECK (kind IN ('holiday','closure')),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  -- NULL = every kind of coverage.
  coverage text CHECK (coverage IS NULL OR coverage IN ('customer_service','sales')),
  -- NULL times = the whole day; otherwise closed only between them, each day.
  from_time time,
  to_time time CHECK (to_time IS NULL OR to_time <= '24:00'::time),
  CHECK (ends_on >= starts_on AND ends_on - starts_on <= 366),
  CHECK ((from_time IS NULL) = (to_time IS NULL) AND (from_time IS NULL OR to_time > from_time))
);
CREATE INDEX alk_workspace_closures_dates ON public.alk_workspace_closures(workspace_id, starts_on, ends_on);

CREATE TABLE public.alk_member_absences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  cover_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '366 days'),
  CHECK (cover_user_id IS NULL OR cover_user_id <> user_id)
);
CREATE INDEX alk_member_absences_when ON public.alk_member_absences(workspace_id, user_id, starts_at, ends_at);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['alk_shifts','alk_shift_members','alk_workspace_closures','alk_member_absences'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY alkhoyool_account_boundary ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))', t);
  END LOOP;
END $rls$;
-- Participants of the workspace read coverage (My Work and dashboards need it);
-- writes only through alk_coverage_save.
CREATE POLICY alk_access_read ON public.alk_shifts FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_workspace_participant(workspace_id)));
CREATE POLICY alk_access_read ON public.alk_shift_members FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.alk_shifts s WHERE s.id = shift_id AND alkhoyool_private.is_workspace_participant(s.workspace_id)));
CREATE POLICY alk_access_read ON public.alk_workspace_closures FOR SELECT TO authenticated USING ((SELECT alkhoyool_private.is_workspace_participant(workspace_id)));
CREATE POLICY alk_access_read ON public.alk_member_absences FOR SELECT TO authenticated USING (user_id = (SELECT alkhoyool_private.app_user_id()) OR cover_user_id = (SELECT alkhoyool_private.app_user_id()) OR (SELECT alkhoyool_private.can_configure(workspace_id)));

-- ---------------------------------------------------------------- time functions
CREATE FUNCTION alkhoyool_private.ws_tz(p_ws uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce((SELECT nullif(w.settings->>'timezone','') FROM public.alk_workspaces w WHERE w.id = p_ws), 'Asia/Riyadh') $$;

-- Covered time between p_from and p_to: one row per shift occurrence, with
-- closures cut out (a partial closure can split an occurrence in two).
-- p_coverage NULL = every kind of coverage.
CREATE FUNCTION alkhoyool_private.ws_windows(p_ws uuid, p_coverage text, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (shift_id uuid, coverage text, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH tz AS (SELECT alkhoyool_private.ws_tz(p_ws) AS z),
  span AS (
    SELECT g::date AS day FROM tz,
      generate_series(((p_from AT TIME ZONE tz.z)::date - 1)::timestamp, ((p_to AT TIME ZONE tz.z)::date + 1)::timestamp, interval '1 day') g
  ),
  occ AS (
    SELECT s.id, s.coverage, d.day,
      tstzrange((d.day + s.start_time) AT TIME ZONE tz.z, (d.day + s.end_time) AT TIME ZONE tz.z, '[)') AS r
    FROM public.alk_shifts s CROSS JOIN span d CROSS JOIN tz
    WHERE s.workspace_id = p_ws AND s.active AND (p_coverage IS NULL OR s.coverage = p_coverage)
      AND extract(dow FROM d.day)::smallint = ANY (s.days)
  )
  SELECT o.id, o.coverage, lower(x), upper(x)
  FROM occ o CROSS JOIN tz
  CROSS JOIN LATERAL unnest(
    tstzmultirange(o.r) - coalesce((
      SELECT range_agg(CASE WHEN c.from_time IS NULL
        THEN tstzrange(o.day::timestamp AT TIME ZONE tz.z, (o.day + 1)::timestamp AT TIME ZONE tz.z, '[)')
        ELSE tstzrange((o.day + c.from_time) AT TIME ZONE tz.z, (o.day + c.to_time) AT TIME ZONE tz.z, '[)') END)
      FROM public.alk_workspace_closures c
      WHERE c.workspace_id = p_ws AND o.day BETWEEN c.starts_on AND c.ends_on
        AND (c.coverage IS NULL OR c.coverage = o.coverage)), '{}'::tstzmultirange)
  ) x
  WHERE upper(x) > p_from AND lower(x) < p_to
$$;

CREATE FUNCTION alkhoyool_private.ws_covered(p_ws uuid, p_coverage text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_at, p_at + interval '1 second') w
  WHERE w.starts_at <= p_at AND p_at < w.ends_at) $$;

-- p_at itself when covered, otherwise the start of the next covered window
-- (searched up to 31 days ahead; NULL when nothing is staffed).
CREATE FUNCTION alkhoyool_private.ws_next_open(p_ws uuid, p_coverage text, p_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT min(greatest(w.starts_at, p_at)) FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_at, p_at + interval '31 days') w
  WHERE w.ends_at > p_at $$;

-- "The next period": the start of the first window that begins once the
-- window containing p_at has ended. Outside coverage it is the next opening.
-- With p_coverage NULL a morning customer-service window is followed by the
-- evening sales window.
CREATE FUNCTION alkhoyool_private.ws_period_after(p_ws uuid, p_coverage text, p_at timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cur_end timestamptz;
BEGIN
  SELECT max(w.ends_at) INTO cur_end FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_at, p_at + interval '1 second') w
   WHERE w.starts_at <= p_at AND p_at < w.ends_at;
  IF cur_end IS NULL THEN RETURN alkhoyool_private.ws_next_open(p_ws, p_coverage, p_at); END IF;
  RETURN (SELECT min(w.starts_at) FROM alkhoyool_private.ws_windows(p_ws, p_coverage, cur_end, cur_end + interval '31 days') w
           WHERE w.starts_at >= cur_end);
END $$;

-- Adds p_minutes of covered time to p_at (deadlines that pause outside
-- coverage). NULL when the coverage runs out within 62 days.
CREATE FUNCTION alkhoyool_private.ws_add_covered(p_ws uuid, p_coverage text, p_at timestamptz, p_minutes numeric) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE remaining interval := make_interval(secs => (greatest(p_minutes, 0) * 60)::double precision); cursor_at timestamptz := p_at; s timestamptz; w record;
BEGIN
  FOR w IN SELECT x.starts_at, x.ends_at FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_at, p_at + interval '62 days') x
            WHERE x.ends_at > p_at ORDER BY x.starts_at, x.ends_at LOOP
    s := greatest(w.starts_at, cursor_at);
    CONTINUE WHEN s >= w.ends_at;
    IF w.ends_at - s >= remaining THEN RETURN s + remaining; END IF;
    remaining := remaining - (w.ends_at - s);
    cursor_at := w.ends_at;
  END LOOP;
  RETURN NULL;
END $$;

-- People staffing a coverage at p_at, primaries first. An absent person is
-- replaced by their cover (covering_for names the absent person); an absent
-- person without a cover is left out. Inactive accounts never appear.
CREATE FUNCTION alkhoyool_private.ws_on_shift(p_ws uuid, p_coverage text, p_at timestamptz)
RETURNS TABLE (user_id uuid, level text, covering_for uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH cur AS (
    SELECT DISTINCT w.shift_id FROM alkhoyool_private.ws_windows(p_ws, p_coverage, p_at, p_at + interval '1 second') w
     WHERE w.starts_at <= p_at AND p_at < w.ends_at
  ), absent AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, a.cover_user_id FROM public.alk_member_absences a
     WHERE a.workspace_id = p_ws AND a.starts_at <= p_at AND p_at < a.ends_at
     ORDER BY a.user_id, a.starts_at DESC
  ), staffed AS (
    SELECT sm.user_id, sm.level, sm.sort FROM public.alk_shift_members sm JOIN cur ON cur.shift_id = sm.shift_id
  ), people AS (
    SELECT st.user_id, st.level, st.sort, NULL::uuid AS covering_for FROM staffed st
     WHERE NOT EXISTS (SELECT 1 FROM absent a WHERE a.user_id = st.user_id)
    UNION ALL
    SELECT a.cover_user_id, st.level, st.sort, st.user_id FROM staffed st JOIN absent a ON a.user_id = st.user_id
     WHERE a.cover_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM absent a2 WHERE a2.user_id = a.cover_user_id)
  ), one AS (
    SELECT DISTINCT ON (p.user_id) p.user_id, p.level, p.sort, p.covering_for FROM people p
      JOIN public.users u ON u.id = p.user_id AND u.is_active
     ORDER BY p.user_id, (p.level = 'backup'), p.covering_for NULLS FIRST, p.sort
  )
  SELECT one.user_id, one.level, one.covering_for FROM one ORDER BY (one.level = 'backup'), one.sort, one.user_id
$$;

-- Escalation contact for a person: the configured supervisor, else their
-- team leader, else the first holder of the configured supervisor role
-- (default "manager"), else a system owner.
CREATE FUNCTION alkhoyool_private.ws_supervisor(p_ws uuid, p_user uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH cfg AS (SELECT w.settings->'escalation' AS e FROM public.alk_workspaces w WHERE w.id = p_ws)
  SELECT coalesce(
    (SELECT u.id FROM cfg JOIN public.users u ON u.id = nullif(cfg.e->>'supervisor_user_id','')::uuid AND u.is_active),
    (SELECT t.leader_user_id FROM public.alk_workspace_members m JOIN public.alk_workspace_teams t ON t.id = m.team_id
       JOIN public.users u ON u.id = t.leader_user_id AND u.is_active
      WHERE m.workspace_id = p_ws AND m.user_id = p_user AND m.status = 'active' AND t.leader_user_id <> p_user LIMIT 1),
    (SELECT m.user_id FROM cfg, public.alk_workspace_members m
       JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
       JOIN public.alk_workspace_roles r ON r.id = mr.role_id
       JOIN public.users u ON u.id = m.user_id AND u.is_active
      WHERE m.workspace_id = p_ws AND m.status = 'active' AND r.key = coalesce(nullif(cfg.e->>'supervisor_role',''), 'manager')
        AND m.user_id IS DISTINCT FROM p_user
      ORDER BY u.name_en LIMIT 1),
    (SELECT o.user_id FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id AND u.is_active
      ORDER BY o.granted_at LIMIT 1))
$$;

REVOKE ALL ON FUNCTION alkhoyool_private.ws_tz(uuid), alkhoyool_private.ws_windows(uuid,text,timestamptz,timestamptz),
  alkhoyool_private.ws_covered(uuid,text,timestamptz), alkhoyool_private.ws_next_open(uuid,text,timestamptz),
  alkhoyool_private.ws_period_after(uuid,text,timestamptz), alkhoyool_private.ws_add_covered(uuid,text,timestamptz,numeric),
  alkhoyool_private.ws_on_shift(uuid,text,timestamptz), alkhoyool_private.ws_supervisor(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.ws_tz(uuid), alkhoyool_private.ws_windows(uuid,text,timestamptz,timestamptz),
  alkhoyool_private.ws_covered(uuid,text,timestamptz), alkhoyool_private.ws_next_open(uuid,text,timestamptz),
  alkhoyool_private.ws_period_after(uuid,text,timestamptz), alkhoyool_private.ws_add_covered(uuid,text,timestamptz,numeric),
  alkhoyool_private.ws_on_shift(uuid,text,timestamptz), alkhoyool_private.ws_supervisor(uuid,uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------- operating settings
-- Normalizes the operating part of alk_workspaces.settings. Unknown keys are
-- rejected; missing keys take the defaults below.
CREATE FUNCTION alkhoyool_private.ops_settings_normalize(p_ws uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  tz text := coalesce(nullif(p->>'timezone',''), 'Asia/Riyadh');
  t jsonb := coalesce(p->'targets', '{}'::jsonb);
  e jsonb := coalesce(p->'escalation', '{}'::jsonb);
  o jsonb := coalesce(p->'outside_hours', '{}'::jsonb);
  k text; v numeric; out_t jsonb := '{}'::jsonb; out_e jsonb; out_o jsonb; realtime jsonb; cov jsonb;
  -- key, min, max, default
  limits jsonb := '{"message_response_minutes":[1,240,5],"first_call_minutes":[1,240,5],"missed_call_callback_minutes":[1,240,5],
    "inbound_answer_rate_pct":[1,100,95],"backlog_due_after_opening_minutes":[0,240,5]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Operating settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('timezone','targets','escalation','outside_hours') THEN RAISE EXCEPTION 'Unknown operating setting %', k; END IF;
  END LOOP;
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
    IF k NOT IN ('ack_enabled','call_callback_after_opening_minutes') THEN RAISE EXCEPTION 'Unknown outside-hours setting %', k; END IF;
  END LOOP;
  IF o ? 'ack_enabled' AND jsonb_typeof(o->'ack_enabled') <> 'boolean' THEN RAISE EXCEPTION 'ack_enabled must be true or false'; END IF;
  v := coalesce((o->>'call_callback_after_opening_minutes')::numeric, 15);
  IF v < 0 OR v > 240 OR v <> round(v) THEN RAISE EXCEPTION 'Outside-hours callback must be 0–240 minutes after opening'; END IF;
  -- The acknowledgement message is only configured here; sending stays off
  -- until a reviewed capability change enables customer-facing sends.
  out_o := jsonb_build_object('ack_enabled', coalesce((o->>'ack_enabled')::boolean, false), 'call_callback_after_opening_minutes', v::int);

  RETURN jsonb_build_object('timezone', tz, 'targets', out_t, 'escalation', out_e, 'outside_hours', out_o);
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.ops_settings_normalize(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.ops_settings_normalize(uuid,jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------- RPCs
-- Coverage configuration of one workspace for its settings screen, plus the
-- covered windows of the next seven days as a check of what was configured.
CREATE FUNCTION public.alk_coverage_workspace(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; tz text; day0 timestamptz; ops jsonb;
BEGIN
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.can_configure(w.id) THEN RAISE EXCEPTION 'Workspace settings access required' USING ERRCODE = '42501'; END IF;
  tz := alkhoyool_private.ws_tz(w.id);
  day0 := (now() AT TIME ZONE tz)::date::timestamp AT TIME ZONE tz;
  -- Stored settings can go stale (e.g. the supervisor role was deleted); the
  -- screen then shows defaults and flags it instead of failing to load.
  BEGIN
    ops := alkhoyool_private.ops_settings_normalize(w.id, jsonb_strip_nulls(jsonb_build_object(
      'timezone', w.settings->'timezone', 'targets', w.settings->'targets', 'escalation', w.settings->'escalation', 'outside_hours', w.settings->'outside_hours')));
  EXCEPTION WHEN OTHERS THEN
    ops := alkhoyool_private.ops_settings_normalize(w.id, '{}'::jsonb) || jsonb_build_object('invalid', SQLERRM);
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

-- Covered windows for reports (e.g. the calls dashboard's working hours).
-- Readable by participants of the workspace; at most 800 days per call.
CREATE FUNCTION public.alk_coverage_windows(p_kind text, p_coverages text[], p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind(p_kind);
BEGIN
  IF ws IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  IF NOT alkhoyool_private.is_workspace_participant(ws) THEN RAISE EXCEPTION 'Workspace access required' USING ERRCODE = '42501'; END IF;
  IF p_to <= p_from OR p_to - p_from > interval '800 days' THEN RAISE EXCEPTION 'Choose a range of at most 800 days'; END IF;
  RETURN jsonb_build_object(
    'timezone', alkhoyool_private.ws_tz(ws),
    'configured', EXISTS (SELECT 1 FROM public.alk_shifts s WHERE s.workspace_id = ws AND s.active AND (p_coverages IS NULL OR s.coverage = ANY (p_coverages))),
    'windows', coalesce((SELECT jsonb_agg(jsonb_build_object('coverage', x.coverage, 'starts_at', x.starts_at, 'ends_at', x.ends_at) ORDER BY x.starts_at)
      FROM alkhoyool_private.ws_windows(ws, NULL, p_from, p_to) x WHERE p_coverages IS NULL OR x.coverage = ANY (p_coverages)), '[]'::jsonb));
END $$;

-- All coverage writes. Returns the refreshed coverage configuration.
CREATE FUNCTION public.alk_coverage_save(p_workspace uuid, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); sid uuid; x jsonb; uid uuid; pos int := 0; v_days smallint[];
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO w FROM public.alk_workspaces WHERE id = p_workspace FOR UPDATE;
  IF w.id IS NULL THEN RAISE EXCEPTION 'Unknown workspace' USING ERRCODE = 'P0002'; END IF;
  p_payload := coalesce(p_payload, '{}'::jsonb);

  IF p_action = 'ops_settings_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    UPDATE public.alk_workspaces SET settings = settings || alkhoyool_private.ops_settings_normalize(w.id, p_payload), updated_at = now() WHERE id = w.id;

  ELSIF p_action = 'shift_save' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    SELECT coalesce(array_agg(DISTINCT d::smallint ORDER BY d::smallint), '{}') INTO v_days FROM jsonb_array_elements_text(coalesce(p_payload->'days','[]'::jsonb)) d;
    sid := nullif(p_payload->>'id','')::uuid;
    IF sid IS NULL THEN
      INSERT INTO public.alk_shifts(workspace_id, coverage, name_en, name_ar, days, start_time, end_time, active, sort)
      VALUES (w.id, p_payload->>'coverage', p_payload->>'name_en', coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'), v_days,
        (p_payload->>'start_time')::time, (p_payload->>'end_time')::time, coalesce((p_payload->>'active')::boolean, true), coalesce((p_payload->>'sort')::int, 0))
      RETURNING id INTO sid;
    ELSE
      UPDATE public.alk_shifts SET coverage = p_payload->>'coverage', name_en = p_payload->>'name_en', name_ar = coalesce(nullif(p_payload->>'name_ar',''), p_payload->>'name_en'),
        days = v_days, start_time = (p_payload->>'start_time')::time, end_time = (p_payload->>'end_time')::time,
        active = coalesce((p_payload->>'active')::boolean, true), sort = coalesce((p_payload->>'sort')::int, sort), updated_at = now()
      WHERE id = sid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown shift'; END IF;
    END IF;
    DELETE FROM public.alk_shift_members WHERE shift_id = sid;
    FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'members','[]'::jsonb)) LOOP
      pos := pos + 1;
      uid := (x->>'user_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM alkhoyool_private.user_role_ids(w.id, uid)) THEN
        RAISE EXCEPTION 'Everyone on a shift must be an active member of this workspace';
      END IF;
      INSERT INTO public.alk_shift_members(shift_id, user_id, level, sort) VALUES (sid, uid, coalesce(nullif(x->>'level',''),'primary'), pos)
      ON CONFLICT (shift_id, user_id) DO UPDATE SET level = excluded.level, sort = excluded.sort;
    END LOOP;

  ELSIF p_action = 'shift_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    DELETE FROM public.alk_shifts WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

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

REVOKE ALL ON FUNCTION public.alk_coverage_workspace(uuid), public.alk_coverage_windows(text,text[],timestamptz,timestamptz),
  public.alk_coverage_save(uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alk_coverage_workspace(uuid), public.alk_coverage_windows(text,text[],timestamptz,timestamptz),
  public.alk_coverage_save(uuid,text,jsonb) TO authenticated;

-- One entry point for timed work. Not scheduled by this migration: running it
-- on a timer is a reviewed capability change (docs/level-zero.md). Today it
-- only runs the existing sales sweep.
CREATE FUNCTION public.alk_ops_tick(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RETURN jsonb_build_object('at', p_now, 'sales_sweep', public.alk_sales_sweep(p_now));
END $$;
REVOKE ALL ON FUNCTION public.alk_ops_tick(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_ops_tick(timestamptz) TO service_role;

-- ---------------------------------------------------------------- Sales seed
DO $seed$
DECLARE sl uuid := alkhoyool_private.workspace_of_kind('sales'); r uuid;
BEGIN
  IF sl IS NULL THEN RETURN; END IF;

  -- Customer service: answers and qualifies anyone, never changes ownership.
  INSERT INTO public.alk_workspace_roles(workspace_id, key, name_en, name_ar, description)
  VALUES (sl, 'customer_service', 'Customer service', 'خدمة العملاء', 'Answers calls and messages, qualifies new leads; does not own clients')
  ON CONFLICT (workspace_id, key) DO NOTHING RETURNING id INTO r;
  IF r IS NOT NULL THEN
    INSERT INTO public.alk_workspace_role_permissions(role_id, permission_key, scope)
    SELECT r, k, 'all' FROM unnest(ARRAY['clients.view','clients.edit','followups.view','conversations.view','conversations.send','calls.recordings']) k
    WHERE EXISTS (SELECT 1 FROM public.alk_permission_catalog c WHERE c.key = k);
  END IF;

  UPDATE public.alk_workspaces SET settings = settings || alkhoyool_private.ops_settings_normalize(sl, '{}'::jsonb), updated_at = now()
  WHERE id = sl AND NOT (settings ? 'targets');

  -- Alkhoyool hours: customer service Sunday–Thursday 08:00–16:00; the sales
  -- team every day 16:00–22:00. People are assigned in settings.
  IF NOT EXISTS (SELECT 1 FROM public.alk_shifts WHERE workspace_id = sl) THEN
    INSERT INTO public.alk_shifts(workspace_id, coverage, name_en, name_ar, days, start_time, end_time, sort) VALUES
      (sl, 'customer_service', 'Customer service', 'خدمة العملاء', ARRAY[0,1,2,3,4]::smallint[], '08:00', '16:00', 1),
      (sl, 'sales', 'Sales evening', 'المبيعات المسائية', ARRAY[0,1,2,3,4,5,6]::smallint[], '16:00', '22:00', 2);
  END IF;
END $seed$;

NOTIFY pgrst, 'reload schema';
COMMIT;
