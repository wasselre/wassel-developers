-- The manager board's reads and settings. Every number is computed here; the screen computes none.
--
-- board_events is the one list of what happened: each new lead, qualified client, call to a lead,
-- appointment, visit, reservation, sale and task due is one row with its client, its person and
-- its time. The pipeline, the measures, the per-person table and the lists behind each figure all
-- read it, so a figure and its list cannot disagree. Test numbers are left out (dashboard_ignored).
--
-- Zones and their keys:
--   app_sales_board_attention()      board.attention.view    what needs the manager now
--   app_sales_board_performance()    board.performance.view  pipeline, measures, people
--   app_sales_board_drill()          board.performance.view  the list behind a figure
--   app_sales_alarm_board()          board.alarms.view       (20261102250200)
--   app_sales_board_settings[_save]  board.settings.manage   alarm rules and targets
-- Own and team read the rows of those people; a person may be picked only inside that scope.
--
-- "Not measured" stays honest: a rate with nothing behind it is NULL, never 0 or 100.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- targets
CREATE FUNCTION app_private.board_metrics() RETURNS TABLE (metric text, kind text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT * FROM (VALUES
  ('new_leads', 'count'), ('appointments', 'count'), ('visits', 'count'), ('reservations', 'count'), ('sales', 'count'),
  ('tasks_on_time', 'pct'), ('attendance', 'pct'),
  ('message_reply', 'pct'), ('new_lead_first_call', 'pct'), ('missed_call_callback', 'pct'), ('inbound_call_answer', 'pct')) v(metric, kind) $$;

-- A person's target: their own, else the highest of their roles'. A percentage then falls back to
-- the team's, and for the four service standards to the rule's own target. A monthly count does
-- not: the team's number is not one person's. No person: the team's row, else the sum of people's.
CREATE FUNCTION app_private.board_target(p_ws uuid, p_metric text, p_person uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE v numeric; kind text := (SELECT m.kind FROM app_private.board_metrics() m WHERE m.metric = p_metric);
BEGIN
  IF p_person IS NOT NULL THEN
    SELECT t.value INTO v FROM public.app_sales_targets t WHERE t.workspace_id = p_ws AND t.metric = p_metric AND t.subject = 'person' AND t.user_id = p_person;
    IF v IS NOT NULL THEN RETURN v; END IF;
    SELECT max(t.value) INTO v FROM public.app_sales_targets t WHERE t.workspace_id = p_ws AND t.metric = p_metric AND t.subject = 'role'
       AND t.role_id IN (SELECT app_private.user_role_ids(p_ws, p_person));
    IF v IS NOT NULL OR kind = 'count' THEN RETURN v; END IF;
  END IF;
  SELECT t.value INTO v FROM public.app_sales_targets t WHERE t.workspace_id = p_ws AND t.metric = p_metric AND t.subject = 'team';
  IF v IS NOT NULL THEN RETURN v; END IF;
  IF kind = 'pct' THEN
    RETURN (SELECT r.target_pct FROM public.app_service_rules r WHERE r.workspace_id = p_ws AND r.what = p_metric AND r.enabled ORDER BY r.sort LIMIT 1);
  END IF;
  IF p_person IS NULL AND kind = 'count' THEN
    SELECT sum(app_private.board_target(p_ws, p_metric, m.user_id)) INTO v FROM public.app_workspace_members m WHERE m.workspace_id = p_ws AND m.status = 'active';
  END IF;
  RETURN v;
END $$;

-- How much of a monthly target a date range holds, month by month in the workspace's time zone.
CREATE FUNCTION app_private.board_month_share(p_from timestamptz, p_to timestamptz, p_tz text) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT sum((least(d1, m + interval '1 month')::date - greatest(d0, m)::date)::numeric / ((m + interval '1 month')::date - m::date))
  FROM (SELECT (p_from AT TIME ZONE p_tz)::date AS d0, ((p_to - interval '1 second') AT TIME ZONE p_tz)::date + 1 AS d1) r,
       LATERAL generate_series(date_trunc('month', r.d0::timestamp), date_trunc('month', (r.d1 - 1)::timestamp), interval '1 month') m $$;

-- ---------------------------------------------------------------- what happened
CREATE FUNCTION app_private.board_client_bucket(p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE
  WHEN coalesce(p_data->>'is_retired', 'false') = 'true' THEN 'retired'
  WHEN p_data->>'client_stage' = 'مغلق ناجح' THEN 'won'
  WHEN p_data->>'client_stage' = 'الإفراغ' THEN 'transfer'
  WHEN p_data->>'client_stage' = 'تمويل' THEN 'financing'
  WHEN p_data->>'client_stage' = 'حجز' THEN 'reservation'
  WHEN p_data->>'client_stage' = 'طلب حجز' THEN 'reservation_requested'
  WHEN p_data->>'client_stage' = 'زيارة' THEN 'visited'
  WHEN p_data->>'client_stage' = 'موعد زيارة' THEN 'visit_booked'
  WHEN p_data->>'client_stage' = 'خاسر' THEN 'lost'
  WHEN p_data->>'client_stage' = 'غير مؤهل' THEN 'unqualified'
  WHEN p_data->>'client_stage' = 'يريد إيجار' THEN 'rent'
  WHEN p_data->>'client_stage' = 'طلب غير مجاب' THEN 'searching'
  WHEN p_data->>'client_status' IN ('لا يوجد رد', 'غير متجاوب') THEN 'no_answer'
  WHEN p_data->>'client_stage' = 'مهتم' THEN 'interested'
  ELSE 'new' END $$;

-- metric is the kind of event; status says how it went where that matters. Imports count on their
-- real dates, as the home page's key numbers do, and a lead must have arrived in the app.
CREATE FUNCTION app_private.board_events(p_ws uuid, p_from timestamptz, p_to timestamptz, p_now timestamptz)
RETURNS TABLE (metric text, record_id uuid, client_id uuid, at timestamptz, person uuid, status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  tz text := app_private.ws_tz(p_ws);
  cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups');
  am uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  vm uuid := (SELECT id FROM public.models WHERE name = 'visits');
  rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  qualified text[] := ARRAY(SELECT s->>'value' FROM public.app_sales_policy p, jsonb_array_elements(p.catalog->'stages') s
    WHERE p.id AND (s->>'order')::int BETWEEN 1 AND 8);
BEGIN
  RETURN QUERY
  WITH ignored AS MATERIALIZED (SELECT i AS id FROM app_private.dashboard_ignored_clients() i),
  owners AS MATERIALIZED (SELECT c.id, app_private.as_uuid(app_private.sales_id(c.data->'client_owner')) AS owner FROM public.records c WHERE c.model_id = cm),
  raw AS (
    SELECT 'new_lead'::text AS m, c.id AS rid, c.id AS cid, c.created_at AS t, o.owner AS who, NULL::text AS st
      FROM public.records c JOIN owners o ON o.id = c.id
     WHERE c.model_id = cm AND c.created_at >= p_from AND c.created_at < p_to AND NOT c.data ? 'source_import'
    UNION ALL
    -- Qualified: the first move in the range into a stage from «مهتم» up to a closed sale.
    SELECT 'qualified', q.client_id, q.client_id, q.at, o.owner, q.stage
      FROM (SELECT DISTINCT ON (h.client_id) h.client_id, h.at, h.after->>'client_stage' AS stage FROM public.app_record_history h
             WHERE h.model_name = 'clients' AND h.client_id IS NOT NULL AND 'client_stage' = ANY (h.changed) AND h.at >= p_from AND h.at < p_to
               AND h.after->>'client_stage' = ANY (qualified) ORDER BY h.client_id, h.at) q
      JOIN owners o ON o.id = q.client_id
    UNION ALL
    -- A new lead's first call: the Call-button tap, else the result recorded on the first task.
    SELECT 'lead_called', f.id, c.id, coalesce(app_private.ts_or(f.data->>'call_started_at', NULL), app_private.ts_or(f.data->>'actual_datetime', NULL)),
           app_private.as_uuid(app_private.sales_id(f.data->'sales_rep')), NULL
      FROM public.records c JOIN public.records f ON f.model_id = fm AND f.data->>'sales_event_key' = 'initial:' || c.id::text
     WHERE c.model_id = cm AND c.created_at >= p_from AND c.created_at < p_to AND NOT c.data ? 'source_import'
       AND (nullif(f.data->>'call_started_at', '') IS NOT NULL OR f.data->>'followup_status' = 'completed')
    UNION ALL
    SELECT 'appointment', a.id, app_private.as_uuid(app_private.sales_id(a.data->'client_id')), x.t,
           app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')), coalesce(a.data->>'appointment_status', 'scheduled')
      FROM public.records a, LATERAL (SELECT CASE WHEN a.data ? 'source_import' THEN app_private.ts_or(a.data->>'appointment_date', NULL) ELSE a.created_at END AS t) x
     WHERE a.model_id = am AND x.t >= p_from AND x.t < p_to
    UNION ALL
    -- Attendance: appointments due in the range, up to now. A cancelled one was never due.
    SELECT 'attendance', a.id, app_private.as_uuid(app_private.sales_id(a.data->'client_id')), x.t,
           app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')),
           CASE coalesce(a.data->>'appointment_status', 'scheduled') WHEN 'completed' THEN 'attended' WHEN 'no_show' THEN 'no_show' ELSE 'awaiting' END
      FROM public.records a, LATERAL (SELECT app_private.ts_or(a.data->>'appointment_date', NULL) AS t) x
     WHERE a.model_id = am AND x.t >= p_from AND x.t < least(p_to, p_now) AND coalesce(a.data->>'appointment_status', 'scheduled') <> 'cancelled'
       AND coalesce(a.data->>'closed_reason', '') <> 'legacy_unresolved'
    UNION ALL
    SELECT 'visit', v.id, app_private.as_uuid(app_private.sales_id(v.data->'client_id')), x.t, app_private.as_uuid(app_private.sales_id(v.data->'sales_rep')), NULL
      FROM public.records v, LATERAL (SELECT CASE WHEN v.data ? 'source_import' THEN app_private.ts_or(v.data->>'scheduled_datetime', NULL) ELSE v.created_at END AS t) x
     WHERE v.model_id = vm AND x.t >= p_from AND x.t < p_to
    UNION ALL
    SELECT 'reservation_requested', r.id, app_private.inventory_id(r.data->'client_id'), r.created_at, app_private.inventory_id(r.data->'sales_rep'), r.data->>'reservation_status'
      FROM public.records r WHERE r.model_id = rm AND r.created_at >= p_from AND r.created_at < p_to
    UNION ALL
    SELECT 'reservation', r.id, app_private.inventory_id(r.data->'client_id'), x.t, app_private.inventory_id(r.data->'sales_rep'), r.data->>'reservation_status'
      FROM public.records r, LATERAL (SELECT app_private.ts_or(r.data->>'confirmed_at', NULL) AS t) x
     WHERE r.model_id = rm AND x.t >= p_from AND x.t < p_to
    UNION ALL
    SELECT 'sale', r.id, app_private.inventory_id(r.data->'client_id'), x.t, app_private.inventory_id(r.data->'sales_rep'), r.data->>'reservation_status'
      FROM public.records r, LATERAL (SELECT app_private.ts_or(r.data->>'sold_at', NULL) AS t) x
     WHERE r.model_id = rm AND x.t >= p_from AND x.t < p_to
    UNION ALL
    -- Tasks due in the range. On time means done by the end of the due day: done before the
    -- minute says little, because results are recorded hours after the work.
    SELECT 'task_due', f.id, app_private.as_uuid(app_private.sales_id(f.data->'client_id')), x.due, app_private.as_uuid(app_private.sales_id(f.data->'sales_rep')),
      CASE WHEN f.data->>'followup_status' = 'completed' THEN
             CASE WHEN (app_private.ts_or(f.data->>'actual_datetime', f.updated_at) AT TIME ZONE tz)::date <= (x.due AT TIME ZONE tz)::date THEN 'on_time' ELSE 'late' END
           WHEN (p_now AT TIME ZONE tz)::date > (x.due AT TIME ZONE tz)::date THEN 'not_done'
           ELSE 'pending' END
      FROM public.records f, LATERAL (SELECT app_private.ts_or(f.data->>'scheduled_datetime', NULL) AS due) x
     WHERE f.model_id = fm AND x.due >= p_from AND x.due < p_to AND coalesce(f.data->>'followup_status', 'open') NOT IN ('cancelled', 'skipped')
       AND coalesce(app_private.sales_id(f.data->'followup_type'), '') <> 'quality_review')
  SELECT w.m, w.rid, w.cid, w.t, w.who, w.st FROM raw w
  WHERE w.t IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ignored i WHERE i.id = w.cid);
END $$;

-- One JSON object of counts for a person list (p_people NULL: everyone).
CREATE FUNCTION app_private.board_outcomes(p_ws uuid, p_from timestamptz, p_to timestamptz, p_people uuid[], p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  WITH e AS MATERIALIZED (SELECT * FROM app_private.board_events(p_ws, p_from, p_to, p_now) x WHERE p_people IS NULL OR x.person = ANY (p_people))
  SELECT jsonb_build_object(
    'new_leads', (SELECT count(*) FROM e WHERE metric = 'new_lead'),
    'leads_called', (SELECT count(DISTINCT client_id) FROM e WHERE metric = 'lead_called'),
    'appointments', (SELECT count(*) FROM e WHERE metric = 'appointment'),
    'appointments_cancelled', (SELECT count(*) FROM e WHERE metric = 'appointment' AND status = 'cancelled'),
    'visits', (SELECT count(*) FROM e WHERE metric = 'visit'),
    'attendance', jsonb_build_object(
      'due', (SELECT count(*) FROM e WHERE metric = 'attendance'),
      'attended', (SELECT count(*) FROM e WHERE metric = 'attendance' AND status = 'attended'),
      'no_show', (SELECT count(*) FROM e WHERE metric = 'attendance' AND status = 'no_show'),
      'awaiting', (SELECT count(*) FROM e WHERE metric = 'attendance' AND status = 'awaiting'),
      'decided', (SELECT count(*) FROM e WHERE metric = 'attendance' AND status IN ('attended', 'no_show')),
      'pct', app_private.lz_pct((SELECT count(*) FROM e WHERE metric = 'attendance' AND status = 'attended'),
                                (SELECT count(*) FROM e WHERE metric = 'attendance' AND status IN ('attended', 'no_show')))),
    'reservations_requested', (SELECT count(*) FROM e WHERE metric = 'reservation_requested'),
    'reservations', (SELECT count(*) FROM e WHERE metric = 'reservation'),
    'sales', (SELECT count(*) FROM e WHERE metric = 'sale'),
    'tasks', jsonb_build_object(
      'due', (SELECT count(*) FROM e WHERE metric = 'task_due'),
      'on_time', (SELECT count(*) FROM e WHERE metric = 'task_due' AND status = 'on_time'),
      'late', (SELECT count(*) FROM e WHERE metric = 'task_due' AND status = 'late'),
      'not_done', (SELECT count(*) FROM e WHERE metric = 'task_due' AND status = 'not_done'),
      'pending', (SELECT count(*) FROM e WHERE metric = 'task_due' AND status = 'pending'),
      'counted', (SELECT count(*) FROM e WHERE metric = 'task_due' AND status IN ('on_time', 'late', 'not_done')),
      'pct', app_private.lz_pct((SELECT count(*) FROM e WHERE metric = 'task_due' AND status = 'on_time'),
                                (SELECT count(*) FROM e WHERE metric = 'task_due' AND status IN ('on_time', 'late', 'not_done'))))) $$;

-- The pipeline in unique clients: a client counts in a stage when its event falls in the range.
CREATE FUNCTION app_private.board_pipeline(p_ws uuid, p_from timestamptz, p_to timestamptz, p_people uuid[], p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  WITH steps(k, metric, ord, next_metric) AS (VALUES
    ('new_leads', 'new_lead', 1, 'qualified'), ('qualified', 'qualified', 2, 'visit'), ('visit', 'visit', 3, 'reservation'),
    ('reservation', 'reservation', 4, 'sale'), ('sale', 'sale', 5, NULL)),
  -- Later moves count up to now, so a client who moved on after the range still shows it.
  ev AS MATERIALIZED (SELECT * FROM app_private.board_events(p_ws, p_from, greatest(p_to, p_now), p_now) x WHERE x.metric IN ('new_lead', 'qualified', 'visit', 'reservation', 'sale')),
  firsts AS (
    SELECT e.metric, e.client_id, min(e.at) AS at FROM ev e
     WHERE e.at < p_to AND e.client_id IS NOT NULL AND (p_people IS NULL OR e.person = ANY (p_people)) GROUP BY 1, 2),
  line AS (
    SELECT s.k, s.ord, f.client_id, EXISTS (SELECT 1 FROM ev n WHERE n.metric = s.next_metric AND n.client_id = f.client_id AND n.at >= f.at) AS moved,
      app_private.board_client_bucket(c.data) AS bucket
    FROM steps s JOIN firsts f ON f.metric = s.metric LEFT JOIN public.records c ON c.id = f.client_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.k, 'clients', (SELECT count(*) FROM line r WHERE r.k = s.k),
      'moved_on', (SELECT count(*) FROM line r WHERE r.k = s.k AND r.moved),
      'where_now', coalesce((SELECT jsonb_object_agg(b.bucket, b.n) FROM (SELECT r.bucket, count(*) AS n FROM line r WHERE r.k = s.k GROUP BY 1) b), '{}'::jsonb)) ORDER BY s.ord), '[]'::jsonb)
  FROM steps s $$;

-- A measure with its target for this view, and whether it meets it. NULL means no verdict.
CREATE FUNCTION app_private.board_verdict(p_value numeric, p_target numeric) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN p_value IS NULL OR p_target IS NULL THEN NULL ELSE p_value >= p_target END $$;

CREATE FUNCTION app_private.board_performance(p_ws uuid, p_from timestamptz, p_to timestamptz, p_people uuid[], p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE
  tz text := app_private.ws_tz(p_ws); len interval := p_to - p_from;
  share numeric := app_private.board_month_share(p_from, p_to, app_private.ws_tz(p_ws));
  one uuid := CASE WHEN cardinality(p_people) = 1 THEN p_people[1] END;
  report jsonb; now_o jsonb; before_o jsonb; targets jsonb; rules jsonb; fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); am uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  people_rows jsonb := '[]'::jsonb;
BEGIN
  report := app_private.lz_report_people(p_ws, p_from, p_to, p_people, p_people IS NULL, p_now);
  now_o := app_private.board_outcomes(p_ws, p_from, p_to, p_people, p_now);
  before_o := app_private.board_outcomes(p_ws, p_from - len, p_from, p_people, p_now);
  -- Monthly targets scaled to the range; percentages as they are.
  SELECT jsonb_object_agg(m.metric, CASE WHEN m.kind = 'count' THEN round(app_private.board_target(p_ws, m.metric, one) * share, 1) ELSE app_private.board_target(p_ws, m.metric, one) END)
    INTO targets FROM app_private.board_metrics() m;
  -- A person's own target on each service standard, and the verdict against it.
  SELECT coalesce(jsonb_agg(r || jsonb_build_object('target_pct', coalesce((targets->>(r->>'what'))::numeric, (r->>'target_pct')::numeric),
      'meets', CASE WHEN (r->>'measured')::boolean THEN app_private.board_verdict((r->>'pct_on_time')::numeric, coalesce((targets->>(r->>'what'))::numeric, (r->>'target_pct')::numeric)) END)), '[]'::jsonb)
    INTO rules FROM jsonb_array_elements(report->'service_rules') r;
  report := report || jsonb_build_object('service_rules', rules);

  IF one IS NULL THEN
    WITH e AS MATERIALIZED (SELECT * FROM app_private.board_events(p_ws, p_from, p_to, p_now) x
       WHERE x.person IS NOT NULL AND (p_people IS NULL OR x.person = ANY (p_people))),
    list AS (
      SELECT m.user_id AS id FROM public.app_workspace_members m
       WHERE m.workspace_id = p_ws AND m.status = 'active' AND (p_people IS NULL OR m.user_id = ANY (p_people))
      UNION
      SELECT DISTINCT x.person FROM e x),
    misses AS (
      SELECT (b->>'user_id')::uuid AS id, sum((b->>'misses')::int) AS misses
        FROM jsonb_array_elements(report->'service_rules') r, jsonb_array_elements(r->'by_person') b WHERE nullif(b->>'user_id', '') IS NOT NULL GROUP BY 1)
    SELECT coalesce(jsonb_agg(row ORDER BY row->>'sort_name'), '[]'::jsonb) INTO people_rows FROM (
      SELECT jsonb_build_object('user', app_private.lz_user_name(l.id), 'sort_name', (SELECT coalesce(nullif(u.name_ar, ''), u.name_en) FROM public.users u WHERE u.id = l.id),
        'new_leads', jsonb_build_object('value', (SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'new_lead'), 'target', round(app_private.board_target(p_ws, 'new_leads', l.id) * share, 1)),
        'appointments', jsonb_build_object('value', (SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'appointment'), 'target', round(app_private.board_target(p_ws, 'appointments', l.id) * share, 1)),
        'visits', jsonb_build_object('value', (SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'visit'), 'target', round(app_private.board_target(p_ws, 'visits', l.id) * share, 1)),
        'reservations', jsonb_build_object('value', (SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'reservation'), 'target', round(app_private.board_target(p_ws, 'reservations', l.id) * share, 1)),
        'sales', jsonb_build_object('value', (SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'sale'), 'target', round(app_private.board_target(p_ws, 'sales', l.id) * share, 1)),
        'tasks_on_time', jsonb_build_object('value', app_private.lz_pct((SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'task_due' AND status = 'on_time'),
            (SELECT count(*) FROM e WHERE e.person = l.id AND metric = 'task_due' AND status IN ('on_time', 'late', 'not_done'))), 'target', app_private.board_target(p_ws, 'tasks_on_time', l.id)),
        'service_misses', coalesce((SELECT m.misses FROM misses m WHERE m.id = l.id), 0)) AS row
      FROM list l) z;
  END IF;

  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'now', p_now, 'timezone', tz, 'previous', jsonb_build_object('from', p_from - len, 'to', p_from),
    'person', CASE WHEN one IS NOT NULL THEN app_private.lz_user_name(one) END, 'show_cohort', len >= interval '28 days',
    'report', report, 'pipeline', app_private.board_pipeline(p_ws, p_from, p_to, p_people, p_now), 'outcomes', now_o, 'previous_outcomes', before_o, 'targets', targets,
    'open_work', jsonb_build_object(
      'unassigned_tasks', (SELECT count(*) FROM public.records t WHERE t.model_id = fm AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
        AND nullif(app_private.sales_id(t.data->'sales_rep'), '') IS NULL AND p_people IS NULL),
      'appointments_ahead', (SELECT count(*) FROM public.records a WHERE a.model_id = am AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
        AND app_private.ts_or(a.data->>'appointment_date', NULL) > p_now AND (p_people IS NULL OR app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')) = ANY (p_people)))),
    'people', people_rows);
END $$;

CREATE FUNCTION public.app_sales_board_performance(p_from timestamptz, p_to timestamptz, p_person uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE people uuid[] := app_private.board_people('board.performance.view', p_person);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Choose a valid date range' USING ERRCODE = 'WS422'; END IF;
  IF p_to - p_from > interval '93 days' THEN RAISE EXCEPTION 'Choose a range of at most 93 days' USING ERRCODE = 'WS422'; END IF;
  RETURN app_private.board_performance(app_private.workspace_of_kind('sales'), p_from, p_to, people, now())
    || jsonb_build_object('scope', app_private.can('sales', 'board.performance.view'));
END $$;

-- The list behind a figure. key is a metric of board_events, optionally metric:status, or one of
-- the open-work lists. Same events, same scope as the figure.
CREATE FUNCTION public.app_sales_board_drill(p_key text, p_from timestamptz, p_to timestamptz, p_person uuid DEFAULT NULL, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); people uuid[] := app_private.board_people('board.performance.view', p_person);
  metric_key text := split_part(p_key, ':', 1); status_key text := nullif(split_part(p_key, ':', 2), ''); off int := greatest(coalesce(p_offset, 0), 0);
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); am uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  total bigint; page jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Choose a valid date range' USING ERRCODE = 'WS422'; END IF;
  IF p_to - p_from > interval '93 days' THEN RAISE EXCEPTION 'Choose a range of at most 93 days' USING ERRCODE = 'WS422'; END IF;
  IF metric_key NOT IN ('new_lead', 'qualified', 'lead_called', 'appointment', 'attendance', 'visit', 'reservation_requested', 'reservation', 'sale', 'task_due', 'unassigned_tasks', 'appointments_ahead') THEN
    RAISE EXCEPTION 'Unknown figure' USING ERRCODE = 'WS422';
  END IF;
  WITH chosen AS MATERIALIZED (
    SELECT e.metric, e.record_id, e.client_id, e.at, e.person, e.status FROM app_private.board_events(ws, p_from, p_to, now()) e
     WHERE metric_key NOT IN ('unassigned_tasks', 'appointments_ahead') AND e.metric = metric_key AND (status_key IS NULL OR e.status = status_key)
       AND (people IS NULL OR e.person = ANY (people))
    UNION ALL
    SELECT 'task_due', t.id, app_private.as_uuid(app_private.sales_id(t.data->'client_id')), app_private.ts_or(t.data->>'scheduled_datetime', NULL), NULL, coalesce(t.data->>'followup_status', 'open')
      FROM public.records t WHERE metric_key = 'unassigned_tasks' AND people IS NULL AND t.model_id = fm AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
       AND nullif(app_private.sales_id(t.data->'sales_rep'), '') IS NULL
    UNION ALL
    SELECT 'appointment', a.id, app_private.as_uuid(app_private.sales_id(a.data->'client_id')), app_private.ts_or(a.data->>'appointment_date', NULL),
           app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')), coalesce(a.data->>'appointment_status', 'scheduled')
      FROM public.records a WHERE metric_key = 'appointments_ahead' AND a.model_id = am AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
       AND app_private.ts_or(a.data->>'appointment_date', NULL) > now()
       AND (people IS NULL OR app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')) = ANY (people)))
  SELECT (SELECT count(*) FROM chosen), (SELECT coalesce(jsonb_agg(jsonb_build_object('metric', x.metric, 'id', x.record_id, 'client_id', x.client_id,
      'client_name', (SELECT c.data->>'client_name' FROM public.records c WHERE c.id = x.client_id), 'at', x.at, 'status', x.status,
      'person', app_private.lz_user_name(x.person)) ORDER BY x.at DESC, x.record_id), '[]'::jsonb)
      FROM (SELECT * FROM chosen ORDER BY at DESC, record_id OFFSET off LIMIT 50) x)
    INTO total, page;
  RETURN jsonb_build_object('key', p_key, 'total', total, 'offset', off, 'page_size', 50, 'rows', page);
END $$;

-- ---------------------------------------------------------------- what needs the manager now
CREATE FUNCTION app_private.board_attention(p_ws uuid, p_people uuid[], p_can_rule boolean, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); st public.app_sales_board_state; ops jsonb := app_private.ws_ops(p_ws);
  escalate_min int := (app_private.sales_config()->>'overdue_escalate_minutes')::int; rulings jsonb; escalations jsonb; overdue jsonb; faults jsonb;
BEGIN
  SELECT * INTO st FROM public.app_sales_board_state WHERE workspace_id = p_ws;
  SELECT coalesce(jsonb_agg(app_private.board_alarm_json(a) ORDER BY coalesce(a.dispute_at, a.exception_at)), '[]'::jsonb) INTO rulings
    FROM public.app_sales_alarms a WHERE p_can_rule AND a.workspace_id = p_ws AND (a.status = 'disputed' OR (a.status = 'snoozed' AND a.exception_ruling IS NULL AND a.exception_reason IS NOT NULL))
      AND app_private.board_alarm_in(a.owner_user_id, p_people);
  SELECT coalesce(jsonb_agg(app_private.board_alarm_json(a) ORDER BY a.is_deal DESC, a.escalated_at), '[]'::jsonb) INTO escalations
    FROM public.app_sales_alarms a WHERE a.workspace_id = p_ws AND a.status = 'open' AND a.escalated_at IS NOT NULL AND app_private.board_alarm_in(a.owner_user_id, p_people);
  -- Tasks past the supervisor's line that no escalated alarm already shows.
  SELECT coalesce(jsonb_agg(jsonb_build_object('task_id', x.id, 'client_id', x.client_id, 'client_name', x.data->>'client_name', 'type', x.type, 'due_at', x.due,
      'age_minutes', round(extract(epoch FROM p_now - x.due) / 60), 'assignee', app_private.lz_user_name(x.rep)) ORDER BY x.due), '[]'::jsonb) INTO overdue
    FROM (SELECT t.id, t.data, nullif(app_private.sales_id(t.data->'client_id'), '') AS client_id, app_private.sales_id(t.data->'followup_type') AS type,
            app_private.as_uuid(app_private.sales_id(t.data->'sales_rep')) AS rep, app_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due
          FROM public.records t WHERE t.model_id = fm AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
            AND coalesce(t.data->>'whatsapp_state', '') <> 'message_sent_waiting_response' AND coalesce(app_private.sales_id(t.data->'followup_type'), '') <> 'quality_review') x
    WHERE x.due + make_interval(mins => escalate_min) <= p_now AND app_private.board_alarm_in(x.rep, p_people)
      AND (x.client_id IS NULL OR NOT app_private.dashboard_ignored(app_private.as_uuid(x.client_id)))
      AND NOT EXISTS (SELECT 1 FROM public.app_sales_alarms a WHERE a.workspace_id = p_ws AND a.subject_type = 'task' AND a.subject_id = x.id::text AND a.status = 'open' AND a.escalated_at IS NOT NULL);
  -- A connection belongs to nobody, so only an all view holds it.
  IF p_people IS NULL THEN
    SELECT jsonb_build_object(
      'channels', coalesce((SELECT jsonb_agg(jsonb_build_object('channel_key', h.channel_key, 'label_en', h.label_en, 'label_ar', h.label_ar, 'status', h.status, 'last_ok_at', h.last_ok_at, 'error', h.error) ORDER BY h.channel_key)
        FROM app_private.channel_health(p_now) h WHERE h.enabled AND h.status IN ('stale', 'error')), '[]'::jsonb),
      'alerts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'severity', a.severity, 'created_at', a.created_at, 'detail', a.detail) ORDER BY a.created_at DESC)
        FROM (SELECT * FROM public.system_alerts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 50) a), '[]'::jsonb)) INTO faults;
  ELSE
    faults := jsonb_build_object('channels', '[]'::jsonb, 'alerts', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('generated_at', p_now, 'last_sweep_at', st.last_sweep_at, 'answers_enabled', st.answers_enabled,
    'capture_enabled', coalesce((ops->'capture'->>'enabled')::boolean, false), 'escalation_mode', ops->'escalation'->>'mode',
    'rulings', rulings, 'escalations', escalations, 'overdue', overdue, 'faults', faults);
END $$;

CREATE FUNCTION public.app_sales_board_attention() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE people uuid[] := app_private.board_people('board.attention.view');
BEGIN
  RETURN app_private.board_attention(app_private.workspace_of_kind('sales'), people, app_private.has('sales', 'board.alarms.rule'), now())
    || jsonb_build_object('scope', app_private.can('sales', 'board.attention.view'));
END $$;

-- The workspace's time zone, and the people a viewer may pick. Any zone's holder may ask; the list
-- follows the scope of the first zone they hold, performance first.
CREATE FUNCTION public.app_sales_board_people() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); people uuid[];
  zone text := (SELECT k FROM unnest(ARRAY['board.performance.view', 'board.alarms.view', 'board.attention.view']) k WHERE app_private.has('sales', k) LIMIT 1);
BEGIN
  IF zone IS NULL THEN RAISE EXCEPTION 'Permission required: board.performance.view' USING ERRCODE = 'WS403'; END IF;
  people := app_private.board_people(zone);
  RETURN jsonb_build_object('timezone', app_private.ws_tz(ws), 'people', coalesce((SELECT jsonb_agg(app_private.lz_user_name(m.user_id) ORDER BY coalesce(nullif(u.name_ar, ''), u.name_en))
    FROM public.app_workspace_members m JOIN public.users u ON u.id = m.user_id AND u.is_active
    WHERE m.workspace_id = ws AND m.status = 'active' AND (people IS NULL OR m.user_id = ANY (people))), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- settings
CREATE FUNCTION public.app_sales_board_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); st public.app_sales_board_state;
BEGIN
  IF NOT app_private.has('sales', 'board.settings.manage') THEN RAISE EXCEPTION 'Permission required: board.settings.manage' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO st FROM public.app_sales_board_state WHERE workspace_id = ws;
  RETURN jsonb_build_object(
    'answers_enabled', st.answers_enabled, 'repeat_alarms', st.repeat_alarms, 'repeat_days', st.repeat_days,
    'dispute_exclusion_days', st.dispute_exclusion_days, 'exception_max_days', st.exception_max_days,
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('rule', r.rule, 'enabled', r.enabled, 'threshold', r.threshold, 'unit', r.unit, 'urgency', r.urgency,
        'escalate_after_minutes', r.escalate_after_minutes) ORDER BY r.sort, r.rule) FROM public.app_sales_alarm_rules r WHERE r.workspace_id = ws), '[]'::jsonb),
    'metrics', (SELECT jsonb_agg(jsonb_build_object('metric', m.metric, 'kind', m.kind, 'team_default', CASE WHEN m.kind = 'pct' THEN app_private.board_target(ws, m.metric, NULL) END)) FROM app_private.board_metrics() m),
    'targets', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'metric', t.metric, 'subject', t.subject, 'role_id', t.role_id, 'user_id', t.user_id, 'value', t.value)) FROM public.app_sales_targets t WHERE t.workspace_id = ws), '[]'::jsonb),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'en', r.name_en, 'ar', r.name_ar) ORDER BY r.name_en) FROM public.app_workspace_roles r WHERE r.workspace_id = ws), '[]'::jsonb),
    'people', coalesce((SELECT jsonb_agg(app_private.lz_user_name(m.user_id)) FROM public.app_workspace_members m WHERE m.workspace_id = ws AND m.status = 'active'), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_sales_board_settings_save(p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); me uuid := app_private.app_user_id(); kind text; v numeric; subj text; role uuid; person uuid; esc int;
BEGIN
  IF NOT app_private.has('sales', 'board.settings.manage') THEN RAISE EXCEPTION 'Permission required: board.settings.manage' USING ERRCODE = 'WS403'; END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN RAISE EXCEPTION 'Nothing to save' USING ERRCODE = 'WS422'; END IF;
  IF p_action = 'rule_save' THEN
    IF NOT EXISTS (SELECT 1 FROM public.app_sales_alarm_rules r WHERE r.workspace_id = ws AND r.rule = p_payload->>'rule') THEN RAISE EXCEPTION 'Unknown rule' USING ERRCODE = 'WS422'; END IF;
    IF jsonb_typeof(p_payload->'threshold') <> 'number' OR (p_payload->>'threshold')::numeric NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Enter a number from 0' USING ERRCODE = 'WS422'; END IF;
    IF p_payload->>'urgency' NOT IN ('now', 'today', 'watch', 'system') THEN RAISE EXCEPTION 'Choose an urgency' USING ERRCODE = 'WS422'; END IF;
    IF jsonb_typeof(p_payload->'enabled') <> 'boolean' THEN RAISE EXCEPTION 'Say whether the rule is on' USING ERRCODE = 'WS422'; END IF;
    IF jsonb_typeof(p_payload->'escalate_after_minutes') = 'number' THEN
      esc := (p_payload->>'escalate_after_minutes')::numeric::int;
      IF esc NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Enter the escalation time in minutes' USING ERRCODE = 'WS422'; END IF;
    END IF;
    UPDATE public.app_sales_alarm_rules SET enabled = (p_payload->>'enabled')::boolean, threshold = (p_payload->>'threshold')::numeric::int, urgency = p_payload->>'urgency',
      escalate_after_minutes = esc, updated_at = now(), updated_by = me WHERE workspace_id = ws AND rule = p_payload->>'rule';
  ELSIF p_action = 'board_save' THEN
    UPDATE public.app_sales_board_state SET
      answers_enabled = coalesce((p_payload->>'answers_enabled')::boolean, answers_enabled),
      repeat_alarms = coalesce((p_payload->>'repeat_alarms')::int, repeat_alarms), repeat_days = coalesce((p_payload->>'repeat_days')::int, repeat_days),
      dispute_exclusion_days = coalesce((p_payload->>'dispute_exclusion_days')::int, dispute_exclusion_days),
      exception_max_days = coalesce((p_payload->>'exception_max_days')::int, exception_max_days), updated_at = now(), updated_by = me
    WHERE workspace_id = ws;
  ELSIF p_action = 'target_save' THEN
    SELECT m.kind INTO kind FROM app_private.board_metrics() m WHERE m.metric = p_payload->>'metric';
    IF kind IS NULL THEN RAISE EXCEPTION 'Unknown measure' USING ERRCODE = 'WS422'; END IF;
    subj := p_payload->>'subject';
    role := app_private.as_uuid(p_payload->>'role_id'); person := app_private.as_uuid(p_payload->>'user_id');
    IF NOT ((subj = 'team' AND role IS NULL AND person IS NULL) OR (subj = 'role' AND person IS NULL AND EXISTS (SELECT 1 FROM public.app_workspace_roles r WHERE r.id = role AND r.workspace_id = ws))
        OR (subj = 'person' AND role IS NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = person))) THEN
      RAISE EXCEPTION 'Choose who this target is for' USING ERRCODE = 'WS422';
    END IF;
    DELETE FROM public.app_sales_targets t WHERE t.workspace_id = ws AND t.metric = p_payload->>'metric' AND t.subject = subj
      AND t.role_id IS NOT DISTINCT FROM role AND t.user_id IS NOT DISTINCT FROM person;
    IF jsonb_typeof(p_payload->'value') = 'number' THEN
      v := (p_payload->>'value')::numeric;
      IF v < 0 OR (kind = 'pct' AND v > 100) THEN RAISE EXCEPTION 'Enter a target from 0%', CASE WHEN kind = 'pct' THEN ' to 100' ELSE '' END USING ERRCODE = 'WS422'; END IF;
      INSERT INTO public.app_sales_targets(workspace_id, metric, subject, role_id, user_id, value, updated_by) VALUES (ws, p_payload->>'metric', subj, role, person, v, me);
    END IF;
  ELSE RAISE EXCEPTION 'Unknown action' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_access_audit(workspace_id, actor_user_id, action, payload) VALUES (ws, me, 'sales_board_settings_save', jsonb_build_object('action', p_action) || p_payload);
  RETURN public.app_sales_board_settings();
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR check_violation THEN
  RAISE EXCEPTION 'Enter valid numbers' USING ERRCODE = 'WS422';
END $$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_private.board_metrics()', 'app_private.board_target(uuid,text,uuid)', 'app_private.board_month_share(timestamptz,timestamptz,text)',
    'app_private.board_client_bucket(jsonb)', 'app_private.board_events(uuid,timestamptz,timestamptz,timestamptz)', 'app_private.board_outcomes(uuid,timestamptz,timestamptz,uuid[],timestamptz)',
    'app_private.board_pipeline(uuid,timestamptz,timestamptz,uuid[],timestamptz)', 'app_private.board_verdict(numeric,numeric)',
    'app_private.board_performance(uuid,timestamptz,timestamptz,uuid[],timestamptz)', 'app_private.board_attention(uuid,uuid[],boolean,timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.app_sales_board_performance(timestamptz,timestamptz,uuid)', 'public.app_sales_board_drill(text,timestamptz,timestamptz,uuid,integer)',
    'public.app_sales_board_attention()', 'public.app_sales_board_people()', 'public.app_sales_board_settings()', 'public.app_sales_board_settings_save(text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;
