-- WhatsApp (14 Dec 2026): a customer who writes stop twice within moments still gets their confirmation, once.
--
-- The assistant saves a stop first and asks for its confirmation a moment later. A second stop in between marked
-- the first as "already stopped, nothing to confirm", and nobody told the customer. Now a stop nobody has confirmed
-- stays owed until someone does: the second stop, or the assistant's own request, whichever comes first.
--
-- A stop also writes a row for the customer's other chats. So that those never bring a second message, one
-- confirmation on any of the customer's chats, sent or being sent, counts for all of them until they come back. One
-- that failed counts for none: the customer's next stop is answered, whichever of their numbers it comes from.
--
-- Both askers take app_private.wa_stop_lock (lock level 3 of 20261214100100), so only one of them can be first. That
-- is new for app_wa_opt_out_confirm: never call it while holding a flow run's row (level 4).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- It turned "nobody asked yet" into "none due" on every renewed stop.
DROP TRIGGER IF EXISTS app_whatsapp_stop_renewed ON public.app_whatsapp_opt_outs;
DROP FUNCTION IF EXISTS app_private.whatsapp_stop_renewed();

-- As 20261214100100, but a stop not confirmed yet is answered too, unless the customer was told on another chat.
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
  RETURN jsonb_build_object('stopped', v_confirm IS NOT NULL, 'confirm', coalesce(v_confirm, false));
END $$;

-- As 20261214100100, plus the customer's other chats: told on one of them is told.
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
  RETURN FOUND;
END $$;

COMMIT;
