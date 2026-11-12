-- Wallet: a final hold settle at an unchanged cumulative total closes the hold (found by build-marketing, 2026-11-12).
-- Before: app_wallet_hold_settle(ref, same_total, true) answered `already` before looking at p_final, so the hold
-- stayed open and its remainder stayed in held_sar. Now an unchanged total returns `already` only for a non-final
-- call; a final call on an open hold charges nothing more, releases the remainder and marks the hold settled.
-- A final call below the last total also closes the hold (never charging less than was charged; the difference is
-- returned as below_previous_sar), and a final call on an already-closed hold that owes nothing more answers `already`.
-- app_meter_record sends a true running total to a hold, so over-hold usage is reported in full.
-- Same signatures and grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric,
  p_final boolean DEFAULT false, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; h public.app_wallet_holds; mode text; delta numeric; outstanding numeric;
  reduction numeric; released numeric := 0; over numeric; over_delta numeric; requested numeric;
  previous_requested numeric; previous_over numeric; target numeric; final_call boolean := coalesce(p_final, false);
  below numeric := 0;
BEGIN
  w := app_private.wallet_lock();
  SELECT * INTO h FROM public.app_wallet_holds WHERE ref = p_ref FOR UPDATE;
  IF h.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', 0, 'mode', 'shadow', 'reason', 'unknown_hold'); END IF;
  mode := CASE WHEN h.shadow OR w.billing_mode <> 'wallet' THEN 'shadow' ELSE 'wallet' END;
  IF p_settled_total_sar IS NULL OR p_settled_total_sar < 0 THEN
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', 0, 'mode', mode, 'reason', 'invalid_amount');
  END IF;
  requested := round(p_settled_total_sar, 4);
  previous_requested := coalesce((h.meta->>'requested_settled_sar')::numeric, h.settled_sar);
  previous_over := coalesce((h.meta->>'over_hold_sar')::numeric, 0);
  over := greatest(0, requested - h.amount_sar);
  IF h.state IN ('settled', 'released', 'expired') THEN
    -- A repeated close (or a final call that owes nothing more) on a closed hold is a duplicate, not an error.
    IF (h.state = 'settled' AND requested = previous_requested) OR (final_call AND requested <= previous_requested) THEN
      RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', greatest(0, previous_requested - h.amount_sar),
        'mode', mode, 'already', true, 'closed_state', h.state);
    END IF;
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'reason', 'hold_closed');
  END IF;
  IF requested < previous_requested THEN
    IF NOT final_call THEN
      RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'reason', 'settlement_regresses');
    END IF;
    -- A final call always closes the hold: it never charges less than was already charged; report the difference.
    below := previous_requested - requested;
    requested := previous_requested;
  END IF;
  over := greatest(0, requested - h.amount_sar);
  over_delta := greatest(0, over - previous_over);
  IF NOT final_call AND h.meta ? 'requested_settled_sar' AND requested = previous_requested THEN
    RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'already', true);
  END IF;
  target := least(requested, h.amount_sar);
  delta := target - h.settled_sar;
  outstanding := greatest(0, h.amount_sar - h.settled_sar);
  IF p_final THEN released := greatest(0, h.amount_sar - target); END IF;
  IF mode = 'shadow' THEN
    UPDATE public.app_wallet_holds SET settled_sar = target,
      state = CASE WHEN p_final THEN 'settled' ELSE 'open' END, closed_at = CASE WHEN p_final THEN now() ELSE closed_at END,
      meta = meta || coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('requested_settled_sar', requested, 'over_hold_sar', over) WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode,
      'below_previous_sar', below);
  END IF;
  reduction := CASE WHEN p_final THEN outstanding ELSE delta END;
  IF delta > 0 OR over_delta > 0 THEN
    PERFORM app_private.wallet_write_debit('hold_settle', h.service_key, round(delta, 4),
      'hold:' || p_ref || ':settle:' || trim(to_char(requested, 'FM999999999999990.0000')),
      jsonb_build_object('hold_ref', p_ref, 'over_hold_sar', over, 'over_hold_delta_sar', over_delta) || coalesce(p_meta, '{}'::jsonb));
  END IF;
  UPDATE public.app_wallet SET held_sar = greatest(0, held_sar - reduction), version = version + 1, updated_at = now()
   WHERE id RETURNING * INTO w;
  UPDATE public.app_wallet_holds SET settled_sar = target,
    state = CASE WHEN p_final THEN 'settled' ELSE 'open' END, closed_at = CASE WHEN p_final THEN now() ELSE closed_at END,
    meta = meta || coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('requested_settled_sar', requested, 'over_hold_sar', over) WHERE id = h.id;
  IF p_final THEN
    INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, pocket, ref, meta, balance_after, by_user)
    VALUES ('hold_release', h.service_key, 0, 'main', 'hold:' || p_ref || ':final',
      jsonb_build_object('hold_ref', p_ref, 'released_sar', released) || coalesce(p_meta, '{}'::jsonb), w.balance_sar, app_private.app_user_id());
  END IF;
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'settled_sar', round(delta, 4), 'released_sar', round(released, 4),
    'over_hold_sar', round(over, 4), 'mode', mode, 'below_previous_sar', round(below, 4));
