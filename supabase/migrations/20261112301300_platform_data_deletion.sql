-- Platform data deletion (B12; docs/marketing/providers/meta-data-deletion.md).
-- 0. Token deletion that works on Supabase Vault 0.3.1, which has no vault.delete_secret.
-- 1. Which Meta person a stored connection came from: app_social_connection_identities.
-- 2. Deleting that person's stored platform data on a signed request from the connect relay,
--    with a deletion log row that holds the confirmation code and counts only.
-- 3. A company admin erasing everything stored for one connection (permission marketing.connections_erase).
-- Service role only; the endpoints carry the capability switch (src/lib/isolation/platformDataDeletion.ts).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Vault 0.3.1 offers create_secret and update_secret only, so a secret is removed by deleting its row.
-- Disconnect and token rotation (app_social_connection_upsert) use this too.
CREATE OR REPLACE FUNCTION app_private.social_token_drop(p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_name IS NOT NULL THEN DELETE FROM vault.secrets WHERE name = p_name; END IF;
END $$;
REVOKE ALL ON FUNCTION app_private.social_token_drop(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.social_token_drop(text) TO service_role;

-- Deleting stored data cannot be undone, so no role receives it by itself: system owners pass every check,
-- and the owner gives it to a role in that workspace's Roles settings.
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('marketing.connections_erase', 'marketing', false, true, 'Delete all stored data for a connected account', 'حذف كل البيانات المحفوظة لحساب متصل', 39)
ON CONFLICT (key) DO NOTHING;

-- The platform's own id of the person whose login last stored a connection. Deleted with the connection.
CREATE TABLE public.app_social_connection_identities (
  connection_id uuid NOT NULL REFERENCES public.app_social_connections(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('meta')),
  provider_user_id text NOT NULL CHECK (provider_user_id ~ '^[0-9]{1,32}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, platform, provider_user_id)
);
CREATE INDEX app_social_connection_identities_person ON public.app_social_connection_identities(platform, provider_user_id);
ALTER TABLE public.app_social_connection_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_social_connection_identities FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_social_connection_identities TO service_role;

-- One row per deletion: no personal data, only the code, the kind of request, the outcome and counts.
-- status: completed (held says whether anything was found); unverified (client-owned Meta rows with no recorded
-- person remain, so Wassel checks by hand); failed.
CREATE TABLE public.app_platform_data_deletions (
  confirmation_code text PRIMARY KEY CHECK (confirmation_code ~ '^[0-9a-f]{20}$'),
  platform text NOT NULL CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x')),
  source text NOT NULL CHECK (source IN ('platform_request','company_admin')),
  status text NOT NULL CHECK (status IN ('completed','unverified','failed')),
  held boolean NOT NULL DEFAULT false,
  connections_deleted integer NOT NULL DEFAULT 0 CHECK (connections_deleted >= 0),
  unlinked_remaining integer NOT NULL DEFAULT 0 CHECK (unlinked_remaining >= 0),
  requested_at timestamptz NOT NULL,
  completed_at timestamptz,
  requested_by uuid
);
ALTER TABLE public.app_platform_data_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_platform_data_deletions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_platform_data_deletions TO service_role;

-- The connections and the accounts found under them (an Instagram account under its Page).
CREATE FUNCTION app_private.social_connections_with_children(p_ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(array_agg(DISTINCT c.id), '{}')
    FROM public.app_social_connections c
   WHERE c.id = ANY(COALESCE(p_ids, '{}'))
      OR c.parent_external_id IN (SELECT p.external_id FROM public.app_social_connections p WHERE p.id = ANY(COALESCE(p_ids, '{}')))
$$;
REVOKE ALL ON FUNCTION app_private.social_connections_with_children(uuid[]) FROM PUBLIC, anon, authenticated;

-- Drops each connection's token from Vault and deletes the row (its identities go with it).
CREATE FUNCTION app_private.social_connections_erase(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_row record;
  v_count integer := 0;
BEGIN
  FOR v_row IN
    SELECT c.id, c.token_secret_name FROM public.app_social_connections c WHERE c.id = ANY(COALESCE(p_ids, '{}')) ORDER BY c.id FOR UPDATE
  LOOP
    PERFORM app_private.social_token_drop(v_row.token_secret_name);
    DELETE FROM public.app_social_connections WHERE id = v_row.id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION app_private.social_connections_erase(uuid[]) FROM PUBLIC, anon, authenticated;

-- Called by the connect callback after every Meta login: these rows now come from this person. A row the
-- login stored again (a Page two people manage) moves to the newer person, whose token it now holds.
CREATE FUNCTION public.app_social_identity_link(p_platform text, p_provider_user_id text, p_connection_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  IF p_platform IS DISTINCT FROM 'meta' OR p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$' THEN
    RAISE EXCEPTION 'Invalid platform identity' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.app_social_connection_identities i
   WHERE i.platform = p_platform AND i.connection_id = ANY(COALESCE(p_connection_ids, '{}'));
  INSERT INTO public.app_social_connection_identities(connection_id, platform, provider_user_id)
  SELECT c.id, p_platform, p_provider_user_id
    FROM public.app_social_connections c
   WHERE c.id = ANY(COALESCE(p_connection_ids, '{}'))
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.app_social_identity_link(text, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_identity_link(text, text, uuid[]) TO service_role;

-- A platform's deletion request for one person, forwarded by the connect relay. Idempotent on the code:
-- a repeat returns a completed or failed result unchanged, and re-runs an unverified one. Every company records the code, also when it held nothing, so the
-- relay's status page can tell "finished everywhere" from "not received yet".
-- Returns {"status": "completed" | "unverified", "held": boolean}.
CREATE FUNCTION public.app_platform_data_delete_person(
  p_platform text, p_provider_user_id text, p_code text, p_requested_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_done record;
  v_ids uuid[];
  v_count integer;
  v_unlinked integer;
  v_status text;
BEGIN
  IF p_platform IS DISTINCT FROM 'meta' OR p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$'
     OR p_code IS NULL OR p_code !~ '^[0-9a-f]{20}$' THEN
    RAISE EXCEPTION 'Invalid deletion request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('app_platform_data_delete:' || p_code));
  -- A finished result is returned as it was. An `unverified` one runs again (after the unlinked rows were
  -- reconnected or erased), so a replay of the same code can complete it.
  SELECT d.status, d.held, d.connections_deleted INTO v_done FROM public.app_platform_data_deletions d WHERE d.confirmation_code = p_code;
  IF FOUND AND v_done.status IN ('completed', 'failed') THEN RETURN jsonb_build_object('status', v_done.status, 'held', v_done.held); END IF;

  SELECT COALESCE(array_agg(DISTINCT i.connection_id), '{}') INTO v_ids
    FROM public.app_social_connection_identities i
   WHERE i.platform = p_platform AND i.provider_user_id = p_provider_user_id;
  -- Children too, unless another person's login stored them last.
  SELECT COALESCE(array_agg(x.id), '{}') INTO v_ids
    FROM unnest(app_private.social_connections_with_children(v_ids)) AS x(id)
   WHERE NOT EXISTS (SELECT 1 FROM public.app_social_connection_identities o
                      WHERE o.connection_id = x.id AND o.platform = p_platform AND o.provider_user_id <> p_provider_user_id);
  v_count := app_private.social_connections_erase(v_ids);

  -- Client-owned Meta rows with no recorded person (stored before identities were recorded, or whose /me
  -- read failed) might be this person's. Never claim completion while any remain.
  SELECT count(*)::int INTO v_unlinked
    FROM public.app_social_connections c
   WHERE c.platform IN ('meta','facebook','instagram') AND c.mode = 'client_owned'
     AND NOT EXISTS (SELECT 1 FROM public.app_social_connection_identities i WHERE i.connection_id = c.id);
  v_status := CASE WHEN v_unlinked > 0 THEN 'unverified' ELSE 'completed' END;

  IF v_done.status IS NOT NULL THEN
    UPDATE public.app_platform_data_deletions
       SET status = v_status,
           held = v_done.held OR v_count > 0,
           connections_deleted = v_done.connections_deleted + v_count,
           unlinked_remaining = v_unlinked,
           completed_at = CASE WHEN v_status = 'completed' THEN now() END
     WHERE confirmation_code = p_code;
    RETURN jsonb_build_object('status', v_status, 'held', v_done.held OR v_count > 0);
  END IF;
  INSERT INTO public.app_platform_data_deletions(
    confirmation_code, platform, source, status, held, connections_deleted, unlinked_remaining, requested_at, completed_at)
  VALUES (p_code, p_platform, 'platform_request', v_status, v_count > 0, v_count, v_unlinked, COALESCE(p_requested_at, now()),
          CASE WHEN v_status = 'completed' THEN now() END);
  RETURN jsonb_build_object('status', v_status, 'held', v_count > 0);
END $$;
REVOKE ALL ON FUNCTION public.app_platform_data_delete_person(text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_platform_data_delete_person(text, text, text, timestamptz) TO service_role;

-- Returns {"status", "held"}, or null for an unknown code.
CREATE FUNCTION public.app_platform_data_deletion_status(p_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('status', d.status, 'held', d.held) FROM public.app_platform_data_deletions d WHERE d.confirmation_code = p_code
$$;
REVOKE ALL ON FUNCTION public.app_platform_data_deletion_status(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_platform_data_deletion_status(text) TO service_role;

-- A company admin erases one connection and the accounts under it. The endpoint checks
-- marketing.connections_erase first. Refused for Wassel-managed accounts, and for a set that includes an ad
-- account while campaigns on that platform still hold wallet money (running, or not yet settled).
-- Returns {"erased": true, "confirmation_code"} or {"erased": false, "reason", "campaigns"?}.
CREATE FUNCTION public.app_social_connection_erase(p_id uuid, p_by uuid) RETURNS jsonb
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
    FROM public.app_social_connections c WHERE c.id = ANY(v_ids) AND c.account_kind = 'ad_account';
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

NOTIFY pgrst, 'reload schema';
COMMIT;
