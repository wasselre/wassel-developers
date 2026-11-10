-- Finance, supplier bills (workspace build plan, tab "Finance"; docs/finance.md).
--
-- The AP accountant registers each supplier bill as received, with its file. A bill is one per
-- supplier and normalised bill number; a corrected bill is a new version of it. Finance matches it:
--
-- * against an issued order (the proc_order_issued payload's lines and prices) and the deliveries
--   Procurement accepted (proc_receipt handoffs): more billed than accepted is a quantity hold, a
--   higher unit price than ordered a price hold;
-- * against a company-paid repair's approved cost (pm_repair_cost): more than approved is a price hold;
-- * a bill with no order while Procurement runs holds as no-order until someone says why;
-- * a bill like another (same supplier, total and date) holds as a possible duplicate;
-- * a Legal hold on the supplier (legal_hold) blocks approval until Legal lifts it.
--
-- Approval waits until every hold is resolved, is given within the approver's limit, and never by
-- whoever registered or corrected the bill. finance.bills.view is the receiving key of pm_repair_cost,
-- proc_receipt and legal_hold, added here with the functions that answer all three.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- keys
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('finance.bills.view', 'finance', true, false, 'See supplier bills (own: the ones you registered), deliveries, repairs and legal holds sent to Finance',
  'عرض فواتير الموردين (الخاص: ما سجّلته أنت) والاستلامات والصيانة والإيقافات القانونية المحالة إلى المالية', 6),
 ('finance.bills.register', 'finance', false, false, 'Register and correct supplier bills', 'تسجيل فواتير الموردين وتصحيحها', 7),
 ('finance.bills.resolve', 'finance', false, false, 'Resolve price, no-order and duplicate holds with a reason', 'معالجة إيقافات السعر وعدم وجود أمر شراء والتكرار مع ذكر السبب', 8),
 ('finance.bills.approve', 'finance', false, false, 'Approve bills within the approval limit, never one you registered or corrected', 'اعتماد الفواتير ضمن حد الاعتماد، دون فاتورة سجّلتها أو صحّحتها', 9)
ON CONFLICT (key) DO NOTHING;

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
    ('finance_controller', 'finance.bills.view', 'all'), ('finance_controller', 'finance.bills.approve', 'all'),
    ('ap_accountant', 'finance.bills.view', 'all'), ('ap_accountant', 'finance.bills.register', 'all'), ('ap_accountant', 'finance.bills.resolve', 'all'),
    ('treasury_approver', 'finance.bills.view', 'all')
  ) g(role_key, key, scope)
  JOIN public.app_workspace_roles r ON r.key = g.role_key
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'finance'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_fin_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Finance's own reference (FB-<n>), the key the accounting system's import file carries back.
  ref_no bigint GENERATED ALWAYS AS IDENTITY,
  party_id uuid NOT NULL REFERENCES public.app_parties(id),
  bill_number text NOT NULL CHECK (char_length(bill_number) BETWEEN 1 AND 60),
  bill_number_norm text NOT NULL CHECK (char_length(bill_number_norm) BETWEEN 1 AND 60),
  bill_date date NOT NULL,
  due_date date,
  project_id uuid REFERENCES public.records(id) ON DELETE RESTRICT,
  cost_code_id uuid NOT NULL REFERENCES public.app_fin_cost_codes(id),
  source text NOT NULL CHECK (source IN ('order', 'repair', 'manual', 'other')),
  order_id uuid,
  order_number text CHECK (char_length(order_number) <= 60),
  commitment_id uuid REFERENCES public.app_fin_commitments(id),
  repair_handoff_id uuid REFERENCES public.app_handoffs(id),
  -- Registered while Procurement was off, against uploaded order and receipt files.
  manual boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'registered'
    CHECK (status IN ('registered', 'on_hold', 'ready', 'approved', 'exported', 'posted', 'part_paid', 'paid', 'cancelled')),
  current_version_id uuid,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  request_key text CHECK (char_length(request_key) <= 120),
  registered_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (due_date IS NULL OR due_date >= bill_date),
  -- commitment_id is empty only for an order whose issue was settled by evidence while Finance was off.
  CHECK (source <> 'order' OR order_id IS NOT NULL),
  CHECK (source <> 'repair' OR repair_handoff_id IS NOT NULL),
  CHECK (manual = (source = 'manual')));
CREATE UNIQUE INDEX app_fin_bills_ref ON public.app_fin_bills(ref_no);
-- One per supplier and normalised bill number (a cancelled registration frees its number).
CREATE UNIQUE INDEX app_fin_bills_number ON public.app_fin_bills(party_id, bill_number_norm) WHERE status <> 'cancelled';
CREATE UNIQUE INDEX app_fin_bills_repair ON public.app_fin_bills(repair_handoff_id) WHERE repair_handoff_id IS NOT NULL AND status <> 'cancelled';
CREATE UNIQUE INDEX app_fin_bills_request ON public.app_fin_bills(registered_by, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX app_fin_bills_order ON public.app_fin_bills(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX app_fin_bills_status ON public.app_fin_bills(status);

CREATE TABLE public.app_fin_bill_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  version_no integer NOT NULL CHECK (version_no >= 1),
  before_vat numeric(14,2) NOT NULL CHECK (before_vat >= 0),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  total numeric(14,2) NOT NULL CHECK (total = before_vat + vat),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE RESTRICT,
  note text CHECK (char_length(note) <= 1000),
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'replaced')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_bill_versions_no ON public.app_fin_bill_versions(bill_id, version_no);
CREATE UNIQUE INDEX app_fin_bill_versions_current ON public.app_fin_bill_versions(bill_id) WHERE status = 'current';

CREATE TABLE public.app_fin_bill_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.app_fin_bill_versions(id) ON DELETE CASCADE,
  line_no integer NOT NULL CHECK (line_no >= 1),
  order_line_id text CHECK (char_length(order_line_id) <= 80),
  description text CHECK (char_length(description) <= 300),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  unit text CHECK (char_length(unit) <= 30),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0));
CREATE UNIQUE INDEX app_fin_bill_lines_no ON public.app_fin_bill_lines(version_id, line_no);

-- What stops a bill's approval, each with an owner: Finance resolves price, no-order and duplicate
-- holds with a reason; a quantity hold clears only by a corrected bill or a further delivery; a legal
-- hold only when Legal lifts it.
CREATE TABLE public.app_fin_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  version_id uuid NOT NULL REFERENCES public.app_fin_bill_versions(id),
  kind text NOT NULL CHECK (kind IN ('quantity', 'price', 'no_order', 'duplicate', 'legal')),
  line_key text NOT NULL DEFAULT '' CHECK (char_length(line_key) <= 80),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  owner_kind text NOT NULL CHECK (owner_kind IN ('finance', 'procurement', 'property', 'legal')),
  owner_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'void')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution text CHECK (char_length(resolution) <= 1000),
  -- Cleared by matching itself (more delivered, a lift), not by a person.
  auto_resolved boolean NOT NULL DEFAULT false);
CREATE UNIQUE INDEX app_fin_holds_once ON public.app_fin_holds(version_id, kind, line_key);
CREATE INDEX app_fin_holds_bill ON public.app_fin_holds(bill_id) WHERE status = 'open';

CREATE TABLE public.app_fin_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.app_fin_bills(id),
  version_id uuid NOT NULL REFERENCES public.app_fin_bill_versions(id),
  approver_id uuid NOT NULL REFERENCES public.users(id),
  total numeric(14,2) NOT NULL,
  -- The limit that allowed it: an amount, or NULL for no limit (with the roles it came from).
  limit_amount numeric(14,2),
  limit_roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  approved_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_fin_approvals_version ON public.app_fin_approvals(version_id);

