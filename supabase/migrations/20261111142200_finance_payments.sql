-- Finance, exports, postings and payments (workspace build plan, tab "Finance"; docs/finance.md).
--
-- Approved bills leave for the company's accounting system as an import file whose layout is a company
-- setting (ruling): the browser builds the file from the rows these functions give and saves it through
-- the normal upload; no /api path and no outbound request. Exporting the same bills again returns the
-- same batch, and a bill goes in one batch only. The accounting system's bill number comes back typed or
-- imported, and only that makes a cost show as posted; a posting dated in the closed period is flagged,
-- never back-dated. Payments are recorded from the bank's or the accounting system's evidence: a request,
-- a second person's approval, then the evidence. Wassel never moves money; a payment never exceeds what
-- is outstanding, only posted bills are paid, and only to a verified bank account.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('finance.exports.run', 'finance', false, false, 'Make accounting export files and see the reconcile screen', 'إنشاء ملفات التصدير المحاسبي وعرض شاشة المطابقة', 10),
 ('finance.postings.record', 'finance', false, false, 'Record or import the accounting system''s bill numbers', 'تسجيل أرقام الفواتير في النظام المحاسبي أو استيرادها', 11),
 ('finance.payments.request', 'finance', false, false, 'Request payment of posted bills', 'طلب سداد الفواتير المرحّلة', 12),
 ('finance.payments.approve', 'finance', false, false, 'Approve payment requests made by someone else', 'اعتماد طلبات السداد التي قدّمها غيرك', 13),
 ('finance.payments.record', 'finance', false, false, 'Record payment evidence from the bank or the accounting system', 'تسجيل إثبات السداد من البنك أو النظام المحاسبي', 14)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
  FROM public.app_workspace_roles r
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'finance'
  JOIN public.app_permission_catalog c ON c.workspace_kind = 'finance'
 WHERE r.key = 'manager'
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, g.key, 'all'
  FROM (VALUES
    ('ap_accountant', 'finance.exports.run'), ('ap_accountant', 'finance.postings.record'), ('ap_accountant', 'finance.payments.request'),
    ('treasury_approver', 'finance.payments.approve'), ('treasury_approver', 'finance.payments.record')
  ) g(role_key, key)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'finance'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_fin_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_no bigint GENERATED ALWAYS AS IDENTITY,
  -- The bills' versions and the layout version, hashed: the same set again is the same batch.
  set_key text NOT NULL CHECK (set_key ~ '^[0-9a-f]{64}$'),
  layout_version integer NOT NULL CHECK (layout_version >= 1),
  layout jsonb NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  file_name text CHECK (char_length(file_name) <= 200),
  row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 2000),
  totals jsonb NOT NULL,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_exports_set ON public.app_fin_exports(set_key);
CREATE UNIQUE INDEX app_fin_exports_ref ON public.app_fin_exports(ref_no);

CREATE TABLE public.app_fin_export_bills (
  export_id uuid NOT NULL REFERENCES public.app_fin_exports(id),
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  version_id uuid NOT NULL REFERENCES public.app_fin_bill_versions(id),
  PRIMARY KEY (export_id, bill_id));
-- A bill goes to the accounting system in one batch only.
CREATE UNIQUE INDEX app_fin_export_bills_once ON public.app_fin_export_bills(bill_id);

-- The accounting system's bill number: one posting per bill, one bill per number.
CREATE TABLE public.app_fin_postings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  export_id uuid REFERENCES public.app_fin_exports(id),
  accounting_number text NOT NULL CHECK (char_length(accounting_number) BETWEEN 1 AND 60),
  accounting_number_norm text NOT NULL,
  posting_date date NOT NULL,
  in_closed_period boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'typed' CHECK (source IN ('typed', 'import')),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_postings_bill ON public.app_fin_postings(bill_id);
CREATE UNIQUE INDEX app_fin_postings_number ON public.app_fin_postings(accounting_number_norm);

CREATE TABLE public.app_fin_payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_no bigint GENERATED ALWAYS AS IDENTITY,
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  -- The verified account the payment goes to, as it was when requested.
  bank_id uuid NOT NULL REFERENCES public.app_party_bank(id),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'paid', 'cancelled')),
  note text CHECK (char_length(note) <= 500),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  request_key text CHECK (char_length(request_key) <= 120),
  version integer NOT NULL DEFAULT 1,
  CHECK (decided_by IS NULL OR decided_by IS DISTINCT FROM requested_by OR status = 'cancelled'));
