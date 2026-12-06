-- Create a lease in one task (owner, 6 Dec 2026): tenant, building, unit, details, review, then the lease exists.
-- No enquiry, viewing or application is needed; that pipeline stays for leads as optional history.
--
-- * pm.leasing.create_lease opens the task, seeded to every property role that can draft leases today
--   (pm.leasing.manage), so the release changes no one's access.
-- * app_pm_lease_create_options lists buildings with their unit and available counts, the available units of one
--   building (vacant, with no draft, approved or running lease), the unit's last rent as a starting value, and the
--   caller's own latest lease on that unit (to recognise a lost reply without saving twice).
-- * app_pm_lease_create makes the lease through the existing pm_lease_create and submits version 1. A caller who also
--   holds pm.leases.approve gets it approved in the same save through the existing pm_version_approve (overlap and
--   signing-authority checks included); when approval is refused for a reason of the unit, the lease stays submitted
--   and the reply says why. The Ejar number, when given by someone who holds pm.ejar.record, is recorded with the same
--   rules as ejar_record, after approval only.
--
-- Additive and backward compatible: one key, two new functions. No table change, no replaced function body, no
-- company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.leasing.create_lease', 'property', false, false, 'Create a lease directly: tenant, building, unit and terms in one task', 'إنشاء عقد مباشرة: المستأجر والمبنى والوحدة والشروط في مهمة واحدة', 43)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, 'pm.leasing.create_lease', 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE m.permission_key = 'pm.leasing.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- A unit a new lease can take: vacant, with no draft, approved or running lease.
CREATE FUNCTION app_private.pm_unit_available(u public.app_pm_units) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.status = 'active' AND u.occupancy = 'vacant' AND coalesce(u.lease_state, 'none') IN ('none', 'ended')
$$;

CREATE FUNCTION public.app_pm_lease_create_options(p_building uuid DEFAULT NULL, p_unit uuid DEFAULT NULL, p_unbuilt boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); u public.app_pm_units; last_ public.app_pm_lease_versions;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.create_lease');
  IF p_unit IS NOT NULL THEN
    SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit AND workspace_id = ws AND status = 'active';
    IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    SELECT v.* INTO last_ FROM public.app_pm_leases l JOIN public.app_pm_lease_versions v ON v.id = l.current_version_id
     WHERE l.pm_unit_id = u.id AND l.status <> 'cancelled' AND app_private.pm_lease_visible(l) ORDER BY l.starts_on DESC NULLS LAST, l.created_at DESC LIMIT 1;
  END IF;
  RETURN jsonb_build_object(
    'buildings', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en), 'name_en', coalesce(nullif(b.name_en, ''), b.name_ar),
        'district', b.district, 'units', count(s.id), 'available', count(s.id) FILTER (WHERE app_private.pm_unit_available(s))) x
        FROM public.app_pm_buildings b JOIN public.app_pm_units s ON s.building_id = b.id AND s.status = 'active' AND s.workspace_id = ws
       WHERE b.workspace_id = ws AND app_private.pm_sees('pm.properties.view', NULL, s.id)
       GROUP BY b.id) y),
    -- Units with no building are offered on their own.
    'unbuilt', (SELECT count(*) FILTER (WHERE app_private.pm_unit_available(s)) FROM public.app_pm_units s
       WHERE s.workspace_id = ws AND s.status = 'active' AND s.building_id IS NULL AND app_private.pm_sees('pm.properties.view', NULL, s.id)),
    -- The available units of one building, or (p_unbuilt, or a unit with no building chosen) of no building.
    'units', CASE WHEN p_building IS NULL AND p_unit IS NULL AND NOT coalesce(p_unbuilt, false) THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id,
        'label', app_private.pm_unit_facts(s)->>'label', 'building_id', s.building_id, 'facts', app_private.pm_unit_facts(s))
        ORDER BY app_private.pm_unit_facts(s)->>'label'), '[]'::jsonb)
      FROM public.app_pm_units s WHERE s.workspace_id = ws AND app_private.pm_unit_available(s) AND app_private.pm_sees('pm.properties.view', NULL, s.id)
       AND (CASE WHEN p_building IS NULL THEN s.building_id IS NULL ELSE s.building_id = p_building END)) END,
    'unit', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'building_id', u.building_id,
      'building', (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = u.building_id),
      'building_en', (SELECT coalesce(nullif(b.name_en, ''), b.name_ar) FROM public.app_pm_buildings b WHERE b.id = u.building_id),
      'available', app_private.pm_unit_available(u), 'occupancy', u.occupancy, 'lease_state', u.lease_state,
      'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
      'my_latest_lease', (SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'created_at', l.created_at)
        FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.created_by = app_private.pm_actor() AND l.status <> 'cancelled'
        ORDER BY l.created_at DESC LIMIT 1)) END,
    'can', jsonb_build_object('approve', app_private.pm_holds('pm.leases.approve'), 'ejar', app_private.pm_holds('pm.ejar.record'),
      'add_person', app_private.pm_holds('pm.parties.manage')));
