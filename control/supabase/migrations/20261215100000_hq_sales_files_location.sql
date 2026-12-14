-- Wassel HQ sales, second part (owner, 14 Dec 2026): each company's office location (country, region, city, district
-- and the office's exact coordinates), two values in riyals (what their projects are worth, and the yearly deal Wassel
-- expects), its files, and voice notes recorded when a contact is logged, turned into text by the hq-sales function.
-- Additive only. Audits carry numbers, kinds and field keys, never names, coordinates, file names or transcripts.
-- The geography tables arrive empty: control/scripts/load-geography.mjs writes the SQL that fills them.
-- This file belongs only to the control chain.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- Reference geography: a copy of data/geography (docs/geography.md), names only, for HQ's location picker.

CREATE TABLE public.hq_geo_countries (
  id uuid PRIMARY KEY,
  iso_code text CHECK (iso_code IS NULL OR iso_code ~ '^[A-Z]{2}$'),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 120),
  name_en text CHECK (name_en IS NULL OR char_length(name_en) <= 120),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE public.hq_geo_regions (
  id uuid PRIMARY KEY,
  country_id uuid NOT NULL REFERENCES public.hq_geo_countries(id),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 120),
  name_en text CHECK (name_en IS NULL OR char_length(name_en) <= 120),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX hq_geo_regions_country ON public.hq_geo_regions(country_id);

CREATE TABLE public.hq_geo_cities (
  id uuid PRIMARY KEY,
  region_id uuid NOT NULL REFERENCES public.hq_geo_regions(id),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 120),
  name_en text CHECK (name_en IS NULL OR char_length(name_en) <= 120),
  -- The middle of the city's districts (the bundle has no city point): where the map puts a company it only knows the
  -- city of, drawn as an approximate pin.
  center_lat numeric(9,6) CHECK (center_lat IS NULL OR center_lat BETWEEN -90 AND 90),
  center_lng numeric(9,6) CHECK (center_lng IS NULL OR center_lng BETWEEN -180 AND 180),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX hq_geo_cities_region ON public.hq_geo_cities(region_id);

CREATE TABLE public.hq_geo_districts (
  id uuid PRIMARY KEY,
  city_id uuid NOT NULL REFERENCES public.hq_geo_cities(id),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 160),
  name_en text CHECK (name_en IS NULL OR char_length(name_en) <= 160),
  center_lat numeric(9,6) CHECK (center_lat IS NULL OR center_lat BETWEEN -90 AND 90),
  center_lng numeric(9,6) CHECK (center_lng IS NULL OR center_lng BETWEEN -180 AND 180),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX hq_geo_districts_city ON public.hq_geo_districts(city_id);

ALTER TABLE public.hq_geo_countries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_geo_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_geo_cities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_geo_districts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_geo_countries, public.hq_geo_regions, public.hq_geo_cities, public.hq_geo_districts
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_geo_countries, public.hq_geo_regions, public.hq_geo_cities, public.hq_geo_districts TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- A company's location and values. The free-text city stays for the companies the research file brought in.

ALTER TABLE public.hq_sales_prospects
  ADD COLUMN country_id uuid REFERENCES public.hq_geo_countries(id),
  ADD COLUMN region_id uuid REFERENCES public.hq_geo_regions(id),
  ADD COLUMN city_id uuid REFERENCES public.hq_geo_cities(id),
  ADD COLUMN district_id uuid REFERENCES public.hq_geo_districts(id),
  ADD COLUMN office_lat numeric(9,6) CHECK (office_lat IS NULL OR office_lat BETWEEN -90 AND 90),
  ADD COLUMN office_lng numeric(9,6) CHECK (office_lng IS NULL OR office_lng BETWEEN -180 AND 180),
  ADD COLUMN office_maps_url text CHECK (office_maps_url IS NULL OR (char_length(office_maps_url) <= 600 AND office_maps_url ~ '^https?://')),
  ADD COLUMN projects_value_sar numeric(14,2) CHECK (projects_value_sar IS NULL OR projects_value_sar >= 0),
  ADD COLUMN deal_value_sar numeric(14,2) CHECK (deal_value_sar IS NULL OR deal_value_sar >= 0),
  -- The office's coordinates come as a pair or not at all.
  ADD CONSTRAINT hq_sales_prospects_office_pair CHECK ((office_lat IS NULL) = (office_lng IS NULL));
CREATE INDEX hq_sales_prospects_region ON public.hq_sales_prospects(region_id);
CREATE INDEX hq_sales_prospects_city ON public.hq_sales_prospects(city_id);
CREATE INDEX hq_sales_prospects_district ON public.hq_sales_prospects(district_id);

-- A contact may be logged with only a voice note; the note is then what happened. When that note is deleted the contact
-- says so (voice_removed_at), and its text can still be written.
ALTER TABLE public.hq_sales_activities ALTER COLUMN outcome DROP NOT NULL;
ALTER TABLE public.hq_sales_activities ADD COLUMN voice_removed_at timestamptz;

-- ---------------------------------------------------------------------------------------------------------------
-- Files: documents, pictures and voice notes kept on a company. A voice note may belong to one logged contact.

