-- Broadcast reporting you can trust (owner, 2026-10-15; evidence in
-- docs/manychat-broadcast-reporting-discovery.md).
--
-- 1. ManyChat's own per-contact send status. ManyChat's broadcast screen lists,
--    for each broadcast, the contacts it was sent to, delivered to, read by and
--    clicked by (contacts search "content:<state>_<message>|<holder>"). The
--    collector maps each app broadcast to its ManyChat broadcast(s) by the tag
--    id in the broadcast's targeting filter, reads those four lists and stores
--    them here (alk_broadcast_posts, alk_broadcast_contact_states). ManyChat
--    gives no per-contact times, so we keep when we first saw each state.
-- 2. Exact message association. The broadcast's message is identified by its
--    ManyChat template identity (_oid) in the recipients' chats; every reply to
--    that exact message (reply._mid) is a button tap — all of them, not only
--    the first. Typed messages carry reply = JSON null: they are typed, not bot.
-- 3. Time and attribution. Activity is counted from the recipient's own message
--    time, else ManyChat's send time, else (labelled) another recipient's
--    message time, else (labelled) the tagging time; over a window the manager
--    chooses. "Linked" means a bot call request or task that carries this
--    broadcast's id (or an appointment made from such a task); everything else
--    is "after", by the same client.
-- 4. Calls, bookings, visits and reservations are kept apart, using the app's
--    own semantics: a call is connected when its status is 'completed'
--    (Maqsam state completed/serviced, with talk time); a visit is a visits
--    record; an appointment whose date passed is "outcome not recorded" until a
--    visit or status says otherwise.
-- 5. Collection: first ingestion time on mirror items from now on
--    (first_observed_at; historical rows stay NULL), watch-list tiers so silent
--    app-created contacts stop starving the queue, and a re-read of any contact
--    ManyChat shows as active after our last read.
BEGIN;

-- ------------------------------------------------------------------ schema
ALTER TABLE public.alk_broadcasts
  ADD COLUMN window_days integer NOT NULL DEFAULT 7 CHECK (window_days BETWEEN 1 AND 60),
  ADD COLUMN manychat_checked_at timestamptz;

CREATE TABLE public.alk_broadcast_posts (
  broadcast_id uuid NOT NULL REFERENCES public.alk_broadcasts(id) ON DELETE CASCADE,
  post_id bigint NOT NULL CHECK (post_id > 0),
  name text,
  sent_at timestamptz,
  content_holder text CHECK (content_holder IS NULL OR content_holder ~ '^[a-z]+[0-9]{14}_[0-9]{1,12}$'),
  content_id bigint,
  stats jsonb,
  shared_with integer NOT NULL DEFAULT 1,
  found_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sync_state text CHECK (sync_state IS NULL OR sync_state IN ('sent', 'delivered', 'read', 'clicked')),
  sync_cursor text CHECK (sync_cursor IS NULL OR sync_cursor ~ '^[0-9]{1,20}$'),
  sync_started_at timestamptz,
  synced_at timestamptz,
  last_error text,
  PRIMARY KEY (broadcast_id, post_id)
);

CREATE TABLE public.alk_broadcast_contact_states (
  broadcast_id uuid NOT NULL,
  post_id bigint NOT NULL,
  contact_id text NOT NULL CHECK (contact_id ~ '^[0-9]{1,20}$'),
  sent_seen_at timestamptz,
  delivered_seen_at timestamptz,
  read_seen_at timestamptz,
  clicked_seen_at timestamptz,
  last_interaction_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (broadcast_id, post_id, contact_id),
  FOREIGN KEY (broadcast_id, post_id) REFERENCES public.alk_broadcast_posts(broadcast_id, post_id) ON DELETE CASCADE
);
CREATE INDEX alk_broadcast_contact_states_contact ON public.alk_broadcast_contact_states (contact_id);

ALTER TABLE public.alk_broadcast_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_broadcast_contact_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_broadcast_posts, public.alk_broadcast_contact_states FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_broadcast_posts, public.alk_broadcast_contact_states TO service_role;

-- First ingestion time. The collector's upsert never sends this column, so it
-- keeps the time of the first insert. Rows imported before today stay NULL:
-- their first ingestion time is unknown and is not invented.
ALTER TABLE public.alkhoyool_manychat_items ADD COLUMN first_observed_at timestamptz;
ALTER TABLE public.alkhoyool_manychat_items ALTER COLUMN first_observed_at SET DEFAULT now();