CREATE UNIQUE INDEX app_fin_payment_requests_ref ON public.app_fin_payment_requests(ref_no);
CREATE UNIQUE INDEX app_fin_payment_requests_request ON public.app_fin_payment_requests(requested_by, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX app_fin_payment_requests_bill ON public.app_fin_payment_requests(bill_id);

CREATE TABLE public.app_fin_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.app_fin_payment_requests(id),
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL,
  reference text NOT NULL CHECK (char_length(reference) BETWEEN 3 AND 80),
  evidence_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_payments_request ON public.app_fin_payments(request_id);
CREATE INDEX app_fin_payments_bill ON public.app_fin_payments(bill_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_fin_exports', 'app_fin_export_bills', 'app_fin_postings', 'app_fin_payment_requests', 'app_fin_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_fin_exports_ref_no_seq, public.app_fin_payment_requests_ref_no_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION app_private.fin_bill_paid(p_bill uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(sum(p.amount), 0) FROM public.app_fin_payments p WHERE p.bill_id = p_bill $$;

-- What is still to pay on a bill, and what is not yet asked for (open requests count as asked).
CREATE FUNCTION app_private.fin_bill_outstanding(p_bill uuid) RETURNS numeric[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT ARRAY[v.total - app_private.fin_bill_paid(b.id),
    v.total - app_private.fin_bill_paid(b.id) - coalesce((SELECT sum(r.amount) FROM public.app_fin_payment_requests r
                                                          WHERE r.bill_id = b.id AND r.status IN ('requested', 'approved')), 0)]
    FROM public.app_fin_bills b JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id WHERE b.id = p_bill $$;

CREATE OR REPLACE FUNCTION app_private.fin_bill_figures(p_project uuid) RETURNS TABLE(cost_code_id uuid, figure text, before_vat numeric, total numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT b.cost_code_id, CASE WHEN b.status IN ('approved', 'exported') THEN 'approved_not_posted' ELSE 'posted' END, v.before_vat, v.total
    FROM public.app_fin_bills b JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id
   WHERE b.project_id = p_project AND b.status IN ('approved', 'exported', 'posted', 'part_paid', 'paid')
  UNION ALL
  SELECT b.cost_code_id, 'billed_outside_orders', v.before_vat, v.total
    FROM public.app_fin_bills b JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id
   WHERE b.project_id = p_project AND (b.source <> 'order' OR b.commitment_id IS NULL) AND b.status IN ('approved', 'exported', 'posted', 'part_paid', 'paid')
  UNION ALL
  -- Paid: payments split into their before-VAT part in the bill's own proportion.
  SELECT b.cost_code_id, 'paid', round(p.amount * v.before_vat / nullif(v.total, 0), 2), p.amount
    FROM public.app_fin_payments p JOIN public.app_fin_bills b ON b.id = p.bill_id JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id
   WHERE b.project_id = p_project $$;

CREATE FUNCTION app_private.fin_export_json(e public.app_fin_exports) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', e.id, 'ref', 'FX-' || lpad(e.ref_no::text, 5, '0'), 'layout_version', e.layout_version, 'layout', e.layout,
    'file_id', e.file_id, 'file_name', e.file_name, 'row_count', e.row_count, 'totals', e.totals,
    'created_by', app_private.person_json(e.created_by), 'created_at', e.created_at,
    'bills', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'status', b.status,
        'posted', EXISTS (SELECT 1 FROM public.app_fin_postings p WHERE p.bill_id = b.id)) ORDER BY b.ref_no)
      FROM public.app_fin_export_bills x JOIN public.app_fin_bills b ON b.id = x.bill_id WHERE x.export_id = e.id), '[]'::jsonb)) $$;

-- The rows an export file is built from: every field a layout may name, dates as YYYY-MM-DD and
-- amounts as strings; the browser picks and orders the columns and formats dates as the layout says.
CREATE FUNCTION app_private.fin_export_rows(p_bills uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'bill_id', b.id, 'reference', app_private.fin_bill_ref(b.ref_no),
      'supplier_name', coalesce(nullif(btrim(p.name_en), ''), p.name_ar), 'supplier_name_ar', p.name_ar, 'supplier_name_en', p.name_en,
      'supplier_vat', p.vat_number, 'supplier_cr', p.cr_number, 'bill_number', b.bill_number,
      'bill_date', to_char(b.bill_date, 'YYYY-MM-DD'), 'due_date', to_char(b.due_date, 'YYYY-MM-DD'),
      'project', (SELECT nullif(btrim(r.data->>'project_name'), '') FROM public.records r WHERE r.id = b.project_id),
      'cost_code', c.code, 'cost_code_name', coalesce(nullif(btrim(c.name_en), ''), c.name_ar),
      'before_vat', app_private.fin_m(v.before_vat), 'vat_rate', app_private.fin_m(v.vat_rate), 'vat', app_private.fin_m(v.vat),
      'total', app_private.fin_m(v.total), 'currency', coalesce(app_private.fin_settings()->>'currency', 'SAR'),
      'order_number', b.order_number,
      'description', coalesce(v.note, (SELECT l.description FROM public.app_fin_bill_lines l WHERE l.version_id = v.id ORDER BY l.line_no LIMIT 1)),
      'approved_by', (SELECT coalesce(nullif(btrim(u.name_en), ''), u.name_ar) FROM public.app_fin_approvals a JOIN public.users u ON u.id = a.approver_id
                       WHERE a.version_id = v.id ORDER BY a.approved_at DESC LIMIT 1),
      'approved_on', (SELECT to_char((a.approved_at AT TIME ZONE 'Asia/Riyadh')::date, 'YYYY-MM-DD') FROM public.app_fin_approvals a
                       WHERE a.version_id = v.id ORDER BY a.approved_at DESC LIMIT 1)) ORDER BY b.ref_no), '[]'::jsonb)
    FROM public.app_fin_bills b JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id
    JOIN public.app_parties p ON p.id = b.party_id JOIN public.app_fin_cost_codes c ON c.id = b.cost_code_id
   WHERE b.id = ANY (p_bills) $$;

-- The bills of an export, checked: each the caller sees, each approved (or already in this very batch).
-- Returns [set_key, existing batch id or NULL].
CREATE FUNCTION app_private.fin_export_check(p_bills uuid[]) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE n integer := coalesce(cardinality(p_bills), 0); lv integer := coalesce((app_private.fin_settings()->'export_layout'->>'version')::integer, 1);
  v_set text; existing uuid; bad text;
