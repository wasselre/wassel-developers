-- Property management fixes, part 1, corrections from the parent's post-release reviews (round R9,
-- 2026-11-10; docs/property-management.md "Fixes of November 2026"). Builds on
-- 20261110110000_pm_fixes_intake.sql, applied on the test company and not edited.
--
-- * R9-B-1: an edit or a move is searched too. A building whose number, name, district or city
--   changes, a unit whose building, number or name changes (unit_save), and a unit moved into a
--   building (unit_assign) are searched for what they may repeat, themselves left out, as creation
--   is; going ahead needs a reason, logged as changed_despite_matches.
-- * R9-B-4: the bill guard also checks a cancelled bill opened again and a bill written already
--   paid (paying a posted bill is still not checked again).
-- * R9 release note: posted bills whose repair was cancelled are listed for Finance
--   (app_pm_cancelled_repair_bills, pm.finance.view or pm.finance.manage, money on), so the bill the
--   repair's cancel left behind is corrected with an adjustment.
--
-- Additive and backward compatible: two functions replaced with their earlier behaviour kept apart
-- from the rules above, one new read function. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- R9-B-1: edits and moves are searched
CREATE OR REPLACE FUNCTION public.app_pm_property_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); b public.app_pm_buildings; u public.app_pm_units; o public.app_pm_ownership;
  why text := app_private.pm_text(p->>'reason', 500); target text; until_ date; f uuid;
  ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rk text := nullif(btrim(coalesce(p->>'request_key', '')), '');
  dup text := app_private.pm_text(p->>'duplicate_reason', 500); seen jsonb; matches jsonb := '[]'::jsonb; result jsonb; creating boolean;
  buyer jsonb; client uuid; x public.app_pm_parties; phone_ text; nm text; made boolean := false; repeated boolean := false;
  since date; ended integer := 0; bld uuid; mgr uuid; old_b public.app_pm_buildings; old_u public.app_pm_units; facts jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'building_save' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    seen := app_private.pm_key_seen(p_action, rk);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    creating := app_private.lz_uuid(p->>'id') IS NULL;
    IF NOT creating THEN
      SELECT * INTO old_b FROM public.app_pm_buildings z WHERE z.id = app_private.lz_uuid(p->>'id') AND z.workspace_id = ws;
    END IF;
    -- A new building, or one whose number, name, district or city changes, is searched for what it
    -- may repeat (itself left out). Two people at once: the second one meets the first.
    IF creating OR (old_b.id IS NOT NULL AND (
         app_private.pm_norm_code(old_b.building_number) IS DISTINCT FROM app_private.pm_norm_code(p->>'building_number')
      OR app_private.pm_norm(old_b.name_ar) IS DISTINCT FROM app_private.pm_norm(p->>'name_ar')
      OR app_private.pm_norm(old_b.name_en) IS DISTINCT FROM app_private.pm_norm(p->>'name_en')
      OR app_private.pm_norm(old_b.district) IS DISTINCT FROM app_private.pm_norm(p->>'district')
      OR app_private.pm_norm(old_b.city) IS DISTINCT FROM app_private.pm_norm(p->>'city'))) THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0));
      matches := app_private.pm_building_matches(p);
      IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
        RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
      END IF;
    END IF;
    IF app_private.lz_uuid(p->>'manager_user_id') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'manager_user_id')) THEN
      RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    b := app_private.pm_building_save(p);
    IF jsonb_array_length(matches) > 0 THEN
      PERFORM app_private.pm_log('building', b.id, CASE WHEN creating THEN 'created_despite_matches' ELSE 'changed_despite_matches' END, NULL,
        jsonb_build_object('matches', jsonb_array_length(matches),
        'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id')), dup);
    END IF;
    -- Taking a building's manager away leaves its units with no manager of their own with nobody
    -- in charge: as for a unit, only once the person has seen who will see them.
    IF NOT creating AND old_b.manager_user_id IS NOT NULL AND b.manager_user_id IS NULL
       AND EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.building_id = b.id AND z.status = 'active' AND z.manager_user_id IS NULL) THEN
      IF coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
        RAISE EXCEPTION 'unit_no_manager: Its units would have nobody in charge; choose a manager, or confirm who will see them' USING ERRCODE = 'WS409';
      END IF;
      PERFORM app_private.pm_log('building', b.id, 'no_manager_confirmed', NULL, jsonb_build_object('units',
        (SELECT count(*) FROM public.app_pm_units z WHERE z.building_id = b.id AND z.status = 'active' AND z.manager_user_id IS NULL)));
    END IF;
    result := jsonb_build_object('ok', true, 'id', b.id, 'version', b.version);
    PERFORM app_private.pm_key_keep(p_action, rk, b.id, result);
    RETURN result;

  ELSIF p_action = 'building_archive' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF b.id IS NULL THEN RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.building_id = b.id AND z.status = 'active') THEN
      RAISE EXCEPTION 'building_in_use: Move or archive its units first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_buildings SET status = 'archived', version = version + 1, updated_by = actor, updated_at = now() WHERE id = b.id;
    PERFORM app_private.pm_log('building', b.id, 'building_archived', NULL, '{}', why);
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'unit_save' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    seen := app_private.pm_key_seen(p_action, rk);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    creating := app_private.lz_uuid(p->>'id') IS NULL;
    IF NOT creating THEN SELECT * INTO old_u FROM public.app_pm_units z WHERE z.id = app_private.lz_uuid(p->>'id') AND z.workspace_id = ws; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0));
    -- The unit's own checks first (name, facts, building, manager); a refusal below undoes the save.
    IF app_private.lz_uuid(p->>'manager_user_id') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'manager_user_id')) THEN
      RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    u := app_private.pm_unit_save(p);
    -- A new unit in no inventory, or any unit whose building, number or name changes, is searched
    -- by what it shows (its own facts or the developer's) for what it may repeat.
    IF (creating AND u.inventory_unit_id IS NULL) OR (NOT creating AND (u.building_id IS DISTINCT FROM old_u.building_id
        OR app_private.pm_norm_code(u.unit_number) IS DISTINCT FROM app_private.pm_norm_code(old_u.unit_number)
        OR app_private.pm_norm(u.label) IS DISTINCT FROM app_private.pm_norm(old_u.label))) THEN
      facts := app_private.pm_unit_facts(u);
      matches := app_private.pm_unit_matches(jsonb_build_object('id', u.id, 'building_id', u.building_id, 'label', facts->>'label', 'unit_number', facts->>'unit_number'));
      IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
        RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
      END IF;
      IF jsonb_array_length(matches) > 0 THEN
        PERFORM app_private.pm_log('unit', u.id, CASE WHEN creating THEN 'created_despite_matches' ELSE 'changed_despite_matches' END, u.id,
          jsonb_build_object('matches', jsonb_array_length(matches),
          'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id')), dup);
      END IF;
    END IF;
    -- Nobody in charge: only people who see every unit will see this one. Saved only once the
    -- person has seen who those are and confirmed it.
    IF app_private.pm_unit_manager(u.id) IS NULL THEN
      IF coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
        RAISE EXCEPTION 'unit_no_manager: Choose a manager or a building with one, or confirm who will see this unit' USING ERRCODE = 'WS409';
      END IF;
      PERFORM app_private.pm_log('unit', u.id, 'no_manager_confirmed', u.id,
        jsonb_build_object('viewers', jsonb_array_length(app_private.pm_all_unit_viewers()->'people'), 'everyone', app_private.pm_all_unit_viewers()->'everyone'));
    END IF;
    result := jsonb_build_object('ok', true, 'id', u.id, 'version', u.version);
    PERFORM app_private.pm_key_keep(p_action, rk, u.id, result);
    RETURN result;
  END IF;

  -- Everything below acts on one unit the caller sees.
  SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(coalesce(p->>'pm_unit_id', p->>'id')) AND workspace_id = ws;
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
    PERFORM app_private.pm_require('pm.properties.view');
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  PERFORM app_private.pm_lock_unit(u.id);

  IF p_action = 'unit_archive' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF u.lease_state IN ('pending', 'active') THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_units SET status = 'archived', marketing = CASE WHEN marketing IN ('approved', 'published', 'paused') THEN 'withdrawn' ELSE marketing END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'unit_archived', u.id, '{}', why);

  ELSIF p_action = 'state_set' THEN
    -- A correction by hand: always with a reason. The normal path is the step that
    -- changes the state on its own (move-in, move-out, an inspection).
    PERFORM app_private.pm_require('pm.states.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    target := p->>'field';
    IF coalesce(target, '') NOT IN ('occupancy', 'readiness', 'keys_with') THEN RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_state_change(u.id, target, p->>'value', why);

  ELSIF p_action = 'marketing_set' THEN
    PERFORM app_private.pm_require('pm.marketing.approve');
    target := p->>'value';
    IF coalesce(target, '') NOT IN ('approved', 'published', 'paused', 'withdrawn') THEN RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422'; END IF;
    IF target = 'paused' AND u.marketing <> 'published' THEN RAISE EXCEPTION 'marketing_state: Only a published unit can be paused' USING ERRCODE = 'WS409'; END IF;
    IF target = 'withdrawn' AND u.marketing = 'not_authorised' THEN RAISE EXCEPTION 'marketing_state: This unit is not on the market' USING ERRCODE = 'WS409'; END IF;
    IF target IN ('paused', 'withdrawn') AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_state_change(u.id, 'marketing', target, why);

  ELSIF p_action = 'ownership_add' THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
    o := app_private.pm_ownership_add(p || jsonb_build_object('pm_unit_id', u.id));
    RETURN jsonb_build_object('ok', true, 'id', o.id);

  ELSIF p_action = 'unit_assign' THEN
    -- Who is in charge of a unit, and its building, changed after it was added (a unit saved
    -- with nobody in charge, or imported). The same confirmation as when saving it.
    PERFORM app_private.pm_require('pm.properties.manage');
    bld := CASE WHEN p ? 'building_id' THEN app_private.lz_uuid(p->>'building_id') ELSE u.building_id END;
    mgr := CASE WHEN p ? 'manager_user_id' THEN app_private.lz_uuid(p->>'manager_user_id') ELSE u.manager_user_id END;
    IF bld IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_buildings z WHERE z.id = bld AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
    END IF;
    IF mgr IS NOT NULL AND NOT app_private.pm_is_staff(mgr) THEN
      RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    IF bld IS NOT DISTINCT FROM u.building_id AND mgr IS NOT DISTINCT FROM u.manager_user_id THEN RETURN jsonb_build_object('ok', true, 'repeated', true); END IF;
    -- Moved into a building: what it may repeat there, as when it was added.
    IF bld IS NOT NULL AND bld IS DISTINCT FROM u.building_id THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0));
      facts := app_private.pm_unit_facts(u);
      matches := app_private.pm_unit_matches(jsonb_build_object('id', u.id, 'building_id', bld, 'label', facts->>'label', 'unit_number', facts->>'unit_number'));
      IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
        RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
      END IF;
      IF jsonb_array_length(matches) > 0 THEN
        PERFORM app_private.pm_log('unit', u.id, 'changed_despite_matches', u.id, jsonb_build_object('matches', jsonb_array_length(matches),
          'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id'), 'building_id', bld), dup);
      END IF;
    END IF;
    UPDATE public.app_pm_units SET building_id = bld, manager_user_id = mgr, version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'unit_assigned', u.id, jsonb_build_object('building_id', bld, 'manager', mgr,
      'from_building_id', u.building_id, 'from_manager', u.manager_user_id));
    IF app_private.pm_unit_manager(u.id) IS NULL THEN
      IF coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
        RAISE EXCEPTION 'unit_no_manager: Choose a manager or a building with one, or confirm who will see this unit' USING ERRCODE = 'WS409';
      END IF;
      PERFORM app_private.pm_log('unit', u.id, 'no_manager_confirmed', u.id, jsonb_build_object('viewers', jsonb_array_length(app_private.pm_all_unit_viewers()->'people')));
    END IF;

  ELSIF p_action = 'buyer_owner_add' THEN
    -- The buyer on the unit's sold reservation becomes its owner: their person record linked to
    -- the Sales client (found by the link, or made), and their share, once. A person already on
    -- file with the buyer's phone is linked only when the user says it is the buyer
    -- (phone_match "same"); "different" makes the buyer's record without that phone.
    PERFORM app_private.pm_require('pm.ownership.manage');
    seen := app_private.pm_key_seen(p_action, rk);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    buyer := app_private.pm_sold_buyer(u.inventory_unit_id);
    IF buyer IS NULL THEN RAISE EXCEPTION 'buyer_not_found: No sold reservation in Sales names a buyer for this unit' USING ERRCODE = 'WS404'; END IF;
    client := (buyer->>'client_id')::uuid;
    IF NOT app_private.sales_client_scope(client, 'clients.view') THEN RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403'; END IF;
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = client AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1 FOR UPDATE;
    IF x.id IS NULL THEN
      PERFORM app_private.pm_require('pm.parties.manage');
      phone_ := app_private.pm_phone_of(buyer->>'phone');
      IF phone_ IS NOT NULL THEN
        SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_ FOR UPDATE;
        IF x.id IS NOT NULL THEN
          IF coalesce(p->>'phone_match', '') NOT IN ('same', 'different') THEN
            RAISE EXCEPTION 'buyer_phone_on_file: % has this phone; say whether that is the buyer',
              CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) ELSE 'Someone in People' END USING ERRCODE = 'WS409';
          END IF;
          IF p->>'phone_match' = 'same' AND x.client_id IS NOT NULL THEN
            RAISE EXCEPTION 'buyer_phone_linked: % has this phone and is linked to another Sales client',
              CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) ELSE 'Someone in People' END USING ERRCODE = 'WS409';
          END IF;
          -- Not the buyer: the buyer's record is made without the phone the other person holds.
          IF p->>'phone_match' = 'different' THEN x := NULL; phone_ := NULL; END IF;
        END IF;
      END IF;
      IF x.id IS NULL THEN
        nm := app_private.pm_text(buyer->>'name', 160);
        x := app_private.pm_party_save(jsonb_build_object(
          'name_ar', CASE WHEN nm ~ '[؀-ۿ]' THEN nm END, 'name_en', CASE WHEN nm !~ '[؀-ۿ]' THEN nm END, 'phone', phone_));
        made := true;
      END IF;
      UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_by = actor, updated_at = now() WHERE id = x.id RETURNING * INTO x;
      PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', client, 'from', 'sold_unit', 'pm_unit_id', u.id,
        'phone_match', p->>'phone_match'));
    END IF;
    SELECT * INTO o FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id = x.id
       AND (z.effective_to IS NULL OR z.effective_to >= app_private.pm_today()) ORDER BY z.effective_from DESC LIMIT 1;
    IF o.id IS NOT NULL THEN
      repeated := true;
    ELSE
      since := coalesce(app_private.pm_date(p->>'effective_from'), app_private.pm_date(buyer->>'sold_on'), app_private.pm_today());
      IF since > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
      -- A resale, or the developer still recorded as owner: the owners before the buyer end the
      -- day before the buyer's share starts, when the user asks for it (end_current).
      IF coalesce(p->>'end_current', '') = 'true' THEN
        IF EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id <> x.id AND z.effective_from >= since) THEN
          RAISE EXCEPTION 'ownership_after_sale: An owner is recorded from the sale date or later; end that ownership first' USING ERRCODE = 'WS409';
        END IF;
        IF EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id <> x.id AND z.effective_to IS NOT NULL AND z.effective_to >= since) THEN
          RAISE EXCEPTION 'ownership_ends_after_sale: An owner''s recorded end falls after the sale date; correct that ownership first' USING ERRCODE = 'WS409';
        END IF;
        FOR o IN SELECT * FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id <> x.id
            AND z.effective_to IS NULL ORDER BY z.effective_from FOR UPDATE LOOP
          UPDATE public.app_pm_ownership SET effective_to = since - 1, ended_by = actor, ended_at = now(),
            end_reason = 'Sold: the buyer in Sales owns it from ' || since::text WHERE id = o.id;
          PERFORM app_private.pm_log('ownership', o.id, 'ownership_ended', u.id, jsonb_build_object('party_id', o.party_id, 'to', since - 1, 'for', 'sold_to_buyer'),
            'Sold: the buyer in Sales owns it from ' || since::text);
          ended := ended + 1;
        END LOOP;
      END IF;
      o := app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', u.id, 'party_id', x.id, 'share', coalesce(nullif(p->>'share', ''), '100'),
        'effective_from', since::text, 'note', 'Buyer on the sold reservation in Sales'));
      PERFORM app_private.pm_log('unit', u.id, 'buyer_owner_added', u.id, jsonb_build_object('party_id', x.id, 'client_id', client,
        'reservation_id', buyer->>'reservation_id', 'share', o.share, 'from', since, 'party_created', made, 'owners_ended', ended));
    END IF;
    result := jsonb_build_object('ok', true, 'party_id', x.id, 'ownership_id', o.id, 'party_created', made, 'repeated', repeated, 'owners_ended', ended);
    PERFORM app_private.pm_key_keep(p_action, rk, o.id, result);
    RETURN result;

  ELSIF p_action = 'ownership_end' THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
    SELECT * INTO o FROM public.app_pm_ownership WHERE id = app_private.lz_uuid(p->>'ownership_id') AND pm_unit_id = u.id FOR UPDATE;
    IF o.id IS NULL THEN RAISE EXCEPTION 'ownership_not_found: This ownership is not available' USING ERRCODE = 'WS404'; END IF;
    IF o.effective_to IS NOT NULL AND o.effective_to < app_private.pm_today() THEN RAISE EXCEPTION 'ownership_ended: This ownership has already ended' USING ERRCODE = 'WS409'; END IF;
    until_ := coalesce(app_private.pm_date(p->>'effective_to'), app_private.pm_today());
    IF until_ < o.effective_from THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_ownership SET effective_to = until_, ended_by = actor, ended_at = now(), end_reason = why WHERE id = o.id;
    PERFORM app_private.pm_log('ownership', o.id, 'ownership_ended', u.id, jsonb_build_object('party_id', o.party_id, 'to', until_), why);

  ELSIF p_action = 'file_link' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    f := app_private.lz_uuid(p->>'file_id');
    IF f IS NULL OR NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = f) THEN RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, added_by)
    VALUES (ws, 'unit', u.id, f, CASE WHEN p->>'kind' IN ('document', 'photo', 'contract') THEN p->>'kind' ELSE 'document' END, actor)
    ON CONFLICT DO NOTHING;
    PERFORM app_private.pm_log('unit', u.id, 'file_linked', u.id, jsonb_build_object('file_id', f));

  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- R9-B-4: every way a bill opens is checked
