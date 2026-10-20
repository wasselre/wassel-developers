-- A task is late only after the shift it belongs to has ended (owner, 2026-10-20).
--
-- "Its shift" is the assignee's working window that contains the due time, or
-- the first one after it when the task is due outside their hours. Back-to-back
-- windows count as one shift. A task due at 10:00 for someone working
-- 08:00-16:00 becomes late at 16:00; one due at 18:00 becomes late at 16:00 the
-- next working day. Without any working window (nobody configured) it is late
-- from its due time, as before.
--
-- Changed: the home page (overdue list and the team's due/overdue columns), the
-- dashboard cards' task status and the bot report's task outcome. New:
-- alk_task_late_after() gives the app the same moment for every open task.
-- The 30-minute / 4-hour reminders (sales_overdue_tick) and the Level Zero
-- board keep counting from the due time: they are the reminder rule in the
-- standards, not the late count.

BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.task_late_after(p_rep uuid, p_due timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); cur_end timestamptz; w record;
BEGIN
  IF p_due IS NULL THEN RETURN NULL; END IF;
  IF ws IS NULL THEN RETURN p_due; END IF;
  FOR w IN SELECT x.starts_at, x.ends_at FROM alkhoyool_private.sales_windows(ws, p_rep, NULL, p_due - interval '1 day', p_due + interval '15 days') x
            WHERE x.ends_at > p_due ORDER BY x.starts_at, x.ends_at LOOP
    IF cur_end IS NULL THEN cur_end := w.ends_at;
    ELSIF w.starts_at <= cur_end THEN cur_end := greatest(cur_end, w.ends_at);
    ELSE EXIT;
    END IF;
  END LOOP;
  RETURN coalesce(cur_end, p_due);
END $$;
REVOKE ALL ON FUNCTION alkhoyool_private.task_late_after(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- { "<task id>": "<late from>", ... } for every open sales task.
CREATE OR REPLACE FUNCTION public.alk_task_late_after() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user(); m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(t.id, alkhoyool_private.task_late_after(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')),
                                                                                    alkhoyool_private.ts_or(t.data->>'scheduled_datetime', NULL)))
                     FROM public.records t
                    WHERE t.model_id = m_f AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
                      AND alkhoyool_private.ts_or(t.data->>'scheduled_datetime', NULL) IS NOT NULL), '{}'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.alk_task_late_after() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_task_late_after() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.alk_home_now()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  m_c uuid := (SELECT id FROM public.models WHERE name = 'clients');
  m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
  m_a uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  out jsonb;
BEGIN
  WITH clients AS (
    SELECT r.id, r.data->>'client_name' AS name FROM public.records r
     WHERE r.model_id = m_c AND coalesce(r.data->>'is_retired', 'false') <> 'true'),
  users AS (SELECT u.id, coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) AS name FROM public.users u),
  open_tasks AS MATERIALIZED (
    SELECT t.id, alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')) AS client_id,
           alkhoyool_private.sales_id(t.data->'followup_type') AS type,
           alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')) AS rep,
           alkhoyool_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due
      FROM public.records t
     WHERE t.model_id = m_f AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')),
  links AS MATERIALIZED (SELECT l.contact_id, l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = '1569714'),
  overdue AS (SELECT o.*, c.name, alkhoyool_private.task_late_after(o.rep, o.due) AS late_at FROM open_tasks o JOIN clients c ON c.id = o.client_id
     WHERE o.due < now() AND alkhoyool_private.task_late_after(o.rep, o.due) <= now()),
  last_msg AS (
    SELECT DISTINCT ON (i.contact_id) i.contact_id, i.direction, i.occurred_at, left(i.text_content, 80) AS txt
      FROM public.alkhoyool_manychat_items i
     WHERE i.account_id = '1569714' AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.occurred_at > now() - interval '7 days'
     ORDER BY i.contact_id, i.occurred_at DESC),
  waiting AS (
    SELECT DISTINCT ON (c.id) c.id AS client_id, c.name, m.occurred_at AS at, m.txt
      FROM last_msg m JOIN links l ON l.contact_id = m.contact_id JOIN clients c ON c.id = l.client_id
     WHERE m.direction = 'in' AND m.occurred_at < now() - interval '1 hour'
     ORDER BY c.id, m.occurred_at DESC),
  missed AS (
    SELECT o.id, o.client_id, coalesce(c.name, k.customer_phone) AS name, k.arrived_at AS at, o.rep
      FROM public.alk_contacts k JOIN open_tasks o ON o.id = k.task_id LEFT JOIN clients c ON c.id = o.client_id
     WHERE k.outcome = 'missed'),
  recent AS (
    SELECT l.client_id, i.occurred_at AS at, 'message' AS what FROM public.alkhoyool_manychat_items i JOIN links l ON l.contact_id = i.contact_id
     WHERE i.account_id = '1569714' AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.direction = 'in' AND i.occurred_at > now() - interval '24 hours'
    UNION ALL
    SELECT coalesce(e.client_id, l.client_id), e.at, coalesce(e.label, e.meaning) FROM public.alk_manychat_signal_events e LEFT JOIN links l ON l.contact_id = e.contact_id
     WHERE e.at > now() - interval '24 hours' AND coalesce(e.meaning, '') <> 'campaign'),
  no_task AS (
    SELECT DISTINCT ON (c.id) c.id AS client_id, c.name, r.at, r.what
      FROM recent r JOIN clients c ON c.id = r.client_id
     WHERE NOT EXISTS (SELECT 1 FROM open_tasks o WHERE o.client_id = r.client_id)
     ORDER BY c.id, r.at DESC),
  hot_raw AS (
    SELECT coalesce(e.client_id, l.client_id) AS client_id, e.at, e.meaning AS why
      FROM public.alk_manychat_signal_events e LEFT JOIN links l ON l.contact_id = e.contact_id
     WHERE e.at > now() - interval '48 hours' AND e.meaning IN ('visit_request', 'sales_request', 'register_interest')
    UNION ALL
    SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')), alkhoyool_private.ts_or(t.data->>'actual_datetime', NULL), 'result:' || (t.data->>'call_result')
      FROM public.records t
     WHERE t.model_id = m_f AND t.data->>'followup_status' = 'completed' AND t.data->>'call_result' IN ('interested', 'still_interested')
       AND alkhoyool_private.ts_or(t.data->>'actual_datetime', NULL) > now() - interval '48 hours'),
  hot AS (
    SELECT DISTINCT ON (c.id) c.id AS client_id, c.name, h.at, h.why
      FROM hot_raw h JOIN clients c ON c.id = h.client_id
     WHERE NOT EXISTS (SELECT 1 FROM public.records a WHERE a.model_id = m_a AND alkhoyool_private.sales_id(a.data->'client_id') = c.id::text
                         AND (coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled') OR a.created_at > now() - interval '48 hours'))
     ORDER BY c.id, h.at DESC),
  visits AS (
    SELECT a.id, alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'client_id')) AS client_id,
           coalesce(c.name, a.data->>'client_name') AS name, alkhoyool_private.ts_or(a.data->>'appointment_date', NULL) AS at,
           coalesce(a.data->>'appointment_status', 'scheduled') AS status,
           (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'project_id'))) AS project,
           alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'sales_rep')) AS rep
      FROM public.records a LEFT JOIN clients c ON c.id = alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'client_id'))
     WHERE a.model_id = m_a AND coalesce(a.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
       AND (alkhoyool_private.ts_or(a.data->>'appointment_date', NULL) AT TIME ZONE 'Asia/Riyadh')::date IN (today, today + 1))
  SELECT jsonb_build_object(
    'at', now(),
    'overdue', jsonb_build_object('count', (SELECT count(*) FROM overdue), 'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', id, 'client_id', client_id, 'name', name, 'type', type,
        'rep', (SELECT u.name FROM users u WHERE u.id = x.rep), 'at', due, 'late_at', late_at) ORDER BY due) FROM (SELECT * FROM overdue ORDER BY due LIMIT 50) x), '[]')),
    'waiting', jsonb_build_object('count', (SELECT count(*) FROM waiting), 'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', client_id, 'name', name, 'at', at, 'text', txt) ORDER BY at)
        FROM (SELECT * FROM waiting ORDER BY at LIMIT 50) x), '[]')),
    'missed_calls', jsonb_build_object('count', (SELECT count(*) FROM missed), 'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', id, 'client_id', client_id, 'name', name, 'at', at,
        'rep', (SELECT u.name FROM users u WHERE u.id = x.rep)) ORDER BY at) FROM (SELECT * FROM missed ORDER BY at LIMIT 50) x), '[]')),
    'no_task', jsonb_build_object('count', (SELECT count(*) FROM no_task), 'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', client_id, 'name', name, 'at', at, 'what', what) ORDER BY at DESC)
        FROM (SELECT * FROM no_task ORDER BY at DESC LIMIT 50) x), '[]')),
    'hot', coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', client_id, 'name', name, 'at', at, 'why', why) ORDER BY at DESC)
        FROM (SELECT * FROM hot ORDER BY at DESC LIMIT 20) x), '[]'),
    'hot_count', (SELECT count(*) FROM hot),
    'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'client_id', client_id, 'name', name, 'at', at, 'status', status, 'project', project,
        'rep', (SELECT u.name FROM users u WHERE u.id = v.rep)) ORDER BY at) FROM visits v), '[]'))
  INTO out;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.alk_home_period(p_range text DEFAULT 'today'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  midnight timestamptz := ((now() AT TIME ZONE 'Asia/Riyadh')::date)::timestamp AT TIME ZONE 'Asia/Riyadh';
  p_to timestamptz := now();
  p_from timestamptz := CASE WHEN p_range = 'week' THEN now() - interval '7 days' ELSE midnight END;
  shift interval := CASE WHEN p_range = 'week' THEN interval '7 days' ELSE interval '1 day' END;
  day_end timestamptz := midnight + interval '1 day';
  m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
  m_a uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  m_v uuid := (SELECT id FROM public.models WHERE name = 'visits');
  m_s uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  m_p uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
  m_u uuid := (SELECT id FROM public.models WHERE name = 'units');
  m_pc uuid := (SELECT id FROM public.models WHERE name = 'phone_calls');
  metrics jsonb;
  out jsonb;
BEGIN
  IF p_range NOT IN ('today', 'week') THEN RAISE EXCEPTION 'invalid_range'; END IF;
  metrics := alkhoyool_private.home_metrics(p_from, p_to, shift);
  WITH users AS (SELECT u.id, coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) AS name FROM public.users u),
  tasks AS MATERIALIZED (
    SELECT t.id, coalesce(t.data->>'followup_status', 'open') AS status,
           alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')) AS client_id,
           alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')) AS rep,
           alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'completed_by_user')) AS done_by,
           alkhoyool_private.ts_or(t.data->>'scheduled_datetime', NULL) AS due,
           alkhoyool_private.ts_or(t.data->>'actual_datetime', NULL) AS done_at
      FROM public.records t WHERE t.model_id = m_f),
  arrivals AS MATERIALIZED (SELECT * FROM alkhoyool_private.dashboard_group('{"group":{"kind":"new_arrivals","channel":"any"}}', p_from, p_to)),
  calls AS MATERIALIZED (
    SELECT alkhoyool_private.as_uuid(public._link_client_id_of(pc.data)) AS client_id, pc.data->>'direction' AS dir, alkhoyool_private.ts_or(pc.data->>'call_time', NULL) AS at
      FROM public.records pc WHERE pc.model_id = m_pc),
  done_tasks AS (SELECT client_id, max(done_at) AS last_done FROM tasks WHERE status = 'completed' GROUP BY 1),
  staff_msgs AS MATERIALIZED (
    SELECT l.client_id, max(i.occurred_at) AS last_staff
      FROM arrivals a JOIN public.alkhoyool_manychat_client_links l ON l.account_id = '1569714' AND l.client_id = a.client_id
      JOIN public.alkhoyool_manychat_items i ON i.account_id = l.account_id AND i.contact_id = l.contact_id AND i.channel = 'whatsapp' AND i.item_kind = 'message'
     WHERE i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' AND i.occurred_at >= p_from GROUP BY 1),
  -- where each new client came from: a broadcast in the 14 days before, a ManyChat campaign tap, a call, added in the app, else the WhatsApp bot
  sourced AS (
    SELECT a.client_id, a.t0,
      CASE WHEN EXISTS (SELECT 1 FROM public.alk_broadcast_recipients br WHERE br.client_id = a.client_id AND br.status = 'tagged'
                          AND br.tagged_at BETWEEN a.t0 - interval '14 days' AND a.t0) THEN 'broadcast'
           WHEN EXISTS (SELECT 1 FROM public.alk_manychat_signal_events e LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = e.account_id AND l.contact_id = e.contact_id
                          WHERE coalesce(e.client_id, l.client_id) = a.client_id AND e.campaign IS NOT NULL AND e.at BETWEEN a.t0 - interval '1 day' AND a.t0 + interval '1 day') THEN 'campaign'
           WHEN EXISTS (SELECT 1 FROM calls c WHERE c.client_id = a.client_id AND c.dir = 'inbound' AND c.at BETWEEN a.t0 - interval '1 minute' AND a.t0 + interval '1 minute') THEN 'call'
           WHEN EXISTS (SELECT 1 FROM public.records c WHERE c.id = a.client_id AND NOT c.data ? 'source_import' AND c.created_at BETWEEN a.t0 - interval '1 minute' AND a.t0 + interval '1 minute') THEN 'manual'
           ELSE 'whatsapp' END AS source,
      (coalesce((SELECT d.last_done FROM done_tasks d WHERE d.client_id = a.client_id), '-infinity') >= a.t0
       OR EXISTS (SELECT 1 FROM calls c WHERE c.client_id = a.client_id AND c.dir = 'outbound' AND c.at >= a.t0)
       OR coalesce((SELECT m.last_staff FROM staff_msgs m WHERE m.client_id = a.client_id), '-infinity') >= a.t0) AS contacted
      FROM arrivals a),
  per AS (
    SELECT done_by AS uid, 'done' AS k FROM tasks WHERE status = 'completed' AND done_by IS NOT NULL AND done_at >= p_from AND done_at < p_to
    UNION ALL SELECT rep, 'due' FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due < day_end
                                     AND (due >= now() OR alkhoyool_private.task_late_after(rep, due) > now())
    UNION ALL SELECT rep, 'overdue' FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due < now()
                                     AND alkhoyool_private.task_late_after(rep, due) <= now()
    UNION ALL SELECT cl.agent_user_id, CASE WHEN cl.status = 'completed' THEN 'call_connected' ELSE 'call' END FROM public.call_logs cl
     WHERE cl.agent_user_id IS NOT NULL AND coalesce(cl.creation_time, cl.created_at) >= p_from AND coalesce(cl.creation_time, cl.created_at) < p_to
    UNION ALL SELECT coalesce(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'sales_rep')), a.created_by_user_id), 'booked' FROM public.records a
     WHERE a.model_id = m_a AND NOT a.data ? 'source_import' AND a.created_at >= p_from AND a.created_at < p_to),
  team AS (
    SELECT uid, count(*) FILTER (WHERE k = 'done') AS done, count(*) FILTER (WHERE k = 'due') AS due, count(*) FILTER (WHERE k = 'overdue') AS overdue,
           count(*) FILTER (WHERE k IN ('call', 'call_connected')) AS calls, count(*) FILTER (WHERE k = 'call_connected') AS connected,
           count(*) FILTER (WHERE k = 'booked') AS booked
      FROM per GROUP BY uid),
  sig AS (SELECT e.project_id AS pid, count(DISTINCT coalesce(e.client_id::text, e.contact_id)) AS n FROM public.alk_manychat_signal_events e
            WHERE e.project_id IS NOT NULL AND e.at >= p_from AND e.at < p_to GROUP BY 1),
  appt AS (SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'project_id')) AS pid, count(*) AS n FROM public.records a
            WHERE a.model_id = m_a AND NOT a.data ? 'source_import' AND a.created_at >= p_from AND a.created_at < p_to GROUP BY 1),
  vis AS (SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(v.data->'project_id')) AS pid, count(*) AS n FROM public.records v
           WHERE v.model_id = m_v
             AND CASE WHEN v.data ? 'source_import' THEN alkhoyool_private.ts_or(v.data->>'scheduled_datetime', NULL) ELSE v.created_at END >= p_from
             AND CASE WHEN v.data ? 'source_import' THEN alkhoyool_private.ts_or(v.data->>'scheduled_datetime', NULL) ELSE v.created_at END < p_to GROUP BY 1),
  res AS (SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(s.data->'project_id')) AS pid, count(*) AS n FROM public.records s
           WHERE s.model_id = m_s AND s.created_at >= p_from AND s.created_at < p_to GROUP BY 1),
  avail AS (SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(un.data->'project_id')) AS pid, count(*) AS n FROM public.records un
             WHERE un.model_id = m_u AND coalesce(un.data->>'unit_status', 'available') IN ('available', 'under_offer', 'requested_reservation', 'under_construction', 'متاح', 'متاحة') GROUP BY 1),
  projects AS (
    SELECT p.id, p.data->>'project_name' AS name, coalesce(sig.n, 0) AS interest, coalesce(appt.n, 0) AS booked, coalesce(vis.n, 0) AS visits,
           coalesce(res.n, 0) AS reserved, coalesce(avail.n, 0) AS units
      FROM public.records p LEFT JOIN sig ON sig.pid = p.id LEFT JOIN appt ON appt.pid = p.id LEFT JOIN vis ON vis.pid = p.id
      LEFT JOIN res ON res.pid = p.id LEFT JOIN avail ON avail.pid = p.id
     WHERE p.model_id = m_p)
  SELECT jsonb_build_object(
    'range', p_range, 'from', p_from, 'to', p_to,
    'now', metrics->'now', 'before', metrics->'before',
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('source', source, 'clients', n, 'contacted', c) ORDER BY n DESC)
        FROM (SELECT source, count(*) AS n, count(*) FILTER (WHERE contacted) AS c FROM sourced GROUP BY 1) s), '[]'),
    'team', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', t.uid, 'name', CASE WHEN t.uid IS NULL THEN NULL ELSE coalesce(u.name, '—') END,
        'done', t.done, 'due', t.due, 'overdue', t.overdue, 'calls', t.calls, 'connected', t.connected, 'booked', t.booked)
        ORDER BY t.uid IS NULL, t.done + t.due + t.overdue + t.calls + t.booked DESC) FROM team t LEFT JOIN users u ON u.id = t.uid), '[]'),
    'projects', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.interest DESC, p.booked DESC, p.units DESC)
        FROM projects p WHERE p.interest + p.booked + p.visits + p.reserved > 0 OR p.units > 0), '[]'))
  INTO out;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.alk_dashboard_card(p_spec jsonb, p_key text DEFAULT NULL::text, p_offset integer DEFAULT NULL::integer, p_limit integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'alkhoyool_private', 'pg_temp'
AS $function$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  p_from timestamptz := coalesce(nullif(p_spec->'period'->>'from', '')::timestamptz, now() - interval '7 days');
  p_to timestamptz := coalesce(nullif(p_spec->'period'->>'to', '')::timestamptz, now());
  measure text := coalesce(p_spec->>'measure', 'clients');
  bk text := coalesce(p_spec->>'breakdown', 'none');
  ids uuid[]; out jsonb; total integer;
BEGIN
  IF p_to - p_from > interval '400 days' OR p_to < p_from THEN RAISE EXCEPTION 'invalid_period'; END IF;
  DROP TABLE IF EXISTS _dg, _de, _dk, _dd, _dt, _dx;
  CREATE TEMP TABLE _dg ON COMMIT DROP AS SELECT * FROM alkhoyool_private.dashboard_group(p_spec, p_from, p_to);
  SELECT array_agg(client_id), count(*) INTO ids, total FROM _dg;
  CREATE TEMP TABLE _de ON COMMIT DROP AS
    SELECT e.* FROM alkhoyool_private.timeline_events(coalesce(ids, '{}'), (SELECT coalesce(min(t0), p_from) FROM _dg), p_to) e
      JOIN _dg g ON g.client_id = e.client_id AND e.at >= g.t0 AND e.at <= p_to
     WHERE e.at IS NOT NULL AND (NOT (p_spec ? 'kinds') OR e.kind IN (SELECT jsonb_array_elements_text(p_spec->'kinds')));
  -- "active in the period" (all clients only): someone did something with
  -- the client, not just a broadcast, a bot message or a field change.
  IF coalesce(p_spec->'group'->>'kind', 'all') = 'all' AND coalesce((p_spec->'group'->>'active')::boolean, false) THEN
    DELETE FROM _dg g WHERE NOT EXISTS (SELECT 1 FROM _de e WHERE e.client_id = g.client_id
      AND (e.kind IN ('whatsapp_in', 'whatsapp_staff', 'bot_signal', 'call_in', 'call_out', 'task_created', 'task_done', 'appointment', 'visit', 'reservation')
           OR (e.kind = 'client_created' AND NOT coalesce((e.detail->>'imported')::boolean, false))));
    DELETE FROM _de e WHERE NOT EXISTS (SELECT 1 FROM _dg g WHERE g.client_id = e.client_id);
    SELECT count(*) INTO total FROM _dg;
    -- "since" for an active client is their first activity in the period
    UPDATE _dg g SET t0 = f.at FROM (SELECT e.client_id, min(e.at) AS at FROM _de e
       WHERE e.kind IN ('whatsapp_in', 'whatsapp_staff', 'bot_signal', 'call_in', 'call_out', 'task_created', 'task_done', 'appointment', 'visit', 'reservation', 'client_created')
       GROUP BY 1) f WHERE f.client_id = g.client_id;
  END IF;
  -- statistics only for the columns plans use (the jsonb detail took 0.1-0.3 s to analyse)
  ANALYZE _dg; ANALYZE _de (client_id, at, kind, source_id);

  -- one row per (client, key) for the chosen measure and breakdown
  CREATE TEMP TABLE _dk (client_id uuid, key text, n integer) ON COMMIT DROP;
  -- the report's taps and tasks (filled only for measure = 'report')
  CREATE TEMP TABLE _dt (client_id uuid, tap text, label text, at timestamptz) ON COMMIT DROP;
  CREATE TEMP TABLE _dx (client_id uuid, task_id uuid, at timestamptz, type text, outcome text, rep uuid) ON COMMIT DROP;
  IF measure = 'clients' THEN
    INSERT INTO _dk SELECT g.client_id,
        CASE bk WHEN 'stage' THEN coalesce(r.data->>'client_stage', '—') WHEN 'status' THEN coalesce(r.data->>'client_status', '—')
                WHEN 'owner' THEN coalesce(alkhoyool_private.sales_id(r.data->'client_owner'), '—')
                WHEN 'day' THEN to_char(g.t0 AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') WHEN 'week' THEN to_char(date_trunc('week', g.t0 AT TIME ZONE 'Asia/Riyadh'), 'YYYY-MM-DD')
                ELSE 'all' END, 1
      FROM _dg g JOIN public.records r ON r.id = g.client_id;
  ELSIF measure = 'events' THEN
    INSERT INTO _dk SELECT e.client_id,
        CASE bk WHEN 'day' THEN to_char(e.at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') WHEN 'week' THEN to_char(date_trunc('week', e.at AT TIME ZONE 'Asia/Riyadh'), 'YYYY-MM-DD')
                WHEN 'person' THEN coalesce(e.actor_user_id::text, e.actor_label, 'system') WHEN 'none' THEN 'all' ELSE e.kind END, count(*)::int
      FROM _de e GROUP BY 1, 2;
  ELSIF measure = 'tasks' THEN
    INSERT INTO _dk SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'client_id')),
        CASE bk WHEN 'type' THEN coalesce(alkhoyool_private.sales_id(t.data->'followup_type'), '—')
                WHEN 'person' THEN coalesce(alkhoyool_private.sales_id(t.data->'sales_rep'), '—')
                WHEN 'result' THEN coalesce(t.data->>'call_result', CASE WHEN coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress') THEN 'open' ELSE '—' END)
                WHEN 'day' THEN to_char(t.created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD')
                WHEN 'week' THEN to_char(date_trunc('week', t.created_at AT TIME ZONE 'Asia/Riyadh'), 'YYYY-MM-DD')
                ELSE CASE WHEN coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')
                            AND t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now()
                            AND alkhoyool_private.task_late_after(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')), (t.data->>'scheduled_datetime')::timestamptz) <= now() THEN 'overdue'
                          ELSE coalesce(t.data->>'followup_status', 'open') END END, count(*)::int
      FROM _de e JOIN public.records t ON t.id = alkhoyool_private.as_uuid(e.source_id)
     WHERE e.kind = 'task_created' GROUP BY 1, 2;
  ELSIF measure = 'task_results' THEN
    INSERT INTO _dk SELECT e.client_id, CASE bk WHEN 'person' THEN coalesce(e.actor_user_id::text, '—') ELSE coalesce(e.detail->>'result', '—') END, count(*)::int
      FROM _de e WHERE e.kind = 'task_done' GROUP BY 1, 2;
  ELSIF measure = 'funnel' THEN
    -- Steps a client reached (not necessarily in order): each is "did it at least once".
    -- One pass over the events, grouped by client (a lookup per client timed out on 3,645 clients).
    INSERT INTO _dk SELECT g.client_id, '1_in_group', 1 FROM _dg g;
    INSERT INTO _dk SELECT f.client_id, s.key, 1 FROM (
      SELECT e.client_id,
             bool_or(e.kind IN ('whatsapp_staff', 'call_out', 'task_done')) AS contacted,
             bool_or((e.kind IN ('call_in', 'call_out') AND (e.detail->>'connected')::boolean)
                  OR (e.kind = 'task_done' AND coalesce(e.detail->>'result', '') NOT IN ('', 'no_answer', 'no_response'))) AS reached,
             bool_or((e.kind = 'task_done' AND e.detail->>'result' IN ('interested', 'appointment_booked', 'still_interested'))
                  OR (e.kind = 'bot_signal' AND e.detail->>'meaning' IN ('register_interest', 'visit_request', 'sales_request'))) AS interested,
             bool_or(e.kind = 'appointment') AS booked, bool_or(e.kind = 'visit') AS visited, bool_or(e.kind = 'reservation') AS reserved
        FROM _de e GROUP BY e.client_id) f
      CROSS JOIN LATERAL (VALUES ('2_contacted', f.contacted), ('3_reached', f.reached), ('4_interested', f.interested),
                                 ('5_booked', f.booked), ('6_visited', f.visited), ('7_reserved', f.reserved)) s(key, hit)
     WHERE s.hit;
  ELSIF measure = 'journey' THEN
    -- group → task type → status/result (key "type|outcome"); clients with no task are "none|none".
    INSERT INTO _dk SELECT g.client_id, coalesce(j.key, 'none|none'), coalesce(j.n, 1) FROM _dg g LEFT JOIN (
      SELECT e.client_id, coalesce(alkhoyool_private.sales_id(t.data->'followup_type'), '—') || '|' ||
             CASE WHEN t.data->>'followup_status' = 'completed' THEN 'done:' || coalesce(t.data->>'call_result', '—')
                  ELSE coalesce(t.data->>'followup_status', 'open') END AS key, count(*)::int AS n
        FROM _de e JOIN public.records t ON t.id = alkhoyool_private.as_uuid(e.source_id)
       WHERE e.kind = 'task_created' GROUP BY 1, 2) j ON j.client_id = g.client_id;
  ELSIF measure = 'report' THEN
    -- What each client tapped in the bot after joining the group (campaign
    -- labels are not taps), the tasks created for them since, and how each
    -- task ended. Keys: 0_all; tap:<button> / tap:none; task:yes / task:none;
    -- tapped_no_task; out:<open|overdue|cancelled|done:result> (n = tasks).
    INSERT INTO _dt SELECT e.client_id,
        CASE WHEN e.detail->>'meaning' IN ('registration_name', 'registration_phone') THEN 'register_interest' ELSE e.detail->>'meaning' END,
        e.detail->>'label', e.at
      FROM _de e WHERE e.kind = 'bot_signal' AND coalesce(e.detail->>'meaning', '') NOT IN ('', 'campaign');
    INSERT INTO _dx SELECT e.client_id, t.id, e.at, coalesce(alkhoyool_private.sales_id(t.data->'followup_type'), '—'),
        CASE WHEN t.data->>'followup_status' = 'completed' THEN 'done:' || coalesce(t.data->>'call_result', '—')
             WHEN t.data->>'followup_status' = 'cancelled' THEN 'cancelled'
             WHEN t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now()
              AND alkhoyool_private.task_late_after(alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep')), (t.data->>'scheduled_datetime')::timestamptz) <= now() THEN 'overdue'
             ELSE 'open' END,
        alkhoyool_private.as_uuid(alkhoyool_private.sales_id(t.data->'sales_rep'))
      FROM _de e JOIN public.records t ON t.id = alkhoyool_private.as_uuid(e.source_id)
     WHERE e.kind = 'task_created';
    ANALYZE _dt; ANALYZE _dx;
    -- 0_all: n = taps + tasks + 1, so the most active clients list first
    INSERT INTO _dk SELECT g.client_id, '0_all', 1 + coalesce(a.n, 0) + coalesce(x.n, 0) FROM _dg g
      LEFT JOIN (SELECT client_id, count(*)::int AS n FROM _dt GROUP BY 1) a ON a.client_id = g.client_id
      LEFT JOIN (SELECT client_id, count(*)::int AS n FROM _dx GROUP BY 1) x ON x.client_id = g.client_id;
    INSERT INTO _dk SELECT client_id, 'tap:' || tap, count(*)::int FROM _dt GROUP BY 1, 2;
    INSERT INTO _dk SELECT g.client_id, 'tap:none', 1 FROM _dg g WHERE NOT EXISTS (SELECT 1 FROM _dt a WHERE a.client_id = g.client_id);
    INSERT INTO _dk SELECT client_id, 'task:yes', count(*)::int FROM _dx GROUP BY 1;
    INSERT INTO _dk SELECT g.client_id, 'task:none', 1 FROM _dg g WHERE NOT EXISTS (SELECT 1 FROM _dx x WHERE x.client_id = g.client_id);
    INSERT INTO _dk SELECT a.client_id, 'tapped_no_task', count(*)::int FROM _dt a
      WHERE NOT EXISTS (SELECT 1 FROM _dx x WHERE x.client_id = a.client_id) GROUP BY 1;
    INSERT INTO _dk SELECT client_id, 'out:' || outcome, count(*)::int FROM _dx GROUP BY 1, 2;
  ELSE
    RAISE EXCEPTION 'invalid_measure';
  END IF;

  IF p_key IS NOT NULL THEN
    -- The clients behind a row, most active first, then by name. With p_offset,
    -- one page of them (p_limit, at most 100) and how many there are in all;
    -- without it, the first 500 as a plain list (what the app read before pages).
    CREATE TEMP TABLE _dd ON COMMIT DROP AS
      SELECT k.client_id, k.n, g.t0, row_number() OVER (ORDER BY k.n DESC, c.data->>'client_name', k.client_id) AS rn
        FROM (SELECT client_id, sum(n)::int AS n FROM _dk WHERE key = p_key AND client_id IS NOT NULL GROUP BY 1) k
        JOIN _dg g ON g.client_id = k.client_id JOIN public.records c ON c.id = k.client_id;
    out := coalesce((SELECT jsonb_agg(jsonb_build_object('client_id', c.id, 'name', c.data->>'client_name', 'phone', c.data->>'phone_number',
        'stage', c.data->>'client_stage', 'status', c.data->>'client_status',
        'owner', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = alkhoyool_private.as_uuid(alkhoyool_private.sales_id(c.data->'client_owner'))),
        'since', CASE WHEN coalesce(p_spec->'group'->>'kind', 'all') = 'all' AND NOT coalesce((p_spec->'group'->>'active')::boolean, false) THEN NULL ELSE d.t0 END, 'n', d.n)
        || CASE WHEN measure = 'report' THEN jsonb_build_object(
             'taps', coalesce((SELECT jsonb_agg(jsonb_build_object('tap', a.tap, 'label', a.label, 'at', a.at) ORDER BY a.at)
                                 FROM (SELECT * FROM _dt a WHERE a.client_id = d.client_id ORDER BY a.at LIMIT 30) a), '[]'::jsonb),
             'tasks', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.task_id, 'type', x.type, 'outcome', x.outcome, 'at', x.at,
                                   'rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = x.rep)) ORDER BY x.at)
                                  FROM _dx x WHERE x.client_id = d.client_id), '[]'::jsonb))
           ELSE '{}'::jsonb END ORDER BY d.rn)
      FROM _dd d JOIN public.records c ON c.id = d.client_id
     WHERE d.rn > greatest(coalesce(p_offset, 0), 0)
       AND d.rn <= greatest(coalesce(p_offset, 0), 0) + CASE WHEN p_offset IS NULL THEN 500 ELSE least(greatest(coalesce(p_limit, 10), 1), 100) END), '[]'::jsonb);
    IF p_offset IS NULL THEN RETURN out; END IF;
    RETURN jsonb_build_object('total', (SELECT count(*) FROM _dd), 'offset', greatest(p_offset, 0), 'clients', out);
  END IF;

  SELECT jsonb_build_object('clients', total, 'from', p_from, 'to', p_to, 'measure', measure, 'breakdown', bk,
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', key, 'value', value, 'clients', clients,
          'label', CASE WHEN bk IN ('owner', 'person') THEN (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id::text = z.key) END)
        ORDER BY CASE WHEN measure = 'funnel' OR bk IN ('day', 'week') THEN key END, value DESC), '[]'::jsonb),
      'events', (SELECT count(*) FROM _de))
    INTO out
    FROM (SELECT key, sum(n)::int AS value, count(DISTINCT client_id)::int AS clients FROM _dk WHERE client_id IS NOT NULL GROUP BY key) z;
  RETURN out;
END $function$;

COMMIT;