CREATE TABLE public.hq_sales_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  activity_id bigint REFERENCES public.hq_sales_activities(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('file', 'voice')),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  path text NOT NULL UNIQUE CHECK (path ~ '^up/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  mime text NOT NULL CHECK (char_length(mime) BETWEEN 3 AND 120),
  size bigint NOT NULL CHECK (size > 0 AND size <= 52428800),
  duration_s integer CHECK (duration_s IS NULL OR duration_s BETWEEN 0 AND 3600),
  transcript text CHECK (transcript IS NULL OR char_length(transcript) <= 200000),
  transcript_status text NOT NULL DEFAULT 'none' CHECK (transcript_status IN ('none', 'pending', 'done', 'failed')),
  transcript_lang text CHECK (transcript_lang IS NULL OR transcript_lang ~ '^[a-z]{2}$'),
  transcript_job text CHECK (transcript_job IS NULL OR char_length(transcript_job) <= 200),
  transcript_error text CHECK (transcript_error IS NULL OR char_length(transcript_error) <= 2000),
  transcript_at timestamptz,
  uploaded_by uuid REFERENCES public.fleet_operators(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Only a voice note is spoken: it alone belongs to a contact and is turned into text.
  CHECK (kind = 'voice' OR (activity_id IS NULL AND transcript_status = 'none' AND duration_s IS NULL)),
  CHECK (kind = 'file' OR mime LIKE 'audio/%')
);
CREATE INDEX hq_sales_files_prospect ON public.hq_sales_files(prospect_id, created_at DESC);
CREATE UNIQUE INDEX hq_sales_files_one_voice ON public.hq_sales_files(activity_id) WHERE activity_id IS NOT NULL;

-- One reserved place per upload from HQ: the browser may store an object only there, within the hour.
CREATE TABLE public.hq_sales_upload_slots (
  path text PRIMARY KEY,
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.hq_sales_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_sales_upload_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_sales_files, public.hq_sales_upload_slots FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_sales_files, public.hq_sales_upload_slots TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Readers

-- A coordinate: absent or null is none, a number within ±p_limit is kept to six decimals (about 11 cm).
CREATE FUNCTION control_private.hq_sales_coord(p jsonb, p_key text, p_limit numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(jsonb_typeof(p -> p_key), 'null') = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p -> p_key) <> 'number' OR abs((p ->> p_key)::numeric) > p_limit THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN round((p ->> p_key)::numeric, 6);
END $$;

-- An id of the geography: absent or null is none, anything else must be a uuid.
CREATE FUNCTION control_private.hq_sales_uuid(p jsonb, p_key text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v text := control_private.hq_sales_text(p, p_key, 36);
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = p_key;
  END IF;
  RETURN v::uuid;
END $$;

-- The location picker: countries; a country's regions; a region's cities (every active city when p_parent is null,
-- with its region, for picking a city on its own); a city's districts.
CREATE FUNCTION public.hq_sales_geo(p_level text, p_parent uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  IF p_level = 'countries' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'ar', c.name_ar, 'en', c.name_en, 'parentId', NULL)
      ORDER BY c.iso_code = 'SA' DESC, c.name_ar), '[]'::jsonb) FROM public.hq_geo_countries c WHERE c.active);
  ELSIF p_level = 'regions' AND p_parent IS NOT NULL THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'ar', r.name_ar, 'en', r.name_en, 'parentId', r.country_id)
      ORDER BY r.name_ar), '[]'::jsonb) FROM public.hq_geo_regions r WHERE r.active AND r.country_id = p_parent);
  ELSIF p_level = 'cities' THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'ar', c.name_ar, 'en', c.name_en, 'parentId', c.region_id,
        'regionAr', r.name_ar, 'regionEn', r.name_en, 'countryId', r.country_id)
      ORDER BY c.name_ar), '[]'::jsonb)
      FROM public.hq_geo_cities c JOIN public.hq_geo_regions r ON r.id = c.region_id
      WHERE c.active AND (c.region_id = p_parent OR (p_parent IS NULL AND r.active)));
  ELSIF p_level = 'districts' AND p_parent IS NOT NULL THEN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'ar', d.name_ar, 'en', d.name_en, 'parentId', d.city_id,
        'lat', d.center_lat, 'lng', d.center_lng)
      ORDER BY d.name_ar), '[]'::jsonb) FROM public.hq_geo_districts d WHERE d.active AND d.city_id = p_parent);
  END IF;
  RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'level';
END $$;

-- The research file's city text read as a place of the geography: a bracketed note and anything after " - " dropped,
-- a few spellings mapped to the geography's («مكة» → «مكة المكرمة», «الأحساء» → «الهفوف», «أبها» → «ابها», «المدينة»
-- → «المدينة المنورة»), and «الشرقية» read as the Eastern Province alone (no city), or as the city its bracket names
-- («الشرقية (الخبر)» → الخبر). A city is taken only when exactly one active city has that Arabic or English name.
-- `uncertain` is true when the note says the place is a guess (محتمل, غير مؤكد, استنتاج, من الاسم): such a place is only
-- suggested to the editor, never backfilled nor drawn on the map. Null when nothing matches.
CREATE FUNCTION control_private.hq_sales_text_city(p_name text) RETURNS public.hq_geo_cities
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_city public.hq_geo_cities; v_count integer;
BEGIN
  v := CASE v WHEN 'مكة' THEN 'مكة المكرمة' WHEN 'الأحساء' THEN 'الهفوف' WHEN 'الاحساء' THEN 'الهفوف' WHEN 'الحسا' THEN 'الهفوف'
    WHEN 'أبها' THEN 'ابها' WHEN 'جده' THEN 'جدة' WHEN 'المدينة' THEN 'المدينة المنورة' ELSE v END;
  IF v = '' THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_count FROM public.hq_geo_cities c WHERE c.active AND (c.name_ar = v OR lower(c.name_en) = lower(v));
  IF v_count <> 1 THEN RETURN NULL; END IF;
  SELECT * INTO v_city FROM public.hq_geo_cities c WHERE c.active AND (c.name_ar = v OR lower(c.name_en) = lower(v));
  RETURN v_city;
END $$;

