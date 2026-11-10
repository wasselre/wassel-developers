-- Procurement, foundations (owner, 2026-11-09; build plan https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY,
-- tab "Procurement"; docs/procurement.md). A site team asks for what it needs, a buyer compares
-- supplier quotes, an approver awards, and the order goes out only once Finance has reserved the
-- money and Legal's terms are clear; the receiving inspector records what was accepted.
-- Procurement buys company-paid work only (ruling 1).
--
-- This file holds what every step stands on:
--
-- * The workspace's permissions (procurement.*, Arabic and English labels), its working roles
--   and their keys. The workspace and its Manager and Member came with the shared groundwork
--   (20261110100000), before these keys existed, so every new key is given to the Manager here.
--   The Member holds nothing.
-- * Settings in app_workspaces.settings->'procurement' over product defaults: the Legal
--   exemption limit starts empty (ruling 12: every order goes to Legal until someone sets it).
-- * Requests, packages and their scope versions, supplier quotes kept as received (never
--   edited; comparison adjustments are separate rows with a reason), awards tied to one scope
--   version and one quote version, orders with their versions, lines and priced variations,
--   receipts with delivered, accepted, held and rejected quantities.
-- * One record of every change (app_proc_log, append-only), file links, numbering.
-- * The files a procurement row carries open to whoever sees that row (policy
--   app_files_follow_procurement), and a row takes only a file its attacher may already open.
-- * proc_receipt is sent by the receiving inspector (parent decision 2026-11-10): its sender
--   key becomes procurement.receiving.inspect, so inspectors need no key that shows prices.
--
-- No grants on the tables: browsers read and write only through the checked functions of the
-- next two migrations, which refuse with a stable code before the colon. Additive and
-- backward compatible; no company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('procurement.today.view', 'procurement', true, false, 'See the Procurement Today page', 'عرض صفحة اليوم في المشتريات', 1),
 ('procurement.requests.view', 'procurement', true, false, 'See purchase requests and take on repairs from Property management (own: the ones you raised)',
  'عرض طلبات الشراء واستلام طلبات الصيانة من إدارة الأملاك (الخاصة: التي رفعتها)', 2),
 ('procurement.requests.create', 'procurement', false, false, 'Raise purchase requests and edit them until they are approved', 'رفع طلبات الشراء وتعديلها حتى تُعتمد', 3),
 ('procurement.requests.approve', 'procurement', false, false, 'Approve or reject the need in a purchase request', 'اعتماد الاحتياج في طلب الشراء أو رفضه', 4),
 ('procurement.packages.manage', 'procurement', false, false, 'Group requests into packages, record and compare supplier quotes, and recommend an award',
  'تجميع الطلبات في حزم وتسجيل عروض الموردين ومقارنتها والتوصية بالترسية', 5),
 ('procurement.awards.approve', 'procurement', false, false, 'Approve awards and priced changes to orders', 'اعتماد الترسية والتغييرات المسعّرة على أوامر الشراء', 6),
 ('procurement.orders.view', 'procurement', true, false, 'See purchase orders with their prices, and their deliveries (own: orders you made or that carry your requests; to change or cancel an order a colleague sent for funding, give All)',
  'عرض أوامر الشراء بأسعارها واستلاماتها (الخاصة: الأوامر التي أعددتها أو التي تحمل طلباتك؛ ولتغيير أمر أرسله زميل للتمويل أو إلغائه امنح «الكل»)', 7),
 ('procurement.orders.issue', 'procurement', false, false, 'Draft purchase orders, send them for funding and legal review, issue them and propose changes',
  'إعداد أوامر الشراء وإرسالها للتمويل والمراجعة القانونية وإصدارها واقتراح تغييرات عليها', 8),
 ('procurement.receiving.inspect', 'procurement', false, false, 'Record deliveries and accept, hold or reject quantities, without seeing prices',
  'تسجيل الاستلامات وقبول الكميات أو حجزها أو رفضها دون رؤية الأسعار', 9),
 ('procurement.receiving.correct', 'procurement', false, false, 'Reverse or change an accepted quantity, with a reason', 'عكس كمية مقبولة أو تعديلها مع ذكر السبب', 10),
 ('procurement.history.view', 'procurement', false, false, 'See the Procurement change history', 'عرض سجل التغييرات في المشتريات', 11),
 ('procurement.settings', 'procurement', false, false, 'Change Procurement settings, including the legal exemption limit, and switch Procurement off or on',
  'تعديل إعدادات المشتريات ومنها حد الإعفاء من المراجعة القانونية، وإيقاف المشتريات أو تشغيلها', 12)
ON CONFLICT (key) DO NOTHING;

