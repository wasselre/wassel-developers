-- Property management: buildings and units live in Projects & Inventory (owner rule, CEO, relayed 6 Dec 2026).
--
-- Buildings and units are saved in Projects & Inventory (P&I); property management (PM) shows and links the ones it
-- manages and keeps no copy of their facts. Saad's decisions of 6 Dec 2026:
--   1. A private owner's building (not a developer's) becomes its own P&I project: an `all_projects` record named
--      after the building, with one entry in its buildings list (`app_project_buildings`) and its units inside.
--   2. Those units get a new sales status, «مُدارة، ليست للبيع» / "Managed, not for sale" (`unit_status = 'managed'`),
--      which Sales never offers: no offer, request, reservation or sale starts from it, the website never shows it,
--      and the inventory's own bookkeeping (`inventory_reconcile`) keeps it instead of turning it back to available.
--   3. PM rows made before this file are not moved (no backfill): a building or unit with no P&I link keeps working
--      on its own as before.
--
-- How: every PM path that adds a building or a unit already goes through `pm_building_save` / `pm_unit_save`
-- (Properties' add forms, contract request approval, the CSV import), so those two now make the P&I records and
-- store the links (`app_pm_buildings.project_id`, `app_pm_units.inventory_unit_id`). The P&I writes are done here,
-- inside PM's own SECURITY DEFINER functions, so a person with `pm.properties.manage`, `pm.requests.manage` or
-- `pm.import` needs no P&I key. Records made here carry `pm_building_id` / `pm_unit_id`, which is how PM knows a
-- record is its own (to keep it in step, and to remove it when the PM row it was made for is removed, as an
-- import's undo does). A unit linked to a developer's unit is untouched, as before.
--
-- Function bodies of other areas are patched in place from their current text (pg_get_functiondef), as
-- 20261103300000_reservation_one_winner.sql does: a text not found exactly once stops the migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION pg_temp.pm_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int; n int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    n := (length(def) - length(replace(def, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF n <> 1 THEN RAISE EXCEPTION '%: expected this text once, found it % times: %', p_sig, n, left(p_pairs[i], 200); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- ---------------------------------------------------------------- the status: managed, not for sale
-- The unit model's status gains the option (kept if it is there already; the other options and their ids stay).
DO $schema$
DECLARE m record; s jsonb; f jsonb; sections jsonb; fields jsonb; options jsonb;
  item jsonb := '{"value":"managed","label_ar":"مُدارة، ليست للبيع","label_en":"Managed, not for sale","color":"#8A7A6C"}';
BEGIN
  FOR m IN SELECT id, schema FROM public.models WHERE name = 'units' LOOP
    sections := '[]';
    FOR s IN SELECT value FROM jsonb_array_elements(coalesce(m.schema->'sections', '[]'::jsonb)) LOOP
      fields := '[]';
      FOR f IN SELECT value FROM jsonb_array_elements(coalesce(s->'fields', '[]'::jsonb)) LOOP
        IF f->>'name' = 'unit_status' THEN
          options := coalesce(f->'options', '[]'::jsonb);
          IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options) o WHERE o->>'value' = 'managed') THEN
            f := jsonb_set(f, '{options}', options || jsonb_build_array(item || jsonb_build_object('id', gen_random_uuid())));
          END IF;
        END IF;
        fields := fields || jsonb_build_array(f);
      END LOOP;
      sections := sections || jsonb_build_array(jsonb_set(s, '{fields}', fields));
    END LOOP;
    UPDATE public.models SET schema = jsonb_set(m.schema, '{sections}', sections) WHERE id = m.id AND schema IS DISTINCT FROM jsonb_set(m.schema, '{sections}', sections);
  END LOOP;
END $schema$;

-- A new unit may start managed only when property management makes it (app.pm_inventory, set by the functions
-- below for that one insert). Everyone else's new units still start available. Changing the status afterwards
-- still goes through the inventory actions only (the guard's UPDATE branch), and none of them starts from managed.
SELECT pg_temp.pm_patch('app_private.inventory_guard()',
  $old$IF COALESCE(NEW.data->>'unit_status','available') NOT IN ('available','under_construction') THEN$old$,
  $new$IF NEW.data->>'unit_status'='managed' AND current_setting('app.pm_inventory',true)='on' THEN RETURN NEW; END IF;
     IF COALESCE(NEW.data->>'unit_status','available') NOT IN ('available','under_construction') THEN$new$);

-- The inventory's bookkeeping keeps a managed unit managed (it used to turn any status it did not know into
-- available, and every inventory action runs it first). Placed right after sold, so no offer or reservation reading
-- can make a managed unit open; the actions then refuse it because it is not available.
SELECT pg_temp.pm_patch('app_private.inventory_reconcile(uuid)',
  $old$WHEN d->>'unit_status'='sold' THEN 'sold'$old$,
  $new$WHEN d->>'unit_status'='sold' THEN 'sold'
  WHEN d->>'unit_status'='managed' THEN 'managed'$new$);

-- What a customer is told about a unit: a managed unit, like a blocked one, has no state and is never shown.
CREATE OR REPLACE FUNCTION app_private.site_unit_state(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p WHEN 'available' THEN 'available' WHEN 'under_offer' THEN 'on_hold' WHEN 'requested_reservation' THEN 'on_hold'
    WHEN 'reserved' THEN 'reserved' WHEN 'sold' THEN 'sold' WHEN 'blocked' THEN NULL WHEN 'managed' THEN NULL ELSE 'unknown' END
$$;

-- ---------------------------------------------------------------- P&I records made by property management
CREATE FUNCTION app_private.pm_inv_model(p_name text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT id FROM public.models WHERE name = p_name $$;

-- Fills a new record's empty auto-numbered fields (the unit code «U-0001», the project id «م ش001») the way the
-- app's own save does (src/lib/autoIdAssigner.ts with public.record_assign_auto_id): the shared counter, never at
-- or below the highest number already used in the model, the field's prefix and padding. record_assign_auto_id
-- itself is not called because it asks the caller for the P&I create key, which a PM person need not hold.
CREATE FUNCTION app_private.pm_inv_auto_ids(p_model uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; d jsonb := p_data; scope text; scope_name text; n bigint; top numeric; pad integer; start_ bigint; num text;
BEGIN
  IF to_regclass('public.auto_id_counters') IS NULL THEN RETURN d; END IF;
  FOR f IN SELECT ff FROM public.models m CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s
             CROSS JOIN LATERAL jsonb_array_elements(s->'fields') ff WHERE m.id = p_model AND ff->>'type' = 'auto_id' LOOP
    IF coalesce(d->>(f->>'name'), '') <> '' THEN CONTINUE; END IF;
    scope := '__global__';
    IF nullif(f->>'auto_id_scope_field_id', '') IS NOT NULL THEN
      SELECT ff->>'name' INTO scope_name FROM public.models m CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s
        CROSS JOIN LATERAL jsonb_array_elements(s->'fields') ff WHERE m.id = p_model AND ff->>'id' = f->>'auto_id_scope_field_id' LIMIT 1;
      IF scope_name IS NOT NULL THEN
        scope := coalesce(nullif(btrim(regexp_replace(regexp_replace(lower(btrim(coalesce(d->>scope_name, ''))), '[\s/\\,.;:]+', '-', 'g'), '-+', '-', 'g'), '-'), ''), '__unset__');
      END IF;
    END IF;
    start_ := greatest(coalesce(app_private.pm_num(f->>'auto_id_start_value'), 1), 1)::bigint;
    EXECUTE 'INSERT INTO public.auto_id_counters(model_id, field_id, scope_key, current_value) VALUES ($1, $2, $3, $4)
      ON CONFLICT (model_id, field_id, scope_key) DO UPDATE SET current_value = public.auto_id_counters.current_value + 1, updated_at = now()
      RETURNING current_value' INTO n USING p_model, (f->>'id')::uuid, scope, start_;
    IF scope = '__global__' THEN
      SELECT max(nullif(regexp_replace(r.data->>(f->>'name'), '\D', '', 'g'), '')::numeric) INTO top FROM public.records r WHERE r.model_id = p_model;
      IF top IS NOT NULL AND top >= n AND top < 9000000000000000000 THEN
        n := (top + 1)::bigint;
        EXECUTE 'UPDATE public.auto_id_counters SET current_value = $4, updated_at = now() WHERE model_id = $1 AND field_id = $2 AND scope_key = $3'
          USING p_model, (f->>'id')::uuid, scope, n;
      END IF;
    END IF;
    pad := greatest(coalesce(app_private.pm_num(f->>'auto_id_padding'), 3), 0)::integer;
    num := CASE WHEN length(n::text) >= pad THEN n::text ELSE lpad(n::text, pad, '0') END;
    d := d || jsonb_build_object(f->>'name', coalesce(f->>'auto_id_prefix', '') || num);
  END LOOP;
  RETURN d;
END $$;

-- The name a PM building has in its project's buildings list, and on its units (`building_number`): its number,
-- else its name (the list keeps at most 60 characters).
CREATE FUNCTION app_private.pm_inv_building_label(b public.app_pm_buildings) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT left(btrim(coalesce(nullif(btrim(b.building_number), ''), nullif(btrim(b.name_ar), ''), b.name_en)), 60) $$;

-- Is this P&I project the one PM made for this building? Is this unit record the one PM made for this PM unit?
CREATE FUNCTION app_private.pm_inv_own_project(p_project uuid, p_building uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_project IS NOT NULL AND p_building IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = p_project AND r.data->>'pm_building_id' = p_building::text) $$;

CREATE FUNCTION app_private.pm_inv_own_unit(p_record uuid, p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_record IS NOT NULL AND p_unit IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = p_record AND r.data->>'pm_unit_id' = p_unit::text) $$;

-- A P&I project for a private owner's building (or for a unit with no building: it is its own building), and, for a
-- building, its entry in the project's buildings list. NULL where this database has no projects model.
CREATE FUNCTION app_private.pm_inv_project_make(p_name text, p_marker jsonb, p_building_label text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE model uuid := app_private.pm_inv_model('all_projects'); rid uuid;
BEGIN
  IF model IS NULL OR nullif(btrim(coalesce(p_name, '')), '') IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.records(model_id, data, created_by_user_id)
  VALUES (model, app_private.pm_inv_auto_ids(model, jsonb_build_object('project_name', btrim(p_name), 'is_public', false, 'pm_managed', true) || p_marker),
    app_private.pm_actor())
  RETURNING id INTO rid;
  IF p_building_label IS NOT NULL AND to_regclass('public.app_project_buildings') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.app_project_buildings(project_id, name, sort) VALUES ($1, $2, 0) ON CONFLICT DO NOTHING' USING rid, p_building_label;
  END IF;
  RETURN rid;
END $$;

-- A unit record, managed and not for sale, for a PM unit about to be saved. Its project: the one PM made for the
-- unit's building, or a project of its own when the unit has no building. A unit in a building PM made before this
-- file (no project) or in a developer's project stays a PM unit on its own, as before (NULL).
CREATE FUNCTION app_private.pm_inv_unit_make(p_unit uuid, p_building uuid, p_label text, p_number text, p_floor text,
  p_area numeric, p_bedrooms numeric, p_type text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE model uuid := app_private.pm_inv_model('units'); b public.app_pm_buildings; proj uuid; blabel text; rid uuid; d jsonb;
BEGIN
  IF model IS NULL THEN RETURN NULL; END IF;
  IF p_building IS NOT NULL THEN
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_building;
    IF NOT app_private.pm_inv_own_project(b.project_id, b.id) THEN RETURN NULL; END IF;
    proj := b.project_id; blabel := app_private.pm_inv_building_label(b);
  ELSE
    proj := app_private.pm_inv_project_make(p_label, jsonb_build_object('pm_unit_id', p_unit), NULL);
    IF proj IS NULL THEN RETURN NULL; END IF;
  END IF;
  d := jsonb_strip_nulls(jsonb_build_object('project_id', proj::text, 'unit_status', 'managed', 'unit_name', p_label,
    'unit_number', CASE WHEN btrim(coalesce(p_number, '')) ~ '^[0-9]{1,9}$' THEN to_jsonb(btrim(p_number)::integer) END,
    'building_number', blabel, 'floor', p_floor, 'unit_area', p_area, 'bedrooms', p_bedrooms::integer, 'unit_type', p_type,
    'pm_unit_id', p_unit, 'pm_managed', true));
  PERFORM set_config('app.pm_inventory', 'on', true);
  INSERT INTO public.records(model_id, data, created_by_user_id) VALUES (model, app_private.pm_inv_auto_ids(model, d), app_private.pm_actor())
  RETURNING id INTO rid;
  PERFORM set_config('app.pm_inventory', 'off', true);
  RETURN rid;
END $$;

-- Keeps PM's own unit record in step with what PM saves (its name, number, building and facts). Only the fields
-- PM writes change; the status stays managed (the guard allows no other way).
CREATE FUNCTION app_private.pm_inv_unit_sync(p_record uuid, p_building uuid, p_label text, p_number text, p_floor text,
  p_area numeric, p_bedrooms numeric, p_type text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_pm_buildings; d jsonb; place jsonb := '{}'::jsonb;
BEGIN
  IF p_building IS NOT NULL THEN
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_building;
    IF app_private.pm_inv_own_project(b.project_id, b.id) THEN
      place := jsonb_build_object('project_id', b.project_id::text, 'building_number', app_private.pm_inv_building_label(b));
    END IF;
  END IF;
  d := jsonb_strip_nulls(jsonb_build_object('unit_name', p_label,
    'unit_number', CASE WHEN btrim(coalesce(p_number, '')) ~ '^[0-9]{1,9}$' THEN to_jsonb(btrim(p_number)::integer) END,
    'floor', p_floor, 'unit_area', p_area, 'bedrooms', p_bedrooms::integer, 'unit_type', p_type)) || place;
  UPDATE public.records SET data = (data - ARRAY['unit_name', 'unit_number', 'floor', 'unit_area', 'bedrooms', 'unit_type']) || d, updated_at = now()
   WHERE id = p_record AND data IS DISTINCT FROM ((data - ARRAY['unit_name', 'unit_number', 'floor', 'unit_area', 'bedrooms', 'unit_type']) || d);
END $$;

-- A building renamed or renumbered in PM: its project's name, its entry in the buildings list and its units' building.
CREATE FUNCTION app_private.pm_inv_building_sync(b public.app_pm_buildings, p_old_label text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE label_ text := app_private.pm_inv_building_label(b); name_ text := btrim(coalesce(nullif(btrim(b.name_ar), ''), b.name_en));
BEGIN
  IF NOT app_private.pm_inv_own_project(b.project_id, b.id) THEN RETURN; END IF;
  UPDATE public.records SET data = jsonb_set(data, '{project_name}', to_jsonb(name_)), updated_at = now()
   WHERE id = b.project_id AND data->>'project_name' IS DISTINCT FROM name_;
  IF p_old_label IS DISTINCT FROM label_ THEN
    IF to_regclass('public.app_project_buildings') IS NOT NULL THEN
      EXECUTE 'UPDATE public.app_project_buildings SET name = $3, updated_at = now() WHERE project_id = $1 AND lower(btrim(name)) = lower(btrim($2))
        AND NOT EXISTS (SELECT 1 FROM public.app_project_buildings z WHERE z.project_id = $1 AND lower(btrim(z.name)) = lower(btrim($3)))'
        USING b.project_id, p_old_label, label_;
    END IF;
    UPDATE public.records SET data = jsonb_set(data, '{building_number}', to_jsonb(label_)), updated_at = now()
     WHERE model_id = app_private.pm_inv_model('units') AND app_private.inventory_id(data->'project_id') = b.project_id
       AND data ? 'pm_unit_id' AND lower(btrim(data->>'building_number')) = lower(btrim(p_old_label));
  END IF;
END $$;

-- Removes the unit record PM made for a PM unit once that unit is gone (an import undone) or linked elsewhere,
-- unless something else holds it: another PM unit, or any sales history. A project PM made for that unit alone
-- goes with it when it has no other unit.
CREATE FUNCTION app_private.pm_inv_unit_drop(p_record uuid, p_unit uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE proj uuid;
BEGIN
  IF NOT app_private.pm_inv_own_unit(p_record, p_unit) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.inventory_unit_id = p_record) THEN RETURN; END IF;
  IF to_regclass('public.app_inventory_events') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.app_inventory_events e WHERE e.unit_id = p_record) THEN RETURN; END IF;
  SELECT app_private.inventory_id(data->'project_id') INTO proj FROM public.records WHERE id = p_record;
  DELETE FROM public.records WHERE id = p_record;
  IF proj IS NOT NULL AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = proj AND r.data->>'pm_unit_id' = p_unit::text)
     AND NOT EXISTS (SELECT 1 FROM public.records u WHERE u.model_id = app_private.pm_inv_model('units') AND app_private.inventory_id(u.data->'project_id') = proj) THEN
    DELETE FROM public.records WHERE id = proj;
  END IF;
END $$;

-- Removes the project PM made for a PM building once the building is gone or linked elsewhere, while no unit is in
-- it and no other PM building links it (its buildings list goes with it).
CREATE FUNCTION app_private.pm_inv_project_drop(p_project uuid, p_building uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.pm_inv_own_project(p_project, p_building) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_buildings z WHERE z.project_id = p_project) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.records u WHERE u.model_id = app_private.pm_inv_model('units') AND app_private.inventory_id(u.data->'project_id') = p_project) THEN RETURN; END IF;
  DELETE FROM public.records WHERE id = p_project;
END $$;

CREATE FUNCTION app_private.pm_inv_unit_gone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_inv_unit_drop(OLD.inventory_unit_id, OLD.id);
  RETURN NULL;
END $$;

CREATE FUNCTION app_private.pm_inv_building_gone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_inv_project_drop(OLD.project_id, OLD.id);
  RETURN NULL;
END $$;

CREATE TRIGGER pm_inv_unit_deleted AFTER DELETE ON public.app_pm_units FOR EACH ROW
  WHEN (OLD.inventory_unit_id IS NOT NULL) EXECUTE FUNCTION app_private.pm_inv_unit_gone();
CREATE TRIGGER pm_inv_unit_relinked AFTER UPDATE OF inventory_unit_id ON public.app_pm_units FOR EACH ROW
  WHEN (OLD.inventory_unit_id IS NOT NULL AND OLD.inventory_unit_id IS DISTINCT FROM NEW.inventory_unit_id) EXECUTE FUNCTION app_private.pm_inv_unit_gone();
CREATE TRIGGER pm_inv_building_deleted AFTER DELETE ON public.app_pm_buildings FOR EACH ROW
  WHEN (OLD.project_id IS NOT NULL) EXECUTE FUNCTION app_private.pm_inv_building_gone();
CREATE TRIGGER pm_inv_building_relinked AFTER UPDATE OF project_id ON public.app_pm_buildings FOR EACH ROW
  WHEN (OLD.project_id IS NOT NULL AND OLD.project_id IS DISTINCT FROM NEW.project_id) EXECUTE FUNCTION app_private.pm_inv_building_gone();

-- ---------------------------------------------------------------- PM's saves, now through P&I
-- As in 20261103100100_property_management_portfolio.sql, plus: a new building with no developer's project gets its
-- own P&I project; an edit that sends no project keeps the one PM made; a rename is carried to P&I.
CREATE OR REPLACE FUNCTION app_private.pm_building_save(p jsonb, p_source text DEFAULT 'app') RETURNS public.app_pm_buildings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rid uuid := app_private.lz_uuid(p->>'id'); b public.app_pm_buildings;
  ar text := app_private.pm_text(p->>'name_ar', 160); en text := app_private.pm_text(p->>'name_en', 160);
  proj uuid := app_private.lz_uuid(p->>'project_id'); mgr uuid := app_private.lz_uuid(p->>'manager_user_id'); ver numeric := app_private.pm_num(p->>'expected_version');
  areas jsonb := coalesce(p->'common_areas', '[]'::jsonb); lat numeric := app_private.pm_num(p->>'latitude'); lng numeric := app_private.pm_num(p->>'longitude');
  old_label text; made uuid;
BEGIN
  IF ar IS NULL AND en IS NULL THEN RAISE EXCEPTION 'building_name: Write the building''s name' USING ERRCODE = 'WS422'; END IF;
  IF proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id WHERE x.id = proj AND m.name = 'all_projects') THEN
    RAISE EXCEPTION 'project_not_found: Choose a project' USING ERRCODE = 'WS404';
  END IF;
  IF mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = mgr AND u.is_active) THEN RAISE EXCEPTION 'manager_not_found: Choose an active person' USING ERRCODE = 'WS404'; END IF;
  IF jsonb_typeof(areas) <> 'array' OR jsonb_array_length(areas) > 50 OR EXISTS (SELECT 1 FROM jsonb_array_elements(areas) a
      WHERE jsonb_typeof(a) <> 'object' OR coalesce(a->>'key', '') !~ '^[a-z0-9_]{1,40}$' OR (coalesce(a->>'label_ar', '') = '' AND coalesce(a->>'label_en', '') = '')) THEN
    RAISE EXCEPTION 'building_areas: Each shared area needs a key and a name' USING ERRCODE = 'WS422';
  END IF;
  IF (lat IS NULL) <> (lng IS NULL) OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'building_location: Write both the latitude and the longitude' USING ERRCODE = 'WS422';
  END IF;
  BEGIN
    IF rid IS NULL THEN
      INSERT INTO public.app_pm_buildings(workspace_id, name_ar, name_en, project_id, building_number, city, district, address, latitude, longitude,
        common_areas, manager_user_id, notes, created_by, updated_by)
      VALUES (ws, ar, en, proj, app_private.pm_text(p->>'building_number', 40), app_private.pm_text(p->>'city', 80), app_private.pm_text(p->>'district', 80),
        app_private.pm_text(p->>'address', 300), lat, lng, areas, mgr, app_private.pm_text(p->>'notes', 2000), actor, actor) RETURNING * INTO b;
      -- A private owner's building: its own project in P&I, with the building in its list.
      IF proj IS NULL THEN
        made := app_private.pm_inv_project_make(coalesce(ar, en), jsonb_build_object('pm_building_id', b.id), app_private.pm_inv_building_label(b));
        IF made IS NOT NULL THEN UPDATE public.app_pm_buildings SET project_id = made WHERE id = b.id RETURNING * INTO b; END IF;
      END IF;
      PERFORM app_private.pm_log('building', b.id, 'building_created', NULL, jsonb_build_object('name', coalesce(ar, en), 'project_id', b.project_id,
        'in_inventory', made IS NOT NULL), NULL, p_source);
    ELSE
      SELECT * INTO b FROM public.app_pm_buildings WHERE id = rid AND workspace_id = ws FOR UPDATE;
      IF b.id IS NULL THEN RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404'; END IF;
      IF ver IS NOT NULL AND ver <> b.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      old_label := app_private.pm_inv_building_label(b);
      -- The project PM made for this building stays unless another project is chosen.
      IF proj IS NULL AND app_private.pm_inv_own_project(b.project_id, b.id) THEN proj := b.project_id; END IF;
      UPDATE public.app_pm_buildings SET name_ar = ar, name_en = en, project_id = proj, building_number = app_private.pm_text(p->>'building_number', 40),
        city = app_private.pm_text(p->>'city', 80), district = app_private.pm_text(p->>'district', 80), address = app_private.pm_text(p->>'address', 300),
        latitude = lat, longitude = lng, common_areas = areas, manager_user_id = mgr, notes = app_private.pm_text(p->>'notes', 2000),
        version = version + 1, updated_by = actor, updated_at = now() WHERE id = b.id RETURNING * INTO b;
      PERFORM app_private.pm_inv_building_sync(b, old_label);
      PERFORM app_private.pm_log('building', b.id, 'building_updated', NULL, jsonb_build_object('name', coalesce(ar, en), 'manager', mgr), NULL, p_source);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'building_duplicate: This project already has a building with this number' USING ERRCODE = 'WS409';
  END;
  RETURN b;
END $$;

-- As in 20261103100100_property_management_portfolio.sql, plus: a new unit in no inventory is made in P&I (managed,
-- not for sale) and linked; PM keeps only its name and number (what its duplicate search reads) and reads the
-- other facts from the record (pm_unit_facts). An edit that sends no developer's unit keeps the record PM made,
-- and carries the facts and the building to it.
CREATE OR REPLACE FUNCTION app_private.pm_unit_save(p jsonb, p_source text DEFAULT 'app') RETURNS public.app_pm_units
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rid uuid := app_private.lz_uuid(p->>'id'); u public.app_pm_units;
  inv uuid := app_private.lz_uuid(p->>'inventory_unit_id'); bld uuid := app_private.lz_uuid(p->>'building_id'); mgr uuid := app_private.lz_uuid(p->>'manager_user_id');
  label_ text := app_private.pm_text(p->>'label', 80); ver numeric := app_private.pm_num(p->>'expected_version');
  area_ numeric := app_private.pm_num(p->>'area'); beds numeric := app_private.pm_num(p->>'bedrooms');
  num_ text := app_private.pm_text(p->>'unit_number', 40); floor_ text := app_private.pm_text(p->>'floor', 20); type_ text := app_private.pm_text(p->>'unit_type', 60);
  newid uuid; made uuid; own boolean;
BEGIN
  IF inv IS NULL AND label_ IS NULL THEN RAISE EXCEPTION 'unit_identity: Link a developer''s unit or write the unit''s name' USING ERRCODE = 'WS422'; END IF;
  IF inv IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models m ON m.id = x.model_id WHERE x.id = inv AND m.name = 'units') THEN
    RAISE EXCEPTION 'inventory_unit_not_found: Choose one of the developer''s units' USING ERRCODE = 'WS404';
  END IF;
  IF bld IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = bld AND b.workspace_id = ws AND b.status = 'active') THEN
    RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
  END IF;
  IF mgr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users x WHERE x.id = mgr AND x.is_active) THEN RAISE EXCEPTION 'manager_not_found: Choose an active person' USING ERRCODE = 'WS404'; END IF;
  IF (nullif(btrim(coalesce(p->>'area', '')), '') IS NOT NULL AND (area_ IS NULL OR area_ <= 0 OR area_ > 99999999))
     OR (nullif(btrim(coalesce(p->>'bedrooms', '')), '') IS NOT NULL AND (beds IS NULL OR beds <> trunc(beds) OR beds NOT BETWEEN 0 AND 50)) THEN
    RAISE EXCEPTION 'unit_facts: Check the area and the number of bedrooms' USING ERRCODE = 'WS422';
  END IF;
  BEGIN
    IF rid IS NULL THEN
      newid := gen_random_uuid();
      IF inv IS NULL THEN made := app_private.pm_inv_unit_make(newid, bld, label_, num_, floor_, area_, beds, type_); END IF;
      -- In P&I the record holds the facts; a unit on its own (no P&I home) keeps them here, as before.
      INSERT INTO public.app_pm_units(id, workspace_id, inventory_unit_id, building_id, label, unit_number, floor, area, bedrooms, unit_type, manager_user_id, created_by, updated_by)
      VALUES (newid, ws, coalesce(inv, made), bld, label_, num_, CASE WHEN made IS NULL THEN floor_ END, CASE WHEN made IS NULL THEN area_ END,
        CASE WHEN made IS NULL THEN beds::integer END, CASE WHEN made IS NULL THEN type_ END, mgr, actor, actor) RETURNING * INTO u;
      PERFORM app_private.pm_log('unit', u.id, 'unit_created', u.id, jsonb_build_object('inventory_unit_id', u.inventory_unit_id, 'label', label_,
        'in_inventory', made IS NOT NULL), NULL, p_source);
    ELSE
      SELECT * INTO u FROM public.app_pm_units WHERE id = rid AND workspace_id = ws FOR UPDATE;
      IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
      IF ver IS NOT NULL AND ver <> u.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      IF inv IS NULL AND app_private.pm_inv_own_unit(u.inventory_unit_id, u.id) THEN inv := u.inventory_unit_id; END IF;
      own := app_private.pm_inv_own_unit(inv, u.id);
      UPDATE public.app_pm_units SET inventory_unit_id = inv, building_id = bld, label = label_, unit_number = num_,
        floor = CASE WHEN own THEN NULL ELSE floor_ END, area = CASE WHEN own THEN NULL ELSE area_ END,
        bedrooms = CASE WHEN own THEN NULL ELSE beds::integer END, unit_type = CASE WHEN own THEN NULL ELSE type_ END,
        manager_user_id = mgr, version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id RETURNING * INTO u;
      IF own THEN PERFORM app_private.pm_inv_unit_sync(inv, bld, label_, num_, floor_, area_, beds, type_); END IF;
      PERFORM app_private.pm_log('unit', u.id, 'unit_updated', u.id, jsonb_build_object('inventory_unit_id', inv, 'building_id', bld, 'manager', mgr), NULL, p_source);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'unit_duplicate: This developer''s unit is already managed' USING ERRCODE = 'WS409';
  END;
  RETURN u;
END $$;

-- A new unit made in P&I by PM is still "a unit in no inventory" for the duplicate search before saving (the form's
-- check); before, any linked unit skipped it because it could only be a developer's.
SELECT pg_temp.pm_patch('public.app_pm_property_action(text,jsonb)',
  $old$IF (creating AND u.inventory_unit_id IS NULL) OR$old$,
  $new$IF (creating AND (u.inventory_unit_id IS NULL OR app_private.pm_inv_own_unit(u.inventory_unit_id, u.id))) OR$new$);

-- A unit moved to another building (Who is in charge, unit_assign) moves in P&I when PM made its record.
CREATE FUNCTION app_private.pm_inv_unit_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_pm_buildings;
BEGIN
  IF NOT app_private.pm_inv_own_unit(NEW.inventory_unit_id, NEW.id) OR NEW.building_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO b FROM public.app_pm_buildings WHERE id = NEW.building_id;
  IF NOT app_private.pm_inv_own_project(b.project_id, b.id) THEN RETURN NULL; END IF;
  UPDATE public.records SET data = data || jsonb_build_object('project_id', b.project_id::text, 'building_number', app_private.pm_inv_building_label(b)), updated_at = now()
   WHERE id = NEW.inventory_unit_id AND (app_private.inventory_id(data->'project_id') IS DISTINCT FROM b.project_id
     OR data->>'building_number' IS DISTINCT FROM app_private.pm_inv_building_label(b));
  RETURN NULL;
END $$;
CREATE TRIGGER pm_inv_unit_building_changed AFTER UPDATE OF building_id ON public.app_pm_units FOR EACH ROW
  WHEN (OLD.building_id IS DISTINCT FROM NEW.building_id AND NEW.inventory_unit_id IS NOT NULL) EXECUTE FUNCTION app_private.pm_inv_unit_moved();

REVOKE ALL ON FUNCTION app_private.pm_inv_model(text), app_private.pm_inv_auto_ids(uuid, jsonb), app_private.pm_inv_building_label(public.app_pm_buildings),
  app_private.pm_inv_own_project(uuid, uuid), app_private.pm_inv_own_unit(uuid, uuid), app_private.pm_inv_project_make(text, jsonb, text),
  app_private.pm_inv_unit_make(uuid, uuid, text, text, text, numeric, numeric, text), app_private.pm_inv_unit_sync(uuid, uuid, text, text, text, numeric, numeric, text),
  app_private.pm_inv_building_sync(public.app_pm_buildings, text), app_private.pm_inv_unit_drop(uuid, uuid), app_private.pm_inv_project_drop(uuid, uuid),
  app_private.pm_inv_unit_gone(), app_private.pm_inv_building_gone(), app_private.pm_inv_unit_moved() FROM PUBLIC, anon, authenticated;

COMMIT;
