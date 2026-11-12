BEGIN;
SET LOCAL lock_timeout = '5s';

-- Wallet contract v1 has no extend operation. A larger lifetime budget opens a
-- linked top-up hold; the campaign remains one statement and one settlement series.
CREATE TABLE public.app_ad_hold_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id uuid NOT NULL REFERENCES public.app_ad_holds(id) ON DELETE CASCADE,
  lifetime_budget numeric NOT NULL CHECK (lifetime_budget > 0),
  amount_held numeric NOT NULL DEFAULT 0 CHECK (amount_held >= 0),
  amount_settled numeric NOT NULL DEFAULT 0 CHECK (amount_settled >= 0),
  wallet_hold_ref text,
  wallet_mode text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','open','closed','refused')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(hold_id, lifetime_budget)
);
ALTER TABLE public.app_ad_hold_topups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_hold_topups FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_ad_hold_topups TO service_role;

CREATE FUNCTION public.app_ad_hold_bind(p_hold uuid, p_external_campaign_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE h public.app_ad_holds;
BEGIN
  IF p_external_campaign_id IS NULL OR btrim(p_external_campaign_id) = '' THEN
    RAISE EXCEPTION 'An external campaign id is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL OR h.status <> 'open' THEN RAISE EXCEPTION 'Ad hold not open' USING ERRCODE = '22023'; END IF;
  IF h.external_campaign_id IS NOT NULL AND h.external_campaign_id <> p_external_campaign_id THEN
    RAISE EXCEPTION 'Ad hold belongs to another campaign' USING ERRCODE = '22023';
  END IF;
  UPDATE public.app_ad_holds SET external_campaign_id = p_external_campaign_id WHERE id = h.id;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'external_campaign_id', p_external_campaign_id);
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_hold_bind(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_hold_bind(uuid,text) TO service_role;

CREATE FUNCTION public.app_ad_hold_increase(p_hold uuid, p_lifetime_budget numeric, p_ends_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  t public.app_ad_hold_topups;
  v_needed numeric;
  v_wallet jsonb;
  v_reason text;
BEGIN
  IF p_lifetime_budget IS NULL OR p_lifetime_budget <= 0 THEN RAISE EXCEPTION 'A positive lifetime budget is required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  IF h.status = 'closed' THEN RETURN jsonb_build_object('ok', false, 'reason', 'hold_closed', 'hold_id', h.id); END IF;
  IF h.status <> 'open' OR h.wallet_hold_ref IS NULL THEN RAISE EXCEPTION 'Ad hold not open' USING ERRCODE = '22023'; END IF;
  IF p_lifetime_budget <= h.lifetime_budget THEN
    IF p_ends_at IS NOT NULL THEN UPDATE public.app_ad_holds SET ends_at = p_ends_at WHERE id = h.id; END IF;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', h.amount_held, 'mode', h.wallet_mode);
  END IF;
  v_needed := round((p_lifetime_budget - h.lifetime_budget) * h.margin_factor, 2);
  INSERT INTO public.app_ad_hold_topups(hold_id, lifetime_budget) VALUES(h.id, p_lifetime_budget)
    ON CONFLICT(hold_id, lifetime_budget) DO NOTHING RETURNING * INTO t;
  IF t.id IS NULL THEN
    SELECT * INTO t FROM public.app_ad_hold_topups WHERE hold_id = h.id AND lifetime_budget = p_lifetime_budget FOR UPDATE;
  END IF;
  IF t.status = 'open' AND t.wallet_hold_ref IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', h.amount_held, 'mode', h.wallet_mode);
  END IF;
  IF t.status = 'closed' THEN RAISE EXCEPTION 'The ad hold top-up is closed' USING ERRCODE = '22023'; END IF;
  IF to_regprocedure('public.app_wallet_hold_open(text,numeric,text,timestamptz,jsonb)') IS NULL THEN
    UPDATE public.app_ad_hold_topups SET status = 'refused' WHERE id = t.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_needed, 'hold_id', h.id);
  END IF;
  v_wallet := public.app_wallet_hold_open('ads_spend', v_needed, 'ads:' || h.id::text || ':topup:' || t.id::text, NULL,
    jsonb_build_object('hold_id', h.id, 'lifetime_budget', p_lifetime_budget, 'previous_lifetime_budget', h.lifetime_budget));
  IF COALESCE((v_wallet ->> 'ok')::boolean, false) AND NULLIF(v_wallet ->> 'hold_ref', '') IS NOT NULL THEN
    UPDATE public.app_ad_hold_topups SET status = 'open', amount_held = v_needed,
      wallet_hold_ref = v_wallet ->> 'hold_ref', wallet_mode = v_wallet ->> 'mode' WHERE id = t.id;
    UPDATE public.app_ad_holds SET lifetime_budget = p_lifetime_budget, amount_held = amount_held + v_needed,
      ends_at = COALESCE(p_ends_at, ends_at) WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', h.amount_held + v_needed,
      'additional_held', v_needed, 'mode', v_wallet ->> 'mode');
  END IF;
  v_reason := CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END;
  UPDATE public.app_ad_hold_topups SET status = 'refused', wallet_mode = v_wallet ->> 'mode' WHERE id = t.id;
  RETURN jsonb_build_object('ok', false, 'reason', v_reason, 'needed', v_needed, 'hold_id', h.id,
    'wallet_reason', v_wallet ->> 'reason');
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_needed, 'hold_id', h.id);
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_hold_increase(uuid,numeric,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_hold_increase(uuid,numeric,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.app_ad_hold_open(
  p_platform text, p_campaign_ref text, p_lifetime_budget numeric, p_ends_at timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  v_needed numeric;
  v_wallet jsonb;
  v_reason text;
BEGIN
  IF p_lifetime_budget IS NULL OR p_lifetime_budget <= 0 THEN RAISE EXCEPTION 'A positive lifetime budget is required' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.app_ad_holds(platform, campaign_ref, lifetime_budget, ends_at, amount_held, status, opened_by, margin_factor)
  VALUES(p_platform, p_campaign_ref, p_lifetime_budget, p_ends_at, 0, 'refused', app_private.app_user_id(), app_private.ads_margin_factor())
  ON CONFLICT(platform, campaign_ref) DO NOTHING RETURNING * INTO h;
  IF h.id IS NULL THEN
    SELECT * INTO h FROM public.app_ad_holds WHERE platform = p_platform AND campaign_ref = p_campaign_ref FOR UPDATE;
  END IF;
  IF h.status = 'closed' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'hold_closed', 'hold_id', h.id);
  END IF;
  -- A hold that is not open yet takes today's margin; an open one keeps the margin it was opened with.
  IF h.status <> 'open' THEN
    UPDATE public.app_ad_holds SET margin_factor = app_private.ads_margin_factor() WHERE id = h.id RETURNING * INTO h;
  END IF;
  v_needed := round(p_lifetime_budget * h.margin_factor, 2);
  IF h.status = 'open' AND h.wallet_hold_ref IS NOT NULL THEN
    IF p_lifetime_budget > h.lifetime_budget THEN RETURN public.app_ad_hold_increase(h.id, p_lifetime_budget, p_ends_at); END IF;
    IF p_ends_at IS NOT NULL THEN UPDATE public.app_ad_holds SET ends_at = p_ends_at WHERE id = h.id; END IF;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', h.amount_held, 'mode', h.wallet_mode);
  END IF;
  IF to_regprocedure('public.app_wallet_hold_open(text,numeric,text,timestamptz,jsonb)') IS NULL THEN
    UPDATE public.app_ad_holds SET status = 'refused', lifetime_budget = p_lifetime_budget,
      ends_at = COALESCE(p_ends_at, ends_at), amount_held = 0, wallet_hold_ref = NULL, wallet_mode = NULL WHERE id = h.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_needed, 'hold_id', h.id);
  END IF;
  v_wallet := public.app_wallet_hold_open('ads_spend', v_needed, 'ads:' || h.id::text, NULL,
    jsonb_build_object('platform', p_platform, 'campaign_ref', p_campaign_ref, 'lifetime_budget', p_lifetime_budget, 'ends_at', p_ends_at));
  IF COALESCE((v_wallet ->> 'ok')::boolean, false) AND NULLIF(v_wallet ->> 'hold_ref', '') IS NOT NULL THEN
    UPDATE public.app_ad_holds SET status = 'open', lifetime_budget = p_lifetime_budget,
      ends_at = COALESCE(p_ends_at, ends_at), amount_held = v_needed, amount_settled = 0,
      wallet_hold_ref = v_wallet ->> 'hold_ref', wallet_mode = v_wallet ->> 'mode',
      opened_by = app_private.app_user_id(), opened_at = now(), closed_at = NULL WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', v_needed, 'mode', v_wallet ->> 'mode');
  END IF;
  v_reason := CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END;
  UPDATE public.app_ad_holds SET status = 'refused', lifetime_budget = p_lifetime_budget,
    ends_at = COALESCE(p_ends_at, ends_at), amount_held = 0, amount_settled = 0,
    wallet_hold_ref = NULL, wallet_mode = v_wallet ->> 'mode' WHERE id = h.id;
  RETURN jsonb_build_object('ok', false, 'reason', v_reason, 'needed', v_needed, 'hold_id', h.id, 'wallet_reason', v_wallet ->> 'reason');
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_needed, 'hold_id', h.id);
END $fn$;

