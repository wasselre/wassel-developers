-- The main dashboard's key numbers, and «تجاهل» clients never counted
-- (owner, 20 October 2026).
--
-- 1. Clients tagged «تجاهل» in ManyChat (not qualified; alk_manychat_ignored,
--    20261019000000) are left out of every dashboard: the client group behind
--    every builder card (dashboard_group), the paid-ads numbers, and the key
--    numbers below. alkhoyool_private.dashboard_ignored(client) is the one test.
--    (alk_home_now / alk_home_period are being changed by another session and
--    get the same test there.)
--
-- 2. alk_key_numbers(from, to, seed): the headline numbers per department for
--    the period and the same number of days before it.
--    Customer service:
--      calls      inbound calls starting in working hours (the Sales coverage
--                 windows chosen for call answering) and how many were answered
--                 (handled seconds > 0); calls outside working hours apart
--      whatsapp   conversations that needed a person's reply (the app's response
--                 obligations, both the ManyChat number and the reps' lines;
--                 "no reply needed" left out): how many got one, how many within
--                 one working hour, and the average minutes to it (counted from
--                 when the working-hours clock started)
--      chats, calls_sample   five random conversations and five random answered
--                 calls of the period to review (seed: "five more")
--    Sales:
--      tasks      due in the period (not cancelled or skipped), completed, and
--                 completed by the end of their due day (Riyadh)
--      interested clients at «مهتم» now, and how many became «مهتم» in the period
--      booked, visited, reserved   in the period (imports by their real date)
--      closed     clients moved to «مغلق ناجح» in the period (stage changes are
--                 kept since 16 October 2026)
--    Marketing comes from alk_marketing_ads.
--
-- 3. alk_interested_clients(offset, limit): clients at «مهتم», 10 per page, most
--    recently updated first, with their last action, next action and last update.
BEGIN;

-- One test for "left out of dashboards": the client's ManyChat contact carries «تجاهل».
CREATE FUNCTION alkhoyool_private.dashboard_ignored(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT p_client IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.alkhoyool_manychat_client_links l
      JOIN public.alk_manychat_ignored i ON i.contact_id = l.contact_id AND i.removed_at IS NULL
     WHERE l.account_id = '1569714' AND l.client_id = p_client)
$$;

-- every builder card's client group leaves them out
DO $patch$
DECLARE src text; anchor text := '       AND (all_access OR alkhoyool_private.sales_record_access(r.model_id, r.id, r.data))';
BEGIN
  src := pg_get_functiondef('alkhoyool_private.dashboard_group(jsonb, timestamptz, timestamptz)'::regprocedure);
  IF position(anchor IN src) = 0 THEN RAISE EXCEPTION 'dashboard_group anchor not found'; END IF;
  src := replace(src, anchor, anchor || '
       AND NOT alkhoyool_private.dashboard_ignored(r.id)');
  EXECUTE src;
END $patch$;

-- paid ads leave them out too
CREATE OR REPLACE FUNCTION public.alk_marketing_ads(p_from timestamptz, p_to timestamptz DEFAULT now()) RETURNS jsonb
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
       AND l.outcome NOT IN ('no_evidence', 'error', 'test_number', 'ignored') AND NOT alkhoyool_private.dashboard_ignored(l.client_id)),
  people AS (
    -- one row per person per window (a person who came twice counts once)
    SELECT w, client_id, bool_or(new_client) AS new_client, bool_or(booked) AS booked, bool_or(visited) AS visited, bool_or(reserved) AS reserved
      FROM leads GROUP BY 1, 2),
  daily AS MATERIALIZED (
    SELECT d.*, CASE WHEN d.day BETWEEN f AND t THEN 'now' ELSE 'before' END AS w
      FROM public.alk_meta_insights_daily d WHERE d.day BETWEEN pf AND t),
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
     WHERE o.level IN ('campaign', 'ad') AND (coalesce(p.spend, 0) > 0 OR coalesce(l.leads, 0) > 0 OR o.effective_status = 'ACTIVE')),
  days AS (
    SELECT g::date AS day,
           round(coalesce((SELECT sum(spend) FROM daily d WHERE d.level = 'campaign' AND d.day = g::date), 0), 2) AS spend,
           coalesce((SELECT sum(conversations) FROM daily d WHERE d.level = 'campaign' AND d.day = g::date), 0) AS conversations,
           (SELECT count(DISTINCT client_id) FROM leads l WHERE l.day = g::date) AS leads
      FROM generate_series(f, t, interval '1 day') g)
  SELECT jsonb_build_object(
    'currency', s.currency, 'updated_at', s.last_success_at, 'timezone', tz, 'from', f, 'to', t, 'before_from', pf, 'before_to', pt,
    'totals', (SELECT jsonb_object_agg(w, v) FROM totals),
    'campaigns', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'level' - 'campaign_meta_id' - 'adset_meta_id' - 'adset' - 'campaign'
        ORDER BY (r.status = 'ACTIVE') DESC, r.spend DESC, r.name) FROM rows r WHERE r.level = 'campaign'), '[]'),
    'ads', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'level' ORDER BY r.spend DESC, r.leads DESC, r.name) FROM rows r WHERE r.level = 'ad'), '[]'),
    'daily', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day) FROM days d), '[]'))
  INTO out;
  RETURN out;
