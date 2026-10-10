-- Sales duty roster (owner decisions, 2026-10-10), forward-only. Builds on the
-- Level Zero migrations (20261010005256 … 20261010033907), the catalog cleanup
-- 20261010200000, the working schedules and service rules 20261010200100 and
-- main's Maqsam incoming alerts 20261010170529. See docs/level-zero.md, section
-- "Duty roster".
--
-- A. Duties on the schedule. A fixed list — whatsapp_replies, inbound_calls,
--    new_lead_calls, missed_call_callbacks, own_followups — is held per
--    schedule block: every role default block and every personal override has
--    days + hours + duties. Overrides may add or remove duties (dated or
--    weekly) or bring another role's duties. ws_roster computes who holds
--    which duty when; duty_holders who holds one now (absences → cover).
--    There are no backups any more: the level column stays but is not used by
--    the roster, and the pre-deadline warning goes to the duty holder.
-- B. Each service rule points to a duty (responsible 'duty:<key>'); the four
--    standards share Sun–Thu 08:00–22:00, Fri–Sat 16:00–22:00 at 95 %.
--    Routing inside a duty: the client's owner when they hold it now, else the
--    holder with the least open work (deterministic). Misses are attributed to
--    the holder at the time.
-- C. Rule 4 (new leads called within 5 minutes) measures only ad leads and
--    broadcast replies, recognised by configurable markers (intake source,
--    ad data on the client, ManyChat tags / events / fields); other new leads
--    keep their first call but are reported as "not measured". A broadcast
--    reply from an existing client gets a first call too (owner first).
-- D. Calls are answered in the Maqsam mobile app: imported Maqsam calls are
--    captured by the (unscheduled) ops tick, missed calls become callback
--    tasks for the routed holder with an in-app notification, and the
--    existing incoming-call alerts also reach whoever holds inbound_calls.
-- E. Settings and screens: role/person duty blocks, the weekly roster, the
--    "right now" panel and gaps, the My Work duty line, the rule editor and the
--    board cards read the RPCs below.
--
-- Nothing is sent, scheduled or activated: capture stays as it is (off unless
-- enabled), alk_ops_tick stays unscheduled, escalations stay log-only by
-- default, incoming-call routing keeps its own enabled switch. No cron,
-- worker, webhook, external send or isolation change.
BEGIN;

-- ================================================================ A. duties
CREATE FUNCTION alkhoyool_private.duty_keys() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks','own_followups']::text[] $$;

