-- WhatsApp (14 Dec 2026): a customer who writes stop again while our confirmation is being sent is answered when that
-- sending fails.
--
-- One confirmation counts for all of a customer's chats, also while it is being sent (20261214200100). A stop that came
-- in those seconds was held back, and when the sending then failed, nobody told the customer until their next stop. Now
-- such a stop is remembered, and the failed confirmation hands over to it: the server sends once more, in the chat and
-- on the line the customer wrote that stop in. Once only, and never after they came back, because their way back
-- removes the stop and what was remembered with it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The message of a stop held back by a confirmation being sent. Of no use once that one went out.
ALTER TABLE public.app_whatsapp_opt_outs ADD COLUMN IF NOT EXISTS confirmation_waiting text CHECK (length(confirmation_waiting) <= 400);

-- As 20261214200100, and it remembers the stop it holds back.
CREATE OR REPLACE FUNCTION public.app_wa_opt_out_file(p_chat_wid text, p_chat_record uuid, p_message_id text, p_at timestamptz, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_at timestamptz := least(coalesce(p_at, now()), now()); v_ref text := left('optout:' || p_message_id, 400); v_chats text[]; v_confirm boolean; v_told boolean; v_none boolean;
BEGIN
  SELECT array_agg(w.chat ORDER BY w.chat) INTO v_chats FROM (SELECT p_chat_wid AS chat UNION SELECT c FROM app_private.wa_client_chats(p_chat_wid) c) w;
  -- A "start" or another stop of these chats being saved now finishes first, also when there is no row yet, and
  -- the next statement sees it.
  PERFORM app_private.wa_stop_lock(v_chats);
  PERFORM 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) ORDER BY o.chat_wid FOR UPDATE;
  v_told := EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.confirmation_ref LIKE 'optout:%');
  -- Already stopped with none due: before confirmations existed, or recorded by a colleague. Nor on the other chats.
  v_none := EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid AND (o.confirmation_ref = '' OR o.source = 'person'));
  -- Each row with its own conversation: a salesperson sees a stop only through that record.
  INSERT INTO public.app_whatsapp_opt_outs AS o (chat_wid, chat_record_id, source, note, opted_out_at, confirmation_ref, confirmation_at)
  SELECT w.chat, coalesce((SELECT r.id FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'chats' AND r.data->>'wid' = w.chat ORDER BY r.created_at LIMIT 1),
                          CASE WHEN w.chat = p_chat_wid THEN p_chat_record END),
         'keyword', left(p_note, 300), v_at, CASE WHEN w.chat = p_chat_wid THEN v_ref WHEN v_none THEN '' END, CASE WHEN w.chat = p_chat_wid THEN now() END
    FROM unnest(v_chats) w(chat)
   WHERE NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = w.chat AND b.back_at > v_at)
   ORDER BY w.chat
  ON CONFLICT (chat_wid) DO UPDATE SET opted_out_at = greatest(o.opted_out_at, excluded.opted_out_at), chat_record_id = coalesce(excluded.chat_record_id, o.chat_record_id),
    -- Nobody has told this customer yet, or the telling failed: this newer stop gets the answer.
    confirmation_ref = CASE WHEN o.opted_out_at < excluded.opted_out_at AND o.chat_wid = p_chat_wid AND o.source = 'keyword' AND NOT v_told AND (o.confirmation_ref IS NULL OR o.confirmation_ref LIKE 'failed:%') THEN excluded.confirmation_ref ELSE o.confirmation_ref END,
    confirmation_at = CASE WHEN o.opted_out_at < excluded.opted_out_at AND o.chat_wid = p_chat_wid AND o.source = 'keyword' AND NOT v_told AND (o.confirmation_ref IS NULL OR o.confirmation_ref LIKE 'failed:%') THEN now() ELSE o.confirmation_at END
    WHERE o.opted_out_at < excluded.opted_out_at OR (o.chat_record_id IS NULL AND excluded.chat_record_id IS NOT NULL);
  -- A spare: the lock above already keeps a newer "start" from being saved meanwhile.
  DELETE FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.opted_out_at <= v_at
    AND EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = o.chat_wid AND b.back_at > o.opted_out_at);
  -- Due once: the row carries this message's mark from this very call.
  SELECT o.confirmation_ref = v_ref AND o.confirmation_at = now() INTO v_confirm FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = p_chat_wid;
  -- Held back by a confirmation that is sent or being sent: remembered, in case that one fails. Also an older
  -- one that comes late, but not the same message again, and not where none is due.
  IF v_told AND NOT v_none AND NOT coalesce(v_confirm, false) THEN
    UPDATE public.app_whatsapp_opt_outs o SET confirmation_waiting = left(p_message_id, 400) WHERE o.chat_wid = p_chat_wid AND o.source = 'keyword'
       AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs x WHERE x.chat_wid = ANY (v_chats) AND x.confirmation_ref = v_ref);
  END IF;
  RETURN jsonb_build_object('stopped', v_confirm IS NOT NULL, 'confirm', coalesce(v_confirm, false));
