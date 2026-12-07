-- Property management: the contract request form's places, pins and unit counts (owner brief, 6 Dec 2026;
-- docs/property-management.md, "Contract requests").
--
-- * A new building in a request keeps the place picked from the company's reference geography
--   (docs/geography.md: the ids and both spellings of country, region, city and district, under
--   "place") and its map pin (latitude/longitude, 6 decimals). The city and district names stay in
--   their text fields as before. On approval the pin goes to the building (app_pm_buildings already
--   holds latitude/longitude and pm_building_save already takes them).
-- * Units may be given as counts at contract stage: rows of unit type, how many (1-200), an optional
--   area from-to and notes, up to 30 rows and 200 units in all. On approval each row becomes that many
--   units named by type and number («شقة 1»…), vacant and needing preparation, with the area only when
--   the row gave one size; "unit details" is listed to complete later (a start step).
-- * Two read functions own Property management's view of the reference geography, so a property
--   employee needs no Projects & Inventory key (geo.view): app_pm_places (a level's places under
--   their parent, or a search of districts, cities, roads and landmarks) and app_pm_place_at (the
--   country, region, city and district under a pin, by the district outlines, and the nearest named
--   road or landmark within 500 m). Both answer whoever may manage contract requests or properties.
--
-- Additive and backward compatible: replaced bodies of pm_contract_request_data, pm_contract_request_row
-- and app_pm_contract_request_action that only add the fields above; two new functions. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the request's data (as in 20261205140000, plus place, pin and unit counts)

