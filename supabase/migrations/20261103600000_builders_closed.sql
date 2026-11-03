-- Companies cannot add or remove record types, automations or webhooks for now (owner, 2026-11-01).
--
-- config/builders.json closes the screens for everyone, system owners included. This closes the same
-- thing here, because owners pass every permission and hiding a screen is not a refusal: a signed-in
-- person's own write can no longer add a row to these tables or delete one. The browser saves with an
-- upsert, which fires the insert trigger first, so a row that already exists goes through and keeps
-- answering to its key (models.manage, workflows.manage): label edits and dropdown options use that.
--
-- Migrations, jobs and reviewed functions do not run as `authenticated`, so new system models still
-- ship as migrations and a new company still builds. Backward compatible: the running app only
-- reaches these writes from the builder screens. Reopening is a new migration dropping the triggers.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app_private.building_closed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE stored boolean := false;
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'INSERT' THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1)', TG_TABLE_NAME) INTO stored USING NEW.id;
    IF stored THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Record types, automations and webhooks cannot be added or removed for now' USING ERRCODE = 'WS403';
END $$;
REVOKE ALL ON FUNCTION app_private.building_closed() FROM PUBLIC, anon, authenticated;

DO $tables$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['models', 'model_groups', 'field_templates', 'workflows', 'workflow_groups', 'webhook_slugs'] LOOP
    EXECUTE format('CREATE TRIGGER aa_app_building_closed BEFORE INSERT OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION app_private.building_closed()', t);
  END LOOP;
END $tables$;

COMMIT;
