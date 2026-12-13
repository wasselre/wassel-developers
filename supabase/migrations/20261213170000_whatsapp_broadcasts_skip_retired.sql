-- Official WhatsApp lines (13 Dec 2026): a retired client gets no broadcast and no later step of a flow.
-- Needs app_private.client_is_retired (20261213120000). Four functions, each from its newest text.
--
-- 1. whatsapp_audience leaves out a conversation whose linked client is retired, so the count, the price
--    estimate and the list frozen at scheduling follow.
-- 2. app_whatsapp_broadcast_claim skips a recipient whose client is retired when the broadcast is due, also
--    one waiting for a retry or left by a timer that died. Only due broadcasts: a client who is active again
--    before the send time still gets theirs. Three repairs in the same function:
--    * someone who opted out is never sent the retry of a message a timer that died had claimed: until now
--      only people still waiting were skipped;
--    * a broadcast with nobody left to send to finishes here: until now only a send finished one, so when its
--      last waiting people had opted out it stayed open for good;
--    * two timers never hang each other: claims take turns (the lock at the start). app_whatsapp_broadcast_cancel
--      takes the same lock, so a person cancelling and a timer claiming never hang each other either.
-- 3. app_whatsapp_flow_runs_due ends a retired client's due run instead of handing it out. The webhook's
--    lease (app_whatsapp_flow_run_lease) is unchanged: a retired client who writes is still answered, and a
--    run a person starts still sends its first step.
--
-- A person who can open the conversation but not the client's record: whatsapp_audience runs as the caller and
-- sees no client there, so it keeps the conversation and the count they see says nothing about the client. The
-- claim runs as the owner and checks the client itself, so that person still cannot send to a retired one.
-- Nobody is given new access to clients or to client_is_retired.
-- Two indirect signs remain for that person: the price estimate, which already counts as the owner, leaves the
-- retired client out; and afterwards the recipient's row and the ended flow run (last_error) give the reason,
-- through the API, not on the broadcast screen.
--
-- A conversation with no linked client, or a link that is not a client's id, cannot be recognised as
-- retired: it is treated as before.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The client a conversation is linked to is retired. The link is an id, or a list or object holding one; anything
-- else is no client. For the two timer functions below, which run as the owner; nobody else may call it.
CREATE OR REPLACE FUNCTION app_private.whatsapp_chat_client_retired(p_chat_record uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT app_private.client_is_retired(app_private.lz_uuid(app_private.sales_id(r.data->'client_link')))
                     FROM public.records r WHERE r.id = p_chat_record), false)
$$;
REVOKE ALL ON FUNCTION app_private.whatsapp_chat_client_retired(uuid) FROM PUBLIC, anon, authenticated;

-- As 20261112700700, plus the retired line; the link may now also be a list, for the name too.
CREATE OR REPLACE FUNCTION app_private.whatsapp_audience(p_audience jsonb)
RETURNS TABLE (chat_record_id uuid, chat_wid text, name text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH a AS (
    SELECT coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'include_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS inc,
           coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_audience->'exclude_tags', '[]'::jsonb))::uuid), '{}'::uuid[]) AS exc,
           nullif(p_audience->>'wrote_within_days', '')::integer AS days
  )
  SELECT r.id, r.data->>'wid', nullif(btrim(coalesce(cl.data->>'client_name', '')), '')
    FROM a
    JOIN public.records r ON r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
    -- What app_private.sales_id reads, written out: it cannot be inlined, and this runs for every conversation.
    CROSS JOIN LATERAL (SELECT CASE jsonb_typeof(r.data->'client_link') WHEN 'array' THEN r.data->'client_link'->>0
      WHEN 'object' THEN coalesce(r.data->'client_link'->>'user_id', r.data->'client_link'->>'id') ELSE r.data->>'client_link' END AS id) link
    LEFT JOIN public.records cl ON cl.id = CASE WHEN link.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN link.id::uuid END
   WHERE (r.data->>'wid' ~ '^[1-9][0-9]{6,14}@c\.us$' OR r.data->>'wid' ~ '^bsuid:[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$')
     AND (cardinality(a.inc) > 0 OR a.days IS NOT NULL)
     AND (cardinality(a.inc) = 0 OR EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.inc)))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_chat_tags t WHERE t.chat_record_id = r.id AND t.tag_id = ANY (a.exc))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.data->>'wid')
     -- Retired, as client_is_retired says it, on the client row the caller may already read.
     AND cl.data->>'is_retired' IS DISTINCT FROM 'true'
     AND (a.days IS NULL OR EXISTS (SELECT 1 FROM public.chat_messages m
            WHERE m.chat_wid = r.data->>'wid' AND m.flow = 'in' AND m.date >= now() - make_interval(days => a.days)))
