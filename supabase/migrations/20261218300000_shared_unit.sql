-- One shared unit (owner, 15 Dec 2026: research/shared-unit/APPROVED-RULES.md; docs/shared-unit.md).
--
-- Every unit lives in Projects & Inventory. Instead of one status it has separate parts, each read
-- from the real records and never picked by hand:
--   owner       developer · buyer · managed landlord   (sale transfer, PM ownership)
--   sale        not for sale · available · reservation requested · reserved · sold · transferred
--   rent        not for rent · available · lease being prepared · leased · lease ending
--   management  managed by us or not, under which agreement
--   condition   under construction · ready · under maintenance · not usable
--   marketing   the campaigns the unit's project is in
-- The one manual action is blocking, which keeps its reason and now has its own permission.
--
-- The rules between the parts (section 3):
-- * The owner chooses per unit: for sale, for rent, or both (app_unit_offers, its own permission).
-- * The first firm commitment wins. A reservation that is confirmed, sold, transferred or paid for
--   closes the rent offer; an approved or active lease closes the sale offer. A request or a lease
--   draft closes nothing. A cancelled reservation reopens the other offer by itself, because the
--   parts are read, not stored. The database refuses the losing commitment (unit_sale_gate on
--   reservations, unit_rent_gate on leases), under one lock per unit so two cannot both win.
-- * The sale moves ownership. When the transfer (الإفراغ) completes the buyer is the owner, the unit
--   leaves the developer's offers, and a PM unit's owners change from that date, so a lease carries
--   over and rent from the transfer date goes to the buyer. The sale then asks
--   «هل يرغب المشتري أن ندير وحدته؟»; a yes makes the owner and a draft management agreement in PM.
-- * A leased unit can still be sold: the owner reopens the sale "with the tenant"; Sales sees
--   «مؤجرة حتى …» on the strip.
-- * Maintenance or "not usable" pauses both offers until the unit is ready again.
-- * A price change (sale price or asking rent) is an event Marketing's outdated-materials warnings read.
--
-- People (section 4): app_people is one person or company across workspaces. It does not copy the
-- existing records; app_person_links joins it to the Sales client, the PM person, the developer and
-- the broker it is, and its roles (buyer, owner, tenant, broker, developer, landlord) follow from them.
--
-- Inquiries (section 5): app_inquiry_route sends a buying inquiry to Sales and a renting one to
-- Property Management «التأجير والعقود», on the same person.
--
-- Additive and backward compatible: no column of an existing table changes, old statuses stay where
-- they are and are read as the sale, rent and condition parts. Tables have no grants; the browser
-- reads and writes only through the checked functions below.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION pg_temp.su_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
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

-- ---------------------------------------------------------------- permissions
-- One key per kind of change, each seeded to the roles that could already do it, so nobody's
-- access changes: the strip to whoever sees units in that workspace, the offers and blocking to
-- whoever edits projects (blocking needed projects.edit before), the buyer's management question to
-- whoever sees deals (the transfer step's own check still applies).
DO $perm$
BEGIN
  INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
    ('projects.unit_parts_view', 'inventory', false, false, 'See a unit''s line: sale, rent, owner, condition', 'عرض سطر الوحدة: البيع والإيجار والمالك والحالة', 73),
    ('projects.units_offer', 'inventory', false, false, 'Choose whether a unit is for sale, for rent or both', 'تحديد عرض الوحدة للبيع أو للإيجار أو لكليهما', 74),
    ('projects.units_block', 'inventory', false, false, 'Block a unit and release it, with a reason', 'حجب الوحدة وإعادتها مع ذكر السبب', 75),
    ('deals.unit_parts_view', 'sales', false, false, 'See a unit''s line: sale, rent, owner, condition', 'عرض سطر الوحدة: البيع والإيجار والمالك والحالة', 200),
    ('deals.management_offer', 'sales', false, false, 'Record whether the buyer wants us to manage the unit', 'تسجيل رغبة المشتري في أن ندير وحدته', 201),
    ('pm.unit_parts.view', 'property', true, false, 'See a unit''s line: sale, rent, owner, condition', 'عرض سطر الوحدة: البيع والإيجار والمالك والحالة', 60)
  ON CONFLICT (key) DO NOTHING;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.app_permission_catalog'::regclass AND attname = 'module' AND attnum > 0 AND NOT attisdropped) THEN
    EXECUTE $m$UPDATE public.app_permission_catalog SET module = CASE workspace_kind WHEN 'inventory' THEN 'inventory' WHEN 'sales' THEN 'sales_developer' ELSE 'property' END
      WHERE key IN ('projects.unit_parts_view', 'projects.units_offer', 'projects.units_block', 'deals.unit_parts_view', 'deals.management_offer', 'pm.unit_parts.view')
        AND module IS NULL$m$;
  END IF;
  WITH follows(held, added) AS (VALUES
    ('projects.view', 'projects.unit_parts_view'), ('projects.edit', 'projects.units_offer'), ('projects.edit', 'projects.units_block'),
    ('deals.view', 'deals.unit_parts_view'), ('deals.view', 'deals.management_offer'), ('pm.properties.view', 'pm.unit_parts.view'))
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT ON (p.role_id, f.added) p.role_id, f.added,
         CASE WHEN f.added = 'pm.unit_parts.view' THEN p.scope ELSE 'all' END
    FROM public.app_workspace_role_permissions p JOIN follows f ON f.held = p.permission_key
   ORDER BY p.role_id, f.added
  ON CONFLICT DO NOTHING;
END $perm$;

-- Blocking now asks for its own key (it already asked for a reason and logged it).
SELECT pg_temp.su_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$(p_action IN ('block','unblock') AND app_private.has('inventory','projects.edit'))$old$,
  $new$(p_action IN ('block','unblock') AND app_private.has('inventory','projects.units_block'))$new$);

-- ---------------------------------------------------------------- tables
-- The owner's choice per unit. No row: for sale, and for rent when Property Management has the unit.
CREATE TABLE public.app_unit_offers (
  unit_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  for_sale boolean NOT NULL DEFAULT true,
  for_rent boolean NOT NULL DEFAULT false,
  -- The owner reopened the sale while the unit is leased: it sells with its tenant.
  sale_with_tenant boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());

-- Every change to a unit's parts that is not already in another log, append-only.
CREATE TABLE public.app_unit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  -- Ids only, as project_id: a deleted unit or person leaves its history as it was (the log never changes).
  unit_id uuid,
  pm_unit_id uuid,
  project_id uuid,
  kind text NOT NULL CHECK (kind IN ('offers_changed', 'owner_changed', 'lease_carried_over', 'management_offer_answered',
    'price_changed', 'rent_price_changed', 'inquiry_routed', 'commitment_refused', 'agreement_ended_at_sale', 'agreement_needs_split')),
  actor_id uuid,
  before jsonb,
  after jsonb,
  reason text CHECK (char_length(reason) <= 500),
  details jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE INDEX app_unit_events_unit ON public.app_unit_events(unit_id, at DESC);
CREATE INDEX app_unit_events_price ON public.app_unit_events(at DESC) WHERE kind IN ('price_changed', 'rent_price_changed');
CREATE INDEX app_unit_events_project ON public.app_unit_events(project_id, at DESC) WHERE project_id IS NOT NULL;

CREATE FUNCTION app_private.unit_events_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'The unit history cannot be changed' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER app_unit_events_append_only BEFORE UPDATE OR DELETE ON public.app_unit_events
  FOR EACH ROW EXECUTE FUNCTION app_private.unit_events_immutable();

-- The buyer's management question, one per completed transfer.
CREATE TABLE public.app_unit_management_offers (
  transfer_id uuid PRIMARY KEY REFERENCES public.records(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  reservation_id uuid,
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  transfer_date date NOT NULL,
  answer text CHECK (answer IN ('yes', 'no')),
  answered_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  answered_at timestamptz,
  note text CHECK (char_length(note) <= 500),
  pm_unit_id uuid REFERENCES public.app_pm_units(id) ON DELETE SET NULL,
  party_id uuid REFERENCES public.app_pm_parties(id) ON DELETE SET NULL,
  agreement_id uuid REFERENCES public.app_pm_agreements(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((answer IS NULL) = (answered_at IS NULL)));
CREATE INDEX app_unit_management_offers_unit ON public.app_unit_management_offers(unit_id);

-- One person or company across workspaces, and the records it is.
CREATE TABLE public.app_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'company')),
  name text CHECK (char_length(name) <= 160),
  phone text CHECK (phone ~ '^[0-9]{8,16}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_people_phone ON public.app_people(phone) WHERE phone IS NOT NULL;

CREATE TABLE public.app_person_links (
  person_id uuid NOT NULL REFERENCES public.app_people(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('client', 'pm_party', 'developer', 'broker')),
  ref_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref_id));
CREATE INDEX app_person_links_person ON public.app_person_links(person_id);

ALTER TABLE public.app_unit_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_unit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_unit_management_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_person_links ENABLE ROW LEVEL SECURITY;
DO $grants$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_unit_offers', 'app_unit_events', 'app_unit_management_offers', 'app_people', 'app_person_links'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_unit_events_id_seq FROM PUBLIC, anon, authenticated;
END $grants$;

-- ---------------------------------------------------------------- reading the records
CREATE FUNCTION app_private.unit_model_is(p_id uuid, p_model text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE r.id = p_id AND m.name = p_model) $$;

CREATE FUNCTION app_private.unit_project(p_data jsonb) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(app_private.lz_uuid(app_private.inventory_id(p_data->'project_id')::text),
                  app_private.lz_uuid(app_private.inventory_id(p_data->'project')::text),
                  app_private.lz_uuid(app_private.inventory_id(p_data->'project_master_id')::text)) $$;