-- A contact ManyChat shows as active after our last read is re-read soon.
ALTER TABLE public.alk_manychat_watch DROP CONSTRAINT alk_manychat_watch_reason_check;
ALTER TABLE public.alk_manychat_watch ADD CONSTRAINT alk_manychat_watch_reason_check
  CHECK (reason IN ('created_by_app', 'broadcast_recipient', 'manychat_activity'));
ALTER TABLE public.alk_manychat_watch ADD COLUMN activity_at timestamptz;

-- ------------------------------------------------------------------ watch list
-- Order: contacts ManyChat shows as active since our last read; contacts never
-- read; then app-created contacts — every 30 minutes while they wrote to us in
-- the last 3 days, otherwise every 4 hours (they reach the Inbox list once they
-- write, so the scan finds them too).
CREATE OR REPLACE FUNCTION public.alk_manychat_watch_due(p_limit integer) RETURNS TABLE (contact_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  INSERT INTO public.alk_manychat_watch (contact_id, reason, until)
  SELECT DISTINCT ON (r.contact_id) r.contact_id, 'broadcast_recipient', coalesce(b.tagged_at, b.created_at) + interval '8 days'
    FROM public.alk_broadcast_recipients r JOIN public.alk_broadcasts b ON b.id = r.broadcast_id
    JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = r.contact_id
   WHERE r.status = 'tagged' AND r.contact_id ~ '^[0-9]{1,20}$' AND coalesce(b.tagged_at, b.created_at) > now() - interval '8 days' AND NOT k.history_complete
   ORDER BY r.contact_id, coalesce(b.tagged_at, b.created_at) DESC
  ON CONFLICT (account_id, contact_id) DO UPDATE SET until = greatest(public.alk_manychat_watch.until, excluded.until);
  RETURN QUERY
    WITH w AS (
      SELECT w.contact_id, w.reason, w.checked_at, w.activity_at,
             (w.activity_at IS NOT NULL AND w.activity_at > coalesce(w.checked_at, '-infinity'::timestamptz)) AS active,
             EXISTS (SELECT 1 FROM public.alkhoyool_manychat_items i
                      WHERE i.account_id = '1569714' AND i.contact_id = w.contact_id AND i.item_kind = 'message' AND i.direction = 'in'
                        AND i.occurred_at > now() - interval '3 days') AS recent
        FROM public.alk_manychat_watch w WHERE w.until > now())
    SELECT w.contact_id FROM w
     WHERE w.active OR (w.reason <> 'manychat_activity' AND (w.checked_at IS NULL
        OR w.checked_at < now() - CASE WHEN w.recent THEN interval '30 minutes' ELSE interval '4 hours' END))
     ORDER BY w.active DESC, (w.checked_at IS NULL) DESC, w.checked_at NULLS FIRST, w.contact_id
     LIMIT greatest(0, least(p_limit, 20));
END $$;

-- ------------------------------------------------------------------ collector: ManyChat broadcast status
-- The collector asks what to read next. Order: a status pass already under
-- way; app broadcasts whose ManyChat broadcast must be found (again); then a
-- broadcast whose status lists are due: every 10 minutes for 6 hours after the
-- send, every 30 minutes for 2 days, every 3 hours until its window + 2 days.
CREATE FUNCTION public.alk_broadcast_status_next() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE p record; job jsonb;
BEGIN
  SELECT x.* INTO p FROM public.alk_broadcast_posts x
   WHERE x.sync_state IS NOT NULL AND x.content_id IS NOT NULL AND x.content_holder IS NOT NULL
   ORDER BY x.sync_started_at NULLS FIRST LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('kind', 'states', 'broadcast_id', p.broadcast_id, 'post_id', p.post_id, 'content_id', p.content_id,
      'content_holder', p.content_holder, 'state', p.sync_state, 'cursor', p.sync_cursor);
  END IF;

  SELECT jsonb_build_object('kind', 'discover', 'since', extract(epoch FROM min(coalesce(b.tagging_started_at, b.created_at)) - interval '1 day')::bigint,
           'broadcasts', jsonb_agg(jsonb_build_object('id', b.id, 'tag_id', b.manychat_tag_id)))
    INTO job
    FROM public.alk_broadcasts b
   WHERE b.status = 'tagged' AND b.manychat_tag_id IS NOT NULL
     AND coalesce(b.tagged_at, b.created_at) > now() - make_interval(days => b.window_days + 2)
     AND (b.manychat_checked_at IS NULL
          OR b.manychat_checked_at < now() - CASE WHEN EXISTS (SELECT 1 FROM public.alk_broadcast_posts x WHERE x.broadcast_id = b.id)
                                                  THEN interval '3 hours' ELSE interval '20 minutes' END);
  IF job->'broadcasts' IS NOT NULL AND jsonb_typeof(job->'broadcasts') = 'array' THEN RETURN job; END IF;

  SELECT x.* INTO p FROM public.alk_broadcast_posts x JOIN public.alk_broadcasts b ON b.id = x.broadcast_id
   WHERE x.content_id IS NOT NULL AND x.content_holder IS NOT NULL AND x.sent_at IS NOT NULL AND x.sent_at <= now()
     AND x.sent_at > now() - make_interval(days => b.window_days + 2)
     AND (x.synced_at IS NULL OR x.synced_at < now() - CASE WHEN x.sent_at > now() - interval '6 hours' THEN interval '10 minutes'
                                                           WHEN x.sent_at > now() - interval '2 days' THEN interval '30 minutes'
                                                           ELSE interval '3 hours' END)
   ORDER BY x.synced_at NULLS FIRST, x.sent_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.alk_broadcast_posts SET sync_state = 'sent', sync_cursor = NULL, sync_started_at = now(), last_error = NULL
   WHERE broadcast_id = p.broadcast_id AND post_id = p.post_id;
  RETURN jsonb_build_object('kind', 'states', 'broadcast_id', p.broadcast_id, 'post_id', p.post_id, 'content_id', p.content_id,
    'content_holder', p.content_holder, 'state', 'sent', 'cursor', NULL);
END $$;

-- The collector read ManyChat's broadcast history for these app broadcasts.
-- p_posts: [{post_id, name, timestamp, content_holder, content_id, tags:[tag ids targeted with "is"], stats}].
-- A post is an app broadcast's ManyChat broadcast when it targets that tag.
CREATE FUNCTION public.alk_broadcast_posts_found(p_broadcasts uuid[], p_posts jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE n integer;
BEGIN
  IF p_posts IS NULL OR jsonb_typeof(p_posts) <> 'array' THEN RAISE EXCEPTION 'invalid_posts'; END IF;
  WITH posts AS (
    SELECT (x->>'post_id')::bigint AS post_id, left(x->>'name', 200) AS name, to_timestamp((x->>'timestamp')::bigint) AS sent_at,
           x->>'content_holder' AS holder, nullif(x->>'content_id', '')::bigint AS content_id,
           CASE WHEN jsonb_typeof(x->'stats') = 'object' THEN x->'stats' END AS stats, x->'tags' AS tags
      FROM jsonb_array_elements(p_posts) x
     WHERE x->>'post_id' ~ '^[0-9]{1,18}$' AND x->>'timestamp' ~ '^[0-9]{1,12}$' AND jsonb_typeof(x->'tags') = 'array'),
  hits AS (
    SELECT b.id AS broadcast_id, p.* FROM posts p
      JOIN public.alk_broadcasts b ON b.id = ANY (p_broadcasts) AND b.manychat_tag_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p.tags) t WHERE t = b.manychat_tag_id::text)),
  shared AS (SELECT post_id, count(*)::int AS n FROM hits GROUP BY post_id),
  up AS (
    INSERT INTO public.alk_broadcast_posts AS t (broadcast_id, post_id, name, sent_at, content_holder, content_id, stats, shared_with)
    SELECT h.broadcast_id, h.post_id, h.name, h.sent_at,
           CASE WHEN h.holder ~ '^[a-z]+[0-9]{14}_[0-9]{1,12}$' THEN h.holder END, h.content_id, h.stats, s.n
      FROM hits h JOIN shared s USING (post_id)
    ON CONFLICT (broadcast_id, post_id) DO UPDATE SET name = excluded.name, sent_at = excluded.sent_at,
      content_holder = coalesce(excluded.content_holder, t.content_holder), content_id = coalesce(excluded.content_id, t.content_id),
      stats = coalesce(excluded.stats, t.stats), shared_with = excluded.shared_with, updated_at = now()
    RETURNING 1)
  SELECT count(*) INTO n FROM up;
  UPDATE public.alk_broadcasts SET manychat_checked_at = now() WHERE id = ANY (p_broadcasts);
  RETURN n;
