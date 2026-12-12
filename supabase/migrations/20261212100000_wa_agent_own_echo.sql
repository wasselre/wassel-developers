-- WhatsApp assistant (12 Dec 2026): the assistant's own reply, echoed back after an unconfirmed send,
-- is not a person's message.
--
-- Live test on the Wassel line: the gateway did not confirm a reply in time (outbox 'sending', later
-- 'uncertain', no provider id), but the message did reach the customer and came back through the
-- webhook without the 'ai' marker. Nothing tied it to the outbox, so it counted as a colleague's
-- message: the assistant paused itself and the customer's next message was not answered.
--   wa_agent_own_echo(m): an outgoing chat message is the assistant's own when an unconfirmed outbox
--   row of the same line and chat (sending or uncertain, no provider id, from the 30 minutes before)
--   carries exactly its text. Text only: a media reply is never matched, so it still pauses (safe).
--   wa_agent_human: such an echo is marked 'ai' (and an uncertain row is settled as sent with it).
--   wa_agent_block: such an echo never counts as a person's message.
-- In-place patches (pg_temp.fn_patch), so every earlier fix to these functions stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.wa_agent_own_echo(m public.chat_messages) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT o.id FROM public.app_wa_agent_outbox o
   WHERE m.flow = 'out' AND nullif(btrim(m.body), '') IS NOT NULL
     AND o.session = m.device_id AND o.chat_wid = m.chat_wid
     AND o.status IN ('sending', 'uncertain') AND o.provider_id IS NULL
     AND o.payload->>'kind' = 'text' AND btrim(o.payload->>'text') = btrim(m.body)
     AND o.created_at BETWEEN m.date - interval '30 minutes' AND m.date + interval '1 minute'
   ORDER BY o.created_at LIMIT 1
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_own_echo(public.chat_messages) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- 1. The webhook's echo handler: the assistant's own echo is marked 'ai'; an uncertain row is settled with it.
SELECT pg_temp.fn_patch('app_private.wa_agent_human(text,text)',
  $p$ IF NOT FOUND OR m.send_source='ai' OR EXISTS(SELECT 1 FROM public.app_wa_agent_outbox WHERE provider_id=p_message) THEN RETURN; END IF;$p$,
  $p$ IF NOT FOUND OR m.send_source='ai' OR EXISTS(SELECT 1 FROM public.app_wa_agent_outbox WHERE provider_id=p_message) THEN RETURN; END IF;
 IF app_private.wa_agent_own_echo(m) IS NOT NULL THEN
  UPDATE public.app_wa_agent_outbox SET status='sent',provider_id=m.id,resolution=jsonb_build_object('settled','own_echo','message_id',m.id,'at',now())
   WHERE id=app_private.wa_agent_own_echo(m) AND status='uncertain';
  UPDATE public.chat_messages SET send_source='ai' WHERE id=m.id;
  RETURN;
 END IF;$p$);

-- 2. The pause check: an echo of the assistant's own unconfirmed reply is not a person's message.
SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamp with time zone,boolean,boolean)',
  $p$   AND NOT EXISTS(SELECT 1 FROM public.app_wa_agent_outbox o WHERE o.provider_id=h.id)) THEN RETURN 'human'; END IF;$p$,
  $p$   AND NOT EXISTS(SELECT 1 FROM public.app_wa_agent_outbox o WHERE o.provider_id=h.id) AND app_private.wa_agent_own_echo(h) IS NULL) THEN RETURN 'human'; END IF;$p$);

COMMIT;