ALTER TABLE public.app_fin_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_fin_bill_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_fin_bill_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_fin_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_fin_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_fin_bills, public.app_fin_bill_versions, public.app_fin_bill_lines, public.app_fin_holds, public.app_fin_approvals
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_fin_bills, public.app_fin_bill_versions, public.app_fin_bill_lines, public.app_fin_holds, public.app_fin_approvals TO service_role;
REVOKE ALL ON SEQUENCE public.app_fin_bills_ref_no_seq FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- helpers
-- A bill number as a supplier might write it twice: case, spaces and punctuation, Arabic digits and
-- leading zeros ignored ("INV-0012" and "inv 12" are the same bill).
CREATE FUNCTION app_private.fin_bill_number_norm(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(regexp_replace(regexp_replace(upper(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')),
    '[^A-Z0-9؀-ۿ]', '', 'g'), '(^|[^0-9])0+([0-9])', '\1\2', 'g'), '') $$;

CREATE FUNCTION app_private.fin_bill_ref(p_ref bigint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 'FB-' || lpad(p_ref::text, 6, '0') $$;

-- Does the caller see this bill? "own" follows who registered it.
CREATE FUNCTION app_private.fin_bill_visible(p_bill uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_fin_bills b WHERE b.id = p_bill AND app_private.sees('finance', 'finance.bills.view', b.registered_by)) $$;

-- The deliveries Procurement accepted for an order: the latest live version of each receipt.
CREATE FUNCTION app_private.fin_order_receipts(p_order uuid) RETURNS SETOF public.app_handoffs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT ON (h.source_id) h.* FROM public.app_handoffs h
   WHERE h.type = 'proc_receipt' AND h.payload->>'order_id' = p_order::text AND h.status NOT IN ('withdrawn', 'refused')
   ORDER BY h.source_id, h.source_version DESC $$;

-- An order's lines and prices: Finance's commitment of its latest version, or, for an order whose issue
-- was settled by evidence while Finance was off, the latest live proc_order_issued handoff's lines,
-- whatever its answer mode (receipts carry no prices).
CREATE FUNCTION app_private.fin_order_lines(p_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT x.lines FROM public.app_fin_commitments x WHERE x.order_id = p_order AND x.status = 'open' ORDER BY x.order_version DESC LIMIT 1),
    (SELECT h.payload->'lines' FROM public.app_handoffs h WHERE h.type = 'proc_order_issued' AND h.payload->>'order_id' = p_order::text
        AND h.status NOT IN ('withdrawn', 'refused') AND jsonb_typeof(h.payload->'lines') = 'array' ORDER BY h.source_version DESC LIMIT 1),
    '[]'::jsonb) $$;

-- Accepted quantity per order line, over every live receipt of the order.
CREATE FUNCTION app_private.fin_accepted_qty(p_order uuid, p_line text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(sum(app_private.fin_num(l->>'accepted_qty')), 0)
    FROM app_private.fin_order_receipts(p_order) h, jsonb_array_elements(CASE WHEN jsonb_typeof(h.payload->'lines') = 'array' THEN h.payload->'lines' ELSE '[]'::jsonb END) l
   WHERE l->>'order_line_id' = p_line AND h.status <> 'superseded' $$;

-- Legal holds in force on a party: of each Legal source, its latest live version, while it says "on".
CREATE FUNCTION app_private.fin_legal_holds(p_party uuid) RETURNS SETOF public.app_handoffs
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.* FROM (SELECT DISTINCT ON (h.source_id) h.* FROM public.app_handoffs h
                    WHERE h.type = 'legal_hold' AND h.status NOT IN ('withdrawn', 'refused')
                    ORDER BY h.source_id, h.source_version DESC) x
   WHERE x.payload->>'state' = 'on' AND x.payload->>'party_id' = p_party::text $$;

-- The approval limit of the caller: NULL means no limit (a system owner, or a role holding the
-- approve key with no limit set); otherwise the highest limit among their roles that approve.
CREATE FUNCTION app_private.fin_approval_limit() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); lims jsonb := app_private.fin_settings()->'approval_limits'; roles jsonb; unlimited boolean;
BEGIN
  IF app_private.is_system_owner() THEN RETURN jsonb_build_object('limit', NULL, 'roles', '["system_owner"]'::jsonb); END IF;
  SELECT coalesce(jsonb_agg(r.key ORDER BY r.key), '[]'::jsonb), bool_or(coalesce(lims->>r.key, '') = '')
    INTO roles, unlimited
    FROM public.app_workspace_roles r
   WHERE r.id IN (SELECT app_private.user_role_ids(app_private.fin_ws(), me))
     AND EXISTS (SELECT 1 FROM public.app_workspace_role_permissions rp WHERE rp.role_id = r.id AND rp.permission_key = 'finance.bills.approve');
  IF jsonb_array_length(roles) = 0 THEN RETURN jsonb_build_object('limit', '0.00', 'roles', roles); END IF;
  IF unlimited THEN RETURN jsonb_build_object('limit', NULL, 'roles', roles); END IF;
  RETURN jsonb_build_object('limit', (SELECT app_private.fin_m(max((lims->>x)::numeric)) FROM jsonb_array_elements_text(roles) x), 'roles', roles);
END $$;

-- Answers a handoff as a side effect of a Finance step. Finance's own record is the truth: when the
-- person acting may not answer it (they sent it, or hold no receiving key), the step still happens and
-- the skipped answer is logged; the next colleague's step brings the handoff up to date.
CREATE OR REPLACE FUNCTION app_private.fin_answer(p_id uuid, p_outcome text, p_answer jsonb, p_table text DEFAULT NULL, p_target uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs;
BEGIN
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_id;
  IF h.id IS NULL OR h.status IN ('refused', 'withdrawn', 'superseded') OR (h.status = 'answered' AND h.answered_mode = 'manual') THEN RETURN; END IF;
  BEGIN
    PERFORM app_private.handoff_answer(p_id, p_outcome, p_answer, p_table, p_target);
  EXCEPTION WHEN SQLSTATE 'WS403' OR SQLSTATE 'WS409' THEN
    PERFORM app_private.fin_log('handoff', p_id, 'answer_skipped', jsonb_build_object('outcome', p_outcome, 'why', split_part(SQLERRM, ':', 1)));
  END;
END $$;

-- What a bill's current version says, per line, against its order: ordered, accepted, billed here
-- and on other bills.
CREATE FUNCTION app_private.fin_bill_order_lines(p_bill uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH b AS (SELECT * FROM public.app_fin_bills WHERE id = p_bill),
  ol AS (SELECT l FROM b, jsonb_array_elements(app_private.fin_order_lines(b.order_id)) l)
  SELECT coalesce(jsonb_agg(jsonb_build_object('order_line_id', ol.l->>'line_id', 'description', ol.l->>'description', 'unit', ol.l->>'unit',
      'ordered_qty', ol.l->>'qty', 'order_unit_price', ol.l->>'unit_price',
      'accepted_qty', app_private.fin_accepted_qty(b.order_id, ol.l->>'line_id'),
      'billed_qty', (SELECT coalesce(sum(bl.qty), 0) FROM public.app_fin_bill_lines bl WHERE bl.version_id = b.current_version_id AND bl.order_line_id = ol.l->>'line_id'),
      'billed_unit_price', (SELECT app_private.fin_m(max(bl.unit_price)) FROM public.app_fin_bill_lines bl WHERE bl.version_id = b.current_version_id AND bl.order_line_id = ol.l->>'line_id'),
      'billed_elsewhere', (SELECT coalesce(sum(bl.qty), 0) FROM public.app_fin_bills ob JOIN public.app_fin_bill_lines bl ON bl.version_id = ob.current_version_id
                            WHERE ob.order_id = b.order_id AND ob.id <> b.id AND ob.status <> 'cancelled' AND bl.order_line_id = ol.l->>'line_id'))
      ORDER BY ol.l->>'line_id'), '[]'::jsonb)
    FROM b, ol $$;

-- Matching: works out the holds the bill's current version needs, opens the missing ones, clears the
-- ones no longer needed (unless a person resolved them for this version) and sets the bill's status.
-- Returns the number of open holds.
CREATE FUNCTION app_private.fin_match(p_bill uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_fin_bills; v public.app_fin_bill_versions; rh public.app_handoffs; me uuid := app_private.app_user_id();
  needed jsonb := '[]'::jsonb; n jsonb; ol jsonb; tol numeric := coalesce(app_private.fin_money(app_private.fin_settings()->>'price_tolerance'), 0);
  billed numeric; accepted numeric; elsewhere numeric; price numeric; approved numeric[]; lh public.app_handoffs; dup jsonb; open_count integer;
BEGIN
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill FOR UPDATE;
  IF b.id IS NULL OR b.status NOT IN ('registered', 'on_hold', 'ready') THEN
    RETURN (SELECT count(*)::integer FROM public.app_fin_holds h WHERE h.bill_id = p_bill AND h.status = 'open');
  END IF;
  SELECT * INTO v FROM public.app_fin_bill_versions WHERE id = b.current_version_id;

  IF b.source = 'order' THEN
    FOR ol IN SELECT * FROM jsonb_array_elements(app_private.fin_order_lines(b.order_id)) LOOP
      SELECT coalesce(sum(l.qty), 0), max(l.unit_price) INTO billed, price
        FROM public.app_fin_bill_lines l WHERE l.version_id = v.id AND l.order_line_id = ol->>'line_id';
      IF billed = 0 THEN CONTINUE; END IF;
      accepted := app_private.fin_accepted_qty(b.order_id, ol->>'line_id');
      SELECT coalesce(sum(l.qty), 0) INTO elsewhere
        FROM public.app_fin_bills ob JOIN public.app_fin_bill_lines l ON l.version_id = ob.current_version_id
       WHERE ob.order_id = b.order_id AND ob.id <> b.id AND ob.status <> 'cancelled' AND l.order_line_id = ol->>'line_id';
      IF billed + elsewhere > accepted THEN
        needed := needed || jsonb_build_array(jsonb_build_object('kind', 'quantity', 'line_key', ol->>'line_id', 'owner_kind', 'procurement',
          'details', jsonb_build_object('order_line_id', ol->>'line_id', 'description', ol->>'description', 'ordered', ol->>'qty',
            'accepted', accepted, 'billed', billed, 'billed_elsewhere', elsewhere, 'difference', billed + elsewhere - accepted)));
      END IF;
      IF price > coalesce(app_private.fin_money(ol->>'unit_price'), 0) + tol THEN
        needed := needed || jsonb_build_array(jsonb_build_object('kind', 'price', 'line_key', ol->>'line_id', 'owner_kind', 'finance',
          'details', jsonb_build_object('order_line_id', ol->>'line_id', 'description', ol->>'description',
            'order_unit_price', ol->>'unit_price', 'billed_unit_price', app_private.fin_m(price))));
      END IF;
    END LOOP;
  ELSIF b.source = 'repair' THEN
    SELECT * INTO rh FROM public.app_handoffs WHERE id = b.repair_handoff_id;
    approved := app_private.fin_amount_parts(rh.payload->'amount');
    IF approved IS NULL OR v.total > approved[4] + tol THEN
      needed := needed || jsonb_build_array(jsonb_build_object('kind', 'price', 'line_key', '', 'owner_kind', 'property',
        'details', jsonb_build_object('approved_total', app_private.fin_m(approved[4]), 'billed_total', app_private.fin_m(v.total))));
    END IF;
  ELSIF b.source = 'other' THEN
    needed := needed || jsonb_build_array(jsonb_build_object('kind', 'no_order', 'line_key', '', 'owner_kind', 'finance', 'details', '{}'::jsonb));
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', ob.id, 'ref', app_private.fin_bill_ref(ob.ref_no), 'bill_number', ob.bill_number)), '[]'::jsonb) INTO dup
    FROM public.app_fin_bills ob JOIN public.app_fin_bill_versions ov ON ov.id = ob.current_version_id
   WHERE ob.party_id = b.party_id AND ob.id <> b.id AND ob.status <> 'cancelled' AND ob.bill_date = b.bill_date AND ov.total = v.total;
  IF jsonb_array_length(dup) > 0 THEN
    needed := needed || jsonb_build_array(jsonb_build_object('kind', 'duplicate', 'line_key', '', 'owner_kind', 'finance', 'details', jsonb_build_object('like', dup)));
  END IF;

  FOR lh IN SELECT * FROM app_private.fin_legal_holds(b.party_id) LOOP
    needed := needed || jsonb_build_array(jsonb_build_object('kind', 'legal', 'line_key', lh.source_id::text, 'owner_kind', 'legal',
      'details', jsonb_build_object('handoff_id', lh.id, 'reason', lh.payload->>'reason', 'since', lh.opened_at)));
  END LOOP;

  -- Open what is needed (reopening what matching itself had cleared), refresh what stays open.
  FOR n IN SELECT * FROM jsonb_array_elements(needed) LOOP
    INSERT INTO public.app_fin_holds(bill_id, version_id, kind, line_key, details, owner_kind, owner_user_id)
    VALUES (b.id, v.id, n->>'kind', n->>'line_key', n->'details', n->>'owner_kind', CASE WHEN n->>'owner_kind' = 'finance' THEN b.registered_by END)
    ON CONFLICT (version_id, kind, line_key) DO UPDATE SET details = EXCLUDED.details,
      status = CASE WHEN app_fin_holds.status = 'resolved' AND app_fin_holds.auto_resolved THEN 'open' ELSE app_fin_holds.status END,
      resolved_by = CASE WHEN app_fin_holds.status = 'resolved' AND app_fin_holds.auto_resolved THEN NULL ELSE app_fin_holds.resolved_by END,
      resolved_at = CASE WHEN app_fin_holds.status = 'resolved' AND app_fin_holds.auto_resolved THEN NULL ELSE app_fin_holds.resolved_at END,
      resolution = CASE WHEN app_fin_holds.status = 'resolved' AND app_fin_holds.auto_resolved THEN NULL ELSE app_fin_holds.resolution END,
      auto_resolved = CASE WHEN app_fin_holds.status = 'resolved' AND app_fin_holds.auto_resolved THEN false ELSE app_fin_holds.auto_resolved END;
  END LOOP;
  UPDATE public.app_fin_holds h SET status = 'resolved', auto_resolved = true, resolved_by = me, resolved_at = now(),
    resolution = CASE h.kind WHEN 'legal' THEN 'Lifted by Legal' WHEN 'quantity' THEN 'Covered by accepted deliveries' ELSE 'Cleared by matching' END
   WHERE h.version_id = v.id AND h.status = 'open'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(needed) x WHERE x->>'kind' = h.kind AND x->>'line_key' = h.line_key);

  SELECT count(*)::integer INTO open_count FROM public.app_fin_holds h WHERE h.version_id = v.id AND h.status = 'open';
  UPDATE public.app_fin_bills SET status = CASE WHEN open_count > 0 THEN 'on_hold' ELSE 'ready' END, updated_at = now()
   WHERE id = b.id AND status IS DISTINCT FROM CASE WHEN open_count > 0 THEN 'on_hold' ELSE 'ready' END;
  RETURN open_count;
END $$;

-- Which deliveries each bill covers: per order line, the accepted quantities of the order's live
-- receipts (earliest first) are taken by its live bills' quantities (earliest registered first). A
-- delivery is answered from the bills that cover it only (joint purchase-to-pay test, PP08).
CREATE FUNCTION app_private.fin_receipt_cover(p_order uuid) RETURNS TABLE(o_receipt uuid, o_bill uuid, o_qty numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_line text; rid uuid[]; rqty numeric[]; bid uuid[]; bqty numeric[]; i integer; j integer; take numeric;
BEGIN
  FOR v_line IN SELECT DISTINCT l->>'order_line_id' FROM app_private.fin_order_receipts(p_order) h,
      jsonb_array_elements(CASE WHEN jsonb_typeof(h.payload->'lines') = 'array' THEN h.payload->'lines' ELSE '[]'::jsonb END) l
     WHERE h.status <> 'superseded' AND l->>'order_line_id' IS NOT NULL LOOP
    SELECT array_agg(x.id ORDER BY x.opened_at, x.id), array_agg(x.q ORDER BY x.opened_at, x.id) INTO rid, rqty FROM (
      SELECT h.id, h.opened_at, sum(coalesce(app_private.fin_num(l->>'accepted_qty'), 0)) AS q
        FROM app_private.fin_order_receipts(p_order) h,
             jsonb_array_elements(CASE WHEN jsonb_typeof(h.payload->'lines') = 'array' THEN h.payload->'lines' ELSE '[]'::jsonb END) l
       WHERE h.status <> 'superseded' AND l->>'order_line_id' = v_line
       GROUP BY h.id, h.opened_at HAVING sum(coalesce(app_private.fin_num(l->>'accepted_qty'), 0)) > 0) x;
    SELECT array_agg(y.id ORDER BY y.registered_at, y.ref_no), array_agg(y.q ORDER BY y.registered_at, y.ref_no) INTO bid, bqty FROM (
      SELECT b.id, b.registered_at, b.ref_no, sum(bl.qty) AS q
        FROM public.app_fin_bills b JOIN public.app_fin_bill_lines bl ON bl.version_id = b.current_version_id
       WHERE b.order_id = p_order AND b.status <> 'cancelled' AND bl.order_line_id = v_line
       GROUP BY b.id, b.registered_at, b.ref_no) y;
    IF rid IS NULL OR bid IS NULL THEN CONTINUE; END IF;
    i := 1; j := 1;
    WHILE i <= cardinality(rid) AND j <= cardinality(bid) LOOP
      take := least(rqty[i], bqty[j]);
      IF take > 0 THEN o_receipt := rid[i]; o_bill := bid[j]; o_qty := take; RETURN NEXT; END IF;
      rqty[i] := rqty[i] - take; bqty[j] := bqty[j] - take;
      IF rqty[i] <= 0 THEN i := i + 1; END IF;
      IF bqty[j] <= 0 THEN j := j + 1; END IF;
    END LOOP;
  END LOOP;
END $$;

-- Answers each live delivery of an order from the bills that cover it: matching while any covering bill
-- awaits approval or part of the delivery has no bill yet, then matched (approved), payable (posted), paid.
-- A delivery whose bill was cancelled goes back to matching with no bill; one no bill ever covered is left
-- as it is.
CREATE FUNCTION app_private.fin_tell_receipts(p_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs; cover jsonb; st integer; covered numeric; accepted numeric; first_bill uuid; bills jsonb;
BEGIN
  cover := coalesce((SELECT jsonb_agg(jsonb_build_object('r', c.o_receipt, 'b', c.o_bill, 'q', c.o_qty)) FROM app_private.fin_receipt_cover(p_order) c), '[]'::jsonb);
  FOR h IN SELECT * FROM app_private.fin_order_receipts(p_order) x WHERE x.status IN ('open', 'accepted', 'answered') LOOP
    IF h.status = 'answered' AND h.answered_mode = 'manual' THEN CONTINUE; END IF;
    SELECT min(CASE WHEN b.status IN ('registered', 'on_hold', 'ready') THEN 1 WHEN b.status IN ('approved', 'exported') THEN 2
                    WHEN b.status IN ('posted', 'part_paid') THEN 3 WHEN b.status = 'paid' THEN 4 END),
           coalesce(sum((c->>'q')::numeric), 0)
      INTO st, covered
      FROM jsonb_array_elements(cover) c JOIN public.app_fin_bills b ON b.id = (c->>'b')::uuid
     WHERE (c->>'r')::uuid = h.id;
    IF st IS NULL THEN
      IF h.status = 'answered' THEN PERFORM app_private.fin_answer(h.id, 'matching', '{}'::jsonb); END IF;
      CONTINUE;
    END IF;
    accepted := (SELECT coalesce(sum(app_private.fin_num(l->>'accepted_qty')), 0)
                   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(h.payload->'lines') = 'array' THEN h.payload->'lines' ELSE '[]'::jsonb END) l);
    IF covered < accepted THEN st := 1; END IF;
    SELECT b.id INTO first_bill FROM jsonb_array_elements(cover) c JOIN public.app_fin_bills b ON b.id = (c->>'b')::uuid
     WHERE (c->>'r')::uuid = h.id
     ORDER BY CASE WHEN b.status IN ('registered', 'on_hold', 'ready') THEN 1 WHEN b.status IN ('approved', 'exported') THEN 2
                   WHEN b.status IN ('posted', 'part_paid') THEN 3 ELSE 4 END, b.registered_at LIMIT 1;
    SELECT jsonb_agg(DISTINCT c->>'b') INTO bills FROM jsonb_array_elements(cover) c WHERE (c->>'r')::uuid = h.id;
    PERFORM app_private.fin_answer(h.id, (ARRAY['matching', 'matched', 'payable', 'paid'])[st],
      jsonb_build_object('bill_id', first_bill, 'bill_ids', bills), 'app_fin_bills', first_bill);
  END LOOP;
END $$;

-- D-6 (owner, 2026-11-10): handoffs follow the role's scope of the receiving key. 'all' sees every handoff of
-- the type; 'team' those its team sent or worked on; 'own' those the person sent or worked on (an event of
-- theirs). Finance's lists and take actions use it beside the groundwork's own check; with the groundwork's
-- D-6 migration in, it is the groundwork's app_private.handoff_row_visible for a holder of the key.
CREATE FUNCTION app_private.fin_handoff_in_scope(h public.app_handoffs, p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE s text; me uuid := app_private.app_user_id();
BEGIN
  IF h.id IS NULL THEN RETURN false; END IF;
  IF auth.uid() IS NULL OR app_private.is_system_owner() THEN RETURN true; END IF;
  -- The groundwork's own rule once its D-6 migration is in (it ships before Finance); the lines below
  -- are the same rule for the receiving key alone, for a database without it.
  IF to_regprocedure('app_private.handoff_row_visible(public.app_handoffs)') IS NOT NULL THEN
    RETURN app_private.has('finance', p_key) AND app_private.handoff_row_visible(h);
  END IF;
  s := app_private.can('finance', p_key);
  IF s = 'all' THEN RETURN true; END IF;
  IF s = 'none' OR me IS NULL THEN RETURN false; END IF;
  IF s = 'own' THEN
    RETURN h.opened_by = me OR EXISTS (SELECT 1 FROM public.app_handoff_events e WHERE e.handoff_id = h.id AND e.actor = me);
  END IF;
  RETURN h.opened_by IN (SELECT app_private.team_user_ids(app_private.fin_ws()))
      OR EXISTS (SELECT 1 FROM public.app_handoff_events e WHERE e.handoff_id = h.id
                  AND e.actor IN (SELECT app_private.team_user_ids(app_private.fin_ws())));
END $$;

-- The receipt and repair handoffs a bill answers.
CREATE FUNCTION app_private.fin_bill_tell(p_bill uuid, p_step text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_fin_bills; pn text;
BEGIN
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill;
  IF b.source = 'order' THEN
    -- Each delivery from the bills that cover it (a delivery is paid when they are paid in full).
    PERFORM app_private.fin_tell_receipts(b.order_id);
  ELSIF b.source = 'repair' THEN
    IF p_step = 'posted' THEN
      pn := (SELECT p.accounting_number FROM public.app_fin_postings p WHERE p.bill_id = b.id);
    END IF;
    PERFORM app_private.fin_answer(b.repair_handoff_id, CASE p_step WHEN 'registered' THEN 'bill_registered' WHEN 'approved' THEN 'approved'
        WHEN 'posted' THEN 'posted' WHEN 'paid' THEN 'paid' ELSE NULL END,
      CASE p_step WHEN 'posted' THEN jsonb_build_object('bill_id', b.id, 'accounting_bill_number', pn)
                  WHEN 'paid' THEN jsonb_build_object('bill_id', b.id, 'paid_total', app_private.fin_m(app_private.fin_bill_paid(b.id)))
                  ELSE jsonb_build_object('bill_id', b.id) END, 'app_fin_bills', b.id);
  END IF;
END $$;

-- Paid so far; the payments migration replaces this (no payments exist yet).
CREATE FUNCTION app_private.fin_bill_paid(p_bill uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT 0::numeric $$;

-- Lines as typed ([{order_line_id, description, qty, unit, unit_price}]) into a version, and the
-- version's amounts from them (or from before_vat when the bill has no lines).
CREATE FUNCTION app_private.fin_bill_version_add(p_bill uuid, p_fields jsonb, p_file uuid) RETURNS public.app_fin_bill_versions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v public.app_fin_bill_versions; l jsonb; i integer := 0; qty numeric; price numeric; bv numeric := 0; rate numeric; a jsonb; b public.app_fin_bills;
  order_lines jsonb := '[]'::jsonb; me uuid := app_private.app_user_id();
BEGIN
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill;
  IF b.source = 'order' THEN
    order_lines := app_private.fin_order_lines(b.order_id);
  END IF;
  rate := app_private.fin_rate(coalesce(p_fields->>'vat_rate', app_private.fin_settings()->>'default_vat_rate'));
  IF rate IS NULL THEN RAISE EXCEPTION 'vat_rate_invalid: a rate from 0 to 100' USING ERRCODE = 'WS422'; END IF;
  IF jsonb_typeof(p_fields->'lines') = 'array' AND jsonb_array_length(p_fields->'lines') > 0 THEN
    IF jsonb_array_length(p_fields->'lines') > 200 THEN RAISE EXCEPTION 'lines_invalid: at most 200 lines' USING ERRCODE = 'WS422'; END IF;
  ELSIF b.source = 'order' THEN
    RAISE EXCEPTION 'lines_required: a bill against an order lists its lines' USING ERRCODE = 'WS422';
  ELSE
    bv := app_private.fin_money(p_fields->>'before_vat');
    IF bv IS NULL THEN RAISE EXCEPTION 'amount_invalid: before VAT' USING ERRCODE = 'WS422'; END IF;
  END IF;
  a := app_private.fin_amount(coalesce(bv, 0), rate);
  INSERT INTO public.app_fin_bill_versions(bill_id, version_no, before_vat, vat_rate, vat, total, file_id, note, created_by)
  VALUES (p_bill, coalesce((SELECT max(x.version_no) FROM public.app_fin_bill_versions x WHERE x.bill_id = p_bill), 0) + 1,
    0, rate, 0, 0, p_file, app_private.fin_text(p_fields->>'note', 1000), me)
  RETURNING * INTO v;
  IF jsonb_typeof(p_fields->'lines') = 'array' AND jsonb_array_length(p_fields->'lines') > 0 THEN
    FOR l IN SELECT * FROM jsonb_array_elements(p_fields->'lines') LOOP
      i := i + 1;
      qty := app_private.fin_num(l->>'qty'); price := app_private.fin_money(l->>'unit_price');
      IF qty IS NULL OR qty <= 0 OR qty <> round(qty, 3) THEN RAISE EXCEPTION 'qty_invalid: line %', i USING ERRCODE = 'WS422'; END IF;
      IF price IS NULL THEN RAISE EXCEPTION 'amount_invalid: unit price on line %', i USING ERRCODE = 'WS422'; END IF;
      IF b.source = 'order' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(order_lines) o WHERE o->>'line_id' = l->>'order_line_id') THEN
        RAISE EXCEPTION 'order_line_unknown: line % names no line of the order', i USING ERRCODE = 'WS422';
      END IF;
      INSERT INTO public.app_fin_bill_lines(version_id, line_no, order_line_id, description, qty, unit, unit_price, amount)
      VALUES (v.id, i, app_private.fin_text(l->>'order_line_id', 80),
        coalesce(app_private.fin_text(l->>'description', 300),
          (SELECT app_private.fin_text(o->>'description', 300) FROM jsonb_array_elements(order_lines) o WHERE o->>'line_id' = l->>'order_line_id' LIMIT 1)),
        qty, app_private.fin_text(l->>'unit', 30), price, round(qty * price, 2));
    END LOOP;
    bv := (SELECT sum(x.amount) FROM public.app_fin_bill_lines x WHERE x.version_id = v.id);
    a := app_private.fin_amount(bv, rate);
  END IF;
  UPDATE public.app_fin_bill_versions SET before_vat = (a->>'before_vat')::numeric, vat = (a->>'vat')::numeric, total = (a->>'total')::numeric
   WHERE id = v.id RETURNING * INTO v;
  PERFORM app_private.fin_attach('bill', p_bill, p_file, 'bill');
  RETURN v;
END $$;

CREATE FUNCTION app_private.fin_hold_json(h public.app_fin_holds) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', h.id, 'version_id', h.version_id, 'kind', h.kind, 'line_key', h.line_key, 'details', h.details,
    'owner_kind', h.owner_kind, 'owner', app_private.person_json(h.owner_user_id), 'status', h.status, 'opened_at', h.opened_at,
    'resolved_by', app_private.person_json(h.resolved_by), 'resolved_at', h.resolved_at, 'resolution', h.resolution, 'auto_resolved', h.auto_resolved,
    'resolvable', h.status = 'open' AND h.kind IN ('price', 'no_order', 'duplicate')) $$;

-- A bill as lists show it.
CREATE FUNCTION app_private.fin_bill_row(b public.app_fin_bills) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'supplier', app_private.party_label(b.party_id),
    'bill_number', b.bill_number, 'bill_date', b.bill_date, 'due_date', b.due_date, 'project', app_private.fin_project_json(b.project_id),
    'cost_code', app_private.fin_code_json(b.cost_code_id), 'source', b.source, 'manual', b.manual, 'order_id', b.order_id,
    'order_number', b.order_number, 'status', b.status,
    'amount', (SELECT app_private.fin_amount_json(v.before_vat, v.vat_rate, v.vat, v.total) FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id),
    'version_no', (SELECT v.version_no FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id),
    'open_holds', (SELECT count(*)::integer FROM public.app_fin_holds h WHERE h.bill_id = b.id AND h.version_id = b.current_version_id AND h.status = 'open'),
    'hold_kinds', (SELECT coalesce(jsonb_agg(DISTINCT h.kind), '[]'::jsonb) FROM public.app_fin_holds h WHERE h.bill_id = b.id AND h.version_id = b.current_version_id AND h.status = 'open'),
    'paid', app_private.fin_m(app_private.fin_bill_paid(b.id)),
    'registered_by', app_private.person_json(b.registered_by), 'registered_at', b.registered_at, 'version', b.version) $$;

-- ---------------------------------------------------------------- bills
CREATE FUNCTION public.app_fin_bills(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); needle text := lower(btrim(coalesce(f->>'search', ''))); statuses text[];
BEGIN
  PERFORM app_private.fin_require('finance.bills.view');
  statuses := CASE WHEN jsonb_typeof(f->'status') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(f->'status')) END;
  RETURN jsonb_build_object('bills', coalesce((SELECT jsonb_agg(app_private.fin_bill_row(b) ORDER BY b.registered_at DESC) FROM (
      SELECT b.* FROM public.app_fin_bills b
       WHERE app_private.sees('finance', 'finance.bills.view', b.registered_by)
         AND (statuses IS NULL OR b.status = ANY (statuses))
         AND (f->>'party_id' IS NULL OR b.party_id = app_private.fin_uuid(f->>'party_id'))
         AND (f->>'order_id' IS NULL OR b.order_id = app_private.fin_uuid(f->>'order_id'))
         AND (needle = '' OR position(needle IN lower(b.bill_number)) > 0 OR position(needle IN lower(app_private.fin_bill_ref(b.ref_no))) > 0
              OR position(needle IN lower(coalesce(b.order_number, ''))) > 0
              OR EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = b.party_id
                          AND position(needle IN lower(coalesce(p.name_ar, '') || ' ' || coalesce(p.name_en, ''))) > 0))
       ORDER BY b.registered_at DESC LIMIT least(greatest(coalesce((f->>'limit')::integer, 200), 1), 500)) b), '[]'::jsonb),
    'can', jsonb_build_object('register', app_private.fin_holds('finance.bills.register') AND app_private.workspace_on('finance'),
      'resolve', app_private.fin_holds('finance.bills.resolve'), 'approve', app_private.fin_holds('finance.bills.approve'),
      'procurement_live', app_private.workspace_on('procurement')
        AND EXISTS (SELECT 1 FROM public.app_permission_catalog c WHERE c.key = 'procurement.orders.view'),
      'limit', app_private.fin_approval_limit()));
END $$;

CREATE FUNCTION public.app_fin_bill(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.view'); b public.app_fin_bills; lim jsonb := app_private.fin_approval_limit();
  total numeric; creators uuid[];
BEGIN
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_id;
  IF b.id IS NULL OR NOT app_private.fin_bill_visible(b.id) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  total := (SELECT v.total FROM public.app_fin_bill_versions v WHERE v.id = b.current_version_id);
  creators := ARRAY(SELECT v.created_by FROM public.app_fin_bill_versions v WHERE v.bill_id = b.id) || b.registered_by;
  RETURN app_private.fin_bill_row(b) || jsonb_build_object(
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version_no', v.version_no, 'status', v.status, 'file_id', v.file_id, 'note', v.note,
        'created_by', app_private.person_json(v.created_by), 'created_at', v.created_at,
        'amount', app_private.fin_amount_json(v.before_vat, v.vat_rate, v.vat, v.total),
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'order_line_id', l.order_line_id, 'description', l.description,
            'qty', l.qty, 'unit', l.unit, 'unit_price', app_private.fin_m(l.unit_price), 'amount', app_private.fin_m(l.amount)) ORDER BY l.line_no)
          FROM public.app_fin_bill_lines l WHERE l.version_id = v.id), '[]'::jsonb)) ORDER BY v.version_no DESC)
      FROM public.app_fin_bill_versions v WHERE v.bill_id = b.id), '[]'::jsonb),
    'order_lines', CASE WHEN b.source = 'order' THEN app_private.fin_bill_order_lines(b.id) ELSE '[]'::jsonb END,
    'repair', CASE WHEN b.source = 'repair' THEN (SELECT jsonb_build_object('handoff_id', h.id, 'payload', h.payload, 'status', h.status, 'outcome', h.outcome,
        'files', app_private.fin_handoff_files(h.payload))
        FROM public.app_handoffs h WHERE h.id = b.repair_handoff_id) END,
    'holds', coalesce((SELECT jsonb_agg(app_private.fin_hold_json(h) ORDER BY (h.status = 'open') DESC, h.opened_at)
      FROM public.app_fin_holds h WHERE h.bill_id = b.id AND h.status <> 'void'), '[]'::jsonb),
    'approvals', coalesce((SELECT jsonb_agg(jsonb_build_object('version_id', a.version_id, 'by', app_private.person_json(a.approver_id),
        'at', a.approved_at, 'total', app_private.fin_m(a.total), 'limit', app_private.fin_m(a.limit_amount), 'roles', a.limit_roles) ORDER BY a.approved_at)
      FROM public.app_fin_approvals a WHERE a.bill_id = b.id), '[]'::jsonb),
    'files', coalesce((SELECT jsonb_agg(jsonb_build_object('file_id', x.file_id, 'kind', x.kind, 'name', f.original_name, 'added_at', x.added_at) ORDER BY x.added_at)
      FROM public.app_fin_files x JOIN public.files f ON f.id = x.file_id WHERE x.entity = 'bill' AND x.entity_id = b.id), '[]'::jsonb),
    'cancel_reason', b.cancel_reason,
    'can', jsonb_build_object(
      'correct', b.status IN ('registered', 'on_hold', 'ready') AND app_private.fin_holds('finance.bills.register') AND app_private.workspace_on('finance'),
      'cancel', b.status IN ('registered', 'on_hold', 'ready') AND app_private.fin_holds('finance.bills.register') AND app_private.workspace_on('finance'),
      'resolve', app_private.fin_holds('finance.bills.resolve') AND app_private.workspace_on('finance'),
      'approve', b.status IN ('ready', 'registered', 'on_hold') AND app_private.fin_holds('finance.bills.approve') AND app_private.workspace_on('finance'),
      'approve_blocked_by', CASE
        WHEN NOT app_private.fin_holds('finance.bills.approve') THEN NULL
        WHEN me = ANY (creators) THEN 'four_eyes_required'
        WHEN b.status = 'on_hold' THEN 'holds_open'
        WHEN lim->>'limit' IS NOT NULL AND total > (lim->>'limit')::numeric THEN 'over_limit' END,
      'limit', lim));
