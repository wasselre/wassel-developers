-- Legal, foundations (owner, 2026-11-09: the workspace build, plan
-- https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY tab "Legal"; docs/legal.md).
--
-- Anyone can ask Legal; Legal keeps every version of an agreement, clears one exact version,
-- and the signatory decides execution. The signed copy is uploaded once and locked, duties get
-- an owner and a Riyadh date, restricted matters stay with named people, and Legal approves the
-- standard purchase terms Procurement's exemption reads. The workspace kind `legal` came with
-- the shared groundwork (20261110100000); this file adds:
--
-- * Its permissions (legal.*, Arabic and English labels) and three working roles. The Manager
--   holds every key, given here because the Manager was made before the keys existed. The
--   default Member role may ask Legal and follow its own requests (plan: every staff member can
--   raise a request; Roles can change that).
-- * Its tables. No grants: browsers read and write only through the checked functions of
--   *_legal_functions.sql, which refuse with a stable code before the colon (words in src/lib/legal/labels.ts).
-- * Locks: versions, clearances, notes and the log are never edited; a verified or rejected
--   signed copy can be neither replaced nor removed (a correction is a new copy with a reason);
--   approved standard terms only retire.
-- * Files: every Legal file is kept in app_legal_files and opens only to whoever sees the Legal
--   row it hangs on (read rule app_files_follow_legal on public.files, restricted files included);
--   Legal's own uploads are named (confidentiality 'restricted') when they are attached, so they
--   never open through anything else.
--
-- Additive and backward compatible: no existing table, function or row changes; one new read
-- rule on public.files, in the shape the workspaces agreed (docs/shared-groundwork.md).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('legal.today.view', 'legal', false, false, 'See the Legal Today page', 'عرض صفحة اليوم في الشؤون القانونية', 1),
 ('legal.requests.create', 'legal', false, false, 'Ask Legal a question or send an agreement for review', 'طرح سؤال على الشؤون القانونية أو إرسال اتفاقية للمراجعة', 2),
 ('legal.requests.view', 'legal', true, false, 'See requests to Legal (own: the ones you raised or were given)', 'عرض الطلبات المقدّمة للشؤون القانونية (الخاصة: التي قدّمتها أو أُسندت إليك)', 3),
 ('legal.triage', 'legal', false, false, 'Take on incoming requests, assign reviewers and ask for missing facts', 'استلام الطلبات الواردة وتعيين المراجعين وطلب المعلومات الناقصة', 4),
 ('legal.agreements.view', 'legal', true, false, 'See agreements under legal review (own: the ones you review or own)', 'عرض الاتفاقيات قيد المراجعة القانونية (الخاصة: التي تراجعها أو تملكها)', 5),
 ('legal.review', 'legal', false, false, 'Upload agreement versions and redlines, record clause issues and private notes', 'رفع نسخ الاتفاقيات والتعديلات وتسجيل ملاحظات البنود والملاحظات الخاصة', 6),
 ('legal.clear', 'legal', false, false, 'Clear one exact version of an agreement, or ask for changes', 'إجازة نسخة محددة من الاتفاقية أو طلب تعديلها', 7),
 ('legal.execution.decide', 'legal', false, false, 'As signatory, accept or refuse the exact signing pack', 'قبول حزمة التوقيع المحددة أو رفضها بصفتك المفوّض بالتوقيع', 8),
 ('legal.evidence.verify', 'legal', false, false, 'Verify signed copies and add corrections', 'التحقق من النسخ الموقّعة وإضافة التصحيحات', 9),
 ('legal.obligations.view', 'legal', true, false, 'See contract duties and their deadlines (own: the ones you own)', 'عرض الالتزامات التعاقدية ومواعيدها (الخاصة: التي أنت مسؤول عنها)', 10),
 ('legal.obligations.manage', 'legal', false, false, 'Add duties, give them an owner and a deadline, and close them', 'إضافة الالتزامات وتحديد مسؤوليها ومواعيدها وإغلاقها', 11),
 ('legal.matters.view', 'legal', false, false, 'Open the restricted matters you are named on', 'فتح القضايا المقيّدة المسمّى فيها', 12),
 ('legal.matters.manage', 'legal', false, false, 'Create restricted matters and choose their people', 'إنشاء القضايا المقيّدة واختيار الأشخاص المسموح لهم', 13),
 ('legal.holds.manage', 'legal', false, false, 'Place and lift legal holds on a supplier or agreement', 'وضع إيقاف قانوني على مورد أو اتفاقية ورفعه', 14),
 ('legal.standard_terms.view', 'legal', false, false, 'See the standard purchase terms', 'عرض الشروط القياسية للشراء', 15),
 ('legal.standard_terms.approve', 'legal', false, false, 'Add and approve the standard purchase terms', 'إضافة الشروط القياسية للشراء واعتمادها', 16),
 ('legal.history.view', 'legal', false, false, 'See the Legal change history', 'عرض سجل تغييرات الشؤون القانونية', 17),
 ('legal.settings', 'legal', false, false, 'Change Legal settings and switch the workspace on or off', 'تعديل إعدادات الشؤون القانونية وتشغيل مساحة العمل أو إيقافها', 18)
ON CONFLICT (key) DO NOTHING;