-- The customer-facing duties (everything except one's own planned follow-ups).
CREATE FUNCTION alkhoyool_private.inbound_duties() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks']::text[] $$;

-- The duty a kind of work needs by default.
CREATE FUNCTION alkhoyool_private.duty_for_what(p_what text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_what WHEN 'message_reply' THEN 'whatsapp_replies' WHEN 'inbound_call_answer' THEN 'inbound_calls'
  WHEN 'new_lead_first_call' THEN 'new_lead_calls' WHEN 'missed_call_callback' THEN 'missed_call_callbacks' END $$;

-- The duty a rule makes responsible ('duty:<key>'; a legacy role or "on duty"
-- value maps to the default duty of its work).
CREATE FUNCTION alkhoyool_private.sr_duty(p_rule jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN p_rule->>'responsible' LIKE 'duty:%' THEN substr(p_rule->>'responsible', 6) ELSE alkhoyool_private.duty_for_what(p_rule->>'what') END $$;

ALTER TABLE public.alk_role_schedules ADD COLUMN duties text[] NOT NULL DEFAULT '{}'
  CHECK (duties <@ ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks','own_followups']::text[]);
-- NULL on a person's row = the duties of their roles (own hours) or of the
-- named role (another role on these days); add / remove rows list them.
ALTER TABLE public.alk_member_schedules ADD COLUMN duties text[]
  CHECK (duties IS NULL OR duties <@ ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks','own_followups']::text[]);
ALTER TABLE public.alk_member_schedules DROP CONSTRAINT alk_member_schedules_mode_check;
ALTER TABLE public.alk_member_schedules ADD CONSTRAINT alk_member_schedules_mode_check CHECK (mode IN ('work','off','add','remove'));
ALTER TABLE public.alk_member_schedules ADD CONSTRAINT alk_member_schedules_duty_change_check
  CHECK (mode NOT IN ('add','remove') OR (duties IS NOT NULL AND cardinality(duties) > 0));

-- Existing role blocks get the duties their coverage meant: customer service
-- the four customer-facing duties, sales those plus its own follow-ups.
UPDATE public.alk_role_schedules s SET duties = CASE c.coverage
    WHEN 'customer_service' THEN ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks']
    WHEN 'sales' THEN ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks','own_followups']
    ELSE '{}'::text[] END, updated_at = now()
  FROM public.alk_role_coverage c WHERE c.role_id = s.role_id AND s.duties = '{}';

-- Obligations remember who held the duty when the deadline passed.
ALTER TABLE public.alk_response_obligations ADD COLUMN late_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;

-- ================================================================ A. the roster
-- Every duty a person holds in [p_from, p_to), per duty, merged, in the
-- workspace timezone:
--   role_default  a block of one of their roles (days without own hours)
--   personal      their own days and hours (replace the roles' week as in
--                 20261010200100), with the row's duties or their roles' duties
--   role_on_day   another role on these days, with that role's duties (or the row's)
--   added         duties added for these days and hours
-- minus time off, removed duties and closures (every coverage, or the coverage
-- of the block's role). Only explicit roles of active members of active
-- accounts count. Absences are applied by duty_holders (cover). p_user limits
-- it to one person.
CREATE FUNCTION alkhoyool_private.ws_roster(p_ws uuid, p_from timestamptz, p_to timestamptz, p_user uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, duty text, starts_at timestamptz, ends_at timestamptz, sources text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH tz AS (SELECT alkhoyool_private.ws_tz(p_ws) AS z),
  span AS (
    SELECT g::date AS day, extract(dow FROM g)::smallint AS dow FROM tz,
      generate_series(((p_from AT TIME ZONE tz.z)::date - 1)::timestamp, ((p_to AT TIME ZONE tz.z)::date + 1)::timestamp, interval '1 day') g),
  members AS (
    SELECT m.id AS member_id, m.user_id FROM public.alk_workspace_members m
      JOIN public.users u ON u.id = m.user_id AND u.is_active
     WHERE m.workspace_id = p_ws AND m.status = 'active' AND (p_user IS NULL OR m.user_id = p_user)),
  held AS (SELECT m.user_id, mr.role_id FROM members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.member_id),
  rcov AS (SELECT c.role_id, c.coverage FROM public.alk_role_coverage c WHERE c.workspace_id = p_ws),
  rduty AS (
    SELECT s.role_id, array_agg(DISTINCT d ORDER BY d) AS duties FROM public.alk_role_schedules s CROSS JOIN LATERAL unnest(s.duties) d
     WHERE s.workspace_id = p_ws GROUP BY s.role_id),
  pduty AS (
    SELECT h.user_id,
      coalesce((SELECT array_agg(DISTINCT d ORDER BY d) FROM held h2 JOIN rduty r ON r.role_id = h2.role_id CROSS JOIN LATERAL unnest(r.duties) d WHERE h2.user_id = h.user_id), '{}') AS duties,
      coalesce((SELECT array_agg(DISTINCT rc.coverage) FROM held h3 JOIN rcov rc ON rc.role_id = h3.role_id WHERE h3.user_id = h.user_id AND rc.coverage <> 'none'), '{}') AS covs
    FROM (SELECT DISTINCT held.user_id FROM held) h),
  ms AS (
    SELECT s.id, s.user_id, s.role_id, s.mode, s.duties, s.days, s.start_time, s.end_time,
      (s.valid_from IS NOT NULL OR s.valid_to IS NOT NULL) AS dated, d.day, d.dow
    FROM public.alk_member_schedules s CROSS JOIN span d
    WHERE s.workspace_id = p_ws AND (p_user IS NULL OR s.user_id = p_user)
      AND (s.valid_from IS NULL OR s.valid_from <= d.day) AND (s.valid_to IS NULL OR d.day <= s.valid_to)),
  -- Own hours that apply on a day: dated rows win over recurring ones (as ws_duty).
  own AS (
    SELECT x.* FROM ms x
     WHERE x.role_id IS NULL AND x.mode = 'work'
       AND (x.dated OR NOT EXISTS (SELECT 1 FROM ms y WHERE y.user_id = x.user_id AND y.day = x.day AND y.role_id IS NULL AND y.mode = 'work' AND y.dated))),
  own_days AS (SELECT DISTINCT o.user_id, o.day FROM own o),
  occ AS (
    SELECT h.user_id, rs.duties, ARRAY[coalesce(rc.coverage, 'none')] AS covs, 'role_default'::text AS source, d.day,
      tstzrange((d.day + rs.start_time) AT TIME ZONE tz.z, (d.day + rs.end_time) AT TIME ZONE tz.z, '[)') AS r
    FROM held h JOIN public.alk_role_schedules rs ON rs.role_id = h.role_id LEFT JOIN rcov rc ON rc.role_id = h.role_id CROSS JOIN span d CROSS JOIN tz
    WHERE d.dow = ANY (rs.days) AND NOT EXISTS (SELECT 1 FROM own_days o WHERE o.user_id = h.user_id AND o.day = d.day)
    UNION ALL
    SELECT o.user_id, coalesce(o.duties, p.duties, '{}'), coalesce(p.covs, '{}'), 'personal', o.day,
      tstzrange((o.day + o.start_time) AT TIME ZONE tz.z, (o.day + o.end_time) AT TIME ZONE tz.z, '[)')
    FROM own o JOIN members m ON m.user_id = o.user_id LEFT JOIN pduty p ON p.user_id = o.user_id CROSS JOIN tz
    WHERE o.dow = ANY (o.days)
    UNION ALL
    SELECT x.user_id, coalesce(x.duties, rd.duties, '{}'), ARRAY[coalesce(rc.coverage, 'none')], 'role_on_day', x.day,
      tstzrange((x.day + x.start_time) AT TIME ZONE tz.z, (x.day + x.end_time) AT TIME ZONE tz.z, '[)')
    FROM ms x JOIN members m ON m.user_id = x.user_id LEFT JOIN rduty rd ON rd.role_id = x.role_id LEFT JOIN rcov rc ON rc.role_id = x.role_id CROSS JOIN tz
    WHERE x.role_id IS NOT NULL AND x.mode = 'work' AND x.dow = ANY (x.days)
    UNION ALL
    SELECT x.user_id, x.duties, '{}'::text[], 'added', x.day,
      tstzrange((x.day + x.start_time) AT TIME ZONE tz.z, (x.day + x.end_time) AT TIME ZONE tz.z, '[)')
    FROM ms x JOIN members m ON m.user_id = x.user_id CROSS JOIN tz
    WHERE x.mode = 'add' AND x.dow = ANY (x.days)),
  occ1 AS (SELECT o.user_id, dd AS duty, o.covs, o.source, o.day, o.r FROM occ o CROSS JOIN LATERAL unnest(o.duties) dd),
  cut AS (
    SELECT o.user_id, o.duty, o.source, x AS r
    FROM occ1 o CROSS JOIN tz
    CROSS JOIN LATERAL unnest(
      tstzmultirange(o.r)
      - coalesce((
        SELECT range_agg(CASE WHEN c.from_time IS NULL
          THEN tstzrange(o.day::timestamp AT TIME ZONE tz.z, (o.day + 1)::timestamp AT TIME ZONE tz.z, '[)')
          ELSE tstzrange((o.day + c.from_time) AT TIME ZONE tz.z, (o.day + c.to_time) AT TIME ZONE tz.z, '[)') END)
        FROM public.alk_workspace_closures c
        WHERE c.workspace_id = p_ws AND o.day BETWEEN c.starts_on AND c.ends_on AND (c.coverage IS NULL OR c.coverage = ANY (o.covs))), '{}'::tstzmultirange)
      - coalesce((
        SELECT range_agg(tstzrange((f.day + f.start_time) AT TIME ZONE tz.z, (f.day + f.end_time) AT TIME ZONE tz.z, '[)'))
        FROM ms f WHERE f.user_id = o.user_id AND f.day = o.day AND f.dow = ANY (f.days)
          AND (f.mode = 'off' OR (f.mode = 'remove' AND o.duty = ANY (f.duties)))), '{}'::tstzmultirange)
    ) x),
  merged AS (SELECT c.user_id, c.duty, range_agg(c.r) AS mr FROM cut c WHERE NOT isempty(c.r) GROUP BY c.user_id, c.duty)
  SELECT m.user_id, m.duty, lower(x), upper(x),
    (SELECT array_agg(DISTINCT c.source ORDER BY c.source) FROM cut c WHERE c.user_id = m.user_id AND c.duty = m.duty AND c.r && x)
  FROM merged m CROSS JOIN LATERAL unnest(m.mr) x
  WHERE upper(x) > p_from AND lower(x) < p_to
$$;

-- Who holds a duty at p_at: the roster, an absent person replaced by their
-- cover (covering_for names the absent person; absent without cover = left
-- out), active accounts only; ordered by membership age, then id.
CREATE FUNCTION alkhoyool_private.duty_holders(p_ws uuid, p_duty text, p_at timestamptz)
RETURNS TABLE (user_id uuid, covering_for uuid, joined timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH holding AS (
    SELECT DISTINCT r.user_id FROM alkhoyool_private.ws_roster(p_ws, p_at, p_at + interval '1 second') r
     WHERE r.duty = p_duty AND r.starts_at <= p_at AND p_at < r.ends_at),
  absent AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, a.cover_user_id FROM public.alk_member_absences a
     WHERE a.workspace_id = p_ws AND a.starts_at <= p_at AND p_at < a.ends_at ORDER BY a.user_id, a.starts_at DESC),
  people AS (
    SELECT h.user_id, NULL::uuid AS covering_for FROM holding h WHERE NOT EXISTS (SELECT 1 FROM absent a WHERE a.user_id = h.user_id)
    UNION ALL
    SELECT a.cover_user_id, h.user_id FROM holding h JOIN absent a ON a.user_id = h.user_id
     WHERE a.cover_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM absent a2 WHERE a2.user_id = a.cover_user_id)),
  one AS (
    SELECT DISTINCT ON (p.user_id) p.user_id, p.covering_for FROM people p JOIN public.users u ON u.id = p.user_id AND u.is_active
     ORDER BY p.user_id, p.covering_for NULLS FIRST)
  SELECT one.user_id, one.covering_for,
    coalesce((SELECT min(m.created_at) FROM public.alk_workspace_members m WHERE m.workspace_id = p_ws AND m.user_id = one.user_id), 'infinity'::timestamptz) AS joined
  FROM one ORDER BY 3, 1
$$;

-- Open work of a holder for routing: open WhatsApp obligations, plus open
-- tasks of the duty's own kind (new-lead first calls, missed-call callbacks).
CREATE FUNCTION alkhoyool_private.duty_load(p_ws uuid, p_user uuid, p_duty text, p_except uuid DEFAULT NULL) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT (SELECT count(*) FROM public.alk_response_obligations o
           WHERE o.workspace_id = p_ws AND o.assigned_user_id = p_user AND o.status IN ('open','late_open') AND o.id IS DISTINCT FROM p_except)::int
    + CASE WHEN p_duty IN ('new_lead_calls','missed_call_callbacks') THEN (
        SELECT count(*) FROM public.records t
         WHERE t.model_id = (SELECT id FROM public.models WHERE name = 'followups') AND coalesce(t.data->>'followup_status','open') IN ('open','in_progress')
           AND t.data->>'service_what' = CASE p_duty WHEN 'new_lead_calls' THEN 'new_lead_first_call' ELSE 'missed_call_callback' END
           AND alkhoyool_private.sales_id(t.data->'sales_rep') = p_user::text AND t.id IS DISTINCT FROM p_except)::int
      ELSE 0 END
$$;

-- Routing within a duty at p_at: the client's owner when they hold it, else
-- the holder with the least open work (then membership age, then id).
CREATE FUNCTION alkhoyool_private.duty_route(p_ws uuid, p_duty text, p_client uuid, p_at timestamptz, p_except uuid DEFAULT NULL,
  OUT user_id uuid, OUT covering_for uuid, OUT rule text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE owner uuid := alkhoyool_private.lz_client_owner(p_client);
BEGIN
  IF owner IS NOT NULL THEN
    SELECT h.user_id, h.covering_for INTO user_id, covering_for FROM alkhoyool_private.duty_holders(p_ws, p_duty, p_at) h WHERE h.user_id = owner;
    IF user_id IS NOT NULL THEN rule := 'duty_owner:' || p_duty; RETURN; END IF;
  END IF;
  SELECT h.user_id, h.covering_for INTO user_id, covering_for FROM alkhoyool_private.duty_holders(p_ws, p_duty, p_at) h
   ORDER BY alkhoyool_private.duty_load(p_ws, h.user_id, p_duty, p_except), h.joined, h.user_id LIMIT 1;
  IF user_id IS NOT NULL THEN rule := 'duty_least_busy:' || p_duty; END IF;
END $$;

-- The next time (from p_at, within seven days) someone holds the duty.
CREATE FUNCTION alkhoyool_private.duty_next_start(p_ws uuid, p_duty text, p_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT min(greatest(r.starts_at, p_at)) FROM alkhoyool_private.ws_roster(p_ws, p_at, p_at + interval '7 days') r
       WHERE r.duty = p_duty AND r.ends_at > p_at AND greatest(r.starts_at, p_at) > p_at $$;

-- Route at p_at; nobody on the duty then → at the next time someone holds it.
CREATE FUNCTION alkhoyool_private.duty_route_at(p_ws uuid, p_duty text, p_client uuid, p_at timestamptz, p_except uuid DEFAULT NULL,
  OUT user_id uuid, OUT covering_for uuid, OUT rule text, OUT routed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE d record; nxt timestamptz;
BEGIN
  routed_at := p_at;
  SELECT * INTO d FROM alkhoyool_private.duty_route(p_ws, p_duty, p_client, p_at, p_except);
  IF d.user_id IS NULL THEN
    nxt := alkhoyool_private.duty_next_start(p_ws, p_duty, p_at);
    IF nxt IS NULL THEN RETURN; END IF;
    routed_at := nxt;
    SELECT * INTO d FROM alkhoyool_private.duty_route(p_ws, p_duty, p_client, nxt, p_except);
  END IF;
  user_id := d.user_id; covering_for := d.covering_for; rule := d.rule;
END $$;

-- ================================================================ A. coverage windows read the duties
-- As 20261010200100, but a block only counts as coverage while it carries a
-- customer-facing duty (a block of own follow-ups only is not coverage).
-- Add / remove rows are duty changes and are left to the roster.
CREATE OR REPLACE FUNCTION alkhoyool_private.ws_duty(p_ws uuid, p_from timestamptz, p_to timestamptz)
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
    SELECT s.id, s.user_id, s.role_id, s.mode, s.level, s.duties, s.days, s.start_time, s.end_time,
      (s.valid_from IS NOT NULL OR s.valid_to IS NOT NULL) AS dated, d.day, d.dow
    FROM public.alk_member_schedules s CROSS JOIN span d
    WHERE s.workspace_id = p_ws AND (s.valid_from IS NULL OR s.valid_from <= d.day) AND (s.valid_to IS NULL OR d.day <= s.valid_to)),
  own AS (
    SELECT x.* FROM ms x
     WHERE x.role_id IS NULL AND x.mode = 'work'
       AND (x.dated OR NOT EXISTS (SELECT 1 FROM ms y WHERE y.user_id = x.user_id AND y.day = x.day AND y.role_id IS NULL AND y.mode = 'work' AND y.dated))),
  own_days AS (SELECT DISTINCT o.user_id, o.day FROM own o),
  occ AS (
    SELECT rs.id AS source_id, NULL::uuid AS user_id, rs.role_id, rc.coverage, rc.level, 'role'::text AS source, NULL::timestamptz AS joined, d.day,
      tstzrange((d.day + rs.start_time) AT TIME ZONE tz.z, (d.day + rs.end_time) AT TIME ZONE tz.z, '[)') AS r
    FROM public.alk_role_schedules rs JOIN rc ON rc.role_id = rs.role_id CROSS JOIN span d CROSS JOIN tz
    WHERE rs.workspace_id = p_ws AND d.dow = ANY (rs.days) AND rs.duties && alkhoyool_private.inbound_duties()
    UNION ALL
    SELECT rs.id, h.user_id, rs.role_id, rc.coverage, rc.level, 'role_default', h.joined, d.day,
      tstzrange((d.day + rs.start_time) AT TIME ZONE tz.z, (d.day + rs.end_time) AT TIME ZONE tz.z, '[)')
    FROM held h JOIN rc ON rc.role_id = h.role_id JOIN public.alk_role_schedules rs ON rs.role_id = h.role_id CROSS JOIN span d CROSS JOIN tz
    WHERE d.dow = ANY (rs.days) AND rs.duties && alkhoyool_private.inbound_duties()
      AND NOT EXISTS (SELECT 1 FROM own_days o WHERE o.user_id = h.user_id AND o.day = d.day)
    UNION ALL
    SELECT o.id, o.user_id, h.role_id, rc.coverage, coalesce(o.level, rc.level), 'personal', h.joined, o.day,
      tstzrange((o.day + o.start_time) AT TIME ZONE tz.z, (o.day + o.end_time) AT TIME ZONE tz.z, '[)')
    FROM own o JOIN held h ON h.user_id = o.user_id JOIN rc ON rc.role_id = h.role_id CROSS JOIN tz
    WHERE o.dow = ANY (o.days) AND (o.duties IS NULL OR o.duties && alkhoyool_private.inbound_duties())
    UNION ALL
    SELECT x.id, x.user_id, x.role_id, rc.coverage, coalesce(x.level, rc.level), 'role_on_day', m.joined, x.day,
      tstzrange((x.day + x.start_time) AT TIME ZONE tz.z, (x.day + x.end_time) AT TIME ZONE tz.z, '[)')
    FROM ms x JOIN members m ON m.user_id = x.user_id JOIN rc ON rc.role_id = x.role_id CROSS JOIN tz
    WHERE x.role_id IS NOT NULL AND x.mode = 'work' AND x.dow = ANY (x.days) AND (x.duties IS NULL OR x.duties && alkhoyool_private.inbound_duties())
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

-- A person's planned work (own follow-ups) is moved into the hours they hold
-- own_followups. A person without own-follow-up hours in the next two weeks
-- (Customer service, someone off for a long time) keeps the 20261010200100
-- behaviour (their duty windows, else their roles' coverage, else the default).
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
  IF EXISTS (SELECT 1 FROM public.alk_role_schedules s WHERE s.workspace_id = p_ws AND 'own_followups' = ANY (s.duties)
               AND s.role_id IN (SELECT alkhoyool_private.user_role_ids(p_ws, p_user)))
     OR EXISTS (SELECT 1 FROM public.alk_member_schedules s WHERE s.workspace_id = p_ws AND s.user_id = p_user AND s.mode IN ('work','add')
               AND 'own_followups' = ANY (coalesce(s.duties, '{}'))) THEN
    RETURN QUERY SELECT r.starts_at, r.ends_at FROM alkhoyool_private.ws_roster(p_ws, p_from, p_to, p_user) r WHERE r.duty = 'own_followups';
    IF FOUND OR EXISTS (SELECT 1 FROM alkhoyool_private.ws_roster(p_ws, p_from, p_from + interval '14 days', p_user) r WHERE r.duty = 'own_followups') THEN RETURN; END IF;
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

-- ================================================================ B/C. service rules: duty and lead markers
-- Rule 4's markers: which new leads are ad leads or broadcast replies.
--   ad_sources  intake sources that are ads (default whatsapp_ad, lead_form, campaign)
--   ad_fields   the client carries ad data (ad_id, form_id or campaign_id)
--   ad / broadcast  ManyChat markers: {kind tag, value} (a tag added: name or
--               ID), {kind event, event_type, field?, value?} (a ManyChat
--               system event), {kind field, field, value?} (a custom field on
--               the contact's profile, value empty = any value)
--   window_hours  how close a marker must be to the message (default 24)
ALTER TABLE public.alk_service_rules ADD COLUMN lead_markers jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE FUNCTION alkhoyool_private.sr_markers_normalize(p_label text, p jsonb, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE x jsonb; out jsonb := '[]'::jsonb; k text;
BEGIN
  IF p IS NULL OR p = 'null'::jsonb THEN RETURN out; END IF;
  IF jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) > 10 THEN RAISE EXCEPTION 'Service rule %: % markers are a list (up to 10)', p_label, p_kind; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p) LOOP
    IF jsonb_typeof(x) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(x) y WHERE y NOT IN ('kind','value','event_type','field')) THEN
      RAISE EXCEPTION 'Service rule %: a marker has kind, value, event_type and field', p_label; END IF;
    k := coalesce(x->>'kind', '');
    IF k NOT IN ('tag','event','field') THEN RAISE EXCEPTION 'Service rule %: a marker is a tag, an event or a field', p_label; END IF;
    IF char_length(coalesce(x->>'value','')) > 120 OR char_length(coalesce(x->>'field','')) > 120 THEN RAISE EXCEPTION 'Service rule %: a marker value is too long', p_label; END IF;
    IF k = 'tag' AND btrim(coalesce(x->>'value','')) = '' THEN RAISE EXCEPTION 'Service rule %: name the ManyChat tag (name or ID)', p_label; END IF;
    IF k = 'event' AND coalesce(x->>'event_type','') !~ '^[a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'Service rule %: the event type is a ManyChat event name (a-z, 0-9, _)', p_label; END IF;
    IF k = 'event' AND coalesce(x->>'field','') !~ '^([A-Za-z0-9_.]{1,60})?$' THEN RAISE EXCEPTION 'Service rule %: the event field is a key of the event (letters, digits, _ and .)', p_label; END IF;
    IF k = 'field' AND btrim(coalesce(x->>'field','')) = '' THEN RAISE EXCEPTION 'Service rule %: name the ManyChat custom field', p_label; END IF;
    out := out || jsonb_build_array(jsonb_build_object('kind', k, 'value', btrim(coalesce(x->>'value','')),
      'event_type', CASE k WHEN 'tag' THEN 'tag_added' WHEN 'event' THEN x->>'event_type' ELSE '' END,
      'field', CASE WHEN k = 'tag' THEN '' ELSE btrim(coalesce(x->>'field','')) END));
  END LOOP;
  RETURN out;
END $$;

-- As 20261010200100, plus: responsible may be 'duty:<a customer-facing duty>'
-- (the screens only offer duties; the legacy 'on_duty' and 'role:<key>' keep
-- validating), and rule 4 carries its lead markers.
CREATE OR REPLACE FUNCTION alkhoyool_private.sr_normalize(p_ws uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE k text; what text; hours jsonb := '[]'::jsonb; x jsonb; days jsonb; o jsonb; out_o jsonb; sig jsonb; out_sig jsonb := '{}'::jsonb; ap jsonb; out_ap jsonb := '{}'::jsonb;
  v numeric; resp text; nums text[] := '{}'; n text; mode text; tmin int; pct int; label text; allowed_clock text[]; allowed_modes text[];
  lm jsonb; out_lm jsonb := '{}'::jsonb; srcs text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'A service rule must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('id','key','label_en','label_ar','what','channel','lines','official_numbers','hours','target_minutes','target_pct','responsible','clock_start',
                 'clock_signal','done_by','outside','apology','enabled','sort','workspace_id','signal_seen_at','updated_at','updated_by','lead_markers') THEN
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

  resp := coalesce(nullif(p->>'responsible',''), 'duty:' || alkhoyool_private.duty_for_what(what));
  IF resp LIKE 'duty:%' THEN
    IF NOT substr(resp, 6) = ANY (alkhoyool_private.inbound_duties()) THEN
      RAISE EXCEPTION 'Service rule %: the responsible duty is whatsapp_replies, inbound_calls, new_lead_calls or missed_call_callbacks', label; END IF;
  ELSIF resp <> 'on_duty' AND NOT (resp ~ '^role:[a-z0-9_]{1,60}$' AND EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.workspace_id = p_ws AND r.key = substr(resp, 6))) THEN
    RAISE EXCEPTION 'Service rule %: responsible must be a duty (duty:<key>)', label; END IF;

  allowed_clock := CASE what WHEN 'message_reply' THEN ARRAY['first_message','salesperson_requested'] WHEN 'new_lead_first_call' THEN ARRAY['lead_arrival']
    WHEN 'missed_call_callback' THEN ARRAY['missed_call'] ELSE ARRAY['call_arrival'] END;
  IF NOT coalesce(p->>'clock_start', allowed_clock[1]) = ANY (allowed_clock) THEN
    RAISE EXCEPTION 'Service rule %: the clock can start at %', label, array_to_string(allowed_clock, ' or '); END IF;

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

  -- Rule 4: which new leads count (ads and broadcast replies).
  lm := coalesce(p->'lead_markers', '{}'::jsonb);
  IF what = 'new_lead_first_call' THEN
    IF jsonb_typeof(lm) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(lm) y WHERE y NOT IN ('ad_sources','ad_fields','ad','broadcast','window_hours')) THEN
      RAISE EXCEPTION 'Service rule %: the lead markers have ad_sources, ad_fields, ad, broadcast and window_hours', label; END IF;
    IF lm ? 'ad_sources' AND (jsonb_typeof(lm->'ad_sources') <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(lm->'ad_sources') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') NOT IN ('whatsapp_ad','lead_form','campaign','whatsapp','inbound_call','missed_call'))) THEN
      RAISE EXCEPTION 'Service rule %: ad sources are intake sources (whatsapp_ad, lead_form, campaign, whatsapp, inbound_call, missed_call)', label; END IF;
    srcs := CASE WHEN lm ? 'ad_sources' THEN ARRAY(SELECT DISTINCT e FROM jsonb_array_elements_text(lm->'ad_sources') e ORDER BY e) ELSE ARRAY['campaign','lead_form','whatsapp_ad'] END;
    IF lm ? 'ad_fields' AND jsonb_typeof(lm->'ad_fields') <> 'boolean' THEN RAISE EXCEPTION 'Service rule %: ad_fields must be true or false', label; END IF;
    BEGIN v := coalesce((lm->>'window_hours')::numeric, 24); EXCEPTION WHEN OTHERS THEN v := NULL; END;
    IF v IS NULL OR v <> round(v) OR v < 1 OR v > 168 THEN RAISE EXCEPTION 'Service rule %: a marker counts within 1–168 hours of the message', label; END IF;
    out_lm := jsonb_build_object('ad_sources', to_jsonb(srcs), 'ad_fields', coalesce((lm->>'ad_fields')::boolean, true),
      'ad', alkhoyool_private.sr_markers_normalize(label, lm->'ad', 'ad'), 'broadcast', alkhoyool_private.sr_markers_normalize(label, lm->'broadcast', 'broadcast'),
      'window_hours', v::int);
  ELSIF lm <> '{}'::jsonb AND lm <> 'null'::jsonb THEN
    RAISE EXCEPTION 'Service rule %: only the new-lead rule has lead markers', label;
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
    'outside', out_o, 'apology', out_ap, 'lead_markers', out_lm, 'enabled', coalesce((p->>'enabled')::boolean, true), 'sort', coalesce((p->>'sort')::int, 0));
END $$;

-- ================================================================ B. the response engine routes by duty
-- Who answers a message: with a duty rule, the holder of the duty — the
-- client's owner when they hold it now, else the least busy holder; nobody on
-- the duty now (outside its hours) → the holder at the next opening. No
-- backup any more. Legacy 'role:' / 'on_duty' rules route as in 20261010200100.
CREATE OR REPLACE FUNCTION alkhoyool_private.response_route(p_ws uuid, p_client uuid, p_at timestamptz,
  OUT coverage text, OUT assigned_user_id uuid, OUT backup_user_id uuid, OUT rule text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE owner uuid := alkhoyool_private.lz_client_owner(p_client); sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); rk text; d record;
BEGIN
  IF sr IS NOT NULL AND sr->>'responsible' LIKE 'duty:%' THEN
    SELECT * INTO d FROM alkhoyool_private.duty_route_at(p_ws, substr(sr->>'responsible', 6), p_client, p_at, NULL);
    IF d.user_id IS NOT NULL THEN
      assigned_user_id := d.user_id; backup_user_id := NULL;
      rule := d.rule || CASE WHEN d.routed_at > p_at THEN ':next_opening' ELSE '' END;
      coverage := coalesce(alkhoyool_private.sr_coverage(p_ws, sr),
        CASE WHEN alkhoyool_private.ws_covered(p_ws, 'customer_service', p_at) THEN 'customer_service' WHEN alkhoyool_private.ws_covered(p_ws, 'sales', p_at) THEN 'sales' END);
      RETURN;
    END IF;
  END IF;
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

-- May this person keep an open obligation at p_at? Duty rules: a holder of
-- the duty now; while nobody holds it (outside its hours) the assignee keeps it.
CREATE OR REPLACE FUNCTION alkhoyool_private.response_eligible(p_ws uuid, p_user uuid, p_coverage text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE sr jsonb := alkhoyool_private.sr_rule(p_ws, 'message_reply'); rk text;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  IF sr IS NOT NULL AND sr->>'responsible' LIKE 'duty:%' THEN
    rk := substr(sr->>'responsible', 6);
    IF EXISTS (SELECT 1 FROM alkhoyool_private.duty_holders(p_ws, rk, p_at)) THEN
      RETURN EXISTS (SELECT 1 FROM alkhoyool_private.duty_holders(p_ws, rk, p_at) h WHERE h.user_id = p_user);
    END IF;
    RETURN true;
  END IF;
  IF sr IS NOT NULL AND sr->>'responsible' LIKE 'role:%' THEN
    rk := substr(sr->>'responsible', 6);
    IF EXISTS (SELECT 1 FROM alkhoyool_private.sr_people(p_ws, rk, p_at)) THEN
      RETURN EXISTS (SELECT 1 FROM alkhoyool_private.sr_people(p_ws, rk, p_at) p WHERE p.user_id = p_user);
    END IF;
  END IF;
  RETURN EXISTS (SELECT 1 FROM alkhoyool_private.ws_on_shift(p_ws, p_coverage, p_at) s WHERE s.user_id = p_user);
END $$;

-- The in-app notification for new duty work (an assignment, not an
-- escalation: written in both escalation modes; never a push or a message).
CREATE FUNCTION alkhoyool_private.duty_notify_obligation(p_ws uuid, p_obligation uuid, p_user uuid, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE o public.alk_response_obligations; name text; tz text := alkhoyool_private.ws_tz(p_ws);
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  SELECT * INTO o FROM public.alk_response_obligations WHERE id = p_obligation;
  IF o.id IS NULL OR o.status NOT IN ('open','late_open') THEN RETURN false; END IF;
  name := coalesce((SELECT nullif(data->>'client_name','') FROM public.records WHERE id = o.client_id), o.customer_phone);
  RETURN alkhoyool_private.lz_notify(p_user, 'level_zero_duty_whatsapp', 'WhatsApp reply needed: ' || name, 'مطلوب رد واتساب: ' || name,
    CASE WHEN o.due_at IS NULL THEN 'A customer is waiting on the official WhatsApp.' ELSE 'Reply on the official WhatsApp by ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || '.' END,
    CASE WHEN o.due_at IS NULL THEN 'عميل ينتظر الرد على واتساب الرسمي.' ELSE 'الرد على واتساب الرسمي قبل ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || '.' END,
    '/sales-workspace/work-queue', 'duty_obligation:' || o.id || ':' || p_user, p_at);
END $$;

-- As 20261010200100, plus: the assignee (the routed duty holder) gets an
-- in-app notification; there is no backup any more for duty rules.
CREATE OR REPLACE FUNCTION alkhoyool_private.response_open(p_ws uuid, p_channel text, p_company text, p_phone text, p_client uuid,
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
  PERFORM alkhoyool_private.duty_notify_obligation(p_ws, new_id, r.assigned_user_id, p_clock);
  RETURN new_id;
END $$;

-- The escalation tick (latest body 20261010011140 with the 20261010200100
-- eligibility condition), with duties: reassignment at a duty change notifies
-- the new holder; the pre-deadline warning goes to the duty holder (the
-- assignee; unassigned → everyone holding the duty now) instead of a backup;
-- the miss is attributed to the assignee who held it when the deadline passed
-- (late_user_id); late → supervisor as before (log-only by default).
CREATE OR REPLACE FUNCTION alkhoyool_private.response_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); ops jsonb; o record; r record; warn interval; realtime jsonb; cat text; sup uuid;
  name text; reassigned int := 0; warned int := 0; late int := 0; digests int := 0; bucket bigint; d record; url text := '/sales-workspace/work-queue';
  sr jsonb; v_duty text; holder_ids uuid[]; u uuid; prev uuid; tz text;
BEGIN
  IF ws IS NULL THEN RETURN '{}'::jsonb; END IF;
  ops := alkhoyool_private.ws_ops(ws); tz := alkhoyool_private.ws_tz(ws);
  warn := make_interval(mins => (ops->'escalation'->>'warn_backup_before_minutes')::int);
  realtime := ops->'escalation'->'realtime_for';
  sr := alkhoyool_private.sr_rule(ws, 'message_reply');
  v_duty := CASE WHEN sr->>'responsible' LIKE 'duty:%' THEN substr(sr->>'responsible', 6) END;
  FOR o IN SELECT * FROM public.alk_response_obligations WHERE workspace_id = ws AND status IN ('open','late_open') ORDER BY first_arrival_at FOR UPDATE LOOP
    name := coalesce((SELECT nullif(data->>'client_name','') FROM public.records WHERE id = o.client_id), o.customer_phone);
    prev := o.assigned_user_id;
    SELECT * INTO r FROM alkhoyool_private.response_route(ws, o.client_id, p_now);
    IF r.assigned_user_id IS NOT NULL AND r.assigned_user_id IS DISTINCT FROM o.assigned_user_id
       AND (o.assigned_user_id IS NULL OR NOT alkhoyool_private.response_eligible(ws, o.assigned_user_id, r.coverage, p_now)) THEN
      UPDATE public.alk_response_obligations SET assigned_user_id = r.assigned_user_id, backup_user_id = r.backup_user_id, coverage = r.coverage, updated_at = now(),
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', CASE WHEN o.assigned_user_id IS NULL THEN 'assigned' ELSE 'reassigned' END,
          'rule', CASE WHEN o.assigned_user_id IS NULL THEN r.rule ELSE 'shift_change_' || r.rule END, 'user', r.assigned_user_id, 'previous', o.assigned_user_id, 'backup', r.backup_user_id))
      WHERE id = o.id;
      o.assigned_user_id := r.assigned_user_id; o.backup_user_id := r.backup_user_id;
      reassigned := reassigned + 1;
      IF o.status = 'open' THEN PERFORM alkhoyool_private.duty_notify_obligation(ws, o.id, r.assigned_user_id, p_now); END IF;
    ELSIF v_duty IS NULL AND r.backup_user_id IS NOT NULL AND o.backup_user_id IS NULL AND r.assigned_user_id IS NOT DISTINCT FROM o.assigned_user_id THEN
      UPDATE public.alk_response_obligations SET backup_user_id = r.backup_user_id, updated_at = now() WHERE id = o.id;
      o.backup_user_id := r.backup_user_id;
    END IF;
    CONTINUE WHEN o.due_at IS NULL;

    -- Shortly before the deadline: the person on duty (no backups).
    IF o.status = 'open' AND o.backup_warned_at IS NULL AND p_now >= o.due_at - warn AND p_now < o.due_at THEN
      holder_ids := CASE WHEN o.assigned_user_id IS NOT NULL THEN ARRAY[o.assigned_user_id]
        WHEN v_duty IS NOT NULL THEN ARRAY(SELECT h.user_id FROM alkhoyool_private.duty_holders(ws, v_duty, p_now) h) ELSE '{}'::uuid[] END;
      FOREACH u IN ARRAY holder_ids LOOP
        PERFORM alkhoyool_private.lz_notify(u, 'level_zero_due_soon', 'Reply needed soon: ' || name, 'رد مطلوب قريباً: ' || name,
          'A customer message is still unanswered. Deadline ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || '.',
          'رسالة عميل لم يُرد عليها بعد. المهلة ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || '.',
          url, 'level_zero_warn:' || o.id || ':' || u, p_now);
      END LOOP;
      IF cardinality(holder_ids) > 0 THEN
        UPDATE public.alk_response_obligations SET backup_warned_at = p_now,
          events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'due_soon_warned', 'rule', 'escalation.warn_backup_before_minutes', 'users', to_jsonb(holder_ids)))
        WHERE id = o.id;
        warned := warned + 1;
      END IF;
    END IF;

    IF o.status = 'open' AND p_now >= o.due_at THEN
      cat := alkhoyool_private.response_category(o.client_id);
      UPDATE public.alk_response_obligations SET status = 'late_open', late_at = o.due_at, late_user_id = coalesce(prev, o.assigned_user_id), updated_at = now(),
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'late', 'rule', 'due_at_passed', 'category', cat, 'missed_by', coalesce(prev, o.assigned_user_id)))
      WHERE id = o.id;
      IF realtime ? 'all' OR realtime ? cat THEN
        sup := alkhoyool_private.ws_supervisor(ws, o.assigned_user_id);
        PERFORM alkhoyool_private.lz_notify(sup, 'level_zero_late', 'Late reply: ' || name, 'رد متأخر: ' || name,
          'The reply deadline ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || ' has passed.',
          'انقضت مهلة الرد ' || to_char(o.due_at AT TIME ZONE tz, 'HH24:MI') || '.',
          url, 'level_zero_late:' || o.id, p_now);
        UPDATE public.alk_response_obligations SET supervisor_notified_at = p_now,
          events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'supervisor_alerted', 'rule', 'escalation.realtime_for', 'user', sup))
        WHERE id = o.id;
      END IF;
      late := late + 1;
    END IF;
  END LOOP;

  bucket := floor(extract(epoch FROM p_now) / (60 * (ops->'escalation'->>'digest_every_minutes')::int));
  FOR d IN SELECT alkhoyool_private.ws_supervisor(ws, o2.assigned_user_id) AS sup, array_agg(o2.id) AS ids, count(*) AS n
    FROM public.alk_response_obligations o2
    WHERE o2.workspace_id = ws AND o2.status = 'late_open' AND o2.supervisor_notified_at IS NULL AND o2.digested_at IS NULL
    GROUP BY 1 LOOP
    CONTINUE WHEN d.sup IS NULL;
    IF alkhoyool_private.lz_notify(d.sup, 'level_zero_digest', d.n || ' late replies', d.n || ' ردود متأخرة',
         'Customer messages past their reply deadline (lost, closed or retired clients).', 'رسائل عملاء تجاوزت مهلة الرد (عملاء خاسرون أو مغلقون أو مؤرشفون).',
         url, 'level_zero_digest:' || ws || ':' || d.sup || ':' || bucket, p_now) THEN
      UPDATE public.alk_response_obligations SET digested_at = p_now,
        events = events || jsonb_build_array(jsonb_build_object('at', p_now, 'event', 'digested', 'rule', 'escalation.digest_every_minutes', 'user', d.sup))
      WHERE id = ANY (d.ids);
      digests := digests + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('reassigned', reassigned, 'warned', warned, 'late', late, 'digests', digests);
