-- Finance, foundations (owner, 2026-11-09; workspace build plan https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY,
-- tab "Finance"; docs/finance.md).
--
-- The Finance controller sets project budgets by cost code and reserves money before an order goes
-- out; the AP accountant matches each supplier bill to its order and receipt (next migration); approved
-- bills leave as an import file for the company's accounting system and come back posted and paid (the
-- one after). Wassel never moves money. This file holds:
--
-- * Finance's first keys (Arabic and English labels), its three working roles and the Manager's grants.
--   finance.reservations.decide is the receiving key of proc_funding and proc_order_issued: it is added
--   here, with the functions that answer both (app_fin_funding_decide, app_fin_commit).
-- * Settings in app_workspaces.settings->'finance' over product defaults: the budget basis (VAT counted
--   against the budget or not), the VAT rate offered, approval limits, the export layout, the
--   closed-until date. A project may override the basis.
-- * Cost codes (retired, never deleted), budgets per project with versions (a change is a new approved
--   version; the original stays), reservations (one per funding handoff) and commitments (one per order
--   version), files and an append-only log.
--
-- Amounts are numeric(14,2) in SAR with four parts: before VAT, VAT rate, VAT and total. They are worked
-- out in one place, app_private.fin_amount, and leave the database as strings with two decimals.
--
-- No grants on the tables: browsers read and write only through the checked functions, which refuse with
-- WS4xx codes. Additive and backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys and roles
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('finance.today.view', 'finance', true, false, 'See the Finance Today page', 'عرض صفحة اليوم في المالية', 1),
 ('finance.costs.view', 'finance', false, false, 'See project costs, budgets, reservations and commitments', 'عرض تكاليف المشاريع والميزانيات والحجوزات والالتزامات', 2),
 ('finance.budgets.manage', 'finance', false, false, 'Draft budget versions', 'إعداد نسخ الميزانية', 3),
 ('finance.budgets.approve', 'finance', false, false, 'Approve budget versions prepared by someone else', 'اعتماد نسخ الميزانية التي أعدّها غيرك', 4),
 ('finance.reservations.decide', 'finance', false, false, 'Answer funding requests and commit issued orders', 'الرد على طلبات التمويل وتحويل الأوامر الصادرة إلى التزامات', 5),
 ('finance.cost_codes.manage', 'finance', false, false, 'Add, rename and retire cost codes', 'إضافة بنود التكلفة وتعديلها وإيقافها', 20),
 ('finance.limits.manage', 'finance', false, false, 'Set bill approval limits per role', 'تحديد حدود اعتماد الفواتير لكل دور', 21),
 ('finance.history.view', 'finance', false, false, 'See the Finance change history', 'عرض سجل التغييرات في المالية', 22),
 ('finance.settings', 'finance', false, false, 'Change Finance settings: budget basis, export layout, closed period, switching Finance off', 'تعديل إعدادات المالية: أساس الميزانية وتنسيق التصدير والفترة المقفلة وإيقاف المالية', 23)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, v.key, v.en, v.ar, v.descr, v.sort
  FROM public.app_workspaces w, (VALUES
    ('finance_controller', 'Finance controller', 'المراقب المالي', 'Budgets, funding, bill approval within a limit, cost codes and limits', 20),
    ('ap_accountant', 'AP accountant', 'محاسب الموردين', 'Supplier bills, matching, exports and the accounting system''s numbers', 30),
    ('treasury_approver', 'Treasury approver', 'معتمد الخزينة', 'Approves payment requests and records payment evidence', 40)
  ) v(key, en, ar, descr, sort)
 WHERE w.kind = 'finance'
ON CONFLICT (workspace_id, key) DO NOTHING;

-- The Manager holds every Finance key (it was made before they existed).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'finance'
  JOIN public.app_permission_catalog c ON c.workspace_kind = 'finance'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    ('finance_controller', 'finance.today.view', 'all'), ('finance_controller', 'finance.costs.view', 'all'),
    ('finance_controller', 'finance.budgets.manage', 'all'), ('finance_controller', 'finance.budgets.approve', 'all'),
    ('finance_controller', 'finance.reservations.decide', 'all'), ('finance_controller', 'finance.cost_codes.manage', 'all'),
    ('finance_controller', 'finance.limits.manage', 'all'), ('finance_controller', 'finance.history.view', 'all'),
    ('finance_controller', 'finance.payees.view', 'all'), ('finance_controller', 'finance.payees.bank', 'all'),
    ('ap_accountant', 'finance.today.view', 'own'), ('ap_accountant', 'finance.costs.view', 'all'),
    ('ap_accountant', 'finance.history.view', 'all'), ('ap_accountant', 'finance.payees.view', 'all'), ('ap_accountant', 'finance.payees.bank', 'all'),
    ('treasury_approver', 'finance.today.view', 'all'), ('treasury_approver', 'finance.payees.view', 'all')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'finance'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_fin_cost_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'),
  name_ar text CHECK (char_length(name_ar) <= 120),
  name_en text CHECK (char_length(name_en) <= 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  retire_reason text CHECK (char_length(retire_reason) <= 500),
  request_key text CHECK (char_length(request_key) <= 120),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> ''));
-- Codes are never deleted, so a code is unique for good.
CREATE UNIQUE INDEX app_fin_cost_codes_code ON public.app_fin_cost_codes(code);
CREATE UNIQUE INDEX app_fin_cost_codes_request ON public.app_fin_cost_codes(created_by, request_key) WHERE request_key IS NOT NULL;

-- One budget per project (a record of all_projects). basis: NULL follows the company setting.
CREATE TABLE public.app_fin_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE RESTRICT,
  basis text CHECK (basis IN ('total', 'before_vat')),
  approved_version_id uuid,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_budgets_project ON public.app_fin_budgets(project_id);

CREATE TABLE public.app_fin_budget_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id uuid NOT NULL REFERENCES public.app_fin_budgets(id),
  version_no integer NOT NULL CHECK (version_no >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'replaced', 'discarded')),
  note text CHECK (char_length(note) <= 1000),
  prepared_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  discard_reason text CHECK (char_length(discard_reason) <= 500),
  request_key text CHECK (char_length(request_key) <= 120),
  version integer NOT NULL DEFAULT 1,
  CHECK (status <> 'approved' OR approved_by IS NOT NULL),
  CHECK (approved_by IS NULL OR approved_by IS DISTINCT FROM prepared_by));
CREATE UNIQUE INDEX app_fin_budget_versions_no ON public.app_fin_budget_versions(budget_id, version_no);
-- One draft at a time per budget; one approved version in force.
CREATE UNIQUE INDEX app_fin_budget_versions_draft ON public.app_fin_budget_versions(budget_id) WHERE status = 'draft';
CREATE UNIQUE INDEX app_fin_budget_versions_approved ON public.app_fin_budget_versions(budget_id) WHERE status = 'approved';
CREATE UNIQUE INDEX app_fin_budget_versions_request ON public.app_fin_budget_versions(prepared_by, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE public.app_fin_budget_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.app_fin_budget_versions(id) ON DELETE CASCADE,
  cost_code_id uuid NOT NULL REFERENCES public.app_fin_cost_codes(id),
  before_vat numeric(14,2) NOT NULL CHECK (before_vat >= 0),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  total numeric(14,2) NOT NULL CHECK (total = before_vat + vat),
  note text CHECK (char_length(note) <= 300));
CREATE UNIQUE INDEX app_fin_budget_lines_code ON public.app_fin_budget_lines(version_id, cost_code_id);

-- Money set aside for an order before it is issued: one per funding handoff. A hold is a row too
-- (status held, nothing counted), so the controller's decision is always one row.
CREATE TABLE public.app_fin_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handoff_id uuid NOT NULL REFERENCES public.app_handoffs(id),
  order_id uuid NOT NULL,
  order_number text CHECK (char_length(order_number) <= 60),
  order_version integer NOT NULL CHECK (order_version >= 1),
  project_id uuid NOT NULL,
  cost_code_id uuid NOT NULL REFERENCES public.app_fin_cost_codes(id),
  supplier_party_id uuid REFERENCES public.app_parties(id),
  before_vat numeric(14,2) NOT NULL CHECK (before_vat >= 0),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  total numeric(14,2) NOT NULL CHECK (total = before_vat + vat),
  basis text NOT NULL CHECK (basis IN ('total', 'before_vat')),
  status text NOT NULL CHECK (status IN ('reserved', 'held', 'committed', 'released')),
  hold_reason text CHECK (char_length(hold_reason) <= 1000),
  release_reason text CHECK (char_length(release_reason) <= 500),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  released_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  released_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CHECK (status <> 'held' OR hold_reason IS NOT NULL));
CREATE UNIQUE INDEX app_fin_reservations_handoff ON public.app_fin_reservations(handoff_id);
CREATE INDEX app_fin_reservations_order ON public.app_fin_reservations(order_id, order_version);
CREATE INDEX app_fin_reservations_budget ON public.app_fin_reservations(project_id, cost_code_id) WHERE status = 'reserved';

-- What an issued order commits: counted once per order version. The order's lines (from the
-- proc_order_issued payload) are the prices bills and receipts are matched against.
CREATE TABLE public.app_fin_commitments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handoff_id uuid NOT NULL REFERENCES public.app_handoffs(id),
  reservation_id uuid REFERENCES public.app_fin_reservations(id),
  funding_handoff_id uuid REFERENCES public.app_handoffs(id),
  order_id uuid NOT NULL,
  order_number text CHECK (char_length(order_number) <= 60),
  order_version integer NOT NULL CHECK (order_version >= 1),
  project_id uuid NOT NULL,
  cost_code_id uuid NOT NULL REFERENCES public.app_fin_cost_codes(id),
  supplier_party_id uuid REFERENCES public.app_parties(id),
  before_vat numeric(14,2) NOT NULL CHECK (before_vat >= 0),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  total numeric(14,2) NOT NULL CHECK (total = before_vat + vat),
  released_before_vat numeric(14,2) NOT NULL DEFAULT 0,
  released_total numeric(14,2) NOT NULL DEFAULT 0,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(lines) = 'array'),
  funding_by_evidence boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replaced')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_commitments_handoff ON public.app_fin_commitments(handoff_id);
