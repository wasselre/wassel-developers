-- Property management, stage 2: leasing (owner, 2026-11-02; docs/property-management.md).
--
-- From an enquiry to a tenant moving in, without typing the unit or the people twice:
-- enquiries (from the website, WhatsApp, a call or a Sales client), viewings, applications,
-- and leases with versions. A version is drafted, submitted and approved; an amendment is a
-- new version, so nothing already agreed is rewritten. Two leases never hold one unit on
-- the same day, and a lease is approved only under an agreement that lets the office sign.
--
-- The Ejar contract number is typed by a named person and kept as typed (ejar_source
-- 'typed'), never shown as confirmed by Ejar: there is no Ejar connection yet (stage 5).
--
-- The end of a lease is not the end of a tenancy (scenario PM22). Ending a lease changes
-- no other state. The tenant moving out (keys back) makes the unit vacant; a completed
-- move-out inspection sets its readiness. Until both happen the unit cannot be made ready
-- or published, whatever the dates say. Move-in needs a completed move-in inspection.
--
-- Inspections run from versioned checklists: a photo an item requires must be attached
-- before the inspection completes (PM10), and a template change makes a new version that
-- running inspections do not see.
--
-- A tenant, owner or rental enquirer is the property office's to answer: the buyer
-- assistant's one check (wa_agent_block) gains the reason 'property_contact' (PM15), and
-- its follow-ups stop at once for such a person. Nothing changes for anyone else.
--
-- The portfolio import (preview, apply, revert) lives here because it brings leases too.
-- Additive and backward compatible apart from those two patched assistant functions,
-- which keep every existing reason as it was.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_pm_enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  pm_unit_id uuid REFERENCES public.app_pm_units(id),
  party_id uuid REFERENCES public.app_pm_parties(id),
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  phone text CHECK (phone ~ '^[0-9]{8,16}$'),
  source text NOT NULL CHECK (source IN ('website', 'whatsapp', 'phone', 'walk_in', 'referral', 'sales', 'other')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'viewing', 'applied', 'won', 'lost')),
  budget numeric(14,2) CHECK (budget >= 0),
  bedrooms integer CHECK (bedrooms BETWEEN 0 AND 50),
  move_by date,
  assigned_to uuid REFERENCES public.users(id) ON DELETE SET NULL,
  next_step_at timestamptz,
  lost_reason text CHECK (char_length(lost_reason) <= 500),
  notes text CHECK (char_length(notes) <= 2000),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_pm_enquiries_open ON public.app_pm_enquiries(workspace_id, status, next_step_at);
CREATE INDEX app_pm_enquiries_party ON public.app_pm_enquiries(party_id) WHERE party_id IS NOT NULL;

CREATE TABLE public.app_pm_viewings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  enquiry_id uuid NOT NULL REFERENCES public.app_pm_enquiries(id),
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done', 'no_show', 'cancelled')),
  outcome text CHECK (char_length(outcome) <= 1000),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_pm_viewings_unit ON public.app_pm_viewings(pm_unit_id, at);

CREATE TABLE public.app_pm_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  enquiry_id uuid REFERENCES public.app_pm_enquiries(id),
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  annual_rent numeric(14,2) NOT NULL CHECK (annual_rent > 0),
  payment_cycle text NOT NULL CHECK (payment_cycle IN ('monthly', 'quarterly', 'semiannual', 'annual')),
  starts_on date NOT NULL,
  months integer NOT NULL CHECK (months BETWEEN 1 AND 120),
  notes text CHECK (char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'withdrawn')),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_pm_applications_unit ON public.app_pm_applications(pm_unit_id, status);

CREATE TABLE public.app_pm_leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 40),
  application_id uuid REFERENCES public.app_pm_applications(id),
  -- draft → approved (a version is approved) → active (started) → ended / terminated;
  -- a draft that never started is cancelled.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'active', 'ended', 'terminated', 'cancelled')),
  current_version_id uuid,
  starts_on date,
  ends_on date,
  -- Typed by a person, or brought by an import; never "confirmed" until stage 5.
  ejar_number text CHECK (ejar_number ~ '^[0-9A-Za-z-]{5,30}$'),
  ejar_source text CHECK (ejar_source IN ('typed', 'imported')),
  ejar_entered_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ejar_entered_at timestamptz,
  moved_in_at timestamptz,
  moved_in_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ended_on date,
  end_reason text CHECK (char_length(end_reason) <= 500),
  ended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  moved_out_at timestamptz,
  moved_out_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  keys_returned boolean NOT NULL DEFAULT false,
  imported boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((ejar_number IS NULL) = (ejar_source IS NULL)));
CREATE UNIQUE INDEX app_pm_leases_number ON public.app_pm_leases(workspace_id, lower(number));
CREATE INDEX app_pm_leases_unit ON public.app_pm_leases(pm_unit_id, status);

CREATE TABLE public.app_pm_lease_parties (
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id) ON DELETE CASCADE,
  party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  role text NOT NULL CHECK (role IN ('tenant', 'guarantor', 'representative')),
  PRIMARY KEY (lease_id, party_id, role));
CREATE INDEX app_pm_lease_parties_party ON public.app_pm_lease_parties(party_id);

CREATE TABLE public.app_pm_lease_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id) ON DELETE CASCADE,
  version_no integer NOT NULL CHECK (version_no >= 1),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  annual_rent numeric(14,2) NOT NULL CHECK (annual_rent > 0),
  payment_cycle text NOT NULL CHECK (payment_cycle IN ('monthly', 'quarterly', 'semiannual', 'annual')),
  deposit numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  service_charge numeric(14,2) NOT NULL DEFAULT 0 CHECK (service_charge >= 0),
  -- VAT on rent (commercial leases). NULL: none recorded.
  vat_percent numeric(5,2) CHECK (vat_percent BETWEEN 0 AND 100),
  terms_note text CHECK (char_length(terms_note) <= 4000),
  -- Why this version exists, when it amends an earlier one.
  reason text CHECK (char_length(reason) <= 500),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'superseded')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  UNIQUE (lease_id, version_no),
  CHECK (ends_on > starts_on));
ALTER TABLE public.app_pm_leases ADD CONSTRAINT app_pm_leases_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES public.app_pm_lease_versions(id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.app_pm_inspection_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  kind text NOT NULL CHECK (kind IN ('move_in', 'move_out', 'routine')),
  version_no integer NOT NULL CHECK (version_no >= 1),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 120),
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 120),
  -- [{"key","label_ar","label_en","photo_required":bool,"reading":bool}]
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, kind, version_no));
CREATE UNIQUE INDEX app_pm_inspection_templates_active ON public.app_pm_inspection_templates(workspace_id, kind) WHERE status = 'active';

CREATE TABLE public.app_pm_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  lease_id uuid REFERENCES public.app_pm_leases(id),
  kind text NOT NULL CHECK (kind IN ('move_in', 'move_out', 'routine')),
  template_id uuid NOT NULL REFERENCES public.app_pm_inspection_templates(id),
  template_version integer NOT NULL,
  -- The checklist as it stood when the inspection started.
  items jsonb NOT NULL,
  -- {"<item key>": {"condition": "good|fair|damaged|missing|not_applicable", "note": "...", "reading": "..."}}
  results jsonb NOT NULL DEFAULT '{}'::jsonb,
  keys_count integer CHECK (keys_count BETWEEN 0 AND 100),
  -- A move-out inspection says what the unit needs next.
  outcome text CHECK (outcome IN ('ready', 'cleaning', 'repair')),
  notes text CHECK (char_length(notes) <= 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'cancelled')),
  started_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  completed_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  version integer NOT NULL DEFAULT 1);
CREATE INDEX app_pm_inspections_unit ON public.app_pm_inspections(pm_unit_id, started_at DESC);
CREATE INDEX app_pm_inspections_lease ON public.app_pm_inspections(lease_id, kind) WHERE lease_id IS NOT NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_pm_enquiries', 'app_pm_viewings', 'app_pm_applications', 'app_pm_leases', 'app_pm_lease_parties',
    'app_pm_lease_versions', 'app_pm_inspection_templates', 'app_pm_inspections'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- The checklists every company starts with; a company changes them in its settings.
INSERT INTO public.app_pm_inspection_templates(workspace_id, kind, version_no, name_ar, name_en, items)
SELECT w.id, v.kind, 1, v.ar, v.en, v.items::jsonb FROM public.app_workspaces w, (VALUES
  ('move_in', 'فحص الاستلام', 'Move-in inspection', '[
    {"key":"entrance","label_ar":"المدخل والباب","label_en":"Entrance and door","photo_required":true,"reading":false},
    {"key":"living","label_ar":"الصالة","label_en":"Living room","photo_required":true,"reading":false},
    {"key":"kitchen","label_ar":"المطبخ","label_en":"Kitchen","photo_required":true,"reading":false},
    {"key":"bathrooms","label_ar":"دورات المياه","label_en":"Bathrooms","photo_required":true,"reading":false},
    {"key":"bedrooms","label_ar":"غرف النوم","label_en":"Bedrooms","photo_required":true,"reading":false},
    {"key":"ac","label_ar":"المكيفات","label_en":"Air conditioners","photo_required":false,"reading":false},
    {"key":"electricity_meter","label_ar":"عداد الكهرباء","label_en":"Electricity meter","photo_required":true,"reading":true},
    {"key":"water_meter","label_ar":"عداد المياه","label_en":"Water meter","photo_required":true,"reading":true}]'),
  ('move_out', 'فحص التسليم', 'Move-out inspection', '[
    {"key":"entrance","label_ar":"المدخل والباب","label_en":"Entrance and door","photo_required":true,"reading":false},
    {"key":"living","label_ar":"الصالة","label_en":"Living room","photo_required":true,"reading":false},
    {"key":"kitchen","label_ar":"المطبخ","label_en":"Kitchen","photo_required":true,"reading":false},
    {"key":"bathrooms","label_ar":"دورات المياه","label_en":"Bathrooms","photo_required":true,"reading":false},
    {"key":"bedrooms","label_ar":"غرف النوم","label_en":"Bedrooms","photo_required":true,"reading":false},
    {"key":"ac","label_ar":"المكيفات","label_en":"Air conditioners","photo_required":false,"reading":false},
    {"key":"electricity_meter","label_ar":"عداد الكهرباء","label_en":"Electricity meter","photo_required":true,"reading":true},
    {"key":"water_meter","label_ar":"عداد المياه","label_en":"Water meter","photo_required":true,"reading":true}]'),
  ('routine', 'فحص دوري', 'Routine inspection', '[
    {"key":"general","label_ar":"الحالة العامة","label_en":"General condition","photo_required":false,"reading":false},
    {"key":"safety","label_ar":"السلامة","label_en":"Safety","photo_required":false,"reading":false}]')
) v(kind, ar, en, items)
WHERE w.kind = 'property'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- lease state on the unit
-- The unit's lease state follows its leases: active, then pending (approved), then draft,
-- then ended. Kept on the unit so every list reads it without joining leases.
CREATE FUNCTION app_private.pm_refresh_lease_state(p_unit uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st text;
BEGIN
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status = 'active') THEN 'active'
    WHEN EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status = 'approved') THEN 'pending'
    WHEN EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status = 'draft') THEN 'draft'
    WHEN EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status IN ('ended', 'terminated')) THEN 'ended'
    ELSE 'none' END INTO st;
  UPDATE public.app_pm_units SET lease_state = st, version = version + 1, updated_at = now() WHERE id = p_unit AND lease_state IS DISTINCT FROM st;
  RETURN st;
END $$;

-- The last lease that ended on the unit, if its move-out is not finished.
CREATE FUNCTION app_private.pm_open_move_out(p_unit uuid) RETURNS public.app_pm_leases
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.* FROM public.app_pm_leases l
   WHERE l.pm_unit_id = p_unit AND l.status IN ('ended', 'terminated') AND l.moved_in_at IS NOT NULL
     AND (l.moved_out_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_inspections i
           WHERE i.lease_id = l.id AND i.kind = 'move_out' AND i.status = 'completed'))
   ORDER BY coalesce(l.ended_on, l.ends_on) DESC LIMIT 1 $$;