$$;

-- As 20261103210200, plus the lock, the skips of the next share, the check of the rows taken and the finish at the end.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_claim(p_limit integer) RETURNS TABLE (
  broadcast_id uuid, chat_wid text, name text, session_name text, template_name text, template_language text, params jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- One claim at a time, held only until this call ends, never while messages are sent. Changing a recipient's
  -- status makes the billing trigger lock their broadcast. With two broadcasts due at the same minute and two
  -- timers, each could hold one broadcast and wait for the other, and the trigger goes on after each refusal,
  -- person by person: both hung for up to a minute and a half.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-broadcast-claim', 0));
  UPDATE public.app_whatsapp_broadcast_recipients r SET status = 'skipped', error = '{"reason":"opted_out"}'::jsonb, updated_at = now()
   WHERE r.status = 'pending' AND EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = r.chat_wid);
  -- Only the next share is checked, not everyone waiting. It repeats until a share holds nobody to skip, so a
  -- run of them never makes this answer empty while others wait: the server stops at an empty one. The line
  -- above takes the opted out who wait; here also those a timer that died left in sending.
  LOOP
    WITH next AS (
      SELECT r.broadcast_id, r.chat_wid, r.chat_record_id FROM public.app_whatsapp_broadcast_recipients r
        JOIN public.app_whatsapp_broadcasts b ON b.id = r.broadcast_id
       WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now()
         AND (r.status = 'pending' OR (r.status = 'sending' AND r.message_id IS NULL AND r.claimed_at < now() - interval '10 minutes'))
       ORDER BY b.scheduled_at, r.chat_wid
       LIMIT greatest(1, least(p_limit, 500))
       FOR UPDATE OF r SKIP LOCKED
    ), checked AS MATERIALIZED (
      SELECT next.broadcast_id, next.chat_wid,
             CASE WHEN EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = next.chat_wid) THEN 'opted_out'
                  WHEN app_private.whatsapp_chat_client_retired(next.chat_record_id) THEN 'client_retired' END AS reason
        FROM next
    )
    UPDATE public.app_whatsapp_broadcast_recipients r SET status = 'skipped', error = jsonb_build_object('reason', checked.reason), updated_at = now()
      FROM checked WHERE checked.reason IS NOT NULL AND r.broadcast_id = checked.broadcast_id AND r.chat_wid = checked.chat_wid;
    EXIT WHEN NOT FOUND;
  END LOOP;
  RETURN QUERY
  WITH due AS (
    SELECT r.broadcast_id, r.chat_wid, r.chat_record_id FROM public.app_whatsapp_broadcast_recipients r
      JOIN public.app_whatsapp_broadcasts b ON b.id = r.broadcast_id
     WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now()
       AND (r.status = 'pending' OR (r.status = 'sending' AND r.message_id IS NULL AND r.claimed_at < now() - interval '10 minutes'))
     ORDER BY b.scheduled_at, r.chat_wid
     LIMIT greatest(1, least(p_limit, 500))
     FOR UPDATE OF r SKIP LOCKED
  ), checked AS MATERIALIZED (
    -- Asked again of the rows really taken: another timer may have let go of some since the last round.
    SELECT due.broadcast_id, due.chat_wid FROM due
     WHERE NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = due.chat_wid)
       AND NOT app_private.whatsapp_chat_client_retired(due.chat_record_id)
  ), claimed AS (
    UPDATE public.app_whatsapp_broadcast_recipients r SET status = 'sending', claimed_at = now(), updated_at = now()
      FROM checked WHERE r.broadcast_id = checked.broadcast_id AND r.chat_wid = checked.chat_wid
    RETURNING r.broadcast_id, r.chat_wid, r.name
  )
  SELECT c.broadcast_id, c.chat_wid, c.name, b.session_name, b.template_name, b.template_language, b.params
    FROM claimed c JOIN public.app_whatsapp_broadcasts b ON b.id = c.broadcast_id;
  UPDATE public.app_whatsapp_broadcasts b SET status = 'sending', updated_at = now()
   WHERE b.status = 'scheduled' AND EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status = 'sending');
  -- Nobody left: its last waiting people were skipped, so no send will finish it. One that is locked now
  -- (a person cancelling it, a send finishing it) is left to them or to the next minute.
  UPDATE public.app_whatsapp_broadcasts b SET status = 'done', finished_at = now(), updated_at = now()
   WHERE b.id IN (
     SELECT x.id FROM public.app_whatsapp_broadcasts x
      WHERE x.status IN ('scheduled', 'sending') AND x.scheduled_at <= now()
        AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = x.id AND r.status IN ('pending', 'sending'))
      FOR UPDATE OF x SKIP LOCKED);
