-- The rent rule: a company setting that warns, or refuses at approval, when a lease's yearly rent is above the unit's last
-- lease rent (owner, 8 Dec 2026, through the coordinator; follow-up 1 of asking rent, review job pm-lease-p13 BW-1).
--
-- Why: Riyadh's rent regulation, approved by the Council of Ministers and in force from 25 September 2025 for five years,
-- freezes rents inside Riyadh's urban boundary: the rent of an existing or new lease may not go above the current one, and a
-- vacant unit let before keeps the total of its last contract registered on Ejar. Breaches can be fined up to a year's rent.
-- The Real Estate General Authority may extend it to other cities. Owner rule: no sign-off gate; the regulation is cited in
-- the setting's help, its worked examples are the tests, and the choices are settings.
--
-- * Setting, in the property workspace's settings under rent_ceiling: {mode, scope}.
--     mode  'warn' (default): the lease forms say when the rent is above the last lease rent; approval goes ahead and the
--           lease's history records approved_above_ceiling.  'refuse': as warn, and approval in the app is refused
--           (rent_above_ceiling, WS409); a create by an approver is saved and waits for approval with that reason, as
--           other approval refusals do.  'off': nothing.
--     scope 'riyadh' (default): units whose building's city is Riyadh (الرياض, Riyadh, Riyad, Ar-Riyad, RUH, as a whole word, not Riyadh Al Khabra), and
--           units whose city is not written: those are warned with their own words (write the building's city) and never
--           refused, so an unknown city is neither let through unseen nor blocked.  'all': every unit (when the rule
--           reaches other cities).
--     from  '2025-09-25' (the day the rule came into force): a lease starting earlier is not checked.
-- * The ceiling of a lease: an amendment's is the lease's approved rent; a new lease's is the rent of the unit's latest
--   approved, running, ended or terminated lease that started before it. A unit never let has none (rent by agreement).
--   A lease approved above its ceiling (warn mode) passes that ceiling on, not its own higher rent (BW-RC-1), read from its
--   approved_above_ceiling history. Every lease of the unit counts, whoever may see it: the rule is about the unit.
-- * app_pm_lease_rent_ceiling(p_lease): the rule for the lease's waiting version, so the approver and the version editor
--   see the same line as the forms (pm.leasing.view and the lease visible, as app_pm_lease).
-- * Permission pm.settings.rent_ceiling (Property): see and change the rule. Seeded to the holders of pm.settings, so no
--   one's access changes. app_pm_rent_ceiling_rule() reads it; app_pm_rent_ceiling_save(p_payload) changes it, with the
--   value read ({mode, scope, expected: {mode, scope}}, WS409 stale), audit and history.
-- * pm_version_approve: the body of 20261206200000 with the check. The lease create options and the vacant-unit request
--   return rent_ceiling {mode, scope, applies, ceiling, ceiling_lease}: the bodies of 20261208610000 with that key.
--
-- Additive and backward compatible: one key, helpers, two new functions, three replaced bodies. No table changed, no
-- company data. With no setting saved every company is on warn, which only adds a line to the forms and a history entry.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.settings.rent_ceiling', 'property', false, false, 'See and change the rent rule (rent above the last lease), on the Settings page', 'عرض وتغيير قاعدة الإيجار (إيجار أعلى من آخر عقد) في صفحة الإعدادات', 29)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'pm.settings.rent_ceiling', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE rp.permission_key = 'pm.settings' AND rp.scope <> 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the rule and the ceiling
CREATE OR REPLACE FUNCTION app_private.pm_rent_ceiling_rule() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT '{"mode": "warn", "scope": "riyadh", "from": "2025-09-25"}'::jsonb
      || coalesce((SELECT w.settings->'property'->'rent_ceiling' FROM public.app_workspaces w WHERE w.id = app_private.pm_ws()
                    AND jsonb_typeof(w.settings->'property'->'rent_ceiling') = 'object'), '{}'::jsonb) $$;

-- Whether a written city is Riyadh, as a whole name (not «رياض الخبراء»); NULL when none is written.
CREATE OR REPLACE FUNCTION app_private.pm_city_is_riyadh(p_city text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  -- A whole word anywhere («مدينة الرياض», "KSA - Riyadh"), but not Riyadh Al Khabra in Qassim (BW-RC-8).
  SELECT CASE WHEN app_private.pm_norm(p_city) IS NULL THEN NULL
              ELSE (app_private.pm_norm(p_city) ~ '(^| )(((ar|al) )?riyadh?|ruh|الرياض)( |$)' OR app_private.pm_norm(p_city) = 'رياض')
               AND app_private.pm_norm(p_city) !~ '(رياض|riyadh?) (ال)?خبراء|riyadh? (al |el |ar )?khabra' END $$;

-- Whether the unit's building is in Riyadh: true, false, or NULL when no city is written (or the unit has no building).
CREATE OR REPLACE FUNCTION app_private.pm_unit_in_riyadh(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_city_is_riyadh(b.city)
    FROM public.app_pm_units u LEFT JOIN public.app_pm_buildings b ON b.id = u.building_id WHERE u.id = p_unit $$;

-- What a lease passes on as a ceiling: its approved rent (not p_skip, the version being approved), or a lower ceiling it was
-- approved above (BW-RC-1).
CREATE OR REPLACE FUNCTION app_private.pm_lease_cap(p_lease uuid, p_skip uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT least(
    (SELECT v.annual_rent FROM public.app_pm_lease_versions v WHERE v.lease_id = p_lease AND v.status = 'approved'
        AND v.id IS DISTINCT FROM p_skip ORDER BY v.version_no DESC LIMIT 1),
    (SELECT min((g.details->>'ceiling')::numeric) FROM public.app_pm_log g WHERE g.entity = 'lease' AND g.entity_id = p_lease
        AND g.action = 'approved_above_ceiling' AND g.details->>'ceiling' ~ '^[0-9]+(\.[0-9]+)?$')) $$;

-- The rule and the ceiling for a lease of a unit. p_lease/p_version: the lease and the version being approved (an amendment's
-- ceiling is the lease's approved rent); NULL for a new lease not saved yet, which is taken to start today.
CREATE OR REPLACE FUNCTION app_private.pm_rent_ceiling(p_unit uuid, p_lease uuid, p_version uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rule jsonb := app_private.pm_rent_ceiling_rule(); rent numeric; num text; amend boolean := false; starts date; prior uuid;
  in_riyadh boolean := app_private.pm_unit_in_riyadh(p_unit); in_force boolean; unknown boolean;
BEGIN
  SELECT v.starts_on INTO starts FROM public.app_pm_lease_versions v WHERE v.id = p_version;
  starts := coalesce(starts, current_date);
  in_force := starts >= coalesce(CASE WHEN rule->>'from' ~ '^\d{4}-\d{2}-\d{2}$' THEN (rule->>'from')::date END, date '2025-09-25');
  IF p_lease IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_lease_versions v WHERE v.lease_id = p_lease AND v.status = 'approved'
       AND v.id IS DISTINCT FROM p_version) THEN
    amend := true; prior := p_lease;
    rent := app_private.pm_lease_cap(p_lease, p_version);
  ELSE
    SELECT l.id INTO prior FROM public.app_pm_leases l JOIN public.app_pm_lease_versions v ON v.id = l.current_version_id
     WHERE l.pm_unit_id = p_unit AND l.id IS DISTINCT FROM p_lease AND l.status IN ('approved', 'active', 'ended', 'terminated')
       AND v.status = 'approved' AND (p_version IS NULL OR l.starts_on < starts)
     ORDER BY l.starts_on DESC NULLS LAST, l.created_at DESC LIMIT 1;
    rent := app_private.pm_lease_cap(prior, NULL);
  END IF;
  SELECT l.number INTO num FROM public.app_pm_leases l WHERE l.id = prior;
  unknown := rule->>'scope' <> 'all' AND in_riyadh IS NULL;
  RETURN jsonb_build_object('mode', rule->>'mode', 'scope', rule->>'scope', 'from', rule->>'from',
    'applies', rule->>'mode' <> 'off' AND in_force AND (rule->>'scope' = 'all' OR coalesce(in_riyadh, true)),
    'refuses', rule->>'mode' = 'refuse' AND NOT unknown, 'city_unknown', unknown,
    'ceiling', rent, 'ceiling_lease', num, 'amendment', amend);
END $$;

-- The rule for a lease's waiting version (draft or sent for approval), for the approver and the version editor (BW-RC-2).
CREATE OR REPLACE FUNCTION public.app_pm_lease_rent_ceiling(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; waiting public.app_pm_lease_versions;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO waiting FROM public.app_pm_lease_versions v WHERE v.lease_id = l.id AND v.status IN ('draft', 'submitted') ORDER BY v.version_no DESC LIMIT 1;
  RETURN (app_private.pm_rent_ceiling(l.pm_unit_id, l.id, waiting.id) - 'ceiling_lease') || jsonb_build_object('version_id', waiting.id, 'annual_rent', waiting.annual_rent);
END $$;

-- ---------------------------------------------------------------- read and save the rule
CREATE OR REPLACE FUNCTION public.app_pm_rent_ceiling_rule() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.settings.rent_ceiling');
  RETURN app_private.pm_rent_ceiling_rule() || jsonb_build_object('can_change', true);
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_rent_ceiling_save(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.pm_actor(); cur jsonb; next_ jsonb; ws uuid := app_private.pm_ws();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.settings.rent_ceiling');
  IF coalesce(p->>'mode', '') NOT IN ('off', 'warn', 'refuse') OR coalesce(p->>'scope', '') NOT IN ('riyadh', 'all') THEN
    RAISE EXCEPTION 'rent_ceiling_invalid: Choose what the rule does and where it applies' USING ERRCODE = 'WS422';
  END IF;
  PERFORM 1 FROM public.app_workspaces WHERE id = ws FOR UPDATE;
  cur := app_private.pm_rent_ceiling_rule();
  IF jsonb_typeof(p->'expected') <> 'object' OR p->'expected'->>'mode' IS DISTINCT FROM cur->>'mode' OR p->'expected'->>'scope' IS DISTINCT FROM cur->>'scope' THEN
    RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409';
  END IF;
  next_ := jsonb_build_object('mode', p->>'mode', 'scope', p->>'scope');
  IF next_ <> jsonb_build_object('mode', cur->>'mode', 'scope', cur->>'scope') THEN
    UPDATE public.app_workspaces SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{property}',
        coalesce(settings->'property', '{}'::jsonb) || jsonb_build_object('rent_ceiling', next_)), updated_at = now() WHERE id = ws;
    INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (actor, ws, 'property_rent_ceiling_save', next_);
    PERFORM app_private.pm_log('settings', ws, 'rent_ceiling_saved', NULL, jsonb_build_object('before', jsonb_build_object('mode', cur->>'mode', 'scope', cur->>'scope'), 'after', next_));
  END IF;
  RETURN app_private.pm_rent_ceiling_rule() || jsonb_build_object('can_change', true);
END $$;

-- ---------------------------------------------------------------- approval, with the rule
-- The body of 20261206200000_pm_lease_create_direct.sql with the rent rule after the signing-authority check.
CREATE OR REPLACE FUNCTION app_private.pm_version_approve(p_lease uuid, p_version uuid, p_source text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v public.app_pm_lease_versions; clash text; terms jsonb; ceiling jsonb; above boolean := false;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease FOR UPDATE;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = p_version AND lease_id = p_lease FOR UPDATE;
  PERFORM app_private.pm_lock_unit(l.pm_unit_id);
  clash := app_private.pm_lease_overlap(l.pm_unit_id, l.id, v.starts_on, v.ends_on);
  IF clash IS NOT NULL THEN RAISE EXCEPTION 'lease_overlap: Lease % already holds this unit on some of these days', clash USING ERRCODE = 'WS409'; END IF;
  IF p_source = 'app' THEN
    terms := app_private.pm_unit_agreement(l.pm_unit_id, v.starts_on)->'terms';
    IF terms IS NULL OR NOT coalesce((terms->>'can_sign_leases')::boolean, false) THEN
      RAISE EXCEPTION 'no_lease_authority: No active agreement lets the office sign leases for this unit' USING ERRCODE = 'WS409';
    END IF;
    -- The rent rule (20261208620000): in refuse mode a yearly rent above the unit's last lease rent is not approved; in warn
    -- mode it is approved and the history says so. Imports (p_source 'import') are registered contracts and pass as before.
    ceiling := app_private.pm_rent_ceiling(l.pm_unit_id, l.id, v.id);
    IF (ceiling->>'applies')::boolean AND ceiling->>'ceiling' IS NOT NULL AND v.annual_rent > (ceiling->>'ceiling')::numeric THEN
      IF (ceiling->>'refuses')::boolean THEN
        RAISE EXCEPTION 'rent_above_ceiling: The yearly rent % is above %, the unit''s last lease rent', v.annual_rent, ceiling->>'ceiling' USING ERRCODE = 'WS409';
      END IF;
      above := true;
    END IF;
  END IF;
  UPDATE public.app_pm_lease_versions SET status = 'superseded' WHERE lease_id = l.id AND status = 'approved' AND id <> v.id;
  UPDATE public.app_pm_lease_versions SET status = 'approved', decided_by = app_private.pm_actor(), decided_at = now() WHERE id = v.id;
  UPDATE public.app_pm_leases SET current_version_id = v.id, starts_on = v.starts_on, ends_on = v.ends_on,
    status = CASE WHEN status = 'draft' THEN 'approved' ELSE status END, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now()
   WHERE id = l.id;
  PERFORM app_private.pm_refresh_lease_state(l.pm_unit_id);
  PERFORM app_private.pm_log('lease', l.id, 'version_approved', l.pm_unit_id, jsonb_build_object('version_no', v.version_no, 'annual_rent', v.annual_rent,
    'starts_on', v.starts_on, 'ends_on', v.ends_on), v.reason, p_source);
  IF above THEN
    PERFORM app_private.pm_log('lease', l.id, 'approved_above_ceiling', l.pm_unit_id, jsonb_build_object('annual_rent', v.annual_rent,
      'ceiling', (ceiling->>'ceiling')::numeric, 'ceiling_lease', ceiling->>'ceiling_lease', 'city_unknown', (ceiling->>'city_unknown')::boolean), NULL, p_source);
  END IF;
  IF p_source = 'app' AND coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false) THEN
    PERFORM app_private.pm_dues_generate(l.id);
  END IF;
END $$;

-- ---------------------------------------------------------------- the forms' reads, with the rule
-- The body of 20261208610000_pm_unit_asking_rent.sql with rent_ceiling in the chosen unit.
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
      'rent_ceiling', app_private.pm_rent_ceiling(u.id, NULL, NULL) - 'ceiling_lease', 'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_.starts_on, 'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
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
    'rent_ceiling', app_private.pm_rent_ceiling(u.id, NULL, NULL) - 'ceiling_lease', 'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_.starts_on, 'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
    'open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_by', a.created_by, 'party', (SELECT app_private.pm_party_name(x) FROM public.app_pm_parties x WHERE x.id = a.party_id),
        'created_at', a.created_at) FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted'
        -- The same visibility as the leasing feed's applications (which name the applicant).
        AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id)
      ORDER BY a.created_at DESC LIMIT 1),
    'my_open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_at', a.created_at)
      FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted' AND a.created_by = app_private.pm_actor()
      ORDER BY a.created_at DESC LIMIT 1));
END $$;

REVOKE ALL ON FUNCTION app_private.pm_rent_ceiling_rule(), app_private.pm_city_is_riyadh(text), app_private.pm_unit_in_riyadh(uuid),
  app_private.pm_lease_cap(uuid, uuid), app_private.pm_rent_ceiling(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_rent_ceiling_rule(), public.app_pm_rent_ceiling_save(jsonb), public.app_pm_lease_rent_ceiling(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_rent_ceiling_rule(), public.app_pm_rent_ceiling_save(jsonb), public.app_pm_lease_rent_ceiling(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
