-- Property management: the lease, tenant and owner pages, and a lease from a vacant unit
-- (prototype 3 of the Osool study, owner approval 6 Dec 2026; docs/property-management.md,
-- "Lease, tenant and owner pages").
--
-- Only how things are shown and where a step starts change. Every fact, calculation and control
-- stays where it is:
-- * The lease page shows its rent schedule from the lease's own rent register (app_pm_rent for one
--   lease, which still requires pm.rent.view and the rent switch), plus the sum already allocated to
--   its dues. Recording a payment and the accountant's verification are the existing rent commands.
-- * A person's tenant page lists their leases (as the lease feed shows them, pm.leasing.view and its
--   scope) and, with pm.rent.view and rent switched on, each lease's existing balance and the latest
--   recorded payments.
-- * A person's owner page lists their units and shares (pm.properties.view and its scope), the
--   management agreements they own with their current approved terms (fee, the office's repair
--   limit; pm.agreements.view) and, with pm.finance.view and rent switched on, the existing owner
--   position (app_private.pm_owner_position) and their payouts. Payouts keep propose, approve,
--   record (app_pm_finance_action).
-- * A lease from a vacant unit enters the leasing-request chain (owner decision: option A of the
--   approved HQ map): it submits a leasing application prefilled with the unit, through the existing
--   application_save command (pm.leasing.manage). Approval and the draft follow as today.
--
-- Each new page, section and button has its own key (AGENTS.md product rule 1), required here and in
-- the screens, and seeded to the roles that already had that access, so no one's access changes:
--   pm.leases.schedule_view      to every role holding pm.rent.view
--   pm.parties.tenant_page       to every role holding pm.parties.view
--   pm.parties.owner_page        to every role holding pm.parties.view
--   pm.leasing.request_from_unit to every role holding pm.leasing.manage
-- Each function still requires the existing key of every fact it shows.
--
-- Additive and backward compatible: four keys and five new read/request functions. No table change,
-- no replaced function body, no company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.leases.schedule_view', 'property', false, false, 'See the rent schedule on the lease page', 'عرض جدول الدفعات في صفحة العقد', 39),
 ('pm.parties.tenant_page', 'property', false, false, 'Open a person''s tenant page: leases, balance and payments', 'فتح صفحة المستأجر: عقوده ورصيده ودفعاته', 40),
 ('pm.parties.owner_page', 'property', false, false, 'Open a person''s owner page: units, fee, limit and balances', 'فتح صفحة المالك: وحداته وأتعابه وحده ورصيده', 41),
 ('pm.leasing.request_from_unit', 'property', false, false, 'Start a leasing request from a vacant unit', 'بدء طلب تأجير من وحدة شاغرة', 42)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, g.new_key, 'all'
  FROM (VALUES ('pm.leases.schedule_view', 'pm.rent.view'), ('pm.parties.tenant_page', 'pm.parties.view'),
               ('pm.parties.owner_page', 'pm.parties.view'), ('pm.leasing.request_from_unit', 'pm.leasing.manage')) g(new_key, old_key)
  JOIN public.app_workspace_role_permissions m ON m.permission_key = g.old_key
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the lease's rent schedule
CREATE FUNCTION public.app_pm_lease_schedule(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.leases.schedule_view');
  -- The lease's own rent register, with its permission, scope and the rent switch.
  r := public.app_pm_rent(jsonb_build_object('lease', p_lease::text));
  RETURN r || jsonb_build_object(
    'paid', (SELECT coalesce(sum(d.allocated), 0) FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id
      WHERE d.lease_id = p_lease AND d.cancelled_at IS NULL AND l.workspace_id = app_private.pm_ws()
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'today', app_private.pm_today());
END $$;

-- ---------------------------------------------------------------- a person as tenant
CREATE FUNCTION public.app_pm_tenant_page(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_pm_parties; leasing boolean := app_private.pm_holds('pm.leasing.view');
  money boolean := app_private.pm_holds('pm.rent.view') AND coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  leases jsonb; receipts jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.parties.tenant_page');
  PERFORM app_private.pm_require('pm.parties.view');
  SELECT * INTO p FROM public.app_pm_parties WHERE id = p_party AND workspace_id = app_private.pm_ws();
  IF p.id IS NULL OR NOT app_private.pm_party_visible(p) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
  IF leasing THEN
    SELECT coalesce(jsonb_agg(app_private.pm_lease_row(l) || jsonb_build_object('role', lp.role,
        'building', (SELECT jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en), 'name_en', coalesce(nullif(b.name_en, ''), b.name_ar))
          FROM public.app_pm_units u JOIN public.app_pm_buildings b ON b.id = u.building_id WHERE u.id = l.pm_unit_id),
        'balance', CASE WHEN money AND l.status IN ('approved', 'active', 'ended', 'terminated') AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)
          THEN app_private.pm_lease_balance(l.id) END)
      ORDER BY CASE l.status WHEN 'active' THEN 0 WHEN 'approved' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, l.starts_on DESC NULLS FIRST, l.number), '[]'::jsonb)
      INTO leases
      FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
     WHERE lp.party_id = p.id AND l.workspace_id = app_private.pm_ws() AND app_private.pm_lease_visible(l);
  END IF;
  IF money THEN
    SELECT coalesce(jsonb_agg(x.row ORDER BY x.received_on DESC, x.recorded_at DESC), '[]'::jsonb) INTO receipts FROM (
      SELECT r.received_on, r.recorded_at, jsonb_build_object('id', r.id, 'lease_id', r.lease_id, 'lease', l.number, 'amount', r.amount,
          'received_on', r.received_on, 'method', r.method, 'status', r.status) AS row
        FROM public.app_pm_receipts r JOIN public.app_pm_leases l ON l.id = r.lease_id
       WHERE l.workspace_id = app_private.pm_ws() AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)
         AND EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.party_id = p.id AND lp.role = 'tenant')
       ORDER BY r.received_on DESC, r.recorded_at DESC LIMIT 20) x;
  END IF;
  RETURN jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'phone', p.phone, 'roles', to_jsonb(app_private.pm_party_roles(p.id)),
    'leases', leases, 'receipts', receipts,
    'can', jsonb_build_object('leasing', leasing, 'money', money, 'record', money AND app_private.pm_holds('pm.rent.record'),
      'schedule', app_private.pm_holds('pm.leases.schedule_view')));