-- The active PM unit over an inventory unit.
CREATE FUNCTION app_private.unit_pm(p_unit uuid) RETURNS public.app_pm_units
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_pm_units WHERE inventory_unit_id = p_unit AND status = 'active' ORDER BY created_at LIMIT 1 $$;

-- The owner's choice, with its defaults when nobody has chosen.
CREATE FUNCTION app_private.unit_offers_of(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object('for_sale', o.for_sale, 'for_rent', o.for_rent, 'sale_with_tenant', o.sale_with_tenant, 'chosen', true, 'version', o.version)
       FROM public.app_unit_offers o WHERE o.unit_id = p_unit),
    jsonb_build_object('for_sale', true, 'for_rent', (app_private.unit_pm(p_unit)).id IS NOT NULL, 'sale_with_tenant', false, 'chosen', false, 'version', 0)) $$;

-- The completed transfer (الإفراغ) of a unit, if any.
CREATE FUNCTION app_private.unit_transfer(p_unit uuid) RETURNS public.records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT r.* FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'ownership_transfer'
   WHERE app_private.inventory_id(r.data->'unit_id') = p_unit AND r.data->>'transfer_status' = 'completed'
   ORDER BY r.updated_at DESC, r.id LIMIT 1 $$;

-- The lease that decides the rent part: active, then approved, then a draft being prepared.
CREATE FUNCTION app_private.unit_lease(p_pm_unit uuid) RETURNS public.app_pm_leases
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_pm_leases WHERE pm_unit_id = p_pm_unit AND status IN ('active', 'approved', 'draft')
   ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, starts_on DESC NULLS LAST, created_at DESC LIMIT 1 $$;

-- The sale is finished: the transfer is done, or a sold unit already has its buyer recorded as an owner
-- in Property Management. From then on the unit is the buyer's, and the sale holds nothing back.
CREATE FUNCTION app_private.unit_sale_finished(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH sold_res AS (SELECT r.* FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
     WHERE app_private.inventory_id(r.data->'unit_id') = p_unit AND r.data->>'reservation_status' = 'sold'
     ORDER BY r.updated_at DESC LIMIT 1)
  SELECT (app_private.unit_transfer(p_unit)).id IS NOT NULL
      OR ((SELECT data->>'unit_status' FROM public.records WHERE id = p_unit) = 'sold'
          AND EXISTS (SELECT 1 FROM public.app_pm_ownership o JOIN public.app_pm_parties y ON y.id = o.party_id
                       LEFT JOIN sold_res sr ON true
                       WHERE o.pm_unit_id = (app_private.unit_pm(p_unit)).id AND o.effective_from <= app_private.pm_today()
                         AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())
                         -- The buyer, not the seller: the sold reservation's client, or an owner who took over on or
                         -- after the sale. With no sold reservation on record (data from before), a person or a
                         -- Sales client rather than the developer's organisation.
                         AND CASE WHEN sr.id IS NOT NULL
                           THEN y.client_id = app_private.inventory_id(sr.data->'client_id')
                             OR o.effective_from >= coalesce(app_private.pm_date(left(sr.data->>'sold_at', 10)), sr.updated_at::date)
                           ELSE y.client_id IS NOT NULL OR y.kind = 'person' END)) $$;

