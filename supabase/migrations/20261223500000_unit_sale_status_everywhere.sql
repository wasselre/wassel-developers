-- One source for "is this unit for sale" (docs/shared-unit.md, "One sale status everywhere").
-- 20261222800000 and 20261223100000 made the inventory list agree with the unit's sale part. Other readers still
-- read the raw unit_status: the WhatsApp assistant's catalogue could offer a leased or under-repair unit, the
-- broker portal, tracked links, the company website, deals, home and market counts likewise. Now:
-- * app_private.unit_list_status(data) is the one reading, from the unit's own record: available, under_offer,
--   requested_reservation, reserved, sold, blocked, leased, under_repair, not_usable (a new key,
--   sale_paused_unfit, tells it from a repair), or unknown. It reads the server keys
--   the earlier migrations keep (sale_closed_by_lease, sale_paused_for_repair), the hold and imported Arabic
--   statuses. Every unit write stores it as the server key sale_status, so the browser, the workers and
--   PostgREST filters read the same value.
-- * unit_offered(data), used by the broker portal, tracked links and project material, means sale_status
--   available.
-- * the readers below are patched in place: the text that read unit_status for availability is replaced and
--   the rest of each function stays as it is. A function this chain does not hold is left alone.
-- scripts/product/check-unit-status.mjs refuses any new read of unit_status for availability.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE FUNCTION app_private.unit_list_status(d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    -- A legacy construction status is never read as a hold (as commercialStatus in src/lib/inventory/commercial.ts).
    WHEN d->>'unit_status' = 'blocked'
      OR (coalesce(d->>'management_hold', 'false') = 'true' AND coalesce(d->>'unit_status', '') <> 'under_construction') THEN 'blocked'
    -- A lease closes the sale; a repair or an unfit unit pauses it. A request not yet firm is included in both:
    -- confirming it is refused (unit_sale_gate: unit_leased, unit_paused), so the list does not count it open.
    WHEN d->>'unit_status' IN ('available', 'under_construction', 'متاح', 'متاحة', 'under_offer', 'requested_reservation')
         AND d->>'sale_closed_by_lease' = 'true' THEN 'leased'
    WHEN d->>'unit_status' IN ('available', 'under_construction', 'متاح', 'متاحة', 'under_offer', 'requested_reservation')
         AND d->>'sale_paused_for_repair' = 'true' THEN CASE WHEN d->>'sale_paused_unfit' = 'true' THEN 'not_usable' ELSE 'under_repair' END
    WHEN d->>'unit_status' = 'under_offer' THEN 'under_offer'
    WHEN d->>'unit_status' IN ('available', 'under_construction', 'متاح', 'متاحة') THEN 'available'
    WHEN d->>'unit_status' = 'requested_reservation' THEN 'requested_reservation'
    WHEN d->>'unit_status' IN ('reserved', 'محجوز', 'محجوزة') THEN 'reserved'
    WHEN d->>'unit_status' IN ('sold', 'مباع', 'مباعة') THEN 'sold'
    ELSE 'unknown' END $$;
REVOKE ALL ON FUNCTION app_private.unit_list_status(jsonb) FROM PUBLIC, anon;
-- A pure reading of the row the caller already has; unit_offered, which the caller's own material read runs
-- (20261109100000_library_reach.sql), calls it as the signed-in person.
GRANT EXECUTE ON FUNCTION app_private.unit_list_status(jsonb) TO authenticated, service_role;

-- Offered to buyers, brokers, the assistant and the website: open for sale and held for nobody.
CREATE OR REPLACE FUNCTION app_private.unit_offered(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT app_private.unit_list_status(d) = 'available' $$;

-- Every unit write carries sale_status beside the keys it reads.
CREATE OR REPLACE FUNCTION app_private.unit_lease_keys_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; cond text;
BEGIN
  IF NEW.model_id IS DISTINCT FROM (SELECT id FROM public.models WHERE name = 'units') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    l := app_private.unit_lease_closing_sale(NEW.id);
    cond := app_private.unit_condition(NEW.id, (app_private.unit_pm(NEW.id)).id);
  END IF;
  NEW.data := coalesce(NEW.data, '{}'::jsonb) - 'sale_closed_by_lease' - 'leased_until' - 'sale_paused_for_repair' - 'sale_paused_unfit' - 'sale_status';
  IF l.id IS NOT NULL THEN
    NEW.data := NEW.data || jsonb_build_object('sale_closed_by_lease', true, 'leased_until', l.ends_on);
  END IF;
  IF cond IN ('under_maintenance', 'not_usable') THEN
    NEW.data := NEW.data || jsonb_build_object('sale_paused_for_repair', true);
  END IF;
  IF cond = 'not_usable' THEN NEW.data := NEW.data || jsonb_build_object('sale_paused_unfit', true); END IF;
  NEW.data := NEW.data || jsonb_build_object('sale_status', app_private.unit_list_status(NEW.data));
  RETURN NEW;
END $$;

-- The sync rewrites the unit when any key it keeps would change.
CREATE OR REPLACE FUNCTION app_private.unit_lease_keys_sync(p_unit uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; cur jsonb; was text; closed text; cond text; repair text; unfit text;
BEGIN
  IF p_unit IS NULL OR NOT app_private.unit_model_is(p_unit, 'units') THEN RETURN; END IF;
  l := app_private.unit_lease_closing_sale(p_unit);
  closed := CASE WHEN l.id IS NOT NULL THEN 'true' END;
  cond := app_private.unit_condition(p_unit, (app_private.unit_pm(p_unit)).id);
  repair := CASE WHEN cond IN ('under_maintenance', 'not_usable') THEN 'true' END;
  unfit := CASE WHEN cond = 'not_usable' THEN 'true' END;
  SELECT data INTO cur FROM public.records WHERE id = p_unit;
  IF (cur->>'sale_closed_by_lease') IS NOT DISTINCT FROM closed
     AND (cur->>'leased_until') IS NOT DISTINCT FROM l.ends_on::text
     AND (cur->>'sale_paused_for_repair') IS NOT DISTINCT FROM repair
     AND (cur->>'sale_paused_unfit') IS NOT DISTINCT FROM unfit
     AND cur ? 'sale_status' THEN RETURN; END IF;
  was := current_setting('app.inventory_action', true);
  PERFORM set_config('app.inventory_action', 'on', true);
  UPDATE public.records SET data = data WHERE id = p_unit;
  PERFORM set_config('app.inventory_action', coalesce(was, ''), true);
END $$;
REVOKE ALL ON FUNCTION app_private.unit_lease_keys_sync(uuid) FROM PUBLIC, anon, authenticated;

-- The project's counts are the same reading, unit by unit.
CREATE OR REPLACE FUNCTION app_private.inventory_project_totals(p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private AS $f$
DECLARE totals jsonb;
BEGIN
 IF p_project IS NULL THEN RETURN; END IF;
 PERFORM id FROM public.records WHERE id=p_project FOR UPDATE;
 SELECT jsonb_build_object('total',count(*),'available',count(*) FILTER(WHERE st='available'),
   'requested_reservation',count(*) FILTER(WHERE st='requested_reservation'),'under_offer',count(*) FILTER(WHERE st='under_offer'),'open',count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),
   'reserved',count(*) FILTER(WHERE st='reserved'),'sold',count(*) FILTER(WHERE st='sold'),'blocked',count(*) FILTER(WHERE st='blocked'),'leased',count(*) FILTER(WHERE st='leased'),
   'under_repair',count(*) FILTER(WHERE st='under_repair'),'not_usable',count(*) FILTER(WHERE st='not_usable'),
   'price_range',CASE WHEN count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation') AND NULLIF(price,'') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(price,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),'max',max(NULLIF(price,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation'))) END,
   'area_range',CASE WHEN count(*) FILTER(WHERE st IN ('available','under_offer','requested_reservation') AND NULLIF(area,'') IS NOT NULL)>0 THEN
     jsonb_build_object('min',min(NULLIF(area,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation')),'max',max(NULLIF(area,'')::numeric) FILTER(WHERE st IN ('available','under_offer','requested_reservation'))) END)
 INTO totals FROM (
   SELECT app_private.unit_list_status(data) AS st, data->>'total_price' AS price, data->>'unit_area' AS area
     FROM public.records WHERE model_id=(SELECT id FROM public.models WHERE name='units') AND inventory_id(data->'project_id')=p_project) u;
 UPDATE public.records SET data=jsonb_set(data,'{inventory_counts}',totals),updated_at=now(),version=version+1 WHERE id=p_project AND model_id=(SELECT id FROM public.models WHERE name='all_projects') AND data->'inventory_counts' IS DISTINCT FROM totals;
END $f$;

-- The patcher: replace text in a function's definition, everywhere it occurs; a missing text is an error.
CREATE FUNCTION pg_temp.patch(p_name text, p_old text, p_new text, p_regex boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE f oid; def text; nd text; found boolean := false;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
            WHERE s.nspname IN ('public', 'app_private') AND p.proname = p_name LOOP
    def := pg_get_functiondef(f);
    nd := CASE WHEN p_regex THEN regexp_replace(def, p_old, p_new, 'g') ELSE replace(def, p_old, p_new) END;
    IF nd = def THEN RAISE EXCEPTION '%: text not found: %', p_name, left(p_old, 140); END IF;
    EXECUTE nd;
    found := true;
  END LOOP;
  IF NOT found THEN RAISE NOTICE '%: not present, left alone', p_name; END IF;
END $$;

-- The sale part reads imported "available" as the list does.
SELECT pg_temp.patch('unit_parts', $p$NOT IN ('', 'available', 'under_offer', 'blocked', 'under_construction')$p$,
  $p$NOT IN ('', 'available', 'under_offer', 'blocked', 'under_construction', 'متاح', 'متاحة')$p$);

-- The WhatsApp assistant: its catalogue, its unit checks before a reply and a delivery, its media.
SELECT pg_temp.patch(n, $p$r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة')$p$, $p$app_private.unit_offered(r.data)$p$)
  FROM unnest(ARRAY['wa_agent_catalog', 'wa_agent_commit', 'wa_agent_delivery_claim', 'wa_agent_delivery_ready', 'wa_agent_media_ok']) n;
-- The units it names as not offered: sold, reserved, or not available now (leased, under repair, blocked, under
-- offer or requested), so a tenant is never mentioned.
CREATE OR REPLACE FUNCTION app_private.wa_agent_unavailable_units() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'project_id', a.project_id, 'code', r.data->>'unit_code',
           'status', CASE r.st WHEN 'sold' THEN 'sold' WHEN 'reserved' THEN 'reserved' ELSE 'on_hold' END,
           'type', r.data->>'unit_type', 'bedrooms', app_private.wa_agent_number(r.data->'bedrooms'), 'area', app_private.wa_agent_number(r.data->'unit_area'))), '[]'::jsonb)
    FROM (SELECT r.*, app_private.unit_list_status(r.data) st FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units'
           WHERE nullif(btrim(r.data->>'unit_code'), '') IS NOT NULL
             AND app_private.unit_list_status(r.data) NOT IN ('available', 'unknown')
           LIMIT 20000) r
    JOIN public.app_wa_agent_projects a ON a.project_id = app_private.wa_agent_project(app_private.sales_id(r.data->'project_id')) AND a.enabled
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_unavailable_units() FROM PUBLIC, anon, authenticated;

-- The company website: a leased or under-repair unit waits, as a unit under offer does.
CREATE OR REPLACE FUNCTION app_private.site_unit_state(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p WHEN 'available' THEN 'available' WHEN 'under_offer' THEN 'on_hold' WHEN 'requested_reservation' THEN 'on_hold'
    WHEN 'leased' THEN 'on_hold' WHEN 'under_repair' THEN 'on_hold' WHEN 'not_usable' THEN 'on_hold'
    WHEN 'reserved' THEN 'reserved' WHEN 'sold' THEN 'sold' WHEN 'blocked' THEN NULL ELSE 'unknown' END $$;
SELECT pg_temp.patch('site_unit_json', $p$site_unit_state(p_data->>'unit_status')$p$, $p$site_unit_state(app_private.unit_list_status(p_data))$p$);
SELECT pg_temp.patch('site_unit_json', $p$p_data->>'unit_status' = 'available'$p$, $p$app_private.unit_list_status(p_data) = 'available'$p$);
SELECT pg_temp.patch('site_units_of', $p$site_unit_state(u.data->>'unit_status')$p$, $p$site_unit_state(app_private.unit_list_status(u.data))$p$);

-- Deals and reservation requests show the unit's sale status, so a leased or under-repair unit is not "open".
SELECT pg_temp.patch(n, $p$'status', u.data->>'unit_status'$p$, $p$'status', app_private.unit_list_status(u.data)$p$)
  FROM unnest(ARRAY['app_deals', 'app_reservation_requests']) n;
SELECT pg_temp.patch('app_deal_action', $p$'unit_status', (SELECT data->>'unit_status' FROM public.records WHERE id$p$,
  $p$'unit_status', (SELECT app_private.unit_list_status(data) FROM public.records WHERE id$p$);

-- New reservation requests (the website, the assistant): one on a unit not for sale is unit_unavailable.
SELECT pg_temp.patch('reservation_request_create', $p$coalesce(u.data->>'management_hold', 'false') <> 'true'
              AND u.data->>'unit_status' IN ('available', 'under_offer', 'requested_reservation')$p$,
  $p$app_private.unit_list_status(u.data) IN ('available', 'under_offer', 'requested_reservation')$p$);
-- Marketing's price-change warnings: only a unit on offer counts.
SELECT pg_temp.patch('mkt_flag_price_trg', $p$coalesce(nullif(r.data->>'unit_status', ''), 'available') <> 'available'$p$,
  $p$NOT app_private.unit_offered(r.data)$p$);
-- The PM unit record's "developer's sales status".
SELECT pg_temp.patch('pm_unit_facts', $p$'sales_status', r.data->>'unit_status')$p$, $p$'sales_status', app_private.unit_list_status(r.data))$p$);

-- Home and Property Management's unit search.
SELECT pg_temp.patch('app_home_period', $p$coalesce(un.data->>'unit_status', 'available') IN ($p$, $p$app_private.unit_list_status(un.data) IN ($p$);
SELECT pg_temp.patch('app_pm_inventory_search', $p$'sales_status', r.data->>'unit_status'$p$, $p$'sales_status', app_private.unit_list_status(r.data)$p$);

-- Project rollups, the public project pages and market counts.
SELECT pg_temp.patch(n, $p$public\._rollup_status_is\((\w+)\.data->>'unit_status',$p$, $p$public._rollup_status_is(app_private.unit_list_status(\1.data),$p$, true)
  FROM unnest(ARRAY['recalc_project_rollups_data', 'get_public_project_units', 'get_public_project_unit_summary', 'search_public_projects']) n;
SELECT pg_temp.patch('wassell_market_area_stats',
  $p$coalesce\(un\.data->>'unit_status',''\) ILIKE '%متاح%'\s+OR coalesce\(un\.data->>'unit_status',''\) ILIKE '%available%'$p$,
  $p$app_private.unit_list_status(un.data) = 'available'$p$, true);

-- Every unit gets its sale_status now, before the sold-out warnings start reading it (so none fires for the
-- backfill itself). The two project triggers skip these rows (app.shared_unit_backfill, as unit_sale_gate does),
-- and each project is counted and touched once at the end, so the cost grows with the units, not their square.
-- Every unit's version moves once: devices fetch the units again on their next catch-up.
SELECT pg_temp.patch('inventory_rollup_trigger', $p$BEGIN
 IF (SELECT name FROM public.models$p$, $p$BEGIN
 IF current_setting('app.shared_unit_backfill', true) = 'on' THEN RETURN NULL; END IF;
 IF (SELECT name FROM public.models$p$);
SELECT pg_temp.patch('tg_records_touch_project_on_unit_change', $p$BEGIN
  IF TG_OP = 'DELETE' THEN$p$, $p$BEGIN
  IF current_setting('app.shared_unit_backfill', true) = 'on' THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN$p$);
DO $$ DECLARE was text := current_setting('app.inventory_action', true); sys text := current_setting('wassell.system_write', true);
  p uuid; touch boolean := to_regprocedure('public._touch_project(text,uuid)') IS NOT NULL;
BEGIN
  PERFORM set_config('app.inventory_action', 'on', true);
  PERFORM set_config('app.shared_unit_backfill', 'on', true);
  PERFORM set_config('wassell.system_write', 'unit_sale_status', true);
  UPDATE public.records SET data = data
   WHERE model_id = (SELECT id FROM public.models WHERE name = 'units')
     AND (data->>'sale_status' IS DISTINCT FROM app_private.unit_list_status(data) OR data->>'sale_paused_for_repair' = 'true');
  PERFORM set_config('app.shared_unit_backfill', '', true);
  PERFORM set_config('wassell.system_write', coalesce(sys, ''), true);
  PERFORM set_config('app.inventory_action', coalesce(was, ''), true);
  FOR p IN SELECT DISTINCT app_private.inventory_id(data->'project_id') FROM public.records
            WHERE model_id = (SELECT id FROM public.models WHERE name = 'units') AND app_private.inventory_id(data->'project_id') IS NOT NULL LOOP
    PERFORM app_private.inventory_project_totals(p);
    IF touch THEN EXECUTE 'SELECT public._touch_project($1::text, public._rollups_all_projects_model_id())' USING p; END IF;
  END LOOP;
END $$;

-- Marketing's sold-out warnings follow the sale status: a unit leased or paused leaves its type's stock. Read from
-- each record itself, so a unit written before its sale_status key reads the same.
SELECT pg_temp.patch('mkt_flag_sold_out_trg', $p$(\w+)\.data->>'unit_status'$p$, $p$app_private.unit_list_status(\1.data)$p$, true);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'zz_mkt_flag_sold_out' AND tgrelid = 'public.records'::regclass) THEN
    CREATE OR REPLACE TRIGGER zz_mkt_flag_sold_out AFTER UPDATE OF data ON public.records FOR EACH ROW
      -- Plain compares of the keys unit_list_status reads: the condition runs as the writer (any role, any record),
      -- with no function to call.
      WHEN ((old.data->'unit_status', old.data->'management_hold', old.data->'sale_closed_by_lease', old.data->'sale_paused_for_repair', old.data->'sale_paused_unfit')
            IS DISTINCT FROM (new.data->'unit_status', new.data->'management_hold', new.data->'sale_closed_by_lease', new.data->'sale_paused_for_repair', new.data->'sale_paused_unfit'))
      EXECUTE FUNCTION app_private.mkt_flag_sold_out_trg();
  END IF;
END $$;

COMMIT;
