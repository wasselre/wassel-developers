-- Broadcast delivery as totals only (owner, 2026-10-15). Per-client
-- sent/delivered/read lists cost ~13 ManyChat pages per 200 recipients and are
-- not needed: the details that matter are for clients who clicked or replied,
-- which come from tags, fields and chats. Sent / Delivered / Read / Clicked are
-- totals per broadcast, read from ManyChat's broadcast history (1–2 reads,
-- already collected in alk_broadcast_posts.stats) or typed in by a manager.
-- Not sent = tagged − sent; not delivered = sent − delivered.
BEGIN;

ALTER TABLE public.alk_broadcasts
  ADD COLUMN manual_stats jsonb CHECK (manual_stats IS NULL OR jsonb_typeof(manual_stats) = 'object'),
  ADD COLUMN manual_stats_at timestamptz,
  ADD COLUMN manual_stats_by uuid;

-- The collector only looks for ManyChat broadcasts and refreshes their totals:
-- every 20 minutes for 2 days after the send (and until one is found), then
-- every 3 hours until the window + 2 days. It no longer reads per-client lists.
CREATE OR REPLACE FUNCTION public.alk_broadcast_status_next() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE job jsonb;
BEGIN
  SELECT jsonb_build_object('kind', 'discover', 'since', extract(epoch FROM min(coalesce(b.tagging_started_at, b.created_at)) - interval '1 day')::bigint,
           'broadcasts', jsonb_agg(jsonb_build_object('id', b.id, 'tag_id', b.manychat_tag_id)))
    INTO job
    FROM public.alk_broadcasts b
   WHERE b.status = 'tagged' AND b.manychat_tag_id IS NOT NULL
     AND coalesce(b.tagged_at, b.created_at) > now() - make_interval(days => b.window_days + 2)
     AND (b.manychat_checked_at IS NULL
          OR b.manychat_checked_at < now() - CASE
               WHEN NOT EXISTS (SELECT 1 FROM public.alk_broadcast_posts x WHERE x.broadcast_id = b.id) THEN interval '20 minutes'
               WHEN EXISTS (SELECT 1 FROM public.alk_broadcast_posts x WHERE x.broadcast_id = b.id AND x.sent_at > now() - interval '2 days') THEN interval '20 minutes'
               ELSE interval '3 hours' END);
  IF job->'broadcasts' IS NOT NULL AND jsonb_typeof(job->'broadcasts') = 'array' THEN RETURN job; END IF;
  RETURN NULL;
END $$;

-- Per-client lists already read are dropped, so no client shows a half-read state.
UPDATE public.alk_broadcast_posts SET sync_state = NULL, sync_cursor = NULL, sync_started_at = NULL, synced_at = NULL, last_error = NULL;
DELETE FROM public.alk_broadcast_contact_states;
DELETE FROM public.alk_manychat_watch WHERE reason = 'manychat_activity';

-- ManyChat's totals for this broadcast: typed in by a manager, else the sum of
-- its ManyChat message broadcasts' own statistics.
CREATE FUNCTION alkhoyool_private.broadcast_manychat_totals(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN b.manual_stats IS NOT NULL THEN b.manual_stats || jsonb_build_object('source', 'manual', 'at', b.manual_stats_at,
      'by', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u WHERE u.id = b.manual_stats_by))
    WHEN EXISTS (SELECT 1 FROM public.alk_broadcast_posts p WHERE p.broadcast_id = b.id) THEN
      (SELECT jsonb_build_object('sent', sum((p.stats->>'sent')::int), 'delivered', sum((p.stats->>'delivered')::int),
         'read', sum((p.stats->>'read')::int), 'clicked', sum((p.stats->>'clicked')::int), 'source', 'manychat', 'at', max(p.updated_at),
         'posts', count(*))
         FROM public.alk_broadcast_posts p WHERE p.broadcast_id = b.id)
    END
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

-- Totals: the client-level counts (clicks, replies, calls, bookings, …) plus
-- ManyChat's delivery totals and the gaps derived from them.
ALTER FUNCTION alkhoyool_private.broadcast_totals_for(uuid, integer) RENAME TO broadcast_totals_clients;
CREATE FUNCTION alkhoyool_private.broadcast_totals_for(p_id uuid, p_days integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH c AS (SELECT alkhoyool_private.broadcast_totals_clients(p_id, p_days) AS t),
  m AS (SELECT alkhoyool_private.broadcast_manychat_totals(p_id) AS t)
  SELECT c.t || jsonb_build_object(
    'manychat_totals', m.t,
    'status_known', m.t IS NOT NULL AND m.t->>'sent' IS NOT NULL,
    'sent', (m.t->>'sent')::int, 'delivered', (m.t->>'delivered')::int, 'read', (m.t->>'read')::int, 'clicked', (m.t->>'clicked')::int,
    'not_sent', greatest(0, (c.t->>'tagged')::int - (m.t->>'sent')::int),
    'not_delivered', greatest(0, (m.t->>'sent')::int - (m.t->>'delivered')::int),
    'not_read', greatest(0, (m.t->>'delivered')::int - (m.t->>'read')::int),
    'no_reply', (c.t->>'tagged')::int - (c.t->>'responded')::int,
    'no_response', NULL, 'pending', NULL, 'unknown', NULL)
  FROM c, m $$;

-- A manager types ManyChat's numbers in (all NULL clears them).
CREATE FUNCTION public.alk_broadcast_set_stats(p_id uuid, p_sent integer, p_delivered integer, p_read integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  IF p_sent IS NULL AND p_delivered IS NULL AND p_read IS NULL THEN
    UPDATE public.alk_broadcasts SET manual_stats = NULL, manual_stats_at = NULL, manual_stats_by = NULL, totals_at = NULL WHERE id = p_id;
  ELSE
    IF p_sent IS NULL OR p_delivered IS NULL OR p_read IS NULL OR p_sent < 0 OR p_delivered < 0 OR p_read < 0
       OR p_delivered > p_sent OR p_read > p_delivered OR p_sent > 100000 THEN RAISE EXCEPTION 'invalid_stats'; END IF;
    UPDATE public.alk_broadcasts SET manual_stats = jsonb_build_object('sent', p_sent, 'delivered', p_delivered, 'read', p_read),
           manual_stats_at = now(), manual_stats_by = alkhoyool_private.app_user_id(), totals_at = NULL WHERE id = p_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.broadcast_manychat_totals(uuid), alkhoyool_private.broadcast_totals_for(uuid, integer),
  public.alk_broadcast_set_stats(uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.broadcast_manychat_totals(uuid), alkhoyool_private.broadcast_totals_for(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_set_stats(uuid, integer, integer, integer) TO authenticated, service_role;

UPDATE public.alk_broadcasts SET totals_at = NULL;
SELECT alkhoyool_private.broadcast_refresh(id) FROM public.alk_broadcasts WHERE status <> 'ready';

COMMIT;