END $$;

-- One page of a ManyChat status list ("sent", "delivered", "read", "clicked").
-- p_rows: [{contact_id, last_interaction (epoch seconds or null)}]. States only
-- ever grow in ManyChat, so a contact is never removed from a state. When the
-- last page of "clicked" is saved, the pass is complete.
CREATE FUNCTION public.alk_broadcast_states_save(p_broadcast uuid, p_post bigint, p_state text, p_rows jsonb, p_cursor text, p_done boolean, p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE p public.alk_broadcast_posts; nxt text;
BEGIN
  SELECT * INTO p FROM public.alk_broadcast_posts WHERE broadcast_id = p_broadcast AND post_id = p_post FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF p_error IS NOT NULL THEN
    UPDATE public.alk_broadcast_posts SET last_error = left(p_error, 300), sync_state = NULL, sync_cursor = NULL, updated_at = now()
     WHERE broadcast_id = p_broadcast AND post_id = p_post;
    RETURN jsonb_build_object('state', NULL);
  END IF;
  IF p_state IS DISTINCT FROM p.sync_state THEN RAISE EXCEPTION 'state_mismatch'; END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'invalid_rows'; END IF;

  WITH rows AS (
    SELECT DISTINCT ON (x->>'contact_id') x->>'contact_id' AS contact_id,
           CASE WHEN x->>'last_interaction' ~ '^[0-9]{1,12}$' THEN to_timestamp((x->>'last_interaction')::bigint) END AS li
      FROM jsonb_array_elements(p_rows) x WHERE x->>'contact_id' ~ '^[0-9]{1,20}$'),
  -- A ManyChat broadcast shared by several app broadcasts keeps only each one's own recipients.
  keep AS (SELECT r.* FROM rows r WHERE p.shared_with = 1 OR EXISTS (
             SELECT 1 FROM public.alk_broadcast_recipients br WHERE br.broadcast_id = p_broadcast AND br.contact_id = r.contact_id))
  INSERT INTO public.alk_broadcast_contact_states AS s (broadcast_id, post_id, contact_id, sent_seen_at, delivered_seen_at, read_seen_at, clicked_seen_at, last_interaction_at)
  SELECT p_broadcast, p_post, k.contact_id,
         CASE WHEN p_state = 'sent' THEN now() END, CASE WHEN p_state = 'delivered' THEN now() END,
         CASE WHEN p_state = 'read' THEN now() END, CASE WHEN p_state = 'clicked' THEN now() END, k.li
    FROM keep k
  ON CONFLICT (broadcast_id, post_id, contact_id) DO UPDATE SET
    sent_seen_at = coalesce(s.sent_seen_at, excluded.sent_seen_at), delivered_seen_at = coalesce(s.delivered_seen_at, excluded.delivered_seen_at),
    read_seen_at = coalesce(s.read_seen_at, excluded.read_seen_at), clicked_seen_at = coalesce(s.clicked_seen_at, excluded.clicked_seen_at),
    last_interaction_at = greatest(s.last_interaction_at, excluded.last_interaction_at), updated_at = now();

  -- ManyChat shows them active after the newest message we hold: read them again.
  INSERT INTO public.alk_manychat_watch AS w (contact_id, reason, until, activity_at)
  SELECT r.contact_id, 'manychat_activity', now() + interval '1 day', r.li
    FROM (SELECT DISTINCT ON (x->>'contact_id') x->>'contact_id' AS contact_id,
                 to_timestamp((x->>'last_interaction')::bigint) AS li
            FROM jsonb_array_elements(p_rows) x
           WHERE x->>'contact_id' ~ '^[0-9]{1,20}$' AND x->>'last_interaction' ~ '^[0-9]{1,12}$') r
   WHERE r.li >= coalesce(p.sent_at, '-infinity'::timestamptz) AND r.li > now() - interval '3 days'
     AND r.li > coalesce((SELECT max(i.occurred_at) FROM public.alkhoyool_manychat_items i
                           WHERE i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.item_kind = 'message' AND i.direction = 'in'), '-infinity'::timestamptz)
                + interval '1 minute'
  ON CONFLICT (account_id, contact_id) DO UPDATE SET activity_at = greatest(w.activity_at, excluded.activity_at), until = greatest(w.until, excluded.until);

  IF NOT p_done THEN
    UPDATE public.alk_broadcast_posts SET sync_cursor = p_cursor, updated_at = now() WHERE broadcast_id = p_broadcast AND post_id = p_post;
    RETURN jsonb_build_object('state', p_state, 'cursor', p_cursor);
  END IF;
  nxt := CASE p_state WHEN 'sent' THEN 'delivered' WHEN 'delivered' THEN 'read' WHEN 'read' THEN 'clicked' END;
  UPDATE public.alk_broadcast_posts SET sync_state = nxt, sync_cursor = NULL, updated_at = now(),
         synced_at = CASE WHEN nxt IS NULL THEN now() ELSE synced_at END, last_error = NULL
   WHERE broadcast_id = p_broadcast AND post_id = p_post;
  RETURN jsonb_build_object('state', nxt, 'cursor', NULL);
END $$;

-- ------------------------------------------------------------------ per-recipient facts
-- One row per recipient of the app list, plus contacts ManyChat sent this
-- broadcast to that the app list does not have (in_app_list = false).
CREATE TYPE alkhoyool_private.broadcast_fact AS (
  contact_id text, client_id uuid, in_app_list boolean, tag_status text,
  mc_known boolean, mc_sent boolean, mc_delivered boolean, mc_read boolean, mc_clicked boolean, mc_last_interaction_at timestamptz,
  message_at timestamptz, message_error integer, anchor_at timestamptz, anchor_source text, window_end timestamptz,
  taps jsonb, tap_count integer, first_tap_at timestamptz,
  typed integer, bot_replies integer, first_reply_at timestamptz, first_typed_at timestamptz, staff_reply_after_typed boolean,
  bot_events jsonb, linked_requests jsonb, first_request_at timestamptz,
  sales_request boolean, interest boolean,
  inbound_calls integer, inbound_connected integer, outbound_attempts integer, outbound_connected integer,
  attempts_after_request integer, last_call_at timestamptz,
  booked jsonb, visits jsonb, reservations jsonb,
  prior_open_appointment boolean, prior_visit boolean, prior_reservation boolean,
  linked_tasks jsonb, open_tasks integer,
  checked_at timestamptz, pending_check boolean);

CREATE FUNCTION alkhoyool_private.broadcast_facts(p_id uuid, p_days integer)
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
     WHERE i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.item_kind = 'message' AND i.direction = 'out'
       AND i.payload->'model'->>'type' = 'template' AND coalesce(i.payload->>'sourceEventType', 'msgout_whatsapp') = 'msgout_whatsapp'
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
     WHERE i.account_id = '1569714' AND i.contact_id = x.contact_id AND i.item_kind = 'message' AND i.direction = 'in'
       AND i.occurred_at >= x.anchor AND i.occurred_at < x.anchor + b.win),
  -- Staff replies: a Live Chat message, or a flow a teammate sent from Live Chat.
  staff AS MATERIALIZED (
    SELECT i.contact_id, i.occurred_at
      FROM x, b, public.alkhoyool_manychat_items i
     WHERE i.account_id = '1569714' AND i.contact_id = x.contact_id AND i.occurred_at >= x.anchor AND i.occurred_at < x.anchor + b.win
       AND ((i.item_kind = 'message' AND i.direction = 'out' AND i.payload->>'sourceEventType' = 'msgout_lc_whatsapp')
         OR (i.item_kind = 'system' AND i.payload->>'sourceEventType' = 'flow_send_from_lc'))),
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
         (io.first_typed IS NOT NULL AND EXISTS (SELECT 1 FROM staff s WHERE s.contact_id = x.contact_id AND s.occurred_at > io.first_typed)),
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
                                                 WHERE i.account_id = '1569714' AND i.contact_id = x.contact_id AND i.item_kind = 'message' AND i.direction = 'in'),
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

