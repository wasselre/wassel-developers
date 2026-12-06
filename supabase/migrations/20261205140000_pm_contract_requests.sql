-- Property management: contract requests (طلبات التعاقد) for an owner not yet in the system
-- (processes 1 and 2 of the owner's prototype, 5 Dec 2026; docs/property-management.md,
-- "Contract requests").
--
-- * A contract request holds the would-be owner, buildings, units (each leased, vacant and ready,
--   or needing preparation), the agreement's terms, the responsible employee and an assessment
--   note, as data on the request. Nothing is written to People or Properties until it is approved.
-- * Every save is a numbered version (app_pm_contract_request_versions) with what changed and,
--   optionally, its contract file. Each version goes to Legal through a new handoff type,
--   pm_contract_request_review, answered in the Legal workspace as management agreements are
--   (app_legal_intake learns the type; pm_handoff_row shows it as it shows agreement reviews).
-- * Status: open (shown as "under legal review" until Legal clears the current version, then
--   "awaiting the owner"), approved, or owner_declined (a reason is required; nothing moves).
-- * The signed copy is uploaded on the current, cleared version with the responsibility start
--   date; an older version's copy does not count. Approval needs pm.agreements.approve (the
--   Manager by default), Legal's clearance and the signed copy on the current version, and at
--   least one unit. It creates (or links) the owner, the buildings, the units with their owner
--   and states, and an active agreement with approved terms, then moves the contract files to
--   the agreement. What could not be set is listed on the request ("enter later").
-- * The responsible employee then sees "ready to start management" until they mark it started.
-- * Roles as the prototype names them: the Property manager opens requests (pm.requests.manage);
--   a new "Contracts officer" role (مسؤول التعاقد) negotiates: new versions, the signed copy, the
--   owner's decline (pm.requests.negotiate); the Manager holds every key and alone approves.
--   pm.requests.view is scoped (own: started it or responsible for it).
-- * The contract each version prints is written from the request's data; the office's own legal
--   wording is one Property setting, contract_clauses (Settings → standard clauses).
-- * After approval the responsible employee works through a start checklist (keys, inspection,
--   current leases, rent collection) and then marks the management started.
--
-- Additive and backward compatible: two new tables, a new role, a widened file entity rule, replaced
-- bodies of pm_entity_visible, pm_handoff_row, app_legal_intake and app_pm_settings_save that only add
-- the new type and setting. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.requests.view', 'property', true, false, 'See contract requests', 'عرض طلبات التعاقد', 36),
 ('pm.requests.manage', 'property', false, false, 'Open contract requests and send them to Legal', 'فتح طلبات التعاقد وإرسالها للشؤون القانونية', 37),
 ('pm.requests.negotiate', 'property', false, false, 'Negotiate contract requests: new versions, the signed copy and the owner''s decline', 'التفاوض على طلبات التعاقد: النسخ الجديدة والعقد الموقّع ورفض المالك', 38)
ON CONFLICT (key) DO NOTHING;

-- The contracts officer of the prototype, a working role like the others.
INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, 'contracts_officer', 'Contracts officer', 'مسؤول التعاقد', 'Negotiates contract requests with owners: versions, the signed copy, a decline', 25
  FROM public.app_workspaces w WHERE w.kind = 'property'
ON CONFLICT (workspace_id, key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES ('pm.requests.view', 'all'), ('pm.requests.manage', 'all'), ('pm.requests.negotiate', 'all'), ('pm.agreements.view', 'all'),
               ('pm.parties.view', 'all'), ('pm.properties.view', 'all'), ('pm.history.view', 'all')) g(key, scope)
  JOIN public.app_workspace_roles r ON r.key = 'contracts_officer'
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
ON CONFLICT (role_id, permission_key) DO NOTHING;
-- The Manager negotiates too (it holds every key).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, 'pm.requests.negotiate', 'all' FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property' WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- Whoever manages agreements today gets both, seeing requests as widely as they see agreements.
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, 'pm.requests.view', coalesce(v.scope, 'own')
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
  LEFT JOIN public.app_workspace_role_permissions v ON v.role_id = m.role_id AND v.permission_key = 'pm.agreements.view'
 WHERE m.permission_key = 'pm.agreements.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, 'pm.requests.manage', 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE m.permission_key = 'pm.agreements.manage'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the handoff type
INSERT INTO public.app_handoff_types(key, from_kind, to_kind, from_key, to_key, manual_key, label_en, label_ar, sort)
VALUES ('pm_contract_request_review', 'property', 'legal', 'pm.requests.manage', 'legal.agreements.view', 'pm.agreements.approve',
  'Contract request for legal review', 'طلب تعاقد للمراجعة القانونية', 31)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE SEQUENCE public.app_pm_contract_request_seq;

