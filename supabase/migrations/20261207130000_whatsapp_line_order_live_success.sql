-- Wassel line orders: two answers the phone robot needs (control/whatsapp/lineService).
--   1. "Already live" is success. The company moves an order to live by itself when its gateway reports WORKING
--      (app_private.wa_line_order_working), often seconds before the robot reports checking_number. That report was
--      refused as an invalid transition (live to checking_number), so the robot handed a working line to a person
--      (order 510f50f2, 6 Dec 2026). Now registered / linking / checking_number on a live order are recorded and
--      answered with the live order.
--   2. A second code. WhatsApp can accept the code (or the PIN) and then ask for another one (a number that had
--      WhatsApp on another phone). code_checking may now go back to waiting_for_code, so the client is asked again.
-- Both functions are replaced whole (same signatures and grants). Forward only.

CREATE OR REPLACE FUNCTION app_private.wa_line_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_from NOT IN ('cancelled', 'number_banned') AND p_to = 'cancelled' THEN true
    WHEN p_from NOT IN ('cancelled', 'number_banned') AND p_to = 'number_banned' THEN true
    WHEN p_from = 'needs_help' THEN p_to IN ('phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'live')
    WHEN p_from = 'ordered' THEN p_to IN ('phone_ready', 'needs_help')
    WHEN p_from = 'phone_ready' THEN p_to IN ('number_sent', 'needs_help')
    WHEN p_from = 'number_sent' THEN p_to IN ('waiting_for_code', 'needs_help')
    -- A Wassel person types the code on the phone: WhatsApp accepts it (registered), asks for
    -- the PIN, or refuses it, with no separate checking step in between.
    WHEN p_from = 'waiting_for_code' THEN p_to IN ('code_checking', 'registered', 'pin_needed', 'wrong_code', 'code_expired', 'needs_help')
    -- WhatsApp can accept a code (or the PIN) and ask for a second code: the client is asked again.
    WHEN p_from = 'code_checking' THEN p_to IN ('pin_needed', 'registered', 'wrong_code', 'code_expired', 'needs_help', 'waiting_for_code')
    WHEN p_from = 'pin_needed' THEN p_to IN ('code_checking', 'registered', 'code_expired', 'needs_help')
    WHEN p_from = 'wrong_code' THEN p_to IN ('waiting_for_code', 'needs_help')
    WHEN p_from = 'code_expired' THEN p_to IN ('waiting_for_code', 'needs_help')
    WHEN p_from = 'registered' THEN p_to IN ('linking', 'needs_help')
    WHEN p_from = 'linking' THEN p_to IN ('checking_number', 'needs_help')
    WHEN p_from = 'checking_number' THEN p_to IN ('live', 'needs_help')
    ELSE false
  END
$$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_line_order_advance(p_order uuid, p_state text, p_event_id text, p_detail jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders; v_state text := p_state; v_attempts integer;
  v_reason text; v_connection text;
BEGIN
  IF p_event_id IS NULL OR char_length(p_event_id) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'event_id is required' USING ERRCODE = 'WS422'; END IF;
  IF p_detail IS NULL OR jsonb_typeof(p_detail) <> 'object' THEN RAISE EXCEPTION 'detail must be an object' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_line_order_events WHERE order_id = p_order AND event_id = p_event_id) THEN RETURN to_jsonb(v_order); END IF;
  IF v_order.state = v_state THEN
    INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state) VALUES (p_order, p_event_id, v_state);
    RETURN to_jsonb(v_order);
  END IF;
  -- The company moves a Wassel line to live by itself once its gateway reports WORKING, often before the line service
  -- says registered, linking or checking_number. Those late steps are then success: recorded, not refused, and the
  -- order stays live. The answer carries the live order, so the line service closes its own order too.
  IF v_order.state = 'live' AND v_state IN ('registered', 'linking', 'checking_number') THEN
    INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state) VALUES (p_order, p_event_id, 'live');
    RETURN to_jsonb(v_order);
  END IF;
  v_attempts := v_order.attempts;
  IF v_order.state IN ('code_checking', 'waiting_for_code') AND v_state = 'wrong_code' THEN
    v_attempts := v_order.attempts + 1;
    IF v_attempts >= 3 THEN v_state := 'needs_help'; END IF;
  END IF;
  IF v_order.state = 'wrong_code' AND v_order.attempts >= 3 AND v_state = 'waiting_for_code' THEN v_state := 'needs_help'; END IF;
  IF NOT app_private.wa_line_transition_allowed(v_order.state, v_state) THEN
    RAISE EXCEPTION 'Invalid WhatsApp line-order transition: % to %', v_order.state, v_state USING ERRCODE = 'WS409';
  END IF;
  IF v_state IN ('cancelled', 'number_banned') THEN
    RETURN app_private.wa_line_order_close(p_order, coalesce(nullif(p_detail ->> 'reason', ''), v_state), true, v_state);
  END IF;
  v_reason := CASE WHEN v_state IN ('wrong_code', 'code_expired', 'needs_help')
    THEN coalesce(nullif(p_detail ->> 'reason', ''), nullif(p_detail ->> 'failure_reason', ''), v_order.failure_reason, v_state) ELSE NULL END;
  v_connection := v_order.connection_session;
  IF p_detail ? 'connection_session' THEN v_connection := nullif(p_detail ->> 'connection_session', ''); END IF;
  INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state) VALUES (p_order, p_event_id, v_state);
  UPDATE public.app_whatsapp_line_orders SET state = v_state, attempts = v_attempts, failure_reason = v_reason,
    connection_session = v_connection, last_event_id = p_event_id, updated_at = now(),
    code_entry = CASE WHEN p_detail ->> 'code_entry' IN ('person', 'app') THEN p_detail ->> 'code_entry' ELSE code_entry END
   WHERE id = p_order RETURNING * INTO v_order;
  IF v_state IN ('registered', 'linking') THEN
    v_connection := app_private.wa_line_order_prepare_connection(p_order, nullif(p_detail ->> 'session_prefix', ''));
    SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order;
  END IF;
  RETURN to_jsonb(v_order);
END $$;

NOTIFY pgrst, 'reload schema';
