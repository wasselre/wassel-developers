-- Property management: what the Ejar connector needs (phase 2; docs/ejar-connector.md).
--
-- The connector (src/lib/ejar) sends a lease to Ejar for a brokerage office that has linked
-- itself to Wassel through Ejar's activation request (UAT-03). This file adds the data that
-- needs, and nothing calls Ejar yet:
--
-- * The office's Ejar link (app_pm_ejar_office, one row per company): CR or unified number,
--   FAL licence and its expiry, whether the office is registered on Ejar, and the activation
--   request: its state, Ejar's request number, the BO UUID Ejar returns, and Ejar's last
--   refusal (E1.1–E1.6) in Ejar's own words. Only the server writes the activation state.
-- * Ejar's formats on buildings (Ejar's "property": National Address digits, region, city and
--   district ids, property type and use, the title deed), units (Ejar's unit type and use,
--   rooms, amenities) and people (date of birth, organisation registration date), plus the
--   ids Ejar gives back. Every column is nullable: nothing existing changes meaning.
-- * IBANs with the account holder's name (app_pm_ejar_ibans); Ejar refuses an IBAN without
--   it (UAT-24).
-- * Two permissions: pm.ejar.office (set up the office's link) and pm.ejar.send (prepare,
--   send and submit leases, start party approvals). Both go to the Manager only; the owner
--   gives them to other roles in Roles. Editing a building's, unit's or person's Ejar fields
--   uses the keys that already edit them (pm.properties.manage, pm.parties.manage, and
--   pm.parties.identity for identity facts), because it is the same access.
--
-- Values are Ejar's spelling (UAT documents v2.25), so the connector sends them unchanged.
-- No grants on the tables: browsers go through the checked functions below, which refuse
-- with WS4xx codes. Additive and backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.ejar.office', 'property', false, false, 'Set up the office''s Ejar link: licence, CR and activation request', 'إعداد ربط المكتب بإيجار: الترخيص والسجل التجاري وطلب التفعيل', 33),
 ('pm.ejar.send', 'property', false, false, 'Prepare leases for Ejar, send and submit them, and ask parties to approve', 'تجهيز العقود لإيجار وإرسالها وتقديمها وطلب موافقة الأطراف', 34)
ON CONFLICT (key) DO NOTHING;

-- New keys reach the Manager only (it holds every key); other roles get them in Roles.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, k.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
  CROSS JOIN (VALUES ('pm.ejar.office'), ('pm.ejar.send')) k(key)
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the office's Ejar link
CREATE TABLE public.app_pm_ejar_office (
  workspace_id uuid PRIMARY KEY REFERENCES public.app_workspaces(id),
  -- Ejar takes one of the two (UAT-03 §6.1). CR: 10 digits. Unified number: 10 digits starting with 7.
  cr_number text CHECK (cr_number ~ '^[0-9]{10}$'),
  unified_number text CHECK (unified_number ~ '^7[0-9]{9}$'),
  -- FAL brokerage licence. Ejar refuses an invalid or expired one (E1.4).
  fal_number text CHECK (fal_number ~ '^[0-9]{6,12}$'),
  fal_expires_on date,
  -- The office says it is registered and active as a brokerage office on Ejar (E1.2 otherwise).
  ejar_registered boolean NOT NULL DEFAULT false,
  -- Who receives Ejar's SMS to approve the link (the office manager on Ejar). Shown, not sent.
  manager_name text CHECK (char_length(manager_name) <= 160),
  manager_phone text CHECK (manager_phone ~ '^[0-9]{8,16}$'),
  -- The activation request. Written only by the server (app_pm_ejar_office_activation).
  activation_status text NOT NULL DEFAULT 'not_requested'
    CHECK (activation_status IN ('not_requested', 'pending', 'approved', 'rejected', 'expired', 'refused')),
  activation_request_number text CHECK (char_length(activation_request_number) <= 80),
  bo_uuid uuid UNIQUE,
  requested_at timestamptz,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  -- Ejar's last refusal: its code (E1.1 … E1.6 or other) and its own Arabic and English text.
  refusal_code text CHECK (char_length(refusal_code) <= 40),
  refusal_detail jsonb CHECK (refusal_detail IS NULL OR jsonb_typeof(refusal_detail) = 'object'),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- A pending or approved link has the id Ejar gave it.
  CHECK (activation_status NOT IN ('pending', 'approved') OR (bo_uuid IS NOT NULL AND requested_at IS NOT NULL)));

