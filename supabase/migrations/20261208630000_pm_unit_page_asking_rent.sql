-- The unit page shows and edits the unit's asking rent (pm-buildings, 8 Dec 2026; the column, its key and its setter are
-- 20261208610000_pm_unit_asking_rent.sql, pm-lease).
--
-- * app_pm_unit_page also returns asking_rent and asking_rent_set_at (the unit's own, for whoever may see the unit), and
--   can.asking_rent: the person holds pm.properties.asking_rent_manage and the unit is active, so the page offers the
--   edit only where app_pm_unit_asking_rent_set would take it.
-- * last_starts_on: the start of the unit's latest lease the person may see, the same lease
--   app_pm_lease_create_options and app_pm_lease_request_prefill read (20261208610000). An asking rent set before that
--   day is older than that lease's rent, and the lease forms start from the lease's rent then (startingRent.ts), so the
--   page says so beside it instead of showing a figure the next lease will not use (BW-2). The date only, no amount.
-- The body of 20261206150000_pm_buildings_first.sql with those four keys; nothing else changes.
--
-- Additive and backward compatible: one read returns four more keys. No company data. Needs 20261208610000 first.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_pm_unit_page(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; l public.app_pm_leases; money boolean; repairs boolean; open_lease boolean; last_start date;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  money := app_private.pm_bf_money(); repairs := app_private.pm_bf_repairs();
  l := app_private.pm_bf_current_lease(u.id);
  -- The same latest lease the lease forms read (a lease version always has a rent).
  SELECT x.starts_on INTO last_start FROM public.app_pm_leases x JOIN public.app_pm_lease_versions v ON v.id = x.current_version_id
   WHERE x.pm_unit_id = u.id AND x.status <> 'cancelled' AND app_private.pm_lease_visible(x)
   ORDER BY x.starts_on DESC NULLS LAST, x.created_at DESC LIMIT 1;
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
    -- The yearly rent the office asks while the unit is vacant: the starting rent of its next lease (20261208610000).
    'asking_rent', u.asking_rent, 'asking_rent_set_at', u.asking_rent_set_at, 'last_starts_on', last_start,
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
      'asking_rent', app_private.pm_holds('pm.properties.asking_rent_manage') AND u.status = 'active',
      'building_page', app_private.pm_holds('pm.properties.buildings_view'),
      'tenancy', app_private.pm_bf_tenancy(), 'money', money, 'repairs', repairs,
      'money_hidden_reason', app_private.pm_bf_money_reason(),
      -- A vacant unit with no lease being made or running is free for a lease; the button and the lease
      -- itself are Leasing's, behind its own permission.
      'lease_free', u.status = 'active' AND u.occupancy = 'vacant' AND NOT open_lease));
END $$;

COMMIT;
