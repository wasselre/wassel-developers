-- A cancelled deal's money (owner, 13 Dec 2026; Sales review points 22 and 23; docs/sales/deal-money.md).
--
-- Until now a cancelled reservation could be refunded once, up to its deposit, by one person and with
-- no proof; and one that nobody asked to refund went quiet with the client's money in it.
--
-- 1. One rule, in one function (deal_money_rows):
--      available = paid - refunded - moved - approved deductions - what still waits
--    where paid is the deposit received and the instalment payments that were not reversed.
--    A deal is settled when nothing is available and nothing waits.
-- 2. Cancelling a deal with money in it needs a decision: refund, or no refund with the reason.
--    (Moving the money to another unit is the next migration; until then it is refused.)
-- 3. Each refund or deduction is a step: requested, approved, and for a refund paid with a reference
--    or a receipt. Steps are never edited or deleted; a mistake is reversed with a reason.
-- 4. Two people (a company setting, on at first, for everyone, system owners included): whoever
--    approves a refund does not record its payout; whoever asks to keep money does not approve it,
--    because nobody acts after that approval. The same holds for a deposit amount a person types below
--    the reservation amount, or lowers later: without it, typing 0 would keep the client's money alone.
--    And for an instalment payment reversed on the deal and not recorded again: reversing stays one
--    person's work in Collections, and somebody else agrees to it here before the deal is settled.
--    A payee who is not the client is named with the request, so the approver sees it.
-- 5. The deal stays in the deals list and on the board until its money is settled.
-- 6. The three old refund actions are refused, so there is one way. Refunds recorded with them are
--    copied as steps marked before_rules; the old fields stay on the reservation, no longer written.
--
-- Function bodies are patched from their current text (pg_temp.lk_patch), so earlier changes stay.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.lk_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int; n int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    n := (length(def) - length(replace(def, p_pairs[i], ''))) / greatest(length(p_pairs[i]), 1);
    IF n <> 1 THEN RAISE EXCEPTION '%: expected this text once, found it % times: %', p_sig, n, left(p_pairs[i], 200); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- Replaces from p_from up to p_to, which stays.
CREATE OR REPLACE FUNCTION pg_temp.lk_patch_until(p_sig text, p_from text, p_to text, p_with text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; a int; b int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  a := position(p_from IN def);
  IF a = 0 OR position(p_from IN substr(def, a + 1)) > 0 THEN RAISE EXCEPTION '%: expected this text once: %', p_sig, left(p_from, 200); END IF;
  b := position(p_to IN substr(def, a));
  IF b = 0 THEN RAISE EXCEPTION '%: no end after: %', p_sig, left(p_from, 200); END IF;
  EXECUTE substr(def, 1, a - 1) || p_with || substr(def, a + b - 1);
END $$;

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('refunds.request', 'sales', false, false, 'Decide on a cancelled deal''s money and ask for refunds and deductions', 'قرار مبلغ الصفقة الملغاة وطلب الاسترداد والخصم', 49),
  ('refunds.approve', 'sales', false, false, 'Approve, reject or reverse refunds and deductions', 'اعتماد الاسترداد والخصم أو رفضهما أو عكسهما', 49),
  ('refunds.pay', 'sales', false, false, 'Record that a refund was paid, with its proof', 'تسجيل صرف الاسترداد مع إثباته', 49),
  ('refunds.settings', 'sales', false, false, 'Change whether refunds and deductions need two people', 'تعديل اشتراط شخصين للاسترداد والخصم', 49)
ON CONFLICT (key) DO NOTHING;

-- The roles that did this before keep doing it. The switch goes to the roles that change Sales settings.
WITH follows(held, added) AS (VALUES
  ('reservations.manage', 'refunds.request'),
  ('reservations.confirm', 'refunds.approve'),
  ('reservations.confirm', 'refunds.pay'),
  ('workspace.settings.manage', 'refunds.settings'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'sales'
  JOIN follows f ON f.held = rp.permission_key
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.app_deal_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  reservation_id uuid NOT NULL UNIQUE REFERENCES public.records(id),
  client_id uuid REFERENCES public.records(id),
  project_id uuid REFERENCES public.records(id),
  unit_id uuid REFERENCES public.records(id),
  -- What really arrived with the reservation. 'confirmed': the payment was confirmed at that amount;
  -- 'typed': a person wrote it; 'before_rules': copied from a refund made before this migration.
  deposit numeric(14,2) NOT NULL CHECK (deposit >= 0),
  deposit_source text NOT NULL CHECK (deposit_source IN ('confirmed', 'typed', 'before_rules')),
  deposit_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  deposit_note text CHECK (char_length(deposit_note) <= 500),
  -- False: a person typed it and nobody else has agreed to it yet (app_deal_deposit_checks).
  deposit_agreed boolean NOT NULL DEFAULT true,
  -- NULL: nothing had arrived, so there was nothing to decide.
  decision text CHECK (decision IN ('refund', 'keep', 'move')),
  decision_reason text CHECK (char_length(decision_reason) <= 500),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX app_deal_settlements_client ON public.app_deal_settlements(client_id);

-- A typed deposit that takes money away from the client: below the reservation amount, lower than what
-- counted before, or with no reservation amount to compare it to. A second person agrees to it or not.
CREATE TABLE public.app_deal_deposit_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id uuid NOT NULL REFERENCES public.app_deal_settlements(id),
  reservation_id uuid NOT NULL REFERENCES public.records(id),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  -- What counts until somebody agrees; NULL for the first amount typed.
  amount_before numeric(14,2),
  reservation_amount numeric(14,2),
  note text NOT NULL CHECK (btrim(note) <> '' AND char_length(note) <= 500),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'replaced')),
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  close_reason text CHECK (char_length(close_reason) <= 500),
  CHECK (status <> 'rejected' OR nullif(btrim(close_reason), '') IS NOT NULL));
CREATE UNIQUE INDEX app_deal_deposit_checks_waiting ON public.app_deal_deposit_checks(settlement_id) WHERE status = 'requested';
CREATE INDEX app_deal_deposit_checks_reservation ON public.app_deal_deposit_checks(reservation_id, requested_at);

-- A second person's answer about an instalment payment that was reversed on this deal and not recorded
-- again. One row per answer, the newest counts; no row: it waits.
CREATE TABLE public.app_deal_reversal_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES public.app_instalment_payments(id),
  settlement_id uuid NOT NULL REFERENCES public.app_deal_settlements(id),
  reservation_id uuid NOT NULL REFERENCES public.records(id),
  agreed boolean NOT NULL,
  reason text CHECK (char_length(reason) <= 500),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CHECK (agreed OR nullif(btrim(reason), '') IS NOT NULL));
CREATE INDEX app_deal_reversal_checks_payment ON public.app_deal_reversal_checks(payment_id, id);

CREATE TABLE public.app_deal_money_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id uuid NOT NULL REFERENCES public.app_deal_settlements(id),
  reservation_id uuid NOT NULL REFERENCES public.records(id),
  kind text NOT NULL CHECK (kind IN ('refund', 'deduction', 'move')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (char_length(reason) <= 500),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'paid', 'rejected', 'reversed')),
  -- The same press twice is one step.
  request_id uuid UNIQUE,
  requested_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  -- Who receives a refund when it is not the client, and why. Asked for with the request and never changed
  -- after it, so whoever approves has seen it. NULL: the client.
  payee text CHECK (char_length(payee) <= 160),
  payee_reason text CHECK (char_length(payee_reason) <= 500),
  -- A refund's payout.
  paid_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  paid_at timestamptz,
  paid_on date,
  method text CHECK (method ~ '^[a-z0-9_]{1,40}$'),
  reference text CHECK (char_length(reference) <= 120),
  receipt_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT,
  paid_from text CHECK (char_length(paid_from) <= 120),
  -- A deduction's kind and its ground. Its VAT is a question for an accountant: recorded, never worked out.
  deduction_type text CHECK (deduction_type IN ('no_refund', 'penalty', 'admin_fee', 'actual_cost', 'other')),
  evidence text CHECK (char_length(evidence) <= 500),
  vat_treatment text CHECK (vat_treatment IN ('undecided')),
  -- Rejected or reversed: who, when and why.
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  close_reason text CHECK (char_length(close_reason) <= 500),
  -- Copied from a refund made before this migration: no reason or proof was asked for then.
  before_rules boolean NOT NULL DEFAULT false,
  CHECK (before_rules OR btrim(reason) <> ''),
  CHECK (kind = 'refund' OR status <> 'paid'),
  CHECK (payee IS NULL OR kind = 'refund'),
  CHECK ((nullif(btrim(payee), '') IS NULL) = (nullif(btrim(payee_reason), '') IS NULL)),
  CHECK (status <> 'paid' OR before_rules OR reference IS NOT NULL OR receipt_file_id IS NOT NULL),
  CHECK ((kind = 'deduction') = (deduction_type IS NOT NULL)),
  CHECK (status NOT IN ('rejected', 'reversed') OR nullif(btrim(close_reason), '') IS NOT NULL));
