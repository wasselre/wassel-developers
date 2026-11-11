BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('marketing.connections_manage', 'marketing', false, true, 'Connect social and ad accounts', 'ربط حسابات التواصل والإعلانات', 38)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'marketing.connections_manage', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE rp.permission_key = 'campaigns.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE TABLE public.app_social_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x')),
  account_kind text NOT NULL CHECK (account_kind IN ('business','page','ig_account','ad_account','profile','customer','organization')),
  external_id text NOT NULL CHECK (external_id = btrim(external_id) AND external_id <> ''),
  display_name text NOT NULL CHECK (display_name = btrim(display_name) AND display_name <> ''),
  scopes text[] NOT NULL DEFAULT '{}',
  token_secret_name text,
  token_expires_at timestamptz,
  health text NOT NULL DEFAULT 'connected' CHECK (health IN ('connected','needs_reconnect','revoked','error','pending')),
  health_detail text,
  mode text NOT NULL DEFAULT 'wassel_managed' CHECK (mode IN ('wassel_managed','client_owned')),
  parent_external_id text,
  connected_by uuid,
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(platform, account_kind, external_id)
);
ALTER TABLE public.app_social_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_social_connections FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_social_connections TO service_role;

CREATE TABLE public.app_connect_nonces (
  nonce text PRIMARY KEY CHECK (nonce = btrim(nonce) AND nonce <> ''),
  expires_at timestamptz NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_connect_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_connect_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_connect_nonces TO service_role;
CREATE INDEX app_connect_nonces_expiry ON public.app_connect_nonces(expires_at);

CREATE FUNCTION app_private.social_token_put(p_name text, p_token text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_name !~ '^social_connection:[0-9a-f-]{36}:[0-9a-f-]{36}$' OR NULLIF(p_token, '') IS NULL THEN
    RAISE EXCEPTION 'Invalid social token reference' USING ERRCODE = '22023';
  END IF;
  PERFORM vault.create_secret(p_token, p_name, 'Wassel social connection token');
END $$;

CREATE FUNCTION app_private.social_token_get(p_name text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = p_name
$$;

CREATE FUNCTION app_private.social_token_drop(p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_name IS NOT NULL THEN PERFORM vault.delete_secret(p_name); END IF;
END $$;

REVOKE ALL ON FUNCTION app_private.social_token_put(text,text), app_private.social_token_get(text), app_private.social_token_drop(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.social_token_put(text,text), app_private.social_token_get(text), app_private.social_token_drop(text) TO service_role;

CREATE FUNCTION public.app_social_connection_upsert(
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
  v_new_name text;
  v_found boolean := false;
BEGIN
  SELECT c.id, c.token_secret_name INTO v_id, v_old_name
    FROM public.app_social_connections c
   WHERE c.platform = p_platform AND c.account_kind = p_kind AND c.external_id = p_external_id
   FOR UPDATE;
  v_found := v_id IS NOT NULL;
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

CREATE FUNCTION public.app_social_connection_token(p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_name text;
BEGIN
  SELECT c.token_secret_name INTO v_name FROM public.app_social_connections c WHERE c.id = p_id;
  IF v_name IS NULL THEN RETURN NULL; END IF;
  RETURN app_private.social_token_get(v_name);
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_token(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_token(uuid) TO service_role;

CREATE FUNCTION public.app_social_connection_set_health(p_id uuid, p_health text, p_detail text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.app_social_connections
     SET health = p_health, health_detail = NULLIF(btrim(p_detail), ''), last_checked_at = now(), updated_at = now()
   WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_set_health(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_set_health(uuid,text,text) TO service_role;

CREATE FUNCTION public.app_social_connection_disconnect(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_name text;
BEGIN
  SELECT c.token_secret_name INTO v_name FROM public.app_social_connections c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social connection not found' USING ERRCODE = '22023'; END IF;
  PERFORM app_private.social_token_drop(v_name);
  UPDATE public.app_social_connections
     SET token_secret_name = NULL, token_expires_at = NULL, health = 'revoked', health_detail = NULL,
         last_checked_at = now(), updated_at = now()
   WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connection_disconnect(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_disconnect(uuid) TO service_role;

CREATE FUNCTION public.app_social_connections_list() RETURNS TABLE(
  id uuid, platform text, account_kind text, external_id text, display_name text,
  scopes text[], token_expires_at timestamptz, health text, health_detail text,
  mode text, parent_external_id text, connected_by uuid, last_checked_at timestamptz,
  created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.has('marketing', 'marketing.connections_manage') OR app_private.has('marketing', 'campaigns.view')) THEN
    RAISE EXCEPTION 'Permission required: connections' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT c.id, c.platform, c.account_kind, c.external_id, c.display_name, c.scopes,
           c.token_expires_at, c.health, c.health_detail, c.mode, c.parent_external_id,
           c.connected_by, c.last_checked_at, c.created_at, c.updated_at
      FROM public.app_social_connections c
     ORDER BY c.platform, c.account_kind, c.display_name, c.id;
END $$;
REVOKE ALL ON FUNCTION public.app_social_connections_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_social_connections_list() TO authenticated, service_role;

CREATE FUNCTION public.app_connect_nonce_use(p_nonce text, p_expires_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_inserted boolean;
BEGIN
  IF NULLIF(btrim(p_nonce), '') IS NULL OR p_expires_at IS NULL OR p_expires_at <= now() THEN RETURN false; END IF;
  INSERT INTO public.app_connect_nonces(nonce, expires_at) VALUES (p_nonce, p_expires_at)
  ON CONFLICT(nonce) DO NOTHING
  RETURNING true INTO v_inserted;
  RETURN COALESCE(v_inserted, false);
END $$;
REVOKE ALL ON FUNCTION public.app_connect_nonce_use(text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_connect_nonce_use(text,timestamptz) TO service_role;

CREATE FUNCTION public.app_social_connection_permits(p_platform text, p_external_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.app_social_connections c
     WHERE c.platform = p_platform AND c.external_id = p_external_id
       AND c.health = 'connected' AND c.token_secret_name IS NOT NULL
       AND (c.token_expires_at IS NULL OR c.token_expires_at > now()))
$$;
REVOKE ALL ON FUNCTION public.app_social_connection_permits(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_social_connection_permits(text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