CREATE UNIQUE INDEX app_fin_commitments_order ON public.app_fin_commitments(order_id, order_version);
CREATE INDEX app_fin_commitments_budget ON public.app_fin_commitments(project_id, cost_code_id) WHERE status = 'open';

-- Every file Finance holds, with what it hangs on: a bill's copy, a manual order or receipt, a
-- payment's evidence, an export or import file.
CREATE TABLE public.app_fin_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity text NOT NULL CHECK (entity IN ('bill', 'payment', 'export', 'posting', 'budget')),
  entity_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'document' CHECK (kind IN ('document', 'bill', 'order', 'receipt', 'evidence', 'export', 'import')),
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_files_link ON public.app_fin_files(entity, entity_id, file_id, kind);
CREATE INDEX app_fin_files_file ON public.app_fin_files(file_id);

-- Append-only: who changed what, and why.
CREATE TABLE public.app_fin_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  entity text NOT NULL,
  entity_id uuid,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text);
CREATE INDEX app_fin_log_entity ON public.app_fin_log(entity, entity_id, at DESC);
CREATE TRIGGER app_fin_log_append_only BEFORE UPDATE OR DELETE ON public.app_fin_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_fin_cost_codes', 'app_fin_budgets', 'app_fin_budget_versions', 'app_fin_budget_lines',
    'app_fin_reservations', 'app_fin_commitments', 'app_fin_files', 'app_fin_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_fin_log_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.fin_scope(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.can('finance', p_key) $$;

CREATE FUNCTION app_private.fin_holds(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.has('finance', p_key) $$;

-- The caller holds at least one of the keys; refusals name the first.
CREATE FUNCTION app_private.fin_require(VARIADIC p_keys text[]) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); k text;
BEGIN
  FOREACH k IN ARRAY p_keys LOOP
    IF app_private.has('finance', k) THEN RETURN me; END IF;
  END LOOP;
  RAISE EXCEPTION 'permission_required: %', p_keys[1] USING ERRCODE = 'WS403';
END $$;

-- Finance acts in the app only while switched on.
CREATE FUNCTION app_private.fin_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.workspace_on('finance') THEN
    RAISE EXCEPTION 'finance_off: Finance is switched off; it is handled outside the app for now' USING ERRCODE = 'WS423';
  END IF;
END $$;