END $$;

CREATE FUNCTION public.app_pm_lease_create(p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  u public.app_pm_units; l public.app_pm_leases; party uuid := app_private.lz_uuid(p->>'party_id'); terms jsonb; num text; ejar text;
  n int; status_ text := 'submitted'; why text; refused text;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.create_lease');
  SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(p->>'pm_unit_id') AND workspace_id = ws AND status = 'active';
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.pm_lock_unit(u.id);
  SELECT * INTO u FROM public.app_pm_units WHERE id = u.id;
  IF u.occupancy <> 'vacant' THEN RAISE EXCEPTION 'unit_not_vacant: This unit is not recorded as vacant' USING ERRCODE = 'WS409'; END IF;
  IF u.lease_state = 'draft' THEN RAISE EXCEPTION 'unit_has_draft: This unit already has a lease being prepared' USING ERRCODE = 'WS409'; END IF;
  IF u.lease_state IN ('pending', 'active') THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
  IF party IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = party AND z.workspace_id = ws AND z.status = 'active') THEN
    RAISE EXCEPTION 'party_not_found: Choose the tenant' USING ERRCODE = 'WS404';
  END IF;
  terms := app_private.pm_version_check(p);
  ejar := upper(btrim(coalesce(p->>'ejar_number', '')));
  IF ejar <> '' THEN
    PERFORM app_private.pm_require('pm.ejar.record');
    IF ejar !~ '^[0-9A-Z-]{5,30}$' THEN RAISE EXCEPTION 'ejar_number: Write the contract number as Ejar shows it' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.workspace_id = ws AND upper(z.ejar_number) = ejar) THEN
      RAISE EXCEPTION 'ejar_duplicate: Another lease has this Ejar number' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  num := app_private.pm_text(p->>'number', 40);
  IF num IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_leases WHERE workspace_id = ws AND lower(number) = lower(num)) THEN
    RAISE EXCEPTION 'lease_number_taken: Another lease has this number' USING ERRCODE = 'WS409';
  END IF;
  IF num IS NULL THEN
    -- A number of the office's own, L-<year>-<n>, the first one free.
    SELECT count(*) + 1 INTO n FROM public.app_pm_leases WHERE workspace_id = ws AND number ILIKE 'L-' || to_char(app_private.pm_today(), 'YYYY') || '-%';
    LOOP
      num := 'L-' || to_char(app_private.pm_today(), 'YYYY') || '-' || lpad(n::text, 4, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.app_pm_leases WHERE workspace_id = ws AND lower(number) = lower(num));
      n := n + 1;
    END LOOP;
  END IF;
  l := app_private.pm_lease_create(u.id, num, party, terms, NULL);
  UPDATE public.app_pm_lease_versions SET status = 'submitted', submitted_by = actor, submitted_at = now() WHERE id = l.current_version_id;
  PERFORM app_private.pm_log('lease', l.id, 'version_submitted', u.id, jsonb_build_object('version_no', 1, 'direct', true));
  IF app_private.pm_holds('pm.leases.approve') THEN
    BEGIN
      PERFORM app_private.pm_version_approve(l.id, l.current_version_id);
      status_ := 'approved';
    EXCEPTION WHEN SQLSTATE 'WS409' THEN
      -- The unit cannot take this lease yet (no signing authority, or another lease on those days): it waits for approval.
      GET STACKED DIAGNOSTICS why = MESSAGE_TEXT;
      refused := split_part(why, ':', 1);
    END;
  END IF;
  IF status_ = 'approved' AND ejar <> '' THEN
    UPDATE public.app_pm_leases SET ejar_number = ejar, ejar_source = 'typed', ejar_entered_by = actor, ejar_entered_at = now(),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    PERFORM app_private.pm_log('lease', l.id, 'ejar_number_typed', u.id, jsonb_build_object('ejar_number', ejar, 'before', NULL));
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', l.id, 'number', num, 'status', status_, 'not_approved', refused,
    'ejar_recorded', status_ = 'approved' AND ejar <> '');
END $$;

REVOKE ALL ON FUNCTION app_private.pm_unit_available(public.app_pm_units) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_lease_create_options(uuid, uuid, boolean), public.app_pm_lease_create(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_lease_create_options(uuid, uuid, boolean), public.app_pm_lease_create(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