END $$;

-- The pre-deadline warning is an escalation kind (logged; notified only in live mode).
CREATE OR REPLACE FUNCTION alkhoyool_private.lz_escalation_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT ARRAY['level_zero_backup_warning','level_zero_due_soon','level_zero_late','level_zero_digest','level_zero_overdue','level_zero_overdue_escalation'] $$;

-- ================================================================ C. rule 4: ad leads and broadcast replies
-- A ManyChat marker matched by a system event (tag added, other event).
CREATE FUNCTION alkhoyool_private.lead_event_hit(p_markers jsonb, p public.alkhoyool_manychat_items) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE x jsonb; m jsonb := coalesce(p.payload->'model', '{}'::jsonb); val text; v text;
BEGIN
  IF jsonb_typeof(p_markers) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p_markers) LOOP
    CONTINUE WHEN x->>'kind' NOT IN ('tag','event');
    CONTINUE WHEN coalesce(p.payload->>'sourceEventType','') <> coalesce(nullif(x->>'event_type',''), 'tag_added');
    IF x->>'kind' = 'tag' THEN
      val := lower(btrim(x->>'value'));
      IF coalesce(val = ANY (ARRAY[lower(m->>'tag_id'), lower(m->>'id'), lower(m->>'tag_name'), lower(m->>'name'), lower(m->>'title'),
          lower(m->'tag'->>'id'), lower(m->'tag'->>'name')]), false) THEN RETURN 'tag:' || (x->>'value'); END IF;
    ELSE
      IF coalesce(x->>'field','') = '' THEN RETURN 'event:' || (x->>'event_type'); END IF;
      v := m #>> string_to_array(x->>'field', '.');
      IF v IS NOT NULL AND (coalesce(x->>'value','') = '' OR lower(v) = lower(x->>'value')) THEN RETURN 'event:' || (x->>'event_type') || ':' || (x->>'field'); END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- A ManyChat marker matched by a contact's profile snapshot (tags, custom fields).
