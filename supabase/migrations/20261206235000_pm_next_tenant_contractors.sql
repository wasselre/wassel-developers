-- Next tenant and contractors in People (coordinator-approved, 6 Dec 2026).
--
-- 1. Next tenant (owner decision #4). «إنشاء عقد» also offers a unit whose last approved or running lease ends within
--    the workspace's next-tenant window, so the next lease is agreed before the unit empties. The window is a property
--    setting, next_tenant_days (default 90, 0 to 365), saved with the other property settings under pm.settings.
--    The new lease must start after the day the unit becomes free; the database refuses an earlier start
--    (starts_before_free), and the overlap check at approval stays as a second wall. A unit with a lease being prepared
--    (a draft, also one for the next tenant) is refused as before (unit_has_draft). Same key pm.leasing.create_lease.
--    A lease ended or terminated early still holds the unit until its tenant moves out, so the next lease can be lined up
--    from its end day, and approval's overlap check counts it too.
-- 2. Contractors in People (BW-D-03, option B). At own or team scope, pm_party_visible and the set-based
--    app_pm_parties also show a contractor on a repair of a unit, or of a building for a building-level repair, that
--    the person (or, for team, their team) manages: the unit's manager, else its building's. A cancelled repair does not
--    count. No new key.
--
-- Additive and backward compatible: no table change, no company data; functions keep their signatures.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- the window setting
-- The same defaults as 20261103100000_property_management_foundations.sql, plus next_tenant_days.
CREATE OR REPLACE FUNCTION app_private.pm_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT '{"rent_enabled": false, "rent_rules_note": "", "portals": {"owner": false, "tenant": false, "contractor": false},
           "ejar_mode": "manual", "reminder_days": [3, 0], "lease_notice_days": 60, "agreement_notice_days": 60,
           "next_tenant_days": 90}'::jsonb
      || coalesce((SELECT w.settings->'property' FROM public.app_workspaces w WHERE w.id = app_private.pm_ws()), '{}'::jsonb) $$;