END $$;

-- Registers a supplier bill (with a request key, so a retried submit makes one bill). fields:
-- source order|repair|manual|other, party_id, bill_number, bill_date, due_date, cost_code, project_id,
-- order_id (order), repair_handoff_id (repair), order_file_id and receipt_file_id (manual), file_id
-- (the bill as received), vat_rate, before_vat (no lines) or lines, note.
CREATE FUNCTION public.app_fin_bill_register(p_fields jsonb, p_request_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); f jsonb := coalesce(p_fields, '{}'::jsonb); b public.app_fin_bills;
  v public.app_fin_bill_versions; k text; v_source text := f->>'source'; v_party uuid := app_private.fin_uuid(f->>'party_id');
  v_number text := app_private.fin_text(f->>'bill_number', 60); v_norm text; v_date date := app_private.fin_date(f->>'bill_date');
  v_due date := app_private.fin_date(f->>'due_date'); v_code uuid; v_project uuid := app_private.fin_uuid(f->>'project_id');
  v_file uuid := app_private.fin_uuid(f->>'file_id'); c public.app_fin_commitments; rh public.app_handoffs; existing public.app_fin_bills;
  oh public.app_handoffs; fh public.app_handoffs;
  v_order uuid; v_order_number text; v_commitment uuid; v_repair uuid; v_contractor uuid;
