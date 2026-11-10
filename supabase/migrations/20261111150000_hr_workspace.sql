-- HR, foundations (owner, 2026-11-09: build the five business workspaces after the build plan
-- https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY, tab "HR"; docs/hr.md).
--
-- HR keeps one record per employee, approves new jobs and their budget (ruling 11), runs
-- joining and leaving checklists, assigns people to projects with dates, and handles leave and
-- time under the Saudi Labour Law defaults. At the end of each month it freezes a pay-input
-- pack for the payroll reviewer, who records a receipt; pay itself is worked out outside the app.
-- The workspace kind `hr` came with the shared groundwork (20261110100000), with its Manager
-- and its default Member role, before any HR key existed. This file holds:
--
-- * HR's permissions (hr.*, Arabic and English labels), its four working roles and their keys.
--   The Manager holds every HR key; the Member role holds nothing.
-- * The tables. Salary, allowances, bank and identity numbers live apart from the ordinary
--   employee fields (app_hr_sensitive) and are read only through checked functions with
--   hr.people.sensitive; health documents open only with hr.people.health (ruling 9: the
--   company's database in Mumbai may hold them).
-- * The default leave policy (Labour Law articles 109-117, 151, 160 and executive regulations
--   24 and 26, read 2026-11-09 with the 2024 amendments), every row editable by HR.
-- * HR's files: uploaded as named (restricted) files, attached only by someone who may already
--   open them (app_private.file_attachable), and opened by the rule of the HR row they hang on.
--   System owners open them too, as everywhere (ruling 6).
-- * An append-only history (app_hr_log).
--
-- An employee record never creates a sign-in and a linked sign-in never grants access: access is
-- a separate request to Team & Access (handoff hr_access). No grants on the tables: browsers read
-- and write only through the checked functions in *_hr_functions.sql, which refuse with WS4xx codes.
-- Additive and backward compatible: no existing table, function or row changes, except new rows
-- in the permission catalogue, the HR roles, the file types and one more read rule on files.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('hr.today.view', 'hr', true, false, 'See the HR Today page', 'عرض صفحة اليوم في الموارد البشرية', 1),
 ('hr.people.view', 'hr', true, false, 'See employee records (own: yourself, team: the people you manage)', 'عرض سجلات الموظفين (الخاص: نفسك؛ الفريق: من تديرهم)', 2),
 ('hr.people.manage', 'hr', false, false, 'Add and edit employee records and link them to a sign-in', 'إضافة سجلات الموظفين وتعديلها وربطها بحساب دخول', 3),
 ('hr.people.sensitive', 'hr', false, false, 'See and edit salary, bank and ID details, and open contracts and ID copies', 'عرض الراتب والحساب البنكي والهوية وتعديلها وفتح العقود وصور الهويات', 4),
 ('hr.people.health', 'hr', false, false, 'Open health documents', 'فتح المستندات الصحية', 5),
 ('hr.jobs.request', 'hr', false, false, 'Propose a new job and its budget', 'اقتراح وظيفة جديدة وميزانيتها', 6),
 ('hr.jobs.approve', 'hr', false, false, 'Approve a new job and its budget', 'اعتماد الوظيفة الجديدة وميزانيتها', 7),
 ('hr.cases.manage', 'hr', false, false, 'Run joining and leaving checklists and send their requests to Legal and Team & Access', 'إدارة قوائم الانضمام والمغادرة وإرسال طلباتها إلى الشؤون القانونية وإلى الفريق والصلاحيات', 8),
 ('hr.assignments.manage', 'hr', false, false, 'Assign people to projects with dates and decide cover', 'تعيين الموظفين على المشاريع بتواريخ وتحديد من يغطي غيابهم', 9),
 ('hr.availability.view', 'hr', true, false, 'See who is available when, without reasons', 'عرض من هو متاح ومتى دون ذكر الأسباب', 10),
 ('hr.leave.request', 'hr', false, false, 'Ask for your own leave', 'طلب إجازة لنفسك', 11),
 ('hr.leave.approve', 'hr', true, false, 'Approve leave for the people you manage', 'اعتماد إجازات من تديرهم', 12),
 ('hr.leave.validate', 'hr', false, false, 'Check leave against the policy, see its reasons and enter leave for others', 'مراجعة الإجازات مقابل السياسة والاطلاع على أسبابها وإدخال الإجازات عن الآخرين', 13),
 ('hr.leave.policies', 'hr', false, false, 'Edit the leave policy table', 'تعديل جدول سياسة الإجازات', 14),
 ('hr.time.record', 'hr', false, false, 'Record your own time and ask for corrections', 'تسجيل وقتك وطلب تصحيحه', 15),
 ('hr.time.approve', 'hr', true, false, 'Approve time and corrections for the people you manage', 'اعتماد الوقت وتصحيحاته لمن تديرهم', 16),
 ('hr.paypacks.prepare', 'hr', false, false, 'Freeze and export a pay-input pack', 'تجميد حزمة مدخلات الرواتب وتصديرها', 17),
 ('hr.paypacks.receive', 'hr', false, false, 'Record the receipt of a pay-input pack', 'تسجيل استلام حزمة مدخلات الرواتب', 18),
 ('hr.history.view', 'hr', false, false, 'See the HR change history', 'عرض سجل تغييرات الموارد البشرية', 19),
 ('hr.settings', 'hr', false, false, 'Change HR settings and switch the workspace on or off', 'تعديل إعدادات الموارد البشرية وتشغيل مساحة العمل أو إيقافها', 20)
ON CONFLICT (key) DO NOTHING;

-- The working roles. The Manager and the default Member came with the kind.
INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, v.key, v.en, v.ar, v.descr, v.sort
  FROM public.app_workspaces w, (VALUES
    ('hr_custodian', 'HR custodian', 'مسؤول الموارد البشرية', 'Keeps employee records, approves jobs, runs joining and leaving, validates leave and prepares pay packs', 20),
    ('line_manager', 'Line manager', 'المدير المباشر', 'Approves leave and time for the people they manage and plans cover', 30),
    ('employee', 'Employee', 'موظف', 'Sees their own schedule, balance and requests, and asks for leave and time corrections', 40),
    ('payroll_reviewer', 'Payroll reviewer', 'مراجع الرواتب', 'Receives frozen pay packs and accepts or rejects them with a reference', 50)
  ) v(key, en, ar, descr, sort)
 WHERE w.kind = 'hr'
ON CONFLICT (workspace_id, key) DO NOTHING;

-- The Manager holds every HR key (they did not exist when the role was made).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'hr'
  JOIN public.app_permission_catalog c ON c.workspace_kind = 'hr' AND c.key LIKE 'hr.%'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    ('hr_custodian', 'hr.today.view', 'all'), ('hr_custodian', 'hr.people.view', 'all'), ('hr_custodian', 'hr.people.manage', 'all'),
    ('hr_custodian', 'hr.people.sensitive', 'all'), ('hr_custodian', 'hr.people.health', 'all'), ('hr_custodian', 'hr.jobs.request', 'all'),
    ('hr_custodian', 'hr.jobs.approve', 'all'), ('hr_custodian', 'hr.cases.manage', 'all'), ('hr_custodian', 'hr.assignments.manage', 'all'),
    ('hr_custodian', 'hr.availability.view', 'all'), ('hr_custodian', 'hr.leave.validate', 'all'), ('hr_custodian', 'hr.paypacks.prepare', 'all'),
    ('hr_custodian', 'hr.history.view', 'all'),
    ('line_manager', 'hr.today.view', 'team'), ('line_manager', 'hr.people.view', 'team'), ('line_manager', 'hr.availability.view', 'team'),
    ('line_manager', 'hr.leave.approve', 'team'), ('line_manager', 'hr.time.approve', 'team'), ('line_manager', 'hr.jobs.request', 'all'),
    ('line_manager', 'hr.leave.request', 'all'), ('line_manager', 'hr.time.record', 'all'),
    ('employee', 'hr.today.view', 'own'), ('employee', 'hr.people.view', 'own'), ('employee', 'hr.leave.request', 'all'),
    ('employee', 'hr.time.record', 'all'),
    ('payroll_reviewer', 'hr.today.view', 'own'), ('payroll_reviewer', 'hr.paypacks.receive', 'all')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'hr'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- File types for HR's uploads: every one starts named (restricted), so it opens only to its
-- uploader, system owners and the HR rule below, never through broad rules.
DO $types$
BEGIN
  IF to_regclass('public.file_document_types') IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'file_document_types' AND column_name = 'default_reach') THEN
    INSERT INTO public.file_document_types(value, label_ar, label_en, applies_to_kinds, default_confidentiality, sort, active, default_reach)
    VALUES ('hr_terms', 'شروط التوظيف', 'Employment terms', '{}', 'restricted', 700, true, 'named'),
           ('hr_document', 'مستند موارد بشرية', 'HR document', '{}', 'restricted', 701, true, 'named'),
           ('hr_health', 'مستند صحي', 'Health document', '{}', 'restricted', 702, true, 'named'),
           ('hr_pay_pack', 'حزمة مدخلات الرواتب', 'Pay-input pack', '{}', 'restricted', 703, true, 'named')
    ON CONFLICT (value) DO NOTHING;
  ELSE
    INSERT INTO public.file_document_types(value, label_ar, label_en, applies_to_kinds, default_confidentiality, sort, active)
    VALUES ('hr_terms', 'شروط التوظيف', 'Employment terms', '{}', 'restricted', 700, true),
           ('hr_document', 'مستند موارد بشرية', 'HR document', '{}', 'restricted', 701, true),
           ('hr_health', 'مستند صحي', 'Health document', '{}', 'restricted', 702, true),
           ('hr_pay_pack', 'حزمة مدخلات الرواتب', 'Pay-input pack', '{}', 'restricted', 703, true)
    ON CONFLICT (value) DO NOTHING;
  END IF;
