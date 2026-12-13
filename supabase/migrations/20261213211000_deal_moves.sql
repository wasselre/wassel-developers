-- A cancelled deal's money moved to the client's other unit (owner, 13 Dec 2026; Sales review points 22
-- and 23; docs/sales/deal-money.md). Released together with 20261213210000.
--
-- 1. A move names an open deal of the same client, at the request or later. Another person approves it,
--    for the deal they saw: neither the one who asked nor the one who chose the deal.
-- 2. Approved, it first covers the new deal's deposit where nothing else has, then its earliest
--    instalments. What finds no place yet waits for the schedule, and is placed when it is saved.
-- 3. The money counts once: it leaves the cancelled deal and is paid on the new one. The instalment
--    payments a move makes carry its id, are left out of the client's own payments, and are undone
--    only by reversing the move.
-- 4. A deposit covered by a move holds and confirms the new reservation as a receipt does.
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

-- ---------------------------------------------------------------- columns
ALTER TABLE public.app_deal_money_steps
  ADD COLUMN target_reservation_id uuid REFERENCES public.records(id),
  ADD COLUMN target_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- The bank transfer between the two projects' accounts, when they differ.
  ADD COLUMN transfer_reference text CHECK (char_length(transfer_reference) <= 120),
  -- How much of an approved move went to the new deal's deposit; the rest is for its instalments.
  ADD COLUMN to_deposit numeric(14,2) NOT NULL DEFAULT 0 CHECK (to_deposit >= 0 AND to_deposit <= amount),
  ADD CONSTRAINT app_deal_money_steps_move CHECK (kind = 'move' OR (target_reservation_id IS NULL AND transfer_reference IS NULL AND to_deposit = 0)),
  ADD CONSTRAINT app_deal_money_steps_target CHECK (kind <> 'move' OR status NOT IN ('approved', 'reversed') OR target_reservation_id IS NOT NULL),
  ADD CONSTRAINT app_deal_money_steps_other_deal CHECK (target_reservation_id <> reservation_id);
CREATE INDEX app_deal_money_steps_moved_in ON public.app_deal_money_steps(target_reservation_id) WHERE target_reservation_id IS NOT NULL;

ALTER TABLE public.app_instalment_payments ADD COLUMN move_step_id uuid REFERENCES public.app_deal_money_steps(id);
CREATE INDEX app_instalment_payments_move ON public.app_instalment_payments(move_step_id) WHERE move_step_id IS NOT NULL;

ALTER TYPE app_private.deal_money_row ADD ATTRIBUTE moved_in numeric;
-- A move waits for somebody to choose the deal it goes to.
ALTER TYPE app_private.deal_money_row ADD ATTRIBUTE needs_target boolean;

CREATE OR REPLACE FUNCTION app_private.deal_money_step_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'money_history: A money step is never deleted; reverse it with a reason' USING ERRCODE = 'WS409'; END IF;
  IF (NEW.id, NEW.settlement_id, NEW.reservation_id, NEW.kind, NEW.amount, NEW.reason, NEW.request_id, NEW.requested_at, NEW.deduction_type, NEW.evidence, NEW.payee, NEW.payee_reason, NEW.before_rules)
       IS DISTINCT FROM (OLD.id, OLD.settlement_id, OLD.reservation_id, OLD.kind, OLD.amount, OLD.reason, OLD.request_id, OLD.requested_at, OLD.deduction_type, OLD.evidence, OLD.payee, OLD.payee_reason, OLD.before_rules)
     OR (NEW.requested_by IS DISTINCT FROM OLD.requested_by AND NEW.requested_by IS NOT NULL)
     OR (OLD.approved_at IS NOT NULL AND (NEW.approved_at IS DISTINCT FROM OLD.approved_at OR (NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NEW.approved_by IS NOT NULL)))
     OR (OLD.status IN ('paid', 'rejected', 'reversed') AND (NEW.paid_on, NEW.paid_at, NEW.method, NEW.reference, NEW.receipt_file_id, NEW.paid_from)
           IS DISTINCT FROM (OLD.paid_on, OLD.paid_at, OLD.method, OLD.reference, OLD.receipt_file_id, OLD.paid_from))
     -- A move's deal may be chosen or changed until it is approved, never after.
     OR (OLD.status <> 'requested' AND ((NEW.target_reservation_id, NEW.transfer_reference, NEW.to_deposit) IS DISTINCT FROM (OLD.target_reservation_id, OLD.transfer_reference, OLD.to_deposit)
           OR (NEW.target_by IS DISTINCT FROM OLD.target_by AND NEW.target_by IS NOT NULL)))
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

