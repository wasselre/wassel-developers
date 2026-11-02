-- Property management, stage 4: maintenance and deposits (owner, 2026-11-02; docs/property-management.md).
--
-- Repair requests for a unit or a building's shared area, from a tenant, an owner, staff or
-- an inspection. A quote is versioned: the office approves up to the agreement's repair
-- limit; above it the owner approves, recorded with who approved and their evidence. A
-- changed quote is a new version that needs its own approval, so the old approval never
-- covers a new price (PM09). An emergency may go past the limit only with a written reason.
-- Completion needs an "after" photo and a note, the same rule however it is called, and
-- completing work is not paying for it: the supplier's bill (stage 3, when rent is on) is
-- made from the approved quote and cannot exceed it.
--
-- A request can block re-letting: the unit cannot be made ready while one is open.
--
-- Deposits at move-out (PM11): deductions each name their reason and evidence, a second
-- person approves, a disputed deposit stays held, and nothing is forfeited by a timer.
-- Settling records the refund the company paid and moves the deductions to the owners.
-- Deposits belong to rent and owner money: the amount held comes from the rent ledger, so
-- listing them and every deposit step need that switched on.
--
-- Additive and backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_pm_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  pm_unit_id uuid REFERENCES public.app_pm_units(id),
  building_id uuid REFERENCES public.app_pm_buildings(id),
  area_key text CHECK (area_key ~ '^[a-z0-9_]{1,40}$'),
  lease_id uuid REFERENCES public.app_pm_leases(id),
  inspection_id uuid REFERENCES public.app_pm_inspections(id),
  source text NOT NULL CHECK (source IN ('tenant', 'owner', 'staff', 'inspection', 'call', 'portal')),
  reported_by_party_id uuid REFERENCES public.app_pm_parties(id),
  category text NOT NULL DEFAULT 'other' CHECK (category IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other')),
  urgency text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('emergency', 'high', 'normal', 'low')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
  description text CHECK (char_length(description) <= 4000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'triaged', 'quoting', 'awaiting_approval', 'approved', 'scheduled', 'in_progress', 'completed', 'closed', 'cancelled')),
  blocks_letting boolean NOT NULL DEFAULT false,
  assigned_to uuid REFERENCES public.users(id) ON DELETE SET NULL,
  contractor_party_id uuid REFERENCES public.app_pm_parties(id),
  cost_bearer text CHECK (cost_bearer IN ('owner', 'tenant', 'office', 'warranty')),
  scheduled_for timestamptz,
  due_by timestamptz,
  completion_note text CHECK (char_length(completion_note) <= 2000),
  completed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  completed_at timestamptz,
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  reopened integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (pm_unit_id IS NOT NULL OR building_id IS NOT NULL));
CREATE INDEX app_pm_requests_open ON public.app_pm_requests(workspace_id, status, urgency);
CREATE INDEX app_pm_requests_unit ON public.app_pm_requests(pm_unit_id) WHERE pm_unit_id IS NOT NULL;

CREATE TABLE public.app_pm_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.app_pm_requests(id),
  version_no integer NOT NULL CHECK (version_no >= 1),
  contractor_party_id uuid REFERENCES public.app_pm_parties(id),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 2 AND 2000),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'superseded', 'withdrawn')),
  -- How it was approved: within the office's limit, by the owner, or as an emergency.
  approval_route text CHECK (approval_route IN ('office_limit', 'owner', 'emergency')),
  office_limit numeric(14,2),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_party_id uuid REFERENCES public.app_pm_parties(id),
  approval_evidence text CHECK (char_length(approval_evidence) <= 500),
  approved_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, version_no));
CREATE UNIQUE INDEX app_pm_quotes_live ON public.app_pm_quotes(request_id) WHERE status IN ('submitted', 'approved');

CREATE TABLE public.app_pm_deposit_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  held numeric(14,2) NOT NULL CHECK (held >= 0),
  -- [{"reason","amount","evidence":[file ids],"request_id"}]
  deductions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(deductions) = 'array'),
  refund numeric(14,2) NOT NULL CHECK (refund >= 0),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'disputed', 'settled', 'cancelled')),
  proposed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  proposed_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  dispute_reason text CHECK (char_length(dispute_reason) <= 1000),
  settled_on date,
  reference text CHECK (char_length(reference) <= 120),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  settled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500));
