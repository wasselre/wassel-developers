-- Property management, foundations (owner, 2026-11-02: "build the entire thing", after the
-- build plan https://claude.ai/artifact/V96Wa1VmhdjtQpuu5wd1Fz; docs/property-management.md).
--
-- A new workspace kind, «إدارة الأملاك / Property management», for a company that manages
-- units for their owners: owners, tenants, leases, repairs and, once an accountant has set
-- the rules, rent and owner money. This file holds what every stage stands on:
--
-- * The workspace, its permissions (pm.*, Arabic and English labels) and its roles. The
--   Manager holds everything; the working roles get what their job needs, scoped own /
--   team / all where it decides how many rows someone sees. The default role holds nothing.
-- * Settings in app_workspaces.settings->'property' over product defaults. Rent and owner
--   money (stage 3) and every portal (stage 6) start switched off.
-- * One record per person (app_pm_parties) who can be owner, tenant, contractor and a Sales
--   buyer at once. Their roles come from what they are linked to, never from a list.
-- * Buildings, for shared areas and costs; units carry only a building number today.
-- * Managed units (app_pm_units): the property layer over a developer's unit, or a unit of
--   its own when the owner's unit is not in any inventory. Four rental states (occupancy,
--   lease, readiness, marketing) live here and never touch the sales status (unit_status).
-- * Ownership with shares and effective dates, and management agreements whose terms
--   (fees, authority, repair limits) are effective-dated rows, so a change of fee never
--   rewrites what an earlier receipt was charged.
-- * A record of every change (app_pm_log, append-only), file links, and imports with
--   stable source keys so a repeated import adds nothing twice.
--
-- No grants on the tables: browsers read and write only through the checked functions in
-- the following migrations, which refuse with WS4xx codes. Additive and backward
-- compatible: no existing table or function changes here.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the workspace
-- One row makes the workspace with its manager and default roles (20261102100000).
INSERT INTO public.app_workspace_kinds(kind, is_workspace, name_en, name_ar, icon, sort)
VALUES ('property', true, 'Property management', 'إدارة الأملاك', 'key-round', 32)
ON CONFLICT (kind) DO NOTHING;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.today.view', 'property', true, false, 'See the Today page', 'عرض صفحة اليوم', 1),
 ('pm.properties.view', 'property', true, false, 'See buildings and units', 'عرض المباني والوحدات', 2),
 ('pm.properties.manage', 'property', false, false, 'Add and edit buildings and units, and assign their managers', 'إضافة المباني والوحدات وتعديلها وتعيين مسؤوليها', 3),
 ('pm.states.manage', 'property', false, false, 'Correct a unit''s occupancy, readiness or keys, with a reason', 'تصحيح إشغال الوحدة أو جاهزيتها أو مفاتيحها مع ذكر السبب', 4),
 ('pm.marketing.approve', 'property', false, false, 'Approve, publish, pause or withdraw a unit for rent', 'اعتماد الوحدة للتأجير ونشرها وإيقافها وسحبها', 5),
 ('pm.parties.view', 'property', true, false, 'See owners, tenants and contractors', 'عرض الملاك والمستأجرين والمقاولين', 6),
 ('pm.parties.manage', 'property', false, false, 'Add and edit people and link them to Sales clients', 'إضافة الأشخاص وتعديلهم وربطهم بعملاء المبيعات', 7),
 ('pm.parties.identity', 'property', false, false, 'See identity numbers', 'عرض أرقام الهوية', 8),
 ('pm.ownership.manage', 'property', false, false, 'Record ownership and changes of ownership', 'تسجيل الملكية وتغييراتها', 9),
 ('pm.agreements.view', 'property', true, false, 'See management agreements', 'عرض اتفاقيات الإدارة', 10),
 ('pm.agreements.manage', 'property', false, false, 'Draft management agreements and their terms', 'صياغة اتفاقيات الإدارة وشروطها', 11),
 ('pm.agreements.approve', 'property', false, false, 'Approve management agreements and fee changes', 'اعتماد اتفاقيات الإدارة وتغيير الأتعاب', 12),
 ('pm.leasing.view', 'property', true, false, 'See enquiries, viewings, applications and leases', 'عرض الاستفسارات والمعاينات والطلبات والعقود', 13),
 ('pm.leasing.manage', 'property', false, false, 'Work enquiries, viewings, applications and lease drafts', 'العمل على الاستفسارات والمعاينات والطلبات ومسودات العقود', 14),
 ('pm.leases.approve', 'property', false, false, 'Approve lease versions, start and end leases', 'اعتماد نسخ العقود وبدء العقود وإنهاؤها', 15),
 ('pm.ejar.record', 'property', false, false, 'Type an Ejar contract number and record Ejar steps', 'إدخال رقم عقد إيجار وتسجيل خطوات إيجار', 16),
 ('pm.inspections.manage', 'property', false, false, 'Carry out move-in, move-out and routine inspections', 'إجراء فحوصات الاستلام والتسليم والفحص الدوري', 17),
 ('pm.rent.view', 'property', true, false, 'See rent dues, receipts and balances', 'عرض الإيجارات المستحقة والمقبوضات والأرصدة', 18),
 ('pm.rent.record', 'property', false, false, 'Record receipts, promises to pay and disputes', 'تسجيل المقبوضات ووعود السداد والاعتراضات', 19),
 ('pm.rent.verify', 'property', false, false, 'Verify or reject receipts', 'التحقق من المقبوضات أو رفضها', 20),
 ('pm.finance.view', 'property', false, false, 'See owner statements, journals and reconciliation', 'عرض كشوف الملاك والقيود والمطابقة', 21),
 ('pm.finance.manage', 'property', false, false, 'Post bills, shared costs and adjustments, and close months', 'تسجيل الفواتير والتكاليف المشتركة والتسويات وإقفال الشهر', 22),
 ('pm.finance.settle', 'property', false, false, 'Record settlements paid to owners', 'تسجيل التسويات المدفوعة للملاك', 23),
 ('pm.maintenance.view', 'property', true, false, 'See repair requests', 'عرض طلبات الصيانة', 24),
 ('pm.maintenance.manage', 'property', false, false, 'Create, assign and complete repair requests and record quotes', 'إنشاء طلبات الصيانة وتعيينها وإنجازها وتسجيل عروض الأسعار', 25),
 ('pm.maintenance.approve', 'property', false, false, 'Approve quotes within the office''s authority', 'اعتماد عروض الأسعار ضمن صلاحية المكتب', 26),
 ('pm.import', 'property', false, false, 'Import a portfolio', 'استيراد محفظة', 27),
 ('pm.history.view', 'property', false, false, 'See the change history', 'عرض سجل التغييرات', 28),
 ('pm.settings', 'property', false, false, 'Change property management settings', 'تعديل إعدادات إدارة الأملاك', 29),
 ('pm.portal.owner', 'property', false, false, 'Owner portal: own units, leases, repairs and statements', 'بوابة المالك: وحداته وعقوده وطلبات الصيانة وكشوفه', 30),
 ('pm.portal.tenant', 'property', false, false, 'Tenant portal: own lease, dues and repair requests', 'بوابة المستأجر: عقده ومستحقاته وطلبات الصيانة', 31),
 ('pm.portal.contractor', 'property', false, false, 'Contractor portal: assigned work, quotes and evidence', 'بوابة المقاول: الأعمال المسندة وعروض الأسعار والإثباتات', 32)
