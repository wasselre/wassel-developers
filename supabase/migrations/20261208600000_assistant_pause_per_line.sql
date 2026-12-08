-- A person's message pauses the assistant only on the line it was sent on.
--
-- Until now a message from a person (or an automation: a Flow, a Workflow step, a campaign) on any
-- of the company's lines paused the assistant in that customer's chat on every line, because the
-- checks matched the chat (the customer's number) and not the line. The owner decided on 8 Dec 2026
-- that the pause belongs to the line the message went out on: a colleague writing on the official
-- line does not silence the assistant on the Wassel line, and the other way round.
--
--   * wa_agent_block (and its copy without the emergency stop, kept identical): only an outgoing
--     message on this line (chat_messages.device_id = the line's session) counts as a person's.
--   * wa_agent_human (the webhook echo of a person's message): hands only that line's conversation
--     to a person, and cancels only that line's pending replies and queued turns.
--
-- Unchanged on purpose: an opt-out on one line still holds on all of them; a resume still clears
-- the pause only on the line it was pressed for; which senders count as a person (board step A8).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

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

SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)',
  $p$WHERE h.chat_wid=p_chat AND h.flow='out'$p$,
  $p$WHERE h.chat_wid=p_chat AND h.device_id=p_session AND h.flow='out'$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)',
  $p$WHERE h.chat_wid=p_chat AND h.flow='out'$p$,
  $p$WHERE h.chat_wid=p_chat AND h.device_id=p_session AND h.flow='out'$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_human(text,text)',
  $p$WHERE chat_wid=m.chat_wid AND status='active' RETURNING client_id INTO cid;$p$,
  $p$WHERE session=m.device_id AND chat_wid=m.chat_wid AND status='active' RETURNING client_id INTO cid;$p$,
  $p$UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE chat_wid=m.chat_wid AND status='pending';$p$,
  $p$UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE session=m.device_id AND chat_wid=m.chat_wid AND status='pending';$p$,
  $p$UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE chat_wid=m.chat_wid AND status='queued';$p$,
  $p$UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE session=m.device_id AND chat_wid=m.chat_wid AND status='queued';$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;