-- The portfolio's blockers plus the leasing ones (PM22).
CREATE OR REPLACE FUNCTION app_private.pm_state_blockers(p_unit uuid, p_field text, p_value text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.app_pm_units; out text[] := '{}'; terms jsonb; open_ public.app_pm_leases;
BEGIN
  SELECT * INTO u FROM public.app_pm_units WHERE id = p_unit;
  open_ := app_private.pm_open_move_out(p_unit);
  IF p_field = 'occupancy' AND p_value = 'vacant' THEN
    IF EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.pm_unit_id = p_unit AND l.status = 'active' AND l.moved_in_at IS NOT NULL) THEN
      out := array_append(out, 'lease_active');
    END IF;
  ELSIF p_field = 'readiness' AND p_value = 'ready' THEN
    IF u.occupancy <> 'vacant' THEN out := array_append(out, 'not_vacant'); END IF;
    IF u.keys_with NOT IN ('office', 'owner') THEN out := array_append(out, 'keys_not_returned'); END IF;
    IF open_.id IS NOT NULL AND open_.moved_out_at IS NULL THEN out := array_append(out, 'move_out_open'); END IF;
    IF open_.id IS NOT NULL THEN out := array_append(out, 'move_out_inspection_missing'); END IF;
  ELSIF p_field = 'marketing' AND p_value = 'approved' THEN
    terms := app_private.pm_unit_agreement(p_unit)->'terms';
    IF terms IS NULL THEN out := array_append(out, 'no_agreement');
    ELSIF NOT coalesce((terms->>'can_market')::boolean, false) THEN out := array_append(out, 'no_marketing_authority'); END IF;
  ELSIF p_field = 'marketing' AND p_value = 'published' THEN
    IF u.marketing NOT IN ('approved', 'paused') THEN out := array_append(out, 'not_approved_for_marketing'); END IF;
    IF u.occupancy <> 'vacant' THEN out := array_append(out, 'not_vacant'); END IF;
    IF u.readiness <> 'ready' THEN out := array_append(out, 'not_ready'); END IF;
    IF open_.id IS NOT NULL THEN out := array_append(out, 'move_out_open'); END IF;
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
  RETURN out;
END $$;

-- People gain tenant, guarantor and applicant roles from leases and applications.
CREATE OR REPLACE FUNCTION app_private.pm_party_roles(p_party uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p_party
      AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())) THEN 'owner' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
      WHERE lp.party_id = p_party AND lp.role = 'tenant' AND l.status IN ('draft', 'approved', 'active')) THEN 'tenant' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
      WHERE lp.party_id = p_party AND lp.role = 'guarantor' AND l.status IN ('draft', 'approved', 'active')) THEN 'guarantor' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.app_pm_applications a WHERE a.party_id = p_party AND a.status = 'submitted')
      OR EXISTS (SELECT 1 FROM public.app_pm_enquiries e WHERE e.party_id = p_party AND e.status NOT IN ('won', 'lost')) THEN 'applicant' END,
    CASE WHEN (SELECT is_contractor FROM public.app_pm_parties WHERE id = p_party) THEN 'contractor' END,
    CASE WHEN (SELECT client_id FROM public.app_pm_parties WHERE id = p_party) IS NOT NULL THEN 'buyer' END], NULL) $$;

CREATE OR REPLACE FUNCTION app_private.pm_party_visible(p_party public.app_pm_parties) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.pm_scope('pm.parties.view') = 'all' THEN RETURN true; END IF;
  IF app_private.pm_scope('pm.parties.view') = 'none' THEN RETURN false; END IF;
  IF p_party.created_by = app_private.pm_actor() THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', NULL, o.pm_unit_id))
      OR EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
                  WHERE lp.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', NULL, l.pm_unit_id))
      OR EXISTS (SELECT 1 FROM public.app_pm_enquiries e WHERE e.party_id = p_party.id AND app_private.pm_sees('pm.parties.view', e.assigned_to, e.pm_unit_id));
END $$;

-- ---------------------------------------------------------------- the buyer assistant leaves property contacts alone (PM15)
-- Someone with a live lease, a share in a unit, or an open rental enquiry or application.
CREATE FUNCTION app_private.pm_property_contact(p_client uuid, p_chat text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_pm_parties p
    WHERE p.status = 'active'
      AND ((p_client IS NOT NULL AND p.client_id = p_client)
        OR (p.phone IS NOT NULL AND p_chat ~ '^[0-9]{8,15}@c\.us$' AND p.phone = public.ksa_phone_canon(split_part(p_chat, '@', 1))))
      AND (EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
                    WHERE lp.party_id = p.id AND l.status IN ('draft', 'approved', 'active'))
        OR EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p.id AND (o.effective_to IS NULL OR o.effective_to >= current_date))
        OR EXISTS (SELECT 1 FROM public.app_pm_applications a WHERE a.party_id = p.id AND a.status = 'submitted')
        OR EXISTS (SELECT 1 FROM public.app_pm_enquiries e WHERE e.party_id = p.id AND e.status NOT IN ('won', 'lost')))) $$;
REVOKE ALL ON FUNCTION app_private.pm_property_contact(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- After a stop (which keeps its own reason), before everything else.
SELECT pg_temp.fn_patch('app_private.wa_agent_block(text,text,timestamptz,boolean,boolean)',
  $p$ IF c.status='paused' THEN RETURN 'paused'; END IF;$p$,
  $p$ -- A tenant, owner or rental enquirer is the property office's to answer (PM15).
 IF app_private.pm_property_contact(c.client_id,p_chat) THEN RETURN 'property_contact'; END IF;
 IF c.status='paused' THEN RETURN 'paused'; END IF;$p$);

-- Their follow-ups end at once instead of waiting two days to expire.
SELECT pg_temp.fn_patch('app_private.wa_agent_followup_tick(integer)',
  $p$IF why IN ('human','paused','opted_out','reply_cap') THEN$p$,
  $p$IF why IN ('human','paused','opted_out','reply_cap','property_contact') THEN$p$);

-- ---------------------------------------------------------------- reads
CREATE FUNCTION app_private.pm_lease_visible(p_lease public.app_pm_leases) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_sees('pm.leasing.view', p_lease.created_by, p_lease.pm_unit_id) $$;

CREATE FUNCTION app_private.pm_lease_row(l public.app_pm_leases) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status, 'starts_on', l.starts_on, 'ends_on', l.ends_on,
    'pm_unit_id', l.pm_unit_id, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
    'tenants', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'role', lp.role, 'phone', p.phone)
       ORDER BY lp.role DESC, p.id), '[]'::jsonb) FROM public.app_pm_lease_parties lp JOIN public.app_pm_parties p ON p.id = lp.party_id WHERE lp.lease_id = l.id),
    'current', (SELECT to_jsonb(v) - 'lease_id' FROM public.app_pm_lease_versions v WHERE v.id = l.current_version_id),
    'ejar', CASE WHEN l.ejar_number IS NULL THEN NULL ELSE jsonb_build_object('number', l.ejar_number, 'source', l.ejar_source,
      'entered_by', app_private.pm_user_name(l.ejar_entered_by), 'entered_at', l.ejar_entered_at) END,
    'moved_in_at', l.moved_in_at, 'moved_out_at', l.moved_out_at, 'keys_returned', l.keys_returned,
    'ended_on', l.ended_on, 'end_reason', l.end_reason, 'imported', l.imported, 'version', l.version, 'updated_at', l.updated_at) $$;

CREATE FUNCTION public.app_pm_leasing(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb);
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  RETURN jsonb_build_object(
    'enquiries', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'phone', e.phone, 'source', e.source, 'status', e.status,
        'pm_unit_id', e.pm_unit_id, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = e.pm_unit_id),
        'party_id', e.party_id, 'client_id', e.client_id, 'budget', e.budget, 'bedrooms', e.bedrooms, 'move_by', e.move_by,
        'assigned_to', app_private.pm_user_name(e.assigned_to), 'next_step_at', e.next_step_at, 'lost_reason', e.lost_reason, 'notes', e.notes,
        'created_at', e.created_at, 'version', e.version) ORDER BY e.next_step_at NULLS LAST, e.created_at DESC), '[]'::jsonb)
      FROM public.app_pm_enquiries e WHERE e.workspace_id = app_private.pm_ws()
        AND (coalesce(f->>'closed', '') = 'true' OR e.status NOT IN ('won', 'lost'))
        AND app_private.pm_sees('pm.leasing.view', e.assigned_to, e.pm_unit_id)),
    'viewings', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'enquiry_id', v.enquiry_id, 'pm_unit_id', v.pm_unit_id,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = v.pm_unit_id),
        'name', (SELECT e.name FROM public.app_pm_enquiries e WHERE e.id = v.enquiry_id), 'at', v.at, 'status', v.status, 'outcome', v.outcome)
        ORDER BY v.at), '[]'::jsonb)
      FROM public.app_pm_viewings v JOIN public.app_pm_enquiries e ON e.id = v.enquiry_id
      WHERE v.workspace_id = app_private.pm_ws() AND (v.status = 'booked' OR v.at > now() - interval '30 days')
        AND app_private.pm_sees('pm.leasing.view', e.assigned_to, v.pm_unit_id)),
    'applications', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'enquiry_id', a.enquiry_id, 'pm_unit_id', a.pm_unit_id,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = a.pm_unit_id),
        'party', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = a.party_id),
        'annual_rent', a.annual_rent, 'payment_cycle', a.payment_cycle, 'starts_on', a.starts_on, 'months', a.months, 'status', a.status,
        'decision_reason', a.decision_reason, 'created_at', a.created_at,
        'lease_id', (SELECT l.id FROM public.app_pm_leases l WHERE l.application_id = a.id ORDER BY l.created_at DESC LIMIT 1))
        ORDER BY a.created_at DESC), '[]'::jsonb)
      FROM public.app_pm_applications a WHERE a.workspace_id = app_private.pm_ws()
        AND (a.status = 'submitted' OR a.created_at > now() - interval '60 days')
        AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id)),
    'leases', (SELECT coalesce(jsonb_agg(app_private.pm_lease_row(l) ORDER BY l.status, l.starts_on DESC NULLS FIRST, l.number), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = app_private.pm_ws()
        AND (nullif(f->>'unit', '') IS NULL OR l.pm_unit_id::text = f->>'unit')
        AND (coalesce(f->>'closed', '') = 'true' OR nullif(f->>'unit', '') IS NOT NULL OR l.status IN ('draft', 'approved', 'active')
          OR (l.status IN ('ended', 'terminated') AND (l.moved_out_at IS NULL OR l.ended_on > app_private.pm_today() - 60)))
        AND app_private.pm_lease_visible(l)),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.leasing.manage'), 'approve', app_private.pm_holds('pm.leases.approve'),
      'ejar', app_private.pm_holds('pm.ejar.record'), 'inspect', app_private.pm_holds('pm.inspections.manage')));
END $$;

CREATE FUNCTION public.app_pm_lease(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases;
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN app_private.pm_lease_row(l) || jsonb_build_object(
    'versions', (SELECT coalesce(jsonb_agg((to_jsonb(v) - 'lease_id') || jsonb_build_object('decider', app_private.pm_user_name(v.decided_by))
       ORDER BY v.version_no DESC), '[]'::jsonb) FROM public.app_pm_lease_versions v WHERE v.lease_id = l.id),
    'inspections', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'status', i.status, 'started_at', i.started_at,
       'completed_at', i.completed_at, 'outcome', i.outcome) ORDER BY i.started_at DESC), '[]'::jsonb) FROM public.app_pm_inspections i WHERE i.lease_id = l.id),
    'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'kind', x.kind, 'name', fi.original_name, 'added_at', x.added_at)
       ORDER BY x.added_at DESC), '[]'::jsonb) FROM public.app_pm_files x JOIN public.files fi ON fi.id = x.file_id
       WHERE x.entity = 'lease' AND x.entity_id = l.id AND x.removed_at IS NULL),
    'unit_states', (SELECT jsonb_build_object('occupancy', u.occupancy, 'readiness', u.readiness, 'marketing', u.marketing, 'keys_with', u.keys_with)
       FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.leasing.manage'), 'approve', app_private.pm_holds('pm.leases.approve'),
      'ejar', app_private.pm_holds('pm.ejar.record'), 'inspect', app_private.pm_holds('pm.inspections.manage')));
