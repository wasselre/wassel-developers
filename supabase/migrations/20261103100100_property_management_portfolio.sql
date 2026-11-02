-- Property management, stage 1: the portfolio (owner, 2026-11-02; docs/property-management.md).
--
-- The checked doors to people, buildings, managed units, ownership and management
-- agreements, over the tables of 20261103100000. Every read applies the caller's scope;
-- every write checks its own permission, logs to app_pm_log and refuses with a WS4xx code.
--
-- Rental states follow the plan's rule: a unit becomes vacant, ready or published only
-- through a recorded step, and app_private.pm_state_blockers names what stops it. The
-- leasing and maintenance migrations replace that function to add their own blockers
-- (a lease still running, keys not returned, a blocking repair).
--
-- A developer's unit is read, never written: its number, project and sales status come from
-- its record, and nothing here touches unit_status. Additive and backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- reading a unit
-- The facts of a managed unit, from the developer's record when it has one.
CREATE FUNCTION app_private.pm_unit_facts(p_unit public.app_pm_units) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.records; proj public.records; b public.app_pm_buildings; label text;
BEGIN
  IF p_unit.inventory_unit_id IS NOT NULL THEN
    SELECT * INTO r FROM public.records WHERE id = p_unit.inventory_unit_id;
    SELECT * INTO proj FROM public.records WHERE id = coalesce(app_private.inventory_id(r.data->'project_master_id'), app_private.inventory_id(r.data->'project_id'));
  END IF;
  IF p_unit.building_id IS NOT NULL THEN SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_unit.building_id; END IF;
  label := coalesce(p_unit.label, nullif(r.data->>'unit_code', ''),
    CASE WHEN nullif(r.data->>'unit_number', '') IS NOT NULL THEN coalesce(proj.data->>'project_name' || ' · ', '') || (r.data->>'unit_number') END,
    p_unit.id::text);
  RETURN jsonb_build_object(
    'label', label,
    'unit_number', coalesce(p_unit.unit_number, r.data->>'unit_number'),
    'floor', coalesce(p_unit.floor, r.data->>'floor'),
    'area', coalesce(p_unit.area, app_private.pm_num(r.data->>'unit_area')),
    'bedrooms', coalesce(p_unit.bedrooms, app_private.pm_num(r.data->>'bedrooms')::integer),
    'unit_type', coalesce(p_unit.unit_type, r.data->>'unit_type'),
    'building', CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en),
      'name_en', coalesce(nullif(b.name_en, ''), b.name_ar), 'number', b.building_number) END,
    'building_number', coalesce(b.building_number, r.data->>'building_number', r.data->>'building'),
    'project', CASE WHEN proj.id IS NULL THEN NULL ELSE jsonb_build_object('id', proj.id, 'name', proj.data->>'project_name') END,
    'inventory', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'code', r.data->>'unit_code',
      -- Read only: the sales side keeps it (app_inventory_action).
      'sales_status', r.data->>'unit_status') END);
END $$;

-- Owners on a day, with their shares.
CREATE FUNCTION app_private.pm_unit_owners(p_unit uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('ownership_id', o.id, 'party_id', p.id, 'name', app_private.pm_party_name(p),
      'share', o.share, 'since', o.effective_from, 'until', o.effective_to) ORDER BY o.share DESC, o.effective_from, p.id), '[]'::jsonb)
    FROM public.app_pm_ownership o JOIN public.app_pm_parties p ON p.id = o.party_id
   WHERE o.pm_unit_id = p_unit AND o.effective_from <= coalesce(p_day, app_private.pm_today())
     AND (o.effective_to IS NULL OR o.effective_to >= coalesce(p_day, app_private.pm_today())) $$;

-- The active agreement covering a unit on a day, with the terms in force then.
CREATE FUNCTION app_private.pm_unit_agreement(p_unit uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', a.id, 'number', a.number, 'status', a.status, 'starts_on', a.starts_on, 'ends_on', a.ends_on,
      'terms', (SELECT to_jsonb(t) - 'agreement_id' FROM public.app_pm_agreement_terms t
        WHERE t.agreement_id = a.id AND t.status = 'approved' AND t.effective_from <= coalesce(p_day, app_private.pm_today())
        ORDER BY t.effective_from DESC LIMIT 1))
    FROM public.app_pm_agreements a JOIN public.app_pm_agreement_units au ON au.agreement_id = a.id AND au.pm_unit_id = p_unit
   WHERE a.status = 'active' AND a.starts_on <= coalesce(p_day, app_private.pm_today())
     AND (a.ends_on IS NULL OR a.ends_on >= coalesce(p_day, app_private.pm_today()))
   ORDER BY a.starts_on DESC LIMIT 1 $$;

-- What stops a state change, as stable codes the screen words. The leasing and
-- maintenance migrations replace this to add their own reasons.
CREATE FUNCTION app_private.pm_state_blockers(p_unit uuid, p_field text, p_value text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; out text[] := '{}'; terms jsonb;
BEGIN
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit;
  IF p_field = 'readiness' AND p_value = 'ready' THEN
    IF u.occupancy <> 'vacant' THEN out := array_append(out, 'not_vacant'); END IF;
    IF u.keys_with NOT IN ('office', 'owner') THEN out := array_append(out, 'keys_not_returned'); END IF;
  ELSIF p_field = 'marketing' AND p_value = 'approved' THEN
    terms := app_private.pm_unit_agreement(p_unit)->'terms';
    IF terms IS NULL THEN out := array_append(out, 'no_agreement');
    ELSIF NOT coalesce((terms->>'can_market')::boolean, false) THEN out := array_append(out, 'no_marketing_authority'); END IF;
  ELSIF p_field = 'marketing' AND p_value = 'published' THEN
    IF u.marketing NOT IN ('approved', 'paused') THEN out := array_append(out, 'not_approved_for_marketing'); END IF;
    IF u.occupancy <> 'vacant' THEN out := array_append(out, 'not_vacant'); END IF;
    IF u.readiness <> 'ready' THEN out := array_append(out, 'not_ready'); END IF;
    terms := app_private.pm_unit_agreement(p_unit)->'terms';
    IF terms IS NULL OR NOT coalesce((terms->>'can_market')::boolean, false) THEN out := array_append(out, 'no_marketing_authority'); END IF;
  END IF;
  RETURN out;
END $$;

-- Alerts a list shows on a unit. The leasing and maintenance migrations replace this.
CREATE FUNCTION app_private.pm_unit_alerts(p_unit public.app_pm_units) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out text[] := '{}';
BEGIN
  IF app_private.pm_unit_manager(p_unit.id) IS NULL THEN out := array_append(out, 'no_manager'); END IF;
  IF app_private.pm_unit_owners(p_unit.id) = '[]'::jsonb THEN out := array_append(out, 'no_owner'); END IF;
  IF app_private.pm_unit_agreement(p_unit.id) IS NULL THEN out := array_append(out, 'no_agreement'); END IF;
  IF p_unit.occupancy = 'unknown' THEN out := array_append(out, 'occupancy_unknown'); END IF;
  RETURN out;
END $$;

CREATE FUNCTION app_private.pm_user_name(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p_user IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', u.id, 'name', coalesce(nullif(u.name_ar, ''), u.name_en),
    'name_en', coalesce(nullif(u.name_en, ''), u.name_ar)) FROM public.users u WHERE u.id = p_user) END $$;

CREATE FUNCTION app_private.pm_unit_row(p_unit public.app_pm_units) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_unit_facts(p_unit) || jsonb_build_object(
    'id', p_unit.id, 'inventory_unit_id', p_unit.inventory_unit_id, 'building_id', p_unit.building_id,
    'occupancy', p_unit.occupancy, 'lease_state', p_unit.lease_state, 'readiness', p_unit.readiness,
    'marketing', p_unit.marketing, 'keys_with', p_unit.keys_with, 'status', p_unit.status,
    'manager', app_private.pm_user_name(app_private.pm_unit_manager(p_unit.id)),
    'own_manager_id', p_unit.manager_user_id,
    'owners', app_private.pm_unit_owners(p_unit.id),
    'agreement', app_private.pm_unit_agreement(p_unit.id),
    'alerts', to_jsonb(app_private.pm_unit_alerts(p_unit)),
    'version', p_unit.version, 'updated_at', p_unit.updated_at) $$;