-- The working roles. The Manager and the default Member came with the kind.
INSERT INTO public.app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
SELECT w.id, v.key, v.en, v.ar, v.descr, v.sort
  FROM public.app_workspaces w, (VALUES
    ('legal_reviewer', 'Legal reviewer', 'مراجع قانوني', 'Reviews the agreements assigned to them, uploads versions and records clause issues', 20),
    ('legal_lead', 'Legal lead', 'رئيس الشؤون القانونية', 'Assigns reviews, clears exact versions, approves standard terms, verifies signed copies and runs restricted matters', 30),
    ('signatory', 'Signatory', 'المفوّض بالتوقيع', 'Accepts or refuses the exact signing pack', 40)
  ) v(key, en, ar, descr, sort)
 WHERE w.kind = 'legal'
ON CONFLICT (workspace_id, key) DO NOTHING;

-- The Manager holds every Legal key (they did not exist when the role was made).
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'legal'
  JOIN public.app_permission_catalog c ON c.workspace_kind = 'legal'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, g.scope
  FROM (VALUES
    -- Every staff member may ask Legal and follow their own requests (plan, "Who uses it").
    ('member', 'legal.today.view', 'all'), ('member', 'legal.requests.create', 'all'), ('member', 'legal.requests.view', 'own'),
    ('legal_reviewer', 'legal.today.view', 'all'), ('legal_reviewer', 'legal.requests.create', 'all'), ('legal_reviewer', 'legal.requests.view', 'own'),
    ('legal_reviewer', 'legal.agreements.view', 'own'), ('legal_reviewer', 'legal.review', 'all'), ('legal_reviewer', 'legal.obligations.view', 'own'),
    ('legal_reviewer', 'legal.matters.view', 'all'), ('legal_reviewer', 'legal.standard_terms.view', 'all'),
    ('legal_lead', 'legal.today.view', 'all'), ('legal_lead', 'legal.requests.create', 'all'), ('legal_lead', 'legal.requests.view', 'all'),
    ('legal_lead', 'legal.triage', 'all'), ('legal_lead', 'legal.agreements.view', 'all'), ('legal_lead', 'legal.review', 'all'),
    ('legal_lead', 'legal.clear', 'all'), ('legal_lead', 'legal.evidence.verify', 'all'), ('legal_lead', 'legal.obligations.view', 'all'),
    ('legal_lead', 'legal.obligations.manage', 'all'), ('legal_lead', 'legal.matters.view', 'all'), ('legal_lead', 'legal.matters.manage', 'all'),
    ('legal_lead', 'legal.holds.manage', 'all'), ('legal_lead', 'legal.standard_terms.view', 'all'), ('legal_lead', 'legal.standard_terms.approve', 'all'),
    ('legal_lead', 'legal.history.view', 'all'),
    ('signatory', 'legal.today.view', 'all'), ('signatory', 'legal.requests.create', 'all'), ('signatory', 'legal.requests.view', 'own'),
    ('signatory', 'legal.agreements.view', 'all'), ('signatory', 'legal.execution.decide', 'all'), ('signatory', 'legal.obligations.view', 'own'),
    ('signatory', 'legal.standard_terms.view', 'all')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'legal'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- numbers
CREATE SEQUENCE public.app_legal_request_seq;
CREATE SEQUENCE public.app_legal_agreement_seq;
CREATE SEQUENCE public.app_legal_matter_seq;

-- ---------------------------------------------------------------- requests
-- A question to Legal, from anyone, or a handoff Legal took on (origin and handoff set).
CREATE TABLE public.app_legal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 20),
  kind text NOT NULL DEFAULT 'advice' CHECK (kind IN ('advice', 'agreement_review', 'dispute', 'other')),
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 200),
  -- The requester's own words.
  question text NOT NULL CHECK (char_length(btrim(question)) BETWEEN 3 AND 4000),
  -- Where it came from: 'legal' when asked here, else the sending workspace and its record.
  origin_kind text NOT NULL DEFAULT 'legal' CHECK (origin_kind ~ '^[a-z_]{2,40}$'),
  origin_table text CHECK (origin_table ~ '^[a-z][a-z0-9_]{2,62}$'),
  origin_id uuid,
  origin_version integer CHECK (origin_version >= 1),
  handoff_id uuid REFERENCES public.app_handoffs(id),
  -- Context only: a project or party named here grants nothing.
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  party_id uuid REFERENCES public.app_parties(id),
  requester_id uuid NOT NULL REFERENCES public.users(id),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  assigned_to uuid REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'needs_info', 'in_review', 'answered', 'closed', 'withdrawn')),
  info_question text CHECK (char_length(info_question) <= 2000),
  info_reply text CHECK (char_length(info_reply) <= 4000),
  -- What the requester sees of Legal's work; private advice stays in app_legal_notes.
  summary text CHECK (char_length(summary) <= 4000),
  summary_released_by uuid REFERENCES public.users(id),
  summary_released_at timestamptz,
  due_on date,
  agreement_id uuid,
  close_reason text CHECK (char_length(close_reason) <= 500),
  closed_by uuid REFERENCES public.users(id),
  closed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((origin_id IS NULL) = (origin_table IS NULL)));