CREATE FUNCTION alkhoyool_private.lead_profile_hit(p_markers jsonb, p_profile jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE x jsonb;
BEGIN
  IF jsonb_typeof(p_markers) IS DISTINCT FROM 'array' OR p_profile IS NULL THEN RETURN NULL; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p_markers) LOOP
    IF x->>'kind' = 'tag' AND jsonb_typeof(p_profile->'tags') = 'array' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_profile->'tags') t
         WHERE lower(btrim(x->>'value')) = ANY (ARRAY[lower(t->>'name'), lower(t->>'title'), lower(t->>'tag_name'), lower(t->>'id'), lower(t #>> '{}')])) THEN
      RETURN 'tag:' || (x->>'value');
    END IF;
    IF x->>'kind' = 'field' AND jsonb_typeof(p_profile->'fields') = 'array' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_profile->'fields') f
         WHERE lower(btrim(x->>'field')) = ANY (ARRAY[lower(f->>'caption'), lower(f->>'title'), lower(f->>'name'), lower(f->'field'->>'caption'), lower(f->'field'->>'name')])
           AND nullif(coalesce(f->>'value', f->>'field_value'), '') IS NOT NULL
           AND (coalesce(x->>'value','') = '' OR lower(coalesce(f->>'value', f->>'field_value')) = lower(x->>'value'))) THEN
      RETURN 'field:' || (x->>'field');
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- A captured marker: a time-stamped ManyChat event that says the customer
-- came from an ad or replied to a broadcast, kept until the new lead's first
-- call (or a broadcast reply's call) uses it.
CREATE TABLE public.alk_lead_marks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  customer_phone text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ad','broadcast')),
  at timestamptz NOT NULL,
  marker text,
  source_id text NOT NULL UNIQUE,
  consumed_at timestamptz,
  task_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alk_lead_marks_phone ON public.alk_lead_marks(workspace_id, customer_phone, at DESC) WHERE consumed_at IS NULL;
ALTER TABLE public.alk_lead_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_lead_marks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_lead_marks TO service_role;
CREATE POLICY alkhoyool_account_boundary ON public.alk_lead_marks AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));

-- What kind of new lead a client is at p_at under rule 4: 'ad' (an ad intake
-- source, ad data on the client, an ad marker), 'broadcast' (a broadcast
-- marker) or 'other' (not measured). Markers: the contact's profile snapshot
-- and the events already captured around the arrival.
CREATE FUNCTION alkhoyool_private.lead_kind(p_ws uuid, p_rule jsonb, p_client uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m jsonb := coalesce(p_rule->'lead_markers', '{}'::jsonb); c jsonb; v_phone text; hrs interval; ct record; hit text; mk record;
BEGIN
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_client;
  IF c IS NULL THEN RETURN jsonb_build_object('kind', 'other'); END IF;
  IF c->>'creation_source' = ANY (ARRAY(SELECT jsonb_array_elements_text(coalesce(m->'ad_sources', '["whatsapp_ad","lead_form","campaign"]'::jsonb)))) THEN
    RETURN jsonb_build_object('kind', 'ad', 'why', 'source:' || (c->>'creation_source'));
  END IF;
  IF coalesce((m->>'ad_fields')::boolean, true) AND coalesce(nullif(c->>'ad_id',''), nullif(c->>'form_id',''), nullif(c->>'campaign_id','')) IS NOT NULL THEN
    RETURN jsonb_build_object('kind', 'ad', 'why', 'ad_data');
  END IF;
  v_phone := public.ksa_phone_canon(c->>'phone_number');
  IF v_phone IS NULL THEN RETURN jsonb_build_object('kind', 'other'); END IF;
  hrs := make_interval(hours => coalesce((m->>'window_hours')::int, 24));
  SELECT * INTO mk FROM public.alk_lead_marks k WHERE k.workspace_id = p_ws AND k.customer_phone = v_phone AND k.consumed_at IS NULL
     AND k.at BETWEEN p_at - hrs AND p_at + interval '10 minutes' ORDER BY (k.kind = 'ad') DESC, k.at DESC LIMIT 1;
  IF mk.id IS NOT NULL THEN RETURN jsonb_build_object('kind', mk.kind, 'why', mk.marker, 'mark_id', mk.id); END IF;
  FOR ct IN SELECT x.profile FROM public.alkhoyool_manychat_contacts x
             WHERE public.ksa_phone_canon(x.whatsapp_id) = v_phone OR public.ksa_phone_canon(x.phone) = v_phone LOOP
    hit := alkhoyool_private.lead_profile_hit(m->'ad', ct.profile);
    IF hit IS NOT NULL THEN RETURN jsonb_build_object('kind', 'ad', 'why', hit); END IF;
    hit := alkhoyool_private.lead_profile_hit(m->'broadcast', ct.profile);
    IF hit IS NOT NULL THEN RETURN jsonb_build_object('kind', 'broadcast', 'why', hit); END IF;
  END LOOP;
  RETURN jsonb_build_object('kind', 'other');
END $$;

-- ================================================================ B/C. call tasks: timing, routing, notification
-- As 20261010200100, plus: rule 4 also times a broadcast reply's first call
-- (data lead_call), records the duty and the lead kind (ad / broadcast /
-- other = not measured) on the task.
CREATE OR REPLACE FUNCTION alkhoyool_private.service_task_timing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid; typ text; what text; sr jsonb; t record; arrival timestamptz; lk jsonb := '{}'::jsonb;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NEW; END IF;
  IF NEW.data ? 'service_rule' OR coalesce((NEW.data->>'due_explicit')::boolean, false) THEN RETURN NEW; END IF;
  typ := alkhoyool_private.sales_id(NEW.data->'followup_type');
  IF nullif(NEW.data->>'missed_call_id','') IS NOT NULL AND typ IN ('missed_call_callback','appointment_booking_call') THEN what := 'missed_call_callback';
  ELSIF typ = 'appointment_booking_call' AND (NEW.data->>'lead_call' IN ('ad','broadcast')
    OR (NEW.data->>'sales_event_key' = 'initial:' || alkhoyool_private.sales_id(NEW.data->'client_id') AND NOT coalesce((NEW.data->>'initial_contact_satisfied')::boolean, false)))
    THEN what := 'new_lead_first_call';
  ELSE RETURN NEW; END IF;
  ws := alkhoyool_private.workspace_of_kind('sales');
  sr := alkhoyool_private.sr_rule(ws, what);
  IF sr IS NULL THEN RETURN NEW; END IF;
  arrival := coalesce(nullif(NEW.data->>'scheduled_datetime','')::timestamptz, now());
  SELECT * INTO t FROM alkhoyool_private.sr_due(ws, sr, arrival);
  IF what = 'new_lead_first_call' THEN
    lk := CASE WHEN NEW.data->>'lead_call' IN ('ad','broadcast') THEN jsonb_build_object('kind', NEW.data->>'lead_call', 'why', NEW.data->>'lead_call_marker')
      ELSE alkhoyool_private.lead_kind(ws, sr, nullif(alkhoyool_private.sales_id(NEW.data->'client_id'),'')::uuid, arrival) END;
  END IF;
  NEW.data := NEW.data || jsonb_build_object('scheduled_datetime', coalesce(t.scheduled_at, arrival), 'service_rule', sr->>'key', 'service_what', what,
    'service_arrived_at', arrival, 'service_due_at', t.due_at, 'service_inside_hours', t.inside, 'service_responsible', sr->>'responsible',
    'service_duty', alkhoyool_private.sr_duty(sr))
    || CASE WHEN what = 'missed_call_callback' THEN jsonb_build_object('callback_due_at', t.due_at) ELSE '{}'::jsonb END
    || CASE WHEN what = 'new_lead_first_call' THEN jsonb_build_object('service_lead_kind', lk->>'kind', 'service_lead_marker', lk->>'why') ELSE '{}'::jsonb END
    || CASE WHEN lk ? 'mark_id' THEN jsonb_build_object('service_lead_mark_id', lk->>'mark_id') ELSE '{}'::jsonb END;
  RETURN NEW;
END $$;

-- Hands a duty task to the routed holder (owner first, else least busy; at
-- its scheduled time, or the next time someone holds the duty), keeps the
-- client's owner, and notifies the holder in the app: missed-call callbacks
-- and measured new-lead calls (ads, broadcast replies). Returns the holder.
CREATE FUNCTION alkhoyool_private.duty_assign_task(p_task uuid, p_reason text, p_at timestamptz DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); c jsonb; v_duty text; at timestamptz; x record; current_rep text; tz text; v_name text; due timestamptz;
BEGIN
  SELECT r.data INTO c FROM public.records r WHERE r.id = p_task;
  IF c IS NULL OR coalesce(c->>'service_responsible','') NOT LIKE 'duty:%' OR coalesce(c->>'followup_status','open') NOT IN ('open','in_progress') THEN RETURN NULL; END IF;
  v_duty := substr(c->>'service_responsible', 6);
  at := coalesce(p_at, nullif(c->>'scheduled_datetime','')::timestamptz, now());
  SELECT * INTO x FROM alkhoyool_private.duty_route_at(ws, v_duty, nullif(alkhoyool_private.sales_id(c->'client_id'),'')::uuid, at, p_task);
  IF x.user_id IS NULL THEN RETURN NULL; END IF;
  current_rep := alkhoyool_private.sales_id(c->'sales_rep');
  PERFORM set_config('alk.sales_reassigning', 'true', true);
  IF x.user_id::text IS DISTINCT FROM current_rep THEN
    UPDATE public.records SET data = data || jsonb_build_object('sales_rep', x.user_id, 'routing_reason', x.rule, 'service_assigned_from', current_rep,
        'service_duty', v_duty, 'service_duty_holder', x.user_id, 'service_routed_at', x.routed_at, 'service_route_reason', p_reason)
     WHERE id = p_task;
    UPDATE public.alk_sales_allocations SET agent_id = x.user_id, reason = x.rule WHERE task_id = p_task;
  ELSIF c->>'service_duty_holder' IS DISTINCT FROM x.user_id::text OR c->>'service_duty' IS NULL THEN
    UPDATE public.records SET data = data || jsonb_build_object('routing_reason', x.rule, 'service_duty', v_duty, 'service_duty_holder', x.user_id,
        'service_routed_at', x.routed_at, 'service_route_reason', p_reason) WHERE id = p_task;
    UPDATE public.alk_sales_allocations SET reason = x.rule WHERE task_id = p_task;
  END IF;
  PERFORM set_config('alk.sales_reassigning', 'false', true);
  IF c->>'service_what' = 'missed_call_callback' OR c->>'service_lead_kind' IN ('ad','broadcast') THEN
    tz := alkhoyool_private.ws_tz(ws);
    v_name := coalesce(nullif(c->>'client_name',''), c->>'client_phone', '');
    due := nullif(c->>'service_due_at','')::timestamptz;
    PERFORM alkhoyool_private.lz_notify(x.user_id, 'level_zero_duty_call',
      CASE WHEN c->>'service_what' = 'missed_call_callback' THEN 'Call back a missed call: ' ELSE CASE c->>'service_lead_kind' WHEN 'broadcast' THEN 'Broadcast reply — call now: ' ELSE 'New ad lead — call now: ' END END || v_name,
      CASE WHEN c->>'service_what' = 'missed_call_callback' THEN 'معاودة اتصال بمكالمة فائتة: ' ELSE CASE c->>'service_lead_kind' WHEN 'broadcast' THEN 'رد على البث — اتصل الآن: ' ELSE 'عميل جديد من إعلان — اتصل الآن: ' END END || v_name,
      CASE WHEN due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      CASE WHEN due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(due AT TIME ZONE tz, 'HH24:MI') || '.' END,
      '/sales-workspace/work-queue', 'duty_task:' || p_task || ':' || x.user_id, now());
  END IF;
  RETURN x.user_id;
END $$;

-- The assignment trigger: duty rules route by duty; legacy role rules as before.
CREATE OR REPLACE FUNCTION alkhoyool_private.service_task_assign() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid; rk text; at timestamptz; picked uuid; current_rep text; c jsonb;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'followups') THEN RETURN NULL; END IF;
  -- A captured ad / broadcast marker used by this new lead's first call (the row exists now).
  IF nullif(NEW.data->>'service_lead_mark_id','') IS NOT NULL THEN
    UPDATE public.alk_lead_marks SET consumed_at = coalesce(consumed_at, now()), task_id = NEW.id WHERE id = (NEW.data->>'service_lead_mark_id')::uuid;
  END IF;
  IF coalesce(NEW.data->>'service_responsible','') LIKE 'duty:%' THEN
    PERFORM alkhoyool_private.duty_assign_task(NEW.id, 'created', NULL);
    RETURN NULL;
  END IF;
  IF coalesce(NEW.data->>'service_responsible','') NOT LIKE 'role:%' THEN RETURN NULL; END IF;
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
DROP TRIGGER zzz_alk_service_task_assign ON public.records;
CREATE TRIGGER zzz_alk_service_task_assign AFTER INSERT ON public.records FOR EACH ROW
  WHEN (NEW.data->>'service_responsible' LIKE 'role:%' OR NEW.data->>'service_responsible' LIKE 'duty:%') EXECUTE FUNCTION alkhoyool_private.service_task_assign();

