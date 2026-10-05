-- ============================================================================
-- branch-bootstrap-04.sql — functions
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
CREATE OR REPLACE FUNCTION public._cos_match_open_followup(p_client uuid)
 RETURNS TABLE(followup_id uuid, followup_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT f.id, COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type')
  FROM public.records f
  WHERE f.model_id = public._sales_followups_model_id()
    AND public._followup_client_id_of(f.data) = p_client::text
    AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') = 'whatsapp_follow_up'
  ORDER BY f.created_at DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_cos_match_open_followup"(p_client uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_cos_match_open_followup"(p_client uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._crs_match_open_followup(p_client uuid, p_call_time timestamp with time zone, p_rep uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- p_rep is accepted for signature stability but intentionally UNUSED: the
  -- caller cannot be resolved to a CRM user (see the migration header). Adding
  -- a rep filter here silently reduces matches to zero.
  SELECT f.id
  FROM public.records f
  WHERE f.model_id = public._sales_followups_model_id()
    AND public._followup_client_id_of(f.data) = p_client::text
    AND COALESCE(f.data->>'followup_status', 'open') IN ('open', 'in_progress')
    AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type')
        IS DISTINCT FROM 'whatsapp_follow_up'
  ORDER BY abs(extract(epoch FROM (
             COALESCE(public.try_timestamptz(f.data->>'scheduled_datetime'), p_call_time) - p_call_time
           ))) ASC,
           f.created_at ASC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_crs_match_open_followup"(p_client uuid, p_call_time timestamp with time zone, p_rep uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_crs_match_open_followup"(p_client uuid, p_call_time timestamp with time zone, p_rep uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._followup_client_id_of(d jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN d IS NULL THEN NULL
    WHEN jsonb_typeof(d->'client_id') = 'array' THEN nullif(d->'client_id'->>0, '')
    ELSE nullif(d->>'client_id', '')
  END;
$function$;
REVOKE ALL ON FUNCTION public."_followup_client_id_of"(d jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._followup_next_action_type(d jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE COALESCE(d->'followup_type'->>0, d->>'followup_type')
    WHEN 'whatsapp_follow_up'             THEN 'whatsapp'
    WHEN 'offer_follow_up'                THEN 'offer'
    WHEN 'financing_follow_up'            THEN 'financing'
    WHEN 'reservation_payment_follow_up'  THEN 'financing'
    WHEN 'ownership_transfer_follow_up'   THEN 'ownership'
    ELSE 'call'
  END;
$function$;
REVOKE ALL ON FUNCTION public."_followup_next_action_type"(d jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._freeze_chunk_jbo(pairs text[])
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE parts text[] := '{}'; i int := 1; n int := array_length(pairs,1);
BEGIN
  IF n IS NULL THEN RETURN 'jsonb_build_object()'; END IF;
  WHILE i <= n LOOP
    parts := array_append(parts, 'jsonb_build_object(' || array_to_string(pairs[i:LEAST(i+39,n)], ', ') || ')');
    i := i + 40;
  END LOOP;
  RETURN array_to_string(parts, ' || ');
END $function$;
REVOKE ALL ON FUNCTION public."_freeze_chunk_jbo"(pairs text[]) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._geo_clean_dissolve(g geometry, eps double precision, min_part_area double precision, min_hole_area double precision)
 RETURNS geometry
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE v_closed geometry; v_out geometry;
BEGIN
  IF g IS NULL OR ST_IsEmpty(g) THEN RETURN NULL; END IF;
  v_closed := ST_MakeValid(ST_Buffer(ST_Buffer(ST_MakeValid(g), eps), -eps));
  v_closed := ST_Multi(ST_CollectionExtract(v_closed, 3));
  WITH parts AS (SELECT (ST_Dump(v_closed)).geom AS p),
       big AS (SELECT p FROM parts WHERE ST_Area(p) >= min_part_area),
       rebuilt AS (
         SELECT ST_MakePolygon(ST_ExteriorRing(p),
                  coalesce((SELECT array_agg(r) FROM (
                    SELECT ST_InteriorRingN(p, i) AS r
                    FROM generate_series(1, ST_NumInteriorRings(p)) i
                    WHERE ST_Area(ST_MakePolygon(ST_InteriorRingN(p, i))) >= min_hole_area
                  ) keep_holes), ARRAY[]::geometry[])) AS p
         FROM big)
  SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Collect(p)), 3)) INTO v_out FROM rebuilt;
  IF v_out IS NULL OR ST_IsEmpty(v_out) THEN v_out := v_closed; END IF;
  IF v_out IS NULL OR ST_IsEmpty(v_out) THEN
    v_out := ST_Multi(ST_CollectionExtract(ST_MakeValid(g), 3));
  END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."_geo_clean_dissolve"(g geometry, eps double precision, min_part_area double precision, min_hole_area double precision) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._geo_district_from_data(p_data jsonb)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN (p_data->'location'->>'district') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN (p_data->'location'->>'district')::uuid
  END
$function$;
REVOKE ALL ON FUNCTION public."_geo_district_from_data"(p_data jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._geo_norm_admin_name(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT btrim(regexp_replace(
           regexp_replace(
             translate(lower(coalesce(p, '')), 'أإآىة', 'ااايه'),
             '[ًٌٍَُِّْـ]', '', 'g'),
           '^(اماره|منطقه|محافظه|مدينه)[[:space:]]+', '', 'i'))
$function$;
REVOKE ALL ON FUNCTION public."_geo_norm_admin_name"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._geo_norm_ar(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
 SELECT lower(trim(translate(regexp_replace(regexp_replace(coalesce(t,''),'^\s*حي\s+',''),'ـ','','g'),'أإآة','اااه')));
$function$;
REVOKE ALL ON FUNCTION public."_geo_norm_ar"(t text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._geo_point_from_data(p_data jsonb)
 RETURNS geometry
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN lat IS NOT NULL AND lng IS NOT NULL
         AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180
    THEN ST_SetSRID(ST_MakePoint(lng::double precision, lat::double precision), 4326)
  END
  FROM (
    SELECT public.try_numeric(p_data->>'latitude')  AS lat,
           public.try_numeric(p_data->>'longitude') AS lng
  ) c
$function$;
REVOKE ALL ON FUNCTION public."_geo_point_from_data"(p_data jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._iso_utc(p timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT to_char(p AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
$function$;
REVOKE ALL ON FUNCTION public."_iso_utc"(p timestamp with time zone) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._link_client_id_of(d jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN d IS NULL THEN NULL
    WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '')
    ELSE nullif(d->>'client_link', '')
  END;
$function$;
REVOKE ALL ON FUNCTION public."_link_client_id_of"(d jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._listing_mirror_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'market_listings' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_listing_mirror_model_id"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_listing_mirror_model_id"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._market_normalize_location(d jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN d ? 'location' AND jsonb_typeof(d->'location') = 'string'
      THEN jsonb_set(d, '{location}', coalesce(public.try_jsonb(d->>'location'), 'null'::jsonb))
    ELSE d
  END
$function$;
REVOKE ALL ON FUNCTION public."_market_normalize_location"(d jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._ml_reject_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'append-only table %.%: % is not permitted (raw evidence is immutable)',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END $function$;
REVOKE ALL ON FUNCTION public."_ml_reject_mutation"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._pp_fmt(n numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE WHEN n IS NULL THEN '0'
              WHEN n = trunc(n) THEN trunc(n)::bigint::text
              ELSE n::text END;
$function$;
REVOKE ALL ON FUNCTION public."_pp_fmt"(n numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._pub_country(p_code text, p_lang text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE upper(coalesce(p_code,''))
    WHEN 'SA' THEN CASE WHEN p_lang='en' THEN 'Saudi Arabia'          ELSE 'المملكة العربية السعودية' END
    WHEN 'AE' THEN CASE WHEN p_lang='en' THEN 'United Arab Emirates'  ELSE 'الإمارات العربية المتحدة' END
    WHEN 'KW' THEN CASE WHEN p_lang='en' THEN 'Kuwait'                ELSE 'الكويت' END
    WHEN 'QA' THEN CASE WHEN p_lang='en' THEN 'Qatar'                 ELSE 'قطر' END
    WHEN 'BH' THEN CASE WHEN p_lang='en' THEN 'Bahrain'               ELSE 'البحرين' END
    WHEN 'OM' THEN CASE WHEN p_lang='en' THEN 'Oman'                  ELSE 'عُمان' END
    WHEN 'EG' THEN CASE WHEN p_lang='en' THEN 'Egypt'                 ELSE 'مصر' END
    ELSE NULL
  END;
$function$;
REVOKE ALL ON FUNCTION public."_pub_country"(p_code text, p_lang text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._pub_effective_project_status(p_data jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
           WHEN x.raw = 'sold_out' AND x.avail > 0                              THEN 'available'
           WHEN x.raw IN ('available','available_on_map')
                AND x.units > 0 AND x.avail = 0
                AND (x.sold + x.reserved) >= x.units                            THEN 'sold_out'
           ELSE x.raw
         END
  FROM (SELECT NULLIF(btrim(p_data->>'project_status'),'')                    AS raw,
               COALESCE(public.try_numeric(p_data->>'available_units'), 0)     AS avail,
               COALESCE(public.try_numeric(p_data->>'sold_units'), 0)          AS sold,
               COALESCE(public.try_numeric(p_data->>'reserved_units'), 0)      AS reserved,
               COALESCE(public.try_numeric(p_data->>'unit_count'), 0)          AS units) x
$function$;
REVOKE ALL ON FUNCTION public."_pub_effective_project_status"(p_data jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._pub_geo(p_location jsonb, p_lang text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_did text := NULLIF(p_location->>'district','');
  v_cid text := NULLIF(p_location->>'city','');
  v_rid text := NULLIF(p_location->>'region','');
  v_district text; v_city text; v_region text; v_code text;
  r record;
BEGIN
  IF v_did IS NOT NULL AND to_regclass('public.districts') IS NOT NULL THEN
    SELECT name_ar,name_en,city_name_ar,city_name_en,region_name_ar,region_name_en,country_code
      INTO r FROM public.districts WHERE id::text = v_did LIMIT 1;
    IF FOUND THEN
      v_district := CASE WHEN p_lang='en' THEN COALESCE(NULLIF(r.name_en,''),r.name_ar) ELSE COALESCE(NULLIF(r.name_ar,''),r.name_en) END;
      v_city     := CASE WHEN p_lang='en' THEN COALESCE(NULLIF(r.city_name_en,''),r.city_name_ar) ELSE COALESCE(NULLIF(r.city_name_ar,''),r.city_name_en) END;
      v_region   := CASE WHEN p_lang='en' THEN COALESCE(NULLIF(r.region_name_en,''),r.region_name_ar) ELSE COALESCE(NULLIF(r.region_name_ar,''),r.region_name_en) END;
      v_code     := r.country_code;
    END IF;
  END IF;

  IF v_city IS NULL AND v_cid IS NOT NULL AND to_regclass('public.cities') IS NOT NULL THEN
    SELECT name_ar,name_en,region_name_ar,region_name_en,country_code INTO r
      FROM public.cities WHERE id::text = v_cid LIMIT 1;
    IF FOUND THEN
      v_city := CASE WHEN p_lang='en' THEN COALESCE(NULLIF(r.name_en,''),r.name_ar) ELSE COALESCE(NULLIF(r.name_ar,''),r.name_en) END;
      v_region := COALESCE(v_region, CASE WHEN p_lang='en' THEN NULLIF(r.region_name_en,'') ELSE NULLIF(r.region_name_ar,'') END);
      v_code := COALESCE(v_code, r.country_code);
    END IF;
  END IF;

  IF v_region IS NULL AND v_rid IS NOT NULL AND to_regclass('public.regions') IS NOT NULL THEN
    SELECT name_ar,name_en,country_code INTO r
      FROM public.regions WHERE id::text = v_rid LIMIT 1;
    IF FOUND THEN
      v_region := CASE WHEN p_lang='en' THEN COALESCE(NULLIF(r.name_en,''),r.name_ar) ELSE COALESCE(NULLIF(r.name_ar,''),r.name_en) END;
      v_code := COALESCE(v_code, r.country_code);
    END IF;
  END IF;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'district', v_district,
    'city', v_city,
    'region', v_region,
    'country_code', v_code,
    'country', public._pub_country(v_code, p_lang)
  ));
END;
$function$;
REVOKE ALL ON FUNCTION public."_pub_geo"(p_location jsonb, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_pub_geo"(p_location jsonb, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._pub_localized_text(p_entity uuid, p_field text, p_lang text, p_src text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_variant text;
  v_is_ar boolean := p_src ~ '[؀-ۿ]';
BEGIN
  IF to_regclass('public.translation_variants') IS NOT NULL THEN
    SELECT v.display_text INTO v_variant
    FROM public.translation_variants v
    JOIN public.translation_units u USING (resource_kind, entity_id, field_path)
    WHERE v.resource_kind='record' AND v.entity_id=p_entity AND v.field_path=p_field
      AND v.lang=p_lang AND v.role='target' AND v.state IN ('translated','approved')
      AND v.generation = u.generation
    LIMIT 1;
  END IF;
  IF v_variant IS NOT NULL AND btrim(v_variant) <> '' THEN
    RETURN v_variant;
  END IF;
  IF (p_lang='ar' AND v_is_ar) OR (p_lang='en' AND NOT v_is_ar) THEN
    RETURN p_src;
  END IF;
  RETURN p_src;
END;
$function$;
REVOKE ALL ON FUNCTION public."_pub_localized_text"(p_entity uuid, p_field text, p_lang text, p_src text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_pub_localized_text"(p_entity uuid, p_field text, p_lang text, p_src text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._pub_model_id(p_name text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = p_name LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_pub_model_id"(p_name text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_pub_model_id"(p_name text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._pub_opt(p_model text, p_field text, p_value text, p_lang text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_opt jsonb;
BEGIN
  IF p_value IS NULL OR btrim(p_value)='' THEN RETURN NULL; END IF;
  SELECT o INTO v_opt
  FROM public.models m,
       jsonb_array_elements(m.schema->'sections') s,
       jsonb_array_elements(s->'fields') f,
       jsonb_array_elements(COALESCE(f->'options','[]'::jsonb)) o
  WHERE m.name = p_model AND f->>'name' = p_field AND o->>'value' = p_value
  LIMIT 1;
  IF v_opt IS NULL THEN
    RETURN jsonb_build_object('value', p_value, 'label', p_value, 'color', NULL);
  END IF;
  RETURN jsonb_build_object(
    'value', p_value,
    'label', COALESCE(NULLIF(v_opt->>(CASE WHEN p_lang='en' THEN 'label_en' ELSE 'label_ar' END),''),
                      v_opt->>'label_en', v_opt->>'label_ar', p_value),
    'color', v_opt->>'color'
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."_pub_opt"(p_model text, p_field text, p_value text, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_pub_opt"(p_model text, p_field text, p_value text, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._pub_opt_labels(p_model text, p_field text, p_values jsonb, p_lang text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH vals AS (
    SELECT DISTINCT ON (val) val, ord FROM (
      SELECT value AS val, ordinality AS ord
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p_values)='array' THEN p_values
             WHEN p_values IS NULL OR p_values='null'::jsonb THEN '[]'::jsonb
             ELSE jsonb_build_array(p_values) END
      ) WITH ORDINALITY
      WHERE btrim(value) <> ''
    ) q ORDER BY val, ord
  )
  SELECT COALESCE(jsonb_agg((public._pub_opt(p_model,p_field,val,p_lang))->>'label' ORDER BY ord), '[]'::jsonb)
  FROM vals;
$function$;
REVOKE ALL ON FUNCTION public."_pub_opt_labels"(p_model text, p_field text, p_values jsonb, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_pub_opt_labels"(p_model text, p_field text, p_values jsonb, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._pub_range(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p IS NULL OR p='null'::jsonb THEN NULL
    WHEN (p->>'min') IS NULL AND (p->>'max') IS NULL THEN NULL
    ELSE jsonb_build_object('min', p->'min', 'max', p->'max')
  END;
$function$;
REVOKE ALL ON FUNCTION public."_pub_range"(p jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._pub_try_uuid(p text)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN p::uuid ELSE NULL END;
$function$;
REVOKE ALL ON FUNCTION public."_pub_try_uuid"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._rollup_project_id_of(d jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN d IS NULL THEN NULL
    WHEN jsonb_typeof(d->'project_id') = 'array' THEN nullif(d->'project_id'->>0, '')
    ELSE nullif(d->>'project_id', '')
  END;
$function$;
REVOKE ALL ON FUNCTION public."_rollup_project_id_of"(d jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._rollup_range(a numeric, b numeric)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE WHEN a IS NULL AND b IS NULL THEN 'null'::jsonb
              ELSE jsonb_build_object('min', a, 'max', b) END;
$function$;
REVOKE ALL ON FUNCTION public."_rollup_range"(a numeric, b numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._rollup_status_is(v text, kind text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  WITH s AS (SELECT lower(btrim(coalesce(v, ''))) AS x),
       n AS (
         SELECT unnest(CASE kind
           WHEN 'available' THEN ARRAY['available','متاح','متاحة']
           WHEN 'reserved'  THEN ARRAY['reserved','محجوز','محجوزة']
           WHEN 'sold'      THEN ARRAY['sold','مباع','مباعة','مبيع']
           ELSE ARRAY[]::text[] END) AS ndl
       )
  SELECT EXISTS (
    SELECT 1 FROM s, n
    WHERE s.x <> '' AND (s.x = n.ndl OR position(n.ndl IN s.x) > 0)
  );
$function$;
REVOKE ALL ON FUNCTION public."_rollup_status_is"(v text, kind text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._rollups_all_projects_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'all_projects' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_rollups_all_projects_model_id"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_rollups_all_projects_model_id"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._rollups_units_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'units' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_rollups_units_model_id"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_rollups_units_model_id"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._sales_clients_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'clients' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_sales_clients_model_id"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_sales_clients_model_id"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._sales_followups_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'followups' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_sales_followups_model_id"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_sales_followups_model_id"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._sales_phone_calls_model_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public.models WHERE name = 'phone_calls' LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."_sales_phone_calls_model_id"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_sales_phone_calls_model_id"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._sync_geo_point()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_projects_model uuid;
  v_listings_model uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.project_points WHERE record_id = OLD.id;
    DELETE FROM public.listing_points WHERE record_id = OLD.id;
    RETURN OLD;
  END IF;
  SELECT id INTO v_projects_model FROM public.models WHERE name = 'all_projects' LIMIT 1;
  SELECT id INTO v_listings_model FROM public.models WHERE name = 'market_listings' LIMIT 1;
  IF NEW.model_id = v_projects_model THEN
    INSERT INTO public.project_points (record_id, geom, district_id, is_active, updated_at)
    VALUES (NEW.id, public._geo_point_from_data(NEW.data), public._geo_district_from_data(NEW.data),
            coalesce((NEW.data->>'is_active')::boolean, true), now())
    ON CONFLICT (record_id) DO UPDATE
      SET geom = EXCLUDED.geom, district_id = EXCLUDED.district_id,
          is_active = EXCLUDED.is_active, updated_at = now();
  ELSIF NEW.model_id = v_listings_model THEN
    INSERT INTO public.listing_points (record_id, geom, district_id, is_active, updated_at,
                                       price, bedrooms, type_text, unit_age, area)
    VALUES (NEW.id, public._geo_point_from_data(NEW.data), public._geo_district_from_data(NEW.data),
            coalesce((NEW.data->>'is_active')::boolean, true), now(),
            public.try_numeric(NEW.data->>'price'),
            public.try_numeric(NEW.data->>'bedrooms'),
            trim(concat_ws(' ', NEW.data->>'property_type', NEW.data->>'listing_type', NEW.data->>'category')),
            public.wassell_parse_unit_age(NEW.data->>'age'),
            public.try_numeric(NEW.data->>'area'))
    ON CONFLICT (record_id) DO UPDATE
      SET geom = EXCLUDED.geom, district_id = EXCLUDED.district_id,
          is_active = EXCLUDED.is_active, updated_at = now(),
          price = EXCLUDED.price, bedrooms = EXCLUDED.bedrooms,
          type_text = EXCLUDED.type_text, unit_age = EXCLUDED.unit_age,
          area = EXCLUDED.area;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."_sync_geo_point"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_sync_geo_point"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._sync_listing_point_frozen()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_loc      jsonb;
  v_district uuid;
  v_geom     geometry;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.listing_points WHERE record_id = OLD.id;
    RETURN OLD;
  END IF;

  v_loc := public.try_jsonb(NEW.location);
  v_district := CASE
    WHEN (v_loc->>'district') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (v_loc->>'district')::uuid
  END;
  v_geom := CASE
    WHEN NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL
         AND NEW.latitude BETWEEN -90 AND 90 AND NEW.longitude BETWEEN -180 AND 180
      THEN ST_SetSRID(ST_MakePoint(NEW.longitude::double precision, NEW.latitude::double precision), 4326)
  END;

  INSERT INTO public.listing_points (record_id, geom, district_id, is_active, updated_at,
                                     price, bedrooms, type_text, unit_age, area)
  VALUES (NEW.id, v_geom, v_district, coalesce(NEW.is_active, true), now(),
          NEW.price, NEW.bedrooms,
          trim(concat_ws(' ', NEW.property_type, NEW.listing_type, NEW.category)),
          public.wassell_parse_unit_age(NEW.age), NEW.area)
  ON CONFLICT (record_id) DO UPDATE
    SET geom = EXCLUDED.geom, district_id = EXCLUDED.district_id,
        is_active = EXCLUDED.is_active, updated_at = now(),
        price = EXCLUDED.price, bedrooms = EXCLUDED.bedrooms,
        type_text = EXCLUDED.type_text, unit_age = EXCLUDED.unit_age,
        area = EXCLUDED.area;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."_sync_listing_point_frozen"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_sync_listing_point_frozen"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._touch_client(p_cid text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_uuid uuid;
BEGIN
  IF p_cid IS NULL THEN RETURN; END IF;
  BEGIN
    v_uuid := p_cid::uuid;
  EXCEPTION WHEN others THEN
    RETURN;
  END;
  UPDATE public.records r
  SET data = data
  WHERE r.id = v_uuid
    AND r.model_id = public._sales_clients_model_id()
    AND (r.data || public.recalc_client_derived_data(r.id, r.data->>'client_stage')) IS DISTINCT FROM r.data;
END;
$function$;
REVOKE ALL ON FUNCTION public."_touch_client"(p_cid text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_touch_client"(p_cid text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._touch_project(p_pid text, p_proj uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_uuid uuid;
BEGIN
  BEGIN v_uuid := p_pid::uuid; EXCEPTION WHEN others THEN RETURN; END;
  UPDATE public.records SET data = data WHERE id = v_uuid AND model_id = p_proj;
END;
$function$;
REVOKE ALL ON FUNCTION public."_touch_project"(p_pid text, p_proj uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."_touch_project"(p_pid text, p_proj uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public._wassell_longest_line(p geometry)
 RETURNS geometry
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT d.geom FROM (
    SELECT (ST_Dump(ST_CollectionExtract(ST_LineMerge(p), 2))).geom
  ) d ORDER BY ST_Length(d.geom) DESC LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public."_wassell_longest_line"(p geometry) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.add_field_option(p_model_name text, p_field_name text, p_value text, p_label_ar text DEFAULT NULL::text, p_label_en text DEFAULT NULL::text, p_color text DEFAULT '#C09B5F'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE sch jsonb; new_secs jsonb; sec jsonb; lock_key bigint;
BEGIN
  lock_key := ('x'||substr(md5(p_model_name),1,15))::bit(60)::bigint;
  PERFORM pg_advisory_xact_lock(lock_key);          -- serialize concurrent adds per model
  SELECT schema INTO sch FROM models WHERE name=p_model_name;
  IF sch IS NULL THEN RAISE EXCEPTION 'model % not found', p_model_name; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(sch->'sections') s,
                    jsonb_array_elements(s->'fields') f,
                    jsonb_array_elements(f->'options') o
             WHERE f->>'name'=p_field_name AND o->>'value'=p_value) THEN
    RETURN false;                                   -- already exists → no-op
  END IF;
  new_secs := '[]'::jsonb;
  FOR sec IN SELECT * FROM jsonb_array_elements(sch->'sections') LOOP
    sec := jsonb_set(sec,'{fields}',(SELECT jsonb_agg(
      CASE WHEN f->>'name'=p_field_name
        THEN jsonb_set(f,'{options}', COALESCE(f->'options','[]'::jsonb) || jsonb_build_object(
               'id', gen_random_uuid()::text, 'value', p_value,
               'label_ar', COALESCE(p_label_ar,p_value), 'label_en', COALESCE(p_label_en,p_value),
               'color', p_color))
        ELSE f END)
      FROM jsonb_array_elements(sec->'fields') f));
    new_secs := new_secs || sec;
  END LOOP;
  UPDATE models SET schema=jsonb_set(sch,'{sections}',new_secs) WHERE name=p_model_name;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."add_field_option"(p_model_name text, p_field_name text, p_value text, p_label_ar text, p_label_en text, p_color text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."add_field_option"(p_model_name text, p_field_name text, p_value text, p_label_ar text, p_label_en text, p_color text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_account_upsert(p_provider text, p_label text, p_id uuid DEFAULT NULL::uuid, p_threshold numeric DEFAULT NULL::numeric, p_notes text DEFAULT NULL::text, p_is_active boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_account_upsert: admin only' USING ERRCODE = 'WS403';
  END IF;
  IF coalesce(btrim(p_provider), '') = '' OR coalesce(btrim(p_label), '') = '' THEN
    RAISE EXCEPTION 'ai_account_upsert: provider and label are required' USING ERRCODE = 'WS400';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.ai_provider_accounts (provider, label, low_balance_threshold, notes, is_active, created_by)
    VALUES (btrim(p_provider), btrim(p_label), p_threshold, p_notes, p_is_active, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ai_provider_accounts
       SET provider = btrim(p_provider),
           label = btrim(p_label),
           low_balance_threshold = p_threshold,
           notes = p_notes,
           is_active = p_is_active,
           updated_at = now()
     WHERE id = p_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'ai_account_upsert: account % not found', p_id USING ERRCODE = 'WS404';
    END IF;
  END IF;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_account_upsert"(p_provider text, p_label text, p_id uuid, p_threshold numeric, p_notes text, p_is_active boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_account_upsert"(p_provider text, p_label text, p_id uuid, p_threshold numeric, p_notes text, p_is_active boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_actions_expire()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.ai_actions a
     SET status = 'expired', error = 'the follow-up is no longer open and unsent', updated_at = now()
    FROM public.records r
   WHERE a.status = 'pending' AND a.kind = 'followup_message' AND r.id = a.followup_id
     AND NOT (COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') = 'open'
              AND COALESCE(r.data->>'whatsapp_state', '') = ''
              AND COALESCE(r.data->>'sent_at', '') = '');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_actions_expire"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_actions_expire"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_balance_alerts_evaluate()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_cfg public.ai_alert_settings%ROWTYPE; v_row record; v_state public.ai_balance_alert_state%ROWTYPE;
  v_body text; v_job uuid; v_sent jsonb := '[]'::jsonb; v_cleared jsonb := '[]'::jsonb;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_balance_alerts_evaluate: admin only' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO v_cfg FROM public.ai_alert_settings WHERE id;
  FOR v_row IN
    SELECT provider, label, billing_mode, vendor_value_usd, verdict, low_balance_threshold, spend_alert_threshold, needs_alert
    FROM public.v_ai_balance_reconciliation
  LOOP
    INSERT INTO public.ai_balance_alert_state (provider) VALUES (v_row.provider) ON CONFLICT (provider) DO NOTHING;
    SELECT * INTO v_state FROM public.ai_balance_alert_state WHERE provider = v_row.provider FOR UPDATE;
    IF v_row.needs_alert AND NOT v_state.in_alert THEN
      v_body := CASE v_row.billing_mode
        WHEN 'prepaid' THEN format(E'⚠️ Low AI credit: %s\nBalance $%s is below your $%s alert.\nTop up before it runs out - when it hits zero, features that use it stop.',
               coalesce(v_row.label, v_row.provider), to_char(v_row.vendor_value_usd,'FM999990.00'), to_char(v_row.low_balance_threshold,'FM999990.00'))
        ELSE format(E'⚠️ AI spend alert: %s\nThis billing cycle is at $%s, past your $%s alert.\nThis provider bills after use, so the cost keeps rising while work runs.',
               coalesce(v_row.label, v_row.provider), to_char(v_row.vendor_value_usd,'FM999990.00'), to_char(v_row.spend_alert_threshold,'FM999990.00'))
      END;
      v_job := NULL;
      IF v_cfg.enabled AND coalesce(v_cfg.whatsapp_to,'') <> '' THEN
        v_job := public.scheduled_whatsapp_enqueue(v_cfg.whatsapp_device, v_cfg.whatsapp_to || '@c.us', v_cfg.whatsapp_to,
                   v_body, '[]'::jsonb, 'ai-balance-alert:' || v_row.provider, now(), NULL);
      END IF;
      UPDATE public.ai_balance_alert_state
         SET in_alert = true, alert_kind = CASE v_row.billing_mode WHEN 'prepaid' THEN 'low_balance' ELSE 'over_budget' END,
             alerted_at = now(), alert_value = v_row.vendor_value_usd, resolved_at = NULL, job_id = v_job
       WHERE provider = v_row.provider;
      v_sent := v_sent || jsonb_build_object('provider', v_row.provider, 'value', v_row.vendor_value_usd, 'job_id', v_job, 'delivered', v_job IS NOT NULL);
    ELSIF NOT coalesce(v_row.needs_alert, false) AND v_state.in_alert AND v_row.vendor_value_usd IS NOT NULL THEN
      UPDATE public.ai_balance_alert_state SET in_alert = false, resolved_at = now() WHERE provider = v_row.provider;
      v_cleared := v_cleared || to_jsonb(v_row.provider);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('sent', v_sent, 'cleared', v_cleared, 'recipient_configured', coalesce(v_cfg.whatsapp_to,'') <> '');
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_balance_alerts_evaluate"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_balance_alerts_evaluate"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_balance_probe_add(p_provider text, p_source text, p_status text, p_balance numeric DEFAULT NULL::numeric, p_currency text DEFAULT 'USD'::text, p_raw jsonb DEFAULT NULL::jsonb, p_error text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_balance_probe_add: admin only' USING ERRCODE = 'WS403';
  END IF;

  IF p_status = 'ok' AND p_balance IS NULL THEN
    RAISE EXCEPTION 'ai_balance_probe_add: status=ok requires a balance' USING ERRCODE = 'WS400';
  END IF;

  INSERT INTO public.ai_provider_balance_probes
    (provider, source, status, balance_usd, currency, raw, error)
  VALUES
    (p_provider, p_source, p_status, p_balance,
     COALESCE(NULLIF(p_currency, ''), 'USD'), p_raw, p_error)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_balance_probe_add"(p_provider text, p_source text, p_status text, p_balance numeric, p_currency text, p_raw jsonb, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_balance_probe_add"(p_provider text, p_source text, p_status text, p_balance numeric, p_currency text, p_raw jsonb, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_balance_probe_try_claim(p_worker text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_bucket timestamptz;
  v_rows   integer;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_balance_probe_try_claim: admin only' USING ERRCODE = 'WS403';
  END IF;

  -- Explicit UTC on both sides of the AT TIME ZONE pair: derive the wall
  -- clock in UTC, then re-interpret it AS UTC. Never depend on the session
  -- TimeZone -- two machines in different zones must agree on the bucket.
  v_bucket := date_trunc('hour', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc';

  INSERT INTO public.ai_balance_probe_runs (hour_bucket, claimed_by)
  VALUES (v_bucket, p_worker)
  ON CONFLICT (hour_bucket) DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_balance_probe_try_claim"(p_worker text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_balance_probe_try_claim"(p_worker text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_chat_review_submit(p_id uuid, p_rating integer, p_note text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_me uuid := public.wassell_app_user_id(auth.uid());
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000'; END IF;
  IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'rating must be 1–5' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ai_chat_reviews
     SET status = 'done', rating = p_rating, note = NULLIF(btrim(p_note), ''),
         reviewed_by = v_me, reviewed_at = now()
   WHERE id = p_id
     AND (reviewer_user_id = v_me OR public.wassell_is_admin(auth.uid()));
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_chat_review_submit"(p_id uuid, p_rating integer, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_chat_review_submit"(p_id uuid, p_rating integer, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_credit_add(p_account_id uuid, p_amount_usd numeric, p_kind text DEFAULT 'topup'::text, p_effective_at timestamp with time zone DEFAULT now(), p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_credit_add: admin only' USING ERRCODE = 'WS403';
  END IF;
  IF p_amount_usd IS NULL OR p_amount_usd = 0 THEN
    RAISE EXCEPTION 'ai_credit_add: amount must be non-zero' USING ERRCODE = 'WS400';
  END IF;

  INSERT INTO public.ai_credit_entries (account_id, kind, amount_usd, effective_at, note, created_by)
  VALUES (p_account_id, p_kind, p_amount_usd, coalesce(p_effective_at, now()), p_note, auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_credit_add"(p_account_id uuid, p_amount_usd numeric, p_kind text, p_effective_at timestamp with time zone, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_credit_add"(p_account_id uuid, p_amount_usd numeric, p_kind text, p_effective_at timestamp with time zone, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_credit_delete(p_entry_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  n integer;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_credit_delete: admin only' USING ERRCODE = 'WS403';
  END IF;
  DELETE FROM public.ai_credit_entries WHERE id = p_entry_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_credit_delete"(p_entry_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_credit_delete"(p_entry_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_followup_arm(p_followup uuid, p_sent_at timestamp with time zone, p_action uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model uuid;
  v_first timestamptz;
  v_attempt int;
  v_deadline timestamptz;
  v_n int;
BEGIN
  SELECT id INTO v_model FROM public.models WHERE name = 'followups' LIMIT 1;
  IF v_model IS NULL THEN RETURN false; END IF;

  SELECT COALESCE(public.try_timestamptz(NULLIF(data->>'first_whatsapp_sent_at', '')), p_sent_at),
         COALESCE(NULLIF(data->>'whatsapp_attempt_number', '')::int, 1)
    INTO v_first, v_attempt
    FROM public.records WHERE id = p_followup AND model_id = v_model;
  IF NOT FOUND THEN RETURN false; END IF;

  v_deadline := CASE WHEN v_attempt >= 2
                     THEN GREATEST(v_first + interval '5 days', p_sent_at + interval '48 hours')
                     ELSE p_sent_at + interval '24 hours' END;

  UPDATE public.records
     SET data = (data - 'fired_at' - 'client_messaged_at')
       || jsonb_build_object(
            'whatsapp_state',          'message_sent_waiting_response',
            'followup_status',         'in_progress',
            'sent_at',                 to_char(p_sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'first_whatsapp_sent_at',  to_char(v_first AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'whatsapp_attempt_number', v_attempt,
            'scheduled_datetime',      to_char(v_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'source_followup_id',      p_followup::text,
            'agent_followup_action_id', p_action::text)
   WHERE id = p_followup
     AND model_id = v_model
     AND COALESCE(NULLIF(data->>'followup_status', ''), 'open') = 'open'
     AND COALESCE(data->>'whatsapp_state', '') = ''
     AND COALESCE(data->>'sent_at', '') = '';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_followup_arm"(p_followup uuid, p_sent_at timestamp with time zone, p_action uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_followup_arm"(p_followup uuid, p_sent_at timestamp with time zone, p_action uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_followup_candidates(p_limit integer DEFAULT 10, p_campaign boolean DEFAULT NULL::boolean)
 RETURNS TABLE(followup_id uuid, client_id uuid, chat_wid text, chat_record_id uuid, attempt integer, due_at timestamp with time zone, campaign text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$

  WITH m AS (

    SELECT (SELECT id FROM public.models WHERE name = 'followups' LIMIT 1) AS followups,

           (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1)     AS chats

  ), f AS (

    SELECT r.id,

           (r.data->>'client_id')::uuid AS client_id,

           COALESCE(NULLIF(r.data->>'whatsapp_attempt_number', '')::int, 1) AS attempt,

           public.try_timestamptz(r.data->>'scheduled_datetime') AS due,

           NULLIF(r.data->>'campaign_message', '') AS campaign

      FROM public.records r, m

     WHERE r.model_id = m.followups

       AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') = 'open'

       AND COALESCE(r.data->>'whatsapp_state', '') = ''

       AND COALESCE(r.data->>'sent_at', '') = ''

       AND ( (jsonb_typeof(r.data->'followup_type') = 'array'  AND r.data->'followup_type' ? 'whatsapp_follow_up')

          OR (jsonb_typeof(r.data->'followup_type') = 'string' AND r.data->>'followup_type' = 'whatsapp_follow_up') )

       AND r.data->>'client_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'

       AND public.try_timestamptz(r.data->>'scheduled_datetime') <= now()

       AND (p_campaign IS NULL

            OR (p_campaign AND COALESCE(r.data->>'campaign_message', '') <> '')

            OR (NOT p_campaign AND COALESCE(r.data->>'campaign_message', '') = ''))

  )

  SELECT f.id, f.client_id, ch.wid, ch.id, f.attempt, f.due, f.campaign

    FROM f

    CROSS JOIN m

    JOIN public.records cl ON cl.id = f.client_id

    JOIN LATERAL (

      SELECT c.id, c.data->>'wid' AS wid, c.data AS cdata

        FROM public.records c

       WHERE c.model_id = m.chats AND c.data->>'client_link' = f.client_id::text AND COALESCE(c.data->>'wid', '') <> ''

       ORDER BY c.updated_at DESC

       LIMIT 1

    ) ch ON true

   WHERE COALESCE(cl.data->>'client_stage', '') NOT IN ('خاسر', 'مغلق ناجح', 'غير مؤهل', 'يريد إيجار')

     AND COALESCE(ch.cdata->>'ai_paused', 'false') <> 'true'

     AND NOT EXISTS (SELECT 1 FROM public.ai_actions a

                      WHERE a.kind = 'followup_message' AND a.followup_id = f.id AND a.round_key = f.attempt::text)

     AND EXISTS (SELECT 1 FROM public.chat_messages mi WHERE mi.chat_wid = ch.wid AND mi.flow = 'in')

     AND (f.campaign IS NOT NULL OR

          (SELECT ml.flow FROM public.chat_messages ml

            WHERE ml.chat_wid = ch.wid AND ml.kind NOT IN ('reaction', 'call_log', 'e2e_notification', 'notification', 'notification_template', 'revoked')

            ORDER BY ml.date DESC LIMIT 1) IS DISTINCT FROM 'in')

     AND NOT EXISTS (SELECT 1 FROM public.chat_messages mr WHERE mr.chat_wid = ch.wid AND mr.date > now() - interval '2 hours')

     AND (f.campaign IS NOT NULL OR NOT EXISTS (

       SELECT 1 FROM public.records t

        WHERE t.model_id = m.followups

          AND t.data->>'client_id' = f.client_id::text

          AND COALESCE(NULLIF(t.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')

          AND ( t.data->'followup_type' ?| ARRAY['appointment_booking_call', 'no_show_recovery_call']

             OR t.data->>'followup_type' IN ('appointment_booking_call', 'no_show_recovery_call') )))

     -- A campaign lead whose day has not come yet gets NO ordinary follow-up:

     -- their campaign message is their next message (operator, 2026-10-05).

     AND (f.campaign IS NOT NULL OR NOT EXISTS (

       SELECT 1 FROM public.sales_campaign_leads l

        WHERE l.client_id = f.client_id AND l.status = 'planned'))

   ORDER BY (f.campaign IS NOT NULL) DESC, f.due ASC

   LIMIT GREATEST(1, LEAST(p_limit, 50));

$function$;
REVOKE ALL ON FUNCTION public."ai_followup_candidates"(p_limit integer, p_campaign boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_followup_candidates"(p_limit integer, p_campaign boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_notification_mark_read(p_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_n   integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  UPDATE public.ai_notifications
     SET read_at = now(), read_by = v_uid
   WHERE read_at IS NULL
     AND (p_id IS NULL OR id = p_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."ai_notification_mark_read"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_notification_mark_read"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_price_for(p_provider text, p_model text, p_at timestamp with time zone DEFAULT now())
 RETURNS ai_price_book
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT *
  FROM public.ai_price_book b
  WHERE b.provider = p_provider
    AND b.effective_from <= p_at
    AND (b.model = p_model OR p_model LIKE b.model || '%')
  ORDER BY (b.model = p_model) DESC, length(b.model) DESC, b.effective_from DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."ai_price_for"(p_provider text, p_model text, p_at timestamp with time zone) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.ai_price_set(p_provider text, p_model text, p_input_per_m numeric DEFAULT NULL::numeric, p_output_per_m numeric DEFAULT NULL::numeric, p_cache_read_per_m numeric DEFAULT NULL::numeric, p_cache_write_per_m numeric DEFAULT NULL::numeric, p_unit_price numeric DEFAULT NULL::numeric, p_unit_kind text DEFAULT NULL::text, p_source text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  repriced integer;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_price_set: admin only' USING ERRCODE = 'WS403';
  END IF;

  INSERT INTO public.ai_price_book AS b (
    provider, model, input_per_m, output_per_m, cache_read_per_m,
    cache_write_per_m, unit_price, unit_kind, effective_from, source,
    updated_at, updated_by
  )
  VALUES (
    p_provider, p_model, p_input_per_m, p_output_per_m, p_cache_read_per_m,
    p_cache_write_per_m, p_unit_price, p_unit_kind, '-infinity'::timestamptz,
    p_source, now(), auth.uid()
  )
  ON CONFLICT (provider, model, effective_from) DO UPDATE SET
    input_per_m       = EXCLUDED.input_per_m,
    output_per_m      = EXCLUDED.output_per_m,
    cache_read_per_m  = EXCLUDED.cache_read_per_m,
    cache_write_per_m = EXCLUDED.cache_write_per_m,
    unit_price        = EXCLUDED.unit_price,
    unit_kind         = EXCLUDED.unit_kind,
    source            = COALESCE(EXCLUDED.source, b.source),
    updated_at        = now(),
    updated_by        = auth.uid();

  repriced := public.ai_usage_recost('-infinity'::timestamptz, 'infinity'::timestamptz, p_provider);
  RETURN repriced;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_price_set"(p_provider text, p_model text, p_input_per_m numeric, p_output_per_m numeric, p_cache_read_per_m numeric, p_cache_write_per_m numeric, p_unit_price numeric, p_unit_kind text, p_source text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_price_set"(p_provider text, p_model text, p_input_per_m numeric, p_output_per_m numeric, p_cache_read_per_m numeric, p_cache_write_per_m numeric, p_unit_price numeric, p_unit_kind text, p_source text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_review_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s         public.sales_call_campaign_settings%ROWTYPE;
  v_today   date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_from    timestamptz;
  v_to      timestamptz := now();
  v_rev     uuid;
  v_chats   uuid := (SELECT id FROM public.models WHERE name = 'chats' LIMIT 1);
  v_n       int;
BEGIN
  SELECT * INTO s FROM public.sales_call_campaign_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND OR NOT s.review_enabled THEN RETURN jsonb_build_object('skipped', 'disabled'); END IF;
  IF NOT (extract(dow FROM v_today)::int = ANY (s.working_days)) THEN RETURN jsonb_build_object('skipped', 'not_a_working_day'); END IF;
  IF (now() AT TIME ZONE 'Asia/Riyadh')::time < s.morning_from THEN RETURN jsonb_build_object('skipped', 'before_morning'); END IF;
  IF s.last_review_run = v_today THEN RETURN jsonb_build_object('skipped', 'already_ran_today'); END IF;

  v_rev  := COALESCE(CASE WHEN s.enabled THEN s.agent_user_id END, public.wassell_default_sales_rep());
  v_from := COALESCE(s.last_review_window_end, now() - interval '24 hours');

  INSERT INTO public.ai_chat_reviews
    (review_day, chat_wid, chat_record_id, client_id, reviewer_user_id, window_start, window_end, ai_messages, last_ai_at)
  SELECT v_today, m.chat_wid, ch.id,
         CASE WHEN ch.data->>'client_link' ~* '^[0-9a-f-]{36}$' THEN (ch.data->>'client_link')::uuid END,
         v_rev, v_from, v_to, count(*), max(m.date)
    FROM public.chat_messages m
    JOIN LATERAL (
      SELECT c.id, c.data FROM public.records c
       WHERE c.model_id = v_chats AND c.data->>'wid' = m.chat_wid
       ORDER BY c.updated_at DESC LIMIT 1
    ) ch ON true
   WHERE m.flow = 'out' AND m.send_source = 'ai'
     AND m.date >= v_from AND m.date < v_to
     -- Client chats only (the agent answers clients only).
     AND COALESCE(ch.data->>'client_link', '') <> ''
   GROUP BY m.chat_wid, ch.id, ch.data
  ON CONFLICT (review_day, chat_wid) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  UPDATE public.sales_call_campaign_settings
     SET last_review_run = v_today, last_review_window_end = v_to, updated_at = now()
   WHERE id = 1;
  RETURN jsonb_build_object('day', v_today, 'chats', v_n, 'from', v_from, 'to', v_to, 'reviewer', v_rev);
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_review_tick"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_review_tick"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_send_next_slot(p_old_lead boolean DEFAULT false)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s       public.sales_call_campaign_settings%ROWTYPE;
  v_gap   interval;
  v_slot  timestamptz;
  v_local timestamp;
  v_day   date;
BEGIN
  SELECT * INTO s FROM public.sales_call_campaign_settings WHERE id = 1 FOR UPDATE;
  v_gap  := make_interval(secs => s.send_gap_min_s + floor(random() * (s.send_gap_max_s - s.send_gap_min_s + 1)));
  v_slot := CASE WHEN s.last_send_slot IS NULL OR s.last_send_slot + v_gap < now() THEN now()
                 ELSE s.last_send_slot + v_gap END;

  -- Inside the sending window (Riyadh); outside it → the next window opening.
  FOR i IN 0..14 LOOP
    v_local := v_slot AT TIME ZONE 'Asia/Riyadh';
    v_day := v_local::date;
    IF v_local::time < s.send_window_start THEN
      v_slot := (v_day + s.send_window_start) AT TIME ZONE 'Asia/Riyadh';
      v_local := v_slot AT TIME ZONE 'Asia/Riyadh';
    ELSIF v_local::time >= s.send_window_end THEN
      v_slot := ((v_day + 1) + s.send_window_start) AT TIME ZONE 'Asia/Riyadh';
      CONTINUE;
    END IF;
    -- Old leads: nothing on a non-working day.
    IF p_old_lead AND NOT (extract(dow FROM v_local::date)::int = ANY (s.working_days)) THEN
      v_slot := ((v_local::date + 1) + s.send_window_start) AT TIME ZONE 'Asia/Riyadh';
      CONTINUE;
    END IF;
    EXIT;
  END LOOP;

  UPDATE public.sales_call_campaign_settings SET last_send_slot = v_slot WHERE id = 1;
  RETURN v_slot;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_send_next_slot"(p_old_lead boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_send_next_slot"(p_old_lead boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_usage_cost(u ai_usage)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  p public.ai_price_book;
  total numeric := 0;
  saw_price boolean := false;
BEGIN
  p := public.ai_price_for(u.provider, u.model, u.created_at);
  IF p.id IS NULL THEN
    RETURN NULL;
  END IF;

  IF u.units IS NOT NULL AND u.units > 0 THEN
    IF p.unit_price IS NULL THEN
      RETURN NULL;
    END IF;
    total := total + (u.units * p.unit_price);
    saw_price := true;
  END IF;

  IF u.input_tokens > 0 THEN
    IF p.input_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.input_tokens::numeric / 1000000) * p.input_per_m;
    saw_price := true;
  END IF;
  IF u.output_tokens > 0 THEN
    IF p.output_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.output_tokens::numeric / 1000000) * p.output_per_m;
    saw_price := true;
  END IF;
  IF u.cache_read_tokens > 0 THEN
    IF p.cache_read_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.cache_read_tokens::numeric / 1000000) * p.cache_read_per_m;
    saw_price := true;
  END IF;
  IF u.cache_write_tokens > 0 THEN
    IF p.cache_write_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.cache_write_tokens::numeric / 1000000) * p.cache_write_per_m;
    saw_price := true;
  END IF;

  IF NOT saw_price THEN
    IF p.input_per_m IS NOT NULL OR p.unit_price IS NOT NULL THEN
      RETURN 0;
    END IF;
    RETURN NULL;
  END IF;

  RETURN round(total, 6);
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_usage_cost"(u ai_usage) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.ai_usage_recost(p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone, p_provider text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  n integer;
BEGIN
  WITH recomputed AS (
    SELECT u.id, public.ai_usage_cost(u) AS new_cost
    FROM public.ai_usage u
    WHERE u.created_at >= p_from
      AND u.created_at <= p_to
      AND (p_provider IS NULL OR u.provider = p_provider)
  )
  UPDATE public.ai_usage u
  SET cost_usd = r.new_cost,
      cost_known = (r.new_cost IS NOT NULL)
  FROM recomputed r
  WHERE u.id = r.id
    AND (u.cost_usd IS DISTINCT FROM r.new_cost);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_usage_recost"(p_from timestamp with time zone, p_to timestamp with time zone, p_provider text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_usage_recost"(p_from timestamp with time zone, p_to timestamp with time zone, p_provider text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ai_vendor_cost_replace_day(p_provider text, p_day date, p_source text, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  n integer;
BEGIN
  IF NOT (auth.uid() IS NULL OR public.wassell_is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'ai_vendor_cost_replace_day: admin only' USING ERRCODE = 'WS403';
  END IF;

  DELETE FROM public.ai_vendor_cost WHERE provider = p_provider AND day = p_day;

  INSERT INTO public.ai_vendor_cost
    (provider, day, model, cost_type, token_type, service_tier, workspace_id,
     amount_usd, currency, source, raw)
  SELECT
    p_provider, p_day,
    NULLIF(e->>'model', ''),
    NULLIF(e->>'cost_type', ''),
    NULLIF(e->>'token_type', ''),
    NULLIF(e->>'service_tier', ''),
    NULLIF(e->>'workspace_id', ''),
    (e->>'amount_usd')::numeric,
    COALESCE(NULLIF(e->>'currency', ''), 'USD'),
    p_source,
    e->'raw'
  FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) e;

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE ALL ON FUNCTION public."ai_vendor_cost_replace_day"(p_provider text, p_day date, p_source text, p_rows jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."ai_vendor_cost_replace_day"(p_provider text, p_day date, p_source text, p_rows jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.appointments_due_for_noshow()
 RETURNS TABLE(id uuid, model_id uuid, data jsonb, created_by_user_id uuid, created_at timestamp with time zone, updated_at timestamp with time zone, version integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH due AS (
    SELECT
      r.id, r.model_id, r.data, r.created_by_user_id, r.created_at, r.updated_at, r.version,
      (
        (substring(r.data->>'appointment_date' from '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}')::timestamp)
          AT TIME ZONE 'Asia/Riyadh'
      ) + interval '24 hours' AS due_at
    FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'appointments'
    WHERE r.data->>'appointment_date' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}'
      AND (
        r.data->>'appointment_status' IS NULL
        OR r.data->>'appointment_status' = ''
        OR r.data->>'appointment_status' IN ('scheduled', 'confirmed')
      )
  )
  SELECT id, model_id, data, created_by_user_id, created_at, updated_at, version
  FROM due
  WHERE due_at <= now()
    AND due_at >= '2026-06-21T00:00:00Z'::timestamptz
  ORDER BY due_at
  LIMIT 500;
$function$;
REVOKE ALL ON FUNCTION public."appointments_due_for_noshow"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."appointments_due_for_noshow"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.aqar_evidence_fetch(p_listing_ids text[])
 RETURNS TABLE(listing_id text, url text, bundle text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT e.listing_id, e.url, e.bundle
  FROM public.aqar_listing_evidence e
  WHERE e.listing_id = ANY (p_listing_ids)
  ORDER BY e.listing_id;
$function$;
REVOKE ALL ON FUNCTION public."aqar_evidence_fetch"(p_listing_ids text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."aqar_evidence_fetch"(p_listing_ids text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.aqar_extractions_upsert(p_rows jsonb, p_job_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_count integer;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'aqar_extractions_upsert: p_rows must be a JSON array, got %', jsonb_typeof(p_rows);
  END IF;
  INSERT INTO public.aqar_listing_extractions AS t (listing_id, data, job_id, extracted_at)
  SELECT r->>'listing_id', r->'data', p_job_id, now()
  FROM jsonb_array_elements(p_rows) r
  WHERE r->>'listing_id' IS NOT NULL
  ON CONFLICT (listing_id) DO UPDATE
    SET data = EXCLUDED.data, job_id = EXCLUDED.job_id, extracted_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."aqar_extractions_upsert"(p_rows jsonb, p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."aqar_extractions_upsert"(p_rows jsonb, p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.b9_folder_name_to_type(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_name ~ 'صور|الصور|معرض|gallery|صوره'          THEN 'gallery_image'
    WHEN p_name ~ 'فيديو|video|مقطع'                     THEN 'video'
    WHEN p_name ~ 'دور|مخطط|floor|plan|طابق'             THEN 'floor_plan'
    WHEN p_name ~ 'بروش|brochure|كتيب'                   THEN 'brochure'
    WHEN p_name ~ 'علامة|هوية|brand|شعار|logo'           THEN 'reference'
    WHEN p_name ~ 'محتوى|محتوي|تسويق|marketing|اعلان|إعلان' THEN 'marketing_asset'
    ELSE NULL
  END
$function$;
REVOKE ALL ON FUNCTION public."b9_folder_name_to_type"(p_name text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.bind_my_auth_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_uid uuid := auth.uid();
  caller_email text := lower(coalesce((auth.jwt() ->> 'email'), ''));
  bound_user_id uuid;
BEGIN
  IF caller_uid IS NULL THEN
    RAISE EXCEPTION 'no_session' USING ERRCODE = '28000';
  END IF;

  IF caller_email = '' THEN
    RAISE EXCEPTION 'no_email_claim' USING ERRCODE = '28000';
  END IF;

  SELECT id INTO bound_user_id
    FROM public.users
   WHERE auth_uid = caller_uid AND is_active = true
   LIMIT 1;
  IF bound_user_id IS NOT NULL THEN
    RETURN bound_user_id;
  END IF;

  UPDATE public.users
     SET auth_uid    = caller_uid,
         updated_at  = now()
   WHERE auth_uid IS NULL
     AND lower(email) = caller_email
     AND is_active = true
   RETURNING id INTO bound_user_id;

  RETURN bound_user_id;
END
$function$;
REVOKE ALL ON FUNCTION public."bind_my_auth_uid"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."bind_my_auth_uid"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.binghatti_next_project_code()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT 'م ش' || (coalesce(max((substring(r.data->>'project_id' from '^م ش(\d+)$'))::int), 0) + 1)::text
  FROM records r
  WHERE r.model_id = '220c49b9-de57-492d-9eca-c0d9f54fd40f'
    AND r.data->>'project_id' ~ '^م ش\d+$';
$function$;
REVOKE ALL ON FUNCTION public."binghatti_next_project_code"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."binghatti_next_project_code"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.binghatti_next_unit_code(p_count integer)
 RETURNS text[]
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH mx AS (
    SELECT coalesce(max((substring(r.data->>'unit_code' from '^U-(\d+)$'))::int), 0) AS m
    FROM records r
    WHERE r.model_id = '7ca3014d-f658-418e-9c53-2d279c97f009'
      AND r.data->>'unit_code' ~ '^U-\d+$')
  SELECT array_agg('U-' || (mx.m + g)::text ORDER BY g)
  FROM mx, generate_series(1, p_count) g;
$function$;
REVOKE ALL ON FUNCTION public."binghatti_next_unit_code"(p_count integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."binghatti_next_unit_code"(p_count integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.block_conflict_storm_record(p_id uuid, p_minutes integer DEFAULT 15, p_reason text DEFAULT 'conflict storm mitigation'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE v_model uuid; v_until timestamptz := now() + make_interval(mins => greatest(p_minutes, 1));
BEGIN
  SELECT model_id INTO v_model FROM public.records WHERE id = p_id;
  INSERT INTO public.record_save_blocks (record_id, model_id, blocked_until, reason, created_by)
  VALUES (p_id, v_model, v_until, p_reason, coalesce(auth.uid()::text, 'service_role'))
  ON CONFLICT (record_id) DO UPDATE
    SET blocked_until = EXCLUDED.blocked_until, reason = EXCLUDED.reason,
        model_id = COALESCE(public.record_save_blocks.model_id, EXCLUDED.model_id),
        created_at = now(), created_by = EXCLUDED.created_by;
  INSERT INTO public.system_alerts (kind, severity, detail)
  VALUES ('conflict_storm_blocked', 'info',
          jsonb_build_object('record_id', p_id, 'model_id', v_model,
                             'blocked_until', v_until, 'reason', p_reason));
  RETURN jsonb_build_object('blocked', true, 'record_id', p_id, 'blocked_until', v_until);
END;
$function$;
REVOKE ALL ON FUNCTION public."block_conflict_storm_record"(p_id uuid, p_minutes integer, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."block_conflict_storm_record"(p_id uuid, p_minutes integer, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.broker_portal_record_view(p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.broker_portals SET view_count = view_count + 1, last_viewed_at = now() WHERE id = p_id;
$function$;
REVOKE ALL ON FUNCTION public."broker_portal_record_view"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."broker_portal_record_view"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.broker_portal_send_claim(p_portal_id uuid, p_project_id uuid, p_client_phone text, p_client_name text, p_broker_name text, p_broker_phone text, p_lang text, p_ip_hash text)
 RETURNS TABLE(ok boolean, reason text, send_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portal public.broker_portals%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT * INTO v_portal FROM public.broker_portals WHERE id = p_portal_id FOR UPDATE;
  IF NOT FOUND OR NOT v_portal.is_active OR (v_portal.expires_at IS NOT NULL AND v_portal.expires_at < now()) THEN
    RETURN QUERY SELECT false, 'portal_unavailable'::text, NULL::uuid; RETURN;
  END IF;
  IF NOT v_portal.send_enabled THEN
    RETURN QUERY SELECT false, 'sending_disabled'::text, NULL::uuid; RETURN;
  END IF;
  IF (SELECT count(*) FROM public.broker_portal_sends s
       WHERE s.portal_id = p_portal_id AND s.status <> 'failed'
         AND s.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh')
     >= v_portal.daily_send_cap THEN
    RETURN QUERY SELECT false, 'daily_cap'::text, NULL::uuid; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.broker_portal_sends s
              WHERE s.client_phone = p_client_phone AND s.project_id = p_project_id
                AND s.status <> 'failed' AND s.created_at > now() - interval '24 hours') THEN
    RETURN QUERY SELECT false, 'already_sent'::text, NULL::uuid; RETURN;
  END IF;
  IF (SELECT count(*) FROM public.broker_portal_sends s
       WHERE s.client_phone = p_client_phone AND s.status <> 'failed'
         AND s.created_at > now() - interval '24 hours') >= 3 THEN
    RETURN QUERY SELECT false, 'phone_limit'::text, NULL::uuid; RETURN;
  END IF;
  IF p_ip_hash IS NOT NULL AND (SELECT count(*) FROM public.broker_portal_sends s
       WHERE s.ip_hash = p_ip_hash AND s.created_at > now() - interval '1 hour') >= 10 THEN
    RETURN QUERY SELECT false, 'rate_limited'::text, NULL::uuid; RETURN;
  END IF;

  INSERT INTO public.broker_portal_sends
    (portal_id, project_id, client_phone, client_name, broker_name, broker_phone, lang, ip_hash)
  VALUES (p_portal_id, p_project_id, p_client_phone, NULLIF(btrim(p_client_name), ''),
          btrim(p_broker_name), NULLIF(btrim(p_broker_phone), ''), COALESCE(p_lang, 'ar'), p_ip_hash)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT true, NULL::text, v_id;
END $function$;
REVOKE ALL ON FUNCTION public."broker_portal_send_claim"(p_portal_id uuid, p_project_id uuid, p_client_phone text, p_client_name text, p_broker_name text, p_broker_phone text, p_lang text, p_ip_hash text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."broker_portal_send_claim"(p_portal_id uuid, p_project_id uuid, p_client_phone text, p_client_name text, p_broker_name text, p_broker_phone text, p_lang text, p_ip_hash text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.broker_portal_send_finish(p_send_id uuid, p_status text, p_error text, p_media_queued integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.broker_portal_sends
     SET status = p_status, error = p_error, media_queued = p_media_queued
   WHERE id = p_send_id;
$function$;
REVOKE ALL ON FUNCTION public."broker_portal_send_finish"(p_send_id uuid, p_status text, p_error text, p_media_queued integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."broker_portal_send_finish"(p_send_id uuid, p_status text, p_error text, p_media_queued integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.business_files_search(p_q text DEFAULT NULL::text, p_filters jsonb DEFAULT '{}'::jsonb, p_sort text DEFAULT 'created_desc'::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_norm    text    := nullif(btrim(public.wassell_search_norm(p_q)), '');
  -- Every word must appear somewhere on the file (any field, any order).
  v_words   text[]  := CASE WHEN v_norm IS NOT NULL THEN regexp_split_to_array(v_norm, '\s+') END;
  v_page    integer := greatest(coalesce(p_page, 1), 1);
  v_size    integer := least(greatest(coalesce(p_page_size, 60), 1), 200);
  v_off     integer := (greatest(coalesce(p_page, 1), 1) - 1) * least(greatest(coalesce(p_page_size, 60), 1), 200);
  v_sort    text    := coalesce(p_sort, 'created_desc');
  f         jsonb   := coalesce(p_filters, '{}'::jsonb);

  v_class     text        := coalesce(f->>'file_class', 'business');
  v_doc       text[]      := CASE WHEN f ? 'document_type'   THEN ARRAY(SELECT jsonb_array_elements_text(f->'document_type'))   END;
  v_status    text[]      := CASE WHEN f ? 'status'          THEN ARRAY(SELECT jsonb_array_elements_text(f->'status'))          END;
  v_kind      text[]      := CASE WHEN f ? 'kind'            THEN ARRAY(SELECT jsonb_array_elements_text(f->'kind'))            END;
  v_origin    text[]      := CASE WHEN f ? 'origin'          THEN ARRAY(SELECT jsonb_array_elements_text(f->'origin'))          END;
  v_conf      text[]      := CASE WHEN f ? 'confidentiality' THEN ARRAY(SELECT jsonb_array_elements_text(f->'confidentiality')) END;
  v_role      text[]      := CASE WHEN f ? 'role'            THEN ARRAY(SELECT jsonb_array_elements_text(f->'role'))            END;
  v_tags      text[]      := CASE WHEN f ? 'tags'            THEN ARRAY(SELECT jsonb_array_elements_text(f->'tags'))            END;
  v_owner     uuid[]      := CASE WHEN f ? 'owner_user_id'   THEN ARRAY(SELECT (jsonb_array_elements_text(f->'owner_user_id'))::uuid) END;
  v_uploader  uuid[]      := CASE WHEN f ? 'uploaded_by_user_id' THEN ARRAY(SELECT (jsonb_array_elements_text(f->'uploaded_by_user_id'))::uuid) END;
  -- Metadata Intelligence axes (Phase B)
  v_nature    text[]      := CASE WHEN f ? 'asset_nature'       THEN ARRAY(SELECT jsonb_array_elements_text(f->'asset_nature'))       END;
  v_source    text[]      := CASE WHEN f ? 'acquisition_source' THEN ARRAY(SELECT jsonb_array_elements_text(f->'acquisition_source')) END;
  v_rights    text[]      := CASE WHEN f ? 'usage_rights'       THEN ARRAY(SELECT jsonb_array_elements_text(f->'usage_rights'))       END;
  v_pstate    text[]      := CASE WHEN f ? 'production_state'    THEN ARRAY(SELECT jsonb_array_elements_text(f->'production_state'))    END;
  v_subject   text[]      := CASE WHEN f ? 'subject'            THEN ARRAY(SELECT jsonb_array_elements_text(f->'subject'))            END;
  v_pcat      text[]      := CASE WHEN f ? 'primary_category'   THEN ARRAY(SELECT jsonb_array_elements_text(f->'primary_category')) END;
  -- ADDED (2026-09-02_29): aspect family filter — portrait|landscape|square,
  -- derived from aspect_ratio W:H (±5% tolerance counts as square).
  v_aspect    text[]      := CASE WHEN f ? 'aspect_family'      THEN ARRAY(SELECT jsonb_array_elements_text(f->'aspect_family'))      END;
  v_model     uuid        := nullif(f->>'model_id','')::uuid;
  v_record    uuid        := nullif(f->>'record_id','')::uuid;
  v_lmodel    text        := nullif(f->>'linked_model','');
  v_from      timestamptz := nullif(f->>'created_from','')::timestamptz;
  v_to        timestamptz := nullif(f->>'created_to','')::timestamptz;
  v_smin      bigint      := nullif(f->>'size_min','')::bigint;
  v_smax      bigint      := nullif(f->>'size_max','')::bigint;
  v_unlinked  boolean     := coalesce((f->>'unlinked')::boolean, false);
  v_expired   boolean     := coalesce((f->>'expired')::boolean, false);
  v_dupe      boolean     := coalesce((f->>'duplicate')::boolean, false);
  v_archived  boolean     := coalesce((f->>'include_archived')::boolean, false);

  v_out jsonb;
BEGIN
  IF v_sort NOT IN ('created_desc','created_asc','updated_desc','title_asc',
                    'title_desc','size_desc','size_asc') THEN
    RAISE EXCEPTION 'business_files_search: unknown sort %', v_sort
      USING HINT = 'created_desc | created_asc | updated_desc | title_asc | title_desc | size_desc | size_asc';
  END IF;

  WITH base AS (
    SELECT fi.id, fi.title, fi.document_type, fi.kind, fi.origin, fi.status,
           fi.confidentiality, fi.file_class, fi.tags, fi.description,
           fi.original_name, fi.mime_type, fi.size_bytes, fi.owner_user_id,
           fi.uploaded_by_user_id, fi.created_at, fi.updated_at,
           fi.valid_from, fi.valid_until, fi.archived_at, fi.checksum_sha256, fi.content_etag,
           fi.storage_bucket, fi.storage_path, fi.folder_id,
           fi.asset_nature, fi.acquisition_source, fi.usage_rights, fi.production_state,
           fi.primary_category,
           fi.ai_description, fi.width_px, fi.height_px, fi.duration_seconds, fi.page_count, fi.aspect_ratio
      FROM public.files fi
     WHERE fi.file_class = v_class
       AND (v_archived OR fi.status <> 'archived')
       AND (v_doc      IS NULL OR fi.document_type       = ANY(v_doc))
       AND (v_status   IS NULL OR fi.status              = ANY(v_status))
       AND (v_kind     IS NULL OR fi.kind                = ANY(v_kind))
       AND (v_origin   IS NULL OR fi.origin              = ANY(v_origin))
       AND (v_conf     IS NULL OR fi.confidentiality     = ANY(v_conf))
       AND (v_owner    IS NULL OR fi.owner_user_id       = ANY(v_owner))
       AND (v_uploader IS NULL OR fi.uploaded_by_user_id = ANY(v_uploader))
       AND (v_nature   IS NULL OR fi.asset_nature        = ANY(v_nature))
       AND (v_source   IS NULL OR fi.acquisition_source  = ANY(v_source))
       AND (v_rights   IS NULL OR fi.usage_rights        = ANY(v_rights))
       AND (v_pstate   IS NULL OR fi.production_state     = ANY(v_pstate))
       AND (v_pcat     IS NULL OR fi.primary_category     = ANY(v_pcat))
       -- ADDED (2026-09-02_29): aspect family — parse the snapped W:H label.
       AND (v_aspect   IS NULL OR (
              CASE
                WHEN fi.aspect_ratio ~ '^\d+:\d+$' THEN
                  CASE
                    WHEN split_part(fi.aspect_ratio, ':', 1)::numeric
                       > split_part(fi.aspect_ratio, ':', 2)::numeric * 1.05 THEN 'landscape'
                    WHEN split_part(fi.aspect_ratio, ':', 2)::numeric
                       > split_part(fi.aspect_ratio, ':', 1)::numeric * 1.05 THEN 'portrait'
                    ELSE 'square'
                  END
              END) = ANY(v_aspect))
       AND (v_subject  IS NULL OR EXISTS (SELECT 1 FROM public.file_subjects fs
                                           WHERE fs.file_id = fi.id AND fs.subject = ANY(v_subject)))
       AND (v_tags     IS NULL OR fi.tags @> v_tags)
       AND (v_from     IS NULL OR fi.created_at >= v_from)
       AND (v_to       IS NULL OR fi.created_at <  v_to)
       AND (v_smin     IS NULL OR fi.size_bytes >= v_smin)
       AND (v_smax     IS NULL OR fi.size_bytes <= v_smax)
       AND (v_words    IS NULL OR NOT EXISTS (
              SELECT 1 FROM unnest(v_words) w
               WHERE NOT (fi.search_text LIKE '%' || w || '%'
                          OR coalesce(fi.linked_search_text, '') LIKE '%' || w || '%')))
       AND (NOT v_expired  OR (fi.valid_until IS NOT NULL AND fi.valid_until < now()))
       AND (NOT v_unlinked OR NOT EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = fi.id))
       AND (NOT v_dupe OR (fi.content_etag IS NOT NULL AND EXISTS (SELECT 1 FROM public.files d WHERE d.content_etag = fi.content_etag AND d.size_bytes = fi.size_bytes AND d.id <> fi.id)))
       AND (v_record IS NULL OR EXISTS (
              SELECT 1 FROM public.file_links l
               WHERE l.file_id = fi.id AND l.record_id = v_record
                 AND (v_model IS NULL OR l.model_id = v_model)))
       AND (v_lmodel IS NULL OR EXISTS (
              SELECT 1 FROM public.file_links l JOIN public.models m ON m.id = l.model_id
               WHERE l.file_id = fi.id AND m.name = v_lmodel))
       AND (v_role IS NULL OR EXISTS (
              SELECT 1 FROM public.file_links l
               WHERE l.file_id = fi.id AND l.role = ANY(v_role)))
  ),
  page AS (
    SELECT b.*, row_number() OVER (
             ORDER BY
               CASE WHEN v_sort = 'created_asc'  THEN b.created_at END ASC,
               CASE WHEN v_sort = 'created_desc' THEN b.created_at END DESC,
               CASE WHEN v_sort = 'updated_desc' THEN b.updated_at END DESC,
               CASE WHEN v_sort = 'title_asc'    THEN b.title END ASC,
               CASE WHEN v_sort = 'title_desc'   THEN b.title END DESC,
               CASE WHEN v_sort = 'size_desc'    THEN b.size_bytes END DESC,
               CASE WHEN v_sort = 'size_asc'     THEN b.size_bytes END ASC,
               b.id
           ) AS rn
      FROM base b
  ),
  slice AS (
    SELECT * FROM page WHERE rn > v_off AND rn <= v_off + v_size
  )
  SELECT jsonb_build_object(
    'page',      v_page,
    'page_size', v_size,
    'total',     (SELECT count(*) FROM base),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', s.id, 'title', s.title, 'document_type', s.document_type,
               'kind', s.kind, 'origin', s.origin, 'status', s.status,
               'confidentiality', s.confidentiality, 'tags', to_jsonb(s.tags),
               'description', s.description, 'original_name', s.original_name,
               'mime_type', s.mime_type, 'size_bytes', s.size_bytes,
               'owner_user_id', s.owner_user_id, 'uploaded_by_user_id', s.uploaded_by_user_id,
               'created_at', s.created_at, 'updated_at', s.updated_at,
               'valid_from', s.valid_from, 'valid_until', s.valid_until,
               'archived_at', s.archived_at, 'folder_id', s.folder_id,
               'storage_bucket', s.storage_bucket, 'storage_path', s.storage_path,
               'asset_nature', s.asset_nature, 'acquisition_source', s.acquisition_source,
               'usage_rights', s.usage_rights, 'production_state', s.production_state,
               'primary_category', s.primary_category,
               -- ADDED (2026-09-02_29): rights trust for picker badges. Per-row
               -- LATERAL on the ≤200-row slice only — `base` is NOT re-scanned.
               'rights_provenance', COALESCE(rv.state, 'unknown'),
               'rights_verified', (rv.state IN ('human_approved','human_modified')),
               'ai_description', s.ai_description, 'width_px', s.width_px, 'height_px', s.height_px,
               'duration_seconds', s.duration_seconds, 'page_count', s.page_count,
               'aspect_ratio', s.aspect_ratio,
               'subjects', coalesce((SELECT jsonb_agg(fs.subject) FROM public.file_subjects fs WHERE fs.file_id = s.id), '[]'::jsonb),
               'link_count', (SELECT count(*) FROM public.file_links l WHERE l.file_id = s.id)
             ) ORDER BY s.rn)
        FROM slice s
        LEFT JOIN LATERAL (
          SELECT pr.state
            FROM public.file_metadata_provenance pr
           WHERE pr.file_id = s.id AND pr.field_path = 'usage_rights'
           ORDER BY pr.decided_at DESC
           LIMIT 1
        ) rv ON true), '[]'::jsonb),
    'facets', jsonb_build_object(
      'document_type', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT document_type k, count(*) n FROM base GROUP BY 1) x), '{}'::jsonb),
      'kind', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT kind k, count(*) n FROM base GROUP BY 1) x), '{}'::jsonb),
      'origin', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT origin k, count(*) n FROM base GROUP BY 1) x), '{}'::jsonb),
      'status', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT status k, count(*) n FROM base GROUP BY 1) x), '{}'::jsonb),
      'confidentiality', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT confidentiality k, count(*) n FROM base GROUP BY 1) x), '{}'::jsonb),
      'owner_user_id', coalesce((SELECT jsonb_object_agg(k::text, n) FROM
          (SELECT owner_user_id k, count(*) n FROM base GROUP BY 1) x), '{}'::jsonb),
      'tag', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT t k, count(*) n FROM base b2, unnest(b2.tags) t GROUP BY 1) x), '{}'::jsonb),
      -- NOTE: facets for the metadata axes (asset_nature / acquisition_source /
      -- usage_rights / production_state / subject / primary_category /
      -- aspect_family) are intentionally NOT computed here — each is a re-scan
      -- of the RLS-gated `base` CTE, and the batch of them tipped the
      -- unfiltered query over the statement timeout (live incident 2026-08-23).
      -- Filtering on them works (WHERE clauses above + the vocab-driven /
      -- fixed-option dropdowns); the facet COUNTS wait on the single-pass
      -- rewrite (the B2 optimization).
      'linked_model', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT m.name k, count(DISTINCT l.file_id) n
             FROM base b3
             JOIN public.file_links l ON l.file_id = b3.id
             JOIN public.models m     ON m.id = l.model_id
            GROUP BY 1) x), '{}'::jsonb),
      'role', coalesce((SELECT jsonb_object_agg(k, n) FROM
          (SELECT l.role k, count(DISTINCT l.file_id) n
             FROM base b4 JOIN public.file_links l ON l.file_id = b4.id
            GROUP BY 1) x), '{}'::jsonb),
      'health', jsonb_build_object(
        'unlinked', (SELECT count(*) FROM base b5
                      WHERE NOT EXISTS (SELECT 1 FROM public.file_links l WHERE l.file_id = b5.id)),
        'expired',  (SELECT count(*) FROM base b6
                      WHERE b6.valid_until IS NOT NULL AND b6.valid_until < now()),
        'duplicate',(SELECT count(*) FROM base b7
                      WHERE b7.content_etag IS NOT NULL AND EXISTS (SELECT 1 FROM public.files d WHERE d.content_etag = b7.content_etag AND d.size_bytes = b7.size_bytes AND d.id <> b7.id))
      )
    )
  ) INTO v_out;

  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."business_files_search"(p_q text, p_filters jsonb, p_sort text, p_page integer, p_page_size integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.call_audit_candidates(p_now timestamp with time zone DEFAULT now(), p_grace interval DEFAULT '01:00:00'::interval, p_window interval DEFAULT '60 days'::interval, p_limit integer DEFAULT 20)
 RETURNS TABLE(call_id uuid, client_id uuid, hangup_time timestamp with time zone, duration_seconds integer, needs_prefs boolean, needs_geo boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH calls AS (
    SELECT l.id, l.hangup_time, l.duration_seconds
    FROM public.call_logs l
    WHERE l.duration_seconds > 20
      AND l.transcription ? 'words'
      AND l.hangup_time IS NOT NULL
      AND l.hangup_time <= p_now - p_grace
      AND l.created_at  >  p_now - p_window
  ),
  linked AS (
    SELECT c.id AS call_id, c.hangup_time, c.duration_seconds,
           CASE WHEN lk.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN lk.v::uuid END AS client_id
    FROM calls c
    JOIN public.records r ON r.id = c.id
    JOIN public.models  m ON m.id = r.model_id AND m.name = 'phone_calls'
    CROSS JOIN LATERAL (
      SELECT CASE jsonb_typeof(r.data->'client_link')
               WHEN 'array'  THEN r.data->'client_link'->>0
               WHEN 'string' THEN r.data->>'client_link'
             END AS v
    ) lk
  ),
  state AS (
    SELECT k.call_id, k.client_id, k.hangup_time, k.duration_seconds,
           a.status AS a_status,
           -- The preference pass is due exactly when 2026-09-29_01's NOT EXISTS
           -- said so: no ledger row, or one that is not terminal, not leased,
           -- not exhausted.
           (a.call_id IS NULL OR NOT (
                a.status IN ('done', 'skipped')
             OR (a.status = 'running' AND a.lease_until IS NOT NULL AND a.lease_until > p_now)
             OR (a.status IN ('failed', 'running') AND a.attempts >= 3)
           )) AS needs_prefs,
           -- The geo pass is due when it never finished (NULL) or failed, while
           -- fewer than 3 geo passes have started.
           (a.call_id IS NULL OR (
                (a.geo_status IS NULL OR a.geo_status = 'failed') AND a.geo_attempts < 3
           )) AS needs_geo,
           (a.call_id IS NULL OR a.lease_until IS NULL OR a.lease_until <= p_now) AS lease_free
    FROM linked k
    LEFT JOIN public.call_pref_audit a ON a.call_id = k.call_id
    WHERE k.client_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.records c
        JOIN public.models clm ON clm.id = c.model_id AND clm.name = 'clients'
        WHERE c.id = k.client_id
      )
  )
  SELECT s.call_id, s.client_id, s.hangup_time, s.duration_seconds, s.needs_prefs, s.needs_geo
  FROM state s
  WHERE s.needs_prefs
     -- Geo-only: the preference audit is terminal, the geo pass is due, and
     -- nobody holds the call.
     OR (s.a_status IN ('done', 'skipped') AND s.needs_geo AND s.lease_free)
  ORDER BY s.hangup_time ASC, s.call_id
  LIMIT greatest(coalesce(p_limit, 20), 1);
$function$;
REVOKE ALL ON FUNCTION public."call_audit_candidates"(p_now timestamp with time zone, p_grace interval, p_window interval, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_audit_candidates"(p_now timestamp with time zone, p_grace interval, p_window interval, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_audit_claim(p_call_id uuid, p_client_id uuid, p_lease_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_call_id IS NULL OR p_client_id IS NULL THEN
    RAISE EXCEPTION 'call_audit_claim: call_id and client_id are required';
  END IF;
  INSERT INTO public.call_pref_audit AS a (call_id, client_id, status, attempts, lease_until, created_at, updated_at)
  VALUES (p_call_id, p_client_id, 'running', 1,
          now() + make_interval(secs => greatest(coalesce(p_lease_seconds, 300), 30)), now(), now())
  ON CONFLICT (call_id) DO UPDATE
     SET status      = 'running',
         client_id   = EXCLUDED.client_id,
         attempts    = a.attempts + 1,
         reason      = NULL,
         lease_until = EXCLUDED.lease_until,
         updated_at  = now()
   WHERE a.attempts < 3
     AND (a.status = 'failed'
          OR (a.status = 'running' AND (a.lease_until IS NULL OR a.lease_until < now())));
  RETURN FOUND;
END
$function$;
REVOKE ALL ON FUNCTION public."call_audit_claim"(p_call_id uuid, p_client_id uuid, p_lease_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_audit_claim"(p_call_id uuid, p_client_id uuid, p_lease_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_audit_finish(p_call_id uuid, p_status text, p_reason text, p_proposal_id uuid, p_missed text[])
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('done', 'skipped', 'failed') THEN
    RAISE EXCEPTION 'call_audit_finish: status must be done|skipped|failed, got %', p_status;
  END IF;
  UPDATE public.call_pref_audit
     SET status        = p_status,
         reason        = left(p_reason, 2000),
         proposal_id   = p_proposal_id,
         missed_fields = p_missed,
         lease_until   = NULL,
         updated_at    = now()
   WHERE call_id = p_call_id AND status = 'running';
  RETURN FOUND;
END
$function$;
REVOKE ALL ON FUNCTION public."call_audit_finish"(p_call_id uuid, p_status text, p_reason text, p_proposal_id uuid, p_missed text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_audit_finish"(p_call_id uuid, p_status text, p_reason text, p_proposal_id uuid, p_missed text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_audit_geo_claim(p_call_id uuid, p_lease_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_call_id IS NULL THEN
    RAISE EXCEPTION 'call_audit_geo_claim: call_id is required';
  END IF;
  UPDATE public.call_pref_audit a
     SET lease_until  = now() + make_interval(secs => greatest(coalesce(p_lease_seconds, 300), 30)),
         geo_attempts = a.geo_attempts + 1,
         updated_at   = now()
   WHERE a.call_id = p_call_id
     AND a.status IN ('done', 'skipped')
     AND (a.lease_until IS NULL OR a.lease_until < now())
     AND (a.geo_status IS NULL OR a.geo_status = 'failed')
     AND a.geo_attempts < 3;
  RETURN FOUND;
END
$function$;
REVOKE ALL ON FUNCTION public."call_audit_geo_claim"(p_call_id uuid, p_lease_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_audit_geo_claim"(p_call_id uuid, p_lease_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_audit_geo_finish(p_call_id uuid, p_status text, p_reason text, p_proposal_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('done', 'skipped', 'failed') THEN
    RAISE EXCEPTION 'call_audit_geo_finish: status must be done|skipped|failed, got %', p_status;
  END IF;
  UPDATE public.call_pref_audit a
     SET geo_status      = p_status,
         geo_reason      = left(p_reason, 2000),
         geo_proposal_id = p_proposal_id,
         geo_attempts    = a.geo_attempts + CASE WHEN a.status = 'running' THEN 1 ELSE 0 END,
         lease_until     = CASE WHEN a.status = 'running' THEN a.lease_until ELSE NULL END,
         updated_at      = now()
   WHERE a.call_id = p_call_id
     AND (a.status = 'running'
          OR (a.status IN ('done', 'skipped') AND a.lease_until IS NOT NULL));
  RETURN FOUND;
END
$function$;
REVOKE ALL ON FUNCTION public."call_audit_geo_finish"(p_call_id uuid, p_status text, p_reason text, p_proposal_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_audit_geo_finish"(p_call_id uuid, p_status text, p_reason text, p_proposal_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestion_cancel_for_followup(p_followup_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.call_result_suggestions
     SET status = 'cancelled', finished_at = now()
   WHERE followup_id = p_followup_id AND status IN ('queued','running','ready');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestion_cancel_for_followup"(p_followup_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestion_cancel_for_followup"(p_followup_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestion_claim_next(p_worker_id text)
 RETURNS TABLE(id uuid, call_record_id uuid, call_log_id uuid, client_id uuid, rep_user_id uuid, followup_id uuid, followup_type text, kind text, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.call_result_suggestions
     SET status = 'running', worker_id = p_worker_id, started_at = now(),
         attempts = call_result_suggestions.attempts + 1
   WHERE id = (
     SELECT s.id FROM public.call_result_suggestions s
      WHERE s.status = 'queued' ORDER BY s.created_at
      FOR UPDATE SKIP LOCKED LIMIT 1
   )
   RETURNING id, call_record_id, call_log_id, client_id,
             rep_user_id, followup_id, followup_type, kind, attempts;
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestion_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestion_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestion_confirm(p_id uuid, p_outcome text, p_fields jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_me uuid := public.wassell_app_user_id(auth.uid());
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  UPDATE public.call_result_suggestions
     SET status = 'confirmed', confirmed_outcome = p_outcome,
         confirmed_fields = COALESCE(p_fields, '{}'::jsonb),
         confirmed_by = v_me, confirmed_at = now()
   WHERE id = p_id AND rep_user_id = v_me AND status = 'ready';
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestion_confirm"(p_id uuid, p_outcome text, p_fields jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestion_confirm"(p_id uuid, p_outcome text, p_fields jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestion_enqueue(p_call_record_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_calls   uuid := public._sales_phone_calls_model_id();
  v_rec     public.records%ROWTYPE;
  v_client  uuid;
  v_rep     uuid;
  v_when    timestamptz;
  v_match   uuid;
  v_ftype   text;
  v_id      uuid;
BEGIN
  SELECT * INTO v_rec FROM public.records WHERE id = p_call_record_id;
  IF NOT FOUND OR v_rec.model_id IS DISTINCT FROM v_calls THEN RETURN NULL; END IF;
  IF v_rec.data->>'direction' IS DISTINCT FROM 'outbound' THEN RETURN NULL; END IF;

  v_client := NULLIF(v_rec.data->>'client_link', '')::uuid;
  IF v_client IS NULL THEN RETURN NULL; END IF;

  v_when  := COALESCE(public.try_timestamptz(v_rec.data->>'call_time'), v_rec.created_at, now());
  v_match := public._crs_match_open_followup(v_client, v_when, NULL);

  IF v_match IS NOT NULL THEN
    SELECT COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type'),
           NULLIF(COALESCE(f.data->'sales_rep'->>0, f.data->>'sales_rep'), '')::uuid
      INTO v_ftype, v_rep
      FROM public.records f WHERE f.id = v_match;
  END IF;

  IF v_rep IS NULL THEN
    SELECT NULLIF(COALESCE(c.data->'client_owner'->>0, c.data->>'client_owner'), '')::uuid
      INTO v_rep
      FROM public.records c WHERE c.id = v_client;
  END IF;

  IF v_rep IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = v_rep AND is_active
  ) THEN
    v_rep := NULL;
  END IF;

  IF v_rep IS NULL THEN RETURN NULL; END IF;

  INSERT INTO public.call_result_suggestions
    (call_record_id, call_log_id, client_id, rep_user_id, followup_id, followup_type, kind)
  VALUES
    (p_call_record_id, p_call_record_id, v_client, v_rep, v_match, v_ftype,
     CASE WHEN v_match IS NULL THEN 'log_interaction' ELSE 'confirm_followup' END)
  ON CONFLICT (call_record_id) WHERE status IN ('queued','running','ready') DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestion_enqueue"(p_call_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestion_enqueue"(p_call_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestion_fail(p_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH updated AS (
    UPDATE public.call_result_suggestions
       SET status = 'failed', finished_at = now(), error = p_error
     WHERE id = p_id AND status = 'running'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestion_fail"(p_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestion_fail"(p_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestion_ready(p_id uuid, p_outcome text, p_confidence integer, p_reasoning text, p_summary text, p_fields jsonb, p_quoted text, p_model text, p_source text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH updated AS (
    UPDATE public.call_result_suggestions
       SET status = 'ready', finished_at = now(), error = NULL,
           suggested_outcome = p_outcome, confidence = p_confidence,
           reasoning = p_reasoning, summary = p_summary,
           suggested_fields = COALESCE(p_fields, '{}'::jsonb),
           quoted_phrase = p_quoted, model = p_model, source = p_source
     WHERE id = p_id AND status = 'running'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestion_ready"(p_id uuid, p_outcome text, p_confidence integer, p_reasoning text, p_summary text, p_fields jsonb, p_quoted text, p_model text, p_source text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestion_ready"(p_id uuid, p_outcome text, p_confidence integer, p_reasoning text, p_summary text, p_fields jsonb, p_quoted text, p_model text, p_source text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.call_result_suggestions_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.call_result_suggestions
     SET status = 'failed', finished_at = now(),
         error = 'analysis worker did not finish within 10 minutes'
   WHERE status = 'running' AND started_at < now() - interval '10 minutes';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."call_result_suggestions_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."call_result_suggestions_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.careers_settings_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$function$;
REVOKE ALL ON FUNCTION public."careers_settings_touch"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestion_claim_next(p_worker_id text)
 RETURNS TABLE(id uuid, client_id uuid, chat_record_id uuid, chat_wid text, followup_id uuid, followup_type text, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id    uuid;
  v_fu    uuid;
  v_type  text;
  v_cl    uuid;
BEGIN
  SELECT s.id, s.client_id INTO v_id, v_cl
  FROM public.chat_outcome_suggestions s
  WHERE s.status = 'queued' AND s.not_before <= now()
  ORDER BY s.not_before
  FOR UPDATE SKIP LOCKED
  LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;

  SELECT m.followup_id, m.followup_type INTO v_fu, v_type
  FROM public._cos_match_open_followup(v_cl) m;

  RETURN QUERY
  UPDATE public.chat_outcome_suggestions s
     SET status = 'running', worker_id = p_worker_id, started_at = now(),
         attempts = s.attempts + 1, followup_id = v_fu, followup_type = v_type
   WHERE s.id = v_id
  RETURNING s.id, s.client_id, s.chat_record_id, s.chat_wid, s.followup_id, s.followup_type, s.attempts;
END;
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestion_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_outcome_suggestion_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestion_enqueue(p_client uuid, p_chat_record uuid, p_chat_wid text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_stage text;
  v_owner text;
  v_rep   uuid;
  v_id    uuid;
BEGIN
  IF p_client IS NULL THEN RETURN NULL; END IF;
  SELECT data->>'client_stage',
         CASE jsonb_typeof(data->'client_owner')
           WHEN 'array' THEN data->'client_owner'->>0 ELSE data->>'client_owner' END
    INTO v_stage, v_owner
  FROM public.records WHERE id = p_client;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_stage IN ('خاسر', 'مغلق ناجح', 'غير مؤهل', 'يريد إيجار') THEN RETURN NULL; END IF;
  IF v_owner ~* '^[0-9a-f-]{36}$' THEN v_rep := v_owner::uuid; END IF;

  INSERT INTO public.chat_outcome_suggestions
    (client_id, chat_record_id, chat_wid, rep_user_id, not_before)
  VALUES (p_client, p_chat_record, p_chat_wid, v_rep, now() + interval '3 minutes')
  ON CONFLICT (client_id) WHERE status = 'queued' DO UPDATE
     SET not_before     = EXCLUDED.not_before,
         chat_record_id = COALESCE(EXCLUDED.chat_record_id, chat_outcome_suggestions.chat_record_id),
         chat_wid       = COALESCE(EXCLUDED.chat_wid, chat_outcome_suggestions.chat_wid)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestion_enqueue"(p_client uuid, p_chat_record uuid, p_chat_wid text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_outcome_suggestion_enqueue"(p_client uuid, p_chat_record uuid, p_chat_wid text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestion_fail(p_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client   uuid;
  v_attempts int;
BEGIN
  SELECT client_id, attempts INTO v_client, v_attempts
    FROM public.chat_outcome_suggestions WHERE id = p_id AND status = 'running';
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_attempts < 3 AND NOT EXISTS (
       SELECT 1 FROM public.chat_outcome_suggestions
        WHERE client_id = v_client AND status = 'queued') THEN
    UPDATE public.chat_outcome_suggestions
       SET status = 'queued', not_before = now() + interval '2 minutes',
           error = p_error, worker_id = NULL, started_at = NULL
     WHERE id = p_id AND status = 'running';
  ELSE
    UPDATE public.chat_outcome_suggestions
       SET status = 'failed', finished_at = now(), error = p_error
     WHERE id = p_id AND status = 'running';
  END IF;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestion_fail"(p_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_outcome_suggestion_fail"(p_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestion_ready(p_id uuid, p_outcome text, p_confidence integer, p_reasoning text, p_summary text, p_fields jsonb, p_quoted text, p_model text, p_last_message_at timestamp with time zone, p_main_project_id uuid DEFAULT NULL::uuid, p_main_project_name text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_client uuid; v_chat text;
BEGIN
  UPDATE public.chat_outcome_suggestions
     SET status = CASE WHEN p_outcome IS NULL THEN 'no_signal' ELSE 'ready' END,
         finished_at = now(), error = NULL,
         suggested_outcome = p_outcome, confidence = p_confidence,
         reasoning = p_reasoning, summary = p_summary,
         suggested_fields = COALESCE(p_fields, '{}'::jsonb),
         quoted_phrase = p_quoted, model = p_model, last_message_at = p_last_message_at,
         suggested_main_project_id = p_main_project_id,
         suggested_main_project_name = NULLIF(btrim(p_main_project_name), '')
   WHERE id = p_id AND status = 'running'
  RETURNING client_id, chat_wid INTO v_client, v_chat;
  IF v_client IS NULL THEN RETURN false; END IF;

  IF p_outcome IS NOT NULL THEN
    UPDATE public.chat_outcome_suggestions
       SET status = 'superseded', finished_at = now()
     WHERE client_id = v_client AND status = 'ready' AND id <> p_id;
  END IF;

  IF p_outcome IN ('interested', 'appointment_booked', 'request_offer') AND p_main_project_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.client_project_interest (client_id, project_id, source, chat_wid, suggestion_id)
      VALUES (v_client, p_main_project_id, 'ai_outcome', v_chat, p_id)
      ON CONFLICT (client_id, project_id, source) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'chat_outcome_suggestion_ready: interest insert failed for %: %', p_id, SQLERRM;
    END;
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestion_ready"(p_id uuid, p_outcome text, p_confidence integer, p_reasoning text, p_summary text, p_fields jsonb, p_quoted text, p_model text, p_last_message_at timestamp with time zone, p_main_project_id uuid, p_main_project_name text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_outcome_suggestion_ready"(p_id uuid, p_outcome text, p_confidence integer, p_reasoning text, p_summary text, p_fields jsonb, p_quoted text, p_model text, p_last_message_at timestamp with time zone, p_main_project_id uuid, p_main_project_name text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestion_resolve(p_id uuid, p_action text, p_outcome text DEFAULT NULL::text, p_fields jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_action NOT IN ('confirmed', 'dismissed') THEN
    RAISE EXCEPTION 'chat_outcome_suggestion_resolve: action must be confirmed or dismissed, got %', p_action
      USING ERRCODE = '22023';
  END IF;
  UPDATE public.chat_outcome_suggestions
     SET status = p_action,
         confirmed_outcome = CASE WHEN p_action = 'confirmed' THEN p_outcome END,
         confirmed_fields  = CASE WHEN p_action = 'confirmed' THEN COALESCE(p_fields, '{}'::jsonb) END,
         confirmed_by = public.wassell_app_user_id(auth.uid()),
         confirmed_at = now()
   WHERE id = p_id AND status = 'ready';
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestion_resolve"(p_id uuid, p_action text, p_outcome text, p_fields jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestion_skip(p_id uuid, p_reason text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    UPDATE public.chat_outcome_suggestions
       SET status = 'skipped', finished_at = now(), error = p_reason
     WHERE id = p_id AND status = 'running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestion_skip"(p_id uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_outcome_suggestion_skip"(p_id uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_outcome_suggestions_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.chat_outcome_suggestions
     SET status = 'failed', finished_at = now(),
         error = 'chat-outcome worker did not finish within 10 minutes'
   WHERE status = 'running' AND started_at < now() - interval '10 minutes';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."chat_outcome_suggestions_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_outcome_suggestions_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_read_candidates(p_now timestamp with time zone DEFAULT now(), p_window interval DEFAULT '7 days'::interval, p_limit integer DEFAULT 50)
 RETURNS TABLE(chat_wid text, client_id uuid, newest_in_at timestamp with time zone, oldest_unread_at timestamp with time zone, unread_count integer, unread_bodies text[], pending_transcripts integer, unread_voice_untranscribed integer, lease_until timestamp with time zone, consecutive_failures integer, last_attempt_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH recent AS (
    SELECT DISTINCT m.chat_wid
    FROM public.chat_messages m
    WHERE m.flow = 'in'
      AND m.date >  p_now - p_window
      AND m.date <= p_now
      AND m.chat_wid NOT LIKE '%@g.us'
  ),
  links AS (
    SELECT DISTINCT r.chat_wid,
           CASE WHEN cl.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN cl.v::uuid END AS client_id
    FROM recent r
    JOIN public.records ch ON ch.data->>'wid' = r.chat_wid
    JOIN public.models  cm ON cm.id = ch.model_id AND cm.name = 'chats'
    CROSS JOIN LATERAL (
      SELECT x AS v
      FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(ch.data->'client_link') = 'array' THEN ch.data->'client_link' ELSE '[]'::jsonb END
      ) x
      UNION ALL
      SELECT ch.data->>'client_link' WHERE jsonb_typeof(ch.data->'client_link') = 'string'
    ) cl
  ),
  linked AS (
    SELECT l.chat_wid, l.client_id
    FROM links l
    WHERE l.client_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.records c
        JOIN public.models clm ON clm.id = c.model_id AND clm.name = 'clients'
        WHERE c.id = l.client_id
      )
  ),
  agg AS (
    SELECT
      l.chat_wid,
      l.client_id,
      s.lease_until,
      coalesce(s.consecutive_failures, 0) AS consecutive_failures,
      s.updated_at AS last_attempt_at,
      u.newest_in_at,
      u.oldest_unread_at,
      coalesce(u.unread_count, 0)               AS unread_count,
      coalesce(u.unread_bodies, ARRAY[]::text[]) AS unread_bodies,
      coalesce(u.pending_transcripts, 0)        AS pending_transcripts,
      coalesce(u.unread_voice_untranscribed, 0) AS unread_voice_untranscribed
    FROM linked l
    LEFT JOIN public.chat_read_state s
      ON s.chat_wid = l.chat_wid AND s.client_id = l.client_id
    CROSS JOIN LATERAL (
      SELECT
        max(m.date) FILTER (WHERE m.is_text AND m.after_wm)                     AS newest_in_at,
        min(m.date) FILTER (WHERE m.is_text AND m.after_wm)                     AS oldest_unread_at,
        (count(*) FILTER (WHERE m.is_text AND m.after_wm))::int                 AS unread_count,
        array_agg(m.text_of ORDER BY m.date) FILTER (WHERE m.is_text AND m.after_wm) AS unread_bodies,
        (count(*) FILTER (
          WHERE m.after_wm AND m.is_audio AND NOT m.is_text
            AND m.date > p_now - interval '10 minutes'
            AND (m.transcript_status = 'pending'
                 OR (m.transcript_status IS NULL AND coalesce(m.media_saved, true)))
        ))::int                                                                 AS pending_transcripts,
        (count(*) FILTER (
          WHERE m.is_audio AND NOT m.is_text
            AND m.date > coalesce(s.last_read_at, '-infinity'::timestamptz)
            AND (m.transcript_status IN ('none','failed') OR m.media_saved = false)
        ))::int                                                                 AS unread_voice_untranscribed
      FROM (
        SELECT
          mm.date,
          mm.transcript_status,
          mm.media_saved,
          mm.kind = 'audio' AS is_audio,
          (btrim(coalesce(mm.body, '')) <> '' OR btrim(coalesce(mm.transcript, '')) <> '') AS is_text,
          coalesce(nullif(btrim(coalesce(mm.body, '')), ''), btrim(mm.transcript))        AS text_of,
          mm.date > least(coalesce(s.geo_read_through,  '-infinity'::timestamptz),
                          coalesce(s.pref_read_through, '-infinity'::timestamptz))         AS after_wm
        FROM public.chat_messages mm
        WHERE mm.chat_wid = l.chat_wid
          AND mm.flow = 'in'
          AND mm.date >  p_now - p_window
          AND mm.date <= p_now
      ) m
    ) u
  )
  SELECT a.chat_wid, a.client_id, a.newest_in_at, a.oldest_unread_at, a.unread_count,
         a.unread_bodies, a.pending_transcripts, a.unread_voice_untranscribed,
         a.lease_until, a.consecutive_failures, a.last_attempt_at
  FROM agg a
  WHERE a.unread_count > 0 OR a.pending_transcripts > 0
  ORDER BY a.oldest_unread_at ASC NULLS LAST, a.chat_wid, a.client_id
  LIMIT greatest(coalesce(p_limit, 50), 1);
$function$;
REVOKE ALL ON FUNCTION public."chat_read_candidates"(p_now timestamp with time zone, p_window interval, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_read_candidates"(p_now timestamp with time zone, p_window interval, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_read_claim(p_chat_wid text, p_client_id uuid, p_owner text, p_lease_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF coalesce(p_chat_wid, '') = '' OR p_client_id IS NULL OR coalesce(p_owner, '') = '' THEN
    RAISE EXCEPTION 'chat_read_claim: chat_wid, client_id and owner are required';
  END IF;
  INSERT INTO public.chat_read_state AS s (chat_wid, client_id, lease_owner, lease_until, updated_at)
  VALUES (p_chat_wid, p_client_id, p_owner,
          now() + make_interval(secs => greatest(coalesce(p_lease_seconds, 300), 30)), now())
  ON CONFLICT (chat_wid, client_id) DO UPDATE
     SET lease_owner = EXCLUDED.lease_owner,
         lease_until = EXCLUDED.lease_until,
         updated_at  = now()
   WHERE s.lease_until IS NULL OR s.lease_until < now();
  RETURN FOUND;
END
$function$;
REVOKE ALL ON FUNCTION public."chat_read_claim"(p_chat_wid text, p_client_id uuid, p_owner text, p_lease_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_read_claim"(p_chat_wid text, p_client_id uuid, p_owner text, p_lease_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_read_finish(p_chat_wid text, p_client_id uuid, p_owner text, p_geo_through timestamp with time zone, p_pref_through timestamp with time zone, p_trigger text, p_outcome text, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_outcome NOT IN ('read', 'partial', 'failed') THEN
    RAISE EXCEPTION 'chat_read_finish: outcome must be read|partial|failed, got %', p_outcome;
  END IF;
  UPDATE public.chat_read_state
     SET geo_read_through     = greatest(geo_read_through,  p_geo_through),
         pref_read_through    = greatest(pref_read_through, p_pref_through),
         last_read_at         = CASE WHEN p_outcome IN ('read', 'partial') THEN now() ELSE last_read_at END,
         last_trigger         = p_trigger,
         last_outcome         = p_outcome,
         last_error           = left(p_error, 2000),
         consecutive_failures = CASE WHEN p_outcome = 'read' THEN 0 ELSE consecutive_failures + 1 END,
         lease_owner          = NULL,
         lease_until          = NULL,
         updated_at           = now()
   WHERE chat_wid = p_chat_wid AND client_id = p_client_id AND lease_owner = p_owner;
  RETURN FOUND;
END
$function$;
REVOKE ALL ON FUNCTION public."chat_read_finish"(p_chat_wid text, p_client_id uuid, p_owner text, p_geo_through timestamp with time zone, p_pref_through timestamp with time zone, p_trigger text, p_outcome text, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_read_finish"(p_chat_wid text, p_client_id uuid, p_owner text, p_geo_through timestamp with time zone, p_pref_through timestamp with time zone, p_trigger text, p_outcome text, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_read_mark_gate_skipped(p_chat_wid text, p_client_id uuid, p_through timestamp with time zone, p_trigger text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_through IS NULL THEN RETURN; END IF;
  INSERT INTO public.chat_read_state AS s
    (chat_wid, client_id, geo_read_through, pref_read_through, last_trigger, last_outcome, updated_at)
  VALUES (p_chat_wid, p_client_id, p_through, p_through, p_trigger, 'gate_skipped', now())
  ON CONFLICT (chat_wid, client_id) DO UPDATE
     SET geo_read_through  = greatest(s.geo_read_through,  EXCLUDED.geo_read_through),
         pref_read_through = greatest(s.pref_read_through, EXCLUDED.pref_read_through),
         last_trigger      = EXCLUDED.last_trigger,
         last_outcome      = 'gate_skipped',
         last_error        = NULL,
         updated_at        = now();
END
$function$;
REVOKE ALL ON FUNCTION public."chat_read_mark_gate_skipped"(p_chat_wid text, p_client_id uuid, p_through timestamp with time zone, p_trigger text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_read_mark_gate_skipped"(p_chat_wid text, p_client_id uuid, p_through timestamp with time zone, p_trigger text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.chat_read_release(p_chat_wid text, p_client_id uuid, p_owner text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.chat_read_state
     SET lease_owner = NULL, lease_until = NULL, updated_at = now()
   WHERE chat_wid = p_chat_wid AND client_id = p_client_id AND lease_owner = p_owner;
END
$function$;
REVOKE ALL ON FUNCTION public."chat_read_release"(p_chat_wid text, p_client_id uuid, p_owner text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."chat_read_release"(p_chat_wid text, p_client_id uuid, p_owner text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_job_block(p_job_id uuid, p_error text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.claude_jobs SET status='blocked_subscription_limit', error=p_error, finished_at=NULL WHERE id=p_job_id;
END $function$;
REVOKE ALL ON FUNCTION public."claude_job_block"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_job_block"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_job_claim_next(p_worker text)
 RETURNS SETOF claude_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_interactive_kinds constant text[] := ARRAY['ping','client_study'];
  v_batch_kinds       constant text[] := ARRAY['mkt_content_enrichment','mkt_campaign_summary'];
  v_ocr_kinds         constant text[] := ARRAY['mkt_visual_ocr','mkt_visual_design_slide','mkt_visual_design_post'];
  v_aqar_kinds        constant text[] := ARRAY['aqar_listing_extract'];
  v_lease_kinds       constant text[] := ARRAY['ping','client_study','mkt_content_enrichment',
                                               'mkt_campaign_summary','mkt_visual_ocr',
                                               'mkt_visual_design_slide','mkt_visual_design_post',
                                               'aqar_listing_extract'];
  v_holds_interactive boolean; v_holds_marketing boolean; v_holds_ocr boolean; v_holds_aqar boolean;
  v_interactive_orphan boolean; v_marketing_orphan boolean; v_ocr_orphan boolean; v_aqar_orphan boolean;
  v_holds_any boolean; v_no_leases boolean;
  v_may_interactive boolean; v_may_batch boolean; v_may_ocr boolean; v_may_aqar boolean;
BEGIN
  SELECT NOT EXISTS (SELECT 1 FROM public.claude_runner_lease) INTO v_no_leases;

  SELECT EXISTS (SELECT 1 FROM public.claude_runner_lease l WHERE l.lease_name='interactive'
      AND l.released_at IS NULL AND l.expires_at > now() AND l.owner_id = p_worker) INTO v_holds_interactive;
  SELECT EXISTS (SELECT 1 FROM public.claude_runner_lease l
      WHERE (l.lease_name = 'marketing_intelligence' OR starts_with(l.lease_name, 'marketing_intelligence#'))
      AND l.released_at IS NULL AND l.expires_at > now() AND l.owner_id = p_worker) INTO v_holds_marketing;
  SELECT EXISTS (SELECT 1 FROM public.claude_runner_lease l WHERE l.lease_name='ocr'
      AND l.released_at IS NULL AND l.expires_at > now() AND l.owner_id = p_worker) INTO v_holds_ocr;
  SELECT EXISTS (SELECT 1 FROM public.claude_runner_lease l
      WHERE (l.lease_name = 'aqar' OR starts_with(l.lease_name, 'aqar#'))
      AND l.released_at IS NULL AND l.expires_at > now() AND l.owner_id = p_worker) INTO v_holds_aqar;

  SELECT NOT EXISTS (SELECT 1 FROM public.claude_runner_lease l WHERE l.lease_name='interactive'
      AND l.released_at IS NULL AND l.expires_at > now()) INTO v_interactive_orphan;
  SELECT NOT EXISTS (SELECT 1 FROM public.claude_runner_lease l
      WHERE (l.lease_name = 'marketing_intelligence' OR starts_with(l.lease_name, 'marketing_intelligence#'))
      AND l.released_at IS NULL AND l.expires_at > now()) INTO v_marketing_orphan;
  SELECT NOT EXISTS (SELECT 1 FROM public.claude_runner_lease l WHERE l.lease_name='ocr'
      AND l.released_at IS NULL AND l.expires_at > now()) INTO v_ocr_orphan;
  SELECT NOT EXISTS (SELECT 1 FROM public.claude_runner_lease l
      WHERE (l.lease_name = 'aqar' OR starts_with(l.lease_name, 'aqar#'))
      AND l.released_at IS NULL AND l.expires_at > now()) INTO v_aqar_orphan;

  v_holds_any := v_holds_interactive OR v_holds_marketing OR v_holds_ocr OR v_holds_aqar;

  v_may_interactive := v_no_leases OR v_holds_interactive OR (v_interactive_orphan AND v_holds_any);
  v_may_batch       := v_no_leases OR v_holds_marketing   OR (v_marketing_orphan   AND v_holds_any);
  v_may_ocr         := v_no_leases OR v_holds_ocr         OR (v_ocr_orphan         AND v_holds_any);
  v_may_aqar        := v_no_leases OR v_holds_aqar        OR (v_aqar_orphan        AND v_holds_any);

  SELECT id INTO v_id FROM public.claude_jobs
  WHERE status = 'pending'
    AND (
      kind <> ALL (v_lease_kinds)
      OR (kind = ANY (v_interactive_kinds) AND v_may_interactive)
      OR (kind = ANY (v_batch_kinds)       AND v_may_batch)
      OR (kind = ANY (v_ocr_kinds)         AND v_may_ocr)
      OR (kind = ANY (v_aqar_kinds)        AND v_may_aqar)
    )
  ORDER BY
    CASE
      WHEN kind = ANY (v_interactive_kinds) AND v_may_interactive THEN 0
      WHEN kind <> ALL (v_lease_kinds) THEN 1
      ELSE 2
    END,
    created_at
  FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
  UPDATE public.claude_jobs
  SET status='running', claimed_by=p_worker, started_at=now(), attempts=attempts+1
  WHERE id = v_id
  RETURNING *;
END;
$function$;
REVOKE ALL ON FUNCTION public."claude_job_claim_next"(p_worker text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_job_claim_next"(p_worker text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_job_complete(p_job_id uuid, p_result jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.claude_jobs
  SET status = 'ready', result = p_result, finished_at = now(), error = NULL
  WHERE id = p_job_id AND status = 'running'
  RETURNING true;
$function$;
REVOKE ALL ON FUNCTION public."claude_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.claude_jobs
  SET status = 'failed', error = left(coalesce(p_error, 'unknown'), 4000), finished_at = now()
  WHERE id = p_job_id AND status = 'running'
  RETURNING true;
$function$;
REVOKE ALL ON FUNCTION public."claude_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_job_interrupt(p_job_id uuid, p_owner text, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.claude_jobs
     SET status='pending', claimed_by=NULL, started_at=NULL,
         error = coalesce(p_reason,'interrupted by runner shutdown')
   WHERE id = p_job_id AND status='running' AND claimed_by = p_owner;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n > 0;
END $function$;
REVOKE ALL ON FUNCTION public."claude_job_interrupt"(p_job_id uuid, p_owner text, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_job_interrupt"(p_job_id uuid, p_owner text, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_jobs_recover_orphaned(p_owner text, p_min_age_seconds integer DEFAULT 180, p_max_attempts integer DEFAULT 3)
 RETURNS TABLE(job_id uuid, kind text, prior_owner text, action text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  WITH orphaned AS (
    SELECT j.id, j.kind AS j_kind, j.claimed_by, j.attempts
    FROM public.claude_jobs j
    WHERE j.status = 'running'
      AND j.claimed_by IS DISTINCT FROM p_owner
      AND j.started_at < now() - make_interval(secs => p_min_age_seconds)
      -- NEW: never touch a job whose claimer still holds a live lease. Another
      -- lane running its own work is not an orphan.
      AND NOT EXISTS (
        SELECT 1 FROM public.claude_runner_lease l
        WHERE l.owner_id = j.claimed_by
          AND l.released_at IS NULL
          AND l.expires_at > now()
      )
    FOR UPDATE
  ),
  requeued AS (
    UPDATE public.claude_jobs j
    SET status = 'pending', claimed_by = NULL, started_at = NULL,
        error = format('recovered: runner %s died mid-job (attempt %s)', o.claimed_by, o.attempts)
    FROM orphaned o
    WHERE j.id = o.id AND o.attempts < p_max_attempts
    RETURNING j.id, o.j_kind, o.claimed_by, 'requeued'::text AS act
  ),
  failed AS (
    UPDATE public.claude_jobs j
    SET status = 'failed', finished_at = now(),
        error = format('recovered: runner %s died mid-job %s times — not retried', o.claimed_by, o.attempts)
    FROM orphaned o
    WHERE j.id = o.id AND o.attempts >= p_max_attempts
    RETURNING j.id, o.j_kind, o.claimed_by, 'failed'::text AS act
  )
  SELECT r.id, r.j_kind, r.claimed_by, r.act FROM requeued r
  UNION ALL
  SELECT f.id, f.j_kind, f.claimed_by, f.act FROM failed f;
END;
$function$;
REVOKE ALL ON FUNCTION public."claude_jobs_recover_orphaned"(p_owner text, p_min_age_seconds integer, p_max_attempts integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_jobs_recover_orphaned"(p_owner text, p_min_age_seconds integer, p_max_attempts integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_jobs_unblock()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.claude_jobs SET status='pending', error=NULL WHERE status='blocked_subscription_limit';
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."claude_jobs_unblock"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_jobs_unblock"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_jobs_watchdog()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH swept AS (
    UPDATE public.claude_jobs
    SET status = 'failed', error = 'watchdog: runner did not finish within 45 minutes',
        finished_at = now()
    WHERE status = 'running' AND started_at < now() - interval '45 minutes'
    RETURNING 1
  )
  SELECT count(*)::int FROM swept;
$function$;
REVOKE ALL ON FUNCTION public."claude_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_runner_health(p_lease text DEFAULT 'marketing_intelligence'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'checked_at', now(),
    'lease', (
      SELECT jsonb_build_object(
        'name', l.lease_name, 'owner_id', l.owner_id, 'host', l.host, 'pid', l.pid,
        'acquired_at', l.acquired_at, 'heartbeat_at', l.heartbeat_at,
        'expires_at', l.expires_at, 'released_at', l.released_at,
        'is_live', (l.released_at IS NULL AND l.expires_at > now()),
        'heartbeat_age_seconds', EXTRACT(EPOCH FROM (now() - l.heartbeat_at))::int
      )
      FROM public.claude_runner_lease l WHERE l.lease_name = p_lease
    ),
    'leases', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'name', l.lease_name, 'owner_id', l.owner_id, 'host', l.host, 'pid', l.pid,
        'acquired_at', l.acquired_at, 'heartbeat_at', l.heartbeat_at,
        'expires_at', l.expires_at, 'released_at', l.released_at,
        'is_live', (l.released_at IS NULL AND l.expires_at > now()),
        'heartbeat_age_seconds', EXTRACT(EPOCH FROM (now() - l.heartbeat_at))::int
      ) ORDER BY l.lease_name), '[]'::jsonb)
      FROM public.claude_runner_lease l
    ),
    'queue', (
      SELECT coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb)
      FROM (SELECT status, count(*)::int AS n FROM public.claude_jobs GROUP BY status) s
    ),
    'oldest_pending_age_seconds', (
      SELECT EXTRACT(EPOCH FROM (now() - min(created_at)))::int
      FROM public.claude_jobs WHERE status = 'pending'
    ),
    'current_job', (
      SELECT jsonb_build_object(
        'id', j.id, 'kind', j.kind, 'started_at', j.started_at,
        'claimed_by', j.claimed_by, 'attempts', j.attempts,
        'running_seconds', EXTRACT(EPOCH FROM (now() - j.started_at))::int
      )
      FROM public.claude_jobs j WHERE j.status = 'running'
      ORDER BY j.started_at LIMIT 1
    ),
    'running_jobs', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', j.id, 'kind', j.kind, 'started_at', j.started_at,
        'claimed_by', j.claimed_by,
        'running_seconds', EXTRACT(EPOCH FROM (now() - j.started_at))::int
      ) ORDER BY j.started_at), '[]'::jsonb)
      FROM public.claude_jobs j WHERE j.status = 'running'
    ),
    'failures_24h', (
      SELECT coalesce(jsonb_agg(f), '[]'::jsonb) FROM (
        SELECT kind, count(*)::int AS n,
               left(coalesce((array_agg(error ORDER BY finished_at DESC))[1], ''), 200) AS last_error
        FROM public.claude_jobs
        WHERE status = 'failed' AND finished_at > now() - interval '24 hours'
        GROUP BY kind
      ) f
    ),
    'blocked_count', (
      SELECT count(*)::int FROM public.claude_jobs
      WHERE status = 'failed' AND error ILIKE '%limit%' AND finished_at > now() - interval '24 hours'
    ),
    'last_completed_at', (
      SELECT max(finished_at) FROM public.claude_jobs WHERE status = 'ready'
    ),
    'awaiting_intelligence_posts', (
      SELECT count(*)::int FROM public.mkt_content_posts
      WHERE processing_status = 'awaiting_intelligence'
    )
  );
$function$;
REVOKE ALL ON FUNCTION public."claude_runner_health"(p_lease text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_runner_health"(p_lease text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_runner_lease_acquire(p_lease text, p_owner text, p_host text, p_pid integer, p_ttl_seconds integer DEFAULT 120)
 RETURNS TABLE(acquired boolean, current_owner text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_row public.claude_runner_lease;
BEGIN
  INSERT INTO public.claude_runner_lease AS l (lease_name, owner_id, host, pid, acquired_at, heartbeat_at, expires_at, released_at)
  VALUES (p_lease, p_owner, p_host, p_pid, now(), now(), now() + make_interval(secs => p_ttl_seconds), NULL)
  ON CONFLICT (lease_name) DO UPDATE
    SET owner_id = p_owner, host = p_host, pid = p_pid,
        acquired_at = CASE WHEN l.owner_id = p_owner THEN l.acquired_at ELSE now() END,
        heartbeat_at = now(),
        expires_at = now() + make_interval(secs => p_ttl_seconds),
        released_at = NULL
    -- only the CURRENT owner may renew; anyone else may take over only after expiry
    -- (or after an explicit release).
    WHERE l.owner_id = p_owner OR l.expires_at < now() OR l.released_at IS NOT NULL
  RETURNING * INTO v_row;

  IF v_row.lease_name IS NOT NULL THEN
    RETURN QUERY SELECT true, v_row.owner_id, v_row.expires_at; RETURN;
  END IF;
  -- conflict target matched but the WHERE blocked the update → someone else owns it
  SELECT * INTO v_row FROM public.claude_runner_lease WHERE lease_name = p_lease;
  RETURN QUERY SELECT false, v_row.owner_id, v_row.expires_at;
END $function$;
REVOKE ALL ON FUNCTION public."claude_runner_lease_acquire"(p_lease text, p_owner text, p_host text, p_pid integer, p_ttl_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_runner_lease_acquire"(p_lease text, p_owner text, p_host text, p_pid integer, p_ttl_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_runner_lease_release(p_lease text, p_owner text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.claude_runner_lease
     SET released_at = now(), expires_at = now()
   WHERE lease_name = p_lease AND owner_id = p_owner;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n > 0;
END $function$;
REVOKE ALL ON FUNCTION public."claude_runner_lease_release"(p_lease text, p_owner text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_runner_lease_release"(p_lease text, p_owner text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_runner_lease_status(p_lease text DEFAULT 'marketing_intelligence'::text)
 RETURNS TABLE(lease_name text, owner_id text, host text, pid integer, acquired_at timestamp with time zone, heartbeat_at timestamp with time zone, expires_at timestamp with time zone, is_live boolean, heartbeat_age_seconds integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT l.lease_name, l.owner_id, l.host, l.pid, l.acquired_at, l.heartbeat_at, l.expires_at,
         (l.released_at IS NULL AND l.expires_at > now()) AS is_live,
         EXTRACT(EPOCH FROM (now() - l.heartbeat_at))::int AS heartbeat_age_seconds
  FROM public.claude_runner_lease l WHERE l.lease_name = p_lease;
$function$;
REVOKE ALL ON FUNCTION public."claude_runner_lease_status"(p_lease text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_runner_lease_status"(p_lease text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.claude_runner_sql(p_sql text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('transaction_read_only', 'on', true);
  PERFORM set_config('statement_timeout', '30000', true);
  EXECUTE format('SELECT COALESCE(jsonb_agg(t), ''[]''::jsonb) FROM (%s) t', p_sql) INTO v;
  RETURN v;
END;
$function$;
REVOKE ALL ON FUNCTION public."claude_runner_sql"(p_sql text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."claude_runner_sql"(p_sql text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.clean_text_entry_patch(p_record_id uuid, p_entry_id text, p_patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rows int;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'clean_text_entry_patch: p_patch must be a jsonb object';
  END IF;

  UPDATE public.records r
  SET data = (
        SELECT jsonb_set(r.data, ARRAY['cleaning', (t.idx - 1)::text], t.elem || p_patch)
        FROM jsonb_array_elements(r.data->'cleaning') WITH ORDINALITY AS t(elem, idx)
        WHERE t.elem->>'id' = p_entry_id
        LIMIT 1
      ),
      updated_at = now()
  WHERE r.id = p_record_id
    AND jsonb_typeof(r.data->'cleaning') = 'array'
    AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(r.data->'cleaning') AS e(elem)
      WHERE e.elem->>'id' = p_entry_id
    );

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'clean_text_entry_patch: cleaning entry % not present on record % - draft deleted or entry removed',
      p_entry_id, p_record_id;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public."clean_text_entry_patch"(p_record_id uuid, p_entry_id text, p_patch jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."clean_text_entry_patch"(p_record_id uuid, p_entry_id text, p_patch jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.client_interest_detect_links(p_threshold integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  INSERT INTO public.client_project_interest (client_id, project_id, source, score, chat_wid)
  SELECT i.client_id, i.project_id, 'interest_score', i.score,
         (SELECT v.chat_wid FROM public.v_project_interest v
           WHERE v.client_id = i.client_id AND v.project_id = i.project_id
           ORDER BY v.last_activity_at DESC NULLS LAST LIMIT 1)
    FROM public.v_client_project_interest i
    JOIN public.records cl ON cl.id = i.client_id
   WHERE i.score >= p_threshold
     AND i.message_level IS DISTINCT FROM 'rejected'
     AND COALESCE(cl.data->>'client_stage', '') NOT IN ('خاسر', 'مغلق ناجح', 'يريد إيجار')
     AND NOT EXISTS (SELECT 1 FROM public.client_project_interest x
                      WHERE x.client_id = i.client_id AND x.project_id = i.project_id)
  ON CONFLICT (client_id, project_id, source) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."client_interest_detect_links"(p_threshold integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."client_interest_detect_links"(p_threshold integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.client_option_mark(p_client uuid, p_project uuid, p_status text, p_source text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model uuid;
  v_projects uuid;
  v_id uuid;
  v_data jsonb;
  v_cur text;
  v_name text;
  v_new jsonb;
  v_facts_missing boolean;
BEGIN
  IF p_client IS NULL OR p_project IS NULL THEN RETURN 'skipped:missing_ids'; END IF;
  IF p_status NOT IN ('presented', 'interested', 'not_interested') THEN RETURN 'skipped:bad_status'; END IF;
  SELECT id INTO v_model FROM public.models WHERE name = 'client_property_options' LIMIT 1;
  SELECT id INTO v_projects FROM public.models WHERE name = 'all_projects' LIMIT 1;
  IF v_model IS NULL THEN RETURN 'skipped:no_model'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.records WHERE id = p_client) THEN RETURN 'skipped:no_client'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('client_option:' || p_client::text || ':' || p_project::text));

  SELECT r.id, r.data INTO v_id, v_data
    FROM public.records r
   WHERE r.model_id = v_model
     AND r.data->>'client_id' = p_client::text
     AND r.data->>'source_type' = 'project'
     AND r.data->>'source_id' = p_project::text
   ORDER BY r.created_at
   LIMIT 1;

  IF v_id IS NULL THEN
    SELECT COALESCE(NULLIF(data->>'project_name', ''), data->>'name') INTO v_name
      FROM public.records WHERE id = p_project AND (v_projects IS NULL OR model_id = v_projects);
    IF v_name IS NULL THEN RETURN 'skipped:no_project'; END IF;
    PERFORM public.record_save(v_model, gen_random_uuid(), jsonb_build_object(
      'client_id', p_client::text, 'source_type', 'project', 'source_id', p_project::text,
      'source_name', v_name, 'status', p_status, 'is_main', false,
      'match_score', NULL, 'match_run_id', NULL, 'priority_rank', NULL,
      'added_from', 'ai', 'added_by', NULL, 'sales_notes', '', 'elimination_notes', '',
      'facts', public.client_option_project_facts(p_project),
      'ai_status_source', p_source, 'ai_status_at', now()), NULL, NULL);
    RETURN 'created:' || p_status;
  END IF;

  v_facts_missing := v_data->'facts' IS NULL OR v_data->'facts' = 'null'::jsonb;
  v_cur := COALESCE(NULLIF(v_data->>'status', ''), 'suitable');
  IF v_cur IN ('eliminated', 'reserved', 'closed')
     OR (p_status = 'presented' AND v_cur <> 'suitable')
     OR (p_status = 'interested' AND v_cur IN ('interested', 'main_focus'))
     OR (p_status = 'not_interested' AND v_cur = 'not_interested') THEN
    IF v_facts_missing AND public.client_option_project_facts(p_project) IS NOT NULL THEN
      PERFORM public.record_save(v_model, v_id,
        v_data || jsonb_build_object('facts', public.client_option_project_facts(p_project)), NULL, NULL);
    END IF;
    RETURN 'kept:' || v_cur;
  END IF;

  v_new := v_data || jsonb_build_object('status', p_status, 'ai_status_source', p_source, 'ai_status_at', now());
  IF p_status = 'not_interested' THEN v_new := v_new || jsonb_build_object('is_main', false); END IF;
  IF v_facts_missing THEN v_new := v_new || jsonb_build_object('facts', public.client_option_project_facts(p_project)); END IF;
  PERFORM public.record_save(v_model, v_id, v_new, NULL, NULL);
  RETURN 'updated:' || v_cur || '->' || p_status;
END;
$function$;
REVOKE ALL ON FUNCTION public."client_option_mark"(p_client uuid, p_project uuid, p_status text, p_source text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."client_option_mark"(p_client uuid, p_project uuid, p_status text, p_source text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.client_option_project_facts(p_project uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  d jsonb;
  v_district text;
  v_facts jsonb;
BEGIN
  SELECT data INTO d FROM public.records WHERE id = p_project;
  IF d IS NULL THEN RETURN NULL; END IF;

  SELECT COALESCE(jsonb_object_agg(k, d->k), '{}'::jsonb) INTO v_facts
    FROM unnest(ARRAY[
      'latitude', 'longitude', 'price_range', 'area_range', 'bedroom_range', 'bathroom_range',
      'unit_types', 'unit_count', 'available_units', 'project_type', 'project_status',
      'construction_status', 'preferred_amenities', 'handover_date', 'expected_handover_date'
    ]) AS k
   WHERE d ? k AND d->k <> 'null'::jsonb;

  IF to_regclass('public.districts') IS NOT NULL
     AND COALESCE(d->'location'->>'district', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    EXECUTE 'SELECT name_ar FROM public.districts WHERE id = $1'
      INTO v_district USING (d->'location'->>'district')::uuid;
  END IF;
  v_district := COALESCE(NULLIF(v_district, ''), NULLIF(d->>'preferred_neighborhoods', ''), NULLIF(d->>'district', ''));
  IF v_district IS NOT NULL THEN v_facts := v_facts || jsonb_build_object('district', v_district); END IF;

  IF COALESCE(d->>'city_name', d->>'preferred_city', '') <> '' THEN
    v_facts := v_facts || jsonb_build_object('city', COALESCE(NULLIF(d->>'city_name', ''), d->>'preferred_city'));
  END IF;
  IF COALESCE(d->>'main_image', d->>'image_url', '') <> '' THEN
    v_facts := v_facts || jsonb_build_object('image', COALESCE(NULLIF(d->>'main_image', ''), d->>'image_url'));
  END IF;

  RETURN NULLIF(v_facts, '{}'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public."client_option_project_facts"(p_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."client_option_project_facts"(p_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.client_option_set_main_ai(p_client uuid, p_project uuid, p_source text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model uuid;
  v_id uuid;
  v_data jsonb;
  v_cur text;
BEGIN
  IF p_client IS NULL OR p_project IS NULL THEN RETURN 'skipped:missing_ids'; END IF;
  SELECT id INTO v_model FROM public.models WHERE name = 'client_property_options' LIMIT 1;
  IF v_model IS NULL THEN RETURN 'skipped:no_model'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('client_option_main:' || p_client::text));

  IF EXISTS (SELECT 1 FROM public.records r
              WHERE r.model_id = v_model AND r.data->>'client_id' = p_client::text
                AND (r.data->>'is_main' = 'true' OR r.data->>'status' = 'main_focus')) THEN
    RETURN 'kept:has_main';
  END IF;

  PERFORM public.client_option_mark(p_client, p_project, 'interested', p_source);

  SELECT r.id, r.data INTO v_id, v_data
    FROM public.records r
   WHERE r.model_id = v_model
     AND r.data->>'client_id' = p_client::text
     AND r.data->>'source_type' = 'project'
     AND r.data->>'source_id' = p_project::text
   ORDER BY r.created_at LIMIT 1;
  IF v_id IS NULL THEN RETURN 'skipped:no_option'; END IF;

  v_cur := COALESCE(NULLIF(v_data->>'status', ''), 'suitable');
  IF v_cur IN ('eliminated', 'reserved', 'closed', 'not_interested') THEN RETURN 'kept:' || v_cur; END IF;

  PERFORM public.record_save(v_model, v_id, v_data || jsonb_build_object(
    'is_main', true, 'status', 'main_focus', 'ai_status_source', p_source, 'ai_status_at', now()), NULL, NULL);
  RETURN 'set_main';
END;
$function$;
REVOKE ALL ON FUNCTION public."client_option_set_main_ai"(p_client uuid, p_project uuid, p_source text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."client_option_set_main_ai"(p_client uuid, p_project uuid, p_source text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.client_project_message_signal(p_client uuid, p_project uuid, p_level text, p_quote text, p_source text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_cur text;
BEGIN
  IF p_client IS NULL OR p_project IS NULL THEN RETURN 'skipped:missing_ids'; END IF;
  IF p_level NOT IN ('asked', 'wants', 'rejected') THEN RETURN 'skipped:bad_level'; END IF;
  SELECT level INTO v_cur FROM public.client_project_message_signals
   WHERE client_id = p_client AND project_id = p_project FOR UPDATE;
  IF v_cur = p_level THEN
    UPDATE public.client_project_message_signals
       SET quote = COALESCE(p_quote, quote), source = p_source, updated_at = now()
     WHERE client_id = p_client AND project_id = p_project;
    RETURN 'kept:' || v_cur;
  END IF;
  IF p_level = 'asked' AND v_cur = 'wants' THEN RETURN 'kept:wants'; END IF;
  INSERT INTO public.client_project_message_signals (client_id, project_id, level, quote, source, updated_at)
  VALUES (p_client, p_project, p_level, p_quote, p_source, now())
  ON CONFLICT (client_id, project_id) DO UPDATE
    SET level = EXCLUDED.level, quote = EXCLUDED.quote, source = EXCLUDED.source, updated_at = now();
  RETURN COALESCE(v_cur, 'none') || '->' || p_level;
END;
$function$;
REVOKE ALL ON FUNCTION public."client_project_message_signal"(p_client uuid, p_project uuid, p_level text, p_quote text, p_source text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."client_project_message_signal"(p_client uuid, p_project uuid, p_level text, p_quote text, p_source text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.clients_auto_unretire_on_inbound()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_clients_model_id uuid;
  v_canon text;
BEGIN
  IF NEW.flow IS DISTINCT FROM 'in' THEN
    RETURN NEW;
  END IF;
  v_canon := public.ksa_phone_canon(NEW.from_phone);
  IF v_canon IS NULL OR v_canon = '' THEN
    RETURN NEW;
  END IF;
  SELECT id INTO v_clients_model_id FROM public.models WHERE name = 'clients';
  IF v_clients_model_id IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.records r
  SET data = r.data || jsonb_build_object(
               'is_retired', false,
               'retired_at', NULL,
               'retired_reason', NULL
             )
  WHERE r.model_id = v_clients_model_id
    AND (r.data->>'is_retired')::boolean IS TRUE
    AND public.ksa_phone_canon(r.data->>'phone_number') = v_canon;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."clients_auto_unretire_on_inbound"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."clients_auto_unretire_on_inbound"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.clients_cancel_followups_on_retire()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_clients_model_id uuid;
  v_followups_model_id uuid;
BEGIN
  SELECT id INTO v_clients_model_id   FROM public.models WHERE name = 'clients';
  SELECT id INTO v_followups_model_id FROM public.models WHERE name = 'followups';
  IF v_clients_model_id IS NULL OR v_followups_model_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.model_id <> v_clients_model_id THEN
    RETURN NEW;
  END IF;

  UPDATE public.records f
  SET data = f.data || jsonb_build_object(
               'followup_status', 'cancelled',
               'cancel_reason', 'client_retired',
               'cancelled_at', to_char((now() AT TIME ZONE 'Asia/Riyadh')::date, 'YYYY-MM-DD'),
               'cancelled_by_system', true,
               'cancelled_by_event_type', 'client_retired'
             )
  WHERE f.model_id = v_followups_model_id
    AND f.data->>'client_id' = NEW.id::text
    AND COALESCE(NULLIF(f.data->>'followup_status',''),'open') IN ('open','in_progress','scheduled');

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."clients_cancel_followups_on_retire"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."clients_cancel_followups_on_retire"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.conflict_storm_candidates(p_version integer)
 RETURNS TABLE(record_id uuid, model_id uuid, model_name text, version integer, updated_at timestamp with time zone, stale interval)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
  SELECT r.id, r.model_id, m.name, r.version, r.updated_at, now() - r.updated_at
  FROM public.records r
  LEFT JOIN public.models m ON m.id = r.model_id
  WHERE r.version = p_version
  ORDER BY r.updated_at ASC;
$function$;
REVOKE ALL ON FUNCTION public."conflict_storm_candidates"(p_version integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."conflict_storm_candidates"(p_version integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.conflict_storm_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_rollbacks      bigint;
  v_prev_rollbacks bigint;
  v_prev_at        timestamptz;
  v_secs           numeric;
  v_rate           numeric := 0;
  v_aborted        int;
  v_active         int;
  v_recent         timestamptz;
  v_alert          bigint;
  v_storm          boolean := false;
  v_offenders      jsonb;
  v_storm_minutes  numeric;
  c_threshold      numeric := 75;
  v_auto_killed    jsonb := '[]'::jsonb;
BEGIN
  SELECT sum(xact_rollback) INTO v_rollbacks
  FROM pg_stat_database WHERE datname = current_database();

  SELECT last_rollbacks, last_at INTO v_prev_rollbacks, v_prev_at
  FROM public.conflict_sweep_state WHERE id;

  IF v_prev_rollbacks IS NOT NULL THEN
    v_secs := greatest(extract(epoch FROM (now() - v_prev_at)), 1);
    v_rate := greatest(v_rollbacks - v_prev_rollbacks, 0) / v_secs;
  END IF;

  INSERT INTO public.conflict_sweep_state (id, last_rollbacks, last_at)
  VALUES (true, v_rollbacks, now())
  ON CONFLICT (id) DO UPDATE
    SET last_rollbacks = EXCLUDED.last_rollbacks, last_at = EXCLUDED.last_at;

  SELECT
    count(*) FILTER (WHERE state = 'idle in transaction (aborted)'),
    count(*) FILTER (WHERE state = 'active')
  INTO v_aborted, v_active
  FROM pg_stat_activity
  WHERE backend_type = 'client backend'
    AND query ILIKE '%p_expected_version%';

  v_storm := v_prev_rollbacks IS NOT NULL AND v_rate >= c_threshold;

  BEGIN
    INSERT INTO public.conflict_rate_samples (sampled_at, rollback_rate, aborted, active, storm)
    VALUES (now(), round(v_rate, 1), v_aborted, v_active, v_storm);
    DELETE FROM public.conflict_rate_samples       WHERE sampled_at   < now() - interval '30 days';
    DELETE FROM public.conflict_telemetry_buckets  WHERE bucket_start < now() - interval '14 days';
  EXCEPTION WHEN others THEN
    RAISE WARNING 'conflict_storm_sweep telemetry persist/prune failed (non-fatal): % %', SQLSTATE, SQLERRM;
  END;

  IF NOT v_storm THEN
    RETURN jsonb_build_object('storm', false, 'rollback_rate', round(v_rate, 1),
                              'aborted', coalesce(v_aborted, 0), 'active', coalesce(v_active, 0));
  END IF;

  SELECT coalesce(jsonb_agg(o), '[]'::jsonb) INTO v_offenders
  FROM (
    SELECT service, session_id, tab_id, build_id, record_id, model_id, reject_reason,
           sum(count) AS conflicts
    FROM public.conflict_telemetry_buckets
    WHERE bucket_start >= now() - interval '60 seconds'
    GROUP BY 1,2,3,4,5,6,7
    ORDER BY conflicts DESC LIMIT 5
  ) o;

  SELECT round(extract(epoch FROM (now() - max(sampled_at))) / 60, 1) INTO v_storm_minutes
  FROM public.conflict_rate_samples WHERE NOT storm;

  DECLARE
    v_target       uuid;
    v_target_model uuid;
    v_target_ver   int;
    v_top_age      bigint;
    v_next_age     bigint;
    v_gap          bigint;
    v_recent_ns    timestamptz;
  BEGIN
    SELECT id, model_id, version, age(xmax)::bigint
      INTO v_target, v_target_model, v_target_ver, v_top_age
    FROM records
    WHERE xmax <> '0'::xid
    ORDER BY age(xmax) ASC
    LIMIT 1;

    IF v_target IS NOT NULL THEN
      SELECT age(xmax)::bigint INTO v_next_age
      FROM records
      WHERE xmax <> '0'::xid AND id <> v_target
      ORDER BY age(xmax) ASC
      LIMIT 1;

      v_gap := COALESCE(v_next_age, v_top_age) - v_top_age;

      IF v_gap >= 50000
         AND NOT EXISTS (SELECT 1 FROM public.record_save_blocks b
                          WHERE b.record_id = v_target AND b.blocked_until > now()) THEN
        INSERT INTO public.record_save_blocks (record_id, model_id, blocked_until, reason, created_by, mode)
        VALUES (v_target, v_target_model, now() + interval '30 minutes',
                format('auto noop_stale: hammered record (version frozen at %s, xmax %s xids ahead of field) during %s rollbacks/s storm',
                       v_target_ver, v_gap, round(v_rate,1)),
                'auto_noop_stale', 'noop_stale')
        ON CONFLICT (record_id) DO UPDATE
          SET blocked_until = EXCLUDED.blocked_until, reason = EXCLUDED.reason,
              model_id = COALESCE(public.record_save_blocks.model_id, EXCLUDED.model_id),
              created_at = now(), created_by = 'auto_noop_stale', mode = 'noop_stale';

        v_auto_killed := jsonb_build_array(jsonb_build_object(
          'record_id', v_target, 'model_id', v_target_model,
          'frozen_version', v_target_ver, 'xmax_gap', v_gap));

        SELECT max(created_at) INTO v_recent_ns FROM public.system_alerts
         WHERE kind = 'conflict_auto_noop_stale'
           AND detail->>'record_id' = v_target::text
           AND created_at > now() - interval '30 minutes';
        IF v_recent_ns IS NULL THEN
          INSERT INTO public.system_alerts (kind, severity, detail)
          VALUES ('conflict_auto_noop_stale', 'critical', jsonb_build_object(
            'record_id', v_target, 'model_id', v_target_model, 'frozen_version', v_target_ver,
            'xmax_gap', v_gap, 'rollback_rate_per_sec', round(v_rate,1),
            'action', 'auto noop_stale block for 30m: stale writers now succeed-without-writing so their retry loop ends; automation + in-version writes are unaffected',
            'note', 'if this record must NOT be write-suppressed, DELETE its record_save_blocks row. Identify the client from the record_save_conflict Postgres log line (session/build/ip) and, if it is one runaway session, revoke it.'));
        END IF;
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'conflict_storm_sweep auto-kill failed (non-fatal): % %', SQLSTATE, SQLERRM;
  END;

  SELECT max(created_at) INTO v_recent
  FROM public.system_alerts
  WHERE kind = 'conflict_storm'
    AND created_at > now() - CASE WHEN coalesce(v_storm_minutes, 0) > 60
                                  THEN interval '60 minutes'
                                  ELSE interval '10 minutes' END;

  IF v_recent IS NULL THEN
    INSERT INTO public.system_alerts (kind, severity, detail)
    VALUES ('conflict_storm', 'critical', jsonb_build_object(
      'rollback_rate_per_sec', round(v_rate, 1),
      'storm_run_minutes', v_storm_minutes,
      'aborted_record_save_backends', v_aborted,
      'active_record_save_backends', v_active,
      'top_offenders', v_offenders,
      'auto_killed', v_auto_killed,
      'runbook',
        'record_save version-conflict storm. The sweep AUTO-noop_stale-blocks the dominant hammered record (see auto_killed); ' ||
        'that alone collapses most storms. If auto_killed is EMPTY, no single record dominated — find the hot record: ' ||
        'SELECT id,version,xmax FROM records WHERE xmax<>0 ORDER BY age(xmax) LIMIT 5, then INSERT a record_save_blocks row ' ||
        'with mode=''noop_stale''. If ONE session is the source (see the record_save_conflict Postgres log line), revoke it.'
    ))
    RETURNING id INTO v_alert;
  END IF;

  RETURN jsonb_build_object('storm', true, 'rollback_rate', round(v_rate, 1),
                            'storm_run_minutes', v_storm_minutes,
                            'aborted', coalesce(v_aborted, 0), 'active', coalesce(v_active, 0),
                            'top_offenders', v_offenders,
                            'auto_killed', v_auto_killed,
                            'alert_id', v_alert);
END;
$function$;
REVOKE ALL ON FUNCTION public."conflict_storm_sweep"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."conflict_storm_sweep"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.content_ad_readiness(p_content_id uuid, p_execution_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_c       public.mos_content%ROWTYPE;
  v_ex      public.mos_campaign_executions%ROWTYPE;
  v_b       jsonb := '[]'::jsonb;
  v_sq      uuid;
  v_ve      uuid;
  v_sqk     text;
  v_vek     text;
  v_dest    text;
  v_budget  numeric;
  v_slate   int;
  v_active  int;
  v_aud     text;
BEGIN
  SELECT * INTO v_c FROM public.mos_content WHERE id = p_content_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:CONTENT_NOT_FOUND %', p_content_id USING ERRCODE = 'no_data_found';
  END IF;

  SELECT al.asset_id INTO v_sq FROM public.mos_asset_links al
   WHERE al.content_id = p_content_id AND al.role = 'final_square' AND al.superseded_at IS NULL;
  SELECT al.asset_id INTO v_ve FROM public.mos_asset_links al
   WHERE al.content_id = p_content_id AND al.role = 'final_vertical' AND al.superseded_at IS NULL;

  IF v_sq IS NULL THEN
    v_b := v_b || jsonb_build_object('code','final_square',
      'label_ar','ينقص التصميم المربّع (١:١ للفيد)','label_en','The square 1:1 design (feed) is missing');
  END IF;
  IF v_ve IS NULL THEN
    v_b := v_b || jsonb_build_object('code','final_vertical',
      'label_ar','ينقص التصميم الطولي (٩:١٦ للستوري والريلز)','label_en','The vertical 9:16 design (stories / reels) is missing');
  END IF;
  IF v_sq IS NOT NULL AND v_ve IS NOT NULL THEN
    SELECT CASE WHEN a.kind = 'video' OR COALESCE(a.mime_type,'') LIKE 'video/%' THEN 'video' ELSE 'image' END
      INTO v_sqk FROM public.mos_assets a WHERE a.id = v_sq;
    SELECT CASE WHEN a.kind = 'video' OR COALESCE(a.mime_type,'') LIKE 'video/%' THEN 'video' ELSE 'image' END
      INTO v_vek FROM public.mos_assets a WHERE a.id = v_ve;
    IF v_sqk IS DISTINCT FROM v_vek THEN
      v_b := v_b || jsonb_build_object('code','slots_same_kind',
        'label_ar','التصميمان من نوعين مختلفين (صورة وفيديو) — يجب أن يكونا من النوع نفسه',
        'label_en','The two slots are different media kinds (image vs video) — they must match');
    END IF;
  END IF;

  -- EXACT string comparison against caption_confirmed_text — the same rule
  -- workflow_advance_role_path enforces and mos_content_v exposes. ONE rule.
  IF NULLIF(v_c.data ->> 'caption', '') IS NULL
     OR v_c.data ->> 'caption_confirmed_text' IS DISTINCT FROM v_c.data ->> 'caption' THEN
    v_b := v_b || jsonb_build_object('code','caption_approved',
      'label_ar','النص الإعلاني غير مؤكَّد على نسخته الحالية','label_en','The caption is not confirmed for its current version');
  END IF;

  IF v_c.project_id IS NULL AND COALESCE(jsonb_array_length(v_c.project_ids), 0) = 0 THEN
    v_b := v_b || jsonb_build_object('code','project_linked',
      'label_ar','المحتوى غير مرتبط بمشروع','label_en','The content is not linked to a project');
  END IF;
  IF v_c.campaign_id IS NULL THEN
    v_b := v_b || jsonb_build_object('code','campaign_linked',
      'label_ar','المحتوى غير مرتبط بحملة','label_en','The content is not linked to a campaign');
  END IF;

  IF p_execution_id IS NOT NULL THEN
    SELECT * INTO v_ex FROM public.mos_campaign_executions WHERE id = p_execution_id;
  ELSIF v_c.campaign_id IS NOT NULL THEN
    SELECT * INTO v_ex FROM public.mos_campaign_executions
     WHERE campaign_id = v_c.campaign_id AND platform = 'meta' AND archived_at IS NULL
     ORDER BY created_at LIMIT 1;
  END IF;

  IF v_ex.id IS NULL THEN
    v_b := v_b || jsonb_build_object('code','meta_execution_linked',
      'label_ar','لا توجد حملة ميتا فرعية مرتبطة','label_en','No Meta child campaign is linked');
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.mos_ad_sets s
                    WHERE s.execution_id = v_ex.id AND s.archived_at IS NULL) THEN
      v_b := v_b || jsonb_build_object('code','ad_set_linked',
        'label_ar','لا توجد مجموعة إعلانية في الحملة الفرعية','label_en','The child campaign has no ad set');
    ELSIF EXISTS (SELECT 1 FROM public.mos_ad_sets s
                   WHERE s.execution_id = v_ex.id AND s.archived_at IS NULL
                     AND s.placement_variant = 'feed' AND s.pair_id IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM public.mos_ad_sets s2
                                      WHERE s2.pair_id = s.pair_id AND s2.placement_variant = 'story'
                                        AND s2.archived_at IS NULL)) THEN
      v_b := v_b || jsonb_build_object('code','ad_set_pair_complete',
        'label_ar','مجموعة الستوري المرافقة غير موجودة','label_en','The paired story ad set is missing');
    END IF;

    v_budget := COALESCE(v_ex.budget,
                         (v_ex.platform_settings ->> 'daily_budget')::numeric,
                         (v_ex.platform_settings ->> 'lifetime_budget')::numeric);
    IF COALESCE(v_budget, 0) <= 0 THEN
      v_b := v_b || jsonb_build_object('code','budget_set',
        'label_ar','لم تُحدَّد ميزانية للحملة الفرعية','label_en','The child campaign has no budget');
    END IF;

    v_dest := v_ex.platform_settings ->> 'destination_type';
    IF NULLIF(v_dest, '') IS NULL THEN
      v_b := v_b || jsonb_build_object('code','destination_valid',
        'label_ar','وجهة الإعلان غير محددة','label_en','The ad destination is not set');
    ELSIF v_dest = 'WEBSITE'
          AND NULLIF((SELECT destination_url FROM public.mos_campaigns WHERE id = v_ex.campaign_id), '') IS NULL THEN
      v_b := v_b || jsonb_build_object('code','destination_valid',
        'label_ar','وجهة الإعلان موقع إلكتروني بدون رابط','label_en','Website destination with no URL');
    END IF;

    IF v_dest = 'WHATSAPP'
       AND NOT EXISTS (SELECT 1 FROM public.mos_execution_ads a
                        WHERE a.archived_at IS NULL
                          AND a.creative ->> 'cta' = 'WHATSAPP_MESSAGE') THEN
      v_b := v_b || jsonb_build_object('code','welcome_template',
        'label_ar','لا يوجد إعلان واتساب سابق لنسخ رسالة الترحيب منه','label_en','No existing WhatsApp ad to duplicate the welcome message from');
    END IF;

    v_slate := COALESCE((v_ex.refresh_policy ->> 'slate_size')::int,
                        ((SELECT value FROM public.mos_settings WHERE key = 'refresh_policy') ->> 'slate_size')::int,
                        5);
    SELECT count(*) INTO v_active FROM public.mos_creative_slots sl
     WHERE sl.execution_id = v_ex.id AND sl.status IN ('active','ready','producing','reserved');
    IF NOT EXISTS (SELECT 1 FROM public.mos_creative_slots sl
                    WHERE sl.execution_id = v_ex.id AND sl.content_id = p_content_id
                      AND sl.status <> 'released')
       AND v_active >= v_slate THEN
      v_b := v_b || jsonb_build_object('code','creative_slot_available',
        'label_ar','لا توجد خانة إبداعية شاغرة في هذه الحملة الفرعية','label_en','No free creative slot on this child campaign');
    END IF;
  END IF;

  SELECT COALESCE(
           (SELECT a.meta_saved_audience_id FROM public.mos_audiences a
             JOIN public.mos_campaigns cm ON cm.audience_id = a.id
            WHERE cm.id = v_c.campaign_id),
           ((SELECT value FROM public.mos_settings WHERE key = 'meta_push') ->> 'saved_audience_id'))
    INTO v_aud;
  IF NULLIF(v_aud, '') IS NULL THEN
    v_b := v_b || jsonb_build_object('code','saved_audience',
      'label_ar','لا توجد شريحة جمهور محفوظة','label_en','No saved audience is configured');
  END IF;

  RETURN jsonb_build_object('ok', jsonb_array_length(v_b) = 0, 'blockers', v_b,
                            'content_id', p_content_id, 'execution_id', v_ex.id);
END $function$;
REVOKE ALL ON FUNCTION public."content_ad_readiness"(p_content_id uuid, p_execution_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."content_ad_readiness"(p_content_id uuid, p_execution_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.content_revise(p_content_id uuid, p_scope text[], p_note text, p_event_id uuid DEFAULT NULL::uuid, p_request_hash text DEFAULT NULL::text, p_request_snapshot jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_c      public.mos_content%ROWTYPE;
  v_last   public.mos_content_approvals%ROWTYPE;
  v_scope  text[] := ARRAY[]::text[];
  v_next   text;
  v_round  int;
  v_actor  uuid := public.wassell_app_user_id(auth.uid());
  v_wh     text; v_dh text; v_ch text;
  v_ver    uuid; v_new uuid; v_step jsonb; v_replay jsonb; v_out jsonb;
BEGIN
  PERFORM public.mos_ledger_lock();
  IF NULLIF(btrim(COALESCE(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOS:NOTE_REQUIRED' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mos_can('revise_approved_content') THEN
    RAISE EXCEPTION 'MOS:NOT_ALLOWED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_replay := public.mos_completion_replay(p_event_id, 'content.revise', NULL, p_request_hash, v_actor);
  IF v_replay IS NOT NULL THEN RETURN v_replay; END IF;

  SELECT * INTO v_c FROM public.mos_content WHERE id = p_content_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MOS:CONTENT_NOT_FOUND %', p_content_id USING ERRCODE = 'no_data_found';
  END IF;

  v_wh := public.mos_content_writing_hash(p_content_id);
  v_dh := public.mos_content_design_hash(p_content_id);
  v_ch := public.mos_caption_hash(v_c.data ->> 'caption');

  SELECT * INTO v_last FROM public.mos_content_approvals WHERE content_id = p_content_id ORDER BY approved_at DESC LIMIT 1;
  IF v_last.id IS NOT NULL THEN
    IF v_last.writing_hash IS DISTINCT FROM v_wh THEN v_scope := v_scope || 'writing'::text; END IF;
    IF v_last.design_hash  IS DISTINCT FROM v_dh THEN v_scope := v_scope || 'design'::text;  END IF;
    IF v_last.caption_hash IS DISTINCT FROM v_ch THEN v_scope := v_scope || 'caption'::text; END IF;
  END IF;
  IF p_scope IS NOT NULL THEN
    SELECT array_agg(DISTINCT s) INTO v_scope FROM unnest(COALESCE(v_scope, ARRAY[]::text[]) || p_scope) s WHERE s IS NOT NULL;
  END IF;
  IF COALESCE(array_length(v_scope, 1), 0) = 0 THEN v_scope := ARRAY['caption']; END IF;

  IF 'writing' = ANY (v_scope)
     AND EXISTS (SELECT 1 FROM public.mos_content_types ct
                  WHERE ct.id = v_c.content_type_id AND COALESCE(array_length(ct.design_fields,1),0) > 0)
     AND NOT ('design' = ANY (v_scope)) THEN
    v_scope := v_scope || 'design_affecting'::text;
  END IF;

  v_next := CASE
    WHEN 'writing' = ANY (v_scope) OR 'design_affecting' = ANY (v_scope) OR 'caption' = ANY (v_scope) THEN 'writing_review'
    WHEN 'design' = ANY (v_scope) THEN 'design_writer_review'
    ELSE 'writing_review' END;

  IF 'caption' = ANY (v_scope) THEN
    UPDATE public.mos_content
       SET data = ((((data - 'caption_confirmed_text') - 'caption_confirmed_at') - 'caption_confirmed_hash') - 'caption_confirmed_by_writer_at')
     WHERE id = p_content_id;
  END IF;

  v_round := COALESCE((SELECT max(round) FROM public.workflow_role_tasks
                        WHERE subject_table = 'mos_content' AND subject_id = p_content_id), 0) + 1;

  UPDATE public.mos_content
     SET data = data || jsonb_build_object('revision', jsonb_build_object(
                  'round', v_round, 'scope', to_jsonb(v_scope), 'note', p_note, 'opened_at', now(),
                  'skip_steps', CASE WHEN v_scope = ARRAY['caption'] THEN jsonb_build_array('design','design_writer_review') ELSE '[]'::jsonb END)),
         on_hold_at = NULL, rejected_at = NULL
   WHERE id = p_content_id;

  INSERT INTO public.mos_content_events (content_id, kind, actor_user_id, detail)
  VALUES (p_content_id, 'revision_opened', v_actor,
          jsonb_build_object('scope', to_jsonb(v_scope), 'note', p_note, 'round', v_round,
                             'writing_hash', v_wh, 'design_hash', v_dh, 'caption_hash', v_ch));

  SELECT t.id INTO v_new FROM public.workflow_role_tasks t
   WHERE t.subject_table = 'mos_content' AND t.subject_id = p_content_id
     AND t.status = 'open' AND t.step_key = v_next AND t.round = v_round LIMIT 1;

  IF v_new IS NULL THEN
    UPDATE public.workflow_role_tasks
       SET status = 'done', result = 'changes_requested', note = p_note,
           closed_at = now(), closed_by_user_id = v_actor, offered_to_user_id = NULL, offered_at = NULL
     WHERE subject_table = 'mos_content' AND subject_id = p_content_id AND status = 'open';

    SELECT c.workflow_version_id INTO v_ver FROM public.mos_content c WHERE c.id = p_content_id;
    SELECT e.elem INTO v_step
      FROM public.workflow_versions v, LATERAL jsonb_array_elements(v.definition -> 'metadata' -> 'steps') e(elem)
     WHERE v.id = v_ver AND e.elem ->> 'key' = v_next LIMIT 1;
    IF v_step IS NOT NULL THEN
      v_new := public.mos_task_open_step('mos_content', p_content_id, v_ver, v_step, v_round);
    END IF;
  END IF;

  v_out := jsonb_build_object('scope', to_jsonb(v_scope), 'next_step', v_next, 'round', v_round,
                              'opened_task_id', v_new, 'event_id', p_event_id);
  IF p_event_id IS NOT NULL THEN
    INSERT INTO public.mos_completion_events
      (event_id, operation, task_id, subject_table, subject_id, actor_user_id, request_hash, request_snapshot, outcome)
    VALUES (p_event_id, 'content.revise', NULL, 'mos_content', p_content_id, v_actor,
            COALESCE(p_request_hash, ''), COALESCE(p_request_snapshot, '{}'::jsonb), v_out);
  END IF;
  IF v_step IS NOT NULL THEN PERFORM public.mos_refill_request(ARRAY[v_step ->> 'role_key']); END IF;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public."content_revise"(p_content_id uuid, p_scope text[], p_note text, p_event_id uuid, p_request_hash text, p_request_snapshot jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."content_revise"(p_content_id uuid, p_scope text[], p_note text, p_event_id uuid, p_request_hash text, p_request_snapshot jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.creative_asset_backfill_targets(p_kind text, p_limit integer DEFAULT 50)
 RETURNS TABLE(file_id uuid, storage_bucket text, storage_path text, mime_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH linked AS (
  SELECT l.file_id, l.record_id AS project_id
    FROM public.file_links l JOIN public.models m ON m.id = l.model_id
   WHERE m.name = 'all_projects'
   GROUP BY l.file_id, l.record_id
),
per_file AS (
  SELECT l.file_id,
         bool_or(EXISTS (SELECT 1 FROM public.mos_campaigns c, jsonb_array_elements_text(c.project_ids) pid
            WHERE c.status = 'active' AND pid = l.project_id::text)) AS has_active_campaign
    FROM linked l GROUP BY l.file_id
)
SELECT f.id, f.storage_bucket, f.storage_path, f.mime_type
  FROM per_file
  JOIN public.files f ON f.id = per_file.file_id
  LEFT JOIN public.files_rights_v rv ON rv.file_id = f.id
 WHERE f.kind = 'image' AND f.archived_at IS NULL
   AND ((p_kind = 'meta' AND (f.width_px IS NULL OR f.dominant_colors IS NULL))
        OR (p_kind = 'enrich' AND f.visual_meta_version IS DISTINCT FROM 'enrich-v2'))
 ORDER BY
   CASE WHEN p_kind = 'enrich' THEN per_file.has_active_campaign END DESC NULLS LAST,
   CASE WHEN p_kind = 'enrich' THEN COALESCE(rv.rights_verified, false) END DESC NULLS LAST,
   f.created_at DESC
 LIMIT GREATEST(COALESCE(p_limit, 50), 0);
$function$;
REVOKE ALL ON FUNCTION public."creative_asset_backfill_targets"(p_kind text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."creative_asset_backfill_targets"(p_kind text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.creative_backfill_run_finish(p_run_id uuid, p_status text, p_processed integer, p_failed integer, p_cost_usd numeric, p_note text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.creative_backfill_runs
     SET status = COALESCE(p_status, 'completed'), processed = COALESCE(p_processed, processed),
         failed = COALESCE(p_failed, failed), cost_usd = COALESCE(p_cost_usd, cost_usd),
         note = COALESCE(p_note, note), finished_at = now()
   WHERE id = p_run_id AND status = 'running';
$function$;
REVOKE ALL ON FUNCTION public."creative_backfill_run_finish"(p_run_id uuid, p_status text, p_processed integer, p_failed integer, p_cost_usd numeric, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."creative_backfill_run_finish"(p_run_id uuid, p_status text, p_processed integer, p_failed integer, p_cost_usd numeric, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.creative_backfill_run_start(p_kind text, p_tier integer, p_worker_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.creative_backfill_runs (kind, tier, worker_id) VALUES (p_kind, p_tier, p_worker_id) RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."creative_backfill_run_start"(p_kind text, p_tier integer, p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."creative_backfill_run_start"(p_kind text, p_tier integer, p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.creative_candidate_assets(p_project_id uuid, p_limit integer DEFAULT 40)
 RETURNS TABLE(file_id uuid, original_name text, primary_category text, document_type text, link_role text, asset_nature text, acquisition_source text, usage_rights text, rights_provenance text, rights_verified boolean, production_state text, aspect_ratio text, width_px integer, height_px integer, ai_description text, tags text[], subjects text[], dominant_colors jsonb, has_text boolean, headline_space text, storage_bucket text, storage_path text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH linked AS (
  SELECT DISTINCT ON (l.file_id) l.file_id, l.role AS link_role
    FROM public.file_links l JOIN public.models m ON m.id = l.model_id
   WHERE m.name = 'all_projects' AND l.record_id = p_project_id
   ORDER BY l.file_id, (l.role = 'attachment'), l.role
)
SELECT f.id, f.original_name, f.primary_category, f.document_type, linked.link_role, f.asset_nature, f.acquisition_source,
       f.usage_rights, rv.rights_provenance, COALESCE(rv.rights_verified, false) AS rights_verified,
       f.production_state, f.aspect_ratio, f.width_px, f.height_px, f.ai_description, f.tags,
       (SELECT COALESCE(array_agg(s.subject), '{}'::text[]) FROM public.file_subjects s WHERE s.file_id = f.id) AS subjects,
       f.dominant_colors, f.has_text, f.headline_space, f.storage_bucket, f.storage_path, f.created_at
  FROM linked
  JOIN public.files f ON f.id = linked.file_id
  LEFT JOIN public.files_rights_v rv ON rv.file_id = f.id
 WHERE f.kind = 'image' AND f.archived_at IS NULL
   AND (f.usage_rights IS NULL OR f.usage_rights NOT IN ('restricted','do_not_use'))
 ORDER BY
   (COALESCE(rv.rights_verified, false) AND f.usage_rights IN ('approved','use_after_edit')) DESC,
   (f.acquisition_source IN ('developer','internal')) DESC,
   (f.production_state = 'raw') DESC,
   (f.asset_nature IN ('real','cgi_render')) DESC,
   f.created_at DESC
 LIMIT GREATEST(COALESCE(p_limit, 40), 0);
$function$;
REVOKE ALL ON FUNCTION public."creative_candidate_assets"(p_project_id uuid, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."creative_candidate_assets"(p_project_id uuid, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.creative_design_read_targets(p_subject_kind text, p_level text, p_rule_version text, p_model_used text, p_tier integer, p_limit integer)
 RETURNS TABLE(subject_kind text, subject_id uuid, post_id uuid, slide_index integer, organization_id uuid, stored_url text, post_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH base AS (
  SELECT p.id AS post_id, p.organization_id, p.post_type, p.published_at, o.org_type, e.primary_project_id,
         (e.result->>'is_general_branding')::boolean AS is_general_branding
    FROM public.mkt_content_posts p
    JOIN public.mkt_organizations o ON o.id = p.organization_id
    LEFT JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
   WHERE p.post_type IN ('image','carousel')
),
tiered AS (
  SELECT b.*, CASE
           WHEN b.org_type = 'internal' THEN 5
           WHEN b.primary_project_id IS NOT NULL AND b.is_general_branding IS DISTINCT FROM true THEN 1
           WHEN b.is_general_branding IS DISTINCT FROM true AND b.published_at > now() - interval '12 months' THEN 2
           WHEN b.post_type = 'carousel' THEN 3
           ELSE 4 END AS tier
    FROM base b
),
cand AS (
  SELECT (CASE WHEN t.org_type = 'internal' THEN 'wassel_file' ELSE 'competitor_media' END) AS subject_kind,
         m.id AS subject_id, t.post_id, m.carousel_index AS slide_index, t.organization_id, m.stored_url, t.post_type, t.tier, t.published_at
    FROM tiered t
    JOIN public.mkt_content_media m ON m.content_post_id = t.post_id AND m.media_kind = 'image' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
   WHERE p_level = 'slide'
  UNION ALL
  SELECT (CASE WHEN t.org_type = 'internal' THEN 'wassel_content' ELSE 'competitor_post' END),
         t.post_id, t.post_id, NULL::int, t.organization_id,
         (SELECT m.stored_url FROM public.mkt_content_media m WHERE m.content_post_id = t.post_id AND m.media_kind = 'image' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL ORDER BY m.carousel_index LIMIT 1),
         t.post_type, t.tier, t.published_at
    FROM tiered t
   WHERE p_level = 'post'
     AND EXISTS (SELECT 1 FROM public.mkt_content_media m WHERE m.content_post_id = t.post_id AND m.media_kind = 'image' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL)
)
SELECT c.subject_kind, c.subject_id, c.post_id, c.slide_index, c.organization_id, c.stored_url, c.post_type
  FROM cand c
 WHERE c.tier = p_tier
   AND (p_subject_kind IS NULL OR c.subject_kind = p_subject_kind)
   AND NOT EXISTS (SELECT 1 FROM public.visual_design_reads v
          WHERE v.subject_kind = c.subject_kind AND v.subject_id = c.subject_id AND v.level = p_level AND v.model_used = p_model_used AND v.rule_version = p_rule_version)
 ORDER BY c.published_at DESC NULLS LAST, c.subject_id
 LIMIT GREATEST(p_limit, 0);
$function$;
REVOKE ALL ON FUNCTION public."creative_design_read_targets"(p_subject_kind text, p_level text, p_rule_version text, p_model_used text, p_tier integer, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."creative_design_read_targets"(p_subject_kind text, p_level text, p_rule_version text, p_model_used text, p_tier integer, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.data_migration_job_cancel(p_record_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.data_migration_jobs
       SET status      = 'cancelled',
           finished_at = now()
     WHERE migration_record_id = p_record_id
       AND status IN ('queued','running')
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."data_migration_job_cancel"(p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."data_migration_job_cancel"(p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.data_migration_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, migration_record_id uuid, user_id uuid, kind text, payload jsonb, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  UPDATE public.data_migration_jobs
     SET status     = 'running',
         worker_id  = p_worker_id,
         started_at = now(),
         attempts   = data_migration_jobs.attempts + 1
   WHERE id = (
     SELECT id
       FROM public.data_migration_jobs
      WHERE status = 'queued'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
   )
   RETURNING id, migration_record_id, user_id, kind, payload, attempts;
$function$;
REVOKE ALL ON FUNCTION public."data_migration_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."data_migration_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.data_migration_job_complete(p_job_id uuid, p_result jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.data_migration_jobs
       SET status        = 'done',
           finished_at   = now(),
           result        = p_result,
           error_message = NULL
     WHERE id = p_job_id
       AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."data_migration_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."data_migration_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.data_migration_job_enqueue(p_record_id uuid, p_user_id uuid, p_kind text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.data_migration_jobs (migration_record_id, user_id, kind, payload)
  VALUES (p_record_id, p_user_id, p_kind, COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (migration_record_id) WHERE status IN ('queued','running') DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id
      FROM public.data_migration_jobs
     WHERE migration_record_id = p_record_id
       AND status IN ('queued','running')
     ORDER BY created_at DESC
     LIMIT 1;
  END IF;

  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."data_migration_job_enqueue"(p_record_id uuid, p_user_id uuid, p_kind text, p_payload jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."data_migration_job_enqueue"(p_record_id uuid, p_user_id uuid, p_kind text, p_payload jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.data_migration_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.data_migration_jobs
       SET status        = 'failed',
           finished_at   = now(),
           error_message = p_error
     WHERE id = p_job_id
       AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."data_migration_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."data_migration_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.data_migration_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_count   int := 0;
  v_tmp     int := 0;
  v_orphans int := 0;
  v_dm_model uuid;
  c_orphan_grace interval := interval '30 minutes';
  v_msg   text := 'The migration worker did not finish within 45 minutes — it likely crashed mid-run. Press Retry to try again.';
  v_orphan_msg text := 'No active migration job was found while this record was still busy — the worker crashed or a tab closed mid-run. Cleaned up by the watchdog; press Retry to run again.';
BEGIN
  -- Phase 1 (UNCHANGED): jobs stuck 'running' > 45 min
  CREATE TEMP TABLE _stale_dmj ON COMMIT DROP AS
    SELECT id, migration_record_id, kind
      FROM public.data_migration_jobs
     WHERE status = 'running'
       AND started_at < now() - interval '45 minutes';

  UPDATE public.data_migration_jobs j
     SET status = 'failed', finished_at = now(), error_message = v_msg
    FROM _stale_dmj s
   WHERE j.id = s.id;

  UPDATE public.records r
     SET data = r.data || jsonb_build_object('status','failed','error_message',v_msg,'phase',NULL),
         updated_at = now()
    FROM _stale_dmj s
   WHERE r.id = s.migration_record_id
     AND s.kind = 'extract'
     AND COALESCE(r.data->>'status','') = 'extracting';

  UPDATE public.records r
     SET data = r.data || jsonb_build_object('prep_busy',false,'error_message',v_msg),
         updated_at = now()
    FROM _stale_dmj s
   WHERE r.id = s.migration_record_id
     AND s.kind = 'plan'
     AND COALESCE((r.data->>'prep_busy')::boolean, false) = true;

  UPDATE public.records r
     SET data = r.data || jsonb_build_object('discuss_busy',false,'error_message',v_msg),
         updated_at = now()
    FROM _stale_dmj s
   WHERE r.id = s.migration_record_id
     AND s.kind = 'discuss'
     AND COALESCE((r.data->>'discuss_busy')::boolean, false) = true;

  SELECT COUNT(*) INTO v_count FROM _stale_dmj;

  -- Phase 2 (T7): records stuck BUSY with NO active job
  SELECT id INTO v_dm_model FROM public.models WHERE name = 'data_migration' LIMIT 1;

  UPDATE public.records r
     SET data = r.data || jsonb_build_object(
                  'status','failed', 'error_message',v_orphan_msg, 'phase',NULL,
                  'prep_busy',false, 'discuss_busy',false),
         updated_at = now()
   WHERE r.model_id = v_dm_model
     AND COALESCE(r.data->>'status','') IN ('extracting','migrating')
     AND r.updated_at < now() - c_orphan_grace
     AND NOT EXISTS (SELECT 1 FROM public.data_migration_jobs j
                      WHERE j.migration_record_id = r.id AND j.status IN ('queued','running'));
  GET DIAGNOSTICS v_tmp = ROW_COUNT;  v_orphans := v_orphans + v_tmp;

  UPDATE public.records r
     SET data = r.data || jsonb_build_object('prep_busy',false,'error_message',v_orphan_msg),
         updated_at = now()
   WHERE r.model_id = v_dm_model
     AND COALESCE((r.data->>'prep_busy')::boolean, false) = true
     AND COALESCE(r.data->>'status','') NOT IN ('extracting','migrating')
     AND r.updated_at < now() - c_orphan_grace
     AND NOT EXISTS (SELECT 1 FROM public.data_migration_jobs j
                      WHERE j.migration_record_id = r.id AND j.status IN ('queued','running'));
  GET DIAGNOSTICS v_tmp = ROW_COUNT;  v_orphans := v_orphans + v_tmp;

  UPDATE public.records r
     SET data = r.data || jsonb_build_object('discuss_busy',false,'error_message',v_orphan_msg),
         updated_at = now()
   WHERE r.model_id = v_dm_model
     AND COALESCE((r.data->>'discuss_busy')::boolean, false) = true
     AND COALESCE(r.data->>'status','') NOT IN ('extracting','migrating')
     AND r.updated_at < now() - c_orphan_grace
     AND NOT EXISTS (SELECT 1 FROM public.data_migration_jobs j
                      WHERE j.migration_record_id = r.id AND j.status IN ('queued','running'));
  GET DIAGNOSTICS v_tmp = ROW_COUNT;  v_orphans := v_orphans + v_tmp;

  RETURN v_count + v_orphans;
END $function$;
REVOKE ALL ON FUNCTION public."data_migration_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."data_migration_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.deck_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, deck_record_id uuid, user_id uuid, payload jsonb, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  UPDATE public.deck_jobs
     SET status     = 'running',
         worker_id  = p_worker_id,
         started_at = now(),
         attempts   = deck_jobs.attempts + 1
   WHERE id = (
     SELECT id
       FROM public.deck_jobs
      WHERE status = 'pending'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
   )
   RETURNING id, deck_record_id, user_id, payload, attempts;
$function$;
REVOKE ALL ON FUNCTION public."deck_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."deck_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.deck_job_complete(p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.deck_jobs
       SET status       = 'done',
           completed_at = now(),
           error        = NULL
     WHERE id = p_job_id
       AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."deck_job_complete"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."deck_job_complete"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.deck_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.deck_jobs
       SET status       = 'failed',
           completed_at = now(),
           error        = p_error
     WHERE id = p_job_id
       AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."deck_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."deck_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.deck_jobs_notify_new()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM pg_notify('deck_jobs_new', NEW.id::text);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."deck_jobs_notify_new"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.deck_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_count int := 0;
  v_msg   text := 'watchdog: worker did not finish within 20 minutes — likely crashed mid-run. Press Try again to retry.';
BEGIN
  WITH stale AS (
    UPDATE public.deck_jobs
       SET status       = 'failed',
           completed_at = now(),
           error        = v_msg
     WHERE status = 'running'
       AND started_at < now() - interval '20 minutes'
     RETURNING id, deck_record_id
  ),
  recs AS (
    UPDATE public.records r
       SET data = r.data || jsonb_build_object(
             'status', 'failed',
             'error_message', v_msg
           ),
           updated_at = now()
      FROM stale s
     WHERE r.id = s.deck_record_id
       AND COALESCE(r.data->>'status','') = 'generating'
  )
  SELECT COUNT(*) INTO v_count FROM stale;

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."deck_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."deck_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.district_boundaries_for_city(p_city_id text)
 RETURNS TABLE(spl_district_id text, district_record_id uuid, geojson jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT b.spl_district_id, b.district_record_id, ST_AsGeoJSON(b.geom)::jsonb
  FROM public.district_boundaries b
  WHERE b.city_id = p_city_id AND b.is_active;
$function$;
REVOKE ALL ON FUNCTION public."district_boundaries_for_city"(p_city_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."district_boundaries_for_city"(p_city_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.district_boundaries_in_bbox(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision)
 RETURNS TABLE(spl_district_id text, district_record_id uuid, geojson jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT b.spl_district_id, b.district_record_id, ST_AsGeoJSON(b.geom)::jsonb
  FROM public.district_boundaries b
  WHERE b.is_active
    AND b.geom && ST_MakeEnvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326);
$function$;
REVOKE ALL ON FUNCTION public."district_boundaries_in_bbox"(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."district_boundaries_in_bbox"(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.district_for_point(p_lat double precision, p_lng double precision)
 RETURNS TABLE(district_record_id uuid, spl_district_id text, city_id text, region_id text)
 LANGUAGE sql
 STABLE PARALLEL SAFE
AS $function$
  select b.district_record_id, b.spl_district_id, b.city_id, b.region_id
  from public.district_boundaries b
  where b.is_active
    and p_lat is not null
    and p_lng is not null
    and ST_Contains(b.geom, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326))
  order by ST_Area(b.geom) asc
  limit 1
$function$;
REVOKE ALL ON FUNCTION public."district_for_point"(p_lat double precision, p_lng double precision) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.district_outline(p_district_id uuid, p_max_points integer DEFAULT 60)
 RETURNS TABLE(district_id uuid, name_ar text, points jsonb, center_lat double precision, center_lng double precision)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_geom geometry;
  v_tol  double precision := 0.0005;
  v_pts  jsonb;
  v_n    int;
BEGIN
  SELECT b.geom INTO v_geom
    FROM public.district_boundaries b
   WHERE b.district_record_id = p_district_id AND COALESCE(b.is_active, true)
   LIMIT 1;
  IF v_geom IS NULL THEN RETURN; END IF;

  FOR i IN 1..6 LOOP
    SELECT jsonb_agg(jsonb_build_array(
             round(ST_Y(d.geom)::numeric, 5), round(ST_X(d.geom)::numeric, 5)))
      INTO v_pts
      FROM ST_DumpPoints(ST_ExteriorRing(ST_ConvexHull(ST_SimplifyPreserveTopology(v_geom, v_tol)))) d;
    v_n := COALESCE(jsonb_array_length(v_pts), 0);
    EXIT WHEN v_n > 0 AND v_n <= p_max_points;
    v_tol := v_tol * 2;
  END LOOP;

  RETURN QUERY
  SELECT p_district_id,
         (SELECT COALESCE(r.data->>'display_name', r.data->>'name_ar')
            FROM public.unified_records r WHERE r.id = p_district_id),
         v_pts,
         ST_Y(ST_Centroid(v_geom))::double precision,
         ST_X(ST_Centroid(v_geom))::double precision;
END $function$;
REVOKE ALL ON FUNCTION public."district_outline"(p_district_id uuid, p_max_points integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."district_outline"(p_district_id uuid, p_max_points integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.districts_for_points(p_points jsonb)
 RETURNS TABLE(id text, district_record_id uuid, spl_district_id text, city_id text, region_id text)
 LANGUAGE sql
 STABLE PARALLEL SAFE
AS $function$
  select
    pt.id,
    d.district_record_id,
    d.spl_district_id,
    d.city_id,
    d.region_id
  from jsonb_to_recordset(coalesce(p_points, '[]'::jsonb))
       as pt(id text, lat double precision, lng double precision)
  left join lateral (
    select b.district_record_id, b.spl_district_id, b.city_id, b.region_id
    from public.district_boundaries b
    where b.is_active
      and pt.lat is not null
      and pt.lng is not null
      and ST_Contains(b.geom, ST_SetSRID(ST_MakePoint(pt.lng, pt.lat), 4326))
    limit 1
  ) d on true
$function$;
REVOKE ALL ON FUNCTION public."districts_for_points"(p_points jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.document_comments_guard_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.file_id <> OLD.file_id
     OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
     OR NEW.author_id <> OLD.author_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'document_comments: file_id/parent_id/author_id/created_at are immutable';
  END IF;
  IF NEW.body <> OLD.body
     AND public.wassell_app_user_id((SELECT auth.uid())) IS DISTINCT FROM OLD.author_id THEN
    RAISE EXCEPTION 'document_comments: only the author may edit a comment body';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."document_comments_guard_update"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.document_comments_validate_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  parent_file uuid;
  parent_parent uuid;
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    SELECT file_id, parent_id INTO parent_file, parent_parent
      FROM public.document_comments WHERE id = NEW.parent_id;
    IF parent_file IS NULL THEN
      RAISE EXCEPTION 'document_comments: parent % not found', NEW.parent_id;
    END IF;
    IF parent_file <> NEW.file_id THEN
      RAISE EXCEPTION 'document_comments: reply file_id must match parent';
    END IF;
    IF parent_parent IS NOT NULL THEN
      RAISE EXCEPTION 'document_comments: replies cannot nest (parent is itself a reply)';
    END IF;
    NEW.anchor_text := NULL;
    NEW.resolved := false;
    NEW.resolved_by_user_id := NULL;
    NEW.resolved_at := NULL;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."document_comments_validate_insert"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."document_comments_validate_insert"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.document_job_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, source_record_id uuid, source_model_id uuid, template_id uuid, template_file_id uuid, target_folder_id uuid, owner_user_id uuid, owner_auth_uid uuid, client_record_id uuid, unit_record_id uuid, project_record_id uuid, attempts integer, language text, template_label_ar text, template_label_en text, content_json jsonb, settings jsonb)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH claimed AS (
    UPDATE public.document_jobs j
       SET status     = 'running',
           worker_id  = p_worker_id,
           started_at = now(),
           attempts   = j.attempts + 1
     WHERE j.id = (
       SELECT id FROM public.document_jobs
        WHERE status = 'queued'
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1
     )
     RETURNING j.id, j.source_record_id, j.source_model_id, j.template_id,
               j.template_file_id, j.target_folder_id, j.owner_user_id,
               j.owner_auth_uid, j.client_record_id, j.unit_record_id,
               j.project_record_id, j.attempts, j.language
  )
  SELECT c.id, c.source_record_id, c.source_model_id, c.template_id,
         c.template_file_id, c.target_folder_id, c.owner_user_id,
         c.owner_auth_uid, c.client_record_id, c.unit_record_id,
         c.project_record_id, c.attempts, c.language,
         dt.label_ar, dt.label_en,
         wd.content_json, wd.settings
    FROM claimed c
    JOIN public.document_templates dt ON dt.id = c.template_id
    JOIN public.wassel_documents   wd ON wd.file_id = dt.file_id;
$function$;
REVOKE ALL ON FUNCTION public."document_job_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."document_job_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.document_job_complete(p_job_id uuid, p_result_file_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.document_jobs
     SET status = 'completed', finished_at = now(), error = NULL, result_file_id = p_result_file_id
   WHERE id = p_job_id AND status = 'running'
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $function$;
REVOKE ALL ON FUNCTION public."document_job_complete"(p_job_id uuid, p_result_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."document_job_complete"(p_job_id uuid, p_result_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.document_job_enqueue(p_source_record_id uuid, p_source_model_id uuid, p_template_id uuid, p_template_file_id uuid, p_target_folder_id uuid, p_owner_user_id uuid, p_owner_auth_uid uuid, p_client_record_id uuid, p_unit_record_id uuid, p_project_record_id uuid, p_language text DEFAULT 'ar'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_lang text := CASE WHEN p_language = 'en' THEN 'en' ELSE 'ar' END;
BEGIN
  INSERT INTO public.document_jobs (
    source_record_id, source_model_id, template_id, template_file_id,
    target_folder_id, owner_user_id, owner_auth_uid,
    client_record_id, unit_record_id, project_record_id, language
  )
  VALUES (
    p_source_record_id, p_source_model_id, p_template_id, p_template_file_id,
    p_target_folder_id, p_owner_user_id, p_owner_auth_uid,
    p_client_record_id, p_unit_record_id, p_project_record_id, v_lang
  )
  ON CONFLICT (source_record_id, template_id) WHERE status IN ('queued','running') DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id
      FROM public.document_jobs
     WHERE source_record_id = p_source_record_id
       AND template_id = p_template_id
       AND status IN ('queued','running')
     ORDER BY created_at DESC
     LIMIT 1;
  END IF;

  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."document_job_enqueue"(p_source_record_id uuid, p_source_model_id uuid, p_template_id uuid, p_template_file_id uuid, p_target_folder_id uuid, p_owner_user_id uuid, p_owner_auth_uid uuid, p_client_record_id uuid, p_unit_record_id uuid, p_project_record_id uuid, p_language text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."document_job_enqueue"(p_source_record_id uuid, p_source_model_id uuid, p_template_id uuid, p_template_file_id uuid, p_target_folder_id uuid, p_owner_user_id uuid, p_owner_auth_uid uuid, p_client_record_id uuid, p_unit_record_id uuid, p_project_record_id uuid, p_language text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.document_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.document_jobs
     SET status = 'failed', finished_at = now(), error = p_error
   WHERE id = p_job_id AND status = 'running'
  RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
END $function$;
REVOKE ALL ON FUNCTION public."document_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."document_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.document_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_count int := 0;
BEGIN
  WITH stale AS (
    UPDATE public.document_jobs
       SET status = 'failed', finished_at = now(),
           error = 'watchdog: generation did not finish within 10 minutes — likely crashed mid-run.'
     WHERE status = 'running' AND started_at < now() - interval '10 minutes'
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count FROM stale;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."document_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."document_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.drop_model_view(p_model_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_view_name text;
BEGIN
  IF p_model_name IS NULL OR p_model_name = '' THEN RETURN; END IF;
  v_view_name := 'v_' || p_model_name;
  EXECUTE format('DROP VIEW IF EXISTS public.%I', v_view_name);
END;
$function$;
REVOKE ALL ON FUNCTION public."drop_model_view"(p_model_name text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."drop_model_view"(p_model_name text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.entity_search(p_kind text, p_query text, p_lang text DEFAULT 'ar'::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(entity_id uuid, rank real)
 LANGUAGE sql
 STABLE
AS $function$
  WITH q AS (SELECT public.wassell_search_norm(p_query) AS nq)
  SELECT sd.entity_id,
    GREATEST(
      word_similarity(q.nq, public.wassell_search_norm(sd.text_src)),
      word_similarity(q.nq, public.wassell_search_norm(sd.text_ar)),
      word_similarity(q.nq, public.wassell_search_norm(sd.text_en))
    )::real AS rank
  FROM public.search_documents sd, q
  WHERE sd.resource_kind = p_kind
    AND (q.nq <% public.wassell_search_norm(sd.text_src)
      OR q.nq <% public.wassell_search_norm(sd.text_ar)
      OR q.nq <% public.wassell_search_norm(sd.text_en))
    AND public.translation_visible(sd.resource_kind, sd.entity_id)
  ORDER BY rank DESC
  LIMIT p_limit OFFSET p_offset;
$function$;
REVOKE ALL ON FUNCTION public."entity_search"(p_kind text, p_query text, p_lang text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.entity_translation_status(p_kind text, p_entity uuid)
 RETURNS TABLE(field_path text, lang text, role text, state text, display_text text, generation bigint, unit_generation bigint, source_lang text, source_lang_locked boolean, dirty boolean, active_revision_id uuid, machine_owned boolean)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT v.field_path, v.lang, v.role, v.state, v.display_text,
         v.generation, u.generation, u.source_lang, u.source_lang_locked,
         u.dirty, v.active_revision_id, v.machine_owned
  FROM public.translation_variants v
  JOIN public.translation_units u USING (resource_kind, entity_id, field_path)
  WHERE v.resource_kind = p_kind AND v.entity_id = p_entity;
$function$;
REVOKE ALL ON FUNCTION public."entity_translation_status"(p_kind text, p_entity uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.file_ai_review_count()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(*)::int
    FROM (SELECT DISTINCT file_id FROM public.file_metadata_provenance WHERE state = 'ai_suggested') p;
$function$;
REVOKE ALL ON FUNCTION public."file_ai_review_count"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_ai_review_count"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_ai_review_queue(p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, original_name text, kind text, mime_type text, document_type text, asset_nature text, ai_description text, tags text[], ai_suggestions jsonb, ai_fields text[], ai_subjects text[], created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH pend AS (
    SELECT p.file_id,
           array_agg(p.field_path ORDER BY p.field_path) AS ai_fields,
           array_remove(array_agg(
             CASE WHEN p.field_path LIKE 'subject:%' THEN substr(p.field_path, 9) END
             ORDER BY p.field_path), NULL) AS ai_subjects
      FROM public.file_metadata_provenance p
     WHERE p.state = 'ai_suggested'
     GROUP BY p.file_id
  ),
  newest AS (
    SELECT f.id, f.original_name, f.kind, f.mime_type, f.document_type,
           f.asset_nature, f.ai_description, f.tags, f.ai_suggestions,
           pend.ai_fields, coalesce(pend.ai_subjects, '{}'::text[]) AS ai_subjects, f.created_at
      FROM pend
      JOIN public.files f ON f.id = pend.file_id
     ORDER BY f.created_at DESC
     LIMIT greatest(1, least(p_limit, 500)) OFFSET greatest(0, p_offset)
  )
  SELECT id, original_name, kind, mime_type, document_type, asset_nature,
         ai_description, tags, ai_suggestions, ai_fields, ai_subjects, created_at
    FROM newest
   WHERE public.wassell_can_access_file(id, 'edit')
   ORDER BY created_at DESC;
$function$;
REVOKE ALL ON FUNCTION public."file_ai_review_queue"(p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_ai_review_queue"(p_limit integer, p_offset integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_document_type_create(p_label text)
 RETURNS file_document_types
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_label text := btrim(coalesce(p_label, ''));
  v_value text;
  v_row   public.file_document_types;
BEGIN
  IF v_label = '' THEN
    RAISE EXCEPTION 'file_document_type_create: label is required';
  END IF;

  -- Deterministic slug (the "inline-create UUID drift" lesson: a value must be
  -- stable, never random). Latin labels → a readable slug; an all-Arabic label
  -- (no a–z0–9 left) → a stable hash-based key, since the value is a text key.
  v_value := btrim(regexp_replace(lower(v_label), '[^a-z0-9]+', '_', 'g'), '_');
  IF v_value IS NULL OR v_value = '' THEN
    v_value := 'type_' || substr(md5(v_label), 1, 12);
  END IF;

  -- Add if new; reuse (and re-activate) if the value already exists. Either way
  -- return the row so the caller can select it immediately.
  INSERT INTO public.file_document_types (value, label_ar, label_en, applies_to_kinds, default_confidentiality, sort, active)
  VALUES (v_value, v_label, v_label, '{}', 'internal', 500, true)
  ON CONFLICT (value) DO UPDATE SET active = true
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_document_type_create"(p_label text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_document_type_create"(p_label text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_apply_v2(p_file_id uuid, p_has_text boolean, p_headline_space text, p_ocr_text text, p_subjects text[], p_model text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_space  text := nullif(btrim(coalesce(p_headline_space, '')), '');
  v_ocr    text := nullif(btrim(coalesce(p_ocr_text, '')), '');
  v_edited boolean;
  s text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.files WHERE id = p_file_id) THEN RETURN false; END IF;
  IF p_has_text IS NOT NULL THEN
    SELECT state = 'human_modified' INTO v_edited FROM public.file_metadata_provenance WHERE file_id = p_file_id AND field_path = 'has_text';
    IF v_edited IS NOT TRUE THEN
      UPDATE public.files SET has_text = p_has_text WHERE id = p_file_id;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (p_file_id, 'has_text', 'ai_suggested', p_model, now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=p_model, decided_at=now()
        WHERE public.file_metadata_provenance.state <> 'human_modified';
    END IF;
  END IF;
  IF v_space IS NOT NULL AND v_space IN ('none','top','bottom','left','right','center') THEN
    SELECT state = 'human_modified' INTO v_edited FROM public.file_metadata_provenance WHERE file_id = p_file_id AND field_path = 'headline_space';
    IF v_edited IS NOT TRUE THEN
      UPDATE public.files SET headline_space = v_space WHERE id = p_file_id;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (p_file_id, 'headline_space', 'ai_suggested', p_model, now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=p_model, decided_at=now()
        WHERE public.file_metadata_provenance.state <> 'human_modified';
    END IF;
  END IF;
  IF v_ocr IS NOT NULL THEN
    SELECT state = 'human_modified' INTO v_edited FROM public.file_metadata_provenance WHERE file_id = p_file_id AND field_path = 'ocr_text';
    IF v_edited IS NOT TRUE THEN
      UPDATE public.files SET ocr_text = left(v_ocr, 500) WHERE id = p_file_id;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (p_file_id, 'ocr_text', 'ai_suggested', p_model, now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=p_model, decided_at=now()
        WHERE public.file_metadata_provenance.state <> 'human_modified';
    END IF;
  END IF;
  IF p_subjects IS NOT NULL THEN
    FOREACH s IN ARRAY p_subjects LOOP
      IF EXISTS (SELECT 1 FROM public.file_document_types WHERE value = s) THEN
        INSERT INTO public.file_subjects(file_id, subject) VALUES (p_file_id, s) ON CONFLICT (file_id, subject) DO NOTHING;
        INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
        VALUES (p_file_id, 'subject:' || s, 'ai_suggested', p_model, now()) ON CONFLICT (file_id, field_path) DO NOTHING;
      END IF;
    END LOOP;
  END IF;
  UPDATE public.files SET visual_meta_version = 'enrich-v2' WHERE id = p_file_id;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."file_enrichment_apply_v2"(p_file_id uuid, p_has_text boolean, p_headline_space text, p_ocr_text text, p_subjects text[], p_model text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_apply_v2"(p_file_id uuid, p_has_text boolean, p_headline_space text, p_ocr_text text, p_subjects text[], p_model text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, file_id uuid, attempts integer, storage_bucket text, storage_path text, mime_type text, kind text, size_bytes bigint, original_name text, document_type text)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH claimed AS (
    UPDATE public.file_enrichment_jobs j
       SET status='running', worker_id=p_worker_id, started_at=now(), attempts=j.attempts+1
     WHERE j.id = (SELECT id FROM public.file_enrichment_jobs
                    WHERE status='queued' ORDER BY created_at
                    FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING j.id, j.file_id, j.attempts
  )
  SELECT c.id, c.file_id, c.attempts,
         f.storage_bucket, f.storage_path, f.mime_type, f.kind,
         f.size_bytes, f.original_name, f.document_type
    FROM claimed c JOIN public.files f ON f.id = c.file_id;
$function$;
REVOKE ALL ON FUNCTION public."file_enrichment_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_complete(p_job_id uuid, p_result jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_file   uuid;
  v_reason text;
  v_reread boolean;
  v_model  text := p_result->>'model';
  v_desc   text := nullif(btrim(coalesce(p_result->>'description','')), '');
  v_nature text := nullif(p_result->>'asset_nature','');
  v_acq    text := nullif(p_result->>'acquisition_source','');
  v_rights text := nullif(p_result->>'usage_rights','');
  v_state  text := nullif(p_result->>'production_state','');
  v_pcat   text := nullif(p_result->>'primary_category','');
  v_title  text := nullif(btrim(coalesce(p_result->>'title','')), '');
  v_tags   text[] := CASE WHEN p_result ? 'tags' THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'tags')) END;
  v_subs   text[] := CASE WHEN p_result ? 'subjects' THEN ARRAY(SELECT jsonb_array_elements_text(p_result->'subjects')) END;
  v_edited boolean;
  v_autolink boolean;
  v_proj_count int;
  v_proj_model uuid;
  v_proj_rec   uuid;
  v_owner  uuid;
  s text;
BEGIN
  UPDATE public.file_enrichment_jobs
     SET status='completed', finished_at=now(), error=NULL
   WHERE id=p_job_id AND status='running'
  RETURNING file_id, reason INTO v_file, v_reason;
  IF v_file IS NULL THEN RETURN false; END IF;
  v_reread := coalesce(v_reason, '') LIKE 'reread%';

  -- ai_description (free text: refreshed on a re-read, never when human-edited)
  IF v_desc IS NOT NULL THEN
    SELECT state='human_modified' INTO v_edited FROM public.file_metadata_provenance
      WHERE file_id=v_file AND field_path='ai_description';
    IF v_edited IS NOT TRUE THEN
      UPDATE public.files SET ai_description=v_desc WHERE id=v_file;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (v_file,'ai_description','ai_suggested',v_model,now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
        WHERE public.file_metadata_provenance.state <> 'human_modified';
    END IF;
  END IF;

  -- primary_category
  IF v_pcat IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='primary_category' AND value=v_pcat)
     AND public.file_enrichment_may_apply(v_file, 'primary_category',
           (SELECT primary_category FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET primary_category=v_pcat WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'primary_category','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- asset_nature
  IF v_nature IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='asset_nature' AND value=v_nature)
     AND public.file_enrichment_may_apply(v_file, 'asset_nature',
           (SELECT asset_nature FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET asset_nature=v_nature WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'asset_nature','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- acquisition_source
  IF v_acq IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='acquisition_source' AND value=v_acq)
     AND public.file_enrichment_may_apply(v_file, 'acquisition_source',
           (SELECT acquisition_source FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET acquisition_source=v_acq WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'acquisition_source','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- usage_rights
  IF v_rights IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='usage_rights' AND value=v_rights)
     AND public.file_enrichment_may_apply(v_file, 'usage_rights',
           (SELECT usage_rights FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET usage_rights=v_rights WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'usage_rights','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- production_state
  IF v_state IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='production_state' AND value=v_state)
     AND public.file_enrichment_may_apply(v_file, 'production_state',
           (SELECT production_state FROM public.files WHERE id=v_file), v_reread) THEN
    UPDATE public.files SET production_state=v_state WHERE id=v_file;
    INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
    VALUES (v_file,'production_state','ai_suggested',v_model,now())
    ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
      WHERE public.file_metadata_provenance.state NOT IN ('human_modified','human_approved');
  END IF;

  -- title: only ever fills a blank/technical title, never revised on a re-read
  IF v_title IS NOT NULL THEN
    SELECT state='human_modified' INTO v_edited FROM public.file_metadata_provenance
      WHERE file_id=v_file AND field_path='title';
    IF v_edited IS NOT TRUE AND (SELECT title IS NULL OR btrim(title)='' FROM public.files WHERE id=v_file) THEN
      UPDATE public.files SET title=v_title WHERE id=v_file;
      INSERT INTO public.file_metadata_provenance(file_id, field_path, state, model, decided_at)
      VALUES (v_file,'title','ai_suggested',v_model,now())
      ON CONFLICT (file_id, field_path) DO UPDATE SET state='ai_suggested', model=v_model, decided_at=now()
        WHERE public.file_metadata_provenance.state <> 'human_modified';
    END IF;
  END IF;

  -- tags: additive, never removes what a person added
  IF v_tags IS NOT NULL AND array_length(v_tags,1) > 0 THEN
    UPDATE public.files f SET tags = ARRAY(SELECT DISTINCT unnest(f.tags || v_tags)) WHERE f.id=v_file;
  END IF;

  -- secondary subjects: additive
  IF v_subs IS NOT NULL THEN
    FOREACH s IN ARRAY v_subs LOOP
      IF EXISTS (SELECT 1 FROM public.file_document_types WHERE value=s) THEN
        INSERT INTO public.file_subjects(file_id, subject) VALUES (v_file, s) ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  -- auto-link unchanged: only ever links a file that has no link yet
  SELECT auto_link_enabled INTO v_autolink FROM public.file_enrichment_settings WHERE id;
  IF coalesce(v_autolink,false)
     AND NOT EXISTS (SELECT 1 FROM public.file_links WHERE file_id=v_file)
     AND p_result ? 'detected_names' THEN
    SELECT count(*), min(model_id), min(record_id) INTO v_proj_count, v_proj_model, v_proj_rec
      FROM public.file_link_suggest(ARRAY(SELECT jsonb_array_elements_text(p_result->'detected_names')));
    IF v_proj_count = 1 THEN
      SELECT uploaded_by_user_id INTO v_owner FROM public.files WHERE id=v_file;
      INSERT INTO public.document_links(file_id, model_id, record_id, created_by_user_id)
      VALUES (v_file, v_proj_model, v_proj_rec, v_owner)
      ON CONFLICT (file_id, model_id, record_id) DO NOTHING;
    END IF;
  END IF;

  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_enrichment_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_enqueue(p_file_id uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
  v_max     int;
  v_depth   int;
  v_kind    text;
BEGIN
  SELECT is_enabled, max_queue_depth INTO v_enabled, v_max FROM public.file_enrichment_settings WHERE id;
  IF NOT coalesce(v_enabled, false) THEN RETURN false; END IF;

  SELECT kind INTO v_kind FROM public.files WHERE id = p_file_id;
  IF v_kind IS NULL OR v_kind NOT IN ('image','pdf','document','video','audio') THEN RETURN false; END IF;

  -- Turning a file away costs nothing: the backlog lives in the DATA (unenriched
  -- files), picked up by the next backfill run — same posture as the listing mirror.
  SELECT count(*) INTO v_depth FROM public.file_enrichment_jobs WHERE status IN ('queued','running');
  IF v_depth >= v_max THEN RETURN false; END IF;

  INSERT INTO public.file_enrichment_jobs (file_id, reason)
  VALUES (p_file_id, coalesce(p_reason, 'manual'))
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."file_enrichment_enqueue"(p_file_id uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_enqueue"(p_file_id uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_file uuid;
BEGIN
  UPDATE public.file_enrichment_jobs SET status='failed', finished_at=now(), error=p_error
   WHERE id=p_job_id AND status='running' RETURNING file_id INTO v_file;
  RETURN v_file IS NOT NULL;  -- an un-enriched file is a valid file; nothing else to flip
END $function$;
REVOKE ALL ON FUNCTION public."file_enrichment_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_may_apply(p_file uuid, p_field text, p_current text, p_reread boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    -- a human decided: never overwritten, in either mode
    WHEN (SELECT state IN ('human_modified','human_approved')
            FROM public.file_metadata_provenance
           WHERE file_id = p_file AND field_path = p_field) THEN false
    -- normal mode: fill blanks only
    WHEN p_current IS NULL THEN true
    -- re-read: revise the AI's own earlier suggestion, nothing else
    WHEN p_reread AND (SELECT state = 'ai_suggested'
                         FROM public.file_metadata_provenance
                        WHERE file_id = p_file AND field_path = p_field) THEN true
    ELSE false
  END;
$function$;
REVOKE ALL ON FUNCTION public."file_enrichment_may_apply"(p_file uuid, p_field text, p_current text, p_reread boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_may_apply"(p_file uuid, p_field text, p_current text, p_reread boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_peek(p_file_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'file_id', f.id,
    'status', coalesce(
      (SELECT j.status FROM public.file_enrichment_jobs j
        WHERE j.file_id = f.id ORDER BY j.created_at DESC LIMIT 1), 'none'),
    'ai_description', f.ai_description,
    'asset_nature', f.asset_nature,
    'acquisition_source', f.acquisition_source,
    'usage_rights', f.usage_rights,
    'production_state', f.production_state,
    'primary_category', f.primary_category,
    'ai_title', f.ai_suggestions->>'title',
    'tags', to_jsonb(coalesce(f.tags, '{}'::text[])),
    'ai_subjects', coalesce((
      SELECT jsonb_agg(substr(p.field_path, 9))
        FROM public.file_metadata_provenance p
       WHERE p.file_id = f.id AND p.state = 'ai_suggested' AND p.field_path LIKE 'subject:%'), '[]'::jsonb),
    'has_link_suggestions', (f.ai_suggestions ? 'links'),
    'link_suggestion', CASE
      WHEN jsonb_typeof(f.ai_suggestions->'links') = 'array'
       AND jsonb_array_length(f.ai_suggestions->'links') > 0
       AND NOT EXISTS (SELECT 1 FROM public.file_links WHERE file_id = f.id)
      THEN f.ai_suggestions->'links'->0 ELSE NULL END
  )), '[]'::jsonb)
    FROM public.files f
   WHERE f.id = ANY(p_file_ids)
     AND public.wassell_can_access_file(f.id, 'view');
$function$;
REVOKE ALL ON FUNCTION public."file_enrichment_peek"(p_file_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_peek"(p_file_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_enrichment_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_count int := 0;
BEGIN
  WITH stale AS (
    UPDATE public.file_enrichment_jobs
       SET status='failed', finished_at=now(),
           error='watchdog: enrichment did not finish within 30 minutes — likely crashed mid-run.'
     WHERE status='running' AND started_at < now() - interval '30 minutes'
    RETURNING 1)
  SELECT COUNT(*) INTO v_count FROM stale;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."file_enrichment_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_enrichment_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_link_bulk_target_threshold()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT 100 $function$;
REVOKE ALL ON FUNCTION public."file_link_bulk_target_threshold"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.file_link_candidate_types()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video',
                   'attachment','image_icon']::text[] $function$;
REVOKE ALL ON FUNCTION public."file_link_candidate_types"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.file_link_field_occurrences()
 RETURNS TABLE(model_id uuid, model text, record_id uuid, field text, ftype text, raw_value text, declared_kind text, source_position integer, role text, class text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH flds AS (
    SELECT m.id AS model_id, m.name AS model, fld->>'name' AS field, fld->>'type' AS ftype
      FROM public.models m,
           LATERAL jsonb_array_elements(m.schema->'sections') sec,
           LATERAL jsonb_array_elements(sec->'fields') fld
     WHERE m.is_hardcoded IS NOT TRUE
       AND fld->>'type' = ANY (public.file_link_candidate_types())
  ),
  raw AS (
    SELECT f.model_id, f.model, r.id AS record_id, f.field, f.ftype,
           x.v AS raw_value, x.kind AS declared_kind, x.pos AS source_position
      FROM flds f
      JOIN public.records r ON r.model_id = f.model_id
      CROSS JOIN LATERAL (
        SELECT r.data->>f.field AS v, NULL::text AS kind, 0 AS pos
         WHERE jsonb_typeof(r.data->f.field) = 'string'
        UNION ALL
        SELECT r.data->f.field->>'id', r.data->f.field->>'type', 0
         WHERE jsonb_typeof(r.data->f.field) = 'object'
        UNION ALL
        SELECT CASE WHEN jsonb_typeof(e.val)='object' THEN e.val->>'id'
                    WHEN jsonb_typeof(e.val)='string' THEN e.val #>> '{}'
                    ELSE NULL END,
               CASE WHEN jsonb_typeof(e.val)='object' THEN e.val->>'type' ELSE NULL END,
               (e.ord-1)::int
          FROM jsonb_array_elements(
                 CASE WHEN jsonb_typeof(r.data->f.field)='array'
                      THEN r.data->f.field ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS e(val, ord)
      ) x
     WHERE x.v IS NOT NULL AND x.v <> ''
  )
  SELECT raw.model_id, raw.model, raw.record_id, raw.field, raw.ftype,
         raw.raw_value, raw.declared_kind, raw.source_position,
         public.file_link_role_for(raw.model, raw.field, raw.ftype),
         CASE
           WHEN raw.declared_kind = 'folder' THEN 'folder'
           WHEN raw.raw_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             THEN CASE
                    WHEN EXISTS (SELECT 1 FROM public.files fi WHERE fi.id = raw.raw_value::uuid) THEN 'file'
                    WHEN EXISTS (SELECT 1 FROM public.folders fo WHERE fo.id = raw.raw_value::uuid) THEN 'folder'
                    ELSE 'dangling'
                  END
           WHEN raw.raw_value ~* '^(https?:)?//' OR raw.raw_value ~* '^data:' THEN 'external'
           ELSE 'invalid'
         END
    FROM raw;
$function$;
REVOKE ALL ON FUNCTION public."file_link_field_occurrences"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_link_field_occurrences"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_link_field_occurrences_scoped(p_model_id uuid, p_record_id uuid)
 RETURNS TABLE(model_id uuid, model text, record_id uuid, field text, ftype text, raw_value text, declared_kind text, source_position integer, role text, class text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
  WITH flds AS (
    SELECT m.id AS model_id, m.name AS model, fld->>'name' AS field, fld->>'type' AS ftype
      FROM public.models m,
           LATERAL jsonb_array_elements(m.schema->'sections') sec,
           LATERAL jsonb_array_elements(sec->'fields') fld
     WHERE m.is_hardcoded IS NOT TRUE
       AND fld->>'type' = ANY (public.file_link_candidate_types())
       AND m.id = p_model_id
  ),
  raw AS (
    SELECT f.model_id, f.model, r.id AS record_id, f.field, f.ftype,
           x.v AS raw_value, x.kind AS declared_kind, x.pos AS source_position
      FROM flds f
      JOIN public.records r ON r.model_id = f.model_id
       AND r.id = p_record_id
      CROSS JOIN LATERAL (
        SELECT r.data->>f.field AS v, NULL::text AS kind, 0 AS pos
         WHERE jsonb_typeof(r.data->f.field) = 'string'
        UNION ALL
        SELECT r.data->f.field->>'id', r.data->f.field->>'type', 0
         WHERE jsonb_typeof(r.data->f.field) = 'object'
        UNION ALL
        SELECT CASE WHEN jsonb_typeof(e.val)='object' THEN e.val->>'id'
                    WHEN jsonb_typeof(e.val)='string' THEN e.val #>> '{}'
                    ELSE NULL END,
               CASE WHEN jsonb_typeof(e.val)='object' THEN e.val->>'type' ELSE NULL END,
               (e.ord-1)::int
          FROM jsonb_array_elements(
                 CASE WHEN jsonb_typeof(r.data->f.field)='array'
                      THEN r.data->f.field ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS e(val, ord)
      ) x
     WHERE x.v IS NOT NULL AND x.v <> ''
  )
  SELECT raw.model_id, raw.model, raw.record_id, raw.field, raw.ftype,
         raw.raw_value, raw.declared_kind, raw.source_position,
         public.file_link_role_for(raw.model, raw.field, raw.ftype),
         CASE
           WHEN raw.declared_kind = 'folder' THEN 'folder'
           WHEN raw.raw_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             THEN CASE
                    WHEN EXISTS (SELECT 1 FROM public.files fi WHERE fi.id = raw.raw_value::uuid) THEN 'file'
                    WHEN EXISTS (SELECT 1 FROM public.folders fo WHERE fo.id = raw.raw_value::uuid) THEN 'folder'
                    ELSE 'dangling'
                  END
           WHEN raw.raw_value ~* '^(https?:)?//' OR raw.raw_value ~* '^data:' THEN 'external'
           ELSE 'invalid'
         END
    FROM raw;
$function$;
REVOKE ALL ON FUNCTION public."file_link_field_occurrences_scoped"(p_model_id uuid, p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_link_field_occurrences_scoped"(p_model_id uuid, p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_link_global_lock_key()
 RETURNS bigint
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT hashtextextended('wassell.file_links.projection', 0) $function$;
REVOKE ALL ON FUNCTION public."file_link_global_lock_key"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.file_link_live_sources()
 RETURNS TABLE(source_key text, origin text, file_id uuid, model_id uuid, record_id uuid, role text, source_field text, source_position integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH field_valid AS (
    SELECT o.model_id, o.record_id, o.raw_value::uuid AS file_id, o.field,
           o.source_position, o.role
      FROM public.file_link_field_occurrences() o
     WHERE o.class = 'file'
  ),
  tri AS (
    SELECT fv.file_id, fv.model_id, fv.record_id,
           count(DISTINCT fv.role) AS n_roles,
           min(fv.role)            AS only_role
      FROM field_valid fv
     GROUP BY 1,2,3
  )
  SELECT 'field:'||fv.model_id||':'||fv.record_id||':'||fv.field||':'||fv.source_position||':'||fv.file_id,
         'field', fv.file_id, fv.model_id, fv.record_id, fv.role, fv.field, fv.source_position
    FROM field_valid fv
  UNION ALL
  SELECT 'attachment:'||fi.id||':'||fi.model_id||':'||fi.record_id,
         'attachment', fi.id, fi.model_id, fi.record_id,
         CASE WHEN t.n_roles = 1 THEN t.only_role ELSE 'attachment' END,
         NULL, NULL
    FROM public.files fi
    LEFT JOIN tri t
      ON t.file_id = fi.id AND t.model_id = fi.model_id AND t.record_id = fi.record_id
   WHERE fi.record_id IS NOT NULL AND fi.model_id IS NOT NULL
  UNION ALL
  SELECT 'manual:'||dl.file_id||':'||dl.model_id||':'||dl.record_id,
         'manual', dl.file_id, dl.model_id, dl.record_id,
         coalesce(dl.role, 'supporting_document'), NULL, NULL
    FROM public.document_links dl
   WHERE dl.model_id IS NOT NULL AND dl.record_id IS NOT NULL AND dl.file_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.files f WHERE f.id = dl.file_id)
  UNION ALL
  SELECT 'marketing:'||a.id||':'||a.file_id||':'||mp.id||':'||a.project_id,
         'marketing', a.file_id, mp.id, a.project_id, 'marketing_asset', NULL, NULL
    FROM public.mos_assets a
    CROSS JOIN LATERAL (SELECT id FROM public.models WHERE name='all_projects') mp
   WHERE a.file_id IS NOT NULL AND a.project_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.files f WHERE f.id = a.file_id)
  UNION ALL
  SELECT 'social:'||m.id||':'||m.file_id||':'||mp.id||':'||e.primary_project_id,
         'social', m.file_id, mp.id, e.primary_project_id, 'social_post', NULL, m.carousel_index
    FROM public.mkt_content_media m
    JOIN public.mkt_content_enrichment e
      ON e.content_post_id = m.content_post_id AND e.status = 'done' AND e.primary_project_id IS NOT NULL
    CROSS JOIN LATERAL (SELECT id FROM public.models WHERE name='all_projects') mp
   WHERE m.file_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.files f WHERE f.id = m.file_id);
$function$;
REVOKE ALL ON FUNCTION public."file_link_live_sources"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_link_live_sources"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_link_live_sources_scoped(p_model_id uuid, p_record_id uuid)
 RETURNS TABLE(source_key text, origin text, file_id uuid, model_id uuid, record_id uuid, role text, source_field text, source_position integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
  WITH field_valid AS (
    SELECT o.model_id, o.record_id, o.raw_value::uuid AS file_id, o.field,
           o.source_position, o.role
      FROM public.file_link_field_occurrences_scoped(p_model_id, p_record_id) o
     WHERE o.class = 'file'
  ),
  tri AS (
    SELECT fv.file_id, fv.model_id, fv.record_id,
           count(DISTINCT fv.role) AS n_roles,
           min(fv.role)            AS only_role
      FROM field_valid fv
     GROUP BY 1,2,3
  )
  SELECT 'field:'||fv.model_id||':'||fv.record_id||':'||fv.field||':'||fv.source_position||':'||fv.file_id,
         'field', fv.file_id, fv.model_id, fv.record_id, fv.role, fv.field, fv.source_position
    FROM field_valid fv
  UNION ALL
  SELECT 'attachment:'||fi.id||':'||fi.model_id||':'||fi.record_id,
         'attachment', fi.id, fi.model_id, fi.record_id,
         CASE WHEN t.n_roles = 1 THEN t.only_role ELSE 'attachment' END,
         NULL, NULL
    FROM public.files fi
    LEFT JOIN tri t
      ON t.file_id = fi.id AND t.model_id = fi.model_id AND t.record_id = fi.record_id
   WHERE fi.record_id IS NOT NULL AND fi.model_id IS NOT NULL
     AND fi.model_id  = p_model_id
     AND fi.record_id = p_record_id
  UNION ALL
  SELECT 'manual:'||dl.file_id||':'||dl.model_id||':'||dl.record_id,
         'manual', dl.file_id, dl.model_id, dl.record_id,
         coalesce(dl.role, 'supporting_document'), NULL, NULL
    FROM public.document_links dl
   WHERE dl.model_id IS NOT NULL AND dl.record_id IS NOT NULL AND dl.file_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.files f WHERE f.id = dl.file_id)
     AND dl.model_id  = p_model_id
     AND dl.record_id = p_record_id
  UNION ALL
  SELECT 'marketing:'||a.id||':'||a.file_id||':'||mp.id||':'||a.project_id,
         'marketing', a.file_id, mp.id, a.project_id, 'marketing_asset', NULL, NULL
    FROM public.mos_assets a
    CROSS JOIN LATERAL (SELECT id FROM public.models WHERE name='all_projects') mp
   WHERE a.file_id IS NOT NULL AND a.project_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.files f WHERE f.id = a.file_id)
     AND mp.id        = p_model_id
     AND a.project_id = p_record_id
  UNION ALL
  SELECT 'social:'||m.id||':'||m.file_id||':'||mp.id||':'||e.primary_project_id,
         'social', m.file_id, mp.id, e.primary_project_id, 'social_post', NULL, m.carousel_index
    FROM public.mkt_content_media m
    JOIN public.mkt_content_enrichment e
      ON e.content_post_id = m.content_post_id AND e.status = 'done' AND e.primary_project_id IS NOT NULL
    CROSS JOIN LATERAL (SELECT id FROM public.models WHERE name='all_projects') mp
   WHERE m.file_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.files f WHERE f.id = m.file_id)
     AND mp.id                = p_model_id
     AND e.primary_project_id = p_record_id;
$function$;
REVOKE ALL ON FUNCTION public."file_link_live_sources_scoped"(p_model_id uuid, p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_link_live_sources_scoped"(p_model_id uuid, p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_link_role_for(p_model text, p_field text, p_ftype text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_model='units'         AND p_field='unit_plan'            THEN 'floor_plan'
    WHEN p_model='all_projects'  AND p_field='main_image'           THEN 'main_image'
    WHEN p_model='all_projects'  AND p_field='project_images'       THEN 'gallery_image'
    WHEN p_model='all_projects'  AND p_field='project_videos'       THEN 'video'
    WHEN p_model='all_projects'  AND p_field='developer_content'    THEN 'developer_content'
    WHEN p_model='tasks'         AND p_field='files'                THEN 'task_attachment'
    WHEN p_model='project_details' AND p_field='hero_image_url'     THEN 'hero_image'
    WHEN p_model='project_details' AND p_field='agent_image_url'    THEN 'agent_image'
    WHEN p_model='project_details' AND p_field ~ '^gallery_image_[0-9]+$' THEN 'gallery_image'
    WHEN p_model='prompt_snippets' AND p_field='images'             THEN 'reference'
    WHEN p_model='image_presets'   AND p_field='images'             THEN 'reference'
    WHEN p_model='design_templates' AND p_field='reference_image'   THEN 'reference'
    WHEN p_model='marketing_operations' AND p_field='raw_photo'     THEN 'source'
    ELSE 'unmapped'
  END;
$function$;
REVOKE ALL ON FUNCTION public."file_link_role_for"(p_model text, p_field text, p_ftype text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.file_link_suggest(p_names text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH q AS (
    SELECT DISTINCT btrim(n) AS raw, public.wassell_search_norm(btrim(n)) AS norm
      FROM unnest(coalesce(p_names, '{}'::text[])) n
     WHERE length(public.wassell_search_norm(btrim(n))) >= 2
  ),
  cand AS (
    SELECT m.id AS model_id, m.name AS model_name, r.id AS record_id,
           r.data->>'project_name' AS label,
           public.wassell_search_norm(r.data->>'project_name') AS nlabel
      FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'all_projects' AND coalesce(r.data->>'project_name', '') <> ''
    UNION ALL
    SELECT m.id, m.name, r.id, r.data->>'name',
           public.wassell_search_norm(r.data->>'name')
      FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE m.name = 'developers' AND coalesce(r.data->>'name', '') <> ''
  ),
  matched AS (
    SELECT c.model_id, c.model_name, c.record_id, c.label, q.raw AS matched_name,
           CASE WHEN c.nlabel = q.norm THEN 0 ELSE 1 END AS rank,
           CASE WHEN c.nlabel = q.norm THEN 1.00
                ELSE round(least(length(c.nlabel), length(q.norm))::numeric
                           / nullif(greatest(length(c.nlabel), length(q.norm)), 0), 2) END AS confidence,
           length(c.nlabel) AS nlen
      FROM cand c
      JOIN q ON length(c.nlabel) >= 2
            AND (c.nlabel = q.norm
                 OR c.nlabel LIKE q.norm || '%'
                 OR q.norm LIKE c.nlabel || '%')
  ),
  ranked AS (
    SELECT DISTINCT ON (record_id) model_id, model_name, record_id, label, matched_name, rank, confidence
      FROM matched
     ORDER BY record_id, rank, nlen
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'model_id', model_id, 'model_name', model_name,
           'record_id', record_id, 'label', label, 'matched_name', matched_name,
           'confidence', confidence
         ) ORDER BY confidence DESC, rank), '[]'::jsonb)
    FROM (SELECT * FROM ranked ORDER BY confidence DESC, rank LIMIT 5) x;
$function$;
REVOKE ALL ON FUNCTION public."file_link_suggest"(p_names text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_link_suggest"(p_names text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_link_target_lock_key(p_model_id uuid, p_record_id uuid)
 RETURNS bigint
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT hashtextextended(p_model_id::text || ':' || p_record_id::text, 0) $function$;
REVOKE ALL ON FUNCTION public."file_link_target_lock_key"(p_model_id uuid, p_record_id uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.file_links_backfill()
 RETURNS TABLE(metric text, value bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_edges_before bigint;
  v_src_before   bigint;
BEGIN
  SELECT count(*) INTO v_edges_before FROM public.file_links;
  SELECT count(*) INTO v_src_before   FROM public.file_link_sources;

  DROP TABLE IF EXISTS pg_temp._fl_live;

  CREATE TEMP TABLE _fl_live ON COMMIT DROP AS
    SELECT * FROM public.file_link_live_sources();

  INSERT INTO public.file_links (file_id, model_id, record_id, role)
  SELECT DISTINCT l.file_id, l.model_id, l.record_id, l.role FROM pg_temp._fl_live l
  ON CONFLICT (file_id, model_id, record_id, role) DO NOTHING;

  INSERT INTO public.file_link_sources (link_id, origin, source_key, source_field, source_position)
  SELECT fl.id, l.origin, l.source_key, l.source_field, l.source_position
    FROM pg_temp._fl_live l
    JOIN public.file_links fl
      ON fl.file_id   = l.file_id
     AND fl.model_id  = l.model_id
     AND fl.record_id = l.record_id
     AND fl.role      = l.role
  ON CONFLICT (source_key) DO UPDATE
     SET link_id         = EXCLUDED.link_id,
         origin          = EXCLUDED.origin,
         source_field    = EXCLUDED.source_field,
         source_position = EXCLUDED.source_position;

  RETURN QUERY
  SELECT 'field_occurrences_considered', (SELECT count(*) FROM public.file_link_field_occurrences())
  UNION ALL SELECT 'source_occurrences_live',  (SELECT count(*) FROM pg_temp._fl_live)
  UNION ALL SELECT 'semantic_edges_total',     (SELECT count(*) FROM public.file_links)
  UNION ALL SELECT 'semantic_edges_added',     (SELECT count(*) FROM public.file_links) - v_edges_before
  UNION ALL SELECT 'source_rows_total',        (SELECT count(*) FROM public.file_link_sources)
  UNION ALL SELECT 'source_rows_added',        (SELECT count(*) FROM public.file_link_sources) - v_src_before;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_backfill"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_backfill"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_links_converge_target(p_model_id uuid, p_record_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  IF p_model_id IS NULL OR p_record_id IS NULL THEN RETURN; END IF;

  -- 1. every edge the live sources require must exist
  INSERT INTO public.file_links (file_id, model_id, record_id, role)
  SELECT DISTINCT d.file_id, d.model_id, d.record_id, d.role
    FROM public.file_link_live_sources_scoped(p_model_id, p_record_id) d
  ON CONFLICT (file_id, model_id, record_id, role) DO NOTHING;

  -- 2. every live source is present and attached to the edge it actually
  --    proves. DO UPDATE (not DO NOTHING) because a source can legitimately
  --    move between edges when the attachment role is re-evaluated.
  INSERT INTO public.file_link_sources (link_id, origin, source_key, source_field, source_position)
  SELECT l.id, d.origin, d.source_key, d.source_field, d.source_position
    FROM public.file_link_live_sources_scoped(p_model_id, p_record_id) d
    JOIN public.file_links l
      ON l.file_id = d.file_id AND l.model_id = d.model_id
     AND l.record_id = d.record_id AND l.role = d.role
  ON CONFLICT (source_key) DO UPDATE
     SET link_id         = EXCLUDED.link_id,
         origin          = EXCLUDED.origin,
         source_field    = EXCLUDED.source_field,
         source_position = EXCLUDED.source_position;

  -- 3. drop projected sources of THIS target that no longer exist live
  DELETE FROM public.file_link_sources s
   USING public.file_links l
   WHERE s.link_id = l.id
     AND l.model_id = p_model_id AND l.record_id = p_record_id
     AND NOT EXISTS (
       SELECT 1 FROM public.file_link_live_sources_scoped(p_model_id, p_record_id) d
        WHERE d.source_key = s.source_key);

  -- 4. drop edges of THIS target that nothing proves any more
  DELETE FROM public.file_links l
   WHERE l.model_id = p_model_id AND l.record_id = p_record_id
     AND NOT EXISTS (SELECT 1 FROM public.file_link_sources s WHERE s.link_id = l.id);
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_converge_target"(p_model_id uuid, p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_converge_target"(p_model_id uuid, p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_links_drain_dirty()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE v_xid xid8 := pg_current_xact_id(); v_n int; r record;
BEGIN
  SELECT count(*) INTO v_n FROM public.file_link_dirty_targets WHERE xid = v_xid;
  IF v_n = 0 THEN RETURN 0; END IF;

  -- rank 1 of the lock order, always taken first
  IF v_n > public.file_link_bulk_target_threshold() THEN
    PERFORM pg_advisory_xact_lock(public.file_link_global_lock_key());
  ELSE
    PERFORM pg_advisory_xact_lock_shared(public.file_link_global_lock_key());
    -- rank 2: every per-target lock, ASCENDING, in one batch.
    FOR r IN
      SELECT public.file_link_target_lock_key(d.model_id, d.record_id) AS k
        FROM public.file_link_dirty_targets d
       WHERE d.xid = v_xid
       GROUP BY 1
       ORDER BY 1
    LOOP
      PERFORM pg_advisory_xact_lock(r.k);
    END LOOP;
  END IF;

  FOR r IN SELECT d.model_id, d.record_id FROM public.file_link_dirty_targets d WHERE d.xid = v_xid
  LOOP
    PERFORM public.file_links_converge_target(r.model_id, r.record_id);
  END LOOP;

  DELETE FROM public.file_link_dirty_targets WHERE xid = v_xid;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_drain_dirty"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_drain_dirty"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_links_mark_dirty(p_model_id uuid, p_record_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
BEGIN
  IF p_model_id IS NULL OR p_record_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.file_link_dirty_targets (xid, model_id, record_id)
  VALUES (pg_current_xact_id(), p_model_id, p_record_id)
  ON CONFLICT DO NOTHING;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_mark_dirty"(p_model_id uuid, p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_mark_dirty"(p_model_id uuid, p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_links_reconcile()
 RETURNS TABLE(category text, detail text, value bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '300s'
AS $function$
BEGIN
  DROP TABLE IF EXISTS pg_temp._fl_occ, pg_temp._fl_live2, pg_temp._fl_proj;

  CREATE TEMP TABLE _fl_occ  ON COMMIT DROP AS SELECT * FROM public.file_link_field_occurrences();
  CREATE TEMP TABLE _fl_live2 ON COMMIT DROP AS SELECT * FROM public.file_link_live_sources();
  CREATE TEMP TABLE _fl_proj ON COMMIT DROP AS
    SELECT s.source_key, s.origin, s.source_field, s.source_position,
           l.file_id, l.model_id, l.record_id, l.role
      FROM public.file_link_sources s
      JOIN public.file_links l ON l.id = s.link_id;

  RETURN QUERY
  SELECT 'considered', 'field value occurrences', (SELECT count(*) FROM pg_temp._fl_occ)
  UNION ALL
  SELECT 'anomaly', 'dangling uuid (no files row)',  (SELECT count(*) FROM pg_temp._fl_occ WHERE class='dangling')
  UNION ALL
  SELECT 'anomaly', 'unrecognisable value',          (SELECT count(*) FROM pg_temp._fl_occ WHERE class='invalid')
  UNION ALL
  SELECT 'external', o.model||'.'||o.field, count(*)
    FROM pg_temp._fl_occ o WHERE o.class='external' GROUP BY o.model, o.field
  UNION ALL
  SELECT 'folder_ref', o.model||'.'||o.field, count(*)
    FROM pg_temp._fl_occ o WHERE o.class='folder' GROUP BY o.model, o.field
  UNION ALL
  SELECT 'gap', 'unmapped role: '||o.model||'.'||o.field, count(*)
    FROM pg_temp._fl_occ o WHERE o.role='unmapped' AND o.class='file' GROUP BY o.model, o.field
  UNION ALL
  SELECT 'unscanned', 'file reference in non-candidate field: '||m.name||'.'||kv.key, count(*)
    FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.is_hardcoded IS NOT TRUE
    CROSS JOIN LATERAL jsonb_each(r.data) kv
    CROSS JOIN LATERAL (
      SELECT kv.value #>> '{}' AS v WHERE jsonb_typeof(kv.value)='string'
      UNION ALL
      SELECT e.val #>> '{}' FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(kv.value)='array' THEN kv.value ELSE '[]'::jsonb END) e(val)
       WHERE jsonb_typeof(e.val)='string'
    ) x
   WHERE x.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND EXISTS (SELECT 1 FROM public.files fi WHERE fi.id = x.v::uuid)
     AND NOT EXISTS (
       SELECT 1 FROM LATERAL jsonb_array_elements(m.schema->'sections') sec,
                     LATERAL jsonb_array_elements(sec->'fields') fld
        WHERE fld->>'name' = kv.key
          AND fld->>'type' = ANY (public.file_link_candidate_types()))
   GROUP BY m.name, kv.key
  UNION ALL
  SELECT 'represented', 'semantic edges',     (SELECT count(*) FROM public.file_links)
  UNION ALL
  SELECT 'represented', 'source occurrences', (SELECT count(*) FROM public.file_link_sources)
  UNION ALL
  SELECT 'missing_source', 'origin='||l.origin, count(*)
    FROM pg_temp._fl_live2 l
   WHERE NOT EXISTS (SELECT 1 FROM pg_temp._fl_proj p WHERE p.source_key = l.source_key)
   GROUP BY l.origin
  UNION ALL
  SELECT 'stale_source', 'origin='||p.origin, count(*)
    FROM pg_temp._fl_proj p
   WHERE NOT EXISTS (SELECT 1 FROM pg_temp._fl_live2 l WHERE l.source_key = p.source_key)
   GROUP BY p.origin
  UNION ALL
  SELECT 'drift', 'reclassified (same source, different edge)', count(*)
    FROM pg_temp._fl_proj p
    JOIN pg_temp._fl_live2 l ON l.source_key = p.source_key
   WHERE (l.file_id, l.model_id, l.record_id, l.role)
      IS DISTINCT FROM (p.file_id, p.model_id, p.record_id, p.role)
  UNION ALL
  SELECT 'drift', 'positional (same record/field/file, new index)', count(*)
    FROM (
      SELECT DISTINCT l.model_id, l.record_id, l.source_field, l.file_id
        FROM pg_temp._fl_live2 l
       WHERE l.origin='field'
         AND NOT EXISTS (SELECT 1 FROM pg_temp._fl_proj p WHERE p.source_key = l.source_key)
         AND EXISTS (
           SELECT 1 FROM pg_temp._fl_proj p
            WHERE p.origin='field' AND p.model_id = l.model_id AND p.record_id = l.record_id
              AND p.source_field = l.source_field AND p.file_id = l.file_id
              AND NOT EXISTS (SELECT 1 FROM pg_temp._fl_live2 l2 WHERE l2.source_key = p.source_key))
    ) q
  UNION ALL
  SELECT 'missing_edge', 'implied by live sources, not projected', count(*)
    FROM (SELECT DISTINCT file_id, model_id, record_id, role FROM pg_temp._fl_live2) l
   WHERE NOT EXISTS (
     SELECT 1 FROM public.file_links fl
      WHERE fl.file_id=l.file_id AND fl.model_id=l.model_id
        AND fl.record_id=l.record_id AND fl.role=l.role)
  UNION ALL
  SELECT 'orphan_edge', 'projected, no live source', count(*)
    FROM public.file_links fl
   WHERE NOT EXISTS (
     SELECT 1 FROM pg_temp._fl_live2 l
      WHERE l.file_id=fl.file_id AND l.model_id=fl.model_id
        AND l.record_id=fl.record_id AND l.role=fl.role)
  UNION ALL
  SELECT 'shape', 'edges with >1 source',
         (SELECT count(*) FROM (SELECT link_id FROM public.file_link_sources
                                 GROUP BY link_id HAVING count(*)>1) q)
  UNION ALL
  SELECT 'shape', 'max sources on one edge',
         (SELECT coalesce(max(c),0) FROM (SELECT count(*) c FROM public.file_link_sources
                                           GROUP BY link_id) q)
  UNION ALL
  SELECT 'shape', 'max records referencing one file',
         (SELECT coalesce(max(c),0) FROM (SELECT count(*) c FROM public.file_links
                                           GROUP BY file_id) q)
  UNION ALL
  SELECT 'source', 'origin='||origin, count(*)
    FROM public.file_link_sources GROUP BY origin
  UNION ALL
  SELECT 'role', 'role='||role, count(*) FROM public.file_links GROUP BY role;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_reconcile"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_reconcile"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_links_resync_all()
 RETURNS TABLE(metric text, value bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '1800s'
AS $function$
DECLARE r record; v_targets bigint := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(public.file_link_global_lock_key());

  FOR r IN
    SELECT DISTINCT model_id, record_id FROM public.file_link_live_sources()
    UNION
    SELECT DISTINCT model_id, record_id FROM public.file_links
  LOOP
    PERFORM public.file_links_converge_target(r.model_id, r.record_id);
    v_targets := v_targets + 1;
  END LOOP;

  RETURN QUERY
  SELECT 'targets_converged', v_targets
  UNION ALL SELECT 'semantic_edges',     (SELECT count(*) FROM public.file_links)
  UNION ALL SELECT 'source_occurrences', (SELECT count(*) FROM public.file_link_sources);
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_resync_all"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_resync_all"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_links_sync_target(p_model_id uuid, p_record_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_model_id IS NULL OR p_record_id IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock_shared(public.file_link_global_lock_key());
  PERFORM pg_advisory_xact_lock(public.file_link_target_lock_key(p_model_id, p_record_id));
  PERFORM public.file_links_converge_target(p_model_id, p_record_id);
END;
$function$;
REVOKE ALL ON FUNCTION public."file_links_sync_target"(p_model_id uuid, p_record_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_links_sync_target"(p_model_id uuid, p_record_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_preview_claim_next(p_worker_id text)
 RETURNS TABLE(job_id uuid, file_id uuid, attempts integer, storage_bucket text, storage_path text, mime_type text, size_bytes bigint, original_name text)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH claimed AS (
    UPDATE public.file_preview_jobs j
       SET status     = 'running',
           worker_id  = p_worker_id,
           started_at = now(),
           attempts   = j.attempts + 1
     WHERE j.id = (
       SELECT id FROM public.file_preview_jobs
        WHERE status = 'queued'
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1
     )
     RETURNING j.id, j.file_id, j.attempts
  )
  SELECT c.id, c.file_id, c.attempts,
         f.storage_bucket, f.storage_path, f.mime_type, f.size_bytes, f.original_name
    FROM claimed c
    JOIN public.files f ON f.id = c.file_id;
$function$;
REVOKE ALL ON FUNCTION public."file_preview_claim_next"(p_worker_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_preview_claim_next"(p_worker_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_preview_complete(p_job_id uuid, p_preview_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_file uuid;
BEGIN
  UPDATE public.file_preview_jobs
     SET status = 'completed', finished_at = now(), error = NULL
   WHERE id = p_job_id AND status = 'running'
  RETURNING file_id INTO v_file;
  IF v_file IS NULL THEN RETURN false; END IF;

  UPDATE public.files
     SET preview_status = 'ready',
         preview_storage_path = p_preview_path,
         preview_generated_at = now(),
         preview_error = NULL
   WHERE id = v_file;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."file_preview_complete"(p_job_id uuid, p_preview_path text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_preview_complete"(p_job_id uuid, p_preview_path text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_preview_enqueue(p_file_id uuid, p_force boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  f public.files%ROWTYPE;
BEGIN
  SELECT * INTO f FROM public.files WHERE id = p_file_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF f.preview_status = 'ready' AND f.preview_storage_path IS NOT NULL THEN
    RETURN 'ready';
  END IF;
  IF f.preview_status = 'failed' AND NOT p_force THEN
    RETURN 'failed';
  END IF;

  INSERT INTO public.file_preview_jobs (file_id)
  VALUES (p_file_id)
  ON CONFLICT (file_id) WHERE status IN ('queued','running') DO NOTHING;

  UPDATE public.files
     SET preview_status = 'pending', preview_error = NULL
   WHERE id = p_file_id;

  RETURN 'pending';
END $function$;
REVOKE ALL ON FUNCTION public."file_preview_enqueue"(p_file_id uuid, p_force boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_preview_enqueue"(p_file_id uuid, p_force boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_preview_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_file uuid;
BEGIN
  UPDATE public.file_preview_jobs
     SET status = 'failed', finished_at = now(), error = p_error
   WHERE id = p_job_id AND status = 'running'
  RETURNING file_id INTO v_file;
  IF v_file IS NULL THEN RETURN false; END IF;

  UPDATE public.files
     SET preview_status = 'failed', preview_error = p_error
   WHERE id = v_file
     AND preview_status IS DISTINCT FROM 'ready';
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public."file_preview_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_preview_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_preview_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_count int := 0;
  v_msg   text := 'watchdog: preview conversion did not finish within 10 minutes — likely crashed mid-run.';
BEGIN
  WITH stale AS (
    UPDATE public.file_preview_jobs
       SET status = 'failed', finished_at = now(), error = v_msg
     WHERE status = 'running'
       AND started_at < now() - interval '10 minutes'
    RETURNING file_id
  ),
  flipped AS (
    UPDATE public.files f
       SET preview_status = 'failed', preview_error = v_msg
      FROM stale s
     WHERE f.id = s.file_id
       AND f.preview_status IS DISTINCT FROM 'ready'
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count FROM stale;
  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."file_preview_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_preview_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_primary_category_upsert(p_value text, p_label_ar text, p_label_en text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ar    text := btrim(coalesce(p_label_ar, ''));
  v_en    text := btrim(coalesce(p_label_en, ''));
  v_value text := btrim(regexp_replace(lower(coalesce(nullif(btrim(coalesce(p_value,'')), ''), v_en, v_ar)), '[^a-z0-9]+', '_', 'g'), '_');
  v_hit   text;
BEGIN
  IF v_ar = '' AND v_en = '' AND coalesce(nullif(btrim(coalesce(p_value,'')),''),'') = '' THEN
    RETURN NULL;
  END IF;
  IF v_value IS NULL OR v_value = '' THEN
    v_value := 'cat_' || substr(md5(coalesce(nullif(v_ar,''), v_en)), 1, 12);
  END IF;

  IF EXISTS (SELECT 1 FROM public.file_vocabularies WHERE dimension='primary_category' AND value=v_value) THEN
    UPDATE public.file_vocabularies SET active=true WHERE dimension='primary_category' AND value=v_value;
    RETURN v_value;
  END IF;

  SELECT value INTO v_hit FROM public.file_vocabularies
   WHERE dimension='primary_category'
     AND (
       (v_ar <> '' AND public.wassell_search_norm(label_ar) = public.wassell_search_norm(v_ar))
       OR (v_en <> '' AND public.wassell_search_norm(label_en) = public.wassell_search_norm(v_en))
     )
   ORDER BY sort LIMIT 1;
  IF v_hit IS NOT NULL THEN RETURN v_hit; END IF;

  INSERT INTO public.file_vocabularies (dimension, value, label_ar, label_en, applies_to_kinds, sort, active)
  VALUES ('primary_category', v_value,
          coalesce(nullif(v_ar,''), v_en, v_value),
          coalesce(nullif(v_en,''), v_ar, v_value),
          '{}', 500, true)
  ON CONFLICT (dimension, value) DO UPDATE SET active=true;
  RETURN v_value;
END $function$;
REVOKE ALL ON FUNCTION public."file_primary_category_upsert"(p_value text, p_label_ar text, p_label_en text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_primary_category_upsert"(p_value text, p_label_ar text, p_label_en text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_suggestions_approve(p_file_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  IF NOT public.wassell_can_access_file(p_file_id, 'edit') THEN
    RAISE EXCEPTION 'not allowed to edit this file';
  END IF;
  UPDATE public.file_metadata_provenance
     SET state = 'human_approved', decided_by = auth.uid(), decided_at = now()
   WHERE file_id = p_file_id AND state = 'ai_suggested';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."file_suggestions_approve"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_suggestions_approve"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_suggestions_dismiss(p_file_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n integer; v_primary text;
BEGIN
  IF NOT public.wassell_can_access_file(p_file_id, 'edit') THEN
    RAISE EXCEPTION 'not allowed to edit this file';
  END IF;
  SELECT document_type INTO v_primary FROM public.files WHERE id = p_file_id;

  UPDATE public.files SET ai_description = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'ai_description' AND state = 'ai_suggested');
  UPDATE public.files SET asset_nature = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'asset_nature' AND state = 'ai_suggested');
  UPDATE public.files SET acquisition_source = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'acquisition_source' AND state = 'ai_suggested');
  UPDATE public.files SET usage_rights = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'usage_rights' AND state = 'ai_suggested');
  UPDATE public.files SET production_state = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'production_state' AND state = 'ai_suggested');
  UPDATE public.files SET primary_category = NULL
   WHERE id = p_file_id
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance
                  WHERE file_id = p_file_id AND field_path = 'primary_category' AND state = 'ai_suggested');

  UPDATE public.files
     SET ai_suggestions = (ai_suggestions - 'title' - 'title_model')
   WHERE id = p_file_id AND ai_suggestions ? 'title';

  DELETE FROM public.file_subjects fs
   WHERE fs.file_id = p_file_id
     AND fs.subject <> coalesce(v_primary, '')
     AND EXISTS (SELECT 1 FROM public.file_metadata_provenance p
                  WHERE p.file_id = p_file_id AND p.field_path = 'subject:' || fs.subject AND p.state = 'ai_suggested');

  DELETE FROM public.file_metadata_provenance
   WHERE file_id = p_file_id AND state = 'ai_suggested';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."file_suggestions_dismiss"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_suggestions_dismiss"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_video_details(p_file_ids uuid[])
 RETURNS TABLE(file_id uuid, duration_seconds numeric, ai_description text, thumb_url text, has_transcript boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH ids AS (
    SELECT DISTINCT unnest(p_file_ids[1:200]) AS id
  ),
  visible AS (
    SELECT f.id, f.duration_seconds, f.ai_description
      FROM public.files f
      JOIN ids ON ids.id = f.id
     WHERE f.kind = 'video'
       AND public.wassell_can_access_file(f.id, 'view')
  ),
  media AS (
    SELECT DISTINCT ON (m.file_id) m.file_id, m.id AS media_id, m.content_post_id, m.carousel_index
      FROM public.mkt_content_media m
      JOIN visible v ON v.id = m.file_id
     ORDER BY m.file_id, m.created_at
  )
  SELECT
    v.id,
    v.duration_seconds::numeric,
    COALESCE(
      (SELECT nullif(btrim(e.result->>'campaign_message'), '')
         FROM public.mkt_content_enrichment e
        WHERE e.content_post_id = md.content_post_id
          AND e.status = 'done'
        ORDER BY e.updated_at DESC
        LIMIT 1),
      nullif(btrim(regexp_replace(
        regexp_replace(v.ai_description, '^منشور [^\n]*بتاريخ[^\n]*\n?', ''),
        '\n?المصدر: [^\n]*', '', 'g')), ''),
      v.ai_description),
    (SELECT t.stored_url
       FROM public.mkt_content_media t
      WHERE t.content_post_id = md.content_post_id
        AND t.media_kind = 'thumbnail'
        AND t.download_status = 'stored'
        AND t.stored_url IS NOT NULL
      ORDER BY (t.carousel_index IS NOT DISTINCT FROM md.carousel_index) DESC, t.created_at
      LIMIT 1),
    EXISTS (SELECT 1 FROM public.mkt_transcripts tr
             WHERE tr.content_media_id = md.media_id
               AND tr.status = 'done'
               AND btrim(coalesce(tr.text, '')) <> '')
  FROM visible v
  LEFT JOIN media md ON md.file_id = v.id;
$function$;
REVOKE ALL ON FUNCTION public."file_video_details"(p_file_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_video_details"(p_file_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_video_transcript(p_file_id uuid)
 RETURNS TABLE(transcript text, language text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT t.text, t.language FROM (
    SELECT tr.text, tr.language, tr.updated_at
      FROM public.mkt_content_media m
      JOIN public.mkt_transcripts tr ON tr.content_media_id = m.id
     WHERE m.file_id = p_file_id
       AND tr.status = 'done'
       AND btrim(coalesce(tr.text, '')) <> ''
    UNION ALL
    SELECT ft.text, ft.language, ft.updated_at
      FROM public.file_transcripts ft
     WHERE ft.file_id = p_file_id
       AND ft.status = 'done'
       AND btrim(coalesce(ft.text, '')) <> ''
  ) t
  WHERE public.wassell_can_access_file(p_file_id, 'view')
  ORDER BY (t.language = 'ar') DESC NULLS LAST, t.updated_at DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."file_video_transcript"(p_file_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_video_transcript"(p_file_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_video_transcripts(p_file_ids uuid[])
 RETURNS TABLE(file_id uuid, transcript text, language text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT DISTINCT ON (t.file_id) t.file_id, t.text, t.language FROM (
    SELECT m.file_id, tr.text, tr.language, tr.updated_at
      FROM public.mkt_content_media m
      JOIN public.mkt_transcripts tr ON tr.content_media_id = m.id
     WHERE m.file_id = ANY (p_file_ids)
       AND tr.status = 'done'
       AND btrim(coalesce(tr.text, '')) <> ''
    UNION ALL
    SELECT ft.file_id, ft.text, ft.language, ft.updated_at
      FROM public.file_transcripts ft
     WHERE ft.file_id = ANY (p_file_ids)
       AND ft.status = 'done'
       AND btrim(coalesce(ft.text, '')) <> ''
  ) t
  WHERE public.wassell_can_access_file(t.file_id, 'view')
  ORDER BY t.file_id, (t.language = 'ar') DESC NULLS LAST, t.updated_at DESC;
$function$;
REVOKE ALL ON FUNCTION public."file_video_transcripts"(p_file_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."file_video_transcripts"(p_file_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.file_views_save(p_name text, p_filters jsonb DEFAULT '{}'::jsonb, p_q text DEFAULT NULL::text, p_grouping text DEFAULT 'none'::text, p_sort text DEFAULT 'created_desc'::text, p_layout text DEFAULT 'grid'::text, p_visibility text DEFAULT 'private'::text, p_pinned boolean DEFAULT false)
 RETURNS file_views
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_me  uuid := public.wassell_app_user_id((SELECT auth.uid()));
  v_row public.file_views;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'file_views_save: caller is not a Wassell user'
      USING HINT = 'The signed-in account has no row in public.users (auth_uid unbound).';
  END IF;
  IF p_name IS NULL OR btrim(p_name) = '' THEN
    RAISE EXCEPTION 'file_views_save: a view needs a name';
  END IF;

  INSERT INTO public.file_views AS v
    (name, owner_user_id, filters, q, grouping, sort, layout, visibility, pinned)
  VALUES
    (btrim(p_name), v_me, coalesce(p_filters, '{}'::jsonb), nullif(btrim(coalesce(p_q,'')), ''),
     coalesce(p_grouping,'none'), coalesce(p_sort,'created_desc'),
     coalesce(p_layout,'grid'), coalesce(p_visibility,'private'), coalesce(p_pinned,false))
  ON CONFLICT (owner_user_id, lower(btrim(name))) DO UPDATE
     SET name       = EXCLUDED.name,
         filters    = EXCLUDED.filters,
         q          = EXCLUDED.q,
         grouping   = EXCLUDED.grouping,
         sort       = EXCLUDED.sort,
         layout     = EXCLUDED.layout,
         visibility = EXCLUDED.visibility,
         pinned     = EXCLUDED.pinned
  RETURNING v.* INTO v_row;

  RETURN v_row;
END;
$function$;
REVOKE ALL ON FUNCTION public."file_views_save"(p_name text, p_filters jsonb, p_q text, p_grouping text, p_sort text, p_layout text, p_visibility text, p_pinned boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.fill_market_listing_aqar_dupe_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE k text;
BEGIN
  k := public.market_listing_aqar_dupe_key(NEW.deed_number, NEW.area, NEW.latitude, NEW.longitude);
  NEW.dupe_group_id := k;
  IF k IS NULL THEN NEW.dupe_role := NULL;
  ELSIF EXISTS (SELECT 1 FROM public.market_listings
                 WHERE dupe_group_id = k AND dupe_role='canonical' AND id <> NEW.id)
    THEN NEW.dupe_role := 'duplicate';
  ELSE NEW.dupe_role := 'canonical';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."fill_market_listing_aqar_dupe_group"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.fill_market_listing_extras_signals()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  patch jsonb;
BEGIN
  IF jsonb_typeof(NEW.data->'scraped_extras') = 'array' THEN
    SELECT jsonb_strip_nulls(jsonb_build_object(
      'views_count',  max(CASE WHEN e->>'raw_label' = 'المشاهدات'
                                AND e->>'details' ~ '^[0-9]+$'
                               THEN (e->>'details')::numeric END),
      'deed_number',  max(CASE WHEN e->>'raw_label' = 'رقم الصك'
                                AND coalesce(e->>'details', '') <> ''
                               THEN e->>'details' END),
      'street_width', max(CASE WHEN e->>'raw_label' = 'عرض الشارع'
                                AND e->>'details' ~ '^[0-9]+(\.[0-9]+)?$'
                               THEN (e->>'details')::numeric END)
    ))
    INTO patch
    FROM jsonb_array_elements(NEW.data->'scraped_extras') e;

    NEW.data := NEW.data || coalesce(patch, '{}'::jsonb);
  END IF;

  NEW.data := NEW.data || public.market_listing_quality(NEW.data);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."fill_market_listing_extras_signals"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.fin_can_access_scenario(p_scenario_id uuid, p_auth_uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.fin_scenarios s
    WHERE s.id = p_scenario_id
      AND s.deleted_at IS NULL
      AND (
        public.wassell_is_admin(p_auth_uid)
        OR s.owner_user_id = public.wassell_app_user_id(p_auth_uid)
        OR s.assigned_specialist_user_id = public.wassell_app_user_id(p_auth_uid)
        OR s.created_by_user_id = public.wassell_app_user_id(p_auth_uid)
      )
  );
$function$;
REVOKE ALL ON FUNCTION public."fin_can_access_scenario"(p_scenario_id uuid, p_auth_uid uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."fin_can_access_scenario"(p_scenario_id uuid, p_auth_uid uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.fin_product_version_at(p_product_id uuid, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS fin_product_versions
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT v.* FROM public.fin_product_versions v
  WHERE v.product_id = p_product_id AND v.is_active
    AND v.effective_from <= p_as_of
    AND (v.effective_to IS NULL OR v.effective_to > p_as_of)
  ORDER BY v.effective_from DESC, v.version_number DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."fin_product_version_at"(p_product_id uuid, p_as_of date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."fin_product_version_at"(p_product_id uuid, p_as_of date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.fin_rate_version_at(p_product_id uuid, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS fin_product_rate_versions
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT v.* FROM public.fin_product_rate_versions v
  WHERE v.product_id = p_product_id AND v.is_active
    AND v.effective_from <= p_as_of
    AND (v.effective_to IS NULL OR v.effective_to > p_as_of)
    AND (v.campaign_end_date IS NULL OR v.campaign_end_date >= p_as_of)
  ORDER BY v.effective_from DESC, v.version_number DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."fin_rate_version_at"(p_product_id uuid, p_as_of date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."fin_rate_version_at"(p_product_id uuid, p_as_of date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.fin_rule_version_at(p_rule_key text, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS fin_regulatory_rule_versions
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT v.*
  FROM public.fin_regulatory_rule_versions v
  JOIN public.fin_regulatory_rules r ON r.id = v.rule_id
  WHERE r.rule_key = p_rule_key
    AND r.is_active
    AND v.is_active
    AND v.effective_from <= p_as_of
    AND (v.effective_to IS NULL OR v.effective_to > p_as_of)
  ORDER BY v.effective_from DESC, v.version_number DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."fin_rule_version_at"(p_rule_key text, p_as_of date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."fin_rule_version_at"(p_rule_key text, p_as_of date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.fin_tg_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_scenario_id uuid;
  v_parent_exists boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only (attempted UPDATE) — create a new row instead of rewriting history', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;

  -- DELETE path. fin_cash_flows reaches its scenario through the run.
  IF TG_TABLE_NAME = 'fin_cash_flows' THEN
    SELECT r.scenario_id INTO v_scenario_id
    FROM public.fin_calculation_runs r WHERE r.id = OLD.run_id;
    -- The run is already gone => the cascade is underway.
    IF v_scenario_id IS NULL THEN RETURN OLD; END IF;
  ELSE
    v_scenario_id := OLD.scenario_id;
  END IF;

  IF v_scenario_id IS NULL THEN RETURN OLD; END IF;

  SELECT EXISTS (SELECT 1 FROM public.fin_scenarios s WHERE s.id = v_scenario_id)
    INTO v_parent_exists;

  IF v_parent_exists THEN
    RAISE EXCEPTION '% is append-only — a single row cannot be deleted from a live scenario''s history (delete the whole scenario instead)', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public."fin_tg_append_only"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."fin_tg_append_only"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.fin_tg_observation_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'benchmark observations are immutable (attempted % on %)', TG_OP, OLD.id
    USING ERRCODE = 'check_violation';
END $function$;
REVOKE ALL ON FUNCTION public."fin_tg_observation_immutable"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.fin_tg_run_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.run_number IS NULL OR NEW.run_number = 0 THEN
    SELECT COALESCE(MAX(run_number), 0) + 1 INTO NEW.run_number
    FROM public.fin_calculation_runs WHERE scenario_id = NEW.scenario_id;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."fin_tg_run_number"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."fin_tg_run_number"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.fin_tg_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."fin_tg_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.fin_tg_version_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financing version rows are append-only - retire the version (effective_to / is_active) instead of deleting %', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.effective_from IS DISTINCT FROM OLD.effective_from THEN
    RAISE EXCEPTION 'effective_from is immutable on financing version % - create a new version', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.source_id IS DISTINCT FROM OLD.source_id THEN
    RAISE EXCEPTION 'source_id is immutable on financing version % - create a new version', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."fin_tg_version_append_only"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.financing_freeze_completed_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.completed_at IS NOT NULL
     AND NEW.result_snapshot IS DISTINCT FROM OLD.result_snapshot THEN
    RAISE EXCEPTION 'financing_scenarios: result_snapshot is frozen once completed (scenario %) - duplicate the scenario instead of rewriting its result', OLD.scenario_number
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."financing_freeze_completed_snapshot"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.financing_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN NEW.updated_at := now(); RETURN NEW; END $function$;
REVOKE ALL ON FUNCTION public."financing_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.find_client_id_by_phone(p_phone text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  SELECT cl.id
  FROM public.unified_records cl
  WHERE cl.model_id = (SELECT id FROM public.models WHERE name = 'clients')
    AND public.ksa_phone_canon(p_phone) IS NOT NULL
    AND public.ksa_phone_canon(cl.data->>'phone_number') = public.ksa_phone_canon(p_phone)
  ORDER BY cl.created_at
  LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public."find_client_id_by_phone"(p_phone text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.folders_block_creation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE jwt_role text;
BEGIN
  BEGIN
    jwt_role := nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role';
  EXCEPTION WHEN OTHERS THEN jwt_role := NULL;
  END;
  -- Trusted server-side writers (migrations, seed, workers) pass through.
  IF jwt_role IS NULL OR jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'folders are frozen (Phase 3 · B9): new folders can no longer be created. Organise files by metadata in the Library instead. Existing folders stay browsable under Legacy folders.'
    USING ERRCODE = 'P0001';
END $function$;
REVOKE ALL ON FUNCTION public."folders_block_creation"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."folders_block_creation"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.freeze_apply_row(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model       record;
  v_table       text;
  v_field       jsonb;
  v_fname       text;
  v_ftype       text;
  v_is_multi    boolean;
  v_assignments text := '';
  v_arr         jsonb;
  v_row         jsonb;
  v_row_index   int;
  v_existing    int;
  v_overflow    text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'model % not found in freeze_apply_row', p_model_id; END IF;
  v_table := public.freeze_safe_ident(v_model.name);

  IF p_expected_version IS NOT NULL THEN
    EXECUTE format('SELECT version FROM public.%I WHERE id = $1', v_table) USING p_id INTO v_existing;
    IF v_existing IS NOT NULL AND v_existing <> p_expected_version THEN
      RAISE EXCEPTION 'version_mismatch: record was edited by another user (loaded v%, current v%)',
        p_expected_version, v_existing
      USING ERRCODE = 'WS409', HINT = 'reload the record to see latest changes';
    END IF;
  END IF;

  IF p_created_by IS NOT NULL THEN
    EXECUTE format('UPDATE public.%I SET created_by_user_id = COALESCE(created_by_user_id, $1) WHERE id = $2', v_table)
      USING p_created_by, p_id;
  END IF;

  FOR v_field IN
    SELECT field FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
         LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name'; v_ftype := v_field->>'type';
    v_is_multi := COALESCE((v_field->>'is_multi')::boolean, false);
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;
    IF public.freeze_is_virtual(v_ftype) THEN CONTINUE; END IF;
    IF COALESCE(v_field->>'storage','column') = 'overflow' THEN
      v_overflow := array_append(v_overflow, v_fname); CONTINUE;
    END IF;
    IF public.freeze_is_multi_value(v_ftype, v_is_multi) THEN CONTINUE; END IF;
    IF v_assignments <> '' THEN v_assignments := v_assignments || ', '; END IF;

    IF v_ftype = 'range' THEN
      v_assignments := v_assignments || format('%I = public.try_numeric(($1->%L)->>''min''), %I = public.try_numeric(($1->%L)->>''max'')',
        v_fname || '_min', v_fname, v_fname || '_max', v_fname);
    ELSIF v_ftype IN ('number', 'currency', 'formula') THEN
      v_assignments := v_assignments || format('%I = public.try_numeric($1->>%L)', v_fname, v_fname);
    ELSIF v_ftype IN ('date', 'datetime') THEN
      v_assignments := v_assignments || format('%I = public.try_timestamptz($1->>%L)', v_fname, v_fname);
    ELSIF v_ftype = 'checkbox' THEN
      v_assignments := v_assignments || format('%I = public.try_boolean($1->>%L)', v_fname, v_fname);
    ELSIF v_ftype IN ('notes', 'section_mirror', 'section_selector', 'assignee', 'multi_image', 'multi_video') THEN
      v_assignments := v_assignments || format('%I = $1->%L', v_fname, v_fname);
    ELSE
      v_assignments := v_assignments || format('%I = $1->>%L', v_fname, v_fname);
    END IF;
  END LOOP;

  IF v_assignments <> '' THEN
    EXECUTE format('UPDATE public.%I SET %s, updated_at = now() WHERE id = $2', v_table, v_assignments)
      USING p_data, p_id;
  END IF;

  IF array_length(v_overflow, 1) IS NOT NULL THEN
    EXECUTE format('UPDATE public.%I SET custom_data = COALESCE((SELECT jsonb_object_agg(k, $1->k) FROM unnest($2::text[]) AS k WHERE $1 ? k), ''{}''::jsonb), updated_at = now() WHERE id = $3', v_table)
      USING p_data, v_overflow, p_id;
  END IF;

  FOR v_field IN
    SELECT field FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
         LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name'; v_ftype := v_field->>'type';
    v_is_multi := COALESCE((v_field->>'is_multi')::boolean, false);
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;
    IF COALESCE(v_field->>'storage','column') = 'overflow' THEN CONTINUE; END IF;
    IF NOT public.freeze_is_multi_value(v_ftype, v_is_multi) THEN CONTINUE; END IF;
    EXECUTE format('DELETE FROM public.%I WHERE record_id = $1', v_table || '__' || v_fname) USING p_id;

    v_arr := p_data->v_fname;
    IF v_arr IS NULL OR jsonb_typeof(v_arr) <> 'array' THEN CONTINUE; END IF;

    IF v_ftype = 'multiselect' THEN
      EXECUTE format('INSERT INTO public.%I (record_id, value) SELECT $1, value::text FROM jsonb_array_elements_text($2)',
        v_table || '__' || v_fname) USING p_id, v_arr;
    ELSIF v_ftype = 'lookup' THEN
      EXECUTE format('INSERT INTO public.%I (record_id, target_record_id) SELECT $1, value::uuid FROM jsonb_array_elements_text($2) WHERE value <> ''''',
        v_table || '__' || v_fname) USING p_id, v_arr;
    ELSIF v_ftype = 'table' THEN
      v_row_index := 0;
      FOR v_row IN SELECT * FROM jsonb_array_elements(v_arr) LOOP
        EXECUTE format('INSERT INTO public.%I (record_id, row_index, %s) VALUES ($1, $2, %s)',
          v_table || '__' || v_fname,
          public.freeze_table_columns_dml(v_field->'table_columns', false),
          public.freeze_table_columns_dml(v_field->'table_columns', true)
        ) USING p_id, v_row_index, v_row;
        v_row_index := v_row_index + 1;
      END LOOP;
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_apply_row"(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."freeze_apply_row"(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid, p_expected_version integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.freeze_build_table_subtable_columns(p_columns jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_col  jsonb;
  v_name text;
  v_type text;
  v_out  text := '';
BEGIN
  IF p_columns IS NULL OR jsonb_typeof(p_columns) <> 'array' THEN
    RETURN 'placeholder_unused boolean';
  END IF;
  FOR v_col IN SELECT * FROM jsonb_array_elements(p_columns) LOOP
    v_name := v_col->>'name';
    v_type := v_col->>'type';
    IF v_name IS NULL OR v_name = '' THEN CONTINUE; END IF;
    PERFORM public.freeze_safe_ident(v_name);
    IF v_out <> '' THEN v_out := v_out || ', '; END IF;
    IF v_type IN ('number', 'currency', 'formula') THEN
      v_out := v_out || format('%I numeric', v_name);
    ELSIF v_type = 'date' THEN
      v_out := v_out || format('%I timestamptz', v_name);
    ELSE
      v_out := v_out || format('%I text', v_name);
    END IF;
  END LOOP;
  IF v_out = '' THEN v_out := 'placeholder_unused boolean'; END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_build_table_subtable_columns"(p_columns jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.freeze_check_coercion(p_model_id uuid)
 RETURNS TABLE(record_id uuid, field_name text, field_type text, raw_value text, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_field jsonb;
  v_fname text;
  v_ftype text;
  v_schema jsonb;
BEGIN
  SELECT schema INTO v_schema FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'model % not found', p_model_id;
  END IF;

  FOR v_field IN
    SELECT field
    FROM jsonb_array_elements(v_schema->'sections') AS sec(value),
         LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name';
    v_ftype := v_field->>'type';
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;

    IF v_ftype IN ('number', 'currency', 'formula') THEN
      RETURN QUERY
        SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
               'cannot coerce to numeric'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->>v_fname IS NOT NULL
          AND r.data->>v_fname <> ''
          AND public.try_numeric(r.data->>v_fname) IS NULL;

    ELSIF v_ftype IN ('date', 'datetime') THEN
      RETURN QUERY
        SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
               'cannot coerce to timestamptz'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->>v_fname IS NOT NULL
          AND r.data->>v_fname <> ''
          AND public.try_timestamptz(r.data->>v_fname) IS NULL;

    ELSIF v_ftype = 'checkbox' THEN
      RETURN QUERY
        SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
               'cannot coerce to boolean'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->>v_fname IS NOT NULL
          AND r.data->>v_fname <> ''
          AND public.try_boolean(r.data->>v_fname) IS NULL;

    ELSIF v_ftype = 'range' THEN
      RETURN QUERY
        SELECT r.id, v_fname || '.min', v_ftype, r.data->v_fname->>'min',
               'cannot coerce range min to numeric'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->v_fname->>'min' IS NOT NULL
          AND r.data->v_fname->>'min' <> ''
          AND public.try_numeric(r.data->v_fname->>'min') IS NULL;
      RETURN QUERY
        SELECT r.id, v_fname || '.max', v_ftype, r.data->v_fname->>'max',
               'cannot coerce range max to numeric'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->v_fname->>'max' IS NOT NULL
          AND r.data->v_fname->>'max' <> ''
          AND public.try_numeric(r.data->v_fname->>'max') IS NULL;

    ELSIF v_ftype = 'multiselect' THEN
      RETURN QUERY
        SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
               'multiselect value must be a JSON array'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->v_fname IS NOT NULL
          AND jsonb_typeof(r.data->v_fname) NOT IN ('array', 'null');

    -- multi_image / multi_video land in a jsonb column and every reader
    -- treats them as arrays, so a non-array here is a real defect.
    ELSIF v_ftype IN ('multi_image', 'multi_video') THEN
      RETURN QUERY
        SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
               'multi_image/multi_video value must be a JSON array'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->v_fname IS NOT NULL
          AND jsonb_typeof(r.data->v_fname) NOT IN ('array', 'null');

    ELSIF v_ftype = 'lookup' THEN
      IF COALESCE((v_field->>'is_multi')::boolean, false) THEN
        RETURN QUERY
          SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
                 'multi-lookup value must be a JSON array'::text
          FROM records r
          WHERE r.model_id = p_model_id
            AND r.data ? v_fname
            AND r.data->v_fname IS NOT NULL
            AND jsonb_typeof(r.data->v_fname) NOT IN ('array', 'null');
      END IF;

    ELSIF v_ftype = 'table' THEN
      RETURN QUERY
        SELECT r.id, v_fname, v_ftype, r.data->>v_fname,
               'table value must be a JSON array of rows'::text
        FROM records r
        WHERE r.model_id = p_model_id
          AND r.data ? v_fname
          AND r.data->v_fname IS NOT NULL
          AND jsonb_typeof(r.data->v_fname) NOT IN ('array', 'null');
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_check_coercion"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."freeze_check_coercion"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.freeze_copy_records(p_model_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model record;
  v_table text;
  v_rec   record;
BEGIN
  SELECT * INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND OR NOT v_model.is_hardcoded THEN RETURN; END IF;
  v_table := public.freeze_safe_ident(v_model.name);

  FOR v_rec IN
    SELECT id, data, created_by_user_id, created_at, updated_at
      FROM records WHERE model_id = p_model_id
  LOOP
    -- Insert the parent row with timestamps + creator stamp preserved.
    EXECUTE format(
      'INSERT INTO public.%I (id, created_by_user_id, created_at, updated_at) VALUES ($1, $2, $3, $4)',
      v_table
    ) USING v_rec.id, v_rec.created_by_user_id, v_rec.created_at, v_rec.updated_at;

    -- Apply the JSONB payload (scalar columns + junctions + subtables).
    -- We pass NULL for p_created_by because the parent INSERT above
    -- already set the column; freeze_apply_row's COALESCE keeps it.
    PERFORM public.freeze_apply_row(p_model_id, v_rec.id, v_rec.data, NULL);
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_copy_records"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."freeze_copy_records"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.freeze_is_multi_value(p_ftype text, p_is_multi boolean)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_ftype = 'multiselect'
      OR p_ftype = 'table'
      OR (p_ftype = 'lookup' AND COALESCE(p_is_multi, false));
$function$;
REVOKE ALL ON FUNCTION public."freeze_is_multi_value"(p_ftype text, p_is_multi boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.freeze_is_virtual(p_ftype text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_ftype = 'mirror';
$function$;
REVOKE ALL ON FUNCTION public."freeze_is_virtual"(p_ftype text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.freeze_model(p_model_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model       record;
  v_table       text;
  v_columns     text := '';
  v_field       jsonb;
  v_fname       text;
  v_ftype       text;
  v_is_multi    boolean;
  v_failures    int;
  v_record_count int;
  v_seq_name    text;
  v_max_num     bigint;
BEGIN
  SELECT * INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'model % not found', p_model_id; END IF;
  IF v_model.is_hardcoded THEN RAISE EXCEPTION 'model "%" is already frozen', v_model.name; END IF;
  IF NOT public.is_freezable_model(v_model.name) THEN
    RAISE EXCEPTION 'model "%" is not freezable (custom-UI model)', v_model.name;
  END IF;

  v_table := public.freeze_safe_ident(v_model.name);

  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = v_table) THEN
    RAISE EXCEPTION 'table public.% already exists — drop it before re-freezing', v_table;
  END IF;

  SELECT count(*) INTO v_failures FROM public.freeze_check_coercion(p_model_id);
  IF v_failures > 0 THEN
    RAISE EXCEPTION 'freeze aborted: % records have coercion failures (call freeze_check_coercion to see them)', v_failures;
  END IF;

  FOR v_field IN
    SELECT field FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
                      LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name';
    v_ftype := v_field->>'type';
    v_is_multi := COALESCE((v_field->>'is_multi')::boolean, false);
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;
    IF public.freeze_is_virtual(v_ftype) THEN CONTINUE; END IF;
    IF public.freeze_is_multi_value(v_ftype, v_is_multi) THEN CONTINUE; END IF;
    IF COALESCE(v_field->>'storage','column') = 'overflow' THEN CONTINUE; END IF;
    PERFORM public.freeze_safe_ident(v_fname);
    IF v_columns <> '' THEN v_columns := v_columns || ', '; END IF;
    IF v_ftype = 'range' THEN
      v_columns := v_columns || format('%I numeric, %I numeric', v_fname || '_min', v_fname || '_max');
    ELSIF v_ftype IN ('number', 'currency', 'formula') THEN
      v_columns := v_columns || format('%I numeric', v_fname);
    ELSIF v_ftype IN ('date', 'datetime') THEN
      v_columns := v_columns || format('%I timestamptz', v_fname);
    ELSIF v_ftype = 'checkbox' THEN
      v_columns := v_columns || format('%I boolean', v_fname);
    -- multi_image / multi_video hold a JSON ARRAY of urls. They used to fall
    -- through to text below, which stored the array as a STRING and made
    -- data.<field> a jsonb string instead of an array for every reader.
    ELSIF v_ftype IN ('notes', 'section_mirror', 'section_selector', 'assignee', 'multi_image', 'multi_video') THEN
      v_columns := v_columns || format('%I jsonb', v_fname);
    ELSE
      v_columns := v_columns || format('%I text', v_fname);
    END IF;
  END LOOP;

  EXECUTE format(
    'CREATE TABLE public.%I (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), %s, custom_data jsonb NOT NULL DEFAULT ''{}''::jsonb, created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())',
    v_table,
    CASE WHEN v_columns = '' THEN 'placeholder_unused boolean' ELSE v_columns END
  );

  EXECUTE format(
    'CREATE TRIGGER set_updated_at_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()',
    v_table, v_table
  );

  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', v_table);

  FOR v_field IN
    SELECT field FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
                      LATERAL jsonb_array_elements(sec.value->'fields') AS field
  LOOP
    v_fname := v_field->>'name';
    v_ftype := v_field->>'type';
    v_is_multi := COALESCE((v_field->>'is_multi')::boolean, false);
    IF v_fname IS NULL OR v_fname = '' THEN CONTINUE; END IF;
    IF NOT public.freeze_is_multi_value(v_ftype, v_is_multi) THEN CONTINUE; END IF;
    IF COALESCE(v_field->>'storage','column') = 'overflow' THEN CONTINUE; END IF;
    PERFORM public.freeze_safe_ident(v_fname);

    IF v_ftype = 'multiselect' THEN
      EXECUTE format('CREATE TABLE public.%I (record_id uuid NOT NULL REFERENCES public.%I(id) ON DELETE CASCADE, value text NOT NULL, PRIMARY KEY (record_id, value))',
        v_table || '__' || v_fname, v_table);
    ELSIF v_ftype = 'lookup' THEN
      EXECUTE format('CREATE TABLE public.%I (record_id uuid NOT NULL REFERENCES public.%I(id) ON DELETE CASCADE, target_record_id uuid NOT NULL, PRIMARY KEY (record_id, target_record_id))',
        v_table || '__' || v_fname, v_table);
    ELSIF v_ftype = 'table' THEN
      EXECUTE format('CREATE TABLE public.%I (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), record_id uuid NOT NULL REFERENCES public.%I(id) ON DELETE CASCADE, row_index int NOT NULL, %s, created_at timestamptz NOT NULL DEFAULT now())',
        v_table || '__' || v_fname, v_table,
        public.freeze_build_table_subtable_columns(v_field->'table_columns'));
      EXECUTE format('CREATE INDEX %I ON public.%I (record_id, row_index)',
        'idx_' || v_table || '__' || v_fname || '_record', v_table || '__' || v_fname);
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table || '__' || v_fname);
    EXECUTE format('CREATE POLICY "frozen_junction_view" ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.%I p WHERE p.id = record_id))',
      v_table || '__' || v_fname, v_table);
    EXECUTE format('CREATE POLICY "frozen_junction_write" ON public.%I FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.%I p WHERE p.id = record_id)) WITH CHECK (EXISTS (SELECT 1 FROM public.%I p WHERE p.id = record_id))',
      v_table || '__' || v_fname, v_table, v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', v_table || '__' || v_fname);
  END LOOP;

  FOR v_field IN
    SELECT field FROM jsonb_array_elements(v_model.schema->'sections') AS sec(value),
                      LATERAL jsonb_array_elements(sec.value->'fields') AS field
    WHERE field->>'type' = 'auto_id'
  LOOP
    v_fname    := v_field->>'name';
    v_seq_name := v_table || '__' || v_fname || '_seq';
    EXECUTE format(
      $q$SELECT COALESCE(max((regexp_replace(data->>%L, '^.*?(\d+)$', '\1'))::bigint), 0)
         FROM records WHERE model_id = $1 AND data->>%L ~ '\d+'$q$,
      v_fname, v_fname
    ) USING p_model_id INTO v_max_num;
    EXECUTE format('CREATE SEQUENCE public.%I START WITH %s', v_seq_name, GREATEST(v_max_num + 1, 1));
    EXECUTE format('GRANT USAGE ON SEQUENCE public.%I TO authenticated', v_seq_name);
  END LOOP;

  UPDATE models SET is_hardcoded = true, table_name = v_table WHERE id = p_model_id;
  PERFORM public.freeze_copy_records(p_model_id);
  EXECUTE format('DROP VIEW IF EXISTS public.%I', 'v_' || v_table);
  PERFORM public.regenerate_frozen_model_artifacts(p_model_id);
  SELECT count(*) INTO v_record_count FROM records WHERE model_id = p_model_id;
  DELETE FROM records WHERE model_id = p_model_id;
  PERFORM public.rebuild_unified_records();

  RETURN jsonb_build_object('model_id', p_model_id, 'model_name', v_model.name,
    'table_name', v_table, 'rows_copied', v_record_count, 'frozen_at', now());
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_model"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."freeze_model"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.freeze_model_safe(p_model_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model record;
  v_locked boolean;
  v_result jsonb;
BEGIN
  v_locked := pg_try_advisory_xact_lock(hashtext('freeze_model:' || p_model_id::text));
  IF NOT v_locked THEN
    RAISE EXCEPTION 'freeze_model_safe: another freeze is already in progress for model %', p_model_id
      USING ERRCODE = 'lock_not_available';
  END IF;

  SELECT id, name, is_hardcoded INTO v_model FROM public.models WHERE id = p_model_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'freeze_model_safe: model % not found', p_model_id;
  END IF;
  IF v_model.is_hardcoded THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_frozen', true,
      'model_id', v_model.id,
      'model_name', v_model.name
    );
  END IF;

  v_result := public.freeze_model(p_model_id);

  BEGIN
    INSERT INTO public.activity_log (
      category, event_type, actor_user_id, actor_email,
      target_model_id, target_label, summary_ar, summary_en, status, details
    )
    VALUES (
      'system',
      'model_freeze',
      (SELECT auth.uid()),
      NULL,
      p_model_id,
      v_model.name,
      'تم تجميد النموذج "' || v_model.name || '"',
      'Froze model "' || v_model.name || '"',
      'success',
      v_result
    );
  EXCEPTION WHEN others THEN
    RAISE NOTICE '[freeze_model_safe] activity_log insert failed: %', SQLERRM;
  END;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_model_safe"(p_model_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."freeze_model_safe"(p_model_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.freeze_safe_ident(p text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p IS NULL OR p = '' THEN
    RAISE EXCEPTION 'identifier may not be empty';
  END IF;
  IF p !~ '^[a-z_][a-z0-9_]*$' THEN
    RAISE EXCEPTION 'invalid identifier: %', p;
  END IF;
  IF length(p) > 50 THEN
    RAISE EXCEPTION 'identifier too long (>50 chars): %', p;
  END IF;
  RETURN p;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_safe_ident"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.freeze_table_columns_dml(p_columns jsonb, p_values boolean)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_col   jsonb;
  v_name  text;
  v_type  text;
  v_out   text := '';
BEGIN
  IF p_columns IS NULL OR jsonb_typeof(p_columns) <> 'array' THEN
    RETURN '';
  END IF;
  FOR v_col IN SELECT * FROM jsonb_array_elements(p_columns) LOOP
    v_name := v_col->>'name';
    v_type := v_col->>'type';
    IF v_name IS NULL OR v_name = '' THEN CONTINUE; END IF;
    IF v_out <> '' THEN v_out := v_out || ', '; END IF;
    IF p_values THEN
      IF v_type IN ('number', 'currency', 'formula') THEN
        v_out := v_out || format('public.try_numeric($3->>%L)', v_name);
      ELSIF v_type = 'date' THEN
        v_out := v_out || format('public.try_timestamptz($3->>%L)', v_name);
      ELSE
        v_out := v_out || format('$3->>%L', v_name);
      END IF;
    ELSE
      v_out := v_out || format('%I', v_name);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."freeze_table_columns_dml"(p_columns jsonb, p_values boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.frozen_bump_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF OLD.version = NEW.version THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."frozen_bump_version"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.generation_job_cancel(p_job_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_status  text;
  v_record  uuid;
  v_message text;
BEGIN
  SELECT status, record_id, message_id
    INTO v_status, v_record, v_message
    FROM public.generation_jobs
   WHERE id = p_job_id AND user_id = auth.uid()
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_status NOT IN ('queued','running') THEN
    RETURN v_status;
  END IF;
  UPDATE public.generation_jobs
     SET status = 'cancelled', finished_at = now()
   WHERE id = p_job_id;
  UPDATE public.records r
     SET data = jsonb_set(r.data, '{messages}', (
           SELECT jsonb_agg(
             CASE WHEN msg->>'id' = v_message
                  THEN msg || jsonb_build_object('status','cancelled')
                  ELSE msg END)
           FROM jsonb_array_elements(r.data->'messages') AS msg
         ), true),
         updated_at = now()
   WHERE r.id = v_record AND r.data ? 'messages';
  RETURN v_status;
END;
$function$;
REVOKE ALL ON FUNCTION public."generation_job_cancel"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."generation_job_cancel"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.generation_job_claim_next(p_worker_id text, p_kind text DEFAULT 'image'::text)
 RETURNS TABLE(job_id uuid, record_id uuid, message_id text, generation_id text, user_id uuid, kind text, prompt text, params jsonb, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  UPDATE public.generation_jobs
     SET status     = 'running',
         worker_id  = p_worker_id,
         started_at = now(),
         attempts   = generation_jobs.attempts + 1
   WHERE id = (
     SELECT id FROM public.generation_jobs
      WHERE status = 'queued' AND kind = p_kind
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
   )
   RETURNING id, record_id, message_id, generation_id, user_id, kind, prompt, params, attempts;
$function$;
REVOKE ALL ON FUNCTION public."generation_job_claim_next"(p_worker_id text, p_kind text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."generation_job_claim_next"(p_worker_id text, p_kind text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.generation_job_complete(p_job_id uuid, p_result jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.generation_jobs
       SET status = 'completed', finished_at = now(), result = p_result, error = NULL
     WHERE id = p_job_id AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."generation_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."generation_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.generation_job_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  WITH updated AS (
    UPDATE public.generation_jobs
       SET status = 'failed', finished_at = now(), error = p_error
     WHERE id = p_job_id AND status = 'running'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM updated);
$function$;
REVOKE ALL ON FUNCTION public."generation_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."generation_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.generation_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_count int  := 0;
  v_msg   text := 'watchdog: generation did not finish within 15 minutes — likely crashed mid-run. Press Retry to try again.';
BEGIN
  WITH stale AS (
    UPDATE public.generation_jobs
       SET status      = 'failed',
           finished_at = now(),
           error       = v_msg
     WHERE status = 'running'
       AND started_at < now() - interval '15 minutes'
    RETURNING id, record_id, message_id
  ),
  by_record AS (
    SELECT record_id, array_agg(message_id) AS msg_ids
      FROM stale
     GROUP BY record_id
  ),
  recs AS (
    UPDATE public.records r
       SET data = jsonb_set(r.data, '{messages}', (
             SELECT jsonb_agg(
               CASE WHEN msg->>'id' = ANY(b.msg_ids)
                    THEN msg || jsonb_build_object('status','failed','error',v_msg)
                    ELSE msg END)
             FROM jsonb_array_elements(r.data->'messages') AS msg
           ), true),
           updated_at = now()
      FROM by_record b
     WHERE r.id = b.record_id
       AND r.data ? 'messages'
    RETURNING 1
  ),
  recs_cleaning AS (
    UPDATE public.records r
       SET data = jsonb_set(r.data, '{cleaning}', (
             SELECT jsonb_agg(
               CASE WHEN c->>'id' = ANY(b.msg_ids)
                    THEN c || jsonb_build_object('status','failed','error',v_msg)
                    ELSE c END)
             FROM jsonb_array_elements(r.data->'cleaning') AS c
           ), true),
           updated_at = now()
      FROM by_record b
     WHERE r.id = b.record_id
       AND r.data ? 'cleaning'
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count FROM stale;

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."generation_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."generation_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_apply_review_decisions()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n integer;
BEGIN
  WITH upd AS (
    UPDATE public.records p
    SET data = p.data || jsonb_build_object(
        'district_lookup', q.chosen_district_id::text,
        'district_name',  d.data->>'display_name',
        'city_lookup',    d.data->>'city_lookup',
        'region_lookup',  d.data->>'region_lookup',
        'district_match_status', 'manual_selected',
        'location_verified_at', '2026-06-25',
        'district_migration_notes', 'manual review'||coalesce(' — '||q.reviewer_note,''))
    FROM public._geo_review_queue q
    JOIN public.records d ON d.id = q.chosen_district_id
    WHERE p.id = q.project_id AND q.chosen_district_id IS NOT NULL
      AND p.model_id = '220c49b9-de57-492d-9eca-c0d9f54fd40f'
    RETURNING 1)
  SELECT count(*) INTO n FROM upd;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."geo_apply_review_decisions"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_apply_review_decisions"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_boundaries_resync_names()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE d int; c int; r int;
BEGIN
  UPDATE public.geo_boundaries gb
  SET name_ar = x.name_ar, name_en = x.name_en, record_id = x.id, updated_at = now()
  FROM public.districts x
  WHERE gb.tier = 'district' AND gb.external_id = x.spl_district_id
    AND (gb.name_ar IS DISTINCT FROM x.name_ar OR gb.name_en IS DISTINCT FROM x.name_en);
  GET DIAGNOSTICS d = ROW_COUNT;

  UPDATE public.geo_boundaries gb
  SET name_ar = x.name_ar, name_en = x.name_en, record_id = x.id, updated_at = now()
  FROM public.cities x
  WHERE gb.tier = 'city' AND gb.external_id = x.spl_city_id
    AND (gb.name_ar IS DISTINCT FROM x.name_ar OR gb.name_en IS DISTINCT FROM x.name_en);
  GET DIAGNOSTICS c = ROW_COUNT;

  UPDATE public.geo_boundaries gb
  SET name_ar = x.name_ar, name_en = x.name_en, record_id = x.id, updated_at = now()
  FROM public.regions x
  WHERE gb.tier = 'region' AND gb.external_id = x.id::text
    AND (gb.name_ar IS DISTINCT FROM x.name_ar OR gb.name_en IS DISTINCT FROM x.name_en);
  GET DIAGNOSTICS r = ROW_COUNT;

  -- Rows whose source record no longer exists: a district deleted after the backfill
  -- would otherwise keep drawing on the map forever.
  DELETE FROM public.geo_boundaries gb
  WHERE gb.tier = 'district'
    AND NOT EXISTS (SELECT 1 FROM public.districts x WHERE x.spl_district_id = gb.external_id);

  RETURN jsonb_build_object('districts', d, 'cities', c, 'regions', r);
END; $function$;
REVOKE ALL ON FUNCTION public."geo_boundaries_resync_names"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_boundaries_resync_names"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_boundary_import_admin(p_row jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tier text := p_row->>'level';
  v_cc   text := p_row->>'country_code';
  v_ext  text := p_row->>'ref_id';
  v_rec  uuid;
  v_parent text;
  v_geom geometry;
BEGIN
  v_geom := ST_Multi(ST_CollectionExtract(
              ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(p_row->>'geometry_geojson'), 4326)), 3));
  IF v_geom IS NULL OR ST_IsEmpty(v_geom) THEN
    RAISE EXCEPTION 'empty geometry for % % %', v_tier, v_cc, v_ext;
  END IF;

  IF v_tier = 'region' THEN
    SELECT r.id INTO v_rec
    FROM public.unified_records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'regions'
    WHERE coalesce(r.data->>'country_code','') = v_cc
      AND public._geo_norm_admin_name(r.data->>'name_ar')
        = public._geo_norm_admin_name(p_row->>'name_ar')
    LIMIT 1;
    IF v_rec IS NULL THEN
      RAISE WARNING 'geo_boundary_import_admin: region %/% matched no regions record; keying by ISO %',
        v_cc, p_row->>'name_ar', v_ext;
    ELSE
      v_ext := v_rec::text;
    END IF;
    v_parent := v_cc;
  ELSIF v_tier = 'country' THEN
    SELECT r.id INTO v_rec
    FROM public.unified_records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'countries'
    WHERE r.data->>'iso_code' = v_cc LIMIT 1;
    v_ext := v_cc;
    v_parent := NULL;
  ELSE
    RAISE EXCEPTION 'geo_boundary_import_admin only handles country/region, got %', v_tier;
  END IF;

  INSERT INTO public.geo_boundaries
    (tier, external_id, record_id, parent_external_id, country_code, name_ar, name_en, geom, source, updated_at)
  VALUES (v_tier, v_ext, v_rec, v_parent, v_cc,
          p_row->>'name_ar', p_row->>'name_en', v_geom,
          'osm: boundary=administrative relation ' || coalesce(p_row->>'osm_id','?'), now())
  ON CONFLICT (tier, external_id) DO UPDATE
    SET record_id = coalesce(excluded.record_id, geo_boundaries.record_id),
        parent_external_id = excluded.parent_external_id,
        country_code = excluded.country_code,
        name_ar = coalesce(excluded.name_ar, geo_boundaries.name_ar),
        name_en = coalesce(excluded.name_en, geo_boundaries.name_en),
        geom = excluded.geom, source = excluded.source, updated_at = now();

  RETURN jsonb_build_object('tier', v_tier, 'external_id', v_ext,
                            'joined', v_rec IS NOT NULL, 'points', ST_NPoints(v_geom));
END;
$function$;
REVOKE ALL ON FUNCTION public."geo_boundary_import_admin"(p_row jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_boundary_import_admin"(p_row jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_boundary_stage_apply()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_applied int; v_invalid int;
BEGIN
  INSERT INTO public.geo_boundaries
    (tier, external_id, parent_external_id, country_code, name_ar, name_en, geom, source, updated_at)
  SELECT s.tier, s.external_id, s.parent_external_id, s.country_code, s.name_ar, s.name_en,
         ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(s.geojson::text), 4326)),
         s.source, now()
  FROM public._geo_boundary_stage s
  ON CONFLICT (tier, external_id) DO UPDATE SET
    parent_external_id = EXCLUDED.parent_external_id,
    country_code = EXCLUDED.country_code,
    name_ar = EXCLUDED.name_ar, name_en = EXCLUDED.name_en,
    geom = EXCLUDED.geom, source = EXCLUDED.source, updated_at = now();
  GET DIAGNOSTICS v_applied = ROW_COUNT;
  SELECT count(*) INTO v_invalid FROM public.geo_boundaries WHERE NOT ST_IsValid(geom);
  RETURN jsonb_build_object('applied', v_applied, 'invalid_geometry', v_invalid);
END; $function$;
REVOKE ALL ON FUNCTION public."geo_boundary_stage_apply"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_boundary_stage_apply"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_boundary_stage_reset()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v int;
BEGIN
  DELETE FROM public._geo_boundary_stage WHERE external_id IS NOT NULL;
  GET DIAGNOSTICS v = ROW_COUNT;
  RETURN jsonb_build_object('cleared', v);
END; $function$;
REVOKE ALL ON FUNCTION public."geo_boundary_stage_reset"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_boundary_stage_reset"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_map_elements(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision, p_zoom integer, p_categories text[], p_max_features integer DEFAULT 600)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_env       geometry;
  v_tol       double precision;
  v_cap       int := greatest(1, least(coalesce(p_max_features, 600), 2000));
  v_line_cats text[] := ARRAY['roads_major', 'ring_roads', 'metro_lines'];
  v_req_line  text[];
  v_req_point text[];
  v_lines     jsonb;
  v_points    jsonb;
  v_empty     jsonb := jsonb_build_object('type', 'FeatureCollection', 'features', '[]'::jsonb);
BEGIN
  IF p_categories IS NULL OR array_length(p_categories, 1) IS NULL THEN
    RETURN jsonb_build_object('lines', v_empty, 'points', v_empty, 'zoom', p_zoom);
  END IF;

  v_env := ST_MakeEnvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326);
  v_tol := 360.0 / (256.0 * power(2, greatest(p_zoom, 1))) * 2.0;

  v_req_line  := ARRAY(SELECT unnest(p_categories) INTERSECT SELECT unnest(v_line_cats));
  v_req_point := ARRAY(SELECT unnest(p_categories) EXCEPT   SELECT unnest(v_line_cats));

  IF array_length(v_req_line, 1) IS NOT NULL THEN
    SELECT jsonb_build_object('type', 'FeatureCollection',
             'features', coalesce(jsonb_agg(f), '[]'::jsonb))
      INTO v_lines
    FROM (
      SELECT jsonb_build_object(
        'type', 'Feature', 'id', e.external_id,
        'properties', jsonb_build_object('external_id', e.external_id, 'category', e.category,
          'type', e.type, 'name_ar', e.name_ar, 'name_en', e.name_en),
        'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(e.geom, v_tol), 5)::jsonb) AS f
      FROM public.geo_elements e
      WHERE e.category = ANY(v_req_line)
        AND e.geom_kind = 'linestring'
        AND e.is_active
        AND coalesce(e.review_status, 'approved') <> 'rejected'
        AND e.geom && v_env
      ORDER BY ST_Length(e.geom) DESC
      LIMIT v_cap
    ) t;
  ELSE
    v_lines := v_empty;
  END IF;

  IF array_length(v_req_point, 1) IS NOT NULL THEN
    SELECT jsonb_build_object('type', 'FeatureCollection',
             'features', coalesce(jsonb_agg(f), '[]'::jsonb))
      INTO v_points
    FROM (
      SELECT jsonb_build_object(
        'type', 'Feature', 'id', d.external_id,
        'properties', jsonb_build_object('external_id', d.external_id, 'category', d.category,
          'type', d.type, 'name_ar', d.name_ar, 'name_en', d.name_en),
        'geometry', ST_AsGeoJSON(ST_PointOnSurface(d.geom), 5)::jsonb) AS f
      FROM (
        SELECT DISTINCT ON (e.category, lower(coalesce(e.name_ar, e.name_en, e.external_id)))
               e.external_id, e.category, e.type, e.name_ar, e.name_en, e.geom, e.confidence_score
        FROM public.geo_elements e
        WHERE e.category = ANY(v_req_point)
          AND e.is_active AND e.is_searchable
          AND coalesce(e.review_status, 'approved') = 'approved'
          AND e.geom && v_env
        ORDER BY e.category, lower(coalesce(e.name_ar, e.name_en, e.external_id)),
                 (e.geom_kind = 'point') DESC, e.confidence_score DESC NULLS LAST
      ) d
      ORDER BY d.confidence_score DESC NULLS LAST
      LIMIT v_cap
    ) t;
  ELSE
    v_points := v_empty;
  END IF;

  RETURN jsonb_build_object('lines', v_lines, 'points', v_points, 'zoom', p_zoom);
END; $function$;
REVOKE ALL ON FUNCTION public."geo_map_elements"(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision, p_zoom integer, p_categories text[], p_max_features integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_map_elements"(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision, p_zoom integer, p_categories text[], p_max_features integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_map_layers(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision, p_zoom integer, p_max_features integer DEFAULT 400)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_env      geometry;
  v_tier     text;
  v_tol      double precision;
  v_minspan  double precision;
  v_cap      int := greatest(1, least(coalesce(p_max_features, 400), 2000));
  v_bounds   jsonb;
  v_roads    jsonb;
  v_marks    jsonb;
  v_total    int;
  v_shown    int;
BEGIN
  v_env  := ST_MakeEnvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326);
  v_tier := public.geo_map_tier_for_zoom(p_zoom);
  v_tol := 360.0 / (256.0 * power(2, greatest(p_zoom, 1))) * 2.0;
  v_minspan := v_tol * 2.0;

  -- DISTINCT ON the entity, not the row. `record_id` is the same for two rows
  -- describing one region under different key conventions; falling back to
  -- external_id keeps rows that legitimately have no record (countries).
  -- Newest wins, then the richer geometry, so the tie-break is deterministic.
  WITH deduped AS (
    SELECT DISTINCT ON (b.tier, coalesce(b.record_id::text, b.external_id))
           b.external_id, b.record_id, b.parent_external_id, b.tier,
           b.name_ar, b.name_en, b.country_code, b.geom
    FROM public.geo_boundaries b
    WHERE b.tier = v_tier
      AND b.geom && v_env
      AND greatest(ST_XMax(b.geom) - ST_XMin(b.geom), ST_YMax(b.geom) - ST_YMin(b.geom)) >= v_minspan
    ORDER BY b.tier, coalesce(b.record_id::text, b.external_id), b.updated_at DESC, ST_NPoints(b.geom) DESC
  ),
  picked AS (
    SELECT * FROM deduped ORDER BY ST_Area(geom) DESC LIMIT v_cap
  )
  SELECT jsonb_build_object('type', 'FeatureCollection',
           'features', coalesce(jsonb_agg(jsonb_build_object(
             'type', 'Feature',
             'id', p.tier || ':' || p.external_id,
             'properties', jsonb_build_object(
               'tier', p.tier, 'external_id', p.external_id, 'record_id', p.record_id,
               'parent_external_id', p.parent_external_id, 'country_code', p.country_code,
               'name_ar', p.name_ar, 'name_en', p.name_en),
             'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(p.geom, v_tol), 5)::jsonb)), '[]'::jsonb)),
         count(*)
    INTO v_bounds, v_shown
  FROM picked p;

  -- Total counts DEDUPED entities too, else `truncated` would lie whenever a second
  -- convention doubled the raw row count.
  SELECT count(*) INTO v_total FROM (
    SELECT DISTINCT coalesce(b.record_id::text, b.external_id)
    FROM public.geo_boundaries b
    WHERE b.tier = v_tier AND b.geom && v_env) t;

  IF p_zoom >= 9 THEN
    SELECT jsonb_build_object('type', 'FeatureCollection',
             'features', coalesce(jsonb_agg(jsonb_build_object(
               'type', 'Feature', 'id', e.external_id,
               'properties', jsonb_build_object('external_id', e.external_id, 'category', e.category,
                 'type', e.type, 'name_ar', e.name_ar, 'name_en', e.name_en, 'geom_kind', e.geom_kind),
               'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(e.geom, v_tol), 5)::jsonb)), '[]'::jsonb))
      INTO v_roads
    FROM (SELECT * FROM public.geo_elements
           WHERE category IN ('roads_major', 'ring_roads', 'metro_lines')
             AND is_active AND geom && v_env
           ORDER BY ST_Length(geom) DESC LIMIT least(v_cap, 150)) e;
  ELSE
    v_roads := jsonb_build_object('type', 'FeatureCollection', 'features', '[]'::jsonb);
  END IF;

  IF p_zoom >= 11 THEN
    SELECT jsonb_build_object('type', 'FeatureCollection',
             'features', coalesce(jsonb_agg(jsonb_build_object(
               'type', 'Feature', 'id', e.external_id,
               'properties', jsonb_build_object('external_id', e.external_id, 'category', e.category,
                 'type', e.type, 'name_ar', e.name_ar, 'name_en', e.name_en, 'geom_kind', e.geom_kind),
               'geometry', ST_AsGeoJSON(ST_PointOnSurface(e.geom), 5)::jsonb)), '[]'::jsonb))
      INTO v_marks
    FROM (SELECT * FROM public.geo_elements
           WHERE category IN ('landmarks', 'malls', 'universities', 'airports_transport', 'islands')
             AND is_active AND is_searchable AND review_status = 'approved'
             AND geom && v_env
           ORDER BY confidence_score DESC NULLS LAST LIMIT least(v_cap, 200)) e;
  ELSE
    v_marks := jsonb_build_object('type', 'FeatureCollection', 'features', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'tier', v_tier, 'zoom', p_zoom, 'simplify_tolerance', v_tol,
    'boundaries', v_bounds, 'roads', v_roads, 'landmarks', v_marks,
    'boundaries_total', v_total, 'boundaries_shown', coalesce(v_shown, 0),
    'truncated', v_total > coalesce(v_shown, 0));
END; $function$;
REVOKE ALL ON FUNCTION public."geo_map_layers"(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision, p_zoom integer, p_max_features integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_map_layers"(p_min_lng double precision, p_min_lat double precision, p_max_lng double precision, p_max_lat double precision, p_zoom integer, p_max_features integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_map_tier_for_zoom(p_zoom integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  -- Bands chosen so the outline on screen is always the one you could meaningfully
  -- click: whole-Gulf view → countries, national view → regions, metro view → the city
  -- extent, street view → districts.
  SELECT CASE
    WHEN p_zoom <= 5 THEN 'country'
    WHEN p_zoom <= 7 THEN 'region'
    WHEN p_zoom <= 9 THEN 'city'
    ELSE 'district'
  END;
$function$;
REVOKE ALL ON FUNCTION public."geo_map_tier_for_zoom"(p_zoom integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.geo_pref_backfill_claim_next(p_worker_id text, p_run_id text, p_max_attempts integer DEFAULT 3)
 RETURNS TABLE(job_id uuid, run_id text, client_id uuid, attempts integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.geo_pref_backfill_jobs j
     SET status = 'running', worker_id = p_worker_id, started_at = now(), updated_at = now(), attempts = j.attempts + 1
   WHERE j.id = (SELECT s.id FROM public.geo_pref_backfill_jobs s
      WHERE s.run_id = p_run_id AND (s.status = 'pending' OR (s.status = 'failed' AND s.attempts < p_max_attempts))
      ORDER BY (s.status = 'failed'), s.created_at FOR UPDATE SKIP LOCKED LIMIT 1)
   RETURNING j.id, j.run_id, j.client_id, j.attempts;
$function$;
REVOKE ALL ON FUNCTION public."geo_pref_backfill_claim_next"(p_worker_id text, p_run_id text, p_max_attempts integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_pref_backfill_claim_next"(p_worker_id text, p_run_id text, p_max_attempts integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_pref_backfill_complete(p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH updated AS (UPDATE public.geo_pref_backfill_jobs SET status='done', finished_at=now(), updated_at=now(), last_error=NULL
     WHERE id = p_job_id AND status = 'running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated); $function$;
REVOKE ALL ON FUNCTION public."geo_pref_backfill_complete"(p_job_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_pref_backfill_complete"(p_job_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_pref_backfill_enqueue(p_run_id text, p_client_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(inserted integer, skipped integer, total integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_ids uuid[]; v_ins int; v_total int;
BEGIN
  IF p_client_ids IS NULL OR array_length(p_client_ids, 1) IS NULL THEN
    SELECT array_agg(client_id) INTO v_ids FROM public.geo_pref_gold_split WHERE split = 'dev';
  ELSE
    SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_client_ids) AS x;
  END IF;
  v_total := COALESCE(array_length(v_ids, 1), 0);
  IF v_total = 0 THEN RETURN QUERY SELECT 0, 0, 0; RETURN; END IF;
  WITH ins AS (
    INSERT INTO public.geo_pref_backfill_jobs (run_id, client_id)
    SELECT p_run_id, x FROM unnest(v_ids) AS x
    ON CONFLICT (run_id, client_id) DO NOTHING RETURNING 1)
  SELECT count(*)::int INTO v_ins FROM ins;
  RETURN QUERY SELECT v_ins, (v_total - v_ins), v_total;
END; $function$;
REVOKE ALL ON FUNCTION public."geo_pref_backfill_enqueue"(p_run_id text, p_client_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_pref_backfill_enqueue"(p_run_id text, p_client_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_pref_backfill_fail(p_job_id uuid, p_error text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH updated AS (UPDATE public.geo_pref_backfill_jobs SET status='failed', finished_at=now(), updated_at=now(), last_error=p_error
     WHERE id = p_job_id AND status = 'running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM updated); $function$;
REVOKE ALL ON FUNCTION public."geo_pref_backfill_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_pref_backfill_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_pref_backfill_progress(p_run_id text)
 RETURNS TABLE(status text, count bigint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT j.status, count(*)::bigint FROM public.geo_pref_backfill_jobs j WHERE j.run_id = p_run_id GROUP BY j.status; $function$;
REVOKE ALL ON FUNCTION public."geo_pref_backfill_progress"(p_run_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_pref_backfill_progress"(p_run_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_pref_backfill_watchdog(p_run_id text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  UPDATE public.geo_pref_backfill_jobs SET status='failed', finished_at=now(), updated_at=now(),
         last_error='backfill worker did not finish within 30 minutes'
   WHERE status = 'running' AND started_at < now() - interval '30 minutes' AND (p_run_id IS NULL OR run_id = p_run_id);
  GET DIAGNOSTICS v_n = ROW_COUNT; RETURN v_n;
END; $function$;
REVOKE ALL ON FUNCTION public."geo_pref_backfill_watchdog"(p_run_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_pref_backfill_watchdog"(p_run_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_uae_apply_boundaries()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_staged     int;
  v_applied    int;
  v_unlinked   int;
  v_invalid    int;
  v_recentred  int;
  v_outside    int;
BEGIN
  SELECT count(*) INTO v_staged FROM public._geo_uae_stage_boundaries;

  DELETE FROM public.district_boundaries
  WHERE spl_district_id LIKE 'AE-%'
    AND spl_district_id NOT IN (SELECT spl_district_id FROM public._geo_uae_stage_boundaries);

  INSERT INTO public.district_boundaries
    (district_record_id, spl_district_id, city_id, region_id, geom, geometry_type,
     boundary_source, boundary_updated_at, is_active)
  SELECT
    d.id, s.spl_district_id, s.city_id, s.region_id,
    ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(s.geojson::text), 4326)),
    s.geometry_type,
    'OpenStreetMap via Overpass API (ODbL)',
    now(), true
  FROM public._geo_uae_stage_boundaries s
  LEFT JOIN public.districts d ON d.spl_district_id = s.spl_district_id
  ON CONFLICT (spl_district_id) DO UPDATE SET
    district_record_id  = EXCLUDED.district_record_id,
    city_id             = EXCLUDED.city_id,
    region_id           = EXCLUDED.region_id,
    geom                = EXCLUDED.geom,
    geometry_type       = EXCLUDED.geometry_type,
    boundary_source     = EXCLUDED.boundary_source,
    boundary_updated_at = now(),
    is_active           = true;

  -- Re-centre every UAE district that has a boundary onto a point guaranteed to be
  -- inside it. Only writes when the value actually moves, so re-running is a no-op.
  WITH fixed AS (
    SELECT d.id,
           ST_Y(ST_PointOnSurface(b.geom))::numeric AS lat,
           ST_X(ST_PointOnSurface(b.geom))::numeric AS lng
    FROM public.districts d
    JOIN public.district_boundaries b ON b.district_record_id = d.id
    WHERE d.country_code = 'AE'
  )
  UPDATE public.districts d
  SET centroid_lat = round(f.lat, 7), centroid_lng = round(f.lng, 7),
      center_lat   = round(f.lat, 7), center_lng   = round(f.lng, 7)
  FROM fixed f
  WHERE d.id = f.id
    AND (d.centroid_lat IS DISTINCT FROM round(f.lat, 7)
      OR d.centroid_lng IS DISTINCT FROM round(f.lng, 7));
  GET DIAGNOSTICS v_recentred = ROW_COUNT;

  SELECT count(*) INTO v_applied FROM public.district_boundaries WHERE spl_district_id LIKE 'AE-%';
  SELECT count(*) INTO v_unlinked FROM public.district_boundaries
   WHERE spl_district_id LIKE 'AE-%' AND district_record_id IS NULL;
  SELECT count(*) INTO v_invalid FROM public.district_boundaries
   WHERE spl_district_id LIKE 'AE-%' AND NOT ST_IsValid(geom);
  -- Must be 0 after the re-centre. Reported rather than assumed.
  SELECT count(*) INTO v_outside
    FROM public.districts d JOIN public.district_boundaries b ON b.district_record_id = d.id
   WHERE d.country_code = 'AE' AND d.centroid_lat IS NOT NULL
     AND NOT ST_Contains(b.geom, ST_SetSRID(ST_MakePoint(d.centroid_lng::float8, d.centroid_lat::float8), 4326));

  RETURN jsonb_build_object(
    'staged', v_staged, 'applied', v_applied,
    'unlinked_to_district', v_unlinked, 'invalid_geometry', v_invalid,
    'recentred_on_surface', v_recentred, 'centroid_outside_own_polygon', v_outside);
END; $function$;
REVOKE ALL ON FUNCTION public."geo_uae_apply_boundaries"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_uae_apply_boundaries"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.geo_uae_stage_reset()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_deleted int;
BEGIN
  DELETE FROM public._geo_uae_stage_boundaries WHERE spl_district_id IS NOT NULL;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN jsonb_build_object('cleared', v_deleted);
END; $function$;
REVOKE ALL ON FUNCTION public."geo_uae_stage_reset"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."geo_uae_stage_reset"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.get_public_project(p_id uuid, p_lang text DEFAULT 'ar'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ap   uuid := public._pub_model_id('all_projects');
  v_pd   uuid := public._pub_model_id('project_details');
  v_dev  uuid := public._pub_model_id('developers');
  v_ss   uuid := public._pub_model_id('site_settings');
  d      jsonb;
  sc     jsonb;
  dv     jsonb;
  ss     jsonb;
  ai_ar  record;
  v_lang text := CASE WHEN lower(coalesce(p_lang,'ar'))='en' THEN 'en' ELSE 'ar' END;
  v_name text;
  v_geo  jsonb;
  v_lat  numeric; v_lng numeric;
  v_hero text; v_overview text; v_seo text; v_highlights jsonb; v_ed_src text;
  v_features jsonb; v_landmarks jsonb;
  v_hero_img text; v_gallery jsonb;
  v_contact jsonb;
  v_brochure jsonb;
  v_show jsonb;
  v_native jsonb;
BEGIN
  SELECT data INTO d FROM public.records
   WHERE id = p_id AND model_id = v_ap
     AND COALESCE((data->>'is_public')::boolean,false) = true;
  IF d IS NULL THEN RETURN NULL; END IF;

  SELECT data INTO sc FROM public.records
   WHERE model_id = v_pd AND data->>'project_id' = p_id::text LIMIT 1;

  IF NULLIF(d->>'developer','') IS NOT NULL THEN
    SELECT data INTO dv FROM public.records WHERE id = (d->>'developer')::uuid AND model_id = v_dev LIMIT 1;
  END IF;

  SELECT data INTO ss FROM public.records WHERE model_id = v_ss LIMIT 1;

  SELECT hero_description, overview, highlights, seo_description
    INTO ai_ar
    FROM public.project_public_content
   WHERE project_id = p_id AND lang = v_lang AND validation_status = 'valid';

  v_name := public._pub_localized_text(p_id, 'project_name', v_lang, d->>'project_name');

  v_geo := public._pub_geo(d->'location', v_lang);
  v_lat := public.try_numeric(d->>'latitude');
  v_lng := public.try_numeric(d->>'longitude');

  v_hero := COALESCE(
    NULLIF(btrim(sc->>'hero_short_description'),''),
    NULLIF(btrim(ai_ar.hero_description),''),
    NULL);
  v_overview := COALESCE(
    NULLIF(btrim(sc->>'description'),''),
    NULLIF(btrim(ai_ar.overview),''),
    NULLIF(btrim(d->>'marketing_document'),''));
  v_highlights := COALESCE(
    CASE WHEN jsonb_typeof(ai_ar.highlights)='array' AND jsonb_array_length(ai_ar.highlights)>0 THEN ai_ar.highlights END,
    '[]'::jsonb);
  v_seo := COALESCE(NULLIF(btrim(ai_ar.seo_description),''), NULL);
  v_ed_src := CASE
    WHEN NULLIF(btrim(sc->>'hero_short_description'),'') IS NOT NULL OR NULLIF(btrim(sc->>'description'),'') IS NOT NULL THEN 'manual'
    WHEN ai_ar.hero_description IS NOT NULL OR ai_ar.overview IS NOT NULL THEN 'ai'
    ELSE 'deterministic' END;

  v_features := COALESCE(
    CASE WHEN jsonb_typeof(sc->'features')='array' AND jsonb_array_length(sc->'features')>0 THEN
      (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
         'title', x->>'title', 'description', x->>'description')))
       FROM jsonb_array_elements(sc->'features') x
       WHERE btrim(COALESCE(x->>'title',''))<>'') END,
    CASE WHEN jsonb_typeof(d->'features')='array' THEN
      (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
         'title', x->>'feature', 'description', NULLIF(x->>'keywords',''))))
       FROM jsonb_array_elements(d->'features') x
       WHERE btrim(COALESCE(x->>'feature',''))<>'') END,
    '[]'::jsonb);

  v_landmarks := '[]'::jsonb;
  IF (sc->>'landmarks_source') IN ('curated','verified') AND jsonb_typeof(sc->'landmarks')='array' THEN
    SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'name', x->>'name', 'distance', NULLIF(btrim(x->>'distance'),''))))
      ,'[]'::jsonb) INTO v_landmarks
    FROM jsonb_array_elements(sc->'landmarks') x WHERE btrim(COALESCE(x->>'name',''))<>'';
  ELSIF (d->>'landmarks_source') IN ('curated','verified') AND jsonb_typeof(d->'nearby_landmarks')='array' THEN
    SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'name', x->>'landmark',
        'type', NULLIF(btrim(x->>'property_type'),''),
        'distance', NULLIF(btrim(x->>'distance'),''),
        'duration', NULLIF(btrim(x->>'duration'),''))))
      ,'[]'::jsonb) INTO v_landmarks
    FROM jsonb_array_elements(d->'nearby_landmarks') x WHERE btrim(COALESCE(x->>'landmark',''))<>'';
  END IF;

  v_gallery := CASE
    WHEN jsonb_typeof(d->'project_images')='array' AND jsonb_array_length(d->'project_images')>0 THEN d->'project_images'
    ELSE (
      SELECT COALESCE(jsonb_agg(v), '[]'::jsonb) FROM (
        SELECT NULLIF(btrim(sc->>('gallery_image_'||n)),'') AS v
        FROM generate_series(1,8) n
      ) g WHERE v IS NOT NULL)
  END;
  v_hero_img := COALESCE(
    NULLIF(btrim(sc->>'hero_image_url'),''),
    NULLIF(btrim(d->>'main_image'),''),
    (v_gallery->>0));

  v_brochure := CASE
    WHEN NULLIF(btrim(d->>'brochure_link'),'') IS NOT NULL THEN jsonb_build_object('url', d->>'brochure_link', 'source','wassel')
    WHEN NULLIF(btrim(sc->>'brochure_pdf_url'),'') IS NOT NULL THEN jsonb_build_object('url', sc->>'brochure_pdf_url', 'source','wassel')
    WHEN NULLIF(btrim(d->>'broucher_developer'),'') IS NOT NULL THEN jsonb_build_object('url', d->>'broucher_developer', 'source','developer')
    ELSE NULL END;

  IF NULLIF(btrim(sc->>'agent_name'),'') IS NOT NULL
     AND (NULLIF(btrim(sc->>'agent_phone'),'') IS NOT NULL OR NULLIF(btrim(sc->>'agent_whatsapp'),'') IS NOT NULL) THEN
    v_contact := jsonb_strip_nulls(jsonb_build_object(
      'mode','agent',
      'name', sc->>'agent_name', 'title', NULLIF(sc->>'agent_title',''),
      'phone', NULLIF(sc->>'agent_phone',''), 'whatsapp', NULLIF(sc->>'agent_whatsapp',''),
      'image', NULLIF(sc->>'agent_image_url','')));
  ELSE
    v_contact := jsonb_strip_nulls(jsonb_build_object(
      'mode','company',
      'phone', NULLIF(ss->>'contact_phone',''),
      'whatsapp', COALESCE(NULLIF(ss->>'whatsapp_phone',''), NULLIF(ss->>'contact_phone','')),
      'email', NULLIF(ss->>'contact_email','')));
  END IF;

  v_show := jsonb_build_object(
    'gallery',  COALESCE((sc->>'show_gallery')::boolean, true),
    'features', COALESCE((sc->>'show_features')::boolean, true),
    'map',      COALESCE((sc->>'show_map')::boolean, true),
    'brochure', COALESCE((sc->>'show_brochure')::boolean, true),
    'units',    COALESCE((sc->>'show_units')::boolean, true),
    'form',     COALESCE((sc->>'show_form')::boolean, true),
    'agent',    COALESCE((sc->>'show_agent')::boolean, true));

  v_native := public._pub_range(d->'available_native_price_range');

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'id', p_id,
    'lang', v_lang,
    'name', v_name,
    'developer', CASE WHEN dv IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
        'name', public._pub_localized_text((d->>'developer')::uuid,'name',v_lang,dv->>'name'),
        'website', NULLIF(btrim(dv->>'website'),''))) ELSE NULL END,
    'project_status', public._pub_opt('all_projects','project_status', d->>'project_status', v_lang),
    'construction_status', public._pub_opt('all_projects','construction_status', d->>'construction_status', v_lang),
    'handover_date', NULLIF(btrim(d->>'handover_date'),''),
    'last_verified_at', NULLIF(btrim(d->>'last_verified_at'),''),
    'location', (v_geo || jsonb_strip_nulls(jsonb_build_object(
        'lat', v_lat, 'lng', v_lng,
        'maps_url', NULLIF(btrim(d->>'project_location'),''),
        'has_map', (v_lat IS NOT NULL AND v_lng IS NOT NULL)))),
    'accent_color', NULLIF(sc->>'accent_color',''),
    'facts', jsonb_strip_nulls(jsonb_build_object(
        'available_units', public.try_numeric(d->>'available_units'),
        'unit_count', public.try_numeric(d->>'unit_count'),
        'sold_units', public.try_numeric(d->>'sold_units'),
        'reserved_units', public.try_numeric(d->>'reserved_units'),
        'unit_types', public._pub_opt_labels('all_projects','unit_types', d->'unit_types', v_lang),
        'available_price_range', public._pub_range(d->'available_price_range'),
        'available_area_range', public._pub_range(d->'available_area_range'),
        'available_native_price_range', v_native,
        'native_currency', CASE WHEN v_native IS NOT NULL THEN NULLIF(d->>'developer_currency','') END,
        'bedroom_range', public._pub_range(d->'bedroom_range'),
        'bathroom_range', public._pub_range(d->'bathroom_range'))),
    'payment', jsonb_strip_nulls(jsonb_build_object(
        'summary', NULLIF(btrim(d->>'payment_plan_summary'),''),
        'down_payment_percent', public.try_numeric(d->>'down_payment_percent'),
        'during_construction_percent', public.try_numeric(d->>'during_construction_percent'),
        'on_handover_percent', public.try_numeric(d->>'on_handover_percent'),
        'post_handover_months', public.try_numeric(d->>'post_handover_months'),
        'schedule', CASE WHEN jsonb_typeof(d->'payment_plan_schedule')='array'
                          AND jsonb_array_length(d->'payment_plan_schedule')>0
                     THEN d->'payment_plan_schedule' ELSE NULL END)),
    'amenities', public._pub_opt_labels('all_projects','preferred_amenities', d->'preferred_amenities', v_lang),
    'features', v_features,
    'services', CASE WHEN jsonb_typeof(d->'services')='array' THEN
        (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('service', x->>'service', 'notes', NULLIF(x->>'notes',''))))
         FROM jsonb_array_elements(d->'services') x WHERE btrim(COALESCE(x->>'service',''))<>'') ELSE '[]'::jsonb END,
    'guarantees', CASE WHEN jsonb_typeof(d->'guarantees')='array' THEN d->'guarantees' ELSE '[]'::jsonb END,
    'landmarks', v_landmarks,
    'media', jsonb_build_object('hero', v_hero_img, 'gallery', COALESCE(v_gallery,'[]'::jsonb)),
    'brochure', v_brochure,
    'editorial', jsonb_strip_nulls(jsonb_build_object(
        'hero', v_hero, 'overview', v_overview, 'highlights', v_highlights,
        'seo', v_seo, 'source', v_ed_src)),
    'contact', v_contact,
    'show', v_show
  ));
END;
$function$;
REVOKE ALL ON FUNCTION public."get_public_project"(p_id uuid, p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."get_public_project"(p_id uuid, p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.get_public_project_unit_summary(p_project uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_units uuid := public._pub_model_id('units');
  v_ap    uuid := public._pub_model_id('all_projects');
  v_pid   text := p_project::text;
  a record;
  v_by_type jsonb;
  v_by_bed  jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records WHERE id=p_project AND model_id=v_ap
                 AND COALESCE((data->>'is_public')::boolean,false)=true) THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*) AS total,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS available,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','sold'))       AS sold,
    count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','reserved'))   AS reserved
  INTO a
  FROM public.records u
  WHERE u.model_id=v_units
    AND (u.data->>'project_id'=v_pid OR (jsonb_typeof(u.data->'project_id')='array' AND u.data->'project_id' ? v_pid));

  SELECT COALESCE(jsonb_agg(g ORDER BY (g->>'count')::int DESC), '[]'::jsonb) INTO v_by_type FROM (
    SELECT jsonb_build_object(
      'type', public._pub_opt('units','unit_type', ut, 'ar'),
      'type_en', (public._pub_opt('units','unit_type', ut, 'en'))->>'label',
      'count', cnt,
      'available', avail,
      'price_range', public._rollup_range(pmin, pmax),
      'area_range', public._rollup_range(amin, amax)
    ) AS g
    FROM (
      SELECT NULLIF(btrim(u.data->>'unit_type'),'') AS ut,
             count(*) AS cnt,
             count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS avail,
             min(public.try_numeric(u.data->>'total_price')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS pmin,
             max(public.try_numeric(u.data->>'total_price')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS pmax,
             min(public.try_numeric(u.data->>'unit_area')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS amin,
             max(public.try_numeric(u.data->>'unit_area')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS amax
      FROM public.records u
      WHERE u.model_id=v_units
        AND (u.data->>'project_id'=v_pid OR (jsonb_typeof(u.data->'project_id')='array' AND u.data->'project_id' ? v_pid))
        AND NULLIF(btrim(u.data->>'unit_type'),'') IS NOT NULL
      GROUP BY 1
    ) t
  ) q;

  SELECT COALESCE(jsonb_agg(g ORDER BY (g->>'bedrooms')::numeric NULLS LAST), '[]'::jsonb) INTO v_by_bed FROM (
    SELECT jsonb_build_object(
      'bedrooms', bed,
      'count', cnt,
      'available', avail,
      'price_range', public._rollup_range(pmin, pmax),
      'area_range', public._rollup_range(amin, amax)
    ) AS g
    FROM (
      SELECT public.try_numeric(u.data->>'bedrooms') AS bed,
             count(*) AS cnt,
             count(*) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS avail,
             min(public.try_numeric(u.data->>'total_price')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS pmin,
             max(public.try_numeric(u.data->>'total_price')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS pmax,
             min(public.try_numeric(u.data->>'unit_area')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS amin,
             max(public.try_numeric(u.data->>'unit_area')) FILTER (WHERE public._rollup_status_is(u.data->>'unit_status','available')) AS amax
      FROM public.records u
      WHERE u.model_id=v_units
        AND (u.data->>'project_id'=v_pid OR (jsonb_typeof(u.data->'project_id')='array' AND u.data->'project_id' ? v_pid))
        AND public.try_numeric(u.data->>'bedrooms') IS NOT NULL
      GROUP BY 1
    ) t
  ) q;

  RETURN jsonb_build_object(
    'total', COALESCE(a.total,0),
    'available', COALESCE(a.available,0),
    'sold', COALESCE(a.sold,0),
    'reserved', COALESCE(a.reserved,0),
    'by_type', v_by_type,
    'by_bedrooms', v_by_bed
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."get_public_project_unit_summary"(p_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."get_public_project_unit_summary"(p_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.get_public_project_units(p_project uuid, p_limit integer DEFAULT 24, p_offset integer DEFAULT 0, p_lang text DEFAULT 'ar'::text, p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_units uuid := public._pub_model_id('units');
  v_ap    uuid := public._pub_model_id('all_projects');
  v_pid   text := p_project::text;
  v_lang  text := CASE WHEN lower(coalesce(p_lang,'ar'))='en' THEN 'en' ELSE 'ar' END;
  v_lim   int  := LEAST(GREATEST(COALESCE(p_limit,24),1), 60);
  v_off   int  := GREATEST(COALESCE(p_offset,0),0);
  v_ftype text := NULLIF(btrim(p_filters->>'unit_type'),'');
  v_fstatus text := NULLIF(btrim(p_filters->>'status'),'');
  v_fbed  numeric := public.try_numeric(p_filters->>'bedrooms');
  v_fmin  numeric := public.try_numeric(p_filters->>'min_price');
  v_fmax  numeric := public.try_numeric(p_filters->>'max_price');
  v_total int;
  v_rows jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records WHERE id=p_project AND model_id=v_ap
                 AND COALESCE((data->>'is_public')::boolean,false)=true) THEN
    RETURN NULL;
  END IF;

  WITH filtered AS (
    SELECT u.id, u.data
    FROM public.records u
    WHERE u.model_id=v_units
      AND (u.data->>'project_id'=v_pid OR (jsonb_typeof(u.data->'project_id')='array' AND u.data->'project_id' ? v_pid))
      AND (v_ftype   IS NULL OR btrim(u.data->>'unit_type') = v_ftype)
      AND (v_fbed    IS NULL OR public.try_numeric(u.data->>'bedrooms') = v_fbed)
      AND (v_fstatus IS NULL OR public._rollup_status_is(u.data->>'unit_status', v_fstatus))
      AND (v_fmin    IS NULL OR public.try_numeric(u.data->>'total_price') >= v_fmin)
      AND (v_fmax    IS NULL OR public.try_numeric(u.data->>'total_price') <= v_fmax)
  )
  SELECT count(*)::int INTO v_total FROM filtered;

  WITH filtered AS (
    SELECT u.id, u.data
    FROM public.records u
    WHERE u.model_id=v_units
      AND (u.data->>'project_id'=v_pid OR (jsonb_typeof(u.data->'project_id')='array' AND u.data->'project_id' ? v_pid))
      AND (v_ftype   IS NULL OR btrim(u.data->>'unit_type') = v_ftype)
      AND (v_fbed    IS NULL OR public.try_numeric(u.data->>'bedrooms') = v_fbed)
      AND (v_fstatus IS NULL OR public._rollup_status_is(u.data->>'unit_status', v_fstatus))
      AND (v_fmin    IS NULL OR public.try_numeric(u.data->>'total_price') >= v_fmin)
      AND (v_fmax    IS NULL OR public.try_numeric(u.data->>'total_price') <= v_fmax)
    ORDER BY public.try_numeric(u.data->>'total_price') NULLS LAST, u.id
    LIMIT v_lim OFFSET v_off
  )
  SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', f.id,
    'unit_code', NULLIF(btrim(f.data->>'unit_code'),''),
    'unit_type', public._pub_opt('units','unit_type', f.data->>'unit_type', v_lang),
    'unit_status', public._pub_opt('units','unit_status', f.data->>'unit_status', v_lang),
    'floor', (public._pub_opt('units','floor', f.data->>'floor', v_lang))->>'label',
    'bedrooms', public.try_numeric(f.data->>'bedrooms'),
    'bathrooms', public.try_numeric(f.data->>'bathrooms'),
    'unit_area', public.try_numeric(f.data->>'unit_area'),
    'total_area', public.try_numeric(f.data->>'total_area'),
    'balcony_area', public.try_numeric(f.data->>'balcony_area'),
    'terrace_area', public.try_numeric(f.data->>'terrace_area'),
    'view', NULLIF(btrim(f.data->>'view'),''),
    'components', public._pub_opt_labels('units','unit_components', f.data->'unit_components', v_lang),
    'price', public.try_numeric(f.data->>'total_price'),
    'native_price', public.try_numeric(f.data->>'source_price'),
    'native_currency', CASE WHEN public.try_numeric(f.data->>'source_price') IS NOT NULL THEN NULLIF(f.data->>'source_currency','') END,
    'plan_file', NULLIF(btrim(f.data->>'unit_plan'),'')
  )) ORDER BY public.try_numeric(f.data->>'total_price') NULLS LAST, f.id), '[]'::jsonb) INTO v_rows
  FROM filtered f;

  RETURN jsonb_build_object(
    'total_filtered', v_total,
    'limit', v_lim,
    'offset', v_off,
    'units', v_rows
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."get_public_project_units"(p_project uuid, p_limit integer, p_offset integer, p_lang text, p_filters jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."get_public_project_units"(p_project uuid, p_limit integer, p_offset integer, p_lang text, p_filters jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.get_public_site_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ss uuid := public._pub_model_id('site_settings');
  d jsonb;
  v_out jsonb := '{}'::jsonb;
  k text;
BEGIN
  SELECT data INTO d FROM public.records WHERE model_id = v_ss LIMIT 1;
  IF d IS NULL THEN RETURN '{}'::jsonb; END IF;
  FOR k IN SELECT jsonb_object_keys(d) LOOP
    IF k LIKE 'pd_%' THEN
      v_out := v_out || jsonb_build_object(k, d->k);
    END IF;
  END LOOP;
  v_out := v_out || jsonb_strip_nulls(jsonb_build_object(
    'contact_phone', NULLIF(d->>'contact_phone',''),
    'whatsapp_phone', NULLIF(d->>'whatsapp_phone',''),
    'contact_email', NULLIF(d->>'contact_email',''),
    'address_ar', NULLIF(d->>'address_ar',''),
    'address_en', NULLIF(d->>'address_en',''),
    'hours_ar', NULLIF(d->>'hours_ar',''),
    'hours_weekend', NULLIF(d->>'hours_weekend',''),
    'linkedin_url', NULLIF(d->>'linkedin_url',''),
    'tiktok_url', NULLIF(d->>'tiktok_url',''),
    'instagram_url', NULLIF(d->>'instagram_url','')));
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."get_public_site_settings"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."get_public_site_settings"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.get_shared_file(p_token text, p_password text DEFAULT NULL::text)
 RETURNS TABLE(file_id uuid, original_name text, mime_type text, size_bytes bigint, kind text, allow_download boolean, requires_password boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  link public.shared_links%ROWTYPE;
  f public.files%ROWTYPE;
BEGIN
  SELECT * INTO link FROM public.shared_links WHERE token = p_token AND is_active = true LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF link.expires_at IS NOT NULL AND link.expires_at < now() THEN RETURN; END IF;
  IF link.password_hash IS NOT NULL THEN
    IF p_password IS NULL OR crypt(p_password, link.password_hash) <> link.password_hash THEN
      RETURN QUERY SELECT
        NULL::uuid, NULL::text, NULL::text, NULL::bigint, NULL::text,
        link.allow_download, true;
      RETURN;
    END IF;
  END IF;
  SELECT * INTO f FROM public.files WHERE id = link.file_id LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT
    f.id, f.original_name, f.mime_type, f.size_bytes, f.kind,
    link.allow_download, false;
END $function$;
REVOKE ALL ON FUNCTION public."get_shared_file"(p_token text, p_password text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."get_shared_file"(p_token text, p_password text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.get_visit_for_rating(p_token text)
 RETURNS TABLE(project_name text, visit_date text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    (SELECT p.data->>'project_name' FROM public.records p
      WHERE p.id = COALESCE(NULLIF(v.data->'project_id'->>0,''), NULLIF(v.data->>'project_id',''))::uuid
      LIMIT 1) AS project_name,
    v.data->>'scheduled_datetime' AS visit_date
  FROM public.records v
  JOIN public.models m ON m.id = v.model_id AND m.name = 'visits'
  WHERE NULLIF(v.data->>'rating_token','') = p_token
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."get_visit_for_rating"(p_token text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."get_visit_for_rating"(p_token text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.inbound_media_claim_next(p_worker text)
 RETURNS TABLE(id uuid, message_id text, chat_wid text, session text, fname text, mime text, kind text, attempts integer, trigger_bot boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public.inbound_media_jobs;
BEGIN
  SELECT * INTO r FROM public.inbound_media_jobs j
  WHERE j.status = 'queued' AND (j.next_attempt_at IS NULL OR j.next_attempt_at <= now())
  ORDER BY j.next_attempt_at NULLS FIRST, j.created_at
  FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.inbound_media_jobs
     SET status='running', worker_id=p_worker, attempts = r.attempts + 1,
         started_at=coalesce(started_at, now()), heartbeat_at=now()
   WHERE inbound_media_jobs.id = r.id;
  RETURN QUERY SELECT r.id, r.message_id, r.chat_wid, r.session, r.fname, r.mime, r.kind, r.attempts + 1, r.trigger_bot;
END $function$;
REVOKE ALL ON FUNCTION public."inbound_media_claim_next"(p_worker text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."inbound_media_claim_next"(p_worker text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.inbound_media_complete(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.inbound_media_jobs SET status='done', finished_at=now(), error=NULL
   WHERE id = p_id AND status='running';
END $function$;
REVOKE ALL ON FUNCTION public."inbound_media_complete"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."inbound_media_complete"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.inbound_media_enqueue(p_message_id text, p_chat_wid text, p_session text, p_fname text, p_mime text, p_kind text, p_trigger_bot boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid;
BEGIN
  IF coalesce(p_message_id,'') = '' OR coalesce(p_session,'') = '' OR coalesce(p_fname,'') = '' THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.inbound_media_jobs (message_id, chat_wid, session, fname, mime, kind, trigger_bot)
  VALUES (p_message_id, p_chat_wid, p_session, p_fname, p_mime, p_kind, coalesce(p_trigger_bot, false))
  ON CONFLICT (message_id) WHERE status IN ('queued','running') DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."inbound_media_enqueue"(p_message_id text, p_chat_wid text, p_session text, p_fname text, p_mime text, p_kind text, p_trigger_bot boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."inbound_media_enqueue"(p_message_id text, p_chat_wid text, p_session text, p_fname text, p_mime text, p_kind text, p_trigger_bot boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.inbound_media_fail(p_id uuid, p_error text, p_requeue boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_attempts int;
BEGIN
  SELECT attempts INTO v_attempts FROM public.inbound_media_jobs WHERE id = p_id AND status='running';
  IF NOT FOUND THEN RETURN; END IF;
  IF p_requeue AND v_attempts < public.inbound_media_max_attempts() THEN
    UPDATE public.inbound_media_jobs
       SET status='queued', error=left(p_error, 500),
           next_attempt_at = now() + (interval '8 seconds' * v_attempts),
           worker_id=NULL, heartbeat_at=NULL
     WHERE id = p_id;
  ELSE
    UPDATE public.inbound_media_jobs
       SET status='failed', error=left(p_error, 500), finished_at=now()
     WHERE id = p_id;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."inbound_media_fail"(p_id uuid, p_error text, p_requeue boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."inbound_media_fail"(p_id uuid, p_error text, p_requeue boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.inbound_media_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_n int;
BEGIN
  WITH stale AS (
    SELECT id, attempts FROM public.inbound_media_jobs
    WHERE status='running' AND coalesce(heartbeat_at, started_at) < now() - interval '5 minutes'
    FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.inbound_media_jobs j SET
      status = CASE WHEN s.attempts < public.inbound_media_max_attempts() THEN 'queued' ELSE 'failed' END,
      next_attempt_at = CASE WHEN s.attempts < public.inbound_media_max_attempts() THEN now() ELSE NULL END,
      error = coalesce(j.error,'') || ' [watchdog]',
      worker_id = NULL, heartbeat_at = NULL,
      finished_at = CASE WHEN s.attempts < public.inbound_media_max_attempts() THEN NULL ELSE now() END
    FROM stale s WHERE j.id = s.id
    RETURNING 1
  ) SELECT count(*) INTO v_n FROM upd;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."inbound_media_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."inbound_media_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.inbound_media_max_attempts()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT 6 $function$;
REVOKE ALL ON FUNCTION public."inbound_media_max_attempts"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.increment_push_failure(p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE push_subscriptions
     SET failure_count = failure_count + 1
   WHERE id = p_id;
$function$;
REVOKE ALL ON FUNCTION public."increment_push_failure"(p_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."increment_push_failure"(p_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.is_freezable_model(p_model_name text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_model_name IS NOT NULL
     AND p_model_name NOT IN ('chats', 'ai_chats');
$function$;
REVOKE ALL ON FUNCTION public."is_freezable_model"(p_model_name text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.job_application_rate_hit(p_ip_hash text, p_kind text, p_max integer, p_window_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_window_start timestamptz;
  v_hits int;
BEGIN
  v_window_start := to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds);
  INSERT INTO public.job_application_rate (ip_hash, kind, window_start, hits)
  VALUES (COALESCE(NULLIF(p_ip_hash,''),'unknown'), p_kind, v_window_start, 1)
  ON CONFLICT (ip_hash, kind, window_start)
  DO UPDATE SET hits = public.job_application_rate.hits + 1
  RETURNING hits INTO v_hits;
  DELETE FROM public.job_application_rate
   WHERE window_start < now() - interval '1 day';
  RETURN v_hits <= p_max;
END;
$function$;
REVOKE ALL ON FUNCTION public."job_application_rate_hit"(p_ip_hash text, p_kind text, p_max integer, p_window_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."job_application_rate_hit"(p_ip_hash text, p_kind text, p_max integer, p_window_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.job_applications_touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."job_applications_touch_updated_at"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.kill_conflict_storm_record(p_id uuid, p_reason text DEFAULT 'conflict storm mitigation'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE v_model uuid;
BEGIN
  SELECT model_id INTO v_model FROM public.records WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('killed', false, 'reason', 'record not found in records table (frozen model or bad id?)');
  END IF;
  CREATE TABLE IF NOT EXISTS public._backup_conflict_storm_kills (
    backed_up_at timestamptz NOT NULL DEFAULT now(), reason text, LIKE public.records
  );
  INSERT INTO public._backup_conflict_storm_kills
    SELECT now(), p_reason, r.* FROM public.records r WHERE r.id = p_id;
  DELETE FROM public.records WHERE id = p_id;
  INSERT INTO public.system_alerts (kind, severity, detail)
  VALUES ('conflict_storm_killed', 'info', jsonb_build_object('record_id', p_id, 'model_id', v_model, 'reason', p_reason));
  RETURN jsonb_build_object('killed', true, 'record_id', p_id, 'model_id', v_model);
END;
$function$;
REVOKE ALL ON FUNCTION public."kill_conflict_storm_record"(p_id uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."kill_conflict_storm_record"(p_id uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.ksa_phone_canon(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
           WHEN d = ''        THEN NULL
           WHEN d ~ '^966'    THEN d
           WHEN d ~ '^0'      THEN '966' || substring(d from 2)
           WHEN length(d) = 9 THEN '966' || d
           ELSE d
         END
  FROM (
    SELECT CASE WHEN d0 ~ '^00' THEN substring(d0 from 3) ELSE d0 END AS d
    FROM (SELECT regexp_replace(coalesce(p, ''), '\D', '', 'g') AS d0) z
  ) y
$function$;
REVOKE ALL ON FUNCTION public."ksa_phone_canon"(p text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.link_message_project(p_message_wid text, p_chat_wid text, p_project_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF coalesce(p_message_wid,'') = '' OR coalesce(p_chat_wid,'') = '' OR p_project_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.chat_message_projects (message_wid, chat_wid, project_id)
  VALUES (p_message_wid, p_chat_wid, p_project_id)
  ON CONFLICT (message_wid) DO UPDATE SET project_id = EXCLUDED.project_id;
END $function$;
REVOKE ALL ON FUNCTION public."link_message_project"(p_message_wid text, p_chat_wid text, p_project_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."link_message_project"(p_message_wid text, p_chat_wid text, p_project_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.list_public_project_points(p_lang text DEFAULT 'ar'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ap uuid := public._pub_model_id('all_projects');
  v_lang text := CASE WHEN lower(coalesce(p_lang,'ar'))='en' THEN 'en' ELSE 'ar' END;
  v_out jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(pt), '[]'::jsonb) INTO v_out FROM (
    SELECT jsonb_build_object(
      'id', r.id,
      'name', public._pub_localized_text(r.id,'project_name',v_lang, r.data->>'project_name'),
      'lat', public.try_numeric(r.data->>'latitude'),
      'lng', public.try_numeric(r.data->>'longitude'),
      'status', (public._pub_opt('all_projects','project_status', r.data->>'project_status', v_lang))->>'label'
    ) AS pt
    FROM public.records r
    WHERE r.model_id = v_ap AND COALESCE((r.data->>'is_public')::boolean,false) = true
      AND public.try_numeric(r.data->>'latitude') IS NOT NULL
      AND public.try_numeric(r.data->>'longitude') IS NOT NULL
  ) q;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."list_public_project_points"(p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."list_public_project_points"(p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.list_public_projects(p_lang text DEFAULT 'ar'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ap uuid := public._pub_model_id('all_projects');
  v_dev uuid := public._pub_model_id('developers');
  v_lang text := CASE WHEN lower(coalesce(p_lang,'ar'))='en' THEN 'en' ELSE 'ar' END;
  v_out jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(card ORDER BY card->>'name'), '[]'::jsonb) INTO v_out FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object(
      'id', r.id,
      'name', public._pub_localized_text(r.id,'project_name',v_lang, r.data->>'project_name'),
      'developer', (SELECT public._pub_localized_text((r.data->>'developer')::uuid,'name',v_lang, dv.data->>'name')
                    FROM public.records dv WHERE dv.id = NULLIF(r.data->>'developer','')::uuid AND dv.model_id=v_dev),
      'location', public._pub_geo(r.data->'location', v_lang),
      'project_status', public._pub_opt('all_projects','project_status', r.data->>'project_status', v_lang),
      'hero', COALESCE(NULLIF(btrim(r.data->>'main_image'),''), (r.data->'project_images'->>0)),
      'available_price_range', public._pub_range(r.data->'available_price_range'),
      'available_units', public.try_numeric(r.data->>'available_units'),
      'unit_count', public.try_numeric(r.data->>'unit_count'),
      'lat', public.try_numeric(r.data->>'latitude'),
      'lng', public.try_numeric(r.data->>'longitude')
    )) AS card
    FROM public.records r
    WHERE r.model_id = v_ap AND COALESCE((r.data->>'is_public')::boolean,false) = true
  ) q;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public."list_public_projects"(p_lang text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."list_public_projects"(p_lang text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.listing_mirror_backlog(p_limit integer DEFAULT 500, p_active_only boolean DEFAULT true)
 RETURNS TABLE(listing_id uuid, external_id text, missing integer, total integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.id, m.external_id,
         (SELECT count(*)::int FROM jsonb_array_elements_text(m.image_urls) AS u(url)
           WHERE u.url ~ '^https?://'
             AND COALESCE(m.custom_data->'image_mirror_map','{}'::jsonb) -> u.url IS NULL),
         jsonb_array_length(m.image_urls)
  FROM public.market_listings m
  WHERE COALESCE(m.source, 'aqar') = 'aqar'
    AND jsonb_typeof(m.image_urls) = 'array'
    AND jsonb_array_length(m.image_urls) > 0
    AND (NOT p_active_only OR COALESCE(m.is_active, true))
    AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(m.image_urls) AS u(url)
                WHERE u.url ~ '^https?://'
                  AND COALESCE(m.custom_data->'image_mirror_map','{}'::jsonb) -> u.url IS NULL)
  ORDER BY m.created_at DESC
  LIMIT p_limit;
$function$;
REVOKE ALL ON FUNCTION public."listing_mirror_backlog"(p_limit integer, p_active_only boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."listing_mirror_backlog"(p_limit integer, p_active_only boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.listing_mirror_enqueue(p_listing_id uuid, p_reason text DEFAULT 'manual'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_job_id uuid; v_urls jsonb; v_map jsonb;
  v_missing int; v_depth int; v_cap int;
BEGIN
  SELECT m.image_urls, COALESCE(m.custom_data->'image_mirror_map', '{}'::jsonb)
    INTO v_urls, v_map
  FROM public.market_listings m WHERE m.id = p_listing_id;

  IF v_urls IS NULL OR jsonb_typeof(v_urls) <> 'array' THEN RETURN NULL; END IF;

  SELECT count(*) INTO v_missing
  FROM jsonb_array_elements_text(v_urls) AS u(url)
  WHERE u.url ~ '^https?://' AND v_map -> u.url IS NULL;

  IF v_missing = 0 THEN RETURN NULL; END IF;

  IF EXISTS (SELECT 1 FROM public.generation_jobs
             WHERE record_id = p_listing_id AND kind = 'listing-mirror'
               AND status IN ('queued','running')) THEN
    RETURN NULL;
  END IF;

  SELECT s.max_queue_depth INTO v_cap FROM public.listing_mirror_settings s WHERE s.id;
  IF COALESCE(v_cap, 0) > 0 THEN
    SELECT count(*) INTO v_depth FROM public.generation_jobs
     WHERE kind = 'listing-mirror' AND status = 'queued';
    IF v_depth >= v_cap THEN RETURN NULL; END IF;
  END IF;

  v_job_id := gen_random_uuid();
  INSERT INTO public.generation_jobs (id, record_id, message_id, user_id, kind, status, prompt, params)
  VALUES (v_job_id, p_listing_id, NULL, NULL, 'listing-mirror', 'queued', NULL,
    jsonb_build_object('listing_id', p_listing_id, 'reason', p_reason, 'missing_at_enqueue', v_missing));
  RETURN v_job_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."listing_mirror_enqueue"(p_listing_id uuid, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."listing_mirror_enqueue"(p_listing_id uuid, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.listing_mirror_map_patch(p_listing_id uuid, p_patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rows int;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'listing_mirror_map_patch: p_patch must be a jsonb object';
  END IF;

  UPDATE public.market_listings m
  SET custom_data = jsonb_set(
        COALESCE(m.custom_data, '{}'::jsonb),
        '{image_mirror_map}',
        COALESCE(m.custom_data->'image_mirror_map', '{}'::jsonb) || p_patch
      ),
      updated_at = now()
  WHERE m.id = p_listing_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'listing_mirror_map_patch: listing % not found', p_listing_id;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public."listing_mirror_map_patch"(p_listing_id uuid, p_patch jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."listing_mirror_map_patch"(p_listing_id uuid, p_patch jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.listing_mirror_stats(p_active_only boolean DEFAULT true)
 RETURNS TABLE(listings_total integer, listings_pending integer, photos_total integer, photos_mirrored integer, photos_pending integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$
  WITH per_listing AS (
    SELECT m.id,
           count(*) FILTER (WHERE u.url ~ '^https?://')::int AS total,
           count(*) FILTER (WHERE u.url ~ '^https?://'
               AND COALESCE(m.custom_data->'image_mirror_map','{}'::jsonb) -> u.url IS NULL)::int AS missing
    FROM public.market_listings m
    CROSS JOIN LATERAL jsonb_array_elements_text(m.image_urls) AS u(url)
    WHERE COALESCE(m.source, 'aqar') = 'aqar'
      AND jsonb_typeof(m.image_urls) = 'array'
      AND (NOT p_active_only OR COALESCE(m.is_active, true))
    GROUP BY m.id
  )
  SELECT count(*)::int,
         count(*) FILTER (WHERE missing > 0)::int,
         COALESCE(sum(total), 0)::int,
         COALESCE(sum(total - missing), 0)::int,
         COALESCE(sum(missing), 0)::int
  FROM per_listing;
$function$;
REVOKE ALL ON FUNCTION public."listing_mirror_stats"(p_active_only boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."listing_mirror_stats"(p_active_only boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.notifications
     SET read_at = now()
   WHERE id = ANY(p_ids)
     AND user_id = public.wassell_app_user_id(auth.uid())
     AND read_at IS NULL;
$function$;
REVOKE ALL ON FUNCTION public."mark_notifications_read"(p_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mark_notifications_read"(p_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mark_whatsapp_replied(p_client_id uuid, p_message_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_model_id uuid;
  v_msg_at   timestamptz := COALESCE(p_message_at, now());
  v_count    integer;
BEGIN
  IF p_client_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT id INTO v_model_id FROM public.models WHERE name = 'followups' LIMIT 1;
  IF v_model_id IS NULL THEN
    RETURN 0;
  END IF;

  -- 1. True reply to a check-in → mark 'replied' (v2 semantics, unchanged):
  --    the task must be WAITING and the message must postdate the send.
  UPDATE public.records r
  SET data = jsonb_set(r.data, '{whatsapp_state}', '"replied"'::jsonb, true)
  WHERE r.model_id = v_model_id
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND jsonb_typeof(r.data->'followup_type') = 'array'
    AND r.data->'followup_type' ? 'whatsapp_follow_up'
    AND r.data->>'client_id' = p_client_id::text
    AND r.data->>'whatsapp_state' = 'message_sent_waiting_response'
    AND v_msg_at >= COALESCE(public.try_timestamptz(r.data->>'sent_at'), '-infinity'::timestamptz);

  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- 2. Early message on a FRESH task (no check-in sent yet) → NOT a reply;
  --    stamp client_messaged_at so the queue surfaces the task now while the
  --    rep keeps the full choice screen. Only advances (never rewinds), so
  --    webhook retries / re-deliveries of older messages are no-ops.
  UPDATE public.records r
  SET data = jsonb_set(r.data, '{client_messaged_at}', to_jsonb(v_msg_at), true)
  WHERE r.model_id = v_model_id
    AND COALESCE(NULLIF(r.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND jsonb_typeof(r.data->'followup_type') = 'array'
    AND r.data->'followup_type' ? 'whatsapp_follow_up'
    AND r.data->>'client_id' = p_client_id::text
    AND COALESCE(r.data->>'whatsapp_state', '') = ''
    AND COALESCE(public.try_timestamptz(r.data->>'client_messaged_at'), '-infinity'::timestamptz) < v_msg_at;

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."mark_whatsapp_replied"(p_client_id uuid, p_message_at timestamp with time zone) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mark_whatsapp_replied"(p_client_id uuid, p_message_at timestamp with time zone) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_enrich_claim(p_source text, p_limit integer)
 RETURNS TABLE(id uuid, external_id text, url text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.market_listings m
     SET enrich_status='running', enrich_attempts = m.enrich_attempts + 1
   WHERE m.id IN (
     SELECT s.id FROM public.market_listings s
      WHERE s.source = p_source AND s.detail_enriched_at IS NULL
        AND (s.enrich_status IS DISTINCT FROM 'running' OR s.enrich_attempts >= 3)
        AND s.enrich_attempts < 4
      ORDER BY s.created_at
      FOR UPDATE SKIP LOCKED
      LIMIT p_limit)
  RETURNING m.id, m.external_id,
            COALESCE(m.source_payload->'absolute_url'->>'en', m.source_url);
$function$;
REVOKE ALL ON FUNCTION public."market_enrich_claim"(p_source text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_enrich_claim"(p_source text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_enrich_done(p_id uuid, p_patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_cur jsonb; v_new jsonb; k text;
BEGIN
  IF p_patch IS NOT NULL AND p_patch <> '{}'::jsonb THEN
    SELECT data INTO v_cur FROM public.market_listings_v WHERE id = p_id;
    IF v_cur IS NOT NULL THEN
      v_new := v_cur || jsonb_strip_nulls(p_patch);
      -- recompute quality if the helper accepts this shape (optional, never block the write)
      BEGIN v_new := v_new || public.market_listing_quality(v_new); EXCEPTION WHEN OTHERS THEN NULL; END;
      -- never let a scraper patch drop enrichment already captured on the row
      FOREACH k IN ARRAY ARRAY['deed_number','ad_license_number','ad_license_url','scraped_extras','property_split','advertiser','rega_lookup_status','rega_lookup_at','rega_lookup_error','rega_license_no','rega_agent_name','rega_fal_license','rega_unified_number'] LOOP
        IF (v_cur ? k) AND NOT (v_new ? k) THEN v_new := v_new || jsonb_build_object(k, v_cur->k); END IF;
      END LOOP;
      -- write straight to the frozen table (the re-freeze retired market_listing_merge)
      PERFORM public.freeze_apply_row('8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, p_id, v_new, NULL, NULL);
    END IF;
  END IF;
  UPDATE public.market_listings SET detail_enriched_at = now(), enrich_status = 'done' WHERE id = p_id;
END $function$;
REVOKE ALL ON FUNCTION public."market_enrich_done"(p_id uuid, p_patch jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_enrich_done"(p_id uuid, p_patch jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_enrich_fail(p_id uuid, p_err text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.market_listings SET enrich_status = 'failed' WHERE id = p_id;
$function$;
REVOKE ALL ON FUNCTION public."market_enrich_fail"(p_id uuid, p_err text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_enrich_fail"(p_id uuid, p_err text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_aqar_dupe_key(p_deed text, p_area numeric, p_lat numeric, p_lng numeric)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN NULLIF(btrim(COALESCE(p_deed,'')),'') IS NOT NULL
     AND p_area > 0 AND p_lat IS NOT NULL AND p_lng IS NOT NULL
      THEN 'dn_' || btrim(p_deed) || '_' || floor(p_area)::text
                 || '_' || round(p_lat,4)::text || '_' || round(p_lng,4)::text
    WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL AND p_area > 0
      THEN 'ga_' || round(p_lat,4)::text || '_' || round(p_lng,4)::text || '_' || floor(p_area)::text
    ELSE NULL
  END;
$function$;
REVOKE ALL ON FUNCTION public."market_listing_aqar_dupe_key"(p_deed text, p_area numeric, p_lat numeric, p_lng numeric) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.market_listing_custom_patch(p_id uuid, p_patch jsonb, p_merge_key text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rows int;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'market_listing_custom_patch: p_patch must be a jsonb object';
  END IF;

  IF p_merge_key IS NULL THEN
    UPDATE public.market_listings m
    SET custom_data = COALESCE(m.custom_data, '{}'::jsonb) || p_patch,
        updated_at = now()
    WHERE m.id = p_id;
  ELSE
    UPDATE public.market_listings m
    SET custom_data = jsonb_set(
          COALESCE(m.custom_data, '{}'::jsonb),
          ARRAY[p_merge_key],
          COALESCE(m.custom_data->p_merge_key, '{}'::jsonb) || p_patch
        ),
        updated_at = now()
    WHERE m.id = p_id;
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'market_listing_custom_patch: listing % not found', p_id;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public."market_listing_custom_patch"(p_id uuid, p_patch jsonb, p_merge_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_custom_patch"(p_id uuid, p_patch jsonb, p_merge_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_merge(p_id uuid, p_patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.market_listing_write(p_id, p_patch);
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_merge"(p_id uuid, p_patch jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_merge"(p_id uuid, p_patch jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_publish(p_platform text, p_canonical_field text, p_dry_run boolean DEFAULT true)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_col    text;
  v_type   text;
  v_coerce text;
  v_count  integer;
  v_sql    text;
BEGIN
  SELECT column_name, data_type INTO v_col, v_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'market_listings' AND column_name = p_canonical_field;
  IF v_col IS NULL THEN
    RAISE EXCEPTION 'not a market_listings column: %', p_canonical_field;
  END IF;

  v_coerce := CASE
    WHEN v_type IN ('numeric','double precision','integer','bigint','real') THEN 'public.try_numeric'
    WHEN v_type IN ('timestamp with time zone','timestamp without time zone') THEN 'public.try_timestamptz'
    WHEN v_type = 'boolean' THEN 'public.try_boolean'
    ELSE '' END;

  IF v_type = 'jsonb' THEN
    v_sql := format('SELECT count(*) FROM public.market_listing_staging s JOIN public.market_listings m ON m.id=s.record_id WHERE s.data ? %L AND (s.data->%L) IS DISTINCT FROM m.%I',
                    p_canonical_field, p_canonical_field, v_col);
  ELSIF v_coerce <> '' THEN
    v_sql := format('SELECT count(*) FROM public.market_listing_staging s JOIN public.market_listings m ON m.id=s.record_id WHERE s.data ? %L AND %s(s.data->>%L) IS DISTINCT FROM m.%I',
                    p_canonical_field, v_coerce, p_canonical_field, v_col);
  ELSE
    v_sql := format('SELECT count(*) FROM public.market_listing_staging s JOIN public.market_listings m ON m.id=s.record_id WHERE s.data ? %L AND (s.data->>%L) IS DISTINCT FROM m.%I',
                    p_canonical_field, p_canonical_field, v_col);
  END IF;
  EXECUTE v_sql INTO v_count;

  IF p_dry_run THEN
    RETURN v_count;
  END IF;

  IF v_type = 'jsonb' THEN
    v_sql := format('UPDATE public.market_listings m SET %I = s.data->%L FROM public.market_listing_staging s WHERE s.record_id=m.id AND s.data ? %L',
                    v_col, p_canonical_field, p_canonical_field);
  ELSIF v_coerce <> '' THEN
    v_sql := format('UPDATE public.market_listings m SET %I = %s(s.data->>%L) FROM public.market_listing_staging s WHERE s.record_id=m.id AND s.data ? %L',
                    v_col, v_coerce, p_canonical_field, p_canonical_field);
  ELSE
    v_sql := format('UPDATE public.market_listings m SET %I = s.data->>%L FROM public.market_listing_staging s WHERE s.record_id=m.id AND s.data ? %L',
                    v_col, p_canonical_field, p_canonical_field);
  END IF;
  EXECUTE v_sql;

  PERFORM public.market_listing_publish_set(p_platform, p_canonical_field, 'released', 'released via publisher');

  UPDATE public.market_listing_staging SET data = data - p_canonical_field WHERE data ? p_canonical_field;
  DELETE FROM public.market_listing_staging WHERE data = '{}'::jsonb;

  RETURN v_count;
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_publish"(p_platform text, p_canonical_field text, p_dry_run boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_publish"(p_platform text, p_canonical_field text, p_dry_run boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_publish_set(p_platform text, p_canonical_field text, p_status text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor text := coalesce(nullif(auth.jwt() ->> 'email', ''), auth.uid()::text, 'operator');
BEGIN
  IF p_status NOT IN ('held','released') THEN
    RAISE EXCEPTION 'invalid publish status: %', p_status;
  END IF;
  IF nullif(p_canonical_field, '') IS NULL THEN
    RAISE EXCEPTION 'canonical_field is required';
  END IF;

  INSERT INTO public.market_listing_publish_ledger AS l
    (platform, canonical_field, status, released_at, released_by, reason, updated_at)
  VALUES
    (p_platform, p_canonical_field, p_status,
     CASE WHEN p_status='released' THEN now() END,
     v_actor, nullif(p_reason,''), now())
  ON CONFLICT (platform, canonical_field) DO UPDATE
    SET status      = EXCLUDED.status,
        released_at = CASE WHEN EXCLUDED.status='released' THEN now() ELSE NULL END,
        released_by = v_actor,
        reason      = EXCLUDED.reason,
        updated_at  = now();
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_publish_set"(p_platform text, p_canonical_field text, p_status text, p_reason text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_publish_set"(p_platform text, p_canonical_field text, p_status text, p_reason text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_quality(d jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  cls text;
  is_building boolean;
  core_filled int; core_expected int;
  sec_filled int; sec_expected int;
  img_full numeric; desc_full numeric; feat_full numeric;
  rating numeric; src_ts timestamptz; days numeric;
  completeness numeric; media numeric; description numeric;
  trust numeric; freshness numeric;
  score int; grade text;
BEGIN
  cls := CASE WHEN d->>'category' = 'أراضي-للبيع' THEN 'land'
              WHEN d->>'category' IN ('عمائر-للبيع','استراحة-للبيع') THEN 'mid'
              ELSE 'housing' END;
  is_building := d->>'category' = 'عمائر-للبيع';

  core_filled :=
      (CASE WHEN coalesce(public.try_numeric(d->>'price'), 0) > 0 THEN 1 ELSE 0 END)
    + (CASE WHEN coalesce(public.try_numeric(d->>'area'), 0) > 0 THEN 1 ELSE 0 END)
    + (CASE WHEN coalesce(d->>'property_type','') <> '' THEN 1 ELSE 0 END)
    + (CASE WHEN coalesce(d->'location'->>'district','') <> '' THEN 1 ELSE 0 END)
    + (CASE WHEN coalesce(d->>'title','') <> '' THEN 1 ELSE 0 END)
    + (CASE WHEN cls = 'land'
            THEN (CASE WHEN coalesce(public.try_numeric(d->>'street_width'), 0) > 0 THEN 1 ELSE 0 END)
               + (CASE WHEN coalesce(d->>'frontage','') <> '' THEN 1 ELSE 0 END)
            WHEN is_building THEN 0
            ELSE (CASE WHEN coalesce(d->>'bedrooms','') <> '' THEN 1 ELSE 0 END)
               + (CASE WHEN coalesce(d->>'bathrooms','') <> '' THEN 1 ELSE 0 END)
       END);
  core_expected := CASE WHEN is_building THEN 5 ELSE 7 END;

  IF cls = 'land' THEN
    sec_filled :=
        (CASE WHEN coalesce(d->>'street_name','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN d->>'latitude' IS NOT NULL THEN 1 ELSE 0 END);
    sec_expected := 2;
  ELSIF is_building THEN
    sec_filled :=
        (CASE WHEN coalesce(d->>'age','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'street_name','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'frontage','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'floors_count','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN d->>'latitude' IS NOT NULL THEN 1 ELSE 0 END);
    sec_expected := 5;
  ELSE
    sec_filled :=
        (CASE WHEN coalesce(d->>'age','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'street_name','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'frontage','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'living_rooms','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN coalesce(d->>'floors_count','') <> '' THEN 1 ELSE 0 END)
      + (CASE WHEN d->>'latitude' IS NOT NULL THEN 1 ELSE 0 END);
    sec_expected := 6;
  END IF;

  completeness := 21.0 * core_filled / core_expected
                +  9.0 * sec_filled / sec_expected;

  img_full := CASE cls WHEN 'land' THEN 3 WHEN 'mid' THEN 5 ELSE 10 END;
  media := 20.0 * least(1.0, sqrt(coalesce(public.try_numeric(d->>'image_count'), 0) / img_full))
         + (CASE WHEN coalesce(public.try_numeric(d->>'video_count'), 0) > 0 THEN 5.0 ELSE 0 END);

  desc_full := CASE cls WHEN 'land' THEN 250 WHEN 'mid' THEN 300 ELSE 400 END;
  feat_full := CASE cls WHEN 'housing' THEN 5 ELSE 3 END;
  description := 14.0 * least(1.0, coalesce(public.try_numeric(d->>'description_char_count'), 0) / desc_full)
               +  6.0 * least(1.0, coalesce(public.try_numeric(d->>'feature_count'), 0) / feat_full);

  rating := public.try_numeric(d->>'advertiser_rating');
  trust := (CASE WHEN coalesce(d->>'ad_license_number','') <> '' THEN 7.5 ELSE 0 END)
         + (CASE WHEN coalesce(d->>'deed_number','') <> '' THEN 4.5 ELSE 0 END)
         + 3.0 * (CASE WHEN rating IS NULL OR rating = 4 THEN 0.5
                       ELSE greatest(0.0, least(1.0, (rating - 3) / 2)) END);

  src_ts := public.try_timestamptz(d->>'source_last_updated_at');
  IF src_ts IS NULL THEN
    freshness := 5.0;
  ELSE
    days := extract(epoch FROM now() - src_ts) / 86400.0;
    freshness := 10.0 * (CASE WHEN days <= 7 THEN 1.0
                              WHEN days >= 90 THEN 0.0
                              ELSE 1.0 - (days - 7) / 83.0 END);
  END IF;

  score := round(completeness + media + description + trust + freshness)::int;
  score := greatest(0, least(100, score));
  grade := CASE WHEN score >= 92 THEN 'A'
                WHEN score >= 83 THEN 'B'
                WHEN score >= 70 THEN 'C'
                ELSE 'D' END;

  RETURN jsonb_build_object(
    'quality_score', score,
    'quality_grade', grade,
    'quality_breakdown', jsonb_build_array(
      jsonb_build_object('البند', 'اكتمال البيانات', 'النقاط', round(completeness, 1), 'من', 30),
      jsonb_build_object('البند', 'الوسائط (صور وفيديو)', 'النقاط', round(media, 1), 'من', 25),
      jsonb_build_object('البند', 'الوصف والمميزات', 'النقاط', round(description, 1), 'من', 20),
      jsonb_build_object('البند', 'الموثوقية والترخيص', 'النقاط', round(trust, 1), 'من', 15),
      jsonb_build_object('البند', 'حداثة الإعلان', 'النقاط', round(freshness, 1), 'من', 10)));
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_quality"(d jsonb) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.market_listing_sample_urls(p_platform text DEFAULT 'aqar'::text, p_limit integer DEFAULT 6, p_canonical_field text DEFAULT NULL::text)
 RETURNS TABLE(source_url text, field_value text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_col text;
  v_lim int := least(greatest(coalesce(p_limit, 6), 1), 20);
BEGIN
  IF nullif(p_canonical_field, '') IS NOT NULL THEN
    SELECT column_name INTO v_col FROM information_schema.columns
    WHERE table_schema='public' AND table_name='market_listings' AND column_name = p_canonical_field;
  END IF;

  IF v_col IS NOT NULL THEN
    RETURN QUERY EXECUTE format(
      'SELECT DISTINCT ON (m.%1$I) m.source_url, m.%1$I::text
         FROM public.market_listings m
        WHERE m.source = %2$L AND m.source_url IS NOT NULL AND m.source_url <> ''''
          AND m.%1$I IS NOT NULL
        ORDER BY m.%1$I, m.updated_at DESC
        LIMIT %3$s', v_col, p_platform, v_lim);
  ELSE
    RETURN QUERY
      SELECT m.source_url, NULL::text
      FROM public.market_listings m
      WHERE m.source = p_platform AND m.source_url IS NOT NULL AND m.source_url <> ''
      ORDER BY m.updated_at DESC
      LIMIT v_lim;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_sample_urls"(p_platform text, p_limit integer, p_canonical_field text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_sample_urls"(p_platform text, p_limit integer, p_canonical_field text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_set_split(p_ids uuid[], p_split boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE v_n integer;
BEGIN
  UPDATE public.market_listings
     SET dupe_split = CASE WHEN p_split THEN true ELSE NULL END
   WHERE id = ANY (p_ids)
     AND COALESCE(dupe_split,false) IS DISTINCT FROM p_split;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_set_split"(p_ids uuid[], p_split boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.market_listing_set_translation(p_id uuid, p_title_en text, p_description_en text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.market_listings
  SET title_en       = COALESCE(NULLIF(btrim(p_title_en), ''), title_en),
      description_en  = COALESCE(NULLIF(btrim(p_description_en), ''), description_en)
  WHERE id = p_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."market_listing_set_translation"(p_id uuid, p_title_en text, p_description_en text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_set_translation"(p_id uuid, p_title_en text, p_description_en text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_staging_sample(p_canonical_field text, p_limit integer DEFAULT 8)
 RETURNS TABLE(staged text, live text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_col text; v_lim int := least(greatest(coalesce(p_limit, 8), 1), 50);
BEGIN
  SELECT column_name INTO v_col FROM information_schema.columns
  WHERE table_schema='public' AND table_name='market_listings' AND column_name = p_canonical_field;
  IF v_col IS NULL THEN RAISE EXCEPTION 'not a market_listings column: %', p_canonical_field; END IF;
  RETURN QUERY EXECUTE format(
    'SELECT s.data->>%L, m.%I::text FROM public.market_listing_staging s
       JOIN public.market_listings m ON m.id = s.record_id
      WHERE s.data ? %L LIMIT %s',
    p_canonical_field, v_col, p_canonical_field, v_lim);
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_staging_sample"(p_canonical_field text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_staging_sample"(p_canonical_field text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listing_write(p_id uuid, p_patch jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_model    uuid := '8f06bc39-4bee-42e9-9fab-77023fb89ede';
  v_platform text := coalesce(p_patch->>'source',
                             (SELECT source FROM public.market_listings WHERE id = p_id), 'aqar');
  v_held     text[];
  v_live     jsonb;
  v_staged   jsonb := '{}'::jsonb;
  v_cur      jsonb;
  v_created  uuid;
BEGIN
  PERFORM 1 FROM public.market_listings WHERE id = p_id FOR UPDATE;

  SELECT coalesce(array_agg(sfm.canonical_field), ARRAY[]::text[]) INTO v_held
  FROM public.source_field_mappings sfm
  WHERE sfm.platform = v_platform
    AND sfm.status = 'mapped_existing_field'
    AND sfm.canonical_field IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.market_listing_publish_ledger l
      WHERE l.platform = v_platform AND l.canonical_field = sfm.canonical_field
        AND l.status = 'released');

  IF array_length(v_held, 1) IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(k, val), '{}'::jsonb) INTO v_staged
      FROM jsonb_each(p_patch) e(k, val) WHERE k = ANY(v_held);
    v_live := p_patch - v_held;
  ELSE
    v_live := p_patch;
  END IF;

  SELECT data, created_by_user_id INTO v_cur, v_created
    FROM public.market_listings_v WHERE id = p_id;
  PERFORM public.record_save(v_model, p_id,
                             coalesce(v_cur, '{}'::jsonb) || jsonb_strip_nulls(v_live),
                             v_created, NULL);

  IF v_staged <> '{}'::jsonb THEN
    INSERT INTO public.market_listing_staging (record_id, platform, data, updated_at)
    VALUES (p_id, v_platform, jsonb_strip_nulls(v_staged), now())
    ON CONFLICT (record_id) DO UPDATE
      SET data = coalesce(public.market_listing_staging.data, '{}'::jsonb) || EXCLUDED.data,
          platform = EXCLUDED.platform, updated_at = now();
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."market_listing_write"(p_id uuid, p_patch jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listing_write"(p_id uuid, p_patch jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listings_enqueue_listing_mirror()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_enabled boolean;
BEGIN
  IF COALESCE(NEW.source, 'aqar') <> 'aqar' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.image_urls IS NOT DISTINCT FROM OLD.image_urls THEN
    RETURN NULL;
  END IF;

  SELECT s.is_enabled INTO v_enabled FROM public.listing_mirror_settings s WHERE s.id;
  IF NOT COALESCE(v_enabled, false) THEN
    RETURN NULL;
  END IF;

  PERFORM public.listing_mirror_enqueue(
    NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'scan-insert' ELSE 'scan-update' END);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public."market_listings_enqueue_listing_mirror"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listings_enqueue_listing_mirror"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listings_fill_extras_signals()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  q jsonb;
BEGIN
  IF jsonb_typeof(NEW.scraped_extras) = 'array' THEN
    SELECT
      coalesce(max(CASE WHEN e->>'raw_label' = 'المشاهدات'
                         AND e->>'details' ~ '^[0-9]+$'
                        THEN (e->>'details')::numeric END), NEW.views_count),
      coalesce(max(CASE WHEN e->>'raw_label' = 'رقم الصك'
                         AND coalesce(e->>'details', '') <> ''
                        THEN e->>'details' END), NEW.deed_number),
      coalesce(max(CASE WHEN e->>'raw_label' = 'عرض الشارع'
                         AND e->>'details' ~ '^[0-9]+(\.[0-9]+)?$'
                        THEN (e->>'details')::numeric END), NEW.street_width)
      INTO NEW.views_count, NEW.deed_number, NEW.street_width
    FROM jsonb_array_elements(NEW.scraped_extras) e;
  END IF;

  q := public.market_listing_quality(
         public._market_normalize_location(to_jsonb(NEW)));

  NEW.quality_score     := (q->>'quality_score')::numeric;
  NEW.quality_grade     := q->>'quality_grade';
  NEW.quality_breakdown := q->'quality_breakdown';

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."market_listings_fill_extras_signals"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.market_listings_fill_missing_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  dist text := (public.try_jsonb(NEW.location)) ->> 'district';
  missing text[] := ARRAY[]::text[];
BEGIN
  IF NEW.price IS NULL OR NEW.price <= 0 THEN missing := array_append(missing, 'price'); END IF;
  IF NEW.area  IS NULL OR NEW.area  <= 0 THEN missing := array_append(missing, 'area'); END IF;
  IF NEW.bedrooms  IS NULL THEN missing := array_append(missing, 'bedrooms'); END IF;
  IF NEW.bathrooms IS NULL THEN missing := array_append(missing, 'bathrooms'); END IF;
  IF coalesce(nullif(NEW.property_type, ''), nullif(NEW.category, '')) IS NULL THEN missing := array_append(missing, 'property_type'); END IF;
  IF coalesce(nullif(NEW.title, ''), '') = '' THEN missing := array_append(missing, 'title'); END IF;
  IF coalesce(nullif(dist,  ''), '') = '' THEN missing := array_append(missing, 'district'); END IF;
  DELETE FROM public.market_listings__basic_info_missing_keys WHERE record_id = NEW.id;
  IF array_length(missing, 1) > 0 THEN
    INSERT INTO public.market_listings__basic_info_missing_keys (record_id, value)
    SELECT NEW.id, unnest(missing);
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."market_listings_fill_missing_keys"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listings_fill_missing_keys"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_listings_fill_price_per_m2()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.price_per_m2 := CASE
    WHEN NEW.price IS NOT NULL AND NEW.area IS NOT NULL AND NEW.area > 0
    THEN round(NEW.price / NEW.area)
    ELSE NULL
  END;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."market_listings_fill_price_per_m2"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.market_listings_fill_signals()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  txt  text := coalesce(nullif(btrim(NEW.description_ar), ''), nullif(btrim(NEW.description), ''), '');
  dist text := (public.try_jsonb(NEW.location)) ->> 'district';
  n int := 0;
BEGIN
  NEW.price_per_m2 := CASE WHEN NEW.price IS NOT NULL AND NEW.area IS NOT NULL AND NEW.area > 0
                          THEN round(NEW.price / NEW.area) ELSE NULL END;
  NEW.description_char_count := char_length(txt);
  NEW.description_word_count := CASE WHEN txt = '' THEN 0
                                    ELSE array_length(regexp_split_to_array(txt, '\s+'), 1) END;
  IF NEW.price IS NOT NULL AND NEW.price > 0 THEN n := n + 1; END IF;
  IF NEW.area  IS NOT NULL AND NEW.area  > 0 THEN n := n + 1; END IF;
  IF NEW.bedrooms  IS NOT NULL THEN n := n + 1; END IF;
  IF NEW.bathrooms IS NOT NULL THEN n := n + 1; END IF;
  IF coalesce(nullif(NEW.property_type, ''), nullif(NEW.category, '')) IS NOT NULL THEN n := n + 1; END IF;
  IF coalesce(nullif(NEW.title, ''), '') <> '' THEN n := n + 1; END IF;
  IF coalesce(nullif(dist,  ''), '') <> '' THEN n := n + 1; END IF;
  NEW.basic_info_completed_count := n;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public."market_listings_fill_signals"() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.market_listings_recount_features()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE rid uuid := coalesce(NEW.record_id, OLD.record_id);
BEGIN
  UPDATE public.market_listings
     SET feature_count = (SELECT count(*) FROM public.market_listings__features WHERE record_id = rid)
   WHERE id = rid;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."market_listings_recount_features"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."market_listings_recount_features"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.market_permit_key(raw text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN raw IS NULL THEN ''
    WHEN length(regexp_replace(upper(raw), '[^A-Z0-9]', '', 'g')) < 5 THEN ''
    WHEN regexp_replace(upper(raw), '[^A-Z0-9]', '', 'g') ~ '^(0+|NA|NONE|NULL)$' THEN ''
    ELSE regexp_replace(upper(raw), '[^A-Z0-9]', '', 'g')
  END;
$function$;
REVOKE ALL ON FUNCTION public."market_permit_key"(raw text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.missed_call_create_task(p_call uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_call      public.records%ROWTYPE;
  v_fu_model  uuid := public._sales_followups_model_id();
  v_client    uuid;
  v_cdata     jsonb;
  v_owner     uuid;
  v_task      uuid;
  v_now_iso   text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_at        text;
BEGIN
  SELECT * INTO v_call FROM public.records WHERE id = p_call;
  IF NOT FOUND THEN RETURN 'no_call'; END IF;

  IF v_call.data->>'client_link' ~* '^[0-9a-f-]{36}$' THEN
    v_client := (v_call.data->>'client_link')::uuid;
  ELSIF NULLIF(v_call.data->>'customer_phone', '') IS NOT NULL THEN
    v_client := public.find_client_id_by_phone(v_call.data->>'customer_phone');
  END IF;
  IF v_client IS NULL THEN RETURN 'unknown_caller'; END IF;

  SELECT data INTO v_cdata FROM public.records WHERE id = v_client;
  IF v_cdata IS NULL THEN RETURN 'client_missing'; END IF;
  IF v_cdata->>'client_stage' = 'مغلق ناجح' THEN RETURN 'closed_won'; END IF;

  IF EXISTS (SELECT 1 FROM public.records f
             WHERE f.model_id = v_fu_model AND f.data->>'missed_call_id' = p_call::text) THEN
    RETURN 'already_handled';
  END IF;

  v_at := COALESCE(NULLIF(v_call.data->>'call_time', ''), to_char(v_call.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));

  IF (v_cdata->>'is_retired')::boolean IS TRUE THEN
    UPDATE public.records
       SET data = data || jsonb_build_object('is_retired', false, 'retired_at', NULL, 'retired_reason', NULL)
     WHERE id = v_client;
  END IF;

  SELECT f.id INTO v_task
  FROM public.records f
  WHERE f.model_id = v_fu_model
    AND public._followup_client_id_of(f.data) = v_client::text
    AND COALESCE(NULLIF(f.data->>'followup_status', ''), 'open') IN ('open', 'in_progress')
    AND COALESCE(f.data->'followup_type'->>0, f.data->>'followup_type') IS DISTINCT FROM 'whatsapp_follow_up'
  ORDER BY f.created_at DESC
  LIMIT 1;

  IF v_task IS NOT NULL THEN
    UPDATE public.records
       SET data = (data - 'fired_at') || jsonb_build_object(
             'priority', 'high',
             'scheduled_datetime', v_now_iso,
             'missed_call_id', p_call::text,
             'missed_call_at', v_at)
     WHERE id = v_task;
    RETURN 'bumped';
  END IF;

  v_owner := CASE WHEN v_cdata->>'client_owner' ~* '^[0-9a-f-]{36}$'
                  THEN (SELECT u.id FROM public.users u WHERE u.id = (v_cdata->>'client_owner')::uuid AND u.is_active) END;
  v_owner := COALESCE(v_owner, public.wassell_default_sales_rep());

  INSERT INTO public.records (id, model_id, data, created_by_user_id)
  VALUES (gen_random_uuid(), v_fu_model, jsonb_build_object(
            'client_id',          v_client::text,
            'sales_rep',          v_owner::text,
            'followup_type',      jsonb_build_array('appointment_booking_call'),
            'followup_status',    'open',
            'followup_number',    1,
            'priority',           'high',
            'scheduled_datetime', v_now_iso,
            'missed_call_id',     p_call::text,
            'missed_call_at',     v_at,
            'creation_source',    'missed_inbound_call'),
          v_owner);
  RETURN 'created';
END;
$function$;
REVOKE ALL ON FUNCTION public."missed_call_create_task"(p_call uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."missed_call_create_task"(p_call uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_activity_trend(p_bucket text DEFAULT 'month'::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_org uuid DEFAULT NULL::uuid, p_project uuid DEFAULT NULL::uuid)
 RETURNS TABLE(bucket_start date, posts bigint, ads bigint, platforms bigint, organizations bigint, engagement bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH posts AS (
    SELECT date_trunc(coalesce(p_bucket,'month'), cp.published_at)::date AS b,
           cp.id, cp.platform, cp.organization_id,
           coalesce((cp.engagement->>'likes')::bigint,0)
         + coalesce((cp.engagement->>'comments')::bigint,0)
         + coalesce((cp.engagement->>'shares')::bigint,0)
         + coalesce((cp.engagement->>'views')::bigint,0) AS eng
    FROM mkt_content_posts cp
    WHERE cp.published_at IS NOT NULL
      AND (p_from IS NULL OR cp.published_at >= p_from)
      AND (p_to   IS NULL OR cp.published_at <  (p_to + 1))
      AND (p_org  IS NULL OR cp.organization_id = p_org)
      AND (p_project IS NULL OR EXISTS (
            SELECT 1 FROM mkt_content_attributions a
            WHERE a.content_post_id = cp.id AND a.project_id = p_project
              AND a.review_status IN ('auto_accepted','confirmed')))
  ),
  ads AS (
    SELECT date_trunc(coalesce(p_bucket,'month'),
                      coalesce(pa.platform_started_at, pa.first_seen_at))::date AS b,
           pa.id
    FROM mkt_paid_ads pa
    WHERE coalesce(pa.platform_started_at, pa.first_seen_at) IS NOT NULL
      AND (p_from IS NULL OR coalesce(pa.platform_started_at, pa.first_seen_at) >= p_from)
      AND (p_to   IS NULL OR coalesce(pa.platform_started_at, pa.first_seen_at) < (p_to + 1))
      AND (p_org  IS NULL OR pa.organization_id = p_org)
      AND p_project IS NULL   -- ads carry no project attribution yet
  ),
  buckets AS (SELECT b FROM posts UNION SELECT b FROM ads)
  SELECT k.b AS bucket_start,
         coalesce((SELECT count(DISTINCT p.id) FROM posts p WHERE p.b = k.b), 0),
         coalesce((SELECT count(DISTINCT a.id) FROM ads   a WHERE a.b = k.b), 0),
         coalesce((SELECT count(DISTINCT p.platform) FROM posts p WHERE p.b = k.b), 0),
         coalesce((SELECT count(DISTINCT p.organization_id) FROM posts p WHERE p.b = k.b), 0),
         coalesce((SELECT sum(p.eng) FROM posts p WHERE p.b = k.b), 0)
  FROM buckets k ORDER BY 1;
$function$;
REVOKE ALL ON FUNCTION public."mkt_activity_trend"(p_bucket text, p_from date, p_to date, p_org uuid, p_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_activity_trend"(p_bucket text, p_from date, p_to date, p_org uuid, p_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_ad_attribution_upsert(p_paid_ad_id uuid, p_project_id uuid, p_method text, p_confidence numeric, p_evidence jsonb DEFAULT '{}'::jsonb, p_auto_accept boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.mkt_ad_attributions (paid_ad_id, project_id, attribution_method, confidence, evidence, review_status)
  VALUES (p_paid_ad_id, p_project_id, p_method, p_confidence, COALESCE(p_evidence,'{}'::jsonb),
          CASE WHEN p_auto_accept THEN 'auto_accepted' ELSE 'candidate' END)
  ON CONFLICT (paid_ad_id, project_id) DO UPDATE SET
    confidence = GREATEST(mkt_ad_attributions.confidence, EXCLUDED.confidence),
    evidence = EXCLUDED.evidence,
    -- never downgrade a human-confirmed/rejected decision
    review_status = CASE WHEN mkt_ad_attributions.review_status IN ('confirmed','rejected')
                         THEN mkt_ad_attributions.review_status ELSE EXCLUDED.review_status END;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_ad_attribution_upsert"(p_paid_ad_id uuid, p_project_id uuid, p_method text, p_confidence numeric, p_evidence jsonb, p_auto_accept boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_ad_attribution_upsert"(p_paid_ad_id uuid, p_project_id uuid, p_method text, p_confidence numeric, p_evidence jsonb, p_auto_accept boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_ad_mark_removed(p_organization_id uuid, p_platform text, p_seen_ids text[], p_run_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT id, external_ad_id FROM public.mkt_paid_ads
            WHERE organization_id = p_organization_id AND platform = p_platform
              AND is_active = true AND NOT (external_ad_id = ANY(COALESCE(p_seen_ids,'{}')))
  LOOP
    UPDATE public.mkt_paid_ads SET is_active=false, platform_ended_at=now(), updated_at=now() WHERE id = r.id;
    INSERT INTO public.mkt_ad_history(paid_ad_id, change_type, old_value, run_id)
      VALUES (r.id, 'removed', to_jsonb(r.external_ad_id), p_run_id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_ad_mark_removed"(p_organization_id uuid, p_platform text, p_seen_ids text[], p_run_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_ad_mark_removed"(p_organization_id uuid, p_platform text, p_seen_ids text[], p_run_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_agent_activity()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
SELECT jsonb_build_object(
  'collection', jsonb_build_object(
    'paused',           COALESCE((SELECT (value)::boolean FROM mkt_settings WHERE key='collection_paused'), true),
    'enabled_accounts', (SELECT count(*) FROM mkt_social_accounts WHERE collection_enabled AND is_active),
    'total_accounts',   (SELECT count(*) FROM mkt_social_accounts WHERE is_active),
    'runs_today',       (SELECT count(*) FROM mkt_ingestion_runs WHERE started_at >= date_trunc('day', now())),
    'received_today',   (SELECT COALESCE(sum(items_received),0) FROM mkt_ingestion_runs WHERE started_at >= date_trunc('day', now())),
    -- REAL new posts today (not the write-counter)
    'inserted_today',   (SELECT count(*) FROM mkt_content_posts WHERE created_at >= date_trunc('day', now())),
    'last_activity',    (SELECT max(updated_at) FROM mkt_collection_jobs),
    -- 7-day chart = genuinely new posts per day
    'daily',            (SELECT COALESCE(jsonb_agg(jsonb_build_object('day', d, 'inserted', ins) ORDER BY d), '[]'::jsonb)
                          FROM (SELECT date_trunc('day', created_at)::date AS d, count(*) AS ins
                                FROM mkt_content_posts WHERE created_at >= now() - interval '7 days' GROUP BY 1) x)
  ),
  'understanding', jsonb_build_object(
    'processed_24h', (SELECT count(*) FROM mkt_collection_jobs WHERE kind='content_process' AND status='succeeded' AND updated_at > now()-interval '24 hours'),
    'queued',        (SELECT count(*) FROM mkt_collection_jobs WHERE kind='content_process' AND status IN ('queued','running')),
    'all_time',      (SELECT count(*) FROM mkt_collection_jobs WHERE kind='content_process' AND status='succeeded')
  ),
  'discovery', jsonb_build_object(
    'last_run',  (SELECT max(started_at) FROM mkt_discovery_runs),
    'runs',      (SELECT count(*) FROM mkt_discovery_runs),
    'confirmed', (SELECT count(DISTINCT ic.id) FROM mkt_identity_candidates ic WHERE ic.status='confirmed')
  ),
  'runs', (SELECT COALESCE(jsonb_agg(to_jsonb(rr) ORDER BY rr.started_at DESC), '[]'::jsonb) FROM (
      SELECT r.provider, sa.platform, sa.handle, r.items_received AS received,
             r.items_inserted AS inserted, r.started_at, r.status
      FROM mkt_ingestion_runs r
      LEFT JOIN mkt_social_accounts sa ON sa.id = r.source_account_id
      WHERE r.started_at >= date_trunc('day', now())
      ORDER BY r.started_at DESC LIMIT 25
    ) rr)
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_agent_activity"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_agent_activity"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_alert_emit(p_kind text, p_dedup_key text, p_title text, p_severity text DEFAULT 'warning'::text, p_subject_type text DEFAULT NULL::text, p_subject_id text DEFAULT NULL::text, p_body text DEFAULT NULL::text, p_evidence jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_ops_alerts (kind, dedup_key, title, severity, subject_type, subject_id, body, evidence)
  VALUES (p_kind, p_dedup_key, p_title, p_severity, p_subject_type, p_subject_id, p_body, COALESCE(p_evidence,'{}'::jsonb))
  ON CONFLICT (dedup_key) DO UPDATE SET
    last_seen_at = now(),
    occurrences  = mkt_ops_alerts.occurrences + 1,
    title        = EXCLUDED.title,
    severity     = EXCLUDED.severity,
    body         = EXCLUDED.body,
    evidence     = EXCLUDED.evidence,
    status       = CASE WHEN mkt_ops_alerts.status = 'resolved' THEN 'open' ELSE mkt_ops_alerts.status END,
    resolved_at  = CASE WHEN mkt_ops_alerts.status = 'resolved' THEN NULL ELSE mkt_ops_alerts.resolved_at END
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_alert_emit"(p_kind text, p_dedup_key text, p_title text, p_severity text, p_subject_type text, p_subject_id text, p_body text, p_evidence jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_alert_emit"(p_kind text, p_dedup_key text, p_title text, p_severity text, p_subject_type text, p_subject_id text, p_body text, p_evidence jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_alert_emit(p_kind text, p_severity text, p_title_ar text, p_title_en text, p_target_type text, p_target_id uuid, p_evidence jsonb, p_dedup_key text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.mkt_mgmt_alerts
    (kind, severity, title_ar, title_en, target_type, target_id, evidence, dedup_key)
  VALUES (p_kind, p_severity, p_title_ar, p_title_en, p_target_type, p_target_id,
          COALESCE(p_evidence, '{}'::jsonb), p_dedup_key)
  ON CONFLICT (dedup_key) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 1 ELSE 0 END;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_alert_emit"(p_kind text, p_severity text, p_title_ar text, p_title_en text, p_target_type text, p_target_id uuid, p_evidence jsonb, p_dedup_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_alert_emit"(p_kind text, p_severity text, p_title_ar text, p_title_en text, p_target_type text, p_target_id uuid, p_evidence jsonb, p_dedup_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_alert_resolve(p_kind text, p_subject_id text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_ops_alerts SET status='resolved', resolved_at=now()
  WHERE kind=p_kind AND coalesce(subject_id,'')=coalesce(p_subject_id,'') AND status<>'resolved';
$function$;
REVOKE ALL ON FUNCTION public."mkt_alert_resolve"(p_kind text, p_subject_id text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_alert_resolve"(p_kind text, p_subject_id text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_alert_set_status(p_id uuid, p_status text, p_user uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_ops_alerts SET
    status = p_status,
    acknowledged_by = CASE WHEN p_status='acknowledged' THEN p_user ELSE acknowledged_by END,
    acknowledged_at = CASE WHEN p_status='acknowledged' THEN now() ELSE acknowledged_at END,
    resolved_at     = CASE WHEN p_status='resolved' THEN now() ELSE resolved_at END
  WHERE id = p_id;
$function$;
REVOKE ALL ON FUNCTION public."mkt_alert_set_status"(p_id uuid, p_status text, p_user uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_alert_set_status"(p_id uuid, p_status text, p_user uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_approved_artifact(p_deliverable_id uuid, p_type text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM public.mkt_content_versions
   WHERE deliverable_id = p_deliverable_id AND version_type = p_type
     AND approval_state = 'approved'
   ORDER BY version_number DESC LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public."mkt_approved_artifact"(p_deliverable_id uuid, p_type text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_approved_artifact"(p_deliverable_id uuid, p_type text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_asset_enqueue_processing(p_asset_ids uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 50)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n int := 0; r record;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mkt_can('write_content') THEN
    RAISE EXCEPTION 'your marketing role does not permit asset processing'
      USING ERRCODE='insufficient_privilege';
  END IF;

  FOR r IN
    SELECT a.id
    FROM public.mkt_raw_assets a
    WHERE a.archived_at IS NULL
      AND a.file_id IS NOT NULL
      AND (p_asset_ids IS NULL OR a.id = ANY(p_asset_ids))
      AND (p_asset_ids IS NOT NULL OR a.processing_status = 'not_attempted')
      -- never double-queue: an asset already pending/running is skipped even
      -- when explicitly named, so a double-click cannot spend twice
      AND NOT EXISTS (
        SELECT 1 FROM public.mkt_collection_jobs j
        WHERE j.kind = 'asset_process'
          AND j.status IN ('queued','running')
          AND (j.params ->> 'asset_id') = a.id::text)
    LIMIT greatest(1, least(coalesce(p_limit,50), 500))
  LOOP
    PERFORM public.mkt_job_enqueue('asset_process','internal',NULL,
      jsonb_build_object('asset_id', r.id::text), 45, NULL, NULL);
    UPDATE public.mkt_raw_assets SET processing_status='pending' WHERE id=r.id;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_asset_enqueue_processing"(p_asset_ids uuid[], p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_asset_enqueue_processing"(p_asset_ids uuid[], p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_asset_processing_complete(p_asset_id uuid, p_status text, p_ocr_text text DEFAULT NULL::text, p_transcript text DEFAULT NULL::text, p_ai_description text DEFAULT NULL::text, p_tags text[] DEFAULT NULL::text[], p_error text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_status NOT IN ('completed','degraded','failed','unsupported') THEN
    RAISE EXCEPTION 'invalid processing status: %', p_status USING ERRCODE='check_violation';
  END IF;
  UPDATE public.mkt_raw_assets SET
    -- COALESCE, not overwrite: a degraded run that only got OCR must not wipe a
    -- transcript an earlier run produced.
    ocr_text         = COALESCE(NULLIF(p_ocr_text,''),        ocr_text),
    transcript       = COALESCE(NULLIF(p_transcript,''),      transcript),
    ai_description   = COALESCE(NULLIF(p_ai_description,''),  ai_description),
    tags             = CASE WHEN p_tags IS NULL OR array_length(p_tags,1) IS NULL
                            THEN tags ELSE p_tags END,
    processing_status = p_status,
    processing_error  = p_error,
    updated_at        = now()
  WHERE id = p_asset_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_asset_processing_complete"(p_asset_id uuid, p_status text, p_ocr_text text, p_transcript text, p_ai_description text, p_tags text[], p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_asset_processing_complete"(p_asset_id uuid, p_status text, p_ocr_text text, p_transcript text, p_ai_description text, p_tags text[], p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_demote_stale(p_post uuid, p_keep_project uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n integer;
BEGIN
  -- A human-locked post is owned by mkt_attribution_set; never touch it here.
  IF EXISTS (SELECT 1 FROM public.mkt_content_enrichment
              WHERE content_post_id = p_post AND attribution_locked_at IS NOT NULL) THEN
    RETURN 0;
  END IF;
  -- Only MACHINE auto-accepts go back to 'candidate' (still visible to a
  -- reviewer as a suggestion). 'confirmed' and 'rejected' are human decisions.
  UPDATE public.mkt_content_attributions
     SET review_status = 'candidate', updated_at = now()
   WHERE content_post_id = p_post
     AND review_status = 'auto_accepted'
     AND (p_keep_project IS NULL OR project_id <> p_keep_project);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_demote_stale"(p_post uuid, p_keep_project uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_demote_stale"(p_post uuid, p_keep_project uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH ev AS (
  SELECT e.content_post_id, e.primary_project_id, e.attribution_locked_at, e.result, e.candidate_projects,
         lower(regexp_replace(regexp_replace(regexp_replace(coalesce(e.result->>'evidence_quote',''), '[ً-ْـ]', '', 'g'), '[أإآ]','ا','g'), 'ة','ه','g')) AS q,
         lower(regexp_replace(regexp_replace(regexp_replace(coalesce(ur.data->>'project_name',''), '[ً-ْـ]', '', 'g'), '[أإآ]','ا','g'), 'ة','ه','g')) AS pn
  FROM mkt_content_enrichment e
  LEFT JOIN unified_records ur ON ur.id = e.primary_project_id
  WHERE e.status = 'done'
),
proven AS (
  SELECT ev.content_post_id,
         EXISTS (
           SELECT 1 FROM regexp_split_to_table(regexp_replace(ev.pn, '[^[:alnum:]\s]', ' ', 'g'), '\s+') w
            WHERE length(w) >= 3 AND position(w IN ev.q) > 0
         ) AS ok
  FROM ev WHERE ev.primary_project_id IS NOT NULL AND ev.attribution_locked_at IS NULL
),
chosen AS (
  SELECT ev.content_post_id,
         (SELECT c->>'strength' FROM jsonb_array_elements(ev.candidate_projects) c
           WHERE c->>'projectId' = ev.primary_project_id::text LIMIT 1) AS strength
  FROM ev WHERE ev.primary_project_id IS NOT NULL
)
SELECT jsonb_build_object(
  'enriched',            (SELECT count(*) FROM ev),
  'attributed',          (SELECT count(*) FROM ev WHERE primary_project_id IS NOT NULL),
  'locked',              (SELECT count(*) FROM ev WHERE attribution_locked_at IS NOT NULL),
  'name_absent',         (SELECT count(*) FROM proven WHERE NOT ok),
  'weak_picks',          (SELECT count(*) FROM chosen WHERE strength = 'word'),
  'unknown_mentions',    (SELECT count(*) FROM ev WHERE jsonb_array_length(coalesce(result->'mentioned_projects','[]'::jsonb)) > 0),
  'awaiting_decision',   (SELECT count(*) FROM mkt_content_posts WHERE processing_status = 'awaiting_intelligence'),
  'rerun_queued',        (SELECT count(*) FROM mkt_collection_jobs WHERE kind='content_process' AND status IN ('queued','running') AND params->>'mode'='narrow_only'),
  'checked_at',          now()
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_queue(p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH best AS MATERIALIZED (
  SELECT DISTINCT ON (a.content_post_id) a.content_post_id, a.project_id, a.confidence
  FROM public.mkt_content_attributions a
  JOIN public.mkt_content_enrichment e ON e.content_post_id = a.content_post_id
       AND e.status = 'done' AND e.primary_project_id IS NULL
  WHERE a.review_status = 'candidate'
    -- must have real text evidence: an org→project link ("marketer_assignment")
    -- is not evidence THIS post is about that project.
    AND a.attribution_method <> 'marketer_assignment'
    -- skip brand/logo-only posts (developer name/logo isn't a project signal).
    AND COALESCE((e.result->>'is_general_branding')::boolean, false) = false
    AND COALESCE(e.result->>'content_type', '') <> 'brand'
  ORDER BY a.content_post_id, a.confidence DESC NULLS LAST
),
ranked AS (
  SELECT * FROM best ORDER BY confidence DESC NULLS LAST LIMIT GREATEST(p_limit, 0)
)
SELECT jsonb_build_object(
  'remaining', (SELECT count(*) FROM best),
  'items', COALESCE((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.confidence DESC NULLS LAST) FROM (
      SELECT
        p.id AS post_id, r.project_id, r.confidence,
        o.name_ar AS org_name, p.platform, p.post_type AS format, p.post_url, p.published_at,
        COALESCE(NULLIF(e.result->>'campaign_message',''), LEFT(p.caption, 180)) AS summary,
        LEFT(p.caption, 400) AS caption,
        pr.pname AS project_name,
        (SELECT f.value_text FROM public.mkt_observed_facts f
           WHERE f.content_post_id = p.id AND f.fact_type = 'project_name'
           ORDER BY f.confidence DESC NULLS LAST LIMIT 1) AS names_read,
        (SELECT m.stored_url FROM public.mkt_content_media m
           WHERE m.content_post_id = p.id AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
           ORDER BY (m.media_kind = 'thumbnail') DESC, (m.media_kind = 'image') DESC, m.created_at
           LIMIT 1) AS thumb_url,
        jsonb_build_object(
          'developer', (SELECT o2.name_ar FROM public.mkt_organizations o2
                          WHERE o2.developer_record_id::text = pr.pdata->>'developer' LIMIT 1),
          'city',       pr.pdata->>'city_name',
          'status',     pr.pdata->>'project_status',
          'unit_types', pr.pdata->'unit_types',
          'price',      COALESCE(pr.pdata->'available_price_range', pr.pdata->'price_range'),
          'page_url',   pr.pdata->>'project_page_url'
        ) AS project
      FROM ranked r
      JOIN public.mkt_content_posts p     ON p.id = r.content_post_id
      JOIN public.mkt_organizations o     ON o.id = p.organization_id
      JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id
      LEFT JOIN LATERAL (
        SELECT ur.data AS pdata,
               COALESCE(ur.data->>'project_name', ur.data->>'name', ur.data->>'title') AS pname
        FROM public.unified_records ur WHERE ur.id = r.project_id
      ) pr ON true
    ) x
  ), '[]'::jsonb)
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_queue"(p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_queue"(p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_reset_auto(p_post uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int;
BEGIN
  UPDATE public.mkt_content_attributions
     SET review_status = 'candidate', updated_at = now()
   WHERE content_post_id = p_post AND review_status = 'auto_accepted';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_reset_auto"(p_post uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_reset_auto"(p_post uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_review(p_post_id uuid, p_project_id uuid, p_accept boolean, p_user uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_accept THEN
    PERFORM public.mkt_attribution_set(p_post_id, p_project_id, p_user, NULL);
  ELSE
    UPDATE public.mkt_content_attributions
       SET review_status='rejected', confirmed_by=p_user, confirmed_at=now(), updated_at=now()
     WHERE content_post_id=p_post_id AND project_id=p_project_id AND review_status<>'rejected';
    UPDATE public.mkt_content_enrichment
       SET primary_project_id=NULL, updated_at=now()
     WHERE content_post_id=p_post_id AND primary_project_id=p_project_id
       AND attribution_locked_at IS NULL;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_review"(p_post_id uuid, p_project_id uuid, p_accept boolean, p_user uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_review"(p_post_id uuid, p_project_id uuid, p_accept boolean, p_user uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_set(p_post uuid, p_project uuid, p_user uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  UPDATE public.mkt_content_enrichment
     SET primary_project_id = p_project,
         attribution_locked_at = now(), attribution_locked_by = p_user,
         attribution_note = p_note, updated_at = now()
   WHERE content_post_id = p_post
   RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'post % has no enrichment row — it has not been processed yet', p_post;
  END IF;

  IF p_project IS NOT NULL THEN
    INSERT INTO public.mkt_content_attributions
      (content_post_id, project_id, attribution_method, confidence, evidence, matched_aliases, review_status, confirmed_by, confirmed_at)
    VALUES (p_post, p_project, 'manual', 1, jsonb_build_object('note', p_note), '{}', 'confirmed', p_user, now())
    ON CONFLICT (content_post_id, project_id) DO UPDATE SET
      review_status = 'confirmed', attribution_method = 'manual', confidence = 1,
      confirmed_by = p_user, confirmed_at = now(), updated_at = now();
    UPDATE public.mkt_content_attributions
       SET review_status = 'rejected', confirmed_by = p_user, confirmed_at = now(), updated_at = now()
     WHERE content_post_id = p_post AND project_id <> p_project AND review_status <> 'rejected';
  ELSE
    UPDATE public.mkt_content_attributions
       SET review_status = 'rejected', confirmed_by = p_user, confirmed_at = now(), updated_at = now()
     WHERE content_post_id = p_post AND review_status <> 'rejected';
  END IF;

  RETURN jsonb_build_object('post_id', p_post, 'project_id', p_project, 'locked_at', now());
END $function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_set"(p_post uuid, p_project uuid, p_user uuid, p_note text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_set"(p_post uuid, p_project uuid, p_user uuid, p_note text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_attribution_upsert(p_content_post_id uuid, p_project_id uuid, p_method text, p_confidence numeric, p_evidence jsonb DEFAULT '{}'::jsonb, p_matched_aliases text[] DEFAULT '{}'::text[], p_auto_accept boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_status text;
BEGIN
  SELECT id, review_status INTO v_id, v_status FROM public.mkt_content_attributions
   WHERE content_post_id = p_content_post_id AND project_id = p_project_id;
  IF v_id IS NULL THEN
    INSERT INTO public.mkt_content_attributions
      (content_post_id, project_id, attribution_method, confidence, evidence, matched_aliases, review_status)
    VALUES (p_content_post_id, p_project_id, p_method, p_confidence, COALESCE(p_evidence,'{}'::jsonb),
            COALESCE(p_matched_aliases,'{}'),
            CASE WHEN p_auto_accept THEN 'auto_accepted' ELSE 'candidate' END)
    RETURNING id INTO v_id;
  ELSIF v_status IN ('confirmed','rejected') THEN
    NULL;
  ELSE
    UPDATE public.mkt_content_attributions SET
      attribution_method = CASE WHEN p_confidence >= confidence THEN p_method ELSE attribution_method END,
      confidence         = GREATEST(confidence, p_confidence),
      evidence           = COALESCE(p_evidence, evidence),
      matched_aliases    = CASE WHEN array_length(p_matched_aliases,1) IS NULL THEN matched_aliases ELSE p_matched_aliases END,
      review_status      = CASE WHEN p_auto_accept AND review_status='candidate' THEN 'auto_accepted' ELSE review_status END,
      updated_at         = now()
    WHERE id = v_id;
  END IF;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_attribution_upsert"(p_content_post_id uuid, p_project_id uuid, p_method text, p_confidence numeric, p_evidence jsonb, p_matched_aliases text[], p_auto_accept boolean) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_attribution_upsert"(p_content_post_id uuid, p_project_id uuid, p_method text, p_confidence numeric, p_evidence jsonb, p_matched_aliases text[], p_auto_accept boolean) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_activation_blockers(p_campaign_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; missing text[];
BEGIN
  SELECT * INTO c FROM public.mkt_internal_campaigns WHERE id = p_campaign_id;
  IF c IS NULL THEN RETURN ARRAY['not_found']; END IF;
  missing := public.mkt_campaign_missing_requirements(p_campaign_id);
  IF c.campaign_class = 'paid' AND NOT EXISTS (
       SELECT 1 FROM public.mkt_platform_campaigns WHERE campaign_id = p_campaign_id) THEN
    missing := array_append(missing, 'platform_campaign');
  END IF;
  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_activation_blockers"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_activation_blockers"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_classify(p_campaign_id uuid, p_class text, p_plan_id uuid DEFAULT NULL::uuid, p_goal_id uuid DEFAULT NULL::uuid, p_initiative_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; v_before text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.wassell_mkt_can('write_campaign') THEN
    RAISE EXCEPTION 'MKT:not_permitted' USING ERRCODE = '42501';
  END IF;
  IF p_class IS NULL OR p_class NOT IN ('organic', 'paid') THEN
    RAISE EXCEPTION 'MKT:campaign_class_required' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO c FROM public.mkt_internal_campaigns WHERE id = p_campaign_id;
  IF c IS NULL THEN RAISE EXCEPTION 'MKT:not_found' USING ERRCODE = 'no_data_found'; END IF;
  v_before := c.campaign_class;

  UPDATE public.mkt_internal_campaigns SET
    campaign_class  = p_class,
    channel_mix     = CASE WHEN channel_mix = 'both' THEN channel_mix ELSE p_class END,
    plan_id         = COALESCE(p_plan_id, plan_id),
    primary_goal_id = COALESCE(p_goal_id, primary_goal_id),
    initiative_id   = COALESCE(p_initiative_id, initiative_id)
  WHERE id = p_campaign_id;

  SELECT * INTO c FROM public.mkt_internal_campaigns WHERE id = p_campaign_id;
  RETURN jsonb_build_object(
    'campaign_id', p_campaign_id,
    'class_before', v_before,
    'class_after', c.campaign_class,
    'needs_classification', c.needs_classification,
    'missing', to_jsonb(public.mkt_campaign_missing_requirements(p_campaign_id))
  );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_classify"(p_campaign_id uuid, p_class text, p_plan_id uuid, p_goal_id uuid, p_initiative_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_classify"(p_campaign_id uuid, p_class text, p_plan_id uuid, p_goal_id uuid, p_initiative_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_content_counts(p_campaign_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH produced AS (
    SELECT id FROM public.mkt_content_items
     WHERE origin_campaign_id = p_campaign_id AND archived_at IS NULL),
  reused AS (
    SELECT DISTINCT u.content_item_id AS id
      FROM public.mkt_content_usage u
      JOIN public.mkt_content_items ci ON ci.id = u.content_item_id AND ci.archived_at IS NULL
     WHERE u.campaign_id = p_campaign_id
       AND u.content_item_id NOT IN (SELECT id FROM produced)),
  legacy AS (
    SELECT id FROM public.mkt_content_items
     WHERE campaign_id = p_campaign_id AND archived_at IS NULL
       AND (origin_campaign_id IS NULL OR origin_campaign_id <> p_campaign_id)
       AND id NOT IN (SELECT id FROM reused)),
  paid_creative AS (
    SELECT DISTINCT a.content_item_id AS id
      FROM public.mkt_ads a
      JOIN public.mkt_ad_groups g ON g.id = a.ad_group_id
      JOIN public.mkt_platform_campaigns pc ON pc.id = g.platform_campaign_id
     WHERE pc.campaign_id = p_campaign_id AND a.content_item_id IS NOT NULL),
  uniq AS (
    SELECT id FROM produced UNION SELECT id FROM reused
    UNION SELECT id FROM legacy UNION SELECT id FROM paid_creative)
  SELECT jsonb_build_object(
    'produced_content_count',  (SELECT count(*) FROM produced),
    'reused_content_count',    (SELECT count(*) FROM reused),
    'legacy_content_count',    (SELECT count(*) FROM legacy),
    'paid_creative_count',     (SELECT count(*) FROM paid_creative),
    'unique_content_count',    (SELECT count(*) FROM uniq),
    'approved_content_count',  (SELECT count(*) FROM public.mkt_content_items
                                 WHERE id IN (SELECT id FROM uniq)
                                   AND status IN ('approved','ready_to_publish','scheduled','published')),
    'published_content_count', (SELECT count(*) FROM public.mkt_content_items
                                 WHERE id IN (SELECT id FROM uniq) AND status = 'published'));
$function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_content_counts"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_content_counts"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_event_emit(p_campaign uuid, p_kind text, p_dedup text, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.mkt_campaign_events(campaign_id,kind,dedup_key,payload)
  VALUES (p_campaign,p_kind,p_dedup,COALESCE(p_payload,'{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_event_emit"(p_campaign uuid, p_kind text, p_dedup text, p_payload jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_event_emit"(p_campaign uuid, p_kind text, p_dedup text, p_payload jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_evidence(p_campaign_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(ev ORDER BY ev->>'campaign_id'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'campaign_id',   c.id,
      'label',         coalesce(c.manual_label, c.label),
      'organization',  (SELECT coalesce(o.name_en, o.name_ar) FROM mkt_organizations o WHERE o.id = c.organization_id),
      'objective',     c.objective,
      'platforms',     to_jsonb(c.platforms),
      'is_active',     c.is_active,
      'first_seen_at', c.first_seen_at,
      'last_seen_at',  c.last_seen_at,
      'member_count',  c.member_count,
      'organic_count', c.organic_count,
      'paid_count',    c.paid_count,
      'reused_creatives', c.reused_creatives,
      'offers',        to_jsonb(c.offers),
      'payment_plans', to_jsonb(c.payment_plans),
      'ctas',          to_jsonb(c.ctas),
      'key_message',   c.key_message,
      'project', (
        SELECT jsonb_build_object('project_id', c.project_id, 'name', r.data->>'project_name')
        FROM unified_records r WHERE r.id = c.project_id
      ),
      'members', coalesce(m.members, '[]'::jsonb),
      'members_included', coalesce(m.n, 0),
      'members_omitted',  greatest(0, c.member_count - coalesce(m.n, 0)),
      'sibling_campaigns', coalesce(sib.rows, '[]'::jsonb),
      'siblings_omitted', greatest(0, coalesce(sib.total, 0) - coalesce(sib.n, 0))
    ) AS ev
    FROM mkt_campaigns c
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(mm) AS members, count(*) AS n
      FROM (
        SELECT jsonb_build_object(
          'member_type', cm.member_type,
          'post_id',     cm.content_post_id,
          'ad_id',       cm.paid_ad_id,
          'platform',    coalesce(cp.platform, 'meta'),
          'post_type',   cp.post_type,
          'published_at', coalesce(cp.published_at, pa.first_seen_at),
          'url',         coalesce(cp.post_url, pa.landing_url),
          'caption',     left(coalesce(cp.caption, pa.headline, ''), 1200),
          'caption_full_length', length(coalesce(cp.caption, pa.headline, '')),
          'transcript',  left(coalesce((SELECT string_agg(nullif(t.text,''), ' ')
                                        FROM mkt_transcripts t
                                        WHERE t.content_post_id = cp.id AND t.status='done'), ''), 2500),
          'ocr_text',    left(coalesce((SELECT string_agg(nullif(v.text,''), ' | ')
                                        FROM mkt_visual_text v
                                        WHERE v.content_post_id = cp.id), ''), 1500),
          'engagement',  cp.engagement,
          'enrichment',  (SELECT jsonb_build_object('content_type', e.result->>'content_type',
                                                    'offer', e.result->>'offer',
                                                    'price', e.result->>'price',
                                                    'district', e.result->>'district',
                                                    'campaign_message', e.result->>'campaign_message')
                          FROM mkt_content_enrichment e WHERE e.content_post_id = cp.id)
        ) AS mm
        FROM mkt_campaign_members cm
        LEFT JOIN mkt_content_posts cp ON cp.id = cm.content_post_id
        LEFT JOIN mkt_paid_ads      pa ON pa.id = cm.paid_ad_id
        WHERE cm.campaign_id = c.id
        ORDER BY coalesce(cp.published_at, pa.first_seen_at) DESC NULLS LAST
        LIMIT 40
      ) z
    ) m ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(ss) AS rows, count(*) AS n,
             (SELECT count(*) FROM mkt_campaigns s2
               WHERE s2.organization_id = c.organization_id AND s2.id <> c.id) AS total
      FROM (
        SELECT jsonb_build_object(
                 'campaign_id', s.id, 'label', coalesce(s.manual_label, s.label),
                 'objective', s.objective, 'platforms', to_jsonb(s.platforms),
                 'member_count', s.member_count, 'is_active', s.is_active,
                 'key_message', s.key_message) AS ss
        FROM mkt_campaigns s
        WHERE s.organization_id = c.organization_id AND s.id <> c.id
        ORDER BY s.last_seen_at DESC NULLS LAST
        LIMIT 10
      ) y
    ) sib ON true
    WHERE c.id = ANY(p_campaign_ids)
  ) s;
$function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_evidence"(p_campaign_ids uuid[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_evidence"(p_campaign_ids uuid[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_member_upsert(p_campaign uuid, p_member_type text, p_content_post uuid, p_paid_ad uuid, p_signals jsonb)
 RETURNS TABLE(id uuid, was_inserted boolean, moved boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_existing record; v_id uuid; v_ins boolean := false; v_moved boolean := false;
BEGIN
  SELECT * INTO v_existing FROM public.mkt_campaign_members
   WHERE (p_content_post IS NOT NULL AND content_post_id = p_content_post)
      OR (p_paid_ad IS NOT NULL AND paid_ad_id = p_paid_ad)
   LIMIT 1;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.status IN ('confirmed','rejected','moved') THEN
      RETURN QUERY SELECT v_existing.id, false, false; RETURN;
    END IF;
    IF v_existing.campaign_id <> p_campaign THEN v_moved := true; END IF;
    UPDATE public.mkt_campaign_members SET campaign_id=p_campaign, signals=COALESCE(p_signals,'{}'::jsonb)
     WHERE mkt_campaign_members.id=v_existing.id RETURNING mkt_campaign_members.id INTO v_id;
    RETURN QUERY SELECT v_id, false, v_moved; RETURN;
  END IF;
  INSERT INTO public.mkt_campaign_members(campaign_id,member_type,content_post_id,paid_ad_id,signals,status)
  VALUES (p_campaign,p_member_type,p_content_post,p_paid_ad,COALESCE(p_signals,'{}'::jsonb),'auto')
  RETURNING mkt_campaign_members.id INTO v_id; v_ins := true;
  RETURN QUERY SELECT v_id, v_ins, false;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_member_upsert"(p_campaign uuid, p_member_type text, p_content_post uuid, p_paid_ad uuid, p_signals jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_member_upsert"(p_campaign uuid, p_member_type text, p_content_post uuid, p_paid_ad uuid, p_signals jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_merge(p_src uuid, p_dst uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE mkt_campaign_members SET campaign_id=p_dst, status=CASE WHEN status='auto' THEN 'moved' ELSE status END WHERE campaign_id=p_src;
  INSERT INTO mkt_campaign_corrections(action,campaign_id,to_campaign_id,actor_user_id) VALUES ('merge',p_src,p_dst,p_actor);
  DELETE FROM mkt_campaigns WHERE id=p_src;
  PERFORM mkt_campaign_refresh_rollups(p_dst);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_merge"(p_src uuid, p_dst uuid, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_merge"(p_src uuid, p_dst uuid, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_missing_requirements(p_campaign_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; missing text[] := '{}';
BEGIN
  SELECT * INTO c FROM public.mkt_internal_campaigns WHERE id = p_campaign_id;
  IF c IS NULL THEN RETURN ARRAY['not_found']; END IF;
  IF c.campaign_class IS NULL       THEN missing := array_append(missing, 'campaign_class'); END IF;
  IF c.plan_id IS NULL              THEN missing := array_append(missing, 'plan'); END IF;
  IF c.primary_goal_id IS NULL      THEN missing := array_append(missing, 'primary_goal'); END IF;
  IF c.owner_user_id IS NULL        THEN missing := array_append(missing, 'owner'); END IF;
  IF c.start_date IS NULL           THEN missing := array_append(missing, 'start_date'); END IF;
  IF c.end_date IS NULL             THEN missing := array_append(missing, 'end_date'); END IF;
  IF c.objective IS NULL OR btrim(c.objective) = ''
                                    THEN missing := array_append(missing, 'objective'); END IF;
  IF COALESCE(CASE WHEN jsonb_typeof(c.deliverables) = 'array'
                   THEN jsonb_array_length(c.deliverables) END, 0) = 0
                                    THEN missing := array_append(missing, 'deliverables'); END IF;
  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_missing_requirements"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_missing_requirements"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_move_member(p_member uuid, p_to_campaign uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_from uuid;
BEGIN
  SELECT campaign_id INTO v_from FROM mkt_campaign_members WHERE id=p_member;
  UPDATE mkt_campaign_members SET campaign_id=p_to_campaign, status='moved' WHERE id=p_member;
  INSERT INTO mkt_campaign_corrections(action,campaign_id,to_campaign_id,member_id,actor_user_id) VALUES ('move',v_from,p_to_campaign,p_member,p_actor);
  PERFORM mkt_campaign_refresh_rollups(v_from); PERFORM mkt_campaign_refresh_rollups(p_to_campaign);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_move_member"(p_member uuid, p_to_campaign uuid, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_move_member"(p_member uuid, p_to_campaign uuid, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_next_statuses(p_campaign_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; s text; res jsonb := '[]'::jsonb; blockers text[];
BEGIN
  SELECT * INTO c FROM public.mkt_internal_campaigns WHERE id = p_campaign_id;
  IF c IS NULL THEN RETURN res; END IF;
  blockers := public.mkt_campaign_activation_blockers(p_campaign_id);
  FOREACH s IN ARRAY ARRAY['draft','planned','active','paused','completed','cancelled','archived'] LOOP
    CONTINUE WHEN s = c.status;
    CONTINUE WHEN NOT public.mkt_campaign_status_allowed(c.status, s);
    res := res || jsonb_build_object(
      'status', s,
      'allowed', CASE WHEN s IN ('planned','active') THEN array_length(blockers,1) IS NULL ELSE true END,
      'blockers', CASE WHEN s IN ('planned','active')
                       THEN to_jsonb(COALESCE(blockers, ARRAY[]::text[])) ELSE '[]'::jsonb END);
  END LOOP;
  RETURN res;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_next_statuses"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_next_statuses"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_progress(p_campaign_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; counts jsonb; req int; done int; tgt numeric; act numeric;
        deliv jsonb; pub jsonb; outcome jsonb;
BEGIN
  SELECT * INTO c FROM public.mkt_internal_campaigns WHERE id = p_campaign_id;
  IF c IS NULL THEN RETURN NULL; END IF;
  counts := public.mkt_campaign_content_counts(p_campaign_id);

  SELECT COALESCE(sum(COALESCE((d->>'required')::int, 0)), 0),
         COALESCE(sum(COALESCE((d->>'completed')::int, 0)), 0)
    INTO req, done
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.deliverables) = 'array'
                                   THEN c.deliverables ELSE '[]'::jsonb END) d;
  deliv := CASE WHEN COALESCE(req, 0) = 0
                THEN jsonb_build_object('state', 'no_target')
                ELSE jsonb_build_object('state', 'measured', 'done', done, 'total', req) END;

  pub := CASE WHEN (counts->>'approved_content_count')::int = 0
              THEN jsonb_build_object('state', 'no_target')
              ELSE jsonb_build_object('state', 'measured',
                     'done',  (counts->>'published_content_count')::int,
                     'total', (counts->>'approved_content_count')::int) END;

  tgt := c.target_leads;
  act := NULLIF(c.actual_results->>'leads', '')::numeric;
  outcome := CASE
    WHEN tgt IS NULL THEN jsonb_build_object('state', 'no_target')
    WHEN act IS NULL THEN jsonb_build_object('state', 'awaiting_data', 'total', tgt)
    ELSE jsonb_build_object('state', 'measured', 'done', act, 'total', tgt) END;

  RETURN jsonb_build_object(
    'deliverables', deliv, 'publication', pub, 'outcome', outcome,
    'metric', 'leads', 'counts', counts);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_progress"(p_campaign_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_progress"(p_campaign_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_refresh(p_campaign uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_total int; v_active int; v_was_active boolean;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE is_active) INTO v_total, v_active FROM public.mkt_paid_ads WHERE campaign_id=p_campaign;
  SELECT is_active INTO v_was_active FROM public.mkt_ad_campaigns WHERE id=p_campaign;
  UPDATE public.mkt_ad_campaigns SET ad_count=v_total, active_ad_count=v_active,
    is_active=(v_active>0), ended_at=CASE WHEN v_active=0 AND ended_at IS NULL THEN now() ELSE ended_at END,
    updated_at=now() WHERE id=p_campaign;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_refresh"(p_campaign uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_refresh"(p_campaign uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_refresh_rollups(p_campaign uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.mkt_campaigns c SET
    member_count = (SELECT count(*) FROM mkt_campaign_members m WHERE m.campaign_id=c.id AND m.status<>'rejected'),
    organic_count = (SELECT count(*) FROM mkt_campaign_members m WHERE m.campaign_id=c.id AND m.member_type='content' AND m.status<>'rejected'),
    paid_count = (SELECT count(*) FROM mkt_campaign_members m WHERE m.campaign_id=c.id AND m.member_type='ad' AND m.status<>'rejected'),
    updated_at = now()
  WHERE c.id=p_campaign;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_refresh_rollups"(p_campaign uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_refresh_rollups"(p_campaign uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_rename(p_campaign uuid, p_label text, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE mkt_campaigns SET manual_label=p_label, label=COALESCE(p_label,label), updated_at=now() WHERE id=p_campaign;
  INSERT INTO mkt_campaign_corrections(action,campaign_id,detail,actor_user_id) VALUES ('rename',p_campaign,jsonb_build_object('label',p_label),p_actor);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_rename"(p_campaign uuid, p_label text, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_rename"(p_campaign uuid, p_label text, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_set_member_status(p_member uuid, p_status text, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_c uuid;
BEGIN
  UPDATE mkt_campaign_members SET status=p_status WHERE id=p_member RETURNING campaign_id INTO v_c;
  INSERT INTO mkt_campaign_corrections(action,campaign_id,member_id,detail,actor_user_id) VALUES (p_status,v_c,p_member,jsonb_build_object('status',p_status),p_actor);
  PERFORM mkt_campaign_refresh_rollups(v_c);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_set_member_status"(p_member uuid, p_status text, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_set_member_status"(p_member uuid, p_status text, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_status_allowed(p_from text, p_to text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_from IS NULL       THEN p_to = 'draft'
    WHEN p_from = p_to        THEN true
    WHEN p_from = 'draft'     THEN p_to IN ('planned', 'cancelled')
    WHEN p_from = 'planned'   THEN p_to IN ('active', 'draft', 'cancelled')
    WHEN p_from = 'active'    THEN p_to IN ('paused', 'completed', 'cancelled')
    WHEN p_from = 'paused'    THEN p_to IN ('active', 'completed', 'cancelled')
    WHEN p_from = 'completed' THEN p_to = 'archived'
    WHEN p_from = 'cancelled' THEN p_to = 'archived'
    WHEN p_from = 'archived'  THEN false
    ELSE false
  END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_status_allowed"(p_from text, p_to text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_campaign_summary_upsert(p_campaign uuid, p_org uuid, p_model text, p_skill_version text, p_result jsonb, p_evidence_refs jsonb, p_confidence numeric, p_cost numeric, p_status text, p_failure text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_members int; v_last timestamptz;
BEGIN
  SELECT member_count, last_seen_at INTO v_members, v_last
  FROM public.mkt_campaigns WHERE id = p_campaign;

  INSERT INTO public.mkt_campaign_summaries(
    campaign_id, organization_id, model, skill_version, result, evidence_refs,
    confidence, cost_usd, status, failure_reason,
    member_count_at_summary, last_seen_at_at_summary)
  VALUES (p_campaign, p_org, p_model, p_skill_version,
          COALESCE(p_result,'{}'::jsonb), COALESCE(p_evidence_refs,'[]'::jsonb),
          COALESCE(p_confidence,0), COALESCE(p_cost,0), COALESCE(p_status,'done'), p_failure,
          COALESCE(v_members,0), v_last)
  ON CONFLICT (campaign_id) DO UPDATE SET
    organization_id = EXCLUDED.organization_id, model = EXCLUDED.model,
    skill_version = EXCLUDED.skill_version, result = EXCLUDED.result,
    evidence_refs = EXCLUDED.evidence_refs, confidence = EXCLUDED.confidence,
    cost_usd = EXCLUDED.cost_usd, status = EXCLUDED.status,
    failure_reason = EXCLUDED.failure_reason,
    member_count_at_summary = EXCLUDED.member_count_at_summary,
    last_seen_at_at_summary = EXCLUDED.last_seen_at_at_summary,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_summary_upsert"(p_campaign uuid, p_org uuid, p_model text, p_skill_version text, p_result jsonb, p_evidence_refs jsonb, p_confidence numeric, p_cost numeric, p_status text, p_failure text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_summary_upsert"(p_campaign uuid, p_org uuid, p_model text, p_skill_version text, p_result jsonb, p_evidence_refs jsonb, p_confidence numeric, p_cost numeric, p_status text, p_failure text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_upsert(p_signature text, p_organization_id uuid, p_advertiser_name text, p_landing_page_id uuid DEFAULT NULL::uuid, p_cta text DEFAULT NULL::text, p_headline text DEFAULT NULL::text, p_run_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, was_inserted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_new boolean := false;
BEGIN
  SELECT c.id INTO v_id FROM public.mkt_ad_campaigns c WHERE c.platform='meta' AND c.signature=p_signature;
  IF v_id IS NULL THEN
    INSERT INTO public.mkt_ad_campaigns (platform, signature, organization_id, advertiser_name, landing_page_id, primary_cta, primary_headline)
    VALUES ('meta', p_signature, p_organization_id, p_advertiser_name, p_landing_page_id, p_cta, p_headline)
    RETURNING mkt_ad_campaigns.id INTO v_id;
    v_new := true;
  ELSE
    UPDATE public.mkt_ad_campaigns c SET last_seen_at=now(), updated_at=now(),
      advertiser_name=COALESCE(c.advertiser_name, p_advertiser_name),
      primary_cta=COALESCE(c.primary_cta, p_cta),
      primary_headline=COALESCE(c.primary_headline, p_headline),
      landing_page_id=COALESCE(c.landing_page_id, p_landing_page_id)
    WHERE c.id=v_id;
  END IF;
  RETURN QUERY SELECT v_id, v_new;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_upsert"(p_signature text, p_organization_id uuid, p_advertiser_name text, p_landing_page_id uuid, p_cta text, p_headline text, p_run_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_upsert"(p_signature text, p_organization_id uuid, p_advertiser_name text, p_landing_page_id uuid, p_cta text, p_headline text, p_run_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_campaign_upsert(p_signature text, p_org uuid, p_project uuid, p_label text, p_objective text, p_platforms text[], p_first timestamp with time zone, p_last timestamp with time zone, p_active boolean, p_offers text[], p_payment_plans text[], p_ctas text[], p_key_message text, p_reused integer, p_confidence numeric, p_evidence jsonb, p_version text)
 RETURNS TABLE(id uuid, was_inserted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_ins boolean := false;
BEGIN
  INSERT INTO public.mkt_campaigns(signature,organization_id,project_id,label,objective,platforms,first_seen_at,last_seen_at,is_active,offers,payment_plans,ctas,key_message,reused_creatives,confidence,evidence,grouping_version)
  VALUES (p_signature,p_org,p_project,p_label,p_objective,COALESCE(p_platforms,'{}'),p_first,p_last,COALESCE(p_active,true),COALESCE(p_offers,'{}'),COALESCE(p_payment_plans,'{}'),COALESCE(p_ctas,'{}'),p_key_message,COALESCE(p_reused,0),COALESCE(p_confidence,0),COALESCE(p_evidence,'{}'::jsonb),COALESCE(p_version,'cg-v1'))
  ON CONFLICT (signature) DO UPDATE SET
    project_id=COALESCE(EXCLUDED.project_id, mkt_campaigns.project_id),
    label=COALESCE(mkt_campaigns.manual_label, EXCLUDED.label),
    objective=EXCLUDED.objective, platforms=EXCLUDED.platforms,
    first_seen_at=LEAST(mkt_campaigns.first_seen_at, EXCLUDED.first_seen_at),
    last_seen_at=GREATEST(mkt_campaigns.last_seen_at, EXCLUDED.last_seen_at),
    is_active=EXCLUDED.is_active, offers=EXCLUDED.offers, payment_plans=EXCLUDED.payment_plans,
    ctas=EXCLUDED.ctas, key_message=EXCLUDED.key_message, reused_creatives=EXCLUDED.reused_creatives,
    confidence=EXCLUDED.confidence, evidence=EXCLUDED.evidence, updated_at=now()
  RETURNING mkt_campaigns.id, (xmax = 0) INTO v_id, v_ins;
  RETURN QUERY SELECT v_id, v_ins;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_campaign_upsert"(p_signature text, p_org uuid, p_project uuid, p_label text, p_objective text, p_platforms text[], p_first timestamp with time zone, p_last timestamp with time zone, p_active boolean, p_offers text[], p_payment_plans text[], p_ctas text[], p_key_message text, p_reused integer, p_confidence numeric, p_evidence jsonb, p_version text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_campaign_upsert"(p_signature text, p_org uuid, p_project uuid, p_label text, p_objective text, p_platforms text[], p_first timestamp with time zone, p_last timestamp with time zone, p_active boolean, p_offers text[], p_payment_plans text[], p_ctas text[], p_key_message text, p_reused integer, p_confidence numeric, p_evidence jsonb, p_version text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_capacity_status(p_channel_plan_id uuid, p_week_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  ch record;
  v_prog int; v_camp int; v_reactive int; v_available int;
  v_requests jsonb;
BEGIN
  SELECT * INTO ch FROM public.mkt_channel_plans WHERE id = p_channel_plan_id;
  IF ch IS NULL THEN RETURN NULL; END IF;

  SELECT COALESCE(sum(slots_requested), 0) INTO v_prog
    FROM public.mkt_capacity_allocations
    WHERE channel_plan_id = p_channel_plan_id AND week_start = p_week_start
      AND allocation_kind = 'program_reservation';

  SELECT COALESCE(sum(slots_requested), 0) INTO v_camp
    FROM public.mkt_capacity_allocations
    WHERE channel_plan_id = p_channel_plan_id AND week_start = p_week_start
      AND allocation_kind = 'campaign_allocation';

  SELECT COALESCE(sum(slots_requested), ch.reactive_reserve) INTO v_reactive
    FROM public.mkt_capacity_allocations
    WHERE channel_plan_id = p_channel_plan_id AND week_start = p_week_start
      AND allocation_kind = 'reactive_reserve';

  v_available := CASE WHEN ch.max_per_week IS NULL THEN NULL
                      ELSE ch.max_per_week - v_prog - COALESCE(v_reactive, 0) END;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'allocation_id', a.id,
           'campaign_id',   a.campaign_id,
           'code',          c.code,
           'name_ar',       c.name_ar,
           'requested',     a.slots_requested,
           'granted',       a.slots_granted
         ) ORDER BY a.slots_requested DESC), '[]'::jsonb)
    INTO v_requests
    FROM public.mkt_capacity_allocations a
    JOIN public.mkt_internal_campaigns c ON c.id = a.campaign_id
   WHERE a.channel_plan_id = p_channel_plan_id AND a.week_start = p_week_start
     AND a.allocation_kind = 'campaign_allocation';

  RETURN jsonb_build_object(
    'channel_plan_id',  p_channel_plan_id,
    'platform',         ch.platform,
    'account_handle',   ch.account_handle,
    'week_start',       p_week_start,
    'capacity_configured', ch.max_per_week IS NOT NULL,
    'week_capacity',    ch.max_per_week,
    'program_reserved', v_prog,
    'reactive_reserved', COALESCE(v_reactive, 0),
    'campaign_available', v_available,
    'campaign_requested', v_camp,
    'over_allocated_by', CASE WHEN v_available IS NULL THEN NULL
                              WHEN v_camp > v_available THEN v_camp - v_available
                              ELSE 0 END,
    'is_over_allocated', CASE WHEN v_available IS NULL THEN NULL
                              ELSE v_camp > v_available END,
    'campaign_requests', v_requests
  );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_capacity_status"(p_channel_plan_id uuid, p_week_start date) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_capacity_status"(p_channel_plan_id uuid, p_week_start date) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_check_processing_health()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_window    numeric := mkt_setting_num('ops_processing_window_hours', 24);
  v_min_n     numeric := mkt_setting_num('ops_processing_min_sample', 10);
  v_deg_ratio numeric := mkt_setting_num('ops_processing_degraded_ratio', 0.5);
  v_fail_n    numeric := mkt_setting_num('ops_processing_failure_alert', 3);
  v_since     timestamptz;
  v_total int; v_failed int; v_degraded int; v_infra int;
  v_ratio numeric;
BEGIN
  v_since := now() - (v_window * interval '1 hour');

  SELECT
    count(*) FILTER (WHERE status IN ('succeeded','failed')),
    count(*) FILTER (WHERE status = 'failed'),
    count(*) FILTER (WHERE status = 'succeeded'
                       AND (result->>'degraded' = 'true'
                            OR jsonb_array_length(COALESCE(result->'errors','[]'::jsonb)) > 0)),
    count(*) FILTER (WHERE COALESCE(error_message,'') ILIKE '%vision(infrastructure)%'
                        OR COALESCE(result::text,'') ILIKE '%vision(infrastructure)%')
  INTO v_total, v_failed, v_degraded, v_infra
  FROM public.mkt_collection_jobs
  WHERE kind = 'content_process' AND finished_at >= v_since;

  v_ratio := CASE WHEN v_total > 0 THEN round(v_degraded::numeric / v_total, 3) ELSE 0 END;

  IF v_infra > 0 THEN
    PERFORM mkt_alert_emit(
      'processing_infrastructure', 'processing_infrastructure',
      'تعطّل في معالجة المحتوى — سبب خارجي', 'critical', 'system', 'content_process',
      v_infra || ' مهمة تعذّر فيها استخراج النص من الصور (رصيد/مصادقة/حد استخدام)',
      jsonb_build_object('window_hours', v_window, 'affected_jobs', v_infra,
                         'hint', 'check Anthropic credit balance and API key'));
  ELSE
    PERFORM mkt_alert_resolve('processing_infrastructure', 'content_process');
  END IF;

  IF v_failed >= v_fail_n THEN
    PERFORM mkt_alert_emit(
      'processing_failures', 'processing_failures',
      'إخفاق في معالجة المحتوى', 'critical', 'system', 'content_process',
      v_failed || ' من ' || v_total || ' مهمة أخفقت',
      jsonb_build_object('window_hours', v_window, 'failed', v_failed, 'total', v_total,
                         'threshold', v_fail_n));
  ELSE
    PERFORM mkt_alert_resolve('processing_failures', 'content_process');
  END IF;

  IF v_total >= v_min_n AND v_ratio >= v_deg_ratio THEN
    PERFORM mkt_alert_emit(
      'processing_degraded', 'processing_degraded',
      'معالجة المحتوى ناقصة', 'warning', 'system', 'content_process',
      round(v_ratio * 100) || '% من المهام اكتملت بشكل جزئي',
      jsonb_build_object('window_hours', v_window, 'degraded', v_degraded,
                         'total', v_total, 'ratio', v_ratio, 'threshold', v_deg_ratio));
  ELSE
    PERFORM mkt_alert_resolve('processing_degraded', 'content_process');
  END IF;

  RETURN jsonb_build_object('window_hours', v_window, 'total', v_total, 'failed', v_failed,
                            'degraded', v_degraded, 'degraded_ratio', v_ratio,
                            'infrastructure', v_infra);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_check_processing_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_check_processing_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_company_profile(p_org uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH org AS (
  SELECT o.* FROM public.mkt_organizations o WHERE o.id = p_org
),
baseline AS MATERIALIZED (SELECT * FROM public.mkt_account_baseline_v),
posts AS (
  SELECT p.id, p.platform, p.post_type, p.published_at, p.social_account_id, p.post_url, p.caption,
         public.try_numeric(p.engagement->>'views') AS views,
         public.try_numeric(p.engagement->>'likes') AS likes,
         public.try_numeric(p.engagement->>'comments') AS comments,
         e.primary_project_id, e.result AS r, (e.result->>'content_type') AS content_type
    FROM public.mkt_content_posts p
    LEFT JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
   WHERE p.organization_id = p_org
),
recent AS (SELECT * FROM posts WHERE published_at > now() - interval '365 days'),
accounts AS (
  SELECT jsonb_agg(jsonb_build_object(
           'id', sa.id, 'platform', sa.platform, 'handle', sa.handle, 'display_name', sa.display_name,
           'profile_url', sa.profile_url, 'followers', COALESCE(am.followers, sa.followers),
           'followers_30d_ago', am30.followers,
           'collection_enabled', sa.collection_enabled, 'cadence', sa.cadence,
           'history_done_at', sa.history_done_at, 'last_synced_at', sa.last_synced_at,
           'posts_total', (SELECT count(*) FROM posts p WHERE p.social_account_id = sa.id),
           'posts_90d', (SELECT count(*) FROM posts p WHERE p.social_account_id = sa.id AND p.published_at > now() - interval '90 days'),
           'last_post_at', (SELECT max(p.published_at) FROM posts p WHERE p.social_account_id = sa.id),
           'usual_views', round(b.median_views), 'usual_likes', round(b.median_likes)
         ) ORDER BY COALESCE(am.followers, sa.followers) DESC NULLS LAST) AS j
    FROM public.mkt_social_accounts sa
    LEFT JOIN LATERAL (SELECT m.followers FROM public.mkt_account_metrics m WHERE m.social_account_id = sa.id ORDER BY m.captured_at DESC LIMIT 1) am ON true
    LEFT JOIN LATERAL (SELECT m.followers FROM public.mkt_account_metrics m WHERE m.social_account_id = sa.id AND m.captured_at <= now() - interval '30 days' ORDER BY m.captured_at DESC LIMIT 1) am30 ON true
    LEFT JOIN baseline b ON b.social_account_id = sa.id
   WHERE sa.organization_id = p_org
),
weeks AS (
  SELECT jsonb_agg(jsonb_build_object('week', w.wk, 'posts', COALESCE(c.n, 0)) ORDER BY w.wk) AS j
    FROM (SELECT generate_series(date_trunc('week', now() - interval '25 weeks'), date_trunc('week', now()), interval '1 week')::date AS wk) w
    LEFT JOIN (SELECT date_trunc('week', published_at)::date AS wk, count(*) n FROM recent GROUP BY 1) c ON c.wk = w.wk
),
months AS (
  SELECT jsonb_agg(jsonb_build_object('month', m.mo, 'posts', COALESCE(c.n, 0), 'avg_views', c.av, 'avg_likes', c.al) ORDER BY m.mo) AS j
    FROM (SELECT generate_series(date_trunc('month', now() - interval '11 months'), date_trunc('month', now()), interval '1 month')::date AS mo) m
    LEFT JOIN (SELECT date_trunc('month', published_at)::date AS mo, count(*) n,
                      round(avg(views) FILTER (WHERE views > 0)) av, round(avg(likes) FILTER (WHERE likes > 0)) al
                 FROM recent GROUP BY 1) c ON c.mo = m.mo
),
top_posts AS (
  SELECT jsonb_agg(t ORDER BY t.rank_score DESC NULLS LAST) AS j FROM (
    SELECT p.id, p.platform, p.post_type AS format, p.content_type, p.published_at, p.post_url,
           p.views, p.likes, p.comments,
           COALESCE(NULLIF(p.r->>'campaign_message',''), LEFT(p.caption, 140)) AS summary,
           (SELECT COALESCE(ur.data->>'project_name', ur.data->>'name') FROM public.unified_records ur WHERE ur.id = p.primary_project_id) AS project_name,
           (p.views >= 20 * b.median_views AND b.median_views >= 50 AND COALESCE(p.likes, 0) < 0.002 * p.views) AS likely_paid,
           round(CASE WHEN p.views > 0 AND b.median_views >= 50 THEN p.views / b.median_views
                      WHEN p.likes > 0 AND b.median_likes >= 5 THEN p.likes / b.median_likes END, 1) AS vs_usual,
           (SELECT m.stored_url FROM public.mkt_content_media m
             WHERE m.content_post_id = p.id AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
             ORDER BY (m.media_kind = 'thumbnail') DESC, (m.media_kind = 'image') DESC, m.created_at LIMIT 1) AS thumb_url,
           -- ranked against the account's own usual post, so a small account's hit shows
           COALESCE(CASE WHEN p.views > 0 AND b.median_views >= 50 THEN p.views / b.median_views
                         WHEN p.likes > 0 AND b.median_likes >= 5 THEN p.likes / b.median_likes END, 0) AS rank_score
      FROM recent p LEFT JOIN baseline b ON b.social_account_id = p.social_account_id
     ORDER BY rank_score DESC NULLS LAST LIMIT 12
  ) t
),
mix AS (
  SELECT jsonb_build_object(
    'content_type', (SELECT jsonb_object_agg(k, n) FROM (SELECT COALESCE(content_type, 'unknown') k, count(*) n FROM recent GROUP BY 1) a),
    'format',       (SELECT jsonb_object_agg(k, n) FROM (SELECT COALESCE(post_type, 'unknown') k, count(*) n FROM recent GROUP BY 1) a),
    'platform',     (SELECT jsonb_object_agg(k, n) FROM (SELECT platform k, count(*) n FROM recent GROUP BY 1) a)
  ) AS j
),
projects AS (
  SELECT jsonb_agg(t ORDER BY t.posts DESC) AS j FROM (
    SELECT p.primary_project_id AS project_id,
           (SELECT COALESCE(ur.data->>'project_name', ur.data->>'name') FROM public.unified_records ur WHERE ur.id = p.primary_project_id) AS name,
           count(*) AS posts, max(p.published_at) AS last_post_at,
           round(avg(p.views) FILTER (WHERE p.views > 0)) AS avg_views, round(avg(p.likes) FILTER (WHERE p.likes > 0)) AS avg_likes
      FROM posts p WHERE p.primary_project_id IS NOT NULL GROUP BY 1
  ) t
),
offers AS (
  SELECT jsonb_agg(t ORDER BY t.published_at DESC) AS j FROM (
    SELECT p.id, p.published_at, p.r->>'offer' AS offer, NULLIF(p.r->>'price','') AS price, NULLIF(p.r->>'payment_plan','') AS payment_plan,
           (SELECT COALESCE(ur.data->>'project_name', ur.data->>'name') FROM public.unified_records ur WHERE ur.id = p.primary_project_id) AS project_name
      FROM posts p WHERE COALESCE(p.r->>'offer','') <> '' ORDER BY p.published_at DESC NULLS LAST LIMIT 15
  ) t
),
messages AS (
  SELECT jsonb_agg(t ORDER BY t.published_at DESC) AS j FROM (
    SELECT p.id, p.published_at, p.r->>'campaign_message' AS message, p.content_type
      FROM recent p WHERE COALESCE(p.r->>'campaign_message','') <> '' ORDER BY p.published_at DESC NULLS LAST LIMIT 15
  ) t
),
unknown_projects AS (
  SELECT jsonb_agg(jsonb_build_object('name', name, 'posts', n) ORDER BY n DESC) AS j FROM (
    SELECT btrim(x) AS name, count(*) n FROM posts p, jsonb_array_elements_text(COALESCE(p.r->'mentioned_projects','[]'::jsonb)) x
     WHERE btrim(x) <> '' GROUP BY 1 ORDER BY 2 DESC LIMIT 20
  ) t
),
visual AS (
  SELECT jsonb_agg(jsonb_build_object('tag', tag, 'shots', n) ORDER BY n DESC) AS j FROM (
    SELECT t AS tag, count(*) n
      FROM public.mkt_cv_shots s JOIN public.mkt_cv_videos v ON v.id = s.video_id, unnest(s.tags) t
     WHERE v.organization_id = p_org AND v.owner = 'competitor'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 20
  ) t
)
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM org) THEN NULL ELSE jsonb_build_object(
  'organization', (SELECT jsonb_build_object('id', id, 'name_ar', name_ar, 'name_en', name_en, 'org_type', org_type,
                    'developer_record_id', developer_record_id, 'website', website, 'hq_city', hq_city, 'status', status) FROM org),
  'totals', jsonb_build_object(
     'posts', (SELECT count(*) FROM posts), 'posts_12m', (SELECT count(*) FROM recent),
     'posts_30d', (SELECT count(*) FROM posts WHERE published_at > now() - interval '30 days'),
     'first_post_at', (SELECT min(published_at) FROM posts), 'last_post_at', (SELECT max(published_at) FROM posts),
     'avg_views_12m', (SELECT round(avg(views) FILTER (WHERE views > 0)) FROM recent),
     'avg_likes_12m', (SELECT round(avg(likes) FILTER (WHERE likes > 0)) FROM recent)),
  'accounts', COALESCE((SELECT j FROM accounts), '[]'::jsonb),
  'weeks', COALESCE((SELECT j FROM weeks), '[]'::jsonb),
  'months', COALESCE((SELECT j FROM months), '[]'::jsonb),
  'top_posts', COALESCE((SELECT j FROM top_posts), '[]'::jsonb),
  'mix', (SELECT j FROM mix),
  'projects', COALESCE((SELECT j FROM projects), '[]'::jsonb),
  'offers', COALESCE((SELECT j FROM offers), '[]'::jsonb),
  'messages', COALESCE((SELECT j FROM messages), '[]'::jsonb),
  'unknown_projects', COALESCE((SELECT j FROM unknown_projects), '[]'::jsonb),
  'visual_style', COALESCE((SELECT j FROM visual), '[]'::jsonb)
) END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_company_profile"(p_org uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_company_profile"(p_org uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_company_roster()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with post as (
  select p.id, p.organization_id as org, p.social_account_id, p.platform, p.post_type, p.published_at,
         e.result, e.primary_project_id,
         coalesce((p.engagement->>'likes')::numeric, 0) as likes,
         coalesce((p.engagement->>'views')::numeric, (p.engagement->>'play_count')::numeric, 0) as views
    from mkt_content_posts p
    left join mkt_content_enrichment e on e.content_post_id = p.id and e.status = 'done'
),
acct_posts as (
  select social_account_id, count(*) as posts, max(published_at) as last_post
    from mkt_content_posts group by social_account_id
),
agg as (
  select org,
         count(*) as posts,
         count(*) filter (where published_at > now() - interval '90 days') as posts_90d,
         count(*) filter (where published_at > now() - interval '30 days') as posts_30d,
         max(published_at) as last_post,
         count(*) filter (where post_type = 'image') as fmt_image,
         count(*) filter (where post_type = 'carousel') as fmt_carousel,
         count(*) filter (where post_type in ('video','reel','short')) as fmt_video,
         count(*) filter (where result->>'content_type' = 'brand') as pur_brand,
         count(*) filter (where result->>'content_type' = 'project_launch') as pur_launch,
         count(*) filter (where result->>'content_type' = 'offer') as pur_offer,
         count(*) filter (where result->>'content_type' = 'teaser') as pur_teaser,
         count(*) filter (where result->>'content_type' = 'walkthrough') as pur_walkthrough,
         count(*) filter (where result->>'content_type' = 'event') as pur_event,
         count(*) filter (where result->>'content_type' = 'testimonial') as pur_testimonial,
         count(*) filter (where nullif(result->>'offer','') is not null and result->>'offer' <> 'null') as offer_posts,
         round(avg(likes) filter (where likes > 0))::int as avg_likes,
         round(avg(views) filter (where views > 0))::int as avg_views
    from post group by org
),
proj as (
  select org, jsonb_agg(jsonb_build_object('name', name, 'posts', n, 'role', role) order by n desc, name) as top_projects
    from (select org, name, sum(n)::int as n, max(role) as role
            from (select p.org, coalesce(r.data->>'project_name','—') as name, count(*) as n, null::text as role
                    from post p join records r on r.id = p.primary_project_id
                   where p.primary_project_id is not null group by p.org, 2
                  union all
                  select l.organization_id, coalesce(r.data->>'project_name','—'), 0,
                         case when l.relationship_type = 'developer' then 'developer' else 'marketer' end
                    from mkt_project_organizations l join records r on r.id = l.project_id
                   where l.is_active and l.relationship_type in ('developer','authorized_marketer')) u
           group by org, name) t
   group by org
),
dist as (
  select org, jsonb_agg(jsonb_build_object('name', name, 'posts', n) order by n desc) as top_districts
    from (select p.org, mkt_district_norm(p.result->>'district') as name, count(*) as n,
                 row_number() over (partition by p.org order by count(*) desc) as rn
            from post p
           where mkt_district_norm(p.result->>'district') is not null group by p.org, 2) t
   where rn <= 4 group by org
),
latest_offer as (
  select distinct on (org) org, btrim(result->>'offer') as offer_text, published_at as offer_at
    from post
   where nullif(btrim(result->>'offer'),'') is not null and result->>'offer' <> 'null'
   order by org, published_at desc nulls last
)
select jsonb_build_object(
  'companies', coalesce(jsonb_agg(to_jsonb(row) order by row.posts_90d desc, row.posts desc nulls last), '[]'::jsonb)
) from (
  select o.id, o.name_ar as name, o.name_en, o.org_type, o.website,
    (select count(*) from mkt_observed_facts f where f.organization_id = o.id) as facts,
    (select count(*) from mkt_social_accounts sa where sa.organization_id = o.id and sa.is_active) as accounts,
    coalesce(a.posts,0) as posts, coalesce(a.posts_90d,0) as posts_90d, coalesce(a.posts_30d,0) as posts_30d,
    a.last_post,
    (select coalesce(sum(sa.followers),0) from mkt_social_accounts sa where sa.organization_id=o.id and sa.is_active) as followers,
    (select max(sa.last_incremental_at) from mkt_social_accounts sa where sa.organization_id=o.id) as last_pull,
    case when coalesce(a.posts_90d,0) > 0 then round(a.posts_90d / 12.85, 1) end as posts_per_week,
    jsonb_build_object('image', coalesce(a.fmt_image,0), 'carousel', coalesce(a.fmt_carousel,0), 'video', coalesce(a.fmt_video,0)) as formats,
    jsonb_build_object('brand', coalesce(a.pur_brand,0), 'project_launch', coalesce(a.pur_launch,0), 'offer', coalesce(a.pur_offer,0),
      'teaser', coalesce(a.pur_teaser,0), 'walkthrough', coalesce(a.pur_walkthrough,0), 'event', coalesce(a.pur_event,0),
      'testimonial', coalesce(a.pur_testimonial,0)) as purposes,
    coalesce(a.offer_posts,0) as offer_posts, lo.offer_text, lo.offer_at, a.avg_likes, a.avg_views,
    coalesce(pr.top_projects,'[]'::jsonb) as top_projects,
    coalesce(di.top_districts,'[]'::jsonb) as top_districts,
    (select coalesce(jsonb_agg(jsonb_build_object(
         'platform', sa.platform, 'handle', sa.handle, 'followers', sa.followers,
         'enabled', sa.collection_enabled, 'last_pull', sa.last_incremental_at,
         'cadence', sa.cadence->>'incremental',
         'posts', (select ap.posts from acct_posts ap where ap.social_account_id = sa.id),
         'last_post', (select ap.last_post from acct_posts ap where ap.social_account_id = sa.id)
       ) order by sa.platform), '[]'::jsonb)
       from mkt_social_accounts sa where sa.organization_id = o.id and sa.is_active) as account_list
  from mkt_organizations o
  left join agg a on a.org = o.id
  left join proj pr on pr.org = o.id
  left join dist di on di.org = o.id
  left join latest_offer lo on lo.org = o.id
  where exists (select 1 from mkt_social_accounts sa where sa.organization_id = o.id and sa.is_active)
) row;
$function$;
REVOKE ALL ON FUNCTION public."mkt_company_roster"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_company_roster"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_compute_share_of_voice(p_from date, p_to date, p_scope_type text DEFAULT 'market'::text, p_scope_key text DEFAULT ''::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_rows integer;
BEGIN
  WITH posts AS (
    SELECT cp.organization_id, cp.id,
           coalesce((cp.engagement->>'likes')::bigint,0)
         + coalesce((cp.engagement->>'comments')::bigint,0)
         + coalesce((cp.engagement->>'shares')::bigint,0)
         + coalesce((cp.engagement->>'views')::bigint,0) AS eng
    FROM mkt_content_posts cp
    WHERE cp.published_at >= p_from AND cp.published_at < (p_to + 1)
      AND cp.organization_id IS NOT NULL
      AND (p_scope_type = 'market' OR EXISTS (
            SELECT 1 FROM mkt_observed_facts f
            WHERE f.content_post_id = cp.id
              AND f.fact_type = CASE p_scope_type WHEN 'district' THEN 'district' ELSE 'city' END
              AND f.normalized_key = mkt_fact_norm_key(
                    CASE p_scope_type WHEN 'district' THEN 'district' ELSE 'city' END, p_scope_key)))
  ),
  ads AS (
    SELECT pa.organization_id, pa.id FROM mkt_paid_ads pa
    WHERE coalesce(pa.platform_started_at, pa.first_seen_at) >= p_from
      AND coalesce(pa.platform_started_at, pa.first_seen_at) < (p_to + 1)
      AND pa.organization_id IS NOT NULL
      AND p_scope_type = 'market'
  ),
  agg AS (
    SELECT o.id AS organization_id,
           coalesce(pc.c, 0) AS post_count,
           coalesce(ac.c, 0) AS ad_count,
           coalesce(pc.e, 0) AS engagement_total
    FROM mkt_organizations o
    LEFT JOIN (SELECT organization_id, count(*) c, sum(eng) e FROM posts GROUP BY 1) pc
           ON pc.organization_id = o.id
    LEFT JOIN (SELECT organization_id, count(*) c FROM ads GROUP BY 1) ac
           ON ac.organization_id = o.id
    WHERE coalesce(pc.c,0) + coalesce(ac.c,0) > 0
  ),
  tot AS (SELECT sum(post_count + ad_count)::numeric AS total_n FROM agg)
  INSERT INTO mkt_share_of_voice
    (period_start, period_end, scope_type, scope_key, organization_id,
     post_count, ad_count, engagement_total, share_pct, computed_at)
  SELECT p_from, p_to, p_scope_type, coalesce(p_scope_key,''), organization_id,
         post_count, ad_count, engagement_total,
         round(100 * (post_count + ad_count) / nullif((SELECT total_n FROM tot),0), 2),
         now()
  FROM agg
  ON CONFLICT (period_start, period_end, scope_type, scope_key, organization_id)
  DO UPDATE SET post_count=EXCLUDED.post_count, ad_count=EXCLUDED.ad_count,
                engagement_total=EXCLUDED.engagement_total,
                share_pct=EXCLUDED.share_pct, computed_at=now();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_compute_share_of_voice"(p_from date, p_to date, p_scope_type text, p_scope_key text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_compute_share_of_voice"(p_from date, p_to date, p_scope_type text, p_scope_key text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_bulk_assign(p_ids uuid[], p_owner_user_id uuid, p_also_deliverables boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE v_items int; v_dels int := 0;
BEGIN
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'no content items given' USING ERRCODE='no_data_found';
  END IF;

  UPDATE public.mkt_content_items
     SET owner_user_id = p_owner_user_id, updated_at = now()
   WHERE id = ANY(p_ids);
  GET DIAGNOSTICS v_items = ROW_COUNT;

  IF p_also_deliverables THEN
    UPDATE public.mkt_content_deliverables
       SET owner_user_id = p_owner_user_id, updated_at = now()
     WHERE content_item_id = ANY(p_ids) AND archived_at IS NULL;
    GET DIAGNOSTICS v_dels = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'requested', array_length(p_ids, 1),
    'items_updated', v_items,
    'deliverables_updated', v_dels,
    'refused', array_length(p_ids, 1) - v_items);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_bulk_assign"(p_ids uuid[], p_owner_user_id uuid, p_also_deliverables boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_content_duplicate(p_source_id uuid, p_title text DEFAULT NULL::text, p_reuse_kind text DEFAULT 'refresh'::text, p_copy_artifacts boolean DEFAULT false, p_actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  src record; v_new uuid; d record; v_del uuid; v_tasks int := 0; n int;
  v_dels int := 0; v_arts int := 0; a record;
BEGIN
  SELECT * INTO src FROM public.mkt_content_items WHERE id = p_source_id;
  IF src IS NULL THEN
    RAISE EXCEPTION 'content item not found' USING ERRCODE='no_data_found';
  END IF;

  INSERT INTO public.mkt_content_items (
    title, content_type, status, priority, purpose, project_id, campaign_id,
    owner_user_id, language, target_audience, content_pillar,
    hook, main_idea, cta, reference_links, production_notes,
    organic_or_paid, funnel_stage, content_angle, offer_message, cta_destination,
    plan_id, primary_goal_id, primary_pillar_id, strategic_purpose,
    origin_kind, origin_program_id, origin_campaign_id,
    strategy_version_id, scope_kind, scope_note,
    audience_insight, core_promise, evidence, desired_action,
    mandatory_info, prohibited_claims, always_on_reason,
    parent_content_item_id, reuse_kind,
    created_by_user_id
  ) VALUES (
    COALESCE(NULLIF(btrim(p_title), ''), src.title || ' — نسخة'),
    src.content_type, 'idea', src.priority, src.purpose, src.project_id, src.campaign_id,
    src.owner_user_id, src.language, src.target_audience, src.content_pillar,
    src.hook, src.main_idea, src.cta, src.reference_links, src.production_notes,
    src.organic_or_paid, src.funnel_stage, src.content_angle, src.offer_message, src.cta_destination,
    src.plan_id, src.primary_goal_id, src.primary_pillar_id, src.strategic_purpose,
    src.origin_kind, src.origin_program_id, src.origin_campaign_id,
    src.strategy_version_id, src.scope_kind, src.scope_note,
    src.audience_insight, src.core_promise, src.evidence, src.desired_action,
    src.mandatory_info, src.prohibited_claims, src.always_on_reason,
    p_source_id, COALESCE(p_reuse_kind, 'refresh'),
    p_actor
  ) RETURNING id INTO v_new;

  FOR d IN SELECT * FROM public.mkt_content_deliverables
            WHERE content_item_id = p_source_id AND archived_at IS NULL
            ORDER BY deliverable_number
  LOOP
    INSERT INTO public.mkt_content_deliverables (
      content_item_id, label, platform, social_account_id, distribution, format,
      language, aspect_ratio, target_seconds, owner_user_id,
      primary_kpi, kpi_unit, kpi_target, workflow_template_key,
      cta_destination, destination_url, notes,
      needs_classification, created_by_user_id
    ) VALUES (
      v_new, d.label, d.platform, d.social_account_id, d.distribution, d.format,
      d.language, d.aspect_ratio, d.target_seconds, d.owner_user_id,
      d.primary_kpi, d.kpi_unit, d.kpi_target, d.workflow_template_key,
      d.cta_destination, d.destination_url, d.notes,
      (d.platform IS NULL), p_actor
    ) RETURNING id INTO v_del;
    v_dels := v_dels + 1;

    BEGIN
      v_tasks := v_tasks + public.mkt_generate_deliverable_tasks(v_del, false);
    EXCEPTION WHEN no_data_found THEN
      RAISE NOTICE 'deliverable % (%): no workflow template, no tasks generated', v_del, d.format;
    END;

    IF p_copy_artifacts THEN
      FOR a IN
        SELECT * FROM public.mkt_content_versions
         WHERE deliverable_id = d.id AND approval_state = 'approved'
           AND payload ? 'text' AND btrim(COALESCE(payload->>'text','')) <> ''
      LOOP
        INSERT INTO public.mkt_content_versions (
          content_item_id, deliverable_id, version_type, payload,
          change_summary, owner_user_id, parent_version_id, approval_state, created_by_user_id
        ) VALUES (
          v_new, v_del, a.version_type, a.payload,
          format('copied from %s v%s', src.content_number, a.version_number),
          p_actor, a.id, 'draft', p_actor
        );
        v_arts := v_arts + 1;
      END LOOP;
    END IF;
  END LOOP;

  INSERT INTO public.mkt_content_roles (content_item_id, user_id, role_key, is_reviewer,
                                        is_final_approver, note, created_by_user_id)
  SELECT v_new, r.user_id, r.role_key, r.is_reviewer, r.is_final_approver, r.note, p_actor
    FROM public.mkt_content_roles r
   WHERE r.content_item_id = p_source_id AND r.deliverable_id IS NULL
  ON CONFLICT DO NOTHING;

  INSERT INTO public.mkt_asset_links (asset_id, target_type, target_id, role, note, created_by_user_id)
  SELECT l.asset_id, 'content_item', v_new, l.role,
         format('linked from %s', src.content_number), p_actor
    FROM public.mkt_asset_links l
   WHERE l.target_type = 'content_item' AND l.target_id = p_source_id
     AND l.role IS DISTINCT FROM 'final'
  ON CONFLICT (asset_id, target_type, target_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;

  RETURN jsonb_build_object(
    'id', v_new,
    'content_number', (SELECT content_number FROM public.mkt_content_items WHERE id = v_new),
    'source_id', p_source_id,
    'source_number', src.content_number,
    'deliverables', v_dels,
    'tasks', v_tasks,
    'artifacts_copied', v_arts,
    'assets_linked', n);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_duplicate"(p_source_id uuid, p_title text, p_reuse_kind text, p_copy_artifacts boolean, p_actor uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_duplicate"(p_source_id uuid, p_title text, p_reuse_kind text, p_copy_artifacts boolean, p_actor uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_library(p_shelf text DEFAULT NULL::text, p_org uuid DEFAULT NULL::uuid, p_format text DEFAULT NULL::text, p_platform text DEFAULT NULL::text, p_has_offer boolean DEFAULT NULL::boolean, p_q text DEFAULT NULL::text, p_limit integer DEFAULT 40, p_offset integer DEFAULT 0, p_sort text DEFAULT 'recent'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH baseline AS MATERIALIZED (
  -- Computed ONCE. A plain join to the view let the planner re-run its median
  -- aggregate for every post: 3,838 posts took over 120 s on 2026-10-04.
  SELECT * FROM public.mkt_account_baseline_v
),
base AS (
  SELECT
    p.id, p.platform, p.post_type, p.caption, p.engagement, p.published_at,
    p.post_url, p.duration_ms, p.organization_id, p.social_account_id, p.repost_of,
    o.name_ar                                   AS org_name,
    o.developer_record_id                       AS developer_record_id,
    e.primary_project_id,
    e.attribution_locked_at,
    e.candidate_projects,
    e.result                                    AS r,
    (e.result->>'content_type')                 AS content_type
  FROM public.mkt_content_posts p
  JOIN public.mkt_organizations o        ON o.id = p.organization_id
  JOIN public.mkt_content_enrichment e   ON e.content_post_id = p.id AND e.status = 'done'
),
filt AS (
  SELECT * FROM base
  WHERE (p_org      IS NULL OR organization_id = p_org)
    -- a cross-post is shown once, on its original; filtering by platform shows each platform's copy
    AND (p_platform IS NOT NULL OR repost_of IS NULL)
    AND (p_format   IS NULL OR post_type = p_format)
    AND (p_platform IS NULL OR platform = p_platform)
    AND (p_has_offer IS NULL OR (p_has_offer = ((COALESCE(r->>'offer','') <> '') OR content_type = 'offer')))
    AND (p_q IS NULL OR p_q = '' OR (
          caption               ILIKE '%'||p_q||'%'
       OR (r->>'campaign_message') ILIKE '%'||p_q||'%'
       OR (r->>'objective')        ILIKE '%'||p_q||'%'
    ))
),
shelved AS (
  SELECT f.*,
         public.try_numeric(f.engagement->>'views') AS v_views,
         public.try_numeric(f.engagement->>'likes') AS v_likes,
         b.median_views, b.median_likes,
         CASE WHEN public.try_numeric(f.engagement->>'views') > 0 AND b.median_views >= 50
                THEN public.try_numeric(f.engagement->>'views') / b.median_views
              WHEN public.try_numeric(f.engagement->>'likes') > 0 AND b.median_likes >= 5
                THEN public.try_numeric(f.engagement->>'likes') / b.median_likes END AS vs_usual
    FROM filt f
    LEFT JOIN baseline b ON b.social_account_id = f.social_account_id
   WHERE (p_shelf IS NULL OR f.content_type = p_shelf)
),
page AS (
  SELECT jsonb_agg(to_jsonb(x)) AS rows FROM (
    SELECT
      s.id, s.org_name, s.organization_id, s.developer_record_id, s.platform,
      s.primary_project_id::text                      AS project_record_id,
      (s.attribution_locked_at IS NOT NULL)           AS attribution_locked,
      (SELECT c->>'strength' FROM jsonb_array_elements(s.candidate_projects) c
        WHERE c->>'projectId' = s.primary_project_id::text LIMIT 1) AS attribution_strength,
      COALESCE(s.r->'mentioned_projects', '[]'::jsonb) AS unknown_projects,
      COALESCE((s.r->>'is_general_branding')::boolean, false) AS is_general_branding,
      (SELECT count(*) FROM public.mkt_content_media m WHERE m.content_post_id = s.id AND m.file_id IS NOT NULL) AS files_registered,
      s.post_type                                     AS format,
      s.content_type                                  AS shelf,
      COALESCE(NULLIF(s.r->>'campaign_message',''), LEFT(s.caption, 180)) AS summary,
      LEFT(s.caption, 500)                            AS caption,
      (s.r->'selling_points')                         AS selling_points,
      (s.r->'unit_types')                             AS unit_types,
      (s.r->'amenities')                              AS amenities,
      (s.r->'ctas')                                   AS ctas,
      NULLIF(s.r->>'offer','')                        AS offer,
      NULLIF(s.r->>'price','')                        AS price,
      NULLIF(s.r->>'payment_plan','')                 AS payment_plan,
      NULLIF(s.r->>'district','')                     AS district,
      s.engagement, s.published_at, s.post_url,
      (s.duration_ms IS NOT NULL AND s.duration_ms > 0) AS is_video,
      EXISTS (SELECT 1 FROM public.mkt_transcripts t
               WHERE t.content_post_id = s.id AND t.status = 'done') AS has_transcript,
      (SELECT COALESCE(ur.data->>'project_name', ur.data->>'name', ur.data->>'title')
         FROM public.unified_records ur
        WHERE ur.id = s.primary_project_id)          AS project_name,
      (SELECT m.stored_url FROM public.mkt_content_media m
         WHERE m.content_post_id = s.id AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
         ORDER BY (m.media_kind = 'thumbnail') DESC, (m.media_kind = 'image') DESC, m.created_at
         LIMIT 1)                                     AS thumb_url,
      (SELECT jsonb_agg(jsonb_build_object('kind', m.media_kind, 'url', m.stored_url) ORDER BY m.created_at)
         FROM public.mkt_content_media m
        WHERE m.content_post_id = s.id AND m.download_status = 'stored'
          AND m.stored_url IS NOT NULL
          AND m.media_kind IN ('image', 'video')) AS media,
      -- performance (2026-10-04)
      s.v_views AS views, s.v_likes AS likes,
      public.try_numeric(s.engagement->>'comments') AS comments,
      public.try_numeric(s.engagement->>'shares')   AS shares,
      public.try_numeric(s.engagement->>'saves')    AS saves,
      public.mkt_post_age_reading(s.id, s.published_at, 7)  AS at_7d,
      public.mkt_post_age_reading(s.id, s.published_at, 30) AS at_30d,
      round(s.median_views) AS usual_views, round(s.median_likes) AS usual_likes,
      round(s.vs_usual, 1)  AS vs_usual,
      -- A guess, labelled as one in the UI: views far above the account's usual
      -- with almost no likes is the shape of a paid ad (measured: YouTube videos
      -- at 1.6-5.8 M views with 1-24 likes on channels that usually get 119-509).
      (s.v_views >= 20 * s.median_views AND s.median_views >= 50
        AND COALESCE(s.v_likes, 0) < 0.002 * s.v_views)  AS likely_paid,
      (SELECT sa.handle FROM public.mkt_social_accounts sa WHERE sa.id = s.social_account_id) AS account_handle,
      -- one library (2026-10-04): the post's stored video and its shot status,
      -- so a video entry can open its shots in place
      vm.id AS video_media_id,
      (SELECT v.status FROM public.mkt_cv_videos v WHERE v.content_media_id = vm.id) AS shots_status,
      (SELECT v.shot_count FROM public.mkt_cv_videos v WHERE v.content_media_id = vm.id) AS shot_count,
      -- the same post on other platforms (2026-10-04_07), with that copy's own numbers
      (SELECT jsonb_agg(jsonb_build_object('id', c.id, 'platform', c.platform, 'url', c.post_url,
                 'views', public.try_numeric(c.engagement->>'views'), 'likes', public.try_numeric(c.engagement->>'likes'))
                 ORDER BY c.platform)
         FROM public.mkt_content_posts c WHERE c.repost_of = s.id) AS also_on
    FROM shelved s
    LEFT JOIN LATERAL (SELECT m.id FROM public.mkt_content_media m
                        WHERE m.content_post_id = s.id AND m.media_kind = 'video' AND m.download_status = 'stored'
                        ORDER BY m.carousel_index LIMIT 1) vm ON true
    ORDER BY
      CASE WHEN p_sort = 'views'    THEN s.v_views  END DESC NULLS LAST,
      CASE WHEN p_sort = 'likes'    THEN s.v_likes  END DESC NULLS LAST,
      CASE WHEN p_sort = 'vs_usual' THEN s.vs_usual END DESC NULLS LAST,
      s.published_at DESC NULLS LAST, s.id
    LIMIT GREATEST(p_limit, 0) OFFSET GREATEST(p_offset, 0)
  ) x
),
shelves AS (
  SELECT jsonb_object_agg(content_type, c) AS obj FROM (
    SELECT COALESCE(content_type, 'unknown') AS content_type, count(*) AS c
    FROM filt GROUP BY 1
  ) f
)
SELECT jsonb_build_object(
  'total',   (SELECT count(*) FROM shelved),
  'shelves', COALESCE((SELECT obj FROM shelves), '{}'::jsonb),
  'rows',    COALESCE((SELECT rows FROM page), '[]'::jsonb)
);
$function$;
REVOKE ALL ON FUNCTION public."mkt_content_library"(p_shelf text, p_org uuid, p_format text, p_platform text, p_has_offer boolean, p_q text, p_limit integer, p_offset integer, p_sort text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_library"(p_shelf text, p_org uuid, p_format text, p_platform text, p_has_offer boolean, p_q text, p_limit integer, p_offset integer, p_sort text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_media_upsert(p_post uuid, p_carousel_index integer, p_kind text, p_original_url text, p_bucket text, p_path text, p_url text, p_mime text, p_bytes bigint, p_width integer, p_height integer, p_duration_ms integer, p_checksum text, p_phash text, p_status text, p_failure text)
 RETURNS TABLE(id uuid, was_inserted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_ins boolean := false;
BEGIN
  INSERT INTO public.mkt_content_media(content_post_id,carousel_index,media_kind,original_url,stored_bucket,stored_path,stored_url,mime_type,bytes,width,height,duration_ms,checksum_sha256,phash,download_status,failure_reason,last_verified_at)
  VALUES (p_post,COALESCE(p_carousel_index,0),p_kind,p_original_url,p_bucket,p_path,p_url,p_mime,p_bytes,p_width,p_height,p_duration_ms,p_checksum,p_phash,COALESCE(p_status,'pending'),p_failure, CASE WHEN p_status='stored' THEN now() END)
  ON CONFLICT (content_post_id,carousel_index,media_kind) DO UPDATE SET
    original_url=COALESCE(EXCLUDED.original_url, mkt_content_media.original_url),
    stored_bucket=COALESCE(EXCLUDED.stored_bucket, mkt_content_media.stored_bucket),
    stored_path=COALESCE(EXCLUDED.stored_path, mkt_content_media.stored_path),
    stored_url=COALESCE(EXCLUDED.stored_url, mkt_content_media.stored_url),
    mime_type=COALESCE(EXCLUDED.mime_type, mkt_content_media.mime_type),
    bytes=COALESCE(EXCLUDED.bytes, mkt_content_media.bytes),
    width=COALESCE(EXCLUDED.width, mkt_content_media.width),
    height=COALESCE(EXCLUDED.height, mkt_content_media.height),
    duration_ms=COALESCE(EXCLUDED.duration_ms, mkt_content_media.duration_ms),
    checksum_sha256=COALESCE(EXCLUDED.checksum_sha256, mkt_content_media.checksum_sha256),
    phash=COALESCE(EXCLUDED.phash, mkt_content_media.phash),
    download_status=EXCLUDED.download_status,
    failure_reason=EXCLUDED.failure_reason,
    last_verified_at=CASE WHEN EXCLUDED.download_status='stored' THEN now() ELSE mkt_content_media.last_verified_at END,
    updated_at=now()
  RETURNING mkt_content_media.id, (xmax = 0) INTO v_id, v_ins;
  RETURN QUERY SELECT v_id, v_ins;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_media_upsert"(p_post uuid, p_carousel_index integer, p_kind text, p_original_url text, p_bucket text, p_path text, p_url text, p_mime text, p_bytes bigint, p_width integer, p_height integer, p_duration_ms integer, p_checksum text, p_phash text, p_status text, p_failure text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_media_upsert"(p_post uuid, p_carousel_index integer, p_kind text, p_original_url text, p_bucket text, p_path text, p_url text, p_mime text, p_bytes bigint, p_width integer, p_height integer, p_duration_ms integer, p_checksum text, p_phash text, p_status text, p_failure text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_missing_context(p_content_item_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; missing text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO c FROM public.mkt_content_items WHERE id = p_content_item_id;
  IF c IS NULL THEN RETURN ARRAY['content item not found']; END IF;

  IF c.strategic_purpose IS NULL OR btrim(c.strategic_purpose) = '' THEN
    missing := array_append(missing, 'strategic_purpose'); END IF;
  IF c.plan_id IS NULL           THEN missing := array_append(missing, 'plan'); END IF;
  IF c.primary_goal_id IS NULL   THEN missing := array_append(missing, 'primary_goal'); END IF;
  IF c.origin_kind IS NULL       THEN missing := array_append(missing, 'origin'); END IF;
  IF c.primary_pillar_id IS NULL THEN missing := array_append(missing, 'primary_pillar'); END IF;
  IF c.target_audience IS NULL OR btrim(c.target_audience) = '' THEN
    missing := array_append(missing, 'audience'); END IF;
  IF c.cta_destination IS NULL AND (c.cta IS NULL OR btrim(c.cta) = '') THEN
    missing := array_append(missing, 'intended_result_or_cta'); END IF;

  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_missing_context"(p_content_item_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_missing_context"(p_content_item_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_missing_requirements(p_item_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c record; missing text[] := ARRAY[]::text[]; v_sv_status text;
BEGIN
  SELECT * INTO c FROM public.mkt_content_items WHERE id = p_item_id;
  IF c IS NULL THEN RETURN ARRAY['not_found']; END IF;

  IF c.scope_kind IS NULL                                THEN missing := array_append(missing,'scope'); END IF;
  IF c.owner_user_id IS NULL                             THEN missing := array_append(missing,'owner'); END IF;

  IF c.strategy_version_id IS NULL THEN
    missing := array_append(missing,'strategy_version');
  ELSE
    SELECT status INTO v_sv_status FROM public.mkt_strategy_versions WHERE id = c.strategy_version_id;
    IF v_sv_status NOT IN ('approved','superseded') THEN
      missing := array_append(missing,'approved_strategy_version');
    END IF;
  END IF;
  IF c.plan_id IS NULL                                   THEN missing := array_append(missing,'plan'); END IF;

  IF c.primary_goal_id IS NULL
     AND (c.always_on_reason IS NULL OR btrim(c.always_on_reason) = '') THEN
    missing := array_append(missing,'goal_or_always_on_reason');
  END IF;

  IF c.target_audience IS NULL OR btrim(c.target_audience) = ''
                                                         THEN missing := array_append(missing,'audience'); END IF;
  IF COALESCE(NULLIF(btrim(c.core_promise),''), NULLIF(btrim(c.main_idea),'')) IS NULL
                                                         THEN missing := array_append(missing,'message'); END IF;
  IF COALESCE(NULLIF(btrim(c.desired_action),''), NULLIF(btrim(c.cta),'')) IS NULL
                                                         THEN missing := array_append(missing,'desired_action'); END IF;

  IF NOT EXISTS (SELECT 1 FROM public.mkt_content_deliverables
                  WHERE content_item_id = p_item_id AND archived_at IS NULL) THEN
    missing := array_append(missing,'at_least_one_deliverable');
  END IF;

  RETURN missing;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_missing_requirements"(p_item_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_missing_requirements"(p_item_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_next_statuses(p_from text)
 RETURNS text[]
 LANGUAGE sql
 STABLE
AS $function$
  SELECT COALESCE(array_agg(s ORDER BY ord), ARRAY[]::text[])
  FROM unnest(ARRAY[
    'idea','brief','writing','awaiting_script_approval','approved_for_production',
    'raw_assets_required','recording','designing','editing','internal_review',
    'revision_requested','awaiting_final_approval','approved','ready_to_publish',
    'scheduled','published','cancelled','archived'
  ]) WITH ORDINALITY AS t(s, ord)
  WHERE s <> p_from
    AND public.mkt_content_status_allowed(p_from, s);
$function$;
REVOKE ALL ON FUNCTION public."mkt_content_next_statuses"(p_from text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_content_org_attribute(p_post uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_org uuid;
BEGIN
  SELECT organization_id INTO v_org FROM public.mkt_content_posts WHERE id = p_post;
  IF v_org IS NULL THEN RETURN; END IF;
  PERFORM public.mkt_attribution_upsert(
            p_post, l.project_id,
            CASE WHEN l.relationship_type = 'developer' THEN 'developer_account' ELSE 'marketer_assignment' END,
            0.40,
            jsonb_build_object('source','org_level','relationship', l.relationship_type),
            '{}'::text[], false)
  FROM public.mkt_project_organizations l
  WHERE l.organization_id = v_org
    AND l.is_active
    AND l.relationship_type IN ('developer','authorized_marketer')
    AND l.project_id IN (
      SELECT (data->>'project')::uuid FROM public.unified_records
      WHERE model_id='6609286a-f95a-45db-94e6-48cfa915ccbd' AND data->>'project' ~ '^[0-9a-fA-F-]{36}$'
    );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_org_attribute"(p_post uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_org_attribute"(p_post uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_org_attribute_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.mkt_content_org_attribute(NEW.id);
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_org_attribute_trg"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_org_attribute_trg"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_post_upsert(p_platform text, p_external_id text, p_provider text, p_social_account_id uuid DEFAULT NULL::uuid, p_organization_id uuid DEFAULT NULL::uuid, p_post_url text DEFAULT NULL::text, p_canonical_url text DEFAULT NULL::text, p_post_type text DEFAULT NULL::text, p_caption text DEFAULT NULL::text, p_lang text DEFAULT NULL::text, p_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_media_refs jsonb DEFAULT '[]'::jsonb, p_thumbnail_ref text DEFAULT NULL::text, p_duration_ms integer DEFAULT NULL::integer, p_hashtags text[] DEFAULT '{}'::text[], p_mentions text[] DEFAULT '{}'::text[], p_engagement jsonb DEFAULT '{}'::jsonb, p_content_hash text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, was_inserted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_existing uuid;
BEGIN
  SELECT cp.id INTO v_existing FROM public.mkt_content_posts cp
   WHERE cp.platform = p_platform AND cp.external_id = p_external_id;

  IF v_existing IS NULL THEN
    INSERT INTO public.mkt_content_posts (
      platform, external_id, social_account_id, organization_id, post_url, canonical_url,
      post_type, caption, lang, published_at, media_refs, thumbnail_ref, duration_ms,
      hashtags, mentions, engagement, content_hash, providers, first_provider,
      first_seen_at, last_seen_at)
    VALUES (
      p_platform, p_external_id, p_social_account_id, p_organization_id, p_post_url, p_canonical_url,
      p_post_type, p_caption, p_lang, p_published_at, COALESCE(p_media_refs,'[]'::jsonb), p_thumbnail_ref,
      p_duration_ms, COALESCE(p_hashtags,'{}'), COALESCE(p_mentions,'{}'),
      COALESCE(p_engagement,'{}'::jsonb), p_content_hash, ARRAY[p_provider], p_provider,
      now(), now())
    RETURNING mkt_content_posts.id INTO v_id;
    RETURN QUERY SELECT v_id, true;
  ELSE
    UPDATE public.mkt_content_posts cp SET
      providers        = (SELECT array_agg(DISTINCT x) FROM unnest(cp.providers || ARRAY[p_provider]) x),
      social_account_id = COALESCE(p_social_account_id, cp.social_account_id),
      organization_id   = COALESCE(p_organization_id, cp.organization_id),
      post_url          = COALESCE(p_post_url, cp.post_url),
      canonical_url     = COALESCE(p_canonical_url, cp.canonical_url),
      post_type         = COALESCE(p_post_type, cp.post_type),
      caption           = COALESCE(p_caption, cp.caption),
      published_at      = COALESCE(p_published_at, cp.published_at),
      media_refs        = CASE WHEN p_media_refs IS NULL OR p_media_refs='[]'::jsonb THEN cp.media_refs ELSE p_media_refs END,
      thumbnail_ref     = COALESCE(p_thumbnail_ref, cp.thumbnail_ref),
      duration_ms       = COALESCE(p_duration_ms, cp.duration_ms),
      hashtags          = CASE WHEN array_length(p_hashtags,1) IS NULL THEN cp.hashtags ELSE p_hashtags END,
      mentions          = CASE WHEN array_length(p_mentions,1) IS NULL THEN cp.mentions ELSE p_mentions END,
      engagement        = CASE WHEN p_engagement IS NULL OR p_engagement='{}'::jsonb THEN cp.engagement ELSE p_engagement END,
      content_hash      = COALESCE(p_content_hash, cp.content_hash),
      last_seen_at      = now()
    WHERE cp.id = v_existing;
    RETURN QUERY SELECT v_existing, false;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_post_upsert"(p_platform text, p_external_id text, p_provider text, p_social_account_id uuid, p_organization_id uuid, p_post_url text, p_canonical_url text, p_post_type text, p_caption text, p_lang text, p_published_at timestamp with time zone, p_media_refs jsonb, p_thumbnail_ref text, p_duration_ms integer, p_hashtags text[], p_mentions text[], p_engagement jsonb, p_content_hash text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_post_upsert"(p_platform text, p_external_id text, p_provider text, p_social_account_id uuid, p_organization_id uuid, p_post_url text, p_canonical_url text, p_post_type text, p_caption text, p_lang text, p_published_at timestamp with time zone, p_media_refs jsonb, p_thumbnail_ref text, p_duration_ms integer, p_hashtags text[], p_mentions text[], p_engagement jsonb, p_content_hash text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_posts_repost_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.mkt_relink_reposts(NEW.organization_id, public.mkt_repost_key(NEW.caption));
  IF TG_OP = 'UPDATE' AND (OLD.organization_id IS DISTINCT FROM NEW.organization_id
                           OR public.mkt_repost_key(OLD.caption) IS DISTINCT FROM public.mkt_repost_key(NEW.caption)) THEN
    PERFORM public.mkt_relink_reposts(OLD.organization_id, public.mkt_repost_key(OLD.caption));
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Linking is display bookkeeping; collection must never lose a post over it.
  -- Loud in the Postgres log, and the next write to the group relinks it.
  RAISE WARNING 'mkt_content_posts_repost_trg failed for post %: % (%)', NEW.id, SQLERRM, SQLSTATE;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_posts_repost_trg"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_posts_repost_trg"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_readiness()
 RETURNS TABLE(project_id text, project_name text, brochure_count integer, hero_count integer, total_units integer, units_with_plan integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ap AS (SELECT id FROM models WHERE name = 'all_projects'),
       u  AS (SELECT id FROM models WHERE name = 'units'),
       op AS (SELECT id FROM models WHERE name = 'our_projects'),
       ours AS (
         SELECT DISTINCT r.data->>'project' AS pid
         FROM records r JOIN op ON r.model_id = op.id
         WHERE coalesce(r.data->>'project', '') <> ''
       ),
       proj AS (
         SELECT r.id::text AS pid, r.data->>'project_name' AS name
         FROM records r JOIN ap ON r.model_id = ap.id
         WHERE r.id::text IN (SELECT pid FROM ours)
       ),
       broch AS (
         SELECT fl.record_id::text AS pid,
                count(DISTINCT f.id) FILTER (WHERE f.primary_category = 'brochure')   AS bc,
                count(DISTINCT f.id) FILTER (WHERE f.primary_category = 'hero_image') AS hc
         FROM file_links fl
         JOIN files f ON f.id = fl.file_id
         JOIN ap ON fl.model_id = ap.id
         GROUP BY fl.record_id::text
       ),
       un AS (
         SELECT r.data->>'project_id' AS pid,
                count(*) AS tu,
                count(*) FILTER (WHERE coalesce(r.data->>'unit_plan', '') <> '') AS wp
         FROM records r JOIN u ON r.model_id = u.id
         WHERE coalesce(r.data->>'project_id', '') <> ''
         GROUP BY r.data->>'project_id'
       )
  SELECT p.pid, p.name,
         coalesce(b.bc, 0)::int, coalesce(b.hc, 0)::int,
         coalesce(un.tu, 0)::int, coalesce(un.wp, 0)::int
  FROM proj p
  LEFT JOIN broch b ON b.pid = p.pid
  LEFT JOIN un    ON un.pid = p.pid
  ORDER BY p.name;
$function$;
REVOKE ALL ON FUNCTION public."mkt_content_readiness"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_readiness"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_rollup(p_content_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pubs int; v_published int; v_measured int;
  v_views numeric; v_eng numeric; v_clicks numeric;
  v_direct int; v_influenced int; v_unknown int; v_revenue numeric;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE status = 'published')
    INTO v_pubs, v_published
    FROM public.mkt_publications WHERE content_item_id = p_content_item_id;

  WITH latest AS (
    SELECT DISTINCT ON (s.publication_id) s.*
      FROM public.mkt_performance_snapshots s
      JOIN public.mkt_publications p ON p.id = s.publication_id
     WHERE p.content_item_id = p_content_item_id
       AND s.collection_status IN ('collected','partial')
     ORDER BY s.publication_id, s.captured_at DESC
  )
  SELECT count(*),
         sum(COALESCE((metrics->>'views')::numeric, (metrics->>'impressions')::numeric)),
         sum(COALESCE((metrics->>'likes')::numeric,0) + COALESCE((metrics->>'comments')::numeric,0)
           + COALESCE((metrics->>'shares')::numeric,0) + COALESCE((metrics->>'saves')::numeric,0)),
         sum((metrics->>'link_clicks')::numeric)
    INTO v_measured, v_views, v_eng, v_clicks
    FROM latest;

  SELECT count(DISTINCT client_id) FILTER (WHERE touch_type = 'last'
             OR attribution_type IN ('platform_lead_form','manual_confirmed')),
         count(DISTINCT client_id) FILTER (WHERE touch_type IN ('first','multi')
             AND NOT (attribution_type IN ('platform_lead_form','manual_confirmed'))),
         count(DISTINCT client_id) FILTER (WHERE touch_type = 'unknown'
             AND attribution_type NOT IN ('platform_lead_form','manual_confirmed')),
         sum(revenue)
    INTO v_direct, v_influenced, v_unknown, v_revenue
    FROM public.mkt_lead_attributions
   WHERE content_item_id = p_content_item_id;

  RETURN jsonb_build_object(
    'content_item_id',  p_content_item_id,
    'publications',     v_pubs,
    'published',        v_published,
    'coverage',         jsonb_build_object('measured', COALESCE(v_measured,0), 'total', v_pubs),
    'is_measurable',    COALESCE(v_measured,0) > 0,
    'views',            v_views,
    'engagement',       v_eng,
    'link_clicks',      v_clicks,
    'leads_direct',     COALESCE(v_direct,0),
    'leads_influenced', COALESCE(v_influenced,0),
    'leads_unknown',    COALESCE(v_unknown,0),
    'revenue',          v_revenue
  );
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_rollup"(p_content_item_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_rollup"(p_content_item_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_save_view(p_name text, p_filters jsonb, p_view_mode text DEFAULT 'pipeline'::text, p_is_shared boolean DEFAULT false, p_is_default boolean DEFAULT false)
 RETURNS mkt_content_saved_views
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE me uuid; out_row public.mkt_content_saved_views;
BEGIN
  me := public.wassell_app_user_id(auth.uid());
  IF me IS NULL THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_name IS NULL OR btrim(p_name) = '' THEN
    RAISE EXCEPTION 'a saved view needs a name' USING ERRCODE='invalid_parameter_value';
  END IF;

  INSERT INTO public.mkt_content_saved_views
    (name, owner_user_id, filters, view_mode, is_shared, is_default)
  VALUES
    (btrim(p_name), me, COALESCE(p_filters, '{}'::jsonb),
     COALESCE(p_view_mode, 'pipeline'), COALESCE(p_is_shared, false),
     COALESCE(p_is_default, false))
  ON CONFLICT (owner_user_id, lower(btrim(name))) DO UPDATE
    SET filters    = EXCLUDED.filters,
        view_mode  = EXCLUDED.view_mode,
        is_shared  = EXCLUDED.is_shared,
        is_default = EXCLUDED.is_default,
        updated_at = now()
  RETURNING * INTO out_row;

  RETURN out_row;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_save_view"(p_name text, p_filters jsonb, p_view_mode text, p_is_shared boolean, p_is_default boolean) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_content_set_status(p_post uuid, p_status text, p_media_count integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.mkt_content_posts
     SET processing_status=p_status,
         media_count=COALESCE(p_media_count, media_count),
         processed_at=CASE WHEN p_status IN ('processed','partial','failed') THEN now() ELSE processed_at END,
         updated_at=now()
   WHERE id=p_post;
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_set_status"(p_post uuid, p_status text, p_media_count integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_set_status"(p_post uuid, p_status text, p_media_count integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_state(p_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c record; missing text[]; v_next jsonb; v_blockers jsonb; v_del int; v_done int; v_total int;
  v_waiting int;
BEGIN
  SELECT * INTO c FROM public.mkt_content_items WHERE id = p_item_id;
  IF c IS NULL THEN RETURN NULL; END IF;

  missing := public.mkt_content_missing_requirements(p_item_id);

  SELECT count(*) INTO v_del FROM public.mkt_content_deliverables
   WHERE content_item_id = p_item_id AND archived_at IS NULL;

  SELECT count(*) FILTER (WHERE status IN ('completed','skipped')), count(*)
    INTO v_done, v_total
    FROM public.mkt_content_tasks
   WHERE content_item_id = p_item_id AND status <> 'cancelled';

  SELECT to_jsonb(t) INTO v_next FROM (
    SELECT tk.id, tk.title, tk.task_type, tk.deliverable_id, tk.assigned_user_id, tk.due_date
      FROM public.mkt_content_tasks tk
     WHERE tk.content_item_id = p_item_id
       AND tk.status IN ('not_started','in_progress','changes_requested')
     ORDER BY tk.sort_order, tk.created_at LIMIT 1) t;

  -- Reported separately as a count, so "9 steps queued behind it" is still
  -- visible without pretending each is its own problem.
  SELECT count(*) INTO v_waiting
    FROM public.mkt_content_tasks t
    JOIN public.mkt_content_tasks p ON p.id = t.depends_on_task_id
   WHERE t.content_item_id = p_item_id AND t.status = 'blocked'
     AND p.status NOT IN ('completed','skipped');

  SELECT coalesce(jsonb_agg(b), '[]'::jsonb) INTO v_blockers FROM (
    SELECT jsonb_build_object('kind','task_blocked','id', t.id,'label', t.title,
                              'reason', t.blocked_reason) AS b
      FROM public.mkt_content_tasks t
      LEFT JOIN public.mkt_content_tasks p ON p.id = t.depends_on_task_id
     WHERE t.content_item_id = p_item_id AND t.status = 'blocked'
       AND (t.depends_on_task_id IS NULL OR p.status IN ('completed','skipped'))
    UNION ALL
    SELECT jsonb_build_object('kind','stale_artifact','id',v.id,
                              'label', v.version_type, 'reason', v.stale_reason)
      FROM public.mkt_content_versions v
     WHERE v.content_item_id = p_item_id AND v.is_stale AND v.approval_state = 'approved'
  ) x;

  RETURN jsonb_build_object(
    'status', c.status,
    'missing', to_jsonb(missing),
    'is_activatable', array_length(missing,1) IS NULL,
    'deliverables', v_del,
    'tasks_done', v_done, 'tasks_total', v_total,
    'waiting_on_predecessor', v_waiting,
    'progress_pct', CASE WHEN v_total = 0 THEN NULL
                         ELSE round((v_done::numeric / v_total) * 100) END,
    'next_action', v_next,
    'blockers', v_blockers,
    'is_overdue', c.due_date IS NOT NULL AND c.due_date < current_date
                  AND c.status NOT IN ('published','cancelled','archived'));
END $function$;
REVOKE ALL ON FUNCTION public."mkt_content_state"(p_item_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_content_state"(p_item_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_content_status_allowed(p_from text, p_to text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT p_from = p_to OR p_to IN ('cancelled','archived') OR
    (p_from, p_to) IN (
      ('idea','brief'),
      ('brief','writing'),('brief','idea'),
      ('writing','awaiting_script_approval'),('writing','brief'),
      ('awaiting_script_approval','approved_for_production'),
      ('awaiting_script_approval','revision_requested'),('awaiting_script_approval','writing'),
      ('approved_for_production','raw_assets_required'),('approved_for_production','recording'),
      ('approved_for_production','designing'),('approved_for_production','editing'),
      ('raw_assets_required','recording'),('raw_assets_required','designing'),('raw_assets_required','editing'),
      ('recording','editing'),('recording','internal_review'),
      ('designing','internal_review'),
      ('editing','internal_review'),
      ('internal_review','revision_requested'),('internal_review','awaiting_final_approval'),
      ('revision_requested','writing'),('revision_requested','recording'),
      ('revision_requested','designing'),('revision_requested','editing'),('revision_requested','internal_review'),
      ('awaiting_final_approval','approved'),('awaiting_final_approval','revision_requested'),
      ('approved','ready_to_publish'),('approved','revision_requested'),
      ('ready_to_publish','scheduled'),('ready_to_publish','published'),('ready_to_publish','approved'),
      ('scheduled','published'),('scheduled','ready_to_publish'),
      ('cancelled','idea')
    );
$function$;
REVOKE ALL ON FUNCTION public."mkt_content_status_allowed"(p_from text, p_to text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_cost_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH runs AS (
    SELECT r.*, (r.provider_cost->>'usage_total_usd')::numeric AS usd, (r.provider_cost->>'dataset_items')::numeric AS items,
           j.kind AS kind, a.organization_id AS org_id
    FROM mkt_ingestion_runs r
    LEFT JOIN mkt_collection_jobs j ON j.ingestion_run_id = r.id
    LEFT JOIN mkt_social_accounts a ON a.id = r.source_account_id
  )
  SELECT jsonb_build_object(
    'today_usd',   (SELECT COALESCE(sum(usd),0) FROM runs WHERE started_at >= date_trunc('day', now())),
    'month_usd',   (SELECT COALESCE(sum(usd),0) FROM runs WHERE started_at >= date_trunc('month', now())),
    'total_usd',   (SELECT COALESCE(sum(usd),0) FROM runs),
    'runs_month',  (SELECT count(*) FROM runs WHERE started_at >= date_trunc('month', now()) AND status<>'running'),
    'items_month', (SELECT COALESCE(sum(items),0) FROM runs WHERE started_at >= date_trunc('month', now())),
    'avg_per_run', (SELECT CASE WHEN count(*) FILTER (WHERE status<>'running')>0 THEN round(sum(usd)/count(*) FILTER (WHERE status<>'running'),4) ELSE 0 END FROM runs WHERE started_at >= date_trunc('month', now())),
    'avg_per_item',(SELECT CASE WHEN COALESCE(sum(items),0)>0 THEN round(sum(usd)/sum(items),4) ELSE 0 END FROM runs WHERE started_at >= date_trunc('month', now())),
    'by_provider', (SELECT COALESCE(jsonb_object_agg(provider, o), '{}'::jsonb) FROM (SELECT provider, jsonb_build_object('usd', round(COALESCE(sum(usd),0),4), 'runs', count(*) FILTER (WHERE status<>'running'), 'items', COALESCE(sum(items),0)) o FROM runs WHERE started_at >= date_trunc('month', now()) GROUP BY provider) p),
    'by_kind',     (SELECT COALESCE(jsonb_object_agg(COALESCE(kind,'other'), o), '{}'::jsonb) FROM (SELECT kind, jsonb_build_object('usd', round(COALESCE(sum(usd),0),4), 'runs', count(*)) o FROM runs WHERE started_at >= date_trunc('month', now()) AND status<>'running' GROUP BY kind) k),
    'by_org',      (SELECT COALESCE(jsonb_agg(o), '[]'::jsonb) FROM (SELECT jsonb_build_object('organization_id', org_id, 'name', (SELECT COALESCE(name_ar,name_en) FROM mkt_organizations WHERE id=org_id), 'usd', round(COALESCE(sum(usd),0),4), 'runs', count(*)) o FROM runs WHERE started_at >= date_trunc('month', now()) AND org_id IS NOT NULL GROUP BY org_id ORDER BY sum(usd) DESC NULLS LAST) og),
    'spike', (SELECT CASE WHEN today > mkt_setting_num('ops_cost_spike_floor_usd',1.0) AND avg7 > 0 AND today > avg7 * mkt_setting_num('ops_cost_spike_factor',3.0)
                     THEN jsonb_build_object('is_spike', true, 'today_usd', round(today,4), 'avg7_usd', round(avg7,4))
                     ELSE jsonb_build_object('is_spike', false, 'today_usd', round(today,4), 'avg7_usd', round(avg7,4)) END
              FROM (SELECT (SELECT COALESCE(sum(usd),0) FROM runs WHERE started_at >= date_trunc('day', now())) AS today,
                           (SELECT COALESCE(avg(dc),0) FROM (SELECT date_trunc('day', started_at) dd, sum(usd) dc FROM runs WHERE started_at >= now()-interval '8 days' AND started_at < date_trunc('day', now()) GROUP BY 1) z) AS avg7) q)
  );
$function$;
REVOKE ALL ON FUNCTION public."mkt_cost_summary"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cost_summary"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_creative_references(p_project_id uuid, p_district text, p_unit_types text[], p_purpose text[], p_intent jsonb, p_include_wassel boolean, p_qvec vector, p_limit integer)
 RETURNS TABLE(ref_kind text, ref_id uuid, post_id uuid, slide_index integer, level text, preview_url text, org_name text, platform text, published_at timestamp with time zone, post_url text, score numeric, why jsonb, read jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
WITH posts AS (
  SELECT p.id, p.organization_id, p.platform, p.post_type, p.published_at, p.post_url, p.engagement, o.org_type,
         COALESCE(o.name_ar, o.name_en) AS org_name, e.result AS r, e.primary_project_id
    FROM public.mkt_content_posts p
    JOIN public.mkt_organizations o ON o.id = p.organization_id
    LEFT JOIN public.mkt_content_enrichment e ON e.content_post_id = p.id AND e.status = 'done'
   WHERE p.post_type IN ('image','carousel')
     AND (COALESCE(p_include_wassel, false) OR o.org_type <> 'internal')
),
cand AS (
  SELECT (CASE WHEN org_type = 'internal' THEN 'wassel_content' ELSE 'competitor_post' END) AS ref_kind,
         id AS ref_id, id AS post_id, NULL::int AS slide_index, 'post'::text AS level,
         (SELECT m.stored_url FROM public.mkt_content_media m WHERE m.content_post_id = posts.id AND m.media_kind = 'image' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL ORDER BY m.carousel_index LIMIT 1) AS preview_url,
         org_name, platform, published_at, post_url, organization_id, r, primary_project_id, public.try_numeric(engagement->>'likes') AS likes
    FROM posts
   WHERE EXISTS (SELECT 1 FROM public.mkt_content_media m WHERE m.content_post_id = posts.id AND m.media_kind = 'image' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL)
  UNION ALL
  SELECT (CASE WHEN org_type = 'internal' THEN 'wassel_file' ELSE 'competitor_media' END),
         m.id, posts.id, m.carousel_index, 'slide', m.stored_url, org_name, platform, published_at, post_url, organization_id, r, primary_project_id, public.try_numeric(engagement->>'likes')
    FROM posts
    JOIN public.mkt_content_media m ON m.content_post_id = posts.id AND m.media_kind = 'image' AND m.download_status = 'stored' AND m.stored_url IS NOT NULL
),
joined AS (
  SELECT c.*, rp.read AS post_read, rp.format AS dr_format, rp.layout_family AS dr_layout, rp.density AS dr_density,
         rp.branding_intensity AS dr_branding, rp.palette_family AS dr_palette, rs.read AS slide_read,
         CASE WHEN p_qvec IS NULL THEN NULL
              WHEN c.level = 'slide' THEN (SELECT 1 - (v.embedding <=> p_qvec) FROM public.visual_design_reads v WHERE v.level = 'slide' AND v.subject_id = c.ref_id AND v.embedding IS NOT NULL ORDER BY v.created_at DESC LIMIT 1)
              ELSE (SELECT max(1 - (v.embedding <=> p_qvec)) FROM public.visual_design_reads v WHERE v.level = 'slide' AND v.post_id = c.post_id AND v.embedding IS NOT NULL) END AS cosine_sim,
         (COALESCE(p_include_wassel, false) AND EXISTS (SELECT 1 FROM public.mos_design_examples d WHERE d.example_kind = 'approved_wassel' AND d.retired_at IS NULL AND d.subject_kind = c.ref_kind AND d.subject_id = c.ref_id)) AS is_approved_example
    FROM cand c
    LEFT JOIN LATERAL (SELECT v.format, v.layout_family, v.density, v.branding_intensity, v.palette_family, v.read FROM public.visual_design_reads v WHERE v.level = 'post' AND v.post_id = c.post_id AND v.status = 'done' ORDER BY v.created_at DESC LIMIT 1) rp ON true
    LEFT JOIN LATERAL (SELECT v.read FROM public.visual_design_reads v WHERE v.level = 'slide' AND v.subject_id = c.ref_id AND v.status = 'done' ORDER BY v.created_at DESC LIMIT 1) rs ON c.level = 'slide'
),
scored AS (
  SELECT j.*,
         (CASE WHEN p_purpose IS NOT NULL AND r->>'content_type' = ANY(p_purpose) THEN 3 ELSE 0 END)
       + (CASE WHEN p_district IS NOT NULL AND p_district <> '' AND COALESCE(r->>'district','') ILIKE '%'||p_district||'%' THEN 2 ELSE 0 END)
       + (CASE WHEN p_unit_types IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(r->'unit_types','[]'::jsonb)) u WHERE u = ANY(p_unit_types)) THEN 1 ELSE 0 END)
       + (CASE WHEN published_at > now() - interval '12 months' THEN 1 ELSE 0 END)
       - (CASE WHEN (r->>'is_general_branding')::boolean IS TRUE AND NOT ('brand' = ANY(COALESCE(p_purpose, '{}'::text[]))) THEN 5 ELSE 0 END)
       + 2 * ((CASE WHEN p_intent->>'format' IS NOT NULL AND dr_format = p_intent->>'format' THEN 1 ELSE 0 END)
         + (CASE WHEN p_intent->>'layout' IS NOT NULL AND dr_layout = p_intent->>'layout' THEN 1 ELSE 0 END)
         + (CASE WHEN p_intent->>'density' IS NOT NULL AND dr_density = p_intent->>'density' THEN 1 ELSE 0 END)
         + (CASE WHEN p_intent->>'branding_intensity' IS NOT NULL AND dr_branding::text = p_intent->>'branding_intensity' THEN 1 ELSE 0 END)
         + (CASE WHEN p_intent->>'palette_family' IS NOT NULL AND dr_palette = p_intent->>'palette_family' THEN 1 ELSE 0 END))
       + COALESCE(3 * cosine_sim, 0)
       + (CASE WHEN is_approved_example THEN 2 ELSE 0 END) AS score,
         jsonb_strip_nulls(jsonb_build_object(
           'purpose', CASE WHEN p_purpose IS NOT NULL AND r->>'content_type' = ANY(p_purpose) THEN r->>'content_type' END,
           'district', CASE WHEN p_district IS NOT NULL AND p_district <> '' AND COALESCE(r->>'district','') ILIKE '%'||p_district||'%' THEN r->>'district' END,
           'unit_types', (SELECT jsonb_agg(u) FROM jsonb_array_elements_text(COALESCE(r->'unit_types','[]'::jsonb)) u WHERE p_unit_types IS NOT NULL AND u = ANY(p_unit_types)),
           'recent', CASE WHEN published_at > now() - interval '12 months' THEN true END,
           'general_branding_penalty', CASE WHEN (r->>'is_general_branding')::boolean IS TRUE AND NOT ('brand' = ANY(COALESCE(p_purpose, '{}'::text[]))) THEN true END,
           'intent_matches', (SELECT jsonb_agg(m.k) FROM (VALUES
                              ('format', p_intent->>'format' IS NOT NULL AND dr_format = p_intent->>'format'),
                              ('layout', p_intent->>'layout' IS NOT NULL AND dr_layout = p_intent->>'layout'),
                              ('density', p_intent->>'density' IS NOT NULL AND dr_density = p_intent->>'density'),
                              ('branding_intensity', p_intent->>'branding_intensity' IS NOT NULL AND dr_branding::text = p_intent->>'branding_intensity'),
                              ('palette_family', p_intent->>'palette_family' IS NOT NULL AND dr_palette = p_intent->>'palette_family')
                            ) m(k, ok) WHERE m.ok),
           'cosine', CASE WHEN cosine_sim IS NOT NULL THEN round(cosine_sim::numeric, 4) END,
           'approved_example', CASE WHEN is_approved_example THEN true END,
           'project_match', CASE WHEN p_project_id IS NOT NULL AND primary_project_id = p_project_id THEN true END
         )) AS why
    FROM joined j
),
ranked AS (
  SELECT s.*, row_number() OVER (PARTITION BY s.organization_id ORDER BY s.score DESC, s.likes DESC NULLS LAST, s.published_at DESC NULLS LAST, s.ref_id) AS org_rank
    FROM scored s
)
SELECT r.ref_kind, r.ref_id, r.post_id, r.slide_index, r.level, r.preview_url, r.org_name, r.platform, r.published_at, r.post_url, r.score, r.why, COALESCE(r.slide_read, r.post_read) AS read
  FROM ranked r
 WHERE r.org_rank <= 2
 ORDER BY r.score DESC, r.likes DESC NULLS LAST, r.published_at DESC NULLS LAST, r.ref_id
 LIMIT GREATEST(COALESCE(p_limit, 20), 0);
$function$;
REVOKE ALL ON FUNCTION public."mkt_creative_references"(p_project_id uuid, p_district text, p_unit_types text[], p_purpose text[], p_intent jsonb, p_include_wassel boolean, p_qvec vector, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_creative_references"(p_project_id uuid, p_district text, p_unit_types text[], p_purpose text[], p_intent jsonb, p_include_wassel boolean, p_qvec vector, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_budget_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.mkt_cv_cost_today() < COALESCE((SELECT (value)::numeric FROM public.mkt_settings WHERE key = 'cv.daily_budget_usd'), 30); $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_budget_ok"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_budget_ok"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_cost_add(p_kind text, p_video_id uuid, p_role text, p_provider text, p_model text, p_cost numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_factor numeric := 1; v_cost numeric := coalesce(p_cost, 0);
BEGIN
  IF p_provider = 'modal' THEN
    SELECT coalesce((value->>'factor')::numeric, 1) INTO v_factor FROM public.mkt_settings WHERE key = 'cv.modal_cost_calibration';
    v_cost := coalesce(p_cost, 0) * coalesce(v_factor, 1);
  END IF;
  INSERT INTO public.mkt_cv_cost_ledger (kind, video_id, role, provider, model, cost_usd) VALUES (p_kind, p_video_id, p_role, p_provider, p_model, v_cost);
  UPDATE public.mkt_cv_videos SET cost_usd = cost_usd + v_cost, updated_at = now() WHERE id = p_video_id;
  IF p_provider = 'modal' THEN
    INSERT INTO public.ai_usage (area, call_site, operation, provider, model, status, cost_usd, cost_known, entity_kind, entity_id, meta)
    VALUES ('competitors', 'worker/cv/' || coalesce(p_kind,'unknown'), p_role, 'modal', coalesce(nullif(p_model,''),'modal-gpu'), 'ok',
            v_cost, true, 'mkt_cv_video', p_video_id::text,
            jsonb_build_object('cost_source','modal manifest estimate x calibration factor (mkt_settings cv.modal_cost_calibration)',
                               'raw_estimate_usd', coalesce(p_cost,0), 'calibration_factor', v_factor, 'cv_kind', p_kind));
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_cost_add"(p_kind text, p_video_id uuid, p_role text, p_provider text, p_model text, p_cost numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_cost_add"(p_kind text, p_video_id uuid, p_role text, p_provider text, p_model text, p_cost numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_cost_today()
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(cost_usd), 0) FROM public.mkt_cv_cost_ledger WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_cost_today"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_cost_today"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_enabled()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT (value)::boolean FROM public.mkt_settings WHERE key = 'cv.enabled'), false); $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_enabled"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_enabled"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_enqueue_video(p_content_media_id uuid, p_priority integer DEFAULT 100)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE m record; v_id uuid; v_status text;
BEGIN
  SELECT cm.id, cm.content_post_id, cm.stored_url, cm.duration_ms, cm.width, cm.height, p.organization_id INTO m
    FROM public.mkt_content_media cm JOIN public.mkt_content_posts p ON p.id = cm.content_post_id
   WHERE cm.id = p_content_media_id AND cm.media_kind = 'video' AND cm.download_status = 'stored' AND cm.stored_url IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'permanent: media % is not a stored video', p_content_media_id; END IF;
  INSERT INTO public.mkt_cv_videos (content_media_id, content_post_id, organization_id, source_url, duration_ms, width, height)
  VALUES (m.id, m.content_post_id, m.organization_id, m.stored_url, m.duration_ms, m.width, m.height)
  ON CONFLICT (content_media_id) DO UPDATE SET source_url = EXCLUDED.source_url, updated_at = now()
  RETURNING id, status INTO v_id, v_status;
  IF v_status IN ('queued','failed','partial') THEN
    UPDATE public.mkt_cv_videos SET status = 'queued', error = NULL WHERE id = v_id;
    PERFORM public.mkt_cv_job_enqueue('cv_process', v_id, NULL, '{}'::jsonb, p_priority);
  END IF;
  RETURN v_id;
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_enqueue_video"(p_content_media_id uuid, p_priority integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_enqueue_video"(p_content_media_id uuid, p_priority integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_enqueue_wassel_asset(p_asset_id uuid, p_priority integer DEFAULT 110)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a public.mos_assets; v_id uuid; v_status text; v_url text;
BEGIN
  SELECT * INTO a FROM public.mos_assets WHERE id = p_asset_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'permanent: mos_assets % not found', p_asset_id; END IF;
  IF NOT public.mkt_cv_wassel_asset_processable(a) THEN
    RAISE EXCEPTION 'permanent: mos_assets % (kind %, mime %) is not a processable video/photo', p_asset_id, a.kind, a.mime_type; END IF;
  v_url := COALESCE(a.url, a.thumb_url);

  SELECT id, status INTO v_id, v_status FROM public.mkt_cv_videos WHERE wassel_asset_id = p_asset_id;
  IF v_id IS NULL THEN
    INSERT INTO public.mkt_cv_videos (owner, wassel_asset_id, source_url, status)
    VALUES ('wassel', p_asset_id, v_url, 'queued')
    RETURNING id, status INTO v_id, v_status;
  ELSIF v_status NOT IN ('processing','analyzing','analyzed') THEN
    UPDATE public.mkt_cv_videos SET source_url = v_url, status = 'queued', error = NULL, updated_at = now()
     WHERE id = v_id;
  END IF;

  IF v_status IS DISTINCT FROM 'analyzed' THEN
    PERFORM public.mkt_cv_job_enqueue('cv_embed_wassel', v_id, NULL, jsonb_build_object('asset_id', p_asset_id), p_priority);
  END IF;
  RETURN v_id;
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_enqueue_wassel_asset"(p_asset_id uuid, p_priority integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_enqueue_wassel_asset"(p_asset_id uuid, p_priority integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_enqueue_wassel_backlog(p_limit integer DEFAULT 5, p_project_id uuid DEFAULT NULL::uuid, p_kinds text[] DEFAULT ARRAY['video'::text, 'photo'::text])
 RETURNS TABLE(asset_id uuid, video_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT a.id
      FROM public.mos_assets a
     WHERE a.kind = ANY(p_kinds)
       AND public.mkt_cv_wassel_asset_processable(a)
       AND (p_project_id IS NULL OR a.project_id = p_project_id)
       AND NOT EXISTS (SELECT 1 FROM public.mkt_cv_videos v
                        WHERE v.wassel_asset_id = a.id AND v.status IN ('analyzed','processing','analyzing'))
       AND NOT EXISTS (SELECT 1 FROM public.mkt_cv_jobs j JOIN public.mkt_cv_videos v ON v.id = j.video_id
                        WHERE v.wassel_asset_id = a.id AND j.kind = 'cv_embed_wassel' AND j.status IN ('queued','running'))
     ORDER BY (a.kind = 'video') DESC, a.created_at DESC
     LIMIT GREATEST(p_limit, 0)
  LOOP
    asset_id := r.id;
    video_id := public.mkt_cv_enqueue_wassel_asset(r.id, 110);
    RETURN NEXT;
  END LOOP;
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_enqueue_wassel_backlog"(p_limit integer, p_project_id uuid, p_kinds text[]) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_enqueue_wassel_backlog"(p_limit integer, p_project_id uuid, p_kinds text[]) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_finalize_video(p_video_id uuid, p_groups jsonb, p_shot_keyframes jsonb, p_cost_usd numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE g jsonb; k jsonb; v_rep uuid; v_group uuid; v_frames int; v_shots int; v_keys int; v_shot uuid; v_ids jsonb; ts int; v_kf uuid;
BEGIN
  FOR g IN SELECT * FROM jsonb_array_elements(COALESCE(p_groups, '[]'::jsonb)) LOOP
    SELECT id INTO v_rep FROM public.mkt_cv_frames WHERE video_id = p_video_id AND ts_ms = (g->>'representative_ts_ms')::int;
    INSERT INTO public.mkt_cv_dup_groups (video_id, group_no, representative_frame_id, size)
    VALUES (p_video_id, (g->>'group')::int, v_rep, COALESCE((g->>'size')::int, 1))
    ON CONFLICT (video_id, group_no) DO UPDATE SET representative_frame_id = EXCLUDED.representative_frame_id, size = EXCLUDED.size
    RETURNING id INTO v_group;
    UPDATE public.mkt_cv_frames SET dup_group_id = v_group WHERE video_id = p_video_id AND ts_ms IN (SELECT (x)::int FROM jsonb_array_elements_text(COALESCE(g->'members_ts_ms','[]'::jsonb)) x);
    UPDATE public.mkt_cv_frames m SET ocr = jsonb_set(COALESCE(r.ocr, '{}'::jsonb), '{inherited_from}', to_jsonb(r.id))
      FROM public.mkt_cv_frames r WHERE r.id = v_rep AND m.dup_group_id = v_group AND m.id <> r.id AND (m.ocr IS NULL OR m.ocr = '{}'::jsonb) AND r.ocr IS NOT NULL;
  END LOOP;
  UPDATE public.mkt_cv_frames SET is_keyframe = false WHERE video_id = p_video_id;
  FOR k IN SELECT * FROM jsonb_array_elements(COALESCE(p_shot_keyframes, '[]'::jsonb)) LOOP
    SELECT id INTO v_shot FROM public.mkt_cv_shots WHERE video_id = p_video_id AND shot_no = (k->>'shot_no')::int;
    v_ids := '[]'::jsonb;
    FOR ts IN SELECT (x)::int FROM jsonb_array_elements_text(COALESCE(k->'keyframe_ts_ms','[]'::jsonb)) x LOOP
      v_kf := NULL;
      UPDATE public.mkt_cv_frames SET is_keyframe = true WHERE video_id = p_video_id AND ts_ms = ts RETURNING id INTO v_kf;
      IF v_kf IS NOT NULL THEN v_ids := v_ids || to_jsonb(v_kf); END IF;
    END LOOP;
    SELECT id INTO v_rep FROM public.mkt_cv_frames WHERE video_id = p_video_id AND ts_ms = (k->>'representative_ts_ms')::int;
    UPDATE public.mkt_cv_shots SET representative_frame_id = v_rep, keyframe_ids = v_ids, updated_at = now() WHERE id = v_shot;
  END LOOP;
  SELECT count(*) INTO v_frames FROM public.mkt_cv_frames WHERE video_id = p_video_id;
  SELECT count(*) INTO v_shots FROM public.mkt_cv_shots WHERE video_id = p_video_id;
  SELECT count(*) INTO v_keys FROM public.mkt_cv_frames WHERE video_id = p_video_id AND is_keyframe;
  UPDATE public.mkt_cv_videos SET status = 'frames_done', shot_count = v_shots, frame_count = v_frames, keyframe_count = v_keys, processed_at = now(), error = NULL, updated_at = now() WHERE id = p_video_id;
  IF COALESCE(p_cost_usd, 0) > 0 THEN PERFORM public.mkt_cv_cost_add('cv_process', p_video_id, 'embed_image', 'modal', NULL, p_cost_usd); END IF;
  RETURN jsonb_build_object('shots', v_shots, 'frames', v_frames, 'keyframes', v_keys);
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_finalize_video"(p_video_id uuid, p_groups jsonb, p_shot_keyframes jsonb, p_cost_usd numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_finalize_video"(p_video_id uuid, p_groups jsonb, p_shot_keyframes jsonb, p_cost_usd numeric) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'enabled', public.mkt_cv_enabled(),
    'paused', (NOT public.mkt_cv_enabled()) OR (NOT public.mkt_cv_budget_ok()) OR (NOT public.mkt_cv_video_cap_ok()),
    'videos', (SELECT COALESCE(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM public.mkt_cv_videos GROUP BY status) x),
    'shots', (SELECT COALESCE(jsonb_object_agg(analysis_status, n), '{}'::jsonb) FROM (SELECT analysis_status, count(*) n FROM public.mkt_cv_shots GROUP BY analysis_status) x),
    'frames', (SELECT count(*) FROM public.mkt_cv_frames),
    'keyframes_described', (SELECT count(*) FROM public.mkt_cv_frames WHERE analysis IS NOT NULL),
    'jobs', (SELECT COALESCE(jsonb_object_agg(k, n), '{}'::jsonb) FROM (SELECT kind || ':' || status AS k, count(*) n FROM public.mkt_cv_jobs GROUP BY kind, status) x),
    'oldest_running_s', (SELECT COALESCE(EXTRACT(EPOCH FROM (now() - min(started_at)))::int, 0) FROM public.mkt_cv_jobs WHERE status = 'running'),
    'cost_today_usd', public.mkt_cv_cost_today(),
    'cost_month_usd', (SELECT COALESCE(sum(cost_usd),0) FROM public.mkt_cv_cost_ledger WHERE created_at >= date_trunc('month', now())),
    'budget_usd', COALESCE((SELECT (value)::numeric FROM public.mkt_settings WHERE key='cv.daily_budget_usd'), 30),
    'budget_ok', public.mkt_cv_budget_ok(),
    'videos_today', public.mkt_cv_videos_today(),
    'videos_cap', public.mkt_cv_video_cap(),
    'video_cap_ok', public.mkt_cv_video_cap_ok());
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_health"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_health"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_ingest_frames(p_video_id uuid, p_frames jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE f jsonb; n int := 0; v_shot uuid;
BEGIN
  FOR f IN SELECT * FROM jsonb_array_elements(COALESCE(p_frames, '[]'::jsonb)) LOOP
    SELECT id INTO v_shot FROM public.mkt_cv_shots WHERE video_id = p_video_id AND shot_no = (f->>'shot_no')::int;
    INSERT INTO public.mkt_cv_frames (video_id, shot_id, frame_no, ts_ms, is_boundary, phash, storage_path, public_url, width, height, bytes, quality, ocr, labels, embedding)
    VALUES (p_video_id, v_shot, (f->>'frame_no')::int, (f->>'ts_ms')::int, COALESCE((f->>'is_boundary')::boolean, false), f->>'phash', f->>'storage_path', f->>'public_url',
            (f->>'width')::int, (f->>'height')::int, (f->>'bytes')::int, f->'quality', f->'ocr',
            COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(f->'labels','[]'::jsonb)) x), '{}'),
            CASE WHEN f ? 'embedding' AND jsonb_typeof(f->'embedding') = 'array' THEN (f->'embedding')::text::extensions.vector ELSE NULL END)
    ON CONFLICT (video_id, ts_ms) DO UPDATE SET shot_id = EXCLUDED.shot_id, frame_no = EXCLUDED.frame_no, is_boundary = EXCLUDED.is_boundary, phash = EXCLUDED.phash,
      storage_path = EXCLUDED.storage_path, public_url = EXCLUDED.public_url, width = EXCLUDED.width, height = EXCLUDED.height, bytes = EXCLUDED.bytes,
      quality = EXCLUDED.quality, ocr = EXCLUDED.ocr, labels = EXCLUDED.labels, embedding = COALESCE(EXCLUDED.embedding, public.mkt_cv_frames.embedding);
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('frames', n);
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_ingest_frames"(p_video_id uuid, p_frames jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_ingest_frames"(p_video_id uuid, p_frames jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_ingest_manifest(p_video_id uuid, p_manifest jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v jsonb := p_manifest->'video'; s jsonb; n_shots int := 0;
BEGIN
  UPDATE public.mkt_cv_videos SET status = 'processing',
         duration_ms = COALESCE((v->>'duration_ms')::int, duration_ms), fps = COALESCE((v->>'fps')::numeric, fps),
         width = COALESCE((v->>'width')::int, width), height = COALESCE((v->>'height')::int, height),
         detector_version = COALESCE(v->>'detector_version', detector_version), embedding_version = COALESCE(v->>'embedding_version', embedding_version),
         ocr_engine = COALESCE(v->>'ocr_engine', ocr_engine), updated_at = now()
   WHERE id = p_video_id;
  FOR s IN SELECT * FROM jsonb_array_elements(COALESCE(p_manifest->'shots', '[]'::jsonb)) LOOP
    INSERT INTO public.mkt_cv_shots (video_id, shot_no, start_ms, end_ms, transition_in, transition_out, is_static, internal_change, is_micro)
    VALUES (p_video_id, (s->>'shot_no')::int, (s->>'start_ms')::int, (s->>'end_ms')::int, NULLIF(s->>'transition_in',''), NULLIF(s->>'transition_out',''),
            COALESCE((s->>'is_static')::boolean, false), COALESCE((s->>'internal_change')::boolean, false), ((s->>'end_ms')::int - (s->>'start_ms')::int) < 400)
    ON CONFLICT (video_id, shot_no) DO UPDATE SET start_ms = EXCLUDED.start_ms, end_ms = EXCLUDED.end_ms, transition_in = EXCLUDED.transition_in,
      transition_out = EXCLUDED.transition_out, is_static = EXCLUDED.is_static, internal_change = EXCLUDED.internal_change, is_micro = EXCLUDED.is_micro, updated_at = now();
    n_shots := n_shots + 1;
  END LOOP;
  UPDATE public.mkt_cv_shots t SET edit_pace_local = sub.pace
    FROM (SELECT a.id, (SELECT count(*) FROM public.mkt_cv_shots b WHERE b.video_id = a.video_id AND abs(b.start_ms - a.start_ms) <= 5000) * 6.0 AS pace FROM public.mkt_cv_shots a WHERE a.video_id = p_video_id) sub
   WHERE t.id = sub.id;
  RETURN jsonb_build_object('shots', n_shots);
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_ingest_manifest"(p_video_id uuid, p_manifest jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_ingest_manifest"(p_video_id uuid, p_manifest jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_job_claim_next(p_worker_id text, p_kinds text[], p_lease_seconds integer DEFAULT 900)
 RETURNS TABLE(job_id uuid, kind text, video_id uuid, frame_id uuid, params jsonb, attempts integer, max_attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_kinds text[] := p_kinds;
BEGIN
  IF NOT public.mkt_cv_enabled() THEN RETURN; END IF;

  IF 'cv_process' = ANY(v_kinds) AND NOT public.mkt_cv_video_cap_ok() THEN
    v_kinds := array_remove(v_kinds, 'cv_process');
    IF v_kinds IS NULL OR array_length(v_kinds, 1) IS NULL THEN
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
  UPDATE public.mkt_cv_jobs j
     SET status = 'running',
         worker_id = p_worker_id,
         started_at = now(),
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         attempts = j.attempts + 1
   WHERE j.id = (
           SELECT c.id FROM public.mkt_cv_jobs c
            WHERE c.status = 'queued'
              AND c.next_run_at <= now()
              AND c.kind = ANY(v_kinds)
            ORDER BY c.priority, c.next_run_at
            FOR UPDATE SKIP LOCKED
            LIMIT 1)
  RETURNING j.id, j.kind, j.video_id, j.frame_id, j.params, j.attempts, j.max_attempts;
END;
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_job_claim_next"(p_worker_id text, p_kinds text[], p_lease_seconds integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_job_claim_next"(p_worker_id text, p_kinds text[], p_lease_seconds integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_job_complete(p_job_id uuid, p_result jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.mkt_cv_jobs SET status = 'completed', result = p_result, error = NULL, finished_at = now() WHERE id = p_job_id AND status = 'running'; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_job_complete"(p_job_id uuid, p_result jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_job_complete"(p_job_id uuid, p_result jsonb) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_job_defer(p_job_id uuid, p_seconds integer, p_error text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE j record;
BEGIN
  SELECT * INTO j FROM public.mkt_cv_jobs WHERE id = p_job_id AND status = 'running';
  IF NOT FOUND THEN RETURN 'noop'; END IF;
  UPDATE public.mkt_cv_jobs
     SET status = 'queued', attempts = GREATEST(j.attempts - 1, 0), error = LEFT(p_error, 2000),
         worker_id = NULL, lease_expires_at = NULL,
         next_run_at = now() + make_interval(secs => LEAST(GREATEST(COALESCE(p_seconds, 3600), 60), 172800))
   WHERE id = p_job_id;
  IF j.video_id IS NOT NULL THEN
    UPDATE public.mkt_cv_videos SET status = 'queued', updated_at = now() WHERE id = j.video_id AND status = 'processing';
  END IF;
  RETURN 'deferred';
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_job_defer"(p_job_id uuid, p_seconds integer, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_job_defer"(p_job_id uuid, p_seconds integer, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_job_enqueue(p_kind text, p_video_id uuid, p_frame_id uuid, p_params jsonb DEFAULT '{}'::jsonb, p_priority integer DEFAULT 100)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.mkt_cv_jobs WHERE kind = p_kind AND video_id IS NOT DISTINCT FROM p_video_id AND frame_id IS NOT DISTINCT FROM p_frame_id AND status IN ('queued','running') LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO public.mkt_cv_jobs (kind, video_id, frame_id, params, priority) VALUES (p_kind, p_video_id, p_frame_id, COALESCE(p_params, '{}'::jsonb), p_priority) RETURNING id INTO v_id;
  RETURN v_id;
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_job_enqueue"(p_kind text, p_video_id uuid, p_frame_id uuid, p_params jsonb, p_priority integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_job_enqueue"(p_kind text, p_video_id uuid, p_frame_id uuid, p_params jsonb, p_priority integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_job_fail(p_job_id uuid, p_error text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE j record;
BEGIN
  SELECT * INTO j FROM public.mkt_cv_jobs WHERE id = p_job_id AND status = 'running';
  IF NOT FOUND THEN RETURN 'noop'; END IF;
  IF j.attempts < j.max_attempts AND COALESCE(p_error,'') NOT LIKE 'budget_exceeded:%' AND COALESCE(p_error,'') NOT LIKE 'permanent:%' THEN
    UPDATE public.mkt_cv_jobs SET status = 'queued', error = LEFT(p_error, 2000), worker_id = NULL, lease_expires_at = NULL, next_run_at = now() + make_interval(mins => 2 * j.attempts) WHERE id = p_job_id;
    RETURN 'requeued';
  END IF;
  UPDATE public.mkt_cv_jobs SET status = 'failed', error = LEFT(p_error, 2000), finished_at = now() WHERE id = p_job_id;
  IF j.kind = 'cv_process' AND j.video_id IS NOT NULL THEN
    UPDATE public.mkt_cv_videos SET status = 'failed', error = LEFT(p_error, 500), updated_at = now() WHERE id = j.video_id AND status IN ('queued','processing');
  END IF;
  RETURN 'failed';
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_job_fail"(p_job_id uuid, p_error text) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_job_fail"(p_job_id uuid, p_error text) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_jobs_watchdog()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int := 0; r record;
BEGIN
  FOR r IN SELECT id FROM public.mkt_cv_jobs WHERE status = 'running' AND lease_expires_at < now() LOOP
    PERFORM public.mkt_cv_job_fail(r.id, 'watchdog: lease expired'); n := n + 1;
  END LOOP;
  RETURN n;
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_jobs_watchdog"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_jobs_watchdog"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_reset_video(p_video_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n_frames int; n_shots int;
BEGIN
  DELETE FROM public.mkt_cv_dup_groups WHERE video_id = p_video_id;
  DELETE FROM public.mkt_cv_frames WHERE video_id = p_video_id;
  GET DIAGNOSTICS n_frames = ROW_COUNT;
  DELETE FROM public.mkt_cv_shots WHERE video_id = p_video_id;
  GET DIAGNOSTICS n_shots = ROW_COUNT;
  RETURN jsonb_build_object('frames', n_frames, 'shots', n_shots);
END; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_reset_video"(p_video_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_reset_video"(p_video_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_search(p_qvec_image vector, p_qvec_text vector, p_query_text text, p_filters jsonb DEFAULT '{}'::jsonb, p_mode text DEFAULT 'shot'::text, p_limit integer DEFAULT 60)
 RETURNS TABLE(shot_id uuid, video_id uuid, frame_id uuid, content_media_id uuid, content_post_id uuid, organization_id uuid, org_name text, owner text, platform text, published_at timestamp with time zone, post_url text, stored_url text, start_ms integer, end_ms integer, duration_ms integer, representative_frame_url text, summary text, tags text[], score numeric, why jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  WITH base AS (
    SELECT s.*, v.content_media_id AS cmid, v.content_post_id AS cpid, v.organization_id AS org, v.owner AS vowner, v.source_url,
           p.platform AS pplatform, p.published_at AS ppublished, p.post_url AS ppost_url
      FROM public.mkt_cv_shots s JOIN public.mkt_cv_videos v ON v.id = s.video_id
      LEFT JOIN public.mkt_content_posts p ON p.id = v.content_post_id
     WHERE v.status IN ('frames_done','analyzing','analyzed','partial')
       AND (COALESCE((p_filters->>'exclude_micro')::boolean, true) = false OR NOT s.is_micro)
       AND (p_filters->>'organization_id' IS NULL OR v.organization_id = (p_filters->>'organization_id')::uuid)
       AND (p_filters->>'owner' IS NULL OR v.owner = p_filters->>'owner')
       AND (p_filters->>'platform' IS NULL OR p.platform = p_filters->>'platform')
       AND (p_filters->>'min_duration_ms' IS NULL OR s.duration_ms >= (p_filters->>'min_duration_ms')::int)
       AND (p_filters->>'max_duration_ms' IS NULL OR s.duration_ms <= (p_filters->>'max_duration_ms')::int)
       AND (NOT (p_filters ? 'tags') OR s.tags @> (SELECT array_agg(x) FROM jsonb_array_elements_text(p_filters->'tags') x))
  ),
  vis AS (SELECT id, row_number() OVER (ORDER BY embedding_visual <=> p_qvec_image) AS rk, 1 - (embedding_visual <=> p_qvec_image) AS sim FROM base WHERE p_qvec_image IS NOT NULL AND embedding_visual IS NOT NULL ORDER BY embedding_visual <=> p_qvec_image LIMIT 200),
  txt AS (SELECT id, row_number() OVER (ORDER BY embedding_text <=> p_qvec_text) AS rk, 1 - (embedding_text <=> p_qvec_text) AS sim FROM base WHERE p_qvec_text IS NOT NULL AND embedding_text IS NOT NULL ORDER BY embedding_text <=> p_qvec_text LIMIT 200),
  lex AS (SELECT id, row_number() OVER (ORDER BY ts_rank(search_tsv, plainto_tsquery('simple', p_query_text)) DESC) AS rk, ts_rank(search_tsv, plainto_tsquery('simple', p_query_text)) AS sim FROM base WHERE COALESCE(p_query_text,'') <> '' AND search_tsv @@ plainto_tsquery('simple', p_query_text) LIMIT 200),
  browse AS (SELECT id, row_number() OVER (ORDER BY ppublished DESC NULLS LAST, start_ms) AS rk, 0::double precision AS sim FROM base WHERE p_qvec_image IS NULL AND p_qvec_text IS NULL AND COALESCE(p_query_text,'') = '' LIMIT 200),
  fused AS (
    SELECT id, sum(1.0 / (60 + rk)) AS score,
           jsonb_build_object('visual', max(CASE WHEN ch='vis' THEN sim END), 'text', max(CASE WHEN ch='txt' THEN sim END), 'lexical', max(CASE WHEN ch='lex' THEN sim END), 'browse', bool_or(ch='browse')) AS why
      FROM (SELECT id, rk, sim, 'vis' AS ch FROM vis UNION ALL SELECT id, rk, sim, 'txt' FROM txt UNION ALL SELECT id, rk, sim, 'lex' FROM lex UNION ALL SELECT id, rk, sim, 'browse' FROM browse) u
     GROUP BY id)
  SELECT b.id, b.video_id, b.representative_frame_id, b.cmid, b.cpid, b.org, o.name_ar, b.vowner, b.pplatform, b.ppublished, b.ppost_url,
         b.source_url, b.start_ms, b.end_ms, b.duration_ms, f.public_url, b.summary, b.tags, fused.score::numeric, fused.why
    FROM fused JOIN base b ON b.id = fused.id
    LEFT JOIN public.mkt_cv_frames f ON f.id = b.representative_frame_id
    LEFT JOIN public.mkt_organizations o ON o.id = b.org
   ORDER BY fused.score DESC LIMIT GREATEST(p_limit, 1);
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_search"(p_qvec_image vector, p_qvec_text vector, p_query_text text, p_filters jsonb, p_mode text, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_search"(p_qvec_image vector, p_qvec_text vector, p_query_text text, p_filters jsonb, p_mode text, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_search_frames(p_qvec_image vector, p_query_text text, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 60)
 RETURNS TABLE(frame_id uuid, shot_id uuid, video_id uuid, ts_ms integer, public_url text, labels text[], ocr_text text, score numeric, organization_id uuid, org_name text, platform text, published_at timestamp with time zone, post_url text, stored_url text, shot_start_ms integer, shot_end_ms integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  SELECT f.id, f.shot_id, f.video_id, f.ts_ms, f.public_url, f.labels, f.ocr->>'text',
         ((CASE WHEN p_qvec_image IS NOT NULL AND f.embedding IS NOT NULL THEN 1 - (f.embedding <=> p_qvec_image) ELSE 0 END)
          + (CASE WHEN COALESCE(p_query_text,'') <> '' AND COALESCE(f.ocr->>'text','') ILIKE '%' || p_query_text || '%' THEN 0.5 ELSE 0 END))::numeric AS score,
         v.organization_id, o.name_ar, p.platform, p.published_at, p.post_url, v.source_url, s.start_ms, s.end_ms
    FROM public.mkt_cv_frames f JOIN public.mkt_cv_videos v ON v.id = f.video_id
    LEFT JOIN public.mkt_cv_shots s ON s.id = f.shot_id
    LEFT JOIN public.mkt_content_posts p ON p.id = v.content_post_id
    LEFT JOIN public.mkt_organizations o ON o.id = v.organization_id
   WHERE (p_filters->>'owner' IS NULL OR v.owner = p_filters->>'owner')
     AND (p_filters->>'organization_id' IS NULL OR v.organization_id = (p_filters->>'organization_id')::uuid)
     AND (p_filters->>'platform' IS NULL OR p.platform = p_filters->>'platform')
     AND (f.dup_group_id IS NULL OR f.id = (SELECT representative_frame_id FROM public.mkt_cv_dup_groups d WHERE d.id = f.dup_group_id))
   ORDER BY score DESC LIMIT GREATEST(p_limit, 1);
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_search_frames"(p_qvec_image vector, p_query_text text, p_filters jsonb, p_limit integer) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_search_frames"(p_qvec_image vector, p_query_text text, p_filters jsonb, p_limit integer) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_shot(p_shot_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'shot', to_jsonb(s) - 'embedding_visual' - 'embedding_text' - 'search_tsv',
    'video', jsonb_build_object('id', v.id, 'content_media_id', v.content_media_id, 'content_post_id', v.content_post_id, 'organization_id', v.organization_id, 'org_name', o.name_ar, 'owner', v.owner, 'source_url', v.source_url, 'duration_ms', v.duration_ms, 'status', v.status, 'structure', v.structure),
    'post', (SELECT jsonb_build_object('platform', p.platform, 'post_url', p.post_url, 'published_at', p.published_at, 'caption', LEFT(p.caption, 300)) FROM public.mkt_content_posts p WHERE p.id = v.content_post_id),
    'frames', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'ts_ms', f.ts_ms, 'public_url', f.public_url, 'is_keyframe', f.is_keyframe, 'is_boundary', f.is_boundary, 'labels', f.labels, 'ocr_text', f.ocr->>'text', 'has_analysis', f.analysis IS NOT NULL, 'dup_group_id', f.dup_group_id) ORDER BY f.ts_ms), '[]'::jsonb) FROM public.mkt_cv_frames f WHERE f.shot_id = s.id),
    'neighbours', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', n.id, 'shot_no', n.shot_no, 'summary', n.summary, 'start_ms', n.start_ms, 'end_ms', n.end_ms) ORDER BY n.shot_no), '[]'::jsonb) FROM public.mkt_cv_shots n WHERE n.video_id = s.video_id AND abs(n.shot_no - s.shot_no) = 1))
    FROM public.mkt_cv_shots s JOIN public.mkt_cv_videos v ON v.id = s.video_id LEFT JOIN public.mkt_organizations o ON o.id = v.organization_id WHERE s.id = p_shot_id; $function$;
REVOKE ALL ON FUNCTION public."mkt_cv_shot"(p_shot_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_shot"(p_shot_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_video_cap()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT (value)::int FROM public.mkt_settings WHERE key = 'cv.max_videos_per_day'), 10);
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_video_cap"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_video_cap"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_video_cap_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.mkt_cv_videos_today() < public.mkt_cv_video_cap();
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_video_cap_ok"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_video_cap_ok"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_videos_today()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(DISTINCT video_id)::int
    FROM public.mkt_cv_jobs
   WHERE kind = 'cv_process'
     AND started_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh';
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_videos_today"() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_videos_today"() SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_cv_wassel_asset_processable(a mos_assets)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT a.archived_at IS NULL AND (
    (a.kind = 'video' AND a.mime_type ILIKE 'video/%' AND a.file_id IS NOT NULL)
    OR (a.kind = 'photo' AND (a.url IS NOT NULL OR a.thumb_url IS NOT NULL OR a.file_id IS NOT NULL))
  );
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_wassel_asset_processable"(a mos_assets) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_cv_wassel_status(p_project_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'eligible',    count(*),
    'videos',      count(*) FILTER (WHERE kind = 'video'),
    'images',      count(*) FILTER (WHERE kind = 'photo'),
    'indexed',     count(*) FILTER (WHERE vstatus IN ('analyzed','partial')),
    'processing',  count(*) FILTER (WHERE vstatus IN ('queued','processing','analyzing','frames_done')),
    'failed',      count(*) FILTER (WHERE vstatus = 'failed'),
    'not_started', count(*) FILTER (WHERE vstatus IS NULL)
  )
  FROM (
    SELECT a.kind, v.status AS vstatus
      FROM public.mos_assets a
      LEFT JOIN public.mkt_cv_videos v ON v.wassel_asset_id = a.id
     WHERE public.mkt_cv_wassel_asset_processable(a)
       AND (p_project_id IS NULL OR a.project_id = p_project_id)
  ) t;
$function$;
REVOKE ALL ON FUNCTION public."mkt_cv_wassel_status"(p_project_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_cv_wassel_status"(p_project_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_deliverable_attainment(p_deliverable_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record; v_actual numeric; v_at date;
BEGIN
  SELECT * INTO d FROM public.mkt_content_deliverables WHERE id = p_deliverable_id;
  IF d IS NULL THEN RETURN NULL; END IF;

  SELECT kpi_actual, measured_at INTO v_actual, v_at
    FROM public.mkt_content_results
   WHERE deliverable_id = p_deliverable_id AND kpi_actual IS NOT NULL
   ORDER BY measured_at DESC NULLS LAST, created_at DESC LIMIT 1;

  RETURN jsonb_build_object(
    'kpi', d.primary_kpi, 'unit', d.kpi_unit,
    'target', d.kpi_target, 'actual', v_actual, 'measured_at', v_at,
    'is_measured', v_actual IS NOT NULL,
    'attainment_pct', CASE
      WHEN v_actual IS NULL OR d.kpi_target IS NULL OR d.kpi_target = 0 THEN NULL
      ELSE round((v_actual / d.kpi_target) * 100, 1) END);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_deliverable_attainment"(p_deliverable_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_deliverable_attainment"(p_deliverable_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_deliverable_bulk_schedule(p_ids uuid[], p_start_at timestamp with time zone, p_interval_mins integer DEFAULT 1440)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  d record; i int := 0; v_set int := 0; v_ready int := 0;
  v_blocked jsonb := '[]'::jsonb; v_when timestamptz; v_blk text[];
BEGIN
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'no deliverables given' USING ERRCODE='no_data_found';
  END IF;
  IF p_start_at IS NULL THEN
    RAISE EXCEPTION 'a start time is required' USING ERRCODE='invalid_parameter_value';
  END IF;

  FOR d IN
    SELECT dv.id, dv.content_item_id, dv.deliverable_number, dv.platform,
           c.content_number, c.title
      FROM public.mkt_content_deliverables dv
      JOIN public.mkt_content_items c ON c.id = dv.content_item_id
     WHERE dv.id = ANY(p_ids) AND dv.archived_at IS NULL
     ORDER BY c.content_number, dv.deliverable_number
  LOOP
    v_when := p_start_at + (i * COALESCE(p_interval_mins, 1440) || ' minutes')::interval;

    UPDATE public.mkt_content_deliverables
       SET planned_publish_at = v_when, updated_at = now()
     WHERE id = d.id;
    IF FOUND THEN v_set := v_set + 1; END IF;

    v_blk := public.mkt_deliverable_schedule_blockers(d.id);
    IF array_length(v_blk, 1) IS NULL THEN
      v_ready := v_ready + 1;
    ELSE
      v_blocked := v_blocked || jsonb_build_object(
        'deliverable_id', d.id,
        'label', d.content_number || ' / D' || d.deliverable_number,
        'blockers', to_jsonb(v_blk));
    END IF;
    i := i + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'requested', array_length(p_ids, 1),
    'scheduled', v_set,
    'ready_to_publish', v_ready,
    'still_blocked', v_blocked,
    'refused', array_length(p_ids, 1) - v_set);
END $function$;
REVOKE ALL ON FUNCTION public."mkt_deliverable_bulk_schedule"(p_ids uuid[], p_start_at timestamp with time zone, p_interval_mins integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.mkt_deliverable_planned_seconds(p_deliverable_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT sum(planned_seconds)::integer FROM public.mkt_video_scenes
   WHERE deliverable_id = p_deliverable_id AND planned_seconds IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public."mkt_deliverable_planned_seconds"(p_deliverable_id uuid) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public."mkt_deliverable_planned_seconds"(p_deliverable_id uuid) SET search_path TO pg_catalog, public, extensions, pg_temp;
CREATE OR REPLACE FUNCTION public.mkt_deliverable_schedule_blockers(p_deliverable_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record; missing text[] := ARRAY[]::text[]; s record;
BEGIN
  SELECT * INTO d FROM public.mkt_content_deliverables WHERE id = p_deliverable_id;
  IF d IS NULL THEN RETURN ARRAY['not_found']; END IF;

  IF d.platform IS NULL            THEN missing := array_append(missing,'platform'); END IF;
  IF d.social_account_id IS NULL   THEN missing := array_append(missing,'platform_account'); END IF;
  IF d.planned_publish_at IS NULL  THEN missing := array_append(missing,'publish_time'); END IF;

  FOR s IN
    SELECT ws.artifact_type FROM public.mkt_workflow_steps ws
     WHERE ws.template_key = COALESCE(d.workflow_template_key,
             (SELECT key FROM public.mkt_workflow_templates WHERE format = d.format AND is_active LIMIT 1))
       AND ws.gates_publish AND ws.artifact_type IS NOT NULL
  LOOP
    IF public.mkt_approved_artifact(p_deliverable_id, s.artifact_type) IS NULL THEN
      missing := array_append(missing, 'approved_' || s.artifact_type);
    END IF;
  END LOOP;

  IF d.distribution IN ('paid','both')
     AND NOT EXISTS (SELECT 1 FROM public.mkt_publications
                      WHERE deliverable_id = p_deliverable_id AND ad_id IS NOT NULL) THEN
    missing := array_append(missing,'paid_ad_link');
  END IF;

  RETURN missing;
END $function$;
