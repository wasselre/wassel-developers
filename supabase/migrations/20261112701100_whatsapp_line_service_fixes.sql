-- Two line-service ordering fixes.
-- 1. A cancel never leaves before its order's create. While the create is undelivered (backing off after a
--    failed try, or not tried yet), the cancel stays queued, so the line service always learns of an order
--    before it is told the order is cancelled.
-- 2. Line-probe replays are recognised in the database, not in one server instance's memory: the event id
--    and the line observation are recorded in one call. A failed observation leaves the id unrecorded, so
--    the control plane's retry is applied. Nothing is deleted: a failed observation raises, which rolls
--    back the id it just recorded.
-- Same signatures for existing functions; one new table and one new service-only function.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_order_outbox_pending(p_order uuid DEFAULT NULL)
RETURNS SETOF public.app_whatsapp_line_order_outbox
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT o.* FROM public.app_whatsapp_line_order_outbox o
   WHERE o.delivered_at IS NULL AND (p_order IS NULL OR o.order_id = p_order)
     -- Back off: 1, 2, 4 … minutes after each failed try, at most an hour apart.
     AND (o.attempted_at IS NULL OR o.attempted_at < now() - make_interval(mins => least(60, power(2, least(o.attempts, 6))::int)))
     -- A cancel waits for its order's create to be delivered.
     AND NOT (o.action = 'cancel' AND EXISTS (
       SELECT 1 FROM public.app_whatsapp_line_order_outbox c
        WHERE c.order_id = o.order_id AND c.action = 'create' AND c.delivered_at IS NULL))
   ORDER BY o.created_at, o.id
$$;

CREATE TABLE IF NOT EXISTS public.app_whatsapp_line_probe_events (
  event_id text PRIMARY KEY CHECK (length(event_id) BETWEEN 1 AND 200),
  session_name text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_probe_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_probe_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_probe_events TO service_role;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_probe_observe(
  p_event_id text, p_session text, p_status text, p_at timestamptz DEFAULT NULL, p_detail jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_event text := btrim(coalesce(p_event_id, ''));
BEGIN
  IF v_event = '' OR length(v_event) > 200 THEN RAISE EXCEPTION 'A probe event id is required'; END IF;
  INSERT INTO public.app_whatsapp_line_probe_events(event_id, session_name) VALUES (v_event, coalesce(p_session, ''))
  ON CONFLICT (event_id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('recorded', true, 'replayed', true); END IF;
  IF NOT public.app_whatsapp_line_observe(p_session, p_status, 'probe', p_at, p_detail) THEN
    -- Not applied: raising rolls back the recorded id, so a retry of the same event is observed.
    RAISE EXCEPTION 'Line state was not recorded' USING ERRCODE = 'WS503';
  END IF;
  RETURN jsonb_build_object('recorded', true, 'replayed', false);
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_outbox_pending(uuid),
  public.app_whatsapp_line_probe_observe(text, text, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_outbox_pending(uuid),
  public.app_whatsapp_line_probe_observe(text, text, text, timestamptz, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
