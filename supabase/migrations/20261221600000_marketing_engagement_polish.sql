-- Marketing «التفاعل», polish (docs/marketing/engagement.md): the number a person gave is taken only from that person's
-- own words, matched by the platform's id rather than the display name (two people can share a name), and a reply by
-- someone else no longer renames the thread's person; the timer keeps
-- its last poll's counts per platform, so the settings screen can say how many posts no connected account matched.
-- Additive: one column on items, one on the timer's state; app_mkt_eng_ingest, mkt_eng_phone_hint (20261220700000) and
-- app_mkt_eng_tick_note (20261221500000) replaced, otherwise unchanged (CREATE OR REPLACE keeps their grants).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_mkt_eng_items ADD COLUMN IF NOT EXISTS author_external_id text;

CREATE OR REPLACE FUNCTION public.app_mkt_eng_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE conn public.app_social_connections; pub public.mos_publications; content public.mos_content; t public.app_mkt_eng_threads;
  it jsonb; existing public.app_mkt_eng_items; added uuid[] := '{}'; new_id uuid; dir text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  IF nullif(p->>'connection_id', '') IS NOT NULL THEN
    SELECT * INTO conn FROM public.app_social_connections WHERE id = (p->>'connection_id')::uuid;
  END IF;
  IF nullif(p->>'post_external_id', '') IS NOT NULL THEN
    SELECT * INTO pub FROM public.mos_publications x
     WHERE x.external_id = p->>'post_external_id' AND x.status = 'published' ORDER BY x.published_at DESC NULLS LAST LIMIT 1;
    IF pub.id IS NOT NULL THEN SELECT * INTO content FROM public.mos_content WHERE id = pub.content_id; END IF;
  END IF;

  INSERT INTO public.app_mkt_eng_threads(platform, kind, connection_id, external_thread_id, post_external_id, post_url, post_excerpt,
      publication_id, content_id, campaign_id, project_id, person_external_id, person_name, person_handle,
      mkt_client_id, mkt_identity_id, last_item_at)
  VALUES (p->>'platform', p->>'kind', conn.id, p->>'external_thread_id', nullif(p->>'post_external_id', ''),
      coalesce(nullif(p->>'post_url', ''), pub.external_url), coalesce(nullif(left(p->>'post_excerpt', 500), ''), left(pub.caption, 500)),
      pub.id, content.id, coalesce(content.campaign_id, pub.campaign_id), content.project_id,
      nullif(p->>'person_external_id', ''), nullif(left(p->>'person_name', 200), ''), nullif(left(p->>'person_handle', 200), ''),
      coalesce(conn.mkt_client_id, content.mkt_client_id, app_private.mkt_default_client()),
      CASE WHEN conn.id IS NOT NULL THEN conn.mkt_identity_id WHEN content.id IS NOT NULL THEN content.mkt_identity_id ELSE app_private.mkt_default_identity() END,
      now())
  ON CONFLICT (platform, kind, external_thread_id) DO UPDATE SET
      connection_id = coalesce(app_mkt_eng_threads.connection_id, EXCLUDED.connection_id),
      -- The thread's person is set once, by the author of its first comment; a later event renames them only when it
      -- comes from that same person (a reply by someone else never takes their place).
      person_name = CASE WHEN app_mkt_eng_threads.person_external_id IS NULL OR app_mkt_eng_threads.person_external_id = EXCLUDED.person_external_id
                         THEN coalesce(EXCLUDED.person_name, app_mkt_eng_threads.person_name) ELSE app_mkt_eng_threads.person_name END,
      person_handle = CASE WHEN app_mkt_eng_threads.person_external_id IS NULL OR app_mkt_eng_threads.person_external_id = EXCLUDED.person_external_id
                           THEN coalesce(EXCLUDED.person_handle, app_mkt_eng_threads.person_handle) ELSE app_mkt_eng_threads.person_handle END,
      person_external_id = coalesce(app_mkt_eng_threads.person_external_id, EXCLUDED.person_external_id),
      post_url = coalesce(app_mkt_eng_threads.post_url, EXCLUDED.post_url),
      post_excerpt = coalesce(app_mkt_eng_threads.post_excerpt, EXCLUDED.post_excerpt)
  RETURNING * INTO t;

  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) LOOP
    new_id := NULL;
    CONTINUE WHEN nullif(it->>'external_id', '') IS NULL;
    dir := CASE WHEN it->>'direction' = 'out' THEN 'out' ELSE 'in' END;
    SELECT * INTO existing FROM public.app_mkt_eng_items WHERE thread_id = t.id AND external_id = it->>'external_id';
    IF FOUND THEN
      UPDATE public.app_mkt_eng_items SET
        body = CASE WHEN it ? 'body' THEN left(coalesce(it->>'body', ''), 8000) ELSE body END,
        removed = coalesce((it->>'removed')::boolean, removed), hidden = coalesce((it->>'hidden')::boolean, hidden),
        author_external_id = coalesce(author_external_id, nullif(left(it->>'author_external_id', 200), '')),
        -- New words are a new opinion: an AI reading of the old words is dropped; a person's stays.
        sentiment = CASE WHEN it ? 'body' AND it->>'body' IS DISTINCT FROM body AND read_by = 'ai' THEN NULL ELSE sentiment END,
        read_by = CASE WHEN it ? 'body' AND it->>'body' IS DISTINCT FROM body AND read_by = 'ai' THEN NULL ELSE read_by END,
        read_at = CASE WHEN it ? 'body' AND it->>'body' IS DISTINCT FROM body AND read_by = 'ai' THEN NULL ELSE read_at END
       WHERE id = existing.id;
      CONTINUE;
    END IF;
    -- Our own reply coming back from the platform: the queued or sent item takes its id instead of a second copy.
    IF dir = 'out' THEN
      UPDATE public.app_mkt_eng_items SET external_id = it->>'external_id', send_state = 'sent', send_error = NULL
       WHERE id = (SELECT x.id FROM public.app_mkt_eng_items x WHERE x.thread_id = t.id AND x.direction = 'out' AND x.external_id IS NULL
                     AND x.send_state IN ('queued', 'unclear', 'sent') AND btrim(x.body) = btrim(coalesce(it->>'body', ''))
                   ORDER BY x.created_at LIMIT 1)
      RETURNING id INTO new_id;
      CONTINUE WHEN new_id IS NOT NULL;
    END IF;
    INSERT INTO public.app_mkt_eng_items(thread_id, external_id, parent_external_id, direction, body, author_name, author_external_id, sent_at, send_state, removed, hidden)
    VALUES (t.id, it->>'external_id', nullif(it->>'parent_external_id', ''), dir, left(coalesce(it->>'body', ''), 8000),
            nullif(left(it->>'author_name', 200), ''), nullif(left(it->>'author_external_id', 200), ''), coalesce(nullif(it->>'sent_at', '')::timestamptz, now()),
            CASE WHEN dir = 'in' THEN 'received' ELSE 'sent' END,
            coalesce((it->>'removed')::boolean, false), coalesce((it->>'hidden')::boolean, false))
    RETURNING id INTO new_id;
    IF dir = 'in' THEN added := added || new_id; END IF;
  END LOOP;

  PERFORM app_private.mkt_eng_thread_refresh(t.id);
  -- A person who writes again opens a finished conversation.
  IF cardinality(added) > 0 THEN
    UPDATE public.app_mkt_eng_threads SET status = 'open', done_at = NULL, done_by = NULL WHERE id = t.id AND status = 'done';
  END IF;
  RETURN jsonb_build_object('thread_id', t.id, 'added', to_jsonb(added), 'client_id', t.mkt_client_id);
