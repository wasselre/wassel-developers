-- Property management, prototype 5 (owner approved 6 Dec 2026; study pm-osool-ui-study, changes 12-14):
-- repairs on one page, contractors, the supplier bill's split and who bears it, the owner statement.
--
-- * Who bears a supplier bill (HQ map, process 10, "who is the bill charged to?"): app_pm_bills.borne_by,
--   'owner' (deducted from the owners' statements, exactly as every bill before) or 'office' (a company
--   expense, posted to the new office_expense account). Existing bills and every repair bill stay
--   'owner'; an office bill cannot carry a repair (a company-paid repair keeps its Procurement or
--   Finance route). No "category" field (not in the approved map).
-- * The bill's split before saving: app_pm_bill_split_preview runs the same split and owner shares
--   the save runs (pm_bill_split, pm_owner_split) and writes nothing.
-- * Repair notes with an audience (internal, for the tenant, for the owner): app_pm_request_notes.
--   A note is kept on the request; nothing is sent to anyone.
-- * A contractor's work: app_pm_contractor_work reads their repairs (within the reader's own
--   maintenance scope), their bills (only with pm.finance.view) and the documents on them.
--
-- New keys, each seeded to the roles that already had the access it splits from, so no one's
-- access changes: pm.maintenance.notes (from pm.maintenance.manage), pm.contractors.view (from
-- pm.parties.view with pm.maintenance.view), pm.finance.bill_preview and pm.finance.bill_office
-- (from pm.finance.manage), pm.finance.statement_pdf (from pm.finance.view).
--
-- Additive and backward compatible: one column with a default, one table, two accounts, four new
-- functions, and app_pm_finance_action / app_pm_finance replaced with their earlier behaviour kept
-- for owner bills (bill_save and bill_post learn borne_by; app_pm_finance returns it). No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.maintenance.notes', 'property', false, false, 'Write notes on a repair (internal, for the tenant, for the owner)', 'كتابة ملاحظات على طلب الصيانة (داخلية، للمستأجر، للمالك)', 39),
 ('pm.contractors.view', 'property', false, false, 'See a contractor''s page: their jobs, amounts and documents', 'عرض صفحة المقاول: أعماله ومبالغه ومستنداته', 40),
 ('pm.finance.bill_preview', 'property', false, false, 'See a supplier bill''s split across units before saving it', 'عرض توزيع فاتورة المورد على الوحدات قبل حفظها', 41),
 ('pm.finance.bill_office', 'property', false, false, 'Charge a supplier bill to the office as a company expense', 'تحميل فاتورة المورد على المكتب كمصروف للشركة', 42),
 ('pm.finance.statement_pdf', 'property', false, false, 'Download an owner statement as a PDF', 'تنزيل كشف حساب المالك بصيغة PDF', 43)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, g.new_key, 'all'
  FROM (VALUES ('pm.maintenance.notes', 'pm.maintenance.manage'), ('pm.finance.bill_preview', 'pm.finance.manage'),
               ('pm.finance.bill_office', 'pm.finance.manage'), ('pm.finance.statement_pdf', 'pm.finance.view')) g(new_key, old_key)
  JOIN public.app_workspace_role_permissions m ON m.permission_key = g.old_key
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
ON CONFLICT (role_id, permission_key) DO NOTHING;
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, 'pm.contractors.view', 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_role_permissions v ON v.role_id = m.role_id AND v.permission_key = 'pm.maintenance.view'
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE m.permission_key = 'pm.parties.view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- who bears a bill
ALTER TABLE public.app_pm_bills ADD COLUMN IF NOT EXISTS borne_by text NOT NULL DEFAULT 'owner';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_pm_bills_borne_by') THEN
    ALTER TABLE public.app_pm_bills ADD CONSTRAINT app_pm_bills_borne_by
      CHECK (borne_by IN ('owner', 'office') AND (borne_by = 'owner' OR request_id IS NULL));
  END IF;
END $$;