CREATE FUNCTION control_private.hq_sales_text_place(p_text text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v text; v_note text; v_inner text; v_unsure boolean; v_city public.hq_geo_cities; v_region public.hq_geo_regions;
BEGIN
  v_inner := btrim(coalesce(substring(coalesce(p_text, '') FROM '\(([^)]*)\)'), ''));
  v_note := coalesce(p_text, '');
  v_unsure := v_note ~ '(محتمل|غير مؤكد|استنتاج|من الاسم)';
  v := regexp_replace(coalesce(p_text, ''), '\([^)]*\)|（[^）]*）|\[[^]]*\]', '', 'g');
  v := btrim(regexp_replace(split_part(v, ' - ', 1), '\s+', ' ', 'g'));
  IF v = '' THEN RETURN NULL; END IF;
  IF v IN ('الشرقية', 'المنطقة الشرقية') THEN
    -- A bracket naming a city of the province gives that city.
    v_city := control_private.hq_sales_text_city(v_inner);
    IF v_city.id IS NOT NULL THEN
      SELECT * INTO v_region FROM public.hq_geo_regions r WHERE r.id = v_city.region_id;
      RETURN jsonb_build_object('countryId', v_region.country_id, 'regionId', v_region.id, 'cityId', v_city.id, 'uncertain', v_unsure);
    END IF;
    SELECT * INTO v_region FROM public.hq_geo_regions r WHERE r.name_ar = 'المنطقة الشرقية' AND r.active ORDER BY r.id LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('countryId', v_region.country_id, 'regionId', v_region.id, 'cityId', NULL, 'uncertain', v_unsure);
  END IF;
  v_city := control_private.hq_sales_text_city(v);
  IF v_city.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_region FROM public.hq_geo_regions r WHERE r.id = v_city.region_id;
  RETURN jsonb_build_object('countryId', v_region.country_id, 'regionId', v_region.id, 'cityId', v_city.id, 'uncertain', v_unsure);
END $$;

-- Once, in the release, after the geography is loaded (it is empty when this migration runs): every company whose
-- location is still empty and whose research city text reads as a place (hq_sales_text_place) gets that country,
-- region and city. A company with any location id already set is never touched, nor one whose note marks the place as
-- a guess (left for the editor's suggestion). Returns how many got a city, how many only a region, the city spellings
-- left unmatched and those left as uncertain, with their counts (no company names). Service role only; a second run
-- changes nothing.
CREATE FUNCTION control_private.hq_sales_backfill_places() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE r record; v jsonb; v_cities integer := 0; v_regions integer := 0; v_unmatched jsonb; v_uncertain jsonb;
BEGIN
  FOR r IN SELECT p.id, p.city FROM public.hq_sales_prospects p
    WHERE nullif(btrim(p.city), '') IS NOT NULL AND p.country_id IS NULL AND p.region_id IS NULL AND p.city_id IS NULL
      AND p.district_id IS NULL
    FOR UPDATE
  LOOP
    v := control_private.hq_sales_text_place(r.city);
    CONTINUE WHEN v IS NULL OR (v ->> 'uncertain')::boolean;
    UPDATE public.hq_sales_prospects SET country_id = (v ->> 'countryId')::uuid, region_id = (v ->> 'regionId')::uuid,
      city_id = (v ->> 'cityId')::uuid WHERE id = r.id;
    IF v ->> 'cityId' IS NULL THEN v_regions := v_regions + 1; ELSE v_cities := v_cities + 1; END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object('text', x.t, 'count', x.n) ORDER BY x.n DESC, x.t) FILTER (WHERE NOT x.unsure), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('text', x.t, 'count', x.n) ORDER BY x.n DESC, x.t) FILTER (WHERE x.unsure), '[]'::jsonb)
  INTO v_unmatched, v_uncertain
  FROM (SELECT btrim(p.city) AS t, count(*) AS n,
      coalesce((control_private.hq_sales_text_place(p.city) ->> 'uncertain')::boolean, false) AS unsure
    FROM public.hq_sales_prospects p
    WHERE nullif(btrim(p.city), '') IS NOT NULL AND p.country_id IS NULL AND p.region_id IS NULL AND p.city_id IS NULL
      AND p.district_id IS NULL GROUP BY 1, 3) x;
  RETURN jsonb_build_object('cities', v_cities, 'regionsOnly', v_regions, 'unmatched', v_unmatched, 'uncertain', v_uncertain);
END $$;

-- One file as HQ shows it.
CREATE FUNCTION control_private.hq_sales_file_json(f public.hq_sales_files) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', f.id, 'prospectId', f.prospect_id, 'activityId', f.activity_id, 'kind', f.kind, 'name', f.name,
    'mime', f.mime, 'size', f.size, 'durationS', f.duration_s, 'transcript', f.transcript, 'transcriptStatus', f.transcript_status,
    'transcriptLang', f.transcript_lang, 'transcriptAt', f.transcript_at, 'createdAt', f.created_at,
    'byName', (SELECT coalesce(o.full_name, '') FROM public.fleet_operators o WHERE o.user_id = f.uploaded_by));
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- The list, one company and its save: the same functions with the location, the values and the files added.

CREATE OR REPLACE FUNCTION public.hq_sales_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_brokers boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  v_brokers := control_private.can('hq.sales.brokers.view');
  RETURN jsonb_build_object(
    'today', control_private.hq_today(),
    'brokersVisible', v_brokers,
    'owners', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', o.full_name, 'email', o.email)
        ORDER BY coalesce(o.full_name, o.email)), '[]'::jsonb)
      FROM public.fleet_operators o
      WHERE o.active AND EXISTS (
        SELECT 1 FROM public.fleet_operator_permissions k WHERE k.user_id = o.user_id AND k.key = 'hq.sales.manage')
    ),
    'items', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'number', p.number, 'name', p.name, 'city', p.city, 'checked', p.checked, 'stage', p.stage,
        'ownerId', p.owner_id, 'source', p.lead_source, 'nextStep', p.next_step, 'nextStepOn', p.next_step_on,
        'lastContactAt', a.last_at, 'contacts', coalesce(a.n, 0), 'units', p.units, 'projects', p.projects,
        'stageChangedAt', p.stage_changed_at, 'updatedAt', p.updated_at,
        'regionId', p.region_id, 'regionAr', gr.name_ar, 'regionEn', gr.name_en,
        'cityId', p.city_id, 'cityAr', gc.name_ar, 'cityEn', gc.name_en,
        'districtId', p.district_id, 'districtAr', gd.name_ar, 'districtEn', gd.name_en,
        'officeLat', p.office_lat, 'officeLng', p.office_lng,
        -- Where the map may put a company without office coordinates: its district's centre, else its city's (the
        -- chosen city, or the imported city text matched to a city by name). Drawn as approximate.
        'approxLat', CASE WHEN p.office_lat IS NULL THEN coalesce(gd.center_lat, gc.center_lat, tc.center_lat) END,
        'approxLng', CASE WHEN p.office_lat IS NULL THEN coalesce(gd.center_lng, gc.center_lng, tc.center_lng) END,
        'approxOf', CASE WHEN p.office_lat IS NOT NULL THEN NULL WHEN gd.center_lat IS NOT NULL THEN 'district'
          WHEN coalesce(gc.center_lat, tc.center_lat) IS NOT NULL THEN 'city' END,
        -- The city a city-level pin stands for, so the map can gather those companies into one marker per city.
        'approxCityId', CASE WHEN p.office_lat IS NULL AND gd.center_lat IS NULL THEN coalesce(gc.id, tc.id) END,
        'approxCityAr', CASE WHEN p.office_lat IS NULL AND gd.center_lat IS NULL THEN coalesce(gc.name_ar, tc.name_ar) END,
        'approxCityEn', CASE WHEN p.office_lat IS NULL AND gd.center_lat IS NULL THEN coalesce(gc.name_en, tc.name_en) END,
        'projectsValueSar', p.projects_value_sar, 'dealValueSar', p.deal_value_sar,
        'brokers', CASE WHEN v_brokers THEN (
          SELECT coalesce(jsonb_agg(b.name ORDER BY r.referred_on), '[]'::jsonb)
          FROM public.hq_sales_referrals r JOIN public.hq_sales_brokers b ON b.id = r.broker_id
          WHERE r.prospect_id = p.id) END
      ) ORDER BY p.number), '[]'::jsonb)
      FROM public.hq_sales_prospects p
      LEFT JOIN public.hq_geo_regions gr ON gr.id = p.region_id
      LEFT JOIN public.hq_geo_cities gc ON gc.id = p.city_id
      LEFT JOIN public.hq_geo_districts gd ON gd.id = p.district_id
      LEFT JOIN LATERAL (
        SELECT (t.place ->> 'cityId')::uuid AS id
        FROM (SELECT control_private.hq_sales_text_place(p.city) AS place) t
        -- A guessed place (محتمل, غير مؤكد…) is not drawn: the company counts under «بلا موقع» until someone sets it.
        WHERE p.city_id IS NULL AND p.district_id IS NULL AND p.city IS NOT NULL AND NOT coalesce((t.place ->> 'uncertain')::boolean, false)
      ) tx ON true
      LEFT JOIN public.hq_geo_cities tc ON tc.id = tx.id AND tc.center_lat IS NOT NULL
      LEFT JOIN LATERAL (
        SELECT max(x.happened_at) AS last_at, count(*) AS n FROM public.hq_sales_activities x WHERE x.prospect_id = p.id
      ) a ON true
    ),
    'meetingsThisWeek', (
      SELECT count(*) FROM public.hq_sales_activities x
      WHERE x.kind IN ('meeting', 'demo')
        AND (x.happened_at AT TIME ZONE 'Asia/Riyadh')::date
          >= control_private.hq_today() - extract(dow FROM control_private.hq_today())::integer
    )
  );
