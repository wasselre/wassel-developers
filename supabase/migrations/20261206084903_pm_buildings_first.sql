-- Property management: «الأملاك» opens on the buildings (prototype 2 of the Osool study, owner approval
-- 6 Dec 2026; docs/property-management.md, "Buildings first").
--
-- * app_pm_buildings_overview: one row per building the person sees (units, occupied, vacant, being
--   prepared, late rent, open urgent repairs, leases without an Ejar number), a row for units with no
--   building, and the portfolio's four numbers. Counts are over the units the person sees.
-- * app_pm_building: one building as a page: its facts, its units with their current lease and tenant,
--   this month's collection, open repairs, owners summed up from the units' shares, its papers and the
--   Ejar numbers of its leases. With no id, the same page for the units with no building.
-- * app_pm_unit_page: what the unit page adds to app_pm_unit: the unit's own facts (for its edit form),
--   its current lease and tenant, its payments and its repairs.
-- * app_pm_building_edit and app_pm_unit_edit: editing a building or a unit's details after it was
--   added, with the version read (someone else's change is never written over), the same duplicate
--   search as creation (R9-B-1) and the changed fields in the history. The building's project, map
--   point and notes, and the unit's building, manager and developer link, are kept as they are (they
--   have their own steps).
--
-- Permissions (AGENTS.md product rule 1), each seeded to the roles that already had that access, so no
-- one's access changes; every money, lease and repair figure also needs that data's own permission and
-- scope, as before:
--   pm.properties.buildings_view   the buildings view and the building page      <- pm.properties.view
--   pm.properties.building_edit    edit a building                               <- pm.properties.manage
--   pm.properties.unit_edit        edit a unit's details                         <- pm.properties.manage
--   pm.properties.tenancy_view     current lease, tenant and Ejar on these pages  <- pm.leasing.view
--   pm.properties.collection_view  rent due, collected and late on these pages   <- pm.rent.view
--   pm.properties.repairs_view     open repairs on these pages                   <- pm.maintenance.view
--   pm.properties.files_view       a building's papers on its page               <- pm.papers.view
-- can.lease_free on the unit page says whether a vacant unit is free for a new lease; the button that uses it
-- (Leasing's request form, pm-lease's key pm.leasing.request_from_unit) comes in a follow-up after pm-lease.
--
-- Additive and backward compatible: new functions and seven catalogue keys; nothing replaced, no
-- table changed, no company data. building_save and unit_save keep their behaviour.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.properties.buildings_view', 'property', false, false, 'See the buildings view and each building''s page', 'عرض المباني وصفحة كل مبنى', 4),
 ('pm.properties.building_edit', 'property', false, false, 'Edit a building''s details', 'تعديل بيانات المبنى', 5),
 ('pm.properties.unit_edit', 'property', false, false, 'Edit a unit''s details', 'تعديل بيانات الوحدة', 6),
 ('pm.properties.tenancy_view', 'property', false, false, 'See the current lease, tenant and Ejar number on building and unit pages', 'عرض العقد الحالي والمستأجر ورقم إيجار في صفحتي المبنى والوحدة', 8),
 ('pm.properties.collection_view', 'property', false, false, 'See rent due, collected and late on the buildings view and building and unit pages', 'عرض الإيجار المستحق والمحصّل والمتأخر في المباني وصفحتي المبنى والوحدة', 9),
 ('pm.properties.repairs_view', 'property', false, false, 'See open repairs on building and unit pages', 'عرض طلبات الصيانة المفتوحة في صفحتي المبنى والوحدة', 10),
 ('pm.properties.files_view', 'property', false, false, 'See a building''s papers on its page', 'عرض أوراق المبنى في صفحته', 11)
ON CONFLICT (key) DO NOTHING;

