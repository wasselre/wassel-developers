-- Property management: «مبنى جديد» in one save (fragmented-operations study, 6 Dec 2026, PM job 2;
-- owner decision #3 for the asking rent).
--
-- Adding a building with its units, its owner and the management agreement took three sections and
-- about 2N+7 saves for N units. public.app_pm_building_setup does it in one transaction:
--   owner (one on file, or a new one with an ID and, optionally, an IBAN) → building → units, each with
--   the owner's share (100% by default) and an optional yearly asking rent → the agreement's terms.
-- A unit may be one of the developer's units (inventory_unit_id, as «وحدة جديدة» allows). A share of 0 records no
-- ownership for that unit (one sold to a buyer, say) and leaves it out of the agreement. The building's Ejar details
-- (deed, National Address, property type and use) may come in the same save, through app_pm_ejar_details_save.
-- A person who holds pm.agreements.approve may approve the terms and activate the agreement in the same
-- save; anyone else leaves it as a draft for the approver.
--
-- No new permission and no new rule: every part runs through the public action that does it on its own
-- (app_pm_party_action, app_pm_ejar_iban_action, app_pm_property_action, app_pm_unit_asking_rent_set,
-- app_pm_agreement_action), so each part checks the same key, duplicate search, scope and refusal as
-- before, and any refusal undoes the whole save. The screen hides the parts whose keys the person lacks.
-- The whole save answers once per request key; a repeat returns the first answer.
--
-- Additive: one new function. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_pm_building_setup(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); rk text := nullif(btrim(coalesce(p->>'request_key', '')), '');
  actor uuid := app_private.pm_actor(); seen jsonb; r jsonb; owner_ uuid; bld uuid; unit uuid; u jsonb; i integer := 0;
  units jsonb := '[]'::jsonb; unit_ids jsonb := '[]'::jsonb; share numeric; rent text; ag jsonb := p->'agreement'; ag_id uuid;
  ag_status text; starts date; owned_from date; tid uuid; ver numeric; result jsonb;
  sub text; ag_units jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  -- Adding the building is the least this screen does.
  PERFORM app_private.pm_require('pm.properties.manage');
  -- Each part's own key is made from this one, so it stays short enough that no two saves share one.
  IF rk IS NOT NULL AND char_length(rk) > 70 THEN RAISE EXCEPTION 'request_key: A request key is 8 to 70 characters here' USING ERRCODE = 'WS422'; END IF;
  seen := app_private.pm_key_seen('building_setup', rk);
  IF seen IS NOT NULL THEN RETURN seen; END IF;
  IF jsonb_typeof(coalesce(p->'units', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'setup_units: The units are a list' USING ERRCODE = 'WS422';
  END IF;
  IF jsonb_array_length(coalesce(p->'units', '[]'::jsonb)) > 200 THEN
    RAISE EXCEPTION 'setup_units: Add at most 200 units at once' USING ERRCODE = 'WS422';
  END IF;
  IF ag IS NOT NULL AND jsonb_typeof(ag) = 'null' THEN ag := NULL; END IF;
  -- Two rows of the grid with the same name or number would be refused as each other's likely duplicate: said here,
  -- with both rows, before anything is saved.
  SELECT format('%s and %s', a.n, b.n) INTO sub
    FROM jsonb_array_elements(coalesce(p->'units', '[]'::jsonb)) WITH ORDINALITY a(u, n)
    JOIN jsonb_array_elements(coalesce(p->'units', '[]'::jsonb)) WITH ORDINALITY b(u, n) ON b.n > a.n
   WHERE (app_private.pm_norm(a.u->>'label') IS NOT NULL AND app_private.pm_norm(a.u->>'label') = app_private.pm_norm(b.u->>'label'))
      OR (app_private.pm_norm_code(a.u->>'unit_number') IS NOT NULL AND app_private.pm_norm_code(a.u->>'unit_number') = app_private.pm_norm_code(b.u->>'unit_number'))
      OR (app_private.lz_uuid(a.u->>'inventory_unit_id') IS NOT NULL AND app_private.lz_uuid(a.u->>'inventory_unit_id') = app_private.lz_uuid(b.u->>'inventory_unit_id'))
   ORDER BY a.n, b.n LIMIT 1;
  IF sub IS NOT NULL THEN RAISE EXCEPTION 'setup_unit_repeat: Units % have the same name or number', sub USING ERRCODE = 'WS422'; END IF;

  -- The owner: the one on file, or a new one (pm.parties.manage), with an IBAN only for those who may
  -- see it in full (pm.parties.manage and pm.parties.identity, as on the person's page).
  IF p->'owner' IS NOT NULL AND jsonb_typeof(p->'owner') = 'object' THEN
    IF app_private.lz_uuid(p#>>'{owner,party_id}') IS NOT NULL THEN
      owner_ := app_private.lz_uuid(p#>>'{owner,party_id}');
      IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties x WHERE x.id = owner_ AND x.workspace_id = app_private.pm_ws() AND x.status = 'active'
          AND app_private.pm_party_visible(x)) THEN
        RAISE EXCEPTION 'party_not_found: Choose the owner again' USING ERRCODE = 'WS404';
      END IF;
    ELSE
      r := public.app_pm_party_action('save', (p->'owner') - 'party_id' - 'id' - 'iban');
      owner_ := (r->>'id')::uuid;
    END IF;
    IF p#>'{owner,iban}' IS NOT NULL AND jsonb_typeof(p#>'{owner,iban}') = 'object' THEN
      PERFORM public.app_pm_ejar_iban_action('add', (p#>'{owner,iban}') || jsonb_build_object('party_id', owner_));
    END IF;
  END IF;

  -- The building, searched for likely duplicates as on its own.
  sub := CASE WHEN rk IS NULL THEN NULL ELSE left(rk, 70) || ':b' END;
  r := public.app_pm_property_action('building_save', coalesce(p->'building', '{}'::jsonb) - 'id' - 'expected_version' - 'request_key'
    || jsonb_strip_nulls(jsonb_build_object('request_key', sub, 'confirm_no_manager', p->>'confirm_no_manager')));
  bld := (r->>'id')::uuid;
  -- The building's Ejar details, checked and limited to their fields as on their own form (pm.properties.manage).
  IF jsonb_typeof(p->'ejar') = 'object' AND p->'ejar' <> '{}'::jsonb THEN
    PERFORM public.app_pm_ejar_details_save('building', bld, (p->'ejar') - 'expected_version');
  END IF;

  -- Ownership starts on the agreement's first day when that is earlier than today.
  starts := app_private.pm_date(ag->>'starts_on');
  owned_from := least(app_private.pm_today(), coalesce(starts, app_private.pm_today()));

  FOR u IN SELECT value FROM jsonb_array_elements(coalesce(p->'units', '[]'::jsonb)) LOOP
    i := i + 1;
    IF jsonb_typeof(u) <> 'object' THEN RAISE EXCEPTION 'setup_units: Unit % is not readable', i USING ERRCODE = 'WS422'; END IF;
    sub := CASE WHEN rk IS NULL THEN NULL ELSE left(rk, 70) || ':u' || i END;
    r := public.app_pm_property_action('unit_save', (u - 'id' - 'expected_version' - 'request_key' - 'share' - 'asking_rent')
      || jsonb_strip_nulls(jsonb_build_object('building_id', bld, 'request_key', sub, 'confirm_no_manager', p->>'confirm_no_manager')));
    unit := (r->>'id')::uuid;
    unit_ids := unit_ids || to_jsonb(unit);
    -- The owner's share (pm.ownership.manage): 100% unless the row says otherwise; 0 records none and keeps the unit out
    -- of the agreement; none without an owner.
    IF owner_ IS NOT NULL THEN
      share := coalesce(app_private.pm_num(nullif(btrim(coalesce(u->>'share', '')), '')), 100);
      IF share < 0 OR share > 100 THEN
        RAISE EXCEPTION 'ownership_share: Unit %''s share is 0 to 100 percent', i USING ERRCODE = 'WS422';
      END IF;
    END IF;
    IF owner_ IS NOT NULL AND share > 0 THEN
      ag_units := ag_units || to_jsonb(unit);
      PERFORM public.app_pm_property_action('ownership_add', jsonb_build_object('pm_unit_id', unit, 'party_id', owner_, 'share', share,
        'effective_from', owned_from));
    ELSIF owner_ IS NULL AND nullif(btrim(coalesce(u->>'share', '')), '') IS NOT NULL THEN
      RAISE EXCEPTION 'setup_owner: Choose the owner before the units'' shares' USING ERRCODE = 'WS422';
    END IF;
    -- The asking rent (pm.properties.asking_rent_manage), through its own setter.
    rent := nullif(btrim(coalesce(u->>'asking_rent', '')), '');
    IF rent IS NOT NULL THEN
      SELECT x.version INTO ver FROM public.app_pm_units x WHERE x.id = unit;
      PERFORM public.app_pm_unit_asking_rent_set(jsonb_build_object('id', unit, 'expected_version', ver, 'asking_rent', rent));
    END IF;
    units := units || jsonb_build_array(jsonb_build_object('id', unit, 'label', (SELECT x.label FROM public.app_pm_units x WHERE x.id = unit)));
  END LOOP;

  -- The agreement (pm.agreements.manage) over these units; approved and activated in the same save
  -- only when asked and only for a holder of pm.agreements.approve (both actions check it).
  IF ag IS NOT NULL THEN
    IF owner_ IS NULL THEN RAISE EXCEPTION 'setup_owner: Choose the owner who signs the agreement' USING ERRCODE = 'WS422'; END IF;
    IF jsonb_array_length(ag_units) = 0 THEN RAISE EXCEPTION 'setup_agreement_units: The agreement needs a unit the owner owns' USING ERRCODE = 'WS422'; END IF;
    r := public.app_pm_agreement_action('save', jsonb_strip_nulls(jsonb_build_object('number', ag->>'number', 'starts_on', ag->>'starts_on',
      'ends_on', nullif(ag->>'ends_on', ''), 'notes', ag->>'notes', 'owner_party_id', owner_, 'units', ag_units, 'terms', ag->'terms')));
    ag_id := (r->>'id')::uuid;
    ag_status := 'draft';
    IF coalesce(ag->>'approve', '') = 'true' THEN
      SELECT t.id INTO tid FROM public.app_pm_agreement_terms t WHERE t.agreement_id = ag_id AND t.status = 'draft' ORDER BY t.effective_from LIMIT 1;
      IF tid IS NULL THEN RAISE EXCEPTION 'agreement_no_terms: Write the agreement''s terms first' USING ERRCODE = 'WS422'; END IF;
      PERFORM public.app_pm_agreement_action('terms_approve', jsonb_build_object('id', ag_id, 'terms_id', tid));
      PERFORM public.app_pm_agreement_action('activate', jsonb_build_object('id', ag_id));
      ag_status := 'active';
    END IF;
  END IF;

  result := jsonb_strip_nulls(jsonb_build_object('ok', true, 'building_id', bld, 'owner_party_id', owner_, 'units', units,
    'agreement_id', ag_id, 'agreement_status', ag_status));
  PERFORM app_private.pm_log('building', bld, 'building_set_up', NULL, jsonb_strip_nulls(jsonb_build_object('units', jsonb_array_length(units),
    'owner_party_id', owner_, 'agreement_id', ag_id, 'agreement_status', ag_status)));
  PERFORM app_private.pm_key_keep('building_setup', rk, bld, result);
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.app_pm_building_setup(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_building_setup(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
