-- A customer who tells the assistant to stop is not messaged again, on any line, by anything.
--
-- The assistant's stop (customer_opt_out, or any stop the customer asked for) set its own
-- conversations to 'stopped', which wa_agent_block reads as opted_out on every line. But broadcasts
-- and the official line's stop and start words read app_whatsapp_opt_outs, which the assistant never
-- wrote: a customer who opted out on a WAHA line could still get an official-line broadcast (wd-test,
-- 7 Dec 2026). docs/whatsapp/project-agent-build.md: "an opt-out on one line holds on all of them".
--
--   * wa_agent_commit: a stop also records the customer in app_whatsapp_opt_outs (source 'keyword':
--     the customer's own words asked for it), for this chat and every chat of the same client. A row
--     already there is kept as it is.
--   * wa_agent_block (and its copy without the emergency stop, kept identical): a row in
--     app_whatsapp_opt_outs for this chat, or for any chat of the same client, is opted_out too, so a
--     stop word sent on the official line holds for the assistant as well.
-- A START word on the official line removes only the opt-outs row; the assistant's stopped
-- conversation stays stopped, as before.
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

SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$handed jsonb;$p$,
  $p$handed jsonb; opted boolean:=false;$p$,
  $p$ ELSIF a->>'kind'='stop' THEN v_status:='stopped';$p$,
  $p$ ELSIF a->>'kind'='stop' THEN v_status:='stopped';opted:=true;$p$,
  $p$ RETURN jsonb_build_object('committed',true,'outbox_count',$p$,
  $p$ IF opted THEN
  INSERT INTO public.app_whatsapp_opt_outs(chat_wid,chat_record_id,source,note)
  SELECT w.chat_wid,(SELECT r.id FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='chats' AND r.data->>'wid'=w.chat_wid ORDER BY r.created_at LIMIT 1),'keyword','The customer asked the WhatsApp assistant to stop.'
  FROM (SELECT j.chat_wid UNION SELECT x.chat_wid FROM public.app_wa_agent_conversations x WHERE c.client_id IS NOT NULL AND x.client_id=c.client_id) w
  ON CONFLICT (chat_wid) DO NOTHING;
 END IF;
 RETURN jsonb_build_object('committed',true,'outbox_count',$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)',
  $p$x.status='stopped') THEN RETURN 'opted_out'; END IF;$p$,
  $p$x.status='stopped') THEN RETURN 'opted_out'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid=p_chat OR o.chat_wid IN (SELECT x.chat_wid FROM public.app_wa_agent_conversations x WHERE x.client_id=c.client_id)) THEN RETURN 'opted_out'; END IF;$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_block_unstopped(text,text,timestamptz,boolean,boolean)',
  $p$x.status='stopped') THEN RETURN 'opted_out'; END IF;$p$,
  $p$x.status='stopped') THEN RETURN 'opted_out'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_whatsapp_opt_outs o WHERE o.chat_wid=p_chat OR o.chat_wid IN (SELECT x.chat_wid FROM public.app_wa_agent_conversations x WHERE x.client_id=c.client_id)) THEN RETURN 'opted_out'; END IF;$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;
