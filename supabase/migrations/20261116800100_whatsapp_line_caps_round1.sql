-- Wassel-line limits, review round 1 (Sales V1 S3). Every limit set in Wassel HQ now has an effect.
--
-- 1. Grace days: how many days a Wassel line keeps sending automated messages while the wallet is owed. From
--    then on the assistant's new messages wait (`line_paused_billing`), exactly as a paused subscription already
--    makes them wait; replies to a customer who wrote in the last 24 hours and people's own messages are never
--    stopped. The wallet's own 30-day rule (20261112100003: the WhatsApp line subscription itself is paused after
--    30 days owed) is a different rule and stays as it is.
-- 2. The gentle period starts when a line first went live (the order's first `live` event), not when the order
--    row last changed. A line connected without an order starts it at the first time the line was seen WORKING
--    (new column app_whatsapp_line_state.first_working_at, set by a trigger only for a line never seen WORKING
--    before). A line that was already working before this release has no such time: its first recorded message
--    stands in, and with no message it has no gentle period, so no existing line is put back into one. No
--    existing row is rewritten.
-- 3. Wrong two-step PINs are counted on the order (`wrong_pins`) so the client sees which attempt it was.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_line_orders
  ADD COLUMN IF NOT EXISTS wrong_pins integer NOT NULL DEFAULT 0 CHECK (wrong_pins BETWEEN 0 AND 10);

ALTER TABLE public.app_whatsapp_line_state ADD COLUMN IF NOT EXISTS first_working_at timestamptz;

CREATE OR REPLACE FUNCTION app_private.wa_line_state_first_working() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.first_working_at IS NOT NULL THEN NEW.first_working_at := OLD.first_working_at; RETURN NEW; END IF;
  -- Only a line never seen WORKING before gets one (an older line has last_good_at already).
  IF NEW.first_working_at IS NULL AND NEW.status = 'WORKING'
     AND (TG_OP = 'INSERT' OR OLD.last_good_at IS NULL) THEN
    NEW.first_working_at := coalesce(NEW.status_at, now());
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS app_whatsapp_line_state_first_working ON public.app_whatsapp_line_state;
CREATE TRIGGER app_whatsapp_line_state_first_working BEFORE INSERT OR UPDATE ON public.app_whatsapp_line_state
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_line_state_first_working();

-- When a line's gentle period started: its order's first `live` event, else its first WORKING time, else (a line
-- working before this release) its first recorded message; NULL means no gentle period.
CREATE OR REPLACE FUNCTION app_private.wa_line_live_since(p_session text) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(
    (SELECT min(e.created_at) FROM public.app_whatsapp_line_order_events e
       JOIN public.app_whatsapp_line_orders o ON o.id = e.order_id
      WHERE o.connection_session = p_session AND e.state = 'live'),
    (SELECT s.first_working_at FROM public.app_whatsapp_line_state s WHERE s.session_name = p_session),
    (SELECT min(m.date) FROM public.chat_messages m WHERE m.device_id = p_session));
$$;

-- 20261116800000's body, with the gentle period from wa_line_live_since.
CREATE OR REPLACE FUNCTION app_private.wa_agent_new_contact_cap(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_settings jsonb; v_cap integer; v_gentle integer; v_days integer; v_live timestamptz;
BEGIN
  IF to_regclass('public.app_whatsapp_line_service_settings') IS NULL
     OR to_regclass('public.app_whatsapp_line_orders') IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.device_id = p_session AND m.chat_wid = p_chat AND m.flow = 'in') THEN RETURN false; END IF;
  v_settings := app_private.wa_line_caps(p_session);
  IF v_settings IS NULL THEN RETURN false; END IF;
  v_cap := (v_settings ->> 'new_contact_daily_cap')::integer;
  v_gentle := (v_settings ->> 'gentle_new_contact_daily_cap')::integer;
  v_days := coalesce((v_settings ->> 'gentle_period_days')::integer, 0);
  v_live := app_private.wa_line_live_since(p_session);
  IF v_live IS NOT NULL AND p_at < v_live + make_interval(days => v_days) THEN v_cap := least(v_gentle, v_cap); END IF;
  IF v_cap IS NULL THEN RETURN false; END IF;
  RETURN (SELECT count(DISTINCT h.chat_wid) FROM public.chat_messages h
    WHERE h.device_id = p_session AND h.chat_wid <> p_chat AND h.flow = 'out'
      AND h.date >= ((p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date::timestamp AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))
      AND h.date < (((p_at AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))::date + 1)::timestamp AT TIME ZONE app_private.ws_tz(app_private.workspace_of_kind('sales')))
      AND coalesce(h.ack, '') <> 'failed'
      AND coalesce(h.kind, '') NOT IN ('reaction', 'revoked', 'notification', 'call_log', 'protocol')
      AND NOT EXISTS (SELECT 1 FROM public.chat_messages i WHERE i.device_id = h.device_id AND i.chat_wid = h.chat_wid AND i.flow = 'in' AND i.date <= h.date)
  ) >= v_cap;
