-- The reply limit hands the chat to a person and tells the customer so.
--
-- When a chat reaches max_turns, wa_agent_enqueue gives it to a person (status human, a task and a
-- notification) but sent the customer nothing (wd-test, 7 Dec 2026). The owner decided the customer
-- gets the same acknowledgement as the other handovers: the company's handover line, in the chat's
-- language.
--
--   * wa_agent_enqueue, reply_cap: after the handover, one delivery row of its own (a 'done' job, as
--     follow-up rounds have) with payload kind 'text', fixed 'handover', handoff_ack true and the
--     chat's language. Delivery writes the line (api/_lib/appAgent/runtime.ts): the line is the
--     company's own wording or the default, filled with its names, exactly as a turn writes it.
--   * wa_agent_block (and its copy without the emergency stop, kept identical): a handover's own
--     acknowledgement is not held by the reply limit. It never counts as a turn.
--   * wa_agent_delivery_policy(row, token): the settings and rules for a row being sent, for the
--     delivery to write a fixed line. Service only.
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

SELECT pg_temp.fn_patch('app_private.wa_agent_enqueue(text,text)',
  $p$job uuid; why text;$p$,
  $p$job uuid; why text; cap_version integer;$p$,
  $p$  PERFORM app_private.wa_agent_handover(cid,'cap:'||p_message,'reply_cap','The assistant reached the reply limit for this conversation.');$p$,
  $p$  PERFORM app_private.wa_agent_handover(cid,'cap:'||p_message,'reply_cap','The assistant reached the reply limit for this conversation.');
  -- The customer is told a colleague will reply (owner's decision, 7 Dec 2026); delivery writes the line.
  SELECT x.version INTO cap_version FROM public.app_wa_agent_conversations x WHERE x.session=p_session AND x.chat_wid=m.chat_wid;
  INSERT INTO public.app_wa_agent_jobs(session,chat_wid,status,claimed_version,policy_version,client_version,plan)
  VALUES(p_session,m.chat_wid,'done',cap_version,(SELECT x.version FROM public.app_wa_agent_policy x WHERE id),(SELECT r.version FROM public.records r WHERE r.id=cid),jsonb_build_object('reply_cap_ack',true))
  RETURNING id INTO job;
  INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version)
  VALUES(job,p_session,m.chat_wid,cid,0,jsonb_build_object('kind','text','fixed','handover','handoff_ack',true,'relayed_question_ids','[]'::jsonb,
    'language',CASE WHEN (SELECT x.memory->>'language' FROM public.app_wa_agent_conversations x WHERE x.session=p_session AND x.chat_wid=m.chat_wid)='en' THEN 'en' ELSE 'ar' END),cap_version);$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)',
  $p$ IF (p_delivery AND c.turns>cap) OR (NOT p_delivery AND c.turns>=cap) THEN RETURN 'reply_cap'; END IF;$p$,
  $p$ IF NOT (p_delivery AND p_handoff) AND ((p_delivery AND c.turns>cap) OR (NOT p_delivery AND c.turns>=cap)) THEN RETURN 'reply_cap'; END IF;$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)',
  $p$ IF (p_delivery AND c.turns>cap) OR (NOT p_delivery AND c.turns>=cap) THEN RETURN 'reply_cap'; END IF;$p$,
  $p$ IF NOT (p_delivery AND p_handoff) AND ((p_delivery AND c.turns>cap) OR (NOT p_delivery AND c.turns>=cap)) THEN RETURN 'reply_cap'; END IF;$p$);

-- What delivery needs to write a fixed line: only for a row this caller is sending now.
CREATE FUNCTION app_private.wa_agent_delivery_policy(p_id uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_wa_agent_outbox WHERE id=p_id AND token=p_token AND status='sending') THEN RAISE EXCEPTION 'Stale delivery claim' USING ERRCODE='WS409'; END IF;
 RETURN jsonb_build_object('settings',(SELECT config FROM public.app_wa_agent_policy WHERE id),'rules',app_private.wa_agent_rules_read());
END $$;
CREATE FUNCTION public.app_wa_agent_delivery_policy(p_id uuid,p_token uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_delivery_policy(p_id,p_token) $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_delivery_policy(uuid,uuid), public.app_wa_agent_delivery_policy(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_agent_delivery_policy(uuid,uuid), public.app_wa_agent_delivery_policy(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