CREATE OR REPLACE FUNCTION app_private.pm_contract_request_data(p jsonb, p_owner uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o jsonb := coalesce(p->'owner', '{}'::jsonb); t jsonb := coalesce(p->'terms', '{}'::jsonb); terms jsonb; bid uuid; known public.app_pm_buildings;
  b jsonb; u jsonb; bs jsonb := '[]'::jsonb; us jsonb := '[]'::jsonb; keys text[] := '{}'; ukeys text[] := '{}';
  starts date := app_private.pm_date(t->>'starts_on'); ends date := app_private.pm_date(t->>'ends_on');
  phone_ text; idt text := nullif(o->>'id_type', ''); idn text := app_private.pm_text(o->>'id_number', 40); k text; area_ numeric; beds numeric;
  lat numeric; lng numeric; pl jsonb; crow jsonb; ckeys text[] := '{}'; cs jsonb := '[]'::jsonb; total integer; cnt numeric; af numeric; at_ numeric;
  eu jsonb := '[]'::jsonb; ex public.app_pm_units; exs uuid[] := '{}';
BEGIN
  IF jsonb_typeof(coalesce(p->'buildings', '[]'::jsonb)) <> 'array' OR jsonb_typeof(coalesce(p->'units', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'request_shape: Send the buildings and units as lists' USING ERRCODE = 'WS422';
  END IF;
  IF p_owner IS NULL THEN
    IF app_private.pm_text(o->>'name_ar', 160) IS NULL AND app_private.pm_text(o->>'name_en', 160) IS NULL THEN
      RAISE EXCEPTION 'request_owner: Choose an owner on file or write the new owner''s name' USING ERRCODE = 'WS422';
    END IF;
    IF coalesce(nullif(o->>'kind', ''), 'person') NOT IN ('person', 'organisation') THEN
      RAISE EXCEPTION 'party_kind: Choose a person or an organisation' USING ERRCODE = 'WS422';
    END IF;
    phone_ := public.ksa_phone_canon(translate(coalesce(o->>'phone', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'));
    IF nullif(btrim(coalesce(o->>'phone', '')), '') IS NOT NULL AND (phone_ IS NULL OR phone_ !~ '^[0-9]{8,16}$') THEN
      RAISE EXCEPTION 'party_phone: Write a valid phone number' USING ERRCODE = 'WS422';
    END IF;
    -- A new owner's identity is required: an agreement is signed by someone identified (owner decision, 6 Dec 2026).
    IF idt IS NULL OR idn IS NULL OR idt NOT IN ('national_id', 'iqama', 'passport', 'commercial_registration', 'other') OR char_length(idn) < 4 THEN
      RAISE EXCEPTION 'party_identity: Choose the identity type and write its number' USING ERRCODE = 'WS422';
    END IF;
    -- The same person on file is chosen, not typed again.
    IF EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.workspace_id = app_private.pm_ws() AND x.status = 'active'
                AND ((phone_ IS NOT NULL AND phone_ <> '' AND x.phone = phone_) OR (idt IS NOT NULL AND x.id_type = idt AND x.id_number = idn))) THEN
      RAISE EXCEPTION 'request_owner_on_file: This owner is already in People; choose them instead' USING ERRCODE = 'WS409';
    END IF;
    o := jsonb_strip_nulls(jsonb_build_object('kind', coalesce(nullif(o->>'kind', ''), 'person'), 'name_ar', app_private.pm_text(o->>'name_ar', 160),
      'name_en', app_private.pm_text(o->>'name_en', 160), 'phone', nullif(phone_, ''), 'email', app_private.pm_text(o->>'email', 200),
      'id_type', idt, 'id_number', idn, 'birth_date', app_private.pm_date(o->>'birth_date')));
  ELSE
    o := '{}'::jsonb;
  END IF;
  IF jsonb_array_length(coalesce(p->'buildings', '[]'::jsonb)) > 20 OR jsonb_array_length(coalesce(p->'units', '[]'::jsonb)) > 200 THEN
    RAISE EXCEPTION 'request_size: A request holds up to 20 buildings and 200 units' USING ERRCODE = 'WS422';
  END IF;
  FOR b IN SELECT value FROM jsonb_array_elements(coalesce(p->'buildings', '[]'::jsonb)) LOOP
    k := app_private.pm_text(b->>'key', 40);
    IF k IS NULL OR k = ANY(keys) THEN RAISE EXCEPTION 'request_shape: Each building needs its own key' USING ERRCODE = 'WS422'; END IF;
    -- One already registered: the request keeps its id and name; approval adds the new units to it.
    bid := app_private.lz_uuid(b->>'building_id');
    IF bid IS NOT NULL THEN
      SELECT * INTO known FROM public.app_pm_buildings x WHERE x.id = bid AND x.workspace_id = app_private.pm_ws() AND x.status = 'active';
      IF known.id IS NULL OR NOT app_private.pm_entity_visible('building', bid) THEN
        RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(bs) e WHERE e->>'building_id' = bid::text) THEN
        RAISE EXCEPTION 'request_shape: Each building is listed once' USING ERRCODE = 'WS422';
      END IF;
      keys := keys || k;
      bs := bs || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key', k, 'building_id', known.id, 'name_ar', known.name_ar, 'name_en', known.name_en,
        'building_number', known.building_number, 'city', known.city, 'district', known.district, 'address', known.address,
        'common_areas', coalesce(known.common_areas, '[]'::jsonb))));
      CONTINUE;
    END IF;
    IF app_private.pm_text(b->>'name_ar', 160) IS NULL AND app_private.pm_text(b->>'name_en', 160) IS NULL THEN
      RAISE EXCEPTION 'building_name: Write the building''s name' USING ERRCODE = 'WS422';
    END IF;
    IF jsonb_typeof(coalesce(b->'common_areas', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(b->'common_areas', '[]'::jsonb)) > 50 THEN
      RAISE EXCEPTION 'request_shape: Up to 50 shared facilities per building' USING ERRCODE = 'WS422';
    END IF;
    lat := app_private.pm_num(b->>'latitude'); lng := app_private.pm_num(b->>'longitude');
    IF (lat IS NULL) <> (lng IS NULL) OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'building_location: Write both the latitude and the longitude' USING ERRCODE = 'WS422';
    END IF;
    lat := round(lat, 6); lng := round(lng, 6);
    -- The place as picked: the geography ids and both spellings of each level (docs/geography.md).
    pl := CASE WHEN jsonb_typeof(b->'place') = 'object' THEN (SELECT jsonb_strip_nulls(coalesce(jsonb_object_agg(e.key,
        CASE WHEN e.key IN ('country_id', 'region_id', 'city_id', 'district_id') THEN to_jsonb(app_private.lz_uuid(e.value #>> '{}'))
             ELSE to_jsonb(app_private.pm_text(e.value #>> '{}', 80)) END), '{}'::jsonb))
      FROM jsonb_each(b->'place') e WHERE e.key IN ('country_id', 'region_id', 'city_id', 'district_id', 'country_ar', 'country_en',
        'region_ar', 'region_en', 'city_ar', 'city_en', 'district_ar', 'district_en')) END;
    pl := nullif(pl, '{}'::jsonb);
    keys := keys || k;
    bs := bs || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key', k, 'name_ar', app_private.pm_text(b->>'name_ar', 160),
      'name_en', app_private.pm_text(b->>'name_en', 160), 'building_number', app_private.pm_text(b->>'building_number', 40),
      'city', app_private.pm_text(b->>'city', 80), 'district', app_private.pm_text(b->>'district', 80), 'address', app_private.pm_text(b->>'address', 300),
      'latitude', lat, 'longitude', lng, 'place', pl,
      'common_areas', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', app_private.pm_text(c->>'key', 40),
          'label_ar', app_private.pm_text(c->>'label_ar', 80), 'label_en', app_private.pm_text(c->>'label_en', 80)))), '[]'::jsonb)
        FROM jsonb_array_elements(coalesce(b->'common_areas', '[]'::jsonb)) c
        WHERE app_private.pm_text(c->>'label_ar', 80) IS NOT NULL OR app_private.pm_text(c->>'label_en', 80) IS NOT NULL))));
  END LOOP;
  FOR u IN SELECT value FROM jsonb_array_elements(coalesce(p->'units', '[]'::jsonb)) LOOP
    k := app_private.pm_text(u->>'key', 40);
    IF k IS NULL OR k = ANY(ukeys) THEN RAISE EXCEPTION 'request_shape: Each unit needs its own key' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_text(u->>'label', 80) IS NULL THEN RAISE EXCEPTION 'unit_identity: Link a developer''s unit or write the unit''s name' USING ERRCODE = 'WS422'; END IF;
    IF nullif(u->>'building_key', '') IS NOT NULL AND NOT (u->>'building_key' = ANY(keys)) THEN
      RAISE EXCEPTION 'request_shape: A unit''s building must be one of the request''s buildings' USING ERRCODE = 'WS422';
    END IF;
    IF coalesce(u->>'state', '') NOT IN ('leased', 'vacant_ready', 'needs_preparation') THEN
      RAISE EXCEPTION 'request_unit_state: Choose whether each unit is leased, vacant and ready, or needs preparation' USING ERRCODE = 'WS422';
    END IF;
    area_ := app_private.pm_num(u->>'area'); beds := app_private.pm_num(u->>'bedrooms');
    IF (nullif(btrim(coalesce(u->>'area', '')), '') IS NOT NULL AND (area_ IS NULL OR area_ <= 0 OR area_ > 99999999))
       OR (nullif(btrim(coalesce(u->>'bedrooms', '')), '') IS NOT NULL AND (beds IS NULL OR beds <> trunc(beds) OR beds NOT BETWEEN 0 AND 50)) THEN
      RAISE EXCEPTION 'unit_facts: Check the area and the number of bedrooms' USING ERRCODE = 'WS422';
    END IF;
    ukeys := ukeys || k;
    us := us || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key', k, 'building_key', nullif(u->>'building_key', ''),
      'label', app_private.pm_text(u->>'label', 80), 'unit_number', app_private.pm_text(u->>'unit_number', 40), 'floor', app_private.pm_text(u->>'floor', 20),
      'area', area_, 'bedrooms', beds, 'unit_type', app_private.pm_text(u->>'unit_type', 60), 'state', u->>'state')));
  END LOOP;
  -- Unit counts (owner decision 6 Dec 2026): at contract stage a row of a type, how many and an area range is enough.
  IF jsonb_typeof(coalesce(p->'unit_counts', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p->'unit_counts', '[]'::jsonb)) > 30 THEN
    RAISE EXCEPTION 'request_shape: Send up to 30 unit rows as a list' USING ERRCODE = 'WS422';
  END IF;
  total := jsonb_array_length(us);
  FOR crow IN SELECT value FROM jsonb_array_elements(coalesce(p->'unit_counts', '[]'::jsonb)) LOOP
    k := app_private.pm_text(crow->>'key', 40);
    IF k IS NULL OR k = ANY(ckeys) THEN RAISE EXCEPTION 'request_shape: Each unit row needs its own key' USING ERRCODE = 'WS422'; END IF;
    IF nullif(crow->>'building_key', '') IS NOT NULL AND NOT (crow->>'building_key' = ANY(keys)) THEN
      RAISE EXCEPTION 'request_shape: A unit row''s building must be one of the request''s buildings' USING ERRCODE = 'WS422';
    END IF;
    cnt := app_private.pm_num(crow->>'count'); af := app_private.pm_num(crow->>'area_from'); at_ := app_private.pm_num(crow->>'area_to');
    IF app_private.pm_text(crow->>'unit_type', 60) IS NULL OR cnt IS NULL OR cnt <> trunc(cnt) OR cnt NOT BETWEEN 1 AND 200
       OR (nullif(btrim(coalesce(crow->>'area_from', '')), '') IS NOT NULL AND (af IS NULL OR af <= 0 OR af > 99999999))
       OR (nullif(btrim(coalesce(crow->>'area_to', '')), '') IS NOT NULL AND (at_ IS NULL OR at_ <= 0 OR at_ > 99999999))
       OR (af IS NOT NULL AND at_ IS NOT NULL AND at_ < af) THEN
      RAISE EXCEPTION 'request_unit_counts: Give each row a unit type, a count from 1 to 200 and, if known, an area from and to' USING ERRCODE = 'WS422';
    END IF;
    ckeys := ckeys || k; total := total + cnt::integer;
    cs := cs || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key', k, 'building_key', nullif(crow->>'building_key', ''),
      'unit_type', app_private.pm_text(crow->>'unit_type', 60), 'count', cnt::integer, 'area_from', af, 'area_to', at_, 'notes', app_private.pm_text(crow->>'notes', 300))));
  END LOOP;
  -- Units already on file (a renewal, owner decision 6 Dec 2026): the owner on file's own units with no active agreement;
  -- approval links them to the new agreement instead of creating them again.
  IF jsonb_typeof(coalesce(p->'existing_units', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'request_shape: Send the units on file as a list' USING ERRCODE = 'WS422';
  END IF;
  FOR crow IN SELECT value FROM jsonb_array_elements(coalesce(p->'existing_units', '[]'::jsonb)) LOOP
    SELECT * INTO ex FROM public.app_pm_units x WHERE x.id = app_private.lz_uuid(crow->>'pm_unit_id') AND x.workspace_id = app_private.pm_ws() AND x.status = 'active';
    IF ex.id IS NULL OR NOT app_private.pm_entity_visible('unit', ex.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    IF ex.id = ANY(exs) THEN RAISE EXCEPTION 'request_shape: Each unit is listed once' USING ERRCODE = 'WS422'; END IF;
    IF p_owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.pm_unit_id = ex.id AND o.party_id = p_owner
         AND (o.effective_to IS NULL OR o.effective_to >= current_date)) THEN
      RAISE EXCEPTION 'request_units_owner: Units on file must belong to the owner on file chosen for this request' USING ERRCODE = 'WS422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_agreement_units au JOIN public.app_pm_agreements a ON a.id = au.agreement_id
                WHERE au.pm_unit_id = ex.id AND a.status = 'active') THEN
      RAISE EXCEPTION 'request_unit_managed: This unit already has an active management agreement' USING ERRCODE = 'WS409';
    END IF;
    exs := exs || ex.id; total := total + 1;
    eu := eu || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('pm_unit_id', ex.id, 'label', ex.label, 'unit_number', ex.unit_number,
      'building', (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = ex.building_id))));
  END LOOP;
  IF total > 200 THEN RAISE EXCEPTION 'request_size: A request holds up to 20 buildings and 200 units' USING ERRCODE = 'WS422'; END IF;
  IF starts IS NULL THEN RAISE EXCEPTION 'agreement_dates: Choose the start date' USING ERRCODE = 'WS422'; END IF;
  IF ends IS NOT NULL AND ends < starts THEN RAISE EXCEPTION 'date_order: The end date is before the start date' USING ERRCODE = 'WS422'; END IF;
  terms := app_private.pm_terms_check(t) || jsonb_build_object('starts_on', starts, 'ends_on', ends);
  RETURN jsonb_build_object('owner', o, 'buildings', bs, 'units', us, 'unit_counts', cs, 'existing_units', eu, 'terms', terms, 'note', app_private.pm_text(p->>'note', 2000));
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_contract_request_row(r public.app_pm_contract_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'number', r.number, 'status', r.status, 'stage', app_private.pm_contract_request_stage(r),
    'version', r.version, 'owner', app_private.pm_contract_request_owner(r), 'owner_party_id', r.owner_party_id,
    'units', jsonb_array_length(coalesce(r.data->'units', '[]'::jsonb))
      + coalesce((SELECT sum((c->>'count')::integer) FROM jsonb_array_elements(coalesce(r.data->'unit_counts', '[]'::jsonb)) c), 0)
      + jsonb_array_length(coalesce(r.data->'existing_units', '[]'::jsonb)), 'buildings', jsonb_array_length(coalesce(r.data->'buildings', '[]'::jsonb)),
    'starts_on', r.data#>>'{terms,starts_on}', 'responsible', app_private.pm_user_name(r.responsible_user_id),
    'signed', coalesce(r.signed_version = r.version, false), 'agreement', (SELECT jsonb_build_object('id', a.id, 'number', a.number) FROM public.app_pm_agreements a WHERE a.id = r.agreement_id),
    'started_at', r.started_at, 'start_steps', r.start_steps, 'created_by', app_private.pm_user_name(r.created_by), 'created_at', r.created_at, 'updated_at', r.updated_at) $$;