-- The same save as 20261205140000_pm_contract_requests.sql, plus next_tenant_days.
CREATE OR REPLACE FUNCTION public.app_pm_settings_save(p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_settings, '{}'::jsonb); cur jsonb := app_private.pm_settings(); k text; d jsonb; n numeric; before jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.settings');
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('rent_enabled', 'rent_rules_note', 'portals', 'reminder_days', 'lease_notice_days', 'agreement_notice_days', 'contract_clauses',
                 'next_tenant_days') THEN
      RAISE EXCEPTION 'settings_key: Only property settings can be saved' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF p ? 'rent_enabled' AND jsonb_typeof(p->'rent_enabled') <> 'boolean' THEN RAISE EXCEPTION 'rules_switch: Choose yes or no' USING ERRCODE = 'WS422'; END IF;
  -- Rent and owner money go on only with the accountant's rules written down (plan, stage 3).
  IF coalesce((p->>'rent_enabled')::boolean, false) AND char_length(btrim(coalesce(p->>'rent_rules_note', cur->>'rent_rules_note', ''))) < 20 THEN
    RAISE EXCEPTION 'rent_rules_required: Write who approved the posting rules, and when, before rent goes on' USING ERRCODE = 'WS409';
  END IF;
  IF p ? 'portals' THEN
    d := p->'portals';
    IF jsonb_typeof(d) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(d) e WHERE e.key NOT IN ('owner', 'tenant', 'contractor') OR jsonb_typeof(e.value) <> 'boolean') THEN
      RAISE EXCEPTION 'rules_switch: Choose yes or no' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'reminder_days' AND (jsonb_typeof(p->'reminder_days') <> 'array' OR jsonb_array_length(p->'reminder_days') > 6
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'reminder_days') x WHERE jsonb_typeof(x) <> 'number' OR (x::text)::numeric NOT BETWEEN 0 AND 60 OR (x::text)::numeric <> trunc((x::text)::numeric))) THEN
    RAISE EXCEPTION 'rules_reminder_days: Reminder days are up to six whole numbers from 0 to 60' USING ERRCODE = 'WS422';
  END IF;
  FOREACH k IN ARRAY ARRAY['lease_notice_days', 'agreement_notice_days'] LOOP
    IF p ? k THEN
      n := app_private.pm_num(p->>k);
      IF n IS NULL OR n <> trunc(n) OR n NOT BETWEEN 0 AND 365 THEN RAISE EXCEPTION 'rules_notice_days: Notice days are 0 to 365' USING ERRCODE = 'WS422'; END IF;
    END IF;
  END LOOP;
  IF p ? 'next_tenant_days' THEN
    n := app_private.pm_num(p->>'next_tenant_days');
    IF jsonb_typeof(p->'next_tenant_days') <> 'number' OR n IS NULL OR n <> trunc(n) OR n NOT BETWEEN 0 AND 365 THEN
      RAISE EXCEPTION 'rules_next_tenant_days: The days before a unit is free are 0 to 365' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'contract_clauses' AND (jsonb_typeof(p->'contract_clauses') <> 'string' OR char_length(p->>'contract_clauses') > 20000) THEN
    RAISE EXCEPTION 'rules_contract_clauses: The standard clauses are text of up to 20,000 characters' USING ERRCODE = 'WS422';
  END IF;
  SELECT settings->'property' INTO before FROM public.app_workspaces WHERE id = app_private.pm_ws() FOR UPDATE;
  UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('property', coalesce(before, '{}'::jsonb) || p), updated_at = now() WHERE id = app_private.pm_ws();
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (app_private.pm_actor(), app_private.pm_ws(), 'property_settings_save', p);
  PERFORM app_private.pm_log('settings', app_private.pm_ws(), 'settings_saved', NULL, jsonb_build_object('before', before, 'after', p));
  RETURN app_private.pm_settings();
END $$;

-- ---------------------------------------------------------------- next tenant
-- The leases that still hold a unit: approved or running, and one already ended or terminated (often early, on notice)
-- whose tenant has not moved out yet (BW-1).
CREATE OR REPLACE FUNCTION app_private.pm_lease_holds_unit(l public.app_pm_leases) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.status IN ('approved', 'active') OR (l.status IN ('ended', 'terminated') AND l.moved_out_at IS NULL) $$;

-- The day a unit held by a lease becomes free: the day after the last such lease ends (its ended_on when ended early).
-- An ended lease with no move-out recorded holds it only while the unit is not recorded vacant (older leases and imports
-- often have no move-out). NULL when none holds it, when one has no end, or when a lease is being prepared on it.
CREATE OR REPLACE FUNCTION app_private.pm_unit_free_from(u public.app_pm_units) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN u.status <> 'active' OR EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.status = 'draft') THEN NULL
    ELSE (SELECT max(coalesce(l.ended_on, l.ends_on)) + 1 FROM public.app_pm_leases l
           WHERE l.pm_unit_id = u.id AND (l.status IN ('approved', 'active') OR (app_private.pm_lease_holds_unit(l) AND u.occupancy <> 'vacant'))
          HAVING count(*) > 0 AND bool_and(coalesce(l.ended_on, l.ends_on) IS NOT NULL)) END
$$;

-- The same overlap as 20261103100200_property_management_leasing.sql, plus a lease ended or terminated whose tenant has
-- not moved out while the unit is not recorded vacant: until the keys are back it holds the unit up to its end day (BW-1),
-- by the same rule as pm_unit_free_from, so an old import on a vacant unit blocks nothing (BW-R2).
CREATE OR REPLACE FUNCTION app_private.pm_lease_overlap(p_unit uuid, p_lease uuid, p_from date, p_to date) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.number FROM public.app_pm_leases l
   WHERE l.pm_unit_id = p_unit AND l.id <> p_lease
     AND (l.status IN ('approved', 'active') OR (app_private.pm_lease_holds_unit(l)
          AND EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = p_unit AND u.occupancy <> 'vacant')))
     AND l.starts_on <= p_to AND coalesce(l.ended_on, l.ends_on) >= p_from
   ORDER BY l.starts_on LIMIT 1 $$;

