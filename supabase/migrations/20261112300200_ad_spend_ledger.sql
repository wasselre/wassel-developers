BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('ads.spend_view', 'marketing', false, false, 'See ad spend and Wassel''s fee', 'عرض إنفاق الإعلانات ورسوم وصل', 39)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'ads.spend_view', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE rp.permission_key = 'campaigns.cost_report'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE TABLE public.app_ad_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x')),
  campaign_ref text NOT NULL CHECK (campaign_ref = btrim(campaign_ref) AND campaign_ref <> ''),
  external_campaign_id text,
  lifetime_budget numeric NOT NULL CHECK (lifetime_budget > 0),
  ends_at timestamptz,
  amount_held numeric NOT NULL DEFAULT 0 CHECK (amount_held >= 0),
  amount_settled numeric NOT NULL DEFAULT 0 CHECK (amount_settled >= 0),
  -- 1 + the ads_spend margin from the price list, frozen when the hold opens (BUILD-DECISIONS: 30%, editable there).
  margin_factor numeric NOT NULL DEFAULT 1.30 CHECK (margin_factor >= 1),
  -- What Wassel charged above the platform's revised spend (a downward revision after settlement): owed back.
  revised_down_sar numeric NOT NULL DEFAULT 0 CHECK (revised_down_sar >= 0),
  wallet_hold_ref text,
  wallet_mode text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','refused')),
  opened_by uuid,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE(platform, campaign_ref)
);
ALTER TABLE public.app_ad_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_holds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_ad_holds TO service_role;

-- The ads margin comes from the price list's active ads_spend row; 30% when the wallet is not installed yet.
CREATE FUNCTION app_private.ads_margin_factor() RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE v numeric;
BEGIN
  IF to_regclass('public.app_price_list') IS NULL THEN RETURN 1.30; END IF;
  EXECUTE $q$SELECT 1 + margin_pct / 100 FROM public.app_price_list
     WHERE service_key = 'ads_spend' AND is_active AND effective_from <= (now() AT TIME ZONE 'Asia/Riyadh')::date
     ORDER BY effective_from DESC LIMIT 1$q$ INTO v;
  RETURN COALESCE(v, 1.30);
END $fn$;
REVOKE ALL ON FUNCTION app_private.ads_margin_factor() FROM PUBLIC, anon, authenticated;
CREATE INDEX app_ad_holds_open ON public.app_ad_holds(status, platform) WHERE status = 'open';

CREATE TABLE public.app_ad_spend_daily (
  hold_id uuid NOT NULL REFERENCES public.app_ad_holds(id) ON DELETE CASCADE,
  day date NOT NULL,
  platform_spend numeric NOT NULL CHECK (platform_spend >= 0),
  fee numeric NOT NULL CHECK (fee >= 0),
  amount_settled numeric NOT NULL DEFAULT 0 CHECK (amount_settled >= 0),
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks bigint NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  settled_at timestamptz,
  PRIMARY KEY(hold_id, day)
);
ALTER TABLE public.app_ad_spend_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_spend_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_ad_spend_daily TO service_role;
CREATE INDEX app_ad_spend_daily_day ON public.app_ad_spend_daily(day);

