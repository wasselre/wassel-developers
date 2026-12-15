-- HQ sales, third part (owner, 15 Dec 2026): each company's size, so the list and the map can be filtered by it, and
-- «زيارات اليوم», the plan of companies a person means to visit on a day (docs/hq/sales.md).
--
-- Size: one of five, from the research file's size class where it has one ('file'), else estimated from the number of
-- projects ('estimate'), else empty («لم يُقدَّر»). A size a person chooses ('person') is never changed again by the
-- import or the estimate. The estimate is coarse on purpose (the file's own classes overlap a lot in projects):
--   1–2 projects: very small · 3–5: small · 6–9: medium · 10–14: large · 15 or more: very large.
-- Neither the Wafi licences (one or two for companies of every size) nor anything else in the file says more, so a
-- company with neither a size class nor a project count stays without a size until someone sets it.
--
-- Visits: one row per person, day and company. A person plans their own days (today or later), records each visit as a
-- contact of kind 'visit', and drops or moves what they did not reach. Who may see everyone's plans sees them only.

-- ---------------------------------------------------------------------------------------------------------------
-- Size

ALTER TABLE public.hq_sales_prospects
  ADD COLUMN size text CHECK (size IS NULL OR size IN ('very_small', 'small', 'medium', 'large', 'very_large')),
  ADD COLUMN size_from text CHECK (size_from IS NULL OR size_from IN ('file', 'estimate', 'person')),
  ADD CONSTRAINT hq_sales_prospects_size_from CHECK (size IS NULL OR size_from IS NOT NULL);
CREATE INDEX hq_sales_prospects_size ON public.hq_sales_prospects(size);

-- The research file's size class as one of the five (its spelling with or without the tanween), else null.
CREATE FUNCTION control_private.hq_sales_size_of(p_class text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE regexp_replace(btrim(regexp_replace(coalesce(p_class, ''), '[ً-ْـ]', '', 'g')), '\s+', ' ', 'g')
    WHEN 'صغير جدا' THEN 'very_small' WHEN 'صغير' THEN 'small' WHEN 'متوسط' THEN 'medium'
    WHEN 'كبير' THEN 'large' WHEN 'كبير جدا' THEN 'very_large' END;
$$;

-- The estimate from the number of projects (thresholds above).
CREATE FUNCTION control_private.hq_sales_size_estimate(p_projects integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_projects IS NULL THEN NULL WHEN p_projects <= 2 THEN 'very_small' WHEN p_projects <= 5 THEN 'small'
    WHEN p_projects <= 9 THEN 'medium' WHEN p_projects <= 14 THEN 'large' ELSE 'very_large' END;
$$;

-- Keeps a size that is not a person's in step with the file's class and the project count, whoever changes them
-- (the import, or a person correcting the projects).
CREATE FUNCTION control_private.hq_sales_size_follow() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v text;
BEGIN
  IF NEW.size_from = 'person' THEN RETURN NEW; END IF;
  v := control_private.hq_sales_size_of(NEW.size_class);
  IF v IS NOT NULL THEN
    NEW.size := v; NEW.size_from := 'file';
  ELSE
    NEW.size := control_private.hq_sales_size_estimate(NEW.projects);
    NEW.size_from := CASE WHEN NEW.size IS NULL THEN NULL ELSE 'estimate' END;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER hq_sales_prospects_size BEFORE INSERT OR UPDATE OF size_class, projects, size_from ON public.hq_sales_prospects
  FOR EACH ROW EXECUTE FUNCTION control_private.hq_sales_size_follow();

-- Every company there is today: the file's class, else the estimate.
UPDATE public.hq_sales_prospects SET size_class = size_class;

-- ---------------------------------------------------------------------------------------------------------------
-- Visits

CREATE TABLE public.hq_sales_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.fleet_operators(user_id) ON DELETE CASCADE,
  day date NOT NULL,
  prospect_id uuid NOT NULL REFERENCES public.hq_sales_prospects(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'visited', 'dropped')),
  activity_id bigint REFERENCES public.hq_sales_activities(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, day, prospect_id)
);
CREATE INDEX hq_sales_visits_day ON public.hq_sales_visits(day, user_id);
CREATE INDEX hq_sales_visits_prospect ON public.hq_sales_visits(prospect_id);
ALTER TABLE public.hq_sales_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_sales_visits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hq_sales_visits TO service_role;

INSERT INTO public.fleet_permission_catalog(key, label_en, label_ar) VALUES
  ('hq.sales.visits', 'Plan your company visits', 'تخطيط زياراتك للشركات'),
  ('hq.sales.visits.all', 'See everyone''s visit plans', 'عرض خطط زيارات الجميع')
ON CONFLICT (key) DO NOTHING;

-- Those who work on the companies plan their own visits; those who manage HQ's users see everyone's plans.
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.sales.visits'
FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
WHERE p.key = 'hq.sales.manage'
ON CONFLICT DO NOTHING;
INSERT INTO public.fleet_operator_permissions(user_id, key)
SELECT p.user_id, 'hq.sales.visits.all'
FROM public.fleet_operator_permissions p
JOIN public.fleet_operators o ON o.user_id = p.user_id AND o.active
WHERE p.key = 'hq.users.manage'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- The list, one company, its save and logging a contact: the functions of 20261215100000 with the size, the plan and
-- a planned visit added (bodies otherwise unchanged).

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
        'size', p.size, 'sizeFrom', p.size_from,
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
    -- The caller's own plan for today and tomorrow, so the map and the list can mark the companies already in it.
    'myVisits', CASE WHEN control_private.can('hq.sales.visits') THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'prospectId', v.prospect_id, 'day', v.day, 'status', v.status)
        ORDER BY v.day, v.position), '[]'::jsonb)
      FROM public.hq_sales_visits v
      WHERE v.user_id = auth.uid() AND v.day BETWEEN control_private.hq_today() AND control_private.hq_today() + 1
        AND v.status <> 'dropped') ELSE '[]'::jsonb END,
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
      'projectsValueSar', p.projects_value_sar, 'dealValueSar', p.deal_value_sar,
      'size', p.size, 'sizeFrom', p.size_from),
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


