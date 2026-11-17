-- Marketing V1 B14 for TikTok and Snapchat: the client's own ad accounts that paused campaigns are created on.
-- Built to the published specs (docs/marketing/platforms/tiktok.md and snapchat.md, "Ads writes"), not observed
-- live; every switch stays off (config/tiktok-snapchat-ads.json). No company data.
--
-- Numbering: the next free Marketing number on 2026-11-17, after LinkedIn's 20261117300000. TEST's migration
-- ledger is already ahead of this date (it holds later-numbered files from other sessions), so this file is
-- applied only through scripts/fleet/apply-chain.mjs after the release reconciles history. Not applied anywhere.
--
-- 1. app_ad_platform_accounts: one row per TikTok advertiser or Snapchat ad account the client added, with what
--    the platform said about it (name, currency, time zone, status, Snap's `test` flag). connection_id is the row
--    that holds the token: for TikTok the advertiser's own ad_account row (TikTok's long-term advertiser token
--    does not expire, tiktok.md §3.2), for Snapchat the client's Snapchat login, whose hourly token is renewed
--    there (snapchat.md §1.3). Deleting or erasing that connection deletes the account row with it.
-- 2. The registry permit follows a Snapchat ad account to its connected login, as it does for Google customers.
--
-- No turn-on exists for TikTok or Snapchat, so no wallet hold can be open for them. When a turn-on is added, the
-- erase hold in app_social_connection_erase (20261112301600) must also cover the Snapchat `profile` login that
-- holds a Snapchat ad account's token, not only rows of kind ad_account, customer or login.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_ad_platform_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('tiktok', 'snapchat')),
  external_id text NOT NULL CHECK (external_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  connection_id uuid NOT NULL REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  timezone text CHECK (timezone IS NULL OR char_length(timezone) <= 64),
  status text CHECK (status IS NULL OR char_length(status) <= 64),
  test_account boolean NOT NULL DEFAULT false,
  organization_name text CHECK (organization_name IS NULL OR char_length(organization_name) <= 200),
  organization_id text CHECK (organization_id IS NULL OR organization_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  added_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id)
);
CREATE INDEX app_ad_platform_accounts_connection ON public.app_ad_platform_accounts (connection_id);

-- The token holder must be the right kind of row: a TikTok advertiser's own client-owned ad_account row, or a
-- client-owned Snapchat login.
CREATE FUNCTION app_private.ad_platform_account_holder_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_holder public.app_social_connections%ROWTYPE;
BEGIN
  SELECT * INTO v_holder FROM public.app_social_connections c WHERE c.id = NEW.connection_id;
  IF NOT FOUND OR v_holder.platform <> NEW.platform OR v_holder.mode <> 'client_owned'
     OR (NEW.platform = 'tiktok' AND (v_holder.account_kind <> 'ad_account' OR v_holder.external_id <> NEW.external_id))
     OR (NEW.platform = 'snapchat' AND v_holder.account_kind <> 'profile') THEN
    RAISE EXCEPTION 'ad_account_holder_invalid' USING ERRCODE = '22023';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_private.ad_platform_account_holder_check() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a0_ad_platform_account_holder BEFORE INSERT OR UPDATE ON public.app_ad_platform_accounts
  FOR EACH ROW EXECUTE FUNCTION app_private.ad_platform_account_holder_check();

ALTER TABLE public.app_ad_platform_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_platform_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_ad_platform_accounts TO authenticated;
GRANT ALL ON public.app_ad_platform_accounts TO service_role;
CREATE POLICY campaigns_view_ad_platform_accounts ON public.app_ad_platform_accounts
  FOR SELECT TO authenticated USING ((SELECT app_private.has('marketing', 'campaigns.view')));

-- 2. Same as 20261112301600, plus a Snapchat ad account added here, whose connected client-owned login holds a
--    current token.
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
  OR EXISTS(
    SELECT 1 FROM public.app_ad_platform_accounts a
      JOIN public.app_social_connections l ON l.id = a.connection_id
     WHERE p_platform = 'snapchat' AND a.platform = 'snapchat' AND a.external_id = p_external_id
       AND l.platform = 'snapchat' AND l.account_kind = 'profile' AND l.mode = 'client_owned'
       AND l.health = 'connected' AND l.token_secret_name IS NOT NULL
       AND (l.token_expires_at IS NULL OR l.token_expires_at > now()))
$$;
REVOKE ALL ON FUNCTION public.app_social_connection_permits(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_permits(text,text) TO service_role;

COMMIT;
