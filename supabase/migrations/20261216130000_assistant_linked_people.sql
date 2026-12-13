-- WhatsApp assistant: the chat of a person linked to a client is never the client's chat (13 Dec 2026).
--
-- A relative or a representative (app_client_people, <number>_client_people.sql, which must run first) writes from a
-- number of their own. Their chat carries no client. But a chat the assistant already worked in keeps the client's name
-- in our own table, and four questions are answered from that table. From now on, in a linked person's chat:
-- 1. the assistant is off (reason linked_person), also for what was already waiting to be sent;
-- 2. no follow-up and no visit reminder of the client is sent there;
-- 3. a "stop" and a "start" there are that person's own: they don't reach the client's chats, and the client's chats are
--    not blocked by them;
-- 4. when the person gets a client profile of their own, the assistant starts there as with a new customer. It keeps
--    nothing of the other client: no memory, no waiting message, no colleague's answer. Until now it refused every
--    message in such a chat ("Conversation client identity changed").
-- A linked person WITH a client profile of their own is an ordinary client. No existing row changes here.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- The number behind a chat: from its id or, when the id hides it, from the conversation's record.
CREATE OR REPLACE FUNCTION app_private.wa_chat_phone(p_chat text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.chat_number(p_chat),
    (SELECT public.ksa_phone_canon(r.data->>'phone') FROM public.records r WHERE r.id = ANY (app_private.wa_chat_records(p_chat)) AND nullif(r.data->>'phone', '') IS NOT NULL LIMIT 1))
$$;
-- Also after the link was removed, until that person writes again: our own table still names the client there. Not when
-- the number is the client's second one, when somebody linked the chat to the client again, or when the person has a
-- client profile of their own.
CREATE OR REPLACE FUNCTION app_private.wa_chat_linked_person(p_chat text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.linked_person_only(n.phone), false) OR EXISTS (
      SELECT 1 FROM public.app_wa_agent_conversations a
        JOIN public.app_client_people p ON p.client_id = a.client_id AND p.phone = n.phone AND p.removed_at IS NOT NULL
        JOIN public.records c ON c.id = a.client_id
       WHERE a.chat_wid = p_chat AND public.ksa_phone_canon(c.data->>'other_phone') IS DISTINCT FROM n.phone
         AND NOT EXISTS (SELECT 1 FROM public.records own WHERE own.model_id = c.model_id AND public.ksa_phone_canon(own.data->>'phone_number') = n.phone)
         AND NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = ANY (app_private.wa_chat_records(p_chat)) AND app_private.lz_uuid(app_private.sales_id(r.data->'client_link')) = a.client_id))
    FROM (SELECT app_private.wa_chat_phone(p_chat) AS phone) n
$$;
REVOKE ALL ON FUNCTION app_private.wa_chat_phone(text), app_private.wa_chat_linked_person(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_chat_phone(text), app_private.wa_chat_linked_person(text) TO service_role;

-- Patch a function's live text. A pair already applied is skipped, so this file can run twice.
CREATE OR REPLACE FUNCTION pg_temp.linked_person_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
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

-- 1 and 3. The one check that every turn, delivery and follow-up asks.
SELECT pg_temp.linked_person_patch(f,
  $p$ IF NOT FOUND THEN RETURN 'no_conversation'; END IF;$p$,
  $p$ IF NOT FOUND THEN RETURN 'no_conversation'; END IF;
 -- A relative's chat (app_private.linked_person_only): a person answers there, and the client's details stay with the client.
 IF app_private.wa_chat_linked_person(p_chat) THEN RETURN 'linked_person'; END IF;$p$,
  $p$x.client_id=c.client_id AND x.status='stopped')$p$,
  $p$x.client_id=c.client_id AND x.status='stopped' AND NOT app_private.wa_chat_linked_person(x.chat_wid))$p$,
  $p$x WHERE x.client_id=c.client_id)) THEN RETURN 'opted_out'$p$,
  $p$x WHERE x.client_id=c.client_id AND NOT app_private.wa_chat_linked_person(x.chat_wid))) THEN RETURN 'opted_out'$p$)
  FROM unnest(ARRAY['app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)', 'app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)']) f;

-- 2. The chat a client's follow-up or reminder goes to.
SELECT pg_temp.linked_person_patch('app_private.wa_agent_followup_chat(uuid,text)',
  $p$WHERE client_id = p_client ORDER BY updated_at DESC LIMIT 1;$p$,
  $p$WHERE client_id = p_client AND NOT app_private.wa_chat_linked_person(chat_wid) ORDER BY updated_at DESC LIMIT 1;$p$,
  $p$app_wa_agent_conversations c WHERE c.client_id = p_client
$p$,
  $p$app_wa_agent_conversations c WHERE c.client_id = p_client AND NOT app_private.wa_chat_linked_person(c.chat_wid)
$p$);

-- 3. Whose chat is it, and which chats does a stop or a way back cover.
SELECT pg_temp.linked_person_patch('app_private.wa_chat_client(text)',
  $p$  SELECT coalesce(
    (SELECT app_private.lz_uuid$p$,
  $p$  SELECT CASE WHEN NOT app_private.wa_chat_linked_person(p_chat) THEN coalesce(
    (SELECT app_private.lz_uuid$p$,
  $p$c.session LIMIT 1))$p$, $p$c.session LIMIT 1)) END$p$);
SELECT pg_temp.linked_person_patch('app_private.wa_client_chats(text)',
  $p$     ORDER BY x.wid;$p$,
  $p$     WHERE x.wid = p_chat OR NOT app_private.wa_chat_linked_person(x.wid)
     ORDER BY x.wid;$p$);

-- 4. The person has a profile of their own now. Any other change of a chat's client is refused as before.
SELECT pg_temp.linked_person_patch('app_private.wa_agent_enqueue(text,text)',
  $p$ IF FOUND AND c.client_id<>cid THEN RAISE EXCEPTION 'Conversation client identity changed; human review required' USING ERRCODE='WS409'; END IF;$p$,
  $p$ IF FOUND AND c.client_id<>cid THEN
  IF NOT EXISTS(SELECT 1 FROM public.app_client_people p WHERE p.client_id=c.client_id AND p.phone=app_private.wa_chat_phone(m.chat_wid)) THEN
   RAISE EXCEPTION 'Conversation client identity changed; human review required' USING ERRCODE='WS409'; END IF;
  UPDATE public.app_wa_agent_outbox SET status='cancelled' WHERE session=p_session AND chat_wid=m.chat_wid AND status='pending';
  UPDATE public.app_wa_agent_jobs SET status='suppressed' WHERE session=p_session AND chat_wid=m.chat_wid AND status='queued';
  UPDATE public.app_wa_agent_review SET status='handled',updated_at=now() WHERE session=p_session AND chat_wid=m.chat_wid AND client_id=c.client_id AND kind='question' AND status IN ('open','answered');
  UPDATE public.app_wa_agent_conversations SET client_id=cid,memory='{}',turns=0,status=CASE WHEN status='stopped' THEN 'stopped' ELSE 'active' END,version=version+1
   WHERE session=p_session AND chat_wid=m.chat_wid;
  SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=p_session AND chat_wid=m.chat_wid;
 END IF;$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;