-- The office's own expenses (an office bill is posted here, never to an owner).
INSERT INTO public.app_pm_accounts(workspace_id, key, code, name_ar, name_en, kind)
SELECT w.id, 'office_expense', '5100', 'مصروفات المكتب', 'Office expenses', 'expense' FROM public.app_workspaces w WHERE w.kind = 'property'
ON CONFLICT DO NOTHING;
-- The office's own bank: an office bill is paid from here, never from client money (office_cash).
INSERT INTO public.app_pm_accounts(workspace_id, key, code, name_ar, name_en, kind)
SELECT w.id, 'office_bank', '1120', 'حساب المكتب في البنك', 'Office''s own bank', 'asset' FROM public.app_workspaces w WHERE w.kind = 'property'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- repair notes
CREATE TABLE IF NOT EXISTS public.app_pm_request_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  request_id uuid NOT NULL REFERENCES public.app_pm_requests(id),
  audience text NOT NULL CHECK (audience IN ('internal', 'tenant', 'owner')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  request_key text CHECK (request_key IS NULL OR char_length(request_key) BETWEEN 8 AND 80),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS app_pm_request_notes_request ON public.app_pm_request_notes(request_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS app_pm_request_notes_key ON public.app_pm_request_notes(workspace_id, request_key) WHERE request_key IS NOT NULL;
ALTER TABLE public.app_pm_request_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_pm_request_notes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_pm_request_notes TO service_role;
-- A note is a record, like the log: kept as written.
DROP TRIGGER IF EXISTS app_pm_request_notes_immutable ON public.app_pm_request_notes;
CREATE TRIGGER app_pm_request_notes_immutable BEFORE UPDATE OR DELETE ON public.app_pm_request_notes
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_log_immutable();

CREATE OR REPLACE FUNCTION public.app_pm_request_notes(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests;
BEGIN
  PERFORM app_private.pm_require('pm.maintenance.view');
  SELECT * INTO r FROM public.app_pm_requests WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  RETURN jsonb_build_object(
    'notes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'audience', n.audience, 'body', n.body, 'at', n.created_at,
        'author', app_private.pm_user_name(n.created_by)) ORDER BY n.created_at DESC, n.id), '[]'::jsonb)
      FROM public.app_pm_request_notes n WHERE n.request_id = r.id),
    'can', jsonb_build_object('note', app_private.pm_holds('pm.maintenance.notes')));
END $$;

-- Adds a note; a repeated key returns the note it already made, so a dropped reply never makes two.
CREATE OR REPLACE FUNCTION public.app_pm_request_note_add(p_id uuid, p_audience text, p_body text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests; n public.app_pm_request_notes; ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); body_ text := app_private.pm_text(p_body, 2000);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.maintenance.notes');
  IF p_key IS NULL OR char_length(p_key) NOT BETWEEN 8 AND 80 THEN RAISE EXCEPTION 'request_key: A request key is required' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO n FROM public.app_pm_request_notes WHERE workspace_id = ws AND request_key = p_key;
  IF n.id IS NOT NULL THEN
    IF n.created_by IS DISTINCT FROM actor OR n.request_id IS DISTINCT FROM p_id THEN RAISE EXCEPTION 'request_key_used: This request key was used for something else' USING ERRCODE = 'WS409'; END IF;
    RETURN jsonb_build_object('ok', true, 'id', n.id, 'repeated', true);
  END IF;
  SELECT * INTO r FROM public.app_pm_requests WHERE id = p_id AND workspace_id = ws;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  IF coalesce(p_audience, '') NOT IN ('internal', 'tenant', 'owner') THEN RAISE EXCEPTION 'note_audience: Choose who the note is for' USING ERRCODE = 'WS422'; END IF;
  IF body_ IS NULL THEN RAISE EXCEPTION 'note_body: Write the note' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_pm_request_notes(workspace_id, request_id, audience, body, request_key, created_by)
  VALUES (ws, r.id, p_audience, body_, p_key, actor) RETURNING * INTO n;
  RETURN jsonb_build_object('ok', true, 'id', n.id, 'repeated', false);
END $$;

-- ---------------------------------------------------------------- a contractor's work
CREATE OR REPLACE FUNCTION public.app_pm_contractor_work(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.app_pm_parties; ws uuid := app_private.pm_ws(); year_start timestamptz; money boolean := app_private.pm_holds('pm.finance.view');
BEGIN
  PERFORM app_private.pm_require('pm.contractors.view');
  SELECT * INTO c FROM public.app_pm_parties WHERE id = p_party AND workspace_id = ws;
  IF c.id IS NULL OR NOT c.is_contractor THEN RAISE EXCEPTION 'party_not_found: This contractor is not available' USING ERRCODE = 'WS404'; END IF;
  year_start := (date_trunc('year', app_private.pm_today()::timestamp) AT TIME ZONE 'Asia/Riyadh');
  RETURN (WITH jobs AS (
      SELECT r.* FROM public.app_pm_requests r
       WHERE r.workspace_id = ws AND r.contractor_party_id = c.id AND app_private.pm_request_visible(r)),
    done AS (SELECT * FROM jobs WHERE status IN ('completed', 'closed') AND completed_at >= year_start)
    SELECT jsonb_build_object(
      'party', jsonb_build_object('id', c.id, 'name', app_private.pm_party_name(c), 'trade', c.trade, 'phone', c.phone),
      'open', (SELECT count(*) FROM jobs WHERE status NOT IN ('completed', 'closed', 'cancelled')),
      'done_this_year', (SELECT count(*) FROM done),
      'average_days', (SELECT round(avg(extract(epoch FROM completed_at - created_at) / 86400)::numeric, 1) FROM done),
      'jobs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'title', j.title, 'status', j.status, 'urgency', j.urgency,
          'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = j.pm_unit_id),
          'building', (SELECT coalesce(nullif(b.name_ar, ''), b.name_en) FROM public.app_pm_buildings b WHERE b.id = coalesce(j.building_id,
            (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = j.pm_unit_id))),
          'amount', (SELECT q.amount FROM public.app_pm_quotes q WHERE q.request_id = j.id AND q.status IN ('submitted', 'approved') ORDER BY q.version_no DESC LIMIT 1),
          'created_at', j.created_at, 'completed_at', j.completed_at)
          ORDER BY (j.status IN ('completed', 'closed', 'cancelled')), coalesce(j.completed_at, j.created_at) DESC), '[]'::jsonb) FROM jobs j),
      'bills', CASE WHEN money THEN (SELECT jsonb_build_object(
          'this_year', coalesce((SELECT sum(b.amount) FROM public.app_pm_bills b WHERE b.workspace_id = ws AND b.supplier_party_id = c.id
              AND b.status <> 'cancelled' AND b.bill_date >= date_trunc('year', app_private.pm_today()::timestamp)::date), 0),
          'unpaid', coalesce((SELECT sum(b.amount - b.paid) FROM public.app_pm_bills b WHERE b.workspace_id = ws AND b.supplier_party_id = c.id
              AND b.status = 'posted'), 0),
          'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'description', b.description, 'amount', b.amount, 'paid', b.paid,
              'status', b.status, 'bill_date', b.bill_date, 'request_id', b.request_id) ORDER BY b.bill_date DESC), '[]'::jsonb)
            FROM (SELECT * FROM public.app_pm_bills b WHERE b.workspace_id = ws AND b.supplier_party_id = c.id ORDER BY b.bill_date DESC LIMIT 100) b))) ELSE NULL END,
      'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'name', fi.original_name, 'kind', x.kind,
          'item_key', x.item_key, 'added_at', x.added_at, 'request_id', CASE WHEN x.entity = 'request' THEN x.entity_id END) ORDER BY x.added_at DESC), '[]'::jsonb)
        FROM public.app_pm_files x JOIN public.files fi ON fi.id = x.file_id
       WHERE x.workspace_id = ws AND x.removed_at IS NULL
         AND ((x.entity = 'party' AND x.entity_id = c.id) OR (x.entity = 'request' AND x.entity_id IN (SELECT id FROM jobs)))),
      'can', jsonb_build_object('money', money, 'maintenance', app_private.pm_holds('pm.maintenance.view'))));
