-- Broadcast audiences chosen in the app (owner, 2026-10-11). A Sales manager
-- filters clients in Sales → Broadcasts; the app freezes the matching ManyChat
-- WhatsApp contacts and adds one tag per broadcast and group to each of them in
-- ManyChat (public API addTag, /api/broadcast-tags). The team then sends the
-- broadcast in ManyChat to that tag. The app knows every recipient, so the
-- report can show who tapped which button, wrote, asked for Sales, called or
-- booked — and who did nothing — from data already mirrored here.
--
-- Tag names: BC-<Riyadh date>-<group>, unique. Recipients are frozen at
-- creation; a broadcast whose tags were never added can be deleted.
BEGIN;

CREATE TABLE public.alk_broadcasts (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  tag_name text NOT NULL UNIQUE CHECK (char_length(tag_name) BETWEEN 4 AND 100),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  project_id uuid,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  filter jsonb,
  client_count integer NOT NULL DEFAULT 0,
  recipient_count integer NOT NULL DEFAULT 0,
  unreachable_count integer NOT NULL DEFAULT 0,
  skipped_recent integer NOT NULL DEFAULT 0,
  skip_recent_days integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'tagging', 'tagged')),
  manychat_tag_id bigint,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  tagging_started_at timestamptz,
  tagged_at timestamptz,
  last_error text,
  totals jsonb,
  totals_at timestamptz
);
CREATE INDEX alk_broadcasts_recent ON public.alk_broadcasts (created_at DESC);

CREATE TABLE public.alk_broadcast_recipients (
  broadcast_id uuid NOT NULL REFERENCES public.alk_broadcasts(id) ON DELETE CASCADE,
  contact_id text NOT NULL,
  client_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'tagging', 'tagged', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  error text,
  claimed_at timestamptz,
  tagged_at timestamptz,
  PRIMARY KEY (broadcast_id, contact_id)
);
CREATE INDEX alk_broadcast_recipients_client ON public.alk_broadcast_recipients (client_id);
CREATE INDEX alk_broadcast_recipients_contact ON public.alk_broadcast_recipients (contact_id);
CREATE INDEX alk_broadcast_recipients_open ON public.alk_broadcast_recipients (broadcast_id, status);

ALTER TABLE public.alk_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alk_broadcast_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_broadcasts, public.alk_broadcast_recipients FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_broadcasts, public.alk_broadcast_recipients TO service_role;

CREATE FUNCTION alkhoyool_private.broadcast_manager() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  IF alkhoyool_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  PERFORM alkhoyool_private.require(ws, 'workspace.settings.manage');
  RETURN ws;
END $$;