ON CONFLICT (key) DO NOTHING;

-- The working roles. The Manager and the default Member came with the kind.
INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, v.key, v.en, v.ar, v.descr, v.sort
  FROM public.app_workspaces w, (VALUES
    ('property_manager', 'Property manager', 'مدير أملاك', 'Runs the units assigned to them', 20),
    ('leasing_agent', 'Leasing agent', 'موظف تأجير', 'Enquiries, viewings, applications and lease drafts', 30),
    ('maintenance_coordinator', 'Maintenance coordinator', 'منسق صيانة', 'Repair requests, quotes and inspections', 40),
    ('accountant', 'Accountant', 'محاسب', 'Rent, owner money and statements', 50),
    ('owner_portal', 'Owner (portal)', 'مالك (البوابة)', 'An owner who signs in to see their own units', 80),
    ('tenant_portal', 'Tenant (portal)', 'مستأجر (البوابة)', 'A tenant who signs in to see their own lease', 81),
    ('contractor_portal', 'Contractor (portal)', 'مقاول (البوابة)', 'A contractor who signs in to see assigned work', 82)
  ) v(key, en, ar, descr, sort)
 WHERE w.kind = 'property'
ON CONFLICT (workspace_id, key) DO NOTHING;

-- The Manager holds every key, these included (they did not exist when the role was made).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
  JOIN public.app_permission_catalog c ON c.workspace_kind IN ('any', 'property') AND c.key NOT LIKE 'pm.portal.%'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    ('property_manager', 'pm.today.view', 'own'), ('property_manager', 'pm.properties.view', 'own'), ('property_manager', 'pm.states.manage', 'all'),
    ('property_manager', 'pm.parties.view', 'own'), ('property_manager', 'pm.parties.manage', 'all'), ('property_manager', 'pm.ownership.manage', 'all'),
    ('property_manager', 'pm.agreements.view', 'own'), ('property_manager', 'pm.agreements.manage', 'all'), ('property_manager', 'pm.leasing.view', 'own'),
    ('property_manager', 'pm.leasing.manage', 'all'), ('property_manager', 'pm.ejar.record', 'all'), ('property_manager', 'pm.inspections.manage', 'all'),
    ('property_manager', 'pm.rent.view', 'own'), ('property_manager', 'pm.rent.record', 'all'), ('property_manager', 'pm.maintenance.view', 'own'),
    ('property_manager', 'pm.maintenance.manage', 'all'), ('property_manager', 'pm.history.view', 'all'),
    ('leasing_agent', 'pm.today.view', 'own'), ('leasing_agent', 'pm.properties.view', 'all'), ('leasing_agent', 'pm.parties.view', 'own'),
    ('leasing_agent', 'pm.parties.manage', 'all'), ('leasing_agent', 'pm.leasing.view', 'own'), ('leasing_agent', 'pm.leasing.manage', 'all'),
    ('leasing_agent', 'pm.inspections.manage', 'all'),
    ('maintenance_coordinator', 'pm.today.view', 'all'), ('maintenance_coordinator', 'pm.properties.view', 'all'), ('maintenance_coordinator', 'pm.parties.view', 'all'),
    ('maintenance_coordinator', 'pm.maintenance.view', 'all'), ('maintenance_coordinator', 'pm.maintenance.manage', 'all'), ('maintenance_coordinator', 'pm.inspections.manage', 'all'),
    ('accountant', 'pm.today.view', 'all'), ('accountant', 'pm.properties.view', 'all'), ('accountant', 'pm.parties.view', 'all'),
    ('accountant', 'pm.parties.identity', 'all'), ('accountant', 'pm.agreements.view', 'all'), ('accountant', 'pm.rent.view', 'all'),
    ('accountant', 'pm.rent.record', 'all'), ('accountant', 'pm.rent.verify', 'all'), ('accountant', 'pm.finance.view', 'all'),
    ('accountant', 'pm.finance.manage', 'all'), ('accountant', 'pm.finance.settle', 'all'), ('accountant', 'pm.history.view', 'all'),
    ('owner_portal', 'pm.portal.owner', 'own'), ('tenant_portal', 'pm.portal.tenant', 'own'), ('contractor_portal', 'pm.portal.contractor', 'own')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- people
