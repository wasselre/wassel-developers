-- WhatsApp (14 Dec 2026): a customer's stop ends every automatic message, on every chat of that customer, whoever
-- has the chat and whether or not the assistant is on. Until now only the assistant or an official line wrote a
-- stop down, and a flow already running went on after it. Needs app_whatsapp_opt_backs,
-- app_private.wa_client_chats and app_private.wa_stop_lock (20261214100000).
--
-- 1. app_wa_opt_out_file: the server files a stop word in one step, for all the client's chats, as the assistant
--    does and as the way back undoes. A second stop renews the time, a stop older than the customer's last "start"
--    is ignored, and the answer says whether to confirm it.
-- 2. One confirmation per stop, in the chat they wrote in, whoever asks for it first (confirmation_ref).
-- 3. A trigger on the stop list ends the live flow runs that started before the stop, whichever path wrote it: a
--    stop word, the assistant, or a person. A flow the customer starts after it runs on.
-- 4. app_whatsapp_flow_runs_due ends such a run too, instead of handing it out.
--
-- Lock order, the same everywhere: 1 the chat's app-wa-agent lock, 2 app_wa_agent_conversations, 3
-- app_private.wa_stop_lock and then the rows of app_whatsapp_opt_outs by chat_wid, 4 app_whatsapp_flow_runs by id.
-- Here 3 then 4, never 1 or 2. The timer takes 4 only and reads the stop list without locking it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The confirmation of this stop: 'optout:<message id>' sent or being sent, 'failed:<message id>' not sent, '' none
-- due (the customer was already stopped), NULL nobody asked yet. Stops from before this release count as confirmed.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.app_whatsapp_opt_outs'::regclass AND attname = 'confirmation_ref' AND NOT attisdropped) THEN
    ALTER TABLE public.app_whatsapp_opt_outs ADD COLUMN confirmation_ref text CHECK (length(confirmation_ref) <= 400), ADD COLUMN confirmation_at timestamptz;
    UPDATE public.app_whatsapp_opt_outs SET confirmation_ref = '';
  END IF;
END $$;

-- A stop renewed is a customer who was already stopped: nothing to confirm, unless the last confirmation failed.
CREATE OR REPLACE FUNCTION app_private.whatsapp_stop_renewed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.opted_out_at > OLD.opted_out_at THEN NEW.confirmation_ref := coalesce(NEW.confirmation_ref, ''); END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.whatsapp_stop_renewed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS app_whatsapp_stop_renewed ON public.app_whatsapp_opt_outs;
CREATE TRIGGER app_whatsapp_stop_renewed BEFORE UPDATE OF opted_out_at ON public.app_whatsapp_opt_outs
FOR EACH ROW EXECUTE FUNCTION app_private.whatsapp_stop_renewed();

-- Ends the stopped chats' live runs from before the stop. Once per statement, so the runs of all its chats are
-- taken together, by id, after all its rows. A failure here fails the stop, which is then tried again.
CREATE OR REPLACE FUNCTION app_private.whatsapp_stop_ends_flows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  WITH live AS (
    SELECT r.id FROM public.app_whatsapp_flow_runs r
     WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer')
       AND EXISTS (SELECT 1 FROM stopped s WHERE s.chat_wid = r.chat_wid AND r.started_at <= s.opted_out_at)
     ORDER BY r.id FOR UPDATE
  )
  UPDATE public.app_whatsapp_flow_runs r SET status = 'stopped', last_error = 'opted_out', ended_at = now(), updated_at = now(),
         wake_at = NULL, lease_until = NULL, lease_token = NULL
    FROM live WHERE r.id = live.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.whatsapp_stop_ends_flows() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS app_whatsapp_stop_ends_flows ON public.app_whatsapp_opt_outs;
CREATE TRIGGER app_whatsapp_stop_ends_flows AFTER INSERT ON public.app_whatsapp_opt_outs
REFERENCING NEW TABLE AS stopped FOR EACH STATEMENT EXECUTE FUNCTION app_private.whatsapp_stop_ends_flows();
DROP TRIGGER IF EXISTS app_whatsapp_stop_again_ends_flows ON public.app_whatsapp_opt_outs;
CREATE TRIGGER app_whatsapp_stop_again_ends_flows AFTER UPDATE ON public.app_whatsapp_opt_outs
REFERENCING NEW TABLE AS stopped FOR EACH STATEMENT EXECUTE FUNCTION app_private.whatsapp_stop_ends_flows();

