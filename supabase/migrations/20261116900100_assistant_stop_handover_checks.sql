-- The emergency stop hands a customer to a person only where the assistant would really have
-- answered them (Sales V1 S4, recheck 1, BW-2a).
--
-- wa_agent_block_unstopped is wa_agent_block as this database has it (every earlier patch included:
-- opt-out on any line, property contacts, a paused chat, a person's message, the reply cap, the line,
-- test numbers, reply hours, a line that is down or waiting), copied at this release with the
-- emergency stop left out. wa_agent_stop_handover hands over only when that says nothing stands in
-- the way; otherwise it does nothing, as the assistant would have done nothing.
-- A later change to wa_agent_block must copy it again (the test compares the two bodies).
-- Backward compatible; no company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

DO $copy$
DECLARE def text;
BEGIN
 def := pg_get_functiondef('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)'::regprocedure);
 IF position($s$IF p IS NULL OR NOT coalesce(live,false) THEN RETURN 'emergency_stop'; END IF;$s$ IN def) = 0 THEN
  RAISE EXCEPTION 'wa_agent_block: the emergency stop line was not found';
 END IF;
 def := replace(def, 'FUNCTION app_private.wa_agent_block(', 'FUNCTION app_private.wa_agent_block_unstopped(');
 def := replace(def, $s$IF p IS NULL OR NOT coalesce(live,false) THEN RETURN 'emergency_stop'; END IF;$s$,
   $s$IF p IS NULL THEN RETURN 'emergency_stop'; END IF; -- copied without the emergency stop (20261116900100)$s$);
 EXECUTE def;
END $copy$;

CREATE OR REPLACE FUNCTION app_private.wa_agent_stop_handover(p_session text, p_chat text, p_client uuid, p_message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
BEGIN
 -- Only where, but for the stop, the assistant would have answered this message now.
 IF app_private.wa_agent_block_unstopped(p_session, p_chat) IS NOT NULL THEN RETURN; END IF;
 UPDATE public.app_wa_agent_conversations SET status = 'human', version = version + 1, updated_at = now() WHERE session = p_session AND chat_wid = p_chat;
 UPDATE public.app_wa_agent_policy SET stop_handovers = stop_handovers + 1 WHERE id;
 PERFORM app_private.wa_agent_handover(p_client, 'stop:' || p_message, 'emergency_stop', 'The customer wrote while the WhatsApp assistant was stopped. A person needs to answer.');
END $$;

REVOKE ALL ON FUNCTION app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.wa_agent_stop_handover(text,text,uuid,text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