BEGIN
  IF n = 0 OR n > 2000 THEN RAISE EXCEPTION 'bills_required: 1 to 2000 approved bills' USING ERRCODE = 'WS422'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_bills) x) <> n THEN RAISE EXCEPTION 'bills_invalid: a bill appears twice' USING ERRCODE = 'WS422'; END IF;
  IF (SELECT count(*) FROM public.app_fin_bills b WHERE b.id = ANY (p_bills) AND app_private.fin_bill_visible(b.id)) <> n THEN
    RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404';
  END IF;
  v_set := encode(sha256(convert_to((SELECT string_agg(b.current_version_id::text, ',' ORDER BY b.current_version_id::text)
    FROM public.app_fin_bills b WHERE b.id = ANY (p_bills)) || ':' || lv, 'UTF8')), 'hex');
  SELECT e.id INTO existing FROM public.app_fin_exports e WHERE e.set_key = v_set;
  IF existing IS NOT NULL THEN RETURN ARRAY[v_set, existing::text]; END IF;
  SELECT string_agg(app_private.fin_bill_ref(b.ref_no), ', ') INTO bad FROM public.app_fin_bills b
   WHERE b.id = ANY (p_bills) AND EXISTS (SELECT 1 FROM public.app_fin_export_bills x WHERE x.bill_id = b.id);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'bill_already_exported: %', bad USING ERRCODE = 'WS422'; END IF;
  SELECT string_agg(app_private.fin_bill_ref(b.ref_no), ', ') INTO bad FROM public.app_fin_bills b WHERE b.id = ANY (p_bills) AND b.status <> 'approved';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'bill_not_approved: %', bad USING ERRCODE = 'WS422'; END IF;
  RETURN ARRAY[v_set, NULL];
END $$;

-- A payment request as screens show it; the account is masked unless the reader holds finance.payees.bank.
CREATE FUNCTION app_private.fin_request_json(r public.app_fin_payment_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'ref', 'PR-' || lpad(r.ref_no::text, 5, '0'), 'bill', app_private.fin_bill_row(b),
    'amount', app_private.fin_m(r.amount), 'status', r.status, 'note', r.note,
    'bank', (SELECT app_private.party_bank_json(k, app_private.has('finance', 'finance.payees.bank')) FROM public.app_party_bank k WHERE k.id = r.bank_id),
    'bank_still_verified', EXISTS (SELECT 1 FROM public.app_party_bank k WHERE k.id = r.bank_id AND k.status = 'verified'),
    'requested_by', app_private.person_json(r.requested_by), 'requested_at', r.requested_at,
    'decided_by', app_private.person_json(r.decided_by), 'decided_at', r.decided_at, 'decision_reason', r.decision_reason,
    'payment', (SELECT jsonb_build_object('id', p.id, 'amount', app_private.fin_m(p.amount), 'paid_on', p.paid_on, 'reference', p.reference,
        'evidence_file_id', p.evidence_file_id, 'recorded_by', app_private.person_json(p.recorded_by), 'recorded_at', p.recorded_at)
      FROM public.app_fin_payments p WHERE p.request_id = r.id),
    'legal_hold', EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id)), 'version', r.version)
    FROM public.app_fin_bills b WHERE b.id = r.bill_id $$;

-- ---------------------------------------------------------------- exports
CREATE FUNCTION public.app_fin_export_candidates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.exports.run');
  RETURN jsonb_build_object('layout', app_private.fin_settings()->'export_layout',
    'bills', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.ref_no) FROM public.app_fin_bills b
      WHERE b.status = 'approved' AND app_private.fin_bill_visible(b.id)
        AND NOT EXISTS (SELECT 1 FROM public.app_fin_export_bills x WHERE x.bill_id = b.id)), '[]'::jsonb),
    'exports', coalesce((SELECT jsonb_agg(app_private.fin_export_json(e) ORDER BY e.created_at DESC)
      FROM (SELECT * FROM public.app_fin_exports ORDER BY created_at DESC LIMIT 50) e), '[]'::jsonb),
    'can', jsonb_build_object('run', app_private.workspace_on('finance'), 'post', app_private.fin_holds('finance.postings.record')));
END $$;

