-- District picker shapes: keep the five-decimal display GeoJSON valid.
--
-- ST_AsGeoJSON(..., 5) rounds coordinates to five decimals, and PostGIS
-- documents that this rounding can turn a valid polygon invalid (rings that
-- touch or cross after rounding). The ordinary output is kept byte for byte
-- whenever its round trip parses as valid. Only when it does not is the
-- original simplified geometry snapped with ST_ReducePrecision to the same
-- 0.00001 grid, which PostGIS guarantees returns a valid geometry (it may
-- split a polygon), and that result is serialized at five decimals. The
-- already-rounded shape is never repaired.
--
-- Signature, return type, volatility, SECURITY DEFINER, search_path,
-- statement_timeout, membership, names, order and the geo.view check are
-- unchanged; CREATE OR REPLACE keeps the existing grants.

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
      'geojson', j.geojson::jsonb
    )
    order by coalesce(d.data->>'display_name', d.data->>'name_ar')
  ), '[]'::jsonb)
  from public.district_boundaries b
  join public.unified_records d on d.id = b.district_record_id
  cross join lateral (
    select ST_SimplifyPreserveTopology(b.geom, 0.0002) as g
  ) s
  cross join lateral (
    select ST_AsGeoJSON(s.g, 5) as txt
  ) o
  cross join lateral (
    select case
             when ST_IsValid(ST_GeomFromGeoJSON(o.txt)) then o.txt
             else ST_AsGeoJSON(ST_ReducePrecision(s.g, 0.00001), 5)
           end as geojson
  ) j
  where b.is_active
    and d.data->>'city_lookup' in (select cid from member_cities)
    and app_private.has('inventory', 'geo.view')
$function$;