-- Adds (p_id NULL) or changes a company, as 20261215100000; added: size (very_small … very_large, or null), chosen by
-- a person, so its source becomes 'person' and the import and the estimate leave it alone.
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
  v_size text;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.manage');
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'fields';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_fields) k WHERE k NOT IN (
    'name', 'city', 'checked', 'website', 'phone', 'email', 'social', 'about', 'crNumber', 'projects', 'units',
    'projectTypes', 'ownerId', 'stage', 'source', 'nextStep', 'nextStepOn', 'lostReason', 'notes', 'websiteRequestId',
    'countryId', 'regionId', 'cityId', 'districtId', 'officeLat', 'officeLng', 'officeMapsUrl', 'projectsValueSar',
    'dealValueSar', 'size')) THEN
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

  -- The size a person chooses (null clears it) is theirs: the import and the estimate never change it again.
  IF p_fields ? 'size' THEN
    v_size := control_private.hq_sales_in(control_private.hq_sales_text(p_fields, 'size', 20),
      ARRAY['very_small', 'small', 'medium', 'large', 'very_large'], 'size');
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
    size = CASE WHEN p_fields ? 'size' THEN v_size ELSE x.size END,
    -- A size a person chose is theirs; clearing it (null) hands it back to the file's class or the estimate.
    size_from = CASE WHEN p_fields ? 'size' THEN CASE WHEN v_size IS NULL THEN NULL ELSE 'person' END ELSE x.size_from END,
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


