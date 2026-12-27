-- The visit card (owner, 27 Dec 2026): who the company is, before the door. Each visit also brings the company's size and the
-- value of its projects, its website, its own number, the last contact and its people. Nothing new is opened: every visit
-- call already needs hq.sales.view, which shows all of this on the company's page.
-- As in 20261217100000 otherwise; CREATE OR REPLACE keeps its grants (nobody runs it directly).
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
    'districtAr', gd.name_ar, 'districtEn', gd.name_en, 'cityAr', gc.name_ar, 'cityEn', gc.name_en, 'city', p.city,
    'size', p.size, 'sizeFrom', p.size_from, 'projectsValueSar', p.projects_value_sar, 'website', p.website,
    'companyPhone', p.phone, 'lastAt', l.happened_at, 'lastKind', l.kind, 'lastResult', l.visit_result,
    'contacts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'phone', c.phone,
      'email', c.email, 'main', c.main) ORDER BY c.main DESC, c.created_at, c.id), '[]'::jsonb)
      FROM public.hq_sales_contacts c WHERE c.prospect_id = p.id))
  FROM public.hq_sales_prospects p
  LEFT JOIN public.hq_geo_districts gd ON gd.id = p.district_id
  LEFT JOIN public.hq_geo_cities gc ON gc.id = p.city_id
  LEFT JOIN public.hq_sales_activities a ON a.id = v.activity_id
  LEFT JOIN LATERAL (SELECT x.happened_at, x.kind, x.visit_result FROM public.hq_sales_activities x
    WHERE x.prospect_id = p.id ORDER BY x.happened_at DESC, x.id DESC LIMIT 1) l ON true
  WHERE p.id = v.prospect_id;
$$;
