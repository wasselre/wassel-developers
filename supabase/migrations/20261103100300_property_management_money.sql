-- Property management, stage 3: rent and owner money (owner, 2026-11-02; docs/property-management.md).
--
-- SWITCHED OFF. Every function here refuses with rent_off until Settings turn rent on,
-- and that switch needs a written note of who approved the posting rules (the plan: real
-- rent is never tracked before an accountant has set the books). Nothing moves money:
-- the app keeps records and evidence, and a settlement records a payment the company made
-- from its own bank.
--
-- The proposed rules, for the accountant to confirm or change:
-- * Rent is accrued when it falls due (or earlier, when paid early): the tenant owes it and
--   the owners are owed it, split by their shares on that day (PM08).
-- * A receipt is evidence until a person with pm.rent.verify verifies it. Verifying
--   allocates it (oldest first unless chosen), moves the tenant's balance, and charges the
--   management fee under the terms in force on the day it was received (PM05), with VAT on
--   the fee at the rate the terms set. A receipt the owner took in their own bank moves the
--   balances without any cash at the office (PM21). What is left over is the tenant's credit.
-- * Every journal balances (checked when it is written and again at commit). Posted
--   entries never change: a correction is a reversing entry linked to the original.
-- * The same payment cannot be recorded twice: request ids (retries, PM19) and external
--   payment keys (PM03) are unique, and a duplicate is logged, not posted.
-- * Supplier bills are owed when posted and paid separately (PM06). A shared cost is split
--   with the rounding kept so the parts add up exactly (PM07), and the split is stored with
--   its basis and denominator so later changes do not move it (PM08).
-- * A closed month refuses new entries dated in it, unless reopened with a reason (PM20).
-- * Reconciliation checks every row, never a sample, and fails when the tenant ledger and
--   the journals disagree even if every journal balances (PM16, PM17).
--
-- Additive and backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- the chart and the journals
CREATE TABLE public.app_pm_accounts (
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  key text NOT NULL CHECK (key ~ '^[a-z_]{2,40}$'),
  code text NOT NULL CHECK (code ~ '^[0-9]{3,8}$'),
  name_ar text NOT NULL, name_en text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('asset', 'liability', 'income', 'expense')),
  PRIMARY KEY (workspace_id, key));
INSERT INTO public.app_pm_accounts(workspace_id, key, code, name_ar, name_en, kind)
SELECT w.id, v.key, v.code, v.ar, v.en, v.kind FROM public.app_workspaces w, (VALUES
  ('office_cash', '1110', 'أموال العملاء في البنك', 'Client money at the bank', 'asset'),
  ('tenant_receivable', '1200', 'مستحقات المستأجرين', 'Owed by tenants', 'asset'),
  ('owner_payable', '2100', 'مستحق للملاك', 'Owed to owners', 'liability'),
  ('deposits_held', '2200', 'تأمينات محتجزة', 'Deposits held', 'liability'),
  ('supplier_payable', '2300', 'مستحق للموردين', 'Owed to suppliers', 'liability'),
  ('vat_payable', '2400', 'ضريبة القيمة المضافة المستحقة', 'VAT payable', 'liability'),
  ('tenant_credit', '2500', 'أرصدة دائنة للمستأجرين', 'Tenant credit', 'liability'),
  ('fee_income', '4100', 'أتعاب الإدارة', 'Management fees', 'income')
) v(key, code, ar, en, kind) WHERE w.kind = 'property'
ON CONFLICT DO NOTHING;

CREATE TABLE public.app_pm_periods (
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status text NOT NULL DEFAULT 'closed' CHECK (status IN ('closed', 'reopened')),
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  package jsonb NOT NULL DEFAULT '{}',
  reopened_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reopened_at timestamptz,
  reopen_reason text CHECK (char_length(reopen_reason) <= 500),
  PRIMARY KEY (workspace_id, period));

CREATE TABLE public.app_pm_journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  posted_on date NOT NULL,
  source text NOT NULL CHECK (source IN ('due', 'receipt', 'fee', 'bill', 'bill_payment', 'deposit_settlement', 'settlement', 'opening', 'credit', 'reversal', 'adjustment', 'fixed_fee')),
  source_id uuid,
  memo text CHECK (char_length(memo) <= 500),
  reverses_id uuid REFERENCES public.app_pm_journals(id),
  request_id text CHECK (char_length(request_id) BETWEEN 8 AND 80),
  posted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
-- One posting per event; a reversal is its own event.
CREATE UNIQUE INDEX app_pm_journals_event ON public.app_pm_journals(workspace_id, source, source_id) WHERE source_id IS NOT NULL AND source <> 'adjustment';
CREATE UNIQUE INDEX app_pm_journals_reversed ON public.app_pm_journals(reverses_id) WHERE reverses_id IS NOT NULL;
CREATE UNIQUE INDEX app_pm_journals_request ON public.app_pm_journals(workspace_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX app_pm_journals_day ON public.app_pm_journals(workspace_id, posted_on, id);

CREATE TABLE public.app_pm_journal_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journal_id uuid NOT NULL REFERENCES public.app_pm_journals(id),
  account text NOT NULL,
  party_id uuid REFERENCES public.app_pm_parties(id),
  pm_unit_id uuid REFERENCES public.app_pm_units(id),
  lease_id uuid REFERENCES public.app_pm_leases(id),
  debit numeric(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  -- The share and population a split used, kept with the line (PM08).
  basis jsonb,
  CHECK ((debit > 0) <> (credit > 0)));
CREATE INDEX app_pm_journal_lines_journal ON public.app_pm_journal_lines(journal_id);
CREATE INDEX app_pm_journal_lines_party ON public.app_pm_journal_lines(account, party_id);
CREATE INDEX app_pm_journal_lines_lease ON public.app_pm_journal_lines(lease_id) WHERE lease_id IS NOT NULL;

CREATE FUNCTION app_private.pm_journal_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'journal_immutable: A posted entry is corrected by a new entry, never changed' USING ERRCODE = 'WS403'; END $$;
CREATE TRIGGER app_pm_journals_immutable BEFORE UPDATE OR DELETE ON public.app_pm_journals FOR EACH ROW EXECUTE FUNCTION app_private.pm_journal_immutable();
CREATE TRIGGER app_pm_journal_lines_immutable BEFORE UPDATE OR DELETE ON public.app_pm_journal_lines FOR EACH ROW EXECUTE FUNCTION app_private.pm_journal_immutable();

-- The final word at commit: every journal touched in the transaction balances.
CREATE FUNCTION app_private.pm_journal_balanced() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d numeric; c numeric;
BEGIN
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO d, c FROM public.app_pm_journal_lines WHERE journal_id = NEW.journal_id;
  IF d <> c OR d = 0 THEN RAISE EXCEPTION 'journal_unbalanced: Debits % and credits % differ', d, c USING ERRCODE = 'WS422'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER app_pm_journal_lines_balanced AFTER INSERT ON public.app_pm_journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app_private.pm_journal_balanced();

-- ---------------------------------------------------------------- dues, receipts, allocations
CREATE TABLE public.app_pm_dues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  version_id uuid REFERENCES public.app_pm_lease_versions(id),
  kind text NOT NULL CHECK (kind IN ('rent', 'service', 'vat', 'deposit', 'opening')),
  period_from date,
  period_to date,
  due_on date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  allocated numeric(14,2) NOT NULL DEFAULT 0 CHECK (allocated >= 0),
  posted_journal_id uuid REFERENCES public.app_pm_journals(id),
  cancelled_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (allocated <= amount));
CREATE UNIQUE INDEX app_pm_dues_period ON public.app_pm_dues(lease_id, kind, period_from) WHERE cancelled_at IS NULL AND period_from IS NOT NULL;
CREATE INDEX app_pm_dues_open ON public.app_pm_dues(lease_id, due_on) WHERE cancelled_at IS NULL;

CREATE TABLE public.app_pm_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  received_on date NOT NULL,
  method text NOT NULL CHECK (method IN ('bank_transfer', 'cash', 'cheque', 'pos', 'sadad', 'ejar', 'owner_direct', 'other')),
  reference text CHECK (char_length(reference) <= 120),
  -- The bank's or provider's own id for the payment: the same payment twice is one receipt.
  external_key text CHECK (char_length(external_key) BETWEEN 3 AND 120),
  -- The device's id for this request: a retry after a dropped connection is one receipt.
  request_id text CHECK (char_length(request_id) BETWEEN 8 AND 80),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'tenant_upload', 'bank_statement', 'import')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected', 'reversed')),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  note text CHECK (char_length(note) <= 1000));