-- ---------------------------------------------------------------- the one calculation, with moves
-- What says this reservation's deposit is there: the client's receipt, or a move that covers it.
-- A covered deposit stays covered: inventory_guard refuses every change to a reservation's amount, and
-- reversing the move clears deposit_moved_step.
CREATE FUNCTION app_private.deposit_evidence(p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(nullif(p_data->>'payment_evidence_file_id', ''), nullif(p_data->>'deposit_moved_step', '')) $$;

-- The part of the reservation amount the client still pays here: all of it, less what moves covered.
CREATE FUNCTION app_private.deal_own_deposit(p_tx uuid, p_data jsonb) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT greatest(coalesce(app_private.commerce_num(p_data->>'reservation_amount'), 0)
    - (SELECT coalesce(sum(k.to_deposit), 0) FROM public.app_deal_money_steps k WHERE k.target_reservation_id = p_tx AND k.kind = 'move' AND k.status = 'approved'), 0) $$;

CREATE OR REPLACE FUNCTION app_private.deal_money_rows(p_tx uuid DEFAULT NULL) RETURNS SETOF app_private.deal_money_row
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH t AS (
    SELECT r.id, r.data, r.updated_at, coalesce(r.data->>'reservation_status', '') IN ('cancelled', 'expired') AS closed, s.id AS settlement, s.deposit AS settled_deposit, s.decided_at, s.deposit_agreed,
      -- A deposit covered by money moved from another deal is not the client's own money here: it is in moved_in.
      nullif(r.data->>'payment_evidence_file_id', '') IS NOT NULL OR (nullif(r.data->>'deposit_moved_step', '') IS NULL AND (
      -- Something says money arrived: a receipt, a confirmation, or the payment status somebody chose.
      -- A reservation older than the receipt rule, or brought in from elsewhere, may have no receipt.
        nullif(r.data->>'payment_confirmed_at', '') IS NOT NULL OR nullif(r.data->>'confirmed_at', '') IS NOT NULL
        OR coalesce(r.data->>'reservation_status', '') IN ('confirmed', 'sold') OR coalesce(r.data->>'payment_status', '') IN ('paid', 'cheque_received'))) AS evidence, app_private.deal_own_deposit(r.id, r.data) AS fee,
      (SELECT coalesce(sum(k.amount), 0) FROM public.app_deal_money_steps k WHERE k.target_reservation_id = r.id AND k.kind = 'move' AND k.status = 'approved') AS moved_in,
      (SELECT coalesce(sum(p.amount), 0) FROM public.app_instalment_schedules h JOIN public.app_instalments i ON i.schedule_id = h.id
         JOIN public.app_instalment_payments p ON p.instalment_id = i.id AND p.voided_at IS NULL AND p.move_step_id IS NULL WHERE h.reservation_id = r.id) AS payments,
      CASE WHEN EXISTS (SELECT 1 FROM public.app_instalment_schedules h JOIN public.app_instalments i ON i.schedule_id = h.id
         JOIN public.app_instalment_payments p ON p.instalment_id = i.id AND p.voided_at IS NOT NULL WHERE h.reservation_id = r.id) THEN app_private.deal_reversal_open(r.id) END AS reversal_check
    FROM public.records r LEFT JOIN public.app_deal_settlements s ON s.reservation_id = r.id
    WHERE r.model_id = (SELECT m.id FROM public.models m WHERE m.name = 'reservations')
      AND CASE WHEN p_tx IS NOT NULL THEN r.id = p_tx ELSE r.data->>'reservation_status' IN ('cancelled', 'expired') END),
  m AS (SELECT t.*,
      -- A confirmed payment is the reservation amount. One never confirmed, or saved as 0, is not known.
      CASE WHEN t.settlement IS NOT NULL THEN t.settled_deposit WHEN t.evidence AND t.fee > 0 AND nullif(t.data->>'payment_confirmed_at', '') IS NOT NULL THEN t.fee END AS dep
    FROM t WHERE p_tx IS NOT NULL OR t.evidence OR t.payments > 0 OR t.moved_in > 0 OR t.reversal_check IS NOT NULL OR t.settlement IS NOT NULL),
  x AS (SELECT m.*, s.*, c.* FROM m, LATERAL (SELECT
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'refund' AND k.status = 'paid'), 0) AS refunded,
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'deduction' AND k.status = 'approved'), 0) AS kept,
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'move' AND k.status = 'approved'), 0) AS moved,
      coalesce(sum(k.amount) FILTER (WHERE k.status = 'requested'), 0) AS to_approve,
      coalesce(sum(k.amount) FILTER (WHERE k.kind = 'refund' AND k.status = 'approved'), 0) AS to_pay,
      bool_or(k.kind = 'move' AND k.status = 'requested' AND k.target_reservation_id IS NULL) AS needs_target,
      max(greatest(k.requested_at, k.approved_at, k.paid_at, k.closed_at)) AS step_at
    FROM public.app_deal_money_steps k WHERE k.reservation_id = m.id) s, LATERAL (SELECT
      CASE WHEN bool_or(c.status = 'requested') THEN 'waiting' WHEN m.deposit_agreed = false THEN 'rejected' END AS deposit_check, greatest(max(greatest(c.requested_at, c.closed_at)), (SELECT max(v.decided_at) FROM public.app_deal_reversal_checks v WHERE v.reservation_id = m.id)) AS check_at
    FROM public.app_deal_deposit_checks c WHERE c.reservation_id = m.id) c),
  y AS (SELECT x.*, coalesce(x.dep, 0) + x.payments + x.moved_in AS paid, coalesce(x.dep, 0) + x.payments + x.moved_in - x.refunded - x.kept - x.moved - x.to_approve - x.to_pay AS available,
      x.closed AND x.settlement IS NULL AND (x.evidence OR x.payments > 0 OR x.moved_in > 0 OR x.reversal_check IS NOT NULL) AS needs_decision FROM x)
  SELECT y.id, app_private.inventory_id(y.data->'client_id'), y.closed, coalesce(y.dep, 0), NOT y.evidence OR y.dep IS NOT NULL, y.payments, y.paid,
    y.refunded, y.kept, y.moved, y.to_approve, y.to_pay, y.to_approve + y.to_pay, y.available, y.needs_decision, y.deposit_check, y.reversal_check,
    y.closed AND NOT y.needs_decision AND y.deposit_check IS NULL AND y.reversal_check IS NULL AND y.available = 0 AND y.to_approve + y.to_pay = 0,
    coalesce(greatest(y.step_at, y.check_at), y.decided_at, public.try_timestamptz(y.data->>'cancelled_at'), y.updated_at), y.moved_in, coalesce(y.needs_target, false)
  FROM y $$;

