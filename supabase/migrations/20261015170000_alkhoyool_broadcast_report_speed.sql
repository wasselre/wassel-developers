-- Broadcast report speed (hotfix to 20261015160000, 2026-10-15): the client
-- columns looked up the owner, the next follow-up and its rep by comparing
-- ids as text, which cannot use the primary key, so each recipient scanned
-- every record (> 100 s for 377 recipients). Ids are now compared as uuids.
-- The message reads also use the existing per-contact time indexes (WhatsApp
-- templates, incoming messages); staff replies are read only for clients who wrote.
BEGIN;

CREATE FUNCTION alkhoyool_private.broadcast_uuid(v text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v::uuid END $$;

CREATE OR REPLACE FUNCTION public.alk_broadcast_report(p_id uuid, p_days integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE b public.alk_broadcasts; totals jsonb; rows jsonb;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  SELECT * INTO b FROM public.alk_broadcasts WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF p_days IS NOT NULL AND (p_days < 1 OR p_days > 60) THEN RAISE EXCEPTION 'invalid_window'; END IF;
  IF p_days IS NULL OR p_days = b.window_days THEN totals := alkhoyool_private.broadcast_refresh(p_id);
  ELSE totals := alkhoyool_private.broadcast_totals_for(p_id, p_days); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'contact_id', f.contact_id, 'client_id', f.client_id, 'in_app_list', f.in_app_list,
      'name', coalesce(nullif(c.data->>'client_name', ''), k.display_name), 'phone', coalesce(k.whatsapp_id, k.phone),
      'tag_status', f.tag_status, 'response', f.response, 'groups', to_jsonb(f.groups),
      'mc', jsonb_build_object('known', f.mc_known, 'sent', f.mc_sent, 'delivered', f.mc_delivered, 'read', f.mc_read, 'clicked', f.mc_clicked,
                               'last_interaction_at', f.mc_last_interaction_at),
      'message_at', f.message_at, 'message_error', f.message_error, 'anchor_at', f.anchor_at, 'anchor_source', f.anchor_source, 'window_end', f.window_end,
      'taps', f.taps, 'tap_count', f.tap_count, 'first_tap_at', f.first_tap_at, 'typed', f.typed, 'bot_replies', f.bot_replies,
      'first_reply_at', f.first_reply_at, 'staff_reply_after_typed', f.staff_reply_after_typed,
      'bot_events', f.bot_events, 'linked_requests', f.linked_requests, 'first_request_at', f.first_request_at,
      'sales_request', f.sales_request, 'interest', f.interest,
      'calls', jsonb_build_object('inbound', f.inbound_calls, 'inbound_connected', f.inbound_connected, 'outbound', f.outbound_attempts,
                                  'outbound_connected', f.outbound_connected, 'after_request', f.attempts_after_request, 'last_at', f.last_call_at),
      'booked', f.booked, 'visits', f.visits, 'reservations', f.reservations,
      'prior', jsonb_build_object('open_appointment', f.prior_open_appointment, 'visit', f.prior_visit, 'reservation', f.prior_reservation),
      'linked_tasks', f.linked_tasks, 'open_tasks', f.open_tasks, 'checked_at', f.checked_at, 'pending_check', f.pending_check,
      'client', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('stage', c.data->>'client_stage', 'status', c.data->>'client_status',
          'owner', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u
                     WHERE u.id = alkhoyool_private.broadcast_uuid(alkhoyool_private.sales_id(c.data->'client_owner'))),
          'last_activity_at', c.data->>'last_activity_at', 'next_action_due_at', c.data->>'next_action_due_at',
          'next', (SELECT jsonb_build_object('id', n.id, 'type', alkhoyool_private.sales_id(n.data->'followup_type'), 'at', n.data->>'scheduled_datetime',
                          'status', coalesce(n.data->>'followup_status', 'open'),
                          'rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u
                                   WHERE u.id = alkhoyool_private.broadcast_uuid(alkhoyool_private.sales_id(n.data->'sales_rep'))))
                     FROM public.records n WHERE n.id = alkhoyool_private.broadcast_uuid(alkhoyool_private.sales_id(c.data->'next_followup_id')))) END)
      ORDER BY f.in_app_list DESC, (jsonb_array_length(f.booked) > 0) DESC, (f.first_request_at IS NOT NULL) DESC, f.tap_count DESC, f.first_reply_at NULLS LAST), '[]'::jsonb)
    INTO rows
    FROM (SELECT (r.fact).*, r.response, r.groups FROM alkhoyool_private.broadcast_rows(p_id, p_days) r LIMIT 20000) f
    LEFT JOIN public.records c ON c.id = f.client_id
    LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = f.contact_id;
  RETURN public.alk_broadcast_summary(p_id) || jsonb_build_object('totals', totals, 'recipients', rows,
    'collector', alkhoyool_private.broadcast_collector_health(),
    'coverage', (SELECT jsonb_build_object('recipients', count(*), 'checked_since_send', count(*) FILTER (WHERE k.updated_at >= coalesce(f.anchor_at, b.created_at)),
                   'never_checked', count(*) FILTER (WHERE k.updated_at IS NULL), 'pending', count(*) FILTER (WHERE f.pending_check),
                   'oldest_check', min(k.updated_at), 'newest_check', max(k.updated_at))
                   FROM jsonb_to_recordset(rows) AS f(contact_id text, anchor_at timestamptz, pending_check boolean, in_app_list boolean)
                   LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = f.contact_id
                  WHERE f.in_app_list),
    'generated_at', now());