CREATE INDEX app_deal_money_steps_reservation ON public.app_deal_money_steps(reservation_id, requested_at);
CREATE INDEX app_deal_money_steps_receipt ON public.app_deal_money_steps(receipt_file_id) WHERE receipt_file_id IS NOT NULL;

ALTER TABLE public.app_deal_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_deal_money_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_deal_deposit_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_deal_reversal_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_deal_settlements, public.app_deal_money_steps, public.app_deal_deposit_checks, public.app_deal_reversal_checks FROM PUBLIC, anon, authenticated;

-- A step keeps its history whatever path writes it: what it is never changes, and its status only
-- moves forward. Removing a person's account still clears their name (ON DELETE SET NULL).
CREATE FUNCTION app_private.deal_money_step_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'money_history: A money step is never deleted; reverse it with a reason' USING ERRCODE = 'WS409'; END IF;
  IF (NEW.id, NEW.settlement_id, NEW.reservation_id, NEW.kind, NEW.amount, NEW.reason, NEW.request_id, NEW.requested_at, NEW.deduction_type, NEW.evidence, NEW.payee, NEW.payee_reason, NEW.before_rules)
       IS DISTINCT FROM (OLD.id, OLD.settlement_id, OLD.reservation_id, OLD.kind, OLD.amount, OLD.reason, OLD.request_id, OLD.requested_at, OLD.deduction_type, OLD.evidence, OLD.payee, OLD.payee_reason, OLD.before_rules)
     OR (NEW.requested_by IS DISTINCT FROM OLD.requested_by AND NEW.requested_by IS NOT NULL)
     OR (OLD.approved_at IS NOT NULL AND (NEW.approved_at IS DISTINCT FROM OLD.approved_at OR (NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NEW.approved_by IS NOT NULL)))
     OR (OLD.status IN ('paid', 'rejected', 'reversed') AND (NEW.paid_on, NEW.paid_at, NEW.method, NEW.reference, NEW.receipt_file_id, NEW.paid_from)
           IS DISTINCT FROM (OLD.paid_on, OLD.paid_at, OLD.method, OLD.reference, OLD.receipt_file_id, OLD.paid_from))
     OR (OLD.closed_at IS NOT NULL AND (NEW.closed_at, NEW.close_reason) IS DISTINCT FROM (OLD.closed_at, OLD.close_reason)) THEN
    RAISE EXCEPTION 'money_history: A money step keeps what was recorded; reverse it with a reason' USING ERRCODE = 'WS409';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved' AND OLD.kind = 'refund' AND NEW.status IN ('paid', 'rejected'))
    OR (OLD.status = 'approved' AND OLD.kind <> 'refund' AND NEW.status = 'reversed')
    OR (OLD.status = 'paid' AND NEW.status = 'reversed')) THEN
    RAISE EXCEPTION 'money_state: This step cannot change that way' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_deal_money_steps_history BEFORE UPDATE OR DELETE ON public.app_deal_money_steps
  FOR EACH ROW EXECUTE FUNCTION app_private.deal_money_step_history();

CREATE FUNCTION app_private.deal_deposit_check_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'money_history: A typed amount is never deleted; correct it with a reason' USING ERRCODE = 'WS409'; END IF;
  IF (NEW.id, NEW.settlement_id, NEW.reservation_id, NEW.amount, NEW.amount_before, NEW.reservation_amount, NEW.note, NEW.requested_at)
       IS DISTINCT FROM (OLD.id, OLD.settlement_id, OLD.reservation_id, OLD.amount, OLD.amount_before, OLD.reservation_amount, OLD.note, OLD.requested_at)
     OR (NEW.requested_by IS DISTINCT FROM OLD.requested_by AND NEW.requested_by IS NOT NULL)
     OR (OLD.status <> 'requested' AND ((NEW.status, NEW.closed_at, NEW.close_reason) IS DISTINCT FROM (OLD.status, OLD.closed_at, OLD.close_reason)
           OR (NEW.closed_by IS DISTINCT FROM OLD.closed_by AND NEW.closed_by IS NOT NULL))) THEN
    RAISE EXCEPTION 'money_history: A typed amount keeps what was recorded; correct it with a reason' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_deal_deposit_checks_history BEFORE UPDATE OR DELETE ON public.app_deal_deposit_checks
  FOR EACH ROW EXECUTE FUNCTION app_private.deal_deposit_check_history();

CREATE FUNCTION app_private.deal_reversal_check_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.decided_by IS NULL AND (to_jsonb(NEW) - 'decided_by') = (to_jsonb(OLD) - 'decided_by') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'money_history: An answer is never edited or deleted' USING ERRCODE = 'WS409';
END $$;
CREATE TRIGGER app_deal_reversal_checks_history BEFORE UPDATE OR DELETE ON public.app_deal_reversal_checks
  FOR EACH ROW EXECUTE FUNCTION app_private.deal_reversal_check_history();

CREATE FUNCTION app_private.deal_settlement_keep() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'money_history: A deal''s settlement is never deleted' USING ERRCODE = 'WS409'; END $$;
CREATE TRIGGER app_deal_settlements_keep BEFORE DELETE ON public.app_deal_settlements
  FOR EACH ROW EXECUTE FUNCTION app_private.deal_settlement_keep();

-- The one log takes the new kinds of entry.
ALTER TABLE public.app_commerce_log DROP CONSTRAINT app_commerce_log_entity_check;
ALTER TABLE public.app_commerce_log ADD CONSTRAINT app_commerce_log_entity_check
  CHECK (entity IN ('broker', 'registration', 'commission', 'schedule', 'instalment', 'payment', 'rules', 'settlement', 'money_step'));

