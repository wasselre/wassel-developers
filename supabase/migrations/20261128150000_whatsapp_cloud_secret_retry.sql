-- Official WhatsApp sign-up: a retry can finish on the same number.
--
-- 1. Secrets. A failed sign-up keeps its line row, and a retry for the same number and account reuses
--    it (app_whatsapp_cloud_signup_begin, 20261112700600). The line's secrets are named by the line id
--    (whatsapp_cloud_token_<line>, whatsapp_cloud_pin_<line>), and Supabase Vault keeps one secret per
--    name (unique index vault.secrets_name_idx). The store always called vault.create_secret, so the
--    retry's store failed and "try again" could never finish on that number. It now replaces the value
--    of an existing secret with vault.update_secret, as app_private.telephony_secret_write does
--    (20261112200500), and creates the secret only when none exists. Same signature, checks, names and
--    grants as before; one writer per secret name at a time.
-- 2. The PIN. If an earlier attempt's registration reached Meta, Meta keeps that PIN as the number's
--    two-step PIN, and a new one would be refused (133005). public.app_whatsapp_cloud_pin_read gives the
--    server the stored PIN (service role only, like app_whatsapp_cloud_token_read) so a retry reuses it.
-- 3. A stuck attempt. A sign-up cut off mid-way (a request ended by the platform, or a failure write
--    that did not land) left the line in an in-progress state, and begin refused it for good. Begin now
--    also reuses an in-progress line that has not moved for 10 minutes; a real attempt takes well under
--    a minute. Active and manual lines, and any line already receiving messages, are never reused. Its
--    grants are unchanged (CREATE OR REPLACE).
--
-- Backward compatible and replayable: CREATE OR REPLACE and one new function, no data change.

CREATE OR REPLACE FUNCTION app_private.whatsapp_cloud_secret_store(p_line uuid, p_kind text, p_secret text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_name text; v_description text; v_id uuid;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  IF p_kind NOT IN ('token', 'pin') OR p_secret IS NULL OR p_secret = '' THEN RAISE EXCEPTION 'A line secret is required'; END IF;
  IF p_kind = 'pin' AND p_secret !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'The registration PIN must have six digits'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE id = p_line) THEN RAISE EXCEPTION 'Unknown official line'; END IF;
  v_name := 'whatsapp_cloud_' || p_kind || '_' || p_line::text;
  v_description := 'Official WhatsApp line ' || p_kind;
  IF to_regclass('vault.secrets') IS NULL THEN RAISE EXCEPTION 'Supabase Vault is not installed'; END IF;
  -- Two stores for the same line in parallel must not both try to create the name.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_name, 0));
  EXECUTE 'SELECT id FROM vault.secrets WHERE name = $1' INTO v_id USING v_name;
  IF v_id IS NOT NULL THEN
    EXECUTE 'SELECT vault.update_secret($1, $2)' USING v_id, p_secret;
  ELSIF to_regprocedure('vault.create_secret(text,text,text,uuid)') IS NOT NULL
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

REVOKE ALL ON FUNCTION app_private.whatsapp_cloud_secret_store(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.whatsapp_cloud_secret_store(uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_pin_read(p_line uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_name text; v_secret text;
BEGIN
  IF NOT app_private.whatsapp_cloud_module_on() THEN
    RAISE EXCEPTION 'Official WhatsApp is not enabled' USING ERRCODE = 'WS409';
  END IF;
  SELECT pin_secret_name INTO v_name FROM public.app_whatsapp_cloud_lines WHERE id = p_line;
  IF v_name IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1' INTO v_secret USING v_name;
  RETURN v_secret;
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_cloud_pin_read(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_cloud_pin_read(uuid) TO service_role;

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
    -- Reused only when it failed, or when an attempt stopped mid-way and has not moved for 10 minutes.
    -- A line already receiving messages finished activating even if its last state write was lost, so it
    -- is never taken over (that would switch its receiving off).
    IF v_line.waba_id <> p_waba_id OR NOT (
         v_line.signup_state = 'failed'
         OR (v_line.signup_state IN ('exchanging', 'subscribing', 'registering', 'verifying')
             AND v_line.updated_at < now() - interval '10 minutes'
             AND NOT EXISTS (SELECT 1 FROM public.app_whatsapp_connections c
                              WHERE c.session_name = v_line.session_name AND c.inbound_enabled))) THEN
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