-- ---------------------------------------------------------------- reads
CREATE FUNCTION public.app_pm_portfolio(p_filters jsonb DEFAULT '{}', p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); needle text := lower(btrim(coalesce(f->>'q', ''))); total integer; units jsonb; counts jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  WITH seen AS (
    SELECT u.id, u.building_id, u.occupancy, u.readiness, u.marketing, u.lease_state, app_private.pm_unit_facts(u) AS facts
      FROM public.app_pm_units u
     WHERE u.workspace_id = app_private.pm_ws()
       AND (u.status = 'active' OR coalesce(f->>'archived', '') = 'true')
       AND app_private.pm_sees('pm.properties.view', NULL, u.id)),
  picked AS (
    SELECT s.* FROM seen s
     WHERE (nullif(f->>'building', '') IS NULL OR s.building_id::text = f->>'building')
       AND (nullif(f->>'occupancy', '') IS NULL OR s.occupancy = f->>'occupancy')
       AND (nullif(f->>'readiness', '') IS NULL OR s.readiness = f->>'readiness')
       AND (nullif(f->>'marketing', '') IS NULL OR s.marketing = f->>'marketing')
       AND (nullif(f->>'lease_state', '') IS NULL OR s.lease_state = f->>'lease_state')
       AND (nullif(f->>'manager', '') IS NULL OR app_private.pm_unit_manager(s.id)::text = f->>'manager')),
  matched AS (
    SELECT * FROM picked p WHERE needle = '' OR position(needle IN lower(coalesce(p.facts->>'label', '') || ' ' || coalesce(p.facts#>>'{building,name}', '')
      || ' ' || coalesce(p.facts#>>'{project,name}', '') || ' ' || coalesce(p.facts->>'unit_number', ''))) > 0)
  SELECT (SELECT count(*) FROM matched),
    (SELECT coalesce(jsonb_agg(app_private.pm_unit_row(u) ORDER BY k.label, u.id), '[]'::jsonb)
       FROM (SELECT m.id, m.facts->>'label' AS label FROM matched m ORDER BY 2, 1
              LIMIT least(greatest(coalesce(p_limit, 200), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0)) k
       JOIN public.app_pm_units u ON u.id = k.id),
    (SELECT jsonb_build_object(
       'occupancy', (SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) FROM (SELECT occupancy k, count(*) n FROM seen GROUP BY 1) x),
       'readiness', (SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) FROM (SELECT readiness k, count(*) n FROM seen GROUP BY 1) x),
       'marketing', (SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) FROM (SELECT marketing k, count(*) n FROM seen GROUP BY 1) x),
       'lease_state', (SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) FROM (SELECT lease_state k, count(*) n FROM seen GROUP BY 1) x),
       'total', (SELECT count(*) FROM seen)))
  INTO total, units, counts;
  RETURN jsonb_build_object('total', coalesce(total, 0), 'units', units, 'counts', counts,
    'buildings', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en),
        'name_en', coalesce(nullif(b.name_en, ''), b.name_ar), 'number', b.building_number, 'city', b.city, 'district', b.district,
        'address', b.address, 'project_id', b.project_id, 'common_areas', b.common_areas, 'notes', b.notes,
        'manager', app_private.pm_user_name(b.manager_user_id), 'manager_id', b.manager_user_id, 'version', b.version,
        'units', (SELECT count(*) FROM public.app_pm_units u WHERE u.building_id = b.id AND u.status = 'active'))
      ORDER BY coalesce(nullif(b.name_ar, ''), b.name_en), b.id), '[]'::jsonb)
      FROM public.app_pm_buildings b WHERE b.workspace_id = app_private.pm_ws() AND b.status = 'active'
        AND (app_private.pm_scope('pm.properties.view') = 'all' OR b.manager_user_id = app_private.pm_actor()
          OR EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.building_id = b.id AND app_private.pm_sees('pm.properties.view', NULL, u.id)))),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.properties.manage'), 'states', app_private.pm_holds('pm.states.manage'),
      'marketing', app_private.pm_holds('pm.marketing.approve'), 'ownership', app_private.pm_holds('pm.ownership.manage'),
      'history', app_private.pm_holds('pm.history.view')));
END $$;

CREATE FUNCTION public.app_pm_unit(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  RETURN app_private.pm_unit_row(u) || jsonb_build_object(
    'ownership_history', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'party_id', o.party_id, 'name', app_private.pm_party_name(p),
        'share', o.share, 'since', o.effective_from, 'until', o.effective_to, 'note', o.note, 'end_reason', o.end_reason)
      ORDER BY o.effective_from DESC, o.id), '[]'::jsonb)
      FROM public.app_pm_ownership o JOIN public.app_pm_parties p ON p.id = o.party_id WHERE o.pm_unit_id = u.id),
    'agreements', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'number', a.number, 'status', a.status,
        'starts_on', a.starts_on, 'ends_on', a.ends_on) ORDER BY a.starts_on DESC, a.id), '[]'::jsonb)
      FROM public.app_pm_agreements a JOIN public.app_pm_agreement_units au ON au.agreement_id = a.id WHERE au.pm_unit_id = u.id),
    'blockers', jsonb_build_object('ready', to_jsonb(app_private.pm_state_blockers(u.id, 'readiness', 'ready')),
      'approve', to_jsonb(app_private.pm_state_blockers(u.id, 'marketing', 'approved')),
      'publish', to_jsonb(app_private.pm_state_blockers(u.id, 'marketing', 'published'))),
    'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'file_id', l.file_id, 'kind', l.kind, 'name', fi.original_name,
        'added_at', l.added_at) ORDER BY l.added_at DESC), '[]'::jsonb)
      FROM public.app_pm_files l JOIN public.files fi ON fi.id = l.file_id WHERE l.entity = 'unit' AND l.entity_id = u.id AND l.removed_at IS NULL),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.properties.manage'), 'states', app_private.pm_holds('pm.states.manage'),
      'marketing', app_private.pm_holds('pm.marketing.approve'), 'ownership', app_private.pm_holds('pm.ownership.manage'),
      'history', app_private.pm_holds('pm.history.view')));
END $$;

-- People: roles come from what they are linked to. The leasing migration adds tenant.
CREATE FUNCTION app_private.pm_party_roles(p_party uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p_party
      AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())) THEN 'owner' END,
    CASE WHEN (SELECT is_contractor FROM public.app_pm_parties WHERE id = p_party) THEN 'contractor' END,
    CASE WHEN (SELECT client_id FROM public.app_pm_parties WHERE id = p_party) IS NOT NULL THEN 'buyer' END], NULL) $$;

-- Who a person is linked to in the caller's scope. The leasing migration adds leases.
CREATE FUNCTION app_private.pm_party_visible(p_party public.app_pm_parties) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.pm_scope('pm.parties.view') = 'all' THEN RETURN true; END IF;
  IF app_private.pm_scope('pm.parties.view') = 'none' THEN RETURN false; END IF;
  IF p_party.created_by = app_private.pm_actor() THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', NULL, o.pm_unit_id));
END $$;

CREATE FUNCTION app_private.pm_party_row(p public.app_pm_parties) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'name', app_private.pm_party_name(p), 'name_ar', p.name_ar, 'name_en', p.name_en,
    'phone', p.phone, 'email', p.email, 'id_type', p.id_type,
    -- The number only for whoever holds pm.parties.identity; others see that one is on file.
    'id_number', CASE WHEN app_private.pm_holds('pm.parties.identity') THEN p.id_number
      WHEN p.id_number IS NOT NULL THEN '••••' || right(p.id_number, 2) END,
    'client_id', p.client_id, 'has_portal', p.user_id IS NOT NULL, 'is_contractor', p.is_contractor, 'trade', p.trade,
    'notes', p.notes, 'status', p.status, 'roles', to_jsonb(app_private.pm_party_roles(p.id)), 'version', p.version, 'updated_at', p.updated_at) $$;