-- Each new key goes to every property role that held the access it comes from.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, k.new_key, 'all'
  FROM (VALUES ('pm.properties.buildings_view', 'pm.properties.view'), ('pm.properties.building_edit', 'pm.properties.manage'),
               ('pm.properties.unit_edit', 'pm.properties.manage'),
               ('pm.properties.tenancy_view', 'pm.leasing.view'), ('pm.properties.collection_view', 'pm.rent.view'),
               ('pm.properties.repairs_view', 'pm.maintenance.view'), ('pm.properties.files_view', 'pm.papers.view')) k(new_key, from_key)
  JOIN public.app_workspace_role_permissions rp ON rp.permission_key = k.from_key AND rp.scope <> 'none'
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- helpers
-- Money on these pages: the section's own key, the rent key and the accountant's switch.
CREATE FUNCTION app_private.pm_bf_money() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_holds('pm.properties.collection_view') AND app_private.pm_holds('pm.rent.view')
     AND coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false) $$;

CREATE FUNCTION app_private.pm_bf_money_reason() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.pm_bf_money() THEN NULL
    WHEN NOT (app_private.pm_holds('pm.properties.collection_view') AND app_private.pm_holds('pm.rent.view')) THEN 'permission'
    ELSE 'rent_off' END $$;

CREATE FUNCTION app_private.pm_bf_tenancy() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_holds('pm.properties.tenancy_view') AND app_private.pm_holds('pm.leasing.view') $$;

CREATE FUNCTION app_private.pm_bf_repairs() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_holds('pm.properties.repairs_view') AND app_private.pm_holds('pm.maintenance.view') $$;

-- The unit's current lease: active first, then approved, the latest start first.
CREATE FUNCTION app_private.pm_bf_current_lease(p_unit uuid) RETURNS public.app_pm_leases
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.* FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status IN ('active', 'approved')
   ORDER BY (l.status = 'active') DESC, l.starts_on DESC NULLS LAST, l.created_at DESC LIMIT 1 $$;

-- A lease shown on these pages (number, dates, rent, Ejar number and its tenant), only when the person
-- may see leases on these pages and may see this lease.
CREATE FUNCTION app_private.pm_bf_lease_json(l public.app_pm_leases) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN l.id IS NULL OR NOT app_private.pm_bf_tenancy() OR NOT app_private.pm_lease_visible(l) THEN NULL
    ELSE jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'starts_on', l.starts_on, 'ends_on', l.ends_on,
      'ejar_number', l.ejar_number,
      -- The rent leaves the database only for people who may see amounts here (RV-R1-02).
      'annual_rent', CASE WHEN app_private.pm_bf_money() THEN (SELECT v.annual_rent FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id) END,
      'payment_cycle', CASE WHEN app_private.pm_bf_money() THEN (SELECT v.payment_cycle FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id) END,
      'tenant', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p
                  WHERE p.id = app_private.pm_tenant_of(l.id))) END $$;

-- What is late on the leases of these units that the person may see in rent: amount, leases, oldest day.
CREATE FUNCTION app_private.pm_bf_late(p_units uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH d AS (
    SELECT d.lease_id, d.due_on, d.amount - d.allocated AS left_
      FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id
     WHERE l.pm_unit_id = ANY(p_units) AND l.status IN ('approved', 'active', 'ended', 'terminated')
       AND d.cancelled_at IS NULL AND d.due_on < app_private.pm_today() AND d.amount > d.allocated
       AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id))
  SELECT jsonb_build_object('amount', coalesce(sum(left_), 0), 'leases', count(DISTINCT lease_id),
    'days', CASE WHEN min(due_on) IS NULL THEN 0 ELSE app_private.pm_today() - min(due_on) END) FROM d $$;

