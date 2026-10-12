-- ManyChat capture moves out of the collector's write (owner, 2026-10-12).
--
-- Since capture went live (2026-10-11), every new ManyChat message ran the
-- whole Level Zero capture inside the collector's page upsert: find or create
-- the client (a scan of every client computing ksa_phone_canon), the reply
-- obligation, routing, notifications. One message took 0.6–17 s; the
-- collector allows a page of up to 100 rows 10 s, so after a burst every page
-- timed out, was retried whole and failed again — the mirror stopped at
-- 2026-10-11 19:01 Riyadh and the WhatsApp numbers showed "no reply" for
-- chats that were answered in ManyChat.
--
--   1. records gets an index on (model_id, ksa_phone_canon(phone_number)):
--      finding a client by phone no longer scans every client.
--   2. The ManyChat item triggers only queue the item (alk_capture_queue):
--      the Level Zero capture and the ManyChat signals (20261011093000,
--      whose reply credit needs the capture first) are both run by
--      alkhoyool_private.capture_drain(), capture then signals, in ManyChat
--      order, committing after each item so the sales transaction
--      lock is held only for that item; pg_cron calls it every 15 seconds
--      (one run at a time, 45-second budget). Deadlines still count from when
--      the customer's message arrived (occurred_at), so a queued message is
--      measured exactly as before.
--   3. A failed item is retried (5 attempts) and alerted; a queue older than
--      5 minutes raises level_zero_capture_lag.
BEGIN;

-- ---------------------------------------------------------------- 1. index
CREATE INDEX IF NOT EXISTS alk_records_model_phone_canon
  ON public.records (model_id, public.ksa_phone_canon(data->>'phone_number'));

-- ---------------------------------------------------------------- 2. queue
CREATE TABLE public.alk_capture_queue (
  id bigserial PRIMARY KEY,
  account_id text NOT NULL,
  contact_id text NOT NULL,
  channel text NOT NULL,
  source_key text NOT NULL,
  sort_id bigint NOT NULL,
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  UNIQUE (account_id, contact_id, channel, source_key)
);
CREATE INDEX alk_capture_queue_order ON public.alk_capture_queue (sort_id, id) WHERE attempts < 5;
ALTER TABLE public.alk_capture_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_capture_queue FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.alk_capture_queue_id_seq FROM anon, authenticated;