-- ------------------------------------------------------------------ create
-- p_id comes from the browser, so a repeated press returns the same broadcast.
CREATE FUNCTION public.alk_broadcast_create(p_id uuid, p_label text, p_project uuid, p_note text, p_clients uuid[], p_filter jsonb, p_skip_days integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  ws uuid := alkhoyool_private.broadcast_manager();
  me uuid := alkhoyool_private.app_user_id();
  label text := regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g');
  tag text;
  existing public.alk_broadcasts;
  clients integer; reachable integer; recent integer;
BEGIN
  SELECT * INTO existing FROM public.alk_broadcasts WHERE id = p_id;
  IF FOUND THEN
    IF existing.created_by IS DISTINCT FROM me THEN RAISE EXCEPTION 'request_conflict'; END IF;
    RETURN public.alk_broadcast_summary(p_id);
  END IF;
  IF label = '' OR char_length(label) > 60 OR label ~ '[,[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_label'; END IF;
  IF p_skip_days IS NULL OR p_skip_days < 0 OR p_skip_days > 60 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  IF p_clients IS NULL OR cardinality(p_clients) = 0 OR cardinality(p_clients) > 50000 THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  IF p_filter IS NOT NULL AND (jsonb_typeof(p_filter) <> 'object' OR char_length(p_filter::text) > 20000) THEN RAISE EXCEPTION 'invalid_audience'; END IF;
  IF p_project IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_project AND m.name = 'all_projects') THEN
    RAISE EXCEPTION 'unknown_project'; END IF;
  tag := 'BC-' || to_char(now() AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') || '-' || label;
  IF EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE lower(tag_name) = lower(tag)) THEN RAISE EXCEPTION 'tag_exists'; END IF;

  -- Real, non-retired clients only.
  CREATE TEMP TABLE _bc_clients ON COMMIT DROP AS
    SELECT DISTINCT r.id FROM unnest(p_clients) c(id) JOIN public.records r ON r.id = c.id JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'clients' AND coalesce(r.data->>'is_retired', 'false') <> 'true';
  SELECT count(*) INTO clients FROM _bc_clients;
  IF clients = 0 THEN RAISE EXCEPTION 'audience_empty'; END IF;

  -- Their WhatsApp contacts in ManyChat (one row per contact).
  CREATE TEMP TABLE _bc_contacts ON COMMIT DROP AS
    SELECT DISTINCT ON (l.contact_id) l.contact_id, l.client_id
      FROM _bc_clients c JOIN public.alkhoyool_manychat_client_links l ON l.client_id = c.id AND l.account_id = '1569714'
      JOIN public.alkhoyool_manychat_contacts k ON k.account_id = l.account_id AND k.contact_id = l.contact_id AND coalesce(k.whatsapp_id, '') <> ''
     ORDER BY l.contact_id, l.linked_at DESC NULLS LAST;
  SELECT count(DISTINCT client_id) INTO reachable FROM _bc_contacts;

  recent := 0;
  IF p_skip_days > 0 THEN
    WITH gone AS (
      DELETE FROM _bc_contacts t WHERE EXISTS (
        SELECT 1 FROM public.alk_broadcast_recipients br JOIN public.alk_broadcasts b ON b.id = br.broadcast_id
         WHERE br.contact_id = t.contact_id AND br.status = 'tagged' AND coalesce(b.tagged_at, b.created_at) > now() - make_interval(days => p_skip_days))
      RETURNING 1)
    SELECT count(*) INTO recent FROM gone;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _bc_contacts) THEN RAISE EXCEPTION 'audience_empty'; END IF;
  IF (SELECT count(*) FROM _bc_contacts) > 20000 THEN RAISE EXCEPTION 'audience_too_large'; END IF;

  INSERT INTO public.alk_broadcasts (id, workspace_id, tag_name, label, project_id, note, filter, client_count, recipient_count, unreachable_count, skipped_recent, skip_recent_days, created_by)
  VALUES (p_id, ws, tag, label, p_project, nullif(btrim(coalesce(p_note, '')), ''), p_filter, clients, (SELECT count(*) FROM _bc_contacts), clients - reachable, recent, p_skip_days, me);
  INSERT INTO public.alk_broadcast_recipients (broadcast_id, contact_id, client_id) SELECT p_id, contact_id, client_id FROM _bc_contacts;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

-- Before any tag is added the broadcast can still be removed.
CREATE FUNCTION public.alk_broadcast_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  DELETE FROM public.alk_broadcasts WHERE id = p_id AND status = 'ready' AND tagging_started_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_deletable'; END IF;
END $$;

