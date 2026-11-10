-- HR, the checked functions (docs/hr.md; tables in *_hr_workspace.sql).
--
-- Every browser call goes through one of these. Each checks its own HR key (scoped own / team /
-- all where it decides how many people someone sees), refuses with a stable code before the colon
-- (WS4xx; src/lib/hr/errors.ts words them) and writes app_hr_log. The leave arithmetic lives here:
-- the days a request counts, its default end, the annual balance and the sick-pay tiers.
--
-- Handoffs: HR sends hr_access (to Team & Access) and hr_terms_review (to Legal) from its own
-- functions, never from a records save. Holders of Team & Access's receiving key answer hr_access
-- through app_hr_access_answer; Legal answers hr_terms_review with its own functions and reads the
-- terms through app_hr_terms_for_review. Approved leave of an employee linked to a sign-in is
-- written to the absences Sales already keeps (app_member_absences), and removed when it is
-- cancelled, so Sales routing skips them; no second absence list is kept.
--
-- Additive: new functions only.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- small helpers
CREATE FUNCTION app_private.hr_check_version(p_current integer, p_expected integer) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_expected IS NOT NULL AND p_expected <> p_current THEN
    RAISE EXCEPTION 'version_conflict: someone changed this since you opened it' USING ERRCODE = 'WS409';
  END IF;
END $$;

CREATE FUNCTION app_private.hr_employee(p_id uuid) RETURNS public.app_hr_employees
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE e public.app_hr_employees;
BEGIN
  SELECT * INTO e FROM public.app_hr_employees WHERE id = p_id;
  IF e.id IS NULL THEN RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404'; END IF;
  RETURN e;
END $$;

CREATE FUNCTION app_private.hr_brief(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', e.id, 'employee_number', e.employee_number,
    'name', app_private.hr_name(e), 'name_ar', e.name_ar, 'name_en', e.name_en, 'status', e.status)
    FROM public.app_hr_employees e WHERE e.id = p_id) END $$;

-- Is this employee the signed-in person?
CREATE FUNCTION app_private.hr_is_me(p_employee uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_employee IS NOT NULL AND p_employee IN (SELECT app_private.hr_my_employee_ids()) $$;

CREATE FUNCTION app_private.hr_project_name(p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(r.data->>'project_name', r.data->>'name', r.data->>'title') FROM public.records r WHERE r.id = p_id $$;

CREATE FUNCTION app_private.hr_lock(p_what text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('app-hr:' || p_what, 0)) $$;

-- ---------------------------------------------------------------- days, holidays and balances
-- Founding Day and National Day every year (a setting), and the dated holidays HR enters.
CREATE FUNCTION app_private.hr_holiday_dates(p_from date, p_to date) RETURNS SETOF date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH s AS (SELECT app_private.hr_settings() v)
  SELECT DISTINCT x.d FROM (
    SELECT make_date(y, f.m, f.dd) d FROM s, generate_series(extract(year FROM p_from)::int, extract(year FROM p_to)::int) y,
      (VALUES (2, 22), (9, 23)) f(m, dd)
     WHERE coalesce((s.v->>'fixed_holidays')::boolean, true)
    UNION ALL
    SELECT g::date FROM s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.v->'holidays') = 'array' THEN s.v->'holidays' ELSE '[]'::jsonb END) h,
      generate_series(app_private.hr_date(h->>'from')::timestamp, coalesce(app_private.hr_date(h->>'to'), app_private.hr_date(h->>'from'))::timestamp, interval '1 day') g
     WHERE app_private.hr_date(h->>'from') IS NOT NULL) x
  WHERE x.d BETWEEN p_from AND p_to $$;

-- The days a leave of this type counts between two dates, in order. Calendar counting counts every
-- day; working counting skips the weekly rest days. Public holidays inside annual leave extend it
-- (they are not counted), and are never working days.
CREATE FUNCTION app_private.hr_counted_dates(p_type text, p_from date, p_to date) RETURNS SETOF date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH t AS (SELECT * FROM public.app_hr_leave_types WHERE key = p_type),
       wk AS (SELECT coalesce(array_agg(x::int), '{}'::int[]) w FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(app_private.hr_settings()->'weekend') = 'array' THEN app_private.hr_settings()->'weekend' ELSE '[]'::jsonb END) x),
       hol AS (SELECT array_agg(h) a FROM app_private.hr_holiday_dates(p_from, p_to) h)
  SELECT d::date FROM t, wk, hol, generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
   WHERE (t.counting = 'calendar' OR NOT (extract(isodow FROM d)::int = ANY (wk.w)))
     AND NOT ((t.balance OR t.counting = 'working') AND d::date = ANY (coalesce(hol.a, '{}'::date[])))
   ORDER BY d $$;

CREATE FUNCTION app_private.hr_count_days(p_type text, p_from date, p_to date) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT count(*)::int FROM app_private.hr_counted_dates(p_type, p_from, p_to) $$;

-- The policy's end for a leave starting on a day: months, then days (4 months and 10 days ends on
-- the day before the 10th day after four months). Annual leave and leaves with no length end the
-- day they start unless the request says otherwise.
CREATE FUNCTION app_private.hr_default_end(p_type text, p_start date) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_hr_leave_types; d date; n integer := 0; guard integer := 0;
BEGIN
  SELECT * INTO t FROM public.app_hr_leave_types WHERE key = p_type;
  IF t.key IS NULL OR p_start IS NULL THEN RETURN NULL; END IF;
  IF t.balance OR (t.length_months = 0 AND t.length_days = 0) THEN RETURN p_start; END IF;
  IF t.length_months > 0 THEN RETURN (p_start + make_interval(months => t.length_months))::date + t.length_days - 1; END IF;
  IF t.counting = 'calendar' THEN RETURN p_start + t.length_days - 1; END IF;
  d := p_start - 1;
  WHILE n < t.length_days AND guard < 800 LOOP
    d := d + 1; guard := guard + 1;
    IF EXISTS (SELECT 1 FROM app_private.hr_counted_dates(p_type, d, d)) THEN n := n + 1; END IF;
  END LOOP;
  RETURN d;
END $$;

-- Continuous service starts on the record's service start, else the first employment period.
CREATE FUNCTION app_private.hr_service_start(p_employee uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT e.service_start FROM public.app_hr_employees e WHERE e.id = p_employee),
                  (SELECT min(p.starts_on) FROM public.app_hr_employment_periods p WHERE p.employee_id = p_employee)) $$;

-- The leave year a day falls in: from each person's start date (the default) or the calendar year.
CREATE FUNCTION app_private.hr_leave_year_start(p_employee uuid, p_day date) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ss date := app_private.hr_service_start(p_employee); y integer;
BEGIN
  IF coalesce(app_private.hr_settings()->>'leave_year', 'hire_date') = 'calendar' OR ss IS NULL OR p_day < ss THEN
    RETURN make_date(extract(year FROM p_day)::int, 1, 1);
  END IF;
  y := extract(year FROM age(p_day, ss))::int;
  RETURN (ss + make_interval(years => y))::date;
END $$;

-- Annual leave earned for a leave year: 21 days, 30 once five continuous years are complete.
CREATE FUNCTION app_private.hr_entitlement(p_employee uuid, p_year_start date) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_hr_leave_types; ss date := app_private.hr_service_start(p_employee);
BEGIN
  SELECT * INTO t FROM public.app_hr_leave_types WHERE key = 'annual';
  IF t.key IS NULL THEN RETURN 0; END IF;
  IF ss IS NOT NULL AND (t.rules->>'long_service_years') IS NOT NULL
     AND age(p_year_start, ss) >= make_interval(years => (t.rules->>'long_service_years')::int) THEN
    RETURN coalesce((t.rules->>'long_service_days')::int, t.length_days);
  END IF;
  RETURN t.length_days;
END $$;

CREATE FUNCTION app_private.hr_balance(p_employee uuid, p_year_start date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_entitlement(p_employee, p_year_start) + coalesce((SELECT sum(m.days) FROM public.app_hr_leave_movements m
    WHERE m.employee_id = p_employee AND m.type_key = 'annual' AND m.leave_year_start = p_year_start), 0) $$;

CREATE FUNCTION app_private.hr_balance_json(p_employee uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ys date := app_private.hr_leave_year_start(p_employee, p_day); bal numeric; pending numeric; adj numeric; used numeric;
BEGIN
  bal := app_private.hr_balance(p_employee, ys);
  SELECT coalesce(sum(m.days) FILTER (WHERE m.kind = 'adjustment'), 0), coalesce(-sum(m.days) FILTER (WHERE m.kind <> 'adjustment'), 0)
    INTO adj, used FROM public.app_hr_leave_movements m WHERE m.employee_id = p_employee AND m.type_key = 'annual' AND m.leave_year_start = ys;
  SELECT coalesce(sum(r.days), 0) INTO pending FROM public.app_hr_leave_requests r
   WHERE r.employee_id = p_employee AND r.type_key = 'annual' AND r.status = 'requested'
     AND app_private.hr_leave_year_start(p_employee, r.starts_on) = ys;
  RETURN jsonb_build_object('year_start', ys, 'year_end', (ys + interval '1 year')::date - 1,
    'entitlement', app_private.hr_entitlement(p_employee, ys), 'adjustments', adj, 'used', used,
    'balance', bal, 'pending', pending, 'available', bal - pending);
END $$;

-- Sick pay for a new sick leave: the tiers (30 full, 60 three quarters, 30 none) apply within a
-- year counted from the first sick day, so the days already taken in that year come first.
CREATE FUNCTION app_private.hr_sick_split(p_employee uuid, p_start date, p_days integer, p_exclude uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE anchor date; r record; used integer := 0; t jsonb; cap integer; tier integer; take integer; rest integer := p_days;
  v_out jsonb := '{"full": 0, "three_quarters": 0, "none": 0}'::jsonb; k text;
BEGIN
  FOR r IN SELECT x.starts_on, x.days FROM public.app_hr_leave_requests x
            WHERE x.employee_id = p_employee AND x.type_key = 'sick' AND x.status IN ('approved', 'validated')
              AND x.id IS DISTINCT FROM p_exclude AND x.starts_on < p_start ORDER BY x.starts_on LOOP
    IF anchor IS NULL OR r.starts_on >= anchor + 365 THEN anchor := r.starts_on; used := 0; END IF;
    used := used + r.days;
  END LOOP;
  IF anchor IS NULL OR p_start >= anchor + 365 THEN anchor := p_start; used := 0; END IF;
  FOR t IN SELECT * FROM jsonb_array_elements(coalesce((SELECT lt.rules->'tiers' FROM public.app_hr_leave_types lt WHERE lt.key = 'sick'), '[]'::jsonb)) LOOP
    tier := coalesce((t->>'days')::int, 0);
    k := CASE WHEN t->>'pay' IN ('full', 'three_quarters', 'none') THEN t->>'pay' ELSE 'none' END;
    cap := greatest(tier - used, 0);
    used := greatest(used - tier, 0);
    take := least(cap, rest);
    v_out := jsonb_set(v_out, ARRAY[k], to_jsonb((v_out->>k)::int + take));
    rest := rest - take;
  END LOOP;
  IF rest > 0 THEN v_out := jsonb_set(v_out, '{none}', to_jsonb((v_out->>'none')::int + rest)) || '{"beyond_tiers": true}'::jsonb; END IF;
  RETURN v_out || jsonb_build_object('window_start', anchor);
END $$;

-- Everything a leave request is checked against, in one place: dates, the days it counts, the
-- policy's rules and the balance. Hard rules refuse; the rest come back as warnings HR checks.
CREATE FUNCTION app_private.hr_leave_check(p_employee uuid, p_type text, p_start date, p_end date, p_event date, p_exclude uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_hr_leave_types; e public.app_hr_employees := app_private.hr_employee(p_employee);
  s date; f date; d integer; dflt date; w jsonb := '[]'::jsonb; split jsonb; bal jsonb; ss date; today date := app_private.gw_today();
BEGIN
  SELECT * INTO t FROM public.app_hr_leave_types WHERE key = p_type;
  IF t.key IS NULL OR NOT t.active THEN RAISE EXCEPTION 'leave_type_unknown: %', p_type USING ERRCODE = 'WS422'; END IF;
  IF e.status NOT IN ('active', 'leaving') THEN RAISE EXCEPTION 'employee_not_active: leave is for people who have started' USING ERRCODE = 'WS422'; END IF;
  IF coalesce((t.rules->>'event_required')::boolean, false) AND p_event IS NULL THEN
    RAISE EXCEPTION 'event_date_required: this leave counts from the date of the event' USING ERRCODE = 'WS422';
  END IF;
  s := coalesce(p_start, p_event);
  IF s IS NULL THEN RAISE EXCEPTION 'dates_invalid: a first day' USING ERRCODE = 'WS422'; END IF;
  dflt := app_private.hr_default_end(p_type, s);
  f := coalesce(p_end, dflt);
  IF f < s OR f - s > 365 THEN RAISE EXCEPTION 'dates_invalid: the last day is on or after the first, within a year' USING ERRCODE = 'WS422'; END IF;
  d := app_private.hr_count_days(p_type, s, f);
  IF d = 0 THEN RAISE EXCEPTION 'leave_no_days: every day in these dates is a rest day or a holiday' USING ERRCODE = 'WS422'; END IF;
  IF (t.rules->>'max_days') IS NOT NULL AND d > (t.rules->>'max_days')::int THEN
    RAISE EXCEPTION 'leave_too_long: at most % days', t.rules->>'max_days' USING ERRCODE = 'WS422';
  END IF;
  ss := app_private.hr_service_start(p_employee);
  IF (t.rules->>'min_service_days') IS NOT NULL AND (ss IS NULL OR s - ss < (t.rules->>'min_service_days')::int) THEN
    RAISE EXCEPTION 'leave_not_eligible: needs % days of continuous service', t.rules->>'min_service_days' USING ERRCODE = 'WS422';
  END IF;
  IF coalesce((t.rules->>'once')::boolean, false) AND EXISTS (SELECT 1 FROM public.app_hr_leave_requests r
       WHERE r.employee_id = p_employee AND r.type_key = p_type AND r.status IN ('approved', 'validated') AND r.id IS DISTINCT FROM p_exclude) THEN
    RAISE EXCEPTION 'leave_once_taken: this leave is given once' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_hr_leave_requests r WHERE r.employee_id = p_employee AND r.id IS DISTINCT FROM p_exclude
       AND r.status IN ('requested', 'approved', 'validated') AND r.starts_on <= f AND r.ends_on >= s) THEN
    RAISE EXCEPTION 'leave_overlaps: another leave covers some of these days' USING ERRCODE = 'WS409';
  END IF;
  IF NOT t.balance AND (t.length_months > 0 OR t.length_days > 0) AND f > dflt THEN w := w || '"longer_than_policy"'::jsonb; END IF;
  IF (t.rules->>'notice_days') IS NOT NULL AND s - today < (t.rules->>'notice_days')::int THEN w := w || '"notice_short"'::jsonb; END IF;
  IF (t.rules->>'window_days') IS NOT NULL AND p_event IS NOT NULL AND (s < p_event OR s > p_event + (t.rules->>'window_days')::int - 1) THEN
    w := w || '"outside_event_window"'::jsonb;
  END IF;
  IF (t.rules->>'before_event_max_days') IS NOT NULL AND p_event IS NOT NULL AND p_event - s > (t.rules->>'before_event_max_days')::int THEN
    w := w || '"early_start"'::jsonb;
  END IF;
  IF (t.rules->>'suspend_after_days') IS NOT NULL AND d > (t.rules->>'suspend_after_days')::int THEN w := w || '"contract_suspended"'::jsonb; END IF;
  IF coalesce((t.rules->>'proof_required')::boolean, false) THEN w := w || '"proof_needed"'::jsonb; END IF;
  IF t.balance THEN
    bal := app_private.hr_balance_json(p_employee, s);
    -- A request checked again (at approval) does not count its own waiting days against itself.
    IF d > (bal->>'available')::numeric + coalesce((SELECT r.days FROM public.app_hr_leave_requests r
         WHERE r.id = p_exclude AND r.status = 'requested' AND r.type_key = p_type
           AND app_private.hr_leave_year_start(p_employee, r.starts_on) = (bal->>'year_start')::date), 0) THEN
      w := w || '"balance_short"'::jsonb;
    END IF;
  END IF;
  split := CASE t.pay WHEN 'tiered' THEN app_private.hr_sick_split(p_employee, s, d, p_exclude)
                      WHEN 'none' THEN jsonb_build_object('none', d)
                      WHEN 'conditional' THEN jsonb_build_object('conditional', d)
                      ELSE jsonb_build_object('full', d) END;
  IF coalesce((split->>'beyond_tiers')::boolean, false) THEN w := w || '"sick_beyond_tiers"'::jsonb; END IF;
  RETURN jsonb_build_object('type', p_type, 'starts_on', s, 'ends_on', f, 'default_ends_on', dflt, 'days', d,
    'pay', t.pay, 'pay_split', split, 'warnings', w, 'balance', bal);
END $$;

-- ---------------------------------------------------------------- JSON
CREATE FUNCTION app_private.hr_employee_json(e public.app_hr_employees) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', e.id, 'employee_number', e.employee_number, 'name', app_private.hr_name(e),
    'name_ar', e.name_ar, 'name_en', e.name_en, 'employer', e.employer, 'job_title', e.job_title, 'department', e.department,
    'email', e.email, 'phone', e.phone, 'status', e.status, 'manager', app_private.hr_brief(e.manager_id),
    'has_sign_in', e.user_id IS NOT NULL, 'service_start', app_private.hr_service_start(e.id), 'version', e.version,
    'is_me', app_private.hr_is_me(e.id)) $$;

-- Does the reader see a leave in full (its type, reason, papers and pay)? The employee and HR's
-- checkers do; a line manager approves dates and sees only whether it draws from the annual balance.
CREATE FUNCTION app_private.hr_leave_full(r public.app_hr_leave_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_is_me(r.employee_id) OR app_private.hr_holds('hr.leave.validate') $$;

CREATE FUNCTION app_private.hr_leave_json(r public.app_hr_leave_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t public.app_hr_leave_types; v_full boolean := app_private.hr_leave_full(r); mine boolean := app_private.hr_is_me(r.employee_id);
  today date := app_private.gw_today(); v_out jsonb;
BEGIN
  SELECT * INTO t FROM public.app_hr_leave_types WHERE key = r.type_key;
  v_out := jsonb_build_object('id', r.id, 'employee', app_private.hr_brief(r.employee_id),
    'category', CASE WHEN t.balance THEN 'annual' ELSE 'other' END,
    'starts_on', r.starts_on, 'ends_on', r.ends_on, 'days', r.days, 'status', r.status,
    'requested_at', r.requested_at, 'approved_by', app_private.person_json(r.approved_by), 'approved_at', r.approved_at,
    'validated_by', app_private.person_json(r.validated_by), 'validated_at', r.validated_at,
    'closed_at', r.closed_at, 'version', r.version, 'full', v_full,
    'can', jsonb_build_object(
      'approve', r.status = 'requested' AND NOT mine AND app_private.hr_sees('hr.leave.approve', r.employee_id),
      'reject', NOT mine AND ((r.status = 'requested' AND app_private.hr_sees('hr.leave.approve', r.employee_id))
                OR (r.status IN ('requested', 'approved') AND app_private.hr_holds('hr.leave.validate'))),
      'validate', r.status = 'approved' AND NOT mine AND app_private.hr_holds('hr.leave.validate'),
      'cancel', (r.status IN ('requested', 'approved') AND mine AND r.starts_on > today)
                OR (r.status IN ('requested', 'approved', 'validated') AND NOT mine AND app_private.hr_holds('hr.leave.validate'))));
  IF v_full THEN
    v_out := v_out || jsonb_build_object('type_key', r.type_key, 'type_name_ar', t.name_ar, 'type_name_en', t.name_en, 'pay', t.pay,
      'pay_split', r.pay_split, 'event_date', r.event_date, 'reason', r.reason, 'warnings', r.warnings, 'close_reason', r.close_reason,
      'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'name', f.original_name) ORDER BY x.added_at)
        FROM public.app_hr_files x JOIN public.files f ON f.id = x.file_id
        WHERE x.entity = 'leave' AND x.entity_id = r.id AND x.removed_at IS NULL), '[]'::jsonb));
  END IF;
  RETURN v_out;
END $$;

-- What the caller's keys reach on HR's two handoff types, worked out once per call: each side's scope,
-- the caller's teams and whether the receiver is live. Lists, counts and checklists then test each
-- handoff with plain lookups (app_private.handoff_reached), as the groundwork's list does, never a
-- permission check per row (20261111140450). A key without scopes counts as 'all' (handoff_key_scope).
CREATE FUNCTION app_private.hr_handoff_reach() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH tr AS MATERIALIZED (
    SELECT t.key AS type, t.from_kind, t.to_kind, app_private.handoff_receiver_live(t.key) AS live,
           app_private.handoff_key_scope(t.from_kind, t.from_key) AS s_from,
           app_private.handoff_key_scope(t.to_kind, t.to_key) AS s_to,
           app_private.handoff_key_scope(t.from_kind, t.manual_key) AS s_manual
      FROM public.app_handoff_types t WHERE t.key IN ('hr_terms_review', 'hr_access'))
  SELECT jsonb_build_object('any', auth.uid() IS NULL OR app_private.is_system_owner(), 'owner', app_private.is_system_owner(),
    'me', app_private.app_user_id(),
    'types', coalesce((SELECT jsonb_object_agg(tr.type, jsonb_build_object('live', tr.live,
        'from', tr.s_from, 'to', tr.s_to, 'manual', tr.s_manual,
        'team_from', CASE WHEN 'team' IN (tr.s_from, tr.s_manual) THEN to_jsonb(app_private.handoff_team(tr.from_kind)) END,
        'team_to', CASE WHEN tr.s_to = 'team' THEN to_jsonb(app_private.handoff_team(tr.to_kind)) END)) FROM tr), '{}'::jsonb)) $$;

-- Whether one side's key ('from', 'to', 'manual') reaches a handoff, from that worked-out reach:
-- the answer app_private.handoff_side_reaches gives, without its permission lookups.
CREATE FUNCTION app_private.hr_reached(h public.app_handoffs, p_reach jsonb, p_side text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((p_reach->>'any')::boolean, false) OR app_private.handoff_reached(h, x.t->>p_side, (p_reach->>'me')::uuid,
    CASE WHEN x.t->>p_side = 'team'
         THEN ARRAY(SELECT jsonb_array_elements_text(x.t->(CASE p_side WHEN 'to' THEN 'team_to' ELSE 'team_from' END))::uuid) END)
  FROM (SELECT p_reach->'types'->h.type AS t) x $$;

-- What the reader may do with one of HR's handoffs, as the groundwork's handoff_json decides it:
-- record dated evidence (the evidence key, while the receiver is off, not its sender), withdraw it
-- (the sending key), answer it (the receiving key, not its sender unless a system owner).
CREATE FUNCTION app_private.hr_handoff_can(h public.app_handoffs, p_reach jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('receiver_on', x.live,
    'can_record_evidence', h.status IN ('open', 'accepted') AND NOT x.live AND app_private.hr_reached(h, p_reach, 'manual')
      AND h.opened_by IS DISTINCT FROM (p_reach->>'me')::uuid,
    'can_withdraw', h.status IN ('open', 'accepted') AND app_private.hr_reached(h, p_reach, 'from'),
    'can_answer', (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'workspace')) AND x.live
      AND app_private.hr_reached(h, p_reach, 'to')
      AND (coalesce((p_reach->>'owner')::boolean, false) OR h.opened_by IS DISTINCT FROM (p_reach->>'me')::uuid))
  FROM (SELECT coalesce((p_reach->'types'->h.type->>'live')::boolean, false) AS live) x $$;

-- The state of a checklist item. Linked items are done by what came back: Team & Access's 'done',
-- Legal's clearance of the newest terms version (or dated evidence), the receipt of the pay pack
-- that carries the leaver's last month. p_reach is the caller's reach worked out once per call
-- (app_private.hr_handoff_reach); without it, it is worked out here when the item has a handoff.
CREATE FUNCTION app_private.hr_task_state(t public.app_hr_case_tasks, p_reach jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_hr_cases; h public.app_handoffs; latest integer; done boolean := false; via text;
BEGIN
  IF t.status IN ('done', 'not_needed') OR t.link = 'none' THEN
    RETURN jsonb_build_object('status', t.status, 'done', t.status <> 'open', 'via', CASE WHEN t.link = 'none' THEN 'manual' ELSE 'stamped' END);
  END IF;
  SELECT * INTO c FROM public.app_hr_cases WHERE id = t.case_id;
  IF t.link = 'access' THEN
    SELECT * INTO h FROM public.app_handoffs WHERE id = t.handoff_id;
    done := h.id IS NOT NULL AND h.status = 'answered' AND (h.outcome = 'done' OR h.answered_mode = 'manual');
    via := 'team_access';
  ELSIF t.link = 'legal' THEN
    SELECT max(x.version) INTO latest FROM public.app_hr_terms x WHERE x.case_id = c.id;
    SELECT * INTO h FROM public.app_handoffs x WHERE x.type = 'hr_terms_review' AND x.source_table = 'app_hr_cases' AND x.source_id = c.id
     ORDER BY x.source_version DESC, x.opened_at DESC LIMIT 1;
    done := h.id IS NOT NULL AND h.source_version = latest AND h.status = 'answered'
        AND (h.outcome IN ('cleared', 'cleared_with_conditions') OR h.answered_mode = 'manual');
    via := 'legal';
  ELSIF t.link = 'final_pay' THEN
    done := EXISTS (SELECT 1 FROM public.app_hr_pay_packs p JOIN public.app_hr_pay_pack_rows rw ON rw.pack_id = p.id
      WHERE p.status = 'accepted' AND rw.employee_id = c.employee_id AND coalesce((rw.line->>'final')::boolean, false)
        AND c.target_date BETWEEN p.period_start AND (p.period_start + interval '1 month')::date - 1);
    via := 'pay_pack';
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN done THEN 'done' ELSE 'open' END, 'done', done, 'via', via,
    'handoff', CASE WHEN h.id IS NULL THEN NULL ELSE jsonb_build_object('id', h.id, 'type', h.type, 'status', h.status,
      'outcome', h.outcome, 'answer', h.answer, 'answered_mode', h.answered_mode, 'refusal_code', h.refusal_code, 'reason', h.reason,
      'source_version', h.source_version, 'closed_at', h.closed_at, 'closed_by', app_private.person_json(h.closed_by),
      'evidence_by', h.evidence_by, 'evidence_date', h.evidence_date, 'evidence_note', h.evidence_note, 'evidence_file_id', h.evidence_file_id)
      -- Acting follows the acting side's own key: evidence the evidence key, withdrawing the sending key.
      || (app_private.hr_handoff_can(h, coalesce(p_reach, app_private.hr_handoff_reach())) - 'can_answer') END);
END $$;

CREATE FUNCTION app_private.hr_task_json(t public.app_hr_case_tasks, p_reach jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'key', t.key, 'title_ar', t.title_ar, 'title_en', t.title_en, 'required', t.required,
    'needs_evidence', t.needs_evidence, 'link', t.link, 'owner', app_private.person_json(t.owner_user_id), 'due_on', t.due_on,
    'done_by', app_private.person_json(t.done_by), 'done_at', t.done_at, 'note', t.note, 'round', t.round, 'version', t.version,
    'mine', t.owner_user_id IS NOT NULL AND t.owner_user_id = app_private.hr_actor(),
    'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'name', f.original_name) ORDER BY x.added_at)
      FROM public.app_hr_files x JOIN public.files f ON f.id = x.file_id
      WHERE x.entity = 'task' AND x.entity_id = t.id AND x.removed_at IS NULL), '[]'::jsonb))
  || app_private.hr_task_state(t, p_reach) $$;

CREATE FUNCTION app_private.hr_job_json(j public.app_hr_jobs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', j.id, 'number', j.number, 'title_ar', j.title_ar, 'title_en', j.title_en,
    'title', coalesce(nullif(btrim(j.title_ar), ''), j.title_en), 'department', j.department,
    'project', CASE WHEN j.project_id IS NULL THEN NULL ELSE jsonb_build_object('id', j.project_id, 'name', app_private.hr_project_name(j.project_id)) END,
    'start_date', j.start_date, 'headcount', j.headcount, 'budget', to_char(j.budget, 'FM999999999990.00'), 'justification', j.justification,
    'status', j.status, 'requested_by', app_private.person_json(j.requested_by), 'submitted_at', j.submitted_at,
    'decided_by', app_private.person_json(j.decided_by), 'decided_at', j.decided_at, 'decision_note', j.decision_note,
    'filled', (SELECT count(*)::int FROM public.app_hr_employment_periods p WHERE p.job_id = j.id AND p.ends_on IS NULL),
    'joining', (SELECT count(*)::int FROM public.app_hr_cases c WHERE c.job_id = j.id AND c.kind = 'joining' AND c.status = 'open'),
    'version', j.version,
    'can', jsonb_build_object(
      'edit', j.status IN ('draft', 'rejected') AND (j.requested_by = app_private.hr_actor() OR app_private.hr_holds('hr.jobs.approve')),
      'submit', j.status IN ('draft', 'rejected') AND (j.requested_by = app_private.hr_actor() OR app_private.hr_holds('hr.jobs.approve')),
      'decide', j.status = 'submitted' AND app_private.hr_holds('hr.jobs.approve')
                AND (j.requested_by IS DISTINCT FROM app_private.hr_actor() OR app_private.is_system_owner()),
      'close', j.status IN ('draft', 'submitted', 'approved', 'rejected') AND (j.requested_by = app_private.hr_actor() OR app_private.hr_holds('hr.jobs.approve')))) $$;

CREATE FUNCTION app_private.hr_assignment_json(a public.app_hr_assignments) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', a.id, 'employee', app_private.hr_brief(a.employee_id),
    'project', CASE WHEN a.project_id IS NULL THEN NULL ELSE jsonb_build_object('id', a.project_id, 'name', app_private.hr_project_name(a.project_id)) END,
    'building', (SELECT jsonb_build_object('id', b.id, 'name', coalesce(nullif(btrim(b.name_ar), ''), b.name_en), 'name_en', b.name_en)
                   FROM public.app_pm_buildings b WHERE b.id = a.building_id),
    'role', a.role, 'from_date', a.from_date, 'to_date', a.to_date, 'status', a.status, 'note', a.note, 'end_reason', a.end_reason,
    'version', a.version) $$;