CREATE UNIQUE INDEX app_legal_requests_key ON public.app_legal_requests(requester_id, request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX app_legal_requests_handoff ON public.app_legal_requests(handoff_id) WHERE handoff_id IS NOT NULL;
CREATE INDEX app_legal_requests_requester ON public.app_legal_requests(requester_id, created_at DESC);
CREATE INDEX app_legal_requests_assigned ON public.app_legal_requests(assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX app_legal_requests_origin ON public.app_legal_requests(origin_id) WHERE origin_id IS NOT NULL;

-- ---------------------------------------------------------------- agreements and their versions
CREATE TABLE public.app_legal_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 20),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  kind text NOT NULL CHECK (kind IN ('supplier_agreement', 'management_agreement', 'employment_terms', 'order_terms', 'nda', 'service', 'other')),
  -- The other side: a party of the shared list, or a name when it is not on it.
  party_id uuid REFERENCES public.app_parties(id),
  counterparty text CHECK (char_length(counterparty) <= 200),
  request_id uuid REFERENCES public.app_legal_requests(id),
  origin_kind text NOT NULL DEFAULT 'legal' CHECK (origin_kind ~ '^[a-z_]{2,40}$'),
  origin_table text CHECK (origin_table ~ '^[a-z][a-z0-9_]{2,62}$'),
  origin_id uuid,
  origin_version integer CHECK (origin_version >= 1),
  handoff_id uuid REFERENCES public.app_handoffs(id),
  -- The business owner and the assigned reviewer (scope "own" follows both).
  owner_id uuid REFERENCES public.users(id),
  reviewer_id uuid REFERENCES public.users(id),
  -- Order terms and employment terms are cleared, not signed here.
  execution_required boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'changes_required', 'cleared', 'refused', 'executed', 'signed', 'cancelled')),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((origin_id IS NULL) = (origin_table IS NULL)));
CREATE UNIQUE INDEX app_legal_agreements_key ON public.app_legal_agreements(created_by, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX app_legal_agreements_origin ON public.app_legal_agreements(origin_table, origin_id) WHERE origin_id IS NOT NULL;
CREATE INDEX app_legal_agreements_people ON public.app_legal_agreements(reviewer_id, owner_id);
CREATE INDEX app_legal_agreements_party ON public.app_legal_agreements(party_id) WHERE party_id IS NOT NULL;
ALTER TABLE public.app_legal_requests ADD CONSTRAINT app_legal_requests_agreement FOREIGN KEY (agreement_id) REFERENCES public.app_legal_agreements(id);

-- One numbered version per upload: its file, its fingerprint (SHA-256 worked out on the
-- uploader's device) and the version it is a redline of. Never edited: a change is a new version.
CREATE TABLE public.app_legal_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_legal_agreements(id),
  version_no integer NOT NULL CHECK (version_no >= 1),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  base_version_no integer CHECK (base_version_no >= 1),
  redline_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  -- Price of this version in SAR: {before_vat, vat_rate, vat, total} as two-decimal strings.
  amounts jsonb CHECK (amounts IS NULL OR jsonb_typeof(amounts) = 'object'),
  note text CHECK (char_length(note) <= 1000),
  uploaded_by uuid REFERENCES public.users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_id, version_no),
  CHECK (base_version_no IS NULL OR base_version_no < version_no));

-- Clause issues and their resolution, on one version.
CREATE TABLE public.app_legal_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_legal_agreements(id),
  version_id uuid NOT NULL REFERENCES public.app_legal_versions(id),
  clause text NOT NULL CHECK (char_length(btrim(clause)) BETWEEN 1 AND 120),
  issue text NOT NULL CHECK (char_length(btrim(issue)) BETWEEN 3 AND 2000),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'accepted_risk')),
  resolution text CHECK (char_length(resolution) <= 2000),
  raised_by uuid REFERENCES public.users(id),
  raised_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid REFERENCES public.users(id),
  resolved_at timestamptz,
  version integer NOT NULL DEFAULT 1);
CREATE INDEX app_legal_issues_version ON public.app_legal_issues(version_id);

-- Legal's decision on one exact pack (version, annexes, party, source version). Never edited:
-- a new decision supersedes the last one.
CREATE TABLE public.app_legal_clearances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_legal_agreements(id),
  version_id uuid NOT NULL REFERENCES public.app_legal_versions(id),
  version_no integer NOT NULL,
  origin_version integer,
  decision text NOT NULL CHECK (decision IN ('cleared', 'cleared_with_conditions', 'changes_required')),
  -- Released to the requester and the sending workspace (no private advice).
  conditions text CHECK (char_length(conditions) <= 2000),
  notes text CHECK (char_length(notes) <= 2000),
  pack jsonb NOT NULL,
  pack_sha256 text NOT NULL CHECK (pack_sha256 ~ '^[0-9a-f]{64}$'),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  superseded_by uuid REFERENCES public.app_legal_clearances(id),
  superseded_at timestamptz,
  CHECK (decision <> 'cleared_with_conditions' OR conditions IS NOT NULL),
  CHECK (decision <> 'changes_required' OR notes IS NOT NULL));
CREATE INDEX app_legal_clearances_agreement ON public.app_legal_clearances(agreement_id, decided_at DESC);

-- The business and Finance decisions on one version; signing waits for both.
CREATE TABLE public.app_legal_decision_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_legal_agreements(id),
  version_id uuid NOT NULL REFERENCES public.app_legal_versions(id),
  kind text NOT NULL CHECK (kind IN ('business', 'finance')),
  -- A handoff the recorder can see that was answered, or a decision recorded by hand.
  source text NOT NULL CHECK (source IN ('handoff', 'manual')),
  handoff_id uuid REFERENCES public.app_handoffs(id),
  decided_by_name text CHECK (char_length(decided_by_name) <= 160),
  decided_on date,
  note text CHECK (char_length(note) <= 1000),
  evidence_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  recorded_by uuid REFERENCES public.users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_by uuid REFERENCES public.users(id),
  voided_at timestamptz,
  void_reason text CHECK (char_length(void_reason) <= 500),
  CHECK (source <> 'handoff' OR handoff_id IS NOT NULL),
  CHECK (source <> 'manual' OR (decided_by_name IS NOT NULL AND decided_on IS NOT NULL AND note IS NOT NULL)));