END $types$;

-- ---------------------------------------------------------------- employees
CREATE TABLE public.app_hr_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_number text NOT NULL CHECK (employee_number ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,29}$'),
  name_ar text CHECK (char_length(name_ar) <= 160),
  name_en text CHECK (char_length(name_en) <= 160),
  -- Who employs them (the company, or one of its companies when it has several).
  employer text CHECK (char_length(employer) <= 160),
  job_title text CHECK (char_length(job_title) <= 120),
  department text CHECK (char_length(department) <= 120),
  email text CHECK (char_length(email) <= 200),
  phone text CHECK (phone ~ '^[0-9]{8,16}$'),
  status text NOT NULL DEFAULT 'joining' CHECK (status IN ('joining', 'active', 'leaving', 'left')),
  -- The line manager, another employee.
  manager_id uuid REFERENCES public.app_hr_employees(id),
  -- An optional link to an app sign-in. It never grants anything: access is a request to Team & Access.
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  service_start date,
  notes text CHECK (char_length(notes) <= 2000),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(btrim(name_ar), '') <> '' OR coalesce(btrim(name_en), '') <> ''),
  CHECK (manager_id IS DISTINCT FROM id));
CREATE UNIQUE INDEX app_hr_employees_number ON public.app_hr_employees(upper(employee_number));
CREATE UNIQUE INDEX app_hr_employees_user ON public.app_hr_employees(user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX app_hr_employees_request ON public.app_hr_employees(created_by, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX app_hr_employees_manager ON public.app_hr_employees(manager_id) WHERE manager_id IS NOT NULL;

-- Each stretch of employment, with the job it filled. Continuous service counts from the first
-- of a run of periods that follow one another without a gap.
CREATE TABLE public.app_hr_employment_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  starts_on date NOT NULL,
  ends_on date,
  job_id uuid,
  employer text CHECK (char_length(employer) <= 160),
  contract_type text NOT NULL DEFAULT 'indefinite' CHECK (contract_type IN ('indefinite', 'fixed')),
  case_id uuid,
  end_case_id uuid,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR ends_on >= starts_on));
