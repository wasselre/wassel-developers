-- WhatsApp workspace step 3, campaign results: a customer who turned off marketing messages in WhatsApp drops out of
-- marketing broadcasts by themselves (docs/whatsapp/workspace.md "Marketing turned off at WhatsApp").
--
-- Meta answers 131050 when the customer turned marketing messages off in WhatsApp. That answer, on a broadcast
-- recipient (from the send or from a later receipt), records the chat in app_whatsapp_marketing_off. A broadcast whose
-- template is MARKETING then skips them at their turn ('marketing_off'), as it skips those who asked to stop; a
-- utility template still reaches them. The conversation shows it, with the time.
--
-- Back in: the customer's START (an app_whatsapp_opt_backs row of how 'keyword'), or a person who may undo a stop
-- (Sales conversations.send, on a conversation they can open) through app_wa_marketing_back. A later 131050 records
-- it again. No new permission: bringing marketing back is the same access as undoing a stop (StopLine).
-- No company data. Replayable.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.app_whatsapp_marketing_off (
  chat_wid text PRIMARY KEY CHECK (length(chat_wid) BETWEEN 3 AND 120),
  -- The conversation's record, as app_whatsapp_opt_outs keeps it: a person reads this row when they can open that one.
  chat_record_id uuid,
  -- When Meta last said marketing is off for them, and on which broadcast.
  off_at timestamptz NOT NULL,
  broadcast_id uuid REFERENCES public.app_whatsapp_broadcasts(id) ON DELETE SET NULL,
  -- Back in since: null while marketing stays off.
  back_at timestamptz,
  back_how text CHECK (back_how IN ('keyword', 'person')),
  back_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  CHECK ((back_at IS NULL) = (back_how IS NULL))
);
ALTER TABLE public.app_whatsapp_marketing_off ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_marketing_off FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_whatsapp_marketing_off TO authenticated;
GRANT ALL ON public.app_whatsapp_marketing_off TO service_role;
DROP POLICY IF EXISTS app_whatsapp_marketing_off_read ON public.app_whatsapp_marketing_off;
CREATE POLICY app_whatsapp_marketing_off_read ON public.app_whatsapp_marketing_off FOR SELECT TO authenticated
  -- Only for a conversation the person may open, whatever else they hold (as the broadcast recipients are).
  USING ((SELECT app_private.has('sales', 'broadcasts.view') OR app_private.has('sales', 'broadcasts.send') OR app_private.has('sales', 'conversations.view'))
         AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = chat_record_id));

-- Meta's 131050 on a recipient, from the send (meta_code) or a receipt (code).
CREATE OR REPLACE FUNCTION app_private.wa_marketing_off_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_at timestamptz := coalesce(NEW.failed_at, now());
BEGIN
  IF NEW.status = 'failed' AND coalesce(NEW.error->>'meta_code', NEW.error->>'code') = '131050'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status OR OLD.error IS DISTINCT FROM NEW.error) THEN
    INSERT INTO public.app_whatsapp_marketing_off AS m (chat_wid, chat_record_id, off_at, broadcast_id)
    VALUES (NEW.chat_wid, NEW.chat_record_id, v_at, NEW.broadcast_id)
    ON CONFLICT (chat_wid) DO UPDATE
      SET off_at = greatest(m.off_at, EXCLUDED.off_at), broadcast_id = EXCLUDED.broadcast_id,
          chat_record_id = coalesce(EXCLUDED.chat_record_id, m.chat_record_id),
          -- A refusal after they came back means it is off again; one from before their way back does not undo it.
          back_at = CASE WHEN m.back_at IS NOT NULL AND m.back_at < EXCLUDED.off_at THEN NULL ELSE m.back_at END,
          back_how = CASE WHEN m.back_at IS NOT NULL AND m.back_at < EXCLUDED.off_at THEN NULL ELSE m.back_how END,
          back_by = CASE WHEN m.back_at IS NOT NULL AND m.back_at < EXCLUDED.off_at THEN NULL ELSE m.back_by END;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_marketing_off_record() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_marketing_off_record ON public.app_whatsapp_broadcast_recipients;