CREATE OR REPLACE FUNCTION public.app_pm_contract_request_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); me uuid := app_private.pm_actor();
  r public.app_pm_contract_requests; h public.app_handoffs; d jsonb; owner_ uuid; resp uuid; f uuid; seen jsonb; res jsonb; legal text;
  why text := app_private.pm_text(p->>'reason', 1000); key_ text := nullif(p->>'request_key', ''); on_ date;
  party public.app_pm_parties; bld public.app_pm_buildings; unit public.app_pm_units; a public.app_pm_agreements; b jsonb; u jsonb;
  bmap jsonb := '{}'::jsonb; units jsonb := '[]'::jsonb; missing jsonb := '[]'::jsonb; t jsonb; owned_from date; agreement_number text;
  crow jsonb; n integer; numbering jsonb := '{}'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'create' THEN
    PERFORM app_private.pm_require('pm.requests.manage');
    seen := app_private.pm_key_seen('contract_request_create', key_);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    owner_ := app_private.lz_uuid(p->>'owner_party_id'); resp := app_private.lz_uuid(p->>'responsible_user_id');
    IF owner_ IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = owner_ AND x.workspace_id = ws AND x.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
    END IF;
    IF resp IS NOT NULL AND NOT app_private.pm_is_staff(resp) THEN RAISE EXCEPTION 'manager_not_staff: Choose someone who works in Property management' USING ERRCODE = 'WS422'; END IF;
    d := app_private.pm_contract_request_data(p->'data', owner_);
    INSERT INTO public.app_pm_contract_requests(workspace_id, number, owner_party_id, data, responsible_user_id, created_by, updated_by)
    VALUES (ws, 'CR-' || lpad(nextval('public.app_pm_contract_request_seq')::text, 4, '0'), owner_, d, resp, me, me) RETURNING * INTO r;
    f := app_private.pm_contract_request_papers(r, p);
    INSERT INTO public.app_pm_contract_request_versions(request_id, version, owner_party_id, data, change_note, contract_file_id, created_by)
    VALUES (r.id, 1, owner_, d, NULL, f, me);
    PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_created', NULL, jsonb_build_object('number', r.number, 'version', 1));
    h := app_private.pm_contract_request_send(r);
    res := jsonb_build_object('ok', true, 'id', r.id, 'number', r.number, 'version', r.version, 'handoff_id', h.id);
    PERFORM app_private.pm_key_keep('contract_request_create', key_, r.id, res);
    RETURN res;
  END IF;

  SELECT * INTO r FROM public.app_pm_contract_requests WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_contract_request_visible(r) THEN
    RAISE EXCEPTION 'contract_request_not_found: This contract request is not available' USING ERRCODE = 'WS404';
  END IF;

  IF p_action IN ('start', 'start_step') THEN
    IF r.status <> 'approved' THEN RAISE EXCEPTION 'contract_request_state: This request is not approved' USING ERRCODE = 'WS409'; END IF;
    IF r.responsible_user_id IS DISTINCT FROM me THEN PERFORM app_private.pm_require('pm.requests.negotiate'); END IF;
    IF p_action = 'start_step' THEN
      IF coalesce(p->>'step', '') NOT IN ('keys', 'inspection', 'leases', 'rent') OR jsonb_typeof(p->'done') <> 'boolean' THEN
        RAISE EXCEPTION 'request_start_step: Choose a step and whether it is done' USING ERRCODE = 'WS422';
      END IF;
      IF r.started_at IS NOT NULL THEN RAISE EXCEPTION 'contract_request_state: The management has already started' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_pm_contract_requests SET start_steps = start_steps || jsonb_build_object(p->>'step', (p->>'done')::boolean),
        updated_by = me, updated_at = now() WHERE id = r.id RETURNING * INTO r;
      PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_step', NULL, jsonb_build_object('step', p->>'step', 'done', (p->>'done')::boolean));
      RETURN jsonb_build_object('ok', true, 'start_steps', r.start_steps);
    END IF;
    IF r.started_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'repeated', true); END IF;
    UPDATE public.app_pm_contract_requests SET started_by = me, started_at = now(), updated_by = me, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_started', NULL, '{}'::jsonb);
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF r.status <> 'open' THEN RAISE EXCEPTION 'contract_request_state: This request is already closed' USING ERRCODE = 'WS409'; END IF;
  -- Every change is about the version the person read.
  IF p ? 'expected_version' AND app_private.pm_num(p->>'expected_version') IS DISTINCT FROM r.version::numeric THEN
    RAISE EXCEPTION 'stale: Someone changed this request; read it again' USING ERRCODE = 'WS409';
  END IF;
  legal := app_private.pm_contract_request_legal(r, me);

  IF p_action = 'edit' THEN
    PERFORM app_private.pm_require('pm.requests.negotiate');
    PERFORM app_private.pm_require('pm.requests.manage');
    IF app_private.pm_text(p->>'change_note', 1000) IS NULL THEN
      RAISE EXCEPTION 'request_change_note: Write what changed in this version' USING ERRCODE = 'WS422';
    END IF;
    owner_ := app_private.lz_uuid(p->>'owner_party_id'); resp := app_private.lz_uuid(p->>'responsible_user_id');
    IF owner_ IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = owner_ AND x.workspace_id = ws AND x.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
    END IF;
    IF resp IS NOT NULL AND NOT app_private.pm_is_staff(resp) THEN RAISE EXCEPTION 'manager_not_staff: Choose someone who works in Property management' USING ERRCODE = 'WS422'; END IF;
    d := app_private.pm_contract_request_data(p->'data', owner_);
    UPDATE public.app_pm_contract_requests SET version = version + 1, owner_party_id = owner_, data = d, responsible_user_id = resp,
      updated_by = me, updated_at = now() WHERE id = r.id RETURNING * INTO r;
    f := app_private.pm_contract_request_papers(r, p);
    INSERT INTO public.app_pm_contract_request_versions(request_id, version, owner_party_id, data, change_note, contract_file_id, created_by)
    VALUES (r.id, r.version, owner_, d, app_private.pm_text(p->>'change_note', 1000), f, me);
    PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_changed', NULL, jsonb_build_object('version', r.version),
      app_private.pm_text(p->>'change_note', 1000));
    -- Each new version goes back to Legal by itself.
    h := app_private.pm_contract_request_send(r);
    RETURN jsonb_build_object('ok', true, 'id', r.id, 'version', r.version, 'handoff_id', h.id);
  END IF;

  IF p_action = 'send' THEN
    PERFORM app_private.pm_require('pm.requests.manage');
    IF legal NOT IN ('none', 'refused', 'stale') THEN
      RETURN jsonb_build_object('ok', true, 'repeated', true, 'legal', legal);
    END IF;
    h := app_private.pm_contract_request_send(r);
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status);
  END IF;

  IF p_action = 'withdraw' THEN
    PERFORM app_private.pm_require('pm.requests.negotiate');
    PERFORM app_private.pm_require('pm.requests.manage');
    SELECT * INTO h FROM public.app_handoffs x WHERE x.id = app_private.lz_uuid(p->>'handoff_id') AND x.type = 'pm_contract_request_review'
       AND x.source_table = 'app_pm_contract_requests' AND x.source_id = r.id;
    IF h.id IS NULL THEN RAISE EXCEPTION 'handoff_not_found: This handoff is not available' USING ERRCODE = 'WS404'; END IF;
    IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    h := app_private.handoff_withdraw(h.id, why);
    PERFORM app_private.pm_log('contract_request', r.id, 'legal_review_withdrawn', NULL, jsonb_build_object('handoff_id', h.id), why);
    RETURN jsonb_build_object('ok', true, 'handoff_id', h.id, 'status', h.status);
  END IF;

  IF p_action = 'sign' THEN
    PERFORM app_private.pm_require('pm.requests.negotiate');
    IF legal NOT IN ('cleared', 'recorder') THEN
      RAISE EXCEPTION 'request_not_cleared: Legal has not cleared this version yet' USING ERRCODE = 'WS409';
    END IF;
    on_ := app_private.pm_date(p->>'responsibility_starts_on');
    IF on_ IS NULL THEN RAISE EXCEPTION 'request_responsibility_date: Choose the date the office takes responsibility' USING ERRCODE = 'WS422'; END IF;
    f := app_private.lz_uuid(p->>'file_id');
    IF f IS NULL OR NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = f AND coalesce(z.status, 'active') = 'active') THEN
      RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404';
    END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (ws, 'contract_request', r.id, f, 'contract', 'signed_v' || r.version, me) ON CONFLICT DO NOTHING;
    UPDATE public.app_pm_contract_requests SET signed_version = r.version, responsibility_starts_on = on_, signed_by = me, signed_at = now(),
      updated_by = me, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_signed', NULL,
      jsonb_build_object('version', r.version, 'file_id', f, 'responsibility_starts_on', on_));
    RETURN jsonb_build_object('ok', true, 'version', r.version);
  END IF;

  IF p_action = 'decline' THEN
    PERFORM app_private.pm_require('pm.requests.negotiate');
    IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    FOR h IN SELECT * FROM public.app_handoffs x WHERE x.type = 'pm_contract_request_review' AND x.source_table = 'app_pm_contract_requests'
               AND x.source_id = r.id AND x.status IN ('open', 'accepted') LOOP
      PERFORM app_private.handoff_withdraw(h.id, why);
    END LOOP;
    UPDATE public.app_pm_contract_requests SET status = 'owner_declined', decline_reason = why, declined_by = me, declined_at = now(),
      updated_by = me, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_declined', NULL, jsonb_build_object('version', r.version), why);
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_action = 'approve' THEN
    PERFORM app_private.pm_require('pm.agreements.approve');
    IF legal = 'recorder' THEN RAISE EXCEPTION 'evidence_recorder: You recorded Legal''s answer; someone else approves' USING ERRCODE = 'WS403'; END IF;
    IF legal <> 'cleared' THEN RAISE EXCEPTION 'request_not_cleared: Legal has not cleared this version yet' USING ERRCODE = 'WS409'; END IF;
    IF r.signed_version IS DISTINCT FROM r.version OR r.responsibility_starts_on IS NULL THEN
      RAISE EXCEPTION 'request_not_signed: Upload the signed copy of this version first' USING ERRCODE = 'WS409';
    END IF;
    IF jsonb_array_length(coalesce(r.data->'units', '[]'::jsonb)) = 0 AND jsonb_array_length(coalesce(r.data->'unit_counts', '[]'::jsonb)) = 0
       AND jsonb_array_length(coalesce(r.data->'existing_units', '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'agreement_units: Choose at least one unit' USING ERRCODE = 'WS422';
    END IF;
    t := r.data->'terms';
    agreement_number := r.number;
    IF EXISTS (SELECT 1 FROM public.app_pm_agreements x WHERE x.workspace_id = ws AND x.number = agreement_number) THEN
      RAISE EXCEPTION 'agreement_duplicate: An agreement with this number already exists' USING ERRCODE = 'WS409';
    END IF;
    -- The owner: the one on file, or the new one from the request.
    IF r.owner_party_id IS NOT NULL THEN
      SELECT * INTO party FROM public.app_pm_parties x WHERE x.id = r.owner_party_id AND x.status = 'active';
      IF party.id IS NULL THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
    ELSE
      party := app_private.pm_party_save(r.data->'owner', 'app');
      IF r.data#>>'{owner,phone}' IS NULL THEN missing := missing || jsonb_build_array(jsonb_build_object('item', 'owner_phone')); END IF;
      IF r.data#>>'{owner,id_number}' IS NULL THEN missing := missing || jsonb_build_array(jsonb_build_object('item', 'owner_identity')); END IF;
    END IF;
    owned_from := least((t->>'starts_on')::date, r.responsibility_starts_on);
    FOR b IN SELECT value FROM jsonb_array_elements(coalesce(r.data->'buildings', '[]'::jsonb)) LOOP
      IF b->>'building_id' IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.app_pm_buildings x WHERE x.id = (b->>'building_id')::uuid AND x.workspace_id = ws AND x.status = 'active') THEN
          RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
        END IF;
        bmap := bmap || jsonb_build_object(b->>'key', b->>'building_id');
        CONTINUE;
      END IF;
      bld := app_private.pm_building_save(jsonb_strip_nulls(jsonb_build_object('name_ar', b->>'name_ar', 'name_en', b->>'name_en',
        'building_number', b->>'building_number', 'city', b->>'city', 'district', b->>'district', 'address', b->>'address',
        'latitude', b->>'latitude', 'longitude', b->>'longitude', 'common_areas', coalesce(b->'common_areas', '[]'::jsonb), 'manager_user_id', r.responsible_user_id)), 'app');
      bmap := bmap || jsonb_build_object(b->>'key', bld.id);
    END LOOP;
    INSERT INTO public.app_pm_agreements(workspace_id, number, owner_party_id, starts_on, ends_on, notes, created_by, updated_by)
    VALUES (ws, agreement_number, party.id, (t->>'starts_on')::date, (t->>'ends_on')::date, r.data->>'note', r.created_by, me) RETURNING * INTO a;
    FOR u IN SELECT value FROM jsonb_array_elements(r.data->'units') LOOP
      unit := app_private.pm_unit_save(jsonb_strip_nulls(jsonb_build_object('label', u->>'label', 'unit_number', u->>'unit_number',
        'floor', u->>'floor', 'area', u->>'area', 'bedrooms', u->>'bedrooms', 'unit_type', u->>'unit_type',
        'building_id', bmap->>(u->>'building_key'), 'manager_user_id', r.responsible_user_id)), 'app');
      PERFORM app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', unit.id, 'party_id', party.id, 'share', 100,
        'effective_from', owned_from), 'app');
      PERFORM app_private.pm_state_change(unit.id, 'occupancy', CASE WHEN u->>'state' = 'leased' THEN 'occupied' ELSE 'vacant' END,
        'contract request ' || r.number, 'app');
      -- Ready needs the keys with the office or the owner; until someone records them the unit waits.
      IF u->>'state' = 'vacant_ready' THEN
        BEGIN
          PERFORM app_private.pm_state_change(unit.id, 'readiness', 'ready', 'contract request ' || r.number, 'app');
        EXCEPTION WHEN OTHERS THEN
          missing := missing || jsonb_build_array(jsonb_build_object('item', 'unit_ready', 'unit_id', unit.id, 'label', unit.label));
        END;
      END IF;
      IF u->>'state' = 'leased' THEN
        missing := missing || jsonb_build_array(jsonb_build_object('item', 'unit_lease', 'unit_id', unit.id, 'label', unit.label));
      END IF;
      INSERT INTO public.app_pm_agreement_units(agreement_id, pm_unit_id) VALUES (a.id, unit.id);
      units := units || jsonb_build_array(jsonb_build_object('key', u->>'key', 'unit_id', unit.id, 'label', unit.label, 'state', u->>'state'));
    END LOOP;
    -- Unit counts become that many units named by type and number («شقة 1»…), vacant and needing preparation; the area
    -- is kept only when the row gave one size. Their real names, areas and states are entered later (a start step).
    FOR crow IN SELECT value FROM jsonb_array_elements(coalesce(r.data->'unit_counts', '[]'::jsonb)) LOOP
      n := coalesce((numbering->>(crow->>'unit_type'))::integer, 0);
      FOR i IN 1..(crow->>'count')::integer LOOP
        n := n + 1;
        unit := app_private.pm_unit_save(jsonb_strip_nulls(jsonb_build_object('label', left(crow->>'unit_type', 70) || ' ' || n, 'unit_type', crow->>'unit_type',
          'area', CASE WHEN crow->>'area_to' IS NULL OR (crow->>'area_from')::numeric = (crow->>'area_to')::numeric THEN coalesce(crow->>'area_from', crow->>'area_to')
                       WHEN crow->>'area_from' IS NULL THEN crow->>'area_to' END,
          'building_id', bmap->>(crow->>'building_key'), 'manager_user_id', r.responsible_user_id)), 'app');
        PERFORM app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', unit.id, 'party_id', party.id, 'share', 100,
          'effective_from', owned_from), 'app');
        PERFORM app_private.pm_state_change(unit.id, 'occupancy', 'vacant', 'contract request ' || r.number, 'app');
        INSERT INTO public.app_pm_agreement_units(agreement_id, pm_unit_id) VALUES (a.id, unit.id);
        units := units || jsonb_build_array(jsonb_build_object('key', (crow->>'key') || '-' || i, 'unit_id', unit.id, 'label', unit.label,
          'state', 'needs_preparation', 'from_count', true));
      END LOOP;
      numbering := numbering || jsonb_build_object(crow->>'unit_type', n);
      missing := missing || jsonb_build_array(jsonb_build_object('item', 'unit_details', 'label', (crow->>'unit_type') || ' × ' || (crow->>'count')));
    END LOOP;
    -- Units on file are linked, not created; one that gained an active agreement since the request was saved is refused.
    FOR crow IN SELECT value FROM jsonb_array_elements(coalesce(r.data->'existing_units', '[]'::jsonb)) LOOP
      IF EXISTS (SELECT 1 FROM public.app_pm_agreement_units au JOIN public.app_pm_agreements x ON x.id = au.agreement_id
                  WHERE au.pm_unit_id = (crow->>'pm_unit_id')::uuid AND x.status = 'active' AND x.id <> a.id) THEN
        RAISE EXCEPTION 'request_unit_managed: This unit already has an active management agreement' USING ERRCODE = 'WS409';
      END IF;
      INSERT INTO public.app_pm_agreement_units(agreement_id, pm_unit_id) VALUES (a.id, (crow->>'pm_unit_id')::uuid);
      units := units || jsonb_build_array(jsonb_build_object('key', 'on_file', 'unit_id', crow->>'pm_unit_id', 'label', crow->>'label', 'on_file', true));
    END LOOP;
    PERFORM app_private.pm_terms_insert(a.id, a.starts_on, t, 'approved');
    UPDATE public.app_pm_agreements SET status = 'active', approved_by = me, approved_at = now(), version = version + 1, updated_by = me, updated_at = now()
     WHERE id = a.id;
    PERFORM app_private.pm_log('agreement', a.id, 'agreement_created', NULL, jsonb_build_object('number', a.number, 'contract_request', r.number));
    PERFORM app_private.pm_log('agreement', a.id, 'agreement_activated', NULL, jsonb_build_object('number', a.number));
    -- The contracts and the signed copy now belong to the agreement; inspection papers stay on the request.
    UPDATE public.app_pm_files SET entity = 'agreement', entity_id = a.id
     WHERE entity = 'contract_request' AND entity_id = r.id AND kind = 'contract' AND removed_at IS NULL;
    res := jsonb_build_object('owner_party_id', party.id, 'buildings', bmap, 'units', units, 'agreement_id', a.id, 'missing', missing);
    UPDATE public.app_pm_contract_requests SET status = 'approved', owner_party_id = party.id, agreement_id = a.id, result = res,
      approved_by = me, approved_at = now(), updated_by = me, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('contract_request', r.id, 'contract_request_approved', NULL,
      jsonb_build_object('version', r.version, 'agreement_id', a.id, 'units', jsonb_array_length(units)));
    RETURN jsonb_build_object('ok', true, 'agreement_id', a.id, 'result', res);
  END IF;

  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- reference places for Property management