CREATE UNIQUE INDEX app_pm_deposit_settlements_live ON public.app_pm_deposit_settlements(lease_id) WHERE status IN ('proposed', 'approved', 'disputed');

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_pm_requests', 'app_pm_quotes', 'app_pm_deposit_settlements'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- blockers and alerts gain repairs
CREATE OR REPLACE FUNCTION app_private.pm_state_blockers(p_unit uuid, p_field text, p_value text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; out text[] := '{}'; terms jsonb; open_ public.app_pm_leases; repair boolean;
BEGIN
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit;
  open_ := app_private.pm_open_move_out(p_unit);
  repair := EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.pm_unit_id = p_unit AND r.blocks_letting AND r.status NOT IN ('completed', 'closed', 'cancelled'));
  IF p_field = 'occupancy' AND p_value = 'vacant' THEN
    IF EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status = 'active' AND l.moved_in_at IS NOT NULL) THEN
      out := array_append(out, 'lease_active');
    END IF;
  ELSIF p_field = 'readiness' AND p_value = 'ready' THEN
    IF u.occupancy <> 'vacant' THEN out := array_append(out, 'not_vacant'); END IF;
    IF u.keys_with NOT IN ('office', 'owner') THEN out := array_append(out, 'keys_not_returned'); END IF;
    IF open_.id IS NOT NULL AND open_.moved_out_at IS NULL THEN out := array_append(out, 'move_out_open'); END IF;
    IF open_.id IS NOT NULL THEN out := array_append(out, 'move_out_inspection_missing'); END IF;
    IF repair THEN out := array_append(out, 'repair_open'); END IF;
  ELSIF p_field = 'marketing' AND p_value = 'approved' THEN
    terms := app_private.pm_unit_agreement(p_unit)->'terms';
    IF terms IS NULL THEN out := array_append(out, 'no_agreement');
    ELSIF NOT coalesce((terms->>'can_market')::boolean, false) THEN out := array_append(out, 'no_marketing_authority'); END IF;
  ELSIF p_field = 'marketing' AND p_value = 'published' THEN
    IF u.marketing NOT IN ('approved', 'paused') THEN out := array_append(out, 'not_approved_for_marketing'); END IF;
    IF u.occupancy <> 'vacant' THEN out := array_append(out, 'not_vacant'); END IF;
    IF u.readiness <> 'ready' THEN out := array_append(out, 'not_ready'); END IF;
    IF open_.id IS NOT NULL THEN out := array_append(out, 'move_out_open'); END IF;
    IF repair THEN out := array_append(out, 'repair_open'); END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status IN ('approved', 'active')) THEN
      out := array_append(out, 'lease_running');
    END IF;
    terms := app_private.pm_unit_agreement(p_unit)->'terms';
    IF terms IS NULL OR NOT coalesce((terms->>'can_market')::boolean, false) THEN out := array_append(out, 'no_marketing_authority'); END IF;
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_unit_alerts(p_unit public.app_pm_units) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE out text[] := '{}'; open_ public.app_pm_leases;
BEGIN
  IF app_private.pm_unit_manager(p_unit.id) IS NULL THEN out := array_append(out, 'no_manager'); END IF;
  IF app_private.pm_unit_owners(p_unit.id) = '[]'::jsonb THEN out := array_append(out, 'no_owner'); END IF;
  IF app_private.pm_unit_agreement(p_unit.id) IS NULL THEN out := array_append(out, 'no_agreement'); END IF;
  IF p_unit.occupancy = 'unknown' THEN out := array_append(out, 'occupancy_unknown'); END IF;
  open_ := app_private.pm_open_move_out(p_unit.id);
  IF open_.id IS NOT NULL THEN out := array_append(out, 'move_out_open'); END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit.id AND l.status = 'active' AND l.ends_on < app_private.pm_today()) THEN
    out := array_append(out, 'lease_past_end');
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit.id AND l.status IN ('approved', 'active') AND l.ejar_number IS NULL) THEN
    out := array_append(out, 'ejar_number_missing');
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.pm_unit_id = p_unit.id AND r.status NOT IN ('completed', 'closed', 'cancelled')) THEN
    out := array_append(out, 'repair_open');
  END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- reads