CREATE OR REPLACE FUNCTION app_private.deal_money_state(m app_private.deal_money_row) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN m.closed IS NOT TRUE THEN NULL WHEN m.needs_decision THEN 'decision'
    WHEN m.deposit_check = 'waiting' THEN 'deposit_check' WHEN m.deposit_check = 'rejected' THEN 'deposit_retype'
    WHEN m.reversal_check = 'waiting' THEN 'reversal_check' WHEN m.reversal_check = 'refused' THEN 'reversal_record' WHEN m.needs_target THEN 'choose_target' WHEN m.to_approve > 0 THEN 'to_approve' WHEN m.to_pay > 0 THEN 'to_pay'
    WHEN m.available <> 0 THEN 'open' WHEN m.paid > 0 THEN 'settled' END $$;

-- A payment made by a move is undone with the move, so it is never a payment somebody reversed.
SELECT pg_temp.lk_patch('app_private.deal_reversed_payments(uuid)',
  $old$AND x.voided_at IS NOT NULL ORDER BY$old$, $new$AND x.voided_at IS NOT NULL AND x.move_step_id IS NULL ORDER BY$new$,
  $old$AND x.voided_at IS NULL AND x.recorded_at$old$, $new$AND x.voided_at IS NULL AND x.move_step_id IS NULL AND x.recorded_at$new$);

-- ---------------------------------------------------------------- the deal the money goes to
-- What it still needs: its price, less everything paid and a deposit still to be confirmed.
CREATE FUNCTION app_private.deal_move_need(p_tx public.records) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT greatest(coalesce(app_private.commerce_num(p_tx.data->>'agreed_price'), 0) - m.paid - CASE WHEN m.deposit_known THEN 0 ELSE app_private.deal_own_deposit(p_tx.id, p_tx.data) END, 0)
  FROM app_private.deal_money_rows(p_tx.id) m $$;

CREATE FUNCTION app_private.deal_project(p_data jsonb) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT coalesce(app_private.inventory_id(p_data->'project_master_id'), app_private.inventory_id(p_data->'project_id')) $$;

CREATE FUNCTION app_private.deal_move_check(p_from public.records, p_target uuid, p_amount numeric, p_transfer text) RETURNS public.records
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE tgt public.records; need numeric;
BEGIN
  SELECT * INTO tgt FROM public.records WHERE id = p_target AND model_id = p_from.model_id;
  IF tgt.id IS NULL OR tgt.id = p_from.id OR app_private.inventory_id(tgt.data->'client_id') IS DISTINCT FROM app_private.inventory_id(p_from.data->'client_id') THEN
    RAISE EXCEPTION 'move_target: Choose another reservation of the same client' USING ERRCODE = 'WS422';
  END IF;
  IF coalesce(tgt.data->>'reservation_status', '') NOT IN ('draft', 'confirmed')
     OR (tgt.data->>'reservation_status' = 'draft' AND public.try_timestamptz(tgt.data->>'expires_at') <= now() AND app_private.deposit_evidence(tgt.data) IS NULL) THEN
    RAISE EXCEPTION 'move_target_closed: That reservation is no longer open; choose another one' USING ERRCODE = 'WS409';
  END IF;
  IF app_private.deal_project(tgt.data) IS DISTINCT FROM app_private.deal_project(p_from.data) AND p_transfer IS NULL THEN
    RAISE EXCEPTION 'move_transfer: The two units are in different projects; write the reference of the bank transfer between their accounts' USING ERRCODE = 'WS422';
  END IF;
  need := app_private.deal_move_need(tgt);
  IF p_amount > need THEN RAISE EXCEPTION 'move_over: The amount is more than what that deal still needs (%)', need USING ERRCODE = 'WS422'; END IF;
  RETURN tgt;