END $$;

-- As 20261103210200, plus the lock.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_whatsapp_broadcasts;
BEGIN
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = '42501'; END IF;
  -- The claim's own lock: a claim holds its recipients and then wants their broadcast, this holds the broadcast
  -- and then wants its recipients. After the permission check, so nobody without the right can hold up the timer.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-broadcast-claim', 0));
  UPDATE public.app_whatsapp_broadcasts SET status = 'cancelled', finished_at = now(), version = version + 1, updated_at = now()
   WHERE id = p_id AND status IN ('draft', 'scheduled', 'sending') RETURNING * INTO b;
  IF NOT FOUND THEN RAISE EXCEPTION 'This broadcast has already finished'; END IF;
  UPDATE public.app_whatsapp_broadcast_recipients SET status = 'skipped', error = '{"reason":"cancelled"}'::jsonb, updated_at = now()
   WHERE broadcast_id = p_id AND status = 'pending';
  RETURN to_jsonb(b);
END $$;

-- As 20261103210200, but a retired client's due run ends here and is not handed out.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_runs_due(p_limit integer) RETURNS TABLE (id uuid, lease_token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH due AS (
    SELECT r.id, r.chat_record_id FROM public.app_whatsapp_flow_runs r
     WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND r.wake_at <= now()
       AND (r.lease_until IS NULL OR r.lease_until < now())
     ORDER BY r.wake_at LIMIT greatest(1, least(p_limit, 200))
     FOR UPDATE SKIP LOCKED
  ), checked AS MATERIALIZED (
    SELECT due.id, app_private.whatsapp_chat_client_retired(due.chat_record_id) AS retired FROM due
  ), ended AS (
    UPDATE public.app_whatsapp_flow_runs r SET status = 'stopped', last_error = 'client_retired', ended_at = now(), updated_at = now(),
           wake_at = NULL, lease_until = NULL, lease_token = NULL
      FROM checked WHERE r.id = checked.id AND checked.retired
  )
  UPDATE public.app_whatsapp_flow_runs r SET lease_until = now() + interval '2 minutes', lease_token = gen_random_uuid()
    FROM checked WHERE r.id = checked.id AND NOT checked.retired
  RETURNING r.id, r.lease_token;
$$;

COMMIT;