-- ---------------------------------------------------------------- payments reversed on a deal
-- Each reversed payment and whether it still takes money away from the client:
--   replaced  another payment recorded after the reversal, of at least its amount, on the same
--             instalment or with the same payment date; one payment replaces one
--   agreed    a second person agreed to the reversal
--   refused   they did not: it has to be recorded again in Collections
--   waiting   nobody answered yet
-- A later instalment paid on time is neither, so it never hides an earlier reversal.
CREATE FUNCTION app_private.deal_reversed_payments(p_tx uuid) RETURNS TABLE(payment_id uuid, instalment_id uuid, amount numeric, status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v record; used uuid[] := '{}'; other uuid; answer boolean;
BEGIN
  FOR v IN SELECT x.* FROM public.app_instalment_schedules h JOIN public.app_instalments i ON i.schedule_id = h.id JOIN public.app_instalment_payments x ON x.instalment_id = i.id
            WHERE h.reservation_id = p_tx AND x.voided_at IS NOT NULL ORDER BY x.amount DESC, x.voided_at, x.id LOOP
    payment_id := v.id; instalment_id := v.instalment_id; amount := v.amount;
    SELECT c.agreed INTO answer FROM public.app_deal_reversal_checks c WHERE c.payment_id = v.id ORDER BY c.id DESC LIMIT 1;
    IF answer THEN status := 'agreed';
    ELSE
      SELECT x.id INTO other FROM public.app_instalment_schedules h JOIN public.app_instalments i ON i.schedule_id = h.id JOIN public.app_instalment_payments x ON x.instalment_id = i.id
       WHERE h.reservation_id = p_tx AND x.voided_at IS NULL AND x.recorded_at > v.voided_at AND x.amount >= v.amount AND NOT x.id = ANY (used)
         AND (x.instalment_id = v.instalment_id OR x.paid_on = v.paid_on)
       ORDER BY x.amount, x.recorded_at, x.id LIMIT 1;
      status := CASE WHEN other IS NOT NULL THEN 'replaced' WHEN answer = false THEN 'refused' ELSE 'waiting' END;
      IF other IS NOT NULL THEN used := used || other; END IF;
    END IF;
    RETURN NEXT;
  END LOOP;
END $$;

-- One word for the deal: 'waiting', 'refused', or NULL when no reversal is open.
CREATE FUNCTION app_private.deal_reversal_open(p_tx uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN bool_or(v.status = 'waiting') THEN 'waiting' WHEN bool_or(v.status = 'refused') THEN 'refused' END FROM app_private.deal_reversed_payments(p_tx) v $$;

-- ---------------------------------------------------------------- the one calculation
CREATE TYPE app_private.deal_money_row AS (
  reservation_id uuid, client_id uuid, closed boolean, deposit numeric, deposit_known boolean, payments numeric, paid numeric,
  refunded numeric, kept numeric, moved numeric, to_approve numeric, to_pay numeric, waiting numeric, available numeric,
  needs_decision boolean,
  -- A typed deposit: 'waiting' for a second person, or 'rejected' by them and to be typed again.
  deposit_check text,
  -- A reversed instalment payment that was not recorded again: 'waiting' for a second person, or 'refused' by them.
  reversal_check text, settled boolean, since timestamptz);

-- One deal's money (p_tx), or every cancelled or expired deal that has any. Nothing else adds it up.
CREATE FUNCTION app_private.deal_money_rows(p_tx uuid DEFAULT NULL) RETURNS SETOF app_private.deal_money_row
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH t AS (
    SELECT r.id, r.data, r.updated_at, coalesce(r.data->>'reservation_status', '') IN ('cancelled', 'expired') AS closed, s.id AS settlement, s.deposit AS settled_deposit, s.decided_at, s.deposit_agreed,
      -- Something says money arrived: a receipt, a confirmation, or the payment status somebody chose.
      -- A reservation older than the receipt rule, or brought in from elsewhere, may have no receipt.
      nullif(r.data->>'payment_evidence_file_id', '') IS NOT NULL OR nullif(r.data->>'payment_confirmed_at', '') IS NOT NULL OR nullif(r.data->>'confirmed_at', '') IS NOT NULL
        OR coalesce(r.data->>'reservation_status', '') IN ('confirmed', 'sold') OR coalesce(r.data->>'payment_status', '') IN ('paid', 'cheque_received') AS evidence, coalesce(app_private.commerce_num(r.data->>'reservation_amount'), 0) AS fee,
      (SELECT coalesce(sum(p.amount), 0) FROM public.app_instalment_schedules h JOIN public.app_instalments i ON i.schedule_id = h.id
         JOIN public.app_instalment_payments p ON p.instalment_id = i.id AND p.voided_at IS NULL WHERE h.reservation_id = r.id) AS payments,
      CASE WHEN EXISTS (SELECT 1 FROM public.app_instalment_schedules h JOIN public.app_instalments i ON i.schedule_id = h.id
         JOIN public.app_instalment_payments p ON p.instalment_id = i.id AND p.voided_at IS NOT NULL WHERE h.reservation_id = r.id) THEN app_private.deal_reversal_open(r.id) END AS reversal_check
    FROM public.records r LEFT JOIN public.app_deal_settlements s ON s.reservation_id = r.id
    WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'reservations')
      AND CASE WHEN p_tx IS NOT NULL THEN r.id = p_tx ELSE r.data->>'reservation_status' IN ('cancelled', 'expired') END),
  m AS (SELECT t.*,
      -- A confirmed payment is the reservation amount. One never confirmed, or saved as 0, is not known.
      CASE WHEN t.settlement IS NOT NULL THEN t.settled_deposit WHEN t.evidence AND t.fee > 0 AND nullif(t.data->>'payment_confirmed_at', '') IS NOT NULL THEN t.fee END AS dep
    FROM t WHERE p_tx IS NOT NULL OR t.evidence OR t.payments > 0 OR t.reversal_check IS NOT NULL OR t.settlement IS NOT NULL),
  x AS (SELECT m.*, s.*, c.* FROM m, LATERAL (SELECT
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'refund' AND k.status = 'paid'), 0) AS refunded,
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'deduction' AND k.status = 'approved'), 0) AS kept,
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'move' AND k.status = 'approved'), 0) AS moved,
      coalesce(sum(k.amount) FILTER (WHERE k.status = 'requested'), 0) AS to_approve,
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'refund' AND k.status = 'approved'), 0) AS to_pay,
      max(greatest(k.requested_at, k.approved_at, k.paid_at, k.closed_at)) AS step_at
    FROM public.app_deal_money_steps k WHERE k.reservation_id = m.id) s, LATERAL (SELECT
      CASE WHEN bool_or(c.status = 'requested') THEN 'waiting' WHEN m.deposit_agreed = false THEN 'rejected' END AS deposit_check, greatest(max(greatest(c.requested_at, c.closed_at)), (SELECT max(v.decided_at) FROM public.app_deal_reversal_checks v WHERE v.reservation_id = m.id)) AS check_at
    FROM public.app_deal_deposit_checks c WHERE c.reservation_id = m.id) c),
  y AS (SELECT x.*, coalesce(x.dep, 0) + x.payments AS paid, coalesce(x.dep, 0) + x.payments - x.refunded - x.kept - x.moved - x.to_approve - x.to_pay AS available,
      x.closed AND x.settlement IS NULL AND (x.evidence OR x.payments > 0 OR x.reversal_check IS NOT NULL) AS needs_decision FROM x)
  SELECT y.id, app_private.inventory_id(y.data->'client_id'), y.closed, coalesce(y.dep, 0), NOT y.evidence OR y.dep IS NOT NULL, y.payments, y.paid,
    y.refunded, y.kept, y.moved, y.to_approve, y.to_pay, y.to_approve + y.to_pay, y.available, y.needs_decision, y.deposit_check, y.reversal_check,
    y.closed AND NOT y.needs_decision AND y.deposit_check IS NULL AND y.reversal_check IS NULL AND y.available = 0 AND y.to_approve + y.to_pay = 0,
    coalesce(greatest(y.step_at, y.check_at), y.decided_at, public.try_timestamptz(y.data->>'cancelled_at'), y.updated_at)
  FROM y $$;

-- One word for the lists. NULL: the deal is open, or it closed with no money in it.
CREATE FUNCTION app_private.deal_money_state(m app_private.deal_money_row) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN m.closed IS NOT TRUE THEN NULL WHEN m.needs_decision THEN 'decision'
    WHEN m.deposit_check = 'waiting' THEN 'deposit_check' WHEN m.deposit_check = 'rejected' THEN 'deposit_retype'
    WHEN m.reversal_check = 'waiting' THEN 'reversal_check' WHEN m.reversal_check = 'refused' THEN 'reversal_record' WHEN m.to_approve > 0 THEN 'to_approve' WHEN m.to_pay > 0 THEN 'to_pay'
    WHEN m.available <> 0 THEN 'open' WHEN m.paid > 0 THEN 'settled' END $$;