-- The day the buyer owns the unit: the transfer date, else the sale date of older data.
CREATE FUNCTION app_private.unit_handover_on(p_unit uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(
    -- The date the transfer step itself used, as it stored it with the buyer's question.
    (SELECT mo.transfer_date FROM public.app_unit_management_offers mo WHERE mo.unit_id = p_unit ORDER BY mo.transfer_date DESC LIMIT 1),
    (SELECT coalesce(app_private.pm_date(t.data->>'transfer_date'), app_private.pm_date(t.data->>'last_step_date'), t.updated_at::date)
       FROM (SELECT (app_private.unit_transfer(p_unit)).*) t WHERE t.id IS NOT NULL),
    (SELECT coalesce(app_private.pm_date(left(r.data->>'sold_at', 10)), r.updated_at::date) FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
      WHERE app_private.inventory_id(r.data->'unit_id') = p_unit AND r.data->>'reservation_status' = 'sold' ORDER BY r.updated_at DESC LIMIT 1),
    '-infinity'::date) $$;

-- After a finished sale the rent offer is the new owner's, decided in PM: an active or draft management
-- agreement signed by today's owner offers the unit for rent, whatever the buyer said at the deed.
CREATE OR REPLACE FUNCTION app_private.unit_offers_of(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH base AS (SELECT coalesce(
    (SELECT jsonb_build_object('for_sale', o.for_sale, 'for_rent', o.for_rent, 'sale_with_tenant', o.sale_with_tenant, 'chosen', true, 'version', o.version)
       FROM public.app_unit_offers o WHERE o.unit_id = p_unit),
    jsonb_build_object('for_sale', true, 'for_rent', (app_private.unit_pm(p_unit)).id IS NOT NULL, 'sale_with_tenant', false, 'chosen', false, 'version', 0)) AS v)
  SELECT CASE WHEN app_private.unit_sale_finished(p_unit) AND EXISTS (
      SELECT 1 FROM public.app_pm_agreements a JOIN public.app_pm_agreement_units au ON au.agreement_id = a.id
        JOIN public.app_pm_ownership o ON o.pm_unit_id = au.pm_unit_id AND o.party_id = a.owner_party_id
       WHERE au.pm_unit_id = (app_private.unit_pm(p_unit)).id AND a.status IN ('active', 'draft')
         -- The new owner only: an owner from the handover on, never the seller still listed.
         AND o.effective_from >= app_private.unit_handover_on(p_unit)
         AND o.effective_from <= app_private.pm_today() AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today()))
    THEN v || jsonb_build_object('for_rent', true) ELSE v END FROM base $$;

-- An open sale commitment: reserved, sold and not yet handed over, or a request with a payment receipt.
-- A finished sale is not one: the buyer's own unit may be let (spec 3.3).
CREATE FUNCTION app_private.unit_sale_firm(p_unit uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE
    WHEN app_private.unit_sale_finished(p_unit) THEN NULL
    WHEN (SELECT data->>'unit_status' FROM public.records WHERE id = p_unit) IN ('reserved', 'sold') THEN (SELECT data->>'unit_status' FROM public.records WHERE id = p_unit)
    WHEN EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
                  WHERE app_private.inventory_id(r.data->'unit_id') = p_unit
                    AND (r.data->>'reservation_status' IN ('confirmed', 'sold')
                      OR (r.data->>'reservation_status' = 'draft' AND nullif(r.data->>'payment_evidence_file_id', '') IS NOT NULL))) THEN 'paid_reservation'
  END $$;

-- A firm rent commitment: an approved (signed) or active lease.
CREATE FUNCTION app_private.unit_rent_firm(p_pm_unit uuid) RETURNS public.app_pm_leases
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM public.app_pm_leases WHERE p_pm_unit IS NOT NULL AND pm_unit_id = p_pm_unit AND status IN ('approved', 'active')
   ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, ends_on DESC NULLS FIRST LIMIT 1 $$;

-- The condition part: the PM unit's readiness and open repairs that stop letting, then the project.
CREATE FUNCTION app_private.unit_condition(p_unit uuid, p_pm_unit uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN (SELECT readiness FROM public.app_pm_units WHERE id = p_pm_unit) = 'blocked' THEN 'not_usable'
    WHEN (SELECT readiness FROM public.app_pm_units WHERE id = p_pm_unit) = 'repair'
      OR EXISTS (SELECT 1 FROM public.app_pm_requests q WHERE q.pm_unit_id = p_pm_unit AND q.blocks_letting
                   AND q.status NOT IN ('completed', 'closed', 'cancelled')) THEN 'under_maintenance'
    WHEN (SELECT coalesce(data->>'construction_status', data->>'unit_status') FROM public.records WHERE id = p_unit) = 'under_construction' THEN 'under_construction'
    ELSE 'ready' END $$;

CREATE FUNCTION app_private.unit_client_name(p_client uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif(data->>'client_name', ''), nullif(data->>'name', ''), nullif(data->>'name_en', '')) FROM public.records WHERE id = p_client $$;

CREATE FUNCTION app_private.unit_developer(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'name', coalesce(nullif(d.data->>'name', ''), nullif(d.data->>'name_en', '')))
    FROM public.records u
    JOIN public.records p ON p.id = app_private.unit_project(u.data)
    JOIN public.records d ON d.id = app_private.lz_uuid(app_private.inventory_id(p.data->'developer')::text)
   WHERE u.id = p_unit $$;

-- ---------------------------------------------------------------- the parts
-- Everything the strip shows, read from the records. p_pm_unit stands in for a unit that is only in
-- Property Management (an owner's own apartment).
CREATE FUNCTION app_private.unit_parts(p_unit uuid, p_pm_unit uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE u public.records; pmu public.app_pm_units; offers jsonb; tr public.records; lease public.app_pm_leases; firm_lease public.app_pm_leases;
  sale_firm text; status text; sale text; sale_closed text; rent text; rent_closed text; cond text; paused boolean;
  owner jsonb; mgmt jsonb; agr public.app_pm_agreements; mkt jsonb := '[]'::jsonb; project uuid; notice int; today date := app_private.pm_today();
  hold jsonb; mo public.app_unit_management_offers;
BEGIN
  IF p_unit IS NOT NULL THEN
    SELECT * INTO u FROM public.records WHERE id = p_unit;
    IF u.id IS NULL OR NOT app_private.unit_model_is(p_unit, 'units') THEN RETURN NULL; END IF;
    pmu := app_private.unit_pm(p_unit);
  ELSE
    SELECT * INTO pmu FROM public.app_pm_units WHERE id = p_pm_unit;
    IF pmu.id IS NULL THEN RETURN NULL; END IF;
    IF pmu.inventory_unit_id IS NOT NULL THEN RETURN app_private.unit_parts(pmu.inventory_unit_id); END IF;
  END IF;
  offers := CASE WHEN u.id IS NOT NULL THEN app_private.unit_offers_of(u.id)
                 ELSE jsonb_build_object('for_sale', false, 'for_rent', true, 'sale_with_tenant', false, 'chosen', false, 'version', 0) END;
  project := app_private.unit_project(u.data);
  notice := coalesce((app_private.pm_settings()->>'lease_notice_days')::int, 60);

  cond := app_private.unit_condition(u.id, pmu.id);
  paused := cond IN ('under_maintenance', 'not_usable');
  lease := app_private.unit_lease(pmu.id);
  firm_lease := app_private.unit_rent_firm(pmu.id);
  sale_firm := CASE WHEN u.id IS NOT NULL THEN app_private.unit_sale_firm(u.id) END;
  tr := CASE WHEN u.id IS NOT NULL THEN app_private.unit_transfer(u.id) END;
  status := u.data->>'unit_status';

  -- Sale.
  IF u.id IS NULL THEN sale := 'not_for_sale';
  ELSIF tr.id IS NOT NULL THEN sale := 'transferred';
  ELSIF status = 'sold' THEN sale := 'sold';
  ELSIF status = 'reserved' THEN sale := 'reserved';
  ELSIF status = 'requested_reservation' THEN sale := 'reservation_requested';
  ELSIF NOT (offers->>'for_sale')::boolean THEN sale := 'not_for_sale';
  ELSIF firm_lease.id IS NOT NULL AND NOT (offers->>'sale_with_tenant')::boolean THEN sale := 'not_for_sale'; sale_closed := 'leased';
  ELSE sale := 'available'; END IF;

  -- Rent.
  IF lease.status = 'active' AND lease.ends_on IS NOT NULL AND lease.ends_on <= today + notice THEN rent := 'lease_ending';
  ELSIF lease.status IN ('active', 'approved') THEN rent := 'leased';
  ELSIF sale_firm IS NOT NULL AND pmu.id IS NOT NULL AND (offers->>'for_rent')::boolean THEN rent := 'not_for_rent'; rent_closed := sale_firm;
  ELSIF NOT (offers->>'for_rent')::boolean OR pmu.id IS NULL THEN rent := 'not_for_rent';
  ELSIF lease.status = 'draft' THEN rent := 'lease_being_prepared';
  ELSE rent := 'available'; END IF;

  -- Owner.
  IF tr.id IS NOT NULL THEN
    owner := jsonb_build_object('kind', 'buyer', 'client_id', app_private.inventory_id(tr.data->'client_id'),
      'name', app_private.unit_client_name(app_private.lz_uuid(app_private.inventory_id(tr.data->'client_id')::text)),
      'since', coalesce(tr.data->>'transfer_date', tr.data->>'last_step_date'));
  ELSIF pmu.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.pm_unit_id = pmu.id
          AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) THEN
    owner := jsonb_build_object('kind', 'managed_landlord', 'owners', (SELECT jsonb_agg(jsonb_build_object('party_id', o.party_id,
        'name', app_private.pm_party_name(p), 'share', o.share, 'since', o.effective_from) ORDER BY o.share DESC, o.effective_from)
      FROM public.app_pm_ownership o JOIN public.app_pm_parties p ON p.id = o.party_id
      WHERE o.pm_unit_id = pmu.id AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)));
  ELSE
    owner := jsonb_build_object('kind', 'developer', 'developer', app_private.unit_developer(u.id));
  END IF;
  owner := owner || jsonb_build_object('history', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'before', e.before, 'after', e.after) ORDER BY e.at DESC)
    FROM (SELECT * FROM public.app_unit_events e WHERE e.kind = 'owner_changed' AND (e.unit_id = u.id OR e.pm_unit_id = pmu.id) ORDER BY e.at DESC LIMIT 10) e), '[]'::jsonb));

  -- Management.
  SELECT a.* INTO agr FROM public.app_pm_agreements a JOIN public.app_pm_agreement_units au ON au.agreement_id = a.id
   WHERE au.pm_unit_id = pmu.id AND a.status IN ('active', 'draft')
   -- The current owner's agreement first: after a sale the seller's may still cover the unit until PM takes it out.
   ORDER BY EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.pm_unit_id = pmu.id AND o.party_id = a.owner_party_id
              AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) DESC,
     CASE a.status WHEN 'active' THEN 0 ELSE 1 END, a.starts_on DESC LIMIT 1;
  mgmt := jsonb_build_object('managed', agr.status = 'active', 'pending', agr.status = 'draft',
    'agreement', CASE WHEN agr.id IS NOT NULL THEN jsonb_build_object('id', agr.id, 'number', agr.number, 'status', agr.status, 'starts_on', agr.starts_on, 'ends_on', agr.ends_on) END);
  mgmt := jsonb_set(mgmt, '{managed}', to_jsonb(coalesce(agr.status = 'active', false)));
  mgmt := jsonb_set(mgmt, '{pending}', to_jsonb(coalesce(agr.status = 'draft', false)));
  IF u.id IS NOT NULL THEN
    SELECT * INTO mo FROM public.app_unit_management_offers m WHERE m.unit_id = u.id ORDER BY m.created_at DESC LIMIT 1;
    IF mo.transfer_id IS NOT NULL THEN
      mgmt := mgmt || jsonb_build_object('buyer_question', jsonb_build_object('transfer_id', mo.transfer_id, 'answer', mo.answer,
        'answered_at', mo.answered_at, 'agreement_id', mo.agreement_id));
    END IF;
  END IF;

  -- Marketing: the live campaigns of the unit's project.
  IF project IS NOT NULL AND to_regclass('public.mos_campaigns') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status) ORDER BY c.created_at DESC), '[]'::jsonb)
      FROM public.mos_campaigns c WHERE c.archived_at IS NULL AND c.status NOT IN ('completed', 'ended', 'cancelled', 'archived')
       AND (c.project_id = $1 OR c.project_ids ? $1::text)$q$ INTO mkt USING project;
  END IF;

  IF u.data->>'management_hold' = 'true' OR status = 'blocked' THEN
    hold := jsonb_build_object('blocked', true, 'reason', (SELECT e.details->>'notes' FROM public.app_inventory_events e
      WHERE e.unit_id = u.id AND e.action = 'block' ORDER BY e.created_at DESC LIMIT 1));
  ELSE hold := jsonb_build_object('blocked', false); END IF;

  RETURN jsonb_build_object(
    'unit_id', u.id, 'pm_unit_id', pmu.id, 'project_id', project,
    'offers', offers,
    'sale', jsonb_build_object('state', sale, 'closed_by', sale_closed, 'paused', paused AND sale = 'available',
      'with_tenant', firm_lease.id IS NOT NULL AND sale NOT IN ('not_for_sale', 'transferred'), 'price', u.data->'total_price', 'legacy_status', status),
    'rent', jsonb_build_object('state', rent, 'closed_by', rent_closed, 'paused', paused AND rent = 'available',
      'until', CASE WHEN lease.status IN ('active', 'approved') THEN lease.ends_on END, 'from', CASE WHEN lease.status IN ('active', 'approved') THEN lease.starts_on END,
      'lease_id', lease.id, 'asking_rent', CASE WHEN pmu.id IS NOT NULL THEN to_jsonb(pmu) -> 'asking_rent' END,
      'legacy', CASE WHEN pmu.id IS NOT NULL THEN jsonb_build_object('occupancy', pmu.occupancy, 'lease_state', pmu.lease_state, 'marketing', pmu.marketing) END),
    'owner', owner,
    'management', mgmt,
    'condition', jsonb_build_object('state', cond, 'legacy_readiness', pmu.readiness),
    'marketing', jsonb_build_object('campaigns', mkt),
    'hold', hold);
END $$;

-- ---------------------------------------------------------------- the gates (first firm commitment wins)
-- One lock per unit for every commitment, so a reservation and a lease cannot both win.
CREATE FUNCTION app_private.unit_commit_lock(p_unit uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('app-unit-commit:' || p_unit::text, 0)) $$;