END $$;

CREATE OR REPLACE FUNCTION public.app_meter_record(p_service text, p_quantity numeric, p_ref text,
  p_meta jsonb DEFAULT '{}'::jsonb, p_hold_ref text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; s public.app_wallet_services; p public.app_price_list; e public.app_meter_events;
  price numeric; amount numeric; mode text; charge jsonb; target numeric; h public.app_wallet_holds; charged numeric := 0;
BEGIN
  w := app_private.wallet_lock();
  mode := CASE WHEN w.billing_mode = 'wallet' THEN 'wallet' ELSE 'shadow' END;
  SELECT * INTO s FROM public.app_wallet_services WHERE service_key = p_service;
  IF s.service_key IS NULL THEN RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'unknown_service'); END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 OR nullif(btrim(p_ref), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'mode', mode, 'reason', 'invalid_input');
  END IF;
  SELECT * INTO e FROM public.app_meter_events WHERE service_key = p_service AND ref = p_ref;
  IF e.id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', e.outcome <> 'refused', 'charged_sar', CASE WHEN e.outcome = 'charged' THEN e.amount_sar ELSE 0 END,
      'price_sar', e.price_sar, 'mode', CASE WHEN e.shadow THEN 'shadow' ELSE 'wallet' END, 'reason', e.reason,
      'owed_sar', coalesce((e.meta->>'owed_sar')::numeric, 0), 'already', true);
  END IF;
  SELECT * INTO p FROM public.app_price_list
   WHERE service_key = p_service AND is_active AND effective_from <= (now() AT TIME ZONE app_private.ai_zone())::date
   ORDER BY effective_from DESC LIMIT 1;
  price := app_private.price_for(p_service);
  IF p.id IS NULL OR price IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'price_sar', NULL, 'mode', mode, 'reason', 'no_price');
  END IF;
  amount := round(p_quantity * price, 4);
  IF mode = 'shadow' THEN
    INSERT INTO public.app_meter_events(service_key, quantity, unit, price_sar, amount_sar, ref, hold_ref, source, meta, month, shadow, outcome)
    VALUES (p_service, p_quantity, p.unit, price, amount, p_ref, p_hold_ref,
      coalesce(nullif(p_meta->>'source', ''), 'segment'), coalesce(p_meta, '{}'::jsonb), app_private.ai_month_of(now()), true, 'shadow')
    RETURNING * INTO e;
    RETURN jsonb_build_object('ok', true, 'charged_sar', 0, 'price_sar', price, 'mode', mode);
  END IF;
  IF p_hold_ref IS NOT NULL THEN
    SELECT * INTO h FROM public.app_wallet_holds WHERE ref = p_hold_ref;
    IF h.id IS NULL OR h.service_key <> p_service THEN charge := jsonb_build_object('ok', false, 'reason', 'unknown_hold');
    ELSE
      -- BW-H3: send a true running total; settled_sar stops at the hold amount, the requested total does not.
      target := coalesce((h.meta->>'requested_settled_sar')::numeric, h.settled_sar) + amount;
      charge := public.app_wallet_hold_settle(p_hold_ref, target, false, jsonb_build_object('meter_ref', p_ref) || coalesce(p_meta, '{}'::jsonb));
    END IF;
  ELSE
    charge := app_private.wallet_incurred_debit(p_service, amount, 'meter:' || p_service || ':' || p_ref, p_meta);
  END IF;
  charged := coalesce((charge->>'charged_sar')::numeric, (charge->>'settled_sar')::numeric, 0);
  INSERT INTO public.app_meter_events(service_key, quantity, unit, price_sar, amount_sar, ref, hold_ref, source, meta, month, shadow, outcome, reason)
  VALUES (p_service, p_quantity, p.unit, price, CASE WHEN coalesce((charge->>'ok')::boolean, false) THEN charged ELSE 0 END, p_ref, p_hold_ref,
    coalesce(nullif(p_meta->>'source', ''), 'segment'), coalesce(p_meta, '{}'::jsonb) || jsonb_build_object(
      'owed_sar', coalesce((charge->>'owed_sar')::numeric, 0), 'over_hold_sar', coalesce((charge->>'over_hold_sar')::numeric, 0)),
    app_private.ai_month_of(now()), false, CASE WHEN coalesce((charge->>'ok')::boolean, false) THEN 'charged' ELSE 'refused' END,
    charge->>'reason') RETURNING * INTO e;
  IF NOT coalesce((charge->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'charged_sar', 0, 'price_sar', price, 'mode', mode, 'reason', charge->>'reason');
  END IF;
  PERFORM app_private.wallet_check_alerts();
  RETURN jsonb_build_object('ok', true, 'charged_sar', charged, 'price_sar', price, 'mode', mode,
    'owed_sar', coalesce((charge->>'owed_sar')::numeric, 0), 'over_hold_sar', coalesce((charge->>'over_hold_sar')::numeric, 0));
END $$;

REVOKE ALL ON FUNCTION public.app_wallet_hold_settle(text, numeric, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wallet_hold_settle(text, numeric, boolean, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.app_meter_record(text, numeric, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_meter_record(text, numeric, text, jsonb, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