CREATE INDEX app_hr_employment_periods_employee ON public.app_hr_employment_periods(employee_id, starts_on);

-- Salary, allowances, bank and identity: apart from everything else, read only through checked
-- functions by holders of hr.people.sensitive.
CREATE TABLE public.app_hr_sensitive (
  employee_id uuid PRIMARY KEY REFERENCES public.app_hr_employees(id),
  basic_salary numeric(12,2) CHECK (basic_salary >= 0),
  -- [{"name_ar","name_en","amount"}]
  allowances jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(allowances) = 'array'),
  bank_name text CHECK (char_length(bank_name) <= 120),
  iban text CHECK (iban ~ '^SA[0-9]{22}$'),
  id_type text CHECK (id_type IN ('national_id', 'iqama', 'passport')),
  id_number text CHECK (char_length(id_number) BETWEEN 4 AND 40),
  id_expiry date,
  nationality text CHECK (char_length(nationality) <= 80),
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((id_type IS NULL) = (id_number IS NULL)));

-- ---------------------------------------------------------------- jobs (ruling 11: HR approves the budget)
CREATE TABLE public.app_hr_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 40),
  title_ar text CHECK (char_length(title_ar) <= 160),
  title_en text CHECK (char_length(title_en) <= 160),
  department text CHECK (char_length(department) <= 120),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  start_date date NOT NULL,
  headcount integer NOT NULL DEFAULT 1 CHECK (headcount BETWEEN 1 AND 500),
  -- The yearly cost the job may carry, in SAR.
  budget numeric(14,2) NOT NULL CHECK (budget > 0),
  justification text CHECK (char_length(justification) <= 2000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'closed')),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 1000),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(btrim(title_ar), '') <> '' OR coalesce(btrim(title_en), '') <> ''));
CREATE UNIQUE INDEX app_hr_jobs_number ON public.app_hr_jobs(lower(number));
CREATE UNIQUE INDEX app_hr_jobs_request ON public.app_hr_jobs(requested_by, request_key) WHERE request_key IS NOT NULL;
ALTER TABLE public.app_hr_employment_periods ADD CONSTRAINT app_hr_employment_periods_job FOREIGN KEY (job_id) REFERENCES public.app_hr_jobs(id);

-- ---------------------------------------------------------------- joining, leaving and changes
CREATE TABLE public.app_hr_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('joining', 'leaving', 'change')),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  job_id uuid REFERENCES public.app_hr_jobs(id),
  -- Joining: the first day. Leaving: the last day. Change: the day it takes effect.
  target_date date NOT NULL,
  reason text CHECK (reason IN ('resignation', 'termination', 'end_of_contract', 'retirement', 'other', 'terms_change', 'employer_change')),
  contested boolean NOT NULL DEFAULT false,
  note text CHECK (char_length(note) <= 2000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  close_reason text CHECK (char_length(close_reason) <= 1000),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
-- One open case of each kind per employee.
CREATE UNIQUE INDEX app_hr_cases_open ON public.app_hr_cases(employee_id, kind) WHERE status = 'open';
CREATE UNIQUE INDEX app_hr_cases_request ON public.app_hr_cases(created_by, request_key) WHERE request_key IS NOT NULL;
ALTER TABLE public.app_hr_employment_periods ADD CONSTRAINT app_hr_employment_periods_case FOREIGN KEY (case_id) REFERENCES public.app_hr_cases(id),
  ADD CONSTRAINT app_hr_employment_periods_end_case FOREIGN KEY (end_case_id) REFERENCES public.app_hr_cases(id);

-- A checklist item. 'access', 'legal' and 'final_pay' are done by what comes back (Team &
-- Access's answer, Legal's clearance, the payroll reviewer's receipt), never by a tick.
CREATE TABLE public.app_hr_case_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.app_hr_cases(id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  title_ar text NOT NULL CHECK (char_length(title_ar) BETWEEN 1 AND 160),
  title_en text NOT NULL CHECK (char_length(title_en) BETWEEN 1 AND 160),
  required boolean NOT NULL DEFAULT true,
  needs_evidence boolean NOT NULL DEFAULT false,
  link text NOT NULL DEFAULT 'none' CHECK (link IN ('none', 'access', 'legal', 'final_pay')),
  owner_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  due_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'not_needed')),
  done_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  done_at timestamptz,
  note text CHECK (char_length(note) <= 1000),
  handoff_id uuid,
  -- Each new request this task sends (after a refusal) carries the next round as its version.
  round integer NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 100,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, key));

-- Employment terms, one row per version and employee. A Legal review applies to one version.
CREATE TABLE public.app_hr_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  case_id uuid REFERENCES public.app_hr_cases(id),
  version integer NOT NULL CHECK (version >= 1),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  effective_from date,
  summary_ar text CHECK (char_length(summary_ar) <= 500),
  summary_en text CHECK (char_length(summary_en) <= 500),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, version));

-- ---------------------------------------------------------------- assignments and cover
CREATE TABLE public.app_hr_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  building_id uuid REFERENCES public.app_pm_buildings(id),
  role text NOT NULL CHECK (char_length(role) BETWEEN 1 AND 120),
  from_date date NOT NULL,
  to_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended', 'cancelled')),
  note text CHECK (char_length(note) <= 1000),
  end_reason text CHECK (char_length(end_reason) <= 500),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date IS NULL OR to_date >= from_date),
  CHECK (project_id IS NOT NULL OR building_id IS NOT NULL));