CREATE INDEX app_legal_decision_links_version ON public.app_legal_decision_links(version_id, kind);

-- The signatory's decision on the exact pack. Any later change to its text, party or annexes
-- voids it and returns the agreement to review.
CREATE TABLE public.app_legal_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_legal_agreements(id),
  version_id uuid NOT NULL REFERENCES public.app_legal_versions(id),
  clearance_id uuid NOT NULL REFERENCES public.app_legal_clearances(id),
  business_link_id uuid NOT NULL REFERENCES public.app_legal_decision_links(id),
  finance_link_id uuid NOT NULL REFERENCES public.app_legal_decision_links(id),
  pack_sha256 text NOT NULL CHECK (pack_sha256 ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('accepted', 'refused')),
  reason text CHECK (char_length(reason) <= 1000),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  void_reason text CHECK (char_length(void_reason) <= 500),
  CHECK (decision <> 'refused' OR reason IS NOT NULL));
CREATE INDEX app_legal_executions_agreement ON public.app_legal_executions(agreement_id, decided_at DESC);

-- The signed copy: waits in reconciliation until a second person verifies the complete copy,
-- then is locked. A correction is a new copy naming the one it corrects, with a reason.
CREATE TABLE public.app_legal_signed_copies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.app_legal_agreements(id),
  execution_id uuid NOT NULL REFERENCES public.app_legal_executions(id),
  version_id uuid NOT NULL REFERENCES public.app_legal_versions(id),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'reconciliation' CHECK (status IN ('reconciliation', 'verified', 'rejected')),
  note text CHECK (char_length(note) <= 1000),
  corrects_id uuid REFERENCES public.app_legal_signed_copies(id),
  correction_reason text CHECK (char_length(correction_reason) <= 500),
  checks jsonb,
  check_note text CHECK (char_length(check_note) <= 1000),
  uploaded_by uuid REFERENCES public.users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid REFERENCES public.users(id),
  verified_at timestamptz,
  rejected_by uuid REFERENCES public.users(id),
  rejected_at timestamptz,
  reject_reason text CHECK (char_length(reject_reason) <= 500),
  version integer NOT NULL DEFAULT 1,
  CHECK (corrects_id IS NULL OR correction_reason IS NOT NULL));
CREATE INDEX app_legal_signed_copies_agreement ON public.app_legal_signed_copies(agreement_id, uploaded_at DESC);

-- ---------------------------------------------------------------- restricted matters
-- Open only to their named people, whatever the role says. A project or unit named here is
-- context and grants nothing.
CREATE TABLE public.app_legal_matters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 3 AND 20),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  kind text NOT NULL DEFAULT 'dispute' CHECK (kind IN ('dispute', 'claim', 'investigation', 'regulatory', 'other')),
  summary text CHECK (char_length(summary) <= 4000),
  party_id uuid REFERENCES public.app_parties(id),
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  close_reason text CHECK (char_length(close_reason) <= 500),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.users(id),
  closed_at timestamptz);
CREATE UNIQUE INDEX app_legal_matters_key ON public.app_legal_matters(created_by, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE public.app_legal_matter_people (
  matter_id uuid NOT NULL REFERENCES public.app_legal_matters(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('lead', 'member')),
  added_by uuid REFERENCES public.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id),
  removed_at timestamptz,
  PRIMARY KEY (matter_id, user_id));
CREATE INDEX app_legal_matter_people_user ON public.app_legal_matter_people(user_id) WHERE removed_at IS NULL;

-- ---------------------------------------------------------------- duties
-- Reminders appear in the app only (Today); nothing is sent outside.
CREATE TABLE public.app_legal_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid REFERENCES public.app_legal_agreements(id),
  matter_id uuid REFERENCES public.app_legal_matters(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  detail text CHECK (char_length(detail) <= 2000),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  -- A Riyadh calendar day.
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'waived')),
  done_note text CHECK (char_length(done_note) <= 1000),
  evidence_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  closed_by uuid REFERENCES public.users(id),
  closed_at timestamptz,
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'waived' OR done_note IS NOT NULL));
CREATE UNIQUE INDEX app_legal_obligations_key ON public.app_legal_obligations(created_by, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX app_legal_obligations_owner ON public.app_legal_obligations(owner_id, due_on) WHERE status = 'open';
CREATE INDEX app_legal_obligations_agreement ON public.app_legal_obligations(agreement_id) WHERE agreement_id IS NOT NULL;

-- ---------------------------------------------------------------- standard purchase terms
-- Procurement reads the current approved version for its exemption
-- (app_private.legal_standard_terms_current). Approving a version retires the one before.
CREATE TABLE public.app_legal_standard_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_no integer NOT NULL UNIQUE CHECK (version_no >= 1),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  note text CHECK (char_length(note) <= 1000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'retired')),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id),
  approved_at timestamptz,
  retired_by uuid REFERENCES public.users(id),
  retired_at timestamptz,
  retire_reason text CHECK (char_length(retire_reason) <= 500));