CREATE TRIGGER wa_marketing_off_record AFTER INSERT OR UPDATE OF status, error ON public.app_whatsapp_broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_marketing_off_record();

-- The customer's START brings marketing back too, as it ends a stop.
CREATE OR REPLACE FUNCTION app_private.wa_marketing_back_on_start() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.how = 'keyword' THEN
    UPDATE public.app_whatsapp_marketing_off SET back_at = NEW.back_at, back_how = 'keyword', back_by = NULL
     WHERE chat_wid = NEW.chat_wid AND back_at IS NULL AND off_at <= NEW.back_at;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_marketing_back_on_start() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_marketing_back_on_start ON public.app_whatsapp_opt_backs;
CREATE TRIGGER wa_marketing_back_on_start AFTER INSERT ON public.app_whatsapp_opt_backs
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_marketing_back_on_start();

-- A person brings marketing back for a conversation they can open, with the access that undoes a stop.
CREATE OR REPLACE FUNCTION public.app_wa_marketing_back(p_chat_wid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_records uuid[] := app_private.wa_chat_records(p_chat_wid);
BEGIN
  IF NOT app_private.has('sales', 'conversations.send') THEN RAISE EXCEPTION 'Conversation permission required' USING ERRCODE = '42501'; END IF;
  -- Read as the person: only a conversation their own row security shows them.
  IF NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = ANY (v_records)) THEN
    RAISE EXCEPTION 'Conversation access denied' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.wa_marketing_back_person(p_chat_wid);
END $$;
CREATE OR REPLACE FUNCTION app_private.wa_marketing_back_person(p_chat_wid text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_found boolean;
BEGIN
  -- The public wrapper checks the conversation; this checks the permission again, as it runs with the owner's rights.
  IF NOT app_private.has('sales', 'conversations.send') THEN
    RAISE EXCEPTION 'Conversation permission required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.app_whatsapp_marketing_off SET back_at = now(), back_how = 'person', back_by = app_private.app_user_id()
   WHERE chat_wid = p_chat_wid AND back_at IS NULL;
  v_found := FOUND;
  RETURN jsonb_build_object('back', v_found OR EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off WHERE chat_wid = p_chat_wid AND back_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off WHERE chat_wid = p_chat_wid));
END $$;
REVOKE ALL ON FUNCTION app_private.wa_marketing_back_person(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_marketing_back_person(text) TO authenticated;
REVOKE ALL ON FUNCTION public.app_wa_marketing_back(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_wa_marketing_back(text) TO authenticated;

-- Whether this broadcast's template is a marketing one (its line's account, name and language).
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_marketing(p_broadcast uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT t.category = 'MARKETING' FROM public.app_whatsapp_broadcasts b
    JOIN public.app_whatsapp_cloud_lines l ON l.session_name = b.session_name
    JOIN public.app_whatsapp_templates t ON t.waba_id = l.waba_id AND t.name = b.template_name AND t.language = b.template_language
   WHERE b.id = p_broadcast LIMIT 1), false)
$$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_marketing(uuid) FROM PUBLIC, anon, authenticated;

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

-- The claim skips them at their turn for a marketing template, in the share it checks and in the rows it takes.
SELECT pg_temp.fn_patch('public.app_whatsapp_broadcast_claim(integer)',
  $p$                  WHEN app_private.whatsapp_chat_client_retired(next.chat_record_id) THEN 'client_retired' END AS reason$p$,
  $p$                  WHEN app_private.whatsapp_chat_client_retired(next.chat_record_id) THEN 'client_retired'
                  WHEN EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off m WHERE m.chat_wid = next.chat_wid AND m.back_at IS NULL)
                       AND app_private.wa_broadcast_marketing(next.broadcast_id) THEN 'marketing_off' END AS reason$p$,
  $p$       AND NOT app_private.whatsapp_chat_client_retired(due.chat_record_id)$p$,
  $p$       AND NOT app_private.whatsapp_chat_client_retired(due.chat_record_id)
       AND NOT (EXISTS (SELECT 1 FROM public.app_whatsapp_marketing_off m WHERE m.chat_wid = due.chat_wid AND m.back_at IS NULL)
                AND app_private.wa_broadcast_marketing(due.broadcast_id))$p$);

COMMIT;