-- The rows for a file of these bills in the layout in force, or the batch they already went in.
CREATE FUNCTION public.app_fin_export_prepare(p_bills uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE chk text[]; e public.app_fin_exports; rows jsonb;
BEGIN
  PERFORM app_private.fin_require('finance.exports.run');
  chk := app_private.fin_export_check(p_bills);
  IF chk[2] IS NOT NULL THEN
    SELECT * INTO e FROM public.app_fin_exports WHERE id = chk[2]::uuid;
    RETURN jsonb_build_object('existing', app_private.fin_export_json(e), 'set_key', chk[1]);
  END IF;
  rows := app_private.fin_export_rows(p_bills);
  RETURN jsonb_build_object('existing', NULL, 'set_key', chk[1], 'layout', app_private.fin_settings()->'export_layout', 'rows', rows,
    'totals', (SELECT jsonb_build_object('before_vat', app_private.fin_m(sum((r->>'before_vat')::numeric)), 'vat', app_private.fin_m(sum((r->>'vat')::numeric)),
      'total', app_private.fin_m(sum((r->>'total')::numeric))) FROM jsonb_array_elements(rows) r));
END $$;

-- Records the batch once its file is saved; the same bills again return the same batch.
CREATE FUNCTION public.app_fin_export_record(p_bills uuid[], p_layout_version integer, p_file_id uuid, p_file_name text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.exports.run'); chk text[]; e public.app_fin_exports; layout jsonb := app_private.fin_settings()->'export_layout';
  rows jsonb; b uuid;
BEGIN
  PERFORM app_private.fin_require_on();
  PERFORM pg_advisory_xact_lock(hashtextextended('app-fin-export', 0));
  chk := app_private.fin_export_check(p_bills);
  IF chk[2] IS NOT NULL THEN
    SELECT * INTO e FROM public.app_fin_exports WHERE id = chk[2]::uuid;
    RETURN app_private.fin_export_json(e) || jsonb_build_object('repeated', true);
  END IF;
  IF p_layout_version IS DISTINCT FROM coalesce((layout->>'version')::integer, 1) THEN
    RAISE EXCEPTION 'layout_changed: the export layout changed; prepare the file again' USING ERRCODE = 'WS409';
  END IF;
  IF p_file_id IS NULL THEN RAISE EXCEPTION 'export_file_required: save the file first' USING ERRCODE = 'WS422'; END IF;
  rows := app_private.fin_export_rows(p_bills);
  INSERT INTO public.app_fin_exports(set_key, layout_version, layout, file_id, file_name, row_count, totals, created_by)
  VALUES (chk[1], p_layout_version, layout, p_file_id, app_private.fin_text(p_file_name, 200), jsonb_array_length(rows),
    (SELECT jsonb_build_object('before_vat', app_private.fin_m(sum((r->>'before_vat')::numeric)), 'vat', app_private.fin_m(sum((r->>'vat')::numeric)),
      'total', app_private.fin_m(sum((r->>'total')::numeric))) FROM jsonb_array_elements(rows) r), me)
  RETURNING * INTO e;
  PERFORM app_private.fin_attach('export', e.id, p_file_id, 'export');
  FOREACH b IN ARRAY p_bills LOOP
    INSERT INTO public.app_fin_export_bills(export_id, bill_id, version_id) SELECT e.id, x.id, x.current_version_id FROM public.app_fin_bills x WHERE x.id = b;
    UPDATE public.app_fin_bills SET status = 'exported', version = version + 1, updated_by = me, updated_at = now() WHERE id = b;
  END LOOP;
  PERFORM app_private.fin_log('export', e.id, 'exported', jsonb_build_object('bills', jsonb_array_length(rows), 'totals', e.totals, 'layout_version', p_layout_version));
  RETURN app_private.fin_export_json(e) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- postings
CREATE FUNCTION app_private.fin_post(p_bill uuid, p_number text, p_date date, p_source text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); b public.app_fin_bills; p public.app_fin_postings; num text := app_private.fin_text(p_number, 60);
  norm text := upper(regexp_replace(coalesce(app_private.fin_text(p_number, 60), ''), '\s', '', 'g')); closed date := app_private.fin_date(app_private.fin_settings()->>'closed_until');
BEGIN
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill FOR UPDATE;
  IF b.id IS NULL OR NOT app_private.fin_bill_visible(b.id) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  IF num IS NULL OR norm = '' THEN RAISE EXCEPTION 'posting_number_required: the accounting system''s bill number' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO p FROM public.app_fin_postings WHERE bill_id = b.id;
  IF p.id IS NOT NULL THEN
    IF p.accounting_number_norm = norm THEN RETURN jsonb_build_object('bill_id', b.id, 'posting_id', p.id, 'repeated', true); END IF;
    RAISE EXCEPTION 'posting_exists: the bill is already posted as %', p.accounting_number USING ERRCODE = 'WS422';
  END IF;
  IF b.status NOT IN ('approved', 'exported') THEN RAISE EXCEPTION 'bill_not_approved: %', b.status USING ERRCODE = 'WS422'; END IF;
  IF p_date IS NULL OR p_date > app_private.gw_today() THEN RAISE EXCEPTION 'date_invalid: the posting date, up to today' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_fin_postings x WHERE x.accounting_number_norm = norm) THEN
    RAISE EXCEPTION 'posting_number_used: % is another bill''s number', num USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_fin_postings(bill_id, export_id, accounting_number, accounting_number_norm, posting_date, in_closed_period, source, recorded_by)
  VALUES (b.id, (SELECT x.export_id FROM public.app_fin_export_bills x WHERE x.bill_id = b.id), num, norm, p_date,
    closed IS NOT NULL AND p_date <= closed, p_source, me)
  RETURNING * INTO p;
  UPDATE public.app_fin_bills SET status = 'posted', version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
  PERFORM app_private.fin_log('bill', b.id, 'posted', jsonb_build_object('accounting_number', num, 'posting_date', p_date, 'in_closed_period', p.in_closed_period, 'source', p_source));
  PERFORM app_private.fin_bill_tell(b.id, 'posted');
  RETURN jsonb_build_object('bill_id', b.id, 'posting_id', p.id, 'in_closed_period', p.in_closed_period, 'repeated', false);
END $$;

CREATE FUNCTION public.app_fin_posting_record(p_bill uuid, p_number text, p_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM app_private.fin_require('finance.postings.record');
  PERFORM app_private.fin_require_on();
  r := app_private.fin_post(p_bill, p_number, p_date, 'typed');
  RETURN public.app_fin_bill(p_bill) || jsonb_build_object('repeated', r->'repeated', 'in_closed_period', r->'in_closed_period');
END $$;

-- The accounting system's numbers imported back: rows [{reference (FB-...), accounting_number, posting_date}].
-- Each row stands alone: one that is refused says why and the others still post.
CREATE FUNCTION public.app_fin_postings_import(p_rows jsonb, p_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.postings.record'); r jsonb; out jsonb := '[]'::jsonb; bill uuid; ref text; res jsonb; i integer := 0;
BEGIN
  PERFORM app_private.fin_require_on();
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'rows_required: 1 to 2000 rows' USING ERRCODE = 'WS422';
  END IF;
  IF p_file_id IS NOT NULL AND NOT app_private.file_attachable(p_file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    ref := upper(btrim(coalesce(r->>'reference', '')));
    bill := coalesce(app_private.fin_uuid(r->>'reference'),
      (SELECT b.id FROM public.app_fin_bills b WHERE ref ~ '^FB-?[0-9]{1,12}$' AND b.ref_no = regexp_replace(ref, '[^0-9]', '', 'g')::bigint));
    BEGIN
      IF bill IS NULL THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
      res := app_private.fin_post(bill, r->>'accounting_number', app_private.fin_date(r->>'posting_date'), 'import');
      IF p_file_id IS NOT NULL AND NOT (res->>'repeated')::boolean THEN
        PERFORM app_private.fin_attach('posting', (res->>'posting_id')::uuid, p_file_id, 'import');
      END IF;
      out := out || jsonb_build_array(jsonb_build_object('row', i, 'reference', r->>'reference', 'bill_id', bill,
        'result', CASE WHEN (res->>'repeated')::boolean THEN 'repeated' ELSE 'posted' END, 'in_closed_period', res->'in_closed_period'));
    EXCEPTION WHEN SQLSTATE 'WS404' OR SQLSTATE 'WS422' OR SQLSTATE 'WS403' THEN
      out := out || jsonb_build_array(jsonb_build_object('row', i, 'reference', r->>'reference', 'bill_id', bill, 'result', 'refused',
        'code', split_part(SQLERRM, ':', 1), 'message', SQLERRM));
    END;
  END LOOP;
  PERFORM app_private.fin_log('posting', NULL, 'imported', jsonb_build_object('rows', i,
    'posted', (SELECT count(*) FROM jsonb_array_elements(out) x WHERE x->>'result' = 'posted'), 'file_id', p_file_id));
  RETURN jsonb_build_object('rows', out);
END $$;

-- ---------------------------------------------------------------- payments
CREATE FUNCTION public.app_fin_payment_request(p_bill uuid, p_amount text, p_note text DEFAULT NULL, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.payments.request'); b public.app_fin_bills; r public.app_fin_payment_requests; a numeric := app_private.fin_money(p_amount);
  owed numeric[]; bank jsonb;
BEGIN
  PERFORM app_private.fin_require_on();
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO r FROM public.app_fin_payment_requests WHERE requested_by = me AND request_key = p_request_key;
    IF r.id IS NOT NULL THEN RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', true); END IF;
  END IF;
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill FOR UPDATE;
  IF b.id IS NULL OR NOT app_private.fin_bill_visible(b.id) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  IF b.status NOT IN ('posted', 'part_paid') THEN RAISE EXCEPTION 'bill_not_posted: only a posted bill is paid' USING ERRCODE = 'WS422'; END IF;
  IF a IS NULL OR a <= 0 THEN RAISE EXCEPTION 'amount_invalid: an amount above zero' USING ERRCODE = 'WS422'; END IF;
  owed := app_private.fin_bill_outstanding(b.id);
  IF a > owed[2] THEN RAISE EXCEPTION 'amount_over_outstanding: % can still be asked for', app_private.fin_m(owed[2]) USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id)) THEN RAISE EXCEPTION 'legal_hold_active: Legal holds this supplier' USING ERRCODE = 'WS422'; END IF;
  bank := app_private.party_verified_bank(b.party_id);
  IF bank IS NULL THEN RAISE EXCEPTION 'bank_unverified: the supplier has no verified bank account' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_fin_payment_requests(bill_id, amount, bank_id, note, requested_by, request_key)
  VALUES (b.id, a, (bank->>'id')::uuid, app_private.fin_text(p_note, 500), me, p_request_key)
  RETURNING * INTO r;
  PERFORM app_private.fin_log('payment_request', r.id, 'requested', jsonb_build_object('bill_id', b.id, 'amount', app_private.fin_m(a)));
  RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', false);
END $$;

-- A second person approves (to the same verified account) or rejects with a reason.
CREATE FUNCTION public.app_fin_payment_decide(p_request uuid, p_decision text, p_reason text DEFAULT NULL, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.payments.approve'); r public.app_fin_payment_requests; b public.app_fin_bills; why text := app_private.fin_text(p_reason, 500);
BEGIN
  PERFORM app_private.fin_require_on();
  IF p_decision NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'decision_invalid: approve or reject' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_fin_payment_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.fin_bill_visible(r.bill_id) THEN RAISE EXCEPTION 'not_found: payment request' USING ERRCODE = 'WS404'; END IF;
  IF r.decided_by = me AND r.status = (CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END) THEN
    RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', true);
  END IF;
  IF r.status <> 'requested' THEN RAISE EXCEPTION 'request_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN RAISE EXCEPTION 'stale_version: %', r.version USING ERRCODE = 'WS409'; END IF;
  IF r.requested_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than the person who asked approves the payment' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO b FROM public.app_fin_bills WHERE id = r.bill_id;
  IF p_decision = 'approve' THEN
    IF NOT EXISTS (SELECT 1 FROM public.app_party_bank k WHERE k.id = r.bank_id AND k.status = 'verified') THEN
      RAISE EXCEPTION 'bank_changed: the account is no longer verified; ask again' USING ERRCODE = 'WS422';
    END IF;
    IF EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id)) THEN RAISE EXCEPTION 'legal_hold_active: Legal holds this supplier' USING ERRCODE = 'WS422'; END IF;
  ELSIF why IS NULL OR char_length(why) < 3 THEN
    RAISE EXCEPTION 'reason_required: Say why the payment is rejected' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_fin_payment_requests SET status = CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
    decided_by = me, decided_at = now(), decision_reason = why, version = version + 1 WHERE id = r.id RETURNING * INTO r;
  PERFORM app_private.fin_log('payment_request', r.id, r.status, jsonb_build_object('bill_id', r.bill_id, 'amount', app_private.fin_m(r.amount)), why);
  RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', false);
END $$;

-- The evidence that the approved payment left: the date, the bank's or accounting system's reference and,
-- optionally, its file.
CREATE FUNCTION public.app_fin_payment_record(p_request uuid, p_paid_on date, p_reference text, p_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.payments.record'); r public.app_fin_payment_requests; b public.app_fin_bills; p public.app_fin_payments;
  ref text := app_private.fin_text(p_reference, 80); owed numeric[];
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO r FROM public.app_fin_payment_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.fin_bill_visible(r.bill_id) THEN RAISE EXCEPTION 'not_found: payment request' USING ERRCODE = 'WS404'; END IF;
  IF r.status = 'paid' THEN RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', true); END IF;
  IF r.status <> 'approved' THEN RAISE EXCEPTION 'request_not_approved: %', r.status USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO b FROM public.app_fin_bills WHERE id = r.bill_id FOR UPDATE;
  IF p_paid_on IS NULL OR p_paid_on > app_private.gw_today() OR p_paid_on < b.bill_date THEN
    RAISE EXCEPTION 'date_invalid: the payment date, between the bill date and today' USING ERRCODE = 'WS422';
  END IF;
  IF ref IS NULL OR char_length(ref) < 3 THEN RAISE EXCEPTION 'reference_required: the bank''s or the accounting system''s reference' USING ERRCODE = 'WS422'; END IF;
  owed := app_private.fin_bill_outstanding(b.id);
  IF r.amount > owed[1] THEN RAISE EXCEPTION 'amount_over_outstanding: % is outstanding', app_private.fin_m(owed[1]) USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_fin_payments(request_id, bill_id, amount, paid_on, reference, evidence_file_id, recorded_by)
  VALUES (r.id, b.id, r.amount, p_paid_on, ref, p_file_id, me) RETURNING * INTO p;
  PERFORM app_private.fin_attach('payment', p.id, p_file_id, 'evidence');
  UPDATE public.app_fin_payment_requests SET status = 'paid', version = version + 1 WHERE id = r.id RETURNING * INTO r;
  UPDATE public.app_fin_bills SET status = CASE WHEN (app_private.fin_bill_outstanding(b.id))[1] <= 0 THEN 'paid' ELSE 'part_paid' END,
    version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
  PERFORM app_private.fin_log('payment', p.id, 'recorded', jsonb_build_object('bill_id', b.id, 'amount', app_private.fin_m(p.amount),
    'paid_on', p_paid_on, 'reference', ref, 'outstanding', app_private.fin_m((app_private.fin_bill_outstanding(b.id))[1])));
  PERFORM app_private.fin_bill_tell(b.id, 'paid');
  RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_fin_payment_cancel(p_request uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.payments.request', 'finance.payments.approve'); r public.app_fin_payment_requests;
  why text := app_private.fin_text(p_reason, 500);
BEGIN
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: Say why the request is cancelled' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_fin_payment_requests WHERE id = p_request FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.fin_bill_visible(r.bill_id) THEN RAISE EXCEPTION 'not_found: payment request' USING ERRCODE = 'WS404'; END IF;
  IF r.status = 'cancelled' THEN RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', true); END IF;
  IF r.status NOT IN ('requested', 'approved') THEN RAISE EXCEPTION 'request_closed: %', r.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_fin_payment_requests SET status = 'cancelled', decision_reason = why, version = version + 1 WHERE id = r.id RETURNING * INTO r;
  PERFORM app_private.fin_log('payment_request', r.id, 'cancelled', jsonb_build_object('bill_id', r.bill_id), why);
  RETURN app_private.fin_request_json(r) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_fin_payments(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); statuses text[];
BEGIN
  PERFORM app_private.fin_require('finance.payments.request', 'finance.payments.approve', 'finance.payments.record');
  statuses := CASE WHEN jsonb_typeof(f->'status') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(f->'status')) END;
  RETURN jsonb_build_object(
    'requests', coalesce((SELECT jsonb_agg(app_private.fin_request_json(r) ORDER BY r.requested_at DESC) FROM (
      SELECT r.* FROM public.app_fin_payment_requests r WHERE app_private.fin_bill_visible(r.bill_id) AND (statuses IS NULL OR r.status = ANY (statuses))
       ORDER BY r.requested_at DESC LIMIT 300) r), '[]'::jsonb),
    'payable', CASE WHEN app_private.fin_holds('finance.payments.request') THEN coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b)
        || jsonb_build_object('outstanding', app_private.fin_m((app_private.fin_bill_outstanding(b.id))[1]),
             'askable', app_private.fin_m((app_private.fin_bill_outstanding(b.id))[2]),
             'has_verified_bank', app_private.party_verified_bank(b.party_id) IS NOT NULL,
             'legal_hold', EXISTS (SELECT 1 FROM app_private.fin_legal_holds(b.party_id))) ORDER BY b.due_date NULLS LAST, b.ref_no)
      FROM public.app_fin_bills b WHERE b.status IN ('posted', 'part_paid') AND app_private.fin_bill_visible(b.id)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'can', jsonb_build_object('request', app_private.fin_holds('finance.payments.request'), 'approve', app_private.fin_holds('finance.payments.approve'),
      'record', app_private.fin_holds('finance.payments.record'), 'on', app_private.workspace_on('finance'), 'me', app_private.app_user_id()));
END $$;

-- ---------------------------------------------------------------- reconcile and today
CREATE FUNCTION public.app_fin_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE closed date := app_private.fin_date(app_private.fin_settings()->>'closed_until');
BEGIN
  PERFORM app_private.fin_require('finance.exports.run', 'finance.postings.record');
  RETURN jsonb_build_object('closed_until', closed,
    'approved_not_exported', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.ref_no) FROM public.app_fin_bills b
      WHERE b.status = 'approved' AND app_private.fin_bill_visible(b.id)), '[]'::jsonb),
    'exported_not_posted', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) || jsonb_build_object('export', 'FX-' || lpad(e.ref_no::text, 5, '0'),
        'exported_at', e.created_at, 'days', (app_private.gw_today() - (e.created_at AT TIME ZONE 'Asia/Riyadh')::date)) ORDER BY e.created_at, b.ref_no)
      FROM public.app_fin_bills b JOIN public.app_fin_export_bills x ON x.bill_id = b.id JOIN public.app_fin_exports e ON e.id = x.export_id
      WHERE b.status = 'exported' AND app_private.fin_bill_visible(b.id)), '[]'::jsonb),
    'posted_not_paid', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) || jsonb_build_object('outstanding', app_private.fin_m((app_private.fin_bill_outstanding(b.id))[1]),
        'accounting_number', p.accounting_number, 'posting_date', p.posting_date) ORDER BY b.due_date NULLS LAST, b.ref_no)
      FROM public.app_fin_bills b JOIN public.app_fin_postings p ON p.bill_id = b.id
      WHERE b.status IN ('posted', 'part_paid') AND app_private.fin_bill_visible(b.id)), '[]'::jsonb),
    'closed_period_postings', coalesce((SELECT jsonb_agg(jsonb_build_object('bill', app_private.fin_bill_row(b), 'accounting_number', p.accounting_number,
        'posting_date', p.posting_date, 'recorded_at', p.recorded_at, 'recorded_by', app_private.person_json(p.recorded_by)) ORDER BY p.posting_date)
      FROM public.app_fin_postings p JOIN public.app_fin_bills b ON b.id = p.bill_id
      WHERE p.in_closed_period AND app_private.fin_bill_visible(b.id)), '[]'::jsonb),
    'payments_without_evidence', coalesce((SELECT jsonb_agg(jsonb_build_object('payment_id', p.id, 'bill', app_private.fin_bill_row(b), 'amount', app_private.fin_m(p.amount),
        'paid_on', p.paid_on, 'reference', p.reference) ORDER BY p.paid_on)
      FROM public.app_fin_payments p JOIN public.app_fin_bills b ON b.id = p.bill_id
      WHERE p.evidence_file_id IS NULL AND app_private.fin_bill_visible(b.id)), '[]'::jsonb),
    'deliveries_not_billed', coalesce((SELECT jsonb_agg(jsonb_build_object('handoff_id', h.id, 'order_number', h.payload->>'order_number',
        'order_id', h.payload->>'order_id', 'opened_at', h.opened_at) ORDER BY h.opened_at)
      FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_receipt']) r ON r.type = h.type
      WHERE h.type = 'proc_receipt' AND h.status IN ('open', 'accepted')
        AND NOT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.order_id = app_private.fin_uuid(h.payload->>'order_id') AND b.status <> 'cancelled')
        AND app_private.fin_receives(h, r)), '[]'::jsonb),
    'can', jsonb_build_object('export', app_private.fin_holds('finance.exports.run'), 'post', app_private.fin_holds('finance.postings.record')));