-- A broadcast reply (or another lead call) for a client: their open booking
-- call becomes the measured first call (re-timed from the reply), else a new
-- one is created; then it is routed (owner first) with a notification.
CREATE FUNCTION alkhoyool_private.lead_call_task(p_ws uuid, p_rule jsonb, p_client uuid, p_at timestamptz, p_kind text, p_marker text, p_source text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE t record; d record;
BEGIN
  SELECT r.id, r.data INTO t FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'client_id') = p_client::text
     AND alkhoyool_private.sales_id(r.data->'followup_type') = 'appointment_booking_call'
     AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress','scheduled') ORDER BY r.created_at, r.id LIMIT 1 FOR UPDATE OF r;
  IF t.id IS NULL THEN
    RETURN alkhoyool_private.sales_task(p_client, 'appointment_booking_call', p_at, 'lead_call:' || p_source,
      jsonb_build_object('lead_call', p_kind, 'lead_call_marker', p_marker, 'priority', 'high'));
  END IF;
  IF t.data->>'service_what' = 'new_lead_first_call' AND t.data->>'service_lead_kind' IN ('ad','broadcast') THEN RETURN t.id; END IF;
  SELECT * INTO d FROM alkhoyool_private.sr_due(p_ws, p_rule, p_at);
  UPDATE public.records SET data = data || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
      'scheduled_datetime', coalesce(d.scheduled_at, p_at), 'service_rule', p_rule->>'key', 'service_what', 'new_lead_first_call', 'service_arrived_at', p_at,
      'service_due_at', d.due_at, 'service_inside_hours', d.inside, 'service_responsible', p_rule->>'responsible', 'service_duty', alkhoyool_private.sr_duty(p_rule),
      'service_lead_kind', p_kind, 'service_lead_marker', p_marker, 'lead_call', p_kind, 'priority', 'high', 'due_explicit', false)
   WHERE id = t.id;
  PERFORM alkhoyool_private.duty_assign_task(t.id, 'lead_call', NULL);
  RETURN t.id;
END $$;

-- Applies a captured marker: a new lead's unmeasured first call around it
-- becomes measured (ad / broadcast); a broadcast marker with the customer's
-- message within the window gives an existing client a first call. Without
-- either the mark waits for the next message (window_hours).
CREATE FUNCTION alkhoyool_private.lead_mark_apply(p_ws uuid, p_rule jsonb, p_mark uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE mk public.alk_lead_marks; hrs interval; cid uuid; task record; msg_at timestamptz; tid uuid;
BEGIN
  SELECT * INTO mk FROM public.alk_lead_marks WHERE id = p_mark FOR UPDATE;
  IF mk.id IS NULL OR mk.consumed_at IS NOT NULL THEN RETURN NULL; END IF;
  hrs := make_interval(hours => coalesce((p_rule->'lead_markers'->>'window_hours')::int, 24));
  cid := alkhoyool_private.lz_client_by_phone(mk.customer_phone);
  IF cid IS NULL THEN RETURN NULL; END IF;
  SELECT r.id, r.data INTO task FROM public.records r JOIN public.models m ON m.id = r.model_id
   WHERE m.name = 'followups' AND alkhoyool_private.sales_id(r.data->'client_id') = cid::text AND r.data->>'service_what' = 'new_lead_first_call'
     AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress','scheduled')
     AND coalesce(nullif(r.data->>'service_arrived_at','')::timestamptz, r.created_at) BETWEEN mk.at - hrs AND mk.at + hrs
   ORDER BY r.created_at DESC LIMIT 1;
  IF task.id IS NOT NULL THEN
    IF coalesce(task.data->>'service_lead_kind','other') NOT IN ('ad','broadcast') THEN
      UPDATE public.records SET data = data || jsonb_build_object('service_lead_kind', mk.kind, 'service_lead_marker', mk.marker) WHERE id = task.id;
      PERFORM alkhoyool_private.duty_assign_task(task.id, 'lead_marked', NULL);
    END IF;
    UPDATE public.alk_lead_marks SET consumed_at = now(), task_id = task.id WHERE id = mk.id;
    RETURN task.id;
  END IF;
  IF mk.kind <> 'broadcast' THEN RETURN NULL; END IF;
  SELECT max(c.arrived_at) INTO msg_at FROM public.alk_contacts c
   WHERE c.workspace_id = p_ws AND c.channel = 'whatsapp' AND c.direction = 'inbound' AND c.outcome = 'message' AND c.customer_phone = mk.customer_phone
     AND c.arrived_at BETWEEN mk.at - hrs AND mk.at + hrs;
  IF msg_at IS NULL THEN RETURN NULL; END IF;
  tid := alkhoyool_private.lead_call_task(p_ws, p_rule, cid, msg_at, 'broadcast', mk.marker, mk.source_id);
  UPDATE public.alk_lead_marks SET consumed_at = now(), task_id = tid WHERE id = mk.id;
  RETURN tid;
END $$;

-- A ManyChat system event: an ad or broadcast marker is captured and applied.
CREATE FUNCTION alkhoyool_private.lead_mark_event(p public.alkhoyool_manychat_items) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); sr jsonb; kind text; hit text; c public.alkhoyool_manychat_contacts; v_phone text; mid uuid;
BEGIN
  IF ws IS NULL OR p.channel <> 'whatsapp' OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN NULL; END IF;
  sr := alkhoyool_private.sr_rule(ws, 'new_lead_first_call');
  IF sr IS NULL THEN RETURN NULL; END IF;
  hit := alkhoyool_private.lead_event_hit(sr->'lead_markers'->'ad', p);
  IF hit IS NOT NULL THEN kind := 'ad';
  ELSE hit := alkhoyool_private.lead_event_hit(sr->'lead_markers'->'broadcast', p); IF hit IS NOT NULL THEN kind := 'broadcast'; END IF;
  END IF;
  IF kind IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
  v_phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  IF v_phone IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.alk_lead_marks(workspace_id, customer_phone, kind, at, marker, source_id)
  VALUES (ws, v_phone, kind, p.occurred_at, hit, 'manychat:' || p.account_id || ':' || p.contact_id || ':' || p.source_event_id)
  ON CONFLICT (source_id) DO NOTHING RETURNING id INTO mid;
  IF mid IS NULL THEN RETURN NULL; END IF;
  RETURN alkhoyool_private.lead_mark_apply(ws, sr, mid);
END $$;

-- A customer's WhatsApp message: a marker captured just before (or within
-- the window) is applied now that the message is there.
CREATE FUNCTION alkhoyool_private.lead_mark_message(p public.alkhoyool_manychat_items) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); sr jsonb; c public.alkhoyool_manychat_contacts; v_phone text; mid uuid; hrs interval;
BEGIN
  IF ws IS NULL OR p.channel <> 'whatsapp' OR p.direction IS DISTINCT FROM 'in' OR NOT alkhoyool_private.capture_on(ws, p.occurred_at) THEN RETURN NULL; END IF;
  sr := alkhoyool_private.sr_rule(ws, 'new_lead_first_call');
  IF sr IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.alkhoyool_manychat_contacts WHERE account_id = p.account_id AND contact_id = p.contact_id;
  v_phone := coalesce(public.ksa_phone_canon(c.whatsapp_id), public.ksa_phone_canon(c.phone));
  IF v_phone IS NULL THEN RETURN NULL; END IF;
  hrs := make_interval(hours => coalesce((sr->'lead_markers'->>'window_hours')::int, 24));
  SELECT k.id INTO mid FROM public.alk_lead_marks k WHERE k.workspace_id = ws AND k.customer_phone = v_phone AND k.consumed_at IS NULL
     AND k.at BETWEEN p.occurred_at - hrs AND p.occurred_at + interval '10 minutes' ORDER BY k.at DESC LIMIT 1;
  IF mid IS NULL THEN RETURN NULL; END IF;
  RETURN alkhoyool_private.lead_mark_apply(ws, sr, mid);
END $$;

-- The mirror trigger (as 20261010200100) also applies the rule-4 markers.
-- Never breaks the collector.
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
    BEGIN
      PERFORM alkhoyool_private.lead_mark_event(NEW);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'lead_mark',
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
  IF NEW.direction = 'in' THEN
    BEGIN
      PERFORM alkhoyool_private.lead_mark_message(NEW);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'lead_mark',
        'contact_id', NEW.contact_id, 'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
  END IF;
  RETURN NULL;
END $$;

-- ================================================================ D. calls answered in the Maqsam app
-- The Maqsam importer (20261010145241) mirrors calls into call_logs without
-- side effects (its transaction skips zz_alk_capture_call). The ops tick
-- captures them afterwards — only while capture is on, from the capture
-- start, at most two days back and 100 per run — so a missed call becomes a
-- callback for the duty holder. Who answered: the call's Maqsam agents,
-- mapped to app users by their Maqsam login (alk_maqsam_voice_agents) or
-- account email; their name is kept as the responder label.
CREATE FUNCTION alkhoyool_private.capture_imported_calls(p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); since timestamptz; c public.call_logs; a jsonb; uid uuid; n int := 0;
BEGIN
  IF ws IS NULL THEN RETURN 0; END IF;
  SELECT nullif(w.settings->'capture'->>'since','')::timestamptz INTO since FROM public.alk_workspaces w
   WHERE w.id = ws AND coalesce((w.settings->'capture'->>'enabled')::boolean, false);
  IF since IS NULL THEN RETURN 0; END IF;
  FOR c IN SELECT cl.* FROM public.call_logs cl
            WHERE cl.provider = 'maqsam' AND cl.status NOT IN ('active','ringing') AND cl.creation_time >= greatest(since, p_now - interval '2 days')
              AND cl.creation_time <= p_now
              AND NOT EXISTS (SELECT 1 FROM public.alk_contacts x WHERE x.source_table = 'call_logs' AND x.source_id = cl.id::text)
            ORDER BY cl.creation_time LIMIT 100 LOOP
    IF c.direction = 'inbound' AND c.status = 'completed' AND c.agent_user_id IS NULL AND nullif(c.agent_name,'') IS NULL THEN
      FOR a IN SELECT value FROM jsonb_array_elements(coalesce((SELECT CASE WHEN jsonb_typeof(r.data->'maqsam_payload'->'agents') = 'array'
                 THEN r.data->'maqsam_payload'->'agents' END FROM public.records r WHERE r.id = c.id), '[]'::jsonb)) LOOP
        uid := NULL;
        IF nullif(a->>'email','') IS NOT NULL AND to_regclass('public.alk_maqsam_voice_agents') IS NOT NULL THEN
          EXECUTE 'SELECT v.user_id FROM public.alk_maqsam_voice_agents v JOIN public.users u ON u.id = v.user_id AND u.is_active WHERE v.provider_email = lower($1)'
            INTO uid USING a->>'email';
        END IF;
        IF uid IS NULL AND nullif(a->>'email','') IS NOT NULL THEN
          SELECT u.id INTO uid FROM public.users u WHERE lower(u.email) = lower(a->>'email') AND u.is_active LIMIT 1;
        END IF;
        c.agent_user_id := coalesce(c.agent_user_id, uid);
        c.agent_name := coalesce(nullif(c.agent_name,''), nullif(a->>'name',''), nullif(a->>'email',''));
        EXIT WHEN c.agent_user_id IS NOT NULL;
      END LOOP;
    END IF;
    BEGIN
      IF alkhoyool_private.capture_call(c) IS NOT NULL THEN n := n + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'call_logs', 'kind', 'maqsam_import',
        'call_id', c.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
  END LOOP;
  RETURN n;