CREATE TABLE public.app_pm_contract_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 40),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'owner_declined')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  -- An owner already in People; otherwise data.owner describes the new one.
  owner_party_id uuid REFERENCES public.app_pm_parties(id),
  data jsonb NOT NULL DEFAULT '{}',
  responsible_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  signed_version integer,
  responsibility_starts_on date,
  signed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  signed_at timestamptz,
  decline_reason text CHECK (char_length(decline_reason) <= 1000),
  declined_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  declined_at timestamptz,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  agreement_id uuid REFERENCES public.app_pm_agreements(id),
  result jsonb,
  started_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  started_at timestamptz,
  -- The start checklist after approval: {"keys": true, "inspection": false, ...}.
  start_steps jsonb NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, number));
CREATE INDEX app_pm_contract_requests_ws ON public.app_pm_contract_requests(workspace_id, status, created_at DESC);
CREATE INDEX app_pm_contract_requests_responsible ON public.app_pm_contract_requests(responsible_user_id) WHERE status = 'approved' AND started_at IS NULL;

CREATE TABLE public.app_pm_contract_request_versions (
  request_id uuid NOT NULL REFERENCES public.app_pm_contract_requests(id),
  version integer NOT NULL CHECK (version >= 1),
  owner_party_id uuid REFERENCES public.app_pm_parties(id),
  data jsonb NOT NULL,
  change_note text CHECK (char_length(change_note) <= 1000),
  contract_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, version));

ALTER TABLE public.app_pm_contract_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_pm_contract_request_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_pm_contract_requests, public.app_pm_contract_request_versions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_pm_contract_requests, public.app_pm_contract_request_versions TO service_role;
REVOKE ALL ON SEQUENCE public.app_pm_contract_request_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.app_pm_contract_request_seq TO service_role;

-- A request's papers (each version's contract, the signed copy, inspection photos and documents)
-- are ordinary property files on the request, so the upload guard, File AI's exclusion and who may
-- open them work as for every other property row.
ALTER TABLE public.app_pm_files DROP CONSTRAINT app_pm_files_entity_check;
ALTER TABLE public.app_pm_files ADD CONSTRAINT app_pm_files_entity_check CHECK (entity IN ('party', 'building', 'unit', 'agreement', 'lease',
  'application', 'inspection', 'request', 'quote', 'receipt', 'bill', 'statement', 'settlement', 'deposit', 'contract_request'));

-- ---------------------------------------------------------------- who sees a request
-- By pm.requests.view's scope (own: started it or responsible for it; team: also the team's), and
-- always the responsible employee, who starts the management once it is approved.
CREATE FUNCTION app_private.pm_contract_request_visible(r public.app_pm_contract_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT r.id IS NOT NULL AND r.workspace_id = app_private.pm_ws() AND app_private.pm_actor() IS NOT NULL AND (
    r.responsible_user_id = app_private.pm_actor()
    OR CASE app_private.pm_scope('pm.requests.view')
         WHEN 'all' THEN true
         WHEN 'own' THEN app_private.pm_actor() IN (r.created_by, r.responsible_user_id)
         WHEN 'team' THEN app_private.pm_actor() IN (r.created_by, r.responsible_user_id)
           OR r.created_by IN (SELECT app_private.team_user_ids(app_private.pm_ws()))
           OR r.responsible_user_id IN (SELECT app_private.team_user_ids(app_private.pm_ws()))
         ELSE false END) $$;

-- Files follow the row they hang on (20261103700000); a contract request's follow its own rule.
-- Every other branch is as in 20261110110000.
CREATE OR REPLACE FUNCTION app_private.pm_entity_visible(p_entity text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
BEGIN
  IF p_id IS NULL OR app_private.pm_actor() IS NULL THEN RETURN false; END IF;
  CASE p_entity
    WHEN 'unit' THEN RETURN app_private.pm_sees('pm.properties.view', NULL, p_id);
    WHEN 'building' THEN
      RETURN app_private.pm_scope('pm.properties.view') = 'all'
        OR (app_private.pm_scope('pm.properties.view') <> 'none'
            AND EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = p_id AND b.manager_user_id = app_private.pm_actor()))
        OR EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.building_id = p_id AND app_private.pm_sees('pm.properties.view', NULL, u.id));
    WHEN 'party' THEN
      RETURN app_private.pm_scope('pm.parties.view') <> 'none'
        AND EXISTS (SELECT 1 FROM public.app_pm_parties p WHERE p.id = p_id AND app_private.pm_party_visible(p));
    WHEN 'agreement' THEN
      RETURN app_private.pm_scope('pm.agreements.view') <> 'none' AND app_private.pm_agreement_visible(p_id);
    WHEN 'lease' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.id = p_id AND app_private.pm_sees('pm.leasing.view', l.created_by, l.pm_unit_id));
    WHEN 'application' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_applications a WHERE a.id = p_id AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id));
    WHEN 'inspection' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_inspections i WHERE i.id = p_id AND app_private.pm_sees('pm.properties.view', i.started_by, i.pm_unit_id));
    WHEN 'request' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.id = p_id AND app_private.pm_request_visible(r));
    WHEN 'quote' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_quotes q JOIN public.app_pm_requests r ON r.id = q.request_id
        WHERE q.id = p_id AND app_private.pm_request_visible(r));
    WHEN 'receipt' THEN
      RETURN rent AND EXISTS (SELECT 1 FROM public.app_pm_receipts x JOIN public.app_pm_leases l ON l.id = x.lease_id
        WHERE x.id = p_id AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id));
    WHEN 'deposit' THEN
      RETURN rent AND EXISTS (SELECT 1 FROM public.app_pm_deposit_settlements s JOIN public.app_pm_leases l ON l.id = s.lease_id
        WHERE s.id = p_id AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id));
    WHEN 'bill', 'statement', 'settlement' THEN
      RETURN rent AND app_private.pm_scope('pm.finance.view') <> 'none';
    WHEN 'contract_request' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_contract_requests r WHERE r.id = p_id AND app_private.pm_contract_request_visible(r));
    ELSE RETURN false;
  END CASE;