-- Logging a contact, as 20261215100000; added: visitId, the caller's own planned visit to this company, which the
-- same save marks visited.
CREATE OR REPLACE FUNCTION public.hq_sales_activity_add(p_prospect uuid, p_activity jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_number bigint;
  v_at timestamptz;
  v_kind text;
  v_outcome text;
  v_id bigint;
  v_voice public.hq_sales_files;
  v_visit uuid;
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
  -- A visit from the caller's own plan: it must be theirs, for this company, not done yet and planned for today or an
  -- earlier day (a company not reached last week may still be recorded); the contact is a visit.
  IF coalesce(jsonb_typeof(p_activity -> 'visitId'), 'null') <> 'null' THEN
    PERFORM control_private.hq_guard('hq.sales.visits');
    v_visit := control_private.hq_sales_uuid(p_activity, 'visitId');
    PERFORM 1 FROM public.hq_sales_visits v
    WHERE v.id = v_visit AND v.user_id = auth.uid() AND v.prospect_id = p_prospect AND v.status = 'planned'
      AND v.day <= control_private.hq_today()
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
    v_kind := 'visit';
  END IF;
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
  IF v_visit IS NOT NULL THEN
    UPDATE public.hq_sales_visits SET status = 'visited', activity_id = v_id, updated_at = now() WHERE id = v_visit;
  END IF;
  UPDATE public.hq_sales_prospects x SET
    next_step = CASE WHEN p_activity ? 'nextStep' THEN control_private.hq_sales_text(p_activity, 'nextStep', 300) ELSE x.next_step END,
    next_step_on = CASE WHEN p_activity ? 'nextStepOn' THEN control_private.hq_sales_date(p_activity, 'nextStepOn') ELSE x.next_step_on END,
    updated_at = now()
  WHERE x.id = p_prospect;
  PERFORM control_private.hq_audit('sales_activity_added', NULL, jsonb_build_object('number', v_number, 'kind', v_kind,
    'voice', v_voice.id IS NOT NULL, 'planned', v_visit IS NOT NULL));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'voiceId', v_voice.id);
END $$;


-- ---------------------------------------------------------------------------------------------------------------
-- The plan's functions

-- One planned company as the plan page shows it: where to go, how to call, and what came of the visit.
CREATE FUNCTION control_private.hq_sales_visit_json(v public.hq_sales_visits) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', v.id, 'prospectId', v.prospect_id, 'day', v.day, 'position', v.position, 'status', v.status,
    'activityId', v.activity_id, 'outcome', a.outcome, 'visitedAt', a.happened_at,
    'name', p.name, 'stage', p.stage, 'nextStep', p.next_step, 'nextStepOn', p.next_step_on,
    'phone', coalesce(p.phone, (SELECT c.phone FROM public.hq_sales_contacts c WHERE c.prospect_id = p.id AND c.phone IS NOT NULL
      ORDER BY c.main DESC, c.created_at LIMIT 1)),
    'officeLat', p.office_lat, 'officeLng', p.office_lng, 'mapsUrl', p.office_maps_url,
    'approxLat', CASE WHEN p.office_lat IS NULL THEN coalesce(gd.center_lat, gc.center_lat) END,
    'approxLng', CASE WHEN p.office_lat IS NULL THEN coalesce(gd.center_lng, gc.center_lng) END,
    'approxOf', CASE WHEN p.office_lat IS NOT NULL THEN NULL WHEN gd.center_lat IS NOT NULL THEN 'district'
      WHEN gc.center_lat IS NOT NULL THEN 'city' END,
    'districtAr', gd.name_ar, 'districtEn', gd.name_en, 'cityAr', gc.name_ar, 'cityEn', gc.name_en, 'city', p.city)
  FROM public.hq_sales_prospects p
  LEFT JOIN public.hq_geo_districts gd ON gd.id = p.district_id
  LEFT JOIN public.hq_geo_cities gc ON gc.id = p.city_id
  LEFT JOIN public.hq_sales_activities a ON a.id = v.activity_id
  WHERE p.id = v.prospect_id;
$$;

