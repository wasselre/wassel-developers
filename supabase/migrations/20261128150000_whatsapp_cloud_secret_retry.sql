-- Official WhatsApp sign-up: a retried sign-up can store its new token and PIN.
--
-- A failed sign-up keeps its line row, and a retry for the same number and account reuses it
-- (app_whatsapp_cloud_signup_begin, 20261112700600). The line's secrets are named by the line id
-- (whatsapp_cloud_token_<line>, whatsapp_cloud_pin_<line>), and Supabase Vault keeps one secret per
-- name (unique index vault.secrets_name_idx). The store always called vault.create_secret, so the
-- retry's store failed and "try again" could never finish on that number. It now replaces the value
-- of an existing secret with vault.update_secret, as app_private.telephony_secret_write does
-- (20261112200500), and creates the secret only when none exists.
--
-- Same signature, checks, names and grants as before; one writer per secret name at a time.
-- Backward compatible and replayable: CREATE OR REPLACE, no data change.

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