END $$;

-- One handoff as Property's panels show it; a contract request's review shows as an agreement's
-- does (its answer hidden from someone who cannot see the handoff, its version beside it). Every
-- other branch is as in 20261111168000.
CREATE OR REPLACE FUNCTION app_private.pm_handoff_row(h public.app_handoffs, p_visible boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', h.id, 'status', h.status, 'outcome', h.outcome,
      'answer', CASE WHEN p_visible THEN h.answer WHEN h.type IN ('pm_agreement_review', 'pm_contract_request_review') THEN '{}'::jsonb
        ELSE (SELECT coalesce(jsonb_object_agg(k, h.answer->k), '{}'::jsonb) FROM unnest(ARRAY['request_number', 'order_number', 'accepted']) k WHERE h.answer ? k) END,
      'answered_mode', h.answered_mode, 'source_version', h.source_version, 'opened_at', h.opened_at, 'opened_by', app_private.pm_user_name(h.opened_by),
      'evidence_date', h.evidence_date, 'evidence_by', app_private.pm_user_name(h.evidence_by), 'reason', h.reason, 'visible', p_visible)
    || CASE WHEN h.type IN ('pm_agreement_review', 'pm_contract_request_review')
         THEN jsonb_build_object('agreement_version', coalesce((h.payload->>'version')::integer, h.source_version))
         ELSE jsonb_build_object('type', h.type, 'live', app_private.pm_route_live_as(h, x.ts),
           'receiver_cancelled', h.status = 'answered' AND x.ts = 'cancelled', 'committed', app_private.pm_route_committed(h, x.ts)) END
  FROM (SELECT CASE WHEN h.status = 'answered' AND h.answered_mode IS DISTINCT FROM 'manual'
                     AND h.type NOT IN ('pm_agreement_review', 'pm_contract_request_review')
                    THEN app_private.pm_handoff_target_status(h) END AS ts) x $$;