CREATE UNIQUE INDEX app_pm_receipts_external ON public.app_pm_receipts(workspace_id, external_key) WHERE external_key IS NOT NULL;
CREATE UNIQUE INDEX app_pm_receipts_request ON public.app_pm_receipts(workspace_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX app_pm_receipts_lease ON public.app_pm_receipts(lease_id, received_on);

CREATE TABLE public.app_pm_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid REFERENCES public.app_pm_receipts(id),
  -- Credit applied later comes from the tenant's credit, not one receipt.
  credit_journal_id uuid REFERENCES public.app_pm_journals(id),
  due_id uuid NOT NULL REFERENCES public.app_pm_dues(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reversed_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_pm_allocations_receipt ON public.app_pm_allocations(receipt_id);
CREATE INDEX app_pm_allocations_due ON public.app_pm_allocations(due_id);

-- The final guarantee beside the row locks: a receipt never covers more than it brought,
-- and a due is never paid past its amount (PM04).
CREATE FUNCTION app_private.pm_allocation_ceiling() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE used numeric; cap numeric;
BEGIN
  IF NEW.receipt_id IS NOT NULL THEN
    SELECT coalesce(sum(amount), 0) INTO used FROM public.app_pm_allocations WHERE receipt_id = NEW.receipt_id AND reversed_at IS NULL;
    SELECT amount INTO cap FROM public.app_pm_receipts WHERE id = NEW.receipt_id;
    IF used > cap THEN RAISE EXCEPTION 'receipt_over_allocated: The receipt covers % at most', cap USING ERRCODE = 'WS409'; END IF;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO used FROM public.app_pm_allocations WHERE due_id = NEW.due_id AND reversed_at IS NULL;
  SELECT amount INTO cap FROM public.app_pm_dues WHERE id = NEW.due_id;
  IF used > cap THEN RAISE EXCEPTION 'due_over_allocated: The due is % at most', cap USING ERRCODE = 'WS409'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER app_pm_allocations_ceiling AFTER INSERT ON public.app_pm_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app_private.pm_allocation_ceiling();

-- The fee charged on a receipt, with the terms it was charged under (PM05).
CREATE TABLE public.app_pm_fees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  receipt_id uuid NOT NULL REFERENCES public.app_pm_receipts(id),
  terms_id uuid REFERENCES public.app_pm_agreement_terms(id),
  base numeric(14,2) NOT NULL CHECK (base >= 0),
  percent numeric(6,3) NOT NULL,
  fee numeric(14,2) NOT NULL CHECK (fee >= 0),
  vat_percent numeric(5,2) NOT NULL,
  vat numeric(14,2) NOT NULL CHECK (vat >= 0),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  reversed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX app_pm_fees_receipt ON public.app_pm_fees(receipt_id) WHERE reversed_at IS NULL;

CREATE TABLE public.app_pm_promises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  promised_on date NOT NULL,
  note text CHECK (char_length(note) <= 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'kept', 'broken', 'cancelled')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz);

CREATE TABLE public.app_pm_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  lease_id uuid NOT NULL REFERENCES public.app_pm_leases(id),
  due_id uuid REFERENCES public.app_pm_dues(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'withdrawn')),
  resolution text CHECK (char_length(resolution) <= 1000),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz);

-- ---------------------------------------------------------------- bills, shared costs, settlements, openings, statements
CREATE TABLE public.app_pm_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  supplier_party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  -- The repair it pays for (stage 4), when it is one.
  request_id uuid,
  number text CHECK (char_length(number) <= 60),
  description text NOT NULL CHECK (char_length(description) BETWEEN 2 AND 500),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  bill_date date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('unit', 'equal', 'shares', 'custom')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'paid', 'cancelled')),
  paid numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  posted_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500),
  CHECK (paid <= amount));

-- How a bill is split, frozen when it is made (PM07, PM08).
CREATE TABLE public.app_pm_bill_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.app_pm_bills(id) ON DELETE CASCADE,
  pm_unit_id uuid NOT NULL REFERENCES public.app_pm_units(id),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  weight numeric NOT NULL,
  denominator numeric NOT NULL,
  -- The owners' shares on the bill's date, kept with it.
  owners jsonb NOT NULL);

CREATE TABLE public.app_pm_bill_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.app_pm_bills(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL,
  reference text CHECK (char_length(reference) <= 120),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.app_pm_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  owner_party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'recorded', 'cancelled')),
  proposed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  proposed_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  paid_on date,
  reference text CHECK (char_length(reference) <= 120),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz,
  cancel_reason text CHECK (char_length(cancel_reason) <= 500));

CREATE TABLE public.app_pm_openings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  kind text NOT NULL CHECK (kind IN ('arrears', 'deposit', 'owner_balance')),
  lease_id uuid REFERENCES public.app_pm_leases(id),
  party_id uuid REFERENCES public.app_pm_parties(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  as_of date NOT NULL,
  note text CHECK (char_length(note) <= 500),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed_off', 'cancelled')),
  journal_id uuid REFERENCES public.app_pm_journals(id),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  signed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  signed_at timestamptz,
  CHECK ((kind IN ('arrears', 'deposit')) = (lease_id IS NOT NULL)),
  CHECK (kind <> 'owner_balance' OR party_id IS NOT NULL));

CREATE TABLE public.app_pm_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  owner_party_id uuid NOT NULL REFERENCES public.app_pm_parties(id),
  period_from date NOT NULL,
  period_to date NOT NULL,
  version_no integer NOT NULL,
  snapshot jsonb NOT NULL,
  issued_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_party_id, period_from, period_to, version_no));

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['app_pm_accounts', 'app_pm_periods', 'app_pm_journals', 'app_pm_journal_lines', 'app_pm_dues', 'app_pm_receipts',
    'app_pm_allocations', 'app_pm_fees', 'app_pm_promises', 'app_pm_disputes', 'app_pm_bills', 'app_pm_bill_parts', 'app_pm_bill_payments',
    'app_pm_settlements', 'app_pm_openings', 'app_pm_statements'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  REVOKE ALL ON SEQUENCE public.app_pm_journal_lines_id_seq FROM PUBLIC, anon, authenticated;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.pm_money_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false) THEN
    RAISE EXCEPTION 'rent_off: Rent and owner money stay off until the accountant approves the rules' USING ERRCODE = 'WS409';
  END IF;
END $$;

CREATE FUNCTION app_private.pm_period_open(p_on date) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_pm_periods WHERE workspace_id = app_private.pm_ws() AND period = to_char(p_on, 'YYYY-MM') AND status = 'closed') THEN
    RAISE EXCEPTION 'period_closed: % is closed; reopen it with a reason first', to_char(p_on, 'YYYY-MM') USING ERRCODE = 'WS409';
  END IF;
END $$;

-- Writes one balanced journal. Lines: [{"account","party_id","pm_unit_id","lease_id","debit","credit","basis"}];
-- zero lines are dropped. Refuses a closed month and anything that does not balance.
CREATE FUNCTION app_private.pm_post(p_source text, p_source_id uuid, p_on date, p_memo text, p_lines jsonb,
  p_reverses uuid DEFAULT NULL, p_request text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE j uuid; d numeric; c numeric; ln jsonb;
BEGIN
  PERFORM app_private.pm_period_open(p_on);
  SELECT coalesce(sum(round(coalesce((x->>'debit')::numeric, 0), 2)), 0), coalesce(sum(round(coalesce((x->>'credit')::numeric, 0), 2)), 0) INTO d, c
    FROM jsonb_array_elements(p_lines) x;
  IF d <> c OR d = 0 THEN RAISE EXCEPTION 'journal_unbalanced: Debits % and credits % differ', d, c USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_pm_journals(workspace_id, posted_on, source, source_id, memo, reverses_id, request_id, posted_by)
  VALUES (app_private.pm_ws(), p_on, p_source, p_source_id, left(p_memo, 500), p_reverses, p_request, app_private.pm_actor()) RETURNING id INTO j;
  FOR ln IN SELECT x FROM jsonb_array_elements(p_lines) x WHERE round(coalesce((x->>'debit')::numeric, 0), 2) > 0 OR round(coalesce((x->>'credit')::numeric, 0), 2) > 0 LOOP
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_accounts a WHERE a.workspace_id = app_private.pm_ws() AND a.key = ln->>'account') THEN
      RAISE EXCEPTION 'unknown_account: %', ln->>'account' USING ERRCODE = 'WS422';
    END IF;
    INSERT INTO public.app_pm_journal_lines(journal_id, account, party_id, pm_unit_id, lease_id, debit, credit, basis)
    VALUES (j, ln->>'account', (ln->>'party_id')::uuid, (ln->>'pm_unit_id')::uuid, (ln->>'lease_id')::uuid,
      round(coalesce((ln->>'debit')::numeric, 0), 2), round(coalesce((ln->>'credit')::numeric, 0), 2), ln->'basis');
  END LOOP;
  RETURN j;
END $$;