CREATE FUNCTION app_private.fin_log(p_entity text, p_entity_id uuid, p_action text, p_details jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_fin_log(actor_id, entity, entity_id, action, details, reason)
  VALUES (app_private.app_user_id(), p_entity, p_entity_id, p_action, coalesce(p_details, '{}'::jsonb), p_reason) $$;

-- A number typed or sent as text (Arabic digits and comma decimals accepted); NULL when it is not one.
CREATE FUNCTION app_private.fin_num(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  v := nullif(btrim(translate(replace(coalesce(p, ''), ',', ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫', '01234567890123456789.')), '')::numeric;
  IF v = 'NaN'::numeric THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- SAR: at most two decimals, never negative.
CREATE FUNCTION app_private.fin_money(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric := app_private.fin_num(p);
BEGIN
  IF v IS NULL OR v < 0 OR v <> round(v, 2) OR v > 999999999999.99 THEN RETURN NULL; END IF;
  RETURN v;
END $$;

-- A VAT rate in percent, 0 to 100, at most two decimals.
CREATE FUNCTION app_private.fin_rate(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric := app_private.fin_num(p);
BEGIN
  IF v IS NULL OR v < 0 OR v > 100 OR v <> round(v, 2) THEN RETURN NULL; END IF;
  RETURN v;
END $$;

-- An amount as it leaves the database: a string with two decimals.
CREATE FUNCTION app_private.fin_m(v numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN v IS NULL THEN NULL ELSE to_char(round(v, 2), 'FM999999999999990.00') END $$;

CREATE FUNCTION app_private.fin_amount_json(p_before numeric, p_rate numeric, p_vat numeric, p_total numeric) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT jsonb_build_object('before_vat', app_private.fin_m(p_before), 'vat_rate', app_private.fin_m(p_rate),
    'vat', app_private.fin_m(p_vat), 'total', app_private.fin_m(p_total)) $$;

-- The one place VAT is worked out: VAT is the amount before VAT times the rate, rounded to the halala.
CREATE FUNCTION app_private.fin_amount(p_before numeric, p_rate numeric) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT app_private.fin_amount_json(p_before, p_rate, round(p_before * p_rate / 100, 2), p_before + round(p_before * p_rate / 100, 2)) $$;

-- An amount object another workspace sent ({before_vat, vat_rate, vat, total}), as numbers
-- [before, rate, vat, total]; NULL when a part is missing or before VAT plus VAT is not the total.
-- The sender's own VAT is kept (its lines may round each line), so only the sum is checked.
CREATE FUNCTION app_private.fin_amount_parts(p jsonb) RETURNS numeric[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE b numeric; r numeric; v numeric; t numeric;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  b := app_private.fin_money(p->>'before_vat'); r := app_private.fin_rate(p->>'vat_rate');
  v := app_private.fin_money(p->>'vat'); t := app_private.fin_money(p->>'total');
  IF b IS NULL OR r IS NULL OR v IS NULL OR t IS NULL OR b + v <> t THEN RETURN NULL; END IF;
  RETURN ARRAY[b, r, v, t];
END $$;

CREATE FUNCTION app_private.fin_uuid(p text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
  RETURN p::uuid;
END $$;

CREATE FUNCTION app_private.fin_date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  RETURN p::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.fin_text(p text, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(left(btrim(coalesce(p, '')), p_max), '') $$;

CREATE FUNCTION app_private.fin_ws() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.workspace_of_kind('finance') $$;

-- The company's Finance settings over the product defaults. The export layout starts as a plain
-- CSV that most Saudi accounting systems read; the company changes it to match its own import file.
CREATE FUNCTION app_private.fin_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT '{"budget_basis": "total", "default_vat_rate": "15.00", "approval_limits": {}, "closed_until": null,
           "currency": "SAR", "price_tolerance": "0.00",
           "export_layout": {"version": 1, "file_type": "csv", "delimiter": ",", "date_format": "YYYY-MM-DD",
             "columns": [{"key": "reference", "header": "Reference"}, {"key": "supplier_name", "header": "Supplier"},
               {"key": "supplier_vat", "header": "Supplier VAT number"}, {"key": "bill_number", "header": "Bill number"},
               {"key": "bill_date", "header": "Bill date"}, {"key": "due_date", "header": "Due date"},
               {"key": "project", "header": "Project"}, {"key": "cost_code", "header": "Cost code"},
               {"key": "before_vat", "header": "Amount before VAT"}, {"key": "vat_rate", "header": "VAT rate"},
               {"key": "vat", "header": "VAT"}, {"key": "total", "header": "Total"}, {"key": "currency", "header": "Currency"},
               {"key": "order_number", "header": "Order number"}]}}'::jsonb
      || coalesce((SELECT w.settings->'finance' FROM public.app_workspaces w WHERE w.id = app_private.fin_ws()), '{}'::jsonb) $$;

-- The budget basis for a project: its own override, else the company's.
CREATE FUNCTION app_private.fin_basis(p_project uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((SELECT b.basis FROM public.app_fin_budgets b WHERE b.project_id = p_project),
                  app_private.fin_settings()->>'budget_basis', 'total') $$;

CREATE FUNCTION app_private.fin_on_basis(p_basis text, p_before numeric, p_total numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_basis = 'before_vat' THEN p_before ELSE p_total END $$;

-- A project (a record of all_projects) as Finance shows it.
CREATE FUNCTION app_private.fin_project_json(p_project uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p_project IS NULL THEN NULL ELSE coalesce(
    (SELECT jsonb_build_object('id', r.id, 'name', nullif(btrim(r.data->>'project_name'), ''))
       FROM public.records r WHERE r.id = p_project),
    jsonb_build_object('id', p_project, 'name', NULL)) END $$;

CREATE FUNCTION app_private.fin_is_project(p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id
                  WHERE r.id = p_project AND m.name = 'all_projects') $$;

CREATE FUNCTION app_private.fin_code_json(p_code uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'code', c.code, 'name_ar', c.name_ar, 'name_en', c.name_en, 'status', c.status)
    FROM public.app_fin_cost_codes c WHERE c.id = p_code $$;

-- An active cost code by its code (as Procurement sends it) or id.
CREATE FUNCTION app_private.fin_code_id(p text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT c.id FROM public.app_fin_cost_codes c
   WHERE c.status = 'active' AND (c.code = upper(btrim(coalesce(p, ''))) OR c.id = app_private.fin_uuid(p)) LIMIT 1 $$;

-- For Procurement's checked functions: does this cost code exist and take new costs?
CREATE FUNCTION app_private.fin_cost_code_active(p_code text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.fin_code_id(p_code) IS NOT NULL $$;

-- The files a received handoff names (any key ending file_id or file_ids, at any depth, found by the
-- shared groundwork's own reader), with their names and whether the reader can open them: they open
-- through the groundwork's handoff file rules, and a screen says "ask the sender" for one that does not.
-- A stored payload the reader refuses lists no files rather than breaking the list it sits in.
CREATE FUNCTION app_private.fin_handoff_files(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
  BEGIN
    ids := app_private.handoff_payload_file_ids(p_payload);
  EXCEPTION WHEN SQLSTATE 'WS422' THEN
    RETURN '[]'::jsonb;
  END;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', f.id, 'name', f.original_name, 'can_open', app_private.file_visible_now(f.id))
      ORDER BY f.original_name), '[]'::jsonb)
    FROM public.files f WHERE f.id = ANY (ids));
END $$;

-- Seeing and acting on handoffs (D-6, owner 2026-11-10; groundwork review round 9): a person sees a handoff when the
-- scope at which a role holds one of its type's keys (sending, receiving, evidence) reaches it, and acts on one sent
-- to Finance through the receiving key alone. A list works out each type's scopes and the caller's teams once per
-- call (fin_reach_of: plpgsql, so the planner runs it once and never per row, as the groundwork's handoff list does
-- since 20261111140450) and tests each row with the groundwork's plain app_private.handoff_reached.
CREATE TYPE app_private.fin_reach AS (type text, live boolean, is_owner boolean, me uuid,
  s_from text, s_to text, s_manual text, team_from uuid[], team_to uuid[]);

CREATE FUNCTION app_private.fin_reach_of(p_types text[]) RETURNS SETOF app_private.fin_reach
LANGUAGE plpgsql STABLE SECURITY DEFINER ROWS 4 SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_owner boolean := auth.uid() IS NULL OR app_private.is_system_owner(); v_me uuid := app_private.app_user_id();
  t public.app_handoff_types; x app_private.fin_reach;
BEGIN
  FOR t IN SELECT * FROM public.app_handoff_types ht WHERE ht.key = ANY (p_types) LOOP
    x.type := t.key; x.live := app_private.handoff_receiver_live(t.key); x.is_owner := v_owner; x.me := v_me;
    IF v_owner THEN
      x.s_from := 'all'; x.s_to := 'all'; x.s_manual := 'all'; x.team_from := NULL; x.team_to := NULL;
    ELSE
      x.s_from := CASE WHEN t.from_key IS NULL THEN 'none' ELSE app_private.handoff_key_scope(t.from_kind, t.from_key) END;
      x.s_to := CASE WHEN t.to_key IS NULL THEN 'none' ELSE app_private.handoff_key_scope(t.to_kind, t.to_key) END;
      x.s_manual := CASE WHEN t.manual_key IS NULL THEN 'none' ELSE app_private.handoff_key_scope(t.from_kind, t.manual_key) END;
      x.team_from := CASE WHEN 'team' IN (x.s_from, x.s_manual) THEN app_private.handoff_team(t.from_kind) END;
      x.team_to := CASE WHEN x.s_to = 'team' THEN app_private.handoff_team(t.to_kind) END;
    END IF;
    RETURN NEXT x;
  END LOOP;
END $$;

-- Whether the caller sees this handoff, from the scopes already worked out.
CREATE FUNCTION app_private.fin_seen(h public.app_handoffs, r app_private.fin_reach) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT r.is_owner OR app_private.handoff_reached(h, r.s_to, r.me, r.team_to)
      OR app_private.handoff_reached(h, r.s_from, r.me, r.team_from)
      OR app_private.handoff_reached(h, r.s_manual, r.me, r.team_from) $$;

-- A handoff for Finance's lists: the groundwork's handoff_json, with what the reader may do worked out from the
-- scopes already in hand (the same flags as the groundwork's app_handoffs_list).
CREATE FUNCTION app_private.fin_handoff_row(h public.app_handoffs, r app_private.fin_reach) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.handoff_json_base(h) || jsonb_build_object('receiver_on', r.live, 'can', jsonb_build_object(
    'record_evidence', h.status IN ('open', 'accepted') AND NOT r.live
      AND (r.is_owner OR app_private.handoff_reached(h, r.s_manual, r.me, r.team_from)) AND h.opened_by IS DISTINCT FROM r.me,
    'answer', (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'workspace')) AND r.live
      AND (r.is_owner OR app_private.handoff_reached(h, r.s_to, r.me, r.team_to))
      AND (r.is_owner OR h.opened_by IS DISTINCT FROM r.me))) $$;

-- Acting on a handoff sent to Finance follows Finance's receiving key: a person who sees it only through another key
-- is refused (permission_required), one who does not see it is told it is not there.
CREATE FUNCTION app_private.fin_may_act(h public.app_handoffs, p_what text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF h.id IS NULL THEN RAISE EXCEPTION 'not_found: %', p_what USING ERRCODE = 'WS404'; END IF;
  IF app_private.handoff_side_reaches(h, 'to') THEN RETURN; END IF;
  IF app_private.handoff_visible(h.type) AND app_private.handoff_row_visible(h) THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT t.to_key FROM public.app_handoff_types t WHERE t.key = h.type) USING ERRCODE = 'WS403';
  END IF;
  RAISE EXCEPTION 'not_found: %', p_what USING ERRCODE = 'WS404';
END $$;

CREATE FUNCTION app_private.fin_uuid_list(p jsonb) RETURNS uuid[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT coalesce(array_agg(app_private.fin_uuid(x)) FILTER (WHERE app_private.fin_uuid(x) IS NOT NULL), '{}'::uuid[])
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]'::jsonb END) x $$;

-- A Finance file a person attaches: they uploaded it or can already open it (shared groundwork).
CREATE FUNCTION app_private.fin_attach(p_entity text, p_entity_id uuid, p_file uuid, p_kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF p_file IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = p_file) THEN RAISE EXCEPTION 'not_found: file' USING ERRCODE = 'WS404'; END IF;
  IF NOT app_private.file_attachable(p_file) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_fin_files(entity, entity_id, file_id, kind, added_by)
  VALUES (p_entity, p_entity_id, p_file, p_kind, app_private.app_user_id()) ON CONFLICT DO NOTHING;
END $$;

-- The latest live version of a handoff of this type for a source: the one a receiver acts on.
CREATE FUNCTION app_private.fin_latest_handoff(p_type text, p_source uuid) RETURNS public.app_handoffs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT h.* FROM public.app_handoffs h
   WHERE h.type = p_type AND h.source_id = p_source AND h.status NOT IN ('withdrawn', 'refused')
   ORDER BY h.source_version DESC LIMIT 1 $$;

-- Answers a handoff when the receiving side may still answer it in the app; does nothing for one
-- that was closed, superseded or settled by evidence (the record Finance keeps is the truth).
CREATE FUNCTION app_private.fin_answer(p_id uuid, p_outcome text, p_answer jsonb, p_table text DEFAULT NULL, p_target uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id;
  IF h.id IS NULL OR h.status IN ('refused', 'withdrawn', 'superseded') OR (h.status = 'answered' AND h.answered_mode = 'manual') THEN RETURN; END IF;
  PERFORM app_private.handoff_answer(p_id, p_outcome, p_answer, p_table, p_target);
END $$;

-- Serialises every change to one project's budget money (reservations, commitments, approvals).
CREATE FUNCTION app_private.fin_lock_project(p_project uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('app-fin-project:' || coalesce(p_project::text, 'none'), 0)) $$;

-- ---------------------------------------------------------------- settings
CREATE FUNCTION public.app_fin_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s jsonb := app_private.fin_settings();
BEGIN
  PERFORM app_private.fin_require('finance.settings', 'finance.limits.manage', 'finance.costs.view', 'finance.today.view');
  RETURN s || jsonb_build_object('enabled', app_private.workspace_on('finance'),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('key', r.key, 'name_ar', r.name_ar, 'name_en', r.name_en,
        'approves', EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp WHERE rp.role_id = r.id AND rp.permission_key = 'finance.bills.approve'))
        ORDER BY r.sort) FROM public.app_workspace_roles r WHERE r.workspace_id = app_private.fin_ws()), '[]'::jsonb),
    'can', jsonb_build_object('settings', app_private.fin_holds('finance.settings'), 'limits', app_private.fin_holds('finance.limits.manage'),
      'cost_codes', app_private.fin_holds('finance.cost_codes.manage')));
END $$;

-- Changes the keys it is given. Limits need finance.limits.manage; everything else finance.settings.
CREATE FUNCTION public.app_fin_settings_save(p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); cur jsonb; nxt jsonb := '{}'::jsonb; k text; v jsonb; col jsonb; lim jsonb := '{}'::jsonb;
  allowed_cols text[] := ARRAY['reference', 'supplier_name', 'supplier_name_ar', 'supplier_name_en', 'supplier_vat', 'supplier_cr', 'bill_number',
    'bill_date', 'due_date', 'project', 'cost_code', 'cost_code_name', 'before_vat', 'vat_rate', 'vat', 'total', 'currency', 'order_number',
    'description', 'approved_by', 'approved_on'];
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_fields: an object of settings' USING ERRCODE = 'WS422'; END IF;
  cur := coalesce((SELECT w.settings->'finance' FROM public.app_workspaces w WHERE w.id = app_private.fin_ws()), '{}'::jsonb);
  FOR k, v IN SELECT * FROM jsonb_each(p_patch) LOOP
    IF k = 'approval_limits' THEN
      IF NOT app_private.fin_holds('finance.limits.manage') THEN RAISE EXCEPTION 'permission_required: finance.limits.manage' USING ERRCODE = 'WS403'; END IF;
      IF jsonb_typeof(v) <> 'object' THEN RAISE EXCEPTION 'invalid_fields: approval_limits' USING ERRCODE = 'WS422'; END IF;
      FOR col IN SELECT jsonb_build_object('k', e.key, 'v', e.value) FROM jsonb_each(v) e LOOP
        IF NOT EXISTS (SELECT 1 FROM public.app_workspace_roles r WHERE r.workspace_id = app_private.fin_ws() AND r.key = col->>'k') THEN
          RAISE EXCEPTION 'role_unknown: %', col->>'k' USING ERRCODE = 'WS422';
        END IF;
        IF jsonb_typeof(col->'v') = 'null' OR coalesce(col->>'v', '') = '' THEN CONTINUE; END IF;
        IF app_private.fin_money(col->>'v') IS NULL THEN RAISE EXCEPTION 'amount_invalid: %', col->>'k' USING ERRCODE = 'WS422'; END IF;
        lim := lim || jsonb_build_object(col->>'k', app_private.fin_m(app_private.fin_money(col->>'v')));
      END LOOP;
      nxt := nxt || jsonb_build_object('approval_limits', lim);
      CONTINUE;
    END IF;
    IF NOT app_private.fin_holds('finance.settings') THEN RAISE EXCEPTION 'permission_required: finance.settings' USING ERRCODE = 'WS403'; END IF;
    CASE k
      WHEN 'budget_basis' THEN
        IF v #>> '{}' NOT IN ('total', 'before_vat') THEN RAISE EXCEPTION 'basis_invalid: total or before_vat' USING ERRCODE = 'WS422'; END IF;
        nxt := nxt || jsonb_build_object(k, v #>> '{}');
      WHEN 'default_vat_rate' THEN
        IF app_private.fin_rate(v #>> '{}') IS NULL THEN RAISE EXCEPTION 'vat_rate_invalid: a rate from 0 to 100' USING ERRCODE = 'WS422'; END IF;
        nxt := nxt || jsonb_build_object(k, app_private.fin_m(app_private.fin_rate(v #>> '{}')));
      WHEN 'price_tolerance' THEN
        IF app_private.fin_money(v #>> '{}') IS NULL THEN RAISE EXCEPTION 'amount_invalid: price_tolerance' USING ERRCODE = 'WS422'; END IF;
        nxt := nxt || jsonb_build_object(k, app_private.fin_m(app_private.fin_money(v #>> '{}')));
      WHEN 'closed_until' THEN
        IF jsonb_typeof(v) = 'null' OR coalesce(v #>> '{}', '') = '' THEN nxt := nxt || jsonb_build_object(k, NULL);
        ELSIF app_private.fin_date(v #>> '{}') IS NULL OR app_private.fin_date(v #>> '{}') > app_private.gw_today() THEN
          RAISE EXCEPTION 'date_invalid: a date up to today' USING ERRCODE = 'WS422';
        ELSE nxt := nxt || jsonb_build_object(k, v #>> '{}'); END IF;
      WHEN 'export_layout' THEN
        IF jsonb_typeof(v) <> 'object' OR coalesce(v->>'file_type', '') NOT IN ('csv', 'xlsx')
           OR jsonb_typeof(v->'columns') <> 'array' OR jsonb_array_length(v->'columns') NOT BETWEEN 1 AND 40
           OR coalesce(v->>'date_format', '') NOT IN ('YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MM-YYYY')
           OR coalesce(v->>'delimiter', ',') NOT IN (',', ';', E'\t') THEN
          RAISE EXCEPTION 'layout_invalid: file type, date format, delimiter and 1 to 40 columns' USING ERRCODE = 'WS422';
        END IF;
        FOR col IN SELECT * FROM jsonb_array_elements(v->'columns') LOOP
          IF NOT (col->>'key' = ANY (allowed_cols)) OR char_length(coalesce(col->>'header', '')) NOT BETWEEN 1 AND 80 THEN
            RAISE EXCEPTION 'layout_invalid: column %', coalesce(col->>'key', '?') USING ERRCODE = 'WS422';
          END IF;
        END LOOP;
        nxt := nxt || jsonb_build_object(k, jsonb_build_object('file_type', v->>'file_type', 'delimiter', coalesce(v->>'delimiter', ','),
          'date_format', v->>'date_format',
          'columns', (SELECT jsonb_agg(jsonb_build_object('key', c->>'key', 'header', btrim(c->>'header'))) FROM jsonb_array_elements(v->'columns') c),
          -- A layout change is a new version, so a batch made before it keeps the layout it was made with.
          'version', coalesce((app_private.fin_settings()->'export_layout'->>'version')::integer, 1) + 1));
      ELSE RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422';
    END CASE;
  END LOOP;
  UPDATE public.app_workspaces SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{finance}', cur || nxt)
   WHERE id = app_private.fin_ws();
  PERFORM app_private.fin_log('settings', app_private.fin_ws(), 'settings_changed', nxt);
  RETURN public.app_fin_settings();
END $$;

-- Switching Finance off or on (with a reason to switch off): handoffs to Finance then go the evidence path.
CREATE FUNCTION public.app_fin_switch(p_on boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM app_private.fin_require('finance.settings');
  r := app_private.workspace_enabled_set('finance', p_on, p_reason);
  PERFORM app_private.fin_log('settings', app_private.fin_ws(), CASE WHEN p_on THEN 'switched_on' ELSE 'switched_off' END, r, p_reason);
  RETURN r;
END $$;

-- A project's own basis (NULL follows the company's).
CREATE FUNCTION public.app_fin_project_basis_set(p_project uuid, p_basis text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.settings'); b public.app_fin_budgets;
BEGIN
  IF NOT app_private.fin_is_project(p_project) THEN RAISE EXCEPTION 'not_found: project' USING ERRCODE = 'WS404'; END IF;
  IF p_basis IS NOT NULL AND p_basis NOT IN ('total', 'before_vat') THEN RAISE EXCEPTION 'basis_invalid: total or before_vat' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.fin_lock_project(p_project);
  INSERT INTO public.app_fin_budgets(project_id, basis, created_by) VALUES (p_project, p_basis, me)
  ON CONFLICT (project_id) DO UPDATE SET basis = EXCLUDED.basis, updated_at = now() RETURNING * INTO b;
  PERFORM app_private.fin_log('budget', b.id, 'basis_set', jsonb_build_object('project_id', p_project, 'basis', p_basis));
  RETURN jsonb_build_object('project_id', p_project, 'basis', p_basis, 'basis_in_force', app_private.fin_basis(p_project));
END $$;

-- ---------------------------------------------------------------- cost codes
CREATE FUNCTION app_private.fin_cost_code_row(c public.app_fin_cost_codes) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'code', c.code, 'name_ar', c.name_ar, 'name_en', c.name_en, 'status', c.status,
    'retire_reason', c.retire_reason, 'version', c.version, 'updated_at', c.updated_at) $$;

-- Readable by Finance's people who work with codes. Procurement shows them on its request and order
-- forms through its own checked functions, with app_private.fin_cost_code_list().
CREATE FUNCTION public.app_fin_cost_codes(p_include_retired boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.costs.view', 'finance.cost_codes.manage', 'finance.budgets.manage', 'finance.reservations.decide',
    'finance.bills.register');
  RETURN jsonb_build_object('codes', coalesce((SELECT jsonb_agg(app_private.fin_cost_code_row(c) ORDER BY c.status, c.code)
      FROM public.app_fin_cost_codes c WHERE coalesce(p_include_retired, false) OR c.status = 'active'), '[]'::jsonb),
    'can', jsonb_build_object('manage', app_private.fin_holds('finance.cost_codes.manage')));
END $$;

-- For other workspaces' checked functions (Procurement's request and order forms): the active codes.
CREATE FUNCTION app_private.fin_cost_code_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'name_ar', c.name_ar, 'name_en', c.name_en) ORDER BY c.code), '[]'::jsonb)
    FROM public.app_fin_cost_codes c WHERE c.status = 'active' $$;

-- Add (id null, with a request key) or change (id and the version read). A code's letters never
-- change once added: retire it and add another.
CREATE FUNCTION public.app_fin_cost_code_save(p_id uuid, p_version integer, p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.cost_codes.manage'); c public.app_fin_cost_codes; k text;
  v_code text := upper(btrim(coalesce(p_fields->>'code', ''))); st text := p_fields->>'status';
BEGIN
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_fields: an object' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(p_fields) LOOP
    IF k NOT IN ('code', 'name_ar', 'name_en', 'status', 'retire_reason') THEN RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF p_id IS NULL THEN
    IF p_request_key IS NOT NULL THEN
      SELECT * INTO c FROM public.app_fin_cost_codes WHERE created_by = me AND request_key = p_request_key;
      IF c.id IS NOT NULL THEN RETURN app_private.fin_cost_code_row(c) || jsonb_build_object('repeated', true); END IF;
    END IF;
    IF v_code !~ '^[A-Z0-9][A-Z0-9._-]{0,29}$' THEN RAISE EXCEPTION 'code_invalid: letters, digits, dot, dash or underscore, up to 30' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_fin_cost_codes x WHERE x.code = v_code) THEN RAISE EXCEPTION 'code_exists: %', v_code USING ERRCODE = 'WS422'; END IF;
    IF app_private.fin_text(p_fields->>'name_ar', 120) IS NULL AND app_private.fin_text(p_fields->>'name_en', 120) IS NULL THEN
      RAISE EXCEPTION 'name_required: an Arabic or English name' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_fin_cost_codes(code, name_ar, name_en, request_key, created_by, updated_by)
    VALUES (v_code, app_private.fin_text(p_fields->>'name_ar', 120), app_private.fin_text(p_fields->>'name_en', 120), p_request_key, me, me)
    RETURNING * INTO c;
    PERFORM app_private.fin_log('cost_code', c.id, 'created', jsonb_build_object('code', c.code));
    RETURN app_private.fin_cost_code_row(c) || jsonb_build_object('repeated', false);
  END IF;
  SELECT * INTO c FROM public.app_fin_cost_codes WHERE id = p_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'not_found: cost code' USING ERRCODE = 'WS404'; END IF;
  IF p_version IS DISTINCT FROM c.version THEN RAISE EXCEPTION 'stale_version: %', c.version USING ERRCODE = 'WS409'; END IF;
  IF p_fields ? 'code' AND v_code <> c.code THEN RAISE EXCEPTION 'code_fixed: retire the code and add another' USING ERRCODE = 'WS422'; END IF;
  IF st IS NOT NULL AND st NOT IN ('active', 'retired') THEN RAISE EXCEPTION 'invalid_status: %', st USING ERRCODE = 'WS422'; END IF;
  IF st = 'retired' AND c.status <> 'retired' AND app_private.fin_text(p_fields->>'retire_reason', 500) IS NULL THEN
    RAISE EXCEPTION 'reason_required: Say why the code is retired' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_fin_cost_codes SET
    name_ar = CASE WHEN p_fields ? 'name_ar' THEN app_private.fin_text(p_fields->>'name_ar', 120) ELSE name_ar END,
    name_en = CASE WHEN p_fields ? 'name_en' THEN app_private.fin_text(p_fields->>'name_en', 120) ELSE name_en END,
    status = coalesce(st, status),
    retire_reason = CASE WHEN st = 'retired' THEN coalesce(app_private.fin_text(p_fields->>'retire_reason', 500), retire_reason)
                         WHEN st = 'active' THEN NULL ELSE retire_reason END,
    version = version + 1, updated_by = me, updated_at = now()
   WHERE id = p_id RETURNING * INTO c;
  IF coalesce(btrim(c.name_ar), '') = '' AND coalesce(btrim(c.name_en), '') = '' THEN RAISE EXCEPTION 'name_required: an Arabic or English name' USING ERRCODE = 'WS422'; END IF;
  PERFORM app_private.fin_log('cost_code', c.id, CASE WHEN st = 'retired' THEN 'retired' WHEN st = 'active' THEN 'reactivated' ELSE 'updated' END,
    p_fields - 'retire_reason', p_fields->>'retire_reason');
  RETURN app_private.fin_cost_code_row(c) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- budgets and costs
-- What a project's money stands at, per cost code, on both parts. Each figure is its own stage;
-- "available" takes from the approved budget what is reserved, committed by issued orders, and
-- billed outside any order (repairs and other bills, once approved), on the basis in force.
CREATE FUNCTION app_private.fin_cost_lines(p_project uuid) RETURNS TABLE(cost_code_id uuid, figure text, before_vat numeric, total numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT l.cost_code_id, 'budget', l.before_vat, l.total
    FROM public.app_fin_budgets b JOIN public.app_fin_budget_lines l ON l.version_id = b.approved_version_id
   WHERE b.project_id = p_project
  UNION ALL
  SELECT r.cost_code_id, 'reserved', r.before_vat, r.total FROM public.app_fin_reservations r
   WHERE r.project_id = p_project AND r.status = 'reserved'
  UNION ALL
  SELECT c.cost_code_id, 'committed', c.before_vat, c.total FROM public.app_fin_commitments c
   WHERE c.project_id = p_project AND c.status = 'open'
  UNION ALL
  SELECT x.cost_code_id, x.figure, x.before_vat, x.total FROM app_private.fin_bill_figures(p_project) x $$;

-- Bills' figures; the bills migration replaces this (none exist yet).
CREATE FUNCTION app_private.fin_bill_figures(p_project uuid) RETURNS TABLE(cost_code_id uuid, figure text, before_vat numeric, total numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NULL::uuid, NULL::text, NULL::numeric, NULL::numeric WHERE false $$;

CREATE FUNCTION app_private.fin_available(p_project uuid, p_code uuid) RETURNS numeric[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT ARRAY[
    coalesce(sum(CASE WHEN x.figure = 'budget' THEN x.before_vat WHEN x.figure IN ('reserved', 'committed', 'billed_outside_orders') THEN -x.before_vat ELSE 0 END), 0),
    coalesce(sum(CASE WHEN x.figure = 'budget' THEN x.total WHEN x.figure IN ('reserved', 'committed', 'billed_outside_orders') THEN -x.total ELSE 0 END), 0)]
    FROM app_private.fin_cost_lines(p_project) x WHERE x.cost_code_id = p_code $$;

CREATE FUNCTION public.app_fin_costs(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_basis text; lines jsonb; figures text[] := ARRAY['budget', 'reserved', 'committed', 'approved_not_posted', 'posted', 'paid', 'billed_outside_orders'];
BEGIN
  PERFORM app_private.fin_require('finance.costs.view');
  IF NOT app_private.fin_is_project(p_project) THEN RAISE EXCEPTION 'not_found: project' USING ERRCODE = 'WS404'; END IF;
  v_basis := app_private.fin_basis(p_project);
  WITH x AS (SELECT * FROM app_private.fin_cost_lines(p_project)),
  codes AS (SELECT DISTINCT x.cost_code_id FROM x),
  per AS (
    SELECT c.cost_code_id,
      (SELECT jsonb_object_agg(f, jsonb_build_object('before_vat', app_private.fin_m(coalesce((SELECT sum(y.before_vat) FROM x y WHERE y.cost_code_id = c.cost_code_id AND y.figure = f), 0)),
          'total', app_private.fin_m(coalesce((SELECT sum(y.total) FROM x y WHERE y.cost_code_id = c.cost_code_id AND y.figure = f), 0))))
         FROM unnest(figures) f) AS figs,
      app_private.fin_available(p_project, c.cost_code_id) AS avail
    FROM codes c)
  SELECT coalesce(jsonb_agg(jsonb_build_object('cost_code', app_private.fin_code_json(p.cost_code_id)) || p.figs
      || jsonb_build_object('available', jsonb_build_object('before_vat', app_private.fin_m(p.avail[1]), 'total', app_private.fin_m(p.avail[2])),
           'available_on_basis', app_private.fin_m(CASE WHEN v_basis = 'before_vat' THEN p.avail[1] ELSE p.avail[2] END),
           'over_budget', CASE WHEN v_basis = 'before_vat' THEN p.avail[1] ELSE p.avail[2] END < 0)
      ORDER BY (SELECT c.code FROM public.app_fin_cost_codes c WHERE c.id = p.cost_code_id)), '[]'::jsonb)
    INTO lines FROM per p;
  RETURN jsonb_build_object('project', app_private.fin_project_json(p_project), 'basis', v_basis,
    'basis_source', CASE WHEN (SELECT b.basis FROM public.app_fin_budgets b WHERE b.project_id = p_project) IS NULL THEN 'company' ELSE 'project' END,
    'lines', lines,
    'totals', (SELECT jsonb_object_agg(f, jsonb_build_object(
        'before_vat', app_private.fin_m(coalesce((SELECT sum(y.before_vat) FROM app_private.fin_cost_lines(p_project) y WHERE y.figure = f), 0)),
        'total', app_private.fin_m(coalesce((SELECT sum(y.total) FROM app_private.fin_cost_lines(p_project) y WHERE y.figure = f), 0))))
      FROM unnest(figures) f),
    'can', jsonb_build_object('basis', app_private.fin_holds('finance.settings'), 'budget', app_private.fin_holds('finance.budgets.manage')));
END $$;

-- Projects with what Finance knows of them.
CREATE FUNCTION public.app_fin_projects(p_search text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE needle text := lower(btrim(coalesce(p_search, '')));
BEGIN
  PERFORM app_private.fin_require('finance.costs.view', 'finance.budgets.manage', 'finance.reservations.decide', 'finance.bills.register');
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'name' NULLS LAST) FROM (
    SELECT jsonb_build_object('id', r.id, 'name', nullif(btrim(r.data->>'project_name'), ''),
      'basis', app_private.fin_basis(r.id),
      'has_budget', EXISTS (SELECT 1 FROM public.app_fin_budgets b WHERE b.project_id = r.id AND b.approved_version_id IS NOT NULL),
      'draft', EXISTS (SELECT 1 FROM public.app_fin_budgets b JOIN public.app_fin_budget_versions v ON v.budget_id = b.id
                        WHERE b.project_id = r.id AND v.status = 'draft')) AS x
      FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'all_projects'
     WHERE needle = '' OR position(needle IN lower(coalesce(r.data->>'project_name', ''))) > 0
     ORDER BY r.data->>'project_name' LIMIT 300) q), '[]'::jsonb);
END $$;

CREATE FUNCTION app_private.fin_budget_version_json(v public.app_fin_budget_versions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', v.id, 'version_no', v.version_no, 'status', v.status, 'note', v.note,
    'prepared_by', app_private.person_json(v.prepared_by), 'prepared_at', v.prepared_at,
    'approved_by', app_private.person_json(v.approved_by), 'approved_at', v.approved_at, 'discard_reason', v.discard_reason,
    'version', v.version,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'cost_code', app_private.fin_code_json(l.cost_code_id), 'note', l.note)
        || app_private.fin_amount_json(l.before_vat, l.vat_rate, l.vat, l.total)
        ORDER BY (SELECT c.code FROM public.app_fin_cost_codes c WHERE c.id = l.cost_code_id)) FROM public.app_fin_budget_lines l WHERE l.version_id = v.id), '[]'::jsonb),
    'totals', (SELECT jsonb_build_object('before_vat', app_private.fin_m(coalesce(sum(l.before_vat), 0)), 'vat', app_private.fin_m(coalesce(sum(l.vat), 0)),
        'total', app_private.fin_m(coalesce(sum(l.total), 0))) FROM public.app_fin_budget_lines l WHERE l.version_id = v.id)) $$;

CREATE FUNCTION public.app_fin_budget(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.costs.view', 'finance.budgets.manage', 'finance.budgets.approve'); b public.app_fin_budgets;
BEGIN
  IF NOT app_private.fin_is_project(p_project) THEN RAISE EXCEPTION 'not_found: project' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO b FROM public.app_fin_budgets WHERE project_id = p_project;
  RETURN jsonb_build_object('project', app_private.fin_project_json(p_project), 'basis', app_private.fin_basis(p_project),
    'basis_source', CASE WHEN b.basis IS NULL THEN 'company' ELSE 'project' END,
    'versions', coalesce((SELECT jsonb_agg(app_private.fin_budget_version_json(v) ORDER BY v.version_no DESC)
        FROM public.app_fin_budget_versions v WHERE v.budget_id = b.id), '[]'::jsonb),
    'can', jsonb_build_object('draft', app_private.fin_holds('finance.budgets.manage'), 'approve', app_private.fin_holds('finance.budgets.approve'),
      'basis', app_private.fin_holds('finance.settings'), 'me', me));
END $$;

-- Saves the project's draft (a new one when none is open): lines [{cost_code, before_vat, vat_rate, note}].
-- The draft starts from nothing; the screen copies the approved version's lines when asked.
CREATE FUNCTION public.app_fin_budget_draft_save(p_project uuid, p_draft uuid, p_version integer, p_lines jsonb, p_note text DEFAULT NULL,
  p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.budgets.manage'); b public.app_fin_budgets; v public.app_fin_budget_versions;
  l jsonb; v_code uuid; bv numeric; rate numeric; amt jsonb; seen uuid[] := '{}';
BEGIN
  PERFORM app_private.fin_require_on();
  IF NOT app_private.fin_is_project(p_project) THEN RAISE EXCEPTION 'not_found: project' USING ERRCODE = 'WS404'; END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'lines_required: 1 to 300 budget lines' USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.fin_lock_project(p_project);
  INSERT INTO public.app_fin_budgets(project_id, created_by) VALUES (p_project, me) ON CONFLICT (project_id) DO NOTHING;
  SELECT * INTO b FROM public.app_fin_budgets WHERE project_id = p_project;
  IF p_draft IS NULL THEN
    IF p_request_key IS NOT NULL THEN
      SELECT * INTO v FROM public.app_fin_budget_versions WHERE prepared_by = me AND request_key = p_request_key;
      IF v.id IS NOT NULL THEN RETURN app_private.fin_budget_version_json(v) || jsonb_build_object('repeated', true); END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.app_fin_budget_versions x WHERE x.budget_id = b.id AND x.status = 'draft') THEN
      RAISE EXCEPTION 'draft_exists: open the draft already being prepared' USING ERRCODE = 'WS409';
    END IF;
    INSERT INTO public.app_fin_budget_versions(budget_id, version_no, note, prepared_by, request_key)
    VALUES (b.id, coalesce((SELECT max(x.version_no) FROM public.app_fin_budget_versions x WHERE x.budget_id = b.id), 0) + 1,
            app_private.fin_text(p_note, 1000), me, p_request_key)
    RETURNING * INTO v;
  ELSE
    SELECT * INTO v FROM public.app_fin_budget_versions WHERE id = p_draft AND budget_id = b.id FOR UPDATE;
    IF v.id IS NULL THEN RAISE EXCEPTION 'not_found: budget version' USING ERRCODE = 'WS404'; END IF;
    IF v.status <> 'draft' THEN RAISE EXCEPTION 'budget_not_draft: an approved version stays; draft a new one' USING ERRCODE = 'WS409'; END IF;
    IF p_version IS DISTINCT FROM v.version THEN RAISE EXCEPTION 'stale_version: %', v.version USING ERRCODE = 'WS409'; END IF;
    -- Whoever changes a draft prepared it: the approver is someone else (four eyes).
    UPDATE public.app_fin_budget_versions SET note = app_private.fin_text(p_note, 1000), prepared_by = me, prepared_at = now(), version = version + 1
     WHERE id = v.id RETURNING * INTO v;
    DELETE FROM public.app_fin_budget_lines WHERE version_id = v.id;
  END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_code := app_private.fin_code_id(coalesce(l->>'cost_code_id', l->>'cost_code'));
    IF v_code IS NULL THEN RAISE EXCEPTION 'cost_code_unknown: %', coalesce(l->>'cost_code', l->>'cost_code_id', '?') USING ERRCODE = 'WS422'; END IF;
    IF v_code = ANY (seen) THEN RAISE EXCEPTION 'cost_code_twice: one line per cost code' USING ERRCODE = 'WS422'; END IF;
    seen := seen || v_code;
    bv := app_private.fin_money(l->>'before_vat');
    rate := app_private.fin_rate(coalesce(l->>'vat_rate', app_private.fin_settings()->>'default_vat_rate'));
    IF bv IS NULL THEN RAISE EXCEPTION 'amount_invalid: before VAT' USING ERRCODE = 'WS422'; END IF;
    IF rate IS NULL THEN RAISE EXCEPTION 'vat_rate_invalid: a rate from 0 to 100' USING ERRCODE = 'WS422'; END IF;
    amt := app_private.fin_amount(bv, rate);
    INSERT INTO public.app_fin_budget_lines(version_id, cost_code_id, before_vat, vat_rate, vat, total, note)
    VALUES (v.id, v_code, bv, rate, (amt->>'vat')::numeric, (amt->>'total')::numeric, app_private.fin_text(l->>'note', 300));
  END LOOP;
  PERFORM app_private.fin_log('budget_version', v.id, 'draft_saved', jsonb_build_object('project_id', p_project, 'version_no', v.version_no, 'lines', jsonb_array_length(p_lines)));
  RETURN app_private.fin_budget_version_json(v) || jsonb_build_object('repeated', false);
END $$;

-- Approves a draft prepared by someone else; the version it replaces stays, marked replaced.
CREATE FUNCTION public.app_fin_budget_approve(p_draft uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.budgets.approve'); v public.app_fin_budget_versions; b public.app_fin_budgets;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO v FROM public.app_fin_budget_versions WHERE id = p_draft;
  IF v.id IS NULL THEN RAISE EXCEPTION 'not_found: budget version' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO b FROM public.app_fin_budgets WHERE id = v.budget_id;
  PERFORM app_private.fin_lock_project(b.project_id);
  SELECT * INTO v FROM public.app_fin_budget_versions WHERE id = p_draft FOR UPDATE;
  IF v.status = 'approved' AND v.approved_by = me THEN RETURN app_private.fin_budget_version_json(v) || jsonb_build_object('repeated', true); END IF;
  IF v.status <> 'draft' THEN RAISE EXCEPTION 'budget_not_draft: %', v.status USING ERRCODE = 'WS409'; END IF;
  IF p_version IS DISTINCT FROM v.version THEN RAISE EXCEPTION 'stale_version: %', v.version USING ERRCODE = 'WS409'; END IF;
  IF v.prepared_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than the person who prepared it approves' USING ERRCODE = 'WS403'; END IF;
  UPDATE public.app_fin_budget_versions SET status = 'replaced', version = version + 1 WHERE budget_id = b.id AND status = 'approved';
  UPDATE public.app_fin_budget_versions SET status = 'approved', approved_by = me, approved_at = now(), version = version + 1
   WHERE id = v.id RETURNING * INTO v;
  UPDATE public.app_fin_budgets SET approved_version_id = v.id, updated_at = now() WHERE id = b.id;
  PERFORM app_private.fin_log('budget_version', v.id, 'approved', jsonb_build_object('project_id', b.project_id, 'version_no', v.version_no));
  RETURN app_private.fin_budget_version_json(v) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_fin_budget_discard(p_draft uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.budgets.manage', 'finance.budgets.approve'); v public.app_fin_budget_versions;
  why text := app_private.fin_text(p_reason, 500);
BEGIN
  IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Say why the draft is discarded' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO v FROM public.app_fin_budget_versions WHERE id = p_draft FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'not_found: budget version' USING ERRCODE = 'WS404'; END IF;
  IF v.status = 'discarded' THEN RETURN app_private.fin_budget_version_json(v) || jsonb_build_object('repeated', true); END IF;
  IF v.status <> 'draft' THEN RAISE EXCEPTION 'budget_not_draft: %', v.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_fin_budget_versions SET status = 'discarded', discard_reason = why, version = version + 1 WHERE id = v.id RETURNING * INTO v;
  PERFORM app_private.fin_log('budget_version', v.id, 'discarded', '{}'::jsonb, why);
  RETURN app_private.fin_budget_version_json(v) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- funding and commitments
CREATE FUNCTION app_private.fin_reservation_json(r public.app_fin_reservations) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'handoff_id', r.handoff_id, 'order_id', r.order_id, 'order_number', r.order_number,
    'order_version', r.order_version, 'project', app_private.fin_project_json(r.project_id), 'cost_code', app_private.fin_code_json(r.cost_code_id),
    'supplier', app_private.party_label(r.supplier_party_id), 'amount', app_private.fin_amount_json(r.before_vat, r.vat_rate, r.vat, r.total),
    'basis', r.basis, 'status', r.status, 'hold_reason', r.hold_reason, 'release_reason', r.release_reason,
    'decided_by', app_private.person_json(r.decided_by), 'decided_at', r.decided_at, 'released_at', r.released_at, 'version', r.version) $$;

CREATE FUNCTION app_private.fin_commitment_json(c public.app_fin_commitments) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'handoff_id', c.handoff_id, 'reservation_id', c.reservation_id, 'order_id', c.order_id,
    'order_number', c.order_number, 'order_version', c.order_version, 'project', app_private.fin_project_json(c.project_id),
    'cost_code', app_private.fin_code_json(c.cost_code_id), 'supplier', app_private.party_label(c.supplier_party_id),
    'amount', app_private.fin_amount_json(c.before_vat, c.vat_rate, c.vat, c.total),
    'released_remainder', jsonb_build_object('before_vat', app_private.fin_m(c.released_before_vat), 'total', app_private.fin_m(c.released_total)),
    'lines', c.lines, 'funding_by_evidence', c.funding_by_evidence, 'status', c.status,
    'created_by', app_private.person_json(c.created_by), 'created_at', c.created_at) $$;

-- The controller's answer to a funding request: reserve the order's amount against the project's
-- approved budget for its cost code, or hold it with a reason. A new order version releases what the
-- earlier one reserved. The controller may choose the cost code when the order's code is unknown.
CREATE FUNCTION public.app_fin_funding_decide(p_handoff uuid, p_decision text, p_reason text DEFAULT NULL, p_cost_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.reservations.decide'); h public.app_handoffs; p jsonb; amt numeric[];
  r public.app_fin_reservations; old public.app_fin_reservations; v_code uuid; v_project uuid; v_order uuid; v_order_v integer;
  v_basis text; avail numeric[]; need numeric; why text := app_private.fin_text(p_reason, 1000); v_supplier uuid; has_budget boolean;
BEGIN
  PERFORM app_private.fin_require_on();
  IF p_decision NOT IN ('reserve', 'hold') THEN RAISE EXCEPTION 'decision_invalid: reserve or hold' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'proc_funding' OR NOT app_private.handoff_visible(h.type) THEN RAISE EXCEPTION 'not_found: funding request' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status IN ('superseded', 'withdrawn', 'refused') OR (h.status = 'answered' AND h.answered_mode = 'manual') THEN
    RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409';
  END IF;
  p := h.payload;
  amt := app_private.fin_amount_parts(p->'amount');
  v_order := app_private.fin_uuid(p->>'order_id');
  v_order_v := CASE WHEN coalesce(p->>'order_version', '') ~ '^[0-9]{1,9}$' THEN (p->>'order_version')::integer END;
  v_project := app_private.fin_uuid(p->>'project_id');
  v_supplier := app_private.fin_uuid(p->>'supplier_party_id');
  -- A request Finance cannot read at all goes back to Procurement.
  IF amt IS NULL OR v_order IS NULL OR v_order_v IS NULL OR v_project IS NULL OR NOT app_private.fin_is_project(v_project)
     OR (v_supplier IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_parties x WHERE x.id = v_supplier)) THEN
    PERFORM app_private.handoff_refuse(h.id, 'funding_invalid', 'Finance could not read the amount, order, version, project or supplier of this request');
    PERFORM app_private.fin_log('funding', h.id, 'refused_invalid', jsonb_build_object('order_id', p->>'order_id'));
    RETURN jsonb_build_object('handoff_id', h.id, 'outcome', 'refused', 'code', 'funding_invalid');
  END IF;
  v_code := app_private.fin_code_id(coalesce(nullif(btrim(p_cost_code), ''), p->>'cost_code'));
  IF v_code IS NULL THEN RAISE EXCEPTION 'cost_code_unknown: %', coalesce(p_cost_code, p->>'cost_code', '?') USING ERRCODE = 'WS422'; END IF;
  IF p_decision = 'hold' AND (why IS NULL OR char_length(why) < 3) THEN RAISE EXCEPTION 'reason_required: Say why the funding is held' USING ERRCODE = 'WS422'; END IF;

  PERFORM app_private.fin_lock_project(v_project);
  SELECT * INTO r FROM public.app_fin_reservations WHERE handoff_id = h.id FOR UPDATE;
  IF r.status = 'committed' OR r.status = 'released' THEN RAISE EXCEPTION 'reservation_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
  IF r.id IS NOT NULL AND ((p_decision = 'reserve' AND r.status = 'reserved' AND r.cost_code_id = v_code)
                           OR (p_decision = 'hold' AND r.status = 'held' AND r.hold_reason = why)) THEN
    RETURN app_private.fin_reservation_json(r) || jsonb_build_object('repeated', true);
  END IF;

  -- What an earlier version of the same order still holds is released first.
  FOR old IN SELECT * FROM public.app_fin_reservations x WHERE x.order_id = v_order AND x.order_version < v_order_v AND x.status IN ('reserved', 'held') FOR UPDATE LOOP
    UPDATE public.app_fin_reservations SET status = 'released', release_reason = 'Replaced by order version ' || v_order_v,
      released_by = me, released_at = now(), version = version + 1 WHERE id = old.id;
    PERFORM app_private.fin_log('reservation', old.id, 'released', jsonb_build_object('by_version', v_order_v));
  END LOOP;

  v_basis := app_private.fin_basis(v_project);
  IF p_decision = 'reserve' THEN
    has_budget := EXISTS (SELECT 1 FROM public.app_fin_budgets b JOIN public.app_fin_budget_lines l ON l.version_id = b.approved_version_id
                           WHERE b.project_id = v_project AND l.cost_code_id = v_code);
    IF NOT has_budget THEN RAISE EXCEPTION 'budget_line_missing: the project has no approved budget for this cost code' USING ERRCODE = 'WS422'; END IF;
    avail := app_private.fin_available(v_project, v_code);
    -- What this request already reserves counts as available to itself.
    IF r.status = 'reserved' THEN avail := ARRAY[avail[1] + r.before_vat, avail[2] + r.total]; END IF;
    need := app_private.fin_on_basis(v_basis, amt[1], amt[4]);
    IF need > app_private.fin_on_basis(v_basis, avail[1], avail[2]) THEN
      RAISE EXCEPTION 'budget_exceeded: % available on the % basis', app_private.fin_m(app_private.fin_on_basis(v_basis, avail[1], avail[2])), v_basis USING ERRCODE = 'WS422';
    END IF;
  END IF;

  IF r.id IS NULL THEN
    INSERT INTO public.app_fin_reservations(handoff_id, order_id, order_number, order_version, project_id, cost_code_id, supplier_party_id,
      before_vat, vat_rate, vat, total, basis, status, hold_reason, decided_by)
    VALUES (h.id, v_order, app_private.fin_text(p->>'order_number', 60), v_order_v, v_project, v_code, v_supplier, amt[1], amt[2], amt[3], amt[4], v_basis,
      CASE WHEN p_decision = 'reserve' THEN 'reserved' ELSE 'held' END, CASE WHEN p_decision = 'hold' THEN why END, me)
    RETURNING * INTO r;
  ELSE
    UPDATE public.app_fin_reservations SET status = CASE WHEN p_decision = 'reserve' THEN 'reserved' ELSE 'held' END,
      hold_reason = CASE WHEN p_decision = 'hold' THEN why END, cost_code_id = v_code, basis = v_basis, decided_by = me, decided_at = now(),
      version = version + 1 WHERE id = r.id RETURNING * INTO r;
  END IF;
  PERFORM app_private.fin_log('reservation', r.id, CASE WHEN p_decision = 'reserve' THEN 'reserved' ELSE 'held' END,
    jsonb_build_object('order_id', v_order, 'order_version', v_order_v, 'amount', app_private.fin_amount_json(amt[1], amt[2], amt[3], amt[4]), 'basis', v_basis), why);
  IF p_decision = 'reserve' THEN
    PERFORM app_private.handoff_answer(h.id, 'reserved', jsonb_build_object('reservation_id', r.id,
      'amount', app_private.fin_amount_json(amt[1], amt[2], amt[3], amt[4]), 'basis', v_basis), 'app_fin_reservations', r.id);
  ELSE
    PERFORM app_private.handoff_answer(h.id, 'held', jsonb_build_object('reason', why), 'app_fin_reservations', r.id);
  END IF;
  RETURN app_private.fin_reservation_json(r) || jsonb_build_object('repeated', false);
END $$;

-- An issued order: its reservation becomes one commitment (counted once per order version) and any
-- remainder is released. An order whose funding was settled by evidence while Finance was off is
-- committed without a reservation; an order whose issue was settled by evidence while Finance was off is
-- committed once Finance is back (its handoff stays as the evidence settled it), so the budget counts it
-- and its bills match its lines.
CREATE FUNCTION public.app_fin_commit(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.reservations.decide'); h public.app_handoffs; f public.app_handoffs; p jsonb; fp jsonb; amt numeric[];
  r public.app_fin_reservations; c public.app_fin_commitments; v_order uuid; v_order_v integer; fid uuid; rel_b numeric := 0; rel_t numeric := 0;
  v_project uuid; v_code uuid; v_basis text; earlier public.app_fin_commitments; settled boolean;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'proc_order_issued' OR NOT app_private.handoff_visible(h.type) THEN RAISE EXCEPTION 'not_found: issued order' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO c FROM public.app_fin_commitments WHERE handoff_id = h.id;
  IF c.id IS NOT NULL THEN RETURN app_private.fin_commitment_json(c) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  settled := h.status = 'answered' AND h.answered_mode = 'manual';
  IF NOT (h.status IN ('open', 'accepted') OR settled) THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  p := h.payload;
  amt := app_private.fin_amount_parts(p->'amount');
  v_order := app_private.fin_uuid(p->>'order_id');
  v_order_v := CASE WHEN coalesce(p->>'order_version', '') ~ '^[0-9]{1,9}$' THEN (p->>'order_version')::integer END;
  fid := app_private.fin_uuid(p->>'funding_handoff_id');
  SELECT * INTO f FROM public.app_handoffs WHERE id = fid AND type = 'proc_funding';
  IF amt IS NULL OR v_order IS NULL OR v_order_v IS NULL OR f.id IS NULL OR jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' THEN
    IF settled THEN RAISE EXCEPTION 'order_invalid: Finance cannot read this order' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.handoff_refuse(h.id, 'order_invalid', 'Finance could not read the amount, order, version, lines or funding request of this order');
    RETURN jsonb_build_object('handoff_id', h.id, 'outcome', 'refused', 'code', 'order_invalid');
  END IF;
  fp := f.payload;
  -- The order is issued on the version Finance funded.
  IF f.source_id <> h.source_id OR coalesce(fp->>'order_version', '') <> v_order_v::text THEN
    IF settled THEN RAISE EXCEPTION 'commit_version_mismatch: the issued order is not the funded version' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.handoff_refuse(h.id, 'commit_version_mismatch', 'The issued order is not the version whose funding was answered');
    RETURN jsonb_build_object('handoff_id', h.id, 'outcome', 'refused', 'code', 'commit_version_mismatch');
  END IF;
  SELECT * INTO r FROM public.app_fin_reservations WHERE handoff_id = f.id;
  IF r.id IS NOT NULL THEN
    v_project := r.project_id; v_code := r.cost_code_id;
  ELSIF f.answered_mode = 'manual' THEN
    v_project := app_private.fin_uuid(fp->>'project_id'); v_code := app_private.fin_code_id(fp->>'cost_code');
    IF v_project IS NULL OR v_code IS NULL THEN RAISE EXCEPTION 'cost_code_unknown: the funding request names no project or known cost code' USING ERRCODE = 'WS422'; END IF;
  ELSE
    RAISE EXCEPTION 'reservation_missing: answer the funding request first' USING ERRCODE = 'WS409';
  END IF;
  PERFORM app_private.fin_lock_project(v_project);
  IF r.id IS NOT NULL THEN
    SELECT * INTO r FROM public.app_fin_reservations WHERE id = r.id FOR UPDATE;
    IF r.status <> 'reserved' THEN RAISE EXCEPTION 'reservation_not_reserved: %', r.status USING ERRCODE = 'WS409'; END IF;
    v_basis := r.basis;
    IF app_private.fin_on_basis(v_basis, amt[1], amt[4]) > app_private.fin_on_basis(v_basis, r.before_vat, r.total) THEN
      RAISE EXCEPTION 'commit_exceeds_reservation: the issued order is more than was reserved' USING ERRCODE = 'WS422';
    END IF;
    rel_b := r.before_vat - amt[1]; rel_t := r.total - amt[4];
  END IF;
  -- An earlier version's commitment is replaced: one order counts once.
  FOR earlier IN SELECT * FROM public.app_fin_commitments x WHERE x.order_id = v_order AND x.order_version < v_order_v AND x.status = 'open' FOR UPDATE LOOP
    UPDATE public.app_fin_commitments SET status = 'replaced' WHERE id = earlier.id;
    PERFORM app_private.fin_log('commitment', earlier.id, 'replaced', jsonb_build_object('by_version', v_order_v));
  END LOOP;
  INSERT INTO public.app_fin_commitments(handoff_id, reservation_id, funding_handoff_id, order_id, order_number, order_version, project_id, cost_code_id,
    supplier_party_id, before_vat, vat_rate, vat, total, released_before_vat, released_total, lines, funding_by_evidence, created_by)
  VALUES (h.id, r.id, f.id, v_order, app_private.fin_text(p->>'order_number', 60), v_order_v, v_project, v_code,
    coalesce(r.supplier_party_id, app_private.fin_uuid(fp->>'supplier_party_id')), amt[1], amt[2], amt[3], amt[4], greatest(rel_b, 0), greatest(rel_t, 0),
    p->'lines', r.id IS NULL, me)
  RETURNING * INTO c;
  IF r.id IS NOT NULL THEN
    UPDATE public.app_fin_reservations SET status = 'committed', release_reason = CASE WHEN rel_t > 0 THEN 'Remainder released when the order was issued' END,
      released_by = me, released_at = now(), version = version + 1 WHERE id = r.id;
  END IF;
  -- Bills already registered against this order (while it was settled by evidence) now sit inside it.
  IF to_regclass('public.app_fin_bills') IS NOT NULL THEN
    EXECUTE 'UPDATE public.app_fin_bills SET commitment_id = $1 WHERE order_id = $2 AND commitment_id IS NULL AND status <> ''cancelled''' USING c.id, v_order;
  END IF;
  PERFORM app_private.fin_log('commitment', c.id, 'committed', jsonb_build_object('order_id', v_order, 'order_version', v_order_v,
    'amount', app_private.fin_amount_json(amt[1], amt[2], amt[3], amt[4]), 'released_total', app_private.fin_m(rel_t), 'settled_by_evidence', settled));
  IF settled THEN RETURN app_private.fin_commitment_json(c) || jsonb_build_object('repeated', false); END IF;
  PERFORM app_private.handoff_answer(h.id, 'committed', jsonb_build_object('commitment_id', c.id, 'reservation_id', r.id,
    'released_remainder', jsonb_build_object('before_vat', app_private.fin_m(greatest(rel_b, 0)), 'total', app_private.fin_m(greatest(rel_t, 0)))),
    'app_fin_commitments', c.id);
  RETURN app_private.fin_commitment_json(c) || jsonb_build_object('repeated', false);
END $$;

-- Funding requests and issued orders, with what Finance made of each.
CREATE FUNCTION public.app_fin_funding(p_open_only boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.reservations.decide', 'finance.costs.view');
  RETURN jsonb_build_object(
    'requests', coalesce((SELECT jsonb_agg(app_private.fin_handoff_row(h, r) || jsonb_build_object(
        'reservation', (SELECT app_private.fin_reservation_json(fr) FROM public.app_fin_reservations fr WHERE fr.handoff_id = h.id),
        'project', app_private.fin_project_json(app_private.fin_uuid(h.payload->>'project_id')),
        'supplier', app_private.party_label(app_private.fin_uuid(h.payload->>'supplier_party_id')),
        'cost_code_known', app_private.fin_code_id(h.payload->>'cost_code') IS NOT NULL,
        'available', (SELECT CASE WHEN app_private.fin_code_id(h.payload->>'cost_code') IS NULL OR app_private.fin_uuid(h.payload->>'project_id') IS NULL THEN NULL
            ELSE (SELECT jsonb_build_object('before_vat', app_private.fin_m(a[1]), 'total', app_private.fin_m(a[2]),
                    'basis', app_private.fin_basis(app_private.fin_uuid(h.payload->>'project_id')))
                    FROM (SELECT app_private.fin_available(app_private.fin_uuid(h.payload->>'project_id'), app_private.fin_code_id(h.payload->>'cost_code')) a) q) END))
        ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_funding']) r ON r.type = h.type
      WHERE h.type = 'proc_funding' AND app_private.fin_seen(h, r)
       AND (NOT coalesce(p_open_only, true) OR h.status IN ('open', 'accepted')
            OR EXISTS (SELECT 1 FROM public.app_fin_reservations fr WHERE fr.handoff_id = h.id AND fr.status IN ('held', 'reserved')))), '[]'::jsonb),
    'orders', coalesce((SELECT jsonb_agg(app_private.fin_handoff_row(h, r) || jsonb_build_object(
        'files', app_private.fin_handoff_files(h.payload),
        'commitment', (SELECT app_private.fin_commitment_json(c) FROM public.app_fin_commitments c WHERE c.handoff_id = h.id),
        -- Commit it here: open, or settled by evidence while Finance was off and not committed since.
        'can_commit', NOT EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.handoff_id = h.id)
          AND (h.status IN ('open', 'accepted') OR (h.status = 'answered' AND h.answered_mode = 'manual'))
          AND app_private.fin_holds('finance.reservations.decide') AND r.live
          AND (r.is_owner OR app_private.handoff_reached(h, r.s_to, r.me, r.team_to))
          AND (r.is_owner OR h.opened_by IS DISTINCT FROM r.me)) ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_order_issued']) r ON r.type = h.type
      WHERE h.type = 'proc_order_issued' AND app_private.fin_seen(h, r)
       AND (NOT coalesce(p_open_only, true) OR h.status IN ('open', 'accepted')
            OR (h.status = 'answered' AND h.answered_mode = 'manual' AND NOT EXISTS (SELECT 1 FROM public.app_fin_commitments c WHERE c.handoff_id = h.id)))), '[]'::jsonb),
    'commitments', CASE WHEN coalesce(p_open_only, true) THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(app_private.fin_commitment_json(c) ORDER BY c.created_at DESC)
      FROM public.app_fin_commitments c), '[]'::jsonb) END,
    'can', jsonb_build_object('decide', app_private.fin_holds('finance.reservations.decide') AND app_private.handoff_receiver_live('proc_funding')));
END $$;

-- Finance's change history.
CREATE FUNCTION public.app_fin_history(p_entity text DEFAULT NULL, p_id uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.history.view');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', l.at, 'entity', l.entity, 'entity_id', l.entity_id, 'action', l.action,
      'details', l.details, 'reason', l.reason, 'by', app_private.person_json(l.actor_id)) ORDER BY l.at DESC, l.id DESC)
    FROM (SELECT * FROM public.app_fin_log x WHERE (p_entity IS NULL OR x.entity = p_entity) AND (p_id IS NULL OR x.entity_id = p_id)
           ORDER BY x.at DESC, x.id DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) l), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.fin_scope(text), app_private.fin_holds(text), app_private.fin_require(text[]), app_private.fin_require_on(),
  app_private.fin_log(text, uuid, text, jsonb, text), app_private.fin_num(text), app_private.fin_money(text), app_private.fin_rate(text),
  app_private.fin_m(numeric), app_private.fin_amount_json(numeric, numeric, numeric, numeric), app_private.fin_amount(numeric, numeric),
  app_private.fin_amount_parts(jsonb), app_private.fin_uuid(text), app_private.fin_date(text), app_private.fin_text(text, integer),
  app_private.fin_ws(), app_private.fin_settings(), app_private.fin_basis(uuid), app_private.fin_on_basis(text, numeric, numeric),
  app_private.fin_project_json(uuid), app_private.fin_is_project(uuid), app_private.fin_code_json(uuid), app_private.fin_code_id(text),
  app_private.fin_cost_code_active(text), app_private.fin_handoff_files(jsonb), app_private.fin_uuid_list(jsonb),
  app_private.fin_reach_of(text[]), app_private.fin_seen(public.app_handoffs, app_private.fin_reach),
  app_private.fin_handoff_row(public.app_handoffs, app_private.fin_reach), app_private.fin_may_act(public.app_handoffs, text),
  app_private.fin_attach(text, uuid, uuid, text), app_private.fin_latest_handoff(text, uuid),
  app_private.fin_answer(uuid, text, jsonb, text, uuid), app_private.fin_lock_project(uuid),
  app_private.fin_cost_code_row(public.app_fin_cost_codes), app_private.fin_cost_code_list(), app_private.fin_cost_lines(uuid), app_private.fin_bill_figures(uuid),
  app_private.fin_available(uuid, uuid), app_private.fin_budget_version_json(public.app_fin_budget_versions),
  app_private.fin_reservation_json(public.app_fin_reservations), app_private.fin_commitment_json(public.app_fin_commitments)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.app_fin_settings(), public.app_fin_settings_save(jsonb), public.app_fin_switch(boolean, text),
  public.app_fin_project_basis_set(uuid, text), public.app_fin_cost_codes(boolean), public.app_fin_cost_code_save(uuid, integer, jsonb, text),
  public.app_fin_costs(uuid), public.app_fin_projects(text), public.app_fin_budget(uuid),
  public.app_fin_budget_draft_save(uuid, uuid, integer, jsonb, text, text), public.app_fin_budget_approve(uuid, integer),
  public.app_fin_budget_discard(uuid, text), public.app_fin_funding_decide(uuid, text, text, text), public.app_fin_commit(uuid),
  public.app_fin_funding(boolean), public.app_fin_history(text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_fin_settings(), public.app_fin_settings_save(jsonb), public.app_fin_switch(boolean, text),
  public.app_fin_project_basis_set(uuid, text), public.app_fin_cost_codes(boolean), public.app_fin_cost_code_save(uuid, integer, jsonb, text),
  public.app_fin_costs(uuid), public.app_fin_projects(text), public.app_fin_budget(uuid),
  public.app_fin_budget_draft_save(uuid, uuid, integer, jsonb, text, text), public.app_fin_budget_approve(uuid, integer),
  public.app_fin_budget_discard(uuid, text), public.app_fin_funding_decide(uuid, text, text, text), public.app_fin_commit(uuid),
  public.app_fin_funding(boolean), public.app_fin_history(text, uuid, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
