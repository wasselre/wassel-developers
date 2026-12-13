-- When a broker's commission may be paid (owner, 13 Dec 2026; Sales review point 29;
-- docs/sales/brokers-and-collections.md).
--
-- Until now an approved commission could be marked paid before the title transfer, with no proof.
--
-- 1. A company setting says when a commission is due: after the title transfer (the default), or
--    after the reservation is confirmed. It lives with the other broker rules
--    (app_workspaces.settings->'brokers'->'commission_due') and is changed with the same permission.
--    A screen that does not send it keeps the stored choice.
-- 2. Each commission keeps the moment it was created with (due_rule). Whoever changes the setting is
--    asked whether the unpaid commissions follow (owner, 13 Dec 2026); the answer starts as no, and a
--    screen that does not ask means no. Paid and cancelled ones never change, and each one that
--    follows is written to the log. The setting is new, so no company can have chosen anything else yet:
--    every existing commission takes the default. Paid and cancelled ones are finished and are not
--    asked again.
-- 3. Reviewing and approving stay possible at any time. Paying is refused until the commission is
--    due, and without a reference or a receipt.
-- 4. The receipt is the payer's own upload, never a file on the reservation: people who see a deal
--    do not all see its commission. Whoever may see the commission may open it.
-- 5. The list says the deal's facts, so the screen shows its stage as the Deals page does, and
--    whether each commission is due. It sends no bank name, amount or date of the financing.
--
-- Additive: two columns, one read rule on files. Function bodies are patched from their current
-- text (pg_temp.lk_patch), so every earlier change to them stays.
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

-- ---------------------------------------------------------------- the setting
SELECT pg_temp.lk_patch('app_private.broker_rules(uuid)',
  $old$"default_commission_percent": 2.5}'$old$,
  $new$"default_commission_percent": 2.5, "commission_due": "title_transfer"}'$new$);

SELECT pg_temp.lk_patch('app_private.broker_rules_normalize(jsonb)',
  $old$  RETURN jsonb_build_object('registration_valid_days', days::int,$old$,
  $new$  IF coalesce(p->>'commission_due', '') NOT IN ('confirmation', 'title_transfer') THEN
    RAISE EXCEPTION 'rules_commission_due: Choose when a commission is due' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('commission_due', p->>'commission_due', 'registration_valid_days', days::int,$new$);

-- ---------------------------------------------------------------- each commission's moment and its receipt
ALTER TABLE public.app_commissions
  ADD COLUMN due_rule text NOT NULL DEFAULT 'title_transfer' CHECK (due_rule IN ('confirmation', 'title_transfer')),
  -- The proof of the payment, beside or instead of payment_reference.
  ADD COLUMN payment_receipt_file_id uuid REFERENCES public.files(id) ON DELETE RESTRICT;
-- From here on the moment is always written by commission_create, from the setting.
ALTER TABLE public.app_commissions ALTER COLUMN due_rule DROP DEFAULT;
CREATE INDEX app_commissions_receipt ON public.app_commissions(payment_receipt_file_id) WHERE payment_receipt_file_id IS NOT NULL;

-- When the deal reached the commission's moment; NULL while it has not. A reservation becomes sold
-- only through the title transfer with its evidence (reservation_sale_guard).
CREATE FUNCTION app_private.commission_due_at(p_rule text, p_tx public.records) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE
    WHEN p_tx.data->>'reservation_status' = 'sold' AND p_rule = 'title_transfer' THEN coalesce(public.try_timestamptz(p_tx.data->>'sold_at'), p_tx.updated_at)
    WHEN p_tx.data->>'reservation_status' IN ('confirmed', 'sold') AND p_rule = 'confirmation' THEN coalesce(public.try_timestamptz(p_tx.data->>'confirmed_at'), p_tx.updated_at)
  END $$;

SELECT pg_temp.lk_patch('app_private.commission_create(public.records)',
  $old$unit_id, deal_value, percent, amount)$old$,
  $new$unit_id, deal_value, percent, amount, due_rule)$new$,
  $old$base, pct, round(base * pct / 100, 2))
  ON CONFLICT$old$,
  $new$base, pct, round(base * pct / 100, 2), app_private.broker_rules(ws)->>'commission_due')
  ON CONFLICT$new$,
  $old$'percent', pct, 'amount', round(base * pct / 100, 2)));$old$,
  $new$'percent', pct, 'amount', round(base * pct / 100, 2), 'due_rule', app_private.broker_rules(ws)->>'commission_due'));$new$);

