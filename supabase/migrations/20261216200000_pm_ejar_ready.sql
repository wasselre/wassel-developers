-- Ejar-ready in one task (study job 12, coordinator decision 14 Dec 2026; plan pm-lease-ejar-ready-plan.md).
-- * New key pm.ejar.readiness «تجهيز العقود لإيجار»: see what a lease still needs for Ejar and fix it from the lease. Seeded to
--   every role that holds pm.ejar.record (whoever types the Ejar number), so those people see what is missing. The two
--   readiness reads accept it as well as pm.ejar.send; the readiness rules themselves are unchanged.
-- * app_pm_ejar_ready_save(p): one transaction for the details a lease still needs: its building's and unit's Ejar fields, the
--   unit's owners, owners' IBANs, and people's identity type and number, birth date or CR date. Each part goes through the
--   existing action with that action's own key; the save only accepts records that belong to this lease (its unit, that
--   unit's building, its tenants and the unit's owners). All or nothing; a request key makes a retry change nothing.
-- * One history for the Ejar number: an Ejar step confirmed with the contract number now also writes the lease's
--   «ejar_number_typed» history line, as the lease page does.
-- Additive: one key, two replaced read wrappers (same signature), two new functions, one trigger. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.ejar.readiness', 'property', false, false, 'See what a lease still needs for Ejar and fill it in from the lease', 'معرفة ما ينقص العقد لإيجار واستكماله من العقد', 35)
ON CONFLICT (key) DO NOTHING;

-- Whoever types the Ejar number today also sees what Ejar needs; no other role changes.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'pm.ejar.readiness', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE rp.permission_key = 'pm.ejar.record'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE OR REPLACE FUNCTION app_private.pm_ejar_readiness_require() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.pm_holds('pm.ejar.readiness') THEN PERFORM app_private.pm_require('pm.ejar.send'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_ejar_readiness(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases;
BEGIN
  PERFORM app_private.pm_ejar_readiness_require();
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.pm_ejar_readiness(l);
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_ejar_readiness_list(p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_ejar_readiness_require();
  RETURN (SELECT coalesce(jsonb_agg(r ORDER BY (r->>'errors')::int DESC, (r->>'warnings')::int DESC), '[]'::jsonb)
    FROM (SELECT app_private.pm_ejar_readiness(l) - 'items' || jsonb_build_object('number', l.number) AS r
            FROM public.app_pm_leases l
           WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('draft', 'approved')
             AND l.ejar_contract_id IS NULL AND l.ejar_number IS NULL AND app_private.pm_lease_visible(l)
           ORDER BY l.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) s);
END $$;

-- The workspace's active staff who hold every one of these keys (any scope), for naming who can complete a part; the
-- caller left out. Identity parts (an IBAN, an identity on file, a date of birth) need pm.parties.manage as well.
CREATE OR REPLACE FUNCTION app_private.pm_key_holders(p_keys text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT jsonb_agg(app_private.pm_user_name(x.id) ORDER BY x.name, x.id) FROM (
    SELECT u.id, coalesce(nullif(u.name_ar, ''), u.name_en) AS name FROM public.users u
     WHERE u.is_active AND u.id IS DISTINCT FROM app_private.pm_actor()
       AND EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = app_private.pm_ws() AND m.user_id = u.id AND m.status = 'active')
       AND app_private.pm_is_staff(u.id)
       AND NOT EXISTS (SELECT 1 FROM unnest(p_keys) k WHERE app_private.user_scope(app_private.pm_ws(), u.id, k) = 'none')
     ORDER BY 2, 1 LIMIT 5) x), '[]'::jsonb);
END $$;

-- What the one task needs: the lease's readiness, which unit, building and people it involves, and which parts the caller
-- may fill in (each by that part's own key). Names only; identity numbers and IBANs are read through the existing details read.
CREATE OR REPLACE FUNCTION public.app_pm_ejar_ready(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; u public.app_pm_units; on_day date;
BEGIN
  PERFORM app_private.pm_ejar_readiness_require();
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id;
  on_day := greatest(coalesce((SELECT v.starts_on FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id),
    (SELECT v.starts_on FROM public.app_pm_lease_versions v WHERE v.lease_id = l.id AND v.status NOT IN ('rejected', 'superseded')
      ORDER BY v.version_no DESC LIMIT 1), app_private.pm_today()), app_private.pm_today());
  RETURN jsonb_build_object(
    'readiness', app_private.pm_ejar_readiness(l),
    'lease', jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'ejar_number', l.ejar_number),
    'unit', jsonb_build_object('id', u.id, 'label', u.label, 'building_id', u.building_id),
    -- A person the caller may not see keeps their place without their name (visible false).
    'owners', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) END,
      'kind', x.kind, 'visible', app_private.pm_party_visible(x)) ORDER BY o.share DESC)
       FROM public.app_pm_ownership o JOIN public.app_pm_parties x ON x.id = o.party_id
      WHERE o.pm_unit_id = u.id AND o.effective_from <= on_day AND (o.effective_to IS NULL OR o.effective_to >= on_day)), '[]'::jsonb),
    'tenants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) END,
      'kind', x.kind, 'role', lp.role, 'visible', app_private.pm_party_visible(x)))
       FROM public.app_pm_lease_parties lp JOIN public.app_pm_parties x ON x.id = lp.party_id WHERE lp.lease_id = l.id), '[]'::jsonb),
    'can', jsonb_build_object('properties', app_private.pm_holds('pm.properties.manage'), 'parties', app_private.pm_holds('pm.parties.manage'),
      'identity', app_private.pm_holds('pm.parties.identity'), 'ownership', app_private.pm_holds('pm.ownership.manage'),
      'office', app_private.pm_holds('pm.ejar.office'), 'record', app_private.pm_holds('pm.ejar.record')),
    -- Who can complete a part this person cannot (coordinator decision BW-1 (B), 14 Dec): the workspace's active staff
    -- holding that part's key, the caller left out, at most five each.
    'holders', jsonb_build_object('properties', app_private.pm_key_holders(ARRAY['pm.properties.manage']),
      'parties', app_private.pm_key_holders(ARRAY['pm.parties.manage']),
      'identity', app_private.pm_key_holders(ARRAY['pm.parties.manage', 'pm.parties.identity'])));
