-- Privacy retention: the nightly app-connection-purge deletes revoked client-owned rows after 29 days,
-- so a daily run meets the promise of deletion within 30 days of disconnect. Disconnect and health changes
-- maintain revoked_at; re-add and unmark keep it, and only reconnect/revive clears it. A Google sign-in does
-- not restart a team-revoked customer's clock. Every age predicate uses COALESCE(revoked_at, updated_at),
-- backed by the matching expression index on this small registry. Only revoked client-owned members of a
-- set go through the shared Vault-and-rows erase helper; live and Wassel-managed relatives stay untouched.
--
-- A purged Google customer whose login remains live leaves only platform/parent/external-id/revocation-time
-- suppression data, so later sign-ins do not resurrect it, unless it still carries the re-add mark. Re-add
-- by registry UUID keeps the clock and clears suppression as before. Because a purged customer has no UUID
-- row, app_google_ads_customer_readd_by_external_id also clears its suppression by customer id without
-- recreating a row; the next Google sign-in can then add it. This separate service-role function preserves
-- the existing RPC signature and avoids overloaded RPCs. Each run removes orphan suppressions.
--
-- Holds are narrowed to the account being deleted. Meta links a hold by external_campaign_id, or by
-- campaign_ref through app_ad_platform_objects.external_id, to app_meta_objects.meta_id/ad_account_id.
-- Google uses app_google_ads_campaign_account.connection_id and the selected customer's parent_external_id
-- for a login. If the relevant campaign/account link is absent, that hold keeps the safer per-platform wait.
-- Every waiting set/platform is logged as held with the set's connection count, at most once per UTC day;
-- the dedupe code is md5(root uuid + platform + UTC date), truncated to the required 20 hex characters.
-- Completed runs write one row per platform with that platform's deleted count; empty runs write none.
--
-- Connection identities and connect metadata (app_google_ads_customer_details,
-- app_meta_ad_account_choices, app_meta_login_assets) cascade; app_meta_campaign_identity and
-- app_google_ads_campaign_account set their connection reference NULL. No spend/billing/ledger table
-- references app_social_connections: holds, spend, top-ups, platform objects, insights and client fees
-- survive. There is no financial RESTRICT/cascade constraint to alter. No outbound request (owner 2026-11-16).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_social_connections ADD COLUMN revoked_at timestamptz;
UPDATE public.app_social_connections SET revoked_at = updated_at WHERE health = 'revoked' AND revoked_at IS NULL;

CREATE TABLE public.app_social_connection_suppressions (
  platform text NOT NULL,
  parent_external_id text NOT NULL,
  external_id text NOT NULL,
  revoked_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, parent_external_id, external_id)
);
ALTER TABLE public.app_social_connection_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_social_connection_suppressions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_social_connection_suppressions TO service_role;

ALTER TABLE public.app_platform_data_deletions DROP CONSTRAINT IF EXISTS app_platform_data_deletions_source_check;
ALTER TABLE public.app_platform_data_deletions ADD CONSTRAINT app_platform_data_deletions_source_check
  CHECK (source IN ('platform_request','company_admin','retention_purge'));
ALTER TABLE public.app_platform_data_deletions DROP CONSTRAINT IF EXISTS app_platform_data_deletions_status_check;
ALTER TABLE public.app_platform_data_deletions ADD CONSTRAINT app_platform_data_deletions_status_check
  CHECK (status IN ('completed','unverified','failed','held'));
ALTER TABLE public.app_platform_data_deletions DROP CONSTRAINT IF EXISTS app_platform_data_deletions_platform_check;
ALTER TABLE public.app_platform_data_deletions ADD CONSTRAINT app_platform_data_deletions_platform_check
  CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x'));

CREATE INDEX app_social_connections_retention_purge
  ON public.app_social_connections(COALESCE(revoked_at, updated_at))
  WHERE health = 'revoked' AND mode = 'client_owned';