CREATE UNIQUE INDEX app_legal_standard_terms_key ON public.app_legal_standard_terms(created_by, request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX app_legal_standard_terms_one_current ON public.app_legal_standard_terms((true)) WHERE status = 'approved';

-- ---------------------------------------------------------------- legal holds
-- A hold on a supplier or an agreement, sent to Finance (handoff legal_hold). Lifting is a new
-- version of the same hold with state 'lifted'.
CREATE TABLE public.app_legal_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid REFERENCES public.app_parties(id),
  agreement_id uuid REFERENCES public.app_legal_agreements(id),
  matter_id uuid REFERENCES public.app_legal_matters(id),
  -- Shown to Finance: a short, factual reason, never legal advice.
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  state text NOT NULL DEFAULT 'on' CHECK (state IN ('on', 'lifted')),
  lift_reason text CHECK (char_length(lift_reason) <= 500),
  handoff_id uuid REFERENCES public.app_handoffs(id),
  request_key text CHECK (char_length(request_key) BETWEEN 8 AND 80),
  version integer NOT NULL DEFAULT 1,
  placed_by uuid REFERENCES public.users(id),
  placed_at timestamptz NOT NULL DEFAULT now(),
  lifted_by uuid REFERENCES public.users(id),
  lifted_at timestamptz,
  CHECK (party_id IS NOT NULL OR agreement_id IS NOT NULL),
  CHECK (state <> 'lifted' OR lift_reason IS NOT NULL));
CREATE UNIQUE INDEX app_legal_holds_key ON public.app_legal_holds(placed_by, request_key) WHERE request_key IS NOT NULL;

-- ---------------------------------------------------------------- notes, files, history
-- Private advice and working notes, for Legal staff only (or a matter's people). Never edited.
CREATE TABLE public.app_legal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity text NOT NULL CHECK (entity IN ('request', 'agreement', 'matter')),
  entity_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_legal_notes_entity ON public.app_legal_notes(entity, entity_id, created_at);

-- Every file Legal holds, on the row it hangs on. A file opens to whoever sees that row
-- (app_private.file_legal_visible), never through anything else it is attached to.
CREATE TABLE public.app_legal_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity text NOT NULL CHECK (entity IN ('request', 'agreement', 'version', 'signed_copy', 'decision_link', 'matter', 'obligation', 'standard_terms')),
  entity_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('attachment', 'origin', 'version', 'redline', 'annex', 'signed_copy', 'evidence', 'terms')),
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  note text CHECK (char_length(note) <= 500),
  added_by uuid REFERENCES public.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.users(id),
  removed_at timestamptz);
CREATE INDEX app_legal_files_file ON public.app_legal_files(file_id);
CREATE INDEX app_legal_files_entity ON public.app_legal_files(entity, entity_id) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX app_legal_files_once ON public.app_legal_files(entity, entity_id, file_id, kind) WHERE removed_at IS NULL;

-- Every change, who made it and why. Cannot be edited.
CREATE TABLE public.app_legal_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor uuid REFERENCES public.users(id),
  entity text NOT NULL,
  entity_id uuid,
  request_id uuid,
  agreement_id uuid,
  matter_id uuid,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text);
CREATE INDEX app_legal_log_agreement ON public.app_legal_log(agreement_id, at DESC) WHERE agreement_id IS NOT NULL;
CREATE INDEX app_legal_log_request ON public.app_legal_log(request_id, at DESC) WHERE request_id IS NOT NULL;
CREATE INDEX app_legal_log_matter ON public.app_legal_log(matter_id, at DESC) WHERE matter_id IS NOT NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_legal_requests', 'app_legal_agreements', 'app_legal_versions', 'app_legal_issues', 'app_legal_clearances',
    'app_legal_decision_links', 'app_legal_executions', 'app_legal_signed_copies', 'app_legal_matters', 'app_legal_matter_people',
    'app_legal_obligations', 'app_legal_standard_terms', 'app_legal_holds', 'app_legal_notes', 'app_legal_files', 'app_legal_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_legal_log_id_seq, public.app_legal_request_seq, public.app_legal_agreement_seq,
    public.app_legal_matter_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- locks
-- Rows kept as written: the log, private notes, versions.
CREATE TRIGGER app_legal_log_append_only BEFORE UPDATE OR DELETE ON public.app_legal_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();
CREATE TRIGGER app_legal_notes_append_only BEFORE UPDATE OR DELETE ON public.app_legal_notes
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();
CREATE TRIGGER app_legal_versions_append_only BEFORE UPDATE OR DELETE ON public.app_legal_versions
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

-- Rows that change once and then never: the columns named in the trigger's arguments may be
-- set while empty; nothing else changes and nothing is removed.
CREATE FUNCTION app_private.legal_set_once() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE c text; o jsonb; n jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'legal_record_locked: % keeps every row', TG_TABLE_NAME USING ERRCODE = 'WS403';
  END IF;
  o := to_jsonb(OLD); n := to_jsonb(NEW);
  FOREACH c IN ARRAY TG_ARGV LOOP
    IF (o -> c) IS DISTINCT FROM (n -> c) AND jsonb_typeof(o -> c) IS DISTINCT FROM 'null' THEN
      RAISE EXCEPTION 'legal_record_locked: % % is already set', TG_TABLE_NAME, c USING ERRCODE = 'WS403';
    END IF;
    o := o - c; n := n - c;
  END LOOP;
  IF o IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'legal_record_locked: % is never edited', TG_TABLE_NAME USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_legal_clearances_locked BEFORE UPDATE OR DELETE ON public.app_legal_clearances
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_set_once('superseded_by', 'superseded_at');
CREATE TRIGGER app_legal_decision_links_locked BEFORE UPDATE OR DELETE ON public.app_legal_decision_links
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_set_once('voided_by', 'voided_at', 'void_reason');
CREATE TRIGGER app_legal_executions_locked BEFORE UPDATE OR DELETE ON public.app_legal_executions
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_set_once('voided_at', 'void_reason');
CREATE TRIGGER app_legal_files_locked BEFORE UPDATE OR DELETE ON public.app_legal_files
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_set_once('removed_by', 'removed_at');

