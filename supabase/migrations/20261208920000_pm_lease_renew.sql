-- Renew a lease in one task (pm-lease, 8 Dec 2026; plan in the PM build notes, «renew»).
--
-- Until now a renewal was a second «إنشاء عقد» for the same tenant, possible only inside the next-tenant window and linked to
-- the lease before it only at move-in (20261208680000, continued_by). Renewing is now its own task on the lease page:
-- app_pm_lease_renew_options reads what the form starts from and why a lease cannot be renewed; app_pm_lease_renew creates the
-- next lease for the same tenant and unit, starting the day after this one ends, with its own permission pm.leases.renew.
--   * The renewal records renewal_of; one lease has at most one renewal that is not cancelled.
--   * The deposit is not collected again: the renewal's deposit is 0, and the deposit held on the earlier lease stays there
--     until the tenant finally leaves (the deposit guard below).
--   * The rent rule and the signing authority apply as approval applies them (pm_version_approve). A person who also holds
--     pm.leases.approve gets the renewal approved in the same save; otherwise it waits for approval.
--   * The same request_key returns the first result.
-- The tenant does not hand the unit back and nothing is received again: a renewal is activated on or after its first day, with
-- its own Ejar number, and activation marks it moved in, which links and ends the earlier lease (no scheduler). The deposit
-- held for the stay is settled from the last lease when the tenant leaves.
BEGIN;

ALTER TABLE public.app_pm_leases ADD COLUMN IF NOT EXISTS renewal_of uuid REFERENCES public.app_pm_leases(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS app_pm_leases_renewal_of ON public.app_pm_leases(renewal_of) WHERE renewal_of IS NOT NULL;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.leases.renew', 'property', false, false, 'Renew a lease for the same tenant from the lease page', 'تجديد عقد للمستأجر نفسه من صفحة العقد', 54)
ON CONFLICT (key) DO NOTHING;

-- Who could renew before (a second lease through «إنشاء عقد») keeps that: every role holding pm.leasing.create_lease.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'pm.leases.renew', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE rp.permission_key = 'pm.leasing.create_lease' AND rp.scope <> 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- why a lease cannot be renewed
-- null when it can; otherwise the reason's code and the lease it names.
CREATE FUNCTION app_private.pm_renew_blocker(l public.app_pm_leases) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_leases; later public.app_pm_leases;
BEGIN
  SELECT * INTO r FROM public.app_pm_leases z WHERE z.renewal_of = l.id AND z.status <> 'cancelled' ORDER BY z.created_at DESC LIMIT 1;
  IF r.id IS NOT NULL THEN RETURN jsonb_build_object('code', 'lease_renewed', 'lease', r.number, 'lease_id', r.id); END IF;
  IF l.continued_by IS NOT NULL THEN
    RETURN jsonb_build_object('code', 'lease_renewed', 'lease', (SELECT number FROM public.app_pm_leases WHERE id = l.continued_by), 'lease_id', l.continued_by);
  END IF;
  IF l.status NOT IN ('approved', 'active', 'ended') OR l.ends_on IS NULL THEN RETURN jsonb_build_object('code', 'renew_state'); END IF;
  -- The tenant has left, or the term ran out more than 60 days ago, whatever the status (nothing ends a lease by itself, BW-RN-3).
  IF l.moved_out_at IS NOT NULL OR l.ends_on < app_private.pm_today() - 60 THEN RETURN jsonb_build_object('code', 'renew_too_late'); END IF;
  -- A change to this lease waits for approval: the renewal would start from the dates and rent it may change (BW-RN-5).
  IF EXISTS (SELECT 1 FROM public.app_pm_lease_versions v WHERE v.lease_id = l.id AND v.status = 'submitted' AND v.id IS DISTINCT FROM l.current_version_id) THEN
    RETURN jsonb_build_object('code', 'renew_amendment_waiting');
  END IF;
  -- Another lease on the unit after this one (another tenant, or a lease being prepared). The same tenant's later lease,
  -- made through «إنشاء عقد», is a renewal already (BW-RN-6).
  SELECT * INTO later FROM public.app_pm_leases z WHERE z.pm_unit_id = l.pm_unit_id AND z.id <> l.id
     AND z.status NOT IN ('cancelled', 'ended', 'terminated') AND (z.status = 'draft' OR z.starts_on > l.starts_on)
   ORDER BY z.starts_on LIMIT 1;
  IF later.id IS NOT NULL THEN
    RETURN jsonb_build_object('code', CASE WHEN app_private.pm_tenant_of(later.id) = app_private.pm_tenant_of(l.id) THEN 'lease_renewed' ELSE 'renew_later_lease' END,
      'lease', later.number, 'lease_id', later.id);
  END IF;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------- what the form starts from
CREATE FUNCTION public.app_pm_lease_renew_options(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v public.app_pm_lease_versions; u public.app_pm_units; tenant uuid;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id;
  tenant := app_private.pm_tenant_of(l.id);
  RETURN jsonb_build_object(
    'lease', jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'starts_on', l.starts_on, 'ends_on', l.ends_on,
      'annual_rent', v.annual_rent, 'payment_cycle', v.payment_cycle, 'service_charge', v.service_charge, 'vat_percent', v.vat_percent,
      'term_months', (extract(year FROM age(l.ends_on + 1, l.starts_on)) * 12 + extract(month FROM age(l.ends_on + 1, l.starts_on)))::int),
    'unit', jsonb_build_object('id', u.id, 'name', app_private.pm_unit_facts(u)->>'label', 'rent_ceiling', app_private.pm_rent_ceiling(u.id, NULL, NULL) - 'ceiling_lease'),
    'tenant', jsonb_build_object('id', tenant, 'name', (SELECT app_private.pm_party_name(x) FROM public.app_pm_parties x WHERE x.id = tenant)),
    'deposit_held', CASE WHEN coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false)
      AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN app_private.pm_deposit_held(l.id) END,
    'starts_on', l.ends_on + 1,
    'blocker', app_private.pm_renew_blocker(l),
    'can', jsonb_build_object('renew', app_private.pm_holds('pm.leases.renew'), 'approve', app_private.pm_holds('pm.leases.approve'),
      'ejar', app_private.pm_holds('pm.ejar.record')));
