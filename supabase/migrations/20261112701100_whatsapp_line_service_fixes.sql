-- Two line-service ordering fixes.
-- 1. A cancel never leaves before its order's create. While the create is undelivered (backing off after a
--    failed try, or not tried yet), the cancel stays queued, so the line service always learns of an order
--    before it is told the order is cancelled. A create the line service rejected outright
--    (last_error 'line_service_rejected': 400, 409, 410 or 422) no longer holds its cancel back, and once the
--    order has a cancel that create is never sent again.
-- 2. Line-probe replays are recognised in the database, not in one server instance's memory. Signed probes are
--    accepted only within five minutes of the server clock, so each line keeps the ids it saw in the last ten
--    minutes in one row (app_whatsapp_line_probe_seen), trimmed on every write: bounded, and no row is deleted.
--    A failed observation raises, which rolls back the id; a stale probe (the line already has a newer state)
--    is acknowledged as applied=false, so the control plane stops retrying it.
-- Same signatures for existing functions; one new table and two new service-only functions.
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
     -- A create the line service rejected is never sent again once the order has a cancel: it would bring a
     -- cancelled order back to life at the line service.
     AND NOT (o.action = 'create' AND coalesce(o.last_error, '') = 'line_service_rejected' AND EXISTS (
       SELECT 1 FROM public.app_whatsapp_line_order_outbox x WHERE x.order_id = o.order_id AND x.action = 'cancel'))
     -- A cancel waits for its order's create to be delivered.
     AND NOT (o.action = 'cancel' AND EXISTS (
       SELECT 1 FROM public.app_whatsapp_line_order_outbox c
        WHERE c.order_id = o.order_id AND c.action = 'create' AND c.delivered_at IS NULL
          AND coalesce(c.last_error, '') <> 'line_service_rejected'))
   ORDER BY o.created_at, o.id
$$;

-- True while any create or cancel of this order is still undelivered (withheld or backing off), so the
-- person who cancelled is told the line service has not heard yet.
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_order_outbox_waiting(p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_whatsapp_line_order_outbox WHERE order_id = p_order AND delivered_at IS NULL)
$$;

CREATE TABLE IF NOT EXISTS public.app_whatsapp_line_probe_seen (
  session_name text PRIMARY KEY,
  recent jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(recent) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_probe_seen ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_probe_seen FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_probe_seen TO service_role;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_probe_observe(
  p_event_id text, p_session text, p_status text, p_at timestamptz DEFAULT NULL, p_detail jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_event text := btrim(coalesce(p_event_id, '')); v_recent jsonb; v_at timestamptz := least(coalesce(p_at, now()), now());
BEGIN
  IF v_event = '' OR length(v_event) > 200 THEN RAISE EXCEPTION 'A probe event id is required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c WHERE c.session_name = p_session) THEN
    RAISE EXCEPTION 'Line state was not recorded: unknown line' USING ERRCODE = 'WS503';
  END IF;
  INSERT INTO public.app_whatsapp_line_probe_seen(session_name) VALUES (p_session) ON CONFLICT (session_name) DO NOTHING;
  -- One writer per line at a time: a concurrent copy of the same event waits here and then sees it.
  SELECT s.recent INTO v_recent FROM public.app_whatsapp_line_probe_seen s WHERE s.session_name = p_session FOR UPDATE;
  IF v_recent ? v_event THEN RETURN jsonb_build_object('recorded', true, 'replayed', true, 'applied', false); END IF;
  -- Keep only ids seen in the last ten minutes (twice the signature window).
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO v_recent
    FROM jsonb_each_text(v_recent) e WHERE e.value::timestamptz > now() - interval '10 minutes';
  IF NOT public.app_whatsapp_line_observe(p_session, p_status, 'probe', p_at, p_detail) THEN
    IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_line_state st WHERE st.session_name = p_session AND st.status_at > v_at) THEN
      -- Not applied and not stale: raising rolls back, so a retry of the same event is observed.
      RAISE EXCEPTION 'Line state was not recorded' USING ERRCODE = 'WS503';
    END IF;
    -- Stale: the line already has a newer state. Remember the id and acknowledge it.
    UPDATE public.app_whatsapp_line_probe_seen SET recent = v_recent || jsonb_build_object(v_event, now()), updated_at = now()
     WHERE session_name = p_session;
    RETURN jsonb_build_object('recorded', true, 'replayed', false, 'applied', false);
  END IF;
  UPDATE public.app_whatsapp_line_probe_seen SET recent = v_recent || jsonb_build_object(v_event, now()), updated_at = now()
   WHERE session_name = p_session;
  RETURN jsonb_build_object('recorded', true, 'replayed', false, 'applied', true);
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_outbox_pending(uuid), public.app_whatsapp_line_order_outbox_waiting(uuid),
  public.app_whatsapp_line_probe_observe(text, text, text, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_outbox_pending(uuid), public.app_whatsapp_line_order_outbox_waiting(uuid),
  public.app_whatsapp_line_probe_observe(text, text, text, timestamptz, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