-- ---------------------------------------------------------------- the buildings view
CREATE FUNCTION public.app_pm_buildings_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE money boolean; tenancy boolean; repairs boolean; ws uuid := app_private.pm_ws();
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  PERFORM app_private.pm_require('pm.properties.buildings_view');
  money := app_private.pm_bf_money(); tenancy := app_private.pm_bf_tenancy(); repairs := app_private.pm_bf_repairs();
  RETURN (WITH seen AS (
      SELECT u.id, u.building_id, u.occupancy, u.readiness
        FROM public.app_pm_units u
       WHERE u.workspace_id = ws AND u.status = 'active' AND app_private.pm_sees('pm.properties.view', NULL, u.id)),
    groups AS (
      SELECT b.id AS building_id FROM public.app_pm_buildings b
       WHERE b.workspace_id = ws AND b.status = 'active' AND app_private.pm_entity_visible('building', b.id)
      UNION ALL SELECT NULL::uuid WHERE EXISTS (SELECT 1 FROM seen WHERE building_id IS NULL)),
    rows_ AS (
      SELECT g.building_id,
        (SELECT jsonb_build_object('units', count(*), 'occupied', count(*) FILTER (WHERE s.occupancy = 'occupied'),
           'vacant', count(*) FILTER (WHERE s.occupancy = 'vacant'), 'unknown', count(*) FILTER (WHERE s.occupancy = 'unknown'),
           'preparing', count(*) FILTER (WHERE s.occupancy <> 'occupied' AND s.readiness IN ('inspection_required', 'repair', 'cleaning')))
           FROM seen s WHERE s.building_id IS NOT DISTINCT FROM g.building_id) AS counts,
        CASE WHEN money THEN app_private.pm_bf_late(ARRAY(SELECT s.id FROM seen s WHERE s.building_id IS NOT DISTINCT FROM g.building_id)) END AS late,
        CASE WHEN repairs THEN (SELECT count(*) FROM public.app_pm_requests r
           WHERE r.workspace_id = ws AND r.status NOT IN ('completed', 'closed', 'cancelled') AND r.urgency IN ('emergency', 'high')
             AND (r.pm_unit_id IN (SELECT s.id FROM seen s WHERE s.building_id IS NOT DISTINCT FROM g.building_id)
               OR (g.building_id IS NOT NULL AND r.pm_unit_id IS NULL AND r.building_id = g.building_id))
             AND app_private.pm_request_visible(r)) END AS urgent,
        CASE WHEN tenancy THEN (SELECT count(*) FROM public.app_pm_leases l
           WHERE l.pm_unit_id IN (SELECT s.id FROM seen s WHERE s.building_id IS NOT DISTINCT FROM g.building_id)
             AND l.status IN ('approved', 'active') AND l.ejar_number IS NULL AND app_private.pm_lease_visible(l)) END AS ejar_missing
        FROM groups g)
    SELECT jsonb_build_object(
      'totals', (SELECT jsonb_build_object('units', count(*), 'occupied', count(*) FILTER (WHERE occupancy = 'occupied'),
          'vacant', count(*) FILTER (WHERE occupancy = 'vacant'), 'unknown', count(*) FILTER (WHERE occupancy = 'unknown'),
          'preparing', count(*) FILTER (WHERE occupancy <> 'occupied' AND readiness IN ('inspection_required', 'repair', 'cleaning')),
          'late', CASE WHEN money THEN app_private.pm_bf_late(ARRAY(SELECT id FROM seen)) END) FROM seen),
      'buildings', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', r.building_id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en), 'name_en', coalesce(nullif(b.name_en, ''), b.name_ar),
          'number', b.building_number, 'city', b.city, 'district', b.district, 'manager', app_private.pm_user_name(b.manager_user_id),
          'late', r.late, 'urgent', r.urgent, 'ejar_missing', r.ejar_missing) || r.counts
          ORDER BY r.building_id IS NULL, coalesce(nullif(b.name_ar, ''), b.name_en), r.building_id), '[]'::jsonb)
        FROM rows_ r LEFT JOIN public.app_pm_buildings b ON b.id = r.building_id),
      'can', jsonb_build_object('manage', app_private.pm_holds('pm.properties.manage'), 'money', money, 'tenancy', tenancy, 'repairs', repairs,
        'money_hidden_reason', app_private.pm_bf_money_reason())));
END $$;