CREATE TABLE public.app_pm_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  kind text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'organisation')),
  name_ar text CHECK (char_length(name_ar) <= 160),
  name_en text CHECK (char_length(name_en) <= 160),
  phone text CHECK (phone ~ '^[0-9]{8,16}$'),
  email text CHECK (char_length(email) <= 200),
  id_type text CHECK (id_type IN ('national_id', 'iqama', 'passport', 'commercial_registration', 'other')),
  id_number text CHECK (char_length(id_number) BETWEEN 4 AND 40),
  -- The same person in Sales, when they are also a buyer or lead there.
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  -- Their sign-in for a portal (stage 6); never set by an import.
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  is_contractor boolean NOT NULL DEFAULT false,
  trade text CHECK (char_length(trade) <= 80),
  notes text CHECK (char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> ''),
  CHECK ((id_type IS NULL) = (id_number IS NULL)));
CREATE UNIQUE INDEX app_pm_parties_phone ON public.app_pm_parties(workspace_id, phone) WHERE phone IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX app_pm_parties_identity ON public.app_pm_parties(workspace_id, id_type, upper(id_number)) WHERE id_number IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX app_pm_parties_user ON public.app_pm_parties(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX app_pm_parties_client ON public.app_pm_parties(client_id) WHERE client_id IS NOT NULL;

-- ---------------------------------------------------------------- buildings and units
CREATE TABLE public.app_pm_buildings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  name_ar text CHECK (char_length(name_ar) <= 160),
  name_en text CHECK (char_length(name_en) <= 160),
  -- The developer's project the building stands in, when it is one.
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  building_number text CHECK (char_length(building_number) BETWEEN 1 AND 40),
  city text CHECK (char_length(city) <= 80),
  district text CHECK (char_length(district) <= 80),
  address text CHECK (char_length(address) <= 300),
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  -- Shared areas a repair or a cost can belong to: [{"key","label_ar","label_en"}].
  common_areas jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(common_areas) = 'array'),
  manager_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  notes text CHECK (char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> ''));