-- The working roles. The Manager and the default Member came with the kind.
INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, v.key, v.en, v.ar, v.descr, v.sort
  FROM public.app_workspaces w, (VALUES
    ('site_requester', 'Site requester', 'طالب الموقع', 'Raises requests for a project and follows them', 20),
    ('buyer', 'Buyer', 'مشترٍ', 'Packages requests, records and compares quotes, recommends awards and issues orders', 30),
    ('project_approver', 'Project approver', 'معتمد المشروع', 'Approves the need, the award and any priced change', 40),
    ('receiving_inspector', 'Receiving inspector', 'مفتش الاستلام', 'Records deliveries and accepts, holds or rejects quantities', 50)
  ) v(key, en, ar, descr, sort)
 WHERE w.kind = 'procurement'
ON CONFLICT (workspace_id, key) DO NOTHING;

-- The Manager holds every Procurement key, these included (they did not exist when the role was made).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'procurement'
  JOIN public.app_permission_catalog c ON c.workspace_kind = 'procurement'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    ('site_requester', 'procurement.today.view', 'own'), ('site_requester', 'procurement.requests.view', 'own'),
    ('site_requester', 'procurement.requests.create', 'all'),
    ('buyer', 'procurement.today.view', 'all'), ('buyer', 'procurement.requests.view', 'all'), ('buyer', 'procurement.packages.manage', 'all'),
    ('buyer', 'procurement.orders.view', 'all'), ('buyer', 'procurement.orders.issue', 'all'), ('buyer', 'procurement.suppliers.view', 'all'),
    ('buyer', 'procurement.suppliers.manage', 'all'), ('buyer', 'procurement.history.view', 'all'),
    ('project_approver', 'procurement.today.view', 'all'), ('project_approver', 'procurement.requests.view', 'all'),
    ('project_approver', 'procurement.requests.approve', 'all'), ('project_approver', 'procurement.awards.approve', 'all'),
    ('project_approver', 'procurement.orders.view', 'all'), ('project_approver', 'procurement.suppliers.view', 'all'),
    ('project_approver', 'procurement.history.view', 'all'),
    ('receiving_inspector', 'procurement.today.view', 'own'), ('receiving_inspector', 'procurement.receiving.inspect', 'all')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'procurement'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- The receiving inspector sends the accepted delivery to Finance (parent decision 2026-11-10).
UPDATE public.app_handoff_types SET from_key = 'procurement.receiving.inspect'
 WHERE key = 'proc_receipt' AND from_key = 'procurement.orders.view';

-- ---------------------------------------------------------------- requests
CREATE TABLE public.app_proc_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 40),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  -- Where the need came from: a site team, or a company-paid repair handed over by Property management.
  origin text NOT NULL DEFAULT 'site' CHECK (origin IN ('site', 'repair')),
  -- A project and a building only (ruling 3: no site list in v1).
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  building text CHECK (char_length(building) <= 80),
  unit_label text CHECK (char_length(unit_label) <= 120),
  pm_repair_id uuid,
  pm_handoff_id uuid REFERENCES public.app_handoffs(id),
  -- Finance's cost code, as text: Finance checks it when it answers the funding request.
  cost_code text CHECK (cost_code ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$'),
  need_by date,
  notes text CHECK (char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'cancelled')),
  -- Who needs it: the requester, or for a repair the person in Property management who sent it.
  requested_by uuid REFERENCES public.users(id),
  submitted_at timestamptz,
  approved_by uuid REFERENCES public.users(id),
  approved_at timestamptz,
  approval_mode text CHECK (approval_mode IN ('procurement', 'property')),
  decision_note text CHECK (char_length(decision_note) <= 1000),
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_proc_requests_own_approval CHECK (approved_by IS NULL OR approval_mode = 'property'
    OR (approved_by IS DISTINCT FROM requested_by AND approved_by IS DISTINCT FROM created_by))
);
CREATE UNIQUE INDEX app_proc_requests_key ON public.app_proc_requests(created_by, request_key) WHERE request_key IS NOT NULL;
-- One live request per repair.
CREATE UNIQUE INDEX app_proc_requests_repair ON public.app_proc_requests(pm_repair_id) WHERE pm_repair_id IS NOT NULL AND status <> 'cancelled';
CREATE INDEX app_proc_requests_status ON public.app_proc_requests(status, created_at DESC);

CREATE TABLE public.app_proc_request_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.app_proc_requests(id),
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 500),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 300),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  unit text NOT NULL CHECK (char_length(btrim(unit)) BETWEEN 1 AND 20),
  notes text CHECK (char_length(notes) <= 500),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  UNIQUE (request_id, line_no)
);
CREATE INDEX app_proc_request_lines_request ON public.app_proc_request_lines(request_id) WHERE status = 'active';