CREATE FUNCTION app_private.pm_request_visible(r public.app_pm_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_sees('pm.maintenance.view', coalesce(r.assigned_to, r.created_by), r.pm_unit_id)
      OR (r.pm_unit_id IS NULL AND app_private.pm_scope('pm.maintenance.view') = 'all')
      OR (r.pm_unit_id IS NULL AND app_private.pm_scope('pm.maintenance.view') <> 'none'
          AND (SELECT b.manager_user_id FROM public.app_pm_buildings b WHERE b.id = r.building_id) = app_private.pm_actor()) $$;

-- The office's limit for a request: the repair limit of the agreement over its unit, or
-- the smallest limit over the building's units for a shared area.
CREATE FUNCTION app_private.pm_request_limit(r public.app_pm_requests) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN r.pm_unit_id IS NOT NULL THEN coalesce((app_private.pm_unit_agreement(r.pm_unit_id)->'terms'->>'repair_limit')::numeric, 0)
    ELSE coalesce((SELECT min(coalesce((app_private.pm_unit_agreement(u.id)->'terms'->>'repair_limit')::numeric, 0)) FROM public.app_pm_units u
      WHERE u.building_id = r.building_id AND u.status = 'active'), 0) END $$;

CREATE FUNCTION app_private.pm_request_row(r public.app_pm_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (to_jsonb(r) - 'workspace_id') || jsonb_build_object(
    'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
    'building', (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = coalesce(r.building_id,
      (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))),
    'assignee', app_private.pm_user_name(r.assigned_to),
    'contractor', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'phone', p.phone) FROM public.app_pm_parties p WHERE p.id = r.contractor_party_id),
    'quote', (SELECT jsonb_build_object('id', q.id, 'version_no', q.version_no, 'amount', q.amount, 'status', q.status, 'route', q.approval_route)
      FROM public.app_pm_quotes q WHERE q.request_id = r.id AND q.status IN ('submitted', 'approved')),
    'office_limit', app_private.pm_request_limit(r)) $$;

CREATE FUNCTION public.app_pm_maintenance(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb);
BEGIN
  PERFORM app_private.pm_require('pm.maintenance.view');
  RETURN jsonb_build_object('requests', (SELECT coalesce(jsonb_agg(app_private.pm_request_row(r)
      ORDER BY CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, r.created_at), '[]'::jsonb)
    FROM public.app_pm_requests r WHERE r.workspace_id = app_private.pm_ws()
      AND (coalesce(f->>'closed', '') = 'true' OR r.status NOT IN ('closed', 'cancelled'))
      AND (nullif(f->>'unit', '') IS NULL OR r.pm_unit_id::text = f->>'unit')
      AND app_private.pm_request_visible(r)),
    'contractors', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'trade', p.trade) ORDER BY app_private.pm_party_name(p)), '[]'::jsonb)
      FROM public.app_pm_parties p WHERE p.workspace_id = app_private.pm_ws() AND p.is_contractor AND p.status = 'active'),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.maintenance.manage'), 'approve', app_private.pm_holds('pm.maintenance.approve')));
END $$;

CREATE FUNCTION public.app_pm_request(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests;
BEGIN
  PERFORM app_private.pm_require('pm.maintenance.view');
  SELECT * INTO r FROM public.app_pm_requests WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.pm_request_row(r) || jsonb_build_object(
    'quotes', (SELECT coalesce(jsonb_agg((to_jsonb(q) - 'request_id') || jsonb_build_object('approver', app_private.pm_user_name(q.approved_by),
        'owner', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = q.approved_by_party_id)) ORDER BY q.version_no DESC), '[]'::jsonb)
      FROM public.app_pm_quotes q WHERE q.request_id = r.id),
    'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'item_key', x.item_key, 'name', fi.original_name, 'added_at', x.added_at)
        ORDER BY x.added_at), '[]'::jsonb) FROM public.app_pm_files x JOIN public.files fi ON fi.id = x.file_id
      WHERE x.entity = 'request' AND x.entity_id = r.id AND x.removed_at IS NULL),
    'owners', CASE WHEN r.pm_unit_id IS NULL THEN '[]'::jsonb ELSE app_private.pm_unit_owners(r.pm_unit_id) END,
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.maintenance.manage'), 'approve', app_private.pm_holds('pm.maintenance.approve')));
END $$;