-- A reversing entry for a journal, dated p_on (its own month must be open).
CREATE FUNCTION app_private.pm_reverse(p_journal uuid, p_on date, p_memo text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN app_private.pm_post('reversal', p_journal, p_on, p_memo,
    (SELECT jsonb_agg(jsonb_build_object('account', l.account, 'party_id', l.party_id, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.lease_id,
       'debit', l.credit, 'credit', l.debit, 'basis', l.basis)) FROM public.app_pm_journal_lines l WHERE l.journal_id = p_journal), p_journal);
END $$;

-- Splits an amount over a unit's owners on a day by their shares, to the halala, with
-- the remainder on the largest share so the parts add up exactly.
CREATE FUNCTION app_private.pm_owner_split(p_unit uuid, p_on date, p_amount numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE owners jsonb := app_private.pm_unit_owners(p_unit, p_on); total numeric; parts jsonb := '[]'::jsonb; o jsonb; given numeric := 0; n integer := 0; cnt integer;
BEGIN
  cnt := jsonb_array_length(owners);
  IF cnt = 0 THEN RAISE EXCEPTION 'no_owner_on_date: No owner is recorded for this unit on %', p_on USING ERRCODE = 'WS409'; END IF;
  SELECT sum((x->>'share')::numeric) INTO total FROM jsonb_array_elements(owners) x;
  -- owners come largest share first, so the last one gets the remainder
  FOR o IN SELECT x FROM jsonb_array_elements(owners) x ORDER BY (x->>'share')::numeric, x->>'party_id' LOOP
    n := n + 1;
    IF n < cnt THEN
      parts := parts || jsonb_build_array(jsonb_build_object('party_id', o->>'party_id', 'share', (o->>'share')::numeric, 'total_share', total,
        'amount', round(p_amount * (o->>'share')::numeric / total, 2)));
      given := given + round(p_amount * (o->>'share')::numeric / total, 2);
    ELSE
      parts := parts || jsonb_build_array(jsonb_build_object('party_id', o->>'party_id', 'share', (o->>'share')::numeric, 'total_share', total,
        'amount', p_amount - given));
    END IF;
  END LOOP;
  RETURN parts;
END $$;

CREATE FUNCTION app_private.pm_tenant_of(p_lease uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT lp.party_id FROM public.app_pm_lease_parties lp WHERE lp.lease_id = p_lease AND lp.role = 'tenant' ORDER BY lp.party_id LIMIT 1 $$;

-- Accrues a due: the tenant owes it, and the owners (or VAT, or the deposit account) are owed it.
CREATE FUNCTION app_private.pm_post_due(p_due uuid, p_on date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE d public.app_pm_dues; l public.app_pm_leases; tenant uuid; lines jsonb; j uuid; part jsonb;
BEGIN
  SELECT * INTO d FROM public.app_pm_dues WHERE id = p_due FOR UPDATE;
  IF d.posted_journal_id IS NOT NULL THEN RETURN d.posted_journal_id; END IF;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = d.lease_id;
  tenant := app_private.pm_tenant_of(l.id);
  lines := jsonb_build_array(jsonb_build_object('account', 'tenant_receivable', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', d.amount));
  IF d.kind = 'deposit' THEN
    lines := lines || jsonb_build_array(jsonb_build_object('account', 'deposits_held', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', d.amount));
  ELSIF d.kind = 'vat' THEN
    lines := lines || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', d.amount));
  ELSE
    FOR part IN SELECT x FROM jsonb_array_elements(app_private.pm_owner_split(l.pm_unit_id, coalesce(d.period_from, d.due_on), d.amount)) x LOOP
      lines := lines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', part->>'party_id', 'pm_unit_id', l.pm_unit_id,
        'lease_id', l.id, 'credit', part->>'amount', 'basis', part));
    END LOOP;
  END IF;
  j := app_private.pm_post('due', d.id, p_on, d.kind || ' ' || coalesce(d.period_from::text, d.due_on::text), lines);
  UPDATE public.app_pm_dues SET posted_journal_id = j WHERE id = d.id;
  RETURN j;
END $$;

-- The rent schedule from the lease's approved version. Dues already paid from an earlier
-- version stay; unpaid ones from its start on are cancelled (reversed if accrued).
CREATE FUNCTION app_private.pm_dues_generate(p_lease uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; v public.app_pm_lease_versions; months integer; p_from date; p_to date; end_x date; amt numeric; made integer := 0; d record;
  svc numeric; k integer := 0;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease FOR UPDATE;
  SELECT * INTO v FROM public.app_pm_lease_versions WHERE id = l.current_version_id;
  IF v.id IS NULL OR v.status <> 'approved' THEN RAISE EXCEPTION 'version_state: The lease has no approved version' USING ERRCODE = 'WS409'; END IF;
  FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = l.id AND cancelled_at IS NULL AND version_id IS DISTINCT FROM v.id
      AND kind <> 'opening' AND allocated = 0 AND coalesce(period_from, due_on) >= v.starts_on LOOP
    IF d.posted_journal_id IS NOT NULL THEN PERFORM app_private.pm_reverse(d.posted_journal_id, greatest(app_private.pm_today(), d.due_on), 'Superseded by a new lease version'); END IF;
    UPDATE public.app_pm_dues SET cancelled_at = now(), cancel_reason = 'Superseded by version ' || v.version_no WHERE id = d.id;
  END LOOP;
  months := CASE v.payment_cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 12 END;
  end_x := v.ends_on + 1;
  p_from := v.starts_on;
  WHILE p_from < end_x LOOP
    p_to := least((p_from + make_interval(months => months))::date, end_x) - 1;
    amt := CASE WHEN (p_from + make_interval(months => months))::date <= end_x THEN round(v.annual_rent * months / 12, 2)
                ELSE round(v.annual_rent * (p_to - p_from + 1) / 365, 2) END;
    svc := CASE WHEN v.service_charge = 0 THEN 0 WHEN (p_from + make_interval(months => months))::date <= end_x THEN round(v.service_charge * months / 12, 2)
                ELSE round(v.service_charge * (p_to - p_from + 1) / 365, 2) END;
    IF NOT EXISTS (SELECT 1 FROM public.app_pm_dues x WHERE x.lease_id = l.id AND x.kind = 'rent' AND x.period_from = p_from AND x.cancelled_at IS NULL) AND amt > 0 THEN
      INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'rent', p_from, p_to, p_from, amt);
      made := made + 1;
      IF coalesce(v.vat_percent, 0) > 0 AND round(amt * v.vat_percent / 100, 2) > 0 THEN
        INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'vat', p_from, p_to, p_from, round(amt * v.vat_percent / 100, 2));
        made := made + 1;
      END IF;
    END IF;
    IF svc > 0 AND NOT EXISTS (SELECT 1 FROM public.app_pm_dues x WHERE x.lease_id = l.id AND x.kind = 'service' AND x.period_from = p_from AND x.cancelled_at IS NULL) THEN
      INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'service', p_from, p_to, p_from, svc);
      made := made + 1;
    END IF;
    k := k + 1;
    p_from := (v.starts_on + make_interval(months => months * k))::date;
  END LOOP;
  IF v.deposit > 0 AND NOT EXISTS (SELECT 1 FROM public.app_pm_dues x WHERE x.lease_id = l.id AND x.kind = 'deposit' AND x.cancelled_at IS NULL) THEN
    INSERT INTO public.app_pm_dues(workspace_id, lease_id, version_id, kind, period_from, period_to, due_on, amount) VALUES (l.workspace_id, l.id, v.id, 'deposit', v.starts_on, v.starts_on, v.starts_on, v.deposit);
    made := made + 1;
  END IF;
  PERFORM app_private.pm_log('lease', l.id, 'schedule_made', l.pm_unit_id, jsonb_build_object('version_no', v.version_no, 'dues', made));
  RETURN made;
END $$;

-- Allocates an amount to a lease's open dues, oldest first, or as chosen. Returns the
-- allocations made; the caller posts them. Locks each due it touches.
CREATE FUNCTION app_private.pm_allocate(p_lease uuid, p_receipt uuid, p_credit_journal uuid, p_amount numeric, p_choice jsonb, p_on date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE left_ numeric := p_amount; d public.app_pm_dues; take numeric; out jsonb := '[]'::jsonb; ch jsonb;
BEGIN
  IF p_choice IS NOT NULL AND jsonb_typeof(p_choice) = 'array' AND jsonb_array_length(p_choice) > 0 THEN
    FOR ch IN SELECT x FROM jsonb_array_elements(p_choice) x LOOP
      SELECT * INTO d FROM public.app_pm_dues WHERE id = (ch->>'due_id')::uuid AND lease_id = p_lease AND cancelled_at IS NULL FOR UPDATE;
      IF d.id IS NULL THEN RAISE EXCEPTION 'due_not_found: One of the chosen dues is not on this lease' USING ERRCODE = 'WS404'; END IF;
      take := app_private.pm_money(ch->>'amount');
      IF take IS NULL OR take <= 0 OR take > d.amount - d.allocated OR take > left_ THEN RAISE EXCEPTION 'allocation_amount: Check the amounts allocated' USING ERRCODE = 'WS422'; END IF;
      PERFORM app_private.pm_post_due(d.id, least(d.due_on, p_on));
      INSERT INTO public.app_pm_allocations(receipt_id, credit_journal_id, due_id, amount, created_by) VALUES (p_receipt, p_credit_journal, d.id, take, app_private.pm_actor());
      UPDATE public.app_pm_dues SET allocated = allocated + take WHERE id = d.id;
      out := out || jsonb_build_array(jsonb_build_object('due_id', d.id, 'kind', d.kind, 'amount', take, 'period_from', d.period_from));
      left_ := left_ - take;
    END LOOP;
  ELSE
    FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = p_lease AND cancelled_at IS NULL AND allocated < amount
        ORDER BY due_on, CASE kind WHEN 'opening' THEN 0 WHEN 'deposit' THEN 1 WHEN 'rent' THEN 2 WHEN 'vat' THEN 3 ELSE 4 END, id FOR UPDATE LOOP
      EXIT WHEN left_ <= 0;
      take := least(left_, d.amount - d.allocated);
      PERFORM app_private.pm_post_due(d.id, least(d.due_on, p_on));
      INSERT INTO public.app_pm_allocations(receipt_id, credit_journal_id, due_id, amount, created_by) VALUES (p_receipt, p_credit_journal, d.id, take, app_private.pm_actor());
      UPDATE public.app_pm_dues SET allocated = allocated + take WHERE id = d.id;
      out := out || jsonb_build_array(jsonb_build_object('due_id', d.id, 'kind', d.kind, 'amount', take, 'period_from', d.period_from));
      left_ := left_ - take;
    END LOOP;
  END IF;
  RETURN out;
END $$;

-- Verifies a receipt: allocate, post, charge the fee under the terms in force that day.
CREATE FUNCTION app_private.pm_receipt_verify(p_receipt uuid, p_choice jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_receipts; l public.app_pm_leases; tenant uuid; allocs jsonb; a jsonb; lines jsonb; rentbase numeric := 0; used numeric := 0; j uuid;
  terms jsonb; pct numeric; vatp numeric; fee numeric; vat numeric; fid uuid; part jsonb; feelines jsonb := '[]'::jsonb; split jsonb; d public.app_pm_dues;
BEGIN
  SELECT * INTO r FROM public.app_pm_receipts WHERE id = p_receipt FOR UPDATE;
  SELECT * INTO l FROM public.app_pm_leases WHERE id = r.lease_id;
  tenant := app_private.pm_tenant_of(l.id);
  terms := app_private.pm_unit_agreement(l.pm_unit_id, r.received_on)->'terms';
  IF r.method <> 'owner_direct' AND (terms IS NULL OR NOT coalesce((terms->>'can_collect_rent')::boolean, false)) THEN
    RAISE EXCEPTION 'no_collection_authority: No active agreement lets the office collect rent for this unit' USING ERRCODE = 'WS409';
  END IF;
  allocs := app_private.pm_allocate(l.id, r.id, NULL, r.amount, p_choice, r.received_on);
  -- Cash in (or the owners' own banks), the tenant's balance down, any rest is their credit.
  IF r.method = 'owner_direct' THEN
    FOR part IN SELECT x FROM jsonb_array_elements(app_private.pm_owner_split(l.pm_unit_id, r.received_on, r.amount)) x LOOP
      lines := coalesce(lines, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', part->>'party_id',
        'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', part->>'amount', 'basis', part || '{"owner_direct":true}'::jsonb));
    END LOOP;
  ELSE
    lines := jsonb_build_array(jsonb_build_object('account', 'office_cash', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'debit', r.amount));
  END IF;
  FOR a IN SELECT x FROM jsonb_array_elements(allocs) x LOOP
    used := used + (a->>'amount')::numeric;
    IF a->>'kind' IN ('rent', 'opening') THEN rentbase := rentbase + (a->>'amount')::numeric; END IF;
  END LOOP;
  IF used > 0 THEN
    lines := lines || jsonb_build_array(jsonb_build_object('account', 'tenant_receivable', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', used));
  END IF;
  IF r.amount - used > 0 THEN
    lines := lines || jsonb_build_array(jsonb_build_object('account', 'tenant_credit', 'party_id', tenant, 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', r.amount - used));
  END IF;
  j := app_private.pm_post('receipt', r.id, r.received_on, 'Receipt ' || coalesce(r.reference, r.id::text), lines);
  UPDATE public.app_pm_receipts SET status = 'verified', journal_id = j, decided_by = app_private.pm_actor(), decided_at = now() WHERE id = r.id;
  -- The fee on rent collected, charged to the owners by share, with VAT on the fee.
  IF terms IS NOT NULL AND terms->>'fee_basis' = 'percent_of_collected' AND rentbase > 0 THEN
    pct := (terms->>'fee_percent')::numeric;
    IF terms->>'vat_percent' IS NULL THEN RAISE EXCEPTION 'vat_not_set: The agreement''s terms do not say what VAT the fee carries' USING ERRCODE = 'WS409'; END IF;
    vatp := (terms->>'vat_percent')::numeric;
    fee := round(rentbase * pct / 100, 2);
    vat := round(fee * vatp / 100, 2);
    IF fee > 0 THEN
      split := app_private.pm_owner_split(l.pm_unit_id, r.received_on, fee + vat);
      FOR part IN SELECT x FROM jsonb_array_elements(split) x LOOP
        feelines := feelines || jsonb_build_array(jsonb_build_object('account', 'owner_payable', 'party_id', part->>'party_id', 'pm_unit_id', l.pm_unit_id,
          'lease_id', l.id, 'debit', part->>'amount', 'basis', part));
      END LOOP;
      feelines := feelines || jsonb_build_array(jsonb_build_object('account', 'fee_income', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', fee));
      IF vat > 0 THEN feelines := feelines || jsonb_build_array(jsonb_build_object('account', 'vat_payable', 'pm_unit_id', l.pm_unit_id, 'lease_id', l.id, 'credit', vat)); END IF;
      INSERT INTO public.app_pm_fees(workspace_id, receipt_id, terms_id, base, percent, fee, vat_percent, vat)
      VALUES (r.workspace_id, r.id, (terms->>'id')::uuid, rentbase, pct, fee, vatp, vat) RETURNING id INTO fid;
      UPDATE public.app_pm_fees SET journal_id = app_private.pm_post('fee', fid, r.received_on, 'Management fee ' || pct || '%', feelines) WHERE id = fid;
    END IF;
  END IF;
  PERFORM app_private.pm_log('receipt', r.id, 'receipt_verified', l.pm_unit_id, jsonb_build_object('amount', r.amount, 'allocated', used, 'fee', fee, 'vat', vat, 'percent', pct));
  RETURN jsonb_build_object('allocated', used, 'credit', r.amount - used, 'fee', coalesce(fee, 0), 'vat', coalesce(vat, 0), 'allocations', allocs);
END $$;

-- A lease's balance from the operational rows (what the tenant ledger must agree with).
CREATE FUNCTION app_private.pm_lease_balance(p_lease uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'due_now', coalesce((SELECT sum(amount - allocated) FROM public.app_pm_dues WHERE lease_id = p_lease AND cancelled_at IS NULL AND due_on <= app_private.pm_today()), 0),
    'overdue', coalesce((SELECT sum(amount - allocated) FROM public.app_pm_dues WHERE lease_id = p_lease AND cancelled_at IS NULL AND due_on < app_private.pm_today()), 0),
    'scheduled', coalesce((SELECT sum(amount - allocated) FROM public.app_pm_dues WHERE lease_id = p_lease AND cancelled_at IS NULL), 0),
    'credit', coalesce((SELECT sum(credit - debit) FROM public.app_pm_journal_lines WHERE lease_id = p_lease AND account = 'tenant_credit'), 0),
    'disputed', coalesce((SELECT sum(amount) FROM public.app_pm_disputes WHERE lease_id = p_lease AND status = 'open'), 0),
    'promised', coalesce((SELECT sum(amount) FROM public.app_pm_promises WHERE lease_id = p_lease AND status = 'open'), 0),
    'pending_receipts', coalesce((SELECT sum(amount) FROM public.app_pm_receipts WHERE lease_id = p_lease AND status = 'pending'), 0)) $$;

-- ---------------------------------------------------------------- reads
CREATE FUNCTION public.app_pm_rent(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); lease uuid := app_private.lz_uuid(f->>'lease');
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  RETURN jsonb_build_object(
    'leases', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
        'tenant', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(l.id)),
        'has_schedule', EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL),
        'balance', app_private.pm_lease_balance(l.id)) ORDER BY l.number), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('approved', 'active', 'ended', 'terminated')
        AND (lease IS NULL OR l.id = lease) AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'dues', CASE WHEN lease IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'period_from', d.period_from,
        'period_to', d.period_to, 'due_on', d.due_on, 'amount', d.amount, 'allocated', d.allocated, 'left', d.amount - d.allocated, 'posted', d.posted_journal_id IS NOT NULL,
        'cancelled', d.cancelled_at IS NOT NULL, 'cancel_reason', d.cancel_reason) ORDER BY d.due_on, d.kind), '[]'::jsonb)
      FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id WHERE d.lease_id = lease AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'receipts', CASE WHEN lease IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'received_on', r.received_on,
        'method', r.method, 'reference', r.reference, 'status', r.status, 'source', r.source, 'decision_reason', r.decision_reason,
        'recorded_by', app_private.pm_user_name(r.recorded_by), 'decided_by', app_private.pm_user_name(r.decided_by),
        'fee', (SELECT jsonb_build_object('percent', fe.percent, 'fee', fe.fee, 'vat', fe.vat) FROM public.app_pm_fees fe WHERE fe.receipt_id = r.id AND fe.reversed_at IS NULL),
        'evidence', (SELECT count(*) FROM public.app_pm_files x WHERE x.entity = 'receipt' AND x.entity_id = r.id AND x.removed_at IS NULL)) ORDER BY r.received_on DESC, r.recorded_at DESC), '[]'::jsonb)
      FROM public.app_pm_receipts r JOIN public.app_pm_leases l ON l.id = r.lease_id WHERE r.lease_id = lease AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'promises', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'amount', x.amount, 'promised_on', x.promised_on, 'note', x.note,
        'status', x.status) ORDER BY x.promised_on), '[]'::jsonb) FROM public.app_pm_promises x JOIN public.app_pm_leases l ON l.id = x.lease_id
      WHERE x.workspace_id = app_private.pm_ws() AND (lease IS NULL OR x.lease_id = lease) AND (lease IS NOT NULL OR x.status = 'open')
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'disputes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'due_id', x.due_id, 'amount', x.amount, 'reason', x.reason,
        'status', x.status, 'resolution', x.resolution) ORDER BY x.created_at), '[]'::jsonb) FROM public.app_pm_disputes x JOIN public.app_pm_leases l ON l.id = x.lease_id
      WHERE x.workspace_id = app_private.pm_ws() AND (lease IS NULL OR x.lease_id = lease) AND (lease IS NOT NULL OR x.status = 'open')
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'can', jsonb_build_object('record', app_private.pm_holds('pm.rent.record'), 'verify', app_private.pm_holds('pm.rent.verify')));
END $$;