END $$;

-- The part of a move that covers the deposit: only on a request that has no receipt of its own.
CREATE FUNCTION app_private.deal_move_deposit(p_tx public.records, p_amount numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_tx.data->>'reservation_status' = 'draft' AND nullif(p_tx.data->>'payment_evidence_file_id', '') IS NULL
    THEN least(p_amount, app_private.deal_own_deposit(p_tx.id, p_tx.data)) ELSE 0 END $$;

-- Where an amount lands on a deal's schedule: the earliest instalments first. Shown before the approval
-- and used by it, so what was seen is what happens.
CREATE FUNCTION app_private.deal_move_plan(p_tx uuid, p_amount numeric) RETURNS TABLE(instalment_id uuid, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE i record; rest numeric := p_amount;
BEGIN
  FOR i IN SELECT x.id, x.amount - (SELECT coalesce(sum(p.amount), 0) FROM public.app_instalment_payments p WHERE p.instalment_id = x.id AND p.voided_at IS NULL) AS due
             FROM public.app_instalments x JOIN public.app_instalment_schedules h ON h.id = x.schedule_id
            WHERE h.reservation_id = p_tx AND x.waived_at IS NULL ORDER BY x.due_date, x.position LOOP
    EXIT WHEN rest <= 0;
    CONTINUE WHEN i.due <= 0;
    instalment_id := i.id; amount := least(rest, i.due); rest := rest - amount;
    RETURN NEXT;
  END LOOP;
END $$;

-- Places the approved moves that still have money without a place. The caller holds the deal's locks.
CREATE FUNCTION app_private.apply_moved_money(p_tx uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE k record; l record; made uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.records r WHERE r.id = p_tx AND r.data->>'reservation_status' IN ('confirmed', 'sold')) THEN RETURN; END IF;
  -- A payment recorded at this instant holds its instalment: wait for it, then count it.
  PERFORM 1 FROM public.app_instalments i JOIN public.app_instalment_schedules h ON h.id = i.schedule_id WHERE h.reservation_id = p_tx ORDER BY i.id FOR UPDATE OF i;
  FOR k IN SELECT s.id, s.approved_at, s.amount - s.to_deposit - (SELECT coalesce(sum(p.amount), 0) FROM public.app_instalment_payments p WHERE p.move_step_id = s.id AND p.voided_at IS NULL) AS rest
             FROM public.app_deal_money_steps s WHERE s.target_reservation_id = p_tx AND s.kind = 'move' AND s.status = 'approved' ORDER BY s.approved_at, s.id LOOP
    FOR l IN SELECT * FROM app_private.deal_move_plan(p_tx, k.rest) LOOP
      INSERT INTO public.app_instalment_payments(instalment_id, amount, paid_on, method, recorded_by, move_step_id)
      VALUES (l.instalment_id, l.amount, (k.approved_at AT TIME ZONE 'Asia/Riyadh')::date, 'deal_move', p_actor, k.id) RETURNING id INTO made;
      PERFORM app_private.commerce_log('payment', made, 'payment_moved_in', p_tx, jsonb_build_object('instalment_id', l.instalment_id, 'amount', l.amount, 'step_id', k.id));
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- asking for a move
SELECT pg_temp.lk_patch('app_private.deal_money_request(uuid,uuid,jsonb,uuid)',
  $old$to_why text := nullif(left(btrim(coalesce(p->>'payee_reason', '')), 500), '');$old$,
  $new$to_why text := nullif(left(btrim(coalesce(p->>'payee_reason', '')), 500), '');
  goes_to uuid := app_private.lz_uuid(p->>'target_reservation_id'); transfer_ text := nullif(left(btrim(coalesce(p->>'transfer_reference', '')), 120), ''); src public.records;$new$,
  $old$  IF asked = 'move' THEN RAISE EXCEPTION 'move_not_ready: Moving money to another unit is not available yet' USING ERRCODE = 'WS422'; END IF;
$old$, $new$$new$,
  $old$NOT IN ('refund', 'deduction', 'keep')$old$, $new$NOT IN ('refund', 'deduction', 'keep', 'move')$new$,
  $old$CASE asked WHEN 'refund' THEN 'refund' ELSE 'deduction' END;$old$, $new$CASE WHEN asked IN ('refund', 'move') THEN asked ELSE 'deduction' END;$new$,
  $old$  INSERT INTO public.app_deal_money_steps(settlement_id,$old$,
  $new$  -- The other deal may be chosen later. Another project needs its transfer once the deal is known.
  IF asked <> 'move' AND (goes_to IS NOT NULL OR transfer_ IS NOT NULL) THEN RAISE EXCEPTION 'move_target: Only a move goes to another reservation' USING ERRCODE = 'WS422'; END IF;
  IF asked = 'move' AND nullif(p->>'target_reservation_id', '') IS NOT NULL THEN
    SELECT * INTO src FROM public.records WHERE id = p_tx;
    PERFORM app_private.deal_move_check(src, goes_to, amt, transfer_);
  END IF;
  INSERT INTO public.app_deal_money_steps(settlement_id,$new$,
  $old$deduction_type, evidence, vat_treatment)
  VALUES$old$, $new$deduction_type, evidence, target_reservation_id, target_by, transfer_reference, vat_treatment)
  VALUES$new$,
  $old$'evidence', '')), 500), '') END, CASE$old$, $new$'evidence', '')), 500), '') END, goes_to, CASE WHEN goes_to IS NOT NULL THEN p_actor END, CASE WHEN asked = 'move' THEN transfer_ END, CASE$new$,
  $old$'payee_reason', to_why));$old$, $new$'payee_reason', to_why, 'target_reservation_id', goes_to, 'transfer_reference', transfer_));$new$);