CREATE FUNCTION public.app_pm_parties(p_filters jsonb DEFAULT '{}', p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); needle text := lower(btrim(coalesce(f->>'q', '')));
  digits text := regexp_replace(translate(coalesce(f->>'q', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g'); total integer; rows jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.parties.view');
  WITH seen AS (
    SELECT p.* FROM public.app_pm_parties p
     WHERE p.workspace_id = app_private.pm_ws() AND (p.status = 'active' OR coalesce(f->>'archived', '') = 'true')
       AND app_private.pm_party_visible(p)
       AND (needle = '' OR position(needle IN lower(coalesce(p.name_ar, '') || ' ' || coalesce(p.name_en, '') || ' ' || coalesce(p.email, ''))) > 0
         OR (char_length(digits) >= 4 AND coalesce(p.phone, '') LIKE '%' || digits || '%'))),
  roled AS (SELECT s.*, app_private.pm_party_roles(s.id) AS roles FROM seen s),
  picked AS (SELECT * FROM roled WHERE nullif(f->>'role', '') IS NULL OR (f->>'role') = ANY(roles))
  SELECT (SELECT count(*) FROM picked),
    (SELECT coalesce(jsonb_agg(app_private.pm_party_row(x) ORDER BY k2.nm, x.id), '[]'::jsonb)
       FROM (SELECT p.id, app_private.pm_party_name(p) AS nm FROM public.app_pm_parties p JOIN picked k ON k.id = p.id
             ORDER BY 2, 1 LIMIT least(greatest(coalesce(p_limit, 200), 1), 500) OFFSET greatest(coalesce(p_offset, 0), 0)) k2
       JOIN public.app_pm_parties x ON x.id = k2.id)
  INTO total, rows;
  RETURN jsonb_build_object('total', coalesce(total, 0), 'parties', rows,
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.parties.manage'), 'identity', app_private.pm_holds('pm.parties.identity')));
END $$;

CREATE FUNCTION public.app_pm_party(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_pm_parties;
BEGIN
  PERFORM app_private.pm_require('pm.parties.view');
  SELECT * INTO p FROM public.app_pm_parties WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF p.id IS NULL OR NOT app_private.pm_party_visible(p) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.pm_party_row(p) || jsonb_build_object(
    'ownership', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'pm_unit_id', o.pm_unit_id, 'share', o.share, 'since', o.effective_from,
        'until', o.effective_to, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = o.pm_unit_id))
      ORDER BY o.effective_from DESC), '[]'::jsonb) FROM public.app_pm_ownership o
      WHERE o.party_id = p.id AND app_private.pm_sees('pm.properties.view', NULL, o.pm_unit_id)),
    'client', CASE WHEN p.client_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', c.id,
      'name', coalesce(c.data->>'client_name', c.data->>'name', c.data->>'name_en')) FROM public.records c WHERE c.id = p.client_id) END,
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.parties.manage'), 'identity', app_private.pm_holds('pm.parties.identity')));
END $$;

CREATE FUNCTION public.app_pm_agreements(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); everyone boolean;
BEGIN
  PERFORM app_private.pm_require('pm.agreements.view');
  everyone := app_private.pm_scope('pm.agreements.view') = 'all';
  RETURN jsonb_build_object('agreements', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'number', a.number, 'status', a.status,
      'starts_on', a.starts_on, 'ends_on', a.ends_on, 'owner', jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)),
      'units', (SELECT count(*) FROM public.app_pm_agreement_units au WHERE au.agreement_id = a.id),
      'terms', (SELECT to_jsonb(t) - 'agreement_id' FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id AND t.status = 'approved'
        AND t.effective_from <= app_private.pm_today() ORDER BY t.effective_from DESC LIMIT 1),
      'pending_terms', (SELECT count(*) FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id AND t.status = 'draft'),
      'version', a.version) ORDER BY a.starts_on DESC, a.number), '[]'::jsonb)
    FROM public.app_pm_agreements a JOIN public.app_pm_parties p ON p.id = a.owner_party_id
    WHERE a.workspace_id = app_private.pm_ws() AND (nullif(f->>'status', '') IS NULL OR a.status = f->>'status')
      AND (everyone OR a.created_by = app_private.pm_actor() OR EXISTS (SELECT 1 FROM public.app_pm_agreement_units au
        WHERE au.agreement_id = a.id AND app_private.pm_sees('pm.agreements.view', NULL, au.pm_unit_id)))),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.agreements.manage'), 'approve', app_private.pm_holds('pm.agreements.approve')));
END $$;

CREATE FUNCTION app_private.pm_agreement_visible(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_scope('pm.agreements.view') = 'all'
      OR EXISTS (SELECT 1 FROM public.app_pm_agreements a WHERE a.id = p_id AND a.created_by = app_private.pm_actor())
      OR EXISTS (SELECT 1 FROM public.app_pm_agreement_units au WHERE au.agreement_id = p_id AND app_private.pm_sees('pm.agreements.view', NULL, au.pm_unit_id)) $$;

CREATE FUNCTION public.app_pm_agreement(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_pm_agreements;
BEGIN
  PERFORM app_private.pm_require('pm.agreements.view');
  SELECT * INTO a FROM public.app_pm_agreements WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF a.id IS NULL OR NOT app_private.pm_agreement_visible(a.id) THEN RAISE EXCEPTION 'agreement_not_found: This agreement is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN (to_jsonb(a) - 'workspace_id') || jsonb_build_object(
    'owner', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = a.owner_party_id),
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'owners', app_private.pm_unit_owners(u.id))
      ORDER BY app_private.pm_unit_facts(u)->>'label'), '[]'::jsonb) FROM public.app_pm_agreement_units au JOIN public.app_pm_units u ON u.id = au.pm_unit_id WHERE au.agreement_id = a.id),
    'terms', (SELECT coalesce(jsonb_agg((to_jsonb(t) - 'agreement_id') || jsonb_build_object('approver', app_private.pm_user_name(t.approved_by))
      ORDER BY t.effective_from DESC, t.created_at DESC), '[]'::jsonb) FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.agreements.manage'), 'approve', app_private.pm_holds('pm.agreements.approve')));
END $$;

-- Developer units to link, by code, number or project.
CREATE FUNCTION public.app_pm_inventory_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE needle text := lower(btrim(coalesce(p_query, ''))); um uuid := (SELECT id FROM public.models WHERE name = 'units');
BEGIN
  PERFORM app_private.pm_require('pm.properties.manage');
  IF char_length(needle) < 1 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(z.row ORDER BY z.label, z.id) FROM (
    SELECT r.id, coalesce(r.data->>'unit_code', r.data->>'unit_number') AS label,
      jsonb_build_object('id', r.id, 'code', r.data->>'unit_code', 'number', r.data->>'unit_number', 'sales_status', r.data->>'unit_status',
        'project', (SELECT p.data->>'project_name' FROM public.records p WHERE p.id = coalesce(app_private.inventory_id(r.data->'project_master_id'), app_private.inventory_id(r.data->'project_id'))),
        'building_number', coalesce(r.data->>'building_number', r.data->>'building'),
        'managed', EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.inventory_unit_id = r.id AND u.status = 'active')) AS row
      FROM public.records r
     WHERE r.model_id = um AND (position(needle IN lower(coalesce(r.data->>'unit_code', ''))) > 0
       OR lower(coalesce(r.data->>'unit_number', '')) = needle
       OR position(needle IN lower(coalesce((SELECT p.data->>'project_name' FROM public.records p
            WHERE p.id = coalesce(app_private.inventory_id(r.data->'project_master_id'), app_private.inventory_id(r.data->'project_id'))), ''))) > 0)
     ORDER BY 2, r.id LIMIT 30) z), '[]'::jsonb);
END $$;