END $$;

-- The details a lease still needs for Ejar, saved together.
-- {lease_id, request_key,
--  building: {id, expected_version, <Ejar building fields>}, unit: {id, expected_version, ejar_unit_type, ejar_unit_usage, rooms},
--  owners: [{party_id, share, effective_from}], ibans: [{party_id, iban_number, alias_name, bank_name}],
--  parties: [{id, expected_version, id_type, id_number, birth_date, birth_date_type, org_registration_date}]}
CREATE OR REPLACE FUNCTION public.app_pm_ejar_ready_save(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  rk text := nullif(btrim(coalesce(p->>'request_key', '')), ''); seen jsonb; l public.app_pm_leases; u public.app_pm_units;
  x jsonb; pa public.app_pm_parties; ver numeric; ids uuid[]; pid uuid; details jsonb; parts text[] := '{}'; result jsonb; on_day date;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_ejar_readiness_require();
  IF rk IS NOT NULL AND char_length(rk) NOT BETWEEN 8 AND 80 THEN RAISE EXCEPTION 'request_key: A request key is 8 to 80 characters' USING ERRCODE = 'WS422'; END IF;
  seen := app_private.pm_key_seen('ejar_ready', rk);
  IF seen IS NOT NULL THEN RETURN seen; END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  IF l.status IN ('ended', 'terminated', 'cancelled') THEN RAISE EXCEPTION 'lease_state: This lease is closed' USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id;

  -- The unit's building.
  IF jsonb_typeof(p->'building') = 'object' THEN
    IF u.building_id IS NULL OR app_private.lz_uuid(p->'building'->>'id') IS DISTINCT FROM u.building_id THEN
      RAISE EXCEPTION 'ejar_ready_record: The building is not this lease''s' USING ERRCODE = 'WS422';
    END IF;
    PERFORM public.app_pm_ejar_details_save('building', u.building_id, (p->'building') - 'id');
    parts := array_append(parts, 'building');
  END IF;

  -- The unit.
  IF jsonb_typeof(p->'unit') = 'object' THEN
    IF app_private.lz_uuid(p->'unit'->>'id') IS DISTINCT FROM u.id THEN
      RAISE EXCEPTION 'ejar_ready_record: The unit is not this lease''s' USING ERRCODE = 'WS422';
    END IF;
    PERFORM public.app_pm_ejar_details_save('unit', u.id, (p->'unit') - 'id');
    parts := array_append(parts, 'unit');
  END IF;

  -- The unit's owners (pm.ownership.manage, through the unit's own action).
  FOR x IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'owners') = 'array' THEN p->'owners' ELSE '[]'::jsonb END) LOOP
    PERFORM public.app_pm_property_action('ownership_add', jsonb_build_object('id', u.id, 'pm_unit_id', u.id, 'party_id', x->>'party_id',
      'share', coalesce(nullif(x->>'share', ''), '100'), 'effective_from', coalesce(nullif(x->>'effective_from', ''), app_private.pm_today()::text)));
    IF NOT ('owners' = ANY (parts)) THEN parts := array_append(parts, 'owners'); END IF;
  END LOOP;

  -- The day Ejar counts owners on, as readiness does: the start, or today when the start has passed.
  on_day := greatest(coalesce((SELECT v.starts_on FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id),
    (SELECT v.starts_on FROM public.app_pm_lease_versions v WHERE v.lease_id = l.id AND v.status NOT IN ('rejected', 'superseded')
      ORDER BY v.version_no DESC LIMIT 1), app_private.pm_today()), app_private.pm_today());
  -- The people this lease involves: its tenants and the unit's owners on the day Ejar counts from (as readiness does).
  SELECT array_agg(DISTINCT q.party_id) INTO ids FROM (
    SELECT lp.party_id FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id
    UNION SELECT o.party_id FROM public.app_pm_ownership o
     WHERE o.pm_unit_id = u.id AND o.effective_from <= on_day AND (o.effective_to IS NULL OR o.effective_to >= on_day)) q;

  -- Owners' IBANs.
  FOR x IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'ibans') = 'array' THEN p->'ibans' ELSE '[]'::jsonb END) LOOP
    pid := app_private.lz_uuid(x->>'party_id');
    IF pid IS NULL OR NOT (pid = ANY (coalesce(ids, '{}'))) THEN RAISE EXCEPTION 'ejar_ready_record: This person is not on this lease' USING ERRCODE = 'WS422'; END IF;
    PERFORM public.app_pm_ejar_iban_action('add', x);
    IF NOT ('ibans' = ANY (parts)) THEN parts := array_append(parts, 'ibans'); END IF;
  END LOOP;

  -- People: identity type and number through the person's own save, then birth or CR date.
  FOR x IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'parties') = 'array' THEN p->'parties' ELSE '[]'::jsonb END) LOOP
    pid := app_private.lz_uuid(x->>'id');
    IF pid IS NULL OR NOT (pid = ANY (coalesce(ids, '{}'))) THEN RAISE EXCEPTION 'ejar_ready_record: This person is not on this lease' USING ERRCODE = 'WS422'; END IF;
    SELECT * INTO pa FROM public.app_pm_parties WHERE id = pid AND workspace_id = ws FOR UPDATE;
    IF pa.id IS NULL OR NOT app_private.pm_party_visible(pa) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
    ver := app_private.pm_num(x->>'expected_version');
    IF ver IS NOT NULL AND ver <> pa.version THEN RAISE EXCEPTION 'stale_version: Someone changed this in the meantime; reopen it' USING ERRCODE = 'WS409'; END IF;
    IF x ? 'id_type' OR x ? 'id_number' THEN
      PERFORM app_private.pm_require('pm.parties.manage');
      -- An identity already on file is changed only by whoever may see it (the person's save would keep it silently).
      IF pa.id_number IS NOT NULL THEN PERFORM app_private.pm_require('pm.parties.identity'); END IF;
      IF pa.ejar_verified_at IS NOT NULL THEN RAISE EXCEPTION 'ejar_verified: Ejar has verified this person; their identity cannot change here' USING ERRCODE = 'WS409'; END IF;
      PERFORM public.app_pm_party_action('save', jsonb_build_object('id', pa.id, 'expected_version', pa.version, 'kind', pa.kind,
        'name_ar', pa.name_ar, 'name_en', pa.name_en, 'phone', pa.phone, 'email', pa.email, 'is_contractor', pa.is_contractor,
        'trade', pa.trade, 'notes', pa.notes,
        'id_type', CASE WHEN x ? 'id_type' THEN x->>'id_type' ELSE pa.id_type END,
        'id_number', CASE WHEN x ? 'id_number' THEN x->>'id_number' ELSE pa.id_number END));
    END IF;
    details := x - 'id' - 'expected_version' - 'id_type' - 'id_number';
    IF details <> '{}'::jsonb THEN PERFORM public.app_pm_ejar_details_save('party', pa.id, details); END IF;
    IF NOT ('parties' = ANY (parts)) THEN parts := array_append(parts, 'parties'); END IF;
  END LOOP;

  IF cardinality(parts) = 0 THEN RAISE EXCEPTION 'ejar_ready_empty: Nothing to save' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.pm_log('lease', l.id, 'ejar_ready_saved', l.pm_unit_id, jsonb_build_object('parts', to_jsonb(parts)));
  SELECT * INTO l FROM public.app_pm_leases WHERE id = l.id;
  result := app_private.pm_ejar_readiness(l);
  PERFORM app_private.pm_key_keep('ejar_ready', rk, l.id, result);
  RETURN result;
END $$;

-- One history for the Ejar number: a confirmed Ejar contract step writes the lease's line as the lease page does.
CREATE OR REPLACE FUNCTION app_private.pm_ejar_event_number_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_ejar_operations; l public.app_pm_leases;
BEGIN
  IF NEW.to_state <> 'confirmed' OR NEW.from_state IS NOT DISTINCT FROM 'confirmed' THEN RETURN NULL; END IF;
  SELECT * INTO o FROM public.app_pm_ejar_operations WHERE id = NEW.operation_id;
  IF o.operation <> 'register_contract' OR o.external_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = o.lease_id;
  IF l.id IS NULL OR upper(coalesce(l.ejar_number, '')) <> upper(o.external_id) THEN RETURN NULL; END IF;
  -- Typed on the lease page first (which wrote its own line): the step confirms the same number, so no second line.
  IF upper(coalesce((SELECT g.details->>'ejar_number' FROM public.app_pm_log g WHERE g.entity = 'lease' AND g.entity_id = l.id
      AND g.action = 'ejar_number_typed' ORDER BY g.at DESC, g.id DESC LIMIT 1), '')) = upper(o.external_id) THEN RETURN NULL; END IF;
  PERFORM app_private.pm_log('lease', l.id, 'ejar_number_typed', l.pm_unit_id,
    jsonb_build_object('ejar_number', o.external_id, 'via', 'ejar_step', 'operation_id', o.id));
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS app_pm_ejar_events_number_log ON public.app_pm_ejar_events;
CREATE TRIGGER app_pm_ejar_events_number_log AFTER INSERT ON public.app_pm_ejar_events
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_ejar_event_number_log();

REVOKE ALL ON FUNCTION app_private.pm_ejar_readiness_require(), app_private.pm_ejar_event_number_log(), app_private.pm_key_holders(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_ejar_readiness(uuid), public.app_pm_ejar_readiness_list(integer), public.app_pm_ejar_ready(uuid),
  public.app_pm_ejar_ready_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_readiness(uuid), public.app_pm_ejar_readiness_list(integer), public.app_pm_ejar_ready(uuid),
  public.app_pm_ejar_ready_save(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