END $$;

-- Every minute (once the tick is scheduled): imported Maqsam calls are
-- captured; open duty tasks whose time has come are handed to whoever holds
-- the duty now when their holder no longer does (before the deadline; the
-- miss stays with the holder at the time); the holder is warned shortly
-- before the deadline (an escalation kind: logged, notified only in live mode).
CREATE FUNCTION alkhoyool_private.duty_tick(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); fm uuid; t record; v_duty text; rep uuid; due timestamptz; warn interval; tz text;
  captured int := 0; handed int := 0; warned int := 0; v_name text;
BEGIN
  IF ws IS NULL THEN RETURN '{}'::jsonb; END IF;
  captured := alkhoyool_private.capture_imported_calls(p_now);
  SELECT m.id INTO fm FROM public.models m WHERE m.name = 'followups';
  warn := make_interval(mins => coalesce((alkhoyool_private.ws_ops(ws)->'escalation'->>'warn_backup_before_minutes')::int, 2));
  tz := alkhoyool_private.ws_tz(ws);
  FOR t IN SELECT r.id, r.data FROM public.records r
            WHERE r.model_id = fm AND coalesce(r.data->>'followup_status','open') IN ('open','in_progress')
              AND r.data->>'service_responsible' LIKE 'duty:%' AND nullif(r.data->>'call_started_at','') IS NULL
              AND nullif(r.data->>'scheduled_datetime','')::timestamptz <= p_now
              AND (nullif(r.data->>'service_due_at','') IS NULL OR (r.data->>'service_due_at')::timestamptz > p_now)
            ORDER BY (r.data->>'scheduled_datetime')::timestamptz LIMIT 200 LOOP
    v_duty := substr(t.data->>'service_responsible', 6);
    rep := alkhoyool_private.lz_uuid(alkhoyool_private.sales_id(t.data->'sales_rep'));
    IF EXISTS (SELECT 1 FROM alkhoyool_private.duty_holders(ws, v_duty, p_now))
       AND NOT EXISTS (SELECT 1 FROM alkhoyool_private.duty_holders(ws, v_duty, p_now) h WHERE h.user_id = rep) THEN
      rep := alkhoyool_private.duty_assign_task(t.id, 'handover', p_now);
      handed := handed + 1;
    END IF;
    due := nullif(t.data->>'service_due_at','')::timestamptz;
    IF rep IS NOT NULL AND due IS NOT NULL AND p_now >= due - warn AND NOT (t.data ? 'service_warned_at') THEN
      v_name := coalesce(nullif(t.data->>'client_name',''), t.data->>'client_phone', '');
      PERFORM alkhoyool_private.lz_notify(rep, 'level_zero_due_soon', 'Call needed soon: ' || v_name, 'اتصال مطلوب قريباً: ' || v_name,
        'Tap Call on the task before ' || to_char(due AT TIME ZONE tz, 'HH24:MI') || '.', 'اضغط اتصال في المهمة قبل ' || to_char(due AT TIME ZONE tz, 'HH24:MI') || '.',
        '/sales-workspace/work-queue', 'duty_task_warn:' || t.id || ':' || floor(extract(epoch FROM due))::bigint, p_now);
      UPDATE public.records SET data = data || jsonb_build_object('service_warned_at', p_now, 'service_warned_user', rep) WHERE id = t.id;
      warned := warned + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('captured_calls', captured, 'handed_over', handed, 'warned', warned);
END $$;

-- The ops tick runs the duty step after the responses (only that step is
-- added; the latest body of alk_ops_tick is kept).
DO $tick$
DECLARE d text; anchor text := 'PERFORM alkhoyool_private.lz_alert(''level_zero_tick_failed'', ''error'', jsonb_build_object(''step'', ''responses'', ''error'', SQLERRM));
  END;';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'alk_ops_tick';
  IF d IS NULL OR position(anchor IN d) = 0 THEN RAISE EXCEPTION 'Responses step not found in alk_ops_tick'; END IF;
  IF position('duty_tick' IN d) > 0 THEN RETURN; END IF;
  EXECUTE replace(d, anchor, anchor || '
  BEGIN
    result := result || jsonb_build_object(''duty'', alkhoyool_private.duty_tick(p_now));
  EXCEPTION WHEN OTHERS THEN
    result := result || jsonb_build_object(''duty_error'', SQLERRM);
    PERFORM alkhoyool_private.lz_alert(''level_zero_tick_failed'', ''error'', jsonb_build_object(''step'', ''duty'', ''error'', SQLERRM));
  END;');
END $tick$;

-- ================================================================ D. incoming-call alerts reach the inbound_calls holders
-- Main's recipient-scoped alerts (20261010170529) keep their switch, their
-- configured recipient and every gate. With recipient_scope
-- 'inbound_calls_duty' (default) a ringing call is also delivered to the
-- devices of everyone holding inbound_calls at that moment (the recipients are
-- fixed when the call starts, like the configured recipient); 'fixed' = only
-- the configured recipient, as before. Nothing is enabled here.
DO $maqsam$
DECLARE d text;
  a1 text := ' ON CONFLICT DO NOTHING;';
  a2 text := ' SELECT c.provider_id,c.recipient_id,ps.id,';
  a3 text := ' WHERE ps.user_id=c.recipient_id AND (c.state<>''ringing'' OR c.expires_at>clock_timestamp())';
BEGIN
  IF to_regclass('public.alk_maqsam_incoming_settings') IS NULL THEN RETURN; END IF;
  EXECUTE $sql$
    ALTER TABLE public.alk_maqsam_incoming_settings ADD COLUMN recipient_scope text NOT NULL DEFAULT 'inbound_calls_duty'
      CHECK (recipient_scope IN ('fixed','inbound_calls_duty'));
    CREATE TABLE public.alk_maqsam_incoming_recipients (
      provider_id text NOT NULL REFERENCES public.alk_maqsam_incoming_calls(provider_id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
      reason text NOT NULL DEFAULT 'inbound_calls' CHECK (reason IN ('inbound_calls','covering')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider_id, user_id));
    ALTER TABLE public.alk_maqsam_incoming_recipients ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.alk_maqsam_incoming_recipients FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.alk_maqsam_incoming_recipients TO authenticated;
    GRANT ALL ON public.alk_maqsam_incoming_recipients TO service_role;
    CREATE POLICY maqsam_incoming_recipient_own ON public.alk_maqsam_incoming_recipients FOR SELECT TO authenticated
      USING (user_id = (SELECT alkhoyool_private.maqsam_incoming_actor()));
    CREATE POLICY maqsam_incoming_duty_read ON public.alk_maqsam_incoming_calls FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.alk_maqsam_incoming_recipients r WHERE r.provider_id = alk_maqsam_incoming_calls.provider_id
        AND r.user_id = (SELECT alkhoyool_private.maqsam_incoming_actor())));
    CREATE FUNCTION alkhoyool_private.maqsam_duty_recipients_record(p_id text) RETURNS integer
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
    AS $fn$
    DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); n int;
    BEGIN
      IF ws IS NULL OR (SELECT s.recipient_scope FROM public.alk_maqsam_incoming_settings s WHERE s.singleton) IS DISTINCT FROM 'inbound_calls_duty' THEN RETURN 0; END IF;
      INSERT INTO public.alk_maqsam_incoming_recipients(provider_id, user_id, reason)
      SELECT c.provider_id, h.user_id, CASE WHEN h.covering_for IS NULL THEN 'inbound_calls' ELSE 'covering' END
        FROM public.alk_maqsam_incoming_calls c CROSS JOIN alkhoyool_private.duty_holders(ws, 'inbound_calls', clock_timestamp()) h
        JOIN public.users u ON u.id = h.user_id AND u.is_active AND u.auth_uid IS NOT NULL
       WHERE c.provider_id = p_id AND h.user_id IS DISTINCT FROM c.recipient_id
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS n = ROW_COUNT;
      RETURN n;
    END $fn$;
    REVOKE ALL ON FUNCTION alkhoyool_private.maqsam_duty_recipients_record(text) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION alkhoyool_private.maqsam_duty_recipients_record(text) TO service_role;
  $sql$;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'alk_maqsam_incoming_stage';
  IF d IS NULL OR position(a1 IN d) = 0 OR position(a2 IN d) = 0 OR position(a3 IN d) = 0 THEN
    RAISE EXCEPTION 'Recipient lines not found in alk_maqsam_incoming_stage'; END IF;
  d := replace(d, a1, ' ON CONFLICT DO NOTHING; PERFORM alkhoyool_private.maqsam_duty_recipients_record(p_id);');
  d := replace(d, a2, ' SELECT c.provider_id,ps.user_id,ps.id,');
  d := replace(d, a3, ' WHERE (ps.user_id=c.recipient_id OR ps.user_id IN (SELECT r.user_id FROM public.alk_maqsam_incoming_recipients r WHERE r.provider_id=c.provider_id))'
    || ' AND (c.state<>''ringing'' OR c.expires_at>clock_timestamp())');
  EXECUTE d;
END $maqsam$;

-- ================================================================ E. right now, the week, my duty
-- Per duty at p_at: who holds it (and until when), who is next, the standard
-- whose hours apply and whether it is uncovered now (a real gap: inside the
-- standard's hours and nobody on the duty).
CREATE FUNCTION alkhoyool_private.duty_now(p_ws uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH ros AS (SELECT * FROM alkhoyool_private.ws_roster(p_ws, p_at - interval '1 day', p_at + interval '7 days')),
  dk AS (SELECT k, ord FROM unnest(alkhoyool_private.duty_keys()) WITH ORDINALITY u(k, ord))
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'duty', dk.k,
      'holders', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', h.user_id, 'covering_for', h.covering_for,
          'until', (SELECT max(r.ends_at) FROM ros r WHERE r.duty = dk.k AND r.user_id = coalesce(h.covering_for, h.user_id) AND r.starts_at <= p_at AND p_at < r.ends_at))
          ORDER BY h.joined, h.user_id) FROM alkhoyool_private.duty_holders(p_ws, dk.k, p_at) h), '[]'::jsonb),
      'next', (SELECT jsonb_build_object('at', n.at, 'user_ids', (SELECT jsonb_agg(DISTINCT r.user_id) FROM ros r WHERE r.duty = dk.k AND r.starts_at = n.at))
               FROM (SELECT min(r.starts_at) AS at FROM ros r WHERE r.duty = dk.k AND r.starts_at > p_at) n WHERE n.at IS NOT NULL),
      'rule', (SELECT jsonb_build_object('key', s.key, 'label_en', s.label_en, 'label_ar', s.label_ar,
                 'in_hours', alkhoyool_private.sr_covered(p_ws, to_jsonb(s), p_at))
               FROM public.alk_service_rules s WHERE s.workspace_id = p_ws AND s.enabled AND alkhoyool_private.sr_duty(to_jsonb(s)) = dk.k ORDER BY s.sort, s.key LIMIT 1),
      'gap', EXISTS (SELECT 1 FROM public.alk_service_rules s WHERE s.workspace_id = p_ws AND s.enabled AND alkhoyool_private.sr_duty(to_jsonb(s)) = dk.k
                       AND alkhoyool_private.sr_covered(p_ws, to_jsonb(s), p_at))
             AND NOT EXISTS (SELECT 1 FROM alkhoyool_private.duty_holders(p_ws, dk.k, p_at)))
    ORDER BY dk.ord), '[]'::jsonb)
  FROM dk
$$;

