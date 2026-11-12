-- Optional first-run WhatsApp setup. Evidence comes from the company's real line registries.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.setup_check_whatsapp_line() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE answer boolean;
BEGIN
  IF to_regclass('public.app_whatsapp_connections') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (
      SELECT 1 FROM public.app_whatsapp_connections c
      WHERE c.pairing_enabled AND c.inbound_enabled
        AND c.paired_phone IS NOT NULL AND c.paired_phone = c.expected_phone
    )$q$ INTO answer;
    IF coalesce(answer, false) THEN RETURN true; END IF;
  END IF;
  IF to_regclass('public.app_whatsapp_cloud_lines') IS NOT NULL
    AND to_regclass('public.app_whatsapp_connections') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (
      SELECT 1 FROM public.app_whatsapp_cloud_lines l
      JOIN public.app_whatsapp_connections c ON c.session_name = l.session_name
      WHERE c.pairing_enabled AND c.inbound_enabled
        AND c.paired_phone IS NOT NULL AND c.paired_phone = c.expected_phone
    )$q$ INTO answer;
    RETURN coalesce(answer, false);
  END IF;
  RETURN false;
END $$;

REVOKE ALL ON FUNCTION app_private.setup_check_whatsapp_line() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN IF to_regclass('app_private.setup_items') IS NOT NULL THEN
  INSERT INTO app_private.setup_items(key, kind, sort_order, required, settings_key, check_fn, module, service)
  VALUES ('whatsapp_line', 'technical', 40, false, 'whatsapp.lines.order',
          'app_private.setup_check_whatsapp_line', 'whatsapp_line', '/api/whatsapp/line-order')
  ON CONFLICT (key) DO NOTHING; END IF; END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