-- A verified or rejected signed copy is locked: no replace, no removal, as issued documents
-- are. A copy waiting in reconciliation keeps its file and fingerprint; only its check moves.
CREATE FUNCTION app_private.legal_signed_copy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'signed_copy_locked: a signed copy is never removed; a correction adds a new copy' USING ERRCODE = 'WS403';
  END IF;
  IF OLD.status IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'signed_copy_locked: a verified signed copy cannot be replaced; a correction adds a new copy' USING ERRCODE = 'WS403';
  END IF;
  IF NEW.file_id IS DISTINCT FROM OLD.file_id OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.agreement_id IS DISTINCT FROM OLD.agreement_id
     OR NEW.execution_id IS DISTINCT FROM OLD.execution_id OR NEW.version_id IS DISTINCT FROM OLD.version_id
     OR NEW.corrects_id IS DISTINCT FROM OLD.corrects_id OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by THEN
    RAISE EXCEPTION 'signed_copy_locked: a signed copy keeps its file; upload a new copy instead' USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_legal_signed_copies_locked BEFORE UPDATE OR DELETE ON public.app_legal_signed_copies
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_signed_copy_guard();

-- Approved standard terms only retire; retired ones never change; none is removed.
CREATE FUNCTION app_private.legal_standard_terms_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'legal_record_locked: standard terms are never removed' USING ERRCODE = 'WS403'; END IF;
  IF OLD.status = 'retired' THEN RAISE EXCEPTION 'legal_record_locked: retired standard terms never change' USING ERRCODE = 'WS403'; END IF;
  IF NEW.file_id IS DISTINCT FROM OLD.file_id OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.version_no IS DISTINCT FROM OLD.version_no
     OR (OLD.status = 'approved' AND (NEW.status <> 'retired' OR NEW.title IS DISTINCT FROM OLD.title OR NEW.note IS DISTINCT FROM OLD.note
         OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at)) THEN
    RAISE EXCEPTION 'legal_record_locked: approved standard terms only retire; add a new version instead' USING ERRCODE = 'WS403';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_legal_standard_terms_locked BEFORE UPDATE OR DELETE ON public.app_legal_standard_terms
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_standard_terms_guard();

