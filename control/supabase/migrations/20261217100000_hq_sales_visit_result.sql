-- HQ sales, fourth part (owner, 17 Dec 2026, after the first days of visits): what came of a visit, and what that
-- changes (docs/hq/sales.md).
--
-- A visit now carries its result: interested, needs another visit, not interested, or not a fit for Wassel. The result
-- moves the company's stage (a visit alone used to change nothing), the list says when each company was last visited
-- and how it went, so the list and the map can show the visited ones and the interested ones apart, and a visit
-- recorded from the company page completes the person's own plan for that company (it used to stay «not visited»).
-- Every function below is the one of 20261216100000 with only these additions.

ALTER TABLE public.hq_sales_activities
  ADD COLUMN visit_result text CHECK (visit_result IS NULL OR (kind = 'visit' AND visit_result IN ('interested', 'revisit', 'not_interested', 'not_fit')));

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
        -- The last visit and what came of it, so the list and the map can tell visited companies apart.
        'lastVisitAt', lv.at, 'lastVisitResult', lv.result, 'visits', coalesce(lv.n, 0),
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
      LEFT JOIN LATERAL (
        SELECT x.happened_at AS at, x.visit_result AS result, count(*) OVER () AS n FROM public.hq_sales_activities x
        WHERE x.prospect_id = p.id AND x.kind = 'visit' ORDER BY x.happened_at DESC, x.id DESC LIMIT 1
      ) lv ON true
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
        'withWhom', a.with_whom, 'outcome', a.outcome, 'visitResult', a.visit_result, 'byName', CASE WHEN o.user_id IS NULL THEN NULL ELSE coalesce(o.full_name, '') END,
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
  v_result text;
  v_stage text;
  v_to text;
  v_reason text;
  v_last timestamptz;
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
  -- How the visit went. Only a visit carries one; it moves the company's stage below.
  v_result := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'visitResult', 20),
    ARRAY['interested', 'revisit', 'not_interested', 'not_fit'], 'visitResult');
  IF v_result IS NOT NULL AND v_kind <> 'visit' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023', DETAIL = 'visitResult';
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
  -- Why a visit ends the company, when the person says («غير مهتمة» / «لا تناسبنا»); otherwise a default below.
  v_reason := control_private.hq_sales_in(control_private.hq_sales_text(p_activity, 'lostReason', 30),
    ARRAY['price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other'], 'lostReason');
  -- A visit recorded from the company page also completes the caller's own plan: their latest planned visit to this
  -- company on the visit's own day or in the week before it (never a later day, never tomorrow), so it never shows
  -- under «لم تتم زيارتها» after it happened.
  IF v_visit IS NULL AND v_kind = 'visit' THEN
    SELECT v.id INTO v_visit FROM public.hq_sales_visits v
    WHERE v.user_id = auth.uid() AND v.prospect_id = p_prospect AND v.status = 'planned'
      AND v.day <= least(control_private.hq_today(), (v_at AT TIME ZONE 'Asia/Riyadh')::date)
      AND v.day >= (v_at AT TIME ZONE 'Asia/Riyadh')::date - 7
    ORDER BY v.day DESC LIMIT 1
    FOR UPDATE;
  END IF;
  -- The latest visit before this one: an older visit recorded late keeps its result but moves nothing.
  SELECT max(a.happened_at) INTO v_last FROM public.hq_sales_activities a WHERE a.prospect_id = p_prospect AND a.kind = 'visit';
  INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, with_whom, outcome, by_user, visit_result)
  VALUES (p_prospect, v_at, v_kind, control_private.hq_sales_text(p_activity, 'withWhom', 120), v_outcome, auth.uid(), v_result)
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
  -- The visit's result moves the stage, never backwards past a later stage nor out of «تعاقد»:
  --   interested: a lead (or a company marked «لم تتم») becomes «تواصل أولي»;
  --   not interested / not a fit: an open company becomes «لم تتم», with the reason the person chose (by default no
  --   need / other), and its next step is cleared;
  --   revisit: the stage stays.
  -- Only the newest visit moves it: one dated before an earlier-recorded visit keeps its result and moves nothing.
  -- (HQ's window states the same rule before saving: visitStageMove in control/app/src/data/sales.ts.)
  SELECT x.stage INTO v_stage FROM public.hq_sales_prospects x WHERE x.id = p_prospect;
  v_to := CASE WHEN v_last IS NOT NULL AND v_at < v_last THEN NULL ELSE CASE v_result
    WHEN 'interested' THEN CASE WHEN v_stage IN ('lead', 'lost') THEN 'contacted' END
    WHEN 'not_interested' THEN CASE WHEN v_stage NOT IN ('won', 'lost') THEN 'lost' END
    WHEN 'not_fit' THEN CASE WHEN v_stage NOT IN ('won', 'lost') THEN 'lost' END
  END END;
  IF v_to IS NOT NULL THEN
    UPDATE public.hq_sales_prospects x SET stage = v_to,
      lost_reason = CASE WHEN v_to = 'lost' THEN coalesce(v_reason, CASE v_result WHEN 'not_fit' THEN 'other' ELSE 'no_need' END) END,
      next_step = CASE WHEN v_to = 'lost' THEN NULL ELSE x.next_step END,
      next_step_on = CASE WHEN v_to = 'lost' THEN NULL ELSE x.next_step_on END
    WHERE x.id = p_prospect;
    PERFORM control_private.hq_sales_set_stage(p_prospect, v_stage, v_to);
  END IF;
  PERFORM control_private.hq_audit('sales_activity_added', NULL, jsonb_build_object('number', v_number, 'kind', v_kind,
    'voice', v_voice.id IS NOT NULL, 'planned', v_visit IS NOT NULL, 'result', v_result, 'stage', v_to));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'voiceId', v_voice.id, 'stage', coalesce(v_to, v_stage));
END $$;

CREATE OR REPLACE FUNCTION control_private.hq_sales_visit_json(v public.hq_sales_visits) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, control_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', v.id, 'prospectId', v.prospect_id, 'day', v.day, 'position', v.position, 'status', v.status,
    'activityId', v.activity_id, 'outcome', a.outcome, 'result', a.visit_result, 'visitedAt', a.happened_at,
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
