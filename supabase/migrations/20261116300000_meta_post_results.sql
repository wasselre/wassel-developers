-- TEST's fleet.releases ledger, read 2026-11-16, already contains migrations through
-- 20261116700000, so this file runs out of order there. scripts/fleet/apply-chain.mjs treats
-- that as a warning; this migration has no dependency on any later file.
-- Organic Meta insights: append metric snapshots and keep the latest read outcome beside them.
-- Only the service role can read the publishing binding or record a result; people read the
-- projection through app_social_results with marketing performance.view.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.mos_metric_snapshots ADD COLUMN reach integer;
ALTER TABLE public.mos_metric_snapshots ADD COLUMN shares integer;
ALTER TABLE public.mos_metric_snapshots ADD COLUMN clicks integer;
ALTER TABLE public.mos_metric_snapshots DROP CONSTRAINT mos_snap_source_check;
ALTER TABLE public.mos_metric_snapshots ADD CONSTRAINT mos_snap_source_check
  CHECK (source IN ('manual', 'api', 'meta'));
ALTER TABLE public.mos_metric_snapshots DROP CONSTRAINT mos_snap_not_empty_check;
ALTER TABLE public.mos_metric_snapshots ADD CONSTRAINT mos_snap_not_empty_check CHECK (
  views IS NOT NULL OR engagement IS NOT NULL OR enquiries IS NOT NULL OR likes IS NOT NULL
  OR comments IS NOT NULL OR saves IS NOT NULL OR reach IS NOT NULL OR shares IS NOT NULL
  OR clicks IS NOT NULL OR extra <> '{}'::jsonb
);

CREATE TABLE public.mos_publication_metric_reads (
  publication_id uuid PRIMARY KEY REFERENCES public.mos_publications(id) ON DELETE CASCADE,
  read_state text NOT NULL CHECK (read_state IN ('ok', 'no_data', 'error')),
  read_at timestamptz NOT NULL,
  error_kind text CHECK (error_kind IN ('expired', 'permission', 'rate_limit', 'story_viewers', 'unavailable')),
  error_code text,
  error_message text,
  CHECK ((read_state = 'error') = (error_kind IS NOT NULL)),
  CHECK (read_state = 'error' OR (error_code IS NULL AND error_message IS NULL))
);
ALTER TABLE public.mos_publication_metric_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mos_publication_metric_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mos_publication_metric_reads TO service_role;

