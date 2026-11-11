-- Older catalogues may not have module yet; a top-level UPDATE would fail while being parsed.
-- The DO block only guards relation/column existence and runs the catalogue UPDATE when present.
DO $guard$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = to_regclass('public.app_permission_catalog')
        AND attname = 'module' AND attnum > 0 AND NOT attisdropped
    ) THEN
    EXECUTE $update$UPDATE public.app_permission_catalog SET module = 'core' WHERE key IN ('setup.view', 'setup.skip') AND module IS DISTINCT FROM 'core';$update$;
  END IF;
END
$guard$;