-- ---------------------------------------------------------------- settings
CREATE FUNCTION public.app_hr_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); s jsonb := app_private.hr_settings();
BEGIN
  -- What screens need to count days is for everyone in HR; the checklists are for whoever runs them.
  IF NOT (app_private.hr_holds('hr.settings') OR app_private.hr_holds('hr.cases.manage')) THEN
    s := jsonb_build_object('leave_year', s->'leave_year', 'weekend', s->'weekend', 'fixed_holidays', s->'fixed_holidays', 'holidays', s->'holidays');
  END IF;
  RETURN s || jsonb_build_object('enabled', app_private.workspace_on('hr'),
    'switch', (SELECT jsonb_build_object('reason', w.reason, 'changed_at', w.changed_at, 'changed_by', app_private.person_json(w.changed_by))
                 FROM public.app_workspace_switches w WHERE w.kind = 'hr'),
    'can', jsonb_build_object('edit', app_private.hr_holds('hr.settings'), 'policies', app_private.hr_holds('hr.leave.policies')));
END $$;

CREATE FUNCTION app_private.hr_tasks_template_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_typeof(p) = 'array' AND jsonb_array_length(p) <= 40 AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p) x
     WHERE jsonb_typeof(x) <> 'object' OR coalesce(x->>'key', '') !~ '^[a-z][a-z0-9_]{1,40}$'
        OR x->>'key' IN ('access', 'legal', 'final_pay')
        OR char_length(coalesce(btrim(x->>'title_ar'), '')) NOT BETWEEN 1 AND 160
        OR char_length(coalesce(btrim(x->>'title_en'), '')) NOT BETWEEN 1 AND 160)
    AND (SELECT count(DISTINCT x->>'key') FROM jsonb_array_elements(p) x) = jsonb_array_length(p) $$;

CREATE FUNCTION public.app_hr_settings_save(p_settings jsonb, p_enabled boolean DEFAULT NULL, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.settings'); s jsonb := coalesce(p_settings, '{}'::jsonb); keep jsonb := '{}'::jsonb; k text;
BEGIN
  IF jsonb_typeof(s) <> 'object' THEN RAISE EXCEPTION 'invalid_field: settings' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(s) LOOP
    IF k NOT IN ('leave_year', 'weekend', 'fixed_holidays', 'holidays', 'joining_tasks', 'leaving_tasks', 'change_tasks') THEN CONTINUE; END IF;
    IF k = 'leave_year' AND s->>k NOT IN ('hire_date', 'calendar') THEN RAISE EXCEPTION 'invalid_field: leave_year' USING ERRCODE = 'WS422'; END IF;
    IF k = 'weekend' AND (jsonb_typeof(s->k) <> 'array' OR jsonb_array_length(s->k) > 3 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(s->k) x WHERE jsonb_typeof(x) <> 'number' OR (x::text)::int NOT BETWEEN 1 AND 7)) THEN
      RAISE EXCEPTION 'invalid_field: weekend' USING ERRCODE = 'WS422';
    END IF;
    IF k = 'fixed_holidays' AND jsonb_typeof(s->k) <> 'boolean' THEN RAISE EXCEPTION 'invalid_field: fixed_holidays' USING ERRCODE = 'WS422'; END IF;
    IF k = 'holidays' AND (jsonb_typeof(s->k) <> 'array' OR jsonb_array_length(s->k) > 60 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(s->k) x WHERE app_private.hr_date(x->>'from') IS NULL
            OR coalesce(app_private.hr_date(x->>'to'), app_private.hr_date(x->>'from')) < app_private.hr_date(x->>'from')
            OR coalesce(app_private.hr_date(x->>'to'), app_private.hr_date(x->>'from')) - app_private.hr_date(x->>'from') > 14
            OR char_length(coalesce(btrim(x->>'name_ar'), '')) NOT BETWEEN 1 AND 80
            OR char_length(coalesce(btrim(x->>'name_en'), '')) NOT BETWEEN 1 AND 80)) THEN
      RAISE EXCEPTION 'invalid_field: holidays' USING ERRCODE = 'WS422';
    END IF;
    IF k LIKE '%_tasks' AND NOT app_private.hr_tasks_template_valid(s->k) THEN RAISE EXCEPTION 'invalid_field: %', k USING ERRCODE = 'WS422'; END IF;
    keep := keep || jsonb_build_object(k, s->k);
  END LOOP;
  UPDATE public.app_workspaces SET settings = jsonb_set(settings, '{hr}', coalesce(settings->'hr', '{}'::jsonb) || keep), updated_at = now()
   WHERE kind = 'hr';
  IF keep <> '{}'::jsonb THEN
    PERFORM app_private.hr_log('settings', NULL, 'settings_saved', NULL, jsonb_build_object('keys', (SELECT jsonb_agg(x) FROM jsonb_object_keys(keep) x)));
  END IF;
  IF p_enabled IS NOT NULL AND p_enabled IS DISTINCT FROM app_private.workspace_on('hr') THEN
    PERFORM app_private.workspace_enabled_set('hr', p_enabled, p_reason);
    PERFORM app_private.hr_log('settings', NULL, CASE WHEN p_enabled THEN 'switched_on' ELSE 'switched_off' END, NULL, '{}'::jsonb, p_reason);
  END IF;
  RETURN public.app_hr_settings();
END $$;

CREATE FUNCTION public.app_hr_leave_types() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(t) - 'updated_by' || jsonb_build_object('updated_by', app_private.person_json(t.updated_by)) ORDER BY t.sort, t.key)
    FROM public.app_hr_leave_types t), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_hr_leave_type_save(p_key text, p_version integer, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.leave.policies'); t public.app_hr_leave_types; f jsonb := coalesce(p_fields, '{}'::jsonb);
  changed jsonb;
BEGIN
  PERFORM app_private.hr_require_on();
  SELECT * INTO t FROM public.app_hr_leave_types WHERE key = p_key FOR UPDATE;
  IF t.key IS NULL THEN RAISE EXCEPTION 'not_found: leave type' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.hr_check_version(t.version, p_version);
  IF f ? 'counting' AND f->>'counting' NOT IN ('calendar', 'working') THEN RAISE EXCEPTION 'invalid_field: counting' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'pay' AND f->>'pay' NOT IN ('full', 'tiered', 'none', 'conditional') THEN RAISE EXCEPTION 'invalid_field: pay' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'rules' AND jsonb_typeof(f->'rules') <> 'object' THEN RAISE EXCEPTION 'invalid_field: rules' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'length_months' AND coalesce(app_private.hr_num(f->>'length_months'), -1) NOT BETWEEN 0 AND 12 THEN RAISE EXCEPTION 'invalid_field: length_months' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'length_days' AND coalesce(app_private.hr_num(f->>'length_days'), -1) NOT BETWEEN 0 AND 366 THEN RAISE EXCEPTION 'invalid_field: length_days' USING ERRCODE = 'WS422'; END IF;
  changed := (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(f) k
               WHERE k IN ('name_ar', 'name_en', 'length_months', 'length_days', 'pay', 'counting', 'rules', 'conditions_ar', 'conditions_en', 'article', 'active'));
  UPDATE public.app_hr_leave_types SET
    name_ar = coalesce(app_private.hr_text(f->>'name_ar', 120), name_ar), name_en = coalesce(app_private.hr_text(f->>'name_en', 120), name_en),
    length_months = CASE WHEN f ? 'length_months' THEN app_private.hr_num(f->>'length_months')::int ELSE length_months END,
    length_days = CASE WHEN f ? 'length_days' THEN app_private.hr_num(f->>'length_days')::int ELSE length_days END,
    pay = coalesce(f->>'pay', pay), counting = coalesce(f->>'counting', counting),
    rules = CASE WHEN f ? 'rules' THEN f->'rules' ELSE rules END,
    conditions_ar = CASE WHEN f ? 'conditions_ar' THEN app_private.hr_text(f->>'conditions_ar', 600) ELSE conditions_ar END,
    conditions_en = CASE WHEN f ? 'conditions_en' THEN app_private.hr_text(f->>'conditions_en', 600) ELSE conditions_en END,
    article = coalesce(app_private.hr_text(f->>'article', 80), article),
    active = CASE WHEN f ? 'active' THEN (f->>'active')::boolean ELSE active END,
    version = version + 1, updated_by = me, updated_at = now()
   WHERE key = p_key RETURNING * INTO t;
  -- The policy keeps its earlier values in the history.
  PERFORM app_private.hr_log('leave_type', NULL, 'policy_changed', NULL, jsonb_build_object('key', p_key, 'fields', changed,
    'now', to_jsonb(t) - 'updated_by' - 'updated_at'));
  RETURN to_jsonb(t);
END $$;

-- ---------------------------------------------------------------- people
CREATE FUNCTION public.app_hr_people(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.people.view'); f jsonb := coalesce(p_filters, '{}'::jsonb);
  q text := lower(app_private.hr_text(f->>'q', 80)); st text := app_private.hr_text(f->>'status', 20);
BEGIN
  RETURN jsonb_build_object('people', coalesce((SELECT jsonb_agg(app_private.hr_employee_json(e) ORDER BY upper(e.employee_number))
      FROM public.app_hr_employees e
     WHERE app_private.hr_sees('hr.people.view', e.id)
       AND (st IS NULL OR e.status = st) AND (st IS NOT NULL OR e.status <> 'left' OR coalesce((f->>'include_left')::boolean, false))
       AND (q IS NULL OR lower(concat_ws(' ', e.employee_number, e.name_ar, e.name_en, e.job_title, e.department, e.email, e.phone)) LIKE '%' || q || '%')), '[]'::jsonb),
    'can', jsonb_build_object('manage', app_private.hr_holds('hr.people.manage'), 'sensitive', app_private.hr_holds('hr.people.sensitive'),
      'cases', app_private.hr_holds('hr.cases.manage')));
END $$;

CREATE FUNCTION public.app_hr_person(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); e public.app_hr_employees; s public.app_hr_sensitive; v_out jsonb;
  sens boolean := app_private.hr_holds('hr.people.sensitive'); health boolean := app_private.hr_holds('hr.people.health');
  mine boolean;
BEGIN
  SELECT * INTO e FROM public.app_hr_employees WHERE id = p_id;
  -- Whoever may not see the person learns nothing, not even that the record exists.
  IF e.id IS NULL OR NOT (app_private.hr_sees('hr.people.view', e.id) OR app_private.hr_holds('hr.people.manage') OR sens) THEN
    RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404';
  END IF;
  mine := app_private.hr_is_me(e.id);
  v_out := app_private.hr_employee_json(e) || jsonb_build_object(
    'notes', CASE WHEN app_private.hr_holds('hr.people.manage') THEN e.notes END,
    'sign_in', CASE WHEN app_private.hr_holds('hr.people.manage') THEN app_private.person_json(e.user_id) END,
    'periods', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'starts_on', p.starts_on, 'ends_on', p.ends_on, 'employer', p.employer,
        'contract_type', p.contract_type, 'job', (SELECT jsonb_build_object('id', j.id, 'number', j.number, 'title', coalesce(j.title_ar, j.title_en)) FROM public.app_hr_jobs j WHERE j.id = p.job_id))
        ORDER BY p.starts_on) FROM public.app_hr_employment_periods p WHERE p.employee_id = e.id), '[]'::jsonb),
    'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date DESC)
        FROM public.app_hr_assignments a WHERE a.employee_id = e.id AND a.status <> 'cancelled'), '[]'::jsonb),
    'leave', coalesce((SELECT jsonb_agg(app_private.hr_leave_json(r) ORDER BY r.starts_on DESC) FROM (
        SELECT * FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id ORDER BY r.starts_on DESC LIMIT 40) r), '[]'::jsonb),
    'balance', CASE WHEN e.status IN ('active', 'leaving') THEN app_private.hr_balance_json(e.id, app_private.gw_today()) END,
    'cases', CASE WHEN app_private.hr_holds('hr.cases.manage') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind,
        'status', c.status, 'target_date', c.target_date) ORDER BY c.created_at DESC) FROM public.app_hr_cases c WHERE c.employee_id = e.id), '[]'::jsonb) END,
    -- Only the kinds of file the reader may open are listed at all.
    'files', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'kind', x.kind, 'name', f.original_name,
        'added_at', x.added_at, 'added_by', app_private.person_json(x.added_by)) ORDER BY x.added_at DESC)
        FROM public.app_hr_files x JOIN public.files f ON f.id = x.file_id
       WHERE x.entity = 'employee' AND x.entity_id = e.id AND x.removed_at IS NULL
         AND CASE x.kind WHEN 'health' THEN health ELSE sens END), '[]'::jsonb),
    'can', jsonb_build_object('edit', app_private.hr_holds('hr.people.manage'), 'sensitive', sens, 'health', health,
      'cases', app_private.hr_holds('hr.cases.manage'), 'assign', app_private.hr_holds('hr.assignments.manage'),
      'leave_for', app_private.hr_holds('hr.leave.validate') AND NOT mine, 'history', app_private.hr_holds('hr.history.view')),
    'owners_open_files', true);
  IF sens THEN
    SELECT * INTO s FROM public.app_hr_sensitive WHERE employee_id = e.id;
    v_out := v_out || jsonb_build_object('sensitive', jsonb_build_object('basic_salary', to_char(s.basic_salary, 'FM999999999990.00'),
      'allowances', coalesce(s.allowances, '[]'::jsonb), 'bank_name', s.bank_name, 'iban', s.iban, 'id_type', s.id_type,
      'id_number', s.id_number, 'id_expiry', s.id_expiry, 'nationality', s.nationality, 'version', coalesce(s.version, 0),
      'terms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'version', t.version, 'case_id', t.case_id, 'file_id', t.file_id,
          'effective_from', t.effective_from, 'summary_ar', t.summary_ar, 'summary_en', t.summary_en, 'created_at', t.created_at) ORDER BY t.version DESC)
        FROM public.app_hr_terms t WHERE t.employee_id = e.id), '[]'::jsonb)));
  END IF;
  RETURN v_out;
