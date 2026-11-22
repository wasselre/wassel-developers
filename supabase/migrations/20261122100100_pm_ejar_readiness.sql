-- Property management: is a lease ready to go to Ejar? (phase 3; docs/ejar-connector.md)
--
-- One function lists everything a lease still needs before the connector can send it,
-- following Ejar's journey (UAT documents v2.25): the office's link, the property and its
-- title deed, the unit, the owner (Ejar's lessor) and their IBAN, the tenants, and the lease
-- itself. Each item names its area, a stable code the screen words in Arabic and English,
-- whether it blocks (error) or only warns, and the record to open to fix it. It never
-- returns identity numbers, dates of birth or IBANs, only that something is missing.
--
-- It also works out what the connector will send that we derive: the contract type
-- (commercial when the unit's Ejar use is commercial) and Ejar's billing type from the
-- lease's payment cycle. Read-only and additive; nothing changes for existing screens.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- One readiness item.
CREATE FUNCTION app_private.pm_ejar_item(p_area text, p_code text, p_level text, p_entity text DEFAULT NULL, p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('area', p_area, 'code', p_code, 'level', p_level, 'entity', p_entity, 'entity_id', p_id) $$;

-- Our ID types in Ejar's words (UAT-25); NULL when Ejar has no match.
CREATE FUNCTION app_private.pm_ejar_id_type(p_type text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_type WHEN 'national_id' THEN 'national_id' WHEN 'iqama' THEN 'resident_id' WHEN 'passport' THEN 'passport'
    WHEN 'commercial_registration' THEN 'organization' END $$;

-- What one person still needs to be a party on Ejar.
CREATE FUNCTION app_private.pm_ejar_party_items(p public.app_pm_parties, p_area text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE acc jsonb := '[]'::jsonb; t text := app_private.pm_ejar_id_type(p.id_type);
BEGIN
  IF p.id_number IS NULL THEN
    acc := acc || app_private.pm_ejar_item(p_area, 'party_id_missing', 'error', 'party', p.id);
  ELSIF t IS NULL THEN
    acc := acc || app_private.pm_ejar_item(p_area, 'party_id_type_unsupported', 'error', 'party', p.id);
  ELSIF t = 'organization' THEN
    -- Ejar finds an organisation by CR and its registration date (UAT-26).
    IF p.org_registration_date IS NULL THEN acc := acc || app_private.pm_ejar_item(p_area, 'org_registration_date_missing', 'error', 'party', p.id); END IF;
  ELSIF p.birth_date IS NULL THEN
    -- Not marked required in UAT-25, but Ejar verifies identity with it: a warning until NHC confirms.
    acc := acc || app_private.pm_ejar_item(p_area, 'birth_date_missing', 'warning', 'party', p.id);
  END IF;
  IF p.status <> 'active' THEN acc := acc || app_private.pm_ejar_item(p_area, 'party_archived', 'error', 'party', p.id); END IF;
  RETURN acc;
END $$;

CREATE FUNCTION app_private.pm_ejar_readiness(l public.app_pm_leases) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE items jsonb := '[]'::jsonb; o public.app_pm_ejar_office; v public.app_pm_lease_versions; u public.app_pm_units;
  b public.app_pm_buildings; p public.app_pm_parties; today date := app_private.pm_today(); on_day date; n integer;
  contract_type text; billing text;
BEGIN
  -- The office (UAT-03): linked, with a licence that is still valid.
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = l.workspace_id;
  IF o.workspace_id IS NULL OR o.activation_status <> 'approved' OR o.bo_uuid IS NULL THEN
    items := items || app_private.pm_ejar_item('office', CASE WHEN o.activation_status = 'pending' THEN 'office_pending' ELSE 'office_not_linked' END, 'error', 'office');
  END IF;
  IF o.fal_expires_on IS NOT NULL AND o.fal_expires_on < today THEN
    items := items || app_private.pm_ejar_item('office', 'fal_expired', 'error', 'office');
  ELSIF o.fal_expires_on IS NOT NULL AND o.fal_expires_on < today + 30 THEN
    items := items || app_private.pm_ejar_item('office', 'fal_expiring', 'warning', 'office');
  END IF;

  -- The lease (UAT-10): a version to send, starting in the future (Ejar does not backdate), not already on Ejar.
  IF l.ejar_contract_id IS NOT NULL OR l.ejar_number IS NOT NULL THEN
    items := items || app_private.pm_ejar_item('lease', 'already_on_ejar', 'error', 'lease', l.id);
  END IF;
  IF l.status IN ('ended', 'terminated', 'cancelled') THEN items := items || app_private.pm_ejar_item('lease', 'lease_closed', 'error', 'lease', l.id); END IF;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  IF v.id IS NULL THEN
    SELECT * INTO v FROM public.app_pm_lease_versions WHERE lease_id = l.id AND status NOT IN ('rejected', 'superseded') ORDER BY version_no DESC LIMIT 1;
  END IF;
  IF v.id IS NULL THEN
    items := items || app_private.pm_ejar_item('lease', 'version_missing', 'error', 'lease', l.id);
  ELSE
    IF v.starts_on <= today THEN items := items || app_private.pm_ejar_item('lease', 'start_not_future', 'error', 'lease', l.id); END IF;
    IF v.status <> 'approved' THEN items := items || app_private.pm_ejar_item('lease', 'version_not_approved', 'warning', 'lease', l.id); END IF;
    billing := CASE v.payment_cycle WHEN 'monthly' THEN 'monthly' WHEN 'quarterly' THEN 'quarterly' WHEN 'semiannual' THEN 'bi-annual' WHEN 'annual' THEN 'annual' END;
  END IF;
  on_day := greatest(coalesce(v.starts_on, today), today);

  -- The unit (UAT-31) and its building, which is Ejar's property (UAT-27, UAT-28).
  SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id;
  IF u.ejar_unit_type IS NULL THEN items := items || app_private.pm_ejar_item('unit', 'unit_type_missing', 'error', 'unit', u.id);
  ELSIF u.ejar_unit_type IN ('duplex', 'studio', 'secondary_apartment', 'apartment_extension', 'floor_extension', 'penthouse_villa', 'drivers_room')
        AND coalesce(u.rooms, 0) < 1 THEN items := items || app_private.pm_ejar_item('unit', 'rooms_missing', 'error', 'unit', u.id);
  END IF;
  IF u.ejar_unit_usage IS NULL THEN items := items || app_private.pm_ejar_item('unit', 'unit_usage_missing', 'error', 'unit', u.id); END IF;
  contract_type := CASE WHEN u.ejar_unit_usage = 'commercial' THEN 'commercial' WHEN u.ejar_unit_usage IS NOT NULL THEN 'residential' END;

  SELECT * INTO b FROM public.app_pm_buildings WHERE id = u.building_id;
  IF b.id IS NULL THEN
    items := items || app_private.pm_ejar_item('property', 'unit_without_building', 'error', 'unit', u.id);
  ELSE
    IF b.ejar_property_number IS NULL THEN items := items || app_private.pm_ejar_item('property', 'property_number_missing', 'error', 'building', b.id); END IF;
    IF b.na_building_number IS NULL OR b.na_postal_code IS NULL OR b.na_additional_number IS NULL THEN
      items := items || app_private.pm_ejar_item('property', 'national_address_missing', 'error', 'building', b.id);
    END IF;
    IF b.ejar_property_type IS NULL THEN items := items || app_private.pm_ejar_item('property', 'property_type_missing', 'error', 'building', b.id); END IF;
    IF b.ejar_property_usage IS NULL THEN items := items || app_private.pm_ejar_item('property', 'property_usage_missing', 'error', 'building', b.id); END IF;
    -- A property's use must suit the contract (UAT-11).
    IF contract_type = 'commercial' AND b.ejar_property_usage IN ('residential_families', 'residential_singles', 'communal_housing') THEN
      items := items || app_private.pm_ejar_item('property', 'usage_mismatch', 'error', 'building', b.id);
    ELSIF contract_type = 'residential' AND b.ejar_property_usage IN ('commercial', 'industrial', 'agricultural') THEN
      items := items || app_private.pm_ejar_item('property', 'usage_mismatch', 'error', 'building', b.id);
    END IF;
    -- Ejar needs region, city and district only when the deed does not carry them (UAT-27).
    IF b.ejar_region_id IS NULL OR b.ejar_city_id IS NULL OR b.ejar_district_id IS NULL THEN
      items := items || app_private.pm_ejar_item('property', 'location_ids_missing', 'warning', 'building', b.id);
    END IF;
    IF b.deed_type IS NULL OR b.deed_number IS NULL THEN
      items := items || app_private.pm_ejar_item('property', 'deed_missing', 'error', 'building', b.id);
    ELSIF b.deed_type IN ('electronic_title_deed', 'real_estate_registry_title_deed') AND b.deed_issue_date_hijri IS NULL THEN
      -- Ejar checks these deeds against the Ministry of Justice with the Hijri issue date (UAT-28).
      items := items || app_private.pm_ejar_item('property', 'deed_date_missing', 'error', 'building', b.id);
    ELSIF b.deed_type IN ('paper_title_deed', 'hojjat', 'other') THEN
      items := items || app_private.pm_ejar_item('property', 'deed_not_verified', 'warning', 'building', b.id);
    END IF;
  END IF;

  -- The owners on the start day are Ejar's lessor (UAT-12) and receive the rent through an IBAN (UAT-14).
  SELECT count(*) INTO n FROM public.app_pm_ownership ow
   WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day);
  IF n = 0 THEN
    items := items || app_private.pm_ejar_item('owner', 'owner_missing', 'error', 'unit', u.id);
  ELSE
    FOR p IN SELECT pa.* FROM public.app_pm_ownership ow JOIN public.app_pm_parties pa ON pa.id = ow.party_id
              WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day) LOOP
      items := items || app_private.pm_ejar_party_items(p, 'owner');
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_ownership ow JOIN public.app_pm_ejar_ibans i ON i.party_id = ow.party_id AND i.status = 'active'
                    WHERE ow.pm_unit_id = u.id AND ow.effective_from <= on_day AND (ow.effective_to IS NULL OR ow.effective_to >= on_day)) THEN
      items := items || app_private.pm_ejar_item('owner', 'iban_missing', 'error', 'unit', u.id);
    END IF;
  END IF;

  -- Tenants. Ejar has no guarantor role, and a representative needs a valid proxy document (UAT-12, UAT-17).
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'tenant') THEN
    items := items || app_private.pm_ejar_item('tenant', 'tenant_missing', 'error', 'lease', l.id);
  END IF;
  FOR p IN SELECT pa.* FROM public.app_pm_lease_parties lp JOIN public.app_pm_parties pa ON pa.id = lp.party_id
            WHERE lp.lease_id = l.id AND lp.role = 'tenant' LOOP
    items := items || app_private.pm_ejar_party_items(p, 'tenant');
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'guarantor') THEN
    items := items || app_private.pm_ejar_item('tenant', 'guarantor_not_in_ejar', 'warning', 'lease', l.id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp WHERE lp.lease_id = l.id AND lp.role = 'representative') THEN
    items := items || app_private.pm_ejar_item('tenant', 'proxy_document_needed', 'warning', 'lease', l.id);
  END IF;

  RETURN jsonb_build_object(
    'lease_id', l.id,
    'ready', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(items) x WHERE x->>'level' = 'error'),
    'errors', (SELECT count(*) FROM jsonb_array_elements(items) x WHERE x->>'level' = 'error'),
    'warnings', (SELECT count(*) FROM jsonb_array_elements(items) x WHERE x->>'level' = 'warning'),
    'items', items,
    -- What the connector will send that we work out here.
    'derived', jsonb_build_object('contract_type', contract_type, 'billing_type', billing,
      'contract_start_date', v.starts_on, 'contract_end_date', v.ends_on, 'annual_rent', v.annual_rent),
    'checked_at', now());
