-- Wassel line orders: a line that goes live takes incoming messages again.
--   "Stop this line" (app_private.wa_line_order_close with p_pause) switches the line's connection off: pairing and
--   incoming messages. A new order for the same number reuses that connection (wa_line_order_prepare_connection turns
--   pairing back on only), so after the robot linked the line and the order went live, incoming messages stayed off
--   until a person switched them on. Now the moment a Wassel order becomes live (the line service's checklist reaching
--   live, or the gateway reporting WORKING through wa_line_order_working) its own connection takes incoming messages
--   again, and its whatsapp_numbers row, paused by the stop, is active again.
--   Only where the connection is verified (pairing on and the linked phone is the ordered phone, as the
--   app_whatsapp_verified_inbound check asks); a brand-new line is switched on by app_whatsapp_line_activate as before.
--   A line paused in Settings stays paused: pairing is off there, so nothing changes.
-- app_whatsapp_line_order_advance and wa_line_order_working are replaced whole (same signatures and grants), each
-- with one added call. Forward only.

CREATE OR REPLACE FUNCTION app_private.wa_line_order_inbound_on(p_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders;
BEGIN
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order;
  IF NOT FOUND OR v_order.kind <> 'wassel' OR v_order.state <> 'live' OR v_order.connection_session IS NULL THEN RETURN; END IF;
  UPDATE public.app_whatsapp_connections SET inbound_enabled = true, version = version + 1, updated_at = now()
   WHERE session_name = v_order.connection_session AND provider = 'waha' AND NOT inbound_enabled
     AND pairing_enabled AND paired_phone IS NOT NULL AND paired_phone = expected_phone AND expected_phone = v_order.phone_e164;
  IF FOUND THEN
    UPDATE public.whatsapp_numbers SET is_active = true, updated_at = now()
     WHERE device_id = v_order.connection_session AND NOT is_active;
  END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_line_order_inbound_on(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.wa_line_order_working(p_session text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders; v_wallet jsonb; v_ref text;
BEGIN
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders
   WHERE connection_session = p_session AND kind = 'wassel'
     AND state NOT IN ('cancelled', 'number_banned') AND wallet_subscription_ref IS NULL
   ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  v_ref := 'wa_line:' || v_order.id::text;
  BEGIN
    v_wallet := app_private.wa_subscription_activate('whatsapp_line_unofficial', v_ref, jsonb_build_object(
      'order_id', v_order.id, 'kind', v_order.kind, 'phone_e164', v_order.phone_e164,
      'connection_session', p_session, 'event_id', 'health:working:' || v_order.id::text));
    IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
      RAISE WARNING 'Wassel line subscription activation deferred: %', coalesce(v_wallet ->> 'reason', 'unknown');
      RETURN;
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Wassel line subscription activation deferred'; RETURN;
  END;
  INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state)
  VALUES (v_order.id, 'health:working:' || v_order.id::text, 'live') ON CONFLICT DO NOTHING;
  UPDATE public.app_whatsapp_line_orders SET state = 'live', failure_reason = NULL,
    wallet_subscription_ref = v_ref, last_event_id = 'health:working:' || v_order.id::text, updated_at = now()
   WHERE id = v_order.id;
  PERFORM app_private.wa_line_order_inbound_on(v_order.id);
END $$;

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
  IF v_state = 'live' THEN PERFORM app_private.wa_line_order_inbound_on(p_order); END IF;
  RETURN to_jsonb(v_order);
END $$;

NOTIFY pgrst, 'reload schema';
