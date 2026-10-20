-- Every «الأهم» number opens the records behind it (owner, 20 October 2026),
-- and chats open in the app's chat pop-up, not another page.
--
-- alk_key_drill(key, from, to, offset): 10 per page, newest first, by the same
-- rules as alk_key_numbers (20261020150000), «تجاهل» clients left out.
--   calls_in_hours, calls_unanswered, calls_outside          the calls
--   wa, wa_late (not within a working hour), wa_unreplied    the conversations
--   tasks_due, tasks_not_done                                the tasks
--   became_interested, closed                                the clients and when
--   booked, visited, reserved                                the records
--   leads                                                    people from ads
-- A chat row carries what the pop-up needs: the ManyChat contact for the main
-- number, or the chat record for a rep's line.
-- Also: a call's agent saved as a user id (duty credit) now shows the name;
-- paid ads can be filtered by campaign; interested clients by project (from
-- their bot taps, appointments, visits and ads) and by last activity.
BEGIN;

-- A call's agent: the person's name when it is a user id, else as written.
CREATE FUNCTION alkhoyool_private.agent_label(v text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce((SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u
                    WHERE v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND u.id = v::uuid), v)
$$;

-- Where a response obligation's conversation opens: {contact_id} (ManyChat) or {chat_record_id} (a rep's line).
CREATE FUNCTION alkhoyool_private.chat_target(p_obligation uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE WHEN o.company_number LIKE 'waha:%' THEN jsonb_build_object('chat_record_id', (
                SELECT m.conversation_record_id FROM public.alk_contacts k JOIN public.chat_messages m ON m.id = k.source_id
                 WHERE k.id = ANY (o.source_ids::uuid[]) AND m.conversation_record_id IS NOT NULL ORDER BY k.arrived_at DESC LIMIT 1))
              ELSE jsonb_build_object('contact_id', (
                SELECT l.contact_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = '1569714' AND l.client_id = o.client_id
                 ORDER BY l.linked_at DESC LIMIT 1)) END
    FROM public.alk_response_obligations o WHERE o.id = p_obligation
$$;

CREATE OR REPLACE FUNCTION public.alk_key_numbers(p_from timestamptz, p_to timestamptz DEFAULT now(), p_seed integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  ws uuid := alkhoyool_private.workspace_of_kind('sales');
  t timestamptz := coalesce(p_to, now());
  shift interval;
  covs text[];
  m_c uuid := (SELECT id FROM public.models WHERE name = 'clients');
  m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
  m_pc uuid := (SELECT id FROM public.models WHERE name = 'phone_calls');
  m_a uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  m_v uuid := (SELECT id FROM public.models WHERE name = 'visits');
  m_r uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  out jsonb;
BEGIN
  IF p_from IS NULL OR t < p_from OR t - p_from > interval '401 days' THEN RAISE EXCEPTION 'invalid_period'; END IF;
  shift := t - p_from;
  SELECT coalesce(array_agg(c), ARRAY['customer_service', 'sales']) INTO covs
    FROM public.alk_workspaces w, jsonb_array_elements_text(coalesce(w.settings->'targets'->'call_answer_coverages', '["customer_service","sales"]')) c
   WHERE w.id = ws;

  WITH w AS (SELECT * FROM (VALUES ('now', p_from, t), ('before', p_from - shift, p_from)) v(k, f, e)),
  hours AS MATERIALIZED (SELECT starts_at, ends_at FROM alkhoyool_private.ws_windows(ws, NULL, p_from - shift, t) WHERE coverage = ANY (covs)),
  calls AS MATERIALIZED (
    SELECT r.id, alkhoyool_private.ts_or(r.data->>'call_time', NULL) AS at,
           coalesce(r.data->>'direction', r.data->>'maqsam_type') AS dir,
           coalesce(nullif(r.data->>'maqsam_handling_seconds', '')::numeric, 0) > 0 AS answered,
           alkhoyool_private.as_uuid(public._link_client_id_of(r.data)) AS client_id,
           nullif(r.data->>'duration_seconds', '')::numeric AS seconds, alkhoyool_private.agent_label(r.data->>'agent_name') AS agent,
           (r.data->>'maqsam_recording_status' = 'ready' OR nullif(r.data->>'recording_url', '') IS NOT NULL
             OR EXISTS (SELECT 1 FROM public.files fl WHERE fl.record_id = r.id AND fl.mime_type LIKE 'audio/%')) AS recorded
      FROM public.records r
     WHERE r.model_id = m_pc AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) >= p_from - shift AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) < t),
  calls_ok AS (SELECT c.*, EXISTS (SELECT 1 FROM hours h WHERE c.at >= h.starts_at AND c.at < h.ends_at) AS in_hours
                 FROM calls c WHERE NOT alkhoyool_private.dashboard_ignored(c.client_id)),
  convs AS MATERIALIZED (
    SELECT o.id, o.client_id, o.company_number, o.status, o.first_arrival_at, o.responded_at,
           CASE WHEN o.responded_at IS NOT NULL THEN greatest(0, extract(epoch FROM o.responded_at - coalesce(o.clock_started_at, o.first_arrival_at)) / 60) END AS minutes
      FROM public.alk_response_obligations o
     WHERE o.channel = 'whatsapp' AND o.status <> 'no_reply_needed' AND o.first_arrival_at >= p_from - shift AND o.first_arrival_at < t
       AND NOT alkhoyool_private.dashboard_ignored(o.client_id)),
  tasks AS MATERIALIZED (
    SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(f.data->'client_id')) AS client_id, coalesce(f.data->>'followup_status', 'open') AS status,
           alkhoyool_private.ts_or(f.data->>'scheduled_datetime', NULL) AS due, alkhoyool_private.ts_or(f.data->>'actual_datetime', NULL) AS done_at
      FROM public.records f WHERE f.model_id = m_f AND coalesce(f.data->>'followup_status', 'open') NOT IN ('cancelled', 'skipped')
       AND alkhoyool_private.ts_or(f.data->>'scheduled_datetime', NULL) >= p_from - shift AND alkhoyool_private.ts_or(f.data->>'scheduled_datetime', NULL) < t),
  moves AS MATERIALIZED (
    SELECT h.client_id, h.at, h.after->>'client_stage' AS stage FROM public.alk_record_history h
     WHERE h.model_name = 'clients' AND h.op = 'update' AND 'client_stage' = ANY (h.changed) AND h.at >= p_from - shift AND h.at < t
       AND h.after->>'client_stage' IN ('مهتم', 'مغلق ناجح') AND NOT alkhoyool_private.dashboard_ignored(h.client_id)),
  happened AS MATERIALIZED (
    SELECT CASE mm.name WHEN 'appointments' THEN 'booked' WHEN 'visits' THEN 'visited' ELSE 'reserved' END AS k,
           alkhoyool_private.as_uuid(alkhoyool_private.sales_id(r.data->'client_id')) AS client_id,
           CASE WHEN NOT r.data ? 'source_import' THEN r.created_at
                WHEN mm.name = 'appointments' THEN alkhoyool_private.ts_or(r.data->>'appointment_date', NULL)
                WHEN mm.name = 'visits' THEN alkhoyool_private.ts_or(r.data->>'scheduled_datetime', NULL) END AS at
      FROM public.records r JOIN public.models mm ON mm.id = r.model_id AND mm.id IN (m_a, m_v, m_r)),
  per AS (
    SELECT w.k, jsonb_build_object(
      'calls_in_hours', (SELECT count(*) FROM calls_ok c WHERE c.dir = 'inbound' AND c.in_hours AND c.at >= w.f AND c.at < w.e),
      'calls_answered', (SELECT count(*) FROM calls_ok c WHERE c.dir = 'inbound' AND c.in_hours AND c.answered AND c.at >= w.f AND c.at < w.e),
      'calls_outside', (SELECT count(*) FROM calls_ok c WHERE c.dir = 'inbound' AND NOT c.in_hours AND c.at >= w.f AND c.at < w.e),
      'calls_outside_answered', (SELECT count(*) FROM calls_ok c WHERE c.dir = 'inbound' AND NOT c.in_hours AND c.answered AND c.at >= w.f AND c.at < w.e),
      'wa_conversations', (SELECT count(*) FROM convs c WHERE c.first_arrival_at >= w.f AND c.first_arrival_at < w.e),
      'wa_replied', (SELECT count(*) FROM convs c WHERE c.responded_at IS NOT NULL AND c.first_arrival_at >= w.f AND c.first_arrival_at < w.e),
      'wa_within_hour', (SELECT count(*) FROM convs c WHERE c.minutes <= 60 AND c.first_arrival_at >= w.f AND c.first_arrival_at < w.e),
      'wa_avg_minutes', (SELECT round(avg(c.minutes)::numeric, 1) FROM convs c WHERE c.minutes IS NOT NULL AND c.first_arrival_at >= w.f AND c.first_arrival_at < w.e),
      'tasks_due', (SELECT count(*) FROM tasks x WHERE x.due >= w.f AND x.due < w.e AND NOT alkhoyool_private.dashboard_ignored(x.client_id)),
      'tasks_done', (SELECT count(*) FROM tasks x WHERE x.status = 'completed' AND x.due >= w.f AND x.due < w.e AND NOT alkhoyool_private.dashboard_ignored(x.client_id)),
      'tasks_same_day', (SELECT count(*) FROM tasks x WHERE x.status = 'completed' AND (x.done_at AT TIME ZONE 'Asia/Riyadh')::date <= (x.due AT TIME ZONE 'Asia/Riyadh')::date
                           AND x.due >= w.f AND x.due < w.e AND NOT alkhoyool_private.dashboard_ignored(x.client_id)),
      'became_interested', (SELECT count(DISTINCT m.client_id) FROM moves m WHERE m.stage = 'مهتم' AND m.at >= w.f AND m.at < w.e),
      'closed', (SELECT count(DISTINCT m.client_id) FROM moves m WHERE m.stage = 'مغلق ناجح' AND m.at >= w.f AND m.at < w.e),
      'booked', (SELECT count(*) FROM happened x WHERE x.k = 'booked' AND x.at >= w.f AND x.at < w.e AND NOT alkhoyool_private.dashboard_ignored(x.client_id)),
      'visited', (SELECT count(*) FROM happened x WHERE x.k = 'visited' AND x.at >= w.f AND x.at < w.e AND NOT alkhoyool_private.dashboard_ignored(x.client_id)),
      'reserved', (SELECT count(*) FROM happened x WHERE x.k = 'reserved' AND x.at >= w.f AND x.at < w.e AND NOT alkhoyool_private.dashboard_ignored(x.client_id))) AS v
      FROM w)
  SELECT jsonb_build_object(
    'from', p_from, 'to', t, 'before_from', p_from - shift,
    'now', (SELECT v FROM per WHERE k = 'now'), 'before', (SELECT v FROM per WHERE k = 'before'),
    'interested_now', (SELECT count(*) FROM public.records c WHERE c.model_id = m_c AND c.data->>'client_stage' = 'مهتم'
                         AND coalesce(c.data->>'is_retired', 'false') <> 'true' AND NOT alkhoyool_private.dashboard_ignored(c.id)),
    'chats', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'client_id', x.client_id, 'name', (SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id),
        'line', CASE WHEN x.company_number LIKE 'waha:%' THEN 'rep' ELSE 'main' END, 'at', x.first_arrival_at, 'replied_at', x.responded_at,
        'minutes', round(x.minutes::numeric, 0), 'status', x.status) || alkhoyool_private.chat_target(x.id) ORDER BY x.first_arrival_at DESC)
      FROM (SELECT * FROM convs c WHERE c.first_arrival_at >= p_from ORDER BY md5(c.id::text || p_seed::text) LIMIT 5) x), '[]'),
    'calls_sample', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'client_id', x.client_id, 'name', (SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id),
        'direction', x.dir, 'at', x.at, 'seconds', x.seconds, 'agent', x.agent, 'recorded', x.recorded) ORDER BY x.at DESC)
      FROM (SELECT * FROM calls_ok c WHERE c.answered AND c.at >= p_from ORDER BY c.recorded DESC, md5(c.id::text || p_seed::text) LIMIT 5) x), '[]'))
  INTO out;
  RETURN out;