CREATE UNIQUE INDEX app_pm_buildings_number ON public.app_pm_buildings(workspace_id, project_id, lower(building_number))
  WHERE project_id IS NOT NULL AND building_number IS NOT NULL AND status = 'active';

-- The property layer over a unit. A developer's unit stays theirs: its facts are read
-- from its record and never written here, and its sales status is never touched.
CREATE TABLE public.app_pm_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  inventory_unit_id uuid REFERENCES public.records(id) ON DELETE RESTRICT,
  building_id uuid REFERENCES public.app_pm_buildings(id),
  -- Facts of a unit that is in no inventory (an owner's own apartment).
  label text CHECK (char_length(label) BETWEEN 1 AND 80),
  unit_number text CHECK (char_length(unit_number) <= 40),
  floor text CHECK (char_length(floor) <= 20),
  area numeric(10,2) CHECK (area > 0),
  bedrooms integer CHECK (bedrooms BETWEEN 0 AND 50),
  unit_type text CHECK (char_length(unit_type) <= 60),
  -- The four rental states. Lease is kept by the lease steps (stage 2); the other three
  -- change only by a recorded step, never by a timer and never because a lease ended.
  occupancy text NOT NULL DEFAULT 'unknown' CHECK (occupancy IN ('vacant', 'occupied', 'unknown')),
  lease_state text NOT NULL DEFAULT 'none' CHECK (lease_state IN ('none', 'draft', 'pending', 'active', 'ended')),
  readiness text NOT NULL DEFAULT 'inspection_required' CHECK (readiness IN ('inspection_required', 'repair', 'cleaning', 'ready', 'blocked')),
  marketing text NOT NULL DEFAULT 'not_authorised' CHECK (marketing IN ('not_authorised', 'approved', 'published', 'paused', 'withdrawn')),
  keys_with text NOT NULL DEFAULT 'unknown' CHECK (keys_with IN ('office', 'tenant', 'owner', 'unknown')),
  manager_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (inventory_unit_id IS NOT NULL OR label IS NOT NULL));
