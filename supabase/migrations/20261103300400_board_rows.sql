-- From lead to keys, part 5 (wave 4, docs/sales/manager-board.md; Nuzul audit R01): on the manager
-- board every number opens its rows, with the same scope, period and definition, and an unknown
-- denominator stays unknown.
--
-- 1. The pipeline counts unique clients, but its list showed events (a client with two visits was
--    two rows). board_stage_rows is now the one list of the pipeline: one row per client and stage,
--    its first event in the period, whether it moved on and where the client is now. board_pipeline
--    adds it up, and the list behind a stage (stage:<stage>), its "reached the next stage" figure
--    (stage:<stage>:moved) and each "where they are now" figure (stage:<stage>:now:<bucket>) read the
--    same rows, so a figure and its list cannot disagree.
-- 2. A rate opens its denominator: attendance:decided (attended or no-show) and task_due:counted
--    (on time, late or not done), each row with its status, so the numerator is visible in it.
-- 3. Every list keeps the figure's scope (board_people) and period; the earlier keys keep working.
--    A rate with nothing behind it stays NULL, never 0 or 100 (unchanged: lz_pct).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- One row per client and pipeline stage: the client's first event of that stage in the period
-- (by the people in scope), whether a later stage followed (up to now), and where the client is now.
CREATE FUNCTION app_private.board_stage_rows(p_ws uuid, p_from timestamptz, p_to timestamptz, p_people uuid[], p_now timestamptz)
RETURNS TABLE (stage text, ord integer, client_id uuid, at timestamptz, person uuid, record_id uuid, moved boolean, bucket text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  WITH steps(k, metric, ord, next_metric) AS (VALUES
    ('new_leads', 'new_lead', 1, 'qualified'), ('qualified', 'qualified', 2, 'visit'), ('visit', 'visit', 3, 'reservation'),
    ('reservation', 'reservation', 4, 'sale'), ('sale', 'sale', 5, NULL)),
  -- Later moves count up to now, so a client who moved on after the range still shows it.
  ev AS MATERIALIZED (SELECT * FROM app_private.board_events(p_ws, p_from, greatest(p_to, p_now), p_now) x
                       WHERE x.metric IN ('new_lead', 'qualified', 'visit', 'reservation', 'sale')),
  firsts AS (
    SELECT DISTINCT ON (e.metric, e.client_id) e.metric, e.client_id, e.at, e.person, e.record_id FROM ev e
     WHERE e.at < p_to AND e.client_id IS NOT NULL AND (p_people IS NULL OR e.person = ANY (p_people))
     ORDER BY e.metric, e.client_id, e.at, e.record_id)
  SELECT s.k, s.ord, f.client_id, f.at, f.person, f.record_id,
    EXISTS (SELECT 1 FROM ev n WHERE n.metric = s.next_metric AND n.client_id = f.client_id AND n.at >= f.at),
    app_private.board_client_bucket(c.data)
  FROM steps s JOIN firsts f ON f.metric = s.metric LEFT JOIN public.records c ON c.id = f.client_id $$;

-- The pipeline in unique clients, added up from board_stage_rows.
CREATE OR REPLACE FUNCTION app_private.board_pipeline(p_ws uuid, p_from timestamptz, p_to timestamptz, p_people uuid[], p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  WITH steps(k, ord) AS (VALUES ('new_leads', 1), ('qualified', 2), ('visit', 3), ('reservation', 4), ('sale', 5)),
  line AS MATERIALIZED (SELECT * FROM app_private.board_stage_rows(p_ws, p_from, p_to, p_people, p_now))
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.k, 'clients', (SELECT count(*) FROM line r WHERE r.stage = s.k),
      'moved_on', (SELECT count(*) FROM line r WHERE r.stage = s.k AND r.moved),
      'where_now', coalesce((SELECT jsonb_object_agg(b.bucket, b.n) FROM (SELECT r.bucket, count(*) AS n FROM line r WHERE r.stage = s.k GROUP BY 1) b), '{}'::jsonb))
    ORDER BY s.ord), '[]'::jsonb)
  FROM steps s $$;