-- ---------------------------------------------------------------- changing the setting
-- How many unpaid commissions wait for each moment.
CREATE FUNCTION app_private.commission_unpaid(p_ws uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('confirmation', count(*) FILTER (WHERE c.due_rule = 'confirmation'), 'title_transfer', count(*) FILTER (WHERE c.due_rule = 'title_transfer'))
    FROM public.app_commissions c WHERE c.workspace_id = p_ws AND c.status IN ('pending', 'approved') $$;

-- The unpaid commissions take the new moment; the caller has checked the permission. A commission
-- paid or cancelled in the meantime is left alone: its status is read again under its own lock.
CREATE FUNCTION app_private.commission_due_apply(p_ws uuid, p_rule text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c record; moved jsonb := '[]'::jsonb;
BEGIN
  FOR c IN SELECT x.id, x.reservation_id, x.due_rule FROM public.app_commissions x
            WHERE x.workspace_id = p_ws AND x.status IN ('pending', 'approved') AND x.due_rule <> p_rule ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.app_commissions SET due_rule = p_rule WHERE id = c.id;
    PERFORM app_private.commerce_log('commission', c.id, 'commission_due_changed', c.reservation_id, jsonb_build_object('from', c.due_rule, 'to', p_rule));
    moved := moved || to_jsonb(c.id);
  END LOOP;
  RETURN moved;
END $$;

SELECT pg_temp.lk_patch('public.app_broker_action(text,jsonb)',
  $old$  name_ text; company_ text;$old$,
  $new$  due_before text; moved jsonb := '[]'::jsonb; name_ text; company_ text;$new$,
  $old$    rules := app_private.broker_rules_normalize(p);$old$,
  $new$    -- One change of the rules at a time, read again once it is this one's turn.
    PERFORM 1 FROM public.app_workspaces WHERE id = ws FOR NO KEY UPDATE;
    due_before := app_private.broker_rules(ws)->>'commission_due';
    -- A screen from before the setting does not send it: the stored choice stays.
    rules := app_private.broker_rules_normalize(jsonb_build_object('commission_due', due_before) || p);$new$,
  $old$    PERFORM app_private.commerce_log('rules', ws, 'broker_rules_saved', NULL, rules);
    RETURN rules;$old$,
  $new$    -- Only a plain yes, and only with a change, moves the unpaid commissions.
    IF rules->>'commission_due' <> due_before AND p->'apply_to_unpaid' = 'true'::jsonb THEN
      moved := app_private.commission_due_apply(ws, rules->>'commission_due');
    END IF;
    PERFORM app_private.commerce_log('rules', ws, 'broker_rules_saved', NULL, rules || CASE WHEN rules->>'commission_due' <> due_before
      THEN jsonb_build_object('commission_due_before', due_before, 'applied_to', moved) ELSE '{}'::jsonb END);
    RETURN rules || jsonb_build_object('applied', jsonb_array_length(moved), 'unpaid', app_private.commission_unpaid(ws));$new$);

-- Whoever may change the rules also sees how many unpaid commissions a change could reach.
SELECT pg_temp.lk_patch('public.app_broker_rules()',
  $old$  RETURN app_private.broker_rules(app_private.workspace_of_kind('sales'));$old$,
  $new$  RETURN app_private.broker_rules(app_private.workspace_of_kind('sales'))
    || CASE WHEN app_private.is_foundation_administrator() OR app_private.has('sales', 'brokers.settings')
            THEN jsonb_build_object('unpaid', app_private.commission_unpaid(app_private.workspace_of_kind('sales'))) ELSE '{}'::jsonb END;$new$);

-- ---------------------------------------------------------------- paying
SELECT pg_temp.lk_patch('public.app_commission_action(text,uuid,jsonb)',
  $old$actor uuid := app_private.sales_actor(); paid date; txt text;$old$,
  $new$actor uuid := app_private.sales_actor(); paid date; txt text; tx public.records; receipt uuid;$new$,
  $old$    paid := coalesce(app_private.commerce_date(p->>'paid_on'), app_private.commerce_today());$old$,
  $new$    SELECT * INTO tx FROM public.records WHERE id = c.reservation_id;
    IF app_private.commission_due_at(c.due_rule, tx) IS NULL THEN
      RAISE EXCEPTION 'commission_not_due: The title transfer is not done yet, so this commission cannot be paid' USING ERRCODE = 'WS409';
    END IF;
    paid := coalesce(app_private.commerce_date(p->>'paid_on'), app_private.commerce_today());$new$,
  $old$    txt := nullif(left(btrim(coalesce(p->>'reference', '')), 120), '');
    UPDATE public.app_commissions SET status = 'paid', paid_at = now(), paid_by = actor, paid_on = paid, payment_reference = txt WHERE id = c.id;$old$,
  $new$    txt := nullif(left(btrim(coalesce(p->>'reference', '')), 120), '');
    IF nullif(p->>'receipt_file_id', '') IS NOT NULL THEN
      -- The payer's own upload, on no record: never a deal's file, nor one somebody else put up.
      SELECT f.id INTO receipt FROM public.files f
       WHERE f.id = app_private.lz_uuid(p->>'receipt_file_id') AND f.uploaded_by_user_id = actor AND f.record_id IS NULL;
      IF receipt IS NULL THEN RAISE EXCEPTION 'receipt_missing: Upload the receipt again' USING ERRCODE = 'WS422'; END IF;
    END IF;
    IF txt IS NULL AND receipt IS NULL THEN
      RAISE EXCEPTION 'payment_proof: Write the payment reference or attach the receipt' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_commissions SET status = 'paid', paid_at = now(), paid_by = actor, paid_on = paid, payment_reference = txt,
      payment_receipt_file_id = receipt WHERE id = c.id;$new$,
  $old$jsonb_build_object('amount', c.amount, 'paid_on', paid, 'reference', txt));$old$,
  $new$jsonb_build_object('amount', c.amount, 'paid_on', paid, 'reference', txt, 'receipt_file_id', receipt));$new$);