END $$;

CREATE OR REPLACE FUNCTION public.hq_sales_prospect(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE p public.hq_sales_prospects; v_brokers boolean;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  v_brokers := control_private.can('hq.sales.brokers.view');
  SELECT * INTO p FROM public.hq_sales_prospects x WHERE x.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object(
    'prospect', jsonb_build_object(
      'id', p.id, 'number', p.number, 'ref', p.ref, 'name', p.name, 'city', p.city, 'cities', p.cities,
      'checked', p.checked, 'dataSource', p.data_source, 'wafiLicences', p.wafi_licences, 'crNumber', p.cr_number,
      'projects', p.projects, 'units', p.units, 'projectTypes', p.project_types, 'sizeClass', p.size_class,
      'website', p.website, 'phone', p.phone, 'email', p.email, 'social', p.social, 'about', p.about,
      'ownerId', p.owner_id, 'stage', p.stage, 'source', p.lead_source, 'nextStep', p.next_step,
      'nextStepOn', p.next_step_on, 'lostReason', p.lost_reason, 'notes', p.notes, 'clientSlug', p.client_slug,
      'websiteRequestId', p.website_request_id, 'stageChangedAt', p.stage_changed_at, 'createdAt', p.created_at,
      'updatedAt', p.updated_at,
      'officeLat', p.office_lat, 'officeLng', p.office_lng, 'officeMapsUrl', p.office_maps_url,
      'projectsValueSar', p.projects_value_sar, 'dealValueSar', p.deal_value_sar),
    'location', jsonb_build_object(
      'countryId', p.country_id, 'countryAr', (SELECT g.name_ar FROM public.hq_geo_countries g WHERE g.id = p.country_id),
      'countryEn', (SELECT g.name_en FROM public.hq_geo_countries g WHERE g.id = p.country_id),
      'regionId', p.region_id, 'regionAr', (SELECT g.name_ar FROM public.hq_geo_regions g WHERE g.id = p.region_id),
      'regionEn', (SELECT g.name_en FROM public.hq_geo_regions g WHERE g.id = p.region_id),
      'cityId', p.city_id, 'cityAr', (SELECT g.name_ar FROM public.hq_geo_cities g WHERE g.id = p.city_id),
      'cityEn', (SELECT g.name_en FROM public.hq_geo_cities g WHERE g.id = p.city_id),
      'districtId', p.district_id, 'districtAr', (SELECT g.name_ar FROM public.hq_geo_districts g WHERE g.id = p.district_id),
      'districtEn', (SELECT g.name_en FROM public.hq_geo_districts g WHERE g.id = p.district_id),
      -- With no location yet, the place the research city text reads as, for the editor to start from.
      'suggested', CASE WHEN p.country_id IS NULL AND p.region_id IS NULL AND p.city_id IS NULL AND p.district_id IS NULL
        THEN control_private.hq_sales_text_place(p.city) END),
    'contacts', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'phone', c.phone,
        'email', c.email, 'main', c.main) ORDER BY c.main DESC, c.created_at), '[]'::jsonb)
      FROM public.hq_sales_contacts c WHERE c.prospect_id = p.id),
    'activities', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.happened_at, 'kind', a.kind,
        'withWhom', a.with_whom, 'outcome', a.outcome, 'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END,
        'voice', (SELECT control_private.hq_sales_file_json(f) FROM public.hq_sales_files f WHERE f.activity_id = a.id),
        'voiceRemoved', a.voice_removed_at IS NOT NULL)
        ORDER BY a.happened_at DESC, a.id DESC), '[]'::jsonb)
      FROM public.hq_sales_activities a LEFT JOIN public.fleet_operators o ON o.user_id = a.by_user
      WHERE a.prospect_id = p.id),
    'history', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('from', h.from_stage, 'to', h.to_stage, 'at', h.at,
        'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END) ORDER BY h.at DESC, h.id DESC), '[]'::jsonb)
      FROM public.hq_sales_stage_history h LEFT JOIN public.fleet_operators o ON o.user_id = h.by_user
      WHERE h.prospect_id = p.id),
    'files', (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_file_json(f) ORDER BY f.created_at DESC, f.id), '[]'::jsonb)
      FROM public.hq_sales_files f WHERE f.prospect_id = p.id),
    'brokersVisible', v_brokers,
    'referrals', CASE WHEN v_brokers THEN (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_referral_json(r) ORDER BY r.referred_on), '[]'::jsonb)
      FROM public.hq_sales_referrals r WHERE r.prospect_id = p.id) ELSE NULL END
  );
END $$;

