-- The inventory list follows a repair pause, as it follows a lease (20261222800000_unit_parts_block_offer.sql).
-- A unit under repair or not fit to live in pauses both offers (docs/shared-unit.md), so its sale part reads
-- paused; the list still counted it as available. The unit record now also carries the server key
-- sale_paused_for_repair, kept from the PM unit's readiness and its open repairs that stop letting, and the list
-- shows such a unit as «تحت الصيانة», not open for sale. A lease still comes first, as in the sale part.
-- Replaces the key functions of 20261222800000 and the project counts; adds triggers; no data but the keys.

CREATE OR REPLACE FUNCTION app_private.unit_lease_keys_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; cond text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'units') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    l := app_private.unit_lease_closing_sale(NEW.id);
    cond := app_private.unit_condition(NEW.id, (app_private.unit_pm(NEW.id)).id);
  END IF;
  NEW.data := coalesce(NEW.data, '{}'::jsonb) - 'sale_closed_by_lease' - 'leased_until' - 'sale_paused_for_repair';
  IF l.id IS NOT NULL THEN
    NEW.data := NEW.data || jsonb_build_object('sale_closed_by_lease', true, 'leased_until', l.ends_on);
  END IF;
  IF cond IN ('under_maintenance', 'not_usable') THEN
    NEW.data := NEW.data || jsonb_build_object('sale_paused_for_repair', true);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app_private.unit_lease_keys_sync(p_unit uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; cur jsonb; was text; closed text; repair text;
BEGIN
  IF p_unit IS NULL OR NOT app_private.unit_model_is(p_unit, 'units') THEN RETURN; END IF;
  l := app_private.unit_lease_closing_sale(p_unit);
  closed := CASE WHEN l.id IS NOT NULL THEN 'true' END;
  repair := CASE WHEN app_private.unit_condition(p_unit, (app_private.unit_pm(p_unit)).id) IN ('under_maintenance', 'not_usable') THEN 'true' END;
  SELECT data INTO cur FROM public.records WHERE id = p_unit;
  IF (cur->>'sale_closed_by_lease') IS NOT DISTINCT FROM closed
     AND (cur->>'leased_until') IS NOT DISTINCT FROM l.ends_on::text
     AND (cur->>'sale_paused_for_repair') IS NOT DISTINCT FROM repair THEN RETURN; END IF;
  was := current_setting('app.inventory_action', true);
  PERFORM set_config('app.inventory_action', 'on', true);
  UPDATE public.records SET data = data WHERE id = p_unit;
  PERFORM set_config('app.inventory_action', coalesce(was, ''), true);
END $$;

-- Readiness joins the PM unit's trigger.
DROP TRIGGER zz_unit_lease_keys ON public.app_pm_units;
CREATE TRIGGER zz_unit_lease_keys AFTER INSERT OR UPDATE OF inventory_unit_id, status, readiness ON public.app_pm_units
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_lease_keys_pm_trg();

-- A repair that stops letting opens or closes.
CREATE FUNCTION app_private.unit_repair_keys_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM app_private.unit_lease_keys_sync((SELECT inventory_unit_id FROM public.app_pm_units WHERE id = OLD.pm_unit_id));
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.pm_unit_id IS DISTINCT FROM OLD.pm_unit_id) THEN
    PERFORM app_private.unit_lease_keys_sync((SELECT inventory_unit_id FROM public.app_pm_units WHERE id = NEW.pm_unit_id));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_repair_keys AFTER INSERT OR DELETE OR UPDATE OF status, blocks_letting, pm_unit_id ON public.app_pm_requests
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_repair_keys_trg();

-- A PM unit removed (an import undone): its inventory unit's keys are read again.
CREATE FUNCTION app_private.unit_keys_pm_deleted_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.unit_lease_keys_sync(OLD.inventory_unit_id);
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_keys_pm_deleted AFTER DELETE ON public.app_pm_units
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_keys_pm_deleted_trg();

REVOKE ALL ON FUNCTION app_private.unit_lease_keys_trg(), app_private.unit_lease_keys_sync(uuid), app_private.unit_repair_keys_trg(), app_private.unit_keys_pm_deleted_trg()
  FROM PUBLIC, anon, authenticated;

-- The project's counts read the same: lease first, then repair.
CREATE OR REPLACE FUNCTION app_private.inventory_project_totals(p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $f$
DECLARE totals jsonb;
BEGIN
 IF p_project IS NULL THEN RETURN; END IF;
 PERFORM id FROM public.records WHERE id=p_project FOR UPDATE;
 SELECT jsonb_build_object('total',count(*),'available',count(*) FILTER(WHERE st='available'),
   'requested_reservation',count(*) FILTER(WHERE st='requested_reservation'),'under_offer',count(*) FILTER(WHERE st='under_offer'),'open',count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),
   'reserved',count(*) FILTER(WHERE st='reserved'),'sold',count(*) FILTER(WHERE st='sold'),'blocked',count(*) FILTER(WHERE st='blocked'),'leased',count(*) FILTER(WHERE st='leased'),
   'under_repair',count(*) FILTER(WHERE st='under_repair'),
   'price_range',CASE WHEN count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation') AND NULLIF(price,'') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(price,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),'max',max(NULLIF(price,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation'))) END,
   'area_range',CASE WHEN count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation') AND NULLIF(area,'') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(area,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),'max',max(NULLIF(area,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation'))) END)
 INTO totals FROM (
   SELECT CASE WHEN data->>'unit_status' IN ('available','under_offer') AND data->>'sale_closed_by_lease'='true' THEN 'leased'
               WHEN data->>'unit_status' IN ('available','under_offer') AND data->>'sale_paused_for_repair'='true' THEN 'under_repair'
               ELSE data->>'unit_status' END AS st,
          data->>'total_price' AS price, data->>'unit_area' AS area
     FROM public.records WHERE model_id=(SELECT id FROM public.models WHERE name='units') AND inventory_id(data->'project_id')=p_project) u;
 UPDATE public.records SET data=jsonb_set(data,'{inventory_counts}',totals),updated_at=now(),version=version+1 WHERE id=p_project AND model_id=(SELECT id FROM public.models WHERE name='all_projects') AND data->'inventory_counts' IS DISTINCT FROM totals;
END $f$;

-- Units under repair today get their key (their projects' counts follow through the rollup trigger); projects
-- with a leased unit are read again for their new under_repair count. Other projects' counts gain it on their
-- next unit write.
DO $$ DECLARE u uuid; p uuid; BEGIN
  FOR u IN SELECT pu.inventory_unit_id FROM public.app_pm_units pu
            WHERE pu.inventory_unit_id IS NOT NULL
              AND app_private.unit_condition(pu.inventory_unit_id, pu.id) IN ('under_maintenance', 'not_usable') LOOP
    PERFORM app_private.unit_lease_keys_sync(u);
  END LOOP;
  FOR p IN SELECT DISTINCT app_private.inventory_id(data->'project_id') FROM public.records
            WHERE model_id = (SELECT id FROM public.models WHERE name = 'units') AND data->>'sale_closed_by_lease' = 'true' LOOP
    PERFORM app_private.inventory_project_totals(p);
  END LOOP;
END $$;