-- The capture steps the item trigger used to run inline (20261010200200),
-- unchanged, for one stored item.
CREATE FUNCTION alkhoyool_private.capture_manychat_process(p public.alkhoyool_manychat_items) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p.channel <> 'whatsapp' THEN RETURN; END IF;
  IF p.item_kind = 'system' THEN
    BEGIN
      PERFORM alkhoyool_private.capture_manychat_signal(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'signal',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
    BEGIN
      PERFORM alkhoyool_private.lead_mark_event(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'lead_mark',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
    RETURN;
  END IF;
  IF p.item_kind <> 'message' OR p.direction IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM alkhoyool_private.capture_manychat(p);
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items',
      'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  IF p.direction = 'in' THEN
    BEGIN
      PERFORM alkhoyool_private.lead_mark_message(p);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alkhoyool_manychat_items', 'kind', 'lead_mark',
        'contact_id', p.contact_id, 'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
  END IF;
END $$;

-- The ManyChat signals step the zz_alk_manychat_signals trigger ran inline
-- (20261011093000 mc_item_trigger), unchanged, for one stored item.
CREATE FUNCTION alkhoyool_private.mc_item_process(p public.alkhoyool_manychat_items) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m jsonb := coalesce(p.payload->'model', '{}'::jsonb);
BEGIN
  BEGIN
    IF p.item_kind = 'message' AND p.direction = 'out' AND p.payload->>'bot' = 'false' THEN
      PERFORM alkhoyool_private.mc_agent_seen(p.account_id, p.payload->'senderSource'->>'user_id', p.payload->'senderSource'->>'user_name', p.occurred_at);
      PERFORM alkhoyool_private.mc_credit_reply(p.account_id||':'||p.contact_id||':'||p.source_event_id);
    ELSIF p.item_kind = 'system' AND p.payload->>'sourceEventType' IN ('assign','reassign','unassign') THEN
      PERFORM alkhoyool_private.mc_agent_seen(p.account_id, m->>'to_user_id', m->>'to_user_name', p.occurred_at);
      PERFORM alkhoyool_private.mc_agent_seen(p.account_id, m->>'from_user_id', m->>'from_user_name', p.occurred_at);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'agent', 'contact_id', p.contact_id,
      'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  IF p.item_kind = 'system' AND p.payload->>'sourceEventType' IN ('tag_added','user_cuf_set') THEN
    BEGIN
      PERFORM alkhoyool_private.mc_apply_event(p, true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM alkhoyool_private.lz_alert('manychat_signal_failed', 'error', jsonb_build_object('kind', 'signal', 'contact_id', p.contact_id,
        'source_event_id', p.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    END;
  END IF;
END $$;
DROP TRIGGER IF EXISTS zz_alk_manychat_signals ON public.alkhoyool_manychat_items;

-- The trigger: queue only (milliseconds), never fail the collector's write.
CREATE OR REPLACE FUNCTION alkhoyool_private.capture_manychat_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.item_kind = 'message' AND NEW.direction IS NULL THEN RETURN NULL; END IF;
  BEGIN
    INSERT INTO public.alk_capture_queue(account_id, contact_id, channel, source_key, sort_id)
    VALUES (NEW.account_id, NEW.contact_id, NEW.channel, NEW.source_key, NEW.sort_id)
    ON CONFLICT (account_id, contact_id, channel, source_key) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alk_capture_queue', 'kind', 'enqueue',
      'contact_id', NEW.contact_id, 'source_event_id', NEW.source_event_id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

-- One queued item, in its own transaction step (called by the drain).
CREATE FUNCTION alkhoyool_private.capture_drain_one() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE q public.alk_capture_queue; i public.alkhoyool_manychat_items;
BEGIN
  SELECT * INTO q FROM public.alk_capture_queue WHERE attempts < 5 ORDER BY sort_id, id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF q.id IS NULL THEN RETURN 'empty'; END IF;
  SELECT * INTO i FROM public.alkhoyool_manychat_items
   WHERE account_id = q.account_id AND contact_id = q.contact_id AND channel = q.channel AND source_key = q.source_key;
  BEGIN
    IF i.source_key IS NOT NULL THEN
      PERFORM alkhoyool_private.capture_manychat_process(i);
      PERFORM alkhoyool_private.mc_item_process(i);
    END IF;
    DELETE FROM public.alk_capture_queue WHERE id = q.id;
    RETURN 'done';
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.alk_capture_queue SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = q.id;
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alk_capture_queue', 'kind', 'drain',
      'contact_id', q.contact_id, 'source_key', q.source_key, 'attempt', q.attempts + 1, 'error', SQLERRM, 'sqlstate', SQLSTATE));
    RETURN 'failed';
  END;
END $$;

-- The drain: commits after every item; one run at a time; bounded.
-- (A procedure without SECURITY DEFINER / SET so it may COMMIT; it runs as the
-- pg_cron job owner and calls the definer functions above.)
CREATE PROCEDURE alkhoyool_private.capture_drain(p_budget_seconds integer DEFAULT 45, p_max integer DEFAULT 2000)
LANGUAGE plpgsql
AS $$
DECLARE started timestamptz := clock_timestamp(); n integer := 0; r text; oldest timestamptz;
BEGIN
  IF NOT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtextextended('alk-capture-drain', 0)) THEN RETURN; END IF;
  LOOP
    EXIT WHEN n >= p_max OR clock_timestamp() - started > make_interval(secs => p_budget_seconds);
    r := alkhoyool_private.capture_drain_one();
    COMMIT;
    EXIT WHEN r = 'empty';
    n := n + 1;
  END LOOP;
  SELECT min(q.enqueued_at) INTO oldest FROM public.alk_capture_queue q WHERE q.attempts < 5;
  IF oldest < now() - interval '5 minutes' THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_lag', 'warning', jsonb_build_object('oldest_enqueued_at', oldest,
      'queued', (SELECT count(*) FROM public.alk_capture_queue q WHERE q.attempts < 5)));
  END IF;
  COMMIT;
  PERFORM pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended('alk-capture-drain', 0));
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.capture_manychat_process(public.alkhoyool_manychat_items), alkhoyool_private.mc_item_process(public.alkhoyool_manychat_items),
  alkhoyool_private.capture_drain_one()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON PROCEDURE alkhoyool_private.capture_drain(integer, integer) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- 3. schedule
DO $cron$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'alk-capture-drain';
    PERFORM cron.schedule('alk-capture-drain', '15 seconds', 'CALL alkhoyool_private.capture_drain()');
  END IF;
END $cron$;

COMMIT;