-- The job, rather than a mutable account selection or an external URL, identifies both the
-- Meta object and the exact connection that published it. Bundle and hand-settled posts do not qualify.
CREATE FUNCTION public.app_meta_result_candidates(p_limit integer DEFAULT 50)
RETURNS TABLE(publication_id uuid, provider_id text, platform text, placement text,
  published_at timestamptz, connection_id uuid, external_id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Choose between 1 and 50 posts' USING ERRCODE = 'WS422';
  END IF;
  RETURN QUERY
    SELECT p.id, j.provider_id, p.platform, p.placement, p.published_at, c.id, c.external_id
      FROM public.app_instagram_jobs j
      JOIN public.mos_publications p ON p.id = j.publication_id
      JOIN public.app_social_connections c
        ON c.id::text = j.snapshot #>> '{destination,connection_id}'
       AND c.platform = p.platform
       AND c.account_kind = CASE p.platform WHEN 'instagram' THEN 'ig_account' ELSE 'page' END
       AND c.external_id = j.snapshot #>> '{destination,external_id}'
     WHERE j.status = 'posted' AND j.provider_status = 'POSTED'
       AND p.status = 'published' AND p.platform IN ('instagram', 'facebook')
       AND p.published_at >= now() - interval '30 days' AND p.published_at <= now()
       AND j.snapshot ->> 'platform' = p.platform
       AND j.snapshot #>> '{destination,bundle_account_id}' = 'inhouse:' || c.id::text
       AND j.provider_id ~ '^[0-9]+(_[0-9]+)?$'
       AND ((p.platform = 'facebook' AND j.provider_id ~ '^[0-9]+_[0-9]+$')
         OR (p.platform = 'instagram' AND j.provider_id ~ '^[0-9]+$'))
       AND ((p.platform = 'facebook' AND p.placement !~* 'story')
         OR (p.platform = 'instagram' AND (p.placement ~* '^(instagram_)?story$'
           OR p.placement ~* '^(instagram_)?(feed|reels?|carousel)$')))
     ORDER BY p.published_at DESC, p.id
     LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION public.app_meta_result_candidates(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_result_candidates(integer) TO service_role;

-- Re-check the persisted binding on every write. A successful read appends history; an error or
-- empty answer changes only read state and therefore cannot erase an older bundle or Meta snapshot.
CREATE FUNCTION public.app_meta_result_record(
  p_publication_id uuid, p_provider_id text, p_connection_id uuid,
  p_state text, p_read_at timestamptz, p_metrics jsonb DEFAULT '{}'::jsonb,
  p_error jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  bound boolean;
  k text;
  v jsonb;
  metric_keys text[] := ARRAY['views', 'reach', 'likes', 'comments', 'saves', 'shares', 'clicks', 'engagement'];
  error_kind text := NULLIF(p_error ->> 'kind', '');
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('ok', 'no_data', 'error') OR p_read_at IS NULL
    OR p_metrics IS NULL OR p_error IS NULL OR jsonb_typeof(p_error) <> 'object' THEN
    RAISE EXCEPTION 'Invalid Meta result state' USING ERRCODE = 'WS422';
  END IF;
  SELECT true INTO bound
    FROM public.app_instagram_jobs j
    JOIN public.mos_publications p ON p.id = j.publication_id
    JOIN public.app_social_connections c
      ON c.id = p_connection_id AND c.platform = p.platform
     AND c.account_kind = CASE p.platform WHEN 'instagram' THEN 'ig_account' ELSE 'page' END
     AND c.external_id = j.snapshot #>> '{destination,external_id}'
   WHERE j.publication_id = p_publication_id AND j.provider_id = p_provider_id
     AND j.status = 'posted' AND j.provider_status = 'POSTED'
     AND p.status = 'published' AND p.platform IN ('instagram', 'facebook')
     AND p.published_at >= now() - interval '30 days' AND p.published_at <= now()
     AND j.snapshot ->> 'platform' = p.platform
     AND j.snapshot #>> '{destination,connection_id}' = p_connection_id::text
     AND j.snapshot #>> '{destination,bundle_account_id}' = 'inhouse:' || p_connection_id::text
     AND ((p.platform = 'facebook' AND j.provider_id ~ '^[0-9]+_[0-9]+$')
       OR (p.platform = 'instagram' AND j.provider_id ~ '^[0-9]+$'))
   FOR UPDATE OF j, p;
  IF bound IS NOT TRUE THEN
    RAISE EXCEPTION 'The Meta publication binding is not valid' USING ERRCODE = '42501';
  END IF;
  IF p_state = 'ok' THEN
    IF jsonb_typeof(p_metrics) <> 'object' OR p_error <> '{}'::jsonb THEN
      RAISE EXCEPTION 'Invalid Meta metrics' USING ERRCODE = 'WS422';
    END IF;
    FOR k, v IN SELECT key, value FROM jsonb_each(p_metrics) LOOP
      IF NOT (k = ANY(metric_keys)) OR (v <> 'null'::jsonb AND
        (jsonb_typeof(v) <> 'number' OR v::text !~ '^(0|[1-9][0-9]*)$' OR v::text::numeric > 2147483647)) THEN
        RAISE EXCEPTION 'Invalid Meta metric: %', k USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM jsonb_each(p_metrics) e WHERE e.key = ANY(metric_keys) AND e.value <> 'null'::jsonb) THEN
      RAISE EXCEPTION 'An empty answer is no_data, not a metric snapshot' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.mos_metric_snapshots(publication_id, captured_at, source, views, reach,
      likes, comments, saves, shares, clicks, engagement, entered_by_user_id)
    VALUES (p_publication_id, p_read_at, 'meta',
      (p_metrics ->> 'views')::integer, (p_metrics ->> 'reach')::integer,
      (p_metrics ->> 'likes')::integer, (p_metrics ->> 'comments')::integer,
      (p_metrics ->> 'saves')::integer, (p_metrics ->> 'shares')::integer,
      (p_metrics ->> 'clicks')::integer, (p_metrics ->> 'engagement')::integer, NULL);
  ELSIF p_state = 'error' THEN
    IF error_kind IS NULL OR error_kind NOT IN ('expired', 'permission', 'rate_limit', 'story_viewers', 'unavailable')
      OR p_metrics <> '{}'::jsonb OR NULLIF(p_error ->> 'message', '') IS NULL
      OR char_length(p_error ->> 'message') > 500 OR char_length(p_error ->> 'code') > 40 THEN
      RAISE EXCEPTION 'Invalid Meta read error' USING ERRCODE = 'WS422';
    END IF;
  ELSIF p_metrics <> '{}'::jsonb OR p_error <> '{}'::jsonb THEN
    RAISE EXCEPTION 'A no_data read has no metrics or error' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.mos_publication_metric_reads(publication_id, read_state, read_at,
    error_kind, error_code, error_message)
  VALUES (p_publication_id, p_state, p_read_at,
    CASE WHEN p_state = 'error' THEN error_kind END,
    CASE WHEN p_state = 'error' THEN NULLIF(p_error ->> 'code', '') END,
    CASE WHEN p_state = 'error' THEN NULLIF(p_error ->> 'message', '') END)
  ON CONFLICT (publication_id) DO UPDATE SET read_state = EXCLUDED.read_state,
    read_at = EXCLUDED.read_at, error_kind = EXCLUDED.error_kind,
    error_code = EXCLUDED.error_code, error_message = EXCLUDED.error_message;
END $$;
REVOKE ALL ON FUNCTION public.app_meta_result_record(uuid, text, uuid, text, timestamptz, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_result_record(uuid, text, uuid, text, timestamptz, jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.app_social_results(p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE t date := coalesce(p_to, (now() AT TIME ZONE 'Asia/Riyadh')::date); f date := coalesce(p_from, t - 29);
BEGIN
  IF NOT app_private.has('marketing', 'performance.view') THEN
    RAISE EXCEPTION 'Permission required: results' USING ERRCODE = '42501';
  END IF;
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'Choose a period of up to 400 days' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_build_object('from', f, 'to', t, 'posts', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
        'publication_id', p.id, 'content_id', p.content_id, 'title', c.title, 'platform', p.platform, 'placement', p.placement,
        'published_at', p.published_at, 'external_url', p.external_url, 'views', m.views, 'engagement', m.engagement,
        'likes', m.likes, 'comments', m.comments, 'saves', m.saves, 'measured_at', m.captured_at,
        'reach', m.reach, 'shares', m.shares, 'clicks', m.clicks, 'source', m.source,
        'read_state', r.read_state, 'read_at', r.read_at,
        'read_error', CASE WHEN r.error_kind IS NULL THEN NULL ELSE jsonb_build_object(
          'kind', r.error_kind, 'code', r.error_code, 'message', r.error_message) END,
        'meta_in_house', EXISTS (
          SELECT 1 FROM public.app_instagram_jobs j
          JOIN public.app_social_connections sc
            ON sc.id::text = j.snapshot #>> '{destination,connection_id}'
           AND sc.platform = p.platform
           AND sc.account_kind = CASE p.platform WHEN 'instagram' THEN 'ig_account' ELSE 'page' END
           AND sc.external_id = j.snapshot #>> '{destination,external_id}'
           WHERE j.publication_id = p.id AND j.status = 'posted' AND j.provider_status = 'POSTED'
             AND p.platform IN ('instagram', 'facebook')
             AND j.snapshot ->> 'platform' = p.platform
             AND j.snapshot #>> '{destination,bundle_account_id}' = 'inhouse:' || sc.id::text
             AND j.provider_id ~ '^[0-9]+(_[0-9]+)?$'
        )) ORDER BY p.published_at DESC)
      FROM public.mos_publications p
      JOIN public.mos_content c ON c.id = p.content_id
      LEFT JOIN LATERAL (SELECT s.* FROM public.mos_metric_snapshots s WHERE s.publication_id = p.id ORDER BY s.captured_at DESC LIMIT 1) m ON true
      LEFT JOIN public.mos_publication_metric_reads r ON r.publication_id = p.id
     WHERE p.status = 'published' AND p.published_at IS NOT NULL
       AND (p.published_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN f AND t), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.app_social_results(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_results(date, date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