-- Adds (p_id NULL) or changes a company. Only the keys present in p_fields change. Every rule of the first version
-- stands; added: the location (countryId, regionId, cityId, districtId: sent together they replace the location as a
-- whole, each id must be in the geography, the deepest one given fills in the levels above it and a level that does not
-- match is refused), the office's coordinates (officeLat, officeLng: both or neither), its Google Maps link
-- (officeMapsUrl) and the two values in riyals (projectsValueSar, dealValueSar).
CREATE OR REPLACE FUNCTION public.hq_sales_prospect_save(p_id uuid, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_before public.hq_sales_prospects;
  v_after public.hq_sales_prospects;
  v_owner uuid;
  v_name text;
  v_stage text;
  v_lost text;
  v_projects integer;
  v_request_text text;
  v_request uuid;
  v_place boolean := p_fields ?| ARRAY['countryId', 'regionId', 'cityId', 'districtId'];
  v_country uuid;
  v_region uuid;
  v_city uuid;
  v_district uuid;
  v_parent uuid;
  v_lat numeric;
  v_lng numeric;
  v_maps text;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'fields';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_fields) k WHERE k NOT IN (
    'name', 'city', 'checked', 'website', 'phone', 'email', 'social', 'about', 'crNumber', 'projects', 'units',
    'projectTypes', 'ownerId', 'stage', 'source', 'nextStep', 'nextStepOn', 'lostReason', 'notes', 'websiteRequestId',
    'countryId', 'regionId', 'cityId', 'districtId', 'officeLat', 'officeLng', 'officeMapsUrl', 'projectsValueSar',
    'dealValueSar')) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'fields';
  END IF;

  IF p_fields ? 'ownerId' AND jsonb_typeof(p_fields -> 'ownerId') = 'string' THEN
    BEGIN
      v_owner := (p_fields ->> 'ownerId')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'ownerId';
    END;
    IF NOT EXISTS (SELECT 1 FROM public.fleet_operators o WHERE o.user_id = v_owner AND o.active) THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'ownerId';
    END IF;
  ELSIF p_fields ? 'ownerId' AND jsonb_typeof(p_fields -> 'ownerId') <> 'null' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'ownerId';
  END IF;
  IF p_fields ? 'projects' AND coalesce(jsonb_typeof(p_fields -> 'projects'), 'null') NOT IN ('number', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'projects';
  END IF;
  v_projects := CASE WHEN jsonb_typeof(p_fields -> 'projects') = 'number' THEN (p_fields ->> 'projects')::numeric::integer END;
  IF v_projects < 0 THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'projects'; END IF;
  -- A website request is linked only by the id of one that exists.
  v_request_text := control_private.hq_sales_text(p_fields, 'websiteRequestId', 36);
  IF v_request_text IS NOT NULL THEN
    IF v_request_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR NOT EXISTS (SELECT 1 FROM public.hq_website_requests w WHERE w.id = v_request_text::uuid) THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'websiteRequestId';
    END IF;
    v_request := v_request_text::uuid;
  END IF;

  -- The location, as a whole: from the deepest level given up to the country, every level must agree.
  IF v_place THEN
    v_district := control_private.hq_sales_uuid(p_fields, 'districtId');
    v_city := control_private.hq_sales_uuid(p_fields, 'cityId');
    v_region := control_private.hq_sales_uuid(p_fields, 'regionId');
    v_country := control_private.hq_sales_uuid(p_fields, 'countryId');
    IF v_district IS NOT NULL THEN
      SELECT d.city_id INTO v_parent FROM public.hq_geo_districts d WHERE d.id = v_district;
      IF NOT FOUND OR (v_city IS NOT NULL AND v_city <> v_parent) THEN
        RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'districtId';
      END IF;
      v_city := v_parent;
    END IF;
    IF v_city IS NOT NULL THEN
      SELECT c.region_id INTO v_parent FROM public.hq_geo_cities c WHERE c.id = v_city;
      IF NOT FOUND OR (v_region IS NOT NULL AND v_region <> v_parent) THEN
        RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'cityId';
      END IF;
      v_region := v_parent;
    END IF;
    IF v_region IS NOT NULL THEN
      SELECT r.country_id INTO v_parent FROM public.hq_geo_regions r WHERE r.id = v_region;
      IF NOT FOUND OR (v_country IS NOT NULL AND v_country <> v_parent) THEN
        RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'regionId';
      END IF;
      v_country := v_parent;
    END IF;
    IF v_country IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hq_geo_countries c WHERE c.id = v_country) THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'countryId';
    END IF;
  END IF;
  IF p_fields ? 'officeMapsUrl' THEN
    v_maps := control_private.hq_sales_text(p_fields, 'officeMapsUrl', 600);
    IF v_maps IS NOT NULL AND v_maps !~* '^https?://' THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'officeMapsUrl';
    END IF;
  END IF;

  IF p_id IS NULL THEN
    v_name := control_private.hq_sales_text(p_fields, 'name', 200);
    IF v_name IS NULL OR char_length(v_name) < 2 THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
    END IF;
    INSERT INTO public.hq_sales_prospects(name, checked, owner_id, stage, data_source)
    VALUES (v_name, 'unverified', coalesce(v_owner, auth.uid()), 'lead', 'HQ')
    RETURNING * INTO v_before;
    INSERT INTO public.hq_sales_stage_history(prospect_id, from_stage, to_stage, by_user)
    VALUES (v_before.id, NULL, 'lead', auth.uid());
  ELSE
    SELECT * INTO v_before FROM public.hq_sales_prospects x WHERE x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  END IF;

  -- The office's coordinates: each key present replaces its half; the pair must end whole or empty.
  v_lat := CASE WHEN p_fields ? 'officeLat' THEN control_private.hq_sales_coord(p_fields, 'officeLat', 90) ELSE v_before.office_lat END;
  v_lng := CASE WHEN p_fields ? 'officeLng' THEN control_private.hq_sales_coord(p_fields, 'officeLng', 180) ELSE v_before.office_lng END;
  IF (v_lat IS NULL) <> (v_lng IS NULL) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'office';
  END IF;

  v_stage := CASE WHEN p_fields ? 'stage' THEN control_private.hq_sales_in(
    control_private.hq_sales_text(p_fields, 'stage', 20),
    ARRAY['lead', 'contacted', 'meeting', 'demo', 'trial', 'won', 'lost'], 'stage') ELSE v_before.stage END;
  IF v_stage IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'stage'; END IF;
  v_lost := CASE WHEN p_fields ? 'lostReason' THEN control_private.hq_sales_in(
    control_private.hq_sales_text(p_fields, 'lostReason', 20),
    ARRAY['price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other'], 'lostReason')
    ELSE v_before.lost_reason END;
  IF v_stage = 'lost' AND v_lost IS NULL THEN
    RAISE EXCEPTION 'lost_reason_required' USING ERRCODE = '22023', DETAIL = 'lostReason';
  END IF;
  IF v_stage <> 'lost' THEN v_lost := NULL; END IF;

  UPDATE public.hq_sales_prospects x SET
    name = CASE WHEN p_fields ? 'name' THEN coalesce(control_private.hq_sales_text(p_fields, 'name', 200), x.name) ELSE x.name END,
    city = CASE WHEN p_fields ? 'city' THEN control_private.hq_sales_text(p_fields, 'city', 80) ELSE x.city END,
    checked = CASE WHEN p_fields ? 'checked' THEN coalesce(control_private.hq_sales_in(control_private.hq_sales_text(p_fields, 'checked', 30),
      ARRAY['confirmed', 'confirmed_web', 'wafi', 'maybe_not_residential', 'unverified'], 'checked'), 'unverified') ELSE x.checked END,
    website = CASE WHEN p_fields ? 'website' THEN control_private.hq_sales_text(p_fields, 'website', 300) ELSE x.website END,
    phone = CASE WHEN p_fields ? 'phone' THEN control_private.hq_sales_phone(p_fields, 'phone') ELSE x.phone END,
    email = CASE WHEN p_fields ? 'email' THEN control_private.hq_sales_email(p_fields, 'email') ELSE x.email END,
    social = CASE WHEN p_fields ? 'social' THEN control_private.hq_sales_text(p_fields, 'social', 600) ELSE x.social END,
    about = CASE WHEN p_fields ? 'about' THEN control_private.hq_sales_text(p_fields, 'about', 1000) ELSE x.about END,
    cr_number = CASE WHEN p_fields ? 'crNumber' THEN control_private.hq_sales_text(p_fields, 'crNumber', 40) ELSE x.cr_number END,
    projects = CASE WHEN p_fields ? 'projects' THEN v_projects ELSE x.projects END,
    units = CASE WHEN p_fields ? 'units' THEN control_private.hq_sales_text(p_fields, 'units', 80) ELSE x.units END,
    project_types = CASE WHEN p_fields ? 'projectTypes' THEN control_private.hq_sales_text(p_fields, 'projectTypes', 200) ELSE x.project_types END,
    owner_id = CASE WHEN p_fields ? 'ownerId' THEN v_owner ELSE x.owner_id END,
    stage = v_stage,
    lost_reason = v_lost,
    lead_source = CASE WHEN p_fields ? 'source' THEN control_private.hq_sales_in(control_private.hq_sales_text(p_fields, 'source', 20),
      ARRAY['referral', 'personal', 'event', 'linkedin', 'cold_call', 'whatsapp', 'website', 'other'], 'source') ELSE x.lead_source END,
    next_step = CASE WHEN p_fields ? 'nextStep' THEN control_private.hq_sales_text(p_fields, 'nextStep', 300) ELSE x.next_step END,
    next_step_on = CASE WHEN p_fields ? 'nextStepOn' THEN control_private.hq_sales_date(p_fields, 'nextStepOn') ELSE x.next_step_on END,
    notes = CASE WHEN p_fields ? 'notes' THEN control_private.hq_sales_text(p_fields, 'notes', 4000) ELSE x.notes END,
    website_request_id = CASE WHEN p_fields ? 'websiteRequestId' THEN v_request ELSE x.website_request_id END,
    country_id = CASE WHEN v_place THEN v_country ELSE x.country_id END,
    region_id = CASE WHEN v_place THEN v_region ELSE x.region_id END,
    city_id = CASE WHEN v_place THEN v_city ELSE x.city_id END,
    district_id = CASE WHEN v_place THEN v_district ELSE x.district_id END,
    office_lat = v_lat,
    office_lng = v_lng,
    office_maps_url = CASE WHEN p_fields ? 'officeMapsUrl' THEN v_maps ELSE x.office_maps_url END,
    projects_value_sar = CASE WHEN p_fields ? 'projectsValueSar'
      THEN control_private.hq_sales_amount(p_fields, 'projectsValueSar', 999999999999.99) ELSE x.projects_value_sar END,
    deal_value_sar = CASE WHEN p_fields ? 'dealValueSar'
      THEN control_private.hq_sales_amount(p_fields, 'dealValueSar', 999999999999.99) ELSE x.deal_value_sar END,
    updated_at = now()
  WHERE x.id = v_before.id
  RETURNING * INTO v_after;

  PERFORM control_private.hq_sales_set_stage(v_after.id, CASE WHEN p_id IS NULL THEN 'lead' ELSE v_before.stage END, v_after.stage);
  -- Numbers, stages and the keys that were sent: never a name, a place or a value typed by a person.
  PERFORM control_private.hq_audit(CASE WHEN p_id IS NULL THEN 'sales_prospect_added' ELSE 'sales_prospect_saved' END, NULL,
    jsonb_build_object('number', v_after.number, 'before', CASE WHEN p_id IS NULL THEN NULL ELSE v_before.stage END,
      'after', v_after.stage,
      'fields', (SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM jsonb_object_keys(p_fields) k)));
  RETURN jsonb_build_object('ok', true, 'id', v_after.id, 'number', v_after.number, 'stage', v_after.stage);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Files

