-- Property management: owner statement → owner payment, and closing a month, one flow each (owner rule 13,
-- 6 Dec 2026; study pm-osool-ui-study, "fragmented operations" rows 6 and 10).
--
-- * An owner payment can carry the issued statement it pays (app_pm_settlements.statement_id), so the statement
--   shows its payment and the payment its statement. A statement has at most one live (not cancelled) payment.
--   A payment proposed from a statement is at most the statement's closing balance and, as every payment, at
--   most what the owner can be paid now.
-- * Approving and recording the bank transfer are one step for the approver (app_pm_owner_payment_action
--   'approve_record'), under a key of its own, pm.finance.settle_approve. It is seeded to every role that holds
--   pm.finance.settle today, so no one's access changes; the owner can then give proposing and approving to
--   different roles. pm.finance.settle now reads "Propose owner payments".
-- * The table enforces it on every path (trigger pm_settlement_duties): a payment becomes approved or recorded
--   only by someone holding pm.finance.settle_approve, and never by whoever proposed it (system owners excepted,
--   as before). The earlier settlement_approve / settlement_record actions keep working for those people.
-- * Reads: an owner's issued statements with their payment (app_pm_owner_statements); one payment flow by
--   statement or by payment (app_pm_owner_payment); a month's close state (app_pm_month_close):
--   the due rent still out of the books, the reconciliation, and whether the month is closed. Closing itself
--   stays app_pm_finance_action 'accrue_dues' / 'period_close' / 'period_reopen', which already check all of it.
--
-- Additive and backward compatible: one nullable column, one partial unique index, one trigger, one key, seven new
-- functions (four public, three private); app_pm_finance_action and app_pm_finance are unchanged. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('pm.finance.settle_approve', 'property', false, false, 'Approve owner payments and record their bank transfer (someone else proposes them)',
  'اعتماد دفعات الملاك وتسجيل تحويلها البنكي (يقترحها شخص آخر)', 24)
ON CONFLICT (key) DO NOTHING;
UPDATE public.app_permission_catalog
   SET label_en = 'Propose owner payments (another person approves and records them)', label_ar = 'اقتراح دفعات الملاك (يعتمدها ويسجلها شخص آخر)'
 WHERE key = 'pm.finance.settle';

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT m.role_id, 'pm.finance.settle_approve', 'all'
  FROM public.app_workspace_role_permissions m
  JOIN public.app_workspace_roles r ON r.id = m.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'property'
 WHERE m.permission_key = 'pm.finance.settle'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- the statement a payment pays
ALTER TABLE public.app_pm_settlements ADD COLUMN IF NOT EXISTS statement_id uuid REFERENCES public.app_pm_statements(id);
CREATE UNIQUE INDEX IF NOT EXISTS app_pm_settlements_statement_live ON public.app_pm_settlements(statement_id)
  WHERE statement_id IS NOT NULL AND status <> 'cancelled';

-- ---------------------------------------------------------------- separation of duties, on every path
CREATE OR REPLACE FUNCTION app_private.pm_settlement_duties() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE actor uuid := app_private.pm_actor();
BEGIN
  -- Server jobs and migrations run without a signed-in person; a person is always checked.
  IF actor IS NULL THEN RETURN NEW; END IF;
  IF NEW.status IN ('approved', 'recorded') AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT app_private.pm_holds('pm.finance.settle_approve') THEN
      RAISE EXCEPTION 'permission_required: pm.finance.settle_approve' USING ERRCODE = 'WS403';
    END IF;
    -- Whoever proposed it neither approves it nor records its transfer, even after someone else approved it.
    IF OLD.proposed_by = actor AND NOT app_private.is_system_owner() THEN
      RAISE EXCEPTION 'four_eyes: Someone else approves what you proposed' USING ERRCODE = 'WS403';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pm_settlement_duties ON public.app_pm_settlements;
CREATE TRIGGER pm_settlement_duties BEFORE UPDATE ON public.app_pm_settlements
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_settlement_duties();

-- ---------------------------------------------------------------- rows
CREATE OR REPLACE FUNCTION app_private.pm_settlement_row(s public.app_pm_settlements) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'owner_party_id', s.owner_party_id, 'statement_id', s.statement_id, 'amount', s.amount, 'status', s.status,
    'proposed_by', s.proposed_by, 'proposed_at', s.proposed_at, 'proposer', app_private.pm_user_name(s.proposed_by),
    'approved_by', s.approved_by, 'approved_at', s.approved_at, 'approver', app_private.pm_user_name(s.approved_by),
    'recorded_by', s.recorded_by, 'recorded_at', s.recorded_at, 'recorder', app_private.pm_user_name(s.recorded_by),
    'paid_on', s.paid_on, 'reference', s.reference, 'journal_id', s.journal_id, 'cancel_reason', s.cancel_reason) $$;