CREATE INDEX app_hr_assignments_employee ON public.app_hr_assignments(employee_id, from_date);
CREATE UNIQUE INDEX app_hr_assignments_request ON public.app_hr_assignments(created_by, request_key) WHERE request_key IS NOT NULL;

-- ---------------------------------------------------------------- leave
-- The policy table. Each row keeps its article; HR edits every row (hr.leave.policies).
CREATE TABLE public.app_hr_leave_types (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_ar text NOT NULL CHECK (char_length(name_ar) BETWEEN 1 AND 120),
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 120),
  -- The default length: months, then days (4 months and 10 days; 12 weeks is 84 days).
  length_months integer NOT NULL DEFAULT 0 CHECK (length_months BETWEEN 0 AND 12),
  length_days integer NOT NULL DEFAULT 0 CHECK (length_days BETWEEN 0 AND 366),
  -- full | tiered (sick: by the days already taken in its year) | none | conditional (HR decides)
  pay text NOT NULL CHECK (pay IN ('full', 'tiered', 'none', 'conditional')),
  -- Calendar or working days: the law does not say, so it is HR's setting for each type.
  counting text NOT NULL DEFAULT 'calendar' CHECK (counting IN ('calendar', 'working')),
  -- Draws from the yearly balance (annual leave).
  balance boolean NOT NULL DEFAULT false,
  -- event_required, window_days, notice_days, min_service_days, once, max_days, tiers, long_service_years/days
  rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rules) = 'object'),
  conditions_ar text CHECK (char_length(conditions_ar) <= 600),
  conditions_en text CHECK (char_length(conditions_en) <= 600),
  article text NOT NULL CHECK (char_length(article) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 100,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now());

INSERT INTO public.app_hr_leave_types(key, name_ar, name_en, length_months, length_days, pay, balance, rules, conditions_ar, conditions_en, article, sort) VALUES
 ('annual', 'الإجازة السنوية', 'Annual leave', 0, 21, 'full', true,
  '{"long_service_years": 5, "long_service_days": 30}',
  '21 يوماً في السنة، و30 يوماً بعد خمس سنوات متصلة. تؤخذ في سنة استحقاقها، ولا تُرحَّل إلا بموافقة صاحب العمل، ويُدفع مقابل ما لم يُستخدم عند انتهاء الخدمة. تُدفع مقدماً.',
  '21 days a year; 30 days after 5 continuous years. Taken in the year earned; carried over only with the employer''s consent; unused days are paid out on leaving. Paid in advance.',
  '109-111', 10),
 ('sick', 'الإجازة المرضية', 'Sick leave', 0, 0, 'tiered', false,
  '{"tiers": [{"days": 30, "pay": "full"}, {"days": 60, "pay": "three_quarters"}, {"days": 30, "pay": "none"}], "proof_required": true}',
  '30 يوماً بأجر كامل، ثم 60 يوماً بثلاثة أرباع الأجر، ثم 30 يوماً بدون أجر، خلال سنة تبدأ من أول يوم مرض. يثبت العامل مرضه، وتوقف أيام المرض الإجازة السنوية.',
  '30 days at full pay, then 60 at three quarters, then 30 unpaid, within a year counted from the first sick day. The worker proves the illness; sick days pause annual leave.',
  '117; regulations 26', 20),
 ('maternity', 'إجازة الوضع', 'Maternity leave', 0, 84, 'full', false,
  '{"event_required": true, "before_event_max_days": 28}',
  '12 أسبوعاً بأجر كامل: 6 أسابيع إلزامية بعد الولادة، وحتى 4 أسابيع قبل التاريخ المتوقع. يجوز تمديدها شهراً بدون أجر، وإن احتاج المولود رعاية مستمرة فشهر بأجر وشهر بدون أجر.',
  '12 weeks at full pay: 6 compulsory after the birth, up to 4 before the due date. Optional one more month unpaid; if the baby needs constant care, one more month paid and one unpaid.',
  '151', 30),
 ('paternity', 'إجازة المولود (للأب)', 'Birth of a child (father)', 0, 3, 'full', false,
  '{"event_required": true, "window_days": 7}',
  'ثلاثة أيام بأجر كامل خلال سبعة أيام من الولادة.', '3 days at full pay, within 7 days of the birth.', '113', 40),
 ('marriage', 'إجازة الزواج', 'Marriage', 0, 5, 'full', false,
  '{"event_required": true}', 'خمسة أيام بأجر كامل من تاريخ الزواج.', '5 days at full pay from the date of the marriage.', '113', 50),
 ('bereavement_close', 'وفاة الزوج أو أحد الوالدين أو الأبناء', 'Death of a spouse, parent or child', 0, 5, 'full', false,
  '{"event_required": true}', 'خمسة أيام بأجر كامل من تاريخ الوفاة.', '5 days at full pay from the date of death.', '113', 60),
 ('bereavement_sibling', 'وفاة الأخ أو الأخت', 'Death of a brother or sister', 0, 3, 'full', false,
  '{"event_required": true}', 'ثلاثة أيام بأجر كامل من تاريخ الوفاة.', '3 days at full pay from the date of death.', '113', 70),
 ('hajj', 'إجازة الحج', 'Hajj', 0, 10, 'full', false,
  '{"max_days": 15, "min_service_days": 730, "once": true}',
  'من 10 إلى 15 يوماً بأجر كامل تشمل عيد الأضحى، مرة واحدة بعد سنتين متصلتين إن لم يكن العامل قد أدى الحج.',
  '10 to 15 days at full pay, including Eid al-Adha; once, after 2 continuous years, if not done before.', '114', 80),
 ('exams', 'إجازة الامتحان', 'Exams', 0, 0, 'conditional', false,
  '{"notice_days": 15}',
  'أيام الامتحان، بأجر كامل إن وافق صاحب العمل على الالتحاق ولم تكن السنة معادة. يُطلب قبل 15 يوماً.',
  'The exam days, at full pay if the enrolment was approved and the year is not repeated. Ask 15 days ahead.', '115', 90),
 ('iddah_muslim', 'عدة الوفاة (للمسلمة)', 'Widow''s iddah (Muslim)', 4, 10, 'full', false,
  '{"event_required": true}',
  'أربعة أشهر وعشرة أيام بأجر كامل من تاريخ الوفاة، ويجوز تمديدها بدون أجر حتى الوضع إن كانت حاملاً.',
  '4 months and 10 days at full pay from the date of death; an unpaid extension until delivery if pregnant.', '160', 100),
 ('iddah_non_muslim', 'عدة الوفاة (لغير المسلمة)', 'Widow''s iddah (non-Muslim)', 0, 15, 'full', false,
  '{"event_required": true}',
  'خمسة عشر يوماً بأجر كامل من تاريخ الوفاة، ويجوز تمديدها بدون أجر حتى الوضع إن كانت حاملاً.',
  '15 days at full pay from the date of death; an unpaid extension until delivery if pregnant.', '160', 110),
 ('unpaid', 'إجازة بدون أجر', 'Unpaid leave', 0, 0, 'none', false,
  '{"suspend_after_days": 20}',
  'حسب الاتفاق وبدون أجر. ما زاد على 20 يوماً يوقف العقد ما لم يُتفق على غير ذلك.',
  'As agreed, without pay. Beyond 20 days the contract is suspended unless agreed otherwise.', '116', 120)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.app_hr_leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  type_key text NOT NULL REFERENCES public.app_hr_leave_types(key),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  -- The days it counts under its type's rule, and how they are paid ({"full": n, "three_quarters": n, "none": n}).
  days integer NOT NULL CHECK (days BETWEEN 0 AND 366),
  pay_split jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(pay_split) = 'object'),
  event_date date,
  -- The employee's reason: HR and the employee see it, a line manager never does.
  reason text CHECK (char_length(reason) <= 1000),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings) = 'array'),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'validated', 'rejected', 'cancelled')),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  validated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  validated_at timestamptz,
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  close_reason text CHECK (char_length(close_reason) <= 1000),
  -- The absence written to Sales for a linked sign-in (app_member_absences), so routing skips them.
  sales_absence_id uuid,
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on AND ends_on - starts_on <= 365));
CREATE INDEX app_hr_leave_requests_employee ON public.app_hr_leave_requests(employee_id, starts_on);
CREATE UNIQUE INDEX app_hr_leave_requests_request ON public.app_hr_leave_requests(requested_by, request_key) WHERE request_key IS NOT NULL;