-- Whether the sale may take a new commitment. Refusals carry a stable code before the colon.
CREATE FUNCTION app_private.unit_sale_gate(p_unit uuid, p_step text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE offers jsonb; pmu public.app_pm_units; lease public.app_pm_leases; cond text;
BEGIN
  IF p_unit IS NULL OR current_setting('app.shared_unit_backfill', true) = 'on' THEN RETURN; END IF;
  PERFORM app_private.unit_commit_lock(p_unit);
  offers := app_private.unit_offers_of(p_unit);
  pmu := app_private.unit_pm(p_unit);
  IF NOT (offers->>'for_sale')::boolean THEN
    RAISE EXCEPTION 'unit_not_for_sale: This unit is not offered for sale' USING ERRCODE = 'WS409';
  END IF;
  lease := app_private.unit_rent_firm(pmu.id);
  IF lease.id IS NOT NULL AND NOT (offers->>'sale_with_tenant')::boolean THEN
    RAISE EXCEPTION 'unit_leased: This unit is leased until %. To sell it with its tenant, reopen the sale with the tenant first', coalesce(lease.ends_on::text, '…')
      USING ERRCODE = 'WS409';
  END IF;
  cond := app_private.unit_condition(p_unit, pmu.id);
  IF cond IN ('under_maintenance', 'not_usable') THEN
    RAISE EXCEPTION 'unit_paused: This unit is % and its offers are paused until it is ready again', replace(cond, '_', ' ') USING ERRCODE = 'WS409';
  END IF;
END $$;

-- Whether a lease may become firm on a PM unit.
CREATE FUNCTION app_private.unit_rent_gate(p_pm_unit uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE inv uuid; offers jsonb; firm text; cond text;
BEGIN
  IF current_setting('app.shared_unit_backfill', true) = 'on' THEN RETURN; END IF;
  SELECT inventory_unit_id INTO inv FROM public.app_pm_units WHERE id = p_pm_unit;
  IF inv IS NOT NULL THEN
    PERFORM app_private.unit_commit_lock(inv);
    offers := app_private.unit_offers_of(inv);
    firm := app_private.unit_sale_firm(inv);
    IF firm IS NOT NULL THEN
      RAISE EXCEPTION 'unit_committed_to_sale: This unit is % in Sales, so it cannot be leased', CASE firm WHEN 'paid_reservation' THEN 'reserved' ELSE firm END
        USING ERRCODE = 'WS409';
    END IF;
    IF NOT (offers->>'for_rent')::boolean THEN
      RAISE EXCEPTION 'unit_not_for_rent: This unit is not offered for rent' USING ERRCODE = 'WS409';
    END IF;
    IF (SELECT data->>'management_hold' = 'true' OR data->>'unit_status' = 'blocked' FROM public.records WHERE id = inv) THEN
      RAISE EXCEPTION 'unit_blocked: This unit is blocked in Inventory; its offers wait until it is released' USING ERRCODE = 'WS409';
    END IF;
  END IF;
  cond := app_private.unit_condition(inv, p_pm_unit);
  IF cond IN ('under_maintenance', 'not_usable') THEN
    RAISE EXCEPTION 'unit_paused: This unit is % and its offers are paused until it is ready again', replace(cond, '_', ' ') USING ERRCODE = 'WS409';
  END IF;
END $$;

-- A reservation request, its payment receipt or its confirmation is a sale commitment.
CREATE FUNCTION app_private.unit_reservation_gate_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st text := NEW.data->>'reservation_status'; was text; paid boolean; was_paid boolean := false;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'reservations') THEN RETURN NEW; END IF;
  paid := nullif(NEW.data->>'payment_evidence_file_id', '') IS NOT NULL;
  IF TG_OP = 'UPDATE' THEN
    was := OLD.data->>'reservation_status';
    was_paid := nullif(OLD.data->>'payment_evidence_file_id', '') IS NOT NULL;
  END IF;
  IF (st = 'draft' AND was IS DISTINCT FROM 'draft' AND was IS DISTINCT FROM 'confirmed')
     -- Confirming a request whose receipt already made it firm is that same commitment, not a new one.
     OR (st = 'confirmed' AND was IS DISTINCT FROM 'confirmed' AND NOT (was = 'draft' AND was_paid))
     OR (st = 'draft' AND paid AND NOT was_paid)
     -- A deal moved to another unit commits that unit.
     OR (TG_OP = 'UPDATE' AND st IN ('draft', 'confirmed')
         AND app_private.inventory_id(NEW.data->'unit_id') IS DISTINCT FROM app_private.inventory_id(OLD.data->'unit_id')) THEN
    PERFORM app_private.unit_sale_gate(app_private.lz_uuid(app_private.inventory_id(NEW.data->'unit_id')::text), st);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zz_unit_reservation_gate BEFORE INSERT OR UPDATE OF data ON public.records
  FOR EACH ROW WHEN (NEW.data ? 'reservation_status') EXECUTE FUNCTION app_private.unit_reservation_gate_trg();

-- A lease approved or started is a rent commitment. A renewal or a continuation for the sitting
-- tenant and an imported lease are not new offers.
CREATE FUNCTION app_private.unit_lease_gate_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IN ('approved', 'active') THEN RETURN NEW; END IF;
  IF NEW.imported OR (to_jsonb(NEW)->>'renewal_of') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.app_pm_leases p WHERE (to_jsonb(p)->>'continued_by') = NEW.id::text) THEN RETURN NEW; END IF;
  PERFORM app_private.unit_rent_gate(NEW.pm_unit_id);
  RETURN NEW;
END $$;
CREATE TRIGGER zz_unit_lease_gate BEFORE INSERT OR UPDATE OF status ON public.app_pm_leases
  FOR EACH ROW WHEN (NEW.status IN ('approved', 'active')) EXECUTE FUNCTION app_private.unit_lease_gate_trg();

-- A PM layer over an inventory unit offers it for rent, unless the owner already chose.
CREATE FUNCTION app_private.unit_pm_added_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.inventory_unit_id IS NOT NULL AND NEW.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM public.app_unit_offers o WHERE o.unit_id = NEW.inventory_unit_id)
     AND (app_private.unit_transfer(NEW.inventory_unit_id)).id IS NULL THEN
    INSERT INTO public.app_unit_offers(unit_id, for_sale, for_rent) VALUES (NEW.inventory_unit_id, true, true) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_pm_added AFTER INSERT ON public.app_pm_units FOR EACH ROW EXECUTE FUNCTION app_private.unit_pm_added_trg();

