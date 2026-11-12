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
  -- Who types the WhatsApp code: 'person' (a Wassel person calls the client; the app shows no
  -- code box) unless the line service says its automation takes the code in the app.
  code_entry text NOT NULL DEFAULT 'person' CHECK (code_entry IN ('person', 'app')),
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

CREATE TABLE public.app_whatsapp_line_order_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.app_whatsapp_line_orders(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('create', 'cancel')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  attempted_at timestamptz,
  last_error text,
  delivered_at timestamptz,
  UNIQUE(order_id, action)
);
CREATE INDEX app_whatsapp_line_order_outbox_pending
  ON public.app_whatsapp_line_order_outbox(created_at) WHERE delivered_at IS NULL;
ALTER TABLE public.app_whatsapp_line_order_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_line_order_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_line_order_outbox TO service_role;

CREATE FUNCTION app_private.wa_line_order_company_slug() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_origin text; v_slug text;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO v_origin USING 'app_origin';
  v_slug := (regexp_match(coalesce(v_origin, ''), '^https://([a-z][a-z0-9-]{1,30})\.app\.wassel\.re/?$'))[1];
  RETURN v_slug;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.wa_line_order_outbox_queue(p_order uuid, p_action text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders; v_requester text; v_person uuid;
BEGIN
  IF p_action NOT IN ('create', 'cancel') THEN RAISE EXCEPTION 'Invalid line-order outbox action'; END IF;
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  SELECT coalesce(nullif(u.name_en, ''), nullif(u.name_ar, ''), 'Company requester') INTO v_requester
    FROM public.users u WHERE u.id = v_order.requested_by;
  INSERT INTO public.app_whatsapp_line_order_outbox(order_id, action, payload)
  VALUES (v_order.id, p_action, jsonb_strip_nulls(jsonb_build_object(
    'order_id', v_order.id, 'kind', v_order.kind, 'phone_e164', v_order.phone_e164,
    'company_slug', app_private.wa_line_order_company_slug(),
    'requester_display_name', coalesce(v_requester, 'Company requester'),
    'item', CASE v_order.kind WHEN 'wassel' THEN 'whatsapp_line_unofficial' ELSE 'whatsapp_line_official' END
  ))) ON CONFLICT (order_id, action) DO NOTHING;
  -- The company is told its order is with Wassel; Wassel's operator reads the outbox itself
  -- (control/whatsapp/ops.mjs pending-orders --all). The person who ordered is told, or the
  -- company's owners when that person is gone.
  IF p_action = 'create' AND to_regprocedure('app_private.lz_notify(uuid,text,text,text,text,text,text,text,timestamptz)') IS NOT NULL THEN
    FOR v_person IN
      SELECT v_order.requested_by WHERE v_order.requested_by IS NOT NULL
      UNION SELECT user_id FROM public.app_system_owners WHERE v_order.requested_by IS NULL
    LOOP
      PERFORM app_private.lz_notify(v_person, 'whatsapp_line_order',
        'Your WhatsApp line order is with Wassel', 'طلب خط واتساب لدى وصل',
        'Wassel will contact you to set up the number. You do not need to do anything now.',
        'سيتواصل معك فريق وصل لإعداد الرقم. لا تحتاج إلى فعل شيء الآن.',
        '/settings/whatsapp?tab=add-line', 'whatsapp_line_order:' || v_order.id::text || ':' || v_person::text, now());
    END LOOP;
  END IF;
END $$;

CREATE FUNCTION app_private.wa_line_module_on(p_module text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_on boolean;
BEGIN
  IF to_regprocedure('app_private.module_on(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.module_on($1)' INTO v_on USING p_module;
  RETURN coalesce(v_on, false);
END $$;

CREATE FUNCTION app_private.wa_wallet_price(p_item text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_price numeric;
BEGIN
  IF to_regprocedure('app_private.price_for(text,date)') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT app_private.price_for($1)' INTO v_price USING p_item;
  RETURN v_price;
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
    -- A Wassel person types the code on the phone: WhatsApp accepts it (registered), asks for
    -- the PIN, or refuses it, with no separate checking step in between.
    WHEN p_from = 'waiting_for_code' THEN p_to IN ('code_checking', 'registered', 'pin_needed', 'wrong_code', 'code_expired', 'needs_help')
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

CREATE FUNCTION app_private.wa_line_order_prepare_connection(p_order uuid, p_prefix text DEFAULT 'app_') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders; v_connection public.app_whatsapp_connections; v_session text;
BEGIN
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order;
  IF NOT FOUND OR v_order.kind <> 'wassel' THEN RAISE EXCEPTION 'Wassel line order not found' USING ERRCODE = 'WS404'; END IF;
  IF coalesce(p_prefix, 'app_') !~ '^app_([a-z][a-z0-9]{1,15}_)?$' THEN RAISE EXCEPTION 'Invalid WhatsApp tenant prefix' USING ERRCODE = 'WS422'; END IF;
  IF v_order.connection_session IS NOT NULL THEN
    SELECT * INTO v_connection FROM public.app_whatsapp_connections WHERE session_name = v_order.connection_session FOR UPDATE;
  ELSE
    SELECT * INTO v_connection FROM public.app_whatsapp_connections
     WHERE provider = 'waha' AND (expected_phone = v_order.phone_e164 OR paired_phone = v_order.phone_e164)
     ORDER BY session_name LIMIT 1 FOR UPDATE;
  END IF;
  IF FOUND THEN
    IF v_connection.provider <> 'waha'
       OR (v_connection.expected_phone IS NOT NULL AND v_connection.expected_phone <> v_order.phone_e164)
       OR (v_connection.paired_phone IS NOT NULL AND v_connection.paired_phone <> v_order.phone_e164) THEN
      RAISE EXCEPTION 'This connection belongs to another WhatsApp number' USING ERRCODE = 'WS409';
    END IF;
    v_session := v_connection.session_name;
    UPDATE public.app_whatsapp_connections SET expected_phone = v_order.phone_e164,
      label_ar = CASE WHEN label_ar = '' THEN 'خط واتساب' ELSE label_ar END,
      label_en = CASE WHEN label_en = '' THEN 'WhatsApp line' ELSE label_en END,
      pairing_enabled = true, version = version + 1, updated_at = now()
     WHERE session_name = v_session;
  ELSE
    v_session := coalesce(p_prefix, 'app_') || 'line_' || left(replace(v_order.id::text, '-', ''), 12);
    INSERT INTO public.app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en,
      pairing_enabled, inbound_enabled, provider)
    VALUES (v_session, v_order.phone_e164, 'sales', 'خط واتساب', 'WhatsApp line', true, false, 'waha');
  END IF;
  UPDATE public.app_whatsapp_line_orders SET connection_session = v_session, updated_at = now() WHERE id = p_order;
  RETURN v_session;
END $$;

CREATE FUNCTION app_private.wa_line_order_working(p_session text) RETURNS void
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
END $$;

DROP FUNCTION IF EXISTS app_private.wa_line_order_close(uuid, text, boolean);
CREATE FUNCTION app_private.wa_line_order_close(p_order uuid, p_reason text DEFAULT 'cancelled', p_pause boolean DEFAULT true, p_state text DEFAULT 'cancelled') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order public.app_whatsapp_line_orders; v_wallet jsonb;
BEGIN
  IF p_state NOT IN ('cancelled', 'number_banned') THEN RAISE EXCEPTION 'Invalid line-order close state' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO v_order FROM public.app_whatsapp_line_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  IF v_order.state IN ('cancelled', 'number_banned') THEN RETURN to_jsonb(v_order); END IF;
  UPDATE public.app_whatsapp_line_orders SET state = p_state,
    failure_reason = coalesce(nullif(p_reason, ''), failure_reason, p_state), updated_at = now()
   WHERE id = p_order RETURNING * INTO v_order;
  IF v_order.wallet_subscription_ref IS NOT NULL THEN
    v_wallet := app_private.wa_subscription_end(v_order.wallet_subscription_ref);
    IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
      RAISE EXCEPTION 'Wallet subscription end failed: %', coalesce(v_wallet ->> 'reason', 'unknown') USING ERRCODE = 'WS409';
    END IF;
  END IF;
  IF p_pause AND v_order.connection_session IS NOT NULL THEN
    UPDATE public.app_whatsapp_connections SET pairing_enabled = false, inbound_enabled = false,
      version = version + 1, updated_at = now() WHERE session_name = v_order.connection_session;
    UPDATE public.whatsapp_numbers SET is_active = false, updated_at = now() WHERE device_id = v_order.connection_session;
  END IF;
  INSERT INTO public.app_whatsapp_line_order_events(order_id, event_id, state)
  VALUES (p_order, 'close:' || p_order::text || ':' || coalesce(p_reason, 'cancelled'), v_order.state) ON CONFLICT DO NOTHING;
  PERFORM app_private.wa_line_order_outbox_queue(p_order, 'cancel');
  RETURN to_jsonb(v_order);
END $$;

CREATE FUNCTION app_private.wa_line_order_connection_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_order uuid;
BEGIN
  IF pg_trigger_depth() > 1 OR coalesce(NEW.provider, OLD.provider) <> 'waha' THEN RETURN coalesce(NEW, OLD); END IF;
  -- Only deleting the connection closes the order. Pausing it (to edit its label, say) is
  -- reversible: the order, its phone and its fee stay; "Stop this line" is the order's cancel.
  IF TG_OP <> 'DELETE' THEN RETURN NEW; END IF;
  SELECT id INTO v_order FROM public.app_whatsapp_line_orders
   WHERE connection_session = OLD.session_name AND state NOT IN ('cancelled', 'number_banned')
   ORDER BY created_at DESC LIMIT 1;
  IF v_order IS NOT NULL THEN
    PERFORM app_private.wa_line_order_close(v_order, 'connection_deleted', false);
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS app_whatsapp_line_order_connection_close ON public.app_whatsapp_connections;
DROP TRIGGER IF EXISTS app_whatsapp_line_order_connection_delete ON public.app_whatsapp_connections;
CREATE TRIGGER app_whatsapp_line_order_connection_delete BEFORE DELETE
ON public.app_whatsapp_connections FOR EACH ROW EXECUTE FUNCTION app_private.wa_line_order_connection_closed();

CREATE FUNCTION public.app_whatsapp_line_order_create(p_kind text, p_phone text, p_risk_accepted boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_phone text; v_wallet jsonb; v_order public.app_whatsapp_line_orders;
BEGIN
  IF app_private.can('technical', 'whatsapp.lines.order') = 'none' THEN
    RAISE EXCEPTION 'Permission required: order WhatsApp lines' USING ERRCODE = 'WS403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_line_service_settings WHERE id AND ordering_enabled) THEN
    RAISE EXCEPTION 'ordering_off' USING ERRCODE = 'WS409';
  END IF;
  IF p_kind <> 'wassel' THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'WS422'; END IF;
  IF p_risk_accepted IS NOT true THEN RAISE EXCEPTION 'risk_notice_required' USING ERRCODE = 'WS422'; END IF;
  IF NOT app_private.wa_line_module_on('whatsapp_line') THEN RAISE EXCEPTION 'module_off' USING ERRCODE = 'WS409'; END IF;
  v_phone := nullif(regexp_replace(translate(trim(coalesce(p_phone, '')), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[[:space:]()-]', '', 'g'), '');
  IF v_phone ~ '^05[0-9]{8}$' THEN v_phone := '+966' || substring(v_phone FROM 2);
  ELSIF v_phone ~ '^9665[0-9]{8}$' THEN v_phone := '+' || v_phone; END IF;
  IF v_phone IS NULL OR v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'WS422'; END IF;
  v_wallet := app_private.wa_wallet_can_spend('whatsapp_line_unofficial');
  IF coalesce(v_wallet ->> 'ok', '') = 'false' THEN
    RAISE EXCEPTION 'wallet_refused: %', coalesce(v_wallet ->> 'reason', 'unknown') USING ERRCODE = 'WS402';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-line-order:' || v_phone, 0));
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_line_orders WHERE phone_e164 = v_phone AND state NOT IN ('cancelled', 'number_banned')) THEN
    RAISE EXCEPTION 'duplicate_open_order' USING ERRCODE = 'WS409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_connections
    WHERE (expected_phone = v_phone OR paired_phone = v_phone) AND (pairing_enabled OR inbound_enabled)) THEN
    RAISE EXCEPTION 'duplicate_open_order' USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_whatsapp_line_orders(kind, phone_e164, requested_by, risk_notice_accepted_at)
  VALUES ('wassel', v_phone, app_private.app_user_id(), now()) RETURNING * INTO v_order;
  PERFORM app_private.wa_line_order_outbox_queue(v_order.id, 'create');
  RETURN to_jsonb(v_order);
END $$;

CREATE FUNCTION public.app_whatsapp_line_order_advance(p_order uuid, p_state text, p_event_id text, p_detail jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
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

CREATE FUNCTION public.app_whatsapp_line_order_cancel(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.can('technical', 'whatsapp.lines.cancel') = 'none' THEN
    RAISE EXCEPTION 'Permission required: cancel WhatsApp lines' USING ERRCODE = 'WS403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_line_orders WHERE id = p_order) THEN RAISE EXCEPTION 'Line order not found' USING ERRCODE = 'WS404'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_line_orders WHERE id = p_order AND state = 'number_banned') THEN
    RAISE EXCEPTION 'A banned line order is already closed' USING ERRCODE = 'WS409';
  END IF;
  RETURN app_private.wa_line_order_close(p_order, 'cancelled');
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
    'wassel_module_on', app_private.wa_line_module_on('whatsapp_line'),
    'prices', jsonb_build_object(
      'whatsapp_line_unofficial', app_private.wa_wallet_price('whatsapp_line_unofficial'),
      'whatsapp_line_official', app_private.wa_wallet_price('whatsapp_line_official')
    )
  );
END $$;

CREATE FUNCTION public.app_whatsapp_line_order_outbox_pending(p_order uuid DEFAULT NULL)
RETURNS SETOF public.app_whatsapp_line_order_outbox
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_whatsapp_line_order_outbox
   WHERE delivered_at IS NULL AND (p_order IS NULL OR order_id = p_order)
     -- Back off: 1, 2, 4 … minutes after each failed try, at most an hour apart.
     AND (attempted_at IS NULL OR attempted_at < now() - make_interval(mins => least(60, power(2, least(attempts, 6))::int)))
   ORDER BY created_at, id
$$;

CREATE FUNCTION public.app_whatsapp_line_order_outbox_attempt(p_id uuid, p_delivered boolean, p_error text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_whatsapp_line_order_outbox
     SET attempts = attempts + 1, attempted_at = now(),
         delivered_at = CASE WHEN p_delivered THEN now() ELSE NULL END,
         last_error = CASE WHEN p_delivered THEN NULL ELSE left(coalesce(nullif(p_error, ''), 'delivery_failed'), 500) END
   WHERE id = p_id AND delivered_at IS NULL;
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION app_private.wa_line_module_on(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.wa_wallet_price(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.wa_wallet_can_spend(text), app_private.wa_subscription_activate(text, text, jsonb), app_private.wa_subscription_end(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.wa_wallet_can_spend(text), app_private.wa_subscription_activate(text, text, jsonb), app_private.wa_subscription_end(text) TO service_role;
REVOKE ALL ON FUNCTION app_private.wa_line_transition_allowed(text, text),
  app_private.wa_line_order_company_slug(), app_private.wa_line_order_outbox_queue(uuid, text),
  app_private.wa_line_order_prepare_connection(uuid, text), app_private.wa_line_order_working(text),
  app_private.wa_line_order_close(uuid, text, boolean, text), app_private.wa_line_order_connection_closed()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_create(text, text, boolean),
  public.app_whatsapp_line_order_cancel(uuid), public.app_whatsapp_line_orders_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_create(text, text, boolean),
  public.app_whatsapp_line_order_cancel(uuid), public.app_whatsapp_line_orders_list() TO authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_line_order_advance(uuid, text, text, jsonb),
  public.app_whatsapp_line_order_outbox_pending(uuid), public.app_whatsapp_line_order_outbox_attempt(uuid, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_line_order_advance(uuid, text, text, jsonb),
  public.app_whatsapp_line_order_outbox_pending(uuid), public.app_whatsapp_line_order_outbox_attempt(uuid, boolean, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
