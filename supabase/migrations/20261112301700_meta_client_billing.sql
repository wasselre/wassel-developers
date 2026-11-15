-- B23, Meta option (b) (owner decision 15 November 2026; docs/marketing/platforms/meta.md §9):
-- the client connects its own Meta ad account and Meta bills the client's own card. Wassel shows the account's
-- money and payment state, and opens Meta's payment pop-up when the client must act. Wassel never pays Meta.
--
-- Wassel's fee on the client's real spend (the ads_spend margin from the price list), recorded per campaign and
-- day. Nothing calls it until the reviewed switch `metaClientFeeEnabled` and APP_META_CLIENT_FEE_ENABLED are both
-- on (src/lib/isolation/metaBilling.ts). The owner has NOT decided whether Wassel charges this fee, nor its scope;
-- the default built here is only campaigns Wassel created (app_meta_campaign_drafts), never campaigns the client
-- runs itself in Ads Manager.
-- * a short wallet leaves the day "not yet charged"; app_ad_client_fee_retry charges it later, whatever the
--   import window;
-- * a downward revision refunds the difference to the wallet (kind 'refund');
-- * app_ad_client_fee_statement lists the card-paid spend and Wassel's fee (charged, not yet charged, owed back,
--   estimate in shadow mode) apart from the Wassel-paid statement, which is unchanged.
-- The overview and the pop-up use the existing permission ads.spend_view; no new permission.
-- Backward compatible: one new table and three new functions.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
  -- The fee counted as settled for this day: real wallet money plus what shadow mode marked without moving money.
  charged_sar numeric NOT NULL DEFAULT 0 CHECK (charged_sar >= 0),
  -- Real wallet money taken for this day, net of refunds. A refund never exceeds it (BW-11).
  paid_sar numeric NOT NULL DEFAULT 0 CHECK (paid_sar >= 0),
  -- Real money owed back after a downward revision that could not be refunded yet.
  revised_down_sar numeric NOT NULL DEFAULT 0 CHECK (revised_down_sar >= 0),
  -- One more for every wallet charge or refund, so every wallet reference is used once (RV-1).
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  -- Set while the day can no longer be charged (a Wassel-paid campaign, another currency, no longer Wassel's
  -- campaign or account); the retry pass skips it and the statement shows it apart (BW-13).
  blocked_reason text,
  wallet_mode text,
  charged_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, external_campaign_id, day)
);
ALTER TABLE public.app_ad_client_fee_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_client_fee_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_ad_client_fee_daily TO service_role;
CREATE INDEX IF NOT EXISTS app_ad_client_fee_daily_day ON public.app_ad_client_fee_daily(day);

