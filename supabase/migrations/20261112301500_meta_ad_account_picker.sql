-- B7: Meta Connect lists the client's business portfolios and their ad accounts; the client chooses the ad
-- account, Facebook Page and Instagram account Wassel runs campaigns with. The ad account is registered in
-- app_social_connections as `client_owned` with its own copy of the portfolio's system-user token in Vault.
-- Behind config/social-connect.json `metaAdAccountPickerEnabled` (off). Built to the published spec
-- (docs/marketing/platforms/meta.md §3.1), not observed live. Uses objects from
-- 20261112300000_social_connections.sql and 20261112301300_platform_data_deletion.sql (B12: the person a
-- connection came from, app_social_connection_identities; token deletion stays app_private.social_token_drop), and reads app_meta_objects / app_meta_campaign_drafts (October
-- migrations) only when they exist. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Which ad account each imported Meta object came from (BW-12), so a switch is blocked only by campaigns on the
-- account they belong to. Filled by the insights import while the picker is on; NULL for rows imported before.
DO $do$
BEGIN
  IF to_regclass('public.app_meta_objects') IS NOT NULL THEN
    ALTER TABLE public.app_meta_objects ADD COLUMN IF NOT EXISTS ad_account_id text CHECK (ad_account_id ~ '^act_[0-9]+$');
  END IF;
END $do$;

-- What the client's last Meta login could see. Service role only.
CREATE TABLE IF NOT EXISTS public.app_meta_ad_account_choices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_connection_id uuid NOT NULL REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  business_id text NOT NULL CHECK (business_id ~ '^[0-9]+$'),
  business_name text NOT NULL CHECK (business_name = btrim(business_name) AND business_name <> ''),
  relation text NOT NULL CHECK (relation IN ('owned','client')),
  ad_account_id text NOT NULL CHECK (ad_account_id ~ '^act_[0-9]+$'),
  account_name text NOT NULL CHECK (account_name = btrim(account_name) AND account_name <> ''),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  account_status integer,
  has_funding_source boolean NOT NULL DEFAULT false,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_connection_id, ad_account_id)
);
ALTER TABLE public.app_meta_ad_account_choices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_meta_ad_account_choices FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_meta_ad_account_choices TO service_role;

-- The Pages and Instagram accounts found through each Meta login, so a choice stays inside one login.
CREATE TABLE IF NOT EXISTS public.app_meta_login_assets (
  business_connection_id uuid NOT NULL REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('page','ig_account')),
  PRIMARY KEY (business_connection_id, connection_id)
);
ALTER TABLE public.app_meta_login_assets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_meta_login_assets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_meta_login_assets TO service_role;