BEGIN
  PERFORM app_private.fin_require_on();
  IF jsonb_typeof(f) <> 'object' THEN RAISE EXCEPTION 'invalid_fields: an object' USING ERRCODE = 'WS422'; END IF;
  FOR k IN SELECT jsonb_object_keys(f) LOOP
    IF k NOT IN ('source', 'party_id', 'bill_number', 'bill_date', 'due_date', 'cost_code', 'project_id', 'order_id', 'repair_handoff_id',
                 'order_file_id', 'receipt_file_id', 'file_id', 'vat_rate', 'before_vat', 'lines', 'note') THEN
      RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO b FROM public.app_fin_bills WHERE registered_by = me AND request_key = p_request_key;
    IF b.id IS NOT NULL THEN RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', true); END IF;
  END IF;
  IF v_source IS NULL OR v_source NOT IN ('order', 'repair', 'manual', 'other') THEN RAISE EXCEPTION 'source_invalid: order, repair, manual or other' USING ERRCODE = 'WS422'; END IF;
  IF v_party IS NULL OR NOT app_private.party_exists(v_party) THEN RAISE EXCEPTION 'supplier_required: an active party from the shared list' USING ERRCODE = 'WS422'; END IF;
  v_norm := app_private.fin_bill_number_norm(v_number);
  IF v_number IS NULL OR v_norm IS NULL THEN RAISE EXCEPTION 'bill_number_required: the supplier''s bill number' USING ERRCODE = 'WS422'; END IF;
  IF v_date IS NULL OR v_date > app_private.gw_today() THEN RAISE EXCEPTION 'date_invalid: the bill date, up to today' USING ERRCODE = 'WS422'; END IF;
  IF f ? 'due_date' AND coalesce(f->>'due_date', '') <> '' AND (v_due IS NULL OR v_due < v_date) THEN
    RAISE EXCEPTION 'due_date_invalid: on or after the bill date' USING ERRCODE = 'WS422';
  END IF;
  IF v_file IS NULL THEN RAISE EXCEPTION 'bill_file_required: attach the bill as received' USING ERRCODE = 'WS422'; END IF;

  IF v_source = 'order' THEN
    v_order := app_private.fin_uuid(f->>'order_id');
    SELECT * INTO c FROM public.app_fin_commitments x WHERE x.order_id = v_order AND x.status = 'open' ORDER BY x.order_version DESC LIMIT 1;
    IF c.id IS NOT NULL THEN
      IF c.supplier_party_id IS NOT NULL AND c.supplier_party_id <> v_party THEN RAISE EXCEPTION 'supplier_mismatch: the order is with another supplier' USING ERRCODE = 'WS422'; END IF;
      v_project := c.project_id; v_code := c.cost_code_id; v_order_number := c.order_number; v_commitment := c.id;
    ELSE
      -- No commitment: only an order whose issue was settled by evidence while Finance was off; its prices
      -- come from the issued order's handoff, its project and cost code from its funding request.
      SELECT * INTO oh FROM public.app_handoffs h WHERE h.type = 'proc_order_issued' AND h.payload->>'order_id' = v_order::text
         AND h.status NOT IN ('withdrawn', 'refused') ORDER BY h.source_version DESC LIMIT 1;
      IF oh.id IS NULL THEN RAISE EXCEPTION 'order_unknown: Finance has no issued order with this id' USING ERRCODE = 'WS422'; END IF;
      IF NOT (oh.status = 'answered' AND oh.answered_mode = 'manual') THEN
        RAISE EXCEPTION 'order_not_committed: Finance has not committed this order yet' USING ERRCODE = 'WS422';
      END IF;
      SELECT * INTO fh FROM public.app_handoffs WHERE id = app_private.fin_uuid(oh.payload->>'funding_handoff_id');
      IF app_private.fin_uuid(fh.payload->>'supplier_party_id') IS NOT NULL AND app_private.fin_uuid(fh.payload->>'supplier_party_id') <> v_party THEN
        RAISE EXCEPTION 'supplier_mismatch: the order is with another supplier' USING ERRCODE = 'WS422';
      END IF;
      v_project := app_private.fin_uuid(fh.payload->>'project_id');
      v_code := coalesce(app_private.fin_code_id(f->>'cost_code'), app_private.fin_code_id(fh.payload->>'cost_code'));
      v_order_number := app_private.fin_text(oh.payload->>'order_number', 60);
    END IF;
  ELSIF v_source = 'repair' THEN
    v_repair := app_private.fin_uuid(f->>'repair_handoff_id');
    SELECT * INTO rh FROM public.app_handoffs WHERE id = v_repair AND type = 'pm_repair_cost';
    IF rh.id IS NULL OR NOT app_private.handoff_visible(rh.type) OR NOT app_private.fin_handoff_in_scope(rh, 'finance.bills.view') THEN
      RAISE EXCEPTION 'not_found: repair' USING ERRCODE = 'WS404';
    END IF;
    IF rh.status IN ('refused', 'withdrawn', 'superseded') OR (rh.status = 'answered' AND rh.answered_mode = 'manual') THEN
      RAISE EXCEPTION 'handoff_closed: %', rh.status USING ERRCODE = 'WS409';
    END IF;
    v_contractor := app_private.fin_uuid(rh.payload->>'contractor_party_id');
    IF v_contractor IS NOT NULL AND v_contractor <> v_party THEN RAISE EXCEPTION 'supplier_mismatch: the repair names another contractor' USING ERRCODE = 'WS422'; END IF;
    v_project := coalesce(app_private.fin_uuid(rh.payload->>'project_id'), v_project);
    v_code := app_private.fin_code_id(f->>'cost_code');
  ELSIF v_source = 'manual' THEN
    -- Only while Procurement is off or not set up: its orders and receipts are then papers.
    IF app_private.workspace_on('procurement') AND EXISTS (SELECT 1 FROM public.app_permission_catalog c2 WHERE c2.key = 'procurement.orders.view') THEN
      RAISE EXCEPTION 'procurement_on: Procurement runs, so register the bill against its order' USING ERRCODE = 'WS422';
    END IF;
    IF app_private.fin_uuid(f->>'order_file_id') IS NULL OR app_private.fin_uuid(f->>'receipt_file_id') IS NULL THEN
      RAISE EXCEPTION 'manual_files_required: attach the order and the receipt' USING ERRCODE = 'WS422';
    END IF;
    v_code := app_private.fin_code_id(f->>'cost_code');
  ELSE
    v_code := app_private.fin_code_id(f->>'cost_code');
  END IF;
  IF v_code IS NULL THEN RAISE EXCEPTION 'cost_code_unknown: %', coalesce(f->>'cost_code', '?') USING ERRCODE = 'WS422'; END IF;
  IF v_project IS NOT NULL AND NOT app_private.fin_is_project(v_project) THEN RAISE EXCEPTION 'not_found: project' USING ERRCODE = 'WS404'; END IF;

  -- The same supplier's same bill number is the same bill.
  SELECT * INTO existing FROM public.app_fin_bills x WHERE x.party_id = v_party AND x.bill_number_norm = v_norm AND x.status <> 'cancelled';
  IF existing.id IS NOT NULL THEN
    RAISE EXCEPTION 'bill_duplicate: % (%)', app_private.fin_bill_ref(existing.ref_no), existing.id USING ERRCODE = 'WS422';
  END IF;
  IF v_repair IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_fin_bills x WHERE x.repair_handoff_id = v_repair AND x.status <> 'cancelled') THEN
    RAISE EXCEPTION 'repair_billed: this repair already has a bill' USING ERRCODE = 'WS422';
  END IF;

  PERFORM app_private.fin_lock_project(v_project);
  INSERT INTO public.app_fin_bills(party_id, bill_number, bill_number_norm, bill_date, due_date, project_id, cost_code_id, source, order_id, order_number,
    commitment_id, repair_handoff_id, manual, request_key, registered_by, updated_by)
  VALUES (v_party, v_number, v_norm, v_date, v_due, v_project, v_code, v_source, v_order, v_order_number, v_commitment, v_repair,
    v_source = 'manual', p_request_key, me, me)
  RETURNING * INTO b;
  v := app_private.fin_bill_version_add(b.id, f, v_file);
  UPDATE public.app_fin_bills SET current_version_id = v.id WHERE id = b.id RETURNING * INTO b;
  IF v_source = 'manual' THEN
    PERFORM app_private.fin_attach('bill', b.id, app_private.fin_uuid(f->>'order_file_id'), 'order');
    PERFORM app_private.fin_attach('bill', b.id, app_private.fin_uuid(f->>'receipt_file_id'), 'receipt');
  END IF;
  PERFORM app_private.fin_match(b.id);
  PERFORM app_private.fin_log('bill', b.id, 'registered', jsonb_build_object('ref', app_private.fin_bill_ref(b.ref_no), 'source', v_source,
    'bill_number', v_number, 'amount', app_private.fin_amount_json(v.before_vat, v.vat_rate, v.vat, v.total)));
  PERFORM app_private.fin_bill_tell(b.id, 'registered');
  RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', false);
