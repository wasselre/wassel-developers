-- B23, Meta option (b) (owner decision 15 November 2026; docs/marketing/platforms/meta.md §9):
-- the client connects its own Meta ad account and Meta bills the client's own card. Wassel shows the account's
-- money and payment state, and opens Meta's payment pop-up when the client must act. Wassel never pays Meta.
--
-- 1. A permission for the overview and the «إضافة وسيلة دفع» button, seeded to every role that can already
--    see the spend statement, so the release changes no one's access.
-- 2. Wassel's fee on the client's real spend (the ads_spend margin from the price list), recorded per campaign
--    and day and charged to the wallet. Nothing calls it until the reviewed switch `metaClientFeeEnabled` and
--    APP_META_CLIENT_FEE_ENABLED are both on (src/lib/isolation/metaBilling.ts). The owner has NOT decided
--    whether Wassel charges this fee.
-- 3. The spend statement also lists those fee rows, platform spend and Wassel's fee in separate columns.
-- Backward compatible: one new table, one new function, the statement keeps its signature.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('ads.meta_billing', 'marketing', false, false,
   'See the client''s Meta ad account payment state and open Meta''s payment window',
   'عرض حالة الدفع في حساب إعلانات ميتا الخاص بالعميل وفتح نافذة الدفع من ميتا', 40)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'ads.meta_billing', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
 WHERE rp.permission_key = 'ads.spend_view'
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.app_ad_client_fee_daily (
  platform text NOT NULL CHECK (platform IN ('meta')),
  ad_account_id text NOT NULL CHECK (ad_account_id ~ '^act_[0-9]+$'),
  external_campaign_id text NOT NULL CHECK (external_campaign_id ~ '^[0-9]{5,25}$'),
  day date NOT NULL,
  -- What Meta charged the client's own card that day, in riyals (as Insights reported it).
  platform_spend numeric NOT NULL CHECK (platform_spend >= 0),
  -- 1 + the ads_spend margin, frozen when the day is first recorded.
  margin_factor numeric NOT NULL CHECK (margin_factor >= 1),
  fee numeric NOT NULL CHECK (fee >= 0),
  -- Fee charged to the wallet so far for this day. Never lowered: a downward revision is owed back.
  charged_sar numeric NOT NULL DEFAULT 0 CHECK (charged_sar >= 0),
  revised_down_sar numeric NOT NULL DEFAULT 0 CHECK (revised_down_sar >= 0),
  wallet_mode text,
  charged_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, external_campaign_id, day)
);
ALTER TABLE public.app_ad_client_fee_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_client_fee_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_ad_client_fee_daily TO service_role;
CREATE INDEX IF NOT EXISTS app_ad_client_fee_daily_day ON public.app_ad_client_fee_daily(day);