CREATE FUNCTION public.app_ad_hold_open(
  p_platform text,
  p_campaign_ref text,
  p_lifetime_budget numeric,
  p_ends_at timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  v_needed numeric;
  v_wallet jsonb;
  v_reason text;
BEGIN
  IF p_lifetime_budget IS NULL OR p_lifetime_budget <= 0 THEN
    RAISE EXCEPTION 'A positive lifetime budget is required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.app_ad_holds(platform, campaign_ref, lifetime_budget, ends_at, amount_held, status, opened_by, margin_factor)
  VALUES(p_platform, p_campaign_ref, p_lifetime_budget, p_ends_at, 0, 'refused', app_private.app_user_id(), app_private.ads_margin_factor())
  ON CONFLICT(platform, campaign_ref) DO NOTHING
  RETURNING * INTO h;
  IF h.id IS NULL THEN
    SELECT * INTO h FROM public.app_ad_holds
     WHERE platform = p_platform AND campaign_ref = p_campaign_ref FOR UPDATE;
  END IF;
  v_needed := round(p_lifetime_budget * h.margin_factor, 2);

  IF h.status = 'open' AND h.wallet_hold_ref IS NOT NULL THEN
    IF h.lifetime_budget <> p_lifetime_budget THEN
      RAISE EXCEPTION 'The open hold has a different lifetime budget' USING ERRCODE = '22023';
    END IF;
    IF p_ends_at IS NOT NULL AND h.ends_at IS DISTINCT FROM p_ends_at THEN
      UPDATE public.app_ad_holds SET ends_at = p_ends_at WHERE id = h.id;
    END IF;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', h.amount_held, 'mode', h.wallet_mode);
  ELSIF h.status = 'closed' THEN
    RAISE EXCEPTION 'The ad hold is closed' USING ERRCODE = '22023';
  END IF;

  IF to_regprocedure('public.app_wallet_hold_open(text,numeric,text,timestamptz,jsonb)') IS NULL THEN
    UPDATE public.app_ad_holds SET status = 'refused', lifetime_budget = p_lifetime_budget,
      ends_at = COALESCE(p_ends_at, ends_at), amount_held = 0, wallet_hold_ref = NULL, wallet_mode = NULL
     WHERE id = h.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_needed, 'hold_id', h.id);
  END IF;

  v_wallet := public.app_wallet_hold_open(
    'ads_spend', v_needed, 'ads:' || h.id::text, NULL,
    jsonb_build_object('platform', p_platform, 'campaign_ref', p_campaign_ref,
      'lifetime_budget', p_lifetime_budget, 'ends_at', p_ends_at));

  IF COALESCE((v_wallet ->> 'ok')::boolean, false) AND NULLIF(v_wallet ->> 'hold_ref', '') IS NOT NULL THEN
    UPDATE public.app_ad_holds SET status = 'open', lifetime_budget = p_lifetime_budget,
      ends_at = COALESCE(p_ends_at, ends_at), amount_held = v_needed, amount_settled = 0,
      wallet_hold_ref = v_wallet ->> 'hold_ref', wallet_mode = v_wallet ->> 'mode',
      opened_by = app_private.app_user_id(), opened_at = now(), closed_at = NULL
     WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'amount_held', v_needed, 'mode', v_wallet ->> 'mode');
  END IF;

  v_reason := CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END;
  UPDATE public.app_ad_holds SET status = 'refused', lifetime_budget = p_lifetime_budget,
    ends_at = COALESCE(p_ends_at, ends_at), amount_held = 0, amount_settled = 0,
    wallet_hold_ref = NULL, wallet_mode = v_wallet ->> 'mode'
   WHERE id = h.id;
  RETURN jsonb_build_object('ok', false, 'reason', v_reason, 'needed', v_needed, 'hold_id', h.id,
    'wallet_reason', v_wallet ->> 'reason');
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_needed, 'hold_id', h.id);
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_hold_open(text,text,numeric,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_hold_open(text,text,numeric,timestamptz) TO service_role;

CREATE FUNCTION public.app_ad_spend_record(
  p_hold uuid,
  p_day date,
  p_platform_spend numeric,
  p_impressions bigint,
  p_clicks bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  d public.app_ad_spend_daily;
  v_spend numeric;
  v_cumulative numeric;
  v_target numeric;
  v_delta numeric;
  v_over boolean;
  v_wallet jsonb;
  v_reason text;
BEGIN
  IF p_day IS NULL OR p_platform_spend IS NULL OR p_platform_spend < 0
    OR COALESCE(p_impressions, -1) < 0 OR COALESCE(p_clicks, -1) < 0 THEN
    RAISE EXCEPTION 'Valid daily spend, impressions and clicks are required' USING ERRCODE = '22023';
  END IF;
  v_spend := round(p_platform_spend, 2);

  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  IF h.status <> 'open' OR h.wallet_hold_ref IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'hold_not_open', 'over_budget', false);
  END IF;

  SELECT * INTO d FROM public.app_ad_spend_daily WHERE hold_id = h.id AND day = p_day FOR UPDATE;
  IF d.hold_id IS NOT NULL AND d.settled_at IS NOT NULL THEN
    IF d.platform_spend = v_spend AND d.impressions = p_impressions AND d.clicks = p_clicks THEN
      SELECT COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0) INTO v_cumulative
        FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
      RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'day', p_day, 'amount_settled', 0,
        'total_settled', h.amount_settled, 'over_budget', v_cumulative >= h.amount_held, 'mode', h.wallet_mode);
    END IF;
    RAISE EXCEPTION 'This settled spend day has different values' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.app_ad_spend_daily(hold_id, day, platform_spend, fee, amount_settled, impressions, clicks, settled_at)
  VALUES(h.id, p_day, v_spend, round(v_spend * (h.margin_factor - 1), 2), 0, p_impressions, p_clicks, NULL)
  ON CONFLICT(hold_id, day) DO UPDATE SET platform_spend = EXCLUDED.platform_spend,
    fee = EXCLUDED.fee, amount_settled = 0, impressions = EXCLUDED.impressions,
    clicks = EXCLUDED.clicks, settled_at = NULL;

  SELECT COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0) INTO v_cumulative
    FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  v_over := v_cumulative >= h.amount_held;
  v_target := LEAST(v_cumulative, h.amount_held);
  v_delta := GREATEST(v_target - h.amount_settled, 0);

  IF v_delta = 0 THEN
    UPDATE public.app_ad_spend_daily SET amount_settled = 0, settled_at = now()
      WHERE hold_id = h.id AND day = p_day;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'day', p_day, 'amount_settled', 0,
      'total_settled', h.amount_settled, 'over_budget', v_over, 'mode', h.wallet_mode);
  END IF;

  IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_delta, 'over_budget', v_over);
  END IF;

  v_wallet := public.app_wallet_hold_settle(h.wallet_hold_ref, v_cumulative, false,
    jsonb_build_object('hold_id', h.id, 'day', p_day, 'platform_spend', v_spend));
  IF COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
    UPDATE public.app_ad_spend_daily SET amount_settled = v_delta, settled_at = now()
      WHERE hold_id = h.id AND day = p_day;
    UPDATE public.app_ad_holds SET amount_settled = v_target,
      wallet_mode = COALESCE(v_wallet ->> 'mode', wallet_mode) WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'day', p_day, 'amount_settled', v_delta,
      'total_settled', v_target, 'over_budget', v_over, 'mode', COALESCE(v_wallet ->> 'mode', h.wallet_mode),
      'over_hold_sar', v_wallet ->> 'over_hold_sar');
  END IF;

  v_reason := CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END;
  RETURN jsonb_build_object('ok', false, 'reason', v_reason, 'needed', v_delta,
    'wallet_reason', v_wallet ->> 'reason', 'over_budget', v_over);
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'needed', v_delta,
    'over_budget', COALESCE(v_over, false));
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_spend_record(uuid,date,numeric,bigint,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_spend_record(uuid,date,numeric,bigint,bigint) TO service_role;

CREATE FUNCTION public.app_ad_hold_close(p_hold uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  v_platform_spend numeric;
  v_cumulative numeric;
  v_target numeric;
  v_close_after timestamptz;
  v_wallet jsonb;
BEGIN
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;
  IF h.status = 'closed' THEN
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', h.amount_settled, 'released_sar', 0);
  END IF;

  SELECT COALESCE(sum(s.platform_spend), 0), COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0)
    INTO v_platform_spend, v_cumulative
    FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  v_cumulative := GREATEST(v_cumulative, h.amount_settled);

  IF v_platform_spend > 0 OR h.amount_settled > 0 THEN
    IF h.ends_at IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'campaign_end_required');
    END IF;
    v_close_after := h.ends_at + interval '3 days';
    IF now() < v_close_after THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'close_too_early', 'close_after', v_close_after);
    END IF;
  END IF;

  IF h.wallet_hold_ref IS NULL THEN
    IF v_platform_spend > 0 OR h.amount_settled > 0 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
    END IF;
    UPDATE public.app_ad_holds SET status = 'closed', closed_at = now() WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', 0, 'released_sar', 0);
  END IF;
  IF to_regprocedure('public.app_wallet_hold_settle(text,numeric,boolean,jsonb)') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
  END IF;

  v_wallet := public.app_wallet_hold_settle(h.wallet_hold_ref, v_cumulative, true,
    jsonb_build_object('hold_id', h.id, 'platform_spend', v_platform_spend, 'ends_at', h.ends_at));
  IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'wallet_reason', v_wallet ->> 'reason');
  END IF;
  v_target := LEAST(v_cumulative, h.amount_held);
  UPDATE public.app_ad_holds SET status = 'closed', closed_at = now(), amount_settled = v_target,
    wallet_mode = COALESCE(v_wallet ->> 'mode', wallet_mode) WHERE id = h.id;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'total_settled', v_target,
    'released_sar', COALESCE(v_wallet ->> 'released_sar', '0'),
    'mode', COALESCE(v_wallet ->> 'mode', h.wallet_mode), 'over_hold_sar', v_wallet ->> 'over_hold_sar');
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_hold_close(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_hold_close(uuid) TO service_role;

CREATE FUNCTION public.app_ad_hold_cancel(p_hold uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  h public.app_ad_holds;
  v_platform_spend numeric;
  v_cumulative numeric;
  v_wallet jsonb;
BEGIN
  SELECT * INTO h FROM public.app_ad_holds WHERE id = p_hold FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Ad hold not found' USING ERRCODE = '22023'; END IF;

  SELECT COALESCE(sum(s.platform_spend), 0), COALESCE(sum(round(s.platform_spend * h.margin_factor, 2)), 0)
    INTO v_platform_spend, v_cumulative
    FROM public.app_ad_spend_daily s WHERE s.hold_id = h.id;
  IF v_platform_spend > 0 OR v_cumulative > 0 OR h.amount_settled > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'spend_already_recorded');
  END IF;
  IF h.status = 'closed' THEN
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'released_sar', 0);
  END IF;
  IF h.wallet_hold_ref IS NULL THEN
    UPDATE public.app_ad_holds SET status = 'closed', closed_at = now() WHERE id = h.id;
    RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'released_sar', 0);
  END IF;
  IF to_regprocedure('public.app_wallet_hold_release(text,text)') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
  END IF;

  v_wallet := public.app_wallet_hold_release(h.wallet_hold_ref, 'campaign_cancelled');
  IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'wallet_reason', v_wallet ->> 'reason');
  END IF;
  UPDATE public.app_ad_holds SET status = 'closed', closed_at = now() WHERE id = h.id;
  RETURN jsonb_build_object('ok', true, 'hold_id', h.id, 'released_sar', COALESCE(v_wallet ->> 'released_sar', '0'));