END $$;

-- ---------------------------------------------------------------- the renewal
-- p_payload: lease_id, request_key, ends_on, annual_rent, payment_cycle, optional service_charge, vat_percent, terms_note,
-- ejar_number. The start is the day after this lease ends; it is not chosen.
CREATE FUNCTION public.app_pm_lease_renew(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); key_ text := app_private.pm_text(p->>'request_key', 80); ws uuid := app_private.pm_ws();
  actor uuid := app_private.pm_actor(); l public.app_pm_leases; v public.app_pm_lease_versions; r public.app_pm_leases; done jsonb; block jsonb;
  terms jsonb; tenant uuid; num text; n int; ejar text; status_ text := 'submitted'; why text; refused text; out_ jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF key_ IS NULL THEN RAISE EXCEPTION 'request_key: The save has no key; open the task again' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_require('pm.leases.renew');
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT z.details INTO done FROM public.app_pm_log z
   WHERE z.entity = 'lease' AND z.entity_id = l.id AND z.action = 'renewal_created' AND z.request_id = key_ ORDER BY z.id LIMIT 1;
  IF done IS NOT NULL THEN RETURN done || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.pm_lock_unit(l.pm_unit_id);
  block := app_private.pm_renew_blocker(l);
  IF block IS NOT NULL THEN
    RAISE EXCEPTION '%: %', block->>'code', CASE block->>'code'
      WHEN 'lease_renewed' THEN 'This lease was already renewed by lease ' || coalesce(block->>'lease', '')
      WHEN 'renew_later_lease' THEN 'Lease ' || coalesce(block->>'lease', '') || ' comes after this one on the unit'
      WHEN 'renew_too_late' THEN 'The tenant has left, or the lease ended more than 60 days ago; create a new lease instead'
      WHEN 'renew_amendment_waiting' THEN 'A change to this lease waits for approval; approve or reject it first'
      ELSE 'Only an approved, running or recently ended lease is renewed' END USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  tenant := app_private.pm_tenant_of(l.id);
  IF tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = tenant AND z.workspace_id = ws AND z.status = 'active') THEN
    RAISE EXCEPTION 'party_not_found: This lease''s tenant is not available' USING ERRCODE = 'WS409';
  END IF;
  -- The same unit checks as «إنشاء عقد» (RV-RN-4): a unit in use that this person may see.
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = l.pm_unit_id AND u.workspace_id = ws AND u.status = 'active')
     OR NOT app_private.pm_sees('pm.properties.view', NULL, l.pm_unit_id) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  -- The deposit stays on the lease that holds it; the renewal collects none.
  terms := app_private.pm_version_check(jsonb_build_object('starts_on', l.ends_on + 1, 'ends_on', p->>'ends_on',
    'annual_rent', p->>'annual_rent', 'payment_cycle', coalesce(nullif(p->>'payment_cycle', ''), v.payment_cycle), 'deposit', '0',
    'service_charge', coalesce(nullif(p->>'service_charge', ''), v.service_charge::text, '0'),
    'vat_percent', coalesce(p->>'vat_percent', v.vat_percent::text), 'terms_note', p->>'terms_note'));
  ejar := upper(btrim(coalesce(p->>'ejar_number', '')));
  IF ejar <> '' THEN
    PERFORM app_private.pm_require('pm.ejar.record');
    IF ejar !~ '^[0-9A-Z-]{5,30}$' THEN RAISE EXCEPTION 'ejar_number: Write the contract number as Ejar shows it' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.workspace_id = ws AND upper(z.ejar_number) = ejar) THEN
      RAISE EXCEPTION 'ejar_duplicate: Another lease has this Ejar number' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  -- The office's own number, as «إنشاء عقد» gives it.
  PERFORM pg_advisory_xact_lock(hashtext('pm_lease_number:' || ws::text));
  SELECT count(*) + 1 INTO n FROM public.app_pm_leases WHERE workspace_id = ws AND number ILIKE 'L-' || to_char(app_private.pm_today(), 'YYYY') || '-%';
  LOOP
    num := 'L-' || to_char(app_private.pm_today(), 'YYYY') || '-' || lpad(n::text, 4, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.app_pm_leases WHERE workspace_id = ws AND lower(number) = lower(num));
    n := n + 1;
  END LOOP;
  r := app_private.pm_lease_create(l.pm_unit_id, num, tenant, terms, NULL);
  UPDATE public.app_pm_leases SET renewal_of = l.id WHERE id = r.id;
  UPDATE public.app_pm_lease_versions SET status = 'submitted', submitted_by = actor, submitted_at = now() WHERE id = r.current_version_id;
  PERFORM app_private.pm_log('lease', r.id, 'version_submitted', r.pm_unit_id, jsonb_build_object('version_no', 1, 'direct', true, 'renewal_of', l.number));
  IF app_private.pm_holds('pm.leases.approve') THEN
    BEGIN
      PERFORM app_private.pm_version_approve(r.id, r.current_version_id);
      status_ := 'approved';
    EXCEPTION WHEN SQLSTATE 'WS409' THEN
      -- The rent rule refuses this rent, or no agreement lets the office sign: the renewal waits for approval.
      GET STACKED DIAGNOSTICS why = MESSAGE_TEXT;
      refused := split_part(why, ':', 1);
    END;
  END IF;
  IF status_ = 'approved' AND ejar <> '' THEN
    UPDATE public.app_pm_leases SET ejar_number = ejar, ejar_source = 'typed', ejar_entered_by = actor, ejar_entered_at = now(),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('lease', r.id, 'ejar_number_typed', r.pm_unit_id, jsonb_build_object('ejar_number', ejar, 'before', NULL));
  END IF;
  out_ := jsonb_build_object('ok', true, 'id', r.id, 'number', num, 'status', status_, 'not_approved', refused,
    'ejar_recorded', status_ = 'approved' AND ejar <> '', 'ejar_not_recorded', status_ <> 'approved' AND ejar <> '', 'renewal_of', l.number, 'starts_on', l.ends_on + 1);
  PERFORM app_private.pm_log('lease', r.id, 'renewal_of', r.pm_unit_id, jsonb_build_object('lease_id', l.id, 'number', l.number));
  PERFORM app_private.pm_log('lease', l.id, 'renewal_created', l.pm_unit_id, out_, NULL, 'app', key_);
  RETURN out_ || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- the deposit stays with the stay
