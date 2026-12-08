-- Asking rent per unit (owner decision #3; agreed between pm-lease and pm-buildings, 8 Dec 2026).
--
-- A unit's asking rent is the yearly rent, in riyals, that the office asks for the unit while it is vacant. It is the
-- starting value of a new lease's yearly rent: «إنشاء عقد» and the lease request from a vacant unit fill it in first, before
-- the rent of the unit's latest lease, and the person can change it. It is NULL until someone sets it; nothing is backfilled.
--
-- * app_pm_units.asking_rent numeric(14,2) NULL, above 0, and asking_rent_set_at, when it was last set: an asking rent set
--   before the unit's latest lease started is older than that lease's rent, so the forms start from the lease's rent then.
-- * Permission pm.properties.asking_rent_manage (Property): set or clear a unit's asking rent. Seeded to every property role
--   that holds pm.properties.unit_edit (seeded from pm.properties.manage in 20261206150000), so no one's access changes.
-- * public.app_pm_unit_asking_rent_set(p_payload jsonb): {id, expected_version, asking_rent ('' or null clears), request_key}.
--   Same checks as app_pm_unit_edit: signed in, the key, the unit visible and active, the version read (WS409 stale), a
--   request key replayed once. asking_rent must be in the payload (a payload without it is refused, never read as a clear).
--   Writes only asking_rent and asking_rent_set_at, moves version and updated_at, logs unit/asking_rent_changed with the
--   old and new values. Returns {ok, id, version, asking_rent, asking_rent_set_at}.
-- * app_pm_lease_create_options' unit and app_pm_lease_request_prefill also return asking_rent, asking_rent_set_at and
--   last_starts_on (the start of the latest lease the person may see), so the form shows the last rent beside the asking
--   rent (in Riyadh the last Ejar rent can be the ceiling): the bodies of 20261206235000 and 20261206160000 with those keys.
--
-- Additive and backward compatible: one nullable column, one key, one new function, two reads with one more key. No
-- company data. The unit record and the buildings wizard show and edit the field (pm-buildings).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_pm_units ADD COLUMN IF NOT EXISTS asking_rent numeric(14,2) NULL,
  ADD COLUMN IF NOT EXISTS asking_rent_set_at timestamptz NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_pm_units_asking_rent_positive') THEN
    ALTER TABLE public.app_pm_units ADD CONSTRAINT app_pm_units_asking_rent_positive CHECK (asking_rent IS NULL OR asking_rent > 0);
  END IF;
END $$;
COMMENT ON COLUMN public.app_pm_units.asking_rent IS 'Yearly rent in SAR asked for the unit; the starting value of a new lease''s rent. NULL when not set.';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.properties.asking_rent_manage', 'property', false, false, 'Set a unit''s asking rent', 'تحديد الإيجار المطلوب للوحدة', 6)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'pm.properties.asking_rent_manage', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE rp.permission_key = 'pm.properties.unit_edit' AND rp.scope <> 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.app_pm_unit_asking_rent_set(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  rk text := nullif(btrim(coalesce(p->>'request_key', '')), ''); rid uuid := app_private.lz_uuid(p->>'id');
  ver numeric := app_private.pm_num(p->>'expected_version'); raw text := nullif(btrim(coalesce(p->>'asking_rent', '')), '');
  rent numeric := app_private.pm_num(raw); old_u public.app_pm_units; u public.app_pm_units; seen jsonb; result jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.properties.asking_rent_manage');
  seen := app_private.pm_key_seen('unit_asking_rent', rk);
  IF seen IS NOT NULL THEN RETURN seen; END IF;
  SELECT * INTO old_u FROM public.app_pm_units WHERE id = rid AND workspace_id = ws AND status = 'active' FOR UPDATE;
  IF old_u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, old_u.id) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  IF ver IS NULL OR ver <> old_u.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
  IF NOT (p ? 'asking_rent') THEN
    RAISE EXCEPTION 'asking_rent_invalid: Send the asking rent, or an empty value to clear it' USING ERRCODE = 'WS422';
  END IF;
  IF raw IS NOT NULL AND (rent IS NULL OR rent <= 0 OR rent <> round(rent, 2) OR rent >= 1e12) THEN
    RAISE EXCEPTION 'asking_rent_invalid: Write a positive yearly rent with halala precision' USING ERRCODE = 'WS422';
  END IF;
  IF rent IS NOT DISTINCT FROM old_u.asking_rent THEN
    result := jsonb_build_object('ok', true, 'id', old_u.id, 'version', old_u.version, 'asking_rent', old_u.asking_rent, 'asking_rent_set_at', old_u.asking_rent_set_at);
  ELSE
    UPDATE public.app_pm_units SET asking_rent = rent, asking_rent_set_at = CASE WHEN rent IS NULL THEN NULL ELSE now() END, version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = old_u.id RETURNING * INTO u;
    PERFORM app_private.pm_log('unit', u.id, 'asking_rent_changed', u.id, jsonb_build_object('from', old_u.asking_rent, 'to', u.asking_rent));
    result := jsonb_build_object('ok', true, 'id', u.id, 'version', u.version, 'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at);
  END IF;
  PERFORM app_private.pm_key_keep('unit_asking_rent', rk, rid, result);
  RETURN result;
END $$;

-- The body of 20261206235000_pm_next_tenant_contractors.sql with the asking rent and the last lease's start in the chosen unit.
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
      'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_.starts_on, 'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
      'my_latest_lease', (SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'created_at', l.created_at,
          'party_id', (SELECT lp.party_id FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'tenant' ORDER BY lp.party_id LIMIT 1))
        FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.created_by = app_private.pm_actor() AND l.status <> 'cancelled'
        ORDER BY l.created_at DESC LIMIT 1)) END,
    'can', jsonb_build_object('approve', app_private.pm_holds('pm.leases.approve'), 'ejar', app_private.pm_holds('pm.ejar.record'),
      'add_person', app_private.pm_holds('pm.parties.manage')));
END $$;

-- The body of 20261206160000_pm_lease_tenant_owner_pages.sql with the asking rent and the last lease's start.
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
    'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_.starts_on, 'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
    'open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_by', a.created_by, 'party', (SELECT app_private.pm_party_name(x) FROM public.app_pm_parties x WHERE x.id = a.party_id),
        'created_at', a.created_at) FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted'
        -- The same visibility as the leasing feed's applications (which name the applicant).
        AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id)
      ORDER BY a.created_at DESC LIMIT 1),
    'my_open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_at', a.created_at)
      FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted' AND a.created_by = app_private.pm_actor()
      ORDER BY a.created_at DESC LIMIT 1));
END $$;

REVOKE ALL ON FUNCTION public.app_pm_unit_asking_rent_set(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_unit_asking_rent_set(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