END $$;

-- ---------------------------------------------------------------- the bill's split before saving
-- The same split and owner shares bill_save writes, for the form to show; writes nothing.
CREATE OR REPLACE FUNCTION public.app_pm_bill_split_preview(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); amt numeric; on_ date; parts jsonb; part jsonb; out_ jsonb := '[]'::jsonb;
  owners jsonb; bearer text := coalesce(nullif(p->>'borne_by', ''), 'owner');
BEGIN
  PERFORM app_private.pm_require('pm.finance.bill_preview');
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  amt := app_private.pm_money(p->>'amount'); on_ := app_private.pm_date(p->>'bill_date');
  IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
  IF on_ IS NULL THEN RAISE EXCEPTION 'bill_date: Choose the bill''s date' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(p->>'basis', '') NOT IN ('unit', 'equal', 'shares') THEN RAISE EXCEPTION 'bill_basis: Choose how the cost is split' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p->'units', '[]'::jsonb)) v
      WHERE NOT EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.id = app_private.lz_uuid(v) AND u.workspace_id = ws)) THEN
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  parts := app_private.pm_bill_split(amt, p->>'basis', coalesce(p->'units', '[]'::jsonb), on_);
  FOR part IN SELECT v FROM jsonb_array_elements(parts) v LOOP
    owners := CASE WHEN bearer = 'office' THEN '[]'::jsonb ELSE
      (SELECT coalesce(jsonb_agg(o || jsonb_build_object('name', (SELECT app_private.pm_party_name(z) FROM public.app_pm_parties z WHERE z.id = (o->>'party_id')::uuid))), '[]'::jsonb)
         FROM jsonb_array_elements(app_private.pm_owner_split((part->>'pm_unit_id')::uuid, on_, (part->>'amount')::numeric)) o) END;
    out_ := out_ || jsonb_build_array(part || jsonb_build_object(
      'label', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = (part->>'pm_unit_id')::uuid),
      'area', (SELECT app_private.pm_unit_facts(u)->>'area' FROM public.app_pm_units u WHERE u.id = (part->>'pm_unit_id')::uuid),
      'owners', owners));
  END LOOP;
  RETURN jsonb_build_object('amount', amt, 'basis', p->>'basis', 'borne_by', bearer, 'parts', out_);
END $$;