-- ---------------------------------------------------------------- people
-- The person a record is, made on first need. p_kind: client, pm_party, developer, broker.
CREATE FUNCTION app_private.person_of(p_kind text, p_ref uuid, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_company boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  IF p_ref IS NULL THEN RETURN NULL; END IF;
  SELECT person_id INTO pid FROM public.app_person_links WHERE kind = p_kind AND ref_id = p_ref;
  IF pid IS NOT NULL THEN RETURN pid; END IF;
  INSERT INTO public.app_people(kind, name, phone) VALUES (CASE WHEN p_company THEN 'company' ELSE 'person' END,
    left(nullif(btrim(coalesce(p_name, '')), ''), 160), app_private.pm_phone_of(p_phone)) RETURNING id INTO pid;
  INSERT INTO public.app_person_links(person_id, kind, ref_id) VALUES (pid, p_kind, p_ref) ON CONFLICT DO NOTHING;
  RETURN (SELECT person_id FROM public.app_person_links WHERE kind = p_kind AND ref_id = p_ref);
END $$;

-- Joins a record to a person. When the record already belongs to another person they are one person:
-- the two merge into the earlier one, which keeps every link, and the merged person's id is returned.
CREATE FUNCTION app_private.person_link(p_person uuid, p_kind text, p_ref uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE held uuid; keep uuid; drop_ uuid;
BEGIN
  IF p_person IS NULL OR p_ref IS NULL THEN RETURN (SELECT person_id FROM public.app_person_links WHERE kind = p_kind AND ref_id = p_ref); END IF;
  INSERT INTO public.app_person_links(person_id, kind, ref_id) VALUES (p_person, p_kind, p_ref) ON CONFLICT (kind, ref_id) DO NOTHING;
  SELECT person_id INTO held FROM public.app_person_links WHERE kind = p_kind AND ref_id = p_ref;
  IF held = p_person THEN RETURN held; END IF;
  -- The earlier person stays; made in the same moment, the one the record already belonged to.
  SELECT id INTO keep FROM public.app_people WHERE id IN (held, p_person) ORDER BY created_at, (id = held) DESC LIMIT 1;
  drop_ := CASE WHEN keep = held THEN p_person ELSE held END;
  UPDATE public.app_person_links SET person_id = keep WHERE person_id = drop_;
  UPDATE public.app_people k SET name = coalesce(k.name, d.name), phone = coalesce(k.phone, d.phone) FROM public.app_people d WHERE k.id = keep AND d.id = drop_;
  DELETE FROM public.app_people WHERE id = drop_;
  RETURN keep;
END $$;

-- A person's roles, from what their records are linked to.
CREATE FUNCTION app_private.person_roles(p_person uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH l AS (SELECT kind, ref_id FROM public.app_person_links WHERE person_id = p_person)
  SELECT coalesce(array_agg(r ORDER BY r), '{}') FROM (
    SELECT 'buyer' r WHERE EXISTS (SELECT 1 FROM l JOIN public.records x ON app_private.inventory_id(x.data->'client_id') = l.ref_id
      JOIN public.models m ON m.id = x.model_id AND m.name = 'reservations' WHERE l.kind = 'client' AND x.data->>'reservation_status' IN ('confirmed', 'sold'))
    UNION SELECT 'owner' WHERE EXISTS (SELECT 1 FROM l JOIN public.app_pm_ownership o ON o.party_id = l.ref_id WHERE l.kind = 'pm_party'
      AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today()))
      OR EXISTS (SELECT 1 FROM l JOIN public.records x ON app_private.inventory_id(x.data->'client_id') = l.ref_id
      JOIN public.models m ON m.id = x.model_id AND m.name = 'ownership_transfer' WHERE l.kind = 'client' AND x.data->>'transfer_status' = 'completed')
    UNION SELECT 'landlord' WHERE EXISTS (SELECT 1 FROM l JOIN public.app_pm_agreements a ON a.owner_party_id = l.ref_id WHERE l.kind = 'pm_party' AND a.status = 'active')
    UNION SELECT 'tenant' WHERE EXISTS (SELECT 1 FROM l JOIN public.app_pm_lease_parties lp ON lp.party_id = l.ref_id AND lp.role = 'tenant'
      JOIN public.app_pm_leases x ON x.id = lp.lease_id WHERE l.kind = 'pm_party' AND x.status IN ('approved', 'active'))
    UNION SELECT 'broker' WHERE EXISTS (SELECT 1 FROM l WHERE l.kind = 'broker')
    UNION SELECT 'developer' WHERE EXISTS (SELECT 1 FROM l WHERE l.kind = 'developer')
  ) z $$;

-- A new developer or broker is a person record from the start (clients and PM people join when
-- they meet: a transfer, an inquiry, a management agreement).
CREATE FUNCTION app_private.person_new_record_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'records' THEN
    IF EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'developers') THEN
      PERFORM app_private.person_of('developer', NEW.id, coalesce(nullif(NEW.data->>'name', ''), NEW.data->>'name_en'), NULL, true);
    END IF;
  ELSE
    PERFORM app_private.person_of('broker', NEW.id, to_jsonb(NEW)->>'name', to_jsonb(NEW)->>'phone');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_person_new_developer AFTER INSERT ON public.records FOR EACH ROW
  WHEN (NEW.data ? 'name') EXECUTE FUNCTION app_private.person_new_record_trg();
DO $brokers$
BEGIN
  IF to_regclass('public.app_brokers') IS NOT NULL THEN
    EXECUTE 'CREATE TRIGGER zz_person_new_broker AFTER INSERT ON public.app_brokers FOR EACH ROW EXECUTE FUNCTION app_private.person_new_record_trg()';
  END IF;
END $brokers$;

-- ---------------------------------------------------------------- the sale moves ownership
-- At the transfer the buyer becomes the owner: the unit leaves the developer's offers, a PM unit's
-- owners change from the transfer date (so a lease carries over and its rent from that date is the
-- buyer's), and the sale asks whether the buyer wants us to manage the unit.
CREATE FUNCTION app_private.unit_transfer_done_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE unit uuid; client uuid; since date; pmu public.app_pm_units; x public.app_pm_parties; phone_ text; nm text; o public.app_pm_ownership;
  lease public.app_pm_leases; before_owner jsonb; moved text := 'no_pm_unit'; ws uuid := app_private.pm_ws(); a public.app_pm_agreements;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.models m WHERE m.id = NEW.model_id AND m.name = 'ownership_transfer') THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.data->>'transfer_status' = 'completed' THEN RETURN NULL; END IF;
  unit := app_private.lz_uuid(app_private.inventory_id(NEW.data->'unit_id')::text);
  client := app_private.lz_uuid(app_private.inventory_id(NEW.data->'client_id')::text);
  IF unit IS NULL THEN RETURN NULL; END IF;
  since := coalesce(app_private.pm_date(NEW.data->>'transfer_date'), app_private.pm_date(NEW.data->>'last_step_date'), app_private.pm_today());
  PERFORM app_private.unit_commit_lock(unit);
  pmu := app_private.unit_pm(unit);
  -- The owner before the transfer: PM's owners on the day before, else the developer.
  before_owner := CASE WHEN pmu.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_ownership w WHERE w.pm_unit_id = pmu.id
                         AND w.effective_from < since AND (w.effective_to IS NULL OR w.effective_to >= since - 1))
    THEN jsonb_build_object('kind', 'managed_landlord', 'owners', (SELECT jsonb_agg(jsonb_build_object('party_id', w.party_id, 'share', w.share))
      FROM public.app_pm_ownership w WHERE w.pm_unit_id = pmu.id AND w.effective_from < since AND (w.effective_to IS NULL OR w.effective_to >= since - 1)))
    ELSE jsonb_build_object('kind', 'developer', 'developer', app_private.unit_developer(unit)) END;

  INSERT INTO public.app_unit_offers(unit_id, for_sale, for_rent, sale_with_tenant, updated_at) VALUES (unit, false, false, false, now())
  ON CONFLICT (unit_id) DO UPDATE SET for_sale = false, for_rent = false, sale_with_tenant = false, version = app_unit_offers.version + 1, updated_at = now();

  PERFORM app_private.person_of('client', client, app_private.unit_client_name(client));

  -- Property Management: the buyer owns the unit from the transfer date.
  IF pmu.id IS NOT NULL AND ws IS NOT NULL AND client IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = client AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1;
    IF x.id IS NULL THEN
      phone_ := app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = client));
      -- A PM person with the buyer's phone and no other Sales client is the buyer (one person record, spec 4).
      IF phone_ IS NOT NULL THEN
        SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_ AND z.client_id IS NULL
         ORDER BY z.created_at, z.id LIMIT 1;
        IF x.id IS NOT NULL THEN
          UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_at = now() WHERE id = x.id RETURNING * INTO x;
          PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', client, 'from', 'transfer', 'by', 'phone'), NULL, 'system');
        END IF;
      END IF;
      -- The phone belongs to someone tied to another client: PM confirms who the buyer is (its own buyer_owner_add).
      IF x.id IS NULL AND phone_ IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_) THEN
        moved := 'needs_pm_confirmation';
      ELSIF x.id IS NULL THEN
        nm := coalesce(app_private.unit_client_name(client), 'Buyer');
        INSERT INTO public.app_pm_parties(workspace_id, kind, name_ar, name_en, phone, client_id)
        VALUES (ws, 'person', CASE WHEN nm ~ '[؀-ۿ]' THEN left(nm, 160) END, CASE WHEN nm !~ '[؀-ۿ]' THEN left(nm, 160) END, phone_, client)
        RETURNING * INTO x;
        PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', client, 'from', 'transfer'), NULL, 'system');
      END IF;
    END IF;
    IF x.id IS NOT NULL THEN
      PERFORM app_private.person_link(app_private.person_of('client', client), 'pm_party', x.id);
      IF EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = pmu.id AND z.party_id = x.id AND (z.effective_to IS NULL OR z.effective_to >= since)) THEN
        moved := 'already_owner';
      ELSIF EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = pmu.id AND z.party_id <> x.id AND z.effective_from >= since) THEN
        moved := 'needs_pm_confirmation';
      ELSE
        FOR o IN SELECT * FROM public.app_pm_ownership z WHERE z.pm_unit_id = pmu.id AND z.party_id <> x.id
            AND (z.effective_to IS NULL OR z.effective_to >= since) ORDER BY z.effective_from FOR UPDATE LOOP
          UPDATE public.app_pm_ownership SET effective_to = since - 1, ended_at = now(),
            end_reason = 'Sold: the buyer owns it from ' || since::text WHERE id = o.id;
          PERFORM app_private.pm_log('ownership', o.id, 'ownership_ended', pmu.id, jsonb_build_object('party_id', o.party_id, 'to', since - 1, 'for', 'transfer'),
            'Sold: the buyer owns it from ' || since::text, 'system');
        END LOOP;
        o := app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', pmu.id, 'party_id', x.id, 'share', '100',
          'effective_from', since::text, 'note', 'Buyer at the ownership transfer in Sales'), 'system');
        moved := 'moved';
      END IF;
    END IF;
    -- The seller's management of this unit ends the day before the buyer owns it, also while PM still
    -- confirms who the buyer is. An agreement that also covers other units stays, and PM is told to take
    -- this unit out of it (spec 3.3, 3.4).
    FOR a IN SELECT g.* FROM public.app_pm_agreements g JOIN public.app_pm_agreement_units gu ON gu.agreement_id = g.id AND gu.pm_unit_id = pmu.id
          WHERE g.status = 'active' AND g.owner_party_id IS DISTINCT FROM x.id
            -- Only the seller's: its signer owned the unit before the transfer and owns nothing from then on.
            AND EXISTS (SELECT 1 FROM public.app_pm_ownership w WHERE w.pm_unit_id = pmu.id AND w.party_id = g.owner_party_id AND w.effective_from < since)
            AND NOT EXISTS (SELECT 1 FROM public.app_pm_ownership w WHERE w.pm_unit_id = pmu.id AND w.party_id = g.owner_party_id
                              AND w.effective_from >= since)
            AND coalesce(g.ends_on, 'infinity'::date) >= since FOR UPDATE OF g LOOP
        IF (SELECT count(*) FROM public.app_pm_agreement_units gu WHERE gu.agreement_id = a.id) = 1 THEN
          UPDATE public.app_pm_agreements SET status = 'ended', ends_on = greatest(a.starts_on, since - 1), ended_at = now(),
            end_reason = 'Sold: the buyer owns the unit from ' || since::text, version = version + 1, updated_at = now() WHERE id = a.id;
          PERFORM app_private.pm_log('agreement', a.id, 'agreement_ended', pmu.id, jsonb_build_object('ends_on', greatest(a.starts_on, since - 1), 'for', 'transfer'),
            'Sold: the buyer owns the unit from ' || since::text, 'system');
          -- As PM's own end step: no authority, no marketing.
          IF (SELECT marketing FROM public.app_pm_units WHERE id = pmu.id) IN ('approved', 'published', 'paused') THEN
            UPDATE public.app_pm_units SET marketing = 'withdrawn', version = version + 1, updated_at = now() WHERE id = pmu.id;
            PERFORM app_private.pm_log('unit', pmu.id, 'marketing_changed', pmu.id, jsonb_build_object('to', 'withdrawn', 'agreement_ended', a.id),
              'Sold: the buyer owns the unit from ' || since::text, 'system');
          END IF;
          INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, details) VALUES (unit, pmu.id, 'agreement_ended_at_sale',
            jsonb_build_object('agreement_id', a.id, 'number', a.number, 'ends_on', greatest(a.starts_on, since - 1), 'transfer_id', NEW.id));
        ELSE
          INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, details) VALUES (unit, pmu.id, 'agreement_needs_split',
            jsonb_build_object('agreement_id', a.id, 'number', a.number, 'from', since, 'transfer_id', NEW.id));
          PERFORM app_private.pm_log('agreement', a.id, 'agreement_unit_sold', pmu.id, jsonb_build_object('from', since, 'transfer_id', NEW.id),
            'Sold: take this unit out of the agreement from ' || since::text, 'system');
        END IF;
    END LOOP;
    lease := app_private.unit_rent_firm(pmu.id);
    IF lease.id IS NOT NULL THEN
      INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, details)
      VALUES (unit, pmu.id, 'lease_carried_over', jsonb_build_object('lease_id', lease.id, 'ends_on', lease.ends_on, 'rent_to_buyer_from', since,
        'ownership', moved));
    END IF;
  END IF;

  INSERT INTO public.app_unit_events(unit_id, pm_unit_id, project_id, kind, actor_id, before, after, details)
  VALUES (unit, pmu.id, app_private.unit_project((SELECT data FROM public.records WHERE id = unit)), 'owner_changed', app_private.app_user_id(), before_owner,
    jsonb_build_object('kind', 'buyer', 'client_id', client, 'since', since),
    jsonb_build_object('transfer_id', NEW.id, 'pm_ownership', moved));

  INSERT INTO public.app_unit_management_offers(transfer_id, unit_id, reservation_id, client_id, transfer_date, pm_unit_id, party_id)
  VALUES (NEW.id, unit, app_private.lz_uuid(NEW.data->>'reservation_id'), client, since, pmu.id, x.id)
  ON CONFLICT (transfer_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_transfer_done AFTER INSERT OR UPDATE OF data ON public.records
  FOR EACH ROW WHEN (NEW.data->>'transfer_status' = 'completed') EXECUTE FUNCTION app_private.unit_transfer_done_trg();

-- ---------------------------------------------------------------- price changes
CREATE FUNCTION app_private.unit_price_changed_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'records' THEN
    IF NOT app_private.unit_model_is(NEW.id, 'units') THEN RETURN NULL; END IF;
    INSERT INTO public.app_unit_events(unit_id, project_id, kind, actor_id, before, after)
    VALUES (NEW.id, app_private.unit_project(NEW.data), 'price_changed', app_private.app_user_id(),
      jsonb_build_object('total_price', OLD.data->'total_price'), jsonb_build_object('total_price', NEW.data->'total_price'));
  ELSE
    INSERT INTO public.app_unit_events(unit_id, pm_unit_id, project_id, kind, actor_id, before, after)
    VALUES ((to_jsonb(NEW)->>'inventory_unit_id')::uuid, NEW.id,
      app_private.unit_project((SELECT data FROM public.records WHERE id = (to_jsonb(NEW)->>'inventory_unit_id')::uuid)),
      'rent_price_changed', app_private.app_user_id(),
      jsonb_build_object('asking_rent', to_jsonb(OLD)->'asking_rent'), jsonb_build_object('asking_rent', to_jsonb(NEW)->'asking_rent'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_unit_price_changed AFTER UPDATE OF data ON public.records
  FOR EACH ROW WHEN ((OLD.data->>'total_price') IS DISTINCT FROM (NEW.data->>'total_price')) EXECUTE FUNCTION app_private.unit_price_changed_trg();
DO $rent$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.app_pm_units'::regclass AND attname = 'asking_rent' AND NOT attisdropped) THEN
    EXECUTE $t$CREATE TRIGGER zz_unit_rent_price_changed AFTER UPDATE OF asking_rent ON public.app_pm_units
      FOR EACH ROW WHEN (OLD.asking_rent IS DISTINCT FROM NEW.asking_rent) EXECUTE FUNCTION app_private.unit_price_changed_trg()$t$;
  END IF;
END $rent$;

-- ---------------------------------------------------------------- browser functions
-- The strip: p_view is the workspace the unit page is in.
CREATE FUNCTION public.app_unit_parts(p_unit uuid, p_pm_unit uuid DEFAULT NULL, p_view text DEFAULT 'inventory') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pmu uuid := p_pm_unit; parts jsonb; ok boolean;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_unit IS NOT NULL THEN
    pmu := (app_private.unit_pm(p_unit)).id;
    -- Both given: they must be the same unit, or the access checked would not be the unit read.
    IF p_pm_unit IS NOT NULL AND pmu IS DISTINCT FROM p_pm_unit THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  END IF;
  ok := CASE p_view
    WHEN 'inventory' THEN app_private.is_foundation_administrator() OR app_private.has('inventory', 'projects.unit_parts_view')
    WHEN 'sales' THEN app_private.is_foundation_administrator() OR app_private.has('sales', 'deals.unit_parts_view')
    WHEN 'property' THEN pmu IS NOT NULL AND app_private.pm_sees('pm.unit_parts.view', NULL, pmu)
    ELSE false END;
  IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'permission_required: unit parts' USING ERRCODE = 'WS403'; END IF;
  parts := app_private.unit_parts(p_unit, CASE WHEN p_unit IS NULL THEN pmu END);
  IF parts IS NULL THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN parts || jsonb_build_object('can', jsonb_build_object(
    'offers', app_private.is_foundation_administrator() OR app_private.has('inventory', 'projects.units_offer'),
    'block', app_private.is_foundation_administrator() OR app_private.has('inventory', 'projects.units_block'),
    'management_offer', app_private.is_foundation_administrator() OR app_private.has('sales', 'deals.management_offer')));
END $$;

-- The owner's choice: for sale, for rent, both; and selling a leased unit with its tenant.
CREATE FUNCTION public.app_unit_offers_set(p_unit uuid, p_for_sale boolean, p_for_rent boolean, p_sale_with_tenant boolean DEFAULT false,
  p_reason text DEFAULT NULL, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); before jsonb; pmu public.app_pm_units; firm text; why text := app_private.pm_text(p_reason, 500);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('inventory', 'projects.units_offer')) THEN
    RAISE EXCEPTION 'permission_required: projects.units_offer' USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.unit_model_is(p_unit, 'units') THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  PERFORM 1 FROM public.records WHERE id = p_unit FOR UPDATE;
  PERFORM app_private.unit_commit_lock(p_unit);
  before := app_private.unit_offers_of(p_unit);
  IF p_version IS NOT NULL AND p_version <> (before->>'version')::int THEN
    RAISE EXCEPTION 'stale: Someone changed this unit''s offers; reopen it' USING ERRCODE = 'WS409';
  END IF;
  IF (app_private.unit_transfer(p_unit)).id IS NOT NULL THEN
    RAISE EXCEPTION 'unit_transferred: The buyer owns this unit now; their choices are recorded in Property Management' USING ERRCODE = 'WS409';
  END IF;
  IF p_sale_with_tenant AND NOT p_for_sale THEN RAISE EXCEPTION 'offers_invalid: A sale with the tenant needs the unit for sale' USING ERRCODE = 'WS422'; END IF;
  pmu := app_private.unit_pm(p_unit);
  IF p_for_rent AND pmu.id IS NULL THEN
    IF app_private.pm_ws() IS NULL THEN
      RAISE EXCEPTION 'no_property_workspace: Renting needs the Property Management workspace' USING ERRCODE = 'WS409';
    END IF;
    -- The unit enters Property Management as it is, its facts read from its inventory record.
    INSERT INTO public.app_unit_offers(unit_id, for_sale, for_rent) VALUES (p_unit, p_for_sale, true) ON CONFLICT DO NOTHING;
    INSERT INTO public.app_pm_units(workspace_id, inventory_unit_id, created_by, updated_by) VALUES (app_private.pm_ws(), p_unit, me, me) RETURNING * INTO pmu;
    PERFORM app_private.pm_log('unit', pmu.id, 'unit_added_for_rent', pmu.id, jsonb_build_object('inventory_unit_id', p_unit, 'from', 'unit_offers'), why);
  END IF;
  INSERT INTO public.app_unit_offers(unit_id, for_sale, for_rent, sale_with_tenant, updated_by, updated_at)
  VALUES (p_unit, p_for_sale, p_for_rent, p_sale_with_tenant, me, now())
  ON CONFLICT (unit_id) DO UPDATE SET for_sale = EXCLUDED.for_sale, for_rent = EXCLUDED.for_rent, sale_with_tenant = EXCLUDED.sale_with_tenant,
    version = app_unit_offers.version + 1, updated_by = me, updated_at = now();
  INSERT INTO public.app_unit_events(unit_id, pm_unit_id, project_id, kind, actor_id, before, after, reason)
  VALUES (p_unit, pmu.id, app_private.unit_project((SELECT data FROM public.records WHERE id = p_unit)), 'offers_changed', me,
    before - 'chosen' - 'version', jsonb_build_object('for_sale', p_for_sale, 'for_rent', p_for_rent, 'sale_with_tenant', p_sale_with_tenant), why);
  RETURN app_private.unit_parts(p_unit);
END $$;

-- «هل يرغب المشتري أن ندير وحدته؟»: no is recorded; yes makes the buyer's owner record and a draft
-- management agreement in Property Management, which PM approves as any other.
CREATE FUNCTION public.app_unit_management_offer(p_transfer uuid, p_answer text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); mo public.app_unit_management_offers; tx public.records; pmu public.app_pm_units; x public.app_pm_parties;
  ws uuid := app_private.pm_ws(); agr public.app_pm_agreements; nm text; phone_ text; note_ text := app_private.pm_text(p_note, 500);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'deals.management_offer')) THEN
    RAISE EXCEPTION 'permission_required: deals.management_offer' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO mo FROM public.app_unit_management_offers WHERE transfer_id = p_transfer FOR UPDATE;
  IF mo.transfer_id IS NULL THEN RAISE EXCEPTION 'not_found: No completed transfer asks this question' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO tx FROM public.records WHERE id = mo.reservation_id;
  IF tx.id IS NOT NULL AND NOT app_private.reservation_actor_can(tx, true) THEN RAISE EXCEPTION 'not_found: No completed transfer asks this question' USING ERRCODE = 'WS404'; END IF;
  IF mo.answer IS NOT NULL THEN RAISE EXCEPTION 'already_answered: This question was answered on %', mo.answered_at::date USING ERRCODE = 'WS409'; END IF;
  IF p_answer NOT IN ('yes', 'no') THEN RAISE EXCEPTION 'answer_invalid: Answer yes or no' USING ERRCODE = 'WS422'; END IF;

  IF p_answer = 'yes' THEN
    IF ws IS NULL THEN RAISE EXCEPTION 'no_property_workspace: Managing units needs the Property Management workspace' USING ERRCODE = 'WS409'; END IF;
    pmu := app_private.unit_pm(mo.unit_id);
    IF pmu.id IS NULL THEN
      INSERT INTO public.app_pm_units(workspace_id, inventory_unit_id, created_by, updated_by) VALUES (ws, mo.unit_id, me, me) RETURNING * INTO pmu;
      PERFORM app_private.pm_log('unit', pmu.id, 'unit_added_for_buyer', pmu.id, jsonb_build_object('inventory_unit_id', mo.unit_id, 'transfer_id', mo.transfer_id), NULL, 'system');
    END IF;
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = mo.client_id AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1;
    IF x.id IS NULL THEN
      nm := coalesce(app_private.unit_client_name(mo.client_id), 'Buyer');
      phone_ := app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = mo.client_id));
      -- The PM person with the buyer's phone is the buyer, unless they are tied to another Sales client:
      -- then PM confirms who the buyer is first, rather than a second record for one person.
      IF phone_ IS NOT NULL THEN
        SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_
         ORDER BY (z.client_id IS NULL) DESC, z.created_at, z.id LIMIT 1;
        IF x.id IS NOT NULL AND x.client_id IS NOT NULL AND x.client_id <> mo.client_id THEN
          RAISE EXCEPTION 'buyer_needs_pm_confirmation: Property Management confirms who the buyer is first: their phone belongs to another person there'
            USING ERRCODE = 'WS409';
        END IF;
        IF x.id IS NOT NULL THEN
          UPDATE public.app_pm_parties SET client_id = mo.client_id, version = version + 1, updated_by = me, updated_at = now() WHERE id = x.id RETURNING * INTO x;
          PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', mo.client_id, 'from', 'management_offer', 'by', 'phone'));
        END IF;
      END IF;
    END IF;
    IF x.id IS NULL THEN
      INSERT INTO public.app_pm_parties(workspace_id, kind, name_ar, name_en, phone, client_id, created_by, updated_by)
      VALUES (ws, 'person', CASE WHEN nm ~ '[؀-ۿ]' THEN left(nm, 160) END, CASE WHEN nm !~ '[؀-ۿ]' THEN left(nm, 160) END, phone_, mo.client_id, me, me)
      RETURNING * INTO x;
      PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', mo.client_id, 'from', 'management_offer'));
    END IF;
    PERFORM app_private.person_link(app_private.person_of('client', mo.client_id, app_private.unit_client_name(mo.client_id)), 'pm_party', x.id);
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = pmu.id AND z.party_id = x.id AND (z.effective_to IS NULL OR z.effective_to >= mo.transfer_date)) THEN
      UPDATE public.app_pm_ownership SET effective_to = mo.transfer_date - 1, ended_by = me, ended_at = now(), end_reason = 'Sold: the buyer owns it from ' || mo.transfer_date::text
       WHERE pm_unit_id = pmu.id AND party_id <> x.id AND effective_from < mo.transfer_date AND (effective_to IS NULL OR effective_to >= mo.transfer_date);
      PERFORM app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', pmu.id, 'party_id', x.id, 'share', '100',
        'effective_from', mo.transfer_date::text, 'note', 'Buyer at the ownership transfer in Sales'), 'system');
    END IF;
    INSERT INTO public.app_pm_agreements(workspace_id, number, owner_party_id, starts_on, notes, created_by, updated_by)
    VALUES (ws, 'MA-' || to_char(app_private.pm_today(), 'YYYYMMDD') || '-' || upper(left(replace(mo.transfer_id::text, '-', ''), 6)), x.id,
      greatest(mo.transfer_date, app_private.pm_today()), coalesce(note_, 'The buyer asked us to manage the unit at the ownership transfer'), me, me)
    RETURNING * INTO agr;
    INSERT INTO public.app_pm_agreement_units(agreement_id, pm_unit_id) VALUES (agr.id, pmu.id);
    PERFORM app_private.pm_log('agreement', agr.id, 'agreement_drafted', pmu.id, jsonb_build_object('from', 'management_offer', 'transfer_id', mo.transfer_id, 'party_id', x.id));
    -- The new owner's unit is managed for rent unless they choose otherwise.
    UPDATE public.app_unit_offers SET for_rent = true, version = version + 1, updated_by = me, updated_at = now() WHERE unit_id = mo.unit_id;
  END IF;

  UPDATE public.app_unit_management_offers SET answer = p_answer, answered_by = me, answered_at = now(), note = note_,
    pm_unit_id = coalesce(pmu.id, pm_unit_id), party_id = coalesce(x.id, party_id), agreement_id = agr.id
   WHERE transfer_id = p_transfer RETURNING * INTO mo;
  INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, actor_id, after, reason, details)
  VALUES (mo.unit_id, mo.pm_unit_id, 'management_offer_answered', me, jsonb_build_object('answer', p_answer), note_,
    jsonb_build_object('transfer_id', mo.transfer_id, 'agreement_id', mo.agreement_id, 'party_id', mo.party_id));
  RETURN jsonb_build_object('answer', mo.answer, 'agreement_id', mo.agreement_id, 'pm_unit_id', mo.pm_unit_id, 'party_id', mo.party_id);