-- ---------------------------------------------------------------- writes
CREATE FUNCTION app_private.pm_request_create(p jsonb, p_source text, p_reporter uuid) RETURNS public.app_pm_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); r public.app_pm_requests; unit uuid := app_private.lz_uuid(p->>'pm_unit_id'); bld uuid := app_private.lz_uuid(p->>'building_id');
BEGIN
  IF unit IS NULL AND bld IS NULL THEN RAISE EXCEPTION 'request_place: Choose the unit or the shared area' USING ERRCODE = 'WS422'; END IF;
  IF unit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = unit AND u.workspace_id = ws AND u.status = 'active') THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  IF bld IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = bld AND b.workspace_id = ws AND b.status = 'active'
      AND (p->>'area_key' IS NULL OR b.common_areas @> jsonb_build_array(jsonb_build_object('key', p->>'area_key')))) THEN
    RAISE EXCEPTION 'request_place: Choose one of the building''s shared areas' USING ERRCODE = 'WS422';
  END IF;
  IF app_private.pm_text(p->>'title', 160) IS NULL OR char_length(app_private.pm_text(p->>'title', 160)) < 2 THEN RAISE EXCEPTION 'request_title: Say what needs fixing' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(p->>'category', 'other') NOT IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other')
     OR coalesce(p->>'urgency', 'normal') NOT IN ('emergency', 'high', 'normal', 'low') THEN
    RAISE EXCEPTION 'request_fields: Choose the kind of repair and how urgent it is' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_pm_requests(workspace_id, pm_unit_id, building_id, area_key, lease_id, inspection_id, source, reported_by_party_id, category, urgency,
    title, description, blocks_letting, assigned_to, due_by, created_by, updated_by)
  VALUES (ws, unit, CASE WHEN unit IS NULL THEN bld END, CASE WHEN unit IS NULL THEN nullif(p->>'area_key', '') END,
    (SELECT l.id FROM public.app_pm_leases l WHERE l.pm_unit_id = unit AND l.status = 'active' ORDER BY l.starts_on DESC LIMIT 1),
    app_private.lz_uuid(p->>'inspection_id'), p_source, p_reporter, coalesce(p->>'category', 'other'), coalesce(p->>'urgency', 'normal'),
    app_private.pm_text(p->>'title', 160), app_private.pm_text(p->>'description', 4000), coalesce((p->>'blocks_letting')::boolean, false),
    app_private.lz_uuid(p->>'assigned_to'), nullif(p->>'due_by', '')::timestamptz, app_private.pm_actor(), app_private.pm_actor()) RETURNING * INTO r;
  PERFORM app_private.pm_log('request', r.id, 'request_created', unit, jsonb_build_object('title', r.title, 'urgency', r.urgency, 'source', p_source),
    NULL, CASE WHEN p_source = 'portal' THEN 'portal' ELSE 'app' END);
  RETURN r;
END $$;

-- The completion rule, one place for every path: an "after" photo and a note.
CREATE FUNCTION app_private.pm_request_missing(p_id uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN NOT EXISTS (SELECT 1 FROM public.app_pm_files x WHERE x.entity = 'request' AND x.entity_id = p_id AND x.item_key = 'after' AND x.removed_at IS NULL) THEN 'photo:after' END],
    NULL) $$;