END $$;

-- Adds or edits an employee record. A record never creates a sign-in; linking one grants nothing.
-- An add with the same request key, or the same employee number and names, returns the first one.
CREATE FUNCTION public.app_hr_person_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.people.manage'); f jsonb := coalesce(p_fields, '{}'::jsonb); e public.app_hr_employees;
  num text := upper(app_private.hr_text(f->>'employee_number', 30)); ar text := app_private.hr_text(f->>'name_ar', 160);
  en text := app_private.hr_text(f->>'name_en', 160); mgr uuid := app_private.hr_uuid(f->>'manager_id'); usr uuid := app_private.hr_uuid(f->>'user_id');
  rk text := app_private.hr_text(p_request_key, 80); starts date := app_private.hr_date(f->>'starts_on'); ph text;
  changed jsonb;
BEGIN
  PERFORM app_private.hr_require_on();
  IF f ? 'phone' THEN ph := nullif(regexp_replace(coalesce(f->>'phone', ''), '\D', '', 'g'), ''); END IF;
  IF ph IS NOT NULL AND ph !~ '^[0-9]{8,16}$' THEN RAISE EXCEPTION 'invalid_field: phone' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'manager_id' AND f->>'manager_id' IS NOT NULL AND mgr IS NULL THEN RAISE EXCEPTION 'manager_invalid: not an employee' USING ERRCODE = 'WS422'; END IF;
  IF mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_hr_employees WHERE id = mgr AND status <> 'left') THEN
    RAISE EXCEPTION 'manager_invalid: not an employee' USING ERRCODE = 'WS422';
  END IF;
  IF usr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = usr) THEN RAISE EXCEPTION 'invalid_field: user_id' USING ERRCODE = 'WS422'; END IF;
  IF p_id IS NULL THEN
    IF rk IS NOT NULL THEN
      SELECT * INTO e FROM public.app_hr_employees WHERE created_by = me AND request_key = rk;
      IF e.id IS NOT NULL THEN RETURN public.app_hr_person(e.id) || jsonb_build_object('repeated', true); END IF;
    END IF;
    IF num IS NULL OR num !~ '^[A-Z0-9][A-Z0-9-]{0,29}$' THEN RAISE EXCEPTION 'invalid_field: employee_number' USING ERRCODE = 'WS422'; END IF;
    IF ar IS NULL AND en IS NULL THEN RAISE EXCEPTION 'name_required: a name in Arabic or English' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.hr_lock('employee-number:' || num);
    SELECT * INTO e FROM public.app_hr_employees WHERE upper(employee_number) = num;
    IF e.id IS NOT NULL THEN
      -- Saving the same person twice is one person.
      IF e.name_ar IS NOT DISTINCT FROM ar AND e.name_en IS NOT DISTINCT FROM en THEN
        RETURN public.app_hr_person(e.id) || jsonb_build_object('repeated', true);
      END IF;
      RAISE EXCEPTION 'employee_number_taken: % belongs to another employee', num USING ERRCODE = 'WS409';
    END IF;
    IF usr IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_hr_employees WHERE user_id = usr) THEN
      RAISE EXCEPTION 'login_taken: this sign-in is linked to another employee' USING ERRCODE = 'WS409';
    END IF;
    IF coalesce(f->>'status', 'joining') NOT IN ('joining', 'active') OR (f->>'status' = 'active' AND starts IS NULL) THEN
      RAISE EXCEPTION 'invalid_field: an existing employee needs the day they started' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_hr_employees(employee_number, name_ar, name_en, employer, job_title, department, email, phone, status,
      manager_id, user_id, service_start, notes, request_key, created_by, updated_by)
    VALUES (num, ar, en, app_private.hr_text(f->>'employer', 160), app_private.hr_text(f->>'job_title', 120), app_private.hr_text(f->>'department', 120),
      app_private.hr_text(f->>'email', 200), ph, coalesce(f->>'status', 'joining'), mgr, usr,
      coalesce(app_private.hr_date(f->>'service_start'), starts), app_private.hr_text(f->>'notes', 2000), rk, me, me)
    RETURNING * INTO e;
    -- Someone already working when HR starts keeping records: their period starts on that day.
    IF e.status = 'active' THEN
      INSERT INTO public.app_hr_employment_periods(employee_id, starts_on, employer, created_by) VALUES (e.id, starts, e.employer, me);
    END IF;
    PERFORM app_private.hr_log('employee', e.id, 'created', e.id, jsonb_build_object('employee_number', e.employee_number, 'status', e.status,
      'sign_in_linked', usr IS NOT NULL));
    RETURN public.app_hr_person(e.id) || jsonb_build_object('repeated', false);
  END IF;
  SELECT * INTO e FROM public.app_hr_employees WHERE id = p_id FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.hr_check_version(e.version, p_version);
  IF f ? 'employee_number' AND num IS DISTINCT FROM upper(e.employee_number) THEN
    IF num IS NULL OR num !~ '^[A-Z0-9][A-Z0-9-]{0,29}$' THEN RAISE EXCEPTION 'invalid_field: employee_number' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_hr_employees WHERE upper(employee_number) = num AND id <> e.id) THEN
      RAISE EXCEPTION 'employee_number_taken: % belongs to another employee', num USING ERRCODE = 'WS409';
    END IF;
  END IF;
  IF f ? 'user_id' AND usr IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_hr_employees WHERE user_id = usr AND id <> e.id) THEN
    RAISE EXCEPTION 'login_taken: this sign-in is linked to another employee' USING ERRCODE = 'WS409';
  END IF;
  -- A line manager is never one of the people they manage.
  IF mgr IS NOT NULL AND (mgr = e.id OR mgr IN (WITH RECURSIVE down(id, depth) AS (SELECT e.id, 0 UNION
       SELECT x.id, d.depth + 1 FROM public.app_hr_employees x JOIN down d ON x.manager_id = d.id WHERE d.depth < 12) SELECT id FROM down)) THEN
    RAISE EXCEPTION 'manager_invalid: this would make a loop of managers' USING ERRCODE = 'WS422';
  END IF;
  IF (f ? 'name_ar' OR f ? 'name_en') AND coalesce(CASE WHEN f ? 'name_ar' THEN ar ELSE e.name_ar END, CASE WHEN f ? 'name_en' THEN en ELSE e.name_en END) IS NULL THEN
    RAISE EXCEPTION 'name_required: a name in Arabic or English' USING ERRCODE = 'WS422';
  END IF;
  changed := (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(f) k WHERE k IN ('employee_number', 'name_ar', 'name_en', 'employer',
    'job_title', 'department', 'email', 'phone', 'manager_id', 'user_id', 'service_start', 'notes'));
  UPDATE public.app_hr_employees SET
    employee_number = CASE WHEN f ? 'employee_number' THEN num ELSE employee_number END,
    name_ar = CASE WHEN f ? 'name_ar' THEN ar ELSE name_ar END, name_en = CASE WHEN f ? 'name_en' THEN en ELSE name_en END,
    employer = CASE WHEN f ? 'employer' THEN app_private.hr_text(f->>'employer', 160) ELSE employer END,
    job_title = CASE WHEN f ? 'job_title' THEN app_private.hr_text(f->>'job_title', 120) ELSE job_title END,
    department = CASE WHEN f ? 'department' THEN app_private.hr_text(f->>'department', 120) ELSE department END,
    email = CASE WHEN f ? 'email' THEN app_private.hr_text(f->>'email', 200) ELSE email END,
    phone = CASE WHEN f ? 'phone' THEN ph ELSE phone END,
    manager_id = CASE WHEN f ? 'manager_id' THEN mgr ELSE manager_id END,
    user_id = CASE WHEN f ? 'user_id' THEN usr ELSE user_id END,
    service_start = CASE WHEN f ? 'service_start' THEN app_private.hr_date(f->>'service_start') ELSE service_start END,
    notes = CASE WHEN f ? 'notes' THEN app_private.hr_text(f->>'notes', 2000) ELSE notes END,
    version = version + 1, updated_by = me, updated_at = now()
   WHERE id = e.id RETURNING * INTO e;
  PERFORM app_private.hr_log('employee', e.id, 'edited', e.id, jsonb_build_object('fields', changed));
  RETURN public.app_hr_person(e.id) || jsonb_build_object('repeated', false);
END $$;

-- Salary, allowances, bank and identity. The history says which fields changed, never their values.
CREATE FUNCTION public.app_hr_sensitive_save(p_employee uuid, p_version integer, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.people.sensitive'); f jsonb := coalesce(p_fields, '{}'::jsonb);
  e public.app_hr_employees := app_private.hr_employee(p_employee); s public.app_hr_sensitive; ib text; sal numeric; al jsonb; changed jsonb;
BEGIN
  PERFORM app_private.hr_require_on();
  SELECT * INTO s FROM public.app_hr_sensitive WHERE employee_id = e.id FOR UPDATE;
  PERFORM app_private.hr_check_version(coalesce(s.version, 0), p_version);
  IF f ? 'iban' THEN
    ib := nullif(upper(regexp_replace(coalesce(f->>'iban', ''), '\s', '', 'g')), '');
    IF ib IS NOT NULL AND (ib !~ '^SA[0-9]{22}$' OR NOT app_private.iban_valid(ib)) THEN RAISE EXCEPTION 'iban_invalid: a Saudi IBAN, SA and 22 digits' USING ERRCODE = 'WS422'; END IF;
  END IF;
  IF f ? 'basic_salary' AND f->>'basic_salary' IS NOT NULL THEN
    sal := app_private.hr_money(f->>'basic_salary');
    IF sal IS NULL THEN RAISE EXCEPTION 'invalid_field: basic_salary' USING ERRCODE = 'WS422'; END IF;
  END IF;
  IF f ? 'allowances' THEN
    al := f->'allowances';
    IF jsonb_typeof(al) <> 'array' OR jsonb_array_length(al) > 20 OR EXISTS (SELECT 1 FROM jsonb_array_elements(al) x
         WHERE app_private.hr_money(x->>'amount') IS NULL OR coalesce(app_private.hr_text(x->>'name_ar', 80), app_private.hr_text(x->>'name_en', 80)) IS NULL) THEN
      RAISE EXCEPTION 'invalid_field: allowances' USING ERRCODE = 'WS422';
    END IF;
    al := (SELECT jsonb_agg(jsonb_build_object('name_ar', app_private.hr_text(x->>'name_ar', 80), 'name_en', app_private.hr_text(x->>'name_en', 80),
      'amount', to_char(app_private.hr_money(x->>'amount'), 'FM999999999990.00'))) FROM jsonb_array_elements(al) x);
  END IF;
  IF f ? 'id_type' AND f->>'id_type' IS NOT NULL AND f->>'id_type' NOT IN ('national_id', 'iqama', 'passport') THEN RAISE EXCEPTION 'invalid_field: id_type' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'id_number' AND f->>'id_number' IS NOT NULL AND char_length(btrim(f->>'id_number')) NOT BETWEEN 4 AND 40 THEN RAISE EXCEPTION 'invalid_field: id_number' USING ERRCODE = 'WS422'; END IF;
  IF ((CASE WHEN f ? 'id_type' THEN f->>'id_type' ELSE s.id_type END) IS NULL)
     <> ((CASE WHEN f ? 'id_number' THEN nullif(btrim(f->>'id_number'), '') ELSE s.id_number END) IS NULL) THEN
    RAISE EXCEPTION 'invalid_field: an identity type goes with its number' USING ERRCODE = 'WS422';
  END IF;
  changed := (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(f) k
               WHERE k IN ('basic_salary', 'allowances', 'bank_name', 'iban', 'id_type', 'id_number', 'id_expiry', 'nationality'));
  INSERT INTO public.app_hr_sensitive(employee_id, basic_salary, allowances, bank_name, iban, id_type, id_number, id_expiry, nationality, updated_by)
  VALUES (e.id, sal, coalesce(al, '[]'::jsonb), app_private.hr_text(f->>'bank_name', 120), ib, f->>'id_type', app_private.hr_text(f->>'id_number', 40),
    app_private.hr_date(f->>'id_expiry'), app_private.hr_text(f->>'nationality', 80), me)
  ON CONFLICT (employee_id) DO UPDATE SET
    basic_salary = CASE WHEN f ? 'basic_salary' THEN sal ELSE app_hr_sensitive.basic_salary END,
    allowances = CASE WHEN f ? 'allowances' THEN coalesce(al, '[]'::jsonb) ELSE app_hr_sensitive.allowances END,
    bank_name = CASE WHEN f ? 'bank_name' THEN app_private.hr_text(f->>'bank_name', 120) ELSE app_hr_sensitive.bank_name END,
    iban = CASE WHEN f ? 'iban' THEN ib ELSE app_hr_sensitive.iban END,
    id_type = CASE WHEN f ? 'id_type' THEN f->>'id_type' ELSE app_hr_sensitive.id_type END,
    id_number = CASE WHEN f ? 'id_number' THEN app_private.hr_text(f->>'id_number', 40) ELSE app_hr_sensitive.id_number END,
    id_expiry = CASE WHEN f ? 'id_expiry' THEN app_private.hr_date(f->>'id_expiry') ELSE app_hr_sensitive.id_expiry END,
    nationality = CASE WHEN f ? 'nationality' THEN app_private.hr_text(f->>'nationality', 80) ELSE app_hr_sensitive.nationality END,
    version = app_hr_sensitive.version + 1, updated_by = me, updated_at = now();
  PERFORM app_private.hr_log('employee', e.id, 'sensitive_changed', e.id, jsonb_build_object('fields', changed));
  RETURN public.app_hr_person(e.id);
END $$;

-- Attach or remove a paper on a person. The kind decides who may (and who will open it).
CREATE FUNCTION app_private.hr_file_key(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_kind WHEN 'health' THEN 'hr.people.health' WHEN 'evidence' THEN 'hr.cases.manage' WHEN 'leave' THEN 'hr.leave.validate'
    WHEN 'pack' THEN 'hr.paypacks.prepare' ELSE 'hr.people.sensitive' END $$;

CREATE FUNCTION public.app_hr_file_add(p_employee uuid, p_kind text, p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid; e public.app_hr_employees := app_private.hr_employee(p_employee); x public.app_hr_files;
BEGIN
  IF p_kind NOT IN ('document', 'identity', 'contract', 'health') THEN RAISE EXCEPTION 'invalid_field: kind' USING ERRCODE = 'WS422'; END IF;
  me := app_private.hr_require(app_private.hr_file_key(p_kind));
  PERFORM app_private.hr_require_on();
  SELECT * INTO x FROM public.app_hr_files WHERE entity = 'employee' AND entity_id = e.id AND file_id = p_file AND removed_at IS NULL;
  IF x.id IS NOT NULL THEN RETURN to_jsonb(x) || jsonb_build_object('repeated', true); END IF;
  INSERT INTO public.app_hr_files(employee_id, entity, entity_id, file_id, kind, added_by) VALUES (e.id, 'employee', e.id, p_file, p_kind, me) RETURNING * INTO x;
  PERFORM app_private.hr_log('employee', e.id, 'file_added', e.id, jsonb_build_object('kind', p_kind, 'file_id', p_file));
  RETURN to_jsonb(x) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_hr_file_remove(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); x public.app_hr_files;
BEGIN
  SELECT * INTO x FROM public.app_hr_files WHERE id = p_id FOR UPDATE;
  IF x.id IS NULL OR x.kind = 'pack' THEN RAISE EXCEPTION 'not_found: file' USING ERRCODE = 'WS404'; END IF;
  -- Leave papers: the person whose leave it is, or HR's checkers.
  IF NOT (app_private.hr_holds(app_private.hr_file_key(x.kind)) OR (x.kind = 'leave' AND app_private.hr_is_me(x.employee_id))) THEN
    RAISE EXCEPTION 'permission_required: %', app_private.hr_file_key(x.kind) USING ERRCODE = 'WS403';
  END IF;
  PERFORM app_private.hr_require_on();
  IF nullif(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is removed' USING ERRCODE = 'WS422'; END IF;
  IF x.removed_at IS NOT NULL THEN RETURN to_jsonb(x) || jsonb_build_object('repeated', true); END IF;
  UPDATE public.app_hr_files SET removed_by = me, removed_at = now(), remove_reason = left(btrim(p_reason), 500) WHERE id = x.id RETURNING * INTO x;
  PERFORM app_private.hr_log(x.entity, x.entity_id, 'file_removed', x.employee_id, jsonb_build_object('kind', x.kind, 'file_id', x.file_id), p_reason);
  RETURN to_jsonb(x) || jsonb_build_object('repeated', false);
END $$;

-- People who can be picked: sign-ins to link, owners of checklist items.
CREATE FUNCTION public.app_hr_staff() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT (app_private.hr_holds('hr.people.manage') OR app_private.hr_holds('hr.cases.manage')) THEN
    RAISE EXCEPTION 'permission_required: hr.people.manage' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name_ar, 'name_en', u.name_en, 'email', u.email,
      'employee_id', (SELECT e.id FROM public.app_hr_employees e WHERE e.user_id = u.id)) ORDER BY coalesce(nullif(u.name_ar, ''), u.name_en))
    FROM public.users u WHERE u.is_active), '[]'::jsonb);
END $$;

-- Projects and buildings to pick for jobs and assignments.
CREATE FUNCTION public.app_hr_places() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT (app_private.hr_holds('hr.assignments.manage') OR app_private.hr_holds('hr.jobs.request') OR app_private.hr_holds('hr.jobs.approve')
          OR app_private.hr_holds('hr.time.record')) THEN
    RAISE EXCEPTION 'permission_required: hr.assignments.manage' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object(
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', app_private.hr_project_name(r.id)) ORDER BY app_private.hr_project_name(r.id))
      FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'our_projects' AND app_private.hr_project_name(r.id) IS NOT NULL), '[]'::jsonb),
    'buildings', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', coalesce(nullif(btrim(b.name_ar), ''), b.name_en), 'name_en', b.name_en,
        'project_id', b.project_id) ORDER BY coalesce(b.name_ar, b.name_en))
      FROM public.app_pm_buildings b WHERE b.status = 'active'), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- jobs (ruling 11)
CREATE FUNCTION public.app_hr_jobs(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); v_all boolean := app_private.hr_holds('hr.jobs.approve') OR app_private.hr_holds('hr.cases.manage');
  st text := app_private.hr_text(coalesce(p_filters, '{}'::jsonb)->>'status', 20);
BEGIN
  IF NOT (v_all OR app_private.hr_holds('hr.jobs.request')) THEN RAISE EXCEPTION 'permission_required: hr.jobs.request' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object('jobs', coalesce((SELECT jsonb_agg(app_private.hr_job_json(j) ORDER BY j.created_at DESC) FROM public.app_hr_jobs j
      WHERE (v_all OR coalesce(j.requested_by = me, false)) AND (st IS NULL OR j.status = st)), '[]'::jsonb),
    'can', jsonb_build_object('request', app_private.hr_holds('hr.jobs.request') OR app_private.hr_holds('hr.jobs.approve'),
      'approve', app_private.hr_holds('hr.jobs.approve')));
END $$;

CREATE FUNCTION public.app_hr_job_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); p jsonb := coalesce(p_payload, '{}'::jsonb); j public.app_hr_jobs;
  approver boolean := app_private.hr_holds('hr.jobs.approve'); requester boolean := app_private.hr_holds('hr.jobs.request');
  rk text := app_private.hr_text(p->>'request_key', 80); b numeric; n integer; v_note text := app_private.hr_text(p->>'note', 1000);