-- ---------------------------------------------------------------- the request's data
-- What a request may hold, cleaned. The owner is needed only when no owner on file is chosen;
-- units may be added later, but approval needs one.
CREATE FUNCTION app_private.pm_contract_request_data(p jsonb, p_owner uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o jsonb := coalesce(p->'owner', '{}'::jsonb); t jsonb := coalesce(p->'terms', '{}'::jsonb); terms jsonb; bid uuid; known public.app_pm_buildings;
  b jsonb; u jsonb; bs jsonb := '[]'::jsonb; us jsonb := '[]'::jsonb; keys text[] := '{}'; ukeys text[] := '{}';
  starts date := app_private.pm_date(t->>'starts_on'); ends date := app_private.pm_date(t->>'ends_on');
  phone_ text; idt text := nullif(o->>'id_type', ''); idn text := app_private.pm_text(o->>'id_number', 40); k text; area_ numeric; beds numeric;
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
    keys := keys || k;
    bs := bs || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key', k, 'name_ar', app_private.pm_text(b->>'name_ar', 160),
      'name_en', app_private.pm_text(b->>'name_en', 160), 'building_number', app_private.pm_text(b->>'building_number', 40),
      'city', app_private.pm_text(b->>'city', 80), 'district', app_private.pm_text(b->>'district', 80), 'address', app_private.pm_text(b->>'address', 300),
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
  IF starts IS NULL THEN RAISE EXCEPTION 'agreement_dates: Choose the start date' USING ERRCODE = 'WS422'; END IF;
  IF ends IS NOT NULL AND ends < starts THEN RAISE EXCEPTION 'date_order: The end date is before the start date' USING ERRCODE = 'WS422'; END IF;
  terms := app_private.pm_terms_check(t) || jsonb_build_object('starts_on', starts, 'ends_on', ends);
  RETURN jsonb_build_object('owner', o, 'buildings', bs, 'units', us, 'terms', terms, 'note', app_private.pm_text(p->>'note', 2000));
END $$;

-- The owner's name as the request shows it.
CREATE FUNCTION app_private.pm_contract_request_owner(r public.app_pm_contract_requests) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((SELECT app_private.pm_party_name(x) FROM public.app_pm_parties x WHERE x.id = r.owner_party_id),
    r.data#>>'{owner,name_ar}', r.data#>>'{owner,name_en}') $$;

-- Legal's state for the request as it stands: none (never sent, or withdrawn), open, refused, stale
-- (the latest send is of an older version), changes_required, recorder (the person recorded the
-- outside approval themselves, D-2) or cleared.
CREATE FUNCTION app_private.pm_contract_request_legal(r public.app_pm_contract_requests, p_me uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  SELECT * INTO h FROM public.app_handoffs x WHERE x.type = 'pm_contract_request_review' AND x.source_table = 'app_pm_contract_requests'
     AND x.source_id = r.id AND x.status IN ('open', 'accepted', 'answered', 'refused') ORDER BY x.source_version DESC, x.opened_at DESC LIMIT 1;
  IF h.id IS NULL THEN RETURN 'none'; END IF;
  IF h.status = 'refused' THEN RETURN 'refused'; END IF;
  IF coalesce((h.payload->>'version')::integer, h.source_version) < r.version THEN RETURN 'stale'; END IF;
  IF h.status IN ('open', 'accepted') THEN RETURN 'open'; END IF;
  IF h.outcome = 'changes_required' THEN RETURN 'changes_required'; END IF;
  IF h.answered_mode = 'manual' AND p_me IS NOT NULL AND h.evidence_by = p_me THEN RETURN 'recorder'; END IF;
  RETURN 'cleared';
END $$;

-- What the request page shows as its status.
CREATE FUNCTION app_private.pm_contract_request_stage(r public.app_pm_contract_requests) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN r.status <> 'open' THEN r.status
    WHEN app_private.pm_contract_request_legal(r, NULL) = 'cleared' THEN 'awaiting_owner' ELSE 'under_legal_review' END $$;

-- Sends the request's current version to Legal; each send is the handoff's next number, so a
-- refused or withdrawn review can be sent again. Legal reads the version's contract file as the
-- terms file and the note as the request's text.
CREATE FUNCTION app_private.pm_contract_request_send(r public.app_pm_contract_requests) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; v integer; f uuid; t jsonb := r.data->'terms';
BEGIN
  f := (SELECT x.contract_file_id FROM public.app_pm_contract_request_versions x WHERE x.request_id = r.id AND x.version = r.version);
  v := greatest(r.version, coalesce((SELECT max(x.source_version) FROM public.app_handoffs x WHERE x.type = 'pm_contract_request_review'
    AND x.source_table = 'app_pm_contract_requests' AND x.source_id = r.id), 0) + 1);
  h := app_private.handoff_open('pm_contract_request_review', 'app_pm_contract_requests', r.id, v, jsonb_strip_nulls(jsonb_build_object(
    'request_id', r.id, 'version', r.version, 'number', r.number,
    'title', r.number || ' · ' || coalesce(app_private.pm_contract_request_owner(r), ''),
    'note', concat_ws(E'\n',
      'المالك / Owner: ' || coalesce(app_private.pm_contract_request_owner(r), '—'),
      'الوحدات / Units: ' || jsonb_array_length(coalesce(r.data->'units', '[]'::jsonb)),
      'تبدأ / Starts: ' || coalesce(t->>'starts_on', '—') || coalesce(' · تنتهي / Ends: ' || (t->>'ends_on'), ''),
      'الأتعاب / Fee: ' || coalesce(t->>'fee_basis', '—') || coalesce(' ' || (t->>'fee_percent') || '%', '') || coalesce(' ' || (t->>'fee_fixed') || ' SAR', ''),
      'التفويض / Authority: ' || concat_ws(', ', CASE WHEN (t->>'can_collect_rent')::boolean THEN 'collect rent' END,
        CASE WHEN (t->>'can_sign_leases')::boolean THEN 'sign leases' END, CASE WHEN (t->>'can_market')::boolean THEN 'market units' END),
      'النسخة / Version: ' || r.version),
    'terms_file_id', f)));
  PERFORM app_private.pm_log('contract_request', r.id, 'sent_to_legal', NULL, jsonb_build_object('handoff_id', h.id, 'version', r.version, 'send', v));
  RETURN h;
END $$;

-- Saves a version's papers as the request's property files (the upload guard refuses a file the
-- person did not upload).
CREATE FUNCTION app_private.pm_contract_request_papers(r public.app_pm_contract_requests, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f uuid := app_private.lz_uuid(p->>'contract_file_id'); x jsonb; g uuid;
BEGIN
  IF f IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = f AND coalesce(z.status, 'active') = 'active') THEN
      RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404';
    END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (r.workspace_id, 'contract_request', r.id, f, 'contract', 'v' || r.version, app_private.pm_actor()) ON CONFLICT DO NOTHING;
  END IF;
  IF jsonb_typeof(coalesce(p->'papers', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p->'papers', '[]'::jsonb)) > 30 THEN
    RAISE EXCEPTION 'request_shape: Up to 30 inspection papers at a time' USING ERRCODE = 'WS422';
  END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(coalesce(p->'papers', '[]'::jsonb)) LOOP
    g := app_private.lz_uuid(x->>'file_id');
    IF g IS NULL OR NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = g AND coalesce(z.status, 'active') = 'active') THEN
      RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404';
    END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (r.workspace_id, 'contract_request', r.id, g, CASE WHEN x->>'kind' = 'photo' THEN 'photo' ELSE 'document' END, 'inspection', app_private.pm_actor())
    ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN f;
END $$;

-- ---------------------------------------------------------------- reading
CREATE FUNCTION app_private.pm_contract_request_row(r public.app_pm_contract_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'number', r.number, 'status', r.status, 'stage', app_private.pm_contract_request_stage(r),
    'version', r.version, 'owner', app_private.pm_contract_request_owner(r), 'owner_party_id', r.owner_party_id,
    'units', jsonb_array_length(coalesce(r.data->'units', '[]'::jsonb)), 'buildings', jsonb_array_length(coalesce(r.data->'buildings', '[]'::jsonb)),
    'starts_on', r.data#>>'{terms,starts_on}', 'responsible', app_private.pm_user_name(r.responsible_user_id),
    'signed', coalesce(r.signed_version = r.version, false), 'agreement', (SELECT jsonb_build_object('id', a.id, 'number', a.number) FROM public.app_pm_agreements a WHERE a.id = r.agreement_id),
    'started_at', r.started_at, 'start_steps', r.start_steps, 'created_by', app_private.pm_user_name(r.created_by), 'created_at', r.created_at, 'updated_at', r.updated_at) $$;

-- The list. `ready: "me"` narrows it to the approved requests whose management the person starts
-- (Today), which they see without pm.requests.view.
CREATE FUNCTION public.app_pm_contract_requests(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); me uuid := app_private.pm_actor(); ready boolean := coalesce(f->>'ready', '') = 'me';
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT ready THEN PERFORM app_private.pm_require('pm.requests.view'); END IF;
  RETURN jsonb_build_object('requests', (SELECT coalesce(jsonb_agg(app_private.pm_contract_request_row(r) ORDER BY r.created_at DESC, r.number), '[]'::jsonb)
      FROM public.app_pm_contract_requests r
     WHERE r.workspace_id = app_private.pm_ws() AND app_private.pm_contract_request_visible(r)
       AND (NOT ready OR (r.status = 'approved' AND r.started_at IS NULL AND r.responsible_user_id = me))
       AND (nullif(f->>'status', '') IS NULL OR r.status = f->>'status')),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.requests.manage'), 'negotiate', app_private.pm_holds('pm.requests.negotiate'),
      'approve', app_private.pm_holds('pm.agreements.approve')));
END $$;

CREATE FUNCTION public.app_pm_contract_request(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_contract_requests; me uuid := app_private.pm_actor(); legal text; manage boolean; approve boolean; negotiate boolean;
  everyone boolean := auth.uid() IS NULL OR app_private.is_system_owner(); me_app uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO r FROM public.app_pm_contract_requests WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF r.id IS NULL OR NOT app_private.pm_contract_request_visible(r) THEN
    RAISE EXCEPTION 'contract_request_not_found: This contract request is not available' USING ERRCODE = 'WS404';
  END IF;
  legal := app_private.pm_contract_request_legal(r, me);
  manage := app_private.pm_holds('pm.requests.manage'); approve := app_private.pm_holds('pm.agreements.approve');
  negotiate := app_private.pm_holds('pm.requests.negotiate');
  RETURN app_private.pm_contract_request_row(r) || jsonb_build_object('data', r.data, 'legal', legal,
    'signed_version', r.signed_version, 'responsibility_starts_on', r.responsibility_starts_on,
    'signed_by', app_private.pm_user_name(r.signed_by), 'signed_at', r.signed_at,
    'decline_reason', r.decline_reason, 'declined_by', app_private.pm_user_name(r.declined_by), 'declined_at', r.declined_at,
    'approved_by', app_private.pm_user_name(r.approved_by), 'approved_at', r.approved_at, 'result', r.result,
    'responsible_user_id', r.responsible_user_id,
    'start_steps', r.start_steps,
    'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'change_note', v.change_note, 'created_at', v.created_at,
        'data', v.data, 'owner_party_id', v.owner_party_id,
        'created_by', app_private.pm_user_name(v.created_by), 'contract_file', (SELECT jsonb_build_object('id', z.id, 'name', coalesce(nullif(z.title, ''), z.original_name))
          FROM public.files z WHERE z.id = v.contract_file_id)) ORDER BY v.version DESC), '[]'::jsonb)
      FROM public.app_pm_contract_request_versions v WHERE v.request_id = r.id),
    'papers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'name', coalesce(nullif(z.title, ''), z.original_name),
        'kind', x.kind, 'role', x.item_key, 'added_at', x.added_at, 'added_by', app_private.pm_user_name(x.added_by)) ORDER BY x.added_at DESC, x.id), '[]'::jsonb)
      FROM public.app_pm_files x JOIN public.files z ON z.id = x.file_id
     WHERE x.removed_at IS NULL AND ((x.entity = 'contract_request' AND x.entity_id = r.id) OR (r.agreement_id IS NOT NULL AND x.entity = 'agreement'
       AND x.entity_id = r.agreement_id AND x.kind = 'contract'))),
    -- Scopes once per call, plain lookups per row, as an agreement's review (R11-B-1, R15-B-1).
    'handoffs', (WITH tk AS MATERIALIZED (SELECT * FROM app_private.pm_handoff_reach(ARRAY['pm_contract_request_review'])),
      seen AS (
        SELECT h, (everyone OR coalesce(app_private.handoff_reached(h, tk.s_from, me_app, tk.team_from)
               OR app_private.handoff_reached(h, tk.s_to, me_app, tk.team_to)
               OR app_private.handoff_reached(h, tk.s_manual, me_app, tk.team_from), false)) AS visible
          FROM public.app_handoffs h LEFT JOIN tk ON tk.type = h.type
         WHERE h.type = 'pm_contract_request_review' AND h.source_table = 'app_pm_contract_requests' AND h.source_id = r.id)
      SELECT coalesce(jsonb_agg(app_private.pm_handoff_row(s.h, s.visible) ORDER BY (s.h).opened_at DESC, (s.h).id), '[]'::jsonb) FROM seen s),
    'receiver_on', app_private.handoff_receiver_live('pm_contract_request_review'),
    'can', jsonb_build_object(
      'edit', negotiate AND manage AND r.status = 'open',
      'send', manage AND r.status = 'open' AND legal IN ('none', 'refused', 'stale'),
      'withdraw', negotiate AND manage AND r.status = 'open' AND legal = 'open',
      'sign', negotiate AND r.status = 'open' AND legal IN ('cleared', 'recorder'),
      'decline', negotiate AND r.status = 'open',
      'approve', approve AND r.status = 'open' AND legal = 'cleared' AND r.signed_version = r.version,
      'start', r.status = 'approved' AND r.started_at IS NULL AND (r.responsible_user_id = me OR negotiate)));
