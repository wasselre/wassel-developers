-- Social and ads permission keys belong to their modules (config/modules.json, docs/product/modules.md):
--   ads.review, ads.spend_view   -> paid_ads
--   marketing.connections_manage -> marketing (one connections page serves organic and ad accounts;
--                                   each login is then gated by the service modules its scopes need)
-- Add-only: sets the module column on these three exact catalogue keys and nothing else.
-- A blank or older database may lack the catalogue, its module column or the module rows; the DO block
-- checks each and does nothing when one is missing. A top-level UPDATE would fail while being parsed.
DO $guard$
BEGIN
  IF to_regclass('public.app_permission_catalog') IS NULL
    OR to_regclass('public.app_modules') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = to_regclass('public.app_permission_catalog')
        AND attname = 'module' AND attnum > 0 AND NOT attisdropped
    ) THEN
    RETURN;
  END IF;
  EXECUTE $update$
    UPDATE public.app_permission_catalog c
       SET module = v.module
      FROM (VALUES
        ('ads.review', 'paid_ads'),
        ('ads.spend_view', 'paid_ads'),
        ('marketing.connections_manage', 'marketing')
      ) AS v(key, module)
     WHERE c.key = v.key
       AND c.module IS DISTINCT FROM v.module
       AND EXISTS (SELECT 1 FROM public.app_modules m WHERE m.key = v.module)
  $update$;
END
$guard$;
