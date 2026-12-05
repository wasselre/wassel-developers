-- ensure_rls for Control: every new table in public gets row level security turned on the moment it is created,
-- as on the company stacks (supabase/migrations: function in foundation_06, trigger in foundation_09, put back by
-- 20261205130000_ensure_rls_event_trigger.sql). Control's chain never had it. The function follows the companies'
-- (Supabase's "Auto-enable RLS for new tables") with two differences: it runs as the role that ran the DDL (no
-- SECURITY DEFINER; that role owns the new table, so it may turn row security on), and a failure is a WARNING, not a
-- quiet LOG line. It lives in control_private, which no client can reach.
--
-- Fail-closed: if this role may not create event triggers, or an ensure_rls is there but disabled or calling another
-- function, the file fails and the release stops; nothing is worked around.
CREATE OR REPLACE FUNCTION control_private.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE WARNING 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION control_private.rls_auto_enable() FROM PUBLIC, anon, authenticated, service_role;

DO $ensure_rls$
DECLARE
  existing record;
BEGIN
  SELECT evtenabled::text AS enabled, evtfoid::regprocedure::text AS calls INTO existing
    FROM pg_catalog.pg_event_trigger WHERE evtname = 'ensure_rls';
  IF NOT FOUND THEN
    CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      EXECUTE FUNCTION control_private.rls_auto_enable();
  ELSIF existing.enabled NOT IN ('O', 'A') THEN
    RAISE EXCEPTION 'ensure_rls exists but is disabled (evtenabled %): look at it by hand before this release', existing.enabled;
  ELSIF (SELECT evtfoid FROM pg_catalog.pg_event_trigger WHERE evtname = 'ensure_rls') IS DISTINCT FROM to_regprocedure('control_private.rls_auto_enable()') THEN
    RAISE EXCEPTION 'ensure_rls exists but calls % instead of control_private.rls_auto_enable(): look at it by hand before this release', existing.calls;
  END IF;
END
$ensure_rls$;