-- The real gaps in [p_from, p_to): for every enabled standard, the parts of
-- its hours when nobody holds its duty (absences without cover not included).
CREATE FUNCTION alkhoyool_private.duty_gaps(p_ws uuid, p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s public.alk_service_rules; win tstzmultirange; held tstzmultirange; out jsonb := '[]'::jsonb; g tstzrange; v_duty text;
BEGIN
  FOR s IN SELECT * FROM public.alk_service_rules WHERE workspace_id = p_ws AND enabled ORDER BY sort, key LOOP
    v_duty := alkhoyool_private.sr_duty(to_jsonb(s));
    SELECT coalesce(range_agg(tstzrange(w.starts_at, w.ends_at)), '{}'::tstzmultirange) INTO win FROM alkhoyool_private.sr_windows(p_ws, to_jsonb(s), p_from, p_to) w;
    SELECT coalesce(range_agg(tstzrange(r.starts_at, r.ends_at)), '{}'::tstzmultirange) INTO held FROM alkhoyool_private.ws_roster(p_ws, p_from, p_to) r WHERE r.duty = v_duty;
    FOR g IN SELECT x FROM unnest((win - held) * tstzmultirange(tstzrange(p_from, p_to))) x LOOP
      out := out || jsonb_build_array(jsonb_build_object('duty', v_duty, 'rule', s.key, 'label_en', s.label_en, 'label_ar', s.label_ar, 'starts_at', lower(g), 'ends_at', upper(g)));
    END LOOP;
  END LOOP;
  RETURN out;
END $$;

-- The coverage configuration (as 20261010200100) plus: duties on role blocks
-- and on people's rows, the weekly roster (who holds which duty when), right
-- now, the real gaps of the week, the duty list and the incoming-call alert
-- scope (read-only).
CREATE OR REPLACE FUNCTION public.alk_coverage_workspace(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE w public.alk_workspaces; tz text; day0 timestamptz; ops jsonb; alerts jsonb;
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
  IF to_regclass('public.alk_maqsam_incoming_settings') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT jsonb_build_object(''enabled'', s.enabled, ''recipient_scope'', s.recipient_scope, ''has_recipient'', s.recipient_id IS NOT NULL)
               FROM public.alk_maqsam_incoming_settings s WHERE s.singleton' INTO alerts;
    EXCEPTION WHEN OTHERS THEN alerts := NULL;
    END;
  END IF;
  RETURN jsonb_build_object(
    'settings', ops,
    'duty_keys', to_jsonb(alkhoyool_private.duty_keys()),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('role_id', r.id, 'key', r.key, 'name_en', r.name_en, 'name_ar', r.name_ar,
        'coverage', coalesce(c.coverage, 'none'), 'level', coalesce(c.level, 'primary'),
        'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'days', s.days, 'start_time', s.start_time, 'end_time', s.end_time, 'sort', s.sort, 'duties', to_jsonb(s.duties))
           ORDER BY s.sort, s.start_time) FROM public.alk_role_schedules s WHERE s.role_id = r.id), '[]'::jsonb),
        'holders', (SELECT count(*) FROM public.alk_workspace_members m JOIN public.alk_workspace_member_roles mr ON mr.member_id = m.id
           JOIN public.users u ON u.id = m.user_id AND u.is_active WHERE m.workspace_id = w.id AND m.status = 'active' AND mr.role_id = r.id))
      ORDER BY r.created_at, r.name_en) FROM public.alk_workspace_roles r LEFT JOIN public.alk_role_coverage c ON c.role_id = r.id WHERE r.workspace_id = w.id), '[]'::jsonb),
    'member_schedules', coalesce((SELECT jsonb_agg(to_jsonb(s) - 'workspace_id' ORDER BY s.user_id, s.sort, s.valid_from NULLS FIRST, s.start_time)
      FROM public.alk_member_schedules s WHERE s.workspace_id = w.id AND (s.valid_to IS NULL OR s.valid_to >= (now() AT TIME ZONE tz)::date - 30)), '[]'::jsonb),
    'member_profiles', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', mp.user_id, 'work_whatsapp', mp.work_whatsapp))
      FROM public.alk_member_profiles mp WHERE mp.workspace_id = w.id), '[]'::jsonb),
    'service_rules', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'workspace_id' || jsonb_build_object('signal_configured', alkhoyool_private.sr_signal_configured(to_jsonb(r)),
        'duty', alkhoyool_private.sr_duty(to_jsonb(r))) ORDER BY r.sort, r.key) FROM public.alk_service_rules r WHERE r.workspace_id = w.id), '[]'::jsonb),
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
    'roster', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'duty', r.duty, 'starts_at', r.starts_at, 'ends_at', r.ends_at, 'sources', to_jsonb(r.sources))
      ORDER BY r.user_id, r.starts_at, r.duty) FROM alkhoyool_private.ws_roster(w.id, day0, day0 + interval '7 days') r), '[]'::jsonb),
    'right_now', alkhoyool_private.duty_now(w.id, now()),
    'gaps', alkhoyool_private.duty_gaps(w.id, greatest(day0, now()), day0 + interval '7 days'),
    'incoming_alerts', alerts,
    'now', now(),
    'week_from', day0
  );
END $$;

-- Duties of a schedule payload: a list of known duty keys (NULL when absent).
CREATE FUNCTION alkhoyool_private.schedule_duties(p jsonb, p_required boolean) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE out text[];
BEGIN
  IF p IS NULL OR p = 'null'::jsonb THEN
    IF p_required THEN RAISE EXCEPTION 'Choose at least one duty'; END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p) e WHERE jsonb_typeof(e) <> 'string'
       OR NOT (e #>> '{}') = ANY (ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks','own_followups'])) THEN
    RAISE EXCEPTION 'Duties are whatsapp_replies, inbound_calls, new_lead_calls, missed_call_callbacks and own_followups'; END IF;
  SELECT coalesce(array_agg(DISTINCT e ORDER BY e), '{}') INTO out FROM jsonb_array_elements_text(p) e;
  IF p_required AND cardinality(out) = 0 THEN RAISE EXCEPTION 'Choose at least one duty'; END IF;
  RETURN out;
END $$;

-- All coverage writes (as 20261010200100), plus: role blocks and people's
-- rows carry duties; people may add or remove duties; rule 4 keeps its markers.
CREATE OR REPLACE FUNCTION public.alk_coverage_save(p_workspace uuid, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  w public.alk_workspaces; me uuid := alkhoyool_private.app_user_id(); sid uuid; x jsonb; uid uuid; rid uuid; n jsonb; old public.alk_service_rules; pos int := 0;
  phone text; md text; dts text[];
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
    -- {role_id, coverage, level, ranges:[{days, start_time, end_time, duties}]} — replaces the role's blocks.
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
      -- A block without duties (e.g. a saved draft from an older screen) keeps the role's coverage meaning.
      dts := coalesce(alkhoyool_private.schedule_duties(x->'duties', false), CASE coalesce(p_payload->>'coverage','none')
        WHEN 'customer_service' THEN ARRAY['inbound_calls','missed_call_callbacks','new_lead_calls','whatsapp_replies']
        WHEN 'sales' THEN ARRAY['inbound_calls','missed_call_callbacks','new_lead_calls','own_followups','whatsapp_replies'] ELSE '{}'::text[] END);
      INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort, duties)
      VALUES (w.id, rid, alkhoyool_private.schedule_days(x->'days'), (x->>'start_time')::time, (x->>'end_time')::time, pos, dts);
    END LOOP;

  ELSIF p_action = 'member_schedule_save' THEN
    -- {id?, user_id, role_id?, mode work|off|add|remove, duties?, days, start_time, end_time, valid_from?, valid_to?, note?}
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    uid := nullif(p_payload->>'user_id','')::uuid;
    IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_workspace_members m WHERE m.workspace_id = w.id AND m.user_id = uid AND m.status = 'active') THEN
      RAISE EXCEPTION 'A schedule belongs to an active member of this workspace'; END IF;
    rid := nullif(p_payload->>'role_id','')::uuid;
    IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_workspace_roles r WHERE r.id = rid AND r.workspace_id = w.id) THEN RAISE EXCEPTION 'Unknown role'; END IF;
    md := coalesce(nullif(p_payload->>'mode',''),'work');
    IF md NOT IN ('work','off','add','remove') THEN RAISE EXCEPTION 'Mode is work, off, add or remove'; END IF;
    IF md <> 'work' AND rid IS NOT NULL THEN RAISE EXCEPTION 'Time off and duty changes apply to the person, not a role'; END IF;
    IF nullif(p_payload->>'level','') IS NOT NULL AND p_payload->>'level' NOT IN ('primary','backup') THEN RAISE EXCEPTION 'Level is primary or backup'; END IF;
    dts := CASE WHEN md = 'off' THEN NULL ELSE alkhoyool_private.schedule_duties(p_payload->'duties', md IN ('add','remove')) END;
    sid := nullif(p_payload->>'id','')::uuid;
    IF sid IS NULL THEN
      INSERT INTO public.alk_member_schedules(workspace_id, user_id, role_id, mode, level, days, start_time, end_time, valid_from, valid_to, note, sort, duties)
      VALUES (w.id, uid, rid, md, nullif(p_payload->>'level',''), alkhoyool_private.schedule_days(p_payload->'days'),
        (p_payload->>'start_time')::time, (p_payload->>'end_time')::time, nullif(p_payload->>'valid_from','')::date, nullif(p_payload->>'valid_to','')::date,
        nullif(btrim(coalesce(p_payload->>'note','')),''), coalesce((p_payload->>'sort')::int, 0), dts);
    ELSE
      UPDATE public.alk_member_schedules SET user_id = uid, role_id = rid, mode = md, level = nullif(p_payload->>'level',''),
        days = alkhoyool_private.schedule_days(p_payload->'days'), start_time = (p_payload->>'start_time')::time, end_time = (p_payload->>'end_time')::time,
        valid_from = nullif(p_payload->>'valid_from','')::date, valid_to = nullif(p_payload->>'valid_to','')::date,
        note = nullif(btrim(coalesce(p_payload->>'note','')),''), sort = coalesce((p_payload->>'sort')::int, sort), duties = dts, updated_at = now()
      WHERE id = sid AND workspace_id = w.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown schedule'; END IF;
    END IF;

  ELSIF p_action = 'member_schedule_delete' THEN
    PERFORM alkhoyool_private.require(w.id, 'workspace.capacity.manage');
    DELETE FROM public.alk_member_schedules WHERE id = (p_payload->>'id')::uuid AND workspace_id = w.id;

  ELSIF p_action = 'member_profile_save' THEN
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
    PERFORM alkhoyool_private.require(w.id, 'workspace.settings.manage');
    n := alkhoyool_private.sr_normalize(w.id, p_payload - 'note' - 'duty');
    SELECT * INTO old FROM public.alk_service_rules WHERE workspace_id = w.id AND key = n->>'key' FOR UPDATE;
    IF (n->>'enabled')::boolean AND EXISTS (SELECT 1 FROM public.alk_service_rules r WHERE r.workspace_id = w.id AND r.what = n->>'what' AND r.enabled AND r.key <> n->>'key') THEN
      RAISE EXCEPTION 'Another enabled rule already covers this kind of work; switch it off first'; END IF;
    INSERT INTO public.alk_service_rules(workspace_id, key, label_en, label_ar, what, channel, lines, official_numbers, hours, target_minutes, target_pct,
      responsible, clock_start, clock_signal, done_by, outside, apology, lead_markers, enabled, sort, updated_by)
    VALUES (w.id, n->>'key', n->>'label_en', n->>'label_ar', n->>'what', n->>'channel', n->>'lines', ARRAY(SELECT jsonb_array_elements_text(n->'official_numbers')),
      n->'hours', (n->>'target_minutes')::int, (n->>'target_pct')::int, n->>'responsible', n->>'clock_start', n->'clock_signal', n->>'done_by', n->'outside', n->'apology',
      n->'lead_markers', (n->>'enabled')::boolean, (n->>'sort')::int, me)
    ON CONFLICT (workspace_id, key) DO UPDATE SET label_en = excluded.label_en, label_ar = excluded.label_ar, what = excluded.what, channel = excluded.channel,
      lines = excluded.lines, official_numbers = excluded.official_numbers, hours = excluded.hours, target_minutes = excluded.target_minutes,
      target_pct = excluded.target_pct, responsible = excluded.responsible, clock_start = excluded.clock_start, clock_signal = excluded.clock_signal,
      done_by = excluded.done_by, outside = excluded.outside, apology = excluded.apology, lead_markers = excluded.lead_markers, enabled = excluded.enabled, sort = excluded.sort,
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

-- My Work: the duties the signed-in Sales member holds now, until when, and
-- when their next duty starts. Readable by every Sales participant (own data).
-- p_at (default now) lets the screens and checks ask about another moment.
CREATE FUNCTION public.alk_my_duty(p_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); me uuid := alkhoyool_private.app_user_id(); t timestamptz := coalesce(p_at, now());
  held text[]; for_whom uuid; until timestamptz; nxt timestamptz; nxt_duties text[];
BEGIN
  IF me IS NULL OR ws IS NULL OR NOT alkhoyool_private.is_workspace_participant(ws) THEN RAISE EXCEPTION 'Sales membership required' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(array_agg(k ORDER BY ord), '{}') INTO held FROM unnest(alkhoyool_private.duty_keys()) WITH ORDINALITY u(k, ord)
   WHERE EXISTS (SELECT 1 FROM alkhoyool_private.duty_holders(ws, k, t) h WHERE h.user_id = me);
  -- Covering an absent person: their windows say until when.
  SELECT a.user_id INTO for_whom FROM public.alk_member_absences a WHERE a.workspace_id = ws AND a.cover_user_id = me AND a.starts_at <= t AND t < a.ends_at LIMIT 1;
  SELECT min(r.ends_at) INTO until FROM alkhoyool_private.ws_roster(ws, t, t + interval '1 day') r
   WHERE r.user_id IN (me, for_whom) AND r.duty = ANY (held) AND r.starts_at <= t AND t < r.ends_at;
  SELECT min(r.starts_at) INTO nxt FROM alkhoyool_private.ws_roster(ws, t, t + interval '7 days') r
   WHERE r.user_id = me AND r.starts_at > t AND r.duty = ANY (alkhoyool_private.inbound_duties());
  SELECT coalesce(array_agg(DISTINCT r.duty ORDER BY r.duty), '{}') INTO nxt_duties FROM alkhoyool_private.ws_roster(ws, t, t + interval '7 days') r
   WHERE r.user_id = me AND r.starts_at = nxt;
  RETURN jsonb_build_object('now', t, 'timezone', alkhoyool_private.ws_tz(ws), 'duties', to_jsonb(held), 'until', until,
    'on_duty', held && alkhoyool_private.inbound_duties(), 'covering_for', for_whom, 'next_at', nxt, 'next_duties', to_jsonb(nxt_duties));
END $$;