-- A reserved place for one upload to a company: up/<uuid>/<a safe form of the name>.
CREATE FUNCTION public.hq_sales_file_reserve(p_prospect uuid, p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_path text;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF NOT EXISTS (SELECT 1 FROM public.hq_sales_prospects WHERE id = p_prospect) THEN
    RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'name';
  END IF;
  v_path := 'up/' || gen_random_uuid() || '/' || coalesce(nullif(left(btrim(regexp_replace(p_name, '[^A-Za-z0-9._-]+', '-', 'g'), '-.'), 120), ''), 'file');
  DELETE FROM public.hq_sales_upload_slots WHERE created_at < now() - interval '1 day';
  INSERT INTO public.hq_sales_upload_slots(path, prospect_id, user_id) VALUES (v_path, p_prospect, auth.uid());
  RETURN jsonb_build_object('path', v_path);
END $$;

-- Takes a stored upload into the company's files: the operator's own reserved slot for this company, the object in the
-- bucket, an allowed type. Called by the register and contact-logging functions, after their guard.
CREATE FUNCTION control_private.hq_sales_file_take(p_prospect uuid, p_activity bigint, p_kind text, p jsonb)
RETURNS public.hq_sales_files
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  f public.hq_sales_files;
  v_duration integer;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'file';
  END IF;
  f.path := control_private.hq_sales_text(p, 'path', 300);
  f.name := control_private.hq_sales_text(p, 'name', 200);
  f.mime := lower(control_private.hq_sales_text(p, 'mime', 120));
  IF f.path IS NULL OR f.name IS NULL OR f.mime IS NULL THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'file';
  END IF;
  IF jsonb_typeof(p -> 'size') IS DISTINCT FROM 'number' OR (p ->> 'size')::numeric <= 0 OR (p ->> 'size')::numeric > 52428800 THEN
    RAISE EXCEPTION 'file_too_large' USING ERRCODE = '22023', DETAIL = 'size';
  END IF;
  f.size := (p ->> 'size')::numeric::bigint;
  IF coalesce(jsonb_typeof(p -> 'durationS'), 'null') NOT IN ('number', 'null') THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'durationS';
  END IF;
  v_duration := CASE WHEN jsonb_typeof(p -> 'durationS') = 'number' THEN round((p ->> 'durationS')::numeric)::integer END;
  IF v_duration IS NOT NULL AND v_duration NOT BETWEEN 0 AND 3600 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'durationS';
  END IF;
  -- Documents, pictures and sound; a voice note is sound.
  IF NOT (f.mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'text/plain', 'text/csv',
      'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation')
      OR f.mime IN ('audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm'))
     OR (p_kind = 'voice' AND f.mime NOT LIKE 'audio/%') THEN
    RAISE EXCEPTION 'file_type_not_allowed' USING ERRCODE = '22023', DETAIL = 'mime';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.hq_sales_upload_slots u WHERE u.path = f.path AND u.user_id = auth.uid()
      AND u.prospect_id = p_prospect) THEN
    RAISE EXCEPTION 'invalid_path' USING ERRCODE = '22023', DETAIL = 'path';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'hq-sales' AND o.name = f.path) THEN
    RAISE EXCEPTION 'file_not_stored' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.hq_sales_files(prospect_id, activity_id, kind, name, path, mime, size, duration_s, uploaded_by)
  VALUES (p_prospect, p_activity, p_kind, f.name, f.path, f.mime, f.size, CASE WHEN p_kind = 'voice' THEN v_duration END, auth.uid())
  RETURNING * INTO f;
  DELETE FROM public.hq_sales_upload_slots WHERE path = f.path;
  RETURN f;