-- Who may read them: whoever opens contract requests or manages properties (both need a building's place).
CREATE FUNCTION app_private.pm_places_allowed() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.pm_holds('pm.requests.manage') THEN PERFORM app_private.pm_require('pm.requests.manage');
  ELSE PERFORM app_private.pm_require('pm.properties.manage');
  END IF;
END $$;

-- One level under its parent (countries; a country's regions; a region's cities; a city's districts),
-- or `search`: districts, cities, roads and landmarks matching the words, each with a point for the map.
-- Place names match loosely, so one name's Latin spellings find each other (Yasmin / Al-Yasmeen, Faisaliya / Faisaliyah).
CREATE FUNCTION app_private.pm_place_loose(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    lower(coalesce(p, '')), '(^|\s)al[- ]+', '\1', 'g'), '[''’`-]', '', 'g'), 'ee|ii|ie', 'i', 'g'), 'oo|ou', 'u', 'g'), 'aa', 'a', 'g'), '(a|e)h(\s|$)', 'a\2', 'g'))
$$;
REVOKE ALL ON FUNCTION app_private.pm_place_loose(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_pm_places(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); lvl text := coalesce(nullif(f->>'level', ''), 'country');
  parent uuid := app_private.lz_uuid(f->>'parent'); q text := btrim(coalesce(f->>'search', '')); needle text; loose text; out jsonb;
BEGIN
  PERFORM app_private.pm_places_allowed();
  IF q <> '' THEN
    IF char_length(q) < 2 OR char_length(q) > 80 THEN RETURN jsonb_build_object('rows', '[]'::jsonb); END IF;
    needle := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    loose := '%' || replace(replace(replace(app_private.pm_place_loose(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    SELECT coalesce(jsonb_agg(x.row ORDER BY x.rank, x.name), '[]'::jsonb) INTO out FROM (
      (SELECT 1 AS rank, d.name_ar AS name, jsonb_build_object('kind', 'district', 'id', d.id, 'name_ar', d.name_ar, 'name_en', d.name_en,
          'lat', coalesce(d.centroid_lat, d.center_lat), 'lng', coalesce(d.centroid_lng, d.center_lng),
          'note_ar', concat_ws('، ', d.city_name_ar, d.region_name_ar), 'note_en', concat_ws(', ', d.city_name_en, d.region_name_en)) AS row
        FROM public.districts d
       WHERE coalesce(d.is_active, true) AND coalesce(d.centroid_lat, d.center_lat) IS NOT NULL
         AND (d.name_ar ILIKE needle OR d.name_en ILIKE needle OR d.display_name ILIKE needle OR app_private.pm_place_loose(d.name_en) LIKE loose)
       -- Many towns share a district name (50 «الفيصلية»): the company's main country first (the one with the most
       -- districts, so Saudi before a Gulf neighbour), then the bigger city (more districts), so Riyadh's is not cut off.
       ORDER BY (d.name_ar = q OR d.display_name = q OR d.name_en ILIKE q) DESC,
         (SELECT count(*) FROM public.districts n JOIN public.regions nr ON nr.id = n.region_lookup
           WHERE nr.country_lookup = (SELECT r.country_lookup FROM public.regions r WHERE r.id = d.region_lookup)) DESC,
         (SELECT count(*) FROM public.districts n WHERE n.city_lookup = d.city_lookup) DESC, d.name_ar LIMIT 10)
      UNION ALL
      (SELECT 2, c.name_ar, jsonb_build_object('kind', 'city', 'id', c.id, 'name_ar', c.name_ar, 'name_en', c.name_en,
          'lat', (SELECT avg(coalesce(d.centroid_lat, d.center_lat)) FROM public.districts d WHERE d.city_lookup = c.id),
          'lng', (SELECT avg(coalesce(d.centroid_lng, d.center_lng)) FROM public.districts d WHERE d.city_lookup = c.id),
          'note_ar', c.region_name_ar, 'note_en', c.region_name_en)
        FROM public.cities c
       WHERE coalesce(c.is_active, true) AND (c.name_ar ILIKE needle OR c.name_en ILIKE needle OR app_private.pm_place_loose(c.name_en) LIKE loose)
       ORDER BY c.name_ar LIMIT 3)
      UNION ALL
      (SELECT 3, g.name_ar, jsonb_build_object('kind', CASE WHEN g.category IN ('roads_major', 'ring_roads') THEN 'road' ELSE 'landmark' END,
          'id', g.id, 'name_ar', g.name_ar, 'name_en', g.name_en, 'lat', g.latitude, 'lng', g.longitude,
          -- The landmark keeps its city as typed (usually English): show the city's name in the screen's language.
          'note_ar', coalesce((SELECT c.name_ar FROM public.cities c WHERE lower(c.name_en) = lower(g.city) OR c.name_ar = g.city LIMIT 1), g.city),
          'note_en', coalesce((SELECT c.name_en FROM public.cities c WHERE lower(c.name_en) = lower(g.city) OR c.name_ar = g.city LIMIT 1), g.city))
        FROM public.geo_elements g
       WHERE coalesce(g.is_active, true) AND coalesce(g.is_searchable, true) AND g.latitude IS NOT NULL AND g.longitude IS NOT NULL
         AND (g.name_ar ILIKE needle OR g.name_en ILIKE needle OR g.display_name ILIKE needle OR app_private.pm_place_loose(g.name_en) LIKE loose)
       ORDER BY g.name_ar LIMIT 6)) x;
    RETURN jsonb_build_object('rows', out);
  END IF;
  IF lvl = 'country' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name_ar', r.data->>'name_ar', 'name_en', r.data->>'name_en') ORDER BY r.data->>'name_ar'), '[]'::jsonb) INTO out
      FROM public.records r WHERE r.model_id = 'd15a0001-0000-4000-8000-000000000003'::uuid AND coalesce((r.data->>'is_active')::boolean, true);
  ELSIF lvl = 'region' AND parent IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name_ar', x.name_ar, 'name_en', x.name_en) ORDER BY x.name_ar), '[]'::jsonb) INTO out
      FROM public.regions x WHERE x.country_lookup = parent AND coalesce(x.is_active, true);
  -- Cities and districts carry their centre, so the map opens on the one chosen (Saad, 7 Dec 2026: 50 districts are
  -- called «الفيصلية», so a name search cannot find the chosen one).
  ELSIF lvl = 'city' AND parent IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name_ar', x.name_ar, 'name_en', x.name_en,
        'lat', (SELECT avg(coalesce(d.centroid_lat, d.center_lat)) FROM public.districts d WHERE d.city_lookup = x.id),
        'lng', (SELECT avg(coalesce(d.centroid_lng, d.center_lng)) FROM public.districts d WHERE d.city_lookup = x.id)) ORDER BY x.name_ar), '[]'::jsonb) INTO out
      FROM public.cities x WHERE x.region_lookup = parent AND coalesce(x.is_active, true);
  ELSIF lvl = 'district' AND parent IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name_ar', x.name_ar, 'name_en', x.name_en,
        'lat', coalesce(x.centroid_lat, x.center_lat), 'lng', coalesce(x.centroid_lng, x.center_lng)) ORDER BY x.name_ar), '[]'::jsonb) INTO out
      FROM public.districts x WHERE x.city_lookup = parent AND coalesce(x.is_active, true);
  ELSE
    RAISE EXCEPTION 'place_level: Choose a country, region, city or district' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('rows', out);