END $$;

-- What needs a person now, in the caller's keys and scope (own: bills they registered).
CREATE FUNCTION public.app_fin_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.today.view'); out jsonb; today date := app_private.gw_today();
  sees_all boolean := app_private.fin_scope('finance.today.view') = 'all';
BEGIN
  out := jsonb_build_object('as_of', now(), 'enabled', app_private.workspace_on('finance'), 'scope', app_private.fin_scope('finance.today.view'));
  IF app_private.fin_holds('finance.reservations.decide') THEN
    out := out || jsonb_build_object(
      'funding_waiting', (SELECT count(*) FROM public.app_handoffs h WHERE h.type = 'proc_funding' AND h.status IN ('open', 'accepted')),
      'funding_held', (SELECT count(*) FROM public.app_fin_reservations r JOIN public.app_handoffs h ON h.id = r.handoff_id
                        WHERE r.status = 'held' AND h.status = 'answered'),
      'orders_to_commit', (SELECT count(*) FROM public.app_handoffs h WHERE h.type = 'proc_order_issued' AND h.status IN ('open', 'accepted')));
  END IF;
  IF app_private.fin_holds('finance.budgets.approve') THEN
    out := out || jsonb_build_object('budgets_to_approve', coalesce((SELECT jsonb_agg(jsonb_build_object('version_id', v.id, 'version_no', v.version_no,
        'project', app_private.fin_project_json(b.project_id), 'prepared_by', app_private.person_json(v.prepared_by)))
      FROM public.app_fin_budget_versions v JOIN public.app_fin_budgets b ON b.id = v.budget_id
      WHERE v.status = 'draft' AND v.prepared_by IS DISTINCT FROM me), '[]'::jsonb));
  END IF;
  IF app_private.fin_holds('finance.bills.view') THEN
    out := out || jsonb_build_object(
      'deliveries_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['proc_receipt']) r ON r.type = h.type
                              WHERE h.type = 'proc_receipt' AND h.status = 'open'
                              AND app_private.fin_receives(h, r)),
      'repairs_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['pm_repair_cost']) r ON r.type = h.type
                           WHERE h.type = 'pm_repair_cost' AND h.status IN ('open', 'accepted')
                           AND NOT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.repair_handoff_id = h.id AND b.status <> 'cancelled')
                           AND app_private.fin_receives(h, r)),
      'legal_holds_waiting', (SELECT count(*) FROM public.app_handoffs h JOIN app_private.fin_reach_of(ARRAY['legal_hold']) r ON r.type = h.type
                               WHERE h.type = 'legal_hold' AND h.status IN ('open', 'accepted')
                               AND app_private.fin_receives(h, r)),
      'bills_on_hold', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.registered_at) FROM (SELECT * FROM public.app_fin_bills b
          WHERE b.status = 'on_hold' AND (sees_all OR b.registered_by = me) AND app_private.fin_bill_visible(b.id) ORDER BY b.registered_at LIMIT 20) b), '[]'::jsonb),
      'bills_overdue', (SELECT count(*) FROM public.app_fin_bills b WHERE b.due_date < today AND b.status NOT IN ('paid', 'cancelled')
                         AND (sees_all OR b.registered_by = me) AND app_private.fin_bill_visible(b.id)));
  END IF;
  IF app_private.fin_holds('finance.bills.approve') THEN
    out := out || jsonb_build_object('bills_to_approve', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.registered_at) FROM (
        SELECT * FROM public.app_fin_bills b WHERE b.status = 'ready' AND b.registered_by IS DISTINCT FROM me
           AND NOT EXISTS (SELECT 1 FROM public.app_fin_bill_versions v WHERE v.bill_id = b.id AND v.created_by = me)
           AND app_private.fin_bill_visible(b.id) ORDER BY b.registered_at LIMIT 20) b), '[]'::jsonb),
      'limit', app_private.fin_approval_limit());
  END IF;
  IF app_private.fin_holds('finance.exports.run') THEN
    out := out || jsonb_build_object('approved_not_exported', (SELECT count(*) FROM public.app_fin_bills b WHERE b.status = 'approved'));
  END IF;
  IF app_private.fin_holds('finance.postings.record') THEN
    out := out || jsonb_build_object('exported_not_posted', (SELECT count(*) FROM public.app_fin_bills b WHERE b.status = 'exported'));
  END IF;
  IF app_private.fin_holds('finance.payments.approve') THEN
    out := out || jsonb_build_object('payments_to_approve', (SELECT count(*) FROM public.app_fin_payment_requests r
      WHERE r.status = 'requested' AND r.requested_by IS DISTINCT FROM me));
  END IF;
  IF app_private.fin_holds('finance.payments.record') THEN
    out := out || jsonb_build_object('payments_to_record', (SELECT count(*) FROM public.app_fin_payment_requests r WHERE r.status = 'approved'));
  END IF;
  IF app_private.fin_holds('finance.payments.request') THEN
    out := out || jsonb_build_object('bills_to_pay', (SELECT count(*) FROM public.app_fin_bills b WHERE b.status IN ('posted', 'part_paid')
      AND (app_private.fin_bill_outstanding(b.id))[2] > 0));
  END IF;
  RETURN out;