CREATE UNIQUE INDEX app_pm_units_inventory ON public.app_pm_units(inventory_unit_id) WHERE inventory_unit_id IS NOT NULL AND status = 'active';
CREATE INDEX app_pm_units_building ON public.app_pm_units(building_id);
CREATE INDEX app_pm_units_manager ON public.app_pm_units(manager_user_id);

-- Who owns a unit, by share and dates. Shares on any one day add up to 100 at most.
CREATE TABLE public.app_pm_ownership (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  share numeric(7,4) NOT NULL CHECK (share > 0 AND share <= 100),
  effective_from date NOT NULL,
  effective_to date,
  evidence_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  note text CHECK (char_length(note) <= 500),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ended_at timestamptz,
  end_reason text CHECK (char_length(end_reason) <= 500),
  CHECK (effective_to IS NULL OR effective_to >= effective_from));
CREATE INDEX app_pm_ownership_unit ON public.app_pm_ownership(pm_unit_id, effective_from);
CREATE INDEX app_pm_ownership_party ON public.app_pm_ownership(party_id);

-- ---------------------------------------------------------------- management agreements
CREATE TABLE public.app_pm_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 40),
  -- Who signs for the owners of the covered units.
  owner_party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'ended', 'cancelled')),
  starts_on date NOT NULL,
  ends_on date,
  signed_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  notes text CHECK (char_length(notes) <= 2000),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  ended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ended_at timestamptz,
  end_reason text CHECK (char_length(end_reason) <= 500),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR ends_on >= starts_on));
CREATE UNIQUE INDEX app_pm_agreements_number ON public.app_pm_agreements(workspace_id, lower(number));

CREATE TABLE public.app_pm_agreement_units (
  agreement_id uuid NOT NULL REFERENCES public.app_pm_agreements(id) ON DELETE CASCADE,
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  PRIMARY KEY (agreement_id, pm_unit_id));
CREATE INDEX app_pm_agreement_units_unit ON public.app_pm_agreement_units(pm_unit_id);

-- Terms by date. The terms in force on a day are the latest approved row that started by
-- then; a fee change is a new row, so what was charged before it stays as it was.
CREATE TABLE public.app_pm_agreement_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_pm_agreements(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  fee_basis text NOT NULL CHECK (fee_basis IN ('percent_of_collected', 'fixed_monthly', 'none')),
  fee_percent numeric(6,3) CHECK (fee_percent BETWEEN 0 AND 100),
  fee_fixed numeric(14,2) CHECK (fee_fixed >= 0),
  -- VAT on the fee. NULL until the accountant sets it; money refuses to post without it.
  vat_percent numeric(5,2) CHECK (vat_percent BETWEEN 0 AND 100),
  can_collect_rent boolean NOT NULL DEFAULT false,
  can_sign_leases boolean NOT NULL DEFAULT false,
  can_market boolean NOT NULL DEFAULT false,
  -- The office approves a repair quote up to this amount without the owner.
  repair_limit numeric(14,2) NOT NULL DEFAULT 0 CHECK (repair_limit >= 0),
  reserve_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (reserve_amount >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  CHECK (fee_basis <> 'percent_of_collected' OR fee_percent IS NOT NULL),
  CHECK (fee_basis <> 'fixed_monthly' OR fee_fixed IS NOT NULL));
CREATE UNIQUE INDEX app_pm_agreement_terms_day ON public.app_pm_agreement_terms(agreement_id, effective_from) WHERE status = 'approved';

-- ---------------------------------------------------------------- files, history, imports
CREATE TABLE public.app_pm_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  entity text NOT NULL CHECK (entity IN ('party', 'building', 'unit', 'agreement', 'lease', 'application', 'inspection', 'request', 'quote', 'receipt', 'bill', 'statement', 'settlement', 'deposit')),
  entity_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'document' CHECK (kind IN ('document', 'photo', 'evidence', 'contract', 'receipt', 'statement')),
  -- The checklist item a photo proves (inspections, completed repairs).
  item_key text CHECK (char_length(item_key) <= 60),
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  removed_at timestamptz);
CREATE UNIQUE INDEX app_pm_files_link ON public.app_pm_files(entity, entity_id, file_id, coalesce(item_key, '')) WHERE removed_at IS NULL;
CREATE INDEX app_pm_files_entity ON public.app_pm_files(entity, entity_id) WHERE removed_at IS NULL;