-- ---------------------------------------------------------------- Ejar's formats on existing records
-- Buildings are Ejar's "property" (UAT-27, UAT-28).
ALTER TABLE public.app_pm_buildings
  ADD COLUMN IF NOT EXISTS ejar_property_number text CHECK (ejar_property_number ~ '^[0-9]{4}$'),
  -- Saudi National Address: building 4 digits, postal code 5, additional number 4.
  ADD COLUMN IF NOT EXISTS na_building_number text CHECK (na_building_number ~ '^[0-9]{4}$'),
  ADD COLUMN IF NOT EXISTS na_postal_code text CHECK (na_postal_code ~ '^[0-9]{5}$'),
  ADD COLUMN IF NOT EXISTS na_additional_number text CHECK (na_additional_number ~ '^[0-9]{4}$'),
  ADD COLUMN IF NOT EXISTS na_street text CHECK (char_length(na_street) <= 160),
  -- Ejar's own region, city and district ids (no lookup list is published yet).
  ADD COLUMN IF NOT EXISTS ejar_region_id integer CHECK (ejar_region_id > 0),
  ADD COLUMN IF NOT EXISTS ejar_city_id integer CHECK (ejar_city_id > 0),
  ADD COLUMN IF NOT EXISTS ejar_district_id integer CHECK (ejar_district_id > 0),
  ADD COLUMN IF NOT EXISTS ejar_property_type text CHECK (ejar_property_type IN ('building', 'villa', 'plaza', 'shopping_mall', 'tower', 'land', 'other', 'factory', 'rest_house', 'farm')),
  ADD COLUMN IF NOT EXISTS ejar_property_usage text CHECK (ejar_property_usage IN ('commercial', 'mixed', 'residential_families', 'residential_singles', 'communal_housing', 'industrial', 'agricultural')),
  ADD COLUMN IF NOT EXISTS ejar_facilities jsonb CHECK (ejar_facilities IS NULL OR jsonb_typeof(ejar_facilities) = 'object'),
  -- The title deed. Electronic and real-estate-registry deeds are checked by Ejar; their date is Hijri.
  ADD COLUMN IF NOT EXISTS deed_type text CHECK (deed_type IN ('electronic_title_deed', 'paper_title_deed', 'hojjat', 'other', 'real_estate_registry_title_deed')),
  ADD COLUMN IF NOT EXISTS deed_number text CHECK (char_length(deed_number) BETWEEN 1 AND 40),
  ADD COLUMN IF NOT EXISTS deed_issue_date_hijri text CHECK (deed_issue_date_hijri ~ '^1[34][0-9]{2}-[01][0-9]-[0-3][0-9]$'),
  ADD COLUMN IF NOT EXISTS deed_issue_place text CHECK (char_length(deed_issue_place) <= 120),
  -- Ids Ejar returns. Written by the server only.
  ADD COLUMN IF NOT EXISTS ejar_property_id uuid,
  ADD COLUMN IF NOT EXISTS ejar_deed_id text CHECK (char_length(ejar_deed_id) <= 40);

-- Units (UAT-31).
ALTER TABLE public.app_pm_units
  ADD COLUMN IF NOT EXISTS ejar_unit_type text CHECK (ejar_unit_type IN (
    'kiosk', 'shop', 'workshop', 'land_lot', 'fenced_land_lot', 'station', 'office_space', 'warehouse',
    'trade_exhibition', 'atm', 'cinema', 'power_substation', 'telecom_tower', 'hotel', 'car_parking',
    'plaza', 'shopping_mall', 'floor', 'apartment', 'villa', 'building', 'tower', 'other', 'duplex', 'studio',
    'secondary_apartment', 'apartment_extension', 'floor_extension', 'penthouse_villa', 'drivers_room',
    'factory', 'rest_house', 'farm', 'shared_room', 'shared_space_room', 'hotel_room', 'traditional_house',
    'duplex_apartment', 'educational_complex', 'car_wash', 'residential_complex')),
  ADD COLUMN IF NOT EXISTS ejar_unit_usage text CHECK (ejar_unit_usage IN ('residential_families', 'residential_singles', 'commercial', 'communal_housing')),
  ADD COLUMN IF NOT EXISTS rooms integer CHECK (rooms BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS ejar_amenities jsonb CHECK (ejar_amenities IS NULL OR jsonb_typeof(ejar_amenities) = 'object'),
  ADD COLUMN IF NOT EXISTS ejar_unit_id text CHECK (char_length(ejar_unit_id) <= 40);

-- People (UAT-25, UAT-26).
ALTER TABLE public.app_pm_parties
  ADD COLUMN IF NOT EXISTS birth_date text CHECK (birth_date ~ '^[0-9]{4}-[01][0-9]-[0-3][0-9]$'),
  ADD COLUMN IF NOT EXISTS birth_date_type text CHECK (birth_date_type IN ('hijri', 'gregorian')),
  -- An organisation is looked up on Ejar by CR and its registration date.
  ADD COLUMN IF NOT EXISTS org_registration_date date,
  ADD COLUMN IF NOT EXISTS ejar_entity_uuid uuid,
  ADD COLUMN IF NOT EXISTS ejar_verified_at timestamptz,
  ADD CONSTRAINT app_pm_parties_birth_date_pair CHECK ((birth_date IS NULL) = (birth_date_type IS NULL));

-- Leases: the contract's id on Ejar (ejar_number already holds its contract number).
ALTER TABLE public.app_pm_leases ADD COLUMN IF NOT EXISTS ejar_contract_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS app_pm_leases_ejar_contract ON public.app_pm_leases(ejar_contract_id) WHERE ejar_contract_id IS NOT NULL;

-- ---------------------------------------------------------------- IBANs
CREATE TABLE public.app_pm_ejar_ibans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  iban_number text NOT NULL CHECK (iban_number ~ '^SA[0-9]{22}$'),
  -- The account holder's name; Ejar refuses an IBAN without it (error.ibans.alias_name_required).
  alias_name text NOT NULL CHECK (char_length(btrim(alias_name)) BETWEEN 1 AND 160),
  bank_name text CHECK (char_length(bank_name) <= 120),
  ejar_iban_id text CHECK (char_length(ejar_iban_id) <= 60),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  archived_at timestamptz);