CREATE FUNCTION public.app_pm_maintenance_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; amt numeric; lim numeric; n integer; why text := app_private.pm_text(p->>'reason', 500); missing text[]; owner_ uuid;
  b jsonb; units jsonb; st text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.maintenance.manage');

  IF p_action = 'request_save' AND app_private.lz_uuid(p->>'id') IS NULL THEN
    IF app_private.lz_uuid(p->>'pm_unit_id') IS NOT NULL AND NOT app_private.pm_sees('pm.properties.view', NULL, app_private.lz_uuid(p->>'pm_unit_id')) THEN
      RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
    END IF;
    r := app_private.pm_request_create(p, CASE WHEN p->>'source' IN ('tenant', 'owner', 'staff', 'inspection', 'call') THEN p->>'source' ELSE 'staff' END,
      app_private.lz_uuid(p->>'reported_by_party_id'));
    RETURN jsonb_build_object('ok', true, 'id', r.id);
  END IF;

  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(coalesce(p->>'request_id', p->>'id')) AND workspace_id = ws FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  IF p_action NOT IN ('reopen') AND r.status IN ('closed', 'cancelled') THEN RAISE EXCEPTION 'request_state: This request is closed' USING ERRCODE = 'WS409'; END IF;

  IF p_action = 'request_save' OR p_action = 'triage' THEN
    IF coalesce(p->>'category', r.category) NOT IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other')
       OR coalesce(p->>'urgency', r.urgency) NOT IN ('emergency', 'high', 'normal', 'low')
       OR (p ? 'cost_bearer' AND coalesce(p->>'cost_bearer', '') NOT IN ('owner', 'tenant', 'office', 'warranty')) THEN
      RAISE EXCEPTION 'request_fields: Choose the kind of repair and how urgent it is' USING ERRCODE = 'WS422';
    END IF;
    IF app_private.lz_uuid(p->>'contractor_party_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z
        WHERE z.id = app_private.lz_uuid(p->>'contractor_party_id') AND z.workspace_id = ws AND z.is_contractor AND z.status = 'active') THEN
      RAISE EXCEPTION 'contractor_not_found: Choose a contractor' USING ERRCODE = 'WS404';
    END IF;
    UPDATE public.app_pm_requests SET category = coalesce(p->>'category', category), urgency = coalesce(p->>'urgency', urgency),
      title = coalesce(app_private.pm_text(p->>'title', 160), title), description = coalesce(app_private.pm_text(p->>'description', 4000), description),
      blocks_letting = coalesce((p->>'blocks_letting')::boolean, blocks_letting), assigned_to = coalesce(app_private.lz_uuid(p->>'assigned_to'), assigned_to),
      contractor_party_id = coalesce(app_private.lz_uuid(p->>'contractor_party_id'), contractor_party_id), cost_bearer = coalesce(p->>'cost_bearer', cost_bearer),
      due_by = coalesce(nullif(p->>'due_by', '')::timestamptz, due_by), status = CASE WHEN status = 'new' THEN 'triaged' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_triaged', r.pm_unit_id, p - 'id' - 'request_id');

  ELSIF p_action = 'quote_add' THEN
    -- A new price or scope is a new version; whatever the last one had, approval included, stays with it.
    amt := app_private.pm_money(p->>'amount');
    IF amt IS NULL THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_text(p->>'scope', 2000) IS NULL THEN RAISE EXCEPTION 'quote_scope: Write what the work covers' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_quotes SET status = 'superseded' WHERE request_id = r.id AND status IN ('submitted', 'approved');
    SELECT coalesce(max(version_no), 0) + 1 INTO n FROM public.app_pm_quotes WHERE request_id = r.id;
    INSERT INTO public.app_pm_quotes(request_id, version_no, contractor_party_id, amount, scope, created_by)
    VALUES (r.id, n, coalesce(app_private.lz_uuid(p->>'contractor_party_id'), r.contractor_party_id), amt, app_private.pm_text(p->>'scope', 2000), actor) RETURNING * INTO qt;
    UPDATE public.app_pm_requests SET status = 'awaiting_approval', version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_added', r.pm_unit_id, jsonb_build_object('version_no', n, 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'id', qt.id, 'version_no', n);

  ELSIF p_action IN ('quote_approve', 'quote_reject') THEN
    PERFORM app_private.pm_require('pm.maintenance.approve');
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'submitted' FOR UPDATE;
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_state: There is no quote waiting for approval' USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'quote_reject' THEN
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_quotes SET status = 'rejected', approved_by = actor, approved_at = now(), decision_reason = why WHERE id = qt.id;
      UPDATE public.app_pm_requests SET status = 'quoting', version = version + 1 WHERE id = r.id;
      PERFORM app_private.pm_log('request', r.id, 'quote_rejected', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no), why);
      RETURN jsonb_build_object('ok', true);
    END IF;
    lim := app_private.pm_request_limit(r);
    st := coalesce(p->>'route', 'office_limit');
    IF st = 'office_limit' THEN
      IF qt.amount > lim THEN RAISE EXCEPTION 'over_office_limit: The office approves up to %; the owner approves this one', lim USING ERRCODE = 'WS409'; END IF;
    ELSIF st = 'owner' THEN
      -- The owner said yes (by phone, message or in person): who, and what proves it.
      owner_ := app_private.lz_uuid(p->>'owner_party_id');
      IF owner_ IS NULL OR r.pm_unit_id IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.pm_unit_owners(r.pm_unit_id)) o WHERE o->>'party_id' = owner_::text) THEN
        RAISE EXCEPTION 'owner_not_owner: Choose one of the unit''s owners' USING ERRCODE = 'WS422';
      END IF;
      IF app_private.pm_text(p->>'evidence', 500) IS NULL THEN RAISE EXCEPTION 'approval_evidence: Write how the owner approved, and when' USING ERRCODE = 'WS422'; END IF;
    ELSIF st = 'emergency' THEN
      IF r.urgency <> 'emergency' THEN RAISE EXCEPTION 'not_emergency: Only an emergency can go past the limit without the owner' USING ERRCODE = 'WS409'; END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why it could not wait for the owner' USING ERRCODE = 'WS422'; END IF;
    ELSE
      RAISE EXCEPTION 'approval_route: Choose how the quote was approved' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_quotes SET status = 'approved', approval_route = st, office_limit = lim, approved_by = actor, approved_by_party_id = owner_,
      approval_evidence = app_private.pm_text(p->>'evidence', 500), approved_at = now(), decision_reason = why WHERE id = qt.id;
    UPDATE public.app_pm_requests SET status = 'approved', version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_approved', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no, 'amount', qt.amount,
      'route', st, 'limit', lim, 'owner', owner_, 'evidence', p->>'evidence'), why);

  ELSIF p_action = 'schedule' THEN
    IF nullif(p->>'scheduled_for', '') IS NULL THEN RAISE EXCEPTION 'request_time: Choose when the work happens' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_requests SET scheduled_for = (p->>'scheduled_for')::timestamptz, status = CASE WHEN status IN ('new', 'triaged', 'approved') THEN 'scheduled' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_scheduled', r.pm_unit_id, jsonb_build_object('at', p->>'scheduled_for'));

  ELSIF p_action = 'photo_link' THEN
    IF coalesce(p->>'item_key', '') NOT IN ('before', 'after', 'evidence') THEN RAISE EXCEPTION 'photo_kind: Choose before, after or evidence' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = app_private.lz_uuid(p->>'file_id')) THEN RAISE EXCEPTION 'file_not_found: Upload the photo again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (ws, 'request', r.id, app_private.lz_uuid(p->>'file_id'), 'photo', p->>'item_key', actor) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('ok', true, 'missing', to_jsonb(app_private.pm_request_missing(r.id)));

  ELSIF p_action = 'complete' THEN
    -- Done is not paid: the bill, if any, comes from the approved quote, separately.
    IF EXISTS (SELECT 1 FROM public.app_pm_quotes z WHERE z.request_id = r.id AND z.status = 'submitted') THEN
      RAISE EXCEPTION 'quote_pending: The current quote is not approved' USING ERRCODE = 'WS409';
    END IF;
    missing := app_private.pm_request_missing(r.id);
    IF app_private.pm_text(p->>'note', 2000) IS NULL THEN missing := array_append(missing, 'note'); END IF;
    IF cardinality(missing) > 0 THEN RAISE EXCEPTION 'completion_evidence: %', array_to_string(missing, ',') USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_requests SET status = 'completed', completion_note = app_private.pm_text(p->>'note', 2000), completed_by = actor, completed_at = now(),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_completed', r.pm_unit_id, jsonb_build_object('note', p->>'note'));

  ELSIF p_action = 'close' THEN
    IF r.status <> 'completed' THEN RAISE EXCEPTION 'request_state: Complete the work first' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_requests SET status = 'closed', closed_by = actor, closed_at = now(), version = version + 1 WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_closed', r.pm_unit_id, '{}');

  ELSIF p_action = 'reopen' THEN
    -- The same fault again: the earlier evidence stays with the request.
    IF r.status NOT IN ('completed', 'closed') THEN RAISE EXCEPTION 'request_state: Only finished work can be reopened' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write what is wrong again' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_requests SET status = 'triaged', reopened = reopened + 1, completed_at = NULL, completed_by = NULL, closed_at = NULL, closed_by = NULL,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_reopened', r.pm_unit_id, '{}', why);

  ELSIF p_action = 'cancel' THEN
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_quotes SET status = 'withdrawn' WHERE request_id = r.id AND status = 'submitted';
    UPDATE public.app_pm_requests SET status = 'cancelled', cancel_reason = why, version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_cancelled', r.pm_unit_id, '{}', why);

  ELSIF p_action = 'bill_from_request' THEN
    -- The supplier's bill, never more than the approved quote: a bigger bill needs a new quote and approval.
    PERFORM app_private.pm_require('pm.finance.manage');
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'approved';
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
    amt := coalesce(app_private.pm_money(p->>'amount'), qt.amount);
    IF amt > qt.amount THEN RAISE EXCEPTION 'bill_over_approved: The bill is more than the approved % ; add a new quote', qt.amount USING ERRCODE = 'WS409'; END IF;
    IF qt.contractor_party_id IS NULL THEN RAISE EXCEPTION 'contractor_not_found: The quote names no contractor' USING ERRCODE = 'WS409'; END IF;
    IF coalesce(r.cost_bearer, '') <> 'owner' THEN RAISE EXCEPTION 'cost_bearer: Only a cost the owner bears is billed to the owner' USING ERRCODE = 'WS409'; END IF;
    units := CASE WHEN r.pm_unit_id IS NOT NULL THEN jsonb_build_array(r.pm_unit_id)
      ELSE (SELECT jsonb_agg(u.id) FROM public.app_pm_units u WHERE u.building_id = r.building_id AND u.status = 'active') END;
    b := public.app_pm_finance_action('bill_save', jsonb_build_object('supplier_party_id', qt.contractor_party_id, 'request_id', r.id, 'amount', amt,
      'bill_date', coalesce(p->>'bill_date', app_private.pm_today()::text), 'basis', CASE WHEN r.pm_unit_id IS NOT NULL THEN 'unit' ELSE 'equal' END,
      'units', units, 'number', p->>'number', 'description', r.title || ' (quote v' || qt.version_no || ')'));
    PERFORM app_private.pm_log('request', r.id, 'bill_made', r.pm_unit_id, jsonb_build_object('bill_id', b->>'id', 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'bill_id', b->>'id');
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- deposits at move-out (PM11)
CREATE FUNCTION app_private.pm_deposit_held(p_lease uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- Held in cash: what the tenant paid onto the deposit, plus an opening deposit carried
  -- over, less what earlier settlements released. An unpaid deposit is not held.
  SELECT coalesce((SELECT sum(a.amount) FROM public.app_pm_allocations a JOIN public.app_pm_dues d ON d.id = a.due_id
           WHERE d.lease_id = p_lease AND d.kind = 'deposit' AND a.reversed_at IS NULL), 0)
       + coalesce((SELECT sum(o.amount) FROM public.app_pm_openings o WHERE o.lease_id = p_lease AND o.kind = 'deposit' AND o.status = 'signed_off'), 0)
       - coalesce((SELECT sum(s.held) FROM public.app_pm_deposit_settlements s WHERE s.lease_id = p_lease AND s.status = 'settled'), 0) $$;

CREATE FUNCTION public.app_pm_deposit_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  l public.app_pm_leases; s public.app_pm_deposit_settlements; held numeric; ded numeric := 0; x jsonb; lines jsonb := '[]'::jsonb; part jsonb; j uuid;
  why text := app_private.pm_text(p->>'reason', 1000); tenant uuid; on_ date;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_money_on();

  IF p_action = 'propose' THEN
    PERFORM app_private.pm_require('pm.rent.record');
    SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
    IF l.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
    IF l.status NOT IN ('ended', 'terminated') OR l.moved_out_at IS NULL THEN RAISE EXCEPTION 'move_out_open: The deposit is settled after the move-out' USING ERRCODE = 'WS409'; END IF;
    held := app_private.pm_deposit_held(l.id);
    IF held <= 0 THEN RAISE EXCEPTION 'no_deposit: No deposit is held for this lease' USING ERRCODE = 'WS409'; END IF;
    IF jsonb_typeof(coalesce(p->'deductions', '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'deposit_deductions: Unknown deductions' USING ERRCODE = 'WS422'; END IF;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(p->'deductions', '[]'::jsonb)) v LOOP
      -- Each deduction names its reason and what proves it.
      IF app_private.pm_money(x->>'amount') IS NULL OR app_private.pm_money(x->>'amount') <= 0 OR app_private.pm_text(x->>'reason', 500) IS NULL
         OR (jsonb_array_length(coalesce(x->'evidence', '[]'::jsonb)) = 0 AND app_private.lz_uuid(x->>'request_id') IS NULL) THEN
        RAISE EXCEPTION 'deduction_evidence: Each deduction needs an amount, a reason and its evidence' USING ERRCODE = 'WS422';
      END IF;
      ded := ded + app_private.pm_money(x->>'amount');
    END LOOP;
    IF ded > held THEN RAISE EXCEPTION 'deduction_over: The deductions are more than the % held', held USING ERRCODE = 'WS409'; END IF;
    BEGIN
      INSERT INTO public.app_pm_deposit_settlements(workspace_id, lease_id, held, deductions, refund, proposed_by)
      VALUES (ws, l.id, held, coalesce(p->'deductions', '[]'::jsonb), held - ded, actor) RETURNING * INTO s;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'deposit_open: This lease already has a deposit settlement in progress' USING ERRCODE = 'WS409';
    END;
    PERFORM app_private.pm_log('deposit', s.id, 'deposit_proposed', l.pm_unit_id, jsonb_build_object('held', held, 'deductions', ded, 'refund', held - ded));
    RETURN jsonb_build_object('ok', true, 'id', s.id, 'held', held, 'refund', held - ded);
  END IF;

  SELECT * INTO s FROM public.app_pm_deposit_settlements WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'deposit_not_found: This settlement is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = s.lease_id;

  IF p_action = 'approve' THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    IF s.status <> 'proposed' THEN RAISE EXCEPTION 'deposit_state: Only a proposed settlement can be approved' USING ERRCODE = 'WS409'; END IF;
    IF s.proposed_by = actor AND NOT app_private.is_system_owner() THEN RAISE EXCEPTION 'four_eyes: Someone else approves what you proposed' USING ERRCODE = 'WS403'; END IF;
    UPDATE public.app_pm_deposit_settlements SET status = 'approved', approved_by = actor, approved_at = now() WHERE id = s.id;
    PERFORM app_private.pm_log('deposit', s.id, 'deposit_approved', l.pm_unit_id, '{}');

  ELSIF p_action = 'dispute' THEN
    -- The tenant contests it: everything stays held until it is resolved.
    PERFORM app_private.pm_require('pm.rent.record');
    IF s.status NOT IN ('proposed', 'approved') THEN RAISE EXCEPTION 'deposit_state: This settlement cannot be disputed now' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write what the tenant disputes' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_deposit_settlements SET status = 'disputed', dispute_reason = why WHERE id = s.id;
    PERFORM app_private.pm_log('deposit', s.id, 'deposit_disputed', l.pm_unit_id, '{}', why);

  ELSIF p_action = 'cancel' THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    IF s.status NOT IN ('proposed', 'approved', 'disputed') THEN RAISE EXCEPTION 'deposit_state: A settled deposit is corrected by an adjustment' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_deposit_settlements SET status = 'cancelled', cancel_reason = why WHERE id = s.id;
    PERFORM app_private.pm_log('deposit', s.id, 'deposit_cancelled', l.pm_unit_id, '{}', why);

  ELSIF p_action = 'settle' THEN
    -- Records the refund the company paid, and moves the deductions to the owners.
    PERFORM app_private.pm_require('pm.finance.manage');
    IF s.status <> 'approved' THEN RAISE EXCEPTION 'deposit_state: Approve the settlement first' USING ERRCODE = 'WS409'; END IF;
    IF s.refund > 0 AND app_private.pm_text(p->>'reference', 120) IS NULL THEN RAISE EXCEPTION 'payment_reference: Write the refund transfer''s reference' USING ERRCODE = 'WS422'; END IF;
    held := app_private.pm_deposit_held(l.id);
    IF held <> s.held THEN RAISE EXCEPTION 'stale: The deposit held changed since this was proposed; propose it again' USING ERRCODE = 'WS409'; END IF;
    on_ := coalesce(app_private.pm_date(p->>'paid_on'), app_private.pm_today());
    tenant := app_private.pm_tenant_of(l.id);
    lines := jsonb_build_array(jsonb_build_object('account', 'deposits_held', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', s.held));
    IF s.refund > 0 THEN lines := lines || jsonb_build_array(jsonb_build_object('account', 'office_cash', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', s.refund)); END IF;
    IF s.held - s.refund > 0 THEN
      FOR part IN SELECT v FROM jsonb_array_elements(app_private.pm_owner_split(l.pm_unit_id, on_, s.held - s.refund)) v LOOP
        lines := lines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', part->>'party_id', 'pm_unit_id', l.pm_unit_id,
          'lease_id', l.id, 'credit', part->>'amount', 'basis', part));
      END LOOP;
    END IF;
    j := app_private.pm_post('deposit_settlement', s.id, on_, 'Deposit settled', lines);
    UPDATE public.app_pm_deposit_settlements SET status = 'settled', settled_on = on_, reference = app_private.pm_text(p->>'reference', 120), journal_id = j, settled_by = actor WHERE id = s.id;
    PERFORM app_private.pm_log('deposit', s.id, 'deposit_settled', l.pm_unit_id, jsonb_build_object('refund', s.refund, 'deducted', s.held - s.refund));
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.app_pm_deposits() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  RETURN coalesce((SELECT jsonb_agg((to_jsonb(s) - 'workspace_id') || jsonb_build_object('lease', l.number,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id)) ORDER BY s.proposed_at DESC)
    FROM public.app_pm_deposit_settlements s JOIN public.app_pm_leases l ON l.id = s.lease_id
    WHERE s.workspace_id = app_private.pm_ws() AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION app_private.pm_request_visible(public.app_pm_requests), app_private.pm_request_limit(public.app_pm_requests),
  app_private.pm_request_row(public.app_pm_requests), app_private.pm_request_create(jsonb, text, uuid), app_private.pm_request_missing(uuid),
  app_private.pm_deposit_held(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_maintenance(jsonb), public.app_pm_request(uuid), public.app_pm_maintenance_action(text, jsonb),
  public.app_pm_deposit_action(text, jsonb), public.app_pm_deposits() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_maintenance(jsonb), public.app_pm_request(uuid), public.app_pm_maintenance_action(text, jsonb),
  public.app_pm_deposit_action(text, jsonb), public.app_pm_deposits() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