END $$;

-- A lease's Ejar readiness, for whoever sends leases to Ejar and sees the lease.
CREATE FUNCTION public.app_pm_ejar_readiness(p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases;
BEGIN
  PERFORM app_private.pm_require('pm.ejar.send');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.pm_ejar_readiness(l);
END $$;

-- Readiness for the open leases the caller sees, worst first: the list behind an "Ejar" column.
CREATE FUNCTION public.app_pm_ejar_readiness_list(p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.ejar.send');
  RETURN (SELECT coalesce(jsonb_agg(r ORDER BY (r->>'errors')::int DESC, (r->>'warnings')::int DESC), '[]'::jsonb)
    FROM (SELECT app_private.pm_ejar_readiness(l) - 'items' || jsonb_build_object('number', l.number) AS r
            FROM public.app_pm_leases l
           WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('draft', 'approved')
             AND l.ejar_contract_id IS NULL AND l.ejar_number IS NULL AND app_private.pm_lease_visible(l)
           ORDER BY l.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) s);
END $$;

REVOKE ALL ON FUNCTION app_private.pm_ejar_item(text, text, text, text, uuid), app_private.pm_ejar_id_type(text),
  app_private.pm_ejar_party_items(public.app_pm_parties, text), app_private.pm_ejar_readiness(public.app_pm_leases)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_ejar_readiness(uuid), public.app_pm_ejar_readiness_list(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_readiness(uuid), public.app_pm_ejar_readiness_list(integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