-- ---------------------------------------------------------------- packages and quotes
CREATE TABLE public.app_proc_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 40),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  -- Every request in a package shares its project and cost code, so its order asks for one reservation.
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  cost_code text CHECK (cost_code ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$'),
  -- The scope suppliers quote against. A change of scope (file, note or requests) is a new
  -- version and voids the awards made on earlier ones.
  scope_version integer NOT NULL DEFAULT 1 CHECK (scope_version >= 1),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ordered', 'cancelled')),
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_proc_packages_key ON public.app_proc_packages(created_by, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE public.app_proc_package_scopes (
  package_id uuid NOT NULL REFERENCES public.app_proc_packages(id),
  version integer NOT NULL CHECK (version >= 1),
  file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  note text CHECK (char_length(note) <= 2000),
  request_ids uuid[] NOT NULL DEFAULT '{}',
  reason text CHECK (char_length(reason) <= 500),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (package_id, version)
);

-- Which requests a package groups. A request sits in one live package at a time.
CREATE TABLE public.app_proc_package_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.app_proc_packages(id),
  request_id uuid NOT NULL REFERENCES public.app_proc_requests(id),
  added_by uuid REFERENCES public.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id),
  removed_at timestamptz
);
CREATE UNIQUE INDEX app_proc_package_requests_live ON public.app_proc_package_requests(request_id) WHERE removed_at IS NULL;
CREATE INDEX app_proc_package_requests_package ON public.app_proc_package_requests(package_id) WHERE removed_at IS NULL;

-- A supplier's quote as received. Never edited: a revised price is a new version, and the
-- comparison's corrections are adjustments with a reason.
CREATE TABLE public.app_proc_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.app_proc_packages(id),
  supplier_party_id uuid NOT NULL REFERENCES public.app_parties(id),
  version_no integer NOT NULL CHECK (version_no >= 1),
  scope_version integer NOT NULL CHECK (scope_version >= 1),
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'superseded', 'withdrawn')),
  -- Whether the supplier's prices include VAT, and at which rate.
  vat_basis text NOT NULL CHECK (vat_basis IN ('exclusive', 'inclusive')),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  lead_time_days integer CHECK (lead_time_days BETWEEN 0 AND 730),
  valid_until date,
  received_on date NOT NULL,
  reference text CHECK (char_length(reference) <= 80),
  exclusions text CHECK (char_length(exclusions) <= 2000),
  original_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  before_vat numeric(14,2) NOT NULL CHECK (before_vat >= 0),
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  total numeric(14,2) NOT NULL CHECK (total >= 0),
  withdraw_reason text CHECK (char_length(withdraw_reason) <= 500),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  recorded_by uuid REFERENCES public.users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, supplier_party_id, version_no)
);
CREATE UNIQUE INDEX app_proc_quotes_current ON public.app_proc_quotes(package_id, supplier_party_id) WHERE status = 'current';
CREATE UNIQUE INDEX app_proc_quotes_key ON public.app_proc_quotes(recorded_by, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE public.app_proc_quote_lines (
  quote_id uuid NOT NULL REFERENCES public.app_proc_quotes(id),
  request_line_id uuid NOT NULL REFERENCES public.app_proc_request_lines(id),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  -- As the supplier wrote it (with or without VAT, per the quote's basis); NULL: not quoted.
  unit_price_quoted numeric(16,4) CHECK (unit_price_quoted >= 0),
  -- Before VAT, worked out from the price as written.
  unit_price numeric(16,4) CHECK (unit_price >= 0),
  amount numeric(14,2) CHECK (amount >= 0),
  note text CHECK (char_length(note) <= 500),
  PRIMARY KEY (quote_id, request_line_id),
  CHECK ((unit_price_quoted IS NULL) = (amount IS NULL))
);

CREATE TABLE public.app_proc_quote_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES public.app_proc_quotes(id),
  request_line_id uuid REFERENCES public.app_proc_request_lines(id),
  -- Before VAT; positive adds (a missing item priced from elsewhere, delivery), negative removes.
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  added_by uuid REFERENCES public.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_by uuid REFERENCES public.users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (char_length(withdraw_reason) <= 500)
);
CREATE INDEX app_proc_quote_adjustments_quote ON public.app_proc_quote_adjustments(quote_id);

-- ---------------------------------------------------------------- awards
CREATE TABLE public.app_proc_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.app_proc_packages(id),
  scope_version integer NOT NULL,
  quote_id uuid NOT NULL REFERENCES public.app_proc_quotes(id),
  quote_version integer NOT NULL,
  supplier_party_id uuid NOT NULL REFERENCES public.app_parties(id),
  status text NOT NULL DEFAULT 'recommended' CHECK (status IN ('recommended', 'approved', 'rejected', 'void')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  single_source boolean NOT NULL DEFAULT false,
  single_source_reason text CHECK (char_length(single_source_reason) <= 1000),
  recommended_by uuid NOT NULL REFERENCES public.users(id),
  recommended_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 1000),
  void_reason text CHECK (char_length(void_reason) <= 500),
  voided_at timestamptz,
  CONSTRAINT app_proc_awards_four_eyes CHECK (decided_by IS NULL OR decided_by <> recommended_by)
);
CREATE UNIQUE INDEX app_proc_awards_live ON public.app_proc_awards(package_id) WHERE status IN ('recommended', 'approved');