SELECT pg_temp.lk_patch('app_private.deal_deposit_ask(uuid,public.records,numeric,numeric,text,uuid)',
  $old$held numeric := app_private.commerce_num(p_tx.data->>'reservation_amount');$old$, $new$held numeric := app_private.deal_own_deposit(p_tx.id, p_tx.data);$new$);
SELECT pg_temp.lk_patch('app_private.deal_money_decide(public.records,jsonb,uuid,text)',
  $old$needs_check(dep, app_private.commerce_num(p_tx.data->>'reservation_amount'), NULL)$old$, $new$needs_check(dep, app_private.deal_own_deposit(p_tx.id, p_tx.data), NULL)$new$,
  $old$  IF dep + m.payments > 0 THEN$old$, $new$  IF dep + m.payments + m.moved_in > 0 THEN$new$,
  $old$-- A refund takes the cancellation's own reason;$old$, $new$-- A refund or a move takes the cancellation's own reason;$new$,
  $old$CASE WHEN p->>'kind' = 'refund' THEN p_why END$old$, $new$CASE WHEN p->>'kind' IN ('refund', 'move') THEN p_why END$new$,
  $old$CASE WHEN p->>'kind' = 'refund' THEN CASE WHEN p ? 'amount' THEN p->'amount' ELSE to_jsonb(dep + m.payments) END END$old$,
  $new$CASE WHEN p->>'kind' IN ('refund', 'move') THEN CASE WHEN p ? 'amount' THEN p->'amount' ELSE to_jsonb(dep + m.payments + m.moved_in) END END$new$,
  $old$'payments', m.payments,$old$, $new$'payments', m.payments, 'moved_in', m.moved_in,$new$);

-- ---------------------------------------------------------------- choosing, approving and reversing a move
SELECT pg_temp.lk_patch('public.app_deal_money_action(text,uuid,jsonb)',
  $old$open_ text; m app_private$old$, $new$open_ text; target uuid; tgt public.records; dest app_private.deal_money_row; covers numeric; m app_private$new$,
  $old$'approve', 'reject', 'withdraw', 'pay', 'reverse') THEN$old$, $new$'choose_target', 'approve', 'reject', 'withdraw', 'pay', 'reverse') THEN$new$,
  $old$'correct_deposit', 'withdraw') THEN$old$, $new$'correct_deposit', 'withdraw', 'choose_target') THEN$new$,
  $old$  PERFORM 1 FROM public.records WHERE id = unit FOR UPDATE;
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm FOR UPDATE;
$old$,
  $new$  -- A move changes two deals: both units in id order, then both reservations in id order, so two
  -- opposite moves wait for each other instead of blocking each other.
  IF p_action IN ('approve', 'reverse') THEN
    SELECT x.target_reservation_id INTO target FROM public.app_deal_money_steps x WHERE x.id = app_private.lz_uuid(p->>'step_id') AND x.reservation_id = p_tx AND x.kind = 'move';
  END IF;
  PERFORM 1 FROM public.records u WHERE u.id = unit OR u.id = (SELECT app_private.inventory_id(r.data->'unit_id') FROM public.records r WHERE r.id = target) ORDER BY u.id FOR UPDATE;
  PERFORM 1 FROM public.records r WHERE r.id IN (p_tx, target) AND r.model_id = rm ORDER BY r.id FOR UPDATE;
  SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm;
