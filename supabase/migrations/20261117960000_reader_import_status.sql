-- Projects & Inventory reader: a unit the developer's list marks sold or reserved is added with that
-- status (owner, 17 Nov: "added with their status"). A new unit is always created available
-- (inventory_guard), and status otherwise changes only through reservations and sales; this function is
-- the one narrow way in, for a reading that has just added the unit:
--   * the caller holds inventory.import (people who import inventory),
--   * the unit was created by the caller within the last hour, is still available, and has no commercial
--     history: no inventory event, no reservation and no price offer,
--   * the status is sold or reserved.
-- It writes no inventory event, so undoing the reading can still remove the unit; the reading's run
-- records the change, and the unit keeps status_source = 'developer_list'.

CREATE FUNCTION public.app_reader_import_status(p_unit uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_unit public.records%ROWTYPE;
  v_units uuid; v_offers uuid; v_reservations uuid;
  v_status text;
BEGIN
  IF NOT app_private.has('inventory', 'inventory.import') THEN
    RAISE EXCEPTION 'permission_required: inventory.import' USING ERRCODE = 'WS403';
  END IF;
  IF p_status NOT IN ('sold', 'reserved') THEN RAISE EXCEPTION 'status must be sold or reserved' USING ERRCODE = '22023'; END IF;
  SELECT id INTO v_units FROM public.models WHERE name = 'units';
  SELECT id INTO v_offers FROM public.models WHERE name = 'offer_prices';
  SELECT id INTO v_reservations FROM public.models WHERE name = 'reservations';
  SELECT * INTO v_unit FROM public.records WHERE id = p_unit AND model_id = v_units FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unit_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_unit.created_by_user_id IS DISTINCT FROM app_private.app_user_id() OR v_unit.created_at < now() - interval '1 hour' THEN
    RAISE EXCEPTION 'only a unit you have just added can take the status from the file' USING ERRCODE = '42501';
  END IF;
  IF coalesce(v_unit.data->>'unit_status', 'available') <> 'available' OR v_unit.data->>'management_hold' = 'true' THEN
    RAISE EXCEPTION 'the unit is no longer available' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_inventory_events WHERE unit_id = p_unit)
    OR EXISTS (SELECT 1 FROM public.records WHERE model_id IN (v_offers, v_reservations) AND app_private.inventory_id(data->'unit_id') = p_unit) THEN
    RAISE EXCEPTION 'the unit has commercial history' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('app.inventory_action', 'on', true);
  UPDATE public.records
    SET data = data || jsonb_build_object('unit_status', p_status, 'status_source', 'developer_list'), updated_at = now(), version = version + 1
    WHERE id = p_unit;
  v_status := app_private.inventory_reconcile(p_unit);
  PERFORM set_config('app.inventory_action', 'off', true);
  RETURN (SELECT jsonb_build_object('status', v_status, 'version', version) FROM public.records WHERE id = p_unit);
END
$$;

REVOKE ALL ON FUNCTION public.app_reader_import_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_reader_import_status(uuid, text) TO authenticated, service_role;