-- Records one campaign day of the client's own spend and charges only Wassel's fee on it. Idempotent: a repeat
-- with the same spend charges nothing; a revision upward charges the difference under a reference keyed by the
-- new fee, so a retry after a lost answer is never charged twice.
CREATE OR REPLACE FUNCTION public.app_ad_client_fee_record(
  p_platform text, p_ad_account text, p_external_campaign_id text, p_day date, p_platform_spend numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  r public.app_ad_client_fee_daily;
  v_currency text;
  v_spend numeric;
  v_fee numeric;
  v_delta numeric;
  v_wallet jsonb;
BEGIN
  IF p_platform IS DISTINCT FROM 'meta' THEN RETURN jsonb_build_object('ok', false, 'reason', 'platform_unsupported'); END IF;
  IF p_ad_account IS NULL OR p_ad_account !~ '^act_[0-9]+$' OR p_external_campaign_id IS NULL
    OR p_external_campaign_id !~ '^[0-9]{5,25}$' OR p_day IS NULL OR p_platform_spend IS NULL OR p_platform_spend < 0 THEN
    RAISE EXCEPTION 'A valid account, campaign, day and spend are required' USING ERRCODE = '22023';
  END IF;
  -- Only a campaign Wassel imported from the account the client chose.
  IF NOT EXISTS (SELECT 1 FROM public.app_meta_objects o WHERE o.meta_id = p_external_campaign_id
      AND o.level = 'campaign' AND o.ad_account_id = p_ad_account) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'campaign_not_on_account');
  END IF;
  -- The wallet is in riyals; another account currency is not converted here.
  SELECT upper(s.currency) INTO v_currency FROM app_private.meta_insights_state s LIMIT 1;
  IF v_currency IS DISTINCT FROM 'SAR' THEN RETURN jsonb_build_object('ok', false, 'reason', 'currency_not_sar'); END IF;
  -- A campaign Wassel pays for is settled through its hold (app_ad_spend_record), never also here.
  IF EXISTS (SELECT 1 FROM public.app_ad_holds h WHERE h.platform = 'meta' AND h.external_campaign_id = p_external_campaign_id
      AND h.status <> 'refused') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wassel_paid_campaign');
  END IF;
  v_spend := round(p_platform_spend, 2);
  INSERT INTO public.app_ad_client_fee_daily(platform, ad_account_id, external_campaign_id, day, platform_spend, margin_factor, fee)
  VALUES ('meta', p_ad_account, p_external_campaign_id, p_day, v_spend, app_private.ads_margin_factor(), 0)
  ON CONFLICT (platform, external_campaign_id, day) DO NOTHING RETURNING * INTO r;
  IF r.day IS NULL THEN
    SELECT * INTO r FROM public.app_ad_client_fee_daily
     WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day FOR UPDATE;
  END IF;
  v_fee := round(v_spend * (r.margin_factor - 1), 2);
  UPDATE public.app_ad_client_fee_daily SET platform_spend = v_spend, fee = v_fee,
    revised_down_sar = GREATEST(charged_sar - v_fee, 0), updated_at = now()
   WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
  v_delta := v_fee - r.charged_sar;
  IF v_delta <= 0 THEN
    RETURN jsonb_build_object('ok', true, 'fee_sar', v_fee, 'charged_sar', 0, 'mode', r.wallet_mode);
  END IF;
  IF to_regprocedure('public.app_wallet_charge(text,numeric,text,jsonb)') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'fee_sar', v_fee);
  END IF;
  v_wallet := public.app_wallet_charge('ads_spend', v_delta,
    'ads_fee:meta:' || p_external_campaign_id || ':' || p_day::text || ':' || round(v_fee * 100)::bigint::text,
    jsonb_build_object('kind', 'client_owned_fee', 'ad_account', p_ad_account, 'campaign', p_external_campaign_id,
      'day', p_day, 'platform_spend', v_spend, 'fee', v_fee, 'margin_factor', r.margin_factor));
  IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'fee_sar', v_fee,
      'reason', CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END,
      'wallet_reason', v_wallet ->> 'reason');
  END IF;
  -- Shadow mode writes no ledger row; the day is marked so that switching to wallet mode never bills it later.
  UPDATE public.app_ad_client_fee_daily SET charged_sar = v_fee, wallet_mode = v_wallet ->> 'mode', charged_at = now()
   WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
  RETURN jsonb_build_object('ok', true, 'fee_sar', v_fee, 'charged_sar', COALESCE((v_wallet ->> 'charged_sar')::numeric, 0),
    'mode', v_wallet ->> 'mode');
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_client_fee_record(text,text,text,date,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_client_fee_record(text,text,text,date,numeric) TO service_role;

-- The statement: Wassel-paid campaigns (holds) as before, plus client-owned fee rows. Same columns.
CREATE OR REPLACE FUNCTION public.app_ad_spend_statement(p_from date, p_to date) RETURNS TABLE(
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
    SELECT x.campaign_ref, x.platform, x.external_campaign_id, x.platform_spend, x.fee, x.total, x.impressions, x.clicks
      FROM (
        SELECT h.campaign_ref, h.platform, h.external_campaign_id,
          round(sum(s.platform_spend), 2) AS platform_spend, round(sum(s.fee), 2) AS fee,
          round(sum(s.platform_spend + s.fee), 2) AS total,
          sum(s.impressions)::bigint AS impressions, sum(s.clicks)::bigint AS clicks
          FROM public.app_ad_spend_daily s
          JOIN public.app_ad_holds h ON h.id = s.hold_id
         WHERE s.day BETWEEN f AND t
         GROUP BY h.id, h.campaign_ref, h.platform, h.external_campaign_id
        UNION ALL
        SELECT COALESCE(NULLIF(btrim(max(o.name)), ''), c.external_campaign_id), c.platform, c.external_campaign_id,
          round(sum(c.platform_spend), 2), round(sum(c.fee), 2), round(sum(c.platform_spend + c.fee), 2),
          COALESCE(sum(d.impressions), 0)::bigint, COALESCE(sum(d.clicks), 0)::bigint
          FROM public.app_ad_client_fee_daily c
          LEFT JOIN public.app_meta_objects o ON o.meta_id = c.external_campaign_id AND o.level = 'campaign'
          LEFT JOIN public.app_meta_insights_daily d ON d.level = 'campaign' AND d.meta_id = c.external_campaign_id AND d.day = c.day
         WHERE c.day BETWEEN f AND t
         GROUP BY c.platform, c.external_campaign_id
      ) x
     ORDER BY x.platform, x.campaign_ref;
END $$;
REVOKE ALL ON FUNCTION public.app_ad_spend_statement(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_spend_statement(date,date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