END $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.broadcast_facts(p_id uuid, p_days integer)
RETURNS SETOF alkhoyool_private.broadcast_fact
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH b AS (
    SELECT x.id, coalesce(x.tagging_started_at, x.created_at) AS since,
           make_interval(days => greatest(1, least(coalesce(p_days, x.window_days, 7), 60))) AS win
      FROM public.alk_broadcasts x WHERE x.id = p_id),
  posts AS (SELECT y.post_id, y.sent_at, y.synced_at FROM public.alk_broadcast_posts y WHERE y.broadcast_id = p_id),
  ref AS (SELECT min(sent_at) AS post_at, (count(*) > 0 AND bool_and(synced_at IS NOT NULL)) AS known FROM posts),
  st AS (
    SELECT s.contact_id, bool_or(s.sent_seen_at IS NOT NULL) AS sent, bool_or(s.delivered_seen_at IS NOT NULL) AS delivered,
           bool_or(s.read_seen_at IS NOT NULL) AS rd, bool_or(s.clicked_seen_at IS NOT NULL) AS clicked,
           max(s.last_interaction_at) AS li, min(p.sent_at) FILTER (WHERE s.sent_seen_at IS NOT NULL) AS sent_post_at
      FROM public.alk_broadcast_contact_states s JOIN posts p ON p.post_id = s.post_id
     WHERE s.broadcast_id = p_id GROUP BY s.contact_id),
  r AS (
    SELECT br.contact_id, br.client_id, true AS in_app, br.status AS tag_status, br.tagged_at
      FROM public.alk_broadcast_recipients br WHERE br.broadcast_id = p_id
    UNION ALL
    SELECT st.contact_id, (SELECT l.client_id FROM public.alkhoyool_manychat_client_links l
                            WHERE l.account_id = '1569714' AND l.contact_id = st.contact_id ORDER BY l.linked_at DESC NULLS LAST LIMIT 1),
           false, NULL, NULL
      FROM st WHERE st.sent AND NOT EXISTS (SELECT 1 FROM public.alk_broadcast_recipients br WHERE br.broadcast_id = p_id AND br.contact_id = st.contact_id)),
  -- The broadcast's message: ManyChat templates the recipients received after tagging,
  -- identified by the template's ManyChat identity (_oid) shared across recipients.
  tpl AS MATERIALIZED (
    SELECT i.contact_id, i.occurred_at, i.sort_id, i.payload->>'sourceId' AS sid, i.payload->'model'->>'_oid' AS oid,
           CASE WHEN i.payload->'model'->>'error_code' ~ '^[0-9]+$' THEN (i.payload->'model'->>'error_code')::int END AS ec,
           i.payload->'model' AS model
      FROM r, b, public.alkhoyool_manychat_items i
     WHERE i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.direction = 'out'
       AND i.payload->>'kind' = 'template' AND coalesce(i.payload->>'sourceEventType', 'msgout_whatsapp') = 'msgout_whatsapp'
       AND i.occurred_at >= b.since - interval '1 hour' AND i.occurred_at < b.since + b.win + interval '2 days'),
  -- A ManyChat broadcast sends one template identity to everyone; a stray
  -- template to one person (a different identity, far fewer people) is not it.
  oids AS (SELECT t.oid FROM tpl t WHERE t.oid IS NOT NULL GROUP BY t.oid
            HAVING count(*) * 5 > (SELECT max(n) FROM (SELECT count(*) AS n FROM tpl z WHERE z.oid IS NOT NULL GROUP BY z.oid) m)),
  bmsg AS (SELECT t.* FROM tpl t WHERE t.oid IN (SELECT oid FROM oids)),
  mine AS (SELECT DISTINCT ON (m.contact_id) m.contact_id, m.occurred_at, m.ec FROM bmsg m ORDER BY m.contact_id, m.occurred_at, m.sort_id),
  grp AS (SELECT min(occurred_at) AS at FROM mine),
  x AS MATERIALIZED (
    SELECT r.*, m.occurred_at AS msg_at, m.ec, st.sent, st.delivered, st.rd, st.clicked, st.li, (SELECT known FROM ref) AS known,
           CASE WHEN m.occurred_at IS NOT NULL THEN m.occurred_at WHEN st.sent_post_at IS NOT NULL THEN st.sent_post_at
                WHEN (SELECT post_at FROM ref) IS NOT NULL THEN (SELECT post_at FROM ref) WHEN (SELECT at FROM grp) IS NOT NULL THEN (SELECT at FROM grp)
                ELSE coalesce(r.tagged_at, (SELECT since FROM b)) END AS anchor,
           CASE WHEN m.occurred_at IS NOT NULL THEN 'recipient_message' WHEN st.sent_post_at IS NOT NULL OR (SELECT post_at FROM ref) IS NOT NULL THEN 'manychat_send'
                WHEN (SELECT at FROM grp) IS NOT NULL THEN 'group_message' ELSE 'tagging_estimate' END AS anchor_source
      FROM r LEFT JOIN mine m ON m.contact_id = r.contact_id LEFT JOIN st ON st.contact_id = r.contact_id),
  win AS (SELECT min(x.anchor) AS first_anchor, max(x.anchor) + (SELECT b.win FROM b) AS hi FROM x),
  inb AS MATERIALIZED (
    SELECT i.contact_id, i.occurred_at, i.sort_id, i.text_content, i.payload->'model'->'reply' AS reply
      FROM x, b, public.alkhoyool_manychat_items i
     WHERE i.account_id = '1569714' AND i.contact_id = x.contact_id AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.direction = 'in'
       AND i.occurred_at >= x.anchor AND i.occurred_at < x.anchor + b.win),
  clients AS (SELECT DISTINCT x.client_id FROM x WHERE x.client_id IS NOT NULL),
  calls AS MATERIALIZED (
    SELECT public._link_client_id_of(c.data) AS client_id, (c.data->>'call_time')::timestamptz AS at, c.data->>'direction' AS dir,
           coalesce(c.data->>'status', '') = 'completed' AS connected
      FROM public.records c, win
     WHERE c.model_id IN (SELECT id FROM public.models WHERE name = 'phone_calls')
       AND c.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}T' AND (c.data->>'call_time')::timestamptz BETWEEN win.first_anchor AND win.hi
       AND public._link_client_id_of(c.data) IN (SELECT client_id::text FROM clients)),
  sales AS MATERIALIZED (
    SELECT m.name AS model, a.id, a.created_at, a.data
      FROM public.records a JOIN public.models m ON m.id = a.model_id
     WHERE m.name IN ('appointments', 'visits', 'reservations', 'followups')
       AND alkhoyool_private.sales_id(a.data->'client_id') IN (SELECT client_id::text FROM clients)),
  lreq AS MATERIALIZED (
    SELECT q.contact_id, q.client_id, q.event, q.event_at, q.task_id
      FROM public.alk_bot_call_requests q
     WHERE q.broadcast_id = p_id AND q.outcome NOT IN ('no_evidence', 'error')),
  ltask AS (SELECT s.id FROM sales s WHERE s.model = 'followups'
             AND (s.data->>'broadcast_id' = p_id::text OR s.id IN (SELECT task_id FROM lreq WHERE task_id IS NOT NULL)))
  SELECT x.contact_id, x.client_id, x.in_app, x.tag_status,
         coalesce(x.known, false), coalesce(x.sent, false), coalesce(x.delivered, false), coalesce(x.rd, false), coalesce(x.clicked, false), x.li,
         x.msg_at, x.ec, x.anchor, x.anchor_source, x.anchor + (SELECT b.win FROM b),
         coalesce(tp.taps, '[]'::jsonb), coalesce(tp.n, 0), tp.first_at,
         coalesce(io.typed, 0), coalesce(io.bot, 0), io.first_at, io.first_typed,
         -- Staff replies: a Live Chat message, or a flow a teammate sent from Live Chat (read only for clients who wrote).
         (io.first_typed IS NOT NULL AND EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items i
            WHERE i.account_id = '1569714' AND i.contact_id = x.contact_id AND i.occurred_at > io.first_typed AND i.occurred_at < x.anchor + (SELECT b.win FROM b)
              AND ((i.item_kind = 'message' AND i.direction = 'out' AND i.payload->>'sourceEventType' = 'msgout_lc_whatsapp')
                OR (i.item_kind = 'system' AND i.payload->>'sourceEventType' = 'flow_send_from_lc')))),
         coalesce(ev.events, '[]'::jsonb), coalesce(lr.reqs, '[]'::jsonb), rq.first_request_at,
         (EXISTS (SELECT 1 FROM public.alk_sales_requests q WHERE (q.client_id = x.client_id OR q.contact_id = x.contact_id)
                    AND q.requested_at >= x.anchor AND q.requested_at < x.anchor + (SELECT b.win FROM b))),
         (EXISTS (SELECT 1 FROM public.alk_manychat_signal_events e WHERE e.account_id = '1569714' AND e.contact_id = x.contact_id
                    AND e.meaning IN ('register_interest', 'visit_request') AND e.at >= x.anchor AND e.at < x.anchor + (SELECT b.win FROM b))),
         coalesce(cl.inbound, 0), coalesce(cl.inbound_ok, 0), coalesce(cl.outbound, 0), coalesce(cl.outbound_ok, 0),
         coalesce(cl.after_request, 0), cl.last_at,
         coalesce(sa.booked, '[]'::jsonb), coalesce(sa.visits, '[]'::jsonb), coalesce(sa.reservations, '[]'::jsonb),
         coalesce(sa.prior_appt, false), coalesce(sa.prior_visit, false), coalesce(sa.prior_res, false),
         coalesce(sa.linked_tasks, '[]'::jsonb), coalesce(sa.open_tasks, 0),
         k.updated_at,
         -- ManyChat shows them active after the send, later than anything we hold from them.
         (x.li IS NOT NULL AND x.li >= x.anchor AND x.li > coalesce((SELECT max(i.occurred_at) FROM public.alkhoyool_manychat_items i
                                                 WHERE i.account_id = '1569714' AND i.contact_id = x.contact_id AND i.channel = 'whatsapp' AND i.item_kind = 'message' AND i.direction = 'in'),
                                                '-infinity'::timestamptz) + interval '1 minute')
    FROM x
    LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = x.contact_id
    -- Every reply to this broadcast's own message is a tap.
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('caption', btrim(i.text_content), 'at', i.occurred_at) ORDER BY i.occurred_at, i.sort_id) AS taps,
             count(*)::int AS n, min(i.occurred_at) AS first_at
        FROM inb i WHERE i.contact_id = x.contact_id AND jsonb_typeof(i.reply) = 'object'
         AND i.reply->>'_mid' IN (SELECT m.sid FROM bmsg m WHERE m.contact_id = x.contact_id)) tp ON true
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE i.reply IS NULL OR jsonb_typeof(i.reply) = 'null')::int AS typed,
             count(*) FILTER (WHERE jsonb_typeof(i.reply) = 'object'
                                AND coalesce(NOT (i.reply->>'_mid' = ANY (ARRAY(SELECT m.sid FROM bmsg m WHERE m.contact_id = x.contact_id))), true))::int AS bot,
             min(i.occurred_at) AS first_at,
             min(i.occurred_at) FILTER (WHERE i.reply IS NULL OR jsonb_typeof(i.reply) = 'null') AS first_typed
        FROM inb i WHERE i.contact_id = x.contact_id) io ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('event', e.meaning, 'at', e.at) ORDER BY e.at) AS events
        FROM public.alk_manychat_signal_events e
       WHERE e.account_id = '1569714' AND e.contact_id = x.contact_id AND e.meaning IN ('location', 'register_interest', 'visit_request', 'sales_request')
         AND e.at >= x.anchor AND e.at < x.anchor + (SELECT b.win FROM b)) ev ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('event', q.event, 'at', q.event_at, 'task_id', q.task_id) ORDER BY q.event_at) AS reqs
        FROM lreq q WHERE q.contact_id = x.contact_id) lr ON true
    -- When the client first asked us to call, book or talk to Sales.
    LEFT JOIN LATERAL (
      SELECT min(t) AS first_request_at FROM (
        SELECT q.requested_at AS t FROM public.alk_sales_requests q WHERE (q.client_id = x.client_id OR q.contact_id = x.contact_id)
           AND q.requested_at >= x.anchor AND q.requested_at < x.anchor + (SELECT b.win FROM b)
        UNION ALL SELECT q.event_at FROM lreq q WHERE q.contact_id = x.contact_id AND q.event IN ('call_request', 'visit_request')
        UNION ALL SELECT e.at FROM public.alk_manychat_signal_events e WHERE e.account_id = '1569714' AND e.contact_id = x.contact_id
           AND e.meaning IN ('visit_request', 'sales_request') AND e.at >= x.anchor AND e.at < x.anchor + (SELECT b.win FROM b)) z) rq ON true
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE c.dir = 'inbound')::int AS inbound, count(*) FILTER (WHERE c.dir = 'inbound' AND c.connected)::int AS inbound_ok,
             count(*) FILTER (WHERE c.dir = 'outbound')::int AS outbound, count(*) FILTER (WHERE c.dir = 'outbound' AND c.connected)::int AS outbound_ok,
             count(*) FILTER (WHERE c.dir = 'outbound' AND rq.first_request_at IS NOT NULL AND c.at >= rq.first_request_at)::int AS after_request,
             max(c.at) AS last_at
        FROM calls c WHERE c.client_id = x.client_id::text AND c.at >= x.anchor AND c.at < x.anchor + (SELECT b.win FROM b)) cl ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'created_at', s.created_at, 'date', s.data->>'appointment_date', 'status', s.data->>'appointment_status',
                         'linked', coalesce(s.data->>'source_followup_id' IN (SELECT id::text FROM ltask), false)) ORDER BY s.created_at)
               FILTER (WHERE s.model = 'appointments' AND s.created_at >= x.anchor AND s.created_at < x.anchor + (SELECT b.win FROM b)) AS booked,
             jsonb_agg(jsonb_build_object('id', s.id, 'at', s.created_at, 'result', s.data->>'visit_result') ORDER BY s.created_at)
               FILTER (WHERE s.model = 'visits' AND s.created_at >= x.anchor AND s.created_at < x.anchor + (SELECT b.win FROM b)) AS visits,
             jsonb_agg(jsonb_build_object('id', s.id, 'at', s.created_at, 'status', s.data->>'reservation_status') ORDER BY s.created_at)
               FILTER (WHERE s.model = 'reservations' AND s.created_at >= x.anchor AND s.created_at < x.anchor + (SELECT b.win FROM b)) AS reservations,
             bool_or(s.model = 'appointments' AND s.created_at < x.anchor
                     AND coalesce(s.data->>'appointment_status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')) AS prior_appt,
             bool_or(s.model = 'visits' AND s.created_at < x.anchor) AS prior_visit,
             bool_or(s.model = 'reservations' AND s.created_at < x.anchor AND coalesce(s.data->>'reservation_status', '') NOT IN ('cancelled', 'expired')) AS prior_res,
             jsonb_agg(jsonb_build_object('id', s.id, 'type', alkhoyool_private.sales_id(s.data->'followup_type'), 'status', coalesce(s.data->>'followup_status', 'open'),
                         'result', s.data->>'call_result', 'created_at', s.created_at, 'scheduled_at', s.data->>'scheduled_datetime') ORDER BY s.created_at)
               FILTER (WHERE s.model = 'followups' AND s.id IN (SELECT id FROM ltask)) AS linked_tasks,
             count(*) FILTER (WHERE s.model = 'followups' AND coalesce(s.data->>'followup_status', 'open') IN ('open', 'in_progress'))::int AS open_tasks
        FROM sales s WHERE alkhoyool_private.sales_id(s.data->'client_id') = x.client_id::text) sa ON true
$$;

COMMIT;