CREATE OR REPLACE FUNCTION public.app_ad_spend_record(
  p_hold uuid, p_day date, p_platform_spend numeric, p_impressions bigint, p_clicks bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  d public.app_ad_spend_daily;
  part record;
  v_spend numeric;
  v_cumulative numeric;
  v_previous_total numeric;
  v_before_caps numeric := 0;
  v_base_cap numeric;
  v_target numeric;
  v_delta numeric;
  v_applied numeric;
  v_over boolean;
  v_wallet jsonb;
  v_reason text;
  v_revised_down numeric := 0;
BEGIN
  IF p_day IS NULL OR p_platform_spend IS NULL OR p_platform_spend < 0
    OR COALESCE(p_impressions, -1) < 0 OR COALESCE(p_clicks, -1) < 0 THEN
    RAISE EXCEPTION 'Valid daily spend, impressions and clicks are required' USING ERRCODE = '22023';
  END IF;
  v_spend := round(p_platform_spend, 2);
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  IF h.status <> 'open' OR h.wallet_hold_ref IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'hold_not_open', 'over_budget', false); END IF;
  v_previous_total := h.amount_settled;
  SELECT * INTO d FROM public.app_ad_spend_daily WHERE hold_id = h.id AND day = p_day FOR UPDATE;
  IF d.hold_id IS NOT NULL AND d.settled_at IS NOT NULL AND d.platform_spend = v_spend AND d.impressions = p_impressions AND d.clicks = p_clicks THEN
    SELECT COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0) INTO v_cumulative FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'day', p_day, 'amount_settled', 0,
      'total_settled', h.amount_settled, 'over_budget', v_cumulative >= h.amount_held, 'mode', h.wallet_mode);
  END IF;
  INSERT INTO public.app_ad_spend_daily(hold_id, day, platform_spend, fee, amount_settled, impressions, clicks, settled_at)
  VALUES(h.id, p_day, v_spend, round(v_spend * (h.margin_factor - 1), 2), 0, p_impressions, p_clicks, NULL)
  ON CONFLICT(hold_id, day) DO UPDATE SET platform_spend = EXCLUDED.platform_spend,
    fee = EXCLUDED.fee, amount_settled = 0, impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks, settled_at = NULL;
  SELECT COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0) INTO v_cumulative FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  -- A platform may revise a day downward. The statement keeps the revised figure, but the wallet is
  -- never settled below what it already charged (contract v1 cannot reduce a settled total): the
  -- difference is reported as revised_down_sar for Wassel to credit, and settlement carries on.
  v_revised_down := GREATEST(h.amount_settled - v_cumulative, 0);
  v_cumulative := GREATEST(v_cumulative, h.amount_settled);
  IF v_revised_down IS DISTINCT FROM h.revised_down_sar THEN
    UPDATE public.app_ad_holds SET revised_down_sar = v_revised_down WHERE id = h.id;
  END IF;
  v_over := v_cumulative >= h.amount_held;
  v_base_cap := h.amount_held - COALESCE((SELECT sum(t.amount_held) FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id), 0);
  FOR part IN
    SELECT 'base'::text AS kind, h.id AS id, h.wallet_hold_ref AS ref, v_base_cap AS cap, (h.amount_settled - COALESCE((SELECT sum(t.amount_settled) FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id), 0)) AS settled, h.opened_at AS opened_at
    UNION ALL
    SELECT 'topup', t.id, t.wallet_hold_ref, t.amount_held, t.amount_settled, t.opened_at
      FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id AND t.status = 'open'
    ORDER BY opened_at, kind
  LOOP
    v_target := LEAST(GREATEST(v_cumulative - v_before_caps, 0), part.cap);
    v_before_caps := v_before_caps + part.cap;
    v_delta := v_target - part.settled;
    v_delta := GREATEST(v_delta, 0);
    IF v_delta > 0 THEN
      IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL THEN
        UPDATE public.app_ad_holds SET amount_settled = v_previous_total WHERE id = h.id;
        RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_delta, 'total_settled', v_previous_total, 'over_budget', v_over);
      END IF;
      v_wallet := public.app_wallet_hold_settle(part.ref, v_target, false,
        jsonb_build_object('hold_id', h.id, 'part_id', part.id, 'part_kind', part.kind, 'day', p_day, 'platform_spend', v_spend));
      IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
        v_reason := CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END;
        RETURN jsonb_build_object('ok', false, 'reason', v_reason, 'needed', v_delta,
          'total_settled', h.amount_settled, 'wallet_reason', v_wallet ->> 'reason', 'over_budget', v_over);
      END IF;
      IF part.kind = 'base' THEN
        UPDATE public.app_ad_holds SET amount_settled = amount_settled + v_delta,
          wallet_mode = COALESCE(v_wallet ->> 'mode', wallet_mode) WHERE id = h.id;
      ELSE
        UPDATE public.app_ad_hold_topups SET amount_settled = v_target,
          wallet_mode = COALESCE(v_wallet ->> 'mode', wallet_mode) WHERE id = part.id;
        UPDATE public.app_ad_holds SET amount_settled = amount_settled + v_delta WHERE id = h.id;
      END IF;
      h.amount_settled := h.amount_settled + v_delta;
    END IF;
  END LOOP;
  v_applied := GREATEST(h.amount_settled - v_previous_total, 0);
  UPDATE public.app_ad_spend_daily SET amount_settled = v_applied, settled_at = now() WHERE hold_id = h.id AND day = p_day;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'day', p_day, 'amount_settled', v_applied,
    'total_settled', h.amount_settled, 'over_budget', v_over, 'mode', COALESCE(v_wallet ->> 'mode', h.wallet_mode),
    'over_hold_sar', v_wallet ->> 'over_hold_sar', 'revised_down_sar', v_revised_down);
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', COALESCE(v_delta, 0), 'over_budget', COALESCE(v_over, false));
END $fn$;

