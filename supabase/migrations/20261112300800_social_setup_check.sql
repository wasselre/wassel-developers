CREATE OR REPLACE FUNCTION app_private.setup_check_marketing_connect_accounts()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.app_social_connections
    WHERE health = 'connected'
  );
$$;

REVOKE ALL ON FUNCTION app_private.setup_check_marketing_connect_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.setup_check_marketing_connect_accounts() TO service_role;

DO $$
BEGIN
  IF to_regclass('app_private.setup_items') IS NOT NULL THEN
    INSERT INTO app_private.setup_items
      (key, kind, sort_order, required, settings_key, check_fn, module, service)
    VALUES
      ('marketing_connect_accounts', 'marketing', 40, false, NULL,
       'app_private.setup_check_marketing_connect_accounts', 'social_publishing', NULL)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
