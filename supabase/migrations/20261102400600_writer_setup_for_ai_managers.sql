-- The writer's switch belongs to ai.manage, and the settings card that holds it reads
-- app_writer_setup(). Someone who holds ai.manage but not studio.view was refused
-- that read, so they could not see or use the switch. Nothing else changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE d text := pg_get_functiondef('public.app_writer_setup()'::regprocedure);
BEGIN
  d := replace(d, $o$IF NOT app_private.has('marketing', 'studio.view') THEN$o$,
    $n$IF NOT (app_private.has('marketing', 'studio.view') OR app_private.has('technical', 'ai.manage')) THEN$n$);
  IF position($c$app_private.has('technical', 'ai.manage')$c$ IN d) = 0 THEN
    RAISE EXCEPTION 'app_writer_setup: the expected line was not found';
  END IF;
  EXECUTE d;
END $patch$;
REVOKE ALL ON FUNCTION public.app_writer_setup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_writer_setup() TO authenticated, service_role;

COMMIT;