-- ---------------------------------------------------------------- the list
SELECT pg_temp.lk_patch('public.app_commission_list(text,uuid,uuid)',
  $old$        'reservation_status', t.data->>'reservation_status',$old$,
  $new$        'due_rule', f.due_rule, 'due_at', app_private.commission_due_at(f.due_rule, t), 'is_due', app_private.commission_due_at(f.due_rule, t) IS NOT NULL,
        'payment_receipt_file_id', f.payment_receipt_file_id,
        -- What the deal's stage is worked out from (dealStage, src/lib/deals/deals.ts), and nothing else.
        'deal', CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('status', t.data->>'reservation_status', 'payment_method', t.data->>'payment_method',
          'refund_status', t.data->>'refund_status', 'handover', jsonb_strip_nulls(jsonb_build_object('completed_at', t.data->>'handover_completed_at')),
          'financing', (SELECT jsonb_build_object('status', x.data->>'financing_status') FROM app_private.deal_record('financing', t.id) x WHERE x.id IS NOT NULL),
          'transfer', (SELECT jsonb_build_object('status', x.data->>'transfer_status') FROM app_private.deal_record('ownership_transfer', t.id) x WHERE x.id IS NOT NULL)) END,
        'reservation_status', t.data->>'reservation_status',$new$);

-- ---------------------------------------------------------------- who opens a receipt
CREATE FUNCTION app_private.file_commission_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_commissions c WHERE c.payment_receipt_file_id = p_file
    AND (app_private.is_foundation_administrator() OR app_private.has('sales', 'commissions.view'))
    AND app_private.sales_client_scope(c.client_id, 'commissions.view')) $$;

CREATE POLICY app_files_follow_commission ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_commission_visible(id));

REVOKE ALL ON FUNCTION app_private.commission_due_at(text, public.records), app_private.commission_unpaid(uuid), app_private.commission_due_apply(uuid, text) FROM PUBLIC, anon, authenticated;
-- The files read rule runs as the reader.
REVOKE ALL ON FUNCTION app_private.file_commission_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_commission_visible(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