-- A person's plan for a day: their own, or (with hq.sales.visits.all) someone else's, to read. For today it also
-- brings what they planned in the last seven days and did not reach («لم تتم زيارتها»).
CREATE FUNCTION public.hq_sales_visits(p_day date, p_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE
  v_user uuid := coalesce(p_user, auth.uid());
  v_all boolean := control_private.can('hq.sales.visits.all');
  v_today date := control_private.hq_today();
BEGIN
  -- Every visit call also needs the section itself.
  PERFORM control_private.hq_guard('hq.sales.view');
  IF v_user = auth.uid() AND NOT v_all THEN
    PERFORM control_private.hq_guard('hq.sales.visits');
  ELSE
    PERFORM control_private.hq_guard('hq.sales.visits.all');
  END IF;
  IF p_day IS NULL OR p_day < v_today - 366 OR p_day > v_today + 366 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'day';
  END IF;
  RETURN jsonb_build_object(
    'today', v_today,
    'day', p_day,
    'userId', v_user,
    'own', v_user = auth.uid(),
    'canPlan', v_user = auth.uid() AND control_private.can('hq.sales.visits'),
    'items', (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_visit_json(v) ORDER BY v.position, v.created_at), '[]'::jsonb)
      FROM public.hq_sales_visits v WHERE v.user_id = v_user AND v.day = p_day AND v.status <> 'dropped'),
    'leftover', CASE WHEN p_day = v_today THEN (
      SELECT coalesce(jsonb_agg(control_private.hq_sales_visit_json(v) ORDER BY v.day DESC, v.position), '[]'::jsonb)
      FROM public.hq_sales_visits v
      WHERE v.user_id = v_user AND v.status = 'planned' AND v.day BETWEEN v_today - 7 AND v_today - 1
        -- Already planned again for today: not a leftover.
        AND NOT EXISTS (SELECT 1 FROM public.hq_sales_visits t WHERE t.user_id = v_user AND t.day = v_today
          AND t.prospect_id = v.prospect_id AND t.status <> 'dropped')) ELSE '[]'::jsonb END,
    -- Who has plans around these days, for the person picker of those who see everyone's.
    'people', CASE WHEN v_all THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', o.full_name, 'email', o.email)
        ORDER BY o.user_id <> auth.uid(), coalesce(o.full_name, o.email)), '[]'::jsonb)
      FROM public.fleet_operators o
      WHERE o.user_id = auth.uid() OR (o.active AND EXISTS (SELECT 1 FROM public.hq_sales_visits v
        WHERE v.user_id = o.user_id AND v.day BETWEEN v_today - 7 AND v_today + 7))) ELSE NULL END
  );
END $$;

-- Adds companies to the caller's plan for a day (today or within the next 30 days). Already planned ones stay where
-- they are; dropped ones come back. Returns how many were added and their ids (to take them out again on «تراجع»).
CREATE FUNCTION public.hq_sales_visit_add(p_day date, p_prospects uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v_today date := control_private.hq_today(); v_next integer; v_ids jsonb;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  PERFORM control_private.hq_guard('hq.sales.visits');
  IF p_day IS NULL OR p_day < v_today OR p_day > v_today + 30 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'day';
  END IF;
  IF p_prospects IS NULL OR cardinality(p_prospects) = 0 OR cardinality(p_prospects) > 100 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'prospects';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_prospects) x(id) WHERE x.id IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.hq_sales_prospects p WHERE p.id = x.id)) THEN
    RAISE EXCEPTION 'prospect_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT coalesce(max(v.position), 0) INTO v_next FROM public.hq_sales_visits v WHERE v.user_id = auth.uid() AND v.day = p_day;
  WITH wanted AS (
    SELECT x.id, min(x.n) AS n FROM unnest(p_prospects) WITH ORDINALITY x(id, n) GROUP BY x.id
  ), put AS (
    INSERT INTO public.hq_sales_visits AS v(user_id, day, prospect_id, position)
    SELECT auth.uid(), p_day, w.id, v_next + row_number() OVER (ORDER BY w.n) FROM wanted w
    ON CONFLICT (user_id, day, prospect_id) DO UPDATE SET status = 'planned', position = EXCLUDED.position, updated_at = now()
      WHERE v.status = 'dropped'
    RETURNING v.id
  ) SELECT coalesce(jsonb_agg(put.id), '[]'::jsonb) INTO v_ids FROM put;
  PERFORM control_private.hq_audit('sales_visits_planned', NULL, jsonb_build_object('day', p_day, 'added', jsonb_array_length(v_ids)));
  RETURN jsonb_build_object('ok', true, 'added', jsonb_array_length(v_ids), 'ids', v_ids);