EXCEPTION WHEN undefined_function THEN
  RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable');
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_hold_cancel(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_hold_cancel(uuid) TO service_role;

CREATE FUNCTION public.app_ad_spend_statement(p_from date, p_to date) RETURNS TABLE(
  campaign_ref text,
  platform text,
  external_campaign_id text,
  platform_spend numeric,
  fee numeric,
  total numeric,
  impressions bigint,
  clicks bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  f date := COALESCE(p_from, p_to, (now() AT TIME ZONE 'Asia/Riyadh')::date - 29);
  t date := COALESCE(p_to, (now() AT TIME ZONE 'Asia/Riyadh')::date);
BEGIN
  IF NOT app_private.has('marketing', 'ads.spend_view') THEN
    RAISE EXCEPTION 'Permission required: ad spend' USING ERRCODE = '42501';
  END IF;
  IF t < f OR t - f > 400 THEN RAISE EXCEPTION 'Choose a period of up to 400 days' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
    SELECT h.campaign_ref, h.platform, h.external_campaign_id,
      round(sum(s.platform_spend), 2), round(sum(s.fee), 2), round(sum(s.platform_spend + s.fee), 2),
      sum(s.impressions)::bigint, sum(s.clicks)::bigint
      FROM public.app_ad_spend_daily s
      JOIN public.app_ad_holds h ON h.id = s.hold_id
     WHERE s.day BETWEEN f AND t
     GROUP BY h.id, h.campaign_ref, h.platform, h.external_campaign_id
     ORDER BY h.platform, h.campaign_ref;
END $$;
REVOKE ALL ON FUNCTION public.app_ad_spend_statement(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_spend_statement(date,date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
