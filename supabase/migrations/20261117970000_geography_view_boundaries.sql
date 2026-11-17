-- The reference geography's other two tables follow the same permission as the rest
-- (20261117950000_geography_view.sql): reading `geo_boundaries` (country, region, city and district
-- outlines) and `district_aliases` (other spellings of district names) needs Projects & Inventory
-- `geo.view`. Until now only owners could read them. Writes stay with owners. No company data here.

DO $geo_view_boundaries$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['geo_boundaries', 'district_aliases'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS app_geography_read ON public.%I', t);
      EXECUTE format('CREATE POLICY app_geography_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has(''inventory'', ''geo.view'')))', t);
    END IF;
  END LOOP;
END $geo_view_boundaries$;

NOTIFY pgrst, 'reload schema';