END $$;

-- As 20261214200100, and it remembers the stop it holds back. Never call it while holding a flow run's row (level 4).
CREATE OR REPLACE FUNCTION public.app_wa_opt_out_confirm(p_chat_wid text, p_message_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_chats text[];
BEGIN
  SELECT array_agg(w.chat ORDER BY w.chat) INTO v_chats FROM (SELECT p_chat_wid AS chat UNION SELECT c FROM app_private.wa_client_chats(p_chat_wid) c) w;
  PERFORM app_private.wa_stop_lock(v_chats);
  UPDATE public.app_whatsapp_opt_outs SET confirmation_ref = left('optout:' || p_message_id, 400), confirmation_at = now()
   WHERE chat_wid = p_chat_wid AND source = 'keyword'
     AND (confirmation_ref IS NULL OR (confirmation_ref LIKE 'failed:%' AND confirmation_ref <> left('failed:' || p_message_id, 400)))
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.confirmation_ref LIKE 'optout:%');
  IF FOUND THEN RETURN true; END IF;
  UPDATE public.app_whatsapp_opt_outs SET confirmation_waiting = left(p_message_id, 400)
   WHERE chat_wid = p_chat_wid AND source = 'keyword' AND EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.confirmation_ref LIKE 'optout:%')
     AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.confirmation_ref = left('optout:' || p_message_id, 400));
  RETURN false;
END $$;

-- The confirmation of p_message_id did not go out. Notes it, and hands over to the newest stop held back meanwhile: the
-- caller now sends that one's confirmation, and notes a second failure with app_wa_opt_out_confirm_failed. Null when
-- there is none, or the customer came back. Same locks as app_wa_opt_out_confirm.
CREATE OR REPLACE FUNCTION public.app_wa_opt_out_confirm_next(p_chat_wid text, p_message_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_chats text[]; v_next record;
BEGIN
  SELECT array_agg(w.chat ORDER BY w.chat) INTO v_chats FROM (SELECT p_chat_wid AS chat UNION SELECT c FROM app_private.wa_client_chats(p_chat_wid) c) w;
  PERFORM app_private.wa_stop_lock(v_chats);
  UPDATE public.app_whatsapp_opt_outs SET confirmation_ref = left('failed:' || p_message_id, 400)
   WHERE chat_wid = p_chat_wid AND confirmation_ref = left('optout:' || p_message_id, 400);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT o.chat_wid, m.id, m.device_id INTO v_next
    FROM public.app_whatsapp_opt_outs o JOIN public.chat_messages m ON m.id = o.confirmation_waiting AND m.chat_wid = o.chat_wid AND m.flow = 'in'
   WHERE o.chat_wid = ANY (v_chats) AND o.source = 'keyword' AND m.device_id IS NOT NULL ORDER BY m.date DESC, m.id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.app_whatsapp_opt_outs o SET confirmation_waiting = NULL,
    confirmation_ref = CASE WHEN o.chat_wid = v_next.chat_wid THEN left('optout:' || v_next.id, 400) ELSE o.confirmation_ref END,
    confirmation_at = CASE WHEN o.chat_wid = v_next.chat_wid THEN now() ELSE o.confirmation_at END
   WHERE o.chat_wid = ANY (v_chats) AND (o.chat_wid = v_next.chat_wid OR o.confirmation_waiting IS NOT NULL);
  RETURN jsonb_build_object('session', v_next.device_id, 'chat_wid', v_next.chat_wid, 'message_id', v_next.id);
END $$;
REVOKE ALL ON FUNCTION public.app_wa_opt_out_confirm_next(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_opt_out_confirm_next(text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