-- ------------------------------------------------------------------ totals
-- Each recipient's response state (evidence only) and the follow-up groups
-- they fall into. Counts are clients (unique recipients) unless named "events".
CREATE FUNCTION alkhoyool_private.broadcast_rows(p_id uuid, p_days integer)
RETURNS TABLE (fact alkhoyool_private.broadcast_fact, response text, groups text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT f,
    CASE
      WHEN f.tap_count > 0 OR f.typed > 0 OR f.bot_replies > 0 THEN 'responded'
      WHEN f.pending_check THEN 'pending'
      WHEN f.in_app_list AND f.tag_status IS DISTINCT FROM 'tagged' THEN 'not_tagged'
      WHEN f.mc_known AND NOT f.mc_sent THEN 'not_sent'
      WHEN f.mc_known AND NOT f.mc_delivered THEN 'not_delivered'
      WHEN f.mc_known THEN 'no_response'
      WHEN f.message_error IS NOT NULL THEN 'failed_reported'
      ELSE 'unknown' END,
    array_remove(ARRAY[
      -- Asked us to call, book or talk to Sales; no call from us since, no call reached them, no booking, and no linked task has a result.
      CASE WHEN f.first_request_at IS NOT NULL AND f.attempts_after_request = 0 AND f.inbound_connected = 0 AND jsonb_array_length(f.booked) = 0
                AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(f.linked_tasks) t WHERE coalesce(t->>'result', '') <> '') THEN 'requested_no_attempt' END,
      CASE WHEN f.tap_count > 0 AND f.outbound_attempts = 0 AND f.inbound_connected = 0 AND jsonb_array_length(f.booked) = 0 AND f.open_tasks = 0 THEN 'tapped_not_contacted' END,
      CASE WHEN f.outbound_attempts > 0 AND f.outbound_connected = 0 AND f.inbound_connected = 0 AND jsonb_array_length(f.booked) = 0 THEN 'attempted_not_reached' END,
      CASE WHEN f.typed > 0 AND NOT f.staff_reply_after_typed THEN 'wrote_no_staff_reply' END,
      CASE WHEN jsonb_array_length(f.visits) = 0 AND EXISTS (
             SELECT 1 FROM jsonb_array_elements(f.booked) a
              WHERE coalesce(a->>'status', 'scheduled') IN ('scheduled', 'confirmed', 'rescheduled')
                AND a->>'date' ~ '^\d{4}-\d{2}-\d{2}' AND (a->>'date')::timestamptz < now()) THEN 'booked_outcome_missing' END,
      CASE WHEN f.pending_check THEN 'data_pending' END], NULL)
  FROM alkhoyool_private.broadcast_facts(p_id, p_days) f $$;