END $$;

-- ---------------------------------------------------------------- inquiries
-- A buying inquiry goes to Sales, a renting one to Property Management «التأجير والعقود». Both on the
-- same person: the Sales client when there is one, else the phone. p_person: client_id, name, phone.
-- p_source: whatsapp, website, phone, walk_in, referral, sales, other.
CREATE FUNCTION app_private.inquiry_route(p_intent text, p_person jsonb, p_unit uuid, p_source text, p_note text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE client uuid := app_private.lz_uuid(p_person->>'client_id'); phone_ text := app_private.pm_phone_of(p_person->>'phone');
  nm text := app_private.pm_text(p_person->>'name', 160); ws uuid := app_private.pm_ws(); x public.app_pm_parties; pmu uuid; enq public.app_pm_enquiries;
  person uuid; src text := CASE WHEN p_source IN ('website', 'whatsapp', 'phone', 'walk_in', 'referral', 'sales', 'other') THEN p_source ELSE 'other' END;
BEGIN
  IF p_intent NOT IN ('buy', 'rent') THEN RAISE EXCEPTION 'intent_invalid: Say buy or rent' USING ERRCODE = 'WS422'; END IF;
  IF p_unit IS NOT NULL AND NOT app_private.unit_model_is(p_unit, 'units') THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  IF client IS NOT NULL AND NOT app_private.unit_model_is(client, 'clients') THEN client := NULL; END IF;
  IF client IS NULL AND phone_ IS NOT NULL THEN
    SELECT c.id INTO client FROM public.records c JOIN public.models m ON m.id = c.model_id AND m.name = 'clients'
     WHERE app_private.pm_phone_of(coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone')) = phone_ ORDER BY c.created_at LIMIT 1;
  END IF;
  nm := coalesce(nm, app_private.unit_client_name(client));
  -- A known client brings their own phone, so the PM person who has it is found too.
  IF phone_ IS NULL AND client IS NOT NULL THEN
    phone_ := app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = client));
  END IF;
  IF client IS NOT NULL THEN person := app_private.person_of('client', client, nm, phone_); END IF;

  IF p_intent = 'buy' THEN
    IF p_unit IS NOT NULL THEN
      INSERT INTO public.app_unit_events(unit_id, kind, actor_id, details) VALUES (p_unit, 'inquiry_routed', p_actor,
        jsonb_build_object('intent', 'buy', 'route', 'sales', 'client_id', client, 'source', src));
    END IF;
    RETURN jsonb_build_object('route', 'sales', 'client_id', client, 'person_id', person);
  END IF;

  IF ws IS NULL THEN RAISE EXCEPTION 'no_property_workspace: Renting needs the Property Management workspace' USING ERRCODE = 'WS409'; END IF;
  IF nm IS NULL AND client IS NULL THEN RAISE EXCEPTION 'name_required: Write the person''s name' USING ERRCODE = 'WS422'; END IF;
  IF client IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = client AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1;
  END IF;
  IF x.id IS NULL AND phone_ IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_
       AND (z.client_id IS NULL OR z.client_id = client) LIMIT 1;
  END IF;
  IF x.id IS NULL THEN
    INSERT INTO public.app_pm_parties(workspace_id, kind, name_ar, name_en, phone, client_id, created_by, updated_by)
    VALUES (ws, 'person', CASE WHEN coalesce(nm, '') ~ '[؀-ۿ]' THEN nm END, CASE WHEN coalesce(nm, 'Enquirer') !~ '[؀-ۿ]' THEN coalesce(nm, 'Enquirer') END,
      CASE WHEN phone_ IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_) THEN phone_ END,
      client, p_actor, p_actor)
    RETURNING * INTO x;
  ELSIF x.client_id IS NULL AND client IS NOT NULL THEN
    UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_at = now() WHERE id = x.id RETURNING * INTO x;
  END IF;
  person := coalesce(person, app_private.person_of('pm_party', x.id, nm, phone_));
  person := app_private.person_link(person, 'pm_party', x.id);
  pmu := CASE WHEN p_unit IS NOT NULL THEN (app_private.unit_pm(p_unit)).id END;
  SELECT * INTO enq FROM public.app_pm_enquiries e WHERE e.workspace_id = ws AND e.party_id = x.id AND e.status IN ('new', 'contacted', 'viewing')
     AND e.pm_unit_id IS NOT DISTINCT FROM pmu ORDER BY e.created_at DESC LIMIT 1;
  IF enq.id IS NULL THEN
    INSERT INTO public.app_pm_enquiries(workspace_id, pm_unit_id, party_id, client_id, name, phone, source, notes, created_by, updated_by)
    VALUES (ws, pmu, x.id, client, coalesce(nm, app_private.pm_party_name(x), 'Enquirer'), phone_, src, app_private.pm_text(p_note, 2000), p_actor, p_actor)
    RETURNING * INTO enq;
    PERFORM app_private.pm_log('enquiry', enq.id, 'enquiry_routed', pmu, jsonb_build_object('intent', 'rent', 'source', src, 'client_id', client), NULL,
      CASE WHEN p_actor IS NULL THEN 'system' ELSE 'app' END);
  END IF;
  IF p_unit IS NOT NULL THEN
    INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, actor_id, details) VALUES (p_unit, pmu, 'inquiry_routed', p_actor,
      jsonb_build_object('intent', 'rent', 'route', 'property', 'enquiry_id', enq.id, 'client_id', client, 'source', src));
  END IF;
  RETURN jsonb_build_object('route', 'property', 'enquiry_id', enq.id, 'party_id', x.id, 'client_id', client, 'person_id', person);
