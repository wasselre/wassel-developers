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
-- * Rent schedule on approval (owner: "then it's ready"): pm_version_approve now also makes the lease's rent schedule
--   (the existing, idempotent pm_dues_generate) when the approval is made in the app and rent is switched on for the
--   workspace. So a lease approved in the same save, a waiting lease approved later, and an amended version all get
--   their schedule at once; pm_dues_generate already supersedes the unpaid dues of an older version and never repeats a
--   period. Imports (p_source <> 'app') are left as they were: historic leases arrive with opening balances.
--
-- Additive and backward compatible: one key, two new functions, and pm_version_approve with the same signature and
-- every earlier check, plus the schedule step. No table change, no company data.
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

-- The same approval as 20261103100200_property_management_leasing.sql, plus the rent schedule (see the header).
CREATE OR REPLACE FUNCTION app_private.pm_version_approve(p_lease uuid, p_version uuid, p_source text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v public.app_pm_lease_versions; clash text; terms jsonb;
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
  END IF;
  UPDATE public.app_pm_lease_versions SET status = 'superseded' WHERE lease_id = l.id AND status = 'approved' AND id <> v.id;
  UPDATE public.app_pm_lease_versions SET status = 'approved', decided_by = app_private.pm_actor(), decided_at = now() WHERE id = v.id;
  UPDATE public.app_pm_leases SET current_version_id = v.id, starts_on = v.starts_on, ends_on = v.ends_on,
    status = CASE WHEN status = 'draft' THEN 'approved' ELSE status END, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now()
   WHERE id = l.id;
  PERFORM app_private.pm_refresh_lease_state(l.pm_unit_id);
  PERFORM app_private.pm_log('lease', l.id, 'version_approved', l.pm_unit_id, jsonb_build_object('version_no', v.version_no, 'annual_rent', v.annual_rent,
    'starts_on', v.starts_on, 'ends_on', v.ends_on), v.reason, p_source);
  IF p_source = 'app' AND coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false) THEN
    PERFORM app_private.pm_dues_generate(l.id);
  END IF;
END $$;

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
  -- The person must be able to open the lease they create (as lease_draft and version_approve require).
  PERFORM app_private.pm_require('pm.leasing.view');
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
      'my_latest_lease', (SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'created_at', l.created_at,
          'party_id', (SELECT lp.party_id FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'tenant' ORDER BY lp.party_id LIMIT 1))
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
  -- The person must be able to open the lease they create (as lease_draft and version_approve require).
  PERFORM app_private.pm_require('pm.leasing.view');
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

-- The schedule on approval now also runs for every amendment approved in the app, so replacing an older version's dues
-- is guarded (coordinator, 6 Dec 2026): only a due with nothing on it, in an open month, is replaced. Otherwise the same
-- body as 20261103100300_property_management_money.sql.
CREATE OR REPLACE FUNCTION app_private.pm_dues_generate(p_lease uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v public.app_pm_lease_versions; months integer; p_from date; p_to date; end_x date; amt numeric; made integer := 0; d record;
  svc numeric; k integer := 0;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease FOR UPDATE;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  IF v.id IS NULL OR v.status <> 'approved' THEN RAISE EXCEPTION 'version_state: The lease has no approved version' USING ERRCODE = 'WS409'; END IF;
  FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = l.id AND cancelled_at IS NULL AND version_id IS DISTINCT FROM v.id
      AND kind <> 'opening' AND allocated = 0 AND coalesce(period_from, due_on) >= v.starts_on
      -- Kept as they are: a due with any money on it (a receipt or a credit allocated and not reversed) or an open
      -- dispute, and a due whose month, or whose posting's month, is closed. A kept due also keeps its period: no
      -- second due is made for it below.
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_allocations a WHERE a.due_id = app_pm_dues.id AND a.reversed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_disputes x WHERE x.due_id = app_pm_dues.id AND x.status = 'open')
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_periods pp WHERE pp.workspace_id = app_pm_dues.workspace_id AND pp.status = 'closed'
        AND (pp.period = to_char(app_pm_dues.due_on, 'YYYY-MM')
          OR pp.period = (SELECT to_char(j.posted_on, 'YYYY-MM') FROM public.app_pm_journals j WHERE j.id = app_pm_dues.posted_journal_id))) LOOP
    IF d.posted_journal_id IS NOT NULL THEN PERFORM app_private.pm_reverse(d.posted_journal_id, greatest(app_private.pm_today(), d.due_on), 'Superseded by a new lease version'); END IF;
    UPDATE public.app_pm_dues SET cancelled_at = now(), cancel_reason = 'Superseded by version ' || v.version_no WHERE id = d.id;
  END LOOP;
  months := CASE v.payment_cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 12 END;
  end_x := v.ends_on + 1;
  p_from := v.starts_on;
  WHILE p_from < end_x LOOP
    p_to := least((p_from + make_interval(months => months))::date, end_x) - 1;
    amt := CASE WHEN (p_from + make_interval(months => months))::date <= end_x THEN round(v.annual_rent * months / 12, 2)
                ELSE round(v.annual_rent * (p_to - p_from + 1) / 365, 2) END;
    svc := CASE WHEN v.service_charge = 0 THEN 0 WHEN (p_from + make_interval(months => months))::date <= end_x THEN round(v.service_charge * months / 12, 2)
                ELSE round(v.service_charge * (p_to - p_from + 1) / 365, 2) END;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_dues x WHERE x.lease_id = l.id AND x.kind = 'rent' AND x.period_from = p_from AND x.cancelled_at IS NULL) AND amt > 0 THEN
      INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'rent', p_from, p_to, p_from, amt);
      made := made + 1;
      IF coalesce(v.vat_percent, 0) > 0 AND round(amt * v.vat_percent / 100, 2) > 0 THEN
        INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'vat', p_from, p_to, p_from, round(amt * v.vat_percent / 100, 2));
        made := made + 1;
      END IF;
    END IF;
    IF svc > 0 AND NOT EXISTS (SELECT 1 FROM public.app_pm_dues x WHERE x.lease_id = l.id AND x.kind = 'service' AND x.period_from = p_from AND x.cancelled_at IS NULL) THEN
      INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'service', p_from, p_to, p_from, svc);
      made := made + 1;
    END IF;
    k := k + 1;
    p_from := (v.starts_on + make_interval(months => months * k))::date;
  END LOOP;
  IF v.deposit > 0 AND NOT EXISTS (SELECT 1 FROM public.app_pm_dues x WHERE x.lease_id = l.id AND x.kind = 'deposit' AND x.cancelled_at IS NULL) THEN
    INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'deposit', v.starts_on, v.starts_on, v.starts_on, v.deposit);
    made := made + 1;
  END IF;
  PERFORM app_private.pm_log('lease', l.id, 'schedule_made', l.pm_unit_id, jsonb_build_object('version_no', v.version_no, 'dues', made));
  RETURN made;
