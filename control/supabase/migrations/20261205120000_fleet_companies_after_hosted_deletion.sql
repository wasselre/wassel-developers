-- The hosted Supabase projects wd-test, wd-control and wd-mena are deleted (scripts/fleet/lib/supabase.mjs, DELETED_HOSTED).
-- Control's registry still described two companies as they were before:
--  - mena was active. MENA has left the fleet, so it is marked removed through control_private.company_set_status, which
--    also writes fleet_audit. The row stays: WhatsApp and HQ rows point at its slug, and control_private.registry() does
--    not list removed companies.
--  - test pointed at the old Vercel app in ap-south-1. TEST runs on its own stack in Dammam (me-central2) and test.app is
--    served there. Its ref stays: the Dammam stack's fleet.identity holds it, and apply-chain uses it as the company id.
--    hosting (the Vercel project name the Vercel-era tools use) is left as it is.
-- A Control built from the chain alone has neither row, so each change runs only when its row is there as expected.

DO $fleet_companies$
DECLARE
  changed integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.fleet_companies WHERE slug = 'mena' AND ref = 'dcxgqapdrcxsgflyucdh' AND status <> 'removed') THEN
    PERFORM control_private.company_set_status('mena', 'removed');
  END IF;

  UPDATE public.fleet_companies
     SET region = 'me-central2', version_origin = 'https://test.app.wassel.re', updated_at = now()
   WHERE slug = 'test' AND ref = 'rcuynkyurmclemfbccvj'
     AND (region IS DISTINCT FROM 'me-central2' OR version_origin IS DISTINCT FROM 'https://test.app.wassel.re');
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed > 0 THEN
    INSERT INTO public.fleet_audit(actor, action, slug, detail)
    VALUES ('service_role', 'company_moved', 'test',
            jsonb_build_object('region', 'me-central2', 'versionOrigin', 'https://test.app.wassel.re'));
  END IF;
END
$fleet_companies$;