BEGIN
  IF NOT (approver OR requester) THEN RAISE EXCEPTION 'permission_required: hr.jobs.request' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.hr_require_on();
  IF p_action = 'save' THEN
    IF p ? 'budget' THEN
      b := app_private.hr_money(p->>'budget');
      IF b IS NULL OR b <= 0 THEN RAISE EXCEPTION 'invalid_field: budget' USING ERRCODE = 'WS422'; END IF;
    END IF;
    IF p ? 'headcount' AND coalesce(app_private.hr_num(p->>'headcount'), 0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid_field: headcount' USING ERRCODE = 'WS422'; END IF;
    IF app_private.hr_uuid(p->>'id') IS NULL THEN
      IF rk IS NOT NULL THEN
        SELECT * INTO j FROM public.app_hr_jobs WHERE requested_by = me AND request_key = rk;
        IF j.id IS NOT NULL THEN RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', true); END IF;
      END IF;
      IF coalesce(app_private.hr_text(p->>'title_ar', 160), app_private.hr_text(p->>'title_en', 160)) IS NULL THEN
        RAISE EXCEPTION 'name_required: a job title in Arabic or English' USING ERRCODE = 'WS422';
      END IF;
      IF b IS NULL THEN RAISE EXCEPTION 'invalid_field: budget' USING ERRCODE = 'WS422'; END IF;
      IF app_private.hr_date(p->>'start_date') IS NULL THEN RAISE EXCEPTION 'invalid_field: start_date' USING ERRCODE = 'WS422'; END IF;
      PERFORM app_private.hr_lock('job-number');
      SELECT coalesce(max(nullif(regexp_replace(number, '\D', '', 'g'), '')::int), 0) + 1 INTO n FROM public.app_hr_jobs WHERE number ~ '^J-[0-9]+$';
      INSERT INTO public.app_hr_jobs(number, title_ar, title_en, department, project_id, start_date, headcount, budget, justification,
        requested_by, request_key, updated_by)
      VALUES ('J-' || lpad(n::text, 4, '0'), app_private.hr_text(p->>'title_ar', 160), app_private.hr_text(p->>'title_en', 160),
        app_private.hr_text(p->>'department', 120), app_private.hr_uuid(p->>'project_id'), app_private.hr_date(p->>'start_date'),
        coalesce(app_private.hr_num(p->>'headcount')::int, 1), b, app_private.hr_text(p->>'justification', 2000), me, rk, me)
      RETURNING * INTO j;
      PERFORM app_private.hr_log('job', j.id, 'created', NULL, jsonb_build_object('number', j.number, 'budget', j.budget));
      RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', false);
    END IF;
    SELECT * INTO j FROM public.app_hr_jobs WHERE id = app_private.hr_uuid(p->>'id') FOR UPDATE;
    IF j.id IS NULL OR NOT (approver OR coalesce(j.requested_by = me, false)) THEN RAISE EXCEPTION 'not_found: job' USING ERRCODE = 'WS404'; END IF;
    PERFORM app_private.hr_check_version(j.version, app_private.hr_num(p->>'version')::int);
    IF j.status NOT IN ('draft', 'rejected') THEN RAISE EXCEPTION 'status_invalid: only a draft or a returned job is edited' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_hr_jobs SET
      title_ar = CASE WHEN p ? 'title_ar' THEN app_private.hr_text(p->>'title_ar', 160) ELSE title_ar END,
      title_en = CASE WHEN p ? 'title_en' THEN app_private.hr_text(p->>'title_en', 160) ELSE title_en END,
      department = CASE WHEN p ? 'department' THEN app_private.hr_text(p->>'department', 120) ELSE department END,
      project_id = CASE WHEN p ? 'project_id' THEN app_private.hr_uuid(p->>'project_id') ELSE project_id END,
      start_date = coalesce(app_private.hr_date(p->>'start_date'), start_date),
      headcount = coalesce(app_private.hr_num(p->>'headcount')::int, headcount), budget = coalesce(b, budget),
      justification = CASE WHEN p ? 'justification' THEN app_private.hr_text(p->>'justification', 2000) ELSE justification END,
      status = 'draft', version = version + 1, updated_by = me, updated_at = now()
     WHERE id = j.id RETURNING * INTO j;
    IF coalesce(btrim(j.title_ar), '') = '' AND coalesce(btrim(j.title_en), '') = '' THEN RAISE EXCEPTION 'name_required: a job title' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.hr_log('job', j.id, 'edited', NULL, jsonb_build_object('budget', j.budget, 'headcount', j.headcount));
    RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', false);
  END IF;

  SELECT * INTO j FROM public.app_hr_jobs WHERE id = app_private.hr_uuid(p->>'id') FOR UPDATE;
  IF j.id IS NULL OR NOT (approver OR coalesce(j.requested_by = me, false) OR app_private.hr_holds('hr.cases.manage')) THEN RAISE EXCEPTION 'not_found: job' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.hr_check_version(j.version, app_private.hr_num(p->>'version')::int);
  IF p_action = 'submit' THEN
    IF NOT (approver OR coalesce(j.requested_by = me, false)) THEN RAISE EXCEPTION 'permission_required: hr.jobs.request' USING ERRCODE = 'WS403'; END IF;
    IF j.status = 'submitted' THEN RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', true); END IF;
    IF j.status NOT IN ('draft', 'rejected') THEN RAISE EXCEPTION 'status_invalid: %', j.status USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_hr_jobs SET status = 'submitted', submitted_at = now(), decided_by = NULL, decided_at = NULL, decision_note = NULL,
      version = version + 1, updated_by = me, updated_at = now() WHERE id = j.id RETURNING * INTO j;
  ELSIF p_action IN ('approve', 'reject') THEN
    IF NOT approver THEN RAISE EXCEPTION 'permission_required: hr.jobs.approve' USING ERRCODE = 'WS403'; END IF;
    IF j.status = (CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END) THEN RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', true); END IF;
    IF j.status <> 'submitted' THEN RAISE EXCEPTION 'status_invalid: only a submitted job is decided' USING ERRCODE = 'WS409'; END IF;
    -- A second person approves a job's budget.
    IF j.requested_by = me AND NOT app_private.is_system_owner() THEN RAISE EXCEPTION 'own_job: someone other than who proposed it decides' USING ERRCODE = 'WS403'; END IF;
    IF p_action = 'reject' AND v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why the job goes back' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_hr_jobs SET status = CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END, decided_by = me, decided_at = now(),
      decision_note = v_note, version = version + 1, updated_by = me, updated_at = now() WHERE id = j.id RETURNING * INTO j;
  ELSIF p_action = 'close' THEN
    IF NOT (approver OR coalesce(j.requested_by = me, false)) THEN RAISE EXCEPTION 'permission_required: hr.jobs.approve' USING ERRCODE = 'WS403'; END IF;
    IF j.status = 'closed' THEN RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', true); END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why the job closes' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_hr_cases c WHERE c.job_id = j.id AND c.status = 'open') THEN
      RAISE EXCEPTION 'job_in_use: a joining checklist is open for this job' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_hr_jobs SET status = 'closed', decision_note = v_note, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = j.id RETURNING * INTO j;
  ELSE
    RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.hr_log('job', j.id, CASE p_action WHEN 'submit' THEN 'submitted' WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'closed' END, NULL,
    jsonb_build_object('status', j.status), v_note);
  RETURN app_private.hr_job_json(j) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- joining, leaving and changes
-- p_reach: the caller's reach on HR's handoffs, worked out once per call by the list (or here, once).
CREATE FUNCTION app_private.hr_case_json(c public.app_hr_cases, p_reach jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH rr AS MATERIALIZED (SELECT coalesce(p_reach, app_private.hr_handoff_reach()) AS r),
  tasks AS (SELECT app_private.hr_task_json(t, (SELECT r FROM rr)) j, t.required, t.sort, t.created_at FROM public.app_hr_case_tasks t WHERE t.case_id = c.id)
  SELECT jsonb_build_object('id', c.id, 'kind', c.kind, 'employee', app_private.hr_brief(c.employee_id),
    'job', (SELECT app_private.hr_job_json(j) FROM public.app_hr_jobs j WHERE j.id = c.job_id),
    'target_date', c.target_date, 'reason', c.reason, 'contested', c.contested, 'note', c.note, 'status', c.status,
    'closed_by', app_private.person_json(c.closed_by), 'closed_at', c.closed_at, 'close_reason', c.close_reason,
    'created_by', app_private.person_json(c.created_by), 'created_at', c.created_at, 'version', c.version,
    'tasks', coalesce((SELECT jsonb_agg(j ORDER BY sort, created_at) FROM tasks), '[]'::jsonb),
    'open_required', (SELECT count(*)::int FROM tasks WHERE required AND NOT (j->>'done')::boolean),
    'ready', c.status = 'open' AND NOT EXISTS (SELECT 1 FROM tasks WHERE required AND NOT (j->>'done')::boolean),
    'terms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'version', t.version, 'effective_from', t.effective_from,
        'summary_ar', t.summary_ar, 'summary_en', t.summary_en, 'created_at', t.created_at,
        'file_id', CASE WHEN app_private.hr_holds('hr.people.sensitive') OR t.created_by = app_private.hr_actor() THEN t.file_id END,
        'review', (SELECT jsonb_build_object('id', h.id, 'status', h.status, 'outcome', h.outcome, 'answer', h.answer, 'answered_mode', h.answered_mode,
             'refusal_code', h.refusal_code, 'reason', h.reason)
             || (app_private.hr_handoff_can(h, (SELECT r FROM rr)) - 'can_answer')
           FROM public.app_handoffs h WHERE h.type = 'hr_terms_review' AND h.source_table = 'app_hr_cases' AND h.source_id = c.id
            AND h.source_version = t.version ORDER BY h.opened_at DESC LIMIT 1)) ORDER BY t.version DESC)
      FROM public.app_hr_terms t WHERE t.case_id = c.id), '[]'::jsonb)) $$;

CREATE FUNCTION public.app_hr_cases(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.cases.manage'); f jsonb := coalesce(p_filters, '{}'::jsonb);
  st text := coalesce(app_private.hr_text(f->>'status', 20), 'open');
BEGIN
  -- The caller's reach on HR's handoffs is worked out once for the whole list.
  RETURN jsonb_build_object('cases', coalesce((WITH rr AS MATERIALIZED (SELECT app_private.hr_handoff_reach() AS r)
      SELECT jsonb_agg(app_private.hr_case_json(c, rr.r) ORDER BY c.target_date, c.created_at) FROM public.app_hr_cases c CROSS JOIN rr
      WHERE (st = 'all' OR c.status = st) AND (f->>'kind' IS NULL OR c.kind = f->>'kind')
        AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR c.employee_id = app_private.hr_uuid(f->>'employee_id'))), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_hr_case(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); c public.app_hr_cases;
BEGIN
  SELECT * INTO c FROM public.app_hr_cases WHERE id = p_id;
  -- The checklist is for HR; the owner of one of its items sees it too.
  IF c.id IS NULL OR NOT (app_private.hr_holds('hr.cases.manage')
       OR EXISTS (SELECT 1 FROM public.app_hr_case_tasks t WHERE t.case_id = c.id AND t.owner_user_id = me)) THEN
    RAISE EXCEPTION 'not_found: checklist' USING ERRCODE = 'WS404';
  END IF;
  RETURN app_private.hr_case_json(c) || jsonb_build_object('can', jsonb_build_object('manage', app_private.hr_holds('hr.cases.manage'),
    'terms', app_private.hr_holds('hr.cases.manage')));
END $$;

-- Adds a checklist's items from its template, plus the linked ones its kind needs.
CREATE FUNCTION app_private.hr_case_seed(c public.app_hr_cases) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x jsonb; i integer := 0; e public.app_hr_employees := app_private.hr_employee(c.employee_id);
BEGIN
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(app_private.hr_settings()->(c.kind || '_tasks'), '[]'::jsonb)) LOOP
    i := i + 1;
    INSERT INTO public.app_hr_case_tasks(case_id, key, title_ar, title_en, required, needs_evidence, sort)
    VALUES (c.id, x->>'key', left(btrim(x->>'title_ar'), 160), left(btrim(x->>'title_en'), 160), coalesce((x->>'required')::boolean, true),
      coalesce((x->>'evidence')::boolean, false), i * 10)
    ON CONFLICT (case_id, key) DO NOTHING;
  END LOOP;
  IF c.kind = 'leaving' THEN
    INSERT INTO public.app_hr_case_tasks(case_id, key, title_ar, title_en, required, link, sort)
    VALUES (c.id, 'final_pay', 'استلام حزمة الرواتب لآخر شهر', 'Last month''s pay pack received', true, 'final_pay', 900)
    ON CONFLICT (case_id, key) DO NOTHING;
    IF e.user_id IS NOT NULL THEN
      INSERT INTO public.app_hr_case_tasks(case_id, key, title_ar, title_en, required, link, sort)
      VALUES (c.id, 'access', 'إيقاف حساب الدخول إلى التطبيق', 'App sign-in removed', true, 'access', 800)
      ON CONFLICT (case_id, key) DO NOTHING;
    END IF;
  END IF;
END $$;

-- What a case's linked items send. hr_access carries no salary or terms.
CREATE FUNCTION app_private.hr_send_access(t public.app_hr_case_tasks, p_workspace text, p_date date) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_hr_cases; e public.app_hr_employees; h public.app_handoffs; old public.app_handoffs; rnd integer := greatest(t.round, 1);
BEGIN
  SELECT * INTO c FROM public.app_hr_cases WHERE id = t.case_id;
  e := app_private.hr_employee(c.employee_id);
  SELECT * INTO old FROM public.app_handoffs WHERE id = t.handoff_id;
  -- A refused or withdrawn request is sent again as the next round.
  IF old.id IS NOT NULL AND old.status IN ('refused', 'withdrawn', 'superseded') THEN rnd := t.round + 1; END IF;
  IF old.id IS NOT NULL AND old.status IN ('open', 'accepted', 'answered') THEN RETURN old; END IF;
  h := app_private.handoff_open('hr_access', 'app_hr_case_tasks', t.id, rnd, jsonb_build_object('employee_number', e.employee_number,
    'employee_id', e.id, 'action', CASE WHEN c.kind = 'leaving' THEN 'remove' ELSE 'grant' END,
    'workspace_kind', p_workspace, 'date', coalesce(p_date, c.target_date)));
  UPDATE public.app_hr_case_tasks SET handoff_id = h.id, round = rnd, version = version + 1, updated_at = now() WHERE id = t.id;
  RETURN h;
END $$;

CREATE FUNCTION public.app_hr_case_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); p jsonb := coalesce(p_payload, '{}'::jsonb); c public.app_hr_cases; t public.app_hr_case_tasks;
  e public.app_hr_employees; j public.app_hr_jobs; tm public.app_hr_terms; h public.app_handoffs; tk record; lr public.app_hr_leave_requests;
  manager boolean := app_private.hr_holds('hr.cases.manage'); rk text := app_private.hr_text(p->>'request_key', 80);
  v_note text := app_private.hr_text(p->>'note', 1000); fid uuid := app_private.hr_uuid(p->>'file_id'); k text; n integer; d date; rr jsonb;
