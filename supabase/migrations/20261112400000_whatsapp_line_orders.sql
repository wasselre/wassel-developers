-- Add a WhatsApp line: company-owned orders, their state machine, and the wallet boundary.
-- Wallet and edition functions are optional until their migrations land. Absence never charges;
-- wallet shadow mode is a successful result, not an error.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('whatsapp.lines.order', 'technical', false, true, 'Order and set up WhatsApp lines', 'طلب خطوط واتساب وإعدادها', 82),
  ('whatsapp.lines.cancel', 'technical', false, true, 'Cancel WhatsApp line orders', 'إلغاء خطوط واتساب', 83),
  ('whatsapp.usage.view', 'technical', false, false, 'See WhatsApp usage', 'عرض استهلاك واتساب', 84)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT p.role_id, keys.key, 'all'
  FROM public.app_workspace_role_permissions p
  CROSS JOIN (VALUES ('whatsapp.lines.order'), ('whatsapp.lines.cancel'), ('whatsapp.usage.view')) keys(key)
 WHERE p.permission_key = 'connections.manage'
ON CONFLICT DO NOTHING;

CREATE TABLE public.app_whatsapp_line_service_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  ordering_enabled boolean NOT NULL DEFAULT false,
  line_service_configured boolean NOT NULL DEFAULT false,
  new_contact_daily_cap integer NOT NULL DEFAULT 20 CHECK (new_contact_daily_cap >= 0),
  gentle_period_days integer NOT NULL DEFAULT 14 CHECK (gentle_period_days >= 0),
  gentle_new_contact_daily_cap integer NOT NULL DEFAULT 5 CHECK (gentle_new_contact_daily_cap >= 0),
  included_proxy_gb numeric NOT NULL DEFAULT 5 CHECK (included_proxy_gb >= 0),
  grace_days integer NOT NULL DEFAULT 7 CHECK (grace_days >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_whatsapp_line_service_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_service_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_service_settings TO service_role;
INSERT INTO public.app_whatsapp_line_service_settings(id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE public.app_whatsapp_line_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('wassel', 'official')),
  state text NOT NULL DEFAULT 'ordered' CHECK (state IN (
    'ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking',
    'pin_needed', 'registered', 'linking', 'checking_number', 'live', 'wrong_code',
    'code_expired', 'number_banned', 'needs_help', 'cancelled'
  )),
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  connection_session text REFERENCES public.app_whatsapp_connections(session_name) ON DELETE SET NULL,
  wallet_subscription_ref text,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  risk_notice_accepted_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  failure_reason text,
  last_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_whatsapp_line_order_risk_notice
    CHECK (kind <> 'wassel' OR risk_notice_accepted_at IS NOT NULL),
  CONSTRAINT app_whatsapp_line_order_subscription_ref
    CHECK (wallet_subscription_ref IS NULL OR wallet_subscription_ref = 'wa_line:' || id::text)
);
CREATE UNIQUE INDEX app_whatsapp_line_orders_one_open_phone
  ON public.app_whatsapp_line_orders(phone_e164)
  WHERE state NOT IN ('cancelled', 'number_banned');
CREATE INDEX app_whatsapp_line_orders_created
  ON public.app_whatsapp_line_orders(created_at DESC);
ALTER TABLE public.app_whatsapp_line_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_orders FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_orders TO service_role;

CREATE TABLE public.app_whatsapp_line_order_events (
  order_id uuid NOT NULL REFERENCES public.app_whatsapp_line_orders(id) ON DELETE CASCADE,
  event_id text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 200),
  state text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(order_id, event_id)
);
ALTER TABLE public.app_whatsapp_line_order_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_order_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_order_events TO service_role;