-- A lease continued by a renewal is ended and moved out on paper (20261208680000), but the tenant is still in. The deposit
-- stays on the lease that took it (its books, deposits_held per lease, never go negative), and it is settled when the tenant
-- finally leaves, from the last lease of the stay (BW-RN-2):
--   * pm_deposit_held(lease) is what that lease and every earlier lease of the same stay hold, so the final move-out on the
--     renewal shows the whole deposit and proposes it; a renewal of a renewal reads it too.
--   * The proposal is recorded on the lease that holds the money (a0_deposit_stay_guard). When more than one lease of the stay
--     holds part of it, each is settled from its own lease page once the tenant has left.
--   * An earlier lease of a stay is never settled while the tenant is still in under a later one.
CREATE FUNCTION app_private.pm_deposit_held_own(p_lease uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- Held in cash: what the tenant paid onto the deposit, plus an opening deposit carried
  -- over, less what earlier settlements released. An unpaid deposit is not held.
  SELECT coalesce((SELECT sum(a.amount) FROM public.app_pm_allocations a JOIN public.app_pm_dues d ON d.id = a.due_id
           WHERE d.lease_id = p_lease AND d.kind = 'deposit' AND a.reversed_at IS NULL), 0)
       + coalesce((SELECT sum(o.amount) FROM public.app_pm_openings o WHERE o.lease_id = p_lease AND o.kind = 'deposit' AND o.status = 'signed_off'), 0)
       - coalesce((SELECT sum(s.held) FROM public.app_pm_deposit_settlements s WHERE s.lease_id = p_lease AND s.status = 'settled'), 0) $$;

-- The lease and the earlier leases of its stay (each continued_by the next), nearest first.
CREATE FUNCTION app_private.pm_stay_earlier(p_lease uuid) RETURNS TABLE (lease_id uuid, depth int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE s(lease_id, depth) AS (
    SELECT p_lease, 0
    UNION ALL
    SELECT z.id, s.depth + 1 FROM public.app_pm_leases z JOIN s ON z.continued_by = s.lease_id WHERE s.depth < 50)
  SELECT lease_id, depth FROM s $$;

CREATE OR REPLACE FUNCTION app_private.pm_deposit_held(p_lease uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(sum(app_private.pm_deposit_held_own(e.lease_id)), 0) FROM app_private.pm_stay_earlier(p_lease) e $$;

CREATE FUNCTION app_private.pm_stay_last(p_lease uuid) RETURNS public.app_pm_leases
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE z public.app_pm_leases; n int := 0;
BEGIN
  SELECT * INTO z FROM public.app_pm_leases WHERE id = p_lease;
  WHILE z.continued_by IS NOT NULL AND n < 50 LOOP
    SELECT * INTO z FROM public.app_pm_leases WHERE id = z.continued_by;
    n := n + 1;
  END LOOP;
  RETURN z;
END $$;

CREATE FUNCTION app_private.pm_deposit_stay_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE last_ public.app_pm_leases; holders uuid[]; names text;
BEGIN
  -- Proposed from a later lease of the stay: recorded on the lease that holds the money.
  IF app_private.pm_deposit_held_own(NEW.lease_id) < NEW.held THEN
    SELECT array_agg(e.lease_id ORDER BY e.depth), string_agg(z.number, ', ' ORDER BY e.depth) INTO holders, names
      FROM app_private.pm_stay_earlier(NEW.lease_id) e JOIN public.app_pm_leases z ON z.id = e.lease_id
     WHERE app_private.pm_deposit_held_own(e.lease_id) > 0;
    IF coalesce(array_length(holders, 1), 0) <> 1 THEN
      RAISE EXCEPTION 'deposit_split: The deposit is held on leases %; settle each from its lease page', names USING ERRCODE = 'WS409';
    END IF;
    NEW.lease_id := holders[1];
  END IF;
  last_ := app_private.pm_stay_last(NEW.lease_id);
  IF last_.id IS DISTINCT FROM NEW.lease_id AND (last_.moved_out_at IS NULL OR last_.status NOT IN ('ended', 'terminated')) THEN
    RAISE EXCEPTION 'deposit_with_renewal: The tenant continues under lease %; the deposit is settled when they leave', last_.number USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_deposit_stay_guard ON public.app_pm_deposit_settlements;
CREATE TRIGGER a0_deposit_stay_guard BEFORE INSERT ON public.app_pm_deposit_settlements FOR EACH ROW EXECUTE FUNCTION app_private.pm_deposit_stay_guard();

-- ---------------------------------------------------------------- the renewal starts: the tenant is already in
-- No scheduler (coordinator, 8 Dec 2026): a renewal is marked moved in when it is activated, and it is activated on or after
-- its first day, never before. Activation itself is unchanged: its own Ejar number is required (ejar_number_required), as for
-- any lease; the renewal never takes the earlier lease's number (app_pm_lease_renew records only the number typed for it, and
-- a number another lease has is refused). When the same tenant's earlier lease is still in, moved_in_at is set with the keys
-- staying with the tenant, and the 20261208680000 trigger then marks that lease continued_by this one and ends it if its term
-- is over. A renewal whose earlier lease was never moved in starts like any lease and goes through «استلام الوحدة».
CREATE FUNCTION app_private.pm_renewal_start_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.starts_on > app_private.pm_today() THEN
    RAISE EXCEPTION 'renewal_not_started: A renewal starts on its first day, %', NEW.starts_on USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS app_pm_leases_renewal_start_guard ON public.app_pm_leases;
CREATE TRIGGER app_pm_leases_renewal_start_guard BEFORE UPDATE OF status ON public.app_pm_leases
  FOR EACH ROW WHEN (OLD.status = 'approved' AND NEW.status = 'active' AND NEW.renewal_of IS NOT NULL)
  EXECUTE FUNCTION app_private.pm_renewal_start_guard();

CREATE FUNCTION app_private.pm_renewal_started() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE earlier public.app_pm_leases := app_private.pm_move_in_continues(NEW.pm_unit_id, NEW.id);
BEGIN
  IF earlier.id IS NULL THEN RETURN NULL; END IF;
  UPDATE public.app_pm_leases SET moved_in_at = now(), moved_in_by = app_private.pm_actor(), version = version + 1, updated_at = now()
   WHERE id = NEW.id AND moved_in_at IS NULL;
  PERFORM app_private.pm_log('lease', NEW.id, 'moved_in_by_renewal', NEW.pm_unit_id,
    jsonb_build_object('continues_lease_id', earlier.id, 'continues_number', earlier.number), 'The same tenant stays; no keys move', 'system');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS app_pm_leases_renewal_started ON public.app_pm_leases;
CREATE TRIGGER app_pm_leases_renewal_started AFTER UPDATE OF status ON public.app_pm_leases
  FOR EACH ROW WHEN (OLD.status = 'approved' AND NEW.status = 'active' AND NEW.renewal_of IS NOT NULL AND NEW.moved_in_at IS NULL)
  EXECUTE FUNCTION app_private.pm_renewal_started();

-- No move-out inspection on a lease the same tenant continues under a renewal (BW-RN-1): none is owed for the stay; the last
-- lease of the stay has its move-out.
CREATE FUNCTION app_private.pm_inspection_continued_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n text;
BEGIN
  SELECT r.number INTO n FROM public.app_pm_leases z JOIN public.app_pm_leases r ON r.id = z.continued_by WHERE z.id = NEW.lease_id;
  IF n IS NOT NULL THEN
    RAISE EXCEPTION 'lease_continued: The tenant continues under lease %; its move-out is recorded there', n USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_inspection_continued_guard ON public.app_pm_inspections;
CREATE TRIGGER a0_inspection_continued_guard BEFORE INSERT ON public.app_pm_inspections
  FOR EACH ROW WHEN (NEW.kind = 'move_out' AND NEW.lease_id IS NOT NULL) EXECUTE FUNCTION app_private.pm_inspection_continued_guard();

-- The move-out task on the last lease of a stay sees the settlement proposed from it, which is recorded on the earlier lease
-- holding the money (BW-RN-10). Otherwise the same as 20261208660000.
CREATE OR REPLACE FUNCTION public.app_pm_move_out_options(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); l public.app_pm_leases; v public.app_pm_lease_versions; i public.app_pm_inspections;
  t public.app_pm_inspection_templates; money_on boolean := true; held numeric; settlement jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = ws;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  SELECT * INTO i FROM public.app_pm_inspections WHERE lease_id = l.id AND kind = 'move_out' AND status IN ('open', 'completed')
   ORDER BY (status = 'completed') DESC, started_at DESC LIMIT 1;
  IF i.id IS NULL THEN SELECT * INTO t FROM public.app_pm_inspection_templates WHERE workspace_id = ws AND kind = 'move_out' AND status = 'active'; END IF;
  -- The same switch as app_private.pm_money_on, read without raising.
  money_on := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
  -- Money is shown only to someone who may see this lease's rent, as the deposit proposal itself requires.
  IF money_on AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
    held := app_private.pm_deposit_held(l.id);
    SELECT jsonb_build_object('id', s.id, 'status', s.status, 'refund', s.refund) INTO settlement FROM public.app_pm_deposit_settlements s
     WHERE s.lease_id IN (SELECT e.lease_id FROM app_private.pm_stay_earlier(l.id) e) AND s.status NOT IN ('cancelled')
     ORDER BY s.proposed_at DESC NULLS LAST LIMIT 1;
  END IF;
  RETURN jsonb_build_object(
    'lease', jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'pm_unit_id', l.pm_unit_id,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
      'starts_on', v.starts_on, 'ends_on', v.ends_on, 'ended_on', l.ended_on, 'end_reason', l.end_reason,
      'moved_in_at', l.moved_in_at, 'moved_out_at', l.moved_out_at, 'keys_returned', l.keys_returned),
    'inspection', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('id', i.id, 'status', i.status, 'items', i.items, 'results', i.results,
      'keys_count', i.keys_count, 'notes', i.notes, 'outcome', i.outcome,
      'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', x.file_id, 'item_key', x.item_key) ORDER BY x.added_at), '[]'::jsonb)
        FROM public.app_pm_files x WHERE x.entity = 'inspection' AND x.entity_id = i.id AND x.removed_at IS NULL)) END,
    'items', CASE WHEN i.id IS NOT NULL THEN i.items ELSE t.items END,
    'template_missing', i.id IS NULL AND t.id IS NULL,
    'deposit', jsonb_build_object('money_on', money_on, 'held', held, 'settlement', settlement),
    'can', jsonb_build_object('end', app_private.pm_holds('pm.leases.approve'), 'keys', l.moved_in_at IS NOT NULL AND app_private.pm_holds('pm.leasing.manage'),
      'inspect', app_private.pm_holds('pm.inspections.manage'), 'repair', app_private.pm_holds('pm.maintenance.manage'), 'deposit', held IS NOT NULL AND app_private.pm_holds('pm.rent.record')));