-- Sales clients the caller may link to a person: only those they see in Sales.
CREATE FUNCTION public.app_pm_client_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE needle text := lower(btrim(coalesce(p_query, ''))); cm uuid := (SELECT id FROM public.models WHERE name = 'clients');
  digits text := regexp_replace(translate(coalesce(p_query, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g');
BEGIN
  PERFORM app_private.pm_require('pm.parties.manage');
  IF char_length(needle) < 2 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(z.row ORDER BY z.name, z.id) FROM (
    SELECT r.id, coalesce(r.data->>'client_name', r.data->>'name', r.data->>'name_en') AS name,
      jsonb_build_object('id', r.id, 'name', coalesce(r.data->>'client_name', r.data->>'name', r.data->>'name_en'),
        'phone', coalesce(r.data->>'phone_number', r.data->>'client_phone', r.data->>'phone', r.data->>'mobile')) AS row
      FROM public.records r
     WHERE r.model_id = cm AND app_private.sales_client_scope(r.id, 'clients.view')
       AND (position(needle IN lower(coalesce(r.data->>'client_name', r.data->>'name', r.data->>'name_en', ''))) > 0
         OR (char_length(digits) >= 4 AND public.ksa_phone_canon(coalesce(r.data->>'phone_number', r.data->>'client_phone', r.data->>'phone', r.data->>'mobile')) LIKE '%' || digits || '%'))
     ORDER BY 2, r.id LIMIT 20) z), '[]'::jsonb);
END $$;

-- People who can be put in charge of buildings and units: members of this workspace.
CREATE FUNCTION public.app_pm_staff() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  RETURN coalesce((SELECT jsonb_agg(app_private.pm_user_name(x.id) ORDER BY x.name, x.id) FROM (
    SELECT DISTINCT u.id, coalesce(nullif(u.name_ar, ''), u.name_en) AS name FROM public.users u
     WHERE u.is_active AND (EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
         JOIN public.app_workspace_roles r ON r.id = mr.role_id
        WHERE m.workspace_id = app_private.pm_ws() AND m.user_id = u.id AND m.status = 'active' AND r.key NOT LIKE '%\_portal')
       OR EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id))) x), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_pm_history(p_entity text, p_id uuid, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.history.view');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'actor', app_private.pm_user_name(l.actor_id), 'source', l.source,
      'entity', l.entity, 'entity_id', l.entity_id, 'action', l.action, 'details', l.details, 'reason', l.reason) ORDER BY l.at DESC, l.id DESC)
    FROM (SELECT * FROM public.app_pm_log l
           WHERE (p_entity = 'unit' AND l.pm_unit_id = p_id) OR (l.entity = p_entity AND l.entity_id = p_id)
           ORDER BY l.at DESC, l.id DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) l), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- writes: people
CREATE FUNCTION app_private.pm_party_save(p jsonb, p_source text DEFAULT 'app') RETURNS public.app_pm_parties
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rid uuid := app_private.lz_uuid(p->>'id');
  x public.app_pm_parties; kind_ text := coalesce(nullif(p->>'kind', ''), 'person');
  ar text := app_private.pm_text(p->>'name_ar', 160); en text := app_private.pm_text(p->>'name_en', 160);
  phone_ text := public.ksa_phone_canon(translate(coalesce(p->>'phone', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'));
  idt text := nullif(p->>'id_type', ''); idn text := app_private.pm_text(p->>'id_number', 40); ver numeric := app_private.pm_num(p->>'expected_version');
BEGIN
  IF ar IS NULL AND en IS NULL THEN RAISE EXCEPTION 'party_name: Write the name in Arabic or English' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(kind_, '') NOT IN ('person', 'organisation') THEN RAISE EXCEPTION 'party_kind: Choose a person or an organisation' USING ERRCODE = 'WS422'; END IF;
  IF nullif(btrim(coalesce(p->>'phone', '')), '') IS NOT NULL AND (phone_ IS NULL OR phone_ !~ '^[0-9]{8,16}$') THEN
    RAISE EXCEPTION 'party_phone: Write a valid phone number' USING ERRCODE = 'WS422';
  END IF;
  IF (idt IS NULL) <> (idn IS NULL) OR (idt IS NOT NULL AND idt NOT IN ('national_id', 'iqama', 'passport', 'commercial_registration', 'other'))
     OR (idn IS NOT NULL AND char_length(idn) < 4) THEN
    RAISE EXCEPTION 'party_identity: Choose the identity type and write its number' USING ERRCODE = 'WS422';
  END IF;
  BEGIN
    IF rid IS NULL THEN
      INSERT INTO public.app_pm_parties(workspace_id, kind, name_ar, name_en, phone, email, id_type, id_number, is_contractor, trade, notes, created_by, updated_by)
      VALUES (ws, kind_, ar, en, phone_, app_private.pm_text(p->>'email', 200), idt, idn, coalesce((p->>'is_contractor')::boolean, false),
        app_private.pm_text(p->>'trade', 80), app_private.pm_text(p->>'notes', 2000), actor, actor) RETURNING * INTO x;
      PERFORM app_private.pm_log('party', x.id, 'party_created', NULL, jsonb_build_object('name', app_private.pm_party_name(x)), NULL, p_source);
    ELSE
      SELECT * INTO x FROM public.app_pm_parties WHERE id = rid AND workspace_id = ws FOR UPDATE;
      IF x.id IS NULL OR NOT app_private.pm_party_visible(x) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
      IF ver IS NOT NULL AND ver <> x.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_pm_parties SET kind = kind_, name_ar = ar, name_en = en, phone = phone_, email = app_private.pm_text(p->>'email', 200),
        -- A number that is hidden from the caller stays as it was.
        id_type = CASE WHEN app_private.pm_holds('pm.parties.identity') OR x.id_number IS NULL THEN idt ELSE x.id_type END,
        id_number = CASE WHEN app_private.pm_holds('pm.parties.identity') OR x.id_number IS NULL THEN idn ELSE x.id_number END,
        is_contractor = coalesce((p->>'is_contractor')::boolean, x.is_contractor), trade = app_private.pm_text(p->>'trade', 80),
        notes = app_private.pm_text(p->>'notes', 2000), version = version + 1, updated_by = actor, updated_at = now()
       WHERE id = x.id RETURNING * INTO x;
      PERFORM app_private.pm_log('party', x.id, 'party_updated', NULL, jsonb_build_object('name', app_private.pm_party_name(x)), NULL, p_source);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'party_duplicate: Another person has this phone or identity number' USING ERRCODE = 'WS409';
  END;
  RETURN x;
END $$;

CREATE FUNCTION public.app_pm_party_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); x public.app_pm_parties; client uuid; why text;
BEGIN
  PERFORM app_private.pm_require('pm.parties.manage');
  IF p_action = 'save' THEN
    x := app_private.pm_party_save(p);
    RETURN jsonb_build_object('ok', true, 'id', x.id, 'version', x.version);
  END IF;
  SELECT * INTO x FROM public.app_pm_parties WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF x.id IS NULL OR NOT app_private.pm_party_visible(x) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
  IF p_action = 'archive' THEN
    why := app_private.pm_text(p->>'reason', 500);
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF 'owner' = ANY(app_private.pm_party_roles(x.id)) OR 'tenant' = ANY(app_private.pm_party_roles(x.id)) THEN
      RAISE EXCEPTION 'party_in_use: This person still owns a unit or holds a lease' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_parties SET status = 'archived', version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = x.id;
    PERFORM app_private.pm_log('party', x.id, 'party_archived', NULL, '{}', why);
  ELSIF p_action = 'link_client' THEN
    client := app_private.lz_uuid(p->>'client_id');
    IF client IS NULL OR NOT EXISTS (SELECT 1 FROM public.records c JOIN public.models m ON m.id = c.model_id WHERE c.id = client AND m.name = 'clients') THEN
      RAISE EXCEPTION 'client_not_found: Choose an existing client' USING ERRCODE = 'WS404';
    END IF;
    -- Only a client the caller sees in Sales, so the link reveals nothing new.
    IF NOT app_private.sales_client_scope(client, 'clients.view') THEN RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_parties o WHERE o.client_id = client AND o.id <> x.id AND o.status = 'active') THEN
      RAISE EXCEPTION 'client_linked: This client is already linked to another person' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = x.id;
    PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', client));
  ELSIF p_action = 'unlink_client' THEN
    UPDATE public.app_pm_parties SET client_id = NULL, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = x.id;
    PERFORM app_private.pm_log('party', x.id, 'party_client_unlinked', NULL, jsonb_build_object('client_id', x.client_id));
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- writes: buildings, units, states, ownership
CREATE FUNCTION app_private.pm_building_save(p jsonb, p_source text DEFAULT 'app') RETURNS public.app_pm_buildings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rid uuid := app_private.lz_uuid(p->>'id'); b public.app_pm_buildings;
  ar text := app_private.pm_text(p->>'name_ar', 160); en text := app_private.pm_text(p->>'name_en', 160);
  proj uuid := app_private.lz_uuid(p->>'project_id'); mgr uuid := app_private.lz_uuid(p->>'manager_user_id'); ver numeric := app_private.pm_num(p->>'expected_version');
  areas jsonb := coalesce(p->'common_areas', '[]'::jsonb); lat numeric := app_private.pm_num(p->>'latitude'); lng numeric := app_private.pm_num(p->>'longitude');
BEGIN
  IF ar IS NULL AND en IS NULL THEN RAISE EXCEPTION 'building_name: Write the building''s name' USING ERRCODE = 'WS422'; END IF;
  IF proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id WHERE x.id = proj AND m.name = 'all_projects') THEN
    RAISE EXCEPTION 'project_not_found: Choose a project' USING ERRCODE = 'WS404';
  END IF;
  IF mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = mgr AND u.is_active) THEN RAISE EXCEPTION 'manager_not_found: Choose an active person' USING ERRCODE = 'WS404'; END IF;
  IF jsonb_typeof(areas) <> 'array' OR jsonb_array_length(areas) > 50 OR EXISTS (SELECT 1 FROM jsonb_array_elements(areas) a
      WHERE jsonb_typeof(a) <> 'object' OR coalesce(a->>'key', '') !~ '^[a-z0-9_]{1,40}$' OR (coalesce(a->>'label_ar', '') = '' AND coalesce(a->>'label_en', '') = '')) THEN
    RAISE EXCEPTION 'building_areas: Each shared area needs a key and a name' USING ERRCODE = 'WS422';
  END IF;
  IF (lat IS NULL) <> (lng IS NULL) OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'building_location: Write both the latitude and the longitude' USING ERRCODE = 'WS422';
  END IF;
  BEGIN
    IF rid IS NULL THEN
      INSERT INTO public.app_pm_buildings(workspace_id, name_ar, name_en, project_id, building_number, city, district, address, latitude, longitude,
        common_areas, manager_user_id, notes, created_by, updated_by)
      VALUES (ws, ar, en, proj, app_private.pm_text(p->>'building_number', 40), app_private.pm_text(p->>'city', 80), app_private.pm_text(p->>'district', 80),
        app_private.pm_text(p->>'address', 300), lat, lng, areas, mgr, app_private.pm_text(p->>'notes', 2000), actor, actor) RETURNING * INTO b;
      PERFORM app_private.pm_log('building', b.id, 'building_created', NULL, jsonb_build_object('name', coalesce(ar, en)), NULL, p_source);
    ELSE
      SELECT * INTO b FROM public.app_pm_buildings WHERE id = rid AND workspace_id = ws FOR UPDATE;
      IF b.id IS NULL THEN RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404'; END IF;
      IF ver IS NOT NULL AND ver <> b.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_pm_buildings SET name_ar = ar, name_en = en, project_id = proj, building_number = app_private.pm_text(p->>'building_number', 40),
        city = app_private.pm_text(p->>'city', 80), district = app_private.pm_text(p->>'district', 80), address = app_private.pm_text(p->>'address', 300),
        latitude = lat, longitude = lng, common_areas = areas, manager_user_id = mgr, notes = app_private.pm_text(p->>'notes', 2000),
        version = version + 1, updated_by = actor, updated_at = now() WHERE id = b.id RETURNING * INTO b;
      PERFORM app_private.pm_log('building', b.id, 'building_updated', NULL, jsonb_build_object('name', coalesce(ar, en), 'manager', mgr), NULL, p_source);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'building_duplicate: This project already has a building with this number' USING ERRCODE = 'WS409';
  END;
  RETURN b;
