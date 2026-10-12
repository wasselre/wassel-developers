-- Maqsam calls through the capture queue (owner, 2026-10-12).
--
-- The automatic Maqsam import stages up to 100 calls per database call with
-- an 8-second limit. Each call log ran the whole Level Zero capture inline
-- (zz_alk_capture_call: find/create the client, the call obligation, missed-
-- call callbacks, routing, notifications) — about 1.1 s per call, while the
-- phone_calls record itself takes about 8 ms. Every page since 2026-10-11
-- 18:55 Riyadh hit the statement timeout and was retried forever, so no call
-- arrived after 18:24.
--
-- Like ManyChat (20261012100000), the call-log trigger now only queues the
-- call (alk_capture_queue.call_log_id); alkhoyool_private.capture_drain_one()
-- runs alkhoyool_private.capture_call on the stored row — calls first, in the
-- order they were saved, then ManyChat items in ManyChat order. The trigger's
-- condition (not during a client-link-only import) still decides at save
-- time; a later status change queues the call again. Deadlines count from the
-- call's own times, as before.
BEGIN;

ALTER TABLE public.alk_capture_queue
  ADD COLUMN call_log_id uuid UNIQUE,
  ALTER COLUMN account_id DROP NOT NULL, ALTER COLUMN contact_id DROP NOT NULL, ALTER COLUMN channel DROP NOT NULL,
  ALTER COLUMN source_key DROP NOT NULL, ALTER COLUMN sort_id DROP NOT NULL,
  ADD CONSTRAINT alk_capture_queue_one_source CHECK ((call_log_id IS NULL) = (source_key IS NOT NULL));
CREATE INDEX alk_capture_queue_calls ON public.alk_capture_queue (id) WHERE call_log_id IS NOT NULL AND attempts < 5;

CREATE OR REPLACE FUNCTION alkhoyool_private.capture_call_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  BEGIN
    INSERT INTO public.alk_capture_queue(call_log_id) VALUES (NEW.id) ON CONFLICT (call_log_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'alk_capture_queue', 'kind', 'enqueue_call',
      'call_id', NEW.id, 'error', SQLERRM, 'sqlstate', SQLSTATE));
  END;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION alkhoyool_private.capture_drain_one() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE q public.alk_capture_queue; i public.alkhoyool_manychat_items; cl public.call_logs;
BEGIN
  -- Calls first (independent of ManyChat order), in the order they were saved.
  SELECT * INTO q FROM public.alk_capture_queue WHERE call_log_id IS NOT NULL AND attempts < 5 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF q.id IS NOT NULL THEN
    SELECT * INTO cl FROM public.call_logs WHERE id = q.call_log_id;
    BEGIN
      IF cl.id IS NOT NULL THEN PERFORM alkhoyool_private.capture_call(cl); END IF;
      DELETE FROM public.alk_capture_queue WHERE id = q.id;
      RETURN 'done';
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.alk_capture_queue SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = q.id;
      PERFORM alkhoyool_private.lz_alert('level_zero_capture_failed', 'error', jsonb_build_object('source', 'call_logs', 'kind', 'drain',
        'call_id', q.call_log_id, 'attempt', q.attempts + 1, 'error', SQLERRM, 'sqlstate', SQLSTATE));
      RETURN 'failed';
    END;
  END IF;

  SELECT * INTO q FROM public.alk_capture_queue WHERE call_log_id IS NULL AND attempts < 5 ORDER BY sort_id, id LIMIT 1 FOR UPDATE SKIP LOCKED;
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

COMMIT;