END $$;

-- The lease page reads which lease this one renews and which renewal continues it (for the renewal's start and its links).
CREATE OR REPLACE FUNCTION app_private.pm_lease_row(l public.app_pm_leases) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'starts_on', l.starts_on, 'ends_on', l.ends_on,
    'pm_unit_id', l.pm_unit_id, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
    'tenants', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'role', lp.role, 'phone', p.phone)
       ORDER BY lp.role DESC, p.id), '[]'::jsonb) FROM public.app_pm_lease_parties lp JOIN public.app_pm_parties p ON p.id = lp.party_id WHERE lp.lease_id = l.id),
    'current', (SELECT to_jsonb(v) - 'lease_id' FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id),
    'ejar', CASE WHEN l.ejar_number IS NULL THEN NULL ELSE jsonb_build_object('number', l.ejar_number, 'source', l.ejar_source,
      'entered_by', app_private.pm_user_name(l.ejar_entered_by), 'entered_at', l.ejar_entered_at) END,
    'moved_in_at', l.moved_in_at, 'moved_out_at', l.moved_out_at, 'keys_returned', l.keys_returned,
    'ended_on', l.ended_on, 'end_reason', l.end_reason, 'imported', l.imported, 'version', l.version, 'updated_at', l.updated_at,
    -- The lease this one renews, and its renewal that is not cancelled (BW-RN-9): ids only for someone who may open them.
    'renewal_of', (SELECT jsonb_build_object('id', CASE WHEN app_private.pm_lease_visible(z) THEN z.id END, 'number', z.number)
      FROM public.app_pm_leases z WHERE z.id = l.renewal_of),
    'renewal', (SELECT jsonb_build_object('id', CASE WHEN app_private.pm_lease_visible(z) THEN z.id END, 'number', z.number, 'status', z.status)
      FROM public.app_pm_leases z WHERE z.id = coalesce(l.continued_by,
        (SELECT y.id FROM public.app_pm_leases y WHERE y.renewal_of = l.id AND y.status <> 'cancelled' ORDER BY y.created_at DESC LIMIT 1))),
    'continued_by', l.continued_by) $$;

REVOKE ALL ON FUNCTION app_private.pm_renew_blocker(public.app_pm_leases), app_private.pm_stay_last(uuid), app_private.pm_deposit_held_own(uuid),
  app_private.pm_stay_earlier(uuid), app_private.pm_deposit_held(uuid), app_private.pm_deposit_stay_guard(),
  app_private.pm_renewal_start_guard(), app_private.pm_renewal_started(), app_private.pm_inspection_continued_guard(), app_private.pm_lease_row(public.app_pm_leases)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_lease_renew_options(uuid), public.app_pm_lease_renew(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_lease_renew_options(uuid), public.app_pm_lease_renew(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