END $$;

CREATE FUNCTION app_private.pm_unit_save(p jsonb, p_source text DEFAULT 'app') RETURNS public.app_pm_units
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rid uuid := app_private.lz_uuid(p->>'id'); u public.app_pm_units;
  inv uuid := app_private.lz_uuid(p->>'inventory_unit_id'); bld uuid := app_private.lz_uuid(p->>'building_id'); mgr uuid := app_private.lz_uuid(p->>'manager_user_id');
  label_ text := app_private.pm_text(p->>'label', 80); ver numeric := app_private.pm_num(p->>'expected_version');
  area_ numeric := app_private.pm_num(p->>'area'); beds numeric := app_private.pm_num(p->>'bedrooms');
BEGIN
  IF inv IS NULL AND label_ IS NULL THEN RAISE EXCEPTION 'unit_identity: Link a developer''s unit or write the unit''s name' USING ERRCODE = 'WS422'; END IF;
  IF inv IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id WHERE x.id = inv AND m.name = 'units') THEN
    RAISE EXCEPTION 'inventory_unit_not_found: Choose one of the developer''s units' USING ERRCODE = 'WS404';
  END IF;
  IF bld IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = bld AND b.workspace_id = ws AND b.status = 'active') THEN
    RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
  END IF;
  IF mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users x WHERE x.id = mgr AND x.is_active) THEN RAISE EXCEPTION 'manager_not_found: Choose an active person' USING ERRCODE = 'WS404'; END IF;
  IF (nullif(btrim(coalesce(p->>'area', '')), '') IS NOT NULL AND (area_ IS NULL OR area_ <= 0 OR area_ > 99999999))
     OR (nullif(btrim(coalesce(p->>'bedrooms', '')), '') IS NOT NULL AND (beds IS NULL OR beds <> trunc(beds) OR beds NOT BETWEEN 0 AND 50)) THEN
    RAISE EXCEPTION 'unit_facts: Check the area and the number of bedrooms' USING ERRCODE = 'WS422';
  END IF;
  BEGIN
    IF rid IS NULL THEN
      INSERT INTO public.app_pm_units(workspace_id, inventory_unit_id, building_id, label, unit_number, floor, area, bedrooms, unit_type, manager_user_id, created_by, updated_by)
      VALUES (ws, inv, bld, label_, app_private.pm_text(p->>'unit_number', 40), app_private.pm_text(p->>'floor', 20), area_, beds::integer,
        app_private.pm_text(p->>'unit_type', 60), mgr, actor, actor) RETURNING * INTO u;
      PERFORM app_private.pm_log('unit', u.id, 'unit_created', u.id, jsonb_build_object('inventory_unit_id', inv, 'label', label_), NULL, p_source);
    ELSE
      SELECT * INTO u FROM public.app_pm_units WHERE id = rid AND workspace_id = ws FOR UPDATE;
      IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
      IF ver IS NOT NULL AND ver <> u.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_pm_units SET inventory_unit_id = inv, building_id = bld, label = label_, unit_number = app_private.pm_text(p->>'unit_number', 40),
        floor = app_private.pm_text(p->>'floor', 20), area = area_, bedrooms = beds::integer, unit_type = app_private.pm_text(p->>'unit_type', 60),
        manager_user_id = mgr, version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id RETURNING * INTO u;
      PERFORM app_private.pm_log('unit', u.id, 'unit_updated', u.id, jsonb_build_object('inventory_unit_id', inv, 'building_id', bld, 'manager', mgr), NULL, p_source);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'unit_duplicate: This developer''s unit is already managed' USING ERRCODE = 'WS409';
  END;
  RETURN u;
END $$;

-- Share on the busiest day in a range: shares change only where a row starts or ends.
CREATE FUNCTION app_private.pm_peak_share(p_unit uuid, p_from date, p_to date, p_skip uuid DEFAULT NULL) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH rows_ AS (SELECT * FROM public.app_pm_ownership o WHERE o.pm_unit_id = p_unit AND (p_skip IS NULL OR o.id <> p_skip)
     AND o.effective_from <= coalesce(p_to, 'infinity'::date) AND coalesce(o.effective_to, 'infinity'::date) >= p_from),
  days AS (SELECT p_from AS d UNION SELECT effective_from FROM rows_ WHERE effective_from >= p_from AND effective_from <= coalesce(p_to, 'infinity'::date))
  SELECT coalesce(max((SELECT coalesce(sum(r.share), 0) FROM rows_ r WHERE r.effective_from <= days.d AND coalesce(r.effective_to, 'infinity'::date) >= days.d)), 0)
    FROM days $$;

