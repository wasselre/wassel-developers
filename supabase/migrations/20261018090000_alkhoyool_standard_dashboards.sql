-- Standard dashboards for the Sales team (owner request, 18 October 2026).
-- The five standard dashboards live in the app; they need groups that stay
-- current without anyone editing them:
--   broadcasts {in_period: true} — every broadcast tagged in the card's period
--   campaigns  {in_period: true} — every ManyChat campaign tapped in the period
--   all        {active: true}    — only clients someone did something with in
--                                  the period (a message, tap, call, task,
--                                  booking, or a client added in the app but
--                                  not imported); a broadcast, a bot message
--                                  or a field change alone does not count.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.dashboard_group(p_spec jsonb, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (client_id uuid, t0 timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  g jsonb := coalesce(p_spec->'group', '{"kind":"all"}'); f jsonb := coalesce(p_spec->'filters', '{}');
  kind text := coalesce(g->>'kind', 'all'); ch text := coalesce(g->>'channel', 'any');
  in_period boolean := coalesce((g->>'in_period')::boolean, false);
  m_clients uuid := (SELECT id FROM public.models WHERE name = 'clients');
  all_access boolean := alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_reads_all();
BEGIN
  RETURN QUERY
  WITH base AS (
    SELECT r.id, r.data, r.created_at FROM public.records r
     WHERE r.model_id = m_clients AND coalesce(r.data->>'is_retired', 'false') <> 'true'
       AND (all_access OR alkhoyool_private.sales_record_access(r.model_id, r.id, r.data))
       AND (NOT (f ? 'stages') OR r.data->>'client_stage' IN (SELECT jsonb_array_elements_text(f->'stages')))
       AND (NOT (f ? 'statuses') OR r.data->>'client_status' IN (SELECT jsonb_array_elements_text(f->'statuses')))
       AND (NOT (f ? 'owners') OR alkhoyool_private.sales_id(r.data->'client_owner') IN (SELECT jsonb_array_elements_text(f->'owners')))
       AND (NOT (f ? 'projects') OR alkhoyool_private.sales_id(r.data->'main_project_id') IN (SELECT jsonb_array_elements_text(f->'projects')))),
  firsts AS MATERIALIZED (
    -- first inbound WhatsApp message ever, for contacts who wrote in the period
    SELECT l.client_id AS id, f.at, 'whatsapp' AS via
      FROM (SELECT DISTINCT i2.contact_id FROM public.alkhoyool_manychat_items i2
             WHERE kind = 'new_arrivals' AND ch IN ('any', 'whatsapp')
               AND i2.account_id = '1569714' AND i2.channel = 'whatsapp' AND i2.item_kind = 'message' AND i2.direction = 'in'
               AND i2.occurred_at BETWEEN p_from AND p_to) cand
      JOIN public.alkhoyool_manychat_client_links l ON l.account_id = '1569714' AND l.contact_id = cand.contact_id
      CROSS JOIN LATERAL (SELECT i.occurred_at AS at FROM public.alkhoyool_manychat_items i
                           WHERE i.account_id = '1569714' AND i.contact_id = cand.contact_id AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.direction = 'in'
                           ORDER BY i.occurred_at LIMIT 1) f
    UNION ALL
    SELECT alkhoyool_private.as_uuid(public._link_client_id_of(c.data)), min((c.data->>'call_time')::timestamptz), 'call'
      FROM public.records c WHERE kind = 'new_arrivals' AND ch IN ('any', 'call') AND c.model_id = (SELECT id FROM public.models WHERE name = 'phone_calls')
       AND c.data->>'direction' = 'inbound' AND c.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}T' AND public._link_client_id_of(c.data) IS NOT NULL
     GROUP BY 1
    UNION ALL
    SELECT r.id, r.created_at, 'created' FROM base r WHERE kind = 'new_arrivals' AND ch IN ('any', 'created') AND NOT (r.data ? 'source_import')),
  arrivals AS MATERIALIZED (SELECT id, min(at) AS at FROM firsts GROUP BY id),
  -- each group computed once, then matched to the clients the person may see
  members AS MATERIALIZED (
    SELECT a.id, a.at FROM arrivals a WHERE kind = 'new_arrivals' AND a.at BETWEEN p_from AND p_to
    UNION ALL
    SELECT br.client_id, min(br.tagged_at) FROM public.alk_broadcast_recipients br
     WHERE kind = 'broadcasts' AND br.status = 'tagged' AND br.client_id IS NOT NULL
       AND (CASE WHEN in_period
                 THEN br.broadcast_id IN (SELECT b.id FROM public.alk_broadcasts b WHERE b.status = 'tagged' AND coalesce(b.tagged_at, b.created_at) BETWEEN p_from AND p_to)
                 ELSE br.broadcast_id::text IN (SELECT jsonb_array_elements_text(g->'broadcast_ids')) END)
     GROUP BY br.client_id
    UNION ALL
    SELECT coalesce(e.client_id, l.client_id), min(e.at) FROM public.alk_manychat_signal_events e
      LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = e.account_id AND l.contact_id = e.contact_id
     WHERE kind = 'campaigns' AND coalesce(e.client_id, l.client_id) IS NOT NULL
       AND (CASE WHEN in_period
                 THEN e.campaign IN (SELECT DISTINCT e2.campaign FROM public.alk_manychat_signal_events e2 WHERE e2.campaign IS NOT NULL AND e2.at BETWEEN p_from AND p_to)
                 ELSE e.campaign IN (SELECT jsonb_array_elements_text(g->'campaigns')) END)
     GROUP BY 1)
  SELECT b.id, CASE WHEN kind = 'all' THEN p_from ELSE m.at END
    FROM base b LEFT JOIN members m ON m.id = b.id
   WHERE kind = 'all' OR (m.id IS NOT NULL AND m.at <= p_to);
END $$;

CREATE OR REPLACE FUNCTION public.alk_dashboard_card(p_spec jsonb, p_key text DEFAULT NULL, p_offset integer DEFAULT NULL, p_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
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
  END IF;
  ANALYZE _dg; ANALYZE _de;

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
                            AND t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now() THEN 'overdue'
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
             WHEN t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' AND (t.data->>'scheduled_datetime')::timestamptz < now() THEN 'overdue'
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
        'since', d.t0, 'n', d.n)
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
END $$;

COMMIT;