-- ---------------------------------------------------------------- who, and the two-person rule
-- Who reads a deal's amounts: whoever sees its instalments, or works on refunds and sees the deal.
CREATE FUNCTION app_private.deal_money_reader(p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_foundation_administrator()
    OR (app_private.has('sales', 'collections.view') AND app_private.sales_client_scope(p_client, 'collections.view'))
    OR ((app_private.has('sales', 'refunds.request') OR app_private.has('sales', 'refunds.approve') OR app_private.has('sales', 'refunds.pay')) AND app_private.deal_in_scope(p_client)) $$;

CREATE FUNCTION app_private.refund_two_people() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce((SELECT (w.settings->'refunds'->>'two_people')::boolean FROM public.app_workspaces w WHERE w.id = app_private.workspace_of_kind('sales')), true) $$;

CREATE FUNCTION public.app_refund_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.commerce_require('refunds.settings');
  RETURN jsonb_build_object('two_people', app_private.refund_two_people());
END $$;

CREATE FUNCTION public.app_refund_settings_save(p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE ws uuid := app_private.workspace_of_kind('sales'); actor uuid := app_private.sales_actor(); was boolean; saved jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.commerce_require('refunds.settings');
  IF jsonb_typeof(p_settings->'two_people') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'refund_two_people: Choose whether two people are needed' USING ERRCODE = 'WS422';
  END IF;
  PERFORM 1 FROM public.app_workspaces WHERE id = ws FOR NO KEY UPDATE;
  was := app_private.refund_two_people();
  saved := jsonb_build_object('two_people', p_settings->'two_people');
  UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('refunds', saved), updated_at = now() WHERE id = ws;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (actor, ws, 'refund_settings_save', saved || jsonb_build_object('two_people_before', was));
  PERFORM app_private.commerce_log('rules', ws, 'refund_settings_saved', NULL, saved || jsonb_build_object('two_people_before', was));
  RETURN saved;
END $$;

-- ---------------------------------------------------------------- one step, asked for
-- The caller holds the unit's and the reservation's locks and has checked the permission.
CREATE FUNCTION app_private.deal_money_request(p_settlement uuid, p_tx uuid, p jsonb, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m app_private.deal_money_row; asked text := p->>'kind'; kind_ text; amt numeric; why text; req uuid := app_private.lz_uuid(p->>'request_id');
  s public.app_deal_money_steps; type_ text; to_ text := nullif(left(btrim(coalesce(p->>'payee', '')), 160), ''); to_why text := nullif(left(btrim(coalesce(p->>'payee_reason', '')), 500), '');
BEGIN
  IF req IS NULL THEN RAISE EXCEPTION 'request_required: This needs its request id; reload the page and try again' USING ERRCODE = 'WS422'; END IF;
  IF asked = 'move' THEN RAISE EXCEPTION 'move_not_ready: Moving money to another unit is not available yet' USING ERRCODE = 'WS422'; END IF;
  IF coalesce(asked, '') NOT IN ('refund', 'deduction', 'keep') THEN RAISE EXCEPTION 'money_decision: Choose what happens to the money' USING ERRCODE = 'WS422'; END IF;
  kind_ := CASE asked WHEN 'refund' THEN 'refund' ELSE 'deduction' END;
  SELECT * INTO m FROM app_private.deal_money_rows(p_tx);
  -- «No refund» keeps everything that is left; a refund or a deduction names its amount.
  amt := CASE WHEN asked = 'keep' THEN m.available ELSE app_private.commerce_num(p->>'amount') END;
  SELECT * INTO s FROM public.app_deal_money_steps WHERE request_id = req;
  IF s.id IS NOT NULL THEN
    IF s.reservation_id = p_tx AND s.kind = kind_ AND (asked = 'keep') = (coalesce(s.deduction_type, '') = 'no_refund')
       AND (asked = 'keep' OR s.amount = amt) AND s.payee IS NOT DISTINCT FROM to_ THEN RETURN s.id; END IF;
    RAISE EXCEPTION 'request_reused: This request already recorded something else; reload the page' USING ERRCODE = 'WS409';
  END IF;
  IF asked = 'keep' AND m.available <= 0 THEN RAISE EXCEPTION 'money_nothing: There is nothing left to decide on' USING ERRCODE = 'WS409'; END IF;
  IF amt IS NULL OR amt <= 0 OR amt <> round(amt, 2) THEN RAISE EXCEPTION 'money_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
  IF amt > m.available THEN RAISE EXCEPTION 'money_over: The amount is more than what is available (%)', m.available USING ERRCODE = 'WS422'; END IF;
  why := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
  IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
  type_ := CASE asked WHEN 'keep' THEN 'no_refund' WHEN 'deduction' THEN p->>'deduction_type' END;
  IF asked = 'deduction' AND coalesce(type_, '') NOT IN ('penalty', 'admin_fee', 'actual_cost', 'other') THEN
    RAISE EXCEPTION 'deduction_type: Choose what the deduction is for' USING ERRCODE = 'WS422';
  END IF;
  -- The refund goes to the client unless the request says otherwise, with its reason, for the approver to see.
  IF asked <> 'refund' AND to_ IS NOT NULL THEN RAISE EXCEPTION 'payee_refund: Only a refund has a payee' USING ERRCODE = 'WS422'; END IF;
  IF (to_ IS NULL) <> (to_why IS NULL) THEN RAISE EXCEPTION 'payee_reason: Write who receives the money and why it is not the client' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_deal_money_steps(settlement_id, reservation_id, kind, amount, reason, request_id, requested_by, payee, payee_reason, deduction_type, evidence, vat_treatment)
  VALUES (p_settlement, p_tx, kind_, amt, why, req, p_actor, to_, to_why, type_,
    CASE WHEN kind_ = 'deduction' THEN nullif(left(btrim(coalesce(p->>'evidence', '')), 500), '') END, CASE WHEN kind_ = 'deduction' THEN 'undecided' END) RETURNING * INTO s;
  PERFORM app_private.commerce_log('money_step', s.id, 'money_requested', p_tx, jsonb_build_object('kind', s.kind, 'amount', s.amount, 'reason', why, 'deduction_type', type_,
    'payee', to_, 'payee_reason', to_why));
  RETURN s.id;
END $$;

-- A typed deposit. Does it need a second person?
CREATE FUNCTION app_private.deal_deposit_needs_check(p_amount numeric, p_reservation numeric, p_agreed numeric) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_amount IS DISTINCT FROM p_agreed AND (coalesce(p_reservation, 0) <= 0 OR p_amount < p_reservation OR p_amount < coalesce(p_agreed, 0)) $$;

CREATE FUNCTION app_private.deal_deposit_ask(p_settlement uuid, p_tx public.records, p_amount numeric, p_before numeric, p_note text, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE made uuid; held numeric := app_private.commerce_num(p_tx.data->>'reservation_amount');
BEGIN
  INSERT INTO public.app_deal_deposit_checks(settlement_id, reservation_id, amount, amount_before, reservation_amount, note, requested_by)
  VALUES (p_settlement, p_tx.id, p_amount, p_before, held, p_note, p_actor) RETURNING id INTO made;
  PERFORM app_private.commerce_log('settlement', p_settlement, 'deposit_asked', p_tx.id,
    jsonb_build_object('check_id', made, 'amount', p_amount, 'before', p_before, 'reservation_amount', held, 'note', p_note));
  RETURN made;
END $$;

-- The decision on a cancelled deal's money, with its first step. Called by the cancellation itself,
-- and for a deal that was cancelled without one.
CREATE FUNCTION app_private.deal_money_decide(p_tx public.records, p jsonb, p_actor uuid, p_why text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m app_private.deal_money_row; dep numeric; source_ text; note_ text; price numeric; sid uuid; made uuid; why text; ask boolean := false;
BEGIN
  SELECT * INTO m FROM app_private.deal_money_rows(p_tx.id);
  -- Nothing paid: the deal closes as it always did.
  IF m.deposit_known AND m.paid = 0 AND m.reversal_check IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'money_decision_required: This deal has money paid. Decide first: refund it, or keep it with the reason' USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.commerce_require('refunds.request');
  IF m.deposit_known THEN dep := m.deposit; source_ := 'confirmed';
  ELSE
    dep := app_private.commerce_num(p->>'received_amount');
    note_ := nullif(left(btrim(coalesce(p->>'received_note', '')), 500), '');
    price := app_private.commerce_num(p_tx.data->>'agreed_price');
    IF dep IS NULL OR dep < 0 OR dep <> round(dep, 2) OR dep > coalesce(price, dep) THEN
      RAISE EXCEPTION 'received_amount: Write how much really arrived, from 0 to the deal''s price' USING ERRCODE = 'WS422';
    END IF;
    ask := app_private.deal_deposit_needs_check(dep, app_private.commerce_num(p_tx.data->>'reservation_amount'), NULL);
    IF ask AND note_ IS NULL THEN RAISE EXCEPTION 'received_note: Write how you know the amount that arrived; a colleague checks it' USING ERRCODE = 'WS422'; END IF;
    source_ := 'typed';
  END IF;
  INSERT INTO public.app_deal_settlements(workspace_id, reservation_id, client_id, project_id, unit_id, deposit, deposit_source, deposit_by, deposit_note, deposit_agreed, decided_by)
  VALUES (app_private.workspace_of_kind('sales'), p_tx.id, app_private.inventory_id(p_tx.data->'client_id'),
    coalesce(app_private.inventory_id(p_tx.data->'project_master_id'), app_private.inventory_id(p_tx.data->'project_id')), app_private.inventory_id(p_tx.data->'unit_id'),
    dep, source_, p_actor, note_, NOT ask, p_actor) RETURNING id INTO sid;
  IF ask THEN PERFORM app_private.deal_deposit_ask(sid, p_tx, dep, NULL, note_, p_actor); END IF;
  IF dep + m.payments > 0 THEN
    IF coalesce(p->>'kind', '') NOT IN ('refund', 'keep', 'move') THEN RAISE EXCEPTION 'money_decision: Choose what happens to the money' USING ERRCODE = 'WS422'; END IF;
    -- A refund takes the cancellation's own reason; keeping the money always needs one of its own.
    why := coalesce(nullif(btrim(coalesce(p->>'reason', '')), ''), CASE WHEN p->>'kind' = 'refund' THEN p_why END);
    made := app_private.deal_money_request(sid, p_tx.id, p || jsonb_build_object('reason', why,
      'amount', CASE WHEN p->>'kind' = 'refund' THEN CASE WHEN p ? 'amount' THEN p->'amount' ELSE to_jsonb(dep + m.payments) END END), p_actor);
    UPDATE public.app_deal_settlements SET decision = p->>'kind', decision_reason = left(why, 500) WHERE id = sid;
  END IF;
  PERFORM app_private.commerce_log('settlement', sid, 'money_decided', p_tx.id, jsonb_build_object('decision', CASE WHEN made IS NOT NULL THEN p->>'kind' END, 'deposit', dep,
    'deposit_source', source_, 'deposit_note', note_, 'payments', m.payments, 'reversed', m.reversal_check, 'step_id', made));
  RETURN made;
END $$;

-- ---------------------------------------------------------------- the card
CREATE FUNCTION app_private.person_names(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en) FROM public.users u WHERE u.id = p_user $$;

CREATE FUNCTION public.app_deal_money(p_tx uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE tx public.records; client uuid; m app_private.deal_money_row; me uuid := app_private.sales_actor(); two boolean := app_private.refund_two_people();
  s public.app_deal_settlements; admin boolean := app_private.is_foundation_administrator();
BEGIN
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = (SELECT id FROM public.models WHERE name = 'reservations');
  client := app_private.inventory_id(tx.data->'client_id');
  IF tx.id IS NULL OR NOT app_private.deal_in_scope(client) THEN RAISE EXCEPTION 'deal_not_found: This deal is not available' USING ERRCODE = 'WS404'; END IF;
  SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
  -- Whoever sees the deal but not its amounts gets the state alone.
  IF NOT app_private.deal_money_reader(client) THEN RETURN jsonb_build_object('visible', false, 'state', app_private.deal_money_state(m)); END IF;
  SELECT * INTO s FROM public.app_deal_settlements WHERE reservation_id = tx.id;
  RETURN jsonb_build_object('visible', true, 'state', app_private.deal_money_state(m), 'two_people', two,
    'totals', jsonb_build_object('deposit', m.deposit, 'deposit_known', m.deposit_known, 'payments', m.payments, 'paid', m.paid, 'refunded', m.refunded, 'kept', m.kept, 'moved', m.moved,
      'waiting', m.waiting, 'available', m.available,
      'reservation_amount', app_private.commerce_num(tx.data->>'reservation_amount')),
    'evidence_file_id', nullif(tx.data->>'payment_evidence_file_id', ''),
    -- Typed deposits a second person agrees to, newest first.
    'deposit_checks', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', c.id, 'amount', c.amount, 'before', c.amount_before, 'reservation_amount', c.reservation_amount, 'note', c.note,
        'status', c.status, 'requested_at', c.requested_at, 'requested_by', app_private.person_names(c.requested_by), 'mine', nullif(c.requested_by = me, false),
        'closed_at', c.closed_at, 'closed_by', app_private.person_names(c.closed_by), 'close_reason', c.close_reason,
        'blocked', CASE WHEN two AND c.status = 'requested' AND c.requested_by = me THEN 'own_request' END)) ORDER BY c.requested_at DESC, c.id)
      FROM public.app_deal_deposit_checks c WHERE c.reservation_id = tx.id), '[]'::jsonb),
    -- Instalment payments reversed on this deal, shown while cancelling and to whoever agrees to them.
    'reversed_payments', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', x.id, 'amount', x.amount, 'paid_on', x.paid_on, 'method', x.method, 'reference', x.reference,
        'receipt_file_id', x.receipt_file_id, 'instalment_id', x.instalment_id, 'recorded_by', app_private.person_names(x.recorded_by), 'reversed_at', x.voided_at, 'reversed_by', app_private.person_names(x.voided_by), 'reason', x.void_reason, 'status', v.status,
        'answer', (SELECT jsonb_strip_nulls(jsonb_build_object('agreed', c.agreed, 'reason', c.reason, 'at', c.decided_at, 'by', app_private.person_names(c.decided_by))) FROM public.app_deal_reversal_checks c
          WHERE c.payment_id = x.id ORDER BY c.id DESC LIMIT 1),
        'blocked', CASE WHEN two AND v.status IN ('waiting', 'refused') THEN CASE WHEN x.voided_by = me THEN 'own_reversal' WHEN s.decided_by = me OR tx.data->>'cancelled_by' = me::text THEN 'own_decision' END END)) ORDER BY x.voided_at DESC, x.id)
      FROM app_private.deal_reversed_payments(tx.id) v JOIN public.app_instalment_payments x ON x.id = v.payment_id), '[]'::jsonb),
    'settlement', CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('decision', s.decision, 'reason', s.decision_reason, 'at', s.decided_at, 'by', app_private.person_names(s.decided_by),
      'deposit_source', s.deposit_source, 'deposit_note', s.deposit_note, 'deposit_agreed', s.deposit_agreed, 'deposit_by', app_private.person_names(s.deposit_by)) END,
    'can', jsonb_build_object('request', admin OR app_private.has('sales', 'refunds.request'), 'approve', admin OR app_private.has('sales', 'refunds.approve'), 'pay', admin OR app_private.has('sales', 'refunds.pay')),
    'steps', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', k.id, 'kind', k.kind, 'amount', k.amount, 'reason', nullif(k.reason, ''), 'status', k.status,
        'deduction_type', k.deduction_type, 'evidence', k.evidence, 'vat_treatment', k.vat_treatment, 'before_rules', nullif(k.before_rules, false),
        'requested_at', k.requested_at, 'approved_at', k.approved_at, 'paid_at', k.paid_at, 'paid_on', k.paid_on, 'method', k.method, 'reference', k.reference, 'receipt_file_id', k.receipt_file_id,
        'paid_from', k.paid_from, 'payee', k.payee, 'payee_reason', k.payee_reason, 'closed_at', k.closed_at, 'close_reason', k.close_reason, 'mine', nullif(k.requested_by = me, false),
        -- Why this person cannot take the step's next action, when the two-person rule is the reason.
        'blocked', CASE WHEN two AND k.status = 'requested' AND k.kind <> 'refund' AND k.requested_by = me THEN 'own_request'
                        WHEN two AND k.status = 'approved' AND k.kind = 'refund' AND k.approved_by = me THEN 'own_approval' END,
        'requested_by', app_private.person_names(k.requested_by), 'approved_by', app_private.person_names(k.approved_by),
        'paid_by', app_private.person_names(k.paid_by), 'closed_by', app_private.person_names(k.closed_by))) ORDER BY k.requested_at, k.id)
      FROM public.app_deal_money_steps k WHERE k.reservation_id = tx.id), '[]'::jsonb));