CREATE UNIQUE INDEX app_pm_ejar_ibans_number ON public.app_pm_ejar_ibans(party_id, iban_number) WHERE status = 'active';

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_pm_ejar_office', 'app_pm_ejar_ibans'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- reading
CREATE FUNCTION app_private.pm_ejar_office_row(o public.app_pm_ejar_office) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'cr_number', o.cr_number, 'unified_number', o.unified_number, 'fal_number', o.fal_number, 'fal_expires_on', o.fal_expires_on,
    'fal_expired', o.fal_expires_on IS NOT NULL AND o.fal_expires_on < app_private.pm_today(),
    'ejar_registered', coalesce(o.ejar_registered, false), 'manager_name', o.manager_name, 'manager_phone', o.manager_phone,
    'activation_status', coalesce(o.activation_status, 'not_requested'), 'activation_request_number', o.activation_request_number,
    'linked', o.activation_status = 'approved' AND o.bo_uuid IS NOT NULL,
    -- Ejar gives the manager 7 days to accept (UAT-03).
    'approval_due_by', CASE WHEN o.activation_status = 'pending' THEN o.requested_at + interval '7 days' END,
    'requested_at', o.requested_at, 'requested_by', app_private.pm_user_name(o.requested_by), 'decided_at', o.decided_at,
    'refusal_code', o.refusal_code, 'refusal_detail', o.refusal_detail, 'version', coalesce(o.version, 0), 'updated_at', o.updated_at) $$;

-- The office's Ejar link, for whoever sets it up or sends leases.
CREATE FUNCTION public.app_pm_ejar_office() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_ejar_office;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.pm_holds('pm.ejar.office') OR app_private.pm_holds('pm.ejar.send')) THEN
    RAISE EXCEPTION 'permission_required: pm.ejar.office' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = app_private.pm_ws();
  RETURN app_private.pm_ejar_office_row(o) || jsonb_build_object(
    'can', jsonb_build_object('office', app_private.pm_holds('pm.ejar.office'), 'send', app_private.pm_holds('pm.ejar.send')));
END $$;