-- An issued statement as a list row: its period, version, closing balance and its live payment, if any.
CREATE OR REPLACE FUNCTION app_private.pm_statement_row(st public.app_pm_statements) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', st.id, 'owner_party_id', st.owner_party_id, 'from', st.period_from, 'to', st.period_to, 'version_no', st.version_no,
    'issued_at', st.issued_at, 'issuer', app_private.pm_user_name(st.issued_by), 'closing', coalesce((st.snapshot->>'closing')::numeric, 0),
    'payment', (SELECT app_private.pm_settlement_row(s) FROM public.app_pm_settlements s WHERE s.statement_id = st.id AND s.status <> 'cancelled' LIMIT 1)) $$;

-- ---------------------------------------------------------------- reads
CREATE OR REPLACE FUNCTION public.app_pm_owner_statements(p_owner uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws();
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_parties WHERE id = p_owner AND workspace_id = ws) THEN
    RAISE EXCEPTION 'party_not_found: Choose the owner' USING ERRCODE = 'WS404';
  END IF;
  RETURN jsonb_build_object('statements', (SELECT coalesce(jsonb_agg(app_private.pm_statement_row(st) ORDER BY st.issued_at DESC, st.version_no DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.app_pm_statements z WHERE z.owner_party_id = p_owner AND z.workspace_id = ws ORDER BY z.issued_at DESC, z.version_no DESC LIMIT 100) st));
END $$;

-- One owner payment flow, by its statement or by the payment: the issued statement (its saved values), the
-- payment and every earlier one on the statement, the owner's position now, and what the reader may do.
CREATE OR REPLACE FUNCTION public.app_pm_owner_payment(p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); st public.app_pm_statements; s public.app_pm_settlements; owner_ uuid;
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  IF p->>'settlement_id' IS NOT NULL THEN
    SELECT * INTO s FROM public.app_pm_settlements WHERE id = app_private.lz_uuid(p->>'settlement_id') AND workspace_id = ws;
    IF s.id IS NULL THEN RAISE EXCEPTION 'settlement_not_found: This settlement is not available' USING ERRCODE = 'WS404'; END IF;
    SELECT * INTO st FROM public.app_pm_statements WHERE id = s.statement_id AND workspace_id = ws;
  ELSE
    SELECT * INTO st FROM public.app_pm_statements WHERE id = app_private.lz_uuid(p->>'statement_id') AND workspace_id = ws;
    IF st.id IS NULL THEN RAISE EXCEPTION 'statement_not_found: This statement is not available' USING ERRCODE = 'WS404'; END IF;
    SELECT * INTO s FROM public.app_pm_settlements WHERE statement_id = st.id AND status <> 'cancelled';
  END IF;
  owner_ := coalesce(st.owner_party_id, s.owner_party_id);
  RETURN jsonb_build_object(
    'owner', (SELECT jsonb_build_object('id', o.id, 'name', app_private.pm_party_name(o)) FROM public.app_pm_parties o WHERE o.id = owner_),
    'statement', CASE WHEN st.id IS NULL THEN NULL ELSE app_private.pm_statement_row(st) || jsonb_build_object('values', st.snapshot - 'position') END,
    'settlement', CASE WHEN s.id IS NULL THEN NULL ELSE app_private.pm_settlement_row(s) END,
    'earlier', CASE WHEN st.id IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(app_private.pm_settlement_row(z) ORDER BY z.proposed_at DESC), '[]'::jsonb)
      FROM public.app_pm_settlements z WHERE z.statement_id = st.id AND z.status = 'cancelled') END,
    'position', app_private.pm_owner_position(owner_),
    'can', jsonb_build_object('settle', app_private.pm_holds('pm.finance.settle'), 'settle_approve', app_private.pm_holds('pm.finance.settle_approve'),
      'system_owner', app_private.is_system_owner()));
END $$;