-- ---------------------------------------------------------------- orders
CREATE TABLE public.app_proc_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 40),
  package_id uuid NOT NULL REFERENCES public.app_proc_packages(id),
  award_id uuid NOT NULL REFERENCES public.app_proc_awards(id),
  supplier_party_id uuid NOT NULL REFERENCES public.app_parties(id),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  cost_code text CHECK (cost_code ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$'),
  -- draft until first issued; issued afterwards. A priced change after issue is a new version
  -- that is issued again (version > issued_version means it waits for that).
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  issued_version integer,
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  before_vat numeric(14,2) NOT NULL CHECK (before_vat >= 0),
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  total numeric(14,2) NOT NULL CHECK (total >= 0),
  -- The terms the order is placed on: Legal's approved standard purchase terms (that exact
  -- version), or the order's own terms in a file.
  terms_mode text NOT NULL DEFAULT 'custom' CHECK (terms_mode IN ('standard', 'custom')),
  standard_terms jsonb CHECK (standard_terms IS NULL OR jsonb_typeof(standard_terms) = 'object'),
  terms_file_id uuid REFERENCES public.files(id) ON DELETE SET NULL,
  deliver_by date,
  delivery_note text CHECK (char_length(delivery_note) <= 1000),
  -- How each gate was met for the issued version.
  funding_mode text CHECK (funding_mode IN ('reserved', 'manual')),
  legal_mode text CHECK (legal_mode IN ('exempt', 'cleared', 'manual')),
  funding_handoff_id uuid REFERENCES public.app_handoffs(id),
  legal_handoff_id uuid REFERENCES public.app_handoffs(id),
  issued_handoff_id uuid REFERENCES public.app_handoffs(id),
  issued_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  issued_by uuid REFERENCES public.users(id),
  issued_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  cancelled_by uuid REFERENCES public.users(id),
  cancelled_at timestamptz,
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The issued file is saved before the order shows Issued.
  CONSTRAINT app_proc_orders_issued_file CHECK (status <> 'issued' OR (issued_file_id IS NOT NULL AND issued_version IS NOT NULL)),
  CONSTRAINT app_proc_orders_terms CHECK (terms_mode <> 'standard' OR standard_terms IS NOT NULL)
);
CREATE UNIQUE INDEX app_proc_orders_package ON public.app_proc_orders(package_id) WHERE status <> 'cancelled';

CREATE TABLE public.app_proc_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.app_proc_orders(id),
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 999),
  request_line_id uuid REFERENCES public.app_proc_request_lines(id),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 300),
  qty numeric(14,3) NOT NULL CHECK (qty >= 0),
  unit text NOT NULL CHECK (char_length(btrim(unit)) BETWEEN 1 AND 20),
  unit_price numeric(16,4) NOT NULL CHECK (unit_price >= 0),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  -- The quantity of the version last issued: deliveries are accepted against this.
  issued_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (issued_qty >= 0),
  UNIQUE (order_id, line_no)
);
CREATE INDEX app_proc_order_lines_order ON public.app_proc_order_lines(order_id);

-- Each version of an order as it stood: what Finance reserved and Legal cleared.
CREATE TABLE public.app_proc_order_versions (
  order_id uuid NOT NULL REFERENCES public.app_proc_orders(id),
  version integer NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  reason text CHECK (char_length(reason) <= 500),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, version)
);

CREATE TABLE public.app_proc_variations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.app_proc_orders(id),
  base_version integer NOT NULL,
  -- [{order_line_id, qty?, unit_price?, remove?} | {new: {description, qty, unit, unit_price}}]
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'array'),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  delta_before_vat numeric(14,2) NOT NULL,
  priced boolean NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'withdrawn', 'void')),
  proposed_by uuid NOT NULL REFERENCES public.users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 1000),
  applied_version integer,
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  CONSTRAINT app_proc_variations_four_eyes CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
CREATE UNIQUE INDEX app_proc_variations_open ON public.app_proc_variations(order_id) WHERE status = 'proposed';
CREATE UNIQUE INDEX app_proc_variations_key ON public.app_proc_variations(proposed_by, request_key) WHERE request_key IS NOT NULL;