END $$;

-- People list speed (deployed check RV-D-01, 6 Dec 2026). app_pm_parties asked the permission helpers again for every
-- person: pm_party_visible twice per row (pm_scope, then pm_sees per ownership, lease and enquiry), and
-- pm_party_row three more checks plus the roles a second time. With 182 people a property manager waited 2.6-3.6 s,
-- and under load it reached the 8 s statement limit. The list now reads the scope, the person, their team and the
-- units they manage once, and builds each row from those. Same rules as pm_party_visible and pm_sees: all sees
-- everyone; own and team see people they added, and people linked by ownership, a lease or an enquiry to a unit they
-- (or, for team, their team) manage, or to an enquiry assigned to them (or their team). pm_party_visible stays for
-- single reads and row security; a change to one must be made to both.
CREATE OR REPLACE FUNCTION app_private.pm_party_json(p public.app_pm_parties, p_roles text[], p_identity boolean, p_manage boolean, p_reader boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'name', app_private.pm_party_name(p), 'name_ar', p.name_ar, 'name_en', p.name_en,
    'phone', p.phone, 'email', p.email, 'id_type', p.id_type,
    -- The number only for whoever holds pm.parties.identity; others see that one is on file.
    'id_number', CASE WHEN p_identity THEN p.id_number WHEN p.id_number IS NOT NULL THEN '••••' || right(p.id_number, 2) END,
    'client_id', p.client_id, 'has_portal', p.user_id IS NOT NULL, 'is_contractor', p.is_contractor, 'trade', p.trade,
    'notes', p.notes, 'status', p.status, 'roles', to_jsonb(p_roles), 'version', p.version, 'updated_at', p.updated_at,
    -- Its party on the shared list: the name for everyone who sees the contractor; the registration and VAT numbers
    -- only for whoever may read that list.
    'shared_party', CASE WHEN p.party_id IS NULL THEN NULL
      WHEN p_reader THEN app_private.party_label(p.party_id)
      ELSE app_private.party_label(p.party_id) - 'cr_number' - 'vat_number' END,
    -- A contractor is linked to the shared list only by someone who may read that list.
    'can_link_shared', p.is_contractor AND p_manage AND p_reader) $$;

-- One body for a single row and the list.
CREATE OR REPLACE FUNCTION app_private.pm_party_row(p public.app_pm_parties)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_party_json(p, app_private.pm_party_roles(p.id), app_private.pm_holds('pm.parties.identity'),
    app_private.pm_holds('pm.parties.manage'), app_private.is_system_owner() OR app_private.party_reader()) $$;

CREATE OR REPLACE FUNCTION public.app_pm_parties(p_filters jsonb DEFAULT '{}', p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); needle text := lower(btrim(coalesce(f->>'q', '')));
  digits text := regexp_replace(translate(coalesce(f->>'q', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g'); total integer; rows jsonb;
  sc text; me uuid; team uuid[] := '{}'; mine uuid[] := '{}'; ws uuid; ident boolean; manage boolean; reader boolean;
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
  END IF;
  WITH seen AS (
    SELECT p.* FROM public.app_pm_parties p
     WHERE p.workspace_id = ws AND (p.status = 'active' OR coalesce(f->>'archived', '') = 'true')
       AND (sc = 'all' OR (sc <> 'none' AND (p.created_by = me
         OR EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p.id AND o.pm_unit_id = ANY(mine))
         OR EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
                     WHERE lp.party_id = p.id AND l.pm_unit_id = ANY(mine))
         OR EXISTS (SELECT 1 FROM public.app_pm_enquiries e WHERE e.party_id = p.id
                     AND (e.assigned_to = me OR (sc = 'team' AND e.assigned_to = ANY(team)) OR e.pm_unit_id = ANY(mine))))))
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
REVOKE ALL ON FUNCTION app_private.pm_party_json(public.app_pm_parties, text[], boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