BEGIN
  PERFORM app_private.hr_require_on();
  IF p_action = 'open' THEN
    IF NOT manager THEN RAISE EXCEPTION 'permission_required: hr.cases.manage' USING ERRCODE = 'WS403'; END IF;
    IF rk IS NOT NULL THEN
      SELECT * INTO c FROM public.app_hr_cases WHERE created_by = me AND request_key = rk;
      IF c.id IS NOT NULL THEN RETURN app_private.hr_case_json(c) || jsonb_build_object('repeated', true); END IF;
    END IF;
    IF p->>'kind' NOT IN ('joining', 'leaving', 'change') THEN RAISE EXCEPTION 'invalid_field: kind' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO e FROM public.app_hr_employees WHERE id = app_private.hr_uuid(p->>'employee_id') FOR UPDATE;
    IF e.id IS NULL THEN RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404'; END IF;
    d := app_private.hr_date(p->>'target_date');
    IF d IS NULL THEN RAISE EXCEPTION 'invalid_field: target_date' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_hr_cases WHERE employee_id = e.id AND kind = p->>'kind' AND status = 'open') THEN
      RAISE EXCEPTION 'case_open: this person already has an open checklist of this kind' USING ERRCODE = 'WS409';
    END IF;
    IF p->>'kind' = 'joining' THEN
      IF e.status NOT IN ('joining', 'left') THEN RAISE EXCEPTION 'status_invalid: % has already started', e.employee_number USING ERRCODE = 'WS409'; END IF;
      -- Nobody is hired into a job HR has not approved (ruling 11).
      SELECT * INTO j FROM public.app_hr_jobs WHERE id = app_private.hr_uuid(p->>'job_id') FOR UPDATE;
      IF j.id IS NULL OR j.status <> 'approved' THEN RAISE EXCEPTION 'job_not_approved: pick a job HR has approved' USING ERRCODE = 'WS422'; END IF;
      IF (SELECT count(*) FROM public.app_hr_employment_periods pp WHERE pp.job_id = j.id AND pp.ends_on IS NULL)
         + (SELECT count(*) FROM public.app_hr_cases cc WHERE cc.job_id = j.id AND cc.kind = 'joining' AND cc.status = 'open') >= j.headcount THEN
        RAISE EXCEPTION 'job_full: every place in this job is taken' USING ERRCODE = 'WS409';
      END IF;
    ELSIF e.status NOT IN ('active', 'leaving') OR (p->>'kind' = 'leaving' AND e.status = 'leaving') THEN
      RAISE EXCEPTION 'status_invalid: %', e.status USING ERRCODE = 'WS409';
    END IF;
    IF p->>'kind' = 'leaving' AND coalesce(p->>'reason', '') NOT IN ('resignation', 'termination', 'end_of_contract', 'retirement', 'other') THEN
      RAISE EXCEPTION 'invalid_field: reason' USING ERRCODE = 'WS422';
    END IF;
    IF p->>'kind' = 'change' AND coalesce(p->>'reason', '') NOT IN ('terms_change', 'employer_change', 'other') THEN
      RAISE EXCEPTION 'invalid_field: reason' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_hr_cases(kind, employee_id, job_id, target_date, reason, contested, note, request_key, created_by)
    VALUES (p->>'kind', e.id, j.id, d, nullif(p->>'reason', ''), coalesce((p->>'contested')::boolean, false), v_note, rk, me) RETURNING * INTO c;
    PERFORM app_private.hr_case_seed(c);
    IF c.kind = 'joining' AND e.status = 'left' THEN UPDATE public.app_hr_employees SET status = 'joining', version = version + 1, updated_at = now() WHERE id = e.id; END IF;
    IF c.kind = 'leaving' THEN UPDATE public.app_hr_employees SET status = 'leaving', version = version + 1, updated_at = now() WHERE id = e.id; END IF;
    PERFORM app_private.hr_log('case', c.id, 'opened', e.id, jsonb_build_object('kind', c.kind, 'target_date', c.target_date, 'reason', c.reason, 'job_id', c.job_id));
    RETURN app_private.hr_case_json(c) || jsonb_build_object('repeated', false);
  END IF;

  -- Everything else acts on a case or one of its items.
  IF p ? 'task_id' THEN
    SELECT * INTO t FROM public.app_hr_case_tasks WHERE id = app_private.hr_uuid(p->>'task_id') FOR UPDATE;
    IF t.id IS NULL THEN RAISE EXCEPTION 'not_found: checklist item' USING ERRCODE = 'WS404'; END IF;
    SELECT * INTO c FROM public.app_hr_cases WHERE id = t.case_id FOR UPDATE;
  ELSE
    SELECT * INTO c FROM public.app_hr_cases WHERE id = app_private.hr_uuid(p->>'case_id') FOR UPDATE;
  END IF;
  IF c.id IS NULL OR NOT (manager OR (t.id IS NOT NULL AND coalesce(t.owner_user_id = me, false) AND p_action = 'task_done')) THEN
    RAISE EXCEPTION 'not_found: checklist' USING ERRCODE = 'WS404';
  END IF;
  IF c.status <> 'open' THEN RAISE EXCEPTION 'case_closed: this checklist is %', c.status USING ERRCODE = 'WS409'; END IF;
  e := app_private.hr_employee(c.employee_id);

  IF p_action = 'task_done' THEN
    -- The owner of an item completes their own item (an assignee completes their own step).
    IF t.id IS NULL THEN RAISE EXCEPTION 'not_found: checklist item' USING ERRCODE = 'WS404'; END IF;
    IF t.link <> 'none' THEN RAISE EXCEPTION 'task_linked: this item is done by the answer it waits for' USING ERRCODE = 'WS409'; END IF;
    IF t.status = 'done' THEN RETURN app_private.hr_case_json(c) || jsonb_build_object('repeated', true); END IF;
    IF fid IS NOT NULL THEN
      INSERT INTO public.app_hr_files(employee_id, entity, entity_id, file_id, kind, added_by) VALUES (e.id, 'task', t.id, fid, 'evidence', me)
      ON CONFLICT (entity, entity_id, file_id) WHERE removed_at IS NULL DO NOTHING;
    END IF;
    IF t.needs_evidence AND NOT EXISTS (SELECT 1 FROM public.app_hr_files x WHERE x.entity = 'task' AND x.entity_id = t.id AND x.removed_at IS NULL) THEN
      RAISE EXCEPTION 'evidence_required: attach the paper that shows it is done' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_hr_case_tasks SET status = 'done', done_by = me, done_at = now(), note = coalesce(v_note, app_hr_case_tasks.note),
      version = version + 1, updated_at = now() WHERE id = t.id;
    PERFORM app_private.hr_log('case', c.id, 'task_done', e.id, jsonb_build_object('task', t.key, 'file_id', fid), v_note);
  ELSIF p_action = 'task_not_needed' THEN
    IF t.id IS NULL THEN RAISE EXCEPTION 'not_found: checklist item' USING ERRCODE = 'WS404'; END IF;
    IF t.required THEN RAISE EXCEPTION 'task_required: a required item is done, not skipped' USING ERRCODE = 'WS409'; END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is not needed' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_hr_case_tasks SET status = 'not_needed', done_by = me, done_at = now(), note = v_note, version = version + 1, updated_at = now() WHERE id = t.id;
    PERFORM app_private.hr_log('case', c.id, 'task_not_needed', e.id, jsonb_build_object('task', t.key), v_note);
  ELSIF p_action = 'task_reopen' THEN
    IF t.id IS NULL OR t.link <> 'none' THEN RAISE EXCEPTION 'not_found: checklist item' USING ERRCODE = 'WS404'; END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is reopened' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_hr_case_tasks SET status = 'open', done_by = NULL, done_at = NULL, note = v_note, version = version + 1, updated_at = now() WHERE id = t.id;
    PERFORM app_private.hr_log('case', c.id, 'task_reopened', e.id, jsonb_build_object('task', t.key), v_note);
  ELSIF p_action = 'task_assign' THEN
    IF t.id IS NULL THEN RAISE EXCEPTION 'not_found: checklist item' USING ERRCODE = 'WS404'; END IF;
    IF app_private.hr_uuid(p->>'owner_user_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = app_private.hr_uuid(p->>'owner_user_id') AND u.is_active) THEN
      RAISE EXCEPTION 'invalid_field: owner_user_id' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_hr_case_tasks SET owner_user_id = app_private.hr_uuid(p->>'owner_user_id'), due_on = app_private.hr_date(p->>'due_on'),
      version = version + 1, updated_at = now() WHERE id = t.id;
    PERFORM app_private.hr_log('case', c.id, 'task_assigned', e.id, jsonb_build_object('task', t.key, 'owner', p->>'owner_user_id', 'due_on', p->>'due_on'));
  ELSIF p_action = 'task_add' THEN
    IF coalesce(app_private.hr_text(p->>'title_ar', 160), '') = '' OR coalesce(app_private.hr_text(p->>'title_en', 160), '') = '' THEN
      RAISE EXCEPTION 'name_required: the item in Arabic and English' USING ERRCODE = 'WS422';
    END IF;
    SELECT count(*) INTO n FROM public.app_hr_case_tasks WHERE case_id = c.id;
    INSERT INTO public.app_hr_case_tasks(case_id, key, title_ar, title_en, required, needs_evidence, owner_user_id, due_on, sort)
    VALUES (c.id, 'extra_' || (n + 1), app_private.hr_text(p->>'title_ar', 160), app_private.hr_text(p->>'title_en', 160),
      coalesce((p->>'required')::boolean, true), coalesce((p->>'evidence')::boolean, false), app_private.hr_uuid(p->>'owner_user_id'),
      app_private.hr_date(p->>'due_on'), 500 + n);
    PERFORM app_private.hr_log('case', c.id, 'task_added', e.id, jsonb_build_object('title_en', p->>'title_en'));
  ELSIF p_action = 'request_access' THEN
    -- A joiner who needs a sign-in, or a leaver who must lose one: a request to Team & Access.
    INSERT INTO public.app_hr_case_tasks(case_id, key, title_ar, title_en, required, link, sort)
    VALUES (c.id, 'access', CASE WHEN c.kind = 'leaving' THEN 'إيقاف حساب الدخول إلى التطبيق' ELSE 'إنشاء حساب دخول إلى التطبيق' END,
      CASE WHEN c.kind = 'leaving' THEN 'App sign-in removed' ELSE 'App sign-in created' END, true, 'access', 800)
    ON CONFLICT (case_id, key) DO NOTHING;
    SELECT * INTO t FROM public.app_hr_case_tasks WHERE case_id = c.id AND key = 'access' FOR UPDATE;
    IF p->>'workspace_kind' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = p->>'workspace_kind') THEN
      RAISE EXCEPTION 'invalid_field: workspace_kind' USING ERRCODE = 'WS422';
    END IF;
    h := app_private.hr_send_access(t, nullif(p->>'workspace_kind', ''), app_private.hr_date(p->>'date'));
    PERFORM app_private.hr_log('case', c.id, 'access_requested', e.id, jsonb_build_object('handoff_id', h.id, 'round', h.source_version,
      'action', h.payload->>'action', 'workspace_kind', h.payload->>'workspace_kind'));
  ELSIF p_action = 'add_terms' THEN
    -- Employment terms go up as a named file; the case keeps each version.
    IF fid IS NULL THEN RAISE EXCEPTION 'invalid_field: file_id' USING ERRCODE = 'WS422'; END IF;
    SELECT coalesce(max(version), 0) + 1 INTO n FROM public.app_hr_terms WHERE employee_id = e.id;
    INSERT INTO public.app_hr_terms(employee_id, case_id, version, file_id, effective_from, summary_ar, summary_en, created_by)
    VALUES (e.id, c.id, n, fid, app_private.hr_date(p->>'effective_from'), app_private.hr_text(p->>'summary_ar', 500), app_private.hr_text(p->>'summary_en', 500), me)
    RETURNING * INTO tm;
    PERFORM app_private.hr_log('case', c.id, 'terms_added', e.id, jsonb_build_object('terms_id', tm.id, 'version', tm.version));
  ELSIF p_action = 'send_terms_review' THEN
    -- Legal reviews one exact version; the payload carries ids only, never the terms.
    SELECT * INTO tm FROM public.app_hr_terms WHERE id = app_private.hr_uuid(p->>'terms_id') AND case_id = c.id;
    IF tm.id IS NULL THEN RAISE EXCEPTION 'terms_not_found: add the terms to this checklist first' USING ERRCODE = 'WS404'; END IF;
    IF tm.version < (SELECT max(version) FROM public.app_hr_terms WHERE case_id = c.id) THEN
      RAISE EXCEPTION 'terms_outdated: send the newest version' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_hr_case_tasks(case_id, key, title_ar, title_en, required, link, sort)
    VALUES (c.id, 'legal', 'مراجعة الشروط من الشؤون القانونية', 'Terms reviewed by Legal', true, 'legal', 700)
    ON CONFLICT (case_id, key) DO NOTHING;
    h := app_private.handoff_open('hr_terms_review', 'app_hr_cases', c.id, tm.version,
      jsonb_build_object('case_id', c.id, 'terms_id', tm.id, 'terms_version', tm.version));
    UPDATE public.app_hr_case_tasks SET handoff_id = h.id, version = version + 1, updated_at = now() WHERE case_id = c.id AND key = 'legal';
    PERFORM app_private.hr_log('case', c.id, 'terms_review_sent', e.id, jsonb_build_object('handoff_id', h.id, 'terms_version', tm.version));
  ELSIF p_action = 'withdraw_request' THEN
    SELECT * INTO h FROM public.app_handoffs WHERE id = app_private.hr_uuid(p->>'handoff_id');
    IF h.id IS NULL OR NOT ((h.type = 'hr_terms_review' AND h.source_id = c.id)
        OR (h.type = 'hr_access' AND h.source_id IN (SELECT id FROM public.app_hr_case_tasks WHERE case_id = c.id))) THEN
      RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404';
    END IF;
    -- Withdrawing follows the sending key reaching this handoff, not seeing it through another key.
    IF NOT app_private.handoff_side_reaches(h, 'from') THEN RAISE EXCEPTION 'permission_required: hr.cases.manage' USING ERRCODE = 'WS403'; END IF;
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why it is withdrawn' USING ERRCODE = 'WS422'; END IF;
    h := app_private.handoff_withdraw(h.id, v_note);
    PERFORM app_private.hr_log('case', c.id, 'request_withdrawn', e.id, jsonb_build_object('handoff_id', h.id, 'type', h.type), v_note);
  ELSIF p_action = 'complete' THEN
    PERFORM app_private.hr_check_version(c.version, app_private.hr_num(p->>'version')::int);
    rr := app_private.hr_handoff_reach();
    FOR tk IN SELECT tt.*, app_private.hr_task_state(tt, rr) s FROM public.app_hr_case_tasks tt WHERE tt.case_id = c.id LOOP
      IF tk.required AND NOT (tk.s->>'done')::boolean THEN
        RAISE EXCEPTION 'tasks_open: % required items are not done yet', (SELECT count(*) FROM public.app_hr_case_tasks y
          WHERE y.case_id = c.id AND y.required AND NOT (app_private.hr_task_state(y, rr)->>'done')::boolean) USING ERRCODE = 'WS409';
      END IF;
      -- Whoever recorded outside evidence does not also act on it (owner, 2026-11-10).
      IF tk.link IN ('access', 'legal') AND tk.s->'handoff'->>'answered_mode' = 'manual' AND (tk.s->'handoff'->>'evidence_by')::uuid = me THEN
        RAISE EXCEPTION 'evidence_by_self: someone other than who recorded the evidence completes this checklist' USING ERRCODE = 'WS403';
      END IF;
    END LOOP;
    UPDATE public.app_hr_case_tasks tt SET status = 'done', done_by = coalesce(tt.done_by, me), done_at = coalesce(tt.done_at, now()),
      note = coalesce(tt.note, 'via ' || (app_private.hr_task_state(tt, rr)->>'via')), version = tt.version + 1, updated_at = now()
     WHERE tt.case_id = c.id AND tt.link <> 'none' AND tt.status = 'open' AND (app_private.hr_task_state(tt, rr)->>'done')::boolean;
    IF c.kind = 'joining' THEN
      INSERT INTO public.app_hr_employment_periods(employee_id, starts_on, job_id, employer, case_id, created_by)
      VALUES (e.id, c.target_date, c.job_id, e.employer, c.id, me);
      UPDATE public.app_hr_employees SET status = 'active', service_start = coalesce(service_start, c.target_date), version = version + 1, updated_at = now() WHERE id = e.id;
    ELSIF c.kind = 'leaving' THEN
      UPDATE public.app_hr_employment_periods SET ends_on = greatest(starts_on, c.target_date), end_case_id = c.id WHERE employee_id = e.id AND ends_on IS NULL;
      UPDATE public.app_hr_assignments SET to_date = least(coalesce(to_date, c.target_date), c.target_date), status = 'ended',
        end_reason = coalesce(end_reason, 'left'), version = version + 1, updated_at = now() WHERE employee_id = e.id AND status = 'active';
      UPDATE public.app_hr_employees SET status = 'left', version = version + 1, updated_at = now() WHERE id = e.id;
      -- Leave after the last day no longer happens: it is cancelled and any balance it took goes back.
      FOR lr IN SELECT * FROM public.app_hr_leave_requests WHERE employee_id = e.id AND status IN ('requested', 'approved', 'validated')
                  AND starts_on > c.target_date FOR UPDATE LOOP
        PERFORM app_private.hr_leave_reverse(lr, 'left before this leave');
        UPDATE public.app_hr_leave_requests SET status = 'cancelled', closed_by = me, closed_at = now(), close_reason = 'left before this leave',
          sales_absence_id = NULL, version = version + 1, updated_at = now() WHERE id = lr.id;
        PERFORM app_private.hr_log('leave', lr.id, 'cancelled', e.id, jsonb_build_object('because', 'left'), 'left before this leave');
      END LOOP;
    END IF;
    UPDATE public.app_hr_cases SET status = 'done', closed_by = me, closed_at = now(), version = version + 1, updated_at = now() WHERE id = c.id RETURNING * INTO c;
    PERFORM app_private.hr_log('case', c.id, 'completed', e.id, jsonb_build_object('kind', c.kind, 'target_date', c.target_date));
  ELSIF p_action = 'cancel' THEN
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why the checklist stops' USING ERRCODE = 'WS422'; END IF;
    FOR h IN SELECT * FROM public.app_handoffs WHERE status IN ('open', 'accepted') AND ((type = 'hr_terms_review' AND source_id = c.id)
        OR (type = 'hr_access' AND source_id IN (SELECT id FROM public.app_hr_case_tasks WHERE case_id = c.id))) LOOP
      PERFORM app_private.handoff_withdraw(h.id, v_note);
    END LOOP;
    UPDATE public.app_hr_cases SET status = 'cancelled', closed_by = me, closed_at = now(), close_reason = v_note, version = version + 1, updated_at = now()
     WHERE id = c.id RETURNING * INTO c;
    IF c.kind = 'leaving' AND e.status = 'leaving' THEN UPDATE public.app_hr_employees SET status = 'active', version = version + 1, updated_at = now() WHERE id = e.id; END IF;
    PERFORM app_private.hr_log('case', c.id, 'cancelled', e.id, jsonb_build_object('kind', c.kind), v_note);
  ELSE
    RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  IF p_action NOT IN ('complete', 'cancel') THEN
    UPDATE public.app_hr_cases SET version = version + 1, updated_at = now() WHERE id = c.id;
  END IF;
  SELECT * INTO c FROM public.app_hr_cases WHERE id = c.id;
  RETURN app_private.hr_case_json(c) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- Team & Access answers hr_access
-- Nobody in Team & Access answers handoffs in their own screens yet: HR shows these to the holders
-- of Team & Access's receiving key (Technical's users.invite) and records their answer here.
CREATE FUNCTION public.app_hr_access_requests(p_status text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT (app_private.handoff_side('hr_access', 'to') OR app_private.hr_holds('hr.cases.manage')) THEN
    RAISE EXCEPTION 'permission_required: users.invite' USING ERRCODE = 'WS403';
  END IF;
  -- The caller's scopes and teams are worked out once per call, then each request is tested with plain
  -- lookups; what the reader may do is the groundwork's handoff_json, from that same reach.
  RETURN coalesce((
    WITH rr AS MATERIALIZED (SELECT app_private.hr_handoff_reach() AS r),
    picked AS (
      SELECT h, app_private.hr_handoff_can(h, rr.r) AS cn FROM public.app_handoffs h CROSS JOIN rr
       WHERE h.type = 'hr_access' AND (p_status IS NULL OR h.status = ANY (p_status))
         -- Each reader's scope reaches the handoffs it lists: any of the type's three keys (owner, D-6).
         AND (app_private.hr_reached(h, rr.r, 'from') OR app_private.hr_reached(h, rr.r, 'to') OR app_private.hr_reached(h, rr.r, 'manual')))
    SELECT jsonb_agg(app_private.handoff_json_base(p.h) || jsonb_build_object('receiver_on', p.cn->'receiver_on',
        'can', jsonb_build_object('record_evidence', p.cn->'can_record_evidence', 'answer', p.cn->'can_answer'),
        'employee', app_private.hr_brief(((p.h).payload->>'employee_id')::uuid),
        'sign_in', (SELECT app_private.person_json(e.user_id) FROM public.app_hr_employees e WHERE e.id = ((p.h).payload->>'employee_id')::uuid))
      ORDER BY (p.h).opened_at DESC)
    FROM picked p), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_hr_access_answer(p_handoff uuid, p_outcome text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); h public.app_handoffs; v_note text := app_private.hr_text(p_note, 1000);
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff AND type = 'hr_access';
  IF h.id IS NULL OR NOT app_private.handoff_row_visible(h) THEN RAISE EXCEPTION 'not_found: request' USING ERRCODE = 'WS404'; END IF;
  -- Answering follows the receiving key reaching this request (users.invite), not seeing it as its sender.
  IF NOT app_private.handoff_side_reaches(h, 'to') THEN RAISE EXCEPTION 'permission_required: users.invite' USING ERRCODE = 'WS403'; END IF;
  IF p_outcome = 'done' THEN
    -- The groundwork checks the receiving key, that the sender does not answer, and that Team & Access is on.
    h := app_private.handoff_answer(h.id, 'done', jsonb_build_object('note', v_note, 'by', me, 'date', app_private.gw_today()));
  ELSIF p_outcome = 'refused' THEN
    IF v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say why access is refused' USING ERRCODE = 'WS422'; END IF;
    h := app_private.handoff_refuse(h.id, 'refused', v_note);
  ELSE
    RAISE EXCEPTION 'invalid_field: outcome' USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.hr_log('access', h.id, 'access_' || p_outcome, (h.payload->>'employee_id')::uuid,
    jsonb_build_object('action', h.payload->>'action'), v_note);
  RETURN app_private.handoff_json(h) || jsonb_build_object('employee', app_private.hr_brief((h.payload->>'employee_id')::uuid));
END $$;

-- ---------------------------------------------------------------- Legal reads the terms it reviews
-- For Legal's reviewer of that hr_terms_review only (app_private.hr_legal_reviews), for that case and
-- version, while the review is with Legal; HR's checklist people read it too. The file then opens
-- through app_files_follow_hr.
CREATE FUNCTION public.app_hr_terms_for_review(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; tm public.app_hr_terms; c public.app_hr_cases;
BEGIN
  PERFORM app_private.gw_signed_in();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff AND type = 'hr_terms_review';
  IF h.id IS NULL OR NOT (app_private.hr_legal_reviews(h.id) OR app_private.hr_holds('hr.cases.manage')) THEN
    RAISE EXCEPTION 'not_found: review' USING ERRCODE = 'WS404';
  END IF;
  SELECT * INTO c FROM public.app_hr_cases WHERE id = h.source_id;
  SELECT * INTO tm FROM public.app_hr_terms WHERE case_id = c.id AND version = h.source_version;
  RETURN jsonb_build_object('handoff_id', h.id, 'case', jsonb_build_object('id', c.id, 'kind', c.kind, 'reason', c.reason,
      'contested', c.contested, 'target_date', c.target_date, 'note', c.note),
    'employee', app_private.hr_brief(c.employee_id) - 'status',
    'employer', (SELECT e.employer FROM public.app_hr_employees e WHERE e.id = c.employee_id),
    'terms', jsonb_build_object('id', tm.id, 'version', tm.version, 'effective_from', tm.effective_from, 'file_id', tm.file_id,
      'file_name', (SELECT f.original_name FROM public.files f WHERE f.id = tm.file_id), 'summary_ar', tm.summary_ar, 'summary_en', tm.summary_en));
END $$;

-- ---------------------------------------------------------------- assignments and cover
CREATE FUNCTION public.app_hr_assignments(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); f jsonb := coalesce(p_filters, '{}'::jsonb); v_all boolean := app_private.hr_holds('hr.assignments.manage');
BEGIN
  IF NOT (v_all OR app_private.hr_holds('hr.availability.view')) THEN RAISE EXCEPTION 'permission_required: hr.assignments.manage' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object('assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date DESC) FROM public.app_hr_assignments a
      WHERE (v_all OR app_private.hr_sees('hr.availability.view', a.employee_id))
        AND (coalesce((f->>'include_ended')::boolean, false) OR a.status = 'active')
        AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR a.employee_id = app_private.hr_uuid(f->>'employee_id'))
        AND (app_private.hr_uuid(f->>'project_id') IS NULL OR a.project_id = app_private.hr_uuid(f->>'project_id'))), '[]'::jsonb),
    'can', jsonb_build_object('manage', v_all));
END $$;

CREATE FUNCTION public.app_hr_assignment_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.assignments.manage'); p jsonb := coalesce(p_payload, '{}'::jsonb); a public.app_hr_assignments;
  e public.app_hr_employees; rk text := app_private.hr_text(p->>'request_key', 80); fd date; td date; why text := app_private.hr_text(p->>'reason', 500);