CREATE OR REPLACE FUNCTION public.app_ad_hold_close(p_hold uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  part record;
  v_platform_spend numeric;
  v_cumulative numeric;
  v_before_caps numeric := 0;
  v_base_cap numeric;
  v_target numeric;
  v_total numeric;
  v_wallet jsonb;
  v_released numeric := 0;
BEGIN
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  IF h.status = 'closed' THEN RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', h.amount_settled, 'released_sar', 0); END IF;
  SELECT COALESCE(sum(s.platform_spend), 0), COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0)
    INTO v_platform_spend, v_cumulative FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  v_cumulative := GREATEST(v_cumulative, h.amount_settled);
  IF (v_platform_spend > 0 OR h.amount_settled > 0) AND (h.ends_at IS NULL OR now() < h.ends_at + interval '3 days') THEN
    RETURN jsonb_build_object('ok', false, 'reason', CASE WHEN h.ends_at IS NULL THEN 'campaign_end_required' ELSE 'close_too_early' END,
      'close_after', h.ends_at + interval '3 days');
  END IF;
  IF h.wallet_hold_ref IS NULL THEN
    IF v_platform_spend > 0 OR h.amount_settled > 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable'); END IF;
    UPDATE public.app_ad_holds SET status = 'closed', closed_at = now() WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', 0, 'released_sar', 0);
  END IF;
  IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL
    OR to_regprocedure('public.app_wallet_hold_release(text,text)') IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable'); END IF;
  v_total := h.amount_settled;
  v_base_cap := h.amount_held - COALESCE((SELECT sum(t.amount_held) FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id), 0);
  FOR part IN
    SELECT 'base'::text AS kind, h.id AS id, h.wallet_hold_ref AS ref, v_base_cap AS cap, (h.amount_settled - COALESCE((SELECT sum(t.amount_settled) FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id), 0)) AS settled, h.opened_at AS opened_at
    UNION ALL
    SELECT 'topup', t.id, t.wallet_hold_ref, t.amount_held, t.amount_settled, t.opened_at
      FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id AND t.status = 'open'
    ORDER BY opened_at, kind
  LOOP
    v_target := LEAST(GREATEST(v_cumulative - v_before_caps, 0), part.cap);
    v_before_caps := v_before_caps + part.cap;
    v_target := GREATEST(v_target, part.settled);
    IF v_target = part.settled AND part.settled > 0 THEN
      -- Nothing more is owed on this part. The wallet treats a final settle at an unchanged total as
      -- already done and keeps the hold open, so the rest is released instead (the charged part stays charged).
      v_wallet := public.app_wallet_hold_release(part.ref, 'campaign_final');
    ELSE
      v_wallet := public.app_wallet_hold_settle(part.ref, v_target, true,
        jsonb_build_object('hold_id', h.id, 'part_id', part.id, 'part_kind', part.kind, 'platform_spend', v_platform_spend, 'ends_at', h.ends_at));
    END IF;
    IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'wallet_reason', v_wallet ->> 'reason');
    END IF;
    v_total := v_total + GREATEST(v_target - part.settled, 0);
    v_released := v_released + COALESCE((v_wallet ->> 'released_sar')::numeric, 0);
    IF part.kind = 'topup' THEN UPDATE public.app_ad_hold_topups SET amount_settled = v_target, status = 'closed' WHERE id = part.id; END IF;
  END LOOP;
  -- At the close the amount owed back is the final gap between what was charged and the revised spend.
  UPDATE public.app_ad_holds SET status = 'closed', closed_at = now(), amount_settled = v_total,
    revised_down_sar = GREATEST(v_total - (SELECT COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0) FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id), 0)
   WHERE id = h.id RETURNING revised_down_sar INTO h.revised_down_sar;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', v_total, 'released_sar', v_released, 'mode', h.wallet_mode,
    'revised_down_sar', h.revised_down_sar);
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
END $fn$;