END $$;

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.fin_bill_paid(uuid), app_private.fin_bill_outstanding(uuid), app_private.fin_bill_figures(uuid),
  app_private.fin_export_json(public.app_fin_exports), app_private.fin_export_rows(uuid[]), app_private.fin_export_check(uuid[]),
  app_private.fin_request_json(public.app_fin_payment_requests), app_private.fin_post(uuid, text, date, text)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.app_fin_export_candidates(), public.app_fin_export_prepare(uuid[]), public.app_fin_export_record(uuid[], integer, uuid, text),
  public.app_fin_posting_record(uuid, text, date), public.app_fin_postings_import(jsonb, uuid), public.app_fin_payment_request(uuid, text, text, text),
  public.app_fin_payment_decide(uuid, text, text, integer), public.app_fin_payment_record(uuid, date, text, uuid), public.app_fin_payment_cancel(uuid, text),
  public.app_fin_payments(jsonb), public.app_fin_reconcile(), public.app_fin_today() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_fin_export_candidates(), public.app_fin_export_prepare(uuid[]), public.app_fin_export_record(uuid[], integer, uuid, text),
  public.app_fin_posting_record(uuid, text, date), public.app_fin_postings_import(jsonb, uuid), public.app_fin_payment_request(uuid, text, text, text),
  public.app_fin_payment_decide(uuid, text, text, integer), public.app_fin_payment_record(uuid, date, text, uuid), public.app_fin_payment_cancel(uuid, text),
  public.app_fin_payments(jsonb), public.app_fin_reconcile(), public.app_fin_today() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
