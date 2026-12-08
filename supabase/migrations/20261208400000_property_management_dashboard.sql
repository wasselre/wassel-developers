-- Property management: the Dashboard place «لوحة المؤشرات» (owner, 8 Dec 2026: "create a new page before today's
-- page, called Dashboard, where it's just dashboards, numbers, graphs, bars, and charts"; docs/pm-dashboard.md).
--
-- * One new key, pm.dashboard.view, opens the place. It is seeded to every property role that holds pm.today.view,
--   so the release changes nobody's access; the owner moves it per role afterwards.
-- * One read-only function, app_pm_dashboard(months, building, owner): figures and monthly series for six sections.
--   Each section comes back only for the keys that already open that area, and follows that area's own scope
--   (own / team / all) exactly as its place does:
--     portfolio     pm.properties.view   units by pm_sees('pm.properties.view')
--     leasing       pm.leasing.view      leases by pm_lease_visible
--     collections   pm.rent.view         leases by pm_rent_visible (Collections' own filter); amounts only while rent is on
--     owner_money   pm.finance.view      as Today's payouts and Finance (workspace-wide); only while rent is on
--     maintenance   pm.maintenance.view  requests by pm_request_visible; repair spend also needs pm.finance.view
--     agreements    pm.agreements.view   agreements by pm_agreement_visible; missing papers also need pm.papers.view
--   A section the person may not see is NULL (the screen hides it), never zeros. Filtering by owner needs
--   pm.parties.view, the key that shows owners' names.
-- * Helpers app_private.pm_dashboard_units / pm_dashboard_buildings are STABLE and write nothing. The whole call tree
--   (pm_sees, pm_lease_visible, pm_rent_visible, pm_lease_balance, pm_request_visible, pm_agreement_visible,
--   pm_owner_position, pm_unit_agreement, pm_unit_facts, pm_tenant_of, pm_party_name, pm_settings, pm_today) only reads,
--   uses no temporary table, and is safe on a read replica.
--
-- Additive and backward compatible: one key, three new functions, no table or existing body changed. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- key
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.dashboard.view', 'property', false, false, 'Open the Dashboard: property management''s figures and charts',
  'فتح لوحة المؤشرات: أرقام إدارة الأملاك ورسومها البيانية', 1)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT m.role_id, 'pm.dashboard.view', 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE m.permission_key = 'pm.today.view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- helpers
-- The active units the building and owner filters leave, before any area's scope.
CREATE FUNCTION app_private.pm_dashboard_units(p_building uuid, p_owner uuid) RETURNS TABLE (id uuid, building_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT u.id, u.building_id FROM public.app_pm_units u
   WHERE u.workspace_id = app_private.pm_ws() AND u.status = 'active'
     AND (p_building IS NULL OR u.building_id = p_building)
     AND (p_owner IS NULL OR EXISTS (SELECT 1 FROM public.app_pm_ownership o
       WHERE o.pm_unit_id = u.id AND o.party_id = p_owner AND o.effective_from <= app_private.pm_today()
         AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today()))) $$;

-- A building's display names, for the charts.
CREATE FUNCTION app_private.pm_dashboard_building(p_building uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_building IS NULL THEN jsonb_build_object('id', NULL, 'name_ar', NULL, 'name_en', NULL)
    ELSE (SELECT jsonb_build_object('id', b.id, 'name_ar', nullif(btrim(b.name_ar), ''), 'name_en', nullif(btrim(b.name_en), ''))
            FROM public.app_pm_buildings b WHERE b.id = p_building) END $$;

-- ---------------------------------------------------------------- the dashboard
CREATE FUNCTION public.app_pm_dashboard(p_months integer DEFAULT 12, p_building uuid DEFAULT NULL, p_owner uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  ws uuid := app_private.pm_ws();
  t date := app_private.pm_today();
  m date := date_trunc('month', app_private.pm_today())::date;
  n integer := CASE WHEN p_months IN (3, 6, 12) THEN p_months ELSE 12 END;
  m0 date; m2 date;
  rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  filtered boolean := p_building IS NOT NULL OR p_owner IS NOT NULL;
  finance boolean := app_private.pm_holds('pm.finance.view');
  out jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.dashboard.view');
  IF p_owner IS NOT NULL AND NOT app_private.pm_holds('pm.parties.view') THEN
    RAISE EXCEPTION 'permission_required: pm.parties.view' USING ERRCODE = 'WS403';
  END IF;
  m0 := (m - make_interval(months => n - 1))::date;
  m2 := (m + interval '1 month')::date;

  out := jsonb_build_object('as_of', now(), 'today', t, 'months', n, 'from', m0, 'rent_enabled', rent,
    'filters', jsonb_build_object('building', p_building, 'owner', p_owner),
    'portfolio', NULL, 'leasing', NULL, 'collections', NULL, 'owner_money', NULL, 'maintenance', NULL, 'agreements', NULL);

  -- The filter choices: buildings holding a unit the person sees in any area they hold; owners only with pm.parties.view.
  out := out || jsonb_build_object('options', jsonb_build_object(
    'buildings', coalesce((SELECT jsonb_agg(app_private.pm_dashboard_building(x.building_id) ORDER BY x.building_id) FROM (
      SELECT DISTINCT u.building_id FROM public.app_pm_units u
       WHERE u.workspace_id = ws AND u.status = 'active' AND u.building_id IS NOT NULL
         AND (app_private.pm_sees('pm.properties.view', NULL, u.id) OR app_private.pm_sees('pm.leasing.view', NULL, u.id)
           OR app_private.pm_sees('pm.rent.view', NULL, u.id) OR app_private.pm_sees('pm.maintenance.view', NULL, u.id))) x), '[]'::jsonb),
    'owners', CASE WHEN app_private.pm_holds('pm.parties.view') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p))
        ORDER BY app_private.pm_party_name(p), p.id) FROM public.app_pm_parties p
       WHERE p.workspace_id = ws AND EXISTS (SELECT 1 FROM public.app_pm_ownership o JOIN public.app_pm_units u ON u.id = o.pm_unit_id AND u.status = 'active'
         WHERE o.party_id = p.id AND o.effective_from <= t AND (o.effective_to IS NULL OR o.effective_to >= t)
           AND (app_private.pm_sees('pm.properties.view', NULL, u.id) OR app_private.pm_sees('pm.leasing.view', NULL, u.id)
             OR app_private.pm_sees('pm.rent.view', NULL, u.id) OR app_private.pm_sees('pm.maintenance.view', NULL, u.id)))), '[]'::jsonb) END));

  -- ------------------------------------------------------------ 1. portfolio
  IF app_private.pm_holds('pm.properties.view') THEN
    out := out || jsonb_build_object('portfolio', (
      WITH un AS (SELECT u.* FROM public.app_pm_units u JOIN app_private.pm_dashboard_units(p_building, p_owner) f ON f.id = u.id
                   WHERE app_private.pm_sees('pm.properties.view', NULL, u.id)),
      bl AS (SELECT un.building_id, count(*) AS units, count(*) FILTER (WHERE occupancy = 'occupied') AS occupied,
               count(*) FILTER (WHERE occupancy = 'vacant') AS vacant, count(*) FILTER (WHERE occupancy = 'unknown') AS unknown
               FROM un GROUP BY un.building_id)
      SELECT jsonb_build_object(
        'buildings', (SELECT count(DISTINCT building_id) FROM un WHERE building_id IS NOT NULL),
        'units', (SELECT count(*) FROM un),
        'occupancy', jsonb_build_object('occupied', (SELECT count(*) FROM un WHERE occupancy = 'occupied'),
          'vacant', (SELECT count(*) FROM un WHERE occupancy = 'vacant'), 'unknown', (SELECT count(*) FROM un WHERE occupancy = 'unknown')),
        'readiness', (SELECT jsonb_object_agg(k, (SELECT count(*) FROM un WHERE readiness = k)) FROM unnest(ARRAY['ready', 'inspection_required', 'repair', 'cleaning', 'blocked']) k),
        'marketing', (SELECT jsonb_object_agg(k, (SELECT count(*) FROM un WHERE marketing = k)) FROM unnest(ARRAY['published', 'approved', 'paused', 'not_authorised', 'withdrawn']) k),
        'by_building', coalesce((SELECT jsonb_agg(app_private.pm_dashboard_building(bl.building_id) || jsonb_build_object('units', bl.units,
            'occupied', bl.occupied, 'vacant', bl.vacant, 'unknown', bl.unknown) ORDER BY bl.vacant DESC, bl.units DESC, bl.building_id) FROM bl), '[]'::jsonb))));
  END IF;

  -- ------------------------------------------------------------ 2. leasing
  IF app_private.pm_holds('pm.leasing.view') THEN
    out := out || jsonb_build_object('leasing', (
      WITH le AS (SELECT l.* FROM public.app_pm_leases l
                   WHERE l.workspace_id = ws AND app_private.pm_lease_visible(l)
                     AND (NOT filtered OR l.pm_unit_id IN (SELECT f.id FROM app_private.pm_dashboard_units(p_building, p_owner) f))),
      started AS (SELECT le.* FROM le WHERE le.status IN ('approved', 'active', 'ended', 'terminated') AND le.starts_on >= m0 AND le.starts_on < m2),
      -- Active leases still waiting on what comes next: one whose next lease for the same tenant on the same unit is
      -- already approved or active is renewed, so it is not ending work.
      ending AS (SELECT le.* FROM le WHERE le.status = 'active' AND le.ends_on IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_leases nx
                  WHERE nx.pm_unit_id = le.pm_unit_id AND nx.id <> le.id AND nx.status IN ('approved', 'active') AND nx.starts_on > le.starts_on
                    AND app_private.pm_tenant_of(nx.id) = app_private.pm_tenant_of(le.id)))
      SELECT jsonb_build_object(
        'active', (SELECT count(*) FROM le WHERE status = 'active'),
        'expiring', jsonb_build_object(
          'past', (SELECT count(*) FROM ending WHERE ends_on < t),
          'd30', (SELECT count(*) FROM ending WHERE ends_on BETWEEN t AND t + 30),
          'd60', (SELECT count(*) FROM ending WHERE ends_on BETWEEN t AND t + 60),
          'd90', (SELECT count(*) FROM ending WHERE ends_on BETWEEN t AND t + 90)),
        -- A renewal: a lease starting in the period on a unit where the same tenant had an earlier lease.
        'renewals', (SELECT count(*) FROM started s WHERE EXISTS (SELECT 1 FROM public.app_pm_leases p
            WHERE p.pm_unit_id = s.pm_unit_id AND p.id <> s.id AND p.status IN ('active', 'ended', 'terminated') AND p.starts_on < s.starts_on
              AND app_private.pm_tenant_of(p.id) = app_private.pm_tenant_of(s.id))),
        'new_by_month', (SELECT jsonb_agg(jsonb_build_object('month', g.mo, 'count', (SELECT count(*) FROM started s
            WHERE s.starts_on >= g.mo AND s.starts_on < (g.mo + interval '1 month')::date)) ORDER BY g.mo)
          FROM (SELECT generate_series(m0, m, interval '1 month')::date AS mo) g),
        'average_annual_rent', (SELECT round(avg(v.annual_rent), 2) FROM le JOIN public.app_pm_lease_versions v ON v.id = le.current_version_id WHERE le.status = 'active'),
        'rent_counted', (SELECT count(*) FROM le JOIN public.app_pm_lease_versions v ON v.id = le.current_version_id WHERE le.status = 'active'))));
  END IF;

  -- ------------------------------------------------------------ 3. collections
  IF app_private.pm_holds('pm.rent.view') THEN
    IF NOT rent THEN
      out := out || jsonb_build_object('collections', jsonb_build_object('rent_enabled', false));
    ELSE
      out := out || jsonb_build_object('collections', (
        WITH v AS (SELECT x.* FROM app_private.pm_rent_visible() x
                    WHERE NOT filtered OR x.pm_unit_id IN (SELECT f.id FROM app_private.pm_dashboard_units(p_building, p_owner) f)),
        du AS (SELECT d.* FROM public.app_pm_dues d JOIN v ON v.id = d.lease_id WHERE d.cancelled_at IS NULL),
        late AS (SELECT du.lease_id, du.amount - du.allocated AS left_amount, t - du.due_on AS days FROM du
                   JOIN v ON v.id = du.lease_id AND v.status IN ('active', 'ended', 'terminated')
                  WHERE du.allocated < du.amount AND du.due_on < t),
        lease_late AS (SELECT v.id, v.number, v.pm_unit_id, (v.balance->>'overdue')::numeric AS overdue FROM v
                        WHERE v.status IN ('active', 'ended', 'terminated') AND (v.balance->>'overdue')::numeric > 0)
        SELECT jsonb_build_object('rent_enabled', true,
          'due_month', (SELECT coalesce(sum(amount), 0) FROM du WHERE due_on >= m AND due_on < m2),
          'collected_month', (SELECT coalesce(sum(allocated), 0) FROM du WHERE due_on >= m AND due_on < m2),
          'late_total', (SELECT coalesce(sum(overdue), 0) FROM lease_late),
          'late_leases', (SELECT count(*) FROM lease_late),
          'by_month', (SELECT jsonb_agg(jsonb_build_object('month', g.mo,
              'due', (SELECT coalesce(sum(amount), 0) FROM du WHERE due_on >= g.mo AND due_on < (g.mo + interval '1 month')::date),
              'collected', (SELECT coalesce(sum(allocated), 0) FROM du WHERE due_on >= g.mo AND due_on < (g.mo + interval '1 month')::date)) ORDER BY g.mo)
            FROM (SELECT generate_series(m0, m, interval '1 month')::date AS mo) g),
          'late_by_age', jsonb_build_array(
            jsonb_build_object('band', '0_30', 'amount', (SELECT coalesce(sum(left_amount), 0) FROM late WHERE days <= 30), 'leases', (SELECT count(DISTINCT lease_id) FROM late WHERE days <= 30)),
            jsonb_build_object('band', '31_60', 'amount', (SELECT coalesce(sum(left_amount), 0) FROM late WHERE days BETWEEN 31 AND 60), 'leases', (SELECT count(DISTINCT lease_id) FROM late WHERE days BETWEEN 31 AND 60)),
            jsonb_build_object('band', '61_90', 'amount', (SELECT coalesce(sum(left_amount), 0) FROM late WHERE days BETWEEN 61 AND 90), 'leases', (SELECT count(DISTINCT lease_id) FROM late WHERE days BETWEEN 61 AND 90)),
            jsonb_build_object('band', '90_plus', 'amount', (SELECT coalesce(sum(left_amount), 0) FROM late WHERE days > 90), 'leases', (SELECT count(DISTINCT lease_id) FROM late WHERE days > 90))),
          'top_late', coalesce((SELECT jsonb_agg(x.row ORDER BY x.overdue DESC, x.number) FROM (
            SELECT ll.overdue, ll.number, jsonb_build_object('lease_id', ll.id, 'number', ll.number, 'overdue', ll.overdue,
              'since', app_private.pm_rent_late_since(ll.id),
              'unit', (SELECT jsonb_build_object('id', u.id, 'label', app_private.pm_unit_facts(u)->>'label', 'building', app_private.pm_dashboard_building(u.building_id)) FROM public.app_pm_units u WHERE u.id = ll.pm_unit_id),
              'tenant', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(ll.id))) AS row
            FROM lease_late ll ORDER BY ll.overdue DESC, ll.number LIMIT 5) x), '[]'::jsonb))));
    END IF;
  END IF;

  -- ------------------------------------------------------------ 4. owner money
  IF finance THEN
    IF NOT rent THEN
      out := out || jsonb_build_object('owner_money', jsonb_build_object('rent_enabled', false));
    ELSE
      out := out || jsonb_build_object('owner_money', (
        -- With a building or owner filter: the owners of the units it leaves; without one, every owner in the books.
        WITH ow AS (
          SELECT DISTINCT jl.party_id AS id FROM public.app_pm_journal_lines jl JOIN public.app_pm_journals j ON j.id = jl.journal_id
           WHERE NOT filtered AND j.workspace_id = ws AND jl.account = 'owner_payable' AND jl.party_id IS NOT NULL
          UNION
          SELECT s.owner_party_id FROM public.app_pm_settlements s WHERE NOT filtered AND s.workspace_id = ws
          UNION
          SELECT DISTINCT o.party_id FROM public.app_pm_ownership o JOIN app_private.pm_dashboard_units(p_building, p_owner) f ON f.id = o.pm_unit_id
           WHERE filtered AND o.effective_from <= t AND (o.effective_to IS NULL OR o.effective_to >= t) AND (p_owner IS NULL OR o.party_id = p_owner)),
        st AS (SELECT s.* FROM public.app_pm_settlements s JOIN ow ON ow.id = s.owner_party_id WHERE s.workspace_id = ws)
        -- The books keep owner money per owner, not per building: with a filter the figures are those owners' whole
        -- totals, and the answer says so (scope 'owners') so the screen names it.
        SELECT jsonb_build_object('rent_enabled', true,
          'scope', CASE WHEN filtered THEN 'owners' ELSE 'all' END,
          'owners', (SELECT count(*) FROM ow),
          'due_to_owners', coalesce((SELECT sum((app_private.pm_owner_position(ow.id)->>'available')::numeric) FROM ow), 0),
          'paid_by_month', (SELECT jsonb_agg(jsonb_build_object('month', g.mo,
              'amount', (SELECT coalesce(sum(amount), 0) FROM st WHERE status = 'recorded' AND paid_on >= g.mo AND paid_on < (g.mo + interval '1 month')::date),
              'count', (SELECT count(*) FROM st WHERE status = 'recorded' AND paid_on >= g.mo AND paid_on < (g.mo + interval '1 month')::date)) ORDER BY g.mo)
            FROM (SELECT generate_series(m0, m, interval '1 month')::date AS mo) g),
          'statements_issued', (SELECT count(*) FROM public.app_pm_statements x JOIN ow ON ow.id = x.owner_party_id
             WHERE x.workspace_id = ws AND x.issued_at >= m0 AND x.issued_at < m2),
          'awaiting_approval', jsonb_build_object('count', (SELECT count(*) FROM st WHERE status = 'proposed'), 'amount', (SELECT coalesce(sum(amount), 0) FROM st WHERE status = 'proposed')),
          'awaiting_transfer', jsonb_build_object('count', (SELECT count(*) FROM st WHERE status = 'approved'), 'amount', (SELECT coalesce(sum(amount), 0) FROM st WHERE status = 'approved')))));
    END IF;
  END IF;

  -- ------------------------------------------------------------ 5. maintenance
  IF app_private.pm_holds('pm.maintenance.view') THEN
    out := out || jsonb_build_object('maintenance', (
      WITH rq AS (SELECT r.*, coalesce(r.building_id, (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id)) AS place_building
                    FROM public.app_pm_requests r
                   WHERE r.workspace_id = ws AND app_private.pm_request_visible(r)
                     AND (NOT filtered
                       OR r.pm_unit_id IN (SELECT f.id FROM app_private.pm_dashboard_units(p_building, p_owner) f)
                       OR (r.pm_unit_id IS NULL AND p_owner IS NULL AND r.building_id = p_building))),
      opn AS (SELECT * FROM rq WHERE status NOT IN ('completed', 'closed', 'cancelled')),
      done AS (SELECT rq.*, coalesce(rq.closed_at, rq.completed_at) AS done_at FROM rq
                WHERE rq.status IN ('completed', 'closed') AND coalesce(rq.closed_at, rq.completed_at) >= m0 AND coalesce(rq.closed_at, rq.completed_at) < m2),
      spend AS (SELECT b.amount, b.bill_date, rq.place_building FROM public.app_pm_bills b JOIN rq ON rq.id = b.request_id
                 WHERE finance AND rent AND b.workspace_id = ws AND b.status IN ('posted', 'paid') AND b.bill_date >= m0 AND b.bill_date < m2)
      SELECT jsonb_build_object(
        'open', (SELECT count(*) FROM opn),
        'by_status', (SELECT jsonb_object_agg(k, (SELECT count(*) FROM opn WHERE status = k))
          FROM unnest(ARRAY['new', 'triaged', 'quoting', 'awaiting_approval', 'approved', 'scheduled', 'in_progress']) k),
        'by_urgency', (SELECT jsonb_object_agg(k, (SELECT count(*) FROM opn WHERE urgency = k)) FROM unnest(ARRAY['emergency', 'high', 'normal', 'low']) k),
        'closed', (SELECT count(*) FROM done),
        'average_days_to_close', (SELECT round((avg(extract(epoch FROM done_at - created_at)) / 86400)::numeric, 1) FROM done),
        -- Repair spend is money: only with Finance's key, and only while rent and owner money are on.
        'spend', CASE WHEN finance AND rent THEN jsonb_build_object(
          'total', (SELECT coalesce(sum(amount), 0) FROM spend),
          'by_month', (SELECT jsonb_agg(jsonb_build_object('month', g.mo, 'buildings', coalesce((SELECT jsonb_agg(jsonb_build_object('building', s.place_building, 'amount', s.total) ORDER BY s.total DESC)
              FROM (SELECT place_building, sum(amount) AS total FROM spend WHERE bill_date >= g.mo AND bill_date < (g.mo + interval '1 month')::date GROUP BY place_building) s), '[]'::jsonb)) ORDER BY g.mo)
            FROM (SELECT generate_series(m0, m, interval '1 month')::date AS mo) g),
          'buildings', coalesce((SELECT jsonb_agg(app_private.pm_dashboard_building(x.place_building) || jsonb_build_object('amount', x.total) ORDER BY x.total DESC)
            FROM (SELECT place_building, sum(amount) AS total FROM spend GROUP BY place_building) x), '[]'::jsonb)) END)));
  END IF;

  -- ------------------------------------------------------------ 6. agreements and papers
  IF app_private.pm_holds('pm.agreements.view') THEN
    out := out || jsonb_build_object('agreements', (
      WITH ag AS (SELECT a.* FROM public.app_pm_agreements a
                   WHERE a.workspace_id = ws AND a.status = 'active' AND app_private.pm_agreement_visible(a.id)
                     AND (NOT filtered OR ((p_owner IS NULL OR a.owner_party_id = p_owner)
                       AND (p_building IS NULL OR EXISTS (SELECT 1 FROM public.app_pm_agreement_units au JOIN public.app_pm_units u ON u.id = au.pm_unit_id
                         WHERE au.agreement_id = a.id AND u.building_id = p_building))))),
      ls AS (SELECT l.* FROM public.app_pm_leases l
              WHERE l.workspace_id = ws AND l.status = 'active' AND app_private.pm_lease_visible(l)
                AND (NOT filtered OR l.pm_unit_id IN (SELECT f.id FROM app_private.pm_dashboard_units(p_building, p_owner) f)))
      SELECT jsonb_build_object(
        'active', (SELECT count(*) FROM ag),
        'expiring', jsonb_build_object(
          'past', (SELECT count(*) FROM ag WHERE ends_on < t),
          'd30', (SELECT count(*) FROM ag WHERE ends_on BETWEEN t AND t + 30),
          'd60', (SELECT count(*) FROM ag WHERE ends_on BETWEEN t AND t + 60),
          'd90', (SELECT count(*) FROM ag WHERE ends_on BETWEEN t AND t + 90)),
        'open_ended', (SELECT count(*) FROM ag WHERE ends_on IS NULL),
        -- Papers carry no expiry date in the app, so only what is missing is counted.
        'papers', CASE WHEN app_private.pm_holds('pm.papers.view') THEN jsonb_build_object(
          'agreements_unsigned', (SELECT count(*) FROM ag WHERE signed_file_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.app_pm_files pf WHERE pf.entity = 'agreement' AND pf.entity_id = ag.id AND pf.kind = 'contract' AND pf.removed_at IS NULL)),
          -- What the app records for a lease: its Ejar contract number, and the papers attached to it (any kind).
          'leases_without_ejar', CASE WHEN app_private.pm_holds('pm.leasing.view') THEN (SELECT count(*) FROM ls WHERE ls.ejar_number IS NULL) END,
          'leases_without_paper', CASE WHEN app_private.pm_holds('pm.leasing.view') THEN (SELECT count(*) FROM ls
             WHERE NOT EXISTS (SELECT 1 FROM public.app_pm_files pf WHERE pf.entity = 'lease' AND pf.entity_id = ls.id AND pf.removed_at IS NULL)) END) END)));
  END IF;

  RETURN out;
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_dashboard_units(uuid, uuid), app_private.pm_dashboard_building(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_dashboard(integer, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_dashboard(integer, uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