-- Every change of a balance, with the value before and after. Never edited; a cancellation adds
-- one reversal, once.
CREATE TABLE public.app_hr_leave_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  type_key text NOT NULL REFERENCES public.app_hr_leave_types(key),
  leave_year_start date NOT NULL,
  request_id uuid REFERENCES public.app_hr_leave_requests(id),
  kind text NOT NULL CHECK (kind IN ('debit', 'reversal', 'adjustment')),
  days numeric(6,1) NOT NULL CHECK (days <> 0),
  balance_before numeric(6,1) NOT NULL,
  balance_after numeric(6,1) NOT NULL,
  reason text CHECK (char_length(reason) <= 500),
  actor uuid REFERENCES public.users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (balance_after = balance_before + days));
CREATE UNIQUE INDEX app_hr_leave_movements_once ON public.app_hr_leave_movements(request_id, kind) WHERE request_id IS NOT NULL;
CREATE INDEX app_hr_leave_movements_employee ON public.app_hr_leave_movements(employee_id, type_key, leave_year_start);

-- Who covers an absence on an assignment: the project team says whether cover is in place.
CREATE TABLE public.app_hr_cover (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  leave_request_id uuid NOT NULL REFERENCES public.app_hr_leave_requests(id),
  assignment_id uuid NOT NULL REFERENCES public.app_hr_assignments(id),
  status text NOT NULL DEFAULT 'needed' CHECK (status IN ('needed', 'accepted', 'replacement_needed', 'withdrawn')),
  cover_employee_id uuid REFERENCES public.app_hr_employees(id),
  note text CHECK (char_length(note) <= 500),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (leave_request_id, assignment_id));

-- ---------------------------------------------------------------- time
CREATE TABLE public.app_hr_time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  work_date date NOT NULL,
  kind text NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'overtime')),
  -- What was first recorded stays beside what an approved correction made it.
  original_minutes integer NOT NULL CHECK (original_minutes BETWEEN 0 AND 1440),
  minutes integer NOT NULL CHECK (minutes BETWEEN 0 AND 1440),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  note text CHECK (char_length(note) <= 500),
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'approved', 'rejected')),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 500),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (employee_id, work_date, kind));

CREATE TABLE public.app_hr_time_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES public.app_hr_time_entries(id),
  from_minutes integer NOT NULL CHECK (from_minutes BETWEEN 0 AND 1440),
  to_minutes integer NOT NULL CHECK (to_minutes BETWEEN 0 AND 1440),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'withdrawn')),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text CHECK (char_length(decision_note) <= 500));
CREATE UNIQUE INDEX app_hr_time_corrections_open ON public.app_hr_time_corrections(entry_id) WHERE status = 'requested';

