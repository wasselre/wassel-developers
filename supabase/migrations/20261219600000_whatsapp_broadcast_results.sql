-- Campaign results per recipient (docs/whatsapp/workspace.md, «الحملات»).
--
-- Before this file a broadcast's results were counts by status, read in pages of 1000 by the browser. Now:
--   * each recipient keeps when Meta said it was delivered, read or failed (delivered_at, read_at, failed_at);
--   * app_whatsapp_broadcast_report gives the counts in one call, with how many wrote back after it reached them;
--   * app_whatsapp_broadcast_recipient_list gives one page of recipients, filtered and searched, newest change first;
--   * app_whatsapp_broadcast_unschedule takes a scheduled broadcast that has not started back to drafts, so it can be
--     edited before it goes (the server releases its wallet hold, wallet-paid Meta only).
-- The two readers run as the caller, so they show only the recipients the existing row rule lets the person see
-- (whatsapp.broadcasts.view or .send, and a conversation they can open). Whether someone wrote back is read by one
-- service helper for those rows only, because the chat history has its own, narrower rules.
-- Additive: three nullable columns, one replaced receipt function (one optional argument more), four new functions.
-- No permission changes: the readers use the broadcasts' own keys, the unschedule is service-only behind the
-- endpoint's whatsapp.broadcasts.send.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_broadcast_recipients ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE public.app_whatsapp_broadcast_recipients ADD COLUMN IF NOT EXISTS read_at timestamptz;
ALTER TABLE public.app_whatsapp_broadcast_recipients ADD COLUMN IF NOT EXISTS failed_at timestamptz;

-- Recipients from before: their last change is the best time known for the state they are in.
UPDATE public.app_whatsapp_broadcast_recipients SET delivered_at = updated_at WHERE status = 'delivered' AND delivered_at IS NULL;
UPDATE public.app_whatsapp_broadcast_recipients SET read_at = updated_at WHERE status = 'read' AND read_at IS NULL;
UPDATE public.app_whatsapp_broadcast_recipients SET failed_at = updated_at WHERE status = 'failed' AND failed_at IS NULL;