BEGIN
  PERFORM app_private.hr_require_on();
  IF p_action = 'save' AND app_private.hr_uuid(p->>'id') IS NULL THEN
    IF rk IS NOT NULL THEN
      SELECT * INTO a FROM public.app_hr_assignments WHERE created_by = me AND request_key = rk;
      IF a.id IS NOT NULL THEN RETURN app_private.hr_assignment_json(a) || jsonb_build_object('repeated', true); END IF;
    END IF;
    e := app_private.hr_employee(app_private.hr_uuid(p->>'employee_id'));
    IF e.status = 'left' THEN RAISE EXCEPTION 'employee_not_active: this person has left' USING ERRCODE = 'WS422'; END IF;
    fd := app_private.hr_date(p->>'from_date'); td := app_private.hr_date(p->>'to_date');
    IF fd IS NULL OR (td IS NOT NULL AND td < fd) THEN RAISE EXCEPTION 'dates_invalid: a first day, and a last day on or after it' USING ERRCODE = 'WS422'; END IF;
    IF app_private.hr_uuid(p->>'project_id') IS NULL AND app_private.hr_uuid(p->>'building_id') IS NULL THEN
      RAISE EXCEPTION 'invalid_field: a project or a building' USING ERRCODE = 'WS422';
    END IF;
    IF app_private.hr_text(p->>'role', 120) IS NULL THEN RAISE EXCEPTION 'invalid_field: role' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_hr_assignments(employee_id, project_id, building_id, role, from_date, to_date, note, request_key, created_by, updated_by)
    VALUES (e.id, app_private.hr_uuid(p->>'project_id'), app_private.hr_uuid(p->>'building_id'), app_private.hr_text(p->>'role', 120), fd, td,
      app_private.hr_text(p->>'note', 1000), rk, me, me) RETURNING * INTO a;
    PERFORM app_private.hr_log('assignment', a.id, 'created', e.id, jsonb_build_object('project_id', a.project_id, 'building_id', a.building_id,
      'from_date', a.from_date, 'to_date', a.to_date, 'role', a.role));
    RETURN app_private.hr_assignment_json(a) || jsonb_build_object('repeated', false);
  END IF;
  SELECT * INTO a FROM public.app_hr_assignments WHERE id = app_private.hr_uuid(p->>'id') FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: assignment' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.hr_check_version(a.version, app_private.hr_num(p->>'version')::int);
  IF a.status <> 'active' THEN RAISE EXCEPTION 'status_invalid: this assignment is %', a.status USING ERRCODE = 'WS409'; END IF;
  IF p_action = 'save' THEN
    -- The dates and role move; the history keeps what they were.
    fd := coalesce(app_private.hr_date(p->>'from_date'), a.from_date);
    td := CASE WHEN p ? 'to_date' THEN app_private.hr_date(p->>'to_date') ELSE a.to_date END;
    IF td IS NOT NULL AND td < fd THEN RAISE EXCEPTION 'dates_invalid: the last day is on or after the first' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.hr_log('assignment', a.id, 'edited', a.employee_id, jsonb_build_object('before', jsonb_build_object('from_date', a.from_date,
      'to_date', a.to_date, 'role', a.role), 'after', jsonb_build_object('from_date', fd, 'to_date', td, 'role', coalesce(app_private.hr_text(p->>'role', 120), a.role))));
    UPDATE public.app_hr_assignments SET from_date = fd, to_date = td, role = coalesce(app_private.hr_text(p->>'role', 120), role),
      note = CASE WHEN p ? 'note' THEN app_private.hr_text(p->>'note', 1000) ELSE note END, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = a.id RETURNING * INTO a;
  ELSIF p_action IN ('end', 'cancel') THEN
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: say why' USING ERRCODE = 'WS422'; END IF;
    td := coalesce(app_private.hr_date(p->>'to_date'), app_private.gw_today());
    IF p_action = 'end' AND td < a.from_date THEN RAISE EXCEPTION 'dates_invalid: the last day is on or after the first' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_hr_assignments SET status = CASE p_action WHEN 'end' THEN 'ended' ELSE 'cancelled' END,
      to_date = CASE p_action WHEN 'end' THEN td ELSE to_date END, end_reason = why, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = a.id RETURNING * INTO a;
    UPDATE public.app_hr_cover SET status = 'withdrawn', version = version + 1 WHERE assignment_id = a.id AND status = 'needed';
    PERFORM app_private.hr_log('assignment', a.id, CASE p_action WHEN 'end' THEN 'ended' ELSE 'cancelled' END, a.employee_id,
      jsonb_build_object('to_date', a.to_date), why);
  ELSE
    RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  RETURN app_private.hr_assignment_json(a) || jsonb_build_object('repeated', false);
END $$;

-- Who is free when, for the people the reader sees: assignments, and away days without a reason.
CREATE FUNCTION public.app_hr_availability(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.availability.view'); f date := coalesce(p_from, app_private.gw_today()); t date;
BEGIN
  t := coalesce(p_to, f + 27);
  IF t < f OR t - f > 92 THEN RAISE EXCEPTION 'dates_invalid: up to three months at a time' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_build_object('from', f, 'to', t,
    'holidays', coalesce((SELECT jsonb_agg(d ORDER BY d) FROM app_private.hr_holiday_dates(f, t) d), '[]'::jsonb),
    'weekend', app_private.hr_settings()->'weekend',
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('employee', app_private.hr_brief(e.id), 'manager', app_private.hr_brief(e.manager_id),
        'away', coalesce((SELECT jsonb_agg(jsonb_build_object('from', greatest(r.starts_on, f), 'to', least(r.ends_on, t)) ORDER BY r.starts_on)
          FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id AND r.status IN ('approved', 'validated') AND r.starts_on <= t AND r.ends_on >= f), '[]'::jsonb),
        'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date) FROM public.app_hr_assignments a
          WHERE a.employee_id = e.id AND a.status IN ('active', 'ended') AND a.from_date <= t AND coalesce(a.to_date, t) >= f), '[]'::jsonb))
        ORDER BY upper(e.employee_number))
      FROM public.app_hr_employees e WHERE e.status IN ('active', 'leaving') AND app_private.hr_sees('hr.availability.view', e.id)), '[]'::jsonb),
    'cover', coalesce((SELECT jsonb_agg(jsonb_build_object('id', cv.id, 'status', cv.status, 'note', cv.note, 'version', cv.version,
        'employee', app_private.hr_brief(r.employee_id), 'from', r.starts_on, 'to', r.ends_on, 'assignment', app_private.hr_assignment_json(a),
        'cover_employee', app_private.hr_brief(cv.cover_employee_id), 'decided_by', app_private.person_json(cv.decided_by), 'decided_at', cv.decided_at)
        ORDER BY r.starts_on)
      FROM public.app_hr_cover cv JOIN public.app_hr_leave_requests r ON r.id = cv.leave_request_id JOIN public.app_hr_assignments a ON a.id = cv.assignment_id
      WHERE cv.status <> 'withdrawn' AND r.starts_on <= t AND r.ends_on >= f AND app_private.hr_sees('hr.availability.view', r.employee_id)), '[]'::jsonb),
    'can', jsonb_build_object('cover', app_private.hr_holds('hr.assignments.manage')));
END $$;

CREATE FUNCTION public.app_hr_cover_decide(p_id uuid, p_version integer, p_status text, p_cover_employee uuid DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.assignments.manage'); cv public.app_hr_cover; r public.app_hr_leave_requests;
BEGIN
  PERFORM app_private.hr_require_on();
  SELECT * INTO cv FROM public.app_hr_cover WHERE id = p_id FOR UPDATE;
  IF cv.id IS NULL OR cv.status = 'withdrawn' THEN RAISE EXCEPTION 'not_found: cover' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.hr_check_version(cv.version, p_version);
  IF p_status NOT IN ('accepted', 'replacement_needed') THEN RAISE EXCEPTION 'invalid_field: status' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_hr_leave_requests WHERE id = cv.leave_request_id;
  IF p_cover_employee IS NOT NULL AND (p_cover_employee = r.employee_id OR NOT EXISTS (SELECT 1 FROM public.app_hr_employees WHERE id = p_cover_employee AND status IN ('active', 'leaving'))) THEN
    RAISE EXCEPTION 'invalid_field: cover_employee' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_hr_cover SET status = p_status, cover_employee_id = p_cover_employee, note = app_private.hr_text(p_note, 500),
    decided_by = me, decided_at = now(), version = version + 1 WHERE id = cv.id RETURNING * INTO cv;
  PERFORM app_private.hr_log('cover', cv.id, 'cover_' || p_status, r.employee_id, jsonb_build_object('assignment_id', cv.assignment_id,
    'cover_employee_id', p_cover_employee), p_note);
  RETURN to_jsonb(cv);
END $$;

-- ---------------------------------------------------------------- leave
-- Sales keeps member absences (app_member_absences): approved leave of an employee linked to a
-- sign-in is written there, so Sales routing skips them on those days.
CREATE FUNCTION app_private.hr_sales_absence(r public.app_hr_leave_requests, p_on boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE e public.app_hr_employees := app_private.hr_employee(r.employee_id); ws uuid := app_private.workspace_of_kind('sales'); v_id uuid;
BEGIN
  IF NOT p_on THEN
    IF r.sales_absence_id IS NOT NULL THEN DELETE FROM public.app_member_absences WHERE id = r.sales_absence_id; END IF;
    RETURN NULL;
  END IF;
  IF e.user_id IS NULL OR ws IS NULL OR to_regclass('public.app_member_absences') IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.app_member_absences(workspace_id, user_id, starts_at, ends_at, note)
  VALUES (ws, e.user_id, r.starts_on::timestamp AT TIME ZONE 'Asia/Riyadh', (r.ends_on + 1)::timestamp AT TIME ZONE 'Asia/Riyadh',
    'إجازة معتمدة من الموارد البشرية · Leave approved in HR')
  RETURNING app_member_absences.id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION app_private.hr_leave_reverse(r public.app_hr_leave_requests, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m public.app_hr_leave_movements; bal numeric;
BEGIN
  SELECT * INTO m FROM public.app_hr_leave_movements WHERE request_id = r.id AND kind = 'debit';
  IF m.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_hr_leave_movements WHERE request_id = r.id AND kind = 'reversal') THEN
    bal := app_private.hr_balance(r.employee_id, m.leave_year_start);
    INSERT INTO public.app_hr_leave_movements(employee_id, type_key, leave_year_start, request_id, kind, days, balance_before, balance_after, reason, actor)
    VALUES (r.employee_id, m.type_key, m.leave_year_start, r.id, 'reversal', -m.days, bal, bal - m.days, left(p_reason, 500), app_private.hr_actor());
  END IF;
  PERFORM app_private.hr_sales_absence(r, false);
  UPDATE public.app_hr_cover SET status = 'withdrawn', version = version + 1 WHERE leave_request_id = r.id AND status <> 'withdrawn';
END $$;

CREATE FUNCTION public.app_hr_leave(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); f jsonb := coalesce(p_filters, '{}'::jsonb); val boolean := app_private.hr_holds('hr.leave.validate');
  appr boolean := app_private.hr_holds('hr.leave.approve'); st text := app_private.hr_text(f->>'status', 20);
BEGIN
  IF NOT (val OR appr) THEN RAISE EXCEPTION 'permission_required: hr.leave.approve' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object('requests', coalesce((SELECT jsonb_agg(app_private.hr_leave_json(r) ORDER BY r.starts_on) FROM (
      SELECT * FROM public.app_hr_leave_requests r
       WHERE (val OR app_private.hr_sees('hr.leave.approve', r.employee_id))
         AND (st IS NULL OR r.status = st) AND (st IS NOT NULL OR r.status IN ('requested', 'approved') OR r.ends_on >= app_private.gw_today() - 31)
         AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR r.employee_id = app_private.hr_uuid(f->>'employee_id'))
       ORDER BY r.starts_on LIMIT 300) r), '[]'::jsonb),
    'can', jsonb_build_object('validate', val, 'approve', appr, 'enter_for_others', val));
END $$;

CREATE FUNCTION public.app_hr_leave_preview(p_employee uuid, p_type text, p_from date, p_to date DEFAULT NULL, p_event date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); emp uuid := coalesce(p_employee, (SELECT x FROM app_private.hr_my_employee_ids() x LIMIT 1));
BEGIN
  IF emp IS NULL THEN RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404'; END IF;
  IF NOT ((app_private.hr_is_me(emp) AND app_private.hr_holds('hr.leave.request')) OR app_private.hr_holds('hr.leave.validate')) THEN
    RAISE EXCEPTION 'permission_required: hr.leave.request' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.hr_leave_check(emp, p_type, p_from, p_to, p_event, NULL);
END $$;

CREATE FUNCTION public.app_hr_leave_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); p jsonb := coalesce(p_payload, '{}'::jsonb); r public.app_hr_leave_requests; ck jsonb;
  emp uuid; mine boolean; val boolean := app_private.hr_holds('hr.leave.validate'); rk text := app_private.hr_text(p->>'request_key', 80);
  why text := app_private.hr_text(p->>'reason', 1000); bal numeric; ys date; lt public.app_hr_leave_types; a public.app_hr_assignments; fid uuid;
BEGIN
  PERFORM app_private.hr_require_on();
  IF p_action = 'request' THEN
    emp := coalesce(app_private.hr_uuid(p->>'employee_id'), (SELECT x FROM app_private.hr_my_employee_ids() x LIMIT 1));
    IF emp IS NULL THEN RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404'; END IF;
    mine := app_private.hr_is_me(emp);
    -- One's own leave with hr.leave.request; HR's checkers enter leave for others.
    IF NOT ((mine AND app_private.hr_holds('hr.leave.request')) OR (NOT mine AND val)) THEN
      RAISE EXCEPTION 'permission_required: %', CASE WHEN mine THEN 'hr.leave.request' ELSE 'hr.leave.validate' END USING ERRCODE = 'WS403';
    END IF;
    IF rk IS NOT NULL THEN
      SELECT * INTO r FROM public.app_hr_leave_requests WHERE requested_by = me AND request_key = rk;
      IF r.id IS NOT NULL THEN RETURN app_private.hr_leave_json(r) || jsonb_build_object('repeated', true); END IF;
    END IF;
    PERFORM app_private.hr_lock('leave:' || emp);
    ck := app_private.hr_leave_check(emp, p->>'type', app_private.hr_date(p->>'starts_on'), app_private.hr_date(p->>'ends_on'),
      app_private.hr_date(p->>'event_date'), NULL);
    INSERT INTO public.app_hr_leave_requests(employee_id, type_key, starts_on, ends_on, days, pay_split, event_date, reason, warnings, requested_by, request_key)
    VALUES (emp, p->>'type', (ck->>'starts_on')::date, (ck->>'ends_on')::date, (ck->>'days')::int, ck->'pay_split', app_private.hr_date(p->>'event_date'),
      why, ck->'warnings', me, rk) RETURNING * INTO r;
    fid := app_private.hr_uuid(p->>'file_id');
    IF fid IS NOT NULL THEN
      INSERT INTO public.app_hr_files(employee_id, entity, entity_id, file_id, kind, added_by) VALUES (emp, 'leave', r.id, fid, 'leave', me);
    END IF;
    PERFORM app_private.hr_log('leave', r.id, 'requested', emp, jsonb_build_object('type', r.type_key, 'starts_on', r.starts_on, 'ends_on', r.ends_on, 'days', r.days));
    RETURN app_private.hr_leave_json(r) || jsonb_build_object('repeated', false);
  END IF;

  IF p_action = 'adjust' THEN
    -- A change of the annual balance by hand (carry-over with the employer's consent, a correction).
    emp := app_private.hr_uuid(p->>'employee_id');
    IF NOT val THEN RAISE EXCEPTION 'permission_required: hr.leave.validate' USING ERRCODE = 'WS403'; END IF;
    PERFORM app_private.hr_employee(emp);
    IF app_private.hr_is_me(emp) THEN RAISE EXCEPTION 'own_request: someone else changes your balance' USING ERRCODE = 'WS403'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: say why the balance changes' USING ERRCODE = 'WS422'; END IF;
    IF app_private.hr_num(p->>'days') IS NULL OR app_private.hr_num(p->>'days') = 0 OR abs(app_private.hr_num(p->>'days')) > 60
       OR app_private.hr_num(p->>'days') <> round(app_private.hr_num(p->>'days'), 1) THEN
      RAISE EXCEPTION 'invalid_field: days' USING ERRCODE = 'WS422';
    END IF;
    PERFORM app_private.hr_lock('leave:' || emp);
    ys := app_private.hr_leave_year_start(emp, coalesce(app_private.hr_date(p->>'day'), app_private.gw_today()));
    bal := app_private.hr_balance(emp, ys);
    INSERT INTO public.app_hr_leave_movements(employee_id, type_key, leave_year_start, kind, days, balance_before, balance_after, reason, actor)
    VALUES (emp, 'annual', ys, 'adjustment', app_private.hr_num(p->>'days'), bal, bal + app_private.hr_num(p->>'days'), left(why, 500), me);
    PERFORM app_private.hr_log('leave_balance', emp, 'adjusted', emp, jsonb_build_object('days', app_private.hr_num(p->>'days'), 'year_start', ys), why);
    RETURN app_private.hr_balance_json(emp, coalesce(app_private.hr_date(p->>'day'), app_private.gw_today()));
  END IF;

  SELECT * INTO r FROM public.app_hr_leave_requests WHERE id = app_private.hr_uuid(p->>'id') FOR UPDATE;
  IF r.id IS NULL OR NOT (app_private.hr_is_me(r.employee_id) OR val OR app_private.hr_sees('hr.leave.approve', r.employee_id)) THEN
    RAISE EXCEPTION 'not_found: leave' USING ERRCODE = 'WS404';
  END IF;
  PERFORM app_private.hr_check_version(r.version, app_private.hr_num(p->>'version')::int);
  PERFORM app_private.hr_lock('leave:' || r.employee_id);
  mine := app_private.hr_is_me(r.employee_id);
  SELECT * INTO lt FROM public.app_hr_leave_types WHERE key = r.type_key;

  IF p_action = 'approve' THEN
    IF r.status IN ('approved', 'validated') THEN RETURN app_private.hr_leave_json(r) || jsonb_build_object('repeated', true); END IF;
    IF NOT app_private.hr_sees('hr.leave.approve', r.employee_id) THEN RAISE EXCEPTION 'permission_required: hr.leave.approve' USING ERRCODE = 'WS403'; END IF;
    -- Nobody approves their own leave, system owners included.
    IF mine THEN RAISE EXCEPTION 'own_request: someone else approves your leave' USING ERRCODE = 'WS403'; END IF;
    IF r.status <> 'requested' THEN RAISE EXCEPTION 'status_invalid: this leave is %', r.status USING ERRCODE = 'WS409'; END IF;
    ck := app_private.hr_leave_check(r.employee_id, r.type_key, r.starts_on, r.ends_on, r.event_date, r.id);
    IF lt.balance THEN
      ys := app_private.hr_leave_year_start(r.employee_id, r.starts_on);
      bal := app_private.hr_balance(r.employee_id, ys);
      IF r.days > bal THEN RAISE EXCEPTION 'balance_short: % days left in this leave year', bal USING ERRCODE = 'WS409'; END IF;
      INSERT INTO public.app_hr_leave_movements(employee_id, type_key, leave_year_start, request_id, kind, days, balance_before, balance_after, actor)
      VALUES (r.employee_id, r.type_key, ys, r.id, 'debit', -r.days, bal, bal - r.days, me);
    END IF;
    UPDATE public.app_hr_leave_requests SET status = 'approved', approved_by = me, approved_at = now(), pay_split = ck->'pay_split',
      warnings = ck->'warnings', version = version + 1, updated_at = now() WHERE id = r.id RETURNING * INTO r;
    UPDATE public.app_hr_leave_requests SET sales_absence_id = app_private.hr_sales_absence(r, true) WHERE id = r.id RETURNING * INTO r;
    -- The project teams the person is assigned to plan cover for those days.
    FOR a IN SELECT * FROM public.app_hr_assignments x WHERE x.employee_id = r.employee_id AND x.status = 'active'
               AND x.from_date <= r.ends_on AND coalesce(x.to_date, r.ends_on) >= r.starts_on LOOP
      INSERT INTO public.app_hr_cover(leave_request_id, assignment_id) VALUES (r.id, a.id) ON CONFLICT (leave_request_id, assignment_id) DO NOTHING;
    END LOOP;
    PERFORM app_private.hr_log('leave', r.id, 'approved', r.employee_id, jsonb_build_object('days', r.days));
  ELSIF p_action = 'validate' THEN
    IF r.status = 'validated' THEN RETURN app_private.hr_leave_json(r) || jsonb_build_object('repeated', true); END IF;
    IF NOT val THEN RAISE EXCEPTION 'permission_required: hr.leave.validate' USING ERRCODE = 'WS403'; END IF;
    IF mine THEN RAISE EXCEPTION 'own_request: someone else checks your leave' USING ERRCODE = 'WS403'; END IF;
    IF r.status <> 'approved' THEN RAISE EXCEPTION 'status_invalid: a leave is checked after it is approved' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_hr_leave_requests SET status = 'validated', validated_by = me, validated_at = now(), version = version + 1, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    PERFORM app_private.hr_log('leave', r.id, 'validated', r.employee_id, '{}'::jsonb, why);
  ELSIF p_action IN ('reject', 'cancel') THEN
    IF r.status IN ('rejected', 'cancelled') THEN RETURN app_private.hr_leave_json(r) || jsonb_build_object('repeated', true); END IF;
    IF p_action = 'reject' THEN
      IF mine THEN RAISE EXCEPTION 'own_request: someone else decides your leave' USING ERRCODE = 'WS403'; END IF;
      IF NOT ((r.status = 'requested' AND app_private.hr_sees('hr.leave.approve', r.employee_id)) OR (r.status IN ('requested', 'approved') AND val)) THEN
        RAISE EXCEPTION 'permission_required: hr.leave.approve' USING ERRCODE = 'WS403';
      END IF;
    ELSE
      -- The person cancels their own leave before it starts; HR's checkers at any time.
      IF NOT ((mine AND r.status IN ('requested', 'approved') AND r.starts_on > app_private.gw_today()) OR (NOT mine AND val)) THEN
        RAISE EXCEPTION 'permission_required: hr.leave.validate' USING ERRCODE = 'WS403';
      END IF;
    END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: say why' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.hr_leave_reverse(r, why);
    UPDATE public.app_hr_leave_requests SET status = CASE p_action WHEN 'reject' THEN 'rejected' ELSE 'cancelled' END, closed_by = me, closed_at = now(),
      close_reason = why, sales_absence_id = NULL, version = version + 1, updated_at = now() WHERE id = r.id RETURNING * INTO r;
    PERFORM app_private.hr_log('leave', r.id, CASE p_action WHEN 'reject' THEN 'rejected' ELSE 'cancelled' END, r.employee_id, '{}'::jsonb, why);
  ELSIF p_action = 'add_file' THEN
    -- The person's own papers for their leave (a medical certificate), or HR's.
    IF NOT (mine OR val) THEN RAISE EXCEPTION 'permission_required: hr.leave.validate' USING ERRCODE = 'WS403'; END IF;
    fid := app_private.hr_uuid(p->>'file_id');
    IF fid IS NULL THEN RAISE EXCEPTION 'invalid_field: file_id' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_hr_files(employee_id, entity, entity_id, file_id, kind, added_by) VALUES (r.employee_id, 'leave', r.id, fid, 'leave', me)
    ON CONFLICT (entity, entity_id, file_id) WHERE removed_at IS NULL DO NOTHING;
    PERFORM app_private.hr_log('leave', r.id, 'file_added', r.employee_id, jsonb_build_object('file_id', fid));
  ELSE
    RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  RETURN app_private.hr_leave_json(r) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- time
CREATE FUNCTION app_private.hr_time_json(x public.app_hr_time_entries) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'employee', app_private.hr_brief(x.employee_id), 'work_date', x.work_date, 'kind', x.kind,
    'minutes', x.minutes, 'original_minutes', x.original_minutes, 'note', x.note, 'status', x.status,
    'project', CASE WHEN x.project_id IS NULL THEN NULL ELSE jsonb_build_object('id', x.project_id, 'name', app_private.hr_project_name(x.project_id)) END,
    'recorded_by', app_private.person_json(x.recorded_by), 'recorded_at', x.recorded_at,
    'decided_by', app_private.person_json(x.decided_by), 'decided_at', x.decided_at, 'decision_note', x.decision_note, 'version', x.version,
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'from_minutes', c.from_minutes, 'to_minutes', c.to_minutes,
        'reason', c.reason, 'status', c.status, 'requested_by', app_private.person_json(c.requested_by), 'requested_at', c.requested_at,
        'decided_by', app_private.person_json(c.decided_by), 'decided_at', c.decided_at, 'decision_note', c.decision_note) ORDER BY c.requested_at)
      FROM public.app_hr_time_corrections c WHERE c.entry_id = x.id), '[]'::jsonb),
    'can', jsonb_build_object(
      'decide', x.status = 'recorded' AND NOT app_private.hr_is_me(x.employee_id) AND app_private.hr_sees('hr.time.approve', x.employee_id),
      'correct', app_private.hr_is_me(x.employee_id) OR app_private.hr_sees('hr.time.approve', x.employee_id))) $$;