-- The Ejar fields of one building, unit or person, under the same access as the record itself.
CREATE FUNCTION public.app_pm_ejar_details(p_entity text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); b public.app_pm_buildings; u public.app_pm_units; p public.app_pm_parties; ident boolean;
BEGIN
  IF p_entity = 'building' THEN
    PERFORM app_private.pm_require('pm.properties.view');
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_id AND workspace_id = ws;
    IF b.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', b.manager_user_id, NULL) THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
    END IF;
    RETURN jsonb_build_object('id', b.id, 'ejar_property_number', b.ejar_property_number, 'na_building_number', b.na_building_number,
      'na_postal_code', b.na_postal_code, 'na_additional_number', b.na_additional_number, 'na_street', b.na_street,
      'ejar_region_id', b.ejar_region_id, 'ejar_city_id', b.ejar_city_id, 'ejar_district_id', b.ejar_district_id,
      'ejar_property_type', b.ejar_property_type, 'ejar_property_usage', b.ejar_property_usage, 'ejar_facilities', coalesce(b.ejar_facilities, '{}'::jsonb),
      'deed_type', b.deed_type, 'deed_number', b.deed_number, 'deed_issue_date_hijri', b.deed_issue_date_hijri, 'deed_issue_place', b.deed_issue_place,
      'on_ejar', b.ejar_property_id IS NOT NULL, 'version', b.version, 'can', jsonb_build_object('manage', app_private.pm_holds('pm.properties.manage')));
  ELSIF p_entity = 'unit' THEN
    PERFORM app_private.pm_require('pm.properties.view');
    SELECT * INTO u FROM public.app_pm_units WHERE id = p_id AND workspace_id = ws;
    IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
      RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
    END IF;
    RETURN jsonb_build_object('id', u.id, 'ejar_unit_type', u.ejar_unit_type, 'ejar_unit_usage', u.ejar_unit_usage, 'rooms', u.rooms,
      'ejar_amenities', coalesce(u.ejar_amenities, '{}'::jsonb), 'on_ejar', u.ejar_unit_id IS NOT NULL, 'version', u.version,
      'can', jsonb_build_object('manage', app_private.pm_holds('pm.properties.manage')));
  ELSIF p_entity = 'party' THEN
    PERFORM app_private.pm_require('pm.parties.view');
    SELECT * INTO p FROM public.app_pm_parties WHERE id = p_id AND workspace_id = ws;
    IF p.id IS NULL OR NOT app_private.pm_party_visible(p) THEN
      RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
    END IF;
    ident := app_private.pm_holds('pm.parties.identity');
    RETURN jsonb_build_object('id', p.id,
      -- A date of birth is identity: shown only with pm.parties.identity, like the ID number.
      'birth_date', CASE WHEN ident THEN p.birth_date END, 'birth_date_type', CASE WHEN ident THEN p.birth_date_type END,
      'has_birth_date', p.birth_date IS NOT NULL, 'org_registration_date', p.org_registration_date,
      'verified_on_ejar', p.ejar_verified_at IS NOT NULL, 'version', p.version,
      'ibans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id,
          'iban_number', CASE WHEN ident THEN i.iban_number ELSE 'SA••••' || right(i.iban_number, 4) END,
          'alias_name', i.alias_name, 'bank_name', i.bank_name, 'on_ejar', i.ejar_iban_id IS NOT NULL) ORDER BY i.created_at), '[]'::jsonb)
        FROM public.app_pm_ejar_ibans i WHERE i.party_id = p.id AND i.status = 'active'),
      'can', jsonb_build_object('manage', app_private.pm_holds('pm.parties.manage'), 'identity', ident));
  END IF;
  RAISE EXCEPTION 'ejar_entity: Unknown record type' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- writing
