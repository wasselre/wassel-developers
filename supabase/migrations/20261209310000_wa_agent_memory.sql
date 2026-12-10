-- WhatsApp assistant v2 (9 Dec 2026): the chat's rolling memory.
-- A long chat is read as a short summary plus the latest messages, instead of the last 40 messages.
--   * wa_agent_context (in-place patch): the turn also reads the conversation's memory.summary.
--   * wa_agent_memory_save / app_wa_agent_memory_save (service only): after a saved turn, the server
--     writes the updated summary. It does not change the conversation version, so it never cancels or
--     supersedes a pending delivery; a stale or foreign job is refused.
-- The stored messages stay the source of truth; the summary is a working copy.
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

SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'sent_projects',coalesce(c.memory->'sent_projects','[]'),$p$,
  $p$'sent_projects',coalesce(c.memory->'sent_projects','[]'),'memory',c.memory->'summary',$p$);

CREATE OR REPLACE FUNCTION app_private.wa_agent_memory_save(p_job uuid, p_token uuid, p_memory jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $$
DECLARE j public.app_wa_agent_jobs;
BEGIN
  IF jsonb_typeof(p_memory) IS DISTINCT FROM 'object' OR jsonb_typeof(p_memory->'summary') IS DISTINCT FROM 'string'
     OR length(p_memory->>'summary') NOT BETWEEN 1 AND 3000 OR length(p_memory::text) > 12000 THEN
    RAISE EXCEPTION 'Invalid chat memory';
  END IF;
  SELECT * INTO j FROM public.app_wa_agent_jobs WHERE id=p_job;
  IF NOT FOUND OR j.token IS DISTINCT FROM p_token OR j.status<>'done' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-wa-agent:'||j.session||':'||j.chat_wid,0));
  UPDATE public.app_wa_agent_conversations SET memory=memory||jsonb_build_object('summary',p_memory)
   WHERE session=j.session AND chat_wid=j.chat_wid;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.app_wa_agent_memory_save(p_job uuid, p_token uuid, p_memory jsonb) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,app_private AS $$ SELECT app_private.wa_agent_memory_save(p_job,p_token,p_memory) $$;

REVOKE ALL ON FUNCTION app_private.wa_agent_memory_save(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_wa_agent_memory_save(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_agent_memory_save(uuid,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.app_wa_agent_memory_save(uuid,uuid,jsonb) TO service_role;

COMMIT;