-- Who to remind, worked out now from the rows as they stand: what is left on each overdue
-- due, less any receipt still waiting for verification, an open promise or a dispute.
CREATE FUNCTION public.app_pm_reminders() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  RETURN jsonb_build_object('as_of', now(), 'reminders', (SELECT coalesce(jsonb_agg(z.row ORDER BY z.overdue DESC), '[]'::jsonb) FROM (
    SELECT (app_private.pm_lease_balance(l.id)->>'overdue')::numeric AS overdue, jsonb_build_object('lease_id', l.id, 'number', l.number,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
      'tenant', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'phone', p.phone) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(l.id)),
      'balance', app_private.pm_lease_balance(l.id),
      'oldest_due', (SELECT min(d.due_on) FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.allocated < d.amount AND d.due_on < app_private.pm_today())) AS row
      FROM public.app_pm_leases l
     WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('active', 'ended', 'terminated')
       AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) z
    WHERE (z.row->'balance'->>'overdue')::numeric - (z.row->'balance'->>'pending_receipts')::numeric - (z.row->'balance'->>'disputed')::numeric > 0
      AND (z.row->'balance'->>'promised')::numeric = 0));
END $$;

-- ---------------------------------------------------------------- writes: rent
CREATE FUNCTION public.app_pm_rent_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  l public.app_pm_leases; r public.app_pm_receipts; amt numeric; on_ date; meth text; ext text; req text; why text := app_private.pm_text(p->>'reason', 500);
  n integer; res jsonb; fe public.app_pm_fees; a public.app_pm_allocations; pr public.app_pm_promises; dp public.app_pm_disputes; tenant uuid; credit_ numeric; j uuid; allocs jsonb; used numeric := 0; x jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_money_on();

  IF p_action IN ('receipt_verify', 'receipt_reject', 'receipt_reverse') THEN
    SELECT * INTO r FROM public.app_pm_receipts WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF r.id IS NULL THEN RAISE EXCEPTION 'receipt_not_found: This receipt is not available' USING ERRCODE = 'WS404'; END IF;
    SELECT * INTO l FROM public.app_pm_leases WHERE id = r.lease_id;
  ELSE
    SELECT * INTO l FROM public.app_pm_leases WHERE id = app_private.lz_uuid(p->>'lease_id') AND workspace_id = ws FOR UPDATE;
  END IF;
  IF l.id IS NULL OR NOT app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id) THEN
    PERFORM app_private.pm_require('pm.rent.view');
    RAISE EXCEPTION 'lease_not_found: This lease is not available' USING ERRCODE = 'WS404';
  END IF;

  IF p_action = 'schedule' THEN
    PERFORM app_private.pm_require('pm.rent.record');
    n := app_private.pm_dues_generate(l.id);
    RETURN jsonb_build_object('ok', true, 'made', n);

  ELSIF p_action = 'receipt_record' THEN
    -- Evidence first. A retry with the same request id, or the same bank payment again,
    -- returns the receipt already on file and posts nothing (PM03, PM19).
    PERFORM app_private.pm_require('pm.rent.record');
    req := app_private.pm_text(p->>'request_id', 80); ext := app_private.pm_text(p->>'external_key', 120);
    IF req IS NOT NULL THEN SELECT * INTO r FROM public.app_pm_receipts WHERE workspace_id = ws AND request_id = req; END IF;
    IF r.id IS NULL AND ext IS NOT NULL THEN SELECT * INTO r FROM public.app_pm_receipts WHERE workspace_id = ws AND external_key = ext; END IF;
    IF r.id IS NOT NULL THEN
      PERFORM app_private.pm_log('receipt', r.id, 'receipt_duplicate_ignored', l.pm_unit_id, jsonb_build_object('request_id', req, 'external_key', ext));
      RETURN jsonb_build_object('ok', true, 'id', r.id, 'duplicate', true);
    END IF;
    amt := app_private.pm_money(p->>'amount'); on_ := app_private.pm_date(p->>'received_on'); meth := p->>'method';
    IF amt IS NULL OR amt <= 0 THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF on_ IS NULL OR on_ > app_private.pm_today() THEN RAISE EXCEPTION 'payment_date: Choose the day it was received; it cannot be in the future' USING ERRCODE = 'WS422'; END IF;
    IF coalesce(meth, '') NOT IN ('bank_transfer', 'cash', 'cheque', 'pos', 'sadad', 'ejar', 'owner_direct', 'other') THEN RAISE EXCEPTION 'payment_method: Choose how it was paid' USING ERRCODE = 'WS422'; END IF;
    BEGIN
      INSERT INTO public.app_pm_receipts(workspace_id, lease_id, amount, received_on, method, reference, external_key, request_id, source, recorded_by, note)
      VALUES (ws, l.id, amt, on_, meth, app_private.pm_text(p->>'reference', 120), ext, req,
        CASE WHEN p->>'source' IN ('tenant_upload', 'bank_statement') THEN p->>'source' ELSE 'manual' END, actor, app_private.pm_text(p->>'note', 1000)) RETURNING * INTO r;
    EXCEPTION WHEN unique_violation THEN
      -- The same request or payment landed at the same moment from elsewhere.
      SELECT * INTO r FROM public.app_pm_receipts WHERE workspace_id = ws AND (request_id = req OR external_key = ext) LIMIT 1;
      PERFORM app_private.pm_log('receipt', r.id, 'receipt_duplicate_ignored', l.pm_unit_id, jsonb_build_object('request_id', req, 'external_key', ext));
      RETURN jsonb_build_object('ok', true, 'id', r.id, 'duplicate', true);
    END;
    FOR x IN SELECT v FROM jsonb_array_elements(coalesce(p->'evidence', '[]'::jsonb)) v LOOP
      IF EXISTS (SELECT 1 FROM public.files z WHERE z.id = app_private.lz_uuid(x #>> '{}')) THEN
        INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, added_by) VALUES (ws, 'receipt', r.id, app_private.lz_uuid(x #>> '{}'), 'receipt', actor) ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
    PERFORM app_private.pm_log('receipt', r.id, 'receipt_recorded', l.pm_unit_id, jsonb_build_object('amount', amt, 'method', meth, 'received_on', on_));
    RETURN jsonb_build_object('ok', true, 'id', r.id, 'duplicate', false);

  ELSIF p_action = 'receipt_verify' THEN
    PERFORM app_private.pm_require('pm.rent.verify');
    IF r.status <> 'pending' THEN RAISE EXCEPTION 'receipt_state: Only a receipt waiting for verification can be verified' USING ERRCODE = 'WS409'; END IF;
    res := app_private.pm_receipt_verify(r.id, p->'allocations');
    RETURN jsonb_build_object('ok', true) || res;

  ELSIF p_action = 'receipt_reject' THEN
    PERFORM app_private.pm_require('pm.rent.verify');
    IF r.status <> 'pending' THEN RAISE EXCEPTION 'receipt_state: Only a receipt waiting for verification can be rejected' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_receipts SET status = 'rejected', decided_by = actor, decided_at = now(), decision_reason = why WHERE id = r.id;
    PERFORM app_private.pm_log('receipt', r.id, 'receipt_rejected', l.pm_unit_id, '{}', why);

  ELSIF p_action = 'receipt_reverse' THEN
    -- The money did not arrive after all (a bounced cheque): reversing entries, the
    -- allocations released, the original kept.
    PERFORM app_private.pm_require('pm.rent.verify');
    IF r.status <> 'verified' THEN RAISE EXCEPTION 'receipt_state: Only a verified receipt can be reversed' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    on_ := greatest(app_private.pm_today(), r.received_on);
    PERFORM app_private.pm_reverse(r.journal_id, on_, 'Reversal: ' || why);
    FOR fe IN SELECT * FROM public.app_pm_fees WHERE receipt_id = r.id AND reversed_at IS NULL FOR UPDATE LOOP
      PERFORM app_private.pm_reverse(fe.journal_id, on_, 'Fee reversal: ' || why);
      UPDATE public.app_pm_fees SET reversed_at = now() WHERE id = fe.id;
    END LOOP;
    FOR a IN SELECT * FROM public.app_pm_allocations WHERE receipt_id = r.id AND reversed_at IS NULL FOR UPDATE LOOP
      UPDATE public.app_pm_dues SET allocated = allocated - a.amount WHERE id = a.due_id;
      UPDATE public.app_pm_allocations SET reversed_at = now() WHERE id = a.id;
    END LOOP;
    UPDATE public.app_pm_receipts SET status = 'reversed', decided_by = actor, decided_at = now(), decision_reason = why WHERE id = r.id;
    PERFORM app_private.pm_log('receipt', r.id, 'receipt_reversed', l.pm_unit_id, jsonb_build_object('amount', r.amount), why);

  ELSIF p_action = 'credit_apply' THEN
    -- The tenant's credit paid onto open dues, once: the lease row lock makes two people
    -- applying the same credit at once take turns, and the second finds less to apply (PM04).
    PERFORM app_private.pm_require('pm.rent.verify');
    tenant := app_private.pm_tenant_of(l.id);
    credit_ := (app_private.pm_lease_balance(l.id)->>'credit')::numeric;
    amt := coalesce(app_private.pm_money(p->>'amount'), credit_);
    IF amt IS NULL OR amt <= 0 OR amt > credit_ THEN RAISE EXCEPTION 'credit_short: The tenant''s credit is %', credit_ USING ERRCODE = 'WS409'; END IF;
    INSERT INTO public.app_pm_journals(workspace_id, posted_on, source, source_id, memo, posted_by) VALUES (ws, app_private.pm_today(), 'credit', gen_random_uuid(), 'Credit applied', actor) RETURNING id INTO j;
    allocs := app_private.pm_allocate(l.id, NULL, j, amt, p->'allocations', app_private.pm_today());
    FOR x IN SELECT v FROM jsonb_array_elements(allocs) v LOOP used := used + (x->>'amount')::numeric; END LOOP;
    IF used = 0 THEN RAISE EXCEPTION 'nothing_due: Nothing is open on this lease' USING ERRCODE = 'WS409'; END IF;
    PERFORM app_private.pm_period_open(app_private.pm_today());
    INSERT INTO public.app_pm_journal_lines(journal_id, account, party_id, pm_unit_id, lease_id, debit, credit) VALUES
      (j, 'tenant_credit', tenant, l.pm_unit_id, l.id, used, 0), (j, 'tenant_receivable', tenant, l.pm_unit_id, l.id, 0, used);
    PERFORM app_private.pm_log('lease', l.id, 'credit_applied', l.pm_unit_id, jsonb_build_object('amount', used));
    RETURN jsonb_build_object('ok', true, 'applied', used);

  ELSIF p_action = 'promise_add' THEN
    PERFORM app_private.pm_require('pm.rent.record');
    amt := app_private.pm_money(p->>'amount'); on_ := app_private.pm_date(p->>'promised_on');
    IF amt IS NULL OR amt <= 0 OR on_ IS NULL THEN RAISE EXCEPTION 'promise_fields: Write the amount and the day promised' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_pm_promises(workspace_id, lease_id, amount, promised_on, note, created_by) VALUES (ws, l.id, amt, on_, app_private.pm_text(p->>'note', 500), actor) RETURNING * INTO pr;
    PERFORM app_private.pm_log('lease', l.id, 'promise_added', l.pm_unit_id, jsonb_build_object('amount', amt, 'promised_on', on_));
    RETURN jsonb_build_object('ok', true, 'id', pr.id);

  ELSIF p_action = 'promise_close' THEN
    PERFORM app_private.pm_require('pm.rent.record');
    SELECT * INTO pr FROM public.app_pm_promises WHERE id = app_private.lz_uuid(p->>'id') AND lease_id = l.id FOR UPDATE;
    IF pr.id IS NULL OR pr.status <> 'open' THEN RAISE EXCEPTION 'promise_state: This promise is not open' USING ERRCODE = 'WS409'; END IF;
    IF coalesce(p->>'status', '') NOT IN ('kept', 'broken', 'cancelled') THEN RAISE EXCEPTION 'promise_status: Choose kept, broken or cancelled' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_promises SET status = p->>'status', closed_by = actor, closed_at = now() WHERE id = pr.id;
    PERFORM app_private.pm_log('lease', l.id, 'promise_' || (p->>'status'), l.pm_unit_id, jsonb_build_object('promise_id', pr.id));

  ELSIF p_action = 'dispute_add' THEN
    PERFORM app_private.pm_require('pm.rent.record');
    amt := app_private.pm_money(p->>'amount');
    IF amt IS NULL OR amt <= 0 OR why IS NULL THEN RAISE EXCEPTION 'dispute_fields: Write the amount and what the tenant disputes' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_pm_disputes(workspace_id, lease_id, due_id, amount, reason, created_by) VALUES (ws, l.id, app_private.lz_uuid(p->>'due_id'), amt, why, actor) RETURNING * INTO dp;
    PERFORM app_private.pm_log('lease', l.id, 'dispute_added', l.pm_unit_id, jsonb_build_object('amount', amt), why);
    RETURN jsonb_build_object('ok', true, 'id', dp.id);

  ELSIF p_action = 'dispute_close' THEN
    PERFORM app_private.pm_require('pm.rent.verify');
    SELECT * INTO dp FROM public.app_pm_disputes WHERE id = app_private.lz_uuid(p->>'id') AND lease_id = l.id FOR UPDATE;
    IF dp.id IS NULL OR dp.status <> 'open' THEN RAISE EXCEPTION 'dispute_state: This dispute is not open' USING ERRCODE = 'WS409'; END IF;
    IF coalesce(p->>'status', '') NOT IN ('resolved', 'withdrawn') OR app_private.pm_text(p->>'resolution', 1000) IS NULL THEN
      RAISE EXCEPTION 'dispute_fields: Choose the outcome and write what was decided' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_disputes SET status = p->>'status', resolution = app_private.pm_text(p->>'resolution', 1000), closed_by = actor, closed_at = now() WHERE id = dp.id;
    PERFORM app_private.pm_log('lease', l.id, 'dispute_' || (p->>'status'), l.pm_unit_id, jsonb_build_object('dispute_id', dp.id), p->>'resolution');
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- writes: bills, settlements, openings, periods
-- The parts of a bill over units, frozen with their basis: equal parts, ownership-style
-- weights (area), one unit, or amounts given. Rounded parts add up exactly (PM07).
CREATE FUNCTION app_private.pm_bill_split(p_amount numeric, p_basis text, p_units jsonb, p_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE units uuid[]; w numeric; total_w numeric := 0; parts jsonb := '[]'::jsonb; given numeric := 0; n integer := 0; cnt integer; u uuid; amt numeric; x jsonb;
BEGIN
  IF p_basis = 'custom' THEN
    FOR x IN SELECT v FROM jsonb_array_elements(p_units) v LOOP
      amt := app_private.pm_money(x->>'amount');
      IF amt IS NULL THEN RAISE EXCEPTION 'bill_parts: Write each unit''s amount' USING ERRCODE = 'WS422'; END IF;
      parts := parts || jsonb_build_array(jsonb_build_object('pm_unit_id', x->>'pm_unit_id', 'amount', amt, 'weight', amt, 'denominator', p_amount));
      given := given + amt;
    END LOOP;
    IF given <> p_amount THEN RAISE EXCEPTION 'bill_parts_total: The parts add up to % and the bill is %', given, p_amount USING ERRCODE = 'WS422'; END IF;
    RETURN parts;
  END IF;
  SELECT array_agg(DISTINCT (v #>> '{}')::uuid) INTO units FROM jsonb_array_elements(p_units) v;
  cnt := coalesce(cardinality(units), 0);
  IF cnt = 0 OR (p_basis = 'unit' AND cnt <> 1) THEN RAISE EXCEPTION 'bill_parts: Choose the units the cost belongs to' USING ERRCODE = 'WS422'; END IF;
  FOREACH u IN ARRAY units LOOP
    w := CASE p_basis WHEN 'shares' THEN (SELECT (app_private.pm_unit_facts(z)->>'area')::numeric FROM public.app_pm_units z WHERE z.id = u) ELSE 1 END;
    IF w IS NULL OR w <= 0 THEN RAISE EXCEPTION 'bill_parts_area: Every unit needs its area for a split by area' USING ERRCODE = 'WS422'; END IF;
    total_w := total_w + w;
  END LOOP;
  FOR u IN SELECT uu FROM unnest(units) uu ORDER BY uu LOOP
    n := n + 1;
    w := CASE p_basis WHEN 'shares' THEN (SELECT (app_private.pm_unit_facts(z)->>'area')::numeric FROM public.app_pm_units z WHERE z.id = u) ELSE 1 END;
    -- Each part rounded to the halala; the last takes what is left, so they add up exactly.
    amt := CASE WHEN n < cnt THEN round(p_amount * w / total_w, 2) ELSE p_amount - given END;
    parts := parts || jsonb_build_array(jsonb_build_object('pm_unit_id', u, 'amount', amt, 'weight', w, 'denominator', total_w));
    given := given + amt;
  END LOOP;
  RETURN parts;
END $$;

CREATE FUNCTION public.app_pm_finance_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  b public.app_pm_bills; s public.app_pm_settlements; o public.app_pm_openings; l public.app_pm_leases; amt numeric; on_ date; parts jsonb; part jsonb; split jsonb; sp jsonb;
  lines jsonb := '[]'::jsonb; j uuid; why text := app_private.pm_text(p->>'reason', 500); per text; avail numeric; check_ jsonb; tenant uuid; d uuid; x jsonb;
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
    parts := app_private.pm_bill_split(amt, p->>'basis', coalesce(p->'units', '[]'::jsonb), on_);
    INSERT INTO public.app_pm_bills(workspace_id, supplier_party_id, request_id, number, description, amount, bill_date, basis, created_by)
    VALUES (ws, app_private.lz_uuid(p->>'supplier_party_id'), app_private.lz_uuid(p->>'request_id'), app_private.pm_text(p->>'number', 60),
      app_private.pm_text(p->>'description', 500), amt, on_, p->>'basis', actor) RETURNING * INTO b;
    FOR part IN SELECT v FROM jsonb_array_elements(parts) v LOOP
      INSERT INTO public.app_pm_bill_parts(bill_id, pm_unit_id, amount, weight, denominator, owners)
      VALUES (b.id, (part->>'pm_unit_id')::uuid, (part->>'amount')::numeric, (part->>'weight')::numeric, (part->>'denominator')::numeric,
        app_private.pm_owner_split((part->>'pm_unit_id')::uuid, on_, (part->>'amount')::numeric));
    END LOOP;
    PERFORM app_private.pm_log('bill', b.id, 'bill_drafted', NULL, jsonb_build_object('amount', amt, 'basis', p->>'basis', 'parts', parts));
    RETURN jsonb_build_object('ok', true, 'id', b.id, 'parts', parts);
  END IF;

  IF p_action IN ('bill_post', 'bill_pay', 'bill_cancel') THEN
    PERFORM app_private.pm_require('pm.finance.manage');
    SELECT * INTO b FROM public.app_pm_bills WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF b.id IS NULL THEN RAISE EXCEPTION 'bill_not_found: This bill is not available' USING ERRCODE = 'WS404'; END IF;
    IF p_action = 'bill_post' THEN
      -- Owed once, here; paying it later only settles what is owed (PM06).
      IF b.status <> 'draft' THEN RAISE EXCEPTION 'bill_state: Only a draft bill can be posted' USING ERRCODE = 'WS409'; END IF;
      FOR part IN SELECT to_jsonb(bp) FROM public.app_pm_bill_parts bp WHERE bp.bill_id = b.id LOOP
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
      j := app_private.pm_post('bill_payment', gen_random_uuid(), on_, 'Bill payment', jsonb_build_array(
        jsonb_build_object('account', 'supplier_payable', 'party_id', b.supplier_party_id, 'debit', amt),
        jsonb_build_object('account', 'office_cash', 'credit', amt)), NULL, app_private.pm_text(p->>'request_id', 80));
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

-- ---------------------------------------------------------------- owners: position and statements
-- What the books owe an owner, what is still uncollected from their tenants, the reserve
-- the agreements keep back, and what can be paid now. A positive balance is not cash.
CREATE FUNCTION app_private.pm_owner_position(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH bal AS (SELECT coalesce(sum(credit - debit), 0) AS v FROM public.app_pm_journal_lines WHERE account = 'owner_payable' AND party_id = p_owner),
  -- Rent accrued to the owner that the tenant has not paid yet (by the owner's share of each open due).
  uncollected AS (SELECT coalesce(sum((b->>'amount')::numeric * (d.amount - d.allocated) / d.amount), 0) AS v
     FROM public.app_pm_dues d JOIN public.app_pm_journal_lines jl ON jl.journal_id = d.posted_journal_id AND jl.account = 'owner_payable' AND jl.party_id = p_owner
     CROSS JOIN LATERAL (SELECT jl.basis AS b) z
    WHERE d.cancelled_at IS NULL AND d.allocated < d.amount),
  reserve AS (SELECT coalesce(sum((app_private.pm_unit_agreement(o.pm_unit_id)->'terms'->>'reserve_amount')::numeric * o.share / 100), 0) AS v
     FROM public.app_pm_ownership o WHERE o.party_id = p_owner AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())),
  pending AS (SELECT coalesce(sum(amount), 0) AS v FROM public.app_pm_settlements WHERE owner_party_id = p_owner AND status IN ('proposed', 'approved'))
  SELECT jsonb_build_object('payable', bal.v, 'uncollected', round(uncollected.v, 2), 'reserve', round(reserve.v, 2), 'settlements_pending', pending.v,
    'available', greatest(round(bal.v - uncollected.v - reserve.v - pending.v, 2), 0))
    FROM bal, uncollected, reserve, pending $$;

CREATE FUNCTION public.app_pm_owner_statement(p_owner uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE o public.app_pm_parties;
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  SELECT * INTO o FROM public.app_pm_parties WHERE id = p_owner AND workspace_id = app_private.pm_ws();
  IF o.id IS NULL THEN RAISE EXCEPTION 'party_not_found: Choose the owner' USING ERRCODE = 'WS404'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'date_order: Choose the period' USING ERRCODE = 'WS422'; END IF;
  RETURN app_private.pm_owner_statement_build(p_owner, p_from, p_to);
END $$;

-- The same numbers for the screen, the issued statement and the portal: every line names
-- the journal and the source it came from.
CREATE FUNCTION app_private.pm_owner_statement_build(p_owner uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH lines AS (
    SELECT j.id AS journal_id, j.posted_on, j.source, j.source_id, j.memo, j.reverses_id, jl.credit - jl.debit AS amount, jl.pm_unit_id, jl.lease_id, jl.basis
      FROM public.app_pm_journal_lines jl JOIN public.app_pm_journals j ON j.id = jl.journal_id
     WHERE jl.account = 'owner_payable' AND jl.party_id = p_owner)
  SELECT jsonb_build_object(
    'owner', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = p_owner),
    'from', p_from, 'to', p_to, 'as_of', now(),
    'opening', coalesce((SELECT sum(amount) FROM lines WHERE posted_on < p_from), 0),
    'rent_accrued', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source = 'due'), 0),
    'collected_direct_by_owner', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source = 'receipt'), 0),
    'fees', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source = 'fee'), 0),
    'expenses', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source = 'bill'), 0),
    'deposit_deductions', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source = 'deposit_settlement'), 0),
    'settlements', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source = 'settlement'), 0),
    'other', coalesce((SELECT sum(amount) FROM lines WHERE posted_on BETWEEN p_from AND p_to AND source NOT IN ('due', 'receipt', 'fee', 'bill', 'deposit_settlement', 'settlement')), 0),
    'closing', coalesce((SELECT sum(amount) FROM lines WHERE posted_on <= p_to), 0),
    'position', app_private.pm_owner_position(p_owner),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('journal_id', journal_id, 'posted_on', posted_on, 'source', source, 'source_id', source_id,
        'memo', memo, 'reverses', reverses_id, 'amount', amount, 'pm_unit_id', pm_unit_id, 'lease_id', lease_id, 'basis', basis) ORDER BY posted_on, journal_id), '[]'::jsonb)
      FROM lines WHERE posted_on BETWEEN p_from AND p_to)) $$;