-- ---------------------------------------------------------------- pay-input packs
-- A frozen month per revision. A received pack never changes: a later change is a linked
-- adjustment pack carrying only what moved.
CREATE TABLE public.app_hr_pay_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start date NOT NULL CHECK (extract(day FROM period_start) = 1),
  revision integer NOT NULL CHECK (revision >= 1),
  kind text NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular', 'adjustment')),
  adjusts_pack_id uuid REFERENCES public.app_hr_pay_packs(id),
  status text NOT NULL DEFAULT 'frozen' CHECK (status IN ('frozen', 'superseded', 'accepted', 'rejected')),
  row_count integer NOT NULL CHECK (row_count >= 0),
  rows_sha256 text NOT NULL CHECK (rows_sha256 ~ '^[0-9a-f]{64}$'),
  totals jsonb NOT NULL DEFAULT '{}'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  export_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  frozen_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  frozen_at timestamptz NOT NULL DEFAULT now(),
  received_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  received_at timestamptz,
  receipt_reference text CHECK (char_length(receipt_reference) BETWEEN 1 AND 120),
  receipt_note text CHECK (char_length(receipt_note) <= 1000),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (period_start, revision),
  CHECK ((kind = 'adjustment') = (adjusts_pack_id IS NOT NULL)));
CREATE UNIQUE INDEX app_hr_pay_packs_request ON public.app_hr_pay_packs(frozen_by, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE public.app_hr_pay_pack_rows (
  pack_id uuid NOT NULL REFERENCES public.app_hr_pay_packs(id),
  employee_id uuid NOT NULL REFERENCES public.app_hr_employees(id),
  line jsonb NOT NULL CHECK (jsonb_typeof(line) = 'object'),
  -- In an adjustment: the line as the received pack had it.
  previous jsonb,
  PRIMARY KEY (pack_id, employee_id));

-- ---------------------------------------------------------------- files and history
CREATE TABLE public.app_hr_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid REFERENCES public.app_hr_employees(id),
  entity text NOT NULL CHECK (entity IN ('employee', 'case', 'task', 'leave', 'pack')),
  entity_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  -- document and identity open with hr.people.sensitive, health with hr.people.health,
  -- evidence with hr.cases.manage, leave with hr.leave.validate, pack with the pay pack keys.
  kind text NOT NULL CHECK (kind IN ('document', 'identity', 'contract', 'health', 'evidence', 'leave', 'pack')),
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  removed_at timestamptz,
  remove_reason text CHECK (char_length(remove_reason) <= 500));
CREATE UNIQUE INDEX app_hr_files_link ON public.app_hr_files(entity, entity_id, file_id) WHERE removed_at IS NULL;
CREATE INDEX app_hr_files_file ON public.app_hr_files(file_id) WHERE removed_at IS NULL;
CREATE INDEX app_hr_files_employee ON public.app_hr_files(employee_id) WHERE removed_at IS NULL;
CREATE INDEX app_hr_terms_file ON public.app_hr_terms(file_id);
CREATE INDEX app_hr_pay_packs_export ON public.app_hr_pay_packs(export_file_id) WHERE export_file_id IS NOT NULL;

-- Who changed what and why. Never edited; sensitive values are never written here, only which
-- fields changed.
CREATE TABLE public.app_hr_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  entity text NOT NULL,
  entity_id uuid,
  employee_id uuid,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text);
CREATE INDEX app_hr_log_entity ON public.app_hr_log(entity, entity_id, at DESC);
CREATE INDEX app_hr_log_employee ON public.app_hr_log(employee_id, at DESC) WHERE employee_id IS NOT NULL;
CREATE TRIGGER app_hr_log_append_only BEFORE UPDATE OR DELETE ON public.app_hr_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();
CREATE TRIGGER app_hr_leave_movements_append_only BEFORE UPDATE OR DELETE ON public.app_hr_leave_movements
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_hr_employees', 'app_hr_employment_periods', 'app_hr_sensitive', 'app_hr_jobs', 'app_hr_cases',
    'app_hr_case_tasks', 'app_hr_terms', 'app_hr_assignments', 'app_hr_leave_types', 'app_hr_leave_requests',
    'app_hr_leave_movements', 'app_hr_cover', 'app_hr_time_entries', 'app_hr_time_corrections', 'app_hr_pay_packs',
    'app_hr_pay_pack_rows', 'app_hr_files', 'app_hr_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_hr_log_id_seq, public.app_hr_leave_movements_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.hr_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.app_user_id() $$;

