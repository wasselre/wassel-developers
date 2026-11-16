-- B13 follow-up: a team member can mark one revoked client-owned Google Ads customer to come back at the next
-- Google sign-in. A login that lists it revives it; a login that does not leaves it revoked with a plain reason.
-- Adds service-role mark/unmark functions, clears stale campaign choices, and replaces the customer replacement
-- and choices-list functions from 20261112301600_connect_google_x_tokens.sql without changing their other behaviour.
-- No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.app_google_ads_customer_readd(p_connection uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row public.app_social_connections%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.app_social_connections c WHERE c.id = p_connection FOR UPDATE;
  IF NOT FOUND OR v_row.platform <> 'google_ads' OR v_row.account_kind <> 'customer' OR v_row.mode <> 'client_owned' THEN
    RAISE EXCEPTION 'choice_not_found' USING ERRCODE = '22023';
  END IF;
  IF v_row.health <> 'revoked' THEN RETURN; END IF;
  UPDATE public.app_social_connections
     SET health = 'revoked', health_detail = 'Comes back at the next Google sign-in.', updated_at = now()
   WHERE id = p_connection;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_readd(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_readd(uuid) TO service_role;

-- Same as 20261112301600, except a customer explicitly marked for re-add is revived when listed, and a marked
-- customer this login does not list stays revoked with the reason. Every other behaviour is unchanged.
CREATE OR REPLACE FUNCTION public.app_google_ads_login_customers_replace(p_login uuid, p_customers jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_login public.app_social_connections%ROWTYPE;
  v_item jsonb;
  v_customer text;
  v_existing public.app_social_connections%ROWTYPE;
  v_id uuid;
  v_seen text[] := '{}';
  v_count integer := 0;
BEGIN
  SELECT * INTO v_login FROM public.app_social_connections c WHERE c.id = p_login FOR UPDATE;
  IF NOT FOUND OR v_login.platform <> 'google_ads' OR v_login.account_kind <> 'login' OR v_login.mode <> 'client_owned' THEN
    RAISE EXCEPTION 'google_login_not_found' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(p_customers, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Invalid customer list' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_customers, '[]'::jsonb)) LOOP
    v_customer := v_item->>'customerId';
    IF v_customer IS NULL OR v_customer !~ '^[0-9]{1,20}$' OR NULLIF(btrim(v_item->>'displayName'), '') IS NULL THEN
      RAISE EXCEPTION 'Invalid Google Ads customer' USING ERRCODE = '22023';
    END IF;
    v_existing := NULL;
    SELECT * INTO v_existing FROM public.app_social_connections c
     WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.external_id = v_customer FOR UPDATE;
    IF v_existing.id IS NOT NULL AND v_existing.mode = 'wassel_managed' THEN CONTINUE; END IF;
    v_id := COALESCE(v_existing.id, gen_random_uuid());
    INSERT INTO public.app_social_connections(
      id, platform, account_kind, external_id, display_name, scopes, token_secret_name, token_expires_at,
      health, health_detail, mode, parent_external_id, connected_by, last_checked_at)
    VALUES (v_id, 'google_ads', 'customer', v_customer, btrim(v_item->>'displayName'), v_login.scopes, NULL, NULL,
      'connected', NULL, 'client_owned', v_login.external_id, v_login.connected_by, now())
    ON CONFLICT (platform, account_kind, external_id) DO UPDATE SET
      display_name = EXCLUDED.display_name, scopes = EXCLUDED.scopes, token_secret_name = NULL, token_expires_at = NULL,
      health = CASE WHEN public.app_social_connections.health = 'revoked'
                     AND public.app_social_connections.health_detail IS DISTINCT FROM 'Disconnected with its Google sign-in.'
                     AND public.app_social_connections.health_detail IS DISTINCT FROM 'Comes back at the next Google sign-in.'
                    THEN 'revoked' ELSE 'connected' END,
      health_detail = CASE WHEN public.app_social_connections.health = 'revoked'
                     AND public.app_social_connections.health_detail IS DISTINCT FROM 'Disconnected with its Google sign-in.'
                     AND public.app_social_connections.health_detail IS DISTINCT FROM 'Comes back at the next Google sign-in.'
                    THEN public.app_social_connections.health_detail END,
      mode = 'client_owned', parent_external_id = EXCLUDED.parent_external_id,
      connected_by = COALESCE(EXCLUDED.connected_by, public.app_social_connections.connected_by),
      refresh_lease = NULL, refresh_lease_until = NULL, last_checked_at = now(), updated_at = now();
    -- A customer row that held its own copy of the grant before (an earlier login) keeps none now.
    PERFORM app_private.social_token_drop(v_existing.token_secret_name);
    INSERT INTO public.app_google_ads_customer_details(connection_id, descriptive_name, manager, currency, readable, discovered_at)
    VALUES (v_id, NULLIF(btrim(v_item->>'name'), ''), COALESCE((v_item->>'manager')::boolean, false),
      CASE WHEN v_item->>'currency' ~ '^[A-Z]{3}$' THEN v_item->>'currency' END,
      COALESCE((v_item->>'readable')::boolean, true), now())
    ON CONFLICT (connection_id) DO UPDATE SET
      descriptive_name = EXCLUDED.descriptive_name, manager = EXCLUDED.manager, currency = EXCLUDED.currency,
      readable = EXCLUDED.readable, discovered_at = EXCLUDED.discovered_at;
    v_seen := v_seen || v_customer;
    v_count := v_count + 1;
  END LOOP;
  UPDATE public.app_social_connections c
     SET health_detail = 'This Google login does not open this account. Sign in with a Google login that can.',
         updated_at = now()
   WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.mode = 'client_owned'
     AND c.health = 'revoked'
     AND c.health_detail = 'Comes back at the next Google sign-in.' AND NOT (c.external_id = ANY(v_seen));
  UPDATE public.app_social_connections c
     SET health = 'needs_reconnect',
         health_detail = 'This Google login no longer opens this account. Reconnect with a login that can.',
         last_checked_at = now(), updated_at = now()
   WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.mode = 'client_owned'
     AND c.parent_external_id = v_login.external_id AND c.health = 'connected' AND NOT (c.external_id = ANY(v_seen));
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_login_customers_replace(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_login_customers_replace(uuid, jsonb) TO service_role;

-- A callback that failed before discovering customers must not leave the customer marked for a later sign-in.
CREATE OR REPLACE FUNCTION public.app_google_ads_customer_unmark(p_connection uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_social_connections
     SET health_detail = NULL
   WHERE id = p_connection AND platform = 'google_ads' AND account_kind = 'customer' AND mode = 'client_owned'
     AND health = 'revoked' AND health_detail = 'Comes back at the next Google sign-in.';
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_unmark(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_unmark(uuid) TO service_role;

-- A campaign can use its chosen customer only while that customer is connected.
CREATE OR REPLACE FUNCTION public.app_google_ads_customer_choice_health_clear() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.platform = 'google_ads' AND NEW.account_kind = 'customer'
     AND OLD.health = 'connected' AND NEW.health <> 'connected' THEN
    UPDATE public.app_google_ads_campaign_account SET connection_id = NULL WHERE connection_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_choice_health_clear() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS app_google_ads_customer_choice_health_clear ON public.app_social_connections;
CREATE TRIGGER app_google_ads_customer_choice_health_clear
AFTER UPDATE OF health ON public.app_social_connections
FOR EACH ROW EXECUTE FUNCTION public.app_google_ads_customer_choice_health_clear();

-- Same as 20261112301600, except a choice counts only while its customer is connected.
CREATE OR REPLACE FUNCTION public.app_google_ads_customer_choices_list() RETURNS TABLE(
  id uuid, customer_id text, display_name text, manager boolean, currency text, readable boolean,
  health text, login_health text, chosen boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.external_id, c.display_name, COALESCE(d.manager, false), d.currency, COALESCE(d.readable, false),
         c.health, l.health,
         EXISTS (SELECT 1 FROM public.app_google_ads_campaign_account a WHERE a.connection_id = c.id AND c.health = 'connected')
    FROM public.app_social_connections c
    LEFT JOIN public.app_google_ads_customer_details d ON d.connection_id = c.id
    LEFT JOIN public.app_social_connections l
      ON l.platform = 'google_ads' AND l.account_kind = 'login' AND l.external_id = c.parent_external_id
   WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.mode = 'client_owned' AND c.health <> 'revoked'
   ORDER BY COALESCE(d.manager, false), c.display_name, c.id
$$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_choices_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_choices_list() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