-- ---------------------------------------------------------------- receiving
CREATE TABLE public.app_proc_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 40),
  order_id uuid NOT NULL REFERENCES public.app_proc_orders(id),
  -- The issued version received against (its proc_order_issued handoff carries the prices).
  order_version integer NOT NULL,
  -- A draft moves nothing; final counts; void was a draft thrown away.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final', 'void')),
  version integer NOT NULL DEFAULT 1,
  delivered_on date NOT NULL,
  delivery_ref text CHECK (char_length(delivery_ref) <= 80),
  note text CHECK (char_length(note) <= 2000),
  handoff_id uuid REFERENCES public.app_handoffs(id),
  finalised_by uuid REFERENCES public.users(id),
  finalised_at timestamptz,
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 120),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_proc_receipts_key ON public.app_proc_receipts(created_by, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX app_proc_receipts_order ON public.app_proc_receipts(order_id, status);

CREATE TABLE public.app_proc_receipt_lines (
  receipt_id uuid NOT NULL REFERENCES public.app_proc_receipts(id),
  order_line_id uuid NOT NULL REFERENCES public.app_proc_order_lines(id),
  delivered numeric(14,3) NOT NULL CHECK (delivered >= 0),
  accepted numeric(14,3) NOT NULL DEFAULT 0 CHECK (accepted >= 0),
  held numeric(14,3) NOT NULL DEFAULT 0 CHECK (held >= 0),
  rejected numeric(14,3) NOT NULL DEFAULT 0 CHECK (rejected >= 0),
  reason text CHECK (char_length(reason) <= 500),
  PRIMARY KEY (receipt_id, order_line_id),
  CONSTRAINT app_proc_receipt_lines_adds_up CHECK (delivered = accepted + held + rejected)
);

CREATE TABLE public.app_proc_receipt_versions (
  receipt_id uuid NOT NULL REFERENCES public.app_proc_receipts(id),
  version integer NOT NULL,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
  reason text CHECK (char_length(reason) <= 500),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (receipt_id, version)
);

-- ---------------------------------------------------------------- files, numbering, history
CREATE TABLE public.app_proc_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity text NOT NULL CHECK (entity IN ('request', 'package', 'quote', 'order', 'receipt', 'variation')),
  entity_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'document' CHECK (kind IN ('document', 'specification', 'scope', 'quote', 'terms', 'issued', 'delivery', 'evidence')),
  added_by uuid REFERENCES public.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id),
  removed_at timestamptz,
  remove_reason text CHECK (char_length(remove_reason) <= 500)
);
CREATE UNIQUE INDEX app_proc_files_link ON public.app_proc_files(entity, entity_id, file_id, kind) WHERE removed_at IS NULL;
CREATE INDEX app_proc_files_entity ON public.app_proc_files(entity, entity_id) WHERE removed_at IS NULL;
CREATE INDEX app_proc_files_file ON public.app_proc_files(file_id) WHERE removed_at IS NULL;

CREATE TABLE public.app_proc_counters (
  kind text NOT NULL CHECK (kind IN ('request', 'package', 'order', 'receipt')),
  year integer NOT NULL,
  last integer NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, year)
);

-- Append-only: who changed what, and why.
CREATE TABLE public.app_proc_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  entity text NOT NULL,
  entity_id uuid,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  request_id text
);
CREATE INDEX app_proc_log_entity ON public.app_proc_log(entity, entity_id, at DESC);
CREATE TRIGGER app_proc_log_append_only BEFORE UPDATE OR DELETE ON public.app_proc_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

-- A quote as received is never edited: only its status may move.
CREATE FUNCTION app_private.proc_quote_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'app_proc_quote_lines' THEN
    RAISE EXCEPTION 'quote_frozen: a quote is kept as received; record a new version instead' USING ERRCODE = 'WS409';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'withdraw_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'withdraw_reason') THEN
    RAISE EXCEPTION 'quote_frozen: a quote is kept as received; record a new version instead' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_proc_quotes_frozen BEFORE UPDATE ON public.app_proc_quotes FOR EACH ROW EXECUTE FUNCTION app_private.proc_quote_frozen();
CREATE TRIGGER app_proc_quote_lines_frozen BEFORE UPDATE OR DELETE ON public.app_proc_quote_lines FOR EACH ROW EXECUTE FUNCTION app_private.proc_quote_frozen();