-- none / own / team / all for an HR key; system owners hold every key, and a key without scopes
-- counts as 'all' wherever a role holds it, whatever its role row stores (as the groundwork's handoffs do).
CREATE FUNCTION app_private.hr_scope(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.is_system_owner() THEN 'all'
              WHEN x.s = 'none' THEN 'none'
              WHEN coalesce((SELECT c.scoped FROM public.app_permission_catalog c WHERE c.key = p_key), false) THEN x.s
              ELSE 'all' END
  FROM (SELECT app_private.can('hr', p_key) AS s) x $$;

CREATE FUNCTION app_private.hr_holds(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.hr_scope(p_key) <> 'none' $$;

-- Refusals carry a stable code before the colon (src/lib/hr/errors.ts words them).
CREATE FUNCTION app_private.hr_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.hr_holds(p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
  RETURN me;
END $$;

-- A change in HR waits while HR is switched off (Settings switches it back on).
CREATE FUNCTION app_private.hr_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.workspace_on('hr') THEN
    RAISE EXCEPTION 'hr_off: HR is switched off; switch it on in its settings first' USING ERRCODE = 'WS423';
  END IF;
END $$;

-- The employee records of the signed-in person (normally one).
CREATE FUNCTION app_private.hr_my_employee_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT e.id FROM public.app_hr_employees e WHERE e.user_id = app_private.hr_actor() AND app_private.hr_actor() IS NOT NULL $$;

-- "Team" in HR: the caller, everyone they manage directly or through others (line managers),
-- and the people in the caller's teams of the HR workspace.
CREATE FUNCTION app_private.hr_team_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH RECURSIVE down(id, depth) AS (
    SELECT id, 0 FROM app_private.hr_my_employee_ids() id
    UNION
    SELECT e.id, d.depth + 1 FROM public.app_hr_employees e JOIN down d ON e.manager_id = d.id WHERE d.depth < 12)
  SELECT id FROM down
  UNION
  SELECT e.id FROM public.app_hr_employees e
   WHERE e.user_id IS NOT NULL AND e.user_id IN (SELECT app_private.team_user_ids(app_private.workspace_of_kind('hr'))) $$;

-- Does the caller see this employee under p_key? own: their own record; team: hr_team_ids; all.
CREATE FUNCTION app_private.hr_sees(p_key text, p_employee uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text := app_private.hr_scope(p_key);
BEGIN
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' OR p_employee IS NULL THEN RETURN false; END IF;
  IF s = 'own' THEN RETURN p_employee IN (SELECT app_private.hr_my_employee_ids()); END IF;
  RETURN p_employee IN (SELECT app_private.hr_team_ids());
END $$;

CREATE FUNCTION app_private.hr_log(p_entity text, p_entity_id uuid, p_action text, p_employee uuid DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_hr_log(actor_id, entity, entity_id, employee_id, action, details, reason)
  VALUES (app_private.hr_actor(), p_entity, p_entity_id, p_employee, p_action, coalesce(p_details, '{}'::jsonb), nullif(btrim(p_reason), '')) $$;

CREATE FUNCTION app_private.hr_text(p text, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(left(btrim(coalesce(p, '')), p_max), '') $$;

CREATE FUNCTION app_private.hr_num(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v numeric;
BEGIN
  v := nullif(btrim(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫,', '01234567890123456789.')), '')::numeric;
  IF v = 'NaN'::numeric THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- A SAR amount: at most two decimals, never negative.
CREATE FUNCTION app_private.hr_money(p text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
DECLARE v numeric := app_private.hr_num(p);
BEGIN
  IF v IS NULL OR v < 0 OR v <> round(v, 2) OR v > 999999999999.99 THEN RETURN NULL; END IF;
  RETURN v;
END $$;

CREATE FUNCTION app_private.hr_date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~ '^\d{4}-\d{2}-\d{2}' THEN RETURN NULL; END IF;
  RETURN left(p, 10)::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.hr_uuid(p text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
  RETURN p::uuid;
END $$;

-- HR's settings over the product defaults (app_workspaces.settings->'hr').
CREATE FUNCTION app_private.hr_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    -- The leave year: from each person's start date, or the calendar year. Open for an HR specialist.
    'leave_year', 'hire_date',
    -- The weekly rest days, ISO numbering (Friday 5, Saturday 6).
    'weekend', '[5, 6]'::jsonb,
    -- Founding Day (22 February) and National Day (23 September) every year.
    'fixed_holidays', true,
    -- Dated holidays HR enters each year (both Eids move with the Hijri calendar): [{from, to, name_ar, name_en}].
    'holidays', '[]'::jsonb,
    'joining_tasks', '[
      {"key": "contract", "title_ar": "توقيع عقد العمل", "title_en": "Employment contract signed", "required": true, "evidence": true},
      {"key": "identity", "title_ar": "استلام صورة الهوية أو الإقامة", "title_en": "ID or iqama copy received", "required": true, "evidence": true},
      {"key": "bank", "title_ar": "تسجيل الحساب البنكي", "title_en": "Bank account recorded", "required": true, "evidence": false},
      {"key": "equipment", "title_ar": "تسليم الأجهزة والعهد", "title_en": "Equipment handed over", "required": false, "evidence": false},
      {"key": "induction", "title_ar": "التعريف بالعمل في اليوم الأول", "title_en": "First-day induction", "required": false, "evidence": false}]'::jsonb,
    'leaving_tasks', '[
      {"key": "notice", "title_ar": "خطاب الاستقالة أو إنهاء الخدمة", "title_en": "Resignation or termination letter", "required": true, "evidence": true},
      {"key": "handover", "title_ar": "تسليم الأعمال", "title_en": "Work handed over", "required": true, "evidence": false},
      {"key": "property", "title_ar": "إعادة عهد الشركة", "title_en": "Company property returned", "required": true, "evidence": false},
      {"key": "exit_interview", "title_ar": "مقابلة الخروج", "title_en": "Exit interview", "required": false, "evidence": false}]'::jsonb,
    'change_tasks', '[
      {"key": "agreed", "title_ar": "موافقة الموظف على التغيير", "title_en": "The employee agreed to the change", "required": true, "evidence": true}]'::jsonb)
  || coalesce((SELECT w.settings->'hr' FROM public.app_workspaces w WHERE w.kind = 'hr'), '{}'::jsonb) $$;

-- An employee's display name in one language, falling back to the other.
CREATE FUNCTION app_private.hr_name(e public.app_hr_employees) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(nullif(btrim(e.name_ar), ''), nullif(btrim(e.name_en), '')) $$;

-- ---------------------------------------------------------------- files
-- Is the caller Legal's reviewer of this hr_terms_review, for an open checklist, while the review is
-- with Legal? Legal's own rule decides who reviews (app_private.legal_reviews_handoff: the assigned
-- reviewer of the Legal request made from it) once Legal is set up; until its function exists, the
-- holders of the type's receiving key. Never once Legal has answered, nor for a closed checklist.
CREATE FUNCTION app_private.hr_legal_reviews(p_handoff uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; ok boolean;
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff AND type = 'hr_terms_review' AND source_table = 'app_hr_cases';
  IF h.id IS NULL OR h.status NOT IN ('open', 'accepted') THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_hr_cases c WHERE c.id = h.source_id AND c.status = 'open') THEN RETURN false; END IF;
  IF to_regprocedure('app_private.legal_reviews_handoff(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.legal_reviews_handoff($1)' INTO ok USING p_handoff;
    RETURN coalesce(ok, false);
  END IF;
  RETURN app_private.handoff_side('hr_terms_review', 'to');
END $$;

-- A file on an HR row opens by the rule of that row: identity papers, contracts and terms with
-- hr.people.sensitive; health documents with hr.people.health; checklist evidence with
-- hr.cases.manage; leave papers with hr.leave.validate; pay packs with the pay pack keys. Terms
-- also open to Legal's reviewer while that version's review is with them, for that case only. The
-- dated evidence recorded on HR's own handoffs (an emailed clearance, say) opens to hr.cases.manage:
-- the groundwork's handoff rule leaves files of handoffs HR sent to HR's own rules (owner, D-4).
CREATE FUNCTION app_private.hr_file_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  -- The index lookups come first, so a file that is not HR's costs three probes and no permission check.
  SELECT EXISTS (SELECT 1 FROM public.app_hr_files x WHERE x.file_id = p_file AND x.removed_at IS NULL
      AND CASE x.kind
            WHEN 'health' THEN app_private.hr_holds('hr.people.health')
            WHEN 'evidence' THEN app_private.hr_holds('hr.cases.manage')
            WHEN 'leave' THEN app_private.hr_holds('hr.leave.validate')
            WHEN 'pack' THEN app_private.hr_holds('hr.paypacks.prepare') OR app_private.hr_holds('hr.paypacks.receive')
            ELSE app_private.hr_holds('hr.people.sensitive') END)
    OR EXISTS (SELECT 1 FROM public.app_hr_pay_packs p WHERE p.export_file_id = p_file
      AND (app_private.hr_holds('hr.paypacks.prepare') OR app_private.hr_holds('hr.paypacks.receive')))
    OR EXISTS (SELECT 1 FROM public.app_hr_terms t WHERE t.file_id = p_file AND (app_private.hr_holds('hr.people.sensitive')
      OR EXISTS (SELECT 1 FROM public.app_handoffs h
                  WHERE h.type = 'hr_terms_review' AND h.source_table = 'app_hr_cases' AND h.source_id = t.case_id
                    AND h.source_version = t.version AND app_private.hr_legal_reviews(h.id))))
    OR EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
                WHERE hf.file_id = p_file AND hf.named_as = 'evidence' AND h.type IN ('hr_terms_review', 'hr_access')
                  AND app_private.hr_holds('hr.cases.manage')) $$;

-- HR's files are named (restricted), so this rule names restricted files, and never call recordings.
CREATE POLICY app_files_follow_hr ON public.files FOR SELECT TO authenticated
  USING (confidentiality = 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings' AND app_private.hr_file_visible(id));

-- Attaching opens a file to everyone the row's rule lets in, so a person attaches only a file
-- they uploaded or can already open (shared groundwork). HR files go up named, and HR keeps them
-- (app_private.file_keep): they never travel through another workspace's handoff or a bank
-- verification, whoever names them (owner, D-6 release).
CREATE FUNCTION app_private.hr_file_attach_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f uuid := nullif(to_jsonb(NEW)->>TG_ARGV[0], '')::uuid; named text;
BEGIN
  IF f IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND f IS NOT DISTINCT FROM nullif(to_jsonb(OLD)->>TG_ARGV[0], '')::uuid THEN RETURN NEW; END IF;
  IF NOT app_private.file_attachable(f) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  -- An HR file must not open through broad rules: it is uploaded as a named (restricted) file.
  SELECT to_jsonb(x)->>'confidentiality' INTO named FROM public.files x WHERE x.id = f;
  IF named IS NOT NULL AND named <> 'restricted' THEN
    RAISE EXCEPTION 'file_not_restricted: Upload this file again from HR so it is kept for named people only' USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.file_keep(f, 'hr');
  RETURN NEW;
END $$;
CREATE TRIGGER app_hr_files_attach_guard BEFORE INSERT ON public.app_hr_files
  FOR EACH ROW EXECUTE FUNCTION app_private.hr_file_attach_guard('file_id');
CREATE TRIGGER app_hr_terms_attach_guard BEFORE INSERT OR UPDATE OF file_id ON public.app_hr_terms
  FOR EACH ROW EXECUTE FUNCTION app_private.hr_file_attach_guard('file_id');
CREATE TRIGGER app_hr_pay_packs_attach_guard BEFORE INSERT OR UPDATE OF export_file_id ON public.app_hr_pay_packs
  FOR EACH ROW EXECUTE FUNCTION app_private.hr_file_attach_guard('export_file_id');

REVOKE ALL ON FUNCTION app_private.hr_actor(), app_private.hr_scope(text), app_private.hr_holds(text), app_private.hr_require(text),
  app_private.hr_require_on(), app_private.hr_my_employee_ids(), app_private.hr_team_ids(), app_private.hr_sees(text, uuid),
  app_private.hr_log(text, uuid, text, uuid, jsonb, text), app_private.hr_text(text, integer), app_private.hr_num(text),
  app_private.hr_money(text), app_private.hr_date(text), app_private.hr_uuid(text), app_private.hr_settings(),
  app_private.hr_name(public.app_hr_employees), app_private.hr_file_attach_guard(), app_private.hr_legal_reviews(uuid)
  FROM PUBLIC, anon, authenticated;
-- The read rule on files calls this as the signed-in person.
REVOKE ALL ON FUNCTION app_private.hr_file_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.hr_file_visible(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
