-- From lead to keys, part 3 (wave 4, docs/sales/lead-to-keys.md; Nuzul audit C01): collections an
-- accountant can rely on. What app_collection_action already did is kept; these close its gaps.
--
-- 1. The amounts: a schedule never adds up to more than the deal less the reservation fee, even
--    where the rules let it add up to less (schedule_must_match_deal off).
-- 2. One payment per request: every payment carries the request id its form was opened with
--    (the screen always sent one). The same request again returns the payment it made; the same id
--    on a different instalment or amount is refused (WS409 request_reused), also when two such
--    requests arrive at once, instead of answering "done" for a payment it did not make.
-- 3. Overpayment stays refused per instalment (payment_over), and with 1. no schedule can ask for
--    more than the deal.
-- 4. History: a recorded payment is never deleted or edited. It changes once, when it is reversed
--    with a reason (voided_at, voided_by, void_reason), enforced on the table, whatever path writes.
--    Removing a person's account still clears their name from it (the foreign key's SET NULL).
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

SELECT pg_temp.lk_patch('public.app_collection_action(text,uuid,jsonb)',
  $old$    IF (rules->>'schedule_must_match_deal')::boolean AND total <> deal - fee THEN
      RAISE EXCEPTION 'schedule_total: The instalments add up to %, and the deal needs %', total, deal - fee USING ERRCODE = 'WS422';
    END IF;$old$,
  $new$    IF (rules->>'schedule_must_match_deal')::boolean AND total <> deal - fee THEN
      RAISE EXCEPTION 'schedule_total: The instalments add up to %, and the deal needs %', total, deal - fee USING ERRCODE = 'WS422';
    END IF;
    -- Whatever the rules, a schedule never asks for more than the deal.
    IF total > deal - fee THEN
      RAISE EXCEPTION 'schedule_total: The instalments add up to %, and the deal needs %', total, deal - fee USING ERRCODE = 'WS422';
    END IF;$new$,

  $old$    req := app_private.lz_uuid(p->>'request_id');
    IF req IS NOT NULL THEN
      SELECT x.id INTO prior FROM public.app_instalment_payments x WHERE x.request_id = req;
      IF prior IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'payment_id', prior, 'replayed', true); END IF;
    END IF;$old$,
  $new$    req := app_private.lz_uuid(p->>'request_id');
    -- Each press carries its form's id, so the same press twice records one payment.
    IF req IS NULL THEN RAISE EXCEPTION 'request_required: The payment needs its request id; reload the page and try again' USING ERRCODE = 'WS422'; END IF;
    SELECT x.* INTO pay FROM public.app_instalment_payments x WHERE x.request_id = req;
    IF pay.id IS NOT NULL THEN
      IF pay.instalment_id IS DISTINCT FROM inst.id OR pay.amount IS DISTINCT FROM app_private.commerce_num(p->>'amount') THEN
        RAISE EXCEPTION 'request_reused: This request already recorded a different payment; reload the page' USING ERRCODE = 'WS409';
      END IF;
      RETURN jsonb_build_object('ok', true, 'payment_id', pay.id, 'replayed', true);
    END IF;$new$,

  $old$    INSERT INTO public.app_instalment_payments(instalment_id, amount, paid_on, method, reference, receipt_file_id, request_id, recorded_by)
    VALUES (inst.id, amt, on_, method_, ref, file_, req, actor) RETURNING * INTO pay;$old$,
  $new$    BEGIN
      INSERT INTO public.app_instalment_payments(instalment_id, amount, paid_on, method, reference, receipt_file_id, request_id, recorded_by)
      VALUES (inst.id, amt, on_, method_, ref, file_, req, actor) RETURNING * INTO pay;
    EXCEPTION WHEN unique_violation THEN
      -- The same request id on another instalment, at the same moment.
      RAISE EXCEPTION 'request_reused: This request already recorded a different payment; reload the page' USING ERRCODE = 'WS409';
    END;$new$);

-- ---------------------------------------------------------------- payments keep their history
CREATE FUNCTION app_private.instalment_payment_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_history: A recorded payment is never deleted; reverse it with a reason' USING ERRCODE = 'WS409';
  END IF;
  IF (NEW.id, NEW.instalment_id, NEW.amount, NEW.paid_on, NEW.method, NEW.reference, NEW.receipt_file_id, NEW.request_id, NEW.recorded_at)
       IS DISTINCT FROM (OLD.id, OLD.instalment_id, OLD.amount, OLD.paid_on, OLD.method, OLD.reference, OLD.receipt_file_id, OLD.request_id, OLD.recorded_at)
     OR (NEW.recorded_by IS DISTINCT FROM OLD.recorded_by AND NEW.recorded_by IS NOT NULL)
     -- Once reversed, a payment stays as it was reversed.
     OR (OLD.voided_at IS NOT NULL AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at OR NEW.void_reason IS DISTINCT FROM OLD.void_reason
           OR (NEW.voided_by IS DISTINCT FROM OLD.voided_by AND NEW.voided_by IS NOT NULL)))
     -- A reversal needs its reason; nothing else about an unreversed payment changes.
     OR (OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND nullif(btrim(coalesce(NEW.void_reason, '')), '') IS NULL)
     OR (OLD.voided_at IS NULL AND NEW.voided_at IS NULL AND (NEW.void_reason IS DISTINCT FROM OLD.void_reason
           OR (NEW.voided_by IS DISTINCT FROM OLD.voided_by AND NEW.voided_by IS NOT NULL))) THEN
    RAISE EXCEPTION 'payment_history: A recorded payment only changes once, when it is reversed with a reason' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_instalment_payments_history BEFORE UPDATE OR DELETE ON public.app_instalment_payments
  FOR EACH ROW EXECUTE FUNCTION app_private.instalment_payment_history();
REVOKE ALL ON FUNCTION app_private.instalment_payment_history() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