-- A Legal row takes only a file its attacher uploaded or can already open (shared groundwork).
-- The one exception is the file a sending workspace put in a handoff Legal takes on: the intake
-- function names it for this transaction, after checking it is in that handoff's payload.
-- A paper the attacher uploaded for Legal is kept by Legal (app_private.file_keep): it never
-- travels through another workspace's handoff or a bank verification, whoever names it. A file
-- someone else uploaded, or one a workspace sent Legal, stays that workspace's.
CREATE FUNCTION app_private.legal_file_attach_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.files f WHERE f.id = NEW.file_id) THEN
    RAISE EXCEPTION 'file_unknown: That file does not exist' USING ERRCODE = 'WS404';
  END IF;
  IF NEW.kind = 'origin' THEN
    IF coalesce(current_setting('app.legal_origin_file', true), '') <> NEW.file_id::text THEN
      RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT app_private.file_attachable(NEW.file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  IF EXISTS (SELECT 1 FROM public.files f WHERE f.id = NEW.file_id AND f.uploaded_by_user_id = app_private.app_user_id()) THEN
    PERFORM app_private.file_keep(NEW.file_id, 'legal');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_legal_files_attach_guard BEFORE INSERT ON public.app_legal_files
  FOR EACH ROW EXECUTE FUNCTION app_private.legal_file_attach_guard();

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.legal_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.app_user_id() $$;

-- none / own / team / all for a Legal key; system owners see everything.
CREATE FUNCTION app_private.legal_scope(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN app_private.is_system_owner() THEN 'all' ELSE app_private.can('legal', p_key) END $$;

CREATE FUNCTION app_private.legal_holds_key(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.legal_scope(p_key) <> 'none' $$;

-- Refusals carry a stable code before the colon (src/lib/legal/errors.ts words them).
CREATE FUNCTION app_private.legal_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_key IS NOT NULL AND NOT app_private.legal_holds_key(p_key) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

-- Nothing changes in Legal while the workspace is switched off (its settings say why);
-- handoffs to Legal then go the evidence path (shared groundwork).
CREATE FUNCTION app_private.legal_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.workspace_on('legal') THEN
    RAISE EXCEPTION 'workspace_off: Legal is switched off in its settings' USING ERRCODE = 'WS403';
  END IF;
END $$;

-- Legal staff: someone who works requests and agreements (not only asks).
CREATE FUNCTION app_private.legal_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.legal_holds_key('legal.review') OR app_private.legal_holds_key('legal.triage') OR app_private.legal_holds_key('legal.clear') $$;

CREATE FUNCTION app_private.legal_in_team(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_user IS NOT NULL AND p_user IN (SELECT app_private.team_user_ids(app_private.workspace_of_kind('legal'))) $$;

CREATE FUNCTION app_private.legal_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT '{"obligation_notice_days": 14, "request_due_days": 5}'::jsonb
      || coalesce((SELECT w.settings->'legal' FROM public.app_workspaces w WHERE w.id = app_private.workspace_of_kind('legal')), '{}'::jsonb) $$;

CREATE FUNCTION app_private.legal_text(p text, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(left(btrim(coalesce(p, '')), p_max), '') $$;

CREATE FUNCTION app_private.legal_uuid(p text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NULL; END IF;
  RETURN p::uuid;
END $$;

CREATE FUNCTION app_private.legal_date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p, '') !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  RETURN p::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION app_private.legal_sha(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN lower(btrim(coalesce(p, ''))) ~ '^[0-9a-f]{64}$' THEN lower(btrim(p)) END $$;

CREATE FUNCTION app_private.legal_log(p_entity text, p_entity_id uuid, p_action text, p_details jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL, p_request uuid DEFAULT NULL, p_agreement uuid DEFAULT NULL, p_matter uuid DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_legal_log(actor, entity, entity_id, request_id, agreement_id, matter_id, action, details, reason)
  VALUES (app_private.legal_actor(), p_entity, p_entity_id, p_request, p_agreement, p_matter, p_action, coalesce(p_details, '{}'::jsonb), p_reason) $$;

-- ---------------------------------------------------------------- who sees what
-- A request: its requester, its assignee, and holders of legal.requests.view in their scope.
CREATE FUNCTION app_private.legal_request_visible(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_legal_requests; s text; me uuid := app_private.legal_actor();
BEGIN
  IF me IS NULL OR p_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO r FROM public.app_legal_requests WHERE id = p_id;
  IF r.id IS NULL THEN RETURN false; END IF;
  s := app_private.legal_scope('legal.requests.view');
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  IF me = r.requester_id OR me = r.assigned_to THEN RETURN true; END IF;
  RETURN s = 'team' AND (app_private.legal_in_team(r.requester_id) OR app_private.legal_in_team(r.assigned_to));
END $$;

-- Legal staff on a request see its private side (notes, origin files, everyone's attachments).
CREATE FUNCTION app_private.legal_request_staff(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.legal_staff() AND app_private.legal_request_visible(p_id) $$;

-- An agreement: holders of legal.agreements.view in their scope (own: its reviewer or owner).
CREATE FUNCTION app_private.legal_agreement_visible(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.app_legal_agreements; s text; me uuid := app_private.legal_actor();
BEGIN
  IF me IS NULL OR p_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO a FROM public.app_legal_agreements WHERE id = p_id;
  IF a.id IS NULL THEN RETURN false; END IF;
  s := app_private.legal_scope('legal.agreements.view');
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  IF me = a.reviewer_id OR me = a.owner_id THEN RETURN true; END IF;
  RETURN s = 'team' AND (app_private.legal_in_team(a.reviewer_id) OR app_private.legal_in_team(a.owner_id));
END $$;

-- A restricted matter: only its named people who may open matters at all, whatever else
-- their role says; and system owners, who can open everything (ruling 6; the screens say so).
CREATE FUNCTION app_private.legal_matter_visible(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_legal_matters m WHERE m.id = p_id)
     AND (app_private.is_system_owner()
          OR ((app_private.legal_holds_key('legal.matters.view') OR app_private.legal_holds_key('legal.matters.manage'))
              AND EXISTS (SELECT 1 FROM public.app_legal_matter_people mp
                           WHERE mp.matter_id = p_id AND mp.user_id = app_private.legal_actor() AND mp.removed_at IS NULL))) $$;

-- A duty: a matter's duties follow the matter; others open to their owner (an assignee sees
-- and completes their own step) and to holders of legal.obligations.view in their scope.
CREATE FUNCTION app_private.legal_obligation_visible(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_legal_obligations; s text; me uuid := app_private.legal_actor();
BEGIN
  IF me IS NULL OR p_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO o FROM public.app_legal_obligations WHERE id = p_id;
  IF o.id IS NULL THEN RETURN false; END IF;
  IF o.matter_id IS NOT NULL THEN RETURN app_private.legal_matter_visible(o.matter_id); END IF;
  IF me = o.owner_id THEN RETURN true; END IF;
  s := app_private.legal_scope('legal.obligations.view');
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' THEN RETURN false; END IF;
  IF me = o.created_by THEN RETURN true; END IF;
  RETURN s = 'team' AND app_private.legal_in_team(o.owner_id);
END $$;

-- Does the caller see this file through Legal? Only through the Legal row it hangs on:
-- a request's files to its staff (a requester sees what they added themselves), an agreement's
-- versions, redlines, annexes and evidence to who sees the agreement, a matter's to its people,
-- a duty's evidence to who sees the duty, the standard terms to holders of their keys. A
-- verified signed copy of a Property Management agreement also opens to who sees that agreement
-- there (plan: "shown in Property Management as a link").
CREATE FUNCTION app_private.file_legal_visible(p_file uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x public.app_legal_files; me uuid; agreement uuid;
BEGIN
  IF p_file IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_legal_files f WHERE f.file_id = p_file AND f.removed_at IS NULL) THEN
    RETURN false;
  END IF;
  me := app_private.legal_actor();
  IF me IS NULL THEN RETURN false; END IF;
  FOR x IN SELECT * FROM public.app_legal_files f WHERE f.file_id = p_file AND f.removed_at IS NULL LOOP
    CASE x.entity
      WHEN 'request' THEN
        IF app_private.legal_request_staff(x.entity_id)
           OR (x.added_by = me AND x.kind = 'attachment' AND app_private.legal_request_visible(x.entity_id)) THEN RETURN true; END IF;
      WHEN 'agreement' THEN
        IF app_private.legal_agreement_visible(x.entity_id) THEN RETURN true; END IF;
      WHEN 'version' THEN
        SELECT v.agreement_id INTO agreement FROM public.app_legal_versions v WHERE v.id = x.entity_id;
        IF app_private.legal_agreement_visible(agreement) THEN RETURN true; END IF;
      WHEN 'decision_link' THEN
        SELECT l.agreement_id INTO agreement FROM public.app_legal_decision_links l WHERE l.id = x.entity_id;
        IF app_private.legal_agreement_visible(agreement) THEN RETURN true; END IF;
      WHEN 'signed_copy' THEN
        SELECT s.agreement_id INTO agreement FROM public.app_legal_signed_copies s WHERE s.id = x.entity_id;
        IF app_private.legal_agreement_visible(agreement) THEN RETURN true; END IF;
        IF EXISTS (SELECT 1 FROM public.app_legal_signed_copies s JOIN public.app_legal_agreements a ON a.id = s.agreement_id
                    WHERE s.id = x.entity_id AND s.status = 'verified' AND a.origin_table = 'app_pm_agreements'
                      AND app_private.pm_entity_visible('agreement', a.origin_id)) THEN RETURN true; END IF;
      WHEN 'matter' THEN
        IF app_private.legal_matter_visible(x.entity_id) THEN RETURN true; END IF;
      WHEN 'obligation' THEN
        IF app_private.legal_obligation_visible(x.entity_id) THEN RETURN true; END IF;
      WHEN 'standard_terms' THEN
        IF app_private.legal_holds_key('legal.standard_terms.view') OR app_private.legal_holds_key('legal.standard_terms.approve') THEN RETURN true; END IF;
      ELSE NULL;
    END CASE;
  END LOOP;
  RETURN false;
END $$;

-- Put a file on a Legal row. Legal's own uploads become named (restricted) at once, so they
-- never open through anything else; a file someone else uploaded keeps its own label.
CREATE FUNCTION app_private.legal_attach(p_entity text, p_entity_id uuid, p_file uuid, p_kind text,
  p_sha256 text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS public.app_legal_files
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE x public.app_legal_files; me uuid := app_private.legal_actor();
BEGIN
  IF p_file IS NULL THEN RAISE EXCEPTION 'file_required: Choose a file' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO x FROM public.app_legal_files f
   WHERE f.entity = p_entity AND f.entity_id = p_entity_id AND f.file_id = p_file AND f.kind = p_kind AND f.removed_at IS NULL;
  IF x.id IS NOT NULL THEN RETURN x; END IF;
  INSERT INTO public.app_legal_files(entity, entity_id, file_id, kind, sha256, note, added_by)
  VALUES (p_entity, p_entity_id, p_file, p_kind, app_private.legal_sha(p_sha256), app_private.legal_text(p_note, 500), me)
  RETURNING * INTO x;
  IF p_kind <> 'origin' AND me IS NOT NULL THEN
    UPDATE public.files SET confidentiality = 'restricted'
     WHERE id = p_file AND uploaded_by_user_id = me AND confidentiality IS DISTINCT FROM 'restricted';
  END IF;
  RETURN x;
END $$;

-- ---------------------------------------------------------------- what other workspaces read
-- The current approved standard purchase terms, for Procurement's exemption (an order that uses
-- this exact version and is within Procurement's limit skips review). NULL while none is approved.
CREATE FUNCTION app_private.legal_standard_terms_current() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'version', t.version_no, 'sha256', t.sha256, 'approved_at', t.approved_at)
    FROM public.app_legal_standard_terms t WHERE t.status = 'approved' ORDER BY t.approved_at DESC LIMIT 1 $$;

-- For HR's own read rules (plan: "the reviewer gets access to that case only, while it is
-- open"): is the caller reviewing the Legal request made from this handoff while it is open?
-- Its assigned reviewer, or a holder of legal.clear who sees the request.
CREATE FUNCTION app_private.legal_reviews_handoff(p_handoff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_handoff IS NOT NULL AND app_private.legal_actor() IS NOT NULL AND app_private.workspace_on('legal')
     AND EXISTS (SELECT 1 FROM public.app_legal_requests r
                  WHERE r.handoff_id = p_handoff AND r.status NOT IN ('answered', 'closed', 'withdrawn')
                    AND (r.assigned_to = app_private.legal_actor()
                         OR (app_private.legal_holds_key('legal.clear') AND app_private.legal_request_visible(r.id)))) $$;

-- ---------------------------------------------------------------- files: the read rule
-- A file on a Legal row opens to whoever sees that row. Legal's files are restricted, so this rule
-- covers restricted files on purpose (unlike the Property, Procurement and Finance rules); call
-- recordings never open this way.
CREATE POLICY app_files_follow_legal ON public.files FOR SELECT TO authenticated
  USING (storage_bucket IS DISTINCT FROM 'call-recordings' AND app_private.file_legal_visible(id));

REVOKE ALL ON FUNCTION app_private.legal_set_once(), app_private.legal_signed_copy_guard(), app_private.legal_standard_terms_guard(),
  app_private.legal_file_attach_guard(), app_private.legal_actor(), app_private.legal_scope(text), app_private.legal_holds_key(text),
  app_private.legal_require(text), app_private.legal_require_on(), app_private.legal_staff(), app_private.legal_in_team(uuid),
  app_private.legal_settings(), app_private.legal_text(text, integer), app_private.legal_uuid(text), app_private.legal_date(text),
  app_private.legal_sha(text), app_private.legal_log(text, uuid, text, jsonb, text, uuid, uuid, uuid),
  app_private.legal_request_visible(uuid), app_private.legal_request_staff(uuid), app_private.legal_agreement_visible(uuid),
  app_private.legal_matter_visible(uuid), app_private.legal_obligation_visible(uuid), app_private.file_legal_visible(uuid),
  app_private.legal_attach(text, uuid, uuid, text, text, text), app_private.legal_standard_terms_current(),
  app_private.legal_reviews_handoff(uuid)
  FROM PUBLIC, anon, authenticated;
-- The file read rule runs as the signed-in person.
GRANT EXECUTE ON FUNCTION app_private.file_legal_visible(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
