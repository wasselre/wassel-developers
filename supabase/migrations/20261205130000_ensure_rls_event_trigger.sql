-- ensure_rls: every new table in public gets row level security turned on the moment it is created
-- (Supabase's "Auto-enable RLS for new tables"). The chain has had it since the foundation (function in
-- foundation_06, event trigger in foundation_09), but a stack restored from a dump can arrive with the
-- function and without the trigger: event triggers are not always carried across. This puts the trigger back
-- where it is missing and leaves a stack that has it alone.
--
-- Fail-closed: if public.rls_auto_enable() is missing, or this role may not create event triggers, the
-- statement fails and apply-chain stops; nothing is worked around.
DO $ensure_rls$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger WHERE evtname = 'ensure_rls') THEN
    CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      EXECUTE FUNCTION public.rls_auto_enable();
  END IF;
END
$ensure_rls$;