CREATE FUNCTION alkhoyool_private.broadcast_totals_for(p_id uuid, p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH g AS MATERIALIZED (SELECT (r.fact).*, r.response, r.groups FROM alkhoyool_private.broadcast_rows(p_id, p_days) r),
  a AS MATERIALIZED (SELECT * FROM g WHERE in_app_list),
  taps AS (SELECT g.contact_id, g.in_app_list, t->>'caption' AS caption FROM g, jsonb_array_elements(g.taps) t),
  -- The broadcast message's buttons, in the template's order (untapped ones too).
  kb AS (
    SELECT i.payload->'model'->'keyboard' AS keyboard, i.payload->'model'->'content'->>'name' AS template
      FROM public.alk_broadcast_recipients r JOIN public.alk_broadcasts b ON b.id = r.broadcast_id
      JOIN public.alkhoyool_manychat_items i ON i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.item_kind = 'message' AND i.direction = 'out'
       AND i.payload->'model'->>'type' = 'template' AND jsonb_typeof(i.payload->'model'->'keyboard') = 'array'
       AND i.occurred_at >= coalesce(b.tagging_started_at, b.created_at) - interval '1 hour'
       AND i.occurred_at < coalesce(b.tagging_started_at, b.created_at) + interval '10 days'
     WHERE r.broadcast_id = p_id ORDER BY i.occurred_at LIMIT 1)
  SELECT jsonb_build_object(
    'window_days', (SELECT greatest(1, least(coalesce(p_days, window_days, 7), 60)) FROM public.alk_broadcasts WHERE id = p_id),
    'recipients', count(*), 'tagged', count(*) FILTER (WHERE tag_status = 'tagged'), 'failed', count(*) FILTER (WHERE tag_status = 'failed'),
    'status_known', bool_or(mc_known),
    'manychat_extra', (SELECT count(*) FROM g WHERE NOT in_app_list),
    'sent', count(*) FILTER (WHERE mc_sent), 'delivered', count(*) FILTER (WHERE mc_delivered), 'read', count(*) FILTER (WHERE mc_read),
    'clicked', count(*) FILTER (WHERE mc_clicked),
    'not_sent', count(*) FILTER (WHERE response = 'not_sent'), 'not_delivered', count(*) FILTER (WHERE response = 'not_delivered'),
    'failed_reported', count(*) FILTER (WHERE message_error IS NOT NULL),
    'seen_in_chat', count(*) FILTER (WHERE message_at IS NOT NULL),
    'responded', count(*) FILTER (WHERE response = 'responded'), 'no_response', count(*) FILTER (WHERE response = 'no_response'),
    'pending', count(*) FILTER (WHERE response = 'pending'), 'unknown', count(*) FILTER (WHERE response IN ('unknown', 'failed_reported')),
    'tapped', count(*) FILTER (WHERE tap_count > 0), 'tap_events', coalesce(sum(tap_count), 0),
    'multi_button', count(*) FILTER (WHERE (SELECT count(DISTINCT t->>'caption') FROM jsonb_array_elements(taps) t) > 1),
    'typed', count(*) FILTER (WHERE typed > 0), 'typed_events', coalesce(sum(typed), 0), 'bot', count(*) FILTER (WHERE bot_replies > 0),
    'sales_requests', count(*) FILTER (WHERE sales_request), 'interest', count(*) FILTER (WHERE interest),
    'linked_requests', count(*) FILTER (WHERE jsonb_array_length(linked_requests) > 0),
    'called_in', count(*) FILTER (WHERE inbound_calls > 0), 'called_in_connected', count(*) FILTER (WHERE inbound_connected > 0),
    'call_attempted', count(*) FILTER (WHERE outbound_attempts > 0), 'call_connected', count(*) FILTER (WHERE outbound_connected > 0),
    'reached', count(*) FILTER (WHERE outbound_connected > 0 OR inbound_connected > 0),
    'booked', count(*) FILTER (WHERE jsonb_array_length(booked) > 0),
    'booked_linked', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(booked) x WHERE (x->>'linked')::boolean)),
    'visited', count(*) FILTER (WHERE jsonb_array_length(visits) > 0), 'reserved', count(*) FILTER (WHERE jsonb_array_length(reservations) > 0),
    'prior_open_appointment', count(*) FILTER (WHERE prior_open_appointment), 'prior_visit', count(*) FILTER (WHERE prior_visit),
    'prior_reservation', count(*) FILTER (WHERE prior_reservation),
    'anchors', (SELECT jsonb_object_agg(anchor_source, n) FROM (SELECT anchor_source, count(*) n FROM a GROUP BY 1) z),
    'groups', coalesce((SELECT jsonb_object_agg(k, n) FROM (SELECT k, count(*) n FROM a, unnest(a.groups) k GROUP BY 1) z), '{}'::jsonb),
    'buttons', coalesce((SELECT jsonb_agg(jsonb_build_object('caption', caption, 'clients', clients, 'taps', taps) ORDER BY clients DESC)
                           FROM (SELECT caption, count(DISTINCT contact_id) clients, count(*) taps FROM taps WHERE in_app_list GROUP BY caption) z), '[]'::jsonb),
    'button_options', coalesce((SELECT jsonb_agg(btrim(k->>'caption') ORDER BY n)
                                  FROM kb, jsonb_array_elements(kb.keyboard) WITH ORDINALITY e(k, n) WHERE coalesce(btrim(k->>'caption'), '') <> ''), '[]'::jsonb),
    'templates', coalesce((SELECT jsonb_agg(template) FROM kb WHERE template IS NOT NULL), '[]'::jsonb),
    -- Compatibility with lists stored before this release.
    'seen_sent', count(*) FILTER (WHERE message_at IS NOT NULL), 'reacted', count(*) FILTER (WHERE response = 'responded'),
    'called', count(*) FILTER (WHERE inbound_calls > 0), 'appointments', count(*) FILTER (WHERE jsonb_array_length(booked) > 0),
    'nothing', count(*) FILTER (WHERE response = 'no_response'))
  FROM a $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.broadcast_totals(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT alkhoyool_private.broadcast_totals_for(p_id, NULL::integer) $$;

-- ------------------------------------------------------------------ report
CREATE OR REPLACE FUNCTION public.alk_broadcast_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('id', b.id, 'tag_name', b.tag_name, 'label', b.label, 'project_id', b.project_id,
    'project_name', (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = b.project_id), 'note', b.note, 'status', b.status,
    'client_count', b.client_count, 'recipient_count', b.recipient_count, 'unreachable_count', b.unreachable_count,
    'skipped_recent', b.skipped_recent, 'skip_recent_days', b.skip_recent_days, 'cap_limit', b.cap_limit, 'capped_out', b.capped_out, 'created_at', b.created_at, 'tagged_at', b.tagged_at,
    'created_by_name', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = b.created_by), 'last_error', b.last_error,
    'series_id', b.series_id, 'series_index', b.series_index, 'series_count', b.series_count, 'filter', b.filter, 'window_days', b.window_days,
    'missing', (SELECT jsonb_build_object('recorded', count(*), 'pending', count(*) FILTER (WHERE x.status IN ('pending', 'creating')),
                  'created', count(*) FILTER (WHERE x.status = 'created'), 'failed', count(*) FILTER (WHERE x.status = 'failed'),
                  'no_phone', count(*) FILTER (WHERE x.status = 'no_phone'),
                  'last_error', (SELECT y.error FROM public.alk_broadcast_missing y WHERE y.broadcast_id = b.id AND y.status = 'failed' ORDER BY y.updated_at DESC LIMIT 1))
                  FROM public.alk_broadcast_missing x WHERE x.broadcast_id = b.id),
    'manychat', (SELECT jsonb_build_object('checked_at', b.manychat_checked_at,
                   'posts', coalesce(jsonb_agg(jsonb_build_object('post_id', p.post_id, 'name', p.name, 'sent_at', p.sent_at, 'stats', p.stats,
                       'synced_at', p.synced_at, 'syncing', p.sync_state, 'last_error', p.last_error) ORDER BY p.sent_at), '[]'::jsonb))
                   FROM public.alk_broadcast_posts p WHERE p.broadcast_id = b.id),
    'progress', public.alk_broadcast_progress(b.id))
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