END $$;

CREATE FUNCTION public.alk_key_drill(p_key text, p_from timestamptz, p_to timestamptz DEFAULT now(), p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  ws uuid := alkhoyool_private.workspace_of_kind('sales');
  t timestamptz := coalesce(p_to, now());
  off integer := greatest(coalesce(p_offset, 0), 0);
  covs text[];
  m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
  m_pc uuid := (SELECT id FROM public.models WHERE name = 'phone_calls');
  m_a uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  m_v uuid := (SELECT id FROM public.models WHERE name = 'visits');
  m_r uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  rows jsonb; total integer;
BEGIN
  IF p_from IS NULL OR t < p_from OR t - p_from > interval '401 days' THEN RAISE EXCEPTION 'invalid_period'; END IF;

  IF p_key IN ('calls_in_hours', 'calls_unanswered', 'calls_outside') THEN
    SELECT coalesce(array_agg(c), ARRAY['customer_service', 'sales']) INTO covs
      FROM public.alk_workspaces w, jsonb_array_elements_text(coalesce(w.settings->'targets'->'call_answer_coverages', '["customer_service","sales"]')) c WHERE w.id = ws;
    WITH hours AS MATERIALIZED (SELECT starts_at, ends_at FROM alkhoyool_private.ws_windows(ws, NULL, p_from, t) WHERE coverage = ANY (covs)),
    calls AS MATERIALIZED (
      SELECT r.id, alkhoyool_private.ts_or(r.data->>'call_time', NULL) AS at, coalesce(r.data->>'direction', r.data->>'maqsam_type') AS dir,
             coalesce(nullif(r.data->>'maqsam_handling_seconds', '')::numeric, 0) > 0 AS answered,
             alkhoyool_private.as_uuid(public._link_client_id_of(r.data)) AS client_id, r.data->>'customer_phone' AS phone,
             nullif(r.data->>'duration_seconds', '')::numeric AS seconds, alkhoyool_private.agent_label(r.data->>'agent_name') AS agent
        FROM public.records r
       WHERE r.model_id = m_pc AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) >= p_from AND alkhoyool_private.ts_or(r.data->>'call_time', NULL) < t),
    picked AS MATERIALIZED (
      SELECT c.*, EXISTS (SELECT 1 FROM hours h WHERE c.at >= h.starts_at AND c.at < h.ends_at) AS in_hours FROM calls c
       WHERE c.dir = 'inbound' AND NOT alkhoyool_private.dashboard_ignored(c.client_id)),
    chosen AS (SELECT * FROM picked p WHERE CASE p_key WHEN 'calls_in_hours' THEN p.in_hours WHEN 'calls_unanswered' THEN p.in_hours AND NOT p.answered ELSE NOT p.in_hours END)
    SELECT (SELECT count(*) FROM chosen), (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'call', 'id', x.id, 'client_id', x.client_id,
        'name', coalesce((SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id), x.phone), 'at', x.at,
        'answered', x.answered, 'in_hours', x.in_hours, 'seconds', x.seconds, 'agent', x.agent) ORDER BY x.at DESC), '[]')
        FROM (SELECT * FROM chosen ORDER BY at DESC OFFSET off LIMIT 10) x) INTO total, rows;

  ELSIF p_key IN ('wa', 'wa_late', 'wa_unreplied') THEN
    WITH convs AS MATERIALIZED (
      SELECT o.id, o.client_id, o.company_number, o.status, o.first_arrival_at, o.responded_at, o.customer_phone,
             CASE WHEN o.responded_at IS NOT NULL THEN greatest(0, extract(epoch FROM o.responded_at - coalesce(o.clock_started_at, o.first_arrival_at)) / 60) END AS minutes
        FROM public.alk_response_obligations o
       WHERE o.channel = 'whatsapp' AND o.status <> 'no_reply_needed' AND o.first_arrival_at >= p_from AND o.first_arrival_at < t
         AND NOT alkhoyool_private.dashboard_ignored(o.client_id)),
    chosen AS (SELECT * FROM convs c WHERE CASE p_key WHEN 'wa' THEN true WHEN 'wa_late' THEN c.minutes IS NULL OR c.minutes > 60 ELSE c.responded_at IS NULL END)
    SELECT (SELECT count(*) FROM chosen), (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'chat', 'id', x.id, 'client_id', x.client_id,
        'name', coalesce((SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id), x.customer_phone),
        'line', CASE WHEN x.company_number LIKE 'waha:%' THEN 'rep' ELSE 'main' END, 'at', x.first_arrival_at, 'replied_at', x.responded_at,
        'minutes', round(x.minutes::numeric, 0), 'status', x.status) || alkhoyool_private.chat_target(x.id) ORDER BY x.first_arrival_at DESC), '[]')
        FROM (SELECT * FROM chosen ORDER BY first_arrival_at DESC OFFSET off LIMIT 10) x) INTO total, rows;

  ELSIF p_key IN ('tasks_due', 'tasks_not_done') THEN
    WITH tasks AS MATERIALIZED (
      SELECT f.id, alkhoyool_private.as_uuid(alkhoyool_private.sales_id(f.data->'client_id')) AS client_id, coalesce(f.data->>'followup_status', 'open') AS status,
             alkhoyool_private.sales_id(f.data->'followup_type') AS type, f.data->>'call_result' AS result,
             alkhoyool_private.ts_or(f.data->>'scheduled_datetime', NULL) AS due, alkhoyool_private.ts_or(f.data->>'actual_datetime', NULL) AS done_at,
             alkhoyool_private.as_uuid(alkhoyool_private.sales_id(f.data->'sales_rep')) AS rep
        FROM public.records f WHERE f.model_id = m_f AND coalesce(f.data->>'followup_status', 'open') NOT IN ('cancelled', 'skipped')
         AND alkhoyool_private.ts_or(f.data->>'scheduled_datetime', NULL) >= p_from AND alkhoyool_private.ts_or(f.data->>'scheduled_datetime', NULL) < t),
    chosen AS (SELECT * FROM tasks x WHERE NOT alkhoyool_private.dashboard_ignored(x.client_id) AND (p_key = 'tasks_due' OR x.status <> 'completed'))
    SELECT (SELECT count(*) FROM chosen), (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'task', 'id', x.id, 'client_id', x.client_id,
        'name', (SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id), 'at', x.due, 'type', x.type, 'status', x.status,
        'result', x.result, 'done_at', x.done_at,
        'rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = x.rep)) ORDER BY x.due DESC), '[]')
        FROM (SELECT * FROM chosen ORDER BY due DESC OFFSET off LIMIT 10) x) INTO total, rows;

  ELSIF p_key IN ('became_interested', 'closed') THEN
    WITH moves AS MATERIALIZED (
      SELECT DISTINCT ON (h.client_id) h.client_id, h.at, h.actor_user_id FROM public.alk_record_history h
       WHERE h.model_name = 'clients' AND h.op = 'update' AND 'client_stage' = ANY (h.changed) AND h.at >= p_from AND h.at < t
         AND h.after->>'client_stage' = CASE p_key WHEN 'closed' THEN 'مغلق ناجح' ELSE 'مهتم' END AND NOT alkhoyool_private.dashboard_ignored(h.client_id)
       ORDER BY h.client_id, h.at DESC)
    SELECT (SELECT count(*) FROM moves), (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'client', 'id', x.client_id, 'client_id', x.client_id,
        'name', (SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id), 'at', x.at,
        'stage', (SELECT r.data->>'client_stage' FROM public.records r WHERE r.id = x.client_id),
        'by', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = x.actor_user_id)) ORDER BY x.at DESC), '[]')
        FROM (SELECT * FROM moves ORDER BY at DESC OFFSET off LIMIT 10) x) INTO total, rows;

  ELSIF p_key IN ('booked', 'visited', 'reserved') THEN
    WITH happened AS MATERIALIZED (
      SELECT r.id, r.data, alkhoyool_private.as_uuid(alkhoyool_private.sales_id(r.data->'client_id')) AS client_id,
             CASE WHEN NOT r.data ? 'source_import' THEN r.created_at
                  WHEN p_key = 'booked' THEN alkhoyool_private.ts_or(r.data->>'appointment_date', NULL)
                  WHEN p_key = 'visited' THEN alkhoyool_private.ts_or(r.data->>'scheduled_datetime', NULL) END AS at
        FROM public.records r WHERE r.model_id = CASE p_key WHEN 'booked' THEN m_a WHEN 'visited' THEN m_v ELSE m_r END),
    chosen AS (SELECT * FROM happened x WHERE x.at >= p_from AND x.at < t AND NOT alkhoyool_private.dashboard_ignored(x.client_id))
    SELECT (SELECT count(*) FROM chosen), (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', CASE p_key WHEN 'booked' THEN 'appointment' WHEN 'visited' THEN 'visit' ELSE 'reservation' END,
        'id', x.id, 'client_id', x.client_id, 'name', coalesce((SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id), x.data->>'client_name'),
        'at', x.at, 'status', coalesce(x.data->>'appointment_status', x.data->>'visit_result', x.data->>'reservation_status'),
        'when', coalesce(x.data->>'appointment_date', x.data->>'scheduled_datetime', x.data->>'reservation_date')) ORDER BY x.at DESC), '[]')
        FROM (SELECT * FROM chosen ORDER BY at DESC OFFSET off LIMIT 10) x) INTO total, rows;

  ELSIF p_key = 'leads' THEN
    PERFORM alkhoyool_private.ad_leads_reader();
    WITH leads AS MATERIALIZED (
      SELECT DISTINCT ON (l.client_id) l.client_id, l.event_at, l.label, l.new_client FROM public.alk_ad_leads l
       WHERE l.meta_ad_id IS NOT NULL AND l.client_id IS NOT NULL AND l.event_at >= p_from AND l.event_at < t
         AND l.outcome NOT IN ('no_evidence', 'error', 'test_number', 'ignored') AND NOT alkhoyool_private.dashboard_ignored(l.client_id)
       ORDER BY l.client_id, l.event_at)
    SELECT (SELECT count(*) FROM leads), (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'lead', 'id', x.client_id, 'client_id', x.client_id,
        'name', (SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id), 'at', x.event_at, 'ad', x.label, 'new_client', x.new_client,
        'stage', (SELECT r.data->>'client_stage' FROM public.records r WHERE r.id = x.client_id)) ORDER BY x.event_at DESC), '[]')
        FROM (SELECT * FROM leads ORDER BY event_at DESC OFFSET off LIMIT 10) x) INTO total, rows;

  ELSE
    RAISE EXCEPTION 'invalid_key';
  END IF;
  RETURN jsonb_build_object('key', p_key, 'total', total, 'offset', off, 'rows', rows);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.agent_label(text), alkhoyool_private.chat_target(uuid), public.alk_key_drill(text, timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.agent_label(text), alkhoyool_private.chat_target(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_key_drill(text, timestamptz, timestamptz, integer) TO authenticated, service_role;

-- Filters (owner, 20 October 2026): paid ads by campaign; interested clients by project and last activity.
DROP FUNCTION public.alk_marketing_ads(timestamptz, timestamptz);
CREATE FUNCTION public.alk_marketing_ads(p_from timestamptz, p_to timestamptz DEFAULT now(), p_campaign text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.ad_leads_reader();
  s alkhoyool_private.meta_insights_state;
  tz text; f date; t date; n integer; pf date; pt date;
  m_a uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  m_v uuid := (SELECT id FROM public.models WHERE name = 'visits');
  m_r uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  out jsonb;
BEGIN
  SELECT * INTO s FROM alkhoyool_private.meta_insights_state WHERE singleton;
  tz := coalesce(s.timezone, 'Asia/Riyadh');
  f := (p_from AT TIME ZONE tz)::date; t := (coalesce(p_to, now()) AT TIME ZONE tz)::date;
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'invalid_period'; END IF;
  n := t - f + 1; pf := f - n; pt := f - 1;

  WITH leads AS MATERIALIZED (
    -- people the app recorded from an ad, in either window, with what they did after
    SELECT l.meta_ad_id, o.campaign_meta_id, l.client_id, l.new_client, l.event_at,
           CASE WHEN (l.event_at AT TIME ZONE tz)::date BETWEEN f AND t THEN 'now' ELSE 'before' END AS w,
           (l.event_at AT TIME ZONE tz)::date AS day,
           EXISTS (SELECT 1 FROM public.records a WHERE a.model_id = m_a AND NOT a.data ? 'source_import' AND a.created_at >= l.event_at
                     AND alkhoyool_private.sales_id(a.data->'client_id') = l.client_id::text) AS booked,
           EXISTS (SELECT 1 FROM public.records v WHERE v.model_id = m_v AND NOT v.data ? 'source_import' AND v.created_at >= l.event_at
                     AND alkhoyool_private.sales_id(v.data->'client_id') = l.client_id::text) AS visited,
           EXISTS (SELECT 1 FROM public.records r WHERE r.model_id = m_r AND r.created_at >= l.event_at
                     AND alkhoyool_private.sales_id(r.data->'client_id') = l.client_id::text) AS reserved
      FROM public.alk_ad_leads l LEFT JOIN public.alk_meta_objects o ON o.meta_id = l.meta_ad_id AND o.level = 'ad'
     WHERE l.meta_ad_id IS NOT NULL AND l.client_id IS NOT NULL AND (l.event_at AT TIME ZONE tz)::date BETWEEN pf AND t
       AND l.outcome NOT IN ('no_evidence', 'error', 'test_number', 'ignored') AND NOT alkhoyool_private.dashboard_ignored(l.client_id)
       AND (p_campaign IS NULL OR o.campaign_meta_id = p_campaign)),
  people AS (
    -- one row per person per window (a person who came twice counts once)
    SELECT w, client_id, bool_or(new_client) AS new_client, bool_or(booked) AS booked, bool_or(visited) AS visited, bool_or(reserved) AS reserved
      FROM leads GROUP BY 1, 2),
  daily AS MATERIALIZED (
    SELECT d.*, CASE WHEN d.day BETWEEN f AND t THEN 'now' ELSE 'before' END AS w
      FROM public.alk_meta_insights_daily d WHERE d.day BETWEEN pf AND t
       AND (p_campaign IS NULL OR d.campaign_meta_id = p_campaign OR (d.level = 'campaign' AND d.meta_id = p_campaign))),
  meta_sums AS (
    SELECT w, sum(spend) AS spend, sum(impressions) AS impressions, sum(reach) AS reach, sum(link_clicks) AS link_clicks,
           sum(conversations) AS conversations, sum(first_replies) AS first_replies
      FROM daily WHERE level = 'campaign' GROUP BY 1),
  totals AS (
    SELECT k.w, jsonb_build_object(
      'spend', round(coalesce(m.spend, 0), 2), 'impressions', coalesce(m.impressions, 0), 'reach', coalesce(m.reach, 0),
      'link_clicks', coalesce(m.link_clicks, 0), 'conversations', coalesce(m.conversations, 0), 'first_replies', coalesce(m.first_replies, 0),
      'leads', (SELECT count(*) FROM people p WHERE p.w = k.w), 'new_clients', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.new_client),
      'booked', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.booked), 'visited', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.visited),
      'reserved', (SELECT count(*) FROM people p WHERE p.w = k.w AND p.reserved)) AS v
      FROM (VALUES ('now'), ('before')) k(w) LEFT JOIN meta_sums m ON m.w = k.w),
  per AS (
    -- Meta's numbers and the app's people for one campaign or ad, this period
    SELECT d.level, d.meta_id, sum(d.spend) AS spend, sum(d.impressions) AS impressions, sum(d.link_clicks) AS link_clicks,
           sum(d.conversations) AS conversations, sum(d.first_replies) AS first_replies
      FROM daily d WHERE d.w = 'now' AND d.level IN ('campaign', 'ad') GROUP BY 1, 2),
  lead_per AS (
    SELECT 'ad' AS level, meta_ad_id AS meta_id, count(DISTINCT client_id) AS leads, count(DISTINCT client_id) FILTER (WHERE new_client) AS new_clients,
           count(DISTINCT client_id) FILTER (WHERE booked) AS booked, count(DISTINCT client_id) FILTER (WHERE visited) AS visited
      FROM leads WHERE w = 'now' GROUP BY 2
    UNION ALL
    SELECT 'campaign', campaign_meta_id, count(DISTINCT client_id), count(DISTINCT client_id) FILTER (WHERE new_client),
           count(DISTINCT client_id) FILTER (WHERE booked), count(DISTINCT client_id) FILTER (WHERE visited)
      FROM leads WHERE w = 'now' AND campaign_meta_id IS NOT NULL GROUP BY 2),
  rows AS (
    SELECT o.level, o.meta_id, o.name, o.effective_status AS status, o.campaign_meta_id, o.adset_meta_id,
           (SELECT x.name FROM public.alk_meta_objects x WHERE x.meta_id = o.adset_meta_id) AS adset,
           (SELECT x.name FROM public.alk_meta_objects x WHERE x.meta_id = o.campaign_meta_id) AS campaign,
           round(coalesce(p.spend, 0), 2) AS spend, coalesce(p.impressions, 0) AS impressions, coalesce(p.link_clicks, 0) AS link_clicks,
           coalesce(p.conversations, 0) AS conversations, coalesce(p.first_replies, 0) AS first_replies,
           coalesce(l.leads, 0) AS leads, coalesce(l.new_clients, 0) AS new_clients, coalesce(l.booked, 0) AS booked, coalesce(l.visited, 0) AS visited
      FROM public.alk_meta_objects o
      LEFT JOIN per p ON p.level = o.level AND p.meta_id = o.meta_id
      LEFT JOIN lead_per l ON l.level = o.level AND l.meta_id = o.meta_id
     WHERE o.level IN ('campaign', 'ad') AND (coalesce(p.spend, 0) > 0 OR coalesce(l.leads, 0) > 0 OR o.effective_status = 'ACTIVE')
       AND (p_campaign IS NULL OR o.meta_id = p_campaign OR o.campaign_meta_id = p_campaign)),
  days AS (
    SELECT g::date AS day,
           round(coalesce((SELECT sum(spend) FROM daily d WHERE d.level = 'campaign' AND d.day = g::date), 0), 2) AS spend,
           coalesce((SELECT sum(conversations) FROM daily d WHERE d.level = 'campaign' AND d.day = g::date), 0) AS conversations,
           (SELECT count(DISTINCT client_id) FROM leads l WHERE l.day = g::date) AS leads
      FROM generate_series(f, t, interval '1 day') g)
  SELECT jsonb_build_object(
    'currency', s.currency, 'updated_at', s.last_success_at, 'campaign', p_campaign,
    -- campaigns to choose from: running ones and any that spent in the last 90 days
    'campaign_options', coalesce((SELECT jsonb_agg(jsonb_build_object('meta_id', o.meta_id, 'name', o.name, 'status', o.effective_status) ORDER BY (o.effective_status = 'ACTIVE') DESC, o.name)
        FROM public.alk_meta_objects o WHERE o.level = 'campaign' AND (o.effective_status = 'ACTIVE' OR EXISTS (SELECT 1 FROM public.alk_meta_insights_daily d
          WHERE d.level = 'campaign' AND d.meta_id = o.meta_id AND d.spend > 0 AND d.day >= (now() AT TIME ZONE tz)::date - 90))), '[]'), 'timezone', tz, 'from', f, 'to', t, 'before_from', pf, 'before_to', pt,
    'totals', (SELECT jsonb_object_agg(w, v) FROM totals),
    'campaigns', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'level' - 'campaign_meta_id' - 'adset_meta_id' - 'adset' - 'campaign'
        ORDER BY (r.status = 'ACTIVE') DESC, r.spend DESC, r.name) FROM rows r WHERE r.level = 'campaign'), '[]'),
    'ads', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'level' ORDER BY r.spend DESC, r.leads DESC, r.name) FROM rows r WHERE r.level = 'ad'), '[]'),
    'daily', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day) FROM days d), '[]'))
  INTO out;
  RETURN out;