END $$;

-- Takes a company out of the caller's plan. A visit already recorded stays, as the record of that day.
CREATE FUNCTION public.hq_sales_visit_remove(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_sales_visits;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  PERFORM control_private.hq_guard('hq.sales.visits');
  SELECT * INTO v FROM public.hq_sales_visits x WHERE x.id = p_id AND x.user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v.status = 'visited' THEN RAISE EXCEPTION 'visit_done' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.hq_sales_visits WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- Moves a company not yet visited to another day of the caller's plan (today or later), at its end, keeping its id
-- (so «تراجع» moves the same row back). A row of that company that day which was dropped gives way; one still planned
-- or already visited stays, the moved one goes, and the answer says so (merged, with the staying row's id).
CREATE FUNCTION public.hq_sales_visit_move(p_id uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
DECLARE v public.hq_sales_visits; v_today date := control_private.hq_today(); v_there public.hq_sales_visits; v_next integer;
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  PERFORM control_private.hq_guard('hq.sales.visits');
  IF p_day IS NULL OR p_day < v_today OR p_day > v_today + 30 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'day';
  END IF;
  SELECT * INTO v FROM public.hq_sales_visits x WHERE x.id = p_id AND x.user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v.status = 'visited' THEN RAISE EXCEPTION 'visit_done' USING ERRCODE = '22023'; END IF;
  IF v.day = p_day THEN RETURN jsonb_build_object('ok', true, 'id', v.id); END IF;
  SELECT coalesce(max(x.position), 0) + 1 INTO v_next FROM public.hq_sales_visits x WHERE x.user_id = auth.uid() AND x.day = p_day;
  SELECT * INTO v_there FROM public.hq_sales_visits x
  WHERE x.user_id = auth.uid() AND x.day = p_day AND x.prospect_id = v.prospect_id FOR UPDATE;
  IF FOUND AND v_there.status <> 'dropped' THEN
    DELETE FROM public.hq_sales_visits WHERE id = v.id;
    RETURN jsonb_build_object('ok', true, 'id', v_there.id, 'merged', true);
  END IF;
  IF FOUND THEN DELETE FROM public.hq_sales_visits WHERE id = v_there.id; END IF;
  UPDATE public.hq_sales_visits SET day = p_day, position = v_next, status = 'planned', updated_at = now() WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'id', v.id, 'merged', false);
END $$;

-- Lets a company the caller did not reach leave the «لم تتم زيارتها» list, without moving it anywhere; p_undo brings it
-- back («تراجع»).
CREATE FUNCTION public.hq_sales_visit_drop(p_id uuid, p_undo boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
BEGIN
  PERFORM control_private.hq_guard('hq.sales.view');
  PERFORM control_private.hq_guard('hq.sales.visits');
  UPDATE public.hq_sales_visits SET status = CASE WHEN p_undo THEN 'planned' ELSE 'dropped' END, updated_at = now()
  WHERE id = p_id AND user_id = auth.uid() AND status = CASE WHEN p_undo THEN 'dropped' ELSE 'planned' END;
  IF NOT FOUND THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION control_private.hq_sales_size_of(text), control_private.hq_sales_size_estimate(integer),
  control_private.hq_sales_size_follow(), control_private.hq_sales_visit_json(public.hq_sales_visits)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.hq_sales_visits(date, uuid), public.hq_sales_visit_add(date, uuid[]),
  public.hq_sales_visit_remove(uuid), public.hq_sales_visit_move(uuid, date), public.hq_sales_visit_drop(uuid, boolean)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.hq_sales_visits(date, uuid), public.hq_sales_visit_add(date, uuid[]),
  public.hq_sales_visit_remove(uuid), public.hq_sales_visit_move(uuid, date), public.hq_sales_visit_drop(uuid, boolean)
  TO authenticated;