END $$;

-- ---------------------------------------------------------------- a person as owner
CREATE FUNCTION public.app_pm_owner_page(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p public.app_pm_parties; props boolean := app_private.pm_holds('pm.properties.view'); agreements_ boolean := app_private.pm_holds('pm.agreements.view');
  money boolean := app_private.pm_holds('pm.finance.view') AND coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  units jsonb; agreements jsonb; payouts jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.parties.owner_page');
  PERFORM app_private.pm_require('pm.parties.view');
  SELECT * INTO p FROM public.app_pm_parties WHERE id = p_party AND workspace_id = app_private.pm_ws();
  IF p.id IS NULL OR NOT app_private.pm_party_visible(p) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
  IF props THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('ownership_id', o.id, 'pm_unit_id', u.id, 'unit', app_private.pm_unit_facts(u)->>'label',
        'building', CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_build_object('id', b.id, 'name', coalesce(nullif(b.name_ar, ''), b.name_en),
          'name_en', coalesce(nullif(b.name_en, ''), b.name_ar)) END,
        'share', o.share, 'since', o.effective_from, 'until', o.effective_to, 'occupancy', u.occupancy, 'lease_state', u.lease_state)
      ORDER BY coalesce(b.name_ar, b.name_en, ''), app_private.pm_unit_facts(u)->>'label', o.effective_from DESC), '[]'::jsonb)
      INTO units
      FROM public.app_pm_ownership o JOIN public.app_pm_units u ON u.id = o.pm_unit_id LEFT JOIN public.app_pm_buildings b ON b.id = u.building_id
     WHERE o.party_id = p.id AND o.workspace_id = app_private.pm_ws() AND o.effective_from <= app_private.pm_today()
       AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())
       AND app_private.pm_sees('pm.properties.view', NULL, o.pm_unit_id);
  END IF;
  IF agreements_ THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'number', a.number, 'status', a.status, 'starts_on', a.starts_on, 'ends_on', a.ends_on,
        'terms', (SELECT jsonb_build_object('fee_basis', t.fee_basis, 'fee_percent', t.fee_percent, 'fee_fixed', t.fee_fixed, 'repair_limit', t.repair_limit,
            'reserve_amount', t.reserve_amount, 'effective_from', t.effective_from)
          FROM public.app_pm_agreement_terms t WHERE t.agreement_id = a.id AND t.status = 'approved' AND t.effective_from <= app_private.pm_today()
          ORDER BY t.effective_from DESC LIMIT 1))
      ORDER BY CASE a.status WHEN 'active' THEN 0 ELSE 1 END, a.starts_on DESC, a.number), '[]'::jsonb)
      INTO agreements
      FROM public.app_pm_agreements a
     WHERE a.workspace_id = app_private.pm_ws() AND a.owner_party_id = p.id AND app_private.pm_agreement_visible(a.id);
  END IF;
  IF money THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'amount', s.amount, 'status', s.status, 'proposed_at', s.proposed_at,
        'approved_at', s.approved_at, 'paid_on', s.paid_on, 'reference', s.reference) ORDER BY s.proposed_at DESC), '[]'::jsonb)
      INTO payouts FROM public.app_pm_settlements s WHERE s.workspace_id = app_private.pm_ws() AND s.owner_party_id = p.id;
  END IF;
  RETURN jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'phone', p.phone, 'roles', to_jsonb(app_private.pm_party_roles(p.id)),
    'units', units, 'agreements', agreements, 'position', CASE WHEN money THEN app_private.pm_owner_position(p.id) END, 'payouts', payouts,
    'can', jsonb_build_object('properties', props, 'agreements', agreements_, 'money', money,
      'settle', money AND app_private.pm_holds('pm.finance.settle')));