-- ---------------------------------------------------------------- one building
CREATE FUNCTION public.app_pm_building(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_pm_buildings; ws uuid := app_private.pm_ws(); money boolean; tenancy boolean; repairs boolean; files boolean;
  unit_ids uuid[]; month_from date; month_to date;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  PERFORM app_private.pm_require('pm.properties.buildings_view');
  -- No id: the units with no building, as one page (the buildings view's last row), so none goes missing.
  IF p_id IS NOT NULL THEN
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_id AND workspace_id = ws AND status = 'active';
    IF b.id IS NULL OR NOT app_private.pm_entity_visible('building', b.id) THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
    END IF;
  END IF;
  money := app_private.pm_bf_money(); tenancy := app_private.pm_bf_tenancy(); repairs := app_private.pm_bf_repairs();
  files := app_private.pm_holds('pm.properties.files_view') AND app_private.pm_holds('pm.papers.view');
  unit_ids := ARRAY(SELECT u.id FROM public.app_pm_units u WHERE u.workspace_id = ws AND u.building_id IS NOT DISTINCT FROM b.id
    AND u.status = 'active' AND app_private.pm_sees('pm.properties.view', NULL, u.id));
  month_from := date_trunc('month', app_private.pm_today())::date;
  month_to := (month_from + interval '1 month')::date;
  RETURN jsonb_build_object(
    'id', b.id, 'name_ar', b.name_ar, 'name_en', b.name_en, 'name', coalesce(nullif(b.name_ar, ''), b.name_en),
    'number', b.building_number, 'city', b.city, 'district', b.district, 'address', b.address, 'common_areas', b.common_areas,
    'manager', app_private.pm_user_name(b.manager_user_id), 'manager_id', b.manager_user_id, 'version', b.version, 'updated_at', b.updated_at,
    'units', (SELECT coalesce(jsonb_agg(app_private.pm_unit_facts(u) || jsonb_build_object('id', u.id, 'occupancy', u.occupancy,
        'lease_state', u.lease_state, 'readiness', u.readiness, 'marketing', u.marketing, 'alerts', to_jsonb(app_private.pm_unit_alerts(u)),
        'lease', app_private.pm_bf_lease_json(app_private.pm_bf_current_lease(u.id)),
        'late', CASE WHEN money THEN app_private.pm_bf_late(ARRAY[u.id]) END)
        ORDER BY app_private.pm_unit_facts(u)->>'label', u.id), '[]'::jsonb)
      FROM public.app_pm_units u WHERE u.id = ANY(unit_ids)),
    'collection', CASE WHEN money THEN (
      SELECT jsonb_build_object('month', month_from, 'due', coalesce(sum(d.amount), 0), 'collected', coalesce(sum(d.allocated), 0),
          'late', app_private.pm_bf_late(unit_ids))
        FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id
       WHERE l.pm_unit_id = ANY(unit_ids) AND l.status IN ('approved', 'active', 'ended', 'terminated') AND d.cancelled_at IS NULL
         AND d.due_on >= month_from AND d.due_on < month_to AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'repairs', CASE WHEN repairs THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'urgency', r.urgency,
        'status', r.status, 'created_at', r.created_at, 'pm_unit_id', r.pm_unit_id,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))
        ORDER BY CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, r.created_at), '[]'::jsonb)
      FROM public.app_pm_requests r
     WHERE r.workspace_id = ws AND r.status NOT IN ('completed', 'closed', 'cancelled')
       AND (r.pm_unit_id = ANY(unit_ids) OR (b.id IS NOT NULL AND r.pm_unit_id IS NULL AND r.building_id = b.id)) AND app_private.pm_request_visible(r)) END,
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', x.party_id, 'name', x.name, 'units', x.units, 'labels', x.labels)
        ORDER BY x.units DESC, x.name), '[]'::jsonb)
      FROM (SELECT (o->>'party_id')::uuid AS party_id, o->>'name' AS name, count(*) AS units,
              jsonb_agg(jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'share', (o->>'share')::numeric)
                ORDER BY app_private.pm_unit_facts(u)->>'label') AS labels
              FROM public.app_pm_units u CROSS JOIN LATERAL jsonb_array_elements(app_private.pm_unit_owners(u.id)) o
             WHERE u.id = ANY(unit_ids) GROUP BY 1, 2) x),
    'files', CASE WHEN files AND b.id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'file_id', f.file_id, 'kind', f.kind,
        'name', fi.original_name, 'added_at', f.added_at) ORDER BY f.added_at DESC), '[]'::jsonb)
      FROM public.app_pm_files f JOIN public.files fi ON fi.id = f.file_id
     WHERE f.entity = 'building' AND f.entity_id = b.id AND f.removed_at IS NULL AND fi.status = 'active') END,
    'ejar', CASE WHEN tenancy THEN (SELECT jsonb_build_object('leases', count(*), 'with_number', count(*) FILTER (WHERE l.ejar_number IS NOT NULL))
      FROM public.app_pm_leases l WHERE l.pm_unit_id = ANY(unit_ids) AND l.status IN ('approved', 'active') AND app_private.pm_lease_visible(l)) END,
    'can', jsonb_build_object('edit', b.id IS NOT NULL AND app_private.pm_holds('pm.properties.building_edit'), 'add_unit', app_private.pm_holds('pm.properties.manage'),
      'history', b.id IS NOT NULL AND app_private.pm_holds('pm.history.view'), 'money', money, 'tenancy', tenancy, 'repairs', repairs, 'files', files,
      'money_hidden_reason', app_private.pm_bf_money_reason()));