END $$;

-- The place under a map pin: the smallest district outline holding it (district_for_point), its city,
-- region and country, and the nearest named road or landmark within 500 m for the address.
CREATE FUNCTION public.app_pm_place_at(p_lat double precision, p_lng double precision) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, extensions, pg_temp AS $$
DECLARE hit uuid; d public.districts; c public.cities; rg public.regions; country jsonb; near jsonb;
BEGIN
  PERFORM app_private.pm_places_allowed();
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'building_location: Write both the latitude and the longitude' USING ERRCODE = 'WS422';
  END IF;
  SELECT x.district_record_id INTO hit FROM public.district_for_point(p_lat, p_lng) x;
  IF hit IS NOT NULL THEN SELECT * INTO d FROM public.districts WHERE id = hit; END IF;
  IF d.city_lookup IS NOT NULL THEN SELECT * INTO c FROM public.cities WHERE id = d.city_lookup; END IF;
  SELECT * INTO rg FROM public.regions WHERE id = coalesce(d.region_lookup, c.region_lookup);
  IF rg.country_lookup IS NOT NULL THEN
    SELECT jsonb_build_object('id', r.id, 'name_ar', r.data->>'name_ar', 'name_en', r.data->>'name_en') INTO country
      FROM public.records r WHERE r.id = rg.country_lookup;
  END IF;
  -- The nearest named road or landmark is a help for the address only; a company without map elements still gets its place.
  BEGIN
    SELECT jsonb_build_object('name_ar', g.name_ar, 'name_en', g.name_en) INTO near
      FROM public.geo_elements g
     WHERE coalesce(g.is_active, true) AND g.centroid_geog IS NOT NULL
       AND ST_DWithin(g.centroid_geog, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography, 500)
     ORDER BY g.centroid_geog <-> ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography LIMIT 1;
  EXCEPTION WHEN undefined_function OR undefined_table OR undefined_column THEN near := NULL;
  END;
  RETURN jsonb_build_object(
    'country', country,
    'region', CASE WHEN rg.id IS NOT NULL THEN jsonb_build_object('id', rg.id, 'name_ar', rg.name_ar, 'name_en', rg.name_en) END,
    'city', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'name_ar', c.name_ar, 'name_en', c.name_en) END,
    'district', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id', d.id, 'name_ar', d.name_ar, 'name_en', d.name_en) END,
    'near', near);
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_places_allowed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_places(jsonb), public.app_pm_place_at(double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_places(jsonb), public.app_pm_place_at(double precision, double precision) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