END $$;

-- ---------------------------------------------------------------- acting
CREATE FUNCTION public.app_pm_contract_request_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); me uuid := app_private.pm_actor();
  r public.app_pm_contract_requests; h public.app_handoffs; d jsonb; owner_ uuid; resp uuid; f uuid; seen jsonb; res jsonb; legal text;
  why text := app_private.pm_text(p->>'reason', 1000); key_ text := nullif(p->>'request_key', ''); on_ date;
  party public.app_pm_parties; bld public.app_pm_buildings; unit public.app_pm_units; a public.app_pm_agreements; b jsonb; u jsonb;
  bmap jsonb := '{}'::jsonb; units jsonb := '[]'::jsonb; missing jsonb := '[]'::jsonb; t jsonb; owned_from date; agreement_number text;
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
    IF jsonb_array_length(coalesce(r.data->'units', '[]'::jsonb)) = 0 THEN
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
        'common_areas', coalesce(b->'common_areas', '[]'::jsonb), 'manager_user_id', r.responsible_user_id)), 'app');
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

-- ---------------------------------------------------------------- Legal takes it on
-- As in 20261111169000, with the contract request read as a management agreement.
CREATE OR REPLACE FUNCTION public.app_legal_intake(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.triage'); h public.app_handoffs; t public.app_handoff_types; r public.app_legal_requests;
  a public.app_legal_agreements; pl jsonb; v_kind text; v_exec boolean; v_title text; v_party uuid; v_file uuid; joined boolean := false;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff FOR UPDATE;
  -- D-6: taking on a new handoff needs the receiving key at 'all'.
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_side_reaches(h, 'to') THEN
    RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404';
  END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF t.to_kind <> 'legal' THEN RAISE EXCEPTION 'handoff_not_for_legal: %', h.type USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_legal_requests WHERE handoff_id = h.id;
  IF r.id IS NOT NULL THEN RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', true); END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  pl := h.payload;
  v_kind := CASE h.type WHEN 'pm_agreement_review' THEN 'management_agreement' WHEN 'pm_contract_request_review' THEN 'management_agreement'
    WHEN 'hr_terms_review' THEN 'employment_terms'
    WHEN 'proc_legal' THEN CASE WHEN pl ? 'agreement_id' THEN 'supplier_agreement' ELSE 'order_terms' END ELSE 'other' END;
  v_exec := v_kind IN ('management_agreement', 'supplier_agreement', 'other');
  v_title := coalesce(app_private.legal_text(pl->>'title', 200), app_private.legal_text(pl->>'number', 200),
    app_private.legal_text(pl->>'order_number', 200), app_private.legal_text(pl->>'agreement_number', 200),
    upper(left(h.source_id::text, 8)));
  IF char_length(v_title) < 3 THEN v_title := v_title || ' · ' || upper(left(h.source_id::text, 8)); END IF;
  v_party := app_private.legal_uuid(coalesce(pl->>'supplier_party_id', pl->>'party_id'));
  IF v_party IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = v_party) THEN v_party := NULL; END IF;

  -- A newer version joins the open work on the same source, unless that agreement is signed:
  -- then it opens an amendment (R12-B-1).
  SELECT * INTO r FROM public.app_legal_requests x
   WHERE x.origin_table = h.source_table AND x.origin_id = h.source_id AND x.status NOT IN ('closed', 'withdrawn')
     AND NOT (x.agreement_id IS NOT NULL AND app_private.legal_is_signed(x.agreement_id))
   ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NULL THEN
    INSERT INTO public.app_legal_requests(number, kind, subject, question, origin_kind, origin_table, origin_id, origin_version, handoff_id,
      party_id, requester_id, status, due_on, updated_by)
    VALUES ('LR-' || lpad(nextval('public.app_legal_request_seq')::text, 4, '0'), 'agreement_review', v_title,
      coalesce(app_private.legal_text(pl->>'question', 4000), app_private.legal_text(pl->>'note', 4000), t.label_ar || ' / ' || t.label_en),
      t.from_kind, h.source_table, h.source_id, h.source_version, h.id, v_party, coalesce(h.opened_by, me), 'new',
      CASE WHEN coalesce((app_private.legal_settings()->>'request_due_days')::integer, 0) > 0
           THEN app_private.gw_today() + (app_private.legal_settings()->>'request_due_days')::integer END, me)
    RETURNING * INTO r;
    INSERT INTO public.app_legal_agreements(number, title, kind, party_id, request_id, origin_kind, origin_table, origin_id, origin_version,
      handoff_id, owner_id, execution_required, status, amends_id, created_by, updated_by)
    VALUES ('LA-' || lpad(nextval('public.app_legal_agreement_seq')::text, 4, '0'), v_title, v_kind, v_party, r.id, t.from_kind,
      h.source_table, h.source_id, h.source_version, h.id, h.opened_by, v_exec, 'draft',
      (SELECT o.id FROM public.app_legal_agreements o WHERE o.origin_table = h.source_table AND o.origin_id = h.source_id
          AND app_private.legal_is_signed(o.id) ORDER BY o.created_at DESC LIMIT 1), me, me)
    RETURNING * INTO a;
    UPDATE public.app_legal_requests SET agreement_id = a.id WHERE id = r.id RETURNING * INTO r;
    PERFORM app_private.legal_log('request', r.id, 'handoff_taken_on', jsonb_build_object('handoff', h.id, 'type', h.type,
      'source_version', h.source_version), NULL, r.id, a.id);
  ELSE
    joined := true;
    -- The newer send's own words replace the request text, so Legal reads the current terms (R26-B-1).
    UPDATE public.app_legal_requests SET handoff_id = h.id, origin_version = h.source_version,
      question = coalesce(app_private.legal_text(pl->>'question', 4000), app_private.legal_text(pl->>'note', 4000), question),
      status = CASE WHEN assigned_to IS NULL THEN 'new' ELSE 'in_review' END, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    IF r.agreement_id IS NOT NULL THEN
      UPDATE public.app_legal_agreements SET handoff_id = h.id, origin_version = h.source_version,
        party_id = coalesce(v_party, party_id), status = CASE WHEN status = 'cancelled' THEN 'draft' ELSE status END
       WHERE id = r.agreement_id;
      PERFORM app_private.legal_void_stale(r.agreement_id, 'newer_source_version');
      PERFORM app_private.legal_agreement_touch(r.agreement_id);
    END IF;
    PERFORM app_private.legal_log('request', r.id, 'handoff_newer_version', jsonb_build_object('handoff', h.id, 'type', h.type,
      'source_version', h.source_version), NULL, r.id, r.agreement_id);
  END IF;
  v_file := app_private.legal_uuid(coalesce(pl->>'terms_file_id', pl->>'file_id'));
  IF v_file IS NOT NULL AND EXISTS (SELECT 1 FROM public.files x WHERE x.id = v_file) THEN
    PERFORM set_config('app.legal_origin_file', v_file::text, true);
    PERFORM app_private.legal_attach('request', r.id, v_file, 'origin');
    PERFORM set_config('app.legal_origin_file', '', true);
  END IF;
  PERFORM app_private.handoff_accept(h.id, 'app_legal_requests', r.id);
  RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', false, 'joined', joined);
