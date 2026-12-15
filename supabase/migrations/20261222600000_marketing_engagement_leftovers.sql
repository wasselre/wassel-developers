-- Marketing «التفاعل», leftovers (docs/marketing/engagement.md): a reply or hide that did not go through keeps a fixed
-- reason, never the platform's or the server's own text (that stays in the server log), and threads saved before
-- 20261221600000 whose person was taken from a reply by someone else name the first comment's author again.
-- app_mkt_eng_send_result and app_mkt_eng_hide_result (20261220700000) replaced: only the stored reason changes
-- (CREATE OR REPLACE keeps their service-only grants). The rest is a one-time repair of existing rows.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The reasons a reply or hide may keep. Anything else is stored as 'failed'.
CREATE OR REPLACE FUNCTION app_private.mkt_eng_reason(p_error text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_error IS NULL THEN NULL
              WHEN p_error IN ('switched_off', 'not_connected', 'reconnect', 'refused', 'no_answer', 'failed') THEN p_error
              ELSE 'failed' END
$$;
REVOKE ALL ON FUNCTION app_private.mkt_eng_reason(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_mkt_eng_send_result(p_item uuid, p_state text, p_external_id text, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE th uuid;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  IF p_state NOT IN ('sent', 'failed', 'unclear') THEN RAISE EXCEPTION 'mkt_eng_state: Unknown state' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_mkt_eng_items SET send_state = p_state, external_id = coalesce(nullif(p_external_id, ''), external_id),
         -- An unclear send keeps no_answer unless it was given another fixed reason.
         send_error = CASE WHEN p_state = 'sent' THEN NULL
                           WHEN p_state = 'unclear' AND app_private.mkt_eng_reason(p_error) IS DISTINCT FROM p_error THEN 'no_answer'
                           ELSE coalesce(app_private.mkt_eng_reason(p_error), 'failed') END,
         sent_at = CASE WHEN p_state = 'sent' THEN now() ELSE sent_at END
   WHERE id = p_item AND direction = 'out' RETURNING thread_id INTO th;
  IF th IS NOT NULL THEN PERFORM app_private.mkt_eng_thread_refresh(th); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_mkt_eng_hide_result(p_item uuid, p_hidden boolean, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'service_only' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_mkt_eng_items SET
    hidden = CASE WHEN p_error IS NULL THEN p_hidden ELSE hidden END,
    hide_state = CASE WHEN p_error IS NULL THEN NULL ELSE 'failed' END, hide_error = app_private.mkt_eng_reason(p_error)
   WHERE id = p_item;
END $$;

-- Repair 1: reasons already stored as free text. A platform's own text was a refusal; an unclear send had no answer.
UPDATE public.app_mkt_eng_items SET send_error = CASE
         WHEN send_state = 'unclear' THEN 'no_answer'
         WHEN send_error = 'Switched off' THEN 'switched_off' WHEN send_error = 'The account is no longer connected' THEN 'not_connected'
         WHEN send_error LIKE 'RefreshConnectionError%' OR send_error ILIKE '%reconnect%' THEN 'reconnect'
         ELSE 'refused' END
 WHERE send_error IS NOT NULL AND (send_error IS DISTINCT FROM app_private.mkt_eng_reason(send_error) OR (send_state = 'unclear' AND send_error <> 'no_answer'));
UPDATE public.app_mkt_eng_items SET hide_error = CASE hide_error
         WHEN 'Switched off' THEN 'switched_off' WHEN 'The account is no longer connected' THEN 'not_connected'
         WHEN 'No clear answer' THEN 'no_answer' ELSE 'refused' END
 WHERE hide_error IS NOT NULL AND hide_error IS DISTINCT FROM app_private.mkt_eng_reason(hide_error);

-- Repair 2: a comment thread's person is the author of its first comment (the item whose id is the thread's).
-- Where that item carries the author's id and it differs, the person becomes that author.
UPDATE public.app_mkt_eng_threads t SET person_external_id = top.author_external_id, person_name = top.author_name,
       person_handle = CASE WHEN t.platform = 'instagram' THEN top.author_name END
  FROM public.app_mkt_eng_items top
 WHERE t.kind = 'comment' AND top.thread_id = t.id AND top.external_id = t.external_thread_id AND top.direction = 'in'
   AND top.author_external_id IS NOT NULL AND t.person_external_id IS DISTINCT FROM top.author_external_id;
-- Where it was saved before items carried an id and its name differs, the stored id may be a replier's: keep the first
-- comment's name and forget the id, so the phone hint falls back to the name rule and the next event of that thread
-- that names the person sets it again.
UPDATE public.app_mkt_eng_threads t SET person_external_id = NULL, person_name = top.author_name,
       person_handle = CASE WHEN t.platform = 'instagram' THEN top.author_name END
  FROM public.app_mkt_eng_items top
 WHERE t.kind = 'comment' AND top.thread_id = t.id AND top.external_id = t.external_thread_id AND top.direction = 'in'
   AND top.author_external_id IS NULL AND top.author_name IS NOT NULL AND t.person_name IS DISTINCT FROM top.author_name;
-- A thread whose first comment is ours, or was never stored, took its person from a reply (only a reply event could
-- name one): it names no person, as such a thread does today.
UPDATE public.app_mkt_eng_threads t SET person_external_id = NULL, person_name = NULL, person_handle = NULL
 WHERE t.kind = 'comment' AND (t.person_external_id IS NOT NULL OR t.person_name IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM public.app_mkt_eng_items top
                    WHERE top.thread_id = t.id AND top.external_id = t.external_thread_id AND top.direction = 'in');

COMMIT;
