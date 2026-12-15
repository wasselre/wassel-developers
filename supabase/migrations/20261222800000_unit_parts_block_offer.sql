-- The sale part agrees with the inventory list (docs/shared-unit.md, "The sale part and the inventory list").
-- TEST showed the sale part (20261218300000_shared_unit.sql's unit_parts) and the inventory list apart:
-- * a blocked unit read "available". The approved rules say a block pauses both offers, as repairs do;
--   now both offers read paused while the unit is blocked, and the hold part still gives the reason.
-- * a unit under a price offer («تحت العرض») read plain "available"; it now reads under_offer, still open
--   for sale and paused like an available unit.
-- * the inventory list showed a unit with an approved or active lease as available, though the lease
--   closes the sale offer (the sale gate refuses it with unit_leased). The unit record now carries two
--   server keys the list reads, sale_closed_by_lease and leased_until, kept by the database from the
--   leases and the offers; the list shows such a unit as «مؤجرة» and leaves it out of what is open for sale.
-- * imported Arabic statuses (مباع، محجوز) read sold and reserved; any other status the inventory does not
--   know reads not offered, as the inventory refuses to reserve it.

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
  ELSIF status IN ('sold', 'مباع', 'مباعة') THEN sale := 'sold';
  ELSIF status IN ('reserved', 'محجوز', 'محجوزة') THEN sale := 'reserved';
  ELSIF status = 'requested_reservation' THEN sale := 'reservation_requested';
  ELSIF NOT (offers->>'for_sale')::boolean THEN sale := 'not_for_sale';
  -- A status the inventory does not know is not offered: the inventory refuses to reserve it.
  ELSIF coalesce(status, '') NOT IN ('', 'available', 'under_offer', 'blocked', 'under_construction') THEN sale := 'not_for_sale';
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

-- ---------------------------------------------------------------- the list's lease keys
-- The lease that closes the unit's sale offer: an approved or active lease, unless the owner reopened the
-- sale with its tenant. NULL when there is none.
CREATE FUNCTION app_private.unit_lease_closing_sale(p_unit uuid) RETURNS public.app_pm_leases
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases;
BEGIN
  l := app_private.unit_rent_firm((app_private.unit_pm(p_unit)).id);
  IF l.id IS NULL OR coalesce((app_private.unit_offers_of(p_unit)->>'sale_with_tenant')::boolean, false) THEN RETURN NULL; END IF;
  RETURN l;
END $$;

-- Every write of a unit record carries the keys as the database reads them; nobody else sets them.
CREATE FUNCTION app_private.unit_lease_keys_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'units') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN l := app_private.unit_lease_closing_sale(NEW.id); END IF;
  NEW.data := coalesce(NEW.data, '{}'::jsonb) - 'sale_closed_by_lease' - 'leased_until';
  IF l.id IS NOT NULL THEN
    NEW.data := NEW.data || jsonb_build_object('sale_closed_by_lease', true, 'leased_until', l.ends_on);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zzzzzz_unit_lease_keys BEFORE INSERT OR UPDATE OF data ON public.records
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_lease_keys_trg();

