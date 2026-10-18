-- The home page as a sales control room (owner request, 18 October 2026: the
-- old home page counted fields the sales process no longer uses, so its
-- follow-up numbers were always 0). Two read-only functions feed it, for
-- everyone in the Sales team and administrators (all clients, like the
-- dashboards):
--
-- alk_home_now()              what needs attention now
--   overdue        open tasks past their due time
--   waiting        clients whose last WhatsApp message is theirs, more than an
--                  hour old, in the last 7 days (nobody, bot or team, answered)
--   missed_calls   missed inbound calls whose callback task is still open
--   no_task        clients who wrote or tapped in the bot in the last 24 hours
--                  and have no open task
--   hot            clients who asked for a visit, asked for sales or registered
--                  interest, or got an "interested" result, in the last 48
--                  hours, with no upcoming appointment and none booked since
--   visits         upcoming appointments today and tomorrow (Riyadh)
--
-- alk_home_period(p_range)    'today' (since midnight, against yesterday at
--                  the same hours) or 'week' (last 7 days, against the 7 before)
--   metrics        new clients (first contact), reached (a connected call or a
--                  task result other than no answer), appointments booked in the
--                  app, visits, reservations; now and before
--   sources        where this period's new clients came from, and how many we
--                  contacted
--   team           per person: tasks they completed (not automatic closes), due later today, overdue now, calls,
--                  appointments booked; plus open tasks nobody is assigned to
--   projects       per project: clients who tapped it, appointments, visits,
--                  reservations, units still for sale
-- Imported records count on their real dates (see 20261018150000).
BEGIN;

CREATE FUNCTION public.alk_home_now() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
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
  overdue AS (SELECT o.*, c.name FROM open_tasks o JOIN clients c ON c.id = o.client_id WHERE o.due < now()),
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
        'rep', (SELECT u.name FROM users u WHERE u.id = x.rep), 'at', due) ORDER BY due) FROM (SELECT * FROM overdue ORDER BY due LIMIT 50) x), '[]')),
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
END $$;

-- Counts for this window and the same window shifted back ("before"), one pass over each source.
CREATE FUNCTION alkhoyool_private.home_metrics(p_from timestamptz, p_to timestamptz, p_shift interval) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
  WITH m AS (SELECT id, name FROM public.models WHERE name IN ('followups', 'phone_calls', 'appointments', 'visits', 'reservations')),
  w AS (SELECT * FROM (VALUES ('now', p_from, p_to), ('before', p_from - p_shift, p_to - p_shift)) v(k, f, t)),
  reach AS (
    SELECT public._link_client_id_of(r.data) AS cid, alkhoyool_private.ts_or(r.data->>'call_time', NULL) AS at FROM public.records r
     WHERE r.model_id = (SELECT id FROM m WHERE name = 'phone_calls') AND r.data->>'status' = 'completed'
    UNION ALL
    SELECT alkhoyool_private.sales_id(t.data->'client_id'), alkhoyool_private.ts_or(t.data->>'actual_datetime', NULL) FROM public.records t
     WHERE t.model_id = (SELECT id FROM m WHERE name = 'followups') AND t.data->>'followup_status' = 'completed'
       AND coalesce(t.data->>'call_result', '') NOT IN ('', 'no_answer', 'no_response')),
  events AS (
    SELECT CASE mm.name WHEN 'appointments' THEN 'booked' WHEN 'visits' THEN 'visits' ELSE 'reserved' END AS k,
           CASE WHEN mm.name = 'visits' AND r.data ? 'source_import' THEN alkhoyool_private.ts_or(r.data->>'scheduled_datetime', NULL)
                WHEN r.data ? 'source_import' THEN NULL ELSE r.created_at END AS at
      FROM public.records r JOIN m mm ON mm.id = r.model_id AND mm.name IN ('appointments', 'visits', 'reservations'))
  SELECT jsonb_object_agg(w.k, jsonb_build_object(
    'new_clients', (SELECT count(*) FROM alkhoyool_private.dashboard_group('{"group":{"kind":"new_arrivals","channel":"any"}}', w.f, w.t)),
    'reached', (SELECT count(DISTINCT cid) FROM reach WHERE cid IS NOT NULL AND at >= w.f AND at < w.t),
    'booked', (SELECT count(*) FROM events WHERE k = 'booked' AND at >= w.f AND at < w.t),
    'visits', (SELECT count(*) FROM events WHERE k = 'visits' AND at >= w.f AND at < w.t),
    'reserved', (SELECT count(*) FROM events WHERE k = 'reserved' AND at >= w.f AND at < w.t)))
  FROM w
$$;

CREATE FUNCTION public.alk_home_period(p_range text DEFAULT 'today') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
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
    UNION ALL SELECT rep, 'due' FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due >= now() AND due < day_end
    UNION ALL SELECT rep, 'overdue' FROM tasks WHERE status IN ('open', 'in_progress', 'scheduled') AND due < now()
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
END $$;

REVOKE ALL ON FUNCTION public.alk_home_now(), public.alk_home_period(text), alkhoyool_private.home_metrics(timestamptz, timestamptz, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_home_now(), public.alk_home_period(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION alkhoyool_private.home_metrics(timestamptz, timestamptz, interval) TO service_role;

COMMIT;