CREATE FUNCTION public.app_hr_time(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.time.approve'); f jsonb := coalesce(p_filters, '{}'::jsonb);
  df date := coalesce(app_private.hr_date(f->>'from'), app_private.gw_today() - 31); dt date := coalesce(app_private.hr_date(f->>'to'), app_private.gw_today());
BEGIN
  RETURN jsonb_build_object('entries', coalesce((SELECT jsonb_agg(app_private.hr_time_json(x) ORDER BY x.work_date DESC) FROM (
      SELECT * FROM public.app_hr_time_entries x WHERE app_private.hr_sees('hr.time.approve', x.employee_id)
         AND NOT app_private.hr_is_me(x.employee_id) AND x.work_date BETWEEN df AND dt
         AND (f->>'status' IS NULL OR x.status = f->>'status')
         AND (app_private.hr_uuid(f->>'employee_id') IS NULL OR x.employee_id = app_private.hr_uuid(f->>'employee_id'))
       ORDER BY x.work_date DESC LIMIT 500) x), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'entry', app_private.hr_time_json(x), 'from_minutes', c.from_minutes,
        'to_minutes', c.to_minutes, 'reason', c.reason, 'requested_at', c.requested_at) ORDER BY c.requested_at)
      FROM public.app_hr_time_corrections c JOIN public.app_hr_time_entries x ON x.id = c.entry_id
      WHERE c.status = 'requested' AND app_private.hr_sees('hr.time.approve', x.employee_id) AND NOT app_private.hr_is_me(x.employee_id)), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_hr_time_action(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); p jsonb := coalesce(p_payload, '{}'::jsonb); x public.app_hr_time_entries; c public.app_hr_time_corrections;
  emp uuid; mine boolean; m integer; d date; why text := app_private.hr_text(p->>'reason', 500); k text;
BEGIN
  PERFORM app_private.hr_require_on();
  IF p_action = 'record' THEN
    emp := coalesce(app_private.hr_uuid(p->>'employee_id'), (SELECT y FROM app_private.hr_my_employee_ids() y LIMIT 1));
    IF emp IS NULL THEN RAISE EXCEPTION 'not_found: employee' USING ERRCODE = 'WS404'; END IF;
    mine := app_private.hr_is_me(emp);
    IF NOT ((mine AND app_private.hr_holds('hr.time.record')) OR (NOT mine AND app_private.hr_sees('hr.time.approve', emp))) THEN
      RAISE EXCEPTION 'permission_required: hr.time.record' USING ERRCODE = 'WS403';
    END IF;
    d := app_private.hr_date(p->>'work_date'); m := app_private.hr_num(p->>'minutes')::int; k := coalesce(p->>'kind', 'work');
    IF d IS NULL OR d > app_private.gw_today() THEN RAISE EXCEPTION 'time_future: time is recorded for today or an earlier day' USING ERRCODE = 'WS422'; END IF;
    IF m IS NULL OR m NOT BETWEEN 0 AND 1440 THEN RAISE EXCEPTION 'invalid_field: minutes' USING ERRCODE = 'WS422'; END IF;
    IF k NOT IN ('work', 'overtime') THEN RAISE EXCEPTION 'invalid_field: kind' USING ERRCODE = 'WS422'; END IF;
    IF (SELECT status FROM public.app_hr_employees WHERE id = emp) NOT IN ('active', 'leaving') THEN
      RAISE EXCEPTION 'employee_not_active: time is for people who have started' USING ERRCODE = 'WS422';
    END IF;
    SELECT * INTO x FROM public.app_hr_time_entries WHERE employee_id = emp AND work_date = d AND kind = k;
    IF x.id IS NOT NULL THEN
      IF x.original_minutes = m THEN RETURN app_private.hr_time_json(x) || jsonb_build_object('repeated', true); END IF;
      RAISE EXCEPTION 'time_exists: this day is recorded; ask for a correction' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_hr_time_entries(employee_id, work_date, kind, original_minutes, minutes, project_id, note, recorded_by)
    VALUES (emp, d, k, m, m, app_private.hr_uuid(p->>'project_id'), app_private.hr_text(p->>'note', 500), me) RETURNING * INTO x;
    PERFORM app_private.hr_log('time', x.id, 'recorded', emp, jsonb_build_object('work_date', d, 'kind', k, 'minutes', m));
    RETURN app_private.hr_time_json(x) || jsonb_build_object('repeated', false);
  END IF;

  IF p_action IN ('correction_approve', 'correction_reject', 'correction_withdraw') THEN
    SELECT * INTO c FROM public.app_hr_time_corrections WHERE id = app_private.hr_uuid(p->>'id') FOR UPDATE;
    IF c.id IS NULL THEN RAISE EXCEPTION 'not_found: correction' USING ERRCODE = 'WS404'; END IF;
    SELECT * INTO x FROM public.app_hr_time_entries WHERE id = c.entry_id FOR UPDATE;
    mine := app_private.hr_is_me(x.employee_id);
    IF c.status <> 'requested' THEN
      IF c.status = (CASE p_action WHEN 'correction_approve' THEN 'approved' WHEN 'correction_reject' THEN 'rejected' ELSE 'withdrawn' END) THEN
        RETURN app_private.hr_time_json(x) || jsonb_build_object('repeated', true);
      END IF;
      RAISE EXCEPTION 'status_invalid: this correction is %', c.status USING ERRCODE = 'WS409';
    END IF;
    IF p_action = 'correction_withdraw' THEN
      IF c.requested_by IS DISTINCT FROM me THEN RAISE EXCEPTION 'permission_required: hr.time.record' USING ERRCODE = 'WS403'; END IF;
      UPDATE public.app_hr_time_corrections SET status = 'withdrawn', decided_by = me, decided_at = now() WHERE id = c.id;
    ELSE
      IF NOT app_private.hr_sees('hr.time.approve', x.employee_id) THEN RAISE EXCEPTION 'permission_required: hr.time.approve' USING ERRCODE = 'WS403'; END IF;
      IF mine OR c.requested_by = me THEN RAISE EXCEPTION 'own_request: someone else decides this correction' USING ERRCODE = 'WS403'; END IF;
      IF p_action = 'correction_reject' AND why IS NULL THEN RAISE EXCEPTION 'reason_required: say why' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_hr_time_corrections SET status = CASE p_action WHEN 'correction_approve' THEN 'approved' ELSE 'rejected' END,
        decided_by = me, decided_at = now(), decision_note = why WHERE id = c.id;
      -- The original stays as it was recorded; the entry now counts the corrected time.
      IF p_action = 'correction_approve' THEN
        UPDATE public.app_hr_time_entries SET minutes = c.to_minutes, version = version + 1 WHERE id = x.id;
      END IF;
    END IF;
    PERFORM app_private.hr_log('time', x.id, p_action, x.employee_id, jsonb_build_object('from_minutes', c.from_minutes, 'to_minutes', c.to_minutes), why);
    SELECT * INTO x FROM public.app_hr_time_entries WHERE id = x.id;
    RETURN app_private.hr_time_json(x) || jsonb_build_object('repeated', false);
  END IF;

  SELECT * INTO x FROM public.app_hr_time_entries WHERE id = app_private.hr_uuid(p->>'id') FOR UPDATE;
  IF x.id IS NULL OR NOT (app_private.hr_is_me(x.employee_id) OR app_private.hr_sees('hr.time.approve', x.employee_id)) THEN
    RAISE EXCEPTION 'not_found: time' USING ERRCODE = 'WS404';
  END IF;
  mine := app_private.hr_is_me(x.employee_id);
  IF p_action IN ('approve', 'reject') THEN
    IF x.status = (CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END) THEN RETURN app_private.hr_time_json(x) || jsonb_build_object('repeated', true); END IF;
    IF NOT app_private.hr_sees('hr.time.approve', x.employee_id) THEN RAISE EXCEPTION 'permission_required: hr.time.approve' USING ERRCODE = 'WS403'; END IF;
    IF mine THEN RAISE EXCEPTION 'own_request: someone else approves your time' USING ERRCODE = 'WS403'; END IF;
    PERFORM app_private.hr_check_version(x.version, app_private.hr_num(p->>'version')::int);
    IF x.status <> 'recorded' THEN RAISE EXCEPTION 'status_invalid: this time is %', x.status USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'reject' AND why IS NULL THEN RAISE EXCEPTION 'reason_required: say why' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_hr_time_entries SET status = CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END, decided_by = me, decided_at = now(),
      decision_note = why, version = version + 1 WHERE id = x.id RETURNING * INTO x;
    PERFORM app_private.hr_log('time', x.id, CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END, x.employee_id, jsonb_build_object('minutes', x.minutes), why);
  ELSIF p_action = 'correct' THEN
    IF NOT ((mine AND app_private.hr_holds('hr.time.record')) OR app_private.hr_sees('hr.time.approve', x.employee_id)) THEN
      RAISE EXCEPTION 'permission_required: hr.time.record' USING ERRCODE = 'WS403';
    END IF;
    m := app_private.hr_num(p->>'to_minutes')::int;
    IF m IS NULL OR m NOT BETWEEN 0 AND 1440 OR m = x.minutes THEN RAISE EXCEPTION 'invalid_field: to_minutes' USING ERRCODE = 'WS422'; END IF;
    IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: say why the time is corrected' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_hr_time_corrections WHERE entry_id = x.id AND status = 'requested') THEN
      RAISE EXCEPTION 'correction_open: a correction of this day is waiting' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_hr_time_corrections(entry_id, from_minutes, to_minutes, reason, requested_by) VALUES (x.id, x.minutes, m, why, me);
    PERFORM app_private.hr_log('time', x.id, 'correction_requested', x.employee_id, jsonb_build_object('from_minutes', x.minutes, 'to_minutes', m), why);
  ELSE
    RAISE EXCEPTION 'invalid_action: %', p_action USING ERRCODE = 'WS422';
  END IF;
  RETURN app_private.hr_time_json(x) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- pay-input packs