END $$;

-- ---------------------------------------------------------------- writes: leasing
CREATE FUNCTION app_private.pm_version_check(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE starts date := app_private.pm_date(p->>'starts_on'); ends date := app_private.pm_date(p->>'ends_on'); rent numeric := app_private.pm_money(p->>'annual_rent');
  cyc text := coalesce(p->>'payment_cycle', ''); dep numeric := app_private.pm_money(coalesce(nullif(p->>'deposit', ''), '0'));
  svc numeric := app_private.pm_money(coalesce(nullif(p->>'service_charge', ''), '0')); vat numeric := app_private.pm_num(p->>'vat_percent');
BEGIN
  IF starts IS NULL OR ends IS NULL THEN RAISE EXCEPTION 'lease_dates: Choose the start and end dates' USING ERRCODE = 'WS422'; END IF;
  IF ends <= starts THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
  IF ends > starts + interval '10 years' THEN RAISE EXCEPTION 'lease_dates: A lease runs for at most ten years' USING ERRCODE = 'WS422'; END IF;
  IF rent IS NULL OR rent <= 0 THEN RAISE EXCEPTION 'lease_rent: Write the yearly rent in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
  IF cyc NOT IN ('monthly', 'quarterly', 'semiannual', 'annual') THEN RAISE EXCEPTION 'lease_cycle: Choose how often rent is paid' USING ERRCODE = 'WS422'; END IF;
  IF dep IS NULL OR svc IS NULL THEN RAISE EXCEPTION 'lease_amounts: Write the amounts in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
  IF nullif(btrim(coalesce(p->>'vat_percent', '')), '') IS NOT NULL AND (vat IS NULL OR vat NOT BETWEEN 0 AND 100) THEN
    RAISE EXCEPTION 'terms_vat: VAT is 0 to 100 percent' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('starts_on', starts, 'ends_on', ends, 'annual_rent', rent, 'payment_cycle', cyc, 'deposit', dep, 'service_charge', svc,
    'vat_percent', vat, 'terms_note', app_private.pm_text(p->>'terms_note', 4000));
END $$;

-- No two leases hold one unit on the same day (approved or running ones).
CREATE FUNCTION app_private.pm_lease_overlap(p_unit uuid, p_lease uuid, p_from date, p_to date) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.number FROM public.app_pm_leases l
   WHERE l.pm_unit_id = p_unit AND l.id <> p_lease AND l.status IN ('approved', 'active')
     AND l.starts_on <= p_to AND coalesce(l.ended_on, l.ends_on) >= p_from
   ORDER BY l.starts_on LIMIT 1 $$;

CREATE FUNCTION app_private.pm_lease_create(p_unit uuid, p_number text, p_tenant uuid, p_terms jsonb, p_application uuid, p_source text DEFAULT 'app') RETURNS public.app_pm_leases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v uuid; actor uuid := app_private.pm_actor();
BEGIN
  BEGIN
    INSERT INTO public.app_pm_leases(workspace_id, pm_unit_id, number, application_id, starts_on, ends_on, created_by, updated_by)
    VALUES (app_private.pm_ws(), p_unit, p_number, p_application, (p_terms->>'starts_on')::date, (p_terms->>'ends_on')::date, actor, actor) RETURNING * INTO l;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'lease_duplicate: Another lease has this number' USING ERRCODE = 'WS409';
  END;
  INSERT INTO public.app_pm_lease_parties(lease_id, party_id, role) VALUES (l.id, p_tenant, 'tenant');
  INSERT INTO public.app_pm_lease_versions(lease_id, version_no, starts_on, ends_on, annual_rent, payment_cycle, deposit, service_charge, vat_percent, terms_note, created_by)
  VALUES (l.id, 1, (p_terms->>'starts_on')::date, (p_terms->>'ends_on')::date, (p_terms->>'annual_rent')::numeric, p_terms->>'payment_cycle',
    (p_terms->>'deposit')::numeric, (p_terms->>'service_charge')::numeric, (p_terms->>'vat_percent')::numeric, p_terms->>'terms_note', actor) RETURNING id INTO v;
  UPDATE public.app_pm_leases SET current_version_id = v WHERE id = l.id RETURNING * INTO l;
  PERFORM app_private.pm_refresh_lease_state(p_unit);
  PERFORM app_private.pm_log('lease', l.id, 'lease_drafted', p_unit, p_terms || jsonb_build_object('number', p_number, 'tenant', p_tenant), NULL, p_source);
  RETURN l;
END $$;

-- Approving a version makes it the lease's terms; the one before it is superseded.
CREATE FUNCTION app_private.pm_version_approve(p_lease uuid, p_version uuid, p_source text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v public.app_pm_lease_versions; clash text; terms jsonb;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease FOR UPDATE;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = p_version AND lease_id = p_lease FOR UPDATE;
  PERFORM app_private.pm_lock_unit(l.pm_unit_id);
  clash := app_private.pm_lease_overlap(l.pm_unit_id, l.id, v.starts_on, v.ends_on);
  IF clash IS NOT NULL THEN RAISE EXCEPTION 'lease_overlap: Lease % already holds this unit on some of these days', clash USING ERRCODE = 'WS409'; END IF;
  IF p_source = 'app' THEN
    terms := app_private.pm_unit_agreement(l.pm_unit_id, v.starts_on)->'terms';
    IF terms IS NULL OR NOT coalesce((terms->>'can_sign_leases')::boolean, false) THEN
      RAISE EXCEPTION 'no_lease_authority: No active agreement lets the office sign leases for this unit' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  UPDATE public.app_pm_lease_versions SET status = 'superseded' WHERE lease_id = l.id AND status = 'approved' AND id <> v.id;
  UPDATE public.app_pm_lease_versions SET status = 'approved', decided_by = app_private.pm_actor(), decided_at = now() WHERE id = v.id;
  UPDATE public.app_pm_leases SET current_version_id = v.id, starts_on = v.starts_on, ends_on = v.ends_on,
    status = CASE WHEN status = 'draft' THEN 'approved' ELSE status END, version = version + 1, updated_by = app_private.pm_actor(), updated_at = now()
   WHERE id = l.id;
  PERFORM app_private.pm_refresh_lease_state(l.pm_unit_id);
  PERFORM app_private.pm_log('lease', l.id, 'version_approved', l.pm_unit_id, jsonb_build_object('version_no', v.version_no, 'annual_rent', v.annual_rent,
    'starts_on', v.starts_on, 'ends_on', v.ends_on), v.reason, p_source);
END $$;

CREATE FUNCTION public.app_pm_leasing_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  e public.app_pm_enquiries; vw public.app_pm_viewings; a public.app_pm_applications; l public.app_pm_leases; v public.app_pm_lease_versions;
  x public.app_pm_parties; u public.app_pm_units; rid uuid := app_private.lz_uuid(p->>'id'); ver numeric := app_private.pm_num(p->>'expected_version');
  why text := app_private.pm_text(p->>'reason', 500); unit uuid; party uuid; client uuid; terms jsonb; phone_ text; n integer; st text; at_ timestamptz; num text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  -- -------------------------------------------------- enquiries
  IF p_action = 'enquiry_save' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    unit := app_private.lz_uuid(p->>'pm_unit_id');
    IF unit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.id = unit AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
    END IF;
    party := app_private.lz_uuid(p->>'party_id');
    IF party IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = party AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: This person is not available' USING ERRCODE = 'WS404';
    END IF;
    phone_ := public.ksa_phone_canon(translate(coalesce(p->>'phone', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'));
    IF nullif(btrim(coalesce(p->>'phone', '')), '') IS NOT NULL AND (phone_ IS NULL OR phone_ !~ '^[0-9]{8,16}$') THEN
      RAISE EXCEPTION 'party_phone: Write a valid phone number' USING ERRCODE = 'WS422';
    END IF;
    IF app_private.pm_text(p->>'name', 160) IS NULL THEN RAISE EXCEPTION 'party_name: Write the name' USING ERRCODE = 'WS422'; END IF;
    IF coalesce(p->>'source', '') NOT IN ('website', 'whatsapp', 'phone', 'walk_in', 'referral', 'sales', 'other') THEN
      RAISE EXCEPTION 'enquiry_source: Choose where the enquiry came from' USING ERRCODE = 'WS422';
    END IF;
    IF rid IS NULL THEN
      INSERT INTO public.app_pm_enquiries(workspace_id, pm_unit_id, party_id, name, phone, source, budget, bedrooms, move_by, assigned_to, next_step_at, notes, created_by, updated_by)
      VALUES (ws, unit, party, app_private.pm_text(p->>'name', 160), phone_, p->>'source', app_private.pm_money(p->>'budget'),
        app_private.pm_num(p->>'bedrooms')::integer, app_private.pm_date(p->>'move_by'), coalesce(app_private.lz_uuid(p->>'assigned_to'), actor),
        coalesce(nullif(p->>'next_step_at', '')::timestamptz, now() + interval '1 day'), app_private.pm_text(p->>'notes', 2000), actor, actor) RETURNING * INTO e;
      PERFORM app_private.pm_log('enquiry', e.id, 'enquiry_created', unit, jsonb_build_object('source', e.source, 'name', e.name));
    ELSE
      SELECT * INTO e FROM public.app_pm_enquiries WHERE id = rid AND workspace_id = ws FOR UPDATE;
      IF e.id IS NULL OR NOT app_private.pm_sees('pm.leasing.view', e.assigned_to, e.pm_unit_id) THEN RAISE EXCEPTION 'enquiry_not_found: This enquiry is not available' USING ERRCODE = 'WS404'; END IF;
      IF ver IS NOT NULL AND ver <> e.version THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
      UPDATE public.app_pm_enquiries SET pm_unit_id = unit, party_id = party, name = app_private.pm_text(p->>'name', 160), phone = phone_, source = p->>'source',
        budget = app_private.pm_money(p->>'budget'), bedrooms = app_private.pm_num(p->>'bedrooms')::integer, move_by = app_private.pm_date(p->>'move_by'),
        assigned_to = coalesce(app_private.lz_uuid(p->>'assigned_to'), e.assigned_to), next_step_at = coalesce(nullif(p->>'next_step_at', '')::timestamptz, e.next_step_at),
        notes = app_private.pm_text(p->>'notes', 2000), version = version + 1, updated_by = actor, updated_at = now() WHERE id = e.id RETURNING * INTO e;
      PERFORM app_private.pm_log('enquiry', e.id, 'enquiry_updated', unit, '{}');
    END IF;
    RETURN jsonb_build_object('ok', true, 'id', e.id, 'version', e.version);

  ELSIF p_action = 'enquiry_from_client' THEN
    -- A Sales client who wants to rent: the office takes it from here, unit and person included.
    PERFORM app_private.pm_require('pm.leasing.manage');
    client := app_private.lz_uuid(p->>'client_id');
    IF client IS NULL OR NOT EXISTS (SELECT 1 FROM public.records c JOIN public.models m ON m.id = c.model_id WHERE c.id = client AND m.name = 'clients') THEN
      RAISE EXCEPTION 'client_not_found: Choose an existing client' USING ERRCODE = 'WS404';
    END IF;
    IF NOT app_private.sales_client_scope(client, 'clients.view') THEN RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403'; END IF;
    SELECT * INTO x FROM public.app_pm_parties WHERE client_id = client AND status = 'active';
    IF x.id IS NULL THEN
      x := app_private.pm_party_save(jsonb_build_object(
        'name_ar', (SELECT coalesce(c.data->>'client_name', c.data->>'name') FROM public.records c WHERE c.id = client),
        'name_en', (SELECT c.data->>'name_en' FROM public.records c WHERE c.id = client),
        'phone', (SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = client)));
      UPDATE public.app_pm_parties SET client_id = client WHERE id = x.id;
    END IF;
    INSERT INTO public.app_pm_enquiries(workspace_id, pm_unit_id, party_id, client_id, name, phone, source, assigned_to, next_step_at, notes, created_by, updated_by)
    VALUES (ws, app_private.lz_uuid(p->>'pm_unit_id'), x.id, client, app_private.pm_party_name(x), x.phone, 'sales', coalesce(app_private.lz_uuid(p->>'assigned_to'), actor),
      now() + interval '1 day', app_private.pm_text(p->>'notes', 2000), actor, actor) RETURNING * INTO e;
    PERFORM app_private.pm_log('enquiry', e.id, 'enquiry_from_client', e.pm_unit_id, jsonb_build_object('client_id', client, 'party_id', x.id));
    RETURN jsonb_build_object('ok', true, 'id', e.id, 'party_id', x.id);

  ELSIF p_action = 'enquiry_status' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    SELECT * INTO e FROM public.app_pm_enquiries WHERE id = rid AND workspace_id = ws FOR UPDATE;
    IF e.id IS NULL OR NOT app_private.pm_sees('pm.leasing.view', e.assigned_to, e.pm_unit_id) THEN RAISE EXCEPTION 'enquiry_not_found: This enquiry is not available' USING ERRCODE = 'WS404'; END IF;
    st := p->>'status';
    IF coalesce(st, '') NOT IN ('contacted', 'lost') THEN RAISE EXCEPTION 'enquiry_status: Choose contacted or lost' USING ERRCODE = 'WS422'; END IF;
    IF st = 'lost' AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_enquiries SET status = st, lost_reason = CASE WHEN st = 'lost' THEN why END,
      next_step_at = CASE WHEN st = 'lost' THEN NULL ELSE coalesce(nullif(p->>'next_step_at', '')::timestamptz, next_step_at) END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = e.id;
    PERFORM app_private.pm_log('enquiry', e.id, 'enquiry_' || st, e.pm_unit_id, '{}', why);
    RETURN jsonb_build_object('ok', true);

  -- -------------------------------------------------- viewings
  ELSIF p_action = 'viewing_book' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    SELECT * INTO e FROM public.app_pm_enquiries WHERE id = app_private.lz_uuid(p->>'enquiry_id') AND workspace_id = ws FOR UPDATE;
    IF e.id IS NULL OR NOT app_private.pm_sees('pm.leasing.view', e.assigned_to, e.pm_unit_id) THEN RAISE EXCEPTION 'enquiry_not_found: This enquiry is not available' USING ERRCODE = 'WS404'; END IF;
    unit := coalesce(app_private.lz_uuid(p->>'pm_unit_id'), e.pm_unit_id);
    SELECT * INTO u FROM public.app_pm_units WHERE id = unit AND workspace_id = ws AND status = 'active';
    IF u.id IS NULL THEN RAISE EXCEPTION 'unit_not_found: Choose the unit to view' USING ERRCODE = 'WS404'; END IF;
    at_ := nullif(p->>'at', '')::timestamptz;
    IF at_ IS NULL THEN RAISE EXCEPTION 'viewing_time: Choose the time' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_pm_viewings(workspace_id, enquiry_id, pm_unit_id, at, created_by, updated_by) VALUES (ws, e.id, unit, at_, actor, actor) RETURNING * INTO vw;
    UPDATE public.app_pm_enquiries SET status = CASE WHEN status IN ('new', 'contacted') THEN 'viewing' ELSE status END, pm_unit_id = coalesce(pm_unit_id, unit),
      next_step_at = at_, version = version + 1, updated_by = actor, updated_at = now() WHERE id = e.id;
    PERFORM app_private.pm_log('viewing', vw.id, 'viewing_booked', unit, jsonb_build_object('enquiry_id', e.id, 'at', at_));
    RETURN jsonb_build_object('ok', true, 'id', vw.id);

  ELSIF p_action = 'viewing_result' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    SELECT * INTO vw FROM public.app_pm_viewings WHERE id = rid AND workspace_id = ws FOR UPDATE;
    SELECT * INTO e FROM public.app_pm_enquiries WHERE id = vw.enquiry_id;
    IF vw.id IS NULL OR NOT app_private.pm_sees('pm.leasing.view', e.assigned_to, vw.pm_unit_id) THEN RAISE EXCEPTION 'viewing_not_found: This viewing is not available' USING ERRCODE = 'WS404'; END IF;
    st := p->>'status';
    IF coalesce(st, '') NOT IN ('done', 'no_show', 'cancelled') THEN RAISE EXCEPTION 'viewing_status: Choose what happened' USING ERRCODE = 'WS422'; END IF;
    IF vw.status <> 'booked' THEN RAISE EXCEPTION 'viewing_state: This viewing was already recorded' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_viewings SET status = st, outcome = app_private.pm_text(p->>'outcome', 1000), updated_by = actor, updated_at = now() WHERE id = vw.id;
    PERFORM app_private.pm_log('viewing', vw.id, 'viewing_' || st, vw.pm_unit_id, jsonb_build_object('outcome', p->>'outcome'));
    RETURN jsonb_build_object('ok', true);

  -- -------------------------------------------------- applications
  ELSIF p_action = 'application_save' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    unit := app_private.lz_uuid(p->>'pm_unit_id');
    SELECT * INTO u FROM public.app_pm_units WHERE id = unit AND workspace_id = ws AND status = 'active';
    IF u.id IS NULL THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    party := app_private.lz_uuid(p->>'party_id');
    IF party IS NULL AND app_private.lz_uuid(p->>'enquiry_id') IS NOT NULL THEN
      SELECT * INTO e FROM public.app_pm_enquiries WHERE id = app_private.lz_uuid(p->>'enquiry_id') AND workspace_id = ws FOR UPDATE;
      IF e.id IS NULL THEN RAISE EXCEPTION 'enquiry_not_found: This enquiry is not available' USING ERRCODE = 'WS404'; END IF;
      party := e.party_id;
      IF party IS NULL THEN
        -- The enquirer becomes a person record once, from what they told us.
        SELECT * INTO x FROM public.app_pm_parties WHERE workspace_id = ws AND phone = e.phone AND status = 'active' AND e.phone IS NOT NULL;
        IF x.id IS NULL THEN x := app_private.pm_party_save(jsonb_build_object('name_ar', e.name, 'phone', e.phone)); END IF;
        party := x.id;
        UPDATE public.app_pm_enquiries SET party_id = party WHERE id = e.id;
      END IF;
    END IF;
    IF party IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = party AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: Choose the applicant' USING ERRCODE = 'WS404';
    END IF;
    terms := app_private.pm_version_check(jsonb_build_object('starts_on', p->>'starts_on', 'ends_on',
      (app_private.pm_date(p->>'starts_on') + make_interval(months => greatest(coalesce(app_private.pm_num(p->>'months')::integer, 12), 1)))::date::text,
      'annual_rent', p->>'annual_rent', 'payment_cycle', p->>'payment_cycle'));
    n := app_private.pm_num(p->>'months')::integer;
    IF n IS NULL OR n NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'lease_dates: A lease runs for 1 to 120 months' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_pm_applications(workspace_id, enquiry_id, pm_unit_id, party_id, annual_rent, payment_cycle, starts_on, months, notes, created_by)
    VALUES (ws, app_private.lz_uuid(p->>'enquiry_id'), unit, party, (terms->>'annual_rent')::numeric, terms->>'payment_cycle', (terms->>'starts_on')::date, n,
      app_private.pm_text(p->>'notes', 2000), actor) RETURNING * INTO a;
    UPDATE public.app_pm_enquiries SET status = 'applied', version = version + 1, updated_by = actor, updated_at = now() WHERE id = a.enquiry_id AND status NOT IN ('won', 'lost');
    PERFORM app_private.pm_log('application', a.id, 'application_submitted', unit, jsonb_build_object('party_id', party, 'annual_rent', a.annual_rent));
    RETURN jsonb_build_object('ok', true, 'id', a.id, 'party_id', party);

  ELSIF p_action = 'application_decide' THEN
    PERFORM app_private.pm_require('pm.leases.approve');
    SELECT * INTO a FROM public.app_pm_applications WHERE id = rid AND workspace_id = ws FOR UPDATE;
    IF a.id IS NULL OR NOT app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id) THEN RAISE EXCEPTION 'application_not_found: This application is not available' USING ERRCODE = 'WS404'; END IF;
    IF a.status <> 'submitted' THEN RAISE EXCEPTION 'application_state: This application was already decided' USING ERRCODE = 'WS409'; END IF;
    st := p->>'decision';
    IF coalesce(st, '') NOT IN ('approved', 'rejected', 'withdrawn') THEN RAISE EXCEPTION 'application_decision: Choose approve, reject or withdraw' USING ERRCODE = 'WS422'; END IF;
    IF st <> 'approved' AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_applications SET status = st, decided_by = actor, decided_at = now(), decision_reason = why WHERE id = a.id;
    IF st <> 'approved' THEN
      UPDATE public.app_pm_enquiries SET status = 'lost', lost_reason = why, next_step_at = NULL, version = version + 1 WHERE id = a.enquiry_id AND status NOT IN ('won', 'lost');
    END IF;
    PERFORM app_private.pm_log('application', a.id, 'application_' || st, a.pm_unit_id, '{}', why);
    RETURN jsonb_build_object('ok', true);

  -- -------------------------------------------------- leases
  ELSIF p_action = 'lease_draft' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    num := app_private.pm_text(p->>'number', 40);
    IF num IS NULL THEN RAISE EXCEPTION 'lease_number: Write the lease''s number' USING ERRCODE = 'WS422'; END IF;
    IF app_private.lz_uuid(p->>'application_id') IS NOT NULL THEN
      -- From an approved application: the unit, the person and the rent come with it.
      SELECT * INTO a FROM public.app_pm_applications WHERE id = app_private.lz_uuid(p->>'application_id') AND workspace_id = ws FOR UPDATE;
      IF a.id IS NULL THEN RAISE EXCEPTION 'application_not_found: This application is not available' USING ERRCODE = 'WS404'; END IF;
      IF a.status <> 'approved' THEN RAISE EXCEPTION 'application_state: Approve the application first' USING ERRCODE = 'WS409'; END IF;
      IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.application_id = a.id AND z.status <> 'cancelled') THEN
        RAISE EXCEPTION 'application_used: This application already has a lease' USING ERRCODE = 'WS409';
      END IF;
      unit := a.pm_unit_id; party := a.party_id;
      terms := app_private.pm_version_check(jsonb_build_object('starts_on', a.starts_on, 'ends_on', ((a.starts_on + make_interval(months => a.months))::date - 1)::text,
        'annual_rent', a.annual_rent, 'payment_cycle', a.payment_cycle, 'deposit', p->>'deposit', 'service_charge', p->>'service_charge',
        'vat_percent', p->>'vat_percent', 'terms_note', p->>'terms_note'));
    ELSE
      unit := app_private.lz_uuid(p->>'pm_unit_id'); party := app_private.lz_uuid(p->>'party_id');
      terms := app_private.pm_version_check(p);
    END IF;
    SELECT * INTO u FROM public.app_pm_units WHERE id = unit AND workspace_id = ws AND status = 'active';
    IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    IF party IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = party AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: Choose the tenant' USING ERRCODE = 'WS404';
    END IF;
    PERFORM app_private.pm_lock_unit(unit);
    l := app_private.pm_lease_create(unit, num, party, terms, a.id);
    UPDATE public.app_pm_enquiries SET status = 'won', next_step_at = NULL, version = version + 1 WHERE id = a.enquiry_id AND status NOT IN ('won', 'lost');
    RETURN jsonb_build_object('ok', true, 'id', l.id);
  END IF;

  -- Everything below acts on one lease the caller sees.
  SELECT * INTO l FROM public.app_pm_leases WHERE id = coalesce(app_private.lz_uuid(p->>'lease_id'), rid) AND workspace_id = ws FOR UPDATE;
  IF l.id IS NULL OR NOT app_private.pm_lease_visible(l) THEN
    PERFORM app_private.pm_require('pm.leasing.view');
    RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404';
  END IF;
  PERFORM app_private.pm_lock_unit(l.pm_unit_id);

  IF p_action = 'version_save' THEN
    -- Edits a draft version, or starts an amendment of an approved or running lease.
    PERFORM app_private.pm_require('pm.leasing.manage');
    IF l.status IN ('ended', 'terminated', 'cancelled') THEN RAISE EXCEPTION 'lease_state: This lease has ended' USING ERRCODE = 'WS409'; END IF;
    terms := app_private.pm_version_check(p);
    SELECT * INTO v FROM public.app_pm_lease_versions WHERE lease_id = l.id AND status IN ('draft', 'submitted') ORDER BY version_no DESC LIMIT 1 FOR UPDATE;
    IF v.id IS NOT NULL THEN
      UPDATE public.app_pm_lease_versions SET starts_on = (terms->>'starts_on')::date, ends_on = (terms->>'ends_on')::date, annual_rent = (terms->>'annual_rent')::numeric,
        payment_cycle = terms->>'payment_cycle', deposit = (terms->>'deposit')::numeric, service_charge = (terms->>'service_charge')::numeric,
        vat_percent = (terms->>'vat_percent')::numeric, terms_note = terms->>'terms_note', reason = coalesce(why, reason), status = 'draft',
        submitted_by = NULL, submitted_at = NULL WHERE id = v.id;
      PERFORM app_private.pm_log('lease', l.id, 'version_edited', l.pm_unit_id, terms || jsonb_build_object('version_no', v.version_no), why);
      RETURN jsonb_build_object('ok', true, 'version_id', v.id);
    END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the lease changes' USING ERRCODE = 'WS422'; END IF;
    SELECT coalesce(max(version_no), 0) + 1 INTO n FROM public.app_pm_lease_versions WHERE lease_id = l.id;
    INSERT INTO public.app_pm_lease_versions(lease_id, version_no, starts_on, ends_on, annual_rent, payment_cycle, deposit, service_charge, vat_percent, terms_note, reason, created_by)
    VALUES (l.id, n, (terms->>'starts_on')::date, (terms->>'ends_on')::date, (terms->>'annual_rent')::numeric, terms->>'payment_cycle',
      (terms->>'deposit')::numeric, (terms->>'service_charge')::numeric, (terms->>'vat_percent')::numeric, terms->>'terms_note', why, actor) RETURNING * INTO v;
    PERFORM app_private.pm_log('lease', l.id, 'amendment_drafted', l.pm_unit_id, terms || jsonb_build_object('version_no', n), why);
    RETURN jsonb_build_object('ok', true, 'version_id', v.id);

  ELSIF p_action = 'version_submit' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    UPDATE public.app_pm_lease_versions SET status = 'submitted', submitted_by = actor, submitted_at = now()
     WHERE lease_id = l.id AND status = 'draft' RETURNING * INTO v;
    IF v.id IS NULL THEN RAISE EXCEPTION 'version_state: There is no draft to submit' USING ERRCODE = 'WS409'; END IF;
    PERFORM app_private.pm_log('lease', l.id, 'version_submitted', l.pm_unit_id, jsonb_build_object('version_no', v.version_no));

  ELSIF p_action IN ('version_approve', 'version_reject') THEN
    PERFORM app_private.pm_require('pm.leases.approve');
    SELECT * INTO v FROM public.app_pm_lease_versions WHERE lease_id = l.id AND status = 'submitted' ORDER BY version_no DESC LIMIT 1 FOR UPDATE;
    IF v.id IS NULL THEN RAISE EXCEPTION 'version_state: Submit the version first' USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'version_reject' THEN
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_lease_versions SET status = 'rejected', decided_by = actor, decided_at = now(), decision_reason = why WHERE id = v.id;
      PERFORM app_private.pm_log('lease', l.id, 'version_rejected', l.pm_unit_id, jsonb_build_object('version_no', v.version_no), why);
    ELSE
      PERFORM app_private.pm_version_approve(l.id, v.id);
    END IF;

  ELSIF p_action = 'ejar_record' THEN
    -- Typed by a named person from Ejar's own screen; shown as typed, never as confirmed.
    PERFORM app_private.pm_require('pm.ejar.record');
    IF l.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'lease_state: Approve the lease first' USING ERRCODE = 'WS409'; END IF;
    num := upper(btrim(coalesce(p->>'ejar_number', '')));
    IF num !~ '^[0-9A-Z-]{5,30}$' THEN RAISE EXCEPTION 'ejar_number: Write the contract number as Ejar shows it' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.workspace_id = ws AND upper(z.ejar_number) = num AND z.id <> l.id) THEN
      RAISE EXCEPTION 'ejar_duplicate: Another lease has this Ejar number' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_leases SET ejar_number = num, ejar_source = 'typed', ejar_entered_by = actor, ejar_entered_at = now(),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    PERFORM app_private.pm_log('lease', l.id, 'ejar_number_typed', l.pm_unit_id, jsonb_build_object('ejar_number', num, 'before', l.ejar_number), why);

  ELSIF p_action = 'activate' THEN
    PERFORM app_private.pm_require('pm.leases.approve');
    IF l.status <> 'approved' THEN RAISE EXCEPTION 'lease_state: Only an approved lease can start' USING ERRCODE = 'WS409'; END IF;
    IF l.ejar_number IS NULL THEN RAISE EXCEPTION 'ejar_number_required: Type the Ejar contract number first' USING ERRCODE = 'WS409'; END IF;
    IF l.starts_on > app_private.pm_today() + 30 THEN RAISE EXCEPTION 'lease_too_early: The lease starts more than 30 days from now' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_leases SET status = 'active', version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    -- A let unit leaves the market, recorded like any other change.
    SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id FOR UPDATE;
    IF u.marketing IN ('approved', 'published', 'paused') THEN
      UPDATE public.app_pm_units SET marketing = 'withdrawn', version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id;
      PERFORM app_private.pm_log('unit', u.id, 'marketing_changed', u.id, jsonb_build_object('from', u.marketing, 'to', 'withdrawn', 'lease_id', l.id), 'Let');
    END IF;
    PERFORM app_private.pm_refresh_lease_state(l.pm_unit_id);
    PERFORM app_private.pm_log('lease', l.id, 'lease_started', l.pm_unit_id, '{}');

  ELSIF p_action = 'move_in' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    IF l.status <> 'active' THEN RAISE EXCEPTION 'lease_state: Start the lease first' USING ERRCODE = 'WS409'; END IF;
    IF l.moved_in_at IS NOT NULL THEN RAISE EXCEPTION 'move_in_done: The move-in was already recorded' USING ERRCODE = 'WS409'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_inspections i WHERE i.lease_id = l.id AND i.kind = 'move_in' AND i.status = 'completed') THEN
      RAISE EXCEPTION 'move_in_inspection_required: Complete the move-in inspection first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_leases SET moved_in_at = now(), moved_in_by = actor, version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id FOR UPDATE;
    UPDATE public.app_pm_units SET occupancy = 'occupied', keys_with = 'tenant', readiness = 'inspection_required', version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'occupancy_changed', u.id, jsonb_build_object('from', u.occupancy, 'to', 'occupied', 'keys_from', u.keys_with,
      'keys_to', 'tenant', 'readiness_from', u.readiness, 'readiness_to', 'inspection_required', 'lease_id', l.id), 'Move-in');
    PERFORM app_private.pm_log('lease', l.id, 'moved_in', l.pm_unit_id, '{}');

  ELSIF p_action IN ('end', 'terminate') THEN
    -- The contract ends. Who lives there, the keys and the unit's readiness do not change
    -- here: the move-out and its inspection change those (PM22).
    PERFORM app_private.pm_require('pm.leases.approve');
    IF l.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'lease_state: Only an approved or running lease can end' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF p_action = 'end' AND l.status = 'approved' THEN RAISE EXCEPTION 'lease_state: A lease that never started is cancelled, not ended' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_leases SET status = CASE WHEN p_action = 'end' THEN 'ended' ELSE 'terminated' END,
      ended_on = coalesce(app_private.pm_date(p->>'ended_on'), app_private.pm_today()), end_reason = why, ended_by = actor,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    PERFORM app_private.pm_refresh_lease_state(l.pm_unit_id);
    PERFORM app_private.pm_log('lease', l.id, 'lease_' || CASE WHEN p_action = 'end' THEN 'ended' ELSE 'terminated' END, l.pm_unit_id, '{}', why);

  ELSIF p_action = 'move_out' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    IF l.status NOT IN ('ended', 'terminated') THEN RAISE EXCEPTION 'lease_state: End the lease first' USING ERRCODE = 'WS409'; END IF;
    IF l.moved_out_at IS NOT NULL THEN RAISE EXCEPTION 'move_out_done: The move-out was already recorded' USING ERRCODE = 'WS409'; END IF;
    IF NOT coalesce((p->>'keys_returned')::boolean, false) THEN RAISE EXCEPTION 'keys_required: Record the move-out when the keys are back' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_leases SET moved_out_at = now(), moved_out_by = actor, keys_returned = true, version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    SELECT * INTO u FROM public.app_pm_units WHERE id = l.pm_unit_id FOR UPDATE;
    UPDATE public.app_pm_units SET occupancy = 'vacant', keys_with = 'office', readiness = 'inspection_required', version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'occupancy_changed', u.id, jsonb_build_object('from', u.occupancy, 'to', 'vacant', 'keys_from', u.keys_with, 'keys_to', 'office',
      'readiness_from', u.readiness, 'readiness_to', 'inspection_required', 'lease_id', l.id), 'Move-out');
    PERFORM app_private.pm_log('lease', l.id, 'moved_out', l.pm_unit_id, '{}');

  ELSIF p_action = 'cancel' THEN
    PERFORM app_private.pm_require('pm.leases.approve');
    IF l.status NOT IN ('draft', 'approved') OR l.moved_in_at IS NOT NULL THEN RAISE EXCEPTION 'lease_state: Only a lease that never started can be cancelled' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_leases SET status = 'cancelled', end_reason = why, ended_by = actor, version = version + 1, updated_by = actor, updated_at = now() WHERE id = l.id;
    PERFORM app_private.pm_refresh_lease_state(l.pm_unit_id);
    PERFORM app_private.pm_log('lease', l.id, 'lease_cancelled', l.pm_unit_id, '{}', why);

  ELSIF p_action = 'party_add' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    party := app_private.lz_uuid(p->>'party_id');
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = party AND z.workspace_id = ws AND z.status = 'active') THEN RAISE EXCEPTION 'party_not_found: Choose a person' USING ERRCODE = 'WS404'; END IF;
    IF coalesce(p->>'role', '') NOT IN ('tenant', 'guarantor', 'representative') THEN RAISE EXCEPTION 'lease_party_role: Choose the person''s role' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_pm_lease_parties(lease_id, party_id, role) VALUES (l.id, party, p->>'role') ON CONFLICT DO NOTHING;
    PERFORM app_private.pm_log('lease', l.id, 'party_added', l.pm_unit_id, jsonb_build_object('party_id', party, 'role', p->>'role'));

  ELSIF p_action = 'file_link' THEN
    PERFORM app_private.pm_require('pm.leasing.manage');
    IF NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = app_private.lz_uuid(p->>'file_id')) THEN RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, added_by)
    VALUES (ws, 'lease', l.id, app_private.lz_uuid(p->>'file_id'), CASE WHEN p->>'kind' IN ('document', 'contract') THEN p->>'kind' ELSE 'document' END, actor)
    ON CONFLICT DO NOTHING;
    PERFORM app_private.pm_log('lease', l.id, 'file_linked', l.pm_unit_id, jsonb_build_object('file_id', p->>'file_id'));
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- inspections
CREATE FUNCTION public.app_pm_inspection(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_pm_inspections;
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  SELECT * INTO i FROM public.app_pm_inspections WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF i.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', i.started_by, i.pm_unit_id) THEN
    RAISE EXCEPTION 'inspection_not_found: This inspection is not available' USING ERRCODE = 'WS404';
  END IF;
  RETURN (to_jsonb(i) - 'workspace_id') || jsonb_build_object(
    'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = i.pm_unit_id),
    'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'item_key', x.item_key, 'name', fi.original_name, 'added_at', x.added_at)
       ORDER BY x.added_at), '[]'::jsonb) FROM public.app_pm_files x JOIN public.files fi ON fi.id = x.file_id
       WHERE x.entity = 'inspection' AND x.entity_id = i.id AND x.removed_at IS NULL),
    'missing', to_jsonb(app_private.pm_inspection_missing(i.id)),
    'can_edit', app_private.pm_holds('pm.inspections.manage'));
