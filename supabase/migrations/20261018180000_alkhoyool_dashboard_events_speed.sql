-- Cheaper dashboard cards over many clients (18 October 2026). A card over
-- all 11,611 clients spent ~2.7 s of its ~3.5 s in timeline_events, so the
-- app counted cards one at a time. Two causes, measured live:
--   * As a SQL function its queries were planned without the client list, as
--     if it held 10 clients: WhatsApp messages were looked up contact by
--     contact (11,266 lookups, ~294k buffer hits) and each task assignment
--     was compared with the 11k ids one by one (~0.8 s).
--   * sales_id() and as_uuid() carry their own search_path, so they are not
--     inlined; ~10 calls per task row cost ~0.45 s.
-- timeline_events is now plpgsql planned for each call's own clients
-- (force_custom_plan); clients are matched by joins (a long constant id list
-- made planning cost 0.34 s), the per-row helpers are written out inline and
-- each call's link is worked out once. It gives the same events as the
-- version in 20261018150000 (imported records dated by their real dates),
-- which it replaces, so it must be applied after that one.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.timeline_events(p_clients uuid[], p_from timestamptz, p_to timestamptz)
RETURNS TABLE (client_id uuid, at timestamptz, kind text, actor_user_id uuid, actor_label text, source text, source_id text, detail jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
SET plan_cache_mode = force_custom_plan
AS $$
#variable_conflict use_column
DECLARE
  small boolean := cardinality(p_clients) <= 500;
  m_clients uuid := (SELECT id FROM public.models WHERE name = 'clients');
  m_followups uuid := (SELECT id FROM public.models WHERE name = 'followups');
  m_calls uuid := (SELECT id FROM public.models WHERE name = 'phone_calls');
  m_appointments uuid := (SELECT id FROM public.models WHERE name = 'appointments');
  m_visits uuid := (SELECT id FROM public.models WHERE name = 'visits');
  m_reservations uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  -- In the queries below, "sid(x)" is alkhoyool_private.sales_id(x) and
  -- "uuid(v)" is alkhoyool_private.as_uuid(v), written out:
  --   sid(x)  = CASE jsonb_typeof(x) WHEN 'array' THEN x->>0 WHEN 'object' THEN coalesce(x->>'user_id', x->>'id') ELSE x#>>'{}' END
  --   uuid(v) = CASE WHEN v ~* uuid_re THEN v::uuid END
  --   ts(v)   = alkhoyool_private.ts_or(v, NULL) = CASE WHEN v ~ '^\d{4}-\d{2}-\d{2}' THEN v::timestamptz END
  -- Filters keep alkhoyool_private.sales_id(data->'client_id') so the
  -- (model_id, sales_id(client_id)) index still serves a single client. A
  -- client id that matched one of the clients' ids (ct) is already a uuid in
  -- text form, so it is cast without the uuid(v) check.
  RETURN QUERY
  WITH c AS MATERIALIZED (SELECT unnest(p_clients) AS id),
  ct AS MATERIALIZED (SELECT id::text AS id FROM c),
  links AS MATERIALIZED (
    SELECT l.contact_id, l.client_id FROM public.alkhoyool_manychat_client_links l WHERE l.account_id = '1569714' AND l.client_id IN (SELECT id FROM c)),
  -- calls in the period with their client link (public._link_client_id_of(data), written out),
  -- worked out once per call before matching them to the clients
  calls AS MATERIALIZED (
    SELECT r.id, r.data, k.link FROM public.records r
     CROSS JOIN LATERAL (SELECT CASE WHEN r.data IS NULL THEN NULL WHEN jsonb_typeof(r.data->'client_link') = 'array' THEN nullif(r.data->'client_link'->>0, '')
                                     ELSE nullif(r.data->>'client_link', '') END AS link) k
     WHERE r.model_id = m_calls AND r.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}T' AND (r.data->>'call_time')::timestamptz BETWEEN p_from AND p_to)
  -- the client record
  -- (d.d = r.data unpacked once: client data is compressed, and reading it three times cost ~0.1 s on 11.6k clients;
  -- "|| '{}'" returns the same object, and the same answers for these three reads on any value)
  SELECT r.id, r.created_at, CASE WHEN d.d ? 'source_import' THEN 'client_imported' ELSE 'client_created' END, r.created_by_user_id, NULL::text, 'records'::text, r.id::text,
         jsonb_build_object('imported', d.d ? 'source_import', 'source', d.d->>'creation_source', 'sources', d.d->'client_sources')
    FROM public.records r CROSS JOIN LATERAL (SELECT r.data || '{}'::jsonb AS d OFFSET 0) d
   WHERE r.model_id = m_clients AND r.id IN (SELECT id FROM c) AND r.created_at BETWEEN p_from AND p_to
  UNION ALL
  -- WhatsApp (few clients: per contact; many clients: by time)
  SELECT l.client_id, i.occurred_at,
         CASE WHEN i.direction = 'in' THEN 'whatsapp_in' WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN 'whatsapp_staff' ELSE 'whatsapp_out' END,
         NULL, CASE WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN coalesce(i.payload->>'authorLabel', 'ManyChat Live Chat') END,
         'alkhoyool_manychat_items', i.source_key,
         jsonb_build_object('text', left(i.text_content, 160), 'type', i.payload->'model'->>'type', 'template', i.payload->'model'->'content'->>'name',
                            'reply', jsonb_typeof(i.payload->'model'->'reply') = 'object')
    FROM links l JOIN public.alkhoyool_manychat_items i ON i.account_id = '1569714' AND i.contact_id = l.contact_id AND i.channel = 'whatsapp'
     AND i.item_kind = 'message' AND i.occurred_at BETWEEN p_from AND p_to
   WHERE small
  UNION ALL
  SELECT l.client_id, i.occurred_at,
         CASE WHEN i.direction = 'in' THEN 'whatsapp_in' WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN 'whatsapp_staff' ELSE 'whatsapp_out' END,
         NULL, CASE WHEN i.payload->>'sourceEventType' = 'msgout_lc_whatsapp' THEN coalesce(i.payload->>'authorLabel', 'ManyChat Live Chat') END,
         'alkhoyool_manychat_items', i.source_key,
         jsonb_build_object('text', left(i.text_content, 160), 'type', i.payload->'model'->>'type', 'template', i.payload->'model'->'content'->>'name',
                            'reply', jsonb_typeof(i.payload->'model'->'reply') = 'object')
    FROM public.alkhoyool_manychat_items i JOIN links l ON l.contact_id = i.contact_id
   WHERE NOT small AND i.account_id = '1569714' AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.occurred_at BETWEEN p_from AND p_to
  UNION ALL
  -- bot signals: button taps, tags and fields mapped to a meaning
  SELECT coalesce(e.client_id, l.client_id), e.at, 'bot_signal', NULL, NULL, 'alk_manychat_signal_events', e.source_key,
         jsonb_build_object('meaning', e.meaning, 'label', e.label, 'campaign', e.campaign, 'project_id', e.project_id)
    FROM public.alk_manychat_signal_events e LEFT JOIN links l ON l.contact_id = e.contact_id
   WHERE e.at BETWEEN p_from AND p_to AND (e.client_id IN (SELECT id FROM c) OR (e.client_id IS NULL AND l.client_id IS NOT NULL))
  UNION ALL
  -- broadcasts (when the client's tag was added)
  SELECT br.client_id, br.tagged_at, 'broadcast', b.created_by, NULL, 'alk_broadcasts', b.id::text,
         jsonb_build_object('label', b.label, 'tag', b.tag_name, 'broadcast_id', b.id)
    FROM public.alk_broadcast_recipients br JOIN public.alk_broadcasts b ON b.id = br.broadcast_id
   WHERE br.client_id IN (SELECT id FROM c) AND br.status = 'tagged' AND br.tagged_at BETWEEN p_from AND p_to
  UNION ALL
  -- calls
  SELECT r.link::uuid, (r.data->>'call_time')::timestamptz,
         CASE WHEN r.data->>'direction' = 'inbound' THEN 'call_in' ELSE 'call_out' END, NULL, r.data->>'agent_name', 'records', r.id::text,
         jsonb_build_object('connected', coalesce(r.data->>'status', '') = 'completed', 'status', r.data->>'status', 'state', r.data->>'maqsam_state',
                            'seconds', (r.data->>'duration_seconds')::numeric, 'task_id', nullif(r.data->>'linked_followup_id', ''))
    FROM calls r WHERE r.link IN (SELECT id FROM ct)
  UNION ALL
  -- tasks: created, done, cancelled
  SELECT s.client::uuid, x.at, x.kind, x.actor, NULL, 'records', t.id::text,
         jsonb_build_object('type', s.type, 'status', coalesce(t.data->>'followup_status', 'open'),
                            'result', t.data->>'call_result', 'reason', coalesce(t.data->>'cancel_reason', t.data->>'routing_reason'),
                            'rep', CASE WHEN s.rep ~* uuid_re THEN s.rep::uuid END, 'due', t.data->>'scheduled_datetime',
                            'automatic', t.created_by_user_id IS NULL, 'broadcast_id', t.data->>'broadcast_id', 'imported', t.data ? 'source_import')
    FROM public.records t
    CROSS JOIN LATERAL (SELECT
      CASE jsonb_typeof(t.data->'client_id') WHEN 'array' THEN t.data->'client_id'->>0 WHEN 'object' THEN coalesce(t.data->'client_id'->>'user_id', t.data->'client_id'->>'id') ELSE t.data->'client_id'#>>'{}' END AS client,
      CASE jsonb_typeof(t.data->'followup_type') WHEN 'array' THEN t.data->'followup_type'->>0 WHEN 'object' THEN coalesce(t.data->'followup_type'->>'user_id', t.data->'followup_type'->>'id') ELSE t.data->'followup_type'#>>'{}' END AS type,
      CASE jsonb_typeof(t.data->'sales_rep') WHEN 'array' THEN t.data->'sales_rep'->>0 WHEN 'object' THEN coalesce(t.data->'sales_rep'->>'user_id', t.data->'sales_rep'->>'id') ELSE t.data->'sales_rep'#>>'{}' END AS rep,
      CASE jsonb_typeof(t.data->'completed_by_user') WHEN 'array' THEN t.data->'completed_by_user'->>0 WHEN 'object' THEN coalesce(t.data->'completed_by_user'->>'user_id', t.data->'completed_by_user'->>'id') ELSE t.data->'completed_by_user'#>>'{}' END AS done_by) s
    CROSS JOIN LATERAL (VALUES
      ('task_created', CASE WHEN NOT t.data ? 'source_import' THEN t.created_at WHEN t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' THEN (t.data->>'scheduled_datetime')::timestamptz END,
                       t.created_by_user_id),
      ('task_done', CASE WHEN t.data->>'followup_status' = 'completed' AND t.data->>'actual_datetime' ~ '^\d{4}-\d{2}-\d{2}' THEN (t.data->>'actual_datetime')::timestamptz END,
                    CASE WHEN s.done_by ~* uuid_re THEN s.done_by::uuid END),
      ('task_cancelled', CASE WHEN t.data->>'followup_status' = 'cancelled' AND t.data->>'cancelled_at' ~ '^\d{4}-\d{2}-\d{2}' THEN (t.data->>'cancelled_at')::timestamptz END, NULL::uuid)
    ) x(kind, at, actor)
   WHERE t.model_id = m_followups AND alkhoyool_private.sales_id(t.data->'client_id') IN (SELECT id FROM ct)
     AND x.at BETWEEN p_from AND p_to
  UNION ALL
  -- task assignments (who a task was given to, and why)
  SELECT s.client::uuid, s.at, 'task_assigned', a.agent_id, NULL, 'alk_sales_allocations', a.task_id::text,
         jsonb_build_object('reason', a.reason, 'type', s.type, 'working_day', a.working_day)
    FROM public.alk_sales_allocations a JOIN public.records t ON t.id = a.task_id
    CROSS JOIN LATERAL (SELECT
      CASE jsonb_typeof(t.data->'client_id') WHEN 'array' THEN t.data->'client_id'->>0 WHEN 'object' THEN coalesce(t.data->'client_id'->>'user_id', t.data->'client_id'->>'id') ELSE t.data->'client_id'#>>'{}' END AS client,
      CASE jsonb_typeof(t.data->'followup_type') WHEN 'array' THEN t.data->'followup_type'->>0 WHEN 'object' THEN coalesce(t.data->'followup_type'->>'user_id', t.data->'followup_type'->>'id') ELSE t.data->'followup_type'#>>'{}' END AS type,
      CASE WHEN NOT t.data ? 'source_import' THEN a.allocated_at WHEN t.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' THEN (t.data->>'scheduled_datetime')::timestamptz END AS at) s
   WHERE s.client IN (SELECT id FROM ct) AND s.at BETWEEN p_from AND p_to
  UNION ALL
  -- appointments, visits, reservations
  SELECT s.client::uuid, s.at,
         CASE r.model_id WHEN m_appointments THEN 'appointment' WHEN m_visits THEN 'visit' ELSE 'reservation' END,
         r.created_by_user_id, NULL, 'records', r.id::text,
         CASE r.model_id
           WHEN m_appointments THEN jsonb_build_object('date', r.data->>'appointment_date', 'status', r.data->>'appointment_status', 'project_id', r.data->>'project_id',
                                                       'task_id', r.data->>'source_followup_id', 'imported', r.data ? 'source_import')
           WHEN m_visits THEN jsonb_build_object('result', r.data->>'visit_result', 'date', r.data->>'scheduled_datetime', 'project_id', r.data->>'project_id',
                                                 'rep', r.data->'sales_representative', 'imported', r.data ? 'source_import')
           ELSE jsonb_build_object('status', r.data->>'reservation_status', 'payment', r.data->>'payment_status', 'unit_id', r.data->>'unit_id',
                                   'price', r.data->>'agreed_price') END
    FROM public.records r
    CROSS JOIN LATERAL (SELECT CASE jsonb_typeof(r.data->'client_id') WHEN 'array' THEN r.data->'client_id'->>0 WHEN 'object' THEN coalesce(r.data->'client_id'->>'user_id', r.data->'client_id'->>'id') ELSE r.data->'client_id'#>>'{}' END AS client,
      -- an imported appointment or visit is dated by when it happened
      CASE WHEN NOT r.data ? 'source_import' THEN r.created_at
           WHEN r.model_id = m_appointments THEN CASE WHEN r.data->>'appointment_date' ~ '^\d{4}-\d{2}-\d{2}' THEN (r.data->>'appointment_date')::timestamptz END
           WHEN r.model_id = m_visits THEN CASE WHEN r.data->>'scheduled_datetime' ~ '^\d{4}-\d{2}-\d{2}' THEN (r.data->>'scheduled_datetime')::timestamptz END
           ELSE r.created_at END AS at) s
   WHERE r.model_id = ANY (ARRAY[m_appointments, m_visits, m_reservations]) AND alkhoyool_private.sales_id(r.data->'client_id') IN (SELECT id FROM ct)
     AND s.at BETWEEN p_from AND p_to
  UNION ALL
  -- changes kept by the change history (one event per field that matters)
  SELECT h.client_id, h.at, 'change', h.actor_user_id, NULL, 'alk_record_history', h.id::text,
         jsonb_build_object('model', h.model_name, 'record_id', h.record_id, 'field', f.field, 'before', h.before->f.field, 'after', h.after->f.field)
    FROM public.alk_record_history h
    JOIN public.alk_timeline_fields f ON f.model_name = h.model_name AND f.field = ANY (h.changed)
   WHERE h.client_id IN (SELECT id FROM c) AND h.op = 'update' AND h.at BETWEEN p_from AND p_to;
END $$;

-- The card is as in 20261018150000, except that its working table of events
-- is analysed only on the columns plans use.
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
END $$;

COMMIT;