CREATE OR REPLACE FUNCTION public.app_ad_hold_cancel(p_hold uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  part record;
  v_platform_spend numeric;
  v_cumulative numeric;
  v_wallet jsonb;
  v_released numeric := 0;
BEGIN
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  SELECT COALESCE(sum(s.platform_spend), 0), COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0)
    INTO v_platform_spend, v_cumulative FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  IF v_platform_spend > 0 OR v_cumulative > 0 OR h.amount_settled > 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'spend_already_recorded'); END IF;
  IF h.status = 'closed' THEN RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'released_sar', 0); END IF;
  IF to_regprocedure('public.app_wallet_hold_release(text,text)') IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable'); END IF;
  FOR part IN
    SELECT h.wallet_hold_ref AS ref, h.opened_at AS opened_at, 'base'::text AS kind, h.id AS id
    UNION ALL SELECT t.wallet_hold_ref, t.opened_at, 'topup', t.id FROM public.app_ad_hold_topups t WHERE t.hold_id = h.id AND t.status = 'open'
    ORDER BY opened_at, kind
  LOOP
    IF part.ref IS NOT NULL THEN
      v_wallet := public.app_wallet_hold_release(part.ref, 'campaign_cancelled');
      IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'wallet_reason', v_wallet ->> 'reason'); END IF;
      v_released := v_released + COALESCE((v_wallet ->> 'released_sar')::numeric, 0);
      IF part.kind = 'topup' THEN UPDATE public.app_ad_hold_topups SET status = 'closed' WHERE id = part.id; END IF;
    END IF;
  END LOOP;
  UPDATE public.app_ad_holds SET status = 'closed', closed_at = now() WHERE id = h.id;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'released_sar', v_released);
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
END $fn$;

NOTIFY pgrst, 'reload schema';
COMMIT;