-- The list behind a figure. Keys:
--   <metric>[:<status>]                  an event list of board_events (as before)
--   attendance:decided, task_due:counted  a rate's denominator, each row with its status
--   stage:<stage>[:moved | :now:<bucket>] the pipeline's unique clients
--   unassigned_tasks, appointments_ahead  the open-work lists (as before)
-- Same events, same scope and same period as the figure.
CREATE OR REPLACE FUNCTION public.app_sales_board_drill(p_key text, p_from timestamptz, p_to timestamptz, p_person uuid DEFAULT NULL, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); people uuid[] := app_private.board_people('board.performance.view', p_person);
  parts text[] := string_to_array(coalesce(p_key, ''), ':'); metric_key text := split_part(coalesce(p_key, ''), ':', 1);
  status_key text := nullif(split_part(coalesce(p_key, ''), ':', 2), ''); statuses text[]; stage_part text; bucket_key text;
  off int := greatest(coalesce(p_offset, 0), 0);
  fm uuid := (SELECT id FROM public.models WHERE name = 'followups'); am uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  total bigint; page jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RAISE EXCEPTION 'Choose a valid date range' USING ERRCODE = 'WS422'; END IF;
  IF p_to - p_from > interval '93 days' THEN RAISE EXCEPTION 'Choose a range of at most 93 days' USING ERRCODE = 'WS422'; END IF;

  IF metric_key = 'stage' THEN
    status_key := parts[2]; stage_part := parts[3]; bucket_key := parts[4];
    IF status_key IS NULL OR status_key NOT IN ('new_leads', 'qualified', 'visit', 'reservation', 'sale') OR cardinality(parts) > 4
       OR (stage_part IS NOT NULL AND stage_part NOT IN ('moved', 'now'))
       OR (stage_part = 'now' AND nullif(bucket_key, '') IS NULL) OR (stage_part IS DISTINCT FROM 'now' AND bucket_key IS NOT NULL) THEN
      RAISE EXCEPTION 'Unknown figure' USING ERRCODE = 'WS422';
    END IF;
    WITH chosen AS MATERIALIZED (
      SELECT r.* FROM app_private.board_stage_rows(ws, p_from, p_to, people, now()) r
       WHERE r.stage = status_key AND (stage_part IS DISTINCT FROM 'moved' OR r.moved) AND (stage_part IS DISTINCT FROM 'now' OR r.bucket = bucket_key))
    SELECT (SELECT count(*) FROM chosen), (SELECT coalesce(jsonb_agg(jsonb_build_object('metric', 'stage:' || x.stage, 'id', x.record_id, 'client_id', x.client_id,
        'client_name', (SELECT c.data->>'client_name' FROM public.records c WHERE c.id = x.client_id), 'at', x.at, 'status', x.bucket, 'moved', x.moved,
        'person', app_private.lz_user_name(x.person)) ORDER BY x.at DESC, x.client_id), '[]'::jsonb)
        FROM (SELECT * FROM chosen ORDER BY at DESC, client_id OFFSET off LIMIT 50) x)
      INTO total, page;
    RETURN jsonb_build_object('key', p_key, 'total', total, 'offset', off, 'page_size', 50, 'rows', page);
  END IF;

  IF cardinality(parts) > 2 OR metric_key NOT IN ('new_lead', 'qualified', 'lead_called', 'appointment', 'attendance', 'visit', 'reservation_requested', 'reservation', 'sale',
      'task_due', 'unassigned_tasks', 'appointments_ahead') THEN
    RAISE EXCEPTION 'Unknown figure' USING ERRCODE = 'WS422';
  END IF;
  -- A rate's denominator is a set of statuses; any other status names itself.
  statuses := CASE WHEN metric_key = 'attendance' AND status_key = 'decided' THEN ARRAY['attended', 'no_show']
                   WHEN metric_key = 'task_due' AND status_key = 'counted' THEN ARRAY['on_time', 'late', 'not_done']
                   WHEN status_key IS NOT NULL THEN ARRAY[status_key] END;
  WITH chosen AS MATERIALIZED (
    SELECT e.metric, e.record_id, e.client_id, e.at, e.person, e.status FROM app_private.board_events(ws, p_from, p_to, now()) e
     WHERE metric_key NOT IN ('unassigned_tasks', 'appointments_ahead') AND e.metric = metric_key AND (statuses IS NULL OR e.status = ANY (statuses))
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

REVOKE ALL ON FUNCTION app_private.board_stage_rows(uuid, timestamptz, timestamptz, uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.board_stage_rows(uuid, timestamptz, timestamptz, uuid[], timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