-- A receipt from Meta moves the recipient forward and keeps its time: Meta's own when given (never later than now),
-- else now. A read also counts as delivered, at the read's time when the delivery receipt never came.
DROP FUNCTION IF EXISTS public.app_whatsapp_broadcast_ack(text, text, jsonb);
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_ack(p_message_id text, p_status text, p_error jsonb DEFAULT NULL, p_at timestamptz DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_whatsapp_broadcast_recipients r
     SET status = p_status, error = coalesce(p_error, r.error), updated_at = now(),
         delivered_at = CASE WHEN p_status IN ('delivered', 'read') THEN coalesce(r.delivered_at, least(coalesce(p_at, now()), now())) ELSE r.delivered_at END,
         read_at = CASE WHEN p_status = 'read' THEN least(coalesce(p_at, now()), now()) ELSE r.read_at END,
         failed_at = CASE WHEN p_status = 'failed' THEN least(coalesce(p_at, now()), now()) ELSE r.failed_at END
   WHERE r.message_id = p_message_id
     AND ((p_status = 'delivered' AND r.status = 'sent') OR (p_status = 'read' AND r.status IN ('sent', 'delivered'))
          OR (p_status = 'failed' AND r.status = 'sent'));
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_ack(text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_ack(text, text, jsonb, timestamptz) TO service_role;

-- A send that failed before Meta took it (line not active, a refused request) is failed now.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_failed_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status = 'failed' AND NEW.failed_at IS NULL THEN NEW.failed_at := now(); END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_failed_at() FROM PUBLIC;
DROP TRIGGER IF EXISTS wa_broadcast_failed_at ON public.app_whatsapp_broadcast_recipients;
CREATE TRIGGER wa_broadcast_failed_at BEFORE UPDATE OF status ON public.app_whatsapp_broadcast_recipients
  FOR EACH ROW WHEN (NEW.status = 'failed') EXECUTE FUNCTION app_private.wa_broadcast_failed_at();

-- When the customer first wrote in that conversation after the broadcast reached them, or null. Service-side: the
-- chat history has its own rules, so the readers below call it only for recipient rows the caller already sees,
-- and it answers only someone holding a broadcasts key. It gives a time, never a message.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_replied_at(p_record uuid, p_since timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT min(m.date) FROM public.chat_messages m
   WHERE p_record IS NOT NULL AND p_since IS NOT NULL
     AND (app_private.has('whatsapp', 'whatsapp.broadcasts.view') OR app_private.has('whatsapp', 'whatsapp.broadcasts.send'))
     AND m.conversation_record_id = p_record AND m.flow = 'in' AND m.date > p_since;
$$;
REVOKE ALL ON FUNCTION app_private.wa_broadcast_replied_at(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.wa_broadcast_replied_at(uuid, timestamptz) TO authenticated, service_role;

-- The recipients of a broadcast in the result groups the page shows. 'reached' is everyone Meta took (sent,
-- delivered or read); delivered includes read. Runs as the caller.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_report(p_broadcast uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH r AS (
    SELECT x.status, x.chat_record_id, x.sent_at FROM public.app_whatsapp_broadcast_recipients x WHERE x.broadcast_id = p_broadcast
  )
  SELECT jsonb_build_object(
    'total', count(*),
    'waiting', count(*) FILTER (WHERE status IN ('pending', 'sending')),
    'reached', count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read')),
    'delivered', count(*) FILTER (WHERE status IN ('delivered', 'read')),
    'read', count(*) FILTER (WHERE status = 'read'),
    'replied', count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read') AND app_private.wa_broadcast_replied_at(chat_record_id, sent_at) IS NOT NULL),
    'failed', count(*) FILTER (WHERE status = 'failed'),
    'skipped', count(*) FILTER (WHERE status = 'skipped'))
  FROM r;
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_report(uuid) TO authenticated, service_role;

-- One page of a broadcast's recipients. p_filter: all, waiting, reached, delivered, read, replied, failed, skipped.
-- p_search matches the customer's name or digits of the number. Newest change first. Runs as the caller.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_recipient_list(
  p_broadcast uuid, p_filter text DEFAULT 'all', p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE (
  chat_record_id uuid, chat_wid text, name text, status text, error jsonb, sent_at timestamptz, delivered_at timestamptz,
  read_at timestamptz, failed_at timestamptz, replied_at timestamptz, updated_at timestamptz, total bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH q AS (
    SELECT nullif(btrim(coalesce(p_search, '')), '') AS words,
           nullif(regexp_replace(coalesce(p_search, ''), '\D', '', 'g'), '') AS digits
  ), base AS (
    SELECT x.chat_record_id, x.chat_wid, x.name, x.status, x.error, x.sent_at, x.delivered_at, x.read_at, x.failed_at, x.updated_at,
           CASE WHEN x.status IN ('sent', 'delivered', 'read') THEN app_private.wa_broadcast_replied_at(x.chat_record_id, x.sent_at) END AS replied_at
      FROM public.app_whatsapp_broadcast_recipients x, q
     WHERE x.broadcast_id = p_broadcast
       AND (q.words IS NULL OR x.name ILIKE '%' || replace(replace(replace(q.words, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            OR (q.digits IS NOT NULL AND x.chat_wid LIKE '%' || q.digits || '%'))
       AND CASE coalesce(p_filter, 'all')
             WHEN 'waiting' THEN x.status IN ('pending', 'sending')
             WHEN 'reached' THEN x.status IN ('sent', 'delivered', 'read')
             WHEN 'delivered' THEN x.status IN ('delivered', 'read')
             WHEN 'read' THEN x.status = 'read'
             WHEN 'replied' THEN x.status IN ('sent', 'delivered', 'read')
             WHEN 'failed' THEN x.status = 'failed'
             WHEN 'skipped' THEN x.status = 'skipped'
             ELSE true END
  ), kept AS (
    SELECT * FROM base WHERE coalesce(p_filter, 'all') <> 'replied' OR replied_at IS NOT NULL
  )
  SELECT k.chat_record_id, k.chat_wid, k.name, k.status, k.error, k.sent_at, k.delivered_at, k.read_at, k.failed_at,
         k.replied_at, k.updated_at, count(*) OVER () AS total
    FROM kept k
   ORDER BY k.updated_at DESC, k.chat_wid
   LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) OFFSET greatest(0, coalesce(p_offset, 0));
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_recipient_list(uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_recipient_list(uuid, text, text, integer, integer) TO authenticated, service_role;

-- A scheduled broadcast that has not started goes back to drafts, to be edited before it is sent. Under the claim's
-- own lock, so the timer cannot take a recipient meanwhile; refused once anyone was taken or sent (stop it instead)
-- or when the version is not the one the person saw. The audience is chosen again when it is scheduled again, so
-- the waiting and skipped rows go. Returns the broadcast and the wallet hold the server must release (or null).
-- Service-only: /api/whatsapp/cloud-broadcast checks whatsapp.broadcasts.send and releases the hold.
CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_unschedule(p_id uuid, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.app_whatsapp_broadcasts; v_hold text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-broadcast-claim', 0));
  SELECT * INTO b FROM public.app_whatsapp_broadcasts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'broadcast_not_found'; END IF;
  IF b.status <> 'scheduled' THEN RAISE EXCEPTION 'broadcast_not_scheduled'; END IF;
  IF b.version <> p_version THEN RAISE EXCEPTION 'broadcast_changed'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = p_id AND r.status NOT IN ('pending', 'skipped')) THEN
    RAISE EXCEPTION 'broadcast_started';
  END IF;
  v_hold := b.wallet_hold_ref;
  DELETE FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = p_id;
  UPDATE public.app_whatsapp_broadcasts SET status = 'draft', scheduled_at = NULL, total = 0, version = version + 1, updated_at = now(),
         wallet_hold_ref = NULL, wallet_hold_amount = NULL
   WHERE id = p_id RETURNING * INTO b;
  RETURN jsonb_build_object('broadcast', to_jsonb(b), 'hold', v_hold);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_broadcast_unschedule(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_broadcast_unschedule(uuid, integer) TO service_role;

COMMIT;