END $$;

-- ---------------------------------------------------------------- the standard clauses
-- As in 20261103100100, with one more setting: contract_clauses, the office's own legal wording
-- that every contract request's contract prints after its facts (up to 20,000 characters).
CREATE OR REPLACE FUNCTION public.app_pm_settings_save(p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_settings, '{}'::jsonb); cur jsonb := app_private.pm_settings(); k text; d jsonb; n numeric; before jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.settings');
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('rent_enabled', 'rent_rules_note', 'portals', 'reminder_days', 'lease_notice_days', 'agreement_notice_days', 'contract_clauses') THEN
      RAISE EXCEPTION 'settings_key: Only property settings can be saved' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF p ? 'rent_enabled' AND jsonb_typeof(p->'rent_enabled') <> 'boolean' THEN RAISE EXCEPTION 'rules_switch: Choose yes or no' USING ERRCODE = 'WS422'; END IF;
  -- Rent and owner money go on only with the accountant's rules written down (plan, stage 3).
  IF coalesce((p->>'rent_enabled')::boolean, false) AND char_length(btrim(coalesce(p->>'rent_rules_note', cur->>'rent_rules_note', ''))) < 20 THEN
    RAISE EXCEPTION 'rent_rules_required: Write who approved the posting rules, and when, before rent goes on' USING ERRCODE = 'WS409';
  END IF;
  IF p ? 'portals' THEN
    d := p->'portals';
    IF jsonb_typeof(d) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(d) e WHERE e.key NOT IN ('owner', 'tenant', 'contractor') OR jsonb_typeof(e.value) <> 'boolean') THEN
      RAISE EXCEPTION 'rules_switch: Choose yes or no' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'reminder_days' AND (jsonb_typeof(p->'reminder_days') <> 'array' OR jsonb_array_length(p->'reminder_days') > 6
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'reminder_days') x WHERE jsonb_typeof(x) <> 'number' OR (x::text)::numeric NOT BETWEEN 0 AND 60 OR (x::text)::numeric <> trunc((x::text)::numeric))) THEN
    RAISE EXCEPTION 'rules_reminder_days: Reminder days are up to six whole numbers from 0 to 60' USING ERRCODE = 'WS422';
  END IF;
  FOREACH k IN ARRAY ARRAY['lease_notice_days', 'agreement_notice_days'] LOOP
    IF p ? k THEN
      n := app_private.pm_num(p->>k);
      IF n IS NULL OR n <> trunc(n) OR n NOT BETWEEN 0 AND 365 THEN RAISE EXCEPTION 'rules_notice_days: Notice days are 0 to 365' USING ERRCODE = 'WS422'; END IF;
    END IF;
  END LOOP;
  IF p ? 'contract_clauses' AND (jsonb_typeof(p->'contract_clauses') <> 'string' OR char_length(p->>'contract_clauses') > 20000) THEN
    RAISE EXCEPTION 'rules_contract_clauses: The standard clauses are text of up to 20,000 characters' USING ERRCODE = 'WS422';
  END IF;
  SELECT settings->'property' INTO before FROM public.app_workspaces WHERE id = app_private.pm_ws() FOR UPDATE;
  UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('property', coalesce(before, '{}'::jsonb) || p), updated_at = now() WHERE id = app_private.pm_ws();
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (app_private.pm_actor(), app_private.pm_ws(), 'property_settings_save', p);
  PERFORM app_private.pm_log('settings', app_private.pm_ws(), 'settings_saved', NULL, jsonb_build_object('before', before, 'after', p));
  RETURN app_private.pm_settings();
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_contract_request_visible(public.app_pm_contract_requests),
  app_private.pm_contract_request_data(jsonb, uuid), app_private.pm_contract_request_owner(public.app_pm_contract_requests),
  app_private.pm_contract_request_legal(public.app_pm_contract_requests, uuid), app_private.pm_contract_request_stage(public.app_pm_contract_requests),
  app_private.pm_contract_request_send(public.app_pm_contract_requests), app_private.pm_contract_request_papers(public.app_pm_contract_requests, jsonb),
  app_private.pm_contract_request_row(public.app_pm_contract_requests) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_contract_requests(jsonb), public.app_pm_contract_request(uuid),
  public.app_pm_contract_request_action(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_contract_requests(jsonb), public.app_pm_contract_request(uuid),
  public.app_pm_contract_request_action(text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