END $$;

CREATE FUNCTION public.app_deal_money_action(p_action text, p_tx uuid, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); actor uuid := app_private.sales_actor(); rm uuid := (SELECT id FROM public.models WHERE name = 'reservations');
  tx public.records; unit uuid; s public.app_deal_settlements; k public.app_deal_money_steps; c public.app_deal_deposit_checks; pay public.app_instalment_payments; open_ text; m app_private.deal_money_row; two boolean; why text; made uuid; dep numeric;
  on_ date; ref text; receipt uuid; event_ text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('decide', 'request', 'correct_deposit', 'approve_deposit', 'reject_deposit', 'agree_reversal', 'refuse_reversal', 'approve', 'reject', 'withdraw', 'pay', 'reverse') THEN
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  PERFORM app_private.commerce_require(CASE WHEN p_action IN ('decide', 'request', 'correct_deposit', 'withdraw') THEN 'refunds.request' WHEN p_action = 'pay' THEN 'refunds.pay' ELSE 'refunds.approve' END);
  -- The unit first, then the reservation: the order every other path keeps. Everything below is
  -- worked out again under these locks, so two people cannot spend the same riyals.
  SELECT app_private.inventory_id(r.data->'unit_id') INTO unit FROM public.records r WHERE r.id = p_tx AND r.model_id = rm;
  PERFORM 1 FROM public.records WHERE id = unit FOR UPDATE;
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm FOR UPDATE;
  IF tx.id IS NULL OR NOT app_private.deal_in_scope(app_private.inventory_id(tx.data->'client_id')) THEN
    RAISE EXCEPTION 'deal_not_found: This deal is not available' USING ERRCODE = 'WS404';
  END IF;
  IF coalesce(tx.data->>'reservation_status', '') NOT IN ('cancelled', 'expired') THEN RAISE EXCEPTION 'deal_open: Cancel the reservation first' USING ERRCODE = 'WS409'; END IF;
  two := app_private.refund_two_people();
  why := nullif(left(btrim(coalesce(p->>'reason', '')), 500), '');
  SELECT * INTO s FROM public.app_deal_settlements WHERE reservation_id = tx.id FOR UPDATE;

  IF p_action = 'decide' THEN
    IF s.id IS NOT NULL THEN RAISE EXCEPTION 'money_decided: This deal''s money was already decided on; reload it' USING ERRCODE = 'WS409'; END IF;
    made := app_private.deal_money_decide(tx, p, actor, tx.data->>'cancel_reason');
    IF NOT EXISTS (SELECT 1 FROM public.app_deal_settlements WHERE reservation_id = tx.id) THEN
      RAISE EXCEPTION 'money_nothing: There is nothing left to decide on' USING ERRCODE = 'WS409';
    END IF;
    event_ := 'money_decided';

  ELSIF p_action = 'request' THEN
    IF s.id IS NULL THEN RAISE EXCEPTION 'money_decision_required: Decide on this deal''s money first' USING ERRCODE = 'WS409'; END IF;
    made := app_private.lz_uuid(p->>'request_id');
    -- The same press again: the step it made, and nothing new on the timeline.
    IF EXISTS (SELECT 1 FROM public.app_deal_money_steps x WHERE x.request_id = made) THEN
      RETURN jsonb_build_object('ok', true, 'step_id', app_private.deal_money_request(s.id, tx.id, p, actor), 'replayed', true);
    END IF;
    made := app_private.deal_money_request(s.id, tx.id, p, actor);
    event_ := 'money_requested';

  ELSIF p_action = 'correct_deposit' THEN
    -- Only an amount a person typed, or one copied from before: a confirmed payment is the reservation's.
    IF s.id IS NULL OR s.deposit_source = 'confirmed' THEN RAISE EXCEPTION 'deposit_confirmed: This deposit was confirmed with the reservation' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    dep := app_private.commerce_num(p->>'received_amount');
    IF dep IS NULL OR dep < 0 OR dep <> round(dep, 2) OR dep > coalesce(app_private.commerce_num(tx.data->>'agreed_price'), dep) THEN
      RAISE EXCEPTION 'received_amount: Write how much really arrived, from 0 to the deal''s price' USING ERRCODE = 'WS422';
    END IF;
    SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
    IF m.available + dep - s.deposit < 0 THEN
      RAISE EXCEPTION 'deposit_used: This deal''s steps already use more than that; reject or reverse them first' USING ERRCODE = 'WS409';
    END IF;
    -- A new amount takes the place of one still waiting; the old one stays in the history.
    UPDATE public.app_deal_deposit_checks SET status = 'replaced', closed_by = actor, closed_at = now() WHERE settlement_id = s.id AND status = 'requested';
    IF app_private.deal_deposit_needs_check(dep, app_private.commerce_num(tx.data->>'reservation_amount'), CASE WHEN s.deposit_agreed THEN s.deposit END) THEN
      -- An amount already agreed keeps counting until somebody agrees to the new one.
      made := app_private.deal_deposit_ask(s.id, tx, dep, CASE WHEN s.deposit_agreed THEN s.deposit END, why, actor);
      IF NOT s.deposit_agreed THEN UPDATE public.app_deal_settlements SET deposit = dep, deposit_by = actor, deposit_note = why WHERE id = s.id; END IF;
      event_ := 'money_deposit_asked';
    ELSE
      UPDATE public.app_deal_settlements SET deposit = dep, deposit_source = 'typed', deposit_by = actor, deposit_note = why, deposit_agreed = true WHERE id = s.id;
      PERFORM app_private.commerce_log('settlement', s.id, 'deposit_corrected', tx.id, jsonb_build_object('from', s.deposit, 'to', dep, 'reason', why));
      event_ := 'money_deposit_corrected';
    END IF;

  ELSIF p_action IN ('approve_deposit', 'reject_deposit') THEN
    SELECT * INTO c FROM public.app_deal_deposit_checks WHERE id = app_private.lz_uuid(p->>'check_id') AND reservation_id = tx.id FOR UPDATE;
    IF c.id IS NULL THEN RAISE EXCEPTION 'step_not_found: This step no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF c.status <> 'requested' THEN RAISE EXCEPTION 'money_state: This amount is no longer waiting' USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'approve_deposit' THEN
      IF two AND c.requested_by = actor THEN RAISE EXCEPTION 'two_people_request: You asked for this; a colleague approves it' USING ERRCODE = 'WS403'; END IF;
      SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
      IF m.available + c.amount - s.deposit < 0 THEN
        RAISE EXCEPTION 'deposit_used: This deal''s steps already use more than that; reject or reverse them first' USING ERRCODE = 'WS409';
      END IF;
      UPDATE public.app_deal_deposit_checks SET status = 'approved', closed_by = actor, closed_at = now() WHERE id = c.id;
      UPDATE public.app_deal_settlements SET deposit = c.amount, deposit_source = 'typed', deposit_by = c.requested_by, deposit_note = c.note, deposit_agreed = true WHERE id = s.id;
    ELSE
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_deal_deposit_checks SET status = 'rejected', closed_by = actor, closed_at = now(), close_reason = why WHERE id = c.id;
    END IF;
    PERFORM app_private.commerce_log('settlement', s.id, CASE p_action WHEN 'approve_deposit' THEN 'deposit_approved' ELSE 'deposit_rejected' END, tx.id,
      jsonb_build_object('check_id', c.id, 'amount', c.amount, 'before', s.deposit, 'reason', why, 'two_people', two));
    event_ := CASE p_action WHEN 'approve_deposit' THEN 'money_deposit_approved' ELSE 'money_deposit_rejected' END;

  ELSIF p_action IN ('agree_reversal', 'refuse_reversal') THEN
    IF s.id IS NULL THEN RAISE EXCEPTION 'money_decision_required: Decide on this deal''s money first' USING ERRCODE = 'WS409'; END IF;
    SELECT v.status INTO open_ FROM app_private.deal_reversed_payments(tx.id) v WHERE v.payment_id = app_private.lz_uuid(p->>'payment_id');
    IF open_ IS NULL THEN RAISE EXCEPTION 'step_not_found: This step no longer exists' USING ERRCODE = 'WS404'; END IF;
    IF open_ NOT IN ('waiting', 'refused') OR (open_ = 'refused' AND p_action = 'refuse_reversal') THEN
      RAISE EXCEPTION 'money_state: This reversed payment no longer waits' USING ERRCODE = 'WS409';
    END IF;
    SELECT * INTO pay FROM public.app_instalment_payments WHERE id = app_private.lz_uuid(p->>'payment_id');
    -- Neither the one who reversed it nor the one who decided on the deal's money.
    IF two AND (actor IN (pay.voided_by, s.decided_by) OR actor::text = tx.data->>'cancelled_by') THEN
      RAISE EXCEPTION 'two_people_reversal: You reversed this payment or cancelled the deal; a colleague agrees to it' USING ERRCODE = 'WS403';
    END IF;
    IF p_action = 'refuse_reversal' AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    INSERT INTO public.app_deal_reversal_checks(payment_id, settlement_id, reservation_id, agreed, reason, decided_by) VALUES (pay.id, s.id, tx.id, p_action = 'agree_reversal', why, actor);
    PERFORM app_private.commerce_log('settlement', s.id, CASE p_action WHEN 'agree_reversal' THEN 'reversal_agreed' ELSE 'reversal_refused' END, tx.id,
      jsonb_build_object('payment_id', pay.id, 'amount', pay.amount, 'reason', why, 'two_people', two));
    made := pay.id;
    event_ := CASE p_action WHEN 'agree_reversal' THEN 'money_reversal_agreed' ELSE 'money_reversal_refused' END;

  ELSE
    SELECT * INTO k FROM public.app_deal_money_steps WHERE id = app_private.lz_uuid(p->>'step_id') AND reservation_id = tx.id FOR UPDATE;
    IF k.id IS NULL THEN RAISE EXCEPTION 'step_not_found: This step no longer exists' USING ERRCODE = 'WS404'; END IF;
    made := k.id;

    IF p_action = 'approve' THEN
      IF k.status <> 'requested' THEN RAISE EXCEPTION 'money_state: Only a waiting step can be approved' USING ERRCODE = 'WS409'; END IF;
      -- Nobody acts after a deduction or a move is approved, so whoever asked for it does not approve it.
      IF two AND k.kind <> 'refund' AND k.requested_by = actor THEN
        RAISE EXCEPTION 'two_people_request: You asked for this; a colleague approves it' USING ERRCODE = 'WS403';
      END IF;
      SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
      IF m.available < 0 THEN RAISE EXCEPTION 'money_over: The amount is more than what is available (%)', greatest(m.available + k.amount, 0) USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_deal_money_steps SET status = 'approved', approved_by = actor, approved_at = now() WHERE id = k.id;
      PERFORM app_private.commerce_log('money_step', k.id, 'money_approved', tx.id, jsonb_build_object('kind', k.kind, 'amount', k.amount, 'two_people', two));
      event_ := 'money_approved';

    ELSIF p_action IN ('reject', 'withdraw') THEN
      -- The person who asked may take back a step nobody approved; an approver rejects any unpaid one.
      IF p_action = 'withdraw' AND k.requested_by IS DISTINCT FROM actor THEN RAISE EXCEPTION 'not_yours: Only the person who asked can withdraw it' USING ERRCODE = 'WS403'; END IF;
      IF k.status <> 'requested' AND NOT (p_action = 'reject' AND k.kind = 'refund' AND k.status = 'approved') THEN
        RAISE EXCEPTION 'money_state: This step can no longer be rejected' USING ERRCODE = 'WS409';
      END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_deal_money_steps SET status = 'rejected', closed_by = actor, closed_at = now(), close_reason = why WHERE id = k.id;
      PERFORM app_private.commerce_log('money_step', k.id, 'money_rejected', tx.id,
        jsonb_build_object('kind', k.kind, 'amount', k.amount, 'from', k.status, 'reason', why, 'withdrawn', p_action = 'withdraw'));
      event_ := 'money_rejected';

    ELSIF p_action = 'pay' THEN
      IF k.kind <> 'refund' OR k.status <> 'approved' THEN RAISE EXCEPTION 'money_state: Only an approved refund can be recorded as paid' USING ERRCODE = 'WS409'; END IF;
      IF two AND k.approved_by = actor THEN RAISE EXCEPTION 'two_people_pay: You approved this refund; a colleague records the payout' USING ERRCODE = 'WS403'; END IF;
      -- Whoever approved saw who receives the money; somebody else needs a new request.
      IF nullif(btrim(coalesce(p->>'payee', '')), '') IS DISTINCT FROM k.payee AND p ? 'payee' THEN
        RAISE EXCEPTION 'payee_fixed: Who receives the money was approved with the request; for somebody else, reject it and ask again' USING ERRCODE = 'WS409';
      END IF;
      on_ := app_private.commerce_date(p->>'paid_on');
      IF on_ IS NULL THEN RAISE EXCEPTION 'payment_date: Choose the payment date' USING ERRCODE = 'WS422'; END IF;
      IF on_ > app_private.commerce_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.collection_rules(s.workspace_id)->'payment_methods') x WHERE x.value->>'value' = p->>'method') THEN
        RAISE EXCEPTION 'payment_method: Choose how it was paid' USING ERRCODE = 'WS422';
      END IF;
      ref := nullif(left(btrim(coalesce(p->>'reference', '')), 120), '');
      IF nullif(p->>'receipt_file_id', '') IS NOT NULL THEN
        -- The payer's own upload, on no record: people who see a deal do not all see its amounts.
        SELECT f.id INTO receipt FROM public.files f WHERE f.id = app_private.lz_uuid(p->>'receipt_file_id') AND f.uploaded_by_user_id = actor AND f.record_id IS NULL;
        IF receipt IS NULL THEN RAISE EXCEPTION 'receipt_missing: Upload the receipt again' USING ERRCODE = 'WS422'; END IF;
      END IF;
      IF ref IS NULL AND receipt IS NULL THEN RAISE EXCEPTION 'payment_proof: Write the payment reference or attach the receipt' USING ERRCODE = 'WS422'; END IF;
      SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
      -- Nothing leaves the company while what arrived is not agreed.
      IF m.deposit_check IS NOT NULL THEN RAISE EXCEPTION 'deposit_waiting: A colleague has to agree to the amount that arrived first' USING ERRCODE = 'WS409'; END IF;
      IF m.reversal_check IS NOT NULL THEN RAISE EXCEPTION 'reversal_waiting: A payment reversed on this deal has to be agreed to or recorded again first' USING ERRCODE = 'WS409'; END IF;
      IF m.available < 0 THEN RAISE EXCEPTION 'money_over: The amount is more than what is available (%)', greatest(m.available + k.amount, 0) USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_deal_money_steps SET status = 'paid', paid_by = actor, paid_at = now(), paid_on = on_, method = p->>'method', reference = ref, receipt_file_id = receipt,
        paid_from = nullif(left(btrim(coalesce(p->>'paid_from', '')), 120), '') WHERE id = k.id;
      PERFORM app_private.commerce_log('money_step', k.id, 'money_paid', tx.id,
        jsonb_build_object('amount', k.amount, 'paid_on', on_, 'method', p->>'method', 'reference', ref, 'receipt_file_id', receipt, 'payee', k.payee, 'two_people', two));
      event_ := 'money_paid';

    ELSE -- reverse
      IF NOT (k.status = 'paid' OR (k.status = 'approved' AND k.kind <> 'refund')) THEN
        RAISE EXCEPTION 'money_state: This step has nothing to reverse; reject it instead' USING ERRCODE = 'WS409';
      END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_deal_money_steps SET status = 'reversed', closed_by = actor, closed_at = now(), close_reason = why WHERE id = k.id;
      PERFORM app_private.commerce_log('money_step', k.id, 'money_reversed', tx.id, jsonb_build_object('kind', k.kind, 'amount', k.amount, 'from', k.status, 'reason', why));
      event_ := 'money_reversed';
    END IF;
  END IF;

  -- The deal's timeline says what happened and who, without amounts.
  INSERT INTO public.app_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id)
  SELECT unit, tx.id, event_, u.data->>'unit_status', u.data->>'unit_status', actor FROM public.records u WHERE u.id = unit;
  RETURN jsonb_build_object('ok', true, 'step_id', made);
