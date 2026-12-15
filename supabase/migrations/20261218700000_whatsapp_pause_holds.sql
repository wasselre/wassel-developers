-- WhatsApp workspace, lines: pausing an official line holds its work instead of losing it (owner rule 15 Dec 2026:
-- a full product, nothing deferred; docs/whatsapp/workspace.md "Pausing a line").
-- Pausing is Wassel's own switch: Meta keeps the number and keeps delivering customers' messages to the webhook,
-- which now files them in the chats (api/webhook/whatsapp-cloud.ts). While the line is paused or not yet checked:
--   * a broadcast's waiting recipients stay waiting, neither taken nor failed, and are sent once the line is active;
--   * a flow run keeps its place; a customer's answer to it is kept in `held_input` and taken first on resuming;
--   * the official lines' timer does not wake for either.
-- A line whose connection row is gone holds nothing: its work is taken and fails as before. Backward compatible
-- (one nullable column; functions keep their signatures and grants), replayable, no company data.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_flow_runs ADD COLUMN IF NOT EXISTS held_input jsonb
  CHECK (held_input IS NULL OR (jsonb_typeof(held_input) = 'object' AND pg_column_size(held_input) < 8192));

-- Paused or not yet checked: a connection that exists and does not take messages. Read by the timer and the claims.
CREATE OR REPLACE FUNCTION app_private.whatsapp_line_held(p_session text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_session AND c.inbound_enabled IS NOT TRUE)
$$;
REVOKE ALL ON FUNCTION app_private.whatsapp_line_held(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_line_held(text) TO service_role;

-- The official lines that hold their work now, for the broadcasts page to say why a broadcast waits. Names only;
-- for the people who see official lines or broadcasts (the same keys as app_whatsapp_cloud_lines' read policies).
CREATE OR REPLACE FUNCTION public.app_whatsapp_held_lines() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.session_name FROM public.app_whatsapp_cloud_lines l
   WHERE app_private.whatsapp_line_held(l.session_name)
     AND (app_private.whatsapp_lines_access() OR app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send'))
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_held_lines() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_held_lines() TO authenticated, service_role;

-- As 20261213170000, plus: a held line's broadcasts wait.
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
       WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now() AND NOT app_private.whatsapp_line_held(b.session_name)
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
     WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now() AND NOT app_private.whatsapp_line_held(b.session_name)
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


-- As 20261103210200, plus: a recipient handed back to wait on a broadcast stopped meanwhile is skipped, never left
-- waiting on a stopped broadcast (review M4).
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_sent(p_broadcast uuid, p_chat_wid text, p_message_id text, p_error jsonb, p_retry boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_stopped boolean;
BEGIN
  SELECT b.status = 'cancelled' INTO v_stopped FROM public.app_whatsapp_broadcasts b WHERE b.id = p_broadcast;
  UPDATE public.app_whatsapp_broadcast_recipients
     SET status = CASE WHEN p_message_id IS NOT NULL THEN 'sent' WHEN p_retry AND coalesce(v_stopped, false) THEN 'skipped' WHEN p_retry THEN 'pending' ELSE 'failed' END,
         message_id = p_message_id,
         error = CASE WHEN p_message_id IS NULL AND p_retry AND coalesce(v_stopped, false) THEN '{"reason":"broadcast_stopped"}'::jsonb ELSE p_error END,
         sent_at = CASE WHEN p_message_id IS NOT NULL THEN now() END,
         claimed_at = CASE WHEN p_retry THEN NULL ELSE claimed_at END, updated_at = now()
   WHERE broadcast_id = p_broadcast AND chat_wid = p_chat_wid AND status = 'sending';
  UPDATE public.app_whatsapp_broadcasts b SET status = 'done', finished_at = now(), updated_at = now()
   WHERE b.id = p_broadcast AND b.status = 'sending'
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status IN ('pending', 'sending'));
END $$;

-- As 20261214100100, plus: a held line's runs wait, and a run with a kept answer is due once its line is active.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_runs_due(p_limit integer) RETURNS TABLE (id uuid, lease_token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH due AS (
    SELECT r.id, r.chat_record_id, r.chat_wid, r.started_at FROM public.app_whatsapp_flow_runs r
     WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND (r.wake_at <= now() OR r.held_input IS NOT NULL)
       AND NOT app_private.whatsapp_line_held(r.session_name)
       AND (r.lease_until IS NULL OR r.lease_until < now())
     ORDER BY r.wake_at NULLS FIRST LIMIT greatest(1, least(p_limit, 200))
     FOR UPDATE SKIP LOCKED
  ), checked AS MATERIALIZED (
    SELECT due.id, CASE WHEN EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = due.chat_wid AND o.opted_out_at >= due.started_at) THEN 'opted_out'
                        WHEN app_private.whatsapp_chat_client_retired(due.chat_record_id) THEN 'client_retired' END AS reason FROM due
  ), ended AS (
    UPDATE public.app_whatsapp_flow_runs r SET status = 'stopped', last_error = checked.reason, ended_at = now(), updated_at = now(),
           wake_at = NULL, lease_until = NULL, lease_token = NULL
      FROM checked WHERE r.id = checked.id AND checked.reason IS NOT NULL
  )
  UPDATE public.app_whatsapp_flow_runs r SET lease_until = now() + interval '2 minutes', lease_token = gen_random_uuid()
    FROM checked WHERE r.id = checked.id AND checked.reason IS NULL
  RETURNING r.id, r.lease_token;
$$;


-- As 20261218500000, plus: nothing on a held line wakes the timer.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app_private.module_on('whatsapp_official') AND (
    EXISTS (SELECT 1 FROM public.app_whatsapp_flow_runs r WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer')
              AND (r.wake_at <= now() OR r.held_input IS NOT NULL) AND NOT app_private.whatsapp_line_held(r.session_name))
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now()
              AND NOT app_private.whatsapp_line_held(b.session_name))
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_templates t WHERE t.status IN ('PENDING', 'IN_APPEAL') AND t.synced_at < now() - interval '10 minutes')
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_health_due()))
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