-- A row takes only a file its attacher uploaded or can already open (shared groundwork).
CREATE FUNCTION app_private.proc_file_attach_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.file_attachable(NEW.file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_proc_files_attach_guard BEFORE INSERT ON public.app_proc_files
  FOR EACH ROW EXECUTE FUNCTION app_private.proc_file_attach_guard();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_proc_requests', 'app_proc_request_lines', 'app_proc_packages', 'app_proc_package_scopes',
    'app_proc_package_requests', 'app_proc_quotes', 'app_proc_quote_lines', 'app_proc_quote_adjustments', 'app_proc_awards',
    'app_proc_orders', 'app_proc_order_lines', 'app_proc_order_versions', 'app_proc_variations', 'app_proc_receipts',
    'app_proc_receipt_lines', 'app_proc_receipt_versions', 'app_proc_files', 'app_proc_counters', 'app_proc_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_proc_log_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.proc_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.app_user_id() $$;

-- none / own / team / all for a Procurement key; system owners see everything.
CREATE FUNCTION app_private.proc_scope(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.is_system_owner() THEN 'all' ELSE app_private.can('procurement', p_key) END $$;

CREATE FUNCTION app_private.proc_holds(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.proc_scope(p_key) <> 'none' $$;

-- Refusals carry a stable code before the colon (src/lib/procurement/errors.ts words them).
CREATE FUNCTION app_private.proc_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.proc_holds(p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
  RETURN me;
END $$;

-- Changes wait while Procurement is switched off (its settings switch it on again).
CREATE FUNCTION app_private.proc_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.workspace_on('procurement') THEN
    RAISE EXCEPTION 'procurement_off: Procurement is switched off' USING ERRCODE = 'WS409';
  END IF;
END $$;

-- Does the caller see a row that belongs to these people under a scoped key?
CREATE FUNCTION app_private.proc_sees(p_key text, p_people uuid[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text := app_private.proc_scope(p_key); me uuid;
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  me := app_private.proc_actor();
  IF me IS NULL THEN RETURN false; END IF;
  IF me = ANY (coalesce(p_people, '{}')) THEN RETURN true; END IF;
  IF s = 'team' THEN
    RETURN EXISTS (SELECT 1 FROM unnest(coalesce(p_people, '{}')) p(id)
                    WHERE p.id IN (SELECT app_private.team_user_ids(app_private.workspace_of_kind('procurement'))));
  END IF;
  RETURN false;
END $$;

CREATE FUNCTION app_private.proc_log(p_entity text, p_entity_id uuid, p_action text, p_details jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL, p_request text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_proc_log(actor_id, entity, entity_id, action, details, reason, request_id)
  VALUES (app_private.proc_actor(), p_entity, p_entity_id, p_action, coalesce(p_details, '{}'::jsonb), p_reason, p_request) $$;

-- Numbers typed in Arabic or Persian digits read as numbers; NULL when it is not one.
CREATE FUNCTION app_private.proc_num(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  v := nullif(btrim(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫,', '01234567890123456789.')), '')::numeric;
  IF v = 'NaN'::numeric THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- A quantity: more than zero, at most three decimals.
CREATE FUNCTION app_private.proc_qty(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric := app_private.proc_num(p);
BEGIN
  IF v IS NULL OR v <= 0 OR v <> round(v, 3) OR v > 99999999999 THEN RETURN NULL; END IF;
  RETURN v;
END $$;

-- A unit price: zero or more, at most four decimals.
CREATE FUNCTION app_private.proc_price(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric := app_private.proc_num(p);
BEGIN
  IF v IS NULL OR v < 0 OR v <> round(v, 4) OR v > 999999999999 THEN RETURN NULL; END IF;
  RETURN v;
END $$;

CREATE FUNCTION app_private.proc_date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~ '^\d{4}-\d{2}-\d{2}' THEN RETURN NULL; END IF;
  RETURN left(p, 10)::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.proc_text(p text, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(left(btrim(coalesce(p, '')), p_max), '') $$;

CREATE FUNCTION app_private.proc_uuid(p text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
  RETURN p::uuid;
END $$;

-- VAT on an amount before VAT, to the halala.
CREATE FUNCTION app_private.proc_vat(p_before numeric, p_rate numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT round(coalesce(p_before, 0) * coalesce(p_rate, 0) / 100, 2) $$;

-- An amount as every handoff carries it: SAR as numeric strings with two decimals.
CREATE FUNCTION app_private.proc_amount(p_before numeric, p_rate numeric, p_vat numeric, p_total numeric) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('before_vat', to_char(round(p_before, 2), 'FM999999999990.00'), 'vat_rate', to_char(round(p_rate, 2), 'FM990.00'),
    'vat', to_char(round(p_vat, 2), 'FM999999999990.00'), 'total', to_char(round(p_total, 2), 'FM999999999990.00')) $$;

-- A unit price as a string: up to four decimals, without trailing zeros past two.
CREATE FUNCTION app_private.proc_price_text(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p IS NULL THEN NULL WHEN p = round(p, 2) THEN to_char(p, 'FM999999999990.00')
              ELSE rtrim(to_char(p, 'FM999999999990.0000'), '0') END $$;

CREATE FUNCTION app_private.proc_qty_text(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p IS NULL THEN NULL WHEN p = trunc(p) THEN trunc(p)::text ELSE rtrim(rtrim(p::text, '0'), '.') END $$;

-- The workspace's settings over the product defaults. The Legal exemption limit starts empty.
CREATE FUNCTION app_private.proc_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT '{"legal_exemption_limit": null, "single_source_reason_required": true, "order_prefix": "PO",
           "request_prefix": "PR", "package_prefix": "RFQ", "receipt_prefix": "GRN", "default_vat_rate": "15"}'::jsonb
      || coalesce((SELECT w.settings->'procurement' FROM public.app_workspaces w WHERE w.kind = 'procurement' ORDER BY w.created_at LIMIT 1), '{}'::jsonb) $$;

-- The next number of a kind, per year in Riyadh: PO-2026-0001.
CREATE FUNCTION app_private.proc_next_number(p_kind text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE y integer := extract(year FROM app_private.gw_today())::integer; n integer;
  prefix text := coalesce(nullif(btrim(app_private.proc_settings()->>(p_kind || '_prefix')), ''), upper(left(p_kind, 3)));
BEGIN
  INSERT INTO public.app_proc_counters(kind, year, last) VALUES (p_kind, y, 1)
  ON CONFLICT (kind, year) DO UPDATE SET last = public.app_proc_counters.last + 1
  RETURNING last INTO n;
  RETURN prefix || '-' || y || '-' || lpad(n::text, 4, '0');
END $$;

-- Legal's current approved standard purchase terms, or NULL while Legal has none (or is not
-- released yet). Called by name so this works whether or not Legal's migration is present.
CREATE FUNCTION app_private.proc_standard_terms() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j jsonb;
BEGIN
  IF to_regprocedure('app_private.legal_standard_terms_current()') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT app_private.legal_standard_terms_current()' INTO j;
  IF j IS NULL OR jsonb_typeof(j) <> 'object' OR j->>'version' IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', j->>'id', 'version', j->>'version', 'sha256', j->>'sha256', 'approved_at', j->>'approved_at');
END $$;

-- Links a file to a procurement row (the guard on app_proc_files checks it may be attached).
CREATE FUNCTION app_private.proc_attach(p_entity text, p_entity_id uuid, p_file uuid, p_kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_file IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file) THEN RAISE EXCEPTION 'file_missing: %', p_file USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_proc_files(entity, entity_id, file_id, kind, added_by)
  VALUES (p_entity, p_entity_id, p_file, p_kind, app_private.proc_actor())
  ON CONFLICT (entity, entity_id, file_id, kind) WHERE removed_at IS NULL DO NOTHING;
END $$;

CREATE FUNCTION app_private.proc_files_json(p_entity text, p_entity_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'kind', x.kind, 'name', f.original_name,
      'mime_type', f.mime_type, 'added_by', app_private.person_json(x.added_by), 'added_at', x.added_at) ORDER BY x.added_at), '[]'::jsonb)
    FROM public.app_proc_files x JOIN public.files f ON f.id = x.file_id
   WHERE x.entity = p_entity AND x.entity_id = p_entity_id AND x.removed_at IS NULL $$;

CREATE FUNCTION app_private.proc_lock(p_what text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('app-proc:' || p_what, 0)) $$;

-- The people a request belongs to: who needs it and who wrote it.
CREATE FUNCTION app_private.proc_request_people(p_request uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT array_remove(ARRAY[r.requested_by, r.created_by], NULL) FROM public.app_proc_requests r WHERE r.id = p_request $$;

-- The people an order belongs to: who drafted and issued it, and who raised its requests.
CREATE FUNCTION app_private.proc_order_people(p_order uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT array_remove(ARRAY[o.created_by, o.issued_by], NULL)
      || coalesce((SELECT array_agg(DISTINCT x) FROM public.app_proc_package_requests pr
                     JOIN public.app_proc_requests r ON r.id = pr.request_id,
                     LATERAL unnest(ARRAY[r.requested_by, r.created_by]) x
                    WHERE pr.package_id = o.package_id AND pr.removed_at IS NULL AND x IS NOT NULL), '{}')
    FROM public.app_proc_orders o WHERE o.id = p_order $$;

-- The caller's reach in Procurement, worked out once per call, so a list tests each row with plain
-- lookups instead of the permission functions (as the groundwork's handoff list, 20261111140450): every
-- Procurement key's scope, and the caller's team when a scope is 'team'. The tests below read it; given
-- no context they ask the permission functions, as a single row's check does.
CREATE FUNCTION app_private.proc_ctx() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH s AS MATERIALIZED (
    SELECT c.key, app_private.proc_scope(c.key) AS scope FROM public.app_permission_catalog c WHERE c.key LIKE 'procurement.%')
  SELECT jsonb_build_object('me', app_private.proc_actor(),
    'scopes', coalesce((SELECT jsonb_object_agg(s.key, s.scope) FROM s), '{}'::jsonb),
    'team', CASE WHEN EXISTS (SELECT 1 FROM s WHERE s.scope = 'team')
      THEN (SELECT coalesce(jsonb_agg(u.id), '[]'::jsonb) FROM app_private.team_user_ids(app_private.workspace_of_kind('procurement')) u(id))
      ELSE '[]'::jsonb END) $$;

CREATE FUNCTION app_private.proc_scope_in(p_ctx jsonb, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_ctx IS NULL THEN app_private.proc_scope(p_key) ELSE coalesce(p_ctx->'scopes'->>p_key, 'none') END $$;

CREATE FUNCTION app_private.proc_has(p_ctx jsonb, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.proc_scope_in(p_ctx, p_key) <> 'none' $$;

-- proc_sees from a context: is a row of these people within the caller's scope on a key?
CREATE FUNCTION app_private.proc_reaches(p_ctx jsonb, p_key text, p_people uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE
    WHEN p_ctx IS NULL THEN app_private.proc_sees(p_key, p_people)
    WHEN coalesce(p_ctx->'scopes'->>p_key, 'none') = 'all' THEN true
    WHEN coalesce(p_ctx->'scopes'->>p_key, 'none') NOT IN ('own', 'team') OR (p_ctx->>'me') IS NULL THEN false
    WHEN (p_ctx->>'me')::uuid = ANY (coalesce(p_people, '{}')) THEN true
    ELSE p_ctx->'scopes'->>p_key = 'team'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_ctx->'team') t(id) WHERE t.id::uuid = ANY (coalesce(p_people, '{}')))
  END $$;

-- Who sees a procurement row (and so the files on it), under each row's own Procurement key.
-- Finance and Legal open the files a handoff names through the groundwork's rule
-- (app_files_follow_groundwork), which also closes them when the handoff closes untouched.
CREATE FUNCTION app_private.proc_entity_visible(p_entity text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pkg uuid; ord uuid;
BEGIN
  IF app_private.proc_actor() IS NULL THEN RETURN false; END IF;
  IF app_private.is_system_owner() THEN RETURN true; END IF;
  CASE p_entity
    WHEN 'request' THEN
      RETURN app_private.proc_sees('procurement.requests.view', app_private.proc_request_people(p_id))
          OR app_private.proc_holds('procurement.packages.manage') OR app_private.proc_holds('procurement.requests.approve')
          OR app_private.proc_holds('procurement.awards.approve');
    WHEN 'package', 'quote' THEN
      RETURN app_private.proc_holds('procurement.packages.manage') OR app_private.proc_holds('procurement.awards.approve');
    WHEN 'order', 'variation' THEN
      ord := CASE WHEN p_entity = 'order' THEN p_id ELSE (SELECT v.order_id FROM public.app_proc_variations v WHERE v.id = p_id) END;
      RETURN app_private.proc_sees('procurement.orders.view', app_private.proc_order_people(ord))
          OR app_private.proc_holds('procurement.awards.approve');
    WHEN 'receipt' THEN
      ord := (SELECT r.order_id FROM public.app_proc_receipts r WHERE r.id = p_id);
      RETURN app_private.proc_holds('procurement.receiving.inspect')
          OR app_private.proc_sees('procurement.orders.view', app_private.proc_order_people(ord));
    ELSE RETURN false;
  END CASE;
END $$;

-- A file attached anywhere in Procurement that the caller may open.
CREATE FUNCTION app_private.file_proc_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_proc_files x WHERE x.file_id = p_file AND x.removed_at IS NULL
                   AND app_private.proc_entity_visible(x.entity, x.entity_id)) $$;

CREATE POLICY app_files_follow_procurement ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_proc_visible(id));

REVOKE ALL ON FUNCTION app_private.proc_quote_frozen(), app_private.proc_file_attach_guard(), app_private.proc_actor(),
  app_private.proc_scope(text), app_private.proc_holds(text), app_private.proc_require(text), app_private.proc_require_on(),
  app_private.proc_sees(text, uuid[]), app_private.proc_log(text, uuid, text, jsonb, text, text), app_private.proc_num(text),
  app_private.proc_qty(text), app_private.proc_price(text), app_private.proc_date(text), app_private.proc_text(text, integer),
  app_private.proc_uuid(text), app_private.proc_vat(numeric, numeric), app_private.proc_amount(numeric, numeric, numeric, numeric),
  app_private.proc_price_text(numeric), app_private.proc_qty_text(numeric), app_private.proc_settings(), app_private.proc_next_number(text),
  app_private.proc_standard_terms(), app_private.proc_attach(text, uuid, uuid, text), app_private.proc_files_json(text, uuid),
  app_private.proc_lock(text), app_private.proc_request_people(uuid), app_private.proc_order_people(uuid),
  app_private.proc_ctx(), app_private.proc_scope_in(jsonb, text), app_private.proc_has(jsonb, text),
  app_private.proc_reaches(jsonb, text, uuid[]), app_private.proc_entity_visible(text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.file_proc_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_proc_visible(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