-- One line per person employed in the month: who they are, when they joined or left, salary and
-- allowances, leave by how it is paid, approved time, and what still waits for a decision.
CREATE FUNCTION app_private.hr_pack_lines(p_period date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pe date := (p_period + interval '1 month')::date - 1; e public.app_hr_employees; s public.app_hr_sensitive; v_out jsonb := '[]'::jsonb;
  r record; d date; idx integer; k text; counts jsonb; f date; t date; joined date; left_on date; fin boolean; full_n integer; tq_n integer;
BEGIN
  FOR e IN SELECT x.* FROM public.app_hr_employees x
            WHERE EXISTS (SELECT 1 FROM public.app_hr_employment_periods pp WHERE pp.employee_id = x.id AND pp.starts_on <= pe AND coalesce(pp.ends_on, pe) >= p_period)
            ORDER BY upper(x.employee_number) LOOP
    SELECT min(greatest(pp.starts_on, p_period)), max(least(coalesce(pp.ends_on, pe), pe)) INTO f, t
      FROM public.app_hr_employment_periods pp WHERE pp.employee_id = e.id AND pp.starts_on <= pe AND coalesce(pp.ends_on, pe) >= p_period;
    SELECT min(pp.starts_on) INTO joined FROM public.app_hr_employment_periods pp WHERE pp.employee_id = e.id AND pp.starts_on BETWEEN p_period AND pe;
    SELECT max(pp.ends_on) INTO left_on FROM public.app_hr_employment_periods pp WHERE pp.employee_id = e.id AND pp.ends_on BETWEEN p_period AND pe;
    fin := left_on IS NOT NULL OR EXISTS (SELECT 1 FROM public.app_hr_cases c WHERE c.employee_id = e.id AND c.kind = 'leaving' AND c.status = 'open'
      AND c.target_date BETWEEN p_period AND pe);
    SELECT * INTO s FROM public.app_hr_sensitive WHERE employee_id = e.id;
    counts := '{"annual": 0, "paid": 0, "three_quarters": 0, "unpaid": 0, "conditional": 0}'::jsonb;
    FOR r IN SELECT lr.*, lt.pay AS type_pay, lt.balance AS type_balance FROM public.app_hr_leave_requests lr JOIN public.app_hr_leave_types lt ON lt.key = lr.type_key
              WHERE lr.employee_id = e.id AND lr.status IN ('approved', 'validated') AND lr.starts_on <= pe AND lr.ends_on >= p_period LOOP
      idx := 0; full_n := coalesce((r.pay_split->>'full')::int, 0); tq_n := coalesce((r.pay_split->>'three_quarters')::int, 0);
      FOR d IN SELECT y FROM app_private.hr_counted_dates(r.type_key, r.starts_on, r.ends_on) y LOOP
        idx := idx + 1;
        CONTINUE WHEN d < p_period OR d > pe;
        k := CASE WHEN r.type_balance THEN 'annual' WHEN r.type_pay = 'full' THEN 'paid' WHEN r.type_pay = 'none' THEN 'unpaid'
                  WHEN r.type_pay = 'conditional' THEN CASE WHEN r.status = 'validated' THEN 'paid' ELSE 'conditional' END
                  WHEN idx <= full_n THEN 'paid' WHEN idx <= full_n + tq_n THEN 'three_quarters' ELSE 'unpaid' END;
        counts := jsonb_set(counts, ARRAY[k], to_jsonb((counts->>k)::int + 1));
      END LOOP;
    END LOOP;
    v_out := v_out || jsonb_build_array(jsonb_build_object('employee_id', e.id, 'employee_number', e.employee_number, 'name_ar', e.name_ar, 'name_en', e.name_en,
      'employer', e.employer, 'status', e.status, 'from', f, 'to', t, 'joined_on', joined, 'left_on', left_on, 'final', fin,
      'basic_salary', to_char(s.basic_salary, 'FM999999999990.00'),
      'allowances_total', to_char((SELECT sum(app_private.hr_money(a->>'amount')) FROM jsonb_array_elements(coalesce(s.allowances, '[]'::jsonb)) a), 'FM999999999990.00'),
      'allowances', coalesce(s.allowances, '[]'::jsonb),
      'annual_leave_days', (counts->>'annual')::int, 'paid_leave_days', (counts->>'paid')::int, 'three_quarter_pay_days', (counts->>'three_quarters')::int,
      'unpaid_days', (counts->>'unpaid')::int, 'conditional_days', (counts->>'conditional')::int,
      'worked_minutes', coalesce((SELECT sum(x.minutes) FROM public.app_hr_time_entries x WHERE x.employee_id = e.id AND x.kind = 'work' AND x.status = 'approved'
        AND x.work_date BETWEEN p_period AND pe), 0),
      'overtime_minutes', coalesce((SELECT sum(x.minutes) FROM public.app_hr_time_entries x WHERE x.employee_id = e.id AND x.kind = 'overtime' AND x.status = 'approved'
        AND x.work_date BETWEEN p_period AND pe), 0),
      'waiting', jsonb_build_object(
        'leave', (SELECT count(*)::int FROM public.app_hr_leave_requests lr WHERE lr.employee_id = e.id AND lr.status = 'requested' AND lr.starts_on <= pe AND lr.ends_on >= p_period),
        'time', (SELECT count(*)::int FROM public.app_hr_time_entries x WHERE x.employee_id = e.id AND x.status = 'recorded' AND x.work_date BETWEEN p_period AND pe),
        'corrections', (SELECT count(*)::int FROM public.app_hr_time_corrections c JOIN public.app_hr_time_entries x ON x.id = c.entry_id
          WHERE x.employee_id = e.id AND c.status = 'requested' AND x.work_date BETWEEN p_period AND pe))));
  END LOOP;
  RETURN v_out;
END $$;

CREATE FUNCTION app_private.hr_pack_json(pk public.app_hr_pay_packs, p_rows boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', pk.id, 'period', to_char(pk.period_start, 'YYYY-MM'), 'period_start', pk.period_start, 'revision', pk.revision,
    'kind', pk.kind, 'adjusts', (SELECT jsonb_build_object('id', a.id, 'revision', a.revision) FROM public.app_hr_pay_packs a WHERE a.id = pk.adjusts_pack_id),
    'status', pk.status, 'row_count', pk.row_count, 'rows_sha256', pk.rows_sha256, 'totals', pk.totals, 'warnings', pk.warnings,
    'export_file_id', pk.export_file_id, 'export_name', (SELECT f.original_name FROM public.files f WHERE f.id = pk.export_file_id),
    'frozen_by', app_private.person_json(pk.frozen_by), 'frozen_at', pk.frozen_at,
    'received_by', app_private.person_json(pk.received_by), 'received_at', pk.received_at, 'receipt_reference', pk.receipt_reference,
    'receipt_note', pk.receipt_note, 'version', pk.version,
    'can', jsonb_build_object(
      'export', pk.status = 'frozen' AND app_private.hr_holds('hr.paypacks.prepare'),
      'receive', pk.status = 'frozen' AND app_private.hr_holds('hr.paypacks.receive') AND pk.frozen_by IS DISTINCT FROM app_private.hr_actor()))
  || CASE WHEN p_rows THEN jsonb_build_object('rows', coalesce((SELECT jsonb_agg(rw.line || jsonb_build_object('previous', rw.previous)
         ORDER BY upper(rw.line->>'employee_number')) FROM public.app_hr_pay_pack_rows rw WHERE rw.pack_id = pk.id), '[]'::jsonb))
     ELSE '{}'::jsonb END $$;

CREATE FUNCTION app_private.hr_pack_totals(p_lines jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('people', count(*) FILTER (WHERE NOT coalesce((l->>'removed')::boolean, false)),
    'joined', count(*) FILTER (WHERE l->>'joined_on' IS NOT NULL), 'leaving', count(*) FILTER (WHERE coalesce((l->>'final')::boolean, false)),
    'unpaid_days', coalesce(sum((l->>'unpaid_days')::int), 0), 'three_quarter_pay_days', coalesce(sum((l->>'three_quarter_pay_days')::int), 0),
    'overtime_minutes', coalesce(sum((l->>'overtime_minutes')::int), 0),
    'waiting', coalesce(sum((l->'waiting'->>'leave')::int + (l->'waiting'->>'time')::int + (l->'waiting'->>'corrections')::int), 0))
  FROM jsonb_array_elements(p_lines) l $$;

CREATE FUNCTION public.app_hr_packs() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT (app_private.hr_holds('hr.paypacks.prepare') OR app_private.hr_holds('hr.paypacks.receive')) THEN
    RAISE EXCEPTION 'permission_required: hr.paypacks.prepare' USING ERRCODE = 'WS403';
  END IF;
  RETURN jsonb_build_object('packs', coalesce((SELECT jsonb_agg(app_private.hr_pack_json(pk, false) ORDER BY pk.period_start DESC, pk.revision DESC)
      FROM (SELECT * FROM public.app_hr_pay_packs ORDER BY period_start DESC, revision DESC LIMIT 60) pk), '[]'::jsonb),
    'can', jsonb_build_object('prepare', app_private.hr_holds('hr.paypacks.prepare'), 'receive', app_private.hr_holds('hr.paypacks.receive')));
END $$;

CREATE FUNCTION public.app_hr_pack(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pk public.app_hr_pay_packs;
BEGIN
  PERFORM app_private.gw_signed_in();
  IF NOT (app_private.hr_holds('hr.paypacks.prepare') OR app_private.hr_holds('hr.paypacks.receive')) THEN
    RAISE EXCEPTION 'permission_required: hr.paypacks.prepare' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO pk FROM public.app_hr_pay_packs WHERE id = p_id;
  IF pk.id IS NULL THEN RAISE EXCEPTION 'not_found: pay pack' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.hr_pack_json(pk, true);
END $$;

-- Freezing the same month twice with nothing changed returns the same revision. A received pack
-- never changes: what moved afterwards goes into a linked adjustment pack.
CREATE FUNCTION public.app_hr_pack_freeze(p_period text, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.paypacks.prepare'); ps date; lines jsonb; sha text; latest public.app_hr_pay_packs;
  accepted public.app_hr_pay_packs; pk public.app_hr_pay_packs; eff jsonb := '{}'::jsonb; diff jsonb := '[]'::jsonb; rk text := app_private.hr_text(p_request_key, 80);
  l jsonb; rw record; k text;
BEGIN
  PERFORM app_private.hr_require_on();
  IF coalesce(p_period, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'invalid_field: period (YYYY-MM)' USING ERRCODE = 'WS422'; END IF;
  ps := (p_period || '-01')::date;
  IF ps > date_trunc('month', app_private.gw_today())::date THEN RAISE EXCEPTION 'period_future: a month is frozen once it has begun' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.hr_lock('pack:' || ps);
  IF rk IS NOT NULL THEN
    SELECT * INTO pk FROM public.app_hr_pay_packs WHERE frozen_by = me AND request_key = rk;
    IF pk.id IS NOT NULL THEN RETURN app_private.hr_pack_json(pk, false) || jsonb_build_object('repeated', true); END IF;
  END IF;
  lines := app_private.hr_pack_lines(ps);
  SELECT * INTO latest FROM public.app_hr_pay_packs WHERE period_start = ps ORDER BY revision DESC LIMIT 1;
  SELECT * INTO accepted FROM public.app_hr_pay_packs WHERE period_start = ps AND status = 'accepted' ORDER BY revision DESC LIMIT 1;
  IF accepted.id IS NULL THEN
    sha := encode(sha256(convert_to(lines::text, 'UTF8')), 'hex');
    IF latest.status = 'frozen' AND latest.kind = 'regular' AND latest.rows_sha256 = sha THEN
      RETURN app_private.hr_pack_json(latest, false) || jsonb_build_object('repeated', true);
    END IF;
    IF latest.status = 'frozen' THEN UPDATE public.app_hr_pay_packs SET status = 'superseded', version = version + 1 WHERE id = latest.id; END IF;
    INSERT INTO public.app_hr_pay_packs(period_start, revision, kind, row_count, rows_sha256, totals, warnings, frozen_by, request_key)
    VALUES (ps, coalesce(latest.revision, 0) + 1, 'regular', jsonb_array_length(lines), sha, app_private.hr_pack_totals(lines),
      CASE WHEN (app_private.hr_pack_totals(lines)->>'waiting')::int > 0 THEN '["items_waiting"]'::jsonb ELSE '[]'::jsonb END, me, rk)
    RETURNING * INTO pk;
    INSERT INTO public.app_hr_pay_pack_rows(pack_id, employee_id, line) SELECT pk.id, (x->>'employee_id')::uuid, x FROM jsonb_array_elements(lines) x;
  ELSE
    -- What the received packs say now, person by person: the regular pack and every received adjustment.
    FOR rw IN SELECT r.employee_id, r.line FROM public.app_hr_pay_pack_rows r JOIN public.app_hr_pay_packs p ON p.id = r.pack_id
               WHERE p.period_start = ps AND p.status = 'accepted' ORDER BY p.revision LOOP
      eff := CASE WHEN coalesce((rw.line->>'removed')::boolean, false) THEN eff - rw.employee_id::text ELSE eff || jsonb_build_object(rw.employee_id::text, rw.line) END;
    END LOOP;
    FOR l IN SELECT * FROM jsonb_array_elements(lines) LOOP
      IF eff->(l->>'employee_id') IS DISTINCT FROM l THEN diff := diff || jsonb_build_array(l); END IF;
    END LOOP;
    FOR k IN SELECT jsonb_object_keys(eff) LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'employee_id' = k) THEN
        diff := diff || jsonb_build_array(jsonb_build_object('employee_id', k, 'employee_number', eff->k->>'employee_number',
          'name_ar', eff->k->>'name_ar', 'name_en', eff->k->>'name_en', 'removed', true));
      END IF;
    END LOOP;
    IF jsonb_array_length(diff) = 0 THEN
      RETURN app_private.hr_pack_json(accepted, false) || jsonb_build_object('repeated', true, 'nothing_changed', true);
    END IF;
    sha := encode(sha256(convert_to(diff::text, 'UTF8')), 'hex');
    IF latest.status = 'frozen' AND latest.kind = 'adjustment' AND latest.rows_sha256 = sha THEN
      RETURN app_private.hr_pack_json(latest, false) || jsonb_build_object('repeated', true);
    END IF;
    IF latest.status = 'frozen' THEN UPDATE public.app_hr_pay_packs SET status = 'superseded', version = version + 1 WHERE id = latest.id; END IF;
    INSERT INTO public.app_hr_pay_packs(period_start, revision, kind, adjusts_pack_id, row_count, rows_sha256, totals, warnings, frozen_by, request_key)
    VALUES (ps, latest.revision + 1, 'adjustment', accepted.id, jsonb_array_length(diff), sha, app_private.hr_pack_totals(diff),
      CASE WHEN (app_private.hr_pack_totals(diff)->>'waiting')::int > 0 THEN '["items_waiting"]'::jsonb ELSE '[]'::jsonb END, me, rk)
    RETURNING * INTO pk;
    INSERT INTO public.app_hr_pay_pack_rows(pack_id, employee_id, line, previous)
    SELECT pk.id, (x->>'employee_id')::uuid, x, eff->(x->>'employee_id') FROM jsonb_array_elements(diff) x;
  END IF;
  PERFORM app_private.hr_log('pack', pk.id, 'frozen', NULL, jsonb_build_object('period', p_period, 'revision', pk.revision, 'kind', pk.kind, 'rows', pk.row_count));
  RETURN app_private.hr_pack_json(pk, false) || jsonb_build_object('repeated', false);
END $$;

-- The export (built in the browser and uploaded as a named file) goes with the frozen pack.
CREATE FUNCTION public.app_hr_pack_export(p_id uuid, p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.paypacks.prepare'); pk public.app_hr_pay_packs;
BEGIN
  PERFORM app_private.hr_require_on();
  SELECT * INTO pk FROM public.app_hr_pay_packs WHERE id = p_id FOR UPDATE;
  IF pk.id IS NULL THEN RAISE EXCEPTION 'not_found: pay pack' USING ERRCODE = 'WS404'; END IF;
  IF pk.export_file_id IS NOT DISTINCT FROM p_file THEN RETURN app_private.hr_pack_json(pk, false) || jsonb_build_object('repeated', true); END IF;
  IF pk.status <> 'frozen' THEN RAISE EXCEPTION 'status_invalid: this pack is %', pk.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_hr_pay_packs SET export_file_id = p_file, version = version + 1 WHERE id = pk.id RETURNING * INTO pk;
  PERFORM app_private.hr_log('pack', pk.id, 'exported', NULL, jsonb_build_object('file_id', p_file));
  RETURN app_private.hr_pack_json(pk, false) || jsonb_build_object('repeated', false);
END $$;

-- The payroll reviewer accepts or rejects a frozen pack with a reference. A second person: not
-- whoever froze it.
CREATE FUNCTION public.app_hr_pack_receive(p_id uuid, p_outcome text, p_reference text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.paypacks.receive'); pk public.app_hr_pay_packs; ref text := app_private.hr_text(p_reference, 120);
  v_note text := app_private.hr_text(p_note, 1000);
BEGIN
  PERFORM app_private.hr_require_on();
  SELECT * INTO pk FROM public.app_hr_pay_packs WHERE id = p_id FOR UPDATE;
  IF pk.id IS NULL THEN RAISE EXCEPTION 'not_found: pay pack' USING ERRCODE = 'WS404'; END IF;
  IF p_outcome NOT IN ('accepted', 'rejected') THEN RAISE EXCEPTION 'invalid_field: outcome' USING ERRCODE = 'WS422'; END IF;
  IF pk.status = p_outcome AND pk.receipt_reference = ref AND pk.received_by = me THEN
    RETURN app_private.hr_pack_json(pk, false) || jsonb_build_object('repeated', true);
  END IF;
  IF pk.status <> 'frozen' THEN RAISE EXCEPTION 'status_invalid: this pack is %', pk.status USING ERRCODE = 'WS409'; END IF;
  IF pk.frozen_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than who froze it records the receipt' USING ERRCODE = 'WS403'; END IF;
  IF pk.export_file_id IS NULL THEN RAISE EXCEPTION 'export_missing: the pack has no export yet' USING ERRCODE = 'WS409'; END IF;
  IF ref IS NULL THEN RAISE EXCEPTION 'reference_required: the payroll reference' USING ERRCODE = 'WS422'; END IF;
  IF p_outcome = 'rejected' AND v_note IS NULL THEN RAISE EXCEPTION 'reason_required: say what is wrong' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_hr_pay_packs SET status = p_outcome, received_by = me, received_at = now(), receipt_reference = ref, receipt_note = v_note,
    version = version + 1 WHERE id = pk.id RETURNING * INTO pk;
  PERFORM app_private.hr_log('pack', pk.id, 'receipt_' || p_outcome, NULL, jsonb_build_object('reference', ref, 'revision', pk.revision), v_note);
  RETURN app_private.hr_pack_json(pk, false) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- My HR, Today, history
CREATE FUNCTION public.app_hr_my() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); e public.app_hr_employees;
BEGIN
  SELECT * INTO e FROM public.app_hr_employees WHERE user_id = me;
  RETURN jsonb_build_object(
    'employee', CASE WHEN e.id IS NULL THEN NULL ELSE app_private.hr_employee_json(e) END,
    'balance', CASE WHEN e.status IN ('active', 'leaving') THEN app_private.hr_balance_json(e.id, app_private.gw_today()) END,
    'leave', coalesce((SELECT jsonb_agg(app_private.hr_leave_json(r) ORDER BY r.starts_on DESC) FROM (
        SELECT * FROM public.app_hr_leave_requests r WHERE r.employee_id = e.id ORDER BY r.starts_on DESC LIMIT 40) r), '[]'::jsonb),
    'time', coalesce((SELECT jsonb_agg(app_private.hr_time_json(x) ORDER BY x.work_date DESC) FROM public.app_hr_time_entries x
        WHERE x.employee_id = e.id AND x.work_date >= app_private.gw_today() - 45), '[]'::jsonb),
    'assignments', coalesce((SELECT jsonb_agg(app_private.hr_assignment_json(a) ORDER BY a.from_date) FROM public.app_hr_assignments a
        WHERE a.employee_id = e.id AND a.status = 'active' AND coalesce(a.to_date, app_private.gw_today()) >= app_private.gw_today()), '[]'::jsonb),
    -- Checklist items someone gave this person to do.
    'tasks', coalesce((SELECT jsonb_agg(app_private.hr_task_json(t) || jsonb_build_object('case', jsonb_build_object('id', c.id, 'kind', c.kind,
          'target_date', c.target_date, 'employee', app_private.hr_brief(c.employee_id))) ORDER BY t.due_on NULLS LAST)
        FROM public.app_hr_case_tasks t JOIN public.app_hr_cases c ON c.id = t.case_id
        WHERE t.owner_user_id = me AND t.status = 'open' AND t.link = 'none' AND c.status = 'open'), '[]'::jsonb),
    'can', jsonb_build_object('leave', app_private.hr_holds('hr.leave.request') AND e.id IS NOT NULL,
      'time', app_private.hr_holds('hr.time.record') AND e.id IS NOT NULL));
END $$;

CREATE FUNCTION public.app_hr_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.today.view'); today date := app_private.gw_today(); v_out jsonb := '{}'::jsonb;
BEGIN
  IF app_private.hr_holds('hr.leave.approve') THEN
    v_out := v_out || jsonb_build_object('leave_to_approve', (SELECT count(*)::int FROM public.app_hr_leave_requests r WHERE r.status = 'requested'
      AND NOT app_private.hr_is_me(r.employee_id) AND app_private.hr_sees('hr.leave.approve', r.employee_id)));
  END IF;
  IF app_private.hr_holds('hr.leave.validate') THEN
    v_out := v_out || jsonb_build_object('leave_to_validate', (SELECT count(*)::int FROM public.app_hr_leave_requests r WHERE r.status = 'approved'
      AND NOT app_private.hr_is_me(r.employee_id)));
  END IF;
  IF app_private.hr_holds('hr.time.approve') THEN
    v_out := v_out || jsonb_build_object('time_to_approve', (SELECT count(*)::int FROM public.app_hr_time_entries x WHERE x.status = 'recorded'
      AND NOT app_private.hr_is_me(x.employee_id) AND app_private.hr_sees('hr.time.approve', x.employee_id))
      + (SELECT count(*)::int FROM public.app_hr_time_corrections c JOIN public.app_hr_time_entries x ON x.id = c.entry_id WHERE c.status = 'requested'
      AND NOT app_private.hr_is_me(x.employee_id) AND app_private.hr_sees('hr.time.approve', x.employee_id)));
  END IF;
  IF app_private.hr_holds('hr.jobs.approve') THEN
    v_out := v_out || jsonb_build_object('jobs_to_approve', (SELECT count(*)::int FROM public.app_hr_jobs j WHERE j.status = 'submitted'
      AND (j.requested_by IS DISTINCT FROM me OR app_private.is_system_owner())));
  END IF;
  IF app_private.hr_holds('hr.cases.manage') THEN
    v_out := v_out || jsonb_build_object('cases_open', (SELECT count(*)::int FROM public.app_hr_cases WHERE status = 'open'),
      'tasks_overdue', (SELECT count(*)::int FROM public.app_hr_case_tasks t JOIN public.app_hr_cases c ON c.id = t.case_id
        WHERE c.status = 'open' AND t.status = 'open' AND t.due_on < today),
      'reviews_back', (SELECT count(*)::int FROM public.app_handoffs h JOIN public.app_hr_cases c ON c.id = h.source_id
        WHERE h.type = 'hr_terms_review' AND c.status = 'open' AND h.status IN ('answered', 'refused') AND h.outcome IS DISTINCT FROM 'cleared'));
  END IF;
  IF app_private.hr_holds('hr.paypacks.receive') THEN
    v_out := v_out || jsonb_build_object('packs_to_receive', (SELECT count(*)::int FROM public.app_hr_pay_packs p WHERE p.status = 'frozen' AND p.frozen_by IS DISTINCT FROM me));
  END IF;
  IF app_private.hr_holds('hr.assignments.manage') THEN
    v_out := v_out || jsonb_build_object('cover_needed', (SELECT count(*)::int FROM public.app_hr_cover WHERE status = 'needed'));
  END IF;
  IF app_private.hr_holds('hr.people.sensitive') THEN
    v_out := v_out || jsonb_build_object('ids_expiring', (SELECT count(*)::int FROM public.app_hr_sensitive s JOIN public.app_hr_employees e ON e.id = s.employee_id
      WHERE e.status <> 'left' AND s.id_expiry IS NOT NULL AND s.id_expiry <= today + 60));
  END IF;
  IF app_private.handoff_side('hr_access', 'to') THEN
    -- The receiving key's reach, worked out once for the count.
    v_out := v_out || jsonb_build_object('access_requests', (WITH rr AS MATERIALIZED (SELECT app_private.hr_handoff_reach() AS r)
      SELECT count(*)::int FROM public.app_handoffs h CROSS JOIN rr WHERE h.type = 'hr_access' AND h.status IN ('open', 'accepted')
        AND app_private.hr_reached(h, rr.r, 'to')));
  END IF;
  RETURN v_out || jsonb_build_object('my_tasks', (SELECT count(*)::int FROM public.app_hr_case_tasks t JOIN public.app_hr_cases c ON c.id = t.case_id
      WHERE t.owner_user_id = me AND t.status = 'open' AND t.link = 'none' AND c.status = 'open'),
    'my_leave_waiting', (SELECT count(*)::int FROM public.app_hr_leave_requests r WHERE app_private.hr_is_me(r.employee_id) AND r.status = 'requested'),
    'today', today, 'enabled', app_private.workspace_on('hr'));
END $$;

CREATE FUNCTION public.app_hr_history(p_entity text, p_id uuid, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_require('hr.history.view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', l.at, 'by', app_private.person_json(l.actor_id), 'entity', l.entity, 'entity_id', l.entity_id,
      'action', l.action, 'details', l.details, 'reason', l.reason) ORDER BY l.at DESC, l.id DESC) FROM (
    SELECT * FROM public.app_hr_log l
     WHERE (p_entity = 'employee' AND l.employee_id = p_id)
        -- Settings and the leave policy share one history.
        OR (p_entity = 'settings' AND l.entity IN ('settings', 'leave_type'))
        OR (p_entity NOT IN ('employee', 'settings') AND l.entity = p_entity AND (p_id IS NULL OR l.entity_id = p_id))
     ORDER BY l.at DESC, l.id DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) l), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.hr_check_version(integer, integer), app_private.hr_employee(uuid), app_private.hr_brief(uuid),
  app_private.hr_is_me(uuid), app_private.hr_project_name(uuid), app_private.hr_lock(text), app_private.hr_holiday_dates(date, date),
  app_private.hr_counted_dates(text, date, date), app_private.hr_count_days(text, date, date), app_private.hr_default_end(text, date),
  app_private.hr_service_start(uuid), app_private.hr_leave_year_start(uuid, date), app_private.hr_entitlement(uuid, date),
  app_private.hr_balance(uuid, date), app_private.hr_balance_json(uuid, date), app_private.hr_sick_split(uuid, date, integer, uuid),
  app_private.hr_leave_check(uuid, text, date, date, date, uuid), app_private.hr_employee_json(public.app_hr_employees),
  app_private.hr_leave_full(public.app_hr_leave_requests), app_private.hr_leave_json(public.app_hr_leave_requests),
  app_private.hr_handoff_reach(), app_private.hr_reached(public.app_handoffs, jsonb, text), app_private.hr_handoff_can(public.app_handoffs, jsonb),
  app_private.hr_task_state(public.app_hr_case_tasks, jsonb), app_private.hr_task_json(public.app_hr_case_tasks, jsonb), app_private.hr_job_json(public.app_hr_jobs),
  app_private.hr_assignment_json(public.app_hr_assignments), app_private.hr_tasks_template_valid(jsonb), app_private.hr_file_key(text),
  app_private.hr_case_json(public.app_hr_cases, jsonb), app_private.hr_case_seed(public.app_hr_cases), app_private.hr_send_access(public.app_hr_case_tasks, text, date),
  app_private.hr_sales_absence(public.app_hr_leave_requests, boolean), app_private.hr_leave_reverse(public.app_hr_leave_requests, text),
  app_private.hr_time_json(public.app_hr_time_entries), app_private.hr_pack_lines(date), app_private.hr_pack_json(public.app_hr_pay_packs, boolean),
  app_private.hr_pack_totals(jsonb)
  FROM PUBLIC, anon, authenticated;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_hr_settings()', 'app_hr_settings_save(jsonb, boolean, text)', 'app_hr_leave_types()',
    'app_hr_leave_type_save(text, integer, jsonb)', 'app_hr_people(jsonb)', 'app_hr_person(uuid)', 'app_hr_person_save(uuid, integer, jsonb, text)',
    'app_hr_sensitive_save(uuid, integer, jsonb)', 'app_hr_file_add(uuid, text, uuid)', 'app_hr_file_remove(uuid, text)', 'app_hr_staff()',
    'app_hr_places()', 'app_hr_jobs(jsonb)', 'app_hr_job_action(text, jsonb)', 'app_hr_cases(jsonb)', 'app_hr_case(uuid)',
    'app_hr_case_action(text, jsonb)', 'app_hr_access_requests(text[])', 'app_hr_access_answer(uuid, text, text)', 'app_hr_terms_for_review(uuid)',
    'app_hr_assignments(jsonb)', 'app_hr_assignment_action(text, jsonb)', 'app_hr_availability(date, date)',
    'app_hr_cover_decide(uuid, integer, text, uuid, text)', 'app_hr_leave(jsonb)', 'app_hr_leave_preview(uuid, text, date, date, date)',
    'app_hr_leave_action(text, jsonb)', 'app_hr_time(jsonb)', 'app_hr_time_action(text, jsonb)', 'app_hr_packs()', 'app_hr_pack(uuid)',
    'app_hr_pack_freeze(text, text)', 'app_hr_pack_export(uuid, uuid)', 'app_hr_pack_receive(uuid, text, text, text)', 'app_hr_my()',
    'app_hr_today()', 'app_hr_history(text, uuid, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;