$new$,
  $old$app_private.deal_deposit_needs_check(dep, app_private.commerce_num(tx.data->>'reservation_amount'),$old$, $new$app_private.deal_deposit_needs_check(dep, app_private.deal_own_deposit(tx.id, tx.data),$new$,
  $old$    made := k.id;

    IF p_action = 'approve' THEN$old$,
  $new$    made := k.id;
    -- Chosen again while we waited for the locks: the deal locked above is not the one it names now.
    IF p_action IN ('approve', 'reverse') AND k.target_reservation_id IS DISTINCT FROM target THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;

    IF p_action = 'choose_target' THEN
      IF k.kind <> 'move' OR k.status <> 'requested' THEN RAISE EXCEPTION 'money_state: The deal of this move can no longer be chosen' USING ERRCODE = 'WS409'; END IF;
      ref := nullif(left(btrim(coalesce(p->>'transfer_reference', '')), 120), '');
      tgt := app_private.deal_move_check(tx, app_private.lz_uuid(p->>'target_reservation_id'), k.amount, ref);
      UPDATE public.app_deal_money_steps SET target_reservation_id = tgt.id, target_by = actor, transfer_reference = ref WHERE id = k.id;
      PERFORM app_private.commerce_log('money_step', k.id, 'money_target_chosen', tx.id, jsonb_build_object('from', k.target_reservation_id, 'to', tgt.id, 'transfer_reference', ref));
      event_ := 'money_target_chosen';

    ELSIF p_action = 'approve' THEN$new$,
  $old$      IF two AND k.kind <> 'refund' AND k.requested_by = actor THEN$old$, $new$      IF two AND k.kind <> 'refund' AND (k.requested_by = actor OR (k.target_by = actor) IS TRUE) THEN$new$,
  $old$      UPDATE public.app_deal_money_steps SET status = 'approved', approved_by = actor, approved_at = now() WHERE id = k.id;
$old$,
  $new$      covers := 0;
      IF k.kind = 'move' THEN
        IF target IS NULL THEN RAISE EXCEPTION 'move_choose: Choose the deal this money goes to first' USING ERRCODE = 'WS409'; END IF;
        -- The approval is for the deal and the bank transfer on the approver's screen.
        IF app_private.lz_uuid(p->>'target_reservation_id') IS DISTINCT FROM target
           OR nullif(btrim(coalesce(p->>'transfer_reference', '')), '') IS DISTINCT FROM k.transfer_reference THEN RAISE EXCEPTION 'stale: Someone else changed this; reload it first' USING ERRCODE = 'WS409'; END IF;
        tgt := app_private.deal_move_check(tx, target, k.amount, k.transfer_reference);
        covers := app_private.deal_move_deposit(tgt, k.amount);
      END IF;
      UPDATE public.app_deal_money_steps SET status = 'approved', approved_by = actor, approved_at = now(), to_deposit = covers WHERE id = k.id;
      IF k.kind = 'move' THEN
        -- The whole deposit is covered: the new reservation is held and can be confirmed, as with a receipt.
        IF tgt.data->>'reservation_status' = 'draft' AND nullif(tgt.data->>'payment_evidence_file_id', '') IS NULL AND app_private.deal_own_deposit(tgt.id, tgt.data) = 0 THEN
          PERFORM app_private.reservation_patch(tgt.id, jsonb_build_object('deposit_moved_step', k.id), NULL, actor);
        END IF;
        PERFORM app_private.apply_moved_money(tgt.id, actor);
        INSERT INTO public.app_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id)
        SELECT u.id, tgt.id, 'money_moved_in', u.data->>'unit_status', u.data->>'unit_status', actor FROM public.records u WHERE u.id = app_private.inventory_id(tgt.data->'unit_id');
      END IF;
$new$,
  $old$'money_approved', tx.id, jsonb_build_object('kind', k.kind, 'amount', k.amount,$old$, $new$'money_approved', tx.id, jsonb_build_object('kind', k.kind, 'amount', k.amount, 'target_reservation_id', target, 'to_deposit', covers,$new$,
  $old$      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_deal_money_steps SET status = 'reversed', closed_by = actor, closed_at = now(), close_reason = why WHERE id = k.id;
$old$,
  $new$      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      IF k.kind = 'move' THEN
        SELECT * INTO tgt FROM public.records WHERE id = target;
        -- Taking the deposit away would leave a confirmed reservation with none.
        IF tgt.data->>'reservation_status' IN ('confirmed', 'sold') AND k.to_deposit > 0 THEN
          RAISE EXCEPTION 'move_in_use: This money is the deposit of a confirmed reservation; cancel that one first' USING ERRCODE = 'WS409';
        END IF;
        IF coalesce(tgt.data->>'reservation_status', '') IN ('cancelled', 'expired') THEN
          SELECT * INTO dest FROM app_private.deal_money_rows(target);
          IF dest.available < k.amount THEN
            RAISE EXCEPTION 'move_spent: This money was already refunded, kept or moved on the other deal, or waits there' USING ERRCODE = 'WS409';
          END IF;
        END IF;
      END IF;
      UPDATE public.app_deal_money_steps SET status = 'reversed', closed_by = actor, closed_at = now(), close_reason = why WHERE id = k.id;
      IF k.kind = 'move' THEN
        PERFORM 1 FROM public.app_instalments i JOIN public.app_instalment_schedules h ON h.id = i.schedule_id WHERE h.reservation_id = target ORDER BY i.id FOR UPDATE OF i;
        UPDATE public.app_instalment_payments SET voided_at = now(), voided_by = actor, void_reason = why WHERE move_step_id = k.id AND voided_at IS NULL;
        IF tgt.data->>'reservation_status' = 'draft' AND nullif(tgt.data->>'deposit_moved_step', '') IS NOT NULL AND (app_private.deal_own_deposit(tgt.id, tgt.data) > 0
           OR NOT EXISTS (SELECT 1 FROM public.app_deal_money_steps x WHERE x.target_reservation_id = target AND x.kind = 'move' AND x.status = 'approved')) THEN
          PERFORM app_private.reservation_patch(target, jsonb_build_object('deposit_moved_step', NULL), NULL, actor);
        END IF;
        PERFORM app_private.apply_moved_money(target, actor);
        INSERT INTO public.app_inventory_events(unit_id, transaction_id, action, before_status, after_status, actor_id)
        SELECT u.id, target, 'money_move_reversed', u.data->>'unit_status', u.data->>'unit_status', actor FROM public.records u WHERE u.id = app_private.inventory_id(tgt.data->'unit_id');
      END IF;
$new$);

-- ---------------------------------------------------------------- the deposit a move covers counts as the receipt
SELECT pg_temp.lk_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  $old$'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL$old$,
  $new$'Unit is not open for sale'; END IF;
     IF (tx.data->>'expires_at')::timestamptz<=now() AND app_private.deposit_evidence(tx.data) IS NULL$new$,
  $old$     IF nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN missing:=$old$,
  $new$     IF app_private.deposit_evidence(tx.data) IS NULL THEN missing:=$new$,
  $old$'Only a requested reservation can be changed'; END IF;
   IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL$old$,
  $new$'Only a requested reservation can be changed'; END IF;
   IF (tx.data->>'expires_at')::timestamptz<=now() AND app_private.deposit_evidence(tx.data) IS NULL$new$);
SELECT pg_temp.lk_patch('app_private.reservation_expire_due(uuid,timestamptz,text)',
  $old$AND nullif(data->>'payment_evidence_file_id', '') IS NULL))$old$,
  $new$AND app_private.deposit_evidence(data) IS NULL))$new$);
