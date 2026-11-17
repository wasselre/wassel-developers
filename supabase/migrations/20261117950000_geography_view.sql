-- Geography gets its own permission (owner, 17 Nov): Projects & Inventory `geo.view`
-- («عرض المدن والأحياء»). It opens reading the reference places: countries (records of that model),
-- regions, cities, districts, district boundaries, map elements, booking-zone overrides and metro
-- groups. Until now regions, cities, districts and countries were read with `projects.view`, and the
-- other four only by owners. Changing them still needs `geo.manage`, as before.
--
-- No one loses access on release: every Projects & Inventory role holding `projects.view` today
-- (External viewer, every member's default role there, among them) or `geo.manage` gets `geo.view`
-- with scope all. The owner then changes it per role in Roles. No company data here.

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('geo.view', 'inventory', false, false, 'View cities and districts', 'عرض المدن والأحياء', 69)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'geo.view', 'all'
FROM public.app_workspace_role_permissions rp
JOIN public.app_workspace_roles r ON r.id = rp.role_id
JOIN public.app_workspaces w ON w.id = r.workspace_id
WHERE w.kind = 'inventory' AND rp.permission_key IN ('projects.view', 'geo.manage')
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- Record types: the browser and records row security read view_key from here.
UPDATE public.app_model_grants SET view_key = 'geo.view'
WHERE model_name IN ('countries', 'regions', 'cities', 'districts') AND view_key IS DISTINCT FROM 'geo.view';

DO $geo_view$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['regions', 'cities', 'districts', 'district_boundaries', 'geo_elements', 'geo_zone_overrides', 'city_metro_groups'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS app_model_grant_read ON public.%I', t);
      EXECUTE format('DROP POLICY IF EXISTS app_geography_read ON public.%I', t);
      EXECUTE format('CREATE POLICY app_geography_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has(''inventory'', ''geo.view'')))', t);
    END IF;
  END LOOP;
END $geo_view$;

-- Sales read geography through geo.view too, not through the sales reading lists (they read the
-- countries records for every sales member). Same function as 20261019130454 without the four names.
CREATE OR REPLACE FUNCTION app_private.sales_model_ids(p_group text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT coalesce(array_agg(m.id), '{}') FROM public.models m WHERE m.name = ANY (CASE p_group
    WHEN 'open' THEN ARRAY['clients','our_projects','all_projects','project_details','units']
    WHEN 'followups' THEN ARRAY['followups']
    WHEN 'client_id' THEN ARRAY['appointments','visits','offer_prices','reservations','financing','ownership_transfer','client_property_options']
    WHEN 'client_link' THEN ARRAY['phone_calls','chats']
    WHEN 'reference' THEN ARRAY['our_projects','all_projects','project_details','units']
    WHEN 'clients' THEN ARRAY['clients']
    ELSE ARRAY[]::text[] END)
$function$;

-- The district map's shapes (DistrictMapPicker, Settings → zones) come from this security-definer
-- function, which bypasses row security: it now answers only a geo.view holder (system owners pass
-- every check), and signed-in people may call it (until now only the service role could, so the map
-- drew nothing for anyone). Same body as before plus the check.
CREATE OR REPLACE FUNCTION public.wassell_city_district_shapes(p_city_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
 SET statement_timeout TO '15s'
AS $function$
  with member_cities as (
    select p_city_id::text as cid
    union
    select member_city_id::text from public.city_metro_groups where parent_city_id = p_city_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'district_id', b.district_record_id,
      'name',
        coalesce(d.data->>'display_name', d.data->>'name_ar', d.data->>'name_en')
        || case when d.data->>'city_lookup' <> p_city_id::text
                then ' — ' || coalesce(d.data->>'city_name_ar', d.data->>'city_name_en', '')
                else '' end,
      'name_en',
        coalesce(d.data->>'name_en', d.data->>'name_ar', d.data->>'display_name')
        || case when d.data->>'city_lookup' <> p_city_id::text
                then ' — ' || coalesce(d.data->>'city_name_en', d.data->>'city_name_ar', '')
                else '' end,
      'geojson', ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.0002), 5)::jsonb
    )
    order by coalesce(d.data->>'display_name', d.data->>'name_ar')
  ), '[]'::jsonb)
  from public.district_boundaries b
  join public.unified_records d on d.id = b.district_record_id
  where b.is_active
    and d.data->>'city_lookup' in (select cid from member_cities)
    and app_private.has('inventory', 'geo.view')
$function$;
REVOKE ALL ON FUNCTION public.wassell_city_district_shapes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wassell_city_district_shapes(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