-- Latest 20261112301600 body, plus clearing the revocation clock when an upsert reconnects a row.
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
    revoked_at = NULL,
    last_checked_at = now(),
    updated_at = now();

  IF v_old_name IS NOT NULL AND v_old_name IS DISTINCT FROM v_new_name THEN
    PERFORM app_private.social_token_drop(v_old_name);
  END IF;
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.app_social_connection_upsert(text,text,text,text,text[],text,timestamptz,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_upsert(text,text,text,text,text[],text,timestamptz,text,text,uuid) TO service_role;

-- Latest 20261112300000 body, plus maintaining the clock for either direction of a health change.
CREATE OR REPLACE FUNCTION public.app_social_connection_set_health(p_id uuid, p_health text, p_detail text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  UPDATE public.app_social_connections
     SET health = p_health, health_detail = NULLIF(btrim(p_detail), ''), last_checked_at = now(), updated_at = now(),
         revoked_at = CASE WHEN p_health = 'revoked' THEN COALESCE(revoked_at, now()) ELSE NULL END
   WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_set_health(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_set_health(uuid,text,text) TO service_role;

-- Latest 20261112301600 body, including its Meta/Google cascades, plus the revocation clock.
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
         revoked_at = COALESCE(revoked_at, now()), last_checked_at = now(), updated_at = now()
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

-- Latest 20261112302000 body, plus suppression removal; re-add and unmark keep the disconnect clock.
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
  DELETE FROM public.app_social_connection_suppressions
   WHERE platform = 'google_ads' AND parent_external_id = v_row.parent_external_id AND external_id = v_row.external_id;
  UPDATE public.app_social_connections
     SET health = 'revoked', health_detail = 'Comes back at the next Google sign-in.', updated_at = now()
   WHERE id = p_connection;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_readd(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_readd(uuid) TO service_role;

-- A purged row has no UUID. Clearing its suppression is enough: the next listed login recreates it connected.
CREATE FUNCTION public.app_google_ads_customer_readd_by_external_id(p_customer text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row public.app_social_connections%ROWTYPE;
BEGIN
  IF p_customer IS NULL OR p_customer !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'choice_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.app_social_connections c
   WHERE c.platform = 'google_ads' AND c.account_kind = 'customer' AND c.external_id = p_customer
     AND c.mode = 'client_owned'
   FOR UPDATE;
  IF FOUND THEN
    PERFORM public.app_google_ads_customer_readd(v_row.id);
    RETURN;
  END IF;
  DELETE FROM public.app_social_connection_suppressions
   WHERE platform = 'google_ads' AND external_id = p_customer;
  IF NOT FOUND THEN RAISE EXCEPTION 'choice_not_found' USING ERRCODE = '22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_google_ads_customer_readd_by_external_id(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_google_ads_customer_readd_by_external_id(text) TO service_role;

-- Latest 20261112302000 body, plus suppression, a stable team-revocation clock, and clearing it on revival.
CREATE OR REPLACE FUNCTION public.app_google_ads_login_customers_replace(p_login uuid, p_customers jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_login public.app_social_connections%ROWTYPE;
  v_item jsonb;
  v_customer text;
  v_existing public.app_social_connections%ROWTYPE;
  v_keep_revoked boolean;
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
    IF EXISTS (
      SELECT 1 FROM public.app_social_connection_suppressions s
       WHERE s.platform = 'google_ads' AND s.parent_external_id = v_login.external_id AND s.external_id = v_customer
    ) THEN CONTINUE; END IF;
    v_keep_revoked := v_existing.id IS NOT NULL AND v_existing.health = 'revoked'
      AND v_existing.health_detail IS DISTINCT FROM 'Disconnected with its Google sign-in.'
      AND v_existing.health_detail IS DISTINCT FROM 'Comes back at the next Google sign-in.';
    -- The base's later not-listed update and app_google_ads_customer_unmark leave revoked_at untouched.
    v_id := COALESCE(v_existing.id, gen_random_uuid());
    INSERT INTO public.app_social_connections(
      id, platform, account_kind, external_id, display_name, scopes, token_secret_name, token_expires_at,
      health, health_detail, mode, parent_external_id, connected_by, last_checked_at)
    VALUES (v_id, 'google_ads', 'customer', v_customer, btrim(v_item->>'displayName'), v_login.scopes, NULL, NULL,
      'connected', NULL, 'client_owned', v_login.external_id, v_login.connected_by, now())
    ON CONFLICT (platform, account_kind, external_id) DO UPDATE SET
      display_name = EXCLUDED.display_name, scopes = EXCLUDED.scopes, token_secret_name = NULL, token_expires_at = NULL,
      health = CASE WHEN v_keep_revoked THEN 'revoked' ELSE 'connected' END,
      health_detail = CASE WHEN v_keep_revoked THEN public.app_social_connections.health_detail END,
      mode = 'client_owned', parent_external_id = EXCLUDED.parent_external_id,
      connected_by = COALESCE(EXCLUDED.connected_by, public.app_social_connections.connected_by),
      refresh_lease = NULL, refresh_lease_until = NULL,
      revoked_at = CASE WHEN v_keep_revoked THEN public.app_social_connections.revoked_at ELSE NULL END,
      last_checked_at = now(),
      updated_at = CASE WHEN v_keep_revoked THEN public.app_social_connections.updated_at ELSE now() END;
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

CREATE FUNCTION app_private.social_connections_purge_revoked(p_after interval DEFAULT interval '29 days')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_cutoff timestamptz;
  v_candidate record;
  v_ad record;
  v_log record;
  v_root_id uuid;
  v_ids uuid[];
  v_delete_ids uuid[];
  v_handled uuid[] := '{}';
  v_wait_platforms text[] := '{}';
  v_blocked boolean;
  v_deleted integer;
  v_count integer := 0;
  v_sets_purged integer := 0;
  v_sets_skipped integer := 0;
  v_code text;
  v_completed jsonb := '{}'::jsonb;
BEGIN
  IF p_after IS NULL OR p_after < interval '1 day' THEN
    RAISE EXCEPTION 'Retention must be at least one day' USING ERRCODE = 'WS422';
  END IF;
  v_cutoff := now() - p_after;
  PERFORM pg_advisory_xact_lock(hashtext('app_social_connections_purge_revoked'));

  FOR v_candidate IN
    SELECT c.id
      FROM public.app_social_connections c
     WHERE c.health = 'revoked' AND c.mode = 'client_owned'
       AND COALESCE(c.revoked_at, c.updated_at) < v_cutoff
       -- An eligible parent handles its child set, so a child cannot bypass a set-level open-hold wait.
       AND NOT EXISTS (
         SELECT 1 FROM public.app_social_connections p
          WHERE p.external_id = c.parent_external_id
            AND p.health = 'revoked' AND p.mode = 'client_owned'
            AND COALESCE(p.revoked_at, p.updated_at) < v_cutoff)
     ORDER BY c.id
  LOOP
    IF v_candidate.id = ANY(v_handled) THEN CONTINUE; END IF;

    v_root_id := NULL;
    SELECT c.id INTO v_root_id
      FROM public.app_social_connections c
     WHERE c.id = v_candidate.id AND c.health = 'revoked' AND c.mode = 'client_owned'
       AND COALESCE(c.revoked_at, c.updated_at) < v_cutoff
     FOR UPDATE;
    IF v_root_id IS NULL THEN CONTINUE; END IF;

    v_ids := app_private.social_connections_with_children(ARRAY[v_root_id]);
    v_handled := v_handled || v_ids;
    PERFORM c.id FROM public.app_social_connections c WHERE c.id = ANY(v_ids) ORDER BY c.id FOR UPDATE;

    SELECT COALESCE(array_agg(DISTINCT c.id), '{}') INTO v_delete_ids
      FROM public.app_social_connections c
     WHERE c.id = ANY(v_ids) AND c.health = 'revoked' AND c.mode = 'client_owned';

    v_wait_platforms := '{}';
    IF to_regclass('public.app_ad_holds') IS NOT NULL THEN
      FOR v_ad IN
        SELECT c.id, c.platform, c.account_kind, c.external_id
          FROM public.app_social_connections c
         WHERE c.id = ANY(v_delete_ids) AND c.account_kind IN ('ad_account','customer','login')
         ORDER BY c.id
      LOOP
        v_blocked := false;
        IF v_ad.platform = 'meta' AND v_ad.account_kind = 'ad_account'
           AND to_regclass('public.app_meta_objects') IS NOT NULL THEN
          IF to_regclass('public.app_ad_platform_objects') IS NOT NULL THEN
            EXECUTE $q$SELECT EXISTS(
              SELECT 1 FROM public.app_ad_holds h
               WHERE h.status = 'open' AND h.platform = 'meta' AND (
                 EXISTS (
                   SELECT 1 FROM public.app_meta_objects o
                    WHERE o.ad_account_id = $2 AND (
                      o.meta_id = h.external_campaign_id OR EXISTS(
                        SELECT 1 FROM public.app_ad_platform_objects po
                         WHERE po.platform = 'meta' AND po.kind = 'campaign' AND po.campaign_ref = h.campaign_ref
                           AND po.external_id = o.meta_id))
                 ) OR NOT EXISTS (
                   SELECT 1 FROM public.app_meta_objects o
                    WHERE o.ad_account_id IS NOT NULL AND (
                      o.meta_id = h.external_campaign_id OR EXISTS(
                        SELECT 1 FROM public.app_ad_platform_objects po
                         WHERE po.platform = 'meta' AND po.kind = 'campaign' AND po.campaign_ref = h.campaign_ref
                           AND po.external_id = o.meta_id))
                 )
               )
            )$q$ INTO v_blocked USING v_ad.id, v_ad.external_id;
          ELSE
            EXECUTE $q$SELECT EXISTS(
              SELECT 1 FROM public.app_ad_holds h
               WHERE h.status = 'open' AND h.platform = 'meta' AND (
                 EXISTS (SELECT 1 FROM public.app_meta_objects o
                          WHERE o.meta_id = h.external_campaign_id AND o.ad_account_id = $2)
                 OR NOT EXISTS (SELECT 1 FROM public.app_meta_objects o
                                 WHERE o.meta_id = h.external_campaign_id AND o.ad_account_id IS NOT NULL)
               )
            )$q$ INTO v_blocked USING v_ad.id, v_ad.external_id;
          END IF;
        ELSIF v_ad.platform = 'google_ads' AND v_ad.account_kind IN ('customer','login')
              AND to_regclass('public.app_google_ads_campaign_account') IS NOT NULL THEN
          EXECUTE $q$SELECT EXISTS(
            SELECT 1 FROM public.app_ad_holds h
             WHERE h.status = 'open' AND h.platform = 'google_ads' AND (
               NOT EXISTS (SELECT 1 FROM public.app_google_ads_campaign_account g WHERE g.connection_id IS NOT NULL)
               OR EXISTS (
                 SELECT 1 FROM public.app_google_ads_campaign_account g
                 JOIN public.app_social_connections selected ON selected.id = g.connection_id
                  WHERE selected.id = $1 OR ($3 = 'login' AND selected.parent_external_id = $2)
               )
             )
          )$q$ INTO v_blocked USING v_ad.id, v_ad.external_id, v_ad.account_kind;
        ELSE
          EXECUTE $q$SELECT EXISTS(
            SELECT 1 FROM public.app_ad_holds h WHERE h.status = 'open' AND h.platform = $1
          )$q$ INTO v_blocked USING v_ad.platform;
        END IF;
        IF v_blocked AND NOT v_ad.platform = ANY(v_wait_platforms) THEN
          v_wait_platforms := v_wait_platforms || v_ad.platform;
        END IF;
      END LOOP;
    END IF;

    IF cardinality(v_wait_platforms) > 0 THEN
      FOREACH v_code IN ARRAY v_wait_platforms LOOP
        INSERT INTO public.app_platform_data_deletions(
          confirmation_code, platform, source, status, held, connections_deleted,
          unlinked_remaining, requested_at, completed_at, requested_by)
        VALUES (
          substr(md5(v_root_id::text || ':' || v_code || ':' || ((now() AT TIME ZONE 'UTC')::date)::text), 1, 20),
          v_code, 'retention_purge', 'held', true, cardinality(v_delete_ids), 0, now(), NULL, NULL)
        ON CONFLICT (confirmation_code) DO NOTHING;
      END LOOP;
      v_code := NULL;
      v_sets_skipped := v_sets_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.app_social_connection_suppressions(platform, parent_external_id, external_id, revoked_at)
    SELECT 'google_ads', p.external_id, c.external_id, COALESCE(c.revoked_at, c.updated_at)
      FROM public.app_social_connections c
      JOIN public.app_social_connections p
        ON p.platform = 'google_ads' AND p.account_kind = 'login'
       AND p.external_id = c.parent_external_id AND p.health <> 'revoked'
     WHERE c.id = ANY(v_delete_ids) AND c.platform = 'google_ads' AND c.account_kind = 'customer'
       AND c.health_detail IS DISTINCT FROM 'Comes back at the next Google sign-in.'
    ON CONFLICT (platform, parent_external_id, external_id) DO NOTHING;

    FOR v_log IN
      SELECT c.platform, count(*) AS total FROM public.app_social_connections c
       WHERE c.id = ANY(v_delete_ids) GROUP BY c.platform
    LOOP
      v_completed := jsonb_set(v_completed, ARRAY[v_log.platform],
        to_jsonb(COALESCE((v_completed->>v_log.platform)::integer, 0) + v_log.total));
    END LOOP;

    v_deleted := app_private.social_connections_erase(v_delete_ids);
    v_count := v_count + v_deleted;
    IF v_deleted > 0 THEN v_sets_purged := v_sets_purged + 1; END IF;
  END LOOP;

  DELETE FROM public.app_social_connection_suppressions s
   WHERE NOT EXISTS (
     SELECT 1 FROM public.app_social_connections p
      WHERE p.platform = 'google_ads' AND p.account_kind = 'login' AND p.external_id = s.parent_external_id);

  FOR v_log IN SELECT key AS platform, value::integer AS total FROM jsonb_each_text(v_completed) LOOP
    v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
    INSERT INTO public.app_platform_data_deletions(
      confirmation_code, platform, source, status, held, connections_deleted,
      unlinked_remaining, requested_at, completed_at, requested_by)
    VALUES (v_code, v_log.platform, 'retention_purge', 'completed', true, v_log.total, 0, now(), now(), NULL);
  END LOOP;

  RETURN jsonb_build_object(
    'connections_deleted', v_count,
    'sets_purged', v_sets_purged,
    'sets_skipped', v_sets_skipped,
    'confirmation_code', v_code);
END
$fn$;
REVOKE ALL ON FUNCTION app_private.social_connections_purge_revoked(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.social_connections_purge_revoked(interval) TO service_role;

DO $purge_cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'app-connection-purge';
    PERFORM cron.schedule(
      'app-connection-purge',
      '20 22 * * *',
      $job$select app_private.social_connections_purge_revoked(interval '29 days')$job$);
  END IF;
END
$purge_cron$;

DO $check$
BEGIN
  IF to_regprocedure('app_private.social_connections_purge_revoked(interval)') IS NULL THEN
    RAISE EXCEPTION 'connection purge: function missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job
       WHERE jobname = 'app-connection-purge' AND schedule = '20 22 * * *'
         AND command = 'select app_private.social_connections_purge_revoked(interval ''29 days'')'
         AND active
    ) THEN
      RAISE EXCEPTION 'connection purge: job not scheduled';
    END IF;
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
COMMIT;
