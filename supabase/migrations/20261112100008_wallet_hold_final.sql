-- Wallet: a final hold settle at an unchanged cumulative total closes the hold (found by build-marketing, 2026-11-12).
-- Before: app_wallet_hold_settle(ref, same_total, true) answered `already` before looking at p_final, so the hold
-- stayed open and its remainder stayed in held_sar. Now an unchanged total returns `already` only for a non-final
-- call; a final call on an open hold charges nothing more, releases the remainder and marks the hold settled.
-- A repeated final call on a settled hold still answers `already` (unchanged). Same signature and grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text, p_settled_total_sar numeric,
  p_final boolean DEFAULT false, p_meta jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app_private, pg_temp
AS $$
DECLARE w public.app_wallet; h public.app_wallet_holds; mode text; delta numeric; outstanding numeric;
  reduction numeric; released numeric := 0; over numeric; over_delta numeric; requested numeric;
  previous_requested numeric; previous_over numeric; target numeric;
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
  over_delta := greatest(0, over - previous_over);
  IF h.state IN ('settled', 'released', 'expired') THEN
    IF h.state = 'settled' AND requested = previous_requested THEN
      RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'already', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'reason', 'hold_closed');
  END IF;
  IF requested < previous_requested THEN
    RETURN jsonb_build_object('ok', false, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode, 'reason', 'settlement_regresses');
  END IF;
  IF NOT coalesce(p_final, false) AND h.meta ? 'requested_settled_sar' AND requested = previous_requested THEN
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
    RETURN jsonb_build_object('ok', true, 'settled_sar', 0, 'released_sar', 0, 'over_hold_sar', over, 'mode', mode);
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
    'over_hold_sar', round(over, 4), 'mode', mode);
END $$;

REVOKE ALL ON FUNCTION public.app_wallet_hold_settle(text, numeric, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_wallet_hold_settle(text, numeric, boolean, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