END $$;

CREATE FUNCTION public.alk_key_numbers(p_from timestamptz, p_to timestamptz DEFAULT now(), p_seed integer DEFAULT 0) RETURNS jsonb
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
           nullif(r.data->>'duration_seconds', '')::numeric AS seconds, r.data->>'agent_name' AS agent,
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
        'minutes', round(x.minutes::numeric, 0), 'status', x.status) ORDER BY x.first_arrival_at DESC)
      FROM (SELECT * FROM convs c WHERE c.first_arrival_at >= p_from ORDER BY md5(c.id::text || p_seed::text) LIMIT 5) x), '[]'),
    'calls_sample', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'client_id', x.client_id, 'name', (SELECT r.data->>'client_name' FROM public.records r WHERE r.id = x.client_id),
        'direction', x.dir, 'at', x.at, 'seconds', x.seconds, 'agent', x.agent, 'recorded', x.recorded) ORDER BY x.at DESC)
      FROM (SELECT * FROM calls_ok c WHERE c.answered AND c.at >= p_from ORDER BY c.recorded DESC, md5(c.id::text || p_seed::text) LIMIT 5) x), '[]'))
  INTO out;
  RETURN out;
END $$;

-- Clients at «مهتم», most recently updated first, with their last action, next action and last update.
CREATE FUNCTION public.alk_interested_clients(p_offset integer DEFAULT 0, p_limit integer DEFAULT 10) RETURNS jsonb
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
  WITH c AS MATERIALIZED (
    SELECT r.id, r.data, r.updated_at FROM public.records r
     WHERE r.model_id = m_c AND r.data->>'client_stage' = 'مهتم' AND coalesce(r.data->>'is_retired', 'false') <> 'true'
       AND NOT alkhoyool_private.dashboard_ignored(r.id)),
  page AS (SELECT * FROM c ORDER BY c.updated_at DESC, c.id OFFSET off LIMIT lim)
  SELECT jsonb_build_object('total', (SELECT count(*) FROM c), 'offset', off, 'clients', coalesce((SELECT jsonb_agg(jsonb_build_object(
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

REVOKE ALL ON FUNCTION alkhoyool_private.dashboard_ignored(uuid), public.alk_key_numbers(timestamptz, timestamptz, integer),
  public.alk_interested_clients(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.dashboard_ignored(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_key_numbers(timestamptz, timestamptz, integer), public.alk_interested_clients(integer, integer) TO authenticated, service_role;

COMMIT;