-- The window, in days, before a unit becomes free in which the next lease can be made.
CREATE OR REPLACE FUNCTION app_private.pm_next_tenant_days() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT least(greatest(coalesce(app_private.pm_num(app_private.pm_settings()->>'next_tenant_days'), 90), 0), 365)::integer $$;

-- A unit freeing within the window: its free day, else NULL. Only while its lease still runs to today or later: a tenant
-- who stayed past the end is not lined up behind (RV-01); that lease is ended first. Today is read once by the caller.
CREATE OR REPLACE FUNCTION app_private.pm_unit_freeing(u public.app_pm_units, p_today date, p_days integer) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT f FROM (SELECT app_private.pm_unit_free_from(u) AS f) x WHERE f IS NOT NULL AND f > p_today AND f - 1 <= p_today + p_days $$;

-- The same options as 20261206200000_pm_lease_create_direct.sql. Each building also counts its units freeing within
-- the window (`soon`), the unit list adds them with `free_from`, and the chosen unit says when it is free.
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
      'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
      'my_latest_lease', (SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'created_at', l.created_at,
          'party_id', (SELECT lp.party_id FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'tenant' ORDER BY lp.party_id LIMIT 1))
        FROM public.app_pm_leases l WHERE l.pm_unit_id = u.id AND l.created_by = app_private.pm_actor() AND l.status <> 'cancelled'
        ORDER BY l.created_at DESC LIMIT 1)) END,
    'can', jsonb_build_object('approve', app_private.pm_holds('pm.leases.approve'), 'ejar', app_private.pm_holds('pm.ejar.record'),
      'add_person', app_private.pm_holds('pm.parties.manage')));
END $$;

-- The same create as 20261206200000_pm_lease_create_direct.sql, with the next-tenant rule in the unit checks.
CREATE OR REPLACE FUNCTION public.app_pm_lease_create(p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  u public.app_pm_units; l public.app_pm_leases; party uuid := app_private.lz_uuid(p->>'party_id'); terms jsonb; num text; ejar text;
  n int; status_ text := 'submitted'; why text; refused text; free_from date;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.create_lease');
  -- The person must be able to open the lease they create (as lease_draft and version_approve require).
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(p->>'pm_unit_id') AND workspace_id = ws AND status = 'active';
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.pm_lock_unit(u.id);
  SELECT * INTO u FROM public.app_pm_units WHERE id = u.id;
  -- A lease being prepared on the unit, also one for the next tenant while the current one runs.
  IF u.lease_state = 'draft' OR EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.pm_unit_id = u.id AND z.status = 'draft') THEN
    RAISE EXCEPTION 'unit_has_draft: This unit already has a lease being prepared' USING ERRCODE = 'WS409';
  END IF;
  -- Held by a lease: approved or running, or ended with the tenant still recorded in the unit (BW-1).
  IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.pm_unit_id = u.id
              AND (z.status IN ('approved', 'active') OR (app_private.pm_lease_holds_unit(z) AND u.occupancy <> 'vacant'))) THEN
    -- The next tenant: only within the window, and starting after the unit is free.
    free_from := app_private.pm_unit_freeing(u, app_private.pm_today(), app_private.pm_next_tenant_days());
    IF free_from IS NULL THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
    IF app_private.pm_date(p->>'starts_on') < free_from THEN
      RAISE EXCEPTION 'starts_before_free: The new lease must start on or after %, the day the unit is free', to_char(free_from, 'YYYY-MM-DD') USING ERRCODE = 'WS409';
    END IF;
  ELSE
    IF u.occupancy <> 'vacant' THEN RAISE EXCEPTION 'unit_not_vacant: This unit is not recorded as vacant' USING ERRCODE = 'WS409'; END IF;
    IF u.lease_state IN ('pending', 'active') THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
  END IF;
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
    -- One numbering at a time per workspace, so two creates on different units never pick the same number.
    PERFORM pg_advisory_xact_lock(hashtext('pm_lease_number:' || ws::text));
    SELECT count(*) + 1 INTO n FROM public.app_pm_leases WHERE workspace_id = ws AND number ILIKE 'L-' || to_char(app_private.pm_today(), 'YYYY') || '-%';
    LOOP
      num := 'L-' || to_char(app_private.pm_today(), 'YYYY') || '-' || lpad(n::text, 4, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.app_pm_leases WHERE workspace_id = ws AND lower(number) = lower(num));
      n := n + 1;
    END LOOP;
  END IF;
  l := app_private.pm_lease_create(u.id, num, party, terms, NULL);
  UPDATE public.app_pm_lease_versions SET status = 'submitted', submitted_by = actor, submitted_at = now() WHERE id = l.current_version_id;
  PERFORM app_private.pm_log('lease', l.id, 'version_submitted', u.id, jsonb_build_object('version_no', 1, 'direct', true, 'next_tenant', free_from IS NOT NULL));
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
    'ejar_recorded', status_ = 'approved' AND ejar <> '', 'free_from', free_from);
