-- The sale part agrees with the inventory list (docs/shared-unit.md, "The sale part and the inventory list").
-- TEST showed two gaps in 20261218300000_shared_unit.sql's unit_parts:
-- * a blocked unit read "available". The approved rules say a block pauses both offers, as repairs do;
--   now both offers read paused while the unit is blocked, and the hold part still gives the reason.
-- * a unit under a price offer («تحت العرض») read plain "available"; it now reads under_offer, still open
--   for sale and paused like an available unit.
-- A unit the inventory list shows as available but with an approved or active lease keeps reading
-- not_for_sale, closed by the lease: that is the approved rule (a lease closes the sale offer, and the
-- sale gate refuses it with unit_leased).
-- Only the function is replaced: no table, grant or data changes; the old body is restored by re-running
-- its definition from 20261218300000.

CREATE OR REPLACE FUNCTION app_private.unit_parts(p_unit uuid, p_pm_unit uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.records; pmu public.app_pm_units; offers jsonb; tr public.records; lease public.app_pm_leases; firm_lease public.app_pm_leases;
  sale_firm text; status text; sale text; sale_closed text; rent text; rent_closed text; cond text; paused boolean; blocked boolean;
  owner jsonb; mgmt jsonb; agr public.app_pm_agreements; mkt jsonb := '[]'::jsonb; project uuid; notice int; today date := app_private.pm_today();
  hold jsonb; mo public.app_unit_management_offers;
BEGIN
  IF p_unit IS NOT NULL THEN
    SELECT * INTO u FROM public.records WHERE id = p_unit;
    IF u.id IS NULL OR NOT app_private.unit_model_is(p_unit, 'units') THEN RETURN NULL; END IF;
    pmu := app_private.unit_pm(p_unit);
  ELSE
    SELECT * INTO pmu FROM public.app_pm_units WHERE id = p_pm_unit;
    IF pmu.id IS NULL THEN RETURN NULL; END IF;
    IF pmu.inventory_unit_id IS NOT NULL THEN RETURN app_private.unit_parts(pmu.inventory_unit_id); END IF;
  END IF;
  offers := CASE WHEN u.id IS NOT NULL THEN app_private.unit_offers_of(u.id)
                 ELSE jsonb_build_object('for_sale', false, 'for_rent', true, 'sale_with_tenant', false, 'chosen', false, 'version', 0) END;
  project := app_private.unit_project(u.data);
  notice := coalesce((app_private.pm_settings()->>'lease_notice_days')::int, 60);

  status := u.data->>'unit_status';
  -- A block (the inventory's own action, with its reason) pauses both offers, as repairs do.
  blocked := coalesce(u.data->>'management_hold' = 'true' OR status = 'blocked', false);
  cond := app_private.unit_condition(u.id, pmu.id);
  paused := cond IN ('under_maintenance', 'not_usable') OR blocked;
  lease := app_private.unit_lease(pmu.id);
  firm_lease := app_private.unit_rent_firm(pmu.id);
  sale_firm := CASE WHEN u.id IS NOT NULL THEN app_private.unit_sale_firm(u.id) END;
  tr := CASE WHEN u.id IS NOT NULL THEN app_private.unit_transfer(u.id) END;

  -- Sale.
  IF u.id IS NULL THEN sale := 'not_for_sale';
  ELSIF tr.id IS NOT NULL THEN sale := 'transferred';
  ELSIF status = 'sold' THEN sale := 'sold';
  ELSIF status = 'reserved' THEN sale := 'reserved';
  ELSIF status = 'requested_reservation' THEN sale := 'reservation_requested';
  ELSIF NOT (offers->>'for_sale')::boolean THEN sale := 'not_for_sale';
  ELSIF firm_lease.id IS NOT NULL AND NOT (offers->>'sale_with_tenant')::boolean THEN sale := 'not_for_sale'; sale_closed := 'leased';
  -- A price offer sent to a client and still valid: open for sale, as the inventory list says («تحت العرض»).
  ELSIF status = 'under_offer' THEN sale := 'under_offer';
  ELSE sale := 'available'; END IF;

  -- Rent.
  IF lease.status = 'active' AND lease.ends_on IS NOT NULL AND lease.ends_on <= today + notice THEN rent := 'lease_ending';
  ELSIF lease.status IN ('active', 'approved') THEN rent := 'leased';
  ELSIF sale_firm IS NOT NULL AND pmu.id IS NOT NULL AND (offers->>'for_rent')::boolean THEN rent := 'not_for_rent'; rent_closed := sale_firm;
  ELSIF NOT (offers->>'for_rent')::boolean OR pmu.id IS NULL THEN rent := 'not_for_rent';
  ELSIF lease.status = 'draft' THEN rent := 'lease_being_prepared';
  ELSE rent := 'available'; END IF;

  -- Owner.
  IF tr.id IS NOT NULL THEN
    owner := jsonb_build_object('kind', 'buyer', 'client_id', app_private.inventory_id(tr.data->'client_id'),
      'name', app_private.unit_client_name(app_private.lz_uuid(app_private.inventory_id(tr.data->'client_id')::text)),
      'since', coalesce(tr.data->>'transfer_date', tr.data->>'last_step_date'));
  ELSIF pmu.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.pm_unit_id = pmu.id
          AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) THEN
    owner := jsonb_build_object('kind', 'managed_landlord', 'owners', (SELECT jsonb_agg(jsonb_build_object('party_id', o.party_id,
        'name', app_private.pm_party_name(p), 'share', o.share, 'since', o.effective_from) ORDER BY o.share DESC, o.effective_from)
      FROM public.app_pm_ownership o JOIN public.app_pm_parties p ON p.id = o.party_id
      WHERE o.pm_unit_id = pmu.id AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)));
  ELSE
    owner := jsonb_build_object('kind', 'developer', 'developer', app_private.unit_developer(u.id));
  END IF;
  owner := owner || jsonb_build_object('history', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'before', e.before, 'after', e.after) ORDER BY e.at DESC)
    FROM (SELECT * FROM public.app_unit_events e WHERE e.kind = 'owner_changed' AND (e.unit_id = u.id OR e.pm_unit_id = pmu.id) ORDER BY e.at DESC LIMIT 10) e), '[]'::jsonb));

  -- Management.
  SELECT a.* INTO agr FROM public.app_pm_agreements a JOIN public.app_pm_agreement_units au ON au.agreement_id = a.id
   WHERE au.pm_unit_id = pmu.id AND a.status IN ('active', 'draft')
   -- The current owner's agreement first: after a sale the seller's may still cover the unit until PM takes it out.
   ORDER BY EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.pm_unit_id = pmu.id AND o.party_id = a.owner_party_id
              AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) DESC,
     CASE a.status WHEN 'active' THEN 0 ELSE 1 END, a.starts_on DESC LIMIT 1;
  mgmt := jsonb_build_object('managed', agr.status = 'active', 'pending', agr.status = 'draft',
    'agreement', CASE WHEN agr.id IS NOT NULL THEN jsonb_build_object('id', agr.id, 'number', agr.number, 'status', agr.status, 'starts_on', agr.starts_on, 'ends_on', agr.ends_on) END);
  mgmt := jsonb_set(mgmt, '{managed}', to_jsonb(coalesce(agr.status = 'active', false)));
  mgmt := jsonb_set(mgmt, '{pending}', to_jsonb(coalesce(agr.status = 'draft', false)));
  IF u.id IS NOT NULL THEN
    SELECT * INTO mo FROM public.app_unit_management_offers m WHERE m.unit_id = u.id ORDER BY m.created_at DESC LIMIT 1;
    IF mo.transfer_id IS NOT NULL THEN
      mgmt := mgmt || jsonb_build_object('buyer_question', jsonb_build_object('transfer_id', mo.transfer_id, 'answer', mo.answer,
        'answered_at', mo.answered_at, 'agreement_id', mo.agreement_id));
    END IF;
  END IF;

  -- Marketing: the live campaigns of the unit's project.
  IF project IS NOT NULL AND to_regclass('public.mos_campaigns') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status) ORDER BY c.created_at DESC), '[]'::jsonb)
      FROM public.mos_campaigns c WHERE c.archived_at IS NULL AND c.status NOT IN ('completed', 'ended', 'cancelled', 'archived')
       AND (c.project_id = $1 OR c.project_ids ? $1::text)$q$ INTO mkt USING project;
  END IF;

  IF blocked THEN
    hold := jsonb_build_object('blocked', true, 'reason', (SELECT e.details->>'notes' FROM public.app_inventory_events e
      WHERE e.unit_id = u.id AND e.action = 'block' ORDER BY e.created_at DESC LIMIT 1));
  ELSE hold := jsonb_build_object('blocked', false); END IF;

  RETURN jsonb_build_object(
    'unit_id', u.id, 'pm_unit_id', pmu.id, 'project_id', project,
    'offers', offers,
    'sale', jsonb_build_object('state', sale, 'closed_by', sale_closed, 'paused', paused AND sale IN ('available', 'under_offer'),
      'with_tenant', firm_lease.id IS NOT NULL AND sale NOT IN ('not_for_sale', 'transferred'), 'price', u.data->'total_price', 'legacy_status', status),
    'rent', jsonb_build_object('state', rent, 'closed_by', rent_closed, 'paused', paused AND rent = 'available',
      'until', CASE WHEN lease.status IN ('active', 'approved') THEN lease.ends_on END, 'from', CASE WHEN lease.status IN ('active', 'approved') THEN lease.starts_on END,
      'lease_id', lease.id, 'asking_rent', CASE WHEN pmu.id IS NOT NULL THEN to_jsonb(pmu) -> 'asking_rent' END,
      'legacy', CASE WHEN pmu.id IS NOT NULL THEN jsonb_build_object('occupancy', pmu.occupancy, 'lease_state', pmu.lease_state, 'marketing', pmu.marketing) END),
    'owner', owner,
    'management', mgmt,
    'condition', jsonb_build_object('state', cond, 'legacy_readiness', pmu.readiness),
    'marketing', jsonb_build_object('campaigns', mkt),
    'hold', hold);
END $$;