SELECT pg_temp.lk_patch('app_private.reservation_expiry_tick(timestamptz)',
  $old$AND nullif(r.data->>'payment_evidence_file_id', '') IS NULL)$old$,
  $new$AND app_private.deposit_evidence(r.data) IS NULL)$new$);
SELECT pg_temp.lk_patch(p.oid::regprocedure::text, $old$nullif(tx.data->>'payment_evidence_file_id','') IS NOT NULL$old$, $new$app_private.deposit_evidence(tx.data) IS NOT NULL$new$) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'app_reservation_staff';
SELECT pg_temp.lk_patch(p.oid::regprocedure::text, $old$nullif(tx.data->>'payment_evidence_file_id','') IS NOT NULL$old$, $new$app_private.deposit_evidence(tx.data) IS NOT NULL$new$) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'app_reservation_public';
SELECT pg_temp.lk_patch(p.oid::regprocedure::text, $old$nullif(tx.data->>'payment_evidence_file_id','') IS NOT NULL$old$, $new$app_private.deposit_evidence(tx.data) IS NOT NULL$new$) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'app_reservation_open_session';

-- ---------------------------------------------------------------- Collections
SELECT pg_temp.lk_patch('public.app_collection_action(text,uuid,jsonb)',
  $old$  ELSIF p_action = 'schedule_save' THEN
$old$,
  $new$  ELSIF p_action = 'schedule_save' THEN
    -- The unit, then the reservation, before the schedule: the order a move keeps too.
    PERFORM 1 FROM public.records u WHERE u.id = app_private.inventory_id(tx.data->'unit_id') FOR UPDATE;
    SELECT * INTO tx FROM public.records WHERE id = tx.id FOR UPDATE;
    IF coalesce(tx.data->>'reservation_status', '') NOT IN ('confirmed', 'sold') THEN RAISE EXCEPTION 'reservation_closed: This reservation is cancelled or expired' USING ERRCODE = 'WS409'; END IF;
$new$,
  $old$      'deal_value', deal, 'fee_deducted', fee, 'version', s.version));
$old$,
  $new$      'deal_value', deal, 'fee_deducted', fee, 'version', s.version));
    -- Money moved here before there was a schedule finds its instalments now.
    PERFORM app_private.apply_moved_money(tx.id, actor);
$new$,
  $old$    IF pay.voided_at IS NOT NULL THEN RAISE$old$,
  $new$    IF pay.move_step_id IS NOT NULL THEN RAISE EXCEPTION 'payment_moved: This money came from another deal; reverse the move there' USING ERRCODE = 'WS409'; END IF;
    IF pay.voided_at IS NOT NULL THEN RAISE$new$);
SELECT pg_temp.lk_patch('public.app_deal_schedule(uuid)',
  $old$'receipt_file_id', x.receipt_file_id, 'recorded_at',$old$,
  $new$'receipt_file_id', x.receipt_file_id, 'move_step_id', x.move_step_id, 'recorded_at',$new$);