-- A stop word, at the time the customer sent it (never later than now, so a clock running ahead cannot make a
-- stop nobody can undo). {"stopped": the chat they wrote in is stopped, "confirm": tell them, this once}.
CREATE OR REPLACE FUNCTION public.app_wa_opt_out_file(p_chat_wid text, p_chat_record uuid, p_message_id text, p_at timestamptz, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_at timestamptz := least(coalesce(p_at, now()), now()); v_ref text := left('optout:' || p_message_id, 400); v_chats text[]; v_confirm boolean;
BEGIN
  SELECT array_agg(w.chat ORDER BY w.chat) INTO v_chats FROM (SELECT p_chat_wid AS chat UNION SELECT c FROM app_private.wa_client_chats(p_chat_wid) c) w;
  -- A "start" or another stop of these chats being saved now finishes first, also when there is no row yet, and
  -- the next statement sees it.
  PERFORM app_private.wa_stop_lock(v_chats);
  PERFORM 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) ORDER BY o.chat_wid FOR UPDATE;
  -- Each row with its own conversation: a salesperson sees a stop only through that record.
  INSERT INTO public.app_whatsapp_opt_outs AS o (chat_wid, chat_record_id, source, note, opted_out_at, confirmation_ref, confirmation_at)
  SELECT w.chat, coalesce((SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'chats' AND r.data->>'wid' = w.chat ORDER BY r.created_at LIMIT 1),
                          CASE WHEN w.chat = p_chat_wid THEN p_chat_record END),
         'keyword', left(p_note, 300), v_at, CASE WHEN w.chat = p_chat_wid THEN v_ref ELSE '' END, CASE WHEN w.chat = p_chat_wid THEN now() END
    FROM unnest(v_chats) w(chat)
   WHERE NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = w.chat AND b.back_at > v_at)
   ORDER BY w.chat
  ON CONFLICT (chat_wid) DO UPDATE SET opted_out_at = greatest(o.opted_out_at, excluded.opted_out_at), chat_record_id = coalesce(excluded.chat_record_id, o.chat_record_id),
    -- The last confirmation did not go: this newer stop gets its answer.
    confirmation_ref = CASE WHEN o.opted_out_at < excluded.opted_out_at AND o.confirmation_ref LIKE 'failed:%' AND excluded.confirmation_ref <> '' THEN excluded.confirmation_ref ELSE o.confirmation_ref END,
    confirmation_at = CASE WHEN o.opted_out_at < excluded.opted_out_at AND o.confirmation_ref LIKE 'failed:%' AND excluded.confirmation_ref <> '' THEN now() ELSE o.confirmation_at END
    WHERE o.opted_out_at < excluded.opted_out_at OR (o.chat_record_id IS NULL AND excluded.chat_record_id IS NOT NULL);
  -- A spare: the lock above already keeps a newer "start" from being saved meanwhile.
  DELETE FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.opted_out_at <= v_at
    AND EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = o.chat_wid AND b.back_at > o.opted_out_at);
  -- Due once: the row carries this message's mark from this very call.
  SELECT o.confirmation_ref = v_ref AND o.confirmation_at = now() INTO v_confirm FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid;
  RETURN jsonb_build_object('stopped', v_confirm IS NOT NULL, 'confirm', coalesce(v_confirm, false));
END $$;

-- True for the one caller that may confirm this chat's stop. A confirmation that failed is not tried again for
-- the same message, only for the customer's next stop.
CREATE OR REPLACE FUNCTION public.app_wa_opt_out_confirm(p_chat_wid text, p_message_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_whatsapp_opt_outs SET confirmation_ref = left('optout:' || p_message_id, 400), confirmation_at = now()
   WHERE chat_wid = p_chat_wid AND source = 'keyword'
     AND (confirmation_ref IS NULL OR (confirmation_ref LIKE 'failed:%' AND confirmation_ref <> left('failed:' || p_message_id, 400)));
  RETURN FOUND;
END $$;

-- The confirmation did not go out, or ran out of time: the customer's next stop gets its answer. When it was tried
-- (confirmation_at) stays, so its echo is still recognised if it went out after all.
CREATE OR REPLACE FUNCTION public.app_wa_opt_out_confirm_failed(p_chat_wid text, p_message_id text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_whatsapp_opt_outs SET confirmation_ref = left('failed:' || p_message_id, 400)
   WHERE chat_wid = p_chat_wid AND confirmation_ref = left('optout:' || p_message_id, 400)
$$;
REVOKE ALL ON FUNCTION public.app_wa_opt_out_file(text, uuid, text, timestamptz, text), public.app_wa_opt_out_confirm(text, text), public.app_wa_opt_out_confirm_failed(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_opt_out_file(text, uuid, text, timestamptz, text), public.app_wa_opt_out_confirm(text, text), public.app_wa_opt_out_confirm_failed(text, text) TO service_role;

-- As 20261213170000, plus the stop: a due run from before the customer's stop ends here as well.
CREATE OR REPLACE FUNCTION public.app_whatsapp_flow_runs_due(p_limit integer) RETURNS TABLE (id uuid, lease_token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH due AS (
    SELECT r.id, r.chat_record_id, r.chat_wid, r.started_at FROM public.app_whatsapp_flow_runs r
     WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer') AND r.wake_at <= now()
       AND (r.lease_until IS NULL OR r.lease_until < now())
     ORDER BY r.wake_at LIMIT greatest(1, least(p_limit, 200))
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

NOTIFY pgrst, 'reload schema';
COMMIT;