-- ---------------------------------------------------------------- bills learn who bears them
CREATE OR REPLACE FUNCTION public.app_pm_finance_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  b public.app_pm_bills; s public.app_pm_settlements; o public.app_pm_openings; l public.app_pm_leases; amt numeric; on_ date; parts jsonb; part jsonb; split jsonb; sp jsonb;
  lines jsonb := '[]'::jsonb; j uuid; bearer text := coalesce(nullif(p->>'borne_by', ''), 'owner'); why text := app_private.pm_text(p->>'reason', 500); per text; avail numeric; check_ jsonb; tenant uuid; d uuid; x jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_money_on();

  IF p_action = 'bill_save' THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    amt := app_private.pm_money(p->>'amount'); on_ := app_private.pm_date(p->>'bill_date');
    IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF on_ IS NULL THEN RAISE EXCEPTION 'bill_date: Choose the bill''s date' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = app_private.lz_uuid(p->>'supplier_party_id') AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'party_not_found: Choose the supplier' USING ERRCODE = 'WS404';
    END IF;
    IF coalesce(p->>'basis', '') NOT IN ('unit', 'equal', 'shares', 'custom') THEN RAISE EXCEPTION 'bill_basis: Choose how the cost is split' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_text(p->>'description', 500) IS NULL THEN RAISE EXCEPTION 'bill_description: Write what the bill is for' USING ERRCODE = 'WS422'; END IF;
    -- Who bears the bill (HQ process 10): the owner (deducted from their statement, as every bill
    -- before) or the office (a company expense). A repair's bill keeps its own route.
    IF bearer NOT IN ('owner', 'office') THEN RAISE EXCEPTION 'bill_bearer: Choose who bears the bill' USING ERRCODE = 'WS422'; END IF;
    IF bearer = 'office' THEN
      PERFORM app_private.pm_require('pm.finance.bill_office');
      IF app_private.lz_uuid(p->>'request_id') IS NOT NULL THEN
        RAISE EXCEPTION 'bill_bearer: A repair''s bill follows the repair''s cost bearer' USING ERRCODE = 'WS422';
      END IF;
    END IF;
    parts := app_private.pm_bill_split(amt, p->>'basis', coalesce(p->'units', '[]'::jsonb), on_);
    INSERT INTO public.app_pm_bills(workspace_id, supplier_party_id, request_id, number, description, amount, bill_date, basis, borne_by, created_by)
    VALUES (ws, app_private.lz_uuid(p->>'supplier_party_id'), app_private.lz_uuid(p->>'request_id'), app_private.pm_text(p->>'number', 60),
      app_private.pm_text(p->>'description', 500), amt, on_, p->>'basis', bearer, actor) RETURNING * INTO b;
    FOR part IN SELECT v FROM jsonb_array_elements(parts) v LOOP
      INSERT INTO public.app_pm_bill_parts(bill_id, pm_unit_id, amount, weight, denominator, owners)
      VALUES (b.id, (part->>'pm_unit_id')::uuid, (part->>'amount')::numeric, (part->>'weight')::numeric, (part->>'denominator')::numeric,
        CASE WHEN bearer = 'office' THEN '[]'::jsonb ELSE app_private.pm_owner_split((part->>'pm_unit_id')::uuid, on_, (part->>'amount')::numeric) END);
    END LOOP;
    PERFORM app_private.pm_log('bill', b.id, 'bill_drafted', NULL, jsonb_build_object('amount', amt, 'basis', p->>'basis', 'parts', parts, 'borne_by', bearer));
    RETURN jsonb_build_object('ok', true, 'id', b.id, 'parts', parts);
  END IF;

  IF p_action IN ('bill_post', 'bill_pay', 'bill_cancel') THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    SELECT * INTO b FROM public.app_pm_bills WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF b.id IS NULL THEN RAISE EXCEPTION 'bill_not_found: This bill is not available' USING ERRCODE = 'WS404'; END IF;
    IF p_action = 'bill_post' THEN
      -- Owed once, here; paying it later only settles what is owed (PM06).
      IF b.status <> 'draft' THEN RAISE EXCEPTION 'bill_state: Only a draft bill can be posted' USING ERRCODE = 'WS409'; END IF;
      IF b.borne_by = 'office' THEN
        -- A company expense: each unit's part is the office's, never an owner's.
        INSERT INTO public.app_pm_accounts(workspace_id, key, code, name_ar, name_en, kind)
        VALUES (ws, 'office_expense', '5100', 'مصروفات المكتب', 'Office expenses', 'expense') ON CONFLICT DO NOTHING;
        FOR part IN SELECT to_jsonb(bp) FROM public.app_pm_bill_parts bp WHERE bp.bill_id = b.id LOOP
          lines := lines || jsonb_build_array(jsonb_build_object('account', 'office_expense', 'pm_unit_id', part->>'pm_unit_id', 'debit', part->>'amount',
            'basis', jsonb_build_object('unit_weight', part->'weight', 'denominator', part->'denominator')));
        END LOOP;
      END IF;
      FOR part IN SELECT to_jsonb(bp) FROM public.app_pm_bill_parts bp WHERE bp.bill_id = b.id AND b.borne_by = 'owner' LOOP
        FOR sp IN SELECT v FROM jsonb_array_elements(part->'owners') v LOOP
          lines := lines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', sp->>'party_id', 'pm_unit_id', part->>'pm_unit_id',
            'debit', sp->>'amount', 'basis', sp || jsonb_build_object('unit_weight', part->'weight', 'denominator', part->'denominator')));
        END LOOP;
      END LOOP;
      lines := lines || jsonb_build_array(jsonb_build_object('account', 'supplier_payable', 'party_id', b.supplier_party_id, 'credit', b.amount));
      j := app_private.pm_post('bill', b.id, b.bill_date, b.description, lines);
      UPDATE public.app_pm_bills SET status = 'posted', journal_id = j, posted_by = actor, posted_at = now() WHERE id = b.id;
      PERFORM app_private.pm_log('bill', b.id, 'bill_posted', NULL, jsonb_build_object('journal_id', j));
    ELSIF p_action = 'bill_pay' THEN
      IF b.status <> 'posted' THEN RAISE EXCEPTION 'bill_state: Post the bill before paying it' USING ERRCODE = 'WS409'; END IF;
      amt := app_private.pm_money(p->>'amount'); on_ := coalesce(app_private.pm_date(p->>'paid_on'), app_private.pm_today());
      IF amt IS NULL OR amt <= 0 OR amt > b.amount - b.paid THEN RAISE EXCEPTION 'payment_over: The payment is more than what is left on this bill (%)', b.amount - b.paid USING ERRCODE = 'WS409'; END IF;
      -- An office bill is the company's own money: paid from the office's bank, never from client money.
      IF b.borne_by = 'office' THEN
        INSERT INTO public.app_pm_accounts(workspace_id, key, code, name_ar, name_en, kind)
        VALUES (ws, 'office_bank', '1120', 'حساب المكتب في البنك', 'Office''s own bank', 'asset') ON CONFLICT DO NOTHING;
      END IF;
      j := app_private.pm_post('bill_payment', gen_random_uuid(), on_, 'Bill payment', jsonb_build_array(
        jsonb_build_object('account', 'supplier_payable', 'party_id', b.supplier_party_id, 'debit', amt),
        jsonb_build_object('account', CASE WHEN b.borne_by = 'office' THEN 'office_bank' ELSE 'office_cash' END, 'credit', amt)), NULL, app_private.pm_text(p->>'request_id', 80));
      INSERT INTO public.app_pm_bill_payments(bill_id, amount, paid_on, reference, journal_id, created_by) VALUES (b.id, amt, on_, app_private.pm_text(p->>'reference', 120), j, actor);
      UPDATE public.app_pm_bills SET paid = paid + amt, status = CASE WHEN paid + amt = amount THEN 'paid' ELSE status END WHERE id = b.id;
      PERFORM app_private.pm_log('bill', b.id, 'bill_paid', NULL, jsonb_build_object('amount', amt, 'paid_on', on_));
    ELSE
      IF b.status <> 'draft' THEN RAISE EXCEPTION 'bill_state: A posted bill is corrected by an adjustment' USING ERRCODE = 'WS409'; END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_bills SET status = 'cancelled', cancel_reason = why WHERE id = b.id;
      PERFORM app_private.pm_log('bill', b.id, 'bill_cancelled', NULL, '{}', why);
    END IF;
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'settlement_propose' THEN
    PERFORM app_private.pm_require('pm.finance.settle');
    amt := app_private.pm_money(p->>'amount');
    avail := (app_private.pm_owner_position(app_private.lz_uuid(p->>'owner_party_id'))->>'available')::numeric;
    IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF amt > avail THEN RAISE EXCEPTION 'settlement_over: The owner can be paid % at most now', avail USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_pm_settlements(workspace_id, owner_party_id, amount, proposed_by) VALUES (ws, app_private.lz_uuid(p->>'owner_party_id'), amt, actor) RETURNING * INTO s;
    PERFORM app_private.pm_log('settlement', s.id, 'settlement_proposed', NULL, jsonb_build_object('owner', s.owner_party_id, 'amount', amt, 'available', avail));
    RETURN jsonb_build_object('ok', true, 'id', s.id);

  ELSIF p_action IN ('settlement_approve', 'settlement_record', 'settlement_cancel') THEN
    PERFORM app_private.pm_require('pm.finance.settle');
    SELECT * INTO s FROM public.app_pm_settlements WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF s.id IS NULL THEN RAISE EXCEPTION 'settlement_not_found: This settlement is not available' USING ERRCODE = 'WS404'; END IF;
    IF p_action = 'settlement_approve' THEN
      IF s.status <> 'proposed' THEN RAISE EXCEPTION 'settlement_state: Only a proposed settlement can be approved' USING ERRCODE = 'WS409'; END IF;
      -- Four eyes: whoever proposed it does not approve it.
      IF s.proposed_by = actor AND NOT app_private.is_system_owner() THEN RAISE EXCEPTION 'four_eyes: Someone else approves what you proposed' USING ERRCODE = 'WS403'; END IF;
      UPDATE public.app_pm_settlements SET status = 'approved', approved_by = actor, approved_at = now() WHERE id = s.id;
      PERFORM app_private.pm_log('settlement', s.id, 'settlement_approved', NULL, '{}');
    ELSIF p_action = 'settlement_record' THEN
      -- The company paid the owner from its bank; this records that payment, it sends nothing.
      IF s.status <> 'approved' THEN RAISE EXCEPTION 'settlement_state: Approve the settlement first' USING ERRCODE = 'WS409'; END IF;
      on_ := coalesce(app_private.pm_date(p->>'paid_on'), app_private.pm_today());
      IF app_private.pm_text(p->>'reference', 120) IS NULL THEN RAISE EXCEPTION 'payment_reference: Write the bank transfer''s reference' USING ERRCODE = 'WS422'; END IF;
      j := app_private.pm_post('settlement', s.id, on_, 'Owner settlement', jsonb_build_array(
        jsonb_build_object('account', 'owner_payable', 'party_id', s.owner_party_id, 'debit', s.amount),
        jsonb_build_object('account', 'office_cash', 'credit', s.amount)));
      UPDATE public.app_pm_settlements SET status = 'recorded', paid_on = on_, reference = app_private.pm_text(p->>'reference', 120), journal_id = j,
        recorded_by = actor, recorded_at = now() WHERE id = s.id;
      PERFORM app_private.pm_log('settlement', s.id, 'settlement_recorded', NULL, jsonb_build_object('paid_on', on_, 'reference', p->>'reference'));
    ELSE
      IF s.status NOT IN ('proposed', 'approved') THEN RAISE EXCEPTION 'settlement_state: A recorded settlement is corrected by an adjustment' USING ERRCODE = 'WS409'; END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_settlements SET status = 'cancelled', cancel_reason = why WHERE id = s.id;
      PERFORM app_private.pm_log('settlement', s.id, 'settlement_cancelled', NULL, '{}', why);
    END IF;
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'opening_add' THEN
    -- Balances carried over from before the system: entered, then signed off by someone else.
    PERFORM app_private.pm_require('pm.finance.manage');
    amt := app_private.pm_money(p->>'amount'); on_ := app_private.pm_date(p->>'as_of');
    IF amt IS NULL OR amt <= 0 OR on_ IS NULL THEN RAISE EXCEPTION 'opening_fields: Write the amount and the day it stood' USING ERRCODE = 'WS422'; END IF;
    IF coalesce(p->>'kind', '') NOT IN ('arrears', 'deposit', 'owner_balance') THEN RAISE EXCEPTION 'opening_kind: Choose the kind of balance' USING ERRCODE = 'WS422'; END IF;
    IF p->>'kind' IN ('arrears', 'deposit') AND NOT EXISTS (SELECT 1 FROM public.app_pm_leases z WHERE z.id = app_private.lz_uuid(p->>'lease_id') AND z.workspace_id = ws) THEN
      RAISE EXCEPTION 'lease_not_found: Choose the lease' USING ERRCODE = 'WS404';
    END IF;
    IF p->>'kind' = 'owner_balance' AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.id = app_private.lz_uuid(p->>'party_id') AND z.workspace_id = ws) THEN
      RAISE EXCEPTION 'party_not_found: Choose the owner' USING ERRCODE = 'WS404';
    END IF;
    INSERT INTO public.app_pm_openings(workspace_id, kind, lease_id, party_id, amount, as_of, note, created_by)
    VALUES (ws, p->>'kind', CASE WHEN p->>'kind' <> 'owner_balance' THEN app_private.lz_uuid(p->>'lease_id') END,
      CASE WHEN p->>'kind' = 'owner_balance' THEN app_private.lz_uuid(p->>'party_id') END, amt, on_, app_private.pm_text(p->>'note', 500), actor) RETURNING * INTO o;
    PERFORM app_private.pm_log('opening', o.id, 'opening_entered', NULL, to_jsonb(o) - 'workspace_id');
    RETURN jsonb_build_object('ok', true, 'id', o.id);

  ELSIF p_action = 'opening_signoff' THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    SELECT * INTO o FROM public.app_pm_openings WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF o.id IS NULL OR o.status <> 'draft' THEN RAISE EXCEPTION 'opening_state: This balance is not waiting for sign-off' USING ERRCODE = 'WS409'; END IF;
    IF o.created_by = actor AND NOT app_private.is_system_owner() THEN RAISE EXCEPTION 'four_eyes: Someone else signs off what you entered' USING ERRCODE = 'WS403'; END IF;
    IF o.kind = 'arrears' THEN
      INSERT INTO public.app_pm_dues(workspace_id, lease_id, kind, due_on, amount) VALUES (ws, o.lease_id, 'opening', o.as_of, o.amount) RETURNING id INTO d;
      j := app_private.pm_post_due(d, o.as_of);
    ELSIF o.kind = 'deposit' THEN
      SELECT * INTO l FROM public.app_pm_leases WHERE id = o.lease_id;
      j := app_private.pm_post('opening', o.id, o.as_of, 'Opening deposit', jsonb_build_array(
        jsonb_build_object('account', 'office_cash', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', o.amount),
        jsonb_build_object('account', 'deposits_held', 'party_id', app_private.pm_tenant_of(l.id), 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', o.amount)));
    ELSE
      j := app_private.pm_post('opening', o.id, o.as_of, 'Opening owner balance', jsonb_build_array(
        jsonb_build_object('account', 'office_cash', 'debit', o.amount),
        jsonb_build_object('account', 'owner_payable', 'party_id', o.party_id, 'credit', o.amount)));
    END IF;
    UPDATE public.app_pm_openings SET status = 'signed_off', signed_by = actor, signed_at = now(), journal_id = j WHERE id = o.id;
    PERFORM app_private.pm_log('opening', o.id, 'opening_signed_off', NULL, jsonb_build_object('journal_id', j));
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'accrue_dues' THEN
    -- Rent that has fallen due goes into the books: the tenants owe it, the owners are owed it.
    PERFORM app_private.pm_require('pm.finance.manage');
    on_ := coalesce(app_private.pm_date(p->>'until'), app_private.pm_today());
    IF on_ > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    amt := 0;
    FOR d IN SELECT du.id FROM public.app_pm_dues du WHERE du.workspace_id = ws AND du.cancelled_at IS NULL AND du.posted_journal_id IS NULL AND du.due_on <= on_
        ORDER BY du.due_on, du.id LOOP
      PERFORM app_private.pm_post_due(d, (SELECT due_on FROM public.app_pm_dues WHERE id = d));
      amt := amt + 1;
    END LOOP;
    PERFORM app_private.pm_log('period', ws, 'dues_accrued', NULL, jsonb_build_object('until', on_, 'dues', amt));
    RETURN jsonb_build_object('ok', true, 'accrued', amt);

  ELSIF p_action = 'period_close' THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    per := p->>'period';
    IF coalesce(per, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'period_value: Choose a month' USING ERRCODE = 'WS422'; END IF;
    IF (per || '-01')::date + interval '1 month' > app_private.pm_today() THEN RAISE EXCEPTION 'period_not_over: A month closes after it ends' USING ERRCODE = 'WS409'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_dues du WHERE du.workspace_id = ws AND du.cancelled_at IS NULL AND du.posted_journal_id IS NULL
        AND du.due_on < (per || '-01')::date + interval '1 month') THEN
      RAISE EXCEPTION 'dues_not_accrued: Put the rent due in this month into the books first' USING ERRCODE = 'WS409';
    END IF;
    check_ := app_private.pm_reconcile();
    IF NOT (check_->>'ok')::boolean THEN RAISE EXCEPTION 'reconciliation_failed: Fix what the reconciliation shows before closing' USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_pm_periods(workspace_id, period, status, closed_by, package) VALUES (ws, per, 'closed', actor, check_)
    ON CONFLICT (workspace_id, period) DO UPDATE SET status = 'closed', closed_by = actor, closed_at = now(), package = check_;
    PERFORM app_private.pm_log('period', ws, 'period_closed', NULL, jsonb_build_object('period', per));
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'period_reopen' THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    per := p->>'period';
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why the month reopens' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_periods SET status = 'reopened', reopened_by = actor, reopened_at = now(), reopen_reason = why WHERE workspace_id = ws AND period = per AND status = 'closed';
    IF NOT FOUND THEN RAISE EXCEPTION 'period_state: This month is not closed' USING ERRCODE = 'WS409'; END IF;
    PERFORM app_private.pm_log('period', ws, 'period_reopened', NULL, jsonb_build_object('period', per), why);
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'adjust' THEN
    -- A correction found after posting: a balanced entry of its own, with a reason (PM18).
    PERFORM app_private.pm_require('pm.finance.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why' USING ERRCODE = 'WS422'; END IF;
    on_ := coalesce(app_private.pm_date(p->>'posted_on'), app_private.pm_today());
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb)) v LOOP
      IF (x->>'debit') IS NOT NULL AND app_private.pm_money(x->>'debit') IS NULL OR (x->>'credit') IS NOT NULL AND app_private.pm_money(x->>'credit') IS NULL THEN
        RAISE EXCEPTION 'payment_amount: Write the amounts in SAR, with at most two decimals' USING ERRCODE = 'WS422';
      END IF;
    END LOOP;
    j := app_private.pm_post('adjustment', NULL, on_, why, coalesce(p->'lines', '[]'::jsonb), NULL, app_private.pm_text(p->>'request_id', 80));
    PERFORM app_private.pm_log('journal', j, 'adjustment_posted', NULL, jsonb_build_object('lines', p->'lines'), why);
    RETURN jsonb_build_object('ok', true, 'id', j);

  ELSIF p_action = 'statement_issue' THEN
    PERFORM app_private.pm_require('pm.finance.view');
    x := public.app_pm_owner_statement(app_private.lz_uuid(p->>'owner_party_id'), app_private.pm_date(p->>'from'), app_private.pm_date(p->>'to'));
    INSERT INTO public.app_pm_statements(workspace_id, owner_party_id, period_from, period_to, version_no, snapshot, issued_by)
    VALUES (ws, app_private.lz_uuid(p->>'owner_party_id'), app_private.pm_date(p->>'from'), app_private.pm_date(p->>'to'),
      (SELECT coalesce(max(version_no), 0) + 1 FROM public.app_pm_statements z WHERE z.owner_party_id = app_private.lz_uuid(p->>'owner_party_id')
        AND z.period_from = app_private.pm_date(p->>'from') AND z.period_to = app_private.pm_date(p->>'to')), x, actor) RETURNING id INTO d;
    PERFORM app_private.pm_log('statement', d, 'statement_issued', NULL, jsonb_build_object('owner', p->>'owner_party_id', 'from', p->>'from', 'to', p->>'to'));
    RETURN jsonb_build_object('ok', true, 'id', d);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_finance(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); after_ text := f->>'after';
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  RETURN jsonb_build_object(
    'balances', (SELECT coalesce(jsonb_agg(jsonb_build_object('account', a.key, 'code', a.code, 'name_ar', a.name_ar, 'name_en', a.name_en, 'kind', a.kind,
        'debit', coalesce(t.d, 0), 'credit', coalesce(t.c, 0)) ORDER BY a.code), '[]'::jsonb)
      FROM public.app_pm_accounts a LEFT JOIN (SELECT jl.account, sum(jl.debit) d, sum(jl.credit) c FROM public.app_pm_journal_lines jl
        JOIN public.app_pm_journals j ON j.id = jl.journal_id WHERE j.workspace_id = app_private.pm_ws() GROUP BY jl.account) t ON t.account = a.key
      WHERE a.workspace_id = app_private.pm_ws()),
    -- Keyset pages of 200: the page ends with the cursor of its last row.
    'journals', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'posted_on', j.posted_on, 'source', j.source, 'source_id', j.source_id, 'memo', j.memo,
        'reverses', j.reverses_id, 'cursor', j.posted_on::text || '|' || j.id::text,
        'lines', (SELECT jsonb_agg(jsonb_build_object('account', l.account, 'party_id', l.party_id, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id)
          FROM public.app_pm_journal_lines l WHERE l.journal_id = j.id)) ORDER BY j.posted_on DESC, j.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.app_pm_journals j WHERE j.workspace_id = app_private.pm_ws()
             AND (after_ IS NULL OR (j.posted_on::text || '|' || j.id::text) < after_) ORDER BY j.posted_on DESC, j.id DESC LIMIT 200) j),
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'position', app_private.pm_owner_position(p.id))
        ORDER BY app_private.pm_party_name(p)), '[]'::jsonb)
      FROM public.app_pm_parties p WHERE p.workspace_id = app_private.pm_ws() AND EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p.id)),
    'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'description', b.description, 'amount', b.amount, 'paid', b.paid,
        'bill_date', b.bill_date, 'basis', b.basis, 'borne_by', b.borne_by, 'status', b.status, 'supplier', (SELECT app_private.pm_party_name(s) FROM public.app_pm_parties s WHERE s.id = b.supplier_party_id),
        'request_id', b.request_id, 'parts', (SELECT jsonb_agg(jsonb_build_object('pm_unit_id', bp.pm_unit_id, 'amount', bp.amount, 'weight', bp.weight,
          'denominator', bp.denominator, 'owners', bp.owners)) FROM public.app_pm_bill_parts bp WHERE bp.bill_id = b.id)) ORDER BY b.bill_date DESC), '[]'::jsonb)
      FROM public.app_pm_bills b WHERE b.workspace_id = app_private.pm_ws() AND (b.status IN ('draft', 'posted') OR b.bill_date > app_private.pm_today() - 90)),
    'settlements', (SELECT coalesce(jsonb_agg((to_jsonb(s) - 'workspace_id') || jsonb_build_object('owner', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = s.owner_party_id))
        ORDER BY s.proposed_at DESC), '[]'::jsonb) FROM public.app_pm_settlements s WHERE s.workspace_id = app_private.pm_ws()),
    'openings', (SELECT coalesce(jsonb_agg(to_jsonb(o) - 'workspace_id' ORDER BY o.created_at DESC), '[]'::jsonb) FROM public.app_pm_openings o WHERE o.workspace_id = app_private.pm_ws()),
    'periods', (SELECT coalesce(jsonb_agg(jsonb_build_object('period', x.period, 'status', x.status, 'closed_at', x.closed_at, 'reopened_at', x.reopened_at,
        'reopen_reason', x.reopen_reason) ORDER BY x.period DESC), '[]'::jsonb) FROM public.app_pm_periods x WHERE x.workspace_id = app_private.pm_ws()),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.finance.manage'), 'settle', app_private.pm_holds('pm.finance.settle'),
      'bill_office', app_private.pm_holds('pm.finance.bill_office'), 'bill_preview', app_private.pm_holds('pm.finance.bill_preview'),
      'statement_pdf', app_private.pm_holds('pm.finance.statement_pdf')));
END $$;

-- ---------------------------------------------------------------- the statement's PDF
-- The PDF is drawn from this read, so its own key is checked here, not only in the browser. The same statement
-- the screen shows (app_pm_owner_statement keeps its pm.finance.view check), stamped with when it was read.
CREATE OR REPLACE FUNCTION public.app_pm_owner_statement_pdf(p_owner uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.finance.statement_pdf');
  RETURN public.app_pm_owner_statement(p_owner, p_from, p_to);
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public.app_pm_request_notes(uuid), public.app_pm_request_note_add(uuid, text, text, text),
  public.app_pm_contractor_work(uuid), public.app_pm_bill_split_preview(jsonb), public.app_pm_owner_statement_pdf(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_request_notes(uuid), public.app_pm_request_note_add(uuid, text, text, text),
  public.app_pm_contractor_work(uuid), public.app_pm_bill_split_preview(jsonb), public.app_pm_owner_statement_pdf(uuid, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