-- ================================================================ B/C. the board: duty, rule 4 measured leads, misses by holder
-- As 20261010200100, plus: each rule names its duty; WhatsApp misses go to the
-- holder when the deadline passed (late_user_id); rule 4 measures only ad
-- leads and broadcast replies (by_kind) and reports the other new leads as
-- not_measured; misses per person are the duty holder's.
CREATE OR REPLACE FUNCTION alkhoyool_private.lz_service_rules(p_ws uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid, p_all boolean, p_now timestamptz)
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
          AND (p_all OR x.assigned_user_id = p_viewer OR x.responded_by = p_viewer OR x.late_user_id = p_viewer))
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
          FROM (SELECT z.u, sum(z.n)::int AS n, sum(z.m)::int AS m FROM (
                  SELECT o3.assigned_user_id AS u, count(*) AS n, 0 AS m FROM o o3 GROUP BY 1
                  UNION ALL
                  SELECT coalesce(o3.late_user_id, o3.assigned_user_id), 0, count(*) FROM o o3 WHERE o3.res = 'late' GROUP BY 1) z GROUP BY z.u) g), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o4.id, 'client_id', o4.client_id, 'customer_phone', o4.customer_phone, 'at', o4.clock,
            'first_arrival_at', o4.first_arrival_at, 'due_at', o4.due_at, 'done_at', o4.responded_at, 'result', o4.res, 'inside', NOT o4.outside_hours,
            'basis', coalesce(o4.clock_basis, 'first_message'), 'assigned', alkhoyool_private.lz_user_name(coalesce(o4.late_user_id, o4.assigned_user_id)),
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
          (x.data->>'service_inside_hours')::boolean AS inside0, nullif(x.data->>'service_due_at','')::timestamptz AS due0,
          coalesce(x.data->>'service_lead_kind', 'other') AS kind
        FROM public.records x
        WHERE x.model_id = fm AND alkhoyool_private.sales_id(x.data->'followup_type') = 'appointment_booking_call'
          AND (x.data->>'service_what' = 'new_lead_first_call'
            OR (x.data->>'service_what' IS NULL AND x.data->>'sales_event_key' = 'initial:' || alkhoyool_private.sales_id(x.data->'client_id')))
          AND nullif(x.data->>'missed_call_id','') IS NULL AND NOT coalesce((x.data->>'initial_contact_satisfied')::boolean, false)
          AND coalesce(x.data->>'followup_status','open') <> 'cancelled'
          AND coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) >= p_from
          AND coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) < p_to
          AND coalesce(nullif(x.data->>'service_arrived_at','')::timestamptz, x.created_at) <@ cap),
      tv AS (SELECT * FROM t WHERE p_all OR t.rep = p_viewer),
      t2 AS (
        SELECT tv.*, coalesce(tv.inside0, tv.arrived <@ win) AS inside,
          coalesce(tv.due0, CASE WHEN tmin IS NOT NULL THEN alkhoyool_private.sr_add_covered(p_ws, rule, tv.arrived, tmin) END) AS due,
          coalesce(tv.tap, tv.result_at) AS done_at, CASE WHEN tv.tap IS NOT NULL THEN 'tap' WHEN tv.result_at IS NOT NULL THEN 'result_time' END AS basis
        FROM tv WHERE tv.kind IN ('ad','broadcast')),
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
        'by_kind', jsonb_build_object('ad', count(*) FILTER (WHERE kind = 'ad'), 'broadcast', count(*) FILTER (WHERE kind = 'broadcast')),
        'not_measured', (SELECT count(*) FROM tv WHERE tv.kind NOT IN ('ad','broadcast')),
        'not_measured_items', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', n.id, 'client_id', n.client_id, 'client_name', n.data->>'client_name', 'at', n.arrived,
            'source', (SELECT c.data->>'creation_source' FROM public.records c WHERE c.id::text = n.client_id), 'assigned', alkhoyool_private.lz_user_name(n.rep)) ORDER BY n.arrived DESC)
          FROM (SELECT * FROM tv WHERE tv.kind NOT IN ('ad','broadcast') ORDER BY arrived DESC LIMIT 50) n), '[]'::jsonb),
        'by_person', coalesce((SELECT jsonb_agg(jsonb_build_object('user', alkhoyool_private.lz_user_name(g.u), 'user_id', g.u, 'total', g.n, 'misses', g.m) ORDER BY g.m DESC, g.n DESC)
          FROM (SELECT t5.rep AS u, count(*) AS n, count(*) FILTER (WHERE t5.res = 'late') AS m FROM t3 t5 GROUP BY 1) g), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', t6.id, 'client_id', t6.client_id, 'client_name', t6.data->>'client_name', 'at', t6.arrived,
            'due_at', t6.due, 'scheduled_at', t6.data->>'scheduled_datetime', 'done_at', t6.done_at, 'basis', t6.basis, 'result', t6.res, 'inside', t6.inside,
            'kind', t6.kind, 'assigned', alkhoyool_private.lz_user_name(t6.rep)) ORDER BY t6.arrived DESC)
          FROM (SELECT * FROM t3 WHERE res <> 'on_time' OR basis = 'result_time' ORDER BY arrived DESC LIMIT 200) t6), '[]'::jsonb))
      INTO one FROM t3;
      one := one || jsonb_build_object('lead_markers', r.lead_markers);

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
      'measured', measured, 'target_minutes', r.target_minutes, 'target_pct', r.target_pct, 'responsible', r.responsible, 'duty', alkhoyool_private.sr_duty(rule),
      'hours', r.hours, 'outside_rule', r.outside,
      'meets', CASE WHEN NOT measured OR one->>'pct_on_time' IS NULL THEN NULL ELSE (one->>'pct_on_time')::numeric >= r.target_pct END));
  END LOOP;
  RETURN out;
END $$;

-- ================================================================ seeds: role blocks and the four standards
-- Roles without any block get the owner's defaults (Customer service Sun–Thu
-- 08–16 with the four customer-facing duties; Agent every day 16–22 with all
-- five). Blocks the owner already has keep their days and hours (their duties
-- come from the coverage, above).
DO $roles$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); cs uuid; ag uuid;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  SELECT id INTO cs FROM public.alk_workspace_roles WHERE workspace_id = ws AND key = 'customer_service';
  SELECT id INTO ag FROM public.alk_workspace_roles WHERE workspace_id = ws AND key = 'agent';
  IF cs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_role_schedules WHERE role_id = cs) THEN
    INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort, duties)
    VALUES (ws, cs, ARRAY[0,1,2,3,4]::smallint[], '08:00', '16:00', 1, ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks']);
  END IF;
  IF ag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.alk_role_schedules WHERE role_id = ag) THEN
    INSERT INTO public.alk_role_schedules(workspace_id, role_id, days, start_time, end_time, sort, duties)
    VALUES (ws, ag, ARRAY[0,1,2,3,4,5,6]::smallint[], '16:00', '22:00', 2, ARRAY['whatsapp_replies','inbound_calls','new_lead_calls','missed_call_callbacks','own_followups']);
  END IF;
END $roles$;

-- The four standards (sales and customer service as one team): shared hours
-- Sun–Thu 08:00–22:00, Fri–Sat 16:00–22:00, 95 %, each pointing to its duty.
-- Live rows are edited in place (the ManyChat signal, apology, official
-- numbers and on/off switches are kept); a version row records the change.
DO $standards$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); hours jsonb := '[{"days":[0,1,2,3,4],"start":"08:00","end":"22:00"},{"days":[5,6],"start":"16:00","end":"22:00"}]';
  s record; n jsonb; spec jsonb; x record;
  specs jsonb := $spec${
    "inbound_call_answer": {"key":"inbound_calls_answered","label_en":"Inbound calls answered by a person (9200)","label_ar":"الرد على المكالمات الواردة من شخص (9200)","sort":1,
      "responsible":"duty:inbound_calls","clock_start":"call_arrival","outside":{"mode":"not_measured"}},
    "missed_call_callback": {"key":"missed_call_callback","label_en":"Missed calls called back within 5 minutes","label_ar":"معاودة الاتصال بالمكالمات الفائتة خلال 5 دقائق","sort":2,
      "target_minutes":5,"responsible":"duty:missed_call_callbacks","clock_start":"missed_call","outside":{"mode":"window","not_before":"12:00","due_by":"13:00","after_open_minutes":5},
      "apology":{"enabled":true,"template_key":"missed_call_apology","message_ar":"نعتذر عن عدم الرد على اتصالك، سنعاود الاتصال بك في أقرب وقت. — الخيول العربية","message_en":"Sorry we missed your call — we will call you back shortly. Alkhoyool"}},
    "message_reply": {"key":"official_whatsapp_reply","label_en":"Official WhatsApp: a person replies within 5 minutes","label_ar":"واتساب الرسمي: رد شخص خلال 5 دقائق","sort":3,
      "target_minutes":5,"responsible":"duty:whatsapp_replies","clock_start":"salesperson_requested",
      "clock_signal":{"kind":"tag","value":"","event_type":"tag_added","human_session_hours":24},"outside":{"mode":"next_open","after_open_minutes":15}},
    "new_lead_first_call": {"key":"new_lead_first_call","label_en":"New leads (ads and broadcast replies) called within 5 minutes","label_ar":"الاتصال بالعملاء الجدد (الإعلانات وردود البث) خلال 5 دقائق","sort":4,
      "target_minutes":5,"responsible":"duty:new_lead_calls","clock_start":"lead_arrival","outside":{"mode":"window","not_before":"12:00","due_by":"13:00","after_open_minutes":5},
      "lead_markers":{"ad_sources":["campaign","lead_form","whatsapp_ad"],"ad_fields":true,"ad":[],"broadcast":[],"window_hours":24}}
  }$spec$::jsonb;
BEGIN
  IF ws IS NULL THEN RETURN; END IF;
  FOR x IN SELECT key AS what, value AS spec FROM jsonb_each(specs) LOOP
    spec := x.spec;
    IF EXISTS (SELECT 1 FROM public.alk_service_rules r WHERE r.workspace_id = ws AND r.what = x.what) THEN
      FOR s IN SELECT * FROM public.alk_service_rules r WHERE r.workspace_id = ws AND r.what = x.what LOOP
        n := alkhoyool_private.sr_normalize(ws, (to_jsonb(s) - 'lead_markers') || jsonb_build_object('label_en', spec->>'label_en', 'label_ar', spec->>'label_ar',
          'hours', hours, 'target_pct', 95, 'responsible', spec->>'responsible', 'sort', (spec->>'sort')::int)
          || CASE WHEN spec ? 'target_minutes' THEN jsonb_build_object('target_minutes', (spec->>'target_minutes')::int) ELSE '{}'::jsonb END
          || CASE WHEN x.what = 'new_lead_first_call' THEN jsonb_build_object('lead_markers', CASE WHEN s.lead_markers = '{}'::jsonb THEN spec->'lead_markers' ELSE s.lead_markers END) ELSE '{}'::jsonb END);
        UPDATE public.alk_service_rules SET label_en = n->>'label_en', label_ar = n->>'label_ar', hours = n->'hours', target_minutes = (n->>'target_minutes')::int,
          target_pct = (n->>'target_pct')::int, responsible = n->>'responsible', lead_markers = n->'lead_markers', sort = (n->>'sort')::int, updated_at = now()
         WHERE id = s.id;
      END LOOP;
    ELSE
      n := alkhoyool_private.sr_normalize(ws, (spec - 'sort') || jsonb_build_object('what', x.what, 'hours', hours, 'target_pct', 95, 'sort', (spec->>'sort')::int));
      INSERT INTO public.alk_service_rules(workspace_id, key, label_en, label_ar, what, channel, lines, official_numbers, hours, target_minutes, target_pct,
        responsible, clock_start, clock_signal, done_by, outside, apology, lead_markers, enabled, sort)
      VALUES (ws, n->>'key', n->>'label_en', n->>'label_ar', n->>'what', n->>'channel', n->>'lines', '{}', n->'hours', (n->>'target_minutes')::int, (n->>'target_pct')::int,
        n->>'responsible', n->>'clock_start', n->'clock_signal', n->>'done_by', n->'outside', n->'apology', n->'lead_markers', true, (n->>'sort')::int);
    END IF;
  END LOOP;
  PERFORM alkhoyool_private.sr_snapshot(ws, NULL, 'Duty roster standards: Sun–Thu 08–22, Fri–Sat 16–22, 95 %, each rule points to its duty (migration 20261010200200)');
END $standards$;

-- ================================================================ grants
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'alkhoyool_private.duty_keys()', 'alkhoyool_private.inbound_duties()', 'alkhoyool_private.duty_for_what(text)', 'alkhoyool_private.sr_duty(jsonb)',
    'alkhoyool_private.ws_roster(uuid,timestamptz,timestamptz,uuid)', 'alkhoyool_private.duty_holders(uuid,text,timestamptz)',
    'alkhoyool_private.duty_load(uuid,uuid,text,uuid)', 'alkhoyool_private.duty_route(uuid,text,uuid,timestamptz,uuid)',
    'alkhoyool_private.duty_next_start(uuid,text,timestamptz)', 'alkhoyool_private.duty_route_at(uuid,text,uuid,timestamptz,uuid)',
    'alkhoyool_private.sr_markers_normalize(text,jsonb,text)', 'alkhoyool_private.duty_notify_obligation(uuid,uuid,uuid,timestamptz)',
    'alkhoyool_private.lead_event_hit(jsonb,public.alkhoyool_manychat_items)', 'alkhoyool_private.lead_profile_hit(jsonb,jsonb)',
    'alkhoyool_private.lead_kind(uuid,jsonb,uuid,timestamptz)', 'alkhoyool_private.duty_assign_task(uuid,text,timestamptz)',
    'alkhoyool_private.lead_call_task(uuid,jsonb,uuid,timestamptz,text,text,text)', 'alkhoyool_private.lead_mark_apply(uuid,jsonb,uuid)',
    'alkhoyool_private.lead_mark_event(public.alkhoyool_manychat_items)', 'alkhoyool_private.lead_mark_message(public.alkhoyool_manychat_items)',
    'alkhoyool_private.capture_imported_calls(timestamptz)', 'alkhoyool_private.duty_tick(timestamptz)',
    'alkhoyool_private.duty_now(uuid,timestamptz)', 'alkhoyool_private.duty_gaps(uuid,timestamptz,timestamptz)',
    'alkhoyool_private.schedule_duties(jsonb,boolean)', 'public.alk_my_duty(timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- Like ws_duty: callable by signed-in people (other definer functions use them).
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.duty_keys()', 'alkhoyool_private.inbound_duties()', 'alkhoyool_private.ws_roster(uuid,timestamptz,timestamptz,uuid)',
    'alkhoyool_private.duty_holders(uuid,text,timestamptz)', 'public.alk_my_duty(timestamptz)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['alkhoyool_private.ws_roster(uuid,timestamptz,timestamptz,uuid)', 'alkhoyool_private.duty_holders(uuid,text,timestamptz)',
    'alkhoyool_private.duty_tick(timestamptz)', 'alkhoyool_private.duty_now(uuid,timestamptz)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;