END $$;

-- What an inspection still needs before it can complete: an item with no result, or a
-- required photo or reading. The same rule for every path (PM10).
CREATE FUNCTION app_private.pm_inspection_missing(p_id uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(m ORDER BY m), '{}') FROM (
    SELECT 'result:' || (it->>'key') AS m FROM public.app_pm_inspections i, jsonb_array_elements(i.items) it
     WHERE i.id = p_id AND coalesce(i.results->(it->>'key')->>'condition', '') NOT IN ('good', 'fair', 'damaged', 'missing', 'not_applicable')
    UNION ALL
    SELECT 'photo:' || (it->>'key') FROM public.app_pm_inspections i, jsonb_array_elements(i.items) it
     WHERE i.id = p_id AND coalesce((it->>'photo_required')::boolean, false)
       AND coalesce(i.results->(it->>'key')->>'condition', '') <> 'not_applicable'
       AND NOT EXISTS (SELECT 1 FROM public.app_pm_files x WHERE x.entity = 'inspection' AND x.entity_id = i.id AND x.item_key = it->>'key' AND x.removed_at IS NULL)
    UNION ALL
    SELECT 'reading:' || (it->>'key') FROM public.app_pm_inspections i, jsonb_array_elements(i.items) it
     WHERE i.id = p_id AND coalesce((it->>'reading')::boolean, false)
       AND coalesce(i.results->(it->>'key')->>'condition', '') <> 'not_applicable'
       AND nullif(btrim(coalesce(i.results->(it->>'key')->>'reading', '')), '') IS NULL) z $$;