END $$;

-- A corrected bill: a new version (its own file, lines or amount, VAT rate); the earlier version and its
-- holds stay in the history, and matching starts again.
CREATE FUNCTION public.app_fin_bill_correct(p_bill uuid, p_version integer, p_fields jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); b public.app_fin_bills; v public.app_fin_bill_versions; k text;
  v_file uuid := app_private.fin_uuid(p_fields->>'file_id');
BEGIN
  PERFORM app_private.fin_require_on();
  FOR k IN SELECT jsonb_object_keys(coalesce(p_fields, '{}'::jsonb)) LOOP
    IF k NOT IN ('file_id', 'vat_rate', 'before_vat', 'lines', 'note') THEN RAISE EXCEPTION 'unknown_field: %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill FOR UPDATE;
  IF b.id IS NULL OR NOT app_private.fin_bill_visible(b.id) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  IF p_version IS DISTINCT FROM b.version THEN RAISE EXCEPTION 'stale_version: %', b.version USING ERRCODE = 'WS409'; END IF;
  IF b.status NOT IN ('registered', 'on_hold', 'ready') THEN RAISE EXCEPTION 'bill_locked: an approved bill is not corrected' USING ERRCODE = 'WS409'; END IF;
  IF v_file IS NULL THEN RAISE EXCEPTION 'bill_file_required: attach the corrected bill as received' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_fin_bill_versions SET status = 'replaced' WHERE id = b.current_version_id;
  UPDATE public.app_fin_holds SET status = 'void' WHERE version_id = b.current_version_id AND status = 'open';
  v := app_private.fin_bill_version_add(b.id, p_fields, v_file);
  UPDATE public.app_fin_bills SET current_version_id = v.id, status = 'registered', version = version + 1, updated_by = me, updated_at = now()
   WHERE id = b.id RETURNING * INTO b;
  PERFORM app_private.fin_match(b.id);
  PERFORM app_private.fin_bill_tell(b.id, 'registered');
  PERFORM app_private.fin_log('bill', b.id, 'corrected', jsonb_build_object('version_no', v.version_no,
    'amount', app_private.fin_amount_json(v.before_vat, v.vat_rate, v.vat, v.total)), app_private.fin_text(p_fields->>'note', 1000));
  RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', false);