CREATE FUNCTION public.app_pm_ejar_office_save(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  o public.app_pm_ejar_office; ver numeric := app_private.pm_num(p->>'expected_version');
  cr text := app_private.pm_text(translate(p->>'cr_number', '٠١٢٣٤٥٦٧٨٩', '0123456789'), 20);
  un text := app_private.pm_text(translate(p->>'unified_number', '٠١٢٣٤٥٦٧٨٩', '0123456789'), 20);
  fal text := app_private.pm_text(translate(p->>'fal_number', '٠١٢٣٤٥٦٧٨٩', '0123456789'), 20);
  phone text := app_private.pm_text(translate(p->>'manager_phone', '٠١٢٣٤٥٦٧٨٩', '0123456789'), 20);
BEGIN
  PERFORM app_private.pm_require('pm.ejar.office');
  IF ws IS NULL THEN RAISE EXCEPTION 'workspace_not_found: There is no property management workspace' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = ws FOR UPDATE;
  IF ver IS NOT NULL AND coalesce(o.version, 0) <> ver THEN
    RAISE EXCEPTION 'stale_version: Someone changed this in the meantime; reopen it' USING ERRCODE = 'WS409';
  END IF;
  -- The CR and FAL are what Ejar checked; they stay as sent while a request is open or linked.
  IF o.activation_status IN ('pending', 'approved')
     AND (cr IS DISTINCT FROM o.cr_number OR un IS DISTINCT FROM o.unified_number OR fal IS DISTINCT FROM o.fal_number) THEN
    RAISE EXCEPTION 'ejar_link_open: The office is linked or waiting for Ejar; its CR and licence cannot change now' USING ERRCODE = 'WS409';
  END IF;
  IF cr IS NULL AND un IS NULL THEN RAISE EXCEPTION 'cr_required: Enter the CR number or the unified number' USING ERRCODE = 'WS422'; END IF;
  IF cr IS NOT NULL AND cr !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'cr_format: The CR number is 10 digits' USING ERRCODE = 'WS422'; END IF;
  IF un IS NOT NULL AND un !~ '^7[0-9]{9}$' THEN RAISE EXCEPTION 'unified_format: The unified number is 10 digits starting with 7' USING ERRCODE = 'WS422'; END IF;
  IF fal IS NULL OR fal !~ '^[0-9]{6,12}$' THEN RAISE EXCEPTION 'fal_required: Enter the office''s FAL licence number' USING ERRCODE = 'WS422'; END IF;
  IF app_private.pm_date(p->>'fal_expires_on') IS NULL THEN RAISE EXCEPTION 'fal_expiry_required: Enter the FAL licence''s expiry date' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(p->>'ejar_registered', 'false') NOT IN ('true', 'false') THEN RAISE EXCEPTION 'ejar_registered: Choose yes or no' USING ERRCODE = 'WS422'; END IF;
  IF phone IS NOT NULL AND phone !~ '^[0-9]{8,16}$' THEN RAISE EXCEPTION 'phone_format: Enter the phone number as digits' USING ERRCODE = 'WS422'; END IF;

  INSERT INTO public.app_pm_ejar_office AS x(workspace_id, cr_number, unified_number, fal_number, fal_expires_on, ejar_registered,
      manager_name, manager_phone, created_by, updated_by)
  VALUES (ws, cr, un, fal, app_private.pm_date(p->>'fal_expires_on'), (p->>'ejar_registered') = 'true',
      app_private.pm_text(p->>'manager_name', 160), phone, actor, actor)
  ON CONFLICT (workspace_id) DO UPDATE SET cr_number = excluded.cr_number, unified_number = excluded.unified_number,
      fal_number = excluded.fal_number, fal_expires_on = excluded.fal_expires_on, ejar_registered = excluded.ejar_registered,
      manager_name = excluded.manager_name, manager_phone = excluded.manager_phone,
      version = x.version + 1, updated_by = actor, updated_at = now()
  RETURNING * INTO o;
  PERFORM app_private.pm_log('settings', ws, 'ejar_office_saved', NULL,
    jsonb_build_object('cr_number', o.cr_number, 'unified_number', o.unified_number, 'fal_number', o.fal_number, 'fal_expires_on', o.fal_expires_on));
  RETURN jsonb_build_object('ok', true, 'office', app_private.pm_ejar_office_row(o));
END $$;

-- The activation state, written by the server after it calls Ejar (service role only):
-- requested (with Ejar's uuid and request number), approved, rejected, expired, or refused
-- (Ejar's E1.x code and text). A browser can never mark an office as linked.
CREATE FUNCTION public.app_pm_ejar_office_activation(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); o public.app_pm_ejar_office; st text := p->>'status';
BEGIN
  SELECT * INTO o FROM public.app_pm_ejar_office WHERE workspace_id = ws FOR UPDATE;
  IF o.workspace_id IS NULL THEN RAISE EXCEPTION 'ejar_office_missing: Save the office''s CR and licence first' USING ERRCODE = 'WS409'; END IF;
  IF st = 'pending' THEN
    IF o.activation_status IN ('pending', 'approved') THEN RAISE EXCEPTION 'ejar_link_open: A request is already open or linked' USING ERRCODE = 'WS409'; END IF;
    IF app_private.lz_uuid(p->>'bo_uuid') IS NULL THEN RAISE EXCEPTION 'bo_uuid_required: Ejar''s answer had no BO UUID' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_ejar_office SET activation_status = 'pending', bo_uuid = app_private.lz_uuid(p->>'bo_uuid'),
      activation_request_number = app_private.pm_text(p->>'request_number', 80), requested_at = now(),
      requested_by = app_private.lz_uuid(p->>'requested_by'), decided_at = NULL, refusal_code = NULL, refusal_detail = NULL,
      version = version + 1, updated_at = now()
     WHERE workspace_id = ws RETURNING * INTO o;
  ELSIF st IN ('approved', 'rejected', 'expired') THEN
    IF o.activation_status <> 'pending' THEN RAISE EXCEPTION 'ejar_state: Only a pending request gets an answer' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_ejar_office SET activation_status = st, decided_at = now(),
      -- A rejected or expired request leaves no usable id behind.
      bo_uuid = CASE WHEN st = 'approved' THEN bo_uuid END, version = version + 1, updated_at = now()
     WHERE workspace_id = ws RETURNING * INTO o;
  ELSIF st = 'refused' THEN
    IF o.activation_status IN ('pending', 'approved') THEN RAISE EXCEPTION 'ejar_link_open: A request is already open or linked' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_ejar_office SET activation_status = 'refused', refusal_code = app_private.pm_text(p->>'code', 40),
      refusal_detail = CASE WHEN jsonb_typeof(p->'detail') = 'object' THEN p->'detail' END,
      requested_at = now(), requested_by = app_private.lz_uuid(p->>'requested_by'), decided_at = now(), bo_uuid = NULL,
      version = version + 1, updated_at = now()
     WHERE workspace_id = ws RETURNING * INTO o;
  ELSE
    RAISE EXCEPTION 'ejar_state: Unknown activation status' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_pm_log(workspace_id, actor_id, source, entity, entity_id, action, details)
  VALUES (ws, app_private.lz_uuid(p->>'requested_by'), 'system', 'settings', ws, 'ejar_activation_' || st,
    jsonb_build_object('request_number', o.activation_request_number, 'code', o.refusal_code));
  RETURN jsonb_build_object('ok', true, 'office', app_private.pm_ejar_office_row(o));
END $$;

-- A whole number from a payload key: JSON null clears it; anything else that is not a whole
-- number is refused, never written as NULL or rounded.
CREATE FUNCTION app_private.pm_ejar_whole(p jsonb, k text) RETURNS integer
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric;
BEGIN
  IF p->k IS NULL OR jsonb_typeof(p->k) = 'null' THEN RETURN NULL; END IF;
  v := app_private.pm_num(p->>k);
  IF v IS NULL OR v <> trunc(v) OR v < 0 OR v > 2147483647 THEN
    RAISE EXCEPTION 'ejar_format: % is not in the format Ejar expects', k USING ERRCODE = 'WS422';
  END IF;
  RETURN v::integer;
END $$;

-- Ejar fields of a building, unit or person. Only the fields sent change; null clears one.
CREATE FUNCTION public.app_pm_ejar_details_save(p_entity text, p_id uuid, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  ver numeric := app_private.pm_num(p->>'expected_version'); b public.app_pm_buildings; u public.app_pm_units; pa public.app_pm_parties;
  k text;
BEGIN
  IF p_entity = 'building' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    FOR k IN SELECT jsonb_object_keys(p) LOOP
      IF k NOT IN ('expected_version', 'ejar_property_number', 'na_building_number', 'na_postal_code', 'na_additional_number', 'na_street',
        'ejar_region_id', 'ejar_city_id', 'ejar_district_id', 'ejar_property_type', 'ejar_property_usage', 'ejar_facilities',
        'deed_type', 'deed_number', 'deed_issue_date_hijri', 'deed_issue_place') THEN
        RAISE EXCEPTION 'ejar_field: % cannot be set here', k USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = p_id AND workspace_id = ws FOR UPDATE;
    IF b.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', b.manager_user_id, NULL) THEN RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404'; END IF;
    IF ver IS NOT NULL AND b.version <> ver THEN RAISE EXCEPTION 'stale_version: Someone changed this in the meantime; reopen it' USING ERRCODE = 'WS409'; END IF;
    BEGIN
      UPDATE public.app_pm_buildings SET
        ejar_property_number = CASE WHEN p ? 'ejar_property_number' THEN app_private.pm_text(p->>'ejar_property_number', 10) ELSE ejar_property_number END,
        na_building_number = CASE WHEN p ? 'na_building_number' THEN app_private.pm_text(p->>'na_building_number', 10) ELSE na_building_number END,
        na_postal_code = CASE WHEN p ? 'na_postal_code' THEN app_private.pm_text(p->>'na_postal_code', 10) ELSE na_postal_code END,
        na_additional_number = CASE WHEN p ? 'na_additional_number' THEN app_private.pm_text(p->>'na_additional_number', 10) ELSE na_additional_number END,
        na_street = CASE WHEN p ? 'na_street' THEN app_private.pm_text(p->>'na_street', 160) ELSE na_street END,
        ejar_region_id = CASE WHEN p ? 'ejar_region_id' THEN app_private.pm_ejar_whole(p, 'ejar_region_id') ELSE ejar_region_id END,
        ejar_city_id = CASE WHEN p ? 'ejar_city_id' THEN app_private.pm_ejar_whole(p, 'ejar_city_id') ELSE ejar_city_id END,
        ejar_district_id = CASE WHEN p ? 'ejar_district_id' THEN app_private.pm_ejar_whole(p, 'ejar_district_id') ELSE ejar_district_id END,
        ejar_property_type = CASE WHEN p ? 'ejar_property_type' THEN app_private.pm_text(p->>'ejar_property_type', 40) ELSE ejar_property_type END,
        ejar_property_usage = CASE WHEN p ? 'ejar_property_usage' THEN app_private.pm_text(p->>'ejar_property_usage', 40) ELSE ejar_property_usage END,
        ejar_facilities = CASE WHEN p ? 'ejar_facilities' THEN CASE WHEN jsonb_typeof(p->'ejar_facilities') = 'object' THEN p->'ejar_facilities' END ELSE ejar_facilities END,
        deed_type = CASE WHEN p ? 'deed_type' THEN app_private.pm_text(p->>'deed_type', 60) ELSE deed_type END,
        deed_number = CASE WHEN p ? 'deed_number' THEN app_private.pm_text(p->>'deed_number', 40) ELSE deed_number END,
        deed_issue_date_hijri = CASE WHEN p ? 'deed_issue_date_hijri' THEN app_private.pm_text(p->>'deed_issue_date_hijri', 10) ELSE deed_issue_date_hijri END,
        deed_issue_place = CASE WHEN p ? 'deed_issue_place' THEN app_private.pm_text(p->>'deed_issue_place', 120) ELSE deed_issue_place END,
        version = version + 1, updated_by = actor, updated_at = now()
       WHERE id = b.id;
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'ejar_format: % is not in the format Ejar expects', split_part(SQLERRM, '"', 4) USING ERRCODE = 'WS422';
    END;
    PERFORM app_private.pm_log('building', b.id, 'ejar_details_saved', NULL, p - 'expected_version');
  ELSIF p_entity = 'unit' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    FOR k IN SELECT jsonb_object_keys(p) LOOP
      IF k NOT IN ('expected_version', 'ejar_unit_type', 'ejar_unit_usage', 'rooms', 'ejar_amenities') THEN
        RAISE EXCEPTION 'ejar_field: % cannot be set here', k USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
    SELECT * INTO u FROM public.app_pm_units WHERE id = p_id AND workspace_id = ws FOR UPDATE;
    IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    IF ver IS NOT NULL AND u.version <> ver THEN RAISE EXCEPTION 'stale_version: Someone changed this in the meantime; reopen it' USING ERRCODE = 'WS409'; END IF;
    BEGIN
      UPDATE public.app_pm_units SET
        ejar_unit_type = CASE WHEN p ? 'ejar_unit_type' THEN app_private.pm_text(p->>'ejar_unit_type', 40) ELSE ejar_unit_type END,
        ejar_unit_usage = CASE WHEN p ? 'ejar_unit_usage' THEN app_private.pm_text(p->>'ejar_unit_usage', 40) ELSE ejar_unit_usage END,
        rooms = CASE WHEN p ? 'rooms' THEN app_private.pm_ejar_whole(p, 'rooms') ELSE rooms END,
        ejar_amenities = CASE WHEN p ? 'ejar_amenities' THEN CASE WHEN jsonb_typeof(p->'ejar_amenities') = 'object' THEN p->'ejar_amenities' END ELSE ejar_amenities END,
        version = version + 1, updated_by = actor, updated_at = now()
       WHERE id = u.id;
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'ejar_format: % is not in the format Ejar expects', split_part(SQLERRM, '"', 4) USING ERRCODE = 'WS422';
    END;
    PERFORM app_private.pm_log('unit', u.id, 'ejar_details_saved', u.id, p - 'expected_version');
  ELSIF p_entity = 'party' THEN
    PERFORM app_private.pm_require('pm.parties.manage');
    FOR k IN SELECT jsonb_object_keys(p) LOOP
      IF k NOT IN ('expected_version', 'birth_date', 'birth_date_type', 'org_registration_date') THEN
        RAISE EXCEPTION 'ejar_field: % cannot be set here', k USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
    -- A date of birth is identity.
    IF (p ? 'birth_date' OR p ? 'birth_date_type') THEN PERFORM app_private.pm_require('pm.parties.identity'); END IF;
    SELECT * INTO pa FROM public.app_pm_parties WHERE id = p_id AND workspace_id = ws FOR UPDATE;
    IF pa.id IS NULL OR NOT app_private.pm_party_visible(pa) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
    IF ver IS NOT NULL AND pa.version <> ver THEN RAISE EXCEPTION 'stale_version: Someone changed this in the meantime; reopen it' USING ERRCODE = 'WS409'; END IF;
    -- Ejar locks a verified person's identity (UAT-25); so do we.
    IF pa.ejar_verified_at IS NOT NULL AND (p ? 'birth_date' OR p ? 'birth_date_type') THEN
      RAISE EXCEPTION 'ejar_verified: Ejar has verified this person; their identity cannot change here' USING ERRCODE = 'WS409';
    END IF;
    BEGIN
      UPDATE public.app_pm_parties SET
        birth_date = CASE WHEN p ? 'birth_date' THEN app_private.pm_text(p->>'birth_date', 10) ELSE birth_date END,
        birth_date_type = CASE WHEN p ? 'birth_date_type' THEN app_private.pm_text(p->>'birth_date_type', 10) ELSE birth_date_type END,
        org_registration_date = CASE WHEN p ? 'org_registration_date' THEN app_private.pm_date(p->>'org_registration_date') ELSE org_registration_date END,
        version = version + 1, updated_by = actor, updated_at = now()
       WHERE id = pa.id;
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'ejar_format: % is not in the format Ejar expects', split_part(SQLERRM, '"', 4) USING ERRCODE = 'WS422';
    END;
    -- The log keeps that a date changed, never the date itself.
    PERFORM app_private.pm_log('party', pa.id, 'ejar_details_saved', NULL, jsonb_build_object('fields', (SELECT jsonb_agg(x) FROM jsonb_object_keys(p - 'expected_version') x)));
  ELSE
    RAISE EXCEPTION 'ejar_entity: Unknown record type' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Add or archive a person's IBAN.
CREATE FUNCTION public.app_pm_ejar_iban_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  pa public.app_pm_parties; i public.app_pm_ejar_ibans;
  num text := upper(regexp_replace(translate(coalesce(p->>'iban_number', ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '\s', '', 'g'));
BEGIN
  PERFORM app_private.pm_require('pm.parties.manage');
  IF p_action = 'add' THEN
    -- Whoever adds an IBAN sees it in full, so it needs the identity key too.
    PERFORM app_private.pm_require('pm.parties.identity');
    SELECT * INTO pa FROM public.app_pm_parties WHERE id = app_private.lz_uuid(p->>'party_id') AND workspace_id = ws;
    IF pa.id IS NULL OR NOT app_private.pm_party_visible(pa) THEN RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404'; END IF;
    IF num !~ '^SA[0-9]{22}$' THEN RAISE EXCEPTION 'iban_format: The IBAN is SA followed by 22 digits' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_text(p->>'alias_name', 160) IS NULL THEN RAISE EXCEPTION 'iban_holder: Enter the account holder''s name' USING ERRCODE = 'WS422'; END IF;
    BEGIN
      INSERT INTO public.app_pm_ejar_ibans(workspace_id, party_id, iban_number, alias_name, bank_name, created_by)
      VALUES (ws, pa.id, num, app_private.pm_text(p->>'alias_name', 160), app_private.pm_text(p->>'bank_name', 120), actor) RETURNING * INTO i;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'iban_exists: This IBAN is already on file for this person' USING ERRCODE = 'WS409';
    END;
    PERFORM app_private.pm_log('party', pa.id, 'iban_added', NULL, jsonb_build_object('iban_last4', right(num, 4)));
    RETURN jsonb_build_object('ok', true, 'id', i.id);
  ELSIF p_action = 'archive' THEN
    SELECT * INTO i FROM public.app_pm_ejar_ibans WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws AND status = 'active' FOR UPDATE;
    SELECT * INTO pa FROM public.app_pm_parties WHERE id = i.party_id;
    IF i.id IS NULL OR NOT app_private.pm_party_visible(pa) THEN RAISE EXCEPTION 'iban_not_found: This IBAN is not available' USING ERRCODE = 'WS404'; END IF;
    UPDATE public.app_pm_ejar_ibans SET status = 'archived', archived_by = actor, archived_at = now() WHERE id = i.id;
    PERFORM app_private.pm_log('party', pa.id, 'iban_archived', NULL, jsonb_build_object('iban_last4', right(i.iban_number, 4)));
    RETURN jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

REVOKE ALL ON FUNCTION app_private.pm_ejar_office_row(public.app_pm_ejar_office), app_private.pm_ejar_whole(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_ejar_office(), public.app_pm_ejar_details(text, uuid), public.app_pm_ejar_office_save(jsonb),
  public.app_pm_ejar_details_save(text, uuid, jsonb), public.app_pm_ejar_iban_action(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_office(), public.app_pm_ejar_details(text, uuid), public.app_pm_ejar_office_save(jsonb),
  public.app_pm_ejar_details_save(text, uuid, jsonb), public.app_pm_ejar_iban_action(text, jsonb) TO authenticated;
-- Only the server records what Ejar answered about the link.
REVOKE ALL ON FUNCTION public.app_pm_ejar_office_activation(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_pm_ejar_office_activation(jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
