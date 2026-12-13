-- WhatsApp (14 Dec 2026): the way back after a stop, on the assistant's line and everywhere else.
--
-- A customer who stopped our messages by mistake could not come back on the assistant's line: START was not
-- read there, and neither staff nor START could lift a conversation marked stopped.
--
-- 1. app_whatsapp_opt_backs records each way back, one row per chat of the client.
-- 2. app_private.wa_client_chats names every chat of a chat's client. The stop, the way back and the filing of
--    incoming messages all use it, so whatever a stop covers, the way back clears.
-- 3. app_private.wa_opt_back clears the stop on all of them. Two doors: START (service role) and a person.
-- 4. A signed-in person no longer deletes a stop directly: that left the conversation stopped and no trace.
-- 5. The assistant's own stop carries the time of the customer's message, renews an older stop, and is ignored
--    when the customer has already come back after it.
-- 6. The line that confirms a stop (send_source opt_out) is not a colleague writing in the chat.
--
--
-- Lock order for everything that stops or brings back a chat: the chat locks 'app-wa-agent:<session>:<chat>'
-- (sorted), app_wa_agent_conversations, then app_private.wa_stop_lock and the rows of app_whatsapp_opt_outs (by
-- chat_wid), app_whatsapp_flow_runs (by id).
-- The live functions are patched in place, so every earlier fix to them stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the client's chats
-- A client's chats by their link, as app_records_model_client does for client_id.
CREATE INDEX IF NOT EXISTS app_records_model_client_link ON public.records (model_id, app_private.sales_id(data->'client_link'))
  WHERE app_private.sales_id(data->'client_link') IS NOT NULL;

-- The client a chat belongs to: the conversation record's link (an id, or a list or object holding one; anything
-- else is no client), else the assistant's own conversation.
CREATE OR REPLACE FUNCTION app_private.wa_chat_client(p_chat text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT app_private.lz_uuid(app_private.sales_id(r.data->'client_link')) FROM public.records r
      WHERE r.data->>'wid' = p_chat AND r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
        AND app_private.lz_uuid(app_private.sales_id(r.data->'client_link')) IS NOT NULL
      ORDER BY r.created_at, r.id LIMIT 1),
    (SELECT c.client_id FROM public.app_wa_agent_conversations c WHERE c.chat_wid = p_chat ORDER BY c.updated_at DESC, c.session LIMIT 1))
$$;
REVOKE ALL ON FUNCTION app_private.wa_chat_client(text) FROM PUBLIC, anon, authenticated;