CREATE OR REPLACE FUNCTION app_private.pm_bill_request_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE approved numeric; billed numeric;
BEGIN
  IF NEW.request_id IS NULL OR NEW.status = 'cancelled' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_requests q WHERE q.id = NEW.request_id AND q.status = 'cancelled')
     AND (TG_OP = 'INSERT' OR (OLD.status = 'draft' AND NEW.status = 'posted') OR OLD.status = 'cancelled') THEN
    RAISE EXCEPTION 'request_state: This repair is cancelled' USING ERRCODE = 'WS409';
  END IF;
  -- Posting a draft checks again, against the quote approved then.
  -- Posting a draft, or opening a cancelled bill again, checks again; paying a posted bill does not.
  IF TG_OP = 'UPDATE' AND NEW.amount = OLD.amount AND NEW.request_id IS NOT DISTINCT FROM OLD.request_id
     AND NOT (OLD.status = 'draft' AND NEW.status = 'posted') AND OLD.status <> 'cancelled' THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-repair-bills:' || NEW.request_id::text, 0));
  IF NEW.status IN ('draft', 'posted') AND EXISTS (SELECT 1 FROM public.app_pm_bills b WHERE b.request_id = NEW.request_id
      AND b.status IN ('draft', 'posted') AND b.id <> NEW.id) THEN
    RAISE EXCEPTION 'bill_open_exists: This repair already has a bill that is not paid; finish or cancel it first' USING ERRCODE = 'WS409';
  END IF;
  SELECT q.amount INTO approved FROM public.app_pm_quotes q WHERE q.request_id = NEW.request_id AND q.status = 'approved';
  IF approved IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
  SELECT coalesce(sum(b.amount), 0) INTO billed FROM public.app_pm_bills b
   WHERE b.request_id = NEW.request_id AND b.status <> 'cancelled' AND b.id <> NEW.id;
  IF billed + NEW.amount > approved THEN
    RAISE EXCEPTION 'bill_over_approved: Bills on this repair would come to %, more than the approved %', billed + NEW.amount, approved USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;

-- Posted bills Finance still owes on a repair that was cancelled: the cancel left them to Finance,
-- who corrects them with an adjustment.
CREATE FUNCTION public.app_pm_cancelled_repair_bills() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT (app_private.pm_holds('pm.finance.view') OR app_private.pm_holds('pm.finance.manage')) THEN
    PERFORM app_private.pm_require('pm.finance.view');
  END IF;
  PERFORM app_private.pm_money_on();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'amount', b.amount, 'paid', b.paid, 'bill_date', b.bill_date,
      'description', b.description, 'supplier', (SELECT app_private.pm_party_name(s) FROM public.app_pm_parties s WHERE s.id = b.supplier_party_id),
      'request_id', r.id, 'title', r.title, 'cancel_reason', r.cancel_reason, 'cancelled_at', r.updated_at,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))
      ORDER BY r.updated_at DESC, b.id)
    FROM public.app_pm_bills b JOIN public.app_pm_requests r ON r.id = b.request_id
   WHERE b.workspace_id = app_private.pm_ws() AND b.status = 'posted' AND r.status = 'cancelled'), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.app_pm_cancelled_repair_bills() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_cancelled_repair_bills() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