-- A lease, an offer choice or the PM link changed: rewrite the unit's keys when they differ.
CREATE FUNCTION app_private.unit_lease_keys_sync(p_unit uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; cur jsonb; was text; closed text;
BEGIN
  IF p_unit IS NULL OR NOT app_private.unit_model_is(p_unit, 'units') THEN RETURN; END IF;
  l := app_private.unit_lease_closing_sale(p_unit);
  closed := CASE WHEN l.id IS NOT NULL THEN 'true' END;
  SELECT data INTO cur FROM public.records WHERE id = p_unit;
  IF (cur->>'sale_closed_by_lease') IS NOT DISTINCT FROM closed
     AND (cur->>'leased_until') IS NOT DISTINCT FROM l.ends_on::text THEN RETURN; END IF;
  -- The inventory guard admits this write as it admits the inventory's own; the flag is put back after.
  was := current_setting('app.inventory_action', true);
  PERFORM set_config('app.inventory_action', 'on', true);
  UPDATE public.records SET data = data WHERE id = p_unit;
  PERFORM set_config('app.inventory_action', coalesce(was, ''), true);
END $$;

CREATE FUNCTION app_private.unit_lease_keys_lease_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM app_private.unit_lease_keys_sync((SELECT inventory_unit_id FROM public.app_pm_units WHERE id = OLD.pm_unit_id));
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM app_private.unit_lease_keys_sync((SELECT inventory_unit_id FROM public.app_pm_units WHERE id = NEW.pm_unit_id));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_lease_keys AFTER INSERT OR DELETE OR UPDATE OF status, pm_unit_id ON public.app_pm_leases
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_lease_keys_lease_trg();

CREATE FUNCTION app_private.unit_lease_keys_offers_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.unit_lease_keys_sync(CASE WHEN TG_OP = 'DELETE' THEN OLD.unit_id ELSE NEW.unit_id END);
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_lease_keys AFTER INSERT OR DELETE OR UPDATE ON public.app_unit_offers
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_lease_keys_offers_trg();

CREATE FUNCTION app_private.unit_lease_keys_pm_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.inventory_unit_id IS DISTINCT FROM NEW.inventory_unit_id THEN
    PERFORM app_private.unit_lease_keys_sync(OLD.inventory_unit_id);
  END IF;
  PERFORM app_private.unit_lease_keys_sync(NEW.inventory_unit_id);
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_lease_keys AFTER INSERT OR UPDATE OF inventory_unit_id, status ON public.app_pm_units
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_lease_keys_pm_trg();

REVOKE ALL ON FUNCTION app_private.unit_lease_closing_sale(uuid), app_private.unit_lease_keys_trg(), app_private.unit_lease_keys_sync(uuid),
  app_private.unit_lease_keys_lease_trg(), app_private.unit_lease_keys_offers_trg(), app_private.unit_lease_keys_pm_trg() FROM PUBLIC, anon, authenticated;

-- The project's own counts (inventory_counts) read the same: a leased unit is counted apart, not as open.
CREATE OR REPLACE FUNCTION app_private.inventory_project_totals(p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $f$
DECLARE totals jsonb;
BEGIN
 IF p_project IS NULL THEN RETURN; END IF;
 PERFORM id FROM public.records WHERE id=p_project FOR UPDATE;
 SELECT jsonb_build_object('total',count(*),'available',count(*) FILTER(WHERE st='available'),
   'requested_reservation',count(*) FILTER(WHERE st='requested_reservation'),'under_offer',count(*) FILTER(WHERE st='under_offer'),'open',count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),
   'reserved',count(*) FILTER(WHERE st='reserved'),'sold',count(*) FILTER(WHERE st='sold'),'blocked',count(*) FILTER(WHERE st='blocked'),'leased',count(*) FILTER(WHERE st='leased'),
   'price_range',CASE WHEN count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation') AND NULLIF(price,'') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(price,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),'max',max(NULLIF(price,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation'))) END,
   'area_range',CASE WHEN count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation') AND NULLIF(area,'') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(area,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),'max',max(NULLIF(area,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation'))) END)
 INTO totals FROM (
   SELECT CASE WHEN data->>'sale_closed_by_lease'='true' AND data->>'unit_status' IN ('available','under_offer') THEN 'leased' ELSE data->>'unit_status' END AS st,
          data->>'total_price' AS price, data->>'unit_area' AS area
     FROM public.records WHERE model_id=(SELECT id FROM public.models WHERE name='units') AND inventory_id(data->'project_id')=p_project) u;
 UPDATE public.records SET data=jsonb_set(data,'{inventory_counts}',totals),updated_at=now(),version=version+1 WHERE id=p_project AND model_id=(SELECT id FROM public.models WHERE name='all_projects') AND data->'inventory_counts' IS DISTINCT FROM totals;
END $f$;

-- The units leased today get their keys.
DO $$ DECLARE u uuid; BEGIN
  FOR u IN SELECT DISTINCT pu.inventory_unit_id FROM public.app_pm_units pu JOIN public.app_pm_leases l ON l.pm_unit_id = pu.id
            WHERE pu.inventory_unit_id IS NOT NULL AND l.status IN ('approved', 'active') LOOP
    PERFORM app_private.unit_lease_keys_sync(u);
  END LOOP;
END $$;
