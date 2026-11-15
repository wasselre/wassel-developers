-- B13 round 1: Google Ads and X tokens that stay usable, one stored Google grant, and the Google Ads
-- account campaigns use. Built to the published specs (docs/marketing/platforms/google-ads.md, x.md), not
-- observed live; every Connect switch stays off (config/social-connect.json). Uses objects from
-- 20261112300000_social_connections.sql, 20261112301300_platform_data_deletion.sql (Vault 0.3.1 token deletion
-- through app_private.social_token_drop) and 20261112301500_meta_ad_account_picker.sql. No company data.
--
-- 1. account_kind 'login': one row per Google user (the OpenID `sub`) holds the Google token bundle. The Google
--    Ads customers it opens are child rows (parent_external_id = that `sub`) holding no token.
-- 2. Refresh single-flight: a short refresh lease per connection, and a narrow token swap that keeps identity,
--    mode, parent, connected_by and health.
-- 3. Disconnecting a Google login disconnects its customers; the registry permit follows a customer to its login.
-- 4. B12's admin erase holds a Google login or customer while Google campaigns hold wallet money.
-- 5. What each Google customer is (name, manager, currency) and the one customer campaigns use.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. The Google login kind.
ALTER TABLE public.app_social_connections DROP CONSTRAINT IF EXISTS app_social_connections_account_kind_check;
ALTER TABLE public.app_social_connections ADD CONSTRAINT app_social_connections_account_kind_check
  CHECK (account_kind IN ('business','page','ig_account','ad_account','profile','customer','organization','login'));

-- 2. Refresh lease: while one worker renews a token, others wait and then use its result (X may rotate the
--    refresh token, so two renewals with the same one could lose the grant).
ALTER TABLE public.app_social_connections ADD COLUMN IF NOT EXISTS refresh_lease uuid;
ALTER TABLE public.app_social_connections ADD COLUMN IF NOT EXISTS refresh_lease_until timestamptz;