END $$;

-- ---------------------------------------------------------------- what the unit page adds
CREATE FUNCTION public.app_pm_unit_page(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; l public.app_pm_leases; money boolean; repairs boolean; open_lease boolean;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  money := app_private.pm_bf_money(); repairs := app_private.pm_bf_repairs();
  l := app_private.pm_bf_current_lease(u.id);
  open_lease := EXISTS (SELECT 1 FROM public.app_pm_leases x WHERE x.pm_unit_id = u.id AND x.status IN ('draft', 'approved', 'active'));
  RETURN jsonb_build_object(
    'id', u.id, 'version', u.version,
    -- The name the unit page shows, and its building, for the edit form's title and breadcrumb.
    'label', app_private.pm_unit_facts(u)->>'label',
    'building', (SELECT jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en), 'name_en', coalesce(nullif(b.name_en, ''), b.name_ar))
                   FROM public.app_pm_buildings b WHERE b.id = u.building_id),
    -- The unit's own facts, for its edit form (the developer's facts show where these are empty).
    'own', jsonb_build_object('label', u.label, 'unit_number', u.unit_number, 'floor', u.floor, 'area', u.area,
      'bedrooms', u.bedrooms, 'unit_type', u.unit_type, 'inventory', u.inventory_unit_id IS NOT NULL, 'building_id', u.building_id),
    'lease', app_private.pm_bf_lease_json(l),
    -- A lease still being drafted, so the page can say why the unit is not free for another (BW-R1-08).
    'pending_lease', CASE WHEN l.id IS NULL AND app_private.pm_bf_tenancy() THEN
      (SELECT jsonb_build_object('id', x.id, 'number', x.number, 'status', x.status) FROM public.app_pm_leases x
        WHERE x.pm_unit_id = u.id AND x.status = 'draft' AND app_private.pm_lease_visible(x) ORDER BY x.created_at DESC LIMIT 1) END,
    'payments', CASE WHEN money AND l.id IS NOT NULL AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
      app_private.pm_bf_late(ARRAY[u.id]) || jsonb_build_object('lease_id', l.id,
        'next_due', (SELECT jsonb_build_object('due_on', d.due_on, 'amount', d.amount - d.allocated) FROM public.app_pm_dues d
          WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.due_on >= app_private.pm_today() AND d.amount > d.allocated
          ORDER BY d.due_on LIMIT 1)) END,
    'repairs', CASE WHEN repairs THEN jsonb_build_object(
      'open', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'urgency', r.urgency, 'status', r.status,
          'created_at', r.created_at) ORDER BY r.created_at DESC), '[]'::jsonb)
        FROM public.app_pm_requests r WHERE r.pm_unit_id = u.id AND r.status NOT IN ('completed', 'closed', 'cancelled') AND app_private.pm_request_visible(r)),
      'last', (SELECT jsonb_build_object('id', r.id, 'title', r.title, 'status', r.status, 'at', coalesce(r.completed_at, r.closed_at, r.updated_at))
        FROM public.app_pm_requests r WHERE r.pm_unit_id = u.id AND r.status IN ('completed', 'closed') AND app_private.pm_request_visible(r)
        ORDER BY coalesce(r.completed_at, r.closed_at, r.updated_at) DESC LIMIT 1)) END,
    'can', jsonb_build_object('edit', app_private.pm_holds('pm.properties.unit_edit') AND u.status = 'active',
      'building_page', app_private.pm_holds('pm.properties.buildings_view'),
      'tenancy', app_private.pm_bf_tenancy(), 'money', money, 'repairs', repairs,
      'money_hidden_reason', app_private.pm_bf_money_reason(),
      -- A vacant unit with no lease being made or running is free for a lease; the button and the lease
      -- itself are Leasing's, behind its own permission.
      'lease_free', u.status = 'active' AND u.occupancy = 'vacant' AND NOT open_lease));