END $$;

CREATE OR REPLACE FUNCTION app_private.mkt_eng_phone_hint(p_thread uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT public.ksa_phone_canon(m[1])
    FROM public.app_mkt_eng_items i,
         LATERAL regexp_match(translate(i.body, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
                              '((?:\+?966|00966|0)?5[0-9][ -]?[0-9]{3}[ -]?[0-9]{4})') m
   WHERE i.thread_id = p_thread AND i.direction = 'in' AND NOT i.removed AND m IS NOT NULL
     AND (SELECT CASE
                   -- Both sides known by the platform's id: only the person's own words.
                   WHEN i.author_external_id IS NOT NULL AND t.person_external_id IS NOT NULL THEN i.author_external_id = t.person_external_id
                   -- Older items without the id keep the name rule.
                   ELSE i.author_name IS NULL OR i.author_name = t.person_name END
            FROM public.app_mkt_eng_threads t WHERE t.id = p_thread)
   ORDER BY i.sent_at, i.created_at LIMIT 1
$$;

ALTER TABLE public.app_mkt_eng_tick_state ADD COLUMN IF NOT EXISTS last_sync jsonb;

-- p.last_sync: per platform {posts, threads, added, failed, no_account} from the poll the note reports.
CREATE OR REPLACE FUNCTION public.app_mkt_eng_tick_note(p jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_mkt_eng_tick_state SET
    running_until = NULL,
    ticked_at = now(),
    answered_on_at = CASE WHEN coalesce((p->>'switch_on')::boolean, false) THEN now() ELSE answered_on_at END,
    synced_at = CASE WHEN coalesce((p->>'synced')::boolean, false) THEN now() ELSE synced_at END,
    last_sync = CASE WHEN coalesce((p->>'synced')::boolean, false) AND jsonb_typeof(p->'last_sync') = 'object' THEN p->'last_sync' ELSE last_sync END,
    sync_on_until = CASE WHEN coalesce((p->>'sync_on_seconds')::int, 0) > 0
                         THEN now() + make_interval(secs => least((p->>'sync_on_seconds')::int, 3600)) ELSE NULL END,
    read_rest_until = CASE WHEN coalesce((p->>'read_rest_seconds')::int, 0) > 0
                           THEN now() + make_interval(secs => least((p->>'read_rest_seconds')::int, 3600)) ELSE NULL END
  WHERE id
$$;

-- The last poll's counts, for the settings screen (who may see the section).
CREATE FUNCTION public.app_mkt_eng_sync_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.has('marketing', 'engagement.analysis') THEN PERFORM app_private.mkt_require('engagement.view'); END IF;
  RETURN coalesce((SELECT jsonb_build_object('synced_at', synced_at, 'platforms', coalesce(last_sync, '{}'::jsonb))
                     FROM public.app_mkt_eng_tick_state WHERE id), jsonb_build_object('synced_at', NULL, 'platforms', '{}'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.app_mkt_eng_sync_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_eng_sync_status() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