END $$;

-- Keeps an uploaded file (kind 'file') or a voice note recorded outside the contact window (kind 'voice') on a company.
CREATE FUNCTION public.hq_sales_file_register(p_prospect uuid, p_file jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_number bigint; v_kind text; f public.hq_sales_files;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  v_kind := coalesce(control_private.hq_sales_in(control_private.hq_sales_text(p_file, 'kind', 10), ARRAY['file', 'voice'], 'kind'), 'file');
  f := control_private.hq_sales_file_take(p_prospect, NULL, v_kind, p_file);
  PERFORM control_private.hq_audit('sales_file_added', NULL, jsonb_build_object('number', v_number, 'kind', f.kind, 'size', f.size));
  RETURN control_private.hq_sales_file_json(f);
END $$;

-- Lets a file go: the row goes now; the hq-sales function removes the stored object at the path returned.
CREATE FUNCTION public.hq_sales_file_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE f public.hq_sales_files; v_number bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  DELETE FROM public.hq_sales_files WHERE id = p_id RETURNING * INTO f;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
  -- A contact's voice note: the contact keeps «حُذف التسجيل الصوتي».
  IF f.activity_id IS NOT NULL THEN
    UPDATE public.hq_sales_activities SET voice_removed_at = now() WHERE id = f.activity_id;
  END IF;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = f.prospect_id;
  PERFORM control_private.hq_audit('sales_file_deleted', NULL, jsonb_build_object('number', v_number, 'kind', f.kind));
  RETURN jsonb_build_object('ok', true, 'deleted', f.id, 'path', f.path);
END $$;

-- One file with where it is stored (for the hq-sales function's signed link and its transcriber).
CREATE FUNCTION public.hq_sales_file_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE f public.hq_sales_files;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  SELECT * INTO f FROM public.hq_sales_files WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN control_private.hq_sales_file_json(f) || jsonb_build_object('path', f.path);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Voice notes to text (the hq-sales function, with fal's wizper; docs/hq/sales.md)

-- The function asks before it sends a voice note to the transcriber, and gets its stored path back.
CREATE FUNCTION public.hq_sales_transcript_begin(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE f public.hq_sales_files; v_number bigint;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  SELECT * INTO f FROM public.hq_sales_files WHERE id = p_file AND kind = 'voice' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
  IF f.transcript_status = 'pending' AND f.transcript_at > now() - interval '30 minutes' THEN
    RAISE EXCEPTION 'transcript_pending' USING ERRCODE = '55000';
  END IF;
  UPDATE public.hq_sales_files SET transcript_status = 'pending', transcript_job = NULL, transcript_error = NULL,
    transcript_at = now() WHERE id = f.id;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = f.prospect_id;
  PERFORM control_private.hq_audit('sales_transcript_begun', NULL, jsonb_build_object('number', v_number));
  RETURN jsonb_build_object('path', f.path, 'mime', f.mime, 'size', f.size);
END $$;

-- A voice note being transcribed, as the function needs it to ask the transcriber (only with hq.sales.manage).
CREATE FUNCTION public.hq_sales_transcript_job(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE f public.hq_sales_files;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  SELECT * INTO f FROM public.hq_sales_files WHERE id = p_file AND kind = 'voice';
  IF NOT FOUND THEN RAISE EXCEPTION 'file_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('status', f.transcript_status, 'job', f.transcript_job, 'path', f.path, 'at', f.transcript_at);
END $$;

-- The transcriber's answer, written only by the hq-sales function's service role: a job id (accepted), an error, or the
-- text with its language. A finished transcript is kept; a late answer for an older job changes nothing.
CREATE FUNCTION public.hq_sales_transcript_result(p_file uuid, p_job text, p_text text, p_lang text, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_text IS NULL AND p_error IS NULL THEN
    UPDATE public.hq_sales_files SET transcript_job = left(p_job, 200) WHERE id = p_file AND transcript_status = 'pending';
  ELSIF p_error IS NOT NULL THEN
    UPDATE public.hq_sales_files SET transcript_status = 'failed', transcript_error = left(p_error, 2000), transcript_at = now()
    WHERE id = p_file AND transcript_status = 'pending';
  ELSE
    UPDATE public.hq_sales_files SET transcript_status = 'done', transcript = left(p_text, 200000),
      transcript_lang = CASE WHEN p_lang ~ '^[a-z]{2}$' THEN p_lang END, transcript_error = NULL, transcript_at = now()
    WHERE id = p_file AND transcript_status = 'pending' AND (transcript_job IS NULL OR transcript_job = p_job);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Logging a contact: as the first version, and a voice note may stand in for «what happened».

CREATE OR REPLACE FUNCTION public.hq_sales_activity_add(p_prospect uuid, p_activity jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_number bigint;
  v_at timestamptz;
  v_kind text;
  v_outcome text;
  v_id bigint;
  v_voice public.hq_sales_files;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_activity) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'activity';
  END IF;
  SELECT number INTO v_number FROM public.hq_sales_prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002'; END IF;
  v_kind := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'kind', 20),
    ARRAY['call', 'whatsapp', 'email', 'meeting', 'demo', 'visit', 'other'], 'kind');
  IF v_kind IS NULL THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'kind'; END IF;
  v_outcome := control_private.hq_sales_text(p_activity, 'outcome', 2000);
  -- What happened, in words or in a voice note: at least one of them.
  IF v_outcome IS NULL AND coalesce(jsonb_typeof(p_activity -> 'voice'), 'null') = 'null' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'outcome';
  END IF;
  BEGIN
    v_at := coalesce(nullif(p_activity ->> 'at', '')::timestamptz, now());
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'at';
  END;
  IF v_at > now() + interval '5 minutes' OR v_at < now() - interval '2 years' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'at';
  END IF;
  INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, with_whom, outcome, by_user)
  VALUES (p_prospect, v_at, v_kind, control_private.hq_sales_text(p_activity, 'withWhom', 120), v_outcome, auth.uid())
  RETURNING id INTO v_id;
  IF coalesce(jsonb_typeof(p_activity -> 'voice'), 'null') <> 'null' THEN
    v_voice := control_private.hq_sales_file_take(p_prospect, v_id, 'voice', p_activity -> 'voice');
  END IF;
  UPDATE public.hq_sales_prospects x SET
    next_step = CASE WHEN p_activity ? 'nextStep' THEN control_private.hq_sales_text(p_activity, 'nextStep', 300) ELSE x.next_step END,
    next_step_on = CASE WHEN p_activity ? 'nextStepOn' THEN control_private.hq_sales_date(p_activity, 'nextStepOn') ELSE x.next_step_on END,
    updated_at = now()
  WHERE x.id = p_prospect;
  PERFORM control_private.hq_audit('sales_activity_added', NULL, jsonb_build_object('number', v_number, 'kind', v_kind,
    'voice', v_voice.id IS NOT NULL));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'voiceId', v_voice.id);
END $$;

-- Writes what happened on a contact that has (or had) a voice note, or has no text yet: «كتابة ما حدث», or the
-- transcript copied in. A contact logged in words keeps its words.
CREATE FUNCTION public.hq_sales_activity_outcome(p_id bigint, p_outcome text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_number bigint; v_outcome text := nullif(btrim(coalesce(p_outcome, '')), '');
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF v_outcome IS NULL OR char_length(v_outcome) > 2000 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'outcome';
  END IF;
  SELECT p.number INTO v_number FROM public.hq_sales_activities a JOIN public.hq_sales_prospects p ON p.id = a.prospect_id
  WHERE a.id = p_id AND (a.outcome IS NULL OR a.voice_removed_at IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.hq_sales_files f WHERE f.activity_id = a.id))
  FOR UPDATE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'activity_not_found' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.hq_sales_activities SET outcome = v_outcome WHERE id = p_id;
  PERFORM control_private.hq_audit('sales_activity_outcome', NULL, jsonb_build_object('number', v_number));
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Storage: the private 'hq-sales' bucket. HQ uploads under up/<uuid>/ into a slot it reserved for a company, reads any
-- object that is one of the companies' files, and removes only its own upload no file row uses (a refused register).
-- Every other removal happens in the hq-sales function after the database let the file go.
-- The rule sits in control_private beside hq_dev_storage_ok. A policy stores the function by its id, so the operator
-- needs only EXECUTE on it, not the use of the schema; it answers only yes or no for the caller's own access.

CREATE FUNCTION control_private.hq_sales_storage_ok(p_name text, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  IF NOT control_private.can(CASE WHEN p_action = 'read' THEN 'hq.sales.view' ELSE 'hq.sales.manage' END) THEN RETURN false; END IF;
  IF coalesce((SELECT s.value FROM public.control_settings s WHERE s.key = 'hq_require_aal2'), 'on') = 'on'
     AND coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' THEN RETURN false; END IF;
  IF p_action = 'read' THEN RETURN EXISTS (SELECT 1 FROM public.hq_sales_files f WHERE f.path = p_name)
    OR EXISTS (SELECT 1 FROM public.hq_sales_upload_slots u WHERE u.path = p_name AND u.user_id = auth.uid()); END IF;
  IF p_action = 'insert' THEN RETURN EXISTS (SELECT 1 FROM public.hq_sales_upload_slots u WHERE u.path = p_name
    AND u.user_id = auth.uid() AND u.created_at > now() - interval '1 hour'); END IF;
  IF p_action = 'delete' THEN RETURN EXISTS (SELECT 1 FROM public.hq_sales_upload_slots u WHERE u.path = p_name AND u.user_id = auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.hq_sales_files f WHERE f.path = p_name); END IF;
  RETURN false;
END $$;

INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types) VALUES ('hq-sales', 'hq-sales', false, 52428800, ARRAY[
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY hq_sales_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'hq-sales' AND control_private.hq_sales_storage_ok(name, 'read'));
CREATE POLICY hq_sales_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'hq-sales' AND control_private.hq_sales_storage_ok(name, 'insert'));
CREATE POLICY hq_sales_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'hq-sales' AND control_private.hq_sales_storage_ok(name, 'delete'));

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION control_private.hq_sales_coord(jsonb, text, numeric), control_private.hq_sales_uuid(jsonb, text),
  control_private.hq_sales_file_json(public.hq_sales_files), control_private.hq_sales_file_take(uuid, bigint, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_sales_text_place(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION control_private.hq_sales_text_city(text) FROM PUBLIC, anon, authenticated;
-- Run once by the release, as the service role (docs/hq/sales.md).
REVOKE ALL ON FUNCTION control_private.hq_sales_backfill_places() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.hq_sales_backfill_places() TO service_role;
-- The storage policies run as the signed-in operator.
REVOKE ALL ON FUNCTION control_private.hq_sales_storage_ok(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION control_private.hq_sales_storage_ok(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.hq_sales_geo(text, uuid), public.hq_sales_file_reserve(uuid, text),
  public.hq_sales_file_register(uuid, jsonb), public.hq_sales_file_delete(uuid), public.hq_sales_file_get(uuid),
  public.hq_sales_transcript_begin(uuid), public.hq_sales_transcript_job(uuid), public.hq_sales_activity_outcome(bigint, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.hq_sales_geo(text, uuid), public.hq_sales_file_reserve(uuid, text),
  public.hq_sales_file_register(uuid, jsonb), public.hq_sales_file_delete(uuid), public.hq_sales_file_get(uuid),
  public.hq_sales_transcript_begin(uuid), public.hq_sales_transcript_job(uuid), public.hq_sales_activity_outcome(bigint, text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.hq_sales_transcript_result(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hq_sales_transcript_result(uuid, text, text, text, text) TO service_role;