-- Same as 20261112301500, plus: a new login drops any refresh lease, so a renewal that started on the older
-- grant can no longer store its token over the new one.
CREATE OR REPLACE FUNCTION public.app_social_connection_upsert(
  p_platform text,
  p_kind text,
  p_external_id text,
  p_display_name text,
  p_scopes text[],
  p_token text,
  p_expires_at timestamptz,
  p_parent text,
  p_mode text,
  p_connected_by uuid
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_id uuid;
  v_old_name text;
  v_old_mode text;
  v_new_name text;
  v_found boolean := false;
BEGIN
  SELECT c.id, c.token_secret_name, c.mode INTO v_id, v_old_name, v_old_mode
    FROM public.app_social_connections c
   WHERE c.platform = p_platform AND c.account_kind = p_kind AND c.external_id = p_external_id
   FOR UPDATE;
  v_found := v_id IS NOT NULL;
  IF v_found AND v_old_mode = 'wassel_managed' AND p_mode = 'client_owned' AND p_kind IN ('business','ad_account') THEN
    RAISE EXCEPTION 'managed_row_protected' USING ERRCODE = '22023';
  END IF;
  v_id := COALESCE(v_id, gen_random_uuid());

  IF NULLIF(p_token, '') IS NOT NULL THEN
    v_new_name := 'social_connection:' || v_id::text || ':' || gen_random_uuid()::text;
    PERFORM app_private.social_token_put(v_new_name, p_token);
  ELSIF v_found THEN
    v_new_name := v_old_name;
  ELSE
    RAISE EXCEPTION 'A token is required for a new social connection' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.app_social_connections(
    id, platform, account_kind, external_id, display_name, scopes, token_secret_name,
    token_expires_at, health, health_detail, mode, parent_external_id, connected_by, last_checked_at)
  VALUES(
    v_id, p_platform, p_kind, p_external_id, p_display_name, COALESCE(p_scopes, '{}'), v_new_name,
    p_expires_at, 'connected', NULL, COALESCE(p_mode, 'wassel_managed'), p_parent, p_connected_by, now())
  ON CONFLICT(platform, account_kind, external_id) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    scopes = EXCLUDED.scopes,
    token_secret_name = EXCLUDED.token_secret_name,
    token_expires_at = EXCLUDED.token_expires_at,
    health = 'connected',
    health_detail = NULL,
    mode = EXCLUDED.mode,
    parent_external_id = EXCLUDED.parent_external_id,
    connected_by = COALESCE(EXCLUDED.connected_by, public.app_social_connections.connected_by),
    refresh_lease = NULL,
    refresh_lease_until = NULL,
    last_checked_at = now(),
    updated_at = now();

  IF v_old_name IS NOT NULL AND v_old_name IS DISTINCT FROM v_new_name THEN
    PERFORM app_private.social_token_drop(v_old_name);
  END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.app_social_connection_upsert(text,text,text,text,text[],text,timestamptz,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_upsert(text,text,text,text,text[],text,timestamptz,text,text,uuid) TO service_role;

-- Returns {"state": "fresh", "token"} when the stored token is good for more than p_margin_seconds (another
-- worker may just have renewed it), {"state": "busy"} while another worker holds the lease,
-- {"state": "unavailable"} for a disconnected or unhealthy row, or {"state": "claimed", "lease", "platform",
-- "token"} with a 30-second lease. The token is the stored Vault value (the versioned access/refresh bundle).
CREATE OR REPLACE FUNCTION public.app_social_connection_refresh_begin(p_id uuid, p_margin_seconds integer DEFAULT 300)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_row public.app_social_connections%ROWTYPE;
  v_lease uuid;
BEGIN
  SELECT * INTO v_row FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  IF v_row.health <> 'connected' OR v_row.token_secret_name IS NULL THEN
    RETURN jsonb_build_object('state', 'unavailable');
  END IF;
  IF v_row.token_expires_at IS NULL OR v_row.token_expires_at > now() + make_interval(secs => GREATEST(COALESCE(p_margin_seconds, 300), 0)) THEN
    RETURN jsonb_build_object('state', 'fresh', 'token', app_private.social_token_get(v_row.token_secret_name),
                              'expires_at', v_row.token_expires_at);
  END IF;
  IF v_row.refresh_lease IS NOT NULL AND v_row.refresh_lease_until > now() THEN
    RETURN jsonb_build_object('state', 'busy');
  END IF;
  v_lease := gen_random_uuid();
  UPDATE public.app_social_connections
     SET refresh_lease = v_lease, refresh_lease_until = now() + interval '30 seconds'
   WHERE id = p_id;
  RETURN jsonb_build_object('state', 'claimed', 'lease', v_lease, 'platform', v_row.platform,
                            'token', app_private.social_token_get(v_row.token_secret_name));
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_refresh_begin(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_refresh_begin(uuid, integer) TO service_role;

-- Swaps only the Vault secret, the expiry and (when given) the scopes, for the worker holding the lease. A row
-- disconnected meanwhile keeps no token: the swap is refused and the new secret is never written.
CREATE OR REPLACE FUNCTION public.app_social_connection_replace_token(
  p_id uuid, p_lease uuid, p_token text, p_expires_at timestamptz, p_scopes text[]
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_row public.app_social_connections%ROWTYPE;
  v_new_name text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app_social_connection_refresh:' || p_id::text));
  SELECT * INTO v_row FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  IF p_lease IS NULL OR v_row.refresh_lease IS DISTINCT FROM p_lease THEN
    RAISE EXCEPTION 'refresh_lease_lost' USING ERRCODE = '55000';
  END IF;
  IF v_row.token_secret_name IS NULL OR v_row.health = 'revoked' THEN
    UPDATE public.app_social_connections SET refresh_lease = NULL, refresh_lease_until = NULL WHERE id = p_id;
    RAISE EXCEPTION 'connection_disconnected' USING ERRCODE = '55000';
  END IF;
  IF NULLIF(p_token, '') IS NULL THEN RAISE EXCEPTION 'A token is required' USING ERRCODE = '22023'; END IF;
  v_new_name := 'social_connection:' || p_id::text || ':' || gen_random_uuid()::text;
  PERFORM app_private.social_token_put(v_new_name, p_token);
  UPDATE public.app_social_connections
     SET token_secret_name = v_new_name,
         token_expires_at = p_expires_at,
         scopes = CASE WHEN cardinality(COALESCE(p_scopes, '{}')) > 0 THEN p_scopes ELSE scopes END,
         refresh_lease = NULL, refresh_lease_until = NULL,
         last_checked_at = now(), updated_at = now()
   WHERE id = p_id;
  PERFORM app_private.social_token_drop(v_row.token_secret_name);
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_replace_token(uuid, uuid, text, timestamptz, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_replace_token(uuid, uuid, text, timestamptz, text[]) TO service_role;

-- Gives the lease back after a failed renewal. With p_health (needs_reconnect when the platform refused the
-- grant) the row's health changes too; without it only the lease is released. Returns whether the lease was held.
CREATE OR REPLACE FUNCTION public.app_social_connection_refresh_release(p_id uuid, p_lease uuid, p_health text, p_detail text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_health IS NOT NULL AND p_health NOT IN ('needs_reconnect','error') THEN
    RAISE EXCEPTION 'Invalid refresh health' USING ERRCODE = '22023';
  END IF;
  UPDATE public.app_social_connections
     SET refresh_lease = NULL, refresh_lease_until = NULL,
         health = CASE WHEN p_health IS NOT NULL AND health <> 'revoked' THEN p_health ELSE health END,
         health_detail = CASE WHEN p_health IS NOT NULL AND health <> 'revoked' THEN NULLIF(btrim(p_detail), '') ELSE health_detail END,
         last_checked_at = CASE WHEN p_health IS NOT NULL THEN now() ELSE last_checked_at END,
         updated_at = now()
   WHERE id = p_id AND refresh_lease = p_lease;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_refresh_release(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_refresh_release(uuid, uuid, text, text) TO service_role;

-- 3. Same as 20261112301500, plus: disconnecting a client's Google login disconnects the customers found
--    through it (marked as disconnected with the sign-in, so a new sign-in brings them back), and a
--    disconnect drops any refresh lease.
CREATE OR REPLACE FUNCTION public.app_social_connection_disconnect(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_row public.app_social_connections%ROWTYPE;
  v_child uuid;
BEGIN
  SELECT * INTO v_row FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  PERFORM app_private.social_token_drop(v_row.token_secret_name);
  UPDATE public.app_social_connections
     SET token_secret_name = NULL, token_expires_at = NULL, health = 'revoked', health_detail = NULL,
         refresh_lease = NULL, refresh_lease_until = NULL,
         last_checked_at = now(), updated_at = now()
   WHERE id = p_id;
  IF v_row.platform = 'meta' AND v_row.account_kind = 'business' AND v_row.mode = 'client_owned' THEN
    FOR v_child IN
      SELECT a.id FROM public.app_social_connections a
       WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
         AND a.parent_external_id = v_row.external_id AND a.health <> 'revoked'
    LOOP
      PERFORM public.app_social_connection_disconnect(v_child);
    END LOOP;
  END IF;
  IF v_row.platform = 'google_ads' AND v_row.account_kind = 'login' AND v_row.mode = 'client_owned' THEN
    FOR v_child IN
      SELECT a.id FROM public.app_social_connections a
       WHERE a.platform = 'google_ads' AND a.account_kind = 'customer' AND a.mode = 'client_owned'
         AND a.parent_external_id = v_row.external_id AND a.health <> 'revoked'
    LOOP
      PERFORM public.app_social_connection_disconnect(v_child);
      UPDATE public.app_social_connections SET health_detail = 'Disconnected with its Google sign-in.' WHERE id = v_child;
    END LOOP;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_disconnect(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_disconnect(uuid) TO service_role;

-- Same as 20261112300000, plus: a client's Google Ads customer holds no token of its own, so it is permitted
-- while it is connected and the Google login it came from holds a connected, unexpired token.
CREATE OR REPLACE FUNCTION public.app_social_connection_permits(p_platform text, p_external_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.app_social_connections c
     WHERE c.platform = p_platform AND c.external_id = p_external_id
       AND c.health = 'connected' AND c.token_secret_name IS NOT NULL
       AND (c.token_expires_at IS NULL OR c.token_expires_at > now()))
  OR EXISTS(
    SELECT 1 FROM public.app_social_connections c
      JOIN public.app_social_connections l
        ON l.platform = 'google_ads' AND l.account_kind = 'login' AND l.mode = 'client_owned'
       AND l.external_id = c.parent_external_id
     WHERE p_platform = 'google_ads' AND c.platform = 'google_ads' AND c.account_kind = 'customer'
       AND c.mode = 'client_owned' AND c.external_id = p_external_id AND c.health = 'connected'
       AND l.health = 'connected' AND l.token_secret_name IS NOT NULL
       AND (l.token_expires_at IS NULL OR l.token_expires_at > now()))
$$;
REVOKE ALL ON FUNCTION public.app_social_connection_permits(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_permits(text,text) TO service_role;

-- 4. Same as 20261112301300, except the running-campaign hold also covers a Google Ads customer and the
--    Google login whose customers it would erase.
CREATE OR REPLACE FUNCTION public.app_social_connection_erase(p_id uuid, p_by uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_platform text;
  v_ids uuid[];
  v_ad_platforms text[];
  v_campaigns jsonb := '[]'::jsonb;
  v_code text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
  v_count integer;
BEGIN
  SELECT c.platform INTO v_platform FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  v_ids := app_private.social_connections_with_children(ARRAY[p_id]);
  IF EXISTS (SELECT 1 FROM public.app_social_connections c WHERE c.id = ANY(v_ids) AND c.mode = 'wassel_managed') THEN
    RETURN jsonb_build_object('erased', false, 'reason', 'wassel_managed');
  END IF;

  SELECT COALESCE(array_agg(DISTINCT c.platform), '{}') INTO v_ad_platforms
    FROM public.app_social_connections c WHERE c.id = ANY(v_ids) AND c.account_kind IN ('ad_account', 'customer', 'login');
  IF cardinality(v_ad_platforms) > 0 AND to_regclass('public.app_ad_holds') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(jsonb_agg(DISTINCT h.campaign_ref), '[]'::jsonb)
                 FROM public.app_ad_holds h WHERE h.status = 'open' AND h.platform = ANY($1)$q$
      INTO v_campaigns USING v_ad_platforms;
    IF jsonb_array_length(v_campaigns) > 0 THEN
      RETURN jsonb_build_object('erased', false, 'reason', 'running_campaigns', 'campaigns', v_campaigns);
    END IF;
  END IF;

  v_count := app_private.social_connections_erase(v_ids);
  INSERT INTO public.app_platform_data_deletions(confirmation_code, platform, source, status, held, connections_deleted, requested_at, completed_at, requested_by)
  VALUES (v_code, v_platform, 'company_admin', 'completed', v_count > 0, v_count, now(), now(), p_by);
  RETURN jsonb_build_object('erased', true, 'confirmation_code', v_code);
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_erase(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_erase(uuid, uuid) TO service_role;

-- 5. What Google said about each customer at the last login (GAQL on `customer`). Deleted with the customer.
CREATE TABLE IF NOT EXISTS public.app_google_ads_customer_details (
  connection_id uuid PRIMARY KEY REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  descriptive_name text CHECK (descriptive_name IS NULL OR (descriptive_name = btrim(descriptive_name) AND descriptive_name <> '')),
  manager boolean NOT NULL DEFAULT false,
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  readable boolean NOT NULL DEFAULT true,
  discovered_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_google_ads_customer_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_google_ads_customer_details FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_google_ads_customer_details TO service_role;

-- The one Google Ads customer campaigns use (B14/B18 read it). One row.
CREATE TABLE IF NOT EXISTS public.app_google_ads_campaign_account (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  connection_id uuid REFERENCES public.app_social_connections(id) ON DELETE SET NULL,
  chosen_by uuid,
  chosen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_google_ads_campaign_account ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_google_ads_campaign_account FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_google_ads_campaign_account TO service_role;

-- Stores the customers one Google login opens: tokenless child rows under the login, with their details.
-- p_customers: [{"customerId": "1234567890", "displayName": text, "name": text|null, "manager": bool,
-- "currency": text|null, "readable": bool}]. A Wassel-managed customer is never taken over (it keeps its own
-- token). A customer the team disconnected stays disconnected (only one disconnected together with its Google
-- sign-in comes back). A customer this login listed before but not now needs reconnecting. Returns the rows stored.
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
                    THEN 'revoked' ELSE 'connected' END,
      health_detail = CASE WHEN public.app_social_connections.health = 'revoked'
                     AND public.app_social_connections.health_detail IS DISTINCT FROM 'Disconnected with its Google sign-in.'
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
     SET health = 'needs_reconnect',
         health_detail = 'This Google login no longer opens this account. Reconnect with a login that can.',
         last_checked_at = now(), updated_at = now()
   WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.mode = 'client_owned'
     AND c.parent_external_id = v_login.external_id AND c.health = 'connected' AND NOT (c.external_id = ANY(v_seen));
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_login_customers_replace(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_login_customers_replace(uuid, jsonb) TO service_role;

-- The client's Google Ads customers with what is known about each, for the campaign-account choice.
CREATE OR REPLACE FUNCTION public.app_google_ads_customer_choices_list() RETURNS TABLE(
  id uuid, customer_id text, display_name text, manager boolean, currency text, readable boolean,
  health text, login_health text, chosen boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.external_id, c.display_name, COALESCE(d.manager, false), d.currency, COALESCE(d.readable, false),
         c.health, l.health,
         EXISTS (SELECT 1 FROM public.app_google_ads_campaign_account a WHERE a.connection_id = c.id)
    FROM public.app_social_connections c
    LEFT JOIN public.app_google_ads_customer_details d ON d.connection_id = c.id
    LEFT JOIN public.app_social_connections l
      ON l.platform = 'google_ads' AND l.account_kind = 'login' AND l.external_id = c.parent_external_id
   WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.mode = 'client_owned' AND c.health <> 'revoked'
   ORDER BY COALESCE(d.manager, false), c.display_name, c.id
$$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_choices_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_choices_list() TO service_role;

-- Records the customer campaigns use. Refused (22023 with a code) for an unknown or Wassel-managed customer,
-- a manager account, one whose details could not be read, one that needs reconnecting, and while Google
-- campaigns hold wallet money on the current choice.
CREATE OR REPLACE FUNCTION public.app_google_ads_customer_choose(p_connection uuid, p_chosen_by uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row record;
  v_current uuid;
  v_open integer := 0;
BEGIN
  SELECT c.id, c.mode, c.health, COALESCE(d.manager, false) AS manager, COALESCE(d.readable, false) AS readable, l.health AS login_health
    INTO v_row
    FROM public.app_social_connections c
    LEFT JOIN public.app_google_ads_customer_details d ON d.connection_id = c.id
    LEFT JOIN public.app_social_connections l
      ON l.platform = 'google_ads' AND l.account_kind = 'login' AND l.external_id = c.parent_external_id
   WHERE c.id = p_connection AND c.platform = 'google_ads' AND c.account_kind = 'customer'
   FOR UPDATE OF c;
  IF NOT FOUND OR v_row.mode <> 'client_owned' THEN RAISE EXCEPTION 'choice_not_found' USING ERRCODE = '22023'; END IF;
  IF v_row.manager THEN RAISE EXCEPTION 'manager_account' USING ERRCODE = '22023'; END IF;
  IF NOT v_row.readable THEN RAISE EXCEPTION 'account_unreadable' USING ERRCODE = '22023'; END IF;
  IF v_row.health <> 'connected' OR v_row.login_health IS DISTINCT FROM 'connected' THEN
    RAISE EXCEPTION 'not_connected' USING ERRCODE = '22023';
  END IF;
  SELECT a.connection_id INTO v_current FROM public.app_google_ads_campaign_account a WHERE a.id FOR UPDATE;
  IF v_current IS NOT NULL AND v_current <> p_connection AND to_regclass('public.app_ad_holds') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*)::int FROM public.app_ad_holds h WHERE h.status = 'open' AND h.platform = 'google_ads'$q$ INTO v_open;
    IF v_open > 0 THEN RAISE EXCEPTION 'campaigns_active' USING ERRCODE = '22023'; END IF;
  END IF;
  INSERT INTO public.app_google_ads_campaign_account(id, connection_id, chosen_by, chosen_at)
  VALUES (true, p_connection, p_chosen_by, now())
  ON CONFLICT (id) DO UPDATE SET connection_id = EXCLUDED.connection_id, chosen_by = EXCLUDED.chosen_by, chosen_at = now();
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_choose(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_choose(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