END $$;

-- ---------------------------------------------------------------- editing a building
CREATE FUNCTION public.app_pm_building_edit(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  rk text := nullif(btrim(coalesce(p->>'request_key', '')), ''); dup text := app_private.pm_text(p->>'duplicate_reason', 500);
  rid uuid := app_private.lz_uuid(p->>'id'); ver numeric := app_private.pm_num(p->>'expected_version');
  ar text := app_private.pm_text(p->>'name_ar', 160); en text := app_private.pm_text(p->>'name_en', 160);
  num text := app_private.pm_text(p->>'building_number', 40); city_ text := app_private.pm_text(p->>'city', 80);
  dist text := app_private.pm_text(p->>'district', 80); addr text := app_private.pm_text(p->>'address', 300);
  mgr uuid := app_private.lz_uuid(p->>'manager_user_id'); areas jsonb := coalesce(p->'common_areas', '[]'::jsonb);
  old_b public.app_pm_buildings; b public.app_pm_buildings; seen jsonb; matches jsonb := '[]'::jsonb; changed text[] := '{}';
  orphaned integer := 0; result jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.properties.building_edit');
  seen := app_private.pm_key_seen('building_edit', rk);
  IF seen IS NOT NULL THEN RETURN seen; END IF;
  SELECT * INTO old_b FROM public.app_pm_buildings WHERE id = rid AND workspace_id = ws AND status = 'active' FOR UPDATE;
  IF old_b.id IS NULL OR NOT app_private.pm_entity_visible('building', old_b.id) THEN
    RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
  END IF;
  IF ver IS NULL OR ver <> old_b.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
  IF ar IS NULL AND en IS NULL THEN RAISE EXCEPTION 'building_name: Write the building''s name' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(areas) <> 'array' OR jsonb_array_length(areas) > 50 OR EXISTS (SELECT 1 FROM jsonb_array_elements(areas) a
      WHERE jsonb_typeof(a) <> 'object' OR coalesce(a->>'key', '') !~ '^[a-z0-9_]{1,40}$' OR (coalesce(a->>'label_ar', '') = '' AND coalesce(a->>'label_en', '') = ''))
     OR (SELECT count(DISTINCT a->>'key') FROM jsonb_array_elements(areas) a) <> jsonb_array_length(areas) THEN
    RAISE EXCEPTION 'building_areas: Each shared area needs a key and a name' USING ERRCODE = 'WS422';
  END IF;
  IF mgr IS NOT NULL AND NOT app_private.pm_is_staff(mgr) THEN
    RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
  END IF;
  IF ar IS DISTINCT FROM old_b.name_ar THEN changed := changed || 'name_ar'::text; END IF;
  IF en IS DISTINCT FROM old_b.name_en THEN changed := changed || 'name_en'::text; END IF;
  IF num IS DISTINCT FROM old_b.building_number THEN changed := changed || 'building_number'::text; END IF;
  IF city_ IS DISTINCT FROM old_b.city THEN changed := changed || 'city'::text; END IF;
  IF dist IS DISTINCT FROM old_b.district THEN changed := changed || 'district'::text; END IF;
  IF addr IS DISTINCT FROM old_b.address THEN changed := changed || 'address'::text; END IF;
  IF mgr IS DISTINCT FROM old_b.manager_user_id THEN changed := changed || 'manager'::text; END IF;
  IF areas IS DISTINCT FROM old_b.common_areas THEN changed := changed || 'common_areas'::text; END IF;
  -- As creation: a building whose number, name, district or city changes is searched for what it may
  -- repeat (itself left out), and going ahead needs a reason.
  IF changed && ARRAY['name_ar', 'name_en', 'building_number', 'city', 'district'] THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0));
    matches := app_private.pm_building_matches(jsonb_build_object('id', old_b.id, 'name_ar', ar, 'name_en', en, 'building_number', num,
      'city', city_, 'district', dist));
    IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
      RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
    END IF;
  END IF;
  -- Taking the manager away leaves its units with no manager of their own with nobody in charge:
  -- only once the person has seen who will see them.
  IF old_b.manager_user_id IS NOT NULL AND mgr IS NULL THEN
    SELECT count(*) INTO orphaned FROM public.app_pm_units z WHERE z.building_id = old_b.id AND z.status = 'active' AND z.manager_user_id IS NULL;
    IF orphaned > 0 AND coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
      RAISE EXCEPTION 'unit_no_manager: Its units would have nobody in charge; choose a manager, or confirm who will see them' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  BEGIN
    UPDATE public.app_pm_buildings SET name_ar = ar, name_en = en, building_number = num, city = city_, district = dist, address = addr,
      manager_user_id = mgr, common_areas = areas, version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = old_b.id RETURNING * INTO b;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'building_duplicate: This project already has a building with this number' USING ERRCODE = 'WS409';
  END;
  PERFORM app_private.pm_log('building', b.id, 'building_updated', NULL,
    jsonb_build_object('name', coalesce(ar, en), 'manager', mgr, 'fields', to_jsonb(changed)));
  IF jsonb_array_length(matches) > 0 THEN
    PERFORM app_private.pm_log('building', b.id, 'changed_despite_matches', NULL, jsonb_build_object('matches', jsonb_array_length(matches),
      'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id')), dup);
  END IF;
  IF orphaned > 0 THEN
    PERFORM app_private.pm_log('building', b.id, 'no_manager_confirmed', NULL, jsonb_build_object('units', orphaned));
  END IF;
  result := jsonb_build_object('ok', true, 'id', b.id, 'version', b.version, 'fields', to_jsonb(changed));
  PERFORM app_private.pm_key_keep('building_edit', rk, b.id, result);
  RETURN result;