CREATE FUNCTION app_private.wa_line_module_on(p_module text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_on boolean;
BEGIN
  IF to_regprocedure('app_private.module_on(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.module_on($1)' INTO v_on USING p_module;
  RETURN coalesce(v_on, false);
END $$;

CREATE FUNCTION app_private.wa_wallet_price_from_rows(p_item text, p_rows jsonb) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_row jsonb;
  v_nested jsonb;
  v_value text;
  v_key text;
  v_price numeric;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN RETURN NULL; END IF;
  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    IF jsonb_typeof(v_row) = 'array' THEN
      v_price := app_private.wa_wallet_price_from_rows(p_item, v_row);
      IF v_price IS NOT NULL THEN RETURN v_price; END IF;
      CONTINUE;
    END IF;
    IF jsonb_typeof(v_row) <> 'object' THEN CONTINUE; END IF;
    IF v_row ? p_item AND jsonb_typeof(v_row -> p_item) IN ('number', 'string', 'object') THEN
      v_nested := coalesce(v_row -> p_item, '{}'::jsonb);
      IF jsonb_typeof(v_nested) IN ('number', 'string') THEN
        v_value := v_nested #>> '{}';
        IF v_value ~ '^[0-9]+(\.[0-9]+)?$' THEN RETURN v_value::numeric; END IF;
      ELSIF jsonb_typeof(v_nested) = 'object' THEN
        v_row := v_nested;
      END IF;
    END IF;
    IF coalesce(v_row ->> 'item', v_row ->> 'key', v_row ->> 'service', v_row ->> 'service_key', v_row ->> 'item_key', '') <> p_item THEN CONTINUE; END IF;
    IF coalesce(v_row ->> 'active', v_row ->> 'is_active', 'true') IN ('false', '0') THEN CONTINUE; END IF;
    FOREACH v_key IN ARRAY ARRAY['price_sar', 'monthly_sar', 'amount_sar', 'unit_price_sar', 'price'] LOOP
      v_value := v_row ->> v_key;
      IF v_value ~ '^[0-9]+(\.[0-9]+)?$' THEN RETURN v_value::numeric; END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END $$;

CREATE FUNCTION app_private.wa_wallet_price(p_item text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_rows jsonb := '[]'::jsonb;
BEGIN
  IF to_regclass('public.app_price_list') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM public.app_price_list x' INTO v_rows;
  ELSIF to_regprocedure('public.app_price_list()') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM public.app_price_list() x' INTO v_rows;
  END IF;
  RETURN app_private.wa_wallet_price_from_rows(p_item, v_rows);
END $$;

CREATE FUNCTION app_private.wa_wallet_can_spend(p_item text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_result jsonb; v_price numeric;
BEGIN
  IF to_regprocedure('public.app_wallet_can_spend(text,numeric)') IS NULL THEN
    RETURN '{"ok":true,"mode":"absent","charged_sar":0}'::jsonb;
  END IF;
  v_price := app_private.wa_wallet_price(p_item);
  EXECUTE 'SELECT public.app_wallet_can_spend($1, $2)' INTO v_result USING p_item, coalesce(v_price, 0);
  RETURN coalesce(v_result, '{"ok":false,"reason":"wallet_empty_result"}'::jsonb);
END $$;

CREATE FUNCTION app_private.wa_subscription_activate(p_item text, p_ref text, p_meta jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_result jsonb;
BEGIN
  IF to_regprocedure('public.app_subscription_activate(text,integer,text,jsonb)') IS NULL THEN
    RETURN '{"ok":true,"mode":"absent","charged_sar":0}'::jsonb;
  END IF;
  EXECUTE 'SELECT public.app_subscription_activate($1, $2, $3, $4)'
    INTO v_result USING p_item, 1, p_ref, coalesce(p_meta, '{}'::jsonb);
  RETURN coalesce(v_result, '{"ok":false,"reason":"wallet_empty_result"}'::jsonb);
END $$;

CREATE FUNCTION app_private.wa_subscription_end(p_ref text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_result jsonb;
BEGIN
  IF to_regprocedure('public.app_subscription_end(text,boolean)') IS NULL THEN
    RETURN '{"ok":true,"mode":"absent","charged_sar":0}'::jsonb;
  END IF;
  EXECUTE 'SELECT public.app_subscription_end($1, $2)' INTO v_result USING p_ref, true;
  RETURN coalesce(v_result, '{"ok":false,"reason":"wallet_empty_result"}'::jsonb);
END $$;

CREATE FUNCTION app_private.wa_line_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN p_from NOT IN ('cancelled', 'number_banned') AND p_to = 'cancelled' THEN true
    WHEN p_from NOT IN ('cancelled', 'number_banned') AND p_to = 'number_banned' THEN true
    WHEN p_from = 'needs_help' THEN p_to IN ('phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'live')
    WHEN p_from = 'ordered' THEN p_to IN ('phone_ready', 'needs_help')
    WHEN p_from = 'phone_ready' THEN p_to IN ('number_sent', 'needs_help')
    WHEN p_from = 'number_sent' THEN p_to IN ('waiting_for_code', 'needs_help')
    WHEN p_from = 'waiting_for_code' THEN p_to IN ('code_checking', 'code_expired', 'needs_help')
    WHEN p_from = 'code_checking' THEN p_to IN ('pin_needed', 'registered', 'wrong_code', 'code_expired', 'needs_help')
    WHEN p_from = 'pin_needed' THEN p_to IN ('code_checking', 'registered', 'code_expired', 'needs_help')
    WHEN p_from = 'wrong_code' THEN p_to IN ('waiting_for_code', 'needs_help')
    WHEN p_from = 'code_expired' THEN p_to IN ('waiting_for_code', 'needs_help')
    WHEN p_from = 'registered' THEN p_to IN ('linking', 'needs_help')
    WHEN p_from = 'linking' THEN p_to IN ('checking_number', 'needs_help')
    WHEN p_from = 'checking_number' THEN p_to IN ('live', 'needs_help')
    ELSE false
  END
$$;

CREATE FUNCTION public.app_whatsapp_line_order_create(p_kind text, p_phone text, p_risk_accepted boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_phone text;
  v_item text;
  v_module text;
  v_wallet jsonb;
  v_order public.app_whatsapp_line_orders;
BEGIN
  IF app_private.can('technical', 'whatsapp.lines.order') = 'none' THEN
    RAISE EXCEPTION 'Permission required: order WhatsApp lines' USING ERRCODE = 'WS403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_line_service_settings WHERE id AND ordering_enabled) THEN
    RAISE EXCEPTION 'WhatsApp line ordering is not available' USING ERRCODE = 'WS409';
  END IF;
  IF p_kind NOT IN ('wassel', 'official') THEN RAISE EXCEPTION 'Invalid line kind' USING ERRCODE = 'WS422'; END IF;
  IF p_kind = 'wassel' AND p_risk_accepted IS NOT true THEN
    RAISE EXCEPTION 'The WhatsApp risk notice must be accepted' USING ERRCODE = 'WS422';
  END IF;
  v_module := CASE p_kind WHEN 'wassel' THEN 'whatsapp_line' ELSE 'whatsapp_official' END;
  IF NOT app_private.wa_line_module_on(v_module) THEN
    RAISE EXCEPTION 'This WhatsApp line module is not enabled' USING ERRCODE = 'WS409';
  END IF;
  v_phone := nullif(regexp_replace(translate(trim(coalesce(p_phone, '')), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[[:space:]()-]', '', 'g'), '');
  IF v_phone ~ '^05[0-9]{8}$' THEN v_phone := '+966' || substring(v_phone FROM 2);
  ELSIF v_phone ~ '^9665[0-9]{8}$' THEN v_phone := '+' || v_phone; END IF;
  IF v_phone IS NULL OR v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Enter a valid phone number with its country code' USING ERRCODE = 'WS422';
  END IF;
  v_item := CASE p_kind WHEN 'wassel' THEN 'whatsapp_line_unofficial' ELSE 'whatsapp_line_official' END;
  v_wallet := app_private.wa_wallet_can_spend(v_item);
  IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
    IF v_wallet ->> 'reason' = 'insufficient_funds' THEN
      RAISE EXCEPTION 'insufficient_funds' USING ERRCODE = 'WS402';
    END IF;
    RAISE EXCEPTION 'Wallet pre-flight refused: %', coalesce(v_wallet ->> 'reason', 'unknown') USING ERRCODE = 'WS409';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-line-order:' || v_phone, 0));
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_line_orders WHERE phone_e164 = v_phone AND state NOT IN ('cancelled', 'number_banned')) THEN
    RAISE EXCEPTION 'An open order already exists for this number' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_whatsapp_line_orders(kind, phone_e164, requested_by, risk_notice_accepted_at)
  VALUES (p_kind, v_phone, app_private.app_user_id(), CASE WHEN p_kind = 'wassel' THEN now() END)
  RETURNING * INTO v_order;
  RETURN to_jsonb(v_order);
END $$;

CREATE FUNCTION public.app_whatsapp_line_order_advance(p_order uuid, p_state text, p_event_id text, p_detail jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_order public.app_whatsapp_line_orders;
  v_state text := p_state;
  v_attempts integer;
  v_reason text;
  v_connection text;
  v_ref text;
  v_item text;
  v_wallet jsonb;
BEGIN
  IF p_event_id IS NULL OR char_length(p_event_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'event_id is required' USING ERRCODE = 'WS422';
  END IF;
  IF p_detail IS NULL OR jsonb_typeof(p_detail) <> 'object' THEN
    RAISE EXCEPTION 'detail must be an object' USING ERRCODE = 'WS422';
  END IF;
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_line_order_events WHERE order_id = p_order AND event_id = p_event_id) THEN
    RETURN to_jsonb(v_order);
  END IF;
  IF v_order.state = v_state THEN
    INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state)
    VALUES (p_order, p_event_id, v_state);
    RETURN to_jsonb(v_order);
  END IF;
  v_attempts := v_order.attempts;
  IF v_order.state = 'code_checking' AND v_state = 'wrong_code' THEN
    v_attempts := v_order.attempts + 1;
    IF v_attempts >= 3 THEN v_state := 'needs_help'; END IF;
  END IF;
  IF v_order.state = 'wrong_code' AND v_order.attempts >= 3 AND v_state = 'waiting_for_code' THEN
    v_state := 'needs_help';
  END IF;
  IF NOT app_private.wa_line_transition_allowed(v_order.state, v_state) THEN
    RAISE EXCEPTION 'Invalid WhatsApp line-order transition: % to %', v_order.state, v_state USING ERRCODE = 'WS409';
  END IF;
  v_reason := v_order.failure_reason;
  IF v_state IN ('wrong_code', 'code_expired', 'number_banned', 'needs_help') THEN
    v_reason := coalesce(nullif(p_detail ->> 'reason', ''), nullif(p_detail ->> 'failure_reason', ''), v_reason, v_state);
  ELSIF v_state = 'cancelled' THEN
    v_reason := coalesce(nullif(p_detail ->> 'reason', ''), v_reason, 'cancelled');
  ELSE
    v_reason := NULL;
  END IF;
  v_connection := v_order.connection_session;
  IF p_detail ? 'connection_session' THEN v_connection := nullif(p_detail ->> 'connection_session', ''); END IF;
  v_ref := v_order.wallet_subscription_ref;
  v_item := CASE v_order.kind WHEN 'wassel' THEN 'whatsapp_line_unofficial' ELSE 'whatsapp_line_official' END;
  IF v_state = 'live' AND v_order.state <> 'live' AND v_ref IS NULL THEN
    v_ref := 'wa_line:' || v_order.id::text;
    v_wallet := app_private.wa_subscription_activate(v_item, v_ref, jsonb_build_object(
      'order_id', v_order.id, 'kind', v_order.kind, 'phone_e164', v_order.phone_e164,
      'connection_session', v_connection, 'event_id', p_event_id
    ));
    IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
      RAISE EXCEPTION 'Wallet subscription activation failed: %', coalesce(v_wallet ->> 'reason', 'unknown') USING ERRCODE = 'WS409';
    END IF;
  END IF;
  IF v_order.state = 'live' AND v_state IN ('cancelled', 'number_banned') THEN
    v_wallet := app_private.wa_subscription_end('wa_line:' || v_order.id::text);
    IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
      RAISE EXCEPTION 'Wallet subscription end failed: %', coalesce(v_wallet ->> 'reason', 'unknown') USING ERRCODE = 'WS409';
    END IF;
  END IF;
  INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state)
  VALUES (p_order, p_event_id, v_state);
  UPDATE public.app_whatsapp_line_orders
     SET state = v_state, attempts = v_attempts, failure_reason = v_reason,
         connection_session = v_connection, wallet_subscription_ref = v_ref,
         last_event_id = p_event_id, updated_at = now()
   WHERE id = p_order
  RETURNING * INTO v_order;
  RETURN to_jsonb(v_order);
END $$;

CREATE FUNCTION public.app_whatsapp_line_order_cancel(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders; v_wallet jsonb;
BEGIN
  IF app_private.can('technical', 'whatsapp.lines.cancel') = 'none' THEN
    RAISE EXCEPTION 'Permission required: cancel WhatsApp lines' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  IF v_order.state = 'cancelled' THEN RETURN to_jsonb(v_order); END IF;
  IF v_order.state = 'number_banned' THEN RAISE EXCEPTION 'A banned line order is already closed' USING ERRCODE = 'WS409'; END IF;
  IF v_order.state = 'live' THEN
    v_wallet := app_private.wa_subscription_end('wa_line:' || v_order.id::text);
    IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
      RAISE EXCEPTION 'Wallet subscription end failed: %', coalesce(v_wallet ->> 'reason', 'unknown') USING ERRCODE = 'WS409';
    END IF;
  END IF;
  UPDATE public.app_whatsapp_line_orders
     SET state = 'cancelled', failure_reason = coalesce(failure_reason, 'cancelled'), updated_at = now()
   WHERE id = p_order RETURNING * INTO v_order;
  RETURN to_jsonb(v_order);
END $$;

CREATE FUNCTION public.app_whatsapp_line_orders_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_settings public.app_whatsapp_line_service_settings;
BEGIN
  IF app_private.can('technical', 'whatsapp.lines.order') = 'none'
     AND app_private.can('technical', 'whatsapp.lines.cancel') = 'none'
     AND app_private.can('technical', 'whatsapp.usage.view') = 'none' THEN
    RAISE EXCEPTION 'Permission required: WhatsApp line orders' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO v_settings FROM public.app_whatsapp_line_service_settings WHERE id;
  RETURN jsonb_build_object(
    'orders', coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.created_at DESC) FROM public.app_whatsapp_line_orders o), '[]'::jsonb),
    'settings', to_jsonb(v_settings),
    'prices', jsonb_build_object(
      'whatsapp_line_unofficial', app_private.wa_wallet_price('whatsapp_line_unofficial'),
      'whatsapp_line_official', app_private.wa_wallet_price('whatsapp_line_official')
    )
  );
END $$;

REVOKE ALL ON FUNCTION app_private.wa_line_module_on(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.wa_wallet_price_from_rows(text, jsonb), app_private.wa_wallet_price(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.wa_wallet_can_spend(text), app_private.wa_subscription_activate(text, text, jsonb), app_private.wa_subscription_end(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_wallet_can_spend(text), app_private.wa_subscription_activate(text, text, jsonb), app_private.wa_subscription_end(text) TO service_role;
REVOKE ALL ON FUNCTION app_private.wa_line_transition_allowed(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_create(text, text, boolean),
  public.app_whatsapp_line_order_cancel(uuid), public.app_whatsapp_line_orders_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_create(text, text, boolean),
  public.app_whatsapp_line_order_cancel(uuid), public.app_whatsapp_line_orders_list() TO authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_advance(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_advance(uuid, text, text, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