CREATE FUNCTION public.app_pm_inspection_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  i public.app_pm_inspections; t public.app_pm_inspection_templates; l public.app_pm_leases; u public.app_pm_units; kind_ text; missing text[];
  res jsonb; k text; val jsonb; why text := app_private.pm_text(p->>'reason', 500); outcome_ text; target text;
BEGIN
  PERFORM app_private.pm_require('pm.inspections.manage');

  IF p_action = 'start' THEN
    SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(p->>'pm_unit_id') AND workspace_id = ws AND status = 'active';
    IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
    kind_ := p->>'kind';
    IF coalesce(kind_, '') NOT IN ('move_in', 'move_out', 'routine') THEN RAISE EXCEPTION 'inspection_kind: Choose the kind of inspection' USING ERRCODE = 'WS422'; END IF;
    IF kind_ IN ('move_in', 'move_out') THEN
      SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND pm_unit_id = u.id;
      IF l.id IS NULL THEN RAISE EXCEPTION 'lease_not_found: Choose the lease this inspection belongs to' USING ERRCODE = 'WS404'; END IF;
      IF kind_ = 'move_in' AND l.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'lease_state: Approve the lease first' USING ERRCODE = 'WS409'; END IF;
      IF kind_ = 'move_out' AND l.status NOT IN ('ended', 'terminated') THEN RAISE EXCEPTION 'lease_state: End the lease first' USING ERRCODE = 'WS409'; END IF;
      IF EXISTS (SELECT 1 FROM public.app_pm_inspections z WHERE z.lease_id = l.id AND z.kind = kind_ AND z.status IN ('open', 'completed')) THEN
        RAISE EXCEPTION 'inspection_exists: This lease already has this inspection' USING ERRCODE = 'WS409';
      END IF;
    END IF;
    SELECT * INTO t FROM public.app_pm_inspection_templates WHERE workspace_id = ws AND kind = kind_ AND status = 'active';
    IF t.id IS NULL THEN RAISE EXCEPTION 'template_missing: There is no checklist for this kind of inspection' USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_pm_inspections(workspace_id, pm_unit_id, lease_id, kind, template_id, template_version, items, started_by)
    VALUES (ws, u.id, l.id, kind_, t.id, t.version_no, t.items, actor) RETURNING * INTO i;
    PERFORM app_private.pm_log('inspection', i.id, 'inspection_started', u.id, jsonb_build_object('kind', kind_, 'template_version', t.version_no, 'lease_id', l.id));
    RETURN jsonb_build_object('ok', true, 'id', i.id);

  ELSIF p_action = 'template_save' THEN
    -- A new version; inspections already running keep the checklist they started with.
    PERFORM app_private.pm_require('pm.settings');
    kind_ := p->>'kind';
    IF coalesce(kind_, '') NOT IN ('move_in', 'move_out', 'routine') THEN RAISE EXCEPTION 'inspection_kind: Choose the kind of inspection' USING ERRCODE = 'WS422'; END IF;
    IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 80
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'items') it WHERE coalesce(it->>'key', '') !~ '^[a-z0-9_]{1,40}$'
         OR coalesce(btrim(it->>'label_ar'), '') = '' OR coalesce(btrim(it->>'label_en'), '') = '')
       OR (SELECT count(DISTINCT it->>'key') FROM jsonb_array_elements(p->'items') it) <> jsonb_array_length(p->'items') THEN
      RAISE EXCEPTION 'template_items: Each item needs its own key and an Arabic and an English name' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_inspection_templates SET status = 'retired' WHERE workspace_id = ws AND kind = kind_ AND status = 'active';
    INSERT INTO public.app_pm_inspection_templates(workspace_id, kind, version_no, name_ar, name_en, items, created_by)
    VALUES (ws, kind_, (SELECT coalesce(max(version_no), 0) + 1 FROM public.app_pm_inspection_templates WHERE workspace_id = ws AND kind = kind_),
      coalesce(app_private.pm_text(p->>'name_ar', 120), kind_), coalesce(app_private.pm_text(p->>'name_en', 120), kind_),
      (SELECT jsonb_agg(jsonb_build_object('key', it->>'key', 'label_ar', it->>'label_ar', 'label_en', it->>'label_en',
        'photo_required', coalesce((it->>'photo_required')::boolean, false), 'reading', coalesce((it->>'reading')::boolean, false)))
        FROM jsonb_array_elements(p->'items') it), actor) RETURNING * INTO t;
    PERFORM app_private.pm_log('template', t.id, 'template_saved', NULL, jsonb_build_object('kind', kind_, 'version_no', t.version_no));
    RETURN jsonb_build_object('ok', true, 'id', t.id, 'version_no', t.version_no);
  END IF;

  SELECT * INTO i FROM public.app_pm_inspections WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
  IF i.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', i.started_by, i.pm_unit_id) THEN
    RAISE EXCEPTION 'inspection_not_found: This inspection is not available' USING ERRCODE = 'WS404';
  END IF;
  IF i.status <> 'open' THEN RAISE EXCEPTION 'inspection_state: This inspection is closed' USING ERRCODE = 'WS409'; END IF;

  IF p_action = 'save' THEN
    res := coalesce(p->'results', '{}'::jsonb);
    IF jsonb_typeof(res) <> 'object' THEN RAISE EXCEPTION 'inspection_results: Unknown result' USING ERRCODE = 'WS422'; END IF;
    FOR k, val IN SELECT key, value FROM jsonb_each(res) LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(i.items) it WHERE it->>'key' = k) THEN RAISE EXCEPTION 'inspection_results: Unknown checklist item' USING ERRCODE = 'WS422'; END IF;
      IF jsonb_typeof(val) <> 'object' OR coalesce(val->>'condition', '') NOT IN ('good', 'fair', 'damaged', 'missing', 'not_applicable', '')
         OR char_length(coalesce(val->>'note', '')) > 1000 OR char_length(coalesce(val->>'reading', '')) > 40 THEN
        RAISE EXCEPTION 'inspection_results: Unknown result' USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
    UPDATE public.app_pm_inspections SET results = results || res, keys_count = coalesce(app_private.pm_num(p->>'keys_count')::integer, keys_count),
      notes = coalesce(app_private.pm_text(p->>'notes', 4000), notes), version = version + 1 WHERE id = i.id;
    RETURN jsonb_build_object('ok', true, 'missing', to_jsonb(app_private.pm_inspection_missing(i.id)));

  ELSIF p_action = 'photo_link' THEN
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(i.items) it WHERE it->>'key' = p->>'item_key') THEN RAISE EXCEPTION 'inspection_results: Unknown checklist item' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = app_private.lz_uuid(p->>'file_id')) THEN RAISE EXCEPTION 'file_not_found: Upload the photo again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (ws, 'inspection', i.id, app_private.lz_uuid(p->>'file_id'), 'photo', p->>'item_key', actor) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('ok', true, 'missing', to_jsonb(app_private.pm_inspection_missing(i.id)));

  ELSIF p_action = 'complete' THEN
    missing := app_private.pm_inspection_missing(i.id);
    IF cardinality(missing) > 0 THEN RAISE EXCEPTION 'inspection_incomplete: %', array_to_string(missing, ',') USING ERRCODE = 'WS409'; END IF;
    IF i.kind = 'move_out' THEN
      outcome_ := p->>'outcome';
      IF coalesce(outcome_, '') NOT IN ('ready', 'cleaning', 'repair') THEN RAISE EXCEPTION 'inspection_outcome: Choose what the unit needs next' USING ERRCODE = 'WS422'; END IF;
      SELECT * INTO l FROM public.app_pm_leases WHERE id = i.lease_id;
      IF l.moved_out_at IS NULL THEN RAISE EXCEPTION 'move_out_open: Record the move-out with the keys first' USING ERRCODE = 'WS409'; END IF;
    END IF;
    UPDATE public.app_pm_inspections SET status = 'completed', completed_by = actor, completed_at = now(), outcome = outcome_, version = version + 1 WHERE id = i.id;
    PERFORM app_private.pm_log('inspection', i.id, 'inspection_completed', i.pm_unit_id, jsonb_build_object('kind', i.kind, 'outcome', outcome_));
    IF i.kind = 'move_out' THEN
      -- What the unit needs next comes from the inspection, still behind the same blockers.
      target := outcome_;
      BEGIN
        PERFORM app_private.pm_state_change(i.pm_unit_id, 'readiness', target, 'Move-out inspection');
      EXCEPTION WHEN SQLSTATE 'WS409' THEN
        PERFORM app_private.pm_state_change(i.pm_unit_id, 'readiness', 'cleaning', 'Move-out inspection; ready is blocked');
      END;
    END IF;
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'cancel' THEN
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_inspections SET status = 'cancelled', cancel_reason = why, version = version + 1 WHERE id = i.id;
    PERFORM app_private.pm_log('inspection', i.id, 'inspection_cancelled', i.pm_unit_id, '{}', why);
    RETURN jsonb_build_object('ok', true);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

