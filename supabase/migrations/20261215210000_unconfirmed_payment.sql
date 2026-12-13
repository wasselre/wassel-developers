-- A payment nobody confirmed is not money in the bank (owner, 13 Dec 2026; docs/sales/deal-money.md).
--
-- A cancelled or expired deal can say «cheque received» without anybody having confirmed it. Whoever decided on its money
-- typed what arrived, and the reservation's own amount was believed as it was typed: the refund of a cheque that never
-- cleared could go out. From now on, when nobody confirmed the payment:
-- 1. The typed amount counts without a colleague only if the reservation has a receipt, it is not a cheque, and the amount
--    is the reservation's. Anything else, 0 included, needs a note and a colleague's agreement, as a smaller amount
--    already did. A cheque always does, its picture attached or not: nobody writes one off alone either.
--    What the reservation says cannot be changed for this: its payment status and its receipt are written only while it is
--    a request, through inventory_action, and a closed reservation takes neither.
-- 2. No refund, move or «no refund» is approved while an amount waits for that agreement or was refused. Until now only
--    the payout waited.
-- 3. Whoever decides, agrees or approves is told that nobody confirmed the payment, and whether it is a cheque.
-- A confirmed payment goes exactly as before. No row changes: steps already asked for or approved stay as they are.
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

-- What stands behind a payment nobody confirmed: 'cheque' (with or without its picture), 'receipt', or 'none'.
-- NULL: confirmed.
CREATE FUNCTION app_private.deposit_unconfirmed(p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN nullif(p_data->>'payment_confirmed_at', '') IS NOT NULL THEN NULL WHEN p_data->>'payment_status' = 'cheque_received' THEN 'cheque'
    WHEN nullif(p_data->>'payment_evidence_file_id', '') IS NOT NULL THEN 'receipt' ELSE 'none' END $$;

-- p_amount typed now, p_reservation what the reservation asks for, p_agreed an amount a colleague agreed to before.
CREATE FUNCTION app_private.deal_deposit_needs_check(p_amount numeric, p_reservation numeric, p_agreed numeric, p_data jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  -- True or false, never unknown. A confirmed payment (NULL from deposit_unconfirmed) is typed only when the reservation
  -- has no amount; then there is nothing to compare with, and a colleague agrees as before.
  SELECT coalesce(p_amount IS DISTINCT FROM p_agreed AND NOT (coalesce(p_reservation, 0) > 0 AND p_amount = p_reservation AND p_amount >= coalesce(p_agreed, 0)
    AND coalesce(app_private.deposit_unconfirmed(p_data), 'receipt') = 'receipt'), false) $$;

SELECT pg_temp.lk_patch('app_private.deal_money_decide(public.records,jsonb,uuid,text)',
  $old$needs_check(dep, app_private.deal_own_deposit(p_tx.id, p_tx.data), NULL)$old$, $new$needs_check(dep, app_private.deal_own_deposit(p_tx.id, p_tx.data), NULL, p_tx.data)$new$,
  $old$'deposit_source', source_,$old$, $new$'deposit_source', source_, 'unconfirmed', app_private.deposit_unconfirmed(p_tx.data),$new$);

SELECT pg_temp.lk_patch('public.app_deal_money_action(text,uuid,jsonb)',
  $old$CASE WHEN s.deposit_agreed THEN s.deposit END) THEN$old$, $new$CASE WHEN s.deposit_agreed THEN s.deposit END, tx.data) THEN$new$,
  $old$OR (k.target_by = actor) IS TRUE) THEN
        RAISE EXCEPTION 'two_people_request: You asked for this; a colleague approves it' USING ERRCODE = 'WS403';
      END IF;
      SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
$old$,
  $new$OR (k.target_by = actor) IS TRUE) THEN
        RAISE EXCEPTION 'two_people_request: You asked for this; a colleague approves it' USING ERRCODE = 'WS403';
      END IF;
      SELECT * INTO m FROM app_private.deal_money_rows(tx.id);
      -- Nothing is decided over money while what arrived is not agreed.
      IF m.deposit_check IS NOT NULL THEN RAISE EXCEPTION 'deposit_waiting: A colleague has to agree to the amount that arrived first' USING ERRCODE = 'WS409'; END IF;
$new$);
DROP FUNCTION app_private.deal_deposit_needs_check(numeric, numeric, numeric);

-- The card and the window say what stands behind the deposit; the list says it while nobody has decided.
SELECT pg_temp.lk_patch('public.app_deal_money(uuid)',
  $old$    'evidence_file_id', nullif(tx.data->>'payment_evidence_file_id', ''),$old$,
  $new$    'evidence_file_id', nullif(tx.data->>'payment_evidence_file_id', ''),
    -- NULL as well when nothing says that money arrived: then there is nothing to confirm.
    'unconfirmed', CASE WHEN s.id IS NOT NULL AND s.deposit_source <> 'confirmed' OR s.id IS NULL AND NOT m.deposit_known THEN app_private.deposit_unconfirmed(tx.data) END,$new$);
SELECT pg_temp.lk_patch('public.app_deals()',
  $old$'money_state', app_private.deal_money_state(dm),$old$,
  $new$'money_state', app_private.deal_money_state(dm), 'unconfirmed', CASE WHEN dm.needs_decision AND NOT dm.deposit_known THEN app_private.deposit_unconfirmed(r.data) END,$new$);

REVOKE ALL ON FUNCTION app_private.deposit_unconfirmed(jsonb), app_private.deal_deposit_needs_check(numeric, numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
