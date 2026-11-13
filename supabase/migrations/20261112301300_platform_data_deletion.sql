-- Platform data deletion (B12; docs/marketing/providers/meta-data-deletion.md).
-- 1. Which Meta person a stored connection came from: app_social_connection_identities.
-- 2. Deleting that person's stored platform data on a signed request from the connect relay,
--    with a deletion log row that holds the confirmation code and counts only.
-- 3. A company admin erasing everything stored for one connection (permission marketing.connections_erase).
-- Service role only; the endpoints carry the capability switch (src/lib/isolation/platformDataDeletion.ts).
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('marketing.connections_erase', 'marketing', false, true, 'Delete all stored data for a connected account', 'حذف كل البيانات المحفوظة لحساب متصل', 39)
ON CONFLICT (key) DO NOTHING;

-- Same people who could disconnect before; the owner changes it per role afterwards.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'marketing.connections_erase', 'all'
  FROM public.app_workspace_role_permissions rp
 WHERE rp.permission_key = 'marketing.connections_manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- The platform's own id of the person whose login stored a connection. Deleted with the connection.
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

-- One row per deletion: no personal data, only the code, what kind of request it was, and counts.
CREATE TABLE public.app_platform_data_deletions (
  confirmation_code text PRIMARY KEY CHECK (confirmation_code ~ '^[0-9a-f]{20}$'),
  platform text NOT NULL CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x')),
  source text NOT NULL CHECK (source IN ('platform_request','company_admin')),
  status text NOT NULL CHECK (status IN ('completed','failed')),
  connections_deleted integer NOT NULL DEFAULT 0 CHECK (connections_deleted >= 0),
  requested_at timestamptz NOT NULL,
  completed_at timestamptz,
  requested_by uuid
);
ALTER TABLE public.app_platform_data_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_platform_data_deletions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_platform_data_deletions TO service_role;

-- Drops each connection's token from Vault and deletes the row (its identities go with it).
-- With p_children, rows whose parent is one of them (an Instagram account under its Page) go too.
CREATE FUNCTION app_private.social_connections_erase(p_ids uuid[], p_children boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_ids uuid[] := COALESCE(p_ids, '{}');
  v_row record;
  v_count integer := 0;
BEGIN
  IF p_children THEN
    SELECT COALESCE(array_agg(DISTINCT c.id), '{}') INTO v_ids
      FROM public.app_social_connections c
     WHERE c.id = ANY(v_ids)
        OR c.parent_external_id IN (SELECT p.external_id FROM public.app_social_connections p WHERE p.id = ANY(v_ids));
  END IF;
  FOR v_row IN
    SELECT c.id, c.token_secret_name FROM public.app_social_connections c WHERE c.id = ANY(v_ids) ORDER BY c.id FOR UPDATE
  LOOP
    PERFORM app_private.social_token_drop(v_row.token_secret_name);
    DELETE FROM public.app_social_connections WHERE id = v_row.id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION app_private.social_connections_erase(uuid[], boolean) FROM PUBLIC, anon, authenticated;

-- Called by the connect callback after a Meta login: these rows came from this person.
CREATE FUNCTION public.app_social_identity_link(p_platform text, p_provider_user_id text, p_connection_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  IF p_platform IS DISTINCT FROM 'meta' OR p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$' THEN
    RAISE EXCEPTION 'Invalid platform identity' USING ERRCODE = '22023';
  END IF;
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
-- a repeat returns the first result. Every company records the code, also when it held nothing,
-- so the relay's status page can tell "finished everywhere" from "not received yet".
CREATE FUNCTION public.app_platform_data_delete_person(
  p_platform text, p_provider_user_id text, p_code text, p_requested_at timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_status text;
  v_ids uuid[];
  v_count integer;
BEGIN
  IF p_platform IS DISTINCT FROM 'meta' OR p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$'
     OR p_code IS NULL OR p_code !~ '^[0-9a-f]{20}$' THEN
    RAISE EXCEPTION 'Invalid deletion request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('app_platform_data_delete:' || p_code));
  SELECT d.status INTO v_status FROM public.app_platform_data_deletions d WHERE d.confirmation_code = p_code;
  IF FOUND THEN RETURN v_status; END IF;

  SELECT COALESCE(array_agg(DISTINCT i.connection_id), '{}') INTO v_ids
    FROM public.app_social_connection_identities i
   WHERE i.platform = p_platform AND i.provider_user_id = p_provider_user_id;
  -- Children too: a Page's Instagram account carries the same person's Page token.
  v_count := app_private.social_connections_erase(v_ids, true);

  INSERT INTO public.app_platform_data_deletions(confirmation_code, platform, source, status, connections_deleted, requested_at, completed_at)
  VALUES (p_code, p_platform, 'platform_request', 'completed', v_count, COALESCE(p_requested_at, now()), now());
  RETURN 'completed';
END $$;
REVOKE ALL ON FUNCTION public.app_platform_data_delete_person(text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_platform_data_delete_person(text, text, text, timestamptz) TO service_role;

CREATE FUNCTION public.app_platform_data_deletion_status(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.status FROM public.app_platform_data_deletions d WHERE d.confirmation_code = p_code
$$;
REVOKE ALL ON FUNCTION public.app_platform_data_deletion_status(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_platform_data_deletion_status(text) TO service_role;

-- A company admin erases one connection and the accounts found under it. The endpoint checks
-- marketing.connections_erase before calling; returns the deletion log's confirmation code.
CREATE FUNCTION public.app_social_connection_erase(p_id uuid, p_by uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  v_platform text;
  v_code text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
  v_count integer;
BEGIN
  SELECT c.platform INTO v_platform FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  v_count := app_private.social_connections_erase(ARRAY[p_id], true);
  INSERT INTO public.app_platform_data_deletions(confirmation_code, platform, source, status, connections_deleted, requested_at, completed_at, requested_by)
  VALUES (v_code, v_platform, 'company_admin', 'completed', v_count, now(), now(), p_by);
  RETURN v_code;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_erase(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_erase(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