-- The Page and Instagram account the client chose for campaigns on its own ad account. One row.
CREATE TABLE IF NOT EXISTS public.app_meta_campaign_identity (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  page_connection_id uuid REFERENCES public.app_social_connections(id) ON DELETE SET NULL,
  ig_connection_id uuid REFERENCES public.app_social_connections(id) ON DELETE SET NULL,
  chosen_by uuid,
  chosen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_meta_campaign_identity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_meta_campaign_identity FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_meta_campaign_identity TO service_role;

-- Same as 20261112300000, plus: a Wassel-managed business or ad account is never turned into a client-owned
-- one by a client's login (BW-8).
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
    last_checked_at = now(),
    updated_at = now();

  IF v_old_name IS NOT NULL AND v_old_name IS DISTINCT FROM v_new_name THEN
    PERFORM app_private.social_token_drop(v_old_name);
  END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.app_social_connection_upsert(text,text,text,text,text[],text,timestamptz,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_upsert(text,text,text,text,text[],text,timestamptz,text,text,uuid) TO service_role;

-- Disconnecting a client's Meta business also disconnects the ad account chosen through it, so its token copy
-- never outlives the login it came from. Every other kind behaves as before.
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
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_disconnect(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_disconnect(uuid) TO service_role;

CREATE OR REPLACE FUNCTION app_private.meta_client_login(p_business_connection uuid)
RETURNS public.app_social_connections
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_business public.app_social_connections%ROWTYPE;
BEGIN
  SELECT * INTO v_business FROM public.app_social_connections
   WHERE id = p_business_connection AND platform = 'meta' AND account_kind = 'business' AND mode = 'client_owned'
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meta business connection not found' USING ERRCODE = '22023'; END IF;
  RETURN v_business;
END $$;
REVOKE ALL ON FUNCTION app_private.meta_client_login(uuid) FROM PUBLIC, anon, authenticated;

-- B7, R1 (with B12): a client-owned ad account chosen through a Meta login carries that login's person, so a
-- Meta deletion request for that person finds it, and no chosen account is ever left without a recorded person
-- while its login has one. Called wherever such an account is created or moved, and after the callback records
-- the login's person.
CREATE OR REPLACE FUNCTION app_private.meta_identity_follow(p_business_connection uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_external text;
  v_children uuid[];
  v_count integer;
BEGIN
  SELECT b.external_id INTO v_external FROM public.app_social_connections b
   WHERE b.id = p_business_connection AND b.platform = 'meta' AND b.account_kind = 'business' AND b.mode = 'client_owned';
  IF v_external IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_social_connection_identities i
                                        WHERE i.connection_id = p_business_connection AND i.platform = 'meta') THEN
    RETURN 0;
  END IF;
  SELECT COALESCE(array_agg(a.id), '{}') INTO v_children FROM public.app_social_connections a
   WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned' AND a.parent_external_id = v_external;
  DELETE FROM public.app_social_connection_identities i WHERE i.platform = 'meta' AND i.connection_id = ANY(v_children);
  INSERT INTO public.app_social_connection_identities(connection_id, platform, provider_user_id)
  SELECT child.id, i.platform, i.provider_user_id
    FROM unnest(v_children) AS child(id)
    JOIN public.app_social_connection_identities i ON i.connection_id = p_business_connection AND i.platform = 'meta'
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION app_private.meta_identity_follow(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_meta_login_identity_follow(p_business_connection uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.meta_identity_follow(p_business_connection)
$$;
REVOKE ALL ON FUNCTION public.app_meta_login_identity_follow(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_login_identity_follow(uuid) TO service_role;

-- Replaces the list for one Meta login after a successful read and keeps the chosen account in step:
-- listed and ACTIVE, its token copy follows this login (also when it was chosen through an older login);
-- listed but not ACTIVE, or missing from a complete list, it is disconnected. A list cut short by Wassel's
-- paging caps (p_complete false) never disconnects an account that is merely missing.
CREATE OR REPLACE FUNCTION public.app_meta_ad_account_choices_replace(p_business_connection uuid, p_choices jsonb, p_complete boolean DEFAULT true)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_business public.app_social_connections%ROWTYPE;
  v_token text;
  v_row record;
  v_count integer;
BEGIN
  v_business := app_private.meta_client_login(p_business_connection);
  IF jsonb_typeof(COALESCE(p_choices, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_choices, '[]'::jsonb)) > 2500 THEN
    RAISE EXCEPTION 'Invalid ad account list' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.app_meta_ad_account_choices WHERE business_connection_id = p_business_connection;
  INSERT INTO public.app_meta_ad_account_choices(
    business_connection_id, business_id, business_name, relation, ad_account_id, account_name,
    currency, account_status, has_funding_source)
  SELECT p_business_connection, c->>'businessId', btrim(c->>'businessName'), c->>'relation', c->>'adAccountId',
         btrim(c->>'name'), NULLIF(c->>'currency', ''),
         CASE WHEN jsonb_typeof(c->'accountStatus') = 'number' THEN (c->>'accountStatus')::integer END,
         COALESCE((c->>'hasFundingSource')::boolean, false)
    FROM jsonb_array_elements(COALESCE(p_choices, '[]'::jsonb)) c
  ON CONFLICT (business_connection_id, ad_account_id) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_business.token_secret_name IS NOT NULL THEN
    v_token := app_private.social_token_get(v_business.token_secret_name);
  END IF;
  FOR v_row IN
    SELECT a.id, a.external_id, a.display_name, ch.account_status, ch.id AS listed
      FROM public.app_social_connections a
      LEFT JOIN public.app_meta_ad_account_choices ch
        ON ch.business_connection_id = p_business_connection AND ch.ad_account_id = a.external_id
     WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned' AND a.health <> 'revoked'
     FOR UPDATE OF a
  LOOP
    IF v_row.listed IS NOT NULL AND v_row.account_status = 1 AND v_token IS NOT NULL THEN
      PERFORM public.app_social_connection_upsert('meta', 'ad_account', v_row.external_id, v_row.display_name,
        v_business.scopes, v_token, v_business.token_expires_at, v_business.external_id, 'client_owned',
        v_business.connected_by);
    ELSIF v_row.listed IS NOT NULL OR COALESCE(p_complete, false) THEN
      PERFORM public.app_social_connection_disconnect(v_row.id);
    END IF;
  END LOOP;
  PERFORM app_private.meta_identity_follow(p_business_connection);
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_choices_replace(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_choices_replace(uuid, jsonb, boolean) TO service_role;

-- The ad accounts could not be read at this login: keep the list and move the chosen account's token copy
-- to this login's token (BW-3, F3). Nothing is disconnected.
CREATE OR REPLACE FUNCTION public.app_meta_login_refresh(p_business_connection uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_business public.app_social_connections%ROWTYPE;
  v_token text;
  v_row record;
  v_count integer := 0;
BEGIN
  v_business := app_private.meta_client_login(p_business_connection);
  IF v_business.token_secret_name IS NULL THEN RETURN 0; END IF;
  v_token := app_private.social_token_get(v_business.token_secret_name);
  IF NULLIF(v_token, '') IS NULL THEN RETURN 0; END IF;
  FOR v_row IN
    SELECT a.external_id, a.display_name FROM public.app_social_connections a
     WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned' AND a.health <> 'revoked'
     FOR UPDATE
  LOOP
    PERFORM public.app_social_connection_upsert('meta', 'ad_account', v_row.external_id, v_row.display_name,
      v_business.scopes, v_token, v_business.token_expires_at, v_business.external_id, 'client_owned',
      v_business.connected_by);
    v_count := v_count + 1;
  END LOOP;
  -- The earlier list stays, now under this login.
  UPDATE public.app_meta_ad_account_choices ch SET business_connection_id = p_business_connection
   WHERE ch.business_connection_id <> p_business_connection
     AND NOT EXISTS (SELECT 1 FROM public.app_meta_ad_account_choices x
                      WHERE x.business_connection_id = p_business_connection AND x.ad_account_id = ch.ad_account_id);
  PERFORM app_private.meta_identity_follow(p_business_connection);
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_login_refresh(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_login_refresh(uuid) TO service_role;

-- A new Meta login replaces the older ones (BW-8): they are disconnected, which drops their tokens. Run after
-- the new list was saved, so an account chosen through an older login has already moved to this one.
CREATE OR REPLACE FUNCTION public.app_meta_login_supersede(p_business_connection uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_old uuid;
  v_count integer := 0;
BEGIN
  PERFORM app_private.meta_client_login(p_business_connection);
  FOR v_old IN
    SELECT c.id FROM public.app_social_connections c
     WHERE c.platform = 'meta' AND c.account_kind = 'business' AND c.mode = 'client_owned'
       AND c.health <> 'revoked' AND c.id <> p_business_connection
     FOR UPDATE
  LOOP
    PERFORM public.app_social_connection_disconnect(v_old);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_login_supersede(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_login_supersede(uuid) TO service_role;

-- Records which Page and Instagram rows this login found. NULL for both means the Pages could not be read at
-- this login: the earlier logins' Pages and Instagram accounts carry over unchanged.
CREATE OR REPLACE FUNCTION public.app_meta_login_assets_replace(p_business_connection uuid, p_pages uuid[], p_instagram uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE v_count integer;
BEGIN
  PERFORM app_private.meta_client_login(p_business_connection);
  IF p_pages IS NULL AND p_instagram IS NULL THEN
    INSERT INTO public.app_meta_login_assets(business_connection_id, connection_id, kind)
    SELECT p_business_connection, la.connection_id, la.kind FROM public.app_meta_login_assets la
     WHERE la.business_connection_id <> p_business_connection
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
  END IF;
  DELETE FROM public.app_meta_login_assets WHERE business_connection_id = p_business_connection;
  INSERT INTO public.app_meta_login_assets(business_connection_id, connection_id, kind)
  SELECT p_business_connection, c.id, c.account_kind
    FROM public.app_social_connections c
   WHERE (c.id = ANY(COALESCE(p_pages, '{}')) AND c.platform = 'facebook' AND c.account_kind = 'page')
      OR (c.id = ANY(COALESCE(p_instagram, '{}')) AND c.platform = 'instagram' AND c.account_kind = 'ig_account')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_login_assets_replace(uuid, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_login_assets_replace(uuid, uuid[], uuid[]) TO service_role;

-- The picker's ad-account list, one row per account from the newest live login that saw it.
CREATE OR REPLACE FUNCTION public.app_meta_ad_account_choices_list() RETURNS TABLE(
  id uuid, business_id text, business_name text, relation text, ad_account_id text, account_name text,
  currency text, account_status integer, has_funding_source boolean, discovered_at timestamptz,
  chosen boolean, chosen_health text, login_health text, managed_present boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH listed AS (
    SELECT DISTINCT ON (ch.ad_account_id) ch.*, b.health AS login_health
      FROM public.app_meta_ad_account_choices ch
      JOIN public.app_social_connections b ON b.id = ch.business_connection_id
     WHERE b.platform = 'meta' AND b.account_kind = 'business' AND b.mode = 'client_owned'
       AND b.health <> 'revoked' AND b.token_secret_name IS NOT NULL
     ORDER BY ch.ad_account_id, b.updated_at DESC, ch.discovered_at DESC
  )
  SELECT l.id, l.business_id, l.business_name, l.relation, l.ad_account_id, l.account_name,
         l.currency, l.account_status, l.has_funding_source, l.discovered_at,
         a.id IS NOT NULL AS chosen,
         CASE WHEN a.id IS NULL THEN NULL
              WHEN a.token_expires_at IS NOT NULL AND a.token_expires_at <= now() THEN 'needs_reconnect'
              ELSE a.health END AS chosen_health,
         l.login_health,
         EXISTS (SELECT 1 FROM public.app_social_connections m
                  WHERE m.platform = 'meta' AND m.account_kind = 'ad_account' AND m.mode = 'wassel_managed'
                    AND m.health <> 'revoked') AS managed_present
    FROM listed l
    LEFT JOIN public.app_social_connections a
      ON a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
     AND a.external_id = l.ad_account_id AND a.health <> 'revoked'
   ORDER BY l.business_name, l.relation, l.account_name, l.ad_account_id
$$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_choices_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_choices_list() TO service_role;

-- The login the campaign identity is chosen from: the chosen ad account's login, else the newest live login.
CREATE OR REPLACE FUNCTION app_private.meta_identity_login() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT b.id FROM public.app_social_connections b
    LEFT JOIN public.app_social_connections a
      ON a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
     AND a.health <> 'revoked' AND a.parent_external_id = b.external_id
   WHERE b.platform = 'meta' AND b.account_kind = 'business' AND b.mode = 'client_owned' AND b.health <> 'revoked'
   ORDER BY (a.id IS NOT NULL) DESC, b.updated_at DESC
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION app_private.meta_identity_login() FROM PUBLIC, anon, authenticated;

-- The Pages and Instagram accounts the client can choose for campaigns (BW-1).
CREATE OR REPLACE FUNCTION public.app_meta_campaign_identity_options() RETURNS TABLE(
  connection_id uuid, kind text, display_name text, external_id text, parent_external_id text,
  health text, chosen boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT c.id, c.account_kind, c.display_name, c.external_id, c.parent_external_id,
         CASE WHEN c.token_expires_at IS NOT NULL AND c.token_expires_at <= now() THEN 'needs_reconnect' ELSE c.health END,
         COALESCE(c.id = i.page_connection_id OR c.id = i.ig_connection_id, false)
    FROM public.app_meta_login_assets la
    JOIN public.app_social_connections c ON c.id = la.connection_id
    LEFT JOIN public.app_meta_campaign_identity i ON i.id
   WHERE la.business_connection_id = app_private.meta_identity_login() AND c.health <> 'revoked'
   ORDER BY c.account_kind DESC, c.display_name, c.id
$$;
REVOKE ALL ON FUNCTION public.app_meta_campaign_identity_options() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_campaign_identity_options() TO service_role;

CREATE OR REPLACE FUNCTION public.app_meta_campaign_identity_choose(p_page uuid, p_instagram uuid, p_chosen_by uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_login uuid;
  v_page public.app_social_connections%ROWTYPE;
  v_ig public.app_social_connections%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app_meta_campaign_choice'));
  v_login := app_private.meta_identity_login();
  IF v_login IS NULL THEN RAISE EXCEPTION 'business_not_connected' USING ERRCODE = '22023'; END IF;
  SELECT c.* INTO v_page FROM public.app_social_connections c
    JOIN public.app_meta_login_assets la ON la.connection_id = c.id AND la.business_connection_id = v_login
   WHERE c.id = p_page AND c.platform = 'facebook' AND c.account_kind = 'page' AND c.health <> 'revoked';
  IF NOT FOUND THEN RAISE EXCEPTION 'page_not_found' USING ERRCODE = '22023'; END IF;
  SELECT c.* INTO v_ig FROM public.app_social_connections c
    JOIN public.app_meta_login_assets la ON la.connection_id = c.id AND la.business_connection_id = v_login
   WHERE c.id = p_instagram AND c.platform = 'instagram' AND c.account_kind = 'ig_account' AND c.health <> 'revoked'
     AND c.parent_external_id = v_page.external_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'instagram_not_linked' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.app_meta_campaign_identity(id, page_connection_id, ig_connection_id, chosen_by, chosen_at)
  VALUES (true, v_page.id, v_ig.id, p_chosen_by, now())
  ON CONFLICT (id) DO UPDATE SET page_connection_id = EXCLUDED.page_connection_id,
    ig_connection_id = EXCLUDED.ig_connection_id, chosen_by = EXCLUDED.chosen_by, chosen_at = now();
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_campaign_identity_choose(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_campaign_identity_choose(uuid, uuid, uuid) TO service_role;

-- Campaigns a switch would strand (BW-2, BW-11, BW-12): imported campaigns of a known ad account other than
-- p_target that are running or paused with budget left, plus a paused creation still in flight while a client
-- account is in use. Objects imported before the account was recorded (NULL) never block. With p_target NULL
-- (the list and the disconnect warning) every tagged account counts.
CREATE OR REPLACE FUNCTION public.app_meta_ad_account_switch_blockers(p_target text DEFAULT NULL) RETURNS TABLE(name text, state text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF to_regclass('public.app_meta_objects') IS NOT NULL THEN
    RETURN QUERY EXECUTE $q$
      SELECT COALESCE(NULLIF(btrim(o.name), ''), 'Campaign ' || o.meta_id),
             CASE WHEN upper(COALESCE(o.effective_status, o.status, '')) IN ('ACTIVE','IN_PROCESS','WITH_ISSUES','PENDING_REVIEW')
                  THEN 'active' ELSE 'paused_with_budget' END
        FROM public.app_meta_objects o
       WHERE o.level = 'campaign'
         AND o.ad_account_id IS NOT NULL AND ($1 IS NULL OR o.ad_account_id <> $1)
         AND (upper(COALESCE(o.effective_status, o.status, '')) IN ('ACTIVE','IN_PROCESS','WITH_ISSUES','PENDING_REVIEW')
              OR (upper(COALESCE(o.status, o.effective_status, '')) IN ('PAUSED','CAMPAIGN_PAUSED')
                  AND COALESCE(o.budget_remaining, 0) > 0))
       ORDER BY 1 $q$ USING p_target;
  END IF;
  IF to_regclass('public.app_meta_campaign_drafts') IS NOT NULL AND to_regclass('public.mos_campaigns') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.app_social_connections a
                  WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
                    AND a.health <> 'revoked' AND a.external_id IS DISTINCT FROM p_target) THEN
    RETURN QUERY EXECUTE $q$
      SELECT COALESCE(NULLIF(btrim(c.name), ''), 'Campaign'), 'creating'::text
        FROM public.app_meta_campaign_drafts d JOIN public.mos_campaigns c ON c.id = d.campaign_id
       WHERE d.status IN ('attempted','uncertain')
       ORDER BY 1 $q$;
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_switch_blockers(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_switch_blockers(text) TO service_role;

-- The insights import records which ad account the objects it stored came from (picker on only).
CREATE OR REPLACE FUNCTION public.app_meta_objects_set_account(p_lease uuid, p_ad_account text, p_ids text[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE v_count integer;
BEGIN
  PERFORM app_private.meta_insights_lease_ok(p_lease);
  IF p_ad_account !~ '^act_[0-9]+$' THEN RAISE EXCEPTION 'Invalid ad account' USING ERRCODE = '22023'; END IF;
  UPDATE public.app_meta_objects SET ad_account_id = p_ad_account WHERE meta_id = ANY(COALESCE(p_ids, '{}'));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_objects_set_account(uuid, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_objects_set_account(uuid, text, text[]) TO service_role;

-- Registers the chosen account as the one Wassel runs campaigns on. One client-owned Meta ad account is in
-- use at a time, because campaigns run on one account: choosing another disconnects the earlier one, and is
-- refused while campaigns on the earlier one would be stranded.
CREATE OR REPLACE FUNCTION public.app_meta_ad_account_choose(p_choice uuid, p_connected_by uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_choice public.app_meta_ad_account_choices%ROWTYPE;
  v_business public.app_social_connections%ROWTYPE;
  v_token text;
  v_id uuid;
  v_old uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app_meta_campaign_choice'));
  SELECT * INTO v_choice FROM public.app_meta_ad_account_choices WHERE id = p_choice;
  IF NOT FOUND THEN RAISE EXCEPTION 'choice_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_business FROM public.app_social_connections WHERE id = v_choice.business_connection_id FOR UPDATE;
  IF NOT FOUND OR v_business.platform <> 'meta' OR v_business.account_kind <> 'business' OR v_business.mode <> 'client_owned'
     OR v_business.health <> 'connected' OR v_business.token_secret_name IS NULL
     OR (v_business.token_expires_at IS NOT NULL AND v_business.token_expires_at <= now()) THEN
    RAISE EXCEPTION 'business_not_connected' USING ERRCODE = '22023';
  END IF;
  IF v_choice.account_status IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'account_not_active' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_social_connections m
              WHERE m.platform = 'meta' AND m.account_kind = 'ad_account' AND m.mode = 'wassel_managed'
                AND m.health <> 'revoked') THEN
    RAISE EXCEPTION 'managed_account_present' USING ERRCODE = '22023';
  END IF;
  -- Checked whether or not another client account is still live, so disconnecting first does not bypass it (BW-11).
  IF EXISTS (SELECT 1 FROM public.app_meta_ad_account_switch_blockers(v_choice.ad_account_id)) THEN
    RAISE EXCEPTION 'campaigns_active' USING ERRCODE = '22023';
  END IF;
  v_token := app_private.social_token_get(v_business.token_secret_name);
  IF NULLIF(v_token, '') IS NULL THEN RAISE EXCEPTION 'business_not_connected' USING ERRCODE = '22023'; END IF;

  FOR v_old IN
    SELECT a.id FROM public.app_social_connections a
     WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
       AND a.health <> 'revoked' AND a.external_id <> v_choice.ad_account_id
     FOR UPDATE
  LOOP
    PERFORM public.app_social_connection_disconnect(v_old);
  END LOOP;

  v_id := public.app_social_connection_upsert('meta', 'ad_account', v_choice.ad_account_id, v_choice.account_name,
    v_business.scopes, v_token, v_business.token_expires_at, v_business.external_id, 'client_owned', p_connected_by);
  PERFORM app_private.meta_identity_follow(v_business.id);
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_choose(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_choose(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