-- ---------------------------------------------------------------- reconciliation
-- Every check reads every row it is about, and says how many it expected and processed.
CREATE FUNCTION app_private.pm_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE checks jsonb := '[]'::jsonb; ex jsonb; n integer; m integer; ws uuid := app_private.pm_ws();
BEGIN
  -- 1. Every journal balances.
  SELECT count(*) INTO n FROM public.app_pm_journals WHERE workspace_id = ws;
  SELECT coalesce(jsonb_agg(z.id), '[]'::jsonb), count(*) INTO ex, m FROM (SELECT j.id FROM public.app_pm_journals j JOIN public.app_pm_journal_lines l ON l.journal_id = j.id
    WHERE j.workspace_id = ws GROUP BY j.id HAVING sum(l.debit) <> sum(l.credit)) z;
  checks := checks || jsonb_build_array(jsonb_build_object('check', 'journals_balance', 'expected', n, 'processed', n, 'ok', m = 0, 'exceptions', ex));
  -- 2. Each lease: the tenant ledger equals accrued dues less what was paid on them (PM17).
  SELECT count(*) INTO n FROM public.app_pm_leases WHERE workspace_id = ws;
  SELECT coalesce(jsonb_agg(jsonb_build_object('lease_id', z.id, 'ledger', z.ledger, 'dues', z.ops)), '[]'::jsonb), count(*) INTO ex, m FROM (
    SELECT l.id,
      coalesce((SELECT sum(debit - credit) FROM public.app_pm_journal_lines jl WHERE jl.lease_id = l.id AND jl.account = 'tenant_receivable'), 0) AS ledger,
      coalesce((SELECT sum(d.amount - d.allocated) FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.posted_journal_id IS NOT NULL AND d.cancelled_at IS NULL), 0)
        - coalesce((SELECT sum(a.amount) FROM public.app_pm_allocations a JOIN public.app_pm_dues d ON d.id = a.due_id
            WHERE d.lease_id = l.id AND a.reversed_at IS NULL AND d.posted_journal_id IS NULL), 0) AS ops
      FROM public.app_pm_leases l WHERE l.workspace_id = ws) z WHERE z.ledger <> z.ops;
  checks := checks || jsonb_build_array(jsonb_build_object('check', 'tenant_ledger', 'expected', n, 'processed', n, 'ok', m = 0, 'exceptions', ex));
  -- 3. Verified receipts are each in the journals once, for their amount.
  SELECT count(*) INTO n FROM public.app_pm_receipts WHERE workspace_id = ws AND status IN ('verified', 'reversed');
  SELECT coalesce(jsonb_agg(z.id), '[]'::jsonb), count(*) INTO ex, m FROM (SELECT r.id FROM public.app_pm_receipts r
    WHERE r.workspace_id = ws AND r.status IN ('verified', 'reversed') AND NOT EXISTS (SELECT 1 FROM public.app_pm_journals j WHERE j.source = 'receipt' AND j.source_id = r.id)) z;
  checks := checks || jsonb_build_array(jsonb_build_object('check', 'receipts_posted', 'expected', n, 'processed', n, 'ok', m = 0, 'exceptions', ex));
  -- 4. Each supplier bill: owed in the books equals the bill less its payments.
  SELECT count(*) INTO n FROM public.app_pm_bills WHERE workspace_id = ws AND status IN ('posted', 'paid');
  SELECT coalesce(jsonb_agg(z.id), '[]'::jsonb), count(*) INTO ex, m FROM (SELECT b.id FROM public.app_pm_bills b
    WHERE b.workspace_id = ws AND b.status IN ('posted', 'paid')
      AND (SELECT coalesce(sum(jl.credit - jl.debit), 0) FROM public.app_pm_journal_lines jl JOIN public.app_pm_journals j ON j.id = jl.journal_id
           WHERE jl.account = 'supplier_payable' AND (j.id = b.journal_id OR j.id IN (SELECT bp.journal_id FROM public.app_pm_bill_payments bp WHERE bp.bill_id = b.id)))
        <> b.amount - b.paid) z;
  checks := checks || jsonb_build_array(jsonb_build_object('check', 'supplier_bills', 'expected', n, 'processed', n, 'ok', m = 0, 'exceptions', ex));
  -- 5. Deposits held per lease are never negative.
  SELECT count(*) INTO n FROM public.app_pm_leases WHERE workspace_id = ws;
  SELECT coalesce(jsonb_agg(z.lease_id), '[]'::jsonb), count(*) INTO ex, m FROM (SELECT jl.lease_id FROM public.app_pm_journal_lines jl
    WHERE jl.account = 'deposits_held' GROUP BY jl.lease_id HAVING sum(jl.credit - jl.debit) < 0) z;
  checks := checks || jsonb_build_array(jsonb_build_object('check', 'deposits', 'expected', n, 'processed', n, 'ok', m = 0, 'exceptions', ex));
  RETURN jsonb_build_object('as_of', now(), 'ok', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(checks) c WHERE NOT (c->>'ok')::boolean), 'checks', checks);