CREATE FUNCTION public.app_pm_inspection_templates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  RETURN coalesce((SELECT jsonb_agg((to_jsonb(t) - 'workspace_id') ORDER BY t.kind) FROM public.app_pm_inspection_templates t
    WHERE t.workspace_id = app_private.pm_ws() AND t.status = 'active'), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- the portfolio import
-- Rows are objects with these keys (all text): key, building, building_number, unit_ref,
-- unit_label, floor, area, bedrooms, owner_name, owner_phone, owner_id_type, owner_id_number,
-- owner_share, owner_since, tenant_name, tenant_phone, tenant_id_type, tenant_id_number,
-- lease_number, lease_start, lease_end, annual_rent, payment_cycle, deposit, ejar_number.
-- A row's key (given, or the unit) finds what an earlier import made, so a repeat adds
-- nothing twice. The preview writes nothing but the preview itself.
CREATE FUNCTION app_private.pm_import_row(r jsonb, p_index integer, p_seen jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); errs text[] := '{}'; warns text[] := '{}'; um uuid := (SELECT id FROM public.models WHERE name = 'units');
  ref text := app_private.pm_text(r->>'unit_ref', 80); lbl text := app_private.pm_text(r->>'unit_label', 80); key_ text; inv uuid; existing uuid;
  ophone text := public.ksa_phone_canon(r->>'owner_phone'); tphone text := public.ksa_phone_canon(r->>'tenant_phone'); oparty uuid; tparty uuid;
  share_ numeric := coalesce(app_private.pm_num(nullif(r->>'owner_share', '')), 100); ls date := app_private.pm_date(r->>'lease_start');
  le date := app_private.pm_date(r->>'lease_end'); rent numeric := app_private.pm_money(r->>'annual_rent'); cyc text := coalesce(nullif(r->>'payment_cycle', ''), 'annual');
  has_lease boolean := coalesce(nullif(r->>'tenant_name', ''), nullif(r->>'lease_start', ''), nullif(r->>'annual_rent', '')) IS NOT NULL;
BEGIN
  IF ref IS NULL AND lbl IS NULL THEN errs := array_append(errs, 'unit_missing'); END IF;
  key_ := coalesce(app_private.pm_text(r->>'key', 200), 'unit:' || lower(coalesce(ref, '') || '|' || coalesce(lbl, '') || '|' || coalesce(r->>'building', '')));
  IF p_seen ? key_ THEN errs := array_append(errs, 'duplicate_row'); END IF;
  IF ref IS NOT NULL THEN
    SELECT x.id INTO inv FROM public.records x WHERE x.model_id = um AND (lower(x.data->>'unit_code') = lower(ref)) ORDER BY x.id LIMIT 1;
    IF inv IS NULL THEN errs := array_append(errs, 'unit_ref_not_found'); END IF;
  END IF;
  SELECT entity_id INTO existing FROM public.app_pm_source_keys WHERE workspace_id = ws AND source = 'import' AND key = key_ AND entity = 'unit';
  IF existing IS NULL AND inv IS NOT NULL THEN SELECT id INTO existing FROM public.app_pm_units WHERE inventory_unit_id = inv AND status = 'active'; END IF;
  IF nullif(r->>'owner_name', '') IS NULL AND nullif(r->>'owner_phone', '') IS NOT NULL THEN errs := array_append(errs, 'owner_name_missing'); END IF;
  IF nullif(r->>'owner_phone', '') IS NOT NULL AND (ophone IS NULL OR ophone !~ '^[0-9]{8,16}$') THEN errs := array_append(errs, 'owner_phone_invalid'); END IF;
  IF share_ IS NULL OR share_ <= 0 OR share_ > 100 THEN errs := array_append(errs, 'owner_share_invalid'); END IF;
  IF nullif(r->>'owner_since', '') IS NOT NULL AND app_private.pm_date(r->>'owner_since') IS NULL THEN errs := array_append(errs, 'owner_since_invalid'); END IF;
  IF ophone IS NOT NULL THEN SELECT id INTO oparty FROM public.app_pm_parties WHERE workspace_id = ws AND phone = ophone AND status = 'active'; END IF;
  IF oparty IS NOT NULL AND lower(coalesce((SELECT app_private.pm_party_name(z) FROM public.app_pm_parties z WHERE z.id = oparty), '')) <> lower(btrim(coalesce(r->>'owner_name', ''))) THEN
    warns := array_append(warns, 'owner_name_differs');
  END IF;
  IF has_lease THEN
    IF nullif(r->>'tenant_name', '') IS NULL THEN errs := array_append(errs, 'tenant_name_missing'); END IF;
    IF nullif(r->>'tenant_phone', '') IS NOT NULL AND (tphone IS NULL OR tphone !~ '^[0-9]{8,16}$') THEN errs := array_append(errs, 'tenant_phone_invalid'); END IF;
    IF ls IS NULL OR le IS NULL OR le <= ls THEN errs := array_append(errs, 'lease_dates_invalid'); END IF;
    IF rent IS NULL OR rent <= 0 THEN errs := array_append(errs, 'annual_rent_invalid'); END IF;
    IF cyc NOT IN ('monthly', 'quarterly', 'semiannual', 'annual') THEN errs := array_append(errs, 'payment_cycle_invalid'); END IF;
    IF nullif(r->>'deposit', '') IS NOT NULL AND app_private.pm_money(r->>'deposit') IS NULL THEN errs := array_append(errs, 'deposit_invalid'); END IF;
    IF nullif(r->>'ejar_number', '') IS NOT NULL AND upper(btrim(r->>'ejar_number')) !~ '^[0-9A-Z-]{5,30}$' THEN errs := array_append(errs, 'ejar_number_invalid'); END IF;
    IF nullif(r->>'ejar_number', '') IS NULL THEN warns := array_append(warns, 'ejar_number_missing'); END IF;
    IF tphone IS NOT NULL THEN SELECT id INTO tparty FROM public.app_pm_parties WHERE workspace_id = ws AND phone = tphone AND status = 'active'; END IF;
  END IF;
  RETURN jsonb_build_object('index', p_index, 'key', key_, 'errors', to_jsonb(errs), 'warnings', to_jsonb(warns),
    'unit', jsonb_build_object('action', CASE WHEN existing IS NOT NULL THEN 'existing' ELSE 'create' END, 'id', existing, 'inventory_unit_id', inv,
      'label', coalesce(lbl, ref)),
    'owner', CASE WHEN nullif(r->>'owner_name', '') IS NULL THEN NULL ELSE jsonb_build_object('action', CASE WHEN oparty IS NOT NULL THEN 'existing' ELSE 'create' END,
      'id', oparty, 'name', r->>'owner_name', 'share', share_) END,
    'tenant', CASE WHEN NOT has_lease THEN NULL ELSE jsonb_build_object('action', CASE WHEN tparty IS NOT NULL THEN 'existing' ELSE 'create' END,
      'id', tparty, 'name', r->>'tenant_name') END,
    'lease', CASE WHEN NOT has_lease THEN NULL ELSE jsonb_build_object('starts_on', ls, 'ends_on', le, 'annual_rent', rent, 'payment_cycle', cyc,
      'state', CASE WHEN le < app_private.pm_today() THEN 'ended' WHEN ls > app_private.pm_today() THEN 'approved' ELSE 'active' END) END);
END $$;

CREATE FUNCTION public.app_pm_import_preview(p_source_name text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rows_ jsonb := coalesce(p_rows, '[]'::jsonb); out jsonb := '[]'::jsonb; seen jsonb := '{}'::jsonb; r jsonb; i integer := 0; row_ jsonb; imp public.app_pm_imports;
BEGIN
  PERFORM app_private.pm_require('pm.import');
  IF jsonb_typeof(rows_) <> 'array' OR jsonb_array_length(rows_) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'import_size: An import has 1 to 2000 rows' USING ERRCODE = 'WS422';
  END IF;
  IF app_private.pm_text(p_source_name, 200) IS NULL THEN RAISE EXCEPTION 'import_name: Name the file' USING ERRCODE = 'WS422'; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(rows_) LOOP
    i := i + 1;
    IF jsonb_typeof(r) <> 'object' THEN
      row_ := jsonb_build_object('index', i, 'errors', '["row_not_object"]'::jsonb, 'warnings', '[]'::jsonb);
    ELSE
      row_ := app_private.pm_import_row(r, i, seen);
      seen := seen || jsonb_build_object(row_->>'key', i);
    END IF;
    out := out || jsonb_build_array(row_);
  END LOOP;
  INSERT INTO public.app_pm_imports(workspace_id, source_name, row_count, rows, preview, created_by)
  VALUES (app_private.pm_ws(), app_private.pm_text(p_source_name, 200), i, rows_,
    jsonb_build_object('rows', out, 'errors', (SELECT count(*) FROM jsonb_array_elements(out) z WHERE jsonb_array_length(z->'errors') > 0),
      'warnings', (SELECT count(*) FROM jsonb_array_elements(out) z WHERE jsonb_array_length(z->'warnings') > 0),
      'units_new', (SELECT count(*) FROM jsonb_array_elements(out) z WHERE z#>>'{unit,action}' = 'create'),
      'leases', (SELECT count(*) FROM jsonb_array_elements(out) z WHERE z->'lease' IS NOT NULL AND z->'lease' <> 'null'::jsonb)),
    app_private.pm_actor()) RETURNING * INTO imp;
  PERFORM app_private.pm_log('import', imp.id, 'import_previewed', NULL, jsonb_build_object('rows', i, 'name', imp.source_name), NULL, 'import');
  RETURN jsonb_build_object('id', imp.id) || imp.preview;
END $$;

CREATE FUNCTION app_private.pm_import_key(p_key text, p_entity text, p_id uuid, p_import uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_pm_source_keys(workspace_id, source, key, entity, entity_id, import_id)
  VALUES (app_private.pm_ws(), 'import', p_key, p_entity, p_id, p_import) ON CONFLICT DO NOTHING $$;

CREATE FUNCTION public.app_pm_import_apply(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE imp public.app_pm_imports; r jsonb; row_ jsonb; i integer := 0; seen jsonb := '{}'::jsonb; made jsonb := '{"units":0,"parties":0,"ownership":0,"leases":0,"skipped":0}'::jsonb;
  b public.app_pm_buildings; u public.app_pm_units; o public.app_pm_parties; tn public.app_pm_parties; l public.app_pm_leases; key_ text; vid uuid; lstate text;
BEGIN
  PERFORM app_private.pm_require('pm.import');
  SELECT * INTO imp FROM public.app_pm_imports WHERE id = p_id AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF imp.id IS NULL THEN RAISE EXCEPTION 'import_not_found: This import is not available' USING ERRCODE = 'WS404'; END IF;
  IF imp.status <> 'previewed' THEN RAISE EXCEPTION 'import_state: This import was already applied or reverted' USING ERRCODE = 'WS409'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-import', 0));
  FOR r IN SELECT value FROM jsonb_array_elements(imp.rows) LOOP
    i := i + 1;
    -- Checked again now: the data may have changed since the preview.
    row_ := app_private.pm_import_row(r, i, seen);
    seen := seen || jsonb_build_object(row_->>'key', i);
    IF jsonb_array_length(row_->'errors') > 0 THEN
      RAISE EXCEPTION 'import_errors: Row % has errors: %', i, row_->'errors' USING ERRCODE = 'WS422';
    END IF;
    key_ := row_->>'key';
    -- The building, by name within the import or the workspace.
    b := NULL;
    IF nullif(r->>'building', '') IS NOT NULL THEN
      SELECT * INTO b FROM public.app_pm_buildings WHERE workspace_id = app_private.pm_ws() AND status = 'active'
        AND lower(coalesce(name_ar, name_en)) = lower(btrim(r->>'building')) ORDER BY created_at LIMIT 1;
      IF b.id IS NULL THEN
        b := app_private.pm_building_save(jsonb_build_object('name_ar', r->>'building', 'building_number', r->>'building_number'), 'import');
        PERFORM app_private.pm_import_key('building:' || lower(btrim(r->>'building')), 'building', b.id, imp.id);
      END IF;
    END IF;
    -- The unit.
    IF (row_#>>'{unit,id}') IS NOT NULL THEN
      SELECT * INTO u FROM public.app_pm_units WHERE id = (row_#>>'{unit,id}')::uuid;
      made := jsonb_set(made, '{skipped}', to_jsonb((made->>'skipped')::int + 1));
    ELSE
      u := app_private.pm_unit_save(jsonb_build_object('inventory_unit_id', row_#>>'{unit,inventory_unit_id}', 'label', CASE WHEN (row_#>>'{unit,inventory_unit_id}') IS NULL THEN r->>'unit_label' END,
        'building_id', b.id, 'floor', r->>'floor', 'area', r->>'area', 'bedrooms', r->>'bedrooms'), 'import');
      PERFORM app_private.pm_import_key(key_, 'unit', u.id, imp.id);
      made := jsonb_set(made, '{units}', to_jsonb((made->>'units')::int + 1));
    END IF;
    -- The owner and their share, unless the same share from the same day is on file.
    IF row_->'owner' IS NOT NULL AND row_->'owner' <> 'null'::jsonb THEN
      IF (row_#>>'{owner,id}') IS NOT NULL THEN SELECT * INTO o FROM public.app_pm_parties WHERE id = (row_#>>'{owner,id}')::uuid;
      ELSE
        o := app_private.pm_party_save(jsonb_build_object('name_ar', r->>'owner_name', 'phone', r->>'owner_phone', 'id_type', nullif(r->>'owner_id_type', ''),
          'id_number', nullif(r->>'owner_id_number', '')), 'import');
        PERFORM app_private.pm_import_key(key_ || ':owner', 'party', o.id, imp.id);
        made := jsonb_set(made, '{parties}', to_jsonb((made->>'parties')::int + 1));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id = o.id
          AND z.effective_from = coalesce(app_private.pm_date(r->>'owner_since'), z.effective_from) AND z.effective_to IS NULL) THEN
        PERFORM app_private.pm_import_key(key_ || ':ownership', 'ownership', (app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', u.id, 'party_id', o.id,
          'share', row_#>>'{owner,share}', 'effective_from', coalesce(nullif(r->>'owner_since', ''), app_private.pm_today()::text)), 'import')).id, imp.id);
        made := jsonb_set(made, '{ownership}', to_jsonb((made->>'ownership')::int + 1));
      END IF;
    END IF;
    -- The tenant and the lease, as it stands today, unless this key already made it.
    IF row_->'lease' IS NOT NULL AND row_->'lease' <> 'null'::jsonb
       AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys z WHERE z.workspace_id = app_private.pm_ws() AND z.source = 'import' AND z.key = key_ || ':lease' AND z.entity = 'lease') THEN
      IF (row_#>>'{tenant,id}') IS NOT NULL THEN SELECT * INTO tn FROM public.app_pm_parties WHERE id = (row_#>>'{tenant,id}')::uuid;
      ELSE
        tn := app_private.pm_party_save(jsonb_build_object('name_ar', r->>'tenant_name', 'phone', r->>'tenant_phone', 'id_type', nullif(r->>'tenant_id_type', ''),
          'id_number', nullif(r->>'tenant_id_number', '')), 'import');
        PERFORM app_private.pm_import_key(key_ || ':tenant', 'party', tn.id, imp.id);
        made := jsonb_set(made, '{parties}', to_jsonb((made->>'parties')::int + 1));
      END IF;
      PERFORM app_private.pm_lock_unit(u.id);
      l := app_private.pm_lease_create(u.id, coalesce(app_private.pm_text(r->>'lease_number', 40), 'IMP-' || left(replace(imp.id::text, '-', ''), 8) || '-' || i),
        tn.id, app_private.pm_version_check(jsonb_build_object('starts_on', r->>'lease_start', 'ends_on', r->>'lease_end', 'annual_rent', r->>'annual_rent',
          'payment_cycle', row_#>>'{lease,payment_cycle}', 'deposit', r->>'deposit')), NULL, 'import');
      SELECT current_version_id INTO vid FROM public.app_pm_leases WHERE id = l.id;
      PERFORM app_private.pm_version_approve(l.id, vid, 'import');
      lstate := row_#>>'{lease,state}';
      UPDATE public.app_pm_leases SET imported = true,
        status = CASE lstate WHEN 'active' THEN 'active' WHEN 'ended' THEN 'ended' ELSE 'approved' END,
        ended_on = CASE WHEN lstate = 'ended' THEN ends_on END, end_reason = CASE WHEN lstate = 'ended' THEN 'Ended before the import' END,
        -- A running lease was moved into; the people living there are the tenants.
        moved_in_at = CASE WHEN lstate IN ('active', 'ended') THEN starts_on::timestamptz END,
        moved_out_at = CASE WHEN lstate = 'ended' THEN ends_on::timestamptz END, keys_returned = (lstate = 'ended'),
        ejar_number = upper(nullif(btrim(r->>'ejar_number'), '')), ejar_source = CASE WHEN nullif(btrim(r->>'ejar_number'), '') IS NOT NULL THEN 'imported' END,
        ejar_entered_by = CASE WHEN nullif(btrim(r->>'ejar_number'), '') IS NOT NULL THEN app_private.pm_actor() END,
        ejar_entered_at = CASE WHEN nullif(btrim(r->>'ejar_number'), '') IS NOT NULL THEN now() END
       WHERE id = l.id;
      IF lstate = 'active' AND u.occupancy = 'unknown' THEN
        UPDATE public.app_pm_units SET occupancy = 'occupied', keys_with = 'tenant', version = version + 1 WHERE id = u.id;
        PERFORM app_private.pm_log('unit', u.id, 'occupancy_changed', u.id, jsonb_build_object('from', 'unknown', 'to', 'occupied', 'lease_id', l.id),
          'Imported with a running lease', 'import');
      END IF;
      PERFORM app_private.pm_refresh_lease_state(u.id);
      PERFORM app_private.pm_import_key(key_ || ':lease', 'lease', l.id, imp.id);
      made := jsonb_set(made, '{leases}', to_jsonb((made->>'leases')::int + 1));
    END IF;
  END LOOP;
  UPDATE public.app_pm_imports SET status = 'applied', applied_by = app_private.pm_actor(), applied_at = now(), result = made WHERE id = imp.id;
  PERFORM app_private.pm_log('import', imp.id, 'import_applied', NULL, made, NULL, 'import');
  RETURN made;
END $$;

-- Removes what an import made, only when nothing has touched it since (I04): a later edit,
-- an added lease or ownership, or any later step on it, and the revert stops and says what.
CREATE FUNCTION public.app_pm_import_revert(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE imp public.app_pm_imports; touched text[] := '{}'; k record; n integer := 0;
BEGIN
  PERFORM app_private.pm_require('pm.import');
  SELECT * INTO imp FROM public.app_pm_imports WHERE id = p_id AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF imp.id IS NULL THEN RAISE EXCEPTION 'import_not_found: This import is not available' USING ERRCODE = 'WS404'; END IF;
  IF imp.status <> 'applied' THEN RAISE EXCEPTION 'import_state: Only an applied import can be reverted' USING ERRCODE = 'WS409'; END IF;
  FOR k IN SELECT * FROM public.app_pm_source_keys WHERE import_id = imp.id LOOP
    IF EXISTS (SELECT 1 FROM public.app_pm_log g WHERE g.at > imp.applied_at AND g.source <> 'import'
        AND (g.entity_id = k.entity_id OR (k.entity = 'unit' AND g.pm_unit_id = k.entity_id))) THEN
      touched := array_append(touched, k.entity || ':' || k.entity_id);
    END IF;
    IF k.entity = 'unit' AND (EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.pm_unit_id = k.entity_id AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys s WHERE s.entity_id = z.id AND s.import_id = imp.id))
        OR EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = k.entity_id AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys s WHERE s.entity_id = z.id AND s.import_id = imp.id))
        OR EXISTS (SELECT 1 FROM public.app_pm_agreement_units z WHERE z.pm_unit_id = k.entity_id)) THEN
      touched := array_append(touched, 'unit:' || k.entity_id);
    END IF;
    IF k.entity = 'party' AND (EXISTS (SELECT 1 FROM public.app_pm_lease_parties z WHERE z.party_id = k.entity_id AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys s WHERE s.entity_id = z.lease_id AND s.import_id = imp.id))
        OR EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.party_id = k.entity_id AND NOT EXISTS (SELECT 1 FROM public.app_pm_source_keys s WHERE s.entity_id = z.id AND s.import_id = imp.id))
        OR EXISTS (SELECT 1 FROM public.app_pm_agreements z WHERE z.owner_party_id = k.entity_id)
        OR EXISTS (SELECT 1 FROM public.app_pm_enquiries z WHERE z.party_id = k.entity_id)
        OR EXISTS (SELECT 1 FROM public.app_pm_applications z WHERE z.party_id = k.entity_id)) THEN
      touched := array_append(touched, 'party:' || k.entity_id);
    END IF;
  END LOOP;
  IF cardinality(touched) > 0 THEN
    RAISE EXCEPTION 'import_touched: Changed since the import: %', array_to_string(touched, ',') USING ERRCODE = 'WS409';
  END IF;
  -- Children first.
  DELETE FROM public.app_pm_inspections WHERE lease_id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'lease');
  UPDATE public.app_pm_leases SET current_version_id = NULL WHERE id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'lease');
  DELETE FROM public.app_pm_leases WHERE id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'lease');
  DELETE FROM public.app_pm_ownership WHERE id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'ownership');
  DELETE FROM public.app_pm_units WHERE id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'unit');
  DELETE FROM public.app_pm_parties WHERE id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'party');
  DELETE FROM public.app_pm_buildings WHERE id IN (SELECT entity_id FROM public.app_pm_source_keys WHERE import_id = imp.id AND entity = 'building')
    AND NOT EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.building_id = app_pm_buildings.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.app_pm_source_keys WHERE import_id = imp.id;
  UPDATE public.app_pm_imports SET status = 'reverted', reverted_by = app_private.pm_actor(), reverted_at = now() WHERE id = imp.id;
  PERFORM app_private.pm_log('import', imp.id, 'import_reverted', NULL, imp.result, NULL, 'import');
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.app_pm_imports() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.import');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'source_name', i.source_name, 'status', i.status, 'row_count', i.row_count,
      'errors', i.preview->'errors', 'warnings', i.preview->'warnings', 'result', i.result, 'created_at', i.created_at, 'applied_at', i.applied_at,
      'reverted_at', i.reverted_at, 'by', app_private.pm_user_name(i.created_by)) ORDER BY i.created_at DESC)
    FROM (SELECT * FROM public.app_pm_imports WHERE workspace_id = app_private.pm_ws() ORDER BY created_at DESC LIMIT 50) i), '[]'::jsonb);