CREATE FUNCTION app_private.pm_ownership_add(p jsonb, p_source text DEFAULT 'app') RETURNS public.app_pm_ownership
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); unit uuid := app_private.lz_uuid(p->>'pm_unit_id'); party uuid := app_private.lz_uuid(p->>'party_id');
  share_ numeric := app_private.pm_num(p->>'share'); since date := coalesce(app_private.pm_date(p->>'effective_from'), app_private.pm_today());
  until_ date := app_private.pm_date(p->>'effective_to'); o public.app_pm_ownership; peak numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = unit AND u.workspace_id = ws AND u.status = 'active') THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  IF p_source = 'app' AND NOT app_private.pm_sees('pm.properties.view', NULL, unit) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = party AND x.workspace_id = ws AND x.status = 'active') THEN
    RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
  END IF;
  IF share_ IS NULL OR share_ <= 0 OR share_ > 100 OR share_ <> round(share_, 4) THEN RAISE EXCEPTION 'ownership_share: The share is more than 0 and at most 100 percent' USING ERRCODE = 'WS422'; END IF;
  IF until_ IS NOT NULL AND until_ < since THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_lock_unit(unit);
  peak := app_private.pm_peak_share(unit, since, until_);
  IF peak + share_ > 100 THEN
    RAISE EXCEPTION 'ownership_over: Shares on one day would add up to % percent', peak + share_ USING ERRCODE = 'WS409';
  END IF;
  INSERT INTO public.app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from, effective_to, evidence_file_id, note, created_by)
  VALUES (ws, unit, party, share_, since, until_, app_private.lz_uuid(p->>'evidence_file_id'), app_private.pm_text(p->>'note', 500), app_private.pm_actor())
  RETURNING * INTO o;
  PERFORM app_private.pm_log('ownership', o.id, 'ownership_added', unit, jsonb_build_object('party_id', party, 'share', share_, 'from', since, 'to', until_), NULL, p_source);
  RETURN o;
END $$;

-- Sets a unit's occupancy, readiness or keys after checking what stops it.
CREATE FUNCTION app_private.pm_state_change(p_unit uuid, p_field text, p_value text, p_reason text, p_source text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; blockers text[]; before text;
BEGIN
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit FOR UPDATE;
  IF p_field = 'occupancy' AND coalesce(p_value, '') NOT IN ('vacant', 'occupied', 'unknown')
     OR p_field = 'readiness' AND coalesce(p_value, '') NOT IN ('inspection_required', 'repair', 'cleaning', 'ready', 'blocked')
     OR p_field = 'keys_with' AND coalesce(p_value, '') NOT IN ('office', 'tenant', 'owner', 'unknown')
     OR p_field = 'marketing' AND coalesce(p_value, '') NOT IN ('not_authorised', 'approved', 'published', 'paused', 'withdrawn')
     OR coalesce(p_field, '') NOT IN ('occupancy', 'readiness', 'keys_with', 'marketing') THEN
    RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422';
  END IF;
  blockers := app_private.pm_state_blockers(p_unit, p_field, p_value);
  IF cardinality(blockers) > 0 THEN
    RAISE EXCEPTION 'state_blocked: %', array_to_string(blockers, ',') USING ERRCODE = 'WS409';
  END IF;
  EXECUTE format('SELECT ($1).%I', p_field) INTO before USING u;
  IF before = p_value THEN RETURN; END IF;
  EXECUTE format('UPDATE public.app_pm_units SET %I = $1, version = version + 1, updated_by = $2, updated_at = now() WHERE id = $3', p_field)
    USING p_value, app_private.pm_actor(), p_unit;
  PERFORM app_private.pm_log('unit', p_unit, p_field || '_changed', p_unit, jsonb_build_object('from', before, 'to', p_value), p_reason, p_source);
END $$;

CREATE FUNCTION public.app_pm_property_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); b public.app_pm_buildings; u public.app_pm_units; o public.app_pm_ownership;
  why text := app_private.pm_text(p->>'reason', 500); target text; until_ date; f uuid;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'building_save' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    b := app_private.pm_building_save(p);
    RETURN jsonb_build_object('ok', true, 'id', b.id, 'version', b.version);

  ELSIF p_action = 'building_archive' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = app_private.pm_ws() FOR UPDATE;
    IF b.id IS NULL THEN RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_units x WHERE x.building_id = b.id AND x.status = 'active') THEN
      RAISE EXCEPTION 'building_in_use: Move or archive its units first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_buildings SET status = 'archived', version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = b.id;
    PERFORM app_private.pm_log('building', b.id, 'building_archived', NULL, '{}', why);
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'unit_save' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    u := app_private.pm_unit_save(p);
    RETURN jsonb_build_object('ok', true, 'id', u.id, 'version', u.version);
  END IF;

  -- Everything below acts on one unit the caller sees.
  SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(coalesce(p->>'pm_unit_id', p->>'id')) AND workspace_id = app_private.pm_ws();
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
    PERFORM app_private.pm_require('pm.properties.view');
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  PERFORM app_private.pm_lock_unit(u.id);

  IF p_action = 'unit_archive' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF u.lease_state IN ('pending', 'active') THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_units SET status = 'archived', marketing = CASE WHEN marketing IN ('approved', 'published', 'paused') THEN 'withdrawn' ELSE marketing END,
      version = version + 1, updated_by = app_private.pm_actor(), updated_at = now() WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'unit_archived', u.id, '{}', why);

  ELSIF p_action = 'state_set' THEN
    -- A correction by hand: always with a reason. The normal path is the step that
    -- changes the state on its own (move-in, move-out, an inspection).
    PERFORM app_private.pm_require('pm.states.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    target := p->>'field';
    IF coalesce(target, '') NOT IN ('occupancy', 'readiness', 'keys_with') THEN RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_state_change(u.id, target, p->>'value', why);

  ELSIF p_action = 'marketing_set' THEN
    PERFORM app_private.pm_require('pm.marketing.approve');
    target := p->>'value';
    IF coalesce(target, '') NOT IN ('approved', 'published', 'paused', 'withdrawn') THEN RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422'; END IF;
    IF target = 'paused' AND u.marketing <> 'published' THEN RAISE EXCEPTION 'marketing_state: Only a published unit can be paused' USING ERRCODE = 'WS409'; END IF;
    IF target = 'withdrawn' AND u.marketing = 'not_authorised' THEN RAISE EXCEPTION 'marketing_state: This unit is not on the market' USING ERRCODE = 'WS409'; END IF;
    IF target IN ('paused', 'withdrawn') AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_state_change(u.id, 'marketing', target, why);

  ELSIF p_action = 'ownership_add' THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
    o := app_private.pm_ownership_add(p || jsonb_build_object('pm_unit_id', u.id));
    RETURN jsonb_build_object('ok', true, 'id', o.id);

  ELSIF p_action = 'ownership_end' THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
    SELECT * INTO o FROM public.app_pm_ownership WHERE id = app_private.lz_uuid(p->>'ownership_id') AND pm_unit_id = u.id FOR UPDATE;
    IF o.id IS NULL THEN RAISE EXCEPTION 'ownership_not_found: This ownership is not available' USING ERRCODE = 'WS404'; END IF;
    IF o.effective_to IS NOT NULL AND o.effective_to < app_private.pm_today() THEN RAISE EXCEPTION 'ownership_ended: This ownership has already ended' USING ERRCODE = 'WS409'; END IF;
    until_ := coalesce(app_private.pm_date(p->>'effective_to'), app_private.pm_today());
    IF until_ < o.effective_from THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_ownership SET effective_to = until_, ended_by = app_private.pm_actor(), ended_at = now(), end_reason = why WHERE id = o.id;
    PERFORM app_private.pm_log('ownership', o.id, 'ownership_ended', u.id, jsonb_build_object('party_id', o.party_id, 'to', until_), why);

  ELSIF p_action = 'file_link' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    f := app_private.lz_uuid(p->>'file_id');
    IF f IS NULL OR NOT EXISTS (SELECT 1 FROM public.files x WHERE x.id = f) THEN RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, added_by)
    VALUES (app_private.pm_ws(), 'unit', u.id, f, CASE WHEN p->>'kind' IN ('document', 'photo', 'contract') THEN p->>'kind' ELSE 'document' END, app_private.pm_actor())
    ON CONFLICT DO NOTHING;
    PERFORM app_private.pm_log('unit', u.id, 'file_linked', u.id, jsonb_build_object('file_id', f));

  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- writes: agreements