-- The collector's health, kept apart from this broadcast's coverage.
CREATE FUNCTION alkhoyool_private.broadcast_collector_health() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('heartbeat_at', c.heartbeat_at, 'last_cycle_at', c.last_cycle_at, 'last_source_read_at', c.last_source_read_at,
    'error_code', c.error_code, 'enabled', c.enabled,
    'state', CASE WHEN NOT c.enabled THEN 'off' WHEN c.error_code IS NOT NULL THEN 'degraded'
                  WHEN c.heartbeat_at IS NULL OR c.heartbeat_at < now() - interval '10 minutes' THEN 'stale'
                  WHEN c.last_cycle_at IS NULL OR c.last_cycle_at < now() - interval '15 minutes' THEN 'degraded' ELSE 'ok' END,
    'backlog', jsonb_array_length(coalesce(c.checkpoint->'pending', '[]'::jsonb)), 'scanning', coalesce((c.checkpoint->>'scanActive')::boolean, false))
    FROM public.alkhoyool_manychat_collector c WHERE c.account_id = '1569714' $$;

CREATE FUNCTION public.alk_broadcast_set_window(p_id uuid, p_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF p_days IS NULL OR p_days < 1 OR p_days > 60 THEN RAISE EXCEPTION 'invalid_window'; END IF;
  UPDATE public.alk_broadcasts SET window_days = p_days, totals_at = NULL WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

DROP FUNCTION public.alk_broadcast_report(uuid);
CREATE FUNCTION public.alk_broadcast_report(p_id uuid, p_days integer DEFAULT NULL) RETURNS jsonb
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
                     WHERE u.id::text = alkhoyool_private.sales_id(c.data->'client_owner')),
          'last_activity_at', c.data->>'last_activity_at', 'next_action_due_at', c.data->>'next_action_due_at',
          'next', (SELECT jsonb_build_object('id', n.id, 'type', alkhoyool_private.sales_id(n.data->'followup_type'), 'at', n.data->>'scheduled_datetime',
                          'status', coalesce(n.data->>'followup_status', 'open'),
                          'rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u
                                   WHERE u.id::text = alkhoyool_private.sales_id(n.data->'sales_rep')))
                     FROM public.records n WHERE n.id::text = alkhoyool_private.sales_id(c.data->'next_followup_id'))) END)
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

