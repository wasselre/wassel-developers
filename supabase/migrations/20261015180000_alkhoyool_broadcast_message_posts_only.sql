-- Broadcast posts are message broadcasts only (2026-10-15, after the first
-- live run). The team's actions-only broadcast «تحديث اوقات الاستهداف»
-- (14 October, 1,959 contacts, sets fields) targeted ten broadcast tags and was
-- taken as a ManyChat broadcast of each: its "sent" list would have marked
-- clients as sent a message they never got. Message broadcasts report delivery
-- (a number); actions-only ones report none ("n/a" in ManyChat).
BEGIN;

CREATE OR REPLACE FUNCTION public.alk_broadcast_posts_found(p_broadcasts uuid[], p_posts jsonb) RETURNS integer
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
     WHERE x->>'post_id' ~ '^[0-9]{1,18}$' AND x->>'timestamp' ~ '^[0-9]{1,12}$' AND jsonb_typeof(x->'tags') = 'array'
       -- Only broadcasts that send a message: ManyChat reports delivery for them (a number, 0 at first);
       -- an actions-only broadcast (setting fields or tags) has none and is not this broadcast's message.
       AND jsonb_typeof(x->'stats'->'delivered') = 'number'),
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

-- The wrong matches and anything read for them.
DELETE FROM public.alk_broadcast_posts WHERE jsonb_typeof(stats->'delivered') IS DISTINCT FROM 'number';

COMMIT;