END $$;

-- ---------------------------------------------------------------- contractors in People (BW-D-03, option B)
CREATE INDEX IF NOT EXISTS app_pm_requests_contractor ON public.app_pm_requests(contractor_party_id) WHERE contractor_party_id IS NOT NULL;

-- The same rules as 20261103100200_property_management_leasing.sql, plus a contractor on a repair the person (or their
-- team) manages. app_pm_parties below applies the same rules to the list; a change to one must be made to both.
CREATE OR REPLACE FUNCTION app_private.pm_party_visible(p_party public.app_pm_parties) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE sc text := app_private.pm_scope('pm.parties.view'); me uuid;
BEGIN
  IF sc = 'all' THEN RETURN true; END IF;
  IF sc = 'none' THEN RETURN false; END IF;
  me := app_private.pm_actor();
  IF p_party.created_by = me THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', NULL, o.pm_unit_id))
      OR EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
                  WHERE lp.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', NULL, l.pm_unit_id))
      OR EXISTS (SELECT 1 FROM public.app_pm_enquiries e WHERE e.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', e.assigned_to, e.pm_unit_id))
      -- A contractor on a repair of a unit they manage, or of a building they manage for a building-level repair.
      OR (p_party.is_contractor AND me IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_requests r
            LEFT JOIN public.app_pm_buildings b ON r.pm_unit_id IS NULL AND b.id = r.building_id
           WHERE r.contractor_party_id = p_party.id AND r.workspace_id = p_party.workspace_id AND r.status <> 'cancelled'
             AND CASE WHEN r.pm_unit_id IS NOT NULL THEN app_private.pm_sees('pm.parties.view', NULL, r.pm_unit_id)
                      ELSE b.manager_user_id = me OR (sc = 'team' AND b.manager_user_id = ANY(ARRAY(SELECT app_private.team_user_ids(p_party.workspace_id)))) END));
END $$;