END $$;

-- ---------------------------------------------------------------- cancelling, and the old refund actions
SELECT pg_temp.lk_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$     d:=tx.data||jsonb_build_object('reservation_status','cancelled','cancelled_at',now(),'cancelled_by',actor,'cancel_reason',why);$old$,
  $new$     -- Money paid needs its decision in the same press: the cancellation and it are saved together or not at all.
     PERFORM app_private.deal_money_decide(tx, p_payload->'money', actor, why);
     d:=tx.data||jsonb_build_object('reservation_status','cancelled','cancelled_at',now(),'cancelled_by',actor,'cancel_reason',why);$new$);
SELECT pg_temp.lk_patch_until('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$ ELSIF p_action IN ('request_refund','approve_refund','mark_refund_paid') THEN$old$,
  $old$ ELSIF p_action='sell' THEN$old$,
  $new$ ELSIF p_action IN ('request_refund','approve_refund','mark_refund_paid') THEN
   RAISE EXCEPTION 'use_deal_money: Refunds are on the deal''s money card now; reload the page' USING ERRCODE='WS409';
$new$);

-- ---------------------------------------------------------------- reversing an instalment payment
-- On a closed deal it must not take back money already refunded or kept.
-- Every change here first locks the unit, then the reservation, and only then reads the status:
-- the order the money steps keep too. So a payment never waits for a step that waits for it, and
-- none is recorded on a deal that is being cancelled at that moment.
SELECT pg_temp.lk_patch('public.app_collection_action(text,uuid,jsonb)',
  $old$  -- Read, not locked: a lock here would cross the commercial lock order (unit, then
  -- reservation). A cancellation landing at this instant leaves the payment on record,
  -- on a closed schedule, for the refund.
$old$,
  $new$  -- Read first to know the client and the unit, then locked below in the commercial order (the unit, then the
  -- reservation), before any instalment and before the status is read. Keep that order: docs/sales/deal-money.md.
$new$,
  $old$  st := tx.data->>'reservation_status';
  IF st = 'draft' THEN$old$,
  $new$  IF p_action <> 'schedule_preview' THEN
    PERFORM 1 FROM public.records u WHERE u.id = app_private.inventory_id(tx.data->'unit_id') FOR UPDATE;
    SELECT * INTO tx FROM public.records WHERE id = p_reservation AND model_id = rm FOR UPDATE;
    IF tx.id IS NULL THEN RAISE EXCEPTION 'deal_not_found: This deal is not available' USING ERRCODE = 'WS404'; END IF;
  END IF;
  st := tx.data->>'reservation_status';
  IF st = 'draft' THEN$new$,
  $old$    UPDATE public.app_instalment_payments SET voided_at = now(), voided_by = actor, void_reason = reason WHERE id = pay.id;$old$,
  $new$    IF st IN ('cancelled', 'expired') AND EXISTS (SELECT 1 FROM public.app_deal_settlements x WHERE x.reservation_id = tx.id)
       AND (SELECT m.available FROM app_private.deal_money_rows(tx.id) m) < pay.amount THEN
      RAISE EXCEPTION 'void_settled: This money was already refunded or kept, or is waiting; reject or reverse that step first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_instalment_payments SET voided_at = now(), voided_by = actor, void_reason = reason WHERE id = pay.id;$new$);

-- Recording again a payment whose reversal was refused: the only money a closed deal takes, at its amount.
SELECT pg_temp.lk_patch('public.app_collection_action(text,uuid,jsonb)',
  $old$  IF st NOT IN ('confirmed', 'sold') AND p_action <> 'payment_void' THEN$old$,
  $new$  IF st NOT IN ('confirmed', 'sold') AND p_action <> 'payment_void' AND NOT (p_action = 'payment_record'
       AND EXISTS (SELECT 1 FROM app_private.deal_reversed_payments(tx.id) v WHERE v.status = 'refused' AND v.instalment_id = app_private.lz_uuid(p->>'instalment_id'))) THEN$new$,
  $old$    IF amt > line.outstanding THEN$old$,
  $new$    IF st NOT IN ('confirmed', 'sold') THEN -- locked above, so the same refusal is not recorded twice
      IF NOT EXISTS (SELECT 1 FROM app_private.deal_reversed_payments(tx.id) v WHERE v.status = 'refused' AND v.instalment_id = inst.id AND v.amount = amt) THEN
        RAISE EXCEPTION 'record_again: Record the reversed payment again at its own amount' USING ERRCODE = 'WS422';
      END IF;
    ELSIF amt > line.outstanding THEN$new$);

-- ---------------------------------------------------------------- the lists
SELECT pg_temp.lk_patch('public.app_deals()',
  $old$'refund_amount', r.data->'refund_amount',$old$,
  $new$'refund_amount', r.data->'refund_amount', 'money_state', app_private.deal_money_state(dm),$new$,
  $old$    LEFT JOIN LATERAL app_private.deal_record('ownership_transfer', r.id) t ON true$old$,
  $new$    LEFT JOIN LATERAL app_private.deal_record('ownership_transfer', r.id) t ON true
    LEFT JOIN app_private.deal_money_rows() dm ON dm.reservation_id = r.id$new$,
  $old$        OR r.data->>'refund_status' IN ('requested', 'approved'))$old$,
  $new$        -- However old: the client's money is not settled yet.
        OR dm.settled = false)$new$);