-- The chat itself and every other chat of its client, each once, sorted. No client: only the chat itself.
CREATE OR REPLACE FUNCTION app_private.wa_client_chats(p_chat text) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_client uuid;
BEGIN
  IF p_chat IS NULL THEN RETURN; END IF;
  v_client := app_private.wa_chat_client(p_chat);
  IF v_client IS NULL THEN RETURN NEXT p_chat; RETURN; END IF;
  RETURN QUERY
    SELECT x.wid FROM (
      SELECT p_chat AS wid
      UNION SELECT c.chat_wid FROM public.app_wa_agent_conversations c WHERE c.client_id = v_client
      UNION SELECT r.data->>'wid' FROM public.records r
             WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats')
               AND app_private.sales_id(r.data->'client_link') IN (v_client::text, upper(v_client::text))
               AND length(r.data->>'wid') BETWEEN 3 AND 120) x
     ORDER BY x.wid;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_client_chats(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_client_chats(text) TO service_role;

-- A stop and a way back of the same chat take turns, also when there is no row of the stop to wait on yet: each
-- then sees what the other saved, and the customer's newest message wins. Taken before app_whatsapp_opt_outs is
-- read or written, for every chat concerned.
CREATE OR REPLACE FUNCTION app_private.wa_stop_lock(p_chats text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE k text;
BEGIN
  FOR k IN SELECT DISTINCT x FROM unnest(p_chats) x WHERE x IS NOT NULL ORDER BY x LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-stop:' || k, 0));
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_stop_lock(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_stop_lock(text[]) TO service_role;

-- The conversation records of a chat, found by its number as the owner. Under a person's row security that search
-- cannot use records_wid_idx and reads every conversation, so a person's door takes the ids from here and asks
-- their row security about those only. app_private is not served to anyone (scripts/fleet/lib/roles.mjs).
CREATE OR REPLACE FUNCTION app_private.wa_chat_records(p_chat text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY(SELECT r.id FROM public.records r WHERE r.data->>'wid' = p_chat
                 AND r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'chats') ORDER BY r.created_at, r.id)
$$;
REVOKE ALL ON FUNCTION app_private.wa_chat_records(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_chat_records(text) TO authenticated, service_role;

-- ---------------------------------------------------------------- the record of a way back
CREATE TABLE IF NOT EXISTS public.app_whatsapp_opt_backs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_wid text NOT NULL CHECK (length(chat_wid) BETWEEN 3 AND 120),
  -- The conversation's record, as app_whatsapp_opt_outs keeps it: a person reads this row when they can open that one.
  chat_record_id uuid,
  client_id uuid,
  how text NOT NULL CHECK (how IN ('keyword', 'person')),
  -- The customer's START.
  message_id text CHECK (how <> 'keyword' OR message_id IS NOT NULL),
  done_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- The stop this chat had; null when the stop was on another chat of the client, or there was none.
  stopped_at timestamptz,
  -- A stop older than this is over. START: the time of the message. A person: the second after the stop undone,
  -- so a stop the customer sent after that one still counts, whenever it arrives.
  back_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_whatsapp_opt_backs_chat ON public.app_whatsapp_opt_backs(chat_wid, back_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS app_whatsapp_opt_backs_message ON public.app_whatsapp_opt_backs(chat_wid, message_id) WHERE message_id IS NOT NULL;
ALTER TABLE public.app_whatsapp_opt_backs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_opt_backs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_opt_backs TO authenticated;
GRANT ALL ON public.app_whatsapp_opt_backs TO service_role;
DROP POLICY IF EXISTS app_whatsapp_opt_backs_read ON public.app_whatsapp_opt_backs;
CREATE POLICY app_whatsapp_opt_backs_read ON public.app_whatsapp_opt_backs FOR SELECT TO authenticated
  USING ((SELECT app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send'))
         OR ((SELECT app_private.has('sales', 'conversations.view')) AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id)));

-- ---------------------------------------------------------------- the way back
-- Clears the client's stop on all their chats. {back, chats}: back is whether a stop was cleared.
CREATE OR REPLACE FUNCTION app_private.wa_opt_back(p_chat text, p_how text, p_message_id text, p_by uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_at timestamptz := least(coalesce(p_at, now()), now()); v_back_at timestamptz; v_newest timestamptz; v_rows integer;
  v_client uuid; v_chats text[]; k record;
BEGIN
  IF coalesce(length(p_chat), 0) NOT BETWEEN 3 AND 120 OR p_how IS NULL OR p_how NOT IN ('keyword', 'person') OR (p_how = 'keyword' AND nullif(p_message_id, '') IS NULL) THEN
    RAISE EXCEPTION 'Invalid way back' USING ERRCODE = 'WS422';
  END IF;
  v_client := app_private.wa_chat_client(p_chat);
  v_chats := ARRAY(SELECT x FROM app_private.wa_client_chats(p_chat) x ORDER BY x);
  FOR k IN SELECT c.session, c.chat_wid FROM public.app_wa_agent_conversations c WHERE c.chat_wid = ANY (v_chats) ORDER BY c.session, c.chat_wid LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:' || k.session || ':' || k.chat_wid, 0));
  END LOOP;
  PERFORM 1 FROM public.app_wa_agent_conversations c WHERE c.chat_wid = ANY (v_chats) ORDER BY c.session, c.chat_wid FOR UPDATE;
  PERFORM app_private.wa_stop_lock(v_chats);
  PERFORM 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) ORDER BY o.chat_wid FOR UPDATE;
  -- The same START delivered twice: the first one was the answer.
  IF p_how = 'keyword' AND EXISTS (SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid = p_chat AND b.message_id = p_message_id) THEN
    RETURN '{"back":false,"chats":[],"repeated":true}';
  END IF;
  SELECT max(o.opted_out_at), count(*) INTO v_newest, v_rows FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats);
  -- They stopped again after this START.
  IF p_how = 'keyword' AND v_newest > v_at THEN RETURN '{"back":false,"chats":[]}'; END IF;
  IF v_rows = 0 AND NOT EXISTS (SELECT 1 FROM public.app_wa_agent_conversations c WHERE c.chat_wid = ANY (v_chats) AND c.status = 'stopped') THEN
    -- Nothing to clear. A START is still remembered on every chat, so an older stop that arrives late on any is over.
    IF p_how = 'keyword' THEN
      INSERT INTO public.app_whatsapp_opt_backs(chat_wid, chat_record_id, client_id, how, message_id, back_at)
      SELECT w, (app_private.wa_chat_records(w))[1], v_client, 'keyword', p_message_id, v_at FROM unnest(v_chats) w ORDER BY w
      ON CONFLICT (chat_wid, message_id) WHERE message_id IS NOT NULL DO NOTHING;
    END IF;
    RETURN '{"back":false,"chats":[]}';
  END IF;
  v_back_at := CASE WHEN p_how = 'keyword' THEN v_at ELSE coalesce(date_trunc('second', v_newest) + interval '1 second', date_trunc('second', now())) END;
  INSERT INTO public.app_whatsapp_opt_backs(chat_wid, chat_record_id, client_id, how, message_id, done_by, stopped_at, back_at)
  SELECT w, (app_private.wa_chat_records(w))[1], v_client, p_how, nullif(p_message_id, ''), p_by, (SELECT o.opted_out_at FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = w), v_back_at
    FROM unnest(v_chats) w ORDER BY w
  ON CONFLICT (chat_wid, message_id) WHERE message_id IS NOT NULL DO NOTHING;
  -- Only what was read above: a stop filed this moment stays.
  DELETE FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid = ANY (v_chats) AND o.opted_out_at <= CASE WHEN p_how = 'keyword' THEN v_at ELSE coalesce(v_newest, v_at) END;
  -- A chat a colleague wrote in stays theirs. resumed_at is left alone, so their message keeps holding the assistant;
  -- updated_at moves on this chat only, so the follow-ups still go to the chat used last.
  FOR k IN SELECT c.session, c.chat_wid FROM public.app_wa_agent_conversations c WHERE c.chat_wid = ANY (v_chats) AND c.status = 'stopped' ORDER BY c.session, c.chat_wid LOOP
    UPDATE public.app_wa_agent_conversations c SET status = 'active', version = c.version + 1, updated_at = CASE WHEN c.chat_wid = p_chat THEN now() ELSE c.updated_at END
     WHERE c.session = k.session AND c.chat_wid = k.chat_wid;
  END LOOP;
  FOR k IN SELECT c.session, c.chat_wid FROM public.app_wa_agent_conversations c WHERE c.chat_wid = ANY (v_chats) AND c.status = 'active' ORDER BY c.session, c.chat_wid LOOP
    IF app_private.wa_agent_block(k.session, k.chat_wid) = 'human' THEN
      UPDATE public.app_wa_agent_conversations c SET status = 'human', version = c.version + 1 WHERE c.session = k.session AND c.chat_wid = k.chat_wid;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('back', true, 'chats', to_jsonb(v_chats));
END $$;
REVOKE ALL ON FUNCTION app_private.wa_opt_back(text, text, text, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_opt_back(text, text, text, uuid, timestamptz) TO service_role;

-- START, filed by the server.
CREATE OR REPLACE FUNCTION public.app_wa_opt_back_keyword(p_chat_wid text, p_message_id text, p_at timestamptz) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, app_private AS $$ SELECT app_private.wa_opt_back(p_chat_wid, 'keyword', p_message_id, NULL, p_at) $$;
REVOKE ALL ON FUNCTION public.app_wa_opt_back_keyword(text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_opt_back_keyword(text, text, timestamptz) TO service_role;

-- A person: who they are comes from the session. Their own door below has checked they can open this chat.
-- It also covers the client's chats they cannot open, so the answer says how many, never which.
CREATE OR REPLACE FUNCTION app_private.wa_opt_back_person(p_chat text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_by uuid := app_private.app_user_id(); v_client uuid; r jsonb;
BEGIN
  IF v_by IS NULL OR NOT app_private.has('sales', 'conversations.send') THEN RAISE EXCEPTION 'Permission required: send in conversations' USING ERRCODE = '42501'; END IF;
  v_client := app_private.wa_chat_client(p_chat);
  IF v_client IS NOT NULL AND NOT app_private.sales_client_scope(v_client, 'conversations.view') THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501'; END IF;
  r := app_private.wa_opt_back(p_chat, 'person', NULL, v_by, now());
  RETURN jsonb_build_object('back', r->'back', 'chat_count', jsonb_array_length(r->'chats'));
END $$;
REVOKE ALL ON FUNCTION app_private.wa_opt_back_person(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_opt_back_person(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.app_wa_opt_back_staff(p_chat_wid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_records uuid[] := app_private.wa_chat_records(p_chat_wid);
BEGIN
  -- Read as the person: only a conversation their own row security shows them. The answer is the same for one they
  -- cannot open and for one that does not exist.
  IF NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = ANY (v_records)) THEN
    RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.wa_opt_back_person(p_chat_wid);
END $$;
REVOKE ALL ON FUNCTION public.app_wa_opt_back_staff(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wa_opt_back_staff(text) TO authenticated;

-- Nothing in the product deleted a stop as a person; the door above replaces it.
DROP POLICY IF EXISTS app_whatsapp_opt_outs_undo ON public.app_whatsapp_opt_outs;
REVOKE DELETE ON public.app_whatsapp_opt_outs FROM authenticated;

-- ---------------------------------------------------------------- the assistant's own stop
-- Patch a function's live text. A pair already applied is skipped, so this file can run twice.
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    CONTINUE WHEN position(p_pairs[i + 1] IN def) > 0;
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- The turn answers the conversation's last message, so last_inbound is when the customer said stop.
-- "stopped" in the answer: whether this turn's stop counted, so a confirmation never follows one that did not.
SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$opted boolean:=false;$p$,
  $p$opted boolean:=false; stop_at timestamptz;$p$,
  $p$ ELSIF a->>'kind'='stop' THEN v_status:='stopped';opted:=true;reply:=NULL;opening:=NULL;$p$,
  $p$ ELSIF a->>'kind'='stop' THEN
   reply:=NULL;opening:=NULL;stop_at:=least(coalesce(c.last_inbound,now()),now());
   -- A stop from before the customer came back is over.
   -- Nor does one said by the turn that answers their START: that message is the way back, whatever the history says.
   IF NOT EXISTS(SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid=j.chat_wid AND (b.back_at>stop_at OR b.message_id=(SELECT m.id FROM public.chat_messages m
     WHERE m.chat_wid=j.chat_wid AND m.device_id=j.session AND m.flow='in' ORDER BY m.date DESC,m.created_at DESC,m.id DESC LIMIT 1))) THEN v_status:='stopped';opted:=true; END IF;$p$,
  $p$  INSERT INTO public.app_whatsapp_opt_outs(chat_wid,chat_record_id,source,note)
  SELECT w.chat_wid,(SELECT r.id FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='chats' AND r.data->>'wid'=w.chat_wid ORDER BY r.created_at LIMIT 1),'keyword','The customer asked the WhatsApp assistant to stop.'
  FROM (SELECT j.chat_wid UNION SELECT x.chat_wid FROM public.app_wa_agent_conversations x WHERE c.client_id IS NOT NULL AND x.client_id=c.client_id) w
  ON CONFLICT (chat_wid) DO NOTHING;$p$,
  $p$  PERFORM app_private.wa_stop_lock(ARRAY(SELECT x FROM app_private.wa_client_chats(j.chat_wid) x));
  INSERT INTO public.app_whatsapp_opt_outs(chat_wid,chat_record_id,source,note,opted_out_at)
  SELECT w.wid,(SELECT r.id FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='chats' AND r.data->>'wid'=w.wid ORDER BY r.created_at LIMIT 1),'keyword','The customer asked the WhatsApp assistant to stop.',stop_at
  FROM app_private.wa_client_chats(j.chat_wid) w(wid)
  WHERE NOT EXISTS(SELECT 1 FROM public.app_whatsapp_opt_backs b WHERE b.chat_wid=w.wid AND b.back_at>stop_at)
  ORDER BY w.wid
  -- Staff see a stop through its conversation record, so a row without one gets it. An older stop never moves the time back.
  ON CONFLICT (chat_wid) DO UPDATE SET opted_out_at=greatest(app_whatsapp_opt_outs.opted_out_at,EXCLUDED.opted_out_at),chat_record_id=coalesce(app_whatsapp_opt_outs.chat_record_id,EXCLUDED.chat_record_id)
   WHERE app_whatsapp_opt_outs.opted_out_at<EXCLUDED.opted_out_at OR (app_whatsapp_opt_outs.chat_record_id IS NULL AND EXCLUDED.chat_record_id IS NOT NULL);$p$,
  $p$ RETURN jsonb_build_object('committed',true,'outbox_count',$p$,
  $p$ RETURN jsonb_build_object('committed',true,'stopped',opted,'outbox_count',$p$);

-- ---------------------------------------------------------------- the confirmation is not a colleague
SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)',
  $p$h.flow='out' AND h.send_source IS DISTINCT FROM 'ai'$p$, $p$h.flow='out' AND coalesce(h.send_source,'') NOT IN ('ai','opt_out')$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)',
  $p$h.flow='out' AND h.send_source IS DISTINCT FROM 'ai'$p$, $p$h.flow='out' AND coalesce(h.send_source,'') NOT IN ('ai','opt_out')$p$);
SELECT pg_temp.fn_patch('app_private.wa_agent_human(text,text)',
  $p$m.send_source='ai' OR$p$, $p$m.send_source IN ('ai','opt_out') OR$p$);
-- In the turn's history it is the assistant's side, not a colleague's.
SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$WHEN s.send_source='ai' THEN 'agent'$p$, $p$WHEN s.send_source IN ('ai','opt_out') THEN 'agent'$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;