-- The reconciliation with each difference named, so the person can open the record and correct it (findings
-- UI-R1-03, BW-R1-04): a journal by its date and memo, a lease by its number and unit, a receipt by its date, amount
-- and lease, a bill by its number or description and supplier. The checks and their results are pm_reconcile's own.
CREATE OR REPLACE FUNCTION app_private.pm_reconcile_named() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r jsonb := app_private.pm_reconcile(); ws uuid := app_private.pm_ws();
BEGIN
  RETURN r || jsonb_build_object('checks', (SELECT coalesce(jsonb_agg(c || jsonb_build_object('exceptions', (
    SELECT coalesce(jsonb_agg(CASE
      WHEN c->>'check' = 'journals_balance' THEN (SELECT jsonb_build_object('kind', 'journal', 'id', j.id, 'on', j.posted_on, 'memo', j.memo)
        FROM public.app_pm_journals j WHERE j.id = app_private.lz_uuid(e #>> '{}') AND j.workspace_id = ws)
      WHEN c->>'check' = 'receipts_posted' THEN (SELECT jsonb_build_object('kind', 'receipt', 'id', rc.id, 'lease_id', rc.lease_id, 'on', rc.received_on,
          'amount', rc.amount, 'number', l.number, 'unit', app_private.pm_unit_facts(u)->>'label')
        FROM public.app_pm_receipts rc JOIN public.app_pm_leases l ON l.id = rc.lease_id JOIN public.app_pm_units u ON u.id = l.pm_unit_id
        WHERE rc.id = app_private.lz_uuid(e #>> '{}') AND rc.workspace_id = ws)
      WHEN c->>'check' = 'supplier_bills' THEN (SELECT jsonb_build_object('kind', 'bill', 'id', b.id, 'number', b.number, 'memo', b.description,
          'on', b.bill_date, 'amount', b.amount, 'supplier', (SELECT app_private.pm_party_name(s) FROM public.app_pm_parties s WHERE s.id = b.supplier_party_id))
        FROM public.app_pm_bills b WHERE b.id = app_private.lz_uuid(e #>> '{}') AND b.workspace_id = ws)
      ELSE (SELECT jsonb_build_object('kind', 'lease', 'id', l.id, 'number', l.number, 'unit', app_private.pm_unit_facts(u)->>'label',
          'ledger', e->'ledger', 'dues', e->'dues')
        FROM public.app_pm_leases l JOIN public.app_pm_units u ON u.id = l.pm_unit_id
        WHERE l.id = app_private.lz_uuid(CASE WHEN jsonb_typeof(e) = 'object' THEN e->>'lease_id' ELSE e #>> '{}' END) AND l.workspace_id = ws)
    END) FILTER (WHERE e IS NOT NULL), '[]'::jsonb)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c->'exceptions') = 'array' THEN c->'exceptions' ELSE '[]'::jsonb END) e)) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(r->'checks') WITH ORDINALITY AS z(c, ord)));
END $$;

-- The Reconcile page reads the same named differences; its checks and refusals are unchanged.
CREATE OR REPLACE FUNCTION public.app_pm_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  RETURN app_private.pm_reconcile_named();
END $$;

-- A month's close, read in one place: whether it has ended, the due rent still out of the books up to the day booking
-- can reach (its last day, or today while it runs; period_close refuses while any is up to its last day), the
-- reconciliation with its differences named (period_close refuses while it fails), and its state.
CREATE OR REPLACE FUNCTION public.app_pm_month_close(p_period text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws(); first_ date; last_ date; x public.app_pm_periods;
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  IF coalesce(p_period, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'period_value: Choose a month' USING ERRCODE = 'WS422'; END IF;
  first_ := (p_period || '-01')::date;
  last_ := (first_ + interval '1 month')::date - 1;
  SELECT * INTO x FROM public.app_pm_periods WHERE workspace_id = ws AND period = p_period;
  RETURN jsonb_build_object(
    'period', p_period, 'from', first_, 'to', last_, 'today', app_private.pm_today(), 'over', last_ < app_private.pm_today(),
    'status', coalesce(x.status, 'open'), 'closed_at', x.closed_at, 'closer', app_private.pm_user_name(x.closed_by),
    'reopened_at', x.reopened_at, 'reopener', app_private.pm_user_name(x.reopened_by), 'reopen_reason', x.reopen_reason,
    'unbooked', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(du.amount), 0), 'first_due', min(du.due_on), 'last_due', max(du.due_on))
      FROM public.app_pm_dues du WHERE du.workspace_id = ws AND du.cancelled_at IS NULL AND du.posted_journal_id IS NULL
        AND du.due_on <= least(last_, app_private.pm_today())),
    'booked', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(du.amount), 0))
      FROM public.app_pm_dues du WHERE du.workspace_id = ws AND du.cancelled_at IS NULL AND du.posted_journal_id IS NOT NULL AND du.due_on BETWEEN first_ AND last_),
    'reconcile', app_private.pm_reconcile_named(),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.finance.manage')));
END $$;

-- ---------------------------------------------------------------- writes
CREATE OR REPLACE FUNCTION public.app_pm_owner_payment_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  st public.app_pm_statements; s public.app_pm_settlements; amt numeric; avail numeric; closing numeric; on_ date; j uuid;
  why text := app_private.pm_text(p->>'reason', 500); ref text := app_private.pm_text(p->>'reference', 120);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'propose' THEN
    -- From an issued statement: the payment it pays, at most its closing balance and what can be paid now.
    PERFORM app_private.pm_require('pm.finance.settle');
    PERFORM app_private.pm_money_on();
    SELECT * INTO st FROM public.app_pm_statements WHERE id = app_private.lz_uuid(p->>'statement_id') AND workspace_id = ws FOR UPDATE;
    IF st.id IS NULL THEN RAISE EXCEPTION 'statement_not_found: This statement is not available' USING ERRCODE = 'WS404'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_settlements z WHERE z.statement_id = st.id AND z.status <> 'cancelled') THEN
      RAISE EXCEPTION 'statement_paid: This statement already has an owner payment' USING ERRCODE = 'WS409';
    END IF;
    amt := app_private.pm_money(p->>'amount');
    IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    closing := coalesce((st.snapshot->>'closing')::numeric, 0);
    IF amt > closing THEN RAISE EXCEPTION 'settlement_over_statement: The statement''s closing balance is %', closing USING ERRCODE = 'WS409'; END IF;
    -- One owner's proposals one at a time, so two of them never pass the same "can be paid now".
    PERFORM 1 FROM public.app_pm_parties WHERE id = st.owner_party_id FOR UPDATE;
    avail := (app_private.pm_owner_position(st.owner_party_id)->>'available')::numeric;
    IF amt > avail THEN RAISE EXCEPTION 'settlement_over: The owner can be paid % at most now', avail USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_pm_settlements(workspace_id, owner_party_id, amount, proposed_by, statement_id)
    VALUES (ws, st.owner_party_id, amt, actor, st.id) RETURNING * INTO s;
    PERFORM app_private.pm_log('settlement', s.id, 'settlement_proposed', NULL,
      jsonb_build_object('owner', s.owner_party_id, 'amount', amt, 'available', avail, 'statement_id', st.id, 'closing', closing));
    PERFORM app_private.pm_log('statement', st.id, 'settlement_proposed', NULL, jsonb_build_object('settlement_id', s.id, 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'id', s.id);

  ELSIF p_action IN ('approve_record', 'cancel') THEN
    IF p_action = 'approve_record' THEN
      PERFORM app_private.pm_require('pm.finance.settle_approve');
    ELSIF NOT app_private.pm_holds('pm.finance.settle') THEN
      PERFORM app_private.pm_require('pm.finance.settle_approve');
    ELSE
      PERFORM app_private.pm_require('pm.finance.settle');
    END IF;
    PERFORM app_private.pm_money_on();
    SELECT * INTO s FROM public.app_pm_settlements WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF s.id IS NULL THEN RAISE EXCEPTION 'settlement_not_found: This settlement is not available' USING ERRCODE = 'WS404'; END IF;
    IF s.status NOT IN ('proposed', 'approved') THEN RAISE EXCEPTION 'settlement_state: Only a proposed settlement can be approved' USING ERRCODE = 'WS409'; END IF;

    IF p_action = 'approve_record' THEN
      -- Four eyes: whoever proposed it does not approve it. Approving and recording the company's bank transfer
      -- are one step; it records a payment the company made, it sends nothing.
      IF s.proposed_by = actor AND NOT app_private.is_system_owner() THEN
        RAISE EXCEPTION 'four_eyes: Someone else approves what you proposed' USING ERRCODE = 'WS403';
      END IF;
      IF ref IS NULL THEN RAISE EXCEPTION 'payment_reference: Write the bank transfer''s reference' USING ERRCODE = 'WS422'; END IF;
      on_ := coalesce(app_private.pm_date(p->>'paid_on'), app_private.pm_today());
      IF on_ > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
      -- What can be paid now is checked again when the money goes out: a bill posted or a receipt reversed since the
      -- proposal may have lowered it. The position's pending total already holds this payment back, so it is taken
      -- out of that total, and the parts are used unclamped (its "available" never goes below 0).
      PERFORM 1 FROM public.app_pm_parties WHERE id = s.owner_party_id FOR UPDATE;
      SELECT (x->>'payable')::numeric - (x->>'uncollected')::numeric - (x->>'reserve')::numeric - ((x->>'settlements_pending')::numeric - s.amount)
        INTO avail FROM app_private.pm_owner_position(s.owner_party_id) x;
      IF s.amount > avail THEN RAISE EXCEPTION 'settlement_over: The owner can be paid % at most now', greatest(avail, 0) USING ERRCODE = 'WS409'; END IF;
      j := app_private.pm_post('settlement', s.id, on_, 'Owner settlement', jsonb_build_array(
        jsonb_build_object('account', 'owner_payable', 'party_id', s.owner_party_id, 'debit', s.amount),
        jsonb_build_object('account', 'office_cash', 'credit', s.amount)));
      UPDATE public.app_pm_settlements SET status = 'recorded', approved_by = coalesce(approved_by, actor), approved_at = coalesce(approved_at, now()),
        paid_on = on_, reference = ref, journal_id = j, recorded_by = actor, recorded_at = now() WHERE id = s.id;
      IF s.status = 'proposed' THEN PERFORM app_private.pm_log('settlement', s.id, 'settlement_approved', NULL, '{}'); END IF;
      PERFORM app_private.pm_log('settlement', s.id, 'settlement_recorded', NULL, jsonb_build_object('paid_on', on_, 'reference', ref, 'journal_id', j));
      IF s.statement_id IS NOT NULL THEN
        PERFORM app_private.pm_log('statement', s.statement_id, 'settlement_recorded', NULL, jsonb_build_object('settlement_id', s.id, 'paid_on', on_));
      END IF;
      RETURN jsonb_build_object('ok', true, 'id', s.id, 'journal_id', j);
    END IF;

    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_settlements SET status = 'cancelled', cancel_reason = why WHERE id = s.id;
    PERFORM app_private.pm_log('settlement', s.id, 'settlement_cancelled', NULL, '{}', why);
    IF s.statement_id IS NOT NULL THEN
      PERFORM app_private.pm_log('statement', s.statement_id, 'settlement_cancelled', NULL, jsonb_build_object('settlement_id', s.id), why);
    END IF;
    RETURN jsonb_build_object('ok', true, 'id', s.id);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

-- A saved bill names each of its units with its building (finding BW-D-04): the units of that bill only, for anyone who
-- reads finance, so a finance reader without the portfolio permission sees names, never ids. Read only.
CREATE OR REPLACE FUNCTION public.app_pm_bill_units(p_bill uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.pm_ws();
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  IF NOT EXISTS (SELECT 1 FROM public.app_pm_bills WHERE id = p_bill AND workspace_id = ws) THEN
    RAISE EXCEPTION 'bill_not_found: This bill is not available' USING ERRCODE = 'WS404';
  END IF;
  RETURN jsonb_build_object('units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'label', x.facts->>'label',
      'building', x.facts#>>'{building,name}', 'building_en', x.facts#>>'{building,name_en}') ORDER BY x.facts->>'label', u.id), '[]'::jsonb)
    FROM public.app_pm_units u CROSS JOIN LATERAL (SELECT app_private.pm_unit_facts(u) AS facts) x
    WHERE u.workspace_id = ws AND u.id IN (SELECT bp.pm_unit_id FROM public.app_pm_bill_parts bp WHERE bp.bill_id = p_bill)));
END $$;

REVOKE ALL ON FUNCTION app_private.pm_settlement_duties(), app_private.pm_settlement_row(public.app_pm_settlements),
  app_private.pm_statement_row(public.app_pm_statements), app_private.pm_reconcile_named() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_owner_statements(uuid), public.app_pm_owner_payment(jsonb),
  public.app_pm_month_close(text), public.app_pm_owner_payment_action(text, jsonb), public.app_pm_bill_units(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_owner_statements(uuid), public.app_pm_owner_payment(jsonb),
  public.app_pm_month_close(text), public.app_pm_owner_payment_action(text, jsonb), public.app_pm_bill_units(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