END $$;

DROP FUNCTION public.alk_interested_clients(integer, integer);
CREATE FUNCTION public.alk_interested_clients(p_offset integer DEFAULT 0, p_limit integer DEFAULT 10, p_project uuid DEFAULT NULL, p_activity text DEFAULT 'any') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.dashboard_user();
  m_c uuid := (SELECT id FROM public.models WHERE name = 'clients');
  m_f uuid := (SELECT id FROM public.models WHERE name = 'followups');
  lim integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  off integer := greatest(coalesce(p_offset, 0), 0);
  out jsonb;
BEGIN
  IF coalesce(p_activity, 'any') NOT IN ('any', '24h', '7d', '30d', 'older', 'none') THEN RAISE EXCEPTION 'invalid_activity'; END IF;
  WITH everyone AS MATERIALIZED (
    SELECT r.id, r.data, r.updated_at, alkhoyool_private.ts_or(r.data->>'last_activity_at', NULL) AS active_at FROM public.records r
     WHERE r.model_id = m_c AND r.data->>'client_stage' = 'مهتم' AND coalesce(r.data->>'is_retired', 'false') <> 'true'
       AND NOT alkhoyool_private.dashboard_ignored(r.id)),
  -- a client's projects: what they tapped in the bot, their appointments and visits, and the ad that brought them
  projects AS MATERIALIZED (
    SELECT DISTINCT x.client_id, x.project_id FROM (
      SELECT coalesce(e.client_id, l.client_id) AS client_id, e.project_id FROM public.alk_manychat_signal_events e
        LEFT JOIN public.alkhoyool_manychat_client_links l ON l.account_id = e.account_id AND l.contact_id = e.contact_id WHERE e.project_id IS NOT NULL
      UNION ALL
      SELECT alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'client_id')), alkhoyool_private.as_uuid(alkhoyool_private.sales_id(a.data->'project_id'))
        FROM public.records a WHERE a.model_id IN (SELECT id FROM public.models WHERE name IN ('appointments', 'visits'))
      UNION ALL
      SELECT l.client_id, l.project_id FROM public.alk_ad_leads l WHERE l.project_id IS NOT NULL) x
     WHERE x.client_id IN (SELECT id FROM everyone) AND x.project_id IS NOT NULL),
  c AS MATERIALIZED (
    SELECT e.* FROM everyone e
     WHERE (p_project IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.client_id = e.id AND p.project_id = p_project))
       AND CASE coalesce(p_activity, 'any') WHEN 'any' THEN true WHEN 'none' THEN e.active_at IS NULL
             WHEN 'older' THEN e.active_at < now() - interval '30 days'
             ELSE e.active_at >= now() - CASE p_activity WHEN '24h' THEN interval '1 day' WHEN '7d' THEN interval '7 days' ELSE interval '30 days' END END),
  page AS (SELECT * FROM c ORDER BY c.updated_at DESC, c.id OFFSET off LIMIT lim)
  SELECT jsonb_build_object('total', (SELECT count(*) FROM c), 'offset', off, 'all', (SELECT count(*) FROM everyone),
    'project_options', coalesce((SELECT jsonb_agg(jsonb_build_object('id', z.project_id, 'name', z.name, 'clients', z.n) ORDER BY z.n DESC) FROM (
        SELECT p.project_id, (SELECT r.data->>'project_name' FROM public.records r WHERE r.id = p.project_id) AS name, count(DISTINCT p.client_id) AS n
          FROM projects p GROUP BY 1) z WHERE z.name IS NOT NULL), '[]'),
    'clients', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'client_id', p.id, 'name', p.data->>'client_name', 'phone', p.data->>'phone_number',
      'owner', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = alkhoyool_private.as_uuid(alkhoyool_private.sales_id(p.data->'client_owner'))),
      'last_action', (SELECT jsonb_build_object('type', alkhoyool_private.sales_id(t.data->'followup_type'), 'result', t.data->>'call_result', 'at', t.data->>'actual_datetime')
                        FROM public.records t WHERE t.model_id = m_f AND alkhoyool_private.sales_id(t.data->'client_id') = p.id::text AND t.data->>'followup_status' = 'completed'
                       ORDER BY alkhoyool_private.ts_or(t.data->>'actual_datetime', t.updated_at) DESC LIMIT 1),
      'last_activity_at', p.data->>'last_activity_at',
      'next_action', p.data->>'next_action_type', 'next_action_due_at', p.data->>'next_action_due_at',
      'updated_at', p.updated_at) ORDER BY p.updated_at DESC, p.id) FROM page p), '[]'))
  INTO out;
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION public.alk_marketing_ads(timestamptz, timestamptz, text), public.alk_interested_clients(integer, integer, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_marketing_ads(timestamptz, timestamptz, text), public.alk_interested_clients(integer, integer, uuid, text) TO authenticated, service_role;

COMMIT;