END $$;

-- 20261112700500's body, plus grace days: a live Wassel line whose subscription is owed waits once the wallet
-- has been owed for longer than the line's grace days.
CREATE OR REPLACE FUNCTION app_private.wa_agent_billing_paused(p_session text, p_chat text, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order uuid; v_paused boolean; v_owed boolean; v_since timestamptz; v_grace integer;
BEGIN
  IF app_private.wa_agent_recent_inbound(p_session, p_chat, p_at) THEN RETURN false; END IF;
  IF to_regprocedure('public.app_wallet_status()') IS NULL
     OR to_regclass('public.app_subscriptions') IS NULL
     OR to_regclass('public.app_whatsapp_line_orders') IS NULL THEN RETURN false; END IF;
  FOR v_order IN
    SELECT o.id FROM public.app_whatsapp_line_orders o
     WHERE o.connection_session = p_session AND o.state = 'live'
  LOOP
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.app_subscriptions WHERE ref = $1 AND state = ''paused''),
                    EXISTS (SELECT 1 FROM public.app_subscriptions WHERE ref = $1 AND state = ''owed'' AND NOT shadow)'
      INTO v_paused, v_owed USING 'wa_line:' || v_order::text;
    IF coalesce(v_paused, false) THEN
      EXECUTE 'SELECT public.app_wallet_status()';
      RETURN true;
    END IF;
    IF coalesce(v_owed, false) AND to_regclass('public.app_wallet') IS NOT NULL THEN
      EXECUTE 'SELECT grace_since FROM public.app_wallet WHERE id' INTO v_since;
      v_grace := coalesce((app_private.wa_line_caps(p_session) ->> 'grace_days')::integer, 7);
      IF v_since IS NOT NULL AND p_at >= v_since + make_interval(days => v_grace) THEN RETURN true; END IF;
    END IF;
  END LOOP;
  RETURN false;
END $$;

-- Service role only (the signed callback): record which wrong PIN this was. Repeats never lower it.
CREATE OR REPLACE FUNCTION public.app_whatsapp_line_order_pin_attempt(p_order uuid, p_attempt integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_pins integer;
BEGIN
  IF p_attempt IS NULL OR p_attempt < 1 OR p_attempt > 10 THEN RAISE EXCEPTION 'invalid_attempt' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_whatsapp_line_orders SET wrong_pins = greatest(wrong_pins, p_attempt), updated_at = now()
   WHERE id = p_order RETURNING wrong_pins INTO v_pins;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  RETURN v_pins;
END $$;

REVOKE ALL ON FUNCTION app_private.wa_line_state_first_working(), app_private.wa_line_live_since(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_pin_attempt(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_pin_attempt(uuid, integer) TO service_role;