END $$;

-- Staff: buying needs a Sales client view, renting the leasing permission.
CREATE FUNCTION public.app_inquiry_route(p_intent text, p_person jsonb, p_unit uuid DEFAULT NULL, p_source text DEFAULT 'other', p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_intent = 'rent' THEN PERFORM app_private.pm_require('pm.leasing.manage');
  ELSIF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', 'clients.view')) THEN
    RAISE EXCEPTION 'permission_required: clients.view' USING ERRCODE = 'WS403';
  END IF;
  IF app_private.lz_uuid(p_person->>'client_id') IS NOT NULL AND NOT app_private.sales_client_scope(app_private.lz_uuid(p_person->>'client_id'), 'clients.view') THEN
    RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.inquiry_route(p_intent, p_person, p_unit, p_source, p_note, me);
END $$;

-- The WhatsApp agent (server, service role): the same routing.
CREATE FUNCTION public.app_inquiry_route_agent(p_intent text, p_person jsonb, p_unit uuid DEFAULT NULL, p_source text DEFAULT 'whatsapp', p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.inquiry_route(p_intent, p_person, p_unit, p_source, p_note, NULL) $$;

-- A person and their roles, for anyone who sees one of the records it is.
CREATE FUNCTION public.app_person_roles(p_kind text, p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pid uuid; ok boolean;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  ok := CASE p_kind
      WHEN 'client' THEN app_private.sales_client_scope(p_ref, 'clients.view')
      WHEN 'pm_party' THEN app_private.pm_holds('pm.parties.view')
      ELSE app_private.is_foundation_administrator() END;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'permission_required: person' USING ERRCODE = 'WS403';
  END IF;
  SELECT person_id INTO pid FROM public.app_person_links WHERE kind = p_kind AND ref_id = p_ref;
  IF pid IS NULL THEN RETURN jsonb_build_object('person_id', NULL, 'roles', '[]'::jsonb); END IF;
  RETURN jsonb_build_object('person_id', pid, 'roles', to_jsonb(app_private.person_roles(pid)),
    'records', (SELECT jsonb_agg(jsonb_build_object('kind', kind, 'id', ref_id) ORDER BY kind) FROM public.app_person_links WHERE person_id = pid));
END $$;

-- Marketing's outdated-materials warnings: the price changes since a moment, per project.
CREATE FUNCTION public.app_unit_price_changes(p_since timestamptz, p_project uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('marketing', 'campaigns.view') OR app_private.has('marketing', 'content.view') OR app_private.has('inventory', 'projects.unit_parts_view')) THEN
    RAISE EXCEPTION 'permission_required: campaigns.view' USING ERRCODE = 'WS403';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'unit_id', e.unit_id, 'pm_unit_id', e.pm_unit_id, 'project_id', e.project_id,
      'kind', e.kind, 'before', e.before, 'after', e.after) ORDER BY e.at DESC)
    FROM (SELECT * FROM public.app_unit_events e WHERE e.kind IN ('price_changed', 'rent_price_changed') AND e.at >= p_since
           AND (p_project IS NULL OR e.project_id = p_project) ORDER BY e.at DESC LIMIT 500) e), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- backfill