-- ------------------------------------------------------------------ tagging
-- Called with the manager's token by /api/broadcast-tags before it works with
-- the service role: proves permission and marks the broadcast as tagging.
CREATE FUNCTION public.alk_broadcast_begin(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE b public.alk_broadcasts;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  UPDATE public.alk_broadcasts SET status = CASE WHEN status = 'tagged' THEN status ELSE 'tagging' END,
         tagging_started_at = coalesce(tagging_started_at, now())
   WHERE id = p_id RETURNING * INTO b;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  RETURN jsonb_build_object('id', b.id, 'tag_name', b.tag_name, 'manychat_tag_id', b.manychat_tag_id, 'status', b.status);
END $$;

CREATE FUNCTION public.alk_broadcast_set_tag(p_id uuid, p_tag_id bigint) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ UPDATE public.alk_broadcasts SET manychat_tag_id = p_tag_id WHERE id = p_id $$;

-- Next contacts to tag. A claim older than 5 minutes (a crashed run) is taken
-- again; adding a tag twice is harmless in ManyChat.
CREATE FUNCTION public.alk_broadcast_claim(p_id uuid, p_limit integer) RETURNS TABLE (contact_id text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  UPDATE public.alk_broadcast_recipients r SET status = 'tagging', attempts = r.attempts + 1, claimed_at = now()
   WHERE (r.broadcast_id, r.contact_id) IN (
     SELECT x.broadcast_id, x.contact_id FROM public.alk_broadcast_recipients x
      WHERE x.broadcast_id = p_id AND (x.status = 'pending' OR (x.status = 'tagging' AND x.claimed_at < now() - interval '5 minutes'))
      ORDER BY x.contact_id LIMIT greatest(1, least(p_limit, 500)) FOR UPDATE SKIP LOCKED)
  RETURNING r.contact_id $$;

-- p_results: [{contact_id, ok, retry, error}]. Retryable failures go back to
-- pending until the third attempt.
CREATE FUNCTION public.alk_broadcast_finish(p_id uuid, p_results jsonb, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE open_count integer;
BEGIN
  UPDATE public.alk_broadcast_recipients r
     SET status = CASE WHEN (x->>'ok')::boolean THEN 'tagged' WHEN coalesce((x->>'retry')::boolean, false) AND r.attempts < 3 THEN 'pending' ELSE 'failed' END,
         tagged_at = CASE WHEN (x->>'ok')::boolean THEN now() ELSE r.tagged_at END,
         error = CASE WHEN (x->>'ok')::boolean THEN NULL ELSE left(x->>'error', 300) END,
         claimed_at = NULL
    FROM jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) x
   WHERE r.broadcast_id = p_id AND r.contact_id = x->>'contact_id' AND r.status = 'tagging';
  SELECT count(*) INTO open_count FROM public.alk_broadcast_recipients WHERE broadcast_id = p_id AND status IN ('pending', 'tagging');
  UPDATE public.alk_broadcasts SET last_error = left(p_error, 300),
         status = CASE WHEN open_count = 0 THEN 'tagged' ELSE status END,
         tagged_at = CASE WHEN open_count = 0 THEN coalesce(tagged_at, now()) ELSE tagged_at END
   WHERE id = p_id;
  RETURN public.alk_broadcast_progress(p_id);
END $$;

CREATE FUNCTION public.alk_broadcast_progress(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('id', b.id, 'status', b.status, 'tag_name', b.tag_name, 'last_error', b.last_error,
    'total', count(r.*), 'tagged', count(*) FILTER (WHERE r.status = 'tagged'), 'failed', count(*) FILTER (WHERE r.status = 'failed'),
    'remaining', count(*) FILTER (WHERE r.status IN ('pending', 'tagging')))
    FROM public.alk_broadcasts b LEFT JOIN public.alk_broadcast_recipients r ON r.broadcast_id = b.id
   WHERE b.id = p_id GROUP BY b.id $$;

-- ------------------------------------------------------------------ results
-- What each recipient did in the 7 days after their tag was added. The
-- broadcast message is the first ManyChat template sent to them after tagging
-- started; a tap is a reply to that exact message (its text is the button).
-- Typed messages have no reply context; replies to other bot messages (lists,
-- menus) count as using the bot.
CREATE FUNCTION alkhoyool_private.broadcast_outcomes(p_id uuid)
RETURNS TABLE (contact_id text, client_id uuid, tag_status text, sent_at timestamptz, template text, tapped text, tapped_at timestamptz,
               bot_replies integer, typed integer, first_reply_at timestamptz, sales_request boolean, interest boolean, called boolean, appointment boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH b AS (SELECT id, coalesce(tagging_started_at, created_at) AS since FROM public.alk_broadcasts WHERE id = p_id),
  r AS (SELECT br.contact_id, br.client_id, br.status, coalesce(br.tagged_at, b.since) AS t0 FROM public.alk_broadcast_recipients br, b WHERE br.broadcast_id = b.id),
  win AS (SELECT min(t0) AS lo, max(t0) + interval '7 days' AS hi FROM r),
  -- Calls and appointments in the whole window, read once (not once per recipient).
  calls AS MATERIALIZED (
    SELECT public._link_client_id_of(c.data) AS client_id, (c.data->>'call_time')::timestamptz AS at FROM public.records c, win
     WHERE c.model_id IN (SELECT id FROM public.models WHERE name = 'phone_calls') AND c.data->>'direction' = 'inbound'
       AND c.data->>'call_time' ~ '^\d{4}-\d{2}-\d{2}T' AND (c.data->>'call_time')::timestamptz BETWEEN win.lo AND win.hi),
  appts AS MATERIALIZED (
    SELECT a.data->>'client_id' AS client_id, a.created_at AS at FROM public.records a, win
     WHERE a.model_id IN (SELECT id FROM public.models WHERE name IN ('appointments', 'visits')) AND a.created_at BETWEEN win.lo AND win.hi)
  SELECT r.contact_id, r.client_id, r.status, s.occurred_at, s.payload->'model'->'content'->>'name', tap.text_content, tap.occurred_at,
         coalesce(io.bot_replies, 0), coalesce(io.typed, 0), io.first_at,
         (EXISTS (SELECT 1 FROM public.alk_sales_requests q WHERE q.client_id = r.client_id AND q.requested_at >= r.t0 AND q.requested_at < r.t0 + interval '7 days')
          OR EXISTS (SELECT 1 FROM public.alk_sales_requests q WHERE q.contact_id = r.contact_id AND q.requested_at >= r.t0 AND q.requested_at < r.t0 + interval '7 days')),
         EXISTS (SELECT 1 FROM public.alk_manychat_signal_events e WHERE e.account_id = '1569714' AND e.contact_id = r.contact_id AND e.meaning IN ('register_interest', 'visit_request') AND e.at >= r.t0 AND e.at < r.t0 + interval '7 days'),
         EXISTS (SELECT 1 FROM calls c WHERE c.client_id = r.client_id::text AND c.at >= r.t0 AND c.at < r.t0 + interval '7 days'),
         EXISTS (SELECT 1 FROM appts a WHERE a.client_id = r.client_id::text AND a.at >= r.t0 AND a.at < r.t0 + interval '7 days')
    FROM r
    LEFT JOIN LATERAL (SELECT i.occurred_at, i.payload FROM public.alkhoyool_manychat_items i
                        WHERE i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.direction = 'out' AND i.payload->'model'->>'type' = 'template'
                          AND i.occurred_at >= r.t0 - interval '1 hour' AND i.occurred_at < r.t0 + interval '7 days'
                        ORDER BY i.occurred_at, i.sort_id LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT i.text_content, i.occurred_at FROM public.alkhoyool_manychat_items i
                        WHERE s.payload IS NOT NULL AND i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.direction = 'in'
                          AND i.payload->'model'->'reply'->>'_mid' = s.payload->>'sourceId'
                        ORDER BY i.occurred_at, i.sort_id LIMIT 1) tap ON true
    LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE i.payload->'model'->'reply' IS NOT NULL AND i.payload->'model'->'reply'->>'_mid' IS DISTINCT FROM s.payload->>'sourceId')::int AS bot_replies,
                              count(*) FILTER (WHERE i.payload->'model'->'reply' IS NULL)::int AS typed,
                              min(i.occurred_at) AS first_at
                         FROM public.alkhoyool_manychat_items i
                        WHERE i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.direction = 'in' AND i.item_kind = 'message'
                          AND i.occurred_at >= coalesce(s.occurred_at, r.t0) AND i.occurred_at < r.t0 + interval '7 days') io ON true $$;

-- One pass over the outcomes; stored on the broadcast so the list stays fast.
CREATE FUNCTION alkhoyool_private.broadcast_totals(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH o AS MATERIALIZED (SELECT * FROM alkhoyool_private.broadcast_outcomes(p_id))
  SELECT jsonb_build_object(
    'recipients', count(*), 'tagged', count(*) FILTER (WHERE tag_status = 'tagged'), 'failed', count(*) FILTER (WHERE tag_status = 'failed'),
    'seen_sent', count(*) FILTER (WHERE sent_at IS NOT NULL),
    'reacted', count(*) FILTER (WHERE tapped IS NOT NULL OR bot_replies > 0 OR typed > 0),
    'tapped', count(*) FILTER (WHERE tapped IS NOT NULL), 'typed', count(*) FILTER (WHERE typed > 0),
    'sales_requests', count(*) FILTER (WHERE sales_request), 'interest', count(*) FILTER (WHERE interest),
    'called', count(*) FILTER (WHERE called), 'appointments', count(*) FILTER (WHERE appointment),
    'nothing', count(*) FILTER (WHERE tag_status = 'tagged' AND tapped IS NULL AND bot_replies = 0 AND typed = 0 AND NOT sales_request AND NOT called AND NOT appointment AND NOT interest),
    'buttons', coalesce((SELECT jsonb_agg(jsonb_build_object('caption', caption, 'count', n) ORDER BY n DESC)
                          FROM (SELECT tapped AS caption, count(*) n FROM o WHERE tapped IS NOT NULL GROUP BY 1) z), '[]'::jsonb),
    'templates', coalesce((SELECT jsonb_agg(DISTINCT template) FROM o WHERE template IS NOT NULL), '[]'::jsonb))
  FROM o $$;

CREATE FUNCTION alkhoyool_private.broadcast_refresh(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE t jsonb := alkhoyool_private.broadcast_totals(p_id);
BEGIN
  UPDATE public.alk_broadcasts SET totals = t, totals_at = now() WHERE id = p_id;
  RETURN t;
END $$;

CREATE FUNCTION public.alk_broadcast_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object('id', b.id, 'tag_name', b.tag_name, 'label', b.label, 'project_id', b.project_id,
    'project_name', (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = b.project_id), 'note', b.note, 'status', b.status,
    'client_count', b.client_count, 'recipient_count', b.recipient_count, 'unreachable_count', b.unreachable_count,
    'skipped_recent', b.skipped_recent, 'skip_recent_days', b.skip_recent_days, 'created_at', b.created_at, 'tagged_at', b.tagged_at,
    'created_by_name', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = b.created_by), 'last_error', b.last_error,
    'progress', public.alk_broadcast_progress(b.id))
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

-- Results keep changing for 7 days after tagging; a list refreshes at most five
-- stale ones per open (older than 15 minutes), and shows the stored totals.
CREATE FUNCTION public.alk_broadcasts_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE stale uuid;
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  FOR stale IN SELECT id FROM public.alk_broadcasts
                WHERE status <> 'ready' AND (totals_at IS NULL OR (totals_at < now() - interval '15 minutes' AND totals_at < coalesce(tagged_at, created_at) + interval '8 days'))
                ORDER BY totals_at NULLS FIRST, created_at DESC LIMIT 5 LOOP
    PERFORM alkhoyool_private.broadcast_refresh(stale);
  END LOOP;
  RETURN coalesce((SELECT jsonb_agg(public.alk_broadcast_summary(b.id) || jsonb_build_object('totals', b.totals, 'totals_at', b.totals_at) ORDER BY b.created_at DESC)
                     FROM (SELECT * FROM public.alk_broadcasts ORDER BY created_at DESC LIMIT 60) b), '[]'::jsonb);
END $$;

CREATE FUNCTION public.alk_broadcast_report(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF NOT EXISTS (SELECT 1 FROM public.alk_broadcasts WHERE id = p_id) THEN RAISE EXCEPTION 'not_found'; END IF;
  RETURN public.alk_broadcast_summary(p_id) || jsonb_build_object('totals', alkhoyool_private.broadcast_refresh(p_id),
    'recipients', coalesce((SELECT jsonb_agg(jsonb_build_object('contact_id', o.contact_id, 'client_id', o.client_id,
        'name', coalesce(nullif(c.data->>'client_name', ''), k.display_name), 'phone', coalesce(k.whatsapp_id, k.phone),
        'tag_status', o.tag_status, 'sent_at', o.sent_at, 'tapped', o.tapped, 'tapped_at', o.tapped_at, 'bot_replies', o.bot_replies, 'typed', o.typed,
        'first_reply_at', o.first_reply_at, 'sales_request', o.sales_request, 'interest', o.interest, 'called', o.called, 'appointment', o.appointment)
        ORDER BY (o.appointment::int * 16 + o.sales_request::int * 8 + o.called::int * 4 + (o.typed > 0)::int * 2 + (o.tapped IS NOT NULL)::int) DESC, o.first_reply_at NULLS LAST)
      FROM (SELECT * FROM alkhoyool_private.broadcast_outcomes(p_id) LIMIT 20000) o
      LEFT JOIN public.records c ON c.id = o.client_id
      LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = '1569714' AND k.contact_id = o.contact_id), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.broadcast_manager(), alkhoyool_private.broadcast_outcomes(uuid), alkhoyool_private.broadcast_totals(uuid), alkhoyool_private.broadcast_refresh(uuid),
  public.alk_broadcast_create(uuid, text, uuid, text, uuid[], jsonb, integer), public.alk_broadcast_delete(uuid), public.alk_broadcast_begin(uuid),
  public.alk_broadcast_set_tag(uuid, bigint), public.alk_broadcast_claim(uuid, integer), public.alk_broadcast_finish(uuid, jsonb, text),
  public.alk_broadcast_progress(uuid), public.alk_broadcast_summary(uuid), public.alk_broadcasts_list(), public.alk_broadcast_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.broadcast_manager(), public.alk_broadcast_create(uuid, text, uuid, text, uuid[], jsonb, integer),
  public.alk_broadcast_delete(uuid), public.alk_broadcast_begin(uuid), public.alk_broadcasts_list(), public.alk_broadcast_report(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.alk_broadcast_set_tag(uuid, bigint), public.alk_broadcast_claim(uuid, integer), public.alk_broadcast_finish(uuid, jsonb, text),
  public.alk_broadcast_progress(uuid), public.alk_broadcast_summary(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.broadcast_outcomes(uuid), alkhoyool_private.broadcast_totals(uuid), alkhoyool_private.broadcast_refresh(uuid),
  public.alk_broadcast_set_tag(uuid, bigint), public.alk_broadcast_claim(uuid, integer), public.alk_broadcast_finish(uuid, jsonb, text),
  public.alk_broadcast_progress(uuid), public.alk_broadcast_summary(uuid), alkhoyool_private.broadcast_manager(),
  public.alk_broadcast_create(uuid, text, uuid, text, uuid[], jsonb, integer), public.alk_broadcast_delete(uuid), public.alk_broadcast_begin(uuid),
  public.alk_broadcasts_list(), public.alk_broadcast_report(uuid) TO service_role;

COMMIT;
