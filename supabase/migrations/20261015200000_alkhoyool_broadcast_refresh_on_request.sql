-- ManyChat totals refresh (owner, 2026-10-15): every 5 minutes for the first
-- 24 hours after ManyChat sends the broadcast, then only when a manager presses
-- "Refresh from ManyChat" on the report — never forever. Until its ManyChat
-- broadcast is found, the collector keeps looking every 5 minutes for 2 days
-- after tagging; after that, also only on request.
BEGIN;

ALTER TABLE public.alk_broadcasts ADD COLUMN manychat_refresh_requested_at timestamptz;

-- Until when the totals refresh by themselves.
CREATE FUNCTION alkhoyool_private.broadcast_auto_until(p_id uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce((SELECT max(p.sent_at) + interval '24 hours' FROM public.alk_broadcast_posts p WHERE p.broadcast_id = b.id),
                  coalesce(b.tagged_at, b.created_at) + interval '2 days')
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;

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
     AND (
       -- Asked for on the report since the last read.
       (b.manychat_refresh_requested_at IS NOT NULL AND b.manychat_refresh_requested_at > coalesce(b.manychat_checked_at, '-infinity'::timestamptz))
       -- The first 24 hours after the send (2 days after tagging until found): every 5 minutes.
       OR (now() < alkhoyool_private.broadcast_auto_until(b.id)
           AND (b.manychat_checked_at IS NULL OR b.manychat_checked_at < now() - interval '5 minutes')));
  IF job->'broadcasts' IS NOT NULL AND jsonb_typeof(job->'broadcasts') = 'array' THEN RETURN job; END IF;
  RETURN NULL;
END $$;

-- "Refresh from ManyChat" on the report: the collector reads the totals on its next run (about 1–2 minutes).
CREATE FUNCTION public.alk_broadcast_request_refresh(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.broadcast_manager();
  UPDATE public.alk_broadcasts SET manychat_refresh_requested_at = now() WHERE id = p_id AND status = 'tagged';
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  RETURN public.alk_broadcast_summary(p_id);
END $$;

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
    'manychat', (SELECT jsonb_build_object('checked_at', b.manychat_checked_at, 'refresh_requested_at', b.manychat_refresh_requested_at,
                   'auto_until', alkhoyool_private.broadcast_auto_until(b.id),
                   'posts', coalesce(jsonb_agg(jsonb_build_object('post_id', p.post_id, 'name', p.name, 'sent_at', p.sent_at, 'stats', p.stats,
                       'synced_at', p.synced_at, 'syncing', p.sync_state, 'last_error', p.last_error) ORDER BY p.sent_at), '[]'::jsonb))
                   FROM public.alk_broadcast_posts p WHERE p.broadcast_id = b.id),
    'progress', public.alk_broadcast_progress(b.id))
    FROM public.alk_broadcasts b WHERE b.id = p_id $$;


REVOKE ALL ON FUNCTION alkhoyool_private.broadcast_auto_until(uuid), public.alk_broadcast_request_refresh(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.broadcast_auto_until(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_broadcast_request_refresh(uuid) TO authenticated, service_role;

COMMIT;