-- Records one campaign day of the client's own spend and charges only Wassel's fee on it. A repeat with the same
-- spend charges nothing. A revision upward charges the difference; a revision downward refunds the real money
-- taken above the new fee. Each wallet charge or refund uses a reference with the day's next revision number, so
-- no reference is ever reused, and a wallet answer for a reference it already had counts as a failure.
CREATE OR REPLACE FUNCTION public.app_ad_client_fee_record(
  p_platform text, p_ad_account text, p_external_campaign_id text, p_day date, p_platform_spend numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  r public.app_ad_client_fee_daily;
  v_currency text;
  v_block text;
  v_spend numeric;
  v_fee numeric;
  v_delta numeric;
  v_refund numeric;
  v_moved numeric;
  v_wallet jsonb;
  v_ref text;
BEGIN
  IF p_platform IS DISTINCT FROM 'meta' THEN RETURN jsonb_build_object('ok', false, 'reason', 'platform_unsupported'); END IF;
  IF p_ad_account IS NULL OR p_ad_account !~ '^act_[0-9]+$' OR p_external_campaign_id IS NULL
    OR p_external_campaign_id !~ '^[0-9]{5,25}$' OR p_day IS NULL OR p_platform_spend IS NULL OR p_platform_spend < 0 THEN
    RAISE EXCEPTION 'A valid account, campaign, day and spend are required' USING ERRCODE = '22023';
  END IF;
  SELECT upper(s.currency) INTO v_currency FROM app_private.meta_insights_state s LIMIT 1;
  v_block := CASE
    -- Only a campaign Wassel imported from the account the client chose.
    WHEN NOT EXISTS (SELECT 1 FROM public.app_meta_objects o WHERE o.meta_id = p_external_campaign_id
      AND o.level = 'campaign' AND o.ad_account_id = p_ad_account) THEN 'campaign_not_on_account'
    -- Default scope (owner to decide): only campaigns Wassel created, never ones the client runs itself in Ads Manager.
    WHEN NOT EXISTS (SELECT 1 FROM public.app_meta_campaign_drafts d WHERE d.provider_id = p_external_campaign_id
      AND d.status = 'created') THEN 'not_wassel_campaign'
    -- The wallet is in riyals; another account currency is not converted here.
    WHEN v_currency IS DISTINCT FROM 'SAR' THEN 'currency_not_sar'
    -- A campaign Wassel pays for is settled through its hold (app_ad_spend_record), never also here.
    WHEN EXISTS (SELECT 1 FROM public.app_ad_holds h WHERE h.platform = 'meta' AND h.external_campaign_id = p_external_campaign_id
      AND h.status <> 'refused') THEN 'wassel_paid_campaign'
  END;
  IF v_block IS NOT NULL THEN
    -- A day already recorded is marked, so the retry pass skips it and the statement shows it apart.
    UPDATE public.app_ad_client_fee_daily SET blocked_reason = v_block, updated_at = now()
     WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
    RETURN jsonb_build_object('ok', false, 'reason', v_block);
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
  UPDATE public.app_ad_client_fee_daily SET platform_spend = v_spend, fee = v_fee, blocked_reason = NULL, updated_at = now()
   WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
  v_delta := v_fee - r.charged_sar;

  IF v_delta = 0 THEN
    UPDATE public.app_ad_client_fee_daily SET revised_down_sar = 0
     WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
    RETURN jsonb_build_object('ok', true, 'fee_sar', v_fee, 'charged_sar', 0, 'mode', r.wallet_mode);
  END IF;

  IF v_delta < 0 THEN
    -- Downward revision: give back only real money taken above the new fee; a shadow-marked amount is only lowered.
    v_refund := LEAST(r.paid_sar, -v_delta);
    IF v_refund = 0 THEN
      UPDATE public.app_ad_client_fee_daily SET charged_sar = v_fee, revised_down_sar = 0
       WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
      RETURN jsonb_build_object('ok', true, 'fee_sar', v_fee, 'refunded_sar', 0, 'mode', r.wallet_mode);
    END IF;
    v_ref := 'ads_fee_refund:meta:' || p_external_campaign_id || ':' || p_day::text || ':r' || (r.revision + 1)::text;
    IF to_regprocedure('public.app_wallet_credit(text,numeric,text,text,jsonb)') IS NOT NULL THEN
      v_wallet := public.app_wallet_credit('refund', v_refund, v_ref, 'Meta revised the day''s spend down',
        jsonb_build_object('kind', 'client_owned_fee_refund', 'campaign', p_external_campaign_id, 'day', p_day,
          'fee', v_fee, 'revision', r.revision + 1));
    END IF;
    v_moved := COALESCE((v_wallet ->> 'credited_sar')::numeric, 0);
    IF COALESCE((v_wallet ->> 'ok')::boolean, false) AND NOT COALESCE((v_wallet ->> 'already')::boolean, false) AND v_moved = v_refund THEN
      UPDATE public.app_ad_client_fee_daily SET charged_sar = v_fee, paid_sar = paid_sar - v_refund, revised_down_sar = 0,
        revision = revision + 1, updated_at = now()
       WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
      RETURN jsonb_build_object('ok', true, 'fee_sar', v_fee, 'refunded_sar', v_refund, 'mode', v_wallet ->> 'mode');
    END IF;
    -- Not refunded (no wallet, a shadow wallet that moves nothing, or a reference the wallet already had):
    -- owed back, shown on the statement, tried again by app_ad_client_fee_retry.
    UPDATE public.app_ad_client_fee_daily SET revised_down_sar = v_refund
     WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
    RETURN jsonb_build_object('ok', false, 'reason', 'refund_unavailable', 'fee_sar', v_fee, 'owed_back_sar', v_refund);
  END IF;

  IF to_regprocedure('public.app_wallet_charge(text,numeric,text,jsonb)') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'wallet_unavailable', 'fee_sar', v_fee, 'not_charged_sar', v_delta);
  END IF;
  v_ref := 'ads_fee:meta:' || p_external_campaign_id || ':' || p_day::text || ':r' || (r.revision + 1)::text;
  v_wallet := public.app_wallet_charge('ads_spend', v_delta, v_ref,
    jsonb_build_object('kind', 'client_owned_fee', 'ad_account', p_ad_account, 'campaign', p_external_campaign_id,
      'day', p_day, 'platform_spend', v_spend, 'fee', v_fee, 'margin_factor', r.margin_factor, 'revision', r.revision + 1));
  IF COALESCE((v_wallet ->> 'already')::boolean, false) THEN
    -- The wallet already had this reference: nothing is counted as charged; looked at by hand.
    RETURN jsonb_build_object('ok', false, 'reason', 'reference_reused', 'fee_sar', v_fee, 'not_charged_sar', v_delta);
  END IF;
  IF NOT COALESCE((v_wallet ->> 'ok')::boolean, false) THEN
    -- Left "not yet charged" (fee > charged_sar): app_ad_client_fee_retry charges it later.
    RETURN jsonb_build_object('ok', false, 'fee_sar', v_fee, 'not_charged_sar', v_delta,
      'reason', CASE WHEN v_wallet ->> 'reason' = 'insufficient_funds' THEN 'wallet_insufficient' ELSE 'wallet_unavailable' END,
      'wallet_reason', v_wallet ->> 'reason');
  END IF;
  v_moved := CASE WHEN v_wallet ->> 'mode' = 'wallet' THEN COALESCE((v_wallet ->> 'charged_sar')::numeric, 0) ELSE 0 END;
  -- Shadow mode writes no ledger row: the day is marked (charged_sar) without real money (paid_sar), so switching
  -- to wallet mode never bills it later and a later refund never pays back money that was never taken.
  UPDATE public.app_ad_client_fee_daily SET charged_sar = v_fee, paid_sar = paid_sar + v_moved, revised_down_sar = 0,
    revision = revision + CASE WHEN v_moved > 0 THEN 1 ELSE 0 END,
    wallet_mode = v_wallet ->> 'mode', charged_at = now()
   WHERE platform = 'meta' AND external_campaign_id = p_external_campaign_id AND day = p_day;
  RETURN jsonb_build_object('ok', true, 'fee_sar', v_fee, 'charged_sar', v_moved, 'mode', v_wallet ->> 'mode');
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_client_fee_record(text,text,text,date,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_client_fee_record(text,text,text,date,numeric) TO service_role;

-- Days still not charged (a short wallet) or not yet refunded, whatever the import window, oldest first. Days that
-- can no longer be charged (blocked_reason) are skipped, so they never hold up the others.
CREATE OR REPLACE FUNCTION public.app_ad_client_fee_retry(p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  r record;
  v jsonb;
  v_tried integer := 0;
  v_ok integer := 0;
  v_reasons jsonb := '{}'::jsonb;
BEGIN
  FOR r IN
    SELECT platform, ad_account_id, external_campaign_id, day, platform_spend FROM public.app_ad_client_fee_daily
     WHERE blocked_reason IS NULL AND (fee <> charged_sar OR revised_down_sar > 0)
     ORDER BY day, external_campaign_id LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000)
  LOOP
    v_tried := v_tried + 1;
    v := public.app_ad_client_fee_record(r.platform, r.ad_account_id, r.external_campaign_id, r.day, r.platform_spend);
    IF COALESCE((v ->> 'ok')::boolean, false) THEN v_ok := v_ok + 1;
    ELSE v_reasons := jsonb_set(v_reasons, ARRAY[COALESCE(v ->> 'reason', 'unknown')],
      to_jsonb(COALESCE((v_reasons ->> COALESCE(v ->> 'reason', 'unknown'))::integer, 0) + 1));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('tried', v_tried, 'ok', v_ok, 'reasons', v_reasons);
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_client_fee_retry(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ad_client_fee_retry(integer) TO service_role;

-- The client-owned part of /m/spend, apart from the Wassel-paid statement: what Meta charged the client's card,
-- and Wassel's fee charged, not yet charged, owed back and no longer chargeable. In shadow mode the fee is an estimate.
CREATE OR REPLACE FUNCTION public.app_ad_client_fee_statement(p_from date, p_to date) RETURNS TABLE(
  campaign_ref text,
  external_campaign_id text,
  card_spend numeric,
  fee_charged numeric,
  fee_not_charged numeric,
  fee_owed_back numeric,
  fee_not_chargeable numeric,
  estimate boolean,
  estimate_only boolean,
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
    SELECT COALESCE(
        (SELECT NULLIF(btrim(m.name), '') FROM public.app_meta_campaign_drafts dr JOIN public.mos_campaigns m ON m.id = dr.campaign_id
          WHERE dr.provider_id = c.external_campaign_id AND dr.status = 'created' ORDER BY dr.updated_at DESC LIMIT 1),
        (SELECT NULLIF(btrim(o.name), '') FROM public.app_meta_objects o WHERE o.meta_id = c.external_campaign_id AND o.level = 'campaign'),
        c.external_campaign_id),
      c.external_campaign_id,
      round(sum(c.platform_spend), 2),
      round(sum(c.charged_sar), 2),
      round(sum(CASE WHEN c.blocked_reason IS NULL THEN GREATEST(c.fee - c.charged_sar, 0) ELSE 0 END), 2),
      round(sum(c.revised_down_sar), 2),
      round(sum(CASE WHEN c.blocked_reason IS NOT NULL THEN GREATEST(c.fee - c.charged_sar, 0) ELSE 0 END), 2),
      COALESCE(bool_or(c.charged_sar > c.paid_sar), false),
      COALESCE(bool_and(c.paid_sar = 0) FILTER (WHERE c.charged_sar > 0), false) AND COALESCE(bool_or(c.charged_sar > 0), false),
      COALESCE(sum(d.impressions), 0)::bigint, COALESCE(sum(d.clicks), 0)::bigint
      FROM public.app_ad_client_fee_daily c
      LEFT JOIN public.app_meta_insights_daily d ON d.level = 'campaign' AND d.meta_id = c.external_campaign_id AND d.day = c.day
     WHERE c.day BETWEEN f AND t
     GROUP BY c.external_campaign_id
     ORDER BY 1;
END $$;
REVOKE ALL ON FUNCTION public.app_ad_client_fee_statement(date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_client_fee_statement(date,date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