-- Append-only: who changed what, from where, and why.
CREATE TABLE public.app_pm_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  workspace_id uuid,
  actor_id uuid,
  source text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'import', 'portal', 'system')),
  entity text NOT NULL,
  entity_id uuid,
  pm_unit_id uuid,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  reason text,
  request_id text);
CREATE INDEX app_pm_log_entity ON public.app_pm_log(entity, entity_id, at DESC);
CREATE INDEX app_pm_log_unit ON public.app_pm_log(pm_unit_id, at DESC) WHERE pm_unit_id IS NOT NULL;

CREATE FUNCTION app_private.pm_log_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'pm_log_immutable: The change history cannot be changed' USING ERRCODE = 'WS403'; END $$;
CREATE TRIGGER app_pm_log_immutable BEFORE UPDATE OR DELETE ON public.app_pm_log
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_log_immutable();

CREATE TABLE public.app_pm_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  source_name text NOT NULL CHECK (char_length(source_name) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed', 'applied', 'reverted')),
  row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 2000),
  rows jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
  preview jsonb NOT NULL,
  result jsonb,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  applied_at timestamptz,
  reverted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reverted_at timestamptz);

-- A row's stable key in its source file, so a repeated import finds what it made.
CREATE TABLE public.app_pm_source_keys (
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 60),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 200),
  entity text NOT NULL CHECK (entity IN ('party', 'building', 'unit', 'ownership', 'lease')),
  entity_id uuid NOT NULL,
  import_id uuid REFERENCES public.app_pm_imports(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, source, key, entity));

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_pm_parties', 'app_pm_buildings', 'app_pm_units', 'app_pm_ownership', 'app_pm_agreements',
    'app_pm_agreement_units', 'app_pm_agreement_terms', 'app_pm_files', 'app_pm_log', 'app_pm_imports', 'app_pm_source_keys'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_pm_log_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.pm_ws() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.workspace_of_kind('property') $$;

-- The signed-in person, or NULL.
CREATE FUNCTION app_private.pm_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.app_user_id() $$;

