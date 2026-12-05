-- ensure_rls: every new table in public gets row level security turned on the moment it is created
-- (Supabase's "Auto-enable RLS for new tables"). The chain has had it since the foundation (function in
-- foundation_06, event trigger in foundation_09), but a stack restored from a dump can arrive with the
-- function and without the trigger: event triggers are not always carried across. This puts the trigger back
-- where it is missing and leaves a stack that has it, enabled and calling public.rls_auto_enable(), alone.
--
-- Fail-closed: if public.rls_auto_enable() is missing, if this role may not create event triggers, or if an
-- ensure_rls is there but disabled or calling another function, the file fails and apply-chain stops; nothing is
-- worked around. (docs/fleet/releases.md lists what the trigger does not cover.)
DO $ensure_rls$
DECLARE
  existing record;
BEGIN
  SELECT evtenabled::text AS enabled, evtfoid::regprocedure::text AS calls INTO existing
    FROM pg_catalog.pg_event_trigger WHERE evtname = 'ensure_rls';
  IF NOT FOUND THEN
    CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      EXECUTE FUNCTION public.rls_auto_enable();
  ELSIF existing.enabled NOT IN ('O', 'A') THEN
    RAISE EXCEPTION 'ensure_rls exists but is disabled (evtenabled %): look at it by hand before this release', existing.enabled;
  ELSIF (SELECT evtfoid FROM pg_catalog.pg_event_trigger WHERE evtname = 'ensure_rls') IS DISTINCT FROM to_regprocedure('public.rls_auto_enable()') THEN
    RAISE EXCEPTION 'ensure_rls exists but calls % instead of public.rls_auto_enable(): look at it by hand before this release', existing.calls;
  END IF;
END
$ensure_rls$;