SELECT pg_temp.lk_patch('public.app_commission_list(text,uuid,uuid)',
  $old$          'refund_status', t.data->>'refund_status', 'handover',$old$,
  $new$          'refund_status', t.data->>'refund_status', 'money_state', (SELECT app_private.deal_money_state(dm) FROM app_private.deal_money_rows(t.id) dm), 'handover',$new$);

-- The board's «refund not paid» becomes «money not settled», counted from its last step. The
-- deals it reads need no closed ones any more: the money rows bring their own.
SELECT pg_temp.lk_patch('app_private.board_alarm_conditions(uuid,timestamptz)',
  $old$    WHERE r.model_id = rm AND (r.data->>'reservation_status' IN ('draft', 'confirmed', 'sold') OR r.data->>'refund_status' IN ('requested', 'approved'))),$old$,
  $new$    WHERE r.model_id = rm AND r.data->>'reservation_status' IN ('draft', 'confirmed', 'sold')),$new$,
  $old$    SELECT 'refund_pending', 'refund_pending:' || d.id, d.client_id, 'reservation', d.id::text, d.rep, d.updated_at,
      jsonb_build_object('refund_status', d.data->>'refund_status', 'refund_amount', d.data->'refund_amount', 'number', d.data->>'reservation_number')
    FROM deals d JOIN rules r ON r.k = 'refund_pending'
    WHERE d.data->>'refund_status' IN ('requested', 'approved') AND d.updated_at + r.after <= p_now$old$,
  $new$    SELECT 'refund_pending', 'refund_pending:' || dm.reservation_id, dm.client_id, 'reservation', dm.reservation_id::text, app_private.inventory_id(t.data->'sales_rep'), dm.since,
      jsonb_build_object('money_state', app_private.deal_money_state(dm), 'refund_amount', dm.available + dm.waiting, 'number', t.data->>'reservation_number')
    FROM app_private.deal_money_rows() dm JOIN public.records t ON t.id = dm.reservation_id JOIN rules r ON r.k = 'refund_pending'
    WHERE NOT dm.settled AND dm.since + r.after <= p_now$new$);