-- ---------------------------------------------------------------- the card
CREATE FUNCTION app_private.deal_label(p_tx uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('id', r.id, 'number', r.data->>'reservation_number', 'status', r.data->>'reservation_status', 'unit_id', u.id, 'unit_number', u.data->>'unit_number', 'project_id', app_private.deal_project(r.data),
      'project_name', (SELECT j.data->>'project_name' FROM public.records j WHERE j.id = app_private.deal_project(r.data))))
  FROM public.records r LEFT JOIN public.records u ON u.id = app_private.inventory_id(r.data->'unit_id') WHERE r.id = p_tx $$;

-- What a waiting move will do on the other deal, for the person who approves it.
CREATE FUNCTION app_private.deal_move_preview(p_target uuid, p_amount numeric) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH d AS (SELECT r.id, app_private.deal_move_deposit(r, p_amount) AS dep, r.data->>'reservation_status' IN ('confirmed', 'sold') AS live FROM public.records r WHERE r.id = p_target),
  l AS (SELECT i.label_ar, i.label_en, i.due_date, i.position, pl.amount FROM d, LATERAL app_private.deal_move_plan(d.id, p_amount - d.dep) pl JOIN public.app_instalments i ON i.id = pl.instalment_id WHERE d.live)
  SELECT jsonb_build_object('to_deposit', d.dep, 'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('label_ar', l.label_ar, 'label_en', l.label_en, 'due_date', l.due_date, 'amount', l.amount) ORDER BY l.due_date, l.position) FROM l), '[]'::jsonb),
    'unplaced', p_amount - d.dep - coalesce((SELECT sum(l.amount) FROM l), 0)) FROM d $$;

SELECT pg_temp.lk_patch('public.app_deal_money(uuid)',
  $old$'moved', m.moved,$old$,
  $new$'moved', m.moved, 'moved_in', m.moved_in,$new$,
  $old$app_private.commerce_num(tx.data->>'reservation_amount')),$old$,
  $new$app_private.commerce_num(tx.data->>'reservation_amount'), 'own_deposit', app_private.deal_own_deposit(tx.id, tx.data)),
    -- Money that came from this client's other deals, and what of it still waits for an instalment.
    'moved_in', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'amount', k.amount, 'from', app_private.deal_label(k.reservation_id), 'to_deposit', k.to_deposit, 'approved_at', k.approved_at,
        'unplaced', k.amount - k.to_deposit - (SELECT coalesce(sum(x.amount), 0) FROM public.app_instalment_payments x WHERE x.move_step_id = k.id AND x.voided_at IS NULL)) ORDER BY k.approved_at, k.id)
      FROM public.app_deal_money_steps k WHERE k.target_reservation_id = tx.id AND k.kind = 'move' AND k.status = 'approved'), '[]'::jsonb),
    -- How a refund may be paid, for a payer who does not open Collections.
    'payment_methods', app_private.collection_rules(app_private.workspace_of_kind('sales'))->'payment_methods',
    -- The deals a move can go to.
    'targets', CASE WHEN admin OR app_private.has('sales', 'refunds.request') THEN coalesce((SELECT jsonb_agg(app_private.deal_label(o.id) || jsonb_build_object('need', app_private.deal_move_need(o),
        'same_project', app_private.deal_project(o.data) IS NOT DISTINCT FROM app_private.deal_project(tx.data)) ORDER BY o.created_at DESC, o.id)
      FROM public.records o WHERE o.model_id = tx.model_id AND o.id <> tx.id AND client IS NOT NULL AND app_private.inventory_id(o.data->'client_id') = client
        AND (o.data->>'reservation_status' = 'confirmed' OR (o.data->>'reservation_status' = 'draft'
          AND (public.try_timestamptz(o.data->>'expires_at') > now() OR app_private.deposit_evidence(o.data) IS NOT NULL)))), '[]'::jsonb) ELSE '[]'::jsonb END,$new$,
  $old$'vat_treatment', k.vat_treatment,$old$,
  $new$'vat_treatment', k.vat_treatment,
        'target', app_private.deal_label(k.target_reservation_id), 'transfer_reference', k.transfer_reference, 'target_by', app_private.person_names(k.target_by),
        'to_deposit', CASE WHEN k.kind = 'move' AND k.status = 'approved' THEN k.to_deposit END,
        'preview', CASE WHEN k.kind = 'move' AND k.status = 'requested' AND k.target_reservation_id IS NOT NULL THEN app_private.deal_move_preview(k.target_reservation_id, k.amount) END,$new$,
  $old$k.kind <> 'refund' AND k.requested_by = me THEN 'own_request'$old$,
  $new$k.kind <> 'refund' AND (k.requested_by = me OR (k.target_by = me) IS TRUE) THEN 'own_request'$new$);

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.deposit_evidence(jsonb), app_private.deal_own_deposit(uuid, jsonb), app_private.deal_move_need(public.records), app_private.deal_project(jsonb),
  app_private.deal_move_check(public.records, uuid, numeric, text), app_private.deal_move_deposit(public.records, numeric), app_private.deal_move_plan(uuid, numeric),
  app_private.apply_moved_money(uuid, uuid), app_private.deal_label(uuid), app_private.deal_move_preview(uuid, numeric) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
