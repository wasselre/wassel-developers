-- Official WhatsApp sign-up, per-line Vault secrets, provider usage and wallet boundaries.
-- Route 3 is the default: the customer's card pays Meta; the wallet buys no Meta messages
-- until walletMetaBillingEnabled is deliberately enabled. Additive and replayable.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.whatsapp_cloud_module_on() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_on boolean;
BEGIN
  IF to_regprocedure('app_private.module_on(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.module_on($1)' INTO v_on USING 'whatsapp_official';
  RETURN coalesce(v_on, false);
END $$;
REVOKE ALL ON FUNCTION app_private.whatsapp_cloud_module_on() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_cloud_module_on() TO service_role;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('whatsapp.official.connect', 'technical', false, false, 'Connect an official WhatsApp line', 'ربط واتساب الرسمي', 63)
ON CONFLICT (key) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT role_id, 'whatsapp.official.connect', scope FROM public.app_workspace_role_permissions
 WHERE permission_key = 'connections.manage'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION app_private.whatsapp_lines_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.has('technical', 'connections.manage')
      OR app_private.has('technical', 'whatsapp.official.connect')
      OR app_private.has('sales', 'lines.assign')
$$;

ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
UPDATE public.app_whatsapp_cloud_lines SET id = gen_random_uuid() WHERE id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS app_whatsapp_cloud_lines_id ON public.app_whatsapp_cloud_lines(id);
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS token_secret_name text;
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS pin_secret_name text;
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS business_id text CHECK (business_id IS NULL OR business_id ~ '^[0-9]{5,30}$');
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS coexistence boolean NOT NULL DEFAULT false;
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS signup_state text NOT NULL DEFAULT 'manual';
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS signup_error jsonb;
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS signup_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_whatsapp_cloud_signup_state') THEN
    ALTER TABLE public.app_whatsapp_cloud_lines ADD CONSTRAINT app_whatsapp_cloud_signup_state
      CHECK (signup_state IN ('manual', 'pending', 'exchanging', 'subscribing', 'registering', 'verifying', 'active', 'failed'));
  END IF;
END $$;

-- Secret names are server metadata, not browser-readable line settings.
REVOKE SELECT ON public.app_whatsapp_cloud_lines FROM authenticated;
GRANT SELECT (session_name, phone_number_id, waba_id, verified_name, name_status, quality_rating,
  messaging_limit, checked_at, created_at, updated_at, id, business_id, coexistence, signup_state, signup_error, signup_at)
  ON public.app_whatsapp_cloud_lines TO authenticated;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_signup_begin(
  p_phone_number_id text, p_waba_id text, p_business_id text, p_coexistence boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_id uuid := gen_random_uuid(); v_session text; v_line public.app_whatsapp_cloud_lines;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.has('technical', 'whatsapp.official.connect') THEN
    RAISE EXCEPTION 'Permission required: connect official WhatsApp' USING ERRCODE = 'WS403';
  END IF;
  IF p_phone_number_id !~ '^[0-9]{5,30}$' OR p_waba_id !~ '^[0-9]{5,30}$'
     OR p_business_id !~ '^[0-9]{5,30}$' THEN RAISE EXCEPTION 'Meta signup ids are invalid' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO v_line FROM public.app_whatsapp_cloud_lines WHERE phone_number_id = p_phone_number_id FOR UPDATE;
  IF FOUND THEN
    IF v_line.waba_id <> p_waba_id OR v_line.signup_state <> 'failed' THEN
      RAISE EXCEPTION 'This Meta number is already another line' USING ERRCODE = 'WS409';
    END IF;
    v_id := v_line.id;
    v_session := v_line.session_name;
    UPDATE public.app_whatsapp_cloud_lines SET business_id = p_business_id, coexistence = p_coexistence,
      signup_state = 'exchanging', signup_error = NULL, signup_at = now(), updated_at = now()
     WHERE id = v_id RETURNING * INTO v_line;
    UPDATE public.app_whatsapp_connections SET pairing_enabled = true, inbound_enabled = false,
      version = version + 1, updated_at = now() WHERE session_name = v_session;
    RETURN jsonb_build_object('id', v_line.id, 'session_name', v_line.session_name,
      'phone_number_id', v_line.phone_number_id, 'waba_id', v_line.waba_id,
      'business_id', v_line.business_id, 'coexistence', v_line.coexistence, 'signup_state', v_line.signup_state);
  END IF;
  v_session := 'app_official_' || left(replace(v_id::text, '-', ''), 12);
  INSERT INTO public.app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en,
    pairing_enabled, inbound_enabled, provider)
  VALUES (v_session, NULL, 'sales', 'الخط الرسمي', 'Official line', true, false, 'meta_cloud');
  INSERT INTO public.app_whatsapp_cloud_lines(id, session_name, phone_number_id, waba_id, business_id,
    coexistence, signup_state, signup_at)
  VALUES (v_id, v_session, p_phone_number_id, p_waba_id, p_business_id, p_coexistence, 'exchanging', now())
  RETURNING * INTO v_line;
  RETURN jsonb_build_object('id', v_line.id, 'session_name', v_line.session_name,
    'phone_number_id', v_line.phone_number_id, 'waba_id', v_line.waba_id,
    'business_id', v_line.business_id, 'coexistence', v_line.coexistence, 'signup_state', v_line.signup_state);
END $$;

-- Vault's installed signature varies between Supabase releases. Optional arguments are used
-- when present; the code is never part of an error, a log or a browser response.
CREATE OR REPLACE FUNCTION app_private.whatsapp_cloud_secret_store(p_line uuid, p_kind text, p_secret text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_name text; v_description text;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_kind NOT IN ('token', 'pin') OR p_secret IS NULL OR p_secret = '' THEN RAISE EXCEPTION 'A line secret is required'; END IF;
  IF p_kind = 'pin' AND p_secret !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'The registration PIN must have six digits'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE id = p_line) THEN RAISE EXCEPTION 'Unknown official line'; END IF;
  v_name := 'whatsapp_cloud_' || p_kind || '_' || p_line::text;
  v_description := 'Official WhatsApp line ' || p_kind;
  IF to_regprocedure('vault.create_secret(text,text,text,uuid)') IS NOT NULL
     OR to_regprocedure('vault.create_secret(text,text,text)') IS NOT NULL THEN
    EXECUTE 'SELECT vault.create_secret($1, $2, $3)' USING p_secret, v_name, v_description;
  ELSIF to_regprocedure('vault.create_secret(text,text)') IS NOT NULL THEN
    EXECUTE 'SELECT vault.create_secret($1, $2)' USING p_secret, v_name;
  ELSE
    RAISE EXCEPTION 'Supabase Vault is not installed';
  END IF;
  IF p_kind = 'token' THEN
    UPDATE public.app_whatsapp_cloud_lines SET token_secret_name = v_name, updated_at = now() WHERE id = p_line;
  ELSE
    UPDATE public.app_whatsapp_cloud_lines SET pin_secret_name = v_name, updated_at = now() WHERE id = p_line;
  END IF;
  RETURN v_name;
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_token_store(p_line uuid, p_token text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.whatsapp_cloud_secret_store(p_line, 'token', p_token)::text IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_pin_store(p_line uuid, p_pin text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.whatsapp_cloud_secret_store(p_line, 'pin', p_pin)::text IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_token_read(p_line uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_name text; v_secret text;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  SELECT token_secret_name INTO v_name FROM public.app_whatsapp_cloud_lines WHERE id = p_line;
  IF v_name IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO v_secret USING v_name;
  RETURN v_secret;
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_signup_state(p_line uuid, p_state text, p_error jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_state NOT IN ('subscribing', 'registering', 'verifying', 'active', 'failed') THEN RAISE EXCEPTION 'Invalid signup state'; END IF;
  UPDATE public.app_whatsapp_cloud_lines SET signup_state = p_state,
    signup_error = CASE WHEN p_state = 'failed' THEN p_error ELSE NULL END, updated_at = now()
   WHERE id = p_line;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown official line'; END IF;
  IF p_state = 'failed' THEN
    UPDATE public.app_whatsapp_connections c SET pairing_enabled = false, inbound_enabled = false,
      version = version + 1, updated_at = now()
      FROM public.app_whatsapp_cloud_lines l WHERE l.id = p_line AND c.session_name = l.session_name;
  END IF;
END $$;

-- Only the onboarding server supplies the phone after Meta's own number check. The existing
-- app_whatsapp_cloud_line_activate remains the sole function that activates the connection.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_signup_ready(p_line uuid, p_phone text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_session text;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'Invalid Meta phone number'; END IF;
  UPDATE public.app_whatsapp_connections c SET expected_phone = p_phone, updated_at = now()
    FROM public.app_whatsapp_cloud_lines l
   WHERE l.id = p_line AND l.signup_state IN ('registering', 'verifying') AND c.session_name = l.session_name
  RETURNING c.session_name INTO v_session;
  IF v_session IS NULL THEN RAISE EXCEPTION 'This signup is not ready for activation'; END IF;
  RETURN v_session;
END $$;

-- One row per Meta message + status. The first receipt alone increments daily usage; a retry
-- may finish its wallet call using the same Meta message id, never add another message.
CREATE TABLE IF NOT EXISTS public.app_whatsapp_usage_events (
  message_id text NOT NULL CHECK (length(message_id) BETWEEN 3 AND 300),
  status text NOT NULL CHECK (length(status) BETWEEN 1 AND 40),
  line text NOT NULL,
  happened_at timestamptz,
  pricing_category text,
  pricing_model text,
  pricing_type text,
  billable boolean,
  deprecated_billable boolean,
  send_source text,
  meter text,
  hold_ref text,
  wallet_completed boolean NOT NULL DEFAULT false,
  charged_sar numeric CHECK (charged_sar IS NULL OR charged_sar >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, status)
);
ALTER TABLE public.app_whatsapp_usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_usage_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_usage_events TO service_role;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_usage_prepare(
  p_message_id text, p_status text, p_line text, p_happened_at timestamptz,
  p_category text, p_model text, p_type text, p_deprecated_billable boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_billable boolean; v_meter text; v_source text; v_hold text; v_event public.app_whatsapp_usage_events; v_inserted boolean;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_message_id IS NULL OR p_status IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE session_name = p_line) THEN
    RAISE EXCEPTION 'A registered line and Meta message status are required';
  END IF;
  -- pricing.billable is deprecated: regular is billable, every free_* type is not.
  v_billable := CASE WHEN p_type = 'regular' THEN true WHEN p_type LIKE 'free\_%' ESCAPE '\' THEN false ELSE NULL END;
  v_meter := CASE p_category WHEN 'marketing' THEN 'whatsapp_official_marketing'
    WHEN 'utility' THEN 'whatsapp_official_utility' WHEN 'authentication' THEN 'whatsapp_official_authentication'
    WHEN 'service' THEN 'whatsapp_official_service' ELSE NULL END;
  SELECT send_source INTO v_source FROM public.chat_messages WHERE id = p_message_id;
  SELECT 'wa_bcast:' || broadcast_id::text INTO v_hold FROM public.app_whatsapp_broadcast_recipients WHERE message_id = p_message_id LIMIT 1;
  INSERT INTO public.app_whatsapp_usage_events(message_id, status, line, happened_at, pricing_category,
    pricing_model, pricing_type, billable, deprecated_billable, send_source, meter, hold_ref)
  VALUES (p_message_id, p_status, p_line, p_happened_at, p_category, p_model, p_type, v_billable,
    p_deprecated_billable, v_source, v_meter, v_hold)
  ON CONFLICT (message_id, status) DO NOTHING
  RETURNING * INTO v_event;
  v_inserted := FOUND;
  IF NOT v_inserted THEN SELECT * INTO v_event FROM public.app_whatsapp_usage_events WHERE message_id = p_message_id AND status = p_status; END IF;
  IF v_inserted THEN
    PERFORM public.app_whatsapp_usage_record(p_line, 'official', coalesce(p_happened_at, now())::date, 0,
      CASE WHEN p_category = 'marketing' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'utility' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'authentication' THEN 1 ELSE 0 END,
      CASE WHEN p_category = 'service' THEN 1 ELSE 0 END,
      CASE WHEN v_billable AND v_meter IS NOT NULL THEN 1 ELSE 0 END, NULL);
  END IF;
  RETURN jsonb_build_object('recorded', v_inserted, 'message_id', v_event.message_id, 'status', v_event.status,
    'meter', v_event.meter, 'billable', v_event.billable, 'send_source', v_event.send_source,
    'hold_ref', v_event.hold_ref, 'wallet_completed', v_event.wallet_completed, 'charged_sar', v_event.charged_sar);
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_usage_wallet_done(p_message_id text, p_status text, p_charged numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_broadcast uuid;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_charged IS NULL OR p_charged < 0 THEN RAISE EXCEPTION 'A nonnegative wallet charge is required'; END IF;
  UPDATE public.app_whatsapp_usage_events SET wallet_completed = true, charged_sar = p_charged
   WHERE message_id = p_message_id AND status = p_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown Meta usage event'; END IF;
  SELECT broadcast_id INTO v_broadcast FROM public.app_whatsapp_broadcast_recipients WHERE message_id = p_message_id LIMIT 1;
  IF v_broadcast IS NOT NULL THEN PERFORM public.app_whatsapp_cloud_settle_broadcast(v_broadcast); END IF;
END $$;

ALTER TABLE public.app_whatsapp_broadcasts ADD COLUMN IF NOT EXISTS wallet_hold_ref text;
ALTER TABLE public.app_whatsapp_broadcasts ADD COLUMN IF NOT EXISTS wallet_hold_amount numeric;
ALTER TABLE public.app_whatsapp_broadcasts ADD COLUMN IF NOT EXISTS wallet_charge_total numeric;
ALTER TABLE public.app_whatsapp_broadcasts ADD COLUMN IF NOT EXISTS wallet_settled_at timestamptz;

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_estimate(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_count integer; v_price numeric; v_broadcast public.app_whatsapp_broadcasts;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF NOT app_private.has('sales', 'broadcasts.send') THEN RAISE EXCEPTION 'Broadcast permission required' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO v_broadcast FROM public.app_whatsapp_broadcasts WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast' USING ERRCODE = 'WS404'; END IF;
  IF v_broadcast.status = 'draft' THEN SELECT count(*) INTO v_count FROM app_private.whatsapp_audience(v_broadcast.audience);
  ELSE SELECT count(*) INTO v_count FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = p_id AND status <> 'skipped'; END IF;
  IF to_regprocedure('app_private.wa_wallet_price(text)') IS NOT NULL THEN v_price := app_private.wa_wallet_price('whatsapp_official_marketing'); END IF;
  RETURN jsonb_build_object('count', v_count, 'price_sar', v_price,
    'total_sar', CASE WHEN v_price IS NULL THEN NULL ELSE v_count * v_price END, 'currency', 'SAR');
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_hold(p_id uuid, p_amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN RAISE EXCEPTION 'A nonnegative broadcast estimate is required'; END IF;
  UPDATE public.app_whatsapp_broadcasts SET wallet_hold_ref = 'wa_bcast:' || id::text, wallet_hold_amount = p_amount
   WHERE id = p_id AND status = 'draft' AND wallet_hold_ref IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'A broadcast hold can only open once on a draft'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_whatsapp_broadcast_hold_clear(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.app_whatsapp_broadcasts SET wallet_hold_ref = NULL, wallet_hold_amount = NULL WHERE id = p_id AND status = 'draft';
END $$;

-- Failed and skipped recipients need no pricing webhook. Delivered/read recipients must finish
-- their wallet entry first; wallet_done also calls this for the opposite arrival order.
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_settle_broadcast(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_broadcast public.app_whatsapp_broadcasts; v_total numeric; v_result jsonb;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO v_broadcast FROM public.app_whatsapp_broadcasts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown broadcast'; END IF;
  IF v_broadcast.wallet_hold_ref IS NULL THEN RETURN jsonb_build_object('settled', false, 'reason', 'no_hold'); END IF;
  IF v_broadcast.wallet_settled_at IS NOT NULL THEN RETURN jsonb_build_object('settled', true, 'charged_sar', v_broadcast.wallet_charge_total); END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = p_id
             AND status NOT IN ('delivered', 'read', 'failed', 'skipped')) THEN RETURN jsonb_build_object('settled', false, 'reason', 'recipients_pending'); END IF;
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = p_id
             AND r.status IN ('delivered', 'read') AND (r.message_id IS NULL OR NOT EXISTS (
               SELECT 1 FROM public.app_whatsapp_usage_events e WHERE e.message_id = r.message_id
                 AND (e.billable IS NOT true OR e.wallet_completed)))) THEN RETURN jsonb_build_object('settled', false, 'reason', 'pricing_pending'); END IF;
  SELECT coalesce(sum(charged_sar) FILTER (WHERE wallet_completed), 0) INTO v_total
    FROM public.app_whatsapp_usage_events WHERE hold_ref = v_broadcast.wallet_hold_ref;
  IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Broadcast wallet settlement is not installed';
  END IF;
  EXECUTE 'SELECT public.app_wallet_hold_settle($1, $2, true, $3)'
    INTO v_result USING v_broadcast.wallet_hold_ref, v_total, '{"provider":"meta_cloud"}'::jsonb;
  IF coalesce(v_result ->> 'ok', 'false') <> 'true' THEN RAISE EXCEPTION 'Broadcast hold settlement was refused'; END IF;
  UPDATE public.app_whatsapp_broadcasts SET wallet_charge_total = v_total, wallet_settled_at = now(), updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('settled', true, 'charged_sar', v_total);
END $$;

CREATE OR REPLACE FUNCTION app_private.whatsapp_cloud_broadcast_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN RETURN coalesce(NEW, OLD); END IF;
  PERFORM public.app_whatsapp_cloud_settle_broadcast(coalesce(NEW.broadcast_id, OLD.broadcast_id));
  RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS app_whatsapp_broadcast_billing_settle ON public.app_whatsapp_broadcast_recipients;
CREATE TRIGGER app_whatsapp_broadcast_billing_settle AFTER UPDATE OF status ON public.app_whatsapp_broadcast_recipients
FOR EACH ROW EXECUTE FUNCTION app_private.whatsapp_cloud_broadcast_settle();

-- The monthly Wassel add-on is independent of Meta message billing. The SQL adapter is a
-- no-op until the wallet functions are installed; wallet failure never takes a working line down.
CREATE OR REPLACE FUNCTION app_private.whatsapp_cloud_subscription_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_line uuid; v_ref text;
BEGIN
  IF coalesce(NEW.provider, OLD.provider) <> 'meta_cloud' THEN RETURN coalesce(NEW, OLD); END IF;
  SELECT id INTO v_line FROM public.app_whatsapp_cloud_lines WHERE session_name = coalesce(NEW.session_name, OLD.session_name);
  IF v_line IS NULL THEN RETURN coalesce(NEW, OLD); END IF;
  v_ref := 'wa_line:' || v_line::text;
  IF TG_OP <> 'DELETE' AND NEW.inbound_enabled AND (TG_OP = 'INSERT' OR OLD.inbound_enabled IS DISTINCT FROM NEW.inbound_enabled) THEN
    BEGIN PERFORM app_private.wa_subscription_activate('whatsapp_line_official', v_ref, '{"provider":"meta_cloud"}'::jsonb);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Official-line subscription activation deferred'; END;
  ELSIF TG_OP = 'DELETE' OR (OLD.inbound_enabled AND NOT NEW.inbound_enabled AND NOT NEW.pairing_enabled) THEN
    BEGIN PERFORM app_private.wa_subscription_end(v_ref);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Official-line subscription ending deferred'; END;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS app_whatsapp_cloud_subscription ON public.app_whatsapp_connections;
DROP TRIGGER IF EXISTS app_whatsapp_cloud_subscription_change ON public.app_whatsapp_connections;
DROP TRIGGER IF EXISTS app_whatsapp_cloud_subscription_update ON public.app_whatsapp_connections;
DROP TRIGGER IF EXISTS app_whatsapp_cloud_subscription_delete ON public.app_whatsapp_connections;
CREATE TRIGGER app_whatsapp_cloud_subscription_change AFTER INSERT
ON public.app_whatsapp_connections FOR EACH ROW EXECUTE FUNCTION app_private.whatsapp_cloud_subscription_lifecycle();
-- Read the cloud-line id before its ON DELETE CASCADE removes it.
CREATE TRIGGER app_whatsapp_cloud_subscription_delete BEFORE DELETE
ON public.app_whatsapp_connections FOR EACH ROW EXECUTE FUNCTION app_private.whatsapp_cloud_subscription_lifecycle();
CREATE TRIGGER app_whatsapp_cloud_subscription_update AFTER UPDATE OF inbound_enabled, pairing_enabled
ON public.app_whatsapp_connections FOR EACH ROW EXECUTE FUNCTION app_private.whatsapp_cloud_subscription_lifecycle();

REVOKE ALL ON FUNCTION app_private.whatsapp_cloud_secret_store(uuid,text,text),
  public.app_whatsapp_cloud_token_store(uuid,text), public.app_whatsapp_cloud_pin_store(uuid,text),
  public.app_whatsapp_cloud_token_read(uuid), public.app_whatsapp_cloud_signup_state(uuid,text,jsonb),
  public.app_whatsapp_cloud_signup_ready(uuid,text), public.app_whatsapp_broadcast_hold(uuid,numeric),
  public.app_whatsapp_broadcast_hold_clear(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_cloud_secret_store(uuid,text,text),
  public.app_whatsapp_cloud_token_store(uuid,text), public.app_whatsapp_cloud_pin_store(uuid,text),
  public.app_whatsapp_cloud_token_read(uuid), public.app_whatsapp_cloud_signup_state(uuid,text,jsonb),
  public.app_whatsapp_cloud_signup_ready(uuid,text), public.app_whatsapp_broadcast_hold(uuid,numeric),
  public.app_whatsapp_broadcast_hold_clear(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_signup_begin(text,text,text,boolean),
  public.app_whatsapp_broadcast_estimate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_signup_begin(text,text,text,boolean),
  public.app_whatsapp_broadcast_estimate(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_usage_prepare(text,text,text,timestamptz,text,text,text,boolean),
  public.app_whatsapp_cloud_usage_wallet_done(text,text,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_usage_prepare(text,text,text,timestamptz,text,text,text,boolean),
  public.app_whatsapp_cloud_usage_wallet_done(text,text,numeric) TO service_role;
REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_settle_broadcast(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_settle_broadcast(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
