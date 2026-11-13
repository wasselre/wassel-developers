-- B7: Meta Connect lists the client's business portfolios and their ad accounts; the client chooses the one
-- Wassel runs campaigns on, and it is registered in app_social_connections as `client_owned` with its own
-- copy of the portfolio's system-user token in Vault. Behind config/social-connect.json
-- `metaAdAccountPickerEnabled` (off). Built to the published spec (docs/marketing/platforms/meta.md §3.1),
-- not observed live. Uses only objects from 20261112300000_social_connections.sql. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';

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

-- Replaces the list for one Meta business connection after a (re)connect, and keeps an already chosen
-- account in step: still listed, its token copy follows the new login; no longer listed, it is disconnected.
CREATE OR REPLACE FUNCTION public.app_meta_ad_account_choices_replace(p_business_connection uuid, p_choices jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  v_business public.app_social_connections%ROWTYPE;
  v_token text;
  v_row record;
  v_count integer;
BEGIN
  SELECT * INTO v_business FROM public.app_social_connections
   WHERE id = p_business_connection AND platform = 'meta' AND account_kind = 'business' AND mode = 'client_owned'
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meta business connection not found' USING ERRCODE = '22023'; END IF;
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
    SELECT a.id, a.external_id, a.display_name, ch.account_status
      FROM public.app_social_connections a
      LEFT JOIN public.app_meta_ad_account_choices ch
        ON ch.business_connection_id = p_business_connection AND ch.ad_account_id = a.external_id
     WHERE a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
       AND a.parent_external_id = v_business.external_id AND a.health <> 'revoked'
     FOR UPDATE OF a
  LOOP
    IF v_row.account_status IS DISTINCT FROM 1 OR v_token IS NULL THEN
      PERFORM public.app_social_connection_disconnect(v_row.id);
    ELSE
      PERFORM public.app_social_connection_upsert('meta', 'ad_account', v_row.external_id, v_row.display_name,
        v_business.scopes, v_token, v_business.token_expires_at, v_business.external_id, 'client_owned',
        v_business.connected_by);
    END IF;
  END LOOP;
  RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_choices_replace(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_choices_replace(uuid, jsonb) TO service_role;

-- The picker's list. Service role only: /api/connect/ad-accounts checks the person's permission first.
CREATE OR REPLACE FUNCTION public.app_meta_ad_account_choices_list() RETURNS TABLE(
  id uuid, business_id text, business_name text, relation text, ad_account_id text, account_name text,
  currency text, account_status integer, has_funding_source boolean, discovered_at timestamptz,
  chosen boolean, chosen_health text, managed_present boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ch.id, ch.business_id, ch.business_name, ch.relation, ch.ad_account_id, ch.account_name,
         ch.currency, ch.account_status, ch.has_funding_source, ch.discovered_at,
         a.id IS NOT NULL AS chosen, a.health AS chosen_health,
         EXISTS (SELECT 1 FROM public.app_social_connections m
                  WHERE m.platform = 'meta' AND m.account_kind = 'ad_account' AND m.mode = 'wassel_managed'
                    AND m.health <> 'revoked') AS managed_present
    FROM public.app_meta_ad_account_choices ch
    JOIN public.app_social_connections b ON b.id = ch.business_connection_id
    LEFT JOIN public.app_social_connections a
      ON a.platform = 'meta' AND a.account_kind = 'ad_account' AND a.mode = 'client_owned'
     AND a.external_id = ch.ad_account_id AND a.parent_external_id = b.external_id AND a.health <> 'revoked'
   WHERE b.platform = 'meta' AND b.account_kind = 'business' AND b.mode = 'client_owned'
     AND b.health <> 'revoked' AND b.token_secret_name IS NOT NULL
   ORDER BY ch.business_name, ch.relation, ch.account_name, ch.ad_account_id
$$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_choices_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_choices_list() TO service_role;

-- Registers the chosen account as the one Wassel runs campaigns on. One client-owned Meta ad account is in
-- use at a time, because campaigns run on one account: choosing another disconnects the earlier one.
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
  RETURN v_id;
END $fn$;
REVOKE ALL ON FUNCTION public.app_meta_ad_account_choose(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meta_ad_account_choose(uuid, uuid) TO service_role;

-- Disconnecting a client's Meta business also disconnects the ad account chosen through it, so its token copy
-- never outlives the login it came from. Every other kind behaves as before.
CREATE OR REPLACE FUNCTION public.app_social_connection_disconnect(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_name text;
  v_row public.app_social_connections%ROWTYPE;
  v_child uuid;
BEGIN
  SELECT * INTO v_row FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  v_name := v_row.token_secret_name;
  PERFORM app_private.social_token_drop(v_name);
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

NOTIFY pgrst, 'reload schema';
COMMIT;