CREATE FUNCTION app_private.pm_terms_check(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE basis text := coalesce(p->>'fee_basis', ''); pct numeric := app_private.pm_num(p->>'fee_percent'); fixed numeric := app_private.pm_money(p->>'fee_fixed');
  vat numeric := app_private.pm_num(p->>'vat_percent'); lim numeric := app_private.pm_money(coalesce(nullif(p->>'repair_limit', ''), '0'));
  reserve numeric := app_private.pm_money(coalesce(nullif(p->>'reserve_amount', ''), '0'));
BEGIN
  IF basis NOT IN ('percent_of_collected', 'fixed_monthly', 'none') THEN RAISE EXCEPTION 'terms_fee_basis: Choose how the fee is worked out' USING ERRCODE = 'WS422'; END IF;
  IF basis = 'percent_of_collected' AND (pct IS NULL OR pct NOT BETWEEN 0 AND 100 OR pct <> round(pct, 3)) THEN
    RAISE EXCEPTION 'terms_fee_percent: The fee is 0 to 100 percent' USING ERRCODE = 'WS422';
  END IF;
  IF basis = 'fixed_monthly' AND fixed IS NULL THEN RAISE EXCEPTION 'terms_fee_fixed: Write the monthly fee in SAR' USING ERRCODE = 'WS422'; END IF;
  IF nullif(btrim(coalesce(p->>'vat_percent', '')), '') IS NOT NULL AND (vat IS NULL OR vat NOT BETWEEN 0 AND 100 OR vat <> round(vat, 2)) THEN
    RAISE EXCEPTION 'terms_vat: VAT is 0 to 100 percent' USING ERRCODE = 'WS422';
  END IF;
  IF lim IS NULL OR reserve IS NULL THEN RAISE EXCEPTION 'terms_limits: Write the amounts in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
  RETURN jsonb_build_object('fee_basis', basis, 'fee_percent', CASE WHEN basis = 'percent_of_collected' THEN pct END,
    'fee_fixed', CASE WHEN basis = 'fixed_monthly' THEN fixed END, 'vat_percent', vat,
    'can_collect_rent', coalesce((p->>'can_collect_rent')::boolean, false), 'can_sign_leases', coalesce((p->>'can_sign_leases')::boolean, false),
    'can_market', coalesce((p->>'can_market')::boolean, false), 'repair_limit', lim, 'reserve_amount', reserve);
END $$;

CREATE FUNCTION app_private.pm_terms_insert(p_agreement uuid, p_from date, t jsonb, p_status text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE made uuid; actor uuid := app_private.pm_actor();
BEGIN
  INSERT INTO public.app_pm_agreement_terms(agreement_id, effective_from, fee_basis, fee_percent, fee_fixed, vat_percent, can_collect_rent, can_sign_leases,
    can_market, repair_limit, reserve_amount, status, created_by, approved_by, approved_at)
  VALUES (p_agreement, p_from, t->>'fee_basis', (t->>'fee_percent')::numeric, (t->>'fee_fixed')::numeric, (t->>'vat_percent')::numeric,
    (t->>'can_collect_rent')::boolean, (t->>'can_sign_leases')::boolean, (t->>'can_market')::boolean, (t->>'repair_limit')::numeric,
    (t->>'reserve_amount')::numeric, p_status, actor, CASE WHEN p_status = 'approved' THEN actor END, CASE WHEN p_status = 'approved' THEN now() END)
  RETURNING id INTO made;
  RETURN made;
END $$;

CREATE FUNCTION public.app_pm_agreement_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  a public.app_pm_agreements; tm public.app_pm_agreement_terms; rid uuid := app_private.lz_uuid(p->>'id'); ver numeric := app_private.pm_num(p->>'expected_version');
  owner_ uuid := app_private.lz_uuid(p->>'owner_party_id'); starts date := app_private.pm_date(p->>'starts_on'); ends date := app_private.pm_date(p->>'ends_on');
  num text := app_private.pm_text(p->>'number', 40); units uuid[]; unit uuid; why text := app_private.pm_text(p->>'reason', 500); terms jsonb; tid uuid; clash text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'save' THEN
    PERFORM app_private.pm_require('pm.agreements.manage');
    IF num IS NULL THEN RAISE EXCEPTION 'agreement_number: Write the agreement''s number' USING ERRCODE = 'WS422'; END IF;
    IF starts IS NULL THEN RAISE EXCEPTION 'agreement_dates: Choose the start date' USING ERRCODE = 'WS422'; END IF;
    IF ends IS NOT NULL AND ends < starts THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = owner_ AND x.workspace_id = ws AND x.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: Choose the owner who signs' USING ERRCODE = 'WS404';
    END IF;
    SELECT coalesce(array_agg(DISTINCT app_private.lz_uuid(v)), '{}') INTO units FROM jsonb_array_elements_text(coalesce(p->'units', '[]'::jsonb)) v;
    IF cardinality(units) = 0 OR array_position(units, NULL) IS NOT NULL THEN RAISE EXCEPTION 'agreement_units: Choose the units it covers' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(units) x(id) WHERE NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = x.id AND u.workspace_id = ws AND u.status = 'active')
        OR NOT app_private.pm_sees('pm.properties.view', NULL, x.id)) THEN
      RAISE EXCEPTION 'unit_not_found: One of the units is not available' USING ERRCODE = 'WS404';
    END IF;
    BEGIN
      IF rid IS NULL THEN
        INSERT INTO public.app_pm_agreements(workspace_id, number, owner_party_id, starts_on, ends_on, signed_file_id, notes, created_by, updated_by)
        VALUES (ws, num, owner_, starts, ends, app_private.lz_uuid(p->>'signed_file_id'), app_private.pm_text(p->>'notes', 2000), actor, actor) RETURNING * INTO a;
        PERFORM app_private.pm_log('agreement', a.id, 'agreement_created', NULL, jsonb_build_object('number', num, 'units', to_jsonb(units)));
        IF p ? 'terms' THEN
          terms := app_private.pm_terms_check(p->'terms');
          PERFORM app_private.pm_terms_insert(a.id, starts, terms, 'draft');
        END IF;
      ELSE
        SELECT * INTO a FROM public.app_pm_agreements WHERE id = rid AND workspace_id = ws FOR UPDATE;
        IF a.id IS NULL OR NOT app_private.pm_agreement_visible(a.id) THEN RAISE EXCEPTION 'agreement_not_found: This agreement is not available' USING ERRCODE = 'WS404'; END IF;
        IF ver IS NOT NULL AND ver <> a.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
        -- An active agreement changes by new terms and its end date only.
        IF a.status <> 'draft' THEN RAISE EXCEPTION 'agreement_state: Only a draft can be edited' USING ERRCODE = 'WS409'; END IF;
        UPDATE public.app_pm_agreements SET number = num, owner_party_id = owner_, starts_on = starts, ends_on = ends,
          signed_file_id = app_private.lz_uuid(p->>'signed_file_id'), notes = app_private.pm_text(p->>'notes', 2000),
          version = version + 1, updated_by = actor, updated_at = now() WHERE id = a.id RETURNING * INTO a;
        DELETE FROM public.app_pm_agreement_units WHERE agreement_id = a.id;
        PERFORM app_private.pm_log('agreement', a.id, 'agreement_updated', NULL, jsonb_build_object('number', num, 'units', to_jsonb(units)));
      END IF;
      INSERT INTO public.app_pm_agreement_units(agreement_id, pm_unit_id) SELECT a.id, x FROM unnest(units) x ON CONFLICT DO NOTHING;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'agreement_duplicate: Another agreement has this number' USING ERRCODE = 'WS409';
    END;
    RETURN jsonb_build_object('ok', true, 'id', a.id, 'version', a.version);
  END IF;

  SELECT * INTO a FROM public.app_pm_agreements WHERE id = rid AND workspace_id = ws FOR UPDATE;
  IF a.id IS NULL OR NOT app_private.pm_agreement_visible(a.id) THEN
    PERFORM app_private.pm_require('pm.agreements.view');
    RAISE EXCEPTION 'agreement_not_found: This agreement is not available' USING ERRCODE = 'WS404';
  END IF;

  IF p_action = 'terms_add' THEN
    PERFORM app_private.pm_require('pm.agreements.manage');
    IF a.status IN ('ended', 'cancelled') THEN RAISE EXCEPTION 'agreement_state: This agreement has ended' USING ERRCODE = 'WS409'; END IF;
    terms := app_private.pm_terms_check(p);
    starts := coalesce(app_private.pm_date(p->>'effective_from'), a.starts_on);
    IF starts < a.starts_on OR (a.ends_on IS NOT NULL AND starts > a.ends_on) THEN RAISE EXCEPTION 'terms_date: The terms must start within the agreement' USING ERRCODE = 'WS422'; END IF;
    tid := app_private.pm_terms_insert(a.id, starts, terms, 'draft');
    PERFORM app_private.pm_log('agreement', a.id, 'terms_drafted', NULL, terms || jsonb_build_object('terms_id', tid, 'from', starts));
    RETURN jsonb_build_object('ok', true, 'id', tid);

  ELSIF p_action IN ('terms_approve', 'terms_reject') THEN
    PERFORM app_private.pm_require('pm.agreements.approve');
    SELECT * INTO tm FROM public.app_pm_agreement_terms WHERE id = app_private.lz_uuid(p->>'terms_id') AND agreement_id = a.id FOR UPDATE;
    IF tm.id IS NULL THEN RAISE EXCEPTION 'terms_not_found: These terms are not available' USING ERRCODE = 'WS404'; END IF;
    IF tm.status <> 'draft' THEN RAISE EXCEPTION 'terms_state: These terms were already decided' USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'terms_reject' THEN
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_agreement_terms SET status = 'rejected', approved_by = actor, approved_at = now() WHERE id = tm.id;
      PERFORM app_private.pm_log('agreement', a.id, 'terms_rejected', NULL, jsonb_build_object('terms_id', tm.id), why);
    ELSE
      -- Fees already charged keep the terms they were charged under (PM05).
      IF a.status = 'active' AND tm.effective_from < app_private.pm_today() THEN
        RAISE EXCEPTION 'terms_backdated: New terms start today or later' USING ERRCODE = 'WS409';
      END IF;
      BEGIN
        UPDATE public.app_pm_agreement_terms SET status = 'approved', approved_by = actor, approved_at = now() WHERE id = tm.id;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'terms_same_day: Other approved terms start on this day' USING ERRCODE = 'WS409';
      END;
      PERFORM app_private.pm_log('agreement', a.id, 'terms_approved', NULL, (to_jsonb(tm) - 'agreement_id') || jsonb_build_object('terms_id', tm.id));
    END IF;

  ELSIF p_action = 'activate' THEN
    PERFORM app_private.pm_require('pm.agreements.approve');
    IF a.status <> 'draft' THEN RAISE EXCEPTION 'agreement_state: Only a draft can be activated' USING ERRCODE = 'WS409'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id AND t.status = 'approved' AND t.effective_from <= a.starts_on) THEN
      RAISE EXCEPTION 'agreement_no_terms: Approve the terms that start with the agreement first' USING ERRCODE = 'WS409';
    END IF;
    FOR unit IN SELECT pm_unit_id FROM public.app_pm_agreement_units WHERE agreement_id = a.id LOOP
      PERFORM app_private.pm_lock_unit(unit);
      IF app_private.pm_unit_owners(unit, a.starts_on) = '[]'::jsonb THEN
        RAISE EXCEPTION 'agreement_unit_owner: Record who owns every unit first' USING ERRCODE = 'WS409';
      END IF;
      SELECT x.number INTO clash FROM public.app_pm_agreements x JOIN public.app_pm_agreement_units xu ON xu.agreement_id = x.id AND xu.pm_unit_id = unit
       WHERE x.id <> a.id AND x.status = 'active' AND x.starts_on <= coalesce(a.ends_on, 'infinity'::date)
         AND coalesce(x.ends_on, 'infinity'::date) >= a.starts_on LIMIT 1;
      IF clash IS NOT NULL THEN RAISE EXCEPTION 'agreement_overlap: Agreement % already covers one of these units', clash USING ERRCODE = 'WS409'; END IF;
    END LOOP;
    UPDATE public.app_pm_agreements SET status = 'active', approved_by = actor, approved_at = now(), version = version + 1, updated_by = actor, updated_at = now() WHERE id = a.id;
    PERFORM app_private.pm_log('agreement', a.id, 'agreement_activated', NULL, jsonb_build_object('number', a.number));

  ELSIF p_action = 'end' THEN
    PERFORM app_private.pm_require('pm.agreements.approve');
    IF a.status <> 'active' THEN RAISE EXCEPTION 'agreement_state: Only an active agreement can be ended' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    ends := coalesce(app_private.pm_date(p->>'ends_on'), app_private.pm_today());
    IF ends < a.starts_on THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_agreements SET status = 'ended', ends_on = ends, ended_by = actor, ended_at = now(), end_reason = why,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = a.id;
    -- No authority, no marketing: a unit on the market comes off it, recorded.
    FOR unit IN SELECT au.pm_unit_id FROM public.app_pm_agreement_units au JOIN public.app_pm_units u ON u.id = au.pm_unit_id
      WHERE au.agreement_id = a.id AND u.marketing IN ('approved', 'published', 'paused') LOOP
      UPDATE public.app_pm_units SET marketing = 'withdrawn', version = version + 1, updated_by = actor, updated_at = now() WHERE id = unit;
      PERFORM app_private.pm_log('unit', unit, 'marketing_changed', unit, jsonb_build_object('to', 'withdrawn', 'agreement_ended', a.id), why);
    END LOOP;
    PERFORM app_private.pm_log('agreement', a.id, 'agreement_ended', NULL, jsonb_build_object('ends_on', ends), why);

  ELSIF p_action = 'cancel' THEN
    PERFORM app_private.pm_require('pm.agreements.manage');
    IF a.status <> 'draft' THEN RAISE EXCEPTION 'agreement_state: Only a draft can be cancelled' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_agreements SET status = 'cancelled', ended_by = actor, ended_at = now(), end_reason = why, version = version + 1 WHERE id = a.id;
    PERFORM app_private.pm_log('agreement', a.id, 'agreement_cancelled', NULL, '{}', why);
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- settings
CREATE FUNCTION public.app_pm_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN app_private.pm_settings() || jsonb_build_object('can_change', app_private.pm_holds('pm.settings'));
END $$;