-- The same list as 20261206200000_pm_lease_create_direct.sql, plus contractors on repairs of managed units and buildings.
CREATE OR REPLACE FUNCTION public.app_pm_parties(p_filters jsonb DEFAULT '{}', p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); needle text := lower(btrim(coalesce(f->>'q', '')));
  digits text := regexp_replace(translate(coalesce(f->>'q', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g'); total integer; rows jsonb;
  sc text; me uuid; team uuid[] := '{}'; mine uuid[] := '{}'; my_buildings uuid[] := '{}'; ws uuid; ident boolean; manage boolean; reader boolean;
BEGIN
  PERFORM app_private.pm_require('pm.parties.view');
  ws := app_private.pm_ws(); sc := app_private.pm_scope('pm.parties.view'); me := app_private.pm_actor();
  ident := app_private.pm_holds('pm.parties.identity'); manage := app_private.pm_holds('pm.parties.manage');
  reader := app_private.is_system_owner() OR app_private.party_reader();
  IF sc NOT IN ('all', 'none') AND me IS NOT NULL THEN
    IF sc = 'team' THEN team := ARRAY(SELECT app_private.team_user_ids(ws)); END IF;
    -- The units this person (or, for team, their team) manages: the unit's manager, else its building's.
    mine := ARRAY(SELECT u.id FROM public.app_pm_units u LEFT JOIN public.app_pm_buildings b ON b.id = u.building_id
                   WHERE coalesce(u.manager_user_id, b.manager_user_id) = me
                      OR (sc = 'team' AND coalesce(u.manager_user_id, b.manager_user_id) = ANY(team)));
    -- The buildings they manage, for repairs of a building as a whole.
    my_buildings := ARRAY(SELECT b.id FROM public.app_pm_buildings b WHERE b.workspace_id = ws
                           AND (b.manager_user_id = me OR (sc = 'team' AND b.manager_user_id = ANY(team))));
  END IF;
  WITH seen AS (
    SELECT p.* FROM public.app_pm_parties p
     WHERE p.workspace_id = ws AND (p.status = 'active' OR coalesce(f->>'archived', '') = 'true')
       AND (sc = 'all' OR (sc <> 'none' AND (p.created_by = me
         OR EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p.id AND o.pm_unit_id = ANY(mine))
         OR EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
                     WHERE lp.party_id = p.id AND l.pm_unit_id = ANY(mine))
         OR EXISTS (SELECT 1 FROM public.app_pm_enquiries e WHERE e.party_id = p.id
                     AND (e.assigned_to = me OR (sc = 'team' AND e.assigned_to = ANY(team)) OR e.pm_unit_id = ANY(mine)))
         OR (p.is_contractor AND EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.contractor_party_id = p.id AND r.workspace_id = ws AND r.status <> 'cancelled'
                     AND (r.pm_unit_id = ANY(mine) OR (r.pm_unit_id IS NULL AND r.building_id = ANY(my_buildings))))))))
       AND (needle = '' OR position(needle IN lower(coalesce(p.name_ar, '') || ' ' || coalesce(p.name_en, '') || ' ' || coalesce(p.email, ''))) > 0
         OR (char_length(digits) >= 4 AND coalesce(p.phone, '') LIKE '%' || digits || '%'))),
  roled AS (SELECT s.*, app_private.pm_party_roles(s.id) AS roles FROM seen s),
  picked AS (SELECT * FROM roled WHERE nullif(f->>'role', '') IS NULL OR (f->>'role') = ANY(roles)),
  page AS (SELECT k.id, k.roles, app_private.pm_party_name(x) AS nm FROM picked k JOIN public.app_pm_parties x ON x.id = k.id
            ORDER BY 3, 1 LIMIT least(greatest(coalesce(p_limit, 200), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0))
  SELECT (SELECT count(*) FROM picked),
    (SELECT coalesce(jsonb_agg(app_private.pm_party_json(x, g.roles, ident, manage, reader) ORDER BY g.nm, x.id), '[]'::jsonb)
       FROM page g JOIN public.app_pm_parties x ON x.id = g.id)
  INTO total, rows;
  RETURN jsonb_build_object('total', coalesce(total, 0), 'parties', rows, 'can', jsonb_build_object('manage', manage, 'identity', ident));
END $$;

REVOKE ALL ON FUNCTION app_private.pm_lease_holds_unit(public.app_pm_leases), app_private.pm_unit_free_from(public.app_pm_units), app_private.pm_next_tenant_days(),
  app_private.pm_unit_freeing(public.app_pm_units, date, integer) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
