-- A turn's own writes to the client must not hold its own reply.
--
-- Delivery (wa_agent_delivery_ready) refuses a reply when the client record changed after the
-- turn was planned (j.client_version <> records.version). But a handover turn changes the client
-- itself, inside its own commit: wa_agent_handover makes a sales task, which writes to the client
-- record. So every handover acknowledgement ("a colleague will follow up") was refused at delivery
-- and ended failed (seen on wd-test, 7 Dec 2026).
--
-- Fix, in wa_agent_commit only:
--   * lock the client record for the rest of the commit, right after the conversation lock, before
--     the version check. Nobody else can change it until the commit ends.
--   * at the end of a commit that went through, store the client's version as it now stands. With
--     the lock held, any difference from the planned version is this turn's own writes.
-- A change by anyone else after the commit still differs from the stored version, so delivery
-- still holds the reply. The lock order is unchanged: a handover already wrote the record in this
-- transaction after the conversation lock; now the lock is just taken earlier.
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
  $p$ SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid FOR UPDATE;$p$,
  $p$ SELECT * INTO c FROM public.app_wa_agent_conversations WHERE session=j.session AND chat_wid=j.chat_wid FOR UPDATE;
 PERFORM 1 FROM public.records WHERE id=c.client_id FOR NO KEY UPDATE;$p$,
  $p$ RETURN jsonb_build_object('committed',true,'outbox_count',$p$,
  $p$ IF c.client_id IS NOT NULL THEN UPDATE public.app_wa_agent_jobs SET client_version=(SELECT r.version FROM public.records r WHERE r.id=c.client_id) WHERE id=j.id; END IF;
 RETURN jsonb_build_object('committed',true,'outbox_count',$p$);

NOTIFY pgrst, 'reload schema';
COMMIT;
