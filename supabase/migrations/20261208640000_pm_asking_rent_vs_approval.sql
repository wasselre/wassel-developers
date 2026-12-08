-- RV-ASK-1 (coordinator decision, 2026-12-08): a unit's asking rent is out of date only when a lease was approved after it was
-- set, not when the latest lease merely starts later (a future lease approved before the asking rent leaves it current).
-- The lease wizard's unit and the request-from-unit prefill now also return last_approved_at: the decision time of the latest
-- visible lease's current version when that version is approved, else NULL. Bodies are those of 20261208620000 with that key.
-- The browser compares asking_rent_set_at with it as whole timestamps (src/pages/PropertyManagement/lease/startingRent.ts).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_pm_lease_create_options(p_building uuid DEFAULT NULL, p_unit uuid DEFAULT NULL, p_unbuilt boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); u public.app_pm_units; last_ public.app_pm_lease_versions; days integer; today date := app_private.pm_today();
BEGIN
  PERFORM app_private.pm_require('pm.leasing.create_lease');
  -- The person must be able to open the lease they create (as lease_draft and version_approve require).
  PERFORM app_private.pm_require('pm.leasing.view');
  days := app_private.pm_next_tenant_days();
  IF p_unit IS NOT NULL THEN
    SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit AND workspace_id = ws AND status = 'active';
    IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    SELECT v.* INTO last_ FROM public.app_pm_leases l JOIN public.app_pm_lease_versions v ON v.id = l.current_version_id
     WHERE l.pm_unit_id = u.id AND l.status <> 'cancelled' AND app_private.pm_lease_visible(l) ORDER BY l.starts_on DESC NULLS LAST, l.created_at DESC LIMIT 1;
  END IF;
  RETURN jsonb_build_object(
    'next_tenant_days', days,
    'buildings', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en), 'name_en', coalesce(nullif(b.name_en, ''), b.name_ar),
        'district', b.district, 'units', count(s.id), 'available', count(s.id) FILTER (WHERE app_private.pm_unit_available(s)),
        'soon', count(s.id) FILTER (WHERE NOT app_private.pm_unit_available(s) AND app_private.pm_unit_freeing(s, today, days) IS NOT NULL)) x
        FROM public.app_pm_buildings b JOIN public.app_pm_units s ON s.building_id = b.id AND s.status = 'active' AND s.workspace_id = ws
       WHERE b.workspace_id = ws AND app_private.pm_sees('pm.properties.view', NULL, s.id)
       GROUP BY b.id) y),
    -- Units with no building are offered on their own.
    'unbuilt', (SELECT count(*) FILTER (WHERE app_private.pm_unit_available(s) OR app_private.pm_unit_freeing(s, today, days) IS NOT NULL) FROM public.app_pm_units s
       WHERE s.workspace_id = ws AND s.status = 'active' AND s.building_id IS NULL AND app_private.pm_sees('pm.properties.view', NULL, s.id)),
    -- The available and freeing units of one building, or (p_unbuilt, or a unit with no building chosen) of no building.
    'units', CASE WHEN p_building IS NULL AND p_unit IS NULL AND NOT coalesce(p_unbuilt, false) THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id,
        'label', app_private.pm_unit_facts(s)->>'label', 'building_id', s.building_id, 'facts', app_private.pm_unit_facts(s),
        'free_from', CASE WHEN app_private.pm_unit_available(s) THEN NULL ELSE ff END)
        ORDER BY app_private.pm_unit_facts(s)->>'label'), '[]'::jsonb)
      FROM public.app_pm_units s CROSS JOIN LATERAL (SELECT app_private.pm_unit_freeing(s, today, days) AS ff) z
       WHERE s.workspace_id = ws AND (app_private.pm_unit_available(s) OR z.ff IS NOT NULL) AND app_private.pm_sees('pm.properties.view', NULL, s.id)
       AND (CASE WHEN p_building IS NULL THEN s.building_id IS NULL ELSE s.building_id = p_building END)) END,
    'unit', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'building_id', u.building_id,
      'building', (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = u.building_id),
      'building_en', (SELECT coalesce(nullif(b.name_en, ''), b.name_ar) FROM public.app_pm_buildings b WHERE b.id = u.building_id),
      'available', app_private.pm_unit_available(u) OR app_private.pm_unit_freeing(u, today, days) IS NOT NULL,
      'free_from', CASE WHEN app_private.pm_unit_available(u) THEN NULL ELSE app_private.pm_unit_freeing(u, today, days) END,
      'occupancy', u.occupancy, 'lease_state', u.lease_state,
      'rent_ceiling', app_private.pm_rent_ceiling(u.id, NULL, NULL) - 'ceiling_lease', 'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_.starts_on, 'last_approved_at', CASE WHEN last_.status = 'approved' THEN last_.decided_at END, 'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
      'my_latest_lease', (SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'created_at', l.created_at,
          'party_id', (SELECT lp.party_id FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'tenant' ORDER BY lp.party_id LIMIT 1))
        FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.created_by = app_private.pm_actor() AND l.status <> 'cancelled'
        ORDER BY l.created_at DESC LIMIT 1)) END,
    'can', jsonb_build_object('approve', app_private.pm_holds('pm.leases.approve'), 'ejar', app_private.pm_holds('pm.ejar.record'),
      'add_person', app_private.pm_holds('pm.parties.manage')));
END $$;

-- The body of 20261208610000_pm_unit_asking_rent.sql with rent_ceiling.
CREATE OR REPLACE FUNCTION public.app_pm_lease_request_prefill(p_unit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; last_ public.app_pm_lease_versions; agreement jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.request_from_unit');
  PERFORM app_private.pm_require('pm.leasing.manage');
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit AND workspace_id = app_private.pm_ws() AND status = 'active';
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT v.* INTO last_ FROM public.app_pm_leases l JOIN public.app_pm_lease_versions v ON v.id = l.current_version_id
   WHERE l.pm_unit_id = u.id AND l.status <> 'cancelled' AND app_private.pm_lease_visible(l) ORDER BY l.starts_on DESC NULLS LAST, l.created_at DESC LIMIT 1;
  agreement := app_private.pm_unit_agreement(u.id);
  RETURN jsonb_build_object('pm_unit_id', u.id, 'unit', app_private.pm_unit_facts(u)->>'label', 'occupancy', u.occupancy, 'lease_state', u.lease_state,
    'building', (SELECT jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en), 'name_en', coalesce(nullif(b.name_en, ''), b.name_ar))
      FROM public.app_pm_buildings b WHERE b.id = u.building_id),
    'owners', app_private.pm_unit_owners(u.id),
    'can_sign_leases', coalesce((agreement->'terms'->>'can_sign_leases')::boolean, false),
    'rent_ceiling', app_private.pm_rent_ceiling(u.id, NULL, NULL) - 'ceiling_lease', 'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_.starts_on, 'last_approved_at', CASE WHEN last_.status = 'approved' THEN last_.decided_at END, 'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
    'open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_by', a.created_by, 'party', (SELECT app_private.pm_party_name(x) FROM public.app_pm_parties x WHERE x.id = a.party_id),
        'created_at', a.created_at) FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted'
        -- The same visibility as the leasing feed's applications (which name the applicant).
        AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id)
      ORDER BY a.created_at DESC LIMIT 1),
    'my_open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_at', a.created_at)
      FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted' AND a.created_by = app_private.pm_actor()
      ORDER BY a.created_at DESC LIMIT 1));
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