CREATE FUNCTION public.app_pm_settings_save(p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_settings, '{}'::jsonb); cur jsonb := app_private.pm_settings(); k text; d jsonb; n numeric; before jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.settings');
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('rent_enabled', 'rent_rules_note', 'portals', 'reminder_days', 'lease_notice_days', 'agreement_notice_days') THEN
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
  SELECT settings->'property' INTO before FROM public.app_workspaces WHERE id = app_private.pm_ws() FOR UPDATE;
  UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('property', coalesce(before, '{}'::jsonb) || p), updated_at = now() WHERE id = app_private.pm_ws();
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (app_private.pm_actor(), app_private.pm_ws(), 'property_settings_save', p);
  PERFORM app_private.pm_log('settings', app_private.pm_ws(), 'settings_saved', NULL, jsonb_build_object('before', before, 'after', p));
  RETURN app_private.pm_settings();
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_unit_facts(public.app_pm_units), app_private.pm_unit_owners(uuid, date), app_private.pm_unit_agreement(uuid, date),
  app_private.pm_state_blockers(uuid, text, text), app_private.pm_unit_alerts(public.app_pm_units), app_private.pm_user_name(uuid),
  app_private.pm_unit_row(public.app_pm_units), app_private.pm_party_roles(uuid), app_private.pm_party_visible(public.app_pm_parties),
  app_private.pm_party_row(public.app_pm_parties), app_private.pm_agreement_visible(uuid), app_private.pm_party_save(jsonb, text),
  app_private.pm_building_save(jsonb, text), app_private.pm_unit_save(jsonb, text), app_private.pm_peak_share(uuid, date, date, uuid),
  app_private.pm_ownership_add(jsonb, text), app_private.pm_state_change(uuid, text, text, text, text), app_private.pm_terms_check(jsonb),
  app_private.pm_terms_insert(uuid, date, jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_portfolio(jsonb, integer, integer), public.app_pm_unit(uuid), public.app_pm_parties(jsonb, integer, integer),
  public.app_pm_party(uuid), public.app_pm_agreements(jsonb), public.app_pm_agreement(uuid), public.app_pm_inventory_search(text),
  public.app_pm_client_search(text), public.app_pm_staff(), public.app_pm_history(text, uuid, integer), public.app_pm_party_action(text, jsonb),
  public.app_pm_property_action(text, jsonb), public.app_pm_agreement_action(text, jsonb), public.app_pm_settings(), public.app_pm_settings_save(jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_portfolio(jsonb, integer, integer), public.app_pm_unit(uuid), public.app_pm_parties(jsonb, integer, integer),
  public.app_pm_party(uuid), public.app_pm_agreements(jsonb), public.app_pm_agreement(uuid), public.app_pm_inventory_search(text),
  public.app_pm_client_search(text), public.app_pm_staff(), public.app_pm_history(text, uuid, integer), public.app_pm_party_action(text, jsonb),
  public.app_pm_property_action(text, jsonb), public.app_pm_agreement_action(text, jsonb), public.app_pm_settings(), public.app_pm_settings_save(jsonb)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