END $$;

CREATE FUNCTION public.app_fin_bill_rematch(p_bill uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.bills.register', 'finance.bills.resolve', 'finance.bills.approve');
  PERFORM app_private.fin_require_on();
  IF NOT app_private.fin_bill_visible(p_bill) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.fin_match(p_bill);
  RETURN public.app_fin_bill(p_bill);
END $$;

CREATE FUNCTION public.app_fin_bill_cancel(p_bill uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); b public.app_fin_bills; why text := app_private.fin_text(p_reason, 500);
BEGIN
  PERFORM app_private.fin_require_on();
  IF why IS NULL OR char_length(why) < 3 THEN RAISE EXCEPTION 'reason_required: Say why the bill is cancelled' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill FOR UPDATE;
  IF b.id IS NULL OR NOT app_private.fin_bill_visible(b.id) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  IF b.status = 'cancelled' THEN RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', true); END IF;
  IF p_version IS DISTINCT FROM b.version THEN RAISE EXCEPTION 'stale_version: %', b.version USING ERRCODE = 'WS409'; END IF;
  IF b.status NOT IN ('registered', 'on_hold', 'ready') THEN RAISE EXCEPTION 'bill_locked: an approved bill is not cancelled' USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_fin_holds SET status = 'void' WHERE bill_id = b.id AND status = 'open';
  UPDATE public.app_fin_bills SET status = 'cancelled', cancel_reason = why, version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
  IF b.source = 'order' THEN PERFORM app_private.fin_tell_receipts(b.order_id); END IF;
  PERFORM app_private.fin_log('bill', b.id, 'cancelled', '{}'::jsonb, why);
  RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', false);
END $$;

-- A price, no-order or duplicate hold resolved by a person, with what they checked.
CREATE FUNCTION public.app_fin_hold_resolve(p_hold uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.resolve'); h public.app_fin_holds; note text := app_private.fin_text(p_note, 1000);
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_fin_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL OR NOT app_private.fin_bill_visible(h.bill_id) THEN RAISE EXCEPTION 'not_found: hold' USING ERRCODE = 'WS404'; END IF;
  IF h.status = 'resolved' AND NOT h.auto_resolved AND h.resolved_by = me AND h.resolution = note THEN RETURN public.app_fin_bill(h.bill_id) || jsonb_build_object('repeated', true); END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'hold_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF h.kind = 'quantity' THEN RAISE EXCEPTION 'hold_needs_correction: a corrected bill or a further delivery clears it' USING ERRCODE = 'WS422'; END IF;
  IF h.kind = 'legal' THEN RAISE EXCEPTION 'hold_legal: only Legal lifts it' USING ERRCODE = 'WS422'; END IF;
  IF note IS NULL OR char_length(note) < 3 THEN RAISE EXCEPTION 'reason_required: Say what was checked' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_fin_holds SET status = 'resolved', resolved_by = me, resolved_at = now(), resolution = note, auto_resolved = false WHERE id = h.id;
  PERFORM app_private.fin_log('hold', h.id, 'resolved', jsonb_build_object('bill_id', h.bill_id, 'kind', h.kind), note);
  PERFORM app_private.fin_match(h.bill_id);
  RETURN public.app_fin_bill(h.bill_id) || jsonb_build_object('repeated', false);
END $$;

-- Approval: every hold resolved (matching runs again first), within the approver's limit, and never
-- by whoever registered or corrected the bill.
CREATE FUNCTION public.app_fin_bill_approve(p_bill uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.approve'); b public.app_fin_bills; v public.app_fin_bill_versions; lim jsonb; open_count integer;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill;
  IF b.id IS NULL OR NOT app_private.fin_bill_visible(b.id) THEN RAISE EXCEPTION 'not_found: bill' USING ERRCODE = 'WS404'; END IF;
  PERFORM app_private.fin_lock_project(b.project_id);
  SELECT * INTO b FROM public.app_fin_bills WHERE id = p_bill FOR UPDATE;
  IF b.status IN ('approved', 'exported', 'posted', 'part_paid', 'paid')
     AND EXISTS (SELECT 1 FROM public.app_fin_approvals a WHERE a.version_id = b.current_version_id AND a.approver_id = me) THEN
    RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', true);
  END IF;
  IF p_version IS DISTINCT FROM b.version THEN RAISE EXCEPTION 'stale_version: %', b.version USING ERRCODE = 'WS409'; END IF;
  IF b.status NOT IN ('registered', 'on_hold', 'ready') THEN RAISE EXCEPTION 'bill_locked: %', b.status USING ERRCODE = 'WS409'; END IF;
  IF b.registered_by = me OR EXISTS (SELECT 1 FROM public.app_fin_bill_versions x WHERE x.bill_id = b.id AND x.created_by = me) THEN
    RAISE EXCEPTION 'four_eyes_required: someone other than the person who registered or corrected the bill approves it' USING ERRCODE = 'WS403';
  END IF;
  open_count := app_private.fin_match(b.id);
  IF open_count > 0 THEN RAISE EXCEPTION 'holds_open: % hold(s) to resolve first', open_count USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO v FROM public.app_fin_bill_versions WHERE id = b.current_version_id;
  lim := app_private.fin_approval_limit();
  IF lim->>'limit' IS NOT NULL AND v.total > (lim->>'limit')::numeric THEN
    RAISE EXCEPTION 'over_limit: % is above your approval limit of %', app_private.fin_m(v.total), lim->>'limit' USING ERRCODE = 'WS403';
  END IF;
  INSERT INTO public.app_fin_approvals(bill_id, version_id, approver_id, total, limit_amount, limit_roles)
  VALUES (b.id, v.id, me, v.total, (lim->>'limit')::numeric, lim->'roles');
  UPDATE public.app_fin_bills SET status = 'approved', version = version + 1, updated_by = me, updated_at = now() WHERE id = b.id;
  PERFORM app_private.fin_log('bill', b.id, 'approved', jsonb_build_object('version_no', v.version_no, 'total', app_private.fin_m(v.total), 'limit', lim));
  PERFORM app_private.fin_bill_tell(b.id, 'approved');
  RETURN public.app_fin_bill(b.id) || jsonb_build_object('repeated', false);
END $$;

-- ---------------------------------------------------------------- deliveries, repairs and legal holds
-- A delivery Procurement accepted: Finance takes it on when its order is known (the prices come from
-- the issued order), or sends it back; bills already registered against the order are matched again.
CREATE FUNCTION public.app_fin_receipt_take(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); h public.app_handoffs; v_order uuid; bill public.app_fin_bills; n integer := 0;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'proc_receipt' OR NOT app_private.handoff_visible(h.type) OR NOT app_private.fin_handoff_in_scope(h, 'finance.bills.view') THEN
    RAISE EXCEPTION 'not_found: delivery' USING ERRCODE = 'WS404';
  END IF;
  IF h.status IN ('accepted', 'answered') THEN RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  v_order := app_private.fin_uuid(h.payload->>'order_id');
  IF v_order IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_handoffs o WHERE o.type = 'proc_order_issued' AND o.status NOT IN ('withdrawn', 'refused')
       AND o.payload->>'order_id' = v_order::text AND o.payload->>'order_version' = h.payload->>'order_version') THEN
    h := app_private.handoff_refuse(h.id, 'receipt_order_unknown', 'Finance has no issued order for this order and version');
    PERFORM app_private.fin_log('handoff', h.id, 'refused', jsonb_build_object('code', 'receipt_order_unknown'));
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
  END IF;
  h := app_private.handoff_accept(h.id, NULL, NULL);
  FOR bill IN SELECT * FROM public.app_fin_bills b WHERE b.order_id = v_order AND b.status <> 'cancelled' ORDER BY b.registered_at LOOP
    PERFORM app_private.fin_match(bill.id);
    n := n + 1;
  END LOOP;
  PERFORM app_private.fin_tell_receipts(v_order);
  PERFORM app_private.fin_log('handoff', h.id, 'receipt_taken', jsonb_build_object('order_id', v_order, 'bills', n));
  RETURN app_private.handoff_json((SELECT x FROM public.app_handoffs x WHERE x.id = h.id)) || jsonb_build_object('repeated', false);
END $$;

-- A company-paid repair with no order: taken on; the AP accountant registers the
-- contractor's bill against it.
CREATE FUNCTION public.app_fin_repair_take(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.register'); h public.app_handoffs;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'pm_repair_cost' OR NOT app_private.handoff_visible(h.type) OR NOT app_private.fin_handoff_in_scope(h, 'finance.bills.view') THEN
    RAISE EXCEPTION 'not_found: repair' USING ERRCODE = 'WS404';
  END IF;
  IF h.status IN ('accepted', 'answered') THEN RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  IF app_private.fin_amount_parts(h.payload->'amount') IS NULL THEN
    h := app_private.handoff_refuse(h.id, 'repair_cost_invalid', 'Finance could not read the approved cost of this repair');
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
  END IF;
  h := app_private.handoff_accept(h.id, NULL, NULL);
  PERFORM app_private.fin_log('handoff', h.id, 'repair_taken', jsonb_build_object('repair_id', h.payload->>'repair_id'));
  RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
END $$;

-- A Legal hold on a supplier, or its lifting: Finance applies it to the supplier's bills awaiting
-- approval (matching opens or clears their legal holds) and tells Legal. Approval reads the holds in
-- force even before this step, so nothing waits on it.
CREATE FUNCTION public.app_fin_legal_hold_take(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.fin_require('finance.bills.resolve', 'finance.bills.register'); h public.app_handoffs; v_party uuid; bill public.app_fin_bills; n integer := 0;
BEGIN
  PERFORM app_private.fin_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff;
  IF h.id IS NULL OR h.type <> 'legal_hold' OR NOT app_private.handoff_visible(h.type) OR NOT app_private.fin_handoff_in_scope(h, 'finance.bills.view') THEN
    RAISE EXCEPTION 'not_found: legal hold' USING ERRCODE = 'WS404';
  END IF;
  IF h.status = 'answered' THEN RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', true); END IF;
  PERFORM app_private.handoff_receiver_may_act(h);
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  v_party := app_private.fin_uuid(h.payload->>'party_id');
  IF coalesce(h.payload->>'state', '') NOT IN ('on', 'lifted') OR v_party IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = v_party) THEN
    -- Finance's bills are per supplier: a hold must name the party it covers.
    h := app_private.handoff_refuse(h.id, 'hold_party_required', 'A legal hold names the supplier (party_id) and its state, on or lifted');
    RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
  END IF;
  FOR bill IN SELECT * FROM public.app_fin_bills b WHERE b.party_id = v_party AND b.status IN ('registered', 'on_hold', 'ready') LOOP
    PERFORM app_private.fin_match(bill.id);
    n := n + 1;
  END LOOP;
  h := app_private.handoff_answer(h.id, CASE WHEN h.payload->>'state' = 'on' THEN 'hold_applied' ELSE 'hold_lifted' END,
    jsonb_build_object('party_id', v_party, 'bills', n));
  PERFORM app_private.fin_log('handoff', h.id, CASE WHEN h.payload->>'state' = 'on' THEN 'legal_hold_applied' ELSE 'legal_hold_lifted' END,
    jsonb_build_object('party_id', v_party, 'bills', n));
  RETURN app_private.handoff_json(h) || jsonb_build_object('repeated', false);
END $$;

-- What other workspaces sent to Finance for bills, with what Finance made of each.
CREATE FUNCTION public.app_fin_bill_inbox() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.fin_require('finance.bills.view');
  RETURN jsonb_build_object(
    'receipts', coalesce((SELECT jsonb_agg(app_private.handoff_json(h) || jsonb_build_object(
        'files', app_private.fin_handoff_files(h.payload),
        'order_known', EXISTS (SELECT 1 FROM public.app_handoffs o WHERE o.type = 'proc_order_issued' AND o.status NOT IN ('withdrawn', 'refused')
          AND o.payload->>'order_id' = h.payload->>'order_id' AND o.payload->>'order_version' = h.payload->>'order_version'),
        'bills', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'status', b.status))
          FROM public.app_fin_bills b WHERE b.order_id = app_private.fin_uuid(h.payload->>'order_id') AND b.status <> 'cancelled'), '[]'::jsonb))
        ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h WHERE h.type = 'proc_receipt' AND h.status IN ('open', 'accepted', 'answered')
        AND h.opened_at > now() - interval '400 days' AND app_private.fin_handoff_in_scope(h, 'finance.bills.view')), '[]'::jsonb),
    'repairs', coalesce((SELECT jsonb_agg(app_private.handoff_json(h) || jsonb_build_object(
        'files', app_private.fin_handoff_files(h.payload),
        'contractor', app_private.party_label(app_private.fin_uuid(h.payload->>'contractor_party_id')),
        'project', app_private.fin_project_json(app_private.fin_uuid(h.payload->>'project_id')),
        'bill', (SELECT jsonb_build_object('id', b.id, 'ref', app_private.fin_bill_ref(b.ref_no), 'status', b.status)
          FROM public.app_fin_bills b WHERE b.repair_handoff_id = h.id AND b.status <> 'cancelled')) ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h WHERE h.type = 'pm_repair_cost' AND h.status IN ('open', 'accepted', 'answered')
        AND h.opened_at > now() - interval '400 days' AND app_private.fin_handoff_in_scope(h, 'finance.bills.view')), '[]'::jsonb),
    'legal_holds', coalesce((SELECT jsonb_agg(app_private.handoff_json(h) || jsonb_build_object(
        'party', app_private.party_label(app_private.fin_uuid(h.payload->>'party_id')),
        'in_force', EXISTS (SELECT 1 FROM app_private.fin_legal_holds(app_private.fin_uuid(h.payload->>'party_id')) x WHERE x.id = h.id))
        ORDER BY h.opened_at DESC)
      FROM public.app_handoffs h WHERE h.type = 'legal_hold' AND h.status IN ('open', 'accepted', 'answered')
        AND app_private.fin_handoff_in_scope(h, 'finance.bills.view')), '[]'::jsonb),
    'can', jsonb_build_object('take', app_private.fin_holds('finance.bills.register') AND app_private.handoff_receiver_live('proc_receipt'),
      'legal', (app_private.fin_holds('finance.bills.resolve') OR app_private.fin_holds('finance.bills.register')) AND app_private.handoff_receiver_live('legal_hold')));
END $$;

-- The budget figures of bills: approved and not yet posted, posted, and what bills outside any order
-- take from the budget once approved (bills from orders sit inside the order's commitment).
CREATE OR REPLACE FUNCTION app_private.fin_bill_figures(p_project uuid) RETURNS TABLE(cost_code_id uuid, figure text, before_vat numeric, total numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT b.cost_code_id, CASE WHEN b.status IN ('approved', 'exported') THEN 'approved_not_posted' ELSE 'posted' END, v.before_vat, v.total
    FROM public.app_fin_bills b JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id
   WHERE b.project_id = p_project AND b.status IN ('approved', 'exported', 'posted', 'part_paid', 'paid')
  UNION ALL
  SELECT b.cost_code_id, 'billed_outside_orders', v.before_vat, v.total
    FROM public.app_fin_bills b JOIN public.app_fin_bill_versions v ON v.id = b.current_version_id
   WHERE b.project_id = p_project AND (b.source <> 'order' OR b.commitment_id IS NULL) AND b.status IN ('approved', 'exported', 'posted', 'part_paid', 'paid') $$;

-- ---------------------------------------------------------------- files
-- A Finance file opens to whoever sees what it hangs on: a bill (finance.bills.view, own or all), a
-- payment, an export or posting file, a budget. Files named in a handoff open through the shared
-- handoff rule once it ships (docs/finance.md#files), not here.
CREATE FUNCTION app_private.fin_entity_visible(p_entity text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RETURN false; END IF;
  CASE p_entity
    WHEN 'bill' THEN RETURN app_private.fin_bill_visible(p_id);
    WHEN 'budget' THEN RETURN app_private.fin_holds('finance.costs.view');
    WHEN 'export', 'posting' THEN RETURN app_private.fin_holds('finance.exports.run') OR app_private.fin_holds('finance.postings.record');
    WHEN 'payment' THEN RETURN app_private.fin_holds('finance.payments.request') OR app_private.fin_holds('finance.payments.approve')
                            OR app_private.fin_holds('finance.payments.record') OR app_private.fin_holds('finance.bills.view');
    ELSE RETURN false;
  END CASE;
END $$;

CREATE FUNCTION app_private.file_finance_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_fin_files x WHERE x.file_id = p_file AND app_private.fin_entity_visible(x.entity, x.entity_id)) $$;

CREATE POLICY app_files_follow_finance ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_finance_visible(id));

-- ---------------------------------------------------------------- access
REVOKE ALL ON FUNCTION app_private.fin_bill_number_norm(text), app_private.fin_bill_ref(bigint), app_private.fin_bill_visible(uuid),
  app_private.fin_order_receipts(uuid), app_private.fin_order_lines(uuid), app_private.fin_accepted_qty(uuid, text), app_private.fin_legal_holds(uuid),
  app_private.fin_approval_limit(), app_private.fin_answer(uuid, text, jsonb, text, uuid), app_private.fin_bill_order_lines(uuid),
  app_private.fin_match(uuid), app_private.fin_bill_tell(uuid, text), app_private.fin_bill_paid(uuid),
  app_private.fin_receipt_cover(uuid), app_private.fin_tell_receipts(uuid), app_private.fin_handoff_in_scope(public.app_handoffs, text),
  app_private.fin_bill_version_add(uuid, jsonb, uuid), app_private.fin_hold_json(public.app_fin_holds),
  app_private.fin_bill_row(public.app_fin_bills), app_private.fin_bill_figures(uuid), app_private.fin_entity_visible(text, uuid)
  FROM PUBLIC, anon, authenticated;
-- The files read rule runs as the reader.
REVOKE ALL ON FUNCTION app_private.file_finance_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_finance_visible(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.app_fin_bills(jsonb), public.app_fin_bill(uuid), public.app_fin_bill_register(jsonb, text),
  public.app_fin_bill_correct(uuid, integer, jsonb), public.app_fin_bill_rematch(uuid), public.app_fin_bill_cancel(uuid, integer, text),
  public.app_fin_hold_resolve(uuid, text), public.app_fin_bill_approve(uuid, integer), public.app_fin_receipt_take(uuid),
  public.app_fin_repair_take(uuid), public.app_fin_legal_hold_take(uuid), public.app_fin_bill_inbox() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_fin_bills(jsonb), public.app_fin_bill(uuid), public.app_fin_bill_register(jsonb, text),
  public.app_fin_bill_correct(uuid, integer, jsonb), public.app_fin_bill_rematch(uuid), public.app_fin_bill_cancel(uuid, integer, text),
  public.app_fin_hold_resolve(uuid, text), public.app_fin_bill_approve(uuid, integer), public.app_fin_receipt_take(uuid),
  public.app_fin_repair_take(uuid), public.app_fin_legal_hold_take(uuid), public.app_fin_bill_inbox() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