END $$;

CREATE FUNCTION public.app_pm_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  RETURN app_private.pm_reconcile();
END $$;

CREATE FUNCTION public.app_pm_finance(p_filters jsonb DEFAULT '{}') RETURNS jsonb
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
        'bill_date', b.bill_date, 'basis', b.basis, 'status', b.status, 'supplier', (SELECT app_private.pm_party_name(s) FROM public.app_pm_parties s WHERE s.id = b.supplier_party_id),
        'request_id', b.request_id, 'parts', (SELECT jsonb_agg(jsonb_build_object('pm_unit_id', bp.pm_unit_id, 'amount', bp.amount, 'weight', bp.weight,
          'denominator', bp.denominator, 'owners', bp.owners)) FROM public.app_pm_bill_parts bp WHERE bp.bill_id = b.id)) ORDER BY b.bill_date DESC), '[]'::jsonb)
      FROM public.app_pm_bills b WHERE b.workspace_id = app_private.pm_ws() AND (b.status IN ('draft', 'posted') OR b.bill_date > app_private.pm_today() - 90)),
    'settlements', (SELECT coalesce(jsonb_agg((to_jsonb(s) - 'workspace_id') || jsonb_build_object('owner', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = s.owner_party_id))
        ORDER BY s.proposed_at DESC), '[]'::jsonb) FROM public.app_pm_settlements s WHERE s.workspace_id = app_private.pm_ws()),
    'openings', (SELECT coalesce(jsonb_agg(to_jsonb(o) - 'workspace_id' ORDER BY o.created_at DESC), '[]'::jsonb) FROM public.app_pm_openings o WHERE o.workspace_id = app_private.pm_ws()),
    'periods', (SELECT coalesce(jsonb_agg(jsonb_build_object('period', x.period, 'status', x.status, 'closed_at', x.closed_at, 'reopened_at', x.reopened_at,
        'reopen_reason', x.reopen_reason) ORDER BY x.period DESC), '[]'::jsonb) FROM public.app_pm_periods x WHERE x.workspace_id = app_private.pm_ws()),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.finance.manage'), 'settle', app_private.pm_holds('pm.finance.settle')));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_journal_immutable(), app_private.pm_journal_balanced(), app_private.pm_allocation_ceiling(), app_private.pm_money_on(),
  app_private.pm_period_open(date), app_private.pm_post(text, uuid, date, text, jsonb, uuid, text), app_private.pm_reverse(uuid, date, text),
  app_private.pm_owner_split(uuid, date, numeric), app_private.pm_tenant_of(uuid), app_private.pm_post_due(uuid, date), app_private.pm_dues_generate(uuid),
  app_private.pm_allocate(uuid, uuid, uuid, numeric, jsonb, date), app_private.pm_receipt_verify(uuid, jsonb), app_private.pm_lease_balance(uuid),
  app_private.pm_bill_split(numeric, text, jsonb, date), app_private.pm_owner_position(uuid), app_private.pm_owner_statement_build(uuid, date, date),
  app_private.pm_reconcile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_rent(jsonb), public.app_pm_reminders(), public.app_pm_rent_action(text, jsonb), public.app_pm_finance_action(text, jsonb),
  public.app_pm_owner_statement(uuid, date, date), public.app_pm_reconcile(), public.app_pm_finance(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_rent(jsonb), public.app_pm_reminders(), public.app_pm_rent_action(text, jsonb), public.app_pm_finance_action(text, jsonb),
  public.app_pm_owner_statement(uuid, date, date), public.app_pm_reconcile(), public.app_pm_finance(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