DROP FUNCTION alkhoyool_private.broadcast_outcomes(uuid);

-- ------------------------------------------------------------------ grants
REVOKE ALL ON FUNCTION public.alk_broadcast_status_next(), public.alk_broadcast_posts_found(uuid[], jsonb),
  public.alk_broadcast_states_save(uuid, bigint, text, jsonb, text, boolean, text), alkhoyool_private.broadcast_facts(uuid, integer),
  alkhoyool_private.broadcast_rows(uuid, integer), alkhoyool_private.broadcast_totals_for(uuid, integer),
  alkhoyool_private.broadcast_collector_health(), public.alk_broadcast_set_window(uuid, integer), public.alk_broadcast_report(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_status_next(), public.alk_broadcast_posts_found(uuid[], jsonb),
  public.alk_broadcast_states_save(uuid, bigint, text, jsonb, text, boolean, text), alkhoyool_private.broadcast_facts(uuid, integer),
  alkhoyool_private.broadcast_rows(uuid, integer), alkhoyool_private.broadcast_totals_for(uuid, integer), alkhoyool_private.broadcast_collector_health() TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_set_window(uuid, integer), public.alk_broadcast_report(uuid, integer) TO authenticated, service_role;

-- Stored totals were computed by the old rules: recompute them now, so the
-- list does not do it on its first open.
UPDATE public.alk_broadcasts SET totals_at = NULL;
SELECT alkhoyool_private.broadcast_refresh(id) FROM public.alk_broadcasts WHERE status <> 'ready';

COMMIT;