-- ---------------------------------------------------------------- who opens a refund's receipt
CREATE FUNCTION app_private.file_deal_money_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_deal_money_steps k JOIN public.app_deal_settlements s ON s.id = k.settlement_id
    WHERE k.receipt_file_id = p_file AND app_private.deal_money_reader(s.client_id))
    -- The client's own receipt, for whoever checks the amount that arrived.
    OR EXISTS (SELECT 1 FROM public.files f JOIN public.app_deal_settlements s ON s.reservation_id = f.record_id JOIN public.records t ON t.id = s.reservation_id
      WHERE f.id = p_file AND t.data->>'payment_evidence_file_id' = p_file::text AND app_private.deal_money_reader(s.client_id)) $$;
CREATE POLICY app_files_follow_deal_money ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_deal_money_visible(id));

-- ---------------------------------------------------------------- refunds recorded before
-- Each becomes a step with its people and dates. The deposit is the reservation amount, or the
-- refund itself where the reservation was saved with none. A cancelled deal with a receipt and no
-- refund gets nothing here: it comes back to the list as waiting for its decision.
INSERT INTO public.app_deal_settlements(workspace_id, reservation_id, client_id, project_id, unit_id, deposit, deposit_source, decision, decision_reason, decided_by, decided_at)
SELECT app_private.workspace_of_kind('sales'), r.id, app_private.inventory_id(r.data->'client_id'), coalesce(app_private.inventory_id(r.data->'project_master_id'), app_private.inventory_id(r.data->'project_id')),
  app_private.inventory_id(r.data->'unit_id'), greatest(coalesce(app_private.commerce_num(r.data->>'reservation_amount'), 0), app_private.commerce_num(r.data->>'refund_amount')), 'before_rules',
  'refund', nullif(left(r.data->>'refund_note', 500), ''), (SELECT u.id FROM public.users u WHERE u.id::text = r.data->>'refund_requested_by'),
  coalesce(public.try_timestamptz(r.data->>'refund_requested_at'), now())
FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
WHERE r.data->>'reservation_status' IN ('cancelled', 'expired') AND r.data->>'refund_status' IN ('requested', 'approved', 'paid')
  AND app_private.commerce_num(r.data->>'refund_amount') > 0
ON CONFLICT (reservation_id) DO NOTHING;

INSERT INTO public.app_deal_money_steps(settlement_id, reservation_id, kind, amount, reason, status, requested_by, requested_at, approved_by, approved_at, paid_by, paid_at, paid_on, before_rules)
SELECT s.id, r.id, 'refund', app_private.commerce_num(r.data->>'refund_amount'), coalesce(left(r.data->>'refund_note', 500), ''), r.data->>'refund_status',
  (SELECT u.id FROM public.users u WHERE u.id::text = r.data->>'refund_requested_by'), s.decided_at,
  (SELECT u.id FROM public.users u WHERE u.id::text = r.data->>'refund_approved_by'), public.try_timestamptz(r.data->>'refund_approved_at'),
  (SELECT u.id FROM public.users u WHERE u.id::text = r.data->>'refund_paid_by'), public.try_timestamptz(r.data->>'refund_paid_at'),
  (public.try_timestamptz(r.data->>'refund_paid_at') AT TIME ZONE 'Asia/Riyadh')::date, true
FROM public.app_deal_settlements s JOIN public.records r ON r.id = s.reservation_id
WHERE s.deposit_source = 'before_rules' AND NOT EXISTS (SELECT 1 FROM public.app_deal_money_steps k WHERE k.reservation_id = r.id);

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.deal_money_step_history(), app_private.deal_deposit_check_history(), app_private.deal_reversal_check_history(), app_private.deal_reversed_payments(uuid), app_private.deal_reversal_open(uuid), app_private.deal_settlement_keep(), app_private.deal_deposit_needs_check(numeric, numeric, numeric),
  app_private.deal_deposit_ask(uuid, public.records, numeric, numeric, text, uuid), app_private.deal_money_rows(uuid), app_private.deal_money_state(app_private.deal_money_row),
  app_private.deal_money_reader(uuid), app_private.refund_two_people(), app_private.person_names(uuid), app_private.deal_money_request(uuid, uuid, jsonb, uuid),
  app_private.deal_money_decide(public.records, jsonb, uuid, text)
  FROM PUBLIC, anon, authenticated;
-- The files read rule runs as the reader.
REVOKE ALL ON FUNCTION app_private.file_deal_money_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_deal_money_visible(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.app_deal_money(uuid), public.app_deal_money_action(text, uuid, jsonb), public.app_refund_settings(), public.app_refund_settings_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_deal_money(uuid), public.app_deal_money_action(text, uuid, jsonb), public.app_refund_settings(), public.app_refund_settings_save(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