END $$;

CREATE FUNCTION public.app_pm_import(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i public.app_pm_imports;
BEGIN
  PERFORM app_private.pm_require('pm.import');
  SELECT * INTO i FROM public.app_pm_imports WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF i.id IS NULL THEN RAISE EXCEPTION 'import_not_found: This import is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN jsonb_build_object('id', i.id, 'source_name', i.source_name, 'status', i.status, 'row_count', i.row_count, 'result', i.result) || i.preview;
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_refresh_lease_state(uuid), app_private.pm_open_move_out(uuid), app_private.pm_lease_visible(public.app_pm_leases),
  app_private.pm_lease_row(public.app_pm_leases), app_private.pm_version_check(jsonb), app_private.pm_lease_overlap(uuid, uuid, date, date),
  app_private.pm_lease_create(uuid, text, uuid, jsonb, uuid, text), app_private.pm_version_approve(uuid, uuid, text),
  app_private.pm_inspection_missing(uuid), app_private.pm_import_row(jsonb, integer, jsonb), app_private.pm_import_key(text, text, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_leasing(jsonb), public.app_pm_lease(uuid), public.app_pm_leasing_action(text, jsonb), public.app_pm_inspection(uuid),
  public.app_pm_inspection_action(text, jsonb), public.app_pm_inspection_templates(), public.app_pm_import_preview(text, jsonb),
  public.app_pm_import_apply(uuid), public.app_pm_import_revert(uuid), public.app_pm_imports(), public.app_pm_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_leasing(jsonb), public.app_pm_lease(uuid), public.app_pm_leasing_action(text, jsonb), public.app_pm_inspection(uuid),
  public.app_pm_inspection_action(text, jsonb), public.app_pm_inspection_templates(), public.app_pm_import_preview(text, jsonb),
  public.app_pm_import_apply(uuid), public.app_pm_import_revert(uuid), public.app_pm_imports(), public.app_pm_import(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