END $$;

-- ---------------------------------------------------------------- a lease from a vacant unit (leasing request, option A)
-- What the short form shows before anything is typed: the unit, its building and owners, and the
-- rent and payment cycle of the unit's latest lease the person may see as a starting value they can change,
-- the unit's latest open request the person may see, and the caller's own latest open request for the unit
-- (the form uses it to recognise a send whose reply was lost, without comparing clocks).
CREATE FUNCTION public.app_pm_lease_request_prefill(p_unit uuid) RETURNS jsonb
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
    'last_rent', last_.annual_rent, 'last_cycle', last_.payment_cycle,
    'open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_by', a.created_by, 'party', (SELECT app_private.pm_party_name(x) FROM public.app_pm_parties x WHERE x.id = a.party_id),
        'created_at', a.created_at) FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted'
        -- The same visibility as the leasing feed's applications (which name the applicant).
        AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id)
      ORDER BY a.created_at DESC LIMIT 1),
    'my_open_request', (SELECT jsonb_build_object('id', a.id, 'party_id', a.party_id, 'created_at', a.created_at)
      FROM public.app_pm_applications a WHERE a.pm_unit_id = u.id AND a.status = 'submitted' AND a.created_by = app_private.pm_actor()
      ORDER BY a.created_at DESC LIMIT 1));
END $$;

-- Submits the prefilled leasing application. The unit must be vacant; everything else (the
-- person, rent, cycle, start, months and the application's own checks) is application_save's.
CREATE FUNCTION public.app_pm_lease_request_from_unit(p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); u public.app_pm_units;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.request_from_unit');
  PERFORM app_private.pm_require('pm.leasing.manage');
  SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(p->>'pm_unit_id') AND workspace_id = app_private.pm_ws() AND status = 'active' FOR UPDATE;
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  IF u.occupancy <> 'vacant' THEN RAISE EXCEPTION 'unit_not_vacant: This unit is not recorded as vacant' USING ERRCODE = 'WS409'; END IF;
  -- A vacant unit whose next lease is already approved or running is taken (the portfolio's own rule).
  IF u.lease_state IN ('pending', 'active') THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
  IF app_private.lz_uuid(p->>'party_id') IS NULL THEN RAISE EXCEPTION 'party_not_found: Choose the tenant' USING ERRCODE = 'WS404'; END IF;
  RETURN public.app_pm_leasing_action('application_save', jsonb_build_object('pm_unit_id', u.id, 'party_id', p->>'party_id',
    'annual_rent', p->>'annual_rent', 'payment_cycle', p->>'payment_cycle', 'starts_on', p->>'starts_on', 'months', p->>'months',
    'notes', p->>'notes'));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public.app_pm_lease_schedule(uuid), public.app_pm_tenant_page(uuid), public.app_pm_owner_page(uuid),
  public.app_pm_lease_request_prefill(uuid), public.app_pm_lease_request_from_unit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_lease_schedule(uuid), public.app_pm_tenant_page(uuid), public.app_pm_owner_page(uuid),
  public.app_pm_lease_request_prefill(uuid), public.app_pm_lease_request_from_unit(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