END $$;

-- ---------------------------------------------------------------- editing a unit's details
CREATE FUNCTION public.app_pm_unit_edit(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  rk text := nullif(btrim(coalesce(p->>'request_key', '')), ''); dup text := app_private.pm_text(p->>'duplicate_reason', 500);
  rid uuid := app_private.lz_uuid(p->>'id'); ver numeric := app_private.pm_num(p->>'expected_version');
  label_ text := app_private.pm_text(p->>'label', 80); num text := app_private.pm_text(p->>'unit_number', 40);
  floor_ text := app_private.pm_text(p->>'floor', 20); type_ text := app_private.pm_text(p->>'unit_type', 60);
  area_ numeric := app_private.pm_num(p->>'area'); beds numeric := app_private.pm_num(p->>'bedrooms');
  old_u public.app_pm_units; u public.app_pm_units; seen jsonb; matches jsonb := '[]'::jsonb; changed text[] := '{}'; facts jsonb; result jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.properties.unit_edit');
  seen := app_private.pm_key_seen('unit_edit', rk);
  IF seen IS NOT NULL THEN RETURN seen; END IF;
  SELECT * INTO old_u FROM public.app_pm_units WHERE id = rid AND workspace_id = ws AND status = 'active' FOR UPDATE;
  IF old_u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, old_u.id) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  IF ver IS NULL OR ver <> old_u.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
  IF old_u.inventory_unit_id IS NULL AND label_ IS NULL THEN
    RAISE EXCEPTION 'unit_identity: Link a developer''s unit or write the unit''s name' USING ERRCODE = 'WS422';
  END IF;
  IF (nullif(btrim(coalesce(p->>'area', '')), '') IS NOT NULL AND (area_ IS NULL OR area_ <= 0 OR area_ > 99999999))
     OR (nullif(btrim(coalesce(p->>'bedrooms', '')), '') IS NOT NULL AND (beds IS NULL OR beds <> trunc(beds) OR beds NOT BETWEEN 0 AND 50)) THEN
    RAISE EXCEPTION 'unit_facts: Check the area and the number of bedrooms' USING ERRCODE = 'WS422';
  END IF;
  IF label_ IS DISTINCT FROM old_u.label THEN changed := changed || 'label'::text; END IF;
  IF num IS DISTINCT FROM old_u.unit_number THEN changed := changed || 'unit_number'::text; END IF;
  IF floor_ IS DISTINCT FROM old_u.floor THEN changed := changed || 'floor'::text; END IF;
  IF area_ IS DISTINCT FROM old_u.area THEN changed := changed || 'area'::text; END IF;
  IF beds::integer IS DISTINCT FROM old_u.bedrooms THEN changed := changed || 'bedrooms'::text; END IF;
  IF type_ IS DISTINCT FROM old_u.unit_type THEN changed := changed || 'unit_type'::text; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0));
  UPDATE public.app_pm_units SET label = label_, unit_number = num, floor = floor_, area = area_, bedrooms = beds::integer, unit_type = type_,
    version = version + 1, updated_by = actor, updated_at = now() WHERE id = old_u.id RETURNING * INTO u;
  -- As unit_save: a unit whose number or name changes is searched, by what it shows, for what it may repeat.
  IF changed && ARRAY['label', 'unit_number'] THEN
    facts := app_private.pm_unit_facts(u);
    matches := app_private.pm_unit_matches(jsonb_build_object('id', u.id, 'building_id', u.building_id, 'label', facts->>'label', 'unit_number', facts->>'unit_number'));
    IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
      RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
    END IF;
  END IF;
  PERFORM app_private.pm_log('unit', u.id, 'unit_updated', u.id, jsonb_build_object('fields', to_jsonb(changed)));
  IF jsonb_array_length(matches) > 0 THEN
    PERFORM app_private.pm_log('unit', u.id, 'changed_despite_matches', u.id, jsonb_build_object('matches', jsonb_array_length(matches),
      'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id')), dup);
  END IF;
  result := jsonb_build_object('ok', true, 'id', u.id, 'version', u.version, 'fields', to_jsonb(changed));
  PERFORM app_private.pm_key_keep('unit_edit', rk, u.id, result);
  RETURN result;
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_bf_money(), app_private.pm_bf_money_reason(), app_private.pm_bf_tenancy(), app_private.pm_bf_repairs(),
  app_private.pm_bf_current_lease(uuid), app_private.pm_bf_lease_json(public.app_pm_leases), app_private.pm_bf_late(uuid[])
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_buildings_overview(), public.app_pm_building(uuid), public.app_pm_unit_page(uuid),
  public.app_pm_building_edit(jsonb), public.app_pm_unit_edit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_buildings_overview(), public.app_pm_building(uuid), public.app_pm_unit_page(uuid),
  public.app_pm_building_edit(jsonb), public.app_pm_unit_edit(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
