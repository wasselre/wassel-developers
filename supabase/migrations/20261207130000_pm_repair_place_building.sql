-- Repairs: the building a repair is in, as an id the repair page can link to (owner finding "clear links", 6 Dec 2026).
-- A repair recorded against a unit stores no building_id; its building's name was already worked out through the unit,
-- but not its id, so the page could not link to it. This adds one key, place_building_id, to the repair row.
-- Backward compatible: every existing key keeps its name and value; no table, permission or data changes.

CREATE OR REPLACE FUNCTION app_private.pm_request_row(r public.app_pm_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (to_jsonb(r) - 'workspace_id') || jsonb_build_object(
    'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
    'building', (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = coalesce(r.building_id,
      (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))),
    'place_building_id', (SELECT b.id FROM public.app_pm_buildings b WHERE b.id = coalesce(r.building_id,
      (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))),
    'assignee', app_private.pm_user_name(r.assigned_to),
    'contractor', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'phone', p.phone) FROM public.app_pm_parties p WHERE p.id = r.contractor_party_id),
    'quote', (SELECT jsonb_build_object('id', q.id, 'version_no', q.version_no, 'amount', q.amount, 'status', q.status, 'route', q.approval_route)
      FROM public.app_pm_quotes q WHERE q.request_id = r.id AND q.status IN ('submitted', 'approved')),
    'office_limit', app_private.pm_request_limit(r)) $$;

REVOKE ALL ON FUNCTION app_private.pm_request_row(public.app_pm_requests) FROM PUBLIC, anon, authenticated;