-- none / own / team / all for a property key; system owners see everything.
CREATE FUNCTION app_private.pm_scope(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.is_foundation_administrator() THEN 'all' ELSE app_private.can('property', p_key) END $$;

CREATE FUNCTION app_private.pm_holds(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.pm_scope(p_key) <> 'none' $$;

-- Refusals carry a stable code before the colon (src/lib/propertyManagement/errors.ts words them).
CREATE FUNCTION app_private.pm_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.pm_holds(p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
END $$;

-- Whoever runs a unit: its own manager, else its building's.
CREATE FUNCTION app_private.pm_unit_manager(p_unit uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(u.manager_user_id, b.manager_user_id) FROM public.app_pm_units u
    LEFT JOIN public.app_pm_buildings b ON b.id = u.building_id WHERE u.id = p_unit $$;

-- Does the caller see a row under p_key? "own" and "team" follow the person the row is
-- assigned to (p_assignee) or the manager of its unit (p_unit); "all" sees everything.
CREATE FUNCTION app_private.pm_sees(p_key text, p_assignee uuid, p_unit uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text := app_private.pm_scope(p_key); me uuid; mgr uuid;
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  me := app_private.pm_actor();
  IF me IS NULL THEN RETURN false; END IF;
  mgr := CASE WHEN p_unit IS NULL THEN NULL ELSE app_private.pm_unit_manager(p_unit) END;
  IF p_assignee = me OR mgr = me THEN RETURN true; END IF;
  IF s = 'team' THEN
    RETURN (p_assignee IS NOT NULL AND p_assignee IN (SELECT app_private.team_user_ids(app_private.pm_ws())))
        OR (mgr IS NOT NULL AND mgr IN (SELECT app_private.team_user_ids(app_private.pm_ws())));
  END IF;
  RETURN false;
END $$;

CREATE FUNCTION app_private.pm_log(p_entity text, p_entity_id uuid, p_action text, p_unit uuid DEFAULT NULL,
  p_details jsonb DEFAULT '{}', p_reason text DEFAULT NULL, p_source text DEFAULT 'app', p_request text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_pm_log(workspace_id, actor_id, source, entity, entity_id, pm_unit_id, action, details, reason, request_id)
  VALUES (app_private.pm_ws(), app_private.pm_actor(), p_source, p_entity, p_entity_id, p_unit, p_action, coalesce(p_details, '{}'), p_reason, p_request) $$;

-- A number from a payload; NULL when it is not one.
CREATE FUNCTION app_private.pm_num(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  v := nullif(btrim(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫,', '01234567890123456789.')), '')::numeric;
  IF v = 'NaN'::numeric THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- A SAR amount: at most two decimals, never negative. NULL when it is not one.
CREATE FUNCTION app_private.pm_money(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric := app_private.pm_num(p);
BEGIN
  IF v IS NULL OR v < 0 OR v <> round(v, 2) OR v > 999999999999.99 THEN RETURN NULL; END IF;
  RETURN v;
END $$;

CREATE FUNCTION app_private.pm_date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~ '^\d{4}-\d{2}-\d{2}' THEN RETURN NULL; END IF;
  RETURN left(p, 10)::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.pm_text(p text, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(left(btrim(coalesce(p, '')), p_max), '') $$;

-- Today in the company's time zone (Riyadh unless the company changed it).
CREATE FUNCTION app_private.pm_today() RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT (now() AT TIME ZONE coalesce(app_private.ws_tz(app_private.workspace_of_kind('sales')), 'Asia/Riyadh'))::date $$;

-- The workspace's settings over the product defaults. Money and portals start off.
CREATE FUNCTION app_private.pm_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT '{"rent_enabled": false, "rent_rules_note": "", "portals": {"owner": false, "tenant": false, "contractor": false},
           "ejar_mode": "manual", "reminder_days": [3, 0], "lease_notice_days": 60, "agreement_notice_days": 60}'::jsonb
      || coalesce((SELECT w.settings->'property' FROM public.app_workspaces w WHERE w.id = app_private.pm_ws()), '{}'::jsonb) $$;

-- A party's display name in one language, falling back to the other.
CREATE FUNCTION app_private.pm_party_name(p public.app_pm_parties) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(nullif(btrim(p.name_ar), ''), nullif(btrim(p.name_en), '')) $$;

-- Serialises everything that changes one unit's commitments (ownership, leases, states).
CREATE FUNCTION app_private.pm_lock_unit(p_unit uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('app-pm-unit:' || p_unit::text, 0)) $$;

REVOKE ALL ON FUNCTION app_private.pm_ws(), app_private.pm_actor(), app_private.pm_scope(text), app_private.pm_holds(text),
  app_private.pm_require(text), app_private.pm_unit_manager(uuid), app_private.pm_sees(text, uuid, uuid),
  app_private.pm_log(text, uuid, text, uuid, jsonb, text, text, text), app_private.pm_num(text), app_private.pm_money(text),
  app_private.pm_date(text), app_private.pm_text(text, integer), app_private.pm_today(), app_private.pm_settings(),
  app_private.pm_party_name(public.app_pm_parties), app_private.pm_lock_unit(uuid), app_private.pm_log_immutable()
  FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
