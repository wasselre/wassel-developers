-- record_save is INSERT ... ON CONFLICT DO UPDATE, so BEFORE INSERT triggers fire on edits too.
-- The unit guard treated every save as a new unit: editing a reserved or sold unit failed with
-- "New units must be available", and an edit could drop unit_stage. The new-unit rules now
-- apply only to a unit that does not exist yet. Commercial status still changes only through
-- the inventory actions, which the UPDATE branch enforces.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE
  definition text := pg_get_functiondef('app_private.inventory_guard()'::regprocedure);
  patched text := replace(definition, $old$IF TG_OP='INSERT' THEN$old$,
    $new$IF TG_OP='INSERT' AND NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = NEW.id) THEN$new$);
BEGIN
  IF patched = definition THEN RAISE EXCEPTION 'inventory_guard no longer has the expected branch'; END IF;
  EXECUTE patched;
END
$guard$;

COMMIT;