-- The owner's choice needs no rows: with none, a unit is for sale, and for rent when Property
-- Management has it, as today. People: every PM person, developer and broker, and the buyers, each
-- joined to their Sales client when PM already linked them.
SET LOCAL app.shared_unit_backfill = 'on';
DO $people$
DECLARE r record; pid uuid;
BEGIN
  FOR r IN SELECT p.id, p.client_id, p.kind, app_private.pm_party_name(p) AS nm, p.phone FROM public.app_pm_parties p ORDER BY p.created_at, p.id LOOP
    pid := CASE WHEN r.client_id IS NOT NULL THEN app_private.person_of('client', r.client_id, r.nm, r.phone) END;
    IF pid IS NULL THEN pid := app_private.person_of('pm_party', r.id, r.nm, r.phone, r.kind = 'organisation');
    ELSE PERFORM app_private.person_link(pid, 'pm_party', r.id); END IF;
  END LOOP;
  FOR r IN SELECT d.id, coalesce(nullif(d.data->>'name', ''), d.data->>'name_en') AS nm FROM public.records d JOIN public.models m ON m.id = d.model_id AND m.name = 'developers' LOOP
    PERFORM app_private.person_of('developer', r.id, r.nm, NULL, true);
  END LOOP;
  IF to_regclass('public.app_brokers') IS NOT NULL THEN
    FOR r IN EXECUTE 'SELECT id, name AS nm, phone FROM public.app_brokers' LOOP
      PERFORM app_private.person_of('broker', r.id, r.nm, r.phone);
    END LOOP;
  END IF;
  FOR r IN SELECT DISTINCT app_private.lz_uuid(app_private.inventory_id(x.data->'client_id')::text) AS cid FROM public.records x
             JOIN public.models m ON m.id = x.model_id AND m.name IN ('reservations', 'ownership_transfer')
            WHERE x.data->>'reservation_status' IN ('confirmed', 'sold') OR x.data->>'transfer_status' = 'completed' LOOP
    CONTINUE WHEN r.cid IS NULL OR NOT app_private.unit_model_is(r.cid, 'clients');
    PERFORM app_private.person_of('client', r.cid, app_private.unit_client_name(r.cid));
  END LOOP;
END $people$;
SET LOCAL app.shared_unit_backfill = 'off';

REVOKE ALL ON FUNCTION app_private.unit_model_is(uuid, text), app_private.unit_project(jsonb), app_private.unit_pm(uuid), app_private.unit_offers_of(uuid),
  app_private.unit_transfer(uuid), app_private.unit_lease(uuid), app_private.unit_sale_finished(uuid), app_private.unit_handover_on(uuid), app_private.unit_sale_firm(uuid), app_private.unit_rent_firm(uuid),
  app_private.unit_condition(uuid, uuid), app_private.unit_client_name(uuid), app_private.unit_developer(uuid), app_private.unit_parts(uuid, uuid),
  app_private.unit_commit_lock(uuid), app_private.unit_sale_gate(uuid, text), app_private.unit_rent_gate(uuid),
  app_private.person_of(text, uuid, text, text, boolean), app_private.person_link(uuid, text, uuid), app_private.person_roles(uuid),
  app_private.inquiry_route(text, jsonb, uuid, text, text, uuid), app_private.unit_events_immutable(),
  app_private.unit_reservation_gate_trg(), app_private.unit_lease_gate_trg(), app_private.unit_pm_added_trg(),
  app_private.unit_transfer_done_trg(), app_private.unit_price_changed_trg(), app_private.person_new_record_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_unit_parts(uuid, uuid, text), public.app_unit_offers_set(uuid, boolean, boolean, boolean, text, integer),
  public.app_unit_management_offer(uuid, text, text), public.app_inquiry_route(text, jsonb, uuid, text, text),
  public.app_inquiry_route_agent(text, jsonb, uuid, text, text), public.app_person_roles(text, uuid),
  public.app_unit_price_changes(timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_unit_parts(uuid, uuid, text), public.app_unit_offers_set(uuid, boolean, boolean, boolean, text, integer),
  public.app_unit_management_offer(uuid, text, text), public.app_inquiry_route(text, jsonb, uuid, text, text),
  public.app_person_roles(text, uuid), public.app_unit_price_changes(timestamptz, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.app_inquiry_route_agent(text, jsonb, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.app_inquiry_route_agent(text, jsonb, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
